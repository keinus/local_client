const { parentPort, workerData } = require('node:worker_threads');
const { retryVectorSyncQueue, rebuildVectorIndex } = require('../wikiStore');
const { normalizeError } = require('../errors');
const { createWorkerCancelTracker } = require('./workerCancel');

const shouldCancel = createWorkerCancelTracker(parentPort, workerData);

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

function createProgressEmitter(minIntervalMs = 500) {
  let lastAt = 0;
  return (progress: any = {}) => {
    const now = Date.now();
    const phase = String(progress.phase || 'syncing');
    const terminal = ['completed', 'failed', 'canceled'].includes(phase);
    if (!terminal && now - lastAt < minIntervalMs) return;
    lastAt = now;
    parentPort?.postMessage({
      type: 'status',
      status: 'running',
      phase,
      progress,
      stats: progressStats(progress)
    });
  };
}

async function main() {
  const payload = asObject(workerData);
  const mode = String(payload.mode || 'retry');
  const dataRoot = String(payload.dataRoot || '');
  const wikiConfig = wikiConfigFromPayload(payload);
  const emitProgress = createProgressEmitter(positiveInt(payload.progressIntervalMs, 500, 10000));

  if (shouldCancel()) {
    const err = new Error('job_canceled');
    (err as any).code = 'job_canceled';
    throw err;
  }

  parentPort?.postMessage({
    type: 'status',
    status: 'running',
    phase: mode === 'rebuild' ? 'queued' : 'syncing',
    progress: { current: 0, total: Number(payload.progressTotal || payload.limit || 0), unit: 'docs' },
    stats: { processed: 0, failed: 0, skipped: 0, remaining: Number(payload.progressTotal || payload.limit || 0) }
  });

  const commonInput = {
    ...(payload.batchSize ? { batchSize: positiveInt(payload.batchSize, 1, 256) } : {}),
    onProgress: emitProgress,
    shouldCancel
  };

  const result = mode === 'rebuild' || mode === 'repair'
    ? await rebuildVectorIndex(dataRoot, {
        ...commonInput,
        forceFullRebuild: payload.forceFullRebuild === true || payload.force_full_rebuild === true,
        mode
      }, wikiConfig)
    : await retryVectorSyncQueue(dataRoot, {
        ...commonInput,
        limit: positiveInt(payload.limit, 1, 1000),
        preferDocId: String(payload.preferDocId || payload.docId || '').trim(),
        progressTotal: Number(payload.progressTotal || payload.limit || 0)
      }, wikiConfig);

  parentPort?.postMessage({
    type: 'result',
    result: {
      ...result,
      ...(payload.jobId ? { job_id: String(payload.jobId) } : {})
    }
  });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'wiki_vector_sync_worker_failed') });
});
