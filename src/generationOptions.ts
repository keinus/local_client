const GENERATION_KEYS = new Set([
  'temperature', 'top_p', 'top_k', 'min_p', 'presence_penalty', 'frequency_penalty',
  'repetition_penalty', 'stop', 'reasoning_effort', 'think', 'enable_thinking',
  'preserve_thinking', 'thinking_budget', 'chat_template_kwargs', 'thinking', 'reasoning'
]);
const THINKING_KEYS = ['think', 'enable_thinking', 'reasoning_effort', 'thinking_budget', 'reasoning', 'thinking'];
const RESERVED_KEYS = new Set(['model', 'messages', 'tools', 'tool_choice', 'stream', 'url', 'baseUrl', 'base_url', 'headers', 'apiKey', 'api_key', 'authorization', 'max_tokens', 'max_completion_tokens']);

function pickAgenticGenerationOptions(input: any = {}) {
  const out: any = {};
  for (const key of GENERATION_KEYS) if (input[key] !== undefined) out[key] = input[key];
  const ranges = { temperature: [0, 2], top_p: [0, 1], top_k: [1, Number.MAX_SAFE_INTEGER], min_p: [0, 1], presence_penalty: [-2, 2], frequency_penalty: [-2, 2], repetition_penalty: [0.000001, 100], thinking_budget: [0, Number.MAX_SAFE_INTEGER] };
  for (const [key, bounds] of Object.entries(ranges)) {
    if (out[key] == null) continue;
    if (typeof out[key] !== 'number' || !Number.isFinite(out[key]) || out[key] < bounds[0] || out[key] > bounds[1] || (['top_k', 'thinking_budget'].includes(key) && !Number.isInteger(out[key]))) throw new Error(`invalid_generation_option:${key}`);
  }
  for (const key of ['think', 'enable_thinking', 'preserve_thinking']) if (out[key] != null && typeof out[key] !== 'boolean') throw new Error(`invalid_generation_option:${key}`);
  if (out.reasoning_effort != null && !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(out.reasoning_effort)) throw new Error('invalid_generation_option:reasoning_effort');
  if (out.stop != null && !(typeof out.stop === 'string' || (Array.isArray(out.stop) && out.stop.length <= 32 && out.stop.every((v) => typeof v === 'string')))) throw new Error('invalid_generation_option:stop');
  for (const key of ['chat_template_kwargs', 'thinking', 'reasoning']) {
    if (out[key] == null) continue;
    if (typeof out[key] !== 'object' || Array.isArray(out[key])) throw new Error(`invalid_generation_option:${key}`);
  }
  if (out.thinking) {
    for (const [key, value] of Object.entries(out.thinking)) {
      const valid = key === 'type' ? ['enabled', 'disabled', 'adaptive'].includes(String(value))
        : key === 'budget_tokens' && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
      if (!valid) throw new Error(`invalid_generation_option:thinking.${key}`);
    }
  }
  if (out.reasoning) {
    for (const [key, value] of Object.entries(out.reasoning)) {
      const valid = key === 'effort' ? ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(String(value))
        : ['enabled', 'exclude'].includes(key) ? typeof value === 'boolean'
          : key === 'max_tokens' && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
      if (!valid) throw new Error(`invalid_generation_option:reasoning.${key}`);
    }
  }
  if (out.chat_template_kwargs) {
    for (const [key, value] of Object.entries(out.chat_template_kwargs)) {
      if (!['enable_thinking', 'preserve_thinking'].includes(key) || typeof value !== 'boolean') throw new Error(`invalid_generation_option:chat_template_kwargs.${key}`);
    }
  }
  return out;
}

function validateGenerationExtras(input: any = {}, strict = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid_generation_options');
  for (const key of Object.keys(input)) if (RESERVED_KEYS.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error(`reserved_generation_option:${key}`);
  if (strict) for (const key of Object.keys(input)) if (!GENERATION_KEYS.has(key)) throw new Error(`unsupported_generation_option:${key}`);
  pickAgenticGenerationOptions(input);
  return input;
}

function mergeGenerationDefaults(body, defaults, warnings = []) {
  const result = { ...validateGenerationExtras(defaults), ...body };
  const hasThinkingOverride = THINKING_KEYS.some((key) => body[key] != null) || body.chat_template_kwargs?.enable_thinking != null;
  if (hasThinkingOverride) {
    for (const key of THINKING_KEYS) if (body[key] == null) {
      if (defaults[key] != null) warnings.push(`generation_default_overridden:${key}`);
      delete result[key];
    }
  }
  if (defaults.chat_template_kwargs || body.chat_template_kwargs) {
    result.chat_template_kwargs = { ...defaults.chat_template_kwargs, ...body.chat_template_kwargs };
    if (hasThinkingOverride && body.chat_template_kwargs?.enable_thinking == null) {
      if (defaults.chat_template_kwargs?.enable_thinking != null) warnings.push('generation_default_overridden:chat_template_kwargs.enable_thinking');
      delete result.chat_template_kwargs.enable_thinking;
    }
    if (!Object.keys(result.chat_template_kwargs).length) delete result.chat_template_kwargs;
  }
  return result;
}

module.exports = { pickAgenticGenerationOptions, validateGenerationExtras, mergeGenerationDefaults };
