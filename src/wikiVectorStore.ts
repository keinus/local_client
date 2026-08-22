const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { resolveTransformersModelRoot } = require('./paths');

const DEFAULT_EMBEDDING_TIMEOUT_MS = 60000;
const DEFAULT_LOCAL_EMBEDDING_MODEL = 'intfloat/multilingual-e5-small';
const DEFAULT_LOCAL_EMBEDDING_RUNTIME_MODEL = 'intfloat/multilingual-e5-small';
const DEFAULT_LOCAL_EMBEDDING_DIMENSIONS = 384;
const DEFAULT_LOCAL_EMBEDDING_DEVICE = 'auto';
const DEFAULT_LOCAL_EMBEDDING_DTYPE = 'q8';
const E5_MAX_TOKENS = 512;
const E5_BODY_TARGET_TOKENS = 448;
const E5_BODY_OVERLAP_TOKENS = 32;
const E5_METADATA_TARGET_TOKENS = E5_MAX_TOKENS - E5_BODY_TARGET_TOKENS;
const OPENAI_COMPATIBLE_EMBEDDING_TEXT_BATCH_MAX = 128;
const LOCAL_TRANSFORMERS_CPU_EMBEDDING_TEXT_BATCH_MAX = 8;
const LOCAL_TRANSFORMERS_WEBGPU_EMBEDDING_TEXT_BATCH_MAX = 32;
const SUPPORTED_EMBEDDING_PROVIDERS = new Set(['disabled', 'openai_compatible', 'local_transformers']);
const SUPPORTED_LOCAL_EMBEDDING_DEVICES = new Set(['auto', 'cpu', 'webgpu']);
const SUPPORTED_LOCAL_EMBEDDING_DTYPES = new Set(['fp32', 'q8', 'q4']);
const WIKI_VECTOR_CHUNK_TARGET_CHARS = 2400;
const WIKI_VECTOR_CHUNK_OVERLAP_CHARS = 120;
const localEmbeddingPipelineCache = new Map();
const localEmbeddingTokenizerCache = new Map();
const localEmbeddingRuntimeStatusByKey = new Map();
const adaptiveEmbeddingBatchState = new Map();
let localEmbeddingRunner: any = null;
let localEmbeddingRuntimeStatusProvider: any = null;

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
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
  const batchMode = String(wiki.embeddingBatchMode ?? nested.batchMode ?? 'auto').trim().toLowerCase() === 'fixed'
    ? 'fixed'
    : 'auto';
  const batchSize = Math.max(1, Math.min(128, Math.floor(Number(
    wiki.embeddingBatchSize ?? nested.batchSize ?? (device === 'cpu' ? 4 : 16)
  ) || (device === 'cpu' ? 4 : 16))));
  const maxBatchSize = Math.max(batchSize, Math.min(128, Math.floor(Number(
    wiki.embeddingMaxBatchSize ?? nested.maxBatchSize ?? (device === 'cpu' ? 8 : 32)
  ) || (device === 'cpu' ? 8 : 32))));
  const maxBatchTokens = Math.max(E5_MAX_TOKENS, Math.min(65536, Math.floor(Number(
    wiki.embeddingMaxBatchTokens ?? nested.maxBatchTokens ?? 16384
  ) || 16384)));
  return {
    semanticSearchEnabled,
    provider,
    model,
    dimensions: provider === 'local_transformers'
      ? defaultDimensionsForLocalModel(model)
      : rawDimensions,
    device,
    dtype,
    batchMode,
    batchSize,
    maxBatchSize,
    maxBatchTokens,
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

function getWikiVectorSupportStatus(config: any = {}) {
  const embedding = getWikiEmbeddingRuntimeStatus(config);
  const embeddingAny: any = embedding;
  return {
    ok: embedding.enabled === true,
    embeddingEnabled: embedding.enabled === true,
    embeddingProvider: embedding.provider,
    embeddingModel: embedding.model,
    embeddingDimensions: embedding.dimensions,
    embeddingDevice: embedding.device,
    embeddingDtype: embedding.dtype,
    embeddingRuntimeDevice: embeddingAny.runtimeDevice || '',
    embeddingDeviceFallbackReason: embeddingAny.deviceFallbackReason || '',
    reason: String(embedding.reason || ''),
    errors: Array.isArray(embedding.errors) ? embedding.errors : []
  };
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

async function fitVerifiedChunkEnd(tokenizer, text, start, candidateEnd, metadataText, metrics: any = {}) {
  let end = normalizeUtf16Boundary(text, candidateEnd, 'backward');
  if (end <= start) end = normalizeUtf16Boundary(text, start + 1, 'forward');
  let lastBudget = await inspectChunkTokenBudget(tokenizer, text, start, end, metadataText);
  metrics.budgetChecks = Number(metrics.budgetChecks || 0) + 1;
  if (lastBudget.ok) return { end, budget: lastBudget };

  const proportionalEnd = normalizeUtf16Boundary(text, proportionalChunkEnd(start, end, lastBudget), 'backward');
  const preferredEnd = preferredChunkEnd(text, start, proportionalEnd);
  end = preferredEnd > start + 1 ? preferredEnd : proportionalEnd;
  lastBudget = await inspectChunkTokenBudget(tokenizer, text, start, end, metadataText);
  metrics.budgetChecks += 1;
  if (lastBudget.ok) return { end, budget: lastBudget };

  let low = start + 1;
  let high = end - 1;
  let best = start;
  let bestBudget: any = null;
  metrics.fallbackSearches = Number(metrics.fallbackSearches || 0) + 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const safeMid = normalizeUtf16Boundary(text, mid, 'backward');
    if (safeMid <= start) {
      low = mid + 1;
      continue;
    }
    const budget = await inspectChunkTokenBudget(tokenizer, text, start, safeMid, metadataText);
    metrics.budgetChecks += 1;
    if (budget.ok) {
      best = safeMid;
      bestBudget = budget;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (best <= start) {
    throw new Error(`wiki_vector_chunk_token_budget_exceeded:${lastBudget?.bodyTokens || 0}:${lastBudget?.passageTokens || 0}`);
  }
  return { end: best, budget: bestBudget || lastBudget };
}

function estimatedOverlapStart(text, chunkStart, end, budget) {
  const span = Math.max(1, end - chunkStart);
  const bodyTokens = Math.max(1, Number(budget?.bodyTokens || 0));
  const charsPerToken = span / bodyTokens;
  const maxOverlapChars = Math.max(1, Math.floor(span * 0.5));
  const estimatedChars = Math.max(1, Math.min(
    maxOverlapChars,
    Math.round(charsPerToken * E5_BODY_OVERLAP_TOKENS)
  ));
  let candidate = normalizeUtf16Boundary(text, end - estimatedChars, 'forward');
  const wordBoundary = text.slice(candidate, Math.min(end, candidate + 24)).search(/\s/u);
  if (wordBoundary >= 0) {
    candidate = normalizeUtf16Boundary(text, candidate + wordBoundary + 1, 'forward');
  }
  return Math.max(chunkStart + 1, Math.min(candidate, end));
}

async function tokenChunkBoundaries(markdown, tokenizer, metadataText, options: any = {}) {
  const text = String(markdown || '');
  if (!text.trim() || typeof tokenizer !== 'function') return [];
  const out = [];
  const metrics = options.metrics || {};
  metrics.budgetChecks = Number(metrics.budgetChecks || 0);
  metrics.fallbackSearches = Number(metrics.fallbackSearches || 0);
  metrics.overlapMode = 'estimated';
  let estimatedCharsPerToken = 0;
  let estimatedBodyTokenBudget = E5_BODY_TARGET_TOKENS;
  let start = 0;
  while (start < text.length) {
    const adaptiveTargetChars = estimatedCharsPerToken > 0
      ? Math.max(64, Math.min(
          WIKI_VECTOR_CHUNK_TARGET_CHARS,
          Math.floor(estimatedCharsPerToken * estimatedBodyTokenBudget * 0.98)
        ))
      : WIKI_VECTOR_CHUNK_TARGET_CHARS;
    const maxEnd = normalizeUtf16Boundary(text, Math.min(text.length, start + adaptiveTargetChars), 'backward');
    let candidateEnd = preferredChunkEnd(text, start, maxEnd);
    if (candidateEnd <= start + 1) candidateEnd = maxEnd;
    const fitted = await fitVerifiedChunkEnd(tokenizer, text, start, candidateEnd, metadataText, metrics);
    const end = fitted.end;
    out.push({ start, end });
    const chunkSpan = Math.max(1, end - start);
    const bodyTokens = Math.max(1, Number(fitted.budget?.bodyTokens || 0));
    const passageTokens = Math.max(bodyTokens, Number(fitted.budget?.passageTokens || bodyTokens));
    estimatedCharsPerToken = chunkSpan / bodyTokens;
    estimatedBodyTokenBudget = Math.max(1, Math.min(
      E5_BODY_TARGET_TOKENS,
      E5_MAX_TOKENS - Math.max(0, passageTokens - bodyTokens)
    ));
    options.onChunk?.({
      chunkCurrent: out.length,
      charCurrent: end,
      charTotal: text.length,
      budgetChecks: metrics.budgetChecks,
      fallbackSearches: metrics.fallbackSearches
    });
    if (end >= text.length) break;
    const overlapStart = estimatedOverlapStart(text, start, end, fitted.budget);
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

async function buildWikiVectorChunks(doc, config: any = {}, options: any = {}) {
  const body = String(doc?.body_markdown || doc?.body_text || '');
  const cfg = normalizeWikiEmbeddingConfig(config);
  const lexicalOnly = options.lexicalOnly === true || options.lexical_only === true;
  const tokenizer = lexicalOnly ? null : await loadLocalEmbeddingTokenizer(cfg);
  if (!lexicalOnly && cfg.provider === 'local_transformers' && !tokenizer) {
    throw new Error('local_transformers_tokenizer_unavailable');
  }
  const fallback = passageMetadataText(doc);
  const metadataText = tokenizer && body.trim()
    ? await fitE5PassageTextToBudget(tokenizer, fallback, E5_METADATA_TARGET_TOKENS)
    : fallback;
  const suppliedBoundaries = Array.isArray(options.boundaries)
    ? options.boundaries.map((boundary) => ({
        start: Math.max(0, Number(boundary?.start || 0)),
        end: Math.max(0, Number(boundary?.end || 0))
      }))
    : null;
  const metrics: any = {};
  const boundaries = suppliedBoundaries || (tokenizer
    ? await tokenChunkBoundaries(body, tokenizer, metadataText, {
        metrics,
        onChunk: options.onChunk
      })
    : markdownChunkBoundaries(body));
  options.onMetrics?.({
    ...metrics,
    chunks: boundaries.length,
    reusedBoundaries: Boolean(suppliedBoundaries)
  });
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
    const deviceLimit = cfg.device === 'cpu'
      ? LOCAL_TRANSFORMERS_CPU_EMBEDDING_TEXT_BATCH_MAX
      : LOCAL_TRANSFORMERS_WEBGPU_EMBEDDING_TEXT_BATCH_MAX;
    return Math.max(1, Math.min(deviceLimit, cfg.maxBatchSize, Math.floor(cfg.maxBatchTokens / E5_MAX_TOKENS)));
  }
  if (cfg.provider === 'openai_compatible') {
    return Math.max(1, Math.min(OPENAI_COMPATIBLE_EMBEDDING_TEXT_BATCH_MAX, cfg.maxBatchSize));
  }
  return OPENAI_COMPATIBLE_EMBEDDING_TEXT_BATCH_MAX;
}

function embeddingBatchPressureError(error) {
  return /out[ -]?of[ -]?memory|\boom\b|allocat|buffer.*(?:large|size)|webgpu.*(?:device|memory)|device.*lost|resource.*exhaust/i
    .test(String(error?.message || error || ''));
}

function embeddingBatchStateFor(cfg, ceiling) {
  const key = localEmbeddingRuntimeStatusKey(cfg) || `${cfg.provider}:${cfg.model}:${cfg.device}:${cfg.dtype}`;
  if (!adaptiveEmbeddingBatchState.has(key)) {
    adaptiveEmbeddingBatchState.set(key, {
      key,
      size: Math.max(1, Math.min(ceiling, cfg.batchSize)),
      ceiling,
      configuredCeiling: ceiling,
      pressureLimit: 0,
      successes: 0,
      fallbackCount: 0,
      lastError: ''
    });
  }
  const state = adaptiveEmbeddingBatchState.get(key);
  state.configuredCeiling = ceiling;
  state.ceiling = state.pressureLimit > 0 ? Math.min(ceiling, state.pressureLimit) : ceiling;
  state.size = Math.max(1, Math.min(state.ceiling, state.size));
  return state;
}

function getEmbeddingBatchRuntimeStatus(config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const key = localEmbeddingRuntimeStatusKey(cfg) || `${cfg.provider}:${cfg.model}:${cfg.device}:${cfg.dtype}`;
  const state = adaptiveEmbeddingBatchState.get(key);
  return state ? { ...state } : null;
}

async function embedDocumentTextsBatched(texts, config: any = {}, options: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  if (!cleanTexts.length) return [];
  const requestedBatchSize = Number(options.maxBatchSize || options.batchSize || 0);
  const ceiling = Math.max(1, Math.min(
    embeddingTextBatchSizeFor(cfg),
    Number.isFinite(requestedBatchSize) && requestedBatchSize > 0
      ? Math.floor(requestedBatchSize)
      : Number.MAX_SAFE_INTEGER
  ));
  const state = embeddingBatchStateFor(cfg, ceiling);
  if (cfg.batchMode === 'fixed') state.size = Math.max(1, Math.min(ceiling, cfg.batchSize));
  const vectors = [];
  let offset = 0;
  while (offset < cleanTexts.length) {
    const batchSize = Math.max(1, Math.min(state.size, cleanTexts.length - offset));
    const batchTexts = cleanTexts.slice(offset, offset + batchSize);
    const startedAt = performance.now();
    try {
      const batchVectors = await embedTexts(batchTexts, cfg, { inputType: 'document' });
      if (!Array.isArray(batchVectors) || batchVectors.length !== batchTexts.length) {
        throw new Error(`embedding_count_mismatch:${batchTexts.length}:${Array.isArray(batchVectors) ? batchVectors.length : 0}`);
      }
      vectors.push(...batchVectors);
      offset += batchTexts.length;
      state.successes += 1;
      state.lastError = '';
      const elapsedMs = performance.now() - startedAt;
      options.onBatch?.({
        batchSize: batchTexts.length,
        elapsedMs,
        textsPerSecond: batchTexts.length * 1000 / Math.max(1, elapsedMs),
        completed: offset,
        total: cleanTexts.length,
        fallbackCount: state.fallbackCount
      });
      if (cfg.batchMode === 'auto' && state.successes >= 4 && state.size < ceiling) {
        state.size = Math.min(ceiling, Math.max(state.size + 4, state.size * 2));
        state.successes = 0;
      }
    } catch (error) {
      if (cfg.batchMode !== 'auto' || batchSize <= 1 || !embeddingBatchPressureError(error)) throw error;
      state.size = Math.max(1, Math.floor(batchSize / 2));
      state.pressureLimit = state.pressureLimit > 0
        ? Math.min(state.pressureLimit, state.size)
        : state.size;
      state.ceiling = Math.min(state.ceiling, state.pressureLimit);
      state.successes = 0;
      state.fallbackCount += 1;
      state.lastError = String(error?.message || error || '').slice(0, 500);
      options.onBatch?.({
        batchSize,
        elapsedMs: performance.now() - startedAt,
        completed: offset,
        total: cleanTexts.length,
        fallbackCount: state.fallbackCount,
        fallbackTo: state.size,
        error: state.lastError
      });
    }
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
  adaptiveEmbeddingBatchState.clear();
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

module.exports = {
  getWikiVectorSupportStatus,
  isWikiEmbeddingEnabled,
  buildWikiVectorChunks,
  embedTexts,
  embedTextsDirect,
  embedDocumentTextsBatched,
  getEmbeddingBatchRuntimeStatus,
  closeLocalEmbeddingRuntimes,
  localEmbeddingRuntimeStatusKey,
  setLocalEmbeddingRunner,
  clearLocalEmbeddingRunner,
  setLocalEmbeddingRuntimeStatusProvider,
  clearLocalEmbeddingRuntimeStatusProvider
};
