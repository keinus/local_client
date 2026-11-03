/* eslint-disable no-console */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createChatService } = require('../src/chatService');
const { registerIpc, __test: ipcTest } = require('../src/ipc');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-stream-errors-'));
  const calls = [];
  const logs = [];
  const history = [];
  const sockets = new Set();
  const timers = new Set();
  const upstream = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    calls.push(body);
    const count = calls.filter(call => call.model === body.model).length;
    if (body.model === 'drop' || (body.model === 'retry' && count === 1)) {
      res.destroy();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"ANSWER"},"finish_reason":null}]}\n\n');
    if (body.model === 'partial') {
      const timer = setTimeout(() => res.destroy(), 20);
      timers.add(timer);
      return;
    }
    if (body.model === 'idle' || body.model === 'cancel' || body.model === 'shutdown') return;
    res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const trackSockets = server => server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  trackSockets(upstream);
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const config: any = {
    provider: { listenHost: '127.0.0.1', port: 0, upstreamTimeoutMs: 5000, rateLimitRpm: 0 },
    rag: { enabledDefault: false }, wiki: {},
    upstream: { baseUrl: `http://127.0.0.1:${upstream.address().port}/v1/chat/completions`, model: 'normal' }
  };
  const chatService = createChatService({
    dataRoot, onLog: line => logs.push(line),
    getRuntimeState: () => ({ appliedConfig: config, upstreamToken: '' }),
    historyStore: { appendMessage: row => history.push(row) }
  });
  let requestChat = (body, options) => chatService.request(body, options);
  const handlers = new Map();
  registerIpc({
    runtimeState: { appliedConfig: config }, chatService: { request: (body, options) => requestChat(body, options) }, dataRoot, logFile: '', historyStore: {},
    ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) }
  });
  const events = [];
  const event = {
    senderFrame: { url: ipcTest.trustedRendererUrl() },
    sender: { send: (channel, payload) => events.push({ channel, ...payload }) }
  };
  const request = (model, options: any = {}) => handlers.get('provider:test-chat')(event, {
    model, stream: true, streamRequestId: model, clientRequestId: `request-${model}`,
    messages: [{ role: 'user', content: 'Reply once.' }],
    metadata: { thread_id: model, rag: { enabled: false } }, ...options
  });
  try {
    for (const model of ['normal', 'retry']) {
      const result = await request(model);
      assert.equal(result.status, 200);
      assert.deepEqual(events.filter(e => e.streamRequestId === model && e.delta).map(e => e.delta), ['ANSWER']);
      assert.equal(events.filter(e => e.streamRequestId === model && e.done && !e.error).length, 1);
    }
    assert.equal(calls.filter(call => call.model === 'retry').length, 2);
    assert.equal(history.filter(row => row.threadId === 'retry' && row.role === 'user').length, 1, 'transport retries must not duplicate chat history');
    assert(logs.some(line => line.includes('retry=1') && /UND_ERR_SOCKET|ECONNRESET/.test(line)), 'retry diagnostics should retain the network cause');

    const failed = await request('drop');
    assert.equal(failed.status, 502);
    assert.match(failed.body.error.message, /UND_ERR_SOCKET|ECONNRESET/);
    assert.equal(calls.filter(call => call.model === 'drop').length, 3);
    const partial = await request('partial');
    assert.equal(partial.status, 502, 'an SSE error after HTTP 200 must fail the IPC request');
    assert.match(partial.body.error.message, /terminated|UND_ERR_SOCKET|ECONNRESET/);
    assert.equal(calls.filter(call => call.model === 'partial').length, 1);
    assert.equal(events.filter(e => e.streamRequestId === 'partial' && e.delta === 'ANSWER').length, 1);
    assert(events.some(e => e.streamRequestId === 'partial' && e.error && e.done));
    assert(!events.some(e => e.streamRequestId === 'partial' && e.done && !e.error));

    config.upstream.timeoutMs = 100;
    const idle = await request('idle');
    assert.equal(idle.status, 504);
    assert.equal(idle.body.error.code, 'upstream_timeout');
    config.upstream.timeoutMs = 5000;
    const canceled = request('cancel').then(value => value, error => error);
    const cancelDeadline = Date.now() + 2000;
    while (!events.some(e => e.streamRequestId === 'cancel' && e.delta)) {
      assert(Date.now() < cancelDeadline, 'cancel fixture never received its first chunk');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal((await handlers.get('provider:abort-chat')(event, { clientRequestId: 'request-cancel', reason: 'user_cancel' })).ok, true);
    const cancelError = await canceled;
    assert.equal(cancelError.name, 'AbortError');
    assert.match(cancelError.message, /chat_aborted:user_cancel/);
    assert(events.some(e => e.streamRequestId === 'cancel' && e.canceled));
    const nonstream = await request('nonstream', { stream: false });
    assert.equal(nonstream.status, 200);
    assert.equal(nonstream.body.choices[0].message.content, 'ANSWER');

    const shuttingDown = request('shutdown').then(value => value, error => error);
    const shutdownDeadline = Date.now() + 2000;
    while (!events.some(e => e.streamRequestId === 'shutdown' && e.delta)) {
      assert(Date.now() < shutdownDeadline, 'shutdown fixture never received its first chunk');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await chatService.closeAsync();
    assert.equal((await shuttingDown).name, 'AbortError', 'shutdown must cancel an active stream');
    await assert.rejects(chatService.request({}), /chat_service_closed/);

    // Verify IPC stream parsing without any loopback listener.
    requestChat = async body => {
      let text = 'data: {"choices":[{"delta":{"content":"LOCAL"},"finish_reason":"stop"}]}\n\n';
      if (body.model === 'malformed') text = 'data: {invalid}\n\n';
      if (body.model === 'fragmented-error') text = 'data: {"error":{"message":"fragmented failure","code":"upstream_bad_response"}}';
      if (body.model === 'done-open') text += 'data: [DONE]\n\n';
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(Buffer.from(text));
        if (body.model !== 'done-open') controller.close();
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    };
    assert.equal((await request('missing-done')).body.error.code, 'provider_stream_terminated');
    assert.equal((await request('malformed')).body.error.code, 'invalid_sse_frame');
    assert.equal((await request('fragmented-error', { streamRequestId: '' })).body.error.message, 'fragmented failure');
    const finished = await Promise.race([
      request('done-open'),
      new Promise((_, reject) => { timers.add(setTimeout(() => reject(new Error('IPC ignored DONE')), 2000)); })
    ]);
    assert.equal(finished.status, 200, 'IPC should finish on DONE even if the server leaves HTTP open');
    console.log(JSON.stringify({ ok: true, checks: 14, upstreamRequests: calls.length }));
  } finally {
    for (const timer of timers) clearTimeout(timer as any);
    for (const socket of sockets) (socket as any).destroy();
    await chatService.closeAsync();
    await new Promise(resolve => upstream.close(resolve));
    assert(path.dirname(path.resolve(dataRoot)) === path.resolve(os.tmpdir()) && path.basename(dataRoot).startsWith('chat-stream-errors-'));
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
