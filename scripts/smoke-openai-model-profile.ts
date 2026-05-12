/* eslint-disable no-console */
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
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
  assert(payload.data[0].localrag_profile.toolCallStrategy, 'payload should expose localrag profile');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
