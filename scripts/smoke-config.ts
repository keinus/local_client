/* eslint-disable no-console */
const { validateRuntimeConfig } = require('../src/config');
const { MAX_CONTEXT_BUDGET_CHARS, defaultRagSettings, normalizeRagSettings } = require('../src/ragOptions');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function baseConfig() {
  return {
    provider: { port: 17373, requestBodyMaxBytes: 1024, upstreamTimeoutMs: 1000, rateLimitRpm: 0 },
    rag: defaultRagSettings(),
    upstream: { profileId: 'default', modelOverrides: {} },
    wiki: {
      databaseFile: 'llm_wiki.sqlite',
      databaseMode: 'memory',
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
      embeddingProvider: 'disabled',
      embeddingModel: '',
      embeddingDimensions: 0,
      embeddingBaseUrl: '',
      embeddingTokenEnv: 'UPSTREAM_BEARER_TOKEN',
      embeddingTimeoutMs: 60000,
      queryRawFallback: true,
      rawSourceEditMode: 'replace_row',
      writeQueryAnswers: 'manual',
      defaultQueryOutputFormat: 'markdown',
      vectorSyncMode: 'after_commit',
      rerankEnabled: false,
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
  expectInvalid((c) => { c.provider.port = 0; }, 'provider.port');
  expectInvalid((c) => { c.provider.rateLimitRpm = -1; }, 'provider.rateLimitRpm');
  expectInvalid((c) => { c.logging.level = 'TRACE'; }, 'logging.level');
  expectInvalid((c) => { c.wiki.databaseMode = 'disk'; }, 'wiki.databaseMode');
  expectInvalid((c) => { c.wiki.databaseFlushOnClose = 'yes'; }, 'wiki.databaseFlushOnClose');
  expectInvalid((c) => { c.wiki.rawSourceEditMode = 'inline_edit'; }, 'wiki.rawSourceEditMode');
  expectInvalid((c) => { c.wiki.writeQueryAnswers = 'auto'; }, 'wiki.writeQueryAnswers');
  expectInvalid((c) => { c.wiki.semanticSearchEnabled = 'yes'; }, 'wiki.semanticSearchEnabled');
  expectInvalid((c) => { c.wiki.semanticScoreThreshold = 1.1; }, 'wiki.semanticScoreThreshold');
  expectInvalid((c) => { c.wiki.embeddingProvider = 'local_hash'; }, 'wiki.embeddingProvider');
  expectInvalid((c) => { c.wiki.rerankEnabled = 'yes'; }, 'wiki.rerankEnabled');
  expectInvalid((c) => {
    c.wiki.rerankEnabled = true;
    c.wiki.rerankProvider = 'external_api';
  }, 'wiki.rerankProvider');
  expectInvalid((c) => {
    c.wiki.rerankEnabled = true;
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
