/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultConfig, saveRuntimeConfig } = require('../src/config');
const { createMcpManager } = require('../src/agentic/mcpManager');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { initWiki } = require('../src/wikiStore');
const { completionProtocolReply } = require('./fixtures/agentic-completion');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function writeMockMcpServer(dir) {
  const filePath = path.join(dir, 'mock-mcp-server.js');
  const source = `
const fs = require('node:fs');
const { McpServer, ResourceTemplate } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/mcp.js'))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/stdio.js'))});
const { z } = require(${JSON.stringify(require.resolve('zod'))});

if (process.env.MCP_START_LOG) fs.appendFileSync(process.env.MCP_START_LOG, process.pid + '\\n');
const server = new McpServer({ name: 'agentic-mcp-smoke', version: '1.0.0' });
console.error('token=super-secret-mcp-token');

server.registerTool('echo_text', {
  title: 'Echo Text',
  description: 'Echoes text for Agentic MCP smoke tests.',
  inputSchema: { text: z.string() },
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ text }) => ({
  content: [{ type: 'text', text: 'echo:' + text }],
  structuredContent: { echoed: text }
}));

server.registerTool('write_note', {
  title: 'Write Note',
  description: 'Mutating test tool that requires approval in Agentic.',
  inputSchema: { note: z.string() },
  annotations: { readOnlyHint: false, destructiveHint: true }
}, async ({ note }) => ({
  content: [{ type: 'text', text: 'wrote:' + note }],
  structuredContent: { wrote: note }
}));

server.registerTool('large_text', {
  title: 'Large Text',
  description: 'Returns a large result for persistence checks.',
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async () => ({
  content: [{ type: 'text', text: 'L'.repeat(70000) }]
}));

server.registerTool('slow_tool', {
  title: 'Slow Tool',
  description: 'Sleeps long enough for timeout checks.',
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async () => {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  return { content: [{ type: 'text', text: 'slow done' }] };
});

server.registerTool('delayed_echo', {
  title: 'Delayed Echo',
  description: 'Waits before echoing so request-scoped cancellation can be verified.',
  inputSchema: { text: z.string(), delayMs: z.number().int().min(0).max(10000) },
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ text, delayMs }) => {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return { content: [{ type: 'text', text: 'delayed:' + text }] };
});

server.registerTool('collision.tool', {
  title: 'Collision A',
  description: 'Name collision smoke tool A.',
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async () => ({ content: [{ type: 'text', text: 'collision a' }] }));

server.registerTool('collision-tool', {
  title: 'Collision B',
  description: 'Name collision smoke tool B.',
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async () => ({ content: [{ type: 'text', text: 'collision b' }] }));

server.registerResource('guide', 'mock://guide', {
  title: 'Guide',
  mimeType: 'text/plain',
  description: 'Static MCP resource for smoke tests.'
}, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: 'text/plain', text: 'mock guide resource body' }]
}));

server.registerResource('large-resource', 'mock://large', {
  title: 'Large Resource',
  mimeType: 'text/plain',
  description: 'Large MCP resource for persistence checks.'
}, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: 'text/plain', text: 'R'.repeat(70000) }]
}));

server.registerResource('doc-template', new ResourceTemplate('mock://docs/{id}', {
  list: async () => ({
    resources: [{ uri: 'mock://docs/alpha', name: 'Alpha Doc', mimeType: 'text/plain' }]
  })
}), {
  title: 'Doc Template',
  mimeType: 'text/plain'
}, async (uri, variables) => ({
  contents: [{ uri: uri.href, mimeType: 'text/plain', text: 'doc:' + (variables.id || 'unknown') }]
}));

server.registerPrompt('summarize', {
  title: 'Summarize',
  description: 'Prompt smoke test.',
  argsSchema: { topic: z.string().optional() }
}, async ({ topic }) => ({
  messages: [{ role: 'user', content: { type: 'text', text: 'Summarize ' + (topic || 'mcp') } }]
}));

const connect = () => server.connect(new StdioServerTransport()).catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
const connectDelayMs = Number(process.env.MCP_CONNECT_DELAY_MS || 0);
if (connectDelayMs > 0) setTimeout(connect, connectDelayMs);
else connect();
`;
  fs.writeFileSync(filePath, source, 'utf8');
  return filePath;
}

function writeHangingMcpServer(dir) {
  const filePath = path.join(dir, 'hanging-mcp-server.js');
  const source = `
const fs = require('node:fs');
if (process.env.MCP_START_LOG) fs.appendFileSync(process.env.MCP_START_LOG, process.pid + '\\n');
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
setInterval(() => {}, 1000);
`;
  fs.writeFileSync(filePath, source, 'utf8');
  return filePath;
}

function startedPids(filePath) {
  if (!fs.existsSync(filePath)) return [];
  return fs.readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((pid) => Number.isSafeInteger(pid) && pid > 0);
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForPids(filePath, count, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pids = startedPids(filePath);
    if (pids.length >= count) return pids;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${count} MCP processes`);
}

async function waitForProcessesToExit(pids, timeoutMs = 5000) {
  const unique = [...new Set(pids)];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (unique.every((pid) => !pidAlive(pid))) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`MCP processes still running: ${unique.filter(pidAlive).join(',')}`);
}

async function withTimeout(promise, timeoutMs, error) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(error)), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function nodeCommand() {
  return process.env.npm_node_execpath || (process.platform === 'win32' ? 'node.exe' : 'node');
}

async function smokeConnectionLifecycle(config, dataRoot, serverPath, hangingServerPath) {
  const overrideLog = path.join(dataRoot, 'mcp-timeout-override-starts.log');
  const overrideServer = {
    id: 'timeout_override',
    title: 'Timeout Override',
    enabled: true,
    type: 'stdio',
    command: nodeCommand(),
    args: [serverPath],
    env: { MCP_START_LOG: overrideLog, MCP_CONNECT_DELAY_MS: '1500' },
    discoveryTimeoutMs: 5000
  };
  const overrideManager = createMcpManager({
    agenticConfig: {
      ...config.agentic,
      mcp: {
        enabled: true,
        discoveryTimeoutMs: 1000,
        callTimeoutMs: 5000,
        servers: [overrideServer]
      }
    }
  });
  try {
    const discovery = await overrideManager.discoverServer('timeout_override', { force: true });
    assert(discovery.available === true, `server discovery timeout override should win over global timeout: ${discovery.error || ''}`);
  } finally {
    await overrideManager.close();
    await waitForProcessesToExit(startedPids(overrideLog));
  }

  const dedupeLog = path.join(dataRoot, 'mcp-dedupe-starts.log');
  const dedupeServer = {
    id: 'dedupe',
    title: 'Dedupe',
    enabled: true,
    type: 'stdio',
    command: nodeCommand(),
    args: [serverPath],
    env: { MCP_START_LOG: dedupeLog }
  };
  const dedupeManager = createMcpManager({
    agenticConfig: {
      ...config.agentic,
      mcp: {
        enabled: true,
        discoveryTimeoutMs: 5000,
        callTimeoutMs: 5000,
        servers: [dedupeServer]
      }
    }
  });
  try {
    const server = dedupeManager.getServer('dedupe');
    const rows = await Promise.all([
      dedupeManager.connectServer(server),
      dedupeManager.connectServer(server),
      dedupeManager.connectServer(server)
    ]);
    const pids = await waitForPids(dedupeLog, 1);
    assert(new Set(pids).size === 1, `concurrent MCP connects should start one process, got ${pids.length}`);
    assert(rows.every((row) => row === rows[0]), 'concurrent MCP connects should share one connection result');
    const echo = await dedupeManager.callTool('dedupe', 'echo_text', { text: 'dedupe control' });
    assert(echo.ok === true && echo.content[0]?.text === 'echo:dedupe control', 'deduped MCP connection should remain usable');
  } finally {
    await dedupeManager.close();
    await waitForProcessesToExit(startedPids(dedupeLog));
  }

  const failureLog = path.join(dataRoot, 'mcp-failure-starts.log');
  const retryLog = path.join(dataRoot, 'mcp-failure-retry-starts.log');
  const failureServer = {
    id: 'failure_cleanup',
    title: 'Failure Cleanup',
    enabled: true,
    type: 'stdio',
    command: nodeCommand(),
    args: [hangingServerPath],
    env: { MCP_START_LOG: failureLog }
  };
  const failureManager = createMcpManager({
    agenticConfig: {
      ...config.agentic,
      mcp: {
        enabled: true,
        discoveryTimeoutMs: 1000,
        callTimeoutMs: 5000,
        servers: [failureServer]
      }
    }
  });
  try {
    let failure = '';
    try {
      await failureManager.connectServer(failureManager.getServer('failure_cleanup'));
    } catch (err) {
      failure = String(err?.message || err || '');
    }
    assert(failure.startsWith('mcp_connect_failed:failure_cleanup:'), 'failed MCP initialization should reject');
    const failedPids = await waitForPids(failureLog, 1);
    await waitForProcessesToExit(failedPids);

    const retryServer = {
      ...failureManager.getServer('failure_cleanup'),
      args: [serverPath],
      env: { MCP_START_LOG: retryLog }
    };
    await failureManager.connectServer(retryServer);
    const retry = await failureManager.callTool('failure_cleanup', 'echo_text', { text: 'retry control' });
    assert(retry.ok === true && retry.content[0]?.text === 'echo:retry control', 'failed MCP connection should clean up and allow retry');
  } finally {
    await failureManager.close();
    await waitForProcessesToExit([...startedPids(failureLog), ...startedPids(retryLog)]);
  }

  const closeLog = path.join(dataRoot, 'mcp-close-starts.log');
  const closeServers = ['close_a', 'close_b'].map((id) => ({
    id,
    title: id,
    enabled: true,
    type: 'stdio',
    command: nodeCommand(),
    args: [hangingServerPath],
    env: { MCP_START_LOG: closeLog }
  }));
  const closeManager = createMcpManager({
    agenticConfig: {
      ...config.agentic,
      mcp: {
        enabled: true,
        discoveryTimeoutMs: 60000,
        callTimeoutMs: 5000,
        servers: closeServers
      }
    }
  });
  const pending = closeServers.map((server) => closeManager.connectServer(server).then(
    () => ({ ok: true, error: '' }),
    (err) => ({ ok: false, error: String(err?.message || err || '') })
  ));
  try {
    const pids = await waitForPids(closeLog, 2);
    assert(new Set(pids).size === 2, 'close regression should start two independent transports');
    await withTimeout(closeManager.close(), 5000, 'MCP close did not settle in-flight connections');
    const outcomes = await withTimeout(Promise.all(pending), 1000, 'in-flight MCP connects did not settle after close');
    assert(outcomes.every((row) => row.ok === false && row.error === 'mcp_manager_closed'), 'close should reject every in-flight MCP connect');
    await waitForProcessesToExit(pids);
  } finally {
    await closeManager.close();
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-mcp-smoke-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const serverPath = writeMockMcpServer(dataRoot);
  const hangingServerPath = writeHangingMcpServer(dataRoot);
  const mcpConfig = {
    enabled: true,
    discoveryTimeoutMs: 5000,
    callTimeoutMs: 30000,
    cacheTtlMs: 1000,
    servers: [{
      id: 'mock_docs',
      title: 'Mock Docs',
      enabled: true,
      type: 'stdio',
      command: nodeCommand(),
      args: [serverPath],
      autoApproveReadOnly: true
    }]
  };
  const config = defaultConfig();
  saveRuntimeConfig(dataRoot, {
    ...config,
    agentic: {
      ...config.agentic,
      mcp: mcpConfig
    }
  });

  await smokeConnectionLifecycle(config, dataRoot, serverPath, hangingServerPath);

  const manager = createMcpManager({ agenticConfig: { ...config.agentic, mcp: mcpConfig } });
  try {
    const managedScopes = [];
    const managedCalls = [];
    const createMcpClient = (options: any = {}) => {
      const scope = { purpose: String(options.purpose || ''), closed: false };
      managedScopes.push(scope);
      const underlyingServerId = (serverId) => manager.getServer(serverId) ? serverId : 'mock_docs';
      return {
        discoverServer: async (serverId, callOptions: any = {}) => {
          const discovered = await manager.discoverServer(underlyingServerId(serverId), callOptions);
          return {
            ...discovered,
            server: {
              ...discovered.server,
              id: serverId,
              title: serverId === 'private_airgap_docs' ? 'Private Airgap Docs MCP' : discovered.server?.title
            }
          };
        },
        discoverAll: (callOptions: any = {}) => manager.discoverAll(callOptions),
        status: (callOptions: any = {}) => manager.status(callOptions),
        callTool: (serverId, toolName, args: any = {}, callOptions: any = {}) => {
          managedCalls.push({ purpose: scope.purpose, serverId, toolName });
          return manager.callTool(underlyingServerId(serverId), toolName, args, callOptions);
        },
        readResource: (serverId, uri, callOptions: any = {}) => manager.readResource(underlyingServerId(serverId), uri, callOptions),
        getPrompt: (serverId, name, args: any = {}, callOptions: any = {}) => manager.getPrompt(underlyingServerId(serverId), name, args, callOptions),
        async close() {
          scope.closed = true;
        }
      };
    };
    const discoveries = await manager.discoverAll({ force: true, probeAll: true });
    const discovery = discoveries[0];
    assert(discovery?.available === true, `mock MCP server should be available: ${discovery?.error || ''}`);
    assert(discovery.tools.some((tool) => tool.name === 'echo_text'), 'tools/list should expose echo_text');
    assert(discovery.resources.some((resource) => resource.uri === 'mock://guide'), 'resources/list should expose guide');
    assert(discovery.resourceTemplates.length >= 1, 'resources/templates/list should expose template');
    assert(discovery.prompts.some((prompt) => prompt.name === 'summarize'), 'prompts/list should expose summarize');

    const requestController = new AbortController();
    const requestStartedAt = Date.now();
    const delayedCall = manager.callTool(
      'mock_docs',
      'delayed_echo',
      { text: 'late', delayMs: 2000 },
      { signal: requestController.signal }
    );
    setTimeout(() => requestController.abort('smoke_request_cancel'), 50);
    const canceledCall = await withTimeout(delayedCall, 1000, 'request-scoped MCP cancellation was ignored');
    assert(canceledCall.ok === false && /abort|cancel/i.test(String(canceledCall.error || '')), 'request-scoped MCP call should abort');
    assert(Date.now() - requestStartedAt < 1000, 'request-scoped MCP cancellation should settle before the server result');
    const afterRequestCancel = await manager.callTool('mock_docs', 'echo_text', { text: 'still-ready' });
    assert(afterRequestCancel.ok === true && afterRequestCancel.content[0]?.text === 'echo:still-ready', 'one aborted MCP call must not close the shared transport');

    const registry = createAgenticToolRegistry({
      dataRoot,
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot,
        policy: workspace.policy
      },
      sessionId: 'mcp-smoke-session',
      threadId: 'mcp-smoke-thread',
      agenticConfig: {
        ...config.agentic,
        approvals: {
          ...config.agentic.approvals,
          alwaysAllow: false
        },
        mcp: mcpConfig
      },
      toolsets: ['mcp'],
      mcpManager: manager,
      mcpDiscoveries: discoveries
    });
    const names = registry.names({ toolsets: ['mcp'] });
    assert(names.includes('mcp_list_resources'), 'mcp bridge tools should be registered');
    const echoTool = names.find((name) => name.startsWith('mcp__mock_docs__echo_text'));
    const writeTool = names.find((name) => name.startsWith('mcp__mock_docs__write_note'));
    const largeTool = names.find((name) => name.startsWith('mcp__mock_docs__large_text'));
    const collisionTools = names.filter((name) => name.startsWith('mcp__mock_docs__collision_tool'));
    assert(echoTool, 'discovered read-only MCP tool should be registered with provider-safe name');
    assert(writeTool, 'discovered mutating MCP tool should be registered with provider-safe name');
    assert(largeTool, 'large MCP tool should be registered');
    assert(collisionTools.length === 2 && new Set(collisionTools).size === 2, 'provider-safe MCP tool names should avoid sanitized collisions');
    assert(registry.resolveToolsetNames(['mcp:mock_docs']).includes('mcp:mock_docs'), 'dynamic mcp:<serverId> toolset should resolve');
    const availableToolsets = registry.getAvailableToolsets();
    assert(availableToolsets.some((row) => row.name === 'mcp:mock_docs' && row.available !== false), 'available toolsets should include MCP server toolset');
    const loadedForExecution = await registry.execute('tool_search', { select: [echoTool, writeTool, largeTool] });
    assert(loadedForExecution.loaded?.length === 3, 'tool_search should reveal MCP tools before direct execution');

    const listed = await registry.execute('mcp_list_resources', { serverId: 'mock_docs' });
    assert(listed.ok === true && listed.servers[0].resources.length >= 1, 'mcp_list_resources should return resources');
    const resource = await registry.execute('mcp_read_resource', { serverId: 'mock_docs', uri: 'mock://guide' });
    assert(resource.ok === true && resource.contents[0].text.includes('mock guide'), 'mcp_read_resource should read static resource');
    const prompts = await registry.execute('mcp_list_prompts', { serverId: 'mock_docs' });
    assert(prompts.ok === true && prompts.servers[0].prompts.length >= 1, 'mcp_list_prompts should list prompts');
    const prompt = await registry.execute('mcp_get_prompt', {
      serverId: 'mock_docs',
      name: 'summarize',
      arguments: { topic: 'agentic mcp' }
    });
    assert(prompt.ok === true && JSON.stringify(prompt.messages).includes('agentic mcp'), 'mcp_get_prompt should return prompt messages');

    const echo = await registry.execute(echoTool, { text: 'hello' }, {
      runId: 'run_mcp_smoke',
      sessionId: 'mcp-smoke-session',
      toolCallId: 'call_echo'
    });
    assert(echo.ok === true && echo.content[0].text === 'echo:hello', 'read-only MCP tool should auto execute when server allows it');

    const persistedBatch = await executeToolCalls(registry, [
      { id: 'call_large', name: largeTool, arguments: {} }
    ], {
      dataRoot,
      timeoutMs: 10000,
      toolOutput: { persistOverBytes: 1000, maxBytes: 8000 },
      runId: 'run_mcp_smoke',
      sessionId: 'mcp-smoke-session',
      workspaceId: workspace.id
    });
    const persistedOutput = persistedBatch.results[0]?.output || {};
    assert(persistedOutput.storedToolResult === true && persistedOutput.resultId, 'large MCP tool output should use storedToolResult');
    const persistedRead = await registry.execute('read_tool_result', {
      resultId: persistedOutput.resultId,
      offset: 1,
      limit: 5
    });
    assert(persistedRead.ok === true && persistedRead.content.includes('large_text'), 'read_tool_result should page persisted MCP output');

    const persistedResourceBatch = await executeToolCalls(registry, [
      { id: 'call_large_resource', name: 'mcp_read_resource', arguments: { serverId: 'mock_docs', uri: 'mock://large', limit: 60000 } }
    ], {
      dataRoot,
      timeoutMs: 10000,
      toolOutput: { persistOverBytes: 1000, maxBytes: 8000 },
      runId: 'run_mcp_smoke',
      sessionId: 'mcp-smoke-session',
      workspaceId: workspace.id
    });
    const persistedResourceOutput = persistedResourceBatch.results[0]?.output || {};
    assert(persistedResourceOutput.storedToolResult === true && persistedResourceOutput.resultId, 'large MCP resource output should use storedToolResult');

    const approval = await registry.execute(writeTool, { note: 'needs approval' }, {
      runId: 'run_mcp_smoke',
      sessionId: 'mcp-smoke-session',
      toolCallId: 'call_write'
    });
    assert(approval.approval_required === true && approval.operation === 'mcp_tool', 'mutating MCP tool should request approval');
    const pending = listPendingApprovals(dataRoot, workspace.id).find((row) => row.id === approval.approvalId);
    assert(pending?.request?.replay?.operation === 'mcp_tool', 'MCP approval should persist replay metadata');
    const decided = await decideApproval(dataRoot, approval.approvalId, {
      approved: true,
      decidedBy: 'smoke',
      createMcpClient
    });
    assert(decided.replayResult?.ok === true, 'approved MCP replay should execute the original MCP tool');
    assert(decided.replayResult?.toolName === 'write_note', 'MCP replay should preserve original tool name');
    assert(managedCalls.filter((row) => row.purpose === 'approval_replay').length === 1, 'approved MCP replay should dispatch once through a managed scope');
    assert(managedScopes.some((scope) => scope.purpose === 'approval_replay' && scope.closed), 'approved MCP replay should close only its managed scope');

    const timeoutManager = createMcpManager({
      agenticConfig: {
        ...config.agentic,
        mcp: {
          ...mcpConfig,
          callTimeoutMs: 1000
        }
      }
    });
    try {
      const timedOut = await timeoutManager.callTool('mock_docs', 'slow_tool', {});
      assert(timedOut.ok === false && timedOut.error === 'mcp_tool_timeout', 'MCP call timeout should normalize to mcp_tool_timeout');
    } finally {
      await timeoutManager.close();
    }

    const redactionManager = createMcpManager({
      agenticConfig: {
        ...config.agentic,
        mcp: {
          enabled: true,
          servers: [{
            id: 'redact',
            enabled: false,
            type: 'stdio',
            command: 'node',
            args: ['--token=super-secret-mcp-token'],
            env: { API_TOKEN: 'super-secret-mcp-token' }
          }]
        }
      }
    });
    try {
      const status = await redactionManager.status();
      const rendered = JSON.stringify(status);
      assert(!rendered.includes('super-secret-mcp-token'), 'MCP status should redact env and args secret values');
      assert(rendered.includes('[redacted]'), 'MCP status should include redaction marker for secret values');
    } finally {
      await redactionManager.close();
    }

    const stderrText = discovery.stderr || '';
    assert(!stderrText.includes('super-secret-mcp-token'), 'MCP stderr diagnostics should redact secret-looking values');
    assert(stderrText.includes('[redacted]'), 'MCP stderr diagnostics should include redaction marker');

    const disabledManager = createMcpManager({
      agenticConfig: {
        ...config.agentic,
        mcp: {
          enabled: true,
          servers: [{ id: 'disabled_docs', enabled: false, type: 'stdio', command: nodeCommand() }]
        }
      }
    });
    try {
      const disabled = await disabledManager.discoverAll({ force: true, probeAll: true });
      assert(disabled[0]?.available === false && disabled[0]?.error === 'mcp_server_disabled:disabled_docs', 'disabled MCP server should report mcp_server_disabled');
      const unavailableRegistry = createAgenticToolRegistry({
        dataRoot,
        agenticConfig: { ...config.agentic, mcp: { enabled: true, servers: [{ id: 'disabled_docs', enabled: false, type: 'stdio', command: nodeCommand() }] } },
        toolsets: ['mcp'],
        mcpManager: disabledManager,
        mcpDiscoveries: disabled
      });
      const unavailableToolset = unavailableRegistry.getAvailableToolsets().find((row) => row.name === 'mcp:disabled_docs');
      assert(unavailableToolset?.available === false && unavailableToolset.requirements?.[0] === 'mcp_server_disabled:disabled_docs', 'MCP unavailable toolset should include unavailable reason');
    } finally {
      await disabledManager.close();
    }

    const runtime = new PrivateAgentRuntime({
      dataRoot,
      agenticConfig: { ...config.agentic, mcp: mcpConfig },
      createMcpClient
    });
    try {
      await runtime.buildRegistryAsync({
        dataRoot,
        workspaceContext: {
          workspaceId: workspace.id,
          workspaceRoot,
          policy: workspace.policy
        },
        sessionId: 'mcp-runtime-smoke-session',
        threadId: 'mcp-runtime-smoke-thread',
        agenticConfig: { ...config.agentic, mcp: mcpConfig },
        toolsets: ['private_agent']
      });
      assert(runtime.toolSpecs.some((row) => row.function?.name === 'mcp_list_resources'), 'PrivateAgentRuntime should expose MCP bridge schemas');
      assert(runtime.toolSpecs.some((row) => row.function?.name === 'tool_search'), 'PrivateAgentRuntime should expose MCP tool_search');
      assert(!runtime.toolSpecs.some((row) => String(row.function?.name || '').startsWith('mcp__mock_docs__echo_text')), 'PrivateAgentRuntime should defer discovered MCP tool schemas');
      const runtimeSearch = await runtime.registry.execute('tool_search', { select: ['mock_docs:echo_text'] });
      assert(runtimeSearch.loaded?.length === 1, 'PrivateAgentRuntime tool_search should load an exact MCP tool');
      runtime.refreshToolSpecs();
      assert(runtime.toolSpecs.some((row) => row.function?.name === runtimeSearch.loaded[0]), 'PrivateAgentRuntime should expose searched MCP schemas on refresh');
      runtime.todoStore.set([{ id: 'mcp_scope_a', content: 'Use the searched MCP tool', status: 'in_progress' }]);
      runtime.refreshToolSpecs();
      assert(runtime.toolSpecs.some((row) => row.function?.name === runtimeSearch.loaded[0]), 'first explicit todo should adopt searched MCP schemas');
      runtime.todoStore.set([
        { id: 'mcp_scope_a', content: 'Use the searched MCP tool', status: 'completed' },
        { id: 'mcp_scope_b', content: 'Start a different MCP task', status: 'pending' }
      ]);
      runtime.refreshToolSpecs();
      assert(runtime.toolSpecs.some((row) => row.function?.name === runtimeSearch.loaded[0]), 'completing a todo should preserve searched MCP schemas during the turn fallback');
      runtime.todoStore.set([{ id: 'mcp_scope_b', content: 'Start a different MCP task', status: 'in_progress' }]);
      runtime.refreshToolSpecs();
      assert(!runtime.toolSpecs.some((row) => row.function?.name === runtimeSearch.loaded[0]), 'changing active todos should clear searched MCP schemas');
      const eventInput = runtime.toolEventInput({ name: echoTool, arguments: { text: 'hello' } });
      assert(eventInput._mcp?.serverId === 'mock_docs' && eventInput._mcp?.toolName === 'echo_text', 'MCP tool events should include original MCP metadata');
    } finally {
      await runtime.closeMcpManager();
    }

    const searchLoopRuntime = new PrivateAgentRuntime({
      dataRoot,
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot,
        policy: workspace.policy
      },
      sessionId: 'mcp-search-loop-session',
      threadId: 'mcp-search-loop-thread',
      agenticConfig: { ...config.agentic, mcp: mcpConfig },
      createMcpClient,
      runtime: { baseUrl: 'http://mcp-search-loop.invalid', model: 'mcp-search-loop-model' },
      fetchImpl: async (_url, init) => {
        const content = completionProtocolReply(JSON.parse(init.body));
        assert(content, 'MCP loop fixture should only receive completion protocol requests');
        return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
          { headers: { 'content-type': 'application/json' } });
      },
      messages: [{ role: 'user', content: 'Ask the connected text echo service to echo loop.' }],
      toolsets: ['private_agent'],
      maxSteps: 4
    });
    let searchLoopRequest = 0;
    searchLoopRuntime.requestToolChatWithFallback = async (request) => {
      searchLoopRequest += 1;
      const visibleNames = (Array.isArray(request.tools) ? request.tools : []).map((row) => row.function?.name);
      if (searchLoopRequest === 1) {
        assert(visibleNames.includes('tool_search'), 'first model step should expose tool_search');
        assert(!visibleNames.includes(echoTool), 'first model step should not expose deferred MCP schemas');
        const prompt = searchLoopRuntime.requestMessagesForHistory(request.messages, request)
          .filter(row => row.role === 'system').map(row => row.content).join('\n');
        assert(prompt.includes('## Connected MCP Capabilities') && prompt.includes('Echoes text'), 'ordinary requests must receive connected capability hints');
        return {
          content: '',
          reasoning: '',
          finishReason: 'tool_calls',
          replayMode: 'native',
          strategy: 'native',
          toolCalls: [{
            id: 'call_search_echo',
            name: 'tool_search',
            arguments: { select: ['mock_docs:echo_text'] },
            raw: {
              id: 'call_search_echo',
              type: 'function',
              function: { name: 'tool_search', arguments: JSON.stringify({ select: ['mock_docs:echo_text'] }) }
            }
          }]
        };
      }
      if (searchLoopRequest === 2) {
        assert(visibleNames.includes(echoTool), 'next model step should expose the searched native MCP schema');
        return {
          content: '',
          reasoning: '',
          finishReason: 'tool_calls',
          replayMode: 'native',
          strategy: 'native',
          toolCalls: [{
            id: 'call_searched_echo',
            name: echoTool,
            arguments: { text: 'loop' },
            raw: {
              id: 'call_searched_echo',
              type: 'function',
              function: { name: echoTool, arguments: JSON.stringify({ text: 'loop' }) }
            }
          }]
        };
      }
      return {
        content: 'MCP search loop complete.',
        reasoning: '',
        finishReason: 'stop',
        replayMode: 'native',
        strategy: 'native',
        toolCalls: []
      };
    };
    try {
      const searchLoopOutput = await searchLoopRuntime.runConversation();
      assert(searchLoopOutput.finalText === 'MCP search loop complete.', 'searched MCP loop should complete after native tool execution');
      assert(searchLoopRequest === 3, 'searched MCP loop should use search, native tool, and final model steps');
    } finally {
      await searchLoopRuntime.closeMcpManager();
    }

    const misraConfig = {
      ...mcpConfig,
      servers: [
        {
          ...mcpConfig.servers[0],
          id: 'other_docs',
          title: 'Other Docs MCP'
        },
        {
          ...mcpConfig.servers[0],
          id: 'private_airgap_docs',
          title: 'Private Airgap Docs MCP'
        }
      ]
    };
    const misraRuntime = new PrivateAgentRuntime({
      dataRoot,
      agenticCommand: 'misra',
      agenticConfig: { ...config.agentic, mcp: misraConfig },
      createMcpClient
    });
    try {
      await misraRuntime.buildRegistryAsync({
        dataRoot,
        workspaceContext: {
          workspaceId: workspace.id,
          workspaceRoot,
          policy: workspace.policy
        },
        sessionId: 'misra-mcp-runtime-smoke-session',
        threadId: 'misra-mcp-runtime-smoke-thread',
        agenticCommand: 'misra',
        agenticConfig: { ...config.agentic, mcp: misraConfig },
        toolsets: ['private_agent']
      });
      assert(misraRuntime.mcpRouting?.server?.id === 'private_airgap_docs' && misraRuntime.mcpRouting?.available === true, '/misra runtime should select the configured Airgap Docs MCP');
      assert(misraRuntime.toolSpecs.some((row) => row.function?.name === 'tool_search'), '/misra runtime should expose tool_search for the selected Airgap Docs MCP');
      assert(!misraRuntime.toolSpecs.some((row) => String(row.function?.name || '').startsWith('mcp__private_airgap_docs__echo_text')), '/misra runtime should defer unrelated selected-server MCP tools');
      assert(!misraRuntime.toolSpecs.some((row) => String(row.function?.name || '').startsWith('mcp__other_docs__')), '/misra runtime should hide non-selected MCP tools');
      let otherMcpRejected = false;
      try {
        await misraRuntime.registry.execute('mcp_list_resources', { serverId: 'other_docs' });
      } catch (err) {
        otherMcpRejected = String(err?.message || err).includes('mcp_server_not_selected:other_docs');
      }
      assert(otherMcpRejected, '/misra runtime should reject bridge calls to non-selected MCP servers');
    } finally {
      await misraRuntime.closeMcpManager();
    }
    assert(managedScopes.filter((scope) => scope.purpose === 'agentic_runtime').length === 3, 'three Agentic runtimes should each acquire a managed scope');
    assert(managedScopes.filter((scope) => scope.purpose === 'agentic_runtime').every((scope) => scope.closed), 'Agentic runtime cleanup should release scopes without closing shared transport');
  } finally {
    await manager.close();
  }

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
