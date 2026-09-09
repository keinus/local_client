const { OUTPUT_TOKEN_MAX, resolveOpenAiModelProfile } = require('./openAiModelProfile');
const { QWEN_AGENTIC_OUTPUT_TOKENS, isQwenAgenticProfile } = require('./qwenAgenticSupport');
const { transformMessagesForModel, hasToolCallHistory } = require('./openAiMessageTransform');
const { transformToolSpecsForModel } = require('./openAiToolSchemaTransform');
const { applyQwenGenerationOptions } = require('./qwenModelProfile');
const { mergeGenerationDefaults } = require('./generationOptions');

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
  const requestedNum = Number(requested || 0);
  const modelLimit = Number(profile.limit?.output || OUTPUT_TOKEN_MAX) || OUTPUT_TOKEN_MAX;
  const hardCap = isQwenAgenticProfile(profile) ? QWEN_AGENTIC_OUTPUT_TOKENS : OUTPUT_TOKEN_MAX;
  const cap = Math.min(modelLimit, hardCap);
  if (Number.isFinite(requestedNum) && requestedNum > 0) return Math.min(Math.floor(requestedNum), cap);
  return undefined;
}

function buildDefaultExtraBody(profile: any = {}, sessionId = '') {
  const id = lowerProfileId(profile);
  const configured = profile.options?.defaultExtraBody && typeof profile.options.defaultExtraBody === 'object'
    ? cloneObject(profile.options.defaultExtraBody)
    : {};
  if (id.includes('openrouter') || id.includes('kilo')) {
    configured.usage = { include: true };
  }
  if (id.includes('gemini-3') && !configured.reasoning && !configured.thinkingConfig) {
    configured.reasoning = { effort: 'high' };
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
  if (options.includeDefaultExtraBody === true) input = mergeGenerationDefaults(input, buildDefaultExtraBody(profile, options.sessionId), warnings);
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
    warnings.push('max_tokens_omitted_for_model');
  } else if (profile.maxOutputTokensParam === 'max_completion_tokens') {
    delete input.max_tokens;
    if (maxOutput != null) input.max_completion_tokens = maxOutput;
  } else if (maxOutput != null) {
    input.max_tokens = maxOutput;
  }

  warnings.push(...applyQwenGenerationOptions(input, profile, options));
  return { body: input, profile, warnings };
}

module.exports = {
  buildDefaultExtraBody,
  resolveMaxOutputTokens,
  resolveTemperature,
  resolveTopK,
  resolveTopP,
  transformChatBodyForModel
};
