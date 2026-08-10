/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { defaultConfig } = require('../src/config');
const { initWiki, createWikiDoc, retryVectorSyncQueue, wikiStats } = require('../src/wikiStore');
const { closeWikiVectorDbs } = require('../src/wikiVectorStore');
const { installEmbeddingHost, closeEmbeddingHost } = require('../src/embeddingHost');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { evaluateRagSearchCases } = require('../src/ragEval');
const { seedDocs, cases, assertRankingFixture } = require('./fixtures/rag-ranking-eval-cases');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => String(value).startsWith(prefix));
  if (inline) return String(inline).slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? String(process.argv[index + 1]) : fallback;
}

function rounded(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(Number(value || 0) * factor) / factor;
}

function reportFor(system, config, evaluation, elapsedMs) {
  return {
    system,
    generatedAt: new Date().toISOString(),
    config: {
      embeddingProvider: config.wiki.embeddingProvider,
      embeddingModel: config.wiki.embeddingModel,
      embeddingDevice: config.wiki.embeddingDevice,
      embeddingDtype: config.wiki.embeddingDtype,
      bm25Limit: config.wiki.bm25Limit,
      semanticLimit: config.wiki.semanticLimit,
      semanticScoreThreshold: config.wiki.semanticScoreThreshold,
      rerankModel: config.wiki.rerankModel,
      rerankDtype: config.wiki.rerankDtype,
      rerankCandidateLimit: config.wiki.rerankCandidateLimit,
      rerankScoreWeight: config.wiki.rerankScoreWeight
    },
    elapsedMs: rounded(elapsedMs),
    count: evaluation.count,
    summary: evaluation.summary,
    slices: evaluation.slices,
    rows: evaluation.rows
  };
}

async function evaluateSystem(dataRoot, system, config) {
  const startedAt = performance.now();
  console.log(JSON.stringify({ type: 'evaluation_start', system, cases: cases.length }));
  const evaluation = await evaluateRagSearchCases(dataRoot, cases, config, { topK: 5 });
  const report = reportFor(system, config, evaluation, performance.now() - startedAt);
  console.log(JSON.stringify({ type: 'evaluation_complete', system, summary: report.summary, elapsedMs: report.elapsedMs }));
  return report;
}

function writeReport(outputDir, filename, report) {
  fs.mkdirSync(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, filename);
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return outputPath;
}

async function main() {
  const mode = argValue('mode', 'baseline');
  if (mode !== 'baseline') throw new Error(`unsupported_benchmark_mode:${mode}`);
  assertRankingFixture(seedDocs, cases);

  const suppliedDataRoot = argValue('data-root', '').trim();
  const dataRoot = suppliedDataRoot
    ? path.resolve(suppliedDataRoot)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-search-fusion-'));
  const ownsDataRoot = !suppliedDataRoot;
  const outputDir = path.resolve(argValue(
    'output-dir',
    path.join(process.cwd(), 'output', 'rag_eval', 'reranker-free-search')
  ));
  let embeddingHostInstalled = false;

  try {
    if (suppliedDataRoot) fs.mkdirSync(dataRoot, { recursive: true });
    const initial = wikiStats(dataRoot, defaultConfig());
    if (Number(initial.docs || 0) > 0 || Number(initial.vectorPending || 0) > 0) {
      throw new Error('benchmark_data_root_must_be_empty');
    }

    installEmbeddingHost();
    embeddingHostInstalled = true;
    const gteConfig = defaultConfig();
    initWiki(dataRoot, gteConfig);
    for (const doc of seedDocs) createWikiDoc(dataRoot, doc, gteConfig);
    const beforeDrain = wikiStats(dataRoot, gteConfig);
    const pending = Number(beforeDrain.vectorPending || 0);
    if (pending !== seedDocs.length) throw new Error(`benchmark_pending_mismatch:${pending}:${seedDocs.length}`);
    console.log(JSON.stringify({ type: 'vector_drain_start', docs: seedDocs.length, pending }));
    const drain = await retryVectorSyncQueue(dataRoot, {
      limit: pending,
      progressTotal: pending,
      onProgress: (progress) => {
        const current = Number(progress?.current || 0);
        if (current === pending || (current > 0 && current % 50 === 0)) {
          console.log(JSON.stringify({ type: 'vector_drain_progress', current, total: pending }));
        }
      }
    }, gteConfig);
    if (!drain.ok || Number(drain.remaining || 0) !== 0) {
      throw new Error(`benchmark_vector_drain_failed:${JSON.stringify(drain.errors || [])}`);
    }

    const gteReport = await evaluateSystem(dataRoot, 'gte-q8', gteConfig);
    const legacyConfig = JSON.parse(JSON.stringify(gteConfig));
    legacyConfig.wiki.rerankScoreWeight = 0;
    const legacyReport = await evaluateSystem(dataRoot, 'legacy-rrf', legacyConfig);
    const gtePath = writeReport(outputDir, 'gte-baseline.json', gteReport);
    const legacyPath = writeReport(outputDir, 'legacy-rrf-baseline.json', legacyReport);
    console.log(JSON.stringify({
      ok: true,
      dataRoot,
      dataRootRetained: !ownsDataRoot,
      gtePath,
      legacyPath,
      gte: gteReport.summary,
      legacy: legacyReport.summary
    }, null, 2));
  } finally {
    await closeWikiVectorDbs(dataRoot).catch(() => {});
    if (embeddingHostInstalled) await closeEmbeddingHost().catch(() => {});
    closeAllAppDbs();
    if (ownsDataRoot && fs.existsSync(dataRoot)) fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.stack || err?.message || String(err)}`);
  process.exit(1);
});
