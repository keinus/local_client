/* eslint-disable no-console */
const path = require('node:path');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex } = require('../src/wikiStore');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { evaluateRagSearchCases, writeRagEvalReport } = require('../src/ragEval');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');
const { seedDocs, cases } = require('./fixtures/rag-eval-cases');

async function main() {
  const dataRoot = tempDataRoot('local-rag-rag-eval');
  // Exercise the evaluator with the legacy lexical/graph fixture explicitly.
  // Vector-seeded one-hop retrieval is covered by smoke-rag-graph and the real
  // embedding benchmark; it intentionally does not expand without ANN seeds.
  const config = { wiki: { embeddingProvider: 'disabled', annEnabled: false, searchSyncMode: 'manual',
    searchRankingMode: 'weighted_rrf', graphSeedLimit: 8, graphPerSeedLimit: 12, graphTotalLimit: 60 } };
  initWiki(dataRoot, config);
  try {
    for (const doc of seedDocs) {
      createWikiDoc(dataRoot, doc, config);
    }
    const ready = await rebuildWikiSearchIndex(dataRoot, {}, config);
    assert(ready.ok && !ready.remaining, 'eval fixture index must be ready');

    const report = await evaluateRagSearchCases(dataRoot, cases, config, { topK: 5, graph: true });
    assert(report.count === cases.length, 'eval report should include every case');
    assert(report.summary.hitAtKRate === 1, 'eval fixture should hit every case');
    assert(report.summary.expectedSourceRecall >= 0.99, 'eval fixture should recover expected sources');
    assert(report.summary.requiredIdentifierRecall >= 0.99, 'eval fixture should recover required identifiers');
    assert(report.rows.every((row) => row.contextChars > 0), 'eval should measure delivered LanceDB evidence');

    const output = writeRagEvalReport(report, path.join(process.cwd(), 'output', 'rag_eval', 'smoke'));
    console.log(JSON.stringify({
      ok: true,
      cases: report.count,
      sourceRecall: report.summary.expectedSourceRecall,
      markdownPath: output.markdownPath
    }));
  } finally {
    await closeWikiSearchDbs(dataRoot);
    closeAllAppDbs();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
