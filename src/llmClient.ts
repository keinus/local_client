const { buildChatCompletionUrls } = require('./modelCatalog');
const { joinBaseUrlAndApiPath, normalizeApiPaths } = require('./apiPaths');
const { buildResponsesBody } = require('./responsesApi');
const { normalizeSystemMessagesAtStart } = require('./openAiMessageTransform');
const { resolveOpenAiModelProfile, shouldUseThinkParam } = require('./openAiModelProfile');
const { transformChatBodyForModel } = require('./openAiModelTransform');
const { formatPrompt } = require('./promptResources');
const { assistantPartsFromMessage, textFromContentValue: textFromContent } = require('./thinkingContent');
const { extractJsonFromText: extractJson } = require('./jsonParsing');
const { contextWindowState, contextWindowTooLargeError } = require('./contextWindow/requestPreflight');
const { prepareUpstreamJsonBody } = require('./ragPromptBudget');
const { consumeUpstreamLlmResponseForTest, getUpstreamLlmClient } = require('./upstreamLlmClient');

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
    apiMode: input.apiMode || runtimeValue(runtime, 'apiMode', 'chat_completions'),
    baseUrl: String(input.baseUrl || runtimeValue(runtime, 'baseUrl', '') || '').trim(),
    token: String(input.token || runtimeValue(runtime, 'token', '') || '').trim(),
    model: String(input.model || runtimeValue(runtime, 'model', '') || '').trim(),
    timeoutMs,
    firstResponseTimeoutMs: input.firstResponseTimeoutMs ?? runtimeValue(runtime, 'firstResponseTimeoutMs', undefined),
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

function canUseModelRuntime(runtime: any = {}) {
  return Boolean(String(runtime.baseUrl || '').trim() && String(runtime.model || '').trim());
}

async function chatCompletion(options: any = {}): Promise<any> {
  const runtime = buildRuntime(options);
  const urls = runtime.apiMode === 'responses'
    ? [joinBaseUrlAndApiPath(runtime.baseUrl, normalizeApiPaths(runtime.apiPaths).upstreamResponsesPath, runtime.apiPaths)].filter(Boolean)
    : buildChatCompletionUrls(runtime.baseUrl, runtime.apiPaths);
  if (!urls.length) throw new Error('upstream_chat_url_missing');

  const body = {
    ...(options.body && typeof options.body === 'object' ? options.body : {}),
    stream: true
  };
  const url = urls[0];
  const modelProfile = options.modelProfile || resolveOpenAiModelProfile(
    body.model || runtime.model,
    { ...runtime.modelMeta, baseUrl: runtime.baseUrl },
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
  const wireBody = runtime.apiMode === 'responses' ? buildResponsesBody(body) : {
    ...body, messages: (body.messages || []).map(message => {
      const { responsesItems, ...rest } = message;
      return rest;
    })
  };
  const prepared = options.disableBodyByteLimit === true
    ? {
        json: JSON.stringify(wireBody),
        bytes: Buffer.byteLength(JSON.stringify(wireBody), 'utf8'),
        maxBytes: 0
      }
    : prepareUpstreamJsonBody(wireBody, runtime.maxBodyBytes ? { maxBytes: runtime.maxBodyBytes } : {});
  options.onAttempt?.(url);
  const timeoutCode = options.timeoutCode || 'llm_request_timeout';
  const overallTimeoutCode = options.overallTimeoutCode || (
    String(timeoutCode).endsWith('_timeout')
      ? String(timeoutCode).replace(/_timeout$/, '_overall_timeout')
      : `${timeoutCode}_overall_timeout`
  );
  const completion = await (options.upstreamClient || getUpstreamLlmClient()).request({
    apiMode: runtime.apiMode,
    url,
    generation: { runtime, body },
    headers: {
      'Content-Type': 'application/json',
      ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {}),
      ...(options.headers && typeof options.headers === 'object' ? options.headers : {})
    },
    body: JSON.parse(prepared.json),
    signal: options.signal,
    idleTimeoutMs: runtime.timeoutMs,
    firstResponseTimeoutMs: runtime.firstResponseTimeoutMs,
    firstResponseTimeoutCode: options.firstResponseTimeoutCode,
    overallTimeoutMs: runtime.overallTimeoutMs,
    timeoutCode,
    overallTimeoutCode,
    transportRetries: options.transportRetries,
    onTransportRetry: options.onTransportRetry,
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
  includeDefaultExtraBody = true,
  generationTaskPolicy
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
    modelMeta: { ...runtime.modelMeta, baseUrl: runtime.baseUrl },
    modelOverrides: runtime.modelOverrides || {},
    includeDefaultExtraBody: includeDefaultExtraBody !== false,
    generationTaskPolicy: generationTaskPolicy || (includeDefaultExtraBody === false ? 'internal-structured-output' : undefined)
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
  onActivity = null,
  useResponseFormat = true,
  stream = false
}) {
  const result = await chatCompletion({
    runtime,
    timeoutCode,
    signal,
    fetchImpl,
    onActivity,
    body: buildChatBody({
      runtime,
      messages,
      temperature,
      responseFormat: useResponseFormat ? { type: 'json_object' } : null,
      stream,
      extraBody: buildJsonExtraBody(runtime, extraBody),
      generationTaskPolicy: 'json-output'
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
        onActivity: options.onActivity,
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
          onActivity: options.onActivity,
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
        includeDefaultExtraBody: options.includeDefaultExtraBody !== false,
        generationTaskPolicy: options.generationTaskPolicy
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
