// Wire conventions follow Qwen Code c0698016; open-weight effort tiers are separate from DashScope max.
const FAMILY_VARIANTS = ['qwen3.5', 'qwen3.6', 'qwen3.8-open', 'qwen3.8-max', 'qwen-coder', 'qwen-other'];
const SERVER_KINDS = ['dashscope', 'chat-template', 'ollama', 'unknown'];

function validateQwenOverride(value) {
  if (value == null) return;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_config: qwen must be an object');
  const choices = { familyVariant: FAMILY_VARIANTS, serverKind: SERVER_KINDS, toolTextFormat: ['qwen-coder', 'qwen-json'] };
  for (const key of Object.keys(value)) {
    if (!['familyVariant', 'serverKind', 'toolTextFormat', 'reasoning'].includes(key)) throw new Error(`invalid_config: qwen.${key}`);
    if (choices[key] && !choices[key].includes(value[key])) throw new Error(`invalid_config: qwen.${key}`);
  }
  if (value.reasoning != null) {
    const r = value.reasoning;
    if (typeof r !== 'object' || Array.isArray(r)) throw new Error('invalid_config: qwen.reasoning');
    for (const key of Object.keys(r)) if (!['mode', 'supportedEfforts', 'canDisable', 'historyPolicy'].includes(key)) throw new Error(`invalid_config: qwen.reasoning.${key}`);
    if (r.mode != null && !['toggle', 'effort', 'unknown'].includes(r.mode)) throw new Error('invalid_config: qwen.reasoning.mode');
    if (r.canDisable != null && ![true, false, 'unknown'].includes(r.canDisable)) throw new Error('invalid_config: qwen.reasoning.canDisable');
    if (r.historyPolicy != null && !['all', 'current-user-turn', 'unknown'].includes(r.historyPolicy)) throw new Error('invalid_config: qwen.reasoning.historyPolicy');
    if (r.supportedEfforts != null && (!Array.isArray(r.supportedEfforts) || !r.supportedEfforts.length || r.supportedEfforts.some((v) => !['low', 'medium', 'high', 'xhigh', 'max'].includes(v)) || new Set(r.supportedEfforts).size !== r.supportedEfforts.length)) throw new Error('invalid_config: qwen.reasoning.supportedEfforts');
  }
}

function resolveQwenCapabilities(modelId, meta: any = {}, override: any = {}) {
  const id = String(modelId || '').toLowerCase();
  const explicit = override.qwen || meta.qwen;
  validateQwenOverride(explicit);
  if (!explicit && !id.includes('qwen') && !/(^|\/)coder-model$/.test(id)) return undefined;
  const model38 = /qwen3[._-]8(?=$|[^0-9])/.test(id);
  const familyVariant = explicit?.familyVariant || (
    /qwen3[._-]5(?=$|[^0-9])/.test(id) ? 'qwen3.5'
      : /qwen3[._-]6(?=$|[^0-9])/.test(id) ? 'qwen3.6'
      : model38 && /qwen3[._-]8-max(?:$|[-:@/])/.test(id) ? 'qwen3.8-max'
        : model38 && /(?:[-_/]27b|flash-next|2[._]4t-a95b)(?:$|[-:@_.])/.test(id) ? 'qwen3.8-open'
          : /coder-model|qwen[^/]*-coder/.test(id) ? 'qwen-coder' : 'qwen-other'
  );
  const route = String(meta.provider || meta.ownedBy || meta.owned_by || meta.owner || meta.raw?.owned_by || '').toLowerCase();
  const baseUrl = String(meta.baseUrl || meta.base_url || '');
  let host = '';
  try { host = new URL(baseUrl).hostname; } catch { /* Metadata may omit the endpoint. */ }
  const serverKind = explicit?.serverKind || (
    /dashscope|bailian|token-plan/.test(route) || /(^|\.)(dashscope\.aliyuncs\.com|maas\.aliyuncs\.com|qwencloudapi\.com)$/.test(host) ? 'dashscope'
      : /vllm|sglang/.test(route) ? 'chat-template'
        : route === 'ollama' ? 'ollama' : 'unknown'
  );
  const open38 = familyVariant === 'qwen3.8-open';
  const tiered = familyVariant === 'qwen3.8-max' && serverKind === 'dashscope';
  const hybrid = familyVariant === 'qwen3.5' || familyVariant === 'qwen3.6' || open38 || tiered;
  return {
    familyVariant,
    serverKind,
    toolTextFormat: explicit?.toolTextFormat || (familyVariant !== 'qwen-other' || /qwen3[._-][68](?=$|[^0-9])/.test(id) ? 'qwen-coder' : 'qwen-json'),
    reasoning: {
      mode: open38 || tiered ? 'effort' : hybrid ? 'toggle' : 'unknown',
      supportedEfforts: open38 || tiered ? ['low', 'medium', 'xhigh'] : [],
      canDisable: meta.thinkingMandatory === true || open38 && /2[._]4t-a95b(?:$|[-:@_.])/.test(id) ? false : hybrid && serverKind !== 'unknown' ? true : 'unknown',
      historyPolicy: open38 || tiered ? 'all' : ['qwen3.5', 'qwen3.6'].includes(familyVariant) ? 'current-user-turn' : 'unknown',
      ...explicit?.reasoning
    },
    source: override.qwen ? 'override' : meta.qwen ? 'metadata' : 'inferred'
  };
}

function applyQwenGenerationOptions(body, profile, options: any = {}) {
  const qwen = profile.qwen;
  if (!qwen) return [];
  const warnings = [];
  if (qwen.serverKind !== 'unknown' && (body.thinking?.type === 'adaptive' || body.reasoning?.exclude != null)) throw new Error('unsupported_generation_option:qwen.reasoning');
  if (qwen.serverKind !== 'unknown' && (body.thinking || body.reasoning)) {
    const nestedEnabled = body.thinking?.type === 'disabled' ? false : body.thinking?.type === 'enabled' ? true : body.reasoning?.enabled;
    if (body.thinking?.type && body.reasoning?.enabled != null && nestedEnabled !== body.reasoning.enabled) throw new Error('conflicting_thinking_options');
    if (nestedEnabled !== undefined) {
      if (body.enable_thinking != null && body.enable_thinking !== nestedEnabled) throw new Error('conflicting_thinking_options');
      body.enable_thinking = nestedEnabled;
    }
    for (const [key, values] of [['reasoning_effort', [body.reasoning_effort, body.reasoning?.effort]], ['thinking_budget', [body.thinking_budget, body.thinking?.budget_tokens, body.reasoning?.max_tokens]]] as any[]) {
      const specified = values.filter((value) => value != null);
      if (new Set(specified).size > 1) throw new Error(`conflicting_thinking_options:${key}`);
      if (specified.length) body[key] = specified[0];
    }
    delete body.thinking;
    delete body.reasoning;
  }
  const kwargs = body.chat_template_kwargs;
  if (kwargs != null && (typeof kwargs !== 'object' || Array.isArray(kwargs))) throw new Error('invalid_generation_option:chat_template_kwargs');
  const toggles = [body.think, body.enable_thinking, kwargs?.enable_thinking].filter((v) => v != null);
  if (toggles.some((v) => typeof v !== 'boolean')) throw new Error('invalid_generation_option:enable_thinking');
  if (new Set(toggles).size > 1) throw new Error('conflicting_thinking_options');
  let enabled = options.forceDisableThinking === true ? false : toggles[0];
  const effort = body.reasoning_effort;
  const efforts = qwen.reasoning.supportedEfforts || [];
  if (effort != null && effort !== 'none' && efforts.length && !efforts.includes(effort)) throw new Error(`unsupported_reasoning_effort:${effort}`);
  if (effort != null && body.thinking_budget != null) throw new Error('conflicting_thinking_options:effort_and_budget');
  if (effort === 'none') {
    if (enabled === true && options.forceDisableThinking !== true) throw new Error('conflicting_thinking_options:enabled_and_none');
    enabled = false;
  }
  if (enabled === false && effort != null && effort !== 'none' && options.forceDisableThinking !== true) throw new Error('conflicting_thinking_options:disabled_and_effort');
  if (qwen.serverKind === 'unknown' && qwen.reasoning.canDisable !== false) {
    if (options.forceDisableThinking === true) warnings.push('thinking_disable_route_unknown');
    return warnings;
  }
  if (enabled === false && qwen.reasoning.canDisable === false) {
    enabled = undefined;
    warnings.push('thinking_disable_not_supported');
    if (effort === 'none') delete body.reasoning_effort;
    delete body.think;
    delete body.enable_thinking;
    if (kwargs) {
      body.chat_template_kwargs = { ...kwargs };
      delete body.chat_template_kwargs.enable_thinking;
      if (!Object.keys(body.chat_template_kwargs).length) delete body.chat_template_kwargs;
    }
  }
  if (enabled === false) {
    delete body.reasoning_effort;
    delete body.thinking_budget;
  }
  const preserve = body.preserve_thinking ?? kwargs?.preserve_thinking;
  if (preserve != null && typeof preserve !== 'boolean') throw new Error('invalid_generation_option:preserve_thinking');
  if (qwen.serverKind === 'unknown') {
    return warnings;
  }
  delete body.think;
  delete body.enable_thinking;
  delete body.preserve_thinking;
  if (kwargs) {
    body.chat_template_kwargs = { ...kwargs };
    delete body.chat_template_kwargs.enable_thinking;
    delete body.chat_template_kwargs.preserve_thinking;
    if (!Object.keys(body.chat_template_kwargs).length) delete body.chat_template_kwargs;
  }
  if (qwen.serverKind === 'chat-template') {
    if (enabled !== undefined || preserve !== undefined) body.chat_template_kwargs = {
      ...body.chat_template_kwargs,
      ...(enabled === undefined ? {} : { enable_thinking: enabled }),
      ...(preserve === undefined ? {} : { preserve_thinking: preserve })
    };
  } else if (qwen.serverKind === 'ollama') {
    if (enabled !== undefined) body.think = enabled;
    if (preserve !== undefined) throw new Error('unsupported_generation_option:ollama.preserve_thinking');
  } else {
    if (qwen.familyVariant === 'qwen3.8-max') {
      if (enabled === false) body.reasoning_effort = 'none';
    } else if (enabled !== undefined) body.enable_thinking = enabled;
    if (preserve !== undefined) body.preserve_thinking = preserve;
  }
  return warnings;
}

module.exports = { resolveQwenCapabilities, validateQwenOverride, applyQwenGenerationOptions };
