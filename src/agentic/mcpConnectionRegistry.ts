const crypto = require('node:crypto');
const {
  createMcpManager,
  normalizeServerList,
  redactText,
  toolAllowedByServer
} = require('./mcpManager');

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function compactError(err, fallback = 'mcp_registry_failed') {
  const raw = err?.message || err?.code || err || fallback;
  return redactText(String(raw)).replace(/\s+/g, ' ').trim().slice(0, 500) || fallback;
}

function connectionFailure(value) {
  return /transport|connection|disconnected|closed|econn|broken pipe/i.test(String(value || ''));
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const key of Object.keys(value).sort()) result[key] = canonicalValue(value[key]);
  return result;
}

function serverFingerprint(mcpConfig: any = {}, server: any = {}) {
  const effective = canonicalValue({
    command: String(server.command || ''),
    args: asArray(server.args).map(String),
    cwd: String(server.cwd || ''),
    env: asObject(server.env),
    envFromHost: asArray(server.envFromHost).map(String).sort(),
    allowTools: asArray(server.allowTools).map(String).sort(),
    denyTools: asArray(server.denyTools).map(String).sort(),
    autoApproveReadOnly: server.autoApproveReadOnly === true,
    discoveryTimeoutMs: Number(server.discoveryTimeoutMs || mcpConfig.discoveryTimeoutMs || 0),
    callTimeoutMs: Number(mcpConfig.callTimeoutMs || 0),
    cacheTtlMs: Number(mcpConfig.cacheTtlMs || 0)
  });
  return crypto.createHash('sha256').update(JSON.stringify(effective)).digest('hex');
}

function publicServer(server: any = {}) {
  return {
    id: String(server.id || ''),
    title: String(server.title || server.id || ''),
    enabled: server.enabled === true,
    type: String(server.type || 'stdio')
  };
}

function processTrace(entry, overrides: any = {}) {
  return {
    connection_reused: overrides.connectionReused === true,
    wait_ms: Math.max(0, Number(overrides.waitMs || 0)),
    discovery_ms: Math.max(0, Number(overrides.discoveryMs || 0)),
    tool_ms: Math.max(0, Number(overrides.toolMs || 0)),
    restart_count: Math.max(0, Number(entry?.restartCount || 0))
  };
}

function withProcessTrace(result, trace) {
  return result && typeof result === 'object'
    ? { ...result, _mcpProcessTrace: trace }
    : result;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function boundedRecoveryMs(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.floor(parsed))) : fallback;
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

function createMcpConnectionRegistry(dependencies: any = {}) {
  const managerFactory = dependencies.managerFactory || createMcpManager;
  const emit = typeof dependencies.onEvent === 'function' ? dependencies.onEvent : () => {};
  let agenticConfig: any = {};
  let mcpConfig: any = {};
  let configuredServers: any[] = [];
  let entries: Map<string, any> = new Map();
  let generation = 0;
  let closed = false;
  let closePromise = null;
  const recoveryTasks = new Set<Promise<any>>();

  function createEntry(server, fingerprint, previous: any = null) {
    const scopedConfig = {
      ...agenticConfig,
      mcp: {
        ...mcpConfig,
        enabled: true,
        servers: [{ ...server, enabled: true }]
      }
    };
    const entry: any = {
      server,
      fingerprint,
      manager: null,
      discovery: null,
      warmPromise: null,
      state: 'starting',
      generation,
      restartCount: previous ? Number(previous.restartCount || 0) + 1 : 0,
      lastDiscoveryMs: 0,
      lastCallMs: 0,
      lastWaitMs: 0,
      lastConnectionReused: false,
      lastError: ''
    };
    entry.manager = managerFactory({
      agenticConfig: scopedConfig,
      onEvent: (event) => emit({ ...asObject(event), serverId: server.id })
    });
    return entry;
  }

  async function closeEntry(entry) {
    if (!entry || entry.state === 'stopping' || entry.state === 'disabled') return;
    entry.state = 'stopping';
    try {
      await entry.manager?.close?.();
    } catch (err) {
      entry.lastError = compactError(err, 'mcp_server_close_failed');
    } finally {
      entry.state = 'disabled';
      entry.discovery = null;
      entry.warmPromise = null;
    }
  }

  async function configure(nextAgenticConfig: any = {}, options: any = {}) {
    if (closed) throw new Error('mcp_registry_closed');
    agenticConfig = asObject(nextAgenticConfig);
    mcpConfig = asObject(agenticConfig.mcp);
    configuredServers = normalizeServerList(agenticConfig);
    generation += 1;
    const forceServerIds = new Set(asArray(options.forceServerIds).map(String));
    const desired = new Map();
    if (mcpConfig.enabled === true) {
      for (const server of configuredServers) {
        if (server.enabled === true) desired.set(server.id, server);
      }
    }

    const previousEntries = entries;
    const nextEntries = new Map();
    const closing = [];
    for (const [serverId, server] of desired) {
      const fingerprint = serverFingerprint(mcpConfig, server);
      const previous = previousEntries.get(serverId);
      if (previous && previous.fingerprint === fingerprint && !forceServerIds.has(serverId)) {
        previous.server = server;
        previous.generation = generation;
        nextEntries.set(serverId, previous);
        continue;
      }
      nextEntries.set(serverId, createEntry(server, fingerprint, previous));
      if (previous) closing.push(closeEntry(previous));
    }
    for (const [serverId, previous] of previousEntries) {
      if (!desired.has(serverId)) closing.push(closeEntry(previous));
    }
    entries = nextEntries;
    await Promise.all(closing);
    return status();
  }

  function getEntry(serverId) {
    if (closed) throw new Error('mcp_registry_closed');
    const id = String(serverId || '').trim();
    const entry = entries.get(id);
    if (entry) return entry;
    const configured = configuredServers.find((server) => server.id === id);
    if (configured?.enabled !== true || mcpConfig.enabled !== true) throw new Error(`mcp_server_disabled:${id}`);
    throw new Error(`mcp_server_not_found:${id}`);
  }

  async function replaceFailedEntry(entry) {
    if (entry.state !== 'failed') return entry;
    const current = entries.get(entry.server.id);
    if (current !== entry) return current || entry;
    const replacement = createEntry(entry.server, entry.fingerprint, entry);
    entries.set(entry.server.id, replacement);
    await closeEntry(entry);
    return replacement;
  }

  async function ensureWarm(entry, options: any = {}) {
    if (options.signal?.aborted) throw signalError(options.signal);
    entry = await replaceFailedEntry(entry);
    if (entry.discovery?.available === true && options.force !== true) {
      entry.lastConnectionReused = true;
      entry.lastWaitMs = 0;
      return withProcessTrace(entry.discovery, processTrace(entry, {
        connectionReused: true,
        waitMs: 0,
        discoveryMs: 0
      }));
    }
    if (entry.warmPromise) return waitWithSignal(entry.warmPromise, options.signal);
    const startedAt = Date.now();
    const connectionReused = entry.state === 'ready' && Boolean(entry.discovery);
    entry.state = 'starting';
    const warmPromise = Promise.resolve()
      .then(() => entry.manager.discoverServer(entry.server.id, {
        force: options.force === true,
        probeAll: options.probeAll === true
      }))
      .then((discovery) => {
        entry.lastDiscoveryMs = Math.max(0, Number(discovery?.durationMs || Date.now() - startedAt));
        entry.lastWaitMs = Date.now() - startedAt;
        entry.lastConnectionReused = connectionReused;
        entry.discovery = discovery;
        if (discovery?.available === true) {
          entry.state = 'ready';
          entry.lastError = '';
        } else {
          entry.state = 'failed';
          entry.lastError = compactError(discovery?.error, 'mcp_discovery_failed');
        }
        return withProcessTrace(discovery, processTrace(entry, {
          connectionReused,
          waitMs: entry.lastWaitMs,
          discoveryMs: entry.lastDiscoveryMs
        }));
      }, (err) => {
        entry.lastDiscoveryMs = Date.now() - startedAt;
        entry.lastWaitMs = entry.lastDiscoveryMs;
        entry.state = 'failed';
        entry.lastError = compactError(err, 'mcp_discovery_failed');
        throw new Error(entry.lastError);
      })
      .finally(() => {
        if (entry.warmPromise === warmPromise) entry.warmPromise = null;
      });
    entry.warmPromise = warmPromise;
    return waitWithSignal(warmPromise, options.signal);
  }

  async function discoverServer(serverId, options: any = {}) {
    const entry = getEntry(serverId);
    return ensureWarm(entry, options);
  }

  async function scheduleServerRecovery(serverId, options: any = {}) {
    const id = String(serverId || '').trim();
    const captured = getEntry(id);
    const graceMs = boundedRecoveryMs(options.graceMs, 100, 0, 1000);
    const probeTimeoutMs = boundedRecoveryMs(options.probeTimeoutMs, 100, 10, 1000);
    const task = (async () => {
      if (graceMs) await delay(graceMs);
      if (closed || entries.get(id) !== captured) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort('mcp_recovery_probe_timeout'), probeTimeoutMs);
      let healthy = false;
      try {
        const discovery = await captured.manager.discoverServer(id, {
          force: true,
          probeAll: false,
          signal: controller.signal
        });
        healthy = discovery?.available === true;
      } catch {
        healthy = false;
      } finally {
        clearTimeout(timer);
      }
      if (healthy || closed || entries.get(id) !== captured) return;
      const replacement = createEntry(captured.server, captured.fingerprint, captured);
      entries.set(id, replacement);
      await closeEntry(captured);
      if (options.warm !== false && !closed && entries.get(id) === replacement) {
        await ensureWarm(replacement).catch(() => {});
      }
    })();
    recoveryTasks.add(task);
    task.finally(() => recoveryTasks.delete(task)).catch(() => {});
    return { ok: true, scheduled: true, serverId: id, graceMs, probeTimeoutMs };
  }

  async function discoverAll(options: any = {}) {
    return Promise.all([...entries.values()].map((entry) => ensureWarm(entry, options)));
  }

  async function warm(options: any = {}) {
    await discoverAll(options);
    return status();
  }

  async function operation(serverId, options, invoke) {
    const entry = getEntry(serverId);
    const waitStartedAt = Date.now();
    const discovery = await ensureWarm(entry, { signal: options.signal });
    const readyEntry = getEntry(serverId);
    readyEntry.lastWaitMs = Date.now() - waitStartedAt;
    if (discovery?.available !== true) throw new Error(readyEntry.lastError || `mcp_server_unavailable:${serverId}`);
    const callStartedAt = Date.now();
    try {
      const result = await invoke(readyEntry, options);
      readyEntry.lastCallMs = Date.now() - callStartedAt;
      readyEntry.lastError = result?.ok === false ? compactError(result.error, 'mcp_operation_failed') : '';
      if (result?.ok === false && connectionFailure(result.error)) {
        readyEntry.state = 'failed';
        readyEntry.discovery = null;
      }
      return withProcessTrace(result, processTrace(readyEntry, {
        connectionReused: discovery?._mcpProcessTrace?.connection_reused === true,
        waitMs: readyEntry.lastWaitMs,
        discoveryMs: Number(discovery?._mcpProcessTrace?.discovery_ms || 0),
        toolMs: readyEntry.lastCallMs
      }));
    } catch (err) {
      readyEntry.lastCallMs = Date.now() - callStartedAt;
      readyEntry.lastError = compactError(err, 'mcp_operation_failed');
      if (!options.signal?.aborted) {
        readyEntry.state = 'failed';
        readyEntry.discovery = null;
      }
      throw new Error(readyEntry.lastError);
    }
  }

  async function callTool(serverId, toolName, args: any = {}, options: any = {}) {
    const entry = getEntry(serverId);
    if (!toolAllowedByServer(entry.server, toolName)) {
      throw new Error(`mcp_tool_not_allowed:${entry.server.id}:${String(toolName || '')}`);
    }
    return operation(serverId, options, (readyEntry, callOptions) => (
      readyEntry.manager.callTool(serverId, toolName, args, callOptions)
    ));
  }

  async function readResource(serverId, uri, options: any = {}) {
    return operation(serverId, options, (entry, callOptions) => (
      entry.manager.readResource(serverId, uri, callOptions)
    ));
  }

  async function getPrompt(serverId, name, args: any = {}, options: any = {}) {
    return operation(serverId, options, (entry, callOptions) => (
      entry.manager.getPrompt(serverId, name, args, callOptions)
    ));
  }

  function status() {
    const active = entries;
    return {
      ok: true,
      enabled: mcpConfig.enabled === true,
      generation,
      servers: configuredServers.map((server) => {
        const entry = active.get(server.id);
        return {
          ...publicServer(server),
          state: entry?.state || 'disabled',
          warm: entry?.state === 'ready' && entry?.discovery?.available === true,
          fingerprint: entry?.fingerprint || serverFingerprint(mcpConfig, server),
          available: entry?.discovery?.available === true,
          serverVersion: entry?.discovery?.serverVersion || null,
          tools: asArray(entry?.discovery?.tools).length,
          resources: asArray(entry?.discovery?.resources).length,
          resourceTemplates: asArray(entry?.discovery?.resourceTemplates).length,
          prompts: asArray(entry?.discovery?.prompts).length,
          lastDiscoveryMs: Number(entry?.lastDiscoveryMs || 0),
          lastCallMs: Number(entry?.lastCallMs || 0),
          lastWaitMs: Number(entry?.lastWaitMs || 0),
          connectionReused: entry?.lastConnectionReused === true,
          restartCount: Number(entry?.restartCount || 0),
          lastError: compactError(entry?.lastError || '', '')
        };
      })
    };
  }

  async function close() {
    if (closePromise) return closePromise;
    closed = true;
    const active = [...entries.values()];
    entries = new Map();
    closePromise = Promise.all(active.map(closeEntry))
      .then(() => Promise.allSettled([...recoveryTasks]))
      .then(() => undefined);
    return closePromise;
  }

  return {
    configure,
    warm,
    discoverServer,
    scheduleServerRecovery,
    discoverAll,
    status,
    callTool,
    readResource,
    getPrompt,
    close
  };
}

module.exports = {
  createMcpConnectionRegistry,
  serverFingerprint
};
