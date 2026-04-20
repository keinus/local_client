/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { runKnowledgeAnalysisResult } = require('../src/knowledgeAnalysis');
const { readResult, readTrace, readEvidence } = require('../src/analysisStore');
const { readDocAnalysisMetadata, listDerivedAnalysisDocs } = require('../src/docAnalysisStore');
const { listDocSources } = require('../src/knowledgeManager');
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
    await ingestText({
      dataRoot,
      kbId: 'default',
      sourceUri: row.sourceUri,
      title: row.title,
      text: row.text,
      docStoreMode: 'json_only',
      tags: row.tags,
      ragConfig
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

  await seedDocs(dataRoot, ragConfig);

  const result = await runKnowledgeAnalysisResult({
    dataRoot,
    kbId: 'default',
    scope: 'all',
    goal: '토큰 캐시와 운영 문서를 요약하고 태그와 중복 후보를 정리',
    docStoreMode: 'json_only',
    ragConfig,
    upstreamConfig: {},
    writebackMode: 'both',
    jobId
  });

  assert(result && result.job_id === jobId, 'analysis result job id mismatch');
  assert(Array.isArray(result.sources) && result.sources.length >= 2, 'analysis should produce source results');
  assert(String(result?.summary?.global_summary || '').trim(), 'global summary missing');
  assert(result.writeback && result.writeback.metadata_entries >= 2, 'metadata writeback missing');
  assert(result.writeback && result.writeback.derived_docs === 2, 'derived docs writeback mismatch');
  assert(Array.isArray(result.duplicates) && result.duplicates.length >= 1, 'duplicate detection should find similar docs');

  const stored = readResult(dataRoot, jobId);
  const traceRows = readTrace(dataRoot, jobId);
  const evidenceRows = readEvidence(dataRoot, jobId);
  const metadata = readDocAnalysisMetadata(dataRoot, 'default');
  const derivedDocs = listDerivedAnalysisDocs(dataRoot, 'default');
  const docs = listDocSources(dataRoot, 'default', { ragConfig });

  assert(stored && stored.job_id === jobId, 'stored result missing');
  assert(Array.isArray(traceRows) && traceRows.length >= 3, 'trace rows missing');
  assert(Array.isArray(evidenceRows) && evidenceRows.length >= 2, 'evidence rows missing');
  assert(metadata['paste://auth-cache-runbook'] && metadata['paste://auth-cache-runbook'].analysis_summary, 'metadata summary missing');
  assert(metadata['paste://auth-cache-guide'] && metadata['paste://auth-cache-guide'].analysis_tags?.length, 'metadata tags missing');
  assert(Array.isArray(derivedDocs) && derivedDocs.some((row) => row.source_uri === `analysis://global-summary/${jobId}`), 'global derived doc missing');
  assert(derivedDocs.some((row) => row.source_uri === `analysis://duplicates/${jobId}`), 'duplicate derived doc missing');
  assert(docs.some((row) => row.source_uri === 'paste://auth-cache-runbook' && row.analysis_summary), 'analysis summary not visible in doc list');
  assert(docs.some((row) => row.source_uri === 'paste://auth-cache-runbook' && Array.isArray(row.analysis_tags) && row.analysis_tags.length > 0), 'analysis tags not visible in doc list');

  console.log(JSON.stringify({
    ok: true,
    job_id: jobId,
    analyzed_sources: result.sources.length,
    duplicates: result.duplicates.length,
    derived_docs: derivedDocs.length
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
