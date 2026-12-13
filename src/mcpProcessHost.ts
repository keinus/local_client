const path = require('node:path');
const { startUtilityProcess } = require('./utilityProcessLauncher');
const { parentMessage, rpcError } = require('./mcpProcessProtocol');

const DEFAULT_READY_TIMEOUT_MS = 10000;
const DEFAULT_REQUEST_TIMEOUT_MS = 300000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10000;

function positiveTimeout(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.floor(parsed));
}

function errorFromRpc(error, fallback = 'mcp_process_failed') {
  const normalized = rpcError(error, fallback);
  const err: any = new Error(`${normalized.code}:${normalized.message}`);
  err.code = normalized.code;
  return err;
}

function createMcpProcessHost(dependencies: any = {}) {
  const startProcess = dependencies.startProcess || (() => startUtilityProcess({
    modulePath: path.join(__dirname, 'workers', 'mcpProcess.js'),
    serviceName: 'PrivateArchive MCP Manager'
  }));
  const readyTimeoutMs = positiveTimeout(dependencies.readyTimeoutMs, DEFAULT_READY_TIMEOUT_MS);
  const requestTimeoutMs = positiveTimeout(dependencies.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
  const shutdownTimeoutMs = positiveTimeout(dependencies.shutdownTimeoutMs, DEFAULT_SHUTDOWN_TIMEOUT_MS);
  const pending = new Map();
  const scopes = new Map();

  let state = 'running';
  let processState: any = null;
  let processStarts = 0;
  let requestSeq = 0;
  let scopeSeq = 0;
  let configurationRevision = 0;
  let startupDeferred = false;
  let latestAgenticConfig: any = {};
  let configurationQueue = Promise.resolve();
  let lastServerStatus: any = null;
  let lastError = '';
  let closePromise = null;

  function recordError(error) {
    lastError = rpcError(error, 'mcp_process_host_failed').message;
    return lastError;
  }

  function postMessage(child, message) {
    try {
      child?.postMessage?.(message);
      return true;
    } catch (err) {
      recordError(err);
      return false;
    }
  }

  function finishPending(row, error: any = null, result: any = null) {
    if (!row || pending.get(row.requestId) !== row) return false;
    pending.delete(row.requestId);
    clearTimeout(row.timer);
    row.signal?.removeEventListener?.('abort', row.onAbort);
    if (error) row.reject(error);
    else row.resolve(result);
    return true;
  }

  function rejectProcessPending(current, error) {
    for (const row of [...pending.values()]) {
      if (row.processState === current) finishPending(row, error);
    }
  }

  function rejectReady(current, error) {
    if (!current || current.readySettled) return;
    current.readySettled = true;
    clearTimeout(current.readyTimer);
    current.rejectReady(error);
  }

  function resolveReady(current) {
    if (!current || current.readySettled) return;
    current.readySettled = true;
    current.ready = true;
    clearTimeout(current.readyTimer);
    current.resolveReady(current);
  }

  function handleMessage(current, rawMessage) {
    const message = parentMessage(rawMessage);
    if (!message || typeof message !== 'object') return;
    if (message.type === 'ready') {
      current.pid = Number(message.pid || current.child?.pid || 0);
      resolveReady(current);
      return;
    }
    if (message.type === 'event') {
      const scope = scopes.get(String(message.scopeId || ''));
      if (scope && !scope.closed && typeof scope.onEvent === 'function') scope.onEvent(message.event || {});
      return;
    }
    if (message.type === 'shutdown-complete') current.shutdownComplete = true;
    const requestId = String(message.requestId || '');
    const row = pending.get(requestId);
    if (!row) return;
    if (message.type === 'error') {
      finishPending(row, errorFromRpc(message.error));
      return;
    }
    if (row.expectedTypes.has(String(message.type || ''))) {
      if (message.status) lastServerStatus = message.status;
      if (message.result?.servers) lastServerStatus = message.result;
      finishPending(row, null, message.result ?? message.status ?? message);
    }
  }

  function handleExit(current, code, signal) {
    current.exited = true;
    current.exitCode = code == null ? null : Number(code);
    current.exitSignal = String(signal || '');
    const error = new Error(`mcp_process_exited:${code == null ? signal || 'unknown' : code}`);
    if (!current.ready) rejectReady(current, error);
    rejectProcessPending(current, error);
    if (processState === current) processState = null;
    if (state === 'running' && Number(code || 0) !== 0) recordError(error);
  }

  async function ensureReadyProcess() {
    if (state !== 'running') throw new Error('mcp_process_host_stopping');
    if (processState?.ready && !processState.exited) return processState;
    if (processState?.readyPromise && !processState.exited) return processState.readyPromise;

    let child;
    try {
      child = startProcess();
    } catch (err) {
      throw errorFromRpc(err, 'mcp_process_start_failed');
    }
    processStarts += 1;
    const current: any = {
      child,
      pid: Number(child?.pid || 0),
      ready: false,
      readySettled: false,
      readyTimer: null,
      readyPromise: null,
      resolveReady: null,
      rejectReady: null,
      exited: false,
      exitCode: null,
      exitSignal: '',
      configuredRevision: 0,
      shutdownComplete: false
    };
    current.readyPromise = new Promise((resolve, reject) => {
      current.resolveReady = resolve;
      current.rejectReady = reject;
    });
    processState = current;
    child.on?.('message', (message) => handleMessage(current, message));
    child.on?.('error', (err) => {
      if (!current.ready) rejectReady(current, err);
      rejectProcessPending(current, err);
      recordError(err);
    });
    child.on?.('exit', (code, signal) => handleExit(current, code, signal));
    current.readyTimer = setTimeout(() => {
      const error = new Error('mcp_process_ready_timeout');
      rejectReady(current, error);
      recordError(error);
      try {
        child.kill?.();
      } catch {
        // The rejected ready promise reports the failure.
      }
    }, readyTimeoutMs);
    current.readyTimer.unref?.();
    return current.readyPromise;
  }

  function sendPending(current, message, options: any = {}) {
    const requestId = String(message.requestId || `mcp_request_${++requestSeq}`);
    const timeoutMs = positiveTimeout(options.timeoutMs, requestTimeoutMs);
    const signal = options.signal;
    if (signal?.aborted) return Promise.reject(new Error('mcp_request_canceled'));
    return new Promise((resolve, reject) => {
      const row: any = {
        requestId,
        scopeId: String(message.scopeId || ''),
        processState: current,
        expectedTypes: new Set(options.expectedTypes || ['result']),
        signal,
        onAbort: null,
        timer: null,
        resolve,
        reject
      };
      row.onAbort = () => {
        postMessage(current.child, { type: 'cancel', requestId, reason: String(signal?.reason || 'mcp_request_canceled') });
        finishPending(row, new Error('mcp_request_canceled'));
      };
      if (signal) signal.addEventListener?.('abort', row.onAbort, { once: true });
      row.timer = setTimeout(() => {
        postMessage(current.child, { type: 'cancel', requestId, reason: 'mcp_process_request_timeout' });
        finishPending(row, new Error('mcp_process_request_timeout'));
      }, timeoutMs);
      row.timer.unref?.();
      pending.set(requestId, row);
      if (!postMessage(current.child, { ...message, requestId })) {
        finishPending(row, new Error('mcp_process_post_failed'));
      }
    });
  }

  async function applyConfiguration(snapshot, revision, options: any = {}) {
    const current = await ensureReadyProcess();
    if (current.configuredRevision === revision && !options.forceServerIds?.length) {
      return lastServerStatus;
    }
    const result = await sendPending(current, {
      type: 'configure',
      requestId: `mcp_configure_${++requestSeq}`,
      agenticConfig: snapshot,
      forceServerIds: Array.isArray(options.forceServerIds) ? options.forceServerIds : []
    }, {
      expectedTypes: ['configured'],
      timeoutMs: readyTimeoutMs
    });
    if (processState === current && !current.exited) current.configuredRevision = revision;
    lastServerStatus = result;
    return result;
  }

  function queueConfiguration(snapshot, revision, options: any = {}) {
    const queued = configurationQueue.catch(() => {}).then(() => applyConfiguration(snapshot, revision, options));
    configurationQueue = queued;
    return queued;
  }

  function configure(agenticConfig: any = {}, options: any = {}) {
    if (state !== 'running') return Promise.reject(new Error('mcp_process_host_stopping'));
    latestAgenticConfig = agenticConfig && typeof agenticConfig === 'object' ? agenticConfig : {};
    configurationRevision += 1;
    startupDeferred = options.deferStart === true && !processState;
    if (startupDeferred) return Promise.resolve(lastServerStatus);
    return queueConfiguration(latestAgenticConfig, configurationRevision, options);
  }

  async function ensureConfigured() {
    await configurationQueue.catch(() => {});
    const current = await ensureReadyProcess();
    if (current.configuredRevision === configurationRevision) return current;
    await queueConfiguration(latestAgenticConfig, configurationRevision);
    return ensureReadyProcess();
  }

  async function request(scope, operation, payload: any = {}, options: any = {}) {
    if (scope.closed) throw new Error('mcp_scope_closed');
    const current = await ensureConfigured();
    if (scope.closed) throw new Error('mcp_scope_closed');
    const timeoutMs = positiveTimeout(options.timeoutMs, requestTimeoutMs);
    const deadlineMs = Date.now() + timeoutMs;
    return sendPending(current, {
      type: 'request',
      scopeId: scope.scopeId,
      operation,
      deadlineMs,
      payload
    }, {
      expectedTypes: ['result'],
      timeoutMs,
      signal: options.signal || scope.signal
    });
  }

  function createClient(options: any = {}) {
    if (state !== 'running') throw new Error('mcp_process_host_stopping');
    const scope: any = {
      scopeId: `mcp_scope_${++scopeSeq}`,
      signal: options.signal || null,
      onEvent: typeof options.onEvent === 'function' ? options.onEvent : null,
      purpose: String(options.purpose || ''),
      closed: false,
      closePromise: null
    };
    scopes.set(scope.scopeId, scope);
    const operationOptions = (callOptions: any = {}) => ({
      signal: callOptions.signal,
      timeoutMs: callOptions.timeoutMs
    });
    const payloadOptions = (callOptions: any = {}) => ({
      force: callOptions.force === true,
      probeAll: callOptions.probeAll === true
    });
    const client = {
      discoverServer: (serverId, callOptions: any = {}) => request(scope, 'discoverServer', {
        serverId,
        options: payloadOptions(callOptions)
      }, operationOptions(callOptions)),
      scheduleServerRecovery: (serverId, recoveryOptions: any = {}) => request(
        scope,
        'scheduleServerRecovery',
        { serverId, options: recoveryOptions },
        { timeoutMs: 1000 }
      ),
      discoverAll: (callOptions: any = {}) => request(scope, 'discoverAll', {
        options: payloadOptions(callOptions)
      }, operationOptions(callOptions)),
      // The renderer reads status during startup. Polling must not launch an
      // optional tool process before the first actual request.
      status: (callOptions: any = {}) => {
        if (startupDeferred && scope.purpose === 'admin_status' && !processState && !processStarts && !scope.closed) {
          const mcp = latestAgenticConfig.mcp;
          const servers = (mcp?.servers || []).map(({ id, title, type, enabled }) => ({
            id, title, type, enabled, available: false,
            state: mcp.enabled && enabled ? 'idle' : 'disabled'
          }));
          return Promise.resolve({ ok: true, enabled: mcp?.enabled === true, generation: 0, servers });
        }
        return request(scope, 'status', {}, operationOptions(callOptions));
      },
      callTool: (serverId, toolName, args: any = {}, callOptions: any = {}) => request(scope, 'callTool', {
        serverId,
        toolName,
        args
      }, operationOptions(callOptions)),
      readResource: (serverId, uri, callOptions: any = {}) => request(scope, 'readResource', {
        serverId,
        uri
      }, operationOptions(callOptions)),
      getPrompt: (serverId, name, args: any = {}, callOptions: any = {}) => request(scope, 'getPrompt', {
        serverId,
        name,
        args
      }, operationOptions(callOptions)),
      close: () => {
        if (scope.closePromise) return scope.closePromise;
        scope.closed = true;
        scopes.delete(scope.scopeId);
        scope.closePromise = Promise.resolve().then(() => {
          const current = processState;
          if (current?.child && !current.exited) {
            postMessage(current.child, { type: 'cancel-scope', scopeId: scope.scopeId, reason: 'mcp_scope_closed' });
          }
          for (const row of [...pending.values()]) {
            if (row.scopeId === scope.scopeId) finishPending(row, new Error('mcp_scope_closed'));
          }
        });
        return scope.closePromise;
      }
    };
    return client;
  }

  async function warm(options: any = {}) {
    const scope = { scopeId: 'mcp_host_warm', signal: options.signal || null, closed: false };
    return request(scope, 'warm', {}, options);
  }

  function waitForExit(current, timeoutMs) {
    if (!current || current.exited) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        current.child.off?.('exit', onExit);
        resolve(value);
      };
      const onExit = () => finish(true);
      const timer = setTimeout(() => finish(false), timeoutMs);
      timer.unref?.();
      current.child.once?.('exit', onExit);
    });
  }

  function close() {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      state = 'stopping';
      for (const scope of scopes.values()) scope.closed = true;
      scopes.clear();
      const current = processState;
      for (const row of [...pending.values()]) finishPending(row, new Error('mcp_process_host_stopping'));
      if (!current?.child || current.exited) {
        state = 'stopped';
        return { ok: true, closed: false, forced: false, exited: true };
      }
      const requestId = `mcp_shutdown_${++requestSeq}`;
      postMessage(current.child, { type: 'shutdown', requestId });
      let exited = await waitForExit(current, shutdownTimeoutMs);
      let forced = false;
      if (!exited) {
        forced = true;
        try {
          current.child.kill?.();
        } catch {
          // The exit status below captures a failed forced termination.
        }
        exited = await waitForExit(current, shutdownTimeoutMs);
      }
      if (processState === current) processState = null;
      state = 'stopped';
      return {
        ok: true,
        closed: true,
        forced,
        exited,
        exitCode: current.exitCode,
        exitSignal: current.exitSignal
      };
    })();
    return closePromise;
  }

  function getStatus() {
    return {
      state,
      processRunning: Boolean(processState && !processState.exited),
      pid: Number(processState?.pid || processState?.child?.pid || 0),
      requestCount: requestSeq,
      activeRequests: pending.size,
      restartCount: Math.max(0, processStarts - 1),
      lastError,
      servers: lastServerStatus?.servers || []
    };
  }

  return {
    configure,
    warm,
    createClient,
    getStatus,
    close
  };
}

module.exports = {
  createMcpProcessHost
};
