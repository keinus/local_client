// Test-only HTTP fixture for existing chat/LLM integration checks. The desktop
// application uses createChatService.request directly and never loads this file.
const http = require('node:http');
const { createChatService } = require('../src/chatService');

function startChatTestServer(options) {
  const service = createChatService({ ...options, getRuntimeState: () => {
    const runtime = options.getRuntimeState?.() || {};
    const config = runtime.appliedConfig || {};
    return { ...runtime, appliedConfig: { ...config, upstream: {
      ...config.upstream, timeoutMs: config.upstream?.timeoutMs ?? config.provider?.upstreamTimeoutMs
    } } };
  } });
  const server = http.createServer(async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort('client_disconnected'); });
    try {
      req.setEncoding('utf8');
      let text = '';
      for await (const chunk of req) text += chunk;
      const response = await service.request(JSON.parse(text), { signal: controller.signal });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      for await (const chunk of response.body) {
        if (res.destroyed) break;
        res.write(chunk);
      }
      res.end();
    } catch (err) {
      if (!res.headersSent) res.writeHead(500);
      res.end(JSON.stringify({ error: { message: err.message } }));
    }
  });
  server.on('close', () => { void service.closeAsync(); });
  server.ready = new Promise((resolve, reject) => {
    server.once('listening', () => resolve(server));
    server.once('error', reject);
  });
  void server.ready.catch(() => {});
  server.closeAsync = async () => {
    await service.closeAsync();
    server.closeAllConnections?.();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  };
  server.listen(options.port || 0, '127.0.0.1');
  return server;
}

module.exports = { startChatTestServer };
