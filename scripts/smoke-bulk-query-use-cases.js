/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runBulkQueryResult } = require('../src/bulkQuery');
const { readResult, resultMarkdownPath, listResults } = require('../src/bulkQueryStore');
const { initWiki, addRawSource, listWikiDocs } = require('../src/wikiStore');
const { offlineRagConfig } = require('./testRagConfig');
const { buildBulkQueryUseCaseDocs } = require('./fixtures/bulk-query-docs');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function seedDoc(dataRoot, sourceUri, title, text) {
  const row = addRawSource(dataRoot, {
    sourceUri,
    title,
    path: `raw/${String(sourceUri || '').replace(/^paste:\/\//, '')}.md`,
    bodyMarkdown: text
  });
  return `wiki:${row.path}`;
}

async function runCase(config) {
  const result = await runBulkQueryResult(config);
  const stored = readResult(config.dataRoot, config.jobId);
  assert(result && result.job_id === config.jobId, `result missing for ${config.jobId}`);
  assert(stored && stored.job_id === config.jobId, `stored result missing for ${config.jobId}`);
  assert(result.intent === 'query_answer_doc', `intent mismatch for ${config.jobId}`);
  assert(String(result.formatted?.markdown || '').includes('## Answer'), `answer missing for ${config.jobId}`);
  assert(String(result.formatted?.markdown || '').includes('## Evidence'), `evidence missing for ${config.jobId}`);
  return result;
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bulk-query-use-cases-'));
  const ragConfig = offlineRagConfig({
    agenticAnalysisEnabled: true,
    agenticAnalysisMode: 'manual_only'
  });

  const docs = buildBulkQueryUseCaseDocs();
  initWiki(dataRoot);
  const sourceUriByOriginal = new Map();

  for (const doc of docs) {
    sourceUriByOriginal.set(doc.sourceUri, await seedDoc(dataRoot, doc.sourceUri, doc.title, doc.text));
  }

  const singleLaw = await runCase({
    dataRoot,
    kbId: 'wiki',
    query: '국가연구개발혁신법 법령의 전체 조문과 핵심 내용을 근거와 함께 Wiki 답변 문서로 만들어줘',
    scope: 'selected_sources',
    sourceUris: [sourceUriByOriginal.get('paste://law')],
    saveMode: 'derived_doc',
    ragConfig,
    upstreamConfig: {},
    jobId: 'bulk-use-case-law-answer'
  });
  assert(singleLaw.evidence_rows.length === docs[0].expectedArticles, `law evidence count mismatch: ${singleLaw.evidence_rows.length}`);
  assert(String(singleLaw.formatted.markdown || '').includes('제1조'), 'law answer should cite first article evidence');
  assert(fs.existsSync(resultMarkdownPath(dataRoot, 'bulk-use-case-law-answer')), 'law markdown file missing');

  const combined = await runCase({
    dataRoot,
    kbId: 'wiki',
    query: '국가연구개발혁신법 관련 3개 문서의 전체 조문을 종합해서 공통된 정책 흐름을 답변 문서로 만들어줘',
    scope: 'all_sources',
    sourceUris: [],
    saveMode: 'derived_doc',
    ragConfig,
    upstreamConfig: {},
    jobId: 'bulk-use-case-combined-answer'
  });
  const combinedExpected = docs.reduce((sum, doc) => sum + doc.expectedArticles, 0);
  assert(combined.evidence_rows.length === combinedExpected, `combined evidence count mismatch: ${combined.evidence_rows.length}`);
  assert(String(combined.formatted.markdown || '').includes('국가연구개발혁신법 시행령'), 'combined answer should include decree evidence');
  assert(String(combined.saved_result_uri || '').startsWith('wiki:wiki/queries/'), 'combined answer should save to query wiki path');

  const storedResults = listResults(dataRoot, 'wiki');
  const wikiDocs = listWikiDocs(dataRoot, { layer: 'wiki', status: 'active', limit: 1000 });
  assert(storedResults.length >= 2, 'expected stored results for answer use cases');
  assert(wikiDocs.some((row) => row.path === singleLaw.saved_result_uri.replace(/^wiki:/, '')), 'single answer wiki doc missing');
  assert(wikiDocs.some((row) => row.path === combined.saved_result_uri.replace(/^wiki:/, '')), 'combined answer wiki doc missing');

  console.log(
    JSON.stringify({
      ok: true,
      cases: 2,
      law_evidence: singleLaw.evidence_rows.length,
      combined_evidence: combined.evidence_rows.length,
      saved: [singleLaw.saved_result_uri, combined.saved_result_uri]
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
