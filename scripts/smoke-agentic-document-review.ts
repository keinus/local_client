const assert = require('node:assert/strict');
const { createSourceEvidenceStore } = require('../src/agentic/sourceEvidence');
const { reviewUnit, reviewDocumentChanges } = require('../src/agentic/runtime/documentReview');
const { reviewCompletion } = require('../src/agentic/runtime/completionReview');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');

const runtime = { model: 'document-review-smoke', baseUrl: 'http://review.invalid/v1', contextWindowTokens: 158720, contextWindowProvider: 'lmstudio' };
const response = (content, finish = 'stop', toolCalls = []) => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(content),
  ...(toolCalls.length ? { tool_calls: toolCalls } : {}) }, finish_reason: finish }] }), { headers: { 'content-type': 'application/json' } });
const call = (name, args) => ({ id: 'read-counterpart', type: 'function', function: { name, arguments: JSON.stringify(args) } });

function fixture(resultText = 'GET retries: 5. POST: never.') {
  const store = createSourceEvidenceStore();
  const source = store.capture('source.md', 'GET retries: 3. POST: never.');
  const result = store.capture('result.md', resultText);
  const unit = { side: 'source', sourceId: source.sourceId, start: 0, end: source.totalChars, text: store.get(source.sourceId).text };
  const evidence = [source, result].map(s => ({ sourceId: s.sourceId, start: 0, end: s.totalChars }));
  return { store, source, result, unit, verdict: { status: 'fail', issues: ['Retry count changed from 3 to 5.'], evidence } };
}

async function streamedCompletion(mode) {
  const reviewIdleMs = 600000;
  const nativeSet = global.setTimeout, nativeClear = global.clearTimeout;
  const deadlines = new Map<any, { at: number, callback: () => void }>();
  let clock = 0, chunks = 0;
  // Advance only the review's idle deadline. Transport timers keep their real
  // clock, and each SSE frame passes through the actual production parser.
  global.setTimeout = ((callback, ms, ...args) => {
    if (ms !== reviewIdleMs) return nativeSet(callback, ms, ...args);
    const handle = {};
    deadlines.set(handle, { at: clock + ms, callback: () => callback(...args) });
    return handle;
  }) as any;
  global.clearTimeout = ((handle) => {
    if (!deadlines.delete(handle)) nativeClear(handle);
  }) as any;
  const advance = ms => {
    clock += ms;
    for (const [handle, timer] of [...deadlines]) if (timer.at <= clock) {
      deadlines.delete(handle); timer.callback();
    }
  };
  const parent = new AbortController();
  const verdict = { requirements: [{ id: 'r', status: 'satisfied', evidenceIds: ['read'], reason: 'Inspected.' }], claims: [] };
  try {
    return await reviewCompletion({ contract: { requirements: [{ id: 'r', kind: 'source' }] }, observations: [{ id: 'read', kind: 'source', sourceText: 'Exact source.' }] }, {
      runtime: { ...runtime, timeoutMs: reviewIdleMs + 1 }, signal: parent.signal,
      fetchImpl: async (_url, init) => new Response(new ReadableStream({
        async pull(stream) {
          await new Promise<void>(resolve => setImmediate(resolve));
          if (mode === 'cancel' && chunks === 1) parent.abort(new Error('review fixture cancelled'));
          advance(mode === 'stalled' && chunks === 1 ? reviewIdleMs + 1 : 240000);
          if (init.signal.aborted) { stream.error(init.signal.reason); return; }
          if (chunks++ < 4) {
            const delta = mode === 'heartbeat' ? {} : chunks % 2 ? { reasoning_content: 'Comparing. ' } : { content: ' ' };
            stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: null }] }) + '\n\n'));
          } else {
            stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(verdict) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n'));
            stream.close();
          }
        }
      }), { headers: { 'content-type': 'text/event-stream' } })
    });
  } finally {
    global.setTimeout = nativeSet; global.clearTimeout = nativeClear;
  }
}

async function main() {
  const failures = [];
  const check = async (name, run) => {
    try { await run(); console.log('PASS: ' + name); }
    catch (e) { failures.push(name); console.error('SMOKE FAIL: ' + name + ': ' + e.message); }
  };
  await check('an unchanged baseline retains separate source and result roles', async () => {
    const f = fixture();
    const unchanged = f.store.get(f.result.sourceId);
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId), unchanged], [unchanged], f.store, 'Preserve existing text.', {
      runtime, baselineIds: [unchanged.sourceId], fetchImpl: async (_url, init) => {
        const input = JSON.parse(JSON.parse(init.body).messages[1].content);
        const same = input.manifest.filter(row => row.sourceId === unchanged.sourceId);
        assert.deepEqual(same.map(row => row.side), ['source', 'result']);
        assert.equal(same[0].baseline, true);
        assert.equal(same[1].baseline, undefined);
        return response({ status: 'pass', issues: [], evidence: f.verdict.evidence });
      }
    });
    assert.equal(result.status, 'pass');
  });
  await check('accept citations to both the supplied unit and its counterpart without rereading', async () => {
    const f = fixture(); let requests = 0;
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', { runtime,
      fetchImpl: async () => { if (++requests > 1) throw Error('The valid first verdict was rejected'); return response(f.verdict); } });
    assert.equal(result.status, 'fail');
    assert.equal(requests, 1);
    assert.deepEqual(result.evidence, f.verdict.evidence);
  });
  await check('complete inline evidence reaches a verdict without exposing redundant read tools', async () => {
    const f = fixture('GET retries: 3. POST: never.'); let offeredTools = false;
    const result = await reviewDocumentChanges({ store: f.store, sourceIds: [f.source.sourceId], resultIds: [f.result.sourceId], userRequest: 'Preserve facts.' }, { runtime,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        offeredTools ||= Boolean(body.tools?.length);
        const counterparts = body.messages.slice(2).map(m => JSON.parse(m.content).counterpart).filter(Boolean);
        return response({ status: 'pass', issues: [], evidence: counterparts.map(c => ({ sourceId: c.sourceId, start: c.start, end: c.end })) });
      } });
    assert.equal(result.status, 'pass');
    assert.equal(result.checkedUnits, 3);
    assert.equal(offeredTools, false);
  });
  await check('a truncated reply does not erase evidence still present in base messages', async () => {
    const f = fixture(); let requests = 0;
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', { runtime,
      fetchImpl: async () => {
        requests += 1;
        if (requests === 1) return response('', 'length');
        if (requests > 2) throw Error('Retained evidence was forgotten');
        return response(f.verdict);
      } });
    assert.equal(result.status, 'fail');
    assert.equal(requests, 2);
  });
  await check('small additional originals are supplied before review tools are closed', async () => {
    const f = fixture();
    const original = f.store.capture('existing-before.md', 'Keep the original owner description.');
    let supplied = false;
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId), f.store.get(original.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve both originals.', {
      runtime, fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        supplied = body.messages.some(row => row.content.includes('Keep the original owner description.'));
        return response(f.verdict);
      }
    });
    assert.equal(result.status, 'fail');
    assert(supplied, 'an original listed in the manifest must not be silently unavailable when reading tools are closed');
  });
  await check('unprovided additional originals remain accessible through read tools', async () => {
    const f = fixture(), extra = f.store.capture('additional-source.md', 'z'.repeat(16001)); let offered = false;
    await reviewUnit(f.unit, [f.store.get(f.source.sourceId), f.store.get(extra.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Compare all sources.', {
      runtime, fetchImpl: async (_url, init) => { offered = JSON.parse(init.body).tools?.some(t => t.function.name === 'read_review_source'); return response(f.verdict); }
    });
    assert(offered, 'fully supplied counterparts do not imply that every relevant original is supplied');
  });
  await check('reasoning truncation can grow the verdict budget within the same evidence context', async () => {
    const f = fixture(); const budgets = [];
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', {
      runtime, fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body); budgets.push(body.max_tokens);
        return body.max_tokens < 6000 ? response('', 'length') : response(f.verdict);
      }
    });
    assert.equal(result.status, 'fail', JSON.stringify({ result, budgets }));
    assert.equal(budgets.length, 2);
  });
  await check('truncation remains bounded when the context cannot reserve more output', async () => {
    const f = fixture(); const budgets = [];
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', {
      runtime: { ...runtime, contextWindowTokens: 4096 }, fetchImpl: async (_url, init) => {
        budgets.push(JSON.parse(init.body).max_tokens); return response('', 'length');
      }
    });
    assert.equal(result.reason, 'review_response_truncated');
    assert.equal(budgets.length, 3);
    assert(budgets.every(n => n <= 1024));
  });
  await check('a tool-shaped reply receives one verdict-format repair, never automatic approval', async () => {
    const f = fixture(); let requests = 0;
    const wrong = { read_review_source: { sourceId: f.result.sourceId, start: 0, end: f.result.totalChars } };
    const options = { runtime, fetchImpl: async () => response(++requests === 1 ? wrong : f.verdict) };
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', options);
    assert.equal(result.status, 'fail');
    assert.equal(requests, 2);
    requests = 0;
    const invalid = await reviewUnit(f.unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', {
      runtime, fetchImpl: async () => { requests++; return response(wrong); }
    });
    assert.equal(invalid.reason, 'invalid_document_review');
    assert.equal(requests, 2);
  });
  await check('small document completion evidence fits in one review without forced paging', async () => {
    const agent = new PrivateAgentRuntime({ runtime });
    agent.sourceEvidence = createSourceEvidenceStore();
    const text = 'Keep every exception.\n'.repeat(400);
    let requests = 0;
    const result = await reviewCompletion({ contract: { requirements: [{ id: 'source', kind: 'source', description: 'Inspect the source.' }] },
      observations: [{ id: 'read', kind: 'source', sourceText: agent.completionText(text) }], userRequest: 'Inspect source.md.' }, { runtime,
      readEvidence: id => agent.sourceEvidence.get(id.slice(7)).text,
      fetchImpl: async () => {
        requests += 1;
        return response({ requirements: [{ id: 'source', status: 'satisfied', evidenceIds: ['read'], reason: 'Source inspected.' }], claims: [], unmetUserRequests: [] });
      } });
    assert.equal(result.status, 'reviewed');
    assert.equal(requests, 1, 'the whole-payload budget should decide whether a small document needs external pages');
  });
  await check('streaming review progress can exceed the idle deadline in total', async () => {
    const result = await streamedCompletion('progress');
    assert.equal(result.status, 'reviewed', JSON.stringify(result));
  });
  await check('identical review texts are supplied once without losing distinct versions or evidence identities', async () => {
    const shared = 'Preserve every number and exception.\n'.repeat(240), distinct = shared + 'A distinct final sentence.';
    const input = { contract: { requirements: [{ id: 'r', kind: 'artifact' }] }, observations: [
      { id: 'source', kind: 'source', sourceText: shared },
      { id: 'change', kind: 'change', current: true, beforeText: distinct, afterText: shared },
      { id: 'artifact', kind: 'artifact', exists: true, readable: true, content: shared }
    ] };
    const original = JSON.stringify(input); let wire;
    const result = await reviewCompletion(input, { runtime, fetchImpl: async (_url, init) => {
      wire = JSON.parse(JSON.parse(init.body).messages[1].content);
      return response({ requirements: [{ id: 'r', status: 'satisfied', evidenceIds: ['artifact'], reason: 'Exact contents inspected.' }], claims: [] });
    } });
    assert.equal(result.status, 'reviewed');
    let occurrences = 0;
    const visit = value => { if (value === shared) occurrences++; else if (value && typeof value === 'object') Object.values(value).forEach(visit); };
    visit(wire);
    assert.equal(occurrences, 1, 'the same final document must not occupy the review context three times');
    const resolve = value => typeof value === 'string' ? value : wire.inlineTexts[value.inlineTextRef];
    assert.equal(resolve(wire.observations[0].sourceText), shared);
    assert.equal(resolve(wire.observations[1].afterText), shared);
    assert.equal(resolve(wire.observations[2].content), shared);
    assert.equal(resolve(wire.observations[1].beforeText), distinct);
    assert.deepEqual(wire.observations.map(row => row.id), input.observations.map(row => row.id));
    assert.equal(JSON.stringify(input), original, 'local evidence validation must retain the exact original observations');
  });
  for (const mode of ['stalled', 'heartbeat']) await check('review still times out without actual progress: ' + mode, async () => {
    const result = await streamedCompletion(mode);
    assert.equal(result.reason, 'review_timeout', JSON.stringify(result));
  });
  await check('parent cancellation still interrupts a progressing review', async () => {
    await assert.rejects(streamedCompletion('cancel'), /review fixture cancelled/);
  });
  await check('missing long counterparts remain readable, then redundant tools are withdrawn', async () => {
    const f = fixture('x'.repeat(16001)); let requests = 0; let pages = [];
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', { runtime,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body); requests += 1;
        if (requests <= 3) {
          assert(body.tools?.some(t => t.function.name === 'read_review_source'));
          return response('', 'tool_calls', [call('read_review_source', { sourceId: f.result.sourceId, offset: (requests - 1) * 8000, limit: 8000 })]);
        }
        pages = body.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content).sourceEvidence);
        assert.equal(body.tool_choice, 'none');
        assert(!body.tools?.some(t => t.function.name === 'read_review_source'));
        return response(f.verdict);
      } });
    assert.equal(result.status, 'fail', JSON.stringify({ result, requests, pages }));
    assert.equal(requests, 4);
  });
  for (const kind of ['unknown', 'outside-unit', 'out-of-range']) await check('reject unavailable evidence: ' + kind, async () => {
    const f = fixture();
    if (kind === 'outside-unit') f.source = f.store.capture('source.md', 'x'.repeat(16001));
    const unit = { ...f.unit, sourceId: f.source.sourceId, start: 4, end: 10, text: f.store.get(f.source.sourceId).text.slice(4, 10) };
    const evidence = kind === 'unknown' ? [{ sourceId: 'unknown', start: 0, end: 1 }]
      : kind === 'outside-unit' ? [{ sourceId: f.source.sourceId, start: 0, end: 4 }]
        : [{ sourceId: f.result.sourceId, start: 0, end: f.result.totalChars + 1 }];
    let requests = 0;
    const result = await reviewUnit(unit, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', { runtime,
      fetchImpl: async () => { requests += 1; return response({ status: 'fail', issues: ['Untrusted finding'], evidence }); } });
    assert.equal(result.status, 'pending');
    assert.equal(requests, 3, 'invalid evidence must be rejected without an unbounded correction loop');
  });
  await check('enrichment compares reference, existing passage and final result; missing baseline cannot pass', async () => {
    const f = fixture('Existing paragraph. Summary: retries are supported.');
    const baseline = f.store.capture('before.md', 'Existing paragraph.');
    const sources = [f.store.get(f.source.sourceId), f.store.get(baseline.sourceId)];
    let requests = 0;
    const result = await reviewUnit(f.unit, sources, [f.store.get(f.result.sourceId)], f.store, '보강: 예외와 횟수를 본문에 통합하라.', {
      runtime, operation: 'enrich', baselineIds: [baseline.sourceId], fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body); requests++;
        const input = JSON.parse(body.messages[1].content);
        assert.equal(input.operation, 'enrich'); assert(input.manifest.find(row => row.sourceId === baseline.sourceId).baseline);
        assert(JSON.stringify(body.messages).includes('Existing paragraph.') && body.messages[0].content.includes('three'));
        // A judge which cites only the result has not compared the baseline.
        if (requests === 1) return response({ status: 'pass', issues: [], evidence: [{ sourceId: f.result.sourceId, start: 0, end: 10 }] });
        return response({ status: 'fail', issues: ['result.md appends a vague summary; source.md retry count 3 and POST exception are absent from the relevant passage.'],
          evidence: [...f.verdict.evidence, { sourceId: baseline.sourceId, start: 0, end: baseline.totalChars }], summary: 'Compared source details, baseline paragraph and appended summary.' });
      } });
    assert.equal(result.status, 'fail'); assert.equal(requests, 2); assert(result.summary.includes('baseline'));
  });
  await check('global review receives local findings and reads every remaining page before passing', async () => {
    const f = fixture();
    const localReviews = Array.from({ length: 9 }, (_, i) => ({ status: 'pass', summary: `Compared section ${i}: preserved its exception.`, unit: { side: 'source', start: i * 10, end: i * 10 + 10 } }));
    let requests = 0;
    const result = await reviewUnit({ side: 'global', text: 'Review organization.' }, [f.store.get(f.source.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Preserve facts.', {
      runtime, localReviews, fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body); requests++;
        const input = JSON.parse(body.messages[1].content);
        assert.equal(input.localReviews.total, 9); assert.equal(input.localReviews.checks.length, 6);
        if (requests === 2) return response('', 'tool_calls', [call('read_review_checks', { offset: 6, limit: 3 })]);
        if (requests === 3) assert(body.messages.some(row => row.role === 'tool' && JSON.parse(row.content).checks[2].summary.includes('section 8')));
        return response({ status: 'pass', issues: [], evidence: f.verdict.evidence, summary: 'All local comparisons and overall organization reviewed.' });
      } });
    assert.equal(requests, 3); assert.equal(result.status, 'pass');
  });
  await check('explicit summary mode allows omissions without a three-way enrichment gate', async () => {
    const f = fixture('Requested short summary.');
    const baseline = f.store.capture('before.md', 'Old prose.');
    const result = await reviewUnit(f.unit, [f.store.get(f.source.sourceId), f.store.get(baseline.sourceId)], [f.store.get(f.result.sourceId)], f.store, 'Summarize into one sentence.', {
      runtime, operation: 'summarize', baselineIds: [baseline.sourceId], fetchImpl: async () => response({ status: 'pass', issues: [], evidence: f.verdict.evidence }) });
    assert.equal(result.status, 'pass');
  });
  if (failures.length) process.exitCode = 1;
  else console.log('PASS: document review evidence and bounded tool use');
}
main().catch(e => { console.error('SMOKE FAIL: ' + (e.stack || e.message)); process.exitCode = 1; });
