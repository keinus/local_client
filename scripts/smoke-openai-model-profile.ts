/* eslint-disable no-console */
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { transformChatBodyForModel } = require('../src/openAiModelTransform');
const { normalizeModelRows, modelCatalogPayload } = require('../src/modelCatalog');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const gpt5 = resolveOpenAiModelProfile('gpt-5.1');
  assert(gpt5.toolCallStrategy === 'native', `gpt-5 should use native tools, got ${gpt5.toolCallStrategy}`);
  assert(gpt5.maxOutputTokensParam === 'omit', 'gpt-5 max_tokens should be omitted for compatibility');
  assert(gpt5.limit.context === 128000, `missing context metadata should default to 128K, got ${gpt5.limit.context}`);

  const llama = resolveOpenAiModelProfile('llama-3.1-8b-instruct');
  assert(llama.toolCallStrategy === 'json_fallback', `llama should use json fallback, got ${llama.toolCallStrategy}`);

  const qwen = resolveOpenAiModelProfile('qwen3-coder', {
    supportedParameters: ['tools', 'temperature', 'reasoning'],
    contextWindow: 262144,
    maxOutputTokens: 65536
  });
  assert(qwen.capabilities.toolcall === true, 'qwen supported_parameters tools should enable native tool calls');
  assert(qwen.toolCallStrategy === 'native_then_json_fallback', 'qwen should use native_then_json_fallback');
  assert(qwen.limit.output === 32000, 'output limit should be clamped to local cap');

  const localThinking = resolveOpenAiModelProfile('qwen3:8b', { ownedBy: 'ollama' });
  assert(localThinking.capabilities.reasoning === true, 'local qwen3 should be recognized as reasoning-capable');
  assert(localThinking.options.defaultExtraBody.think === true, 'local qwen3 should enable Open WebUI/Ollama think by default');
  assert(localThinking.toolCallStrategy === 'json_fallback', `local qwen3 should avoid native tool-call proxying, got ${localThinking.toolCallStrategy}`);
  const localThinkingBody = transformChatBodyForModel({
    model: 'qwen3:8b',
    messages: [{ role: 'user', content: 'think smoke' }],
    stream: false
  }, { profile: localThinking, includeDefaultExtraBody: true }).body;
  assert(localThinkingBody.think === true, 'default extra body should add think=true when requested');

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
