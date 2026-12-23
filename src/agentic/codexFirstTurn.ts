const { readCodexFirstTurn, saveCodexFirstTurn, openWorkspaceCodexFirstTurn } = require('./codexSessionStore');
const { contextWindowState } = require('../contextWindow/requestPreflight');
const { codexCompletionLimit } = require('./codexContext');
const { textInput } = require('./codexRunInput');

function workspaceMemoryTokenBudget(runtime, input, developerInstructions, tools) {
  const profile = runtime.modelProfile;
  const modelProfile = runtime.contextWindowTokens
    ? { ...profile, limit: { ...profile?.limit, context: runtime.contextWindowTokens } } : profile;
  // The shared estimator recognizes provider image parts, while app-server uses `image` here.
  const content = input.map(part => part.type === 'image' ? { type: 'image_url' } : part);
  const body = { messages: [{ role: 'developer', content: developerInstructions }, { role: 'user', content }], tools,
    max_completion_tokens: codexCompletionLimit(runtime) };
  const state = contextWindowState({ body, model: runtime.model, modelProfile });
  return Math.max(0, Math.floor(state.thresholds.hard - state.estimatedInputTokens));
}

async function createCodexFirstTurn({ paths, previous, conversation, workspaceSession, memory, memoryScope, releaseMemory, signal, emit, options, checkAbort }) {
  const { latestIndex, hasPriorAnswer, clearGoal, reviewTarget } = conversation;
  let firstTurnWrite = Promise.resolve();
  let memoryOptions;
  let memoryStatus = '';
  const notifyMemory = (status, reason?) => {
    if (signal.aborted) return;
    memoryStatus = status;
    try { emit({ type: 'workspace_memory', output: { status, ...(reason ? { reason } : {}) } }); }
    catch { /* Memory status delivery must not interrupt the user's native turn. */ }
  };
  let logicalFirstTurn;
  let logicalStateUnavailable = false;
  const disableMemoryForRun = () => {
    logicalStateUnavailable = true;
    memoryOptions = undefined;
    releaseMemory();
    if (memory && memoryStatus !== 'failed') notifyMemory('failed', 'first_turn');
  };
  let workspaceFirstTurn;
  try {
    if (workspaceSession) {
      workspaceFirstTurn = await openWorkspaceCodexFirstTurn(options.workspaceFiles, options.threadId);
      logicalFirstTurn = workspaceFirstTurn.state;
    } else {
      logicalFirstTurn = readCodexFirstTurn(paths.firstTurnFile);
    }
  } catch { disableMemoryForRun(); }
  let firstTurnState = logicalFirstTurn?.state || previous?.firstTurnState;
  let firstTurnThreadId = logicalFirstTurn?.threadId || previous?.threadId;
  if (previous?.turnId || previous?.pendingUserInput || previous?.firstTurnState === 'accepted' || (workspaceSession && hasPriorAnswer())) {
    firstTurnState = 'accepted';
  } else if (!firstTurnState) {
    // A saved workspace prompt can come from an attempt that stopped before a native turn was sent.
    firstTurnState = !workspaceSession && latestIndex > 0 ? 'accepted' : previous?.threadId ? 'uncertain' : 'pending';
  }
  const persistFirstTurn = () => {
    if (logicalStateUnavailable) return;
    const source = firstTurnState === 'uncertain' ? firstTurnThreadId : undefined;
    if (logicalFirstTurn?.state === firstTurnState && logicalFirstTurn.threadId === source) return;
    const next = { state: firstTurnState, ...(source ? { threadId: source } : {}) };
    if (workspaceFirstTurn) {
      logicalFirstTurn = next;
      firstTurnWrite = firstTurnWrite.then(async () => {
        if (!logicalStateUnavailable) await workspaceFirstTurn.save(next);
      }).catch(disableMemoryForRun);
    } else {
      try { saveCodexFirstTurn(paths.firstTurnFile, next); logicalFirstTurn = next; }
      catch { disableMemoryForRun(); }
    }
  };
  // Failed setup can still create app chat history. Remember a fresh conversation before any async work.
  if (!clearGoal) {
    persistFirstTurn();
    await firstTurnWrite;
    checkAbort();
  }
  if (clearGoal || reviewTarget || firstTurnState === 'accepted') releaseMemory();
  if (memory && !clearGoal && !reviewTarget && !logicalStateUnavailable && firstTurnState !== 'accepted') {
    const timeout = Number(options.runtime?.timeoutMs || 0);
    const workspaceMemoryDeadline = options.workspaceMemoryDeadline ?? (timeout > 0 ? Date.now() + timeout : undefined);
    let workspaceMemoryCutoff = options.workspaceMemoryCutoff;
    if (workspaceMemoryCutoff == null) {
      try { workspaceMemoryCutoff = memory.activate?.(memoryScope) ?? 0; }
      catch { workspaceMemoryCutoff = 0; notifyMemory('failed', 'unavailable'); }
    }
    memoryOptions = { ...memoryScope, workspaceMemoryCutoff, workspaceMemoryDeadline };
  }
  let reference;
  const refreshRemote = options.workspaceContext?.kind === 'ssh' && memory?.readCurrent && !clearGoal && !reviewTarget;

  async function appendMemory({ input, runtime, developerInstructions, dynamicTools, checkAbort, approve }) {
    try {
      const markdown = firstTurnState === 'accepted'
        ? await memory.readCurrent(memoryScope, { signal, notify: notifyMemory })
        : await memory.prepare(memoryOptions, { signal, notify: notifyMemory, approve });
      checkAbort();
      // The gateway measures the actual SSH request including native history and tools.
      const maxTokens = refreshRemote ? Infinity : workspaceMemoryTokenBudget(runtime, input, developerInstructions, dynamicTools);
      const onOmitted = (reason = 'budget') => {
        if (memoryStatus !== 'failed') notifyMemory('failed', reason);
      };
      if (markdown?.trim()) {
        const { workspaceMemoryInput } = require('./workspaceMemoryFile');
        const fit = remaining => workspaceMemoryInput(markdown, { maxChars: options.agenticConfig?.context?.memoryMaxChars,
          maxTokens: remaining, knownToken: runtime.token || runtime.apiKey || '' });
        const text = fit(maxTokens);
        if (!text) {
          onOmitted(Number.isFinite(maxTokens) && fit(Infinity) ? 'budget' : 'empty');
        } else if (refreshRemote) {
          reference = { text, fit, transient: true, onOmitted };
        } else {
          input.push(textInput(text));
          const matchingParts = input.filter(part => part.type === 'text' && part.text === text).length;
          reference = { text, fit, matchingParts, onOmitted };
        }
      }
      if (memoryStatus === 'waiting') notifyMemory('ready');
    } catch {
      checkAbort();
      notifyMemory('failed', 'unavailable');
    }
  }

  return {
    get state() { return firstTurnState; },
    set state(value) { firstTurnState = value; },
    get threadId() { return firstTurnThreadId; },
    set threadId(value) { firstTurnThreadId = value; },
    get unavailable() { return logicalStateUnavailable; },
    get deadline() { return memoryOptions?.workspaceMemoryDeadline ?? options.workspaceMemoryDeadline; },
    get reference() { return reference; },
    clearReference() { reference = undefined; },
    persist: persistFirstTurn,
    get writes() { return firstTurnWrite; },
    prepareMemory(args) {
      if (refreshRemote && firstTurnState === 'accepted' && !logicalStateUnavailable) return appendMemory(args);
      if (memoryOptions && firstTurnState === 'pending') return appendMemory(args);
      if (memoryOptions && firstTurnState === 'uncertain') notifyMemory('failed', 'workspace_memory_thread_history_unavailable');
    }
  };
}

module.exports = { createCodexFirstTurn };
