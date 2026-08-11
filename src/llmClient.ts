const { buildChatCompletionUrls } = require('./modelCatalog');
const { normalizeSystemMessagesAtStart } = require('./openAiMessageTransform');
const { resolveOpenAiModelProfile, shouldUseThinkParam } = require('./openAiModelProfile');
const { transformChatBodyForModel } = require('./openAiModelTransform');
const {
  QwenStreamingToolCallParser,
  createStreamingTextDeltaState,
  isQwenAgenticProfile,
  normalizeStreamingTextDelta
} = require('./qwenAgenticSupport');
const { formatPrompt } = require('./promptResources');
const { assistantPartsFromMessage, textFromContentValue: textFromContent } = require('./thinkingContent');
const { extractJsonFromText: extractJson } = require('./jsonParsing');
const { shiftSseFrames, extractSseDataLines } = require('./sse');
const { contextWindowState, contextWindowTooLargeError } = require('./contextWindow/requestPreflight');
const { prepareUpstreamJsonBody } = require('./ragPromptBudget');
const { consumeUpstreamLlmResponseForTest, getUpstreamLlmClient } = require('./upstreamLlmClient');
const { TextDecoder } = require('node:util');

function completionContentText(payload) {
  const message = payload?.choices?.[0]?.message || {};
  const parts = assistantPartsFromMessage(message, { preserveWhitespace: true });
  return parts.content || textFromContent(payload?.output_text || payload?.response || '');
}

function completionText(payload) {
  const content = completionContentText(payload);
  if (content) return content;
  return completionReasoningText(payload);
}

function completionReasoningText(payload) {
  const message = payload?.choices?.[0]?.message || payload?.choices?.[0]?.delta || {};
  return assistantPartsFromMessage(message, { preserveWhitespace: true }).reasoning;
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
    function: {
      name: '',
      arguments: ''
    }
  };
  const fn = callDelta.function && typeof callDelta.function === 'object' ? callDelta.function : {};
  const nameDelta = String(fn.name || callDelta.name || '');
  const argsDelta = typeof fn.arguments === 'string'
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
      arguments: `${String(existing.function.arguments || '')}${argsDelta}`
    }
  };
  callsByKey.set(key, next);
  return {
    index: next.index,
    id: next.id,
    name: nameDelta || next.function.name,
    argumentsDelta: argsDelta,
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

function isLengthFinishReason(value) {
  const reason = String(value || '').trim().toLowerCase();
  return reason === 'length' || reason === 'max_tokens' || reason === 'token_limit' || reason === 'model_length';
}

function runtimeValue(runtime: any = {}, key, fallback: any = '') {
  return runtime && Object.prototype.hasOwnProperty.call(runtime, key) ? runtime[key] : fallback;
}

function buildRuntime(input: any = {}) {
  const runtime = input.runtime && typeof input.runtime === 'object' ? input.runtime : {};
  const timeoutMs = Number(input.timeoutMs || runtimeValue(runtime, 'timeoutMs', 60000) || 60000);
  return {
    baseUrl: String(input.baseUrl || runtimeValue(runtime, 'baseUrl', '') || '').trim(),
    token: String(input.token || runtimeValue(runtime, 'token', '') || '').trim(),
    model: String(input.model || runtimeValue(runtime, 'model', '') || '').trim(),
    timeoutMs,
    overallTimeoutMs: Number(
      input.overallTimeoutMs ||
        runtimeValue(runtime, 'overallTimeoutMs', 0) ||
        Math.max(30 * 60 * 1000, timeoutMs * 2)
    ),
    maxBodyBytes: Number(
      input.maxBodyBytes ||
        input.upstreamMaxBytes ||
        input.upstream_max_bytes ||
        runtimeValue(runtime, 'maxBodyBytes', 0) ||
        runtimeValue(runtime, 'upstreamMaxBytes', 0) ||
        runtimeValue(runtime, 'upstream_max_bytes', 0) ||
        0
    ),
    modelMeta: input.modelMeta || runtimeValue(runtime, 'modelMeta', {}) || {},
    modelOverrides: input.modelOverrides || runtimeValue(runtime, 'modelOverrides', {}) || {},
    apiPaths: input.apiPaths || runtimeValue(runtime, 'apiPaths', null)
  };
}

function streamTerminationError(content, reasoningContent, finishReason = '') {
  const err: any = new Error('provider_stream_terminated');
  err.code = 'provider_stream_terminated';
  err.partialAssistantText = String(content || '');
  err.partialReasoningText = String(reasoningContent || '');
  err.streamDoneSeen = false;
  err.streamFinishReason = String(finishReason || '');
  return err;
}

function completionFromPayload(payload) {
  return {
    content: completionText(payload),
    reasoningContent: completionReasoningText(payload),
    finishReason: completionFinishReason(payload),
    toolCalls: completionToolCalls(payload)
  };
}

function looksLikeJsonStart(value) {
  const text = String(value || '').replace(/^\uFEFF/, '').trimStart();
  return text.startsWith('{') || text.startsWith('[');
}

async function cancelReader(reader, reason) {
  try {
    await reader?.cancel?.(reason);
  } catch {
    // The stream may already be errored or closed.
  }
}

async function legacyCompletionStreamText(resp, options: any = {}) {
  const contentType = String(resp?.headers?.get?.('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('event-stream')) {
    const payload = await resp.json();
    return completionFromPayload(payload);
  }
  const reader = resp?.body?.getReader?.();
  if (!reader) {
    const payload = await resp.json();
    return completionFromPayload(payload);
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let rawJson = '';
  let mode = contentType.includes('event-stream') ? 'sse' : '';
  let content = '';
  let reasoningContent = '';
  let finishReason = '';
  let doneSeen = false;
  let terminalSeen = false;
  const toolCallsByKey = new Map();
  const qwenAgentic = isQwenAgenticProfile(options.profile);
  const qwenTextState = qwenAgentic ? createStreamingTextDeltaState() : null;
  const qwenReasoningState = qwenAgentic ? createStreamingTextDeltaState() : null;
  const qwenToolParser = qwenAgentic ? new QwenStreamingToolCallParser() : null;
  let qwenToolCalls = [];
  let qwenToolCallsFinalized = false;

  const finalizeQwenToolCalls = () => {
    if (!qwenToolParser || qwenToolCallsFinalized) return;
    if (qwenToolParser.hasIncompleteToolCalls()) finishReason = 'length';
    qwenToolCalls = qwenToolParser.getCompletedToolCalls().map((call) => ({
      id: String(call.id || `call_qwen_${call.index + 1}`).trim(),
      type: 'function',
      function: {
        name: String(call.name || '').trim(),
        arguments: JSON.stringify(call.args || {})
      }
    })).filter((call) => call.function.name);
    qwenToolCallsFinalized = true;
  };

  const consumeEvent = (eventText) => {
    const dataLines = extractSseDataLines(eventText);
    if (!dataLines.length) return false;
    const data = dataLines.join('\n');
    if (data === '[DONE]') {
      doneSeen = true;
      terminalSeen = true;
      return true;
    }
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      const err: any = new Error('invalid_upstream_sse_json');
      err.code = 'invalid_upstream_sse_json';
      throw err;
    }
    const choice = payload?.choices?.[0] || {};
    const delta = choice.delta || choice.message || {};
    const rawDeltaContent = textFromContent(delta.content || '');
    const rawDeltaReasoning = completionReasoningText({ choices: [{ delta }] });
    const deltaContent = qwenAgentic
      ? normalizeStreamingTextDelta(rawDeltaContent, qwenTextState)
      : rawDeltaContent;
    const deltaReasoning = qwenAgentic
      ? normalizeStreamingTextDelta(rawDeltaReasoning, qwenReasoningState)
      : rawDeltaReasoning;
    const deltaToolCalls = Array.isArray(delta.tool_calls)
      ? delta.tool_calls
      : Array.isArray(delta.toolCalls) ? delta.toolCalls : [];
    if (deltaContent) {
      content += deltaContent;
      options.onDelta?.({ delta: deltaContent });
    }
    if (deltaReasoning) {
      reasoningContent += deltaReasoning;
      options.onDelta?.({ reasoning: deltaReasoning });
    }
    for (const callDelta of deltaToolCalls) {
      if (qwenToolParser) {
        const fn = callDelta?.function && typeof callDelta.function === 'object' ? callDelta.function : {};
        const index = Number.isInteger(Number(callDelta?.index)) && Number(callDelta.index) >= 0 ? Number(callDelta.index) : 0;
        const argsDelta = typeof fn.arguments === 'string'
          ? fn.arguments
          : callDelta?.arguments != null
            ? (typeof callDelta.arguments === 'string' ? callDelta.arguments : JSON.stringify(callDelta.arguments))
            : '';
        qwenToolParser.addChunk(index, argsDelta, callDelta?.id, fn.name || callDelta?.name);
        options.onDelta?.({
          toolCallDelta: {
            index,
            id: String(callDelta?.id || '').trim(),
            name: String(fn.name || callDelta?.name || '').trim(),
            argumentsDelta: argsDelta
          }
        });
        continue;
      }
      const merged = mergeToolCallStreamDelta(toolCallsByKey, callDelta);
      if (merged) options.onDelta?.({ toolCallDelta: merged });
    }
    finishReason = String(choice.finish_reason || choice.finishReason || finishReason || '').trim();
    if (finishReason) terminalSeen = true;
    if (qwenToolParser && finishReason) finalizeQwenToolCalls();
    return terminalSeen;
  };

  try {
    readLoop: while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const decoded = decoder.decode(value, { stream: true });
      if (!mode) {
        buffer += decoded;
        const sniffed = buffer.replace(/^\uFEFF/, '').trimStart();
        if (!sniffed) continue;
        mode = looksLikeJsonStart(sniffed) && !sniffed.startsWith('data:') ? 'json' : 'sse';
        if (mode === 'json') {
          rawJson = buffer;
          buffer = '';
          continue;
        }
      } else if (mode === 'json') {
        rawJson += decoded;
        continue;
      } else {
        buffer += decoded;
      }

      const shifted = shiftSseFrames(buffer);
      buffer = shifted.remaining;
      for (const event of shifted.frames) {
        if (consumeEvent(event)) break readLoop;
      }
    }

    if (terminalSeen) {
      await cancelReader(reader, doneSeen ? 'sse_done' : 'sse_finish_reason');
    } else if (mode === 'json') {
      rawJson += decoder.decode();
      const payload = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
      return completionFromPayload(payload);
    } else {
      buffer += decoder.decode();
      const tail = buffer.trim();
      if (tail) consumeEvent(tail);
      if (!terminalSeen) throw streamTerminationError(content, reasoningContent, finishReason);
    }
  } catch (err) {
    await cancelReader(reader, err);
    if (err && typeof err === 'object') {
      if (err.partialAssistantText == null) err.partialAssistantText = String(content || '');
      if (err.partialReasoningText == null) err.partialReasoningText = String(reasoningContent || '');
      if (err.streamDoneSeen == null) err.streamDoneSeen = doneSeen;
      if (err.streamFinishReason == null) err.streamFinishReason = finishReason;
    }
    throw err;
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore release races after cancel/error.
    }
  }
  if (qwenToolParser) finalizeQwenToolCalls();

  const parts = assistantPartsFromMessage({ content, reasoning_content: reasoningContent }, { preserveWhitespace: true });
  return {
    content: parts.content || (options.reasoningAsContent === false ? '' : parts.reasoning),
    reasoningContent: parts.reasoning,
    finishReason,
    toolCalls: qwenToolParser ? qwenToolCalls : orderedToolCalls(toolCallsByKey)
  };
}

async function completionStreamText(resp, options: any = {}) {
  return await consumeUpstreamLlmResponseForTest(resp, {
    profile: options.profile,
    reasoningAsContent: options.reasoningAsContent,
    onActivity: options.onActivity,
    onEvent: (event) => {
      if (event.contentDelta) options.onDelta?.({ delta: event.contentDelta });
      if (event.reasoningDelta) options.onDelta?.({ reasoning: event.reasoningDelta });
      for (const toolCallDelta of event.toolCallDeltas || []) {
        options.onDelta?.({ toolCallDelta });
      }
      options.onEvent?.(event);
    }
  });
}

function responseAbortError(signal, fallbackError = null) {
  if (!signal?.aborted) return fallbackError;
  const reason = String(signal.reason || 'aborted');
  const err: any = new Error(reason);
  err.name = 'AbortError';
  err.code = reason;
  err.reason = reason;
  err.cause = reason;
  const timeoutMs = Number(signal?.timeoutMs || 0);
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) err.timeoutMs = timeoutMs;
  return err;
}

function wrapReaderLifecycle(reader, cleanup, signal, onActivity) {
  if (!reader || typeof reader !== 'object') return reader;
  return new Proxy(reader, {
    get(target, property) {
      if (property === 'read') {
        return async (...args) => {
          try {
            const result = await target.read(...args);
            if (result?.done) cleanup();
            else onActivity?.();
            return result;
          } catch (err) {
            cleanup();
            throw responseAbortError(signal, err);
          }
        };
      }
      if (property === 'cancel') {
        return async (...args) => {
          try {
            return await target.cancel(...args);
          } finally {
            cleanup();
          }
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

function wrapBodyLifecycle(body, cleanup, signal, onActivity) {
  if (!body || typeof body !== 'object') return body;
  return new Proxy(body, {
    get(target, property) {
      if (property === 'getReader') {
        return (...args) => wrapReaderLifecycle(target.getReader(...args), cleanup, signal, onActivity);
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

function wrapResponseLifecycle(resp, cleanup, signal, onActivity) {
  if (!resp || typeof resp !== 'object') {
    cleanup();
    return resp;
  }
  const wrappedBody = wrapBodyLifecycle(resp.body, cleanup, signal, onActivity);
  const consumingMethods = new Set(['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']);
  return new Proxy(resp, {
    get(target, property) {
      if (property === 'body') return wrappedBody;
      const value = Reflect.get(target, property, target);
      if (typeof property === 'string' && consumingMethods.has(property) && typeof value === 'function') {
        return async (...args) => {
          try {
            return await value.apply(target, args);
          } catch (err) {
            throw responseAbortError(signal, err);
          } finally {
            cleanup();
          }
        };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

function canUseModelRuntime(runtime: any = {}) {
  return Boolean(String(runtime.baseUrl || '').trim() && String(runtime.model || '').trim());
}

async function fetchWithTimeoutAndSignal(
  url,
  options: any = {},
  timeoutMs = 60000,
  timeoutCode = 'request_timeout',
  externalSignal,
  fetchImpl = fetch,
  lifecycle: any = {}
) {
  const controller = new AbortController();
  let cleaned = false;
  let timer: any = null;
  let overallTimer: any = null;
  const overallTimeoutMs = Math.max(0, Number(lifecycle.overallTimeoutMs || 0));
  const overallTimeoutCode = String(lifecycle.overallTimeoutCode || `${timeoutCode}_overall`);
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timer);
    clearTimeout(overallTimer);
    externalSignal?.removeEventListener?.('abort', abortByExternal);
  };
  const abort = (reason, triggeredTimeoutMs = 0) => {
    const timeoutLimit = Math.max(0, Number(triggeredTimeoutMs || 0));
    if (timeoutLimit > 0) (controller.signal as any).timeoutMs = timeoutLimit;
    if (!controller.signal.aborted) controller.abort(reason);
    cleanup();
  };
  const abortByExternal = () => {
    abort(externalSignal?.reason || 'aborted');
  };
  const armTimeout = () => {
    if (cleaned || controller.signal.aborted) return;
    clearTimeout(timer);
    const idleTimeoutMs = Math.max(1, Number(timeoutMs || 60000));
    timer = setTimeout(() => abort(timeoutCode, idleTimeoutMs), idleTimeoutMs);
  };
  armTimeout();
  if (overallTimeoutMs > 0) {
    overallTimer = setTimeout(
      () => abort(overallTimeoutCode, overallTimeoutMs),
      overallTimeoutMs
    );
  }

  if (externalSignal?.aborted) {
    abortByExternal();
  } else {
    externalSignal?.addEventListener?.('abort', abortByExternal, { once: true });
  }

  try {
    const resp = await fetchImpl(url, {
      ...options,
      signal: controller.signal,
      timeoutMs,
      timeoutCode
    });
    armTimeout();
    return wrapResponseLifecycle(resp, cleanup, controller.signal, armTimeout);
  } catch (err) {
    cleanup();
    if (controller.signal.aborted) {
      const reason = String(controller.signal.reason || timeoutCode || 'request_timeout');
      const out: any = new Error(reason);
      out.name = 'AbortError';
      out.code = reason;
      out.reason = reason;
      out.cause = reason;
      out.timeoutMs = Math.max(1, Number((controller.signal as any).timeoutMs || timeoutMs || 60000));
      throw out;
    }
    throw err;
  }
}

async function chatCompletion(options: any = {}): Promise<any> {
  const runtime = buildRuntime(options);
  const urls = buildChatCompletionUrls(runtime.baseUrl, runtime.apiPaths);
  if (!urls.length) throw new Error('upstream_chat_url_missing');

  const body = {
    ...(options.body && typeof options.body === 'object' ? options.body : {}),
    stream: true
  };
  const url = urls[0];
  const modelProfile = options.modelProfile || resolveOpenAiModelProfile(
    body.model || runtime.model,
    runtime.modelMeta,
    runtime.modelOverrides
  );
  if (options.skipContextWindowPreflight !== true) {
    const contextState = contextWindowState({
      body,
      model: body.model || runtime.model,
      modelProfile,
      autoCompactThreshold: options.autoCompactThreshold
    });
    if (contextState.hard) throw contextWindowTooLargeError(contextState);
  }
  const prepared = options.disableBodyByteLimit === true
    ? {
        json: JSON.stringify(body),
        bytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
        maxBytes: 0
      }
    : prepareUpstreamJsonBody(body, runtime.maxBodyBytes ? { maxBytes: runtime.maxBodyBytes } : {});
  options.onAttempt?.(url);
  const timeoutCode = options.timeoutCode || 'llm_request_timeout';
  const overallTimeoutCode = options.overallTimeoutCode || (
    String(timeoutCode).endsWith('_timeout')
      ? String(timeoutCode).replace(/_timeout$/, '_overall_timeout')
      : `${timeoutCode}_overall_timeout`
  );
  const completion = await getUpstreamLlmClient().request({
    url,
    headers: {
      'Content-Type': 'application/json',
      ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {}),
      ...(options.headers && typeof options.headers === 'object' ? options.headers : {})
    },
    body: JSON.parse(prepared.json),
    signal: options.signal,
    idleTimeoutMs: runtime.timeoutMs,
    overallTimeoutMs: runtime.overallTimeoutMs,
    timeoutCode,
    overallTimeoutCode,
    profile: modelProfile,
    reasoningAsContent: options.reasoningAsContent,
    onEvent: options.onEvent,
    onActivity: options.onActivity,
    fetchImpl: options.fetchImpl
  });
  return { completion, url };
}

function buildChatBody({
  runtime,
  messages,
  temperature = 0.1,
  responseFormat,
  stream = false,
  extraBody = {},
  includeDefaultExtraBody = true
}: any) {
  const body = {
    model: String(runtime.model || ''),
    stream: Boolean(stream),
    temperature,
    ...(responseFormat ? { response_format: responseFormat } : {}),
    ...(extraBody && typeof extraBody === 'object' ? extraBody : {}),
    messages: normalizeSystemMessagesAtStart(Array.isArray(messages) ? messages : [])
  };
  const transformed = transformChatBodyForModel(body, {
    modelMeta: runtime.modelMeta || {},
    modelOverrides: runtime.modelOverrides || {},
    includeDefaultExtraBody: includeDefaultExtraBody !== false
  });
  if (transformed.body?.response_format && transformed.profile?.capabilities?.structuredOutput === false) {
    delete transformed.body.response_format;
  }
  return transformed.body;
}

function buildJsonExtraBody(runtime: any = {}, extraBody: any = {}) {
  const out = extraBody && typeof extraBody === 'object' ? { ...extraBody } : {};
  if (out.think == null && shouldUseThinkParam(runtime.model, runtime.modelMeta)) {
    out.think = false;
  }
  return out;
}

function createLlmRequestError(code, status, detail, url = '') {
  const err: any = new Error(`${code}:${status}:${String(detail || '').slice(0, 256)}`);
  err.status = status;
  err.detail = String(detail || '');
  err.url = String(url || '');
  return err;
}

function shouldRetryJsonWithoutResponseFormat(status, detail) {
  if (![400, 422].includes(Number(status))) return false;
  const text = String(detail || '').toLowerCase();
  if (!text) return true;
  if (text.includes('model not found') || text.includes('unknown model') || text.includes('does not exist')) {
    return false;
  }
  return [
    'response_format',
    'json_object',
    'json mode',
    'structured output',
    'unsupported',
    'not supported',
    'invalid parameter',
    'invalid request',
    'bad request',
    'extra inputs are not permitted'
  ].some((needle) => text.includes(needle));
}

async function requestJsonPayload({
  runtime,
  messages,
  temperature,
  timeoutCode,
  signal,
  fetchImpl,
  extraBody,
  useResponseFormat = true,
  stream = false
}) {
  const result = await chatCompletion({
    runtime,
    timeoutCode,
    signal,
    fetchImpl,
    body: buildChatBody({
      runtime,
      messages,
      temperature,
      responseFormat: useResponseFormat ? { type: 'json_object' } : null,
      stream,
      extraBody: buildJsonExtraBody(runtime, extraBody)
    })
  });
  const completion = result.completion;
  if (completion.ok) {
    return {
      payload: completion.payload,
      content: completion.content,
      finishReason: completion.finishReason,
      url: result.url
    };
  }
  throw createLlmRequestError(
    'llm_json_request_failed',
    completion.status,
    completion.errorText,
    result.url
  );
}

function jsonContinuationMessages(baseMessages, content, reason) {
  const previous = String(content || '').trim();
  return [
    ...baseMessages,
    {
      role: 'assistant',
      content: previous.slice(-12000)
    },
    {
      role: 'user',
      content: formatPrompt('llm/json-continuation.user.md', {
        reason: String(reason || 'unknown')
      })
    }
  ];
}

async function chatJson(options: any = {}) {
  const runtime = buildRuntime(options);
  if (!canUseModelRuntime(runtime)) throw new Error(options.unavailableCode || 'agentic_analysis_model_unavailable');

  const baseMessages = Array.isArray(options.messages)
    ? options.messages
    : [
        { role: 'system', content: String(options.systemPrompt || '') },
        { role: 'user', content: String(options.userPrompt || '') }
      ];
  const maxContinuations = Math.max(0, Math.min(5, Number(options.maxContinuations ?? 1)));
  let messages = baseMessages;
  let lastContent = '';
  let lastReason = '';
  let useResponseFormat = options.responseFormat !== false;
  let retriedWithoutResponseFormat = false;

  for (let attempt = 0; attempt <= maxContinuations; attempt += 1) {
    let out;
    try {
      out = await requestJsonPayload({
        runtime,
        messages,
        temperature: Number(options.temperature ?? 0.1),
        timeoutCode: options.timeoutCode || 'llm_json_timeout',
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        extraBody: options.extraBody,
        useResponseFormat,
        stream: Boolean(options.stream)
      });
    } catch (err) {
      if (
        useResponseFormat &&
        !retriedWithoutResponseFormat &&
        shouldRetryJsonWithoutResponseFormat(
          err?.status,
          Object.prototype.hasOwnProperty.call(Object(err), 'detail') ? err.detail : err?.message
        )
      ) {
        retriedWithoutResponseFormat = true;
        useResponseFormat = false;
        out = await requestJsonPayload({
          runtime,
          messages,
          temperature: Number(options.temperature ?? 0.1),
          timeoutCode: options.timeoutCode || 'llm_json_timeout',
          signal: options.signal,
          fetchImpl: options.fetchImpl,
          extraBody: options.extraBody,
          useResponseFormat: false,
          stream: Boolean(options.stream)
        });
      } else {
        throw err;
      }
    }
    lastContent = out.content;
    lastReason = out.finishReason;
    const parsed = extractJson(out.content);
    if (parsed && typeof parsed === 'object' && !isLengthFinishReason(out.finishReason)) return parsed;
    if (parsed && typeof parsed === 'object' && attempt >= maxContinuations) return parsed;
    if (attempt >= maxContinuations) break;
    messages = jsonContinuationMessages(baseMessages, out.content, parsed ? out.finishReason : 'invalid_json');
  }

  const suffix = lastContent ? `:${lastContent.slice(0, 256)}` : lastReason ? `:${lastReason}` : '';
  throw new Error(`llm_json_invalid${suffix}`);
}

function textContinuationMessages(baseMessages, accumulated, options: any = {}) {
  const sentinel = String(options.sentinel || '').trim();
  return [
    ...baseMessages,
    {
      role: 'assistant',
      content: String(accumulated || '').slice(-12000)
    },
    {
      role: 'user',
      content: sentinel
        ? formatPrompt('llm/text-continuation-with-sentinel.user.md', { sentinel })
        : formatPrompt('llm/text-continuation.user.md')
    }
  ];
}

async function runPagedText(options: any = {}) {
  const runtime = buildRuntime(options);
  if (!canUseModelRuntime(runtime)) throw new Error(options.unavailableCode || 'llm_model_unavailable');
  const baseMessages = Array.isArray(options.messages)
    ? options.messages
    : [
        { role: 'system', content: String(options.systemPrompt || '') },
        { role: 'user', content: String(options.userPrompt || '') }
      ];
  const maxContinuations = Math.max(0, Math.min(10, Number(options.maxContinuations ?? 3)));
  let messages = baseMessages;
  let text = '';
  let reasoningText = '';
  let finishReason = '';
  let continuationCount = 0;
  const reasoningAsContent = options.reasoningAsContent !== false;

  for (let attempt = 0; attempt <= maxContinuations; attempt += 1) {
    const transformedProfile = transformChatBodyForModel({
      model: String(runtime.model || ''),
      messages,
      stream: true
    }, {
      modelMeta: runtime.modelMeta || {},
      modelOverrides: runtime.modelOverrides || {}
    }).profile;
    const result = await chatCompletion({
      runtime,
      timeoutCode: options.timeoutCode || 'llm_text_timeout',
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      modelProfile: transformedProfile,
      reasoningAsContent,
      onEvent: (event) => {
        if (event.contentDelta) options.onDelta?.({ delta: event.contentDelta });
        if (event.reasoningDelta) options.onDelta?.({ reasoning: event.reasoningDelta });
        for (const toolCallDelta of event.toolCallDeltas || []) {
          options.onDelta?.({ toolCallDelta });
        }
      },
      body: buildChatBody({
        runtime,
        messages,
        temperature: Number(options.temperature ?? 0.2),
        stream: Boolean(options.stream),
        extraBody: options.extraBody,
        includeDefaultExtraBody: options.includeDefaultExtraBody !== false
      })
    });
    const completion = result.completion;
    if (!completion.ok) {
      throw new Error(`llm_text_request_failed:${completion.status}:${String(completion.errorText || '').slice(0, 256)}`);
    }
    let content = String(completion.content || '');
    const reasoningContent = String(completion.reasoningContent || '');
    if (!content && reasoningAsContent) content = reasoningContent;
    finishReason = completion.finishReason;
    text += content;
    if (reasoningContent) reasoningText += reasoningContent;
    if (!isLengthFinishReason(finishReason)) break;
    if (attempt >= maxContinuations) break;
    continuationCount += 1;
    messages = textContinuationMessages(baseMessages, text);
  }

  return { text, reasoningText, finishReason, continuationCount };
}

async function runPagedJson(options: any = {}) {
  const runtime = buildRuntime(options);
  if (!canUseModelRuntime(runtime)) throw new Error(options.unavailableCode || 'llm_model_unavailable');
  const maxPages = Math.max(1, Math.min(20, Number(options.maxPages || 4)));
  const pages = [];
  let cursor = '';
  let continuationCount = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const userPrompt = page === 0
      ? String(options.userPrompt || '')
      : typeof options.continuationUserPrompt === 'function'
        ? String(options.continuationUserPrompt({ cursor, pages }) || '')
        : formatPrompt('llm/paged-json-continuation.user.md', {
            originalPrompt: String(options.userPrompt || ''),
            cursor: cursor || String(page + 1)
          });
    const parsed = await chatJson({
      runtime,
      systemPrompt: options.systemPrompt,
      userPrompt,
      timeoutCode: options.timeoutCode || 'llm_paged_json_timeout',
      temperature: Number(options.temperature ?? 0.1),
      maxContinuations: Number(options.maxContinuations ?? 1),
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      extraBody: options.extraBody
    });
    pages.push(parsed);
    const done = parsed?.done === true || parsed?.hasMore === false || parsed?.has_more === false;
    cursor = String(parsed?.nextCursor || parsed?.next_cursor || parsed?.cursor || '').trim();
    if (done || !cursor) break;
    continuationCount += 1;
  }

  if (typeof options.mergePages === 'function') {
    return options.mergePages(pages, { continuationCount });
  }
  return { pages, continuationCount };
}

module.exports = {
  buildChatBody,
  canUseModelRuntime,
  chatCompletion,
  chatJson,
  completionFinishReason,
  completionStreamText,
  completionText,
  extractJson,
  isLengthFinishReason,
  runPagedJson,
  runPagedText,
  textContinuationMessages
};
