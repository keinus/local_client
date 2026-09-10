/* eslint-disable no-console */
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createUpstreamLlmClient } = require('../src/upstreamLlmClient');
const { llmTransportErrorMessage } = require('../src/llmTransportErrors');

function transportError(code) {
  return new TypeError('fetch failed', { cause: Object.assign(new Error('connection failed'), { code }) });
}

async function main() {
  const calls = [];
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    calls.push({ body, socket: req.socket });
    const count = calls.filter(call => call.body.model === body.model).length;
    if (body.model === 'chat-transport-smoke' && count === 1) {
      // Reproduce a server/proxy dropping the connection before any response.
      setTimeout(() => res.destroy(), 2100);
      return;
    }
    if (['always-drop', 'cancel-retry', 'timeout-retry', 'no-retry'].includes(body.model) ||
        (body.model === 'queue-retry' && count === 1)) {
      res.destroy();
      return;
    }
    if (body.model === 'http-error') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end('{"error":{"message":"invalid token"}}');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (body.model === 'heartbeat-drop' && count === 1) {
      res.write(': loading model\n\n');
      setTimeout(() => res.destroy(), 10);
      return;
    }
    if (body.model.startsWith('partial-')) {
      const delta = body.model === 'partial-reasoning' ? { reasoning_content: 'THINKING' }
        : body.model === 'partial-tool' ? { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'read_file', arguments: '{' } }] }
        : { content: 'PARTIAL' };
      res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`);
      setTimeout(() => res.destroy(), 10);
      return;
    }
    res.end('data: {"choices":[{"delta":{"content":"RECOVERED"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const client = createUpstreamLlmClient();
    const body = { model: 'chat-transport-smoke', messages: [{ role: 'user', content: 'Reply once.' }] };
    const url = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
    const request = (model, options: any = {}) => client.request({ url, body: { ...body, model }, idleTimeoutMs: 5000, ...options });
    const countFor = model => calls.filter(call => call.body.model === model).length;
    const deltas = [];
    const result = await request(body.model, {
      onEvent: event => { if (event.contentDelta) deltas.push(event.contentDelta); }
    });
    assert.equal(result.content, 'RECOVERED');
    assert.equal(calls.length, 2, 'a pre-response disconnect must retry once');
    assert.deepEqual(calls[0].body, calls[1].body, 'recovery must preserve the original request');
    assert.notEqual(calls[0].socket, calls[1].socket, 'recovery must use a new connection');
    assert.deepEqual(deltas, ['RECOVERED'], 'recovery must not duplicate visible output');

    assert.equal((await request('heartbeat-drop')).content, 'RECOVERED');
    assert.equal(countFor('heartbeat-drop'), 2, 'disconnect after heartbeat but before output should recover');
    await assert.rejects(request('always-drop'), error => /UND_ERR_SOCKET|ECONNRESET/.test(error.message));
    assert.equal(countFor('always-drop'), 3, 'persistent failure must stop after two retries');
    for (const model of ['partial-content', 'partial-reasoning', 'partial-tool']) {
      const events = [];
      await assert.rejects(request(model, { onEvent: event => events.push(event) }));
      assert.equal(countFor(model), 1, `${model} must not replay already emitted output`);
      assert.equal(events.length, 1);
    }

    const cancel = new AbortController();
    const canceledAt = Date.now();
    await assert.rejects(request('cancel-retry', {
      signal: cancel.signal,
      onTransportRetry: () => cancel.abort('user_cancel')
    }), error => error.name === 'AbortError' && error.message === 'user_cancel');
    assert.equal(countFor('cancel-retry'), 1);
    assert(Date.now() - canceledAt < 1000, 'cancel must interrupt the retry delay');
    await assert.rejects(request('timeout-retry', { idleTimeoutMs: 100 }), error => error.code === 'llm_request_timeout');
    assert.equal(countFor('timeout-retry'), 1, 'retry delay must respect the existing timeout');
    await assert.rejects(request('no-retry', { transportRetries: 0 }));
    assert.equal(countFor('no-retry'), 1, 'callers that own their retry budget must be able to opt out');
    assert.equal((await request('http-error')).status, 401);
    assert.equal(countFor('http-error'), 1, 'HTTP authentication errors must not retry');

    for (const code of ['ENOTFOUND', 'CERT_HAS_EXPIRED', 'ERR_INVALID_URL', 'HPE_INVALID_HEADER_TOKEN']) {
      let attempts = 0;
      await assert.rejects(request('permanent', { fetchImpl: async () => { attempts += 1; throw transportError(code); } }), error => error.message.includes(code));
      assert.equal(attempts, 1, `${code} must not retry`);
    }
    let transientAttempts = 0;
    assert.equal((await request('transient-dns', { fetchImpl: async () => {
      if (++transientAttempts === 1) throw transportError('EAI_AGAIN');
      return new Response('{"choices":[{"message":{"content":"DNS RECOVERED"},"finish_reason":"stop"}]}', { headers: { 'Content-Type': 'application/json' } });
    } })).content, 'DNS RECOVERED');
    assert.equal(transientAttempts, 2);

    const queueStart = calls.length;
    await Promise.all([request('queue-retry'), request('queue-next')]);
    assert.deepEqual(calls.slice(queueStart).map(call => call.body.model), ['queue-retry', 'queue-retry', 'queue-next']);
    assert.equal(client.snapshot().active, false);
    assert.equal(client.snapshot().queued, 0);

    const nested = new TypeError('fetch failed', { cause: new AggregateError([transportError('ETIMEDOUT'), transportError('ECONNREFUSED')]) });
    const label = llmTransportErrorMessage(nested);
    assert.match(label, /ETIMEDOUT/);
    assert.match(label, /ECONNREFUSED/);
    const secretError = new TypeError('fetch failed', { cause: Object.assign(new Error('https://secret-token@example.invalid'), { code: 'ECONNRESET' }) });
    assert(!llmTransportErrorMessage(secretError).includes('secret-token'), 'diagnostics must not copy nested request details');
    console.log(JSON.stringify({ ok: true, checks: 19, requests: calls.length }));
  } finally {
    for (const socket of sockets) (socket as any).destroy();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
