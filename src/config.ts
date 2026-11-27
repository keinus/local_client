const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');
const { DEFAULT_API_PATHS, normalizeApiPaths, validateApiPaths } = require('./apiPaths');
const { PERSONAL_SYSTEM_PROMPT_MAX_CHARS } = require('./chatRequestPolicy');
const {
  MAX_UPSTREAM_MAX_BYTES,
  MIN_UPSTREAM_MAX_BYTES,
  defaultRagSettings,
  normalizeRagSettings
} = require('./ragOptions');
const {
  PLAYWRIGHT_MCP_ID,
  defaultAgenticSettings,
  normalizeAgenticSettings,
  normalizeMcpSettings,
  validateAgenticSettings
} = require('./agentic/agenticConfig');
const { DEFAULT_COMPOSITION_TIMEOUTS, COMPOSITION_TIMEOUT_CONFIG_KEYS } = require('./knowledge/compositionRuntime');

const DEFAULT_LOCAL_EMBEDDING_PROVIDER = 'local_transformers';
const DEFAULT_LOCAL_EMBEDDING_MODEL = 'dragonkue/multilingual-e5-small-ko-v2';
const DEFAULT_LOCAL_EMBEDDING_DIMENSIONS = 384;
const DEFAULT_LOCAL_EMBEDDING_DEVICE = 'cpu';
const DEFAULT_LOCAL_EMBEDDING_DTYPE = 'q8';
const SEARCH_SYNC_MODE_VERSION = 1;
const LEGACY_WIKI_RERANK_KEYS = Object.freeze([
  'rerankEnabled', 'rerankProvider', 'rerankModel', 'rerankCandidateLimit',
  'rerankBatchSize', 'rerankMaxLength', 'rerankTimeoutMs', 'rerankScoreWeight',
  'rerankAllowRemoteModels', 'rerankDtype'
]);

function configPath(dataRoot) {
  return path.join(dataRoot, 'app-config.json');
}

function stripPersistedSecrets(config) {
  const cloned = JSON.parse(JSON.stringify(config || {}));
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
    apiPaths: { ...DEFAULT_API_PATHS },
    chat: { personalSystemPrompt: '' },
    rag: defaultRagSettings(),
    agentic: defaultAgenticSettings(),
    upstream: {
      timeoutMs: 900000,
      baseUrl: process.env.UPSTREAM_BASE_URL || '',
      token: process.env.UPSTREAM_BEARER_TOKEN || '',
      profileId: process.env.UPSTREAM_PROFILE_ID || 'default',
      model: process.env.UPSTREAM_MODEL || '',
      fileWriteChunkingEnabled: true,
      fileWriteChunkMaxChars: 4000,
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
      richImportEnabled: true,
      compositionFirstResponseTimeoutMs: DEFAULT_COMPOSITION_TIMEOUTS.firstResponseTimeoutMs,
      compositionIdleTimeoutMs: DEFAULT_COMPOSITION_TIMEOUTS.idleTimeoutMs,
      compositionOverallTimeoutMs: DEFAULT_COMPOSITION_TIMEOUTS.overallTimeoutMs,
      imageAnalysisMaxRequestBytes: 4 * 1024 * 1024,
      maxWikiPageChars: 40000,
      queryMaxPages: 8,
      bm25Limit: 40,
      searchRankingMode: 'vector_first',
      denseTopK: 20,
      denseLexicalWeight: 0.01,
      queryEmbeddingCacheEnabled: true,
      bm25AppendTopN: 2,
      bm25MinAppend: 0,
      graphAppendTopN: 3,
      semanticLimit: 60,
      semanticSearchEnabled: true,
      searchSchemaVersion: 2,
      annEnabled: true,
      annLimit: 60,
      annRefineFactor: 10,
      ngramLimit: 40,
      exactLimit: 20,
      graphEnabled: true,
      graphSeedLimit: 5,
      graphPerSeedLimit: 2,
      graphTotalLimit: 10,
      rrfK: 60,
      annWeight: 1,
      bm25Weight: 0.85,
      ngramWeight: 0.7,
      exactWeight: 1.2,
      graphWeight: 0.2,
      maxChunksPerDoc: 3,
      searchManifestCacheTtlMs: 5000,
      searchOptimizeWriteBatchThreshold: 20,
      searchGenerationRetention: 2,
      searchSyncMode: 'after_commit',
      searchSyncModeVersion: SEARCH_SYNC_MODE_VERSION,
      includeNeedsRefreshInRag: false,
      semanticScoreThreshold: 0.7,
      embeddingProvider: DEFAULT_LOCAL_EMBEDDING_PROVIDER,
      embeddingModel: DEFAULT_LOCAL_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_LOCAL_EMBEDDING_DIMENSIONS,
      embeddingDevice: DEFAULT_LOCAL_EMBEDDING_DEVICE,
      embeddingDtype: DEFAULT_LOCAL_EMBEDDING_DTYPE,
      embeddingBatchMode: 'auto',
      embeddingBatchSize: 16,
      embeddingMaxBatchSize: 32,
      embeddingMaxBatchTokens: 16384,
      embeddingCacheEnabled: true,
      embeddingCacheMaxEntries: 250000,
      embeddingChunkPolicyVersion: 2,
      searchLexicalFirst: true,
      searchProjectionPipelineDepth: 2,
      embeddingBaseUrl: '',
      embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
      embeddingTimeoutMs: 60000,
      queryRawFallback: true,
      rawSourceEditMode: 'replace_row',
      writeQueryAnswers: 'manual',
      defaultQueryOutputFormat: 'markdown'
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
    apiPaths: normalizeApiPaths({ ...defaults.apiPaths, ...((raw && raw.apiPaths) || {}) }),
    chat: { ...defaults.chat, ...raw?.chat },
    rag: normalizeRagSettings((raw && raw.rag) || {}),
    agentic: normalizeAgenticSettings({ ...defaults.agentic, ...((raw && raw.agentic) || {}) }),
    upstream: { ...defaults.upstream, ...((raw && raw.upstream) || {}) },
    wiki: { ...defaults.wiki, ...((raw && raw.wiki) || {}) },
    logging: { ...defaults.logging, ...((raw && raw.logging) || {}) }
  };
  forceWikiDatabaseFileMode(merged);
  migrateUpstreamTimeout(merged, raw);
  delete merged.provider;
  migrateAlwaysOnLocalEmbedding(merged);
  migrateRemovedWikiReranker(merged, raw);
  delete merged.wiki.searchBackend;
  delete merged.wiki.vectorSyncMode;
  delete merged.wiki.vectorSyncModeVersion;
  return merged;
}

function migrateUpstreamTimeout(config, rawConfig: any = {}) {
  if (rawConfig?.upstream?.timeoutMs != null) return;
  const legacy = rawConfig?.provider || {};
  const timeoutMs = Number(legacy.upstreamTimeoutMs || 0);
  const oldDefault = Number(legacy.upstreamTimeoutVersion || 0) < 2 && (timeoutMs === 60000 || timeoutMs === 600000);
  if (Number.isFinite(timeoutMs) && timeoutMs > 0 && !oldDefault) config.upstream.timeoutMs = timeoutMs;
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
  wiki.semanticSearchEnabled = true;
  wiki.embeddingProvider = DEFAULT_LOCAL_EMBEDDING_PROVIDER;
  wiki.embeddingModel = DEFAULT_LOCAL_EMBEDDING_MODEL;
  wiki.embeddingDimensions = DEFAULT_LOCAL_EMBEDDING_DIMENSIONS;
  wiki.embeddingBaseUrl = '';
  wiki.embeddingDevice = DEFAULT_LOCAL_EMBEDDING_DEVICE;
  wiki.embeddingDtype = DEFAULT_LOCAL_EMBEDDING_DTYPE;
  return config;
}

function migrateRemovedWikiReranker(config, rawConfig: any = {}) {
  const wiki = config?.wiki;
  if (!wiki || typeof wiki !== 'object') return config;
  const rawWiki = rawConfig?.wiki && typeof rawConfig.wiki === 'object' ? rawConfig.wiki : {};
  const hadLegacyKeys = LEGACY_WIKI_RERANK_KEYS.some((key) => Object.prototype.hasOwnProperty.call(rawWiki, key));
  if (hadLegacyKeys) wiki.semanticLimit = Math.max(60, Number(wiki.semanticLimit || 0));
  for (const key of LEGACY_WIKI_RERANK_KEYS) delete wiki[key];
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
  let serialized;
  try {
    serialized = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { exists: false, value: null };
    throw new Error(`config_read_failed: ${filePath}: ${err?.message || err}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch (err) {
    throw new Error(`config_parse_failed: ${filePath}: ${err?.message || err}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`config_parse_failed: ${filePath}: root must be a JSON object`);
  }
  return { exists: true, value: parsed };
}

function syncParentDirectory(filePath) {
  let directoryFd = null;
  try {
    directoryFd = fs.openSync(path.dirname(filePath), 'r');
    fs.fsyncSync(directoryFd);
  } catch {
    // Some platforms do not support opening or syncing directory handles.
  } finally {
    if (directoryFd != null) {
      try {
        fs.closeSync(directoryFd);
      } catch {
        // Directory syncing is a best-effort durability step.
      }
    }
  }
}

function writeJsonConfigAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${nodeCrypto.randomUUID()}`;
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(value, null, 2), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, filePath);
    syncParentDirectory(filePath);
  } catch (err) {
    if (fd != null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Preserve the original write error.
      }
    }
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Preserve the original write error.
    }
    throw err;
  }
}

function prepareBundledPlaywrightMcp(config, dataRoot) {
  const mcp = config.agentic.mcp;
  if (!mcp.bundledPlaywrightRegistered) {
    const servers = mcp.servers.some((server) => server.id === PLAYWRIGHT_MCP_ID)
      ? mcp.servers
      : [...mcp.servers, { id: PLAYWRIGHT_MCP_ID, title: 'Playwright MCP', bundled: true, ragSearchEnabled: false }];
    config.agentic.mcp = normalizeMcpSettings({ ...mcp, bundledPlaywrightRegistered: true, servers });
  }

  const server = config.agentic.mcp.servers.find((row) => row.id === PLAYWRIGHT_MCP_ID && row.bundled === true);
  if (!server) return;

  const packageDir = path.dirname(require.resolve('@playwright/mcp/package.json'));
  server.command = process.execPath;
  server.args = [path.join(packageDir, 'cli.js'), '--browser', 'chrome', '--headless', '--isolated'];
  server.cwd = path.resolve(dataRoot, 'mcp', 'playwright');
  if (process.versions.electron) server.env.ELECTRON_RUN_AS_NODE = '1';
}

function loadRuntimeConfig(dataRoot) {
  const filePath = configPath(dataRoot);
  const defaults = defaultConfig();
  const loaded = loadJsonConfig(filePath);
  if (!loaded.exists) {
    prepareBundledPlaywrightMcp(defaults, dataRoot);
    const persistedDefaults = stripPersistedSecrets(defaults);
    persistedDefaults.upstream = {
      ...persistedDefaults.upstream,
      baseUrl: '',
      profileId: 'default',
      model: ''
    };
    writeJsonConfigAtomic(filePath, persistedDefaults);
    migrateAlwaysOnLocalEmbedding(defaults);
    validateRuntimeConfig(defaults);
    return defaults;
  }

  const raw = loaded.value;
  const merged = mergeConfig(defaults, stripPersistedSecrets(raw));
  prepareBundledPlaywrightMcp(merged, dataRoot);
  validateRuntimeConfig(merged);
  return merged;
}

function saveRuntimeConfig(dataRoot, rawConfig) {
  const merged = normalizeRuntimeConfig(rawConfig);
  prepareBundledPlaywrightMcp(merged, dataRoot);

  const persisted = stripPersistedSecrets(merged);

  const filePath = configPath(dataRoot);
  writeJsonConfigAtomic(filePath, persisted);
  return loadRuntimeConfig(dataRoot);
}

function normalizeRuntimeConfig(rawConfig) {
  const defaults = defaultConfig();
  const merged = mergeConfig(defaults, rawConfig);
  validateRuntimeConfig(merged);
  return merged;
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

  assertPositiveNumber(config.rag.contextMaxCharsTotal, 'rag.contextMaxCharsTotal');
  assertPositiveNumber(config.rag.contextDocsMaxChars, 'rag.contextDocsMaxChars');
  assertIntegerInRange(
    config.rag.upstreamMaxBytes,
    'rag.upstreamMaxBytes',
    MIN_UPSTREAM_MAX_BYTES,
    MAX_UPSTREAM_MAX_BYTES
  );
  assertPositiveNumber(config.rag.docTopKDefault, 'rag.docTopKDefault');
  assertPositiveNumber(config.rag.finalContextChunkCount, 'rag.finalContextChunkCount');
  assertPositiveNumber(config.rag.contextCompactionTimeoutMs, 'rag.contextCompactionTimeoutMs');
  assertIntegerInRange(config.rag.graphContextMaxTokens ?? 1200, 'rag.graphContextMaxTokens', 0, 32000);
  assertPositiveNumber(config.rag.longContextSynthesisMinDocs, 'rag.longContextSynthesisMinDocs');
  assertPositiveNumber(config.rag.longContextSynthesisGroupSize, 'rag.longContextSynthesisGroupSize');
  assertPositiveNumber(config.rag.longContextSynthesisGroupMaxTokens, 'rag.longContextSynthesisGroupMaxTokens');
  assertPositiveNumber(config.rag.longContextSynthesisFinalMaxTokens, 'rag.longContextSynthesisFinalMaxTokens');
  validateAgenticSettings(config.agentic);
  if (String(config.wiki.databaseMode || 'file') !== 'file') {
    throw new Error('invalid_config: wiki.databaseMode must be file');
  }
  const databaseFile = String(config.wiki.databaseFile || '').trim();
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
  if (config.wiki.imageAnalysisMaxRequestBytes != null &&
      (!Number.isSafeInteger(config.wiki.imageAnalysisMaxRequestBytes) || config.wiki.imageAnalysisMaxRequestBytes < 32768 || config.wiki.imageAnalysisMaxRequestBytes > 8 * 1024 * 1024)) {
    throw new Error('invalid_config: wiki.imageAnalysisMaxRequestBytes must be an integer between 32768 and 8388608');
  }
  assertPositiveNumber(config.wiki.queryMaxPages, 'wiki.queryMaxPages');
  assertPositiveNumber(config.wiki.bm25Limit, 'wiki.bm25Limit');
  if (!['vector_first', 'weighted_rrf'].includes(String(config.wiki.searchRankingMode ?? 'vector_first'))) {
    throw new Error('invalid_config: wiki.searchRankingMode must be vector_first|weighted_rrf');
  }
  assertIntegerInRange(config.wiki.denseTopK ?? 20, 'wiki.denseTopK', 1, 1000);
  assertNumberRange(config.wiki.denseLexicalWeight ?? 0.01, 'wiki.denseLexicalWeight', 0, 0.05);
  assertIntegerInRange(config.wiki.bm25AppendTopN ?? 2, 'wiki.bm25AppendTopN', 0, 1000);
  assertIntegerInRange(config.wiki.graphAppendTopN ?? 3, 'wiki.graphAppendTopN', 0, 1000);
  assertIntegerInRange(config.wiki.bm25MinAppend ?? 0, 'wiki.bm25MinAppend', 0, 1000);
  if ((config.wiki.bm25MinAppend ?? 0) > (config.wiki.bm25AppendTopN ?? 2)) {
    throw new Error('invalid_config: wiki.bm25MinAppend must not exceed wiki.bm25AppendTopN');
  }
  assertPositiveNumber(config.wiki.semanticLimit, 'wiki.semanticLimit');
  assertPositiveInteger(config.wiki.searchSchemaVersion ?? 2, 'wiki.searchSchemaVersion');
  if (Number(config.wiki.searchSchemaVersion ?? 2) !== 2) {
    throw new Error('invalid_config: wiki.searchSchemaVersion must be 2');
  }
  for (const key of ['annEnabled', 'graphEnabled', 'richImportEnabled']) {
    if (config.wiki[key] != null && typeof config.wiki[key] !== 'boolean') {
      throw new Error(`invalid_config: wiki.${key} must be boolean`);
    }
  }
  const searchLimits = {
    annLimit: 60, ngramLimit: 40, exactLimit: 20, graphSeedLimit: 5,
    graphPerSeedLimit: 2, graphTotalLimit: 10
  };
  for (const [key, fallback] of Object.entries(searchLimits)) {
    assertNumberRange(config.wiki[key] ?? fallback, `wiki.${key}`, 1, 1000);
  }
  assertNumberRange(config.wiki.rrfK ?? 60, 'wiki.rrfK', 1, 1000);
  assertIntegerInRange(config.wiki.annRefineFactor ?? 10, 'wiki.annRefineFactor', 1, 100);
  for (const [key, fallback] of Object.entries({
    annWeight: 1, bm25Weight: 0.85, ngramWeight: 0.7, exactWeight: 1.2, graphWeight: 0.2
  })) assertNumberRange(config.wiki[key] ?? fallback, `wiki.${key}`, 0, 10);
  assertNumberRange(config.wiki.maxChunksPerDoc ?? 3, 'wiki.maxChunksPerDoc', 1, 10);
  assertPositiveNumber(config.wiki.searchManifestCacheTtlMs ?? 5000, 'wiki.searchManifestCacheTtlMs');
  assertPositiveNumber(config.wiki.searchOptimizeWriteBatchThreshold ?? 20, 'wiki.searchOptimizeWriteBatchThreshold');
  assertPositiveNumber(config.wiki.searchGenerationRetention ?? 2, 'wiki.searchGenerationRetention');
  if ((config.wiki.graphPerSeedLimit ?? 2) > (config.wiki.graphTotalLimit ?? 10)) {
    throw new Error('invalid_config: wiki.graphPerSeedLimit must not exceed wiki.graphTotalLimit');
  }
  if (!new Set(['manual', 'after_commit']).has(String(config.wiki.searchSyncMode || 'after_commit'))) {
    throw new Error('invalid_config: wiki.searchSyncMode must be manual|after_commit');
  }
  if (config.wiki.searchSyncModeVersion != null) {
    assertPositiveInteger(config.wiki.searchSyncModeVersion, 'wiki.searchSyncModeVersion');
  }
  if (typeof config.wiki.semanticSearchEnabled !== 'boolean') {
    throw new Error('invalid_config: wiki.semanticSearchEnabled must be boolean');
  }
  if (typeof config.wiki.includeNeedsRefreshInRag !== 'boolean') {
    throw new Error('invalid_config: wiki.includeNeedsRefreshInRag must be boolean');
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
  if (!new Set(['auto', 'fixed']).has(String(config.wiki.embeddingBatchMode || 'auto'))) {
    throw new Error('invalid_config: wiki.embeddingBatchMode must be auto|fixed');
  }
  assertNumberRange(config.wiki.embeddingBatchSize ?? 16, 'wiki.embeddingBatchSize', 1, 128);
  assertNumberRange(config.wiki.embeddingMaxBatchSize ?? 32, 'wiki.embeddingMaxBatchSize', 1, 128);
  if (Number(config.wiki.embeddingBatchSize ?? 16) > Number(config.wiki.embeddingMaxBatchSize ?? 32)) {
    throw new Error('invalid_config: wiki.embeddingBatchSize must be less than or equal to wiki.embeddingMaxBatchSize');
  }
  assertNumberRange(config.wiki.embeddingMaxBatchTokens ?? 16384, 'wiki.embeddingMaxBatchTokens', 512, 65536);
  assertNumberRange(config.wiki.embeddingCacheMaxEntries ?? 250000, 'wiki.embeddingCacheMaxEntries', 1000, 2000000);
  assertNumberRange(config.wiki.embeddingChunkPolicyVersion ?? 2, 'wiki.embeddingChunkPolicyVersion', 1, 1000);
  assertNumberRange(config.wiki.searchProjectionPipelineDepth ?? 2, 'wiki.searchProjectionPipelineDepth', 1, 4);
  for (const key of ['embeddingCacheEnabled', 'queryEmbeddingCacheEnabled', 'searchLexicalFirst']) {
    if (config.wiki[key] != null && typeof config.wiki[key] !== 'boolean') {
      throw new Error(`invalid_config: wiki.${key} must be boolean`);
    }
  }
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
    const localEmbedding = embeddingProvider === DEFAULT_LOCAL_EMBEDDING_PROVIDER;
    const allowedDevices = localEmbedding ? [DEFAULT_LOCAL_EMBEDDING_DEVICE] : ['auto', 'cpu', 'webgpu'];
    const allowedDtypes = localEmbedding ? [DEFAULT_LOCAL_EMBEDDING_DTYPE] : ['fp32', 'q8', 'q4'];
    const embeddingDevice = String(config.wiki.embeddingDevice || DEFAULT_LOCAL_EMBEDDING_DEVICE).trim().toLowerCase();
    if (!allowedDevices.includes(embeddingDevice)) {
      throw new Error(`invalid_config: wiki.embeddingDevice must be ${allowedDevices.join('|')}`);
    }
    const embeddingDtype = String(config.wiki.embeddingDtype || DEFAULT_LOCAL_EMBEDDING_DTYPE).trim().toLowerCase();
    if (!allowedDtypes.includes(embeddingDtype)) {
      throw new Error(`invalid_config: wiki.embeddingDtype must be ${allowedDtypes.join('|')}`);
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
  assertPositiveNumber(config.logging.rotateMaxBytes, 'logging.rotateMaxBytes');
  assertPositiveNumber(config.logging.rotateMaxFiles, 'logging.rotateMaxFiles');

  const levels = new Set(['OFF', 'ERROR', 'INFO', 'DEBUG']);
  if (!levels.has(String(config.logging.level || '').toUpperCase())) {
    throw new Error('invalid_config: logging.level must be OFF|ERROR|INFO|DEBUG');
  }

  if (typeof config.upstream.profileId !== 'string' || config.upstream.profileId.trim() === '') {
    throw new Error('invalid_config: upstream.profileId must be a non-empty string');
  }
  if (config.upstream.fileWriteChunkingEnabled !== undefined && typeof config.upstream.fileWriteChunkingEnabled !== 'boolean') {
    throw new Error('invalid_config: upstream.fileWriteChunkingEnabled must be a boolean');
  }
  if (config.upstream.fileWriteChunkMaxChars !== undefined) assertIntegerInRange(config.upstream.fileWriteChunkMaxChars, 'upstream.fileWriteChunkMaxChars', 256, 64000);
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

module.exports = {
  defaultConfig,
  loadRuntimeConfig,
  saveRuntimeConfig,
  normalizeRuntimeConfig,
  validateRuntimeConfig
};
