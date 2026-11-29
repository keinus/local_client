const {
  QwenStreamingToolCallParser,
  createStreamingTextDeltaState,
  isQwenAgenticProfile,
  normalizeStreamingTextDelta
} = require('../qwenAgenticSupport');
const { REASONING_FIELDS, assistantPartsFromMessage, textFromContentValue: textFromContent } = require('../thinkingContent');
const { extractSseDataLines } = require('../sse');

function completionReasoningText(payload) {
  const message = payload?.choices?.[0]?.message || payload?.choices?.[0]?.delta || {};
  return assistantPartsFromMessage(message, { preserveWhitespace: true }).reasoning;
}

function completionContentText(payload) {
  const message = payload?.choices?.[0]?.message || {};
  const parts = assistantPartsFromMessage(message, { preserveWhitespace: true });
  return parts.content || textFromContent(payload?.output_text || payload?.response || '');
}

function completionFinishReason(payload) {
  return String(
    payload?.choices?.[0]?.finish_reason ||
      payload?.choices?.[0]?.finishReason ||
      payload?.finish_reason ||
      payload?.finishReason ||
      ''
  ).trim();
}

function completionToolCalls(payload) {
  const message = payload?.choices?.[0]?.message || payload?.choices?.[0]?.delta || {};
  return Array.isArray(message.tool_calls)
    ? message.tool_calls
    : Array.isArray(message.toolCalls) ? message.toolCalls : [];
}

function completionFromPayload(payload, options: any = {}) {
  const content = completionContentText(payload);
  const reasoningContent = completionReasoningText(payload);
  return {
    content: content || (options.reasoningAsContent === false ? '' : reasoningContent),
    reasoningContent,
    finishReason: completionFinishReason(payload),
    toolCalls: completionToolCalls(payload),
    usage: payload?.usage || null
  };
}

function toolCallStreamKey(call, callsByKey) {
  const rawIndex = Number(call?.index);
  if (Number.isInteger(rawIndex) && rawIndex >= 0) return `index:${rawIndex}`;
  const id = String(call?.id || '').trim();
  if (id) {
    for (const [key, existing] of callsByKey.entries()) {
      if (existing?.id === id) return key;
    }
    return `id:${id}`;
  }
  return `index:${callsByKey.size}`;
}

function mergeToolCallStreamDelta(callsByKey, callDelta) {
  if (!callDelta || typeof callDelta !== 'object') return null;
  const key = toolCallStreamKey(callDelta, callsByKey);
  const existing = callsByKey.get(key) || {
    index: Number.isInteger(Number(callDelta.index)) ? Number(callDelta.index) : callsByKey.size,
    id: '',
    type: 'function',
    function: { name: '', arguments: '' }
  };
  const fn = callDelta.function && typeof callDelta.function === 'object' ? callDelta.function : {};
  const nameDelta = String(fn.name || callDelta.name || '');
  const argumentsDelta = typeof fn.arguments === 'string'
    ? fn.arguments
    : callDelta.arguments != null
      ? (typeof callDelta.arguments === 'string' ? callDelta.arguments : JSON.stringify(callDelta.arguments))
      : '';
  const next = {
    ...existing,
    id: String(callDelta.id || existing.id || '').trim(),
    type: String(callDelta.type || existing.type || 'function').trim() || 'function',
    function: {
      name: existing.function.name
        ? (nameDelta && existing.function.name !== nameDelta ? `${existing.function.name}${nameDelta}` : existing.function.name)
        : nameDelta,
      arguments: `${String(existing.function.arguments || '')}${argumentsDelta}`
    }
  };
  callsByKey.set(key, next);
  return {
    index: next.index,
    id: next.id,
    name: nameDelta || next.function.name,
    argumentsDelta,
    arguments: next.function.arguments
  };
}

function orderedToolCalls(callsByKey) {
  return [...callsByKey.values()]
    .filter((call) => String(call?.function?.name || call?.name || '').trim())
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .map((call) => ({
      id: String(call.id || '').trim(),
      type: String(call.type || 'function').trim() || 'function',
      function: {
        name: String(call.function?.name || call.name || '').trim(),
        arguments: String(call.function?.arguments || '')
      }
    }));
}

function isIncompleteToolCall(call) {
  const text = String(call?.arguments || '');
  if (!String(call?.name || '').trim() || !text.trim()) return true;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (const char of text) {
    if (!inString) {
      if (char === '{' || char === '[') depth += 1;
      else if (char === '}' || char === ']') depth -= 1;
    }
    if (char === '"' && !escape) inString = !inString;
    escape = char === '\\' && !escape;
  }
  // Complete but invalid JSON/types belong to tool schema validation. Do not
  // relabel those as a truncated transport or silently repair their arguments.
  return depth > 0 || inString;
}

function parseEventPayload(data) {
  let payload;
  try {
    payload = JSON.parse(data);
  } catch {
    const error: any = new Error('invalid_upstream_sse_json');
    error.code = 'invalid_upstream_sse_json';
    throw error;
  }
  if (payload?.error) {
    const detail = payload.error;
    const error: any = new Error(String(detail?.message || detail || 'provider_stream_error'));
    error.code = 'provider_stream_error';
    error.upstreamError = detail;
    throw error;
  }
  return payload;
}

function incrementalEventPayload(payload, choice, delta, contentDelta, reasoningDelta, mode) {
  let emittedPayload = payload;
  if (mode === 'cumulative' && payload?.choices?.length) {
    // Relays consume payload/data, while Agentic consumes the explicit deltas.
    // Keep both views incremental and retain the original raw frame for logs.
    const normalizedDelta = { ...delta };
    if (Object.hasOwn(delta, 'content')) normalizedDelta.content = contentDelta;
    if (REASONING_FIELDS.some((field) => Object.hasOwn(delta, field))) {
      for (const field of REASONING_FIELDS) delete normalizedDelta[field];
      normalizedDelta.reasoning_content = reasoningDelta;
    }
    emittedPayload = { ...payload, choices: [
      { ...choice, [choice.delta ? 'delta' : 'message']: normalizedDelta }, ...payload.choices.slice(1)
    ] };
  }
  return emittedPayload;
}

function createSseCompletion(options, onFinishReason) {
  const state = {
    content: '', reasoningContent: '', finishReason: '', doneSeen: false,
    pendingDoneEvent: null, usage: null, lastPayload: null, receivedEvents: 0, lastSseEvent: ''
  };
  const toolCallsByKey = new Map();
  const qwenAgentic = isQwenAgenticProfile(options.profile);
  const textState = createStreamingTextDeltaState(options.profile?.options?.streamTextMode);
  const reasoningState = createStreamingTextDeltaState(options.profile?.options?.streamTextMode);
  const qwenToolParser = qwenAgentic ? new QwenStreamingToolCallParser() : null;

  function mergeToolDeltas(rawToolCalls) {
    const toolCallDeltas = [];
    for (const callDelta of rawToolCalls) {
      if (qwenToolParser) {
        const fn = callDelta?.function && typeof callDelta.function === 'object' ? callDelta.function : {};
        const index = Number.isInteger(Number(callDelta?.index)) && Number(callDelta.index) >= 0
          ? Number(callDelta.index)
          : 0;
        const argumentsDelta = typeof fn.arguments === 'string'
          ? fn.arguments
          : callDelta?.arguments != null
            ? (typeof callDelta.arguments === 'string' ? callDelta.arguments : JSON.stringify(callDelta.arguments))
            : '';
        qwenToolParser.addChunk(index, argumentsDelta, callDelta?.id, fn.name || callDelta?.name);
        toolCallDeltas.push({
          index,
          id: String(callDelta?.id || '').trim(),
          name: String(fn.name || callDelta?.name || '').trim(),
          argumentsDelta
        });
      } else {
        const merged = mergeToolCallStreamDelta(toolCallsByKey, callDelta);
        if (merged) toolCallDeltas.push(merged);
      }
    }
    return toolCallDeltas;
  }

  function completionBlockReason(buffer, allowToolEof = false, requireValidArguments = true) {
    if (options.signal?.aborted) return 'signal_aborted';
    if (Number(options.choiceCount || 1) !== 1) return 'multiple_choices';
    // A partial SSE frame may still contain an error or more tool arguments.
    if (buffer.split(/\r?\n/).some((line) => line.trim() && !line.startsWith(':'))) return 'unconsumed_sse_tail';
    // Explicit output limits go to Agentic's truncation recovery, which never
    // executes the partial batch. Recovery without a terminal signal is strict.
    if (!requireValidArguments && state.finishReason === 'length') return '';
    const calls = qwenToolParser
      ? [...qwenToolParser.buffers.entries()].map(([index, args]) => ({ name: qwenToolParser.meta.get(index)?.name, arguments: args }))
      : [...toolCallsByKey.values()].map((call) => call.function);
    if (['tool_calls', 'function_call'].includes(state.finishReason) && !calls.length) return 'incomplete_tool_arguments';
    const complete = calls.every((call) => {
      if (!requireValidArguments) return !isIncompleteToolCall(call);
      if (!String(call?.name || '').trim()) return false;
      try {
        const args = JSON.parse(call.arguments);
        return args !== null && typeof args === 'object' && !Array.isArray(args);
      } catch {
        return false;
      }
    });
    if (!complete) return 'incomplete_tool_arguments';
    // A closed connection can finish a fully assembled tool-call batch even
    // when this server omits both finish_reason and [DONE]. Text alone has no
    // equivalent completeness check, and an empty body is not a completion.
    if (!state.finishReason && !state.doneSeen && !(allowToolEof && calls.length)) return 'missing_completion_signal';
    return '';
  }

  function consumeEvent(raw, emitEvent = options.onEvent) {
    state.lastSseEvent = raw;
    const dataLines = extractSseDataLines(raw);
    if (!dataLines.length) return false;
    const data = dataLines.join('\n');
    state.receivedEvents += 1;
    if (data === '[DONE]') {
      state.doneSeen = true;
      // Do not publish success before validating every received tool call.
      state.pendingDoneEvent = {
        raw,
        data,
        payload: null,
        done: true,
        contentDelta: '',
        reasoningDelta: '',
        toolCallDeltas: [],
        finishReason: state.finishReason
      };
      return true;
    }

    const payload = parseEventPayload(data);
    state.lastPayload = payload;
    if (payload?.usage) state.usage = payload.usage;
    const choice = payload?.choices?.[0] || {};
    const delta = choice.delta || choice.message || {};
    const rawContent = textFromContent(delta.content || '');
    const rawReasoning = completionReasoningText({ choices: [{ delta }] });
    const contentDelta = normalizeStreamingTextDelta(rawContent, textState);
    const reasoningDelta = normalizeStreamingTextDelta(rawReasoning, reasoningState);
    const rawToolCalls = Array.isArray(delta.tool_calls)
      ? delta.tool_calls
      : Array.isArray(delta.toolCalls) ? delta.toolCalls : [];

    state.content += contentDelta;
    state.reasoningContent += reasoningDelta;
    const toolCallDeltas = mergeToolDeltas(rawToolCalls);
    state.finishReason = String(choice.finish_reason || choice.finishReason || state.finishReason || '').trim();
    if (state.finishReason) onFinishReason();
    const emittedPayload = incrementalEventPayload(payload, choice, delta, contentDelta, reasoningDelta, textState.mode);
    emitEvent?.({
      raw,
      data: emittedPayload === payload ? data : JSON.stringify(emittedPayload),
      payload: emittedPayload,
      done: false,
      contentDelta,
      reasoningDelta,
      toolCallDeltas,
      finishReason: state.finishReason
    });
    return false;
  }

  function diagnosticToolCalls() {
    return qwenToolParser
      ? [...qwenToolParser.buffers.entries()].map(([index, argumentsText]) => ({
          index, id: qwenToolParser.meta.get(index)?.id || '', name: qwenToolParser.meta.get(index)?.name || '', argumentsText
        }))
      : [...toolCallsByKey.values()].map((call) => ({ index: call.index, id: call.id, name: call.function.name, argumentsText: call.function.arguments }));
  }

  function result(responseInfo, finishReasonInferred) {
    let toolCalls = orderedToolCalls(toolCallsByKey);
    if (qwenToolParser) {
      if (qwenToolParser.hasIncompleteToolCalls()) state.finishReason = 'length';
      toolCalls = qwenToolParser.getCompletedToolCalls().map((call) => ({
        id: String(call.id || `call_qwen_${call.index + 1}`).trim(),
        type: 'function',
        function: {
          name: String(call.name || '').trim(),
          arguments: call.rawArguments
        }
      })).filter((call) => call.function.name);
    }
    const parts = assistantPartsFromMessage(
      { content: state.content, reasoning_content: state.reasoningContent },
      { preserveWhitespace: true }
    );
    return {
      ...responseInfo,
      content: parts.content || (options.reasoningAsContent === false ? '' : parts.reasoning),
      reasoningContent: parts.reasoning,
      toolCalls,
      finishReason: state.finishReason || (finishReasonInferred ? 'tool_calls' : ''),
      finishReasonInferred,
      usage: state.usage,
      payload: state.lastPayload,
      errorText: '',
      doneSeen: state.doneSeen,
      transportMode: 'sse'
    };
  }

  return { state, consumeEvent, completionBlockReason, diagnosticToolCalls, result };
}

module.exports = {
  completionReasoningText, completionContentText, completionFinishReason, completionFromPayload, createSseCompletion
};
