/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { getDocHits } = require('../src/ragRetrievers');
const { rerankCandidates } = require('../src/reranker');
const { expandQueryDetailed } = require('../src/queryExpansion');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-fallback-'));
  const ragConfig = offlineRagConfig({
    rerankerProvider: 'openai_compatible',
    rerankerModel: 'rerank-model',
    rerankerFallbackPolicy: 'fallback_to_heuristic',
    queryExpansionProvider: 'openai_compatible',
    queryExpansionModel: 'expand-model',
    queryExpansionFallbackPolicy: 'fallback_to_heuristic'
  });
  const upstreamConfig = { baseUrl: 'http://127.0.0.1:9', token: '', timeoutMs: 1000 };
  const missingProviderConfig = { baseUrl: '', token: '', timeoutMs: 1000 };

  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'doc://arch',
    title: 'Architecture',
    text: '# Overview\n\nThe repository architecture connects document ingestion, code indexing, reranking, and context assembly.',
    docStoreMode: 'json_only',
    ragConfig
  });

  const hits = await getDocHits(dataRoot, 'default', 'overall architecture and system flow', 3, {
    mode: 'json_only',
    ragConfig,
    upstreamConfig
  });
  assert(hits.length > 0, 'expected fallback retrieval hits');
  assert(hits[0].reranker_fallback_used === true, 'expected reranker fallback metadata');
  assert(hits[0].query_expansion_fallback_used === true, 'expected query expansion fallback metadata');

  let rerankerStrictError = '';
  try {
    await rerankCandidates({
      query: 'overall architecture',
      candidates: [{ source_uri: 'doc://arch', text: 'repo architecture', retrieval_text: 'repo architecture', score: 0.1 }],
      ragConfig: {
        ...ragConfig,
        rerankerFallbackPolicy: 'strict'
      },
      upstreamConfig: missingProviderConfig
    });
  } catch (err) {
    rerankerStrictError = String(err?.message || '');
  }
  assert(rerankerStrictError === 'reranker_base_url_required', `unexpected reranker strict error: ${rerankerStrictError}`);

  let expansionStrictError = '';
  try {
    await expandQueryDetailed(
      'overall architecture and system flow',
      { queryClass: 'global/theme' },
      {
        ...ragConfig,
        queryExpansionFallbackPolicy: 'strict'
      },
      missingProviderConfig
    );
  } catch (err) {
    expansionStrictError = String(err?.message || '');
  }
  assert(
    expansionStrictError === 'query_expansion_base_url_required',
    `unexpected query expansion strict error: ${expansionStrictError}`
  );

  console.log(
    JSON.stringify({
      ok: true,
      reranker_effective_provider: hits[0].reranker_effective_provider,
      query_expansion_effective_provider: hits[0].query_expansion_effective_provider,
      reranker_strict_error: rerankerStrictError,
      query_expansion_strict_error: expansionStrictError
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
