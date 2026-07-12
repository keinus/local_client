/* eslint-disable no-console */
const http = require('node:http');
const { once } = require('node:events');
const { postJson } = require('../src/localHttpJsonClient');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readBody(req): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

async function startDelayedJsonServer(delayMs = 150) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method, url: req.url, body, auth: req.headers.authorization || '' });
    setTimeout(() => {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Smoke-Trace': 'delayed'
      });
      res.end(JSON.stringify({ ok: true, body: JSON.parse(body || '{}') }));
    }, delayMs);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, requests, url: `http://127.0.0.1:${server.address().port}/json` };
}

async function startNeverRespondingServer() {
  let resolveClosed: any = null;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const server = http.createServer(async (req, _res) => {
    req.on('close', () => resolveClosed(true));
    await readBody(req);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, closed, url: `http://127.0.0.1:${server.address().port}/json` };
}

async function startDripJsonServer(intervalMs = 30) {
  let resolveClosed: any = null;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const server = http.createServer(async (req, res) => {
    await readBody(req);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    const parts = ['{"', 'ok', '":', 'true', '}'];
    let index = 0;
    const timer = setInterval(() => {
      if (res.destroyed || index >= parts.length) {
        clearInterval(timer);
        if (!res.destroyed) res.end();
        return;
      }
      res.write(parts[index]);
      index += 1;
    }, intervalMs);
    res.on('close', () => {
      clearInterval(timer);
      resolveClosed(true);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, closed, url: `http://127.0.0.1:${server.address().port}/json` };
}

async function startOversizedServer(declaredLength) {
  let resolveClosed: any = null;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const server = http.createServer(async (req, res) => {
    await readBody(req);
    const payload = 'x'.repeat(4096);
    res.on('close', () => resolveClosed(true));
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      ...(declaredLength ? { 'Content-Length': String(Buffer.byteLength(payload)) } : {})
    });
    res.end(payload);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, closed, url: `http://127.0.0.1:${server.address().port}/json` };
}

async function withTimeout(promise, timeoutMs, label) {
  let timer: any = null;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout:${label}`)), timeoutMs);
    })
  ]);
}

async function main() {
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('global_fetch_should_not_be_used');
  };

  const delayed = await startDelayedJsonServer();
  try {
    const resp = await postJson(delayed.url, {
      headers: {
        Authorization: 'Bearer smoke-key'
      },
      body: { message: 'delayed headers are allowed' },
      timeoutMs: 2000
    });
    assert(resp.status === 200, `delayed response status ${resp.status}`);
    assert(resp.ok === true, 'delayed response should be ok');
    assert(resp.headers.get('x-smoke-trace') === 'delayed', 'response header lookup should be case-insensitive');
    const payload = await resp.json();
    assert(payload?.body?.message === 'delayed headers are allowed', 'JSON payload mismatch');
    assert(delayed.requests.length === 1, 'delayed server should receive one request');
    assert(delayed.requests[0].auth === 'Bearer smoke-key', 'authorization header missing');
  } finally {
    delayed.server.close();
    await once(delayed.server, 'close');
  }

  const aborting = await startNeverRespondingServer();
  const controller = new AbortController();
  try {
    const request = postJson(aborting.url, {
      body: { cancel: true },
      signal: controller.signal,
      timeoutMs: 5000
    });
    setTimeout(() => controller.abort('smoke_cancel'), 50);
    let errorName = '';
    try {
      await request;
    } catch (err) {
      errorName = String(err?.name || '');
    }
    assert(errorName === 'AbortError', `abort should reject with AbortError, got ${errorName}`);
    await withTimeout(aborting.closed, 2000, 'abort_socket_close');
  } finally {
    aborting.server.close();
    await once(aborting.server, 'close');
  }

  const drip = await startDripJsonServer();
  try {
    const startedAt = Date.now();
    let timeoutMessage = '';
    try {
      await postJson(drip.url, {
        body: { drip: true },
        timeoutMs: 50
      });
    } catch (err) {
      timeoutMessage = String(err?.message || '');
    }
    assert(timeoutMessage === 'local_provider_timeout', `drip response should hit wall deadline, got ${timeoutMessage}`);
    assert(Date.now() - startedAt < 160, 'wall deadline should not extend for response activity');
    await withTimeout(drip.closed, 2000, 'drip_socket_close');
  } finally {
    drip.server.close();
    await once(drip.server, 'close');
  }

  for (const declaredLength of [true, false]) {
    const oversized = await startOversizedServer(declaredLength);
    try {
      let code = '';
      try {
        await postJson(oversized.url, {
          body: { oversized: true },
          timeoutMs: 2000,
          maxResponseBytes: 1024
        });
      } catch (err) {
        code = String(err?.code || '');
      }
      assert(code === 'response_too_large', `${declaredLength ? 'declared' : 'chunked'} overflow should reject, got ${code}`);
      await withTimeout(oversized.closed, 2000, `${declaredLength ? 'declared' : 'chunked'}_overflow_close`);
    } finally {
      oversized.server.close();
      await once(oversized.server, 'close');
    }
  }
  global.fetch = originalFetch;

  console.log(JSON.stringify({ ok: true, checks: 14 }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
