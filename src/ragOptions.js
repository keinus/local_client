const DEFAULT_EMBED_DIM = 768;
const LEGACY_HASH_EMBEDDING_MODEL_ID = 'legacy-hash-v1';
const BUILTIN_LEXICAL_EMBEDDING_MODEL_ID = 'builtin-lexical-v2';
const BUNDLED_NOMIC_EMBEDDING_MODEL_ID = 'nomic-ai/nomic-embed-text-v1.5';
const BUNDLED_NOMIC_EMBEDDING_VERSION = 'builtin-nomic-v1.5-uint8';
const HEURISTIC_CONTEXTUALIZER_MODEL_ID = 'heuristic-contextualizer-v1';
const HEURISTIC_RERANKER_MODEL_ID = 'heuristic-reranker-v1';

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampBool(value, fallback) {
  if (value === true || value === false) return value;
  return fallback;
}

function clampString(value, fallback) {
  const text = String(value == null ? '' : value).trim();
  return text || fallback;
}

function normalizeBaseUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function defaultRagSettings() {
  return {
    enabledDefault: true,
    contextMaxCharsTotal: 24000,
    contextDocsMaxChars: 14000,
    contextCodeMaxChars: 10000,
    docTopKDefault: 8,
    codeTopKDefault: 8,
    embeddingProvider: 'builtin_nomic',
    embeddingModel: BUNDLED_NOMIC_EMBEDDING_MODEL_ID,
    embeddingDimensions: DEFAULT_EMBED_DIM,
    embeddingBaseUrl: '',
    embeddingApiPath: '',
    embeddingVersion: BUNDLED_NOMIC_EMBEDDING_VERSION,
    embeddingFallbackPolicy: 'fallback_to_builtin',
    contextualizationProvider: 'heuristic',
    contextualizationModel: HEURISTIC_CONTEXTUALIZER_MODEL_ID,
    contextualizationVersion: '1',
    rerankerEnabled: true,
    rerankerProvider: 'openai_compatible',
    rerankerModel: '',
    rerankerFallbackPolicy: 'fallback_to_heuristic',
    rerankCandidateCount: 60,
    finalContextChunkCount: 12,
    reversePacking: true,
    sourceDiversityCap: 2,
    queryExpansionMode: 'selective',
    hydeEnabled: true,
    queryExpansionProvider: 'openai_compatible',
    queryExpansionModel: '',
    queryExpansionFallbackPolicy: 'fallback_to_heuristic',
    queryExpansionMaxQueries: 2,
    agenticAnalysisEnabled: true,
    agenticAnalysisMode: 'manual_only',
    agenticAnalysisModel: '',
    agenticAnalysisMaxSteps: 6,
    agenticAnalysisMaxSources: 40,
    agenticAnalysisParallelReads: 4,
    agenticAnalysisMaxFollowups: 2,
    agenticAnalysisWritebackMode: 'both',
    agenticAnalysisEnableGlobalSummary: true,
    agenticAnalysisEnableDedup: true,
    agenticAnalysisEnableEntities: true,
    agenticAnalysisEnableTopics: true,
    agenticAnalysisSchemaVersion: 1,
    denseCandidateMin: 50,
    denseCandidateMax: 100,
    sparseCandidateMin: 50,
    sparseCandidateMax: 100,
    benchmarkEnabled: true
  };
}

function normalizeRagSettings(raw = {}) {
  const defaults = defaultRagSettings();
  const merged = { ...defaults, ...((raw && typeof raw === 'object') ? raw : {}) };
  const embeddingProvider = clampString(merged.embeddingProvider, defaults.embeddingProvider);
  let embeddingModel = clampString(merged.embeddingModel, defaults.embeddingModel);
  let embeddingVersion = clampString(merged.embeddingVersion, defaults.embeddingVersion);

  if (embeddingProvider === 'builtin_nomic') {
    embeddingModel = BUNDLED_NOMIC_EMBEDDING_MODEL_ID;
    embeddingVersion = BUNDLED_NOMIC_EMBEDDING_VERSION;
  } else if (embeddingProvider === 'builtin_lexical') {
    embeddingModel = BUILTIN_LEXICAL_EMBEDDING_MODEL_ID;
    embeddingVersion = '2';
  } else if (embeddingProvider === 'legacy_hash') {
    embeddingModel = LEGACY_HASH_EMBEDDING_MODEL_ID;
    embeddingVersion = '1';
  }

  return {
    enabledDefault: clampBool(merged.enabledDefault, defaults.enabledDefault),
    contextMaxCharsTotal: clampInt(merged.contextMaxCharsTotal, defaults.contextMaxCharsTotal, 1000, 200000),
    contextDocsMaxChars: clampInt(merged.contextDocsMaxChars, defaults.contextDocsMaxChars, 1000, 200000),
    contextCodeMaxChars: clampInt(merged.contextCodeMaxChars, defaults.contextCodeMaxChars, 1000, 200000),
    docTopKDefault: clampInt(merged.docTopKDefault, defaults.docTopKDefault, 1, 100),
    codeTopKDefault: clampInt(merged.codeTopKDefault, defaults.codeTopKDefault, 1, 100),
    embeddingProvider,
    embeddingModel,
    embeddingDimensions: clampInt(merged.embeddingDimensions, defaults.embeddingDimensions, 32, 8192),
    embeddingBaseUrl: normalizeBaseUrl(merged.embeddingBaseUrl),
    embeddingApiPath: String(merged.embeddingApiPath || '').trim(),
    embeddingVersion,
    embeddingFallbackPolicy: clampString(merged.embeddingFallbackPolicy, defaults.embeddingFallbackPolicy),
    contextualizationProvider: clampString(merged.contextualizationProvider, defaults.contextualizationProvider),
    contextualizationModel: clampString(merged.contextualizationModel, defaults.contextualizationModel),
    contextualizationVersion: clampString(merged.contextualizationVersion, defaults.contextualizationVersion),
    rerankerEnabled: clampBool(merged.rerankerEnabled, defaults.rerankerEnabled),
    rerankerProvider: clampString(merged.rerankerProvider, defaults.rerankerProvider),
    rerankerModel: clampString(merged.rerankerModel, defaults.rerankerModel),
    rerankerFallbackPolicy: clampString(merged.rerankerFallbackPolicy, defaults.rerankerFallbackPolicy),
    rerankCandidateCount: clampInt(merged.rerankCandidateCount, defaults.rerankCandidateCount, 5, 200),
    finalContextChunkCount: clampInt(merged.finalContextChunkCount, defaults.finalContextChunkCount, 1, 100),
    reversePacking: clampBool(merged.reversePacking, defaults.reversePacking),
    sourceDiversityCap: clampInt(merged.sourceDiversityCap, defaults.sourceDiversityCap, 1, 20),
    queryExpansionMode: clampString(merged.queryExpansionMode, defaults.queryExpansionMode),
    hydeEnabled: clampBool(merged.hydeEnabled, defaults.hydeEnabled),
    queryExpansionProvider: clampString(merged.queryExpansionProvider, defaults.queryExpansionProvider),
    queryExpansionModel: clampString(merged.queryExpansionModel, defaults.queryExpansionModel),
    queryExpansionFallbackPolicy: clampString(merged.queryExpansionFallbackPolicy, defaults.queryExpansionFallbackPolicy),
    queryExpansionMaxQueries: clampInt(merged.queryExpansionMaxQueries, defaults.queryExpansionMaxQueries, 0, 5),
    agenticAnalysisEnabled: clampBool(merged.agenticAnalysisEnabled, defaults.agenticAnalysisEnabled),
    agenticAnalysisMode: clampString(merged.agenticAnalysisMode, defaults.agenticAnalysisMode),
    agenticAnalysisModel: clampString(merged.agenticAnalysisModel, defaults.agenticAnalysisModel),
    agenticAnalysisMaxSteps: clampInt(merged.agenticAnalysisMaxSteps, defaults.agenticAnalysisMaxSteps, 1, 50),
    agenticAnalysisMaxSources: clampInt(merged.agenticAnalysisMaxSources, defaults.agenticAnalysisMaxSources, 1, 500),
    agenticAnalysisParallelReads: clampInt(
      merged.agenticAnalysisParallelReads,
      defaults.agenticAnalysisParallelReads,
      1,
      20
    ),
    agenticAnalysisMaxFollowups: clampInt(
      merged.agenticAnalysisMaxFollowups,
      defaults.agenticAnalysisMaxFollowups,
      0,
      20
    ),
    agenticAnalysisWritebackMode: clampString(
      merged.agenticAnalysisWritebackMode,
      defaults.agenticAnalysisWritebackMode
    ),
    agenticAnalysisEnableGlobalSummary: clampBool(
      merged.agenticAnalysisEnableGlobalSummary,
      defaults.agenticAnalysisEnableGlobalSummary
    ),
    agenticAnalysisEnableDedup: clampBool(merged.agenticAnalysisEnableDedup, defaults.agenticAnalysisEnableDedup),
    agenticAnalysisEnableEntities: clampBool(
      merged.agenticAnalysisEnableEntities,
      defaults.agenticAnalysisEnableEntities
    ),
    agenticAnalysisEnableTopics: clampBool(merged.agenticAnalysisEnableTopics, defaults.agenticAnalysisEnableTopics),
    agenticAnalysisSchemaVersion: clampInt(
      merged.agenticAnalysisSchemaVersion,
      defaults.agenticAnalysisSchemaVersion,
      1,
      100
    ),
    denseCandidateMin: clampInt(merged.denseCandidateMin, defaults.denseCandidateMin, 5, 500),
    denseCandidateMax: clampInt(merged.denseCandidateMax, defaults.denseCandidateMax, 5, 500),
    sparseCandidateMin: clampInt(merged.sparseCandidateMin, defaults.sparseCandidateMin, 5, 500),
    sparseCandidateMax: clampInt(merged.sparseCandidateMax, defaults.sparseCandidateMax, 5, 500),
    benchmarkEnabled: clampBool(merged.benchmarkEnabled, defaults.benchmarkEnabled)
  };
}

function resolveEmbeddingRuntime(ragConfig = {}, upstreamConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  return {
    provider: cfg.embeddingProvider,
    model: cfg.embeddingModel,
    dimensions: cfg.embeddingDimensions,
    version: cfg.embeddingVersion,
    baseUrl: cfg.embeddingBaseUrl || normalizeBaseUrl(upstreamConfig.baseUrl),
    apiPath: String(cfg.embeddingApiPath || '').trim(),
    token: String(upstreamConfig.token || process.env.RAG_EMBEDDING_TOKEN || '').trim(),
    fallbackPolicy: cfg.embeddingFallbackPolicy
  };
}

function resolveContextualizationRuntime(ragConfig = {}, upstreamConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  return {
    provider: cfg.contextualizationProvider,
    model: cfg.contextualizationModel,
    version: cfg.contextualizationVersion,
    baseUrl: normalizeBaseUrl(upstreamConfig.baseUrl),
    token: String(upstreamConfig.token || process.env.RAG_CONTEXT_TOKEN || '').trim(),
    timeoutMs: clampInt(upstreamConfig.timeoutMs, 60000, 1000, 300000)
  };
}

function resolveRerankerRuntime(ragConfig = {}, upstreamConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  return {
    enabled: cfg.rerankerEnabled,
    provider: cfg.rerankerProvider,
    model: String(cfg.rerankerModel || upstreamConfig.model || '').trim(),
    fallbackPolicy: cfg.rerankerFallbackPolicy,
    candidateCount: cfg.rerankCandidateCount,
    finalContextChunkCount: cfg.finalContextChunkCount,
    baseUrl: normalizeBaseUrl(upstreamConfig.baseUrl),
    token: String(upstreamConfig.token || process.env.RAG_RERANKER_TOKEN || '').trim(),
    timeoutMs: clampInt(upstreamConfig.timeoutMs, 60000, 1000, 300000)
  };
}

function resolveQueryExpansionRuntime(ragConfig = {}, upstreamConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  return {
    mode: cfg.queryExpansionMode,
    provider: cfg.queryExpansionProvider,
    model: String(cfg.queryExpansionModel || upstreamConfig.model || '').trim(),
    fallbackPolicy: cfg.queryExpansionFallbackPolicy,
    maxQueries: cfg.queryExpansionMaxQueries,
    hydeEnabled: cfg.hydeEnabled,
    baseUrl: normalizeBaseUrl(upstreamConfig.baseUrl),
    token: String(upstreamConfig.token || process.env.RAG_QUERY_EXPANSION_TOKEN || '').trim(),
    timeoutMs: clampInt(upstreamConfig.timeoutMs, 60000, 1000, 300000)
  };
}

function resolveAgenticAnalysisRuntime(ragConfig = {}, upstreamConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  return {
    enabled: cfg.agenticAnalysisEnabled,
    mode: cfg.agenticAnalysisMode,
    model: String(cfg.agenticAnalysisModel || upstreamConfig.model || '').trim(),
    maxSteps: cfg.agenticAnalysisMaxSteps,
    maxSources: cfg.agenticAnalysisMaxSources,
    parallelReads: cfg.agenticAnalysisParallelReads,
    maxFollowups: cfg.agenticAnalysisMaxFollowups,
    writebackMode: cfg.agenticAnalysisWritebackMode,
    enableGlobalSummary: cfg.agenticAnalysisEnableGlobalSummary,
    enableDedup: cfg.agenticAnalysisEnableDedup,
    enableEntities: cfg.agenticAnalysisEnableEntities,
    enableTopics: cfg.agenticAnalysisEnableTopics,
    schemaVersion: cfg.agenticAnalysisSchemaVersion,
    baseUrl: normalizeBaseUrl(upstreamConfig.baseUrl),
    token: String(upstreamConfig.token || process.env.RAG_AGENTIC_ANALYSIS_TOKEN || '').trim(),
    timeoutMs: clampInt(upstreamConfig.timeoutMs, 60000, 1000, 300000)
  };
}

function resolveKnowledgeModelExpectations(ragConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  return {
    embedding_model_id: String(cfg.embeddingModel || '').trim(),
    embedding_version: String(cfg.embeddingVersion || '').trim(),
    contextualization_model_id:
      String(cfg.contextualizationProvider || '').trim() === 'heuristic'
        ? HEURISTIC_CONTEXTUALIZER_MODEL_ID
        : String(cfg.contextualizationModel || '').trim(),
    contextualization_version: String(cfg.contextualizationVersion || '').trim()
  };
}

function isLegacyEmbeddingModelId(modelId) {
  return String(modelId || '').trim() === LEGACY_HASH_EMBEDDING_MODEL_ID;
}

module.exports = {
  DEFAULT_EMBED_DIM,
  LEGACY_HASH_EMBEDDING_MODEL_ID,
  BUILTIN_LEXICAL_EMBEDDING_MODEL_ID,
  BUNDLED_NOMIC_EMBEDDING_MODEL_ID,
  BUNDLED_NOMIC_EMBEDDING_VERSION,
  HEURISTIC_CONTEXTUALIZER_MODEL_ID,
  HEURISTIC_RERANKER_MODEL_ID,
  defaultRagSettings,
  normalizeRagSettings,
  resolveEmbeddingRuntime,
  resolveContextualizationRuntime,
  resolveRerankerRuntime,
  resolveQueryExpansionRuntime,
  resolveAgenticAnalysisRuntime,
  resolveKnowledgeModelExpectations,
  isLegacyEmbeddingModelId,
  clampNumber
};
