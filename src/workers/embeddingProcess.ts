const {
  embedTextsDirect,
  getWikiVectorSupportStatus,
  localEmbeddingRuntimeStatusKey,
  closeLocalEmbeddingRuntimes
} = require('../wikiVectorStore');
const { normalizeError } = require('../errors');
const { performance } = require('node:perf_hooks');

const utilityParentPort = (process as any).parentPort || null;
const warmedRuntimeKeys = new Set();
let chain = Promise.resolve();
let shuttingDown = false;

function roundedDurationMs(value, fallback: any = null) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 1000) / 1000;
}

function postToParent(message) {
  if (utilityParentPort && typeof utilityParentPort.postMessage === 'function') {
    utilityParentPort.postMessage(message);
    return;
  }
  if (typeof (process as any).send === 'function') {
    (process as any).send(message);
  }
}

function runtimeTimings(runtimeStartedAt, processStartedAt, coldStart, runtimeMs: any = null, textCount = 0) {
  const measuredRuntimeMs = runtimeMs == null
    ? roundedDurationMs(performance.now() - runtimeStartedAt, 0)
    : roundedDurationMs(runtimeMs, 0);
  return {
    runtimeMs: measuredRuntimeMs,
    workerTotalMs: roundedDurationMs(performance.now() - processStartedAt, 0),
    coldStart,
    modelLoadMs: coldStart ? null : 0,
    inferenceMs: coldStart ? null : measuredRuntimeMs,
    coldStartRuntimeMs: coldStart ? measuredRuntimeMs : null,
    textCount: Math.max(0, Number(textCount || 0)),
    textsPerSecond: Math.max(0, Number(textCount || 0)) * 1000 / Math.max(1, measuredRuntimeMs)
  };
}

async function handleEmbed(msg: any = {}) {
  const requestId = String(msg.requestId || '');
  const processStartedAt = performance.now();
  let runtimeStartedAt = processStartedAt;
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
    postToParent({
      type: 'embedded',
      requestId,
      vectors,
      statusKey,
      timings: runtimeTimings(runtimeStartedAt, processStartedAt, coldStart, runtimeMs, texts.length),
      runtimeStatus: {
        runtimeDevice: String(support.embeddingRuntimeDevice || ''),
        fallbackReason: String(support.embeddingDeviceFallbackReason || '')
      }
    });
  } catch (err) {
    postToParent({
      type: 'error',
      requestId,
      statusKey,
      timings: runtimeTimings(runtimeStartedAt, processStartedAt, coldStart, runtimeMs, Array.isArray(msg.texts) ? msg.texts.length : 0),
      error: normalizeError(err, 'embedding_process_failed')
    });
  }
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await closeLocalEmbeddingRuntimes();
    postToParent({ type: 'shutdown-complete' });
  } finally {
    process.exit(0);
  }
}

function handleMessage(rawMessage) {
  const msg = rawMessage && typeof rawMessage === 'object' && 'data' in rawMessage
    ? rawMessage.data
    : rawMessage;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'embed' && !shuttingDown) {
    chain = chain.then(() => handleEmbed(msg), () => handleEmbed(msg));
    return;
  }
  if (msg.type === 'shutdown') {
    chain = chain.then(() => shutdown(), () => shutdown());
  }
}

if (utilityParentPort && typeof utilityParentPort.on === 'function') {
  utilityParentPort.on('message', handleMessage);
} else {
  process.on('message', handleMessage);
}

postToParent({ type: 'ready' });
