const assert = require('node:assert/strict');
const { reviewCompletion } = require('../src/agentic/runtime/completionReview');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { createSourceEvidenceStore, mergeRanges } = require('../src/agentic/sourceEvidence');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { fits } = require('../src/agentic/runtime/documentReview');
const { completionReply } = require('./fixtures/completion-runtime');

const runtime = { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture', contextWindowTokens: 8000 };
const profile = { ...resolveOpenAiModelProfile('fixture'), toolCallStrategy: 'native' };
const verdict = { requirements: [{ id: 'r', status: 'missing', reason: 'The opening exception must be preserved.', evidenceIds: ['artifact'] }], claims: [] };
const toolCall = (args) => [{ id: `read-${args.offset || 0}`, type: 'function', function: { name: 'read_review_evidence', arguments: JSON.stringify(args) } }];

async function largeReview(mode) {
  const first = 'Required exception: keep value 42.\n';
  const texts = [first + '본문 자료와 예외 조건 🧪\n'.repeat(15000), '작성된 본문 자료 🧪\n'.repeat(20000) + 'END_OF_ARTIFACT'];
  assert(texts.every(text => text.length > 200000));
  const store = createSourceEvidenceStore({});
  const descriptors = texts.map(text => PrivateAgentRuntime.prototype.completionText.call({ sourceEvidence: store }, text));
  const sources = new Map(descriptors.map((ref, i) => [ref.reviewEvidenceRef, texts[i]]));
  const seen = new Map<string, any[]>();
  let requests = 0, checkpoints = 0, saved;
  const controller = new AbortController();
  const input = { contract: { requirements: [{ id: 'r', kind: 'artifact' }] },
    observations: [{ id: 'artifact', kind: 'artifact', beforeText: descriptors[0], content: descriptors[1] }] };
  const options = {
    runtime: mode === 'checkpoint-toggle' ? { ...runtime, contextWindowProvider: 'lmstudio', loadedContextModel: runtime.model, loadedReasoningOptions: ['off', 'on'] } : runtime,
    profile: mode === 'json-direct-verdict' ? { ...profile, toolCallStrategy: 'json_fallback' } : profile,
    readEvidence: id => sources.get(id),
    onCheckpoint: checkpoint => {
      saved = checkpoint;
      for (const row of checkpoint.reviewedRanges) {
        for (const range of row.ranges) assert((seen.get(row.id) || []).some(read => read.start <= range.start && read.end >= range.end),
          'a checkpoint must never mark pending pages as already delivered');
      }
      if (mode === 'resume' && checkpoints === 2) controller.abort(new Error('fixture interrupted'));
    },
    fetchImpl: async (_url, init) => {
      requests++;
      const body = JSON.parse(init.body);
      assert(fits(body, runtime, body.max_tokens), 'every transformed request must fit the input and output budget');
      for (const row of body.messages) {
        let page;
        try { page = row.role === 'tool' ? JSON.parse(row.content) : JSON.parse(row.content).reviewEvidencePage; } catch { continue; }
        if (!page || !sources.has(page.id)) continue;
        assert.equal(page.text, sources.get(page.id).slice(page.offset, page.end), 'every delivered page must contain exact original text');
        seen.set(page.id, mergeRanges([...(seen.get(page.id) || []), { start: page.offset, end: page.end }]));
      }
      if (body.messages.at(-1).content.startsWith('REVIEW CHECKPOINT.')) {
        checkpoints++;
        if (mode === 'checkpoint-toggle') assert.equal(body.reasoning_effort, 'none', 'only the internal checkpoint uses the confirmed off switch');
        if (mode === 'checkpoint-format' && checkpoints === 1) return completionReply('{"notes":"unescaped "quote""}');
        if (mode === 'checkpoint-protocol' && !body.messages[0].content.startsWith('Save a partial completion-review checkpoint.')) {
          // Reproduce the real Qwen reply: the final-review system still asks
          // for all missing evidence, overriding the checkpoint user message.
          return completionReply('<tool_call><function=read_review_evidence><parameter=id>snapshot</parameter></function></tool_call>');
        }
        assert(!body.tools?.some(tool => tool.function.name === 'read_review_evidence'), 'a checkpoint must not offer the final-review read protocol');
        assert(body.messages.some(row => row.content?.includes(first.trim())), 'the first decisive exception must survive every checkpoint');
        const citation: any = { id: descriptors[0].reviewEvidenceRef, start: 0, end: first.length, quote: first };
        if (mode === 'quote-only') { delete citation.start; delete citation.end; }
        if (mode === 'wrong-offset') { citation.start++; citation.end++; }
        if (mode === 'ambiguous-quote') { delete citation.start; delete citation.end; citation.quote = '본문 자료와 예외 조건 🧪'; }
        if (mode === 'unread-quote') { delete citation.start; delete citation.end; citation.id = descriptors[1].reviewEvidenceRef; citation.quote = 'END_OF_ARTIFACT'; }
        return completionReply({ notes: first.trim(), citations: [citation] });
      }
      if (mode === 'checkpoint-toggle') assert.notEqual(body.reasoning_effort, 'none', 'the final semantic reviewer keeps its existing reasoning policy');
      if (mode === 'tools' || mode === 'resume') {
        for (const [id, text] of sources) {
          const offset = (seen.get(id) || []).find(range => range.start === 0)?.end || 0;
          if (offset < text.length) return completionReply('', [offset, offset + 1000].filter(start => start < text.length)
            .flatMap(start => toolCall({ id, offset: start, limit: 1000 })));
        }
      }
      return completionReply(verdict);
    }
  };
  if (mode === 'resume') {
    await assert.rejects(reviewCompletion(input, { ...options, signal: controller.signal }), /fixture interrupted/);
    assert(saved?.reviewedRanges.length, 'interruption must retain a grounded checkpoint');
    seen.clear();
    for (const row of saved.reviewedRanges) seen.set(row.id, row.ranges);
  }
  const result = await reviewCompletion(input, { ...options, ...(mode === 'resume' ? { reviewCheckpoint: saved } : {}) });
  if (['wrong-offset', 'ambiguous-quote', 'unread-quote'].includes(mode)) {
    assert.equal(result.reason, 'review_checkpoint_unavailable', JSON.stringify({ mode, result }));
    return { mode, rejected: true };
  }
  assert.equal(result.status, 'reviewed', JSON.stringify({ mode, result }));
  if (mode === 'quote-only') assert.deepEqual(saved.citations, [{ id: descriptors[0].reviewEvidenceRef, start: 0, end: first.length, quote: first }]);
  assert.equal(result.requirements[0].status, 'missing', 'paging must not turn a negative semantic verdict into success');
  for (const [id, text] of sources) assert.deepEqual(seen.get(id), [{ start: 0, end: text.length }], 'both documents must reach their final character');
  assert(checkpoints > 1, 'large documents must span multiple bounded review contexts');
  if (mode === 'tools') assert(requests > 128, 'continued progress must not hit the old fixed iteration cap');
  return { mode, chars: texts.map(text => text.length), requests, checkpoints };
}

async function main() {
  const text = 'Exact evidence. '.repeat(200);
  const input = { contract: { requirements: [{ id: 'r', kind: 'artifact' }] }, observations: [{ id: 'artifact', kind: 'artifact',
    content: { reviewEvidenceRef: 'snapshot', chars: text.length, preview: text.slice(0, 10) } }] };
  const options = { runtime, profile, readEvidence: () => text };
  const fallback = { ...profile, toolCallStrategy: 'json_fallback' };
  let fallbackCalls = 0;
  const compatible = await reviewCompletion(input, { ...options, profile: fallback, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    assert(!body.tools, 'a JSON fallback host must not receive native tool schemas');
    return ++fallbackCalls === 1 ? completionReply({ tool: 'read_review_evidence', arguments: { id: 'snapshot' } }) : completionReply(verdict);
  } });
  assert.equal(compatible.status, 'reviewed', JSON.stringify(compatible));
  let nativeRejected = 0, fallbackReads = 0;
  const recovered = await reviewCompletion(input, { ...options, profile: { ...profile, toolCallStrategy: 'native_then_json_fallback' }, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.tools) {
      nativeRejected++;
      return new Response(JSON.stringify({ error: { message: 'tools are not supported' } }), { status: 400 });
    }
    return ++fallbackReads === 1 ? completionReply({ tool: 'read_review_evidence', arguments: { id: 'snapshot' } }) : completionReply(verdict);
  } });
  assert.equal(recovered.status, 'reviewed', JSON.stringify(recovered));
  assert.equal(nativeRejected, 1, 'reuse a working fallback instead of retrying unsupported native tools for every page');
  assert.equal(fallbackReads, 2);
  let qwenCalls = 0;
  const qwenProfile = { ...resolveOpenAiModelProfile('Qwen3.8-27B', { provider: 'vllm' }), toolCallStrategy: 'qwen_xml_fallback' };
  const qwen = await reviewCompletion(input, { ...options, profile: qwenProfile, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    assert(!body.tools, 'Qwen text tools must remain in the configured fallback protocol');
    return ++qwenCalls === 1 ? completionReply('<tool_call>\n<function=read_review_evidence>\n<parameter=id>snapshot</parameter>\n</function>\n</tool_call>') : completionReply(verdict);
  } });
  assert.equal(qwen.status, 'reviewed', JSON.stringify(qwen));
  assert.equal(qwenCalls, 2);
  let repairs = 0;
  const repaired = await reviewCompletion(input, { ...options, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    if (++repairs === 1) return completionReply('', toolCall({ id: 'snapshot', offset: -1 }));
    if (repairs === 2) {
      assert(body.messages.at(-1).content.includes('invalid_argument:read_review_evidence.offset:minimum'), 'report the actual argument error to the model');
      return completionReply('', toolCall({ id: 'snapshot' }));
    }
    return completionReply(verdict);
  } });
  assert.equal(repaired.status, 'reviewed', JSON.stringify(repaired));
  let invalidCalls = 0;
  const invalid = await reviewCompletion(input, { ...options, fetchImpl: async () => {
    invalidCalls++;
    return completionReply('', toolCall({ id: 'snapshot', offset: -1 }));
  } });
  assert.equal(invalid.reason, 'invalid_review_tool_call');
  assert.equal(invalidCalls, 3, 'broken calls need a bounded repair, not an unbounded retry');
  let repeatedCalls = 0;
  const repeated = await reviewCompletion(input, { ...options, fetchImpl: async () => {
    repeatedCalls++;
    return completionReply('', toolCall({ id: 'snapshot', offset: 0, limit: 100 }));
  } });
  assert.equal(repeated.reason, 'review_read_no_progress');
  assert(repeatedCalls <= 5);
  const reports = [];
  for (const mode of ['checkpoint-toggle', 'checkpoint-format', 'quote-only', 'wrong-offset', 'ambiguous-quote', 'unread-quote', 'checkpoint-protocol', 'tools', 'direct-verdict', 'json-direct-verdict', 'resume']) reports.push(await largeReview(mode));
  console.log('SMOKE PASS:', JSON.stringify({ fallbackCalls, nativeRejected, qwenCalls, repairs, invalidCalls, repeatedCalls, reports }));
}
main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
