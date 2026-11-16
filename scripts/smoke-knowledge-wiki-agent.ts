const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { documentIr } = require('../src/knowledge/documentIr');
const { hash } = require('../src/knowledge/contracts');
const { startCodexResponseServer, replyCodexCall, replyCodexText } = require('./fixtures/codex-responses');

async function bundledCodexSmoke(composeWikisAgent) {
  const tempRoot = path.resolve(os.tmpdir());
  const dataRoot = fs.mkdtempSync(path.join(tempRoot, 'wiki-agent-codex-'));
  const lines = 'const fixtureValue = "keep the value and this line as an indivisible code block";\n'.repeat(90);
  const opening = '# 실험\n\n```js\n' + lines;
  const closing = lines + '```\n\n';
  const first = opening + closing;
  const tail = '# 결과\n\n두 번째 절.\n';
  const source = first + tail;
  let requests = 0, failure, mode = 'author';
  const durable = new Map();
  const checkpoint = { get: (key, digest) => durable.get(`${key}:${digest}`), put: (key, digest, value) => durable.set(`${key}:${digest}`, structuredClone(value)) };
  const canceled = new AbortController();
  function readOutput(body, callId) {
    const item = body.input.find(row => row.type === 'function_call_output' && row.call_id === callId);
    assert(item, `missing tool output for ${callId}`);
    return JSON.parse(Array.isArray(item.output) ? item.output[0].text : item.output);
  }
  const provider = await startCodexResponseServer(({ body, res }) => {
    try {
      if (mode === 'chat-only') { res.writeHead(404).end(); return; }
      requests++;
      if (mode === 'first-timeout') return;
      if (mode === 'idle-timeout' || mode === 'request-timeout') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': heartbeat\n\n');
        if (mode === 'request-timeout') {
          const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 40);
          res.once('close', () => clearInterval(heartbeat));
        }
        return;
      }
      assert.equal(body.model, 'oss-test');
      assert.deepEqual(body.tools.map(tool => tool.name).sort(), ['finish_wikis', 'read_document', 'write_wiki']);
      if (mode === 'resumed') {
        if (requests === 1) {
          const resumeInput = body.input.filter(row => row.role === 'user').at(-1)?.content.find(part => part.type === 'input_text');
          const progress = JSON.parse(resumeInput.text).progress;
          assert.equal(progress.activeWiki.nextSequence, 2);
          assert.equal(progress.activeWiki.openFence, '```');
          assert(!JSON.stringify(progress).includes(opening));
          replyCodexCall(res, 'read_document', { target: 'source', cursor: progress.nextCursor }, 'wiki-resumed-source');
        } else if (requests === 2) {
          const read = readOutput(body, 'wiki-resumed-source');
          assert.equal(read.text, closing + tail);
          const cursor = read.boundaries.find(row => row.offsetUtf16 === first.length).cursor;
          replyCodexCall(res, 'write_wiki', { draftId: 'fixture-first', sequence: 2, body: closing, endCursor: cursor, final: true }, 'wiki-first');
        } else if (requests === 3) {
          assert.equal(readOutput(body, 'wiki-first').ok, true);
          const read = readOutput(body, 'wiki-resumed-source');
          replyCodexCall(res, 'write_wiki', { draftId: 'fixture-last', title: '결과', tags: [], sequence: 1, body: tail,
            endCursor: read.endCursor, final: true }, 'wiki-last');
        } else if (requests === 4) {
          assert.equal(readOutput(body, 'wiki-last').ok, true);
          replyCodexCall(res, 'finish_wikis', {}, 'wiki-finish');
        } else {
          assert.deepEqual(readOutput(body, 'wiki-finish').completedWikis.map(row => row.title), ['실험', '결과']);
          replyCodexText(res, '완료했습니다.');
        }
      } else if (requests === 1) {
        replyCodexCall(res, 'request_user_input', { questions: [{ id: 'ignored', header: 'Ignored', question: 'Can I contact the user?',
          options: [{ label: 'Yes', description: 'Allow' }, { label: 'No', description: 'Deny' }] }] }, 'wiki-unavailable');
      } else if (requests === 2) {
        const item = body.input.find(row => row.type === 'function_call_output' && row.call_id === 'wiki-unavailable');
        assert(item, 'unavailable tool must not initiate a user handoff');
        assert.match(JSON.stringify(item.output), /unavailable|Unsupported/i);
        replyCodexCall(res, 'read_document', { target: 'source', maxBytes: Buffer.byteLength(opening) }, 'wiki-source');
      } else if (requests === 3) {
        const read = readOutput(body, 'wiki-source');
        assert.equal(read.text.length, opening.length, JSON.stringify({ end: read.endUtf16, eof: read.eof,
          arguments: body.input.find(row => row.type === 'function_call' && row.call_id === 'wiki-source')?.arguments }));
        assert.equal(read.text, opening);
        replyCodexCall(res, 'write_wiki', { draftId: 'fixture-first', title: '실험', tags: [], sequence: 1, body: opening,
          endCursor: read.endCursor, final: false }, 'wiki-first-part');
      } else if (requests === 4) {
        const accepted = readOutput(body, 'wiki-first-part');
        assert.equal(accepted.ok, true);
        canceled.abort();
      } else assert.fail('unexpected authoring request');
    } catch (error) {
      failure = error;
      res.writeHead(400).end(JSON.stringify({ error: { message: error.message } }));
    }
  });
  try {
    const runtime = { model: 'oss-test', baseUrl: provider.baseUrl, contextWindowTokens: 65536, modelMeta: { id: 'oss-test', maxOutputTokens: 8400 } };
    const opts = { dataRoot, runtime, body: source, ir: documentIr(source), title: '실험', imageMode: 'off', signal: AbortSignal.timeout(30000) };
    await assert.rejects(composeWikisAgent({ ...opts, checkpoint, signal: AbortSignal.any([opts.signal, canceled.signal]) }).catch(error => { throw failure || error; }),
      error => error.code === 'knowledge_canceled');
    assert.equal(requests, 4);
    const priorThread = [...durable.values()][0].threadId;
    mode = 'resumed'; requests = 0;
    const result = await composeWikisAgent({ ...opts, checkpoint }).catch(error => { throw failure || error; });
    if (failure) throw failure;
    assert.equal(result.finished, true);
    assert.deepEqual(result.items.map(item => item.body), [first, tail]);
    assert.equal(requests, 5);
    assert.equal([...durable.values()][0].threadId, priorThread);
    assert(result.items[0].sizeReceipt.tokens > runtime.modelMeta.maxOutputTokens, 'the Wiki limit is independent from model output');
    mode = 'author'; requests = 0;
    const budget = { used: 0, maxCalls: 2 };
    await assert.rejects(composeWikisAgent({ ...opts, budget }), error => error.code === 'knowledge_wiki_agent_request_limit');
    assert.equal(requests, 2, 'the gateway must refuse the third upstream request before sending it');
    assert.equal(budget.used, 2);
    mode = 'chat-only';
    await assert.rejects(composeWikisAgent(opts), error => error.code === 'knowledge_wiki_agent_provider_unsupported');
    for (const [state, reason] of [['first-timeout', 'first_response_timeout'], ['idle-timeout', 'idle_timeout'], ['request-timeout', 'request_timeout']]) {
      mode = state; requests = 0;
      const timeouts = { firstResponseTimeoutMs: 650, idleTimeoutMs: 230, overallTimeoutMs: 1000 };
      await assert.rejects(composeWikisAgent({ ...opts, runtime: { ...runtime, compositionTimeouts: timeouts } }),
        error => error.code === `knowledge_wiki_agent_${reason}`);
      assert.equal(requests, 1);
    }
  } finally {
    await provider.close();
    assert.equal(path.dirname(path.resolve(dataRoot)), tempRoot);
    fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
  }
}

async function main() {
  let core;
  try { core = require('../src/knowledge/wikiAgentRunner'); }
  catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND' || !error.message.startsWith("Cannot find module '../src/knowledge/wikiAgentRunner'")) throw error;
    assert.fail('The restricted Wiki authoring runner must be available.');
  }
  const { composeWikisAgent } = core;
  const { createWikiSizeMeter, validateWikiSizeReceipt } = require('../src/knowledge/wikiSizePolicy');
  const first = '# 표와 코드\n\n| 값 | 뜻 |\n| --- | --- |\n' + '| 1234567890 | 데이터 |\n'.repeat(100) + '\n' + '```js\n' + 'const line = 1;\n'.repeat(100) + '```\n\n';
  const tail = '# 마지막 주제\n\n끝 😀.\n';
  const body = first + tail;
  const runtime = { model: 'local-fixture', baseUrl: 'http://127.0.0.1:9789/v1', contextWindowTokens: 65536 };
  const checkpoints = new Map();
  const checkpoint = { get(key, digest) { return structuredClone(checkpoints.get(`${key}:${digest}`)); }, put(key, digest, value) {
    checkpoints.set(`${key}:${digest}`, structuredClone(value));
  } };
  const reports = [];
  const options = { body, ir: documentIr(body), runtime, title: '테스트', imageMode: 'off', checkpoint,
    onWikiCompleted(value) { reports.push(structuredClone(value)); } };
  const cursorAt = (read, offset) => {
    const boundary = read.boundaries.find(row => row.offsetUtf16 === offset);
    assert(boundary, `missing cursor ${offset}`);
    return boundary.cursor;
  };
  const write = (onTool, args) => onTool('write_wiki', args);
  const finish = onTool => onTool('finish_wikis', {});
  let transportClosed = 0;
  function fake(turns, start = async (_params: any) => 'fixture-thread') {
    return async ({ onModelRequest, onUsage }) => ({
      async startThread(params) {
        assert.deepEqual(params.tools.map(tool => tool.name), ['read_document', 'write_wiki', 'finish_wikis']);
        return start(params);
      },
      async runTurn(params) {
        onModelRequest();
        onUsage({ input_tokens: 10, output_tokens: 2 });
        return await turns(params, onModelRequest) || { status: 'completed' };
      },
      async close() { transportClosed++; }
    });
  }

  const result = await composeWikisAgent({ ...options, createTransport: fake(async ({ input, onTool }) => {
    assert.equal(input.source.firstRead.text, body);
    assert.equal((await finish(onTool)).ok, false);
    for (const args of [null, { target: 'file', path: 'settings.json' }]) {
      assert.equal((await onTool('read_document', args)).ok, false);
    }
    assert.equal((await onTool('shell', {})).ok, false);
    const initial = input.source.firstRead;
    const split = first.indexOf('const line') + 'const line = 1;\n'.length;
    const draft = { draftId: 'table-code', sequence: 1, title: '표와 코드', tags: ['문서'], endCursor: cursorAt(initial, split), body: first.slice(0, split), final: false };
    const accepted = await write(onTool, draft);
    assert.equal(accepted.ok, true);
    assert.deepEqual(await write(onTool, draft), accepted, 'same chunk must return the same receipt');
    assert.equal((await write(onTool, { ...draft, body: draft.body + 'x' })).ok, false);
    assert.equal((await write(onTool, { draftId: 'other', sequence: 1, title: '다른 문서', tags: [], endCursor: cursorAt(initial, first.length), body: '다른 문서', final: true })).ok, false);
    assert.equal((await write(onTool, { draftId: draft.draftId, sequence: 2, endCursor: draft.endCursor, body: '', final: true })).ok, false, 'open code is not a completed Wiki');
    const readback = await onTool('read_document', { target: 'draft', draftId: draft.draftId });
    assert.equal(readback.text, draft.body);
    const final = { draftId: draft.draftId, sequence: 2, endCursor: cursorAt(initial, first.length), body: first.slice(split), final: true };
    assert.equal((await write(onTool, final)).ok, true);
    assert.deepEqual(await write(onTool, final), await write(onTool, final), 'final chunks are idempotent too');
    assert.equal((await finish(onTool)).ok, false, 'finish cannot skip the final topic');
    const end = { draftId: 'tail', sequence: 1, title: '마지막 주제', tags: [], endCursor: initial.endCursor, body: tail, final: true };
    assert.equal((await write(onTool, { ...end, body: tail + '[x](kb-asset:' + 'a'.repeat(64) + ')' })).ok, false);
    assert.equal((await write(onTool, end)).ok, true);
    assert.equal((await finish(onTool)).ok, true);
  }) });
  assert.equal(result.compositionVersion, 5);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].body, first);
  assert.equal(result.items[1].body, tail);
  assert.deepEqual(result.items.map(item => [item.sourceSpans[0].startUtf16, item.sourceSpans[0].endUtf16, item.sourceSpans[0].hash]), [[0, first.length, hash(first)], [first.length, body.length, hash(tail)]]);
  assert.equal(transportClosed, 1);
  assert(reports.some(row => row.activeWiki?.body.includes('const line')));
  assert.equal(validateWikiSizeReceipt(result.items[0]).status, 'verified');
  assert.equal(validateWikiSizeReceipt({ ...result.items[0], tags: ['changed'] }).status, 'unverified');

  const identity = { provider: 'lmstudio', model: runtime.model, modelPath: 'fixture.gguf', endpointHash: hash(runtime.baseUrl) };
  const tokenizer = { identity, countText: async value => value.length, countMessages: async messages => JSON.stringify(messages).length, close: async () => {} };
  const official = await createWikiSizeMeter({ runtime, tokenizer });
  const metadata = { title: 'x', summary: '', tags: [] };
  const atLimit = { ...metadata, body: 'x'.repeat(19986) };
  const exact = await official.measure(atLimit);
  assert.equal(exact.tokens, 20000);
  assert.equal(exact.status, 'verified');
  assert.equal((await official.measure({ ...atLimit, title: 'xx' })).status, 'over_limit');
  const unavailable = await createWikiSizeMeter({ runtime, tokenizer: null });
  assert.equal((await unavailable.measure({ ...metadata, body: '가'.repeat(8000) })).status, 'unverified');
  assert.equal((await unavailable.measure({ ...metadata, body: '가' })).sizeReceipt.method, 'utf8-upper-bound');
  const reconnected = await createWikiSizeMeter({ runtime, sizePolicy: unavailable.sizePolicy, tokenizer });
  const remeasured = await reconnected.measure({ ...metadata, body: '가'.repeat(8000) });
  assert.equal(remeasured.sizeReceipt.method, 'model-tokenizer');
  assert.deepEqual(remeasured.sizePolicy.tokenizer, identity);
  const wrong = await createWikiSizeMeter({ runtime: { ...runtime, model: 'different' }, sizePolicy: official.sizePolicy, tokenizer });
  assert.equal((await wrong.measure({ ...metadata, body: '가'.repeat(8000) })).status, 'unverified');
  const replaced = await createWikiSizeMeter({ runtime, sizePolicy: official.sizePolicy, tokenizer: { ...tokenizer, identity: { ...identity, modelPath: 'different.gguf' } } });
  assert.equal((await replaced.measure({ ...metadata, body: '가'.repeat(8000) })).status, 'unverified');
  await Promise.all([official.close(), unavailable.close(), reconnected.close(), wrong.close(), replaced.close()]);

  const source = '# 원본\n\n어떤 내용 😀.\n';
  const editOptions = { ...options, body: source, ir: documentIr(source) };
  const correctedArguments = await composeWikisAgent({ ...editOptions, instructions: '누락 필드 복구', tokenizer: null,
    createTransport: fake(async ({ input, onTool }) => {
      const draft = { draftId: 'corrected', sequence: 1, title: '복구', tags: [], body: source, final: true };
      const before = JSON.stringify([...checkpoints]);
      const rejected = await write(onTool, draft);
      assert.equal(rejected.error, 'knowledge_wiki_agent_invalid_arguments');
      assert.match(rejected.detail, /endCursor/, 'tell the model which required field is missing');
      assert.match(rejected.detail, /read_document/, 'explain where a valid source cursor comes from');
      assert.equal(JSON.stringify([...checkpoints]), before, 'rejected arguments must not change accepted work');
      assert.equal(rejected.nextSequence, 1);
      assert.equal(rejected.nextCursor, input.progress.nextCursor);
      assert.equal((await write(onTool, { ...draft, endCursor: input.source.firstRead.endCursor })).ok, true);
      assert.equal((await finish(onTool)).ok, true);
    }) });
  assert.equal(correctedArguments.finished, true);
  assert.equal(correctedArguments.items[0].body, source);
  await assert.rejects(composeWikisAgent({ ...editOptions, instructions: '누락 필드 반복', tokenizer: null,
    createTransport: fake(async ({ onTool }) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await write(onTool, { draftId: 'missing-cursor', sequence: 1, title: '미완료', tags: [], body: source, final: true });
      }
    }) }), error => {
    assert.equal(error.code, 'knowledge_wiki_agent_no_progress');
    assert.equal(error.details?.tool, 'write_wiki');
    assert.equal(error.details?.causeCode, 'knowledge_wiki_agent_invalid_arguments');
    assert.equal(error.details?.attempts, 3);
    assert.match(error.details?.detail || '', /endCursor/);
    assert(!JSON.stringify(error.details).includes(source), 'failure details must not copy document content');
    return true;
  });
  for (const unknownTool of [false, true]) {
    const privateText = 'private-source-fragment';
    await assert.rejects(composeWikisAgent({ ...editOptions, instructions: '실패 상세 최소화 ' + unknownTool, tokenizer: null,
      createTransport: fake(async ({ input, onTool }) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          await onTool(unknownTool ? privateText : 'write_wiki', unknownTool ? {} : {
            draftId: 'invalid-image', sequence: 1, title: '검증', tags: [],
            body: '![image](https://example.invalid/' + privateText + ')', final: true,
            endCursor: input.source.firstRead.endCursor
          });
        }
      }) }), error => {
      assert.equal(error.code, 'knowledge_wiki_agent_no_progress');
      assert.equal(error.details?.tool, unknownTool ? 'unknown' : 'write_wiki');
      assert.equal(error.details?.causeCode, unknownTool ? 'knowledge_wiki_agent_unknown_tool' : 'knowledge_invalid_composition_json');
      assert(!JSON.stringify(error.details).includes(privateText), 'stored failure details must omit document-derived diagnostics and unknown tool names');
      return true;
    });
  }
  const unverified = await composeWikisAgent({ ...editOptions, instructions: '토크나이저 없음', tokenizer: null, createTransport: fake(async ({ input, onTool }) => {
    const read = await onTool('read_document', { target: 'source', maxBytes: Buffer.byteLength(source.split('😀')[0]) + 3 });
    assert(!read.text.includes('\uFFFD'));
    assert(!read.boundaries.some(row => row.offsetUtf16 === source.indexOf('😀') + 1));
    const written = await write(onTool, { draftId: 'size-draft', sequence: 1, title: '검증 예정', tags: [],
      endCursor: input.source.firstRead.endCursor, body: '가'.repeat(8000), final: true });
    assert.equal(written.sizeStatus, 'unverified');
    assert.equal(written.tokens, null);
    assert.equal((await finish(onTool)).error, 'knowledge_wiki_agent_size_unverified');
  }) });
  assert.equal(unverified.finished, false);
  assert.equal(unverified.items[0].body, '가'.repeat(8000));
  assert.equal(unverified.items[0].sizeReceipt, undefined);

  const oversized = await composeWikisAgent({ ...editOptions, instructions: '실측 상한', tokenizer, createTransport: fake(async ({ input, onTool }) => {
    const draft = { draftId: 'bounded', sequence: 1, title: '실측 크기', tags: [], endCursor: input.source.firstRead.endCursor, final: true };
    const rejected = await write(onTool, { ...draft, body: 'x'.repeat(20000) });
    assert.equal(rejected.error, 'knowledge_wiki_agent_size_limit');
    assert.equal(rejected.nextCursor, input.progress.nextCursor);
    assert(rejected.tokens > 20000);
    assert.equal((await write(onTool, { ...draft, body: source })).ok, true);
    assert.equal((await finish(onTool)).ok, true);
  }) });
  assert.equal(oversized.items[0].body, source);

  const controller = new AbortController();
  let pendingWrite;
  let savedBeforeAbort;
  const original = { ...options, instructions: '중지 테스트', signal: controller.signal };
  await assert.rejects(composeWikisAgent({ ...original, createTransport: fake(async ({ input, onTool }) => {
    assert.equal((await write(onTool, { draftId: 'keep', sequence: 1, title: '유지', tags: [], endCursor: cursorAt(input.source.firstRead, first.length), body: first, final: true })).ok, true);
    savedBeforeAbort = JSON.stringify([...checkpoints]);
    controller.abort();
    pendingWrite = write(onTool, { draftId: 'late', sequence: 1, title: '금지', tags: [], endCursor: input.source.firstRead.endCursor, body: tail, final: true });
    await pendingWrite;
  }) }), error => error.code === 'knowledge_canceled');
  await pendingWrite.catch(() => {});
  assert.equal(JSON.stringify([...checkpoints]), savedBeforeAbort);

  const counting = new AbortController();
  let completeCount, inFlight;
  await assert.rejects(composeWikisAgent({ ...editOptions, instructions: '실측 중 취소', signal: counting.signal,
    tokenizer: { ...tokenizer, countText: async value => {
      savedBeforeAbort = JSON.stringify([...checkpoints]);
      const wait = new Promise(resolve => { completeCount = resolve; });
      counting.abort();
      return await wait || value.length;
    } },
    createTransport: fake(async ({ input, onTool }) => {
      inFlight = write(onTool, { draftId: 'in-flight', sequence: 1, title: '취소', tags: [], endCursor: input.source.firstRead.endCursor, body: source, final: true });
      await inFlight;
    }) }), error => error.code === 'knowledge_canceled');
  completeCount(42);
  await inFlight.catch(() => {});
  assert.equal(JSON.stringify([...checkpoints]), savedBeforeAbort, 'late tokenizer result must not commit a canceled write');

  const resumed = await composeWikisAgent({ ...options, instructions: original.instructions, createTransport: fake(async ({ input, onTool }) => {
    assert.deepEqual(input.progress.completedWikis.map(row => row.title), ['유지']);
    assert(!JSON.stringify(input.progress).includes('const line = 1;'));
    const read = await onTool('read_document', { target: 'source', cursor: input.progress.nextCursor });
    assert.equal(read.text, tail);
    assert.equal((await write(onTool, { draftId: 'tail', sequence: 1, title: '마지막 주제', tags: [], endCursor: read.endCursor, body: tail, final: true })).ok, true);
    assert.equal((await finish(onTool)).ok, true);
  }, async ({ resumeId }) => { assert.equal(resumeId, 'fixture-thread'); return 'fixture-thread'; }) });
  assert.deepEqual(resumed.items.map(item => item.title), ['유지', '마지막 주제']);

  let starts = 0, turns = 0;
  const windows = [];
  const recovering = fake(async ({ input, compact }) => {
    turns++;
    if (!compact) assert.equal(input.progress.completedWikis.length, 0);
    return { status: 'failed', error: { codexErrorInfo: 'contextWindowExceeded' } };
  }, async ({ resumeId }) => { assert.equal(resumeId, undefined); return 'new-' + ++starts; });
  await assert.rejects(composeWikisAgent({ ...options, instructions: '새 설정', createTransport: transportOptions => {
    windows.push(transportOptions.runtime.contextWindowTokens);
    return recovering(transportOptions);
  } }), /knowledge_wiki_agent_.*(?:context|progress)/);
  assert(starts <= 3 && turns <= 6, 'context errors without progress must not retry indefinitely');
  assert(windows[1] < windows[0], 'a new context recovery thread should use the smaller window');

  await assert.rejects(composeWikisAgent({ ...options, instructions: '요청 제한', createTransport: fake(async (_turn, request) => {
    for (let i = 0; i < 64; i++) request();
  }) }), /knowledge_wiki_agent_request_limit/);
  await assert.rejects(composeWikisAgent({ ...options, instructions: '자연어만 응답', createTransport: fake(async () => {}) }), /knowledge_wiki_agent_incomplete/);
  await assert.rejects(composeWikisAgent({ ...options, instructions: '무한 교정 방지', createTransport: fake(async ({ onTool }) => {
    await onTool('shell', {});
    await onTool('read_document', null);
    await onTool('shell', {});
    await onTool('finish_wikis', {});
    await onTool('shell', {});
  }) }), /knowledge_wiki_agent_no_progress/);
  await bundledCodexSmoke(composeWikisAgent);
  console.log('SMOKE OK: restricted Wiki authoring');
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
