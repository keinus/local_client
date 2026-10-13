/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { defaultConfig } = require('../src/config');
const wiki = require('../src/wikiStore');
const search = require('../src/wikiSearchStore');
const embedding = require('../src/embeddingHost');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { buildRagResult } = require('../src/workers/ragWorker');
const fixture = require('./fixtures/rag-generalization-eval-cases');

// Preserve historical gates as visible comparisons, even where the new policy
// intentionally trades native-language top1 for cross-language recall.
const HISTORICAL_FLOOR = { allHitAt5: 180, nativeHitAt1: 130, nativeHitAt5: 142, expectedPacked: 189 };
const MODES = [
  { id: 'rrf20', limit: 20, wiki: { searchRankingMode: 'weighted_rrf', graphEnabled: true, graphSeedLimit: 8, graphPerSeedLimit: 12, graphTotalLimit: 60 } },
  { id: 'rrf25', limit: 25, wiki: { searchRankingMode: 'weighted_rrf', graphEnabled: true, graphSeedLimit: 8, graphPerSeedLimit: 12, graphTotalLimit: 60 } },
  { id: 'dense20', limit: 20, wiki: { bm25AppendTopN: 0 } },
  { id: 'vector20_bm5_cap25', limit: 25, wiki: {} },
  { id: 'vector20_bm5_min2_cap25', limit: 25, wiki: { bm25MinAppend: 2 } },
  { id: 'vector_cap20', limit: 20, wiki: {} },
  { id: 'vector_bm_min2_cap20', limit: 20, wiki: { bm25MinAppend: 2 } }
];
const percentile = (values, q) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * q) - 1)] || 0;
function summarize(rows) {
  const count = rows.length;
  const mean = fn => count ? rows.reduce((sum, row) => sum + fn(row), 0) / count : 0;
  return {
    count, hitAt1: rows.filter(row => row.rank === 1).length,
    hitAt5: rows.filter(row => row.rank > 0 && row.rank <= 5).length,
    hitAt20: rows.filter(row => row.rank > 0 && row.rank <= 20).length,
    hitAtLimit: rows.filter(row => row.rank > 0).length,
    packedEvidence32k: rows.filter(row => row.packed32k.expected).length,
    packedEvidence4k: rows.filter(row => row.packed4k.expected).length,
    mrrAtLimit: mean(row => row.rank > 0 ? 1 / row.rank : 0),
    meanReturned: mean(row => row.paths.length),
    bm25AtLeast2: rows.filter(row => row.selection?.bm25Added >= 2).length,
    bm25ShortfallQueries: rows.filter(row => row.selection?.bm25MinimumShortfall > 0).length,
    meanBm25Added: mean(row => row.selection?.bm25Added || 0),
    meanBm25Packed32k: mean(row => row.packed32k.bm25Count),
    meanBm25Packed4k: mean(row => row.packed4k.bm25Count),
    p50Ms: percentile(rows.map(row => row.elapsedMs), .5), p95Ms: percentile(rows.map(row => row.elapsedMs), .95),
    partialSearches: rows.filter(row => row.warnings.length).length
  };
}

async function main() {
  assert.equal(fixture.sha256, '79fd53625fd857191eda930974b00d870a00f4e406f9801c6124f174f781bce4', 'frozen_fixture_changed');
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-vector-first-'));
  const outputDir = path.resolve(process.cwd(), 'output/rag_eval/vector-first');
  fs.mkdirSync(outputDir, { recursive: true });
  const output = path.join(outputDir, 'latest.json');
  const config = defaultConfig();
  Object.assign(config.wiki, { bm25AppendTopN: 5, graphAppendTopN: 0, graphEnabled: false });
  config.wiki.searchSyncMode = 'manual';
  const report: any = { generatedAt: new Date().toISOString(), fixtureSha256: fixture.sha256,
    historicalFloor: HISTORICAL_FLOOR,
    boundary: 'Frozen synthetic corpus: 96 documents, 192 positive queries, 6 absent-answer probes. Real local E5 with auto device (actual runtime recorded below), shared index; rotating variant order, warm single pass. Small corpus uses exact vector scanning below IVF-PQ threshold. No external LLM/MCP, no generated-answer accuracy claim. Dense-only disables additions but still runs lexical candidate collection; timings are end-to-end pipeline, not isolated vector latency.',
    modes: MODES, rows: [], absentRows: [], sourceHashes: Object.fromEntries([
      'src/wikiSearchFusion.ts', 'src/wikiSearchStore.ts', 'src/contextAssembler.ts', 'src/workers/ragWorker.ts'
    ].map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')])) };
  const runOutput = path.join(outputDir, `run-${report.generatedAt.replace(/[:.]/g, '-')}.json`);
  const save = () => {
    const json = JSON.stringify(report, null, 2);
    fs.writeFileSync(output, json);
    fs.writeFileSync(runOutput, json);
  };
  const keepAlive = setInterval(() => console.log(JSON.stringify({ completed: report.rows.length, total: fixture.cases.length * MODES.length })), 15000);
  embedding.installEmbeddingHost();
  const searchMode = (test, mode) => wiki.searchWikiDocs(dataRoot, { query: test.query, limit: mode.limit, debug: true },
    { ...config, wiki: { ...config.wiki, ...mode.wiki } });
  async function pack(test, mode, found, context, outputTokens) {
    const rag = await buildRagResult({ dataRoot, queryForRetrieval: test.query, safeDocTopK: mode.limit,
      wikiConfig: config.wiki, ragConfig: { mcpSearchEnabled: false, contextCompactionEnabled: false },
      modelProfile: { limit: { context, output: outputTokens } },
      messages: [{ role: 'user', content: test.query }] }, { searchWikiDocs: async () => found });
    const paths = rag.docHits.map(hit => hit.source_uri.replace(/^wiki:/, ''));
    return { paths, expected: paths.some(value => test.expectedPaths.includes(value)),
      bm25Count: rag.docHits.filter(hit => ['bm25_append', 'bm25_fallback'].includes(hit.retrieval_tier)).length,
      omitted: rag.ragTrace.omitted_hits.map(hit => ({ source: hit.source_uri, tier: hit.retrieval_tier, reason: hit.reason })) };
  }
  try {
    wiki.initWiki(dataRoot, config);
    fixture.docs.forEach(doc => wiki.createWikiDoc(dataRoot, doc, config));
    let drain = await wiki.rebuildWikiSearchIndex(dataRoot, { progressTotal: fixture.docs.length }, config);
    if (drain.ok && drain.remaining) drain = await wiki.retrySearchIndexQueue(dataRoot, { limit: drain.remaining }, config);
    assert(drain.ok && !drain.remaining, `index_incomplete:${JSON.stringify(drain.errors || [])}`);
    for (const mode of MODES) await searchMode({ query: 'unscored multilingual retrieval warmup' }, mode);
    report.runtime = embedding.getEmbeddingHostRuntimeStatus(config.wiki);
    report.index = await search.getWikiSearchDiagnostics(dataRoot, config);
    for (const [index, test] of fixture.cases.entries()) {
      const rotated = MODES.slice(index % MODES.length).concat(MODES.slice(0, index % MODES.length));
      for (const mode of rotated) {
        const started = performance.now();
        const found = await searchMode(test, mode);
        const elapsedMs = performance.now() - started;
        const paths = found.hits.map(hit => hit.path);
        assert(paths.length <= mode.limit && new Set(paths).size === paths.length, 'result_cap_or_duplicate');
        const packed32k = await pack(test, mode, found, 32768, 4096);
        const packed4k = await pack(test, mode, found, 4096, 1024);
        report.rows.push({ id: test.id, query: test.query, slice: test.slice, expectedPaths: test.expectedPaths,
          mode: mode.id, elapsedMs, paths, rank: paths.findIndex(value => test.expectedPaths.includes(value)) + 1,
          selection: found.debug.selection, tiers: found.hits.map(hit => hit.search_tier || 'rrf'),
          packed32k, packed4k, warnings: found.debug.sourceWarnings || [] });
      }
    }
    for (const test of fixture.absentCases) for (const mode of MODES) {
      const found = await searchMode(test, mode);
      report.absentRows.push({ ...test, mode: mode.id, paths: found.hits.map(hit => hit.path),
        selection: found.debug.selection, warnings: found.debug.sourceWarnings || [] });
    }
    report.summary = Object.fromEntries(MODES.map(mode => {
      const rows = report.rows.filter(row => row.mode === mode.id);
      const all = summarize(rows);
      const native = summarize(rows.filter(row => ['ko-ko', 'en-en'].includes(row.slice)));
      return [mode.id, { ...all, bySlice: Object.fromEntries([...new Set<string>(rows.map(row => row.slice))]
        .map(slice => [slice, summarize(rows.filter(row => row.slice === slice))])), historicalGates: {
        allHitAt5: all.hitAt5 >= HISTORICAL_FLOOR.allHitAt5,
        nativeHitAt1: native.hitAt1 >= HISTORICAL_FLOOR.nativeHitAt1,
        nativeHitAt5: native.hitAt5 >= HISTORICAL_FLOOR.nativeHitAt5,
        packedEvidence: all.packedEvidence32k >= HISTORICAL_FLOOR.expectedPacked
      } }];
    }));
    const dense = report.summary.dense20;
    const proposed = report.summary.vector20_bm5_cap25;
    const selected = (id, mode) => report.rows.find(row => row.id === id && row.mode === mode);
    report.gates = {
      densePrefixPreserved: fixture.cases.every(test => JSON.stringify(selected(test.id, 'vector20_bm5_cap25').paths.slice(0, 20))
        === JSON.stringify(selected(test.id, 'dense20').paths)),
      hitAt5AtLeast188: proposed.hitAt5 >= 188,
      packedAtLeastDense: proposed.packedEvidence32k >= Math.max(191, dense.packedEvidence32k),
      crossLanguageHitAt5: ['en-ko', 'ko-en'].every(slice => proposed.bySlice[slice].hitAt5 >= 4),
      noPartialSearch: report.rows.every(row => row.warnings.length === 0),
      warmP95Under200ms: proposed.p95Ms <= 200,
      minimum2AchievedWhenAvailable: report.rows.filter(row => row.mode.includes('min2'))
        .every(row => row.selection.bm25Added >= Math.min(2, row.selection.bm25UniqueAvailable)),
      cap25Minimum2Equivalent: fixture.cases.every(test => JSON.stringify(selected(test.id, 'vector20_bm5_cap25').paths)
        === JSON.stringify(selected(test.id, 'vector20_bm5_min2_cap25').paths))
    };
    report.ok = Object.values(report.gates).every(Boolean);
    save();
    console.log(JSON.stringify({ ok: report.ok, gates: report.gates,
      summary: Object.fromEntries(Object.entries<any>(report.summary).map(([key, value]) => [key, { ...value, bySlice: undefined }])), output }, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (error) { report.error = error.stack || String(error); save(); throw error; }
  finally {
    try {
      await search.closeWikiSearchDbs(dataRoot);
      await embedding.closeEmbeddingHost();
      closeAllAppDbs();
      const relative = path.relative(os.tmpdir(), dataRoot);
      assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe_cleanup_target');
      try { fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 3 }); }
      catch (error) { if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error; }
    } finally { clearInterval(keepAlive); }
  }
}
main().catch(error => { console.error(`BENCHMARK FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
