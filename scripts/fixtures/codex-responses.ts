const http = require('node:http');
const { once } = require('node:events');

function replyCodexText(res, text = 'Codex fixture answer') {
  const item = { id: 'message', type: 'message', role: 'assistant', status: 'completed', phase: 'final_answer',
    content: [{ type: 'output_text', text, annotations: [] }] };
  const response = { id: 'response', object: 'response', created_at: Math.floor(Date.now() / 1000), model: 'oss-test',
    status: 'completed', output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } };
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const event of [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: 'message', delta: text },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response }
  ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
}

async function startCodexResponseServer(handler = null) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (!req.url.endsWith('/responses')) { res.writeHead(404).end(); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const row = { body, res, closed: false };
      res.on('close', () => { row.closed = true; });
      requests.push(row);
      if (handler) await handler(row); else replyCodexText(res);
    } catch (error) { res.destroy(error); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { requests, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, server,
    close: async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); } };
}

module.exports = { startCodexResponseServer, replyCodexText };
