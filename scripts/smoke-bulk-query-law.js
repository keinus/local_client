/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { runBulkQueryResult } = require('../src/bulkQuery');
const { readResult, readTrace, resultMarkdownPath, listResults } = require('../src/bulkQueryStore');
const { listDerivedAnalysisDocs } = require('../src/docAnalysisStore');
const { offlineRagConfig } = require('./testRagConfig');
const { buildBulkQueryLawDoc } = require('./fixtures/bulk-query-docs');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function uniqueArticles(rows) {
  return [...new Set((Array.isArray(rows) ? rows : []).map((row) => String(row?.row?.조문 || row?.article_key || '').trim()).filter(Boolean))];
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bulk-query-law-'));
  const ragConfig = offlineRagConfig({
    agenticAnalysisEnabled: true,
    agenticAnalysisMode: 'manual_only'
  });
  const jobId = 'smoke-bulk-query-law';
  const query = '국가연구개발혁신법 법령의 제NN조만 정리해서 마크다운 표로 만들어줘';
  const lawDoc = buildBulkQueryLawDoc();

  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'paste://law-bulk-query-smoke',
    title: lawDoc.title,
    text: lawDoc.text,
    docStoreMode: 'json_only',
    ragConfig
  });

  const result = await runBulkQueryResult({
    dataRoot,
    kbId: 'default',
    query,
    scope: 'selected_sources',
    sourceUris: ['paste://law-bulk-query-smoke'],
    outputFormat: 'markdown_table',
    scanUnit: 'auto',
    saveMode: 'derived_doc',
    ragConfig,
    upstreamConfig: {},
    jobId
  });

  const articles = uniqueArticles(result.rows);
  const stored = readResult(dataRoot, jobId);
  const traceRows = readTrace(dataRoot, jobId);
  const resultRows = listResults(dataRoot, 'default');
  const derivedDocs = listDerivedAnalysisDocs(dataRoot, 'default');
  const markdownFile = resultMarkdownPath(dataRoot, jobId);

  assert(result && result.job_id === jobId, 'bulk query result job id mismatch');
  assert(Array.isArray(result.rows) && result.rows.length === lawDoc.expectedArticles, `expected ${lawDoc.expectedArticles} rows, got ${result?.rows?.length || 0}`);
  assert(articles.length === lawDoc.expectedArticles, `expected ${lawDoc.expectedArticles} unique articles, got ${articles.length}`);
  assert(articles.includes('제1조'), 'article 1 missing');
  assert(articles.includes('제21조'), 'article 21 missing');
  assert(articles.includes(`제${lawDoc.expectedArticles}조`), `article ${lawDoc.expectedArticles} missing`);
  assert(String(result?.formatted?.markdown || '').includes('| 조문 | 제목 | 요약 | 근거 |'), 'markdown table header missing');
  assert(fs.existsSync(markdownFile), 'result markdown file missing');
  assert(stored && stored.job_id === jobId, 'stored result missing');
  assert(Array.isArray(traceRows) && traceRows.length >= 4, 'trace rows missing');
  assert(Array.isArray(resultRows) && resultRows.some((row) => row.job_id === jobId && Number(row.accepted_rows || 0) === 41), 'bulk query list missing job');
  assert(result.saved_result_uri === `bulk://result/${jobId}`, 'saved result uri mismatch');
  assert(derivedDocs.some((row) => row.source_uri === `bulk://result/${jobId}`), 'derived doc missing');

  console.log(
    JSON.stringify({
      ok: true,
      job_id: jobId,
      rows: result.rows.length,
      articles: articles.length,
      saved_result_uri: result.saved_result_uri
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
