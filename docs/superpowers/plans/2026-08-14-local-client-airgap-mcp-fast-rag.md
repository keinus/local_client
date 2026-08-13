# Local Client Airgap MCP Fast RAG Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prefer the Airgap MCP `search_docs` fast tool, bound Private Docs to a 2.5-second app guard with isolated legacy recovery, preserve structured scope diagnostics, and overlap Desktop Chat Wiki/MCP retrieval.

**Architecture:** `mcpRagSearch.ts` capability-detects `search_docs`, calls it once, and falls back to the legacy `list_libraries`/`query_docs` sequence only when the tool is absent. A server-scoped recovery operation in the persistent MCP registry probes a canceled legacy server after 100ms and replaces only that connection if it is still unresponsive. Desktop IPC passes the MCP preparation promise into the already-parallel `buildRagResult()` path used by the provider server.

**Tech Stack:** Electron main process, TypeScript/CommonJS, Node.js `AbortController`, persistent MCP utility process, `@modelcontextprotocol/sdk`, executable smoke scripts.

**Approved Spec:** `D:\study\local_client\docs\superpowers\specs\2026-08-13-airgap-mcp-scoped-search-design.md`

**Execution Dependency:** Complete `2026-08-14-airgap-mcp-scoped-search.md` first so the real-package smoke can exercise version 0.5.24; Tasks 1–4 remain independently testable with mocks.

## Global Constraints

- Work in `D:\study\local_client`; do not edit `D:\study\private-agent-airgap-mcp` while executing this plan.
- The dependency contract is `private-agent-airgap-mcp` 0.5.24: read-only `search_docs(query, mode="fast", max_results=20)` with structured `results`, `partial`, `timed_out`, `fallback_used`, `routing`, and `timing_ms`.
- Detect `search_docs` by discovered capability, never by package version string.
- Keep installed 0.5.22/0.5.23 packages working through the legacy `list_libraries` plus `query_docs` path.
- Use one `search_docs` call per Chat query; do not list libraries first when the new tool exists.
- Apply a fixed 2,500ms Private Docs guard without adding a user-facing setting or UI.
- After a timed-out legacy request, wait 100ms, health-probe that server, and replace only that server connection if the probe fails.
- Private Docs failure, cancellation, or restart must not discard Wiki or SAST results and must not restart unrelated MCP servers.
- Desktop Chat retrieval must be `max(Wiki, MCP) + merge overhead`, not Wiki time plus MCP time.
- Preserve provider-server parallelism; it already passes `externalPayloadPromise` correctly.
- Do not weaken Electron `contextIsolation`, sandboxing, `nodeIntegration: false`, or `webSecurity`.
- Trace only public library/scope IDs, numeric counts/timings, booleans, and redacted errors; never add raw query text, document content, secrets, or local absolute paths.
- Follow the existing CommonJS, 2-space indentation, semicolon, and single-quote style.

---

## File Structure

### Create

- `scripts/smoke-mcp-rag-airgap-package.ts` — optional real-package integration smoke pointed at an explicit Airgap MCP package root.

### Modify

- `src/agentic/mcpConnectionRegistry.ts` — schedule a health probe and server-scoped replacement after a canceled legacy request.
- `src/workers/mcpProcess.ts` — expose registry recovery through the MCP utility-process RPC.
- `src/mcpProcessHost.ts` — expose `scheduleServerRecovery()` on request-scoped MCP clients.
- `src/mcpRagSearch.ts` — prefer `search_docs`, apply the private timeout guard, sanitize structured diagnostics, preserve legacy fallback, and isolate failures.
- `src/providerServer.ts` — retain the new numeric/safe Airgap diagnostics in compact RAG traces.
- `src/ipc.ts` — start MCP preparation and Wiki retrieval concurrently in Desktop Chat and export the seam for smoke testing.
- `scripts/smoke-mcp-process-manager.ts` — verify probe/replacement isolation through registry and utility-process facades.
- `scripts/smoke-mcp-rag.ts` — verify capability preference, legacy fallback, timeout isolation, trace redaction, and Desktop IPC overlap.
- `package.json` — register the real-package integration smoke.
- `README.md` — document fast capability selection and legacy fallback.
- `manual.md` — document timing/partial trace interpretation and the 2.5-second guard.

## Shared Interfaces

The MCP client facade gains this fixed method:

```typescript
scheduleServerRecovery(serverId: string, options?: {
  graceMs?: number;
  probeTimeoutMs?: number;
  warm?: boolean;
}): Promise<{
  ok: true;
  scheduled: boolean;
  serverId: string;
  graceMs: number;
  probeTimeoutMs: number;
}>;
```

The registry schedules recovery internally and returns immediately. After `graceMs`, it force-discovers through the captured server entry with a `probeTimeoutMs` signal. If the probe is unavailable or throws and the entry is still current, it atomically installs a replacement, closes the old manager, and optionally warms the replacement. Configuration changes or a prior replacement cancel the stale recovery by identity check.

`searchAirgapDocs()` and its legacy helper use these fixed signatures:

```typescript
async function searchAirgapDocs(
  manager,
  discovery,
  query,
  settings,
  recordTrace,
  options: any = {}
): Promise<any>;

async function searchAirgapDocsLegacy(
  manager,
  discovery,
  query,
  settings,
  recordTrace,
  callOptions: any = {}
): Promise<any>;
```

They return this fixed internal row:

```typescript
{
  hits: Array<any>;
  toolName: 'search_docs' | 'query_docs';
  error: string;
  diagnostics: {
    mode: 'fast' | 'legacy';
    partial: boolean;
    timed_out: boolean;
    fallback_used: boolean;
    recovery_scheduled: boolean;
    route_ms: number;
    ripgrep_ms: number;
    hydrate_ms: number;
    rank_ms: number;
    total_ms: number;
    considered_postings: number;
    target_count: number;
    estimated_document_count: number;
    candidate_count: number;
    documents_read: number;
    selected: Array<{ library_id: string; scope_id: string }>;
  };
}
```

Production constants are fixed:

```typescript
const PRIVATE_AIRGAP_DOCS_TIMEOUT_MS = 2500;
const LEGACY_RECOVERY_GRACE_MS = 100;
const LEGACY_RECOVERY_PROBE_MS = 100;
```

`searchMcpRagHits()` may accept `options.privateDocsTimeoutMs`, `options.legacyRecoveryGraceMs`, and `options.legacyRecoveryProbeMs` solely as bounded smoke-test seams. Normal callers do not pass them, and the production constants above remain the defaults and documented behavior.

---

### Task 1: Add server-scoped post-cancellation recovery

**Files:**
- Modify: `src/agentic/mcpConnectionRegistry.ts`
- Modify: `src/workers/mcpProcess.ts`
- Modify: `src/mcpProcessHost.ts`
- Modify: `scripts/smoke-mcp-process-manager.ts`

**Interfaces:**
- Consumes: existing registry entries, `createEntry()`, `closeEntry()`, `ensureWarm()`, request-scoped utility RPC.
- Produces: `scheduleServerRecovery(serverId, options)` on registry and every `createClient()` facade, with the exact Shared Interfaces contract.

- [ ] **Step 1: Extend the fake registry manager and write failing isolation assertions**

In `createFakeManagerFactory()`, let each fake manager expose `probeBlocked`. When blocked, `discoverServer(_serverId, options)` waits for `options.signal.abort` and then returns an unavailable discovery. Add a helper that polls a condition for at most 1,000ms.

After warming `docs_a` and `docs_b`, add:

```typescript
const activeDocsA = fake.managers.filter((row) => row.server.id === 'docs_a').at(-1);
activeDocsA.probeBlocked = true;
const scheduled = await registry.scheduleServerRecovery('docs_a', {
  graceMs: 20,
  probeTimeoutMs: 20,
  warm: true
});
assert(scheduled.scheduled === true, 'legacy recovery should schedule without blocking the caller');
await waitUntil(() => (fake.starts.get('docs_a') || 0) === startsBefore + 1);
assert((fake.starts.get('docs_b') || 0) === docsBStartsBefore, 'docs_a recovery must not restart docs_b');
assert(activeDocsA.closed === true, 'failed legacy connection should close after replacement');
```

Also schedule recovery for a healthy entry and assert no replacement occurs, and schedule one immediately before a configuration replacement and assert the stale timer cannot replace the new entry.

- [ ] **Step 2: Run the process-manager smoke and verify RED**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-mcp-process-manager.js
```

Expected: `SMOKE FAIL` because `registry.scheduleServerRecovery` is undefined.

- [ ] **Step 3: Implement registry-owned background recovery**

Add `recoveryTasks = new Set<Promise<any>>()` and implement:

```typescript
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const boundedRecoveryMs = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.floor(parsed))) : fallback;
};

function scheduleServerRecovery(serverId, options: any = {}) {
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
```

`close()` must await `Promise.allSettled([...recoveryTasks])` after marking the registry closed so no timer survives shutdown.

- [ ] **Step 4: Carry recovery through utility-process RPC**

Add a `scheduleServerRecovery` case in `dispatchOperation()` that calls the registry method. Add the client facade method in `mcpProcessHost.createClient()`:

```typescript
scheduleServerRecovery: (serverId, recoveryOptions: any = {}) => request(
  scope,
  'scheduleServerRecovery',
  { serverId, options: recoveryOptions },
  { timeoutMs: 1000 }
),
```

The registry call returns after scheduling, so closing the request scope must not cancel the internal recovery task.

- [ ] **Step 5: Add host-facade smoke coverage**

Use the existing host and persistent test server to call `secondClient.scheduleServerRecovery('persistent_docs', { graceMs: 0, probeTimeoutMs: 100, warm: true })`. For a healthy server, assert the PID stays the same. In the fake registry portion, retain the blocked-probe test that proves replacement and unrelated-server isolation.

- [ ] **Step 6: Run the focused smoke to GREEN**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-mcp-process-manager.js
```

Expected: exit 0 with `{"ok":true}` and no leaked child process.

- [ ] **Step 7: Commit server-scoped recovery**

```powershell
git add src/agentic/mcpConnectionRegistry.ts src/workers/mcpProcess.ts src/mcpProcessHost.ts scripts/smoke-mcp-process-manager.ts
git commit -m "feat: recover stalled MCP servers in isolation"
```

---

### Task 2: Prefer one `search_docs` call and preserve safe diagnostics

**Files:**
- Modify: `src/mcpRagSearch.ts`
- Modify: `src/providerServer.ts`
- Modify: `scripts/smoke-mcp-rag.ts`

**Interfaces:**
- Consumes: discovered read-only `search_docs` and its 0.5.24 structured payload.
- Produces: the Shared Interfaces `searchAirgapDocs()` row and compact safe trace fields.

- [ ] **Step 1: Change the smoke discovery fixture and write failing preference assertions**

Add `search_docs` before legacy tools in the Private Docs discovery fixture:

```typescript
{
  name: 'search_docs',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string' },
      mode: { type: 'string', enum: ['fast'] },
      max_results: { type: 'integer' }
    },
    required: ['query']
  },
  annotations: READ_ONLY
}
```

Return `structuredContent` containing one result plus routing/timing diagnostics. After `searchMcpRagHits()`, assert:

```typescript
const privateCalls = calls.filter((row) => row.serverId === 'private_airgap_docs');
assert(privateCalls.length === 1, 'new Airgap MCP should receive one tool call');
assert(privateCalls[0].toolName === 'search_docs', 'search_docs should win capability selection');
assert(privateCalls[0].args.mode === 'fast', 'Chat should request fast mode');
assert(privateCalls[0].args.max_results === 6, 'Chat hit budget should be sent as max_results');
assert(!privateCalls.some((row) => row.toolName === 'list_libraries' || row.toolName === 'query_docs'), 'new package must skip legacy tools');
```

Assert the MCP hit URI contains `/search_docs/` and the server trace retains `selected: [{ library_id: '/languages/csharp', scope_id: 'linq' }]` but not an injected absolute path or `SECRET_FIXTURE_VALUE` included in extra fake fields.

- [ ] **Step 2: Run the MCP RAG smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:mcp-rag
```

Expected: `SMOKE FAIL` because current code still calls `list_libraries` and `query_docs`.

- [ ] **Step 3: Split capability selection from legacy search**

Add `findReadOnlyTool(discovery, name)`. `searchAirgapDocs()` obtains `callOptions` from the private-deadline wrapper introduced in Task 3 and uses an empty object until that task; change its capability branch to:

```typescript
const fastTool = findReadOnlyTool(discovery, 'search_docs');
if (fastTool) {
  const result = await manager.callTool(discovery.server.id, 'search_docs', {
    query,
    mode: 'fast',
    max_results: Math.min(settings.maxHits, 20)
  }, callOptions);
  recordTrace(discovery.server.id, result);
  const payload = payloadFromToolResult(result);
  return {
    hits: result?.ok === true ? mcpResultToHits({
      server: discovery.server,
      toolName: 'search_docs',
      payload,
      maxCharsPerHit: settings.maxCharsPerHit
    }) : [],
    toolName: 'search_docs',
    error: result?.ok === true ? '' : compactError(result?.error || 'mcp_search_docs_failed'),
    diagnostics: sanitizeAirgapDiagnostics(payload, 'fast')
  };
}
return searchAirgapDocsLegacy(...);
```

Keep legacy library selection code in `searchAirgapDocsLegacy()` with unchanged `query_docs` argument names and token budgeting.

- [ ] **Step 4: Sanitize structured diagnostics**

Implement `sanitizeAirgapDiagnostics(payload, mode)` by reconstructing fields from an allowlist, never by spreading source objects. Clamp counts to nonnegative finite integers, timings to nonnegative finite numbers, booleans with strict `=== true`, and selected IDs to 160 characters after removing control characters. Sum selected `estimated_document_count` into the top-level diagnostic value.

Ignore source keys named `query`, `path`, `root`, `content`, `_meta`, or any unknown key. Limit `selected` to two entries.

- [ ] **Step 5: Attach diagnostics to per-server trace**

Carry `row.diagnostics` into `trace.servers` as `airgap`. Extend `compactMcpSearchTrace()` to rebuild the same numeric/boolean allowlist and selected public IDs. Do not include unknown nested fields. The standard full trace and compact provider header must both preserve `partial`, `timed_out`, selected scope IDs, phase timings, candidate count, and document count.

- [ ] **Step 6: Add explicit legacy fallback coverage**

Run a second `searchMcpRagHits()` fixture whose discovery omits `search_docs` but retains read-only legacy tools. Assert `list_libraries` and matching `query_docs` calls occur, hits use `/query_docs/`, `diagnostics.mode === 'legacy'`, and no `scheduleServerRecovery` call occurs for a successful legacy response.

- [ ] **Step 7: Run focused smokes to GREEN**

Run:

```powershell
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:provider
```

Expected: both PASS; new and legacy capabilities produce MCP evidence and compact traces contain only allowlisted fields.

- [ ] **Step 8: Commit capability-first search**

```powershell
git add src/mcpRagSearch.ts src/providerServer.ts scripts/smoke-mcp-rag.ts
git commit -m "feat: prefer scoped Airgap MCP search"
```

---

### Task 3: Enforce the Private Docs guard and recover timed-out legacy servers

**Files:**
- Modify: `src/mcpRagSearch.ts`
- Modify: `scripts/smoke-mcp-rag.ts`

**Interfaces:**
- Consumes: `scheduleServerRecovery()` from Task 1 and capability branches from Task 2.
- Produces: fixed 2,500ms production guard, test-only bounded timing seams, partial timeout diagnostics, and server-isolated continuation.

- [ ] **Step 1: Add a failing legacy-timeout isolation fixture**

Create a legacy Private Docs client whose `query_docs` returns a never-settling promise and ignores its signal. Make SAST return immediately. Pass `privateDocsTimeoutMs: 60`, `legacyRecoveryGraceMs: 20`, and `legacyRecoveryProbeMs: 20` as test-only options. Assert:

```typescript
const startedAt = Date.now();
const timed = await searchMcpRagHits(testOptions);
assert(Date.now() - startedAt < 200, 'test seam should bound the stalled Private Docs server');
assert(timed.hits.some((hit) => hit.mcp_server_id === 'airgap_llm_sast'), 'SAST evidence must survive Private Docs timeout');
const privateTrace = timed.trace.servers.find((row) => row.id === 'private_airgap_docs');
assert(privateTrace.airgap.timed_out === true, 'Private Docs timeout should be structured');
assert(privateTrace.airgap.recovery_scheduled === true, 'legacy timeout should schedule isolated recovery');
assert(recoveries.length === 1 && recoveries[0].serverId === 'private_airgap_docs', 'only Private Docs should recover');
```

Add another fixture where `search_docs` returns `{ partial: true, timed_out: true }` before the guard and assert it is accepted without scheduling recovery.

- [ ] **Step 2: Run the MCP RAG smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:mcp-rag
```

Expected: `SMOKE FAIL` because the stalled legacy promise reaches the overall MCP timeout and no recovery is scheduled.

- [ ] **Step 3: Add linked private deadline control**

Implement a helper that creates a child `AbortController`, forwards the overall signal, starts a private timer, and races the operation against an explicit timeout rejection. Attach a catch handler to the abandoned operation promise so a late SDK rejection is handled. Clear the timer and remove the parent abort listener in `finally`.

Production uses 2,500ms. Test overrides are clamped to 10–2,500ms and are read only from direct function options, not `ragConfig`.

- [ ] **Step 4: Pass call-level signal and timeout to every Private Docs call**

Call `manager.callTool(..., { signal: privateSignal, timeoutMs: privateTimeoutMs })` for `search_docs`, `list_libraries`, and every `query_docs`. The whole legacy sequence shares the same child controller and deadline; it does not receive 2.5 seconds per tool or per library.

When the child timeout fires, return an empty Private Docs result with:

```typescript
{
  toolName: fastCapability ? 'search_docs' : 'query_docs',
  error: 'private_airgap_docs_timeout',
  diagnostics: {
    ...emptyAirgapDiagnostics(fastCapability ? 'fast' : 'legacy'),
    partial: true,
    timed_out: true,
    recovery_scheduled: false
  }
}
```

Do not abort the shared overall MCP controller.

- [ ] **Step 5: Schedule recovery only for timed-out legacy capability**

After a locally generated legacy timeout, call:

```typescript
const scheduled = await manager.scheduleServerRecovery(discovery.server.id, {
  graceMs: legacyRecoveryGraceMs,
  probeTimeoutMs: legacyRecoveryProbeMs,
  warm: true
});
diagnostics.recovery_scheduled = scheduled?.scheduled === true;
```

The registry operation returns after scheduling and owns the later probe/replacement, so `manager.close()` may release the Chat request scope immediately. Do not recover for external user cancellation, successful legacy calls, structured server-side `timed_out`, or unrelated generic MCP servers.

- [ ] **Step 6: Keep overall timeout accounting non-duplicative**

The existing global `mcpSearchTimeoutMs` remains the safety net for all servers. Add `mcp_rag_timeout` only when the global controller fired; a local Private Docs timeout appears only on that server row and must not be duplicated as a global error.

- [ ] **Step 7: Run timeout and process smokes to GREEN**

Run:

```powershell
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:mcp-process-manager
```

Expected: both PASS; timed-out Private Docs does not delay or remove SAST evidence, and recovery touches one server.

- [ ] **Step 8: Commit the guard and recovery trigger**

```powershell
git add src/mcpRagSearch.ts scripts/smoke-mcp-rag.ts
git commit -m "fix: bound Private Docs MCP retrieval"
```

---

### Task 4: Overlap Desktop Chat Wiki and MCP retrieval

**Files:**
- Modify: `src/ipc.ts`
- Modify: `scripts/smoke-mcp-rag.ts`

**Interfaces:**
- Consumes: existing `buildRagResult(inputPayload, { externalPayloadPromise, searchWikiDocs? })` behavior and `prepareMcpRagPayload()`.
- Produces: `runRagWorkerForPrepare()` that starts MCP preparation before entering Wiki search and passes the unresolved promise to `buildRagResult()`.

- [ ] **Step 1: Export the Desktop IPC seam and add a failing overlap smoke**

Expose `runRagWorkerForPrepare` under `ipc.__test`. Extend its test options with injected `searchWikiDocs` only; production callers continue passing only `createMcpClient`.

In `smoke-mcp-rag.ts`, create a fast-tool client that takes 180ms and inject a Wiki search that takes 180ms. Call the exported IPC seam and assert:

```typescript
const startedAt = Date.now();
const result = await ipcTest.runRagWorkerForPrepare(payload, null, {
  createMcpClient: delayedFastClient,
  searchWikiDocs: delayedWikiSearch
});
const elapsedMs = Date.now() - startedAt;
assert(elapsedMs < 310, `Desktop Wiki and MCP should overlap: ${elapsedMs}ms`);
assert(result.ragTrace.mcp_search.retrieved_count === 1, 'Desktop parallel path must merge MCP evidence');
assert(result.ragTrace.timings.search_graph_ms === 7, 'Desktop parallel path must preserve Wiki timings');
```

- [ ] **Step 2: Run the MCP RAG smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:mcp-rag
```

Expected: `SMOKE FAIL` because current Desktop IPC awaits MCP before starting `buildRagResult()`.

- [ ] **Step 3: Match the provider-server concurrency pattern**

Replace the sequential implementation with:

```typescript
const externalPayloadPromise = prepareMcpRagPayload(workerData, {
  signal,
  createMcpClient: options.createMcpClient
});
const result = await buildRagResult(workerData, {
  externalPayloadPromise,
  ...(typeof options.searchWikiDocs === 'function' ? { searchWikiDocs: options.searchWikiDocs } : {})
});
```

Retain both pre/post abort checks and `addPrepareRagTimings()`. Do not change `providerServer.runRagWorker()`, which already follows this pattern.

- [ ] **Step 4: Run overlap and cancellation regression smokes**

Run:

```powershell
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:worker-cancel
npm.cmd run smoke:provider
```

Expected: all PASS; the overlap test is below 310ms and cancellation still terminates the request.

- [ ] **Step 5: Commit Desktop Chat parallelism**

```powershell
git add src/ipc.ts scripts/smoke-mcp-rag.ts
git commit -m "perf: overlap Desktop Wiki and MCP retrieval"
```

---

### Task 5: Verify the real package and document operations

**Files:**
- Create: `scripts/smoke-mcp-rag-airgap-package.ts`
- Modify: `package.json`
- Modify: `README.md`
- Modify: `manual.md`

**Interfaces:**
- Consumes: an explicit `PRIVATE_AIRGAP_MCP_PACKAGE_ROOT` containing the completed 0.5.24 package and the completed Local Client integration.
- Produces: a reproducible real stdio integration smoke and user-facing trace guidance.

- [ ] **Step 1: Add the real-package smoke**

Require an absolute `PRIVATE_AIRGAP_MCP_PACKAGE_ROOT`; fail with `SMOKE FAIL: PRIVATE_AIRGAP_MCP_PACKAGE_ROOT is required` if absent. Load its `mcp-package.json`, assert version `0.5.24`, resolve `{packageRoot}` tokens, and use `process.env.PYTHON` or `python` as `{python}`.

Build one isolated MCP config with only `private_airgap_docs`, its manifest allowlist, and `mcpSearchTimeoutMs: 8000`. Configure and warm one `createMcpProcessHost()` so the smoke exercises the same persistent utility-process path as the app, then query `C# LINQ GroupBy projection` through `searchMcpRagHits()`:

```typescript
const { createMcpProcessHost } = require('../src/mcpProcessHost');
const { searchMcpRagHits } = require('../src/mcpRagSearch');
const host = createMcpProcessHost();
const agenticConfig = {
  mcp: { enabled: true, discoveryTimeoutMs: 5000, callTimeoutMs: 8000, servers: [server] }
};
await host.configure(agenticConfig);
await host.warm();
let result;
let warmResult;
try {
  const search = () => searchMcpRagHits({
    query: 'C# LINQ GroupBy projection',
    ragConfig: { mcpSearchEnabled: true, mcpSearchTimeoutMs: 8000, mcpSearchMaxHits: 8 },
    agenticConfig,
    createMcpClient: (options) => host.createClient(options)
  });
  result = await search();
  warmResult = await search();
} finally {
  await host.close();
}
```

Measure this call and assert:

```typescript
assert(elapsedMs < 2500, `real Private Docs fast search exceeded guard: ${elapsedMs}ms`);
assert(result.hits.length > 0, 'real package should return C# LINQ evidence');
const trace = result.trace.servers.find((row) => row.id === 'private_airgap_docs');
assert(trace.tool === 'search_docs', 'real package should use the new capability');
assert(trace.airgap.selected.some((row) => row.scope_id === 'linq'), 'real package should route to linq');
assert(trace.airgap.documents_read <= 64, 'real package must honor the shared hydrate cap');
assert(trace.airgap.total_ms < 2500, 'server timing must finish before the app guard');
```

Assert the second trace reports `connection_reused: true`, `discovery_ms: 0`, and the same valid `linq` result without another MCP server start.

- [ ] **Step 2: Register the smoke command**

Add:

```json
"smoke:mcp-rag-airgap-package": "npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-mcp-rag-airgap-package.js"
```

- [ ] **Step 3: Run the real package smoke**

Run:

```powershell
$env:PRIVATE_AIRGAP_MCP_PACKAGE_ROOT = 'D:\study\private-agent-airgap-mcp'
npm.cmd run smoke:mcp-rag-airgap-package
Remove-Item Env:PRIVATE_AIRGAP_MCP_PACKAGE_ROOT
```

Expected: exit 0 with JSON containing elapsed time, selected `linq` scope, documents read, and warm connection reuse. The smoke must not write to Personal Archive runtime data.

- [ ] **Step 4: Update README and manual**

Document:

- app startup warms enabled MCP processes and compiles the package router, but does not pre-read all Markdown;
- Chat prefers one `search_docs` call and legacy packages still work;
- Private Docs has a 2.5-second app guard while the new package owns a 2-second internal deadline;
- a timed-out legacy server is probed after 100ms and only that connection is replaced if unresponsive;
- `partial` means usable bounded evidence may still be included;
- `route_ms`, `ripgrep_ms`, `hydrate_ms`, `rank_ms`, selected scope IDs, candidate/document counts, and `recovery_scheduled` meanings;
- Wiki and MCP retrieval overlap, so total retrieval approaches the slower branch rather than their sum.

- [ ] **Step 5: Run focused and broad verification**

Run:

```powershell
npm.cmd run smoke:mcp-process-manager
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:mcp-rag-airgap-package
npm.cmd run smoke:provider
npm.cmd run smoke:ipc-contract
git diff --check
git status --short --branch
```

Expected: all smokes PASS; no unrelated user files are staged or modified.

- [ ] **Step 6: Review security and trace output**

Search the final diff for query/path passthrough and assert diagnostics are rebuilt from allowlists:

```powershell
rg -n "structuredContent|routing|selected|query|seed_root|local_docs_root|recovery_scheduled" src/mcpRagSearch.ts src/providerServer.ts scripts/smoke-mcp-rag.ts
```

Inspect one printed real trace and confirm it contains no user query text, document body, provider key, environment value, or absolute package path.

- [ ] **Step 7: Commit integration smoke and documentation**

```powershell
git add scripts/smoke-mcp-rag-airgap-package.ts package.json README.md manual.md
git commit -m "docs: document scoped Airgap RAG retrieval"
```

Do not push, release, or mutate the installed user package unless the user explicitly requests deployment.
