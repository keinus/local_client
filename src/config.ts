const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_API_PATHS, normalizeApiPaths, validateApiPaths } = require('./apiPaths');
const { defaultRagSettings, normalizeRagSettings } = require('./ragOptions');
const { defaultAgenticSettings, normalizeAgenticSettings, validateAgenticSettings } = require('./agentic/agenticConfig');

const DEFAULT_LOCAL_EMBEDDING_PROVIDER = 'local_transformers';
const DEFAULT_LOCAL_EMBEDDING_MODEL = 'onnx-community/embeddinggemma-300m-ONNX';
const BGE_M3_LOCAL_EMBEDDING_MODEL = 'BAAI/bge-m3';
const LEGACY_LOCAL_EMBEDDING_RUNTIME_MODEL = 'Xenova/bge-m3';
const DEFAULT_LOCAL_EMBEDDING_DIMENSIONS = 512;
const DEFAULT_LOCAL_EMBEDDING_DEVICE = 'auto';
const DEFAULT_LOCAL_EMBEDDING_DTYPE = 'q8';

function defaultEmbeddingDimensionsForModel(model) {
  const clean = String(model || '').trim();
  return clean === BGE_M3_LOCAL_EMBEDDING_MODEL || clean === LEGACY_LOCAL_EMBEDDING_RUNTIME_MODEL
    ? 1024
    : DEFAULT_LOCAL_EMBEDDING_DIMENSIONS;
}

function defaultEmbeddingDeviceForModel(model) {
  const clean = String(model || '').trim();
  return clean === BGE_M3_LOCAL_EMBEDDING_MODEL || clean === LEGACY_LOCAL_EMBEDDING_RUNTIME_MODEL
    ? 'cpu'
    : DEFAULT_LOCAL_EMBEDDING_DEVICE;
}

function configPath(dataRoot) {
  return path.join(dataRoot, 'app-config.json');
}

function stripPersistedSecrets(config) {
  const cloned = JSON.parse(JSON.stringify(config || {}));
  if (cloned.wiki && Object.prototype.hasOwnProperty.call(cloned.wiki, 'rerankEnabled')) {
    delete cloned.wiki.rerankEnabled;
  }
  if (cloned.upstream && Object.prototype.hasOwnProperty.call(cloned.upstream, 'token')) {
    delete cloned.upstream.token;
  }
  if (cloned.wiki && Object.prototype.hasOwnProperty.call(cloned.wiki, 'embeddingApiKey')) {
    delete cloned.wiki.embeddingApiKey;
  }
  if (cloned.wiki?.embedding && Object.prototype.hasOwnProperty.call(cloned.wiki.embedding, 'apiKey')) {
    delete cloned.wiki.embedding.apiKey;
  }
  return cloned;
}

function defaultConfig() {
  return {
    provider: {
      listenHost: '127.0.0.1',
      port: 17373,
      requestBodyMaxBytes: 8 * 1024 * 1024,
      upstreamTimeoutMs: 600000,
      rateLimitRpm: 0
    },
    apiPaths: { ...DEFAULT_API_PATHS },
    rag: defaultRagSettings(),
    agentic: defaultAgenticSettings(),
    upstream: {
      baseUrl: process.env.UPSTREAM_BASE_URL || '',
      token: process.env.UPSTREAM_BEARER_TOKEN || '',
      profileId: process.env.UPSTREAM_PROFILE_ID || 'default',
      model: process.env.UPSTREAM_MODEL || '',
      modelOverrides: {}
    },
    wiki: {
      databaseFile: 'llm_wiki.sqlite',
      databaseMode: 'file',
      databaseFlushOnClose: true,
      databaseRevisionKeepLatestPerDoc: 10,
      databaseEventRetentionDays: 30,
      databaseEventKeepMin: 1000,
      databaseHistoryRetentionDays: 180,
      databaseHistoryKeepThreads: 500,
      databaseHistoryMessagesPerThread: 500,
      maxRawSourceChars: 40000,
      maxWikiPageChars: 40000,
      queryMaxPages: 8,
      bm25Limit: 20,
      semanticLimit: 20,
      semanticSearchEnabled: true,
      semanticScoreThreshold: 0.7,
      embeddingProvider: DEFAULT_LOCAL_EMBEDDING_PROVIDER,
      embeddingModel: DEFAULT_LOCAL_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_LOCAL_EMBEDDING_DIMENSIONS,
      embeddingDevice: DEFAULT_LOCAL_EMBEDDING_DEVICE,
      embeddingDtype: DEFAULT_LOCAL_EMBEDDING_DTYPE,
      embeddingBaseUrl: '',
      embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
      embeddingTimeoutMs: 60000,
      queryRawFallback: true,
      rawSourceEditMode: 'replace_row',
      writeQueryAnswers: 'manual',
      defaultQueryOutputFormat: 'markdown',
      vectorSyncMode: 'manual',
      rerankProvider: 'local_transformers',
      rerankModel: 'woxpas-ai/bge-reranker-v2-m3-onnx',
      rerankCandidateLimit: 24,
      rerankBatchSize: 8,
      rerankMaxLength: 512,
      rerankTimeoutMs: 20000,
      rerankScoreWeight: 0.8,
      rerankAllowRemoteModels: true,
      rerankDtype: 'q8'
    },
    logging: {
      level: 'INFO',
      rotateMaxBytes: 20 * 1024 * 1024,
      rotateMaxFiles: 5
    }
  };
}

function mergeConfig(defaults, raw) {
  const merged = {
    ...defaults,
    ...(raw || {}),
    provider: { ...defaults.provider, ...((raw && raw.provider) || {}) },
    apiPaths: normalizeApiPaths({ ...defaults.apiPaths, ...((raw && raw.apiPaths) || {}) }),
    rag: normalizeRagSettings({ ...defaults.rag, ...((raw && raw.rag) || {}) }),
    agentic: normalizeAgenticSettings({ ...defaults.agentic, ...((raw && raw.agentic) || {}) }),
    upstream: { ...defaults.upstream, ...((raw && raw.upstream) || {}) },
    wiki: { ...defaults.wiki, ...((raw && raw.wiki) || {}) },
    logging: { ...defaults.logging, ...((raw && raw.logging) || {}) }
  };
  forceWikiDatabaseFileMode(merged);
  migrateAlwaysOnLocalEmbedding(merged);
  migrateAlwaysOnRerank(merged);
  return merged;
}

function forceWikiDatabaseFileMode(config) {
  if (!config.wiki || typeof config.wiki !== 'object') {
    config.wiki = {};
  }
  config.wiki.databaseMode = 'file';
  return config;
}

function migrateAlwaysOnLocalEmbedding(config) {
  const wiki = config?.wiki;
  if (!wiki || typeof wiki !== 'object') return config;
  const provider = String(wiki.embeddingProvider || '').trim().toLowerCase().replace(/-/g, '_');
  if (!provider || provider === 'disabled' || wiki.semanticSearchEnabled === false) {
    wiki.semanticSearchEnabled = true;
    wiki.embeddingProvider = DEFAULT_LOCAL_EMBEDDING_PROVIDER;
    wiki.embeddingModel = DEFAULT_LOCAL_EMBEDDING_MODEL;
    wiki.embeddingDimensions = DEFAULT_LOCAL_EMBEDDING_DIMENSIONS;
    wiki.embeddingDevice = DEFAULT_LOCAL_EMBEDDING_DEVICE;
    wiki.embeddingDtype = DEFAULT_LOCAL_EMBEDDING_DTYPE;
    wiki.embeddingBaseUrl = '';
    return config;
  }
  if (provider === DEFAULT_LOCAL_EMBEDDING_PROVIDER) {
    wiki.embeddingProvider = DEFAULT_LOCAL_EMBEDDING_PROVIDER;
    const embeddingModel = String(wiki.embeddingModel || '').trim();
    if (!embeddingModel || embeddingModel === LEGACY_LOCAL_EMBEDDING_RUNTIME_MODEL) {
      wiki.embeddingModel = embeddingModel === LEGACY_LOCAL_EMBEDDING_RUNTIME_MODEL
        ? BGE_M3_LOCAL_EMBEDDING_MODEL
        : DEFAULT_LOCAL_EMBEDDING_MODEL;
    }
    if (!Number.isInteger(wiki.embeddingDimensions) || wiki.embeddingDimensions <= 0) {
      wiki.embeddingDimensions = defaultEmbeddingDimensionsForModel(wiki.embeddingModel);
    }
    const device = String(wiki.embeddingDevice || defaultEmbeddingDeviceForModel(wiki.embeddingModel)).trim().toLowerCase();
    if (!new Set(['auto', 'cpu', 'webgpu']).has(device)) {
      wiki.embeddingDevice = defaultEmbeddingDeviceForModel(wiki.embeddingModel);
    } else {
      wiki.embeddingDevice = device;
    }
    const dtype = String(wiki.embeddingDtype || '').trim().toLowerCase();
    if (!new Set(['fp32', 'q8', 'q4']).has(dtype)) {
      wiki.embeddingDtype = DEFAULT_LOCAL_EMBEDDING_DTYPE;
    } else {
      wiki.embeddingDtype = dtype;
    }
  }
  return config;
}

function migrateAlwaysOnRerank(config) {
  const wiki = config?.wiki;
  if (!wiki || typeof wiki !== 'object') return config;
  delete wiki.rerankEnabled;
  const provider = String(wiki.rerankProvider || '').trim().toLowerCase().replace(/-/g, '_');
  if (!provider || provider === 'disabled') {
    wiki.rerankProvider = 'local_transformers';
  }
  if (typeof wiki.rerankModel !== 'string' || wiki.rerankModel.trim() === '') {
    wiki.rerankModel = 'woxpas-ai/bge-reranker-v2-m3-onnx';
  }
  return config;
}

function validatePlainJsonValue(value, pathLabel, depth = 0) {
  if (depth > 6) throw new Error(`invalid_config: ${pathLabel} is too deeply nested`);
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return;
  if (typeof value === 'string') {
    if (value.length > 4096) throw new Error(`invalid_config: ${pathLabel} string is too long`);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 100) throw new Error(`invalid_config: ${pathLabel} array is too long`);
    value.forEach((item, index) => validatePlainJsonValue(item, `${pathLabel}[${index}]`, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length > 100) throw new Error(`invalid_config: ${pathLabel} object has too many keys`);
    for (const [key, child] of entries) {
      if (String(key).length > 128) throw new Error(`invalid_config: ${pathLabel} key is too long`);
      validatePlainJsonValue(child, `${pathLabel}.${key}`, depth + 1);
    }
    return;
  }
  throw new Error(`invalid_config: ${pathLabel} contains unsupported value`);
}

function loadJsonConfig(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function loadRuntimeConfig(dataRoot) {
  const filePath = configPath(dataRoot);
  const defaults = defaultConfig();
  const raw = loadJsonConfig(filePath);
  if (raw == null) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(stripPersistedSecrets(defaults), null, 2), 'utf8');
    migrateAlwaysOnLocalEmbedding(defaults);
    validateRuntimeConfig(defaults);
    return defaults;
  }

  const merged = mergeConfig(defaults, stripPersistedSecrets(raw));
  validateRuntimeConfig(merged);
  return merged;
}

function saveRuntimeConfig(dataRoot, rawConfig) {
  const defaults = defaultConfig();
  const merged = mergeConfig(defaults, rawConfig);
  validateRuntimeConfig(merged);

  const persisted = stripPersistedSecrets(merged);

  const filePath = configPath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(persisted, null, 2), 'utf8');
  return loadRuntimeConfig(dataRoot);
}

function assertPositiveNumber(value, key) {
  if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
    throw new Error(`invalid_config: ${key} must be a positive number`);
  }
}

function assertNonNegativeInteger(value, key) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`invalid_config: ${key} must be a non-negative integer`);
  }
}

function assertPositiveInteger(value, key) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`invalid_config: ${key} must be a positive integer`);
  }
}

function validateRuntimeConfig(config) {
  assertPositiveNumber(config.provider.port, 'provider.port');
  assertPositiveNumber(config.provider.requestBodyMaxBytes, 'provider.requestBodyMaxBytes');
  assertPositiveNumber(config.provider.upstreamTimeoutMs, 'provider.upstreamTimeoutMs');
  assertNonNegativeInteger(config.provider.rateLimitRpm, 'provider.rateLimitRpm');
  validateApiPaths(config.apiPaths);

  assertPositiveNumber(config.rag.contextMaxCharsTotal, 'rag.contextMaxCharsTotal');
  assertPositiveNumber(config.rag.contextDocsMaxChars, 'rag.contextDocsMaxChars');
  assertPositiveNumber(config.rag.upstreamPromptMaxBytes, 'rag.upstreamPromptMaxBytes');
  assertPositiveNumber(config.rag.docTopKDefault, 'rag.docTopKDefault');
  assertPositiveNumber(config.rag.finalContextChunkCount, 'rag.finalContextChunkCount');
  assertPositiveNumber(config.rag.contextCompactionTimeoutMs, 'rag.contextCompactionTimeoutMs');
  assertPositiveNumber(config.rag.longContextSynthesisMinDocs, 'rag.longContextSynthesisMinDocs');
  assertPositiveNumber(config.rag.longContextSynthesisGroupSize, 'rag.longContextSynthesisGroupSize');
  assertPositiveNumber(config.rag.longContextSynthesisGroupMaxTokens, 'rag.longContextSynthesisGroupMaxTokens');
  assertPositiveNumber(config.rag.longContextSynthesisFinalMaxTokens, 'rag.longContextSynthesisFinalMaxTokens');
  assertPositiveNumber(config.rag.agenticAnalysisMaxSteps, 'rag.agenticAnalysisMaxSteps');
  assertPositiveNumber(config.rag.agenticAnalysisMaxSources, 'rag.agenticAnalysisMaxSources');
  assertPositiveNumber(config.rag.agenticAnalysisParallelReads, 'rag.agenticAnalysisParallelReads');
  assertNonNegativeInteger(config.rag.agenticAnalysisMaxFollowups, 'rag.agenticAnalysisMaxFollowups');
  assertPositiveNumber(config.rag.agenticAnalysisSchemaVersion, 'rag.agenticAnalysisSchemaVersion');
  validateAgenticSettings(config.agentic);
  if (String(config.wiki.databaseMode || 'file') !== 'file') {
    throw new Error('invalid_config: wiki.databaseMode must be file');
  }
  if (typeof config.wiki.databaseFlushOnClose !== 'boolean') {
    throw new Error('invalid_config: wiki.databaseFlushOnClose must be boolean');
  }
  assertPositiveInteger(config.wiki.databaseRevisionKeepLatestPerDoc, 'wiki.databaseRevisionKeepLatestPerDoc');
  assertPositiveInteger(config.wiki.databaseEventRetentionDays, 'wiki.databaseEventRetentionDays');
  assertNonNegativeInteger(config.wiki.databaseEventKeepMin, 'wiki.databaseEventKeepMin');
  assertPositiveInteger(config.wiki.databaseHistoryRetentionDays, 'wiki.databaseHistoryRetentionDays');
  assertNonNegativeInteger(config.wiki.databaseHistoryKeepThreads, 'wiki.databaseHistoryKeepThreads');
  assertPositiveInteger(config.wiki.databaseHistoryMessagesPerThread, 'wiki.databaseHistoryMessagesPerThread');
  assertPositiveNumber(config.wiki.maxRawSourceChars, 'wiki.maxRawSourceChars');
  assertPositiveNumber(config.wiki.maxWikiPageChars, 'wiki.maxWikiPageChars');
  assertPositiveNumber(config.wiki.queryMaxPages, 'wiki.queryMaxPages');
  assertPositiveNumber(config.wiki.bm25Limit, 'wiki.bm25Limit');
  assertPositiveNumber(config.wiki.semanticLimit, 'wiki.semanticLimit');
  if (typeof config.wiki.semanticSearchEnabled !== 'boolean') {
    throw new Error('invalid_config: wiki.semanticSearchEnabled must be boolean');
  }
  const semanticScoreThreshold = Number(config.wiki.semanticScoreThreshold);
  if (!Number.isFinite(semanticScoreThreshold) || semanticScoreThreshold < 0 || semanticScoreThreshold > 1) {
    throw new Error('invalid_config: wiki.semanticScoreThreshold must be between 0 and 1');
  }
  const embeddingProvider = String(config.wiki.embeddingProvider || 'disabled').trim().toLowerCase().replace(/-/g, '_');
  if (!new Set(['disabled', 'openai_compatible', 'local_transformers']).has(embeddingProvider)) {
    throw new Error('invalid_config: wiki.embeddingProvider must be disabled|openai_compatible|local_transformers');
  }
  assertPositiveNumber(config.wiki.embeddingTimeoutMs, 'wiki.embeddingTimeoutMs');
  if (embeddingProvider !== 'disabled') {
    if (typeof config.wiki.embeddingModel !== 'string' || config.wiki.embeddingModel.trim() === '') {
      throw new Error('invalid_config: wiki.embeddingModel must be a non-empty string');
    }
    assertPositiveInteger(config.wiki.embeddingDimensions, 'wiki.embeddingDimensions');
    if (embeddingProvider === 'openai_compatible' && (typeof config.wiki.embeddingBaseUrl !== 'string' || config.wiki.embeddingBaseUrl.trim() === '')) {
      throw new Error('invalid_config: wiki.embeddingBaseUrl must be a non-empty string');
    }
    if (typeof config.wiki.embeddingTokenEnv !== 'string') {
      throw new Error('invalid_config: wiki.embeddingTokenEnv must be a string');
    }
    const embeddingDevice = String(config.wiki.embeddingDevice || DEFAULT_LOCAL_EMBEDDING_DEVICE).trim().toLowerCase();
    if (!new Set(['auto', 'cpu', 'webgpu']).has(embeddingDevice)) {
      throw new Error('invalid_config: wiki.embeddingDevice must be auto|cpu|webgpu');
    }
    const embeddingDtype = String(config.wiki.embeddingDtype || DEFAULT_LOCAL_EMBEDDING_DTYPE).trim().toLowerCase();
    if (!new Set(['fp32', 'q8', 'q4']).has(embeddingDtype)) {
      throw new Error('invalid_config: wiki.embeddingDtype must be fp32|q8|q4');
    }
  }
  if (String(config.wiki.rawSourceEditMode || '') !== 'replace_row') {
    throw new Error('invalid_config: wiki.rawSourceEditMode must be replace_row');
  }
  if (!new Set(['manual', 'never']).has(String(config.wiki.writeQueryAnswers || ''))) {
    throw new Error('invalid_config: wiki.writeQueryAnswers must be manual|never');
  }
  if (!new Set(['markdown']).has(String(config.wiki.defaultQueryOutputFormat || ''))) {
    throw new Error('invalid_config: wiki.defaultQueryOutputFormat must be markdown');
  }
  if (!new Set(['manual', 'after_commit']).has(String(config.wiki.vectorSyncMode || ''))) {
    throw new Error('invalid_config: wiki.vectorSyncMode must be manual|after_commit');
  }
  const rerankProvider = String(config.wiki.rerankProvider || 'local_transformers').trim().toLowerCase().replace(/-/g, '_');
  if (rerankProvider !== 'local_transformers') {
    throw new Error('invalid_config: wiki.rerankProvider must be local_transformers');
  }
  if (typeof config.wiki.rerankModel !== 'string' || config.wiki.rerankModel.trim() === '') {
    throw new Error('invalid_config: wiki.rerankModel must be a non-empty string');
  }
  assertPositiveInteger(config.wiki.rerankCandidateLimit, 'wiki.rerankCandidateLimit');
  assertPositiveInteger(config.wiki.rerankBatchSize, 'wiki.rerankBatchSize');
  assertPositiveInteger(config.wiki.rerankMaxLength, 'wiki.rerankMaxLength');
  assertPositiveInteger(config.wiki.rerankTimeoutMs, 'wiki.rerankTimeoutMs');
  if (typeof config.wiki.rerankAllowRemoteModels !== 'boolean') {
    throw new Error('invalid_config: wiki.rerankAllowRemoteModels must be boolean');
  }
  if (typeof config.wiki.rerankDtype !== 'string') {
    throw new Error('invalid_config: wiki.rerankDtype must be a string');
  }
  const rerankScoreWeight = Number(config.wiki.rerankScoreWeight);
  if (!Number.isFinite(rerankScoreWeight) || rerankScoreWeight < 0 || rerankScoreWeight > 1) {
    throw new Error('invalid_config: wiki.rerankScoreWeight must be between 0 and 1');
  }
  assertPositiveNumber(config.logging.rotateMaxBytes, 'logging.rotateMaxBytes');
  assertPositiveNumber(config.logging.rotateMaxFiles, 'logging.rotateMaxFiles');

  const levels = new Set(['OFF', 'ERROR', 'INFO', 'DEBUG']);
  if (!levels.has(String(config.logging.level || '').toUpperCase())) {
    throw new Error('invalid_config: logging.level must be OFF|ERROR|INFO|DEBUG');
  }

  if (config.rag.contextDocsMaxChars > config.rag.contextMaxCharsTotal) {
    throw new Error('invalid_config: rag context budgets exceed total');
  }
  if (!new Set(['off', 'manual_only', 'auto']).has(String(config.rag.agenticAnalysisMode || ''))) {
    throw new Error('invalid_config: rag.agenticAnalysisMode must be off|manual_only|auto');
  }
  if (!new Set(['metadata', 'derived_doc', 'both']).has(String(config.rag.agenticAnalysisWritebackMode || ''))) {
    throw new Error('invalid_config: rag.agenticAnalysisWritebackMode must be metadata|derived_doc|both');
  }
  if (config.rag.agenticAnalysisParallelReads > config.rag.agenticAnalysisMaxSources) {
    throw new Error('invalid_config: rag.agenticAnalysisParallelReads exceeds rag.agenticAnalysisMaxSources');
  }

  if (typeof config.upstream.profileId !== 'string' || config.upstream.profileId.trim() === '') {
    throw new Error('invalid_config: upstream.profileId must be a non-empty string');
  }
  if (config.upstream.modelOverrides != null) {
    if (typeof config.upstream.modelOverrides !== 'object' || Array.isArray(config.upstream.modelOverrides)) {
      throw new Error('invalid_config: upstream.modelOverrides must be an object');
    }
    const allowedStrategies = new Set(['native', 'native_then_json_fallback', 'json_fallback', 'disabled']);
    const allowedTokenParams = new Set(['max_tokens', 'max_completion_tokens', 'omit']);
    const forbiddenOverrideKeys = new Set(['token', 'apiKey', 'api_key', 'secret', 'baseUrl', 'base_url', 'headers', 'authorization']);
    for (const [modelId, override] of Object.entries(config.upstream.modelOverrides)) {
      if (!String(modelId || '').trim()) throw new Error('invalid_config: upstream.modelOverrides model id must be non-empty');
      if (!override || typeof override !== 'object' || Array.isArray(override)) {
        throw new Error('invalid_config: upstream.modelOverrides entries must be objects');
      }
      const row: any = override;
      for (const key of Object.keys(row)) {
        if (forbiddenOverrideKeys.has(key)) {
          throw new Error('invalid_config: upstream.modelOverrides cannot override secrets, baseUrl, or headers');
        }
      }
      if (row.toolCallStrategy != null && !allowedStrategies.has(String(row.toolCallStrategy))) {
        throw new Error('invalid_config: upstream.modelOverrides.toolCallStrategy is invalid');
      }
      if (row.maxOutputTokensParam != null && !allowedTokenParams.has(String(row.maxOutputTokensParam))) {
        throw new Error('invalid_config: upstream.modelOverrides.maxOutputTokensParam is invalid');
      }
      if (row.defaultExtraBody != null && (typeof row.defaultExtraBody !== 'object' || Array.isArray(row.defaultExtraBody))) {
        throw new Error('invalid_config: upstream.modelOverrides.defaultExtraBody must be an object');
      }
      if (row.defaultExtraBody != null) {
        validatePlainJsonValue(row.defaultExtraBody, 'upstream.modelOverrides.defaultExtraBody');
      }
    }
  }
}

module.exports = {
  defaultConfig,
  loadRuntimeConfig,
  saveRuntimeConfig,
  validateRuntimeConfig
};
