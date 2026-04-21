/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultConfig } = require('../src/config');
const { saveOpenWebUiToken } = require('../src/secretStore');
const { startProviderServer } = require('../src/providerServer');
const { createRuntimeState, applyHotReloadConfig } = require('../src/runtimeState');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function reservePort() {
  const server = http.createServer();
  const port = await listen(server);
  await close(server);
  return port;
}

async function waitListening(server) {
  if (server.listening) return server.address().port;
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return server.address().port;
}

async function close(server) {
  await new Promise((resolve) => server.close(() => resolve()));
}

function completionPayload(model, content) {
  return {
    id: `chatcmpl-${Math.random().toString(16).slice(2)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content
        },
        finish_reason: 'stop'
      }
    ],
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0
    }
  };
}

function createUpstreamServer(label, expectedToken, seen) {
  return http.createServer((req, res) => {
    if (
      req.method !== 'POST' ||
      !new Set(['/api/chat/completions', '/v1/chat/completions', '/api/v1/chat/completions']).has(req.url)
    ) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const auth = String(req.headers.authorization || '');
      seen.push({ url: req.url, auth });
      if (auth !== `Bearer ${expectedToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: 'bad_token', code: 'invalid_api_key' } }));
        return;
      }

      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }

      const userText = String(body?.messages?.[body.messages.length - 1]?.content || '').trim();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completionPayload(String(body.model || `${label}-model`), `${label}:${userText}`)));
    });
  });
}

async function postChat(port, providerKey, prompt) {
  const resp = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${providerKey}`
    },
    body: JSON.stringify({
      model: 'local-mvp-model',
      stream: false,
      messages: [{ role: 'user', content: prompt }],
      metadata: { rag: { enabled: false } }
    })
  });
  return {
    status: resp.status,
    body: await resp.json()
  };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-hot-reload-'));
  fs.mkdirSync(path.join(dataRoot, 'secrets'), { recursive: true });
  const providerPort = await reservePort();
  const providerKey = 'hot-reload-provider-key';
  const seenA = [];
  const seenB = [];
  const upstreamA = createUpstreamServer('A', 'token-a', seenA);
  const upstreamB = createUpstreamServer('B', 'token-b', seenB);
  let providerServer = null;

  let serverAClosed = false;
  let serverBClosed = false;
  let providerClosed = false;

  try {
    const upstreamPortA = await listen(upstreamA);
    const upstreamPortB = await listen(upstreamB);
    saveOpenWebUiToken(dataRoot, 'alpha', 'token-a');
    saveOpenWebUiToken(dataRoot, 'beta', 'token-b');

    const config = defaultConfig();
    config.provider.listenHost = '127.0.0.1';
    config.provider.port = providerPort;
    config.provider.requestBodyMaxBytes = 1024 * 1024;
    config.provider.upstreamTimeoutMs = 1000;
    config.provider.rateLimitRpm = 0;
    config.rag.enabledDefault = false;
    config.upstream.baseUrl = `http://127.0.0.1:${upstreamPortA}`;
    config.upstream.profileId = 'alpha';
    config.upstream.model = 'model-a';
    config.docIngest.docStoreMode = 'json_only';

    const runtimeState = createRuntimeState(dataRoot, config);
    assert(runtimeState.upstreamToken === 'token-a', 'initial token should come from alpha profile');

    providerServer = startProviderServer({
      host: config.provider.listenHost,
      port: config.provider.port,
      providerKey,
      getRuntimeState: () => runtimeState,
      dataRoot,
      docStoreMode: config.docIngest.docStoreMode,
      defaultKbId: 'default',
      defaultCodeKbId: 'default',
      onLog: () => {},
      historyStore: null
    });
    await waitListening(providerServer);

    const first = await postChat(providerPort, providerKey, 'hello-a');
    assert(first.status === 200, `first chat expected 200 got ${first.status}`);
    assert(first.body?.choices?.[0]?.message?.content === 'A:hello-a', 'first chat should hit upstream A');
    assert(seenA.length === 1, `upstream A should receive one request, got ${seenA.length}`);
    assert(seenA[0].auth === 'Bearer token-a', 'upstream A should receive alpha token');

    const savedConfig = JSON.parse(JSON.stringify(config));
    savedConfig.upstream.baseUrl = `http://127.0.0.1:${upstreamPortB}`;
    savedConfig.upstream.profileId = 'beta';
    savedConfig.upstream.model = 'model-b';
    savedConfig.provider.listenHost = '0.0.0.0';
    savedConfig.provider.port = providerPort + 1;
    applyHotReloadConfig(runtimeState, dataRoot, savedConfig);

    assert(runtimeState.upstreamToken === 'token-b', 'updated token should come from beta profile');
    assert(runtimeState.appliedConfig.provider.listenHost === '127.0.0.1', 'listenHost should remain restart-bound');
    assert(runtimeState.appliedConfig.provider.port === providerPort, 'port should remain restart-bound');

    const second = await postChat(providerPort, providerKey, 'hello-b');
    assert(second.status === 200, `second chat expected 200 got ${second.status}`);
    assert(second.body?.choices?.[0]?.message?.content === 'B:hello-b', 'second chat should hit upstream B');
    assert(seenB.length === 1, `upstream B should receive one request, got ${seenB.length}`);
    assert(seenB[0].auth === 'Bearer token-b', 'upstream B should receive beta token');

    await close(providerServer);
    providerClosed = true;
    await close(upstreamA);
    serverAClosed = true;
    await close(upstreamB);
    serverBClosed = true;

    console.log(JSON.stringify({ ok: true, providerPort, first: seenA[0], second: seenB[0] }));
  } finally {
    if (!providerClosed && providerServer) await close(providerServer).catch(() => {});
    if (!serverAClosed) await close(upstreamA).catch(() => {});
    if (!serverBClosed) await close(upstreamB).catch(() => {});
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
