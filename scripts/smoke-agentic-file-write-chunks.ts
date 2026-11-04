const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFileTools } = require('../src/agentic/tools/fileTools');
const { pendingFileWriteInstruction } = require('../src/agentic/tools/chunkedFileWrite');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createLocalWorkspaceBackend } = require('../src/agentic/localWorkspaceBackend');
const { requestToolChat, buildToolRequest } = require('../src/agentic/openAiToolClient');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { fileMutationResultLanded } = require('../src/agentic/toolResultClassification');
const { initWiki } = require('../src/wikiStore');

const runtime = { baseUrl: 'http://chunk-smoke.invalid/v1', model: 'chunk-smoke-model',
  fileWriteChunkingEnabled: true, fileWriteChunkMaxChars: 4000, timeoutMs: 3000 };

function chunk(content, index = 0, final = false, writeId = 'write-a', file = 'report.txt') {
  return { path: file, content, write_id: writeId, chunk_index: index, final };
}

function completion(args, multiple = false) {
  const tool = { id: 'chunk-call', type: 'function', function: { name: 'write_file', arguments: JSON.stringify(args) } };
  return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null,
    tool_calls: multiple ? [tool, { ...tool, id: 'second-call' }] : [tool] }, finish_reason: 'tool_calls' }] }),
  { headers: { 'Content-Type': 'application/json' } });
}

function disconnectedResponse() {
  return new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: {
      tool_calls: [{ index: 0, id: 'cut-off', function: { name: 'write_file', arguments: '{"path":"report.txt","content":"UNFINISHED' } }]
    }, finish_reason: null }] }) + '\n\n'));
    setTimeout(() => controller.error(new TypeError('terminated')), 5);
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-file-chunks-'));
  const dataRoot = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'workspace');
  fs.mkdirSync(workspaceRoot);
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const options = { dataRoot, workspaceRoot, workspaceId: workspace.id, sessionId: 'chunk-session',
    policy: { ...workspace.policy, writeMode: 'allow' }, runtime };
  const tools = createFileTools(options);
  const execute = (args) => tools.write_file.execute(args);
  const file = path.join(workspaceRoot, 'report.txt');
  fs.writeFileSync(file, 'original');
  const first = chunk('  한글😀\\\r\n');
  const receipt = await execute(first);
  assert.equal(receipt.nextChunkIndex, 1);
  assert.equal(fileMutationResultLanded('write_file', receipt), false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
  await Promise.all([execute(first), execute(first)]);
  assert(pendingFileWriteInstruction(options).includes('write-a'));
  await assert.rejects(execute(chunk('different')), /file_chunk_retry_conflict/);
  await assert.rejects(execute(chunk('later', 3)), /file_chunk_out_of_order/);
  await assert.rejects(execute(chunk('x'.repeat(4001))), /maxLength/);
  await assert.rejects(execute(chunk('\ud800')), /file_chunk_invalid_unicode/);
  await assert.rejects(execute(chunk('bad', 0, true, 'escape', '../escape.txt')), /escape|not_allowed/);
  const reloaded = createFileTools(options);
  const last = chunk('\nlast line\n', 1, true);
  assert.equal((await reloaded.write_file.execute(last)).committed, true);
  assert.equal(fs.readFileSync(file, 'utf8'), first.content + last.content);
  assert.equal((await execute(last)).duplicate, true);
  assert.equal(pendingFileWriteInstruction(options), '');
  const commitOnlyPath = path.join(workspaceRoot, 'commit-only.txt');
  fs.writeFileSync(commitOnlyPath, 'previous content');
  const stagedOnly = await execute(chunk('complete staged content', 0, false, 'commit-only', 'commit-only.txt'));
  const commitOnly = chunk('', stagedOnly.nextChunkIndex, true, 'commit-only', 'commit-only.txt');
  const missingContent = { ...commitOnly };
  delete missingContent.content;
  await assert.rejects(execute(missingContent), /missing_argument:write_file.content/);
  assert.equal(fs.readFileSync(commitOnlyPath, 'utf8'), 'previous content', 'missing content must not commit or erase the target');
  assert(pendingFileWriteInstruction(options).includes('content'), 'pending-write guidance must require content even for final=true');
  assert(stagedOnly.hint.includes('content'), 'chunk receipt must explain the content argument for finalization');
  assert.equal((await execute(commitOnly)).committed, true);
  assert.equal(fs.readFileSync(commitOnlyPath, 'utf8'), 'complete staged content', 'an explicit empty final chunk must preserve all staged bytes');
  const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
  const beforeRestart = new PrivateAgentRuntime({ ...options, runId: 'initial-run' });
  beforeRestart.todoStore.set([{ id: 'resume-write', content: 'Finish the document.', status: 'in_progress' }]);
  await tools.write_file.execute(chunk('preserved ', 0, false, 'restart-write', 'restart.txt'), { runId: 'initial-run' });
  const afterRestart = new PrivateAgentRuntime({ ...options, runId: 'resumed-run' });
  afterRestart.restoreContinuationState(beforeRestart.continuationStateSnapshot());
  assert(JSON.stringify(afterRestart.buildRequestMessages({})).includes('restart-write'), 'a new run id must retain the active task staged-write checkpoint');
  assert((await afterRestart.verifyArtifactTargetsBeforeFinal(0, 'Done')).includes('restart-write'), 'pending writes still block final completion after restart');
  assert.equal(pendingFileWriteInstruction({ ...options, runId: 'unrelated-run' }), '', 'unrelated runs do not inherit abandoned writes');
  await tools.write_file.execute(chunk('after restart', 1, true, 'restart-write', 'restart.txt'), { runId: 'resumed-run' });
  assert.equal(fs.readFileSync(path.join(workspaceRoot, 'restart.txt'), 'utf8'), 'preserved after restart');
  await execute(chunk('new first', 0, false, 'stale'));
  fs.writeFileSync(file, 'external edit');
  await assert.rejects(execute(chunk('new last', 1, true, 'stale')), /stale_file/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'external edit');
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(tools.write_file.execute(chunk('cancelled', 0, true, 'cancel'), { signal: cancelled.signal }), /aborted/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'external edit');

  const askOptions = { ...options, policy: workspace.policy, sessionId: 'approval-session' };
  const ask = createFileTools(askOptions).write_file;
  await ask.execute(chunk('approval first', 0, false, 'approve', 'approved.txt'));
  assert.equal(listPendingApprovals(dataRoot, workspace.id).length, 0);
  const approvalLast = chunk(' last', 1, true, 'approve', 'approved.txt');
  const pending = await ask.execute(approvalLast);
  assert.equal(pending.approval_required, true);
  assert.equal(fs.existsSync(path.join(workspaceRoot, 'approved.txt')), false);
  assert.equal((await ask.execute(approvalLast)).approvalId, pending.approvalId);
  const approved = await decideApproval(dataRoot, pending.approvalId, { approved: true, decidedBy: 'smoke' });
  assert.equal(approved.replayResult.ok, true);
  assert.equal(fs.readFileSync(path.join(workspaceRoot, 'approved.txt'), 'utf8'), 'approval first last');
  assert.equal((await ask.execute(approvalLast)).committed, true);
  const pendingStale = await ask.execute(chunk('new', 0, true, 'approval-stale', 'stale-approved.txt'));
  fs.writeFileSync(path.join(workspaceRoot, 'stale-approved.txt'), 'intervening');
  const staleApproval = await decideApproval(dataRoot, pendingStale.approvalId, { approved: true, decidedBy: 'smoke' });
  assert.equal(staleApproval.replayResult.ok, false);
  assert.equal(fs.readFileSync(path.join(workspaceRoot, 'stale-approved.txt'), 'utf8'), 'intervening');
  const denied = createFileTools({ ...options, policy: { ...options.policy, writeMode: 'deny' } });
  await assert.rejects(denied.write_file.execute(chunk('denied', 0, true, 'deny')), /path_not_allowed/);

  // The SSH tool factory uses the same transaction wrapper; exercise it against an isolated backend.
  const backend = createLocalWorkspaceBackend(options);
  backend.kind = 'ssh';
  const remote = createFileTools({ ...options, workspaceBackend: backend, sessionId: 'remote-session' });
  await remote.write_file.execute(chunk('remote ', 0, false, 'remote', 'remote.txt'));
  await remote.write_file.execute(chunk('content', 1, true, 'remote', 'remote.txt'));
  assert.equal(fs.readFileSync(path.join(workspaceRoot, 'remote.txt'), 'utf8'), 'remote content');

  const plain = createFileTools({ ...options, runtime: { ...runtime, fileWriteChunkingEnabled: false } });
  assert.equal(plain.write_file.spec.function.parameters.properties.content.maxLength, undefined);
  await plain.write_file.execute({ path: 'plain.txt', content: 'p'.repeat(8000) });
  assert.equal(fs.statSync(path.join(workspaceRoot, 'plain.txt')).size, 8000);

  const messages = [{ role: 'user', content: 'Create generated.txt completely.' }];
  const originalMessages = JSON.stringify(messages);
  const spec = tools.write_file.spec;
  const request = { runtime, sessionId: 'transport-session', messages, tools: [spec], strategy: 'native', stream: true };
  const built = buildToolRequest(request);
  assert.equal(built.body.parallel_tool_calls, false);
  assert(built.body.messages.some(message => String(message.content).includes('ONE') || String(message.content).includes('exactly one tool call')));
  assert.equal(JSON.stringify(messages), originalMessages);
  let reasoningRequests = 0;
  const reasoningOnly = await requestToolChat({ ...request, sessionId: 'reasoning-truncation', fetchImpl: async () => {
    reasoningRequests++;
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', reasoning_content: 'G'.repeat(8192) }, finish_reason: 'length' }] }),
      { headers: { 'Content-Type': 'application/json' } });
  } });
  assert.equal(reasoningOnly.finishReason, 'length');
  assert.equal(reasoningRequests, 1, 'reasoning-only truncation belongs to context/output recovery, not file chunk shrinking');
  let narrativeRequests = 0;
  await requestToolChat({ ...request, sessionId: 'narrative-truncation', fetchImpl: async () => {
    narrativeRequests++;
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Continue comparing the next source section. '.repeat(300) }, finish_reason: 'length' }] }),
      { headers: { 'Content-Type': 'application/json' } });
  } });
  assert.equal(narrativeRequests, 1, 'truncated prose without a file write must not replay the identical request as a smaller file chunk');
  const source = [...('한글😀 "quotes" \\path\r\n'.repeat(170))];
  let offset = 0;
  let index = 0;
  const limits = [];
  const attempts = [];
  while (offset < source.length) {
    const out = await requestToolChat({ ...request, onAttemptEvent: event => attempts.push(event), fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      const limit = body.tools[0].function.parameters.properties.content.maxLength;
      limits.push(limit);
      assert.equal(body.parallel_tool_calls, false);
      if (limit > 1000) return disconnectedResponse();
      return completion(chunk(source.slice(offset, offset + limit).join(''), index, offset + limit >= source.length, 'generated', 'generated.txt'));
    } });
    assert.equal(out.toolCalls.length, 1);
    const args = out.toolCalls[0].arguments;
    assert([...args.content].length <= 1000);
    await execute(args);
    offset += [...args.content].length;
    index += 1;
  }
  assert.deepEqual(limits.slice(0, 3), [4000, 2000, 1000]);
  assert(limits.slice(3).every(limit => limit === 1000), 'smaller limit should persist for this session');
  assert.equal(attempts.filter(event => event.reason === 'file_write_chunk_limit_reduced').length, 2);
  assert.equal(fs.readFileSync(path.join(workspaceRoot, 'generated.txt'), 'utf8'), source.join(''));
  assert.equal(JSON.stringify(messages), originalMessages);

  for (const strategy of ['native', 'json_fallback', 'qwen_xml_fallback']) {
    const model = strategy === 'qwen_xml_fallback' ? 'qwen3-coder' : runtime.model;
    const out = await requestToolChat({ ...request, runtime: { ...runtime, model }, sessionId: `format-${strategy}`, strategy,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        assert(body.messages.some(message => String(message.content).includes('at most 4000 characters')));
        const args = chunk('small', 0, true, `format-${strategy}`);
        if (strategy === 'native') return completion(args);
        const content = strategy === 'json_fallback' ? JSON.stringify({ tool: 'write_file', arguments: args })
          : `<tool_call>\n${JSON.stringify({ name: 'write_file', arguments: args })}\n</tool_call>`;
        return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
          { headers: { 'Content-Type': 'application/json' } });
      } });
    assert.equal(out.toolCalls.length, 1, `${strategy}: ${JSON.stringify(out.invalidToolCallErrors)}`);
    assert.equal(out.toolCalls[0].arguments.content, 'small');
    for (const chunking of [false, true]) {
      const rejected = await requestToolChat({ ...request, runtime: { ...runtime, model, fileWriteChunkingEnabled: chunking },
        tools: [chunking ? spec : plain.write_file.spec], sessionId: `missing-content-${strategy}-${chunking}`, strategy,
        fetchImpl: async () => {
          const args = chunking ? missingContent : { path: 'commit-only.txt' };
          if (strategy === 'native') return completion(args);
          const content = strategy === 'json_fallback' ? JSON.stringify({ tool: 'write_file', arguments: args })
            : `<tool_call>\n${JSON.stringify({ name: 'write_file', arguments: args })}\n</tool_call>`;
          return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
            { headers: { 'Content-Type': 'application/json' } });
        } });
      assert.equal(rejected.toolCalls.length, 0, 'missing file content must never be filled in automatically');
      assert(rejected.invalidToolCallErrors.includes('missing_argument:write_file.content'));
      const guidance = rejected.invalidToolCallErrors.join('\n');
      assert(guidance.includes('arguments.content'), `${strategy}: recovery must explain where the actual file text belongs`);
      if (chunking) assert(guidance.includes('chunk_index') && guidance.includes('acknowledged'), 'chunk recovery must preserve write identity and acknowledged content');
      else assert(!guidance.includes('chunk_index'), 'ordinary writes must not be told to invent chunk arguments');
    }
  }
  let rejectedBatchRequests = 0;
  const batched = await requestToolChat({ ...request, sessionId: 'batch', fetchImpl: async () => {
    rejectedBatchRequests += 1;
    return completion(chunk('x', 0, true), true);
  } });
  assert.equal(batched.toolCalls.length, 0);
  assert(batched.invalidToolCallErrors.includes('file_chunk_one_tool_call_per_response'));
  assert.equal(rejectedBatchRequests, 1, 'batch shape errors must not spend size-reduction retries');
  let oversizedRequests = 0;
  const oversized = await requestToolChat({ ...request, sessionId: 'oversized-arguments', fetchImpl: async () => {
    oversizedRequests += 1;
    return completion(chunk('x'.repeat(4001), 0, true));
  } });
  assert.equal(oversizedRequests, 1, 'a fully received oversize argument needs feedback, not a smaller hidden limit');
  assert.equal(oversized.toolCalls.length, 0);
  assert(oversized.invalidToolCallErrors.some(error => error.includes('4001') && error.includes('4000') && error.includes('final=false')));
  await requestToolChat({ ...request, sessionId: 'oversized-arguments', fetchImpl: async (_url, init) => {
    assert.equal(JSON.parse(init.body).tools[0].function.parameters.properties.content.maxLength, 4000, 'validation failure must not poison the session chunk limit');
    return completion(chunk('small', 0, true));
  } });
  for (const strategy of ['native', 'qwen_xml_fallback']) {
    const readCalls = ['one.txt', 'two.txt'].map((file, index) => ({ id: `read-${index}`, type: 'function',
      function: { name: 'read_file', arguments: JSON.stringify({ path: file }) } }));
    let requests = 0;
    const reads = await requestToolChat({ ...request, strategy, sessionId: `parallel-reads-${strategy}`,
      runtime: { ...runtime, model: strategy === 'native' ? runtime.model : 'qwen3-coder' }, tools: [tools.read_file.spec, spec],
      fetchImpl: async () => {
        requests += 1;
        const message = strategy === 'native' ? { role: 'assistant', content: null, tool_calls: readCalls }
          : { role: 'assistant', content: readCalls.map(call => `<tool_call>\n${JSON.stringify({ name: call.function.name, arguments: JSON.parse(call.function.arguments) })}\n</tool_call>`).join('\n') };
        return new Response(JSON.stringify({ choices: [{ message, finish_reason: strategy === 'native' ? 'tool_calls' : 'stop' }] }),
          { headers: { 'Content-Type': 'application/json' } });
      } });
    assert.equal(requests, 1, 'independent reads must not trigger chunk-size retries');
    assert.equal(reads.invalidToolCallErrors.length, 0, JSON.stringify(reads.invalidToolCallErrors));
    assert.equal(reads.toolCalls.length, 2, `${strategy}: chunking must allow independent reads`);
  }
  const fallbackAttempts = [];
  const recovered = await requestToolChat({ ...request, sessionId: 'protocol-recovery', strategy: 'native_then_json_fallback',
    onAttemptEvent: event => fallbackAttempts.push(event), fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.tools) return new Response('tools are not supported', { status: 400 });
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant',
        content: JSON.stringify({ tool: 'write_file', arguments: chunk('recovered', 0, true) }) }, finish_reason: 'stop' }] }),
        { headers: { 'Content-Type': 'application/json' } });
    } });
  assert.equal(recovered.toolCalls[0].arguments.content, 'recovered');
  const superseded = fallbackAttempts.find(event => event.status === 'superseded');
  const committed = fallbackAttempts.find(event => event.status === 'commit');
  assert(superseded && committed && superseded.attemptId !== committed.attemptId,
    'protocol fallback must retain distinct discarded and committed stream attempts with chunking enabled');
  let unauthorizedCalls = 0;
  await assert.rejects(requestToolChat({ ...request, sessionId: 'unauthorized', fetchImpl: async () => {
    unauthorizedCalls += 1;
    return new Response('Unauthorized', { status: 401 });
  } }), /401/);
  assert.equal(unauthorizedCalls, 1);
  let runtimeCalls = 0;
  const fullRuntime = new PrivateAgentRuntime({ dataRoot, runtime, sessionId: 'full-runtime-session', threadId: 'full-runtime-thread', runId: 'full-runtime-run',
    workspaceContext: { workspaceId: workspace.id, workspaceRoot, policy: options.policy, policyHash: workspace.policyHash },
    messages: [{ role: 'user', content: 'Create runtime.txt containing exactly firstlast.' }],
    maxSteps: 6, toolsets: ['file'], agenticConfig: { approvals: { alwaysAllow: true }, mcp: { enabled: false } },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      // The fixture exercises write continuation, not completion classification.
      if (String(body.messages[0]?.content).startsWith('Define task completion requirements')) return completion('invalid contract');
      runtimeCalls += 1;
      if (runtimeCalls === 1) return completion(chunk('first', 0, false, 'runtime-write', 'runtime.txt'));
      if (runtimeCalls === 3) {
        assert(body.messages.some(message => String(message.content).includes('still staged')), 'premature final must request the remaining chunk');
        return completion({ path: 'runtime.txt', write_id: 'runtime-write', chunk_index: 1, final: true });
      }
      if (runtimeCalls === 4) {
        assert(body.messages.some(message => String(message.content).includes('arguments.content')), 'runtime must forward missing-content repair guidance to the model');
        assert.equal(fs.existsSync(path.join(workspaceRoot, 'runtime.txt')), false, 'rejected final chunk must not commit the staged write');
        return completion(chunk('last', 1, true, 'runtime-write', 'runtime.txt'));
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'runtime.txt 생성 완료.' }, finish_reason: 'stop' }] }),
        { headers: { 'Content-Type': 'application/json' } });
    } });
  const runtimeResult = await fullRuntime.runConversation();
  assert.equal(runtimeResult.finishReason, 'stop');
  assert.equal(runtimeResult.completionEvidence.taskStatus, 'unverified');
  assert(!runtimeResult.finalText.includes('runtime.txt 생성 완료.'), 'a committed write alone must not publish an unreviewed completion claim');
  assert.equal(runtimeCalls, 5);
  assert.equal(fs.readFileSync(path.join(workspaceRoot, 'runtime.txt'), 'utf8'), 'firstlast');
  // More than 1 MiB of file data across ordered calls. Pressure cleanup must keep
  // the session/staging identity and final file bytes intact through a restart.
  const { createAgenticSession, upsertAgenticThread } = require('../src/agentic/sessionDb');
  const { loadAgenticContext } = require('../src/agentic/contextStore');
  const largeSessionId = 'large-chunk-session';
  createAgenticSession(dataRoot, { id: largeSessionId, workspaceId: workspace.id, threadId: 'large-chunk-thread' });
  upsertAgenticThread(dataRoot, { threadId: 'large-chunk-thread', workspaceId: workspace.id, activeSessionId: largeSessionId });
  const largeOptions = { ...options, sessionId: largeSessionId };
  let largeTools = createFileTools(largeOptions);
  let largeAgent = new PrivateAgentRuntime({ ...largeOptions, workspaceContext: { workspaceId: workspace.id, workspaceRoot, policy: options.policy } });
  largeAgent.restoreSession({ sessionId: largeSessionId, messages: [], persistedIncrementally: true,
    durableContext: loadAgenticContext(dataRoot, largeSessionId), systemMessage: { role: 'system', content: 'Write exact chunks in order.' } });
  largeAgent.pushMessage({ role: 'user', content: 'Create large.txt with the requested exact content.' });
  const piece = '한글😀\n'.repeat(500);
  const pieces = 200;
  assert(Buffer.byteLength(piece.repeat(pieces)) > 1024 * 1024);
  let largestRequest = 0;
  for (let index = 0; index < pieces; index += 1) {
    const args = chunk(piece, index, index === pieces - 1, 'large-write', 'large.txt');
    const callId = `large-chunk-${index}`;
    largeAgent.pushMessage({ role: 'assistant', content: '', tool_calls: [{ id: callId, type: 'function', function: { name: 'write_file', arguments: JSON.stringify(args) } }] });
    const output = await largeTools.write_file.execute(args);
    largeAgent.pushMessage({ role: 'tool', tool_call_id: callId, name: 'write_file', content: JSON.stringify({ ok: true, result: output }) });
    const prepared = largeAgent.preflightCompressContextForRequest({ runtime, tools: [largeTools.write_file.spec], messages: largeAgent.messages }, index);
    const size = Buffer.byteLength(JSON.stringify(buildToolRequest(prepared).body));
    largestRequest = Math.max(largestRequest, size);
    assert(size <= 1024 * 1024);
    assert.equal(largeAgent.sessionId, largeSessionId);
    if (index === 90) {
      assert(largeAgent.durableContext.revision > 0, 'accumulated chunk arguments should already be externalized');
      const saved = loadAgenticContext(dataRoot, largeSessionId);
      largeAgent = new PrivateAgentRuntime({ ...largeOptions, workspaceContext: { workspaceId: workspace.id, workspaceRoot, policy: options.policy } });
      largeAgent.restoreSession({ sessionId: largeSessionId, messages: saved.messages, durableContext: saved, persistedIncrementally: true });
      largeTools = createFileTools(largeOptions);
    }
  }
  assert.equal(fs.readFileSync(path.join(workspaceRoot, 'large.txt'), 'utf8'), piece.repeat(pieces));
  assert.equal((await largeTools.write_file.execute(chunk(piece, pieces - 1, true, 'large-write', 'large.txt'))).duplicate, true);
  console.log(JSON.stringify({ largeFileBytes: Buffer.byteLength(piece.repeat(pieces)), chunks: pieces, largestRequestBytes: largestRequest }));
  console.log('SMOKE PASS: file write chunks, atomic commit, approvals, retries, Unicode, local/backend, native/JSON/Qwen');
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
