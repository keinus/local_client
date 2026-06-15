const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { normalizeError } = require('./errors');
const {
  localEmbeddingRuntimeStatusKey,
  setLocalEmbeddingRunner,
  setLocalEmbeddingRuntimeStatusProvider
} = require('./wikiVectorStore');

const DEFAULT_EMBEDDING_TIMEOUT_MS = 60000;
const MAX_EMBEDDING_TIMEOUT_MS = 10 * 60 * 1000;
const PRIORITY_RANK = new Map([
  ['probe', 0],
  ['query', 1],
  ['index', 2],
  ['default', 3]
]);

let installed = false;
let workerState: any = null;
let activeRequest: any = null;
let requestSeq = 0;
const queue: any[] = [];
const runtimeStatusByKey = new Map();

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizePriority(value, options: any = {}) {
  const raw = String(value || options.priority || '').trim().toLowerCase();
  if (PRIORITY_RANK.has(raw)) return raw;
  const inputType = String(options.inputType || options.input_type || '').trim().toLowerCase();
  return inputType === 'query' ? 'query' : 'index';
}

function priorityRank(value) {
  return PRIORITY_RANK.get(String(value || 'default')) ?? PRIORITY_RANK.get('default');
}

function plainClone(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

function sanitizeOptions(options: any = {}) {
  const out: any = {};
  for (const [key, value] of Object.entries(asObject(options))) {
    if (typeof value === 'function') continue;
    out[key] = value;
  }
  return out;
}

function embeddingTimeoutMs(config: any = {}, options: any = {}) {
  const raw = Number(options.timeoutMs || config.timeoutMs || DEFAULT_EMBEDDING_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_EMBEDDING_TIMEOUT_MS;
  return Math.max(1000, Math.min(MAX_EMBEDDING_TIMEOUT_MS, Math.floor(raw)));
}

function rememberRuntimeStatus(config, runtimeStatus: any = {}, statusKey = '') {
  const key = String(statusKey || localEmbeddingRuntimeStatusKey(config) || '');
  if (!key) return null;
  const status = {
    runtimeDevice: String(runtimeStatus.runtimeDevice || ''),
    fallbackReason: String(runtimeStatus.fallbackReason || '')
  };
  runtimeStatusByKey.set(key, status);
  return status;
}

function getEmbeddingHostRuntimeStatus(config: any = {}) {
  const key = localEmbeddingRuntimeStatusKey(config);
  return runtimeStatusByKey.get(key) || null;
}

function rejectRequest(request, err) {
  if (!request) return;
  if (request.timer) clearTimeout(request.timer);
  request.reject(err);
}

function rejectActiveAndQueued(err) {
  const error = err instanceof Error ? err : new Error(String(err || 'embedding_worker_failed'));
  if (activeRequest) {
    const current = activeRequest;
    activeRequest = null;
    rejectRequest(current, error);
  }
  while (queue.length) {
    rejectRequest(queue.shift(), error);
  }
}

function terminateWorkerState(state) {
  if (!state?.worker) return;
  try {
    void state.worker.terminate();
  } catch {
    // Ignore terminate races.
  }
}

function failWorker(err) {
  const state = workerState;
  workerState = null;
  terminateWorkerState(state);
  rejectActiveAndQueued(err);
}

function handleWorkerMessage(state, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'ready') return;
  const current = activeRequest;
  if (!current || String(msg.requestId || '') !== current.id) return;
  if (current.timer) clearTimeout(current.timer);
  activeRequest = null;
  if (msg.type === 'embedded') {
    rememberRuntimeStatus(current.config, msg.runtimeStatus || {}, msg.statusKey || '');
    current.resolve(msg.vectors || []);
    drainQueue();
    return;
  }
  if (msg.type === 'error') {
    const e = normalizeError(msg.error, 'embedding_worker_failed');
    current.reject(new Error(`${e.code}:${e.message}`));
    drainQueue();
    return;
  }
  current.reject(new Error('embedding_worker_unknown_message'));
  drainQueue();
}

function ensureWorker() {
  if (workerState?.worker) return workerState;
  const worker = new Worker(path.join(__dirname, 'workers', 'embeddingWorker.js'));
  const state: any = {
    worker,
    closing: false
  };
  workerState = state;
  worker.on('message', (msg) => handleWorkerMessage(state, msg));
  worker.on('error', (err) => {
    if (workerState === state) failWorker(new Error(err && err.message ? err.message : 'embedding_worker_error'));
  });
  worker.on('exit', (code) => {
    if (workerState !== state || state.closing) return;
    failWorker(new Error(`embedding_worker_exited_${code}`));
  });
  return state;
}

function drainQueue() {
  if (activeRequest || queue.length === 0) return;
  queue.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.seq - b.seq);
  const request = queue.shift();
  activeRequest = request;
  const state = ensureWorker();
  request.timer = setTimeout(() => {
    if (activeRequest !== request) return;
    failWorker(new Error('embedding_host_timeout'));
  }, request.timeoutMs);
  request.timer.unref?.();
  try {
    state.worker.postMessage({
      type: 'embed',
      requestId: request.id,
      texts: request.texts,
      config: request.config,
      options: request.options,
      priority: request.priority
    });
  } catch (err) {
    if (activeRequest === request) activeRequest = null;
    rejectRequest(request, new Error(err && err.message ? err.message : 'embedding_worker_post_failed'));
    drainQueue();
  }
}

function embedTextsWithHost(texts, config: any = {}, options: any = {}) {
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  const cleanConfig = plainClone(config);
  const cleanOptions = sanitizeOptions(options);
  const priority = normalizePriority(cleanOptions.priority, cleanOptions);
  return new Promise((resolve, reject) => {
    const request = {
      id: `embedding_${++requestSeq}`,
      seq: requestSeq,
      texts: cleanTexts,
      config: cleanConfig,
      options: cleanOptions,
      priority,
      timeoutMs: embeddingTimeoutMs(cleanConfig, cleanOptions),
      timer: null,
      resolve,
      reject
    };
    queue.push(request);
    drainQueue();
  });
}

function installEmbeddingHost() {
  if (installed) return;
  installed = true;
  setLocalEmbeddingRunner((texts, config, options) => embedTextsWithHost(texts, config, options));
  setLocalEmbeddingRuntimeStatusProvider((config) => getEmbeddingHostRuntimeStatus(config));
}

function resetEmbeddingHost(reason = 'embedding_host_reset') {
  const state = workerState;
  workerState = null;
  rejectActiveAndQueued(new Error(String(reason || 'embedding_host_reset')));
  runtimeStatusByKey.clear();
  if (state?.worker) {
    state.closing = true;
    try {
      state.worker.postMessage({ type: 'shutdown' });
    } catch {
      terminateWorkerState(state);
      return;
    }
    const timer = setTimeout(() => terminateWorkerState(state), 1500);
    timer.unref?.();
  }
}

async function closeEmbeddingHost() {
  const state = workerState;
  workerState = null;
  rejectActiveAndQueued(new Error('embedding_host_closed'));
  if (!state?.worker) return { ok: true, closed: false };
  state.closing = true;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      state.worker.off?.('exit', finish);
      state.worker.off?.('error', finish);
      resolve();
    };
    const timer = setTimeout(() => {
      terminateWorkerState(state);
      finish();
    }, 1500);
    timer.unref?.();
    state.worker.once?.('exit', finish);
    state.worker.once?.('error', finish);
    try {
      state.worker.postMessage({ type: 'shutdown' });
    } catch {
      terminateWorkerState(state);
      finish();
    }
  });
  return { ok: true, closed: true };
}

module.exports = {
  installEmbeddingHost,
  embedTextsWithHost,
  getEmbeddingHostRuntimeStatus,
  resetEmbeddingHost,
  closeEmbeddingHost
};
