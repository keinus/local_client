/* eslint-disable no-console */
const assert = require('node:assert/strict');
const wikiStore = require('../src/wikiStore');
const searches = [];
const originalSearch = wikiStore.searchWikiDocs;
// Keep retrieval deterministic while exercising the real shared merge, packing,
// tool registry, and Agentic turn/continuation paths.
wikiStore.searchWikiDocs = async (_root, input) => {
  searches.push(input);
  if (input.query === 'empty') return { hits: [], debug: {} };
  const hits = Array.from({ length: input.limit }, (_, index) => {
    const chunks = ['first', 'second', 'third'].map((part, chunkIndex) => ({
      chunk_id: `chunk-${index}-${chunkIndex}`, chunk_index: chunkIndex,
      text: `${input.query}-${index}-${part}\n${'supporting evidence '.repeat(80)}`, score: 1
    }));
    return {
      path: `wiki/${index}.md`, title: `Evidence ${index}`, layer: 'wiki', status: 'active',
      freshness_status: 'current', search_score: 1 / (index + 1), search_sources: ['bm25'],
      matched_chunks: chunks, retrieval_text: chunks.map((chunk) => chunk.text).join('\n\n')
    };
  });
  return { hits, debug: { sourceWarnings: input.query === 'partial' ? [{ channel: 'ann', code: 'ann_unavailable' }] : [] } };
};
const { prepareRag } = require('../src/ragPreparationService');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { ragRequestState } = require('../src/ragContextBudget');
const { estimateBudgetInputTokens } = require('../src/agentic/runtime/contextBudget');
const { buildToolRequest } = require('../src/agentic/openAiToolClient');

async function main() {
  let mcpCalls = 0;
  const server = { id: 'knowledge', enabled: true, autoApproveReadOnly: true, ragSearchEnabled: true };
  const createMcpClient = () => ({
    async discoverServer() {
      return { available: true, server, tools: [{ name: 'knowledge_search',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        annotations: { readOnlyHint: true, destructiveHint: false } }] };
    },
    async callTool(_serverId, _tool, args) {
      mcpCalls += 1;
      return { ok: true, content: [{ type: 'text', text: JSON.stringify({ results: [
        { id: 'external', title: 'External evidence', content: `MCP_EVIDENCE ${args.query}` }
      ] }) }] };
    },
    async close() {}
  });
  const options = {
    dataRoot: '', runtime: { model: 'test' },
    modelProfile: { limit: { context: 1000000 } },
    ragConfig: { enabledDefault: true, docTopKDefault: 25 },
    wikiConfig: { semanticSearchEnabled: false },
    agenticConfig: { mcp: { enabled: true, servers: [server] } },
    toolsets: 'rag',
    createMcpClient,
    ragEnabled: true,
    messages: [{ role: 'user', content: 'holiday-policy' }]
  };
  const chat = await prepareRag({
    dataRoot: '', queryForRetrieval: 'holiday-policy', safeDocTopK: 25,
    ragConfig: options.ragConfig, wikiConfig: options.wikiConfig, agenticConfig: options.agenticConfig,
    modelProfile: options.modelProfile, messages: options.messages
  }, { createMcpClient });
  const registry = createAgenticToolRegistry({ ...options, toolsets: 'rag' });
  const tool = await registry.execute('rag_retrieve', { query: 'holiday-policy' });
  assert.deepEqual(tool.results.map((hit) => hit.source_uri), chat.retrievedDocHits.map((hit) => hit.source_uri));
  assert.deepEqual(tool.results.map((hit) => hit.body), chat.retrievedDocHits.map((hit) => hit.retrieval_text || hit.text));
  assert.equal(tool.results.length, 25, 'configured count must not be clamped to the old 8/20 limit');
  assert.ok(tool.results[0].body.includes('holiday-policy-0-third'), 'third matched chunk must survive');
  assert.ok(tool.results[0].body.length > 2200, 'tool evidence must not use the old fixed character cap');
  assert.ok(tool.results.some((hit) => hit.body.includes('MCP_EVIDENCE')), 'MCP evidence must reach the RAG tool');
  assert.ok(mcpCalls >= 2);

  const runtime = new PrivateAgentRuntime(options);
  runtime.systemMessage = { role: 'system', content: 'Agentic instructions.' };
  runtime.messages = options.messages;
  runtime.buildRegistry(options);
  await runtime.prepareTurnRag(options);
  const messages = runtime.buildRequestMessages();
  const reference = messages.find((message) => String(message.content).includes('[REFERENCE NOTES]'));
  assert.ok(reference, 'topic-only prompt must receive evidence before a model tool call');
  assert.equal(reference.content, chat.messages.find((message) => message.role === 'system').content,
    'Agentic must use the same reference packing as Chat when the context fits');
  const searchCount = searches.length;
  runtime.buildRequestMessages();
  await runtime.prepareTurnRag({ ...options, approvalResume: { id: 'approved' } });
  await runtime.prepareTurnRag({ ...options, __unexpectedRetryContinuation: true });
  assert.equal(searches.length, searchCount, 'model steps, approvals and retries must reuse the turn retrieval');
  const limitedRuntime = { model: 'test', loadedContextModel: 'test', loadedContextWindowTokens: 16000 };
  const limitedMessages = runtime.buildRequestMessages({ runtime: limitedRuntime });
  assert.ok(JSON.stringify(limitedMessages).length < JSON.stringify(messages).length, 'loaded model context must bound the cached evidence');
  assert.ok(ragRequestState({ model: 'test', messages: limitedMessages, tools: runtime.toolSpecs },
    { limit: { context: 16000 } }, options.ragConfig).fits, 'limited evidence must fit the loaded context');
  assert.equal(searches.length, searchCount, 'context repacking must not repeat retrieval');
  const calibratedRuntime = { ...limitedRuntime, agenticInputTokenScale: 2.5 };
  const calibratedMessages = runtime.buildRequestMessages({ runtime: calibratedRuntime });
  const calibratedBody = buildToolRequest({ runtime: calibratedRuntime, messages: calibratedMessages,
    tools: runtime.toolSpecs, profile: options.modelProfile }).body;
  assert.ok(estimateBudgetInputTokens(calibratedBody, calibratedRuntime) <= 12000,
    'RAG packing must respect the Agentic calibrated input budget and output reserve');
  const restored = new PrivateAgentRuntime(options);
  restored.systemMessage = runtime.systemMessage;
  restored.messages = options.messages;
  runtime.workLedger.task = 'holiday-policy';
  restored.restoreContinuationState(JSON.parse(JSON.stringify(runtime.continuationStateSnapshot())));
  assert.ok(JSON.stringify(restored.buildRequestMessages()).includes('MCP_EVIDENCE'), 'restored sessions must retain RAG evidence');

  const next = { ...options, messages: [{ role: 'user', content: 'expense-policy' }] };
  runtime.messages = next.messages;
  await runtime.prepareTurnRag(next);
  const nextMessages = JSON.stringify(runtime.buildRequestMessages());
  assert.ok(nextMessages.includes('expense-policy-0-third'));
  assert.ok(!nextMessages.includes('holiday-policy-0-third'), 'a new turn must replace old reference notes');
  await runtime.prepareTurnRag({ ...next, ragEnabled: false });
  assert.ok(!JSON.stringify(runtime.buildRequestMessages()).includes('[REFERENCE NOTES]'), 'RAG off must clear initial evidence');

  const limited = await registry.execute('rag_retrieve', { query: 'holiday-policy', topK: 3 });
  assert.equal(limited.results.length, 3);
  const partial = await registry.execute('rag_retrieve', { query: 'partial', topK: 3 });
  assert.equal(partial.partial, true);
  assert.equal(partial.warnings[0].channel, 'ann');
  const noMcp = { ...options, agenticConfig: { mcp: { enabled: false } } };
  await runtime.prepareTurnRag({ ...noMcp, messages: [{ role: 'user', content: 'empty' }] });
  assert.ok(!JSON.stringify(runtime.buildRequestMessages()).includes('[REFERENCE NOTES]'), 'empty search must not reuse stale evidence');
  const controller = new AbortController();
  controller.abort('smoke-cancel');
  await assert.rejects(runtime.prepareTurnRag({ ...options, signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(registry.execute('rag_retrieve', { query: 'holiday-policy' }, { signal: controller.signal }), { name: 'AbortError' });
  assert.ok(searches.every((input) => input.includeRaw === false), 'all paths must keep approved-Wiki filtering');
  const disabled = { ...options, agenticConfig: { ...options.agenticConfig, rag: { enabled: false } }, longForm: true };
  const ragTools = require('../src/agentic/toolsets').TOOLSETS.rag.tools;
  const beforeOff = { searches: searches.length, mcpCalls };
  for (const adaptiveTools of [true, false]) {
    const offRegistry = createAgenticToolRegistry({ ...disabled, toolsets: 'private_agent', adaptiveTools,
      query: 'Wiki 지식 검색', initialToolsets: ['rag'] });
    for (const selection of ['private_agent', 'rag', 'all']) {
      assert.ok(offRegistry.names({ toolsets: selection }).every((name) => !ragTools.includes(name)), 'disabled tools must not be listed');
      assert.ok(offRegistry.toolSpecs({ toolsets: selection }).every((tool) => !ragTools.includes(tool.function.name)), 'disabled schemas must not be exposed');
    }
    for (const name of ragTools) {
      assert.equal(offRegistry.getEntry(name), null, `${name} must not be registered`);
      await assert.rejects(offRegistry.execute(name, { query: 'holiday-policy' }), /agentic_rag_disabled/);
    }
    assert.ok(offRegistry.names().includes('read_file') && offRegistry.names().includes('terminal'), 'workspace tools must remain available');
    if (adaptiveTools) await assert.rejects(offRegistry.execute('toolset_select', { toolsets: ['rag'] }), /agentic_rag_disabled/);
  }
  const offRuntime = new PrivateAgentRuntime(disabled);
  offRuntime.systemMessage = runtime.systemMessage;
  offRuntime.messages = disabled.messages;
  offRuntime.buildRegistry(disabled);
  const cached = restored.ragContext;
  for (const continuation of [{}, { approvalResume: { id: 'approved' } }, { __unexpectedRetryContinuation: true }]) {
    offRuntime.ragContext = cached;
    await offRuntime.prepareTurnRag({ ...disabled, ...continuation });
    assert.equal(offRuntime.ragContext, null, 'disabled RAG must clear cached evidence, including approvals/retries');
    assert.ok(!JSON.stringify(offRuntime.buildRequestMessages()).includes('[REFERENCE NOTES]'));
  }
  offRuntime.restoreContinuationState(JSON.parse(JSON.stringify(restored.continuationStateSnapshot())));
  offRuntime.buildRegistry(disabled);
  assert.equal(offRuntime.ragContext, null, 'disabled policy must reject restored evidence');
  assert.ok(offRuntime.systemMessage.content.includes('Agentic RAG is disabled'));
  assert.ok(!offRuntime.systemMessage.content.includes('rag_check_evidence'), 'disabled prompt must not direct RAG tool use');
  // Even stale in-memory evidence cannot reach the provider request.
  offRuntime.ragContext = cached;
  assert.ok(!JSON.stringify(offRuntime.buildRequestMessages()).includes('[REFERENCE NOTES]'));
  let modelCalls = 0;
  const fetchImpl = async (_url, request) => {
    modelCalls += 1;
    const body = JSON.parse(request.body);
    assert.ok((body.tools || []).every((tool) => !ragTools.includes(tool.function.name)));
    assert.ok(!JSON.stringify(body.messages).includes('[REFERENCE NOTES]'));
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Plain answer.' }, finish_reason: 'stop' }] }),
      { headers: { 'content-type': 'application/json' } });
  };
  const legacy = await require('../src/agentic/agenticLoop').runAgenticLoop({ ...disabled,
    runtime: { baseUrl: 'http://mock.invalid/v1/chat/completions', model: 'test' }, maxSteps: 1, fetchImpl });
  assert.equal(legacy.finalText, 'Plain answer.');
  assert.ok(!legacy.events.some((event) => event.type.startsWith('rag_search')));
  // Exercise a real child registry with the delegated config and inherited allowlist.
  const originalRun = PrivateAgentRuntime.prototype.runConversation;
  let children = 0;
  try {
    PrivateAgentRuntime.prototype.runConversation = async function () {
      children += 1;
      assert.equal(this.options.agenticConfig.rag.enabled, false);
      this.buildRegistry(this.options);
      await this.prepareTurnRag({ ...this.options, ragEnabled: true });
      assert.ok(this.registry.names().every((name) => !ragTools.includes(name)));
      await assert.rejects(this.registry.execute('rag_retrieve', { query: 'holiday-policy' }), /agentic_rag_disabled/);
      return { finalText: 'child passed', finishReason: 'stop' };
    };
    const parent = createAgenticToolRegistry({ ...disabled, toolsets: 'private_agent', runtime: { baseUrl: 'http://mock.invalid', model: 'test' } });
    await parent.execute('delegate_task', { task: 'Check supplied text', toolsets: ['rag', 'conversation'] });
    assert.equal(children, 1);
  } finally { PrivateAgentRuntime.prototype.runConversation = originalRun; }
  assert.deepEqual({ searches: searches.length, mcpCalls }, beforeOff, 'disabled paths must make zero Wiki or MCP RAG searches');
  assert.equal(modelCalls, 1);
  offRuntime.options = options;
  offRuntime.buildRegistry(options);
  await offRuntime.prepareTurnRag(options);
  assert.ok(offRuntime.registry.names().includes('rag_retrieve'), 're-enabling must restore tools');
  assert.ok(!offRuntime.systemMessage.content.includes('Agentic RAG is disabled'));
  assert.ok(searches.length > beforeOff.searches, 're-enabling must restore initial retrieval');
  const beforeToggle = offRuntime.beginTurn({ longLived: true });
  offRuntime.options = disabled;
  offRuntime.buildRegistry(disabled);
  assert.ok(offRuntime.systemMessage.content.includes('Agentic RAG is disabled'));
  offRuntime.cleanupTurnAfterError(Object.assign(new Error('renderer_canceled'), { name: 'AbortError' }), beforeToggle);
  assert.equal(offRuntime.ragPolicyEnabled, true, 'cancel rollback must restore the policy corresponding to the saved prompt');
  offRuntime.buildRegistry(disabled);
  assert.ok(offRuntime.systemMessage.content.includes('Agentic RAG is disabled'), 'next turn must reapply disabled policy after cancellation');
  console.log(JSON.stringify({ ok: true, documents: tool.results.length, mcpCalls, searches: searches.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.stack || err.message}`);
  process.exitCode = 1;
}).finally(() => { wikiStore.searchWikiDocs = originalSearch; });
