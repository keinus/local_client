const { resolveOpenAiModelProfile } = require('./openAiModelProfile');
const { transformMessagesForModel, hasToolCallHistory } = require('./openAiMessageTransform');
const { transformToolSpecsForModel } = require('./openAiToolSchemaTransform');
const { applyQwenGenerationOptions } = require('./qwenModelProfile');
const { validateGenerationExtras } = require('./generationOptions');
const { applyModelGenerationSettings, validateTokenValue, BUDGET_KEYS } = require('./modelGenerationSettings');

function cloneObject(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

function lowerProfileId(profile: any = {}) {
  return String(`${profile.id || ''} ${profile.family || ''}`).toLowerCase();
}

function isLing(text) {
  const excludes = ['kling', 'bling', 'spelling', 'multilingual'];
  return text.includes('ling') && !excludes.some((item) => text.includes(item));
}

function resolveTemperature(profile: any = {}, requested = undefined) {
  if (requested != null) return profile.capabilities?.temperature === false ? undefined : Number(requested);
  if (profile.generation?.temperature === null) return undefined;
  const id = lowerProfileId(profile);
  if (profile.qwen || id.includes('qwen')) return undefined;
  if (id.includes('claude')) return undefined;
  if (id.includes('gemini')) return 1.0;
  if (id.includes('glm-4.6') || id.includes('glm-4.7')) return 1.0;
  if (id.includes('minimax-m2')) return 1.0;
  if (id.includes('kimi-k2')) {
    if (['thinking', 'k2.', 'k2p', 'k2-5'].some((item) => id.includes(item))) return 1.0;
    return 0.6;
  }
  if (isLing(id)) return 0.3;
  return undefined;
}

function resolveTopP(profile: any = {}, requested = undefined) {
  if (requested != null) return Number(requested);
  const id = lowerProfileId(profile);
  if (profile.qwen || id.includes('qwen')) return undefined;
  if (['minimax-m2', 'gemini', 'kimi-k2.5', 'kimi-k2p5', 'kimi-k2-5'].some((item) => id.includes(item))) return 0.95;
  if (isLing(id)) return 0.95;
  return undefined;
}

function resolveTopK(profile: any = {}) {
  const id = lowerProfileId(profile);
  if (id.includes('minimax-m2')) {
    if (['m2.', 'm25', 'm21'].some((item) => id.includes(item))) return 40;
    return 20;
  }
  if (id.includes('gemini')) return 64;
  if (isLing(id)) return 20;
  return undefined;
}

function resolveMaxOutputTokens(profile: any = {}, requested = undefined) {
  validateTokenValue(requested, 'max_completion_tokens');
  if (profile.outputLimitSource === 'provider' && requested > profile.limit?.output) {
    const error: any = new Error('generation_output_exceeds_model_limit');
    error.status = 400;
    throw error;
  }
  return requested == null ? undefined : requested;
}

function buildDefaultExtraBody(profile: any = {}, sessionId = '') {
  const id = lowerProfileId(profile);
  const configured = profile.options?.defaultExtraBody && typeof profile.options.defaultExtraBody === 'object'
    ? cloneObject(profile.options.defaultExtraBody)
    : {};
  if (id.includes('openrouter') || id.includes('kilo')) {
    configured.usage = { include: true };
  }
  if (sessionId && (id.includes('openai') || id.includes('gpt'))) {
    configured.promptCacheKey = sessionId;
  }
  return configured;
}

function noopToolSpec() {
  return {
    type: 'function',
    function: {
      name: '_noop',
      description: 'Do not call this tool. It exists only for API compatibility and must never be invoked.',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: 'Unused' }
        },
        additionalProperties: false
      }
    }
  };
}

function transformChatBodyForModel(body, options: any = {}) {
  let input = cloneObject(body);
  const profile = options.profile || resolveOpenAiModelProfile(input.model, options.modelMeta, options.modelOverrides);
  const warnings = [];
  const defaultBody = buildDefaultExtraBody(profile, options.sessionId);
  const controlKeys = ['temperature', 'reasoningEffort', 'reasoning_effort', 'think', 'enable_thinking', 'thinking', 'reasoning', 'chat_template_kwargs', ...BUDGET_KEYS];
  const defaults = options.includeDefaultExtraBody === true ? defaultBody
    : Object.fromEntries(Object.entries(defaultBody).filter(([key]) => controlKeys.includes(key)));
  validateGenerationExtras(defaults);
  const generation = applyModelGenerationSettings(input, defaults, profile, options);
  input = generation.body;
  input.model = String(input.model || profile.id || '');
  input.messages = transformMessagesForModel(input.messages || [], profile);

  if (Array.isArray(input.tools) && input.tools.length) {
    input.tools = transformToolSpecsForModel(input.tools, profile);
  }

  if ((!Array.isArray(input.tools) || input.tools.length === 0) && hasToolCallHistory(input.messages)) {
    input.tools = [noopToolSpec()];
    if (!input.tool_choice) input.tool_choice = 'none';
    warnings.push('noop_tool_added_for_tool_history');
  }

  const temperature = resolveTemperature(profile, input.temperature);
  if (temperature == null) {
    delete input.temperature;
    if (body.temperature != null) warnings.push('temperature_removed_for_model');
  } else {
    input.temperature = temperature;
  }

  const topP = resolveTopP(profile, input.top_p);
  if (topP == null) {
    delete input.top_p;
  } else {
    input.top_p = topP;
  }

  if (options.includeTopK === true) {
    const topK = resolveTopK(profile);
    if (topK != null) input.top_k = topK;
  }

  const maxOutput = resolveMaxOutputTokens(profile, input.max_tokens ?? input.max_completion_tokens);
  delete input.max_completion_tokens;
  if (profile.maxOutputTokensParam === 'omit') {
    delete input.max_tokens;
    if (maxOutput != null) throw new Error('unsupported_generation_option:max_completion_tokens');
  } else if (profile.maxOutputTokensParam === 'max_completion_tokens') {
    delete input.max_tokens;
    if (maxOutput != null) input.max_completion_tokens = maxOutput;
  } else if (maxOutput != null) {
    input.max_tokens = maxOutput;
  }

  warnings.push(...applyQwenGenerationOptions(input, profile, options));
  // Ollama's OpenAI endpoint accepts reasoning_effort; its native think flag
  // remains available to legacy/internal callers through the Qwen adapter.
  if (generation.capabilities.adapter === 'ollama-openai' && generation.settings.reasoningEffort != null) {
    delete input.think;
    input.reasoning_effort = generation.settings.reasoningEffort;
  }
  // The official K3 API fixes sampling and accepts no K2 thinking object.
  if (generation.capabilities.fixedSampling) {
    for (const key of ['temperature', 'top_p', 'n', 'presence_penalty', 'frequency_penalty', 'thinking']) delete input[key];
  }
  return { body: input, profile, warnings, generation: { settings: generation.settings, sources: generation.sources, taskPolicy: generation.taskPolicy } };
}

module.exports = {
  buildDefaultExtraBody,
  resolveMaxOutputTokens,
  resolveTemperature,
  resolveTopK,
  resolveTopP,
  transformChatBodyForModel
};
