const wikiStore = require('./wikiStore');
const { retrySearchIndexQueue, rebuildWikiSearchIndex } = wikiStore;

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function positiveInt(value, fallback, maxValue = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(maxValue, Math.floor(n)));
}

function wikiConfigFromPayload(payload) {
  return {
    ...asObject(payload.wikiConfig),
    databaseMode: 'file'
  };
}

function progressStats(progress: any = {}) {
  return {
    processed: Number(progress.processed || 0),
    failed: Number(progress.failed || 0),
    skipped: Number(progress.skipped || 0),
    remaining: Number(progress.remaining || 0)
  };
}

function createProgressEmitter(onStatus, minIntervalMs = 500) {
  let lastAt = 0;
  let lastPhase = '';
  return (progress: any = {}) => {
    const now = Date.now();
    const phase = String(progress.phase || 'syncing');
    const terminal = ['completed', 'failed', 'canceled'].includes(phase);
    const phaseChanged = phase !== lastPhase;
    if (!terminal && !phaseChanged && now - lastAt < minIntervalMs) return;
    lastAt = now;
    lastPhase = phase;
    onStatus?.({
      type: 'status',
      status: 'running',
      phase,
      progress,
      stats: progressStats(progress)
    });
  };
}

async function runWikiSearchSyncTask(payloadValue: any = {}, options: any = {}) {
  const payload = asObject(payloadValue);
  const mode = String(payload.mode || 'retry');
  const dataRoot = String(payload.dataRoot || '');
  const wikiConfig = wikiConfigFromPayload(payload);
  const shouldCancel = typeof options.shouldCancel === 'function'
    ? options.shouldCancel
    : () => false;
  const onStatus = typeof options.onStatus === 'function'
    ? options.onStatus
    : () => {};
  const emitProgress = createProgressEmitter(
    onStatus,
    positiveInt(payload.progressIntervalMs, 500, 10000)
  );

  if (shouldCancel()) {
    const err: any = new Error('job_canceled');
    err.code = 'job_canceled';
    throw err;
  }

  onStatus({
    type: 'status',
    status: 'running',
    phase: mode === 'rebuild' ? 'queued' : 'syncing',
    progress: {
      current: 0,
      total: Number(payload.progressTotal || payload.limit || 0),
      unit: 'docs'
    },
    stats: {
      processed: 0,
      failed: 0,
      skipped: 0,
      remaining: Number(payload.progressTotal || payload.limit || 0)
    }
  });

  const commonInput = {
    ...(payload.batchSize ? { batchSize: positiveInt(payload.batchSize, 1, 256) } : {}),
    executionMode: String(payload.executionMode || payload.execution_mode || '').toLowerCase() === 'throughput'
      ? 'throughput'
      : 'balanced',
    ...(payload.embeddingBatchSize ? {
      embeddingBatchSize: positiveInt(payload.embeddingBatchSize, 1, 32)
    } : {}),
    ...(payload.writeBatchSize ? {
      writeBatchSize: positiveInt(payload.writeBatchSize, 128, 10000)
    } : {}),
    onProgress: emitProgress,
    shouldCancel
  };

  const result = mode === 'rebuild' || mode === 'repair'
    ? await rebuildWikiSearchIndex(dataRoot, {
        ...commonInput,
        forceFullRebuild: payload.forceFullRebuild === true || payload.force_full_rebuild === true,
        mode
      }, wikiConfig)
    : await retrySearchIndexQueue(dataRoot, {
        ...commonInput,
        limit: positiveInt(payload.limit, 1),
        preferDocId: String(payload.preferDocId || payload.docId || '').trim(),
        progressTotal: Number(payload.progressTotal || payload.limit || 0)
      }, wikiConfig);

  return {
    ...result,
    ...(payload.jobId ? { job_id: String(payload.jobId) } : {})
  };
}

module.exports = {
  runWikiSearchSyncTask
};
