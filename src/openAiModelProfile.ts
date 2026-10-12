const OUTPUT_TOKEN_MAX = 32000;
const { resolveQwenCapabilities } = require('./qwenModelProfile');
const { resolveGenerationCapabilities, inferMaxOutputTokensParam } = require('./modelGenerationSettings');
const DEFAULT_CONTEXT_WINDOW_TOKENS = 128000;
const {
  QWEN_AGENTIC_CONTEXT_TOKENS,
  QWEN_AGENTIC_OUTPUT_TOKENS,
  isQwenAgenticModelId,
  isQwenAgenticProfile
} = require('./qwenAgenticSupport');

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asString(value, fallback = '') {
  const text = String(value == null ? '' : value).trim();
  return text || fallback;
}

function asStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item || '').trim()).filter(Boolean);
}

function asPositiveInt(value, fallback = 0) {
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  return fallback;
}

function lowerId(modelId) {
  return String(modelId || '').trim().toLowerCase();
}

function includesAny(text, values) {
  return values.some((value) => text.includes(value));
}

function isLingModel(id) {
  const excludes = ['kling', 'bling', 'spelling', 'multilingual'];
  return id.includes('ling') && !excludes.some((item) => id.includes(item));
}

function isKnownThinkingModelId(id) {
  return isQwenAgenticModelId(id) || /(^|[/\s])(gemma4|qwen3|deepseek-r1|gpt-oss|magistral)([:\s-]|$)/.test(lowerId(id));
}

function localThinkOwner(meta: any = {}) {
  const owner = lowerId(
    meta.ownedBy ||
      meta.owned_by ||
      meta.owner ||
      meta.provider ||
      meta.raw?.owned_by ||
      meta.raw?.ownedBy ||
      meta.raw?.owner ||
      meta.raw?.provider ||
      ''
  );
  if (!owner) return true;
  return includesAny(owner, ['ollama', 'openwebui', 'open-webui', 'local', 'localrag', 'personalarchive', 'lm studio', 'llama.cpp']);
}

function localProxyOwner(meta: any = {}) {
  const owner = lowerId(
    meta.ownedBy ||
      meta.owned_by ||
      meta.owner ||
      meta.provider ||
      meta.raw?.owned_by ||
      meta.raw?.ownedBy ||
      meta.raw?.owner ||
      meta.raw?.provider ||
      ''
  );
  if (!owner) return false;
  return includesAny(owner, ['ollama', 'openwebui', 'open-webui', 'local', 'localrag', 'personalarchive', 'lm studio', 'llama.cpp']);
}

function shouldUseThinkParam(modelId, meta: any = {}) {
  return isKnownThinkingModelId(modelId) && localThinkOwner(meta);
}

function inferFamily(modelId, meta: any = {}) {
  const explicitFamily = asString(meta.family || '');
  const id = lowerId(modelId);
  if (explicitFamily) return explicitFamily.toLowerCase();
  if (isQwenAgenticModelId(id)) return 'qwen';
  const explicit = asString(meta.ownedBy || '');
  if (explicit) return explicit.toLowerCase();
  if (id.includes('claude') || id.includes('anthropic')) return 'claude';
  if (id.includes('gpt') || id.includes('openai') || /\bo[134]\b/.test(id) || id.startsWith('o1') || id.startsWith('o3') || id.startsWith('o4')) return 'gpt';
  if (id.includes('gemini') || id.includes('google')) return 'gemini';
  if (id.includes('qwen')) return 'qwen';
  if (id.includes('deepseek')) return 'deepseek';
  if (id.includes('mistral') || id.includes('mixtral') || id.includes('devstral') || id.includes('ministral')) return 'mistral';
  if (id.includes('kimi') || id.includes('moonshot')) return 'kimi';
  if (id.includes('glm') || id.includes('zhipu') || id.includes('z.ai') || id.includes('zai')) return 'glm';
  if (id.includes('llama')) return 'llama';
  if (id.includes('gemma')) return 'gemma';
  if (id.includes('minimax')) return 'minimax';
  if (id.includes('mimo')) return 'mimo';
  if (isLingModel(id)) return 'ling';
  if (id.includes('phi')) return 'phi';
  return '';
}

function normalizeModalities(values) {
  const set = new Set(asStringArray(values).map((item) => item.toLowerCase()));
  if (!set.size) set.add('text');
  return {
    text: set.has('text') || set.size === 0,
    image: set.has('image'),
    audio: set.has('audio'),
    video: set.has('video'),
    pdf: set.has('pdf')
  };
}

function supportedParametersFromMeta(meta: any = {}) {
  const sources = [
    meta.supportedParameters,
    meta.supported_parameters,
    meta.supportedParams,
    meta.parameters,
    meta.raw?.supported_parameters,
    meta.raw?.supportedParameters
  ];
  for (const value of sources) {
    const rows = asStringArray(value);
    if (rows.length) return rows.map((item) => item.toLowerCase());
  }
  return [];
}

function boolFromMeta(meta: any, keys, fallback) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(meta, key)) return Boolean(meta[key]);
  }
  return fallback;
}

function inferToolCallStrategy(id, capabilities, meta: any = {}) {
  if (!capabilities.output.text) return 'disabled';
  if (includesAny(id, ['embedding', 'embed', 'rerank', 'bge-', 'tts', 'whisper', 'image', 'dall-e'])) {
    return 'disabled';
  }
  if (capabilities.qwenAgentic) return capabilities.toolcall ? 'native_then_json_fallback' : 'json_fallback';
  if (localProxyOwner(meta)) return 'json_fallback';
  if (!capabilities.toolcall) return 'json_fallback';
  if (includesAny(id, ['gpt', 'codex']) || id.startsWith('o1') || id.startsWith('o3') || id.startsWith('o4')) return 'native';
  if (includesAny(id, ['llama', 'gemma', 'mistral', 'mixtral', 'phi'])) return 'json_fallback';
  if (includesAny(id, ['qwen', 'glm', 'kimi', 'moonshot', 'deepseek', 'minimax', 'mimo']) || isLingModel(id)) {
    return capabilities.toolcall ? 'native_then_json_fallback' : 'json_fallback';
  }
  if (capabilities.toolcall) return 'native_then_json_fallback';
  return 'json_fallback';
}

function inferInterleaved(id, meta: any = {}) {
  const explicit = meta.interleaved || meta.capabilities?.interleaved;
  if (explicit && typeof explicit === 'object' && explicit.field) {
    const field = String(explicit.field || '').trim();
    if (field === 'reasoning_content' || field === 'reasoning_details') return { field };
  }
  if (includesAny(id, ['deepseek', 'glm', 'mimo'])) return { field: 'reasoning_content' };
  return false;
}

function buildDefaultExtraBody(id, family, meta: any = {}) {
  const out: any = {};
  if (id.includes('gpt-5.') && !id.includes('codex') && !id.includes('-chat')) {
    out.textVerbosity = 'low';
  }
  return out;
}

function mergeOverrides(profile, overrides: any = {}, meta: any = {}) {
  const override = asObject(overrides[profile.id] || overrides[profile.rawId]);
  if (!Object.keys(override).length) return profile;
  const next: any = {
    ...profile,
    capabilities: {
      ...profile.capabilities,
      input: { ...profile.capabilities.input },
      output: { ...profile.capabilities.output }
    },
    limit: { ...profile.limit },
    options: { ...profile.options },
    variants: { ...profile.variants },
    warnings: [...profile.warnings]
  };
  const hasToolCallStrategyOverride = Boolean(override.toolCallStrategy);
  const configuredContext = Number(override.contextWindowTokens ?? override.context_window_tokens ?? override.contextWindow ?? override.context_window);
  if (Number.isSafeInteger(configuredContext) && configuredContext > 0) {
    next.limit.context = configuredContext;
    next.contextWindow = configuredContext;
    next.contextWindowSource = 'configured';
  }
  if (hasToolCallStrategyOverride) next.toolCallStrategy = String(override.toolCallStrategy);
  if (override.maxOutputTokensParam) next.maxOutputTokensParam = String(override.maxOutputTokensParam);
  if (['delta', 'cumulative'].includes(override.streamTextMode)) next.options.streamTextMode = override.streamTextMode;
  if (Object.prototype.hasOwnProperty.call(override, 'supportsNativeToolCalls')) {
    next.capabilities.toolcall = Boolean(override.supportsNativeToolCalls);
    if (!hasToolCallStrategyOverride) {
      next.toolCallStrategy = inferToolCallStrategy(lowerId(next.id), next.capabilities, meta);
    }
  }
  if (Object.prototype.hasOwnProperty.call(override, 'supportsTemperature')) {
    next.capabilities.temperature = Boolean(override.supportsTemperature);
  }
  if (Object.prototype.hasOwnProperty.call(override, 'supportsJsonMode')) {
    next.capabilities.structuredOutput = Boolean(override.supportsJsonMode);
  }
  if (override.defaultExtraBody && typeof override.defaultExtraBody === 'object' && !Array.isArray(override.defaultExtraBody)) {
    next.options.defaultExtraBody = { ...(next.options.defaultExtraBody || {}), ...override.defaultExtraBody };
  }
  next.warnings = next.warnings.filter((warning) => warning !== 'native_tool_calls_not_assumed');
  if (next.toolCallStrategy === 'json_fallback') next.warnings.push('native_tool_calls_not_assumed');
  next.overrideApplied = true;
  return next;
}

function resolveOpenAiModelProfile(modelId, meta: any = {}, overrides: any = {}) {
  // The saved catalog row describes the default model. Other models on the
  // endpoint must not inherit its output limits, effort levels or thinking mode.
  if (modelId && (meta.id || meta.model) && String(meta.id || meta.model) !== String(modelId)) {
    const owner = String(meta.provider || meta.ownedBy || meta.owned_by || '');
    meta = { baseUrl: meta.baseUrl, ...(/^(vllm|ollama|llama[.-]cpp)$/i.test(owner) ? { ownedBy: owner, serverVersion: meta.serverVersion } : {}) };
  }
  const id = lowerId(modelId || meta.id || meta.model);
  const rawId = asString(modelId || meta.id || meta.model || 'local-mvp-model', 'local-mvp-model');
  const qwen = resolveQwenCapabilities(rawId, meta, asObject(overrides[rawId]));
  const qwenAgentic = isQwenAgenticModelId(rawId) || Boolean(overrides[rawId]?.qwen && qwen?.familyVariant !== 'qwen-other');
  const supportedParameters = supportedParametersFromMeta(meta);
  const family = inferFamily(rawId, meta);
  const hasSupportedParams = supportedParameters.length > 0;
  const inputModalities = asStringArray(meta.inputModalities || meta.input_modalities || meta.raw?.architecture?.input_modalities || meta.modalities?.input);
  const outputModalities = asStringArray(meta.outputModalities || meta.output_modalities || meta.raw?.architecture?.output_modalities || meta.modalities?.output);
  const output = normalizeModalities(outputModalities.length ? outputModalities : ['text']);
  const input = normalizeModalities(inputModalities.length ? inputModalities : ['text']);
  const toolcall = hasSupportedParams
    ? supportedParameters.includes('tools') || supportedParameters.includes('tool_calls')
    : boolFromMeta(meta, ['supportsNativeToolCalls', 'tool_call', 'toolCall'], !includesAny(id, ['llama', 'gemma', 'phi']));
  const temperature = hasSupportedParams
    ? supportedParameters.includes('temperature')
    : boolFromMeta(meta, ['supportsTemperature', 'temperature'], !id.includes('gpt-5'));
  const knownReasoningModel = qwenAgentic || isKnownThinkingModelId(id) || includesAny(id, ['gpt-5', 'deepseek', 'qwen3', 'glm', 'kimi', 'minimax', 'mimo']);
  const reasoning = hasSupportedParams
    ? supportedParameters.includes('reasoning') || supportedParameters.includes('reasoning_effort') || knownReasoningModel
    : boolFromMeta(meta, ['reasoning', 'supportsReasoning'], knownReasoningModel);
  const structuredOutput = hasSupportedParams
    ? supportedParameters.includes('response_format') || supportedParameters.includes('structured_outputs')
    : boolFromMeta(meta, ['supportsJsonMode', 'structured_output', 'structuredOutput'], true);
  const maxOutputTokens = meta.outputLimitSource === 'estimated' ? 0 : (
    asPositiveInt(meta.maxOutputTokens, 0) ||
    asPositiveInt(meta.max_output_tokens, 0) ||
    asPositiveInt(meta.max_completion_tokens, 0) ||
    asPositiveInt(meta.raw?.top_provider?.max_completion_tokens, 0) ||
    asPositiveInt(meta.raw?.max_completion_tokens, 0) ||
    0);
  const capabilities = {
    temperature,
    reasoning: qwenAgentic ? true : reasoning,
    toolcall,
    structuredOutput,
    input,
    output,
    interleaved: inferInterleaved(id, meta),
    qwenAgentic
  };
  const profile: any = {
    id: rawId,
    rawId,
    family: qwen ? 'qwen' : family,
    ...(qwen ? { qwen } : {}),
    supportedParameters,
    capabilities,
    limit: {
      context: qwenAgentic ? (
        asPositiveInt(meta.contextWindow || meta.context_length || meta.raw?.context_length, 0) ||
        QWEN_AGENTIC_CONTEXT_TOKENS
      ) : asPositiveInt(
        meta.contextWindow || meta.context_length || meta.raw?.context_length,
        DEFAULT_CONTEXT_WINDOW_TOKENS
      ),
      input: asPositiveInt(meta.maxInputTokens || meta.max_input_tokens, 0) || undefined,
      output: maxOutputTokens || (qwenAgentic ? QWEN_AGENTIC_OUTPUT_TOKENS : OUTPUT_TOKEN_MAX)
    },
    outputLimitSource: maxOutputTokens ? 'provider' : 'estimated',
    options: {
      streamTextMode: 'delta',
      defaultExtraBody: buildDefaultExtraBody(id, family, meta)
    },
    variants: asObject(meta.variants),
    toolCallStrategy: inferToolCallStrategy(id, capabilities, meta),
    maxOutputTokensParam: inferMaxOutputTokensParam(id, supportedParameters),
    warnings: []
  };
  if (!capabilities.output.text) profile.warnings.push('non_text_output_not_recommended_for_agentic');
  if (!hasSupportedParams) profile.warnings.push('model_capabilities_inferred_from_id');
  if (profile.toolCallStrategy === 'json_fallback') profile.warnings.push('native_tool_calls_not_assumed');
  if (profile.maxOutputTokensParam === 'omit') profile.warnings.push('max_tokens_omitted_for_gpt5_compatibility');
  const resolved = mergeOverrides(profile, overrides, meta);
  const override = asObject(overrides[rawId]);
  resolved.generation = { ...asObject(override.generation) };
  resolved.generationCapabilities = resolveGenerationCapabilities(rawId, meta, override, qwen);
  if (resolved.generationCapabilities.outputParam) resolved.maxOutputTokensParam = resolved.generationCapabilities.outputParam;
  return resolved;
}

function compactOpenAiModelProfile(profile: any = {}) {
  return {
    id: String(profile.id || ''),
    family: String(profile.family || ''),
    toolCallStrategy: String(profile.toolCallStrategy || ''),
    supportsNativeToolCalls: Boolean(profile.capabilities?.toolcall),
    supportsJsonMode: Boolean(profile.capabilities?.structuredOutput),
    supportsTemperature: Boolean(profile.capabilities?.temperature),
    reasoningMode: profile.capabilities?.reasoning ? 'generic' : 'none',
    qwenAgentic: Boolean(profile.capabilities?.qwenAgentic),
    streamTextMode: profile.options?.streamTextMode || 'delta',
    ...(profile.qwen ? { qwen: profile.qwen } : {}),
    maxOutputTokensParam: String(profile.maxOutputTokensParam || ''),
    maxOutputTokens: Number(profile.limit?.output || 0),
    outputLimitSource: profile.outputLimitSource || 'estimated',
    generationCapabilities: profile.generationCapabilities,
    recommendedForAgentic: String(profile.toolCallStrategy || '') !== 'disabled',
    warnings: Array.isArray(profile.warnings) ? profile.warnings : []
  };
}

module.exports = {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  OUTPUT_TOKEN_MAX,
  compactOpenAiModelProfile,
  isKnownThinkingModelId,
  isQwenAgenticModelId,
  isQwenAgenticProfile,
  resolveOpenAiModelProfile,
  shouldUseThinkParam,
  isLingModel
};
