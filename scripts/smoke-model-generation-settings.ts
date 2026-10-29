const assert = require('node:assert/strict');
const { defaultConfig, validateRuntimeConfig } = require('../src/config');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { transformChatBodyForModel } = require('../src/openAiModelTransform');
const { forwardChatBody } = require('../src/ragContextBudget');
const { buildToolRequest } = require('../src/agentic/openAiToolClient');
const { buildChatBody } = require('../src/llmClient');
const { contextWindowState } = require('../src/contextWindow/requestPreflight');
const { validateModelGenerationSettings, generationValues } = require('../src/modelGenerationSettings');
const { mergeHotReloadableConfig } = require('../src/runtimeState');

function run() {
  const model = 'test-reasoning-model';
  const messages = [{ role: 'user', content: 'Answer briefly.' }];
  const profileFor = (adapter, generation = {}, extras = {}, meta = {}) => resolveOpenAiModelProfile(model, {
    ...(adapter === 'auto' ? {} : { ownedBy: adapter, reasoningEfforts: ['none', 'low', 'medium', 'high'], thinkingMandatory: false,
      supportedParameters: adapter === 'llama-cpp' ? ['reasoning_effort', 'reasoning_budget_tokens', 'max_tokens']
        : adapter === 'vllm' ? ['reasoning_effort', 'thinking_token_budget', 'max_completion_tokens'] : ['reasoning_effort', 'max_tokens'] }), ...meta
  }, {
    [model]: { generation, defaultExtraBody: extras }
  });
  const wire = (profile, body = {}, options = {}) => transformChatBodyForModel({ model, messages, ...body }, { profile, ...options });
  for (const adapter of ['llama-cpp', 'vllm', 'openai-chat', 'ollama-openai']) {
    const profile = profileFor(adapter, { reasoningEffort: null, reasoningBudgetTokens: null, maxCompletionTokens: null });
    const actual = wire(profile, {}, { includeDefaultExtraBody: true }).body;
    assert.deepEqual(generationValues(actual), { temperature: undefined, reasoningEffort: undefined, reasoningBudgetTokens: undefined, maxCompletionTokens: undefined });
    assert.equal(actual.think, undefined);
    assert.equal(actual.reasoning_effort, undefined);
  }
  for (const [adapter, param] of [['llama-cpp', 'reasoning_budget_tokens'], ['vllm', 'thinking_token_budget']]) {
    for (const budget of [-1, 0, 4096]) {
      const profile = profileFor(adapter, { reasoningBudgetTokens: budget, maxCompletionTokens: 90000 });
      const output = wire(profile);
      assert.equal(output.body[param], budget);
      assert.equal(output.body[adapter === 'vllm' ? 'max_completion_tokens' : 'max_tokens'], 90000, 'no inferred 32K clamp');
      assert.equal(output.generation.sources.reasoningBudgetTokens, 'model');
      assert.deepEqual(wire(profile, output.body).body, output.body, 'repeated transformation preserves wire body');
      assert.equal(forwardChatBody(output.body)[param], budget, 'RAG must preserve reasoning options');
      const toolBody = buildToolRequest({ profile, model, messages, tools: [], strategy: 'native' }).body;
      assert.equal(toolBody[param], budget, 'non-Qwen Agentic must apply saved defaults');
      assert.equal(toolBody[adapter === 'vllm' ? 'max_completion_tokens' : 'max_tokens'], 90000);
    }
  }
  const combined = profileFor('llama-cpp', { reasoningEffort: 'medium', reasoningBudgetTokens: 4096, maxCompletionTokens: 16384 });
  assert.equal(wire(combined).body.reasoning_effort, 'medium');
  assert.equal(wire(combined, { reasoning_effort: 'low' }).body.reasoning_budget_tokens, 4096, 'effort override preserves independent budget');
  assert.equal(wire(combined, { reasoning_budget_tokens: 2048 }).body.reasoning_effort, 'medium');
  const disabled = wire(combined, { reasoning_effort: 'none', max_completion_tokens: 8192 }).body;
  assert.equal(disabled.reasoning_budget_tokens, undefined, 'explicit disable suppresses inherited positive budget');
  assert.equal(disabled.max_tokens, 8192);
  const zero = wire(combined, { thinking_budget_tokens: 0 }).body;
  assert.equal(zero.reasoning_effort, undefined);
  assert.equal(zero.reasoning_budget_tokens, 0);
  const reset = profileFor('llama-cpp', { reasoningEffort: null, reasoningBudgetTokens: null }, { reasoningEffort: 'high', thinking_budget_tokens: 2048, think: true });
  const resetBody = wire(reset).body;
  assert.equal(resetBody.reasoning_effort, undefined);
  assert.equal(resetBody.think, undefined);
  assert.equal(resetBody.reasoning_budget_tokens, undefined);
  const userOnReset = wire(reset, { reasoning_effort: 'low' }).body;
  assert.equal(userOnReset.reasoning_effort, 'low', 'reset does not erase explicit caller values');
  assert.throws(() => wire(combined, { max_tokens: 12, max_completion_tokens: 13 }), /conflicting_generation_options/);
  assert.throws(() => wire(combined, { reasoning_budget_tokens: 0, reasoning_effort: 'medium' }), /conflicting_thinking_options/);
  assert.throws(() => wire(profileFor('openai-chat', { reasoningBudgetTokens: 32 })), /unsupported_generation_option/);
  assert.throws(() => wire(profileFor('auto', { reasoningBudgetTokens: 32 })), /unsupported_generation_option/);
  assert.throws(() => wire(profileFor('auto'), { thinking_token_budget: 32 }), /unsupported_generation_option/);
  assert.throws(() => wire(profileFor('vllm', { maxCompletionTokens: 10001 }, {}, { maxOutputTokens: 10000 })), /exceeds_model_limit/);
  assert.throws(() => wire(resolveOpenAiModelProfile('gpt-5.1'), { max_tokens: 12000 }), /unsupported_generation_option/);
  const openai = resolveOpenAiModelProfile('gpt-5.1', { baseUrl: 'https://api.openai.com/v1' }, { 'gpt-5.1': { generation: { maxCompletionTokens: 12000 } } });
  assert.equal(wire(openai).body.max_completion_tokens, 12000);
  const otherModel = resolveOpenAiModelProfile('model-b', { id: 'model-a', ownedBy: 'vllm', maxOutputTokens: 512, thinkingMandatory: true, supportedParameters: ['thinking_token_budget'] }, {
    'model-b': { generation: { maxCompletionTokens: 8192 } }
  });
  assert.equal(wire(otherModel).body.max_tokens, 8192, 'other models must not inherit the default model output limit');
  assert.equal(otherModel.generationCapabilities.budgetParam, null, 'other models must not inherit budget support');
  const { fallbackModelCatalog, modelCatalogPayload } = require('../src/modelCatalog');
  const fallback = fallbackModelCatalog(model)[0];
  const estimated = resolveOpenAiModelProfile(model, fallback, { [model]: { generation: { maxCompletionTokens: 90000 } } });
  assert.equal(wire(estimated).body.max_tokens, 90000, 'catalog estimates must never become hard model limits');
  assert.equal(modelCatalogPayload([fallback], model).data[0].max_output_tokens, undefined, 'public catalog must not advertise estimates as provider limits');
  for (const value of [-2, 1.5, '1', NaN, Infinity, true, 2147483648]) {
    assert.throws(() => validateModelGenerationSettings({ generation: { reasoningBudgetTokens: value } }));
  }
  for (const value of [0, -1, '10']) assert.throws(() => validateModelGenerationSettings({ generation: { maxCompletionTokens: value } }));
  assert.throws(() => validateModelGenerationSettings({ generation: { secret: 'no' } }));
  const qwen = resolveOpenAiModelProfile('Qwen/Qwen3.8-27B', { supportedParameters: ['reasoning_effort', 'thinking_token_budget'] }, {
    'Qwen/Qwen3.8-27B': { generation: { reasoningEffort: 'medium', reasoningBudgetTokens: 2048 } }
  });
  assert.equal(wire(qwen).body.thinking_token_budget, 2048);
  assert.throws(() => wire(qwen, { reasoning_effort: 'high' }), /unsupported_reasoning_effort/);
  const ollama = resolveOpenAiModelProfile('Qwen/Qwen3.8-27B', { provider: 'ollama', reasoningEfforts: ['none', 'low', 'medium', 'xhigh'] }, {
    'Qwen/Qwen3.8-27B': { generation: { reasoningEffort: 'none' } }
  });
  assert.equal(wire(ollama).body.reasoning_effort, 'none');
  assert.equal(wire(ollama).body.think, undefined, 'managed Ollama settings use the OpenAI endpoint contract');
  const manualVllm = resolveOpenAiModelProfile('Qwen/Qwen3.5-27B', {}, {
    'Qwen/Qwen3.5-27B': { generationAdapter: 'vllm', generation: { reasoningEffort: 'none' } }
  });
  assert.throws(() => wire(manualVllm), /unsupported_reasoning_effort/, 'engine selection cannot manufacture model effort support');
  for (const owner of ['vllm', 'llama.cpp', 'ollama', 'openai', 'unknown']) {
    const unknown = resolveOpenAiModelProfile('unknown-model', { ownedBy: owner }, { 'unknown-model': { generationAdapter: 'vllm' } });
    assert.deepEqual(unknown.generationCapabilities.efforts, []);
    assert.equal(unknown.generationCapabilities.budgetParam, null);
  }
  const documented = resolveOpenAiModelProfile('Qwen/Qwen3.8-27B');
  assert.deepEqual(documented.generationCapabilities.efforts, ['low', 'medium', 'xhigh']);
  assert.equal(documented.generationCapabilities.budgetParam, null, 'model name alone never authorizes numeric budgets');
  assert.deepEqual(resolveOpenAiModelProfile('Qwen/Qwen3.5-27B', { ownedBy: 'vllm' }).generationCapabilities.efforts, [], 'Boolean thinking is not effort control');
  const targets = [
    ['Qwen/Qwen3.5-27B', []], ['Qwen/Qwen3.6-27B', []],
    ['Qwen/Qwen3.8-27B', ['low', 'medium', 'xhigh']],
    ['Qwen/Qwen3.8-2.4T-A95B', ['low', 'medium', 'xhigh']],
    ['Qwen/Qwen3.8-Flash-Next-FP8', ['low', 'medium', 'xhigh']],
    ['google/gemma-4-31B-it', []],
    ['zai-org/GLM-5.3', ['low', 'high', 'max']], ['moonshotai/Kimi-K3', ['low', 'high', 'max']]
  ];
  for (const [id, levels] of targets as any[]) {
    const profile = resolveOpenAiModelProfile(id);
    assert.deepEqual(profile.generationCapabilities.efforts, levels, id + ': documented efforts');
    assert.equal(profile.generationCapabilities.budgetParam, null, id + ': no invented numeric budget');
    const { temperature: _temperature, ...reasoningDefaults } = generationValues(wire(profile).body);
    assert.deepEqual(reasoningDefaults, { reasoningEffort: undefined, reasoningBudgetTokens: undefined, maxCompletionTokens: undefined });
    for (const effort of levels) {
      const savedProfile = resolveOpenAiModelProfile(id, {}, { [id]: { generation: { reasoningEffort: effort, maxCompletionTokens: 8192 } } });
      assert.equal(wire(savedProfile).body.reasoning_effort, effort);
      assert.equal(buildToolRequest({ profile: savedProfile, model: id, messages, tools: [] }).body.reasoning_effort, effort);
    }
  }
  assert.equal(resolveOpenAiModelProfile('Qwen/Qwen3.6-27B').qwen.reasoning.mode, 'toggle');
  assert.equal(resolveOpenAiModelProfile('Qwen/Qwen3.8-2.4T-A95B').generationCapabilities.thinkingMandatory, true);
  assert.equal(resolveOpenAiModelProfile('google/gemma-4-31B-it').generationCapabilities.reasoningMode, 'toggle');
  assert.deepEqual(resolveOpenAiModelProfile('GLM-5.30').generationCapabilities.efforts, [], 'do not infer future versions');
  assert.deepEqual(resolveOpenAiModelProfile('kimi-k3.1').generationCapabilities.efforts, [], 'do not infer future versions');
  for (const id of ['glm-5.3', 'kimi-k3']) {
    const profile = resolveOpenAiModelProfile(id);
    assert.equal(profile.generationCapabilities.thinkingMandatory, true);
    for (const body of [{ reasoning_effort: 'none' }, { think: false }, { thinking: { type: 'disabled' } }, { chat_template_kwargs: { enable_thinking: false } }]) {
      assert.throws(() => wire(profile, body), /thinking_disable/, id + ': must not disable reasoning');
    }
    assert.throws(() => wire(profile, { reasoning_effort: 'medium' }), /unsupported_reasoning_effort/);
    assert.throws(() => wire(profile, { thinking_budget: 4096 }), /unsupported_generation_option:reasoning_budget/, 'do not silently send ignored budget fields');
    const fallback = buildToolRequest({ profile, model: id, messages, tools: [], strategy: 'json_fallback', forceDisableThinking: true });
    assert.equal(fallback.body.think, undefined, 'internal fallback must respect mandatory reasoning');
  }
  const kimiOfficial = resolveOpenAiModelProfile('kimi-k3', { baseUrl: 'https://api.moonshot.ai/v1' }, {
    'kimi-k3': { generation: { reasoningEffort: 'high', maxCompletionTokens: 8192 } }
  });
  const kimiWire = wire(kimiOfficial, { temperature: 0.2, top_p: 0.5, n: 1, presence_penalty: 0.5, frequency_penalty: 0.5, thinking: { type: 'enabled' } }).body;
  assert.equal(kimiWire.max_completion_tokens, 8192);
  for (const key of ['max_tokens', 'temperature', 'top_p', 'n', 'presence_penalty', 'frequency_penalty', 'thinking']) assert.equal(kimiWire[key], undefined, 'K3 API omits ' + key);
  const cloudMeta = { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' };
  const cloudMax = resolveOpenAiModelProfile('qwen3.8-max', cloudMeta, { 'qwen3.8-max': { generation: { reasoningEffort: 'medium', maxCompletionTokens: 8192 } } });
  assert.equal(wire(cloudMax).body.max_completion_tokens, 8192, 'Qwen Cloud combined budget must include reasoning');
  assert.equal(wire(cloudMax).body.max_tokens, undefined);
  assert.throws(() => wire(cloudMax, { reasoning_effort: 'high' }), /unsupported_reasoning_effort/, 'do not offer API aliases as native effort levels');
  assert.deepEqual(resolveOpenAiModelProfile('kimi/kimi-k3', cloudMeta).generationCapabilities.efforts, ['max'], 'Qwen Cloud reseller contract is distinct');
  assert.throws(() => wire(resolveOpenAiModelProfile('qwen3.5-27b', cloudMeta), { max_tokens: 8192 }), /unsupported_generation_option/, 'do not label answer-only cloud cap as a combined cap');
  const mandatory = profileFor('vllm', {}, {}, { thinkingMandatory: true });
  assert.throws(() => wire(mandatory, { reasoning_effort: 'none' }), /thinking_disable/);
  assert.throws(() => wire(mandatory, { thinking_token_budget: 0 }), /thinking_disable/);
  const runtime = { model, baseUrl: 'http://localhost:1', modelOverrides: { [model]: {
    generation: { reasoningEffort: 'medium', reasoningBudgetTokens: 2048, maxCompletionTokens: 16000 }
  } } };
  const internal = buildChatBody({ runtime, messages, includeDefaultExtraBody: false, extraBody: { max_tokens: 512 } });
  assert.equal(internal.max_tokens, 512);
  assert.equal(internal.reasoning_budget_tokens, undefined);
  assert.equal(internal.reasoning_effort, undefined);
  const awq = 'qwen3.5-397b-awq';
  for (const temperature of [0, 0.123, 0.7, 2]) {
    const profile = resolveOpenAiModelProfile(awq, {}, { [awq]: { generation: { temperature } } });
    const transformed = wire(profile);
    assert.equal(transformed.body.temperature, temperature, 'saved AWQ temperature reaches chat');
    assert.equal(transformed.generation.sources.temperature, 'model');
    assert.equal(buildToolRequest({ profile, model: awq, messages, tools: [] }).body.temperature, temperature, 'Agentic applies saved temperature');
    assert.equal(forwardChatBody(transformed.body).temperature, temperature, 'RAG preserves temperature');
    assert.deepEqual(wire(profile, transformed.body).body, transformed.body, 'repeated transforms preserve temperature');
    assert.equal(wire(profile, { temperature: 0.25 }).body.temperature, 0.25, 'explicit request wins');
    assert.equal(wire(profile, {}, { generationTaskPolicy: 'internal-structured-output' }).body.temperature, undefined, 'internal tasks do not inherit temperature');
    const internalTemperature = buildChatBody({ runtime: { model: awq, modelOverrides: { [awq]: { generation: { temperature } } } }, messages, temperature: 0.1, includeDefaultExtraBody: false });
    assert.equal(internalTemperature.temperature, 0.1, 'internal task temperature wins');
  }
  for (const value of [-0.1, 2.1, '0.7', NaN, Infinity, true]) {
    assert.throws(() => validateModelGenerationSettings({ generation: { temperature: value } }), /temperature/);
    assert.throws(() => generationValues({ temperature: value }), /temperature/);
  }
  const legacyTemperature = resolveOpenAiModelProfile(awq, {}, { [awq]: { defaultExtraBody: { temperature: 0.8 } } });
  assert.equal(wire(legacyTemperature).body.temperature, 0.8, 'legacy temperature remains readable');
  for (const id of [awq, 'gemini-test']) {
    const resetTemperature = resolveOpenAiModelProfile(id, {}, { [id]: { defaultExtraBody: { temperature: 0.8, top_p: 0.9 }, generation: { temperature: null } } });
    assert.equal(wire(resetTemperature, {}, { includeDefaultExtraBody: true }).body.temperature, undefined, 'reset masks legacy and inferred temperatures');
    assert.equal(wire(resetTemperature, {}, { includeDefaultExtraBody: true }).body.top_p, 0.9, 'reset preserves other sampling options');
    assert.equal(wire(resetTemperature, { temperature: 0 }).body.temperature, 0, 'explicit zero wins over reset');
  }
  const unsupportedTemperature = resolveOpenAiModelProfile(awq, { supportsTemperature: false }, { [awq]: { generation: { temperature: 0 } } });
  assert.equal(unsupportedTemperature.generationCapabilities.temperature, false);
  assert.throws(() => wire(unsupportedTemperature), /unsupported_generation_option:temperature/);
  const fixedTemperature = resolveOpenAiModelProfile('kimi-k3', { baseUrl: 'https://api.moonshot.ai/v1' }, { 'kimi-k3': { generation: { temperature: 0.7 } } });
  assert.equal(fixedTemperature.generationCapabilities.temperature, false);
  assert.throws(() => wire(fixedTemperature), /unsupported_generation_option:temperature/);
  assert.equal(resolveOpenAiModelProfile(awq, { supported_parameters: ['temperature'] }).generationCapabilities.temperature, true);
  assert.equal(resolveOpenAiModelProfile(awq, { supported_parameters: ['tools'] }).generationCapabilities.temperature, false);
  const otherTemperature = resolveOpenAiModelProfile('other-model', {}, { [awq]: { generation: { temperature: 0.7 } } });
  assert.equal(wire(otherTemperature).body.temperature, undefined, 'temperature is isolated per model');
  const temperatureConfig = defaultConfig();
  temperatureConfig.upstream.modelOverrides = { [awq]: { generation: { temperature: 0 } } };
  validateRuntimeConfig(temperatureConfig);
  assert.equal(mergeHotReloadableConfig(defaultConfig(), temperatureConfig).upstream.modelOverrides[awq].generation.temperature, 0);
  temperatureConfig.upstream.modelOverrides[awq].generation.temperature = 3;
  assert.throws(() => validateRuntimeConfig(temperatureConfig), /temperature/);
  const state = contextWindowState({ body: wire(combined).body, modelProfile: combined });
  assert.equal(state.outputReserveTokens, 16384, 'reasoning is not reserved twice');
  const cfg = defaultConfig();
  cfg.upstream.modelOverrides = runtime.modelOverrides;
  validateRuntimeConfig(cfg);
  const applied = mergeHotReloadableConfig(defaultConfig(), cfg);
  assert.equal(applied.upstream.modelOverrides[model].generation.reasoningBudgetTokens, 2048);
  cfg.upstream.modelOverrides[model].generation.maxCompletionTokens = 0;
  assert.throws(() => validateRuntimeConfig(cfg));
  console.log('SMOKE PASS: model/API support, unknown engines, request precedence, RAG, Agentic and internal policies');
}

try { run(); } catch (error) { console.error('SMOKE FAIL:', error); process.exitCode = 1; }
