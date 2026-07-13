const { chatCompletion, completionFinishReason, completionStreamText, extractJson: parseJsonSafe } = require('../llmClient');
const { resolveOpenAiModelProfile, compactOpenAiModelProfile, shouldUseThinkParam } = require('../openAiModelProfile');
const { transformChatBodyForModel } = require('../openAiModelTransform');
const { formatPrompt } = require('../promptResources');
const { textFromContentValue: extractTextContent } = require('../thinkingContent');
const { normalizeAgenticTransportResponse } = require('./runtime/transport');
const { isQwenAgenticProfile, normalizeQwenAgenticToolCalls } = require('../qwenAgenticSupport');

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

function isContextCapacityRequestError(message) {
  const text = String(message || '');
  return /(available context size|context (?:length|window|size)|maximum context|too many tokens|token limit|prompt is too long|request\s*\(\s*\d[\d,]*\s*tokens\)\s*exceeds|request body[\s\S]{0,80}exceeds[\s\S]{0,80}(?:hard cap|bytes)|upstream_input_too_large|input hard cap|exceeds?[\s\S]{0,80}(?:context|token)|exceed_context_size_error)/i.test(text);
}

function summarizeToolForPrompt(tool) {
  const fn = tool?.function && typeof tool.function === 'object' ? tool.function : {};
  return {
    name: String(fn.name || '').trim(),
    description: String(fn.description || '').trim(),
    parameters: fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : {}
  };
}

function fallbackSystemMessage(tools, toolChoice, profile: any = {}) {
  const rows = (Array.isArray(tools) ? tools : []).map(summarizeToolForPrompt).filter((tool) => tool.name);
  const noTools = toolChoice === 'none' || rows.length === 0;
  const qwenGuidance = isQwenAgenticProfile(profile)
    ? '\n\nQwen tool-call fallback rule: return exactly one raw JSON object in assistant content. Do not emit reasoning-only content, Markdown fences, XML tags, or text outside the JSON object.'
    : '';
  return {
    role: 'system',
    content: formatPrompt('agentic/json-fallback.system.md', {
      modeInstruction: noTools
        ? 'Return {"final":"..."} with the final answer. Do not request tools.'
        : 'When local evidence is needed, return {"tool":"tool_name","arguments":{...}}. When ready to answer, return {"final":"..."}',
      availableToolsLine: noTools ? '' : `Available tools JSON: ${JSON.stringify(rows)}`
    }).replace(/\n{3,}/g, '\n\n').trim() + qwenGuidance
  };
}

function prependFallbackInstruction(messages, tools, toolChoice, profile: any = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  const instruction = fallbackSystemMessage(tools, toolChoice, profile);
  if (rows[0]?.role === 'system') return [rows[0], instruction, ...rows.slice(1)];
  return [instruction, ...rows];
}

function jsonFallbackEmptyContentRepairMessage(reason) {
  const safeReason = String(reason || 'empty-content').trim() || 'empty-content';
  return {
    role: 'user',
    content: [
      '/no_think',
      `The previous assistant response ended with ${safeReason} and no assistant content JSON.`,
      'Retry now without reasoning-only output. Return exactly one JSON object in the assistant content.',
      'If local evidence is needed, return {"tool":"tool_name","arguments":{...}}.',
      'If the task is complete, return {"final":"..."} with the user-facing answer.',
      'Do not wrap the JSON in Markdown. Do not add any text before or after the JSON object.'
    ].join('\n')
  };
}

function jsonFallbackAssistantToolHistory(message) {
  const content = extractTextContent(message?.content ?? '').trim();
  if (content) return content;
  const calls = (Array.isArray(message?.tool_calls) ? message.tool_calls : [])
    .map(normalizeToolCall)
    .filter(Boolean)
    .map((call) => ({
      tool: call.name,
      call_id: call.id,
      arguments: call.arguments
    }));
  if (calls.length === 1) {
    return JSON.stringify({
      tool: calls[0].tool,
      arguments: calls[0].arguments
    });
  }
  return calls.length ? JSON.stringify({ tool_calls: calls }) : '';
}

function jsonFallbackToolResultReplay(message) {
  const content = extractTextContent(message?.content ?? '');
  const parsed = parseJsonSafe(content);
  const payload = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed
    : { result: content };
  return {
    role: 'user',
    content: formatPrompt('agentic/fallback-tool-result.user.md', {
      toolResultJson: JSON.stringify({
        tool: String(message?.name || '').trim(),
        call_id: String(message?.tool_call_id || '').trim(),
        ...payload
      })
    })
  };
}

function normalizeMessagesForJsonFallback(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) => {
    if (!message || typeof message !== 'object') return message;
    const role = String(message.role || '').trim();
    if (role === 'tool') return jsonFallbackToolResultReplay(message);
    if (role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      return {
        role: 'assistant',
        content: jsonFallbackAssistantToolHistory(message)
      };
    }
    return {
      role,
      content: extractTextContent(message.content ?? '')
    };
  }).filter((message) => message?.role);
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

function collectToolCallIds(messages) {
  const ids = new Set();
  for (const message of Array.isArray(messages) ? messages : []) {
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
      const id = String(call?.id || '').trim();
      if (id) ids.add(id);
    }
    const toolCallId = String(message?.tool_call_id || '').trim();
    if (toolCallId) ids.add(toolCallId);
  }
  return ids;
}

function normalizeNativeToolCallIds(calls, messages) {
  const usedIds = collectToolCallIds(messages);
  const rawIdsInTurn = new Set();
  const normalized = [];
  const errors = [];
  for (const call of Array.isArray(calls) ? calls : []) {
    const rawId = String(call?.id || '').trim();
    if (rawIdsInTurn.has(rawId)) {
      errors.push(`duplicate_tool_call_id:${rawId}`);
      continue;
    }
    rawIdsInTurn.add(rawId);
    let id = rawId;
    for (let suffix = 2; usedIds.has(id); suffix += 1) id = `${rawId}__dup_${suffix}`;
    usedIds.add(id);
    normalized.push({
      ...call,
      id,
      raw: {
        ...(call.raw && typeof call.raw === 'object' ? call.raw : {}),
        id
      }
    });
  }
  return { calls: normalized, errors };
}

function decodeJsonStringPrefix(raw) {
  const text = String(raw || '');
  let out = '';
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (!escaped && char === '\\') {
      escaped = true;
      continue;
    }
    if (!escaped) {
      out += char;
      continue;
    }
    escaped = false;
    if (char === '"') out += '"';
    else if (char === '\\') out += '\\';
    else if (char === '/') out += '/';
    else if (char === 'b') out += '\b';
    else if (char === 'f') out += '\f';
    else if (char === 'n') out += '\n';
    else if (char === 'r') out += '\r';
    else if (char === 't') out += '\t';
    else if (char === 'u') {
      const hex = text.slice(index + 1, index + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      out += String.fromCharCode(parseInt(hex, 16));
      index += 4;
    } else {
      out += char;
    }
  }
  return out;
}

function jsonStringValuePrefix(buffer, keys) {
  const text = String(buffer || '');
  for (const key of Array.isArray(keys) ? keys : []) {
    const match = new RegExp(`"${key}"\\s*:\\s*"`).exec(text);
    if (!match) continue;
    const start = match.index + match[0].length;
    let escaped = false;
    let end = text.length;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (!escaped && char === '\\') {
        escaped = true;
        continue;
      }
      if (!escaped && char === '"') {
        end = index;
        break;
      }
      escaped = false;
    }
    return decodeJsonStringPrefix(text.slice(start, end));
  }
  return '';
}

function createJsonFallbackDeltaHandler(onDelta) {
  if (typeof onDelta !== 'function') return undefined;
  let buffer = '';
  let emittedChars = 0;
  return (delta) => {
    const reasoning = String(delta?.reasoning || delta?.reasoning_content || '');
    if (reasoning) onDelta({ reasoning });
    const text = String(delta?.delta || delta?.content || delta?.text || '');
    if (!text) return;
    buffer += text;
    const visible = jsonStringValuePrefix(buffer, ['final', 'answer']);
    if (visible.length <= emittedChars) return;
    const next = visible.slice(emittedChars);
    emittedChars = visible.length;
    if (next) onDelta({ delta: next });
  };
}

function shouldDisableJsonFallbackThinking(options: any = {}, profile: any = {}) {
  if (options.allowJsonFallbackThinking === true) return false;
  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  const model = String(options.model || runtime.model || profile.id || '').trim();
  const meta = options.modelMeta || runtime.modelMeta || {};
  return profile?.options?.defaultExtraBody?.think === true || shouldUseThinkParam(model, meta);
}

function isNativeToolFallbackError(error) {
  const text = String(error?.message || error || '');
  if (/agentic_llm_request_failed:(400|404|422):/i.test(text)) return true;
  if (/^(?:TypeError:\s*)?terminated$/i.test(text) || /stream[\s_-]*(?:terminated|trunc)/i.test(text)) return true;
  return /agentic_llm_request_failed:504:/i.test(text) &&
    /(gateway[\s_-]*time|upstream[_\s-]*timeout|nginx|timed?\s*out|timeout)/i.test(text);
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
  const hasNativeTools = !fallbackMode && Array.isArray(options.tools) && options.tools.length > 0 && options.toolChoice !== 'none';
  const messages = fallbackMode
    ? normalizeMessagesForJsonFallback(options.messages)
    : (Array.isArray(options.messages) ? options.messages : []);
  const body: any = {
    model: String(options.model || runtime.model || ''),
    stream: Boolean(options.stream === true),
    messages: fallbackMode
      ? prependFallbackInstruction(messages, options.tools, options.toolChoice, profile)
      : messages
  };
  if (options.temperature != null) body.temperature = Number(options.temperature);
  if (options.maxTokens != null) body.max_tokens = Number(options.maxTokens);
  if (hasNativeTools) {
    body.tools = options.tools;
    body.tool_choice = options.toolChoice || 'auto';
  } else if (!fallbackMode && options.toolChoice) {
    body.tool_choice = options.toolChoice;
  }
  if (options.extraBody && typeof options.extraBody === 'object') {
    Object.assign(body, options.extraBody);
  }
  if (fallbackMode && shouldDisableJsonFallbackThinking(options, profile)) {
    body.think = false;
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

async function requestToolChatOnce(options: any = {}) {
  const built = buildToolRequest(options);
  const result = await chatCompletion({
    runtime: options.runtime,
    timeoutCode: options.timeoutCode || 'agentic_llm_timeout',
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    maxBodyBytes:
      options.maxBodyBytes ||
      options.upstreamMaxBytes ||
      options.ragConfig?.upstreamMaxBytes ||
      options.runtime?.maxBodyBytes ||
      options.runtime?.upstreamMaxBytes,
    body: built.body
  });
  const resp = result.resp;
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`agentic_llm_request_failed:${resp.status}:${text.slice(0, 256)}`);
  }

  let payload = null;
  let content = '';
  let finishReason = '';
  let reasoningContent = '';
  let streamedToolCalls = [];
  if (built.body.stream) {
    const streamed = await completionStreamText(resp, {
      onDelta: built.strategy === 'json_fallback'
        ? createJsonFallbackDeltaHandler(options.onDelta)
        : options.onDelta,
      reasoningAsContent: false,
      profile: built.profile
    });
    content = String(streamed.content || '').trim();
    finishReason = streamed.finishReason;
    reasoningContent = String(streamed.reasoningContent || '').trim();
    streamedToolCalls = Array.isArray(streamed.toolCalls) ? streamed.toolCalls : [];
  } else {
    const text = await resp.text();
    payload = parseJsonSafe(text);
    if (!payload || typeof payload !== 'object') {
      throw new Error(`agentic_llm_invalid_json:${text.slice(0, 256)}`);
    }
    const message = payload?.choices?.[0]?.message || {};
    content = extractTextContent(message.content || payload.output_text || payload.response || '');
    reasoningContent = extractTextContent(message.reasoning_content || message.reasoning || message.reasoningContent || payload.reasoning || '');
    finishReason = completionFinishReason(payload);
  }

  if (
    built.strategy === 'json_fallback' &&
    !content &&
    options.__jsonFallbackEmptyContentRepair !== true
  ) {
    const repairOptions = {
      ...options,
      messages: [
        ...(Array.isArray(options.messages) ? options.messages : []),
        jsonFallbackEmptyContentRepairMessage(reasoningContent ? 'reasoning-only' : 'empty-content')
      ],
      stream: true,
      extraBody: {
        ...(options.extraBody && typeof options.extraBody === 'object' ? options.extraBody : {}),
        think: false
      },
      __jsonFallbackEmptyContentRepair: true
    };
    return await requestToolChatOnce(repairOptions);
  }

  const message = payload?.choices?.[0]?.message || {};
  const nativeRawCalls = streamedToolCalls.length
    ? streamedToolCalls
    : !built.body.stream && Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const nativeCalls = Array.isArray(nativeRawCalls)
    ? nativeRawCalls.map(normalizeToolCall).filter(Boolean)
    : [];
  const fallbackCalls = fallbackToolCallFromContent(content);
  const idNormalized = nativeCalls.length
    ? isQwenAgenticProfile(built.profile)
      ? { calls: normalizeQwenAgenticToolCalls(nativeCalls, options.messages), errors: [] }
      : normalizeNativeToolCallIds(nativeCalls, options.messages)
    : { calls: fallbackCalls, errors: [] };
  const validated = filterValidToolCalls(idNormalized.calls, options.tools);
  const fallbackFinal = finalTextFromFallbackContent(content);
  return normalizeAgenticTransportResponse({
    payload,
    content: fallbackFinal || content,
    rawContent: content,
    reasoning: reasoningContent,
    toolCalls: validated.valid,
    invalidToolCallErrors: [...idNormalized.errors, ...validated.errors],
    finishReason,
    url: result.url,
    strategy: built.strategy,
    replayMode: built.strategy === 'json_fallback' || fallbackCalls.length ? 'json_fallback' : 'native',
    profile: compactOpenAiModelProfile(built.profile),
    requestBodyWarnings: built.warnings
  });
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
  const canAttemptFallback = strategy === 'native_then_json_fallback' && Array.isArray(options.tools) && options.tools.length > 0;
  const bufferedNativeDeltas = [];
  const nativeOptions = canAttemptFallback
    ? {
        ...options,
        onDelta: (delta) => {
          options.onActivity?.({ phase: 'native_stream', delta });
          bufferedNativeDeltas.push(delta);
        }
      }
    : options;
  const flushNativeDeltas = () => {
    if (typeof options.onDelta !== 'function') return;
    for (const delta of bufferedNativeDeltas) options.onDelta(delta);
  };
  try {
    const out = await requestToolChatOnce({ ...nativeOptions, profile, strategy });
    if (strategy === 'native_then_json_fallback' && out.invalidToolCallErrors.length && !out.toolCalls.length && Array.isArray(options.tools) && options.tools.length) {
      return await requestToolChatOnce({ ...options, profile, strategy: 'json_fallback', forceJsonFallback: true });
    }
    flushNativeDeltas();
    return out;
  } catch (err) {
    const canFallback = strategy === 'native_then_json_fallback'
      && isNativeToolFallbackError(err)
      && !isContextCapacityRequestError(err);
    if (!canFallback) {
      flushNativeDeltas();
      throw err;
    }
    return await requestToolChatOnce({ ...options, profile, strategy: 'json_fallback', forceJsonFallback: true });
  }
}

module.exports = {
  requestToolChat,
  parseJsonSafe
};
