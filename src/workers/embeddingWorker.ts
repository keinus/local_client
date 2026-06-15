const { isMainThread, parentPort } = require('node:worker_threads');
const {
  embedTextsDirect,
  getWikiVectorSupportStatus,
  localEmbeddingRuntimeStatusKey,
  closeLocalEmbeddingRuntimes
} = require('../wikiVectorStore');
const { normalizeError } = require('../errors');

async function handleEmbed(msg: any = {}) {
  const requestId = String(msg.requestId || '');
  try {
    const texts = Array.isArray(msg.texts) ? msg.texts.map((text) => String(text || '')) : [];
    const config = msg.config && typeof msg.config === 'object' ? msg.config : {};
    const options = msg.options && typeof msg.options === 'object' ? msg.options : {};
    const vectors = await embedTextsDirect(texts, config, options);
    const support = getWikiVectorSupportStatus(config);
    parentPort?.postMessage({
      type: 'embedded',
      requestId,
      vectors,
      statusKey: localEmbeddingRuntimeStatusKey(config),
      runtimeStatus: {
        runtimeDevice: String(support.embeddingRuntimeDevice || ''),
        fallbackReason: String(support.embeddingDeviceFallbackReason || '')
      }
    });
  } catch (err) {
    parentPort?.postMessage({
      type: 'error',
      requestId,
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
