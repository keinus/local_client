/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { defaultConfig } = require('../src/config');
const { initWiki, createWikiDoc, retryVectorSyncQueue, searchWikiDocs, wikiStats } = require('../src/wikiStore');
const { closeWikiVectorDbs } = require('../src/wikiVectorStore');
const { installEmbeddingHost, closeEmbeddingHost } = require('../src/embeddingHost');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { evaluateRankedHits, evaluateRagQualityFloor, evaluateRagSliceFloor } = require('../src/ragEval');
const { rankWikiSearchCandidatesSemanticFirst } = require('../src/wikiSearchFusion');
const { seedDocs, cases, assertRankingFixture } = require('./fixtures/rag-ranking-eval-cases');
const { ACCEPTED_SEMANTIC_FIRST_BASELINE } = require('./fixtures/rag-semantic-first-accepted-baseline');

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

function average(rows, field) {
  return rows.length ? rows.reduce((sum, row) => sum + Number(row[field] || 0), 0) / rows.length : 0;
}

function summarizeRows(rows) {
  const values = Array.isArray(rows) ? rows : [];
  return {
    count: values.length,
    hitAtKRate: values.length ? values.filter((row) => row.hitAtK).length / values.length : 0,
    mrrAt10: average(values, 'mrrAt10'),
    ndcgAt5: average(values, 'ndcgAt5'),
    hardNegativePairAccuracy: average(values, 'hardNegativePairAccuracy'),
    hardNegativeOutrankRate: values.length ? values.filter((row) => row.hardNegativeOutrank).length / values.length : 0,
    hardNegativeAt5Rate: values.length ? values.filter((row) => row.hardNegativeAt5).length / values.length : 0,
    averageLatencyMs: average(values, 'elapsedMs')
  };
}

function summarizeSlices(rows) {
  return Object.fromEntries(
    [...new Set((Array.isArray(rows) ? rows : []).map((row) => String(row.slice || 'unspecified')))]
      .map((slice) => [slice, summarizeRows(rows.filter((row) => row.slice === slice))])
  );
}

function percentile(values, fraction) {
  const sorted = [...values].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1))];
}

function writeReport(outputDir, filename, report) {
  fs.mkdirSync(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, filename);
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return outputPath;
}

function candidatesFromDebug(result) {
  return (result.debug?.semanticFirstCandidates || []).map((row) => ({
    id: row.id,
    path: row.path,
    search_sources: row.sources,
    search_rank_details: row.ranks,
    search_raw_scores: row.rawScores
  }));
}

function evaluateRetrievedRows(retrieved) {
  return retrieved.map(({ testCase, candidates, timings }) => {
    const hits = rankWikiSearchCandidatesSemanticFirst(candidates).slice(0, 10);
    const hitPaths = hits.slice(0, 5).map((row) => String(row.path || ''));
    return {
      id: testCase.id,
      slice: testCase.slice,
      partition: testCase.partition,
      hitAtK: (testCase.expectedPaths || []).some((pathValue) => hitPaths.includes(String(pathValue))),
      elapsedMs: Number(timings.total_ms || 0),
      ...evaluateRankedHits(hits, testCase, 5)
    };
  });
}

async function retrieveCasesOnce(dataRoot, selectedCases, config) {
  const rows = [];
  for (const testCase of selectedCases) {
    const result = await searchWikiDocs(dataRoot, {
      query: testCase.query,
      limit: 10,
      candidateLimit: 100,
      semanticLimit: 60,
      debug: true
    }, config);
    rows.push({ testCase, candidates: candidatesFromDebug(result), timings: result.debug?.timings || {} });
  }
  return rows;
}

async function runSemanticFirstValidation(dataRoot, config, outputDir) {
  const validationCases = cases.filter((testCase) => testCase.partition === 'validation');
  const startedAt = performance.now();
  const retrieved = await retrieveCasesOnce(dataRoot, validationCases, config);
  const rows = evaluateRetrievedRows(retrieved);
  const summary = summarizeRows(rows);
  const acceptedFloor = ACCEPTED_SEMANTIC_FIRST_BASELINE.validation;
  const gates = evaluateRagQualityFloor(summary, acceptedFloor);
  const report = {
    system: 'semantic-first-validation',
    generatedAt: new Date().toISOString(),
    acceptedBaselineVersion: ACCEPTED_SEMANTIC_FIRST_BASELINE.version,
    partition: 'validation',
    acceptedFloor,
    historicalGte: ACCEPTED_SEMANTIC_FIRST_BASELINE.historicalGte.validation,
    summary,
    gates,
    slices: summarizeSlices(rows),
    retrievalElapsedMs: rounded(performance.now() - startedAt),
    rows
  };
  const reportPath = writeReport(outputDir, 'semantic-first-validation.json', report);
  console.log(JSON.stringify({ type: 'semantic_first_validation', reportPath, summary, gates }, null, 2));
  if (!gates.passed) throw new Error(`semantic_first_validation_gate_failed:${reportPath}`);
  return { reportPath, report };
}

async function collectWarmLatency(dataRoot, config, warmRuns) {
  const warmCase = cases.find((row) => row.partition === 'test');
  if (!warmCase) throw new Error('locked_warm_case_missing');
  await searchWikiDocs(dataRoot, {
    query: warmCase.query,
    limit: 10,
    semanticLimit: 60,
    debug: true
  }, config);
  const totalMs = [];
  const rankingMs = [];
  for (let index = 0; index < warmRuns; index += 1) {
    const result = await searchWikiDocs(dataRoot, {
      query: warmCase.query,
      limit: 10,
      semanticLimit: 60,
      debug: true
    }, config);
    totalMs.push(Number(result.debug.timings.total_ms || 0));
    rankingMs.push(Number(result.debug.timings.ranking_ms || 0));
  }
  return {
    runs: warmRuns,
    totalP50Ms: percentile(totalMs, 0.50),
    totalP95Ms: percentile(totalMs, 0.95),
    rankingP95Ms: percentile(rankingMs, 0.95)
  };
}

async function runSemanticFirstLocked(dataRoot, config, outputDir, warmRuns) {
  const startedAt = performance.now();
  const retrieved = await retrieveCasesOnce(dataRoot, cases, config);
  const rows = evaluateRetrievedRows(retrieved);
  const lockedRows = rows.filter((row) => row.partition === 'test');
  const summary = summarizeRows(lockedRows);
  const qualityGates = evaluateRagQualityFloor(summary, ACCEPTED_SEMANTIC_FIRST_BASELINE.locked);
  const sliceGates = Object.fromEntries(Object.entries(summarizeSlices(rows)).map(([slice, actual]) => {
    const acceptedFloor = ACCEPTED_SEMANTIC_FIRST_BASELINE.slices[slice];
    if (!acceptedFloor) throw new Error(`accepted_slice_floor_missing:${slice}`);
    return [slice, {
      actual,
      acceptedFloor,
      ...evaluateRagSliceFloor(actual, acceptedFloor)
    }];
  }));
  const latency = await collectWarmLatency(dataRoot, config, warmRuns);
  const latencyChecks = {
    warmSearchP95: latency.totalP95Ms <= ACCEPTED_SEMANTIC_FIRST_BASELINE.latency.warmSearchP95Ms,
    rankingP95: latency.rankingP95Ms <= ACCEPTED_SEMANTIC_FIRST_BASELINE.latency.rankingP95Ms
  };
  const passed = qualityGates.passed &&
    Object.values(sliceGates).every((gate: any) => gate.passed) &&
    Object.values(latencyChecks).every(Boolean);
  const report = {
    system: 'semantic-first-locked',
    generatedAt: new Date().toISOString(),
    acceptedBaselineVersion: ACCEPTED_SEMANTIC_FIRST_BASELINE.version,
    historicalGte: ACCEPTED_SEMANTIC_FIRST_BASELINE.historicalGte.locked,
    selectedAlgorithm: {
      id: 'semantic-first',
      tuning: 'none',
      tiers: ['semantic', 'lexical-only', 'graph-only']
    },
    locked: {
      partition: 'test',
      acceptedFloor: ACCEPTED_SEMANTIC_FIRST_BASELINE.locked,
      summary,
      gates: qualityGates
    },
    fullSuite: {
      summary: summarizeRows(rows),
      acceptedSliceFloors: ACCEPTED_SEMANTIC_FIRST_BASELINE.slices,
      sliceGates
    },
    latency,
    latencyChecks,
    passed,
    retrievalElapsedMs: rounded(performance.now() - startedAt),
    rows
  };
  const reportPath = writeReport(outputDir, 'semantic-first-locked.json', report);
  console.log(JSON.stringify({
    type: 'semantic_first_locked',
    reportPath,
    summary,
    qualityGates,
    sliceGates,
    latency,
    latencyChecks,
    passed
  }, null, 2));
  if (!passed) throw new Error(`semantic_first_locked_gate_failed:${reportPath}`);
  return { reportPath, report };
}

async function main() {
  const mode = argValue('mode', 'semantic-first-validation');
  if (mode === 'baseline') throw new Error('baseline_capture_requires_pre_removal_revision');
  if (!['semantic-first-validation', 'semantic-first-locked'].includes(mode)) {
    throw new Error(`unsupported_benchmark_mode:${mode}`);
  }
  const warmRuns = Math.max(1, Math.min(100, Number(argValue('warm-runs', '20')) || 20));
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
    const config = defaultConfig();
    config.wiki.semanticLimit = 60;
    const initial = wikiStats(dataRoot, config);
    if (Number(initial.docs || 0) > 0 || Number(initial.vectorPending || 0) > 0) {
      throw new Error('benchmark_data_root_must_be_empty');
    }

    installEmbeddingHost();
    embeddingHostInstalled = true;
    initWiki(dataRoot, config);
    for (const doc of seedDocs) createWikiDoc(dataRoot, doc, config);
    const pending = Number(wikiStats(dataRoot, config).vectorPending || 0);
    if (pending !== seedDocs.length) throw new Error(`benchmark_pending_mismatch:${pending}:${seedDocs.length}`);
    console.log(JSON.stringify({
      type: 'vector_drain_start',
      mode,
      docs: seedDocs.length,
      pending,
      acceptedBaselineVersion: ACCEPTED_SEMANTIC_FIRST_BASELINE.version
    }));
    const drain = await retryVectorSyncQueue(dataRoot, { limit: pending, progressTotal: pending }, config);
    if (!drain.ok || Number(drain.remaining || 0) !== 0) {
      throw new Error(`benchmark_vector_drain_failed:${JSON.stringify(drain.errors || [])}`);
    }

    const result = mode === 'semantic-first-locked'
      ? await runSemanticFirstLocked(dataRoot, config, outputDir, warmRuns)
      : await runSemanticFirstValidation(dataRoot, config, outputDir);
    console.log(JSON.stringify({ ok: true, mode, dataRootRetained: !ownsDataRoot, ...result }, null, 2));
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
