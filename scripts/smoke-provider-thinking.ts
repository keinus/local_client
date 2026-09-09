/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function startUpstream() {
  const calls: any[] = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push({ url: req.url, body });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-thinking-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [{
        index: 0,
        message: { role: 'assistant', content: 'ok' },
        finish_reason: 'stop'
      }]
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${(server.address() as any).port}/v1/chat/completions`
  };
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function postChat(baseUrl, key, model) {
  const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'thinking smoke' }],
      stream: false,
      metadata: { rag: { enabled: false } }
    })
  });
  assert(resp.status === 200, `provider status expected 200 got ${resp.status}`);
  await resp.text();
}

async function main() {
  const upstream = await startUpstream();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'localrag-thinking-'));
  const providerKey = 'provider-thinking-key';
  const runtime: any = {
    upstreamToken: '',
    appliedConfig: {
      provider: {
        requestBodyMaxBytes: 1024 * 1024,
        upstreamTimeoutMs: 5000,
        rateLimitRpm: 0
      },
      rag: {
        enabledDefault: false
      },
      upstream: {
        baseUrl: upstream.baseUrl,
        model: 'qwen3:8b',
        modelMeta: { id: 'qwen3:8b', ownedBy: 'ollama' },
        modelOverrides: {}
      },
      wiki: {}
    }
  };
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => runtime
  });
  await once(provider, 'listening');
  const providerBaseUrl = `http://127.0.0.1:${(provider.address() as any).port}`;

  try {
    await postChat(providerBaseUrl, providerKey, 'qwen3:8b');
    assert(upstream.calls[0]?.body?.think === undefined, 'Qwen should use the server thinking default unless explicitly configured');

    runtime.appliedConfig.upstream.modelOverrides = {
      'qwen3:8b': { defaultExtraBody: { think: false } }
    };
    await postChat(providerBaseUrl, providerKey, 'qwen3:8b');
    assert(upstream.calls[1]?.body?.think === false, 'model override should disable forwarded think');

    runtime.appliedConfig.upstream.model = 'deepseek/deepseek-r1';
    runtime.appliedConfig.upstream.modelMeta = { id: 'deepseek/deepseek-r1', ownedBy: 'openrouter' };
    runtime.appliedConfig.upstream.modelOverrides = {};
    await postChat(providerBaseUrl, providerKey, 'deepseek/deepseek-r1');
    assert(
      !Object.prototype.hasOwnProperty.call(upstream.calls[2]?.body || {}, 'think'),
      'remote reasoning providers should not receive local think param'
    );

    console.log(JSON.stringify({ ok: true }));
  } finally {
    await closeServer(provider);
    await closeServer(upstream.server);
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
