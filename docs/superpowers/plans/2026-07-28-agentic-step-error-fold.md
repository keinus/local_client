# Agentic Step Error Fold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render retained Agentic errors as closed, step-scoped fold groups with individually inspectable diagnostics.

**Architecture:** Keep Agentic events, `errorLog`, transcript segment creation, cancellation, and history storage unchanged. Pre-index rendered `error` segments by normalized step, place one `<details>` group at the first occurrence of each step, and lazy-hydrate each full diagnostic only when its group opens.

**Tech Stack:** Electron, TypeScript/CommonJS, renderer DOM APIs, CSS, CDP-based smoke tests.

## Global Constraints

- Group all positive-step errors by their exact numeric step.
- Group missing or zero-step errors under one run-level `실행 오류` group.
- Keep every error group closed by default for active, failed, and cancelled runs.
- Preserve each full diagnostic as a distinct escaped entry.
- Do not change Agentic event, cancellation, merge, or history schemas.
- Preserve existing transcript ordering by anchoring a group at its first error.
- Preserve existing error deduplication and stream-error context.
- Do not weaken Electron security defaults.
- Do not commit implementation changes unless the user requests a commit.

---

### Task 1: Add a failing grouped-error rendering regression

**Files:**
- Modify: `scripts/smoke-agentic-rendering.ts`

**Interfaces:**
- Consumes: `window.__agenticSmokeRender.renderRun(run)`.
- Produces: `errorGroupSnapshot`, containing group counts, step labels, closed states, error-entry counts, and expanded diagnostic text.

- [ ] **Step 1: Add a cancelled run with retained errors**

After the existing cancelled-run preservation scenario, render a dedicated run:

```typescript
window.__agenticSmokeRender.renderRun({
  runId: 'agentic_error_group_smoke',
  status: 'cancelled',
  prompt: 'group retained loop errors',
  errorLog: [
    { step: 4, type: 'runtime_retry', status: 'retrying', code: 'retry_one', message: 'first loop failure' },
    { step: 4, type: 'runtime_retry', status: 'retrying', code: 'retry_two', message: 'second loop failure' },
    { step: 4, type: 'runtime_error', status: 'failed', code: 'retry_terminal', message: 'terminal loop failure' },
    { step: 5, type: 'stream_error', status: 'failed', code: 'socket_closed', message: 'later step failure' },
    { step: 0, type: 'run_error', status: 'failed', code: 'cancelled', message: 'cancel summary' }
  ]
});
```

- [ ] **Step 2: Capture the required DOM contract**

Query `[data-agentic-error-group]` and assert:

```typescript
const errorGroups = [...document.querySelectorAll('[data-agentic-error-group]')];
const step4 = document.querySelector('[data-agentic-error-group="step:4"]');
const step5 = document.querySelector('[data-agentic-error-group="step:5"]');
const runLevel = document.querySelector('[data-agentic-error-group="run"]');
```

The snapshot must prove there are three groups; their counts are `3`, `1`, and
`1`; every nested `<details>` is closed; the step titles contain `Step 4 오류`
and `Step 5 오류`; the run-level title contains `실행 오류`; and there are no
standalone `.agentic-segment-error:not(.agentic-error-group)` cards.

Open the Step 4 `<details>`, dispatch its `toggle` event, wait for three
`[data-agentic-error-item]` entries, and capture text containing all three
messages and codes.

- [ ] **Step 3: Add terminal assertions**

Add assertions beside the existing Agentic rendering assertions:

```typescript
assert(result.errorGroupSnapshot?.groups === 3, 'retained errors should render in three step-scoped groups');
assert(result.errorGroupSnapshot?.step4Count === '3', 'step 4 should group three errors');
assert(result.errorGroupSnapshot?.allClosed === true, 'error groups should be closed by default');
assert(result.errorGroupSnapshot?.step4Entries === 3, 'expanded step 4 should expose three distinct errors');
assert(String(result.errorGroupSnapshot?.step4Text || '').includes('retry_one'), 'expanded diagnostics should preserve codes');
assert(String(result.errorGroupSnapshot?.step4Text || '').includes('terminal loop failure'), 'expanded diagnostics should preserve messages');
```

- [ ] **Step 4: Run the focused smoke test and verify RED**

Run:

```powershell
npm.cmd run smoke:agentic-rendering
```

Expected: `SMOKE FAIL` because `[data-agentic-error-group]` does not exist and
the current renderer outputs each full error as a standalone expanded card.

### Task 2: Implement foldable step error groups

**Files:**
- Modify: `renderer/app.ts:8121-8466`
- Modify: `renderer/styles-v3/50-agentic.css:339-400`
- Test: `scripts/smoke-agentic-rendering.ts`

**Interfaces:**
- Produces: `agenticErrorGroupKey(segment): string`, returning `step:N` for a positive step and `run` otherwise.
- Produces: `agenticErrorGroups(segments): Map<string, any[]>`.
- Produces: `renderAgenticErrorGroup(segments, run): string`.
- Consumes: existing `agenticSegmentSummary`, `agenticInlineSummary`, `renderAgenticLazyCodeBlock`, and `handleAgenticLazyDetailsToggle`.

- [ ] **Step 1: Add grouping helpers**

Add helpers near the other transcript grouping functions:

```typescript
function agenticErrorGroupKey(segment) {
  const step = Number(segment?.step || 0) || 0;
  return step > 0 ? `step:${step}` : 'run';
}

function agenticErrorGroups(segments) {
  const groups = new Map();
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (agenticSegmentKind(segment) !== 'error') continue;
    const key = agenticErrorGroupKey(segment);
    groups.set(key, [...(groups.get(key) || []), segment]);
  }
  return groups;
}
```

- [ ] **Step 2: Render one closed details component per group**

Implement `renderAgenticErrorGroup`. Its outer article must expose
`data-agentic-segment-kind="error"`, `data-agentic-error-group`, and
`data-agentic-error-count`. The summary must use the existing
`agentic-segment-summary` structure, show the first error through
`agenticInlineSummary`, and render a danger pill such as `3건`.

The body must contain `.agentic-error-group-list`, with one
`[data-agentic-error-item]` section per segment. Each item renders the full
diagnostic through:

```typescript
renderAgenticLazyCodeBlock(
  segment.text,
  agenticLazyCodeKey(runId, segment.id, 'error')
)
```

Do not add the `open` attribute to `<details>`.

- [ ] **Step 3: Replace standalone error rendering**

In `renderAgenticTranscriptSegmentsFromRows`, create the error map and a
`renderedErrorGroups` set before iterating. When an error segment is reached,
render the full mapped group only for its first key occurrence and skip later
members:

```typescript
if (agenticSegmentKind(segment) === 'error') {
  const key = agenticErrorGroupKey(segment);
  if (!renderedErrorGroups.has(key)) {
    renderedErrorGroups.add(key);
    html.push(renderAgenticErrorGroup(errorGroups.get(key) || [segment], run));
  }
  continue;
}
```

Remove the `kind === 'error'` case from the existing always-expanded
error/recovery/compression branch. Keep recovery and context-compression
behavior unchanged.

- [ ] **Step 4: Add scoped visual separation**

In `renderer/styles-v3/50-agentic.css`, add styles scoped under
`#view-agentic` for:

```css
.agentic-error-group-list
.agentic-error-group-item
.agentic-error-group-item-head
```

Use the existing line, surface, danger, spacing, and monospace tokens. Error
items must be visually distinct without adding another scroll container; the
existing `.agentic-segment-code` max height handles oversized diagnostics.

- [ ] **Step 5: Run the focused smoke test and verify GREEN**

Run:

```powershell
npm.cmd run smoke:agentic-rendering
```

Expected: PASS. The new grouped-error assertions and all existing rendering,
stream-error, cancellation, reasoning, and history assertions pass.

### Task 3: Verify adjacent renderer and cancellation behavior

**Files:**
- No additional files expected.

**Interfaces:**
- Consumes: completed grouped-error renderer behavior.
- Produces: build and smoke-test evidence.

- [ ] **Step 1: Build the project**

```powershell
npm.cmd run build
```

Expected: TypeScript and renderer builds complete without errors.

- [ ] **Step 2: Run Agentic cancellation smoke**

```powershell
npm.cmd run smoke:agentic-cancel
```

Expected: PASS with cancellation still terminating the run and preserving its
history.

- [ ] **Step 3: Run Agentic UI encoding smoke**

```powershell
npm.cmd run smoke:agentic-ui-encoding
```

Expected: PASS with the Korean error-group labels intact.

- [ ] **Step 4: Inspect the final diff**

```powershell
git diff --check
git status --short
git diff -- renderer/app.ts renderer/styles-v3/50-agentic.css scripts/smoke-agentic-rendering.ts
```

Expected: no whitespace errors and only the implementation plan, renderer,
styles, and smoke-test files changed after the already committed design.
