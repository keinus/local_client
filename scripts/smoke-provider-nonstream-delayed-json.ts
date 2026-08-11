/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { postJson } = require('../src/localHttpJsonClient');
const { startProviderServer } = require('../src/providerServer');
const { initWiki } = require('../src/wikiStore');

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

async function startDelayedUpstream(delayMs = 150) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push({ body, auth: req.headers.authorization || '' });
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id: `chatcmpl-provider-delayed-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'smoke-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'provider delayed upstream ok' },
            finish_reason: 'stop'
          }
        ]
      }));
    }, delayMs);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, calls, baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions` };
}

function startProvider({ upstream, dataRoot, historyStore, onLog = () => {} }: any) {
  const providerKey = 'provider-smoke-key';
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog,
    historyStore,
    getRuntimeState: () => ({
      upstreamToken: 'upstream-smoke-token',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 2000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {},
        apiPaths: {}
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('global_fetch_should_not_be_used_for_provider_non_stream_json');
  };

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-nonstream-delayed-'));
  initWiki(dataRoot);
  const upstream = await startDelayedUpstream();
  const logs = [];
  const historyStore = {
    appendMessage() {
      throw new Error('history_append_message_smoke_failure');
    },
    appendTurn() {
      throw new Error('history_append_turn_smoke_failure');
    }
  };
  const { provider, providerKey } = startProvider({
    upstream,
    dataRoot,
    historyStore,
    onLog: (line) => {
      logs.push(String(line || ''));
    }
  });
  await once(provider, 'listening');

  try {
    const resp = await postJson(`http://127.0.0.1:${provider.address().port}/v1/chat/completions`, {
      headers: {
        Authorization: `Bearer ${providerKey}`
      },
      body: {
        model: 'smoke-model',
        stream: false,
        messages: [{ role: 'user', content: 'provider delayed upstream smoke' }],
        metadata: { rag: { enabled: false } }
      },
      timeoutMs: 5000
    });
    assert(resp.status === 200, `provider status ${resp.status}`);
    const payload = await resp.json();
    assert(payload.choices?.[0]?.message?.content === 'provider delayed upstream ok', 'provider content mismatch');
    assert(upstream.calls.length === 1, `expected one upstream call, got ${upstream.calls.length}`);
    assert(upstream.calls[0].auth === 'Bearer upstream-smoke-token', 'upstream token header mismatch');
    assert(upstream.calls[0].body.stream === true, 'provider non-stream responses must still use upstream streaming');
    assert(logs.some((line) => line.includes('history_submit_error=history_append_message_smoke_failure')), 'history submit failure was not isolated and logged');
    assert(logs.some((line) => line.includes('history_complete_error=history_append_turn_smoke_failure')), 'history completion failure was not isolated and logged');

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length }));
  } finally {
    global.fetch = originalFetch;
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
