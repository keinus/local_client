const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

async function main() {
  const { createCodexRemoteGateway } = require('../src/agentic/codexRemoteGateway');
  const calls = [];
  const upstream = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part.toString();
    calls.push({ url: req.url, auth: req.headers.authorization, body });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end('data: MODEL_RESPONSE\n\n');
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  let tunnelClosed = 0;
  let mcpClosed = 0;
  let toolCalls = 0;
  const controller = new AbortController();
  const gateway = await createCodexRemoteGateway({
    runtime: { model: 'oss-test', baseUrl: `http://127.0.0.1:${upstream.address().port}/v1`, token: 'original-provider-secret' },
    workspaceContext: { backend: { forwardCodexPort: async port => ({ port, close: async () => { tunnelClosed++; } }) } },
    agenticConfig: { mcp: { enabled: true, servers: [{ id: 'docs', enabled: true, command: 'local-command' }] } },
    createMcpClient: () => ({
      discoverServer: async () => ({ available: true, capabilities: { tools: {} }, serverVersion: { name: 'fixture', version: '1' },
        tools: [{ name: 'ping', inputSchema: { type: 'object', properties: {} } }], resources: [], resourceTemplates: [], prompts: [] }),
      callTool: async (serverId, tool, args) => {
        assert.equal(serverId, 'docs'); assert.equal(tool, 'ping'); toolCalls++;
        if (args.fail) return { ok: false, isError: true, content: [{ type: 'text', text: 'Document not found: choose another source' }], structuredContent: { code: 'missing_document' } };
        if (args.disconnected) return { ok: false, error: 'mcp_connection_lost' };
        return { ok: true, content: [{ type: 'text', text: 'MCP_GATEWAY_OK' }] };
      },
      close: async () => { mcpClosed++; }
    })
  }, controller.signal);
  const url = `${gateway.runtime.baseUrl}/responses`;
  const headers = { Authorization: `Bearer ${gateway.runtime.token}`, 'Content-Type': 'application/json' };
  const client = new Client({ name: 'gateway-test', version: '1' });
  try {
    assert.notEqual(gateway.runtime.token, 'original-provider-secret');
    assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', headers: { ...headers, Origin: 'https://other.test' }, body: '{}' })).status, 403);
    const result = await fetch(url, { method: 'POST', headers, body: '{"input":"EXACT_PAYLOAD"}' });
    assert.equal(await result.text(), 'data: MODEL_RESPONSE\n\n');
    assert.deepEqual(calls, [{ url: '/v1/responses', auth: 'Bearer original-provider-secret', body: '{"input":"EXACT_PAYLOAD"}' }]);
    assert.equal((await fetch(gateway.runtime.baseUrl + '/other', { headers })).status, 404);
    const mcp = gateway.threadConfig.mcp_servers.docs;
    assert(!mcp.command && mcp.url && mcp.bearer_token_env_var === 'PRIVATEARCHIVE_CODEX_API_KEY');
    await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { requestInit: { headers } }));
    assert.equal((await client.listTools()).tools[0].name, 'ping');
    assert.equal((await client.callTool({ name: 'ping', arguments: {} })).content[0].text, 'MCP_GATEWAY_OK');
    assert.equal(toolCalls, 1);
    const toolError = await client.callTool({ name: 'ping', arguments: { fail: true } });
    assert.equal(toolError.isError, true);
    assert.equal(toolError.content[0].text, 'Document not found: choose another source');
    assert.deepEqual(toolError.structuredContent, { code: 'missing_document' });
    await assert.rejects(client.callTool({ name: 'ping', arguments: { disconnected: true } }), /mcp_connection_lost/);
    await client.close();
    controller.abort();
    await gateway.close();
    assert.equal(tunnelClosed, 1);
    assert.equal(mcpClosed, 1);
    console.log('PASS: scoped SSH gateway preserves Responses streaming/auth and local MCP calls, blocks unauthenticated/foreign-origin requests and closes once');
  } finally {
    await client.close();
    await gateway.close();
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
