/* eslint-disable no-console */
const Module = require('node:module');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let lanceLoadCount = 0;

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@lancedb/lancedb' || request === 'vectordb' || String(request).startsWith('@lancedb/')) {
    lanceLoadCount += 1;
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const { initWiki, createWikiDoc, searchWikiDocs } = require('../src/wikiStore');

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-vector-skip-unsynced');
  const baseWikiConfig = {
    databaseMode: 'memory',
    semanticSearchEnabled: false,
    embeddingProvider: 'disabled'
  };
  const semanticWikiConfig = {
    ...baseWikiConfig,
    semanticSearchEnabled: true,
    embeddingProvider: 'openai_compatible',
    embeddingModel: 'smoke-embedding-model',
    embeddingDimensions: 8,
    embeddingBaseUrl: 'http://127.0.0.1:1',
    embeddingTokenEnv: '',
    embeddingTimeoutMs: 1000
  };

  initWiki(dataRoot, { wiki: baseWikiConfig });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/vector-skip-unsynced.md',
    title: 'Vector Skip Unsynced',
    summary: 'vector-skip-unsynced-marker is available through BM25.',
    bodyMarkdown: '# Vector Skip Unsynced\n\nvector-skip-unsynced-marker should not require LanceDB when no vectors are synced.'
  }, { wiki: baseWikiConfig });

  const result = await searchWikiDocs(dataRoot, {
    query: 'vector-skip-unsynced-marker',
    limit: 5,
    debug: true
  }, { wiki: semanticWikiConfig });

  const hits = Array.isArray(result?.hits) ? result.hits : [];
  assert(hits.some((hit) => hit.path === 'wiki/concepts/vector-skip-unsynced.md'), 'BM25 search should still return wiki docs');
  assert(lanceLoadCount === 0, `search without synced vectors should not load LanceDB, got ${lanceLoadCount}`);
  assert(Number(result?.debug?.candidateCounts?.semantic || 0) === 0, 'semantic candidate count should remain zero');

  console.log(JSON.stringify({
    ok: true,
    hits: hits.length,
    lanceLoadCount,
    timings: result?.debug?.timings || {}
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
