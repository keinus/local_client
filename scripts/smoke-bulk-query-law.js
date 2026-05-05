/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runBulkQueryResult } = require('../src/bulkQuery');
const { readResult, readTrace, resultMarkdownPath, listResults } = require('../src/bulkQueryStore');
const { initWiki, addRawSource, listWikiDocs } = require('../src/wikiStore');
const { offlineRagConfig } = require('./testRagConfig');
const { buildBulkQueryLawDoc } = require('./fixtures/bulk-query-docs');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bulk-query-law-'));
  const ragConfig = offlineRagConfig({
    agenticAnalysisEnabled: true,
    agenticAnalysisMode: 'manual_only'
  });
  const jobId = 'smoke-bulk-query-law';
  const query = '국가연구개발혁신법 법령의 전체 조문을 근거로 핵심 내용을 답변 문서로 만들어줘';
  const lawDoc = buildBulkQueryLawDoc();

  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    sourceUri: 'paste://law-bulk-query-smoke',
    title: lawDoc.title,
    bodyMarkdown: lawDoc.text
  });

  const result = await runBulkQueryResult({
    dataRoot,
    kbId: 'wiki',
    query,
    scope: 'selected_sources',
    sourceUris: [`wiki:${raw.path}`],
    saveMode: 'derived_doc',
    ragConfig,
    upstreamConfig: {},
    jobId
  });

  const stored = readResult(dataRoot, jobId);
  const traceRows = readTrace(dataRoot, jobId);
  const resultRows = listResults(dataRoot, 'wiki');
  const wikiDocs = listWikiDocs(dataRoot, { layer: 'wiki', status: 'active', limit: 1000 });
  const markdownFile = resultMarkdownPath(dataRoot, jobId);

  assert(result && result.job_id === jobId, 'KB answer result job id mismatch');
  assert(result.intent === 'query_answer_doc', 'result intent mismatch');
  assert(Array.isArray(result.evidence_rows) && result.evidence_rows.length === lawDoc.expectedArticles, `expected ${lawDoc.expectedArticles} evidence rows, got ${result?.evidence_rows?.length || 0}`);
  assert(String(result?.formatted?.markdown || '').includes('## Answer'), 'answer section missing');
  assert(String(result?.formatted?.markdown || '').includes('## Evidence'), 'evidence section missing');
  assert(String(result?.formatted?.markdown || '').includes('제1조'), 'article 1 evidence missing');
  assert(String(result?.formatted?.markdown || '').includes(`제${lawDoc.expectedArticles}조`), `article ${lawDoc.expectedArticles} evidence missing`);
  assert(fs.existsSync(markdownFile), 'result markdown file missing');
  assert(stored && stored.job_id === jobId, 'stored result missing');
  assert(Array.isArray(traceRows) && traceRows.length >= 4, 'trace rows missing');
  assert(Array.isArray(resultRows) && resultRows.some((row) => row.job_id === jobId && Number(row.accepted_rows || 0) === 41), 'KB answer list missing job');
  assert(result.saved_result_uri.startsWith('wiki:wiki/queries/'), 'saved result uri mismatch');
  assert(wikiDocs.some((row) => row.path === result.saved_result_uri.replace(/^wiki:/, '')), 'query answer wiki doc missing');

  console.log(
    JSON.stringify({
      ok: true,
      job_id: jobId,
      evidence: result.evidence_rows.length,
      saved_result_uri: result.saved_result_uri
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
