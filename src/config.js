const fs = require('node:fs');
const path = require('node:path');
const { defaultRagSettings, normalizeRagSettings } = require('./ragOptions');

function configPath(dataRoot) {
  return path.join(dataRoot, 'app-config.json');
}

function stripPersistedSecrets(config) {
  const cloned = JSON.parse(JSON.stringify(config || {}));
  if (cloned.upstream && Object.prototype.hasOwnProperty.call(cloned.upstream, 'token')) {
    delete cloned.upstream.token;
  }
  return cloned;
}

function defaultConfig() {
  return {
    provider: {
      listenHost: '127.0.0.1',
      port: 17373,
      requestBodyMaxBytes: 1048576,
      upstreamTimeoutMs: 60000,
      rateLimitRpm: 0
    },
    rag: defaultRagSettings(),
    upstream: {
      baseUrl: process.env.UPSTREAM_BASE_URL || '',
      token: process.env.UPSTREAM_BEARER_TOKEN || '',
      profileId: process.env.UPSTREAM_PROFILE_ID || 'default',
      model: process.env.UPSTREAM_MODEL || ''
    },
    docIngest: {
      docStoreMode: process.env.DOC_STORE_MODE || 'lancedb_required',
      urlMaxBytes: 20 * 1024 * 1024,
      redirectLimit: 5,
      connectTimeoutMs: 5000,
      readTimeoutMs: 30000
    },
    wiki: {
      databaseFile: 'llm_wiki.sqlite',
      maxRawSourceChars: 40000,
      maxWikiPageChars: 40000,
      queryMaxPages: 8,
      bm25Limit: 20,
      semanticLimit: 20,
      semanticSearchEnabled: true,
      queryRawFallback: true,
      requireApprovalForWikiWrites: true,
      rawSourceEditMode: 'replace_row',
      writeQueryAnswers: 'manual',
      defaultQueryOutputFormat: 'markdown',
      vectorSyncMode: 'after_commit'
    },
    logging: {
      level: 'INFO',
      rotateMaxBytes: 20 * 1024 * 1024,
      rotateMaxFiles: 5
    }
  };
}

function mergeConfig(defaults, raw) {
  return {
    ...defaults,
    ...(raw || {}),
    provider: { ...defaults.provider, ...((raw && raw.provider) || {}) },
    rag: normalizeRagSettings({ ...defaults.rag, ...((raw && raw.rag) || {}) }),
    upstream: { ...defaults.upstream, ...((raw && raw.upstream) || {}) },
    docIngest: { ...defaults.docIngest, ...((raw && raw.docIngest) || {}) },
    wiki: { ...defaults.wiki, ...((raw && raw.wiki) || {}) },
    logging: { ...defaults.logging, ...((raw && raw.logging) || {}) }
  };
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

function validateRuntimeConfig(config) {
  assertPositiveNumber(config.provider.port, 'provider.port');
  assertPositiveNumber(config.provider.requestBodyMaxBytes, 'provider.requestBodyMaxBytes');
  assertPositiveNumber(config.provider.upstreamTimeoutMs, 'provider.upstreamTimeoutMs');
  assertNonNegativeInteger(config.provider.rateLimitRpm, 'provider.rateLimitRpm');

  assertPositiveNumber(config.rag.contextMaxCharsTotal, 'rag.contextMaxCharsTotal');
  assertPositiveNumber(config.rag.contextDocsMaxChars, 'rag.contextDocsMaxChars');
  assertPositiveNumber(config.rag.contextCodeMaxChars, 'rag.contextCodeMaxChars');
  assertPositiveNumber(config.rag.docTopKDefault, 'rag.docTopKDefault');
  assertPositiveNumber(config.rag.codeTopKDefault, 'rag.codeTopKDefault');
  assertPositiveNumber(config.rag.embeddingDimensions, 'rag.embeddingDimensions');
  assertPositiveNumber(config.rag.rerankCandidateCount, 'rag.rerankCandidateCount');
  assertPositiveNumber(config.rag.finalContextChunkCount, 'rag.finalContextChunkCount');
  assertPositiveNumber(config.rag.sourceDiversityCap, 'rag.sourceDiversityCap');
  assertPositiveNumber(config.rag.denseCandidateMin, 'rag.denseCandidateMin');
  assertPositiveNumber(config.rag.denseCandidateMax, 'rag.denseCandidateMax');
  assertPositiveNumber(config.rag.sparseCandidateMin, 'rag.sparseCandidateMin');
  assertPositiveNumber(config.rag.sparseCandidateMax, 'rag.sparseCandidateMax');
  assertNonNegativeInteger(config.rag.queryExpansionMaxQueries, 'rag.queryExpansionMaxQueries');
  assertPositiveNumber(config.rag.agenticAnalysisMaxSteps, 'rag.agenticAnalysisMaxSteps');
  assertPositiveNumber(config.rag.agenticAnalysisMaxSources, 'rag.agenticAnalysisMaxSources');
  assertPositiveNumber(config.rag.agenticAnalysisParallelReads, 'rag.agenticAnalysisParallelReads');
  assertNonNegativeInteger(config.rag.agenticAnalysisMaxFollowups, 'rag.agenticAnalysisMaxFollowups');
  assertPositiveNumber(config.rag.agenticAnalysisSchemaVersion, 'rag.agenticAnalysisSchemaVersion');
  assertPositiveNumber(config.docIngest.urlMaxBytes, 'docIngest.urlMaxBytes');
  assertPositiveNumber(config.docIngest.redirectLimit, 'docIngest.redirectLimit');
  assertPositiveNumber(config.docIngest.connectTimeoutMs, 'docIngest.connectTimeoutMs');
  assertPositiveNumber(config.docIngest.readTimeoutMs, 'docIngest.readTimeoutMs');
  assertPositiveNumber(config.wiki.maxRawSourceChars, 'wiki.maxRawSourceChars');
  assertPositiveNumber(config.wiki.maxWikiPageChars, 'wiki.maxWikiPageChars');
  assertPositiveNumber(config.wiki.queryMaxPages, 'wiki.queryMaxPages');
  assertPositiveNumber(config.wiki.bm25Limit, 'wiki.bm25Limit');
  assertPositiveNumber(config.wiki.semanticLimit, 'wiki.semanticLimit');
  if (String(config.wiki.rawSourceEditMode || '') !== 'replace_row') {
    throw new Error('invalid_config: wiki.rawSourceEditMode must be replace_row');
  }
  if (!new Set(['manual', 'never']).has(String(config.wiki.writeQueryAnswers || ''))) {
    throw new Error('invalid_config: wiki.writeQueryAnswers must be manual|never');
  }
  if (!new Set(['markdown']).has(String(config.wiki.defaultQueryOutputFormat || ''))) {
    throw new Error('invalid_config: wiki.defaultQueryOutputFormat must be markdown');
  }
  if (!new Set(['after_commit']).has(String(config.wiki.vectorSyncMode || ''))) {
    throw new Error('invalid_config: wiki.vectorSyncMode must be after_commit');
  }
  const docStoreModes = new Set(['lancedb_required', 'lancedb_prefer', 'json_only']);
  if (!docStoreModes.has(String(config.docIngest.docStoreMode || '').toLowerCase())) {
    throw new Error('invalid_config: docIngest.docStoreMode must be lancedb_required|lancedb_prefer|json_only');
  }
  assertPositiveNumber(config.logging.rotateMaxBytes, 'logging.rotateMaxBytes');
  assertPositiveNumber(config.logging.rotateMaxFiles, 'logging.rotateMaxFiles');

  const levels = new Set(['OFF', 'ERROR', 'INFO', 'DEBUG']);
  if (!levels.has(String(config.logging.level || '').toUpperCase())) {
    throw new Error('invalid_config: logging.level must be OFF|ERROR|INFO|DEBUG');
  }

  if (config.rag.contextDocsMaxChars + config.rag.contextCodeMaxChars > config.rag.contextMaxCharsTotal) {
    throw new Error('invalid_config: rag context budgets exceed total');
  }
  if (config.rag.denseCandidateMin > config.rag.denseCandidateMax) {
    throw new Error('invalid_config: rag dense candidate min exceeds max');
  }
  if (config.rag.sparseCandidateMin > config.rag.sparseCandidateMax) {
    throw new Error('invalid_config: rag sparse candidate min exceeds max');
  }
  if (!new Set(['strict', 'fallback_to_builtin']).has(String(config.rag.embeddingFallbackPolicy || ''))) {
    throw new Error('invalid_config: rag.embeddingFallbackPolicy must be strict|fallback_to_builtin');
  }
  if (!new Set(['strict', 'fallback_to_heuristic']).has(String(config.rag.rerankerFallbackPolicy || ''))) {
    throw new Error('invalid_config: rag.rerankerFallbackPolicy must be strict|fallback_to_heuristic');
  }
  if (!new Set(['strict', 'fallback_to_heuristic']).has(String(config.rag.queryExpansionFallbackPolicy || ''))) {
    throw new Error('invalid_config: rag.queryExpansionFallbackPolicy must be strict|fallback_to_heuristic');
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
}

module.exports = {
  defaultConfig,
  loadRuntimeConfig,
  saveRuntimeConfig,
  validateRuntimeConfig
};
