const crypto = require('node:crypto');
const { limitText } = require('./toolOutput');

const SECRET_KEY_RE = /(token|secret|password|passwd|api[_-]?key|bearer|credential|auth)/i;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const SECRET_ASSIGNMENT_RE = /\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|bearer|credential|auth)[A-Za-z0-9_.-]*\s*[:=]\s*)([^\s'",;]+)/gi;
const LONG_SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{12,}|[A-Za-z0-9+/_=-]{40,})\b/g;

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function redactValue(key, value) {
  const name = String(key || '');
  if (SECRET_KEY_RE.test(name)) return '[redacted]';
  const text = String(value == null ? '' : value);
  if (SECRET_KEY_RE.test(text)) return '[redacted]';
  return text.length > 240 ? `${text.slice(0, 237)}...` : text;
}

function redactObject(value) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const out = {};
  for (const [key, entry] of Object.entries(raw)) {
    out[key] = redactValue(key, entry);
  }
  return out;
}

function redactText(value) {
  return String(value || '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, '[redacted-email]')
    .replace(BEARER_RE, 'Bearer [redacted]')
    .replace(SECRET_ASSIGNMENT_RE, '$1[redacted]')
    .replace(LONG_SECRET_RE, '[redacted-secret]');
}

function compactError(err) {
  const text = String(err?.message || err || '').trim();
  const code = String(err?.code || err?.name || '').trim().toLowerCase();
  if (
    code.includes('abort')
    || code.includes('timeout')
    || /timed?\s*out|timeout|aborted|aborterror/i.test(text)
  ) {
    return 'mcp_tool_timeout';
  }
  const redacted = redactText(text);
  return redacted ? redacted.slice(0, 500) : 'mcp_error';
}

function safeToolPart(value, fallback = 'tool') {
  const text = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  return text || fallback;
}

function mcpProviderToolName(serverId, toolName, used = new Set()) {
  const serverPart = safeToolPart(serverId, 'server');
  const toolPart = safeToolPart(toolName, 'tool');
  const base = `mcp__${serverPart}__${toolPart}`.slice(0, 64).replace(/_+$/g, '');
  let name = base || 'mcp__server__tool';
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const hash = crypto.createHash('sha1').update(`${serverId}:${toolName}`).digest('hex').slice(0, 8);
  name = `${base.slice(0, Math.max(1, 55))}_${hash}`.replace(/_+$/g, '');
  let suffix = 2;
  while (used.has(name)) {
    const numbered = `${name.slice(0, Math.max(1, 61 - String(suffix).length))}_${suffix}`;
    if (!used.has(numbered)) {
      name = numbered;
      break;
    }
    suffix += 1;
  }
  used.add(name);
  return name;
}

function normalizeInputSchema(schema) {
  const raw = schema && typeof schema === 'object' && !Array.isArray(schema) ? schema : {};
  if (raw.type === 'object') {
    return {
      ...raw,
      properties: raw.properties && typeof raw.properties === 'object' ? raw.properties : {},
      additionalProperties: raw.additionalProperties === false ? false : raw.additionalProperties
    };
  }
  return {
    type: 'object',
    properties: {},
    additionalProperties: true
  };
}

function mcpToolReadOnly(tool: any = {}) {
  const annotations = tool.annotations && typeof tool.annotations === 'object' ? tool.annotations : {};
  const meta = tool._meta && typeof tool._meta === 'object' ? tool._meta : {};
  const schema = tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
  const readOnly = annotations.readOnlyHint === true
    || meta.readOnlyHint === true
    || meta.readOnly === true
    || schema.readOnly === true
    || schema['x-read-only'] === true;
  const destructive = annotations.destructiveHint === true
    || meta.destructiveHint === true
    || meta.destructive === true
    || schema.destructive === true
    || schema['x-destructive'] === true;
  return readOnly && !destructive;
}

function isMcpEnabled(agenticConfig: any = {}) {
  const mcp = agenticConfig?.mcp && typeof agenticConfig.mcp === 'object' ? agenticConfig.mcp : {};
  return mcp.enabled === true && asArray(mcp.servers).some((server: any) => server?.enabled === true);
}

function normalizeServerList(agenticConfig: any = {}) {
  const mcp = agenticConfig?.mcp && typeof agenticConfig.mcp === 'object' ? agenticConfig.mcp : {};
  return asArray(mcp.servers)
    .filter((server: any) => server && typeof server === 'object')
    .map((server: any) => {
      const discoveryTimeout = server.discoveryTimeoutMs ?? server.discovery_timeout_ms;
      return {
        ...server,
        id: String(server.id || '').trim(),
        title: String(server.title || server.id || '').trim(),
        type: String(server.type || 'stdio').trim().toLowerCase(),
        command: String(server.command || '').trim(),
        args: asArray(server.args).map(String),
        cwd: String(server.cwd || '').trim(),
        env: server.env && typeof server.env === 'object' && !Array.isArray(server.env) ? server.env : {},
        envFromHost: asArray(server.envFromHost || server.env_from_host).map(String).filter(Boolean),
        allowTools: asArray(server.allowTools || server.allow_tools).map(String).filter(Boolean),
        denyTools: asArray(server.denyTools || server.deny_tools).map(String).filter(Boolean),
        autoApproveReadOnly: server.autoApproveReadOnly === true || server.auto_approve_read_only === true,
        enabled: server.enabled === true,
        ...(discoveryTimeout == null || discoveryTimeout === '' ? {} : {
          discoveryTimeoutMs: clampInt(discoveryTimeout, 5000, 1000, 60000)
        })
      };
    })
    .filter((server) => server.id);
}

function toolAllowedByServer(server, toolName) {
  const name = String(toolName || '').trim();
  if (!name) return false;
  const deny = new Set(asArray(server.denyTools).map(String));
  if (deny.has(name)) return false;
  const allow = asArray(server.allowTools).map(String).filter(Boolean);
  if (!allow.length) return true;
  return new Set(allow).has(name);
}

function requestOptions(timeoutMs, signal) {
  return {
    timeout: timeoutMs,
    signal,
    resetTimeoutOnProgress: true,
    maxTotalTimeout: Math.max(timeoutMs, timeoutMs + 1000)
  };
}

function composeSignals(...values) {
  const signals = [...new Set(values.filter((value) => (
    value && typeof value.addEventListener === 'function' && typeof value.removeEventListener === 'function'
  )))];
  if (signals.length <= 1) {
    return { signal: signals[0] || null, cleanup: () => {} };
  }
  const controller = new AbortController();
  const listeners = new Map();
  const cleanup = () => {
    for (const [signal, listener] of listeners) signal.removeEventListener('abort', listener);
    listeners.clear();
  };
  const abortFrom = (signal) => {
    if (!controller.signal.aborted) controller.abort(signal.reason);
    cleanup();
  };
  for (const signal of signals) {
    if (signal.aborted) {
      abortFrom(signal);
      break;
    }
    const listener = () => abortFrom(signal);
    listeners.set(signal, listener);
    signal.addEventListener('abort', listener, { once: true });
  }
  return { signal: controller.signal, cleanup };
}

function signalError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const err: any = new Error(String(signal?.reason || 'mcp_operation_aborted'));
  err.name = 'AbortError';
  return err;
}

async function waitWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) throw signalError(signal);
  let listener;
  const aborted = new Promise((_, reject) => {
    listener = () => reject(signalError(signal));
    signal.addEventListener('abort', listener, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', listener);
  }
}

async function withOperationSignal(managerOptions, operationOptions, invoke) {
  const composed = composeSignals(managerOptions?.signal, operationOptions?.signal);
  try {
    return await invoke(composed.signal);
  } finally {
    composed.cleanup();
  }
}

function createSdk() {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const {
    StdioClientTransport,
    getDefaultEnvironment
  } = require('@modelcontextprotocol/sdk/client/stdio.js');
  return { Client, StdioClientTransport, getDefaultEnvironment };
}

function makeCloseOnce(transport) {
  if (!transport || typeof transport.close !== 'function') return transport;
  const close = transport.close.bind(transport);
  let closePromise = null;
  transport.close = () => {
    if (!closePromise) closePromise = Promise.resolve().then(() => close());
    return closePromise;
  };
  return transport;
}

async function closeConnection(row) {
  try {
    await row?.client?.close?.();
  } catch {
    // Continue to the transport fallback when the client cleanup fails.
  }
  try {
    await row?.transport?.close?.();
  } catch {
    // Best-effort transport shutdown.
  }
}

class AgenticMcpManager {
  options: any;
  agenticConfig: any;
  mcpConfig: any;
  servers: any[];
  clients: Map<string, any>;
  connecting: Map<string, Promise<any>>;
  connectionAttempts: Set<any>;
  discoveryCache: Map<string, any>;
  stderrBuffers: Map<string, string>;
  connectionController: AbortController;
  closed: boolean;
  closePromise: Promise<void> | null;

  constructor(options: any = {}) {
    this.options = options;
    this.agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
    this.mcpConfig = this.agenticConfig.mcp && typeof this.agenticConfig.mcp === 'object' ? this.agenticConfig.mcp : {};
    this.servers = normalizeServerList(this.agenticConfig);
    this.clients = new Map();
    this.connecting = new Map();
    this.connectionAttempts = new Set();
    this.discoveryCache = new Map();
    this.stderrBuffers = new Map();
    this.connectionController = new AbortController();
    this.closed = false;
    this.closePromise = null;
  }

  enabled() {
    return this.mcpConfig.enabled === true;
  }

  discoveryTimeoutMs(server: any = null) {
    const serverValue = server?.discoveryTimeoutMs ?? server?.discovery_timeout_ms;
    if (serverValue != null && serverValue !== '') {
      return clampInt(serverValue, 5000, 1000, 60000);
    }
    return clampInt(this.mcpConfig.discoveryTimeoutMs || this.mcpConfig.discovery_timeout_ms, 5000, 1000, 60000);
  }

  callTimeoutMs() {
    return clampInt(this.mcpConfig.callTimeoutMs || this.mcpConfig.call_timeout_ms, 300000, 1000, 1800000);
  }

  cacheTtlMs() {
    return clampInt(this.mcpConfig.cacheTtlMs || this.mcpConfig.cache_ttl_ms, 30000, 1000, 300000);
  }

  getServer(serverId) {
    const id = String(serverId || '').trim();
    return this.servers.find((server) => server.id === id) || null;
  }

  buildEnv(server) {
    const { getDefaultEnvironment } = createSdk();
    const env = {
      ...getDefaultEnvironment()
    };
    for (const key of asArray(server.envFromHost)) {
      if (Object.prototype.hasOwnProperty.call(process.env, key)) {
        env[key] = String(process.env[key] || '');
      }
    }
    for (const [key, value] of Object.entries(server.env || {})) {
      env[key] = String(value == null ? '' : value);
    }
    return env;
  }

  async waitForConnection(promise, operationSignal: any = null) {
    const caller = composeSignals(
      this.options.signal,
      this.connectionController.signal,
      operationSignal
    );
    try {
      return await waitWithSignal(promise, caller.signal);
    } finally {
      caller.cleanup();
    }
  }

  async connectServer(server, options: any = {}) {
    if (this.closed) throw new Error('mcp_manager_closed');
    if (!this.enabled()) throw new Error('mcp_disabled');
    if (!server) throw new Error('mcp_server_not_found');
    if (server.enabled !== true) throw new Error(`mcp_server_disabled:${server.id}`);
    if (server.type !== 'stdio') throw new Error(`mcp_transport_unsupported:${server.type}`);
    if (!server.command) throw new Error(`mcp_command_required:${server.id}`);
    const existing = this.clients.get(server.id);
    if (existing?.client) return this.waitForConnection(Promise.resolve(existing), options.signal);

    const inFlight = this.connecting.get(server.id);
    if (inFlight) return this.waitForConnection(inFlight, options.signal);

    const lifecycle = composeSignals(this.options.signal, this.connectionController.signal);
    const connectionPromise = this.openConnection(server, lifecycle.signal);
    this.connecting.set(server.id, connectionPromise);
    connectionPromise.finally(() => {
      lifecycle.cleanup();
      if (this.connecting.get(server.id) === connectionPromise) {
        this.connecting.delete(server.id);
      }
    }).catch(() => {});
    return this.waitForConnection(connectionPromise, options.signal);
  }

  async openConnection(server, signal: any = null) {
    const { Client, StdioClientTransport } = createSdk();
    const client = new Client({ name: 'localrag-agentic', version: '1.0.0' });
    const transport = makeCloseOnce(new StdioClientTransport({
      command: server.command,
      args: asArray(server.args).map(String),
      cwd: server.cwd || undefined,
      env: this.buildEnv(server),
      stderr: 'pipe'
    }));
    const row = { client, transport, server, connectedAt: '' };
    this.connectionAttempts.add(row);
    transport.stderr?.on?.('data', (chunk) => {
      const previous = this.stderrBuffers.get(server.id) || '';
      const next = `${previous}${String(chunk || '')}`.slice(-8000);
      this.stderrBuffers.set(server.id, next);
      if (typeof this.options.onEvent === 'function') {
        this.options.onEvent({
          type: 'tool_delta',
          tool: `mcp:${server.id}`,
          output: {
            stream: 'stderr',
            text: limitText(redactText(next), { maxBytes: 2000, maxLines: 60, maxLineLength: 500 })
          }
        });
      }
    });
    try {
      await client.connect(transport, requestOptions(this.discoveryTimeoutMs(server), signal));
      if (this.closed) throw new Error('mcp_manager_closed');
      row.connectedAt = new Date().toISOString();
      this.clients.set(server.id, row);
      return row;
    } catch (err) {
      await closeConnection(row);
      this.connectionAttempts.delete(row);
      if (this.closed) throw new Error('mcp_manager_closed');
      throw new Error(`mcp_connect_failed:${server.id}:${compactError(err)}`);
    }
  }

  async listPaged(method, caller, server, key, timeoutMs, options: any = {}) {
    return withOperationSignal(this.options, options, async (signal) => {
      const rows = [];
      let cursor = undefined;
      for (let page = 0; page < 50; page += 1) {
        const result = await caller({ cursor }, requestOptions(timeoutMs, signal));
        rows.push(...asArray(result?.[key]));
        cursor = result?.nextCursor;
        if (!cursor) break;
      }
      return rows;
    });
  }

  async discoverServer(serverId, options: any = {}) {
    const server = typeof serverId === 'object' ? serverId : this.getServer(serverId);
    if (!server) throw new Error(`mcp_server_not_found:${serverId}`);
    if (!this.enabled()) {
      return this.discoveryForUnavailable(server, 'mcp_disabled');
    }
    if (server.enabled !== true) {
      return this.discoveryForUnavailable(server, `mcp_server_disabled:${server.id}`);
    }
    const cached = this.discoveryCache.get(server.id);
    if (!options.force && cached && Date.now() - cached.at < this.cacheTtlMs()) return cached.discovery;

    const startedAt = Date.now();
    try {
      const connection = await this.connectServer(server, options);
      const client = connection.client;
      const caps = client.getServerCapabilities?.() || {};
      const timeoutMs = this.discoveryTimeoutMs(server);
      let tools = [];
      let resources = [];
      let resourceTemplates = [];
      let prompts = [];

      if (caps.tools || options.probeAll === true) {
        try {
          tools = await this.listPaged('tools/list', (params, opts) => client.listTools(params, opts), server, 'tools', timeoutMs, options);
        } catch (err) {
          if (options.probeAll === true) throw err;
        }
      }
      if (caps.resources || options.probeAll === true) {
        try {
          resources = await this.listPaged('resources/list', (params, opts) => client.listResources(params, opts), server, 'resources', timeoutMs, options);
        } catch {
          resources = [];
        }
        try {
          resourceTemplates = await this.listPaged('resources/templates/list', (params, opts) => client.listResourceTemplates(params, opts), server, 'resourceTemplates', timeoutMs, options);
        } catch {
          resourceTemplates = [];
        }
      }
      if (caps.prompts || options.probeAll === true) {
        try {
          prompts = await this.listPaged('prompts/list', (params, opts) => client.listPrompts(params, opts), server, 'prompts', timeoutMs, options);
        } catch {
          prompts = [];
        }
      }

      const discovery = {
        ok: true,
        available: true,
        server: this.publicServer(server),
        capabilities: caps,
        serverVersion: client.getServerVersion?.() || null,
        instructions: client.getInstructions?.() || '',
        tools: tools.filter((tool) => toolAllowedByServer(server, tool?.name)),
        resources,
        resourceTemplates,
        prompts,
        stderr: this.redactedStderr(server.id),
        durationMs: Date.now() - startedAt,
        error: ''
      };
      this.discoveryCache.set(server.id, { at: Date.now(), discovery });
      return discovery;
    } catch (err) {
      const discovery = this.discoveryForUnavailable(server, `mcp_discovery_failed:${server.id}:${compactError(err)}`);
      this.discoveryCache.set(server.id, { at: Date.now(), discovery });
      return discovery;
    }
  }

  discoveryForUnavailable(server, error) {
    return {
      ok: false,
      available: false,
      server: this.publicServer(server),
      capabilities: {},
      serverVersion: null,
      instructions: '',
      tools: [],
      resources: [],
      resourceTemplates: [],
      prompts: [],
      stderr: this.redactedStderr(server?.id || ''),
      durationMs: 0,
      error: String(error || 'mcp_unavailable')
    };
  }

  async discoverAll(options: any = {}) {
    const rows = [];
    for (const server of this.servers) {
      rows.push(await this.discoverServer(server, options));
    }
    return rows;
  }

  async status(options: any = {}) {
    const discoveries = await this.discoverAll(options);
    return {
      ok: true,
      enabled: this.enabled(),
      servers: discoveries.map((discovery) => ({
        ...discovery.server,
        available: discovery.available === true,
        serverVersion: discovery.serverVersion || null,
        tools: discovery.tools.length,
        resources: discovery.resources.length,
        resourceTemplates: discovery.resourceTemplates.length,
        prompts: discovery.prompts.length,
        error: discovery.error || '',
        stderr: discovery.stderr || ''
      }))
    };
  }

  publicServer(server) {
    return {
      id: String(server?.id || ''),
      title: String(server?.title || server?.id || ''),
      enabled: server?.enabled === true,
      type: String(server?.type || 'stdio'),
      command: String(server?.command || ''),
      args: asArray(server?.args).map((arg) => redactValue('arg', arg)),
      cwd: String(server?.cwd || ''),
      env: redactObject(server?.env || {}),
      envFromHost: asArray(server?.envFromHost || server?.env_from_host).map(String),
      allowTools: asArray(server?.allowTools || server?.allow_tools).map(String),
      denyTools: asArray(server?.denyTools || server?.deny_tools).map(String),
      autoApproveReadOnly: server?.autoApproveReadOnly === true || server?.auto_approve_read_only === true,
      discoveryTimeoutMs: Number(server?.discoveryTimeoutMs || server?.discovery_timeout_ms || 0)
    };
  }

  redactedStderr(serverId) {
    const text = this.stderrBuffers.get(String(serverId || '')) || '';
    if (!text) return '';
    return limitText(redactText(text), {
      maxBytes: 3000,
      maxLines: 80,
      maxLineLength: 500
    });
  }

  async callTool(serverId, toolName, args: any = {}, options: any = {}) {
    const server = this.getServer(serverId);
    if (!server) throw new Error(`mcp_server_not_found:${serverId}`);
    if (!toolAllowedByServer(server, toolName)) throw new Error(`mcp_tool_not_allowed:${server.id}:${toolName}`);
    const connection = await this.connectServer(server, options);
    try {
      const result = await withOperationSignal(this.options, options, (signal) => connection.client.callTool(
        { name: String(toolName || ''), arguments: args && typeof args === 'object' ? args : {} },
        undefined,
        requestOptions(this.callTimeoutMs(), signal)
      ));
      return {
        ok: result?.isError !== true,
        serverId: server.id,
        toolName: String(toolName || ''),
        content: asArray(result?.content),
        structuredContent: result?.structuredContent || {},
        isError: result?.isError === true,
        storedToolResult: false,
        resultId: '',
        _meta: result?._meta || {}
      };
    } catch (err) {
      return {
        ok: false,
        serverId: server.id,
        toolName: String(toolName || ''),
        error: compactError(err)
      };
    }
  }

  async readResource(serverId, uri, options: any = {}) {
    const server = this.getServer(serverId);
    if (!server) throw new Error(`mcp_server_not_found:${serverId}`);
    const connection = await this.connectServer(server, options);
    try {
      const result = await withOperationSignal(this.options, options, (signal) => connection.client.readResource(
        { uri: String(uri || '') },
        requestOptions(this.callTimeoutMs(), signal)
      ));
      return {
        ok: true,
        serverId: server.id,
        uri: String(uri || ''),
        contents: asArray(result?.contents),
        storedToolResult: false,
        resultId: '',
        _meta: result?._meta || {}
      };
    } catch (err) {
      return {
        ok: false,
        serverId: server.id,
        uri: String(uri || ''),
        error: compactError(err)
      };
    }
  }

  async getPrompt(serverId, name, args: any = {}, options: any = {}) {
    const server = this.getServer(serverId);
    if (!server) throw new Error(`mcp_server_not_found:${serverId}`);
    const connection = await this.connectServer(server, options);
    try {
      const result = await withOperationSignal(this.options, options, (signal) => connection.client.getPrompt(
        { name: String(name || ''), arguments: args && typeof args === 'object' ? args : {} },
        requestOptions(this.callTimeoutMs(), signal)
      ));
      return {
        ok: true,
        serverId: server.id,
        name: String(name || ''),
        description: result?.description || '',
        messages: asArray(result?.messages),
        storedToolResult: false,
        resultId: '',
        _meta: result?._meta || {}
      };
    } catch (err) {
      return {
        ok: false,
        serverId: server.id,
        name: String(name || ''),
        error: compactError(err)
      };
    }
  }

  async close() {
    if (this.closePromise) return this.closePromise;
    this.closed = true;
    this.connectionController.abort('mcp_manager_closed');
    this.closePromise = (async () => {
      const pending = [...this.connecting.values()];
      const rows = new Set([...this.connectionAttempts, ...this.clients.values()]);
      this.clients.clear();
      await Promise.all([...rows].map((row) => closeConnection(row)));
      await Promise.allSettled(pending);

      const remaining = new Set([...this.connectionAttempts, ...this.clients.values()]);
      this.clients.clear();
      await Promise.all([...remaining].map((row) => closeConnection(row)));
      this.connectionAttempts.clear();
      this.connecting.clear();
    })();
    return this.closePromise;
  }
}

function createMcpManager(options: any = {}) {
  return new AgenticMcpManager(options);
}

async function getMcpStatus(options: any = {}) {
  const manager = createMcpManager(options);
  try {
    return await manager.status(options);
  } finally {
    await manager.close();
  }
}

async function testMcpServer(options: any = {}) {
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
  const server = options.server && typeof options.server === 'object'
    ? options.server
    : normalizeServerList(agenticConfig).find((row) => row.id === String(options.serverId || '').trim());
  if (!server) {
    const id = String(options.serverId || '').trim();
    return {
      ok: false,
      server: { id, title: id, enabled: false, type: 'stdio' },
      serverVersion: null,
      tools: 0,
      resources: 0,
      resourceTemplates: 0,
      prompts: 0,
      error: `mcp_server_not_found:${id}`,
      stderr: ''
    };
  }
  const manager = createMcpManager({
    ...options,
    agenticConfig: {
      ...agenticConfig,
      mcp: {
        ...(agenticConfig.mcp || {}),
        enabled: true,
        servers: server ? [{ ...server, enabled: true }] : []
      }
    }
  });
  try {
    const discovery = await manager.discoverServer(server?.id || options.serverId, { force: true, probeAll: true });
    return {
      ok: discovery.available === true,
      server: discovery.server,
      serverVersion: discovery.serverVersion || null,
      tools: discovery.tools.length,
      resources: discovery.resources.length,
      resourceTemplates: discovery.resourceTemplates.length,
      prompts: discovery.prompts.length,
      error: discovery.error || '',
      stderr: discovery.stderr || ''
    };
  } finally {
    await manager.close();
  }
}

module.exports = {
  AgenticMcpManager,
  createMcpManager,
  getMcpStatus,
  isMcpEnabled,
  mcpProviderToolName,
  mcpToolReadOnly,
  normalizeInputSchema,
  normalizeServerList,
  redactText,
  testMcpServer,
  toolAllowedByServer
};
