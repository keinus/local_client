const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const schemas = require('@modelcontextprotocol/sdk/types.js');
const { codexProviderBaseUrl } = require('./codexConfig');

// The remote engine reaches the app's configured services over its existing SSH
// connection. Only this turn's provider path and enabled MCP servers are exposed.
async function createCodexRemoteGateway(options, signal: AbortSignal) {
  const target = new URL(`${codexProviderBaseUrl(options.runtime)}/responses`);
  const originalToken = String(options.runtime.token || options.runtime.apiKey || '');
  if (/[\r\n\0]/.test(originalToken)) throw new Error('codex_provider_token_invalid');
  const token = crypto.randomBytes(32).toString('hex');
  const servers = new Map<string, any>((options.agenticConfig?.mcp?.enabled ? options.agenticConfig.mcp.servers || [] : [])
    .filter(server => server.enabled && server.command).map(server => [server.id, server]));
  const active = new Set<any>();
  let mcp;
  let tunnel;
  let closePromise;
  let closed = false;

  async function serveMcp(req, res, serverId) {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    if (!mcp) mcp = (options.createMcpClient || require('./mcpManager').createMcpManager)({
      dataRoot: options.dataRoot, agenticConfig: options.agenticConfig, signal, purpose: 'codex-ssh' });
    const discovery = await mcp.discoverServer(serverId, { signal });
    if (!discovery.available) throw new Error(`codex_remote_mcp_unavailable:${serverId}`);
    const server = new Server({ name: `privatearchive-${serverId}`, version: '1' }, {
      capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: discovery.instructions || undefined
    });
    const callOptions = extra => ({ signal: signal ? AbortSignal.any([signal, extra.signal]) : extra.signal });
    const check = value => { if (value?.ok === false) throw new Error(value.error || 'mcp_call_failed'); return value; };
    server.setRequestHandler(schemas.ListToolsRequestSchema, async () => ({ tools: discovery.tools || [] }));
    server.setRequestHandler(schemas.CallToolRequestSchema, async (request, extra) => {
      if (!(discovery.tools || []).some(tool => tool.name === request.params.name)) throw new Error('mcp_tool_not_allowed');
      const result = await mcp.callTool(serverId, request.params.name, request.params.arguments || {}, callOptions(extra));
      if (!(result?.isError === true && Array.isArray(result.content))) check(result);
      return { content: result.content || [], ...(result.structuredContent ? { structuredContent: result.structuredContent } : {}), isError: result.isError === true };
    });
    server.setRequestHandler(schemas.ListResourcesRequestSchema, async () => ({ resources: discovery.resources || [] }));
    server.setRequestHandler(schemas.ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: discovery.resourceTemplates || [] }));
    server.setRequestHandler(schemas.ReadResourceRequestSchema, async (request, extra) => {
      const result = check(await mcp.readResource(serverId, request.params.uri, callOptions(extra)));
      return { contents: result.contents || [] };
    });
    server.setRequestHandler(schemas.ListPromptsRequestSchema, async () => ({ prompts: discovery.prompts || [] }));
    server.setRequestHandler(schemas.GetPromptRequestSchema, async (request, extra) => {
      const result = check(await mcp.getPrompt(serverId, request.params.name, request.params.arguments || {}, callOptions(extra)));
      return { description: result.description, messages: result.messages || [] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    active.add(server);
    res.once('close', () => { active.delete(server); void server.close().catch(() => {}); });
    try { await server.connect(transport); await transport.handleRequest(req, res); }
    catch (error) { active.delete(server); await server.close(); throw error; }
  }

  const server = http.createServer(async (req, res) => {
    if (closed || signal?.aborted) { res.writeHead(503).end(); return; }
    if (req.headers.origin) { res.writeHead(403).end(); return; }
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    try {
      if (req.url === '/v1/responses' && req.method === 'POST') {
        const upstream = (target.protocol === 'https:' ? https : http).request(target, { method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream',
            ...(originalToken ? { Authorization: `Bearer ${originalToken}` } : {}) }, signal }, response => {
          res.writeHead(response.statusCode || 502, { 'Content-Type': response.headers['content-type'] || 'application/json' });
          response.on('error', () => res.destroy());
          response.pipe(res);
        });
        active.add(upstream);
        upstream.once('close', () => active.delete(upstream));
        upstream.on('error', () => { if (!res.headersSent) res.writeHead(502).end('codex_provider_forward_failed'); else res.destroy(); });
        req.on('error', () => upstream.destroy());
        res.once('close', () => upstream.destroy());
        req.pipe(upstream);
      } else {
        const match = /^\/mcp\/([^/?]+)$/.exec(req.url || '');
        const id = match ? decodeURIComponent(match[1]) : '';
        if (!servers.has(id)) { res.writeHead(404).end(); return; }
        await serveMcp(req, res, id);
      }
    } catch {
      if (!res.headersSent) res.writeHead(502).end('codex_gateway_request_failed'); else res.destroy();
    }
  });
  const close = () => {
    if (closePromise) return closePromise;
    closed = true;
    signal?.removeEventListener('abort', onAbort);
    closePromise = (async () => {
      await Promise.allSettled([...active].map(item => item.destroy ? item.destroy() : item.close()));
      active.clear();
      server.closeAllConnections();
      await Promise.allSettled([tunnel?.close(), mcp?.close(), new Promise(resolve => server.close(resolve))]);
    })();
    return closePromise;
  };
  const onAbort = () => { void close(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw new Error('ssh_operation_aborted');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    tunnel = await options.workspaceContext.backend.forwardCodexPort(server.address().port, signal);
    if (closed || signal?.aborted) { await tunnel.close(); throw new Error('ssh_operation_aborted'); }
    const baseUrl = `http://127.0.0.1:${tunnel.port}`;
    return { close,
      runtime: { ...options.runtime, baseUrl: `${baseUrl}/v1`, apiPaths: undefined, token, apiKey: undefined },
      threadConfig: { mcp_servers: Object.fromEntries([...servers].map(([id, config]) => [id, {
        url: `${baseUrl}/mcp/${encodeURIComponent(id)}`, bearer_token_env_var: 'PRIVATEARCHIVE_CODEX_API_KEY',
        ...(config.allowTools?.length ? { enabled_tools: config.allowTools } : {}),
        ...(config.denyTools?.length ? { disabled_tools: config.denyTools } : {})
      }])) }
    };
  } catch (error) { await close(); throw error; }
}

module.exports = { createCodexRemoteGateway };
