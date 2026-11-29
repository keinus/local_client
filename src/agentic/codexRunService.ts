const fs = require('node:fs');
const path = require('node:path');
const { codexSessionPaths, readCodexSession, createCodexRunSession } = require('./codexSessionStore');
const { createCodexEventProjection } = require('./codexEvents');
const { createCodexRunLifecycle } = require('./codexRunLifecycle');
const { createCodexRuntimePool } = require('./codexRuntimePool');
const { requestCodexToolApproval, expireCodexApprovals } = require('./codexApprovals');
const { createCodexRunHandlers } = require('./codexRunHandlers');
const { codexApprovalPolicy, codexProcessOptions } = require('./codexConfig');
const { recoveryContextWindow } = require('./codexContext');
const { createCodexTurnRunner, prepareThreadConnection, readFirstTurnHistory, resumeOrStartThread } = require('./codexRunThread');
const { createCodexFirstTurn } = require('./codexFirstTurn');
const { normalizeWorkspacePolicy } = require('./workspacePolicy');
const { recordToolExecutionEvent } = require('./executionLog');
const { textInput, userInput, prepareConversation, prepareRunTools, appendCommandInput,
  retrievalQuery, appendRagInput, runDeveloperInstructions } = require('./codexRunInput');

const active = new Map<string, any>();
const runtimePools = new Set<any>();
let sharedRuntimePool;

function abortError(reason = 'agentic_run_cancelled') {
  const error: any = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

function createCodexRunService(dependencies: any = {}) {
  let privateRuntimePool;
  const getRuntimePool = () => {
    let pool = dependencies.createClient ? privateRuntimePool : sharedRuntimePool;
    if (!pool || pool.closed) {
      pool = createCodexRuntimePool();
      runtimePools.add(pool);
      if (dependencies.createClient) privateRuntimePool = pool;
      else sharedRuntimePool = pool;
    }
    return pool;
  };
  return {
    async execute(options: any = {}) {
      const memory = options.workspaceMemoryGeneration !== true && (options.workspaceMemory || dependencies.workspaceMemory);
      const memoryScope = memory ? { ...options } : options;
      const releaseMemory = () => { try { memory?.release?.(memoryScope); } catch { /* Release is idempotent and best effort. */ } };
      let paths;
      try { paths = codexSessionPaths(options); } catch (error) { releaseMemory(); throw error; }
      const activeKey = `${paths.home}:${paths.logicalKey}`;
      const owner = active.get(activeKey);
      if (owner) {
        if (owner.requestOptions !== options) releaseMemory();
        throw new Error('codex_thread_already_running');
      }
      if (options.signal?.aborted) { releaseMemory(); throw abortError(options.signal.reason); }
      const controller = new AbortController();
      const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
      const context = options.workspaceContext || {};
      const policy = normalizeWorkspacePolicy(context.policy);
      const approvalPolicy = codexApprovalPolicy(options);
      const { confirmExecution } = approvalPolicy;
      const runId = options.runId || options.sessionId || '';
      const reportProviderDiagnostic = (details) => {
        try { options.onLog?.(`agentic_codex_provider ${JSON.stringify({ runId, ...details })}`); }
        catch { /* Logging failures must not interrupt the run. */ }
      };
      const approvalOwner = {};
      const events = [];
      const emit = (event) => {
        const row = { at: new Date().toISOString(), ...event };
        events.push(row);
        (dependencies.recordEvent || recordToolExecutionEvent)({ dataRoot: options.dataRoot, runId, workspaceId: context.workspaceId }, row);
        options.onEvent?.(row);
      };
      const projection = createCodexEventProjection(emit, context);
      const run = { client: null, threadId: '', turnId: '', turnRunning: false, turnRevision: 0, inputHandoff: '', inputKind: '' };
      let lease;
      let threadReady = false;
      const kbToolTasks = new Set<Promise<void>>();
      const lifecycle = createCodexRunLifecycle();
      const rejectTurn = (error) => lifecycle.fail(error);
      let interruption = Promise.resolve();
      let removeCloseListener = () => {};
      const checkAbort = () => { if (signal.aborted) throw abortError(signal.reason); };
      const interrupt = () => {
        rejectTurn(abortError(signal.reason));
        interruption = interruption.then(async () => {
          if (!run.client || !run.threadId) return;
          // A cancelled resume/set RPC may have committed before its goal
          // notification reaches us. Read the durable state before stopping.
          const current = await run.client.request('thread/goal/get', { threadId: run.threadId }, 3000).catch(() => ({ goal: lifecycle.goal }));
          if (current.goal?.status === 'active') {
            await run.client.request('thread/goal/set', { threadId: run.threadId, status: 'paused', origin: 'user' }, 3000).catch(error => {
              emit({ type: 'runtime_error', message: 'codex_goal_pause_failed', output: { error: error.message } });
            });
          }
          if (run.client && run.threadId && run.turnId) await run.client.request('turn/interrupt', { threadId: run.threadId, turnId: run.turnId }, 3000).catch(() => {});
        });
      };
      signal.addEventListener('abort', interrupt, { once: true });
      let finishCleanup;
      const closed = new Promise<void>(resolve => { finishCleanup = resolve; });
      active.set(activeKey, { controller, closed, requestOptions: options });
      try {
        fs.mkdirSync(paths.home, { recursive: true });
        const conversation = prepareConversation(options);
        const { messages, latest, input, latestIndex } = conversation;
        const previous = readCodexSession(paths.file);
        const firstTurn = createCodexFirstTurn({ paths, previous, latestIndex, memory, memoryScope, releaseMemory, signal, emit, options });
        const tools = prepareRunTools({ options, context, policy, signal, confirmExecution, dependencies, conversation, previous });
        const { scopedOptions, goalObjective, remote, saved, hasKbTool, dynamicTools, experimentalApi } = tools;
        const session = createCodexRunSession({ file: paths.file, run, firstTurn, hasKbTool,
          previousUserInput: tools.pendingUserInput, runId, emit });
        const localCwd = remote ? path.join(paths.home, 'ssh-workspaces', paths.key) : context.workspaceRoot || paths.home;
        if (remote) {
          await context.backend.ensureReady(signal);
          fs.mkdirSync(localCwd, { recursive: true });
        }
        const skillRoots = appendCommandInput(options, context, paths, dependencies, conversation);
        const query = retrievalQuery(options, latest);
        if (query) await appendRagInput({ query, options, scopedOptions, dependencies, signal, checkAbort, input, emit });
        checkAbort();
        const handlers = createCodexRunHandlers({ run, options, runId, approvalOwner, context, localCwd, policy,
          confirmExecution, tools, dependencies, signal, emit, projection, lifecycle,
          firstTurn, session, kbToolTasks, reportProviderDiagnostic });
        let runtime = scopedOptions.runtime;
        const developerInstructions = runDeveloperInstructions(options, remote, context, policy, memory);
        const connectThread = async (resumeId) => {
          checkAbort();
          threadReady = false;
          const connection = prepareThreadConnection({ paths, runtime, scopedOptions, skillRoots, remote, localCwd,
            approvalPolicy, experimentalApi, dependencies });
          lease = await getRuntimePool().acquire({ key: connection.key, start: connection.start, threadId: resumeId, handlers, signal });
          run.client = lease.client;
          runtime = lease.runtime;
          removeCloseListener = run.client.onClose((error) => rejectTurn?.(error));
          checkAbort();
          const threadParams: any = {
            model: options.runtime.model, modelProvider: 'privatearchive', cwd: localCwd,
            approvalPolicy: !remote && policy.executeMode !== 'deny' ? approvalPolicy.approvalPolicy : 'never',
            config: { ...connection.threadConfig, default_permissions: connection.permissionProfile }, developerInstructions
          };
          const oldThreadMissing = firstTurn.state === 'uncertain' && firstTurn.threadId
            ? await readFirstTurnHistory(firstTurn, lease, signal, checkAbort) : false;
          if (resumeId && lease.hasThread(resumeId)) {
            run.threadId = resumeId;
            lease.bindThread(run.threadId);
            const current = await run.client.request('thread/goal/get', { threadId: run.threadId });
            lifecycle.accept('thread/goal/updated', { goal: current.goal || null });
          } else {
            await resumeOrStartThread({ run, lease, resumeId, threadParams, dynamicTools, firstTurn,
              oldThreadMissing, checkAbort, conversation });
          }
          if (!run.threadId) throw new Error('codex_thread_id_missing');
          threadReady = true;
          session.persist();
          emit({ type: 'codex_thread', output: { threadId: run.threadId } });
        };
        const runTurn = createCodexTurnRunner({ run, session, firstTurn, input, signal, lifecycle, checkAbort, interrupt });
        await connectThread(saved?.threadId);
        if (firstTurn.state !== 'pending') releaseMemory();
        if (remote && (conversation.freshNativeThread || firstTurn.state === 'pending')) {
          const instructions = await context.backend.readFile('AGENTS.md', { maxBytes: 32 * 1024, signal }).catch(() => null);
          checkAbort();
          if (instructions?.length) input.splice(conversation.importedHistory ? 1 : 0, 0,
            textInput(JSON.stringify({ remote_workspace_instructions: instructions.toString('utf8') })));
        }
        const preparingMemory = firstTurn.prepareMemory({ input, runtime, developerInstructions, dynamicTools, checkAbort,
          approve: (args, waitSignal = signal) => requestCodexToolApproval(
            { ...options, runId, approvalOwner, toolName: 'workspace_memory', rejectOnApprovalTimeout: true },
            { ...args, threadId: run.threadId, itemId: `memory-${runId}`, remote }, 'write', waitSignal, emit)
        });
        if (preparingMemory) await preparingMemory;
        let turn;
        try { turn = await runTurn('turn/start', { input }, goalObjective ? { objective: goalObjective, status: 'active', origin: 'user' } : null); }
        finally { firstTurn.clearReference(); }
        const retryWindow = !run.inputHandoff && turn?.status === 'failed' ? recoveryContextWindow(runtime, turn.error) : 0;
        const resumeGoalAfterRecovery = retryWindow && lifecycle.pursuedGoal && lifecycle.goal?.status === 'blocked';
        if (retryWindow) {
          emit({ type: 'runtime_retry', output: { reason: 'context_window_exceeded', contextWindowTokens: retryWindow } });
          removeCloseListener();
          expireCodexApprovals(options.dataRoot, approvalOwner);
          await lease.close();
          await lease.release();
          lease = null;
          run.client = null;
          runtime = { ...runtime, contextWindowTokens: retryWindow };
          await connectThread(run.threadId);
          turn = await runTurn('thread/compact/start', {});
          if (turn?.status === 'completed') {
            turn = await runTurn('turn/start', { input: [textInput(
              'Continue the task from the previous interrupted turn using the compacted history. Do not repeat completed tool actions.'
            )] }, resumeGoalAfterRecovery ? { status: 'active', origin: 'automatic' } : null);
          }
        }
        checkAbort();
        const finalText = run.inputHandoff || projection.finish();
        if (!run.inputHandoff && turn?.status !== 'completed') {
          if (turn?.status === 'interrupted') throw abortError();
          const error: any = new Error(turn?.error?.message || 'codex_turn_failed');
          error.agenticFinalText = finalText;
          throw error;
        }
        const goal = lifecycle.pursuedGoal ? lifecycle.goal : null;
        if (run.inputKind) session.requestReply(run.inputKind);
        emit({ type: 'done', output: { status: 'completed', engine: 'codex', ...(goal ? { goal } : {}) } });
        return { ok: true, status: 'completed', finalText, events, finishReason: 'stop',
          ...(goal ? { goal } : {}),
          messages: [...messages, { role: 'assistant', content: finalText }],
          codexThreadId: run.threadId, codexTurnId: run.turnId, sessionId: run.threadId };
      } catch (error) {
        checkAbort();
        throw error;
      } finally {
        try {
          releaseMemory();
          signal.removeEventListener('abort', interrupt);
          if (signal.aborted) interrupt();
          await interruption;
          controller.abort('codex_run_finished');
          await Promise.allSettled(kbToolTasks);
          removeCloseListener();
          expireCodexApprovals(options.dataRoot, approvalOwner);
        } finally {
          try {
            if (lease) {
              if (!threadReady || run.turnRunning) await lease.close();
              await lease.release();
            }
          }
          finally {
            active.delete(activeKey);
            finishCleanup();
          }
        }
      }
    }
  };
}

async function shutdownCodexRuns() {
  const entries = [...active.values()];
  for (const entry of entries) entry.controller.abort('application_shutdown');
  await Promise.allSettled(entries.map((entry) => entry.closed));
  await Promise.all([...runtimePools].map(pool => pool.shutdown()));
  runtimePools.clear();
}

module.exports = { createCodexRunService, shutdownCodexRuns, codexProcessOptions, userInput };
