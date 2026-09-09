/* eslint-disable no-console */
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

const { createUpstreamLlmClient } = require('../src/upstreamLlmClient');

function deferred() {
  let resolve: (value?: unknown) => void = () => {};
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_for_timeout');
}

async function main() {
  const gates = [deferred(), deferred(), deferred()];
  const calls: any[] = [];
  const sockets = new Map<any, number>();
  const closedSockets: number[] = [];
  let nextSocketId = 0;
  let active = 0;
  let maxActive = 0;

  const server = http.createServer(async (req, res) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) raw += chunk;
    const socketId = sockets.get(req.socket);
    const body = JSON.parse(raw);
    const call = { socketId, body, path: req.url, started: Date.now() };
    calls.push(call);
    try {
      if (req.url === '/active-abort') {
        await Promise.race([
          once(req, 'aborted').catch(() => {}),
          once(req.socket, 'close').catch(() => {})
        ]);
        return;
      }
      if (req.url === '/malformed') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {invalid-json}\n\n');
        return;
      }
      if (req.url === '/finish-tool') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {
          tool_calls: [{ index: 0, id: 'call_finish', type: 'function', function: { name: 'lookup', arguments: '{}' } }]
        }, finish_reason: 'tool_calls' }] })}\n\n`);
        // Keep HTTP open after the completed model turn; the client must close
        // this socket and release its queue before another turn can start.
        await once(req.socket, 'close');
        return;
      }

      const gate = gates.filter(Boolean)[calls.filter((row) => row.path === '/v1/chat/completions').length - 1];
      if (gate) await gate.promise;
      const answerIndex = calls.length;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `answer-${answerIndex}` }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    } finally {
      active -= 1;
    }
  });
  server.on('connection', (socket) => {
    const id = ++nextSocketId;
    sockets.set(socket, id);
    socket.on('close', () => closedSockets.push(id));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const client = createUpstreamLlmClient();
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const url = `${origin}/v1/chat/completions`;
  const first = client.request({ url, body: { model: 'smoke', messages: [] } });
  const second = client.request({ url, body: { model: 'smoke', messages: [] } });
  await waitFor(() => calls.length === 1);
  assert.equal(maxActive, 1);
  assert.equal(client.snapshot().queued, 1);
  assert.equal(calls[0].body.stream, true);

  gates[0].resolve();
  const firstResult = await first;
  assert.equal(firstResult.content, 'answer-1');
  await waitFor(() => closedSockets.includes(calls[0].socketId));
  await waitFor(() => calls.length === 2);
  assert.notEqual(calls[0].socketId, calls[1].socketId);
  assert.equal(maxActive, 1);
  gates[1].resolve();
  await second;
  await waitFor(() => closedSockets.includes(calls[1].socketId));

  const queuedAbort = new AbortController();
  const third = client.request({ url, body: { model: 'smoke', messages: [] } });
  const cancelled = client.request({ url, body: { model: 'smoke', messages: [] }, signal: queuedAbort.signal });
  queuedAbort.abort('queued_cancel');
  await assert.rejects(cancelled, /queued_cancel|aborted/);
  await waitFor(() => calls.length === 3);
  gates[2].resolve();
  await third;
  assert.equal(calls.length, 3, 'queued cancellation must not reach the server');

  const activeAbort = new AbortController();
  const aborted = client.request({
    url: `${origin}/active-abort`,
    body: { model: 'smoke', messages: [] },
    signal: activeAbort.signal
  });
  await waitFor(() => calls.some((call) => call.path === '/active-abort'));
  activeAbort.abort('active_cancel');
  await assert.rejects(aborted, /active_cancel|aborted/);

  await assert.rejects(
    client.request({ url: `${origin}/malformed`, body: { model: 'smoke', messages: [] } }),
    /invalid_upstream_sse_json/
  );

  const recovery = client.request({ url, body: { model: 'smoke', messages: [] } });
  await waitFor(() => calls.length === 6);
  const recoveryResult = await recovery;
  assert.match(recoveryResult.content, /^answer-/);
  assert.equal(maxActive, 1);
  assert.equal(new Set(calls.map((call) => call.socketId)).size, calls.length);
  assert.equal(client.snapshot().active, false);
  assert.equal(client.snapshot().queued, 0);

  const finishOnly = client.request({ url: `${origin}/finish-tool`, body: { model: 'smoke', messages: [] } });
  const afterTool = client.request({ url, body: { model: 'smoke', messages: [] } });
  const finishedTool = await finishOnly;
  assert.equal(finishedTool.toolCalls[0]?.function?.name, 'lookup');
  await afterTool;
  await waitFor(() => closedSockets.includes(calls.find((call) => call.path === '/finish-tool').socketId));
  assert.equal(maxActive, 1, 'completed tool turn must release its socket before the queued model turn');
  assert.equal(new Set(calls.map((call) => call.socketId)).size, calls.length);
  assert.equal(client.snapshot().active, false);
  assert.equal(client.snapshot().queued, 0);

  server.closeAllConnections?.();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  console.log(JSON.stringify({ ok: true, calls: calls.length, maxActive, sockets: nextSocketId }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
