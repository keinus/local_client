/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runKnowledgeAnalysisResult } = require('../src/knowledgeAnalysis');
const { readResult, readTrace, readEvidence } = require('../src/analysisStore');
const { initWiki, addRawSource, listWikiDocs } = require('../src/wikiStore');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function seedDocs(dataRoot, ragConfig) {
  const docs = [
    {
      sourceUri: 'paste://auth-cache-runbook',
      title: 'Auth Cache Runbook',
      text: [
        '토큰 캐시는 auth/cache.json 파일에 저장된다.',
        '만료 시 캐시 파일을 삭제하고 새 토큰을 다시 요청한다.',
        '운영자는 캐시 무효화 절차를 사용해 강제로 갱신할 수 있다.'
      ].join('\n\n'),
      tags: ['auth', 'cache', 'ops']
    },
    {
      sourceUri: 'paste://auth-cache-guide',
      title: 'Token Cache Guide',
      text: [
        '토큰 캐시는 auth/cache.json 파일에 저장된다.',
        '만료되면 캐시 파일을 제거한 뒤 새 토큰을 재요청한다.',
        '운영자는 캐시 무효화 절차를 통해 동일한 갱신 흐름을 수행한다.'
      ].join('\n\n'),
      tags: ['auth', 'cache', 'guide']
    },
    {
      sourceUri: 'paste://billing-report',
      title: 'Billing Export Notes',
      text: [
        '청구 리포트는 매일 새벽 CSV로 내보낸다.',
        '실패 시 export 작업을 다시 큐잉한다.',
        '결과 파일은 billing/output 디렉터리에 저장된다.'
      ].join('\n\n'),
      tags: ['billing', 'export']
    }
  ];

  for (const row of docs) {
    addRawSource(dataRoot, {
      dataRoot,
      sourceUri: row.sourceUri,
      title: row.title,
      bodyMarkdown: row.text,
      tags: row.tags
    });
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-knowledge-analysis-'));
  const jobId = 'smoke-analysis-job';
  const ragConfig = offlineRagConfig({
    agenticAnalysisEnabled: true,
    agenticAnalysisMode: 'manual_only',
    agenticAnalysisMaxSteps: 4,
    agenticAnalysisMaxSources: 8,
    agenticAnalysisParallelReads: 2,
    agenticAnalysisMaxFollowups: 1
  });

  initWiki(dataRoot);
  await seedDocs(dataRoot, ragConfig);

  const result = await runKnowledgeAnalysisResult({
    dataRoot,
    kbId: 'wiki',
    scope: 'all',
    goal: '토큰 캐시와 운영 문서를 요약하고 태그와 중복 후보를 정리',
    ragConfig,
    upstreamConfig: {},
    writebackMode: 'both',
    jobId
  });

  assert(result && result.job_id === jobId, 'analysis result job id mismatch');
  assert(Array.isArray(result.sources) && result.sources.length >= 2, 'analysis should produce source results');
  assert(String(result?.summary?.global_summary || '').trim(), 'global summary missing');
  assert(result.writeback && result.writeback.metadata_entries >= 2, 'metadata writeback missing');
  assert(result.writeback && result.writeback.wiki_docs === 2, 'wiki docs writeback mismatch');
  assert(Array.isArray(result.duplicates) && result.duplicates.length >= 1, 'duplicate detection should find similar docs');

  const stored = readResult(dataRoot, jobId);
  const traceRows = readTrace(dataRoot, jobId);
  const evidenceRows = readEvidence(dataRoot, jobId);
  const wikiDocs = listWikiDocs(dataRoot, { layer: 'wiki', status: 'active', limit: 1000 });

  assert(stored && stored.job_id === jobId, 'stored result missing');
  assert(Array.isArray(traceRows) && traceRows.length >= 3, 'trace rows missing');
  assert(Array.isArray(evidenceRows) && evidenceRows.length >= 2, 'evidence rows missing');
  assert(Array.isArray(wikiDocs) && wikiDocs.some((row) => row.path === `wiki/analysis/${jobId}-summary.md`), 'global analysis wiki doc missing');
  assert(wikiDocs.some((row) => row.path === `wiki/analysis/${jobId}-duplicates.md`), 'duplicate analysis wiki doc missing');

  console.log(JSON.stringify({
    ok: true,
    job_id: jobId,
    analyzed_sources: result.sources.length,
    duplicates: result.duplicates.length,
    wiki_docs: wikiDocs.filter((row) => String(row.path || '').startsWith('wiki/analysis/')).length
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
