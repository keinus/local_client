const {
  resolveToolsetNames,
  resolveAllowedToolNames,
  getAvailableToolsets
} = require('./toolsets');
const { createMemoryTools } = require('./tools/memoryTool');
const { createSessionSearchTools } = require('./tools/sessionSearchTool');
const { createFileTools } = require('./tools/fileTools');
const { createTerminalTools } = require('./tools/terminalTool');
const { createExtensionStubTools } = require('./tools/extensionStubs');
const { createDelegateTools } = require('./tools/delegateTool');
const { createTodoTools } = require('./tools/todoTool');
const { createVerificationPlanTool } = require('./runtime/verificationPlan');
const { createSkillsTools } = require('./tools/skillsTool');
const { createClarifyTools } = require('./tools/clarifyTool');
const { createCodeExecutionTools } = require('./tools/codeExecutionTool');
const { createCronjobTools } = require('./tools/cronjobTool');
const { createKanbanTools } = require('./tools/kanbanTools');
const { createMcpTools } = require('./tools/mcpTools');
const { createMcpToolSearchController } = require('./mcpToolSearch');
const { createGitTools } = require('./tools/gitTool');
const { createWikiTools } = require('./tools/wikiTools');
const { isAgenticRagEnabled } = require('./agenticConfig');
const RAG_TOOL_NAMES = new Set(require('./toolsets').TOOLSETS.rag.tools);
const { readPersistedToolResult } = require('./toolOutput');
const { resolveWorkspaceBackend } = require('./workspaceBackend');
const { CORE_TOOLSETS, initialToolsets } = require('./toolSelection');
const { compileToolSchema, validateToolArguments } = require('./toolSchemaValidation');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function compactText(value, maxChars = 4000) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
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

function createAgenticToolRegistry(options: any = {}) {
  const dataRoot = options.dataRoot;
  const wikiConfig = options.wikiConfig || {};
  const ragConfig = options.ragConfig || {};
  const historyStore = options.historyStore || null;
  const threadId = String(options.threadId || 'default').trim() || 'default';
  const maxOutputChars = clampInt(options.maxOutputChars, 12000, 1000, 60000);
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
  const ragEnabled = isAgenticRagEnabled(agenticConfig);
  const workspaceContext = options.workspaceContext && typeof options.workspaceContext === 'object' ? options.workspaceContext : {};
  const workspaceId = String(workspaceContext.workspaceId || workspaceContext.workspace_id || options.workspaceId || '').trim();
  const workspaceBackend = resolveWorkspaceBackend({
    workspaceContext,
    workspaceBackend: options.workspaceBackend || options.workspace_backend,
    workspaceId
  });
  const isSshWorkspace = workspaceBackend?.kind === 'ssh';
  const mcpDiscoveries = Array.isArray(options.mcpDiscoveries || options.mcpDiscovery)
    ? (options.mcpDiscoveries || options.mcpDiscovery)
    : [];
  const mcpToolSearchController = options.mcpToolSearchController
    || options.mcp_tool_search_controller
    || createMcpToolSearchController(agenticConfig.mcp || {});

  function assertNotAborted(signal) {
    if (signal?.aborted) {
      const err: any = new Error(String(signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      throw err;
    }
  }

  const tools = ragEnabled ? createWikiTools({ dataRoot, wikiConfig, maxOutputChars, ragConfig, agenticConfig,
    createMcpClient: options.createMcpClient, mcpServerScope: options.mcpServerScope || options.mcp_server_scope }) : {};
  Object.assign(tools, {
    conversation_context: {
      spec: toolSpec('conversation_context', 'Read recent visible messages from the current conversation thread.', {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum number of recent messages.' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const limit = clampInt(input.limit, 8, 1, 20);
        const rows = typeof historyStore?.listRecentMessages === 'function'
          ? historyStore.listRecentMessages(threadId, limit).reverse()
          : [];
        return {
          threadId,
          messages: rows.map((row) => ({
            role: String(row?.role || ''),
            content: compactText(row?.content || '', 1000)
          }))
        };
      }
    }
  });

  Object.assign(tools, createMemoryTools({ dataRoot, workspaceId }));
  Object.assign(tools, createSessionSearchTools({ dataRoot, workspaceId, sessionId: options.sessionId || threadId }));
  Object.assign(tools, createFileTools({
    dataRoot,
    workspaceId,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    workspaceBackend,
    policy: workspaceContext.policy || {},
    sessionId: options.sessionId || threadId,
    maxOutputChars,
    runtime: options.runtime,
    sourceEvidence: options.sourceEvidence,
    agenticConfig
  }));
  (tools as any).read_tool_result = {
    toolset: 'file',
    readOnly: true,
    spec: {
      name: 'read_tool_result',
      description: 'Read a persisted large tool result by resultId with 1-indexed line pagination. Use this when a prior tool result returned storedToolResult=true.',
      parameters: {
        type: 'object',
        properties: {
          resultId: { type: 'string' },
          offset: { type: 'integer', minimum: 1, description: '1-indexed line number to start reading from.' },
          limit: { type: 'integer', minimum: 1, maximum: 2000, description: 'Maximum number of lines to read.' }
        },
        required: ['resultId'],
        additionalProperties: false
      }
    },
    execute: async (input: any = {}) => readPersistedToolResult(dataRoot, input)
  };
  Object.assign(tools, createTerminalTools({
    dataRoot,
    workspaceId,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    workspaceBackend,
    policy: workspaceContext.policy || {},
    sessionId: options.sessionId || threadId,
    agenticConfig,
    onEvent: options.onEvent
  }));
  Object.assign(tools, createGitTools({
    dataRoot,
    workspaceId,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    workspaceBackend,
    sessionId: options.sessionId || threadId
  }));
  if (!isSshWorkspace) {
    Object.assign(tools, createDelegateTools({
      dataRoot,
      wikiConfig,
      historyStore,
      ragConfig,
      createMcpClient: options.createMcpClient,
      threadId,
      sessionId: options.sessionId || threadId,
      workspaceContext,
      runtime: options.runtime,
      modelProfile: options.modelProfile,
      agenticConfig,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      extraBody: options.extraBody,
      maxParallelToolCalls: options.maxParallelToolCalls,
      maxToolCalls: options.maxToolCalls,
      sharedToolBudget: options.sharedToolBudget || require('./runtime/iterationBudget').createSharedToolBudget(options.maxToolCalls ?? agenticConfig?.runtime?.maxToolCalls),
      maxDelegationDepth: options.maxDelegationDepth ?? agenticConfig?.runtime?.maxDelegationDepth,
      mcpManager: options.mcpManager,
      mcpDiscoveries,
      mcpServerScope: options.mcpServerScope,
      getParentToolNames: () => selectedToolNames(),
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      toolTimeoutMs: options.toolTimeoutMs,
      toolOutputMaxChars: options.maxOutputChars,
      delegationDepth: Number(options.delegationDepth || 0),
      onEvent: options.onEvent
    }));
  }
  Object.assign(tools, createTodoTools({
    sessionId: options.sessionId || threadId,
    store: options.todoStore,
    getTaskContract: options.getTaskContract,
    sourceStore: options.sourceEvidence,
    protectActiveTodos: options.protectActiveTodos === true
  }));
  Object.assign(tools, createVerificationPlanTool(options.updateVerificationPlan));
  const skillTools = createSkillsTools({
    dataRoot,
    workspaceRoot: isSshWorkspace ? '' : workspaceContext.workspaceRoot || workspaceContext.root || '',
    agenticConfig
  });
  // Installed skills live in app storage; a remote root must never be scanned locally.
  Object.assign(tools, isSshWorkspace
    ? { skills_list: skillTools.skills_list, skill_view: skillTools.skill_view }
    : skillTools);
  Object.assign(tools, createClarifyTools());
  if (!isSshWorkspace) {
    Object.assign(tools, createCodeExecutionTools({
      dataRoot,
      workspaceId,
      workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
      policy: workspaceContext.policy || {},
      sessionId: options.sessionId || threadId,
      agenticConfig,
      onEvent: options.onEvent
    }));
  }
  Object.assign(tools, createExtensionStubTools());
  Object.assign(tools, createCronjobTools({ dataRoot, workspaceId, sessionId: options.sessionId || threadId }));
  Object.assign(tools, createKanbanTools({ dataRoot, workspaceId, sessionId: options.sessionId || threadId }));
  Object.assign(tools, createMcpTools({
    dataRoot,
    workspaceId,
    sessionId: options.sessionId || threadId,
    agenticConfig,
    signal: options.signal,
    onEvent: options.onEvent,
    mcpManager: options.mcpManager,
    mcpDiscoveries,
    mcpToolSearchController,
    allowedToolNames: options.allowedToolNames,
    mcpServerScope: options.mcpServerScope || options.mcp_server_scope,
    usedNames: Object.keys(tools)
  }));

  const defaultToolsets = options.toolsets || options.toolset || 'default';
  const adaptiveTools = options.adaptiveTools === true;
  let activeGroups = initialToolsets(options.query);
  for (const name of options.initialToolsets || []) activeGroups.add(String(name));
  if (adaptiveTools) {
    tools.toolset_select = {
      toolset: 'tool_selection',
      readOnly: true,
      spec: toolSpec('toolset_select', `Load optional built-in tools for the next step: git, ${ragEnabled ? 'rag, ' : ''}memory, session_search, conversation, code_execution, delegation. Replaces previously selected optional groups; core file/terminal/skills tools stay available. This only exposes installed capabilities and never installs or connects external skills.`, {
        type: 'object', properties: { toolsets: { type: 'array', items: { type: 'string' }, maxItems: 12 } }, required: ['toolsets'], additionalProperties: false
      }),
      async execute(input: any = {}) {
        const allowed = new Set(resolveToolsetNames(defaultToolsets, { availableToolsets: availableToolsetNames() }));
        const requested = Array.isArray(input.toolsets) ? input.toolsets.map(String) : [];
        if (!ragEnabled && requested.includes('rag')) throw new Error('agentic_rag_disabled');
        if (requested.some((name) => !allowed.has(name))) throw new Error('toolset_not_allowed');
        activeGroups = new Set([...CORE_TOOLSETS, ...requested]);
        return { loadedToolsets: [...activeGroups].filter((name) => allowed.has(name)), hint: 'The selected tool schemas are visible on the next model step.' };
      }
    };
  }
  const registry = createToolRegistry();
  const legacyToolNames = new Set([
    'memory_read',
    'memory_write',
    'patch_file',
    'delegate',
    'cron_list',
    'cron_create',
    'cron_update',
    'kanban_update'
  ]);
  for (const [name, tool] of Object.entries(tools)) {
    const item: any = tool || {};
    const canonicalToolset = item.toolset || (
      name.startsWith('wiki_') || name === 'rag_retrieve' ? 'rag'
        : name === 'conversation_context' ? 'conversation'
          : name === 'memory' || name.startsWith('memory_') ? 'memory'
            : ['session_search', 'session_read'].includes(name) ? 'session_search'
              : ['read_file', 'read_tool_result', 'search_files', 'write_file', 'patch', 'patch_file'].includes(name) ? 'file'
                : ['terminal', 'process'].includes(name) ? 'terminal'
                  : name === 'todo' ? 'todo'
                    : name.startsWith('skills_') ? 'skills'
                      : name === 'clarify' ? 'clarify'
                        : name === 'execute_code' ? 'code_execution'
                          : ['delegate_task', 'delegate'].includes(name) ? 'delegation'
                            : name.startsWith('cron') ? 'cronjob'
                              : name.startsWith('kanban_') ? 'kanban'
                                : name.startsWith('git_') ? 'git'
                                : 'misc'
    );
    registry.register({
      name,
      toolset: canonicalToolset,
      schema: item.spec,
      handler: item.execute,
      checkFn: item.checkFn,
      dynamicSchemaOverrides: item.dynamicSchemaOverrides,
      readOnly: item.readOnly === true,
      interactive: item.interactive === true,
      mutates: item.mutates === true,
      pathArg: item.pathArg || 'path',
      metadata: item.metadata || item.meta || (item.mcp ? { mcp: item.mcp } : null)
    });
  }
  const inheritedAllowlist = Array.isArray(options.allowedToolNames) ? new Set(options.allowedToolNames) : null;
  const availableToolNames = () => registry.getAvailableToolNames().filter((name) => !legacyToolNames.has(name) && (!inheritedAllowlist || inheritedAllowlist.has(name)));
  const availableToolsetNames = () => registry.getAvailableToolsets().map((row: any) => row.name);
  const selectedToolNames = (selection = defaultToolsets) => resolveAllowedToolNames(selection, availableToolNames(), {
    availableToolsets: availableToolsetNames(),
    toolsetForTool: (name) => registry.getToolsetForTool(name)
  });

  return {
    workspaceBackend,
    toolSpecs(filterOptions: any = {}) {
      const allowed = new Set(selectedToolNames(filterOptions.toolsets || filterOptions.toolset || defaultToolsets));
      const exposed = new Set([...allowed].filter((name) => {
        const group = registry.getToolsetForTool(name);
        if (adaptiveTools && !activeGroups.has(group) && !String(group).startsWith('mcp:')) return false;
        const mcp = registry.getEntry(name)?.metadata?.mcp;
        return mcp?.deferred !== true || mcpToolSearchController.isRevealed(name);
      }));
      return registry.getDefinitions(exposed, filterOptions);
    },
    async execute(name, input, ctx: any = {}) {
      if (!ragEnabled && RAG_TOOL_NAMES.has(name)) throw new Error('agentic_rag_disabled');
      if ((adaptiveTools || inheritedAllowlist) && !selectedToolNames().includes(name)) throw new Error(`tool_not_allowed:${name}`);
      const mcp = registry.getEntry(name)?.metadata?.mcp;
      if (mcp?.deferred === true && !mcpToolSearchController.isRevealed(name)) {
        throw new Error(`mcp_tool_not_loaded:${name}`);
      }
      if (mcp?.deferred === true) mcpToolSearchController.touch(name);
      return await registry.execute(name, input, ctx);
    },
    names(filterOptions: any = {}) {
      return selectedToolNames(filterOptions.toolsets || filterOptions.toolset || defaultToolsets);
    },
    getAvailableToolsets() {
      const declared = getAvailableToolsets(availableToolNames());
      const declaredByName = new Map(declared.map((row: any) => [row.name, row]));
      const dynamic = registry.getAvailableToolsets()
        .filter((row: any) => row.name.startsWith('mcp:') && !declaredByName.has(row.name))
        .map((row: any) => ({
          name: row.name,
          description: `MCP server ${row.name.slice(4)} discovered tools.`,
          tools: row.tools || [],
          declaredTools: row.tools || [],
          available: row.available !== false,
          requirements: row.requirements || []
        }));
      const dynamicNames = new Set(dynamic.map((row: any) => row.name));
      const unavailable = mcpDiscoveries
        .filter((discovery: any) => discovery?.server?.id && !dynamicNames.has(`mcp:${discovery.server.id}`))
        .map((discovery: any) => ({
          name: `mcp:${discovery.server.id}`,
          description: `MCP server ${discovery.server.id} discovered tools.`,
          tools: [],
          declaredTools: [],
          available: discovery.available === true,
          requirements: discovery.available === true ? [] : discovery.error ? [discovery.error] : ['mcp_unavailable'],
          error: discovery.error || ''
        }));
      const mcp: any = declaredByName.get('mcp');
      if (mcp) {
        const mcpDynamicTools = dynamic.flatMap((row: any) => row.tools || []);
        mcp.tools = [...new Set([...(mcp.tools || []), ...mcpDynamicTools])];
      }
      return [...declared, ...dynamic, ...unavailable];
    },
    getEntry(name) {
      return registry.getEntry(name);
    },
    getDefinitions(toolNames, filterOptions: any = {}) {
      const names = inheritedAllowlist ? new Set([...(toolNames || selectedToolNames())].filter((name) => selectedToolNames().includes(name))) : toolNames;
      return registry.getDefinitions(names, filterOptions);
    },
    resolveToolsetNames(selection = defaultToolsets) {
      return resolveToolsetNames(selection, { availableToolsets: availableToolsetNames() });
    },
    getMcpCapabilitySummary(query = '', filterOptions: any = {}) {
      const allowed = selectedToolNames(filterOptions.toolsets || filterOptions.toolset || defaultToolsets);
      return mcpToolSearchController.getCapabilitySummary(query, allowed.includes('tool_search') ? allowed : []);
    },
    syncMcpToolScope(scopeId) {
      return mcpToolSearchController.syncScope(scopeId);
    },
    clearRevealedMcpTools() {
      return mcpToolSearchController.clear();
    },
    getRevealedMcpToolNames() {
      return mcpToolSearchController.getRevealedNames();
    },
    revealMcpTool(serverId, toolName) {
      return mcpToolSearchController.revealExact(serverId, toolName);
    },
    registry
  };
}

const CHECK_FN_TTL_MS = 30000;

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value == null ? null : value));
}

function normalizeSchema(name, schema: any = {}) {
  const fn = schema.function && typeof schema.function === 'object' ? schema.function : schema;
  return {
    name: String(fn.name || name || '').trim(),
    description: String(fn.description || ''),
    parameters: fn.parameters === undefined
      ? { type: 'object', properties: {}, additionalProperties: false }
      : fn.parameters
  };
}

function mergeSchema(base, overrides) {
  if (!overrides || typeof overrides !== 'object') return base;
  return {
    ...base,
    ...overrides,
    parameters: overrides.parameters === undefined ? base.parameters : overrides.parameters
  };
}

function createToolRegistry() {
  const entries = new Map();
  const checkCache = new Map();
  let generation = 0;

  function checkAvailable(entry) {
    if (entry.schemaError) return false;
    if (typeof entry.checkFn !== 'function') return true;
    const now = Date.now();
    const cached = checkCache.get(entry.checkFn);
    if (cached && now - cached.at < CHECK_FN_TTL_MS) return cached.value;
    let value = false;
    try {
      value = Boolean(entry.checkFn());
    } catch {
      value = false;
    }
    checkCache.set(entry.checkFn, { at: now, value });
    return value;
  }

  return {
    register(entry: any = {}) {
      const name = String(entry.name || '').trim();
      if (!name) throw new Error('tool_name_required');
      if (entries.has(name) && entry.allowOverride !== true && entry.allow_override !== true) {
        throw new Error(`tool_name_shadowed:${name}`);
      }
      const schema = normalizeSchema(name, entry.schema || entry.spec || {});
      entries.set(name, {
        name,
        toolset: String(entry.toolset || 'misc'),
        schema,
        schemaError: compileToolSchema(schema.parameters).error,
        handler: entry.handler || entry.execute,
        checkFn: entry.checkFn || entry.check_fn || null,
        isAsync: entry.isAsync !== false,
        description: String(entry.description || schema.description || ''),
        emoji: String(entry.emoji || ''),
        maxResultSizeChars: entry.maxResultSizeChars || entry.max_result_size_chars || null,
      dynamicSchemaOverrides: entry.dynamicSchemaOverrides || entry.dynamic_schema_overrides || null,
      readOnly: entry.readOnly === true,
      interactive: entry.interactive === true,
      mutates: entry.mutates === true,
      pathArg: String(entry.pathArg || 'path'),
        metadata: entry.metadata && typeof entry.metadata === 'object' ? entry.metadata : null
      });
      generation += 1;
    },
    deregister(name) {
      if (entries.delete(String(name || ''))) generation += 1;
    },
    invalidateCheckCache() {
      checkCache.clear();
    },
    get generation() {
      return generation;
    },
    getEntry(name) {
      return entries.get(String(name || '').trim()) || null;
    },
    getAllToolNames() {
      return [...entries.keys()].sort();
    },
    getAvailableToolNames() {
      return [...entries.values()]
        .filter((entry) => checkAvailable(entry))
        .map((entry) => entry.name)
        .sort();
    },
    isToolAvailable(name) {
      const entry = this.getEntry(name);
      return entry ? checkAvailable(entry) : false;
    },
    getToolsetForTool(name) {
      return this.getEntry(name)?.toolset || '';
    },
    getDefinitions(toolNames, options: any = {}) {
      const requested = toolNames instanceof Set
        ? [...toolNames]
        : Array.isArray(toolNames) ? toolNames : this.getAllToolNames();
      const out = [];
      for (const name of requested.map((value) => String(value || '').trim()).filter(Boolean).sort()) {
        const entry = this.getEntry(name);
        if (!entry) continue;
        if (!checkAvailable(entry)) continue;
        let schema = cloneJson(entry.schema);
        if (typeof entry.dynamicSchemaOverrides === 'function') {
          try {
            schema = mergeSchema(schema, entry.dynamicSchemaOverrides(options));
          } catch {
            schema = cloneJson(entry.schema);
          }
        }
        out.push({ type: 'function', function: { ...schema, name: entry.name } });
      }
      return out;
    },
    getAvailableToolsets() {
      const grouped = {};
      for (const entry of entries.values()) {
        const toolset = entry.toolset;
        if (!grouped[toolset]) grouped[toolset] = { name: toolset, available: true, tools: [], requirements: [] };
        const available = checkAvailable(entry);
        grouped[toolset].available = grouped[toolset].available && available;
        if (entry.schemaError) grouped[toolset].requirements.push(`invalid_tool_schema:${entry.name}:${entry.schemaError}`);
        if (available) grouped[toolset].tools.push(entry.name);
      }
      return Object.values(grouped).sort((a: any, b: any) => a.name.localeCompare(b.name));
    },
    async execute(name, input, ctx: any = {}) {
      const entry = this.getEntry(name);
      if (!entry) throw new Error(`unknown_tool:${name}`);
      if (entry.schemaError) throw new Error(`invalid_tool_schema:${name}:${entry.schemaError}`);
      if (!checkAvailable(entry)) throw new Error(`tool_unavailable:${name}`);
      if (typeof entry.handler !== 'function') throw new Error(`tool_handler_missing:${name}`);
      const validation = validateToolArguments(name, entry.schema.parameters, input === undefined ? {} : input);
      if (!validation.ok) throw new Error(validation.error);
      return await entry.handler(input === undefined ? {} : input, ctx || {});
    }
  };
}

function registerToolMap(registry, tools, toolset, metadata: any = {}) {
  for (const [name, tool] of Object.entries(tools || {})) {
    const item: any = tool || {};
    registry.register({
      name,
      toolset: item.toolset || toolset,
      schema: item.spec,
      handler: item.execute,
      checkFn: item.checkFn,
      dynamicSchemaOverrides: item.dynamicSchemaOverrides,
      readOnly: item.readOnly ?? metadata.readOnly,
      interactive: item.interactive ?? metadata.interactive,
      mutates: item.mutates ?? metadata.mutates,
      pathArg: item.pathArg || metadata.pathArg,
      metadata: item.metadata || item.meta || metadata.metadata || null
    });
  }
}

module.exports = {
  createToolRegistry,
  createAgenticToolRegistry,
  compactText
};
