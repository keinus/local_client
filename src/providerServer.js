const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { buildContextMessage, injectAfterFirstSystem, selectContextHits } = require('./contextAssembler');
const { normalizeError } = require('./errors');
const { buildChatCompletionUrls, fetchModelCatalog, fallbackModelCatalog, modelCatalogPayload } = require('./modelCatalog');
const { shiftSseFrames, extractSseDataLines } = require('./sse');

function jsonError(res, status, message, code, type = 'invalid_request_error') {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(
    JSON.stringify({
      error: {
        message,
        type,
        param: null,
        code
      }
    })
  );
}

function requestId() {
  return crypto.randomUUID();
}

function extractTextContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function writeJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function extractAssistantTextFromCompletionPayload(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  return extractTextContent(content).trim();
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
    Number.isFinite(docTopKRaw) && docTopKRaw > 0 ? docTopKRaw : Number((defaults && defaults.docTopKDefault) || 8);
  return {
    safeDocTopK: Math.max(1, Math.min(docTopK, 20))
  };
}

function compactLogField(value, maxChars = 96) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '-';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3))}...`;
}

function collectRetrievalWarnings(hits) {
  return [...new Set((Array.isArray(hits) ? hits : []).map((hit) => String(hit?.retrieval_warning || '').trim()).filter(Boolean))];
}

function summarizeRagHit(kind, hits) {
  const rows = Array.isArray(hits) ? hits : [];
  if (!rows.length) {
    return `${kind}_hits=0`;
  }

  const top = rows[0] || {};
  const warnings = collectRetrievalWarnings(rows);
  const denseBackend = String(top?.dense_backend || '-');
  const sparseBackend = String(top?.sparse_backend || '-');
  const topRef =
    kind === 'doc' || kind === 'wiki'
      ? compactLogField(top?.title || top?.source_uri || top?.matched_child_id || '')
      : compactLogField(top?.repo_rel_path || top?.path || '');
  const topScore = Number(top?.rerank_score ?? top?.score ?? 0);
  const topClass = compactLogField(top?.query_class || '', 24);
  const expansionProvider = compactLogField(top?.query_expansion_effective_provider || top?.query_expansion_provider || '', 24);
  return [
    `${kind}_hits=${rows.length}`,
    `${kind}_backend=${denseBackend}+${sparseBackend}`,
    `${kind}_degraded=${Boolean(rows.some((row) => row?.degraded_mode))}`,
    `${kind}_warn=${compactLogField(warnings.join(','), 64)}`,
    `${kind}_class=${topClass}`,
    `${kind}_expand=${expansionProvider}`,
    `${kind}_top=${topRef}`,
    `${kind}_score=${topScore.toFixed(3)}`
  ].join(' ');
}

function summarizeRagTrace(trace = {}) {
  if (!trace || typeof trace !== 'object') return 'rag_trace=-';
  return [
    `retrieved=${Number(trace.retrieved_count || 0)}`,
    `selected=${Number(trace.selected_before_budget_count || 0)}`,
    `included=${Number(trace.included_count || 0)}`,
    `compacted=${Number(trace.compacted_count || 0)}`,
    `clipped=${Number(trace.clipped_count || 0)}`,
    `omitted=${Number(trace.omitted_count || 0)}`,
    `chars=${Number(trace.context_chars || 0)}`,
    `docs_budget=${Number(trace.context_docs_budget || 0)}`,
    `compact_attempted=${Boolean(trace.compaction_attempted)}`,
    `compact_strategy=${compactLogField(trace.compaction_strategy || '', 32)}`,
    `compact_target=${Number(trace.compaction_target_chars || 0)}`
  ].join(' ');
}

function compactRagTraceForHeader(trace = {}) {
  if (!trace || typeof trace !== 'object') return {};
  return {
    requested_top_k: Number(trace.requested_top_k || 0),
    retrieved_count: Number(trace.retrieved_count || 0),
    selected_before_budget_count: Number(trace.selected_before_budget_count || 0),
    included_count: Number(trace.included_count || 0),
    compacted_count: Number(trace.compacted_count || 0),
    clipped_count: Number(trace.clipped_count || 0),
    omitted_count: Number(trace.omitted_count || 0),
    context_chars: Number(trace.context_chars || 0),
    context_docs_budget: Number(trace.context_docs_budget || 0),
    context_total_budget: Number(trace.context_total_budget || 0),
    compaction_attempted: Boolean(trace.compaction_attempted),
    compaction_strategy: String(trace.compaction_strategy || ''),
    balanced_compaction: Boolean(trace.balanced_compaction),
    compaction_target_chars: Number(trace.compaction_target_chars || 0),
    compaction_candidate_count: Number(trace.compaction_candidate_count || 0),
    compaction_reduced_included_count: Boolean(trace.compaction_reduced_included_count),
    included_hits: Array.isArray(trace.included_hits)
      ? trace.included_hits.slice(0, 20).map((row) => ({
          citation_id: String(row?.citation_id || ''),
          source_uri: String(row?.source_uri || ''),
          title: String(row?.title || ''),
          section_path: String(row?.section_path || ''),
          matched_child_id: String(row?.matched_child_id || ''),
          start_line: Number(row?.start_line || 0),
          end_line: Number(row?.end_line || 0),
          pack: String(row?.pack || ''),
          score: Number(row?.score || 0)
        }))
      : [],
    omitted_hits: Array.isArray(trace.omitted_hits) ? trace.omitted_hits.slice(0, 8) : []
  };
}

function ragTraceHeaderValue(trace = {}) {
  try {
    return Buffer.from(JSON.stringify(compactRagTraceForHeader(trace)), 'utf8').toString('base64');
  } catch {
    return '';
  }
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
  for (const msg of body.messages) {
    if (!msg || !['system', 'user', 'assistant', 'tool'].includes(msg.role)) {
      return { ok: false, status: 400, message: 'invalid role', code: 'invalid_role' };
    }
    if (typeof msg.content !== 'string' && !Array.isArray(msg.content)) {
      return { ok: false, status: 400, message: 'invalid content', code: 'invalid_messages' };
    }
    if (Array.isArray(msg.content)) {
      const valid = msg.content.every(
        (part) => part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string'
      );
      if (!valid) {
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
  if (body.max_tokens != null) {
    const maxTokens = Number(body.max_tokens);
    if (!Number.isInteger(maxTokens) || maxTokens <= 0) {
      return { ok: false, status: 400, message: 'max_tokens must be positive integer', code: 'invalid_messages' };
    }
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

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject({ status: 413, message: 'Request entity too large', code: 'request_too_large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw));
      } catch {
        reject({ status: 400, message: 'Invalid JSON', code: 'invalid_json' });
      }
    });

    req.on('error', (err) => reject({ status: 500, message: err.message, code: 'internal_error' }));
  });
}

function writeSseHeaders(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  });
}

function createChunk(model, delta, finishReason = null) {
  return {
    id: `chatcmpl-${cryptoRandomId()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason
      }
    ]
  };
}

function cryptoRandomId() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function createAbortError(reason = 'aborted') {
  const err = new Error(String(reason || 'aborted'));
  err.name = 'AbortError';
  err.reason = reason;
  return err;
}

async function relayUpstreamStream(upstreamResp, res, onStreamEvent) {
  if (!upstreamResp.body) {
    throw new Error('upstream_stream_missing_body');
  }
  writeSseHeaders(res);
  const reader = upstreamResp.body.getReader();
  const decoder = new TextDecoder();
  let doneSeen = false;
  let carry = '';
  let assistantText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    carry += decoder.decode(value, { stream: true });
    const shifted = shiftSseFrames(carry);
    carry = shifted.remaining;
    for (const frame of shifted.frames) {
      if (!frame.trim()) continue;

      const dataLines = extractSseDataLines(frame);
      if (dataLines.length > 0) {
        const data = dataLines.join('\n');
        if (data === '[DONE]') {
          doneSeen = true;
        } else {
          const parsed = parseJsonSafe(data);
          if (!parsed) {
            throw new Error('invalid_upstream_sse_json');
          }
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string') {
            assistantText += delta;
          }
        }
      }

      const raw = `${frame}\n\n`;
      res.write(raw);
      onStreamEvent(raw);
    }
  }

  carry += decoder.decode();
  const flushed = shiftSseFrames(carry);
  carry = flushed.remaining;
  for (const frame of flushed.frames) {
    if (!frame.trim()) continue;
    const dataLines = extractSseDataLines(frame);
    if (dataLines.length > 0) {
      const data = dataLines.join('\n');
      if (data === '[DONE]') {
        doneSeen = true;
      } else {
        const parsed = parseJsonSafe(data);
        if (!parsed) {
          throw new Error('invalid_upstream_sse_json');
        }
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string') {
          assistantText += delta;
        }
      }
    }
    const raw = `${frame}\n\n`;
    res.write(raw);
    onStreamEvent(raw);
  }

  const tail = carry.trim();
  if (tail) {
    onStreamEvent(`stream_tail=${tail}`);
  }
  if (!doneSeen) {
    onStreamEvent('stream_truncated');
  }
  res.end();
  return { doneSeen, assistantText: assistantText.trim() };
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

async function forwardNonStream(upstreamResp, res) {
  const text = await upstreamResp.text();
  res.writeHead(upstreamResp.status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(text);
  return {
    status: upstreamResp.status,
    payload: parseJsonSafe(text)
  };
}

async function fetchUpstreamChatCompletion({ baseUrl, token, upstreamBody, signal, onAttempt }) {
  const urls = buildChatCompletionUrls(baseUrl);
  if (!urls.length) {
    throw new Error('upstream_chat_url_missing');
  }

  let fallbackResp = null;
  let fallbackUrl = '';
  for (const url of urls) {
    onAttempt?.(url);
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(upstreamBody),
      signal
    });

    if (resp.ok) {
      return { resp, url };
    }

    if (resp.status === 404 || resp.status === 405) {
      fallbackResp = resp;
      fallbackUrl = url;
      continue;
    }

    return { resp, url };
  }

  if (fallbackResp) {
    return { resp: fallbackResp, url: fallbackUrl };
  }

  throw new Error('upstream_chat_bad_response');
}

function buildUpstreamBody(body, ragEnabled, opts = {}) {
  const forwarded = {
    model: body.model,
    messages: body.messages,
    stream: Boolean(body.stream)
  };

  for (const key of ['temperature', 'top_p', 'max_tokens', 'stop']) {
    if (body[key] != null) forwarded[key] = body[key];
  }

  if (!ragEnabled) {
    return forwarded;
  }

  const selectedHits = selectContextHits({
    docHits: opts.docHits || []
  });
  const contextMessage = buildContextMessage({
    docHits: selectedHits.docHits,
    budgets: {
      contextMaxCharsTotal: Number(opts.contextMaxCharsTotal || 24000),
      contextDocsMaxChars: Number(opts.contextDocsMaxChars || 14000)
    }
  });
  forwarded.messages = injectAfterFirstSystem(forwarded.messages, contextMessage);
  return forwarded;
}

function startRagWorker(workerData, onMessage, onError, onExit) {
  const worker = new Worker(path.join(__dirname, 'workers', 'ragWorker.js'), { workerData });
  worker.on('message', onMessage);
  worker.on('error', onError);
  worker.on('exit', onExit);
  return worker;
}

function runRagWorkerOnce(workerData, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let worker;
    const cleanup = () => {
      signal?.removeEventListener?.('abort', handleAbort);
    };
    const settleResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const handleAbort = () => {
      if (settled) return;
      if (worker) {
        void worker.terminate();
      }
      settleReject(createAbortError(signal?.reason || 'rag_worker_aborted'));
    };

    if (signal?.aborted) {
      settleReject(createAbortError(signal.reason || 'rag_worker_aborted'));
      return;
    }

    worker = startRagWorker(
      workerData,
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'result') {
          settleResolve(msg.result || null);
          return;
        }
        if (msg.type === 'error') {
          const e = normalizeError(msg.error, 'rag_worker_failed');
          settleReject(new Error(`${e.code}:${e.message}`));
        }
      },
      (err) => {
        settleReject(new Error(err && err.message ? err.message : 'rag_worker_error'));
      },
      () => {
        settleReject(new Error('rag_worker_exited_without_result'));
      }
    );
    signal?.addEventListener?.('abort', handleAbort, { once: true });
  });
}

function normalizeRateLimit(value) {
  const limit = Number(value || 0);
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  return Math.floor(limit);
}

function createRateLimiter(maxPerMinute) {
  const defaultLimit = normalizeRateLimit(maxPerMinute);
  const windows = new Map();
  return {
    allow(key, overrideLimit) {
      const limit = normalizeRateLimit(overrideLimit == null ? defaultLimit : overrideLimit);
      if (limit <= 0) {
        return true;
      }
      const now = Date.now();
      const windowStart = now - (now % 60000);
      const k = String(key || 'default');
      const current = windows.get(k);
      if (!current || current.windowStart !== windowStart) {
        windows.set(k, { windowStart, count: 1 });
        return true;
      }
      if (current.count >= limit) {
        return false;
      }
      current.count += 1;
      return true;
    }
  };
}

function startProviderServer(options) {
  const {
    host,
    port,
    providerKey,
    getRuntimeState,
    onLog,
    historyStore,
    dataRoot
  } = options;
  const rateLimiter = createRateLimiter();

  function getLiveSettings() {
    const runtimeState = getRuntimeState?.() || {};
    const config = runtimeState.appliedConfig || {};
    const upstreamTimeoutMs = Number(config?.provider?.upstreamTimeoutMs || 60000);
    return {
      maxBodyBytes: Number(config?.provider?.requestBodyMaxBytes || 1048576),
      upstreamTimeoutMs,
      rateLimitRpm: Number(config?.provider?.rateLimitRpm || 0),
      upstreamBaseUrl: String(config?.upstream?.baseUrl || '').trim(),
      upstreamToken: String(runtimeState?.upstreamToken || '').trim(),
      ragEnabledDefault: Object.prototype.hasOwnProperty.call(config?.rag || {}, 'enabledDefault')
        ? Boolean(config.rag.enabledDefault)
        : true,
      ragBudgets: {
        contextMaxCharsTotal: Number(config?.rag?.contextMaxCharsTotal || 24000),
        contextDocsMaxChars: Number(config?.rag?.contextDocsMaxChars || 14000)
      },
      ragDefaults: {
        docTopKDefault: Number(config?.rag?.docTopKDefault || 8)
      },
      ragConfig: config?.rag || {},
      wikiConfig: config?.wiki || {},
      upstreamConfig: {
        baseUrl: String(config?.upstream?.baseUrl || '').trim(),
        model: String(config?.upstream?.model || '').trim(),
        token: String(runtimeState?.upstreamToken || '').trim(),
        timeoutMs: upstreamTimeoutMs
      },
      defaultModelId: String(config?.upstream?.model || '').trim()
    };
  }

  const server = http.createServer(async (req, res) => {
    const reqId = requestId();
    const live = getLiveSettings();
    res.setHeader('X-Request-Id', reqId);

    if (req.method === 'GET' && req.url === '/v1/models') {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${providerKey}`) {
        onLog(`req_id=${reqId} auth_failed`);
        jsonError(res, 401, 'Invalid API key', 'invalid_api_key');
        return;
      }

      if (!live.upstreamBaseUrl) {
        writeJson(res, 200, modelCatalogPayload(fallbackModelCatalog(live.defaultModelId), live.defaultModelId));
        return;
      }

      try {
        const result = await fetchModelCatalog({
          baseUrl: live.upstreamBaseUrl,
          token: live.upstreamToken,
          timeoutMs: live.upstreamTimeoutMs
        });
        writeJson(res, 200, modelCatalogPayload(result.models, live.defaultModelId));
      } catch (err) {
        onLog(`req_id=${reqId} models_error=${err.message}`);
        if (String(err?.message || '') === 'upstream_timeout') {
          jsonError(res, 504, 'Upstream timeout', 'upstream_timeout', 'api_error');
          return;
        }
        jsonError(res, 502, 'Upstream error', 'upstream_bad_response', 'api_error');
      }
      return;
    }

    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      jsonError(res, 404, 'Not found', 'not_found');
      return;
    }

    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${providerKey}`) {
      onLog(`req_id=${reqId} auth_failed`);
      jsonError(res, 401, 'Invalid API key', 'invalid_api_key');
      return;
    }

    let body;
    try {
      body = await readBody(req, live.maxBodyBytes);
    } catch (err) {
      onLog(`req_id=${reqId} parse_error code=${err.code || 'internal_error'}`);
      jsonError(res, err.status || 500, err.message || 'Internal error', err.code || 'internal_error');
      return;
    }

    const validation = validateRequestBody(body);
    if (!validation.ok) {
      onLog(`req_id=${reqId} validation_error code=${validation.code}`);
      jsonError(res, validation.status, validation.message, validation.code);
      return;
    }

    const rateLimitKey = `${req.socket?.remoteAddress || 'local'}:${providerKey.slice(0, 8)}`;
    if (!rateLimiter.allow(rateLimitKey, live.rateLimitRpm)) {
      onLog(`req_id=${reqId} rate_limited key=${rateLimitKey}`);
      jsonError(res, 429, 'Rate limit exceeded', 'rate_limited');
      return;
    }

    const { selectedKbId, explicitDocKb, ignoredLegacyKbId } = resolveKbSelection(req.headers, body?.metadata, {});
    const threadId = String(body?.metadata?.thread_id || 'default').trim() || 'default';
    const clientRequestId = String(body?.metadata?.client_request_id || '').trim().slice(0, 128);
    const ragEnabled = body?.metadata?.rag?.enabled ?? live.ragEnabledDefault;
    const { safeDocTopK } = resolveTopK(body?.metadata?.rag, live.ragDefaults);
    const lastUserMessage = [...body.messages].reverse().find((m) => m.role === 'user');
    const userText = extractTextContent(lastUserMessage?.content).trim();
    const queryForRetrieval = userText;
    let userStored = false;
    const buildHistoryMetadata = (extra = {}) => ({
      req_id: reqId,
      ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
      ...extra
    });
    const appendUserHistory = (extra = {}) => {
      if (userStored || !userText) return;
      userStored = true;
      historyStore?.appendMessage({
        threadId,
        role: 'user',
        content: userText,
        model: body.model,
        ragEnabled,
        kbId: selectedKbId,
        metadata: buildHistoryMetadata(extra)
      });
    };
    if (explicitDocKb) {
      onLog(`req_id=${reqId} legacy_kb_metadata_ignored kb_id=${ignoredLegacyKbId || '-'}`);
    }
    let abortReason = '';
    const requestAbortController = new AbortController();
    const requestSignal = requestAbortController.signal;
    const abortByClient = () => {
      if (!requestSignal.aborted) {
        abortReason = 'client_disconnected';
        requestAbortController.abort('client_disconnected');
      }
    };
    req.on('aborted', abortByClient);
    req.on('close', abortByClient);
    res.on('close', () => {
      if (!res.writableEnded) abortByClient();
    });

    try {
      const ragResult = ragEnabled
        ? await runRagWorkerOnce(
            {
              dataRoot,
              queryForRetrieval,
              safeDocTopK,
              ragConfig: live.ragConfig,
              wikiConfig: live.wikiConfig,
              upstreamConfig: live.upstreamConfig,
              messages: body.messages,
              budgets: live.ragBudgets
            },
            requestSignal
          )
        : { docHits: [], messages: body.messages };
      const docHits = Array.isArray(ragResult?.docHits) ? ragResult.docHits : [];
      const ragTrace = ragResult?.ragTrace && typeof ragResult.ragTrace === 'object' ? ragResult.ragTrace : {};
      const ragTraceHeader = ragTraceHeaderValue(ragTrace);
      if (ragEnabled && ragTraceHeader) {
        res.setHeader('X-Rag-Trace', ragTraceHeader);
      }
      const upstreamBody = {
        ...buildUpstreamBody(body, false),
        messages: Array.isArray(ragResult?.messages) ? ragResult.messages : body.messages
      };
      const isStream = Boolean(body.stream);
      onLog(
        `req_id=${reqId} rag=${ragEnabled} stream=${isStream} wiki_top_k=${safeDocTopK}`
      );
      if (ragEnabled) {
        onLog(`req_id=${reqId} rag_result ${summarizeRagHit('wiki', docHits)}`);
        onLog(`req_id=${reqId} rag_trace ${summarizeRagTrace(ragTrace)}`);
      }

      if (live.upstreamBaseUrl) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort('upstream_timeout'), live.upstreamTimeoutMs);
        const abortByRequest = () => {
          const reason = String(requestSignal.reason || '').trim() || 'client_disconnected';
          if (!controller.signal.aborted) {
            abortReason = abortReason || reason;
            controller.abort(reason);
          }
        };
        if (requestSignal.aborted) {
          abortByRequest();
        } else {
          requestSignal.addEventListener('abort', abortByRequest, { once: true });
        }

        let upstreamResp;
        try {
          const upstreamResult = await fetchUpstreamChatCompletion({
            baseUrl: live.upstreamBaseUrl,
            token: live.upstreamToken,
            upstreamBody,
            signal: controller.signal,
            onAttempt: (url) => onLog(`req_id=${reqId} upstream_chat_attempt=${url}`)
          });
          upstreamResp = upstreamResult.resp;
        } finally {
          clearTimeout(timer);
          requestSignal.removeEventListener?.('abort', abortByRequest);
        }

        if (!upstreamResp.ok) {
          await forwardNonStream(upstreamResp, res);
          return;
        }

        if (isStream) {
          appendUserHistory({ streamed: true, source: 'upstream', rag_trace: ragTrace });
          const streamed = await relayUpstreamStream(upstreamResp, res, (line) => onLog(`req_id=${reqId} stream=${line}`));
          if (streamed.assistantText) {
            historyStore?.appendMessage({
              threadId,
              role: 'assistant',
              content: streamed.assistantText,
              model: body.model,
              ragEnabled,
              kbId: selectedKbId,
              metadata: buildHistoryMetadata({ streamed: true, source: 'upstream', done_seen: streamed.doneSeen, rag_trace: ragTrace })
            });
          }
          return;
        }

        const forwarded = await forwardNonStream(upstreamResp, res);
        const assistant = extractAssistantTextFromCompletionPayload(forwarded.payload);
        if (forwarded.status >= 200 && forwarded.status < 300) {
          appendUserHistory({ streamed: false, source: 'upstream', rag_trace: ragTrace });
          if (assistant) {
            historyStore?.appendMessage({
              threadId,
              role: 'assistant',
              content: assistant,
              model: body.model,
              ragEnabled,
              kbId: selectedKbId,
              metadata: buildHistoryMetadata({ streamed: false, source: 'upstream', rag_trace: ragTrace })
            });
          }
        }
        return;
      }

      const answer = 'MVP 로컬 응답입니다. 현재 upstream 미설정 상태입니다.';
      if (isStream) {
        appendUserHistory({ streamed: true, source: 'mock', rag_trace: ragTrace });
        await writeMockStream(res, body.model, answer, (line) => onLog(`req_id=${reqId} stream=${line}`));
        historyStore?.appendMessage({
          threadId,
          role: 'assistant',
          content: answer,
          model: body.model,
          ragEnabled,
          kbId: selectedKbId,
          metadata: buildHistoryMetadata({ streamed: true, source: 'mock', rag_trace: ragTrace })
        });
        return;
      }

      appendUserHistory({ streamed: false, source: 'mock', rag_trace: ragTrace });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          id: `chatcmpl-${cryptoRandomId()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: body.model,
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
        })
      );
      historyStore?.appendMessage({
        threadId,
        role: 'assistant',
        content: answer,
        model: body.model,
        ragEnabled,
        kbId: selectedKbId,
        metadata: buildHistoryMetadata({ streamed: false, source: 'mock', rag_trace: ragTrace })
      });
    } catch (err) {
      onLog(`req_id=${reqId} provider_error=${err.message}`);
      if (err?.name === 'AbortError') {
        const reason = String(err?.cause || '').trim() || String(err?.reason || '').trim() || '';
        const normalized = reason ? reason : (String(err?.message || '').includes('client_disconnected') ? 'client_disconnected' : '');
        const finalReason = abortReason || normalized;
        if (finalReason === 'client_disconnected') {
          onLog(`req_id=${reqId} client_disconnected`);
          return;
        }
        if (!res.headersSent) {
          jsonError(res, 504, 'Upstream timeout', 'upstream_timeout', 'api_error');
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      if (!res.headersSent) {
        jsonError(res, 502, 'Upstream error', 'upstream_bad_response', 'api_error');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  server.listen(port, host, () => {
    onLog(`provider_listen ${host}:${port}`);
  });

  return server;
}

module.exports = {
  startProviderServer,
  __test: {
    validateRequestBody,
    buildUpstreamBody,
    extractTextContent,
    resolveKbSelection,
    resolveTopK,
    createRateLimiter
  }
};
