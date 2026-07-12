const fs = require('node:fs');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { resolveTransformersModelRoot } = require('./paths');

const DEFAULT_RERANK_MODEL = 'onnx-community/gte-multilingual-reranker-base';
const DEFAULT_RERANK_ONNX_FILE = path.join('onnx', 'model_quantized.onnx');
const DEFAULT_RERANK_CONFIG = Object.freeze({
  rerankProvider: 'local_transformers',
  rerankModel: DEFAULT_RERANK_MODEL,
  rerankCandidateLimit: 24,
  rerankBatchSize: 8,
  rerankMaxLength: 512,
  rerankTimeoutMs: 20000,
  rerankScoreWeight: 0.8,
  rerankAllowRemoteModels: false,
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
  const rawProvider = String(cfg.rerankProvider || 'local_transformers').trim().toLowerCase().replace(/-/g, '_');
  const provider = rawProvider === 'disabled' ? 'local_transformers' : rawProvider;
  const candidateLimit = Math.max(1, Math.min(100, Number(cfg.rerankCandidateLimit || DEFAULT_RERANK_CONFIG.rerankCandidateLimit)));
  const batchSize = Math.max(1, Math.min(32, Number(cfg.rerankBatchSize || DEFAULT_RERANK_CONFIG.rerankBatchSize)));
  const maxLength = Math.max(64, Math.min(2048, Number(cfg.rerankMaxLength || DEFAULT_RERANK_CONFIG.rerankMaxLength)));
  const timeoutMs = Math.max(1000, Math.min(120000, Number(cfg.rerankTimeoutMs || DEFAULT_RERANK_CONFIG.rerankTimeoutMs)));
  const scoreWeightRaw = Number(cfg.rerankScoreWeight);
  const scoreWeight = Number.isFinite(scoreWeightRaw)
    ? Math.max(0, Math.min(1, scoreWeightRaw))
    : DEFAULT_RERANK_CONFIG.rerankScoreWeight;

  return {
    enabled: true,
    provider,
    model: DEFAULT_RERANK_MODEL,
    candidateLimit,
    batchSize,
    maxLength,
    timeoutMs,
    scoreWeight,
    allowRemoteModels: false,
    dtype: DEFAULT_RERANK_CONFIG.rerankDtype
  };
}

function isWikiRerankEnabled(config: any = {}) {
  return normalizeWikiRerankConfig(config).enabled;
}

function isNestedRagWorkerContext() {
  return !isMainThread && workerData?.role !== 'wiki-reranker';
}

function cacheKey(dataRoot, cfg) {
  return [
    String(dataRoot || ''),
    cfg.provider,
    cfg.model,
    cfg.dtype,
    'onnxruntime',
    cfg.allowRemoteModels ? 'remote' : 'local'
  ].join('|');
}

function modelPathParts(model) {
  return String(model || '').split('/').map((part) => part.trim()).filter(Boolean);
}

function localRerankerModelDir(model) {
  const root = resolveTransformersModelRoot();
  const parts = modelPathParts(model);
  if (!root || !parts.length) return '';
  const dir = path.join(root, ...parts);
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : '';
  } catch {
    return '';
  }
}

function localRerankerOnnxPath(model) {
  const dir = localRerankerModelDir(model);
  if (!dir) return '';
  return path.join(dir, DEFAULT_RERANK_ONNX_FILE);
}

async function loadGteOnnxReranker(dataRoot, cfg) {
  const key = cacheKey(dataRoot, cfg);
  if (!modelCache.has(key)) {
    modelCache.set(key, (async () => {
      const transformers = await importEsm('@huggingface/transformers');
      const { AutoTokenizer, env } = transformers;
      if (!AutoTokenizer) {
        throw new Error('transformers_tokenizer_unavailable');
      }
      env.cacheDir = path.join(String(dataRoot || process.cwd()), 'models', 'transformers');
      env.allowRemoteModels = false;
      const bundledModelPath = resolveTransformersModelRoot();
      if (bundledModelPath) {
        env.allowLocalModels = true;
        env.localModelPath = bundledModelPath;
      }
      const onnxPath = localRerankerOnnxPath(cfg.model);
      if (!onnxPath || !fs.existsSync(onnxPath)) {
        throw new Error(`reranker_model_missing:${cfg.model}:${DEFAULT_RERANK_ONNX_FILE}`);
      }
      // eslint-disable-next-line global-require, import/no-extraneous-dependencies
      const ort = require('onnxruntime-node');
      const [tokenizer, session] = await Promise.all([
        AutoTokenizer.from_pretrained(cfg.model),
        ort.InferenceSession.create(onnxPath, { executionProviders: ['cpu'] })
      ]);
      return { tokenizer, session, ort };
    })());
  }
  try {
    return await modelCache.get(key);
  } catch (err) {
    modelCache.delete(key);
    throw err;
  }
}

async function prewarmWikiReranker(dataRoot, config: any = {}) {
  const cfg = normalizeWikiRerankConfig(config);
  const key = cacheKey(dataRoot, cfg);
  const alreadyWarm = modelCache.has(key);
  const startedAt = Date.now();
  await loadGteOnnxReranker(dataRoot, cfg);
  return {
    ok: true,
    warmed: !alreadyWarm,
    alreadyWarm,
    model: cfg.model,
    dtype: cfg.dtype,
    ms: Date.now() - startedAt
  };
}

function scheduleWikiRerankerPrewarm(dataRoot, config: any = {}, options: any = {}) {
  const delayMs = Math.max(0, Math.min(60000, Number(options.delayMs || 1500)));
  const timer = setTimeout(() => {
    prewarmWikiReranker(dataRoot, config).catch((err) => {
      if (typeof options.onError === 'function') options.onError(err);
    });
  }, delayMs);
  if (typeof timer?.unref === 'function') timer.unref();
  return { scheduled: true, delayMs };
}

function tensorShape(value) {
  if (!value) return [];
  if (Array.isArray(value?.dims)) return value.dims.map((dim) => Number(dim));
  if (Array.isArray(value)) {
    return Array.isArray(value[0]) ? [value.length, value[0].length] : [value.length];
  }
  if (ArrayBuffer.isView(value?.data) || Array.isArray(value?.data)) {
    return [value.data.length];
  }
  return [];
}

function flattenTensorValue(value) {
  if (!value) return [];
  if (Array.isArray(value?.data) || ArrayBuffer.isView(value?.data)) return Array.from(value.data);
  if (Array.isArray(value)) return value.flat ? value.flat(Infinity) : [].concat(...value);
  return [];
}

function int64Tensor(ort, value, fallbackShape = null) {
  const shape = tensorShape(value);
  const dims = shape.length ? shape : fallbackShape;
  if (!Array.isArray(dims) || !dims.length) throw new Error('reranker_token_shape_invalid');
  const data = flattenTensorValue(value).map((item) => BigInt(Number(item || 0)));
  return new ort.Tensor('int64', BigInt64Array.from(data), dims);
}

function zeroInt64Tensor(ort, dims) {
  const size = dims.reduce((product, value) => product * Math.max(1, Number(value || 0)), 1);
  return new ort.Tensor('int64', new BigInt64Array(size), dims);
}

function buildRerankerFeeds(ort, session, inputs) {
  const inputIds = inputs?.input_ids || inputs?.inputIds;
  const attentionMask = inputs?.attention_mask || inputs?.attentionMask;
  const tokenTypeIds = inputs?.token_type_ids || inputs?.tokenTypeIds;
  const shape = tensorShape(inputIds);
  const feeds: any = {};
  for (const name of session.inputNames || []) {
    if (name === 'input_ids') feeds[name] = int64Tensor(ort, inputIds);
    else if (name === 'attention_mask') feeds[name] = attentionMask ? int64Tensor(ort, attentionMask, shape) : zeroInt64Tensor(ort, shape);
    else if (name === 'token_type_ids') feeds[name] = tokenTypeIds ? int64Tensor(ort, tokenTypeIds, shape) : zeroInt64Tensor(ort, shape);
  }
  if (!feeds.input_ids && inputIds) feeds.input_ids = int64Tensor(ort, inputIds);
  return feeds;
}

function compactForRerank(doc, maxChars = 3000) {
  const limit = Math.max(512, Math.floor(Number(maxChars || 3000)));
  const metadata = [
    doc?.title ? `Title: ${doc.title}` : '',
    doc?.path ? `Path: ${doc.path}` : '',
    doc?.summary ? `Summary: ${doc.summary}` : '',
    doc?.tags_text ? `Tags: ${doc.tags_text}` : ''
  ].filter(Boolean).join('\n\n').replace(/\s+/g, ' ').trim().slice(0, Math.min(900, Math.floor(limit / 3)));
  const body = String(doc?.body_markdown || doc?.body_text || '');
  const separatorLength = metadata && body ? 2 : 0;
  const bodyBudget = Math.max(256, limit - metadata.length - separatorLength);
  let bodyWindow = body;
  if (body.length > bodyBudget) {
    const matchStart = Number(doc?.semantic_start_offset ?? doc?.match_offsets?.start);
    const matchEnd = Number(doc?.semantic_end_offset ?? doc?.match_offsets?.end);
    if (Number.isFinite(matchStart) && matchStart >= 0) {
      const safeStart = Math.max(0, Math.min(body.length, Math.floor(matchStart)));
      const safeEnd = Number.isFinite(matchEnd) && matchEnd > safeStart
        ? Math.max(safeStart + 1, Math.min(body.length, Math.floor(matchEnd)))
        : Math.min(body.length, safeStart + 1);
      const matchLength = Math.max(1, safeEnd - safeStart);
      const before = Math.max(0, Math.floor((bodyBudget - Math.min(bodyBudget, matchLength)) / 2));
      let start = Math.max(0, safeStart - before);
      let end = Math.min(body.length, start + bodyBudget);
      if (end < safeEnd) {
        end = Math.min(body.length, safeEnd);
        start = Math.max(0, end - bodyBudget);
      }
      bodyWindow = `${start > 0 ? '…' : ''}${body.slice(start, end)}${end < body.length ? '…' : ''}`;
    } else {
      bodyWindow = `${body.slice(0, Math.max(1, bodyBudget - 1))}…`;
    }
  }
  return [metadata, bodyWindow].filter(Boolean).join('\n\n').replace(/\s+/g, ' ').trim().slice(0, limit);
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
  const feeds = buildRerankerFeeds(reranker.ort, reranker.session, inputs);
  const output = await reranker.session.run(feeds);
  const logits = output.logits || output[reranker.session.outputNames?.[0]] || Object.values(output)[0];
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
  if (!String(query || '').trim() || rows.length <= 1) {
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
  const reranker = await loadGteOnnxReranker(dataRoot, cfg);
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
  if (!String(query || '').trim() || rows.length <= 1) {
    return rerankWikiDocsInProcess(dataRoot, query, docs, config);
  }
  if (isNestedRagWorkerContext()) {
    return withTimeout(rerankWikiDocsInProcess(dataRoot, query, docs, config), cfg.timeoutMs);
  }
  if (isMainThread || !Worker) {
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
  rerankWikiDocs,
  compactForRerank,
  prewarmWikiReranker,
  scheduleWikiRerankerPrewarm
};
