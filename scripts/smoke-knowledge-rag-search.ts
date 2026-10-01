const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { buildRagResult } = require('../src/workers/ragWorker');
const { prepareRag } = require('../src/ragPreparationService');
const { resolveRagDocTopK } = require('../src/ragOptions');
const { registerKnowledgeRagIpc } = require('../src/ipc/registerKnowledgeRagIpc');
const { loadRendererModule } = require('./renderer-module-runtime');

function deferred() {
  let resolve, reject;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function checkRetrievalParity() {
  const requests = [];
  const rows = Array.from({ length: 30 }, (_, i) => ({
    path: `wiki/${i}.md`, title: `Wiki ${i}`, summary: `Summary ${i}`,
    retrieval_text: `Evidence ${i}`, search_score: 1 / (i + 1)
  }));
  const external = Array.from({ length: 8 }, (_, i) => ({
    source_uri: `mcp:test/${i}`, title: `MCP ${i}`, text: `External ${i}`, source_type: 'mcp'
  }));
  const payload = {
    dataRoot: 'unused-fixture', queryForRetrieval: 'evidence', safeDocTopK: 20,
    ragConfig: { mcpSearchMaxHits: 8 }, wikiConfig: { annEnabled: true },
    externalDocHits: external, mcpSearchTrace: { error_count: 0 },
    messages: [{ role: 'user', content: 'evidence' }]
  };
  const searchWikiDocs = async (_root, input, config) => {
    requests.push({ input, config });
    return { hits: rows.slice(0, input.limit), debug: { candidateLimit: 100, sourceWarnings: [] } };
  };
  const chat = await prepareRag(payload, { searchWikiDocs });
  const search = await prepareRag({ ...payload, retrievalOnly: true }, { searchWikiDocs });
  assert.deepEqual(search.retrievedDocHits, chat.retrievedDocHits, 'chat and search must have identical hits and order before context packing');
  assert.equal(search.docHits.length, 20);
  assert.equal(search.docHits.filter((hit) => hit.source_type === 'mcp').length, 6, 'same MCP quota');
  assert.equal(search.messages, undefined, 'search must stop before context injection');
  for (const { input, config } of requests) {
    assert.equal(input.limit, 20);
    assert.equal(input.includeRaw, false);
    assert.equal(input.includeSystem, false);
    assert.equal(input.tagsAny, undefined);
    assert.equal(config.wiki.annEnabled, true);
  }
  const partial = await buildRagResult({ ...payload, retrievalOnly: true }, {
    searchWikiDocs: async () => ({ hits: rows.slice(0, 1), debug: { sourceWarnings: [{ code: 'ann_unavailable' }] } })
  });
  assert.equal(partial.ragTrace.retrieval_partial, true);
  const canceled = new AbortController();
  canceled.abort();
  await assert.rejects(prepareRag({ ...payload, retrievalOnly: true }, { signal: canceled.signal, searchWikiDocs }), { name: 'AbortError' });
  assert.equal(resolveRagDocTopK(undefined, { docTopKDefault: 37 }), 37);
  assert.equal(resolveRagDocTopK(1000), 100);
  assert.equal(resolveRagDocTopK(7.8), 7);
}

async function checkIpc() {
  const handlers = new Map();
  const calls = [];
  const config = { rag: { docTopKDefault: 25 }, wiki: { annEnabled: true }, agentic: { mcp: { enabled: true } } };
  const clientFactory = () => {};
  registerKnowledgeRagIpc({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, dataRoot: 'fixture',
    getAppliedConfig: () => config, ensureWikiInitialized: () => {}, createMcpClient: clientFactory,
    search: (payload, options) => {
      const pending = deferred();
      calls.push({ payload, options, pending });
      return pending.promise;
    }
  });
  const sender = Object.assign(new EventEmitter(), { id: 1 });
  const other = Object.assign(new EventEmitter(), { id: 2 });
  const run = handlers.get('knowledge:rag-search');
  const cancel = handlers.get('knowledge:cancel-rag-search');
  await assert.rejects(run({ sender }, { requestId: 'empty', query: ' ' }), /query_required/);
  const first = run({ sender }, { requestId: 'one', query: 'x', includeRaw: true, tagsAny: ['ignored'] });
  assert.equal(calls[0].payload.safeDocTopK, 25);
  assert.equal(calls[0].payload.includeRaw, undefined);
  assert.equal(calls[0].payload.tagsAny, undefined);
  assert.equal(calls[0].payload.ragConfig, config.rag);
  assert.equal(calls[0].payload.agenticConfig, config.agentic);
  assert.equal(calls[0].options.createMcpClient, clientFactory);
  assert.equal(cancel({ sender: other }, { requestId: 'one' }).canceled, false);
  const second = run({ sender }, { requestId: 'two', query: 'y', docTopK: 12 });
  assert.equal(calls[0].options.signal.aborted, true, 'replacement cancels old request');
  calls[0].pending.resolve({ retrievedDocHits: [{ title: 'late' }] });
  assert.equal((await first).canceled, true);
  assert.equal(cancel({ sender }, { requestId: 'one' }).canceled, false, 'stale cancel cannot stop replacement');
  calls[1].pending.resolve({ retrievedDocHits: [{ title: 'new' }], ragTrace: {} });
  assert.equal((await second).limit, 12);
  assert.equal(sender.listenerCount('destroyed'), 0);
  const third = run({ sender }, { requestId: 'three', query: 'z' });
  sender.emit('destroyed');
  assert.equal(calls[2].options.signal.aborted, true);
  calls[2].pending.reject(new Error('aborted'));
  assert.equal((await third).canceled, true);
}

async function checkRenderer() {
  const { createKnowledgeRagSearch } = loadRendererModule(path.resolve(__dirname, '../..'), 'renderer/features/knowledge/rag-search.ts');
  const state: any = { docTopK: 25, wikiDocSearch: 'existing', wikiDocSearchDraft: 'draft', wikiSortMode: 'title', wikiCategoryFilter: 'concept' };
  const calls = [], canceled = [];
  const feature = createKnowledgeRagSearch({ state, getAppApi: () => ({
    knowledgeRagSearch: (input) => { const pending = deferred(); calls.push({ input, pending }); return pending.promise; },
    cancelKnowledgeRagSearch: ({ requestId }) => { canceled.push(requestId); return Promise.resolve({ canceled: true }); }
  }) });
  assert.equal(feature.active(), false);
  feature.setMode('rag');
  feature.model().draft = 'first';
  const first = feature.search();
  feature.model().draft = 'second';
  const second = feature.search();
  assert.equal(calls[1].input.docTopK, 25);
  assert.equal(canceled[0], calls[0].input.requestId);
  const hits = Array.from({ length: 25 }, (_, i) => ({ title: `Result ${i}`, source_uri: `wiki:${i}.md`, text: '<script>unsafe</script>' }));
  calls[1].pending.resolve({ hits, limit: 25, trace: { retrieval_partial: true } });
  await second;
  calls[0].pending.resolve({ hits: [], limit: 1 });
  await first;
  assert.equal(feature.model().hits.length, 25, 'late result must not replace current hits');
  assert.equal((feature.render().match(/data-knowledge-rag-result=/g) || []).length, 10);
  assert.ok(feature.render().includes('&lt;script&gt;'));
  assert.ok(feature.render().includes('일부 검색을 완료하지 못했습니다'));
  feature.setPage(2);
  assert.equal((feature.render().match(/data-knowledge-rag-result=/g) || []).length, 5);
  assert.equal(calls.length, 2, 'pagination must not search again');
  feature.setMode('normal');
  assert.equal(state.wikiDocSearch, 'existing');
  assert.equal(state.wikiDocSearchDraft, 'draft');
  assert.equal(state.wikiSortMode, 'title');
  assert.equal(state.wikiCategoryFilter, 'concept');
  feature.setMode('rag');
  assert.equal(feature.model().page, 2, 'RAG page survives mode switching');
  feature.model().draft = 'failure';
  const failure = feature.search();
  calls[2].pending.reject(new Error('service unavailable'));
  await failure;
  assert.ok(feature.render().includes('service unavailable'));
  assert.equal(feature.model().loading, false);
  state.knowledgeNavKey = 'collection';
  state.knowledgeActiveCollectionPath = 'wiki/saved';
  state.knowledgeCatalogReturnState = { query: 'existing' };
  feature.model().draft = 'cancel while running';
  const pendingSearch = feature.search();
  const requestId = calls[3].input.requestId;
  feature.clear();
  assert.ok(canceled.includes(requestId), 'exit must cancel the in-flight request');
  assert.equal(state.knowledgeSurface, 'catalog');
  assert.equal(feature.active(), false);
  assert.equal(state.wikiDocSearch, '');
  assert.equal(state.wikiDocSearchDraft, '');
  assert.equal(state.knowledgeCatalogReturnState, null, 'exiting must discard the old search return state');
  assert.equal(state.knowledgeActiveCollectionPath, 'wiki/saved', 'exiting must preserve the selected collection');
  calls[3].pending.resolve({ hits: [{ title: 'late canceled result' }], limit: 25 });
  await pendingSearch;
  assert.equal(feature.model().hits.length, 0, 'late canceled results must not reappear after exit');
  assert.equal(feature.model().query, '');
}

async function main() {
  await checkRetrievalParity();
  await checkIpc();
  await checkRenderer();
  console.log('SMOKE OK: knowledge RAG parity, limits, IPC cancellation, stale results, pagination and normal-search preservation');
}
main().catch((err) => { console.error(`SMOKE FAIL: ${err.stack || err}`); process.exitCode = 1; });
