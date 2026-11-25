const {
  createAgenticSession,
  appendAgenticToolEvent,
  completeAgenticSession,
  compactAgenticEventsForStorage,
  getAgenticRun,
  recordAgenticRun,
  listAgenticRuns,
  listAgenticSessionMessages
} = require('./sessionDb');
const { agenticStateDbPath } = require('./privateHome');
const { repairAgenticContext } = require('./contextStore');
const { completionForRun, taskStatusForCompletion } = require('./completionStatus');

function normalizeMessageForStore(message: any = {}) {
  const role = String(message.role || '').trim();
  if (!['user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: typeof message.content === 'string' ? message.content : ''
  };
  if (message.id) out.id = message.id;
  if (Array.isArray(message.responsesItems)) out.responsesItems = JSON.parse(JSON.stringify(message.responsesItems));
  if (message.agenticInternal) out.agenticInternal = message.agenticInternal;
  if (message.reasoning_content || message.reasoning) out.reasoning_content = message.reasoning_content || message.reasoning;
  if (message.name) out.name = String(message.name || '').trim().slice(0, 128);
  if (message.tool_call_id) out.tool_call_id = String(message.tool_call_id || '').trim().slice(0, 256);
  if (Array.isArray(message.tool_calls)) {
    out.tool_calls = message.tool_calls.slice(0, 20).map((call) => JSON.parse(JSON.stringify(call)));
  }
  return out;
}

function projectAgenticMessagesForOpenAi(messages) {
  return (Array.isArray(messages) ? messages : [])
    .map(normalizeMessageForStore)
    .filter(Boolean);
}

function createAgenticSessionStore(dataRoot) {
  function appendRun(run: any = {}) {
    const runId = String(run.runId || run.run_id || `agentic-${Date.now()}`);
    const requestedSessionId = String(run.sessionId || run.session_id || runId);
    const rawMessages = Array.isArray(run.messages) ? run.messages : [];
    const firstSystem = rawMessages.find((message) => String(message?.role || '').trim() === 'system');
    const messages = projectAgenticMessagesForOpenAi(run.messages);
    const events = compactAgenticEventsForStorage(run.events);
    const systemPrompt = String(
      run.systemPrompt ||
      run.system_prompt ||
      run.systemMessage?.content ||
      run.system_message?.content ||
      firstSystem?.content ||
      ''
    );
    const promptSnapshotHash = String(
      run.promptSnapshotHash ||
      run.prompt_snapshot_hash ||
      run.systemMessage?.promptSnapshotHash ||
      run.system_message?.promptSnapshotHash ||
      firstSystem?.promptSnapshotHash ||
      ''
    );
    const sessionId = createAgenticSession(dataRoot, {
      id: requestedSessionId,
      source: 'agentic',
      workspaceId: run.workspaceId || run.workspace_id || '',
      threadId: run.threadId || run.thread_id || 'default',
      model: run.model || '',
      systemPrompt,
      promptSnapshotHash,
      startedAt: run.createdAt || run.created_at || Date.now()
    });
    if (run.persistedIncrementally !== true || sessionId !== requestedSessionId) {
      // Repair the request projection atomically while retaining archived raw
      // history. Rebuilding from a compacted in-memory copy would erase evidence.
      repairAgenticContext(dataRoot, sessionId, messages);
      for (const event of events) {
        appendAgenticToolEvent(dataRoot, {
          sessionId,
          runId,
          type: event.type || '',
          tool: event.tool || '',
          callId: event.callId || event.call_id || '',
          input: event.input,
          output: event.output,
          error: event.error || ''
        });
      }
    }
    recordAgenticRun(dataRoot, {
      runId,
      sessionId,
      workspaceId: run.workspaceId || run.workspace_id || '',
      threadId: run.threadId || run.thread_id || 'default',
      requestId: run.requestId || run.request_id || '',
      model: run.model || '',
      status: run.status || 'completed',
      createdAt: run.createdAt || run.created_at || Date.now(),
      completedAt: run.completedAt || run.completed_at || Date.now(),
      finalText: run.finalText || run.final_text || '',
      events,
      stats: { ...(run.stats && typeof run.stats === 'object' ? run.stats : {}),
        completionEvidence: completionForRun(run), taskStatus: taskStatusForCompletion(completionForRun(run)) }
    });
    if (run.keepSessionOpen === true || run.longLivedSession === true || run.keep_session_open === true) {
      return;
    }
    completeAgenticSession(dataRoot, sessionId, {
      status: run.status || 'completed',
      endedAt: run.completedAt || run.completed_at || Date.now(),
      endReason: run.endReason || run.end_reason || 'completed'
    });
  }

  function attachMessages(run, options: any = {}) {
    if (!run?.session_id) return run;
    const limit = Math.max(1, Math.min(1000, Number(options.messageLimit || options.message_limit || 200)));
    return {
      ...run,
      messages: listAgenticSessionMessages(dataRoot, run.session_id, limit, {
        workspaceId: options.workspaceId || options.workspace_id,
        threadId: run.thread_id
      })
    };
  }

  function listRuns(threadId = '', limit = 20, options: any = {}) {
    const includeMessages = options.includeMessages === true || options.include_messages === true;
    const runs = listAgenticRuns(dataRoot, threadId, limit, {
      workspaceId: options.workspaceId || options.workspace_id,
      includeEvents: options.includeEvents === true || options.include_events === true
    });
    return includeMessages
      ? runs.map((run) => attachMessages(run, options))
      : runs;
  }

  function getRun(runId, options: any = {}) {
    const run = getAgenticRun(dataRoot, runId, {
      workspaceId: options.workspaceId || options.workspace_id,
      threadId: options.threadId || options.thread_id || '',
      includeEvents: options.includeEvents !== false && options.include_events !== false
    });
    return options.includeMessages === false && options.include_messages === false
      ? run
      : attachMessages(run, options);
  }

  function listMessages(threadId = '', limit = 200, options: any = {}) {
    const workspaceId = options.workspaceId || options.workspace_id;
    const runs = listRuns(threadId, 100, { workspaceId }).reverse();
    const rows = [];
    const seenSessionIds = new Set();
    for (const run of runs) {
      if (!run.session_id || seenSessionIds.has(run.session_id)) continue;
      seenSessionIds.add(run.session_id);
      for (const message of listAgenticSessionMessages(dataRoot, run.session_id, 1000, { workspaceId, threadId: run.thread_id })) {
        rows.push({
          role: message.role,
          content: message.content,
          name: message.name,
          tool_call_id: message.tool_call_id,
          tool_calls: message.tool_calls,
          ...(message.responsesItems ? { responsesItems: message.responsesItems } : {}),
          run_id: run.run_id,
          thread_id: run.thread_id
        });
      }
    }
    return rows.slice(-Math.max(1, Math.min(1000, Number(limit || 200))));
  }

  return {
    appendRun,
    getRun,
    listRuns,
    listMessages,
    getStorePath() {
      return agenticStateDbPath(dataRoot);
    }
  };
}

module.exports = {
  createAgenticSessionStore,
  projectAgenticMessagesForOpenAi
};
