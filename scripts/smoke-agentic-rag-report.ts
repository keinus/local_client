/* eslint-disable no-console */
const assert = require('node:assert/strict');
const { evaluate, fixtureDocuments, gradeReport } = require('./eval-agentic-rag');
const { evidenceText, shouldUseLongFormPlanning } = require('../src/agentic/longFormPlanner');

async function main() {
  const body = '# Original table\n\n| Item | Value |\n|---|---|\n' + 'mid '.repeat(1000) + '\nTAIL_FACT=829';
  const evidence = [{ query: 'first', result: { results: [{ path: 'wiki/test.md', body }] } },
    { query: 'second', result: { partial: true, warnings: [{ code: 'timeout' }], results: [{ path: 'wiki/test.md', body }] } }];
  const packed = JSON.parse(evidenceText(evidence));
  assert.equal(packed.documents.length, 1, 'duplicate evidence must not consume source slots');
  assert.equal(packed.documents[0].body, body, 'section evidence must preserve Markdown and facts after 1800 characters');
  assert.equal(packed.documents[0].truncated, false);
  assert.equal(packed.warnings[0].partial, true);
  const small = JSON.parse(evidenceText(evidence, { maxChars: 1000 }));
  assert.equal(small.documents[0].truncated, true);
  assert.equal(small.documents[0].originalChars, body.length);
  assert.equal(small.documents[0].providedChars, 1000);
  assert.equal(small.scope, 'retrieved_excerpts_not_full_documents');
  for (const query of ['모든 문서를 처음부터 끝까지 읽고 보고서를 작성해줘.', 'Read every document and prepare a report.']) {
    assert.equal(shouldUseLongFormPlanning([{ role: 'user', content: query }], { longForm: true }), false);
  }
  const result = await evaluate({ mock: true, output: 'output/agentic-rag-review/integration' });
  assert.equal(result.passed, true);
  const docs = fixtureDocuments();
  assert.equal(gradeReport(result.finalText.replace('829', '900'), result.trace, docs).passed, false, 'grader must reject wrong source amount');
  assert.equal(gradeReport(result.finalText.replace('1303', '1374'), result.trace, docs).passed, false, 'grader must reject incorrect sum');
  assert.equal(gradeReport(result.finalText, result.trace.filter(event => event.tool !== 'wiki_get_doc'), docs).passed, false, 'correct-looking text without reads must fail');
  assert.equal(gradeReport(result.finalText, result.trace.filter(event => event.tool !== 'rag_check_evidence'), docs).passed, false, 'unchecked report must fail');
  const checked = result.trace.find(event => event.tool === 'rag_check_evidence');
  const failed = { ...checked, output: { ...checked.output, citations: checked.output.citations.map(row => ({ ...row, verified: false })) } };
  assert.equal(gradeReport(result.finalText, [...result.trace, failed], docs).passed, false, 'unresolved quote failure must fail');
  const corrected = checked.input.citations.map((citation, index) => ({ ...checked, input: { paths: [citation.path], citations: [citation] },
    output: { documents: checked.output.documents.filter(row => row.path === citation.path), citations: [checked.output.citations[index]] } }));
  assert.equal(gradeReport(result.finalText, [...result.trace, failed, ...corrected], docs).passed, true, 'corrections may be validated in separate calls');
  console.log(JSON.stringify({ ok: true, sourceComparison: result.checks, negativeGraderCases: 5, correctedAcrossCalls: true }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
