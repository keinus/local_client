# Agentic Detached IPC Run Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the desktop Agentic run-wide HTTP/SSE connection to the embedded provider while preserving live progress through Electron IPC and renderer reconnection through sequenced run snapshots.

**Architecture:** A transport-neutral Agentic run service wraps `runAgenticLoop` for both REST and desktop callers. A main-process desktop coordinator owns background execution, cancellation, event sequencing, active snapshots, and terminal persistence; IPC handlers call it directly and the renderer consumes a dedicated `agentic:run-event` channel.

**Tech Stack:** Electron IPC, TypeScript/CommonJS, Node HTTP/Undici, OpenAI-compatible SSE for upstream and external REST traffic, SQLite/workspace run history, executable smoke scripts.

## Global Constraints

- Desktop Agentic start, approval continuation, and resume must not call the embedded provider through `localProviderChatUrl`, `longLivedFetch`, or `postJson`.
- Desktop start and resume return `accepted: true` after synchronous validation and do not wait for model or tool completion.
- Renderer reload or window recreation must not abort a desktop run; a full Electron main-process exit may interrupt it.
- Every upstream Agentic model call remains `stream: true` and lasts only for one model response.
- External Agentic REST requests remain SSE-only with heartbeat comments, `X-Accel-Buffering: no`, runtime error events, and `[DONE]`.
- Ordinary Chat and RAG Chat provider transports remain unchanged.
- Terminal status is exactly one of `completed`, `failed`, `cancelled`, or `waiting_approval` and may be committed only once.
- Preserve CommonJS modules, two-space indentation, semicolons, single quotes, and Electron security defaults.
- Follow red-green-refactor: every production change is preceded by a focused smoke assertion that fails for the missing behavior.

## File Structure

- Create `src/agentic/agenticRunService.ts`: transport-neutral execution and result projection shared by REST and desktop callers.
- Create `src/agentic/desktopRunCoordinator.ts`: active desktop-run ownership, sequencing, snapshots, cancellation, and terminal ordering.
- Modify `src/providerServer.ts`: call the shared run service while retaining external SSE framing and request-bound cancellation.
- Modify `src/ipc.ts`: build direct Agentic runtime options, own one coordinator, migrate start/resume/approval/cancel/list/get/shutdown.
- Modify `preload.ts`: expose the dedicated Agentic run-event subscription.
- Modify `renderer/state.ts`, `renderer/app.ts`, `renderer/shared/agentic-events.ts`, and `renderer/features/agentic/{index,run-controller,workspace,transcript,smoke-hook}.ts`: consume sequenced IPC events, reconcile active snapshots, and remove provider-stream-derived input locking.
- Modify `renderer/features/chat/controller.ts`: remove only the desktop Agentic stream delegation; retain Chat-owned Agentic trace display.
- Create `scripts/smoke-agentic-run-service.ts` and `scripts/smoke-agentic-desktop-run-coordinator.ts`.
- Modify `scripts/smoke-agentic-ipc-local-provider.ts`, `scripts/smoke-agentic-entry-contract.ts`, `scripts/smoke-agentic-workspace-ui.ts`, and `scripts/smoke-renderer-agentic.ts`.
- Modify `package.json`, `scripts/smoke-all.ts`, `README.md`, and `manual.md`.

---

### Task 1: Share Agentic execution between transports

**Files:**
- Create: `src/agentic/agenticRunService.ts`
- Create: `scripts/smoke-agentic-run-service.ts`
- Modify: `src/providerServer.ts:28,3187-3255`
- Modify: `scripts/smoke-agentic-rag.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `runAgenticLoop(options)` and `summarizeAgenticEvents(events)` from `src/agentic/agenticLoop.ts`.
- Produces: `createAgenticRunService({ runAgenticLoopFn? })` with `execute(options) => Promise<AgenticRunResult>`.
- Produces: `executeAgenticRun(options) => Promise<AgenticRunResult>` using the default service.
- Produces: `AgenticRunResult.status` normalized to `completed` or `waiting_approval` on successful runtime completion.

- [ ] **Step 1: Write the failing shared-service smoke**

Create `scripts/smoke-agentic-run-service.ts` with a real service boundary and an injected run loop:

```ts
import assert from 'node:assert/strict';

const { createAgenticRunService } = require('../src/agentic/agenticRunService');

async function main() {
  const calls = [];
  const service = createAgenticRunService({
    runAgenticLoopFn: async (options) => {
      calls.push(options);
      options.onEvent?.({
        type: 'tool_result',
        tool: 'write_file',
        output: { approval_required: true }
      });
      return {
        finalText: 'Approval is required.',
        finishReason: 'stop',
        events: [{
          type: 'tool_result',
          tool: 'write_file',
          output: { approval_required: true }
        }],
        messages: []
      };
    }
  });
  const seenEvents = [];
  const result = await service.execute({
    runtime: { baseUrl: 'http://upstream.test', model: 'test-model' },
    onEvent: (event) => seenEvents.push(event)
  });
  assert.equal(calls.length, 1);
  assert.equal(result.status, 'waiting_approval');
  assert.equal(result.finalText, 'Approval is required.');
  assert.equal(seenEvents.length, 1);
  console.log(JSON.stringify({ ok: true }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
```

Also add a preserved-contract case to `scripts/smoke-agentic-rag.ts`. Give its controlled upstream a gated prompt such as `external disconnect probe`, record the upstream request's `aborted`/response `close` signal, then:

1. Start an external provider `fetch` with an `AbortController`.
2. Wait until the gated upstream request is active.
3. Abort the external client request.
4. Assert the upstream request closes and the provider does not persist a completed run for that probe.

Keep the existing successful external request assertions for status, final content, and stored RAG/tool events. Add `Content-Type: text/event-stream`, `X-Accel-Buffering: no`, and `resp.doneSeen === true` assertions. Together these characterize both SSE compatibility and request-bound external cancellation before the provider is routed through the shared service.

- [ ] **Step 2: Register and run the smoke to verify RED**

Add this script to `package.json`:

```json
"smoke:agentic-run-service": "npm run build:node && node build/scripts/run-electron-node.js build/scripts/smoke-agentic-run-service.js"
```

Register `electronScript('smoke-agentic-run-service')` beside the Agentic runtime smokes in `scripts/smoke-all.ts`.

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-run-service.js
```

Expected: FAIL because `src/agentic/agenticRunService.ts` does not exist.

- [ ] **Step 3: Implement the transport-neutral service**

Create `src/agentic/agenticRunService.ts`:

```ts
const { runAgenticLoop, summarizeAgenticEvents } = require('./agenticLoop');

function projectAgenticRunResult(result: any = {}) {
  const events = Array.isArray(result.events) ? result.events : [];
  const stats = summarizeAgenticEvents(events);
  return {
    ...result,
    ok: true,
    status: String(stats.status || 'completed'),
    finalText: String(result.finalText || '').trim(),
    events,
    stats
  };
}

function createAgenticRunService(dependencies: any = {}) {
  const runAgenticLoopFn = dependencies.runAgenticLoopFn || runAgenticLoop;
  return {
    async execute(options: any = {}) {
      const result = await runAgenticLoopFn(options);
      return projectAgenticRunResult(result);
    }
  };
}

const defaultService = createAgenticRunService();

async function executeAgenticRun(options: any = {}) {
  return await defaultService.execute(options);
}

module.exports = {
  createAgenticRunService,
  executeAgenticRun,
  projectAgenticRunResult
};
```

- [ ] **Step 4: Route external REST execution through the service**

In `src/providerServer.ts`, import `executeAgenticRun`, replace the direct `runAgenticLoop({...})` call with `executeAgenticRun({...})`, and use the returned normalized status:

```ts
const { createAgenticRunId, summarizeAgenticEvents } = require('./agentic/agenticLoop');
const { executeAgenticRun } = require('./agentic/agenticRunService');

const result = await executeAgenticRun({
  runtime: {
    ...live.upstreamConfig,
    model: body.model,
    modelProfile,
    modelMeta: live.modelMeta
  },
  modelProfile,
  dataRoot,
  wikiConfig: live.wikiConfig,
  historyStore,
  threadId,
  sessionId: runId,
  runId,
  messages: upstreamBody.messages,
  approvalResume: body?.metadata?.approval_resume || agenticMetadata.approval_resume || null,
  workspaceContext: agenticWorkspaceContext,
  agenticCommand: agenticMetadata.command || agenticMetadata.slash_command || agenticMetadata.slashCommand || null,
  longForm: agenticMetadata.long_form === true || agenticMetadata.longForm === true,
  maxSteps: agenticMaxSteps,
  toolTimeoutMs: agenticToolTimeoutMs,
  toolOutputMaxChars: agenticToolOutputMaxChars,
  agenticConfig: live.agenticConfig,
  ragConfig: live.ragConfig,
  temperature: body.temperature,
  maxTokens: body.max_tokens,
  extraBody: {
    ...(body.top_p != null ? { top_p: body.top_p } : {}),
    ...(body.stop != null ? { stop: body.stop } : {})
  },
  signal: requestSignal,
  onEvent: onAgenticEvent,
  createMcpClient: options.createMcpClient
});
const agenticStatus = String(result.status || 'completed');
```

Keep the request abort controller, heartbeat start/stop, SSE event translation, final replay, session-store append, error event, and `[DONE]` branches unchanged.

- [ ] **Step 5: Verify GREEN and external REST compatibility**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-run-service.js
npm.cmd run smoke:agentic-always-streaming
npm.cmd run smoke:agentic-rag
```

Expected: all commands exit 0; external Agentic REST remains SSE, client disconnect still aborts only its request-bound upstream work, and the shared service reports `waiting_approval` when an approval event exists.

- [ ] **Step 6: Commit the shared service**

```powershell
git add src/agentic/agenticRunService.ts src/providerServer.ts scripts/smoke-agentic-run-service.ts scripts/smoke-agentic-rag.ts package.json scripts/smoke-all.ts
git commit -m "refactor(agentic): share run execution service"
```

---

### Task 2: Add the desktop run coordinator

**Files:**
- Create: `src/agentic/desktopRunCoordinator.ts`
- Create: `scripts/smoke-agentic-desktop-run-coordinator.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: a run service exposing `execute(options)` from Task 1.
- Produces: `createDesktopRunCoordinator({ runService, persistRun, publishEvent, now? })`.
- Produces methods: `start({ run, executeOptions })`, `getSnapshot(runId)`, `listSnapshots(filter?)`, `cancel(runId, reason?)`, `waitForRun(runId)`, and `shutdown(reason?)`.
- Produces live/persisted events with `ipcSequence` and envelopes shaped as `{ runId, workspaceId, threadId, sequence, event }`.

- [ ] **Step 1: Write the failing coordinator lifecycle smoke**

Create `scripts/smoke-agentic-desktop-run-coordinator.ts` with a deferred fake service:

```ts
import assert from 'node:assert/strict';

const { createDesktopRunCoordinator } = require('../src/agentic/desktopRunCoordinator');

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function main() {
  const gate = deferred();
  const persisted = [];
  const published = [];
  let executeOptions;
  const coordinator = createDesktopRunCoordinator({
    runService: {
      async execute(options) {
        executeOptions = options;
        options.onEvent({ type: 'step_start', step: 1 });
        options.onEvent({ type: 'text_delta', step: 1, text: 'partial' });
        options.onEvent({ type: 'reasoning_delta', step: 1, reasoning: 'thinking' });
        options.onEvent({ type: 'tool_start', step: 1, tool: 'rag_retrieve' });
        options.onEvent({ type: 'tool_result', step: 1, tool: 'rag_retrieve', output: { ok: true } });
        options.onEvent({ type: 'recovery', step: 1, message: 'recovered' });
        await gate.promise;
        return { ok: true, status: 'completed', finalText: 'done', events: [] };
      }
    },
    persistRun: (snapshot) => persisted.push(structuredClone(snapshot)),
    publishEvent: (envelope) => published.push(structuredClone(envelope)),
    now: () => '2026-08-11T00:00:00.000Z'
  });
  const accepted = coordinator.start({
    run: {
      runId: 'run-1',
      workspaceId: 'workspace-1',
      workspaceRoot: 'D:/workspace',
      threadId: 'thread-1',
      model: 'model-1',
      status: 'running'
    },
    executeOptions: {}
  });
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.status, 'running');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(coordinator.getSnapshot('run-1').lastSequence, 6);
  assert.equal(published[0].sequence, 1);
  assert.equal(published[0].event.ipcSequence, 1);
  assert.deepEqual(
    published.slice(0, 6).map((row) => row.sequence),
    [1, 2, 3, 4, 5, 6]
  );
  gate.resolve();
  const completed = await coordinator.waitForRun('run-1');
  assert.equal(completed.status, 'completed');
  assert.equal(completed.finalText, 'done');
  assert.equal(persisted.at(-1).status, 'completed');
  assert.equal(published.at(-1).event.type, 'run_terminal');
  assert.equal(coordinator.getSnapshot('run-1'), null);
  assert.ok(executeOptions.signal instanceof AbortSignal);
  console.log(JSON.stringify({ ok: true }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
```

Add publisher-failure and cancellation cases in the same file:

```ts
const publishFailureGate = deferred();
const publishFailurePersisted = [];
const publishFailureCoordinator = createDesktopRunCoordinator({
  runService: {
    async execute(options) {
      options.onEvent({ type: 'step_start', step: 1 });
      await publishFailureGate.promise;
      return { ok: true, status: 'completed', finalText: 'survived', events: [] };
    }
  },
  persistRun: (snapshot) => publishFailurePersisted.push(structuredClone(snapshot)),
  publishEvent: () => { throw new Error('renderer_destroyed'); }
});
publishFailureCoordinator.start({
  run: { runId: 'publish-failure', workspaceId: 'w', threadId: 't', model: 'm' },
  executeOptions: {}
});
publishFailureGate.resolve();
const publishFailureResult = await publishFailureCoordinator.waitForRun('publish-failure');
assert.equal(publishFailureResult.status, 'completed');
assert.equal(publishFailurePersisted.at(-1).status, 'completed');

const cancelPersisted = [];
const cancelCoordinator = createDesktopRunCoordinator({
  runService: {
    execute(options) {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          const error: any = new Error(String(options.signal.reason || 'aborted'));
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    }
  },
  persistRun: (snapshot) => cancelPersisted.push(structuredClone(snapshot)),
  publishEvent: () => {}
});
cancelCoordinator.start({
  run: { runId: 'cancel-run', workspaceId: 'w', threadId: 't', model: 'm' },
  executeOptions: {}
});
await new Promise((resolve) => setImmediate(resolve));
const cancelled = await cancelCoordinator.cancel('cancel-run', 'smoke_cancel');
assert.equal(cancelled.status, 'cancelled');
assert.equal(cancelPersisted.filter((row) => row.status === 'cancelled').length, 1);
```

Add three more focused cases in the same smoke:

- Start a continuation with `events: [{ type: 'tool_result', ipcSequence: 7 }]` and `lastSequence: 7`; assert its first new published event has `sequence === 8`. This prevents approval resume from reusing an old `{runId, sequence}` key.
- Make `persistRun` throw while the fake service completes; assert `waitForRun` still returns the completed in-memory result.
- Make the fake service emit `{ type: 'tool_result', output: { approval_required: true } }` and return `waiting_approval`; assert the approval event and exactly one `run_terminal` event are sequenced. In a separate rejected execution, assert a normalized `run_error` envelope precedes exactly one failed `run_terminal` envelope.

Record persistence and publication in one `ordering` array for the first case and assert `persist:completed` appears before `publish:run_terminal`.

- [ ] **Step 2: Register and run the coordinator smoke to verify RED**

Add:

```json
"smoke:agentic-desktop-run-coordinator": "npm run build:node && node build/scripts/run-electron-node.js build/scripts/smoke-agentic-desktop-run-coordinator.js"
```

Register `electronScript('smoke-agentic-desktop-run-coordinator')` in `scripts/smoke-all.ts`.

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-desktop-run-coordinator.js
```

Expected: FAIL because the coordinator module does not exist.

- [ ] **Step 3: Implement active ownership and sequenced publication**

Create `src/agentic/desktopRunCoordinator.ts` with this core structure:

```ts
function createDesktopRunCoordinator(options: any = {}) {
  const active = new Map();
  const recentResults = new Map();
  const now = options.now || (() => new Date().toISOString());

  function publicSnapshot(entry) {
    const { workspaceRoot: _workspaceRoot, ...run } = entry.run;
    return {
      ...run,
      accepted: entry.run.status === 'running',
      events: entry.events.map((event) => ({ ...event })),
      lastSequence: entry.sequence
    };
  }

  function publish(envelope) {
    try { options.publishEvent?.(envelope); } catch {}
  }

  function appendEvent(entry, rawEvent, publishNow = true, terminalEvent = false) {
    if (entry.terminal && !terminalEvent) return null;
    if (String(rawEvent?.type || '') === 'run_terminal' && !terminalEvent) return null;
    const sequence = entry.sequence + 1;
    entry.sequence = sequence;
    const event = { ...(rawEvent || {}), ipcSequence: sequence };
    entry.events.push(event);
    entry.run.events = entry.events;
    entry.run.lastSequence = sequence;
    const envelope = {
      runId: entry.run.runId,
      workspaceId: entry.run.workspaceId,
      threadId: entry.run.threadId,
      sequence,
      event
    };
    if (publishNow) publish(envelope);
    return envelope;
  }

  function persist(entry) {
    try {
      options.persistRun?.(publicSnapshot(entry), {
        workspaceRoot: String(entry.run.workspaceRoot || '')
      });
    } catch {}
  }

  function rememberResult(runId, result) {
    recentResults.delete(runId);
    recentResults.set(runId, result);
    while (recentResults.size > 100) recentResults.delete(recentResults.keys().next().value);
  }

  function settle(entry, rawResult: any = {}) {
    if (entry.terminal) return entry.result;
    entry.terminal = true;
    const status = ['completed', 'waiting_approval'].includes(String(rawResult.status || ''))
      ? String(rawResult.status)
      : 'completed';
    Object.assign(entry.run, {
      ok: rawResult.ok !== false,
      status,
      finalText: String(rawResult.finalText || ''),
      completedAt: now()
    });
    const terminalEnvelope = appendEvent(entry, {
      type: 'run_terminal',
      output: {
        ok: entry.run.ok,
        status,
        finalText: entry.run.finalText,
        completedAt: entry.run.completedAt
      }
    }, false, true);
    const result = publicSnapshot(entry);
    entry.result = result;
    persist(entry);
    publish(terminalEnvelope);
    active.delete(entry.run.runId);
    rememberResult(entry.run.runId, result);
    return result;
  }

  function settleFailure(entry, error) {
    if (entry.terminal) return entry.result;
    const cancelled = entry.controller.signal.aborted || error?.name === 'AbortError';
    const status = cancelled ? 'cancelled' : 'failed';
    const message = cancelled
      ? 'agentic_run_cancelled'
      : String(error?.message || error || 'agentic_run_failed');
    if (!cancelled) {
      appendEvent(entry, {
        type: 'run_error',
        message,
        output: {
          ok: false,
          status,
          error: message,
          errorDetails: { message }
        }
      });
    }
    entry.terminal = true;
    Object.assign(entry.run, {
      ok: false,
      status,
      error: message,
      errorDetails: cancelled ? null : { message },
      completedAt: now()
    });
    const terminalEnvelope = appendEvent(entry, {
      type: 'run_terminal',
      message,
      output: {
        ok: false,
        status,
        error: message,
        errorDetails: entry.run.errorDetails,
        completedAt: entry.run.completedAt
      }
    }, false, true);
    const result = publicSnapshot(entry);
    entry.result = result;
    persist(entry);
    publish(terminalEnvelope);
    active.delete(entry.run.runId);
    rememberResult(entry.run.runId, result);
    return result;
  }

  function start({ run, executeOptions }: any = {}) {
    const runId = String(run?.runId || '').trim();
    if (!runId) throw new Error('run_id_required');
    if (active.has(runId)) throw new Error('agentic_run_already_active');
    const controller = new AbortController();
    const initialEvents = Array.isArray(run.events)
      ? run.events.map((event) => ({ ...event }))
      : [];
    const initialSequence = Math.max(
      Number(run.lastSequence || run.last_sequence || 0),
      ...initialEvents.map((event) => Number(event.ipcSequence || event.ipc_sequence || 0)),
      0
    );
    const entry = {
      run: {
        ...run,
        status: 'running',
        startedAt: run.startedAt || now(),
        events: initialEvents,
        lastSequence: initialSequence
      },
      controller,
      events: initialEvents,
      sequence: initialSequence,
      terminal: false,
      settled: null
    };
    active.set(runId, entry);
    persist(entry);
    entry.settled = Promise.resolve()
      .then(() => options.runService.execute({
        ...(executeOptions || {}),
        signal: controller.signal,
        onEvent: (event) => appendEvent(entry, event)
      }))
      .then((result) => settle(entry, result))
      .catch((error) => settleFailure(entry, error));
    return publicSnapshot(entry);
  }

  function getSnapshot(runId) {
    const entry = active.get(String(runId || '').trim());
    return entry ? publicSnapshot(entry) : null;
  }

  function listSnapshots(filter: any = {}) {
    return [...active.values()]
      .filter((entry) => !filter.workspaceId || entry.run.workspaceId === filter.workspaceId)
      .filter((entry) => !filter.threadId || entry.run.threadId === filter.threadId)
      .map(publicSnapshot);
  }

  async function waitForRun(runId) {
    const id = String(runId || '').trim();
    const entry = active.get(id);
    if (entry?.settled) return await entry.settled;
    return recentResults.get(id) || null;
  }

  async function waitForEntry(entry, timeoutMs = 5000) {
    let timer;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
      timer.unref?.();
    });
    try {
      return await Promise.race([entry.settled, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function cancel(runId, reason = 'agentic_run_cancelled') {
    const id = String(runId || '').trim();
    const entry = active.get(id);
    if (!entry) return { ok: false, runId: id, reason: 'no_active_run' };
    if (!entry.controller.signal.aborted) entry.controller.abort(reason);
    return await waitForEntry(entry) || { ok: true, runId: id, status: 'cancelling' };
  }

  async function shutdown(reason = 'app_shutdown') {
    const entries = [...active.values()];
    for (const entry of entries) {
      if (!entry.controller.signal.aborted) entry.controller.abort(reason);
    }
    await Promise.allSettled(entries.map((entry) => waitForEntry(entry)));
  }

  return { start, getSnapshot, listSnapshots, cancel, waitForRun, shutdown };
}
```

- [ ] **Step 4: Verify GREEN**

Run:

```powershell
npm.cmd run smoke:agentic-desktop-run-coordinator
```

Expected: accepted returns before the gate opens; sequences increase monotonically, including across a resumed run; text/reasoning/tool/recovery/approval/error/terminal envelopes retain order; terminal persistence occurs before terminal publication; publisher or history persistence failure does not mask the runtime result; cancellation stores one terminal state.

- [ ] **Step 5: Commit the coordinator**

```powershell
git add src/agentic/desktopRunCoordinator.ts scripts/smoke-agentic-desktop-run-coordinator.ts package.json scripts/smoke-all.ts
git commit -m "feat(agentic): add desktop run coordinator"
```

---

### Task 3: Migrate desktop start, snapshots, cancellation, and shutdown off HTTP

**Files:**
- Modify: `src/ipc.ts:1031-1128,2344-2418,2421-2822,4550-4620`
- Modify: `scripts/smoke-agentic-ipc-local-provider.ts`
- Modify: `scripts/smoke-agentic-entry-contract.ts`

**Interfaces:**
- Consumes: `createAgenticRunService()` and `createDesktopRunCoordinator()` from Tasks 1 and 2.
- Produces: `startDesktopAgenticExecution(input) => accepted snapshot` inside `registerIpc`.
- Produces: active coordinator overlays in `agentic:list-runs` and `agentic:get-run`.
- Preserves: workspace validation, thread model lock, command parsing, attachments, session history, cancellation, and stale-run interruption.

- [ ] **Step 1: Rewrite the IPC integration assertions for the desired contract**

In `scripts/smoke-agentic-ipc-local-provider.ts`, replace `startDelayedProvider` with a controlled upstream model server:

```ts
function writeStreamChunk(res, model, delta, finishReason = null) {
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-ipc-direct-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`);
}

function writeStreamToolCall(res, model, id, name, args) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, model, {
    tool_calls: [{
      index: 0,
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) }
    }]
  });
  writeStreamChunk(res, model, {}, 'tool_calls');
  res.end('data: [DONE]\n\n');
}

async function startControlledUpstream() {
  const calls = [];
  const releases = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push({ method: req.method, url: req.url, body });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    await new Promise((resolve) => releases.push(resolve));
    res.write(`data: ${JSON.stringify({
      id: 'chatcmpl-ipc-direct',
      object: 'chat.completion.chunk',
      created: 1,
      model: body.model,
      choices: [{ index: 0, delta: { content: 'stream final answer' }, finish_reason: null }]
    })}\n\n`);
    res.write(`data: ${JSON.stringify({
      id: 'chatcmpl-ipc-direct',
      object: 'chat.completion.chunk',
      created: 1,
      model: body.model,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
    })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    port: server.address().port,
    releaseNext: () => releases.shift()?.()
  };
}

const { getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_for_timeout');
}

async function waitForStoredRun(workspaceRoot, runId, status) {
  return await waitFor(() => {
    const run = getWorkspaceAgenticRun(workspaceRoot, runId);
    return String(run?.status || '') === status ? run : null;
  });
}
```

Configure it as the upstream endpoint:

```ts
upstream: {
  baseUrl: `http://127.0.0.1:${upstream.port}`,
  model: 'smoke-model'
}
```

Set `provider.port` to `1` so an accidental embedded-provider call fails immediately. Change the first-run assertions to:

```ts
const accepted = await startHandler({ sender: { send: () => {} } }, payload);
assert(accepted.ok === true && accepted.accepted === true, 'desktop run must be accepted');
assert(accepted.status === 'running', 'accepted run must remain running');
await waitFor(() => upstream.calls.length === 1);
assert(getWorkspaceAgenticRun(workspaceRoot, requestedRunId)?.status === 'running', 'run must remain active while upstream is gated');

upstream.releaseNext();
const completed = await waitForStoredRun(workspaceRoot, requestedRunId, 'completed');
assert(completed.finalText === 'stream final answer', 'terminal result must be persisted');
assert(upstream.calls.length === 1, 'desktop run should call only the upstream model endpoint');
assert(sentRunEvents.some((row) => row.channel === 'agentic:run-event'), 'dedicated run event missing');
assert(!sentRunEvents.some((row) => row.channel === 'provider:chat-stream'), 'desktop Agentic must not use provider chat stream');
```

Update the Electron mock with an explicit window publisher:

```ts
const sentRunEvents = [];
const webContents = {
  destroyed: false,
  isDestroyed() { return this.destroyed; },
  send(channel, payload) { sentRunEvents.push({ channel, payload }); }
};
BrowserWindow: {
  fromWebContents: () => null,
  getAllWindows: () => [{ webContents }]
}
```

After a separate accepted run reaches the upstream gate, set `webContents.destroyed = true`, release that request, and assert `waitForStoredRun(..., 'completed')` succeeds without a publish exception.

Add a `DESKTOP_RAG` case to the same controlled upstream. On its first request, assert `body.stream === true`, return a streamed native `rag_retrieve` tool call, and end that response immediately:

```ts
writeStreamToolCall(res, body.model, 'call_desktop_rag', 'rag_retrieve', {
  query: 'desktop detached evidence',
  topK: 5
});
```

Create a Wiki fixture containing `Desktop Detached Evidence`. On the second request, assert the first response has already emitted `[DONE]` and ended, assert the incoming `role: 'tool'` message contains the fixture text, then return the final streamed answer. The test must finish with exactly two upstream requests while `provider.port` remains `1`. This proves local RAG executes between short upstream POSTs and no desktop-to-embedded-provider connection exists while the tool is pending.

In `scripts/smoke-agentic-entry-contract.ts`, replace the old SSE accumulation assertions with:

```ts
assert(/agentic:run-event/.test(preload), 'preload Agentic run-event channel missing');
assert(!/longLivedFetch\(localProviderChatUrl[\s\S]*agentic:start-run/.test(ipc), 'desktop start must not fetch embedded provider');
assert(/accepted:\s*true/.test(ipc), 'desktop start must return accepted state');
```

- [ ] **Step 2: Run focused smokes to verify RED**

Run:

```powershell
npm.cmd run build
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-ipc-local-provider.js
node build/scripts/smoke-agentic-entry-contract.js
```

Expected: FAIL because start waits on embedded-provider SSE and emits `provider:chat-stream`.

- [ ] **Step 3: Instantiate one coordinator inside `registerIpc`**

Import the new modules and create a direct runtime builder:

```ts
const { createAgenticRunService } = require('./agentic/agenticRunService');
const { createDesktopRunCoordinator } = require('./agentic/desktopRunCoordinator');

function buildAgenticRuntime(model) {
  const appliedConfig = getAppliedConfig();
  const upstreamMaxBytes = Number(appliedConfig?.rag?.upstreamMaxBytes || 0) || undefined;
  return {
    baseUrl: String(appliedConfig?.upstream?.baseUrl || '').trim(),
    model,
    modelMeta: appliedConfig?.upstream?.modelMeta || {},
    modelOverrides: appliedConfig?.upstream?.modelOverrides || {},
    apiPaths: normalizeApiPaths(appliedConfig?.apiPaths),
    token: getUpstreamToken(),
    timeoutMs: Number(appliedConfig?.provider?.upstreamTimeoutMs || 900000),
    upstreamMaxBytes,
    maxBodyBytes: upstreamMaxBytes
  };
}
```

Create the publisher and coordinator inside `registerIpc`:

```ts
function publishDesktopAgenticEvent(envelope) {
  for (const window of BrowserWindow.getAllWindows()) {
    const contents = window?.webContents;
    if (!contents || contents.isDestroyed?.()) continue;
    try {
      contents.send('agentic:run-event', envelope);
    } catch {
      // Run ownership is independent from renderer delivery.
    }
  }
}

const desktopAgenticRuns = createDesktopRunCoordinator({
  runService: createAgenticRunService(),
  publishEvent: publishDesktopAgenticEvent,
  persistRun: (snapshot, context) => {
    const workspaceRoot = String(context?.workspaceRoot || '').trim();
    if (!workspaceRoot) throw new Error('workspace_root_required');
    saveWorkspaceAgenticRun(workspaceRoot, snapshot);
  }
});
```

- [ ] **Step 4: Add one internal start helper and migrate `agentic:start-run`**

Define a helper used by all desktop entry paths:

```ts
function startDesktopAgenticExecution(input: any = {}) {
  const appliedConfig = getAppliedConfig();
  const runtime = buildAgenticRuntime(input.model);
  const modelProfile = resolveOpenAiModelProfile(
    input.model,
    appliedConfig?.upstream?.modelMeta,
    appliedConfig?.upstream?.modelOverrides
  );
  return desktopAgenticRuns.start({
    run: {
      ...input.run,
      workspaceRoot: input.workspace.root
    },
    executeOptions: {
      runtime: { ...runtime, modelProfile },
      modelProfile,
      dataRoot,
      wikiConfig: appliedConfig?.wiki || {},
      historyStore,
      threadId: input.run.threadId,
      sessionId: input.run.runId,
      runId: input.run.runId,
      messages: input.messages,
      approvalResume: input.approvalResume || null,
      workspaceContext: {
        workspaceId: input.workspace.id,
        workspaceRoot: input.workspace.root,
        rootLabel: input.workspace.rootLabel,
        displayName: input.workspace.displayName,
        policy: input.workspace.policy,
        policyHash: input.workspace.policyHash
      },
      agenticCommand: input.agenticCommand || null,
      longForm: input.longForm === true,
      maxSteps: input.maxSteps,
      agenticConfig: appliedConfig?.agentic || {},
      ragConfig: appliedConfig?.rag || {},
      createMcpClient
    }
  });
}
```

Keep the existing start validation and `buildAgenticConversationMessages` call, then call this helper and return its accepted snapshot. Delete only the start handler's embedded-provider body, `longLivedFetch`/`postJson`, SSE decoder, response reader, and request-bound finalization branches.

- [ ] **Step 5: Overlay active snapshots and migrate cancellation/shutdown**

For `agentic:list-runs`, perform the active overlay before stale-running reconciliation:

```ts
const activeSnapshots = desktopAgenticRuns.listSnapshots({
  workspaceId,
  ...(p.threadScoped === true || p.thread_scoped === true ? { threadId } : {})
});
const activeById = new Map(activeSnapshots.map((run) => [String(run.runId || ''), run]));
let runs = listWorkspaceAgenticRuns(workspace.root, {
  threadId: p.threadScoped === true || p.thread_scoped === true ? threadId : '',
  limit
}).map((run) => activeById.get(String(run?.runId || run?.run_id || '')) || run);
for (const active of activeSnapshots) {
  if (!runs.some((run) => String(run?.runId || run?.run_id || '') === active.runId)) {
    runs.unshift(active);
  }
}
```

For `agentic:get-run`, use:

```ts
const active = desktopAgenticRuns.getSnapshot(runId);
if (active && (!workspaceId || String(active.workspaceId || '') === workspaceId)) {
  return { ok: true, run: active };
}
```

When mapping persisted `running` rows to `agentic_run_interrupted`, use `desktopAgenticRuns.getSnapshot(runId)` as the authoritative active check.

Replace direct access to `activeAgenticRuns` in `agentic:cancel-run` with:

```ts
return await desktopAgenticRuns.cancel(runId, asString(p, 'reason', 'renderer_canceled', 128));
```

During IPC shutdown, call:

```ts
await desktopAgenticRuns.shutdown('app_shutdown');
```

Preserve the existing stale workspace record conversion to `agentic_run_interrupted` when no active coordinator snapshot exists.

- [ ] **Step 6: Verify GREEN**

Run:

```powershell
npm.cmd run smoke:agentic-desktop-run-coordinator
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-cancel
npm.cmd run smoke:main-lifecycle
```

Expected: start returns while the upstream gate is closed; renderer destruction does not abort; cancellation and shutdown settle through the coordinator; no desktop provider stream event is emitted.

- [ ] **Step 7: Commit desktop start migration**

```powershell
git add src/ipc.ts scripts/smoke-agentic-ipc-local-provider.ts scripts/smoke-agentic-entry-contract.ts
git commit -m "feat(agentic): run desktop tasks outside provider HTTP"
```

---

### Task 4: Migrate approval continuation and resume to the coordinator

**Files:**
- Modify: `src/ipc.ts:1938-2342`
- Modify: `scripts/smoke-agentic-ipc-local-provider.ts`
- Test: `scripts/smoke-agentic-approval-resume.ts`

**Interfaces:**
- Consumes: `startDesktopAgenticExecution(input)` from Task 3.
- Produces: accepted background results for `agentic:resume-run` and legacy `agentic:decide-approval` with `continue: true`.
- Preserves: `resolveAgenticApprovalRunContext`, thread/model mismatch rejection, `buildAgenticApprovalResumeMetadata`, replay results, and approved tool execution.

- [ ] **Step 1: Add failing approval acceptance assertions**

Update the approval section of `scripts/smoke-agentic-ipc-local-provider.ts`:

```ts
const resumed = await resumeHandler({}, {
  approvalId: approval.id,
  runId: requestedRunId,
  threadId: 'agentic-ipc-local-provider-smoke'
});
assert(resumed.accepted === true && resumed.status === 'running', 'resume must return accepted');
const resumedTerminal = await waitForStoredRun(workspaceRoot, requestedRunId, 'completed');
assert(resumedTerminal.model === 'agentic-smoke-model', 'resume must preserve model lock');
assert(fs.readFileSync(path.join(workspaceRoot, 'approved.txt'), 'utf8') === 'approved content');
assert(!sentRunEvents.some((row) => row.channel === 'provider:chat-stream'), 'resume must not use provider stream');
```

For `decide-approval` with `continue: true`, assert `continuation.accepted === true`, then wait for the terminal stored run and verify the failed replay result is present in the model request's approval metadata.

- [ ] **Step 2: Run approval smokes to verify RED**

Run:

```powershell
npm.cmd run build
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-ipc-local-provider.js
npm.cmd run smoke:agentic-approval-resume
```

Expected: FAIL because resume and legacy continuation still wait on an embedded-provider response.

- [ ] **Step 3: Migrate both approval entry paths**

Keep the existing approval validation and `resolveAgenticApprovalRunContext` call. Derive the persisted prompt fields explicitly:

```ts
const previousRun = approvalContext.previousRun;
const previousWorkspaceRun = approvalContext.previousWorkspaceRun;
const previousPrompt = String(
  previousRun?.prompt ||
  previousRun?.task ||
  previousWorkspaceRun?.prompt ||
  previousWorkspaceRun?.task ||
  ''
);
const previousRawPrompt = String(
  previousRun?.raw_prompt ||
  previousRun?.rawPrompt ||
  previousRun?.prompt ||
  previousWorkspaceRun?.rawPrompt ||
  previousWorkspaceRun?.raw_prompt ||
  previousWorkspaceRun?.prompt ||
  ''
);
const previousEvents = Array.isArray(previousWorkspaceRun?.events)
  ? previousWorkspaceRun.events
  : Array.isArray(previousRun?.events)
    ? previousRun.events
    : [];
const previousLastSequence = Math.max(
  Number(previousWorkspaceRun?.lastSequence || previousWorkspaceRun?.last_sequence || 0),
  Number(previousRun?.lastSequence || previousRun?.last_sequence || 0),
  ...previousEvents.map((event) => Number(event?.ipcSequence || event?.ipc_sequence || 0)),
  0
);
```

Replace each local-provider request with:

```ts
continuation = startDesktopAgenticExecution({
  workspace,
  run: {
    ok: true,
    runId,
    workspaceId: workspace.id,
    threadId,
    model,
    status: 'running',
    prompt: previousPrompt,
    rawPrompt: previousRawPrompt,
    events: previousEvents,
    lastSequence: previousLastSequence,
    startedAt: new Date().toISOString()
  },
  messages: buildAgenticApprovalResumePlaceholderMessages(),
  approvalResume: buildAgenticApprovalResumeMetadata(approval),
  maxSteps: asPositiveInt(p, 'maxSteps', 60, 90)
});
```

Remove `stream`, `streamRequestId`, embedded-provider SSE parsing, and synchronous final-result assembly from both handlers. Keep thread/model mismatch errors synchronous, before coordinator reservation.

The coordinator must retain the previous event journal and start continuation sequencing at `previousLastSequence + 1`; approval resume reuses the same `runId`, so resetting to sequence 1 would cause the renderer to discard every resumed event as a duplicate.

After all three desktop paths have migrated, delete `agenticStreamStatus` from `src/ipc.ts`; no non-Agentic handler uses it.

- [ ] **Step 4: Verify GREEN**

Run:

```powershell
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:agentic-approval-resume
npm.cmd run smoke:agentic-approval-safety
```

Expected: approval execution still happens, continuation is accepted immediately, model/thread locks remain enforced, and terminal results arrive through storage and Agentic IPC events.

- [ ] **Step 5: Commit approval migration**

```powershell
git add src/ipc.ts scripts/smoke-agentic-ipc-local-provider.ts
git commit -m "refactor(agentic): detach approval resume transport"
```

---

### Task 5: Move the renderer to sequenced Agentic IPC events

**Files:**
- Modify: `preload.ts:37-44,119-128`
- Modify: `renderer/state.ts:145-160`
- Modify: `renderer/app.ts:260-269,331-365`
- Modify: `renderer/shared/agentic-events.ts:62-220`
- Modify: `renderer/features/chat/controller.ts:1-80,404-408`
- Modify: `renderer/features/agentic/index.ts:199-299`
- Modify: `renderer/features/agentic/run-controller.ts:296-825`
- Modify: `renderer/features/agentic/workspace.ts:102-203,250-280`
- Modify: `renderer/features/agentic/transcript.ts:1196-1207`
- Modify: `renderer/features/agentic/smoke-hook.ts:1-210`
- Modify: `scripts/smoke-agentic-entry-contract.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`

**Interfaces:**
- Produces: `appApi.onAgenticRunEvent(listener)` over `agentic:run-event`.
- Produces: `agenticFeature.handleRunEvent(envelope)`.
- Consumes: envelopes `{ runId, workspaceId, threadId, sequence, event }` and snapshots with `lastSequence` and events containing `ipcSequence`.
- Removes: desktop Agentic dependence on `agenticStreamRequestId` and Chat's delegation to `agenticFeature.handleStream`.

- [ ] **Step 1: Write failing preload and renderer contract assertions**

Update `scripts/smoke-agentic-entry-contract.ts` and `scripts/smoke-agentic-workspace-ui.ts` to require:

```ts
assert(/onAgenticRunEvent/.test(preload), 'preload run-event subscription missing');
assert(/agentic:run-event/.test(preload), 'preload run-event channel missing');
assert(/handleRunEvent/.test(agenticControllerSource), 'Agentic run-event handler missing');
assert(!/agenticStreamRequestId/.test(stateSource), 'Agentic state must not own provider stream ids');
assert(!/handleAgenticStream/.test(agenticControllerSource), 'legacy Agentic provider stream handler remains');
```

Update `scripts/smoke-renderer-agentic.ts` to send envelopes directly:

```ts
controller.handleRunEvent({
  runId: 'run-current',
  workspaceId: state.agenticWorkspaceId,
  threadId: state.agenticThreadId,
  sequence: 1,
  event: { type: 'text_delta', step: 1, text: 'live answer', ipcSequence: 1 }
});
controller.handleRunEvent({
  runId: 'run-current',
  workspaceId: state.agenticWorkspaceId,
  threadId: state.agenticThreadId,
  sequence: 1,
  event: { type: 'text_delta', step: 1, text: 'duplicate', ipcSequence: 1 }
});
assert.equal(state.agenticRuns[0].liveOutput, 'live answer', 'duplicate sequence must be ignored');
```

Add a `run_terminal` envelope assertion that clears `agenticRunning`, sets the stored status/final text, and preserves all prior events.

Add two race assertions:

- Start with no local run row, deliver live sequence 2, then resolve a previously started snapshot request containing only sequence 1. Assert the live handler creates a placeholder row and the merged run contains both sequences exactly once.
- Make the fake `startAgenticRun` implementation deliver `run_terminal` before its accepted promise resolves. Assert the acceptance path does not set `agenticRunning` back to `true` or replace the terminal status.

- [ ] **Step 2: Run renderer smokes to verify RED**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-agentic-entry-contract.js
node build/scripts/smoke-agentic-workspace-ui.js
node build/scripts/smoke-renderer-agentic.js
```

Expected: FAIL because the preload bridge and renderer still use `provider:chat-stream` plus `agenticStreamRequestId`.

- [ ] **Step 3: Expose and register the dedicated IPC channel**

In `preload.ts` add:

```ts
onAgenticRunEvent: (listener) => {
  const wrapped = (_event, payload) => listener(payload);
  ipcRenderer.on('agentic:run-event', wrapped);
  return () => ipcRenderer.removeListener('agentic:run-event', wrapped);
},
```

In `renderer/app.ts`, register this listener before workspace restoration or run refresh:

```ts
if (typeof appApi.onAgenticRunEvent === 'function') {
  appApi.onAgenticRunEvent(agenticFeature.handleRunEvent);
}
```

In the `createChatFeature` call, leave only the label port:

```ts
agenticPorts: {
  eventLabel: agenticFeature.eventLabel
}
```

In `renderer/features/chat/controller.ts`, delete only the early branch that delegates a matching `agenticStreamRequestId`; keep processing `event.agentic` for Chat-owned provider responses.

- [ ] **Step 4: Make event merging sequence-aware**

In `renderer/shared/agentic-events.ts`, add:

```ts
function agenticEventIpcSequence(event) {
  const value = Number(event?.ipcSequence || event?.ipc_sequence || 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
```

Before fingerprint comparison in `mergeAgenticEventListsPreservingLocal`, skip an incoming event when a local event has the same positive `ipcSequence`. When delta rows merge, set the merged sequence to the larger input sequence:

```ts
merged.ipcSequence = Math.max(
  agenticEventIpcSequence(row),
  agenticEventIpcSequence(event)
);
```

Export `agenticEventIpcSequence` and add direct assertions in `scripts/smoke-renderer-agentic.ts` that snapshot/live copies with the same sequence produce one event.

Wire the helper through the existing feature dependency path:

1. Import `agenticEventIpcSequence` from `renderer/shared/agentic-events.ts` in `renderer/app.ts` and pass it to `createAgenticFeature` beside the merge helpers.
2. Destructure it in `createAgenticFeature`, then pass it into `createAgenticWorkspace`.
3. Destructure it in `createAgenticWorkspace` and use it when rebuilding snapshot watermarks in Step 6.

- [ ] **Step 5: Replace the Agentic stream handler and accepted-result finalization**

In renderer state, replace `agenticStreamRequestId` with:

```ts
agenticRunLastSequenceById: {},
```

Rename `handleAgenticStream` to `handleAgenticRunEvent`. Its guard and unwrap become:

```ts
function handleAgenticRunEvent(envelope) {
  const runId = String(envelope?.runId || '').trim();
  const workspaceId = String(envelope?.workspaceId || '').trim();
  const threadId = String(envelope?.threadId || '').trim();
  const sequence = Math.max(0, Number(envelope?.sequence || 0));
  if (!runId || !sequence) return;
  const currentWorkspaceId = String(state.agenticWorkspaceId || '').trim();
  if (workspaceId && currentWorkspaceId && workspaceId !== currentWorkspaceId) return;
  const seen = Number(state.agenticRunLastSequenceById?.[runId] || 0);
  if (sequence <= seen) return;
  const agentic = envelope.event && typeof envelope.event === 'object'
    ? envelope.event
    : null;
  if (!agentic) return;
  if (!(Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
    .some((run) => agenticRunIdValue(run) === runId)) {
    state.agenticRuns = [{
      runId,
      workspaceId,
      workspace_id: workspaceId,
      threadId,
      thread_id: threadId,
      status: 'running',
      finalText: '',
      liveOutput: '',
      liveThinking: '',
      agenticEvents: []
    }, ...(Array.isArray(state.agenticRuns) ? state.agenticRuns : [])].slice(0, 100);
  }
  state.agenticRunLastSequenceById = {
    ...(state.agenticRunLastSequenceById || {}),
    [runId]: sequence
  };
  // Reuse the existing Agentic event rendering branches with this runId.
}
```

Handle `run_terminal` before the ordinary activity branch:

```ts
if (agentic.type === 'run_terminal') {
  const output = agentic.output && typeof agentic.output === 'object' ? agentic.output : {};
  updateAgenticRun(runId, {
    status: String(output.status || 'failed'),
    finalText: String(output.finalText || ''),
    error: String(output.error || ''),
    errorDetails: output.errorDetails || null,
    completedAt: output.completedAt || new Date().toISOString()
  });
  if (String(state.agenticRunId || '') === runId) state.agenticRunning = false;
}
```

Change start and approval resume payloads to omit `stream` and `streamRequestId`. Treat their return as acceptance only: validate `accepted === true`, reconcile a returned `runId` if needed, but do not set status back to `running` or overwrite a row that a fast terminal event already completed. In start/resume `finally`, do not clear `agenticRunning`; clear it only for synchronous rejection or terminal/cancel processing.

In `renderer/features/agentic/index.ts`, expose the renamed controller entry point:

```ts
handleRunEvent: controller.handleRunEvent,
```

and remove the old `handleStream` return. In `renderer/features/agentic/transcript.ts`, remove the provider-stream condition from `agenticInputBlocked` so the function becomes:

```ts
function agenticInputBlocked(run = activeAgenticRun()) {
  const status = String(run?.status || '').trim().toLowerCase();
  return state.agenticRunning === true ||
    state.agenticCanceling === true ||
    status === 'running' ||
    status === 'queued' ||
    status === 'pending' ||
    status === 'waiting_approval';
}
```

- [ ] **Step 6: Reconcile active snapshots after renderer reload**

In `refreshAgenticRuns`, preserve existing local merge behavior, then derive the active run and sequence watermarks from refreshed snapshots:

```ts
for (const run of runs) {
  const runId = agenticRunIdValue(run);
  const lastSequence = Math.max(
    Number(run?.lastSequence || run?.last_sequence || 0),
    ...(Array.isArray(run?.events) ? run.events.map(agenticEventIpcSequence) : [0])
  );
  if (runId && lastSequence > 0) {
    state.agenticRunLastSequenceById[runId] = Math.max(
      Number(state.agenticRunLastSequenceById[runId] || 0),
      lastSequence
    );
  }
}
const running = runs.find((run) => String(run?.status || '') === 'running') || null;
state.agenticRunning = Boolean(running);
if (running) {
  state.agenticRunId = agenticRunIdValue(running);
  state.agenticSelectedRunId = state.agenticRunId;
}
```

Because the live listener is registered before refresh, local live events remain in `localRunById`; `mergeAgenticRunPreservingLocal` combines them with the coordinator snapshot. Positive `ipcSequence` values prevent duplication.

When switching workspace or starting a new conversation, reset `state.agenticRunLastSequenceById = {}` instead of clearing `agenticStreamRequestId`. Update the smoke hook to call `handleRunEvent` with envelopes and remove its synthetic stream request ID setup.

- [ ] **Step 7: Build and verify GREEN**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-completion-ui
```

Expected: live transcript behavior remains, duplicate sequences are ignored, terminal events release the composer, and refreshed active snapshots restore `agenticRunning` without provider stream IDs.

- [ ] **Step 8: Commit renderer migration**

```powershell
git add preload.ts renderer/state.ts renderer/app.ts renderer/shared/agentic-events.ts renderer/features/chat/controller.ts renderer/features/agentic/index.ts renderer/features/agentic/run-controller.ts renderer/features/agentic/workspace.ts renderer/features/agentic/transcript.ts renderer/features/agentic/smoke-hook.ts scripts/smoke-agentic-entry-contract.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-renderer-agentic.ts
git commit -m "feat(agentic): stream desktop progress over IPC"
```

---

### Task 6: Document the split transport and run regression verification

**Files:**
- Modify: `README.md:240`
- Modify: `manual.md:679,780`
- Modify: `docs/superpowers/plans/2026-08-11-agentic-detached-ipc-run.md` only to check completed boxes during execution

**Interfaces:**
- Documents: desktop Main-owned IPC execution versus external REST SSE execution.
- Verifies: upstream per-call streaming, no desktop embedded-provider POST, external REST compatibility, Chat/RAG isolation, cancellation, approval, renderer reload, and shutdown.

- [ ] **Step 1: Update the transport documentation**

Replace the undifferentiated “Agentic is end-to-end SSE” wording with this contract:

```md
Desktop Agentic runs are owned by the Electron main process. Start and approval-resume IPC calls return an accepted state immediately, and live progress is delivered over the dedicated Agentic IPC event channel. No HTTP request to the embedded provider remains open while desktop RAG or tools execute. Renderer reload does not cancel the run; the active snapshot restores missed progress.

Direct external Agentic REST requests remain SSE-only with 15-second heartbeat comments and `X-Accel-Buffering: no`. Every upstream model request still uses streaming for the duration of that individual model call.
```

Keep ordinary Chat `stream: false` JSON compatibility text unchanged.

- [ ] **Step 2: Run the focused transport and lifecycle suite**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-run-service
npm.cmd run smoke:agentic-desktop-run-coordinator
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-approval-resume
npm.cmd run smoke:agentic-cancel
npm.cmd run smoke:agentic-always-streaming
npm.cmd run smoke:provider-stream-resilience
npm.cmd run smoke:main-lifecycle
```

Expected: every command exits 0 with no `SMOKE FAIL:` output.

- [ ] **Step 3: Run isolation regressions**

Run:

```powershell
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:agentic-rag
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:rag-large-stream-budget
npm.cmd run smoke:provider-nonstream-delayed-json
```

Expected: ordinary Chat, RAG Chat, MCP RAG, and non-stream provider behavior remain unchanged.

- [ ] **Step 4: Inspect the completed change**

Run:

```powershell
git diff --check
git status --short --branch
git diff --stat
rg -n "agenticStreamRequestId|handleAgenticStream" renderer preload.ts
rg -n "longLivedFetch\(localProviderChatUrl|postJson\(localProviderChatUrl" src/ipc.ts
```

Expected: no whitespace errors; the two renderer legacy searches return no matches; any remaining local-provider fetch matches in `src/ipc.ts` belong to non-Agentic Chat/Wiki paths, not `agentic:start-run`, `agentic:resume-run`, or approval continuation.

- [ ] **Step 5: Commit documentation and final plan state**

```powershell
git add README.md manual.md docs/superpowers/plans/2026-08-11-agentic-detached-ipc-run.md
git commit -m "docs(agentic): explain detached desktop runs"
```
