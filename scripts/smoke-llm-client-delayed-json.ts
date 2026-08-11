/* eslint-disable no-console */
const http = require('node:http');
const { once } = require('node:events');
const { chatCompletion } = require('../src/llmClient');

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
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Upstream-Smoke': 'delayed'
      });
      res.end(JSON.stringify({
        id: `chatcmpl-llm-delayed-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'smoke-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'delayed llm ok' },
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

async function main() {
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('global_fetch_should_not_be_used_for_non_stream_json');
  };

  const upstream = await startDelayedUpstream();
  try {
    const result = await chatCompletion({
      runtime: {
        baseUrl: upstream.baseUrl,
        token: 'upstream-smoke-token',
        model: 'smoke-model',
        timeoutMs: 2000
      },
      body: {
        model: 'smoke-model',
        stream: false,
        messages: [{ role: 'user', content: 'delayed headers smoke' }]
      }
    });
    assert(result.completion.status === 200, `status ${result.completion.status}`);
    assert(result.completion.headers.get('x-upstream-smoke') === 'delayed', 'header lookup mismatch');
    assert(result.completion.content === 'delayed llm ok', 'payload content mismatch');
    assert(upstream.calls.length === 1, `expected one call, got ${upstream.calls.length}`);
    assert(upstream.calls[0].auth === 'Bearer upstream-smoke-token', 'token header mismatch');
    assert(upstream.calls[0].body.stream === true, 'llmClient must force upstream streaming');

    let oversizedFetchCalls = 0;
    let rejectedOversizedBody = false;
    try {
      await chatCompletion({
        runtime: {
          baseUrl: upstream.baseUrl,
          token: 'upstream-smoke-token',
          model: 'smoke-model',
          timeoutMs: 2000
        },
        body: {
          model: 'smoke-model',
          stream: false,
          messages: [{ role: 'user', content: `oversized upstream body ${'x'.repeat(110000)}` }]
        },
        fetchImpl: async () => {
          oversizedFetchCalls += 1;
          throw new Error('oversized_fetch_should_not_be_called');
        }
      });
    } catch (err) {
      rejectedOversizedBody = err?.code === 'upstream_input_too_large' && err?.status === 413;
    }
    assert(rejectedOversizedBody, 'oversized llmClient body should be rejected locally');
    assert(oversizedFetchCalls === 0, `oversized llmClient body should not reach fetch, got ${oversizedFetchCalls}`);

    const beforeHighCapCalls = upstream.calls.length;
    const highCapResult = await chatCompletion({
      runtime: {
        baseUrl: upstream.baseUrl,
        token: 'upstream-smoke-token',
        model: 'smoke-model',
        timeoutMs: 2000,
        upstreamMaxBytes: 140000
      },
      body: {
        model: 'smoke-model',
        stream: false,
        messages: [{ role: 'user', content: `custom high cap upstream body ${'z'.repeat(110000)}` }]
      }
    });
    assert(highCapResult.completion.status === 200, `custom high cap status ${highCapResult.completion.status}`);
    assert(upstream.calls.length === beforeHighCapCalls + 1, 'llmClient should send bodies allowed by runtime upstreamMaxBytes');

    let customCapFetchCalls = 0;
    let rejectedCustomCapBody = false;
    try {
      await chatCompletion({
        runtime: {
          baseUrl: upstream.baseUrl,
          token: 'upstream-smoke-token',
          model: 'smoke-model',
          timeoutMs: 2000,
          upstreamMaxBytes: 32768
        },
        body: {
          model: 'smoke-model',
          stream: false,
          messages: [{ role: 'user', content: `custom cap upstream body ${'y'.repeat(36000)}` }]
        },
        fetchImpl: async () => {
          customCapFetchCalls += 1;
          throw new Error('custom_cap_fetch_should_not_be_called');
        }
      });
    } catch (err) {
      rejectedCustomCapBody = err?.code === 'upstream_input_too_large' && err?.status === 413 && err?.maxBytes === 32768;
    }
    assert(rejectedCustomCapBody, 'llmClient should honor runtime upstreamMaxBytes below the default hard cap');
    assert(customCapFetchCalls === 0, `custom capped llmClient body should not reach fetch, got ${customCapFetchCalls}`);

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, oversizedFetchCalls, customCapFetchCalls }));
  } finally {
    global.fetch = originalFetch;
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
