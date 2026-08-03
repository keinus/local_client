const { normalizeError } = require('./errors');
const {
  clearLocalEmbeddingRunner,
  clearLocalEmbeddingRuntimeStatusProvider,
  localEmbeddingRuntimeStatusKey,
  setLocalEmbeddingRunner,
  setLocalEmbeddingRuntimeStatusProvider
} = require('./wikiVectorStore');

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

function createWikiVectorEmbeddingRpcClient(transport: any = {}, options: any = {}) {
  if (typeof transport.postMessage !== 'function' || typeof transport.onMessage !== 'function') {
    throw new Error('embedding_rpc_transport_invalid');
  }
  const pendingByRequestId = new Map();
  const runtimeStatusByKey = new Map();
  const requestPrefix = String(options.requestPrefix || 'vector_embedding');
  let requestSeq = 0;
  let closed = false;

  function runtimeStatus(config: any = {}) {
    return runtimeStatusByKey.get(localEmbeddingRuntimeStatusKey(config)) || null;
  }

  function handleMessage(msg: any = {}) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type !== 'embedding_response' && msg.type !== 'embedding_error') return;
    const requestId = String(msg.requestId || '');
    const pending = pendingByRequestId.get(requestId);
    if (!pending) return;
    pendingByRequestId.delete(requestId);
    if (pending.timer) clearTimeout(pending.timer);
    if (msg.type === 'embedding_response') {
      if (msg.runtimeStatus && typeof msg.runtimeStatus === 'object') {
        runtimeStatusByKey.set(pending.statusKey, {
          runtimeDevice: String(msg.runtimeStatus.runtimeDevice || ''),
          fallbackReason: String(msg.runtimeStatus.fallbackReason || '')
        });
      }
      pending.resolve(Array.isArray(msg.vectors) ? msg.vectors : []);
      return;
    }
    const error = normalizeError(msg.error, 'embedding_parent_rpc_failed');
    pending.reject(new Error(`${error.code}:${error.message}`));
  }

  const unsubscribe = transport.onMessage(handleMessage) || (() => {});

  function embed(texts, config: any = {}, embedOptions: any = {}) {
    if (closed) return Promise.reject(new Error('embedding_rpc_closed'));
    const requestId = `${requestPrefix}_${++requestSeq}`;
    const cleanOptions = sanitizeEmbeddingOptions(embedOptions);
    const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
    return new Promise((resolve, reject) => {
      const statusKey = localEmbeddingRuntimeStatusKey(config);
      const timer = setTimeout(() => {
        pendingByRequestId.delete(requestId);
        reject(new Error('embedding_parent_rpc_timeout'));
      }, embeddingTimeoutMs(config));
      pendingByRequestId.set(requestId, { resolve, reject, timer, statusKey });
      try {
        transport.postMessage({
          type: 'embedding_request',
          requestId,
          texts: cleanTexts,
          config,
          options: cleanOptions,
          priority: embeddingPriority(cleanOptions)
        });
      } catch (err) {
        clearTimeout(timer);
        pendingByRequestId.delete(requestId);
        reject(err);
      }
    });
  }

  function close(reason: any = new Error('embedding_rpc_closed')) {
    if (closed) return;
    closed = true;
    unsubscribe();
    clearLocalEmbeddingRunner();
    clearLocalEmbeddingRuntimeStatusProvider();
    const error = reason instanceof Error ? reason : new Error(String(reason || 'embedding_rpc_closed'));
    for (const pending of pendingByRequestId.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    pendingByRequestId.clear();
  }

  setLocalEmbeddingRunner(embed);
  setLocalEmbeddingRuntimeStatusProvider(runtimeStatus);

  return {
    embed,
    runtimeStatus,
    close
  };
}

module.exports = {
  createWikiVectorEmbeddingRpcClient
};
