# Vector Drain Utility Process Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move automatic `after_commit` vector queue consumption out of the Electron main process while reusing the existing warm embedding host.

**Architecture:** Keep debounce, coalescing, retry, and manual-job exclusion in the main process, but delegate every automatic drain execution to one lazily started, long-lived utility process. The utility process performs SQLite and LanceDB work and requests local embeddings through the existing main-process embedding host with `index` priority.

**Tech Stack:** TypeScript, CommonJS, Electron `utilityProcess`, Node child-process IPC fallback, better-sqlite3, LanceDB, worker threads, executable smoke scripts.

## Global Constraints

- Preserve CommonJS modules, two-space indentation, semicolons, and single quotes.
- Do not weaken Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, or `webSecurity`.
- Move only automatic `after_commit` drains; keep explicit manual drain and rebuild jobs on their existing worker path.
- Do not add a second embedding model or runtime. All local automatic-drain embeddings must use `embedTextsWithHost()` with `index` priority.
- Preserve the current queue schema, vector identity and durable finalize-marker rules, batch-size defaults, retry limit, and semantic-search behavior.
- Never fall back to `retryVectorSyncQueue()` on the Electron main event loop when the process runner is missing or fails.
- Keep automatic and manual LanceDB writers mutually exclusive.
- Treat `build/`, `dist/`, and `output/` as generated artifacts.

---

## File Structure

- Create `src/wikiVectorEmbeddingRpc.ts`: transport-neutral embedding RPC client shared by worker-thread and utility-process vector consumers.
- Create `src/wikiVectorSyncTask.ts`: transport-neutral execution of retry/rebuild vector tasks and rate-limited progress.
- Modify `src/workers/wikiVectorSyncWorker.ts`: retain the existing worker entry point while delegating shared behavior.
- Modify `src/wikiStore.ts`: keep scheduling policy but delegate automatic execution through an injected process runner and use `AbortController` for batch-boundary cancellation.
- Create `src/utilityProcessLauncher.ts`: normalize Electron utility-process and hidden Node child-process launch behavior.
- Modify `src/embeddingProcessLauncher.ts`: delegate existing embedding process launch behavior to the generic launcher without changing its public API.
- Create `src/workers/wikiVectorDrainProcess.ts`: long-lived automatic-drain process entry point and command protocol.
- Create `src/wikiVectorDrainHost.ts`: main-process lifecycle, embedding relay, diagnostics, and scheduler-runner registration.
- Modify `main.ts`: install and close the vector drain host in the required lifecycle order.
- Modify `src/providerServer.ts`: idempotently install the host for provider-server entry paths.
- Modify `src/ipc.ts`: expose vector drain host status through existing status payloads.
- Create `scripts/smoke-wiki-vector-drain-process.ts`: process isolation, reuse, embedding relay, cancellation, crash, and no-inline-fallback coverage.
- Modify adjacent vector, IPC, lifecycle, package, smoke-suite, and product documentation files listed in the tasks below.

---

### Task 1: Process-backed background runner contract

**Files:**
- Modify: `src/wikiStore.ts:3120-3300`
- Modify: `src/wikiStore.ts:10720-10745`
- Modify: `scripts/smoke-wiki-vector-rebuild-batch.ts:150-175`
- Modify: `scripts/smoke-wiki-vector-rebuild-batch.ts:1120-1190`

**Interfaces:**
- Produces: `setBackgroundVectorDrainRunner(runner: Function | null): void`
- Runner signature: `(dataRoot: string, input: object, config: object, options: { signal: AbortSignal }) => Promise<object>`
- Preserves: `scheduleVectorSyncDrain()`, `pauseBackgroundVectorDrains()`, `resumeBackgroundVectorDrains()`, and `stopBackgroundVectorDrains()` public result shapes.

- [ ] **Step 1: Write the failing injected-runner and cancellation smoke cases**

Import `setBackgroundVectorDrainRunner` and install a test runner before the existing background-stop case:

```ts
const {
  retryVectorSyncQueue,
  scheduleVectorSyncDrain,
  setBackgroundVectorDrainRunner,
  stopBackgroundVectorDrains
} = require('../src/wikiStore');

setBackgroundVectorDrainRunner((dataRoot, input, config, options) => {
  assert(options?.signal instanceof AbortSignal, 'background runner should receive an AbortSignal');
  return retryVectorSyncQueue(dataRoot, {
    ...input,
    shouldCancel: () => options.signal.aborted
  }, config);
});
```

Extend the existing stop assertions so the injected runner is called exactly
once, the signal is aborted by `stopBackgroundVectorDrains()`, one batch is
finalized, and two rows remain queued. Add a source-level assertion that the
body of `scheduleVectorSyncDrain()` no longer contains
`retryVectorSyncQueue(runDataRoot`.

- [ ] **Step 2: Run the background scheduler smoke test to verify RED**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-rebuild-batch.js
```

Expected: `SMOKE FAIL:` because `setBackgroundVectorDrainRunner` is not exported
and automatic scheduling still invokes `retryVectorSyncQueue()` inline.

- [ ] **Step 3: Add the runner registration and per-command controller**

Add module state and a strict setter near `backgroundVectorDrains`:

```ts
let backgroundVectorDrainRunner: any = null;

function setBackgroundVectorDrainRunner(runner) {
  backgroundVectorDrainRunner = typeof runner === 'function' ? runner : null;
}
```

Add `activeController: null` to every background drain state. When the timer
fires, create one controller and delegate:

```ts
const controller = new AbortController();
state.activeController = controller;
if (typeof backgroundVectorDrainRunner !== 'function') {
  throw new Error('background_vector_drain_runner_unavailable');
}
const result = await backgroundVectorDrainRunner(
  runDataRoot,
  request,
  runConfig,
  { signal: controller.signal }
);
```

Clear only the matching controller in `finally`. Remove the direct automatic
call to `retryVectorSyncQueue()`.

- [ ] **Step 4: Make pause and stop cancel at a batch boundary**

On pause, preserve pending work, abort the active command, and wait:

```ts
if (state.activeController) {
  state.pending = true;
  state.activeController.abort('background_vector_sync_paused');
}
const active = state.activePromise;
if (active) await active.catch(() => {});
```

On terminal stop, set `stopping`, clear `pending`, abort with
`background_vector_sync_stopping`, and await the active promise. In the
scheduler catch path, treat an aborted non-terminal command as pending without
incrementing `retryCount`; retain the existing capped retry behavior for real
failures.

- [ ] **Step 5: Export the runner setter and verify GREEN**

Add `setBackgroundVectorDrainRunner` beside the existing background drain
exports, then run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-rebuild-batch.js
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-repair-resync.js
```

Expected: both scripts exit 0; the stop case finalizes one batch and the repair
coordinator still balances pause/resume.

- [ ] **Step 6: Commit the scheduler boundary**

```powershell
git add -- src/wikiStore.ts scripts/smoke-wiki-vector-rebuild-batch.ts
git commit -m "refactor: delegate background vector drains"
```

---

### Task 2: Shared vector task and embedding RPC

**Files:**
- Create: `src/wikiVectorEmbeddingRpc.ts`
- Create: `src/wikiVectorSyncTask.ts`
- Modify: `src/workers/wikiVectorSyncWorker.ts`
- Modify: `scripts/smoke-embedding-host-rpc.ts`
- Verify: `scripts/smoke-wiki-vector-sync-worker.ts`

**Interfaces:**
- Produces: `createWikiVectorEmbeddingRpcClient(transport, options?)`
- Transport signature: `{ postMessage(message): void; onMessage(listener): () => void }`
- Produces: `runWikiVectorSyncTask(payload, options): Promise<object>`
- Task options: `{ shouldCancel(): boolean; onStatus(message): void }`
- Preserves all existing `wikiVectorSyncWorker` message shapes.

- [ ] **Step 1: Write the failing transport-neutral embedding RPC test**

Add a fake transport contract test to `smoke-embedding-host-rpc.ts`:

```ts
const listeners = new Set<any>();
const sent: any[] = [];
const transport = {
  postMessage: (message) => sent.push(message),
  onMessage: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
};
const rpc = createWikiVectorEmbeddingRpcClient(transport);
const pending = rpc.embed(['passage'], localEmbeddingConfig(), {
  inputType: 'document'
});
assert(sent[0]?.type === 'embedding_request', 'RPC client should request embeddings');
assert(sent[0]?.priority === 'index', 'document RPC should use index priority');
for (const listener of listeners) {
  listener({
    type: 'embedding_response',
    requestId: sent[0].requestId,
    vectors: [[1, 2, 3]],
    runtimeStatus: { runtimeDevice: 'cpu', fallbackReason: '' }
  });
}
assert(JSON.stringify(await pending) === JSON.stringify([[1, 2, 3]]),
  'RPC response should resolve vectors');
rpc.close(new Error('rpc_test_closed'));
```

Import `createWikiVectorEmbeddingRpcClient` from the new module.

- [ ] **Step 2: Run the embedding RPC smoke test to verify RED**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-embedding-host-rpc.js
```

Expected: FAIL because `src/wikiVectorEmbeddingRpc.ts` does not exist.

- [ ] **Step 3: Implement the transport-neutral embedding client**

Move the pending-request map, request sequencing, option sanitization, priority
selection, timeout normalization, runtime-status cache, response normalization,
and runner registration from `wikiVectorSyncWorker.ts` into
`wikiVectorEmbeddingRpc.ts`.

The exported constructor returns:

```ts
{
  embed: parentEmbeddingRunner,
  runtimeStatus: (config) => embeddingRuntimeStatusByKey.get(
    localEmbeddingRuntimeStatusKey(config)
  ) || null,
  close: (reason = new Error('embedding_rpc_closed')) => {
    unsubscribe();
    for (const pending of embeddingRpcPending.values()) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
    embeddingRpcPending.clear();
  }
}
```

The constructor must call `setLocalEmbeddingRunner(parentEmbeddingRunner)` and
`setLocalEmbeddingRuntimeStatusProvider(...)` so `wikiVectorStore` continues to
route only `local_transformers` requests through the parent.

- [ ] **Step 4: Extract the transport-neutral vector task**

Move payload normalization, progress emission, retry/rebuild dispatch, and
result decoration into `runWikiVectorSyncTask()`:

```ts
async function runWikiVectorSyncTask(payload: any = {}, options: any = {}) {
  const mode = String(payload.mode || 'retry');
  const dataRoot = String(payload.dataRoot || '');
  const wikiConfig = {
    ...asObject(payload.wikiConfig),
    databaseMode: 'file'
  };
  const emitProgress = createProgressEmitter(
    options.onStatus,
    positiveInt(payload.progressIntervalMs, 500, 10000)
  );
  const commonInput = {
    ...(payload.batchSize ? { batchSize: positiveInt(payload.batchSize, 1, 256) } : {}),
    onProgress: emitProgress,
    shouldCancel: options.shouldCancel
  };
  const result = mode === 'rebuild' || mode === 'repair'
    ? await rebuildVectorIndex(dataRoot, {
        ...commonInput,
        forceFullRebuild: payload.forceFullRebuild === true ||
          payload.force_full_rebuild === true,
        mode
      }, wikiConfig)
    : await retryVectorSyncQueue(dataRoot, {
        ...commonInput,
        limit: positiveInt(payload.limit, 1),
        preferDocId: String(payload.preferDocId || payload.docId || '').trim(),
        progressTotal: Number(payload.progressTotal || payload.limit || 0)
      }, wikiConfig);
  return {
    ...result,
    ...(payload.jobId ? { job_id: String(payload.jobId) } : {})
  };
}
```

Keep the existing initial `status` message and progress statistic fields inside
the shared task.

- [ ] **Step 5: Reduce the worker entry point to adapters**

Create the worker transport, install the RPC client, retain
`createWorkerCancelTracker()`, call the shared task, and post unchanged terminal
messages:

```ts
const transport = {
  postMessage: (message) => parentPort?.postMessage(message),
  onMessage: (listener) => {
    parentPort?.on('message', listener);
    return () => parentPort?.off?.('message', listener);
  }
};
createWikiVectorEmbeddingRpcClient(transport);
runWikiVectorSyncTask(workerData, {
  shouldCancel: createWorkerCancelTracker(parentPort, workerData),
  onStatus: (message) => parentPort?.postMessage(message)
}).then(
  (result) => parentPort?.postMessage({ type: 'result', result }),
  (err) => parentPort?.postMessage({
    type: 'error',
    error: normalizeError(err, 'wiki_vector_sync_worker_failed')
  })
);
```

- [ ] **Step 6: Run shared-task and worker regression tests**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-embedding-host-rpc.js
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-sync-worker.js
```

Expected: both exit 0; local embedding messages remain bounded and retain
`index` priority.

- [ ] **Step 7: Commit the shared runtime**

```powershell
git add -- src/wikiVectorEmbeddingRpc.ts src/wikiVectorSyncTask.ts src/workers/wikiVectorSyncWorker.ts scripts/smoke-embedding-host-rpc.ts
git commit -m "refactor: share vector sync runtime"
```

---

### Task 3: Long-lived vector drain utility process and host

**Files:**
- Create: `src/utilityProcessLauncher.ts`
- Modify: `src/embeddingProcessLauncher.ts`
- Create: `src/workers/wikiVectorDrainProcess.ts`
- Create: `src/wikiVectorDrainHost.ts`
- Create: `scripts/smoke-wiki-vector-drain-process.ts`
- Modify: `scripts/smoke-embedding-host-rpc.ts`

**Interfaces:**
- Produces: `startUtilityProcess(options): ChildLike`
- Produces: `createWikiVectorDrainHost(dependencies?)`
- Produces singleton APIs: `installWikiVectorDrainHost()`, `closeWikiVectorDrainHost(options?)`, `getWikiVectorDrainHostStatus()`
- Consumes: `setBackgroundVectorDrainRunner()` and `embedTextsWithHost()`
- Process protocol: `drain`, `cancel`, `embedding_response`, `embedding_error`, and `shutdown` commands; `ready`, `status`, `embedding_request`, `result`, `error`, and `shutdown-complete` events.

- [ ] **Step 1: Write the failing host and real-process smoke coverage**

Create `smoke-wiki-vector-drain-process.ts` with two layers:

1. A fake `EventEmitter` process passed to `createWikiVectorDrainHost()` that
   asserts lazy start, one process reused across two drain commands, embedding
   relay through the injected host function, `index` priority, abort-to-cancel,
   fresh config snapshots, malformed-message tolerance, embedding rejection,
   request timeout, crash rejection, fresh process after crash, and shutdown.
   Add a `startProcess` variant that throws and assert the active call rejects
   with `wiki_vector_drain_process_start_failed`. Assert
   `getStatus().lastError` records each terminal host failure; Task 1's
   source-level assertion remains the no-inline-fallback guard.
2. A real fallback child process started from
   `build/src/workers/wikiVectorDrainProcess.js`. Create one local-transformer
   queue row, reply to its `embedding_request` with `smokeEmbeddingVector()`,
   and assert:

```ts
assert(ready.pid !== process.pid, 'automatic drain must run in another PID');
assert(result?.ok && Number(result.processed || 0) === 1,
  `process drain should complete: ${JSON.stringify(result)}`);
assert(mainTimerTicks > 0, 'main event loop timer should tick during process work');
assert(secondReadyPid === ready.pid, 'the process should be reused between commands');
```

Terminate the real child in `finally`, restore
`LOCAL_RAG_TRANSFORMERS_MODEL_PATH`, and prefix every failure with
`SMOKE FAIL:`.

Pass a fake Electron `utilityProcess` to `startUtilityProcess()` and assert its
`fork()` receives `serviceName: 'PersonalArchive Vector Drain'`, inherited
environment values, and ignored stdio. This covers the packaged launcher path
without starting a second real Electron application.

Extend `smoke-embedding-host-rpc.ts` after its existing explicit prewarm. Run a
fake vector process through `createWikiVectorDrainHost()` while injecting the
real `embeddingHost.embedTextsWithHost` function. Have the fake vector process
request one local embedding and complete after receiving the response. Assert
that `FakeEmbeddingProcess.instances.length` remains `1` and the new embedding
telemetry entry has `coldStart === false`.

- [ ] **Step 2: Build and run the new smoke test to verify RED**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-drain-process.js
```

Expected: FAIL because the launcher, host, and process entry point do not exist.

- [ ] **Step 3: Add the generic utility-process launcher**

Implement one normalized launcher:

```ts
function startUtilityProcess(options: any = {}) {
  const modulePath = String(options.modulePath || '');
  if (!modulePath) throw new Error('utility_process_module_required');
  const utilityProcess = options.utilityProcess || electronUtilityProcess();
  if (utilityProcess && typeof utilityProcess.fork === 'function') {
    return utilityProcess.fork(modulePath, [], {
      cwd: String(options.cwd || process.cwd()),
      env: { ...process.env, ...(options.env || {}) },
      serviceName: String(options.serviceName || 'PersonalArchive Utility'),
      stdio: ['ignore', 'ignore', 'ignore']
    });
  }
  const child = fork(modulePath, [], {
    cwd: String(options.cwd || process.cwd()),
    env: { ...process.env, ...(options.env || {}) },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  (child as any).postMessage = (message) => {
    if (!child.connected) throw new Error('utility_process_disconnected');
    child.send(message);
  };
  return child;
}
```

Change `startEmbeddingProcess()` to call this function with its current module
path and `PersonalArchive Embedding` service name. Preserve
`startEmbeddingProcess(options)` and its utility-process injection used by
existing tests.

- [ ] **Step 4: Implement the long-lived process entry point**

Normalize `process.parentPort` and child-process IPC into the transport required
by `createWikiVectorEmbeddingRpcClient()`. Maintain one `activeCommand` with a
cancel flag. For `drain`:

```ts
const result = await runWikiVectorSyncTask({
  ...message.payload,
  mode: 'retry'
}, {
  shouldCancel: () => activeCommand?.canceled === true,
  onStatus: (status) => postToParent({
    ...status,
    commandId
  })
});
postToParent({ type: 'result', commandId, result, pid: process.pid });
```

Reject a concurrent command with `wiki_vector_drain_process_busy`. On
`cancel`, set the matching active flag. On `shutdown`, wait for the active
command chain, call `closeWikiVectorDbs()` and `closeAllAppDbs()`, emit
`shutdown-complete`, and exit 0.

- [ ] **Step 5: Implement the main-process vector drain host**

`createWikiVectorDrainHost()` accepts injectable `startProcess`, `embedTexts`,
`getRuntimeStatus`, and timeouts. Its `run()` method:

```ts
async function run(dataRoot, input, config, options: any = {}) {
  if (state === 'stopping' || state === 'stopped') {
    throw new Error('wiki_vector_drain_host_stopping');
  }
  if (activeCommand) throw new Error('wiki_vector_drain_host_busy');
  const child = await ensureReadyProcess();
  return new Promise((resolve, reject) => {
    const commandId = `vector_drain_${++commandSeq}`;
    activeCommand = { commandId, resolve, reject, signal: options.signal };
    bindAbort(activeCommand, child);
    child.postMessage({
      type: 'drain',
      commandId,
      payload: { ...input, dataRoot, wikiConfig: config?.wiki || config }
    });
  });
}
```

Handle `embedding_request` by calling the injected embedding host with the
message config and:

```ts
{
  ...message.options,
  priority: 'index'
}
```

Post vectors plus `getEmbeddingHostRuntimeStatus(config)`. Unexpected exit
rejects the active command, records `lastError`, clears the process reference,
and allows the next scheduler retry to create a new process. `close()` sends
cancel, waits for the active command, sends shutdown, waits for exit, and kills
only after the configured timeout.

`installWikiVectorDrainHost()` is idempotent and registers the singleton
`run()` with `setBackgroundVectorDrainRunner()`. Status returns:

```ts
{
  state,
  processRunning: Boolean(processState && !processState.exited),
  pid: Number(processState?.pid || 0),
  active: Boolean(activeCommand),
  commandCount,
  restartCount,
  lastError
}
```

- [ ] **Step 6: Run process, embedding-host, and scheduler tests**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-drain-process.js
node build/scripts/run-electron-node.js build/scripts/smoke-embedding-host-rpc.js
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-rebuild-batch.js
```

Expected: all exit 0; the real process reports a distinct PID, the fake host
reuses one process and relays embeddings, and embedding host telemetry tests
remain green.

- [ ] **Step 7: Commit the process host**

```powershell
git add -- src/utilityProcessLauncher.ts src/embeddingProcessLauncher.ts src/workers/wikiVectorDrainProcess.ts src/wikiVectorDrainHost.ts scripts/smoke-wiki-vector-drain-process.ts scripts/smoke-embedding-host-rpc.ts
git commit -m "feat: run automatic vector drains in utility process"
```

---

### Task 4: Startup, manual-job coordination, diagnostics, and shutdown

**Files:**
- Modify: `main.ts:13-17`
- Modify: `main.ts:119-180`
- Modify: `main.ts:690-705`
- Modify: `main.ts:740-760`
- Modify: `src/providerServer.ts:1-15`
- Modify: `src/providerServer.ts:2567-2572`
- Modify: `src/ipc.ts:20-35`
- Modify: `src/ipc.ts:1390-1430`
- Modify: `src/ipc.ts:3410-3422`
- Modify: `scripts/smoke-main-lifecycle.ts`
- Modify: `scripts/smoke-ipc-contract.ts`
- Modify: `scripts/smoke-sqlite-lifecycle.ts`

**Interfaces:**
- Consumes: `installWikiVectorDrainHost()`, `closeWikiVectorDrainHost()`, and `getWikiVectorDrainHostStatus()`
- Preserves: `createBeforeQuitHandler()` dependency injection and current provider close behavior.
- Produces: `vectorDrainHost` in `app:get-status` and `wiki:stats` payloads.

- [ ] **Step 1: Write failing startup and lifecycle assertions**

In `smoke-main-lifecycle.ts`, inject:

```ts
closeWikiVectorDrainHostFn: async () => calls.push('vector-drain'),
```

Require this order:

```ts
assert(
  calls.join(',') ===
    'ipc,provider:start,vector-drain,embedding,provider:done,wiki-vector,sqlite,quit',
  `shutdown order mismatch: ${calls.join(',')}`
);
```

In `smoke-sqlite-lifecycle.ts`, assert the source installs the vector host
before `initWiki()`, closes it before `closeEmbeddingHostFn()`, and closes
LanceDB/SQLite afterward. In `smoke-ipc-contract.ts`, assert both status
handlers include `getWikiVectorDrainHostStatus()`.

- [ ] **Step 2: Run lifecycle and IPC tests to verify RED**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-main-lifecycle.js
node build/scripts/smoke-sqlite-lifecycle.js
node build/scripts/smoke-ipc-contract.js
```

Expected: failures for the missing vector-host lifecycle and status wiring.

- [ ] **Step 3: Install the host before Wiki scheduling**

Import the singleton APIs in `main.ts`, call:

```ts
installEmbeddingHost();
installWikiVectorDrainHost();
initWiki(dataRoot, config);
```

Also call the idempotent installer at the beginning of
`startProviderServer()` immediately after `installEmbeddingHost()` so standalone
provider-server paths do not leave the scheduler without a process runner.

- [ ] **Step 4: Close the vector process before the embedding host**

Add `closeWikiVectorDrainHostFn` to `createBeforeQuitHandler()` dependencies and
run:

```ts
await runStep('stopping_vector_drain', () => closeWikiVectorDrainHostFn());
await runStep('stopping_gpu', () => closeEmbeddingHostFn({
  onProgress: (progress) => emitProgress({
    ...progress,
    elapsedMs: Date.now() - startedAt
  })
}));
```

Keep `beginShutdown()` first so it cancels automatic and manual vector work
before process shutdown. Preserve the existing concurrent provider-close
promise and close storage/database after both vector and embedding hosts.

- [ ] **Step 5: Add read-only diagnostic status**

Return:

```ts
vectorDrainHost: typeof getWikiVectorDrainHostStatus === 'function'
  ? getWikiVectorDrainHostStatus()
  : null
```

from both `app:get-status` and `wiki:stats`. Do not add a new renderer panel or
change Admin layout.

- [ ] **Step 6: Run lifecycle, IPC, and manual coordination tests**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-main-lifecycle.js
node build/scripts/smoke-sqlite-lifecycle.js
node build/scripts/smoke-ipc-contract.js
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-manual-drain.js
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-repair-resync.js
```

Expected: all exit 0; shutdown ordering includes vector drain before embedding,
and manual jobs remain mutually exclusive with automatic drains.

- [ ] **Step 7: Commit lifecycle integration**

```powershell
git add -- main.ts src/providerServer.ts src/ipc.ts scripts/smoke-main-lifecycle.ts scripts/smoke-ipc-contract.ts scripts/smoke-sqlite-lifecycle.ts
git commit -m "feat: integrate vector drain process lifecycle"
```

---

### Task 5: Product documentation and regression verification

**Files:**
- Modify: `package.json:145-165`
- Modify: `scripts/smoke-all.ts:100-115`
- Modify: `manual.md:448-480`
- Modify: `manual.md:563-572`
- Modify: `rag.md:221-230`
- Verify: all implementation and focused smoke files from Tasks 1-4

**Interfaces:**
- Produces: `npm run smoke:wiki-vector-drain-process`
- Documents: automatic drain process boundary and warm embedding reuse.

- [ ] **Step 1: Register the new smoke test**

Add:

```json
"smoke:wiki-vector-drain-process": "npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-drain-process.js"
```

beside the vector worker smoke scripts, and add:

```ts
electronScript('smoke-wiki-vector-drain-process'),
```

to the corresponding vector section in `smoke-all.ts`.

- [ ] **Step 2: Document the runtime boundary**

Update `manual.md` and `rag.md` to state:

- automatic `after_commit` queue consumption runs in a dedicated, lazily
  started process;
- SQLite/LanceDB drain work does not run on the Electron main event loop;
- local embedding requests are relayed to the existing shared warm embedding
  process with `index` priority; and
- explicit manual drain/rebuild continues to use the managed worker path.

Do not change configuration tables because no new setting is introduced.

- [ ] **Step 3: Run the focused vector and lifecycle suite**

Run:

```powershell
npm.cmd run smoke:wiki-vector-drain-process
npm.cmd run smoke:embedding-host-rpc
npm.cmd run smoke:wiki-vector-sync-worker
npm.cmd run smoke:wiki-vector-rebuild-batch
npm.cmd run smoke:wiki-vector-repair-resync
npm.cmd run smoke:wiki-vector-drain-batch
npm.cmd run smoke:wiki-vector-queue-plan
npm.cmd run smoke:main-lifecycle
npm.cmd run smoke:ipc-contract
npm.cmd run smoke:sqlite-lifecycle
```

Expected: every command exits 0 and no script prints `SMOKE FAIL:`.

- [ ] **Step 4: Run the complete build and inspect the diff**

Run:

```powershell
npm.cmd run build
git diff --check
git status --short
git diff --stat 05f8e9e
```

Expected: build exits 0, `git diff --check` prints nothing, and the diff contains
only the approved vector process, tests, lifecycle wiring, and documentation.

- [ ] **Step 5: Commit documentation and smoke registration**

```powershell
git add -- package.json scripts/smoke-all.ts manual.md rag.md
git commit -m "docs: document vector drain process"
```

- [ ] **Step 6: Record final verification evidence**

Run:

```powershell
git status --short --branch
git log -6 --oneline --decorate
```

Expected: the worktree is clean, `main` contains the design and implementation
plan commits plus the five task commits, and no generated `build/` output is
tracked.
