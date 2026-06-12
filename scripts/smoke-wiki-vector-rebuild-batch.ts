/* eslint-disable no-console */
const Module = require('node:module');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let upsertCalls = 0;
let maxUpsertBatch = 0;
let upsertedCount = 0;

function resetVectorStats() {
  upsertCalls = 0;
  maxUpsertBatch = 0;
  upsertedCount = 0;
}

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === './wikiVectorStore' || String(request || '').endsWith('/wikiVectorStore')) {
    return {
      wikiVectorHash: (doc) => `hash:${doc.id}`,
      upsertWikiVectorDocs: async (_dataRoot, docs) => {
        const batch = Array.isArray(docs) ? docs : [];
        upsertCalls += 1;
        maxUpsertBatch = Math.max(maxUpsertBatch, batch.length);
        upsertedCount += batch.length;
        return {
          ok: true,
          count: batch.length,
          doc_ids: batch.map((doc) => doc.id),
          vector_hashes: Object.fromEntries(batch.map((doc) => [doc.id, `hash:${doc.id}`]))
        };
      },
      deleteWikiVectorDocs: async (_dataRoot, docIds) => ({
        ok: true,
        count: Array.isArray(docIds) ? docIds.length : 1,
        skipped: false
      }),
      getWikiVectorSupportStatus: () => ({ ok: true, reason: '', errors: [] }),
      isWikiEmbeddingEnabled: () => true,
      searchWikiVectorDocs: async () => []
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  initWiki,
  createWikiDoc,
  rebuildVectorIndex,
  wikiStats
} = require('../src/wikiStore');

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-vector-rebuild-batch');
  const config = {
    wiki: {
      databaseMode: 'file',
      semanticSearchEnabled: true,
      embeddingProvider: 'openai_compatible',
      embeddingModel: 'fake-embedding',
      embeddingDimensions: 8,
      embeddingBaseUrl: 'http://127.0.0.1:1',
      embeddingTokenEnv: '',
      vectorSyncMode: 'manual',
      vectorSyncBatchSize: 64
    }
  };

  try {
    initWiki(dataRoot, config);
    for (let index = 0; index < 1001; index += 1) {
      createWikiDoc(dataRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/rebuild-${index}.md`,
        title: `Rebuild ${index}`,
        bodyMarkdown: `# Rebuild ${index}\n\nBatch rebuild regression ${index}.`
      }, config);
    }

    const before = wikiStats(dataRoot, config);
    assert(Number(before.vectorPending || 0) === 1001, `expected 1001 queued docs before rebuild, got ${before.vectorPending}`);

    const progressEvents: any[] = [];
    const rebuild = await rebuildVectorIndex(dataRoot, {
      onProgress: (progress) => progressEvents.push(progress)
    }, config);
    const after = wikiStats(dataRoot, config);
    assert(rebuild.ok, `rebuild should succeed: ${JSON.stringify(rebuild.errors || [])}`);
    assert(Number(rebuild.processed || 0) === 1001, `rebuild should process every queued doc, got ${rebuild.processed}`);
    assert(Number(after.vectorPending || 0) === 0, `rebuild should drain the vector queue, got ${after.vectorPending}`);
    assert(upsertedCount === 1001, `upsert should receive every doc, got ${upsertedCount}`);
    assert(upsertCalls > 1, `rebuild should use multiple batches, got ${upsertCalls}`);
    assert(maxUpsertBatch <= 64, `upsert batch should be capped at 64, got ${maxUpsertBatch}`);
    assert(progressEvents.length >= upsertCalls, `rebuild should report batch progress, got ${progressEvents.length}`);
    const lastProgress = progressEvents[progressEvents.length - 1] || {};
    assert(lastProgress.phase === 'completed', `last progress phase should be completed, got ${lastProgress.phase}`);
    assert(Number(lastProgress.current || 0) === 1001, `last progress current should be 1001, got ${lastProgress.current}`);
    assert(Number(lastProgress.total || 0) === 1001, `last progress total should be 1001, got ${lastProgress.total}`);
    assert(Number(rebuild.progress?.current || 0) === 1001, `result progress current should be 1001, got ${rebuild.progress?.current}`);
    const openAiStats = {
      processed: rebuild.processed,
      upsertCalls,
      maxUpsertBatch,
      progressEvents: progressEvents.length,
      pending: after.vectorPending
    };

    resetVectorStats();
    const localDataRoot = tempDataRoot('local-rag-wiki-vector-rebuild-local-batch');
    const localConfig = {
      wiki: {
        databaseMode: 'file',
        semanticSearchEnabled: true,
        embeddingProvider: 'local_transformers',
        embeddingModel: 'onnx-community/embeddinggemma-300m-ONNX',
        embeddingDimensions: 512,
        embeddingBaseUrl: '',
        embeddingTokenEnv: '',
        vectorSyncMode: 'manual',
        vectorSyncBatchSize: 64
      }
    };
    initWiki(localDataRoot, localConfig);
    for (let index = 0; index < 9; index += 1) {
      createWikiDoc(localDataRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/local-rebuild-${index}.md`,
        title: `Local Rebuild ${index}`,
        bodyMarkdown: `# Local Rebuild ${index}\n\nLocal transformer rebuild batch cap regression ${index}.`
      }, localConfig);
    }
    const localRebuild = await rebuildVectorIndex(localDataRoot, {
      batchSize: 64
    }, localConfig);
    assert(localRebuild.ok, `local rebuild should succeed: ${JSON.stringify(localRebuild.errors || [])}`);
    assert(Number(localRebuild.processed || 0) === 9, `local rebuild should process every queued doc, got ${localRebuild.processed}`);
    assert(upsertedCount === 9, `local upsert should receive every doc, got ${upsertedCount}`);
    assert(upsertCalls >= 2, `local rebuild should split 9 docs into 8-doc batches, got ${upsertCalls}`);
    assert(maxUpsertBatch <= 8, `local EmbeddingGemma upsert batch should be capped at 8, got ${maxUpsertBatch}`);
    assert(Number(localRebuild.progress?.batchSize || 0) === 8, `local progress should report capped batch size 8, got ${localRebuild.progress?.batchSize}`);
    const localStats = {
      processed: localRebuild.processed,
      upsertCalls,
      maxUpsertBatch
    };

    console.log(JSON.stringify({
      ok: true,
      openAi: openAiStats,
      localTransformers: localStats
    }));
  } finally {
    Module._load = originalLoad;
  }
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
