const { normalizeDesktopChatRequest, personalSystemMessage } = require('./chatRequestPolicy');
const { createChatResponse } = require('./chatResponse');
const crypto = require('node:crypto');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { buildContextPackage, injectAfterFirstSystem } = require('./contextAssembler');
const { fitChatBodyToByteBudget, normalizeUpstreamMaxBudget, prepareUpstreamJsonBody } = require('./ragPromptBudget');
const { fitRagBodyToContextWindow, forwardChatBody } = require('./ragContextBudget');
const { createContinuationSentinel, shouldUseContinuationProtocol, withContinuationProtocolMessages } = require('./chatContinuation');
const { compactHitsForContext, normalizeCompactionSettings } = require('./contextCompactor');
const { normalizeError } = require('./errors');
const { installEmbeddingHost } = require('./embeddingHost');
const { installWikiSearchProjectionHost } = require('./wikiSearchProjectionHost');
const { buildChatCompletionUrls } = require('./modelCatalog');
const { normalizeApiPaths } = require('./apiPaths');
const { completionFinishReason, isLengthFinishReason, textContinuationMessages } = require('./llmClient');
const { resolveOpenAiModelProfile } = require('./openAiModelProfile');
const { transformChatBodyForModel } = require('./openAiModelTransform');
const { getUpstreamLlmClient } = require('./upstreamLlmClient');
const { llmTransportErrorMessage } = require('./llmTransportErrors');
const { shiftSseFrames } = require('./sse');
const { contextWindowState, contextWindowTooLargeError, traceForContextWindow } = require('./contextWindow/requestPreflight');
const { sanitizeChatAttachmentMetadata } = require('./attachmentStore');
const { assistantPartsFromMessage, textFromTextPartsOnly } = require('./thinkingContent');
const { createTurnHistory, reasoningMetadata } = require('./chat/turnHistory');
const { compactLogField, summarizeRagHit, summarizeRagTrace, ragTraceHeaderValue, compactRagTraceForHeader } = require('./chat/ragDiagnostics');
const { prepareAgenticChatWorkspace, runAgenticChat, compactAgenticEvent, agenticEventLogLabel, logAgenticRecoveryDetail } = require('./chat/agenticCompatibility');
const {
  jsonError, writeJson, writeSseHeaders, startSseHeartbeat, createChunk, cryptoRandomId,
  completionPayloadWithText, reasoningTextFromDelta, visibleDeltaText
} = require('./chat/responseOutput');
const { formatPrompt } = require('./promptResources');
const { buildRagResult } = require('./workers/ragWorker');
const { runRagWorkerOnce: runRagWorkerOnceBase } = require('./ragWorkerRunner');
const { addRagPreparationTimings, prepareRag } = require('./ragPreparationService');
const { parseJsonSafe, extractJsonObjectFromText } = require('./jsonParsing');

const MAX_CHAT_CONTINUATIONS = 3;
const MAX_RAG_DOC_TOP_K = 100;
const MAX_EMPTY_CHAT_RETRIES = 2;
const MAX_CHAT_IMAGE_PARTS = 4;
const MAX_CHAT_IMAGE_DATA_URL_CHARS = 3 * 1024 * 1024;
const RAG_WORKER_KEEP_ALIVE = true;
const RAG_PRELOAD_MODULES = Object.freeze([
  './contextAssembler',
  './contextCompactor',
  './wikiStore',
  './wikiVectorStore',
  './ragOptions'
]);

let reusableRagWorkerState: any = null;
let reusableRagRequestSeq = 0;
let ragPreloadState: any = null;

function preloadRagModules() {
  if (ragPreloadState) return ragPreloadState;
  const loaded = [];
  const errors = [];
  for (const moduleId of RAG_PRELOAD_MODULES) {
    try {
      // Keep RAG-related CommonJS modules resident in the main process.
      require(moduleId);
      loaded.push(moduleId);
    } catch (err) {
      errors.push(`${moduleId}:${err?.message || String(err)}`);
    }
  }
  ragPreloadState = { loaded, errors };
  return ragPreloadState;
}

function requestId() {
  return crypto.randomUUID();
}

const extractTextContent = textFromTextPartsOnly;

function extractAssistantPartsFromCompletionPayload(payload, options: any = {}) {
  const message = payload?.choices?.[0]?.message || {};
  return assistantPartsFromMessage(message, options);
}

function extractAssistantTextFromCompletionPayload(payload, options: any = {}) {
  const parts = extractAssistantPartsFromCompletionPayload(payload, options);
  return parts.content;
}

function resolveKbSelection(reqHeaders, metadata, defaults) {
  const headerKbId = String(reqHeaders?.['x-kb-id'] || '').trim();
  const bodyKbId = String(metadata?.kb_id || '').trim();
  void defaults;
  return {
    selectedKbId: 'wiki',
    explicitDocKb: Boolean(headerKbId || bodyKbId),
    ignoredLegacyKbId: headerKbId || bodyKbId
  };
}

function resolveTopK(ragMetadata, defaults) {
  const docTopKRaw = Number(ragMetadata?.doc_top_k);
  const docTopK =
    Number.isFinite(docTopKRaw) && docTopKRaw > 0 ? docTopKRaw : Number((defaults && defaults.docTopKDefault) || 25);
  return {
    safeDocTopK: Math.max(1, Math.min(docTopK, MAX_RAG_DOC_TOP_K))
  };
}

function isValidChatImageDataUrl(value) {
  const text = String(value || '').trim();
  if (!text || text.length > MAX_CHAT_IMAGE_DATA_URL_CHARS) return false;
  return /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(text);
}

function validateChatContentPart(part) {
  if (!part || typeof part !== 'object') return { ok: false, image: false };
  if (part.type === 'text') {
    return { ok: typeof part.text === 'string', image: false };
  }
  if (part.type === 'image_url') {
    const imageUrl = part.image_url && typeof part.image_url === 'object' ? part.image_url : {};
    return { ok: isValidChatImageDataUrl(imageUrl.url), image: true };
  }
  return { ok: false, image: false };
}

function sanitizeChatAttachmentList(value) {
  return (Array.isArray(value) ? value : [])
    .slice(0, MAX_CHAT_IMAGE_PARTS)
    .map((row) => sanitizeChatAttachmentMetadata(row))
    .filter((row) => row.id || row.path || row.thumbnailDataUrl || (row.kind === 'text' && row.name && (row.textLength || row.preview)));
}

function validateRequestBody(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, status: 400, message: 'Invalid JSON body', code: 'invalid_json' };
  }
  if (typeof body.model !== 'string' || body.model.trim() === '') {
    return { ok: false, status: 400, message: 'model is required', code: 'invalid_model' };
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return { ok: false, status: 400, message: 'messages is required', code: 'invalid_messages' };
  }
  let imagePartCount = 0;
  for (const msg of body.messages) {
    if (!msg || !['system', 'user', 'assistant', 'tool'].includes(msg.role)) {
      return { ok: false, status: 400, message: 'invalid role', code: 'invalid_role' };
    }
    const assistantToolCallWithNullContent = msg.role === 'assistant' && msg.content == null && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
    if (!assistantToolCallWithNullContent && typeof msg.content !== 'string' && !Array.isArray(msg.content)) {
      return { ok: false, status: 400, message: 'invalid content', code: 'invalid_messages' };
    }
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        const valid = validateChatContentPart(part);
        if (!valid.ok) {
          return { ok: false, status: 400, message: 'invalid content-part array', code: 'invalid_messages' };
        }
        if (valid.image) imagePartCount += 1;
      }
      if (imagePartCount > MAX_CHAT_IMAGE_PARTS) {
        return { ok: false, status: 400, message: 'invalid content-part array', code: 'invalid_messages' };
      }
    }
  }
  if (body.stream != null && typeof body.stream !== 'boolean') {
    return { ok: false, status: 400, message: 'stream must be boolean', code: 'invalid_stream' };
  }
  if (body.n != null) {
    const n = Number(body.n);
    if (!Number.isInteger(n) || n <= 0) {
      return { ok: false, status: 400, message: 'n must be positive integer', code: 'invalid_messages' };
    }
    if (n > 1) {
      return { ok: false, status: 400, message: 'n>1 is not supported in MVP', code: 'unsupported_n' };
    }
  }
  if (body.temperature != null && (typeof body.temperature !== 'number' || Number.isNaN(body.temperature))) {
    return { ok: false, status: 400, message: 'temperature must be number', code: 'invalid_messages' };
  }
  if (body.temperature != null && (body.temperature < 0 || body.temperature > 2)) {
    return { ok: false, status: 400, message: 'temperature out of range', code: 'invalid_messages' };
  }
  if (body.top_p != null && (typeof body.top_p !== 'number' || Number.isNaN(body.top_p))) {
    return { ok: false, status: 400, message: 'top_p must be number', code: 'invalid_messages' };
  }
  if (body.top_p != null && (body.top_p <= 0 || body.top_p > 1)) {
    return { ok: false, status: 400, message: 'top_p out of range', code: 'invalid_messages' };
  }
  try {
    require('./generationOptions').pickAgenticGenerationOptions(body);
  } catch (error) {
    return { ok: false, status: 400, message: error.message, code: 'invalid_messages' };
  }
  if (body.stop != null) {
    const isString = typeof body.stop === 'string';
    const isStringArray = Array.isArray(body.stop) && body.stop.every((v) => typeof v === 'string');
    if (!isString && !isStringArray) {
      return { ok: false, status: 400, message: 'stop must be string|string[]', code: 'invalid_messages' };
    }
  }
  const docTopKRaw = body?.metadata?.rag?.doc_top_k;
  if (docTopKRaw != null) {
    const docTopK = Number(docTopKRaw);
    if (!Number.isInteger(docTopK) || docTopK <= 0) {
      return { ok: false, status: 400, message: 'metadata.rag.doc_top_k must be positive integer', code: 'invalid_messages' };
    }
  }
  return { ok: true };
}

function createAbortError(reason = 'aborted') {
  const err: any = new Error(String(reason || 'aborted'));
  err.name = 'AbortError';
  err.reason = reason;
  return err;
}


const SENTINEL_BOUNDARY_NEWLINES_RE = /(?:(?:\r\n|\r|\n)[ \t]*){1,2}$/;

function stripSentinelBoundaryNewlines(text) {
  return String(text || '')
    .replace(/[ \t]*$/, '')
    .replace(SENTINEL_BOUNDARY_NEWLINES_RE, '');
}

function sentinelBoundaryTailLength(text) {
  const match = String(text || '').match(SENTINEL_BOUNDARY_NEWLINES_RE);
  return match ? match[0].length : 0;
}

function stripContinuationSentinel(text, sentinel) {
  const marker = String(sentinel || '').trim();
  let raw = String(text || '');
  if (!marker) return { text: raw, found: false };

  let found = false;
  let idx = raw.indexOf(marker);
  while (idx >= 0) {
    found = true;
    const before = stripSentinelBoundaryNewlines(raw.slice(0, idx));
    let after = raw.slice(idx + marker.length).replace(/^[ \t]*/, '');
    after = after.replace(/^\r?\n[ \t]*/, '');
    const joiner = before && after && !/\s$/.test(before) && !/^\s/.test(after) ? '\n' : '';
    raw = `${before}${joiner}${after}`;
    idx = raw.indexOf(marker);
  }
  return { text: raw, found };
}

function createSentinelTextFilter(sentinel) {
  const marker = String(sentinel || '').trim();
  let pending = '';
  let found = false;

  const prefixTailLength = (text) => {
    const max = Math.min(String(text || '').length, Math.max(0, marker.length - 1));
    for (let len = max; len > 0; len -= 1) {
      if (text.endsWith(marker.slice(0, len))) return len;
    }
    return 0;
  };

  return {
    push(text) {
      const chunk = String(text || '');
      if (!marker) return { text: chunk, found: false };
      pending += chunk;

      let out = '';
      let idx = pending.indexOf(marker);
      while (idx >= 0) {
        found = true;
        out += stripSentinelBoundaryNewlines(pending.slice(0, idx));
        pending = pending.slice(idx + marker.length).replace(/^[ \t]*(?:\r?\n[ \t]*)?/, '');
        idx = pending.indexOf(marker);
      }

      if (found) {
        out += pending;
        pending = '';
        return { text: out, found };
      }

      const markerPrefixChars = prefixTailLength(pending);
      const boundaryChars = sentinelBoundaryTailLength(
        pending.slice(0, pending.length - markerPrefixChars)
      );
      const emitChars = pending.length - markerPrefixChars - boundaryChars;
      out = pending.slice(0, emitChars);
      pending = pending.slice(emitChars);
      return { text: out, found };
    },
    flush() {
      if (!marker || !pending) return { text: '', found };
      const stripped = stripContinuationSentinel(pending, marker);
      found = found || stripped.found;
      pending = '';
      return { text: stripped.text, found };
    },
    get found() {
      return found;
    }
  };
}

function relayJsonCompletionTextAsSse(text, res, onStreamEvent, options: any = {}) {
  const payload = parseJsonSafe(text);
  if (!payload || typeof payload !== 'object') {
    const err: any = new Error('invalid_upstream_json_completion');
    err.code = 'invalid_upstream_json_completion';
    throw err;
  }
  const model = String(payload?.model || options.model || 'model');
  const parts = extractAssistantPartsFromCompletionPayload(payload, { preserveWhitespace: true });
  const sentinel = String(options.continuationSentinel || '').trim();
  const stripped = stripContinuationSentinel(parts.content, sentinel);
  const finishReason = completionFinishReason(payload);
  const message = payload?.choices?.[0]?.message || {};
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (!res.headersSent) writeSseHeaders(res);
  const writePayload = (value) => {
    const raw = `data: ${JSON.stringify(value)}\n\n`;
    res.write(raw);
    onStreamEvent?.(raw);
  };
  writePayload(createChunk(model, { role: 'assistant' }, null));
  if (parts.reasoning) writePayload(createChunk(model, { reasoning_content: parts.reasoning }, null));
  if (stripped.text) writePayload(createChunk(model, { content: stripped.text }, null));
  if (toolCalls.length) writePayload(createChunk(model, { tool_calls: toolCalls }, null));
  if (finishReason && !options.suppressFinish && !(options.suppressLengthFinish && isLengthFinishReason(finishReason)) && !stripped.found) {
    writePayload(createChunk(model, {}, finishReason));
  }
  if (!options.suppressDone) {
    const doneRaw = 'data: [DONE]\n\n';
    res.write(doneRaw);
    onStreamEvent?.(doneRaw);
  }
  if (options.end !== false) res.end();
  return {
    doneSeen: true,
    assistantText: stripped.text,
    reasoningText: parts.reasoning,
    finishReason,
    sentinelFound: stripped.found,
    transportMode: 'json_sse_compat'
  };
}

async function writeMockStream(res, model, answer, onStreamEvent) {
  writeSseHeaders(res);
  const chunks = [
    createChunk(model, { role: 'assistant' }, null),
    ...answer
      .split(/(\s+)/)
      .filter(Boolean)
      .map((part) => createChunk(model, { content: part }, null)),
    createChunk(model, {}, 'stop')
  ];

  for (const chunk of chunks) {
    if (res.destroyed || res.writableEnded) {
      onStreamEvent('mock_stream_client_disconnected');
      return;
    }
    const line = `data: ${JSON.stringify(chunk)}\n\n`;
    res.write(line);
    onStreamEvent(line);
    await new Promise((r) => setTimeout(r, 10));
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

function normalizeVisibleDeltaPayload(payload, choice, delta, content) {
  const choices = Array.isArray(payload?.choices) ? [...payload.choices] : [];
  const nextChoice = choice && typeof choice === 'object' ? { ...choice } : {};
  const nextDelta = delta && typeof delta === 'object' ? { ...delta } : {};
  if (typeof nextDelta.reasoning_content === 'string' && typeof delta?.content !== 'string') {
    delete nextDelta.reasoning_content;
  }
  nextDelta.content = String(content || '');
  nextChoice.delta = nextDelta;
  choices[0] = nextChoice;
  return {
    ...(payload || {}),
    choices
  };
}

function upstreamErrorPayload(status, text) {
  return {
    error: {
      message: String(text || `Upstream HTTP ${status}`).slice(0, 4096),
      type: 'api_error',
      param: null,
      code: 'upstream_bad_response'
    }
  };
}

function normalizedCompletionPayload(completion, model = '') {
  const payload = completionPayloadWithText(
    completion?.payload,
    completion?.content,
    completion?.finishReason || 'stop'
  );
  if (!payload.model && model) payload.model = String(model);
  const choice = payload?.choices?.[0];
  const message = choice?.message;
  if (message && completion?.reasoningContent) {
    message.reasoning_content = String(completion.reasoningContent);
  }
  if (message && Array.isArray(completion?.toolCalls) && completion.toolCalls.length) {
    message.tool_calls = completion.toolCalls;
  }
  if (completion?.usage && !payload.usage) payload.usage = completion.usage;
  return payload;
}

function countRegexMatches(text, re) {
  return (String(text || '').match(re) || []).length;
}

function looksLikeIncompleteStructuredText(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (countRegexMatches(raw, /```/g) % 2 === 1) return true;
  if (/^[\[{]/.test(raw) && !parseJsonSafe(raw)) {
    const openCurly = countRegexMatches(raw, /\{/g);
    const closeCurly = countRegexMatches(raw, /\}/g);
    const openSquare = countRegexMatches(raw, /\[/g);
    const closeSquare = countRegexMatches(raw, /\]/g);
    if (openCurly > closeCurly || openSquare > closeSquare) return true;
  }
  if (/[,:|([{]\s*$/.test(raw)) return true;
  if (/\n\s*[-*]\s*$/.test(raw)) return true;
  return false;
}

function emptyResponseRetryMessages(baseMessages) {
  return [
    ...baseMessages,
    {
      role: 'assistant',
      content: ''
    },
    {
      role: 'user',
      content: formatPrompt('provider/empty-response-retry.user.md')
    }
  ];
}

async function fetchCompletionPayload({
  baseUrl,
  token,
  upstreamBody,
  modelProfile,
  signal,
  onAttempt,
  onActivity = null,
  apiPaths = null,
  ragConfig = null,
  ragContextOnly = false
}) {
  const upstreamResult = await fetchUpstreamChatCompletion({
    baseUrl,
    token,
    upstreamBody,
    modelProfile,
    signal,
    onAttempt,
    onActivity,
    apiPaths,
    ragConfig,
    ragContextOnly
  });
  const completion = upstreamResult.completion;
  return {
    completion,
    text: String(completion.errorText || ''),
    payload: completion.ok
      ? normalizedCompletionPayload(completion, upstreamBody?.model)
      : completion.payload,
    url: upstreamResult.url
  };
}

function localUpstreamInputTooLarge(error) {
  const err: any = new Error(String(error?.message || 'Request body exceeds upstream input hard cap'));
  err.code = 'upstream_input_too_large';
  err.status = Number(error?.status || 413);
  return err;
}

function prepareBudgetedAttemptBody(requestBody, { modelProfile, ragConfig, ragContextOnly = false }: any = {}) {
  const transformed = transformChatBodyForModel({ ...requestBody, stream: true }, {
    profile: modelProfile,
    includeDefaultExtraBody: true
  }).body;
  const budgeted = ragContextOnly ? { body: transformed, error: null } : fitChatBodyToByteBudget({
    body: transformed,
    ragConfig: ragConfig || {},
    trace: {}
  });
  if (budgeted.error) throw localUpstreamInputTooLarge(budgeted.error);
  const contextState = contextWindowState({
    body: budgeted.body,
    model: budgeted.body?.model,
    modelProfile,
    autoCompactThreshold: ragConfig?.autoCompactThreshold
  });
  if (contextState.hard) throw contextWindowTooLargeError(contextState);
  return budgeted.body;
}

async function completeNonStreamWithContinuation({
  baseUrl,
  token,
  upstreamBody,
  modelProfile,
  signal,
  onAttempt,
  onContinue,
  onActivity = null,
  continuationSpec = null,
  ragConfig = null,
  ragContextOnly = false,
  apiPaths = null
}) {
  const sentinel = String(continuationSpec?.sentinel || '').trim();
  const baseMessages = withContinuationProtocolMessages(upstreamBody?.messages, continuationSpec);
  let requestBody = { ...upstreamBody, stream: false, messages: baseMessages };
  let accumulated = '';
  let accumulatedReasoning = '';
  let lastPayload = null;
  let continuationCount = 0;
  let emptyRetryCount = 0;

  for (let attempt = 0; attempt <= MAX_CHAT_CONTINUATIONS + MAX_EMPTY_CHAT_RETRIES; attempt += 1) {
    const out = await fetchCompletionPayload({
      baseUrl,
      token,
      upstreamBody: prepareBudgetedAttemptBody(requestBody, { modelProfile, ragConfig, ragContextOnly }),
      modelProfile,
      signal,
      onAttempt,
      onActivity,
      apiPaths,
      ragConfig,
      ragContextOnly
    });
    if (!out.completion.ok) {
      return {
        ok: false,
        status: out.completion.status,
        text: out.text,
        payload: out.payload,
        continuationCount
      };
    }
    lastPayload = out.payload || {};
    const rawChunk = String(out.completion.content || '');
    const reasoningChunk = String(out.completion.reasoningContent || '');
    if (reasoningChunk) accumulatedReasoning += reasoningChunk;
    const strippedChunk = stripContinuationSentinel(rawChunk, sentinel);
    const chunk = strippedChunk.text;
    accumulated += chunk;
    const finishReason = String(out.completion.finishReason || completionFinishReason(lastPayload));
    const hasReasoningOnlyFinal = !String(rawChunk || '').trim() && Boolean(reasoningChunk.trim());
    const emptyFinal = !String(accumulated || '').trim() && !String(chunk || '').trim() && !hasReasoningOnlyFinal && !isLengthFinishReason(finishReason);
    if (emptyFinal && emptyRetryCount < MAX_EMPTY_CHAT_RETRIES) {
      emptyRetryCount += 1;
      onContinue?.(continuationCount, 'empty_response_retry');
      requestBody = {
        ...upstreamBody,
        stream: false,
        messages: emptyResponseRetryMessages(baseMessages)
      };
      continue;
    }

    const incompleteStop = !isLengthFinishReason(finishReason) && looksLikeIncompleteStructuredText(accumulated);
    const sentinelStop = strippedChunk.found;
    const needsContinuation = isLengthFinishReason(finishReason) || incompleteStop || sentinelStop;
    if (!needsContinuation || continuationCount >= MAX_CHAT_CONTINUATIONS) {
      return {
        ok: true,
        status: out.completion.status,
        payload: completionPayloadWithText(
          lastPayload,
          accumulated,
          needsContinuation ? (isLengthFinishReason(finishReason) ? finishReason || 'length' : 'length') : 'stop'
        ),
        continuationCount,
        emptyRetryCount,
        reasoningText: accumulatedReasoning
      };
    }
    continuationCount += 1;
    onContinue?.(continuationCount, sentinelStop ? 'continuation_sentinel' : incompleteStop ? 'incomplete_response' : finishReason);
    requestBody = {
      ...upstreamBody,
      stream: false,
      messages: textContinuationMessages(baseMessages, accumulated, { sentinel })
    };
  }

  return {
    ok: true,
    status: 200,
    payload: completionPayloadWithText(lastPayload, accumulated, 'length'),
    continuationCount,
    emptyRetryCount,
    reasoningText: accumulatedReasoning
  };
}

function createSingletonStreamRelay(res, onStreamEvent, options: any = {}) {
  const suppressDone = Boolean(options.suppressDone);
  const suppressLengthFinish = Boolean(options.suppressLengthFinish);
  const continuationSentinel = String(options.continuationSentinel || '').trim();
  const sentinelFilter = createSentinelTextFilter(continuationSentinel);
  const defaultModel = String(options.model || 'model');
  let doneSeen = false;
  let assistantText = '';
  let reasoningText = '';
  let finishReason = '';
  let sentinelFound = false;

  const writeRaw = (raw) => {
    if (res.destroyed || res.writableEnded) return;
    res.write(raw);
    onStreamEvent?.(raw);
  };
  const payloadModel = (payload) => String(payload?.model || defaultModel || 'model');
  const writePayload = (payload) => writeRaw(`data: ${JSON.stringify(payload)}\n\n`);
  const writeContent = (text, sourcePayload = null) => {
    const content = String(text || '');
    if (!content) return;
    assistantText += content;
    const choices = Array.isArray(sourcePayload?.choices) ? [...sourcePayload.choices] : null;
    if (choices?.length) {
      const choice = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
      const sourceDelta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {};
      choice.delta = { content };
      const sourceReasoning = reasoningTextFromDelta(sourceDelta);
      if (typeof sourceDelta.content === 'string' && sourceReasoning) {
        choice.delta.reasoning_content = sourceReasoning;
      }
      choice.finish_reason = null;
      choices[0] = choice;
      writePayload({ ...(sourcePayload || {}), choices });
      return;
    }
    writePayload(createChunk(payloadModel(sourcePayload), { content }, null));
  };
  const flushSentinelFilter = (sourcePayload = null) => {
    if (!continuationSentinel) return;
    const flushed = sentinelFilter.flush();
    sentinelFound = sentinelFound || flushed.found;
    writeContent(flushed.text, sourcePayload);
  };
  const writeNonContentDelta = (payload, choice, delta) => {
    const rest = { ...(delta || {}) };
    delete rest.content;
    delete rest.reasoning_content;
    if (!Object.keys(rest).length) return;
    const choices = Array.isArray(payload?.choices) ? [...payload.choices] : [];
    choices[0] = { ...(choice || {}), delta: rest, finish_reason: null };
    writePayload({ ...(payload || {}), choices });
  };
  const writeFinish = (reason, sourcePayload = null) => {
    if (options.suppressFinish) return;
    const normalized = String(reason || '').trim();
    if (!normalized) return;
    const choices = Array.isArray(sourcePayload?.choices) ? [...sourcePayload.choices] : null;
    if (choices?.length) {
      const choice = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
      choice.delta = {};
      choice.finish_reason = normalized;
      choices[0] = choice;
      writePayload({ ...(sourcePayload || {}), choices });
      return;
    }
    writePayload(createChunk(payloadModel(sourcePayload), {}, normalized));
  };

  const onEvent = (event) => {
    if (!res.headersSent) writeSseHeaders(res);
    if (event.done) {
      doneSeen = true;
      flushSentinelFilter();
      if (!suppressDone) writeRaw('data: [DONE]\n\n');
      return;
    }
    const payload = event.payload || {};
    const choice = payload?.choices?.[0] || {};
    const delta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {};
    const contentDelta = String(event.contentDelta || '');
    const reasoningDelta = String(event.reasoningDelta || '');
    const deltaText = visibleDeltaText(delta);
    const reason = String(event.finishReason || choice.finish_reason || choice.finishReason || '').trim();
    if (reason) finishReason = reason;

    if (!continuationSentinel) {
      if (contentDelta) assistantText += contentDelta;
      if (reasoningDelta) reasoningText += reasoningDelta;
      if (suppressLengthFinish && isLengthFinishReason(reason) && typeof deltaText !== 'string') return;
      if (options.suppressFinish && (choice.finish_reason || choice.finishReason)) {
        const choices = [...payload.choices];
        choices[0] = { ...choice, finish_reason: null, finishReason: null };
        writePayload({ ...payload, choices });
      } else {
        writeRaw(`data: ${event.data}\n\n`);
      }
      return;
    }

    if (reasoningDelta) reasoningText += reasoningDelta;
    if (typeof deltaText === 'string') {
      writeNonContentDelta(payload, choice, delta);
      const filtered = sentinelFilter.push(deltaText);
      sentinelFound = sentinelFound || filtered.found;
      writeContent(filtered.text, normalizeVisibleDeltaPayload(payload, choice, delta, deltaText));
    } else {
      flushSentinelFilter(payload);
    }
    if (!reason) {
      if (typeof deltaText !== 'string') writeRaw(`data: ${event.data}\n\n`);
      return;
    }
    flushSentinelFilter(payload);
    if (suppressLengthFinish && isLengthFinishReason(reason)) return;
    if (!sentinelFound) writeFinish(reason, payload);
  };

  const finish = async (completion) => {
    if (completion.transportMode === 'json') {
      return await relayJsonCompletionTextAsSse(
        JSON.stringify(normalizedCompletionPayload(completion, defaultModel)),
        res,
        onStreamEvent,
        options
      );
    }
    flushSentinelFilter(completion?.payload);
    return {
      doneSeen: doneSeen || completion.doneSeen === true,
      assistantText,
      reasoningText,
      finishReason: finishReason || String(completion.finishReason || ''),
      sentinelFound,
      transportMode: 'upstream_stream'
    };
  };

  const attachError = (error) => {
    if (error && typeof error === 'object') {
      error.partialAssistantText = String(assistantText || error.partialAssistantText || '');
      error.partialReasoningText = String(reasoningText || error.partialReasoningText || '');
      error.streamDoneSeen = doneSeen;
      error.streamFinishReason = finishReason;
    }
    return error;
  };

  return { attachError, finish, onEvent };
}

async function relayStreamWithContinuation({
  baseUrl,
  token,
  upstreamBody,
  modelProfile,
  signal,
  res,
  onAttempt,
  onStreamEvent,
  onContinue,
  onStreamActivity,
  continuationSpec = null,
  deferEnd = false,
  recoverIncompleteResponse = false,
  ragConfig = null,
  ragContextOnly = false,
  apiPaths = null
}) {
  const sentinel = String(continuationSpec?.sentinel || '').trim();
  const baseMessages = withContinuationProtocolMessages(upstreamBody?.messages, continuationSpec);
  let requestBody = { ...upstreamBody, stream: true, messages: baseMessages };
  let accumulated = '';
  let accumulatedReasoning = '';
  let continuationCount = 0;
  let emptyRetryCount = 0;
  let transportMode = 'upstream_stream';
  const writeDone = () => {
    if (res.destroyed || res.writableEnded) return;
    res.write('data: [DONE]\n\n');
    if (!deferEnd) res.end();
  };

  const maxAttempts = MAX_CHAT_CONTINUATIONS + (recoverIncompleteResponse ? MAX_EMPTY_CHAT_RETRIES : 0);
  for (let attempt = 0; attempt <= maxAttempts; attempt += 1) {
    const relay = createSingletonStreamRelay(res, onStreamEvent, {
      model: String(upstreamBody?.model || 'model'),
      continuationSentinel: sentinel,
      suppressDone: true,
      suppressLengthFinish: true,
      suppressFinish: recoverIncompleteResponse,
      end: false
    });
    let completion;
    try {
      const upstreamResult = await fetchUpstreamChatCompletion({
        baseUrl,
        token,
        upstreamBody: prepareBudgetedAttemptBody(requestBody, { modelProfile, ragConfig, ragContextOnly }),
        modelProfile,
        signal,
        onAttempt,
        onEvent: relay.onEvent,
        onActivity: onStreamActivity,
        apiPaths,
        ragConfig,
        ragContextOnly
      });
      completion = upstreamResult.completion;
    } catch (err) {
      const attached = relay.attachError(err);
      const partialAssistantText = String(attached?.partialAssistantText || '');
      const partialReasoningText = String(attached?.partialReasoningText || '');
      if (partialAssistantText) accumulated += partialAssistantText;
      if (partialReasoningText) accumulatedReasoning += partialReasoningText;
      if (attached && typeof attached === 'object') {
        attached.assistantText = accumulated;
        attached.reasoningText = accumulatedReasoning;
      }
      throw attached;
    }
    if (!completion.ok) {
      const payload = completion.payload || upstreamErrorPayload(completion.status, completion.errorText);
      if (!res.headersSent) {
        res.writeHead(completion.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(payload));
        return { ok: false, status: completion.status, payload, assistantText: accumulated, doneSeen: false, continuationCount, finishReason: '', usage: completion.usage };
      }
      const text = String(completion.errorText || '');
      const raw = `data: ${JSON.stringify(payload)}\n\n`;
      res.write(raw);
      onStreamEvent?.(raw);
      onStreamEvent?.(`continuation_error=${compactLogField(text, 128)}`);
      res.end();
      return { ok: false, status: completion.status, payload, assistantText: accumulated, reasoningText: accumulatedReasoning, doneSeen: false, continuationCount, finishReason: '', usage: completion.usage };
    }

    const streamed = await relay.finish(completion);
    if (streamed.transportMode === 'json_sse_compat') transportMode = 'json_sse_compat';
    accumulated += streamed.assistantText;
    accumulatedReasoning += String(streamed.reasoningText || '');
    const finishReason = streamed.finishReason;
    const emptyFinal = !accumulated.trim() && !String(streamed.reasoningText || '').trim() && !isLengthFinishReason(finishReason);
    if (recoverIncompleteResponse && emptyFinal && emptyRetryCount < MAX_EMPTY_CHAT_RETRIES) {
      emptyRetryCount += 1;
      onContinue?.(continuationCount, 'empty_response_retry');
      requestBody = { ...upstreamBody, stream: true, messages: emptyResponseRetryMessages(baseMessages) };
      continue;
    }
    const incompleteStop = recoverIncompleteResponse && !isLengthFinishReason(finishReason) && looksLikeIncompleteStructuredText(accumulated);
    const needsContinuation = isLengthFinishReason(finishReason) || streamed.sentinelFound || incompleteStop;
    if (!needsContinuation || continuationCount >= MAX_CHAT_CONTINUATIONS) {
      const finalReason = needsContinuation ? 'length' : finishReason || 'stop';
      if (needsContinuation || recoverIncompleteResponse) {
        const raw = `data: ${JSON.stringify(createChunk(String(upstreamBody?.model || 'model'), {}, finalReason))}\n\n`;
        res.write(raw);
        onStreamEvent?.(raw);
      }
      writeDone();
      return {
        ...streamed,
        assistantText: accumulated,
        reasoningText: accumulatedReasoning,
        doneSeen: true,
        continuationCount,
        emptyRetryCount,
        finishReason: finalReason,
        usage: completion.usage,
        transportMode
      };
    }
    continuationCount += 1;
    onContinue?.(continuationCount, streamed.sentinelFound ? 'continuation_sentinel' : incompleteStop ? 'incomplete_response' : finishReason);
    requestBody = {
      ...upstreamBody,
      stream: true,
      messages: textContinuationMessages(baseMessages, accumulated, { sentinel })
    };
  }

  writeDone();
  return {
    assistantText: accumulated,
    reasoningText: accumulatedReasoning,
    doneSeen: true,
    continuationCount,
    emptyRetryCount,
    finishReason: 'length',
    usage: null,
    transportMode
  };
}

async function fetchUpstreamChatCompletion({
  baseUrl,
  token,
  upstreamBody,
  modelProfile = null,
  signal,
  onAttempt,
  onEvent = null,
  onActivity = null,
  apiPaths = null,
  ragConfig = null,
  ragContextOnly = false
}) {
  const urls = buildChatCompletionUrls(baseUrl, apiPaths);
  if (!urls.length) {
    throw new Error('upstream_chat_url_missing');
  }

  const url = urls[0];
  onAttempt?.(url);
  const budget = normalizeUpstreamMaxBudget(ragConfig || {});
  const outboundBody = {
    ...(upstreamBody && typeof upstreamBody === 'object' ? upstreamBody : {}),
    stream: true
  };
  const contextState = contextWindowState({
    body: outboundBody,
    model: outboundBody.model,
    modelProfile,
    autoCompactThreshold: ragConfig?.autoCompactThreshold
  });
  if (contextState.hard) throw contextWindowTooLargeError(contextState);
  const prepared = ragContextOnly
    ? { json: JSON.stringify(outboundBody) }
    : prepareUpstreamJsonBody(outboundBody, { maxBytes: budget.maxBytes });
  const completion = await getUpstreamLlmClient().request({
    url,
    generation: { runtime: { baseUrl, token, apiPaths, model: outboundBody.model }, body: JSON.parse(prepared.json) },
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.parse(prepared.json),
    signal,
    idleTimeoutMs: 2147483647,
    overallTimeoutMs: 2147483647,
    timeoutCode: 'upstream_timeout',
    onTransportRetry: (retry) => onAttempt?.(url, retry),
    profile: modelProfile,
    reasoningAsContent: false,
    onEvent,
    onActivity
  });
  return { completion, url };
}

function buildUpstreamBody(body, ragEnabled, opts: any = {}) {
  const forwarded = forwardChatBody(body);

  if (!ragEnabled) {
    return forwarded;
  }

  const budgeted = fitRagBodyToContextWindow({
    baseBody: forwarded,
    docHits: opts.docHits || [],
    modelProfile: opts.modelProfile || {},
    ragConfig: opts.ragConfig || {},
    trace: opts.trace || {}
  });
  if (opts.trace && typeof opts.trace === 'object') {
    Object.assign(opts.trace, budgeted.trace || {});
  }
  if (budgeted.error) throw Object.assign(new Error(budgeted.error.message), budgeted.error);
  return budgeted.body;
}

function safeInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function estimateTextTokens(text) {
  const value = String(text || '');
  if (!value) return 0;
  let ascii = 0;
  let cjk = 0;
  let other = 0;
  for (const char of value) {
    const code = char.codePointAt(0) || 0;
    if (/\s/.test(char)) {
      ascii += 0.25;
    } else if (
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x3130 && code <= 0x318f) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0x3400 && code <= 0x9fff)
    ) {
      cjk += 1;
    } else if (code < 0x80) {
      ascii += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil((ascii / 4) + (cjk / 1.7) + (other / 2) + 4);
}

function estimateMessagesTokens(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  return rows.reduce((sum, message) => {
    const roleTokens = message?.role ? 2 : 0;
    return sum + roleTokens + estimateTextTokens(extractTextContent(message?.content));
  }, 8);
}

function estimateDocCharsPerToken(docHits) {
  const rows = Array.isArray(docHits) ? docHits : [];
  const totalChars = rows.reduce((sum, hit) => sum + String(hit?.text || hit?.retrieval_text || '').length, 0);
  const totalTokens = rows.reduce((sum, hit) => sum + estimateTextTokens(hit?.text || hit?.retrieval_text || ''), 0);
  const ratio = totalTokens > 0 ? totalChars / totalTokens : 2.5;
  return Math.max(1.6, Math.min(4.2, ratio || 2.5));
}

function longContextSynthesisOptions(ragConfig: any = {}, metadata: any = {}) {
  const ragMeta = metadata?.rag && typeof metadata.rag === 'object' ? metadata.rag : {};
  const enabled = ragMeta.long_context_synthesis_enabled ?? ragConfig.longContextSynthesisEnabled;
  return {
    enabled: enabled !== false,
    minDocs: safeInt(ragMeta.long_context_synthesis_min_docs ?? ragConfig.longContextSynthesisMinDocs, 24, 2, 100),
    groupSize: safeInt(ragMeta.long_context_synthesis_group_size ?? ragConfig.longContextSynthesisGroupSize, 10, 2, 25),
    groupMaxTokens: safeInt(ragMeta.long_context_synthesis_group_max_tokens ?? ragConfig.longContextSynthesisGroupMaxTokens, 4096, 256, 32768),
    finalMaxTokens: safeInt(ragMeta.long_context_synthesis_final_max_tokens ?? ragConfig.longContextSynthesisFinalMaxTokens, 8192, 256, 65536)
  };
}

function shouldUseLongContextSynthesis({ agenticEnabled, docHits, ragTrace, ragConfig, metadata }) {
  if (agenticEnabled) return false;
  if (ragTrace?.adaptive_context_window === true && ragTrace?.context_window_fit !== false) return false;
  const opts = longContextSynthesisOptions(ragConfig, metadata);
  if (!opts.enabled) return false;
  const included = Number(ragTrace?.included_count || (Array.isArray(docHits) ? docHits.length : 0));
  return included >= opts.minDocs;
}

function completedErrorText(completed) {
  const payloadMessage = String(completed?.payload?.error?.message || completed?.payload?.message || '').trim();
  return [payloadMessage, String(completed?.text || '')].filter(Boolean).join('\n');
}

function parseContextCapacityTokens(text) {
  const message = String(text || '');
  if (!message) return null;
  const requestedMatch = message.match(/request\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i);
  const availableMatch =
    message.match(/available\s+context\s+size\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i) ||
    message.match(/(?:context\s+(?:size|window|length)|token\s+limit)[^0-9]{0,40}([0-9][0-9,]*)\s*tokens?/i);
  const requestedTokens = requestedMatch ? Number(requestedMatch[1].replace(/,/g, '')) : 0;
  const availableContextTokens = availableMatch ? Number(availableMatch[1].replace(/,/g, '')) : 0;
  if (!Number.isFinite(requestedTokens) && !Number.isFinite(availableContextTokens)) return null;
  return {
    requestedTokens: Number.isFinite(requestedTokens) && requestedTokens > 0 ? Math.floor(requestedTokens) : 0,
    availableContextTokens: Number.isFinite(availableContextTokens) && availableContextTokens > 0 ? Math.floor(availableContextTokens) : 0
  };
}

function contextCapacityFromCompleted(completed) {
  return parseContextCapacityTokens(completedErrorText(completed));
}

function looksLikeContextCapacityError(completed) {
  const text = completedErrorText(completed);
  return /(available context size|context (?:length|window|size)|maximum context|too many tokens|token limit|prompt is too long|request\s*\(\s*\d+\s*tokens\)\s*exceeds|exceeds?[\s\S]{0,80}(?:context|token))/i.test(text);
}

function shouldAttemptRagErrorFallback({ completed, preRagEnabled, isStream, agenticEnabled, docHits, ragTrace, ragConfig }) {
  if (!preRagEnabled || isStream || agenticEnabled) return false;
  if (normalizeCompactionSettings(ragConfig || {}).enabled === false) return false;
  if (ragTrace?.rag_error_fallback_attempted === true) return false;
  const included = Number(ragTrace?.included_count || (Array.isArray(docHits) ? docHits.length : 0));
  if (included <= 0) return false;
  const status = Number(completed?.status || 0);
  return [400, 413].includes(status) && looksLikeContextCapacityError(completed);
}

function annotateRagErrorFallback(trace: any = {}, details: any = {}) {
  const fallbackTrace = details.fallbackTrace && typeof details.fallbackTrace === 'object' ? details.fallbackTrace : {};
  return {
    ...trace,
    rag_error_fallback_attempted: true,
    rag_error_fallback_reason: String(details.reason || trace.rag_error_fallback_reason || ''),
    rag_error_fallback_status: Number(details.status || trace.rag_error_fallback_status || 0),
    rag_error_fallback_strategy: String(details.strategy || trace.rag_error_fallback_strategy || ''),
    rag_error_fallback_success: details.success === true,
    rag_error_fallback_status_after_retry: Number(details.retryStatus || trace.rag_error_fallback_status_after_retry || 0),
    rag_error_fallback_included_count: Number(
      details.includedCount ?? fallbackTrace.included_count ?? trace.rag_error_fallback_included_count ?? 0
    ),
    rag_error_fallback_context_chars: Number(
      details.contextChars ?? fallbackTrace.context_chars ?? trace.rag_error_fallback_context_chars ?? 0
    ),
    compaction_attempted: fallbackTrace.compaction_attempted ?? trace.compaction_attempted,
    compaction_strategy: String(fallbackTrace.compaction_strategy || trace.compaction_strategy || ''),
    balanced_compaction: fallbackTrace.balanced_compaction ?? trace.balanced_compaction,
    compaction_target_chars: Number(fallbackTrace.compaction_target_chars || trace.compaction_target_chars || 0),
    compaction_candidate_count: Number(fallbackTrace.compaction_candidate_count || trace.compaction_candidate_count || 0),
    compaction_compacted_hit_count: Number(
      fallbackTrace.compaction_compacted_hit_count || trace.compaction_compacted_hit_count || 0
    ),
    compaction_doc_limit: Number(fallbackTrace.compaction_doc_limit || trace.compaction_doc_limit || 0),
    compaction_requested_tokens: Number(fallbackTrace.compaction_requested_tokens || trace.compaction_requested_tokens || 0),
    compaction_available_context_tokens: Number(
      fallbackTrace.compaction_available_context_tokens || trace.compaction_available_context_tokens || 0
    ),
    compaction_estimated_input_tokens: Number(
      fallbackTrace.compaction_estimated_input_tokens || trace.compaction_estimated_input_tokens || 0
    ),
    rag_error_fallback_long_context: details.longContextSynthesis || trace.rag_error_fallback_long_context || null
  };
}

async function completeCompactRagErrorFallback({
  baseUrl,
  token,
  upstreamBody,
  originalMessages,
  docHits,
  ragTrace,
  ragConfig,
  budgets,
  metadata,
  modelProfile,
  signal,
  userText,
  onAttempt,
  onContinue,
  onActivity = null,
  continuationSpec,
  contextCapacity,
  apiPaths = null
}) {
  const compactionSettings = normalizeCompactionSettings(ragConfig || {});
  if (!compactionSettings.enabled) return null;
  const requestedTokens = safeInt(contextCapacity?.requestedTokens, 0, 0, Number.MAX_SAFE_INTEGER);
  const availableContextTokens = safeInt(contextCapacity?.availableContextTokens, 0, 0, Number.MAX_SAFE_INTEGER);
  const rows = Array.isArray(docHits) ? docHits : [];
  const docLimit = rows.length;
  const charsPerToken = estimateDocCharsPerToken(rows);
  const basePromptTokens = estimateMessagesTokens(originalMessages);
  const availableForRagTokens = availableContextTokens
    ? Math.max(128, Math.floor((availableContextTokens - basePromptTokens - 260) * 0.88))
    : 0;
  const totalDocChars = rows.reduce((sum, hit) => sum + String(hit?.text || '').length, 0);
  const averageDocChars = Math.floor(Math.max(1, totalDocChars) / Math.max(1, docLimit));
  const maxTargetChars = Math.max(160, Math.min(8000, averageDocChars || 8000));
  const dynamicTargetChars = availableForRagTokens
    ? Math.floor((availableForRagTokens * charsPerToken) / Math.max(1, docLimit)) - 120
    : maxTargetChars;
  let targetChars = safeInt(
    dynamicTargetChars,
    maxTargetChars,
    160,
    maxTargetChars
  );
  let bestCandidate: any = null;
  let bestEstimatedInputTokens = Number.MAX_SAFE_INTEGER;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const sourceHits = rows.slice(0, docLimit);
    const compactedHits = await compactHitsForContext(sourceHits, {
      query: userText,
      signal,
      onActivity,
      ragConfig: {
        ...(ragConfig || {}),
        contextCompactionEnabled: compactionSettings.enabled
      },
      upstreamConfig: {
        baseUrl,
        token,
        model: upstreamBody?.model || '',
        timeoutMs: Number(ragConfig?.contextCompactionTimeoutMs || 20000),
        upstreamMaxBytes: Number(ragConfig?.upstreamMaxBytes || 0) || undefined,
        maxBodyBytes: Number(ragConfig?.upstreamMaxBytes || 0) || undefined
      },
      targetChars,
      compactAll: true
    });
    const docsBudget = Math.max(
      3000,
      Math.min(
        Number(budgets?.contextDocsMaxChars || 52000),
        (Math.max(1, compactedHits.length) * (targetChars + 120))
      )
    );
    const totalBudget = Math.max(
      4000,
      Math.min(
        Number(budgets?.contextMaxCharsTotal || 64000),
        docsBudget + 2500
      )
    );
    const fallbackPackage = buildContextPackage({
      docHits: compactedHits,
      budgets: {
        contextMaxCharsTotal: totalBudget,
        contextDocsMaxChars: docsBudget
      },
      ragConfig: {
        ...(ragConfig || {}),
        finalContextChunkCount: compactedHits.length,
        reversePacking: false,
        contextCompactionEnabled: false
      },
      trace: {
        requested_top_k: Number(ragTrace?.requested_top_k || compactedHits.length),
        retrieved_count: Number(ragTrace?.retrieved_count || compactedHits.length),
        search_candidate_limit: Number(ragTrace?.search_candidate_limit || 0),
        search_candidate_counts: ragTrace?.search_candidate_counts || {}
      }
    });
    const retryBody = {
      ...upstreamBody,
      stream: false,
      messages: injectAfterFirstSystem(originalMessages, fallbackPackage.message)
    };
    const estimatedInputTokens = estimateMessagesTokens(retryBody.messages);
    const candidate = {
      sourceHits,
      compactedHits,
      fallbackPackage,
      retryBody,
      targetChars,
      docLimit,
      estimatedInputTokens
    };
    if (estimatedInputTokens < bestEstimatedInputTokens) {
      bestEstimatedInputTokens = estimatedInputTokens;
      bestCandidate = candidate;
    }
    if (!availableContextTokens || estimatedInputTokens < availableContextTokens) {
      bestCandidate = candidate;
      break;
    }
    if (targetChars > 160) {
      targetChars = Math.max(160, Math.floor(targetChars * 0.68));
    } else {
      break;
    }
  }

  const selectedCandidate = bestCandidate || {
    sourceHits: [],
    compactedHits: [],
    fallbackPackage: buildContextPackage({
      docHits: [],
      budgets,
      ragConfig,
      trace: {}
    }),
    retryBody: { ...upstreamBody, stream: false, messages: originalMessages },
    targetChars,
    docLimit,
    estimatedInputTokens: estimateMessagesTokens(originalMessages)
  };
  const completed = await completeNonStreamWithContinuation({
    baseUrl,
    token,
    upstreamBody: selectedCandidate.retryBody,
    modelProfile,
    signal,
    onAttempt,
    onContinue,
    onActivity,
    continuationSpec,
    ragConfig,
    ragContextOnly: true,
    apiPaths
  });
  return {
    ...completed,
    fallbackTrace: {
      ...selectedCandidate.fallbackPackage.trace,
      compaction_attempted: true,
      compaction_strategy: 'upstream_error_compact_retry',
      balanced_compaction: true,
      compaction_target_chars: selectedCandidate.targetChars,
      compaction_candidate_count: rows.length,
      compaction_compacted_hit_count: selectedCandidate.compactedHits.filter((hit) => hit?.context_compacted === true).length,
      compaction_doc_limit: selectedCandidate.docLimit,
      compaction_requested_tokens: requestedTokens,
      compaction_available_context_tokens: availableContextTokens,
      compaction_estimated_input_tokens: selectedCandidate.estimatedInputTokens
    }
  };
}

function chunkRows(rows, size) {
  const out = [];
  for (let index = 0; index < rows.length; index += size) {
    out.push(rows.slice(index, index + size));
  }
  return out;
}

function withDefaultMaxTokens(upstreamBody, maxTokens) {
  if (upstreamBody?.max_tokens != null || upstreamBody?.max_completion_tokens != null) return { ...upstreamBody, stream: false };
  return { ...upstreamBody, stream: false, max_tokens: maxTokens };
}

function groupContextMessage(groupHits, groupIndex, groupCount, budgets, ragConfig) {
  const groupConfig = {
    ...(ragConfig || {}),
    finalContextChunkCount: groupHits.length,
    reversePacking: false,
    contextCompactionEnabled: false
  };
  const contextPackage = buildContextPackage({
    docHits: groupHits,
    budgets: {
      contextMaxCharsTotal: Math.max(4000, Math.floor(Number(budgets.contextMaxCharsTotal || 64000) / Math.max(1, Math.min(groupCount, 3)))),
      contextDocsMaxChars: Math.max(3000, Math.floor(Number(budgets.contextDocsMaxChars || 52000) / Math.max(1, Math.min(groupCount, 3))))
    },
    ragConfig: groupConfig,
    trace: {
      requestedTopK: groupHits.length,
      retrievedCount: groupHits.length
    }
  });
  if (!contextPackage.message) return null;
  return {
    ...contextPackage.message,
    content: formatPrompt('provider/group-context-prefix.system.md', {
      groupNumber: groupIndex + 1,
      groupCount,
      contextContent: contextPackage.message.content
    })
  };
}

function groupSynthesisMessages(originalMessages, contextMessage, userText, groupIndex, groupCount) {
  const withContext = injectAfterFirstSystem(originalMessages, contextMessage);
  return [
    ...withContext,
    {
      role: 'user',
      content: formatPrompt('provider/group-synthesis.user.md', {
        groupNumber: groupIndex + 1,
        groupCount,
        userText
      })
    }
  ];
}

function fallbackGroupDraft(groupHits, groupIndex, groupCount) {
  const lines = [`Partial answer ${groupIndex + 1}/${groupCount} fallback evidence draft:`];
  groupHits.forEach((hit, index) => {
    lines.push(
      [
        `- [G${groupIndex + 1}.${index + 1}] ${String(hit.title || hit.source_uri || '').trim()}`,
        String(hit.text || hit.retrieval_text || '').trim().slice(0, 1800)
      ].filter(Boolean).join('\n')
    );
  });
  return lines.join('\n\n');
}

function normalizeGroupDraft(text) {
  const parsed = extractJsonObjectFromText(text);
  if (!parsed) return { text: String(text || '').trim(), structured: false };
  const answer = String(parsed.answerMarkdown || parsed.answer_markdown || parsed.markdown || parsed.answer || '').trim();
  if (!answer) return { text: String(text || '').trim(), structured: false, error: 'answer_required' };
  return {
    text: answer,
    structured: true,
    coveredSources: Array.isArray(parsed.coveredSources || parsed.covered_sources)
      ? (parsed.coveredSources || parsed.covered_sources).map((item) => String(item || '').trim()).filter(Boolean)
      : []
  };
}

function finalSynthesisMessages(originalMessages, userText, partials) {
  const partialContent = partials.map((partial, index) => [
    `[PARTIAL ANSWER ${index + 1}/${partials.length}]`,
    partial
  ].join('\n')).join('\n\n');
  const partialMessage = {
    role: 'system',
    content: formatPrompt('provider/final-synthesis.system.md', {
      partialAnswers: partialContent
    })
  };
  return [
    ...injectAfterFirstSystem(originalMessages, partialMessage),
    {
      role: 'user',
      content: formatPrompt('provider/final-synthesis.user.md', { userText })
    }
  ];
}

async function completeLongContextRagSynthesis({
  baseUrl,
  token,
  body,
  docHits,
  ragConfig,
  budgets,
  modelProfile,
  signal,
  userText,
  onAttempt,
  onContinue,
  onLog,
  onActivity = null,
  res = null,
  onStreamEvent = null,
  continuationSpec,
  apiPaths = null
}) {
  const opts = longContextSynthesisOptions(ragConfig, body?.metadata);
  const outputLimit = Number(modelProfile?.limit?.output);
  const synthesisMaxTokens = (requested) => Number.isFinite(outputLimit) && outputLimit > 0
    ? Math.min(requested, Math.floor(outputLimit)) : requested;
  const originalMessages = Array.isArray(body?.messages) ? body.messages : [];
  const groups = chunkRows(docHits, opts.groupSize);
  const partials = [];
  let continuationCount = 0;
  let emptyRetryCount = 0;

  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    const contextMessage = groupContextMessage(group, index, groups.length, budgets, ragConfig);
    let partialText = '';
    if (contextMessage) {
      const groupBody = withDefaultMaxTokens({
        model: body.model,
        messages: groupSynthesisMessages(originalMessages, contextMessage, userText, index, groups.length),
        stream: false,
        ...(body.temperature != null ? { temperature: body.temperature } : {}),
        ...(body.top_p != null ? { top_p: body.top_p } : {}),
        ...(body.stop != null ? { stop: body.stop } : {})
      }, synthesisMaxTokens(opts.groupMaxTokens));
      const groupResult = await completeNonStreamWithContinuation({
        baseUrl,
        token,
        upstreamBody: groupBody,
        modelProfile,
        signal,
        onAttempt,
        onActivity,
        onContinue: (count, reason) => onContinue?.(`group-${index + 1}:${count}`, reason),
        ragConfig,
        ragContextOnly: true,
        apiPaths
      });
      if (!groupResult.ok) return groupResult;
      continuationCount += Number(groupResult.continuationCount || 0);
      emptyRetryCount += Number(groupResult.emptyRetryCount || 0);
      const rawPartialText = extractAssistantTextFromCompletionPayload(groupResult.payload);
      const normalized = normalizeGroupDraft(rawPartialText);
      if (normalized.error) onLog?.(`long_context_group_structured_error group=${index + 1} error=${normalized.error}`);
      partialText = normalized.text;
    }
    if (!partialText.trim()) {
      onLog?.(`long_context_group_empty group=${index + 1}`);
      partialText = fallbackGroupDraft(group, index, groups.length);
    }
    partials.push(partialText);
  }

  const finalBody = withDefaultMaxTokens({
    model: body.model,
    messages: finalSynthesisMessages(originalMessages, userText, partials),
    stream: false,
    ...(body.temperature != null ? { temperature: body.temperature } : {}),
    ...(body.top_p != null ? { top_p: body.top_p } : {}),
    ...(body.stop != null ? { stop: body.stop } : {})
  }, synthesisMaxTokens(opts.finalMaxTokens));
  const finalOptions = {
    baseUrl,
    token,
    upstreamBody: finalBody,
    modelProfile,
    signal,
    onAttempt,
    onActivity,
    onContinue: (count, reason) => onContinue?.(`final:${count}`, reason),
    continuationSpec,
    ragConfig,
    ragContextOnly: true,
    apiPaths
  };
  let finalResult;
  if (res) {
    const streamed = await relayStreamWithContinuation({
      ...finalOptions,
      res,
      onStreamEvent,
      onStreamActivity: onActivity,
      recoverIncompleteResponse: true,
      deferEnd: true
    });
    if (streamed.ok === false) return streamed;
    finalResult = {
      ok: true,
      status: 200,
      payload: normalizedCompletionPayload({
        content: streamed.assistantText,
        reasoningContent: streamed.reasoningText,
        finishReason: streamed.finishReason,
        usage: streamed.usage
      }, body.model),
      reasoningText: streamed.reasoningText,
      continuationCount: streamed.continuationCount,
      emptyRetryCount: streamed.emptyRetryCount,
      streamed: true
    };
  } else {
    finalResult = await completeNonStreamWithContinuation(finalOptions);
  }
  if (!finalResult.ok) return finalResult;
  return {
    ...finalResult,
    continuationCount: continuationCount + Number(finalResult.continuationCount || 0),
    emptyRetryCount: emptyRetryCount + Number(finalResult.emptyRetryCount || 0),
    longContextSynthesis: {
      enabled: true,
      groupCount: groups.length,
      groupSize: opts.groupSize,
      partialCount: partials.length
    }
  };
}

function addProviderWorkerTimings(result, startedAt, mode = 'worker') {
  return addRagPreparationTimings(result, startedAt, mode);
}

function runRagWorkerOnce(workerData, signal) {
  return runRagWorkerOnceBase({
    workerData,
    signal,
    abortReason: 'rag_worker_aborted',
    applyTimings: addProviderWorkerTimings
  });
}

function clearReusableRagWorkerIdleTimer(state) {
  if (state?.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}

function rejectReusableRagWorkerPending(state, err) {
  const pending = state?.pending;
  if (!pending) return;
  state.pending = null;
  state.busy = false;
  pending.cleanup?.();
  pending.reject(err);
}

function terminateReusableRagWorker() {
  const state = reusableRagWorkerState;
  if (!state) return;
  reusableRagWorkerState = null;
  clearReusableRagWorkerIdleTimer(state);
  rejectReusableRagWorkerPending(state, createAbortError('rag_worker_terminated'));
  void state.worker?.terminate?.();
}

function isMemoryWikiConfig(wikiConfig: any = {}) {
  return false;
}

async function runRagInProviderProcess(workerData, signal, options: any = {}) {
  if (signal?.aborted) throw createAbortError(signal.reason || 'rag_worker_aborted');
  const startedAt = Date.now();
  const result = await buildRagResult(workerData, options);
  if (signal?.aborted) throw createAbortError(signal.reason || 'rag_worker_aborted');
  return addProviderWorkerTimings(result, startedAt, 'inline_memory');
}

function scheduleReusableRagWorkerIdle(state) {
  clearReusableRagWorkerIdleTimer(state);
  if (RAG_WORKER_KEEP_ALIVE) return;
  state.idleTimer = setTimeout(() => {
    if (reusableRagWorkerState !== state || state.busy) return;
    reusableRagWorkerState = null;
    void state.worker?.terminate?.();
  }, 5 * 60 * 1000);
  state.idleTimer.unref?.();
}

function handleReusableRagWorkerMessage(state, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'ready') return;
  const pending = state.pending;
  if (!pending || String(msg.requestId || '') !== pending.requestId) return;
  pending.cleanup?.();
  state.pending = null;
  state.busy = false;
  scheduleReusableRagWorkerIdle(state);
  if (pending.aborted) return;
  if (msg.type === 'result') {
    pending.resolve(addProviderWorkerTimings(msg.result || null, pending.startedAt));
    return;
  }
  if (msg.type === 'error') {
    const e = normalizeError(msg.error, 'rag_worker_failed');
    pending.reject(new Error(`${e.code}:${e.message}`));
    return;
  }
  pending.reject(new Error('rag_worker_unknown_message'));
}

function ensureReusableRagWorker() {
  if (reusableRagWorkerState) return reusableRagWorkerState;
  const worker = new Worker(path.join(__dirname, 'workers', 'ragWorker.js'), {
    workerData: { persistent: true, keepRagModulesAlive: RAG_WORKER_KEEP_ALIVE },
    env: {
      ...process.env,
      LOCAL_RAG_KEEP_RAG_MODULES_ALIVE: RAG_WORKER_KEEP_ALIVE ? '1' : ''
    }
  });
  if (!RAG_WORKER_KEEP_ALIVE) worker.unref?.();
  const state: any = {
    worker,
    pending: null,
    busy: false,
    idleTimer: null
  };
  reusableRagWorkerState = state;
  worker.on('message', (msg) => handleReusableRagWorkerMessage(state, msg));
  worker.on('error', (err) => {
    if (reusableRagWorkerState === state) reusableRagWorkerState = null;
    clearReusableRagWorkerIdleTimer(state);
    rejectReusableRagWorkerPending(state, new Error(err && err.message ? err.message : 'rag_worker_error'));
  });
  worker.on('exit', () => {
    if (reusableRagWorkerState === state) reusableRagWorkerState = null;
    clearReusableRagWorkerIdleTimer(state);
    rejectReusableRagWorkerPending(state, new Error('rag_worker_exited_without_result'));
  });
  return state;
}

function runReusableRagWorker(workerData, signal) {
  const state = ensureReusableRagWorker();
  if (state.busy) {
    return runRagInProviderProcess(workerData, signal);
  }
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const requestId = `rag_${++reusableRagRequestSeq}`;
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener?.('abort', handleAbort);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const handleAbort = () => {
      if (settled) return;
      if (state.pending?.requestId === requestId) {
        state.pending.aborted = true;
        if (!RAG_WORKER_KEEP_ALIVE) {
          state.pending = null;
          state.busy = false;
        }
      }
      if (!RAG_WORKER_KEEP_ALIVE) terminateReusableRagWorker();
      settleReject(createAbortError(signal?.reason || 'rag_worker_aborted'));
    };

    if (signal?.aborted) {
      settleReject(createAbortError(signal.reason || 'rag_worker_aborted'));
      return;
    }

    clearReusableRagWorkerIdleTimer(state);
    state.busy = true;
    state.pending = {
      requestId,
      startedAt,
      cleanup,
      resolve: (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      },
      reject: settleReject
    };
    signal?.addEventListener?.('abort', handleAbort, { once: true });
    try {
      state.worker.postMessage({ type: 'run', requestId, payload: workerData });
    } catch (err) {
      if (state.pending?.requestId === requestId) {
        state.pending = null;
        state.busy = false;
      }
      settleReject(new Error(err && err.message ? err.message : 'rag_worker_post_failed'));
    }
  });
}

async function runRagWorker(workerData, signal, options: any = {}) {
  return await prepareRag(workerData, {
    signal,
    abortReason: 'rag_worker_aborted',
    mode: 'inline_memory',
    createMcpClient: options.createMcpClient
  });
}

function createChatService(options) {
  installEmbeddingHost();
  installWikiSearchProjectionHost();
  const {
    getRuntimeState,
    onLog,
    historyStore,
    dataRoot,
    workspaceMemory,
    resolveAgenticWorkspaceBackend
  } = options;
  const log = typeof onLog === 'function' ? onLog : () => {};
  const preload = preloadRagModules();
  log(`rag_modules_preloaded loaded=${preload.loaded.length} errors=${preload.errors.length}`);
  if (preload.errors.length) {
    log(`rag_modules_preload_errors ${preload.errors.join(' | ')}`);
  }

  function logWorkspaceMemoryError(reqId, operation) {
    try { log(`req_id=${reqId} workspace_memory_${operation}_failed`); }
    catch { /* A memory diagnostic must not interrupt a user turn. */ }
  }

  function getLiveSettings() {
    const runtimeState = getRuntimeState?.() || {};
    const config = runtimeState.appliedConfig || {};
    const upstreamTimeoutMs = Number(config?.upstream?.timeoutMs || 900000);
    const apiPaths = normalizeApiPaths(config?.apiPaths);
    return {
      upstreamTimeoutMs,
      upstreamBaseUrl: String(config?.upstream?.baseUrl || '').trim(),
      upstreamToken: String(runtimeState?.upstreamToken || '').trim(),
      personalSystemPrompt: config?.chat?.personalSystemPrompt,
      ragEnabledDefault: Object.prototype.hasOwnProperty.call(config?.rag || {}, 'enabledDefault')
        ? Boolean(config.rag.enabledDefault)
        : true,
      ragBudgets: {
        contextMaxCharsTotal: Number(config?.rag?.contextMaxCharsTotal || 64000),
        contextDocsMaxChars: Number(config?.rag?.contextDocsMaxChars || 52000)
      },
      ragDefaults: {
        docTopKDefault: Number(config?.rag?.docTopKDefault || 25)
      },
      ragConfig: config?.rag || {},
      agenticConfig: config?.agentic || {},
      wikiConfig: config?.wiki || {},
      apiPaths,
      upstreamConfig: {
        baseUrl: String(config?.upstream?.baseUrl || '').trim(),
        fileWriteChunkingEnabled: config?.upstream?.fileWriteChunkingEnabled === true,
        fileWriteChunkMaxChars: config?.upstream?.fileWriteChunkMaxChars ?? 4000,
        model: String(config?.upstream?.model || '').trim(),
        modelMeta: config?.upstream?.modelMeta || {},
        modelOverrides: config?.upstream?.modelOverrides || {},
        apiPaths,
        token: String(runtimeState?.upstreamToken || '').trim(),
        timeoutMs: upstreamTimeoutMs,
        upstreamMaxBytes: Number(config?.rag?.upstreamMaxBytes || 0) || undefined,
        maxBodyBytes: Number(config?.rag?.upstreamMaxBytes || 0) || undefined
      },
      modelOverrides: config?.upstream?.modelOverrides || {},
      modelMeta: config?.upstream?.modelMeta || {},
      defaultModelId: String(config?.upstream?.model || '').trim()
    };
  }

  const agenticServices = {
    dataRoot, workspaceMemory, resolveAgenticWorkspaceBackend, getRuntimeState, logWorkspaceMemoryError,
    historyStore, onLog, options
  };

  function prepareChatRequest(body, live, reqId, res) {
    body = normalizeDesktopChatRequest(body, { ragEnabled: live.ragEnabledDefault, docTopK: live.ragDefaults?.docTopKDefault });
    const validation = validateRequestBody(body);
    if (!validation.ok) {
      onLog(`req_id=${reqId} validation_error code=${validation.code}`);
      jsonError(res, validation.status, validation.message, validation.code);
      return;
    }

    const { selectedKbId, explicitDocKb, ignoredLegacyKbId } = resolveKbSelection({}, body?.metadata, {});
    const threadId = String(body?.metadata?.thread_id || 'default').trim() || 'default';
    const clientRequestId = String(body?.metadata?.client_request_id || '').trim().slice(0, 128);
    const requestAttachments = sanitizeChatAttachmentList(body?.metadata?.attachments);
    const ragEnabled = body?.metadata?.rag?.enabled ?? live.ragEnabledDefault;
    const ragAlreadyApplied = body?.metadata?.rag?.applied === true;
    const preparedRagTrace = body?.metadata?.rag_trace && typeof body.metadata.rag_trace === 'object'
      ? body.metadata.rag_trace
      : {};
    const agenticMetadata = body?.metadata?.agentic && typeof body.metadata.agentic === 'object' ? body.metadata.agentic : {};
    const agenticEnabled = agenticMetadata.enabled === true;
    const modelProfile = resolveOpenAiModelProfile(body.model, { ...live.modelMeta, baseUrl: live.upstreamConfig?.baseUrl }, live.modelOverrides);
    const personalPrompt = agenticEnabled ? null : personalSystemMessage(live.personalSystemPrompt);
    if (personalPrompt) {
      body = { ...body, messages: injectAfterFirstSystem(body.messages, personalPrompt) };
    }
    const persistChatHistory = !agenticEnabled || agenticMetadata.include_chat_history === true || agenticMetadata.includeChatHistory === true;
    const preRagEnabled = Boolean(ragEnabled && !agenticEnabled && !ragAlreadyApplied);
    const ragContextOnly = Boolean(ragEnabled && !agenticEnabled);
    const continuationSpec = shouldUseContinuationProtocol(body, agenticEnabled)
      ? { sentinel: createContinuationSentinel(reqId) }
      : null;
    const { safeDocTopK } = resolveTopK(body?.metadata?.rag, live.ragDefaults);
    const lastUserMessage = [...body.messages].reverse().find((m) => m.role === 'user');
    const userText = extractTextContent(lastUserMessage?.content).trim();
    return {
      reqId, live, body, selectedKbId, explicitDocKb, ignoredLegacyKbId, threadId, clientRequestId,
      requestAttachments, ragEnabled, preparedRagTrace, ragAlreadyApplied, agenticMetadata, agenticEnabled,
      modelProfile, persistChatHistory, preRagEnabled, ragContextOnly, continuationSpec, safeDocTopK, userText
    };
  }

  function retrieveChatContext(turn, signal) {
    const { body, live, modelProfile, userText, safeDocTopK, continuationSpec } = turn;
    return runRagWorker({
      dataRoot,
      queryForRetrieval: userText,
      safeDocTopK,
      ragConfig: live.ragConfig,
      agenticConfig: live.agenticConfig,
      wikiConfig: live.wikiConfig,
      upstreamConfig: live.upstreamConfig,
      modelProfile,
      requestBody: forwardChatBody(body),
      model: body.model,
      stream: body.stream,
      messages: withContinuationProtocolMessages(body.messages, continuationSpec),
      budgets: live.ragBudgets
    }, signal, { createMcpClient: options.createMcpClient });
  }

  function prepareChatModelInput(turn, ragResult, run, res) {
    const { live, body, modelProfile, continuationSpec, ragEnabled, agenticEnabled, ragContextOnly } = turn;
    const docHits = Array.isArray(ragResult?.docHits) ? ragResult.docHits : [];
    run.ragTrace = ragResult?.ragTrace && typeof ragResult.ragTrace === 'object' ? ragResult.ragTrace : {};
    const ragTraceHeader = ragTraceHeaderValue(run.ragTrace);
    if (ragEnabled && ragTraceHeader) {
      res.setHeader('X-Rag-Trace', ragTraceHeader);
    }
    if (ragResult?.error) {
      const status = Number(ragResult.error.status || 413);
      const code = String(ragResult.error.code || 'upstream_body_too_large');
      const message = String(ragResult.error.message || 'Request body exceeds upstream prompt budget');
      jsonError(res, status, message, code, 'invalid_request_error');
      return;
    }
    let upstreamBody = {
      ...buildUpstreamBody(body, false),
      messages: Array.isArray(ragResult?.messages) ? ragResult.messages : body.messages
    };
    const budgetedUpstreamBody = agenticEnabled || ragContextOnly
      ? { body: upstreamBody, trace: run.ragTrace, error: null }
      : fitChatBodyToByteBudget({
          body: upstreamBody,
          ragConfig: live.ragConfig,
          trace: run.ragTrace
        });
    upstreamBody = budgetedUpstreamBody.body;
    run.ragTrace = budgetedUpstreamBody.trace && typeof budgetedUpstreamBody.trace === 'object'
      ? budgetedUpstreamBody.trace
      : run.ragTrace;
    if (ragContextOnly) {
      upstreamBody = {
        ...upstreamBody,
        messages: withContinuationProtocolMessages(upstreamBody.messages, continuationSpec)
      };
      const checkedBody = prepareBudgetedAttemptBody(upstreamBody, { modelProfile, ragConfig: live.ragConfig, ragContextOnly });
      const contextState = contextWindowState({ body: checkedBody, model: checkedBody.model, modelProfile, autoCompactThreshold: live.ragConfig?.autoCompactThreshold });
      run.ragTrace = {
        ...run.ragTrace,
        ...traceForContextWindow(contextState),
        context_window_hard_tokens: Math.ceil(contextState.thresholds.hard),
        estimated_total_input_tokens: contextState.estimatedInputTokens,
        upstream_prompt_budget_policy: 'context_window_tokens',
        upstream_prompt_budget_bytes: null,
        upstream_prompt_budget_target_bytes: null,
        upstream_prompt_estimated_bytes: Buffer.byteLength(JSON.stringify(checkedBody), 'utf8')
      };
    }
    if (ragEnabled) {
      const updatedTraceHeader = ragTraceHeaderValue(run.ragTrace);
      if (updatedTraceHeader) res.setHeader('X-Rag-Trace', updatedTraceHeader);
    }
    if (budgetedUpstreamBody.error) {
      const status = Number(budgetedUpstreamBody.error.status || 413);
      const code = String(budgetedUpstreamBody.error.code || 'upstream_body_too_large');
      const message = String(budgetedUpstreamBody.error.message || 'Request body exceeds upstream input hard cap');
      jsonError(res, status, message, code, 'invalid_request_error');
      return;
    }
    return { upstreamBody, docHits };
  }

  async function runUpstreamChat(turn, prepared, run, output) {
    const { res, history, logStreamEvent, isStream } = output;
    const { reqId, body, live, modelProfile, preRagEnabled, agenticEnabled, continuationSpec, ragContextOnly, userText } = turn;
    const { upstreamBody, docHits } = prepared;
    const { rememberStreamHistoryPartial, appendCompletedHistoryTurn } = history;
    const recordRagCompletion = (completed, source, extra = {}) => {
      appendCompletedHistoryTurn(extractAssistantTextFromCompletionPayload(completed.payload), {
        streamed: isStream,
        source,
        continuation_count: completed.continuationCount,
        empty_retry_count: completed.emptyRetryCount,
        ...reasoningMetadata(completed.reasoningText),
        rag_trace: run.ragTrace,
        ...extra
      });
    };
    const requestSignal = run.signal;
    const controller = new AbortController();
    let timer: any = null;
    const armUpstreamTimeout = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        run.abortReason = 'upstream_timeout';
        controller.abort('upstream_timeout');
      }, live.upstreamTimeoutMs);
    };
    armUpstreamTimeout();
    const abortByRequest = () => {
      const reason = String(requestSignal.reason || '').trim() || 'client_disconnected';
      if (!controller.signal.aborted) {
        run.abortReason = run.abortReason || reason;
        controller.abort(reason);
      }
    };
    if (requestSignal.aborted) {
      abortByRequest();
    } else {
      requestSignal.addEventListener('abort', abortByRequest, { once: true });
    }

    try {
      const onAttempt = (url, retry = null) => onLog(
        `req_id=${reqId} upstream_chat_attempt=${url}` +
        (retry ? ` retry=${retry.attempt} delay_ms=${retry.delayMs} reason=${llmTransportErrorMessage(retry.error)}` : '')
      );
      const onContinue = (count, reason) => onLog(`req_id=${reqId} continuation=${count} reason=${reason || '-'}`);
      const modelRequest = {
        baseUrl: live.upstreamBaseUrl,
        token: live.upstreamToken,
        upstreamBody,
        modelProfile,
        signal: controller.signal,
        onAttempt,
        onContinue,
        continuationSpec,
        ragConfig: live.ragConfig,
        ragContextOnly,
        apiPaths: live.apiPaths
      };
      const onStreamEvent = (line) => {
        rememberStreamHistoryPartial(line);
        logStreamEvent(line);
      };
      if (
        preRagEnabled &&
        shouldUseLongContextSynthesis({
          agenticEnabled,
          docHits,
          ragTrace: run.ragTrace,
          ragConfig: live.ragConfig,
          metadata: body?.metadata
        })
      ) {
        onLog(`req_id=${reqId} long_context_synthesis_start docs=${docHits.length}`);
        const stopSynthesisHeartbeat = isStream ? startSseHeartbeat(res, { kind: 'rag' }) : () => {};
        let lastProgressAt = 0;
        const onSynthesisActivity = () => {
          armUpstreamTimeout();
          if (isStream && !res.destroyed && !res.writableEnded && Date.now() - lastProgressAt >= 1000) {
            lastProgressAt = Date.now();
            res.write(': rag-synthesis-progress\n\n');
          }
        };
        let completed;
        try {
          completed = await completeLongContextRagSynthesis({
            ...modelRequest,
            body,
            docHits,
            budgets: live.ragBudgets,
            userText,
            onAttempt: (url) => {
              onSynthesisActivity();
              onAttempt(url);
            },
            onActivity: onSynthesisActivity,
            res: isStream ? res : null,
            onStreamEvent,
            onLog: (line) => onLog(`req_id=${reqId} ${line}`)
          });
        } finally {
          stopSynthesisHeartbeat();
        }
        if (!completed.ok) {
          const payload = completed.payload || upstreamErrorPayload(completed.status, completed.text);
          if (!res.headersSent) {
            res.writeHead(completed.status, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(payload));
          } else if (!res.writableEnded) {
            res.end(`data: ${JSON.stringify(payload)}\n\n`);
          }
          return;
        }
        recordRagCompletion(completed, isStream ? 'upstream_long_context_stream' : 'upstream_long_context', {
          long_context_synthesis: (completed as any).longContextSynthesis
        });
        if (isStream) {
          if (!res.writableEnded) res.end();
          return;
        }
        writeJson(res, completed.status || 200, completed.payload);
        return;
      }
      if (isStream) {
        const budgetedRagStream = ragContextOnly;
        if (budgetedRagStream) {
          run.ragTrace = {
            ...run.ragTrace,
            large_rag_stream_mode: 'upstream_stream'
          };
          const updatedTraceHeader = ragTraceHeaderValue(run.ragTrace);
          if (updatedTraceHeader) res.setHeader('X-Rag-Trace', updatedTraceHeader);
          onLog(
            `req_id=${reqId} large_rag_stream_mode=upstream_stream upstream_prompt_estimated_bytes=${Number(run.ragTrace.upstream_prompt_estimated_bytes || 0)}`
          );
        }
        const streamed = await relayStreamWithContinuation({
          ...modelRequest,
          res,
          onStreamEvent,
          onStreamActivity: armUpstreamTimeout,
          deferEnd: true
        });
        const completedStreamMode = streamed.transportMode === 'json_sse_compat'
          ? 'json_sse_compat'
          : 'upstream_stream';
        if (budgetedRagStream && run.ragTrace.large_rag_stream_mode !== completedStreamMode) {
          run.ragTrace = {
            ...run.ragTrace,
            large_rag_stream_mode: completedStreamMode
          };
          onLog(
            `req_id=${reqId} large_rag_stream_mode=${completedStreamMode} upstream_prompt_estimated_bytes=${Number(run.ragTrace.upstream_prompt_estimated_bytes || 0)}`
          );
        }
        appendCompletedHistoryTurn(streamed.assistantText, {
          streamed: true,
          source: 'upstream',
          done_seen: streamed.doneSeen,
          continuation_count: streamed.continuationCount,
          ...reasoningMetadata((streamed as any).reasoningText),
          rag_trace: run.ragTrace
        });
        if (!res.writableEnded) res.end();
        return;
      }

      const completed = await completeNonStreamWithContinuation({
        ...modelRequest,
        onActivity: armUpstreamTimeout
      });
      if (!completed.ok) {
        if (
          shouldAttemptRagErrorFallback({
            completed,
            preRagEnabled,
            isStream,
            agenticEnabled,
            docHits,
            ragTrace: run.ragTrace,
            ragConfig: live.ragConfig
          })
        ) {
          const strategy = 'compact_retry_on_upstream_error';
          const contextCapacity = contextCapacityFromCompleted(completed);
          onLog(`req_id=${reqId} rag_upstream_error_fallback_start status=${completed.status} strategy=${strategy}`);
          run.ragTrace = annotateRagErrorFallback(run.ragTrace, {
            reason: `upstream_${completed.status || 'error'}`,
            status: completed.status,
            strategy,
            success: false
          });
          const fallbackCompleted = await completeCompactRagErrorFallback({
            ...modelRequest,
            originalMessages: body.messages,
            docHits,
            ragTrace: run.ragTrace,
            budgets: live.ragBudgets,
            metadata: body?.metadata,
            userText,
            onActivity: armUpstreamTimeout,
            contextCapacity
          });
          run.ragTrace = annotateRagErrorFallback(run.ragTrace, {
            reason: `upstream_${completed.status || 'error'}`,
            status: completed.status,
            retryStatus: fallbackCompleted.status,
            strategy,
            success: fallbackCompleted.ok === true,
            fallbackTrace: (fallbackCompleted as any).fallbackTrace,
            longContextSynthesis: (fallbackCompleted as any).longContextSynthesis
          });
          const updatedTraceHeader = ragTraceHeaderValue(run.ragTrace);
          if (preRagEnabled && updatedTraceHeader) {
            res.setHeader('X-Rag-Trace', updatedTraceHeader);
          }
          if (fallbackCompleted.ok) {
            onLog(`req_id=${reqId} rag_upstream_error_fallback_success status=${completed.status} strategy=${strategy}`);
            writeJson(res, fallbackCompleted.status || 200, fallbackCompleted.payload);
            recordRagCompletion(fallbackCompleted, 'upstream_compact_fallback');
            return;
          }
          onLog(
            `req_id=${reqId} rag_upstream_error_fallback_failed status=${completed.status} retry_status=${fallbackCompleted.status || 0} strategy=${strategy}`
          );
        }
        const payload = completed.payload || upstreamErrorPayload(completed.status, completed.text);
        res.writeHead(completed.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(payload));
        return;
      }
      writeJson(res, completed.status || 200, completed.payload);
      const assistant = extractAssistantTextFromCompletionPayload(completed.payload);
      appendCompletedHistoryTurn(assistant, {
        streamed: false,
        source: 'upstream',
        continuation_count: completed.continuationCount,
        ...reasoningMetadata((completed as any).reasoningText),
        rag_trace: run.ragTrace
      });
      return;
    } finally {
      clearTimeout(timer);
      requestSignal.removeEventListener?.('abort', abortByRequest);
    }
  }

  function handleChatFailure(err, turn, run, res, history) {
    const { reqId, body } = turn;
    const { abortReason, signal: requestSignal, ragTrace } = run;
    const { streamHistoryPartial, appendCompletedHistoryTurn } = history;
    const errorMessage = llmTransportErrorMessage(err, 'unknown_error');
    onLog(`req_id=${reqId} provider_error=${errorMessage}`);
    const failResponse = (status, message, code, type = 'api_error') => {
      if (res.destroyed || res.writableEnded) return;
      if (!res.headersSent) {
        jsonError(res, status, message, code, type);
      } else {
        // HTTP status is already 200 after the first chunk. Carry the error
        // inside SSE so the desktop client cannot report a truncated answer
        // as a successful completion.
        res.end(`data: ${JSON.stringify({ error: { message, type, param: null, code } })}\n\n`);
      }
    };
    const partialAssistantText = String(err?.assistantText || err?.partialAssistantText || streamHistoryPartial.assistantText || '').trim();
    const partialReasoningText = String(err?.reasoningText || err?.partialReasoningText || streamHistoryPartial.reasoningText || '').trim();
    const persistPartialStreamHistory = (extra = {}) => {
      if (!body?.stream || (!partialAssistantText && !partialReasoningText)) return;
      appendCompletedHistoryTurn(partialAssistantText, {
        streamed: true,
        source: 'upstream_partial',
        stream_error: errorMessage.slice(0, 500),
        done_seen: err?.streamDoneSeen === true,
        ...reasoningMetadata(partialReasoningText),
        rag_trace: ragTrace,
        ...extra
      });
    };
    const isAbortLike = err?.name === 'AbortError' || requestSignal.aborted || abortReason === 'upstream_timeout' || /(client_disconnected|upstream_timeout)/.test(String(err?.message || ''));
    if (isAbortLike) {
      const reason = String(err?.cause || '').trim() || String(err?.reason || '').trim() || '';
      const normalized = reason ? reason : (String(err?.message || '').includes('client_disconnected') ? 'client_disconnected' : '');
      const finalReason = abortReason || normalized;
      const streamFinishReason = String(err?.streamFinishReason || '').trim();
      persistPartialStreamHistory({
        source: finalReason === 'client_disconnected' ? 'upstream_canceled' : 'upstream_partial',
        canceled: true,
        abort_reason: finalReason || 'aborted',
        ...(streamFinishReason ? { stream_finish_reason: streamFinishReason } : {})
      });
      if (finalReason === 'client_disconnected') {
        onLog(`req_id=${reqId} client_disconnected`);
        return;
      }
      failResponse(504, 'Upstream timeout', 'upstream_timeout');
      return;
    }
    if (err?.code === 'upstream_input_too_large' || String(err?.message || '').includes('upstream_input_too_large')) {
      failResponse(413, err?.message || 'Request body exceeds upstream input hard cap', 'upstream_input_too_large', 'invalid_request_error');
      return;
    }
    if (err?.code === 'context_window_input_too_large' || String(err?.message || '').includes('context_window_input_too_large')) {
      failResponse(413, err?.message || 'Request exceeds model context window', 'context_window_input_too_large', 'invalid_request_error');
      return;
    }
    if (err?.code === 'invalid_generation_options' || /^(invalid_generation_option|unsupported_generation_option|unsupported_reasoning_effort|conflicting_generation_options|conflicting_thinking_options|generation_output_exceeds_model_limit)/.test(String(err?.message || ''))) {
      failResponse(400, err.message, 'invalid_generation_options', 'invalid_request_error');
      return;
    }
    if (res.headersSent && (partialAssistantText || partialReasoningText)) {
      persistPartialStreamHistory();
    }
    failResponse(502, `Upstream error: ${errorMessage}`, 'upstream_bad_response');
  }

  async function writeLocalChatResponse(model, ragTrace, { res, logStreamEvent, history, isStream }) {
    const answer = 'MVP 로컬 응답입니다. 현재 upstream 미설정 상태입니다.';
    if (isStream) {
      await writeMockStream(res, model, answer, logStreamEvent);
      history.appendCompletedHistoryTurn(answer, { streamed: true, source: 'mock', rag_trace: ragTrace });
      return;
    }

    writeJson(res, 200, {
      id: `chatcmpl-${cryptoRandomId()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: answer },
          finish_reason: 'stop'
        }
      ],
      usage: {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0
      }
    });
    history.appendCompletedHistoryTurn(answer, { streamed: false, source: 'mock', rag_trace: ragTrace });
  }

  async function handleChat(body, signal, res) {
    const reqId = requestId();
    const live = getLiveSettings();
    res.setHeader('X-Request-Id', reqId);
    if (signal.aborted) throw createAbortError(signal.reason);

    const turn = prepareChatRequest(body, live, reqId, res);
    if (!turn) return;
    let agentic;
    if (turn.agenticEnabled) {
      agentic = prepareAgenticChatWorkspace(turn, res, agenticServices);
      if (!agentic) return;
      if (agentic.connectWorkspace && !await agentic.connectWorkspace(signal)) return;
      turn.body.stream = true;
    }
    const { ragEnabled, ragAlreadyApplied, preRagEnabled, agenticEnabled, safeDocTopK } = turn;
    const history = createTurnHistory(turn, historyStore, log);
    history.appendSubmittedHistoryUser(turn.requestAttachments.length ? { attachments: turn.requestAttachments } : {});
    if (turn.explicitDocKb) {
      onLog(`req_id=${reqId} legacy_kb_metadata_ignored kb_id=${turn.ignoredLegacyKbId || '-'}`);
    }
    const requestAbortController = new AbortController();
    const requestSignal = requestAbortController.signal;
    const run = { signal: requestSignal, abortReason: '', ragTrace: {} };
    const abortByClient = () => {
      if (!requestSignal.aborted) {
        run.abortReason = 'client_disconnected';
        requestAbortController.abort('client_disconnected');
      }
    };
    signal.addEventListener('abort', abortByClient, { once: true });
    if (signal.aborted) abortByClient();
    res.on('close', () => {
      if (!res.writableEnded) abortByClient();
    });

    try {
      const context = preRagEnabled
        ? await retrieveChatContext(turn, requestSignal)
        : { docHits: [], messages: turn.body.messages, ragTrace: turn.preparedRagTrace };
      const prepared = prepareChatModelInput(turn, context, run, res);
      if (!prepared) return;
      const { docHits } = prepared;
      const { ragTrace } = run;
      const isStream = Boolean(turn.body.stream);
      let streamLogChunks = 0;
      const logStreamEvent = (line) => {
        streamLogChunks += 1;
        if (String(line || '').includes('[DONE]')) {
          onLog(`req_id=${reqId} stream_done chunks=${streamLogChunks}`);
        }
      };
      onLog(
        `req_id=${reqId} rag=${ragEnabled} rag_applied=${ragAlreadyApplied} pre_rag=${preRagEnabled} agentic=${agenticEnabled} stream=${isStream} wiki_top_k=${safeDocTopK}`
      );
      if (preRagEnabled) {
        onLog(`req_id=${reqId} rag_result ${summarizeRagHit('wiki', docHits)}`);
        onLog(`req_id=${reqId} rag_trace ${summarizeRagTrace(ragTrace)}`);
      }

      const output = { res, history, logStreamEvent, isStream };
      if (agentic?.executeOptions) {
        await runAgenticChat(turn, agentic, run, output, agenticServices);
        return;
      }
      if (live.upstreamBaseUrl) {
        await runUpstreamChat(turn, prepared, run, output);
        return;
      }

      await writeLocalChatResponse(turn.body.model, ragTrace, output);
    } catch (err) {
      handleChatFailure(err, turn, run, res, history);
    } finally {
      signal.removeEventListener('abort', abortByClient);
    }
  }

  if (RAG_WORKER_KEEP_ALIVE && !isMemoryWikiConfig(getLiveSettings().wikiConfig)) {
    try {
      ensureReusableRagWorker();
      log('rag_worker_keepalive_started');
    } catch (err) {
      log(`rag_worker_keepalive_start_failed ${err?.message || String(err)}`);
    }
  }

  const active = new Map<AbortController, Promise<void>>();
  let closed = false;
  return {
    request(body, { signal = new AbortController().signal }: any = {}) {
      if (closed) return Promise.reject(new Error('chat_service_closed'));
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      const { res, response } = createChatResponse(controller.signal);
      const task = Promise.resolve().then(() => handleChat(body, controller.signal, res))
        .catch((err) => res.fail(err))
        .finally(() => {
          signal.removeEventListener('abort', abort);
          active.delete(controller);
        });
      active.set(controller, task);
      return response;
    },
    async closeAsync() {
      closed = true;
      for (const controller of active.keys()) controller.abort('app_shutdown');
      await Promise.allSettled([...active.values()]);
      terminateReusableRagWorker();
    }
  };
}

module.exports = {
  createChatService,
  __test: {
    validateRequestBody,
    buildUpstreamBody,
    prepareBudgetedAttemptBody,
    extractTextContent,
    sanitizeChatAttachmentList,
    resolveKbSelection,
    resolveTopK,
    compactAgenticEvent,
    agenticEventLogLabel,
    logAgenticRecoveryDetail,
    compactRagTraceForHeader,
    preloadRagModules,
    startSseHeartbeat,
    isRagWorkerKeepAliveEnabled: () => RAG_WORKER_KEEP_ALIVE
  }
};
