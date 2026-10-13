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
const general = require('./fixtures/rag-generalization-eval-cases');
const graph = require('./fixtures/rag-graph-eval-cases');
const MODES = [
  { id: 'vector20_bm5_graph0', bm25AppendTopN: 5, graphAppendTopN: 0, graphEnabled: false },
  // Keep the graph allowance reserved even when disabled: this comparison
  // must be dense20 + BM2, not dense23 + BM2.
  { id: 'vector20_bm2_graph0', bm25AppendTopN: 2, graphAppendTopN: 3, graphEnabled: false },
  { id: 'vector20_bm2_graph3', bm25AppendTopN: 2, graphAppendTopN: 3, graphEnabled: true }
];
const percentile = (values, q) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * q) - 1)] || 0;
function summarize(rows) {
  const mean = fn => rows.length ? rows.reduce((sum, row) => sum + fn(row), 0) / rows.length : 0;
  return { queries: rows.length, hitAt5: rows.filter(row => row.rank > 0 && row.rank <= 5).length,
    allEvidenceRetrieved: rows.filter(row => row.allEvidence).length,
    packedEvidence32k: rows.filter(row => row.packed32k.allEvidence).length,
    packedEvidence4k: rows.filter(row => row.packed4k.allEvidence).length,
    meanReturned: mean(row => row.paths.length), meanBm25Added: mean(row => row.selection.bm25Added),
    meanGraphAdded: mean(row => row.selection.graphAdded), meanGraphPacked32k: mean(row => row.packed32k.graphCount),
    meanGraphPacked4k: mean(row => row.packed4k.graphCount),
    meanRagTokens32k: mean(row => row.packed32k.ragTokens), meanRagTokens4k: mean(row => row.packed4k.ragTokens),
    meanGraphTokens32k: mean(row => row.packed32k.graphTokens), meanGraphTokens4k: mean(row => row.packed4k.graphTokens),
    maxGraphTokens: Math.max(0, ...rows.flatMap(row => [row.packed32k.graphTokens, row.packed4k.graphTokens])),
    p95SearchMs: percentile(rows.map(row => row.elapsedMs), .95),
    partialSearches: rows.filter(row => row.warnings.length).length };
}
async function main() {
  assert.equal(general.sha256, '79fd53625fd857191eda930974b00d870a00f4e406f9801c6124f174f781bce4');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-graph-eval-'));
  const outputDir = path.resolve('output/rag_eval/graph');
  fs.mkdirSync(outputDir, { recursive: true });
  const config = defaultConfig();
  config.wiki.searchSyncMode = 'manual';
  const docs = [...general.docs, ...graph.docs];
  const cases = [...general.cases, ...graph.cases];
  const report: any = { generatedAt: new Date().toISOString(), fixtures: { general: general.sha256, graph: graph.sha256 },
    boundary: '288 synthetic documents; 192 existing single-document queries plus 48 multi-document graph queries, 6 absent-answer probes. Repeated policies deliberately require the right document link to resolve applicability. Real local E5, exact vector scan below IVF-PQ threshold, rotating warm single pass. No external LLM; tokens are estimates, not billed tokens; retrieval coverage is not generated-answer correctness. Existing query counts are compared on this enlarged shared corpus, not against an unchanged old index.',
    graphFixture: graph, modes: MODES, rows: [], absentRows: [], sourceHashes: Object.fromEntries([
      'src/wikiSearchFusion.ts', 'src/wikiSearchStore.ts', 'src/contextAssembler.ts', 'src/workers/ragWorker.ts',
      'scripts/fixtures/rag-graph-eval-cases.ts'
    ].map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')])) };
  const runPath = path.join(outputDir, `run-${report.generatedAt.replace(/[:.]/g, '-')}.json`);
  const save = () => { for (const output of [runPath, path.join(outputDir, 'latest.json')]) fs.writeFileSync(output, JSON.stringify(report, null, 2)); };
  const allEvidence = (test, paths) => test.requireAll ? test.expectedPaths.every(value => paths.includes(value))
    : test.expectedPaths.some(value => paths.includes(value));
  const run = (test, mode) => wiki.searchWikiDocs(root, { query: test.query, limit: 25, debug: true },
    { ...config, wiki: { ...config.wiki, ...mode } });
  const pack = async (test, found, context, output) => {
    const packed = await buildRagResult({ dataRoot: root, queryForRetrieval: test.query, safeDocTopK: 25,
      wikiConfig: config.wiki, ragConfig: { ...config.rag, mcpSearchEnabled: false, contextCompactionEnabled: false },
      modelProfile: { limit: { context, output } }, messages: [{ role: 'user', content: test.query }]
    }, { searchWikiDocs: async () => found });
    const paths = packed.docHits.map(row => row.source_uri.replace(/^wiki:/, ''));
    return { paths, allEvidence: allEvidence(test, paths),
      graphCount: packed.docHits.filter(row => row.retrieval_tier === 'graph_expand').length,
      ragTokens: packed.ragTrace.estimated_rag_context_tokens,
      graphTokens: packed.ragTrace.graph_context_estimated_tokens,
      omitted: packed.ragTrace.omitted_hits };
  };
  const heartbeat = setInterval(() => console.log(JSON.stringify({ completed: report.rows.length, total: cases.length * MODES.length })), 15000);
  embedding.installEmbeddingHost();
  try {
    wiki.initWiki(root, config);
    docs.forEach(row => wiki.createWikiDoc(root, row, config));
    let drain = await wiki.rebuildWikiSearchIndex(root, { progressTotal: docs.length }, config);
    if (drain.ok && drain.remaining) drain = await wiki.retrySearchIndexQueue(root, { limit: drain.remaining }, config);
    assert(drain.ok && !drain.remaining, `incomplete index:${JSON.stringify(drain.errors || [])}`);
    for (const mode of MODES) await run({ query: 'unscored multilingual retrieval warmup' }, mode);
    report.runtime = embedding.getEmbeddingHostRuntimeStatus(config.wiki);
    for (const [index, test] of cases.entries()) {
      const rotated = MODES.slice(index % MODES.length).concat(MODES.slice(0, index % MODES.length));
      for (const mode of rotated) {
        const started = performance.now();
        const found = await run(test, mode);
        const elapsedMs = performance.now() - started;
        const paths = found.hits.map(row => row.path);
        const packed32k = await pack(test, found, 32768, 4096);
        const packed4k = await pack(test, found, 4096, 1024);
        report.rows.push({ id: test.id, slice: test.slice, mode: mode.id, query: test.query,
          expectedPaths: test.expectedPaths, paths, rank: paths.findIndex(value => test.expectedPaths.includes(value)) + 1,
          allEvidence: allEvidence(test, paths), elapsedMs, selection: found.debug.selection,
          graphPaths: found.hits.filter(row => row.search_tier === 'graph_expand').map(row => row.path),
          graphChunkCounts: found.hits.filter(row => row.search_tier === 'graph_expand').map(row => row.matched_chunks.length),
          packed32k, packed4k, warnings: found.debug.sourceWarnings || [] });
      }
    }
    for (const test of general.absentCases) for (const mode of MODES) {
      const found = await run(test, mode);
      report.absentRows.push({ id: test.id, mode: mode.id, returned: found.hits.length, warnings: found.debug.sourceWarnings || [] });
    }
    report.summary = Object.fromEntries(MODES.map(mode => {
      const rows = report.rows.filter(row => row.mode === mode.id);
      return [mode.id, { all: summarize(rows), general: summarize(rows.filter(row => !row.slice.startsWith('graph-'))),
        graph: summarize(rows.filter(row => row.slice.startsWith('graph-'))) }];
    }));
    const selected = (id, mode) => report.rows.find(row => row.id === id && row.mode === mode);
    report.gates = {
      independentQuotas: report.rows.every(row => row.paths.length <= 25 && row.selection.denseSelected <= 20
        && row.selection.bm25Added <= (row.mode.includes('bm5') ? 5 : 2) && row.selection.graphAdded <= 3),
      noDuplicates: report.rows.every(row => new Set(row.paths).size === row.paths.length),
      densePrefixPreserved: cases.every(test => MODES.every(mode => JSON.stringify(selected(test.id, mode.id).paths.slice(0, 20))
        === JSON.stringify(selected(test.id, MODES[0].id).paths.slice(0, 20)))),
      oneGraphChunk: report.rows.every(row => row.graphChunkCounts.every(count => count === 1)),
      graphTokenCap: report.rows.every(row => row.packed32k.graphTokens <= 1200 && row.packed4k.graphTokens <= 1200),
      noPartialSearch: report.rows.every(row => row.warnings.length === 0),
      warmSearchP95Under200ms: report.summary.vector20_bm2_graph3.all.p95SearchMs <= 200
    };
    report.qualityComparison = {
      generalEvidenceNotLower: report.summary.vector20_bm2_graph3.general.packedEvidence32k >= report.summary.vector20_bm5_graph0.general.packedEvidence32k,
      graphEvidenceNotLower: report.summary.vector20_bm2_graph3.graph.packedEvidence32k >= report.summary.vector20_bm5_graph0.graph.packedEvidence32k
    };
    report.ok = Object.values(report.gates).every(Boolean) && Object.values(report.qualityComparison).every(Boolean);
    save();
    const summary = { ...report, graphFixture: undefined, rows: undefined, absentRows: undefined, detail: runPath,
      absentReturnedAll: report.absentRows.every(row => row.returned > 0) };
    fs.writeFileSync(path.join(outputDir, 'summary.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (error) { report.error = error.stack || String(error); save(); throw error; }
  finally {
    clearInterval(heartbeat);
    await search.closeWikiSearchDbs(root);
    await embedding.closeEmbeddingHost();
    closeAllAppDbs();
    const relative = path.relative(os.tmpdir(), root);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe cleanup');
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
    catch (error) { if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error; }
  }
}
main().catch(error => { console.error(`BENCHMARK FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
