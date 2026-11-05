/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { createMcpTools } = require('../src/agentic/tools/mcpTools');
const {
  resolveToolsetNames,
  resolveAllowedToolNames,
  getAvailableToolsets,
  toolsetHash
} = require('../src/agentic/toolsets');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-tool-registry-'));
  initWiki(dataRoot);
  const registry = createAgenticToolRegistry({ dataRoot, wikiConfig: {}, threadId: 'tool-registry-smoke' });

  const names = registry.names();
  assert(names.includes('rag_retrieve'), 'default registry should include rag_retrieve');
  assert(names.includes('rag_retrieve_page'), 'default registry should include paginated RAG retrieval');
  assert(names.includes('conversation_context'), 'default registry should include conversation_context');
  assert(registry.toolSpecs().some((tool) => tool.function?.name === 'wiki_search'), 'default specs should include wiki_search');

  const conversationOnly = registry.names({ toolsets: ['conversation'] });
  assert(conversationOnly.length === 1 && conversationOnly[0] === 'conversation_context', 'conversation toolset should narrow tools');
  assert(registry.toolSpecs({ toolsets: ['conversation'] }).length === 1, 'toolSpecs should honor toolset filtering');
  let docsToolsetRejected = false;
  try {
    registry.toolSpecs({ toolsets: ['docs'] });
  } catch (err) {
    docsToolsetRejected = String(err.message || '').includes('unknown_toolset:docs');
  }
  assert(docsToolsetRejected, 'offline docs toolset should be removed');

  assert(resolveToolsetNames(['workspace']).includes('file'), 'workspace alias should include file');
  const allowed = resolveAllowedToolNames(['private_agent'], [...names, 'read_file', 'memory', 'session_search', 'terminal', 'delegate_task']);
  assert(allowed.includes('read_file'), 'private_agent alias should allow file tools when available');
  assert(allowed.includes('memory'), 'private_agent alias should allow memory tools when available');
  assert(allowed.includes('session_search'), 'private_agent alias should allow session search when available');
  assert(getAvailableToolsets(names).some((toolset) => toolset.name === 'rag' && toolset.tools.includes('wiki_get_doc')), 'available toolsets should describe concrete tools');
  const disabledMcpToolset = getAvailableToolsets(names).find((toolset) => toolset.name === 'mcp');
  assert(!disabledMcpToolset || disabledMcpToolset.tools.length === 0, 'disabled MCP should not expose concrete tools');
  assert(toolsetHash(['default'], names) === toolsetHash(['base'], names), 'default and base aliases should hash equally');

  const mcpRegistry = createAgenticToolRegistry({
    dataRoot,
    agenticConfig: {
      mcp: {
        enabled: true,
        servers: [{
          id: 'mock_docs',
          enabled: true,
          type: 'stdio',
          command: process.execPath,
          autoApproveReadOnly: true
        }]
      }
    },
    toolsets: ['mcp'],
    mcpManager: {},
    mcpServerScope: { restricted: true, serverIds: ['mock_docs'] },
    mcpDiscoveries: [
      {
        available: true,
        server: { id: 'mock_docs', title: 'Mock Docs', enabled: true, autoApproveReadOnly: true },
        tools: [{
          name: 'search',
          description: 'Search mock MCP docs',
          inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
          annotations: { readOnlyHint: true }
        }],
        resources: [{ uri: 'test://guide', name: 'guide' }],
        resourceTemplates: [],
        prompts: []
      },
      {
        available: true,
        server: { id: 'other_docs', title: 'Other Docs', enabled: true, autoApproveReadOnly: true },
        tools: [{
          name: 'search',
          description: 'Search other MCP docs',
          inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
          annotations: { readOnlyHint: true }
        }],
        resources: [],
        resourceTemplates: [],
        prompts: []
      }
    ]
  });
  const mcpNames = mcpRegistry.names({ toolsets: ['mcp'] });
  const discoveredSearchTool = mcpNames.find((name) => name.startsWith('mcp__mock_docs__search'));
  const initialMcpSpecs = mcpRegistry.toolSpecs({ toolsets: ['mcp'] });
  assert(initialMcpSpecs.some((tool) => tool.function?.name === 'tool_search'), 'configured MCP should expose tool_search');
  assert(!initialMcpSpecs.some((tool) => tool.function?.name === discoveredSearchTool), 'discovered MCP schemas should start deferred');
  assert(mcpNames.includes('mcp_list_resources'), 'configured MCP should expose bridge tools');
  assert(discoveredSearchTool, 'configured MCP should register discovered provider-safe tools in the internal catalog');
  const capabilitySummary = mcpRegistry.getMcpCapabilitySummary('문서 검색');
  assert(capabilitySummary.servers.length === 1 && capabilitySummary.servers[0].serverId === 'mock_docs', 'MCP capability hints must respect restricted server scope');
  assert(capabilitySummary.servers[0].examples.some(row => row.name === discoveredSearchTool), 'MCP hints should describe a searchable tool');
  assert(!JSON.stringify(capabilitySummary).includes('other_docs'), 'out-of-scope MCP metadata must not enter prompts');
  assert(mcpRegistry.getMcpCapabilitySummary('문서 검색', { toolsets: ['file'] }).servers.length === 0, 'toolset filtering must apply to MCP hints');
  let hiddenMcpRejected = false;
  try {
    await mcpRegistry.execute(discoveredSearchTool, { query: 'before reveal' });
  } catch (err) {
    hiddenMcpRejected = String(err?.message || err).includes(`mcp_tool_not_loaded:${discoveredSearchTool}`);
  }
  assert(hiddenMcpRejected, 'unrevealed MCP tools should reject direct execution');
  const searchedTools = await mcpRegistry.execute('tool_search', { query: 'search mock MCP docs' });
  assert(searchedTools.loaded?.includes(discoveredSearchTool), 'tool_search should load the matching native MCP tool');
  const revealedMcpSpecs = mcpRegistry.toolSpecs({ toolsets: ['mcp'] });
  assert(revealedMcpSpecs.some((tool) => tool.function?.name === discoveredSearchTool), 'searched MCP schema should be exposed');
  assert(!JSON.stringify(searchedTools).includes('inputSchema'), 'tool_search result should not duplicate full MCP schemas');
  mcpRegistry.syncMcpToolScope('turn:registry-smoke');
  assert(mcpRegistry.syncMcpToolScope('todo:first') === false, 'first explicit todo should adopt current MCP exposure');
  assert(revealedMcpSpecs.some((tool) => tool.function?.name === discoveredSearchTool), 'adopting the first todo should preserve revealed schemas');
  assert(mcpRegistry.syncMcpToolScope('todo:second') === true, 'changing explicit todos should clear MCP exposure');
  assert(!mcpRegistry.toolSpecs({ toolsets: ['mcp'] }).some((tool) => tool.function?.name === discoveredSearchTool), 'new todo scope should start with deferred MCP schemas');
  const serverScopedSpecs = mcpRegistry.toolSpecs({ toolsets: ['mcp:mock_docs'] });
  assert(serverScopedSpecs.some((tool) => tool.function?.name === 'tool_search'), 'server-scoped MCP toolsets should retain tool_search');
  assert(!serverScopedSpecs.some((tool) => tool.function?.name === discoveredSearchTool), 'server-scoped MCP schemas should remain deferred until searched');
  assert(!mcpNames.some((name) => name.startsWith('mcp__other_docs__search')), 'restricted MCP scope should exclude non-selected server tools');
  const bridgeDiscoveries = [];
  const scopedBridgeTools = createMcpTools({
    agenticConfig: {
      mcp: {
        enabled: true,
        servers: [{ id: 'mock_docs', enabled: true }]
      }
    },
    mcpManager: {
      async discoverServer(serverId) {
        bridgeDiscoveries.push(serverId);
        return {
          available: true,
          server: { id: serverId, title: serverId },
          resources: [],
          resourceTemplates: [],
          prompts: []
        };
      },
      async discoverAll() {
        throw new Error('restricted bridge should not discover all MCP servers');
      },
      async readResource() {
        throw new Error('unexpected resource read');
      }
    },
    mcpServerScope: { restricted: true, serverIds: ['mock_docs'] }
  });
  const scopedResources = await scopedBridgeTools.mcp_list_resources.execute({});
  assert(scopedResources.servers.length === 1 && bridgeDiscoveries[0] === 'mock_docs', 'restricted MCP bridge should discover only the selected server');
  let otherServerRejected = false;
  try {
    await scopedBridgeTools.mcp_read_resource.execute({ serverId: 'other_docs', uri: 'mock://other' });
  } catch (err) {
    otherServerRejected = String(err?.message || err).includes('mcp_server_not_selected:other_docs');
  }
  assert(otherServerRejected, 'restricted MCP bridge should reject non-selected server ids');
  assert(mcpRegistry.resolveToolsetNames(['mcp:mock_docs']).includes('mcp:mock_docs'), 'known dynamic MCP toolset should resolve');
  let dynamicRejected = false;
  try {
    mcpRegistry.resolveToolsetNames(['mcp:missing']);
  } catch (err) {
    dynamicRejected = String(err.message || '').includes('unknown_toolset:mcp:missing');
  }
  assert(dynamicRejected, 'unknown dynamic MCP toolset should be rejected');

  const unavailableMcpRegistry = createAgenticToolRegistry({
    dataRoot,
    agenticConfig: {
      mcp: {
        enabled: true,
        servers: [{ id: 'unavailable_mcp', enabled: true, type: 'stdio', command: 'missing-mcp-server' }]
      }
    },
    toolsets: ['mcp'],
    mcpManager: {},
    mcpDiscoveries: [{
      available: false,
      server: { id: 'unavailable_mcp', title: 'Unavailable MCP', enabled: true },
      tools: [],
      resources: [],
      resourceTemplates: [],
      prompts: [],
      error: 'mcp_connect_failed:unavailable_mcp'
    }]
  });
  const unavailableToolset = unavailableMcpRegistry.getAvailableToolsets().find((toolset) => toolset.name === 'mcp:unavailable_mcp');
  assert(unavailableToolset?.available === false, 'unavailable MCP server toolset should be represented');
  assert(unavailableToolset?.requirements?.[0] === 'mcp_connect_failed:unavailable_mcp', 'unavailable MCP server toolset should include reason');

  let rejected = false;
  try {
    registry.names({ toolsets: ['missing'] });
  } catch (err) {
    rejected = String(err.message || '').includes('unknown_toolset:missing');
  }
  assert(rejected, 'unknown toolset should be rejected');

  console.log(JSON.stringify({ ok: true, defaultTools: names.length, allowed: allowed.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
