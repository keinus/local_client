# Agentic Focus Canvas and History Overlay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Agentic desktop surface around a wide conversation canvas, a 320px non-resizing history overlay, and a compact 240px Todo/Git inspector that matches the approved image.

**Architecture:** Keep Agentic run, transcript, Todo, Git, approval, IPC, and preload data contracts unchanged. Add a pure history-view module that projects existing renderer state, route interactions through the existing delegated event binder, and change the shell from a three-column grid to a two-column canvas/inspector grid with an absolutely positioned history overlay.

**Tech Stack:** Electron, TypeScript with CommonJS modules, esbuild renderer bundle, HTML template strings, CSS, Node assertion smoke scripts, Chrome DevTools Protocol visual smoke.

## Global Constraints

- The approved visual target is `docs/superpowers/specs/assets/2026-08-09-agentic-focus-canvas-history-overlay.png` at a 1440x900 desktop viewport.
- At 1440px viewport width, the Run canvas must be at least 900px and the Work inspector must be no wider than 248px.
- Opening the 320px history overlay must not change the Run canvas width.
- The history overlay must support search, run selection, new task, Escape close, focus trap, outside/scrim close, and trigger focus restoration.
- Workspace actions must be consolidated into one menu containing `탐색기에서 열기`, `VS Code에서 열기`, and `workspace 변경`.
- The Work inspector must show compact Todo state and `변경 N · staged N` with one `보기` action; full Git file lists and mutations remain in the center `변경` view.
- Do not change run persistence, database schema, provider behavior, preload APIs, IPC contracts, or Git payloads.
- Preserve CommonJS modules, 2-space indentation, semicolons, and single quotes.
- Do not weaken Electron `contextIsolation`, sandboxing, `nodeIntegration: false`, or `webSecurity`.
- Follow test-driven development: every behavior change starts with a smoke assertion that fails for the expected missing behavior.

---

### Task 1: Add renderer-only history and workspace-menu state

**Files:**
- Modify: `scripts/fixtures/renderer-state-defaults.ts`
- Modify: `scripts/smoke-renderer-state.ts`
- Modify: `renderer/state.ts`
- Modify: `renderer/features/agentic/workspace.ts`

**Interfaces:**
- Produces: `state.agenticTaskSearchQuery: string`.
- Produces: `state.agenticWorkspaceMenuOpen: '' | 'canvas' | 'history'` so only the menu beside the clicked trigger opens.
- Preserves: existing `state.agenticTaskInboxOpen` and `state.agenticWorkInspectorOpen` as the canonical overlay open flags.

- [ ] **Step 1: Add failing state-contract assertions**

Add these assertions to `scripts/smoke-renderer-state.ts` after the existing Agentic drawer defaults:

```ts
assert(first.agenticTaskSearchQuery === '', 'Agentic history search should start empty');
assert(first.agenticWorkspaceMenuOpen === '', 'Agentic workspace menu should start closed');
first.agenticTaskSearchQuery = 'history query';
first.agenticWorkspaceMenuOpen = 'canvas';
assert(second.agenticTaskSearchQuery === '', 'Agentic history search state is shared');
assert(second.agenticWorkspaceMenuOpen === '', 'Agentic workspace menu state is shared');
```

- [ ] **Step 2: Run the state smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:renderer-state
```

Expected: `SMOKE FAIL:` because `agenticTaskSearchQuery` and `agenticWorkspaceMenuOpen` are undefined.

- [ ] **Step 3: Add the state defaults in source and fixture**

Add the same defaults next to the existing Agentic drawer state in `renderer/state.ts` and `scripts/fixtures/renderer-state-defaults.ts`:

```ts
agenticCenterView: 'conversation',
agenticTaskInboxOpen: false,
agenticTaskSearchQuery: '',
agenticWorkspaceMenuOpen: '',
agenticWorkInspectorOpen: false,
```

When workspace selection is reset in `renderer/features/agentic/workspace.ts`, clear transient overlay state with the existing drawer reset:

```ts
state.agenticTaskInboxOpen = false;
state.agenticTaskSearchQuery = '';
state.agenticWorkspaceMenuOpen = '';
state.agenticWorkInspectorOpen = false;
```

- [ ] **Step 4: Run the state smoke and verify GREEN**

Run:

```powershell
npm.cmd run smoke:renderer-state
```

Expected: exit code 0 and JSON containing `"ok":true`.

- [ ] **Step 5: Commit the state contract**

```powershell
git add renderer/state.ts renderer/features/agentic/workspace.ts scripts/fixtures/renderer-state-defaults.ts scripts/smoke-renderer-state.ts
git commit -m "feat(agentic): add focus canvas view state"
```

---

### Task 2: Build the pure history-overlay and workspace-menu renderer

**Files:**
- Create: `renderer/features/agentic/history-view.ts`
- Create: `scripts/smoke-agentic-history-view.ts`
- Modify: `renderer/features/agentic/index.ts`
- Modify: `renderer/features/agentic/view.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `state.agenticRuns`, `state.agenticSelectedRunId`, `state.agenticTaskSearchQuery`, `state.agenticWorkspaceMenuOpen`, and existing transcript helpers.
- Produces: `createAgenticHistoryView(dependencies)`.
- Produces: `historyView.filterAgenticHistoryRuns(runs, query)`.
- Produces: `historyView.renderAgenticHistoryList(context)`.
- Produces: `historyView.renderAgenticHistoryOverlay(context)`.
- Produces: `historyView.renderAgenticWorkspaceMenu(hasWorkspace, anchor)`.

- [ ] **Step 1: Create a failing pure-renderer smoke**

Create `scripts/smoke-agentic-history-view.ts` using `loadRendererModule` and assertions equivalent to:

```ts
const { createAgenticHistoryView } = loadRendererModule(
  repoRoot,
  'renderer/features/agentic/history-view.ts'
);
const state = {
  agenticTaskInboxOpen: true,
  agenticTaskSearchQuery: '관리자',
  agenticWorkspaceMenuOpen: 'history',
  agenticSelectedRunId: 'run-2',
  agenticRuns: [
    { runId: 'run-1', prompt: 'Agentic 화면을 재설계해', status: 'running', updatedAt: '2026-08-09T02:24:00.000Z' },
    { runId: 'run-2', prompt: '관리자 설정 화면 개선', status: 'completed', updatedAt: '2026-08-09T00:10:00.000Z' }
  ]
};
const view = createAgenticHistoryView({
  state,
  esc: (value) => String(value),
  escAttr: (value) => String(value),
  formatNumber: (value) => String(value),
  runIdValue: (run) => String(run?.runId || ''),
  runTitle: (run) => String(run?.prompt || ''),
  runTimeLabel: () => '오늘 09:10',
  runPresentation: (run) => ({ status: run.status, statusLabel: run.status === 'completed' ? '완료' : '실행 중', tone: 'good' })
});
const filtered = view.filterAgenticHistoryRuns(state.agenticRuns, state.agenticTaskSearchQuery);
assert(filtered.length === 1 && filtered[0].runId === 'run-2', 'history title search failed');
const overlay = view.renderAgenticHistoryOverlay({ hasWorkspace: true, workspaceTitle: 'local_client' });
assert(overlay.includes('data-agentic-task-search'), 'history search input missing');
assert(overlay.includes('aria-current="true"'), 'selected history row missing');
assert(overlay.includes('탐색기에서 열기') && overlay.includes('VS Code에서 열기') && overlay.includes('workspace 변경'), 'workspace menu actions missing');
```

Register `smoke:agentic-history-view` in `package.json` as:

```json
"smoke:agentic-history-view": "npm run build:node && node build/scripts/smoke-agentic-history-view.js"
```

Add the new script to `scripts/smoke-all.ts` beside the other Agentic renderer smokes.

- [ ] **Step 2: Run the new smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:agentic-history-view
```

Expected: build or smoke failure because `renderer/features/agentic/history-view.ts` does not exist.

- [ ] **Step 3: Implement the pure history renderer**

Create `renderer/features/agentic/history-view.ts` with these exact exported boundaries:

```ts
function createAgenticHistoryView(dependencies: any = {}) {
  const {
    state, esc, escAttr, formatNumber,
    runIdValue, runTitle, runTimeLabel, runPresentation
  } = dependencies;

  function filterAgenticHistoryRuns(runs: any[] = [], query = '') {
    const needle = String(query || '').trim().toLocaleLowerCase('ko-KR');
    if (!needle) return runs;
    return runs.filter((run) => {
      const presentation = runPresentation(run);
      const haystack = `${runTitle(run)} ${presentation.statusLabel}`.toLocaleLowerCase('ko-KR');
      return haystack.includes(needle);
    });
  }

  function renderAgenticWorkspaceMenu(hasWorkspace, anchor = 'canvas') {
    const open = state.agenticWorkspaceMenuOpen === anchor;
    const disabled = hasWorkspace ? '' : ' disabled';
    const descriptionId = `agentic-workspace-menu-description-${anchor}`;
    const unavailableDescription = hasWorkspace ? '' : ` aria-describedby="${descriptionId}"`;
    return `
      <div class="agentic-workspace-menu-shell">
        <button type="button" class="secondary icon-btn" data-agentic-workspace-menu-toggle="${escAttr(anchor)}"
          aria-haspopup="menu" aria-expanded="${open}" aria-label="workspace 메뉴">더보기</button>
        ${open ? `<div class="agentic-workspace-menu" role="menu" data-agentic-workspace-menu>
          <button type="button" role="menuitem" data-agentic-workspace-action="explorer"${unavailableDescription}${disabled}>탐색기에서 열기</button>
          <button type="button" role="menuitem" data-agentic-workspace-action="vscode"${unavailableDescription}${disabled}>VS Code에서 열기</button>
          <button type="button" role="menuitem" data-agentic-workspace-picker>workspace 변경</button>
          ${hasWorkspace ? '' : `<p id="${descriptionId}" class="sr-only">먼저 workspace를 선택하세요.</p>`}
        </div>` : ''}
      </div>
    `;
  }

  function renderAgenticHistoryList() {
    const runs = filterAgenticHistoryRuns(
      Array.isArray(state.agenticRuns) ? state.agenticRuns : [],
      state.agenticTaskSearchQuery
    );
    if (!runs.length) {
      return state.agenticTaskSearchQuery
        ? '<p class="empty-note">일치하는 작업이 없습니다.</p>'
        : '<p class="empty-note">아직 작업 히스토리가 없습니다.</p>';
    }
    return `<div class="agentic-run-list">${runs.map((run) => {
      const runId = runIdValue(run);
      const selected = String(state.agenticSelectedRunId || '') === runId;
      const presentation = runPresentation(run);
      return `<button type="button" class="agentic-run-item ${selected ? 'active' : ''}"
        data-agentic-run-id="${escAttr(runId)}" ${selected ? 'aria-current="true"' : ''}>
        <span class="agentic-run-item-main"><strong>${esc(runTitle(run))}</strong></span>
        <span class="agentic-run-item-meta"><span class="pill ${escAttr(presentation.tone)}">${esc(presentation.statusLabel)}</span>
        <time>${esc(runTimeLabel(run.updatedAt || run.completedAt || run.startedAt || run.createdAt))}</time></span>
      </button>`;
    }).join('')}</div>`;
  }

  function renderAgenticHistoryOverlay(context: any = {}) {
    const workspaceControl = context.hasWorkspace
      ? `<strong>${esc(context.workspaceTitle)}</strong>`
      : '<button type="button" class="secondary slim-btn" data-agentic-workspace-picker>workspace 선택</button>';
    return `<aside id="agenticTaskInbox" class="agentic-task-inbox ${state.agenticTaskInboxOpen ? 'is-open' : ''}"
      data-agentic-task-inbox aria-label="작업 히스토리" aria-hidden="${state.agenticTaskInboxOpen ? 'false' : 'true'}">
      <header class="agentic-task-inbox-head"><h2>작업 히스토리</h2>
        <div><button type="button" class="primary slim-btn" id="newAgenticConversationBtn">새 작업</button>
        <button type="button" class="secondary icon-btn" data-agentic-history-close aria-label="작업 히스토리 닫기">닫기</button></div>
      </header>
      <label class="agentic-history-search"><span class="sr-only">작업 검색</span>
        <input type="search" value="${escAttr(state.agenticTaskSearchQuery || '')}" placeholder="작업 검색" data-agentic-task-search />
      </label>
      <div class="agentic-history-workspace">${workspaceControl}${renderAgenticWorkspaceMenu(context.hasWorkspace, 'history')}</div>
      <div class="agentic-inbox-runs" data-agentic-history-list>${renderAgenticHistoryList()}</div>
    </aside>`;
  }

  return {
    filterAgenticHistoryRuns,
    renderAgenticWorkspaceMenu,
    renderAgenticHistoryList,
    renderAgenticHistoryOverlay
  };
}

module.exports = { createAgenticHistoryView };
```

- [ ] **Step 4: Wire the module into the Agentic feature and shell**

In `renderer/features/agentic/index.ts`, require `createAgenticHistoryView`, instantiate it after `runWorkspaceView`, and pass it to `createAgenticView`:

```ts
const { createAgenticHistoryView } = require('./history-view');

const historyView = createAgenticHistoryView({
  state,
  esc,
  escAttr,
  formatNumber,
  runIdValue: transcript.agenticRunIdValue,
  runTitle: transcript.agenticRunTitle,
  runTimeLabel: transcript.agenticRunTimeLabel,
  runPresentation: runWorkspaceView.agenticRunPresentation
});
```

In `renderer/features/agentic/view.ts`, consume `historyView`, replace the permanent inbox markup with `historyView.renderAgenticHistoryOverlay({ hasWorkspace, workspaceTitle })`, expose a partial renderer for search updates, and return it from the view facade:

```ts
function renderAgenticHistoryListMount() {
  const mount = document.querySelector('[data-agentic-history-list]');
  if (mount) mount.innerHTML = historyView.renderAgenticHistoryList();
}
```

- [ ] **Step 5: Run the pure renderer and architecture smokes**

Run:

```powershell
npm.cmd run smoke:agentic-history-view
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-module-runtime
```

Expected: all commands exit 0.

- [ ] **Step 6: Commit the history renderer**

```powershell
git add renderer/features/agentic/history-view.ts renderer/features/agentic/index.ts renderer/features/agentic/view.ts scripts/smoke-agentic-history-view.ts scripts/smoke-all.ts package.json
git commit -m "feat(agentic): add searchable history overlay"
```

---

### Task 3: Implement overlay, workspace-menu, and run-switch interactions

**Files:**
- Modify: `scripts/smoke-renderer-module-runtime.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`
- Modify: `renderer/features/agentic/index.ts`
- Modify: `renderer/features/agentic/events.ts`
- Modify: `renderer/features/agentic/view.ts`
- Modify: `renderer/features/agentic/smoke-hook.ts`

**Interfaces:**
- Consumes: Task 1 state and Task 2 `renderAgenticHistoryListMount()`.
- Produces: delegated handlers for `[data-agentic-task-search]`, `[data-agentic-history-close]`, and `[data-agentic-workspace-menu-toggle]`.
- Preserves: existing drawer focus trap and `selectCenterView()` behavior.

- [ ] **Step 1: Add failing event-contract tests**

Extend `checkAgenticEventBinding()` in `scripts/smoke-renderer-module-runtime.ts` to dispatch the following targets through captured listeners and assert the call/state sequence:

```ts
listeners.get('input')({
  target: { matches: (selector) => selector === '[data-agentic-task-search]', value: '관리자' }
});
assert(state.agenticTaskSearchQuery === '관리자', 'history search state did not update');
assert(calls.some(([name]) => name === 'history-list-render'), 'history list did not rerender');

listeners.get('click')({
  target: { closest: (selector) => selector === '[data-agentic-workspace-menu-toggle]' ? { getAttribute: () => 'canvas' } : null },
  preventDefault() {},
  stopPropagation() {}
});
assert(state.agenticWorkspaceMenuOpen === 'canvas', 'workspace menu did not open beside its trigger');
```

Add source assertions to `scripts/smoke-renderer-agentic.ts` for `data-agentic-history-close`, `data-agentic-task-search`, `data-agentic-workspace-menu-toggle`, `agenticTaskSearchQuery`, and closing the inbox on run selection.

Also add a keydown contract that opens the `canvas` menu, presses `ArrowDown`, `Home`, `End`, and `Escape`, and verifies focus movement, menu close, and focus restoration to the same `canvas` trigger.

- [ ] **Step 2: Run focused event smokes and verify RED**

Run:

```powershell
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-agentic
```

Expected: `SMOKE FAIL:` because the new search/menu handlers are absent.

- [ ] **Step 3: Implement delegated interaction behavior**

Update `renderer/features/agentic/events.ts` with these transitions:

```ts
if (target?.closest?.('[data-agentic-history-close]')) {
  closeAgenticDrawers(state, actions, 'agenticTaskInboxToggle');
  return;
}
if (target?.closest?.('[data-agentic-workspace-menu-toggle]')) {
  event.preventDefault();
  event.stopPropagation();
  const trigger = target.closest('[data-agentic-workspace-menu-toggle]');
  const anchor = String(trigger.getAttribute('data-agentic-workspace-menu-toggle') || 'canvas');
  state.agenticWorkspaceMenuOpen = state.agenticWorkspaceMenuOpen === anchor ? '' : anchor;
  actions.render({ preserveMessages: true });
  return;
}
```

Change run selection so it closes History and clears the query before rendering the chosen run:

```ts
if (runButton) {
  state.agenticSelectedRunId = String(runButton.getAttribute('data-agentic-run-id') || '');
  state.agenticTaskInboxOpen = false;
  state.agenticTaskSearchQuery = '';
  state.agenticWorkspaceMenuOpen = '';
  actions.resetOutputScrollState();
  actions.render();
  queueMicrotask(() => document.querySelector('[data-agentic-run-header]')?.focus());
  return;
}
```

Handle search without replacing the input node:

```ts
if (event.target?.matches?.('[data-agentic-task-search]')) {
  state.agenticTaskSearchQuery = String(event.target.value || '');
  actions.renderAgenticHistoryListMount();
  return;
}
```

Close `agenticWorkspaceMenuOpen` after a workspace menu action, on outside clicks, on Escape, and whenever either overlay opens. Reuse `closeAgenticDrawers()` for scrim, close button, and Escape focus restoration.

In the existing `keydown` listener, when focus is in `[data-agentic-workspace-menu]`, cycle enabled menu items for `ArrowUp`/`ArrowDown`, jump for `Home`/`End`, and close on `Escape`. After a menu-trigger render, focus the first enabled item; after Escape, restore focus to the trigger whose anchor matches `state.agenticWorkspaceMenuOpen`. Do not include disabled workspace-open actions in the cycle.

Expose the partial renderer through the `actions` facade in `renderer/features/agentic/index.ts`:

```ts
renderAgenticHistoryListMount: view.renderAgenticHistoryListMount,
```

- [ ] **Step 4: Extend the smoke hook for observable overlay state**

Add these fields to `renderer/features/agentic/smoke-hook.ts` workspace snapshots:

```ts
historySearchValue: String(document.querySelector('[data-agentic-task-search]')?.value || ''),
historyVisibleRows: document.querySelectorAll('[data-agentic-history-list] [data-agentic-run-id]').length,
workspaceMenuOpen: String(state.agenticWorkspaceMenuOpen || ''),
historyWidth: Math.round(document.querySelector('[data-agentic-task-inbox]')?.getBoundingClientRect().width || 0),
workInspectorWidth: Math.round(document.querySelector('[data-agentic-work-inspector]')?.getBoundingClientRect().width || 0),
```

- [ ] **Step 5: Run event and renderer smokes and verify GREEN**

Run:

```powershell
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:agentic-history-view
```

Expected: all commands exit 0.

- [ ] **Step 6: Commit the interaction layer**

```powershell
git add renderer/features/agentic/index.ts renderer/features/agentic/events.ts renderer/features/agentic/view.ts renderer/features/agentic/smoke-hook.ts scripts/smoke-renderer-module-runtime.ts scripts/smoke-renderer-agentic.ts
git commit -m "feat(agentic): wire history overlay interactions"
```

---

### Task 4: Build the Focus Canvas, compact inspector, and responsive layout

**Files:**
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-agentic-rendering.ts`
- Modify: `renderer/features/agentic/run-workspace-view.ts`
- Modify: `renderer/features/agentic/git.ts`
- Modify: `renderer/features/agentic/view.ts`
- Modify: `renderer/styles-v3/50-agentic.css`
- Modify: `renderer/styles-v3/90-responsive.css`

**Interfaces:**
- Consumes: existing `agenticRunPresentation()`, Todo projection, Git status counts, center view selection, and Task 2 History markup.
- Produces: a two-column `minmax(0, 1fr) 240px` desktop layout.
- Produces: compact Git summary with only counts and `[data-agentic-git-details]`.
- Produces: 320px overlay at every desktop width without changing Run canvas geometry.

- [ ] **Step 1: Replace old layout expectations with failing Focus Canvas assertions**

In `scripts/smoke-agentic-rendering.ts`, change the focused fixture to include at least five history runs. Open History at every tested width and capture Run canvas width before and after opening. Add assertions:

```ts
assert(snapshot.initial.taskInboxVisible === false, `history should start closed at ${width}px`);
assert(snapshot.openHistory.taskInboxVisible === true, `history did not open at ${width}px`);
assert(snapshot.openHistory.historyWidth >= 312 && snapshot.openHistory.historyWidth <= 328, `history width mismatch at ${width}px`);
assert(Math.abs(snapshot.openHistory.runCanvasWidth - snapshot.initial.runCanvasWidth) <= 1, `history resized canvas at ${width}px`);
if (width >= 1320) {
  assert(snapshot.initial.runCanvasWidth >= 900, `run canvas too narrow at ${width}px`);
  assert(snapshot.initial.workInspectorWidth <= 248, `inspector too wide at ${width}px`);
} else if (width >= 1024) {
  assert(snapshot.initial.runCanvasWidth >= 720, `run canvas below the intermediate-width floor at ${width}px`);
}
```

Add interaction assertions that type `관리자` into `[data-agentic-task-search]`, observe one visible row, choose it, and confirm History closes. Assert workspace menu items exist and the inspector contains no `.agentic-git-summary-files`, `[data-agentic-git-refresh]`, or `[data-agentic-git-all="true"]`.

Update `scripts/smoke-agentic-workspace-ui.ts` to require the two-column grid, 240px inspector, 320px absolute/fixed overlay, compact composer, and reduced-motion transition overrides.

- [ ] **Step 2: Run Focus Canvas smokes and verify RED**

Run:

```powershell
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-focused-workspace
```

Expected: assertions fail with the current 621px canvas, visible desktop inbox, 300px-plus inspector, and duplicated Git summary actions.

- [ ] **Step 3: Compact the Run header and Todo projection**

Update `renderAgenticRunHeader()` in `renderer/features/agentic/run-workspace-view.ts` so the Task trigger is always rendered, the inspector trigger remains responsive-only, and the one-line state avoids duplicate labels:

```ts
<div class="agentic-run-state">
  <span class="agentic-run-announcement" role="status" aria-live="polite">
    <span class="agentic-status-dot ${escAttr(presentation.tone)}" aria-hidden="true"></span>
    <span data-agentic-current-activity>${esc(presentation.activityLabel)}</span>
  </span>
  <span data-agentic-todo-progress>${esc(presentation.todoLabel)}</span>
  <time data-agentic-elapsed>${esc(presentation.elapsedLabel)}</time>
</div>
```

Change `renderAgenticTodoInspector()` to render one-line rows by default: status marker, title, no evidence text. Keep the current evidence projection behind the existing expandable Todo section so no source data is lost.

- [ ] **Step 4: Reduce the inspector Git summary to counts and one action**

Replace `renderAgenticGitSummary()` summary body in `renderer/features/agentic/git.ts` with a compact row. Derive `gitSummaryText` from the existing error and repository states so the inspector keeps a concise cause when status cannot be loaded, while the center Changes view retains initialization, refresh, file lists, staging, and mutation controls:

```ts
const gitSummaryText = state.agenticGitError
  ? String(state.agenticGitError)
  : status?.code === 'git_unavailable'
    ? 'Git 실행 파일을 사용할 수 없습니다.'
    : status?.isRepo === false || status?.ok === false
      ? 'Git 저장소가 아닙니다.'
      : `변경 ${formatNumber(Number(counts.dirty || 0))} · staged ${formatNumber(Number(counts.staged || 0))}`;

<section class="agentic-git-summary" data-agentic-git-summary>
  <header class="agentic-section-head">
    <div><p class="eyebrow">GIT</p><h3 title="${escAttr(branch)}">${esc(branch)}</h3></div>
    <span class="pill ${agenticGitStatusTone(status)}">${esc(agenticGitStatusLabel(status))}</span>
  </header>
  <div class="agentic-git-compact-row">
    <span>${esc(gitSummaryText)}</span>
    <button type="button" class="secondary slim-btn" data-agentic-git-details ${hasWorkspace ? '' : 'disabled'}>보기</button>
  </div>
</section>
```

Do not alter `renderAgenticGitView()` or any Git mutation handler.

- [ ] **Step 5: Change the shell and CSS geometry**

In `renderer/features/agentic/view.ts`, place History before the two grid columns and add the compact workspace breadcrumb/menu to the Run canvas header area. In `renderer/styles-v3/50-agentic.css`, implement the desktop geometry:

```css
#view-agentic .agentic-focused-workspace {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 240px;
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
}

#view-agentic .agentic-task-inbox {
  position: absolute;
  inset: 12px auto 12px 12px;
  z-index: 62;
  width: 320px;
  transform: translateX(calc(-100% - 24px));
  transition: transform var(--v3-motion-medium) var(--v3-ease);
}

#view-agentic .agentic-task-inbox.is-open {
  transform: translateX(0);
}

#view-agentic .agentic-run-canvas {
  min-width: 0;
}

#view-agentic .agentic-work-inspector {
  width: 240px;
}

#view-agentic .agentic-messages > .message,
#view-agentic .agentic-transcript {
  width: min(100%, 820px);
  margin-inline: auto;
}

#view-agentic .agentic-composer-panel {
  min-height: 0;
  margin: 8px 14px 12px;
}
```

In `renderer/styles-v3/90-responsive.css`:

- Keep History at 320px overlay for all widths at or above 760px.
- Use `grid-template-columns: minmax(0, 1fr) clamp(224px, 23%, 240px)` from 1024px through 1319px.
- Convert Work inspector to the existing right drawer below 1024px.
- Below 760px, size either overlay as `width: min(88vw, 340px)` and ensure only one is open.
- Display a light scrim for open History at every width without a heavy dark modal treatment.
- Disable overlay and menu transitions under `prefers-reduced-motion: reduce`.

- [ ] **Step 6: Run focused visual smokes and verify GREEN**

Run:

```powershell
npm.cmd run smoke:agentic-workspace-ui
$env:LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR='D:\study\local_client\output\agentic-focus-canvas-qa'
npm.cmd run smoke:agentic-focused-workspace
```

Expected: exit code 0, 1440px Run canvas at least 900px, inspector at most 248px, and an open-history screenshot written with the stable `history-1440` state name so the QA step can locate it deterministically.

- [ ] **Step 7: Commit the Focus Canvas UI**

```powershell
git add renderer/features/agentic/run-workspace-view.ts renderer/features/agentic/git.ts renderer/features/agentic/view.ts renderer/styles-v3/50-agentic.css renderer/styles-v3/90-responsive.css scripts/smoke-agentic-workspace-ui.ts scripts/smoke-agentic-rendering.ts
git commit -m "feat(agentic): prioritize the focus canvas"
```

---

### Task 5: Complete design QA, documentation, and full regression verification

**Files:**
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `design-qa.md`
- Modify as required by verified regressions only: Agentic renderer and smoke files from Tasks 1-4

**Interfaces:**
- Consumes: approved reference image and Task 4 Electron screenshots at the same 1440x900 open-history state.
- Produces: `design-qa.md` whose final line is exactly `final result: passed`.

- [ ] **Step 1: Update product documentation**

Document the following user-visible behavior in `README.md` and `manual.md`:

```text
- Agentic의 `작업` 버튼은 대화 히스토리를 본문 위 오버레이로 엽니다.
- 히스토리에서 실행을 검색·전환하거나 새 작업을 시작할 수 있습니다.
- workspace 더보기 메뉴에서 탐색기, VS Code 열기와 workspace 변경을 실행합니다.
- 오른쪽 작업 상태는 Todo와 Git 요약만 표시하며 전체 Git 작업은 `변경` 탭에서 수행합니다.
```

- [ ] **Step 2: Run targeted regression smokes**

Run:

```powershell
npm.cmd run smoke:renderer-state
npm.cmd run smoke:agentic-history-view
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-focused-workspace
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-git
npm.cmd run smoke:agentic-ui-encoding
```

Expected: every command exits 0.

- [ ] **Step 3: Run blocking visual comparison**

Perform a blocking visual comparison with:

- Reference: `docs/superpowers/specs/assets/2026-08-09-agentic-focus-canvas-history-overlay.png`
- Implementation: latest `output/agentic-focus-canvas-qa/*history*1440*.png`
- Same viewport: 1440x900
- Same state: history open, current run selected, compact Work inspector visible

Create a single side-by-side comparison image containing the reference and implementation at 1440x900, inspect that combined image, and record layout, hierarchy, spacing, typography, border, radius, focus, and clipping findings in `design-qa.md`. Fix every P0, P1, and P2 finding, recapture, rebuild the combined comparison, and inspect again. Stop only when the last line is:

```text
final result: passed
```

- [ ] **Step 4: Run the complete verification gate**

Run:

```powershell
npm.cmd run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm.cmd run smoke:all
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

Expected: build exit code 0 and final smoke output containing `"ok":true` with the complete suite count.

- [ ] **Step 5: Verify the final diff and commit**

Run:

```powershell
git diff --check
git status --short
```

Confirm that only approved Agentic implementation, tests, docs, and `design-qa.md` are changed. Then commit:

```powershell
git add README.md manual.md design-qa.md renderer/features/agentic/history-view.ts renderer/features/agentic/index.ts renderer/features/agentic/events.ts renderer/features/agentic/git.ts renderer/features/agentic/run-workspace-view.ts renderer/features/agentic/smoke-hook.ts renderer/features/agentic/view.ts renderer/features/agentic/workspace.ts renderer/state.ts renderer/styles-v3/50-agentic.css renderer/styles-v3/90-responsive.css scripts/fixtures/renderer-state-defaults.ts scripts/smoke-renderer-state.ts scripts/smoke-agentic-history-view.ts scripts/smoke-renderer-module-runtime.ts scripts/smoke-renderer-agentic.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-agentic-rendering.ts scripts/smoke-all.ts package.json
git commit -m "docs(agentic): document focus canvas workflow"
```
