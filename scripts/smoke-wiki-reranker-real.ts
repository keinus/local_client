/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { rerankWikiDocs, prewarmWikiReranker, DEFAULT_RERANK_MODEL } = require('../src/wikiReranker');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function docs() {
  return [
    {
      id: '1',
      path: 'wiki/paris.md',
      title: 'Paris',
      summary: 'France capital',
      search_score: 0.04,
      body_markdown: 'Paris is the capital city of France and a major European cultural center.'
    },
    {
      id: '2',
      path: 'wiki/bike.md',
      title: 'Bicycle',
      summary: 'Bike maintenance',
      search_score: 0.039,
      body_markdown: 'A bicycle chain should be cleaned and lubricated for smooth riding.'
    },
    {
      id: '3',
      path: 'wiki/tokyo.md',
      title: 'Tokyo',
      summary: 'Japan capital',
      search_score: 0.038,
      body_markdown: 'Tokyo is the capital of Japan and a major city in East Asia.'
    }
  ];
}

async function runCase(dataRoot, allowRemoteModels) {
  const startedAt = Date.now();
  const result = await rerankWikiDocs(dataRoot, 'What is the capital of France?', docs(), {
    wiki: {
      rerankProvider: 'local_transformers',
      rerankModel: DEFAULT_RERANK_MODEL,
      rerankCandidateLimit: 3,
      rerankBatchSize: 1,
      rerankMaxLength: 256,
      rerankTimeoutMs: Number(process.env.RERANK_SMOKE_TIMEOUT_MS || 120000),
      rerankScoreWeight: 0.9,
      rerankAllowRemoteModels: allowRemoteModels,
      rerankDtype: 'q8'
    }
  });
  assert(result.hits[0]?.path === 'wiki/paris.md', `unexpected top hit: ${result.hits[0]?.path || ''}`);
  assert(result.hits.every((row) => row.rerank_applied === true), 'rerank should be applied to every candidate');
  assert(result.debug?.model === DEFAULT_RERANK_MODEL, 'debug model should match default model');
  assert(result.debug?.dtype === 'q8', 'debug dtype should be q8');
  return {
    ms: Date.now() - startedAt,
    top: result.hits[0]?.path,
    scores: result.hits.map((row) => ({
      path: row.path,
      score: Number(row.rerank_score || 0),
      modelScore: Number(row.rerank_model_score || 0)
    }))
  };
}

async function main() {
  const dataRoot = process.env.RERANK_SMOKE_DATA_ROOT ||
    path.join(os.tmpdir(), 'local-rag-real-reranker-cache');
  fs.mkdirSync(dataRoot, { recursive: true });
  const prewarm = await prewarmWikiReranker(dataRoot, {
    wiki: {
      rerankProvider: 'local_transformers',
      rerankModel: DEFAULT_RERANK_MODEL,
      rerankDtype: 'q8'
    }
  });
  assert(prewarm.ok, 'reranker prewarm should succeed');
  const first = await runCase(dataRoot, true);
  const cached = await runCase(dataRoot, false);
  assert(first.ms < Math.max(1000, Number(prewarm.ms || 0)),
    `first rerank after prewarm should avoid cold model load (${first.ms}ms vs prewarm ${prewarm.ms}ms)`);
  console.log(JSON.stringify({
    ok: true,
    model: DEFAULT_RERANK_MODEL,
    dtype: 'q8',
    dataRoot,
    prewarm,
    first,
    cached
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
