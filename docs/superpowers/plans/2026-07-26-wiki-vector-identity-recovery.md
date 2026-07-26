# Wiki Vector Identity Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve and recover the LanceDB table identity after partial vector-drain success, and stop background drains before the embedding host closes.

**Architecture:** Commit a table identity atomically with finalized synced queue markers, add a physical-verification recovery gate for an untracked identity, and add batch-boundary cancellation to background drains. IPC shutdown invokes the drain stop before its promise resolves to the main-process embedding-host shutdown step.

**Tech Stack:** TypeScript, Electron main process, better-sqlite3 transactions, LanceDB, executable smoke scripts.

## Global Constraints

- Preserve CommonJS modules, two-space indentation, semicolons, and single quotes.
- Do not weaken Electron security defaults.
- Do not discard or rebuild verified current-table vectors.
- Fail closed on physical mismatch, verification failure, or vector-state generation races.

---

### Task 1: Atomic table identity and validated recovery

**Files:**
- Modify: `src/wikiStore.ts`
- Modify: `scripts/smoke-wiki-vector-rebuild-batch.ts`

**Interfaces:**
- Consumes: `findPhysicalVectorMismatches(dataRoot, cfg, support)` and `wiki_vector_state.generation`.
- Produces: marker commits that return `syncedCommitted` and `identityRecorded`, plus automatic recovery of an untracked current table.

- [x] **Step 1: Write the failing partial-success and recovery smoke cases**

Add cases that force one singleton upsert to fail after another succeeds, and that construct a persisted `vector_table_identity_untracked` state whose synced rows exist in the fake physical table. Assert literal queue counts, indexed table name, rebuild flag, and upsert counts.

- [x] **Step 2: Run the vector smoke test to verify RED**

Run: `npm.cmd run build:node; node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-rebuild-batch.js`

Expected: FAIL because partial success leaves `indexed_table_name` empty or because the untracked state returns `fullRebuildRequired`.

- [x] **Step 3: Commit identity inside marker finalization**

Extend marker commit options with:

```ts
{
  indexedTableName: string;
  expectedGeneration: number;
  recordIdentity: boolean;
}
```

Count successfully committed `synced` rows. When that count is positive, execute `recordWikiVectorIndexedTable` inside the marker transaction and throw `wiki_vector_incremental_sync_superseded` if the compare-and-set fails.

- [x] **Step 4: Adopt only a physically verified untracked table**

Before returning the full-rebuild-required result, call the physical verifier for eligible blank-identity states. If it verifies every synced row with zero mismatches, call:

```ts
clearWikiVectorFullRebuildRequired(db, initialRebuildState.generation, finalizeTableName);
```

and continue the normal queue drain. Keep all other states fail-closed.

- [x] **Step 5: Run the vector smoke test to verify GREEN**

Run: `npm.cmd run build:node; node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-rebuild-batch.js`

Expected: PASS with partial success retaining one failed queue row and recovery processing only the pending row.

### Task 2: Graceful background vector-drain stop

**Files:**
- Modify: `src/wikiStore.ts`
- Modify: `src/ipc.ts`
- Modify: `scripts/smoke-wiki-vector-rebuild-batch.ts`
- Modify: `scripts/smoke-main-lifecycle.ts` only if lifecycle expectations need adjustment.

**Interfaces:**
- Produces: `stopBackgroundVectorDrains(dataRoot, config): Promise<{ ok: true; stopped: boolean; running: boolean }>`
- Consumes: the existing `input.shouldCancel` queue-drain contract and IPC `beginShutdown()`.

- [x] **Step 1: Write the failing active-background-stop smoke case**

Schedule three one-document batches, block the first fake upsert, request stop, release it, then assert exactly one document was finalized, two remain queued, and later scheduling reports `background_vector_sync_stopping`.

- [x] **Step 2: Run the vector smoke test to verify RED**

Run: `npm.cmd run build:node; node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-rebuild-batch.js`

Expected: FAIL because `stopBackgroundVectorDrains` is not exported.

- [x] **Step 3: Implement terminal cancellation**

Add `stopping` and `cancelRequested` state, pass a composed `shouldCancel` predicate to `retryVectorSyncQueue`, clear timers and pending retries on stop, await `activePromise`, and prevent a stopped state from being re-armed or removed before process exit.

- [x] **Step 4: Wire IPC shutdown**

Import `stopBackgroundVectorDrains` in `src/ipc.ts` and include:

```ts
stopBackgroundVectorDrains(dataRoot, getAppliedConfig())
```

in the promises awaited by `beginShutdown()`. Main-process shutdown already awaits `beginShutdown()` before closing the embedding host.

- [x] **Step 5: Run vector and lifecycle smoke tests to verify GREEN**

Run:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-rebuild-batch.js
node build/scripts/smoke-main-lifecycle.js
node build/scripts/smoke-ipc-contract.js
```

Expected: all commands exit 0.

### Task 3: Regression verification

**Files:**
- Verify: `src/wikiStore.ts`
- Verify: `src/ipc.ts`
- Verify: `scripts/smoke-wiki-vector-rebuild-batch.ts`

**Interfaces:**
- Consumes: completed Task 1 and Task 2 behavior.
- Produces: evidence that the implementation compiles and does not regress adjacent vector recovery.

- [x] **Step 1: Run focused vector recovery tests**

Run:

```powershell
node build/scripts/smoke-wiki-vector-repair-resync.js
node build/scripts/smoke-wiki-vector-drain-batch.js
```

Expected: both commands exit 0.

- [x] **Step 2: Run the complete TypeScript build**

Run: `npm.cmd run build`

Expected: exit 0 with no TypeScript or renderer build error.

- [x] **Step 3: Review the final diff**

Run: `git diff --check; git diff -- src/wikiStore.ts src/ipc.ts scripts/smoke-wiki-vector-rebuild-batch.ts docs/superpowers`

Expected: no whitespace errors and only the approved identity-recovery and shutdown changes.
