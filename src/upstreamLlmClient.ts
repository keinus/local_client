const { Agent, fetch: undiciFetch } = require('undici');
const { shiftSseFrames, extractSseDataLines } = require('./sse');
const { isPrematureStreamEnd } = require('./llmStreamErrors');
const { isRetryableLlmTransportError, llmTransportErrorMessage } = require('./llmTransportErrors');
const {
  QwenStreamingToolCallParser,
  createStreamingTextDeltaState,
  isQwenAgenticProfile,
  normalizeStreamingTextDelta
} = require('./qwenAgenticSupport');
const { REASONING_FIELDS, assistantPartsFromMessage, textFromContentValue: textFromContent } = require('./thinkingContent');
const { TextDecoder } = require('node:util');
const { consumeResponsesResponse } = require('./responsesApi');
const { attachErrorDiagnostics, safeDiagnosticValue } = require('./errorDiagnostics');

const FINISH_GRACE_MS = 250;
const FINISH_GRACE_EXPIRED = Symbol('finish_grace_expired');

function createAbortError(reason: any = 'aborted', timeoutMs = 0) {
  const code = String(reason || 'aborted');
  const error: any = new Error(code);
  error.name = 'AbortError';
  error.code = code;
  error.reason = code;
  error.cause = code;
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) error.timeoutMs = timeoutMs;
  return error;
}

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

function streamTerminationError(content, reasoningContent, finishReason = '') {
  const error: any = new Error('provider_stream_terminated');
  error.code = 'provider_stream_terminated';
  error.partialAssistantText = String(content || '');
  error.partialReasoningText = String(reasoningContent || '');
  error.streamDoneSeen = false;
  error.streamFinishReason = String(finishReason || '');
  return error;
}

function looksLikeJsonStart(value) {
  const text = String(value || '').replace(/^\uFEFF/, '').trimStart();
  return text.startsWith('{') || text.startsWith('[');
}

async function readResponseText(response, onActivity) {
  const reader = response?.body?.getReader?.();
  if (!reader) return await response.text();
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      onActivity?.();
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore release races after cancellation or stream errors.
    }
  }
}

function parseJsonBody(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return null;
  return JSON.parse(text);
}

async function consumeUpstreamLlmResponse(response, options: any = {}) {
  const status = Number(response?.status || 0);
  const ok = response?.ok === true;
  const contentType = String(response?.headers?.get?.('content-type') || '').toLowerCase();

  if (!ok) {
    options.onResponseStarted?.();
    const errorText = await readResponseText(response, options.onActivity);
    let payload = null;
    try {
      payload = parseJsonBody(errorText);
    } catch {
      // Preserve non-JSON upstream error text.
    }
    return {
      status,
      ok,
      headers: response?.headers,
      content: '',
      reasoningContent: '',
      toolCalls: [],
      finishReason: '',
      usage: null,
      payload,
      errorText,
      doneSeen: false,
      transportMode: contentType.includes('event-stream') ? 'sse' : 'json'
    };
  }

  if (options.apiMode === 'responses') return await consumeResponsesResponse(response, options);

  const reader = response?.body?.getReader?.();
  if (!reader) {
    const payload = await response.json();
    options.onResponseStarted?.();
    return {
      status,
      ok,
      headers: response?.headers,
      ...completionFromPayload(payload, options),
      payload,
      errorText: '',
      doneSeen: false,
      transportMode: 'json'
    };
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let rawJson = '';
  let mode = contentType.includes('event-stream') ? 'sse' : contentType.includes('json') ? 'json' : '';
  let content = '';
  let reasoningContent = '';
  let finishReason = '';
  let finishReasonInferred = false;
  let doneSeen = false;
  let finishedWithoutDone = false;
  let finishTimer: any = null;
  let finishWait: Promise<any> | null = null;
  let pendingRead: Promise<any> | null = null;
  let pendingDoneEvent: any = null;
  let usage = null;
  let lastPayload = null;
  const streamStartedAt = Date.now();
  let lastChunkAt = 0;
  let firstChunkAt = 0;
  let receivedBytes = 0;
  let receivedChunks = 0;
  let receivedEvents = 0;
  let lastSseEvent = '';
  let consumerPhase = 'response_body_read';
  let decoderFlushed = false;
  let eofRecovery: any = null;
  const toolCallsByKey = new Map();
  const qwenAgentic = isQwenAgenticProfile(options.profile);
  const textState = createStreamingTextDeltaState(options.profile?.options?.streamTextMode);
  const reasoningState = createStreamingTextDeltaState(options.profile?.options?.streamTextMode);
  const qwenToolParser = qwenAgentic ? new QwenStreamingToolCallParser() : null;

  const canConsumeSseTail = (raw) => raw.split(/\r?\n/).every((line) => !line.trim() || line.startsWith(':') || /^(data|event|id|retry):/.test(line)) && extractSseDataLines(raw).length > 0;

  const sseCompletionBlockReason = (allowToolEof = false, requireValidArguments = true) => {
    if (options.signal?.aborted) return 'signal_aborted';
    if (Number(options.choiceCount || 1) !== 1) return 'multiple_choices';
    // A partial SSE frame may still contain an error or more tool arguments.
    if (buffer.split(/\r?\n/).some((line) => line.trim() && !line.startsWith(':'))) return 'unconsumed_sse_tail';
    // Explicit output limits go to Agentic's truncation recovery, which never
    // executes the partial batch. Recovery without a terminal signal is strict.
    if (!requireValidArguments && finishReason === 'length') return '';
    const calls = qwenToolParser
      ? [...qwenToolParser.buffers.entries()].map(([index, args]) => ({ name: qwenToolParser.meta.get(index)?.name, arguments: args }))
      : [...toolCallsByKey.values()].map((call) => call.function);
    if (['tool_calls', 'function_call'].includes(finishReason) && !calls.length) return 'incomplete_tool_arguments';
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
    if (!finishReason && !doneSeen && !(allowToolEof && calls.length)) return 'missing_completion_signal';
    return '';
  };

  const consumeEvent = (raw, emitEvent = options.onEvent) => {
    consumerPhase = 'sse_event_parse';
    lastSseEvent = raw;
    const dataLines = extractSseDataLines(raw);
    if (!dataLines.length) return false;
    const data = dataLines.join('\n');
    receivedEvents += 1;
    if (data === '[DONE]') {
      doneSeen = true;
      // Do not publish success before validating every received tool call.
      pendingDoneEvent = {
        raw,
        data,
        payload: null,
        done: true,
        contentDelta: '',
        reasoningDelta: '',
        toolCallDeltas: [],
        finishReason
      };
      return true;
    }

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
    lastPayload = payload;
    if (payload?.usage) usage = payload.usage;
    const choice = payload?.choices?.[0] || {};
    const delta = choice.delta || choice.message || {};
    const rawContent = textFromContent(delta.content || '');
    const rawReasoning = completionReasoningText({ choices: [{ delta }] });
    const contentDelta = normalizeStreamingTextDelta(rawContent, textState);
    const reasoningDelta = normalizeStreamingTextDelta(rawReasoning, reasoningState);
    const rawToolCalls = Array.isArray(delta.tool_calls)
      ? delta.tool_calls
      : Array.isArray(delta.toolCalls) ? delta.toolCalls : [];
    const toolCallDeltas = [];

    content += contentDelta;
    reasoningContent += reasoningDelta;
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
    finishReason = String(choice.finish_reason || choice.finishReason || finishReason || '').trim();
    if (finishReason && !finishWait && Number(options.choiceCount || 1) === 1) {
      // Finish-only servers may stay open sending heartbeats. Partial events
      // and requested usage still wait on the normal request deadline.
      finishWait = new Promise((resolve) => {
        finishTimer = setTimeout(() => resolve(FINISH_GRACE_EXPIRED), FINISH_GRACE_MS);
      });
    }
    let emittedPayload = payload;
    if (textState.mode === 'cumulative' && payload?.choices?.length) {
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
    emitEvent?.({
      raw,
      data: emittedPayload === payload ? data : JSON.stringify(emittedPayload),
      payload: emittedPayload,
      done: false,
      contentDelta,
      reasoningDelta,
      toolCallDeltas,
      finishReason
    });
    return false;
  };

  try {
    readLoop: while (true) {
      let next;
      try {
        consumerPhase = 'response_body_read';
        pendingRead ||= reader.read();
        next = finishWait ? await Promise.race([pendingRead, finishWait]) : await pendingRead;
      } catch (error) {
        if (!isPrematureStreamEnd(error) || options.signal?.aborted || mode !== 'sse' || Number(options.choiceCount || 1) !== 1) throw error;
        eofRecovery = { trigger: 'read_error', bufferedCharactersBefore: buffer.length, tailConsumed: false, outcome: 'checking' };
        buffer += decoder.decode();
        decoderFlushed = true;
        // Each successful read already removed all blank-line-delimited frames.
        // At EOF, accept a complete final event without its blank line, just as
        // on normal EOF. Never invent missing JSON or treat an unknown field
        // fragment (e.g. "da") as an empty tail.
        let tailEvent = null;
        try {
          if (canConsumeSseTail(buffer)) {
            // Hold the terminal event until all buffered tool calls validate.
            consumeEvent(buffer, (event) => { tailEvent = event; });
            buffer = '';
            eofRecovery.tailConsumed = true;
          }
        } catch (tailError) {
          consumerPhase = 'sse_eof_tail_parse';
          eofRecovery.outcome = tailError?.code === 'invalid_upstream_sse_json' ? 'invalid_sse_tail' : 'tail_event_error';
          // Keep the original HTTP parser cause when the buffered JSON is cut.
          if (tailError?.code === 'invalid_upstream_sse_json') throw error;
          // An explicit provider/callback error must still fail after parsing.
          if (tailError instanceof Error && !tailError.cause) {
            try { tailError.cause = error; } catch { /* Preserve immutable callback errors. */ }
          }
          throw tailError;
        }
        consumerPhase = 'sse_eof_validation';
        eofRecovery.outcome = sseCompletionBlockReason(true) || 'recovered';
        if (eofRecovery.outcome !== 'recovered') throw error;
        finishReasonInferred = !finishReason && !doneSeen;
        try {
          if (tailEvent) options.onEvent?.(tailEvent);
        } catch (callbackError) {
          consumerPhase = 'sse_eof_event_emit';
          eofRecovery.outcome = 'tail_event_error';
          throw callbackError;
        }
        if (options.signal?.aborted) {
          eofRecovery.outcome = 'signal_aborted';
          throw error;
        }
        finishedWithoutDone = !doneSeen;
        break;
      }
      if (next === FINISH_GRACE_EXPIRED) {
        const blocked = sseCompletionBlockReason();
        if (blocked === 'unconsumed_sse_tail' || (!blocked && options.includeUsage === true && !usage)) {
          clearTimeout(finishTimer);
          finishWait = null;
          // Reuse the pending read: issuing another would lose its bytes.
          continue;
        }
        if (blocked) throw streamTerminationError(content, reasoningContent, finishReason);
        finishedWithoutDone = true;
        break;
      }
      pendingRead = null;
      const { value, done } = next;
      if (done) break;
      receivedChunks += 1;
      receivedBytes += Number(value?.byteLength || 0);
      lastChunkAt = Date.now();
      if (!firstChunkAt) firstChunkAt = lastChunkAt;
      options.onActivity?.();
      const decoded = decoder.decode(value, { stream: true });
      if (!mode) {
        buffer += decoded;
        const sniffed = buffer.replace(/^\uFEFF/, '').trimStart();
        if (!sniffed) continue;
        mode = looksLikeJsonStart(sniffed) && !sniffed.startsWith('data:') ? 'json' : 'sse';
        if (mode === 'json') {
          options.onResponseStarted?.();
          rawJson = buffer;
          buffer = '';
          continue;
        }
      } else if (mode === 'json') {
        if (decoded.trim()) options.onResponseStarted?.();
        rawJson += decoded;
        continue;
      } else {
        buffer += decoded;
      }

      const shifted = shiftSseFrames(buffer);
      buffer = shifted.remaining;
      for (const frame of shifted.frames) {
        if (consumeEvent(frame)) break readLoop;
      }
    }

    if (doneSeen || finishedWithoutDone) {
      try {
        await reader.cancel?.(doneSeen ? 'sse_done' : 'sse_finish');
      } catch (error) {
        if (options.signal?.aborted || !isPrematureStreamEnd(error)) throw error;
      }
    }
    const decodedTail = decoderFlushed ? '' : decoder.decode();
    const bufferedCharactersBefore = buffer.length + decodedTail.length;
    if (mode === 'json') {
      rawJson += decodedTail;
      const payload = parseJsonBody(rawJson);
      return {
        status,
        ok,
        headers: response?.headers,
        ...completionFromPayload(payload, options),
        payload,
        errorText: '',
        doneSeen: false,
        transportMode: 'json'
      };
    }

    if (!doneSeen) {
      buffer += decodedTail;
      const shifted = shiftSseFrames(buffer);
      buffer = shifted.remaining;
      for (const frame of shifted.frames) consumeEvent(frame);
      if (canConsumeSseTail(buffer)) {
        consumeEvent(buffer);
        buffer = '';
      }
    }
    if (Number(options.choiceCount || 1) === 1 || (!doneSeen && !finishReason)) {
      consumerPhase = 'sse_eof_validation';
      const hasCompletionSignal = doneSeen || Boolean(finishReason);
      const blocked = sseCompletionBlockReason(true, !hasCompletionSignal);
      eofRecovery ||= {
        trigger: doneSeen ? 'done' : 'body_end', bufferedCharactersBefore,
        tailConsumed: bufferedCharactersBefore > 0 && !buffer,
        outcome: blocked || 'recovered'
      };
      if (blocked) throw streamTerminationError(content, reasoningContent, finishReason);
      if (!hasCompletionSignal) finishReasonInferred = true;
    }
    if (pendingDoneEvent) options.onEvent?.(pendingDoneEvent);
  } catch (error) {
    if (error && typeof error === 'object') {
      if (error.partialAssistantText == null) error.partialAssistantText = String(content || '');
      if (error.partialReasoningText == null) error.partialReasoningText = String(reasoningContent || '');
      if (error.streamDoneSeen == null) error.streamDoneSeen = doneSeen;
      if (error.streamFinishReason == null) error.streamFinishReason = finishReason;
    }
    const calls = qwenToolParser
      ? [...qwenToolParser.buffers.entries()].map(([index, argumentsText]) => ({
          index, id: qwenToolParser.meta.get(index)?.id || '', name: qwenToolParser.meta.get(index)?.name || '', argumentsText
        }))
      : [...toolCallsByKey.values()].map((call) => ({ index: call.index, id: call.id, name: call.function.name, argumentsText: call.function.arguments }));
    throw attachErrorDiagnostics(error, {
      currentFunction: 'consumeUpstreamLlmResponse', sourceFile: 'src/upstreamLlmClient.ts', phase: consumerPhase,
      transport: {
        mode: mode || 'unknown', httpStatus: status, contentType,
        receivedBytes, receivedChunks, receivedEvents, bufferedCharacters: buffer.length,
        ...(eofRecovery ? { eofRecovery: { ...eofRecovery, bufferedCharactersAfter: buffer.length } } : {}),
        contentCharacters: content.length, reasoningCharacters: reasoningContent.length,
        firstChunkAt: firstChunkAt ? new Date(firstChunkAt).toISOString() : null,
        lastChunkAt: lastChunkAt ? new Date(lastChunkAt).toISOString() : null,
        streamElapsedMs: Date.now() - streamStartedAt,
        lastChunkAgoMs: lastChunkAt ? Date.now() - lastChunkAt : null,
        finishReason, finishReasonInferred, doneSeen, signalAborted: Boolean(options.signal?.aborted),
        toolCalls: calls.slice(0, 32).map(({ argumentsText, ...call }) => {
          let argumentsComplete = false;
          try { const args = JSON.parse(argumentsText); argumentsComplete = Boolean(args && typeof args === 'object' && !Array.isArray(args)); } catch { /* Incomplete JSON is diagnostic evidence. */ }
          return { ...call, argumentsCharacters: String(argumentsText || '').length, argumentsComplete };
        }),
        responseAssembly: safeDiagnosticValue({
          contentCharacters: content.length,
          reasoningCharacters: reasoningContent.length,
          rawJsonCharacters: rawJson.length,
          unparsedBufferCharacters: buffer.length,
          lastSseEventCharacters: lastSseEvent.length,
          toolCallCount: calls.length,
          content,
          reasoningContent,
          toolCalls: calls.map(({ argumentsText, ...call }) => ({ ...call, argumentsText })),
          unparsedBuffer: buffer,
          rawJson,
          lastSseEvent
        }, { maxChars: 32000 })
      }
    });
  } finally {
    clearTimeout(finishTimer);
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore release races after cancellation or stream errors.
    }
  }

  let toolCalls = orderedToolCalls(toolCallsByKey);
  if (qwenToolParser) {
    if (qwenToolParser.hasIncompleteToolCalls()) finishReason = 'length';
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
    { content, reasoning_content: reasoningContent },
    { preserveWhitespace: true }
  );
  return {
    status,
    ok,
    headers: response?.headers,
    content: parts.content || (options.reasoningAsContent === false ? '' : parts.reasoning),
    reasoningContent: parts.reasoning,
    toolCalls,
    finishReason: finishReason || (finishReasonInferred ? 'tool_calls' : ''),
    finishReasonInferred,
    usage,
    payload: lastPayload,
    errorText: '',
    doneSeen,
    transportMode: 'sse'
  };
}

async function execute(options: any, dependencies: any) {
  const requestStartedAt = Date.now();
  let lastActivityAt = requestStartedAt;
  let attemptNumber = 0;
  let requestPhase = 'request_setup';
  let responseMetadata: any = {};
  let requestBytes = 0;
  const externalSignal = options.signal;
  const timeoutCode = String(options.timeoutCode || 'llm_request_timeout');
  const idleTimeoutMs = Math.max(1, Number(options.idleTimeoutMs || 60000));
  // Opt-in first-response deadline. Legacy callers keep their header/chunk idle
  // behavior. HTTP headers, SSE roles and keepalives do not finish this phase.
  const firstResponseTimeoutMs = options.firstResponseTimeoutMs == null ? 0 : Number(options.firstResponseTimeoutMs);
  if (!Number.isFinite(firstResponseTimeoutMs) || firstResponseTimeoutMs < 0 || firstResponseTimeoutMs > 2147483647) {
    throw new Error('invalid_first_response_timeout');
  }
  const overallTimeoutMs = Math.max(
    1,
    Number(options.overallTimeoutMs || Math.max(30 * 60 * 1000, idleTimeoutMs * 2))
  );
  const firstResponseTimeoutCode = String(options.firstResponseTimeoutCode || (
    timeoutCode.endsWith('_timeout') ? timeoutCode.replace(/_timeout$/, '_first_response_timeout') : `${timeoutCode}_first_response_timeout`
  ));
  const overallTimeoutCode = String(options.overallTimeoutCode || (
    timeoutCode.endsWith('_timeout')
      ? timeoutCode.replace(/_timeout$/, '_overall_timeout')
      : `${timeoutCode}_overall_timeout`
  ));
  const requestedRetries = Number(options.transportRetries ?? 2);
  const maxTransportRetries = Number.isFinite(requestedRetries) ? Math.max(0, Math.min(2, Math.floor(requestedRetries))) : 2;
  let dispatcher: any = null;
  const controller = new AbortController();
  let idleTimer: any = null;
  let firstResponseTimer: any = null;
  let overallTimer: any = null;
  let cleaned = false;
  let responseHeadersAt = 0, firstBodyAt = 0, firstResponseAt = 0;
  const timing = () => ({
    elapsedMs: Date.now() - requestStartedAt,
    responseHeadersMs: responseHeadersAt ? responseHeadersAt - requestStartedAt : null,
    firstBodyMs: firstBodyAt ? firstBodyAt - requestStartedAt : null,
    firstResponseMs: firstResponseAt ? firstResponseAt - requestStartedAt : null,
    lastActivityAgoMs: Date.now() - lastActivityAt,
    firstResponseTimeoutMs: firstResponseTimeoutMs || null, idleTimeoutMs, overallTimeoutMs
  });

  const abortWith = (reason, timeoutMs = 0) => {
    if (controller.signal.aborted) return;
    const error = createAbortError(reason, timeoutMs);
    (controller.signal as any).timeoutMs = timeoutMs;
    controller.abort(error);
  };
  const armIdleTimeout = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => abortWith(timeoutCode, idleTimeoutMs), idleTimeoutMs);
  };
  const onActivity = () => {
    lastActivityAt = Date.now();
    if (!firstResponseTimeoutMs || firstResponseAt) armIdleTimeout();
    options.onActivity?.();
  };
  const onResponseStarted = () => {
    if (firstResponseAt) return;
    firstResponseAt = Date.now();
    clearTimeout(firstResponseTimer);
    // Start stream-idle timing only when model output (or a JSON body) begins.
    if (firstResponseTimeoutMs) armIdleTimeout();
  };
  const abortByExternal = () => abortWith(externalSignal?.reason || 'aborted');
  const releaseDispatcher = async (error: any = null) => {
    if (!dispatcher) return;
    try {
      if (error) await dispatcher.destroy?.(error);
      else await dispatcher.close?.();
    } finally {
      dispatcher = null;
    }
  };
  const cleanup = async (error: any = null) => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(idleTimer);
    clearTimeout(firstResponseTimer);
    clearTimeout(overallTimer);
    externalSignal?.removeEventListener?.('abort', abortByExternal);
    await releaseDispatcher(error);
  };
  const waitForRetry = (delayMs) => new Promise<void>((resolve, reject) => {
    const finish = () => { controller.signal.removeEventListener('abort', cancel); resolve(); };
    const timer = setTimeout(finish, delayMs);
    const cancel = () => {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', cancel);
      reject(controller.signal.reason);
    };
    controller.signal.addEventListener('abort', cancel, { once: true });
    if (controller.signal.aborted) cancel();
  });

  if (externalSignal?.aborted) abortByExternal();
  else externalSignal?.addEventListener?.('abort', abortByExternal, { once: true });
  if (firstResponseTimeoutMs) firstResponseTimer = setTimeout(() => abortWith(firstResponseTimeoutCode, firstResponseTimeoutMs), firstResponseTimeoutMs);
  else armIdleTimeout();
  overallTimer = setTimeout(() => abortWith(overallTimeoutCode, overallTimeoutMs), overallTimeoutMs);

  try {
    const body = {
      ...(options.body && typeof options.body === 'object' ? options.body : {}),
      stream: true
    };
    const bodyJson = JSON.stringify(body);
    requestBytes = Buffer.byteLength(bodyJson, 'utf8');
    for (let attempt = 0; ; attempt += 1) {
      attemptNumber = attempt + 1;
      if (controller.signal.aborted) throw controller.signal.reason;
      dispatcher = new dependencies.AgentCtor({
        bodyTimeout: 0,
        headersTimeout: 0,
        pipelining: 0
      });
      let emittedEvent = false;
      let receivedCompletion = false;
      let responseStatus = 0;
      try {
        requestPhase = 'http_request';
        responseMetadata = {};
        const response = await dependencies.fetchImpl(String(options.url || ''), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(options.headers && typeof options.headers === 'object' ? options.headers : {}),
            Connection: 'close'
          },
          body: bodyJson,
          signal: controller.signal,
          dispatcher
        });
        responseStatus = Number(response.status || 0);
        responseHeadersAt = Date.now();
        responseMetadata = { httpStatus: responseStatus };
        for (const header of ['content-type', 'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'server', 'x-request-id', 'request-id']) {
          const value = response.headers?.get?.(header);
          if (value != null) responseMetadata[header] = value;
        }
        requestPhase = 'response_body';
        onActivity();
        const result = await consumeUpstreamLlmResponse(response, {
          apiMode: options.apiMode,
          profile: options.profile,
          reasoningAsContent: options.reasoningAsContent,
          onEvent: (event) => {
            emittedEvent = true;
            if (event.contentDelta || event.reasoningDelta || event.toolCallDeltas?.length || event.finishReason || event.done) onResponseStarted();
            options.onEvent?.(event);
          },
          onResponseStarted,
          onActivity: () => {if (!firstBodyAt) firstBodyAt = Date.now(); onActivity();},
          signal: controller.signal,
          choiceCount: options.body?.n,
          includeUsage: options.body?.stream_options?.include_usage === true
        });
        receivedCompletion = true;
        requestPhase = 'connection_cleanup';
        await cleanup();
        return {...result, timing: timing()};
      } catch (error) {
        if (controller.signal.aborted || emittedEvent || receivedCompletion || responseStatus >= 400 ||
            attempt >= maxTransportRetries || !isRetryableLlmTransportError(error)) throw error;
        // Dispose the failed connection before retrying inside the same queue
        // slot. Keep the original idle/overall deadlines and request body.
        await releaseDispatcher(error);
        const delayMs = 250 * (attempt + 1);
        options.onTransportRetry?.({ attempt: attempt + 1, delayMs, error });
        await waitForRetry(delayMs);
      }
    }
  } catch (error) {
    const out = controller.signal.aborted
      ? createAbortError(
          (controller.signal.reason as any)?.code || (controller.signal.reason as any)?.message || controller.signal.reason,
          Number((controller.signal as any).timeoutMs || 0)
        )
      : error;
    if (out !== error && error?.errorDetails) out.errorDetails = error.errorDetails;
    try {
      await cleanup(out);
    } catch {
      // Keep the request failure as the public error.
    }
    if (out instanceof Error && !controller.signal.aborted && /^(fetch failed|terminated)$/i.test(out.message)) {
      out.message = llmTransportErrorMessage(out);
    }
    throw attachErrorDiagnostics(out, {
      currentFunction: 'execute', sourceFile: 'src/upstreamLlmClient.ts', phase: requestPhase,
      requestId: options.requestId || '', model: options.body?.model || '',
      transport: {
        url: String(options.url || ''), method: 'POST', requestedStream: true,
        requestStartedAt: new Date(requestStartedAt).toISOString(), elapsedMs: Date.now() - requestStartedAt,
        lastActivityAgoMs: Date.now() - lastActivityAt, idleTimeoutMs, overallTimeoutMs,
        ...timing(), deadlinePhase: firstResponseTimeoutMs && !firstResponseAt ? 'first_response' : 'stream_idle',
        attemptNumber, maxTransportRetries,
        requestBytes,
        messageCount: Array.isArray(options.body?.messages) ? options.body.messages.length : 0,
        toolNames: (Array.isArray(options.body?.tools) ? options.body.tools : []).map((tool) => tool?.function?.name || tool?.name || '').slice(0, 32),
        maxOutputTokens: options.body?.max_completion_tokens ?? options.body?.max_tokens ?? null,
        response: responseMetadata,
        signalAborted: controller.signal.aborted
      }
    });
  } finally {
    if (!cleaned) await cleanup(controller.signal.aborted ? controller.signal.reason : null);
  }
}

function createUpstreamLlmClient(dependencies: any = {}) {
  const fetchImpl = dependencies.fetchImpl || undiciFetch;
  const AgentCtor = dependencies.AgentCtor || Agent;
  const queue: any[] = [];
  let active: any = null;
  let sequence = 0;

  const drain = () => {
    if (active) return;
    while (queue.length) {
      const entry = queue.shift();
      if (entry.signal?.aborted) {
        entry.cleanupQueuedAbort();
        entry.reject(createAbortError(entry.signal.reason));
        continue;
      }
      active = entry;
      entry.cleanupQueuedAbort();
      Promise.resolve().then(() => dependencies.executeRequest
        ? dependencies.executeRequest(entry.options)
        : execute(entry.options, { fetchImpl: entry.options.fetchImpl || fetchImpl, AgentCtor }))
        .then(entry.resolve, entry.reject)
        .finally(() => {
          active = null;
          queueMicrotask(drain);
        });
      return;
    }
  };

  const request = (options: any = {}) => new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal?.aborted) {
      reject(createAbortError(signal.reason));
      return;
    }
    const requestId = `upstream_llm_${++sequence}`;
    let entry: any;
    const abortQueued = () => {
      const index = queue.indexOf(entry);
      if (index < 0) return;
      queue.splice(index, 1);
      entry.cleanupQueuedAbort();
      reject(createAbortError(signal?.reason));
    };
    entry = {
      requestId,
      options: { ...options, requestId },
      signal,
      resolve,
      reject,
      cleanupQueuedAbort: () => signal?.removeEventListener?.('abort', abortQueued)
    };
    signal?.addEventListener?.('abort', abortQueued, { once: true });
    queue.push(entry);
    drain();
  });

  return {
    request,
    snapshot: () => ({
      active: Boolean(active),
      activeRequestId: String(active?.requestId || ''),
      queued: queue.length,
      sequence
    })
  };
}

let upstreamLlmClient = createUpstreamLlmClient();

function installUpstreamLlmTransport(executeRequest) {
  upstreamLlmClient = createUpstreamLlmClient({ executeRequest });
}

function getUpstreamLlmClient() {
  return upstreamLlmClient;
}

async function consumeUpstreamLlmResponseForTest(response, options: any = {}) {
  return await consumeUpstreamLlmResponse(response, options);
}

module.exports = {
  consumeUpstreamLlmResponseForTest,
  createAbortError,
  createUpstreamLlmClient,
  installUpstreamLlmTransport,
  getUpstreamLlmClient
};
