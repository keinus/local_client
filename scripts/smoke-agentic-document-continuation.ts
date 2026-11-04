const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFileTools } = require('../src/agentic/tools/fileTools');
const { createSourceEvidenceStore, activeSourceRanges } = require('../src/agentic/sourceEvidence');
const { compactMessagesForContinuation } = require('../src/agentic/runtime/contextCompressor');
const { compactMessagesWithLlm } = require('../src/agentic/runtime/llmContextCompactor');
const { createIterationBudget, createSharedToolBudget } = require('../src/agentic/runtime/iterationBudget');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { reviewDocumentChanges, reviewUnit } = require('../src/agentic/runtime/documentReview');
const { createCompletionContract } = require('../src/agentic/runtime/completionReview');
const { defaultAgenticSettings, normalizeAgenticSettings } = require('../src/agentic/agenticConfig');
const { completionProtocolReply } = require('./fixtures/agentic-completion');
const { historyCheckpoint } = require('./fixtures/agentic-history');

const response = (content, finish = 'stop', calls = []) => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant',
  content: typeof content === 'string' ? content : JSON.stringify(content), ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: finish }] }), { headers: { 'content-type': 'application/json' } });
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-document-continuation-'));
  const workspaceRoot = path.join(root, 'workspace');
  fs.mkdirSync(workspaceRoot);
  const options = { dataRoot: path.join(root, 'data'), workspaceRoot, workspaceId: 'document-workspace', sessionId: 'document-session', policy: { writeMode: 'allow', readRoots: [workspaceRoot] } };
  const store = createSourceEvidenceStore(options);
  const tools = createFileTools({ ...options, sourceEvidence: store });
  const text = Array.from({ length: 20000 }, (_, i) => `Fact ${i + 1}: value=${i}; exception=keep-${i}.`).join('\n');
  fs.writeFileSync(path.join(workspaceRoot, 'source.md'), text);
  const runtime = { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'document-fixture' };
  const agent = new PrivateAgentRuntime({ runtime });
  agent.sourceEvidence = store;
  const history = [{ role: 'user', content: 'Reorganize source.md preserving facts and exceptions.' }];
  agent.messages = history;
  for (let offset = 1; offset <= 20000; offset += 500) {
    const result = await tools.read_file.execute({ path: 'source.md', offset });
    assert(result.ok && !result.content.includes('[line truncated]'));
    agent.recordToolResultForLedger({ name: 'read_file' }, result, { persist: false });
    history.push({ role: 'assistant', content: '', tool_calls: [call(`read-${offset}`, 'read_file', { path: 'source.md', offset })] } as any);
    history.push({ role: 'tool', tool_call_id: `read-${offset}`, name: 'read_file', content: JSON.stringify(result) } as any);
  }
  assert.equal(agent.workLedger.reads.length, 1);
  assert.equal(agent.workLedger.reads[0].offset, 1);
  assert.equal(agent.workLedger.reads[0].limit, 20000);
  const boundedOptions = { ...options, sourceEvidence: store, runtime: { ...runtime, contextWindowTokens: 32768 } };
  const boundedTools = createFileTools(boundedOptions);
  const boundedPage = await boundedTools.read_file.execute({ path: 'source.md', limit: 400 });
  assert(boundedPage.ok && boundedPage.content.length <= 4096 && boundedPage.nextOffset < 401,
    'known context windows must return a smaller exact page instead of an oversized fresh tool response');
  assert.equal(boundedPage.limit, boundedPage.nextOffset - boundedPage.offset, 'coverage records actual delivered lines, not the larger requested limit');
  const localBackend = require('../src/agentic/localWorkspaceBackend').createLocalWorkspaceBackend(boundedOptions);
  localBackend.kind = 'ssh';
  const backendPage = await createFileTools({ ...boundedOptions, workspaceBackend: localBackend }).read_file.execute({ path: 'source.md', limit: 400 });
  assert.equal(backendPage.content, boundedPage.content, 'backend and local reads use the same exact page allowance');
  assert.equal(backendPage.limit, boundedPage.limit);
  const pageText = '경계😀와 조건을 보존한다.\n'.repeat(900);
  fs.writeFileSync(path.join(workspaceRoot, 'paged.md'), pageText);
  const snapshot = store.capture('paged.md', pageText);
  let pageOffset = 0, reconstructed = '';
  do {
    const page = await boundedTools.read_source.execute({ sourceId: snapshot.sourceId, offset: pageOffset, limit: 16000 });
    assert(page.content.length <= 4097 && !/[\uD800-\uDBFF]$/.test(page.content), 'bounded pages preserve surrogate pairs');
    reconstructed += page.content;
    pageOffset = page.nextOffset;
  } while (pageOffset != null);
  assert.equal(reconstructed, pageText, 'context-aware character paging must neither omit nor duplicate source text');
  const longLineText = '긴줄😀'.repeat(2000);
  fs.writeFileSync(path.join(workspaceRoot, 'bounded-long-line.md'), longLineText);
  const longLinePage = await boundedTools.read_file.execute({ path: 'bounded-long-line.md' });
  assert.equal(longLinePage.error, 'read_file_page_too_large');
  assert(!longLinePage.content, 'an oversized single line must not be presented as a complete or empty successful read');
  const longLineChars = await boundedTools.read_source.execute({ sourceId: longLinePage.sourceSnapshot.sourceId, offset: 0 });
  assert.equal(longLineChars.content, longLineText.slice(0, longLineChars.nextOffset));
  assert(longLineChars.nextOffset > 0 && longLineChars.nextOffset < longLineText.length);
  const reviewInput = JSON.stringify(agent.completionObservations('Done.'));
  assert(reviewInput.length < 5000, `coverage must not multiply per page: ${reviewInput.length}`);
  const originalId = store.manifest()[0].sourceId;
  assert.deepEqual(store.manifest()[0].observedRanges, [{ start: 0, end: text.length }]);
  const compacted = compactMessagesForContinuation(history, { maxChars: 12000, preserveLatestUser: true });
  assert(compacted.summaryChars > 0 && compacted.compactedHistory.length > 0, 'same-turn reads must enter the checkpoint');
  assert(compacted.compactedHistory.some(row => row.tool_call_id === 'read-1'));
  let summarized = '';
  // Two recent source/target exchanges stay exact; a third supplies evictable history.
  const llmCompacted = await compactMessagesWithLlm(history.slice(0, 7), { maxChars: 2000, preserveLatestUser: true, runtime,
    fetchImpl: async (_url, init) => { summarized += JSON.parse(init.body).messages[1].content;
      return response(historyCheckpoint('Read the source; reread exact facts before editing.')); } });
  assert(summarized.includes('Fact 1:'), 'LLM compaction must see evicted tools from the current turn');
  assert(llmCompacted.messages.some(row => row.tool_call_id === 'read-501') && llmCompacted.messages.some(row => row.tool_call_id === 'read-1001'),
    'the two recent exact reading exchanges must survive the checkpoint');
  agent.messages = compacted.messages;
  const first = await tools.read_file.execute({ path: 'source.md', offset: 1 });
  const repeatedRead = { id: 'repeat', name: 'read_file', arguments: { path: 'source.md', offset: 1 } };
  for (let i = 0; i < 4; i += 1) agent.recordToolCallForRepeatGuard(repeatedRead, first);
  agent.messages = [{ role: 'tool', content: JSON.stringify(first) }];
  assert(agent.blockRepeatedToolCallResult(repeatedRead), 'identical active reads remain bounded');
  agent.messages = compacted.messages;
  assert.equal(agent.blockRepeatedToolCallResult(repeatedRead), null, 'evicted source must be readable again');
  const restored = await tools.read_source.execute({ sourceId: originalId, offset: 0, limit: 200 });
  assert.equal(restored.content, text.slice(0, 200));
  agent.recordToolResultForLedger({ name: 'read_source' }, restored, { persist: false });
  assert(agent.workLedger.reads.some(row => row.unit === 'utf16_0based' && row.offset === 0 && row.limit === 200));
  assert(agent.workLedger.reads.some(row => row.unit === 'line_1based' && row.limit === 20000), 'character and line coverage must remain separate');
  const restoredMessages = [{ role: 'tool', content: JSON.stringify(restored) }];
  assert.deepEqual(activeSourceRanges(restoredMessages).get(originalId), [{ start: 0, end: 200 }]);
  assert(!activeSourceRanges([{ role: 'tool', content: JSON.stringify({ ...restored, content: 'short preview' }) }]).has(originalId));
  await tools.write_file.execute({ path: 'source.md', content: '# Changed\n' });
  assert.equal(store.get(originalId).text, text, 'editing must not destroy the review baseline');
  const reloaded = createSourceEvidenceStore(options);
  assert.equal(reloaded.get(originalId).text, text, 'snapshot must survive a new runtime');
  fs.writeFileSync(path.join(workspaceRoot, 'long.md'), 'A'.repeat(6000) + 'END_SENTINEL');
  const long = await tools.read_file.execute({ path: 'long.md' });
  assert(long.content.endsWith('END_SENTINEL') && !long.truncated, 'long lines must be delivered whole');
  fs.writeFileSync(path.join(workspaceRoot, 'huge.md'), 'B'.repeat(110000));
  const huge = await tools.read_file.execute({ path: 'huge.md' });
  assert.equal(huge.error, 'read_file_page_too_large');
  assert(huge.sourceSnapshot && huge.hint.includes('read_source'));
  assert.equal((await tools.read_source.execute({ sourceId: huge.sourceSnapshot.sourceId, offset: 109990 })).content, 'B'.repeat(10));

  assert.equal(defaultAgenticSettings().runtime.maxToolCalls, 0);
  assert.equal(normalizeAgenticSettings({ runtime: { maxToolCalls: 800 } }).runtime.maxToolCalls, 800);
  const unlimited = createIterationBudget();
  for (let i = 0; i < 500; i += 1) unlimited.nextToolCall();
  const explicit = createIterationBudget({ maxToolCalls: 201 });
  explicit.nextToolCalls(201);
  assert.throws(() => explicit.nextToolCall(), /agentic_tool_budget_exceeded/);
  agent.sharedToolBudget = createSharedToolBudget(7, 6);
  const resumedBudget = new PrivateAgentRuntime({});
  resumedBudget.restoreContinuationState(agent.continuationStateSnapshot());
  resumedBudget.sharedToolBudget.reserve(1);
  assert.throws(() => resumedBudget.sharedToolBudget.reserve(1), /agentic_tool_budget_exceeded/, 'resuming cannot reset an explicit cap');

  let longContractCalls = 0;
  const contract = await createCompletionContract({ actualUserRequest: 'x'.repeat(30000), ongoingUserTask: 'x'.repeat(30000) }, { runtime,
    fetchImpl: async () => { longContractCalls += 1; return response({ documentReview: null, requirements: [{ id: 'r', kind: 'answer', description: 'Answer the request.', sourceField: 'actualUserRequest' }] }); } });
  assert.equal(contract.status, 'reviewed');
  assert.equal(longContractCalls, 1, '48K characters must not disable a review');

  // The fixture tests evidence delivery and orchestration, not model accuracy.
  const input = store.capture('original.md', 'Fact 1: retain exception X.\nFact 2: retain value 42.');
  const output = store.capture('result.md', 'Fact 2: retain value 42.\nFact 1: retain exception X.');
  let reviewCalls = 0;
  const reviewer = async (_url, init) => {
    reviewCalls += 1;
    const body = JSON.parse(init.body);
    const packet = JSON.parse(body.messages[1].content);
    const counterparts = body.messages.slice(2).map(row => { try { return JSON.parse(row.content).counterpart; } catch { return null; } }).filter(Boolean);
    assert(packet.unit.text && packet.userRequest.includes('Preserve'));
    return response({ status: 'pass', issues: [], evidence: counterparts.map(row => ({ sourceId: row.sourceId, start: row.start, end: row.end })) });
  };
  const review = await reviewDocumentChanges({ store, sourceIds: [input.sourceId], resultIds: [output.sourceId], userRequest: 'Preserve all facts; reorder only.' }, { runtime, fetchImpl: reviewer });
  assert.equal(review.status, 'pass');
  assert.equal(review.checkedUnits, 3);
  const callsBeforeResume = reviewCalls;
  assert.equal((await reviewDocumentChanges({ store, sourceIds: [input.sourceId], resultIds: [output.sourceId], userRequest: 'Preserve all facts; reorder only.', state: review.state }, { runtime, fetchImpl: reviewer })).status, 'pass');
  assert.equal(reviewCalls, callsBeforeResume, 'review checkpoints must resume without repeating unchanged checks');
  const shortened = store.capture('result.md', 'Invented content.');
  const failed = await reviewDocumentChanges({ store, sourceIds: [input.sourceId], resultIds: [shortened.sourceId], userRequest: 'Preserve all facts; reorder only.', state: review.state }, { runtime,
    fetchImpl: async () => response({ status: 'fail', issues: ['Exception X and value 42 are missing; unsupported new content.'], evidence: [] }) });
  assert.equal(failed.status, 'fail', 'changed result invalidates previous pass verdicts');
  const largeCounterpart = store.capture('counterpart.md', 'context\r\n'.repeat(3000) + 'Keep exception X and value 42.');
  let counterpartCalls = 0;
  const pagedReview = await reviewUnit({ side: 'source', sourceId: input.sourceId, start: 0, end: input.totalChars, text: store.get(input.sourceId).text },
    [store.get(input.sourceId)], [store.get(largeCounterpart.sourceId)], store, 'Preserve facts.', { runtime, fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      counterpartCalls += 1;
      if (counterpartCalls === 1) return response('', 'tool_calls', [call('locate', 'search_review_source', { sourceId: largeCounterpart.sourceId, query: 'Keep exception X' })]);
      const last = JSON.parse(body.messages.at(-1).content);
      if (counterpartCalls === 2) return response('', 'tool_calls', [call('inspect', 'read_review_source', { sourceId: largeCounterpart.sourceId, offset: last.offset, limit: 100 })]);
      assert.equal(last.content, 'Keep exception X and value 42.');
      return response({ status: 'pass', issues: [], evidence: [{ sourceId: largeCounterpart.sourceId, start: last.sourceEvidence.start, end: last.sourceEvidence.end }] });
    } });
  assert.equal(pagedReview.status, 'pass');
  assert.equal(counterpartCalls, 3, 'candidate location must be followed by exact counterpart reading');

  // Exercise the production completion gate, baseline capture, actual writes,
  // failed semantic verdicts, and an unavailable reviewer without accepting a
  // success verdict from saved-byte equality alone.
  fs.writeFileSync(path.join(workspaceRoot, 'review.md'), 'Keep exception X and value 42.');
  let verdict = 'pass';
  const gate = new PrivateAgentRuntime({ ...options, runtime,
    workspaceContext: { workspaceId: options.workspaceId, workspaceRoot, policy: options.policy },
    toolsets: ['file'], fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.messages[0].content.startsWith('Define task completion')) return response({
        requirements: [{ id: 'doc', kind: 'artifact', path: 'review.md', description: 'Reorganize preserving all facts.', sourceField: 'actualUserRequest' }],
        documentReview: { sourcePaths: ['review.md'], resultPaths: ['review.md'] } });
      if (body.messages[0].content.startsWith('Review document edits')) {
        if (verdict === 'unavailable') throw new Error('fixture unavailable');
        if (verdict === 'fail') return response({ status: 'fail', issues: ['Exception X omitted.'], evidence: [] });
        return reviewer(_url, init);
      }
      const input = JSON.parse(body.messages[1].content);
      return response({ requirements: [{ id: 'doc', status: verdict === 'missing' ? 'missing' : 'satisfied', blockingKind: 'artifact', reason: 'Artifact observation.', evidenceIds: input.observations.filter(row => row.kind === 'artifact').map(row => row.id) }], claims: [] });
    } });
  await gate.buildRegistryAsync(gate.options);
  gate.messages = [{ role: 'user', content: 'Preserve all facts while reorganizing review.md.' }];
  await gate.prepareCompletionContract();
  const baseline = gate.documentOriginalIds[0];
  verdict = 'missing';
  assert((await gate.completionRecoveryInstructions(1, 'Not finished.', 0)).workRecovery.includes('unmet outcomes'), 'missing work must continue before semantic review');
  verdict = 'pass';
  await gate.executeToolCalls([{ id: 'edit-review', name: 'write_file', arguments: { path: 'review.md', content: 'Value 42; keep exception X.' } }], 1, 'native');
  assert.equal(gate.sourceEvidence.get(baseline).text, 'Keep exception X and value 42.');
  const gatePass = await gate.completionRecoveryInstructions(2, 'Done.', 1);
  assert(!gatePass.workRecovery);
  assert.equal(gate.completionEvidence.documentReview.status, 'pass');
  assert.equal(gate.completionEvidence.taskStatus, 'complete');
  verdict = 'fail';
  await gate.executeToolCalls([{ id: 'bad-review', name: 'write_file', arguments: { path: 'review.md', content: 'Value 42.' } }], 3, 'native');
  assert((await gate.completionRecoveryInstructions(4, 'Done.', 2)).workRecovery.includes('Exception X omitted'));
  assert.equal(gate.completionEvidence.taskStatus, 'incomplete');
  verdict = 'unavailable';
  await assert.rejects(gate.completionRecoveryInstructions(5, 'Done.', 2), /agentic_document_review_pending/);
  assert.equal(gate.completionEvidence.taskStatus, 'pending');

  // Unknown capacity can still require evidence paging due to request bytes.
  // A fabricated verdict from the descriptor must never count as a review.
  // Runtime paging may deliver exact text, but cannot fabricate checkpoint findings.
  let previewCalls = 0;
  const incomplete = await createCompletionContract({ actualUserRequest: '큰 입력 '.repeat(100000), ongoingUserTask: '' }, { runtime,
    fetchImpl: async () => { previewCalls += 1; return response({ documentReview: null, requirements: [{ id: 'r', kind: 'answer', description: 'Answer.', sourceField: 'actualUserRequest' }] }); } });
  assert.equal(incomplete.reason, 'review_checkpoint_unavailable');
  assert(previewCalls > 3, 'the runtime should try exact paging before asking for a grounded checkpoint');

  let readCalls = 0;
  fs.writeFileSync(path.join(workspaceRoot, 'pages.md'), Array.from({ length: 204 }, (_, i) => `Page fact ${i + 1}`).join('\n'));
  const checkpointRuntime = new PrivateAgentRuntime({ ...options, runtime, sessionId: 'over-200', threadId: 'over-200',
    workspaceContext: { workspaceId: options.workspaceId, workspaceRoot, policy: options.policy },
    toolsets: ['file'], messages: [{ role: 'user', content: 'Inspect the document ranges.' }],
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      const completion = completionProtocolReply(body);
      if (completion) return response(completion);
      if (readCalls >= 204) return response('Inspected.');
      const calls = Array.from({ length: 4 }, () => {
        readCalls += 1;
        return call(`over-${readCalls}`, 'read_file', { path: 'pages.md', offset: readCalls, limit: 1 });
      });
      return response('', 'tool_calls', calls);
    } });
  const checkpointResult = await checkpointRuntime.runConversation();
  assert.equal(checkpointResult.finishReason, 'stop');
  assert.equal(readCalls, 204);
  assert(checkpointRuntime.events.some(event => event.type === 'work_checkpoint' && event.output.toolCalls === 200 && event.output.continuing));
  assert(!checkpointRuntime.events.some(event => event.type === 'tool_budget_exceeded'));

  const unknown = new PrivateAgentRuntime({ runtime, toolsets: ['conversation'], messages: [{ role: 'user', content: 'Continue the document.' }] });
  unknown.systemMessage = { role: 'system', content: 'Edit carefully.' };
  unknown.messages = history;
  unknown.lastModelRequest = { params: { runtime, tools: [] }, body: { messages: history }, budget: null };
  unknown.recoveryReasonCounts.set('truncation', 1);
  assert(await unknown.recoverTruncatedContext({ content: 'Partial text', finishReason: 'length' }, 2));
  assert(unknown.events.some(event => event.type === 'context_compression'), 'unknown-capacity visible output must also recover context');
  console.log(JSON.stringify({ ok: true, lines: 20000, readPages: 40, reviewInputChars: reviewInput.length,
    checkpoints: compacted.summaryChars, reviewCalls, checks: 'exact snapshots, coverage, same-turn compaction, reread, long lines, unlimited tools, LLM review/resume and truncation' }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack}`); process.exitCode = 1; });
