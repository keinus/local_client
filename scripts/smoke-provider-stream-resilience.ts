/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { Agent, getGlobalDispatcher, setGlobalDispatcher } = require('undici');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, stopBackgroundSearchProjectionDrains } = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { closeWikiSearchProjectionHost } = require('../src/wikiSearchProjectionHost');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(req): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => resolve(raw ? JSON.parse(raw) : {}));
    req.on('error', reject);
  });
}

function chunk(model, delta, finishReason = null) {
  return JSON.stringify({
    id: `chatcmpl-${model}`,
    object: 'chat.completion.chunk',
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  });
}

async function startUpstream() {
  const calls = [];
  const closed = new Map();
  const completed = new Map();
  const server = http.createServer(async (req, res) => {
    const body = await readJson(req);
    const model = String(body.model || 'unknown');
    calls.push(body);
    closed.set(model, false);
    res.on('close', () => closed.set(model, true));

    if (model === 'finish-open') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${chunk(model, { content: 'FINISHED WITHOUT DONE' }, 'stop')}\n\n`);
      const heartbeat = setInterval(() => {
        if (!res.destroyed) res.write(': keepalive\n\n');
      }, 30);
      res.on('close', () => clearInterval(heartbeat));
      return;
    }
    if (model === 'nonstream-active') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${chunk(model, { reasoning_content: 'still thinking' })}\n\n`);
      for (let index = 0; index < 5; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        if (res.destroyed) return;
        res.write(`data: ${chunk(model, { content: String(index) })}\n\n`);
      }
      res.end(`data: ${chunk(model, {}, 'stop')}\n\ndata: [DONE]\n\n`);
      return;
    }
    if (model === 'continuation-http-error') {
      const count = calls.filter((call) => call.model === model).length;
      if (count === 1) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`data: ${chunk(model, { content: 'PARTIAL BEFORE HTTP ERROR' }, 'length')}\n\ndata: [DONE]\n\n`);
      } else {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'upstream unavailable', code: 'unavailable' } }));
      }
      return;
    }
    if (model === 'timeout-stream') return;
    if (model === 'truncated-stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.end(`data: ${chunk(model, { content: 'TRUNCATED PARTIAL' })}\n\n`);
      return;
    }
    if (model === 'graceful-shutdown-stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${chunk(model, { content: 'GRACEFUL ' })}\n\n`);
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (!res.destroyed) {
        completed.set(model, true);
        res.end(`data: ${chunk(model, { content: 'FINISH' }, 'stop')}\n\ndata: [DONE]\n\n`);
      }
      return;
    }
    if (model === 'infinite-shutdown-stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${chunk(model, { content: 'NEVER ENDING' })}\n\n`);
      return;
    }
    if (model === 'app-idle-outlives-undici-body-timeout') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${chunk(model, { content: 'BEFORE ' })}\n\n`);
      await new Promise((resolve) => setTimeout(resolve, 2200));
      res.end(`data: ${chunk(model, { content: 'AFTER' }, 'stop')}\n\ndata: [DONE]\n\n`);
      return;
    }
    const content = model === 'json-stream'
      ? 'JSON STREAM FALLBACK'
      : model === 'headerless-json-stream'
        ? 'HEADERLESS JSON STREAM FALLBACK'
        : 'FORWARD OK';
    const payload = JSON.stringify({
      id: `chatcmpl-${model}`,
      object: 'chat.completion',
      model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
    });
    if (model === 'headerless-json-stream') {
      res.writeHead(200);
      res.write(' \r\n');
      await new Promise((resolve) => setTimeout(resolve, 5));
      res.end(payload);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(payload);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    closed,
    completed,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider(upstream, dataRoot, port = 0, options: any = {}) {
  const providerKey = 'provider-stream-resilience-key';
  const server = startProviderServer({
    host: '127.0.0.1',
    port,
    providerKey,
    dataRoot,
    shutdownGraceMs: options.shutdownGraceMs,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: 'upstream-token',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: Number(options.upstreamTimeoutMs || 120),
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model',
          modelMeta: {
            contextWindow: 4096,
            maxOutputTokens: 512,
            supportedParameters: ['tools', 'response_format', 'seed', 'frequency_penalty']
          }
        },
        rag: {
          enabledDefault: false,
          upstreamMaxBytes: 100000
        },
        wiki: {},
        apiPaths: {}
      }
    })
  });
  return { server, providerKey };
}

async function post(baseUrl, providerKey, body, options: any = {}) {
  return fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${providerKey}`
    },
    body: JSON.stringify(body),
    ...(options.dispatcher ? { dispatcher: options.dispatcher } : {})
  });
}

async function waitFor(condition, timeoutMs, label) {
  const startedAt = Date.now();
  while (!condition()) {
    if (Date.now() - startedAt >= timeoutMs) throw new Error(`timeout:${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function withTimeout(promise, timeoutMs, label) {
  let timer: any = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout:${label}`)), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function startBlocker() {
  const server = http.createServer((_req, res) => res.end('blocked'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-stream-resilience-'));
  initWiki(dataRoot);
  const upstream: any = await startUpstream();
  const provider = startProvider(upstream, dataRoot);
  const extraProviders = [];
  await provider.server.ready;
  const baseUrl = `http://127.0.0.1:${provider.server.address().port}`;

  try {
    const jsonStream = await post(baseUrl, provider.providerKey, {
      model: 'json-stream',
      stream: true,
      messages: [{ role: 'user', content: 'JSON stream fallback' }]
    });
    const jsonStreamText = await jsonStream.text();
    assert(jsonStream.status === 200, `JSON stream status ${jsonStream.status}`);
    assert(jsonStreamText.includes('JSON STREAM FALLBACK'), 'JSON stream fallback content missing');
    assert(jsonStreamText.includes('data: [DONE]'), 'JSON stream fallback DONE missing');

    const headerlessJsonStream = await post(baseUrl, provider.providerKey, {
      model: 'headerless-json-stream',
      stream: true,
      messages: [{ role: 'user', content: 'headerless JSON stream fallback' }]
    });
    const headerlessJsonStreamText = await headerlessJsonStream.text();
    assert(headerlessJsonStream.status === 200, `headerless JSON stream status ${headerlessJsonStream.status}`);
    assert(headerlessJsonStreamText.includes('HEADERLESS JSON STREAM FALLBACK'), 'headerless JSON fallback content missing');
    assert(headerlessJsonStreamText.includes('"finish_reason":"stop"'), 'headerless JSON fallback finish reason missing');
    assert(headerlessJsonStreamText.includes('data: [DONE]'), 'headerless JSON fallback DONE missing');

    const truncated = await post(baseUrl, provider.providerKey, {
      model: 'truncated-stream',
      stream: true,
      messages: [{ role: 'user', content: 'truncated stream' }]
    });
    const truncatedText = await truncated.text();
    assert(truncatedText.includes('TRUNCATED PARTIAL'), 'truncated partial content missing');
    assert(!truncatedText.includes('data: [DONE]'), 'truncated stream must not be marked DONE');

    const finished = await post(baseUrl, provider.providerKey, {
      model: 'finish-open', stream: true, messages: [{ role: 'user', content: 'finish-only stream' }]
    });
    const finishedText = await withTimeout(finished.text(), 1200, 'finish_open_response');
    assert(finishedText.includes('FINISHED WITHOUT DONE'), 'finish-only response content missing');
    assert(finishedText.split('data: [DONE]').length === 2, 'provider must emit one DONE after a validated finish');
    await waitFor(() => upstream.closed.get('finish-open') === true, 1000, 'finish_upstream_close');

    const nonstreamActive = await post(baseUrl, provider.providerKey, {
      model: 'nonstream-active', stream: false, messages: [{ role: 'user', content: 'active upstream with JSON response' }]
    });
    const nonstreamPayload = await nonstreamActive.json();
    assert(nonstreamActive.status === 200, 'active upstream must reset idle timeout for non-stream clients');
    assert(nonstreamPayload?.choices?.[0]?.message?.content === '01234', 'active upstream JSON content missing');
    assert(upstream.calls.find((call) => call.model === 'nonstream-active')?.stream === true, 'non-stream clients still require upstream streaming');

    const continuationError = await post(baseUrl, provider.providerKey, {
      model: 'continuation-http-error', stream: true, messages: [{ role: 'user', content: 'continuation failure' }]
    });
    const continuationErrorText = await continuationError.text();
    assert(continuationErrorText.includes('PARTIAL BEFORE HTTP ERROR'), 'continuation partial content missing');
    assert(continuationErrorText.includes('"error":{"message":"upstream unavailable"'), 'continuation must propagate a structured error');
    assert(!continuationErrorText.includes('data: [DONE]'), 'failed continuation must not be marked DONE');

    const timeout = await post(baseUrl, provider.providerKey, {
      model: 'timeout-stream',
      stream: true,
      messages: [{ role: 'user', content: 'timeout mapping' }]
    });
    const timeoutPayload = await timeout.json();
    assert(timeout.status === 504, `timeout status should be 504, got ${timeout.status}`);
    assert(timeoutPayload?.error?.code === 'upstream_timeout', `timeout code mismatch: ${timeoutPayload?.error?.code}`);
    await waitFor(() => upstream.closed.get('timeout-stream') === true, 1000, 'timeout_upstream_close');

    const forward = await post(baseUrl, provider.providerKey, {
      model: 'forward-fields',
      stream: false,
      messages: [{ role: 'user', content: 'forward fields' }],
      tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object', properties: {} } } }],
      tool_choice: 'auto',
      response_format: { type: 'json_object' },
      seed: 42,
      frequency_penalty: 0.25
    });
    assert(forward.status === 200, `forward status ${forward.status}`);
    await forward.json();
    const forwardedBody = [...upstream.calls].reverse().find((row) => row.model === 'forward-fields');
    assert(Array.isArray(forwardedBody?.tools) && forwardedBody.tools.length === 1, 'tools should reach upstream');
    assert(forwardedBody?.tool_choice === 'auto', 'tool_choice should reach upstream');
    assert(forwardedBody?.response_format?.type === 'json_object', 'response_format should reach upstream');
    assert(forwardedBody?.seed === 42, 'seed should reach upstream');
    assert(forwardedBody?.frequency_penalty === 0.25, 'frequency_penalty should reach upstream');

    const upstreamCallsBeforePreflight = upstream.calls.length;
    for (const content of [`ASCII ${'a'.repeat(17000)}`, `한글 ${'가'.repeat(7000)}`]) {
      const preflight = await post(baseUrl, provider.providerKey, {
        model: 'small-context',
        stream: false,
        messages: [{ role: 'user', content }]
      });
      const payload = await preflight.json();
      assert(preflight.status === 413, `context preflight status ${preflight.status}`);
      assert(payload?.error?.code === 'context_window_input_too_large', `context preflight code ${payload?.error?.code}`);
    }
    assert(upstream.calls.length === upstreamCallsBeforePreflight, 'context preflight should reject before upstream fetch');

    const assistantNull = await post(baseUrl, provider.providerKey, {
      model: 'forward-fields',
      stream: false,
      messages: [
        { role: 'user', content: 'tool history' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'call_1', content: '{}' }
      ]
    });
    assert(assistantNull.status === 200, `assistant null tool history status ${assistantNull.status}`);

    const blocker: any = await startBlocker();
    try {
      const conflict = startProvider(upstream, dataRoot, blocker.address().port);
      let code = '';
      try {
        await conflict.server.ready;
      } catch (err) {
        code = String(err?.code || '');
      }
      assert(code === 'EADDRINUSE', `ready should reject EADDRINUSE, got ${code}`);
      await conflict.server.closeAsync();
    } finally {
      blocker.close();
      await once(blocker, 'close');
    }

    const gracefulProvider = startProvider(upstream, dataRoot, 0, {
      upstreamTimeoutMs: 60000,
      shutdownGraceMs: 200
    });
    extraProviders.push(gracefulProvider);
    await gracefulProvider.server.ready;
    const gracefulBaseUrl = `http://127.0.0.1:${gracefulProvider.server.address().port}`;
    const gracefulResponse = await post(gracefulBaseUrl, gracefulProvider.providerKey, {
      model: 'graceful-shutdown-stream',
      stream: true,
      messages: [{ role: 'user', content: 'finish during shutdown grace' }]
    });
    const gracefulBodyPromise = gracefulResponse.text();
    await gracefulProvider.server.closeAsync();
    const gracefulText = await gracefulBodyPromise;
    assert(upstream.completed.get('graceful-shutdown-stream') === true, 'shutdown grace should preserve a completing response');
    assert(gracefulText.includes('GRACEFUL ') && gracefulText.includes('FINISH'), 'graceful shutdown response content missing');
    assert(gracefulText.includes('data: [DONE]'), 'graceful shutdown response DONE missing');

    const forcedProvider = startProvider(upstream, dataRoot, 0, {
      upstreamTimeoutMs: 60000,
      shutdownGraceMs: 60
    });
    extraProviders.push(forcedProvider);
    await forcedProvider.server.ready;
    const forcedBaseUrl = `http://127.0.0.1:${forcedProvider.server.address().port}`;
    const infiniteResponse = await post(forcedBaseUrl, forcedProvider.providerKey, {
      model: 'infinite-shutdown-stream',
      stream: true,
      messages: [{ role: 'user', content: 'must not block provider shutdown' }]
    });
    const shutdownStartedAt = Date.now();
    await withTimeout(forcedProvider.server.closeAsync(), 1200, 'closeAsync_active_sse');
    const shutdownElapsedMs = Date.now() - shutdownStartedAt;
    assert(shutdownElapsedMs >= 40, `active SSE should receive shutdown grace, got ${shutdownElapsedMs}ms`);
    assert(shutdownElapsedMs < 1200, `active SSE shutdown exceeded deadline: ${shutdownElapsedMs}ms`);
    try {
      await infiniteResponse.text();
    } catch {
      // A forced provider-side socket close is expected to terminate the client body.
    }
    await waitFor(() => upstream.closed.get('infinite-shutdown-stream') === true, 1000, 'shutdown_upstream_close');

    const bodyTimeoutProvider = startProvider(upstream, dataRoot, 0, {
      upstreamTimeoutMs: 3000
    });
    extraProviders.push(bodyTimeoutProvider);
    await bodyTimeoutProvider.server.ready;
    const originalDispatcher = getGlobalDispatcher();
    const shortBodyDispatcher = new Agent({ bodyTimeout: 1000, headersTimeout: 5000 });
    const clientDispatcher = new Agent({ bodyTimeout: 0, headersTimeout: 0 });
    setGlobalDispatcher(shortBodyDispatcher);
    try {
      const bodyTimeoutResponse = await post(
        `http://127.0.0.1:${bodyTimeoutProvider.server.address().port}`,
        bodyTimeoutProvider.providerKey,
        {
          model: 'app-idle-outlives-undici-body-timeout',
          stream: true,
          messages: [{ role: 'user', content: 'provider body timeout guard' }]
        },
        { dispatcher: clientDispatcher }
      );
      const bodyTimeoutText = await bodyTimeoutResponse.text();
      assert(bodyTimeoutText.includes('BEFORE ') && bodyTimeoutText.includes('AFTER'), 'provider stream should survive the global Undici body timeout');
      assert(bodyTimeoutText.includes('data: [DONE]'), 'provider body timeout guard should complete with DONE');
    } finally {
      setGlobalDispatcher(originalDispatcher);
      await Promise.all([shortBodyDispatcher.close(), clientDispatcher.close()]);
    }

    console.log(JSON.stringify({ ok: true, checks: 37 }));
  } finally {
    for (const extraProvider of extraProviders.reverse()) {
      await extraProvider.server.closeAsync();
    }
    await provider.server.closeAsync();
    upstream.server.closeAllConnections?.();
    upstream.server.close();
    await once(upstream.server, 'close');
    await stopBackgroundSearchProjectionDrains(dataRoot).catch(() => {});
    await closeWikiSearchProjectionHost().catch(() => {});
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
