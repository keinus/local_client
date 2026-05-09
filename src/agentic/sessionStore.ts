const fs = require('node:fs');
const path = require('node:path');

function agenticHistoryPath(dataRoot) {
  return path.join(String(dataRoot || ''), 'agentic-history.json');
}

function normalizeState(raw) {
  const parsed = raw && typeof raw === 'object' ? raw : {};
  return {
    runs: Array.isArray(parsed.runs) ? parsed.runs : []
  };
}

function normalizeMessageForStore(message: any = {}) {
  const role = String(message.role || '').trim();
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: typeof message.content === 'string' ? message.content.slice(0, 120000) : ''
  };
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
  const filePath = agenticHistoryPath(dataRoot);

  function readState() {
    if (!fs.existsSync(filePath)) return normalizeState(null);
    try {
      return normalizeState(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    } catch {
      return normalizeState(null);
    }
  }

  function writeState(state) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  function appendRun(run: any = {}) {
    const state = readState();
    state.runs.push({
      run_id: String(run.runId || run.run_id || `agentic-${Date.now()}`),
      thread_id: String(run.threadId || run.thread_id || 'default'),
      request_id: String(run.requestId || run.request_id || ''),
      model: String(run.model || ''),
      created_at: Number(run.createdAt || Date.now()),
      completed_at: Number(run.completedAt || Date.now()),
      final_text: String(run.finalText || run.final_text || '').slice(0, 120000),
      events: Array.isArray(run.events) ? run.events.slice(0, 200) : [],
      messages: projectAgenticMessagesForOpenAi(run.messages).slice(-200),
      stats: run.stats && typeof run.stats === 'object' ? run.stats : {}
    });
    state.runs = state.runs.slice(-200);
    writeState(state);
  }

  function listRuns(threadId = '', limit = 20) {
    const normalizedThreadId = String(threadId || '').trim();
    return readState().runs
      .filter((row) => !normalizedThreadId || row.thread_id === normalizedThreadId)
      .sort((a, b) => Number(b.completed_at || 0) - Number(a.completed_at || 0))
      .slice(0, Math.max(1, Math.min(100, Number(limit || 20))));
  }

  function listMessages(threadId = '', limit = 200) {
    const runs = listRuns(threadId, 100).reverse();
    const rows = [];
    for (const run of runs) {
      for (const message of projectAgenticMessagesForOpenAi(run.messages)) {
        rows.push({
          ...message,
          run_id: run.run_id,
          thread_id: run.thread_id
        });
      }
    }
    return rows.slice(-Math.max(1, Math.min(1000, Number(limit || 200))));
  }

  return {
    appendRun,
    listRuns,
    listMessages,
    getStorePath() {
      return filePath;
    }
  };
}

module.exports = {
  createAgenticSessionStore,
  agenticHistoryPath,
  projectAgenticMessagesForOpenAi
};
