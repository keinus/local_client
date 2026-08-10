/* eslint-disable no-console */
const fs = require('node:fs');
const { defaultConfig } = require('../src/config');
const { initWiki, createWikiDoc, searchWikiDocs } = require('../src/wikiStore');
const { getAppDb, closeAllAppDbs } = require('../src/sqliteDb');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function fixtureConfig() {
  const config = defaultConfig();
  config.wiki.semanticSearchEnabled = false;
  return config;
}

function seedFixture(label) {
  const dataRoot = tempDataRoot(`local-rag-fusion-${label}`);
  const config = fixtureConfig();
  initWiki(dataRoot, config);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    path: `wiki/${label}/fusion-seed.md`,
    title: '결합검색-비콘 해결',
    bodyMarkdown: `# 결합검색-비콘 해결\n\n결합검색-비콘의 직접 해결 절차다. [[wiki/${label}/graph-neighbor.md|그래프 이웃]]`
  }, config);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    path: `wiki/${label}/lexical-only.md`,
    title: '결합검색-비콘 참고',
    bodyMarkdown: '# 결합검색-비콘 참고\n\n같은 핵심 단어가 있지만 직접 해결 절차는 아니다.'
  }, config);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    path: `wiki/${label}/graph-neighbor.md`,
    title: '그래프 이웃',
    bodyMarkdown: '# 그래프 이웃\n\n검색어 없이 링크를 통해서만 발견되는 문서다.'
  }, config);
  return { dataRoot, config };
}

function warningFor(result, channel) {
  return (result.debug?.sourceWarnings || []).some((warning) => warning.channel === channel);
}

async function main() {
  const roots = [];
  try {
    const normal = seedFixture('normal');
    roots.push(normal.dataRoot);
    const result = await searchWikiDocs(normal.dataRoot, {
      query: '결합검색-비콘',
      limit: 5,
      semantic: false,
      debug: true
    }, normal.config);
    assert(result.hits.every((row) => row.rerank_score == null), 'search still emitted rerank_score');
    assert(result.hits.every((row) => Number.isFinite(Number(row.search_score))), 'semantic-first search score missing');
    assert(result.debug.candidateCounts.rerank == null, 'rerank candidate count remains');
    assert(Number.isFinite(Number(result.debug.timings.ranking_ms)), 'semantic-first ranking timing missing');
    assert(Number.isFinite(Number(result.debug.timings.hydrate_ms)), 'hydrate timing missing');
    assert(result.debug.timings.rerank_ms == null, 'rerank timing remains');
    assert(result.debug.timings.merge_ms == null, 'misleading merge timing remains');
    assert(result.debug.semanticFirstCandidates.length <= 100, 'candidate cap changed');
    assert(result.hits.some((row) => row.search_sources?.includes('graph')), 'graph-linked candidate missing');

    const semanticUnavailable = await searchWikiDocs(normal.dataRoot, {
      query: '결합검색-비콘',
      limit: 5,
      debug: true
    }, normal.config);
    assert(semanticUnavailable.hits.length > 0, 'lexical fallback returned no hits');
    assert(warningFor(semanticUnavailable, 'semantic'), 'semantic_unavailable diagnostic missing');

    const bm25Failure = seedFixture('bm25-failure');
    roots.push(bm25Failure.dataRoot);
    getAppDb(bm25Failure.dataRoot, bm25Failure.config).exec('DROP TABLE wiki_docs_fts');
    const trigramFallback = await searchWikiDocs(bm25Failure.dataRoot, {
      query: '결합검색-비콘', limit: 5, semantic: false, graph: false, debug: true
    }, bm25Failure.config);
    assert(trigramFallback.hits.some((row) => row.search_sources?.includes('trigram')), 'trigram fallback returned no hits');
    assert(warningFor(trigramFallback, 'bm25'), 'BM25 failure diagnostic missing');

    const trigramFailure = seedFixture('trigram-failure');
    roots.push(trigramFailure.dataRoot);
    getAppDb(trigramFailure.dataRoot, trigramFailure.config).exec('DROP TABLE wiki_docs_trigram_fts');
    const bm25Fallback = await searchWikiDocs(trigramFailure.dataRoot, {
      query: '결합검색-비콘', limit: 5, semantic: false, graph: false, debug: true
    }, trigramFailure.config);
    assert(bm25Fallback.hits.some((row) => row.search_sources?.includes('bm25')), 'BM25 fallback returned no hits');
    assert(warningFor(bm25Fallback, 'trigram'), 'trigram failure diagnostic missing');

    const graphFailure = seedFixture('graph-failure');
    roots.push(graphFailure.dataRoot);
    getAppDb(graphFailure.dataRoot, graphFailure.config).exec('DROP TABLE wiki_links');
    const graphFallback = await searchWikiDocs(graphFailure.dataRoot, {
      query: '결합검색-비콘', limit: 5, semantic: false, debug: true
    }, graphFailure.config);
    assert(graphFallback.hits.some((row) => row.search_sources?.includes('bm25')), 'graph failure discarded lexical hits');
    assert(warningFor(graphFallback, 'graph'), 'graph failure diagnostic missing');

    console.log(JSON.stringify({
      ok: true,
      hits: result.hits.length,
      semanticFirstCandidates: result.debug.semanticFirstCandidates.length
    }));
  } finally {
    closeAllAppDbs();
    for (const dataRoot of roots) fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
