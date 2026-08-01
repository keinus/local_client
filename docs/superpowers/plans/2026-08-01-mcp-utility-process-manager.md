# MCP Utility Process Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep configured stdio MCP servers warm in one Electron utility process and route General Chat RAG, Agentic, approval replay, and Admin operations through scoped clients that reuse those connections.

**Architecture:** Keep `AgenticMcpManager` as the low-level MCP SDK adapter, add a server-scoped registry inside a long-lived utility process, and expose it through a main-process RPC host. A scoped client owns only request cancellation and event listeners; configuration changes, process failure, or application shutdown own transport closure.

**Tech Stack:** TypeScript/CommonJS, Electron `utilityProcess.fork`, Node child-process IPC fallback, `@modelcontextprotocol/sdk`, `AbortController`, executable smoke scripts.

## Global Constraints

- Preserve stdio as the only MCP transport.
- Preserve allow/deny lists, read-only annotations, RAG eligibility, approvals, output limits, and redaction.
- Warm enabled servers without delaying renderer readiness.
- Scoped-client close and request cancellation must not close healthy shared connections.
- Never automatically replay a possibly dispatched tool call.
- Never fall back to per-request main-process managers.
- Do not expose secrets in status, events, errors, metrics, or fingerprints.
- Use CommonJS, two-space indentation, semicolons, and single quotes.
- Every new smoke failure exits nonzero with `SMOKE FAIL:`.

## File Map

- Create `src/agentic/mcpConnectionRegistry.ts`: persistent server connections, config diff, warmup, status, shutdown.
- Create `src/mcpProcessProtocol.ts`: clone-safe RPC normalization and redacted public shapes.
- Create `src/workers/mcpProcess.ts`: utility-process entry and request cancellation.
- Create `src/mcpProcessHost.ts`: process lifecycle, RPC correlation, scoped clients, restart and shutdown.
- Modify `src/agentic/mcpManager.ts`: request-scoped signals.
- Modify `src/mcpRagSearch.ts` and `src/providerServer.ts`: managed Chat RAG client.
- Modify `src/agentic/runtime/privateAgentRuntime.ts`, `src/agentic/approvalStore.ts`, and `src/agentic/tools/mcpTools.ts`: managed Agentic clients.
- Modify `src/ipc.ts` and `main.ts`: Admin integration, config updates, startup and shutdown.
- Modify `renderer/app.ts`: warm/reused server status and timing display.
- Create `scripts/smoke-mcp-process-manager.ts`; update existing MCP, lifecycle, IPC, and Admin smokes.
- Update `package.json`, `scripts/smoke-all.ts`, `README.md`, `manual.md`, and `rag.md`.

---

### Task 1: Request-scoped MCP SDK calls

**Files:**
- Modify: `src/agentic/mcpManager.ts:168-600`
- Modify: `scripts/smoke-agentic-mcp.ts`

**Interfaces:**
- Consumes: existing `AgenticMcpManager`.
- Produces: `callTool(serverId, toolName, args, options?)`, `readResource(serverId, uri, options?)`, `getPrompt(serverId, name, args, options?)`, and discovery paging that honor `options.signal`.

- [ ] **Step 1: Add a failing cancellation regression**

Extend the smoke MCP server with a delayed read-only tool and assert that aborting it leaves the connection usable:

```ts
const controller = new AbortController();
const delayed = manager.callTool(
  'mock_docs',
  'delayed_echo',
  { text: 'late', delayMs: 2000 },
  { signal: controller.signal }
);
controller.abort('smoke_cancel');
await assertRejects(delayed, /abort|cancel|timeout/i, 'request-scoped call should abort');
const afterAbort = await manager.callTool('mock_docs', 'echo_text', { text: 'still-ready' });
assert(afterAbort.ok === true, 'one aborted call must not close the transport');
```

- [ ] **Step 2: Verify the new test fails**

Run: `npm.cmd run smoke:agentic-mcp`

Expected: FAIL because `callTool()` ignores the fourth argument.

- [ ] **Step 3: Thread operation signals into MCP requests**

Add:

```ts
function operationSignal(managerOptions: any = {}, operationOptions: any = {}) {
  return operationOptions.signal || managerOptions.signal || null;
}
```

Update `callTool`, discovery list paging, `readResource`, and `getPrompt` so each SDK `requestOptions()` receives the operation signal. An operation abort must not invoke `manager.close()`.

- [ ] **Step 4: Verify request cancellation**

Run: `npm.cmd run smoke:agentic-mcp`

Expected: PASS, including a successful call after the aborted call.

- [ ] **Step 5: Commit**

```powershell
git add -- src/agentic/mcpManager.ts scripts/smoke-agentic-mcp.ts
git commit -m "refactor(agentic): scope MCP request cancellation"
```

### Task 2: Persistent connection registry

**Files:**
- Create: `src/agentic/mcpConnectionRegistry.ts`
- Create: `scripts/smoke-mcp-process-manager.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `createMcpManager()` and request-scoped methods from Task 1.
- Produces: `createMcpConnectionRegistry(dependencies?)` with `configure`, `warm`, `discoverServer`, `discoverAll`, `status`, `callTool`, `readResource`, `getPrompt`, and `close`.

- [ ] **Step 1: Write fake-manager registry tests**

Create counters for starts, discoveries, calls, and closes:

```ts
await registry.configure(configWithServers(server('docs_a'), server('docs_b')));
await Promise.all([registry.warm(), registry.warm()]);
await registry.callTool('docs_a', 'search_docs', { query: 'one' });
await registry.callTool('docs_a', 'search_docs', { query: 'two' });
assert(starts.get('docs_a') === 1, 'calls should reuse one manager');
assert(discoveries.get('docs_a') === 1, 'concurrent warmup should deduplicate discovery');

await registry.configure(configWithServers(
  { ...server('docs_a'), args: ['changed'] },
  server('docs_b')
));
assert(closes.get('docs_a') === 1, 'changed server should close');
assert(closes.get('docs_b') === 0, 'unchanged server should remain connected');
```

Also assert disabling a server closes it, errors are redacted, and a dispatched call failure is not retried.
Simulate an unexpected server exit and assert the failed entry alone is invalidated, a later request creates one replacement after bounded backoff, and the unrelated server remains warm. Start a delayed call before applying a changed fingerprint and assert the old generation is canceled or settled while the first new request uses only the new generation.

- [ ] **Step 2: Register the command and verify failure**

Add:

```json
"smoke:mcp-process-manager": "npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-mcp-process-manager.js"
```

Run: `npm.cmd run smoke:mcp-process-manager`

Expected: FAIL because the registry module is missing.

- [ ] **Step 3: Implement opaque configuration fingerprints**

Hash the effective launch and policy config:

```ts
function serverFingerprint(mcpConfig, server) {
  const effective = {
    command: server.command,
    args: server.args || [],
    cwd: server.cwd || '',
    env: server.env || {},
    envFromHost: server.envFromHost || [],
    allowTools: server.allowTools || [],
    denyTools: server.denyTools || [],
    autoApproveReadOnly: server.autoApproveReadOnly === true,
    discoveryTimeoutMs: server.discoveryTimeoutMs || mcpConfig.discoveryTimeoutMs,
    callTimeoutMs: mcpConfig.callTimeoutMs
  };
  return crypto.createHash('sha256').update(JSON.stringify(effective)).digest('hex');
}
```

Never return or log the unhashed input.

- [ ] **Step 4: Implement server entries and warmup deduplication**

Each enabled server owns one low-level manager and one warm promise:

```ts
const entry = {
  server,
  fingerprint,
  manager: managerFactory({
    agenticConfig: { ...agenticConfig, mcp: { ...mcpConfig, servers: [server] } },
    onEvent: (event) => emit({ ...event, serverId: server.id })
  }),
  discovery: null,
  warmPromise: null,
  state: 'starting',
  restartCount,
  lastDiscoveryMs: 0,
  lastCallMs: 0,
  lastError: ''
};
```

`configure()` swaps the active generation atomically, retains unchanged entries, closes changed/disabled entries, and creates new entries. `ensureWarm()` caches discovery and deduplicates concurrent starts. Track whether a request reached SDK dispatch: a pre-dispatch connection failure may reconnect once within the original deadline after bounded backoff, while `callTool()` rechecks allow/deny policy and never retries after dispatch. Transport-close events mark only their server entry failed.

- [ ] **Step 5: Verify registry behavior**

Run:

```powershell
npm.cmd run smoke:mcp-process-manager
npm.cmd run smoke:agentic-mcp
```

Expected: both PASS.

- [ ] **Step 6: Commit**

```powershell
git add -- src/agentic/mcpConnectionRegistry.ts scripts/smoke-mcp-process-manager.ts package.json
git commit -m "feat(agentic): add persistent MCP connection registry"
```

### Task 3: Utility-process protocol and worker

**Files:**
- Create: `src/mcpProcessProtocol.ts`
- Create: `src/workers/mcpProcess.ts`
- Modify: `scripts/smoke-mcp-process-manager.ts`

**Interfaces:**
- Consumes: Task 2 registry and Electron/Node parent IPC.
- Produces: clone-safe `ready`, `configure`, `configured`, `request`, `result`, `error`, `cancel`, `cancel-scope`, `event`, `status`, `shutdown`, and `shutdown-complete` messages. Every request carries an absolute `deadlineMs` that the worker enforces.

- [ ] **Step 1: Add a real persistence test**

Generate a temporary MCP server whose `server_identity` tool returns its PID and call count. Start `mcpProcess.js` through `startUtilityProcess({ modulePath, utilityProcess: {} })` so the existing hidden `child_process.fork` fallback is exercised, configure it, and call twice:

```ts
const first = await rpc.request('callTool', identityPayload);
const second = await rpc.request('callTool', identityPayload);
assert(first.pid === second.pid, 'two calls should reuse the MCP server process');
assert(second.callCount === first.callCount + 1, 'calls should reach the same live server');
```

- [ ] **Step 2: Verify failure**

Run: `npm.cmd run smoke:mcp-process-manager`

Expected: FAIL because the worker and protocol do not exist.

- [ ] **Step 3: Implement clone-safe protocol helpers**

```ts
function requestMessage(raw: any = {}) {
  return {
    requestId: String(raw.requestId || '').slice(0, 160),
    scopeId: String(raw.scopeId || '').slice(0, 160),
    operation: String(raw.operation || '').slice(0, 80),
    deadlineMs: Math.max(0, Number(raw.deadlineMs || 0)),
    payload: raw.payload && typeof raw.payload === 'object' ? raw.payload : {}
  };
}

function rpcError(err, fallback = 'mcp_process_failed') {
  const normalized = normalizeError(err, fallback);
  return {
    code: String(normalized.code || fallback).slice(0, 120),
    message: redactText(String(normalized.message || fallback)).slice(0, 500)
  };
}
```

Export only data-clone and redaction helpers.

- [ ] **Step 4: Implement worker dispatch and cancellation**

```ts
const requests = new Map();

async function handleRequest(message) {
  const request = requestMessage(message);
  const controller = new AbortController();
  requests.set(request.requestId, { scopeId: request.scopeId, controller });
  try {
    const result = await dispatchRegistryOperation(registry, request, controller.signal);
    postToParent({ type: 'result', requestId: request.requestId, result });
  } catch (err) {
    postToParent({ type: 'error', requestId: request.requestId, error: rpcError(err) });
  } finally {
    requests.delete(request.requestId);
  }
}
```

Reject already-expired requests before dispatch and create a deadline timer for every accepted request. `cancel` aborts one request. `cancel-scope` aborts only matching requests. `shutdown` aborts all, closes the registry, reports completion, and exits.

- [ ] **Step 5: Verify persistence, cancellation, and shutdown**

Run: `npm.cmd run smoke:mcp-process-manager`

Expected: PASS; both calls report one MCP PID, scoped cancellation leaves it alive, and shutdown exits child processes.

- [ ] **Step 6: Commit**

```powershell
git add -- src/mcpProcessProtocol.ts src/workers/mcpProcess.ts scripts/smoke-mcp-process-manager.ts
git commit -m "feat(agentic): run MCP connections in utility process"
```

### Task 4: Main-process host and scoped facade

**Files:**
- Create: `src/mcpProcessHost.ts`
- Modify: `scripts/smoke-mcp-process-manager.ts`

**Interfaces:**
- Consumes: Task 3 protocol and `startUtilityProcess()`.
- Produces: `createMcpProcessHost(dependencies?)` returning `configure(agenticConfig, options?)`, `warm()`, `createClient(options?)`, `getStatus()`, and `close(options?)`. Configure options support `forceServerIds` for explicit Admin reloads.

- [ ] **Step 1: Add fake-process host tests**

Assert correlation, ready timeout, scope close, unexpected exit, and restart:

```ts
const host = createMcpProcessHost({ startProcess: () => fakeChild, readyTimeoutMs: 1000 });
fakeChild.emit('message', { type: 'ready', pid: 321 });
await host.configure(agenticConfig);
const firstClient = host.createClient();
const secondClient = host.createClient();
void firstClient.callTool('docs', 'search_docs', { query: 'one' });
await firstClient.close();
assert(fakeChild.sent.some((row) => row.type === 'cancel-scope'), 'close should cancel its scope');
assert(host.getStatus().processRunning === true, 'scope close must not stop the process');
await secondClient.status();
```

- [ ] **Step 2: Verify failure**

Run: `npm.cmd run smoke:mcp-process-manager`

Expected: FAIL because the host module is missing.

- [ ] **Step 3: Implement multi-request RPC correlation**

Maintain a `pending` map. Convert each call timeout to an absolute `deadlineMs`, serialize it with the request, and abort/reject it locally at the same boundary. On exit reject all pending requests and clear the process state. The next configure, warm, or client request starts one fresh process. Never construct an inline manager.

Keep the latest normalized configuration snapshot in the host. Process start first sends that snapshot and waits for `configured`; client operations and `warm()` join the same configuration promise, so `main.ts` can start configuration without blocking the window. Queue later `configure()` calls in order and coalesce superseded snapshots where safe.

- [ ] **Step 4: Implement scoped clients**

```ts
function createClient(options: any = {}) {
  const scopeId = `mcp_scope_${++scopeSeq}`;
  return {
    discoverServer: (serverId, callOptions = {}) =>
      request(scopeId, 'discoverServer', { serverId }, callOptions),
    discoverAll: (callOptions = {}) =>
      request(scopeId, 'discoverAll', {}, callOptions),
    status: (callOptions = {}) =>
      request(scopeId, 'status', {}, callOptions),
    callTool: (serverId, toolName, args = {}, callOptions = {}) =>
      request(scopeId, 'callTool', { serverId, toolName, args }, callOptions),
    readResource: (serverId, uri, callOptions = {}) =>
      request(scopeId, 'readResource', { serverId, uri }, callOptions),
    getPrompt: (serverId, name, args = {}, callOptions = {}) =>
      request(scopeId, 'getPrompt', { serverId, name, args }, callOptions),
    close: async () => closeScope(scopeId)
  };
}
```

Keep `signal` and `onEvent` in the host; do not serialize functions. Route redacted events to the matching scope. `close()` stops new requests, sends bounded shutdown, waits for `shutdown-complete`, and force-kills the utility process only when the grace timeout expires.

- [ ] **Step 5: Verify host and real-process behavior**

Run: `npm.cmd run smoke:mcp-process-manager`

Expected: PASS with reuse, scoped close, active-request rejection on exit, configuration replay after restart, and graceful/forced shutdown assertions.

- [ ] **Step 6: Commit**

```powershell
git add -- src/mcpProcessHost.ts scripts/smoke-mcp-process-manager.ts
git commit -m "feat(agentic): add scoped MCP process clients"
```

### Task 5: General Chat RAG migration

**Files:**
- Modify: `src/mcpRagSearch.ts:1-440`
- Modify: `src/providerServer.ts:2530-2533,3010-3040`
- Modify: `scripts/smoke-mcp-rag.ts`

**Interfaces:**
- Consumes: `options.createMcpClient()` from Task 4.
- Produces: Chat searches that close scopes but retain shared transports.

- [ ] **Step 1: Replace the old destruction assertion**

Use one reusable fake managed client across two searches:

```ts
const first = await searchMcpRagHits({ query: 'first', ragConfig, agenticConfig, createMcpClient });
const second = await searchMcpRagHits({ query: 'second', ragConfig, agenticConfig, createMcpClient });
assert(managed.serverStarts === 1, 'Chat should reuse one server');
assert(managed.connectionCloses === 0, 'Chat scope close must not stop the server');
assert(managed.scopeCloses === 2, 'each search should release its scope');
```

- [ ] **Step 2: Verify failure**

Run: `npm.cmd run smoke:mcp-rag`

Expected: FAIL because Chat still creates a raw manager per request.

- [ ] **Step 3: Require an injected managed client**

```ts
const createClient = options.createMcpClient || options.createManager;
if (typeof createClient !== 'function') throw new Error('mcp_process_client_unavailable');
let manager;
try {
  manager = typeof options.createMcpClient === 'function'
    ? options.createMcpClient({ signal: controller.signal, purpose: 'chat_rag' })
    : options.createManager({ agenticConfig: managerConfig, signal: controller.signal });
} catch (err) {
  return mcpFailureResult(err, startedAt, eligibleServers.length);
}
```

Require either `createMcpClient` or the test-only `createManager`; if neither exists, return `mcp_process_client_unavailable` in the MCP trace. Keep `manager.close()` in `finally`; the production client releases only its scope. Preserve `createManager` only for focused test injection and remove the production default import. Change discovery calls from `manager.discoverServer(server, ...)` to `manager.discoverServer(server.id, ...)` because the utility process owns the applied server configuration.

- [ ] **Step 4: Pass the factory through Provider**

```ts
const preparedWorkerData = await prepareMcpRagPayload(workerData, {
  signal,
  createMcpClient: providerOptions.createMcpClient
});
```

Host startup, client creation, or RPC failure returns a normalized MCP trace and continues Wiki-only; it must not create an inline manager. `prepareMcpRagPayload()` forwards both `createMcpClient` and the existing test-only `createManager` injection.

- [ ] **Step 5: Verify Chat and provider regressions**

Run:

```powershell
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:rag-llm-qa
npm.cmd run smoke:provider
```

Expected: all PASS.

- [ ] **Step 6: Commit**

```powershell
git add -- src/mcpRagSearch.ts src/providerServer.ts scripts/smoke-mcp-rag.ts
git commit -m "feat(rag): reuse managed MCP connections"
```

### Task 6: Agentic, approval replay, and Admin migration

**Files:**
- Modify: `src/agentic/runtime/privateAgentRuntime.ts:755-2038`
- Modify: `src/agentic/approvalStore.ts:350-390`
- Modify: `src/agentic/tools/mcpTools.ts:340-370`
- Modify: `src/ipc.ts:1130-1170,1680-1835`
- Modify: `src/providerServer.ts`
- Modify: `scripts/smoke-agentic-mcp.ts`
- Modify: `scripts/smoke-agentic-mcp-management.ts`

**Interfaces:**
- Consumes: `createMcpClient({ signal, onEvent, purpose })`.
- Produces: no production raw-manager construction outside the utility registry.

- [ ] **Step 1: Add cross-consumer reuse tests**

Run two Agentic runtimes and one approved replay through the process host. Assert identical server PID, one server start, individual scope closes, and exactly one mutating replay call.

Add Admin assertions that Test uses the facade and Reload restarts only the selected server.

- [ ] **Step 2: Verify failure**

Run:

```powershell
npm.cmd run smoke:agentic-mcp
npm.cmd run smoke:agentic-mcp-management
```

Expected: FAIL because Agentic and Admin still create raw managers.

- [ ] **Step 3: Migrate PrivateAgentRuntime and MCP tools**

```ts
const createClient = input.createMcpClient || this.options.createMcpClient;
if (typeof createClient !== 'function') throw new Error('mcp_process_client_unavailable');
const manager = createClient({
  signal: input.signal || this.options.signal,
  onEvent: input.onEvent || this.options.onEvent,
  purpose: 'agentic_runtime'
});
```

Keep `closeMcpManager()` but let scoped `close()` define its behavior. Remove the production raw-manager fallback from `mcpTools`.

- [ ] **Step 4: Migrate approval replay and Admin**

Use `options.createMcpClient` for approval replay and close its scope in `finally`. Extend `registerIpc()` dependencies with both `createMcpClient` and `configureMcpHost`; route Admin status/test through scoped clients and Admin Reload through `configureMcpHost(getAppliedConfig().agentic, { forceServerIds: [serverId] })`. Preserve approval validation before `callTool()`.

- [ ] **Step 5: Thread the factory through Provider Agentic execution**

Pass `createMcpClient` into `runAgenticLoop()` and `PrivateAgentRuntime` without changing routing, tool schemas, or approval semantics.

- [ ] **Step 6: Verify consumers**

Run:

```powershell
npm.cmd run smoke:agentic-mcp
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:agentic-tool-registry
npm.cmd run smoke:agentic-approval-safety
npm.cmd run smoke:admin-diagnostics-ui
```

Expected: all PASS. `rg -n "createMcpManager\\(" src` finds production construction only in `mcpManager.ts` and `mcpConnectionRegistry.ts`.

- [ ] **Step 7: Commit**

```powershell
git add -- src/agentic/runtime/privateAgentRuntime.ts src/agentic/approvalStore.ts src/agentic/tools/mcpTools.ts src/ipc.ts src/providerServer.ts scripts/smoke-agentic-mcp.ts scripts/smoke-agentic-mcp-management.ts
git commit -m "refactor(agentic): route MCP consumers through process host"
```

### Task 7: Application lifecycle and config changes

**Files:**
- Modify: `main.ts:100-195,690-760`
- Modify: `src/ipc.ts`
- Modify: `scripts/smoke-main-lifecycle.ts`
- Modify: `scripts/smoke-ipc-contract.ts`

**Interfaces:**
- Consumes: Task 4 host.
- Produces: install before consumers, nonblocking warmup, diff reconfiguration, bounded shutdown.

- [ ] **Step 1: Add lifecycle-order assertions**

Require:

```ts
assertSequence(events, [
  'provider.close',
  'ipc.close',
  'mcp.close',
  'vector.close',
  'embedding.close',
  'vector-db.close',
  'app-db.close'
]);
```

Also assert that main creates/configures the host before Provider and passes `createMcpClient` to Provider and IPC.

- [ ] **Step 2: Verify failure**

Run:

```powershell
npm.cmd run smoke:main-lifecycle
npm.cmd run smoke:ipc-contract
```

Expected: FAIL because MCP host lifecycle is absent.

- [ ] **Step 3: Install and warm without blocking the window**

```ts
mcpProcessHost = createMcpProcessHost();
const mcpConfigurePromise = mcpProcessHost.configure(config.agentic || {});
void mcpConfigurePromise.then(() => mcpProcessHost.warm()).catch((err) => {
  logger.info(`mcp warmup failed: ${compactError(err)}`);
});
```

Pass `(options) => mcpProcessHost.createClient(options)` into Provider and IPC immediately. Do not await `configure()` or `warm()` on the window-ready path; the host makes a first client request join the current configuration promise.

- [ ] **Step 4: Reconfigure every MCP config mutation**

After save, install, toggle, removal, manifest import, or Advanced JSON apply, call the injected `configureMcpHost(appliedConfig.agentic)` and start unawaited warmup. Unchanged fingerprints must retain processes. An explicit Admin Reload passes `{ forceServerIds: [serverId] }`; ordinary config changes do not force restarts.

- [ ] **Step 5: Add bounded shutdown**

Add `closeMcpProcessHostFn` to `createBeforeQuitHandler()` and execute it before vector, embedding, and database shutdown. Continue cleanup after a normalized close failure.

- [ ] **Step 6: Verify lifecycle**

Run:

```powershell
npm.cmd run smoke:main-lifecycle
npm.cmd run smoke:ipc-contract
npm.cmd run smoke:mcp-process-manager
```

Expected: all PASS.

- [ ] **Step 7: Commit**

```powershell
git add -- main.ts src/ipc.ts scripts/smoke-main-lifecycle.ts scripts/smoke-ipc-contract.ts
git commit -m "feat: manage MCP utility process lifecycle"
```

### Task 8: Timing and Admin observability

**Files:**
- Modify: `src/agentic/mcpConnectionRegistry.ts`
- Modify: `src/mcpProcessHost.ts`
- Modify: `src/mcpRagSearch.ts`
- Modify: `src/providerServer.ts:210-340`
- Modify: `renderer/app.ts:2050-2110,3519-3569,5450-5620`
- Modify: `scripts/smoke-mcp-rag.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`
- Modify: `scripts/smoke-agentic-mcp-management.ts`

**Interfaces:**
- Consumes: registry status and operation traces.
- Produces: sanitized per-server RAG timing and Admin warm/restart/error indicators.

- [ ] **Step 1: Add failing observability assertions**

```ts
const serverTrace = second.trace.servers.find((row) => row.id === 'persistent_docs');
assert(serverTrace.connection_reused === true, 'second search should report reuse');
assert(serverTrace.discovery_ms === 0, 'warm search should not pay discovery');
assert(serverTrace.tool_ms >= 0, 'tool duration should be present');
assert(!JSON.stringify(second.trace).includes('SECRET_FIXTURE_VALUE'), 'trace must redact secrets');
```

Require Admin status fields `warm`, `lastDiscoveryMs`, `lastCallMs`, `restartCount`, and redacted `lastError`.

- [ ] **Step 2: Verify failure**

Run:

```powershell
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:admin-diagnostics-ui
```

Expected: FAIL because detailed fields are missing.

- [ ] **Step 3: Attach internal process traces**

Use:

```ts
const connectionReused = entry.state === 'ready' && Boolean(entry.discovery);
const processTrace = {
  connection_reused: connectionReused,
  wait_ms: Math.max(0, readyAt - requestStartedAt),
  discovery_ms: connectionReused ? 0 : entry.lastDiscoveryMs,
  tool_ms: Math.max(0, completedAt - toolStartedAt),
  restart_count: entry.restartCount
};
```

Capture `connectionReused` at the start of each operation, before `ensureWarm()` changes the entry state. Copy the trace into sanitized `mcp_search.servers[]` and remove reserved internal fields before model-facing normalization. Extend `compactRagTraceForHeader()` to retain the sanitized MCP summary.

- [ ] **Step 4: Render warm and timing status**

Admin rows show `warm/cold`, discovery ms, call ms, restart count, and redacted error. Chat details distinguish `MCP warm`, `MCP cold`, and `MCP timeout` without double-counting the existing total.

- [ ] **Step 5: Verify traces and renderer**

Run:

```powershell
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run build:chat-viewer
```

Expected: all PASS.

- [ ] **Step 6: Commit**

```powershell
git add -- src/agentic/mcpConnectionRegistry.ts src/mcpProcessHost.ts src/mcpRagSearch.ts src/providerServer.ts renderer/app.ts scripts/smoke-mcp-rag.ts scripts/smoke-admin-diagnostics-ui.ts scripts/smoke-agentic-mcp-management.ts
git commit -m "feat(admin): expose persistent MCP diagnostics"
```

### Task 9: Documentation and final regression

**Files:**
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `rag.md`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: completed process manager.
- Produces: documented runtime and aggregate verification.

- [ ] **Step 1: Register the focused smoke**

Place `electronScript('smoke-mcp-process-manager')` next to existing MCP smokes in `scripts/smoke-all.ts`.

- [ ] **Step 2: Document exact operational behavior**

Document background warmup, shared Chat/Agentic/Admin connections, per-server reload, shutdown, cold/warm timing, timeout diagnosis, and unchanged read-only General Chat restrictions.

- [ ] **Step 3: Run focused regression**

```powershell
npm.cmd run smoke:mcp-process-manager
npm.cmd run smoke:agentic-mcp
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:agentic-tool-registry
npm.cmd run smoke:agentic-approval-safety
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:main-lifecycle
npm.cmd run smoke:ipc-contract
```

Expected: every command exits zero.

- [ ] **Step 4: Run build and checks**

```powershell
npm.cmd run build
git diff --check
git status --short
```

Expected: build exits zero, diff check is silent, and only intentional changes remain.

- [ ] **Step 5: Run the full suite**

Run: `npm.cmd run smoke:all`

Expected: exits zero. Record only skips produced by existing environment-dependent contracts.

- [ ] **Step 6: Commit docs and aggregate registration**

```powershell
git add -- README.md manual.md rag.md scripts/smoke-all.ts package.json
git commit -m "docs: document persistent MCP lifecycle"
```

- [ ] **Step 7: Review final scope**

```powershell
git log --oneline -10
git status --short --branch
git diff a329e8c^..HEAD --stat
```

Expected: only MCP lifecycle, consumers, diagnostics, tests, and documentation are included.
