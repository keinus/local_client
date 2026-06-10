/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  openAgenticSessionDb,
  createAgenticSession,
  appendAgenticMessage,
  appendAgenticToolEvent,
  completeAgenticSession,
  recordAgenticRun,
  listAgenticRuns,
  listAgenticSessionMessages,
  searchAgenticMessages
} = require('../src/agentic/sessionDb');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { agenticStateDbPath } = require('../src/agentic/privateHome');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?").get(name));
}

function tableColumns(db, name) {
  return new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((row) => row.name));
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-session-db-'));
  const db = openAgenticSessionDb(dataRoot);
  try {
    assert(fs.existsSync(agenticStateDbPath(dataRoot)), 'state.sqlite should be created');
    for (const table of [
      'agentic_workspaces',
      'sessions',
      'messages',
      'messages_fts',
      'messages_fts_trigram',
      'tool_events',
      'prompt_snapshots',
      'runs',
      'processes',
      'approvals'
    ]) {
      assert(tableExists(db, table), `missing table ${table}`);
    }
    const sessions = tableColumns(db, 'sessions');
    for (const column of ['id', 'source', 'workspace_id', 'parent_session_id', 'model', 'system_prompt', 'status', 'input_tokens', 'total_cost']) {
      assert(sessions.has(column), `sessions missing ${column}`);
    }
  } finally {
    db.close();
  }

  const sessionId = createAgenticSession(dataRoot, {
    id: 'session_smoke',
    source: 'agentic',
    workspaceId: 'ws_session_smoke',
    threadId: 'thread-smoke',
    parentSessionId: 'parent-session',
    model: 'smoke-model',
    systemPrompt: 'stable system prompt'
  });
  appendAgenticMessage(dataRoot, sessionId, { role: 'user', content: 'hello agentic searchable text' });
  appendAgenticMessage(dataRoot, sessionId, { role: 'assistant', content: 'assistant answer' });
  appendAgenticToolEvent(dataRoot, {
    sessionId,
    runId: 'run_smoke',
    type: 'tool_result',
    tool: 'read_file',
    output: { ok: true }
  });
  recordAgenticRun(dataRoot, {
    runId: 'run_smoke',
    sessionId,
    workspaceId: 'ws_session_smoke',
    threadId: 'thread-smoke',
    model: 'smoke-model',
    finalText: 'done',
    stats: { tool_call_count: 1 },
    events: [{ type: 'tool_result', tool: 'read_file' }]
  });
  completeAgenticSession(dataRoot, sessionId, { endReason: 'done' });

  const messages = listAgenticSessionMessages(dataRoot, sessionId, 10);
  assert(messages.length === 2, 'messages should be listed');
  assert(searchAgenticMessages(dataRoot, 'searchable', { workspaceId: 'ws_session_smoke' }).length >= 1, 'FTS search should find message');
  const runs = listAgenticRuns(dataRoot, 'thread-smoke', 5, { includeEvents: true });
  assert(runs.length === 1 && runs[0].final_text === 'done', 'run should be listed');

  const longEvents = [
    { type: 'step_start', step: 1 },
    ...Array.from({ length: 650 }, (_value, index) => ({
      type: 'text_delta',
      step: 1,
      text: `chunk-${index}\n`
    })),
    { type: 'step_finish', step: 1, finishReason: 'stop' }
  ];
  recordAgenticRun(dataRoot, {
    runId: 'run_long_stream',
    sessionId,
    workspaceId: 'ws_session_smoke',
    threadId: 'thread-smoke',
    model: 'smoke-model',
    finalText: 'long stream done',
    events: longEvents
  });
  const longRun = listAgenticRuns(dataRoot, 'thread-smoke', 5, { includeEvents: true }).find((row) => row.run_id === 'run_long_stream');
  const restoredText = (Array.isArray(longRun?.events) ? longRun.events : [])
    .filter((event) => event.type === 'text_delta')
    .map((event) => String(event.text || ''))
    .join('');
  assert(restoredText.includes('chunk-0'), 'stored long stream should preserve first text delta');
  assert(restoredText.includes('chunk-649'), 'stored long stream should preserve final text delta beyond the old event cap');

  const store = createAgenticSessionStore(dataRoot);
  store.appendRun({
    runId: 'run_wrapper',
    threadId: 'thread-wrapper',
    model: 'smoke-model',
    finalText: 'wrapper done',
    messages: [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'wrapper user' },
      { role: 'assistant', content: 'wrapper done' }
    ],
    stats: { step_count: 1 }
  });
  assert(store.getStorePath() === agenticStateDbPath(dataRoot), 'wrapper should point to state.sqlite');
  assert(store.listRuns('thread-wrapper', 1)[0].final_text === 'wrapper done', 'wrapper listRuns should use db');
  assert(store.listMessages('thread-wrapper', 10).some((row) => row.content === 'wrapper user'), 'wrapper listMessages should use db');

  console.log(JSON.stringify({ ok: true, dbPath: agenticStateDbPath(dataRoot) }));
}

main();
