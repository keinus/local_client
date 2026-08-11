/* eslint-disable no-console */
const {
  initWiki,
  createWikiDoc,
  addRawSource,
  retryVectorSyncQueue
} = require('../src/wikiStore');
const { runRagWorkerOnce } = require('../src/ragWorkerRunner');
const { closeWikiVectorDbs } = require('../src/wikiVectorStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { assert, tempDataRoot, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

function runWorker(workerData): Promise<any> {
  return runRagWorkerOnce({ workerData });
}

async function main() {
  const embedding: any = await startSmokeEmbeddingServer({ dimensions: 8 });
  const fileDataRoot = tempDataRoot('local-rag-wiki-rag-worker-file-default');
  const fileStoreConfig = {
    wiki: {
      databaseMode: 'file',
      semanticSearchEnabled: false,
      embeddingProvider: 'disabled',
      vectorSyncMode: 'manual'
    }
  };
  initWiki(fileDataRoot, fileStoreConfig);
  createWikiDoc(fileDataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/file-default-rag-worker.md',
    title: 'File Default RAG Worker',
    summary: 'The worker should default to file-backed SQLite.',
    bodyMarkdown: '# File Default RAG Worker\n\nfile-default-marker proves default worker storage mode.',
    tags: ['wiki', 'rag', 'file']
  }, fileStoreConfig);
  const fileDefaultResult = await runWorker({
    dataRoot: fileDataRoot,
    queryForRetrieval: 'file-default-marker',
    safeDocTopK: 21,
    messages: [{ role: 'user', content: 'Which SQLite mode is the worker using?' }],
    budgets: {
      contextMaxCharsTotal: 4000,
      contextDocsMaxChars: 3000
    },
    ragConfig: {}
  });
  assert(
    fileDefaultResult.docHits.some((hit) => String(hit.source_uri || '').includes('wiki/concepts/file-default-rag-worker.md')),
    'worker should retrieve file-backed wiki docs when wikiConfig is omitted'
  );
  assert(
    fileDefaultResult.ragTrace?.timings?.sqlite_db_mode === 'file',
    `worker should default to file sqlite mode, got ${fileDefaultResult.ragTrace?.timings?.sqlite_db_mode}`
  );
  assert(fileDefaultResult.ragTrace?.timings?.sqlite_db_memory === false, 'worker default sqlite memory flag should be false');

  const dataRoot = tempDataRoot('local-rag-wiki-rag-worker');
  const wikiConfig = {
    ...embedding.config.wiki,
    databaseMode: 'memory',
    semanticScoreThreshold: 0,
    vectorSyncMode: 'manual'
  };
  const storeConfig = { wiki: wikiConfig };
  initWiki(dataRoot, storeConfig);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/wiki-rag-worker.md',
    title: 'Wiki RAG Worker',
    summary: 'Short retrieval summary.',
    bodyMarkdown: '# Wiki RAG Worker\n\nWorkspace retrieval reads approved Wiki pages.\n\nFull body evidence marker: approved wiki page contents reach the LLM.',
    tags: ['wiki', 'rag']
  }, storeConfig);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/abuse-elevation-control-mechanism.md',
    title: 'Abuse Elevation Control Mechanism',
    summary: 'MITRE ATT&CK technique T1548.',
    bodyMarkdown: [
      '# Abuse Elevation Control Mechanism',
      '',
      '- STIX ID: `attack-pattern--67720091-eee3-4d2d-ae16-8264567f6f5b`',
      '- Technique ID: `T1548`'
    ].join('\n'),
    tags: ['mitre', 'attack-pattern']
  }, storeConfig);
  addRawSource(dataRoot, {
    title: 'Raw RAG Worker Source',
    path: 'raw/wiki-rag-worker-source.md',
    summary: 'Raw sources should not be default RAG hits.',
    bodyMarkdown: '# Raw RAG Worker Source\n\nThis raw source mentions approved Wiki pages, but it should not enter default chat context.',
    tags: ['wiki', 'rag', 'raw']
  }, storeConfig);
  const initialVectorSync = await retryVectorSyncQueue(dataRoot, { limit: 100 }, storeConfig);
  assert(initialVectorSync.ok, `initial vector sync failed: ${JSON.stringify(initialVectorSync.errors || [])}`);

  const result = await runWorker({
    dataRoot,
    queryForRetrieval: 'Wiki RAG Worker',
    safeDocTopK: 5,
    messages: [{ role: 'user', content: 'What does workspace retrieval read?' }],
    budgets: {
      contextMaxCharsTotal: 4000,
      contextDocsMaxChars: 3000
    },
    ragConfig: {},
    wikiConfig
  });

  assert(Array.isArray(result.docHits) && result.docHits.length > 0, 'worker should return wiki doc hits');
  assert(
    result.docHits.some((hit) => String(hit.source_uri || '').includes('wiki/concepts/wiki-rag-worker.md')),
    'worker should use wiki docs as retrieval hits'
  );
  assert(
    result.docHits.every((hit) => !String(hit.source_uri || '').includes('raw/wiki-rag-worker-source.md')),
    'worker should not use raw sources as default retrieval hits'
  );
  assert(
    JSON.stringify(result.messages || []).includes('Full body evidence marker: approved wiki page contents reach the LLM.'),
    'worker should inject full wiki body content into messages'
  );
  assert(
    JSON.stringify(result.messages || []).includes('Document body:\\nSummary:'),
    'worker should inject document-level context sections'
  );
  assert(
    JSON.stringify(result.messages || []).includes('Body:\\n# Wiki RAG Worker'),
    'worker should preserve wiki markdown body in injected document context'
  );
  assert(result.ragTrace?.timings && typeof result.ragTrace.timings === 'object', 'worker should include RAG timing trace');
  assert(result.ragTrace.timings.sqlite_db_mode === 'file', `worker should coerce legacy memory sqlite db to file, got ${result.ragTrace.timings.sqlite_db_mode}`);
  assert(result.ragTrace.timings.sqlite_db_memory === false, 'worker sqlite memory flag should be false');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'pre_search_ms'), 'worker timing should include pre_search_ms');
  assert(Number(result.ragTrace.timings.search_ms || 0) >= 0, 'worker timing should include search_ms');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'post_search_ms'), 'worker timing should include post_search_ms');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_bm25_ms'), 'worker timing should include BM25 search timing');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_semantic_ms'), 'worker timing should include semantic search timing');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_ranking_ms'), 'ranking timing missing');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_hydrate_ms'), 'hydrate timing missing');
  assert(!Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_rerank_ms'), 'rerank timing remains');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'adaptive_budget_ms'), 'worker timing should include adaptive budget timing');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'trace_finalize_ms'), 'worker timing should include trace finalize timing');
  assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'inject_ms'), 'worker timing should include inject timing');
  assert(Number(result.ragTrace.timings.pre_search_ms) >= 0, 'worker pre-search timing should be numeric');
  assert(Number(result.ragTrace.timings.post_search_ms) >= 0, 'worker post-search timing should be numeric');
  assert(Number(result.ragTrace.timings.search_bm25_ms) >= 0, 'worker BM25 search timing should be numeric');
  assert(Number(result.ragTrace.timings.search_semantic_ms) >= 0, 'worker semantic search timing should be numeric');
  assert(Number(result.ragTrace.timings.search_ranking_ms) >= 0, 'ranking timing should be numeric');
  assert(Number(result.ragTrace.timings.search_hydrate_ms) >= 0, 'hydrate timing should be numeric');
  assert(result.docHits.every((hit) => !Object.prototype.hasOwnProperty.call(hit, 'rerank_score')), 'rerank score remains on worker hits');
  assert(Number(result.ragTrace.timings.adaptive_budget_ms) >= 0, 'worker adaptive budget timing should be numeric');
  assert(Number(result.ragTrace.timings.trace_finalize_ms) >= 0, 'worker trace finalize timing should be numeric');
  assert(Number(result.ragTrace.timings.inject_ms) >= 0, 'worker inject timing should be numeric');

  const stixResult = await runWorker({
    dataRoot,
    queryForRetrieval: 'attack-pattern--67720091-eee3-4d2d-ae16-8264567f6f5b',
    safeDocTopK: 5,
    messages: [{ role: 'user', content: 'What is this STIX ID?' }],
    budgets: {
      contextMaxCharsTotal: 4000,
      contextDocsMaxChars: 3000
    },
    ragConfig: {},
    wikiConfig
  });
  assert(
    stixResult.docHits.some((hit) => String(hit.source_uri || '').includes('wiki/concepts/abuse-elevation-control-mechanism.md')),
    'worker should retrieve STIX ID keyword matches'
  );

  for (let index = 1; index <= 3; index += 1) {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/concepts/adaptive-context-${index}.md`,
      title: `Adaptive Context ${index}`,
      summary: `adaptive-window-marker document ${index}.`,
      bodyMarkdown: [
        `# Adaptive Context ${index}`,
        '',
        ...Array.from({ length: 55 }, (_, block) => [
          `## Block ${block}`,
          `adaptive-window-marker appears in document ${index} block ${block}.`,
          'This body is intentionally long enough to exceed the legacy 3000 character document budget.',
          `The preserved value is ${index * 1000 + block}.`
        ].join('\n'))
      ].join('\n\n'),
      tags: ['adaptive-window-marker']
    }, storeConfig);
  }
  const adaptiveVectorSync = await retryVectorSyncQueue(dataRoot, { limit: 100 }, storeConfig);
  assert(adaptiveVectorSync.ok, `adaptive vector sync failed: ${JSON.stringify(adaptiveVectorSync.errors || [])}`);

  const adaptiveResult = await runWorker({
    dataRoot,
    queryForRetrieval: 'adaptive-window-marker',
    safeDocTopK: 3,
    messages: [{ role: 'user', content: 'List the adaptive-window-marker documents.' }],
    budgets: {
      contextMaxCharsTotal: 4000,
      contextDocsMaxChars: 3000
    },
    ragConfig: {
      finalContextChunkCount: 3,
      contextCompactionEnabled: true,
      reversePacking: false
    },
    wikiConfig,
    modelProfile: {
      limit: {
        context: 128000,
        output: 8192
      }
    },
    maxOutputTokens: 8192
  });
  assert(adaptiveResult.ragTrace?.adaptive_context_window === true, 'worker should use model context window budgeting');
  assert(
    !Object.prototype.hasOwnProperty.call(adaptiveResult.ragTrace?.search_candidate_counts || {}, 'rerank'),
    'rerank candidate count remains'
  );
  assert(
    Number(adaptiveResult.ragTrace?.search_candidate_counts?.semanticFirst || 0) > 0,
    `semantic-first candidates missing: ${JSON.stringify(adaptiveResult.ragTrace?.search_candidate_counts || {})}`
  );
  assert(adaptiveResult.ragTrace?.context_window_fit === true, 'adaptive context should fit the model window');
  assert(
    adaptiveResult.ragTrace?.included_count === 3,
    `adaptive budget should include all docs, got ${adaptiveResult.ragTrace?.included_count}: ${JSON.stringify(adaptiveResult.ragTrace || {})}`
  );
  assert(adaptiveResult.ragTrace?.compaction_attempted === false, 'adaptive budget should avoid compaction when the model window can hold the context');
  assert(Number(adaptiveResult.ragTrace?.context_docs_budget || 0) > 3000, 'adaptive docs budget should exceed the legacy configured char budget');

  const topKContextResult = await runWorker({
    dataRoot,
    queryForRetrieval: 'adaptive-window-marker',
    safeDocTopK: 3,
    messages: [{ role: 'user', content: 'List the adaptive-window-marker documents.' }],
    budgets: {
      contextMaxCharsTotal: 4000,
      contextDocsMaxChars: 3000
    },
    ragConfig: {
      finalContextChunkCount: 1,
      contextCompactionEnabled: true,
      reversePacking: false
    },
    wikiConfig,
    modelProfile: {
      limit: {
        context: 128000,
        output: 8192
      }
    },
    maxOutputTokens: 8192
  });
  assert(
    topKContextResult.ragTrace?.included_count === 3,
    `top-k should control final context count, got ${topKContextResult.ragTrace?.included_count}`
  );

  console.log(JSON.stringify({ ok: true, docHits: result.docHits.length, timings: result.ragTrace.timings }));
  await closeWikiVectorDbs(fileDataRoot);
  await closeWikiVectorDbs(dataRoot);
  closeAllAppDbs();
  await embedding.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
