const { chatCompletion, completionFinishReason } = require('../llmClient');
const { resolveOpenAiModelProfile, compactOpenAiModelProfile } = require('../openAiModelProfile');
const { transformChatBodyForModel } = require('../openAiModelTransform');

function parseJsonSafe(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function extractTextContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part.text === 'string') return part.text;
      if (part?.text && typeof part.text.value === 'string') return part.text.value;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeToolArguments(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  const parsed = parseJsonSafe(value);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function normalizeToolCall(raw, index = 0) {
  const fn = raw?.function && typeof raw.function === 'object' ? raw.function : {};
  const name = String(fn.name || raw?.name || '').trim();
  if (!name) return null;
  const id = String(raw?.id || `call_${Date.now()}_${index}`).trim();
  return {
    id,
    name,
    arguments: normalizeToolArguments(fn.arguments ?? raw?.arguments ?? raw?.input),
    raw: {
      id,
      type: 'function',
      function: {
        name,
        arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(normalizeToolArguments(fn.arguments ?? raw?.arguments ?? raw?.input))
      }
    }
  };
}

function fallbackToolCallFromContent(content) {
  const parsed = parseJsonSafe(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const name = String(parsed.tool || parsed.action || parsed.name || parsed.function || '').trim();
  if (!name) return [];
  const id = `call_${Date.now()}_fallback`;
  return [
    {
      id,
      name,
      arguments: normalizeToolArguments(parsed.arguments || parsed.args || parsed.input || {}),
      raw: {
        id,
        type: 'function',
        function: {
          name,
          arguments: JSON.stringify(normalizeToolArguments(parsed.arguments || parsed.args || parsed.input || {}))
        }
      },
      fallback: true
    }
  ];
}

function finalTextFromFallbackContent(content) {
  const parsed = parseJsonSafe(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';
  return String(parsed.final || parsed.answer || parsed.content || '').trim();
}

function summarizeToolForPrompt(tool) {
  const fn = tool?.function && typeof tool.function === 'object' ? tool.function : {};
  return {
    name: String(fn.name || '').trim(),
    description: String(fn.description || '').trim(),
    parameters: fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : {}
  };
}

function fallbackSystemMessage(tools, toolChoice) {
  const rows = (Array.isArray(tools) ? tools : []).map(summarizeToolForPrompt).filter((tool) => tool.name);
  const noTools = toolChoice === 'none' || rows.length === 0;
  return {
    role: 'system',
    content: [
      'You are using an OpenAI-compatible model without reliable native tool calling.',
      'Return exactly one JSON object. Do not wrap JSON in Markdown.',
      noTools
        ? 'Return {"final":"..."} with the final answer. Do not request tools.'
        : 'When local evidence is needed, return {"tool":"tool_name","arguments":{...}}. When ready to answer, return {"final":"..."}',
      noTools ? '' : `Available tools JSON: ${JSON.stringify(rows)}`,
      'Only use listed tool names. Keep arguments valid for the listed JSON schema.'
    ].filter(Boolean).join('\n')
  };
}

function prependFallbackInstruction(messages, tools, toolChoice) {
  const rows = Array.isArray(messages) ? messages : [];
  const instruction = fallbackSystemMessage(tools, toolChoice);
  if (rows[0]?.role === 'system') return [rows[0], instruction, ...rows.slice(1)];
  return [instruction, ...rows];
}

function toolSpecMap(tools) {
  const map = new Map();
  for (const tool of Array.isArray(tools) ? tools : []) {
    const fn = tool?.function && typeof tool.function === 'object' ? tool.function : {};
    const name = String(fn.name || '').trim();
    if (name) map.set(name, fn);
  }
  return map;
}

function validateToolCallAgainstSpecs(call, tools) {
  const specs = toolSpecMap(tools);
  const spec = specs.get(String(call?.name || ''));
  if (!spec) return { ok: false, error: `unknown_tool:${call?.name || ''}` };
  const args = call?.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments) ? call.arguments : {};
  const required = Array.isArray(spec.parameters?.required) ? spec.parameters.required : [];
  for (const key of required) {
    const value = args[key];
    if (value == null || value === '') return { ok: false, error: `missing_argument:${call.name}.${key}` };
  }
  return { ok: true };
}

function filterValidToolCalls(calls, tools) {
  const valid = [];
  const errors = [];
  for (const call of Array.isArray(calls) ? calls : []) {
    const result = validateToolCallAgainstSpecs(call, tools);
    if (result.ok) valid.push(call);
    else errors.push(result.error);
  }
  return { valid, errors };
}

function buildToolRequest(options: any = {}) {
  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  const profile = options.profile || resolveOpenAiModelProfile(
    String(options.model || runtime.model || ''),
    options.modelMeta || runtime.modelMeta,
    options.modelOverrides || runtime.modelOverrides
  );
  const strategy = String(options.strategy || profile.toolCallStrategy || 'native_then_json_fallback');
  const fallbackMode = strategy === 'json_fallback' || strategy === 'disabled' || options.forceJsonFallback === true;
  const body: any = {
    model: String(options.model || runtime.model || ''),
    stream: false,
    messages: fallbackMode
      ? prependFallbackInstruction(options.messages, options.tools, options.toolChoice)
      : (Array.isArray(options.messages) ? options.messages : [])
  };
  if (options.temperature != null) body.temperature = Number(options.temperature);
  if (options.maxTokens != null) body.max_tokens = Number(options.maxTokens);
  if (!fallbackMode && Array.isArray(options.tools) && options.tools.length) {
    body.tools = options.tools;
    body.tool_choice = options.toolChoice || 'auto';
  } else if (!fallbackMode && options.toolChoice) {
    body.tool_choice = options.toolChoice;
  }
  if (options.extraBody && typeof options.extraBody === 'object') {
    Object.assign(body, options.extraBody);
  }
  const transformed = transformChatBodyForModel(body, {
    profile,
    includeDefaultExtraBody: options.includeDefaultExtraBody === true,
    sessionId: options.sessionId
  });
  return {
    body: transformed.body,
    profile: transformed.profile,
    strategy: fallbackMode ? 'json_fallback' : strategy,
    warnings: transformed.warnings
  };
}

function buildToolRequestBody(options: any = {}) {
  return buildToolRequest(options).body;
}

async function requestToolChatOnce(options: any = {}) {
  const built = buildToolRequest(options);
  const result = await chatCompletion({
    runtime: options.runtime,
    timeoutCode: options.timeoutCode || 'agentic_llm_timeout',
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    body: built.body
  });
  const resp = result.resp;
  const text = await resp.text();
  let payload = parseJsonSafe(text);
  if (!resp.ok) {
    throw new Error(`agentic_llm_request_failed:${resp.status}:${text.slice(0, 256)}`);
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error(`agentic_llm_invalid_json:${text.slice(0, 256)}`);
  }

  const message = payload?.choices?.[0]?.message || {};
  const content = extractTextContent(message.content || payload.output_text || payload.response || '');
  const nativeCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls.map(normalizeToolCall).filter(Boolean)
    : [];
  const fallbackCalls = fallbackToolCallFromContent(content);
  const rawToolCalls = nativeCalls.length ? nativeCalls : fallbackCalls;
  const validated = filterValidToolCalls(rawToolCalls, options.tools);
  const fallbackFinal = finalTextFromFallbackContent(content);
  return {
    payload,
    content: fallbackFinal || content,
    rawContent: content,
    toolCalls: validated.valid,
    invalidToolCallErrors: validated.errors,
    finishReason: completionFinishReason(payload),
    url: result.url,
    strategy: built.strategy,
    replayMode: built.strategy === 'json_fallback' || fallbackCalls.length ? 'json_fallback' : 'native',
    profile: compactOpenAiModelProfile(built.profile),
    requestBodyWarnings: built.warnings
  };
}

async function requestToolChat(options: any = {}) {
  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  const profile = options.profile || resolveOpenAiModelProfile(
    String(options.model || runtime.model || ''),
    options.modelMeta || runtime.modelMeta,
    options.modelOverrides || runtime.modelOverrides
  );
  const strategy = String(options.strategy || profile.toolCallStrategy || 'native_then_json_fallback');
  if (strategy === 'disabled') {
    return await requestToolChatOnce({ ...options, profile, strategy: 'json_fallback', tools: [], toolChoice: 'none', forceJsonFallback: true });
  }
  if (strategy === 'json_fallback') {
    return await requestToolChatOnce({ ...options, profile, strategy, forceJsonFallback: true });
  }
  try {
    const out = await requestToolChatOnce({ ...options, profile, strategy });
    if (strategy === 'native_then_json_fallback' && out.invalidToolCallErrors.length && !out.toolCalls.length && Array.isArray(options.tools) && options.tools.length) {
      return await requestToolChatOnce({ ...options, profile, strategy: 'json_fallback', forceJsonFallback: true });
    }
    return out;
  } catch (err) {
    const message = String(err?.message || err || '');
    const canFallback = strategy === 'native_then_json_fallback' && /agentic_llm_request_failed:(400|404|422)/.test(message);
    if (!canFallback) throw err;
    return await requestToolChatOnce({ ...options, profile, strategy: 'json_fallback', forceJsonFallback: true });
  }
}

module.exports = {
  buildToolRequestBody,
  requestToolChat,
  parseJsonSafe,
  normalizeToolCall
};
