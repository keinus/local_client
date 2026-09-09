/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const ragPreparation = require('../src/ragPreparationService');

// Keep this transport test independent of search ranking and index readiness.
const originalPrepareRag = ragPreparation.prepareRag;
ragPreparation.prepareRag = async ({ messages }) => ({
  messages,
  docHits: [{ source_uri: 'wiki/idle.md', title: 'Idle timeout evidence', score: 1, text: 'The documented value is 42.' }],
  ragTrace: { included_count: 1 }
});
let startProviderServer;
try {
  ({ startProviderServer } = require('../src/providerServer'));
} finally {
  ragPreparation.prepareRag = originalPrepareRag;
}

const IDLE_MS = 300;
const CHUNK_MS = 60;
const COMPACT_JSON = JSON.stringify({ compact_body: 'The documented value is 42.' });
const ANSWER = 'The documented value is 42.';

function deferred() {
  let resolve: (value?: any) => void;
  const promise = new Promise<any>((done) => { resolve = done; });
  return { promise, resolve };
}

async function withDeadline(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout:${label}`)), ms); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function writeChunk(res, delta, finishReason = null) {
  res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`);
}

async function streamReply(res, content, activity = 'reasoning', finishReason = 'stop') {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  // Each response outlasts IDLE_MS; only real received bytes should reset it.
  for (let index = 0; index < 7; index += 1) {
    if (res.destroyed) return;
    if (activity === 'comment') res.write(': still working\n\n');
    else if (activity === 'content') {
      const width = Math.ceil(content.length / 7);
      writeChunk(res, { content: content.slice(index * width, (index + 1) * width) });
    } else writeChunk(res, { reasoning_content: `thinking ${index}\n` });
    await new Promise((resolve) => setTimeout(resolve, CHUNK_MS));
  }
  if (res.destroyed) return;
  if (activity !== 'content') writeChunk(res, { content });
  writeChunk(res, {}, finishReason);
  res.end('data: [DONE]\n\n');
}

async function runCase(mode) {
  const compactionStarted = deferred();
  const compactionClosed = deferred();
  const retryClosed = deferred();
  const state = { direct: 0, compaction: 0, retry: 0, failures: [], compactionBodies: [] };
  const upstream = http.createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      assert.equal(body.stream, true, 'every model request must stream');
      const compact = body.messages.some((message) => String(message.content).includes('compress source body text for retrieval-augmented generation'));
      if (compact) {
        state.compaction += 1;
        state.compactionBodies.push(body);
        res.on('close', () => compactionClosed.resolve());
        if (mode === 'json-recovery' && state.compaction === 1) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'response_format json_object unsupported' } }));
          return;
        }
        if (mode === 'silent-compaction' || mode === 'cancel-compaction') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          writeChunk(res, { reasoning_content: 'thinking before silence' });
          compactionStarted.resolve();
          return;
        }
        compactionStarted.resolve();
        if (mode === 'silent-retry') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          writeChunk(res, { content: COMPACT_JSON }, 'stop');
          res.end('data: [DONE]\n\n');
        } else if (mode === 'json-recovery' && state.compaction === 2) {
          await streamReply(res, '{"compact_body":', 'comment', 'length');
        } else {
          await streamReply(res, COMPACT_JSON);
        }
        return;
      }
      if (state.direct === 0) {
        state.direct += 1;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'request (9000 tokens) exceeds the available context size (8192 tokens)' } }));
        return;
      }
      state.retry += 1;
      res.on('close', () => retryClosed.resolve());
      assert(body.messages.some((message) => String(message.content).includes('pack=compacted')), 'retry must use compacted evidence');
      if (mode === 'silent-retry') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        writeChunk(res, { reasoning_content: 'waiting for final answer' });
        return;
      }
      await streamReply(res, ANSWER, 'content');
    } catch (error) {
      state.failures.push(String(error?.message || error));
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: String(error?.message || error) } }));
    }
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const logs = [];
  const providerKey = 'fallback-idle-smoke-key';
  const provider = startProviderServer({
    host: '127.0.0.1', port: 0, providerKey,
    dataRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'rag-fallback-idle-')),
    onLog: (line) => logs.push(line),
    getRuntimeState: () => ({ upstreamToken: '', appliedConfig: {
      provider: { upstreamTimeoutMs: IDLE_MS, rateLimitRpm: 0 },
      upstream: { baseUrl: `http://127.0.0.1:${upstream.address().port}/v1/chat/completions`, model: 'fallback-idle-model', modelMeta: { contextWindow: 16384, maxOutputTokens: 512 } },
      rag: { enabledDefault: true, contextCompactionEnabled: true, contextCompactionTimeoutMs: 2000, longContextSynthesisEnabled: false },
      wiki: {}
    } })
  });
  await provider.ready;
  const controller = new AbortController();
  try {
    const request = fetch(`http://127.0.0.1:${provider.address().port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${providerKey}` },
      body: JSON.stringify({ model: 'fallback-idle-model', stream: false, messages: [{ role: 'user', content: 'Find the documented value.' }] }),
      signal: controller.signal
    });
    if (mode === 'cancel-compaction') {
      const rejected = assert.rejects(request, (error) => error.name === 'AbortError');
      await withDeadline(compactionStarted.promise, 2000, 'compaction_start');
      controller.abort();
      await rejected;
      await withDeadline(compactionClosed.promise, 1000, 'canceled_compaction_socket_close');
      assert.equal(state.retry, 0, 'cancellation must not start the final retry');
    } else {
      const response: any = await withDeadline(request, 5000, `${mode}_response`);
      const payload = await response.json();
      if (mode.startsWith('silent-')) {
        assert.equal(response.status, 504, `silent phase must still time out: ${JSON.stringify(payload)}`);
        assert.equal(payload.error?.code, 'upstream_timeout');
        await withDeadline(mode === 'silent-compaction' ? compactionClosed.promise : retryClosed.promise, 1000, 'idle_socket_close');
        assert.equal(state.compaction, 1);
        assert.equal(state.retry, mode === 'silent-compaction' ? 0 : 1);
      } else {
        assert.equal(response.status, 200, `active ${mode} must not time out: ${JSON.stringify(payload)} logs=${logs.slice(-8).join(' | ')}`);
        assert.equal(payload.choices?.[0]?.message?.content, ANSWER);
        assert.equal(state.retry, 1);
        assert.equal(state.compaction, mode === 'json-recovery' ? 3 : 1);
        if (mode === 'json-recovery') {
          assert(state.compactionBodies[0].response_format, 'first attempt must request JSON format');
          assert(state.compactionBodies.slice(1).every((body) => !body.response_format), 'format fallback and continuation must retain their request options');
        }
      }
    }
    assert.deepEqual(state.failures, []);
    return { mode, compaction: state.compaction, retry: state.retry };
  } finally {
    controller.abort();
    await provider.closeAsync();
    upstream.closeAllConnections?.();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
}

async function main() {
  const results = [];
  for (const mode of ['active', 'json-recovery', 'silent-compaction', 'silent-retry', 'cancel-compaction']) {
    results.push(await runCase(mode));
  }
  console.log(JSON.stringify({ ok: true, results }));
}

main().catch((error) => {
  console.error(`SMOKE FAIL: ${error?.stack || error}`);
  process.exit(1);
});
