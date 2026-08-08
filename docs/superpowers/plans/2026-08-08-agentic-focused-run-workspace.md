# Agentic Focused Run Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the current context-panel Agentic screen with the approved focused run workspace: task inbox, factual run header, conversation/changes/activity canvas, persistent work-plan and Git inspector, and responsive drawers.

**Architecture:** Keep the existing Agentic feature facade, preload/IPC contracts, runtime semantics, and transcript renderer intact. Add one construction-silent renderer helper for run-workspace projections and markup, replace the Git modal with summary/detail renderers, and store only view selection/drawer state in `renderer/state.ts`; all run, work-plan, approval, and Git content continues to be projected from the existing canonical state.

**Tech Stack:** Electron, TypeScript compiled as CommonJS, template-string HTML, CSS in `renderer/styles-v3`, Node smoke scripts, Electron CDP smoke tests.

## Global Constraints

- The approved source of truth is `docs/superpowers/specs/2026-08-08-agentic-focused-run-workspace-design.md` and its image `docs/superpowers/specs/assets/2026-08-08-agentic-focused-run-workspace.png`.
- Change source files under `renderer/` and `scripts/`; do not edit generated files under `build/`, `dist/`, or `output/`.
- Preserve CommonJS modules, 2-space indentation, semicolons, single quotes, and the existing 11-member Agentic feature facade.
- Do not change provider, prompt, tool registry, preload, IPC, database schema, persisted run/event/work-plan/approval/Git payloads, or Electron security defaults.
- Do not render a fixed `계획 → 실행 → 검증 → 검토` stepper. Run status is derived from the existing run status, current activity, work-plan completion, and timestamps.
- On desktop widths of 1320px and above, both the work plan and Git summary remain visible in the right inspector. Opening the central Git detail view must not hide the work plan.
- Use the approved center labels `대화`, `변경 N`, and `활동 N`, with `tablist`/`tab`/`tabpanel`, `aria-selected`, visible focus, and keyboard navigation.
- Keep the existing Git scopes and action payloads: `unstaged`, `staged`, `branch`, `last_run`; stage, unstage, revert, commit, push, PR, create worktree, and remove worktree.
- At 1024–1319px the task inbox becomes a drawer while the inspector stays visible; at 760–1023px both side areas become drawers; below 760px only one Agentic drawer may be open.
- Primary controls are at least 36px on desktop and 44px on narrow screens. The document must never gain horizontal overflow; only the Git diff surface may scroll horizontally.
- Announce only run state, approval requests, and completion/failure summaries through live regions. Do not make the full event stream a live region.
- Use the approved bitmap mock only as a comparison reference. Do not add handcrafted SVG, emoji, CSS-art, or placeholder assets.

## File Structure

- Create `renderer/features/agentic/run-workspace-view.ts`: pure run/work-plan/approval projections and focused-workspace HTML fragments; it must not read the DOM during construction or pure rendering tests.
- Modify `renderer/state.ts`: renderer-only center-view, drawer, and inspector-expansion state.
- Modify `renderer/features/agentic/view.ts`: task inbox, run canvas, work inspector, outcome surface, composer placement, focus capture/restore, and the one-second elapsed clock.
- Modify `renderer/features/agentic/git.ts`: compact inspector summary plus central full Git view; retain all existing Git action payloads and confirmations.
- Modify `renderer/features/agentic/events.ts`: view tabs, Git-to-changes routing, drawers, focus trap/restore, and existing composer/Git events.
- Modify `renderer/features/agentic/index.ts`: construct and inject the new helper without widening the external Agentic facade.
- Modify `renderer/features/agentic/smoke-hook.ts`: deterministic workspace-layout fixtures and layout snapshots for Electron smoke tests.
- Modify `renderer/styles-v3/50-agentic.css`: desktop visual system and four-region Agentic layout.
- Modify `renderer/styles-v3/80-markdown.css`: Agentic user/assistant message surfaces without changing Chat rendering.
- Modify `renderer/styles-v3/90-responsive.css`: breakpoint-driven rail/drawer behavior.
- Modify `scripts/smoke-renderer-state.ts`, `scripts/smoke-renderer-agentic.ts`, `scripts/smoke-renderer-architecture.ts`, `scripts/smoke-renderer-module-runtime.ts`, and `scripts/smoke-agentic-workspace-ui.ts`: state, factory, event, ownership, DOM, and CSS contracts.
- Modify `scripts/smoke-agentic-rendering.ts`: add a focused-workspace Electron/CDP mode for center views, work plan, Git summary/detail, drawers, focus, and overflow.
- Modify `package.json` and `scripts/smoke-all.ts`: register the new focused-workspace smoke.
- Modify `manual.md`, `README.md`, and `scripts/smoke-agentic-docs.ts`: document the new screen without changing runtime instructions.

---

### Task 1: Add renderer-only workspace state and pure presentation projections

**Files:**
- Create: `renderer/features/agentic/run-workspace-view.ts`
- Modify: `renderer/state.ts:108-131`
- Modify: `renderer/features/agentic/workspace.ts:108-130`
- Modify: `scripts/fixtures/renderer-state-defaults.ts:90-132`
- Modify: `scripts/smoke-renderer-state.ts:74-94`
- Modify: `scripts/smoke-renderer-agentic.ts:8-127, 230-390`
- Modify: `scripts/smoke-renderer-architecture.ts:820-995`

**Interfaces:**
- Consumes: `transcript.agenticCurrentActivity(run)`, `transcript.latestAgenticTodoOutput(run)`, `transcript.agenticTodosFromOutput(output)`, `transcript.agenticTodoEvidenceText(todo)`, `transcript.agenticTodoStatusTone(todo)`, `transcript.agenticTodoStatusLabel(todo)`, `transcript.agenticRunEventList(run)`, `transcript.agenticRunTranscriptSegments(run)`, `transcript.agenticIsStepActivitySegment(segment)`, `transcript.agenticSegmentTitle(segment)`, and `transcript.agenticSegmentSummary(segment)`.
- Produces state fields `agenticCenterView: 'conversation' | 'changes' | 'activity'`, `agenticTaskInboxOpen: boolean`, `agenticWorkInspectorOpen: boolean`, and `agenticInspectorSections: { todos: boolean; git: boolean }`.
- Produces `createAgenticRunWorkspaceView(dependencies)` with exact members, in order: `agenticTodoProgress`, `agenticRunPresentation`, `agenticApprovalPresentation`, `renderAgenticRunHeader`, `renderAgenticCenterTabs`, `renderAgenticActivityView`, `renderAgenticTodoInspector`.

- [ ] **Step 1: Replace the shared-state regression test with the new view-state defaults**

```ts
assert(first.agenticCenterView === 'conversation', 'Agentic center view default changed');
assert(first.agenticTaskInboxOpen === false, 'Agentic task inbox drawer default changed');
assert(first.agenticWorkInspectorOpen === false, 'Agentic inspector drawer default changed');
first.agenticInspectorSections.todos = false;

const second = createRendererState({ initialAgenticThreadId: 'agentic-fixed' });
assert(second.agenticInspectorSections.todos === true, 'nested Agentic inspector state is shared');
assert(second.agenticInspectorSections.git === true, 'Agentic Git inspector should start expanded');
```

Change the exact property-count assertion from `206` to `208`, and make the identical property-order replacement in `scripts/fixtures/renderer-state-defaults.ts` so the fixture remains a literal snapshot of `createRendererState()`.

- [ ] **Step 2: Add a failing exact factory and pure-behavior contract**

Add this factory entry and exact member list to `scripts/smoke-renderer-agentic.ts`, then call `assertRunWorkspaceViewBehavior()` from `assertFactoryContract` for the new key:

```ts
runWorkspaceView: [
  'renderer/features/agentic/run-workspace-view.ts',
  'createAgenticRunWorkspaceView'
]
```

```ts
runWorkspaceView: [
  'agenticTodoProgress', 'agenticRunPresentation',
  'agenticApprovalPresentation', 'renderAgenticRunHeader',
  'renderAgenticCenterTabs', 'renderAgenticActivityView',
  'renderAgenticTodoInspector'
]
```

```ts
function assertRunWorkspaceViewBehavior(factory) {
  const api = factory({
    state: {},
    transcript: {
      latestAgenticTodoOutput: (run) => run.todoOutput,
      agenticTodosFromOutput: (output) => output?.todos || [],
      agenticTodoEvidenceText: (todo) => String(todo.evidence || ''),
      agenticTodoStatusTone: (todo) => String(todo.status || ''),
      agenticTodoStatusLabel: (todo) => String(todo.status || ''),
      agenticCurrentActivity: () => ({
        status: 'running', runLabel: '실행 중', activityLabel: '문서 분류 중', tone: 'info'
      }),
      agenticRunEventList: (run) => run.events || [],
      agenticRunTranscriptSegments: () => [],
      agenticIsStepActivitySegment: () => false,
      agenticSegmentTitle: () => '',
      agenticSegmentSummary: () => ''
    },
    esc: String,
    escAttr: String,
    formatNumber: String
  });
  const run = {
    status: 'running',
    startedAt: '2026-08-08T00:00:00.000Z',
    todoOutput: { todos: [
      { status: 'completed', content: '완료 항목', evidence: 'smoke passed' },
      { status: 'in_progress', content: '진행 항목' },
      { status: 'pending', content: '대기 항목' }
    ] }
  };
  assert.deepStrictEqual(
    plainObject(api.agenticTodoProgress(run)),
    { completed: 1, total: 3, label: '1/3 완료', todos: run.todoOutput.todos }
  );
  const presentation = api.agenticRunPresentation(run, Date.parse('2026-08-08T00:03:18.000Z'));
  assert.equal(presentation.activityLabel, '문서 분류 중');
  assert.equal(presentation.todoLabel, '1/3 완료');
  assert.equal(presentation.elapsedLabel, '00:03:18');
  assert.deepStrictEqual(
    plainObject(api.agenticApprovalPresentation({
      operation: 'terminal', arguments: { command: 'npm.cmd test' }, cwd: 'D:\\study\\local_client'
    })),
    {
      purpose: '명령 실행', command: 'npm.cmd test', scope: 'D:\\study\\local_client',
      riskLabel: '확인 필요', riskTone: 'warning',
      reason: 'workspace에 변경 또는 실행 영향이 있어 승인이 필요합니다.'
    }
  );
}
```

- [ ] **Step 3: Run the focused tests and confirm the missing state/module failures**

Run: `npm.cmd run smoke:renderer-state && npm.cmd run smoke:renderer-agentic -- view`

Expected: FAIL because `agenticCenterView` and `renderer/features/agentic/run-workspace-view.ts` do not exist.

- [ ] **Step 4: Replace the old context-panel state**

In `createRendererState`, replace `agenticContextPanels` and `agenticGitModalOpen` with:

```ts
agenticCenterView: 'conversation',
agenticTaskInboxOpen: false,
agenticWorkInspectorOpen: false,
agenticInspectorSections: {
  todos: true,
  git: true
},
```

Keep `agenticGitScope`, `agenticGitDiffPath`, commit drafts, worktree drafts, busy state, and error state unchanged.

In `applyAgenticWorkspaceSelection`, replace the removed modal reset with renderer-view resets so a newly selected workspace opens in the conversation canvas with both responsive drawers closed:

```ts
state.agenticCenterView = 'conversation';
state.agenticTaskInboxOpen = false;
state.agenticWorkInspectorOpen = false;
```

- [ ] **Step 5: Implement the pure helper and its fixed time/risk rules**

Use these exact status-independent calculations in `renderer/features/agentic/run-workspace-view.ts`:

```ts
function createAgenticRunWorkspaceView(dependencies: any = {}) {
  const { state, transcript, esc, escAttr, formatNumber } = dependencies;
  const {
    latestAgenticTodoOutput, agenticTodosFromOutput, agenticTodoEvidenceText,
    agenticTodoStatusTone, agenticTodoStatusLabel, agenticCurrentActivity,
    agenticRunEventList, agenticRunTranscriptSegments,
    agenticIsStepActivitySegment, agenticSegmentTitle, agenticSegmentSummary
  } = transcript;

  function agenticTodoProgress(run) {
    const output = latestAgenticTodoOutput(run);
    const todos = agenticTodosFromOutput(output);
    const completed = todos.filter((todo) => String(todo?.status || '') === 'completed').length;
    const total = todos.length;
    return { completed, total, label: total ? `${completed}/${total} 완료` : '계획 없음', todos };
  }

  function elapsedLabel(milliseconds) {
    const seconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
    const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
    const remaining = String(seconds % 60).padStart(2, '0');
    return `${hours}:${minutes}:${remaining}`;
  }

  function agenticRunPresentation(run, nowMs = Date.now()) {
    const activity = agenticCurrentActivity(run);
    const progress = agenticTodoProgress(run);
    const startedMs = Date.parse(run?.startedAt || run?.createdAt || '');
    const terminalMs = Date.parse(run?.completedAt || run?.updatedAt || '');
    const active = ['running', 'waiting_approval'].includes(String(activity.status || ''));
    const endMs = active ? Number(nowMs) : terminalMs;
    return {
      status: String(activity.status || 'idle'),
      statusLabel: String(activity.runLabel || '대기'),
      tone: String(activity.tone || 'subtle'),
      activityLabel: String(activity.activityLabel || '대기 중'),
      todoCompleted: progress.completed,
      todoTotal: progress.total,
      todoLabel: progress.label,
      elapsedLabel: elapsedLabel(Number.isFinite(startedMs) && Number.isFinite(endMs) ? endMs - startedMs : 0),
      live: active
    };
  }

  function agenticApprovalPresentation(row) {
    const request = row?.request && typeof row.request === 'object' ? row.request : {};
    const operation = String(row?.operation || row?.toolName || row?.tool || request.tool || '').toLowerCase();
    const args = row?.arguments && typeof row.arguments === 'object'
      ? row.arguments
      : request.input && typeof request.input === 'object'
        ? request.input
        : {};
    const purpose = /terminal|process|command/.test(operation)
      ? '명령 실행'
      : /write|patch|file/.test(operation)
        ? '파일 변경'
        : /git/.test(operation)
          ? 'Git 작업'
          : '도구 실행';
    const command = String(args.command || args.path || row?.request || operation || '요청 내용 없음');
    const scope = String(row?.cwd || args.cwd || args.workdir || state.agenticWorkspaceRootLabel || '현재 workspace');
    const lowRisk = /read|search|list|get/.test(operation);
    return {
      purpose,
      command,
      scope,
      riskLabel: lowRisk ? '낮음' : '확인 필요',
      riskTone: lowRisk ? 'good' : 'warning',
      reason: lowRisk
        ? '읽기 범위를 확인한 뒤 계속합니다.'
        : 'workspace에 변경 또는 실행 영향이 있어 승인이 필요합니다.'
    };
  }

  function renderAgenticRunHeader(context: any = {}) {
    const run = context.run && typeof context.run === 'object' ? context.run : null;
    const presentation = agenticRunPresentation(run);
    const title = String(run?.prompt || run?.task || '새 Agentic 작업').trim();
    return `
      <header class="agentic-run-header" data-agentic-run-header tabindex="-1">
        <div class="agentic-run-title">
          <p class="eyebrow">${esc(context.workspaceTitle || 'WORKSPACE')}</p>
          <h2>${esc(title)}</h2>
        </div>
        <div class="agentic-run-state">
          <span class="agentic-run-announcement" role="status" aria-live="polite">
            <span class="pill ${escAttr(presentation.tone)}" data-agentic-run-status-label>${esc(presentation.statusLabel)}</span>
            <span data-agentic-current-activity>${esc(presentation.activityLabel)}</span>
          </span>
          <span data-agentic-todo-progress>${esc(presentation.todoLabel)}</span>
          <time data-agentic-elapsed>${esc(presentation.elapsedLabel)}</time>
        </div>
        ${context.cancelable ? '<button type="button" class="secondary slim-btn danger" id="cancelAgenticRunBtn">중지</button>' : ''}
      </header>
    `;
  }

  function renderAgenticCenterTabs(context: any = {}) {
    const selected = ['conversation', 'changes', 'activity'].includes(String(state.agenticCenterView || ''))
      ? String(state.agenticCenterView)
      : 'conversation';
    const views = [
      ['conversation', '대화', 'agenticConversationPanel'],
      ['changes', `변경 ${formatNumber(Number(context.changedFiles || 0))}`, 'agenticChangesPanel'],
      ['activity', `활동 ${formatNumber(Number(context.activityCount || 0))}`, 'agenticActivityPanel']
    ];
    return `
      <div class="agentic-center-tabs" data-agentic-center-tabs role="tablist" aria-label="실행 보기">
        ${views.map(([view, label, panelId]) => `
          <button id="agenticCenterTab-${view}" type="button" role="tab"
            data-agentic-center-view="${view}" aria-controls="${panelId}"
            aria-selected="${selected === view}" tabindex="${selected === view ? '0' : '-1'}">${esc(label)}</button>
        `).join('')}
      </div>
    `;
  }

  function renderAgenticActivityView(run) {
    const rows = agenticRunTranscriptSegments(run)
      .filter((segment) => agenticIsStepActivitySegment(segment));
    return `
      <div class="agentic-activity-view" data-agentic-activity-view>
        ${rows.length ? rows.map((segment) => `
          <article class="agentic-activity-row" data-agentic-activity-kind="${escAttr(segment.kind || '')}">
            <span class="agentic-activity-marker" aria-hidden="true"></span>
            <div><strong>${esc(agenticSegmentTitle(segment))}</strong><p>${esc(agenticSegmentSummary(segment))}</p></div>
          </article>
        `).join('') : '<p class="empty-note">표시할 활동이 없습니다.</p>'}
      </div>
    `;
  }

  function renderAgenticTodoInspector(run) {
    const progress = agenticTodoProgress(run);
    const expanded = state.agenticInspectorSections?.todos !== false;
    return `
      <section class="agentic-todo-inspector" data-agentic-todo-inspector>
        <header class="agentic-section-head">
          <div><p class="eyebrow">WORK PLAN</p><h3>작업 계획</h3></div>
          <button type="button" class="agentic-inspector-section-toggle" data-agentic-inspector-section="todos" aria-expanded="${expanded}">${esc(progress.label)}</button>
        </header>
        <div class="agentic-todo-list" ${expanded ? '' : 'hidden'}>
          ${progress.todos.length ? progress.todos.map((todo) => {
            const status = String(todo?.status || 'pending');
            const evidence = agenticTodoEvidenceText(todo);
            return `
              <article class="agentic-todo-row ${escAttr(agenticTodoStatusTone(todo))}" data-agentic-todo-status="${escAttr(status)}">
                <span class="agentic-todo-state">${esc(agenticTodoStatusLabel(todo))}</span>
                <div><strong class="agentic-todo-content">${esc(todo?.content || todo?.title || '')}</strong>${evidence ? `<small>${esc(evidence)}</small>` : ''}</div>
              </article>
            `;
          }).join('') : '<p class="empty-note">아직 작업 계획이 없습니다.</p>'}
        </div>
      </section>
    `;
  }

  return {
    agenticTodoProgress,
    agenticRunPresentation,
    agenticApprovalPresentation,
    renderAgenticRunHeader,
    renderAgenticCenterTabs,
    renderAgenticActivityView,
    renderAgenticTodoInspector
  };
}

module.exports = { createAgenticRunWorkspaceView };
```

These rendering functions return strings only and do not touch `document`.

- [ ] **Step 6: Register ownership and exact API contracts**

Add `run-workspace-view.ts` to `agenticOwnedFunctionContracts`, `phase6ExportContracts`, and `phase6FactoryContracts` in `scripts/smoke-renderer-architecture.ts`. Add the new factory to every applicable stage in `STAGE_MODULES`, before `view`, so construction silence and exact key order are enforced.

- [ ] **Step 7: Run the contracts**

Run: `npm.cmd run smoke:renderer-state && npm.cmd run smoke:renderer-agentic && npm.cmd run smoke:renderer-architecture`

Expected: PASS; JSON reports the new module and no construction-time DOM/state access.

- [ ] **Step 8: Commit the state and projection boundary**

```powershell
git add renderer/state.ts renderer/features/agentic/workspace.ts renderer/features/agentic/run-workspace-view.ts scripts/fixtures/renderer-state-defaults.ts scripts/smoke-renderer-state.ts scripts/smoke-renderer-agentic.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(agentic): add focused workspace view state"
```

### Task 2: Build the task inbox, run canvas, inspector, and central Git view

**Files:**
- Modify: `renderer/features/agentic/index.ts:1-165`
- Modify: `renderer/features/agentic/view.ts:1-648`
- Modify: `renderer/features/agentic/git.ts:1-341`
- Modify: `renderer/features/agentic/events.ts:10-110`
- Modify: `scripts/smoke-renderer-agentic.ts:48-118, 300-365`
- Modify: `scripts/smoke-renderer-architecture.ts:838-980`
- Modify: `scripts/smoke-agentic-workspace-ui.ts:300-521`

**Interfaces:**
- Consumes: Task 1’s `createAgenticRunWorkspaceView(...)`, renderer state fields, the existing `renderAgenticAnswerViewer()`, `renderAgenticRunList()`, composer functions, workspace selectors, and every existing Git preload action.
- Produces Git API exact members, in order: `renderAgenticGitSummary`, `renderAgenticGitView`, `refreshAgenticGit`, `runSelectedAgenticGitAction`, `initSelectedAgenticGitRepository`.
- Produces stable DOM hooks: `[data-agentic-task-inbox]`, `[data-agentic-run-header]`, `[data-agentic-center-tabs]`, `[data-agentic-center-panel]`, `[data-agentic-work-inspector]`, `[data-agentic-todo-inspector]`, `[data-agentic-git-summary]`, and `[data-agentic-git-view]`.
- Preserves the existing seven-member `createAgenticView` API and the existing 11-member `createAgenticFeature` facade.

- [ ] **Step 1: Replace the obsolete static layout expectations**

In `scripts/smoke-agentic-workspace-ui.ts`, remove the assertions that forbid `.agentic-inspector`, require `renderAgenticContextPanel('git'|'tasks'|'runs')`, require `agenticContextPanels`, or require the old Git modal. Add these exact contracts:

```ts
assert(/data-agentic-task-inbox/.test(agenticViewSource), 'Agentic task inbox missing');
assert(/data-agentic-run-header/.test(runWorkspaceViewSource), 'Agentic run header missing');
assert(/data-agentic-center-tabs/.test(runWorkspaceViewSource), 'Agentic center tabs missing');
assert(/data-agentic-work-inspector/.test(agenticViewSource), 'Agentic work inspector missing');
assert(/data-agentic-todo-inspector/.test(runWorkspaceViewSource), 'Agentic work plan inspector missing');
assert(/renderAgenticGitSummary\(hasWorkspace\)/.test(agenticViewSource), 'Agentic Git summary missing');
assert(/renderAgenticGitView\(hasWorkspace\)/.test(agenticViewSource), 'central Agentic Git view missing');
assert(!/renderAgenticGitModal/.test(agenticViewSource), 'Agentic Git modal should be removed');
assert(!/계획\s*→\s*실행\s*→\s*검증\s*→\s*검토/.test(agenticViewSource), 'fixed Agentic stepper returned');
```

Read `runWorkspaceViewSource` from the new file near the existing `agenticViewSource` declaration.

- [ ] **Step 2: Update the Git factory’s failing exact-key contract**

```ts
git: [
  'renderAgenticGitSummary', 'renderAgenticGitView',
  'refreshAgenticGit', 'runSelectedAgenticGitAction',
  'initSelectedAgenticGitRepository'
]
```

Update the same exact list in `scripts/smoke-renderer-architecture.ts`.

- [ ] **Step 3: Run the source contracts and confirm the old shell/modal failures**

Run: `npm.cmd run smoke:renderer-agentic -- view && npm.cmd run smoke:agentic-workspace-ui`

Expected: FAIL because the old sidebar/context panels and `renderAgenticGitModal` still exist.

- [ ] **Step 4: Construct and inject the helper without widening the facade**

In `renderer/features/agentic/index.ts`:

```ts
const { createAgenticRunWorkspaceView } = require('./run-workspace-view');
```

Construct it after `transcript` and before `view`:

```ts
const runWorkspaceView = createAgenticRunWorkspaceView({
  state,
  transcript,
  esc,
  escAttr,
  formatNumber
});
```

Pass `runWorkspaceView` into `createAgenticView`. Do not add it to the returned feature facade.

Update `assertViewTodoRowsBehavior()` in `scripts/smoke-renderer-agentic.ts` to pass `runWorkspaceView: methods` beside `git`, `workspace`, and `modelService`; its existing `renderTodoPanelMount(output)` assertion must continue to exercise the DOM-free inline work-plan renderer.

- [ ] **Step 5: Split the Git renderer into summary and central detail surfaces**

Rename the compact renderer to `renderAgenticGitSummary(hasWorkspace)`. It must render branch, dirty/staged counts, up to five changed-file buttons, refresh, optional `Stage all`, and `변경 검토`:

```ts
function renderAgenticGitSummary(hasWorkspace) {
  const status = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
  const counts = status?.counts || {};
  const files = Array.isArray(status?.files) ? status.files : [];
  const repoReady = hasWorkspace && Boolean(status) && status?.isRepo !== false && status?.ok !== false;
  const expanded = state.agenticInspectorSections?.git !== false;
  return `<section class="agentic-git-summary" data-agentic-git-summary>
  <div class="agentic-section-head">
    <div><p class="eyebrow">GIT</p><h3>${esc(status?.branch || 'Repository')}</h3></div>
    <button type="button" class="agentic-inspector-section-toggle pill ${agenticGitStatusTone(status)}" data-agentic-inspector-section="git" aria-expanded="${expanded}">${esc(agenticGitStatusLabel(status))}</button>
  </div>
  <div class="agentic-git-summary-body" ${expanded ? '' : 'hidden'}>
    <div class="agentic-git-summary-files">
      ${files.slice(0, 5).map((file) => `
        <button type="button" data-agentic-git-file="${escAttr(file.path)}" title="${escAttr(file.path)}" aria-current="${state.agenticGitDiffPath === String(file.path || '')}">
          <span>${esc(file.xy || '')}</span><strong>${esc(file.path)}</strong>
        </button>
      `).join('')}
    </div>
    <div class="agentic-git-summary-actions">
      <button type="button" class="secondary slim-btn" data-agentic-git-refresh>새로고침</button>
      <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-all="true" ${repoReady && Number(counts.unstaged || 0) > 0 ? '' : 'disabled'}>Stage all</button>
      <button type="button" class="secondary slim-btn" data-agentic-git-details>변경 검토</button>
    </div>
  </div>
</section>`;
}
```

Rename `renderAgenticGitModal(hasWorkspace)` to `renderAgenticGitView(hasWorkspace)`, remove the backdrop/dialog/close wrappers, and retain the existing scope buttons, file actions, diff, commit, push, PR, and worktree controls inside:

```ts
<section class="agentic-git-view" data-agentic-git-view aria-label="Git 변경 검토">
  <header class="agentic-git-view-head">
    <div><p class="eyebrow">GIT CHANGES</p><h3>${esc(status?.branch || 'Repository')}</h3><span>${esc(agenticGitCountSummary(status))}</span></div>
    <button type="button" class="secondary slim-btn" data-agentic-git-refresh ${state.agenticGitBusy ? 'disabled' : ''}>새로고침</button>
  </header>
  <div class="agentic-git-toolbar" aria-label="Git diff 범위">${renderAgenticGitScopeButtons(disabled)}</div>
  <div class="agentic-git-actions">
    <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Stage all</button>
    <button type="button" class="secondary slim-btn" data-agentic-git-action="unstage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Unstage all</button>
    <button type="button" class="secondary slim-btn danger" data-agentic-git-action="revert" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Revert all</button>
    <button type="button" class="secondary slim-btn" data-agentic-git-action="push" ${disabled ? 'disabled' : ''}>Push</button>
    <button type="button" class="secondary slim-btn" data-agentic-git-action="create_pr" ${disabled ? 'disabled' : ''}>PR</button>
  </div>
  <div class="agentic-git-commit-row">
    <input id="agenticGitCommitMessage" type="text" value="${escAttr(state.agenticGitCommitMessage || '')}" placeholder="Commit message" ${disabled ? 'disabled' : ''} />
    <button type="button" class="secondary slim-btn" data-agentic-git-action="commit" ${disabled ? 'disabled' : ''}>Commit</button>
  </div>
  <div class="agentic-git-view-layout">
    <aside class="agentic-git-files" aria-label="변경 파일">${renderAgenticGitFileRows(status)}</aside>
    <div class="agentic-git-diff-pane">
      <div class="agentic-git-diff-head"><span>${esc(diffNotice)}</span>${state.agenticGitDiffPath ? '<button type="button" class="secondary slim-btn" data-agentic-git-file="">모든 파일</button>' : ''}</div>
      <pre class="agentic-git-diff" tabindex="0">${esc(diffText || '이 범위에 diff가 없습니다.')}</pre>
    </div>
  </div>
  <section class="agentic-git-worktrees" aria-label="Git worktree">
    <div class="agentic-git-worktree-create">
      <input id="agenticGitWorktreeName" type="text" value="${escAttr(state.agenticGitWorktreeName || '')}" placeholder="Worktree name" ${disabled ? 'disabled' : ''} />
      <input id="agenticGitWorktreeBase" type="text" value="${escAttr(state.agenticGitWorktreeBase || '')}" placeholder="Base ref" ${disabled ? 'disabled' : ''} />
      <button type="button" class="secondary slim-btn" data-agentic-git-action="create_worktree" ${disabled ? 'disabled' : ''}>Add worktree</button>
    </div>
    ${renderAgenticGitWorktrees()}
  </section>
</section>
```

Do not change `runSelectedAgenticGitAction` payload creation or its `window.confirm` checks.
Keep `aria-current="true"` on the selected central Git file button, expose the XY status in its accessible name, and keep the diff `<pre>` keyboard-scrollable with `tabindex="0"`.
Preserve the existing explicit empty/error branches: no workspace shows `workspace를 선택하세요`; missing Git executable shows its error; a non-repository shows `Git 저장소가 아닙니다` plus the existing `data-agentic-git-init` action when `canInit !== false`; a clean repository shows branch plus `변경 사항 없음` rather than an empty file scaffold.

- [ ] **Step 6: Replace the view template with the approved information architecture**

Destructure the new helper and Git names at the top of `createAgenticView`, then replace the old layout with this structure:

```ts
host.innerHTML = `
  <div class="agentic-focused-workspace" data-agentic-workspace-shell>
    <aside class="panel agentic-task-inbox" data-agentic-task-inbox aria-label="작업 인박스">
      <header class="agentic-task-inbox-head">
        <div><p class="eyebrow">AGENTIC</p><h2>작업 인박스</h2></div>
        <button type="button" class="primary slim-btn" id="newAgenticConversationBtn" ${inputBlocked ? 'disabled' : ''}>새 작업</button>
      </header>
      <section class="agentic-inbox-workspace">${renderAgenticWorkspaceScopeSummary()}${renderAgenticWorkspaceActions(hasWorkspace)}</section>
      <div class="agentic-inbox-runs">${renderAgenticRunList()}</div>
    </aside>

    <main class="panel agentic-run-canvas">
      ${runWorkspaceView.renderAgenticRunHeader({ run, workspaceTitle, cancelable: state.agenticRunning && !state.agenticCanceling })}
      ${runWorkspaceView.renderAgenticCenterTabs({
        changedFiles: Number(state.agenticGitStatus?.counts?.dirty || 0),
        activityCount: agenticRunEventList(run).length
      })}
      <div class="agentic-center-stage">
        <section id="agenticConversationPanel" role="tabpanel" data-agentic-center-panel="conversation">${renderAgenticAnswerViewer({ hasWorkspace })}</section>
        <section id="agenticChangesPanel" role="tabpanel" data-agentic-center-panel="changes">${renderAgenticGitView(hasWorkspace)}</section>
        <section id="agenticActivityPanel" role="tabpanel" data-agentic-center-panel="activity">${runWorkspaceView.renderAgenticActivityView(run)}</section>
      </div>
      ${renderAgenticComposer({ hasWorkspace, run, inputBlocked, runButtonLabel })}
    </main>

    <aside class="panel agentic-work-inspector" data-agentic-work-inspector aria-label="작업 인스펙터">
      <div id="agenticTodoInspectorMount">${runWorkspaceView.renderAgenticTodoInspector(agenticTodoPanelRun())}</div>
      ${renderAgenticGitSummary(hasWorkspace)}
    </aside>
  </div>
`;
```

Extract the existing composer markup into local `renderAgenticComposer(context)` without changing its control IDs. Delete `renderAgenticContextPanel`, `agenticContextPanelOpen`, `bindAgenticContextPanels`, the old side-panel `renderAgenticTodoPanel`, and modal rendering. Keep `renderAgenticTodoRows` for inline transcript evidence and keep the public `renderTodoPanelMount` adapter.
Remove the `state.agenticGitModalOpen` guard from `restoreAgenticPromptFocus`; the central changes panel is not a dialog and must not suppress normal composer focus restoration.

Change the no-run branch of `renderAgenticAnswerViewer({ hasWorkspace })` so a missing workspace presents the first action in the center while keeping the empty `#agenticMessages` mount:

```ts
${hasWorkspace ? '' : `
  <div class="agentic-empty-state">
    <p class="eyebrow">WORKSPACE REQUIRED</p>
    <h3>작업할 프로젝트를 선택하세요</h3>
    <p>Agentic은 선택한 workspace 안에서만 파일과 명령을 다룹니다.</p>
    <button type="button" class="primary" data-agentic-workspace-picker>workspace 선택</button>
  </div>
`}
<div id="agenticMessages" class="messages chat-messages agentic-messages" role="log" aria-label="Agentic 실행 대화"></div>
```

Handle `[data-agentic-workspace-picker]` together with `#agenticWorkspacePickerBtn` in `events.ts` by calling the existing `actions.selectAgenticWorkspace()`.

Delete `agenticWorkspaceActionIcon`. Render the existing Explorer and VS Code actions as labeled text buttons (`탐색기에서 열기`, `VS Code에서 열기`) so the redesign does not introduce or retain handcrafted inline icons in the edited surface.
Update the `view.ts` owned-function list in `scripts/smoke-renderer-architecture.ts`: remove `agenticWorkspaceActionIcon`, the three context-panel functions, and `renderAgenticTodoPanel`; keep `renderAgenticTodoRows` and `renderAgenticTodoPanelMount`; add `renderAgenticComposer`, `syncAgenticElapsedClock`, and the remaining new local functions using their exact declaration names.

Move `#cancelAgenticRunBtn` to `renderAgenticRunHeader` and remove the composer’s secondary cancel row so the stop action appears once. Keep `#agenticTaskPrompt`, `#agenticFileInput`, `#attachAgenticFileBtn`, `#startAgenticRunBtn`, `#agenticModelSelect`, and attachment preview IDs unchanged:

```ts
function renderAgenticComposer(context: any = {}) {
  const attachmentBusy = Number(state.agenticAttachmentPendingCount || 0) > 0;
  return `
    <div class="composer-shell agentic-composer-panel" data-agentic-composer="true">
      <label class="composer-field">
        <span class="composer-label">후속 지시</span>
        <div id="agenticAttachmentPreview" class="chat-attachment-preview hidden"></div>
        <div class="composer-input-shell">
          <textarea id="agenticTaskPrompt" ${context.hasWorkspace ? '' : 'disabled'} placeholder="작업 내용을 입력하세요. Enter 전송, Shift+Enter 줄바꿈">${esc(state.agenticTaskDraft || '')}</textarea>
          ${renderAgenticCommandMenu(!context.hasWorkspace || context.inputBlocked)}
          <input id="agenticFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
          <button type="button" id="startAgenticRunBtn" class="composer-send-btn" ${!context.hasWorkspace || context.inputBlocked || attachmentBusy ? 'disabled' : ''}>${esc(attachmentBusy ? '첨부 처리 중...' : context.runButtonLabel)}</button>
        </div>
      </label>
      <div class="composer-footer"><div class="composer-meta">${renderAgenticModelControl()}<span class="notice ${context.hasWorkspace ? 'good' : 'warning'}">${context.hasWorkspace ? '선택한 workspace 범위를 사용합니다.' : '실행 전에 workspace를 선택하세요.'}</span></div></div>
    </div>
  `;
}
```

Update `renderAgenticRunList()` so the selected row has `aria-current="true"`, the status label comes from `agenticCurrentActivity(run).runLabel`, and the currently active run shows `state.agenticGitStatus.counts.dirty` when that count is known. Historical rows without a canonical change count omit the count instead of showing a fabricated zero.

Replace the old side-panel mount behavior with targeted work-plan and run-header updates. This preserves the existing transcript-view callback and avoids a whole-view render for each structural stream event:

```ts
function renderAgenticTodoPanelMount(output: any = undefined, options: any = {}) {
  if (arguments.length > 0) return renderAgenticTodoRows(output, options);
  const run = agenticTodoPanelRun();
  const presentation = runWorkspaceView.agenticRunPresentation(run);
  const mount = document.getElementById('agenticTodoInspectorMount');
  if (mount) mount.innerHTML = runWorkspaceView.renderAgenticTodoInspector(run);
  const status = document.querySelector('[data-agentic-run-status-label]');
  if (status) {
    status.className = `pill ${presentation.tone}`;
    status.textContent = presentation.statusLabel;
  }
  const activity = document.querySelector('[data-agentic-current-activity]');
  if (activity) activity.textContent = presentation.activityLabel;
  const progress = document.querySelector('[data-agentic-todo-progress]');
  if (progress) progress.textContent = presentation.todoLabel;
}
```

- [ ] **Step 7: Preserve transcript mounts and start the run-header clock only after render**

Keep `detachAgenticMessagesForViewRender()`/`replaceWith(preservedMessages)` unchanged. Add a local interval that only updates `[data-agentic-elapsed]` while `agenticRunPresentation(run).live` is true:

```ts
let agenticElapsedTimer = null;

function syncAgenticElapsedClock(run) {
  if (agenticElapsedTimer) clearInterval(agenticElapsedTimer);
  agenticElapsedTimer = null;
  const update = () => {
    const host = document.querySelector('#view-agentic [data-agentic-elapsed]');
    if (host) host.textContent = runWorkspaceView.agenticRunPresentation(run).elapsedLabel;
  };
  update();
  if (runWorkspaceView.agenticRunPresentation(run).live) {
    agenticElapsedTimer = setInterval(update, 1000);
  }
}
```

Call it at the end of `render`; do not create timers during factory construction.

- [ ] **Step 8: Run the structural and regression contracts**

Run: `npm.cmd run smoke:renderer-agentic && npm.cmd run smoke:renderer-architecture && npm.cmd run smoke:agentic-workspace-ui && npm.cmd run smoke:agentic-git`

Expected: PASS; the old modal/context-panel assertions are gone, Git payload smoke remains unchanged.

- [ ] **Step 9: Commit the new workspace shell**

```powershell
git add renderer/features/agentic/index.ts renderer/features/agentic/view.ts renderer/features/agentic/git.ts renderer/features/agentic/events.ts scripts/smoke-renderer-agentic.ts scripts/smoke-renderer-architecture.ts scripts/smoke-agentic-workspace-ui.ts
git commit -m "feat(agentic): build focused run workspace shell"
```

### Task 3: Wire center-view switching, activity view, and Git routing

**Files:**
- Modify: `renderer/features/agentic/run-workspace-view.ts`
- Modify: `renderer/features/agentic/view.ts`
- Modify: `renderer/features/agentic/events.ts:10-194`
- Modify: `renderer/features/agentic/index.ts:217-260`
- Modify: `scripts/smoke-renderer-agentic.ts:618-708`
- Modify: `scripts/smoke-renderer-module-runtime.ts:53-145`
- Modify: `scripts/smoke-agentic-workspace-ui.ts:300-500`

**Interfaces:**
- Consumes: Task 2’s `data-agentic-center-view`, `data-agentic-center-panel`, `data-agentic-git-details`, and `data-agentic-git-file` hooks.
- Produces `actions.selectCenterView(viewName, focus)` inside `createAgenticFeature`; this remains internal and is not returned by the facade.
- Produces state-preserving selection for `conversation`, `changes`, and `activity`; switching views retains `agenticSelectedRunId`, transcript scroll state, `agenticGitScope`, `agenticGitDiffPath`, and inspector expansion.

- [ ] **Step 1: Add failing event-routing assertions**

Extend the auxiliary event test in `scripts/smoke-renderer-agentic.ts` with a minimal clickable host and these assertions:

```ts
assert(/data-agentic-center-view/.test(eventsSource), 'Agentic center view click routing missing');
assert(/actions\.selectCenterView\(viewName,\s*true\)/.test(eventsSource), 'Agentic center view selection action missing');
assert(/data-agentic-git-details[\s\S]*selectCenterView\('changes'/.test(eventsSource), 'Git details should open changes view');
assert(/data-agentic-git-file[\s\S]*selectCenterView\('changes'/.test(eventsSource), 'Git file should open changes view');
assert(/data-agentic-inspector-section/.test(eventsSource), 'Agentic inspector expansion routing missing');
assert(/ArrowLeft|ArrowRight|Home|End/.test(eventsSource), 'Agentic tab keyboard navigation missing');
```

Add source contracts that each tab has `role="tab"`, `aria-controls`, and `aria-selected`, and each panel has `role="tabpanel"` and an `aria-labelledby` value.

- [ ] **Step 2: Run the event/source smokes and verify they fail**

Run: `npm.cmd run smoke:renderer-agentic && npm.cmd run smoke:renderer-module-runtime && npm.cmd run smoke:agentic-workspace-ui`

Expected: FAIL because center-view actions and keyboard routing are not wired.

- [ ] **Step 3: Make tab and panel state explicit in the render helper**

In `renderAgenticCenterTabs`, render buttons from one canonical list:

```ts
const centerViews = [
  ['conversation', '대화', 'agenticConversationPanel'],
  ['changes', `변경 ${formatNumber(Number(context.changedFiles || 0))}`, 'agenticChangesPanel'],
  ['activity', `활동 ${formatNumber(Number(context.activityCount || 0))}`, 'agenticActivityPanel']
];
```

Each button uses `id="agenticCenterTab-<view>"`, `role="tab"`, `data-agentic-center-view`, `aria-controls`, `aria-selected`, and `tabindex="0|-1"` based on `state.agenticCenterView`.

In `view.ts`, set `hidden` and `aria-labelledby` on each panel from the same state. Do not remove inactive panels from the DOM.

- [ ] **Step 4: Render activity-only rows from the existing transcript segments**

Implement `renderAgenticActivityView(run)` with no new event model:

```ts
const rows = agenticRunTranscriptSegments(run)
  .filter((segment) => agenticIsStepActivitySegment(segment));
return `
  <div class="agentic-activity-view" data-agentic-activity-view>
    ${rows.length ? rows.map((segment) => `
      <article class="agentic-activity-row" data-agentic-activity-kind="${escAttr(segment.kind || '')}">
        <span class="agentic-activity-marker" aria-hidden="true"></span>
        <div><strong>${esc(agenticSegmentTitle(segment))}</strong><p>${esc(agenticSegmentSummary(segment))}</p></div>
      </article>
    `).join('') : '<p class="empty-note">표시할 활동이 없습니다.</p>'}
  </div>
`;
```

Reasoning/tool/command/error data stays in the canonical transcript; this view is only a filtered projection.

- [ ] **Step 5: Add the internal selection action**

In `renderer/features/agentic/index.ts`:

```ts
function selectCenterView(viewName, focus = false) {
  const normalized = ['conversation', 'changes', 'activity'].includes(String(viewName || ''))
    ? String(viewName)
    : 'conversation';
  state.agenticCenterView = normalized;
  view.render({ preserveMessages: true });
  if (focus) queueMicrotask(() => document.getElementById(`agenticCenterTab-${normalized}`)?.focus());
}
```

Add `selectCenterView` to the internal `actions` object only. Change the Git render dependency to preserve messages:

```ts
render: (options: any = {}) => view.render({ preserveMessages: true, ...options })
```

- [ ] **Step 6: Route tabs and Git clicks**

At the top of the click handler in `events.ts`, after approval handling:

```ts
const centerViewButton = target?.closest?.('[data-agentic-center-view]');
if (centerViewButton) {
  event.preventDefault();
  const viewName = String(centerViewButton.getAttribute('data-agentic-center-view') || 'conversation');
  actions.selectCenterView(viewName, true);
  return;
}
```

Immediately after it, preserve inspector section expansion in renderer state:

```ts
const inspectorSectionButton = target?.closest?.('[data-agentic-inspector-section]');
if (inspectorSectionButton) {
  event.preventDefault();
  const section = String(inspectorSectionButton.getAttribute('data-agentic-inspector-section') || '');
  if (section === 'todos' || section === 'git') {
    state.agenticInspectorSections[section] = state.agenticInspectorSections[section] === false;
    actions.render({ preserveMessages: true });
  }
  return;
}
```

Replace Git modal open/close handling. `data-agentic-git-details` calls `actions.selectCenterView('changes', true)`. A file click sets `state.agenticGitDiffPath`, selects `changes` without focus loss, then calls `refreshAgenticGit({ render: true })`.

In the keydown handler, implement Left/Right/Home/End navigation over `[role="tab"][data-agentic-center-view]`; prevent default and call the same action.

- [ ] **Step 7: Run the view-switching regression set**

Run: `npm.cmd run smoke:renderer-agentic && npm.cmd run smoke:renderer-module-runtime && npm.cmd run smoke:agentic-workspace-ui && npm.cmd run smoke:agentic-rendering`

Expected: PASS; existing transcript render/scroll counters remain valid and no full-view render occurs per stream delta.

- [ ] **Step 8: Commit the center-view behavior**

```powershell
git add renderer/features/agentic/run-workspace-view.ts renderer/features/agentic/view.ts renderer/features/agentic/events.ts renderer/features/agentic/index.ts scripts/smoke-renderer-agentic.ts scripts/smoke-renderer-module-runtime.ts scripts/smoke-agentic-workspace-ui.ts
git commit -m "feat(agentic): add run canvas views"
```

### Task 4: Clarify approval, completion, failure, and cancellation surfaces

**Files:**
- Modify: `renderer/features/agentic/view.ts:213-465`
- Modify: `renderer/features/agentic/run-workspace-view.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts:400-490`
- Modify: `scripts/smoke-agentic-rendering.ts:1380-1515`
- Modify: `scripts/smoke-renderer-architecture.ts:860-980`

**Interfaces:**
- Consumes: Task 1’s `agenticApprovalPresentation(row)`, existing approval rows/buttons, `agenticCurrentActivity(run)`, `agenticTodoProgress(run)`, `agenticRunAnswerText(run)`, and Git dirty count.
- Produces one `[data-agentic-interrupt="approval"]` card for the selected run, one `[data-agentic-outcome]` strip for terminal states, and no duplicate work-plan or Git file lists inside the conversation transcript.

- [ ] **Step 1: Add failing source and rendered-state assertions**

```ts
assert(/data-agentic-approval-purpose/.test(agenticViewSource), 'approval purpose is missing');
assert(/data-agentic-approval-command/.test(agenticViewSource), 'approval command or input is missing');
assert(/data-agentic-approval-scope/.test(agenticViewSource), 'approval scope is missing');
assert(/data-agentic-approval-risk/.test(agenticViewSource), 'approval risk label is missing');
assert(/data-agentic-approval-reason/.test(agenticViewSource), 'approval reason is missing');
assert(/data-agentic-outcome/.test(agenticViewSource), 'terminal Agentic outcome surface is missing');
assert(/status\.startsWith\('cancel'\)/.test(agenticViewSource), 'cancelled outcome branch is missing');
assert(/data-agentic-outcome-status="\$\{normalized\}"/.test(agenticViewSource), 'normalized outcome status hook is missing');
assert(!/id="agenticMessages"[^>]*aria-live/.test(agenticViewSource), 'full Agentic transcript must not be a live region');
```

In the approval-only Electron expression, assert the visible card contains the operation, command/input, workspace scope, risk label, reason, and the existing approve/reject decisions.

- [ ] **Step 2: Run the approval/completion focused smoke and confirm failure**

Run: `npm.cmd run smoke:agentic-workspace-ui && npm.cmd run smoke:agentic-rendering -- --approval-only && npm.cmd run smoke:agentic-rendering -- --completion-only`

Expected: FAIL because the compact approval row lacks the new structured fields and terminal outcome strip.

- [ ] **Step 3: Render one structured approval interrupt**

Inside `renderAgenticApprovalList`, derive and render the projection:

```ts
function renderAgenticApprovalDecisionButtons(row, busy) {
  const id = String(row?.id || '');
  const runId = String(row?.runId || row?.run_id || '').trim();
  return `
    <button type="button" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="approve" ${busy ? 'disabled' : ''}>승인</button>
    <button type="button" class="secondary danger" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="reject" ${busy ? 'disabled' : ''}>거절</button>
  `;
}

const presentation = runWorkspaceView.agenticApprovalPresentation(row);
return `
  <article class="agentic-approval-interrupt" data-agentic-interrupt="approval" data-agentic-approval-id="${escAttr(String(row?.id || ''))}" role="alert" tabindex="-1">
    <header><span class="pill warning">확인 필요</span><h3 data-agentic-approval-purpose>${esc(presentation.purpose)}</h3></header>
    <dl>
      <div><dt>명령 / 입력</dt><dd data-agentic-approval-command>${esc(presentation.command)}</dd></div>
      <div><dt>영향 범위</dt><dd data-agentic-approval-scope>${esc(presentation.scope)}</dd></div>
      <div><dt>위험 수준</dt><dd data-agentic-approval-risk class="${escAttr(presentation.riskTone)}">${esc(presentation.riskLabel)}</dd></div>
      <div><dt>승인이 필요한 이유</dt><dd data-agentic-approval-reason>${esc(presentation.reason)}</dd></div>
    </dl>
    <div class="agentic-approval-actions">${renderAgenticApprovalDecisionButtons(row, busy)}</div>
  </article>
`;
```

Keep the existing approval ID, run ID, decision hooks, busy/finalized state, and controller behavior unchanged.

- [ ] **Step 4: Add a non-duplicating terminal outcome strip**

Add `renderAgenticOutcome(run)` in `view.ts` and place it after the answer viewer, not inside `#agenticMessages`:

```ts
function renderAgenticOutcome(run) {
  const status = String(run?.status || '').toLowerCase();
  if (!['completed', 'failed', 'error', 'cancelled', 'canceled'].includes(status)) return '';
  const normalized = status === 'completed' ? 'completed' : status.startsWith('cancel') ? 'cancelled' : 'failed';
  const progress = runWorkspaceView.agenticTodoProgress(run);
  const dirty = Number(state.agenticGitStatus?.counts?.dirty || 0);
  const incomplete = Math.max(0, progress.total - progress.completed);
  const verificationCount = agenticRunEventList(run).filter((event) => {
    const type = String(event?.type || event?.event || '');
    const input = event?.input && typeof event.input === 'object' ? event.input : {};
    const output = event?.output && typeof event.output === 'object' ? event.output : {};
    return type === 'tool_result'
      && /(?:smoke|test|build|lint)/i.test(String(input.command || output.command || ''))
      && output.ok !== false;
  }).length;
  const title = normalized === 'completed' ? '작업 완료' : normalized === 'failed' ? '작업 실패' : '작업 취소';
  const failure = normalized === 'failed' ? String(run?.error || run?.statusDetail || '활동 로그에서 실패 원인을 확인하세요.') : '';
  return `
    <section class="agentic-outcome" data-agentic-outcome data-agentic-outcome-status="${normalized}" aria-live="polite">
      <header><strong>${title}</strong>${failure ? `<span>${esc(failure)}</span>` : ''}</header>
      <dl class="agentic-outcome-summary">
        <div><dt>변경</dt><dd>${formatNumber(dirty)}개 파일</dd></div>
        <div><dt>검증</dt><dd>${verificationCount ? `${formatNumber(verificationCount)}개 성공 근거` : '기록된 검증 없음'}</dd></div>
        <div><dt>남은 작업</dt><dd>${formatNumber(incomplete)}개</dd></div>
      </dl>
      <div class="agentic-outcome-actions">
        ${dirty ? '<button type="button" class="secondary slim-btn" data-agentic-git-details>변경 검토</button>' : ''}
        ${normalized === 'failed' ? '<button type="button" class="secondary slim-btn" data-agentic-center-view="activity">실패 로그 보기</button>' : ''}
        <button type="button" class="secondary slim-btn" data-agentic-workspace-action="vscode">VS Code에서 열기</button>
        <button type="button" class="secondary slim-btn" data-agentic-focus-composer>${normalized === 'failed' ? '수정 후 재시도' : '후속 지시'}</button>
      </div>
    </section>
  `;
}
```

The transcript remains the single source for the full final answer. The strip only summarizes changes, verification evidence, incomplete work, and next actions. For failed state, display the existing normalized run error once in this strip and leave raw event diagnostics in the Activity view. For cancelled state, retain partial transcript and Git state.

- [ ] **Step 5: Wire follow-up and approval focus without repeated focus theft**

Handle `[data-agentic-focus-composer]` by focusing `#agenticTaskPrompt`. Add this render-time focus synchronizer in `view.ts` and call it after the new DOM is mounted:

```ts
let focusedApprovalId = '';

function syncAgenticApprovalFocus(run) {
  const rows = agenticApprovalRowsForRun(run, state.agenticApprovals);
  const nextId = String(rows[0]?.id || '');
  if (nextId && nextId !== focusedApprovalId) {
    queueMicrotask(() => document.querySelector(`[data-agentic-approval-id="${CSS.escape(nextId)}"]`)?.focus());
  } else if (!nextId && focusedApprovalId) {
    queueMicrotask(() => document.querySelector('[data-agentic-run-header]')?.focus({ preventScroll: true }));
  }
  focusedApprovalId = nextId;
}
```

Give the run header `tabindex="-1"`. Use `role="status"` only on the compact run status and terminal outcome; use `role="alert"` on the approval interrupt. Remove the existing `aria-live="polite"` from `#agenticMessages`, and do not add `aria-live` to the activity list or transcript container.

Add `renderAgenticApprovalDecisionButtons`, `renderAgenticOutcome`, and `syncAgenticApprovalFocus` to the exact `view.ts` owned-function list in `scripts/smoke-renderer-architecture.ts`.

- [ ] **Step 6: Run decision and terminal-state coverage**

Run: `npm.cmd run smoke:agentic-workspace-ui && npm.cmd run smoke:agentic-rendering -- --approval-only && npm.cmd run smoke:agentic-rendering -- --completion-only && npm.cmd run smoke:agentic-approval-resume && npm.cmd run smoke:agentic-approval-safety && npm.cmd run smoke:agentic-cancel && npm.cmd run smoke:agentic-error-surface`

Expected: PASS; approval resume payloads and error grouping remain unchanged.

- [ ] **Step 7: Commit the decision and outcome hierarchy**

```powershell
git add renderer/features/agentic/view.ts renderer/features/agentic/run-workspace-view.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-agentic-rendering.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(agentic): clarify run decisions and outcomes"
```

### Task 5: Apply the approved desktop visual system and responsive drawers

**Files:**
- Modify: `renderer/features/agentic/view.ts`
- Modify: `renderer/features/agentic/events.ts`
- Modify: `renderer/styles-v3/50-agentic.css:1-589`
- Modify: `renderer/styles-v3/80-markdown.css:35-60`
- Modify: `renderer/styles-v3/90-responsive.css:1-560, 746-1009`
- Modify: `scripts/smoke-agentic-workspace-ui.ts:460-520`
- Modify: `scripts/smoke-renderer-module-runtime.ts:53-145`
- Modify: `scripts/smoke-renderer-architecture.ts:884-910`

**Interfaces:**
- Consumes: Task 2’s shell regions and Task 3’s center panels.
- Produces `[data-agentic-task-inbox-toggle]`, `[data-agentic-inspector-toggle]`, `[data-agentic-drawer-scrim]`, `.is-open`, focus trapping, Escape close, and focus restoration to `#agenticTaskInboxToggle` or `#agenticInspectorToggle`.
- Produces CSS grid widths: desktop `clamp(240px, 19vw, 300px) minmax(560px, 1fr) clamp(300px, 23vw, 340px)`; medium `minmax(0, 1fr) 300px`; narrow `minmax(0, 1fr)`.

- [ ] **Step 1: Add failing breakpoint, target-size, and focus contracts**

```ts
assert(/grid-template-columns:\s*clamp\(240px,\s*19vw,\s*300px\)\s+minmax\(560px,\s*1fr\)\s+clamp\(300px,\s*23vw,\s*340px\)/.test(css), 'desktop focused workspace grid missing');
assert(/@media\s*\(max-width:\s*1319px\)[\s\S]*agentic-task-inbox[\s\S]*position:\s*fixed/.test(responsiveCss), 'task inbox drawer breakpoint missing');
assert(/@media\s*\(max-width:\s*1023px\)[\s\S]*agentic-work-inspector[\s\S]*position:\s*fixed/.test(responsiveCss), 'work inspector drawer breakpoint missing');
assert(/@media\s*\(max-width:\s*759px\)[\s\S]*min-height:\s*44px/.test(responsiveCss), 'narrow target size missing');
assert(/overflow-x:\s*auto/.test(css) && /agentic-git-diff/.test(css), 'Git diff horizontal scrolling missing');
assert(/agentic-messages\s*>\s*\.message\.assistant[\s\S]*background:\s*transparent/.test(markdownCss), 'Agentic assistant document surface missing');
assert(/data-agentic-task-inbox-toggle/.test(agenticViewSource), 'task inbox drawer trigger missing');
assert(/data-agentic-inspector-toggle/.test(agenticViewSource), 'work inspector drawer trigger missing');
assert(/data-agentic-drawer-scrim/.test(agenticViewSource), 'Agentic drawer scrim missing');
assert(/Escape/.test(eventsSource) && /focusAgenticDrawer/.test(eventsSource), 'drawer keyboard handling missing');
```

Read `renderer/styles-v3/80-markdown.css` into `markdownCss` beside the existing Agentic CSS sources before running these assertions.

- [ ] **Step 2: Run the UI and module smokes and confirm failure**

Run: `npm.cmd run smoke:agentic-workspace-ui && npm.cmd run smoke:renderer-module-runtime`

Expected: FAIL because the new layout has no approved grid/drawer styling or focus lifecycle.

- [ ] **Step 3: Replace the old Agentic layout CSS**

Delete obsolete `.agentic-layout`, `.agentic-sidebar`, `.agentic-context-panel`, and Git modal rules. Start the new layout with:

```css
#view-agentic .agentic-focused-workspace {
  display: grid;
  grid-template-columns: clamp(240px, 19vw, 300px) minmax(560px, 1fr) clamp(300px, 23vw, 340px);
  gap: 12px;
  min-width: 0;
  height: 100%;
  overflow: hidden;
}

#view-agentic .agentic-task-inbox,
#view-agentic .agentic-run-canvas,
#view-agentic .agentic-work-inspector {
  min-width: 0;
  min-height: 0;
}

#view-agentic .agentic-run-canvas {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto auto;
  overflow: hidden;
}

#view-agentic .agentic-center-stage,
#view-agentic [data-agentic-center-panel] {
  min-width: 0;
  min-height: 0;
  height: 100%;
}

#view-agentic .agentic-work-inspector {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  overflow: hidden;
}

#view-agentic .agentic-git-diff {
  overflow: auto;
  white-space: pre;
  overscroll-behavior: contain;
}
```

Use existing shell tokens and dark navigation colors. Apply the approved teal only to active tabs, current work, user messages, and primary decisions; use neutral document surfaces for assistant output.

In `renderer/styles-v3/80-markdown.css`, keep user requests as the compact teal surface and remove the enclosing assistant card so the transcript reads as a document:

```css
#view-agentic .agentic-messages > .message.assistant {
  border: 0;
  border-bottom: 1px solid var(--v3-line);
  border-radius: 0;
  padding-inline: 4px;
  background: transparent;
}

#view-agentic .agentic-messages > .message.user {
  border: 1px solid rgba(63, 131, 123, 0.28);
  border-radius: var(--v3-radius-md);
  padding: 12px 14px;
  background: var(--v3-accent-soft);
}
```

- [ ] **Step 4: Add drawer triggers and scrim to the view**

Place the triggers in the run header toolbar:

```ts
<button id="agenticTaskInboxToggle" type="button" class="secondary agentic-drawer-trigger" data-agentic-task-inbox-toggle aria-controls="agenticTaskInbox" aria-expanded="${state.agenticTaskInboxOpen}">작업</button>
<button id="agenticInspectorToggle" type="button" class="secondary agentic-drawer-trigger" data-agentic-inspector-toggle aria-controls="agenticWorkInspector" aria-expanded="${state.agenticWorkInspectorOpen}">계획 · Git</button>
```

Give both asides those IDs, append one `<button type="button" class="agentic-drawer-scrim" data-agentic-drawer-scrim aria-label="패널 닫기"></button>`, and add `is-open` based on state.

- [ ] **Step 5: Implement one focus lifecycle for both drawers**

Add these internal helpers in `events.ts`:

```ts
function focusAgenticDrawer(host, selector) {
  queueMicrotask(() => host.querySelector(`${selector} button:not([disabled]), ${selector} [href], ${selector} input:not([disabled]), ${selector} textarea:not([disabled])`)?.focus());
}

function closeAgenticDrawers(state, actions, returnFocusId = '') {
  state.agenticTaskInboxOpen = false;
  state.agenticWorkInspectorOpen = false;
  actions.render({ preserveMessages: true });
  if (returnFocusId) queueMicrotask(() => document.getElementById(returnFocusId)?.focus());
}

function trapAgenticDrawerFocus(event, drawer) {
  const focusable = [...drawer.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
```

Opening one drawer closes the other. Scrim and Escape call `closeAgenticDrawers`. On Tab while a drawer is open, cycle between the first and last enabled focusable controls in that drawer. Leave desktop visibility to CSS; do not infer viewport width in TypeScript.
Register `focusAgenticDrawer`, `closeAgenticDrawers`, and `trapAgenticDrawerFocus` in the `events.ts` owned-function list in `scripts/smoke-renderer-architecture.ts`.

Use these click branches before the composer actions:

```ts
if (target?.closest?.('[data-agentic-task-inbox-toggle]')) {
  state.agenticTaskInboxOpen = !state.agenticTaskInboxOpen;
  state.agenticWorkInspectorOpen = false;
  actions.render({ preserveMessages: true });
  if (state.agenticTaskInboxOpen) focusAgenticDrawer(host, '[data-agentic-task-inbox]');
  return;
}
if (target?.closest?.('[data-agentic-inspector-toggle]')) {
  state.agenticWorkInspectorOpen = !state.agenticWorkInspectorOpen;
  state.agenticTaskInboxOpen = false;
  actions.render({ preserveMessages: true });
  if (state.agenticWorkInspectorOpen) focusAgenticDrawer(host, '[data-agentic-work-inspector]');
  return;
}
if (target?.closest?.('[data-agentic-drawer-scrim]')) {
  const returnFocusId = state.agenticTaskInboxOpen ? 'agenticTaskInboxToggle' : 'agenticInspectorToggle';
  closeAgenticDrawers(state, actions, returnFocusId);
  return;
}
```

At the start of the existing keydown handler:

```ts
const openDrawer = state.agenticTaskInboxOpen
  ? host.querySelector('[data-agentic-task-inbox]')
  : state.agenticWorkInspectorOpen
    ? host.querySelector('[data-agentic-work-inspector]')
    : null;
if (openDrawer && event.key === 'Escape') {
  event.preventDefault();
  closeAgenticDrawers(
    state,
    actions,
    state.agenticTaskInboxOpen ? 'agenticTaskInboxToggle' : 'agenticInspectorToggle'
  );
  return;
}
if (openDrawer && event.key === 'Tab') trapAgenticDrawerFocus(event, openDrawer);
```

- [ ] **Step 6: Implement the exact responsive layout**

```css
@media (max-width: 1319px) {
  #view-agentic .agentic-focused-workspace {
    grid-template-columns: minmax(0, 1fr) 300px;
  }
  #view-agentic .agentic-task-inbox { position: fixed; transform: translateX(-104%); }
  #view-agentic .agentic-task-inbox.is-open { transform: translateX(0); }
  #view-agentic [data-agentic-task-inbox-toggle] { display: inline-flex; }
}

@media (max-width: 1023px) {
  #view-agentic .agentic-focused-workspace { grid-template-columns: minmax(0, 1fr); }
  #view-agentic .agentic-work-inspector { position: fixed; transform: translateX(104%); }
  #view-agentic .agentic-work-inspector.is-open { transform: translateX(0); }
  #view-agentic [data-agentic-inspector-toggle] { display: inline-flex; }
}

@media (max-width: 759px) {
  #view-agentic .agentic-drawer-trigger,
  #view-agentic [role="tab"],
  #view-agentic .composer-send-btn { min-height: 44px; }
  #view-agentic .agentic-task-inbox,
  #view-agentic .agentic-work-inspector { width: min(88vw, 340px); }
}
```

The fixed drawers must be bounded to the Agentic content area below the app header, carry a higher stacking level than the canvas and lower than approval interrupts, and use the scrim only while open.

- [ ] **Step 7: Add motion and focus safeguards**

Use `:focus-visible` rings on tabs, run rows, Git rows, and drawer controls. Add a `prefers-reduced-motion: reduce` rule that removes drawer and tab-indicator transitions. Ensure `[hidden] { display: none !important; }` applies to center panels.

- [ ] **Step 8: Run the source, CSS, and interaction contracts**

Run: `npm.cmd run smoke:agentic-workspace-ui && npm.cmd run smoke:renderer-module-runtime && npm.cmd run smoke:renderer-agentic && npm.cmd run smoke:agentic-rendering`

Expected: PASS; no old sidebar/modal selector is required and the stream rendering performance assertions remain unchanged.

- [ ] **Step 9: Commit responsive styling and accessibility**

```powershell
git add renderer/features/agentic/view.ts renderer/features/agentic/events.ts renderer/styles-v3/50-agentic.css renderer/styles-v3/80-markdown.css renderer/styles-v3/90-responsive.css scripts/smoke-agentic-workspace-ui.ts scripts/smoke-renderer-module-runtime.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(agentic): add responsive focused workspace"
```

### Task 6: Add real Electron coverage and visual comparison gates

**Files:**
- Modify: `renderer/features/agentic/smoke-hook.ts:58-229`
- Modify: `scripts/smoke-agentic-rendering.ts:30-120, 1820-2080`
- Modify: `package.json:55-105`
- Modify: `scripts/smoke-all.ts:30-95`

**Interfaces:**
- Consumes: `window.__agenticSmokeRender.renderRuns(input)` and the stable DOM hooks from Tasks 2–5.
- Produces optional `renderRuns` inputs `centerView`, `gitStatus`, `gitDiff`, `taskInboxOpen`, and `workInspectorOpen`.
- Produces `snapshot().workspace` with exact fields `centerView`, `runStatus`, `todoPresent`, `todoVisible`, `todoCount`, `gitSummaryVisible`, `changedFileCount`, `taskInboxVisible`, `workInspectorVisible`, `taskInboxOpen`, `workInspectorOpen`, and `documentOverflowX`.
- Produces npm script `smoke:agentic-focused-workspace` and one `smoke-all` entry.

- [ ] **Step 1: Write the failing focused-workspace Electron mode**

Add `buildFocusedWorkspaceExpression(width)` and `assertFocusedWorkspaceSnapshot(snapshot, width)` to `scripts/smoke-agentic-rendering.ts`. Reuse its existing Electron launch, isolated data root, smoke-hook enablement, and CDP client. The in-page fixture must be:

```ts
window.__agenticSmokeRender.renderRuns({
  centerView: 'conversation',
  activeRunId: 'focused-run',
  selectedRunId: 'focused-run',
  running: true,
  gitStatus: {
    ok: true,
    isRepo: true,
    branch: 'codex/agentic-focused-workspace',
    clean: false,
    counts: { dirty: 3, staged: 1, unstaged: 2, untracked: 0 },
    files: [
      { path: 'renderer/features/agentic/view.ts', xy: ' M', unstaged: true },
      { path: 'renderer/features/agentic/git.ts', xy: 'M ', staged: true },
      { path: 'renderer/styles-v3/50-agentic.css', xy: ' M', unstaged: true }
    ]
  },
  gitDiff: { diff: 'diff --git a/renderer/features/agentic/view.ts b/renderer/features/agentic/view.ts\n+focused workspace' },
  runs: [{
    runId: 'focused-run',
    status: 'running',
    prompt: 'Agentic 화면을 재설계해',
    startedAt: '2026-08-08T00:00:00.000Z',
    agenticEvents: [
      { type: 'todo_snapshot', output: { todos: [
        { id: '1', content: '현재 화면 분석', status: 'completed', evidence: 'renderer inspected' },
        { id: '2', content: '집중형 작업 공간 구현', status: 'in_progress' },
        { id: '3', content: '회귀 검증', status: 'pending' }
      ] } },
      { type: 'tool_start', step: 2, tool: 'write_file', input: { path: 'renderer/features/agentic/view.ts' } }
    ]
  }]
});
```

Wrap that fixture in this expression body and return deterministic interaction results:

```ts
function buildFocusedWorkspaceExpression(width) {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate) => {
        const started = Date.now();
        while (Date.now() - started < 10000) {
          const value = predicate();
          if (value) return value;
          await wait(40);
        }
        throw new Error('focused_workspace_wait_timeout');
      };
      await waitFor(() => window.__agenticSmokeRender);
      window.__agenticSmokeRender.renderRuns({
        centerView: 'conversation',
        activeRunId: 'focused-run',
        selectedRunId: 'focused-run',
        running: true,
        gitStatus: {
          ok: true,
          isRepo: true,
          branch: 'codex/agentic-focused-workspace',
          clean: false,
          counts: { dirty: 3, staged: 1, unstaged: 2, untracked: 0 },
          files: [
            { path: 'renderer/features/agentic/view.ts', xy: ' M', unstaged: true },
            { path: 'renderer/features/agentic/git.ts', xy: 'M ', staged: true },
            { path: 'renderer/styles-v3/50-agentic.css', xy: ' M', unstaged: true }
          ]
        },
        gitDiff: { diff: 'diff --git a/renderer/features/agentic/view.ts b/renderer/features/agentic/view.ts\\n+focused workspace' },
        runs: [{
          runId: 'focused-run',
          status: 'running',
          prompt: 'Agentic 화면을 재설계해',
          startedAt: '2026-08-08T00:00:00.000Z',
          agenticEvents: [
            { type: 'todo_snapshot', output: { todos: [
              { id: '1', content: '현재 화면 분석', status: 'completed', evidence: 'renderer inspected' },
              { id: '2', content: '집중형 작업 공간 구현', status: 'in_progress' },
              { id: '3', content: '회귀 검증', status: 'pending' }
            ] } },
            { type: 'tool_start', step: 2, tool: 'write_file', input: { path: 'renderer/features/agentic/view.ts' } }
          ]
        }]
      });
      const initial = window.__agenticSmokeRender.snapshot().workspace;
      let inboxFocusInside = null;
      let inboxFocusRestored = null;
      let inspectorFocusInside = null;
      let inspectorFocusRestored = null;
      if (${width} < 1320) {
        document.getElementById('agenticTaskInboxToggle').click();
        await waitFor(() => window.__agenticSmokeRender.snapshot().workspace.taskInboxOpen);
        inboxFocusInside = Boolean(document.activeElement?.closest?.('[data-agentic-task-inbox]'));
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await waitFor(() => !window.__agenticSmokeRender.snapshot().workspace.taskInboxOpen);
        inboxFocusRestored = document.activeElement?.id === 'agenticTaskInboxToggle';
      }
      if (${width} < 1024) {
        document.getElementById('agenticInspectorToggle').click();
        await waitFor(() => window.__agenticSmokeRender.snapshot().workspace.workInspectorOpen);
        inspectorFocusInside = Boolean(document.activeElement?.closest?.('[data-agentic-work-inspector]'));
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await waitFor(() => !window.__agenticSmokeRender.snapshot().workspace.workInspectorOpen);
        inspectorFocusRestored = document.activeElement?.id === 'agenticInspectorToggle';
      }
      document.getElementById('agenticCenterTab-changes').click();
      await waitFor(() => window.__agenticSmokeRender.snapshot().workspace.centerView === 'changes');
      document.querySelector('#agenticChangesPanel [data-agentic-git-file]')?.click();
      await wait(80);
      return {
        width: ${width},
        initial,
        changes: window.__agenticSmokeRender.snapshot().workspace,
        inboxFocusInside,
        inboxFocusRestored,
        inspectorFocusInside,
        inspectorFocusRestored,
        changesPanelVisible: Boolean(document.getElementById('agenticChangesPanel')?.getClientRects().length)
      };
    })();
  `;
}

function assertFocusedWorkspaceSnapshot(snapshot, width) {
  assert(snapshot?.initial?.documentOverflowX === false, `document overflow at ${width}px`);
  assert(snapshot?.initial?.todoPresent === true, `work plan missing from DOM at ${width}px`);
  assert(snapshot?.initial?.changedFileCount === 3, `Git count mismatch at ${width}px`);
  assert(snapshot?.changes?.centerView === 'changes' && snapshot?.changesPanelVisible === true, `changes view failed at ${width}px`);
  assert(snapshot?.changes?.todoPresent === true, `work plan disappeared in changes view at ${width}px`);
  if (width >= 1320) {
    assert(snapshot.initial.taskInboxVisible && snapshot.initial.workInspectorVisible && snapshot.initial.todoVisible, 'desktop rails must remain visible');
  } else {
    assert(snapshot.inboxFocusInside === true && snapshot.inboxFocusRestored === true, `inbox focus lifecycle failed at ${width}px`);
  }
  if (width >= 1024) {
    assert(snapshot.initial.workInspectorVisible && snapshot.initial.todoVisible, `inspector must remain visible at ${width}px`);
  } else {
    assert(snapshot.initial.workInspectorVisible === false, 'narrow inspector should start closed');
    assert(snapshot.inspectorFocusInside === true && snapshot.inspectorFocusRestored === true, 'inspector focus lifecycle failed');
  }
}
```

For widths `1440`, `1180`, `1024`, and `760`, use `Emulation.setDeviceMetricsOverride` with height `900`, then assert:

```ts
assert(snapshot.documentOverflowX === false, `document overflow at ${width}px`);
assert(snapshot.todoPresent === true, `work plan missing from DOM at ${width}px`);
assert(snapshot.changedFileCount === 3, `Git count mismatch at ${width}px`);
```

At 1440px assert both side areas and the work plan are visible. At 1180px and 1024px assert the inbox is closed, the inspector/work plan is visible, then open and close only the inbox drawer with focus restoration. At 760px assert both rails are initially hidden, then open and close each drawer separately, assert focus moves inside it, press Escape, and assert focus returns to the correct trigger. Click `변경 3`, select a file, and assert the central Git view is active; at desktop the work plan remains visible, and at 760px it remains present and is visible again when the inspector drawer opens.

- [ ] **Step 2: Register the smoke and confirm it fails on the missing hook fields**

Add to `package.json`:

```json
"smoke:agentic-focused-workspace": "npm run build && node build/scripts/smoke-agentic-rendering.js --focused-workspace-only"
```

Add this suite immediately after `nodeScript('smoke-agentic-rendering')` in `scripts/smoke-all.ts`:

```ts
[
  process.execPath,
  [path.join(scriptDir, 'smoke-agentic-rendering.js'), '--focused-workspace-only']
],
```

Run: `npm.cmd run smoke:agentic-focused-workspace`

Expected: FAIL because the smoke hook does not accept Git/view fixture state or return workspace layout fields.

- [ ] **Step 3: Extend the guarded smoke hook without widening its factory API**

Inside `renderRuns(input)`, normalize fixture-only state:

```ts
state.agenticCenterView = ['conversation', 'changes', 'activity'].includes(String(input.centerView || ''))
  ? String(input.centerView)
  : 'conversation';
state.agenticGitStatus = input.gitStatus && typeof input.gitStatus === 'object' ? input.gitStatus : null;
state.agenticGitDiff = input.gitDiff && typeof input.gitDiff === 'object' ? input.gitDiff : null;
state.agenticTaskInboxOpen = input.taskInboxOpen === true;
state.agenticWorkInspectorOpen = input.workInspectorOpen === true;
```

In `snapshot()` define viewport visibility, then add:

```ts
const elementVisible = (element) => {
  if (!element) return false;
  const style = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.display !== 'none' && style.visibility !== 'hidden'
    && rect.width > 0 && rect.height > 0
    && rect.right > 0 && rect.left < window.innerWidth;
};

workspace: {
  centerView: String(state.agenticCenterView || 'conversation'),
  runStatus: String(run?.status || ''),
  todoPresent: Boolean(document.querySelector('[data-agentic-todo-inspector]')),
  todoVisible: elementVisible(document.querySelector('[data-agentic-todo-inspector]')),
  todoCount: document.querySelectorAll('[data-agentic-todo-inspector] .agentic-todo-row').length,
  gitSummaryVisible: elementVisible(document.querySelector('[data-agentic-git-summary]')),
  changedFileCount: Number(state.agenticGitStatus?.counts?.dirty || 0),
  taskInboxVisible: elementVisible(document.querySelector('[data-agentic-task-inbox]')),
  workInspectorVisible: elementVisible(document.querySelector('[data-agentic-work-inspector]')),
  taskInboxOpen: Boolean(state.agenticTaskInboxOpen),
  workInspectorOpen: Boolean(state.agenticWorkInspectorOpen),
  documentOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
}
```

Keep `createAgenticSmokeHook`’s exact two-member factory API unchanged.

In `scripts/smoke-agentic-rendering.ts` main, select the new mode before the existing focused-mode expression selection:

```ts
const focusedWorkspaceOnly = process.argv.includes('--focused-workspace-only');
if (focusedWorkspaceOnly) {
  const snapshots = [];
  for (const width of [1440, 1180, 1024, 760]) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width, height: 900, deviceScaleFactor: 1, mobile: false
    });
    const snapshot = await client.evaluate(buildFocusedWorkspaceExpression(width));
    assertFocusedWorkspaceSnapshot(snapshot, width);
    snapshots.push(snapshot);
  }
  await client.send('Emulation.clearDeviceMetricsOverride');
  console.log(JSON.stringify({ ok: true, focusedWorkspace: snapshots }));
  return;
}
```

- [ ] **Step 4: Cover terminal and interrupt states in the same Electron session**

After the running layout checks, render and assert these canonical statuses:

```ts
for (const [status, expectedLabel] of [
  ['waiting_approval', '확인 필요'],
  ['completed', '완료'],
  ['failed', '실패'],
  ['cancelled', '취소']
]) {
  const runId = `focused-${status}`;
  window.__agenticSmokeRender.renderRuns({
    activeRunId: runId,
    selectedRunId: runId,
    approvals: status === 'waiting_approval' ? [{
      id: 'focused-approval', runId, status: 'pending', operation: 'terminal',
      arguments: { command: 'npm.cmd run smoke:all' }, cwd: 'D:\\study\\local_client'
    }] : [],
    runs: [{
      runId,
      status,
      prompt: `${status} surface`,
      error: status === 'failed' ? 'focused failure' : '',
      finalText: status === 'completed' ? 'focused completion' : ''
    }]
  });
  const text = document.querySelector('[data-agentic-run-header]')?.textContent || '';
  if (!text.includes(expectedLabel)) throw new Error(`missing status label:${status}`);
}
```

For `waiting_approval`, include one approval row with `operation`, `arguments.command`, and `cwd` so the structured interrupt is also checked.

- [ ] **Step 5: Run the Electron smoke and existing focused suites**

Run: `npm.cmd run smoke:agentic-focused-workspace && npm.cmd run smoke:agentic-rendering && npm.cmd run smoke:agentic-completion-ui`

Expected: PASS at all four viewports with no document overflow, correct view routing, and focus restoration.

- [ ] **Step 6: Capture and compare the approved visual states**

Run the new smoke with:

```powershell
$env:LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR = 'output/agentic-focused-workspace'
npm.cmd run smoke:agentic-focused-workspace
Remove-Item Env:LOCAL_CLIENT_SMOKE_SCREENSHOT_DIR
```

Capture `running`, `approval`, `completed`, `failed`, and `changes` at 1440×900 plus the drawer states at 1180×900, 1024×900, and 760×900. Compare each 1440 screenshot side-by-side with `docs/superpowers/specs/assets/2026-08-08-agentic-focused-run-workspace.png` at the same viewport.

Verify these visible properties before proceeding: task inbox width 240–300px; run canvas at least 560px; inspector 300–340px; work plan remains above Git; no fixed flow stepper; active tab underline is unambiguous; transcript uses one scroll surface; Git diff is the only horizontal scroll surface; drawer edges, scrim, focus ring, spacing, borders, radii, and typography match the approved direction.

- [ ] **Step 7: Commit the real UI coverage**

```powershell
git add renderer/features/agentic/smoke-hook.ts scripts/smoke-agentic-rendering.ts package.json scripts/smoke-all.ts
git commit -m "test(agentic): cover focused run workspace states"
```

Do not add files under `output/` to Git.

### Task 7: Update user documentation and run the final regression gate

**Files:**
- Modify: `manual.md:624-733`
- Modify: `README.md:144-166, 221-232, 312-316`
- Modify: `scripts/smoke-agentic-docs.ts:18-42`

**Interfaces:**
- Consumes: the final UI labels and behavior from Tasks 2–6.
- Produces user-facing documentation for task inbox, run header, center views, persistent work plan/Git summary, central Git review, and responsive drawers. No code interface changes.

- [ ] **Step 1: Add a failing documentation contract**

```ts
for (const label of ['작업 인박스', '대화', '변경', '활동', '작업 계획', '변경 검토']) {
  assert(manual.includes(label), `manual should document Agentic focused workspace label:${label}`);
}
assert(readme.includes('work inspector'), 'README should describe the Agentic work inspector');
assert(!manual.includes('계획 → 실행 → 검증 → 검토'), 'manual should not describe a fixed Agentic stepper');
```

- [ ] **Step 2: Run the docs smoke and verify it fails**

Run: `npm.cmd run smoke:agentic-docs`

Expected: FAIL because the new screen labels and work inspector are not documented.

- [ ] **Step 3: Rewrite the Agentic screen instructions**

Update `manual.md` section 5.5 to state:

```md
Agentic 화면은 `작업 인박스`, 중앙 run canvas, 오른쪽 work inspector로 구성됩니다. 작업 인박스에서 workspace와 이전 실행을 고르고, run header에서 현재 상태·현재 활동·작업 계획 완료율·경과 시간을 확인합니다. 중앙의 `대화`, `변경 N`, `활동 N` 탭은 각각 결과 대화, 전체 Git 검토, reasoning/tool/command 활동을 표시합니다.

오른쪽 `작업 계획`은 데스크톱에서 항상 보이며 완료 근거와 현재 진행 항목을 구분합니다. Git 요약은 branch, 변경 파일 수, staged 상태와 최대 5개 파일을 표시합니다. 파일이나 `변경 검토`를 선택하면 중앙 `변경` 탭으로 이동하며, 작업 계획은 그대로 유지됩니다.

좁은 화면에서는 작업 인박스와 work inspector가 각각 `작업`, `계획 · Git` 버튼으로 여는 drawer가 됩니다. Escape로 닫으면 focus가 원래 버튼으로 돌아갑니다.
```

Update the README’s Agentic summary with the same information architecture while keeping runtime, policy, and persistence text intact.

- [ ] **Step 4: Run documentation and targeted UI regression tests**

Run: `npm.cmd run smoke:agentic-docs && npm.cmd run smoke:renderer-state && npm.cmd run smoke:renderer-agentic && npm.cmd run smoke:renderer-architecture && npm.cmd run smoke:agentic-workspace-ui && npm.cmd run smoke:agentic-focused-workspace && npm.cmd run smoke:agentic-rendering && npm.cmd run smoke:agentic-completion-ui && npm.cmd run smoke:agentic-git && npm.cmd run smoke:agentic-approval-resume && npm.cmd run smoke:agentic-approval-safety && npm.cmd run smoke:agentic-cancel && npm.cmd run smoke:agentic-error-surface && npm.cmd run smoke:agentic-ui-encoding`

Expected: every command exits 0; Electron smokes report no overflow or focus failure.

- [ ] **Step 5: Commit the documentation**

```powershell
git add manual.md README.md scripts/smoke-agentic-docs.ts
git commit -m "docs(agentic): document focused run workspace"
```

- [ ] **Step 6: Run the full release-quality gate from the committed tree**

Run: `npm.cmd run build && npm.cmd run smoke:all`

Expected: build exits 0 and `smoke:all` prints its final success JSON without `SMOKE FAIL:`.

- [ ] **Step 7: Inspect final repository state**

Run: `git status --short --branch && git log -7 --oneline`

Expected: only intentionally ignored screenshot artifacts may exist under `output/`; tracked working tree is clean and the seven focused commits are visible.
