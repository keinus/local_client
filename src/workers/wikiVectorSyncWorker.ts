const { parentPort, workerData } = require('node:worker_threads');
const { normalizeError } = require('../errors');
const {
  localEmbeddingRuntimeStatusKey,
  setLocalEmbeddingRunner,
  setLocalEmbeddingRuntimeStatusProvider
} = require('../wikiVectorStore');
const { createWorkerCancelTracker } = require('./workerCancel');

const embeddingRpcPending = new Map();
const embeddingRuntimeStatusByKey = new Map();
let embeddingRpcSeq = 0;

function sanitizeEmbeddingOptions(options: any = {}) {
  const out: any = {};
  const source = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'function') continue;
    out[key] = value;
  }
  return out;
}

function embeddingPriority(options: any = {}) {
  const raw = String(options.priority || '').trim().toLowerCase();
  if (['probe', 'query', 'index'].includes(raw)) return raw;
  const inputType = String(options.inputType || options.input_type || '').trim().toLowerCase();
  return inputType === 'query' ? 'query' : 'index';
}

function embeddingTimeoutMs(config: any = {}) {
  const raw = Number(config?.timeoutMs || 60000);
  if (!Number.isFinite(raw) || raw <= 0) return 60000;
  return Math.max(1000, Math.min(10 * 60 * 1000, Math.floor(raw)));
}

function handleEmbeddingRpcMessage(msg: any = {}) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type !== 'embedding_response' && msg.type !== 'embedding_error') return;
  const requestId = String(msg.requestId || '');
  const pending = embeddingRpcPending.get(requestId);
  if (!pending) return;
  embeddingRpcPending.delete(requestId);
  if (pending.timer) clearTimeout(pending.timer);
  if (msg.type === 'embedding_response') {
    if (msg.runtimeStatus && typeof msg.runtimeStatus === 'object') {
      embeddingRuntimeStatusByKey.set(pending.statusKey, {
        runtimeDevice: String(msg.runtimeStatus.runtimeDevice || ''),
        fallbackReason: String(msg.runtimeStatus.fallbackReason || '')
      });
    }
    pending.resolve(Array.isArray(msg.vectors) ? msg.vectors : []);
    return;
  }
  const e = normalizeError(msg.error, 'embedding_parent_rpc_failed');
  pending.reject(new Error(`${e.code}:${e.message}`));
}

function parentPortEmbeddingRunner(texts, config: any = {}, options: any = {}) {
  if (!parentPort) throw new Error('embedding_parent_port_unavailable');
  const requestId = `vector_embedding_${++embeddingRpcSeq}`;
  const cleanOptions = sanitizeEmbeddingOptions(options);
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  return new Promise((resolve, reject) => {
    const statusKey = localEmbeddingRuntimeStatusKey(config);
    const timer = setTimeout(() => {
      embeddingRpcPending.delete(requestId);
      reject(new Error('embedding_parent_rpc_timeout'));
    }, embeddingTimeoutMs(config));
    embeddingRpcPending.set(requestId, { resolve, reject, timer, statusKey });
    parentPort.postMessage({
      type: 'embedding_request',
      requestId,
      texts: cleanTexts,
      config,
      options: cleanOptions,
      priority: embeddingPriority(cleanOptions)
    });
  });
}

function installParentEmbeddingRpc() {
  setLocalEmbeddingRunner(parentPortEmbeddingRunner);
  setLocalEmbeddingRuntimeStatusProvider((config) => embeddingRuntimeStatusByKey.get(localEmbeddingRuntimeStatusKey(config)) || null);
  parentPort?.on('message', handleEmbeddingRpcMessage);
}

installParentEmbeddingRpc();

const { retryVectorSyncQueue, rebuildVectorIndex } = require('../wikiStore');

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
        limit: positiveInt(payload.limit, 1),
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
