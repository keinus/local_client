/* eslint-disable no-console */
const fs = require('node:fs');
const { defaultConfig } = require('../src/config');
const { initWiki, createWikiDoc, searchWikiDocs, rebuildWikiSearchIndex } = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const {
  openWikiSearchDb,
  readActiveWikiSearchManifest,
  closeWikiSearchDbs
} = require('../src/wikiSearchStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function fixtureConfig() {
  const config = defaultConfig();
  config.wiki.semanticSearchEnabled = false;
  config.wiki.annEnabled = false;
  config.wiki.embeddingProvider = 'disabled';
  config.wiki.searchSyncMode = 'manual';
  return config;
}

async function seedFixture(label) {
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
  const projection = await rebuildWikiSearchIndex(dataRoot, { reason: `smoke_fusion_${label}` }, config);
  assert(projection.ok, `LanceDB projection failed for ${label}: ${JSON.stringify(projection.warnings || [])}`);
  return { dataRoot, config };
}

function warningFor(result, channel) {
  return (result.debug?.sourceWarnings || []).some((warning) => warning.channel === channel);
}

async function dropChunkIndex(fixture, column) {
  const manifest = await readActiveWikiSearchManifest(fixture.dataRoot, fixture.config, { fresh: true });
  const db = await openWikiSearchDb(fixture.dataRoot, { create: false });
  const table = await db.openTable(manifest.chunks_table);
  const index = (await table.listIndices()).find((row) => Array.isArray(row.columns) && row.columns.includes(column));
  assert(index?.name, `${column} LanceDB index missing before failure injection`);
  await table.dropIndex(index.name);
  await table.dropColumns([column]);
  await closeWikiSearchDbs(fixture.dataRoot);
}

async function dropGraphTable(fixture) {
  const manifest = await readActiveWikiSearchManifest(fixture.dataRoot, fixture.config, { fresh: true });
  await closeWikiSearchDbs(fixture.dataRoot);
  const db = await openWikiSearchDb(fixture.dataRoot, { create: false });
  await db.dropTable(manifest.edges_table);
  await closeWikiSearchDbs(fixture.dataRoot);
}

async function main() {
  const roots = [];
  try {
    const normal = await seedFixture('normal');
    roots.push(normal.dataRoot);
    const result = await searchWikiDocs(normal.dataRoot, {
      query: '결합검색-비콘',
      limit: 5,
      semantic: false,
      graph: true,
      debug: true
    }, normal.config);
    assert(result.hits.every((row) => row.rerank_score == null), 'search still emitted rerank_score');
    assert(result.hits.every((row) => row.search_score_kind === 'retrieval_order'), 'ordered search score missing');
    assert(result.debug.backend === 'lance_hybrid', `unexpected backend ${result.debug.backend}`);
    assert(Number(result.debug.generation || 0) > 0, 'active LanceDB generation missing');
    assert(result.debug.candidateCounts.rerank == null, 'rerank candidate count remains');
    for (const key of ['ann', 'bm25', 'ngram', 'exact', 'graph', 'merged', 'headValidated', 'returned']) {
      assert(Number.isFinite(Number(result.debug.candidateCounts[key])), `candidate count missing: ${key}`);
    }
    for (const key of ['ann_ms', 'bm25_ms', 'ngram_ms', 'seed_rrf_ms', 'graph_ms', 'final_rrf_ms', 'head_validate_ms', 'fetch_ms']) {
      assert(Number.isFinite(Number(result.debug.timings[key])), `LanceDB timing missing: ${key}`);
    }
    assert(Number(result.debug.timings.hydrate_ms) === 0, 'SQLite hydrate compatibility timing must remain zero');
    assert(result.debug.timings.rerank_ms == null, 'rerank timing remains');
    assert(result.debug.timings.merge_ms == null, 'misleading merge timing remains');
    assert(result.debug.semanticFirstCandidates == null, 'legacy semantic-first candidate dump remains');
    assert(result.hits.every((row) => Array.isArray(row.matched_chunks) && row.retrieval_text), 'LanceDB retrieval payload missing');
    assert(result.debug.candidateCounts.graph === 0, 'one-hop vector expansion requires a valid vector seed');
    const legacyGraph = await searchWikiDocs(normal.dataRoot, {
      query: '결합검색-비콘', limit: 5, graph: true, debug: true
    }, { ...normal.config, wiki: { ...normal.config.wiki, searchRankingMode: 'weighted_rrf', graphSeedLimit: 8, graphPerSeedLimit: 12, graphTotalLimit: 60 } });
    assert(legacyGraph.hits.some(row => row.search_sources?.includes('graph')), `comparison RRF graph path changed: ${JSON.stringify(legacyGraph.debug)}`);

    const lexicalOnly = await searchWikiDocs(normal.dataRoot, {
      query: '결합검색-비콘',
      limit: 5,
      debug: true
    }, normal.config);
    assert(lexicalOnly.hits.length > 0, 'LanceDB lexical search returned no hits with ANN disabled');
    assert(lexicalOnly.debug.candidateCounts.ann === 0, 'ANN candidates should remain disabled');
    assert(lexicalOnly.debug.candidateCounts.graph === 0, 'lexical fallback must not invent vector graph seeds');

    const bm25Failure = await seedFixture('bm25-failure');
    roots.push(bm25Failure.dataRoot);
    await dropChunkIndex(bm25Failure, 'search_text');
    const trigramFallback = await searchWikiDocs(bm25Failure.dataRoot, {
      query: '결합검색-비콘', limit: 5, semantic: false, graph: false, debug: true
    }, bm25Failure.config);
    assert(trigramFallback.hits.some((row) => row.search_sources?.includes('ngram')), 'n-gram fallback returned no hits');
    assert(warningFor(trigramFallback, 'bm25'), 'BM25 failure diagnostic missing');

    const trigramFailure = await seedFixture('trigram-failure');
    roots.push(trigramFailure.dataRoot);
    await dropChunkIndex(trigramFailure, 'identifier_text');
    const bm25Fallback = await searchWikiDocs(trigramFailure.dataRoot, {
      query: '결합검색-비콘', limit: 5, semantic: false, graph: false, debug: true
    }, trigramFailure.config);
    assert(bm25Fallback.hits.some((row) => row.search_sources?.includes('bm25')), 'BM25 fallback returned no hits');
    assert(warningFor(bm25Fallback, 'ngram'), 'n-gram failure diagnostic missing');

    const graphFailure = await seedFixture('graph-failure');
    roots.push(graphFailure.dataRoot);
    await dropGraphTable(graphFailure);
    const graphFallback = await searchWikiDocs(graphFailure.dataRoot, {
      query: '결합검색-비콘', limit: 5, semantic: false, graph: true, debug: true
    }, { ...graphFailure.config, wiki: { ...graphFailure.config.wiki, searchRankingMode: 'weighted_rrf' } });
    assert(graphFallback.hits.some((row) => row.search_sources?.includes('bm25')), 'graph failure discarded lexical hits');
    assert(warningFor(graphFallback, 'graph'), 'graph failure diagnostic missing');

    console.log(JSON.stringify({
      ok: true,
      hits: result.hits.length,
      generation: result.debug.generation,
      candidateCounts: result.debug.candidateCounts
    }));
  } finally {
    closeAllAppDbs();
    for (const dataRoot of roots) {
      await closeWikiSearchDbs(dataRoot).catch(() => {});
      try {
        fs.rmSync(dataRoot, { recursive: true, force: true });
      } catch {
        // LanceDB native handles can finish releasing just after Electron exits.
      }
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
