/* eslint-disable no-console */
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { transformChatBodyForModel } = require('../src/openAiModelTransform');
const { normalizeModelRows, modelCatalogPayload } = require('../src/modelCatalog');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const [llamaCppModel] = normalizeModelRows({ data: [
    { id: 'qwen3.8-flash-next-iq3_s', meta: { n_ctx: 131072, n_ctx_train: 1000000 } }
  ] });
  assert(llamaCppModel.contextWindow === 131072 && llamaCppModel.contextWindowSource === 'provider',
    'llama.cpp loaded context must come from n_ctx, not training capacity');
  const configured = resolveOpenAiModelProfile('custom-model', { contextWindow: 131072 }, { 'custom-model': { contextWindow: 65536 } });
  assert(configured.limit.context === 65536 && configured.contextWindowSource === 'configured', 'manual context must reach shared model profiles');
  const { contextWindowState } = require('../src/contextWindow/requestPreflight');
  const budget = contextWindowState({ model: 'custom-model', modelProfile: configured, body: { messages: [], max_tokens: 8192 } });
  assert(budget.contextWindowTokens === 65536 && budget.outputReserveTokens === 8192 && budget.thresholds.hard <= 57344, 'chat/RAG must reserve output inside the configured window');
  const automatic = resolveOpenAiModelProfile('custom-model', { contextWindow: 131072 }, { 'custom-model': { contextWindow: 0 } });
  assert(automatic.limit.context === 131072, 'automatic context must preserve discovered capacity');
  const otherModel = resolveOpenAiModelProfile('other-model', { contextWindow: 32768 }, { 'custom-model': { contextWindow: 65536 } });
  assert(otherModel.limit.context === 32768, 'manual capacity must not leak to another model');
  const gpt5 = resolveOpenAiModelProfile('gpt-5.1');
  assert(gpt5.toolCallStrategy === 'native', `gpt-5 should use native tools, got ${gpt5.toolCallStrategy}`);
  assert(gpt5.maxOutputTokensParam === 'omit', 'gpt-5 max_tokens should be omitted for compatibility');
  assert(gpt5.limit.context === 128000, `missing context metadata should default to 128K, got ${gpt5.limit.context}`);

  const advertisedCompletionTokens = resolveOpenAiModelProfile('provider/reasoning-model', {
    supportedParameters: ['max_completion_tokens'],
    maxOutputTokens: 16000
  });
  assert(advertisedCompletionTokens.maxOutputTokensParam === 'max_completion_tokens', 'advertised max_completion_tokens should select the matching request parameter');
  const advertisedCompletionBody = transformChatBodyForModel({
    model: 'provider/reasoning-model',
    messages: [{ role: 'user', content: 'token parameter smoke' }],
    max_tokens: 12000
  }, { profile: advertisedCompletionTokens }).body;
  assert(advertisedCompletionBody.max_tokens == null, 'max_tokens should be removed when max_completion_tokens is advertised');
  assert(advertisedCompletionBody.max_completion_tokens === 12000, 'requested output tokens should move to max_completion_tokens');
  const advertisedLegacyTokens = resolveOpenAiModelProfile('provider/legacy-model', {
    supportedParameters: ['max_tokens']
  });
  assert(advertisedLegacyTokens.maxOutputTokensParam === 'max_tokens', 'advertised max_tokens control should keep the legacy parameter');

  const oSeries = resolveOpenAiModelProfile('openai/o3-mini');
  assert(oSeries.maxOutputTokensParam === 'max_completion_tokens', `o-series should use max_completion_tokens, got ${oSeries.maxOutputTokensParam}`);
  const oSeriesBody = transformChatBodyForModel({
    model: 'openai/o3-mini',
    messages: [{ role: 'user', content: 'o-series token smoke' }],
    max_tokens: 4000
  }, { profile: oSeries }).body;
  assert(oSeriesBody.max_completion_tokens === 4000 && oSeriesBody.max_tokens == null, 'o-series request should emit only max_completion_tokens');

  const nativeDisabled = resolveOpenAiModelProfile('gpt-4o', {}, {
    'gpt-4o': { supportsNativeToolCalls: false }
  });
  assert(nativeDisabled.capabilities.toolcall === false, 'native tool override should update capability');
  assert(nativeDisabled.toolCallStrategy === 'json_fallback', `native tool disable override should recompute strategy, got ${nativeDisabled.toolCallStrategy}`);
  const explicitStrategy = resolveOpenAiModelProfile('gpt-4o', {}, {
    'gpt-4o': { supportsNativeToolCalls: false, toolCallStrategy: 'disabled' }
  });
  assert(explicitStrategy.toolCallStrategy === 'disabled', 'explicit tool strategy override should remain authoritative');

  const llama = resolveOpenAiModelProfile('llama-3.1-8b-instruct');
  assert(llama.toolCallStrategy === 'json_fallback', `llama should use json fallback, got ${llama.toolCallStrategy}`);

  const qwen = resolveOpenAiModelProfile('qwen3-coder', {
    supportedParameters: ['tools', 'temperature', 'reasoning'],
    contextWindow: 262144,
    maxOutputTokens: 65536
  });
  assert(qwen.capabilities.toolcall === true, 'qwen supported_parameters tools should enable native tool calls');
  assert(qwen.toolCallStrategy === 'native_then_json_fallback', 'qwen should use native_then_json_fallback');
  assert(qwen.limit.output === 65536, 'advertised output limit must not be clamped to an inferred local cap');

  const qwen36 = resolveOpenAiModelProfile('Qwen/Qwen3.6-35B-A3B', { ownedBy: 'ollama' });
  assert(qwen36.family === 'qwen', `qwen3.6 family should be qwen, got ${qwen36.family}`);
  assert(qwen36.capabilities.qwenAgentic === true, 'qwen3.6 should enable qwenAgentic profile');
  assert(qwen36.capabilities.reasoning === true, 'qwen3.6 should be reasoning-capable');
  assert(qwen36.toolCallStrategy === 'native_then_json_fallback', `qwen3.6 should prefer native_then_json_fallback, got ${qwen36.toolCallStrategy}`);
  assert(qwen36.limit.context === 1000000, `qwen3.6 should default to 1M context, got ${qwen36.limit.context}`);
  assert(qwen36.limit.output === 65536, `qwen3.6 should allow 64K output, got ${qwen36.limit.output}`);
  assert(qwen36.options.defaultExtraBody.think == null, 'Qwen must preserve the server default unless thinking was explicitly configured');

  const qwen35 = resolveOpenAiModelProfile('qwen3.5-plus', {
    supportedParameters: ['tools', 'temperature'],
    contextWindow: 128000,
    maxOutputTokens: 100000
  });
  assert(qwen35.capabilities.qwenAgentic === true, 'qwen3.5 should enable qwenAgentic profile');
  assert(qwen35.limit.context === 128000, 'explicit qwen context metadata must override the family default');
  assert(qwen35.limit.output === 100000, 'qwen3.5 must preserve the advertised output limit');

  const coderAlias = resolveOpenAiModelProfile('coder-model');
  assert(coderAlias.family === 'qwen', 'coder-model should be treated as qwen');
  assert(coderAlias.capabilities.qwenAgentic === true, 'coder-model should enable qwenAgentic profile');
  assert(coderAlias.limit.output === 65536, 'coder-model should use 64K output');

  const localThinking = resolveOpenAiModelProfile('qwen3:8b', { ownedBy: 'ollama' });
  assert(localThinking.capabilities.reasoning === true, 'local qwen3 should be recognized as reasoning-capable');
  assert(localThinking.options.defaultExtraBody.think == null, 'local Qwen should preserve server thinking defaults');
  assert(localThinking.toolCallStrategy === 'json_fallback', `local qwen3 should avoid native tool-call proxying, got ${localThinking.toolCallStrategy}`);
  const localThinkingBody = transformChatBodyForModel({
    model: 'qwen3:8b',
    messages: [{ role: 'user', content: 'think smoke' }],
    stream: false
  }, { profile: localThinking, includeDefaultExtraBody: true }).body;
  assert(localThinkingBody.think == null, 'unconfigured thinking must remain omitted');

  const thinkingOverride = resolveOpenAiModelProfile('qwen3:8b', { ownedBy: 'ollama' }, {
    'qwen3:8b': { defaultExtraBody: { think: false } }
  });
  assert(thinkingOverride.options.defaultExtraBody.think === false, 'model override should be able to disable think');

  const remoteReasoning = resolveOpenAiModelProfile('deepseek/deepseek-r1', { ownedBy: 'openrouter' });
  assert(remoteReasoning.capabilities.reasoning === true, 'remote deepseek-r1 should still be reasoning-capable');
  assert(remoteReasoning.options.defaultExtraBody.think == null, 'remote reasoning providers should not get the local think param');

  const rows = normalizeModelRows({
    data: [
      {
        id: 'openrouter-model',
        name: 'OpenRouter Model',
        supported_parameters: ['tools', 'temperature', 'response_format'],
        context_length: 100000,
        top_provider: { max_completion_tokens: 12000 },
        architecture: {
          input_modalities: ['text'],
          output_modalities: ['text']
        }
      }
    ]
  });
  assert(rows.length === 1, 'model row should normalize');
  assert(rows[0].contextWindow === 100000, 'catalog should preserve explicit context window');
  assert(rows[0].supportsNativeToolCalls === true, 'catalog profile should expose native tool support');
  assert(rows[0].supportsJsonMode === true, 'catalog profile should expose json mode support');
  const payload = modelCatalogPayload(rows, '');
  assert(payload.data[0].personal_archive_profile.toolCallStrategy, 'payload should expose Personal Archive profile');
  assert(payload.data[0].localrag_profile.toolCallStrategy, 'payload should keep legacy localrag profile alias');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
