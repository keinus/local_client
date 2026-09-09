const { requestApproval } = require('../approvalStore');
const {
  isMcpEnabled,
  mcpProviderToolName,
  mcpToolReadOnly,
  normalizeInputSchema
} = require('../mcpManager');
const { createMcpToolSearchController, createMcpToolSearchTool } = require('../mcpToolSearch');

function unavailableMcpManager() {
  const unavailable = async () => {
    throw new Error('mcp_process_client_unavailable');
  };
  return {
    discoverServer: unavailable,
    discoverAll: unavailable,
    callTool: unavailable,
    readResource: unavailable,
    getPrompt: unavailable,
    close: async () => {}
  };
}

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters
    }
  };
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function compactText(value, maxChars = 1200) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3))}...`;
}

function normalizeServerId(input: any = {}) {
  return String(input.serverId || input.server_id || input.server || '').trim();
}

function normalizeArgs(input: any = {}) {
  const value = input.arguments || input.args || {};
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeMcpServerScope(options: any = {}) {
  const raw = options.mcpServerScope || options.mcp_server_scope || {};
  const restricted = raw?.restricted === true;
  const serverIds = new Set((Array.isArray(raw?.serverIds || raw?.server_ids)
    ? (raw.serverIds || raw.server_ids)
    : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean));
  return { restricted, serverIds };
}

function cursorOffset(input: any = {}) {
  const raw = String(input.cursor || input.offset || '').trim();
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function pageRows(rows, input: any = {}, defaultLimit = 100, maxLimit = 500) {
  const all = asArray(rows);
  const offset = cursorOffset(input);
  const limit = Math.max(1, Math.min(maxLimit, Math.floor(Number(input.limit || defaultLimit) || defaultLimit)));
  const page = all.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return {
    items: page,
    cursor: offset ? String(offset) : '',
    nextCursor: nextOffset < all.length ? String(nextOffset) : '',
    total: all.length
  };
}

function pageTextContents(contents, input: any = {}) {
  const offset = Math.max(0, Math.floor(Number(input.offset || 0) || 0));
  const limit = Math.max(1000, Math.min(60000, Math.floor(Number(input.limit || 12000) || 12000)));
  let consumed = 0;
  return asArray(contents).map((item) => {
    if (!item || typeof item !== 'object' || typeof item.text !== 'string') return item;
    const text = item.text;
    const start = Math.min(text.length, offset);
    const page = text.slice(start, start + limit);
    consumed += page.length;
    return {
      ...item,
      text: page,
      offset: start,
      truncated: start + page.length < text.length,
      nextOffset: start + page.length < text.length ? start + page.length : null,
      totalChars: text.length
    };
  }).slice(0, 20);
}

function mcpApprovalRequired(dataRoot, workspaceId, sessionId, request, ctx: any = {}) {
  const approval = requestApproval(dataRoot, {
    workspaceId,
    sessionId: ctx.sessionId || sessionId,
    runId: ctx.runId || '',
    toolCallId: ctx.toolCallId || '',
    toolName: ctx.toolName || request.sanitizedToolName || 'mcp_tool',
    arguments: ctx.toolArguments || request.arguments || {},
    operation: 'mcp_tool',
    request
  });
  return {
    ok: false,
    approval_required: true,
    approvalId: approval.id,
    operation: 'mcp_tool',
    serverId: request.serverId,
    toolName: request.toolName,
    sanitizedToolName: request.sanitizedToolName
  };
}

function shouldExecuteMcpTool(server, tool, agenticConfig: any = {}) {
  const approvals = agenticConfig.approvals || {};
  if (approvals.alwaysAllow === true || approvals.always_allow === true) return true;
  if (String(approvals.mode || 'manual') === 'off') return false;
  if (server?.autoApproveReadOnly === true && mcpToolReadOnly(tool)) return true;
  return false;
}

function normalizeMcpToolResult(result, serverId, toolName) {
  if (!result || typeof result !== 'object') {
    return {
      ok: false,
      serverId,
      toolName,
      error: 'mcp_tool_empty_result'
    };
  }
  return {
    ok: result.ok === true,
    serverId: result.serverId || serverId,
    toolName: result.toolName || toolName,
    content: asArray(result.content),
    structuredContent: result.structuredContent || {},
    isError: result.isError === true,
    storedToolResult: result.storedToolResult === true,
    resultId: String(result.resultId || ''),
    ...(result.error ? { error: result.error } : {}),
    ...(result._meta ? { _meta: result._meta } : {})
  };
}

function createBridgeTools(manager, agenticConfig, options: any = {}) {
  const checkFn = () => isMcpEnabled(agenticConfig);
  const scope = normalizeMcpServerScope(options);
  const discoveries = asArray(options.mcpDiscoveries || options.mcpDiscovery)
    .filter((row) => row.available && (!scope.restricted || scope.serverIds.has(row.server?.id)));
  const supports = (kind) => checkFn() && discoveries.some((row) => kind === 'prompts'
    ? asArray(row.prompts).length > 0
    : asArray(row.resources).length > 0 || asArray(row.resourceTemplates).length > 0);
  const assertServerAllowed = (serverId) => {
    const id = String(serverId || '').trim();
    if (scope.restricted && (!id || !scope.serverIds.has(id))) {
      throw new Error(`mcp_server_not_selected:${id || 'missing'}`);
    }
    return id;
  };
  const discoverScoped = async (serverId) => {
    const id = String(serverId || '').trim();
    if (id) return [await manager.discoverServer(assertServerAllowed(id))];
    if (!scope.restricted) return await manager.discoverAll();
    return await Promise.all([...scope.serverIds].map((selectedId) => manager.discoverServer(selectedId)));
  };
  return {
    mcp_list_resources: {
      toolset: 'mcp',
      readOnly: true,
      checkFn: () => supports('resources'),
      spec: toolSpec('mcp_list_resources', 'List resources and resource templates exposed by configured MCP servers.', {
        type: 'object',
        properties: {
          serverId: { type: 'string' },
          cursor: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 500 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const serverId = normalizeServerId(input);
        const limit = Math.max(1, Math.min(500, Number(input.limit || 100)));
        const discoveries = await discoverScoped(serverId);
        return {
          ok: true,
          servers: discoveries.map((discovery) => {
            const resources = pageRows(discovery.resources, { ...input, limit }, 100, 500);
            const resourceTemplates = pageRows(discovery.resourceTemplates, { ...input, limit }, 100, 500);
            return {
              server: discovery.server,
              available: discovery.available === true,
              error: discovery.error || '',
              cursor: resources.cursor,
              nextCursor: resources.nextCursor || resourceTemplates.nextCursor,
              resources: resources.items,
              resourceTemplates: resourceTemplates.items,
              totalResources: resources.total,
              totalResourceTemplates: resourceTemplates.total
            };
          })
        };
      }
    },
    mcp_read_resource: {
      toolset: 'mcp',
      readOnly: true,
      checkFn: () => supports('resources'),
      spec: toolSpec('mcp_read_resource', 'Read one resource from a configured MCP server by URI.', {
        type: 'object',
        properties: {
          serverId: { type: 'string' },
          uri: { type: 'string' },
          offset: { type: 'integer', minimum: 0 },
          limit: { type: 'integer', minimum: 1000, maximum: 60000 }
        },
        required: ['serverId', 'uri'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const serverId = assertServerAllowed(normalizeServerId(input));
        const uri = String(input.uri || '').trim();
        if (!serverId) throw new Error('mcp_server_id_required');
        if (!uri) throw new Error('mcp_resource_uri_required');
        const result = await manager.readResource(serverId, uri);
        return {
          ...result,
          contents: pageTextContents(result.contents, input)
        };
      }
    },
    mcp_list_prompts: {
      toolset: 'mcp',
      readOnly: true,
      checkFn: () => supports('prompts'),
      spec: toolSpec('mcp_list_prompts', 'List prompts exposed by configured MCP servers.', {
        type: 'object',
        properties: {
          serverId: { type: 'string' },
          cursor: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 500 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const serverId = normalizeServerId(input);
        const limit = Math.max(1, Math.min(500, Number(input.limit || 100)));
        const discoveries = await discoverScoped(serverId);
        return {
          ok: true,
          servers: discoveries.map((discovery) => {
            const prompts = pageRows(discovery.prompts, { ...input, limit }, 100, 500);
            return {
              server: discovery.server,
              available: discovery.available === true,
              error: discovery.error || '',
              cursor: prompts.cursor,
              nextCursor: prompts.nextCursor,
              prompts: prompts.items,
              totalPrompts: prompts.total
            };
          })
        };
      }
    },
    mcp_get_prompt: {
      toolset: 'mcp',
      readOnly: true,
      checkFn: () => supports('prompts'),
      spec: toolSpec('mcp_get_prompt', 'Read a named prompt template returned by mcp_list_prompts. This does not execute MCP tools; find executable tools with tool_search.', {
        type: 'object',
        properties: {
          serverId: { type: 'string' },
          name: { type: 'string' },
          arguments: { type: 'object' }
        },
        required: ['serverId', 'name'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const serverId = assertServerAllowed(normalizeServerId(input));
        const name = String(input.name || '').trim();
        if (!serverId) throw new Error('mcp_server_id_required');
        if (!name) throw new Error('mcp_prompt_name_required');
        const discovery = discoveries.find((row) => row.server?.id === serverId);
        if (!asArray(discovery?.prompts).some((prompt) => prompt.name === name)) {
          throw new Error('mcp_prompt_not_found: Use mcp_list_prompts for template names. To execute a tool, load it with tool_search select and call the returned tool name.');
        }
        return await manager.getPrompt(serverId, name, normalizeArgs(input));
      }
    }
  };
}

function createDiscoveredMcpTools(manager, discoveries, options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
  const usedNames = new Set(options.usedNames || []);
  const scope = normalizeMcpServerScope(options);
  const out = {};

  for (const discovery of asArray(discoveries)) {
    if (!discovery?.available) continue;
    const server = discovery.server || {};
    const serverId = String(server.id || '').trim();
    if (!serverId) continue;
    if (scope.restricted && !scope.serverIds.has(serverId)) continue;
    for (const tool of asArray(discovery.tools)) {
      const originalName = String(tool?.name || '').trim();
      if (!originalName) continue;
      const name = mcpProviderToolName(serverId, originalName, usedNames);
      const readOnly = mcpToolReadOnly(tool);
      out[name] = {
        toolset: `mcp:${serverId}`,
        readOnly,
        mutates: !readOnly,
        mcp: {
          serverId,
          toolName: originalName,
          sanitizedToolName: name,
          readOnly,
          deferred: true
        },
        spec: toolSpec(
          name,
          compactText(`[MCP:${serverId}] ${tool.description || tool.title || originalName}`, 1024),
          normalizeInputSchema(tool.inputSchema)
        ),
        async execute(input: any = {}, ctx: any = {}) {
          if (!shouldExecuteMcpTool(server, tool, agenticConfig)) {
            return mcpApprovalRequired(dataRoot, workspaceId, sessionId, {
              serverId,
              toolName: originalName,
              sanitizedToolName: name,
              arguments: input && typeof input === 'object' && !Array.isArray(input) ? input : {},
              readOnly,
              replay: {
                operation: 'mcp_tool',
                input: {
                  serverId,
                  toolName: originalName,
                  sanitizedToolName: name,
                  arguments: input && typeof input === 'object' && !Array.isArray(input) ? input : {}
                }
              }
            }, { ...ctx, toolName: name, toolArguments: input });
          }
          const result = await manager.callTool(serverId, originalName, input && typeof input === 'object' ? input : {});
          return normalizeMcpToolResult(result, serverId, originalName);
        }
      };
    }
  }
  return out;
}

function createMcpTools(options: any = {}) {
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
  const manager = options.mcpManager || unavailableMcpManager();
  const discoveries = Array.isArray(options.mcpDiscoveries || options.mcpDiscovery)
    ? (options.mcpDiscoveries || options.mcpDiscovery)
    : [];
  const controller = options.mcpToolSearchController || options.mcp_tool_search_controller || createMcpToolSearchController(agenticConfig.mcp || {});
  const bridgeTools = createBridgeTools(manager, agenticConfig, options);
  const discoveredTools = createDiscoveredMcpTools(manager, discoveries, options);
  if (Array.isArray(options.allowedToolNames)) {
    const allowed = new Set(options.allowedToolNames);
    for (const name of Object.keys(discoveredTools)) if (!allowed.has(name)) delete discoveredTools[name];
  }
  controller.replaceCatalog(discoveredTools, discoveries);
  return {
    ...bridgeTools,
    tool_search: createMcpToolSearchTool(controller, () => isMcpEnabled(agenticConfig)),
    ...discoveredTools
  };
}

module.exports = {
  createMcpTools,
  createDiscoveredMcpTools,
  createBridgeTools
};
