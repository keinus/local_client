/* eslint-disable no-console */
const Module = require('node:module');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let upsertCalls = 0;
let maxUpsertBatch = 0;
let upsertedCount = 0;
let upsertOptions: any[] = [];
let deleteCalls = 0;
let finalizeCalls = 0;
let finalizeOptions: any[] = [];

function resetVectorStats() {
  upsertCalls = 0;
  maxUpsertBatch = 0;
  upsertedCount = 0;
  upsertOptions = [];
  deleteCalls = 0;
  finalizeCalls = 0;
  finalizeOptions = [];
}

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === './wikiVectorStore' || String(request || '').endsWith('/wikiVectorStore')) {
    return {
      wikiVectorHash: (doc) => `hash:${doc.id}`,
      upsertWikiVectorDocs: async (_dataRoot, docs, _config, options: any = {}) => {
        const batch = Array.isArray(docs) ? docs : [];
        upsertCalls += 1;
        maxUpsertBatch = Math.max(maxUpsertBatch, batch.length);
        upsertedCount += batch.length;
        upsertOptions.push({ ...options });
        return {
          ok: true,
          count: batch.length,
          doc_ids: batch.map((doc) => doc.id),
          indexed_revisions: Object.fromEntries(batch.map((doc) => [doc.id, doc.revision || 1])),
          vector_hashes: Object.fromEntries(batch.map((doc) => [doc.id, `hash:${doc.id}`]))
        };
      },
      finalizeWikiVectorWrites: async (_dataRoot, _config, options: any = {}) => {
        finalizeCalls += 1;
        finalizeOptions.push({ ...options });
        return { ok: true, finalized: true };
      },
      deleteWikiVectorDocs: async (_dataRoot, docIds) => {
        deleteCalls += 1;
        return {
          ok: true,
          count: Array.isArray(docIds) ? docIds.length : 1,
          skipped: false
        };
      },
      getWikiVectorSupportStatus: (config: any = {}) => {
        const wiki = config?.wiki && typeof config.wiki === 'object' ? config.wiki : config;
        const disabled = wiki.semanticSearchEnabled === false || String(wiki.embeddingProvider || '') === 'disabled';
        return disabled
          ? { ok: false, reason: 'embedding_disabled', errors: [] }
          : { ok: true, reason: '', errors: [] };
      },
      isWikiEmbeddingEnabled: (config: any = {}) => {
        const wiki = config?.wiki && typeof config.wiki === 'object' ? config.wiki : config;
        return wiki.semanticSearchEnabled !== false && String(wiki.embeddingProvider || '') !== 'disabled';
      },
      searchWikiVectorDocs: async () => []
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  initWiki,
  createWikiDoc,
  retryVectorSyncQueue,
  rebuildVectorIndex,
  wikiStats
} = require('../src/wikiStore');
const { getAppDb } = require('../src/sqliteDb');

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
    const queuePlan = getAppDb(dataRoot, config).prepare(
      `EXPLAIN QUERY PLAN
       SELECT q.id, d.id
       FROM vector_sync_queue q
       LEFT JOIN wiki_docs d ON d.id = q.doc_id
       WHERE q.doc_id != ?
       ORDER BY q.created_at, q.id
       LIMIT ?`
    ).all('', 64);
    const queuePlanText = queuePlan.map((row) => String(row.detail || '')).join(' | ');
    assert(queuePlanText.includes('idx_vector_sync_queue_created'), `queue plan should use created_at index: ${queuePlanText}`);
    assert(!queuePlanText.includes('TEMP B-TREE'), `queue plan should not sort through a temp B-tree: ${queuePlanText}`);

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
    assert(upsertOptions.every((options) => options.mode === 'incremental'), 'repair writes should use incremental mode');
    assert(upsertOptions.every((options) => options.appendOnly === false), 'repair writes must retain incremental replacement semantics');
    assert(upsertOptions.every((options) => options.deferIndexes === true), 'repair writes should defer repeated index maintenance');
    assert(finalizeCalls === 1, `repair should finalize vector writes once, got ${finalizeCalls}`);
    assert(Number(rebuild.writeBatches || 0) === upsertCalls, `write batch count should match upsert calls: ${rebuild.writeBatches}/${upsertCalls}`);
    assert(Number.isFinite(Number(rebuild.elapsedMs)), 'rebuild elapsedMs should be finite');
    assert(Number.isFinite(Number(rebuild.docsPerSecond)), 'rebuild docsPerSecond should be finite');
    assert(Number.isFinite(Number(rebuild.etaMs)), 'rebuild etaMs should be finite');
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
      writeBatches: rebuild.writeBatches,
      finalizeCalls,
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
        embeddingModel: 'intfloat/multilingual-e5-small',
        embeddingDimensions: 384,
        embeddingBaseUrl: '',
        embeddingTokenEnv: '',
        vectorSyncMode: 'manual',
        vectorSyncBatchSize: 64
      }
    };
    initWiki(localDataRoot, localConfig);
    for (let index = 0; index < 33; index += 1) {
      createWikiDoc(localDataRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/local-rebuild-${index}.md`,
        title: `Local Rebuild ${index}`,
        bodyMarkdown: `# Local Rebuild ${index}\n\nLocal transformer rebuild batch cap regression ${index}.`
      }, localConfig);
    }
    const localRebuild = await rebuildVectorIndex(localDataRoot, {
      batchSize: 64,
      forceFullRebuild: true
    }, localConfig);
    assert(localRebuild.ok, `local rebuild should succeed: ${JSON.stringify(localRebuild.errors || [])}`);
    assert(Number(localRebuild.processed || 0) === 33, `local rebuild should process every queued doc, got ${localRebuild.processed}`);
    assert(upsertedCount === 33, `local upsert should receive every doc, got ${upsertedCount}`);
    assert(upsertCalls === 2, `local rebuild should split 33 docs into 32-doc write batches, got ${upsertCalls}`);
    assert(maxUpsertBatch <= 32, `local vector write batch should be capped at 32 docs, got ${maxUpsertBatch}`);
    assert(upsertOptions.every((options) => options.mode === 'full_rebuild'), 'full rebuild writes should use full_rebuild mode');
    assert(upsertOptions.every((options) => options.appendOnly === true), 'full rebuild writes should be append-only');
    assert(upsertOptions.every((options) => options.deferIndexes === true), 'full rebuild writes should defer index maintenance');
    assert(finalizeCalls === 1, `full rebuild should finalize vector writes once, got ${finalizeCalls}`);
    assert(finalizeOptions[0]?.mode === 'full_rebuild', `full rebuild finalize mode mismatch: ${JSON.stringify(finalizeOptions[0] || {})}`);
    assert(Number(localRebuild.maxWriteBatchSize || 0) === 32, `local max write batch should be 32, got ${localRebuild.maxWriteBatchSize}`);
    assert(Number(localRebuild.progress?.batchSize || 0) === 1, `final local progress should report the actual 1-doc write group, got ${localRebuild.progress?.batchSize}`);
    const localStats = {
      processed: localRebuild.processed,
      upsertCalls,
      maxUpsertBatch,
      writeBatches: localRebuild.writeBatches,
      finalizeCalls
    };

    resetVectorStats();
    const statusFailureRoot = tempDataRoot('local-rag-wiki-vector-status-failure');
    initWiki(statusFailureRoot, config);
    for (let index = 0; index < 2; index += 1) {
      createWikiDoc(statusFailureRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/status-failure-${index}.md`,
        title: `Status failure ${index}`,
        bodyMarkdown: `# Status failure ${index}\n\nLance write must not be retried after SQLite status failure.`
      }, config);
    }
    const statusFailureDb = getAppDb(statusFailureRoot, config);
    statusFailureDb.exec(
      `CREATE TRIGGER fail_vector_synced_status
       BEFORE UPDATE OF vector_status ON wiki_docs
       WHEN NEW.vector_status = 'synced'
       BEGIN
         SELECT RAISE(ABORT, 'forced_synced_status_failure');
       END`
    );
    let syncedStatusError = '';
    try {
      await rebuildVectorIndex(statusFailureRoot, { forceFullRebuild: true }, config);
    } catch (err) {
      syncedStatusError = String(err?.message || err || '');
    }
    assert(syncedStatusError.includes('forced_synced_status_failure'), `expected synced status failure, got ${syncedStatusError}`);
    assert(upsertCalls === 1, `successful append must not be retried after status failure, got ${upsertCalls} writes`);
    assert(finalizeCalls === 1, `partial successful append should still finalize once, got ${finalizeCalls}`);
    assert(Number(wikiStats(statusFailureRoot, config).vectorPending || 0) === 2, 'status transaction rollback should leave both queue rows pending');
    statusFailureDb.exec('DROP TRIGGER fail_vector_synced_status');
    const statusFailureStats = { upsertCalls, finalizeCalls };

    resetVectorStats();
    const deleteStatusFailureRoot = tempDataRoot('local-rag-wiki-vector-delete-status-failure');
    initWiki(deleteStatusFailureRoot, config);
    for (let index = 0; index < 2; index += 1) {
      createWikiDoc(deleteStatusFailureRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/delete-status-failure-${index}.md`,
        title: `Delete status failure ${index}`,
        bodyMarkdown: `# Delete status failure ${index}\n\nLance delete must not be retried after SQLite status failure.`
      }, config);
    }
    const deleteStatusFailureDb = getAppDb(deleteStatusFailureRoot, config);
    deleteStatusFailureDb.prepare("UPDATE vector_sync_queue SET op = 'delete'").run();
    deleteStatusFailureDb.exec(
      `CREATE TRIGGER fail_vector_skipped_status
       BEFORE UPDATE OF vector_status ON wiki_docs
       WHEN NEW.vector_status = 'skipped'
       BEGIN
         SELECT RAISE(ABORT, 'forced_skipped_status_failure');
       END`
    );
    let skippedStatusError = '';
    try {
      await retryVectorSyncQueue(deleteStatusFailureRoot, { limit: 2 }, config);
    } catch (err) {
      skippedStatusError = String(err?.message || err || '');
    }
    assert(skippedStatusError.includes('forced_skipped_status_failure'), `expected skipped status failure, got ${skippedStatusError}`);
    assert(deleteCalls === 1, `successful delete must not be retried after status failure, got ${deleteCalls} writes`);
    assert(finalizeCalls === 1, `partial successful delete should still finalize once, got ${finalizeCalls}`);
    assert(Number(wikiStats(deleteStatusFailureRoot, config).vectorPending || 0) === 2, 'delete status rollback should leave both queue rows pending');
    deleteStatusFailureDb.exec('DROP TRIGGER fail_vector_skipped_status');
    const deleteStatusFailureStats = { deleteCalls, finalizeCalls };

    resetVectorStats();
    const disabledRoot = tempDataRoot('local-rag-wiki-vector-disabled-drain');
    const disabledConfig = {
      wiki: {
        databaseMode: 'file',
        semanticSearchEnabled: false,
        embeddingProvider: 'disabled',
        vectorSyncMode: 'manual'
      }
    };
    initWiki(disabledRoot, config);
    for (let index = 0; index < 3; index += 1) {
      createWikiDoc(disabledRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/disabled-drain-${index}.md`,
        title: `Disabled drain ${index}`,
        bodyMarkdown: `# Disabled drain ${index}\n\nEmbedding-disabled rows should count only as skipped.`
      }, config);
    }
    const disabledDrain = await retryVectorSyncQueue(disabledRoot, { limit: 3 }, disabledConfig);
    assert(Number(disabledDrain.processed || 0) === 0, `embedding-disabled drain processed should be 0, got ${disabledDrain.processed}`);
    assert(Number(disabledDrain.skipped || 0) === 3, `embedding-disabled drain skipped should be 3, got ${disabledDrain.skipped}`);
    assert(Number(disabledDrain.progress?.current || 0) === 3, `embedding-disabled progress should count each row once, got ${disabledDrain.progress?.current}`);
    assert(Number(disabledDrain.remaining || 0) === 0, `embedding-disabled drain should clear the queue, got ${disabledDrain.remaining}`);
    const disabledStats = {
      processed: disabledDrain.processed,
      skipped: disabledDrain.skipped,
      current: disabledDrain.progress?.current
    };

    console.log(JSON.stringify({
      ok: true,
      openAi: openAiStats,
      localTransformers: localStats,
      statusFailure: statusFailureStats,
      deleteStatusFailure: deleteStatusFailureStats,
      embeddingDisabled: disabledStats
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
