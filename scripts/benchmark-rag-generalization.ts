/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { defaultConfig } = require('../src/config');
const wiki = require('../src/wikiStore');
const search = require('../src/wikiSearchStore');
const embedding = require('../src/embeddingHost');
const { embedTexts } = require('../src/wikiVectorStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { buildRagResult } = require('../src/workers/ragWorker');
const fixture = require('./fixtures/rag-generalization-eval-cases');

// Captured before these retrieval changes from 5dc644c on this frozen corpus.
// Keep the cross-language regression visible; do not lower gates to fit a patch.
const BASELINE = Object.freeze({ allHitAt5: 180, nativeHitAt1: 130, nativeHitAt5: 142, expectedPacked: 189 });
const percentile = (values, q) => values.sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * q) - 1)] || 0;
function summarize(rows) {
  return {
    count: rows.length,
    hitAt1: rows.filter(row => row.rank === 1).length,
    hitAt5: rows.filter(row => row.rank > 0 && row.rank <= 5).length,
    expectedPacked: rows.filter(row => row.expectedPacked).length,
    mrrAt20: rows.reduce((sum, row) => sum + (row.rank > 0 ? 1 / row.rank : 0), 0) / rows.length,
    p50Ms: percentile(rows.map(row => row.elapsedMs), .5),
    p95Ms: percentile(rows.map(row => row.elapsedMs), .95),
    partialSearches: rows.filter(row => row.warnings.length > 0).length
  };
}

async function main() {
  assert.equal(fixture.sha256, '79fd53625fd857191eda930974b00d870a00f4e406f9801c6124f174f781bce4', 'frozen_fixture_changed');
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-generalization-'));
  const outputDir = path.resolve(process.cwd(), 'output/rag_eval/generalization');
  fs.mkdirSync(outputDir, { recursive: true });
  const output = path.join(outputDir, 'latest.json');
  const config = defaultConfig();
  config.wiki.searchSyncMode = 'manual';
  const report: any = {
    fixtureSha256: fixture.sha256, baselineCommit: '5dc644c8a90917423e5ec90df514b63580e6fbaa', baseline: BASELINE,
    boundary: 'Synthetic regression corpus, 96 documents and 192 positive queries. Local embeddings and actual RAG packing, no external LLM/MCP. Warm timings, one pass. Absent-answer probes are not answer-generation tests.',
    rows: [], absentRows: []
  };
  const save = () => fs.writeFileSync(output, JSON.stringify(report, null, 2));
  const keepAlive = setInterval(() => console.log(JSON.stringify({ completed: report.rows.length, total: fixture.cases.length })), 15000);
  embedding.installEmbeddingHost();
  try {
    wiki.initWiki(dataRoot, config);
    fixture.docs.forEach(doc => wiki.createWikiDoc(dataRoot, doc, config));
    let drain = await wiki.rebuildWikiSearchIndex(dataRoot, { progressTotal: fixture.docs.length }, config);
    if (drain.ok && drain.remaining) drain = await wiki.retrySearchIndexQueue(dataRoot, { limit: drain.remaining }, config);
    assert(drain.ok && !drain.remaining, `index_incomplete:${JSON.stringify(drain.errors || [])}`);
    await embedTexts(['independent benchmark warmup'], config.wiki, { inputType: 'query' });
    await wiki.searchWikiDocs(dataRoot, { query: 'unscored warmup reference', limit: 20 }, config);
    report.runtime = embedding.getEmbeddingHostRuntimeStatus(config.wiki);
    for (const test of fixture.cases) {
      const started = performance.now();
      const found = await wiki.searchWikiDocs(dataRoot, { query: test.query, limit: 20, debug: true }, config);
      const elapsedMs = performance.now() - started;
      const rag = await buildRagResult({ dataRoot, queryForRetrieval: test.query, safeDocTopK: 20,
        wikiConfig: config.wiki, ragConfig: { mcpSearchEnabled: false },
        modelProfile: { limit: { context: 32768, output: 4096 } },
        messages: [{ role: 'user', content: test.query }] }, { searchWikiDocs: async () => found });
      const paths = found.hits.map(hit => hit.path);
      const packedPaths = rag.docHits.map(hit => hit.source_uri.replace(/^wiki:/, ''));
      report.rows.push({ ...test, elapsedMs, paths, packedPaths,
        rank: paths.findIndex(value => test.expectedPaths.includes(value)) + 1,
        expectedPacked: packedPaths.some(value => test.expectedPaths.includes(value)), warnings: found.debug.sourceWarnings || [] });
    }
    for (const test of fixture.absentCases) {
      const found = await wiki.searchWikiDocs(dataRoot, { query: test.query, limit: 20, debug: true }, config);
      report.absentRows.push({ ...test, paths: found.hits.map(hit => hit.path), warnings: found.debug.sourceWarnings || [] });
    }
    report.summary = summarize(report.rows);
    report.native = summarize(report.rows.filter(row => ['ko-ko', 'en-en'].includes(row.slice)));
    report.bySlice = Object.fromEntries([...new Set<string>(report.rows.map(row => row.slice))]
      .map(slice => [slice, summarize(report.rows.filter(row => row.slice === slice))]));
    report.gates = [
      { name: 'all_hit_at_5_no_regression', actual: report.summary.hitAt5, minimum: BASELINE.allHitAt5 },
      { name: 'native_hit_at_1_no_regression', actual: report.native.hitAt1, minimum: BASELINE.nativeHitAt1 },
      { name: 'native_hit_at_5_no_regression', actual: report.native.hitAt5, minimum: BASELINE.nativeHitAt5 },
      { name: 'packed_evidence_no_regression', actual: report.summary.expectedPacked, minimum: BASELINE.expectedPacked },
      { name: 'query_case_variants', actual: report.bySlice.invariance.hitAt1, minimum: report.bySlice.invariance.count }
    ].map(gate => ({ ...gate, pass: gate.actual >= gate.minimum }));
    report.gates.push({ name: 'warm_p95_ms', actual: report.summary.p95Ms, maximum: 200, pass: report.summary.p95Ms <= 200 });
    report.gates.push({ name: 'no_partial_search', actual: report.summary.partialSearches, maximum: 0, pass: report.summary.partialSearches === 0 });
    report.ok = report.gates.every(gate => gate.pass);
    save();
    console.log(JSON.stringify({ ok: report.ok, summary: report.summary, native: report.native, gates: report.gates, output }, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    report.error = error.stack || String(error);
    save();
    throw error;
  } finally {
    try {
      await search.closeWikiSearchDbs(dataRoot);
      await embedding.closeEmbeddingHost();
      closeAllAppDbs();
      const relative = path.relative(os.tmpdir(), dataRoot);
      assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe_cleanup_target');
      try { fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 3 }); }
      catch (error) { if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error; }
    } finally {
      clearInterval(keepAlive);
    }
  }
}
main().catch(error => { console.error(`BENCHMARK FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
