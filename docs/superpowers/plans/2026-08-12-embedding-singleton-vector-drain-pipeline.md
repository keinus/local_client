# Embedding Singleton and Vector Drain Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preload the one shared local embedding runtime without blocking startup, batch ordinary token-aware chunk validation, and overlap vector preparation, embedding, and LanceDB writes with bounded memory.

**Architecture:** Add an application-facing embedding singleton facade over the existing utility-process host, plus a small startup helper that launches warm-up without awaiting it. Extract chunk construction and bounded pipeline orchestration into focused modules; `wikiVectorStore` adapts them to tokenizer, embedding, and LanceDB operations, while `wikiStore` retains queue CAS, recursive failure isolation, durable staging, and finalization.

**Tech Stack:** Electron 41, TypeScript/CommonJS, Node utility processes and worker threads, `@huggingface/transformers`, `@lancedb/lancedb`, `better-sqlite3`, executable smoke scripts, existing production-path benchmark.

## Global Constraints

- Keep CommonJS modules, 2-space indentation, semicolons, and single quotes.
- Do not weaken Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, or `webSecurity` defaults.
- Background embedding preparation must never delay provider listening or renderer window creation.
- Keep exactly one local embedding utility process and one loaded model runtime.
- Preserve priority order `probe`, `query`, `index`, `default`; an active inference batch remains non-preemptible.
- Preserve E5 body limit 384 tokens, overlap 48-64 tokens where applicable, total model input limit 512 tokens, Markdown boundary preference, deterministic offsets, and UTF-16 surrogate safety.
- Keep the existing vector table fingerprint and output schema; fast-path chunk boundaries must match the exact path for accepted fixtures.
- Keep vector writes bounded to 32 documents and 512 KiB of source bodies.
- Permit only one active tokenizer call for the shared tokenizer instance, one embedding request in the host, and one LanceDB writer per table.
- Preserve automatic/manual drain exclusion, queue snapshot CAS, recursive binary failure isolation, durable finalize markers, batch-boundary cancellation, and shutdown ordering.
- Do not implement cross-revision vector reuse, queue schema changes, larger durable write limits, set-based SQLite rewrites, multiple embedding processes, or retrieval/ranking changes.

## File Structure

- Create `src/embeddingRuntime.ts`: application-facing singleton state, generation control, warm-up joining, retry, facade telemetry, reset, and close.
- Create `src/appEmbeddingStartup.ts`: non-blocking startup warm-up policy and logging.
- Modify `src/embeddingHost.ts`: accept warm-up priority/kind and expose host telemetry to the facade without changing host queue ownership.
- Modify `main.ts`, `src/providerServer.ts`, `src/ipc.ts`, `src/wikiVectorDrainHost.ts`, `scripts/benchmark-wiki-vector-drain.ts`, and `scripts/benchmark-wiki-search-fusion.ts`: migrate application consumers to the facade.
- Create `src/wikiVectorChunker.ts`: pure Markdown candidate generation, batched verification, exact fallback, chunk statistics, and deterministic chunk records.
- Modify `src/wikiVectorStore.ts`: load the tokenizer once per preparation window, call the chunker, split vector preparation from physical writes, and expose phase telemetry.
- Create `src/wikiVectorPipeline.ts`: bounded one-lookahead preparation/write coordinator with cancellation and high-water metrics.
- Modify `src/wikiStore.ts`: feed existing write groups through the pipeline while retaining staging, recursive retry, and finalization.
- Modify `src/wikiVectorEmbeddingRpc.ts`, `src/workers/wikiVectorDrainProcess.ts`, and `src/workers/wikiVectorSyncWorker.ts`: relay optional host telemetry and use the same pipeline path in automatic and explicit jobs.
- Create `scripts/smoke-embedding-runtime.ts`: singleton, generation, retry, and non-blocking startup coverage.
- Modify `scripts/smoke-embedding-host-rpc.ts` and `scripts/smoke-main-lifecycle.ts`: host compatibility and shutdown/startup integration coverage.
- Modify `scripts/smoke-wiki-vector-chunks.ts`: fast-path equality, tokenizer call reduction, and fallback coverage.
- Create `scripts/smoke-wiki-vector-pipeline.ts`: barrier-based overlap, backpressure, single-writer, cancellation, and error coverage.
- Modify `scripts/smoke-wiki-vector-drain-batch.ts`, `scripts/smoke-wiki-vector-rebuild-batch.ts`, `scripts/smoke-wiki-vector-drain-process.ts`, and `scripts/smoke-wiki-vector-sync-worker.ts`: queue durability and process/worker integration coverage.
- Modify `scripts/benchmark-wiki-vector-drain.ts`, `package.json`, and `manual.md`: phase metrics, runnable scripts, and startup behavior documentation.

---

### Task 1: Embedding Runtime Singleton Facade

**Files:**
- Create: `src/embeddingRuntime.ts`
- Modify: `src/embeddingHost.ts:424-477, 637-647`
- Create: `scripts/smoke-embedding-runtime.ts`
- Modify: `scripts/smoke-embedding-host-rpc.ts:194-337`
- Modify: `package.json:178-183`

**Interfaces:**
- Consumes: `installEmbeddingHost()`, `embedTextsWithHost()`, `embedTextsWithHostTelemetry()`, `prewarmEmbeddingHost()`, `resetEmbeddingHost()`, `closeEmbeddingHost()`, `getEmbeddingHostRuntimeStatus()`, and `getEmbeddingHostTelemetry()` from `src/embeddingHost.ts`.
- Consumes: `localEmbeddingRuntimeStatusKey()`, `setLocalEmbeddingRunner()`, and `setLocalEmbeddingRuntimeStatusProvider()` from `src/wikiVectorStore.ts` so ordinary semantic and vector-store calls enter the facade without importing it back into the store.
- Produces: `createEmbeddingRuntime(dependencies?)`, `installEmbeddingRuntime()`, `startEmbeddingRuntime(config, options?)`, `embedTextsWithRuntime(texts, config, options?)`, `embedTextsWithRuntimeTelemetry(texts, config, options?)`, `getEmbeddingRuntimeStatus(config?)`, `resetEmbeddingRuntime(reason?)`, and `closeEmbeddingRuntime(options?)`.
- State result: `{ state, generation, fingerprint, startedAt, readyAt, lastError, runtimeStatus, telemetry }`, where `state` is `idle|loading|ready|failed|stopping|stopped`.

- [ ] **Step 1: Write the failing singleton smoke test**

Create `scripts/smoke-embedding-runtime.ts` with dependency-controlled promises. Verify concurrent starts join one preparation, failure permits retry, an old generation cannot overwrite new state, and concurrent calls never install or close the host twice.

```ts
const assert = require('node:assert/strict');
const { createEmbeddingRuntime } = require('../src/embeddingRuntime');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function main() {
  const first = deferred();
  let starts = 0;
  let installs = 0;
  const runtime = createEmbeddingRuntime({
    installHost: () => { installs += 1; },
    prewarmHost: async () => { starts += 1; return first.promise; },
    embedHost: async (texts) => texts.map(() => [1, 0]),
    embedHostTelemetry: async (texts) => ({ vectors: texts.map(() => [1, 0]), telemetry: { queueWaitMs: 0 } }),
    runtimeFingerprint: () => 'local-e5',
    runtimeStatus: () => ({ runtimeDevice: 'cpu' }),
    hostTelemetry: () => ({ last: null }),
    resetHost: () => {},
    closeHost: async () => ({ ok: true })
  });
  runtime.install();
  runtime.install();
  const a = runtime.start({ embeddingProvider: 'local_transformers' });
  const b = runtime.start({ embeddingProvider: 'local_transformers' });
  assert.equal(a, b);
  assert.equal(installs, 1);
  assert.equal(starts, 1);
  first.resolve({ ok: true, runtimeStatus: { runtimeDevice: 'cpu' } });
  await a;
  assert.equal(runtime.status().state, 'ready');
}

main().then(() => console.log(JSON.stringify({ ok: true }))).catch((err) => {
  console.error(`SMOKE FAIL: ${err.stack || err}`);
  process.exit(1);
});
```

Extend the same file with a rejected first preparation followed by a successful second preparation, then reset during a delayed preparation and assert the delayed completion does not change the new generation. Also call `close()` concurrently and assert both callers join one `closeHost()` invocation. A disabled, remote, or `semanticSearchEnabled: false` configuration must return a skipped result without invoking `prewarmHost()`.

- [ ] **Step 2: Register and run the smoke test to verify it fails**

Add this script entry:

```json
"smoke:embedding-runtime": "npm run build:node && node build/scripts/smoke-embedding-runtime.js"
```

Run: `npm.cmd run smoke:embedding-runtime`

Expected: FAIL because `../src/embeddingRuntime` does not exist.

- [ ] **Step 3: Extend host warm-up options without changing queue semantics**

Change `prewarmEmbeddingHost()` so startup can use `index` while Admin retains `probe`:

```ts
const priority = normalizePriority(cleanOptions.priority || 'probe', {
  inputType: cleanOptions.inputType || 'query'
});
const result: any = await embedTextsWithHostTelemetry([text], cleanConfig, {
  inputType: String(cleanOptions.inputType || 'query'),
  priority,
  hostRequestKind: String(cleanOptions.hostRequestKind || 'prewarm').slice(0, 32),
  ...(cleanOptions.timeoutMs ? { timeoutMs: cleanOptions.timeoutMs } : {})
});
```

Keep the existing already-warm check, `prewarmByKey`, telemetry, timeout, and process lifecycle behavior.

- [ ] **Step 4: Implement the facade with one preparation Promise per generation/fingerprint**

Implement `createEmbeddingRuntime()` as a dependency-injectable closure. The core start path must set state before calling the dependency and must remove a rejected joinable Promise:

```ts
function start(config: any = {}, options: any = {}) {
  install();
  if (!isLocalEmbeddingConfig(config)) {
    return Promise.resolve({ ok: true, skipped: true, reason: 'embedding_runtime_not_local' });
  }
  if (state === 'stopping' || state === 'stopped') {
    return Promise.reject(new Error('embedding_runtime_stopping'));
  }
  const fingerprint = runtimeFingerprint(config);
  const key = `${generation}:${fingerprint}`;
  if (preparations.has(key)) return preparations.get(key);
  state = 'loading';
  activeFingerprint = fingerprint;
  startedAt = Date.now();
  const observedGeneration = generation;
  const task = Promise.resolve(prewarmHost(config, {
    priority: String(options.priority || 'index'),
    inputType: 'query',
    hostRequestKind: String(options.hostRequestKind || 'startup_warmup'),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {})
  })).then((result) => {
    if (generation === observedGeneration) {
      state = 'ready';
      readyAt = Date.now();
      lastError = '';
    }
    return result;
  }, (err) => {
    if (generation === observedGeneration) {
      state = 'failed';
      lastError = String(err?.message || err || 'embedding_runtime_failed');
    }
    throw err;
  }).finally(() => {
    if (preparations.get(key) === task) preparations.delete(key);
  });
  preparations.set(key, task);
  return task;
}
```

`embed()` must join an active matching warm-up, but it must not create a dummy warm-up when the runtime is idle or retrying after failure. In those states the real host embed request performs model loading and updates facade state from its completion.

`install()` calls the low-level host installer once and then installs facade-backed store hooks:

```ts
function install() {
  if (installed) return false;
  installed = true;
  installHost();
  setLocalEmbeddingRunner((texts, config, options) => embed(texts, config, options));
  setLocalEmbeddingRuntimeStatusProvider((config) => status(config).runtimeStatus || null);
  return true;
}
```

- [ ] **Step 5: Run singleton and host tests**

Run:

```powershell
npm.cmd run smoke:embedding-runtime
npm.cmd run smoke:embedding-host-rpc
```

Expected: both PASS; the host RPC smoke still reports one process, warm reuse, priority order, telemetry, and stopped lifecycle.

- [ ] **Step 6: Commit the singleton facade**

```powershell
git add src/embeddingRuntime.ts src/embeddingHost.ts scripts/smoke-embedding-runtime.ts scripts/smoke-embedding-host-rpc.ts package.json
git commit -m "feat: add singleton embedding runtime facade"
```

---

### Task 2: Non-Blocking Startup and Consumer Migration

**Files:**
- Create: `src/appEmbeddingStartup.ts`
- Modify: `main.ts:14-20, 698-750`
- Modify: `src/providerServer.ts:9-10, 2585-2588`
- Modify: `src/ipc.ts:24-31, 1034, 1309-1341, 1630-1632, 2541-2547, 2998-3000, 3683-3692`
- Modify: `src/wikiVectorDrainHost.ts:1-8, 100-132`
- Modify: `scripts/benchmark-wiki-vector-drain.ts:23-25, 386-552`
- Modify: `scripts/benchmark-wiki-search-fusion.ts:9, 258-282`
- Modify: `scripts/smoke-main-lifecycle.ts`
- Modify: `scripts/smoke-embedding-runtime.ts`

**Interfaces:**
- Consumes: the singleton facade from Task 1.
- Produces: `startBackgroundEmbeddingRuntime(config, logger, runtime?) -> { started: boolean, promise: Promise<any> }`.
- Consumer rule: normal application modules no longer import public embedding operations directly from `embeddingHost`; only `embeddingRuntime.ts` and host-focused smoke tests do.

- [ ] **Step 1: Add a failing non-blocking startup test**

Extend `scripts/smoke-embedding-runtime.ts` with a delayed runtime and synchronous marker assertions:

```ts
const { startBackgroundEmbeddingRuntime } = require('../src/appEmbeddingStartup');
const gate = deferred();
const logRows = [];
let invoked = false;
const started = startBackgroundEmbeddingRuntime(
  { wiki: { semanticSearchEnabled: true, embeddingProvider: 'local_transformers' } },
  { info: (message) => logRows.push(String(message)) },
  { start: () => { invoked = true; return gate.promise; } }
);
assert.equal(started.started, true);
assert.equal(invoked, true);
assert.equal(typeof started.promise?.then, 'function');
assert.equal(gate.settled, undefined);
gate.resolve({ ok: true });
await started.promise;
```

Add a rejection case and assert the returned Promise rejects while the helper's attached logging path records `embedding background warmup failed`; callers in `main.ts` intentionally do not await the Promise.

- [ ] **Step 2: Run the startup smoke to verify it fails**

Run: `npm.cmd run smoke:embedding-runtime`

Expected: FAIL because `src/appEmbeddingStartup.ts` does not exist.

- [ ] **Step 3: Implement the startup helper**

```ts
const { startEmbeddingRuntime } = require('./embeddingRuntime');

function startBackgroundEmbeddingRuntime(config: any = {}, logger: any = null, runtime: any = {}) {
  const start = typeof runtime.start === 'function' ? runtime.start : startEmbeddingRuntime;
  const promise = Promise.resolve(start(config, {
    priority: 'index',
    inputType: 'query',
    hostRequestKind: 'startup_warmup'
  }));
  void promise.catch((err) => {
    logger?.info?.(`embedding background warmup failed: ${String(err?.message || err)}`);
  });
  return { started: true, promise };
}

module.exports = { startBackgroundEmbeddingRuntime };
```

- [ ] **Step 4: Start warm-up after config/database initialization without awaiting it**

In `main.ts`, install the facade and call the helper after `initializeAppDb()` and before `initWiki()`:

```ts
installEmbeddingRuntime();
installWikiVectorDrainHost();
const embeddingStartup = startBackgroundEmbeddingRuntime(config, logger);
void embeddingStartup.promise.catch(() => {});
initWiki(dataRoot, config);
```

Keep provider startup and `createWindow()` outside any `await` on embedding preparation. Replace shutdown calls with `closeEmbeddingRuntime()` while preserving vector-drain-before-embedding ordering.

- [ ] **Step 5: Migrate all application-facing consumers**

Use these mappings:

```text
installEmbeddingHost             -> installEmbeddingRuntime
embedTextsWithHost               -> embedTextsWithRuntime
embedTextsWithHostTelemetry      -> embedTextsWithRuntimeTelemetry
getEmbeddingHostRuntimeStatus    -> getEmbeddingRuntimeStatus(config).runtimeStatus
getEmbeddingHostTelemetry        -> getEmbeddingRuntimeStatus(config).telemetry
prewarmEmbeddingHost             -> startEmbeddingRuntime
resetEmbeddingHost               -> resetEmbeddingRuntime
closeEmbeddingHost               -> closeEmbeddingRuntime
```

At the `wiki:prewarm-embedding` Admin handler, call `startEmbeddingRuntime()` with `priority: 'probe'`, `inputType: 'query'`, and `hostRequestKind: 'admin_warmup'`. Startup alone uses `index`; do not allow the generic mapping to silently downgrade Admin probe priority. Preserve `force` and timeout options.

In `wikiVectorDrainHost.handleEmbeddingRequest()` and `ipc.handleWorkerEmbeddingRequest()`, call `embedTextsWithRuntimeTelemetry()` and include its telemetry in the response:

```ts
const out = await embedTextsWithRuntimeTelemetry(message.texts || [], config, options);
postMessage(current.child, {
  type: 'embedding_response',
  commandId,
  requestId,
  vectors: out.vectors,
  telemetry: out.telemetry || null,
  runtimeStatus: getEmbeddingRuntimeStatus(config).runtimeStatus || {}
});
```

Update both real benchmark modes to install/close the facade. Keep low-level host imports only in `embeddingRuntime.ts`, `embeddingHost.ts`, and host-specific smoke tests. Verify this rule with:

```powershell
rg -n "embeddingHost" main.ts src scripts --glob "*.ts"
```

Expected: production imports appear only in `src/embeddingRuntime.ts`; direct imports in `src/embeddingHost.ts` itself and host-focused smoke tests are allowed.

- [ ] **Step 6: Add source/lifecycle assertions and run tests**

In `scripts/smoke-main-lifecycle.ts`, assert the startup source calls `startBackgroundEmbeddingRuntime` before `startProviderServer` and `createWindow`, and does not await that call. Also assert shutdown still places vector drain before embedding runtime.

Run:

```powershell
npm.cmd run smoke:embedding-runtime
npm.cmd run smoke:main-lifecycle
npm.cmd run smoke:embedding-host-rpc
npm.cmd run smoke:wiki-vector-drain-process
```

Expected: all PASS; the delayed warm-up test completes provider/window markers before the warm-up gate resolves.

- [ ] **Step 7: Commit startup and consumer migration**

```powershell
git add src/appEmbeddingStartup.ts main.ts src/providerServer.ts src/ipc.ts src/wikiVectorDrainHost.ts scripts/benchmark-wiki-vector-drain.ts scripts/benchmark-wiki-search-fusion.ts scripts/smoke-main-lifecycle.ts scripts/smoke-embedding-runtime.ts
git commit -m "feat: warm shared embedding runtime at startup"
```

---

### Task 3: Batched Tokenizer Fast Path with Exact Fallback

**Files:**
- Create: `src/wikiVectorChunker.ts`
- Modify: `src/wikiVectorStore.ts:6-33, 360-748, 1398-1467, 1736-1756`
- Modify: `scripts/smoke-wiki-vector-chunks.ts:25-364, 421-467`

**Interfaces:**
- Consumes: an already-loaded tokenizer callback compatible with `@huggingface/transformers`.
- Produces: `buildWikiVectorChunksExact(doc, tokenizer)`, `buildWikiVectorChunkWindow(docs, tokenizer, options?)`, and metrics `{ tokenizerBatches, exactFallbackDocs, fastPathDocs, preparedChunks }`.
- Window result: `{ documents: Array<{ doc, chunks, path: 'fast'|'exact' }>, metrics }` with existing chunk fields `chunk_id`, `chunk_index`, `start_offset`, `end_offset`, and `text`.

- [ ] **Step 1: Write failing fast-path equality and batching assertions**

In `scripts/smoke-wiki-vector-chunks.ts`, record tokenizer invocations by call rather than only flattened strings:

```ts
let tokenizerInvocations: Array<{ rows: string[], options: any }> = [];
// Inside the fake tokenizer:
tokenizerInvocations.push({ rows: [...rows], options: { ...options } });
```

Create four ordinary Markdown fixtures whose metadata fits 128 tokens and whose character candidates already satisfy body/passage/overlap budgets. Index once through the exact exported helper and once through the window helper, then assert:

```ts
assert.deepEqual(fastBoundaries, exactBoundaries);
assert(fastMetrics.fastPathDocs === ordinaryDocs.length);
assert(fastMetrics.exactFallbackDocs === 0);
assert(tokenizerInvocations.some((call) => call.rows.length > 3));
assert(fastTokenizerInvocationCount < exactTokenizerInvocationCount);
```

Keep the existing dense CJK, metadata-heavy, punctuation, long-whitespace, supplementary-Unicode, boundary retrieval, overlap, and determinism assertions. Add `exactFallbackDocs >= 2` for the intentionally difficult fixtures.

- [ ] **Step 2: Run the chunk smoke to verify it fails**

Run: `npm.cmd run smoke:wiki-vector-chunks`

Expected: FAIL because the window helper and fast-path metrics do not exist.

- [ ] **Step 3: Extract the current exact algorithm without behavioral changes**

Move the existing constants and helpers from `wikiVectorStore.ts` into `wikiVectorChunker.ts`, including E5 limits, Markdown/UTF-16 boundary functions, tokenizer count helpers, metadata fitting, verified chunk fitting, verified overlap, and chunk ID construction. Export the exact entry point:

```ts
async function buildWikiVectorChunksExact(doc, tokenizer) {
  const body = String(doc?.body_markdown || doc?.body_text || '');
  const fallback = passageMetadataText(doc);
  const metadataText = tokenizer && body.trim()
    ? await fitE5PassageTextToBudget(tokenizer, fallback, E5_METADATA_TARGET_TOKENS)
    : fallback;
  const boundaries = tokenizer
    ? await tokenChunkBoundaries(body, tokenizer, metadataText)
    : markdownChunkBoundaries(body);
  return chunksFromBoundaries(doc, body, metadataText, boundaries);
}
```

Run the existing chunk smoke immediately after extraction and confirm all pre-existing assertions pass before adding the fast path.

- [ ] **Step 4: Implement bounded candidate collection and one batched verification call**

For each ordinary document, create character candidates with the same initial `preferredChunkEnd` and 300-character overlap used by the exact path. Batch metadata, body, passage, and overlap strings in arrays no larger than 128 rows:

```ts
async function countTokenizerRowsBatched(tokenizer, rows, options: any = {}) {
  const batchLimit = Math.max(1, Math.min(128, Number(options.batchLimit || 128)));
  const addSpecialTokens = options.addSpecialTokens === true;
  const counts = [];
  let batches = 0;
  for (let offset = 0; offset < rows.length; offset += batchLimit) {
    const batch = rows.slice(offset, offset + batchLimit);
    let next = null;
    try {
      const tokens = await tokenizer(batch.map((row) => row.text), {
        add_special_tokens: addSpecialTokens,
        padding: false,
        truncation: false,
        return_tensor: false
      });
      batches += 1;
      next = tokenizerBatchTokenCounts(tokens, batch.length);
    } catch {
      return { ok: false, counts: [], batches };
    }
    if (!Array.isArray(next) || next.length !== batch.length) return { ok: false, counts: [], batches };
    counts.push(...next);
  }
  return { ok: true, counts, batches };
}
```

Do not call the existing `tokenizerTokenCounts()` from this fast-path helper because its scalar retry hides malformed batch results. Use separate content-token rows without special tokens for body and overlap. Accept a document only if every invariant in Global Constraints passes and `chunksFromBoundaries()` exactly matches the exact path for the test fixtures. Process rejected documents sequentially through `buildWikiVectorChunksExact()`.

- [ ] **Step 5: Integrate one tokenizer load per document window**

Replace the serial `rowsForDocs()` loop with a call that loads the tokenizer once and requests a chunk window:

```ts
const tokenizer = await loadLocalEmbeddingTokenizer(cfg);
const prepared = await buildWikiVectorChunkWindow(cleanDocs, tokenizer, {
  tokenizerBatchLimit: 128
});
const chunkItems = prepared.documents.flatMap(({ doc, chunks }) => (
  chunks.map((chunk) => ({ doc, chunk }))
));
```

Return chunk metrics alongside rows internally; do not add text fields to LanceDB rows.

- [ ] **Step 6: Run chunk and vector regression tests**

Run:

```powershell
npm.cmd run smoke:wiki-vector-chunks
npm.cmd run smoke:wiki-vector-e5
npm.cmd run smoke:wiki-vector-sync
npm.cmd run smoke:wiki-vector-file-access
```

Expected: all PASS; accepted fast fixtures have exact boundary equality, hard fixtures fall back, and stored rows retain the current schema.

- [ ] **Step 7: Commit the tokenizer fast path**

```powershell
git add src/wikiVectorChunker.ts src/wikiVectorStore.ts scripts/smoke-wiki-vector-chunks.ts
git commit -m "perf: batch vector chunk token validation"
```

---

### Task 4: Bounded Preparation, Embedding, and Write Pipeline

**Files:**
- Create: `src/wikiVectorPipeline.ts`
- Modify: `src/wikiVectorStore.ts:1398-1555`
- Create: `scripts/smoke-wiki-vector-pipeline.ts`
- Modify: `package.json:179-184`

**Interfaces:**
- Consumes: write groups already bounded by `splitVectorWriteGroups()`.
- Produces: `runBoundedVectorPipeline(groups, handlers, options?)` and store adapters `prepareWikiVectorDocs(docs, config, options?)`, `writePreparedWikiVectorDocs(dataRoot, prepared, config, options?)`.
- Prepared result: `{ docs, rows, indexedRevisions, metrics }`.
- Pipeline result: `{ completed, failed, metrics: { preparationMs, embeddingMs, embeddingWaitMs, writeMs, tokenizerBatches, exactFallbackDocs, preparedChunks, embeddedChunks, writtenChunks, maxBufferedDocs, maxBufferedChunks } }`.

- [ ] **Step 1: Write a failing barrier-controlled pipeline smoke**

Create `scripts/smoke-wiki-vector-pipeline.ts` with explicit gates and active counters:

```ts
const assert = require('node:assert/strict');
const { runBoundedVectorPipeline } = require('../src/wikiVectorPipeline');

async function overlapCase() {
  const events = [];
  let activeWrites = 0;
  let maxWrites = 0;
  const releaseWrite = deferred();
  const resultPromise = runBoundedVectorPipeline([[1], [2]], {
    prepare: async (group) => {
      events.push(`prepare:${group[0]}`);
      return { group, docs: group.length, chunks: group.length };
    },
    write: async (prepared) => {
      activeWrites += 1;
      maxWrites = Math.max(maxWrites, activeWrites);
      events.push(`write:${prepared.group[0]}`);
      if (prepared.group[0] === 1) await releaseWrite.promise;
      activeWrites -= 1;
      return { ok: true, count: prepared.chunks };
    },
    commit: async () => {}
  });
  await waitUntil(() => events.includes('prepare:2'));
  assert(events.indexOf('prepare:2') > events.indexOf('write:1'));
  releaseWrite.resolve();
  await resultPromise;
  assert.equal(maxWrites, 1);
}
```

Add cases for preparation failure, write failure callback, cancellation while lookahead preparation is pending, and high-water bounds of one active group plus one lookahead group. Add an adapter-level barrier case using injected chunk-window and embedding handlers: while embedding window 1 is gated, chunk preparation for window 2 must begin; active embedding and active write counters must each remain at one.

- [ ] **Step 2: Register and run the pipeline smoke to verify it fails**

Add:

```json
"smoke:wiki-vector-pipeline": "npm run build:node && node build/scripts/smoke-wiki-vector-pipeline.js"
```

Run: `npm.cmd run smoke:wiki-vector-pipeline`

Expected: FAIL because `src/wikiVectorPipeline.ts` does not exist.

- [ ] **Step 3: Implement the generic one-lookahead coordinator**

Use one next preparation Promise and never start group `index + 2` before group `index` has completed writing:

```ts
async function runBoundedVectorPipeline(groups, handlers, options: any = {}) {
  const rows = Array.isArray(groups) ? groups : [];
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false;
  const startPreparation = (group, index) => Promise.resolve().then(() => handlers.prepare(group, index));
  let nextPreparation = rows.length ? startPreparation(rows[0], 0) : null;
  try {
    for (let index = 0; index < rows.length; index += 1) {
      throwIfCanceled(shouldCancel);
      let prepared;
      try {
        prepared = await nextPreparation;
      } catch (err) {
        nextPreparation = null;
        await handlers.fail(rows[index], err, { stage: 'prepare', index });
        break;
      }
      try {
        const writePromise = Promise.resolve(handlers.write(prepared, index));
        nextPreparation = index + 1 < rows.length
          ? startPreparation(rows[index + 1], index + 1)
          : null;
        const written = await writePromise;
        await handlers.commit(rows[index], prepared, written, index);
      } catch (err) {
        await handlers.fail(rows[index], err, { stage: 'write', index });
        if (nextPreparation) await nextPreparation.catch(() => {});
        nextPreparation = null;
        break;
      }
      throwIfCanceled(shouldCancel);
    }
  } catch (err) {
    if (nextPreparation) await nextPreparation.catch(() => {});
    throw err;
  }
  return buildPipelineResult();
}
```

`throwIfCanceled()` creates an error whose message and `code` are both `job_canceled`. Track active/buffered document and chunk high-water marks inside the coordinator. Error and cancellation paths await any already-started lookahead before discarding it so no unhandled rejection escapes. A completed physical write is committed before the post-write cancellation check.

- [ ] **Step 4: Split vector preparation from physical writes**

Refactor `upsertWikiVectorDocs()` into composable functions:

```ts
async function prepareWikiVectorDocs(docs, config: any = {}, options: any = {}) {
  const chunkWindow = await buildWikiVectorChunkWindow(docs, await loadLocalEmbeddingTokenizer(config), options);
  const rows = [];
  for (const window of splitChunkItems(chunkWindow.documents, embeddingTextBatchSizeFor(config))) {
    options.throwIfCanceled?.();
    const startedAt = performance.now();
    const vectors = await embedTexts(window.map((item) => item.chunk.text), config, {
      inputType: 'document',
      onHostTelemetry: options.onHostTelemetry
    });
    options.metrics.embeddingMs += performance.now() - startedAt;
    rows.push(...rowsFromChunkVectors(window, vectors, config));
  }
  return preparedVectorResult(docs, rows, chunkWindow.metrics, options.metrics);
}

async function writePreparedWikiVectorDocs(dataRoot, prepared, config: any = {}, options: any = {}) {
  const state = await openWikiVectorTableWithState(dataRoot, config, { createRows: prepared.rows });
  if (!state.created && options.appendOnly !== true) {
    await state.table.delete(docIdDeleteFilter(prepared.docs.map((doc) => doc.id)));
  }
  if (!state.created) await state.table.add(prepared.rows);
  return vectorWriteResult(prepared, options);
}
```

Within `prepareWikiVectorDocs`, use a one-window lookahead: start chunking the next document window before awaiting embedding of the current window. Do not start a second tokenizer call until the first tokenizer Promise settles. Accept optional local-only `prepareChunkWindow` and `embedPreparedChunkWindow` function overrides in `options` as deterministic smoke-test seams; production callers use the concrete chunker and singleton runner.

```ts
let nextChunkWindow = prepareChunkWindow(documentWindows[0]);
for (let index = 0; index < documentWindows.length; index += 1) {
  const chunkWindow = await nextChunkWindow;
  nextChunkWindow = index + 1 < documentWindows.length
    ? prepareChunkWindow(documentWindows[index + 1])
    : null;
  const embedded = await embedPreparedChunkWindow(chunkWindow);
  preparedRows.push(...embedded.rows);
}
```

- [ ] **Step 5: Preserve the compatibility wrapper**

Keep `upsertWikiVectorDocs()` as a wrapper used by existing callers and recursive retry:

```ts
async function upsertWikiVectorDocs(dataRoot, docs, config: any = {}, options: any = {}) {
  const prepared = await prepareWikiVectorDocs(docs, config, options);
  return writePreparedWikiVectorDocs(dataRoot, prepared, config, options);
}
```

Export the two new adapters for `wikiStore` integration. Keep index deferral, cache invalidation, append-only behavior, indexed revisions, and empty-row results identical.

- [ ] **Step 6: Run pipeline and store tests**

Run:

```powershell
npm.cmd run smoke:wiki-vector-pipeline
npm.cmd run smoke:wiki-vector-chunks
npm.cmd run smoke:wiki-vector-drain-batch
npm.cmd run smoke:wiki-vector-rebuild-batch
```

Expected: all PASS; pipeline barriers prove overlap and max concurrent writes equals one.

- [ ] **Step 7: Commit pipeline primitives**

```powershell
git add src/wikiVectorPipeline.ts src/wikiVectorStore.ts scripts/smoke-wiki-vector-pipeline.ts package.json
git commit -m "perf: pipeline vector preparation and writes"
```

---

### Task 5: Durable Queue Integration and Embedding Telemetry Relay

**Files:**
- Modify: `src/wikiStore.ts:9006-9261, 9338-9702`
- Modify: `src/wikiVectorEmbeddingRpc.ts:10-126`
- Modify: `src/wikiVectorDrainHost.ts:100-132`
- Modify: `src/ipc.ts:1309-1341`
- Modify: `src/workers/wikiVectorDrainProcess.ts:47-99`
- Modify: `src/workers/wikiVectorSyncWorker.ts:7-24`
- Modify: `scripts/smoke-wiki-vector-drain-batch.ts`
- Modify: `scripts/smoke-wiki-vector-rebuild-batch.ts`
- Modify: `scripts/smoke-wiki-vector-drain-process.ts`
- Modify: `scripts/smoke-wiki-vector-sync-worker.ts`

**Interfaces:**
- Consumes: `runBoundedVectorPipeline()`, `prepareWikiVectorDocs()`, and `writePreparedWikiVectorDocs()` from Task 4.
- Produces: existing drain result plus additive `pipeline` metrics; embedding RPC responses optionally include `telemetry` without changing the `vectors` return contract.
- Failure rule: `retryVectorUpsertBatch()` remains the authoritative recursive binary split fallback.

- [ ] **Step 1: Add failing queue durability and overlap regression cases**

Extend the batch/rebuild smokes with injected preparation/write adapters. Use gates to assert the next group's preparation begins during the previous write, then simulate a write failure for a two-document group and verify the existing binary split writes the good document and marks only the bad document failed.

```ts
assert.equal(maxConcurrentWrites, 1);
assert(events.indexOf('prepare:next') > events.indexOf('write:start:first'));
assert(events.indexOf('prepare:next') < events.indexOf('write:end:first'));
assert.equal(result.processed, 1);
assert.equal(result.failed, 1);
assert.equal(stagedGoodDocIds.has(goodDoc.id), true);
assert.equal(stagedGoodDocIds.has(badDoc.id), false);
```

Add cancellation after the first physical write and assert that write is finalized, later documents remain queued, and result rejection is `job_canceled`.

- [ ] **Step 2: Run focused tests to verify the new cases fail**

Run:

```powershell
npm.cmd run smoke:wiki-vector-drain-batch
npm.cmd run smoke:wiki-vector-rebuild-batch
```

Expected: FAIL because `wikiStore` still loops over `upsertGroups` serially and has no pipeline metrics.

- [ ] **Step 3: Replace the serial upsert-group loop with the bounded coordinator**

Inside `retryVectorSyncQueueBatchUnlocked()`, keep delete processing first, then feed `upsertGroups` to the pipeline:

```ts
const runPipeline = input.runVectorPipeline || runBoundedVectorPipeline;
const prepareVectorDocs = input.prepareVectorDocs || prepareWikiVectorDocs;
const writeVectorDocs = input.writeVectorDocs || writePreparedWikiVectorDocs;
const pipeline = await runPipeline(upsertGroups, {
  prepare: (group) => prepareVectorDocs(group.map((item) => item.doc), cfg, {
    shouldCancel: input.shouldCancel,
    metrics: pipelineMetrics,
    onHostTelemetry: recordHostTelemetry
  }),
  write: (prepared) => writeVectorDocs(dataRoot, prepared, cfg, writeOptions),
  commit: async (group, prepared, out) => {
    recordSuccessfulVectorWrite(group, out, statusWriter, writeStats, stageStats, finalize, stale, writtenDocIds);
  },
  fail: async (group, err) => {
    await retryVectorUpsertBatch(
      dataRoot, cfg, group, failed, stale, statusWriter, writeOptions,
      writeStats, stageStats, finalize, writtenDocIds
    );
  }
}, {
  shouldCancel: input.shouldCancel
});
```

The three function overrides are local test seams only and must never be copied into worker/process messages or renderer IPC payloads. Extract `recordSuccessfulVectorWrite()` from the current post-upsert staging block so the pipeline success and recursive fallback use the same staging rules.

- [ ] **Step 4: Relay optional host telemetry through worker/process RPC**

Keep `embed()` resolving vectors, but store and invoke a local telemetry callback when the response arrives:

```ts
const onHostTelemetry = typeof embedOptions.onHostTelemetry === 'function'
  ? embedOptions.onHostTelemetry
  : null;
pendingByRequestId.set(requestId, { resolve, reject, timer, statusKey, onHostTelemetry });
// On response:
pending.onHostTelemetry?.(msg.telemetry || null);
pending.resolve(Array.isArray(msg.vectors) ? msg.vectors : []);
```

The callback is not included in the serialized `options`. Both `wikiVectorDrainHost` and IPC worker handlers use `embedTextsWithRuntimeTelemetry()` and attach `telemetry` to `embedding_response`.

- [ ] **Step 5: Aggregate additive pipeline metrics into progress and result**

Initialize metrics once per drain and include them without removing current fields:

```ts
const pipelineMetrics = {
  preparationMs: 0,
  embeddingMs: 0,
  embeddingWaitMs: 0,
  writeMs: 0,
  tokenizerBatches: 0,
  exactFallbackDocs: 0,
  preparedChunks: 0,
  embeddedChunks: 0,
  writtenChunks: 0,
  maxBufferedDocs: 0,
  maxBufferedChunks: 0
};
```

Sum `telemetry.queueWaitMs` into `embeddingWaitMs`. Add `pipeline: { ...pipelineMetrics }` to batch, aggregate, progress, and final drain results. Progress callbacks remain observational and rate-limited.

- [ ] **Step 6: Run process, worker, durability, cancellation, and lifecycle tests**

Run:

```powershell
npm.cmd run smoke:wiki-vector-drain-batch
npm.cmd run smoke:wiki-vector-rebuild-batch
npm.cmd run smoke:wiki-vector-drain-process
npm.cmd run smoke:wiki-vector-sync-worker
npm.cmd run smoke:wiki-vector-manual-drain
npm.cmd run smoke:wiki-vector-repair-resync
npm.cmd run smoke:worker-cancel
npm.cmd run smoke:main-lifecycle
```

Expected: all PASS; completed writes finalize, canceled/unwritten documents remain queued, binary retry isolates failures, and automatic/manual paths share metrics.

- [ ] **Step 7: Commit queue integration**

```powershell
git add src/wikiStore.ts src/wikiVectorEmbeddingRpc.ts src/wikiVectorDrainHost.ts src/ipc.ts src/workers/wikiVectorDrainProcess.ts src/workers/wikiVectorSyncWorker.ts scripts/smoke-wiki-vector-drain-batch.ts scripts/smoke-wiki-vector-rebuild-batch.ts scripts/smoke-wiki-vector-drain-process.ts scripts/smoke-wiki-vector-sync-worker.ts
git commit -m "perf: overlap vector drain pipeline stages"
```

---

### Task 6: Benchmark, Documentation, and Full Verification

**Files:**
- Modify: `scripts/benchmark-wiki-vector-drain.ts:42-74, 303-378, 447-527`
- Modify: `manual.md:410-441, 543-561`
- Modify: `package.json`

**Interfaces:**
- Consumes: final drain `pipeline` metrics and singleton status from Tasks 1-5.
- Produces: benchmark JSON with the existing fields plus `pipeline`, and user documentation describing background singleton preparation and bounded vector pipelining.

- [ ] **Step 1: Add benchmark assertions for phase telemetry**

After the production drain, require finite non-negative fields and preserve raw values in output:

```ts
const pipeline = drain.pipeline || {};
for (const field of [
  'preparationMs', 'embeddingMs', 'embeddingWaitMs', 'writeMs',
  'tokenizerBatches', 'exactFallbackDocs', 'preparedChunks',
  'embeddedChunks', 'writtenChunks', 'maxBufferedDocs', 'maxBufferedChunks'
]) {
  if (!Number.isFinite(Number(pipeline[field])) || Number(pipeline[field]) < 0) {
    throw new Error(`benchmark_pipeline_metric_invalid:${field}:${pipeline[field]}`);
  }
}
```

Include `pipeline` under `result.drain` and retain host/stub request details.

- [ ] **Step 2: Run the short and long stub benchmarks**

Run:

```powershell
npm.cmd run benchmark:wiki-vector-drain -- --mode=stub --fixture=create --docs=32 --chars=1000 --batch-size=32 --search=0
npm.cmd run benchmark:wiki-vector-drain -- --mode=stub --fixture=create --docs=32 --chars=8192 --batch-size=32 --search=0
```

Expected: both exit 0, queue after drain is zero, every pipeline metric is finite, ordinary documents use tokenizer batches, and max buffered values stay within one active group plus one lookahead group.

Record before/after `drain.ms`, `docsPerSecond`, tokenizer batch count, exact fallback count, embedding request count, and write batch count in the implementation handoff.

- [ ] **Step 3: Run a small real-runtime benchmark**

Run:

```powershell
npm.cmd run benchmark:wiki-vector-drain -- --mode=real --fixture=create --docs=4 --chars=4000 --batch-size=4 --device=auto --search=0
```

Expected: exit 0 with one runtime device, zero queue remaining, one singleton process, finite host telemetry, and finite pipeline timing. If WebGPU is unavailable, a successful CPU fallback is acceptable and must be reported.

- [ ] **Step 4: Update the manual**

Document these exact behaviors:

```markdown
- The bundled embedding model begins loading in the background after runtime configuration and database initialization; the window and provider do not wait for it.
- Search, automatic drain, manual drain/rebuild, device probe, and Admin warm-up share one singleton embedding utility process.
- Ordinary document chunk budgets are validated in tokenizer batches; difficult documents automatically use the exact token-budget path.
- Vector preparation, embedding, and LanceDB writes overlap with bounded buffers, one embedding request, and one vector writer.
```

Update the benchmark section to name the additive phase metrics.

- [ ] **Step 5: Run focused and complete verification**

Run:

```powershell
npm.cmd run smoke:embedding-runtime
npm.cmd run smoke:embedding-host-rpc
npm.cmd run smoke:wiki-vector-chunks
npm.cmd run smoke:wiki-vector-pipeline
npm.cmd run smoke:wiki-vector-drain-batch
npm.cmd run smoke:wiki-vector-drain-process
npm.cmd run smoke:wiki-vector-sync-worker
npm.cmd run smoke:wiki-vector-manual-drain
npm.cmd run smoke:wiki-vector-rebuild-batch
npm.cmd run smoke:wiki-vector-repair-resync
npm.cmd run smoke:main-lifecycle
npm.cmd run build
git diff --check
```

Expected: every command exits 0, smoke scripts print no `SMOKE FAIL:`, TypeScript and renderer builds succeed, and `git diff --check` prints nothing.

- [ ] **Step 6: Review scope and commit benchmark/docs**

Verify `git diff --stat` contains no queue schema migration, vector fingerprint change, model change, batch-limit increase, ranking change, or unrelated renderer edit.

```powershell
git add scripts/benchmark-wiki-vector-drain.ts manual.md package.json
git commit -m "docs: document pipelined vector indexing"
```

- [ ] **Step 7: Final branch verification**

Run:

```powershell
git status --short --branch
git log -6 --oneline --decorate
```

Expected: only pre-existing user-owned untracked release archives or unrelated changes remain; the implementation commits are visible in order and no implementation file is left unstaged.
