const { performance } = require('node:perf_hooks');
const { normalizeError } = require('./errors');
const { startEmbeddingProcess } = require('./embeddingProcessLauncher');
const {
  localEmbeddingRuntimeStatusKey,
  setLocalEmbeddingRunner,
  setLocalEmbeddingRuntimeStatusProvider
} = require('./wikiVectorStore');

const DEFAULT_EMBEDDING_TIMEOUT_MS = 60000;
const MAX_EMBEDDING_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_EMBEDDING_TELEMETRY_HISTORY = 32;
const MAX_EMBEDDING_TELEMETRY_KEYS = 16;
const PRIORITY_RANK = new Map([
  ['probe', 0],
  ['query', 1],
  ['index', 2],
  ['default', 3]
]);

let installed = false;
let processState: any = null;
let activeRequest: any = null;
let requestSeq = 0;
const queue: any[] = [];
const idleWaiters = new Set<any>();
const runtimeStatusByKey = new Map();
const telemetryByKey = new Map();
const prewarmByKey = new Map();
let lastTelemetryKey = '';
let hostState = 'running';
let shutdownPromise: Promise<any> | null = null;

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

function cloneValue(value) {
  if (value == null) return value;
  return JSON.parse(JSON.stringify(value));
}

function roundedDurationMs(value, fallback: any = null) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 1000) / 1000;
}

function elapsedMs(startedAt, completedAt = performance.now()) {
  return roundedDurationMs(Number(completedAt) - Number(startedAt), 0);
}

function sanitizeOptions(options: any = {}) {
  const out: any = {};
  for (const [key, value] of Object.entries(asObject(options))) {
    if (key === 'signal') continue; // AbortSignal stays in the host, never IPC.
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

function telemetryStateFor(key) {
  if (!telemetryByKey.has(key)) {
    if (telemetryByKey.size >= MAX_EMBEDDING_TELEMETRY_KEYS) {
      telemetryByKey.delete(telemetryByKey.keys().next().value);
    }
    telemetryByKey.set(key, {
      requestCount: 0,
      completedCount: 0,
      failedCount: 0,
      coldStartCount: 0,
      totalQueueWaitMs: 0,
      totalHostMs: 0,
      totalWorkerRuntimeMs: 0,
      workerRuntimeSamples: 0,
      totalInferenceMs: 0,
      inferenceSamples: 0,
      totalColdStartRuntimeMs: 0,
      coldStartRuntimeSamples: 0,
      maxQueueWaitMs: 0,
      totalTexts: 0,
      totalTextsPerSecond: 0,
      throughputSamples: 0,
      last: null,
      recent: []
    });
  }
  return telemetryByKey.get(key);
}

function recordEmbeddingHostTelemetry(request, outcome, workerTimings: any = {}, error: any = null, statusKey = '') {
  if (!request || request.telemetryRecorded) return request?.telemetry || null;
  const completedAt = performance.now();
  const key = String(statusKey || request.statusKey || localEmbeddingRuntimeStatusKey(request.config) || 'default');
  const dispatchedAt = Number(request.dispatchedAt || 0);
  const queueWaitMs = dispatchedAt > 0
    ? elapsedMs(request.enqueuedAt, dispatchedAt)
    : elapsedMs(request.enqueuedAt, completedAt);
  const hostTotalMs = elapsedMs(request.enqueuedAt, completedAt);
  const workerRuntimeMs = roundedDurationMs(workerTimings.runtimeMs);
  const workerTotalMs = roundedDurationMs(workerTimings.workerTotalMs);
  const modelLoadMs = roundedDurationMs(workerTimings.modelLoadMs);
  const inferenceMs = roundedDurationMs(workerTimings.inferenceMs);
  const coldStartRuntimeMs = roundedDurationMs(workerTimings.coldStartRuntimeMs);
  const measuredWorkerMs = workerTotalMs == null ? workerRuntimeMs : workerTotalMs;
  const workerOverheadMs = workerRuntimeMs == null || workerTotalMs == null
    ? null
    : roundedDurationMs(Math.max(0, workerTotalMs - workerRuntimeMs), 0);
  const hostOverheadMs = measuredWorkerMs == null
    ? null
    : roundedDurationMs(Math.max(0, hostTotalMs - queueWaitMs - measuredWorkerMs), 0);
  const coldStartMeasured = workerTimings.coldStart === true || workerTimings.coldStart === false;
  const entry = {
    requestId: String(request.id || ''),
    kind: String(request.kind || 'embed'),
    priority: String(request.priority || 'default'),
    textCount: Array.isArray(request.texts) ? request.texts.length : 0,
    queueDepthAtEnqueue: Math.max(0, Number(request.queueDepthAtEnqueue || 0) || 0),
    queueWaitMs,
    hostTotalMs,
    hostOverheadMs,
    workerRuntimeMs,
    workerTotalMs,
    workerOverheadMs,
    modelLoadMs,
    inferenceMs,
    coldStartRuntimeMs,
    coldStart: coldStartMeasured ? workerTimings.coldStart === true : null,
    textsPerSecond: roundedDurationMs(workerTimings.textsPerSecond),
    outcome: String(outcome || 'unknown'),
    error: error ? String(error?.message || error).slice(0, 500) : ''
  };
  const state = telemetryStateFor(key);
  state.requestCount += 1;
  if (entry.outcome === 'completed') state.completedCount += 1;
  else state.failedCount += 1;
  if (entry.coldStart === true) state.coldStartCount += 1;
  state.totalQueueWaitMs += queueWaitMs;
  state.totalHostMs += hostTotalMs;
  state.maxQueueWaitMs = Math.max(state.maxQueueWaitMs, queueWaitMs);
  state.totalTexts += entry.textCount;
  if (entry.textsPerSecond != null) {
    state.totalTextsPerSecond += entry.textsPerSecond;
    state.throughputSamples += 1;
  }
  if (workerRuntimeMs != null) {
    state.totalWorkerRuntimeMs += workerRuntimeMs;
    state.workerRuntimeSamples += 1;
  }
  if (inferenceMs != null) {
    state.totalInferenceMs += inferenceMs;
    state.inferenceSamples += 1;
  }
  if (coldStartRuntimeMs != null) {
    state.totalColdStartRuntimeMs += coldStartRuntimeMs;
    state.coldStartRuntimeSamples += 1;
  }
  state.last = entry;
  state.recent.push(entry);
  if (state.recent.length > MAX_EMBEDDING_TELEMETRY_HISTORY) {
    state.recent.splice(0, state.recent.length - MAX_EMBEDDING_TELEMETRY_HISTORY);
  }
  request.telemetryRecorded = true;
  request.telemetry = entry;
  lastTelemetryKey = key;
  return entry;
}

function getEmbeddingHostTelemetry(config: any = null) {
  const key = config == null
    ? lastTelemetryKey
    : String(localEmbeddingRuntimeStatusKey(config) || 'default');
  const state = key ? telemetryByKey.get(key) : null;
  if (!state) return null;
  return {
    statusKey: key,
    summary: {
      requestCount: state.requestCount,
      completedCount: state.completedCount,
      failedCount: state.failedCount,
      coldStartCount: state.coldStartCount,
      averageQueueWaitMs: roundedDurationMs(state.totalQueueWaitMs / Math.max(1, state.requestCount), 0),
      averageHostMs: roundedDurationMs(state.totalHostMs / Math.max(1, state.requestCount), 0),
      averageWorkerRuntimeMs: state.workerRuntimeSamples > 0
        ? roundedDurationMs(state.totalWorkerRuntimeMs / state.workerRuntimeSamples, 0)
        : null,
      averageInferenceMs: state.inferenceSamples > 0
        ? roundedDurationMs(state.totalInferenceMs / state.inferenceSamples, 0)
        : null,
      averageColdStartRuntimeMs: state.coldStartRuntimeSamples > 0
        ? roundedDurationMs(state.totalColdStartRuntimeMs / state.coldStartRuntimeSamples, 0)
        : null,
      maxQueueWaitMs: roundedDurationMs(state.maxQueueWaitMs, 0),
      totalTexts: state.totalTexts,
      averageTextsPerSecond: state.throughputSamples > 0
        ? roundedDurationMs(state.totalTextsPerSecond / state.throughputSamples, 0)
        : null
    },
    last: cloneValue(state.last),
    recent: cloneValue(state.recent)
  };
}

function rejectRequest(request, err, outcome = 'error', workerTimings: any = {}, statusKey = '') {
  if (!request) return;
  request.detachAbort?.();
  if (request.timer) clearTimeout(request.timer);
  recordEmbeddingHostTelemetry(request, outcome, workerTimings, err, statusKey);
  request.reject(err);
}

function notifyHostIdle() {
  if (activeRequest) return;
  for (const waiter of Array.from(idleWaiters)) {
    idleWaiters.delete(waiter);
    waiter.finish(true);
  }
}

function rejectActiveRequest(err, outcome = 'host_failed') {
  const error = err instanceof Error ? err : new Error(String(err || 'embedding_worker_failed'));
  if (activeRequest) {
    const current = activeRequest;
    activeRequest = null;
    rejectRequest(current, error, outcome);
  }
  notifyHostIdle();
}

function cancelQueuedRequests(err) {
  const error = err instanceof Error ? err : new Error(String(err || 'embedding_queue_canceled'));
  let canceled = 0;
  while (queue.length) {
    rejectRequest(queue.shift(), error, 'queue_canceled');
    canceled += 1;
  }
  return canceled;
}

function terminateProcessState(state) {
  if (!state?.process) return false;
  try {
    return state.process.kill?.() !== false;
  } catch {
    return false;
  }
}

function refEmbeddingProcess(state) {
  state?.process?.ref?.();
  state?.process?.channel?.ref?.();
}

function unrefEmbeddingProcess(state) {
  state?.process?.channel?.unref?.();
  state?.process?.unref?.();
}

function failProcess(state, err) {
  if (processState === state) processState = null;
  terminateProcessState(state);
  rejectActiveRequest(err);
  cancelQueuedRequests(err);
}

function handleProcessMessage(state, rawMessage) {
  const msg = rawMessage?.data && typeof rawMessage.data === 'object'
    ? rawMessage.data
    : rawMessage;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'ready') return;
  const current = activeRequest;
  if (!current || String(msg.requestId || '') !== current.id) return;
  if (current.timer) clearTimeout(current.timer);
  current.detachAbort?.();
  activeRequest = null;
  if (msg.type === 'embedded') {
    rememberRuntimeStatus(current.config, msg.runtimeStatus || {}, msg.statusKey || '');
    const telemetry = recordEmbeddingHostTelemetry(current, 'completed', msg.timings || {}, null, msg.statusKey || '');
    const vectors = msg.vectors || [];
    current.resolve(current.returnTelemetry ? { vectors, telemetry: cloneValue(telemetry) } : vectors);
    notifyHostIdle();
    if (hostState === 'running') drainQueue();
    if (!activeRequest) unrefEmbeddingProcess(state);
    return;
  }
  if (msg.type === 'error') {
    const e = normalizeError(msg.error, 'embedding_worker_failed');
    rejectRequest(current, new Error(`${e.code}:${e.message}`), 'worker_error', msg.timings || {}, msg.statusKey || '');
    notifyHostIdle();
    if (hostState === 'running') drainQueue();
    if (!activeRequest) unrefEmbeddingProcess(state);
    return;
  }
  rejectRequest(current, new Error('embedding_worker_unknown_message'), 'worker_unknown_message');
  notifyHostIdle();
  if (hostState === 'running') drainQueue();
  if (!activeRequest) unrefEmbeddingProcess(state);
}

function ensureProcess() {
  if (processState?.process) return processState;
  const child = startEmbeddingProcess();
  const state: any = {
    process: child,
    closing: false,
    exited: false,
    exitCode: null,
    exitSignal: ''
  };
  processState = state;
  child.on('message', (msg) => handleProcessMessage(state, msg));
  child.on('error', (err) => {
    if (processState === state && !state.closing) {
      failProcess(state, new Error(err && err.message ? err.message : 'embedding_process_error'));
    }
  });
  child.on('exit', (code, signal) => {
    state.exited = true;
    state.exitCode = code == null ? null : Number(code);
    state.exitSignal = String(signal || '');
    const wasCurrent = processState === state;
    if (wasCurrent) processState = null;
    if (wasCurrent && !state.closing) {
      rejectActiveRequest(new Error(`embedding_process_exited_${code == null ? signal || 'unknown' : code}`));
      cancelQueuedRequests(new Error('embedding_process_exited'));
    }
  });
  return state;
}

function drainQueue() {
  if (hostState !== 'running' || activeRequest || queue.length === 0) return;
  queue.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.seq - b.seq);
  const request = queue.shift();
  request.dispatchedAt = performance.now();
  activeRequest = request;
  const state = ensureProcess();
  if (request.options?.hostKeepAlive === false) unrefEmbeddingProcess(state);
  else refEmbeddingProcess(state);
  request.timer = setTimeout(() => {
    if (activeRequest !== request) return;
    failProcess(state, new Error('embedding_host_timeout'));
  }, request.timeoutMs);
  request.timer.unref?.();
  try {
    state.process.postMessage({
      type: 'embed',
      requestId: request.id,
      texts: request.texts,
      config: request.config,
      options: request.options,
      priority: request.priority
    });
  } catch (err) {
    if (activeRequest === request) activeRequest = null;
    rejectRequest(request, new Error(err && err.message ? err.message : 'embedding_process_post_failed'), 'post_failed');
    notifyHostIdle();
    drainQueue();
  }
}

function embedTextsWithHost(texts, config: any = {}, options: any = {}) {
  const signal = options.signal;
  if (signal?.aborted) return Promise.reject(new Error('embedding_request_aborted'));
  if (hostState !== 'running') {
    return Promise.reject(new Error('embedding_host_shutting_down'));
  }
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  const cleanConfig = plainClone(config);
  const cleanOptions = sanitizeOptions(options);
  const priority = normalizePriority(cleanOptions.priority, cleanOptions);
  const kind = String(cleanOptions.hostRequestKind || 'embed').slice(0, 32);
  const returnTelemetry = cleanOptions.hostReturnTelemetry === true;
  delete cleanOptions.hostRequestKind;
  delete cleanOptions.hostReturnTelemetry;
  return new Promise((resolve, reject) => {
    const enqueuedAt = performance.now();
    const request: any = {
      id: `embedding_${++requestSeq}`,
      seq: requestSeq,
      kind,
      texts: cleanTexts,
      config: cleanConfig,
      options: cleanOptions,
      priority,
      statusKey: String(localEmbeddingRuntimeStatusKey(cleanConfig) || 'default'),
      enqueuedAt,
      dispatchedAt: 0,
      queueDepthAtEnqueue: queue.length + (activeRequest ? 1 : 0),
      returnTelemetry,
      telemetryRecorded: false,
      telemetry: null,
      timeoutMs: embeddingTimeoutMs(cleanConfig, cleanOptions),
      timer: null,
      resolve,
      reject
    };
    const onAbort = () => {
      const position = queue.indexOf(request);
      if (position >= 0) {
        queue.splice(position, 1);
        rejectRequest(request, new Error('embedding_queue_canceled'), 'queue_canceled');
      } else if (activeRequest === request) {
        // Native inference cannot be preempted. Detach this caller while retaining
        // the single active job and its watchdog; do not restart the model.
        request.detachAbort();
        reject(new Error('embedding_request_aborted'));
      }
    };
    request.detachAbort = () => signal?.removeEventListener?.('abort', onAbort);
    signal?.addEventListener?.('abort', onAbort, { once: true });
    queue.push(request);
    drainQueue();
  });
}

function embedTextsWithHostTelemetry(texts, config: any = {}, options: any = {}) {
  return embedTextsWithHost(texts, config, {
    ...asObject(options),
    hostReturnTelemetry: true
  });
}

function localEmbeddingProvider(config: any = {}) {
  const root = asObject(config);
  const wiki = Object.prototype.hasOwnProperty.call(root, 'wiki') ? asObject(root.wiki) : root;
  if (wiki.semanticSearchEnabled === false) return 'disabled';
  return String(wiki.embeddingProvider || wiki.provider || '').trim().toLowerCase().replace(/-/g, '_');
}

async function prewarmEmbeddingHost(config: any = {}, options: any = {}) {
  const cleanConfig = plainClone(config);
  if (localEmbeddingProvider(cleanConfig) !== 'local_transformers') {
    return { ok: true, skipped: true, reason: 'embedding_host_prewarm_not_local', warmed: false, alreadyWarm: false };
  }
  installEmbeddingHost();
  const cleanOptions = asObject(options);
  const key = String(localEmbeddingRuntimeStatusKey(cleanConfig) || 'default');
  if (cleanOptions.force !== true && processState?.process && runtimeStatusByKey.has(key)) {
    return {
      ok: true,
      skipped: true,
      reason: 'embedding_host_already_warm',
      warmed: false,
      alreadyWarm: true,
      runtimeStatus: cloneValue(runtimeStatusByKey.get(key)),
      telemetry: getEmbeddingHostTelemetry(cleanConfig)?.last || null
    };
  }
  if (prewarmByKey.has(key)) return prewarmByKey.get(key);
  const task = (async () => {
    const text = String(cleanOptions.text || 'local embedding warmup').trim().slice(0, 512) || 'local embedding warmup';
    const result: any = await embedTextsWithHostTelemetry([text], cleanConfig, {
      inputType: 'query',
      priority: 'probe',
      hostRequestKind: 'prewarm',
      ...(cleanOptions.timeoutMs ? { timeoutMs: cleanOptions.timeoutMs } : {})
    });
    return {
      ok: true,
      skipped: false,
      reason: '',
      warmed: true,
      alreadyWarm: false,
      runtimeStatus: cloneValue(runtimeStatusByKey.get(key) || null),
      telemetry: result?.telemetry || getEmbeddingHostTelemetry(cleanConfig)?.last || null
    };
  })();
  prewarmByKey.set(key, task);
  try {
    return await task;
  } finally {
    if (prewarmByKey.get(key) === task) prewarmByKey.delete(key);
  }
}

function installEmbeddingHost() {
  if (installed) return;
  installed = true;
  setLocalEmbeddingRunner((texts, config, options) => embedTextsWithHost(texts, config, options));
  setLocalEmbeddingRuntimeStatusProvider((config) => getEmbeddingHostRuntimeStatus(config));
}

function resetEmbeddingHost(reason = 'embedding_host_reset') {
  const state = processState;
  processState = null;
  hostState = 'running';
  shutdownPromise = null;
  rejectActiveRequest(new Error(String(reason || 'embedding_host_reset')));
  cancelQueuedRequests(new Error(String(reason || 'embedding_host_reset')));
  runtimeStatusByKey.clear();
  telemetryByKey.clear();
  prewarmByKey.clear();
  lastTelemetryKey = '';
  if (state?.process) {
    state.closing = true;
    refEmbeddingProcess(state);
    try {
      state.process.postMessage({ type: 'shutdown' });
    } catch {
      terminateProcessState(state);
      return;
    }
    const timer = setTimeout(() => terminateProcessState(state), 5000);
    timer.unref?.();
  }
}

function waitForActiveRequest(timeoutMs) {
  if (!activeRequest) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const waiter: any = {
      finish(value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        idleWaiters.delete(waiter);
        resolve(value);
      }
    };
    const timer = setTimeout(() => waiter.finish(false), timeoutMs);
    timer.unref?.();
    idleWaiters.add(waiter);
  });
}

function waitForProcessExit(state, timeoutMs) {
  if (!state?.process || state.exited) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      state.process.off?.('exit', onExit);
      state.process.off?.('error', onError);
      resolve(value);
    };
    const onExit = () => finish(true);
    const onError = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    timer.unref?.();
    state.process.once?.('exit', onExit);
    state.process.once?.('error', onError);
  });
}

function emitShutdownProgress(onProgress, progress) {
  if (typeof onProgress !== 'function') return;
  try {
    onProgress({ ...progress, at: Date.now() });
  } catch {
    // Shutdown must continue even if a UI listener has already gone away.
  }
}

function closeEmbeddingHost(options: any = {}) {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    const onProgress = options.onProgress;
    hostState = 'draining';
    const canceledQueued = cancelQueuedRequests(new Error('embedding_queue_canceled_for_shutdown'));
    emitShutdownProgress(onProgress, {
      phase: 'canceling_queue',
      canceledQueued,
      active: Boolean(activeRequest)
    });

    let forced = false;
    if (activeRequest) {
      emitShutdownProgress(onProgress, {
        phase: 'waiting_for_embedding',
        canceledQueued,
        active: true
      });
      const requestedActiveTimeoutMs = Number(options.activeTimeoutMs);
      const activeTimeoutMs = Number.isFinite(requestedActiveTimeoutMs) && requestedActiveTimeoutMs > 0
        ? Math.max(1000, Math.min(MAX_EMBEDDING_TIMEOUT_MS, requestedActiveTimeoutMs))
        : MAX_EMBEDDING_TIMEOUT_MS;
      const completed = await waitForActiveRequest(activeTimeoutMs);
      if (!completed && activeRequest) {
        forced = true;
        const timedOutState = processState;
        if (timedOutState) timedOutState.closing = true;
        terminateProcessState(timedOutState);
        rejectActiveRequest(new Error('embedding_host_shutdown_timeout'), 'shutdown_timeout');
      }
    }

    hostState = 'stopping';
    emitShutdownProgress(onProgress, {
      phase: 'stopping_embedding',
      canceledQueued,
      active: false,
      forced
    });
    const state = processState;
    if (!state?.process) {
      hostState = 'stopped';
      return { ok: true, closed: false, canceledQueued, forced };
    }

    state.closing = true;
    refEmbeddingProcess(state);
    try {
      state.process.postMessage({ type: 'shutdown' });
    } catch {
      forced = true;
      terminateProcessState(state);
    }
    const requestedProcessTimeoutMs = Number(options.processTimeoutMs);
    const processTimeoutMs = Number.isFinite(requestedProcessTimeoutMs) && requestedProcessTimeoutMs > 0
      ? Math.max(1000, requestedProcessTimeoutMs)
      : 5000;
    let exited = await waitForProcessExit(state, processTimeoutMs);
    if (!exited) {
      forced = true;
      terminateProcessState(state);
      exited = await waitForProcessExit(state, 2000);
    }
    if (processState === state) processState = null;
    hostState = 'stopped';
    return {
      ok: true,
      closed: true,
      canceledQueued,
      forced,
      exited,
      exitCode: state.exitCode,
      exitSignal: state.exitSignal
    };
  })();
  return shutdownPromise;
}

function getEmbeddingHostLifecycleState() {
  return {
    state: hostState,
    active: Boolean(activeRequest),
    queued: queue.length,
    threadId: Number(processState?.process?.threadId || 0),
    processRunning: Boolean(processState?.process && !processState.exited)
  };
}

module.exports = {
  installEmbeddingHost,
  embedTextsWithHost,
  embedTextsWithHostTelemetry,
  getEmbeddingHostRuntimeStatus,
  getEmbeddingHostTelemetry,
  prewarmEmbeddingHost,
  resetEmbeddingHost,
  closeEmbeddingHost,
  getEmbeddingHostLifecycleState
};
