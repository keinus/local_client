const { chatCompletion, extractJson: parseJsonSafe } = require('../llmClient');
const { resolveOpenAiModelProfile, compactOpenAiModelProfile, shouldUseThinkParam } = require('../openAiModelProfile');
const { transformChatBodyForModel } = require('../openAiModelTransform');
const { validateGenerationExtras } = require('../generationOptions');
const { validateToolArguments, firstToolArguments } = require('./toolSchemaValidation');
const { fileWritePolicy, applyFileWritePolicy, hasFileWriteAttempt } = require('./fileWritePolicy');
const { isRetryableLlmTransportError } = require('../llmTransportErrors');
const { formatPrompt } = require('../promptResources');
const { textFromContentValue: extractTextContent } = require('../thinkingContent');
const { isContextLengthExceeded } = require('../contextWindow/contextLengthError');
const { normalizeAgenticTransportResponse, normalizeUsage } = require('./runtime/transport');
const { estimateChatBodyTokens } = require('../contextWindow/tokenEstimation');
const { AGENTIC_REQUEST_MAX_BYTES } = require('./runtime/contextBudget');
const {
  formatQwenToolCalls,
  isQwenToolCallProfile,
  normalizeQwenAgenticToolCalls,
  parseQwenToolCallContent,
  qwenToolCallStyle,
  stringifyQwenToolResult
} = require('../qwenAgenticSupport');

let modelStreamAttemptSequence = 0;

function createModelStreamAttemptId(mode) {
  modelStreamAttemptSequence += 1;
  return `model-attempt-${Date.now().toString(36)}-${modelStreamAttemptSequence.toString(36)}-${String(mode || 'native')}`;
}

function beginModelStreamAttempt(options, mode) {
  const attemptId = createModelStreamAttemptId(mode);
  const notify = (status, details: any = {}) => {
    options.onAttemptEvent?.({
      status,
      attemptId,
      mode,
      ...details
    });
  };
  notify('start');
  return {
    attemptId,
    onDelta(delta) {
      if (typeof options.onDelta !== 'function') return;
      options.onDelta({
        ...(delta && typeof delta === 'object' ? delta : {}),
        attemptId
      });
    },
    commit(details: any = {}) {
      notify('commit', details);
    },
    supersede(reason, details: any = {}) {
      notify('superseded', { reason: String(reason || 'fallback'), ...details });
    },
    fail(error) {
      notify('failed', {
        reason: String(error?.message || error || 'request_failed').slice(0, 500)
      });
      if (error && typeof error === 'object') {
        error.streamAttemptId = attemptId;
        error.streamAttemptMode = mode;
      }
    }
  };
}

function normalizeToolArguments(value) {
  if (value === undefined) return {};
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function normalizeToolCall(raw, index = 0) {
  const fn = raw?.function && typeof raw.function === 'object' ? raw.function : {};
  const name = String(fn.name || raw?.name || '').trim();
  const id = String(raw?.id || `call_${Date.now()}_${index}`).trim();
  return {
    id,
    name,
    arguments: normalizeToolArguments(firstToolArguments(fn.arguments, raw?.arguments, raw?.input)),
    raw: {
      id,
      type: 'function',
      function: {
        name,
        arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(normalizeToolArguments(firstToolArguments(fn.arguments, raw?.arguments, raw?.input)))
      }
    }
  };
}

function fallbackToolCallFromContent(content) {
  const parsed = parseJsonSafe(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const name = String(parsed.tool || parsed.action || parsed.name || parsed.function || '').trim();
  if (!name && !['tool', 'action', 'name', 'function'].some((key) => Object.prototype.hasOwnProperty.call(parsed, key))) return [];
  const id = `call_${Date.now()}_fallback`;
  return [
    {
      id,
      name,
      arguments: normalizeToolArguments(firstToolArguments(parsed.arguments, parsed.args, parsed.input)),
      raw: {
        id,
        type: 'function',
        function: {
          name,
          arguments: JSON.stringify(normalizeToolArguments(firstToolArguments(parsed.arguments, parsed.args, parsed.input)))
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
      exampleBlock: ''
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
    role: 'system',
    content: [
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
        ...(message.reasoning_content || message.reasoning ? { reasoning_content: String(message.reasoning_content || message.reasoning) } : {}),
        content: [content, formatQwenToolCalls(calls, style)].filter(Boolean).join('\n')
      };
    }
    return {
      role,
      ...(role === 'assistant' && (message.reasoning_content || message.reasoning) ? { reasoning_content: String(message.reasoning_content || message.reasoning) } : {}),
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
  if (!call?.name) return { ok: false, error: 'tool_name_required' };
  const specs = toolSpecMap(tools);
  const spec = specs.get(String(call?.name || ''));
  if (!spec) return { ok: false, error: `unknown_tool:${call?.name || ''}` };
  return validateToolArguments(call.name, spec.parameters === undefined ? {} : spec.parameters, call.arguments);
}

function filterValidToolCalls(calls, tools) {
  const valid = [];
  const errors = [];
  for (const call of Array.isArray(calls) ? calls : []) {
    const result = validateToolCallAgainstSpecs(call, tools);
    if (result.ok) valid.push(call);
    else {
      errors.push(result.error);
      if (result.error === 'missing_argument:write_file.content') {
        const parameters = toolSpecMap(tools).get('write_file')?.parameters;
        const chunked = parameters?.required?.includes('chunk_index');
        errors.push('write_file was not executed because arguments.content is missing. Put the actual intended file text in the content string inside the tool arguments, not in assistant commentary or another field. Resubmit the complete call; do not substitute an empty string for missing file text.'
          + (chunked
            ? ' Keep path, write_id and the unacknowledged chunk_index unchanged. Include content even for final=true. Only if all intended text has already been acknowledged as staged, send content="" with final=true at the acknowledged nextChunkIndex. Never repeat earlier chunks.'
            : ' Include both path and content. Use content="" only when the task intentionally requires an empty file.'));
      }
    }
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

function normalizeNativeToolCallIds(calls, messages, preserveIds = false) {
  const usedIds = collectToolCallIds(messages);
  const rawIdsInTurn = new Set();
  const normalized = [];
  const errors = [];
  for (const call of Array.isArray(calls) ? calls : []) {
    const rawId = String(call?.id || '').trim();
    if (rawIdsInTurn.has(rawId) || (preserveIds && usedIds.has(rawId))) {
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

function createQwenProtocolDeltaHandler(onDelta, options: any = {}) {
  if (typeof onDelta !== 'function') return undefined;
  return (delta) => {
    const reasoning = String(delta?.reasoning || delta?.reasoning_content || '');
    if (reasoning) onDelta({ reasoning });
    const text = String(delta?.delta || delta?.content || delta?.text || '');
    if (options.includeContent === true && text) onDelta({ delta: text });
    const toolCallDelta = delta?.toolCallDelta || delta?.tool_call_delta;
    if (toolCallDelta) onDelta({ toolCallDelta });
  };
}

function isNativeToolFallbackError(error) {
  const text = String(error?.message || error || '');
  return /agentic_llm_request_failed:(400|422):/i.test(text) &&
    /(?:tools?|tool_choice|function.?call).*(?:not supported|unsupported|not allowed|unrecognized)|(?:not supported|unsupported|not allowed|unrecognized).*(?:tools?|tool_choice|function.?call)/i.test(text);
}

function buildToolRequest(options: any = {}) {
  options = applyFileWritePolicy(options);
  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  let profile = options.profile || resolveOpenAiModelProfile(
    String(options.model || runtime.model || ''),
    { ...(options.modelMeta || runtime.modelMeta), baseUrl: runtime.baseUrl },
    options.modelOverrides || runtime.modelOverrides
  );
  if (runtime.apiMode === 'responses') profile = { ...profile, maxOutputTokensParam: 'max_completion_tokens',
    generationCapabilities: { ...profile.generationCapabilities, adapter: 'openai-responses', outputParam: 'max_completion_tokens' } };
  const strategy = runtime.apiMode === 'responses' ? 'native' : String(options.strategy || profile.toolCallStrategy || 'native_then_json_fallback');
  const qwenProtocol = runtime.apiMode !== 'responses' && isQwenToolCallProfile(profile);
  const requestedFallback = runtime.apiMode !== 'responses' && (strategy === 'json_fallback' || strategy === 'disabled' || options.forceJsonFallback === true);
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
      : messages;
  const body: any = {
    model: String(options.model || runtime.model || ''),
    stream: Boolean(options.stream === true),
    messages: requestMessages
  };
  if (options.temperature != null) body.temperature = Number(options.temperature);
  if (options.maxTokens != null) body.max_tokens = Number(options.maxTokens);
  if (options.responseFormat && !fallbackMode && profile.capabilities?.structuredOutput !== false) {
    body.response_format = options.responseFormat;
  }
  if (hasNativeTools) {
    body.tools = options.tools;
    body.tool_choice = options.toolChoice || 'auto';
  } else if (!fallbackMode && options.toolChoice) {
    body.tool_choice = options.toolChoice;
  }
  if (options.extraBody != null) {
    Object.assign(body, validateGenerationExtras(options.extraBody, true));
  }
  if (!qwenProtocol && fallbackMode && !profile.generationCapabilities?.thinkingMandatory && (options.forceDisableThinking === true || shouldDisableJsonFallbackThinking(options, profile))) {
    body.think = false;
  }
  const transformed = transformChatBodyForModel(body, {
    profile,
    includeDefaultExtraBody: options.includeDefaultExtraBody === true || qwenProtocol,
    forceDisableThinking: options.forceDisableThinking === true,
    generationTaskPolicy: options.generationTaskPolicy,
    sessionId: options.sessionId
  });
  transformed.body.stream = true;
  if (fileWritePolicy(runtime).enabled && hasNativeTools) transformed.body.parallel_tool_calls = false;
  if (runtime.contextWindowProvider === 'lmstudio') {
    transformed.body.stream_options = { include_usage: true };
  }
  return {
    body: transformed.body,
    tools: options.tools,
    profile: transformed.profile,
    strategy: qwenFallbackMode ? 'qwen_xml_fallback' : jsonFallbackMode ? 'json_fallback' : strategy,
    warnings: transformed.warnings
  };
}

function withEarlierAttemptUsage(response, completion) {
  const earlier = normalizeUsage(completion.payload || {}, completion.usage || {});
  const current = response.usage || {};
  return { ...response, usage: {
    available: earlier.available || current.available === true,
    inputTokens: earlier.inputTokens + Number(current.inputTokens || 0),
    outputTokens: earlier.outputTokens + Number(current.outputTokens || 0),
    cachedInputTokens: earlier.cachedInputTokens + Number(current.cachedInputTokens || 0),
    totalTokens: earlier.totalTokens + Number(current.totalTokens || 0)
  } };
}

async function requestToolChatOnce(options: any = {}) {
  const built = buildToolRequest(options);
  const record = require('./executionLog').createModelExecutionRecord(
    { ...options.executionLog, signal: options.signal }, built.body, built.strategy
  );
  const qwenProtocol = options.runtime?.apiMode !== 'responses' && isQwenToolCallProfile(built.profile);
  const deltaHandler = qwenProtocol
    ? createQwenProtocolDeltaHandler(options.onDelta, { includeContent: built.strategy !== 'qwen_xml_fallback' })
    : built.strategy === 'json_fallback'
      ? createJsonFallbackDeltaHandler(options.onDelta)
      : options.onDelta;
  let result;
  try {
    result = await chatCompletion({
      // Agentic owns its retry budget and same-session recovery at runtime level.
      transportRetries: 0,
      runtime: options.runtime,
      timeoutCode: options.timeoutCode || 'agentic_llm_timeout',
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      upstreamClient: options.upstreamClient,
      // Check the final transformed JSON, including protocol fallback and
      // compactor requests. The runtime recovers by compacting stored history.
      maxBodyBytes: AGENTIC_REQUEST_MAX_BYTES,
      skipContextWindowPreflight: true,
      modelProfile: built.profile,
      reasoningAsContent: false,
      onEvent: (event) => {
        record?.delta(event);
        if (event.contentDelta) deltaHandler?.({ delta: event.contentDelta });
        if (event.reasoningDelta) deltaHandler?.({ reasoning: event.reasoningDelta });
        for (const toolCallDelta of event.toolCallDeltas || []) {
          deltaHandler?.({ toolCallDelta });
        }
      },
      body: built.body
    });
  } catch (error) {
    record?.fail(error);
    throw error;
  }
  const completion = result.completion;
  record?.finish(completion);
  if (!completion.ok) {
    const text = String(completion.errorText || '');
    const payload = completion.payload && typeof completion.payload === 'object'
      ? completion.payload
      : null;
    const detail = payload?.error && typeof payload.error === 'object' ? payload.error : {};
    const err: any = new Error(`agentic_llm_request_failed:${completion.status}:${String(detail.message || text).slice(0, 256)}`);
    err.status = completion.status;
    err.code = String(detail.code || payload?.code || '').trim() || `http_${completion.status}`;
    err.type = String(detail.type || payload?.type || '').trim();
    err.responseBody = text.slice(0, 4096);
    err.upstreamError = detail;
    throw err;
  }

  const payload = completion.payload;
  const content = String(completion.content || '').trim();
  const finishReason = completion.finishReason;
  const reasoningContent = String(completion.reasoningContent || '').trim();
  const streamedToolCalls = Array.isArray(completion.toolCalls) ? completion.toolCalls : [];

  if (
    built.strategy === 'qwen_xml_fallback' &&
    !content &&
    !streamedToolCalls.length &&
    finishReason === 'stop' &&
    !options.signal?.aborted &&
    options.__qwenFallbackEmptyContentRepair !== true
  ) {
    const repairOptions = {
      ...options,
      messages: [
        ...(Array.isArray(options.messages) ? options.messages : []),
        ...(reasoningContent ? [{ role: 'assistant', content: '', reasoning_content: reasoningContent }] : []),
        qwenFallbackEmptyContentRepairMessage(reasoningContent ? 'reasoning-only' : 'empty-content')
      ],
      stream: true,
      extraBody: {
        ...(options.extraBody && typeof options.extraBody === 'object' ? options.extraBody : {})
      },
      __qwenFallbackEmptyContentRepair: true
    };
    return withEarlierAttemptUsage(await requestToolChatOnce(repairOptions), completion);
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
    return withEarlierAttemptUsage(await requestToolChatOnce(repairOptions), completion);
  }

  const message = payload?.choices?.[0]?.message || {};
  const nativeRawCalls = streamedToolCalls.length
    ? streamedToolCalls
    : !built.body.stream && Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const nativeCalls = finishReason !== 'length' && Array.isArray(nativeRawCalls)
    ? nativeRawCalls.map(normalizeToolCall).filter(Boolean)
    : [];
  const qwenParsed = qwenProtocol && !nativeCalls.length && ['stop', 'tool_calls'].includes(finishReason) && options.toolChoice !== 'none' && options.tools?.length
    ? parseQwenToolCallContent(content, { tools: options.tools, executableOnly: true })
    : { calls: [], errors: [], content };
  const qwenCalls = qwenParsed.calls;
  const fallbackCalls = options.runtime?.apiMode === 'responses' || qwenProtocol || finishReason === 'length' || options.toolChoice === 'none' ? [] : fallbackToolCallFromContent(content);
  const candidateCalls = nativeCalls.length ? nativeCalls : qwenCalls.length ? qwenCalls : fallbackCalls;
  const idNormalized = nativeCalls.length
    ? qwenProtocol
      ? { calls: normalizeQwenAgenticToolCalls(nativeCalls, options.messages), errors: [] }
      : normalizeNativeToolCallIds(nativeCalls, options.messages, options.runtime?.apiMode === 'responses')
    : qwenCalls.length
      ? { calls: normalizeQwenAgenticToolCalls(qwenCalls, options.messages), errors: [] }
      : { calls: candidateCalls, errors: [] };
  const validated = filterValidToolCalls(idNormalized.calls, built.tools);
  const writePolicy = fileWritePolicy(options.runtime);
  if (writePolicy.enabled) {
    const hasWrite = idNormalized.calls.some(call => ['write_file', 'patch', 'patch_file'].includes(call.name));
    const oversizedPatch = idNormalized.calls.some(call => ['patch', 'patch_file'].includes(call.name) && [...JSON.stringify(call.arguments)].length > writePolicy.maxChars);
    if ((hasWrite && idNormalized.calls.length > 1) || oversizedPatch) {
      validated.valid = [];
      validated.errors.push(idNormalized.calls.length > 1 ? 'file_chunk_one_tool_call_per_response' : 'file_chunk_patch_too_large');
      if (hasWrite && idNormalized.calls.length > 1) validated.errors.push('Send exactly one write_file or patch call, wait for its result, then continue. Read/search-only batches are allowed.');
    }
    for (const call of idNormalized.calls) {
      if (call.name === 'write_file' && typeof call.arguments?.content === 'string' && [...call.arguments.content].length > writePolicy.maxChars) {
        validated.errors.push(`write_file content has ${[...call.arguments.content].length} characters; the limit is ${writePolicy.maxChars}. Nothing was written. Send only the next chunk within this limit with final=false, preserving path, write_id and chunk_index; after acknowledgement send the remaining content. Do not resend the whole file.`);
      }
    }
    if (oversizedPatch) validated.errors.push(`Patch arguments exceed ${writePolicy.maxChars} characters. Nothing was edited. For a whole-document rewrite or substantial expansion, use ordered write_file chunks after reading the existing file; do not shorten the document to fit. For localized edits, split into smaller unique-context patches in separate responses.`);
  }
  const fallbackFinal = finalTextFromFallbackContent(content);
  const visibleContent = qwenCalls.length ? qwenParsed.content : content;
  const qwenReplay = !nativeCalls.length && (qwenCalls.length > 0 || built.strategy === 'qwen_xml_fallback');
  return normalizeAgenticTransportResponse({
    payload,
    responseItems: completion.responseItems,
    usage: completion.usage,
    requestUsage: completion.usage,
    requestEstimatedInputTokens: estimateChatBodyTokens(built.body),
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

const thinkingRouteCache = new Map();

async function requestToolChat(options: any = {}) {
  try {
    return await requestToolChatWithChunkRecovery(options);
  } catch (error) {
    throw require('../errorDiagnostics').attachErrorDiagnostics(error, {
      currentFunction: 'requestToolChat', sourceFile: 'src/agentic/openAiToolClient.ts', phase: 'model_request',
      model: options.model || options.runtime?.model || '',
      strategy: options.strategy || options.profile?.toolCallStrategy || '',
      attemptId: error?.streamAttemptId || '', attemptMode: error?.streamAttemptMode || '',
      messageCount: Array.isArray(options.messages) ? options.messages.length : 0,
      toolNames: (Array.isArray(options.tools) ? options.tools : []).map((tool) => tool.function?.name || tool.name || '').slice(0, 32)
    });
  }
}

const fileWriteLimitCache = new Map();

async function requestToolChatWithChunkRecovery(options: any = {}) {
  const policy = fileWritePolicy(options.runtime);
  const hasFileTools = (options.tools || []).some(tool => ['write_file', 'patch', 'patch_file'].includes(tool.function?.name || tool.name));
  if (!policy.enabled || !hasFileTools || options.toolChoice === 'none') return await requestToolChatWithThinkingRecovery(options);
  const key = options.sessionId ? require('node:crypto').createHash('sha256').update(JSON.stringify([
    options.runtime?.baseUrl, options.runtime?.apiPaths, options.sessionId, policy.maxChars
  ])).digest('hex') : '';
  const cached = key ? fileWriteLimitCache.get(key) : null;
  let maxChars = cached && cached.expires > Date.now() ? Math.min(policy.maxChars, cached.maxChars) : policy.maxChars;
  const minimum = Math.min(1000, policy.maxChars);
  let previousResponse = null;
  for (let retry = 0; ; retry += 1) {
    let attempt = beginModelStreamAttempt(options, 'file_write_chunk');
    const effective = { ...options, runtime: { ...options.runtime, fileWriteChunkMaxChars: maxChars },
      onDelta: delta => attempt.onDelta(delta),
      onAttemptEvent: event => {
        if (event.status !== 'superseded') return;
        const { attemptId, mode, status, reason, ...details } = event;
        attempt.supersede(reason, details);
        attempt = beginModelStreamAttempt(options, 'file_write_chunk');
      } };
    let response;
    let error;
    try {
      response = await requestToolChatWithThinkingRecovery(effective);
      // Fully received invalid arguments need actionable validation feedback.
      // A smaller budget cannot repair ignored length or batch instructions.
      const sizeFailure = response.finishReason === 'length' && hasFileWriteAttempt(response);
      if (!sizeFailure || retry >= 2 || maxChars <= minimum) {
        attempt.commit();
        return previousResponse ? withEarlierAttemptUsage(response, previousResponse) : response;
      }
      previousResponse = previousResponse ? withEarlierAttemptUsage(response, previousResponse) : response;
    } catch (caught) {
      error = caught;
      const transport = caught?.errorDetails?.transport || {};
      const interrupted = isRetryableLlmTransportError(caught) && (Number(transport.receivedBytes || 0) > 0 || /terminated|ECONNRESET|UND_ERR_SOCKET|EOF|closed/i.test(String(caught?.message || '') + String(caught?.cause?.code || '')));
      if (!interrupted || options.signal?.aborted || retry >= 2 || maxChars <= minimum) {
        attempt.fail(caught);
        throw caught;
      }
    }
    maxChars = Math.max(minimum, Math.floor(maxChars / 2));
    attempt.supersede('file_write_chunk_limit_reduced', { maxChunkChars: maxChars, error: error ? String(error.message || error).slice(0, 200) : undefined });
    if (key) {
      fileWriteLimitCache.set(key, { maxChars, expires: Date.now() + 15 * 60 * 1000 });
      while (fileWriteLimitCache.size > 128) fileWriteLimitCache.delete(fileWriteLimitCache.keys().next().value);
    }
    // Retry the original history. Incomplete or rejected calls have never executed.
  }
}

async function requestToolChatWithThinkingRecovery(options: any = {}) {
  const runtime = options.runtime || {};
  const profile = options.profile || resolveOpenAiModelProfile(String(options.model || runtime.model || ''), { ...runtime.modelMeta, ...options.modelMeta, baseUrl: runtime.baseUrl }, options.modelOverrides || runtime.modelOverrides);
  const key = require('node:crypto').createHash('sha256').update(JSON.stringify([runtime.baseUrl, options.model || runtime.model, profile.qwen, profile.options?.defaultExtraBody])).digest('hex');
  const learned = thinkingRouteCache.get(key);
  const effective = learned && Date.now() - learned < 900000 && profile.qwen ? { ...profile, qwen: { ...profile.qwen, reasoning: { ...profile.qwen.reasoning, canDisable: false } } } : profile;
  try {
    return await requestToolChatResolved({ ...options, profile: effective });
  } catch (error) {
    const message = String(error?.message || '');
    const status = Number(error?.status || error?.statusCode || message.match(/request_failed:(\d{3}):/)?.[1]);
    const mandatory = /(?:thinking|reasoning)[^\n]{0,100}(?:must (?:be )?(?:true|enabled)|(?:cannot|can not|can't) be disabled|is (?:mandatory|required))|enable_thinking[^\n]{0,50}(?:must be true|only supports true)/i.test(message);
    if (!profile.qwen || effective.qwen?.reasoning?.canDisable === false || ![400, 422].includes(status) || !mandatory || options.signal?.aborted) throw error;
    const retryProfile = { ...profile, qwen: { ...profile.qwen, reasoning: { ...profile.qwen.reasoning, canDisable: false } } };
    const result = await requestToolChatResolved({ ...options, profile: retryProfile });
    thinkingRouteCache.set(key, Date.now());
    while (thinkingRouteCache.size > 128) thinkingRouteCache.delete(thinkingRouteCache.keys().next().value);
    return { ...result, requestBodyWarnings: [...(result.requestBodyWarnings || []), 'thinking_required_route_learned'] };
  }
}

async function requestToolChatResolved(options: any = {}) {
  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  const profile = options.profile || resolveOpenAiModelProfile(
    String(options.model || runtime.model || ''),
    options.modelMeta || runtime.modelMeta,
    options.modelOverrides || runtime.modelOverrides
  );
  if (runtime.apiMode === 'responses') return await requestToolChatOnce({ ...options, profile, strategy: 'native' });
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
  if (!canAttemptFallback) {
    return await requestToolChatOnce({ ...options, profile, strategy });
  }
  const nativeAttempt = beginModelStreamAttempt(options, 'native');
  const nativeOptions = canAttemptFallback
    ? {
        ...options,
        onDelta: (delta) => {
          options.onActivity?.({ phase: 'native_stream', delta });
          nativeAttempt.onDelta(delta);
        }
      }
    : options;
  const requestFallback = async (reason) => {
    const fallbackAttempt = beginModelStreamAttempt(options, fallbackStrategy);
    try {
      const out = await requestToolChatOnce({
        ...options,
        profile,
        strategy: fallbackStrategy,
        forceJsonFallback: !qwenProtocol,
        forceQwenToolFallback: qwenProtocol,
        onDelta: (delta) => {
          options.onActivity?.({ phase: 'fallback_stream', delta });
          fallbackAttempt.onDelta(delta);
        }
      });
      fallbackAttempt.commit({ reason: String(reason || 'fallback') });
      return out;
    } catch (error) {
      fallbackAttempt.fail(error);
      throw error;
    }
  };
  try {
    const out = await requestToolChatOnce({ ...nativeOptions, profile, strategy });
    nativeAttempt.commit();
    return out;
  } catch (err) {
    const canFallback = strategy === 'native_then_json_fallback'
      && isNativeToolFallbackError(err)
      && !isContextLengthExceeded(err);
    if (!canFallback) {
      nativeAttempt.fail(err);
      throw err;
    }
    nativeAttempt.supersede('native_transport_fallback', {
      error: String(err?.message || err || '').slice(0, 500)
    });
    return requestFallback('native_transport_fallback');
  }
}

module.exports = {
  buildToolRequest,
  requestToolChat,
  fallbackToolCallFromContent,
  parseJsonSafe
};
