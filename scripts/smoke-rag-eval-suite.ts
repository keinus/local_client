/* eslint-disable no-console */
const path = require('node:path');
const { initWiki, createWikiDoc } = require('../src/wikiStore');
const { evaluateRagSearchCases, writeRagEvalReport } = require('../src/ragEval');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');
const { seedDocs, cases } = require('./fixtures/rag-eval-cases');

async function main() {
  const dataRoot = tempDataRoot('local-rag-rag-eval');
  initWiki(dataRoot);
  for (const doc of seedDocs) {
    createWikiDoc(dataRoot, doc);
  }

  const report = await evaluateRagSearchCases(dataRoot, cases, {}, { topK: 5 });
  assert(report.count === cases.length, 'eval report should include every case');
  assert(report.summary.hitAtKRate === 1, 'eval fixture should hit every case');
  assert(report.summary.expectedSourceRecall >= 0.99, 'eval fixture should recover expected sources');
  assert(report.summary.requiredIdentifierRecall >= 0.99, 'eval fixture should recover required identifiers');

  const output = writeRagEvalReport(report, path.join(process.cwd(), 'output', 'rag_eval', 'smoke'));
  console.log(JSON.stringify({
    ok: true,
    cases: report.count,
    sourceRecall: report.summary.expectedSourceRecall,
    markdownPath: output.markdownPath
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
