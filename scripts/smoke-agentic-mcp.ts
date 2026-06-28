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

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function writeMockMcpServer(dir) {
  const filePath = path.join(dir, 'mock-mcp-server.js');
  const source = `
const { McpServer, ResourceTemplate } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/mcp.js'))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/stdio.js'))});
const { z } = require(${JSON.stringify(require.resolve('zod'))});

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

server.connect(new StdioServerTransport()).catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
`;
  fs.writeFileSync(filePath, source, 'utf8');
  return filePath;
}

function nodeCommand() {
  return process.env.npm_node_execpath || (process.platform === 'win32' ? 'node.exe' : 'node');
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-mcp-smoke-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const serverPath = writeMockMcpServer(dataRoot);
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

  const manager = createMcpManager({ agenticConfig: { ...config.agentic, mcp: mcpConfig } });
  try {
    const discoveries = await manager.discoverAll({ force: true, probeAll: true });
    const discovery = discoveries[0];
    assert(discovery?.available === true, `mock MCP server should be available: ${discovery?.error || ''}`);
    assert(discovery.tools.some((tool) => tool.name === 'echo_text'), 'tools/list should expose echo_text');
    assert(discovery.resources.some((resource) => resource.uri === 'mock://guide'), 'resources/list should expose guide');
    assert(discovery.resourceTemplates.length >= 1, 'resources/templates/list should expose template');
    assert(discovery.prompts.some((prompt) => prompt.name === 'summarize'), 'prompts/list should expose summarize');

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
    const decided = await decideApproval(dataRoot, approval.approvalId, { approved: true, decidedBy: 'smoke' });
    assert(decided.replayResult?.ok === true, 'approved MCP replay should execute the original MCP tool');
    assert(decided.replayResult?.toolName === 'write_note', 'MCP replay should preserve original tool name');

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
      agenticConfig: { ...config.agentic, mcp: mcpConfig }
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
      assert(runtime.toolSpecs.some((row) => String(row.function?.name || '').startsWith('mcp__mock_docs__echo_text')), 'PrivateAgentRuntime should expose discovered MCP tool schemas');
      const eventInput = runtime.toolEventInput({ name: echoTool, arguments: { text: 'hello' } });
      assert(eventInput._mcp?.serverId === 'mock_docs' && eventInput._mcp?.toolName === 'echo_text', 'MCP tool events should include original MCP metadata');
    } finally {
      await runtime.closeMcpManager();
    }
  } finally {
    await manager.close();
  }

  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
