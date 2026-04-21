/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { runBulkQueryResult } = require('../src/bulkQuery');
const { readResult, resultMarkdownPath, listResults } = require('../src/bulkQueryStore');
const { listDerivedAnalysisDocs } = require('../src/docAnalysisStore');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function countUniqueArticleHeadings(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  return new Set([...text.matchAll(/^##### (제\d+조(?:의\d+)?) /gm)].map((match) => String(match[1] || ''))).size;
}

function uniqueArticleKeys(rows) {
  return [
    ...new Set(
      (Array.isArray(rows) ? rows : [])
        .map((row) => String(row?.row?.조문 || row?.article_key || '').trim())
        .filter(Boolean)
    )
  ];
}

async function seedDoc(dataRoot, ragConfig, sourceUri, title, fileName) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'test_data', fileName), 'utf8');
  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri,
    title,
    text,
    docStoreMode: 'json_only',
    ragConfig
  });
}

async function runCase(config) {
  const result = await runBulkQueryResult(config);
  const stored = readResult(config.dataRoot, config.jobId);
  assert(result && result.job_id === config.jobId, `result missing for ${config.jobId}`);
  assert(stored && stored.job_id === config.jobId, `stored result missing for ${config.jobId}`);
  return result;
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bulk-query-use-cases-'));
  const ragConfig = offlineRagConfig({
    agenticAnalysisEnabled: true,
    agenticAnalysisMode: 'manual_only'
  });

  const docs = [
    {
      sourceUri: 'paste://law',
      title: '국가연구개발혁신법',
      fileName: '법률.md',
      expectedArticles: countUniqueArticleHeadings(path.join(__dirname, '..', 'test_data', '법률.md'))
    },
    {
      sourceUri: 'paste://decree',
      title: '국가연구개발혁신법 시행령',
      fileName: '시행령.md',
      expectedArticles: countUniqueArticleHeadings(path.join(__dirname, '..', 'test_data', '시행령.md'))
    },
    {
      sourceUri: 'paste://rule',
      title: '국가연구개발혁신법 시행규칙',
      fileName: '시행규칙.md',
      expectedArticles: countUniqueArticleHeadings(path.join(__dirname, '..', 'test_data', '시행규칙.md'))
    }
  ];

  for (const doc of docs) {
    await seedDoc(dataRoot, ragConfig, doc.sourceUri, doc.title, doc.fileName);
  }

  const singleLaw = await runCase({
    dataRoot,
    kbId: 'default',
    query: '국가연구개발혁신법 법령의 제NN조만 정리해서 마크다운 표로 만들어줘',
    scope: 'selected_sources',
    sourceUris: ['paste://law'],
    outputFormat: 'auto',
    scanUnit: 'auto',
    saveMode: 'derived_doc',
    ragConfig,
    upstreamConfig: {},
    jobId: 'bulk-use-case-law-table'
  });
  assert(singleLaw.rows.length === docs[0].expectedArticles, `law row count mismatch: ${singleLaw.rows.length}`);
  assert(uniqueArticleKeys(singleLaw.rows).length === docs[0].expectedArticles, 'law unique article count mismatch');
  assert(String(singleLaw.formatted.markdown || '').includes('| 조문 | 제목 | 요약 | 근거 |'), 'law markdown table missing header');
  assert(fs.existsSync(resultMarkdownPath(dataRoot, 'bulk-use-case-law-table')), 'law markdown file missing');

  const decreeTable = await runCase({
    dataRoot,
    kbId: 'default',
    query: '국가연구개발혁신법 시행령의 제NN조만 정리해서 마크다운 표로 만들어줘',
    scope: 'selected_sources',
    sourceUris: ['paste://decree'],
    outputFormat: 'auto',
    scanUnit: 'auto',
    saveMode: 'preview_only',
    ragConfig,
    upstreamConfig: {},
    jobId: 'bulk-use-case-decree-table'
  });
  assert(decreeTable.rows.length === docs[1].expectedArticles, `decree row count mismatch: ${decreeTable.rows.length}`);
  assert(uniqueArticleKeys(decreeTable.rows).includes('제68조'), 'decree final article missing');

  const ruleTable = await runCase({
    dataRoot,
    kbId: 'default',
    query: '국가연구개발혁신법 시행규칙의 제NN조만 정리해서 마크다운 표로 만들어줘',
    scope: 'selected_sources',
    sourceUris: ['paste://rule'],
    outputFormat: 'auto',
    scanUnit: 'auto',
    saveMode: 'preview_only',
    ragConfig,
    upstreamConfig: {},
    jobId: 'bulk-use-case-rule-table'
  });
  assert(ruleTable.rows.length === docs[2].expectedArticles, `rule row count mismatch: ${ruleTable.rows.length}`);
  assert(uniqueArticleKeys(ruleTable.rows).includes('제4조'), 'rule final article missing');

  const combined = await runCase({
    dataRoot,
    kbId: 'default',
    query: '선택한 국가연구개발혁신법 관련 3개 문서의 제NN조를 문서별로 마크다운 표로 정리해줘',
    scope: 'all_sources',
    sourceUris: [],
    outputFormat: 'auto',
    scanUnit: 'auto',
    saveMode: 'derived_doc',
    ragConfig,
    upstreamConfig: {},
    jobId: 'bulk-use-case-combined-table'
  });
  const combinedExpected = docs.reduce((sum, doc) => sum + doc.expectedArticles, 0);
  assert(combined.rows.length === combinedExpected, `combined row count mismatch: ${combined.rows.length}`);
  assert(String(combined.formatted.markdown || '').includes('| 문서 | 조문 | 제목 | 요약 | 근거 |'), 'combined table should include document column');
  assert(String(combined.rows?.[0]?.source_title || '').trim() === '국가연구개발혁신법', 'combined source order should be title-sorted');

  const lawJson = await runCase({
    dataRoot,
    kbId: 'default',
    query: '국가연구개발혁신법 법령의 제NN조만 json 형식으로 정리해줘',
    scope: 'selected_sources',
    sourceUris: ['paste://law'],
    outputFormat: 'auto',
    scanUnit: 'auto',
    saveMode: 'preview_only',
    ragConfig,
    upstreamConfig: {},
    jobId: 'bulk-use-case-law-json'
  });
  assert(String(lawJson.formatted.output_format || '') === 'json', 'json output auto-detection failed');
  assert(String(lawJson.formatted.markdown || '').startsWith('```json'), 'json markdown fence missing');
  assert(Array.isArray(JSON.parse(String(lawJson.formatted.json || '[]'))) && JSON.parse(String(lawJson.formatted.json || '[]')).length === docs[0].expectedArticles, 'json row count mismatch');

  const storedResults = listResults(dataRoot, 'default');
  const derivedDocs = listDerivedAnalysisDocs(dataRoot, 'default');
  assert(storedResults.length >= 5, 'expected stored results for all use cases');
  assert(derivedDocs.some((row) => row.source_uri === 'bulk://result/bulk-use-case-law-table'), 'single derived doc missing');
  assert(derivedDocs.some((row) => row.source_uri === 'bulk://result/bulk-use-case-combined-table'), 'combined derived doc missing');

  console.log(
    JSON.stringify({
      ok: true,
      cases: 5,
      law_rows: singleLaw.rows.length,
      decree_rows: decreeTable.rows.length,
      rule_rows: ruleTable.rows.length,
      combined_rows: combined.rows.length,
      json_rows: lawJson.rows.length
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
