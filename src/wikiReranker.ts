const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const DEFAULT_RERANK_MODEL = 'woxpas-ai/bge-reranker-v2-m3-onnx';
const DEFAULT_RERANK_CONFIG = Object.freeze({
  rerankEnabled: false,
  rerankProvider: 'local_transformers',
  rerankModel: DEFAULT_RERANK_MODEL,
  rerankCandidateLimit: 24,
  rerankBatchSize: 8,
  rerankMaxLength: 512,
  rerankTimeoutMs: 20000,
  rerankScoreWeight: 0.8,
  rerankAllowRemoteModels: true,
  rerankDtype: 'q8'
});

const importEsm = new Function('specifier', 'return import(specifier)');
const modelCache = new Map();
const workerCache = new Map();
let nextWorkerJobId = 1;

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeWikiRerankConfig(config: any = {}) {
  const wiki = asObject(config.wiki || config);
  const cfg = { ...DEFAULT_RERANK_CONFIG, ...wiki };
  const provider = String(cfg.rerankProvider || 'local_transformers').trim().toLowerCase().replace(/-/g, '_');
  const enabled = cfg.rerankEnabled === true && provider !== 'disabled';
  const candidateLimit = Math.max(1, Math.min(100, Number(cfg.rerankCandidateLimit || DEFAULT_RERANK_CONFIG.rerankCandidateLimit)));
  const batchSize = Math.max(1, Math.min(32, Number(cfg.rerankBatchSize || DEFAULT_RERANK_CONFIG.rerankBatchSize)));
  const maxLength = Math.max(64, Math.min(2048, Number(cfg.rerankMaxLength || DEFAULT_RERANK_CONFIG.rerankMaxLength)));
  const timeoutMs = Math.max(1000, Math.min(120000, Number(cfg.rerankTimeoutMs || DEFAULT_RERANK_CONFIG.rerankTimeoutMs)));
  const scoreWeightRaw = Number(cfg.rerankScoreWeight);
  const scoreWeight = Number.isFinite(scoreWeightRaw)
    ? Math.max(0, Math.min(1, scoreWeightRaw))
    : DEFAULT_RERANK_CONFIG.rerankScoreWeight;

  return {
    enabled,
    provider,
    model: String(cfg.rerankModel || DEFAULT_RERANK_MODEL).trim() || DEFAULT_RERANK_MODEL,
    candidateLimit,
    batchSize,
    maxLength,
    timeoutMs,
    scoreWeight,
    allowRemoteModels: cfg.rerankAllowRemoteModels !== false,
    dtype: String(cfg.rerankDtype || DEFAULT_RERANK_CONFIG.rerankDtype).trim()
  };
}

function isWikiRerankEnabled(config: any = {}) {
  return normalizeWikiRerankConfig(config).enabled;
}

function cacheKey(dataRoot, cfg) {
  return [
    String(dataRoot || ''),
    cfg.provider,
    cfg.model,
    cfg.dtype,
    cfg.allowRemoteModels ? 'remote' : 'local'
  ].join('|');
}

function existingDir(value) {
  const dir = String(value || '').trim();
  if (!dir) return '';
  try {
    const fs = require('node:fs');
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : '';
  } catch {
    return '';
  }
}

function bundledTransformersModelPath() {
  const resourcesPath = String((process as any).resourcesPath || '');
  const candidates = [
    process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH,
    resourcesPath ? path.join(resourcesPath, 'models', 'transformers') : '',
    resourcesPath ? path.join(resourcesPath, 'app.asar.unpacked', 'models', 'transformers') : '',
    path.join(path.dirname(process.execPath || ''), 'models', 'transformers'),
    path.join(process.cwd(), 'resources', 'models', 'transformers'),
    path.join(process.cwd(), 'models', 'transformers')
  ];
  return candidates.map(existingDir).find(Boolean) || '';
}

async function loadTransformersReranker(dataRoot, cfg) {
  const key = cacheKey(dataRoot, cfg);
  if (!modelCache.has(key)) {
    modelCache.set(key, (async () => {
      const transformers = await importEsm('@huggingface/transformers');
      const { AutoModelForSequenceClassification, AutoTokenizer, env } = transformers;
      if (!AutoModelForSequenceClassification || !AutoTokenizer) {
        throw new Error('transformers_sequence_classification_unavailable');
      }
      env.cacheDir = path.join(String(dataRoot || process.cwd()), 'models', 'transformers');
      env.allowRemoteModels = cfg.allowRemoteModels;
      const bundledModelPath = bundledTransformersModelPath();
      if (bundledModelPath) {
        env.allowLocalModels = true;
        env.localModelPath = bundledModelPath;
      }
      const modelOptions: any = { device: 'cpu' };
      if (cfg.dtype) modelOptions.dtype = cfg.dtype;
      const [tokenizer, model] = await Promise.all([
        AutoTokenizer.from_pretrained(cfg.model),
        AutoModelForSequenceClassification.from_pretrained(cfg.model, modelOptions)
      ]);
      return { tokenizer, model };
    })());
  }
  try {
    return await modelCache.get(key);
  } catch (err) {
    modelCache.delete(key);
    throw err;
  }
}

function compactForRerank(doc, maxChars = 3000) {
  const parts = [
    doc?.title ? `Title: ${doc.title}` : '',
    doc?.path ? `Path: ${doc.path}` : '',
    doc?.summary ? `Summary: ${doc.summary}` : '',
    doc?.tags_text ? `Tags: ${doc.tags_text}` : '',
    doc?.body_markdown || doc?.body_text || ''
  ].filter(Boolean);
  const text = parts.join('\n\n').replace(/\s+/g, ' ').trim();
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars);
}

function sigmoid(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (n >= 40) return 1;
  if (n <= -40) return 0;
  return 1 / (1 + Math.exp(-n));
}

function normalizeBaseScores(rows) {
  const values = rows.map((row) => Number(row.search_score || 0)).filter(Number.isFinite);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 0;
  const span = max - min;
  return rows.map((row) => {
    const value = Number(row.search_score || 0);
    return span > 0 ? (value - min) / span : 1;
  });
}

function logitsToScores(logits, count) {
  const data = Array.from(logits?.data || []).map(Number);
  if (!data.length || count <= 0) return Array.from({ length: count }, () => 0);
  const dims = Array.isArray(logits?.dims) ? logits.dims.map(Number) : [];
  const labelCount = dims.length >= 2 && dims[0] === count
    ? Math.max(1, dims[1])
    : Math.max(1, Math.floor(data.length / count));

  return Array.from({ length: count }, (_, index) => {
    const offset = index * labelCount;
    if (labelCount <= 1) return Number(data[offset] || 0);
    const positive = Number(data[offset + labelCount - 1] || 0);
    const negative = Number(data[offset] || 0);
    return labelCount === 2 ? positive - negative : positive;
  });
}

async function scoreBatch(reranker, query, docs, cfg) {
  const passages = docs.map((doc) => compactForRerank(doc));
  const inputs = await reranker.tokenizer(
    docs.map(() => query),
    {
      text_pair: passages,
      padding: true,
      truncation: true,
      max_length: cfg.maxLength
    }
  );
  const { logits } = await reranker.model(inputs);
  return logitsToScores(logits, docs.length);
}

function withTimeout(promise, timeoutMs) {
  let timer: any = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`wiki_rerank_timeout:${timeoutMs}`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function rerankWikiDocsInProcess(dataRoot, query, docs, config: any = {}) {
  const cfg = normalizeWikiRerankConfig(config);
  const startedAt = Date.now();
  const rows = (Array.isArray(docs) ? docs : []).filter((doc) => doc?.id);
  if (!cfg.enabled || !String(query || '').trim() || rows.length <= 1) {
    return {
      hits: rows,
      debug: {
        enabled: false,
        provider: cfg.provider,
        model: cfg.model,
        dtype: cfg.dtype,
        candidateCount: rows.length,
        ms: Date.now() - startedAt
      }
    };
  }
  if (cfg.provider !== 'local_transformers') {
    throw new Error(`wiki_rerank_provider_unsupported:${cfg.provider}`);
  }

  const candidates = rows.slice(0, cfg.candidateLimit);
  const reranker = await loadTransformersReranker(dataRoot, cfg);
  const scores = [];
  for (let offset = 0; offset < candidates.length; offset += cfg.batchSize) {
    const batch = candidates.slice(offset, offset + cfg.batchSize);
    scores.push(...await scoreBatch(reranker, String(query || ''), batch, cfg));
  }

  const baseScores = normalizeBaseScores(candidates);
  const ranked = candidates
    .map((doc, index) => {
      const modelScore = Number(scores[index] || 0);
      const modelRelevance = sigmoid(modelScore);
      const composite = (modelRelevance * cfg.scoreWeight) + (baseScores[index] * (1 - cfg.scoreWeight));
      return {
        ...doc,
        rerank_score: composite,
        rerank_model_score: modelScore,
        rerank_model_relevance: modelRelevance,
        rerank_model: cfg.model,
        rerank_provider: cfg.provider,
        rerank_applied: true
      };
    })
    .sort((a, b) =>
      Number(b.rerank_score || 0) - Number(a.rerank_score || 0) ||
      Number(b.search_score || 0) - Number(a.search_score || 0) ||
      String(a.path || '').localeCompare(String(b.path || ''))
    );

  return {
    hits: ranked,
    debug: {
      enabled: true,
      provider: cfg.provider,
      model: cfg.model,
      dtype: cfg.dtype,
      candidateCount: candidates.length,
      returned: ranked.length,
      scoreWeight: cfg.scoreWeight,
      ms: Date.now() - startedAt,
      top: ranked.slice(0, 10).map((row, index) => ({
        rank: index + 1,
        path: row.path,
        score: Number(row.rerank_score || 0),
        modelScore: Number(row.rerank_model_score || 0)
      }))
    }
  };
}

function createWorkerState(key) {
  const worker = new Worker(__filename, {
    workerData: { role: 'wiki-reranker' }
  });
  if (!shouldKeepWorkerAlive()) worker.unref();
  const state: any = {
    key,
    worker,
    pending: new Map(),
    chain: Promise.resolve(),
    idleTimer: null
  };

  worker.on('message', (message) => {
    const pending = state.pending.get(message?.id);
    if (!pending) return;
    state.pending.delete(message.id);
    pending.finish(message.error ? Promise.reject(new Error(message.error)) : Promise.resolve(message.result));
  });
  worker.on('error', (err) => {
    workerCache.delete(key);
    if (state.idleTimer) clearTimeout(state.idleTimer);
    for (const pending of state.pending.values()) {
      pending.finish(Promise.reject(err));
    }
    state.pending.clear();
  });
  worker.on('exit', (code) => {
    workerCache.delete(key);
    if (state.idleTimer) clearTimeout(state.idleTimer);
    if (code === 0) return;
    for (const pending of state.pending.values()) {
      pending.finish(Promise.reject(new Error(`wiki_rerank_worker_exit:${code}`)));
    }
    state.pending.clear();
  });
  return state;
}

function getWorkerState(dataRoot, cfg) {
  const key = cacheKey(dataRoot, cfg);
  let state = workerCache.get(key);
  if (!state) {
    state = createWorkerState(key);
    workerCache.set(key, state);
  } else if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
  return state;
}

function shouldKeepWorkerAlive() {
  return (
    process.env.LOCAL_RAG_KEEP_RAG_MODULES_ALIVE === '1' ||
    Boolean(process.versions?.electron && (process as any).type === 'browser')
  );
}

function terminateWorkerState(state) {
  workerCache.delete(state.key);
  if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
  state.worker.terminate().catch(() => {});
}

function scheduleWorkerIdleTermination(state) {
  if (shouldKeepWorkerAlive() || !workerCache.has(state.key) || state.pending.size > 0) return;
  if (state.idleTimer) clearTimeout(state.idleTimer);
  state.idleTimer = setTimeout(() => {
    state.idleTimer = null;
    if (state.pending.size === 0) terminateWorkerState(state);
  }, 1000);
}

function postWorkerJob(state, dataRoot, query, docs, config, cfg, terminateOnFinish = false) {
  const id = nextWorkerJobId;
  nextWorkerJobId += 1;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      state.pending.delete(id);
      terminateWorkerState(state);
      reject(new Error(`wiki_rerank_timeout:${cfg.timeoutMs}`));
    }, cfg.timeoutMs);
    const finish = (resultPromise) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (terminateOnFinish) terminateWorkerState(state);
      resultPromise.then(
        (value) => {
          resolve(value);
          if (!terminateOnFinish) scheduleWorkerIdleTermination(state);
        },
        (err) => {
          reject(err);
          if (!terminateOnFinish) scheduleWorkerIdleTermination(state);
        }
      );
    };
    state.pending.set(id, { finish });
    state.worker.postMessage({ id, dataRoot, query, docs, config });
  });
}

function runWorkerJob(dataRoot, query, docs, config, cfg) {
  const state = getWorkerState(dataRoot, cfg);
  const run = () => postWorkerJob(state, dataRoot, query, docs, config, cfg, false);
  state.chain = state.chain.then(run, run);
  return state.chain;
}

async function rerankWikiDocs(dataRoot, query, docs, config: any = {}) {
  const cfg = normalizeWikiRerankConfig(config);
  const rows = (Array.isArray(docs) ? docs : []).filter((doc) => doc?.id);
  if (!cfg.enabled || !String(query || '').trim() || rows.length <= 1) {
    return rerankWikiDocsInProcess(dataRoot, query, docs, config);
  }
  if (!isMainThread || !Worker) {
    return withTimeout(rerankWikiDocsInProcess(dataRoot, query, docs, config), cfg.timeoutMs);
  }
  return runWorkerJob(dataRoot, query, docs, config, cfg);
}

if (!isMainThread && workerData?.role === 'wiki-reranker' && parentPort) {
  let chain = Promise.resolve();
  const handleJob = async (message) => {
    try {
      const result = await rerankWikiDocsInProcess(message.dataRoot, message.query, message.docs, message.config);
      parentPort.postMessage({ id: message.id, result });
    } catch (err) {
      parentPort.postMessage({ id: message.id, error: err?.message || String(err) });
    }
  };
  parentPort.on('message', (message) => {
    chain = chain.then(() => handleJob(message), () => handleJob(message));
  });
}

module.exports = {
  DEFAULT_RERANK_MODEL,
  DEFAULT_RERANK_CONFIG,
  normalizeWikiRerankConfig,
  isWikiRerankEnabled,
  rerankWikiDocs
};
