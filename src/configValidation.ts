const path = require('node:path');
const { validateApiPaths } = require('./apiPaths');
const { PERSONAL_SYSTEM_PROMPT_MAX_CHARS } = require('./chatRequestPolicy');
const { MIN_UPSTREAM_MAX_BYTES, MAX_UPSTREAM_MAX_BYTES } = require('./ragOptions');
const { validateAgenticSettings } = require('./agentic/agenticConfig');
const { COMPOSITION_TIMEOUT_CONFIG_KEYS } = require('./knowledge/compositionRuntime');
const {
  DEFAULT_LOCAL_EMBEDDING_PROVIDER,
  DEFAULT_LOCAL_EMBEDDING_DEVICE,
  DEFAULT_LOCAL_EMBEDDING_DTYPE
} = require('./wikiEmbeddingDefaults');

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

function assertPositiveNumber(value, key) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`invalid_config: ${key} must be a positive number`);
  }
}

function assertNumberRange(value, key, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`invalid_config: ${key} must be between ${min} and ${max}`);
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

function assertIntegerInRange(value, key, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`invalid_config: ${key} must be an integer between ${min} and ${max}`);
  }
}

function validateRagSettings(rag) {
  assertPositiveNumber(rag.contextMaxCharsTotal, 'rag.contextMaxCharsTotal');
  assertPositiveNumber(rag.contextDocsMaxChars, 'rag.contextDocsMaxChars');
  assertIntegerInRange(
    rag.upstreamMaxBytes,
    'rag.upstreamMaxBytes',
    MIN_UPSTREAM_MAX_BYTES,
    MAX_UPSTREAM_MAX_BYTES
  );
  assertPositiveNumber(rag.docTopKDefault, 'rag.docTopKDefault');
  assertPositiveNumber(rag.finalContextChunkCount, 'rag.finalContextChunkCount');
  assertPositiveNumber(rag.contextCompactionTimeoutMs, 'rag.contextCompactionTimeoutMs');
  assertIntegerInRange(rag.graphContextMaxTokens ?? 1200, 'rag.graphContextMaxTokens', 0, 32000);
  assertPositiveNumber(rag.longContextSynthesisMinDocs, 'rag.longContextSynthesisMinDocs');
  assertPositiveNumber(rag.longContextSynthesisGroupSize, 'rag.longContextSynthesisGroupSize');
  assertPositiveNumber(rag.longContextSynthesisGroupMaxTokens, 'rag.longContextSynthesisGroupMaxTokens');
  assertPositiveNumber(rag.longContextSynthesisFinalMaxTokens, 'rag.longContextSynthesisFinalMaxTokens');
}

function validateWikiDatabase(wiki) {
  if (String(wiki.databaseMode || 'file') !== 'file') {
    throw new Error('invalid_config: wiki.databaseMode must be file');
  }
  const databaseFile = String(wiki.databaseFile || '').trim();
  if (
    !databaseFile ||
    databaseFile.includes('\0') ||
    path.isAbsolute(databaseFile) ||
    databaseFile.includes('/') ||
    databaseFile.includes('\\') ||
    path.basename(databaseFile) !== databaseFile
  ) {
    throw new Error('invalid_config: wiki.databaseFile must be a file name inside the data directory');
  }
  if (typeof wiki.databaseFlushOnClose !== 'boolean') {
    throw new Error('invalid_config: wiki.databaseFlushOnClose must be boolean');
  }
  assertPositiveInteger(wiki.databaseRevisionKeepLatestPerDoc, 'wiki.databaseRevisionKeepLatestPerDoc');
  assertPositiveInteger(wiki.databaseEventRetentionDays, 'wiki.databaseEventRetentionDays');
  assertNonNegativeInteger(wiki.databaseEventKeepMin, 'wiki.databaseEventKeepMin');
  assertPositiveInteger(wiki.databaseHistoryRetentionDays, 'wiki.databaseHistoryRetentionDays');
  assertNonNegativeInteger(wiki.databaseHistoryKeepThreads, 'wiki.databaseHistoryKeepThreads');
  assertPositiveInteger(wiki.databaseHistoryMessagesPerThread, 'wiki.databaseHistoryMessagesPerThread');
}

function validateWikiContentLimits(wiki) {
  assertPositiveNumber(wiki.maxRawSourceChars, 'wiki.maxRawSourceChars');
  assertPositiveNumber(wiki.maxWikiPageChars, 'wiki.maxWikiPageChars');
  if (wiki.imageAnalysisMaxRequestBytes != null &&
      (!Number.isSafeInteger(wiki.imageAnalysisMaxRequestBytes) || wiki.imageAnalysisMaxRequestBytes < 32768 || wiki.imageAnalysisMaxRequestBytes > 8 * 1024 * 1024)) {
    throw new Error('invalid_config: wiki.imageAnalysisMaxRequestBytes must be an integer between 32768 and 8388608');
  }
  assertPositiveNumber(wiki.queryMaxPages, 'wiki.queryMaxPages');
}

function validateWikiSearch(wiki) {
  assertPositiveNumber(wiki.bm25Limit, 'wiki.bm25Limit');
  if (!['vector_first', 'weighted_rrf'].includes(String(wiki.searchRankingMode ?? 'vector_first'))) {
    throw new Error('invalid_config: wiki.searchRankingMode must be vector_first|weighted_rrf');
  }
  assertIntegerInRange(wiki.denseTopK ?? 20, 'wiki.denseTopK', 1, 1000);
  assertNumberRange(wiki.denseLexicalWeight ?? 0.01, 'wiki.denseLexicalWeight', 0, 0.05);
  assertIntegerInRange(wiki.bm25AppendTopN ?? 2, 'wiki.bm25AppendTopN', 0, 1000);
  assertIntegerInRange(wiki.graphAppendTopN ?? 3, 'wiki.graphAppendTopN', 0, 1000);
  assertIntegerInRange(wiki.bm25MinAppend ?? 0, 'wiki.bm25MinAppend', 0, 1000);
  if ((wiki.bm25MinAppend ?? 0) > (wiki.bm25AppendTopN ?? 2)) {
    throw new Error('invalid_config: wiki.bm25MinAppend must not exceed wiki.bm25AppendTopN');
  }
  assertPositiveNumber(wiki.semanticLimit, 'wiki.semanticLimit');
  assertPositiveInteger(wiki.searchSchemaVersion ?? 2, 'wiki.searchSchemaVersion');
  if (Number(wiki.searchSchemaVersion ?? 2) !== 2) {
    throw new Error('invalid_config: wiki.searchSchemaVersion must be 2');
  }
  for (const key of ['annEnabled', 'graphEnabled', 'richImportEnabled']) {
    if (wiki[key] != null && typeof wiki[key] !== 'boolean') {
      throw new Error(`invalid_config: wiki.${key} must be boolean`);
    }
  }
  const searchLimits = {
    annLimit: 60, ngramLimit: 40, exactLimit: 20, graphSeedLimit: 5,
    graphPerSeedLimit: 2, graphTotalLimit: 10
  };
  for (const [key, fallback] of Object.entries(searchLimits)) {
    assertNumberRange(wiki[key] ?? fallback, `wiki.${key}`, 1, 1000);
  }
  assertNumberRange(wiki.rrfK ?? 60, 'wiki.rrfK', 1, 1000);
  assertIntegerInRange(wiki.annRefineFactor ?? 10, 'wiki.annRefineFactor', 1, 100);
  for (const [key, fallback] of Object.entries({
    annWeight: 1, bm25Weight: 0.85, ngramWeight: 0.7, exactWeight: 1.2, graphWeight: 0.2
  })) assertNumberRange(wiki[key] ?? fallback, `wiki.${key}`, 0, 10);
  assertNumberRange(wiki.maxChunksPerDoc ?? 3, 'wiki.maxChunksPerDoc', 1, 10);
  assertPositiveNumber(wiki.searchManifestCacheTtlMs ?? 5000, 'wiki.searchManifestCacheTtlMs');
  assertPositiveNumber(wiki.searchOptimizeWriteBatchThreshold ?? 20, 'wiki.searchOptimizeWriteBatchThreshold');
  assertPositiveNumber(wiki.searchGenerationRetention ?? 2, 'wiki.searchGenerationRetention');
  if ((wiki.graphPerSeedLimit ?? 2) > (wiki.graphTotalLimit ?? 10)) {
    throw new Error('invalid_config: wiki.graphPerSeedLimit must not exceed wiki.graphTotalLimit');
  }
  if (!new Set(['manual', 'after_commit']).has(String(wiki.searchSyncMode || 'after_commit'))) {
    throw new Error('invalid_config: wiki.searchSyncMode must be manual|after_commit');
  }
  if (wiki.searchSyncModeVersion != null) {
    assertPositiveInteger(wiki.searchSyncModeVersion, 'wiki.searchSyncModeVersion');
  }
  if (typeof wiki.semanticSearchEnabled !== 'boolean') {
    throw new Error('invalid_config: wiki.semanticSearchEnabled must be boolean');
  }
  if (typeof wiki.includeNeedsRefreshInRag !== 'boolean') {
    throw new Error('invalid_config: wiki.includeNeedsRefreshInRag must be boolean');
  }
  const semanticScoreThreshold = Number(wiki.semanticScoreThreshold);
  if (!Number.isFinite(semanticScoreThreshold) || semanticScoreThreshold < 0 || semanticScoreThreshold > 1) {
    throw new Error('invalid_config: wiki.semanticScoreThreshold must be between 0 and 1');
  }
}

function validateWikiEmbedding(wiki) {
  const embeddingProvider = String(wiki.embeddingProvider || 'disabled').trim().toLowerCase().replace(/-/g, '_');
  if (!new Set(['disabled', 'openai_compatible', 'local_transformers']).has(embeddingProvider)) {
    throw new Error('invalid_config: wiki.embeddingProvider must be disabled|openai_compatible|local_transformers');
  }
  assertPositiveNumber(wiki.embeddingTimeoutMs, 'wiki.embeddingTimeoutMs');
  if (!new Set(['auto', 'fixed']).has(String(wiki.embeddingBatchMode || 'auto'))) {
    throw new Error('invalid_config: wiki.embeddingBatchMode must be auto|fixed');
  }
  assertNumberRange(wiki.embeddingBatchSize ?? 16, 'wiki.embeddingBatchSize', 1, 128);
  assertNumberRange(wiki.embeddingMaxBatchSize ?? 32, 'wiki.embeddingMaxBatchSize', 1, 128);
  if (Number(wiki.embeddingBatchSize ?? 16) > Number(wiki.embeddingMaxBatchSize ?? 32)) {
    throw new Error('invalid_config: wiki.embeddingBatchSize must be less than or equal to wiki.embeddingMaxBatchSize');
  }
  assertNumberRange(wiki.embeddingMaxBatchTokens ?? 16384, 'wiki.embeddingMaxBatchTokens', 512, 65536);
  assertNumberRange(wiki.embeddingCacheMaxEntries ?? 250000, 'wiki.embeddingCacheMaxEntries', 1000, 2000000);
  assertNumberRange(wiki.embeddingChunkPolicyVersion ?? 2, 'wiki.embeddingChunkPolicyVersion', 1, 1000);
  assertNumberRange(wiki.searchProjectionPipelineDepth ?? 2, 'wiki.searchProjectionPipelineDepth', 1, 4);
  for (const key of ['embeddingCacheEnabled', 'queryEmbeddingCacheEnabled', 'searchLexicalFirst']) {
    if (wiki[key] != null && typeof wiki[key] !== 'boolean') {
      throw new Error(`invalid_config: wiki.${key} must be boolean`);
    }
  }
  if (embeddingProvider !== 'disabled') {
    if (typeof wiki.embeddingModel !== 'string' || wiki.embeddingModel.trim() === '') {
      throw new Error('invalid_config: wiki.embeddingModel must be a non-empty string');
    }
    assertPositiveInteger(wiki.embeddingDimensions, 'wiki.embeddingDimensions');
    if (embeddingProvider === 'openai_compatible' && (typeof wiki.embeddingBaseUrl !== 'string' || wiki.embeddingBaseUrl.trim() === '')) {
      throw new Error('invalid_config: wiki.embeddingBaseUrl must be a non-empty string');
    }
    if (typeof wiki.embeddingTokenEnv !== 'string') {
      throw new Error('invalid_config: wiki.embeddingTokenEnv must be a string');
    }
    const localEmbedding = embeddingProvider === DEFAULT_LOCAL_EMBEDDING_PROVIDER;
    const allowedDevices = localEmbedding ? [DEFAULT_LOCAL_EMBEDDING_DEVICE] : ['auto', 'cpu', 'webgpu'];
    const allowedDtypes = localEmbedding ? [DEFAULT_LOCAL_EMBEDDING_DTYPE] : ['fp32', 'q8', 'q4'];
    const embeddingDevice = String(wiki.embeddingDevice || DEFAULT_LOCAL_EMBEDDING_DEVICE).trim().toLowerCase();
    if (!allowedDevices.includes(embeddingDevice)) {
      throw new Error(`invalid_config: wiki.embeddingDevice must be ${allowedDevices.join('|')}`);
    }
    const embeddingDtype = String(wiki.embeddingDtype || DEFAULT_LOCAL_EMBEDDING_DTYPE).trim().toLowerCase();
    if (!allowedDtypes.includes(embeddingDtype)) {
      throw new Error(`invalid_config: wiki.embeddingDtype must be ${allowedDtypes.join('|')}`);
    }
  }
}

function validateWikiEditing(wiki) {
  if (String(wiki.rawSourceEditMode || '') !== 'replace_row') {
    throw new Error('invalid_config: wiki.rawSourceEditMode must be replace_row');
  }
  if (!new Set(['manual', 'never']).has(String(wiki.writeQueryAnswers || ''))) {
    throw new Error('invalid_config: wiki.writeQueryAnswers must be manual|never');
  }
  if (String(wiki.defaultQueryOutputFormat || '') !== 'markdown') {
    throw new Error('invalid_config: wiki.defaultQueryOutputFormat must be markdown');
  }
}

function validateLogging(logging) {
  assertPositiveNumber(logging.rotateMaxBytes, 'logging.rotateMaxBytes');
  assertPositiveNumber(logging.rotateMaxFiles, 'logging.rotateMaxFiles');

  const levels = new Set(['OFF', 'ERROR', 'INFO', 'DEBUG']);
  if (!levels.has(String(logging.level || '').toUpperCase())) {
    throw new Error('invalid_config: logging.level must be OFF|ERROR|INFO|DEBUG');
  }
}

function validateUpstreamSettings(upstream) {
  if (typeof upstream.profileId !== 'string' || upstream.profileId.trim() === '') {
    throw new Error('invalid_config: upstream.profileId must be a non-empty string');
  }
  if (upstream.fileWriteChunkingEnabled !== undefined && typeof upstream.fileWriteChunkingEnabled !== 'boolean') {
    throw new Error('invalid_config: upstream.fileWriteChunkingEnabled must be a boolean');
  }
  if (upstream.fileWriteChunkMaxChars !== undefined) assertIntegerInRange(upstream.fileWriteChunkMaxChars, 'upstream.fileWriteChunkMaxChars', 256, 64000);
  if (upstream.modelOverrides != null) {
    if (typeof upstream.modelOverrides !== 'object' || Array.isArray(upstream.modelOverrides)) {
      throw new Error('invalid_config: upstream.modelOverrides must be an object');
    }
    const allowedStrategies = new Set(['native', 'native_then_json_fallback', 'json_fallback', 'disabled']);
    const allowedTokenParams = new Set(['max_tokens', 'max_completion_tokens', 'omit']);
    const forbiddenOverrideKeys = new Set(['token', 'apiKey', 'api_key', 'secret', 'baseUrl', 'base_url', 'headers', 'authorization']);
    for (const [modelId, override] of Object.entries(upstream.modelOverrides)) {
      if (!String(modelId || '').trim()) throw new Error('invalid_config: upstream.modelOverrides model id must be non-empty');
      if (!override || typeof override !== 'object' || Array.isArray(override)) {
        throw new Error('invalid_config: upstream.modelOverrides entries must be objects');
      }
      const row: any = override;
      for (const key of ['contextWindow', 'contextWindowTokens', 'context_window', 'context_window_tokens']) {
        if (row[key] != null) assertIntegerInRange(row[key], `upstream.modelOverrides.${key}`, 0, 2097152);
      }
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
      if (row.streamTextMode != null && !['delta', 'cumulative'].includes(row.streamTextMode)) {
        throw new Error('invalid_config: upstream.modelOverrides.streamTextMode is invalid');
      }
      if (row.defaultExtraBody != null && (typeof row.defaultExtraBody !== 'object' || Array.isArray(row.defaultExtraBody))) {
        throw new Error('invalid_config: upstream.modelOverrides.defaultExtraBody must be an object');
      }
      require('./qwenModelProfile').validateQwenOverride(row.qwen);
      require('./modelGenerationSettings').validateModelGenerationSettings(row);
      // Catalog support can change or be unavailable offline. Validate shape on
      // load; the Admin form and actual request validate model/API capabilities.
      if (row.defaultExtraBody != null) {
        require('./generationOptions').validateGenerationExtras(row.defaultExtraBody);
        validatePlainJsonValue(row.defaultExtraBody, 'upstream.modelOverrides.defaultExtraBody');
      }
    }
  }
}

function validateRuntimeConfig(config) {
  assertPositiveNumber(config.upstream.timeoutMs, 'upstream.timeoutMs');
  const personalSystemPrompt = config.chat?.personalSystemPrompt;
  if (personalSystemPrompt !== undefined && (typeof personalSystemPrompt !== 'string' || personalSystemPrompt.length > PERSONAL_SYSTEM_PROMPT_MAX_CHARS)) {
    throw new Error(`invalid_config: chat.personalSystemPrompt must be a string of up to ${PERSONAL_SYSTEM_PROMPT_MAX_CHARS} characters`);
  }
  for (const key of Object.values(COMPOSITION_TIMEOUT_CONFIG_KEYS)) {
    if (config.wiki?.[String(key)] !== undefined) assertIntegerInRange(config.wiki[String(key)], 'wiki.' + key, 1, 2147483647);
  }
  validateApiPaths(config.apiPaths);
  validateRagSettings(config.rag);
  validateAgenticSettings(config.agentic);
  validateWikiDatabase(config.wiki);
  validateWikiContentLimits(config.wiki);
  validateWikiSearch(config.wiki);
  validateWikiEmbedding(config.wiki);
  validateWikiEditing(config.wiki);
  validateLogging(config.logging);
  validateUpstreamSettings(config.upstream);
}

module.exports = { validateRuntimeConfig };
