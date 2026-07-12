const { isMainThread, parentPort } = require('node:worker_threads');
const { performance } = require('node:perf_hooks');
const {
  embedTextsDirect,
  getWikiVectorSupportStatus,
  localEmbeddingRuntimeStatusKey,
  closeLocalEmbeddingRuntimes
} = require('../wikiVectorStore');
const { normalizeError } = require('../errors');

const warmedRuntimeKeys = new Set();

function roundedDurationMs(value, fallback: any = null) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 1000) / 1000;
}

function runtimeTimings(runtimeStartedAt, workerStartedAt, coldStart, runtimeMs: any = null) {
  const measuredRuntimeMs = runtimeMs == null
    ? roundedDurationMs(performance.now() - runtimeStartedAt, 0)
    : roundedDurationMs(runtimeMs, 0);
  return {
    runtimeMs: measuredRuntimeMs,
    workerTotalMs: roundedDurationMs(performance.now() - workerStartedAt, 0),
    coldStart,
    modelLoadMs: coldStart ? null : 0,
    inferenceMs: coldStart ? null : measuredRuntimeMs,
    coldStartRuntimeMs: coldStart ? measuredRuntimeMs : null
  };
}

async function handleEmbed(msg: any = {}) {
  const requestId = String(msg.requestId || '');
  const workerStartedAt = performance.now();
  let runtimeStartedAt = workerStartedAt;
  let runtimeMs: any = null;
  let statusKey = '';
  let coldStart = true;
  try {
    const texts = Array.isArray(msg.texts) ? msg.texts.map((text) => String(text || '')) : [];
    const config = msg.config && typeof msg.config === 'object' ? msg.config : {};
    const options = msg.options && typeof msg.options === 'object' ? msg.options : {};
    statusKey = String(localEmbeddingRuntimeStatusKey(config) || 'default');
    coldStart = !warmedRuntimeKeys.has(statusKey);
    runtimeStartedAt = performance.now();
    const vectors = await embedTextsDirect(texts, config, options);
    runtimeMs = roundedDurationMs(performance.now() - runtimeStartedAt, 0);
    warmedRuntimeKeys.add(statusKey);
    const support = getWikiVectorSupportStatus(config);
    parentPort?.postMessage({
      type: 'embedded',
      requestId,
      vectors,
      statusKey,
      timings: runtimeTimings(runtimeStartedAt, workerStartedAt, coldStart, runtimeMs),
      runtimeStatus: {
        runtimeDevice: String(support.embeddingRuntimeDevice || ''),
        fallbackReason: String(support.embeddingDeviceFallbackReason || '')
      }
    });
  } catch (err) {
    parentPort?.postMessage({
      type: 'error',
      requestId,
      statusKey,
      timings: runtimeTimings(runtimeStartedAt, workerStartedAt, coldStart, runtimeMs),
      error: normalizeError(err, 'embedding_worker_failed')
    });
  }
}

async function shutdown() {
  try {
    await closeLocalEmbeddingRuntimes();
  } finally {
    process.exit(0);
  }
}

if (!isMainThread) {
  parentPort?.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'embed') {
      void handleEmbed(msg);
      return;
    }
    if (msg.type === 'shutdown') {
      void shutdown();
    }
  });
  parentPort?.postMessage({ type: 'ready' });
}
