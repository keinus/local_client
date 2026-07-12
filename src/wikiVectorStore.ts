const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveTransformersModelRoot } = require('./paths');

const WIKI_VECTOR_SCHEMA_VERSION = 'wiki-e5-chunk-embedding-v3';
const WIKI_VECTOR_TEXT_VERSION = 'e5-title-summary-tags-markdown-chunk-v1';
const WIKI_VECTOR_CHUNK_VERSION = 'markdown-verified-1800-token384-overlap64-special512-meta128-v3';
const WIKI_VECTOR_DISTANCE_TYPE = 'cosine';
const WIKI_VECTOR_INDEX_MIN_ROWS = 4096;
const WIKI_VECTOR_INDEX_NPROBES = 16;
const WIKI_VECTOR_INDEX_REFINE_FACTOR = 2;
const WIKI_VECTOR_SEARCH_CACHE_TTL_MS = 60 * 1000;
const WIKI_VECTOR_SEARCH_CACHE_MAX = 64;
const WIKI_VECTOR_TABLE_EXISTS_TTL_MS = 30 * 1000;
const DEFAULT_EMBEDDING_TIMEOUT_MS = 60000;
const DEFAULT_LOCAL_EMBEDDING_MODEL = 'intfloat/multilingual-e5-small';
const DEFAULT_LOCAL_EMBEDDING_RUNTIME_MODEL = 'intfloat/multilingual-e5-small';
const DEFAULT_LOCAL_EMBEDDING_DIMENSIONS = 384;
const DEFAULT_LOCAL_EMBEDDING_DEVICE = 'auto';
const DEFAULT_LOCAL_EMBEDDING_DTYPE = 'q8';
const E5_MAX_TOKENS = 512;
const E5_BODY_TARGET_TOKENS = 384;
const E5_BODY_OVERLAP_TOKENS = 64;
const E5_METADATA_TARGET_TOKENS = E5_MAX_TOKENS - E5_BODY_TARGET_TOKENS;
const OPENAI_COMPATIBLE_EMBEDDING_TEXT_BATCH_MAX = 128;
const LOCAL_TRANSFORMERS_CPU_EMBEDDING_TEXT_BATCH_MAX = 4;
const LOCAL_TRANSFORMERS_WEBGPU_EMBEDDING_TEXT_BATCH_MAX = 8;
const SUPPORTED_EMBEDDING_PROVIDERS = new Set(['disabled', 'openai_compatible', 'local_transformers']);
const SUPPORTED_LOCAL_EMBEDDING_DEVICES = new Set(['auto', 'cpu', 'webgpu']);
const SUPPORTED_LOCAL_EMBEDDING_DTYPES = new Set(['fp32', 'q8', 'q4']);
const WIKI_VECTOR_CHUNK_TARGET_CHARS = 1800;
const WIKI_VECTOR_CHUNK_OVERLAP_CHARS = 300;
const WIKI_VECTOR_RESULT_COLUMNS = [
  'chunk_id',
  'doc_id',
  'chunk_index',
  'start_offset',
  'end_offset',
  'indexed_revision',
  '_distance'
];

let cachedLanceModuleResult: any = null;
const vectorDbCache = new Map();
const vectorTableCache = new Map();
const vectorTableExistsCache = new Map();
const vectorSearchCache = new Map();
const vectorConfigFingerprintByDir = new Map();
const localEmbeddingPipelineCache = new Map();
const localEmbeddingTokenizerCache = new Map();
const localEmbeddingRuntimeStatusByKey = new Map();
let localEmbeddingRunner: any = null;
let localEmbeddingRuntimeStatusProvider: any = null;

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function wikiVectorDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'lancedb', 'wiki_vectors');
}

function wikiVectorDirKey(dataRoot) {
  return path.resolve(wikiVectorDir(dataRoot));
}

function wikiVectorDirExists(dataRoot) {
  try {
    return fs.existsSync(wikiVectorDir(dataRoot));
  } catch {
    return false;
  }
}

function existingDir(value) {
  const dir = String(value || '').trim();
  if (!dir) return '';
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : '';
  } catch {
    return '';
  }
}

function modelPathParts(model) {
  return String(model || '').split('/').map((part) => part.trim()).filter(Boolean);
}

function isDefaultE5Model(model) {
  return String(model || '').trim() === DEFAULT_LOCAL_EMBEDDING_MODEL;
}

function localTransformersRuntimeModel(model) {
  const clean = String(model || '').trim();
  if (!clean || clean === DEFAULT_LOCAL_EMBEDDING_MODEL) return DEFAULT_LOCAL_EMBEDDING_RUNTIME_MODEL;
  return clean;
}

function localTransformersModelRoot() {
  return resolveTransformersModelRoot();
}

function localTransformersModelDir(model) {
  const root = localTransformersModelRoot();
  const parts = modelPathParts(localTransformersRuntimeModel(model));
  if (!root || !parts.length) return '';
  return existingDir(path.join(root, ...parts));
}

function defaultDimensionsForLocalModel(_model) {
  return DEFAULT_LOCAL_EMBEDDING_DIMENSIONS;
}

function defaultDeviceForLocalModel(_model) {
  return DEFAULT_LOCAL_EMBEDDING_DEVICE;
}

function normalizeLocalEmbeddingDevice(value) {
  const clean = String(value || DEFAULT_LOCAL_EMBEDDING_DEVICE).trim().toLowerCase();
  return SUPPORTED_LOCAL_EMBEDDING_DEVICES.has(clean) ? clean : DEFAULT_LOCAL_EMBEDDING_DEVICE;
}

function normalizeLocalEmbeddingDtype(value) {
  const clean = String(value || DEFAULT_LOCAL_EMBEDDING_DTYPE).trim().toLowerCase();
  return SUPPORTED_LOCAL_EMBEDDING_DTYPES.has(clean) ? clean : DEFAULT_LOCAL_EMBEDDING_DTYPE;
}

function hasOnnxFilePair(dir, names, model) {
  return names.some((name) => {
    const filePath = path.join(dir, 'onnx', name);
    try {
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
      return true;
    } catch {
      return false;
    }
  });
}

function requiredLocalEmbeddingOnnxFiles(model, dtype) {
  if (isDefaultE5Model(model)) {
    const normalizedDtype = normalizeLocalEmbeddingDtype(dtype);
    if (normalizedDtype === 'fp32') return ['model.onnx'];
    if (normalizedDtype === 'q4') return ['model_q4.onnx', 'model_q4f16.onnx'];
    return ['model_quantized.onnx'];
  }
  return ['model_quantized.onnx'];
}

function hasRequiredLocalEmbeddingModelFiles(model, dtype = DEFAULT_LOCAL_EMBEDDING_DTYPE) {
  const dir = localTransformersModelDir(model);
  if (!dir) return false;
  const required = [
    path.join(dir, 'config.json'),
    path.join(dir, 'tokenizer.json'),
    path.join(dir, 'tokenizer_config.json')
  ];
  const baseOk = required.every((filePath) => {
    try {
      return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  });
  if (!baseOk) return false;
  return hasOnnxFilePair(dir, requiredLocalEmbeddingOnnxFiles(model, dtype), model);
}

function localEmbeddingRuntimeCandidates(config) {
  const device = normalizeLocalEmbeddingDevice(config.device);
  if (device === 'cpu') {
    return [
      { device: 'cpu', dtype: 'q8' },
      { device: 'cpu', dtype: 'fp32' }
    ];
  }
  return [
    { device: 'webgpu', dtype: 'fp32' },
    { device: 'cpu', dtype: 'q8' },
    { device: 'cpu', dtype: 'fp32' }
  ];
}

function hasAnyRequiredLocalEmbeddingModelFiles(model, config: any = {}) {
  return localEmbeddingRuntimeCandidates(config).some((candidate) =>
    hasRequiredLocalEmbeddingModelFiles(model, candidate.dtype)
  );
}

function normalizeEmbeddingProvider(value) {
  const clean = String(value || '').trim().toLowerCase().replace(/-/g, '_');
  if (!clean || clean === 'off' || clean === 'none') return 'disabled';
  if (clean === 'openai' || clean === 'openai_compatible') return 'openai_compatible';
  return clean;
}

function normalizeWikiEmbeddingConfig(config: any = {}) {
  const root = asObject(config);
  const wiki = Object.prototype.hasOwnProperty.call(root, 'wiki') ? asObject(root.wiki) : root;
  const nested = asObject(wiki.embedding);
  const upstream = asObject(root.upstream);
  const semanticSearchEnabled = wiki.semanticSearchEnabled !== false;
  const provider = semanticSearchEnabled
    ? normalizeEmbeddingProvider(wiki.embeddingProvider ?? wiki.provider ?? nested.provider ?? 'disabled')
    : 'disabled';
  const rawDimensions = Math.max(0, Math.floor(Number(wiki.embeddingDimensions ?? wiki.dimensions ?? nested.dimensions ?? 0) || 0));
  const timeoutMs = Math.max(1000, Math.min(10 * 60 * 1000, Number(wiki.embeddingTimeoutMs ?? wiki.timeoutMs ?? nested.timeoutMs ?? DEFAULT_EMBEDDING_TIMEOUT_MS) || DEFAULT_EMBEDDING_TIMEOUT_MS));
  const requestedModel = String(wiki.embeddingModel ?? wiki.model ?? nested.model ?? (provider === 'local_transformers' ? DEFAULT_LOCAL_EMBEDDING_MODEL : '')).trim();
  const model = provider === 'local_transformers'
    ? DEFAULT_LOCAL_EMBEDDING_MODEL
    : requestedModel;
  const device = normalizeLocalEmbeddingDevice(wiki.embeddingDevice ?? wiki.device ?? nested.device ?? defaultDeviceForLocalModel(model));
  const dtype = normalizeLocalEmbeddingDtype(wiki.embeddingDtype ?? wiki.dtype ?? nested.dtype ?? DEFAULT_LOCAL_EMBEDDING_DTYPE);
  return {
    semanticSearchEnabled,
    provider,
    model,
    dimensions: provider === 'local_transformers'
      ? defaultDimensionsForLocalModel(model)
      : rawDimensions,
    device,
    dtype,
    baseUrl: String(wiki.embeddingBaseUrl ?? wiki.baseUrl ?? nested.baseUrl ?? upstream.baseUrl ?? process.env.UPSTREAM_BASE_URL ?? '').trim(),
    tokenEnv: String(wiki.embeddingTokenEnv ?? wiki.tokenEnv ?? nested.tokenEnv ?? 'UPSTREAM_BEARER_TOKEN').trim(),
    timeoutMs
  };
}

function getWikiEmbeddingRuntimeStatus(config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const base = {
    provider: cfg.provider,
    model: cfg.model,
    dimensions: cfg.dimensions,
    device: cfg.device,
    dtype: cfg.dtype,
    baseUrlConfigured: Boolean(cfg.baseUrl),
    tokenEnv: cfg.tokenEnv
  };
  if (!cfg.semanticSearchEnabled || cfg.provider === 'disabled') {
    return { ...base, enabled: false, reason: 'embedding_disabled', errors: [] };
  }
  if (!SUPPORTED_EMBEDDING_PROVIDERS.has(cfg.provider)) {
    return { ...base, enabled: false, reason: 'embedding_provider_unsupported', errors: [`unsupported embedding provider: ${cfg.provider}`] };
  }
  const errors = [];
  if (!cfg.model) errors.push('wiki.embeddingModel is required');
  if (!Number.isInteger(cfg.dimensions) || cfg.dimensions <= 0) errors.push('wiki.embeddingDimensions must be a positive integer');
  if (cfg.provider === 'openai_compatible' && !cfg.baseUrl) errors.push('wiki.embeddingBaseUrl is required');
  if (cfg.provider === 'local_transformers' && !SUPPORTED_LOCAL_EMBEDDING_DEVICES.has(cfg.device)) {
    errors.push('wiki.embeddingDevice must be auto|cpu|webgpu');
  }
  if (cfg.provider === 'local_transformers' && !SUPPORTED_LOCAL_EMBEDDING_DTYPES.has(cfg.dtype)) {
    errors.push('wiki.embeddingDtype must be fp32|q8|q4');
  }
  if (cfg.provider === 'local_transformers' && !isDefaultE5Model(cfg.model)) {
    errors.push(`wiki.embeddingModel is fixed to ${DEFAULT_LOCAL_EMBEDDING_MODEL}`);
  }
  if (cfg.provider === 'local_transformers' && cfg.dimensions !== DEFAULT_LOCAL_EMBEDDING_DIMENSIONS) {
    errors.push(`wiki.embeddingDimensions is fixed to ${DEFAULT_LOCAL_EMBEDDING_DIMENSIONS}`);
  }
  if (cfg.provider === 'local_transformers' && !hasAnyRequiredLocalEmbeddingModelFiles(cfg.model, cfg)) {
    errors.push(`local transformers model files not found: ${cfg.model}`);
  }
  if (errors.length && cfg.provider === 'local_transformers' && errors.some((error) => error.includes('local transformers model files not found'))) {
    return { ...base, enabled: false, reason: 'local_transformers_model_missing', errors };
  }
  const runtimeStatus = getLocalEmbeddingRuntimeStatus(cfg);
  const runtimeFields = runtimeStatus ? {
    runtimeDevice: runtimeStatus.runtimeDevice || '',
    deviceFallbackReason: runtimeStatus.fallbackReason || ''
  } : {};
  return errors.length
    ? { ...base, ...runtimeFields, enabled: false, reason: 'embedding_config_incomplete', errors }
    : { ...base, ...runtimeFields, enabled: true, reason: '', errors: [] };
}

function isWikiEmbeddingEnabled(config: any = {}) {
  return getWikiEmbeddingRuntimeStatus(config).enabled === true;
}

function tryLoadLanceModule() {
  if (cachedLanceModuleResult) return cachedLanceModuleResult;
  const candidates = ['@lancedb/lancedb', 'vectordb'];
  const errors = [];
  for (const name of candidates) {
    try {
      // eslint-disable-next-line import/no-dynamic-require, global-require
      const mod = require(name);
      const connect = mod?.connect || mod?.default?.connect;
      if (typeof connect === 'function') {
        cachedLanceModuleResult = { loaded: { name, connect, Index: mod?.Index || mod?.default?.Index || null }, errors };
        return cachedLanceModuleResult;
      }
      errors.push(`${name}: connect export missing`);
    } catch (err) {
      errors.push(`${name}: ${err && err.message ? err.message : String(err)}`);
    }
  }
  cachedLanceModuleResult = { loaded: null, errors };
  return cachedLanceModuleResult;
}

function getWikiVectorSupportStatus(config: any = {}) {
  const embedding = getWikiEmbeddingRuntimeStatus(config);
  const embeddingAny: any = embedding;
  if (!embedding.enabled) {
    return {
      ok: false,
      lanceOk: false,
      loadedName: null,
      embeddingEnabled: false,
      embeddingProvider: embedding.provider,
      embeddingModel: embedding.model,
      embeddingDimensions: embedding.dimensions,
      embeddingDevice: embedding.device,
      embeddingDtype: embedding.dtype,
      embeddingRuntimeDevice: embeddingAny.runtimeDevice || '',
      embeddingDeviceFallbackReason: embeddingAny.deviceFallbackReason || '',
      tableName: '',
      reason: embedding.reason,
      errors: embedding.errors || []
    };
  }
  const lance = tryLoadLanceModule();
  const lanceErrors = lance.loaded ? [] : lance.errors;
  return {
    ok: Boolean(lance.loaded && embedding.enabled),
    lanceOk: Boolean(lance.loaded),
    loadedName: lance.loaded?.name || null,
    embeddingEnabled: embedding.enabled,
    embeddingProvider: embedding.provider,
    embeddingModel: embedding.model,
    embeddingDimensions: embedding.dimensions,
    embeddingDevice: embedding.device,
    embeddingDtype: embedding.dtype,
    embeddingRuntimeDevice: embeddingAny.runtimeDevice || '',
    embeddingDeviceFallbackReason: embeddingAny.deviceFallbackReason || '',
    tableName: embedding.enabled ? wikiVectorTableName(config) : '',
    reason: embedding.enabled ? (lance.loaded ? '' : 'lancedb_unavailable') : embedding.reason,
    errors: [...(embedding.errors || []), ...lanceErrors]
  };
}

function isWikiVectorSupportAvailable(config: any = {}) {
  return getWikiVectorSupportStatus(config).ok === true;
}

function vectorUnavailableError(support) {
  const reason = String(support?.reason || 'wiki_vector_unavailable');
  const detail = (support?.errors || []).map((error) => String(error || '')).filter(Boolean).join(' | ');
  return detail ? `wiki_vector_unavailable:${reason}:${detail}` : `wiki_vector_unavailable:${reason}`;
}

function buildWikiVectorText(doc) {
  return [
    doc?.title,
    doc?.summary,
    doc?.tags_text,
    String(doc?.body_text || doc?.body_markdown || '').slice(0, 12000)
  ].map((value) => String(value || '').trim()).filter(Boolean).join('\n\n');
}

function normalizeUtf16Boundary(value, index, direction = 'backward') {
  const text = String(value || '');
  let offset = Math.max(0, Math.min(text.length, Math.floor(Number(index || 0))));
  if (
    offset > 0 && offset < text.length &&
    /[\uD800-\uDBFF]/.test(text[offset - 1]) &&
    /[\uDC00-\uDFFF]/.test(text[offset])
  ) {
    offset += direction === 'forward' ? 1 : -1;
  }
  return Math.max(0, Math.min(text.length, offset));
}

function markdownChunkBoundaries(markdown, targetChars = WIKI_VECTOR_CHUNK_TARGET_CHARS, overlapChars = WIKI_VECTOR_CHUNK_OVERLAP_CHARS) {
  const text = String(markdown || '');
  if (!text.trim()) return [];
  const target = Math.max(400, Math.floor(Number(targetChars || WIKI_VECTOR_CHUNK_TARGET_CHARS)));
  const overlap = Math.max(0, Math.min(Math.floor(target / 2), Math.floor(Number(overlapChars || WIKI_VECTOR_CHUNK_OVERLAP_CHARS))));
  if (text.length <= target) return [{ start: 0, end: text.length }];

  const out = [];
  let start = 0;
  while (start < text.length) {
    const maxEnd = normalizeUtf16Boundary(text, Math.min(text.length, start + target), 'backward');
    let end = maxEnd;
    if (maxEnd < text.length) {
      const windowStart = Math.max(start + Math.floor(target * 0.55), start + 1);
      const candidate = text.slice(windowStart, maxEnd);
      const heading = candidate.search(/\n#{1,6}\s+/);
      const paragraph = candidate.lastIndexOf('\n\n');
      const newline = candidate.lastIndexOf('\n');
      if (heading >= 0) {
        end = windowStart + heading;
      } else if (paragraph >= 0) {
        end = windowStart + paragraph + 2;
      } else if (newline >= 0) {
        end = windowStart + newline + 1;
      }
      if (end <= start + 120) end = maxEnd;
    }
    end = normalizeUtf16Boundary(text, end, 'backward');
    if (end <= start) end = normalizeUtf16Boundary(text, start + 1, 'forward');
    out.push({ start, end });
    if (end >= text.length) break;
    start = normalizeUtf16Boundary(text, Math.max(end - overlap, start + 1), 'forward');
  }
  return out;
}

function countTokenizerInputIds(inputIds) {
  if (!inputIds) return 0;
  if (Array.isArray(inputIds)) {
    if (Array.isArray(inputIds[0])) return inputIds[0].length;
    return inputIds.length;
  }
  if (Array.isArray(inputIds.dims) && inputIds.dims.length >= 2) return Number(inputIds.dims[inputIds.dims.length - 1]) || 0;
  if (ArrayBuffer.isView(inputIds.data) || Array.isArray(inputIds.data)) return inputIds.data.length;
  return 0;
}

async function tokenizerTokenCount(tokenizer, text, addSpecialTokens = false) {
  if (typeof tokenizer !== 'function') return 0;
  const tokens = await tokenizer(String(text || ''), {
    add_special_tokens: addSpecialTokens === true,
    padding: false,
    truncation: false
  });
  return countTokenizerInputIds(tokens?.input_ids || tokens?.inputIds || tokens);
}

function createTokenizerTextCounter(tokenizer) {
  const cache = new Map();
  return async (value) => {
    const text = String(value || '');
    if (!cache.has(text)) {
      const pending = tokenizerTokenCount(tokenizer, text).catch((err) => {
        cache.delete(text);
        throw err;
      });
      cache.set(text, pending);
    }
    return cache.get(text);
  };
}

function tokenizerTensorRows(value, expectedRows) {
  if (!value) return null;
  if (Array.isArray(value)) {
    if (Array.isArray(value[0])) return value.slice(0, expectedRows).map((row) => row.map(Number));
    return expectedRows === 1 ? [value.map(Number)] : null;
  }
  const dims = Array.isArray(value.dims) ? value.dims.map(Number) : [];
  const data = ArrayBuffer.isView(value.data) || Array.isArray(value.data) ? Array.from(value.data, Number) : [];
  if (dims.length < 2 || !data.length) return null;
  const rows = Math.max(0, Number(dims[0]) || 0);
  const width = Math.max(0, Number(dims[dims.length - 1]) || 0);
  if (rows !== expectedRows || width <= 0 || data.length < rows * width) return null;
  return Array.from({ length: rows }, (_, index) => data.slice(index * width, (index + 1) * width));
}

function tokenizerBatchTokenCounts(tokens, expectedRows) {
  const attentionRows = tokenizerTensorRows(tokens?.attention_mask || tokens?.attentionMask, expectedRows);
  if (attentionRows) {
    return attentionRows.map((row) => row.reduce((sum, value) => sum + (Number(value) > 0 ? 1 : 0), 0));
  }
  const inputRows = tokenizerTensorRows(tokens?.input_ids || tokens?.inputIds || tokens, expectedRows);
  if (!inputRows) return null;
  return inputRows.map((row) => row.length);
}

async function tokenizerTokenCounts(tokenizer, texts, addSpecialTokens = false) {
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  if (!cleanTexts.length || typeof tokenizer !== 'function') return [];
  const tokens = await tokenizer(cleanTexts, {
    add_special_tokens: addSpecialTokens === true,
    padding: false,
    truncation: false,
    return_tensor: false
  });
  const counts = tokenizerBatchTokenCounts(tokens, cleanTexts.length);
  if (counts && counts.length === cleanTexts.length) return counts;
  const fallback = [];
  for (const text of cleanTexts) fallback.push(await tokenizerTokenCount(tokenizer, text, addSpecialTokens));
  return fallback;
}

function passageMetadataText(doc) {
  return [
    doc?.title,
    doc?.summary,
    doc?.tags_text
  ].map((value) => String(value || '').trim()).filter(Boolean).join('\n\n');
}

function passageChunkTextFromMetadata(metadataText, chunkText) {
  return [
    metadataText,
    chunkText
  ].map((value) => String(value || '').trim()).filter(Boolean).join('\n\n');
}

async function fitE5PassageTextToBudget(tokenizer, value, maxTokens) {
  const text = String(value || '').trim();
  if (!text || typeof tokenizer !== 'function') return text;
  const budget = Math.max(1, Math.floor(Number(maxTokens || 0)));
  let end = text.length;
  let candidate = text;
  let tokenCount = await tokenizerTokenCount(tokenizer, e5Prompt(candidate, 'document'), true);
  if (tokenCount <= budget) return candidate;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ratio = Math.max(0.05, Math.min(0.98, budget / Math.max(1, tokenCount)) * 0.98);
    const nextEnd = normalizeUtf16Boundary(text, Math.max(1, Math.min(end - 1, Math.floor(end * ratio))), 'backward');
    end = nextEnd;
    candidate = text.slice(0, end).trimEnd();
    tokenCount = await tokenizerTokenCount(tokenizer, e5Prompt(candidate, 'document'), true);
    if (tokenCount <= budget) return candidate;
  }

  let low = 1;
  let high = Math.max(0, end - 1);
  let best = '';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const safeMid = normalizeUtf16Boundary(text, mid, 'backward');
    const next = text.slice(0, safeMid).trimEnd();
    const nextTokens = await tokenizerTokenCount(tokenizer, e5Prompt(next, 'document'), true);
    if (nextTokens <= budget) {
      best = next;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (!best) throw new Error(`wiki_vector_metadata_token_budget_exceeded:${tokenCount}`);
  return best;
}

function preferredChunkEnd(text, start, maxEnd) {
  if (maxEnd >= text.length) return text.length;
  const minEnd = Math.max(start + 1, start + Math.floor((maxEnd - start) * 0.55));
  const window = text.slice(minEnd, maxEnd);
  const headingMatches = [...window.matchAll(/\n#{1,6}\s+/g)];
  const heading = headingMatches.length ? Number(headingMatches[headingMatches.length - 1].index || 0) : -1;
  const paragraph = window.lastIndexOf('\n\n');
  const newline = window.lastIndexOf('\n');
  let end = maxEnd;
  if (heading >= 0) end = Math.max(start + 1, minEnd + heading);
  else if (paragraph >= 0) end = Math.max(start + 1, minEnd + paragraph + 2);
  else if (newline >= 0) end = Math.max(start + 1, minEnd + newline + 1);
  end = normalizeUtf16Boundary(text, end, 'backward');
  return end > start ? end : normalizeUtf16Boundary(text, start + 1, 'forward');
}

async function inspectChunkTokenBudget(tokenizer, text, start, end, metadataText) {
  const body = text.slice(start, end);
  const passage = e5Prompt(passageChunkTextFromMetadata(metadataText, body), 'document');
  const [specialTokens, bodyInputTokens, passageTokens] = await tokenizerTokenCounts(tokenizer, ['', body, passage], true);
  const bodyTokens = Math.max(0, bodyInputTokens - specialTokens);
  return {
    ok: bodyTokens <= E5_BODY_TARGET_TOKENS && passageTokens <= E5_MAX_TOKENS,
    bodyTokens,
    passageTokens
  };
}

function proportionalChunkEnd(start, end, budget) {
  const ratios = [];
  if (budget.bodyTokens > E5_BODY_TARGET_TOKENS) ratios.push(E5_BODY_TARGET_TOKENS / budget.bodyTokens);
  if (budget.passageTokens > E5_MAX_TOKENS) ratios.push(E5_MAX_TOKENS / budget.passageTokens);
  const ratio = Math.max(0.05, Math.min(0.98, ...(ratios.length ? ratios : [0.98])) * 0.98);
  return Math.max(start + 1, Math.min(end - 1, start + Math.floor((end - start) * ratio)));
}

async function fitVerifiedChunkEnd(tokenizer, text, start, candidateEnd, metadataText) {
  let end = normalizeUtf16Boundary(text, candidateEnd, 'backward');
  if (end <= start) end = normalizeUtf16Boundary(text, start + 1, 'forward');
  let lastBudget: any = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    lastBudget = await inspectChunkTokenBudget(tokenizer, text, start, end, metadataText);
    if (lastBudget.ok) return end;
    if (attempt >= 2) break;
    const proportionalEnd = normalizeUtf16Boundary(text, proportionalChunkEnd(start, end, lastBudget), 'backward');
    const preferredEnd = preferredChunkEnd(text, start, proportionalEnd);
    end = preferredEnd > start + 1 ? preferredEnd : proportionalEnd;
  }

  let low = start + 1;
  let high = end - 1;
  let best = start;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const safeMid = normalizeUtf16Boundary(text, mid, 'backward');
    if (safeMid <= start) {
      low = mid + 1;
      continue;
    }
    const budget = await inspectChunkTokenBudget(tokenizer, text, start, safeMid, metadataText);
    if (budget.ok) {
      best = safeMid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (best <= start) {
    throw new Error(`wiki_vector_chunk_token_budget_exceeded:${lastBudget?.bodyTokens || 0}:${lastBudget?.passageTokens || 0}`);
  }
  return best;
}

async function verifiedOverlapStart(tokenizer, text, chunkStart, end, countTextTokens) {
  const availableSpan = Math.max(0, end - Math.min(end, chunkStart + 1));
  const maxSpan = Math.min(
    availableSpan,
    Math.max(WIKI_VECTOR_CHUNK_OVERLAP_CHARS, Math.floor((end - chunkStart) * 0.5))
  );
  if (maxSpan <= 0) return end;
  const minStart = end - maxSpan;
  let span = Math.min(WIKI_VECTOR_CHUNK_OVERLAP_CHARS, maxSpan);
  let candidate = normalizeUtf16Boundary(text, end - span, 'forward');
  span = end - candidate;
  let count = await countTextTokens(text.slice(candidate, end));

  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (count <= E5_BODY_OVERLAP_TOKENS && (count >= 48 || candidate <= minStart)) return candidate;
    const targetTokens = count > E5_BODY_OVERLAP_TOKENS ? 60 : 50;
    const ratio = targetTokens / Math.max(1, count);
    let nextSpan = Math.max(1, Math.min(maxSpan, Math.round(span * ratio)));
    if (nextSpan === span) nextSpan = Math.max(1, Math.min(maxSpan, span + (count < 48 ? 1 : -1)));
    span = nextSpan;
    candidate = normalizeUtf16Boundary(text, end - span, 'forward');
    span = end - candidate;
    count = await countTextTokens(text.slice(candidate, end));
  }

  if (count <= E5_BODY_OVERLAP_TOKENS && (count >= 48 || candidate <= minStart)) return candidate;
  let low = minStart;
  let high = end - 1;
  let best = end;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const safeMid = normalizeUtf16Boundary(text, mid, 'forward');
    const tokens = await countTextTokens(text.slice(safeMid, end));
    if (tokens <= E5_BODY_OVERLAP_TOKENS) {
      best = safeMid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return best;
}

async function tokenChunkBoundaries(markdown, tokenizer, metadataText) {
  const text = String(markdown || '');
  if (!text.trim() || typeof tokenizer !== 'function') return [];
  const countTextTokens = createTokenizerTextCounter(tokenizer);
  const out = [];
  let start = 0;
  while (start < text.length) {
    const maxEnd = normalizeUtf16Boundary(text, Math.min(text.length, start + WIKI_VECTOR_CHUNK_TARGET_CHARS), 'backward');
    let candidateEnd = preferredChunkEnd(text, start, maxEnd);
    if (candidateEnd <= start + 1) candidateEnd = maxEnd;
    const end = await fitVerifiedChunkEnd(tokenizer, text, start, candidateEnd, metadataText);
    out.push({ start, end });
    if (end >= text.length) break;
    const overlapStart = await verifiedOverlapStart(tokenizer, text, start, end, countTextTokens);
    start = normalizeUtf16Boundary(text, Math.max(start + 1, Math.min(overlapStart, end)), 'forward');
  }
  return out;
}

async function loadLocalEmbeddingTokenizer(config) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  if (cfg.provider !== 'local_transformers') return null;
  const model = String(cfg.model || DEFAULT_LOCAL_EMBEDDING_MODEL).trim() || DEFAULT_LOCAL_EMBEDDING_MODEL;
  const modelRoot = localTransformersModelRoot();
  if (!modelRoot || !hasAnyRequiredLocalEmbeddingModelFiles(model, cfg)) return null;
  const key = [
    modelRoot,
    localTransformersRuntimeModel(model),
    'tokenizer'
  ].join('|');
  if (!localEmbeddingTokenizerCache.has(key)) {
    localEmbeddingTokenizerCache.set(key, (async () => {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const transformers = require('@huggingface/transformers');
      configureTransformersEnv(transformers, modelRoot);
      if (typeof transformers?.AutoTokenizer?.from_pretrained !== 'function') return null;
      return transformers.AutoTokenizer.from_pretrained(localTransformersRuntimeModel(model));
    })());
  }
  try {
    return await localEmbeddingTokenizerCache.get(key);
  } catch {
    localEmbeddingTokenizerCache.delete(key);
    return null;
  }
}

async function buildWikiVectorChunks(doc, config: any = {}) {
  const body = String(doc?.body_markdown || doc?.body_text || '');
  const cfg = normalizeWikiEmbeddingConfig(config);
  const tokenizer = await loadLocalEmbeddingTokenizer(cfg);
  if (cfg.provider === 'local_transformers' && !tokenizer) {
    throw new Error('local_transformers_tokenizer_unavailable');
  }
  const fallback = passageMetadataText(doc);
  const metadataText = tokenizer && body.trim()
    ? await fitE5PassageTextToBudget(tokenizer, fallback, E5_METADATA_TARGET_TOKENS)
    : fallback;
  const boundaries = tokenizer
    ? await tokenChunkBoundaries(body, tokenizer, metadataText)
    : markdownChunkBoundaries(body);
  if (!boundaries.length) {
    const fallbackText = fallback || String(doc?.path || doc?.id || '').trim();
    const text = tokenizer
      ? await fitE5PassageTextToBudget(tokenizer, fallbackText, E5_MAX_TOKENS)
      : fallbackText;
    return text ? [{
      chunk_id: chunkIdForDoc(doc, 0, 0, 0),
      chunk_index: 0,
      start_offset: 0,
      end_offset: 0,
      text
    }] : [];
  }
  return boundaries.map((boundary, index) => {
    const chunkText = body.slice(boundary.start, boundary.end);
    const text = passageChunkTextFromMetadata(metadataText, chunkText);
    return {
      chunk_id: chunkIdForDoc(doc, index, boundary.start, boundary.end),
      chunk_index: index,
      start_offset: boundary.start,
      end_offset: boundary.end,
      text
    };
  }).filter((chunk) => String(chunk.text || '').trim());
}

function wikiEmbeddingFingerprint(config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  return JSON.stringify({
    schema: WIKI_VECTOR_SCHEMA_VERSION,
    text: WIKI_VECTOR_TEXT_VERSION,
    chunking: WIKI_VECTOR_CHUNK_VERSION,
    provider: cfg.provider,
    model: cfg.model,
    dimensions: cfg.dimensions,
    device: cfg.provider === 'local_transformers' ? cfg.device : '',
    dtype: cfg.provider === 'local_transformers' ? cfg.dtype : '',
    normalized: true
  });
}

function wikiVectorTableName(config: any = {}) {
  const suffix = crypto.createHash('sha256').update(wikiEmbeddingFingerprint(config)).digest('hex').slice(0, 16);
  return `wiki_docs_${suffix}`;
}

function wikiVectorHash(doc, config: any = {}) {
  return String(Math.max(0, Number(doc?.revision || 0) || 0));
}

function chunkIdForDoc(doc, index, startOffset, endOffset) {
  const source = [
    String(doc?.id || ''),
    String(doc?.revision || ''),
    String(index || 0),
    String(startOffset || 0),
    String(endOffset || 0)
  ].join(':');
  return `wch_${crypto.createHash('sha256').update(source).digest('hex').slice(0, 24)}`;
}

function vectorTableCacheKey(dataRoot, config: any = {}) {
  return `${wikiVectorDirKey(dataRoot)}\n${wikiVectorTableName(config)}`;
}

function getCachedTableExists(cacheKey) {
  const cached = vectorTableExistsCache.get(cacheKey);
  if (!cached) return null;
  if (Date.now() - Number(cached.createdAt || 0) > WIKI_VECTOR_TABLE_EXISTS_TTL_MS) {
    vectorTableExistsCache.delete(cacheKey);
    return null;
  }
  return cached.exists === true;
}

function setCachedTableExists(cacheKey, exists) {
  vectorTableExistsCache.set(cacheKey, {
    exists: exists === true,
    createdAt: Date.now()
  });
}

function clearWikiVectorTableExistsCache(dataRoot = null) {
  if (!dataRoot) {
    vectorTableExistsCache.clear();
    return;
  }
  const prefix = `${wikiVectorDirKey(dataRoot)}\n`;
  for (const key of Array.from(vectorTableExistsCache.keys())) {
    if (String(key).startsWith(prefix)) vectorTableExistsCache.delete(key);
  }
}

async function ensureWikiVectorConfigCache(dataRoot, config: any = {}) {
  const dirKey = wikiVectorDirKey(dataRoot);
  const fingerprint = wikiEmbeddingFingerprint(config);
  const previous = vectorConfigFingerprintByDir.get(dirKey);
  if (previous && previous !== fingerprint) {
    await closeWikiVectorDbs(dataRoot);
  }
  vectorConfigFingerprintByDir.set(dirKey, fingerprint);
}

async function openWikiVectorDb(dataRoot, options: any = {}) {
  const dirKey = wikiVectorDirKey(dataRoot);
  const cached = vectorDbCache.get(dirKey);
  if (cached) return cached;
  if (!options.create && !wikiVectorDirExists(dataRoot)) return null;
  const result = tryLoadLanceModule();
  if (!result.loaded) {
    const detail = result.errors.slice(0, 3).join(' | ');
    throw new Error(detail ? `wiki_lancedb_unavailable:${detail}` : 'wiki_lancedb_unavailable');
  }
  const dir = wikiVectorDir(dataRoot);
  if (options.create) {
    fs.mkdirSync(dir, { recursive: true });
  } else if (!wikiVectorDirExists(dataRoot)) {
    return null;
  }
  const connectionPromise = result.loaded.connect(dir).catch((err) => {
    vectorDbCache.delete(dirKey);
    throw err;
  });
  vectorDbCache.set(dirKey, connectionPromise);
  return connectionPromise;
}

function normalizeOpenTableOptions(options: any = {}) {
  if (Array.isArray(options)) return { createRows: options };
  if (!options) return { createRows: [] };
  return {
    createRows: Array.isArray(options.createRows) ? options.createRows : [],
    create: options.create === true
  };
}

async function openWikiVectorTableWithState(dataRoot, config: any = {}, options: any = {}) {
  await ensureWikiVectorConfigCache(dataRoot, config);
  const tableName = wikiVectorTableName(config);
  const cacheKey = vectorTableCacheKey(dataRoot, config);
  const cached = vectorTableCache.get(cacheKey);
  if (cached) return { table: await cached, created: false };
  const normalized = normalizeOpenTableOptions(options);
  const createRows = normalized.createRows;
  const create = normalized.create || createRows.length > 0;
  if (!create && getCachedTableExists(cacheKey) === false) {
    return { table: null, created: false };
  }
  const statePromise = (async () => {
    const db = await openWikiVectorDb(dataRoot, { create });
    if (!db) {
      setCachedTableExists(cacheKey, false);
      return { table: null, created: false };
    }
    const names = (await db.tableNames()) || [];
    if (names.includes(tableName)) {
      setCachedTableExists(cacheKey, true);
      return { table: await db.openTable(tableName), created: false };
    }
    if (!Array.isArray(createRows) || createRows.length === 0) {
      setCachedTableExists(cacheKey, false);
      return { table: null, created: false };
    }
    try {
      const table = await db.createTable(tableName, createRows);
      setCachedTableExists(cacheKey, true);
      return { table, created: true };
    } catch (err) {
      const refreshed = (await db.tableNames()) || [];
      if (refreshed.includes(tableName)) {
        setCachedTableExists(cacheKey, true);
        return { table: await db.openTable(tableName), created: false };
      }
      throw err;
    }
  })().then((state) => {
    if (!state.table) vectorTableCache.delete(cacheKey);
    return state;
  }).catch((err) => {
    vectorTableCache.delete(cacheKey);
    vectorTableExistsCache.delete(cacheKey);
    throw err;
  });
  vectorTableCache.set(cacheKey, statePromise.then((state) => state.table));
  return statePromise;
}

async function openWikiVectorTable(dataRoot, config: any = {}, options: any = {}) {
  return openWikiVectorTableWithState(dataRoot, config, options).then((state) => {
    const table = state.table;
    const cacheKey = vectorTableCacheKey(dataRoot, config);
    if (!table) vectorTableCache.delete(cacheKey);
    return table;
  });
}

async function countWikiVectorRows(table) {
  if (!table || typeof table.countRows !== 'function') return 0;
  try {
    return Math.max(0, Number(await table.countRows()) || 0);
  } catch {
    return 0;
  }
}

async function listWikiVectorIndices(table) {
  if (!table || typeof table.listIndices !== 'function') return [];
  try {
    const indices = await table.listIndices();
    return Array.isArray(indices) ? indices : [];
  } catch {
    return [];
  }
}

function indexExists(indices, column) {
  const target = String(column || '').trim();
  return (Array.isArray(indices) ? indices : []).some((row) => {
    const columns = Array.isArray(row?.columns) ? row.columns.map((value) => String(value || '')) : [];
    return columns.includes(target) || String(row?.name || '') === `${target}_idx`;
  });
}

function vectorIndexPartitions(rowCount) {
  const count = Math.max(0, Number(rowCount || 0) || 0);
  return Math.max(64, Math.min(1024, Math.round(Math.sqrt(count))));
}

async function createWikiVectorIndex(table, column, options: any = {}) {
  if (!table || typeof table.createIndex !== 'function') return { created: false, skipped: true, reason: 'createIndex_unavailable' };
  const before = await listWikiVectorIndices(table);
  if (indexExists(before, column)) return { created: false, skipped: true, reason: 'already_exists' };
  try {
    await table.createIndex(column, options);
    if (typeof table.waitForIndex === 'function') {
      await table.waitForIndex([`${column}_idx`], 120).catch(() => {});
    }
    if (typeof table.prewarmIndex === 'function') {
      await table.prewarmIndex(`${column}_idx`).catch(() => {});
    }
    return { created: true, skipped: false, reason: '' };
  } catch (err) {
    return { created: false, skipped: false, reason: err?.message || String(err || 'index_create_failed') };
  }
}

async function ensureWikiVectorTableIndexes(table) {
  const out: any = {
    rowCount: await countWikiVectorRows(table),
    vector: { created: false, skipped: true, reason: '' },
    docId: { created: false, skipped: true, reason: '' }
  };
  if (!table) return out;
  out.docId = await createWikiVectorIndex(table, 'doc_id');
  if (out.rowCount < WIKI_VECTOR_INDEX_MIN_ROWS) {
    out.vector = { created: false, skipped: true, reason: `row_count_below_${WIKI_VECTOR_INDEX_MIN_ROWS}` };
    return out;
  }
  const lance = tryLoadLanceModule();
  const config = lance.loaded?.Index?.ivfPq
    ? {
        config: lance.loaded.Index.ivfPq({
          distanceType: WIKI_VECTOR_DISTANCE_TYPE,
          numSubVectors: 24,
          numPartitions: vectorIndexPartitions(out.rowCount)
        })
      }
    : {};
  out.vector = await createWikiVectorIndex(table, 'vector', config);
  return out;
}

async function getWikiVectorDiagnostics(dataRoot, config: any = {}) {
  const support = getWikiVectorSupportStatus(config);
  if (!support.ok || !wikiVectorDirExists(dataRoot)) {
    return {
      ...support,
      rowCount: 0,
      indices: [],
      vectorIndexReady: false,
      docIdIndexReady: false
    };
  }
  const table = await openWikiVectorTable(dataRoot, config, null);
  if (!table) {
    return {
      ...support,
      rowCount: 0,
      indices: [],
      vectorIndexReady: false,
      docIdIndexReady: false
    };
  }
  const [rowCount, indices] = await Promise.all([
    countWikiVectorRows(table),
    listWikiVectorIndices(table)
  ]);
  return {
    ...support,
    rowCount,
    indices,
    vectorIndexReady: indexExists(indices, 'vector'),
    docIdIndexReady: indexExists(indices, 'doc_id')
  };
}

async function wikiVectorTableExists(dataRoot, config: any = {}) {
  if (!isWikiVectorSupportAvailable(config)) return false;
  if (!wikiVectorDirExists(dataRoot)) return false;
  const table = await openWikiVectorTable(dataRoot, config, null);
  return Boolean(table);
}

function wikiVectorSearchCacheKey(dataRoot, query, limit, cacheVersion = '', config: any = {}) {
  return [
    wikiVectorDirKey(dataRoot),
    wikiVectorTableName(config),
    WIKI_VECTOR_DISTANCE_TYPE,
    String(cacheVersion || ''),
    Math.max(1, Math.min(100, Number(limit || 20))),
    String(query || '').trim()
  ].join('\n');
}

function cloneVectorRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({ ...row }));
}

function getCachedWikiVectorSearch(key) {
  const cached = vectorSearchCache.get(key);
  if (!cached) return null;
  if (Date.now() - Number(cached.createdAt || 0) > WIKI_VECTOR_SEARCH_CACHE_TTL_MS) {
    vectorSearchCache.delete(key);
    return null;
  }
  return cloneVectorRows(cached.rows);
}

function setCachedWikiVectorSearch(key, rows) {
  vectorSearchCache.set(key, {
    createdAt: Date.now(),
    rows: cloneVectorRows(rows)
  });
  while (vectorSearchCache.size > WIKI_VECTOR_SEARCH_CACHE_MAX) {
    const firstKey = vectorSearchCache.keys().next().value;
    if (!firstKey) break;
    vectorSearchCache.delete(firstKey);
  }
}

function clearWikiVectorSearchCache(dataRoot) {
  const prefix = `${wikiVectorDirKey(dataRoot)}\n`;
  for (const key of Array.from(vectorSearchCache.keys())) {
    if (String(key).startsWith(prefix)) vectorSearchCache.delete(key);
  }
}

function normalizeEmbeddingVector(raw, expectedDimensions, options: any = {}) {
  const vector = Array.isArray(raw) || ArrayBuffer.isView(raw) ? Array.from(raw as any) : [];
  if (!vector.length) throw new Error('embedding_empty_vector');
  const allowTruncate = options.allowTruncate === true;
  const sized = expectedDimensions > 0 && allowTruncate && vector.length > expectedDimensions
    ? vector.slice(0, expectedDimensions)
    : vector;
  if (expectedDimensions > 0 && sized.length !== expectedDimensions) {
    throw new Error(`embedding_dimension_mismatch:${expectedDimensions}:${vector.length}`);
  }
  const floats = sized.map((value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('embedding_non_finite_value');
    return n;
  });
  const norm = Math.sqrt(floats.reduce((sum, value) => sum + value * value, 0)) || 1;
  return floats.map((value) => value / norm);
}

function normalizeEmbeddingResponse(payload, count, expectedDimensions) {
  if (Array.isArray(payload?.data)) {
    const sorted = [...payload.data].sort((a, b) => Number(a?.index || 0) - Number(b?.index || 0));
    const vectors = sorted.map((item) => normalizeEmbeddingVector(item?.embedding, expectedDimensions));
    if (vectors.length !== count) throw new Error(`embedding_count_mismatch:${count}:${vectors.length}`);
    return vectors;
  }
  if (Array.isArray(payload?.embeddings)) {
    const vectors = payload.embeddings.map((item) => normalizeEmbeddingVector(item, expectedDimensions));
    if (vectors.length !== count) throw new Error(`embedding_count_mismatch:${count}:${vectors.length}`);
    return vectors;
  }
  if (Array.isArray(payload?.embedding) && count === 1) {
    return [normalizeEmbeddingVector(payload.embedding, expectedDimensions)];
  }
  throw new Error('embedding_response_invalid');
}

function embeddingToken(config) {
  const tokenEnv = String(config.tokenEnv || '').trim();
  return tokenEnv ? String(process.env[tokenEnv] || '').trim() : '';
}

function appendUrlPath(url, suffix) {
  const next = new URL(url.toString());
  next.pathname = `${next.pathname.replace(/\/+$/g, '')}/${String(suffix || '').replace(/^\/+/g, '')}`;
  return next.toString();
}

function openAiEmbeddingUrls(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return [];
  const base = new URL(raw);
  const lowerPath = base.pathname.replace(/\/+$/g, '').toLowerCase();
  if (lowerPath.endsWith('/embeddings')) return [base.toString()];
  if (lowerPath.endsWith('/api/v1') || lowerPath.endsWith('/v1')) return [appendUrlPath(base, 'embeddings')];
  if (lowerPath.endsWith('/api')) return [appendUrlPath(base, 'embeddings'), appendUrlPath(base, 'v1/embeddings')];
  return [
    appendUrlPath(base, 'api/v1/embeddings'),
    appendUrlPath(base, 'v1/embeddings'),
    appendUrlPath(base, 'api/embeddings')
  ];
}

async function postOpenAiEmbedding(url, texts, config) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  const headers: any = { 'Content-Type': 'application/json' };
  const token = embeddingToken(config);
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        input: texts,
        encoding_format: 'float'
      }),
      signal: controller.signal
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`embedding_http_${response.status}:${text.slice(0, 300)}`);
    }
    let payload: any;
    try {
      payload = JSON.parse(text || '{}');
    } catch {
      throw new Error('embedding_response_not_json');
    }
    return normalizeEmbeddingResponse(payload, texts.length, config.dimensions);
  } finally {
    clearTimeout(timer);
  }
}

async function embedOpenAiCompatible(texts, config) {
  const urls = openAiEmbeddingUrls(config.baseUrl);
  let lastError: any = null;
  for (const url of urls) {
    try {
      return await postOpenAiEmbedding(url, texts, config);
    } catch (err) {
      lastError = err;
      const message = String(err?.message || err || '');
      if (!message.includes('embedding_http_404')) break;
    }
  }
  throw lastError || new Error('embedding_request_failed');
}

function localEmbeddingCacheKey(config) {
  const root = localTransformersModelRoot();
  const cfg = normalizeWikiEmbeddingConfig(config);
  return [
    root,
    localTransformersRuntimeModel(cfg.model || DEFAULT_LOCAL_EMBEDDING_MODEL),
    cfg.device,
    'webgpu-fp32-cpu-q8'
  ].join('|');
}

function localEmbeddingRuntimeStatusKey(config) {
  return localEmbeddingCacheKey(config);
}

function getLocalEmbeddingRuntimeStatus(config) {
  if (typeof localEmbeddingRuntimeStatusProvider === 'function') {
    try {
      const provided = localEmbeddingRuntimeStatusProvider(config);
      if (provided && typeof provided === 'object') return provided;
    } catch {
      // Runtime status is informational; support checks should still continue.
    }
  }
  return localEmbeddingRuntimeStatusByKey.get(localEmbeddingRuntimeStatusKey(config)) || null;
}

function setLocalEmbeddingRunner(runner) {
  localEmbeddingRunner = typeof runner === 'function' ? runner : null;
}

function clearLocalEmbeddingRunner() {
  localEmbeddingRunner = null;
}

function setLocalEmbeddingRuntimeStatusProvider(provider) {
  localEmbeddingRuntimeStatusProvider = typeof provider === 'function' ? provider : null;
}

function clearLocalEmbeddingRuntimeStatusProvider() {
  localEmbeddingRuntimeStatusProvider = null;
}

function configureTransformersEnv(transformers, modelRoot) {
  const env = transformers?.env;
  if (env && typeof env === 'object') {
    env.cacheDir = modelRoot;
    env.allowLocalModels = true;
    env.localModelPath = modelRoot;
    env.allowRemoteModels = false;
  }
}

function localEmbeddingModelOptions(config, device, dtype = null) {
  return {
    device,
    dtype: normalizeLocalEmbeddingDtype(dtype || config.dtype)
  };
}

function recordLocalEmbeddingRuntimeStatus(key, status: any = {}) {
  localEmbeddingRuntimeStatusByKey.set(key, {
    runtimeDevice: String(status.runtimeDevice || ''),
    fallbackReason: String(status.fallbackReason || '')
  });
}

async function loadPipelineEmbeddingRuntime(transformers, runtimeModel, cfg, device, dtype = null) {
  const pipeline = transformers?.pipeline;
  if (typeof pipeline !== 'function') throw new Error('local_transformers_pipeline_unavailable');
  const extractor = await pipeline('feature-extraction', runtimeModel, localEmbeddingModelOptions(cfg, device, dtype));
  return { kind: 'pipeline', extractor, runtimeDevice: device };
}

async function loadLocalEmbeddingRuntime(config) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const model = String(cfg.model || DEFAULT_LOCAL_EMBEDDING_MODEL).trim() || DEFAULT_LOCAL_EMBEDDING_MODEL;
  const runtimeModel = localTransformersRuntimeModel(model);
  const modelRoot = localTransformersModelRoot();
  if (!modelRoot || !hasAnyRequiredLocalEmbeddingModelFiles(model, cfg)) {
    throw new Error(`local_transformers_model_missing:${model}`);
  }
  const key = localEmbeddingCacheKey({ ...cfg, model });
  if (!localEmbeddingPipelineCache.has(key)) {
    localEmbeddingPipelineCache.set(key, (async () => {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const transformers = require('@huggingface/transformers');
      configureTransformersEnv(transformers, modelRoot);
      let firstError: any = null;
      const candidates = localEmbeddingRuntimeCandidates(cfg)
        .filter((candidate) => hasRequiredLocalEmbeddingModelFiles(model, candidate.dtype));
      for (const candidate of candidates) {
        try {
          const runtime = await loadPipelineEmbeddingRuntime(transformers, runtimeModel, cfg, candidate.device, candidate.dtype);
          recordLocalEmbeddingRuntimeStatus(key, {
            runtimeDevice: runtime.runtimeDevice,
            fallbackReason: firstError ? (firstError.message || String(firstError)) : ''
          });
          return runtime;
        } catch (err) {
          firstError = firstError || err;
        }
      }
      throw firstError || new Error('local_transformers_runtime_unavailable');
    })());
  }
  try {
    return await localEmbeddingPipelineCache.get(key);
  } catch (err) {
    localEmbeddingPipelineCache.delete(key);
    localEmbeddingRuntimeStatusByKey.delete(key);
    throw err;
  }
}

function rowsFromLocalEmbeddingTensor(output, count, expectedDimensions, options: any = {}) {
  const data = output?.data || [];
  const dims = Array.isArray(output?.dims) ? output.dims.map(Number) : [];
  if (!data.length) throw new Error('local_transformers_embedding_empty');
  if (dims.length === 1 && count === 1) {
    return [normalizeEmbeddingVector(data, expectedDimensions, options)];
  }
  const rowCount = dims.length >= 2 ? dims[0] : count;
  const dimensions = dims.length >= 2 ? dims[dims.length - 1] : Math.floor(data.length / Math.max(1, count));
  if (rowCount !== count) throw new Error(`embedding_count_mismatch:${count}:${rowCount}`);
  if (!Number.isInteger(dimensions) || dimensions <= 0) throw new Error('local_transformers_embedding_dimensions_invalid');
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    const start = index * dimensions;
    const row = ArrayBuffer.isView(data) && typeof (data as any).subarray === 'function'
      ? (data as any).subarray(start, start + dimensions)
      : Array.prototype.slice.call(data, start, start + dimensions);
    rows.push(normalizeEmbeddingVector(row, expectedDimensions, options));
  }
  return rows;
}

function e5Prompt(text, inputType) {
  const clean = String(text || '').trim();
  return inputType === 'query'
    ? `query: ${clean}`
    : `passage: ${clean}`;
}

function embeddingInputType(options: any = {}) {
  return String(options.inputType || options.input_type || 'document').trim().toLowerCase() === 'query'
    ? 'query'
    : 'document';
}

async function embedLocalTransformers(texts, config, options: any = {}) {
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  const runtime = await loadLocalEmbeddingRuntime(config);
  const inputType = embeddingInputType(options);
  const prompted = cleanTexts.map((text) => e5Prompt(text, inputType));
  const output = await runtime.extractor(prompted, {
    pooling: 'mean',
    normalize: true,
    padding: true,
    truncation: true,
    max_length: E5_MAX_TOKENS
  });
  return rowsFromLocalEmbeddingTensor(output, cleanTexts.length, config.dimensions);
}

async function embedTextsDirect(texts, config: any = {}, options: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const status = getWikiEmbeddingRuntimeStatus(cfg);
  if (!status.enabled) {
    throw new Error(`${status.reason}:${(status.errors || []).join(' | ')}`);
  }
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  if (cfg.provider === 'openai_compatible') {
    return embedOpenAiCompatible(cleanTexts, cfg);
  }
  if (cfg.provider === 'local_transformers') {
    return embedLocalTransformers(cleanTexts, cfg, options);
  }
  throw new Error(`embedding_provider_unsupported:${cfg.provider}`);
}

async function embedTexts(texts, config: any = {}, options: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  if (cfg.provider === 'local_transformers' && typeof localEmbeddingRunner === 'function') {
    const status = getWikiEmbeddingRuntimeStatus(cfg);
    if (!status.enabled) {
      throw new Error(`${status.reason}:${(status.errors || []).join(' | ')}`);
    }
    const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
    return localEmbeddingRunner(cleanTexts, cfg, options);
  }
  return embedTextsDirect(texts, cfg, options);
}

function embeddingTextBatchSizeFor(config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  if (cfg.provider === 'local_transformers') {
    return cfg.device === 'cpu'
      ? LOCAL_TRANSFORMERS_CPU_EMBEDDING_TEXT_BATCH_MAX
      : LOCAL_TRANSFORMERS_WEBGPU_EMBEDDING_TEXT_BATCH_MAX;
  }
  if (cfg.provider === 'openai_compatible') return OPENAI_COMPATIBLE_EMBEDDING_TEXT_BATCH_MAX;
  return OPENAI_COMPATIBLE_EMBEDDING_TEXT_BATCH_MAX;
}

async function embedDocumentTextsBatched(texts, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  if (!cleanTexts.length) return [];
  const batchSize = Math.max(1, embeddingTextBatchSizeFor(cfg));
  const vectors = [];
  for (let offset = 0; offset < cleanTexts.length; offset += batchSize) {
    const batchTexts = cleanTexts.slice(offset, offset + batchSize);
    const batchVectors = await embedTexts(batchTexts, cfg, { inputType: 'document' });
    if (!Array.isArray(batchVectors) || batchVectors.length !== batchTexts.length) {
      throw new Error(`embedding_count_mismatch:${batchTexts.length}:${Array.isArray(batchVectors) ? batchVectors.length : 0}`);
    }
    vectors.push(...batchVectors);
  }
  return vectors;
}

async function closeLocalEmbeddingRuntimes() {
  const errors = [];
  const runtimes = [];
  for (const promise of Array.from(localEmbeddingPipelineCache.values())) {
    try {
      const runtime = await Promise.resolve(promise);
      if (runtime) runtimes.push(runtime);
    } catch (err) {
      errors.push(err && err.message ? err.message : String(err || 'local_embedding_runtime_close_failed'));
    }
  }
  localEmbeddingPipelineCache.clear();
  localEmbeddingTokenizerCache.clear();
  localEmbeddingRuntimeStatusByKey.clear();
  for (const runtime of runtimes) {
    for (const target of [runtime.extractor, runtime.model, runtime.tokenizer]) {
      if (target && typeof target.dispose === 'function') {
        try {
          await target.dispose();
        } catch (err) {
          errors.push(err && err.message ? err.message : String(err || 'local_embedding_runtime_dispose_failed'));
        }
      }
    }
  }
  return { ok: errors.length === 0, closed: runtimes.length, errors };
}

async function rowsForDocs(docs, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const cleanDocs = (Array.isArray(docs) ? docs : [docs]).filter((doc) => doc && String(doc.id || '').trim());
  if (!cleanDocs.length) return [];
  const chunkItems = [];
  for (const doc of cleanDocs) {
    const chunks = await buildWikiVectorChunks(doc, cfg);
    chunks.forEach((chunk) => chunkItems.push({ doc, chunk }));
  }
  if (!chunkItems.length) return [];
  const texts = chunkItems.map((item) => item.chunk.text);
  const vectors = await embedDocumentTextsBatched(texts, cfg);
  return chunkItems.map(({ doc, chunk }, index) => ({
    chunk_id: String(chunk.chunk_id || ''),
    doc_id: String(doc.id || ''),
    chunk_index: Number(chunk.chunk_index || 0),
    start_offset: Number(chunk.start_offset || 0),
    end_offset: Number(chunk.end_offset || 0),
    indexed_revision: Math.max(0, Number(doc.revision || 0) || 0),
    embedding_provider: cfg.provider,
    embedding_model: cfg.model,
    embedding_dimensions: cfg.dimensions,
    vector: vectors[index]
  }));
}

function docIdDeleteFilter(docIds) {
  const ids = [
    ...new Set(
      (Array.isArray(docIds) ? docIds : [docIds])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ];
  if (!ids.length) return '';
  return ids.map((id) => `doc_id = '${escapeSqlString(id)}'`).join(' OR ');
}

async function upsertWikiVectorDocs(dataRoot, docs, config: any = {}, options: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const writeOptions = asObject(options);
  const appendOnly = writeOptions.appendOnly === true;
  const deferIndexes = writeOptions.deferIndexes === true;
  const support = getWikiVectorSupportStatus(cfg);
  if (!support.ok) {
    throw new Error(vectorUnavailableError(support));
  }
  const rows = await rowsForDocs(docs, cfg);
  if (!rows.length) return { ok: true, count: 0, doc_ids: [], indexed_revisions: {}, vector_hashes: {} };
  const state = await openWikiVectorTableWithState(dataRoot, cfg, { createRows: rows });
  const table = state.table;
  if (!table) throw new Error('wiki_lancedb_table_unavailable');
  if (!state.created && !appendOnly && typeof table.delete === 'function') {
    await table.delete(docIdDeleteFilter(rows.map((row) => row.doc_id)));
  }
  if (!state.created && typeof table.add !== 'function') {
    throw new Error('wiki_lancedb_add_unavailable');
  }
  if (!state.created) await table.add(rows);
  if (!deferIndexes) await ensureWikiVectorTableIndexes(table).catch(() => null);
  clearWikiVectorSearchCache(dataRoot);
  clearWikiVectorTableExistsCache(dataRoot);
  return {
    ok: true,
    count: rows.length,
    mode: String(writeOptions.mode || 'incremental'),
    append_only: appendOnly,
    deferred_indexes: deferIndexes,
    doc_ids: [...new Set(rows.map((row) => row.doc_id))],
    indexed_revisions: Object.fromEntries(rows.map((row) => [row.doc_id, row.indexed_revision])),
    vector_hashes: Object.fromEntries(rows.map((row) => [row.doc_id, '']))
  };
}

async function finalizeWikiVectorWrites(dataRoot, config: any = {}, options: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const writeOptions = asObject(options);
  const mode = String(writeOptions.mode || 'incremental');
  const writeBatches = Math.max(0, Math.floor(Number(writeOptions.writeBatches || 0)));
  const recoveredFinalizePending = Math.max(
    0,
    Math.floor(Number(writeOptions.recoveredFinalizePending || 0))
  );
  if (!wikiVectorDirExists(dataRoot)) {
    return { ok: true, skipped: true, reason: 'vector_dir_missing', mode, writeBatches };
  }
  const table = await openWikiVectorTable(dataRoot, cfg, null);
  if (!table) {
    return { ok: true, skipped: true, reason: 'vector_table_missing', mode, writeBatches };
  }
  const shouldOptimize = mode === 'full_rebuild' || writeBatches >= 20 || recoveredFinalizePending >= 20;
  let optimized = false;
  if (shouldOptimize && typeof table.optimize === 'function') {
    await table.optimize();
    optimized = true;
  }
  const indexes = await ensureWikiVectorTableIndexes(table);
  const indexFailures = [indexes.docId, indexes.vector]
    .filter((result) => result && result.created === false && result.skipped === false)
    .map((result) => String(result.reason || 'index_create_failed'));
  if (indexFailures.length > 0) {
    throw new Error(`wiki_vector_finalize_index_failed:${indexFailures.join(' | ')}`);
  }
  clearWikiVectorSearchCache(dataRoot);
  clearWikiVectorTableExistsCache(dataRoot);
  return {
    ok: true,
    skipped: false,
    mode,
    writeBatches,
    optimized,
    indexes
  };
}

async function deleteWikiVectorDoc(dataRoot, docId, config: any = {}) {
  const out = await deleteWikiVectorDocs(dataRoot, [docId], config);
  return { ok: true, skipped: out.skipped, doc_id: String(docId || '') };
}

async function deleteWikiVectorDocs(dataRoot, docIds, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const ids = (Array.isArray(docIds) ? docIds : [docIds]).map((id) => String(id || '').trim()).filter(Boolean);
  if (!ids.length) return { ok: true, count: 0, skipped: true };
  if (!isWikiVectorSupportAvailable(cfg)) {
    clearWikiVectorSearchCache(dataRoot);
    return { ok: true, count: ids.length, skipped: true };
  }
  if (!wikiVectorDirExists(dataRoot)) {
    clearWikiVectorSearchCache(dataRoot);
    return { ok: true, count: ids.length, skipped: true };
  }
  const table = await openWikiVectorTable(dataRoot, cfg, null);
  if (!table) {
    clearWikiVectorSearchCache(dataRoot);
    return { ok: true, count: ids.length, skipped: true };
  }
  if (typeof table.delete !== 'function') {
    throw new Error('wiki_lancedb_delete_unavailable');
  }
  await table.delete(docIdDeleteFilter(ids));
  clearWikiVectorSearchCache(dataRoot);
  return { ok: true, count: ids.length, skipped: false };
}

async function resetWikiVectorIndex(dataRoot, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const support = getWikiVectorSupportStatus(cfg);
  if (!support.ok) {
    throw new Error(vectorUnavailableError(support));
  }
  await closeWikiVectorDbs(dataRoot);
  if (!wikiVectorDirExists(dataRoot)) {
    clearWikiVectorSearchCache(dataRoot);
    clearWikiVectorTableExistsCache(dataRoot);
    return { ok: true, dropped: false, tableName: wikiVectorTableName(cfg) };
  }
  const db = await openWikiVectorDb(dataRoot, { create: false });
  if (!db) {
    clearWikiVectorSearchCache(dataRoot);
    clearWikiVectorTableExistsCache(dataRoot);
    return { ok: true, dropped: false, tableName: wikiVectorTableName(cfg) };
  }
  const tableName = wikiVectorTableName(cfg);
  const names = (await db.tableNames()) || [];
  const vectorTableNames = names.filter((name) => String(name || '').startsWith('wiki_docs_'));
  if (vectorTableNames.length && typeof db.dropTable !== 'function') {
    throw new Error('wiki_lancedb_drop_table_unavailable');
  }
  let dropped = false;
  for (const name of vectorTableNames) {
    if (name !== tableName) {
      await db.dropTable(name).catch(() => {});
      dropped = true;
    }
  }
  if (!names.includes(tableName)) {
    clearWikiVectorSearchCache(dataRoot);
    clearWikiVectorTableExistsCache(dataRoot);
    return { ok: true, dropped, tableName };
  }
  await db.dropTable(tableName);
  dropped = true;
  await closeWikiVectorDbs(dataRoot);
  clearWikiVectorSearchCache(dataRoot);
  clearWikiVectorTableExistsCache(dataRoot);
  return { ok: true, dropped, tableName };
}

async function searchWikiVectorDocs(dataRoot, query, options: any = {}) {
  const config = options.embeddingConfig || options.config || options.wikiConfig || options;
  if (!isWikiVectorSupportAvailable(config)) return [];
  if (!wikiVectorDirExists(dataRoot)) return [];
  const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
  const cacheKey = wikiVectorSearchCacheKey(dataRoot, query, limit, options.cacheVersion, config);
  const cachedRows = getCachedWikiVectorSearch(cacheKey);
  if (cachedRows) return cachedRows;
  const table = await openWikiVectorTable(dataRoot, config, null);
  if (!table) return [];
  if (typeof table.search !== 'function') {
    throw new Error('wiki_lancedb_search_unavailable');
  }
  const [vector] = await embedTexts([query], config, { inputType: 'query' });
  let vectorQuery = table.search(vector);
  if (typeof vectorQuery.distanceType === 'function') {
    vectorQuery = vectorQuery.distanceType(WIKI_VECTOR_DISTANCE_TYPE);
  }
  if (typeof vectorQuery.nprobes === 'function') {
    vectorQuery = vectorQuery.nprobes(WIKI_VECTOR_INDEX_NPROBES);
  }
  if (typeof vectorQuery.refineFactor === 'function') {
    vectorQuery = vectorQuery.refineFactor(WIKI_VECTOR_INDEX_REFINE_FACTOR);
  }
  if (typeof vectorQuery.select === 'function') {
    vectorQuery = vectorQuery.select(WIKI_VECTOR_RESULT_COLUMNS);
  }
  const rows = await vectorQuery.limit(limit).toArray();
  const out = rows.map((row, index) => ({
    chunk_id: String(row.chunk_id || ''),
    doc_id: String(row.doc_id || ''),
    chunk_index: Number(row.chunk_index || 0),
    start_offset: Number(row.start_offset || 0),
    end_offset: Number(row.end_offset || 0),
    indexed_revision: Number(row.indexed_revision || 0),
    metric: WIKI_VECTOR_DISTANCE_TYPE,
    distance: Number.isFinite(Number(row._distance)) ? Number(row._distance) : index,
    score: Number.isFinite(Number(row._distance)) ? Number(row._distance) : index
  }));
  setCachedWikiVectorSearch(cacheKey, out);
  return cloneVectorRows(out);
}

function cacheKeyMatchesDataRoot(cacheKey, dataRoot) {
  if (!dataRoot) return true;
  return String(cacheKey || '').startsWith(`${wikiVectorDirKey(dataRoot)}\n`) || String(cacheKey || '') === wikiVectorDirKey(dataRoot);
}

async function closeResolvedHandle(handle, closeErrors) {
  try {
    const resolved = await handle;
    if (resolved && typeof resolved.close === 'function') {
      await resolved.close();
      return true;
    }
  } catch (err) {
    closeErrors.push(err && err.message ? err.message : String(err || 'close_failed'));
  }
  return false;
}

async function closeWikiVectorDbs(dataRoot = null) {
  const closeErrors = [];
  const closedTables = new Set();
  const closedDbs = new Set();
  for (const [key, tablePromise] of Array.from(vectorTableCache.entries())) {
    if (!cacheKeyMatchesDataRoot(key, dataRoot)) continue;
    vectorTableCache.delete(key);
    const table = await Promise.resolve(tablePromise).catch((err) => {
      closeErrors.push(err && err.message ? err.message : String(err || 'table_close_failed'));
      return null;
    });
    if (!table || closedTables.has(table)) continue;
    closedTables.add(table);
    await closeResolvedHandle(Promise.resolve(table), closeErrors);
  }
  for (const [key, dbPromise] of Array.from(vectorDbCache.entries())) {
    if (!cacheKeyMatchesDataRoot(key, dataRoot)) continue;
    vectorDbCache.delete(key);
    const db = await Promise.resolve(dbPromise).catch((err) => {
      closeErrors.push(err && err.message ? err.message : String(err || 'db_close_failed'));
      return null;
    });
    if (!db || closedDbs.has(db)) continue;
    closedDbs.add(db);
    await closeResolvedHandle(Promise.resolve(db), closeErrors);
  }
  if (dataRoot) {
    clearWikiVectorSearchCache(dataRoot);
    clearWikiVectorTableExistsCache(dataRoot);
    vectorConfigFingerprintByDir.delete(wikiVectorDirKey(dataRoot));
  } else {
    vectorSearchCache.clear();
    vectorTableExistsCache.clear();
    vectorConfigFingerprintByDir.clear();
  }
  return {
    ok: closeErrors.length === 0,
    closedTables: closedTables.size,
    closedDbs: closedDbs.size,
    errors: closeErrors
  };
}

module.exports = {
  getWikiVectorSupportStatus,
  isWikiEmbeddingEnabled,
  wikiVectorHash,
  embedTexts,
  embedTextsDirect,
  upsertWikiVectorDocs,
  finalizeWikiVectorWrites,
  deleteWikiVectorDocs,
  deleteWikiVectorDoc,
  resetWikiVectorIndex,
  wikiVectorTableExists,
  searchWikiVectorDocs,
  getWikiVectorDiagnostics,
  closeWikiVectorDbs,
  closeLocalEmbeddingRuntimes,
  localEmbeddingRuntimeStatusKey,
  setLocalEmbeddingRunner,
  clearLocalEmbeddingRunner,
  setLocalEmbeddingRuntimeStatusProvider,
  clearLocalEmbeddingRuntimeStatusProvider
};
