/* eslint-disable no-console */
const assert = require('node:assert/strict');
const { fitRagBodyToContextWindow, ragRequestState } = require('../src/ragContextBudget');
const { contextWindowState } = require('../src/contextWindow/requestPreflight');
const { resolveContextWindowTokens } = require('../src/contextWindow/tokenEstimation');
const { continuationReserveMessages, withContinuationProtocolMessages } = require('../src/chatContinuation');
const { buildRagResult } = require('../src/workers/ragWorker');
const { __test: provider } = require('../src/chatService');

async function main() {
  const docs = Array.from({ length: 20 }, (_, index) => ({
    source_uri: `wiki:rank-${index + 1}`,
    title: `검색 순위 ${index + 1}`,
    text: `문서${index + 1} ` + '검색근거원문한글'.repeat(450),
    score: 1 - index * 0.01,
    context_unit: 'document'
  }));
  const baseBody = {
    model: 'unlisted-local-model',
    max_tokens: 1024,
    messages: [{ role: 'system', content: '근거를 인용하세요.' }, { role: 'user', content: '상위 검색 결과로 답변해줘.' }]
  };
  const ragConfig = { finalContextChunkCount: 20, upstreamMaxBytes: 33000, contextMaxCharsTotal: 12000, contextDocsMaxChars: 10000, reversePacking: true };
  const full = fitRagBodyToContextWindow({ baseBody, docHits: docs, ragConfig });
  assert.equal(full.error, null);
  assert.equal(full.packedHits.length, 20);
  assert.equal(full.trace.clipped_count, 0);
  assert.equal(full.trace.model_context_tokens, resolveContextWindowTokens({ model: baseBody.model }));
  assert.equal(full.trace.upstream_prompt_budget_bytes, null);
  assert.equal(full.trace.context_total_budget, null);
  assert.ok(Buffer.byteLength(JSON.stringify(full.body)) > 33000);
  assert.deepEqual(full.body.messages.at(-1), baseBody.messages.at(-1));
  assert.equal(full.trace.included_hits[0].source_uri, docs[19].source_uri, 'reverse rendering remains available');

  const top3 = fitRagBodyToContextWindow({ baseBody, docHits: [...docs].reverse(), ragConfig: { ...ragConfig, finalContextChunkCount: 3 } });
  assert.deepEqual(top3.packedHits.map((hit) => hit.source_uri), docs.slice(0, 3).map((hit) => hit.source_uri));
  const modelProfile = { limit: { context: 12000, output: 4096 } };
  const limited = fitRagBodyToContextWindow({ baseBody, docHits: docs, ragConfig, modelProfile });
  assert.equal(limited.error, null);
  assert.ok(limited.packedHits.length > 0 && limited.packedHits.length < 20);
  assert.deepEqual(limited.packedHits.map((hit) => hit.source_uri), docs.slice(0, limited.packedHits.length).map((hit) => hit.source_uri));
  assert.equal(limited.packedHits[0].text, full.packedHits[0].text, 'top evidence must remain intact');
  assert.equal(limited.packedHits.filter((hit) => hit.context_pack_mode === 'clipped').length, 1);
  assert.equal(limited.packedHits.at(-1).context_pack_mode, 'clipped');
  assert.ok(limited.omittedHits.every((hit) => hit.omission_reason === 'context_token_budget_exhausted'));
  assert.ok(ragRequestState(limited.body, modelProfile, ragConfig).fits);
  const delivered = limited.body.messages.find(message => message.content.includes('[D1] source=')).content;
  const blocks = delivered.split(/(?=^\[D\d+\] source=)/m).slice(1);
  assert.equal(limited.trace.included_hits.length, blocks.length);
  assert.ok(blocks.every((block, index) => limited.trace.included_hits[index].packed_excerpt === block.slice(block.indexOf('\n') + 1).trimEnd()),
    'citation snapshots must match the final prompt, including reversed order and clipping');
  assert.ok(limited.trace.included_hits.every(hit => !('wiki_revision' in hit) && !('wiki_doc_id' in hit)),
    'missing Wiki identity or version must stay absent');
  const forward = fitRagBodyToContextWindow({ baseBody, docHits: docs, ragConfig: { ...ragConfig, reversePacking: false }, modelProfile });
  assert.deepEqual(forward.packedHits.map((hit) => hit.source_uri), limited.packedHits.map((hit) => hit.source_uri));

  const richBody = {
    ...baseBody,
    max_tokens: undefined,
    max_completion_tokens: 3000,
    messages: [...baseBody.messages, {
      role: 'user', content: [{ type: 'text', text: '첨부 내용도 참고해줘.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }]
    }],
    tools: [{ type: 'function', function: { name: 'lookup', description: 'tool schema '.repeat(350), parameters: { type: 'object', properties: {} } } }],
    response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: { type: 'object', description: 'format '.repeat(200) } } }
  };
  const rich = fitRagBodyToContextWindow({ baseBody: richBody, docHits: docs, ragConfig, modelProfile });
  assert.equal(rich.error, null);
  assert.equal(rich.trace.output_reserve_tokens, 3000);
  assert.ok(rich.trace.non_rag_prompt_tokens > limited.trace.non_rag_prompt_tokens + 2000);
  assert.ok(rich.packedHits.length < limited.packedHits.length);
  assert.deepEqual(rich.body.tools, richBody.tools);
  assert.deepEqual(rich.body.messages.at(-1), richBody.messages.at(-1));
  assert.ok(ragRequestState(rich.body, modelProfile, ragConfig).fits);

  const defaultProfile = { ...modelProfile, options: { defaultExtraBody: { extra_context: 'default input '.repeat(500) } } };
  const withDefaults = fitRagBodyToContextWindow({ baseBody, docHits: docs, ragConfig, modelProfile: defaultProfile });
  assert.ok(withDefaults.trace.non_rag_prompt_tokens > limited.trace.non_rag_prompt_tokens + 1000);
  assert.ok(ragRequestState(withDefaults.body, defaultProfile, ragConfig).fits);
  const mapped = fitRagBodyToContextWindow({ baseBody: { ...baseBody, model: 'qwen3.5-35b-a3b' }, docHits: docs, ragConfig });
  assert.equal(mapped.trace.model_context_tokens, resolveContextWindowTokens({ model: 'qwen3.5-35b-a3b' }));

  const reserved = fitRagBodyToContextWindow({ baseBody, docHits: docs, ragConfig, modelProfile, reserveMessages: continuationReserveMessages(baseBody) });
  const continuedBody = { ...reserved.body, messages: withContinuationProtocolMessages(reserved.body.messages, { sentinel: '<<<LOCAL_RAG_CONTINUE:req:0123456789abcdef>>>' }) };
  assert.ok(ragRequestState(continuedBody, modelProfile, ragConfig).fits, 'IPC packing must reserve the provider continuation protocol');
  assert.equal(continuationReserveMessages(richBody).length, 0, 'tool requests should not reserve an unused continuation protocol');

  const oversizedBody = { ...baseBody, messages: [{ role: 'user', content: '넘친질문'.repeat(6000) }] };
  const rejected = fitRagBodyToContextWindow({ baseBody: oversizedBody, docHits: docs, ragConfig, modelProfile });
  assert.equal(rejected.error?.code, 'context_window_input_too_large');
  assert.equal(rejected.error?.status, 413);
  assert.deepEqual(rejected.body.messages, oversizedBody.messages, 'current question must not be truncated');
  const lateOversize = { ...limited.body, messages: [...limited.body.messages, { role: 'assistant', content: 'x'.repeat(50000) }] };
  assert.throws(() => provider.prepareBudgetedAttemptBody(lateOversize, { modelProfile, ragConfig, ragContextOnly: true }), /context_window_input_too_large/);
  const aboveBytes = { ...baseBody, messages: [{ role: 'user', content: 'x'.repeat(40000) }] };
  assert.doesNotThrow(() => provider.prepareBudgetedAttemptBody(aboveBytes, { ragConfig, ragContextOnly: true }));
  assert.throws(() => provider.prepareBudgetedAttemptBody(aboveBytes, { ragConfig }), /upstream/);

  const worker = await buildRagResult({
    dataRoot: '', queryForRetrieval: '검색', safeDocTopK: 5, ragConfig: { ...ragConfig, finalContextChunkCount: 1 },
    model: baseBody.model, messages: richBody.messages, requestBody: richBody, modelProfile
  }, { searchWikiDocs: async () => docs.map((doc, index) => ({ doc_id: `stable-${index + 1}`, revision: index + 8,
    path: `wiki/rank-${index + 1}.md`, title: doc.title, retrieval_text: doc.text, search_score: doc.score })) });
  assert.equal(worker.error, undefined);
  assert.equal(worker.ragTrace.selected_before_budget_count, 5, 'configured document count overrides legacy chunk count');
  assert.equal(worker.ragTrace.output_reserve_tokens, 3000);
  const wikiHit = worker.ragTrace.included_hits.find(hit => hit.source_uri === 'wiki:wiki/rank-1.md');
  assert.equal(wikiHit.wiki_doc_id, 'stable-1');
  assert.equal(wikiHit.wiki_revision, 8);
  const prepared = provider.prepareBudgetedAttemptBody({ ...richBody, messages: worker.messages }, { modelProfile, ragConfig, ragContextOnly: true });
  assert.ok(contextWindowState({ body: prepared, model: baseBody.model, modelProfile }).fits);
  console.log(JSON.stringify({ ok: true, fullDocs: full.packedHits.length, fullBytes: Buffer.byteLength(JSON.stringify(full.body)), limitedDocs: limited.packedHits.length, inputTokens: limited.trace.estimated_input_tokens, hardTokens: limited.trace.context_window_hard_tokens }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.stack || err.message}`);
  process.exit(1);
});
