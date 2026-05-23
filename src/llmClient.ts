const { buildChatCompletionUrls } = require('./modelCatalog');
const { normalizeSystemMessagesAtStart } = require('./openAiMessageTransform');
const { shouldUseThinkParam } = require('./openAiModelProfile');
const { transformChatBodyForModel } = require('./openAiModelTransform');
const { formatPrompt } = require('./promptResources');
const { assistantPartsFromMessage } = require('./thinkingContent');
const { TextDecoder } = require('node:util');

function extractJson(text) {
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

function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (part == null) return '';
      if (typeof part === 'string') return part;
      if (typeof part.text === 'string') return part.text;
      if (part.text && typeof part.text.value === 'string') return part.text.value;
      if (typeof part.content === 'string') return part.content;
      if (typeof part.output_text === 'string') return part.output_text;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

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
  return {
    baseUrl: String(input.baseUrl || runtimeValue(runtime, 'baseUrl', '') || '').trim(),
    token: String(input.token || runtimeValue(runtime, 'token', '') || '').trim(),
    model: String(input.model || runtimeValue(runtime, 'model', '') || '').trim(),
    timeoutMs: Number(input.timeoutMs || runtimeValue(runtime, 'timeoutMs', 60000) || 60000),
    modelMeta: input.modelMeta || runtimeValue(runtime, 'modelMeta', {}) || {},
    modelOverrides: input.modelOverrides || runtimeValue(runtime, 'modelOverrides', {}) || {}
  };
}

async function completionStreamText(resp, options: any = {}) {
  const contentType = String(resp?.headers?.get?.('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('event-stream')) {
    const payload = await resp.json();
    return {
      content: completionText(payload),
      reasoningContent: completionReasoningText(payload),
      finishReason: completionFinishReason(payload)
    };
  }
  const reader = resp?.body?.getReader?.();
  if (!reader) {
    const payload = await resp.json();
    return {
      content: completionText(payload),
      reasoningContent: completionReasoningText(payload),
      finishReason: completionFinishReason(payload)
    };
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoningContent = '';
  let finishReason = '';

  const consumeEvent = (eventText) => {
    const dataLines = String(eventText || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (const data of dataLines) {
      if (data === '[DONE]') continue;
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }
      const choice = payload?.choices?.[0] || {};
      const delta = choice.delta || choice.message || {};
      const deltaContent = textFromContent(delta.content || '');
      const deltaReasoning = completionReasoningText({ choices: [{ delta }] });
      if (deltaContent) {
        content += deltaContent;
        options.onDelta?.({ delta: deltaContent });
      }
      if (deltaReasoning) {
        reasoningContent += deltaReasoning;
        options.onDelta?.({ reasoning: deltaReasoning });
      }
      finishReason = String(choice.finish_reason || choice.finishReason || finishReason || '').trim();
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() || '';
    events.forEach(consumeEvent);
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeEvent(buffer);

  const parts = assistantPartsFromMessage({ content, reasoning_content: reasoningContent }, { preserveWhitespace: true });
  return {
    content: parts.content || (options.reasoningAsContent === false ? '' : parts.reasoning),
    reasoningContent: parts.reasoning,
    finishReason
  };
}

function canUseModelRuntime(runtime: any = {}) {
  return Boolean(String(runtime.baseUrl || '').trim() && String(runtime.model || '').trim());
}

async function fetchWithTimeoutAndSignal(url, options: any = {}, timeoutMs = 60000, timeoutCode = 'request_timeout', externalSignal, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeoutCode), Math.max(1, Number(timeoutMs || 60000)));
  const abortByExternal = () => {
    if (!controller.signal.aborted) {
      controller.abort(externalSignal?.reason || 'aborted');
    }
  };

  if (externalSignal?.aborted) {
    abortByExternal();
  } else {
    externalSignal?.addEventListener?.('abort', abortByExternal, { once: true });
  }

  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal
    });
  } catch (err) {
    if (controller.signal.aborted) {
      const reason = String(controller.signal.reason || timeoutCode || 'request_timeout');
      const out = new Error(reason);
      out.name = reason === 'aborted' ? 'AbortError' : err?.name || 'Error';
      throw out;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener?.('abort', abortByExternal);
  }
}

async function chatCompletion(options: any = {}) {
  const runtime = buildRuntime(options);
  const urls = orderChatCompletionUrls(
    buildChatCompletionUrls(runtime.baseUrl),
    runtime.baseUrl,
    options.endpointPreference
  );
  if (!urls.length) throw new Error('upstream_chat_url_missing');

  const body = options.body && typeof options.body === 'object' ? options.body : {};
  let fallbackResp = null;
  let fallbackUrl = '';
  let fallbackText = '';
  for (const url of urls) {
    options.onAttempt?.(url);
    const resp = await fetchWithTimeoutAndSignal(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {}),
          ...(options.headers && typeof options.headers === 'object' ? options.headers : {})
        },
        body: JSON.stringify(body)
      },
      runtime.timeoutMs,
      options.timeoutCode || 'llm_request_timeout',
      options.signal,
      options.fetchImpl || fetch
    );

    if (resp.ok) return { resp, url };
    const shouldReadBodyForFallback =
      resp.status === 404 ||
      resp.status === 405 ||
      shouldTryNextChatCompletionUrl(resp.status, url);
    const detail = shouldReadBodyForFallback ? await resp.text() : null;
    if (resp.status === 404 || resp.status === 405 || shouldTryNextChatCompletionUrl(resp.status, url, detail)) {
      fallbackResp = resp;
      fallbackUrl = url;
      fallbackText = String(detail || '');
      continue;
    }
    return detail == null ? { resp, url } : { resp, url, text: detail };
  }

  if (fallbackResp) return { resp: fallbackResp, url: fallbackUrl, text: fallbackText };
  throw new Error('upstream_chat_bad_response');
}

function pathnameOfUrl(url) {
  try {
    return new URL(String(url || '')).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return String(url || '').replace(/\/+$/, '') || '/';
  }
}

function openAiCompatibleScore(url, baseUrl) {
  const pathname = pathnameOfUrl(url);
  const basePath = pathnameOfUrl(baseUrl);
  const basePrefersApiV1 = basePath === '/api/v1' || basePath.endsWith('/api/v1') || basePath.endsWith('/api/v1/chat/completions');
  if (basePrefersApiV1 && pathname.endsWith('/api/v1/chat/completions')) return 0;
  if (!basePrefersApiV1 && pathname === '/v1/chat/completions') return 0;
  if (!basePrefersApiV1 && pathname.endsWith('/v1/chat/completions') && !pathname.endsWith('/api/v1/chat/completions')) return 1;
  if (pathname.endsWith('/api/v1/chat/completions')) return 2;
  if (pathname.endsWith('/api/chat/completions')) return 3;
  return 4;
}

function originChatCompletionUrl(baseUrl, pathname) {
  try {
    const url = new URL(String(baseUrl || ''));
    return new URL(pathname, url.origin).toString();
  } catch {
    return '';
  }
}

function v1FirstChatCompletionUrls(urls, baseUrl) {
  const directV1 = originChatCompletionUrl(baseUrl, '/v1/chat/completions');
  const out = [];
  const seen = new Set();
  for (const url of [directV1, ...urls]) {
    const value = String(url || '').trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function orderChatCompletionUrls(urls, baseUrl, preference = '') {
  const mode = String(preference || '');
  if (mode === 'v1') return v1FirstChatCompletionUrls(urls, baseUrl);
  if (mode !== 'openai_compatible') return urls;
  return [...urls]
    .map((url, index) => ({ url, index, score: openAiCompatibleScore(url, baseUrl) }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((row) => row.url);
}

function shouldTryNextChatCompletionUrl(status, url, detail = '') {
  if (![400, 500, 502, 503, 504].includes(Number(status))) return false;
  let pathname = '';
  try {
    pathname = new URL(String(url || '')).pathname;
  } catch {
    pathname = String(url || '');
  }
  if (!pathname.endsWith('/api/chat/completions')) return false;
  const text = String(detail || '').toLowerCase();
  if (!text) return true;
  return text.includes('server connection error') || text.includes('connection error');
}

function buildChatBody({ runtime, messages, temperature = 0.1, responseFormat, stream = false, extraBody = {} }: any) {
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
    includeDefaultExtraBody: true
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
  stream = false,
  endpointPreference = ''
}) {
  const result = await chatCompletion({
    runtime,
    timeoutCode,
    signal,
    fetchImpl,
    endpointPreference,
    body: buildChatBody({
      runtime,
      messages,
      temperature,
      responseFormat: useResponseFormat ? { type: 'json_object' } : null,
      stream,
      extraBody: buildJsonExtraBody(runtime, extraBody)
    })
  });
  const resp = result.resp;
  if (resp.ok) {
    if (stream) {
      const streamed = await completionStreamText(resp);
      return {
        payload: null,
        content: streamed.content,
        finishReason: streamed.finishReason,
        url: result.url
      };
    }
    const payload = await resp.json();
    return {
      payload,
      content: completionText(payload),
      finishReason: completionFinishReason(payload),
      url: result.url
    };
  }
  const detail = result.text != null ? String(result.text || '') : await resp.text();
  throw createLlmRequestError('llm_json_request_failed', resp.status, detail, result.url);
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
        stream: Boolean(options.stream),
        endpointPreference: options.endpointPreference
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
          stream: Boolean(options.stream),
          endpointPreference: options.endpointPreference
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
    const result = await chatCompletion({
      runtime,
      timeoutCode: options.timeoutCode || 'llm_text_timeout',
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      endpointPreference: options.endpointPreference,
      body: buildChatBody({
        runtime,
        messages,
        temperature: Number(options.temperature ?? 0.2),
        stream: Boolean(options.stream),
        extraBody: options.extraBody
      })
    });
    if (!result.resp.ok) {
      const detail = result.text != null ? String(result.text || '') : await result.resp.text();
      throw new Error(`llm_text_request_failed:${result.resp.status}:${detail.slice(0, 256)}`);
    }
    let content = '';
    let reasoningContent = '';
    if (options.stream) {
      const completion = await completionStreamText(result.resp, {
        onDelta: options.onDelta,
        reasoningAsContent
      });
      content = completion.content;
      reasoningContent = completion.reasoningContent || '';
      finishReason = completion.finishReason;
    } else {
      const payload = await result.resp.json();
      content = completionContentText(payload);
      reasoningContent = completionReasoningText(payload);
      if (!content && reasoningAsContent) content = reasoningContent;
      finishReason = completionFinishReason(payload);
    }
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
      endpointPreference: options.endpointPreference,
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
  completionText,
  extractJson,
  isLengthFinishReason,
  runPagedJson,
  runPagedText,
  textContinuationMessages
};
