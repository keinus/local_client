# Admin Vector Queue Progress Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the durable vector queue total and finalize-pending staged count together in the Admin Queue card.

**Architecture:** Extend the existing `wikiStats.vectorQueue` summary with a durable `staged` count derived from `finalize_pending`. Render `<total> / <staged>` in the existing Admin mini-stat, preferring live drain progress only for the staged half of the display.

**Tech Stack:** TypeScript, Electron renderer DOM templates, better-sqlite3, executable smoke scripts.

## Global Constraints

- Display format is `<total> / <staged>`.
- Display note is `total / staged · <failed> failed`.
- `staged` means embedding/vector write completed but LanceDB finalize and SQLite commit are still pending.
- Do not change IPC routes or vector queue processing behavior.
- Follow the repository's CommonJS, two-space indentation, semicolon, and single-quote style.

---

### Task 1: Durable staged queue statistic

**Files:**
- Modify: `scripts/smoke-wiki-vector-rebuild-batch.ts:747-783`
- Modify: `src/wikiStore.ts:3012-3052`

**Interfaces:**
- Consumes: `vector_sync_queue.finalize_pending`
- Produces: `wikiStats(...).vectorQueue.staged: number`

- [ ] **Step 1: Write the failing statistic assertions**

After the forced finalize failure, assert that the durable summary reports one total row and one staged row. After recovery, assert that both values are zero:

```typescript
const pendingFinalizeStats = wikiStats(finalizeFailureRoot, config).vectorQueue;
assert(Number(pendingFinalizeStats.total || 0) === 1, 'finalize failure should retain one durable queue row');
assert(Number(pendingFinalizeStats.staged || 0) === 1, 'finalize failure should report one durable staged row');
// After recoveredFinalize completes:
const recoveredFinalizeStats = wikiStats(finalizeFailureRoot, config).vectorQueue;
assert(Number(recoveredFinalizeStats.total || 0) === 0, 'finalize recovery should clear the durable queue');
assert(Number(recoveredFinalizeStats.staged || 0) === 0, 'finalize recovery should clear the durable staged count');
```

- [ ] **Step 2: Run the statistic smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:wiki-vector-rebuild-batch
```

Expected: `SMOKE FAIL:` because `vectorQueue.staged` is not yet returned.

- [ ] **Step 3: Add the minimal durable aggregation**

Include `q.finalize_pending` in `vectorQueueSummary()`'s SELECT, count rows where it equals `1`, and return the count:

```typescript
let staged = 0;
for (const row of rows) {
  if (Number(row.finalize_pending || 0) === 1) staged += 1;
  // existing summary logic
}
return {
  total: rows.length,
  staged,
  byOp,
  byStatus,
  reasons: [...reasonCounts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0) || String(a.reason).localeCompare(String(b.reason)))
};
```

- [ ] **Step 4: Run the statistic smoke and verify GREEN**

Run:

```powershell
npm.cmd run smoke:wiki-vector-rebuild-batch
```

Expected: PASS with the existing JSON success output.

- [ ] **Step 5: Commit the durable statistic**

```powershell
git add -- src/wikiStore.ts scripts/smoke-wiki-vector-rebuild-batch.ts
git commit -m "feat: expose staged vector queue count"
```

### Task 2: Admin total/staged display

**Files:**
- Modify: `scripts/smoke-admin-diagnostics-ui.ts:137-147`
- Modify: `renderer/app.ts:4416-4468`

**Interfaces:**
- Consumes: `state.wikiStats.vectorQueue.total`, `state.wikiStats.vectorQueue.staged`, and active drain progress `staged`
- Produces: Queue mini-stat value `<formatted total> / <formatted staged>` and note `total / staged · <formatted failed> failed`

- [ ] **Step 1: Write the failing Admin source assertions**

Add source-contract checks for the durable staged fallback and the requested copy:

```typescript
assert(appText.includes('vectorQueue.staged'), 'Admin should read the durable staged vector count');
assert(appText.includes("'total / staged'"), 'Admin Queue should explain total and staged values');
assert(appText.includes("adminMiniStatHtml('Queue', queueProgressValue"), 'Admin Queue should render combined progress');
```

- [ ] **Step 2: Run the Admin diagnostic smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:admin-diagnostics-ui
```

Expected: `SMOKE FAIL:` because the renderer does not yet read durable staged data or render combined progress.

- [ ] **Step 3: Implement the minimal renderer change**

Keep durable total separate from live remaining, use durable staged as the fallback, and render the combined value:

```typescript
const durableStaged = Math.max(0, Number(vectorQueue.staged || 0));
const liveStaged = Number(activeDrainProgress.staged);
const staged = activeDrain && Number.isFinite(liveStaged)
  ? Math.max(0, liveStaged)
  : durableStaged;
const queueProgressValue = `${formatNumber(durablePending)} / ${formatNumber(staged)}`;
const queueDetail = [
  'total / staged',
  `${formatNumber(failed)} failed`
].join(' · ');
```

Pass `queueProgressValue` to the existing Queue `adminMiniStatHtml()` call.

- [ ] **Step 4: Run build and focused smoke tests**

Run:

```powershell
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:wiki-vector-rebuild-batch
```

Expected: both pass.

- [ ] **Step 5: Commit the Admin display**

```powershell
git add -- renderer/app.ts scripts/smoke-admin-diagnostics-ui.ts
git commit -m "feat: show staged vector queue progress"
```

### Task 3: Final regression verification

**Files:**
- Verify only; no planned source changes

**Interfaces:**
- Consumes: completed Task 1 and Task 2 behavior
- Produces: evidence that build and adjacent vector queue behavior remain healthy

- [ ] **Step 1: Run TypeScript and renderer build**

```powershell
npm.cmd run build
```

Expected: exit code `0`.

- [ ] **Step 2: Run adjacent queue smoke tests**

```powershell
npm.cmd run smoke:wiki-vector-drain-batch
npm.cmd run smoke:wiki-vector-queue-plan
```

Expected: both pass.

- [ ] **Step 3: Review the final diff**

```powershell
git status --short --branch
git diff HEAD~2 --check
git diff HEAD~2 --stat
```

Expected: only the approved statistic, renderer, tests, and planning artifacts are changed; `git diff --check` is clean.
