const { captureErrorDiagnostics, diagnosticExecutionContext } = require('../errorDiagnostics');
const { completionForRun, taskStatusForCompletion } = require('./completionStatus');
const { mergeRunStatus } = require('./runStatus');

function createDesktopRunCoordinator(options: any = {}) {
  const active = new Map();
  const recentResults = new Map();
  const now = options.now || (() => new Date().toISOString());

  function publicSnapshot(entry) {
    const { workspaceRoot: _workspaceRoot, ...run } = entry.run;
    return {
      ...run,
      accepted: entry.run.status === 'running',
      events: entry.events.map((event) => ({ ...event })),
      lastSequence: entry.sequence
    };
  }

  function publish(envelope) {
    if (!envelope) return;
    try {
      options.publishEvent?.(envelope);
    } catch {
      // Renderer delivery is best-effort; Main owns the run.
    }
  }

  function eventTextDelta(event: any = {}) {
    const type = String(event.type || '').trim();
    if (!['text_delta', 'step_text_delta', 'section_delta'].includes(type)) return '';
    return String(event.text || event.delta || '');
  }

  function eventReasoningDelta(event: any = {}) {
    const type = String(event.type || '').trim();
    if (type !== 'reasoning_delta' && !event.reasoning) return '';
    return String(event.reasoning || event.reasoning_delta || '');
  }

  function eventAttemptId(event: any = {}) {
    return String(event.attemptId || event.attempt_id || '').trim();
  }

  function appendEvent(entry, rawEvent, publishNow = true, terminalEvent = false) {
    if (entry.terminal && !terminalEvent) return null;
    if (String(rawEvent?.type || '') === 'run_terminal' && !terminalEvent) return null;
    const eventType = String(rawEvent?.type || '').trim();
    const attemptId = eventAttemptId(rawEvent);
    let attemptSnapshot = attemptId ? entry.attemptSnapshots?.get(attemptId) : null;
    if (eventType === 'model_attempt_start' && attemptId) {
      attemptSnapshot = {
        liveOutputChars: String(entry.run.liveOutput || '').length,
        liveThinkingChars: String(entry.run.liveThinking || '').length
      };
      entry.attemptSnapshots.set(attemptId, attemptSnapshot);
    }
    const eventOutput = rawEvent?.output && typeof rawEvent.output === 'object'
      ? rawEvent.output
      : {};
    const enrichedRawEvent = attemptSnapshot && ['model_attempt_start', 'model_attempt_superseded'].includes(eventType)
      ? {
          ...rawEvent,
          output: {
            ...eventOutput,
            liveOutputChars: attemptSnapshot.liveOutputChars,
            liveThinkingChars: attemptSnapshot.liveThinkingChars
          }
        }
      : rawEvent;
    const sequence = entry.sequence + 1;
    entry.sequence = sequence;
    const event = { ...(enrichedRawEvent || {}), ipcSequence: sequence };
    entry.events.push(event);
    entry.run.events = entry.events;
    if (eventType === 'completion_evidence') {
      entry.run.completionEvidence = event.output;
      entry.run.taskStatus = taskStatusForCompletion(event.output);
    }
    entry.run.lastSequence = sequence;
    if (eventType === 'model_attempt_superseded' && attemptSnapshot) {
      entry.run.liveOutput = String(entry.run.liveOutput || '').slice(0, attemptSnapshot.liveOutputChars);
      entry.run.liveThinking = String(entry.run.liveThinking || '').slice(0, attemptSnapshot.liveThinkingChars);
      entry.attemptSnapshots.delete(attemptId);
    } else if (eventType === 'model_attempt_commit' && attemptId) {
      entry.attemptSnapshots.delete(attemptId);
    }
    const text = eventTextDelta(event);
    if (text) entry.run.liveOutput = `${String(entry.run.liveOutput || '')}${text}`;
    const reasoning = eventReasoningDelta(event);
    if (reasoning) entry.run.liveThinking = `${String(entry.run.liveThinking || '')}${reasoning}`;
    entry.run.updatedAt = now();
    const envelope = {
      runId: entry.run.runId,
      workspaceId: entry.run.workspaceId,
      threadId: entry.run.threadId,
      sequence,
      event
    };
    if (publishNow) publish(envelope);
    return envelope;
  }

  async function persist(entry) {
    let saved;
    try {
      saved = await options.persistRun?.(publicSnapshot(entry), {
        workspaceRoot: String(entry.run.workspaceRoot || ''), history: entry.history
      });
    } catch (error) {
      options.onPersistenceError?.(error, entry.run);
      return false;
    }
    if (saved && entry.terminal && entry.run.status === 'completed' && entry.run.ok) {
      try { await options.onCompletedPersisted?.(saved, entry.executeOptions); }
      catch { /* Workspace memory processing does not change the saved run. */ }
    }
    return true;
  }

  function rememberResult(runId, result) {
    recentResults.delete(runId);
    recentResults.set(runId, result);
    while (recentResults.size > 100) {
      recentResults.delete(recentResults.keys().next().value);
    }
  }

  function copyResultMetadata(target, result: any = {}) {
    const keys = [
      'finishReason',
      'messages',
      'stats',
      'systemMessage',
      'systemPrompt',
      'sessionId',
      'codexThreadId',
      'codexTurnId',
      'persistedIncrementally',
      'keepSessionOpen',
      'longLivedSession',
      'steps',
      'toolCalls',
      'completionEvidence',
      'taskStatus'
    ];
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(result, key)) target[key] = result[key];
    }
  }

  async function finish(entry, terminalEnvelope) {
    const result = publicSnapshot(entry);
    entry.result = result;
    if (!await persist(entry)) terminalEnvelope.event.output.historySaved = false;
    if (entry.controller.signal.aborted) result.stopRequested = true;
    publish(terminalEnvelope);
    active.delete(entry.run.runId);
    rememberResult(entry.run.runId, result);
    options.onSettled?.(result);
    return result;
  }

  async function settle(entry, rawResult: any = {}) {
    if (entry.terminal) return entry.result;
    entry.terminal = true;
    const status = ['completed', 'waiting_approval'].includes(String(rawResult.status || ''))
      ? String(rawResult.status)
      : 'completed';
    const finalText = String(rawResult.finalText || '');
    Object.assign(entry.run, {
      ok: rawResult.ok !== false,
      ...mergeRunStatus({}, { ...rawResult, status }),
      finalText,
      liveOutput: String(entry.run.liveOutput || finalText),
      completedAt: now(),
      updatedAt: now()
    });
    copyResultMetadata(entry.run, rawResult);
    entry.run.completionEvidence = completionForRun(entry.run);
    entry.run.taskStatus = taskStatusForCompletion(entry.run.completionEvidence);
    const terminalEnvelope = appendEvent(entry, {
      type: 'run_terminal',
      output: {
        ok: entry.run.ok,
        status,
        statusDetail: entry.run.statusDetail,
        finalText: entry.run.finalText,
        taskStatus: entry.run.taskStatus,
        completionEvidence: entry.run.completionEvidence,
        completedAt: entry.run.completedAt
      }
    }, false, true);
    return await finish(entry, terminalEnvelope);
  }

  function normalizedErrorDetails(error, entry) {
    return captureErrorDiagnostics(error, diagnosticExecutionContext(entry.events, {
      currentFunction: 'settleFailure', sourceFile: 'src/agentic/desktopRunCoordinator.ts', phase: 'run_failure',
      runId: entry.run.runId, threadId: entry.run.threadId, workspaceId: entry.run.workspaceId,
      model: entry.run.model, startedAt: entry.run.startedAt
    }));
  }

  async function settleFailure(entry, error) {
    if (entry.terminal) return entry.result;
    const cancelled = entry.controller.signal.aborted || (error?.name === 'AbortError' && !/timeout/i.test(String(error.code || error.message || '')));
    const status = cancelled ? 'cancelled' : 'failed';
    const finalResponse = !cancelled && error?.agenticFinalText ? { finalText: error.agenticFinalText } : {};
    const errorDetails = cancelled ? null : normalizedErrorDetails(error, entry);
    const message = cancelled
      ? 'agentic_run_cancelled'
      : errorDetails.message;
    const completedAt = now();
    if (!cancelled) {
      appendEvent(entry, {
        type: 'run_error',
        step: Number(errorDetails?.context?.step || 0),
        errorDetails,
        message,
        output: {
          ok: false,
          status,
          error: message,
          errorDetails
        }
      });
    }
    entry.terminal = true;
    Object.assign(entry.run, {
      ok: false,
      ...mergeRunStatus({}, { status, error: message }),
      ...finalResponse,
      error: message,
      errorDetails,
      ...(cancelled ? { canceledAt: completedAt } : {}),
      completedAt,
      updatedAt: completedAt
    });
    entry.run.completionEvidence = completionForRun(entry.run);
    entry.run.taskStatus = taskStatusForCompletion(entry.run.completionEvidence);
    const terminalEnvelope = appendEvent(entry, {
      type: 'run_terminal',
      message,
      output: {
        ok: false,
        status,
        statusDetail: entry.run.statusDetail,
        ...finalResponse,
        error: message,
        errorDetails,
        taskStatus: entry.run.taskStatus,
        completionEvidence: entry.run.completionEvidence,
        completedAt: entry.run.completedAt
      }
    }, false, true);
    return await finish(entry, terminalEnvelope);
  }

  function findActiveRun({ workspaceId, threadId }) {
    for (const { run } of active.values()) {
      if (run.workspaceId === workspaceId && run.threadId === threadId) return run;
    }
    return null;
  }

  function start({ run, executeOptions, history, queued }: any = {}) {
    const runId = String(run?.runId || '').trim();
    if (!runId) throw new Error('run_id_required');
    if (active.has(runId)) throw new Error('agentic_run_already_active');
    if (run.workspaceId && run.threadId && findActiveRun(run)) throw new Error('agentic_thread_already_running');
    if (!options.runService || typeof options.runService.execute !== 'function') {
      throw new Error('agentic_run_service_required');
    }
    const controller = new AbortController();
    const initialEvents = Array.isArray(run.events)
      ? run.events.map((event) => ({ ...event }))
      : [];
    const initialSequence = Math.max(
      0,
      Number(run.lastSequence || run.last_sequence || 0) || 0,
      ...initialEvents.map((event) => Number(event.ipcSequence || event.ipc_sequence || 0) || 0)
    );
    const startedAt = run.startedAt || now();
    const entry: any = {
      executeOptions,
      run: {
        ...run,
        status: 'running',
        startedAt,
        updatedAt: startedAt,
        events: initialEvents,
        lastSequence: initialSequence
      },
      controller,
      history,
      events: initialEvents,
      sequence: initialSequence,
      attemptSnapshots: new Map(),
      terminal: false,
      result: null,
      settled: null
    };
    recentResults.delete(runId);
    active.set(runId, entry);
    entry.started = persist(entry);
    entry.settled = entry.started
      .then((saved) => {
        if (!saved && options.requireInitialPersist) throw new Error('agentic_workspace_history_write_failed');
        if (queued) {
          const { model, prompt, rawPrompt, attachments, workspaceAttachments, agenticCommand } = entry.run;
          appendEvent(entry, { type: 'queued_run_started', output: { model, prompt, rawPrompt, attachments, workspaceAttachments, agenticCommand, startedAt } });
        }
        return options.runService.execute({
          ...(executeOptions || {}),
          signal: controller.signal,
          onSteerReady: handler => { entry.steer = handler; },
          onUserInputReady: handler => { entry.answerUserInput = handler; },
          onEvent: (event) => appendEvent(entry, event)
        });
      })
      .then((result) => settle(entry, result))
      .catch((error) => settleFailure(entry, error));
    return publicSnapshot(entry);
  }

  function getSnapshot(runId) {
    const entry = active.get(String(runId || '').trim());
    return entry ? publicSnapshot(entry) : null;
  }

  function listSnapshots(filter: any = {}) {
    return [...active.values()]
      .filter((entry) => !filter.workspaceId || entry.run.workspaceId === filter.workspaceId)
      .filter((entry) => !filter.threadId || entry.run.threadId === filter.threadId)
      .map(publicSnapshot);
  }

  async function steer({ runId, workspaceId, threadId }, input) {
    const entry = active.get(runId);
    if (!entry || entry.terminal || entry.controller.signal.aborted || entry.run.workspaceId !== workspaceId || entry.run.threadId !== threadId) {
      throw new Error('no_active_run');
    }
    if (!entry.steer) throw new Error('agentic_steer_unavailable');
    await entry.steer(input);
  }

  function answerUserInput({ runId, workspaceId, threadId }, input) {
    const entry = active.get(runId);
    if (!entry?.answerUserInput || entry.terminal || entry.controller.signal.aborted
      || entry.run.workspaceId !== workspaceId || entry.run.threadId !== threadId) {
      throw new Error('agentic_user_input_expired');
    }
    entry.answerUserInput(input);
  }

  async function waitForRun(runId) {
    const id = String(runId || '').trim();
    const entry = active.get(id);
    if (entry?.settled) return await entry.settled;
    return recentResults.get(id) || null;
  }

  async function waitForEntry(entry, timeoutMs = 5000) {
    let timer;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
      timer.unref?.();
    });
    try {
      return await Promise.race([entry.settled, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function cancel(runId, reason = 'agentic_run_cancelled') {
    const id = String(runId || '').trim();
    const entry = active.get(id);
    if (!entry) return { ok: false, runId: id, reason: 'no_active_run' };
    if (!entry.controller.signal.aborted) entry.controller.abort(reason);
    return await waitForEntry(entry) || { ok: true, runId: id, status: 'cancelling' };
  }

  async function shutdown(reason = 'app_shutdown') {
    const entries = [...active.values()];
    for (const entry of entries) {
      if (!entry.controller.signal.aborted) entry.controller.abort(reason);
    }
    await Promise.allSettled(entries.map((entry) => waitForEntry(entry)));
  }

  return {
    start,
    waitForStart: runId => active.get(runId)?.started,
    getSnapshot,
    getRecentResult: runId => recentResults.get(runId),
    findActiveRun,
    listSnapshots,
    cancel,
    steer,
    answerUserInput,
    waitForRun,
    shutdown
  };
}

module.exports = { createDesktopRunCoordinator };
