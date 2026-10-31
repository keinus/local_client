const assert = require('node:assert/strict');
const { historyCheckpoint } = require('./fixtures/agentic-history');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgenticSession, appendAgenticMessage, listAgenticSessionMessages, openAgenticSessionDb, upsertAgenticThread } = require('../src/agentic/sessionDb');
const { loadAgenticContext, saveAgenticContext, repairAgenticContext } = require('../src/agentic/contextStore');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { AgenticSessionManager } = require('../src/agentic/runtime/sessionManager');
const { createSessionSearchTools } = require('../src/agentic/tools/sessionSearchTool');
const { projectCompletedToolHistory } = require('../src/agentic/runtime/toolHistoryProjection');
const { compactMessagesWithLlm } = require('../src/agentic/runtime/llmContextCompactor');
const { buildToolRequest } = require('../src/agentic/openAiToolClient');
const { AGENTIC_REQUEST_MAX_BYTES, AGENTIC_REQUEST_TARGET_BYTES } = require('../src/agentic/runtime/contextBudget');

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-local-history-'));
const provider = { baseUrl: 'https://history.invalid/v1', model: 'history-smoke', contextWindowTokens: 264000 };
const workspaceId = 'history-workspace';
const sizes = [];
const reply = text => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }), { headers: { 'Content-Type': 'application/json' } });
const fetchImpl = async (_url, init) => {
  sizes.push(Buffer.byteLength(init.body));
  assert(sizes.at(-1) <= AGENTIC_REQUEST_MAX_BYTES);
  const isSummary = String(JSON.parse(init.body).messages?.[0]?.content || '').startsWith('Compress agentic history');
  return reply(isSummary ? historyCheckpoint('CHECKPOINT_RETAINED_FACT: Preserve the user constraints and continue the pending work.') : '검증 완료');
};
function fixture(sessionId) {
  createAgenticSession(dataRoot, { id: sessionId, workspaceId, threadId: sessionId });
  upsertAgenticThread(dataRoot, { threadId: sessionId, workspaceId, activeSessionId: sessionId, systemPrompt: 'Keep exact user instructions.' });
  const agent = new PrivateAgentRuntime({ dataRoot, sessionId, threadId: sessionId, runtime: provider, workspaceContext: { workspaceId } });
  const state = loadAgenticContext(dataRoot, sessionId);
  agent.restoreSession({ sessionId, messages: state.messages, durableContext: state, persistedIncrementally: true,
    systemMessage: { role: 'system', content: 'Keep exact user instructions.' } });
  return agent;
}
const searchTools = sessionId => createSessionSearchTools({ dataRoot, sessionId, workspaceId });
const params = { runtime: provider, tools: [], toolChoice: 'none', fetchImpl };

async function main() {
  const scoped = fixture('document-task-scope');
  scoped.pushMessage({ role: 'user', content: 'Enrich every section from the original, preserving exceptions.' });
  const oldTaskMessage = scoped.pushMessage({ role: 'user', content: 'STALE_TASK_ONE: edit section one again.', agenticInternal: 'context_summary' });
  scoped.completionContract = { status: 'reviewed', requirements: [{ id: 'r', kind: 'constraint', description: 'Preserve exceptions.' }],
    documentReview: { mode: 'enrich', sourcePaths: ['source.md'], resultPaths: ['result.md'] } };
  scoped.todoStore.set([{ id: 'section-two', content: 'Enrich section two.', status: 'in_progress', requirementIds: ['r'],
    acceptanceCriteria: ['Integrate the exact corresponding exceptions.'], nextAction: 'Read section two and its saved target.' }]);
  const scopeBefore = scoped.continuationStateSnapshot();
  const scopedRequest = scoped.prepareTaskContextRequest({ ...params, messages: scoped.messages }, 1);
  assert(!JSON.stringify(scopedRequest.messages).includes('STALE_TASK_ONE'), 'a new task must not replay the previous task summary');
  assert(JSON.stringify(scopedRequest.messages).includes('Preserve exceptions.') && JSON.stringify(scopedRequest.messages).includes('Enrich section two.'));
  assert(scopedRequest.messages.some(row => row.content.startsWith('[Continue the existing task;')), 'the original request is historical context, not a new instruction to restart planning');
  assert.deepEqual(scoped.todoStore.list(), scopeBefore.todos, 'a context transition cannot mark work complete');
  assert.equal(listAgenticSessionMessages(dataRoot, scoped.sessionId).find(row => row.id === oldTaskMessage.id).content, oldTaskMessage.content,
    'task transitions archive the active view without deleting the original transcript');
  const archivedTask = await searchTools(scoped.sessionId).session_search.execute({ query: 'STALE_TASK_ONE' });
  assert(archivedTask.results.some(row => row.message_id === oldTaskMessage.id));
  scoped.pushMessage({ role: 'assistant', content: '', tool_calls: [{ id: 'section-two-read', type: 'function',
    function: { name: 'read_file', arguments: '{"path":"source.md"}' } }] });
  scoped.pushMessage({ role: 'tool', name: 'read_file', tool_call_id: 'section-two-read', content: '{"ok":true,"content":"CURRENT_EXACT_SOURCE"}' });
  const scopedContinuation = scoped.continuationStateSnapshot();
  const restoredScope = new PrivateAgentRuntime(scoped.options);
  restoredScope.restoreSession({ sessionId: scoped.sessionId, messages: scoped.messages, persistedIncrementally: true,
    durableContext: scoped.durableContext, continuationState: scopedContinuation });
  restoredScope.prepareTaskContextRequest(params, 2);
  assert(restoredScope.messages.some(row => row.content.includes('CURRENT_EXACT_SOURCE')), 'resuming the same task retains its exact reads');
  assert.equal(restoredScope.taskContextId, 'section-two');
  restoredScope.todoStore.update({ id: 'section-two', status: 'completed', evidence: 'Saved and compared.' });
  restoredScope.todoStore.add({ id: 'section-three', content: 'Enrich section three.', requirementIds: ['r'], acceptanceCriteria: ['Read its original.'] });
  const beforeFailedTransition = JSON.stringify(restoredScope.messages);
  restoredScope.commitContext = () => false;
  restoredScope.prepareTaskContextRequest(params, 3);
  assert.equal(JSON.stringify(restoredScope.messages), beforeFailedTransition, 'failed durable context commits preserve the old active view');
  assert.equal(restoredScope.taskContextId, 'section-two');
  const legacyReceipt = { role: 'assistant', agenticInternal: 'tool_receipt', content: '[Completed tool exchange; reference only.]\n{"receipts":[]}' };
  const migrated = projectCompletedToolHistory([{ role: 'user', content: 'Keep the original task.' }, legacyReceipt], dataRoot);
  assert.equal(migrated.messages.at(-1).role, 'user', 'restored receipts from older checkpoints must also continue the conversation');
  assert.equal(migrated.messages.at(-1).content, legacyReceipt.content);
  assert.equal(legacyReceipt.role, 'assistant', 'migration must not mutate the archived original');
  assert.equal(projectCompletedToolHistory(migrated.messages, dataRoot).compacted, 0, 'migration must settle after one checkpoint');
  for (const role of ['assistant', 'user']) {
    const receipt = { role, agenticInternal: 'tool_receipt', content: '[Completed tool exchange]\n' + JSON.stringify({
      reference: { message_id: 'archived-write', tool: 'session_read', field: 'tool_calls' },
      receipts: [{ call_id: 'archived-call', tool: 'write_file', path: 'existing.md', result: '{"ok":true,"committed":true}' }]
    }) };
    const restored = projectCompletedToolHistory([receipt], dataRoot);
    assert.equal(restored.messages[0].tool_calls[0].id, 'archived-call');
    assert.equal(restored.messages.at(-1).tool_call_id, 'archived-call');
    assert.equal(restored.messages.at(-1).role, 'tool');
    assert.equal(JSON.parse(restored.messages.at(-1).content).committed, true);
    assert.equal(projectCompletedToolHistory(restored.messages, dataRoot).compacted, 0);
  }
  const agent = fixture('long-history');
  const originals = [];
  for (let turn = 0; turn < 100; turn += 1) {
    agent.pushMessage({ role: 'user', content: `TURN_${turn}: preserve these constraints` });
    const content = `ARCHIVED_NEEDLE_${turn} ${'history '.repeat(2500)}`;
    const saved = agent.pushMessage({ role: 'assistant', content });
    originals.push({ id: saved.id, content });
    await agent.requestToolChatWithFallback({ ...params, messages: agent.messages }, turn);
  }
  assert.equal(agent.sessionId, 'long-history');
  assert(agent.durableContext.revision >= 2, 'long conversations should produce incremental checkpoints');
  assert(agent.messages.some(row => row.content.includes('TURN_99:')));
  const raw = listAgenticSessionMessages(dataRoot, agent.sessionId, 1000);
  assert.equal(raw.length, 200);
  for (const original of originals) assert.equal(raw.find(row => row.id === original.id).content, original.content);
  const loaded = loadAgenticContext(dataRoot, agent.sessionId);
  assert(loaded.messages.length < raw.length);
  const manager = new AgenticSessionManager();
  const resumed = manager.restoreRuntime({ dataRoot, workspaceId, threadId: agent.sessionId, workspaceContext: { workspaceId } });
  assert(resumed.messages.length < raw.length, 'restart must use checkpoint plus fresh tail');
  assert(resumed.messages.some(row => ['context_summary', 'llm_context_summary'].includes(row.agenticInternal)));
  manager.clear();
  const tools = searchTools(agent.sessionId);
  const found = await tools.session_search.execute({ query: 'ARCHIVED_NEEDLE_0' });
  assert(found.results.some(row => row.message_id === originals[0].id));
  let recovered = '', offset = 0;
  do {
    const page = await tools.session_read.execute({ message_id: originals[0].id, offset, limit: 777 });
    recovered += page.content;
    offset = page.next_offset;
  } while (offset !== null);
  assert.equal(recovered, originals[0].content);
  await assert.rejects(tools.session_read.execute({ message_id: originals.at(-1).id }), /not_available/);

  // Single huge file call: retain a receipt, never resend or re-execute its body.
  const writer = fixture('large-write');
  writer.pushMessage({ role: 'user', content: 'WRITE_TASK_EXACT' });
  const args = JSON.stringify({ path: 'large.txt', content: '한😀\n'.repeat(140000) + 'PAYLOAD_ONLY_NEEDLE' });
  const call = writer.pushMessage({ role: 'assistant', content: '', tool_calls: [{ id: 'write-call', type: 'function', function: { name: 'write_file', arguments: args } }] });
  writer.pushMessage({ role: 'tool', tool_call_id: 'write-call', content: '{"ok":true,"committed":true,"path":"large.txt"}' });
  await writer.requestToolChatWithFallback({ ...params, messages: writer.messages }, 1);
  assert(writer.messages.some(row => row.agenticInternal === 'tool_receipt'));
  assert.equal(writer.messages.at(-1).role, 'tool', 'a compacted write must retain the actual tool outcome, not end on assistant prefill or a summary');
  assert.equal(writer.messages.at(-1).tool_call_id, 'write-call');
  assert.equal(JSON.parse(writer.messages.at(-1).content).committed, true);
  assert(sizes.at(-1) < 16000);
  assert.equal(listAgenticSessionMessages(dataRoot, writer.sessionId).find(row => row.id === call.id).tool_calls[0].function.arguments, args);
  const payloadHit = await searchTools(writer.sessionId).session_search.execute({ query: 'PAYLOAD_ONLY_NEEDLE' });
  assert.equal(payloadHit.results[0].message_id, call.id);
  const lastPage = await searchTools(writer.sessionId).session_read.execute({ message_id: call.id, field: 'tool_calls', offset: 0, limit: 500 });
  assert.equal(lastPage.content.length, 500);
  assert(lastPage.next_offset !== null);

  // Protect a still-unread non-write result and pending approval batches.
  const pending = [{ role: 'assistant', tool_calls: [{ id: 'pending', function: { name: 'terminal', arguments: 'x'.repeat(20000) } }] },
    { role: 'tool', tool_call_id: 'pending', content: '{"ok":true}' }];
  assert.equal(projectCompletedToolHistory(pending, dataRoot).compacted, 0);
  const approval = JSON.parse(JSON.stringify(pending));
  approval[0].tool_calls[0].function.name = 'write_file';
  approval[1].content = '{"approval_required":true}';
  assert.equal(projectCompletedToolHistory(approval, dataRoot).compacted, 0);
  approval[1].content = '{"ok":true,"result":{"ok":false,"approval_required":true}}';
  assert.equal(projectCompletedToolHistory(approval, dataRoot).compacted, 0, 'nested approval envelopes must also be protected');
  for (const qwen of [false, true]) {
    const textCall = JSON.stringify({ name: 'write_file', arguments: { path: 'text.txt', content: 'z'.repeat(20000) } });
    const result = JSON.stringify({ call_id: 'text-call-id', tool: 'write_file', ok: true, result: { ok: true, committed: true } });
    const textHistory = [
      { role: 'assistant', content: qwen ? `<tool_call>${textCall}</tool_call>` : textCall },
      { role: 'user', agenticInternal: 'tool_result', content: qwen ? `<tool_response>${result}</tool_response>` : `Replayed tool result:\n${result}` }
    ];
    const projection = projectCompletedToolHistory(textHistory, dataRoot);
    assert.equal(projection.compacted, 1);
    assert.equal(projection.messages.at(-1).role, 'tool', 'text exchanges must preserve the same invocation/result association');
    assert.equal(projection.messages[0].tool_calls[0].id, 'text-call-id');
    assert(require('../src/qwenAgenticSupport').collectQwenProviderToolCallIdsFromMessages(projection.messages).has('text-call-id'));
  }

  // Revisions and source coverage reject competing compactions / appends.
  const stale = loadAgenticContext(dataRoot, writer.sessionId);
  appendAgenticMessage(dataRoot, writer.sessionId, { role: 'user', content: 'FOREIGN_APPEND_SURVIVES' });
  assert.throws(() => saveAgenticContext(dataRoot, writer.sessionId, [], stale), /context_stale/);
  assert(loadAgenticContext(dataRoot, writer.sessionId).messages.some(row => row.content === 'FOREIGN_APPEND_SURVIVES'));
  const fresh = loadAgenticContext(dataRoot, writer.sessionId);
  saveAgenticContext(dataRoot, writer.sessionId, fresh.messages, fresh);
  assert.throws(() => saveAgenticContext(dataRoot, writer.sessionId, [], fresh), /context_stale/);

  // A DB error rolls back both the archive flags and the checkpoint, preserving memory too.
  const failed = fixture('db-failure');
  failed.pushMessage({ role: 'user', content: 'OLD_DB_EVIDENCE ' + 'z'.repeat(30000) });
  failed.pushMessage({ role: 'user', content: 'LATEST_DB_TASK' });
  const beforeFailure = JSON.stringify(failed.messages);
  let db = openAgenticSessionDb(dataRoot);
  db.exec("CREATE TRIGGER fail_checkpoint BEFORE INSERT ON session_contexts WHEN NEW.session_id = 'db-failure' BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
  db.close();
  assert.equal(failed.maybeCompressContext(failed.options, 1, { force: true, maxChars: 2000 }), false);
  assert.equal(JSON.stringify(failed.messages), beforeFailure);
  assert.equal(loadAgenticContext(dataRoot, failed.sessionId).revision, 0);
  db = openAgenticSessionDb(dataRoot);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM context_archives a JOIN messages m ON m.id = a.message_id WHERE m.session_id = 'db-failure'").get().n, 0);
  db.exec('DROP TRIGGER fail_checkpoint'); db.close();

  // Cancellation after an actual compaction restores the previous active view.
  const cancel = fixture('cancel-history');
  cancel.pushMessage({ role: 'user', content: 'KEEP_PREVIOUS_USER' });
  cancel.pushMessage({ role: 'assistant', content: 'old '.repeat(6000) });
  cancel.pushMessage({ role: 'assistant', content: 'KEEP_PREVIOUS_ANSWER' });
  const snapshot = cancel.beginTurn({ longLived: true });
  cancel.pushMessage({ role: 'user', content: 'CANCELLED_SECRET_MARKER' });
  assert(cancel.maybeCompressContext(cancel.options, 1, { force: true, maxChars: 2000 }));
  cancel.options.signal = { aborted: true, reason: 'agentic_run_cancelled' };
  cancel.cleanupTurnAfterError(Object.assign(new Error('agentic_run_cancelled'), { name: 'AbortError' }), snapshot);
  const afterCancel = loadAgenticContext(dataRoot, cancel.sessionId);
  assert(afterCancel.messages.some(row => row.content === 'KEEP_PREVIOUS_ANSWER'));
  assert(!afterCancel.messages.some(row => row.content.includes('CANCELLED_SECRET_MARKER')));
  assert(listAgenticSessionMessages(dataRoot, cancel.sessionId).some(row => row.content === 'CANCELLED_SECRET_MARKER'));
  assert.equal((await searchTools(cancel.sessionId).session_search.execute({ query: 'CANCELLED_SECRET_MARKER' })).results.length, 0);

  // Repairing partial persistence must retain pre-existing archived file arguments.
  const repair = loadAgenticContext(dataRoot, writer.sessionId);
  repairAgenticContext(dataRoot, writer.sessionId, [...repair.messages, { role: 'assistant', content: 'repaired append' }]);
  assert.equal(listAgenticSessionMessages(dataRoot, writer.sessionId).find(row => row.id === call.id).tool_calls[0].function.arguments, args);
  assert(loadAgenticContext(dataRoot, writer.sessionId).messages.some(row => row.content === 'repaired append'));

  // LLM fallback sees the saved checkpoint plus new work, never archived raw rows.
  const summaryInputs = [];
  await compactMessagesWithLlm([...loaded.messages, { role: 'user', content: 'NEW_INCREMENTAL_TASK' }], { runtime: provider, maxChars: 8000,
    fetchImpl: async (_url, init) => { summaryInputs.push(init.body); return reply(historyCheckpoint('Continue. Preserve exact instructions. Pending work: new task.')); } });
  assert(!summaryInputs.some(body => body.includes(originals[0].content)));
  assert(summaryInputs.some(body => body.includes('Work checkpoint') || body.includes('CHECKPOINT_RETAINED_FACT')));

  const soft = fixture('soft-limit');
  soft.pushMessage({ role: 'user', content: 'OLD_SOFT' });
  soft.pushMessage({ role: 'assistant', content: 'a'.repeat(800000) });
  soft.pushMessage({ role: 'user', content: 'LATEST_SOFT' });
  const body = buildToolRequest({ ...params, messages: soft.messages }).body;
  assert(Buffer.byteLength(JSON.stringify(body)) < AGENTIC_REQUEST_MAX_BYTES);
  await soft.requestToolChatWithFallback({ ...params, messages: soft.messages }, 1);
  assert(sizes.at(-1) <= AGENTIC_REQUEST_TARGET_BYTES);
  assert(soft.events.some(event => event.output?.reason === 'upstream_body_soft_limit'));
  console.log(JSON.stringify({ ok: true, turns: 100, checkpoints: loaded.revision, rawMessages: raw.length, activeMessages: loaded.messages.length,
    requests: sizes.length, maxRequestBytes: Math.max(...sizes), softCompactedBytes: sizes.at(-1) }));
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
