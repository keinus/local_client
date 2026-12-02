const http = require('node:http');
const { once } = require('node:events');

function replyCodexText(res, text = 'Codex fixture answer', incompleteReason = '', inputTokens = 20) {
  replyCodexItem(res, { id: 'message', type: 'message', role: 'assistant', status: 'completed', phase: 'final_answer',
    content: [{ type: 'output_text', text, annotations: [] }] }, incompleteReason, inputTokens);
}

function replyCodexCall(res, name, args, callId) {
  replyCodexItem(res, { id: callId, type: 'function_call', name, arguments: JSON.stringify(args), call_id: callId, status: 'completed' });
}

function replyIfWorkspaceMemorySummary(body, res) {
  const schema = body.text?.format?.schema?.properties;
  if (!String(body.instructions || '').includes('workspace_memory_summary') && !(schema?.changed && schema.decisions && schema.nextSteps)) return false;
  replyCodexText(res, JSON.stringify({ changed: false, decisions: [], nextSteps: [] }));
  return true;
}

function replyCodexItem(res, item, incompleteReason = '', inputTokens = 20) {
  const response = { id: 'response', object: 'response', created_at: Math.floor(Date.now() / 1000), model: 'oss-test',
    status: incompleteReason ? 'incomplete' : 'completed', output: [item], usage: { input_tokens: inputTokens, output_tokens: 5, total_tokens: inputTokens + 5 },
    ...(incompleteReason ? { incomplete_details: { reason: incompleteReason } } : {}) };
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const event of [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    ...(item.type === 'message' ? [{ type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: item.id, delta: item.content[0].text }] : []),
    { type: 'response.output_item.done', output_index: 0, item },
    { type: incompleteReason ? 'response.incomplete' : 'response.completed', response }
  ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
}

async function startCodexResponseServer(handler = null, models = []) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    try {
      if (models.length && req.method === 'GET' && req.url.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: models }));
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (!req.url.endsWith('/responses')) { res.writeHead(404).end(); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const row = { body, res, url: req.url, authorization: req.headers.authorization, closed: false };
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

module.exports = { startCodexResponseServer, replyCodexText, replyCodexCall, replyIfWorkspaceMemorySummary };
