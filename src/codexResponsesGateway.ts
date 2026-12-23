const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { pipeline } = require('node:stream/promises');
const { codexProviderBaseUrl } = require('./agentic/codexConfig');
const { codexCompletionLimit, readContextRejection } = require('./agentic/codexContext');
const { DEFAULT_IMAGE_TOKEN_ESTIMATE, estimateTextTokens, resolveContextWindowTokens } = require('./contextWindow/tokenEstimation');
const { resolveOutputReserveTokens } = require('./contextWindow/requestPreflight');
const { computeThresholds } = require('./contextWindow/thresholds');
const { parseJsonSafe } = require('./jsonParsing');
const { flattenCodexNamespaces, restoreCodexNamespaceEvents, restoreCodexOutput } = require('./agentic/codexNamespaceTools');

const maxBodyBytes = 64 * 1024 * 1024;

async function readBody(source) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of source.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) throw Object.assign(new Error('codex_provider_body_too_large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function rejectsNamespaceTool(body) {
  const matches = (value) => /\bnamespace\b/i.test(value) && /(?:^|[^a-z])tools?(?:[^a-z]|$)/i.test(value);
  let payload;
  try { payload = JSON.parse(body); } catch { return matches(body); }
  if (Array.isArray(payload?.detail)) {
    return payload.detail.some(issue => matches([issue?.loc, issue?.msg, issue?.input?.type ?? issue?.input].join(' ')));
  }
  const error = payload?.error ?? payload;
  return matches(typeof error === 'string' ? error : [error?.message, error?.param, error?.code, payload?.detail].join(' '));
}

function omitMalformedToolHistory(payload) {
  if (!Array.isArray(payload.input)) return payload;
  const malformed = new Set();
  for (const item of payload.input) {
    if (item?.type !== 'function_call' || !item.call_id || typeof item.arguments !== 'string') continue;
    try {
      const args = JSON.parse(item.arguments);
      if (args === null || typeof args !== 'object' || Array.isArray(args)) malformed.add(item.call_id);
    } catch {
      malformed.add(item.call_id);
    }
  }
  if (!malformed.size) return payload;
  // Codex retains rejected calls in its session. Keep the provider's replay
  // valid without inventing arguments or leaving an unpaired tool output.
  return { ...payload, input: payload.input.filter(item =>
    !((item?.type === 'function_call' || item?.type === 'function_call_output') && malformed.has(item.call_id))) };
}

function reduceCompactionInput(input, lastAttempt) {
  if (!Array.isArray(input)) return null;
  // Keep the summary prompt, the latest user request and instruction messages.
  const prompt = input.length - 1;
  let user = prompt - 1;
  while (user >= 0 && input[user]?.role !== 'user') user--;
  const history = input.filter((item, index) => index !== prompt && index !== user &&
    item?.role !== 'developer' && item?.role !== 'system');
  if (!history.length) return null;
  const sizes = history.map(item => JSON.stringify(item).length);
  let remaining = sizes.reduce((sum, size) => sum + size, 0) * (lastAttempt ? 1 : 0.25);
  const removed = new Set();
  const calls = new Set();
  for (let i = 0; i < history.length && remaining > 0; i++) {
    removed.add(history[i]);
    if (history[i]?.call_id) calls.add(history[i].call_id);
    remaining -= sizes[i];
  }
  return input.filter(item => !removed.has(item) && !calls.has(item?.call_id));
}

function estimateResponsesTokens(payload) {
  let imageTokens = 0;
  const json = JSON.stringify(payload, (_key, value) => {
    if (value?.type === 'input_image' || value?.type === 'image_url' || value?.type === 'output_image') {
      imageTokens += DEFAULT_IMAGE_TOKEN_ESTIMATE;
      return null;
    }
    return value;
  });
  return estimateTextTokens(json) + imageTokens;
}

function fitWorkspaceMemory(payload, runtime, reference) {
  if (!reference?.text || !Array.isArray(payload?.input)) return payload;
  const input = payload.input.slice();
  let index = input.length - 1;
  while (index >= 0 && input[index]?.role !== 'user') index--;
  const message = input[index];
  const parts = message?.content;
  if (!Array.isArray(parts)) {
    if (reference.transient) reference.onOmitted('invalid');
    return payload;
  }
  // SSH snapshots are added only on the wire. For native references, remove
  // only the known app-added part, never an identical user-authored value.
  const part = reference.transient ? { type: 'input_text', text: reference.text } : parts.at(-1);
  if (!reference.transient) {
    if (parts.length < 2 || part?.type !== 'input_text' || part.text !== reference.text) return payload;
    const matches = parts.filter(item => item?.type === 'input_text' && item.text === reference.text).length;
    if (matches !== reference.matchingParts) return payload;
  }
  const content = reference.transient ? parts.slice() : parts.slice(0, -1);
  input[index] = { ...message, content };
  const withoutMemory = { ...payload, input };
  const model = payload.model || runtime.model;
  const window = runtime.contextWindowTokens || resolveContextWindowTokens({ model, modelProfile: runtime.modelProfile });
  const reserve = resolveOutputReserveTokens({ max_tokens: payload.max_output_tokens }, model, runtime.modelProfile, window);
  const { hard } = computeThresholds(window, undefined, reserve);
  // Leave room for the array comma and stay below the hard threshold. Measure after
  // Codex has added project instructions, tool schemas, environment and native history.
  const remaining = Math.floor(hard) - estimateResponsesTokens(withoutMemory) - 2;
  let text = reference.text;
  while (text && remaining > 0) {
    const candidate = { ...part, text };
    const over = estimateTextTokens(JSON.stringify(candidate)) - remaining;
    if (over <= 0) {
      content.push(candidate);
      return withoutMemory;
    }
    const maxTokens = estimateTextTokens(text) - over;
    if (maxTokens <= 0) break;
    try { text = reference.fit(maxTokens); } catch { break; }
    if (typeof text !== 'string' || estimateTextTokens(text) > maxTokens) break;
  }
  reference.onOmitted?.();
  return withoutMemory;
}

// Codex owns the turn and request history. Apply the app's explicit generation
// limits to its Responses request before sending it to the configured provider.
async function openCodexGenerationGateway(runtime, body, signal, workspaceMemoryGeneration = false) {
  const overrides: any = {};
  if (workspaceMemoryGeneration) {
    overrides.tools = [];
    overrides.tool_choice = 'none';
  }
  const maxTokens = Number(body.max_completion_tokens ?? body.max_tokens);
  if (Number.isSafeInteger(maxTokens) && maxTokens > 0) overrides.max_output_tokens = maxTokens;
  for (const key of ['temperature', 'top_p']) {
    if (Number.isFinite(body[key])) overrides[key] = body[key];
  }
  if (!Object.keys(overrides).length) return null;
  return openCodexResponsesGateway(runtime, signal, { overrides });
}

function openCodexAgenticGateway(runtime = {}, signal, getProviderDiagnosticReporter?, options: any = {}) {
  return openCodexResponsesGateway(runtime, signal, { agentic: true, getProviderDiagnosticReporter,
    allowedFunctionTools: options.allowedFunctionTools, onModelRequest: options.onModelRequest,
    getWorkspaceMemoryReference: options.getWorkspaceMemoryReference, getNetworkRecovery: options.getNetworkRecovery });
}

function diagnosticId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value) ? value : undefined;
}

async function openCodexResponsesGateway(runtime, signal, { overrides = {}, agentic = false, getProviderDiagnosticReporter = undefined,
  allowedFunctionTools = undefined, onModelRequest = undefined, getWorkspaceMemoryReference = undefined, getNetworkRecovery = undefined }) {
  const baseUrl = codexProviderBaseUrl(runtime);
  const token = crypto.randomBytes(32).toString('hex');
  const apiKey = runtime.token || runtime.apiKey;
  const authorization = apiKey ? `Bearer ${apiKey}` : '';
  if (/[\r\n\0]/.test(authorization)) throw new Error('codex_provider_token_invalid');
  let useFlatTools = false;
  const server = http.createServer(async (req, res) => {
    if (req.headers.origin || req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(403).end();
      return;
    }
    const responseRoute = req.method === 'POST' && (req.url === '/v1/responses' || (agentic && req.url === '/v1/responses/compact'));
    const modelRoute = agentic && req.method === 'GET' && /^\/v1\/models(?:\?.*)?$/.test(req.url || '');
    if (!responseRoute && !modelRoute) {
      res.writeHead(404).end();
      return;
    }
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([signal, controller.signal]);
    res.once('close', () => controller.abort());
    const metadata = agentic ? parseJsonSafe(String(req.headers['x-codex-turn-metadata'] || '')) : null;
    const threadId = req.headers.thread_id || metadata?.thread_id;
    const reportDiagnostic = getProviderDiagnosticReporter?.(threadId);
    const recover = responseRoute && getNetworkRecovery?.();
    const compact = req.url.endsWith('/compact') || metadata?.request_kind === 'compaction';
    const reference = responseRoute && !compact && getWorkspaceMemoryReference?.(threadId, metadata?.turn_id);
    const startedAt = performance.now();
    let phase = 'gateway_request';
    let modelActivity;
    let upstreamResponse;
    let upstreamAborted = false;
    const reportFailure = (failurePhase, code, httpStatus) => reportDiagnostic?.({
      phase: failurePhase, code, httpStatus, upstreamStatus: upstreamResponse?.statusCode,
      upstreamRequestId: diagnosticId(upstreamResponse?.headers['x-request-id']),
      clientRequestId: diagnosticId(req.headers['x-client-request-id']),
      turnId: diagnosticId(metadata?.turn_id),
      elapsedMs: Math.round(performance.now() - startedAt)
    });
    try {
      const incoming = responseRoute ? { ...JSON.parse(await readBody(req)), ...overrides } : null;
      if (agentic && req.url === '/v1/responses') {
        const limit = codexCompletionLimit(runtime);
        if (limit != null) incoming.max_output_tokens = limit;
      }
      const payload = agentic && incoming ? omitMalformedToolHistory(incoming) : incoming;
      if (allowedFunctionTools && Array.isArray(payload?.tools)) {
        payload.tools = payload.tools.filter(tool => tool?.type === 'function' && allowedFunctionTools.includes(tool.name));
      }
      requestSignal.throwIfAborted();
      const target = new URL(`${baseUrl}${req.url.slice('/v1'.length)}`);
      const headers = { 'Content-Type': 'application/json', Accept: req.headers.accept || 'text/event-stream',
        ...(authorization ? { Authorization: authorization } : {}) };
      if (agentic) {
        headers['Accept-Encoding'] = 'identity';
        for (const [key, value] of Object.entries(req.headers)) {
          if (key.startsWith('x-codex-') || ['x-client-request-id', 'x-openai-subagent', 'session_id', 'thread_id'].includes(key)) headers[key] = value;
        }
      }
      const send = (body) => {
        if (responseRoute) modelActivity = onModelRequest?.({ compact });
        requestSignal.throwIfAborted();
        const outbound = reference && body ? fitWorkspaceMemory(body, runtime, reference) : body;
        phase = 'upstream_headers';
        upstreamResponse = undefined;
        upstreamAborted = false;
        const data = outbound ? JSON.stringify(outbound) : undefined;
        // Once headers arrive, only Codex can resume a partially delivered stream.
        const request = (attemptSignal) => new Promise<any>((resolve, reject) => {
          const upstream = (target.protocol === 'https:' ? https : http).request(target,
            { method: req.method, signal: attemptSignal, headers }, (reply) => {
              upstreamResponse = reply;
              phase = String(reply.headers['content-type']).includes('text/event-stream') ? 'upstream_stream' : 'upstream_body';
              reply.once('aborted', () => { upstreamAborted = !requestSignal.aborted; });
              resolve(reply);
            });
          upstream.once('error', reject);
          upstream.end(data);
        });
        return recover ? recover(requestSignal, request) : request(requestSignal);
      };
      let flat = useFlatTools && payload ? flattenCodexNamespaces(payload) : null;
      let response = await send(flat?.body ?? payload);
      let buffered: string | undefined;
      if (agentic && !flat && payload && [400, 422].includes(response.statusCode)) {
        const fallback = flattenCodexNamespaces(payload);
        if (fallback) {
          buffered = await readBody(response);
          if (rejectsNamespaceTool(buffered)) {
            useFlatTools = true;
            flat = fallback;
            response = await send(flat.body);
            buffered = undefined;
          }
        }
      }
      if (metadata?.request_kind === 'compaction' && payload?.stream === true) {
        // A typed SSE overflow makes Codex remove just one history item per round trip.
        const body = flat?.body ?? payload;
        let input = body.input;
        const maxRetries = 4;
        for (let retry = 1; retry <= maxRetries && [400, 413, 422].includes(response.statusCode); retry++) {
          buffered ??= await readBody(response);
          if (!readContextRejection(buffered)) break;
          input = reduceCompactionInput(input, retry === maxRetries);
          if (!input) break;
          reportFailure('upstream_http', 'context_length_exceeded', response.statusCode);
          response = await send({ ...body, input });
          buffered = undefined;
        }
      }
      const status = response.statusCode || 502;
      const type = response.headers['content-type'] || 'application/json';
      const responseHeaders = { 'Content-Type': type };
      for (const key of ['retry-after', 'x-codex-turn-state', 'x-request-id', 'content-encoding']) {
        if (response.headers[key]) responseHeaders[key] = response.headers[key];
      }
      requestSignal.throwIfAborted();
      if (status >= 400) reportFailure('upstream_http', `HTTP_${status}`, status);
      const stream = modelActivity ? async function* (source) {
        for await (const chunk of source) { modelActivity(); yield chunk; }
      } : null;
      if (buffered !== undefined) {
        res.writeHead(status, responseHeaders).end(buffered);
      } else if (flat?.identities.size && status >= 200 && status < 300 && type.includes('text/event-stream')) {
        res.writeHead(status, responseHeaders);
        await pipeline(response, ...(stream ? [stream] : []), (source) => restoreCodexNamespaceEvents(source, flat.identities), res);
      } else if (flat?.identities.size && status >= 200 && status < 300 && type.includes('application/json')) {
        const result = restoreCodexOutput(JSON.parse(await readBody(response)), flat.identities);
        res.writeHead(status, responseHeaders).end(JSON.stringify(result));
      } else {
        res.writeHead(status, responseHeaders);
        if (stream) await pipeline(response, stream, res);
        else await pipeline(response, res);
      }
    } catch (error) {
      const status = error?.status === 413 ? 413 : 502;
      const code = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code)
        ? error.code : status === 413 ? 'codex_provider_body_too_large' : 'codex_provider_request_failed';
      // An upstream abort can also close the downstream response through pipeline().
      if (!signal.aborted && (!controller.signal.aborted || upstreamAborted)) {
        reportFailure(phase, code, res.headersSent ? res.statusCode : status);
      }
      if (res.destroyed) return;
      if (!res.headersSent && agentic) {
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          error: { code, message: `codex_provider_request_failed (${phase}: ${code})` }
        }));
      } else if (!res.headersSent) res.writeHead(status).end('codex_provider_request_failed');
      else res.destroy();
    }
  });
  const close = () => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  };
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    signal.throwIfAborted();
    return { runtime: { ...runtime, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiPaths: undefined, token }, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { openCodexGenerationGateway, openCodexAgenticGateway };
