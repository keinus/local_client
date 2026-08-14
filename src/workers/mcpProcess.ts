const { createMcpConnectionRegistry } = require('../agentic/mcpConnectionRegistry');
const {
  boundedId,
  parentMessage,
  requestMessage,
  rpcError
} = require('../mcpProcessProtocol');

const utilityParentPort = (process as any).parentPort || null;
const requests = new Map();
const activeTasks = new Set<Promise<any>>();
let shuttingDown = false;
let configureQueue = Promise.resolve();

function postToParent(message) {
  if (utilityParentPort && typeof utilityParentPort.postMessage === 'function') {
    utilityParentPort.postMessage(message);
    return;
  }
  if (typeof (process as any).send === 'function') (process as any).send(message);
}

function subscribeToParent(listener) {
  const wrapped = (rawMessage) => listener(parentMessage(rawMessage));
  if (utilityParentPort && typeof utilityParentPort.on === 'function') {
    utilityParentPort.on('message', wrapped);
    return () => utilityParentPort.off?.('message', wrapped);
  }
  process.on('message', wrapped);
  return () => process.off('message', wrapped);
}

function postScopedEvent(event) {
  const eventServerId = String(event?.serverId || '');
  const scopeIds = new Set<string>();
  for (const row of requests.values()) {
    if (!eventServerId || !row.serverId || row.serverId === eventServerId) scopeIds.add(row.scopeId);
  }
  for (const scopeId of scopeIds) postToParent({ type: 'event', scopeId, event });
}

const registry = createMcpConnectionRegistry({
  onEvent: postScopedEvent
});

async function dispatchOperation(request, signal) {
  const payload = request.payload;
  const operationOptions = {
    ...(payload.options && typeof payload.options === 'object' ? payload.options : {}),
    signal
  };
  switch (request.operation) {
    case 'warm':
      return registry.warm(operationOptions);
    case 'discoverServer':
      return registry.discoverServer(payload.serverId, operationOptions);
    case 'scheduleServerRecovery':
      return registry.scheduleServerRecovery(payload.serverId, operationOptions);
    case 'discoverAll':
      return registry.discoverAll(operationOptions);
    case 'status':
      return registry.status();
    case 'callTool':
      return registry.callTool(payload.serverId, payload.toolName, payload.args, operationOptions);
    case 'readResource':
      return registry.readResource(payload.serverId, payload.uri, operationOptions);
    case 'getPrompt':
      return registry.getPrompt(payload.serverId, payload.name, payload.args, operationOptions);
    default:
      throw new Error(`mcp_process_operation_unknown:${request.operation}`);
  }
}

async function handleRequest(rawMessage) {
  const request = requestMessage(rawMessage);
  if (!request.requestId || !request.scopeId || !request.operation) {
    postToParent({
      type: 'error',
      requestId: request.requestId,
      error: rpcError(new Error('mcp_process_request_invalid'))
    });
    return;
  }
  if (shuttingDown) {
    postToParent({
      type: 'error',
      requestId: request.requestId,
      error: rpcError(new Error('mcp_process_stopping'))
    });
    return;
  }
  if (request.deadlineMs <= Date.now()) {
    postToParent({
      type: 'error',
      requestId: request.requestId,
      error: rpcError(new Error('mcp_process_deadline_exceeded'))
    });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('mcp_process_deadline_exceeded'), request.deadlineMs - Date.now());
  timer.unref?.();
  requests.set(request.requestId, {
    scopeId: request.scopeId,
    serverId: String(request.payload?.serverId || ''),
    controller,
    timer
  });
  try {
    const result = await dispatchOperation(request, controller.signal);
    postToParent({ type: 'result', requestId: request.requestId, result });
  } catch (err) {
    postToParent({ type: 'error', requestId: request.requestId, error: rpcError(err) });
  } finally {
    clearTimeout(timer);
    requests.delete(request.requestId);
  }
}

async function handleConfigure(message) {
  const requestId = boundedId(message.requestId);
  if (shuttingDown) {
    postToParent({ type: 'error', requestId, error: rpcError(new Error('mcp_process_stopping')) });
    return;
  }
  try {
    const status = await registry.configure(message.agenticConfig, {
      forceServerIds: Array.isArray(message.forceServerIds) ? message.forceServerIds : []
    });
    postToParent({ type: 'configured', requestId, status });
  } catch (err) {
    postToParent({ type: 'error', requestId, error: rpcError(err) });
  }
}

async function shutdown(message: any = {}) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const row of requests.values()) row.controller.abort('mcp_process_stopping');
  try {
    await registry.close();
    await Promise.allSettled([...activeTasks]);
  } finally {
    postToParent({
      type: 'shutdown-complete',
      requestId: boundedId(message.requestId),
      pid: process.pid
    });
    setTimeout(() => process.exit(0), 10);
  }
}

function track(task) {
  activeTasks.add(task);
  task.finally(() => activeTasks.delete(task));
}

subscribeToParent((message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'configure') {
    configureQueue = configureQueue.then(() => handleConfigure(message));
    return;
  }
  if (message.type === 'request') {
    const task = configureQueue.then(() => handleRequest(message));
    track(task);
    return;
  }
  if (message.type === 'cancel') {
    requests.get(boundedId(message.requestId))?.controller.abort(message.reason || 'mcp_request_canceled');
    return;
  }
  if (message.type === 'cancel-scope') {
    const scopeId = boundedId(message.scopeId);
    for (const row of requests.values()) {
      if (row.scopeId === scopeId) row.controller.abort(message.reason || 'mcp_scope_canceled');
    }
    return;
  }
  if (message.type === 'shutdown') void shutdown(message);
});

process.on('disconnect', () => {
  void shutdown();
});

postToParent({ type: 'ready', pid: process.pid });
