/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { loadRuntimeConfig } = require('../src/config');
const {
  rebuildWikiSearchIndex,
  searchWikiDocs,
  wikiStats
} = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { closeLocalEmbeddingRuntimes } = require('../src/wikiVectorStore');

const STAGE_KEYS = [
  'manifest_ms',
  'query_prepare_ms',
  'embedding_ms',
  'ann_ms',
  'bm25_ms',
  'ngram_ms',
  'graph_ms',
  'seed_rrf_ms',
  'final_rrf_ms',
  'head_validate_ms',
  'fetch_ms'
];

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => String(value).startsWith(prefix));
  if (inline) return String(inline).slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? String(process.argv[index + 1]) : fallback;
}

function percentile(values, fraction) {
  const sorted = [...values].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1))];
}

function summarize(values) {
  const rows = [...values].map(Number).filter(Number.isFinite);
  return {
    count: rows.length,
    averageMs: rows.length ? rows.reduce((sum, value) => sum + value, 0) / rows.length : 0,
    p50Ms: percentile(rows, 0.50),
    p95Ms: percentile(rows, 0.95),
    maxMs: rows.length ? Math.max(...rows) : 0
  };
}

function defaultQueries() {
  return [
    'RAG 검색',
    'SQLite',
    'LanceDB',
    '벡터 검색',
    '문서 관리',
    '성능 최적화',
    '오류 해결',
    '에이전트',
    '설정',
    '데이터베이스'
  ];
}

async function main() {
  const dataRoot = path.resolve(argValue('data-root'));
  if (!dataRoot || !fs.existsSync(dataRoot)) throw new Error(`runtime_data_root_missing:${dataRoot}`);
  const warmRuns = Math.max(1, Math.min(50, Number(argValue('warm-runs', '10')) || 10));
  const rebuildBatchSize = Math.max(1, Math.min(128, Number(argValue('batch-size', '4')) || 4));
  const outputPath = path.resolve(argValue(
    'output',
    path.join(process.cwd(), 'output', `wiki-search-runtime-${Date.now()}.json`)
  ));
  const config = loadRuntimeConfig(dataRoot);
  config.wiki.searchSyncMode = 'manual';
  const queries = defaultQueries();
  const before = wikiStats(dataRoot, config);
  const rebuildStartedAt = performance.now();
  let lastProgressAt = 0;
  console.log(JSON.stringify({
    type: 'runtime_search_rebuild_start',
    dataRoot,
    docs: Number(before.byLayer?.reduce((sum, row) => sum + Number(row.count || 0), 0) || 0),
    searchPending: Number(before.searchPending || 0),
    embeddingProvider: config.wiki.embeddingProvider,
    embeddingModel: config.wiki.embeddingModel,
    embeddingDimensions: config.wiki.embeddingDimensions
  }));
  const rebuild = await rebuildWikiSearchIndex(dataRoot, {
    reason: 'runtime_search_benchmark',
    batchSize: rebuildBatchSize,
    onProgress: (progress) => {
      const now = Date.now();
      if (now - lastProgressAt < 10000 && Number(progress.current || 0) < Number(progress.total || 0)) return;
      lastProgressAt = now;
      console.log(JSON.stringify({ type: 'runtime_search_rebuild_progress', ...progress }));
    }
  }, config);
  const rebuildMs = performance.now() - rebuildStartedAt;
  if (!rebuild.ok || Number(rebuild.remaining || 0) !== 0) {
    throw new Error(`runtime_search_rebuild_failed:${JSON.stringify(rebuild.errors || rebuild.warnings || [])}`);
  }

  const cold = [];
  for (const query of queries) {
    const result = await searchWikiDocs(dataRoot, { query, limit: 20, debug: true }, config);
    cold.push({
      query,
      hits: result.hits.length,
      candidateCounts: result.debug.candidateCounts,
      timings: result.debug.timings
    });
  }

  const warm = [];
  for (let run = 0; run < warmRuns; run += 1) {
    for (const query of queries) {
      const result = await searchWikiDocs(dataRoot, { query, limit: 20, debug: true }, config);
      warm.push({
        run: run + 1,
        query,
        hits: result.hits.length,
        candidateCounts: result.debug.candidateCounts,
        timings: result.debug.timings
      });
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    dataRoot,
    corpus: {
      docs: Number(before.byLayer?.reduce((sum, row) => sum + Number(row.count || 0), 0) || 0),
      byLayer: before.byLayer,
      searchPendingBefore: Number(before.searchPending || 0)
    },
    rebuild: {
      elapsedMs: rebuildMs,
      generation: rebuild.generation,
      processed: rebuild.processed,
      chunks: rebuild.chunks,
      vectors: rebuild.vectors,
      embeddedVectors: rebuild.embeddedVectors,
      missingVectors: rebuild.missingVectors,
      edges: rebuild.edges,
      warnings: rebuild.warnings
    },
    settings: {
      warmRuns,
      rebuildBatchSize,
      queryCount: queries.length,
      resultLimit: 20,
      embeddingProvider: config.wiki.embeddingProvider,
      embeddingModel: config.wiki.embeddingModel,
      embeddingDimensions: config.wiki.embeddingDimensions
    },
    cold: {
      total: summarize(cold.map((row) => row.timings.total_ms)),
      queries: cold
    },
    warm: {
      total: summarize(warm.map((row) => row.timings.total_ms)),
      stages: Object.fromEntries(STAGE_KEYS.map((key) => [key, summarize(warm.map((row) => row.timings[key]))])),
      queries: Object.fromEntries(queries.map((query) => [query, summarize(
        warm.filter((row) => row.query === query).map((row) => row.timings.total_ms)
      )]))
    }
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ type: 'runtime_search_benchmark_complete', outputPath, report }, null, 2));
}

main().catch((err) => {
  console.error(`BENCHMARK FAIL: ${err?.stack || err?.message || String(err)}`);
  process.exitCode = 1;
}).finally(async () => {
  const dataRoot = path.resolve(argValue('data-root'));
  await closeWikiSearchDbs(dataRoot).catch(() => {});
  await closeLocalEmbeddingRuntimes().catch(() => {});
  closeAllAppDbs();
});
