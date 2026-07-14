const { chatCompletion, completionFinishReason, completionStreamText, extractJson: parseJsonSafe } = require('../llmClient');
const { resolveOpenAiModelProfile, compactOpenAiModelProfile, shouldUseThinkParam } = require('../openAiModelProfile');
const { transformChatBodyForModel } = require('../openAiModelTransform');
const { formatPrompt } = require('../promptResources');
const { textFromContentValue: extractTextContent } = require('../thinkingContent');
const { normalizeAgenticTransportResponse } = require('./runtime/transport');
const {
  formatQwenToolCalls,
  isQwenToolCallProfile,
  normalizeQwenAgenticToolCalls,
  parseQwenToolCallContent,
  qwenToolCallStyle,
  stringifyQwenToolResult
} = require('../qwenAgenticSupport');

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
  return {
    role: 'system',
    content: formatPrompt('agentic/json-fallback.system.md', {
      modeInstruction: noTools
        ? 'Return {"final":"..."} with the final answer. Do not request tools.'
        : 'When local evidence is needed, return {"tool":"tool_name","arguments":{...}}. When ready to answer, return {"final":"..."}',
      availableToolsLine: noTools ? '' : `Available tools JSON: ${JSON.stringify(rows)}`
    }).replace(/\n{3,}/g, '\n\n').trim()
  };
}

function qwenExampleValue(name, schema: any = {}) {
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (schema.default != null) return schema.default;
  if (schema.type === 'boolean') return true;
  if (schema.type === 'integer' || schema.type === 'number') return 1;
  if (schema.type === 'array') return [];
  if (schema.type === 'object') return {};
  if (/path|file/i.test(String(name || ''))) return 'example.txt';
  if (/command/i.test(String(name || ''))) return 'Get-Location';
  if (/query|pattern/i.test(String(name || ''))) return 'example';
  return 'value';
}

function qwenToolCallExample(tools, style) {
  const tool = (Array.isArray(tools) ? tools : []).map(summarizeToolForPrompt).find((row) => row.name);
  if (!tool) return '';
  const properties = tool.parameters?.properties && typeof tool.parameters.properties === 'object'
    ? tool.parameters.properties
    : {};
  const required = Array.isArray(tool.parameters?.required) ? tool.parameters.required : Object.keys(properties).slice(0, 1);
  const args = {};
  for (const name of required.slice(0, 4)) args[name] = qwenExampleValue(name, properties[name] || {});
  return [
    'Exact format example:',
    formatQwenToolCalls([{ name: tool.name, arguments: args }], style)
  ].join('\n');
}

function qwenToolCallSystemMessage(tools, toolChoice, profile: any = {}, options: any = {}) {
  const rows = (Array.isArray(tools) ? tools : []).map(summarizeToolForPrompt).filter((tool) => tool.name);
  const noTools = toolChoice === 'none' || rows.length === 0;
  const style = qwenToolCallStyle(profile);
  const styleInstruction = style === 'qwen-json'
    ? [
        'Use the Qwen JSON-tag format:',
        '<tool_call>',
        '{"name":"TOOL_NAME","arguments":{"PARAMETER_NAME":"VALUE"}}',
        '</tool_call>'
      ].join('\n')
    : [
        'Use the Qwen Code coder format:',
        '<tool_call>',
        '<function=TOOL_NAME>',
        '<parameter=PARAMETER_NAME>',
        'VALUE',
        '</parameter>',
        '</function>',
        '</tool_call>'
      ].join('\n');
  const nativeMode = options.native === true;
  return {
    role: 'system',
    content: formatPrompt('agentic/qwen-tool-call.system.md', {
      styleInstruction,
      modeInstruction: noTools
        ? 'No tool is available for this request. Return only the ordinary final answer without tool-call tags.'
        : nativeMode
          ? 'Native tool schemas are attached to this request. Use their exact names and arguments. The provider may translate the Qwen blocks into native tool_calls; either representation is valid to the runtime.'
          : 'Native tool schemas are not attached in this fallback request. Select a tool only from the complete schema list below and emit the Qwen block yourself.',
      availableToolsLine: noTools
        ? 'Available tools: (none)'
        : nativeMode
          ? `Available tool names: ${rows.map((row) => row.name).join(', ')}`
          : `Available tools JSON: ${JSON.stringify(rows)}`,
      exampleBlock: noTools ? '' : qwenToolCallExample(tools, style)
    }).replace(/\n{3,}/g, '\n\n').trim()
  };
}

function prependQwenToolCallInstruction(messages, tools, toolChoice, profile: any = {}, options: any = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  const instruction = qwenToolCallSystemMessage(tools, toolChoice, profile, options);
  if (rows[0]?.role === 'system') return [rows[0], instruction, ...rows.slice(1)];
  return [instruction, ...rows];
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

function qwenFallbackEmptyContentRepairMessage(reason) {
  const safeReason = String(reason || 'empty-content').trim() || 'empty-content';
  return {
    role: 'user',
    content: [
      '/no_think',
      `The previous Qwen response ended with ${safeReason} and no usable assistant content.`,
      'Retry now without reasoning-only output.',
      'If a tool is needed, emit the exact active Qwen <tool_call> protocol.',
      'If the task is complete, return the ordinary final answer without tool-call tags.',
      'Do not use Markdown fences or a generic raw JSON fallback object.'
    ].join('\n')
  };
}

function qwenToolResultReplay(message) {
  const content = extractTextContent(message?.content ?? '');
  const parsed = parseJsonSafe(content);
  const payload = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed
    : { result: content };
  return {
    role: 'user',
    content: formatPrompt('agentic/qwen-tool-result.user.md', {
      toolResultJson: stringifyQwenToolResult({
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

function normalizeMessagesForQwenToolFallback(messages, profile: any = {}) {
  const style = qwenToolCallStyle(profile);
  return (Array.isArray(messages) ? messages : []).map((message) => {
    if (!message || typeof message !== 'object') return message;
    const role = String(message.role || '').trim();
    if (role === 'tool') return qwenToolResultReplay(message);
    if (role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      const content = extractTextContent(message.content ?? '').trim();
      const calls = message.tool_calls.map(normalizeToolCall).filter(Boolean);
      return {
        role: 'assistant',
        content: [content, formatQwenToolCalls(calls, style)].filter(Boolean).join('\n')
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

function createQwenProtocolDeltaHandler(onDelta) {
  if (typeof onDelta !== 'function') return undefined;
  return (delta) => {
    const reasoning = String(delta?.reasoning || delta?.reasoning_content || '');
    if (reasoning) onDelta({ reasoning });
    const toolCallDelta = delta?.toolCallDelta || delta?.tool_call_delta;
    if (toolCallDelta) onDelta({ toolCallDelta });
  };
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
  const qwenProtocol = isQwenToolCallProfile(profile);
  const requestedFallback = strategy === 'json_fallback' || strategy === 'disabled' || options.forceJsonFallback === true;
  const qwenFallbackMode = qwenProtocol && (
    requestedFallback || strategy === 'qwen_xml_fallback' || options.forceQwenToolFallback === true
  );
  const jsonFallbackMode = !qwenFallbackMode && requestedFallback;
  const fallbackMode = qwenFallbackMode || jsonFallbackMode;
  const hasNativeTools = !fallbackMode && Array.isArray(options.tools) && options.tools.length > 0 && options.toolChoice !== 'none';
  const messages = qwenFallbackMode
    ? normalizeMessagesForQwenToolFallback(options.messages, profile)
    : jsonFallbackMode
      ? normalizeMessagesForJsonFallback(options.messages)
      : (Array.isArray(options.messages) ? options.messages : []);
  const requestMessages = qwenFallbackMode
    ? prependQwenToolCallInstruction(messages, options.tools, options.toolChoice, profile, { native: false })
    : jsonFallbackMode
      ? prependFallbackInstruction(messages, options.tools, options.toolChoice, profile)
      : qwenProtocol
        ? prependQwenToolCallInstruction(messages, options.tools, options.toolChoice, profile, { native: true })
        : messages;
  const body: any = {
    model: String(options.model || runtime.model || ''),
    stream: Boolean(options.stream === true),
    messages: requestMessages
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
    strategy: qwenFallbackMode ? 'qwen_xml_fallback' : jsonFallbackMode ? 'json_fallback' : strategy,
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
    const qwenProtocol = isQwenToolCallProfile(built.profile);
    const streamed = await completionStreamText(resp, {
      onDelta: qwenProtocol
        ? createQwenProtocolDeltaHandler(options.onDelta)
        : built.strategy === 'json_fallback'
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
    built.strategy === 'qwen_xml_fallback' &&
    !content &&
    !streamedToolCalls.length &&
    options.__qwenFallbackEmptyContentRepair !== true
  ) {
    const repairOptions = {
      ...options,
      messages: [
        ...(Array.isArray(options.messages) ? options.messages : []),
        qwenFallbackEmptyContentRepairMessage(reasoningContent ? 'reasoning-only' : 'empty-content')
      ],
      stream: true,
      extraBody: {
        ...(options.extraBody && typeof options.extraBody === 'object' ? options.extraBody : {}),
        think: false
      },
      __qwenFallbackEmptyContentRepair: true
    };
    return await requestToolChatOnce(repairOptions);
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
  const qwenProtocol = isQwenToolCallProfile(built.profile);
  const qwenParsed = qwenProtocol
    ? parseQwenToolCallContent(content)
    : { calls: [], errors: [], content };
  const qwenCalls = qwenParsed.calls;
  const fallbackCalls = qwenProtocol ? [] : fallbackToolCallFromContent(content);
  const candidateCalls = nativeCalls.length ? nativeCalls : qwenCalls.length ? qwenCalls : fallbackCalls;
  const idNormalized = nativeCalls.length
    ? isQwenToolCallProfile(built.profile)
      ? { calls: normalizeQwenAgenticToolCalls(nativeCalls, options.messages), errors: [] }
      : normalizeNativeToolCallIds(nativeCalls, options.messages)
    : qwenCalls.length
      ? { calls: normalizeQwenAgenticToolCalls(qwenCalls, options.messages), errors: [] }
      : { calls: candidateCalls, errors: [] };
  const validated = filterValidToolCalls(idNormalized.calls, options.tools);
  const fallbackFinal = finalTextFromFallbackContent(content);
  const visibleContent = qwenCalls.length ? qwenParsed.content : content;
  const qwenReplay = !nativeCalls.length && (qwenCalls.length > 0 || built.strategy === 'qwen_xml_fallback');
  return normalizeAgenticTransportResponse({
    payload,
    content: fallbackFinal || visibleContent,
    rawContent: content,
    reasoning: reasoningContent,
    toolCalls: validated.valid,
    invalidToolCallErrors: [
      ...idNormalized.errors,
      ...(nativeCalls.length ? [] : qwenParsed.errors),
      ...validated.errors
    ],
    finishReason,
    url: result.url,
    strategy: built.strategy,
    replayMode: qwenReplay
      ? 'qwen_xml_fallback'
      : built.strategy === 'json_fallback' || fallbackCalls.length ? 'json_fallback' : 'native',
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
  const qwenProtocol = isQwenToolCallProfile(profile);
  const fallbackStrategy = qwenProtocol ? 'qwen_xml_fallback' : 'json_fallback';
  if (strategy === 'disabled') {
    return await requestToolChatOnce({
      ...options,
      profile,
      strategy: fallbackStrategy,
      tools: [],
      toolChoice: 'none',
      forceJsonFallback: !qwenProtocol,
      forceQwenToolFallback: qwenProtocol
    });
  }
  if (strategy === 'json_fallback' || strategy === 'qwen_xml_fallback') {
    return await requestToolChatOnce({
      ...options,
      profile,
      strategy: fallbackStrategy,
      forceJsonFallback: !qwenProtocol,
      forceQwenToolFallback: qwenProtocol
    });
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
      return await requestToolChatOnce({
        ...options,
        profile,
        strategy: fallbackStrategy,
        forceJsonFallback: !qwenProtocol,
        forceQwenToolFallback: qwenProtocol
      });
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
    return await requestToolChatOnce({
      ...options,
      profile,
      strategy: fallbackStrategy,
      forceJsonFallback: !qwenProtocol,
      forceQwenToolFallback: qwenProtocol
    });
  }
}

module.exports = {
  requestToolChat,
  parseJsonSafe
};
