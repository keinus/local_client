/* eslint-disable no-console */
const Module = require('node:module');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let upsertCalls = 0;
let maxUpsertBatch = 0;
let upsertedCount = 0;
let upsertedDocIds: string[] = [];
let upsertOptions: any[] = [];
let deleteCalls = 0;
let finalizeCalls = 0;
let finalizeOptions: any[] = [];
let onUpsert: any = null;
let finalizeFailure = '';
let finalizeMissingReason = '';
let supportTableName = 'wiki_docs_test';
let supportUnavailable = false;
let resetFailure = '';
let resetCalls = 0;
let onFinalize: any = null;
let vectorSearchCalls = 0;
let vectorTableExists = true;
let vectorPhysicalRowCount = 1;
let vectorSearchRows: any[] = [];

function resetVectorStats() {
  upsertCalls = 0;
  maxUpsertBatch = 0;
  upsertedCount = 0;
  upsertedDocIds = [];
  upsertOptions = [];
  deleteCalls = 0;
  finalizeCalls = 0;
  finalizeOptions = [];
  onUpsert = null;
  finalizeFailure = '';
  finalizeMissingReason = '';
  supportTableName = 'wiki_docs_test';
  supportUnavailable = false;
  resetFailure = '';
  resetCalls = 0;
  onFinalize = null;
  vectorSearchCalls = 0;
  vectorTableExists = true;
  vectorPhysicalRowCount = 1;
  vectorSearchRows = [];
}

async function waitFor(predicate, timeoutMs = 2000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_timeout');
}

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'fake-lance') {
    return {
      connect: async () => ({
        tableNames: async () => vectorTableExists ? [supportTableName] : [],
        openTable: async () => ({
          countRows: async () => vectorPhysicalRowCount,
          close: async () => {}
        }),
        close: async () => {}
      })
    };
  }
  if (request === './wikiVectorStore' || String(request || '').endsWith('/wikiVectorStore')) {
    return {
      wikiVectorHash: (doc) => `hash:${doc.id}`,
      upsertWikiVectorDocs: async (_dataRoot, docs, _config, options: any = {}) => {
        const batch = Array.isArray(docs) ? docs : [];
        upsertCalls += 1;
        maxUpsertBatch = Math.max(maxUpsertBatch, batch.length);
        upsertedCount += batch.length;
        upsertedDocIds.push(...batch.map((doc) => String(doc.id || '')));
        upsertOptions.push({ ...options });
        if (typeof onUpsert === 'function') await onUpsert(batch);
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
        if (finalizeFailure) throw new Error(finalizeFailure);
        if (supportUnavailable) throw new Error('transient_lancedb_unavailable');
        if (finalizeMissingReason) {
          const reason = finalizeMissingReason;
          finalizeMissingReason = '';
          return { ok: true, skipped: true, reason };
        }
        if (typeof onFinalize === 'function') {
          const callback = onFinalize;
          onFinalize = null;
          await callback(options);
        }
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
      resetWikiVectorIndex: async () => {
        resetCalls += 1;
        if (resetFailure) throw new Error(resetFailure);
        return { ok: true, reset: true };
      },
      wikiVectorTableExists: async () => vectorTableExists,
      getWikiVectorSupportStatus: (config: any = {}) => {
        const wiki = config?.wiki && typeof config.wiki === 'object' ? config.wiki : config;
        const disabled = wiki.semanticSearchEnabled === false || String(wiki.embeddingProvider || '') === 'disabled';
        return disabled
          ? { ok: false, embeddingEnabled: false, reason: 'embedding_disabled', errors: [] }
          : supportUnavailable
            ? {
                ok: false,
                embeddingEnabled: true,
                tableName: supportTableName,
                reason: 'lancedb_unavailable',
                errors: ['transient_lancedb_unavailable']
              }
            : {
                ok: true,
                embeddingEnabled: true,
                loadedName: 'fake-lance',
                tableName: supportTableName,
                reason: '',
                errors: []
              };
      },
      isWikiEmbeddingEnabled: (config: any = {}) => {
        const wiki = config?.wiki && typeof config.wiki === 'object' ? config.wiki : config;
        return wiki.semanticSearchEnabled !== false && String(wiki.embeddingProvider || '') !== 'disabled';
      },
      searchWikiVectorDocs: async () => {
        vectorSearchCalls += 1;
        return vectorSearchRows;
      }
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  deleteWikiDoc,
  getWikiDoc,
  retryVectorSyncQueue,
  rebuildVectorIndex,
  searchWikiDocs,
  relatedWikiDocs,
  scheduleVectorSyncDrain,
  setBackgroundVectorDrainRunner,
  stopBackgroundVectorDrains,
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
       WHERE q.finalize_pending = 0 AND q.doc_id != ?
       ORDER BY q.created_at, q.id
       LIMIT ?`
    ).all('', 64);
    const queuePlanText = queuePlan.map((row) => String(row.detail || '')).join(' | ');
    assert(queuePlanText.includes('idx_vector_sync_queue_ready'), `queue plan should use ready queue index: ${queuePlanText}`);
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
    const syncingProgress = progressEvents.filter((row) => String(row?.phase || '') === 'syncing');
    assert(
      syncingProgress.some((row) => Number(row?.current || 0) > 0 && Number(row?.current || 0) < 1001),
      'rebuild should advance visible progress while rows are staged before finalization'
    );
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
    const resetFailureRoot = tempDataRoot('local-rag-wiki-vector-reset-failure-durable-queue');
    initWiki(resetFailureRoot, config);
    for (let index = 0; index < 2; index += 1) {
      createWikiDoc(resetFailureRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/reset-failure-${index}.md`,
        title: `Reset failure ${index}`,
        bodyMarkdown: `# Reset failure ${index}\n\nQueue intent must precede the destructive Lance reset.`
      }, config);
    }
    resetFailure = 'forced_vector_reset_failure';
    const failedReset = await rebuildVectorIndex(resetFailureRoot, { forceFullRebuild: true }, config);
    const resetFailureDb = getAppDb(resetFailureRoot, config);
    assert(failedReset.ok === false && String(failedReset.reason || '') === 'wiki_vector_reset_failed',
      `reset failure should be reported: ${JSON.stringify(failedReset.errors || [])}`);
    assert(Number(failedReset.remaining || 0) === 2, 'reset failure should report two durable queued docs');
    assert(Number(resetFailureDb.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0) === 2,
      'reset failure must preserve the full rebuild queue');
    assert(Number(resetFailureDb.prepare(
      "SELECT COUNT(*) AS n FROM wiki_docs WHERE layer = 'wiki' AND status = 'active' AND vector_status = 'pending'"
    ).get().n || 0) === 2, 'reset failure must leave active wiki docs pending');
    resetFailure = '';
    const resetRecovery = await rebuildVectorIndex(resetFailureRoot, { forceFullRebuild: true }, config);
    assert(resetRecovery.ok && Number(resetRecovery.processed || 0) === 2,
      `reset failure retry should rebuild both docs: ${JSON.stringify(resetRecovery.errors || [])}`);
    const resetFailureStats = { preserved: failedReset.remaining, recovered: resetRecovery.processed, resetCalls };

    resetVectorStats();
    const clearRaceRoot = tempDataRoot('local-rag-wiki-vector-full-clear-generation-race');
    initWiki(clearRaceRoot, config);
    createWikiDoc(clearRaceRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/full-clear-generation-old.md',
      title: 'Full clear generation old',
      bodyMarkdown: '# Full clear generation old\n\nInitial full rebuild row.'
    }, config);
    const clearRaceDisabledConfig = {
      wiki: {
        ...config.wiki,
        semanticSearchEnabled: false,
        embeddingProvider: 'disabled'
      }
    };
    onFinalize = async () => {
      createWikiDoc(clearRaceRoot, {
        layer: 'wiki',
        type: 'concept',
        path: 'wiki/concepts/full-clear-generation-new.md',
        title: 'Full clear generation new',
        bodyMarkdown: '# Full clear generation new\n\nCreated while the previous generation finalized.'
      }, clearRaceDisabledConfig);
    };
    const supersededFull = await rebuildVectorIndex(clearRaceRoot, { forceFullRebuild: true }, config);
    const supersededState = wikiStats(clearRaceRoot, config).vectorReindex;
    assert(supersededFull.ok === false && String(supersededFull.reason || '') === 'wiki_vector_full_rebuild_superseded',
      `concurrent disabled write should supersede full rebuild clear: ${JSON.stringify(supersededFull)}`);
    assert(supersededState.fullRebuildRequired === true,
      `generation mismatch should retain dirty state: ${JSON.stringify(supersededState)}`);
    assert(Number(supersededState.rebuildState?.generation || 0) >= 2,
      'concurrent disabled write should advance the durable generation');
    const clearRaceRecovery = await rebuildVectorIndex(clearRaceRoot, { forceFullRebuild: true }, config);
    const clearRaceClean = wikiStats(clearRaceRoot, config).vectorReindex;
    assert(clearRaceRecovery.ok && Number(clearRaceRecovery.processed || 0) === 2,
      `next explicit full rebuild should index both generations: ${JSON.stringify(clearRaceRecovery.errors || [])}`);
    assert(clearRaceClean.fullRebuildRequired === false,
      `matching generation clear should succeed: ${JSON.stringify(clearRaceClean)}`);
    const clearRaceStats = {
      superseded: supersededFull.reason,
      generation: supersededState.rebuildState?.generation,
      recovered: clearRaceRecovery.processed
    };

    resetVectorStats();
    const missingPreflightRoot = tempDataRoot('local-rag-wiki-vector-missing-table-preflight');
    initWiki(missingPreflightRoot, config);
    const missingPreflightDocs: any[] = [];
    for (let index = 0; index < 2; index += 1) {
      missingPreflightDocs.push(createWikiDoc(missingPreflightRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/missing-preflight-${index}.md`,
        title: `Missing preflight ${index}`,
        bodyMarkdown: `# Missing preflight ${index}\n\nCurrent table existence preflight ${index}.`
      }, config));
    }
    const missingPreflightInitial = await retryVectorSyncQueue(missingPreflightRoot, { limit: 2 }, config);
    assert(missingPreflightInitial.ok && Number(missingPreflightInitial.processed || 0) === 2,
      'missing-table preflight setup should index both docs');
    vectorTableExists = false;
    updateWikiDoc(missingPreflightRoot, missingPreflightDocs[0].id, {
      bodyMarkdown: '# Missing preflight edited\n\nOne edit must not recreate a partial vector table.'
    }, config);
    const upsertsBeforeMissingPreflight = upsertCalls;
    const missingPreflight = await retryVectorSyncQueue(missingPreflightRoot, { limit: 1 }, config);
    assert(missingPreflight.ok && missingPreflight.fullRebuildRequired === true,
      'missing current table with synced docs should block non-full drain');
    assert(missingPreflight.reasons.includes('vector_table_missing_for_synced_docs'),
      `missing current table reason should be explicit: ${JSON.stringify(missingPreflight.reasons)}`);
    assert(upsertCalls === upsertsBeforeMissingPreflight,
      'missing-table preflight must not create a partial table from the edited doc');
    assert(Number(getAppDb(missingPreflightRoot, config).prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0) === 1,
      'missing-table preflight should preserve the edit queue');
    vectorTableExists = true;
    const missingPreflightFull = await rebuildVectorIndex(missingPreflightRoot, { forceFullRebuild: true }, config);
    assert(missingPreflightFull.ok && Number(missingPreflightFull.processed || 0) === 2,
      'explicit full rebuild should recover the missing current table');
    const missingPreflightStats = {
      blocked: missingPreflight.fullRebuildRequired,
      preservedQueue: 1,
      rebuilt: missingPreflightFull.processed
    };

    resetVectorStats();
    const relatedChunksRoot = tempDataRoot('local-rag-wiki-vector-related-chunk-dedupe');
    initWiki(relatedChunksRoot, config);
    const relatedChunkDocs: any[] = [];
    for (let index = 0; index < 3; index += 1) {
      relatedChunkDocs.push(createWikiDoc(relatedChunksRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/related-chunk-${index}.md`,
        title: `Related chunk ${index}`,
        bodyMarkdown: `# Related chunk ${index}\n\nUnique related recall fixture ${index}.`
      }, config));
    }
    const relatedChunkIndex = await retryVectorSyncQueue(relatedChunksRoot, { limit: 3 }, config);
    assert(relatedChunkIndex.ok && Number(relatedChunkIndex.processed || 0) === 3,
      'related chunk fixture should establish the indexed table identity');
    vectorSearchRows = [
      { chunk_id: 'chunk-a-1', doc_id: relatedChunkDocs[0].id, indexed_revision: 1, chunk_index: 0, _distance: 0.01 },
      { chunk_id: 'chunk-a-2', doc_id: relatedChunkDocs[0].id, indexed_revision: 1, chunk_index: 1, _distance: 0.02 },
      { chunk_id: 'chunk-b-1', doc_id: relatedChunkDocs[1].id, indexed_revision: 1, chunk_index: 0, _distance: 0.03 },
      { chunk_id: 'chunk-c-1', doc_id: relatedChunkDocs[2].id, indexed_revision: 1, chunk_index: 0, _distance: 0.04 }
    ];
    const relatedChunkResults = await relatedWikiDocs(relatedChunksRoot, {
      id: relatedChunkDocs[0].id,
      limit: 2,
      semanticScoreThreshold: 0
    }, config);
    assert(vectorSearchCalls === 1, 'ready related-doc path should execute one overfetched semantic search');
    assert(relatedChunkResults.length === 2, `related docs should return two unique docs, got ${relatedChunkResults.length}`);
    assert(new Set(relatedChunkResults.map((row) => row.id)).size === 2,
      `related chunk hits should be grouped by doc: ${JSON.stringify(relatedChunkResults.map((row) => row.id))}`);
    assert(!relatedChunkResults.some((row) => row.id === relatedChunkDocs[0].id),
      'self chunks must be filtered before they consume the related-doc limit');
    assert(relatedChunkResults.some((row) => row.id === relatedChunkDocs[1].id) &&
      relatedChunkResults.some((row) => row.id === relatedChunkDocs[2].id),
      `self filtering should preserve B/C recall: ${JSON.stringify(relatedChunkResults.map((row) => row.id))}`);
    const relatedChunkStats = {
      chunkRows: vectorSearchRows.length,
      uniqueDocs: new Set(relatedChunkResults.map((row) => row.id)).size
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
    const syncedStatusResult = await retryVectorSyncQueue(statusFailureRoot, { limit: 2 }, config);
    assert(syncedStatusResult.ok === false, 'synced status failure should return ok=false');
    assert(
      syncedStatusResult.errors?.some((row) => String(row.error || '').includes('forced_synced_status_failure')),
      `expected synced status failure, got ${JSON.stringify(syncedStatusResult.errors || [])}`
    );
    assert(upsertCalls === 1, `successful append must not be retried after status failure, got ${upsertCalls} writes`);
    assert(finalizeCalls === 1, `partial successful append should still finalize once, got ${finalizeCalls}`);
    assert(Number(wikiStats(statusFailureRoot, config).vectorPending || 0) === 2, 'status transaction rollback should leave both queue rows pending');
    assert(Number(statusFailureDb.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue WHERE finalize_pending != 0').get().n || 0) === 2,
      'status commit failure should preserve durable finalize markers');
    statusFailureDb.exec('DROP TRIGGER fail_vector_synced_status');
    const statusFailureRecovery = await rebuildVectorIndex(statusFailureRoot, {}, config);
    assert(statusFailureRecovery.ok, `synced status recovery should succeed: ${JSON.stringify(statusFailureRecovery.errors || [])}`);
    assert(Number(statusFailureRecovery.recoveredFinalized || 0) === 2, 'status recovery should commit two durable markers');
    assert(upsertCalls === 1, `status recovery must not repeat Lance upserts, got ${upsertCalls}`);
    assert(Number(wikiStats(statusFailureRoot, config).vectorPending || 0) === 0, 'status recovery should clear the queue');
    const statusFailureStats = { upsertCalls, finalizeCalls, recovered: statusFailureRecovery.recoveredFinalized };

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
    const skippedStatusResult = await retryVectorSyncQueue(deleteStatusFailureRoot, { limit: 2 }, config);
    assert(skippedStatusResult.ok === false, 'skipped status failure should return ok=false');
    assert(
      skippedStatusResult.errors?.some((row) => String(row.error || '').includes('forced_skipped_status_failure')),
      `expected skipped status failure, got ${JSON.stringify(skippedStatusResult.errors || [])}`
    );
    assert(deleteCalls === 1, `successful delete must not be retried after status failure, got ${deleteCalls} writes`);
    assert(finalizeCalls === 1, `partial successful delete should still finalize once, got ${finalizeCalls}`);
    assert(Number(wikiStats(deleteStatusFailureRoot, config).vectorPending || 0) === 2, 'delete status rollback should leave both queue rows pending');
    assert(Number(deleteStatusFailureDb.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue WHERE finalize_pending != 0').get().n || 0) === 2,
      'delete status commit failure should preserve durable finalize markers');
    deleteStatusFailureDb.exec('DROP TRIGGER fail_vector_skipped_status');
    const deleteStatusFailureRecovery = await retryVectorSyncQueue(deleteStatusFailureRoot, { limit: 2 }, config);
    assert(deleteStatusFailureRecovery.ok, `delete status recovery should succeed: ${JSON.stringify(deleteStatusFailureRecovery.errors || [])}`);
    assert(Number(deleteStatusFailureRecovery.recoveredFinalized || 0) === 2, 'delete recovery should commit two durable markers');
    assert(deleteCalls === 1, `delete recovery must not repeat Lance deletes, got ${deleteCalls}`);
    assert(Number(wikiStats(deleteStatusFailureRoot, config).vectorPending || 0) === 0, 'delete recovery should clear the queue');
    const deleteStatusFailureStats = { deleteCalls, finalizeCalls, recovered: deleteStatusFailureRecovery.recoveredFinalized };

    resetVectorStats();
    const inactiveDeleteRoot = tempDataRoot('local-rag-wiki-vector-inactive-delete-finalize');
    initWiki(inactiveDeleteRoot, config);
    const inactiveDeleteDoc = createWikiDoc(inactiveDeleteRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/inactive-delete-finalize.md',
      title: 'Inactive delete finalize',
      bodyMarkdown: '# Inactive delete finalize\n\nDeleted docs should finalize exactly once.'
    }, config);
    const inactiveDeleteDb = getAppDb(inactiveDeleteRoot, config);
    inactiveDeleteDb.transaction(() => {
      inactiveDeleteDb.prepare(
        "UPDATE wiki_docs SET status = 'deleted', revision = revision + 1, vector_status = 'pending' WHERE id = ?"
      ).run(inactiveDeleteDoc.id);
      inactiveDeleteDb.prepare("UPDATE vector_sync_queue SET op = 'delete' WHERE doc_id = ?").run(inactiveDeleteDoc.id);
    })();
    const inactiveDelete = await retryVectorSyncQueue(inactiveDeleteRoot, { limit: 1 }, config);
    assert(inactiveDelete.ok && Number(inactiveDelete.processed || 0) === 1,
      `inactive delete should finalize once: ${JSON.stringify(inactiveDelete.errors || [])}`);
    assert(Number(inactiveDelete.remaining || 0) === 0, 'inactive delete should clear its queue marker');
    assert(deleteCalls === 1, `inactive delete should issue one physical delete, got ${deleteCalls}`);
    const inactiveDeleteRow = inactiveDeleteDb.prepare(
      'SELECT vector_status FROM wiki_docs WHERE id = ?'
    ).get(inactiveDeleteDoc.id);
    assert(String(inactiveDeleteRow?.vector_status || '') === 'skipped',
      'inactive deleted doc should finish with skipped vector status');
    const inactiveDeleteStats = { processed: inactiveDelete.processed, deleteCalls, remaining: inactiveDelete.remaining };

    resetVectorStats();
    const raceRoot = tempDataRoot('local-rag-wiki-vector-concurrent-requeue');
    initWiki(raceRoot, config);
    const raceDoc = createWikiDoc(raceRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/concurrent-requeue.md',
      title: 'Concurrent requeue',
      bodyMarkdown: '# Concurrent requeue\n\nOriginal revision.'
    }, config);
    const raceDb = getAppDb(raceRoot, config);
    const originalQueue = raceDb.prepare('SELECT id, updated_at FROM vector_sync_queue WHERE doc_id = ?').get(raceDoc.id);
    let raceHookRuns = 0;
    onUpsert = async () => {
      raceHookRuns += 1;
      if (raceHookRuns !== 1) return;
      updateWikiDoc(raceRoot, raceDoc.id, {
        bodyMarkdown: '# Concurrent requeue\n\nRefreshed revision must remain queued.'
      }, config);
    };
    const staleDrain = await rebuildVectorIndex(raceRoot, {
      forceFullRebuild: true,
      limit: 1,
      batchSize: 1
    }, config);
    const refreshedQueue = raceDb.prepare('SELECT id, updated_at, attempts, finalize_pending FROM vector_sync_queue WHERE doc_id = ?').get(raceDoc.id);
    const refreshedDoc = getWikiDoc(raceRoot, raceDoc.id, config);
    assert(staleDrain.ok === false, 'append-only stale rebuild should return ok=false for managed job visibility');
    assert(String(staleDrain.reason || '') === 'wiki_vector_append_only_stale',
      `unexpected append-only stale reason: ${staleDrain.reason}`);
    assert(Number(staleDrain.processed || 0) === 0, `stale completion must not count processed, got ${staleDrain.processed}`);
    assert(Number(staleDrain.stale || 0) === 1, `stale completion count should be 1, got ${staleDrain.stale}`);
    assert(Number(staleDrain.remaining || 0) === 1, `refreshed queue row should remain, got ${staleDrain.remaining}`);
    assert(upsertCalls === 1, `stale full rebuild must stop after one append, got ${upsertCalls}`);
    assert(upsertOptions[0]?.appendOnly === true, 'stale race should exercise append-only full rebuild writes');
    assert(String(refreshedQueue?.id || '') && refreshedQueue.id !== originalQueue.id, 'concurrent enqueue should rotate the queue id');
    assert(Number(refreshedQueue?.attempts || 0) === 0, 'refreshed queue attempts should remain zero');
    assert(Number(refreshedQueue?.finalize_pending || 0) === 0, 'refreshed queue should remain actionable');
    assert(Number(refreshedDoc.revision || 0) === 2, `refreshed doc revision should be 2, got ${refreshedDoc.revision}`);
    assert(String(refreshedDoc.vector_status || '') === 'pending', `refreshed doc should remain pending, got ${refreshedDoc.vector_status}`);
    onUpsert = null;
    const refreshedDrain = await rebuildVectorIndex(raceRoot, {
      forceFullRebuild: true,
      batchSize: 1
    }, config);
    const syncedRefreshedDoc = getWikiDoc(raceRoot, raceDoc.id, config);
    assert(refreshedDrain.ok && Number(refreshedDrain.processed || 0) === 1, 'follow-up drain should process the refreshed revision');
    assert(Number(refreshedDrain.remaining || 0) === 0, 'follow-up drain should clear the refreshed queue');
    assert(Number(syncedRefreshedDoc.vector_indexed_revision || 0) === 2, 'follow-up drain should sync revision 2');
    const raceStats = { stale: staleDrain.stale, remainingAfterStale: staleDrain.remaining, finalRevision: syncedRefreshedDoc.vector_indexed_revision };

    resetVectorStats();
    const singleBatchPostStageRoot = tempDataRoot('local-rag-wiki-vector-single-batch-post-stage-race');
    initWiki(singleBatchPostStageRoot, config);
    const singleBatchPostStageDoc = createWikiDoc(singleBatchPostStageRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/single-batch-post-stage-race.md',
      title: 'Single batch post stage race',
      bodyMarkdown: '# Single batch post stage race\n\nOriginal revision.'
    }, config);
    let singleBatchPostStageEdits = 0;
    const singleBatchPostStage = await rebuildVectorIndex(singleBatchPostStageRoot, {
      forceFullRebuild: true,
      batchSize: 1,
      onProgress: (progress) => {
        if (String(progress?.phase || '') !== 'syncing' || singleBatchPostStageEdits > 0) return;
        singleBatchPostStageEdits += 1;
        updateWikiDoc(singleBatchPostStageRoot, singleBatchPostStageDoc.id, {
          bodyMarkdown: '# Single batch post stage race\n\nRefreshed after durable staging.'
        }, config);
      }
    }, config);
    assert(singleBatchPostStage.ok === false, 'single-batch post-stage edit must not report completed');
    assert(String(singleBatchPostStage.reason || '') === 'wiki_vector_append_only_stale',
      `single-batch post-stage edit should report stale, got ${singleBatchPostStage.reason}`);
    assert(Number(singleBatchPostStage.stale || 0) === 1,
      `single-batch post-stage stale count should be 1, got ${singleBatchPostStage.stale}`);
    assert(Number(singleBatchPostStage.remaining || 0) === 1,
      `single-batch post-stage edit should remain queued, got ${singleBatchPostStage.remaining}`);
    assert(upsertedDocIds.filter((id) => id === singleBatchPostStageDoc.id).length === 1,
      'single-batch post-stage edit must be physically appended only once');
    const singleBatchPostStageStats = {
      stale: singleBatchPostStage.stale,
      remaining: singleBatchPostStage.remaining,
      writes: upsertedDocIds.filter((id) => id === singleBatchPostStageDoc.id).length
    };

    resetVectorStats();
    const multiBatchRaceRoot = tempDataRoot('local-rag-wiki-vector-full-rebuild-multi-batch-race');
    initWiki(multiBatchRaceRoot, config);
    const multiBatchDocs: any[] = [];
    for (let index = 0; index < 17; index += 1) {
      multiBatchDocs.push(createWikiDoc(multiBatchRaceRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/full-race-${index}.md`,
        title: `Full race ${index}`,
        bodyMarkdown: `# Full race ${index}\n\nAppend-only multi-batch stale regression ${index}.`
      }, config));
    }
    let multiBatchProgressEdits = 0;
    const multiBatchRace = await rebuildVectorIndex(multiBatchRaceRoot, {
      forceFullRebuild: true,
      batchSize: 8,
      onProgress: (progress) => {
        if (String(progress?.phase || '') !== 'syncing' || multiBatchProgressEdits > 0 || !upsertedDocIds.length) return;
        multiBatchProgressEdits += 1;
        updateWikiDoc(multiBatchRaceRoot, upsertedDocIds[0], {
          bodyMarkdown: '# Full race refreshed\n\nThis post-stage revision must wait for an incremental drain.'
        }, config);
      }
    }, config);
    const firstRaceDocId = String(upsertedDocIds[0] || '');
    assert(String(multiBatchRace.reason || '') === 'wiki_vector_append_only_stale',
      `multi-batch append-only race should report a partial stale result, got ${multiBatchRace.reason}`);
    assert(multiBatchRace.ok === false, 'multi-batch append-only stale result should fail the managed job');
    assert(Number(multiBatchRace.stale || 0) === 1, `multi-batch stale count should be 1, got ${multiBatchRace.stale}`);
    assert(upsertCalls === 1, `append-only drain must stop before a second write batch, got ${upsertCalls}`);
    assert(upsertedDocIds.filter((id) => id === firstRaceDocId).length === 1,
      'the concurrently refreshed doc must be appended only once during the full rebuild');
    assert(Number(multiBatchRace.remaining || 0) === 10,
      `refreshed plus untouched docs should remain for incremental drain, got ${multiBatchRace.remaining}`);
    const multiBatchRaceStats = {
      stale: multiBatchRace.stale,
      writeCalls: upsertCalls,
      remaining: multiBatchRace.remaining,
      staleDocWrites: upsertedDocIds.filter((id) => id === firstRaceDocId).length
    };

    resetVectorStats();
    const disabledMidCommitRoot = tempDataRoot('local-rag-wiki-vector-disabled-mid-commit-race');
    initWiki(disabledMidCommitRoot, config);
    for (let index = 0; index < 9; index += 1) {
      createWikiDoc(disabledMidCommitRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/disabled-mid-commit-${index}.md`,
        title: `Disabled mid commit ${index}`,
        bodyMarkdown: `# Disabled mid commit ${index}\n\nOld revisions must never be committed as synced ${index}.`
      }, config);
    }
    const disabledMidCommitConfig = {
      wiki: {
        ...config.wiki,
        semanticSearchEnabled: false,
        embeddingProvider: 'disabled'
      }
    };
    let disabledMidCommitEdits = 0;
    let disabledMidCommitDocId = '';
    const disabledMidCommit = await rebuildVectorIndex(disabledMidCommitRoot, {
      forceFullRebuild: true,
      batchSize: 8,
      onProgress: (progress) => {
        if (String(progress?.phase || '') !== 'syncing' || disabledMidCommitEdits > 0 || !upsertedDocIds.length) return;
        disabledMidCommitEdits += 1;
        disabledMidCommitDocId = upsertedDocIds[0];
        updateWikiDoc(disabledMidCommitRoot, disabledMidCommitDocId, {
          bodyMarkdown: '# Disabled mid commit refreshed\n\nThis revision was saved while semantic search was disabled.'
        }, disabledMidCommitConfig);
      }
    }, config);
    const disabledMidCommitDoc = getWikiDoc(disabledMidCommitRoot, disabledMidCommitDocId, config);
    const disabledMidCommitQueue = getAppDb(disabledMidCommitRoot, config).prepare(
      'SELECT op, finalize_pending FROM vector_sync_queue WHERE doc_id = ?'
    ).get(disabledMidCommitDocId);
    assert(disabledMidCommit.ok === false, 'post-stage revision mismatch should fail the append-only job');
    assert(String(disabledMidCommit.reason || '') === 'wiki_vector_append_only_stale',
      `post-stage revision mismatch reason should be stale, got ${disabledMidCommit.reason}`);
    assert(Number(disabledMidCommit.stale || 0) === 1, `post-stage revision mismatch stale count should be 1, got ${disabledMidCommit.stale}`);
    assert(Number(disabledMidCommit.remaining || 0) === 1, `post-stage revision mismatch should leave one actionable row, got ${disabledMidCommit.remaining}`);
    assert(upsertedDocIds.filter((id) => id === disabledMidCommitDocId).length === 1,
      'post-stage edited doc must be physically appended only once');
    assert(Number(disabledMidCommitDoc.revision || 0) === 2, 'post-stage edited doc should retain revision 2');
    assert(Number(disabledMidCommitDoc.vector_indexed_revision || 0) === 0,
      'old revision must not be committed as the indexed revision');
    assert(String(disabledMidCommitDoc.vector_status || '') === 'pending',
      `revision mismatch should be reset pending, got ${disabledMidCommitDoc.vector_status}`);
    assert(Number(disabledMidCommitQueue?.finalize_pending || 0) === 0,
      'revision mismatch marker should become actionable');
    assert(String(disabledMidCommitQueue?.op || '') === 'upsert', 'active wiki revision mismatch should requeue an upsert');
    const disabledMidCommitStats = {
      stale: disabledMidCommit.stale,
      remaining: disabledMidCommit.remaining,
      revision: disabledMidCommitDoc.revision,
      indexedRevision: disabledMidCommitDoc.vector_indexed_revision
    };

    resetVectorStats();
    const finalizeFailureRoot = tempDataRoot('local-rag-wiki-vector-finalize-retry');
    initWiki(finalizeFailureRoot, config);
    const finalizeDoc = createWikiDoc(finalizeFailureRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/finalize-retry.md',
      title: 'Finalize retry',
      bodyMarkdown: '# Finalize retry\n\nQueue must survive finalize failure.'
    }, config);
    finalizeFailure = 'forced_vector_finalize_failure';
    const failedFinalize = await retryVectorSyncQueue(finalizeFailureRoot, { limit: 1, batchSize: 1 }, config);
    const finalizeFailureDb = getAppDb(finalizeFailureRoot, config);
    const pendingFinalizeRow = finalizeFailureDb.prepare('SELECT finalize_pending FROM vector_sync_queue WHERE doc_id = ?').get(finalizeDoc.id);
    const pendingFinalizeDoc = getWikiDoc(finalizeFailureRoot, finalizeDoc.id, config);
    assert(failedFinalize.ok === false, 'finalize failure should return ok=false');
    assert(String(failedFinalize.reason || '') === 'wiki_vector_finalize_failed', `unexpected finalize reason ${failedFinalize.reason}`);
    assert(String(failedFinalize.progress?.phase || '') === 'failed',
      `finalize failure progress should be failed, got ${failedFinalize.progress?.phase}`);
    assert(Number(failedFinalize.processed || 0) === 0, 'finalize failure must not mark the doc processed');
    assert(Number(failedFinalize.remaining || 0) === 1, 'finalize failure must leave the queue for retry');
    assert(Number(pendingFinalizeRow?.finalize_pending || 0) === 1, 'finalize failure should preserve the durable marker');
    assert(String(pendingFinalizeDoc.vector_status || '') === 'pending', 'finalize failure should leave the doc pending');
    const pendingFinalizeStats = wikiStats(finalizeFailureRoot, config).vectorQueue;
    assert(Number(pendingFinalizeStats.total || 0) === 1, 'finalize failure should retain one durable queue row');
    assert(Number(pendingFinalizeStats.staged || 0) === 1, 'finalize failure should report one durable staged row');
    const upsertsBeforeFinalizeRecovery = upsertCalls;
    finalizeFailure = '';
    const recoveredFinalize = await retryVectorSyncQueue(finalizeFailureRoot, { limit: 1, batchSize: 1 }, config);
    assert(recoveredFinalize.ok, `finalize retry should succeed: ${JSON.stringify(recoveredFinalize.errors || [])}`);
    assert(Number(recoveredFinalize.recoveredFinalizePending || 0) === 1, 'retry should recover one crash-left finalize marker');
    assert(Number(recoveredFinalize.recoveredFinalized || 0) === 1, 'retry should commit one recovered finalize marker');
    assert(upsertCalls === upsertsBeforeFinalizeRecovery, 'finalize recovery must not repeat the Lance upsert');
    assert(Number(recoveredFinalize.remaining || 0) === 0, 'finalize retry should clear the queue');
    const recoveredFinalizeStats = wikiStats(finalizeFailureRoot, config).vectorQueue;
    assert(Number(recoveredFinalizeStats.total || 0) === 0, 'finalize recovery should clear the durable queue');
    assert(Number(recoveredFinalizeStats.staged || 0) === 0, 'finalize recovery should clear the durable staged count');
    const finalizeFailureStats = {
      failedOk: failedFinalize.ok,
      remaining: failedFinalize.remaining,
      recovered: recoveredFinalize.recoveredFinalized,
      zeroWrite: upsertCalls === upsertsBeforeFinalizeRecovery
    };

    resetVectorStats();
    const unavailableRecoveryRoot = tempDataRoot('local-rag-wiki-vector-transient-support-recovery');
    initWiki(unavailableRecoveryRoot, config);
    const unavailableRecoveryDoc = createWikiDoc(unavailableRecoveryRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/transient-support-recovery.md',
      title: 'Transient support recovery',
      bodyMarkdown: '# Transient support recovery\n\nTemporary Lance outages must not force re-embedding.'
    }, config);
    finalizeFailure = 'forced_initial_finalize_failure';
    const unavailableInitial = await retryVectorSyncQueue(unavailableRecoveryRoot, { limit: 1 }, config);
    assert(unavailableInitial.ok === false, 'initial finalize failure should leave a durable marker');
    finalizeFailure = '';
    supportUnavailable = true;
    const unavailableAttempt = await retryVectorSyncQueue(unavailableRecoveryRoot, { limit: 1 }, config);
    const unavailableDb = getAppDb(unavailableRecoveryRoot, config);
    const unavailableMarker = unavailableDb.prepare(
      'SELECT finalize_pending, finalize_table_name FROM vector_sync_queue WHERE doc_id = ?'
    ).get(unavailableRecoveryDoc.id);
    assert(unavailableAttempt.ok === false, 'transient Lance outage should fail recovery without re-embedding');
    assert(Number(unavailableMarker?.finalize_pending || 0) === 1, 'transient outage should retain the durable marker');
    assert(String(unavailableMarker?.finalize_table_name || '') === supportTableName,
      'transient outage should retain the matching table identity');
    assert(upsertCalls === 1, `transient outage must not repeat the physical upsert, got ${upsertCalls}`);
    supportUnavailable = false;
    const unavailableRecovered = await retryVectorSyncQueue(unavailableRecoveryRoot, { limit: 1 }, config);
    assert(unavailableRecovered.ok && Number(unavailableRecovered.recoveredFinalized || 0) === 1,
      `transient outage recovery should finalize the existing write: ${JSON.stringify(unavailableRecovered.errors || [])}`);
    assert(upsertCalls === 1, 'transient outage recovery should remain zero-write');
    const unavailableRecoveryStats = {
      retained: unavailableMarker.finalize_pending,
      recovered: unavailableRecovered.recoveredFinalized,
      upsertCalls
    };

    resetVectorStats();
    const missingFinalizeRoot = tempDataRoot('local-rag-wiki-vector-finalize-missing-table');
    initWiki(missingFinalizeRoot, config);
    const missingFinalizeDoc = createWikiDoc(missingFinalizeRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/finalize-missing-table.md',
      title: 'Finalize missing table',
      bodyMarkdown: '# Finalize missing table\n\nMissing physical tables must force actionable reindexing.'
    }, config);
    finalizeMissingReason = 'vector_table_missing';
    const missingFinalize = await retryVectorSyncQueue(missingFinalizeRoot, { limit: 1, batchSize: 1 }, config);
    const missingFinalizeDb = getAppDb(missingFinalizeRoot, config);
    const requeuedMissing = missingFinalizeDb.prepare(
      'SELECT finalize_pending, finalize_table_name FROM vector_sync_queue WHERE doc_id = ?'
    ).get(missingFinalizeDoc.id);
    assert(missingFinalize.ok === false, 'missing vector table during finalize should fail the current attempt');
    assert(Number(requeuedMissing?.finalize_pending || 0) === 0, 'missing vector table should make the queue row actionable');
    assert(String(requeuedMissing?.finalize_table_name || '') === '', 'missing vector table should clear stale target identity');
    assert(String(getWikiDoc(missingFinalizeRoot, missingFinalizeDoc.id, config).vector_status || '') === 'pending',
      'missing vector table should leave the document pending');
    const missingRecovery = await retryVectorSyncQueue(missingFinalizeRoot, { limit: 1, batchSize: 1 }, config);
    assert(missingRecovery.ok && Number(missingRecovery.processed || 0) === 1, 'missing table retry should reindex the document');
    assert(upsertCalls === 2, `missing table retry should perform exactly one fresh upsert, got ${upsertCalls}`);
    const missingFinalizeStats = { requeued: missingFinalize.requeuedFinalizePending, upsertCalls };

    resetVectorStats();
    const mismatchRoot = tempDataRoot('local-rag-wiki-vector-finalize-table-mismatch');
    initWiki(mismatchRoot, config);
    const mismatchDoc = createWikiDoc(mismatchRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/finalize-table-mismatch.md',
      title: 'Finalize table mismatch',
      bodyMarkdown: '# Finalize table mismatch\n\nConfig changes must reindex into the current target table.'
    }, config);
    finalizeFailure = 'forced_old_table_finalize_failure';
    const oldTargetAttempt = await retryVectorSyncQueue(mismatchRoot, { limit: 1, batchSize: 1 }, config);
    assert(oldTargetAttempt.ok === false, 'old target finalize should fail and leave a marker');
    finalizeFailure = '';
    supportTableName = 'wiki_docs_changed_test';
    const mismatchRecovery = await retryVectorSyncQueue(mismatchRoot, { limit: 1, batchSize: 1 }, config);
    assert(mismatchRecovery.ok && Number(mismatchRecovery.processed || 0) === 1,
      `table mismatch should reindex under the current target: ${JSON.stringify(mismatchRecovery.errors || [])}`);
    assert(Number(mismatchRecovery.requeuedFinalizePending || 0) === 1, 'table mismatch should requeue one durable marker');
    assert(upsertCalls === 2, `table mismatch should perform a fresh upsert, got ${upsertCalls}`);
    assert(Number(getAppDb(mismatchRoot, config).prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0) === 0,
      'table mismatch recovery should clear the queue after fresh indexing');
    const upsertsBeforeRollback = upsertCalls;
    supportTableName = 'wiki_docs_test';
    const rollbackSearch = await searchWikiDocs(mismatchRoot, {
      query: 'Config changes',
      limit: 5,
      debug: true
    }, config);
    assert(vectorSearchCalls === 0, 'A-to-B-to-A identity mismatch must skip semantic vector search');
    assert(rollbackSearch.debug?.semanticIdentity?.ready === false,
      `semantic debug should expose the identity gate: ${JSON.stringify(rollbackSearch.debug?.semanticIdentity || {})}`);
    await relatedWikiDocs(mismatchRoot, {
      query: 'Config changes',
      limit: 5
    }, config);
    assert(vectorSearchCalls === 0, 'identity mismatch must also skip the direct related-doc vector path');
    const rollbackRepair = await rebuildVectorIndex(mismatchRoot, {}, config);
    assert(rollbackRepair.ok && rollbackRepair.fullRebuildRequired === true,
      'B-to-A table rollback should require a full rebuild even when the old A table still exists');
    assert(rollbackRepair.reasons.includes('vector_table_identity_changed'),
      `rollback reason should expose table identity change: ${JSON.stringify(rollbackRepair.reasons)}`);
    assert(upsertCalls === upsertsBeforeRollback, 'identity mismatch repair must not write into the old table');
    const rollbackFull = await rebuildVectorIndex(mismatchRoot, { forceFullRebuild: true }, config);
    assert(rollbackFull.ok && Number(rollbackFull.processed || 0) === 1,
      'explicit rollback full rebuild should establish the A table identity');
    const mismatchStats = {
      requeued: mismatchRecovery.requeuedFinalizePending,
      rollbackRequired: rollbackRepair.fullRebuildRequired,
      upsertCalls
    };

    resetVectorStats();
    const partialSuccessRoot = tempDataRoot('local-rag-wiki-vector-partial-success-identity');
    initWiki(partialSuccessRoot, config);
    const partialSuccessDoc = createWikiDoc(partialSuccessRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/partial-success.md',
      title: 'Partial success',
      bodyMarkdown: '# Partial success\n\nThis row should establish the physical table identity.'
    }, config);
    const partialFailureDoc = createWikiDoc(partialSuccessRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/partial-failure.md',
      title: 'Partial failure',
      bodyMarkdown: '# Partial failure\n\nThis row simulates shutdown during embedding.'
    }, config);
    onUpsert = async (batch) => {
      if (batch.some((doc) => doc.id === partialFailureDoc.id)) {
        throw new Error('embedding_host_shutting_down');
      }
    };
    const partialDrain = await retryVectorSyncQueue(
      partialSuccessRoot,
      { limit: 2, batchSize: 2 },
      config
    );
    const partialSuccessDb = getAppDb(partialSuccessRoot, config);
    const partialVectorState = partialSuccessDb.prepare(
      'SELECT requires_full_rebuild, indexed_table_name FROM wiki_vector_state WHERE id = 1'
    ).get();
    const partialSuccessRow = getWikiDoc(partialSuccessRoot, partialSuccessDoc.id, config);
    const partialFailureRow = getWikiDoc(partialSuccessRoot, partialFailureDoc.id, config);
    assert(partialDrain.ok === false && Number(partialDrain.failed || 0) === 1,
      `partial drain should retain the singleton failure: ${JSON.stringify(partialDrain)}`);
    assert(Number(partialDrain.processed || 0) === 1,
      `partial drain should finalize one successful row, got ${partialDrain.processed}`);
    assert(String(partialSuccessRow.vector_status || '') === 'synced',
      'partial drain should commit the physically finalized row');
    assert(String(partialFailureRow.vector_status || '') === 'failed',
      'partial drain should retain the failed row for retry');
    assert(String(partialVectorState?.indexed_table_name || '') === supportTableName,
      'partial finalized success must establish the indexed table identity');
    assert(Number(partialVectorState?.requires_full_rebuild || 0) === 0,
      'partial finalized success must not require a full rebuild');
    assert(Number(partialSuccessDb.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0) === 1,
      'partial drain should leave only the failed row queued');
    const partialSuccessStats = {
      processed: partialDrain.processed,
      failed: partialDrain.failed,
      indexedTableName: partialVectorState.indexed_table_name
    };

    resetVectorStats();
    const untrackedRecoveryRoot = tempDataRoot('local-rag-wiki-vector-untracked-identity-recovery');
    initWiki(untrackedRecoveryRoot, config);
    createWikiDoc(untrackedRecoveryRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/untracked-synced.md',
      title: 'Untracked synced',
      bodyMarkdown: '# Untracked synced\n\nThis row already exists in the physical table.'
    }, config);
    const recoverySetup = await retryVectorSyncQueue(untrackedRecoveryRoot, { limit: 1 }, config);
    assert(recoverySetup.ok && Number(recoverySetup.processed || 0) === 1,
      'untracked recovery setup should index the first row');
    createWikiDoc(untrackedRecoveryRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/untracked-pending.md',
      title: 'Untracked pending',
      bodyMarkdown: '# Untracked pending\n\nOnly this row should be embedded after identity adoption.'
    }, config);
    const untrackedRecoveryDb = getAppDb(untrackedRecoveryRoot, config);
    untrackedRecoveryDb.prepare(
      `UPDATE wiki_vector_state
       SET requires_full_rebuild = 1,
           reason = 'vector_table_identity_untracked',
           generation = generation + 1,
           indexed_table_name = ''
       WHERE id = 1`
    ).run();
    const upsertsBeforeIdentityRecovery = upsertCalls;
    const recoveredUntracked = await retryVectorSyncQueue(
      untrackedRecoveryRoot,
      { limit: 1, batchSize: 1 },
      config
    );
    const recoveredUntrackedState = untrackedRecoveryDb.prepare(
      'SELECT requires_full_rebuild, reason, indexed_table_name FROM wiki_vector_state WHERE id = 1'
    ).get();
    assert(recoveredUntracked.ok && Number(recoveredUntracked.processed || 0) === 1,
      `verified untracked identity should continue the pending drain: ${JSON.stringify(recoveredUntracked)}`);
    assert(upsertCalls === upsertsBeforeIdentityRecovery + 1,
      'verified identity recovery must embed only the pending row');
    assert(Number(recoveredUntrackedState?.requires_full_rebuild || 0) === 0,
      'verified identity recovery should clear the untracked rebuild flag');
    assert(String(recoveredUntrackedState?.reason || '') === '',
      'verified identity recovery should clear the rebuild reason');
    assert(String(recoveredUntrackedState?.indexed_table_name || '') === supportTableName,
      'verified identity recovery should adopt the current table');
    const untrackedRecoveryStats = {
      processed: recoveredUntracked.processed,
      indexedTableName: recoveredUntrackedState.indexed_table_name,
      upserts: upsertCalls - upsertsBeforeIdentityRecovery
    };

    resetVectorStats();
    const untrackedMismatchRoot = tempDataRoot('local-rag-wiki-vector-untracked-identity-mismatch');
    initWiki(untrackedMismatchRoot, config);
    createWikiDoc(untrackedMismatchRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/untracked-mismatch-synced.md',
      title: 'Untracked mismatch synced',
      bodyMarkdown: '# Untracked mismatch synced\n\nThe fake physical verifier will report this row missing.'
    }, config);
    const mismatchSetup = await retryVectorSyncQueue(untrackedMismatchRoot, { limit: 1 }, config);
    assert(mismatchSetup.ok && Number(mismatchSetup.processed || 0) === 1,
      'untracked mismatch setup should index the first row');
    createWikiDoc(untrackedMismatchRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/untracked-mismatch-pending.md',
      title: 'Untracked mismatch pending',
      bodyMarkdown: '# Untracked mismatch pending\n\nThis row must remain queued when verification fails.'
    }, config);
    const untrackedMismatchDb = getAppDb(untrackedMismatchRoot, config);
    untrackedMismatchDb.prepare(
      `UPDATE wiki_vector_state
       SET requires_full_rebuild = 1,
           reason = 'vector_table_identity_untracked',
           generation = generation + 1,
           indexed_table_name = ''
       WHERE id = 1`
    ).run();
    vectorPhysicalRowCount = 0;
    const upsertsBeforeMismatchRecovery = upsertCalls;
    const rejectedUntracked = await retryVectorSyncQueue(
      untrackedMismatchRoot,
      { limit: 1, batchSize: 1 },
      config
    );
    assert(rejectedUntracked.fullRebuildRequired === true,
      'physical mismatch must preserve the full rebuild requirement');
    assert(upsertCalls === upsertsBeforeMismatchRecovery,
      'physical mismatch must not write pending rows into an unverified table');
    assert(String(untrackedMismatchDb.prepare(
      'SELECT indexed_table_name FROM wiki_vector_state WHERE id = 1'
    ).get()?.indexed_table_name || '') === '', 'physical mismatch must not adopt the current table');
    const untrackedMismatchStats = {
      required: rejectedUntracked.fullRebuildRequired,
      upserts: upsertCalls - upsertsBeforeMismatchRecovery
    };

    resetVectorStats();
    const untrackedRevisionRoot = tempDataRoot('local-rag-wiki-vector-untracked-revision-mismatch');
    initWiki(untrackedRevisionRoot, config);
    const untrackedRevisionDoc = createWikiDoc(untrackedRevisionRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/untracked-revision-synced.md',
      title: 'Untracked revision synced',
      bodyMarkdown: '# Untracked revision synced\n\nIts indexed revision will be made stale.'
    }, config);
    const revisionSetup = await retryVectorSyncQueue(untrackedRevisionRoot, { limit: 1 }, config);
    assert(revisionSetup.ok && Number(revisionSetup.processed || 0) === 1,
      'untracked revision setup should index the first row');
    createWikiDoc(untrackedRevisionRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/untracked-revision-pending.md',
      title: 'Untracked revision pending',
      bodyMarkdown: '# Untracked revision pending\n\nThis row must wait for safe recovery.'
    }, config);
    const untrackedRevisionDb = getAppDb(untrackedRevisionRoot, config);
    untrackedRevisionDb.prepare(
      `UPDATE wiki_docs
       SET vector_indexed_revision = 0
       WHERE id = ?`
    ).run(untrackedRevisionDoc.id);
    untrackedRevisionDb.prepare(
      `UPDATE wiki_vector_state
       SET requires_full_rebuild = 1,
           reason = 'vector_table_identity_untracked',
           generation = generation + 1,
           indexed_table_name = ''
       WHERE id = 1`
    ).run();
    const upsertsBeforeRevisionRecovery = upsertCalls;
    const rejectedRevisionRecovery = await retryVectorSyncQueue(
      untrackedRevisionRoot,
      { limit: 1, batchSize: 1 },
      config
    );
    assert(rejectedRevisionRecovery.fullRebuildRequired === true,
      'untracked identity with a stale synced revision must require a full rebuild');
    assert(upsertCalls === upsertsBeforeRevisionRecovery,
      'stale synced revision must prevent pending writes before identity recovery');
    assert(String(untrackedRevisionDb.prepare(
      'SELECT indexed_table_name FROM wiki_vector_state WHERE id = 1'
    ).get()?.indexed_table_name || '') === '', 'stale synced revision must not adopt the current table');
    const untrackedRevisionStats = {
      required: rejectedRevisionRecovery.fullRebuildRequired,
      upserts: upsertCalls - upsertsBeforeRevisionRecovery
    };

    resetVectorStats();
    assert(typeof setBackgroundVectorDrainRunner === 'function',
      'background vector drain runner setter must be exported');
    assert(typeof stopBackgroundVectorDrains === 'function',
      'background vector drain stop API must be exported');
    const missingRunnerRoot = tempDataRoot('local-rag-wiki-vector-background-runner-missing');
    initWiki(missingRunnerRoot, config);
    createWikiDoc(missingRunnerRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/background-runner-missing.md',
      title: 'Background runner missing',
      bodyMarkdown: '# Background runner missing\n\nThe main process must leave this queue row untouched.'
    }, config);
    const backgroundStopConfig = {
      wiki: {
        ...config.wiki,
        vectorSyncMode: 'after_commit',
        vectorSyncBatchSize: 1
      }
    };
    setBackgroundVectorDrainRunner(null);
    const missingRunnerScheduled = scheduleVectorSyncDrain(missingRunnerRoot, {
      limit: 1,
      batchSize: 1,
      delayMs: 0
    }, backgroundStopConfig);
    assert(missingRunnerScheduled.scheduled === true,
      'missing process runner should preserve background scheduling state');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const missingRunnerStats = wikiStats(missingRunnerRoot, config);
    assert(upsertCalls === 0,
      `missing process runner must not fall back to inline vector writes, got ${upsertCalls}`);
    assert(Number(missingRunnerStats.vectorQueue?.total || 0) === 1,
      'missing process runner should leave the durable queue row pending');
    await stopBackgroundVectorDrains(missingRunnerRoot, backgroundStopConfig);

    let backgroundRunnerCalls = 0;
    let backgroundRunnerSignal: AbortSignal | null = null;
    setBackgroundVectorDrainRunner((runnerDataRoot, runnerInput, runnerConfig, options) => {
      backgroundRunnerCalls += 1;
      backgroundRunnerSignal = options?.signal || null;
      assert(backgroundRunnerSignal instanceof AbortSignal,
        'background runner should receive an AbortSignal');
      return retryVectorSyncQueue(runnerDataRoot, {
        ...runnerInput,
        shouldCancel: () => backgroundRunnerSignal?.aborted === true
      }, runnerConfig);
    });
    const backgroundStopRoot = tempDataRoot('local-rag-wiki-vector-background-stop');
    initWiki(backgroundStopRoot, config);
    for (let index = 0; index < 3; index += 1) {
      createWikiDoc(backgroundStopRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/background-stop-${index}.md`,
        title: `Background stop ${index}`,
        bodyMarkdown: `# Background stop ${index}\n\nShutdown should stop after the active batch.`
      }, config);
    }
    let releaseActiveUpsert;
    const activeUpsertGate = new Promise((resolve) => {
      releaseActiveUpsert = resolve;
    });
    let activeUpsertStarted = false;
    onUpsert = async () => {
      if (activeUpsertStarted) return;
      activeUpsertStarted = true;
      await activeUpsertGate;
    };
    const backgroundScheduled = scheduleVectorSyncDrain(backgroundStopRoot, {
      limit: 3,
      batchSize: 1,
      delayMs: 0
    }, backgroundStopConfig);
    assert(backgroundScheduled.scheduled === true, 'background drain should be scheduled before shutdown');
    await waitFor(() => activeUpsertStarted);
    const backgroundStopPromise = stopBackgroundVectorDrains(backgroundStopRoot, backgroundStopConfig);
    releaseActiveUpsert();
    const backgroundStopped = await backgroundStopPromise;
    const backgroundStopStats = wikiStats(backgroundStopRoot, config);
    assert(backgroundStopped.ok && backgroundStopped.stopped === true,
      `active background drain should stop cleanly: ${JSON.stringify(backgroundStopped)}`);
    assert(backgroundRunnerCalls === 1,
      `background scheduler should delegate exactly one command, got ${backgroundRunnerCalls}`);
    assert(backgroundRunnerSignal?.aborted === true,
      'stopping a background drain should abort the delegated command');
    assert(upsertCalls === 1, `shutdown should finish only the active batch, got ${upsertCalls} writes`);
    assert(Number(backgroundStopStats.vectorQueue?.total || 0) === 2,
      `shutdown should leave two later rows queued, got ${backgroundStopStats.vectorQueue?.total}`);
    assert(Number(backgroundStopStats.vectorQueue?.staged || 0) === 0,
      'shutdown should finalize the active batch before returning');
    const scheduleAfterStop = scheduleVectorSyncDrain(backgroundStopRoot, {
      limit: 2,
      batchSize: 1,
      delayMs: 0
    }, backgroundStopConfig);
    assert(scheduleAfterStop.scheduled === false,
      'a stopped drain state must reject scheduling during process shutdown');
    assert(scheduleAfterStop.reason === 'background_vector_sync_stopping',
      `unexpected stopped scheduling reason: ${scheduleAfterStop.reason}`);
    const backgroundStopSummary = {
      upsertCalls,
      remaining: backgroundStopStats.vectorQueue.total,
      stoppedReason: scheduleAfterStop.reason
    };
    setBackgroundVectorDrainRunner(null);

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

    const disabledRebuildRoot = tempDataRoot('local-rag-wiki-vector-disabled-rebuild-transaction');
    initWiki(disabledRebuildRoot, config);
    for (let index = 0; index < 2; index += 1) {
      createWikiDoc(disabledRebuildRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/disabled-rebuild-${index}.md`,
        title: `Disabled rebuild ${index}`,
        bodyMarkdown: `# Disabled rebuild ${index}\n\nCleanup should be transactional.`
      }, config);
    }
    const disabledRebuildDb = getAppDb(disabledRebuildRoot, config);
    disabledRebuildDb.exec(
      `CREATE TRIGGER fail_disabled_rebuild_status
       BEFORE UPDATE OF vector_status ON wiki_docs
       WHEN NEW.vector_status = 'skipped'
       BEGIN
         SELECT RAISE(ABORT, 'forced_disabled_rebuild_failure');
       END`
    );
    let disabledRebuildError = '';
    try {
      await rebuildVectorIndex(disabledRebuildRoot, {}, disabledConfig);
    } catch (err) {
      disabledRebuildError = String(err?.message || err || '');
    }
    assert(disabledRebuildError.includes('forced_disabled_rebuild_failure'), `expected disabled rebuild failure, got ${disabledRebuildError}`);
    assert(Number(disabledRebuildDb.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0) === 2,
      'disabled rebuild rollback should preserve queued rows');
    disabledRebuildDb.exec('DROP TRIGGER fail_disabled_rebuild_status');
    const disabledRebuild = await rebuildVectorIndex(disabledRebuildRoot, {}, disabledConfig);
    assert(disabledRebuild.ok && Number(disabledRebuild.skipped || 0) === 2, 'disabled rebuild retry should skip both docs');
    assert(Number(disabledRebuildDb.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0) === 0,
      'disabled rebuild retry should clear the queue');
    const disabledRebuildStats = { rollbackPreserved: 2, skipped: disabledRebuild.skipped };

    resetVectorStats();
    const disabledMutationRoot = tempDataRoot('local-rag-wiki-vector-disabled-mutation-dirty-state');
    initWiki(disabledMutationRoot, config);
    const disabledMutationOldDoc = createWikiDoc(disabledMutationRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/disabled-mutation-old.md',
      title: 'Disabled mutation old',
      bodyMarkdown: '# Disabled mutation old\n\nThis row exists in the old vector table.'
    }, config);
    const disabledMutationInitial = await retryVectorSyncQueue(disabledMutationRoot, { limit: 1 }, config);
    assert(disabledMutationInitial.ok && Number(disabledMutationInitial.processed || 0) === 1,
      'disabled mutation setup should index the old doc');
    deleteWikiDoc(disabledMutationRoot, disabledMutationOldDoc.id, disabledConfig);
    const dirtyAfterDelete = wikiStats(disabledMutationRoot, config).vectorReindex;
    assert(dirtyAfterDelete.fullRebuildRequired === true,
      `disabled delete should persist full rebuild state: ${JSON.stringify(dirtyAfterDelete)}`);
    assert(dirtyAfterDelete.reasons.includes('embedding_disabled_write'),
      `disabled delete reason should be exposed: ${JSON.stringify(dirtyAfterDelete.reasons)}`);
    createWikiDoc(disabledMutationRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/disabled-mutation-new.md',
      title: 'Disabled mutation new',
      bodyMarkdown: '# Disabled mutation new\n\nA later active doc must not hide the dirty vector state.'
    }, config);
    const requiredRepair = await rebuildVectorIndex(disabledMutationRoot, {}, config);
    assert(requiredRepair.ok && requiredRepair.fullRebuildRequired === true,
      'repair should expose the durable explicit-full-rebuild requirement');
    assert(requiredRepair.reasons.includes('embedding_disabled_write'),
      `repair should preserve the dirty-state reason: ${JSON.stringify(requiredRepair.reasons)}`);
    const upsertsBeforeExplicitFull = upsertCalls;
    const explicitFull = await rebuildVectorIndex(disabledMutationRoot, { forceFullRebuild: true }, config);
    assert(explicitFull.ok && Number(explicitFull.processed || 0) === 1,
      `explicit full rebuild should index the remaining active doc: ${JSON.stringify(explicitFull.errors || [])}`);
    assert(upsertCalls === upsertsBeforeExplicitFull + 1,
      'only the explicit full rebuild should resume physical writes');
    const cleanAfterExplicitFull = wikiStats(disabledMutationRoot, config).vectorReindex;
    assert(cleanAfterExplicitFull.fullRebuildRequired === false,
      `successful explicit full rebuild should clear dirty state: ${JSON.stringify(cleanAfterExplicitFull)}`);
    const disabledMutationStats = {
      dirtyReason: dirtyAfterDelete.rebuildState?.reason,
      repairRequired: requiredRepair.fullRebuildRequired,
      cleared: !cleanAfterExplicitFull.fullRebuildRequired
    };

    console.log(JSON.stringify({
      ok: true,
      openAi: openAiStats,
      localTransformers: localStats,
      resetFailureDurability: resetFailureStats,
      fullClearGenerationRace: clearRaceStats,
      missingTablePreflight: missingPreflightStats,
      relatedChunkDedupe: relatedChunkStats,
      statusFailure: statusFailureStats,
      deleteStatusFailure: deleteStatusFailureStats,
      inactiveDeleteFinalize: inactiveDeleteStats,
      concurrentRequeue: raceStats,
      singleBatchPostStageRace: singleBatchPostStageStats,
      appendOnlyMultiBatchRace: multiBatchRaceStats,
      disabledMidCommitRace: disabledMidCommitStats,
      finalizeFailure: finalizeFailureStats,
      transientSupportRecovery: unavailableRecoveryStats,
      finalizeMissingTable: missingFinalizeStats,
      finalizeTableMismatch: mismatchStats,
      partialSuccessIdentity: partialSuccessStats,
      untrackedIdentityRecovery: untrackedRecoveryStats,
      untrackedIdentityMismatch: untrackedMismatchStats,
      untrackedRevisionMismatch: untrackedRevisionStats,
      backgroundDrainStop: backgroundStopSummary,
      embeddingDisabled: disabledStats,
      embeddingDisabledRebuild: disabledRebuildStats,
      embeddingDisabledMutationState: disabledMutationStats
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
