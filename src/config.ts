const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');
const { DEFAULT_API_PATHS, normalizeApiPaths } = require('./apiPaths');
const { defaultRagSettings, normalizeRagSettings } = require('./ragOptions');
const {
  PLAYWRIGHT_MCP_ID,
  defaultAgenticSettings,
  normalizeAgenticSettings,
  normalizeMcpSettings
} = require('./agentic/agenticConfig');
const { DEFAULT_COMPOSITION_TIMEOUTS } = require('./knowledge/compositionRuntime');
const { validateRuntimeConfig } = require('./configValidation');
const { preparePersistedMcpPaths } = require('./agentic/mcpPaths');

const {
  DEFAULT_LOCAL_EMBEDDING_PROVIDER,
  DEFAULT_LOCAL_EMBEDDING_MODEL,
  DEFAULT_LOCAL_EMBEDDING_DIMENSIONS,
  DEFAULT_LOCAL_EMBEDDING_DEVICE,
  DEFAULT_LOCAL_EMBEDDING_DTYPE
} = require('./wikiEmbeddingDefaults');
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
      embeddingBatchMode: 'fixed',
      embeddingBatchSize: 1,
      embeddingMaxBatchSize: 1,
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
  // Older profiles saved external RAG features as enabled by default.
  // Migrate once with the Tiny model. Explicit later choices remain configurable.
  if (raw?.wiki?.embeddingModel && raw.wiki.embeddingModel !== DEFAULT_LOCAL_EMBEDDING_MODEL) {
    merged.rag.mcpSearchEnabled = false;
    merged.rag.contextCompactionEnabled = false;
    merged.rag.longContextSynthesisEnabled = false;
  }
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
  if (wiki.embeddingBatchMode === 'auto' && wiki.embeddingBatchSize === 16 && wiki.embeddingMaxBatchSize === 32) {
    wiki.embeddingBatchMode = 'fixed';
    wiki.embeddingBatchSize = wiki.embeddingMaxBatchSize = 1;
  }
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
    preparePersistedMcpPaths(persistedDefaults);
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
  preparePersistedMcpPaths(persisted);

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

module.exports = {
  defaultConfig,
  loadRuntimeConfig,
  saveRuntimeConfig,
  normalizeRuntimeConfig,
  validateRuntimeConfig
};
