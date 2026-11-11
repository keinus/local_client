const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { codexProviderBaseUrl } = require('./agentic/codexConfig');

// Codex owns the turn and request history. Apply the app's explicit generation
// limits to its Responses request before sending it to the configured provider.
async function openCodexGenerationGateway(runtime, body, signal) {
  const overrides: any = {};
  const maxTokens = Number(body.max_completion_tokens ?? body.max_tokens);
  if (Number.isSafeInteger(maxTokens) && maxTokens > 0) overrides.max_output_tokens = maxTokens;
  for (const key of ['temperature', 'top_p']) {
    if (Number.isFinite(body[key])) overrides[key] = body[key];
  }
  if (!Object.keys(overrides).length) return null;

  const target = new URL(`${codexProviderBaseUrl(runtime)}/responses`);
  const token = crypto.randomBytes(32).toString('hex');
  const authorization = runtime.token ? `Bearer ${runtime.token}` : '';
  if (/[\r\n\0]/.test(authorization)) throw new Error('codex_provider_token_invalid');
  const server = http.createServer(async (req, res) => {
    if (req.headers.origin || req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(403).end();
      return;
    }
    if (req.url !== '/v1/responses' || req.method !== 'POST') {
      res.writeHead(404).end();
      return;
    }
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 64 * 1024 * 1024) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      signal.throwIfAborted();
      if (res.destroyed) return;
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const upstream = (target.protocol === 'https:' ? https : http).request(target, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream',
          ...(authorization ? { Authorization: authorization } : {}) }
      }, (response) => {
        const headers = { 'Content-Type': response.headers['content-type'] || 'application/json',
          ...(response.headers['retry-after'] ? { 'Retry-After': response.headers['retry-after'] } : {}) };
        res.writeHead(response.statusCode || 502, headers);
        response.on('error', () => res.destroy());
        response.pipe(res);
      });
      res.once('close', () => upstream.destroy());
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502).end('codex_provider_request_failed');
        else res.destroy();
      });
      upstream.end(JSON.stringify({ ...payload, ...overrides }));
    } catch {
      if (!res.headersSent) res.writeHead(502).end('codex_provider_request_failed');
      else res.destroy();
    }
  });
  const close = () => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  };
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    signal.throwIfAborted();
    return { runtime: { ...runtime, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiPaths: undefined, token }, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { openCodexGenerationGateway };
