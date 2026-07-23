# Agentic Thread Model Selection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an Agentic-only model selector whose value is fixed for each Agentic conversation thread and preserved through follow-up turns and approval continuation.

**Architecture:** The renderer owns a new `state.agenticModel` value and derives a thread lock from persisted run records. It reuses the existing provider model catalog but filters new-thread choices to Agentic-capable models. IPC remains the trust boundary: it resolves a previously persisted workspace-thread model, rejects mismatches, and preserves that model for approval continuation.

**Tech Stack:** Electron IPC, TypeScript/CommonJS, renderer-generated HTML, CSS, repository smoke scripts.

## Global Constraints

- Keep Chat `state.model` and Agentic `state.agenticModel` independent.
- Lock one model to each `workspaceId + threadId` after the first run.
- Preserve the original run model for retries and approval continuation.
- Keep locked historical models visible even when absent from the refreshed catalog.
- Do not weaken Electron security defaults or modify generated `build/`, `dist/`, or `output/` files.
- Preserve unrelated working-tree changes in `renderer/app.ts`, `scripts/smoke-agentic-rendering.ts`, and the Chat model synchronization plan.

---

### Task 1: Renderer Agentic model state and thread lock

**Files:**
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `renderer/app.ts`
- Modify: `renderer/styles-v3/50-agentic.css`

**Interfaces:**
- Consumes: `availableModelRecords(): ModelRecord[]`, `findModelRecord(modelId)`, `state.agenticRuns`, `state.agenticThreadId`.
- Produces: `agenticCapableModelRecords()`, `defaultAgenticModelId()`, `agenticThreadModel(threadId?)`, `agenticModelLocked()`, `resolveAgenticModelSelection()`, and `<select id="agenticModelSelect">`.

- [ ] **Step 1: Write failing renderer contract assertions**

Add assertions to `scripts/smoke-agentic-workspace-ui.ts` that require the independent state, selector, helper functions, request payload, pending-run persistence, approval model forwarding, and thread lock:

```ts
assert(/agenticModel:\s*'local-mvp-model'/.test(app), 'independent Agentic model state missing');
assert(/id="agenticModelSelect"/.test(viewSource), 'Agentic model selector missing');
assert(/function\s+agenticThreadModel/.test(app), 'Agentic thread model resolver missing');
assert(/function\s+agenticModelLocked/.test(app), 'Agentic thread model lock helper missing');
assert(/function\s+resolveAgenticModelSelection/.test(app), 'Agentic model selection resolver missing');
assert(/model:\s*agenticModel/.test(startRunSource), 'Agentic start payload should include its selected model');
assert(/model:\s*agenticModel/.test(startRunSource), 'pending Agentic run should retain its model');
assert(/model:\s*targetModel/.test(decideApprovalSource), 'approval continuation should preserve the target run model');
assert(/agentic-model-control/.test(agenticCss), 'Agentic model selector styling missing');
```

- [ ] **Step 2: Run the renderer smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:agentic-workspace-ui
```

Expected: `SMOKE FAIL: independent Agentic model state missing`.

- [ ] **Step 3: Add independent state and model resolution helpers**

In `renderer/app.ts`, initialize `agenticModel` beside the Agentic thread state:

```ts
agenticModel: 'local-mvp-model',
```

Initialize it from the applied default without coupling later Chat changes:

```ts
function applyInitialChatDefaults(config) {
  if (!config || state.chatInitialized) return;
  const defaultModel = String(config?.upstream?.model || '').trim() || 'local-mvp-model';
  state.model = defaultModel;
  state.agenticModel = defaultModel;
  // existing defaults...
}
```

Add helpers near the existing model helpers:

```ts
function agenticCapableModelRecords() {
  return availableModelRecords().filter((row) => normalizeStoredModelMeta(row)?.recommendedForAgentic !== false);
}

function defaultAgenticModelId() {
  const capable = agenticCapableModelRecords();
  const configured = String(
    state.configSnapshot?.saved?.upstream?.model ||
    state.configSnapshot?.applied?.upstream?.model ||
    ''
  ).trim();
  return capable.find((row) => row.id === configured)?.id ||
    capable[0]?.id ||
    configured ||
    fallbackModelId();
}

function agenticThreadModel(threadId = state.agenticThreadId) {
  const wantedThreadId = String(threadId || '').trim();
  if (!wantedThreadId) return '';
  return String(
    (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
      .find((run) => agenticRunThreadId(run) === wantedThreadId && String(run?.model || '').trim())
      ?.model || ''
  ).trim();
}

function agenticModelLocked() {
  return Boolean(agenticThreadModel());
}

function resolveAgenticModelSelection() {
  const lockedModel = agenticThreadModel();
  if (lockedModel) return lockedModel;
  const current = String(state.agenticModel || '').trim();
  const capable = agenticCapableModelRecords();
  return capable.find((row) => row.id === current)?.id ||
    defaultAgenticModelId();
}
```

- [ ] **Step 4: Render and bind the Agentic selector**

Add `renderAgenticModelControl()` beside the Agentic view render helpers. It must include the locked model as a synthetic option if catalog refresh no longer returns it, disable the selector while locked/loading/running, and show `이 대화에서는 모델이 고정됩니다` when locked:

```ts
function renderAgenticModelControl() {
  const lockedModel = agenticThreadModel();
  const selectedModel = lockedModel || resolveAgenticModelSelection();
  const capable = agenticCapableModelRecords();
  const rows = selectedModel && !capable.some((row) => row.id === selectedModel)
    ? [{ ...fallbackModelRecord(), id: selectedModel, label: selectedModel }, ...capable]
    : capable;
  state.agenticModel = selectedModel;
  const disabled = Boolean(lockedModel || state.modelOptionsLoading || agenticInputBlocked());
  return `
    <label class="agentic-model-control">
      <span>모델</span>
      <select id="agenticModelSelect" ${disabled ? 'disabled' : ''}>
        ${rows.map((row) => `<option value="${esc(row.id)}" ${row.id === selectedModel ? 'selected' : ''}>${esc(row.label || row.id)}</option>`).join('')}
      </select>
      <small>${lockedModel ? '이 대화에서는 모델이 고정됩니다' : '첫 실행 후 이 대화에 고정됩니다'}</small>
    </label>
  `;
}
```

Insert `${renderAgenticModelControl()}` in the Agentic composer footer and add
a delegated `change` listener to `view-agentic`:

```ts
document.getElementById('view-agentic')?.addEventListener('change', (event) => {
  if (event.target?.id !== 'agenticModelSelect' || agenticModelLocked()) return;
  state.agenticModel = String(event.target.value || '').trim() || resolveAgenticModelSelection();
  renderAgenticView();
});
```

- [ ] **Step 5: Store and send the model on every Agentic run**

At the beginning of `startAgenticRun()`, resolve the locked/selected model and reject an empty value:

```ts
const modelEl = document.getElementById('agenticModelSelect');
const agenticModel = agenticThreadModel() ||
  String(modelEl?.value || state.agenticModel || '').trim() ||
  resolveAgenticModelSelection();
if (!agenticModel) {
  state.agenticRunEvents = [...state.agenticRunEvents, { type: 'model_error', message: 'Agentic 모델을 선택하세요.' }].slice(-120);
  renderAgenticView();
  return;
}
state.agenticModel = agenticModel;
```

Add `model: agenticModel` to the pending run, the preload request payload, and the final/error renderer run records.

Before `resumeAgenticRun`, resolve the target run model:

```ts
const targetModel = String(targetRun?.model || agenticThreadModel(targetThreadId) || state.agenticModel || '').trim();
```

Pass `model: targetModel` with the approval continuation payload.

- [ ] **Step 6: Synchronize refreshed and new-thread state**

After `refreshAgenticRuns()` assigns `state.agenticRuns`, update only from the current thread:

```ts
const lockedModel = agenticThreadModel();
if (lockedModel) state.agenticModel = lockedModel;
else state.agenticModel = resolveAgenticModelSelection();
```

In `startNewAgenticConversation()`, initialize the newly unlocked thread from
the configured Agentic-capable default:

```ts
state.agenticModel = defaultAgenticModelId();
```

After `refreshRuntimeModels()` finishes updating the shared catalog, rerender
the Agentic view when it is active so its selector receives the same refreshed
records:

```ts
if (state.view === 'agentic') renderAgenticView();
```

- [ ] **Step 7: Add compact Agentic styling**

In `renderer/styles-v3/50-agentic.css`, add:

```css
#view-agentic .agentic-model-control {
  display: grid;
  grid-template-columns: auto minmax(180px, 260px);
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}

#view-agentic .agentic-model-control > span,
#view-agentic .agentic-model-control > small {
  font-size: 11px;
  color: var(--v3-muted);
}

#view-agentic .agentic-model-control > small {
  grid-column: 1 / -1;
}

#view-agentic .agentic-model-control select {
  min-width: 0;
  width: 100%;
}
```

- [ ] **Step 8: Run the renderer smoke and verify GREEN**

Run:

```powershell
npm.cmd run smoke:agentic-workspace-ui
```

Expected: exit code `0` and JSON output with `"ok":true`.

- [ ] **Step 9: Commit renderer behavior**

```powershell
git add -- renderer/app.ts renderer/styles-v3/50-agentic.css scripts/smoke-agentic-workspace-ui.ts
git commit -m "feat(agentic): add thread model selector"
```

---

### Task 2: IPC thread lock and approval model preservation

**Files:**
- Modify: `scripts/smoke-agentic-ipc-local-provider.ts`
- Modify: `src/ipc.ts`

**Interfaces:**
- Consumes: `listWorkspaceAgenticRuns(workspace.root, { threadId, limit })`, existing `agentic:start-run`, and `agentic:resume-run`.
- Produces: `lockedAgenticThreadModel(workspaceRoot, threadId): string`, `agentic_thread_model_mismatch`, and persisted-model-first approval continuation.

- [ ] **Step 1: Write failing IPC assertions**

In `scripts/smoke-agentic-ipc-local-provider.ts`, send `model: 'agentic-smoke-model'` on the first start request and assert:

```ts
assert(provider.calls[0].body?.model === 'agentic-smoke-model', 'selected Agentic model not forwarded');
assert(storedRun?.model === 'agentic-smoke-model', 'workspace history should store selected Agentic model');
```

Call the handler again with the same workspace/thread and `model: 'other-agentic-model'`, then assert it rejects without reaching the provider:

```ts
let mismatchError = '';
try {
  await handler({ sender: { send: () => {} } }, {
    workspaceId: workspace.id,
    prompt: 'Switch models in the same thread.',
    runId: 'agentic_run_model_mismatch',
    model: 'other-agentic-model',
    stream: false,
    threadId: 'agentic-ipc-local-provider-smoke'
  });
} catch (err) {
  mismatchError = String(err?.message || err);
}
assert(mismatchError === 'agentic_thread_model_mismatch', `unexpected model mismatch error ${mismatchError}`);
assert(provider.calls.length === 1, 'model mismatch must not call the provider');
```

Create the approval with `runId: requestedRunId`. Decide it with
`continue: false`, call the registered `agentic:resume-run` handler without a
model, and assert the next provider call still uses `agentic-smoke-model`.

- [ ] **Step 2: Run the IPC smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:agentic-ipc-local-provider
```

Expected: `SMOKE FAIL: selected Agentic model not forwarded` or `SMOKE FAIL: unexpected model mismatch error`.

- [ ] **Step 3: Add the persisted thread model resolver**

In `src/ipc.ts`, add near the Agentic IPC helpers:

```ts
function lockedAgenticThreadModel(workspaceRoot, threadId) {
  const normalizedThreadId = String(threadId || '').trim();
  if (!workspaceRoot || !normalizedThreadId) return '';
  const runs = listWorkspaceAgenticRuns(workspaceRoot, {
    threadId: normalizedThreadId,
    limit: 100
  });
  return String(runs.find((run) => String(run?.model || '').trim())?.model || '').trim();
}
```

- [ ] **Step 4: Enforce the thread lock in start-run**

Resolve `threadId` before `model` inside `agentic:start-run`:

```ts
const threadId = asString(p, 'threadId', 'agentic', 256).trim() || 'agentic';
const requestedModel = asString(p, 'model', '', 256).trim();
const lockedModel = lockedAgenticThreadModel(workspace.root, threadId);
if (requestedModel && lockedModel && requestedModel !== lockedModel) {
  throw new Error('agentic_thread_model_mismatch');
}
const model = lockedModel || requestedModel || String(appliedConfig?.upstream?.model || '').trim();
if (!model) throw new Error('model_required');
```

Keep the existing `body.model` and workspace-run `model` writes unchanged.

- [ ] **Step 5: Preserve the previous model in approval continuation**

Move `previousRun` above model resolution in `agentic:resume-run` and resolve:

```ts
const previousRun = approval.runId ? getAgenticRun(dataRoot, approval.runId, { includeEvents: true }) : null;
const previousWorkspaceRun = approval.runId ? getWorkspaceAgenticRun(workspace.root, approval.runId) : null;
const previousModel = String(previousRun?.model || previousWorkspaceRun?.model || '').trim();
const requestedModel = asString(p, 'model', '', 256).trim();
if (requestedModel && previousModel && requestedModel !== previousModel) {
  throw new Error('agentic_thread_model_mismatch');
}
const model = previousModel || requestedModel || String(appliedConfig?.upstream?.model || '').trim();
if (!model) throw new Error('model_required');
```

- [ ] **Step 6: Run the IPC smoke and verify GREEN**

Run:

```powershell
npm.cmd run smoke:agentic-ipc-local-provider
```

Expected: exit code `0`, `"ok":true`, and the expected provider call count after mismatch rejection.

- [ ] **Step 7: Commit IPC behavior**

```powershell
git add -- src/ipc.ts scripts/smoke-agentic-ipc-local-provider.ts
git commit -m "feat(agentic): enforce thread model lock"
```

---

### Task 3: Integrated verification and documentation

**Files:**
- Modify: `manual.md`
- Verify: `renderer/app.ts`
- Verify: `src/ipc.ts`
- Verify: `scripts/smoke-agentic-workspace-ui.ts`
- Verify: `scripts/smoke-agentic-ipc-local-provider.ts`

**Interfaces:**
- Consumes: completed renderer and IPC behavior.
- Produces: documented user behavior and fresh verification evidence.

- [ ] **Step 1: Document the Agentic model rule**

Add this paragraph to the Agentic usage section of `manual.md`:

```md
Agentic의 모델 선택은 Chat과 독립적입니다. 새 Agentic 대화에서는 첫 실행
전에 모델을 선택할 수 있고, 첫 실행 뒤에는 해당 대화에 모델이 고정됩니다.
다른 모델을 사용하려면 `새 대화`를 시작하세요. 승인 후 재개도 원래 실행
모델을 계속 사용합니다.
```

- [ ] **Step 2: Run focused verification**

Run:

```powershell
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-approval-resume
npm.cmd run smoke:agentic-runtime-loop
```

Expected: every command exits `0`.

- [ ] **Step 3: Run build and diff checks**

Run:

```powershell
npm.cmd run build
git diff --check
git status --short
```

Expected: build exits `0`; `git diff --check` reports no whitespace errors; status contains only intentional feature files plus the preserved unrelated user changes.

- [ ] **Step 4: Commit documentation**

```powershell
git add -- manual.md
git commit -m "docs: explain agentic model locking"
```

- [ ] **Step 5: Review the final diff against the design**

Confirm:

- Chat and Agentic model state are independent.
- Existing Agentic threads recover their persisted model.
- New threads unlock selection.
- Start, follow-up, mismatch, and approval paths preserve one model.
- Non-Agentic catalog rows cannot be selected for new threads.
- Missing historical catalog rows remain visible for locked threads.
- No unrelated working-tree changes are staged or committed.
