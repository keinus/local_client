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
  truncateAgenticSessionMessages,
  getAgenticThread,
  upsertAgenticThread,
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

function checkScopedConversationHistory(dataRoot) {
  const store = createAgenticSessionStore(dataRoot);
  const threadId = 'same-app-thread';
  const workspaceA = 'project-a';
  const workspaceB = 'project-b';
  const seedSession = (id, workspaceId) => createAgenticSession(dataRoot, { id, threadId, workspaceId });
  const seedRun = (id, sessionId, workspaceId, day) => recordAgenticRun(dataRoot, { runId: id, threadId, sessionId, workspaceId,
    finalText: id, completedAt: new Date(Date.UTC(2025, 0, day)).toISOString() });
  const scopedRuns = (workspaceId, limit = 20) => store.listRuns(threadId, limit, { workspaceId, includeMessages: true });

  const own = seedSession('owned-by-b', workspaceB);
  appendAgenticMessage(dataRoot, own, { role: 'user', content: 'same project transcript' });
  seedRun('attributable-legacy', own, '', 1);
  seedRun('owned-by-b-run', own, workspaceB, 2);
  const ambiguous = seedSession('unattributed', '');
  seedRun('unattributed-legacy', ambiguous, '', 3);
  const foreign = seedSession('owned-by-a', workspaceA);
  seedRun('newer-foreign-run', foreign, workspaceA, 4);
  const limited = scopedRuns(workspaceB, 1);
  assert(limited.length === 1 && limited[0].run_id === 'owned-by-b-run', 'scope SQLite history before applying the latest-run limit');
  const restored = scopedRuns(workspaceB);
  assert(restored.length === 2 && restored.every(run => run.messages[0]?.content === 'same project transcript'),
    'restore same-workspace legacy runs only when the session identifies their owner');

  const alias = seedSession('ambiguous-session', workspaceA);
  appendAgenticMessage(dataRoot, alias, { role: 'user', content: 'unattributable mixed transcript' });
  seedRun('explicit-a', alias, workspaceA, 5);
  seedRun('explicit-b', alias, workspaceB, 6);
  seedRun('ambiguous-legacy', alias, '', 7);
  for (const [scope, expected] of [[workspaceA, 'explicit-a'], [workspaceB, 'explicit-b']]) {
    const rows = scopedRuns(scope).filter(run => run.session_id === alias);
    assert(rows.length === 1 && rows[0].final_text === expected && rows[0].messages.length === 0,
      'conflicting session owners must retain only the answer explicitly assigned to each workspace');
  }
  assert(!store.getRun('explicit-a', { workspaceId: workspaceB }), 'a scoped run lookup must reject a foreign run id');
  assert(!store.listMessages(threadId, 200, { workspaceId: workspaceA }).some(row => row.content.includes('mixed transcript')),
    'scoped message lists must discard mixed session rows');

  for (const [scope, id] of [[workspaceA, 'new-a'], [workspaceB, 'new-b'], [workspaceB, 'next-b']]) {
    store.appendRun({ runId: id, sessionId: 'reused-provider-session', threadId, workspaceId: scope,
      messages: [{ role: 'user', content: id + ' prompt' }], finalText: id + ' answer' });
  }
  const storedA = store.getRun('new-a', { workspaceId: workspaceA });
  const storedB = store.getRun('new-b', { workspaceId: workspaceB });
  assert(storedA.session_id !== storedB.session_id && storedB.session_id === store.getRun('next-b', { workspaceId: workspaceB }).session_id,
    'new writes sharing a provider session id need separate, stable owner-scoped transcripts');
  assert(storedA.messages.some(row => row.content === 'new-a prompt') && !storedA.messages.some(row => row.content === 'new-b prompt'),
    'the original session owner must keep its own prompt after a foreign write');
  assert(storedB.messages.some(row => row.content === 'new-b prompt') && !storedB.messages.some(row => row.content === 'new-a prompt'),
    'the other owner must retain its own restorable prompt');
}

function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-session-db-'));
  const db = openAgenticSessionDb(dataRoot);
  try {
    assert(fs.existsSync(agenticStateDbPath(dataRoot)), 'state.sqlite should be created');
    for (const table of [
      'agentic_workspaces',
      'agentic_threads',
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
    const threads = tableColumns(db, 'agentic_threads');
    for (const column of ['thread_id', 'workspace_id', 'active_session_id', 'system_prompt', 'prompt_snapshot_hash', 'status']) {
      assert(threads.has(column), `agentic_threads missing ${column}`);
    }
  } finally {
    db.close();
  }

  upsertAgenticThread(dataRoot, {
    threadId: 'thread-smoke',
    workspaceId: 'ws_session_smoke',
    activeSessionId: 'session_smoke',
    systemPrompt: 'stable thread system prompt',
    promptSnapshotHash: 'hash-one',
    status: 'active'
  });
  upsertAgenticThread(dataRoot, {
    threadId: 'thread-smoke',
    workspaceId: 'ws_session_smoke',
    activeSessionId: 'session_smoke_2',
    systemPrompt: 'changed system prompt should not replace existing',
    promptSnapshotHash: 'hash-two',
    status: 'active'
  });
  const thread = getAgenticThread(dataRoot, 'thread-smoke', 'ws_session_smoke');
  assert(thread.activeSessionId === 'session_smoke_2', 'thread should update active session id');
  assert(thread.systemPrompt === 'stable thread system prompt', 'thread should keep first cached system prompt');
  assert(thread.promptSnapshotHash === 'hash-one', 'thread should keep first prompt snapshot hash');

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
  const nativeCalls = [{ id: 'native_db', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }];
  appendAgenticMessage(dataRoot, sessionId, { role: 'assistant', content: '', reasoning_content: 'native reasoning', tool_calls: nativeCalls });
  appendAgenticMessage(dataRoot, sessionId, { role: 'user', content: '<tool_response>{"ok":true}</tool_response>', agenticInternal: 'tool_result' });
  const restored = listAgenticSessionMessages(dataRoot, sessionId, 10);
  assert(JSON.stringify(restored[2].tool_calls) === JSON.stringify(nativeCalls), 'native tool calls must retain legacy array storage');
  assert(restored[2].reasoning === 'native reasoning', 'canonical reasoning must survive database storage');
  assert(restored[3].agenticInternal === 'tool_result', 'fallback results must not become real user constraints after reload');
  assert(searchAgenticMessages(dataRoot, 'searchable', { workspaceId: 'ws_session_smoke' }).length >= 1, 'FTS search should find message');

  const truncateSession = createAgenticSession(dataRoot, {
    id: 'session_truncate_smoke',
    source: 'agentic',
    workspaceId: 'ws_session_smoke',
    threadId: 'thread-smoke',
    model: 'smoke-model',
    systemPrompt: 'metadata system prompt'
  });
  appendAgenticMessage(dataRoot, truncateSession, { role: 'system', content: 'legacy system row' });
  appendAgenticMessage(dataRoot, truncateSession, { role: 'user', content: 'keep user' });
  appendAgenticMessage(dataRoot, truncateSession, { role: 'assistant', content: 'keep assistant' });
  appendAgenticMessage(dataRoot, truncateSession, { role: 'user', content: 'truncate-target user' });
  appendAgenticMessage(dataRoot, truncateSession, { role: 'assistant', content: 'truncate-target assistant' });
  const truncated = truncateAgenticSessionMessages(dataRoot, truncateSession, 2);
  assert(truncated.deleted === 2, 'truncate should delete rows beyond non-system keep count');
  const truncatedMessages = listAgenticSessionMessages(dataRoot, truncateSession, 10);
  assert(truncatedMessages.length === 3, 'truncate should keep legacy system row plus two history rows');
  assert(truncatedMessages.filter((row) => row.role !== 'system').length === 2, 'truncate should count only conversation history rows');
  assert(searchAgenticMessages(dataRoot, 'truncate-target', { workspaceId: 'ws_session_smoke' }).length === 0, 'truncate should remove FTS rows');

  const tailSession = createAgenticSession(dataRoot, {
    id: 'session_tail_restore_smoke',
    source: 'agentic',
    workspaceId: 'ws_session_smoke',
    threadId: 'thread-tail-smoke',
    model: 'smoke-model'
  });
  const tailDb = openAgenticSessionDb(dataRoot);
  try {
    const insert = tailDb.prepare(`
      INSERT INTO messages (id, session_id, seq, role, content, name, tool_call_id, tool_calls_json, reasoning, created_at)
      VALUES (?, ?, ?, 'user', ?, '', '', '', '', ?)
    `);
    const insertMany = tailDb.transaction(() => {
      for (let seq = 1; seq <= 1005; seq += 1) {
        insert.run(`tail-message-${seq}`, tailSession, seq, `tail marker ${seq}`, new Date(1700000000000 + seq).toISOString());
      }
    });
    insertMany();
  } finally {
    tailDb.close();
  }
  const restoredTail = listAgenticSessionMessages(dataRoot, tailSession, 1000);
  assert(restoredTail.length === 1000, 'tail restore should enforce the requested 1000-row limit');
  assert(restoredTail[0]?.seq === 6, `tail restore should start at seq 6, got ${restoredTail[0]?.seq}`);
  assert(restoredTail[restoredTail.length - 1]?.content === 'tail marker 1005', 'tail restore should include the newest message');

  const runs = listAgenticRuns(dataRoot, 'thread-smoke', 5, { includeEvents: true });
  assert(runs.length === 1 && runs[0].final_text === 'done', 'run should be listed');

  const longEvents = [
    { type: 'step_start', step: 1 },
    ...Array.from({ length: 650 }, (_value, index) => ({
      type: 'text_delta',
      step: 1,
      text: `chunk-${index}\n`
    })),
    { type: 'step_finish', step: 1, finishReason: 'stop' },
    { type: 'text_delta', callId: 'intro', text: '소개' },
    { type: 'text_delta', callId: 'answer', text: '그림 위' },
    { type: 'artifact_created', output: { artifact: { relativePath: 'output/image.png' } } },
    { type: 'text_delta', callId: 'answer', text: '그림 아래' }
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
  const messageParts = longRun.events.filter(event => event.callId).map(event => [event.callId, event.text]);
  assert(JSON.stringify(messageParts) === JSON.stringify([['intro', '소개'], ['answer', '그림 위'], ['answer', '그림 아래']]),
    'history must retain separate Markdown messages and preserve the image boundary within a message');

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
  assert(!store.listMessages('thread-wrapper', 10).some((row) => row.role === 'system'), 'wrapper should not store system prompt as a message row');
  store.appendRun({
    runId: 'run_wrapper',
    sessionId: 'run_wrapper',
    threadId: 'thread-wrapper',
    model: 'smoke-model',
    finalText: 'wrapper reconciled',
    persistedIncrementally: false,
    messages: [
      { role: 'user', content: 'wrapper user reconciled' },
      { role: 'assistant', content: 'wrapper reconciled' }
    ]
  });
  const reconciledMessages = require('../src/agentic/contextStore').loadAgenticContext(dataRoot, 'run_wrapper').messages;
  assert(reconciledMessages.length === 2, `non-incremental reconciliation should replace the active view, got ${reconciledMessages.length}`);
  assert(listAgenticSessionMessages(dataRoot, 'run_wrapper', 10).length === 4, 'repair must retain original rows');
  assert(reconciledMessages[0]?.content === 'wrapper user reconciled', 'non-incremental reconciliation should keep the current transcript');

  checkScopedConversationHistory(dataRoot);
  console.log(JSON.stringify({ ok: true, dbPath: agenticStateDbPath(dataRoot) }));
}

main();
