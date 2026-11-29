const { EventEmitter } = require('node:events');
const { normalizeError } = require('../errors');
const { optimizeWikiSearchIndex } = require('../wikiSearchStore');
const { prewarmEmbeddingHost } = require('../embeddingHost');
const { runWikiSearchProjectionProcess } = require('../wikiSearchProjectionHost');
const { wikiStats } = require('../wikiStore');
const { asObject, asPositiveInt, asString, hasPayloadKey } = require('./payload');

const WIKI_SEARCH_PROJECTION_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const WIKI_SEARCH_PROJECTION_OVERALL_TIMEOUT_MS = 24 * 60 * 60 * 1000;

function startWikiSearchProjectionProcess(jobData, onMessage, onError, onExit) {
  const emitter: any = new EventEmitter();
  const controller = new AbortController();
  let settled = false;
  let finishCompletion;
  const completion = new Promise((resolve) => {
    finishCompletion = resolve;
  });
  emitter.on('message', onMessage);
  emitter.on('error', onError);
  emitter.on('exit', onExit);
  emitter.postMessage = (message) => {
    if (message?.type === 'cancel' && !controller.signal.aborted) {
      controller.abort('job_canceled');
    }
  };
  emitter.terminate = async () => {
    if (!controller.signal.aborted) controller.abort('job_canceled');
    await completion;
    return 0;
  };
  emitter.unref = () => emitter;
  setImmediate(async () => {
    try {
      const payload = jobData && typeof jobData === 'object' ? jobData : {};
      const result = await runWikiSearchProjectionProcess(
        String(payload.dataRoot || ''),
        payload,
        payload.wikiConfig || {},
        {
          signal: controller.signal,
          keepAlive: true,
          idleTimeoutMs: WIKI_SEARCH_PROJECTION_IDLE_TIMEOUT_MS,
          overallTimeoutMs: WIKI_SEARCH_PROJECTION_OVERALL_TIMEOUT_MS,
          onStatus: (status) => emitter.emit('message', status)
        }
      );
      emitter.emit('message', { type: 'result', result });
    } catch (err) {
      emitter.emit('message', {
        type: 'error',
        error: normalizeError(err, 'wiki_search_projection_process_failed')
      });
    } finally {
      if (!settled) {
        settled = true;
        emitter.emit('exit', controller.signal.aborted ? 1 : 0);
        finishCompletion();
      }
    }
  });
  return emitter;
}

function runWikiSearchProjectionOnce(payload: any = {}, options: any = {}) {
  return runWikiSearchProjectionProcess(
    String(payload.dataRoot || ''),
    payload,
    payload.wikiConfig || {},
    {
      signal: options.signal,
      keepAlive: true,
      idleTimeoutMs: WIKI_SEARCH_PROJECTION_IDLE_TIMEOUT_MS,
      overallTimeoutMs: WIKI_SEARCH_PROJECTION_OVERALL_TIMEOUT_MS,
      onStatus: options.onStatus
    }
  );
}

function registerSearchJobIpc({
  ipcMain,
  dataRoot,
  getAppliedConfig,
  ensureWikiInitialized,
  searchProjectionWorkerCoordinator,
  startManagedWorkerJob,
  startManagedInlineJob,
  applyDetailedWorkerStatus
}) {
  function wikiSearchProjectionConfig(configValue: any = null) {
    const cfg = configValue && typeof configValue === 'object' ? configValue : getAppliedConfig()?.wiki || {};
    return {
      ...(cfg.wiki && typeof cfg.wiki === 'object' ? cfg.wiki : cfg),
      databaseMode: 'file'
    };
  }

  function wikiSearchProjectionBatchSize(configValue: any = null, input: any = {}) {
    const cfg = wikiSearchProjectionConfig(configValue);
    const value = Number(input.batchSize ?? input.batch_size ?? cfg.searchProjectionBatchSize ?? 64);
    return Math.max(1, Math.min(256, Number.isFinite(value) ? Math.floor(value) : 64));
  }

  ipcMain.handle('wiki:prewarm-embedding', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    if (typeof prewarmEmbeddingHost !== 'function') {
      return { ok: false, skipped: true, reason: 'embedding_host_prewarm_unavailable', warmed: false };
    }
    return prewarmEmbeddingHost(wikiSearchProjectionConfig(), {
      force: p.force === true,
      timeoutMs: asPositiveInt(p, 'timeoutMs', 60000, 10 * 60 * 1000)
    });
  });

  const retryWikiSearchSyncHandler = async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 1, 256)
      : 0;
    return searchProjectionWorkerCoordinator.run((appliedConfig) => runWikiSearchProjectionOnce({
      mode: 'retry',
      dataRoot,
      wikiConfig: wikiSearchProjectionConfig(appliedConfig),
      limit: asPositiveInt(p, 'limit', 1000, 1000),
      ...(batchSize ? { batchSize } : {}),
      preferDocId: asString(p, 'preferDocId', '', 128).trim() || asString(p, 'docId', '', 128).trim(),
      progressTotal: asPositiveInt(p, 'limit', 1000, 1000)
    }));
  };
  ipcMain.handle('wiki:retry-search-sync', retryWikiSearchSyncHandler);

  const rebuildWikiSearchIndexHandler = async (_event, payload) => {
    ensureWikiInitialized();
    const p = asObject(payload);
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 64, 256)
      : 0;
    return searchProjectionWorkerCoordinator.run((appliedConfig) => runWikiSearchProjectionOnce({
      mode: 'rebuild',
      dataRoot,
      wikiConfig: wikiSearchProjectionConfig(appliedConfig),
      ...(batchSize ? { batchSize } : {}),
      executionMode: String(p.executionMode || p.execution_mode || '').toLowerCase() === 'throughput'
        ? 'throughput'
        : 'balanced',
      forceFullRebuild: p.forceFullRebuild === true || p.force_full_rebuild === true,
      progressIntervalMs: 500
    }));
  };
  ipcMain.handle('wiki:rebuild-search-index', rebuildWikiSearchIndexHandler);

  async function claimSearchWorker(start) {
    const coordination = await searchProjectionWorkerCoordinator.begin();
    try {
      return start(coordination);
    } catch (err) {
      coordination.finalize();
      throw err;
    }
  }

  function startSearchWorkerJob(coordination, options) {
    return startManagedWorkerJob({
      ...options,
      startWorker: startWikiSearchProjectionProcess,
      onStatus: applyDetailedWorkerStatus,
      completedExtras: (result) => ({
        phase: 'completed',
        progress: result?.progress || null,
        stats: {
          processed: Number(result?.processed || 0),
          failed: Number(result?.failed || 0),
          skipped: Number(result?.skipped || 0),
          remaining: Number(result?.remaining || 0)
        }
      }),
      canceledExtras: () => ({
        phase: 'canceled'
      }),
      failedExtras: (_result, msg) => ({
        phase: 'failed',
        meta: {
          error: msg?.error && msg.error.message ? msg.error.message : String(msg?.error || '')
        }
      }),
      onFinalize: coordination.finalize,
      errorCode: `${options.kind}_failed`,
      workerErrorFallback: `${options.kind}_worker_error`,
      exitFallback: `${options.kind}_worker_exited_without_result`
    });
  }

  const startWikiSearchDrainHandler = async () => {
    ensureWikiInitialized();
    return claimSearchWorker((coordination) => {
      const stats = wikiStats(dataRoot, coordination.appliedConfig);
      const queueTotal = Math.max(0, Math.floor(Number(stats?.searchPending || 0)));
      if (queueTotal <= 0) {
        coordination.finalize();
        return { ok: true, skipped: true, reason: 'queue_empty', job_id: '' };
      }
      const batchSize = wikiSearchProjectionBatchSize(coordination.appliedConfig);
      return startSearchWorkerJob(coordination, {
        kind: 'wiki_search_drain',
        payload: {
          kind: 'wiki_search_drain',
          limit: queueTotal,
          batchSize
        },
        initialStatus: 'running',
        initialExtras: {
          phase: 'queued',
          progress: { current: 0, total: queueTotal, unit: 'docs', batchSize },
          stats: { processed: 0, failed: 0, skipped: 0, remaining: queueTotal }
        },
        workerData: (jobId) => ({
          mode: 'drain',
          dataRoot,
          wikiConfig: wikiSearchProjectionConfig(coordination.appliedConfig),
          jobId,
          limit: queueTotal,
          batchSize,
          progressTotal: queueTotal,
          progressIntervalMs: 500
        })
      });
    });
  };
  ipcMain.handle('job:start-wiki-search-drain', startWikiSearchDrainHandler);

  const startWikiSearchRebuildHandler = async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 64, 256)
      : 0;
    const jobPayload: any = {
      kind: 'wiki_search_rebuild',
      batchSize: batchSize || undefined,
      executionMode: String(p.executionMode || p.execution_mode || '').toLowerCase() === 'throughput'
        ? 'throughput'
        : 'balanced',
      forceFullRebuild: p.forceFullRebuild === true || p.force_full_rebuild === true
    };
    return claimSearchWorker((coordination) => {
      return startSearchWorkerJob(coordination, {
        kind: 'wiki_search_rebuild',
        payload: jobPayload,
        initialStatus: 'running',
        initialExtras: {
          phase: 'queued',
          progress: { current: 0, total: 0, unit: 'docs' },
          stats: { processed: 0, failed: 0, skipped: 0, remaining: 0 }
        },
        workerData: (jobId) => ({
          mode: 'rebuild',
          dataRoot,
          wikiConfig: wikiSearchProjectionConfig(coordination.appliedConfig),
          jobId,
          ...(batchSize ? { batchSize } : {}),
          executionMode: jobPayload.executionMode,
          forceFullRebuild: jobPayload.forceFullRebuild,
          progressIntervalMs: 500
        })
      });
    });
  };
  ipcMain.handle('job:start-wiki-search-rebuild', startWikiSearchRebuildHandler);

  ipcMain.handle('job:start-wiki-search-optimize', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return startManagedInlineJob({
      kind: 'wiki_search_optimize',
      payload: { cleanup: p.cleanup !== false },
      initialExtras: { phase: 'optimizing' },
      run: () => optimizeWikiSearchIndex(dataRoot, getAppliedConfig(), { cleanup: p.cleanup !== false }),
      completedExtras: (result) => ({
        phase: 'completed',
        stats: {
          generation: Number(result?.generation || 0),
          dropped: Number(result?.cleanup?.dropped?.length || 0)
        }
      }),
      canceledExtras: { phase: 'canceled' },
      failedExtras: { phase: 'failed' },
      errorCode: 'wiki_search_optimize_failed'
    });
  });
}

module.exports = { registerSearchJobIpc };
