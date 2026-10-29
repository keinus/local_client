// Shared with the renderer. Keep this module free of Node and transport dependencies.
const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const MAX_GENERATION_TOKENS = 2147483647;
const BUDGET_KEYS = ['reasoning_budget_tokens', 'thinking_budget_tokens', 'thinking_token_budget', 'thinking_budget'];
const GENERATION_FIELDS = ['temperature', 'reasoningEffort', 'reasoningBudgetTokens', 'maxCompletionTokens'];

function own(value, key) { return Object.prototype.hasOwnProperty.call(value || {}, key); }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function fail(message) {
  const error: any = new Error(message);
  error.code = 'invalid_generation_options';
  error.status = 400;
  throw error;
}

function validateTokenValue(value, key, min = 1) {
  if (value != null && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > MAX_GENERATION_TOKENS)) {
    fail(`invalid_generation_option:${key}`);
  }
}

function validateTemperature(value, key = 'temperature') {
  if (value != null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 2)) {
    fail(`invalid_generation_option:${key}`);
  }
}

function uniqueValue(values, key) {
  const specified = values.filter(value => value != null);
  if (new Set(specified).size > 1) fail(`conflicting_generation_options:${key}`);
  return specified[0];
}

function generationValues(body: any = {}) {
  validateTemperature(body.temperature);
  const effort = uniqueValue([body.reasoning_effort, body.reasoningEffort, body.reasoning?.effort], 'reasoning_effort');
  const budget = uniqueValue([...BUDGET_KEYS.map(key => body[key]), body.thinking?.budget_tokens, body.reasoning?.max_tokens], 'reasoning_budget');
  const output = uniqueValue([body.max_tokens, body.max_completion_tokens], 'max_completion_tokens');
  if (effort != null && !REASONING_EFFORTS.includes(effort)) fail('invalid_generation_option:reasoning_effort');
  validateTokenValue(budget, 'reasoning_budget', -1);
  validateTokenValue(output, 'max_completion_tokens');
  return { temperature: body.temperature, reasoningEffort: effort, reasoningBudgetTokens: budget, maxCompletionTokens: output };
}

function readModelGenerationSettings(override: any = {}) {
  const legacy = generationValues(override.defaultExtraBody || {});
  const configured = object(override.generation);
  return Object.fromEntries(GENERATION_FIELDS.map(key => [key, own(configured, key) ? configured[key] : legacy[key] ?? null]));
}

function validateModelGenerationSettings(override: any = {}) {
  if (override.generation !== undefined && (!override.generation || typeof override.generation !== 'object' || Array.isArray(override.generation))) fail('invalid_config: generation');
  const generation = object(override.generation);
  for (const key of Object.keys(generation)) if (!GENERATION_FIELDS.includes(key)) fail(`invalid_config: generation.${key}`);
  validateTemperature(generation.temperature, 'generation.temperature');
  if (generation.reasoningEffort != null && !REASONING_EFFORTS.includes(generation.reasoningEffort)) fail('invalid_config: generation.reasoningEffort');
  validateTokenValue(generation.reasoningBudgetTokens, 'generation.reasoningBudgetTokens', -1);
  validateTokenValue(generation.maxCompletionTokens, 'generation.maxCompletionTokens');
  validateCombination(generation.reasoningEffort, generation.reasoningBudgetTokens);
}

function validateCombination(effort, budget) {
  if (effort != null && budget != null && ((effort === 'none' && budget !== 0) || (effort !== 'none' && budget === 0))) fail('conflicting_thinking_options:effort_and_budget');
}

function inferMaxOutputTokensParam(id, parameters = []) {
  if (parameters.includes('max_completion_tokens')) return 'max_completion_tokens';
  if (parameters.includes('max_tokens')) return 'max_tokens';
  if (/(^|[/:])o\d+(?=$|[-_.:/])/.test(id)) return 'max_completion_tokens';
  if (id.includes('gpt-5') && !id.includes('gpt-5-chat')) return 'omit';
  return 'max_tokens';
}

function supportsTemperature(modelId, meta: any = {}, override: any = {}) {
  if (own(override, 'supportsTemperature')) return Boolean(override.supportsTemperature);
  for (const value of [meta.supportedParameters, meta.supported_parameters, meta.supportedParams, meta.parameters, meta.raw?.supported_parameters, meta.raw?.supportedParameters]) {
    if (Array.isArray(value) && value.length) return value.some(key => String(key).toLowerCase() === 'temperature');
  }
  for (const key of ['supportsTemperature', 'temperature']) if (own(meta, key)) return Boolean(meta[key]);
  return !String(modelId).toLowerCase().includes('gpt-5');
}

function resolveGenerationCapabilities(modelId, meta: any = {}, override: any = {}, qwen: any = undefined) {
  const advertised = meta.supportedParameters || meta.supported_parameters || meta.raw?.supported_parameters;
  const parameters = Array.isArray(advertised) ? advertised : [];
  const owner = String(meta.provider || meta.ownedBy || meta.owned_by || meta.raw?.owned_by || '').toLowerCase();
  let host = '';
  try { host = new URL(meta.baseUrl || '').hostname; } catch { /* Catalogs may omit the endpoint. */ }
  // Wire compatibility is internal. An engine name (including an old manual
  // generationAdapter value) is never evidence that this model supports a knob.
  const adapter = owner === 'ollama' || qwen?.serverKind === 'ollama' ? 'ollama-openai'
    : host === 'api.openai.com' ? 'openai-chat' : 'auto';
  const budgetParam = ['reasoning_budget_tokens', 'thinking_budget_tokens', 'thinking_token_budget'].find(key => parameters.includes(key)) || null;
  const qwenEfforts = qwen?.reasoning?.supportedEfforts;
  const advertisedEfforts = meta.reasoningEfforts || meta.thinking?.values;
  const id = String(modelId).toLowerCase();
  // Model contracts, verified 2026-10-12. API-specific output semantics are
  // selected by the actual endpoint, never by a user-selected serving engine.
  // https://docs.z.ai/guides/llm/glm-5.3
  // https://huggingface.co/moonshotai/Kimi-K3
  // https://platform.kimi.ai/docs/guide/kimi-k3-quickstart
  const glm53 = /(^|\/)glm[-_]?5[._-]3(?=$|[-:@/]|[._](?!\d))/.test(id);
  const kimiK3 = /(^|\/)kimi[-_]k3(?=$|[-:@/]|[._](?!\d))/.test(id);
  const kimiApi = kimiK3 && host === 'api.moonshot.ai';
  const qwenCloud = /(^|\.)(dashscope\.aliyuncs\.com|maas\.aliyuncs\.com|qwencloudapi\.com)$/.test(host);
  const qwenCloudKimi = qwenCloud && id === 'kimi-k3';
  const documentedEfforts = glm53 || kimiK3 ? (qwenCloud && id === 'kimi/kimi-k3' ? ['max'] : ['low', 'high', 'max']) : qwenEfforts;
  const officialEfforts = host !== 'api.openai.com' ? []
    : /^(o1|o3|o3-mini|o4-mini)(-\d{4}-\d{2}-\d{2})?$/.test(id) ? ['low', 'medium', 'high']
      : /^gpt-5(-mini|-nano)?(-\d{4}-\d{2}-\d{2})?$/.test(id) ? ['minimal', 'low', 'medium', 'high']
        : /^gpt-5\.1(-\d{4}-\d{2}-\d{2})?$/.test(id) ? ['none', 'low', 'medium', 'high'] : [];
  let efforts = Array.isArray(advertisedEfforts) ? advertisedEfforts.filter(value => REASONING_EFFORTS.includes(value))
    : Array.isArray(documentedEfforts) && documentedEfforts.length ? [...documentedEfforts]
      : officialEfforts;
  const mandatory = glm53 || (kimiK3 && !qwenCloudKimi) || meta.thinkingMandatory === true || qwen?.reasoning?.canDisable === false;
  if (documentedEfforts?.length) efforts = efforts.filter(value => documentedEfforts.includes(value) || value === 'none' && !mandatory);
  // Do not relabel a Boolean thinking switch as a model's effort level.
  if (mandatory) efforts = efforts.filter(value => value !== 'none');
  const canDisable = !mandatory && (efforts.includes('none') || meta.thinkingMandatory === false || qwen?.reasoning?.canDisable === true);
  const source = Array.isArray(advertisedEfforts) ? 'model-metadata' : documentedEfforts?.length ? 'model-spec' : officialEfforts.length ? 'api-spec' : 'unknown';
  // Qwen Cloud max_tokens may limit only the visible answer. Only its
  // documented commercial model families get the combined-budget mapping.
  const cloudCombinedOutput = qwenCloud && /^qwen3\.(?:[56]-(?:plus|flash)|8-(?:max|flash))(?:$|-)/.test(id);
  const outputParam = override.maxOutputTokensParam || (parameters.includes('max_completion_tokens') ? 'max_completion_tokens'
    : kimiApi || cloudCombinedOutput ? 'max_completion_tokens'
      : qwenCloud && qwen && !glm53 ? 'omit'
        : parameters.includes('max_tokens') ? 'max_tokens' : adapter === 'openai-chat' ? 'max_completion_tokens'
      : inferMaxOutputTokensParam(id, parameters));
  return {
    adapter, source, budgetParam, outputParam, efforts: [...new Set(efforts)], canDisable, thinkingMandatory: mandatory,
    temperature: !kimiApi && supportsTemperature(modelId, meta, override),
    reasoningMode: mandatory ? 'required' : efforts.length ? 'effort' : qwen?.reasoning?.mode === 'toggle' || /(^|\/)gemma[-_]?4(?=$|[-:@/])/.test(id) ? 'toggle' : 'unknown',
    fixedSampling: kimiApi,
    rejectUnadvertisedBudget: glm53 || kimiK3,
    budgetSource: budgetParam ? 'model-metadata' : 'unknown',
    supportsEffortAndBudget: Boolean(budgetParam && efforts.length),
    maxOutputTokens: meta.outputLimitSource === 'estimated' ? null : Number(meta.maxOutputTokens || meta.max_output_tokens || meta.max_completion_tokens || meta.raw?.top_provider?.max_completion_tokens || meta.raw?.max_completion_tokens || 0) || null
  };
}

function validateGenerationSupport(settings, capabilities, strict = true) {
  if (strict && settings.temperature != null && capabilities.temperature === false) fail('unsupported_generation_option:temperature');
  validateCombination(settings.reasoningEffort, settings.reasoningBudgetTokens);
  if (strict && settings.reasoningEffort != null && !capabilities.efforts.includes(settings.reasoningEffort)) fail(`unsupported_reasoning_effort:${settings.reasoningEffort}`);
  if (strict && settings.reasoningBudgetTokens != null && !capabilities.budgetParam) fail('unsupported_generation_option:reasoning_budget (모델 API 지원 정보 없음)');
  if (capabilities.rejectUnadvertisedBudget && settings.reasoningBudgetTokens != null && !capabilities.budgetParam) fail('unsupported_generation_option:reasoning_budget');
  if (settings.reasoningBudgetTokens === 0 && capabilities.canDisable === false) fail('unsupported_generation_option:thinking_disable');
  if (settings.reasoningEffort === 'none' && capabilities.thinkingMandatory) fail('unsupported_generation_option:thinking_disable');
  if (settings.reasoningEffort != null && settings.reasoningBudgetTokens != null && settings.reasoningEffort !== 'none' && !capabilities.supportsEffortAndBudget) fail('conflicting_thinking_options:effort_and_budget');
  if (settings.maxCompletionTokens != null && capabilities.outputParam === 'omit') fail('unsupported_generation_option:max_completion_tokens');
  if (capabilities.maxOutputTokens && settings.maxCompletionTokens > capabilities.maxOutputTokens) fail('generation_output_exceeds_model_limit');
}

function removeField(body, field) {
  if (field === 'temperature') {
    delete body.temperature;
  } else if (field === 'reasoningEffort') {
    delete body.reasoning_effort;
    delete body.reasoningEffort;
    if (body.reasoning) delete body.reasoning.effort;
  } else if (field === 'reasoningBudgetTokens') {
    for (const key of BUDGET_KEYS) delete body[key];
    if (body.thinking) delete body.thinking.budget_tokens;
    if (body.reasoning) delete body.reasoning.max_tokens;
  } else {
    delete body.max_tokens;
    delete body.max_completion_tokens;
  }
  for (const key of ['thinking', 'reasoning']) if (body[key] && !Object.keys(body[key]).length) delete body[key];
}

function removeThinkingSwitches(body) {
  delete body.think;
  delete body.enable_thinking;
  if (body.thinking) delete body.thinking.type;
  if (body.reasoning) delete body.reasoning.enabled;
  if (body.chat_template_kwargs) delete body.chat_template_kwargs.enable_thinking;
  for (const key of ['thinking', 'reasoning', 'chat_template_kwargs']) if (body[key] && !Object.keys(body[key]).length) delete body[key];
}

function thinkingToggle(body) {
  const values = [body.think, body.enable_thinking, body.chat_template_kwargs?.enable_thinking,
    body.thinking?.type === 'disabled' ? false : body.thinking?.type === 'enabled' ? true : undefined, body.reasoning?.enabled];
  return uniqueValue(values, 'thinking_enabled');
}

function applyModelGenerationSettings(body, defaults, profile: any = {}, options: any = {}) {
  const input = JSON.parse(JSON.stringify(body));
  const configured = object(profile.generation);
  const caps = profile.generationCapabilities || resolveGenerationCapabilities(profile.id);
  const legacy = JSON.parse(JSON.stringify(defaults || {}));
  if (legacy.reasoningEffort != null) {
    legacy.reasoning_effort = uniqueValue([legacy.reasoning_effort, legacy.reasoningEffort], 'reasoning_effort');
    delete legacy.reasoningEffort;
  }
  const taskPolicy = options.generationTaskPolicy;
  const request = generationValues(input);
  const requestToggle = thinkingToggle(input);
  if (caps.thinkingMandatory && (requestToggle === false || request.reasoningEffort === 'none' || request.reasoningBudgetTokens === 0 || thinkingToggle(legacy) === false && !taskPolicy &&
    !own(configured, 'reasoningEffort') && !own(configured, 'reasoningBudgetTokens') && requestToggle === undefined && request.reasoningEffort == null && request.reasoningBudgetTokens == null)) {
    fail('unsupported_generation_option:thinking_disable');
  }
  if (request.reasoningEffort != null && request.reasoningEffort !== 'none' && caps.source !== 'unknown' && !caps.efforts.includes(request.reasoningEffort)) fail(`unsupported_reasoning_effort:${request.reasoningEffort}`);
  const sources: any = {};
  for (const field of GENERATION_FIELDS) if (own(configured, field) || taskPolicy) removeField(legacy, field);
  if (own(configured, 'reasoningEffort') || own(configured, 'reasoningBudgetTokens') || taskPolicy) removeThinkingSwitches(legacy);
  const legacyValues = generationValues(legacy);
  const settings: any = {};
  for (const field of GENERATION_FIELDS) {
    const saved = own(configured, field) ? configured[field] : legacyValues[field];
    settings[field] = request[field] ?? (taskPolicy ? null : saved) ?? null;
    sources[field] = request[field] != null ? (taskPolicy ? 'task-policy' : 'request') : settings[field] != null ? 'model' : 'server-default';
    if (request[field] != null) removeField(legacy, field);
  }
  // An explicit request toggle/effort wins over incompatible saved reasoning defaults.
  if (requestToggle !== undefined || request.reasoningEffort != null || request.reasoningBudgetTokens != null) removeThinkingSwitches(legacy);
  if (requestToggle === false || request.reasoningEffort === 'none' || request.reasoningBudgetTokens === 0) {
    for (const field of ['reasoningEffort', 'reasoningBudgetTokens']) if (request[field] == null) {
      settings[field] = null;
      sources[field] = 'request';
      removeField(legacy, field);
    }
  } else if ((requestToggle === true || request.reasoningEffort != null || request.reasoningBudgetTokens != null) &&
    (settings.reasoningEffort === 'none' || settings.reasoningBudgetTokens === 0)) {
    for (const field of ['reasoningEffort', 'reasoningBudgetTokens']) if (request[field] == null) {
      settings[field] = null;
      removeField(legacy, field);
    }
  }
  if (requestToggle === false && (request.reasoningEffort && request.reasoningEffort !== 'none' || request.reasoningBudgetTokens != null && request.reasoningBudgetTokens !== 0)) fail('conflicting_thinking_options:disabled_and_effort');
  if (requestToggle === true && (request.reasoningEffort === 'none' || request.reasoningBudgetTokens === 0)) fail('conflicting_thinking_options:enabled_and_none');
  if (options.forceDisableThinking === true && !caps.thinkingMandatory) {
    settings.reasoningEffort = null;
    settings.reasoningBudgetTokens = null;
    for (const target of [input, legacy]) for (const field of ['reasoningEffort', 'reasoningBudgetTokens']) removeField(target, field);
    sources.reasoningEffort = sources.reasoningBudgetTokens = 'task-policy';
  }
  const strictSaved = Object.fromEntries(GENERATION_FIELDS.map(field => [field, sources[field] === 'model' && own(configured, field) ? settings[field] : null]));
  validateGenerationSupport(strictSaved, caps);
  validateGenerationSupport(settings, caps, false);
  if (request.reasoningBudgetTokens != null && BUDGET_KEYS.slice(0, 3).some(key => own(input, key)) && !caps.budgetParam) fail('unsupported_generation_option:reasoning_budget');
  let result = { ...legacy, ...input };
  for (const key of ['chat_template_kwargs', 'reasoning', 'thinking']) if (legacy[key] || input[key]) result[key] = { ...legacy[key], ...input[key] };
  for (const field of GENERATION_FIELDS) {
    const value = settings[field];
    if (field === 'temperature') {
      removeField(result, field);
      if (value != null) result.temperature = value;
      continue;
    }
    const managed = own(configured, field) || sources[field] === 'request' || Boolean(taskPolicy);
    if (field === 'maxCompletionTokens' || caps.adapter !== 'auto' || managed) {
      // Unknown legacy provider structures retain their established wire format.
      const legacyOnly = !own(configured, field) && caps.adapter === 'auto' && field !== 'maxCompletionTokens' && !(field === 'reasoningBudgetTokens' && caps.budgetParam);
      if (!legacyOnly || own(input, 'reasoningEffort')) {
        removeField(result, field);
        if (value != null) {
          const key = field === 'reasoningEffort' ? 'reasoning_effort' : field === 'reasoningBudgetTokens'
            ? caps.budgetParam : caps.outputParam || profile.maxOutputTokensParam || 'max_tokens';
          if (!key || key === 'omit') fail(`unsupported_generation_option:${field}`);
          result[key] = value;
        }
      }
    }
  }
  if (caps.adapter !== 'auto' && (settings.reasoningEffort != null || settings.reasoningBudgetTokens != null)) removeThinkingSwitches(result);
  return { body: result, settings, sources, capabilities: caps, taskPolicy: taskPolicy || null };
}

module.exports = {
  GENERATION_FIELDS, REASONING_EFFORTS, MAX_GENERATION_TOKENS, BUDGET_KEYS,
  generationValues, validateTokenValue, supportsTemperature, readModelGenerationSettings, validateModelGenerationSettings,
  resolveGenerationCapabilities, validateGenerationSupport, applyModelGenerationSettings, inferMaxOutputTokensParam
};
