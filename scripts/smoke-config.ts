/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultConfig, loadRuntimeConfig, saveRuntimeConfig, validateRuntimeConfig } = require('../src/config');
const { mergeHotReloadableConfig } = require('../src/runtimeState');
const {
  MAX_CONTEXT_BUDGET_CHARS,
  MAX_UPSTREAM_MAX_BYTES,
  defaultRagSettings,
  normalizeRagSettings
} = require('../src/ragOptions');
const { loadOpenWebUiToken, saveOpenWebUiToken, tokenFilename } = require('../src/secretStore');

const LEGACY_RERANK_KEYS = [
  'rerankEnabled', 'rerankProvider', 'rerankModel', 'rerankCandidateLimit',
  'rerankBatchSize', 'rerankMaxLength', 'rerankTimeoutMs', 'rerankScoreWeight',
  'rerankAllowRemoteModels', 'rerankDtype'
];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function baseConfig() {
  return {
    provider: { listenHost: '127.0.0.1', port: 17373, requestBodyMaxBytes: 1024, upstreamTimeoutMs: 1000, rateLimitRpm: 0 },
    apiPaths: {
      providerModelsPath: '/v1/models',
      providerChatCompletionsPath: '/v1/chat/completions',
      providerWikiDocsPath: '/v1/wiki/docs',
      providerWikiQueryPath: '/v1/wiki/query',
      upstreamModelCatalogPath: '/v1/models',
      upstreamChatCompletionsPath: '/v1/chat/completions'
    },
    rag: defaultRagSettings(),
    upstream: { baseUrl: '', profileId: 'default', modelOverrides: {} },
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
      semanticLimit: 60,
      semanticSearchEnabled: true,
      includeNeedsRefreshInRag: false,
      semanticScoreThreshold: 0.7,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 384,
      embeddingDevice: 'auto',
      embeddingDtype: 'q8',
      embeddingBaseUrl: '',
      embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
      embeddingTimeoutMs: 60000,
      queryRawFallback: true,
      rawSourceEditMode: 'replace_row',
      writeQueryAnswers: 'manual',
      defaultQueryOutputFormat: 'markdown',
      searchSyncMode: 'after_commit'
    },
    logging: { level: 'INFO', rotateMaxBytes: 1024, rotateMaxFiles: 5 }
  };
}

function expectInvalid(mutator, expectedText) {
  const cfg = baseConfig();
  mutator(cfg);
  let ok = false;
  try {
    validateRuntimeConfig(cfg);
  } catch (err) {
    ok = String(err.message || '').includes(expectedText);
  }
  assert(ok, `expected invalid config containing "${expectedText}"`);
}

function expectFailure(fn, expectedText) {
  let failed = false;
  try {
    fn();
  } catch (err) {
    failed = String(err?.message || err).includes(expectedText);
  }
  assert(failed, `expected failure containing "${expectedText}"`);
}

function main() {
  const defaults = defaultConfig();
  assert(defaults.agentic.rag.enabled === true, 'Agentic RAG must default to enabled for existing configs');
  const ragRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-rag-config-'));
  const ragConfig = defaultConfig();
  ragConfig.agentic.rag.enabled = false;
  saveRuntimeConfig(ragRoot, ragConfig);
  const savedRag = loadRuntimeConfig(ragRoot);
  assert(savedRag.agentic.rag.enabled === false, 'Agentic RAG off must survive save/load');
  assert(savedRag.rag.enabledDefault === defaults.rag.enabledDefault, 'Agentic setting must preserve Chat RAG');
  assert(mergeHotReloadableConfig(defaults, savedRag).agentic.rag.enabled === false, 'Agentic RAG must hot reload');
  delete ragConfig.agentic.rag;
  saveRuntimeConfig(ragRoot, ragConfig);
  assert(loadRuntimeConfig(ragRoot).agentic.rag.enabled === true, 'older configs must retain enabled behavior');
  const {buildKnowledgeRuntime, compositionRequestRuntime, COMPOSITION_TIMEOUT_CONFIG_KEYS} = require('../src/knowledge/compositionRuntime');
  const defaultKnowledge = compositionRequestRuntime(buildKnowledgeRuntime(defaults));
  assert(defaultKnowledge.firstResponseTimeoutMs === 180000 && defaultKnowledge.timeoutMs === 60000 && defaultKnowledge.overallTimeoutMs === 600000, 'Wiki deadlines must be independent of the provider idle default');
  for (const key of Object.values(COMPOSITION_TIMEOUT_CONFIG_KEYS)) {
    for (const value of [0, -1, 1.5, '60000', null, Infinity, 2147483648]) {
      expectInvalid(cfg => { cfg.wiki[String(key)] = value; }, 'wiki.' + key);
    }
  }
  assert(defaults.provider.upstreamTimeoutMs === 900000, 'upstream idle timeout should default to 15 minutes');
  assert(defaults.provider.upstreamTimeoutVersion === 2, 'upstream idle timeout defaults should carry migration version 2');
  assert(defaults.rag.contextCompactionEnabled === true, 'context compaction should default to enabled');
  assert(defaults.rag.upstreamMaxBytes === 100000, 'RAG upstream max bytes should default to 100000 bytes');
  assert(!Object.prototype.hasOwnProperty.call(defaults.rag, 'contextCompactionUseLlm'), 'context compaction useLlm option should not exist');
  assert(!Object.prototype.hasOwnProperty.call(defaults.rag, 'contextCompactionTargetChars'), 'context compaction target chars option should not exist');
  assert(!Object.prototype.hasOwnProperty.call(defaults.rag, 'contextCompactionMaxDocs'), 'context compaction max docs option should not exist');
  assert(defaults.wiki.semanticSearchEnabled === true, 'semantic vector search should be enabled by default');
  assert(defaults.wiki.includeNeedsRefreshInRag === false, 'stale Wiki pages should be excluded from RAG by default');
  assert(defaults.wiki.databaseMode === 'file', 'wiki sqlite database should default to file mode');
  assert(defaults.wiki.embeddingProvider === 'local_transformers', 'default embedding provider should be local_transformers');
  assert(defaults.wiki.embeddingModel === 'intfloat/multilingual-e5-small', 'default embedding model should be multilingual-e5-small');
  assert(defaults.wiki.embeddingDimensions === 384, 'default embedding dimensions should be 384 for multilingual-e5-small');
  assert(defaults.wiki.embeddingDevice === 'auto', 'default embedding device should be auto');
  assert(defaults.wiki.embeddingDtype === 'q8', 'default embedding dtype should be q8');
  assert(defaults.wiki.embeddingBatchMode === 'auto', 'embedding batch mode should default to auto');
  assert(defaults.wiki.embeddingBatchSize === 16 && defaults.wiki.embeddingMaxBatchSize === 32,
    'embedding batch start/max defaults should be 16/32');
  assert(defaults.wiki.embeddingMaxBatchTokens === 16384, 'embedding batch token limit should default to 16384');
  assert(defaults.wiki.embeddingCacheEnabled === true, 'embedding cache should be enabled by default');
  assert(defaults.wiki.searchLexicalFirst === true, 'lexical-first projection should be enabled by default');
  assert(defaults.wiki.searchProjectionPipelineDepth === 2, 'projection pipeline depth should default to 2');
  assert(defaults.wiki.searchSyncMode === 'after_commit', 'search projection sync should default to background after-commit mode');
  assert(defaults.wiki.searchSyncModeVersion === 1, 'search projection sync mode should carry schema version 1');
  assert(!Object.prototype.hasOwnProperty.call(defaults.wiki, 'vectorSyncMode'), 'legacy vector sync mode must not exist in defaults');
  assert(defaults.apiPaths.providerChatCompletionsPath === '/v1/chat/completions', 'provider chat path should default to OpenAI-compatible path');
  assert(defaults.apiPaths.providerModelsPath === '/v1/models', 'provider model path should default to OpenAI-compatible path');
  assert(Array.isArray(defaults.agentic.skills.bootstrapSkillNames), 'agentic skills bootstrap list should exist');
  assert(defaults.agentic.skills.bootstrapSkillNames.length === 0, 'bootstrap skills should not be injected by default');
  assert(defaults.agentic.mcp.enabled === false, 'MCP should default to disabled');
  assert(Array.isArray(defaults.agentic.mcp.servers) && defaults.agentic.mcp.servers.length === 0, 'MCP servers should default to empty');
  assert(!Object.prototype.hasOwnProperty.call(defaults.apiPaths, 'upstreamOpenWebUiModelCatalogPath'), 'Open WebUI model catalog path should not exist in default apiPaths');
  assert(!Object.prototype.hasOwnProperty.call(defaults.apiPaths, 'upstreamOpenWebUiChatCompletionsPath'), 'Open WebUI chat path should not exist in default apiPaths');
  assert(!Object.prototype.hasOwnProperty.call(defaults.apiPaths, 'upstreamOpenWebUiV1ChatCompletionsPath'), 'Open WebUI v1 chat path should not exist in default apiPaths');
  assert(defaults.wiki.semanticLimit === 60, 'semantic candidate limit should default to 60');
  assert(defaults.wiki.annRefineFactor === 10, 'ANN refinement should default to 10');
  assert(defaults.rag.docTopKDefault === 25 && defaults.rag.finalContextChunkCount === 25, 'RAG should have room for dense20 + BM25 2 + graph3');
  assert(defaults.wiki.searchRankingMode === 'vector_first' && defaults.wiki.denseTopK === 20
    && defaults.wiki.bm25AppendTopN === 2 && defaults.wiki.bm25MinAppend === 0
    && defaults.wiki.graphAppendTopN === 3 && defaults.rag.graphContextMaxTokens === 1200, 'ordered union defaults');
  expectInvalid(cfg => { cfg.wiki.searchRankingMode = 'unknown'; }, 'wiki.searchRankingMode');
  assert(defaults.wiki.denseLexicalWeight === 0.01, 'bounded dense tie-break default');
  assert(defaults.wiki.queryEmbeddingCacheEnabled === true, 'bounded query vector cache default');
  expectInvalid(cfg => { cfg.wiki.queryEmbeddingCacheEnabled = 'yes'; }, 'wiki.queryEmbeddingCacheEnabled');
  for (const value of [-1, .051, NaN, Infinity, '0.01']) {
    expectInvalid(cfg => { cfg.wiki.denseLexicalWeight = value; }, 'wiki.denseLexicalWeight');
  }
  for (const key of ['denseTopK', 'bm25AppendTopN', 'bm25MinAppend', 'graphAppendTopN']) {
    for (const value of [-1, 1.5, 1001, '2']) expectInvalid(cfg => { cfg.wiki[key] = value; }, `wiki.${key}`);
  }
  expectInvalid(cfg => { cfg.wiki.bm25MinAppend = 6; }, 'wiki.bm25MinAppend');
  for (const value of [-1, 1.5, 32001, '1200']) expectInvalid(cfg => { cfg.rag.graphContextMaxTokens = value; }, 'rag.graphContextMaxTokens');
  validateRuntimeConfig(baseConfig()); // Older configs can omit annRefineFactor.
  assert(defaults.upstream.fileWriteChunkingEnabled === true && defaults.upstream.fileWriteChunkMaxChars === 4000, 'file chunk defaults');
  for (const value of ['true', 1, null]) expectInvalid(cfg => { cfg.upstream.fileWriteChunkingEnabled = value; }, 'upstream.fileWriteChunkingEnabled');
  for (const value of [0, 255, 64001, 1.5, '4000', null]) expectInvalid(cfg => { cfg.upstream.fileWriteChunkMaxChars = value; }, 'upstream.fileWriteChunkMaxChars');
  const chunkRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-chunk-config-'));
  const chunkConfig = defaultConfig();
  chunkConfig.upstream.fileWriteChunkingEnabled = true;
  chunkConfig.upstream.fileWriteChunkMaxChars = 2000;
  chunkConfig.wiki.compositionFirstResponseTimeoutMs = 240000;
  chunkConfig.wiki.compositionIdleTimeoutMs = 90000;
  chunkConfig.wiki.compositionOverallTimeoutMs = 480000;
  const chunkSaved = saveRuntimeConfig(chunkRoot, chunkConfig);
  assert(chunkSaved.upstream.fileWriteChunkingEnabled && chunkSaved.upstream.fileWriteChunkMaxChars === 2000, 'file chunk config round trip');
  const chunkApplied = mergeHotReloadableConfig(defaults, chunkSaved);
  for (const key of Object.values(COMPOSITION_TIMEOUT_CONFIG_KEYS)) {
    assert(chunkSaved.wiki[String(key)] === chunkConfig.wiki[String(key)], 'Wiki timeout save/load: ' + key);
    assert(chunkApplied.wiki[String(key)] === chunkSaved.wiki[String(key)], 'Wiki timeout hot reload: ' + key);
  }
  assert(chunkApplied.upstream.fileWriteChunkingEnabled && chunkApplied.upstream.fileWriteChunkMaxChars === 2000, 'file chunk hot reload');
  for (const factor of [1, 2, 10, 100]) {
    const cfg: any = baseConfig();
    cfg.wiki.annRefineFactor = factor;
    validateRuntimeConfig(cfg);
  }
  for (const factor of [0, -1, 1.5, 101, NaN, Infinity, '10']) {
    expectInvalid((cfg) => { cfg.wiki.annRefineFactor = factor; }, 'wiki.annRefineFactor');
  }
  for (const key of LEGACY_RERANK_KEYS) {
    assert(!Object.prototype.hasOwnProperty.call(defaults.wiki, key), `default config should not contain legacy ${key}`);
  }
  const freshRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-fresh-'));
  const freshConfig = loadRuntimeConfig(freshRoot);
  const freshPersisted = JSON.parse(fs.readFileSync(path.join(freshRoot, 'app-config.json'), 'utf8'));
  assert(freshConfig.rag.upstreamMaxBytes === 100000, 'fresh config should load default upstreamMaxBytes');
  assert(freshConfig.wiki.annRefineFactor === 10 && freshPersisted.wiki.annRefineFactor === 10,
    'fresh config should load and persist ANN refinement 10');
  assert(freshPersisted.rag.upstreamMaxBytes === 100000, 'fresh persisted config should write upstreamMaxBytes');
  const legacyAnnConfig = { ...freshPersisted, wiki: { ...freshPersisted.wiki } };
  delete legacyAnnConfig.wiki.annRefineFactor;
  fs.writeFileSync(path.join(freshRoot, 'app-config.json'), JSON.stringify(legacyAnnConfig));
  assert(loadRuntimeConfig(freshRoot).wiki.annRefineFactor === 10, 'legacy config should load ANN refinement 10');
  legacyAnnConfig.wiki.annRefineFactor = 2;
  fs.writeFileSync(path.join(freshRoot, 'app-config.json'), JSON.stringify(legacyAnnConfig));
  assert(loadRuntimeConfig(freshRoot).wiki.annRefineFactor === 2, 'persisted ANN refinement override must be preserved');

  const envBackup = {
    baseUrl: process.env.UPSTREAM_BASE_URL,
    profileId: process.env.UPSTREAM_PROFILE_ID,
    model: process.env.UPSTREAM_MODEL
  };
  process.env.UPSTREAM_BASE_URL = 'http://env-only.example';
  process.env.UPSTREAM_PROFILE_ID = 'env-only-profile';
  process.env.UPSTREAM_MODEL = 'env-only-model';
  const envRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-env-'));
  const envConfig = loadRuntimeConfig(envRoot);
  const envPersisted = JSON.parse(fs.readFileSync(path.join(envRoot, 'app-config.json'), 'utf8'));
  assert(envConfig.upstream.baseUrl === 'http://env-only.example', 'environment defaults should apply to the current runtime');
  assert(envPersisted.upstream.baseUrl === '' && envPersisted.upstream.profileId === 'default' && envPersisted.upstream.model === '', 'environment defaults must not be persisted into a fresh config');
  if (envBackup.baseUrl == null) delete process.env.UPSTREAM_BASE_URL; else process.env.UPSTREAM_BASE_URL = envBackup.baseUrl;
  if (envBackup.profileId == null) delete process.env.UPSTREAM_PROFILE_ID; else process.env.UPSTREAM_PROFILE_ID = envBackup.profileId;
  if (envBackup.model == null) delete process.env.UPSTREAM_MODEL; else process.env.UPSTREAM_MODEL = envBackup.model;

  const tokenRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-token-profile-'));
  fs.mkdirSync(path.join(tokenRoot, 'secrets'), { recursive: true });
  assert(tokenFilename('team/a') !== tokenFilename('team?a'), 'distinct profile ids must not collide on token filenames');
  saveOpenWebUiToken(tokenRoot, 'team/a', 'token-a');
  saveOpenWebUiToken(tokenRoot, 'team?a', 'token-b');
  assert(loadOpenWebUiToken(tokenRoot, 'team/a') === 'token-a', 'first colliding-profile token should remain isolated');
  assert(loadOpenWebUiToken(tokenRoot, 'team?a') === 'token-b', 'second colliding-profile token should remain isolated');

  const corruptRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-corrupt-'));
  const corruptPath = path.join(corruptRoot, 'app-config.json');
  const corruptBytes = '{"upstream":{"baseUrl":"http://keep-me"}';
  fs.writeFileSync(corruptPath, corruptBytes, 'utf8');
  expectFailure(() => loadRuntimeConfig(corruptRoot), 'config_parse_failed');
  assert(fs.readFileSync(corruptPath, 'utf8') === corruptBytes, 'corrupt config should not be replaced with defaults');

  const readErrorRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-read-error-'));
  const readErrorPath = path.join(readErrorRoot, 'app-config.json');
  const readErrorBytes = JSON.stringify(defaultConfig(), null, 2);
  fs.writeFileSync(readErrorPath, readErrorBytes, 'utf8');
  const originalReadFileSync = fs.readFileSync;
  fs.readFileSync = (target, ...args) => {
    if (path.resolve(String(target)) === path.resolve(readErrorPath)) {
      const err: any = new Error('simulated access denied');
      err.code = 'EACCES';
      throw err;
    }
    return originalReadFileSync.call(fs, target, ...args);
  };
  try {
    expectFailure(() => loadRuntimeConfig(readErrorRoot), 'config_read_failed');
  } finally {
    fs.readFileSync = originalReadFileSync;
  }
  assert(fs.readFileSync(readErrorPath, 'utf8') === readErrorBytes, 'unreadable config should not be replaced with defaults');

  const atomicRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-atomic-'));
  loadRuntimeConfig(atomicRoot);
  const atomicPath = path.join(atomicRoot, 'app-config.json');
  const atomicOriginal = fs.readFileSync(atomicPath, 'utf8');
  const atomicNext = defaultConfig();
  atomicNext.provider.port = 18484;
  const originalRenameSync = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (path.resolve(String(to)) === path.resolve(atomicPath)) {
      const err: any = new Error('simulated rename failure');
      err.code = 'EACCES';
      throw err;
    }
    return originalRenameSync.call(fs, from, to);
  };
  try {
    expectFailure(() => saveRuntimeConfig(atomicRoot, atomicNext), 'simulated rename failure');
  } finally {
    fs.renameSync = originalRenameSync;
  }
  assert(fs.readFileSync(atomicPath, 'utf8') === atomicOriginal, 'failed atomic save should preserve the prior config');
  assert(
    !fs.readdirSync(atomicRoot).some((name) => name.startsWith('app-config.json.tmp-')),
    'failed atomic save should clean up its temporary file'
  );
  assert(saveRuntimeConfig(atomicRoot, atomicNext).provider.port === 18484, 'atomic config save should replace the file after recovery');

  const migratedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-migrate-'));
  const persisted = defaultConfig();
  persisted.wiki.databaseMode = 'memory';
  persisted.wiki.embeddingProvider = 'disabled';
  persisted.wiki.semanticSearchEnabled = false;
  persisted.wiki.embeddingModel = '';
  persisted.wiki.embeddingDimensions = 0;
  persisted.wiki.semanticLimit = 20;
  Object.assign(persisted.wiki, {
    rerankEnabled: false,
    rerankProvider: 'disabled',
    rerankModel: 'legacy/model',
    rerankCandidateLimit: 12,
    rerankBatchSize: 2,
    rerankMaxLength: 128,
    rerankTimeoutMs: 1000,
    rerankScoreWeight: 0.5,
    rerankAllowRemoteModels: true,
    rerankDtype: 'fp32'
  });
  persisted.wiki.vectorSyncMode = 'manual';
  delete persisted.wiki.vectorSyncModeVersion;
  persisted.rag.contextCompactionEnabled = false;
  persisted.rag.contextCompactionUseLlm = false;
  persisted.rag.contextCompactionTargetChars = 1800;
  persisted.rag.contextCompactionMaxDocs = 12;
  fs.writeFileSync(path.join(migratedRoot, 'app-config.json'), JSON.stringify(persisted, null, 2), 'utf8');
  const migrated = loadRuntimeConfig(migratedRoot);
  assert(migrated.wiki.databaseMode === 'file', 'persisted memory sqlite mode should migrate to file mode');
  assert(migrated.wiki.semanticSearchEnabled === true, 'persisted disabled semantic search should migrate to enabled');
  assert(migrated.wiki.embeddingProvider === 'local_transformers', 'persisted disabled embedding provider should migrate to local_transformers');
  assert(migrated.wiki.embeddingModel === 'intfloat/multilingual-e5-small', 'persisted disabled embedding model should migrate to multilingual-e5-small');
  assert(migrated.wiki.embeddingDimensions === 384, 'persisted disabled embedding dimensions should migrate to 384');
  assert(migrated.wiki.embeddingDevice === 'auto', 'persisted disabled embedding device should migrate to auto');
  assert(migrated.wiki.embeddingDtype === 'q8', 'persisted disabled embedding dtype should migrate to q8');
  assert(migrated.wiki.searchSyncMode === 'after_commit', 'search projection sync should keep the current after-commit default');
  assert(!Object.prototype.hasOwnProperty.call(migrated.wiki, 'vectorSyncMode'), 'legacy vector sync mode should be discarded');
  assert(!Object.prototype.hasOwnProperty.call(migrated.wiki, 'vectorSyncModeVersion'), 'legacy vector sync mode version should be discarded');
  assert(migrated.wiki.semanticLimit === 60, 'legacy reranker config should migrate semanticLimit to 60');
  for (const key of LEGACY_RERANK_KEYS) {
    assert(!Object.prototype.hasOwnProperty.call(migrated.wiki, key), `loaded config should remove legacy ${key}`);
  }
  const savedMigrated = saveRuntimeConfig(migratedRoot, migrated);
  const persistedMigrated = JSON.parse(fs.readFileSync(path.join(migratedRoot, 'app-config.json'), 'utf8'));
  assert(savedMigrated.wiki.semanticLimit === 60, 'saved migrated config should keep semanticLimit 60');
  assert(persistedMigrated.wiki.semanticLimit === 60, 'persisted migrated config should keep semanticLimit 60');
  for (const key of LEGACY_RERANK_KEYS) {
    assert(!Object.prototype.hasOwnProperty.call(savedMigrated.wiki, key), `save result should remove legacy ${key}`);
    assert(!Object.prototype.hasOwnProperty.call(persistedMigrated.wiki, key), `persisted config should remove legacy ${key}`);
  }
  assert(migrated.rag.contextCompactionEnabled === false, 'context compaction enabled flag should remain user-configurable');
  assert(!Object.prototype.hasOwnProperty.call(migrated.rag, 'contextCompactionUseLlm'), 'persisted compaction useLlm should be removed while loading');
  assert(!Object.prototype.hasOwnProperty.call(migrated.rag, 'contextCompactionTargetChars'), 'persisted compaction target chars should be removed while loading');
  assert(!Object.prototype.hasOwnProperty.call(migrated.rag, 'contextCompactionMaxDocs'), 'persisted compaction max docs should be removed while loading');
  for (const legacyTimeoutMs of [60000, 600000]) {
    const legacyTimeoutRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-timeout-migrate-'));
    const legacyTimeoutConfig = defaultConfig();
    legacyTimeoutConfig.provider.upstreamTimeoutMs = legacyTimeoutMs;
    delete legacyTimeoutConfig.provider.upstreamTimeoutVersion;
    fs.writeFileSync(path.join(legacyTimeoutRoot, 'app-config.json'), JSON.stringify(legacyTimeoutConfig, null, 2), 'utf8');
    const migratedTimeoutConfig = loadRuntimeConfig(legacyTimeoutRoot);
    assert(migratedTimeoutConfig.provider.upstreamTimeoutMs === 900000, `legacy ${legacyTimeoutMs}ms upstream timeout should migrate to 15 minutes`);
    assert(migratedTimeoutConfig.provider.upstreamTimeoutVersion === 2, 'legacy upstream timeout should migrate to version 2');
  }
  const customTimeoutRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-timeout-custom-'));
  const customTimeoutConfig = defaultConfig();
  customTimeoutConfig.provider.upstreamTimeoutMs = 120000;
  delete customTimeoutConfig.provider.upstreamTimeoutVersion;
  fs.writeFileSync(path.join(customTimeoutRoot, 'app-config.json'), JSON.stringify(customTimeoutConfig, null, 2), 'utf8');
  const preservedCustomTimeoutConfig = loadRuntimeConfig(customTimeoutRoot);
  assert(preservedCustomTimeoutConfig.provider.upstreamTimeoutMs === 120000, 'custom upstream timeout should survive timeout migration');
  const legacyMemoryDbRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-memory-db-migrate-'));
  const legacyMemoryDbConfig = defaultConfig();
  legacyMemoryDbConfig.wiki.databaseMode = 'memory';
  fs.writeFileSync(path.join(legacyMemoryDbRoot, 'app-config.json'), JSON.stringify(legacyMemoryDbConfig, null, 2), 'utf8');
  const migratedMemoryDbConfig = loadRuntimeConfig(legacyMemoryDbRoot);
  assert(migratedMemoryDbConfig.wiki.databaseMode === 'file', 'legacy memory database mode should load as file mode');
  const savedMemoryDbConfig = saveRuntimeConfig(legacyMemoryDbRoot, {
    ...migratedMemoryDbConfig,
    wiki: {
      ...migratedMemoryDbConfig.wiki,
      databaseMode: 'memory'
    }
  });
  assert(savedMemoryDbConfig.wiki.databaseMode === 'file', 'saved memory database mode should persist as file mode');
  const legacyApiPathsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-api-paths-migrate-'));
  const legacyApiPathsConfig = defaultConfig();
  delete legacyApiPathsConfig.apiPaths;
  fs.writeFileSync(path.join(legacyApiPathsRoot, 'app-config.json'), JSON.stringify(legacyApiPathsConfig, null, 2), 'utf8');
  const migratedApiPaths = loadRuntimeConfig(legacyApiPathsRoot);
  assert(migratedApiPaths.apiPaths.providerChatCompletionsPath === '/v1/chat/completions', 'missing apiPaths should migrate to defaults');
  const staleOpenWebUiApiPathsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-api-paths-stale-openwebui-'));
  const staleOpenWebUiApiPathsConfig = defaultConfig();
  staleOpenWebUiApiPathsConfig.apiPaths.upstreamModelCatalogPath = '/api/v1/models';
  staleOpenWebUiApiPathsConfig.apiPaths.upstreamChatCompletionsPath = '/api/chat/completions';
  staleOpenWebUiApiPathsConfig.apiPaths.upstreamOpenWebUiModelCatalogPath = '/legacy/openwebui/models';
  staleOpenWebUiApiPathsConfig.apiPaths.upstreamOpenWebUiChatCompletionsPath = '/legacy/openwebui/chat';
  staleOpenWebUiApiPathsConfig.apiPaths.upstreamOpenWebUiV1ChatCompletionsPath = '/legacy/openwebui/v1/chat';
  fs.writeFileSync(path.join(staleOpenWebUiApiPathsRoot, 'app-config.json'), JSON.stringify(staleOpenWebUiApiPathsConfig, null, 2), 'utf8');
  const migratedStaleOpenWebUiApiPaths = loadRuntimeConfig(staleOpenWebUiApiPathsRoot);
  assert(migratedStaleOpenWebUiApiPaths.apiPaths.upstreamModelCatalogPath === '/api/v1/models', 'active upstream model path should keep Open WebUI value');
  assert(migratedStaleOpenWebUiApiPaths.apiPaths.upstreamChatCompletionsPath === '/api/chat/completions', 'active upstream chat path should keep Open WebUI value');
  assert(!Object.prototype.hasOwnProperty.call(migratedStaleOpenWebUiApiPaths.apiPaths, 'upstreamOpenWebUiModelCatalogPath'), 'stale Open WebUI model path should be dropped while loading');
  assert(!Object.prototype.hasOwnProperty.call(migratedStaleOpenWebUiApiPaths.apiPaths, 'upstreamOpenWebUiChatCompletionsPath'), 'stale Open WebUI chat path should be dropped while loading');
  assert(!Object.prototype.hasOwnProperty.call(migratedStaleOpenWebUiApiPaths.apiPaths, 'upstreamOpenWebUiV1ChatCompletionsPath'), 'stale Open WebUI v1 chat path should be dropped while loading');
  const hotCurrent = defaultConfig();
  const hotSaved = defaultConfig();
  hotSaved.apiPaths.providerChatCompletionsPath = '/local/hot/chat';
  const hotMerged = mergeHotReloadableConfig(hotCurrent, hotSaved);
  assert(hotMerged.apiPaths.providerChatCompletionsPath === '/local/hot/chat', 'apiPaths should hot reload from saved config');
  validateRuntimeConfig(baseConfig());
  const maxContext = normalizeRagSettings({
    contextMaxCharsTotal: MAX_CONTEXT_BUDGET_CHARS,
    contextDocsMaxChars: MAX_CONTEXT_BUDGET_CHARS
  });
  assert(maxContext.contextMaxCharsTotal === 1000000, 'rag context total should support 1M chars');
  assert(maxContext.contextDocsMaxChars === 1000000, 'rag docs context should support 1M chars');
  const overMaxContext = normalizeRagSettings({
    contextMaxCharsTotal: MAX_CONTEXT_BUDGET_CHARS + 1000,
    contextDocsMaxChars: MAX_CONTEXT_BUDGET_CHARS + 1000
  });
  assert(overMaxContext.contextMaxCharsTotal === MAX_CONTEXT_BUDGET_CHARS, 'rag context total should clamp above 1M');
  assert(overMaxContext.contextDocsMaxChars === MAX_CONTEXT_BUDGET_CHARS, 'rag docs context should clamp above 1M');
  const promptBudget = normalizeRagSettings({ upstreamMaxBytes: 1000 });
  assert(promptBudget.upstreamMaxBytes === 32768, 'rag upstream max bytes should clamp to minimum');
  const promptBudgetCustom = normalizeRagSettings({ upstreamMaxBytes: 300000 });
  assert(promptBudgetCustom.upstreamMaxBytes === 300000, 'rag upstream max bytes should keep Admin value below max');
  const mcpRagDefaults = normalizeRagSettings({});
  assert(mcpRagDefaults.mcpSearchEnabled === true, 'read-only MCP data search should be enabled for RAG by default');
  assert(mcpRagDefaults.mcpSearchMaxServers === 4, 'MCP RAG should keep a bounded server fan-out');
  assert(mcpRagDefaults.mcpSearchMaxHits === 8, 'MCP RAG should keep a bounded evidence quota');
  const mcpRagClamped = normalizeRagSettings({
    mcpSearchMaxServers: 999,
    mcpSearchMaxHits: 999,
    mcpSearchTimeoutMs: 999999,
    mcpSearchMaxCharsPerHit: 999999
  });
  assert(mcpRagClamped.mcpSearchMaxServers === 10, 'MCP RAG server fan-out should clamp');
  assert(mcpRagClamped.mcpSearchMaxHits === 30, 'MCP RAG evidence count should clamp');
  assert(mcpRagClamped.mcpSearchTimeoutMs === 1900, 'MCP RAG timeout should fit the shared retrieval budget');
  assert(mcpRagClamped.mcpSearchMaxCharsPerHit === 20000, 'MCP RAG hit size should clamp');
  const promptBudgetOverMax = normalizeRagSettings({ upstreamMaxBytes: MAX_UPSTREAM_MAX_BYTES + 1 });
  assert(
    promptBudgetOverMax.upstreamMaxBytes === MAX_UPSTREAM_MAX_BYTES,
    'rag upstream max bytes should clamp to Admin max'
  );
  const docsOverTotalContext = normalizeRagSettings({
    contextMaxCharsTotal: 128000,
    contextDocsMaxChars: 900000
  });
  assert(docsOverTotalContext.contextMaxCharsTotal === 128000, 'rag context total should keep entered value');
  assert(docsOverTotalContext.contextDocsMaxChars === 900000, 'legacy total chars must not overwrite the independently configured evidence budget');
  expectInvalid((c) => { c.provider.port = 0; }, 'provider.port');
  expectInvalid((c) => { c.rag.upstreamMaxBytes = 0; }, 'rag.upstreamMaxBytes');
  expectInvalid((c) => { c.rag.upstreamMaxBytes = 1; }, 'rag.upstreamMaxBytes');
  expectInvalid((c) => { c.rag.upstreamMaxBytes = MAX_UPSTREAM_MAX_BYTES + 1; }, 'rag.upstreamMaxBytes');
  expectInvalid((c) => { c.provider.rateLimitRpm = -1; }, 'provider.rateLimitRpm');
  expectInvalid((c) => {
    c.agentic = {
      mcp: {
        enabled: true,
        servers: [{ id: 'mock', enabled: true, type: 'http', command: 'node' }]
      }
    };
  }, 'agentic.mcp.servers.type must be stdio');
  expectInvalid((c) => {
    c.agentic = {
      mcp: {
        enabled: true,
        servers: [{ id: 'mock', enabled: true, type: 'stdio', command: '' }]
      }
    };
  }, 'agentic.mcp.servers.command is required when enabled');
  expectInvalid((c) => {
    c.agentic = {
      mcp: {
        enabled: true,
        servers: [
          { id: 'mock', enabled: false, type: 'stdio', command: '' },
          { id: 'mock', enabled: false, type: 'stdio', command: '' }
        ]
      }
    };
  }, 'agentic.mcp.servers.id must be unique');
  expectInvalid((c) => { c.apiPaths.providerChatCompletionsPath = 'v1/chat/completions'; }, 'apiPaths.providerChatCompletionsPath');
  expectInvalid((c) => { c.apiPaths.upstreamModelCatalogPath = 'https://example.test/v1/models'; }, 'apiPaths.upstreamModelCatalogPath');
  expectInvalid((c) => { c.apiPaths.providerWikiDocsPath = '/v1/wiki/docs?mode=upsert'; }, 'apiPaths.providerWikiDocsPath');
  expectInvalid((c) => { c.apiPaths.providerWikiDocsPath = c.apiPaths.providerChatCompletionsPath; }, 'apiPaths provider route paths must be unique');
  expectInvalid((c) => { c.logging.level = 'TRACE'; }, 'logging.level');
  expectInvalid((c) => { c.wiki.databaseMode = 'memory'; }, 'wiki.databaseMode');
  expectInvalid((c) => { c.wiki.databaseMode = 'disk'; }, 'wiki.databaseMode');
  expectInvalid((c) => { c.provider.port = 1.5; }, 'provider.port');
  expectInvalid((c) => { c.provider.port = 70000; }, 'provider.port');
  expectInvalid((c) => { c.provider.listenHost = '0.0.0.0'; }, 'provider.listenHost');
  expectInvalid((c) => { c.provider.requestBodyMaxBytes = Number.POSITIVE_INFINITY; }, 'provider.requestBodyMaxBytes');
  expectInvalid((c) => { c.wiki.databaseFile = '../outside.sqlite'; }, 'wiki.databaseFile');
  expectInvalid((c) => { c.wiki.databaseFile = 'nested/outside.sqlite'; }, 'wiki.databaseFile');
  expectInvalid((c) => { c.wiki.databaseFile = 'C:\\outside.sqlite'; }, 'wiki.databaseFile');
  expectInvalid((c) => { c.wiki.databaseFlushOnClose = 'yes'; }, 'wiki.databaseFlushOnClose');
  expectInvalid((c) => { c.wiki.rawSourceEditMode = 'inline_edit'; }, 'wiki.rawSourceEditMode');
  expectInvalid((c) => { c.wiki.writeQueryAnswers = 'auto'; }, 'wiki.writeQueryAnswers');
  expectInvalid((c) => { c.wiki.semanticSearchEnabled = 'yes'; }, 'wiki.semanticSearchEnabled');
  expectInvalid((c) => { c.wiki.includeNeedsRefreshInRag = 'yes'; }, 'wiki.includeNeedsRefreshInRag');
  expectInvalid((c) => { c.wiki.semanticScoreThreshold = 1.1; }, 'wiki.semanticScoreThreshold');
  expectInvalid((c) => { c.wiki.embeddingProvider = 'local_hash'; }, 'wiki.embeddingProvider');
  expectInvalid((c) => { c.wiki.embeddingBatchMode = 'unbounded'; }, 'wiki.embeddingBatchMode');
  expectInvalid((c) => {
    c.wiki.embeddingBatchSize = 33;
    c.wiki.embeddingMaxBatchSize = 32;
  }, 'wiki.embeddingBatchSize must be less than or equal');
  expectInvalid((c) => { c.wiki.embeddingMaxBatchTokens = 128; }, 'wiki.embeddingMaxBatchTokens');
  expectInvalid((c) => { c.wiki.embeddingCacheEnabled = 'yes'; }, 'wiki.embeddingCacheEnabled');
  expectInvalid((c) => { c.wiki.searchLexicalFirst = 'yes'; }, 'wiki.searchLexicalFirst');
  expectInvalid((c) => { c.wiki.searchProjectionPipelineDepth = 5; }, 'wiki.searchProjectionPipelineDepth');
  const localEmbeddingConfig = baseConfig();
  expectInvalid((c) => { c.wiki.richImportEnabled = 'yes'; }, 'wiki.richImportEnabled');
  expectInvalid((c) => { c.wiki.imageAnalysisMaxRequestBytes = 1024; }, 'wiki.imageAnalysisMaxRequestBytes');
  expectInvalid((c) => { c.wiki.imageAnalysisMaxRequestBytes = 9*1024*1024; }, 'wiki.imageAnalysisMaxRequestBytes');
  const richImportOff: any = baseConfig();
  richImportOff.wiki.richImportEnabled = false;
  validateRuntimeConfig(richImportOff);
  localEmbeddingConfig.wiki.embeddingProvider = 'local_transformers';
  localEmbeddingConfig.wiki.embeddingModel = 'intfloat/multilingual-e5-small';
  localEmbeddingConfig.wiki.embeddingDimensions = 384;
  localEmbeddingConfig.wiki.embeddingDevice = 'webgpu';
  localEmbeddingConfig.wiki.embeddingDtype = 'q8';
  localEmbeddingConfig.wiki.embeddingBaseUrl = '';
  validateRuntimeConfig(localEmbeddingConfig);
  expectInvalid((c) => {
    c.wiki.embeddingDevice = 'cuda';
  }, 'wiki.embeddingDevice');
  expectInvalid((c) => {
    c.wiki.embeddingDtype = 'fp16';
  }, 'wiki.embeddingDtype');
  expectInvalid((c) => {
    c.wiki.embeddingProvider = 'openai_compatible';
    c.wiki.embeddingModel = '';
    c.wiki.embeddingDimensions = 8;
    c.wiki.embeddingBaseUrl = 'http://127.0.0.1:1';
  }, 'wiki.embeddingModel');
  expectInvalid((c) => {
    c.wiki.embeddingProvider = 'openai_compatible';
    c.wiki.embeddingModel = 'embed';
    c.wiki.embeddingDimensions = 0;
    c.wiki.embeddingBaseUrl = 'http://127.0.0.1:1';
  }, 'wiki.embeddingDimensions');
  for (const contextWindow of [-1, 1.5, 2097153]) {
    expectInvalid((c) => { c.upstream.modelOverrides = { test: { contextWindow } }; }, 'modelOverrides.contextWindow');
  }
  const contextConfig = baseConfig();
  contextConfig.upstream.modelOverrides = { test: { contextWindow: 65536 }, automatic: { contextWindow: 0 } };
  validateRuntimeConfig(contextConfig);
  expectInvalid((c) => { c.upstream.profileId = ''; }, 'upstream.profileId');
  const upstreamV1Config = baseConfig();
  upstreamV1Config.upstream.baseUrl = 'http://192.168.50.23:8080/v1';
  validateRuntimeConfig(upstreamV1Config);
  const upstreamApiConfig = baseConfig();
  upstreamApiConfig.upstream.baseUrl = 'http://192.168.50.23:8080/api';
  validateRuntimeConfig(upstreamApiConfig);
  const upstreamApiV1Config = baseConfig();
  upstreamApiV1Config.upstream.baseUrl = 'http://192.168.50.23:8080/api/v1';
  validateRuntimeConfig(upstreamApiV1Config);
  const upstreamRootConfig = baseConfig();
  upstreamRootConfig.upstream.baseUrl = 'http://192.168.50.23:8080';
  validateRuntimeConfig(upstreamRootConfig);
  const invalidUpstreamRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-upstream-url-'));
  fs.writeFileSync(path.join(invalidUpstreamRoot, 'app-config.json'), JSON.stringify(upstreamRootConfig, null, 2), 'utf8');
  const loadedInvalidUpstream = loadRuntimeConfig(invalidUpstreamRoot);
  assert(loadedInvalidUpstream.upstream.baseUrl === 'http://192.168.50.23:8080', 'configured upstream URL should load without endpoint suffix checks');
  const overrideConfig = baseConfig();
  overrideConfig.upstream.modelOverrides = {
    'qwen3-coder': {
      toolCallStrategy: 'native_then_json_fallback',
      supportsNativeToolCalls: true,
      streamTextMode: 'cumulative',
      defaultExtraBody: { enable_thinking: false }
    }
  };
  validateRuntimeConfig(overrideConfig);
  for (const streamTextMode of ['auto', '', true, 1, {}]) {
    expectInvalid((c) => {
      c.upstream.modelOverrides = { 'qwen3-coder': { streamTextMode } };
    }, 'upstream.modelOverrides.streamTextMode');
  }
  expectInvalid((c) => {
    c.upstream.modelOverrides = { 'qwen3-coder': { toolCallStrategy: 'bad_strategy' } };
  }, 'upstream.modelOverrides.toolCallStrategy');
  expectInvalid((c) => {
    c.upstream.modelOverrides = { 'qwen3-coder': { baseUrl: 'https://example.invalid' } };
  }, 'cannot override secrets');
  expectInvalid((c) => {
    c.upstream.modelOverrides = { 'qwen3-coder': { defaultExtraBody: { value: 'x'.repeat(4097) } } };
  }, 'string is too long');
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
