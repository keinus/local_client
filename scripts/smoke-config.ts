/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultConfig, loadRuntimeConfig, saveRuntimeConfig, validateRuntimeConfig } = require('../src/config');
const { mergeHotReloadableConfig } = require('../src/runtimeState');
const { MAX_CONTEXT_BUDGET_CHARS, defaultRagSettings, normalizeRagSettings } = require('../src/ragOptions');
const { isWikiRerankEnabled, normalizeWikiRerankConfig } = require('../src/wikiReranker');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function baseConfig() {
  return {
    provider: { port: 17373, requestBodyMaxBytes: 1024, upstreamTimeoutMs: 1000, rateLimitRpm: 0 },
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
      semanticLimit: 20,
      semanticSearchEnabled: true,
      semanticScoreThreshold: 0.7,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'onnx-community/embeddinggemma-300m-ONNX',
      embeddingDimensions: 512,
      embeddingDevice: 'auto',
      embeddingDtype: 'q8',
      embeddingBaseUrl: '',
      embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
      embeddingTimeoutMs: 60000,
      queryRawFallback: true,
      rawSourceEditMode: 'replace_row',
      writeQueryAnswers: 'manual',
      defaultQueryOutputFormat: 'markdown',
      vectorSyncMode: 'after_commit',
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

function main() {
  const defaults = defaultConfig();
  assert(defaults.rag.contextCompactionEnabled === true, 'context compaction should default to enabled');
  assert(defaults.rag.upstreamPromptMaxBytes === 300000, 'RAG upstream prompt max bytes should default to 300000');
  assert(!Object.prototype.hasOwnProperty.call(defaults.rag, 'contextCompactionUseLlm'), 'context compaction useLlm option should not exist');
  assert(!Object.prototype.hasOwnProperty.call(defaults.rag, 'contextCompactionTargetChars'), 'context compaction target chars option should not exist');
  assert(!Object.prototype.hasOwnProperty.call(defaults.rag, 'contextCompactionMaxDocs'), 'context compaction max docs option should not exist');
  assert(defaults.wiki.semanticSearchEnabled === true, 'semantic vector search should be enabled by default');
  assert(defaults.wiki.databaseMode === 'file', 'wiki sqlite database should default to file mode');
  assert(defaults.wiki.embeddingProvider === 'local_transformers', 'default embedding provider should be local_transformers');
  assert(defaults.wiki.embeddingModel === 'onnx-community/embeddinggemma-300m-ONNX', 'default embedding model should be EmbeddingGemma ONNX');
  assert(defaults.wiki.embeddingDimensions === 512, 'default embedding dimensions should be 512 for EmbeddingGemma');
  assert(defaults.wiki.embeddingDevice === 'auto', 'default embedding device should be auto');
  assert(defaults.wiki.embeddingDtype === 'q8', 'default embedding dtype should be q8');
  assert(defaults.wiki.vectorSyncMode === 'manual', 'vector sync should default to manual drain mode');
  assert(defaults.apiPaths.providerChatCompletionsPath === '/v1/chat/completions', 'provider chat path should default to OpenAI-compatible path');
  assert(defaults.apiPaths.providerModelsPath === '/v1/models', 'provider model path should default to OpenAI-compatible path');
  assert(!Object.prototype.hasOwnProperty.call(defaults.apiPaths, 'upstreamOpenWebUiModelCatalogPath'), 'Open WebUI model catalog path should not exist in default apiPaths');
  assert(!Object.prototype.hasOwnProperty.call(defaults.apiPaths, 'upstreamOpenWebUiChatCompletionsPath'), 'Open WebUI chat path should not exist in default apiPaths');
  assert(!Object.prototype.hasOwnProperty.call(defaults.apiPaths, 'upstreamOpenWebUiV1ChatCompletionsPath'), 'Open WebUI v1 chat path should not exist in default apiPaths');
  assert(!Object.prototype.hasOwnProperty.call(defaults.wiki, 'rerankEnabled'), 'rerank enabled flag should not exist in default config');
  assert(isWikiRerankEnabled({ wiki: { rerankEnabled: false, rerankProvider: 'disabled' } }) === true, 'rerank should remain enabled even for stale disabled settings');
  assert(normalizeWikiRerankConfig({ wiki: { rerankEnabled: false, rerankProvider: 'disabled' } }).provider === 'local_transformers', 'stale disabled rerank provider should normalize to local_transformers');
  const migratedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-migrate-'));
  const persisted = defaultConfig();
  persisted.wiki.databaseMode = 'memory';
  persisted.wiki.embeddingProvider = 'disabled';
  persisted.wiki.semanticSearchEnabled = false;
  persisted.wiki.embeddingModel = '';
  persisted.wiki.embeddingDimensions = 0;
  persisted.wiki.rerankEnabled = false;
  delete persisted.wiki.vectorSyncMode;
  persisted.rag.contextCompactionEnabled = false;
  persisted.rag.contextCompactionUseLlm = false;
  persisted.rag.contextCompactionTargetChars = 1800;
  persisted.rag.contextCompactionMaxDocs = 12;
  fs.writeFileSync(path.join(migratedRoot, 'app-config.json'), JSON.stringify(persisted, null, 2), 'utf8');
  const migrated = loadRuntimeConfig(migratedRoot);
  assert(migrated.wiki.databaseMode === 'file', 'persisted memory sqlite mode should migrate to file mode');
  assert(migrated.wiki.semanticSearchEnabled === true, 'persisted disabled semantic search should migrate to enabled');
  assert(migrated.wiki.embeddingProvider === 'local_transformers', 'persisted disabled embedding provider should migrate to local_transformers');
  assert(migrated.wiki.embeddingModel === 'onnx-community/embeddinggemma-300m-ONNX', 'persisted disabled embedding model should migrate to EmbeddingGemma');
  assert(migrated.wiki.embeddingDimensions === 512, 'persisted disabled embedding dimensions should migrate to 512');
  assert(migrated.wiki.embeddingDevice === 'auto', 'persisted disabled embedding device should migrate to auto');
  assert(migrated.wiki.embeddingDtype === 'q8', 'persisted disabled embedding dtype should migrate to q8');
  assert(migrated.wiki.vectorSyncMode === 'manual', 'missing vector sync mode should load as manual');
  assert(!Object.prototype.hasOwnProperty.call(migrated.wiki, 'rerankEnabled'), 'persisted rerank enabled flag should be removed while loading');
  assert(migrated.rag.contextCompactionEnabled === false, 'context compaction enabled flag should remain user-configurable');
  assert(!Object.prototype.hasOwnProperty.call(migrated.rag, 'contextCompactionUseLlm'), 'persisted compaction useLlm should be removed while loading');
  assert(!Object.prototype.hasOwnProperty.call(migrated.rag, 'contextCompactionTargetChars'), 'persisted compaction target chars should be removed while loading');
  assert(!Object.prototype.hasOwnProperty.call(migrated.rag, 'contextCompactionMaxDocs'), 'persisted compaction max docs should be removed while loading');
  const legacyRuntimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-runtime-model-migrate-'));
  const legacyRuntimeModel = defaultConfig();
  legacyRuntimeModel.wiki.embeddingProvider = 'local_transformers';
  legacyRuntimeModel.wiki.embeddingModel = 'Xenova/bge-m3';
  legacyRuntimeModel.wiki.embeddingDimensions = 1024;
  legacyRuntimeModel.wiki.embeddingDevice = 'cpu';
  fs.writeFileSync(path.join(legacyRuntimeRoot, 'app-config.json'), JSON.stringify(legacyRuntimeModel, null, 2), 'utf8');
  const migratedRuntimeModel = loadRuntimeConfig(legacyRuntimeRoot);
  assert(migratedRuntimeModel.wiki.embeddingModel === 'onnx-community/embeddinggemma-300m-ONNX', 'legacy runtime model id should migrate to EmbeddingGemma');
  assert(migratedRuntimeModel.wiki.embeddingDimensions === 512, 'legacy runtime model dimensions should migrate to EmbeddingGemma dimensions');
  assert(migratedRuntimeModel.wiki.embeddingDevice === 'auto', 'legacy runtime model device should migrate to EmbeddingGemma auto device');
  const legacyProductRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-config-product-model-migrate-'));
  const legacyProductModel = defaultConfig();
  legacyProductModel.wiki.embeddingProvider = 'local_transformers';
  legacyProductModel.wiki.embeddingModel = 'BAAI/bge-m3';
  legacyProductModel.wiki.embeddingDimensions = 1024;
  legacyProductModel.wiki.embeddingDevice = 'cpu';
  fs.writeFileSync(path.join(legacyProductRoot, 'app-config.json'), JSON.stringify(legacyProductModel, null, 2), 'utf8');
  const migratedProductModel = loadRuntimeConfig(legacyProductRoot);
  assert(migratedProductModel.wiki.embeddingModel === 'onnx-community/embeddinggemma-300m-ONNX', 'legacy product model id should migrate to EmbeddingGemma');
  assert(migratedProductModel.wiki.embeddingDimensions === 512, 'legacy product model dimensions should migrate to EmbeddingGemma dimensions');
  assert(migratedProductModel.wiki.embeddingDevice === 'auto', 'legacy product model device should migrate to EmbeddingGemma auto device');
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
  const promptBudget = normalizeRagSettings({ upstreamPromptMaxBytes: 1000 });
  assert(promptBudget.upstreamPromptMaxBytes === 32768, 'rag upstream prompt max bytes should clamp to minimum');
  const docsOverTotalContext = normalizeRagSettings({
    contextMaxCharsTotal: 128000,
    contextDocsMaxChars: 900000
  });
  assert(docsOverTotalContext.contextMaxCharsTotal === 128000, 'rag context total should keep entered value');
  assert(docsOverTotalContext.contextDocsMaxChars === 128000, 'rag docs context should clamp to total context budget');
  expectInvalid((c) => { c.provider.port = 0; }, 'provider.port');
  expectInvalid((c) => { c.rag.upstreamPromptMaxBytes = 0; }, 'rag.upstreamPromptMaxBytes');
  expectInvalid((c) => { c.provider.rateLimitRpm = -1; }, 'provider.rateLimitRpm');
  expectInvalid((c) => { c.apiPaths.providerChatCompletionsPath = 'v1/chat/completions'; }, 'apiPaths.providerChatCompletionsPath');
  expectInvalid((c) => { c.apiPaths.upstreamModelCatalogPath = 'https://example.test/v1/models'; }, 'apiPaths.upstreamModelCatalogPath');
  expectInvalid((c) => { c.apiPaths.providerWikiDocsPath = '/v1/wiki/docs?mode=upsert'; }, 'apiPaths.providerWikiDocsPath');
  expectInvalid((c) => { c.apiPaths.providerWikiDocsPath = c.apiPaths.providerChatCompletionsPath; }, 'apiPaths provider route paths must be unique');
  expectInvalid((c) => { c.logging.level = 'TRACE'; }, 'logging.level');
  expectInvalid((c) => { c.wiki.databaseMode = 'memory'; }, 'wiki.databaseMode');
  expectInvalid((c) => { c.wiki.databaseMode = 'disk'; }, 'wiki.databaseMode');
  expectInvalid((c) => { c.wiki.databaseFlushOnClose = 'yes'; }, 'wiki.databaseFlushOnClose');
  expectInvalid((c) => { c.wiki.rawSourceEditMode = 'inline_edit'; }, 'wiki.rawSourceEditMode');
  expectInvalid((c) => { c.wiki.writeQueryAnswers = 'auto'; }, 'wiki.writeQueryAnswers');
  expectInvalid((c) => { c.wiki.semanticSearchEnabled = 'yes'; }, 'wiki.semanticSearchEnabled');
  expectInvalid((c) => { c.wiki.semanticScoreThreshold = 1.1; }, 'wiki.semanticScoreThreshold');
  expectInvalid((c) => { c.wiki.embeddingProvider = 'local_hash'; }, 'wiki.embeddingProvider');
  const localEmbeddingConfig = baseConfig();
  localEmbeddingConfig.wiki.embeddingProvider = 'local_transformers';
  localEmbeddingConfig.wiki.embeddingModel = 'onnx-community/embeddinggemma-300m-ONNX';
  localEmbeddingConfig.wiki.embeddingDimensions = 512;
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
    c.wiki.rerankProvider = 'external_api';
  }, 'wiki.rerankProvider');
  expectInvalid((c) => {
    c.wiki.rerankScoreWeight = 1.5;
  }, 'wiki.rerankScoreWeight');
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
  expectInvalid((c) => {
    c.rag.contextMaxCharsTotal = 1000;
    c.rag.contextDocsMaxChars = 30000;
  }, 'budgets exceed total');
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
  expectInvalid((c) => { c.rag.agenticAnalysisMode = 'always'; }, 'rag.agenticAnalysisMode');
  expectInvalid((c) => { c.rag.agenticAnalysisWritebackMode = 'inline'; }, 'rag.agenticAnalysisWritebackMode');
  expectInvalid((c) => {
    c.rag.agenticAnalysisMaxSources = 2;
    c.rag.agenticAnalysisParallelReads = 3;
  }, 'rag.agenticAnalysisParallelReads exceeds rag.agenticAnalysisMaxSources');
  const overrideConfig = baseConfig();
  overrideConfig.upstream.modelOverrides = {
    'qwen3-coder': {
      toolCallStrategy: 'native_then_json_fallback',
      supportsNativeToolCalls: true,
      defaultExtraBody: { enable_thinking: false }
    }
  };
  validateRuntimeConfig(overrideConfig);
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
