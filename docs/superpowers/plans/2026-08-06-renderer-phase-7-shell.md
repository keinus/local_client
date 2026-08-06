# Renderer Phase 7 Shell Extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract the remaining renderer Shell behavior from `renderer/app.ts` into five focused CommonJS modules while preserving every observable behavior and leaving `app.ts` as a composition/bootstrap root of at most 500 lines.

**Architecture:** `renderer/features/shell/index.ts` composes construction-silent conversation-find, navigation, shutdown, and event factories and exposes one exact 15-member facade. `renderer/app.ts` remains the sole renderer entry, constructs that facade last, and supplies named lazy ports so no Shell leaf imports another feature, renderer state, or the app entry.

**Tech Stack:** Electron renderer, TypeScript in CommonJS style, esbuild renderer bundling, Node/TypeScript smoke scripts, Git.

## Global Constraints

- Baseline is Phase 6 commit `c15861a`; the approved design is `docs/superpowers/specs/2026-08-06-renderer-phase-7-shell-design.md` at commit `98af43b`.
- Preserve every user-visible behavior, DOM ID, selector, markup order, Korean string, CSS hook, focus rule, scroll rule, accessibility attribute, and responsive behavior.
- Preserve the single mutable renderer state object, state defaults, state mutation order, preload method names, subscription order, payloads, optional checks, and error propagation.
- Preserve animation-frame scheduling, the 50 ms paint fallback, the 32 KiB prompt fast path, shutdown elapsed timer behavior, and the 2,500 ms jobs poller.
- Preserve exact mount, render, event registration, resize, bootstrap, stream subscription, refresh, focus, and error ordering.
- Every factory is construction-silent: construction performs no DOM lookup, state mutation, callback invocation, timer/animation-frame registration, storage access, or listener registration.
- Shell leaves import neither `renderer/app.ts`, `renderer/state.ts`, nor Admin, Chat, Knowledge, or Agentic modules; cross-feature calls use named injected ports.
- Keep `renderer/app.ts` as the sole esbuild renderer entry and keep CommonJS modules, two-space indentation, single quotes, and semicolons.
- Do not edit generated `build/`, `dist/`, or `output/` files. Do not change CSS, HTML, Markdown viewer, preload, IPC, main-process, providers, prompts, persistence, dependencies, versions, release, or product workflow behavior.
- Use `apply_patch` for source and documentation edits. Do not overwrite unrelated user changes.
- Each implementation task follows red-green-refactor: add the named failing assertion, run it and observe `SMOKE FAIL:`, make the smallest production move, rerun the focused suite, and commit only a passing task.

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `renderer/features/shell/conversation-find.ts` | Conversation-find state, toolbar, highlighting, focus, navigation, and keyboard policy. |
| `renderer/features/shell/navigation.ts` | View/menu/sidebar presentation, busy state, prompt sizing, warnings, and ordered feature mount/render coordination. |
| `renderer/features/shell/shutdown.ts` | Shutdown phase metadata, elapsed time, timer lifecycle, and overlay rendering. |
| `renderer/features/shell/events.ts` | Independently guarded navigation/find, quick-view, and global listener groups. |
| `renderer/features/shell/index.ts` | Private Shell sub-factory composition and exact public 15-member facade. |
| `renderer/app.ts` | Imports, state/service/facade construction, lazy ports, subscriptions, bootstrap refreshes, polling, and terminal catch only. |
| `renderer/shared/format.ts` | Existing formatting helpers plus shared pure `slugifyClient`. |
| `renderer/shared/jobs.ts` | Existing job service plus shared pure `jobTone`. |
| `scripts/smoke-renderer-shell.ts` | Progressive runtime contract for all Shell leaves and the final facade. |
| `scripts/smoke-renderer-architecture.ts` | Exhaustive ownership, export, member, dependency, app-boundary, size, and mutation contracts. |
| `scripts/smoke-renderer-shared.ts` | `slugifyClient` behavior and format export contract. |
| `scripts/smoke-renderer-services.ts` | `jobTone` behavior and jobs export contract. |
| `scripts/smoke-renderer-knowledge.ts` | Retarget shared helper ownership assertions. |
| `scripts/smoke-knowledge-wiki-ui.ts` | Retarget busy/unload source assertions to Shell owners. |
| `scripts/smoke-renderer-bootstrap-resilience.ts` | Assert bootstrap uses the Shell facade while retaining resilience/order. |
| `scripts/smoke-chat-text-attachments.ts` | Retarget the former `renderViews` declaration lookup to Shell `mount`. |
| `scripts/smoke-all.ts` | Register the new Shell runtime smoke in the full suite. |
| `package.json` | Add `smoke:renderer-shell`. |

The five production modules are one cohesive subsystem, so they remain in one plan. Tasks are split at leaf-factory and integration review boundaries; each leaf can pass its runtime contract before `app.ts` consumes it.

---

### Task 1: Move the Two Pure Shared Helpers

**Files:**
- Modify: `renderer/shared/format.ts`
- Modify: `renderer/shared/jobs.ts`
- Modify: `renderer/app.ts:7-18,132-140,256-333,858-874`
- Modify: `scripts/smoke-renderer-shared.ts`
- Modify: `scripts/smoke-renderer-services.ts`
- Modify: `scripts/smoke-renderer-knowledge.ts:382-391`
- Modify: `scripts/smoke-renderer-architecture.ts:88-158,241-259`

**Interfaces:**
- Consumes: Existing `format.ts` CommonJS export object and `createJobService` export.
- Produces: `slugifyClient(text, fallback = 'source'): string` from `renderer/shared/format.ts`; `jobTone(status): 'danger' | 'good' | 'muted' | 'warning'` from `renderer/shared/jobs.ts`.

- [ ] **Step 1: Add failing shared-helper behavior and ownership assertions**

Add exact runtime cases and export expectations:

```ts
assertExactKeys(format, [
  'compactJsonPreview', 'deepClone', 'esc', 'escAttr', 'formatBytesCompact',
  'formatCharsCompact', 'formatNumber', 'formatTime', 'isoToMs',
  'parseDelimitedValues', 'parseStructuredText', 'parseTags', 'safeDateLabel',
  'serializeDelimitedValues', 'slugifyClient'
], 'format module exports changed');
assert(format.slugifyClient('Hello 한국 Wiki') === 'hello-한국-wiki', 'slugifyClient normalization changed');
assert(format.slugifyClient('---', 'source') === 'source', 'slugifyClient fallback changed');

assertExactKeys(jobModule, ['createJobService', 'jobTone'], 'job module exports changed');
assert(jobModule.jobTone('failed') === 'danger', 'failed job tone changed');
assert(jobModule.jobTone('completed') === 'good', 'completed job tone changed');
assert(jobModule.jobTone('canceled') === 'muted', 'canceled job tone changed');
assert(jobModule.jobTone('running') === 'warning', 'active job tone changed');
```

Change `scripts/smoke-renderer-knowledge.ts` to require owners `renderer/shared/format.ts` and `renderer/shared/jobs.ts`. Extend the Phase 2 architecture owner/export arrays with the two names.

- [ ] **Step 2: Run focused tests and verify the new assertions fail**

Run:

```powershell
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
```

Expected: at least the export/owner assertion for each new helper exits nonzero with `SMOKE FAIL:` because both helpers are still owned by `renderer/app.ts`.

- [ ] **Step 3: Move the helpers without changing their algorithms**

Append these exact declarations before each module's `module.exports`, export them, import them in `app.ts`, and remove the two app-owned declarations:

```ts
function slugifyClient(text, fallback = 'source') {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || fallback;
}
```

```ts
function jobTone(status) {
  const value = String(status || 'queued');
  if (value === 'failed') return 'danger';
  if (value === 'completed') return 'good';
  if (value === 'canceled') return 'muted';
  return 'warning';
}
```

Use these import shapes in `app.ts`:

```ts
const {
  esc,
  escAttr,
  deepClone,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact,
  isoToMs,
  safeDateLabel,
  parseStructuredText,
  compactJsonPreview,
  parseTags,
  parseDelimitedValues,
  serializeDelimitedValues,
  slugifyClient
} = require('./shared/format');
const { createJobService, jobTone } = require('./shared/jobs');
```

- [ ] **Step 4: Run the focused tests and diff checks**

Run:

```powershell
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
git diff --check
```

Expected: all four smokes print `{"ok":true}` and `git diff --check` is silent.

- [ ] **Step 5: Commit the shared boundary cleanup**

```powershell
git add -- renderer/app.ts renderer/shared/format.ts renderer/shared/jobs.ts scripts/smoke-renderer-shared.ts scripts/smoke-renderer-services.ts scripts/smoke-renderer-knowledge.ts scripts/smoke-renderer-architecture.ts
git commit -m "refactor(renderer): move shared shell helpers"
```

---

### Task 2: Extract Conversation Find and Establish the Progressive Shell Smoke

**Files:**
- Create: `renderer/features/shell/conversation-find.ts`
- Create: `scripts/smoke-renderer-shell.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `{ state, createConversationFindState, esc, escAttr, formatNumber, focusElementWithoutScroll, afterConversationRender, getMarkdownViewer, revealAgenticFindMatches }`.
- Produces: `createConversationFind(dependencies)` with exactly `conversationFindState`, `conversationFindToolbarHtml`, `syncConversationFindHighlights`, `syncVisibleConversationFindHighlights`, `handleConversationFindKeydown`, `openConversationFind`, `closeConversationFind`, `updateConversationFindQuery`, and `moveConversationFind`.

- [ ] **Step 1: Create the failing progressive Shell contract**

Create `scripts/smoke-renderer-shell.ts` with the same `assert`, `assertExactKeys`, `constructionGuard`, `loadRendererModule`, and terminal `SMOKE FAIL:` pattern as `scripts/smoke-renderer-admin.ts`. Its first contract must be:

```ts
const conversationFindModule = loadRendererModule(
  repoRoot,
  'renderer/features/shell/conversation-find.ts',
  guard.globals
);
assertExactKeys(conversationFindModule, ['createConversationFind'], 'conversation find exports changed');
const conversationFind = conversationFindModule.createConversationFind(dependencies);
guard.assertSilent('conversation find');
assertExactKeys(conversationFind, [
  'closeConversationFind', 'conversationFindState', 'conversationFindToolbarHtml',
  'handleConversationFindKeydown', 'moveConversationFind', 'openConversationFind',
  'syncConversationFindHighlights', 'syncVisibleConversationFindHighlights',
  'updateConversationFindQuery'
], 'conversation find API changed');
```

Add behavior fixtures that assert:

- invalid surfaces return a fresh state without mutating `state.conversationFind`;
- workspace and Agentic surfaces persist separate state;
- the toolbar preserves the exact selectors and disabled/count rules;
- clear occurs before count/control updates when the query is empty or closed;
- Agentic reveal occurs before Markdown `applyFindHighlights`;
- apply results update `matchCount` and `activeIndex` before controls render;
- Ctrl/Cmd+F opens only the visible workspace/Agentic surface;
- composing Enter and key code 229 do not move; Enter, Shift+Enter, and Escape preserve direction and focus restoration.

Register the suite:

```json
"smoke:renderer-shell": "npm run build:node && node build/scripts/smoke-renderer-shell.js"
```

Place `nodeScript('smoke-renderer-shell')` in `scripts/smoke-all.ts` immediately after the four existing feature-facade smokes.

- [ ] **Step 2: Run the new smoke and verify it fails**

Run:

```powershell
npm.cmd run smoke:renderer-shell
```

Expected: nonzero exit because `renderer/features/shell/conversation-find.ts` does not exist.

- [ ] **Step 3: Move the conversation-find implementation into its factory**

Move the current `renderer/app.ts:417-626` function bodies verbatim into the new module, replacing only ambient references with the exact dependency names. Keep helpers private and return only this object:

```ts
function createConversationFind({
  state,
  createConversationFindState,
  esc,
  escAttr,
  formatNumber,
  focusElementWithoutScroll,
  afterConversationRender,
  getMarkdownViewer,
  revealAgenticFindMatches
}) {
  return {
    conversationFindState,
    conversationFindToolbarHtml,
    syncConversationFindHighlights,
    syncVisibleConversationFindHighlights,
    handleConversationFindKeydown,
    openConversationFind,
    closeConversationFind,
    updateConversationFindQuery,
    moveConversationFind
  };
}

module.exports = { createConversationFind };
```

The code block fixes the factory signature and returned API. Between the signature and return, place the exact approved declarations `normalizeConversationFindSurface`, `visibleConversationFindSurface`, `conversationFindState`, `conversationFindContainer`, `conversationFindCountLabel`, `conversationFindToolbarHtml`, `renderConversationFindControls`, `syncConversationFindHighlights`, `syncVisibleConversationFindHighlights`, `focusConversationFindInput`, `openConversationFind`, `closeConversationFind`, `updateConversationFindQuery`, `moveConversationFind`, and `handleConversationFindKeydown` in their current order. Apply only two reference substitutions: `window.ChatMarkdownViewer` becomes `getMarkdownViewer()`, and `agenticFeature.revealFindMatches` becomes `revealAgenticFindMatches`. Do not remove the original app implementation yet; this task proves the leaf in isolation.

- [ ] **Step 4: Run the Shell smoke and renderer build**

Run:

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run build:renderer
git diff --check
```

Expected: the progressive Shell smoke prints `{"ok":true}`, the renderer bundle builds, and the diff check is silent.

- [ ] **Step 5: Commit the conversation-find leaf and registered smoke**

```powershell
git add -- renderer/features/shell/conversation-find.ts scripts/smoke-renderer-shell.ts scripts/smoke-all.ts package.json
git commit -m "refactor(renderer): extract conversation find shell"
```

---

### Task 3: Extract Navigation, Busy State, Prompt Sizing, and View Coordination

**Files:**
- Create: `renderer/features/shell/navigation.ts`
- Modify: `scripts/smoke-renderer-shell.ts`

**Interfaces:**
- Consumes: `{ state, esc, formatNumber, afterConversationRender, getKnowledgeStatCount, activeJobCount, confirmKnowledgeNavigation, showAdminNotice, showChatNotice, mountChat, mountAgentic, mountKnowledge, mountAdmin, renderChatSidebar, renderChatWorkspaceMode, renderAgentic, renderKnowledge, renderAdmin, renderChatConversation, syncVisibleConversationFindHighlights }`.
- Produces: `createShellNavigation(dependencies)` with exactly `mount`, `render`, `setView`, `setPrimaryNavigationOpen`, `renderSidebarSummary`, `showBootstrapWarning`, `withUiBusy`, `nextPaintFrame`, and `resizePromptElement`.

- [ ] **Step 1: Add failing navigation contracts to the Shell smoke**

Add exact module/API assertions:

```ts
assertExactKeys(navigationModule, ['createShellNavigation'], 'navigation exports changed');
assertExactKeys(navigation, [
  'mount', 'nextPaintFrame', 'render', 'renderSidebarSummary',
  'resizePromptElement', 'setPrimaryNavigationOpen', 'setView',
  'showBootstrapWarning', 'withUiBusy'
], 'navigation API changed');
```

Add fixtures that verify:

- construction silence;
- `withUiBusy` increments before `nextPaintFrame`, releases in `finally`, and toggles root/body/Knowledge inert state;
- `nextPaintFrame` resolves once when animation frame wins and once when only the 50 ms fallback fires;
- prompt sizing uses 42% viewport clamped to 180–400 px, minimum 88 px, and the exact 32 KiB fast path;
- Knowledge navigation rejection does not mutate `state.view`; `operations` maps to `admin`; invalid views map to `workspace`;
- warning call order is `console.warn`, Admin notice, Chat notice;
- mount order is `Chat, Agentic, Knowledge, Admin`;
- render order is visibility, menu, Chat sidebar, Chat workspace mode, Agentic, Knowledge, Admin, Chat conversation, scheduled find highlights;
- sidebar metrics preserve Upstream, Wiki, and Jobs order and tones.

- [ ] **Step 2: Run the Shell smoke and verify the navigation contract fails**

```powershell
npm.cmd run smoke:renderer-shell
```

Expected: nonzero exit because `renderer/features/shell/navigation.ts` does not exist.

- [ ] **Step 3: Move the navigation implementation into one silent factory**

Move `VIEW_META`, `MENU`, `compactMetricHtml`, `showRendererBootstrapWarning`, `syncUiBusyState`, `beginUiBusy`, `withUiBusy`, `PROMPT_AUTOSIZE_CHAR_LIMIT`, `resizePromptElement`, `nextPaintFrame`, `setPrimaryNavigationOpen`, `setView`, `renderSidebarSummary`, `navIconHtml`, `renderMenu`, `renderViews`, and `updateView` from the approved app baseline. Rename only the facade-facing coordination functions:

```ts
function createShellNavigation(dependencies) {
  const {
    state, esc, formatNumber, afterConversationRender,
    getKnowledgeStatCount, activeJobCount, confirmKnowledgeNavigation,
    showAdminNotice, showChatNotice,
    mountChat, mountAgentic, mountKnowledge, mountAdmin,
    renderChatSidebar, renderChatWorkspaceMode, renderAgentic,
    renderKnowledge, renderAdmin, renderChatConversation,
    syncVisibleConversationFindHighlights
  } = dependencies;

  return {
    mount,
    render,
    setView,
    setPrimaryNavigationOpen,
    renderSidebarSummary,
    showBootstrapWarning,
    withUiBusy,
    nextPaintFrame,
    resizePromptElement
  };
}

module.exports = { createShellNavigation };
```

The code block fixes the dependency and return contracts. Between destructuring and return, place `VIEW_META`, `MENU`, `compactMetricHtml`, `showBootstrapWarning`, `syncUiBusyState`, `beginUiBusy`, `withUiBusy`, `PROMPT_AUTOSIZE_CHAR_LIMIT`, `resizePromptElement`, `nextPaintFrame`, `setPrimaryNavigationOpen`, `setView`, `renderSidebarSummary`, `navIconHtml`, `renderMenu`, `mount`, and `render` in that order. `mount` uses the exact old `renderViews` body; `render` uses the exact old `updateView` body. Replace direct feature references with the exact ports above and keep every statement order unchanged. Do not remove app-owned copies yet.

- [ ] **Step 4: Run focused runtime and build verification**

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run build:renderer
git diff --check
```

Expected: all commands succeed.

- [ ] **Step 5: Commit the navigation leaf**

```powershell
git add -- renderer/features/shell/navigation.ts scripts/smoke-renderer-shell.ts
git commit -m "refactor(renderer): extract shell navigation"
```

---

### Task 4: Extract Shutdown Progress Rendering

**Files:**
- Create: `renderer/features/shell/shutdown.ts`
- Modify: `scripts/smoke-renderer-shell.ts`

**Interfaces:**
- Consumes: browser DOM, `Date.now`, `setInterval`, and `clearInterval` only when `renderShutdownProgress` executes.
- Produces: `createShutdownView(dependencies = {})` with exactly `renderShutdownProgress`.

- [ ] **Step 1: Add failing shutdown contracts**

Add:

```ts
assertExactKeys(shutdownModule, ['createShutdownView'], 'shutdown exports changed');
const shutdown = shutdownModule.createShutdownView();
guard.assertSilent('shutdown');
assertExactKeys(shutdown, ['renderShutdownProgress'], 'shutdown API changed');
```

The fixture must assert all nine phase keys and exact progress percentages (`5, 18, 32, 44, 58, 72, 86, 94, 100`), DOM lookup/write order, `aria-valuenow`, elapsed formatting below/above 60 seconds, one timer creation for non-complete phases, no duplicate interval, and cleanup/nulling on `complete`.

- [ ] **Step 2: Run the Shell smoke and verify failure**

```powershell
npm.cmd run smoke:renderer-shell
```

Expected: nonzero exit because `renderer/features/shell/shutdown.ts` does not exist.

- [ ] **Step 3: Move shutdown state and bodies verbatim**

Move `SHUTDOWN_PHASES`, `shutdownStartedAt`, `shutdownElapsedTimer`, `formatShutdownElapsed`, and `renderShutdownProgress` from `renderer/app.ts:1002-1069` into this shape:

```ts
const SHUTDOWN_PHASES = {
  starting: { progress: 5, status: '종료 준비 중', detail: '종료 요청을 확인하고 새 작업 접수를 중지합니다.' },
  canceling_jobs: { progress: 18, status: '대기 작업 취소 중', detail: '추가 큐 작업과 진행 중인 네트워크 요청을 정리합니다.' },
  stopping_provider: { progress: 32, status: '서비스 정리 중', detail: '새 요청을 차단하고 로컬 서비스를 안전하게 닫습니다.' },
  canceling_queue: { progress: 44, status: 'GPU 대기열 취소 중', detail: '아직 시작하지 않은 GPU 작업을 취소합니다.' },
  waiting_for_gpu: { progress: 58, status: '현재 GPU 작업 완료 대기 중', detail: '현재 실행 중인 GPU 작업 한 건이 끝나면 바로 종료합니다.' },
  stopping_gpu: { progress: 72, status: 'GPU 프로세스 정리 중', detail: '완료된 GPU 작업의 런타임과 프로세스를 분리 종료합니다.' },
  closing_storage: { progress: 86, status: '벡터 저장소 정리 중', detail: '검색 인덱스와 저장소 연결을 안전하게 닫습니다.' },
  closing_database: { progress: 94, status: '데이터베이스 정리 중', detail: '남은 데이터베이스 연결을 마무리합니다.' },
  complete: { progress: 100, status: '종료 준비 완료', detail: '정리가 완료되었습니다. 앱을 종료합니다.' }
};

function createShutdownView(_dependencies: any = {}) {
  let shutdownStartedAt = 0;
  let shutdownElapsedTimer: any = null;

  return { renderShutdownProgress };
}

module.exports = { createShutdownView };
```

Place the unchanged `formatShutdownElapsed` and `renderShutdownProgress` declarations between the timer state and return. Keep `SHUTDOWN_PHASES` module-private and construction free of clock/timer/DOM reads. Do not remove the app copy yet.

- [ ] **Step 4: Run focused verification**

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run build:renderer
git diff --check
```

Expected: all commands succeed.

- [ ] **Step 5: Commit the shutdown leaf**

```powershell
git add -- renderer/features/shell/shutdown.ts scripts/smoke-renderer-shell.ts
git commit -m "refactor(renderer): extract shutdown shell"
```

---

### Task 5: Split and Extract Shell Event Registration

**Files:**
- Create: `renderer/features/shell/events.ts`
- Modify: `scripts/smoke-renderer-shell.ts`

**Interfaces:**
- Consumes: `{ setPrimaryNavigationOpen, focusElementWithoutScroll, handleConversationFindKeydown, openConversationFind, moveConversationFind, closeConversationFind, updateConversationFindQuery, setView, renderChatWorkspaceMode, resizeChatPrompt, resizeAgenticPrompt, confirmKnowledgeNavigation, handleChatCitationClick }`.
- Produces: `createShellEvents(dependencies)` with exactly `bindNavigationEvents`, `bindQuickViewEvents`, and `bindGlobalEvents`.

- [ ] **Step 1: Add failing event-factory and listener-order contracts**

Add exact assertions:

```ts
assertExactKeys(eventsModule, ['createShellEvents'], 'events exports changed');
assertExactKeys(events, [
  'bindGlobalEvents', 'bindNavigationEvents', 'bindQuickViewEvents'
], 'events API changed');
```

Use instrumented fake `document` and `window` hosts to assert:

- construction silence;
- each binder has its own `WeakSet` guard and calling one binder does not suppress either other binder;
- a second call to the same binder on the same host registers nothing;
- navigation binder order is open, close, scrim, navigation Escape, conversation-find keydown, delegated click, delegated input;
- scrim keyboard dismissal focuses immediately, while pointer dismissal performs the existing animation-frame hit-test before fallback focus;
- quick-view listeners call `setView(button.dataset.quickView)`;
- global listener order is resize, beforeunload, citation;
- resize calls Chat workspace mode, Chat prompt resize, then Agentic prompt resize;
- beforeunload writes cancellation fields only when Knowledge rejects navigation;
- citation dispatch calls `handleChatCitationClick` with fire-and-forget semantics.

- [ ] **Step 2: Run the Shell smoke and verify failure**

```powershell
npm.cmd run smoke:renderer-shell
```

Expected: nonzero exit because `renderer/features/shell/events.ts` does not exist.

- [ ] **Step 3: Split the current combined binder into three guarded methods**

Move only Shell-owned statements from `renderer/app.ts:911-997`; feature binder invocations stay in `app.ts` for Task 7. Use exactly these module guards and return shape:

```ts
const boundNavigationHosts = new WeakSet();
const boundQuickViewHosts = new WeakSet();
const boundGlobalHosts = new WeakSet();

function createShellEvents(dependencies) {
  function bindNavigationEvents() {
    if (boundNavigationHosts.has(document)) return;
    boundNavigationHosts.add(document);
  }

  function bindQuickViewEvents() {
    if (boundQuickViewHosts.has(document)) return;
    boundQuickViewHosts.add(document);
  }

  function bindGlobalEvents() {
    if (boundGlobalHosts.has(window)) return;
    boundGlobalHosts.add(window);
  }

  return { bindNavigationEvents, bindQuickViewEvents, bindGlobalEvents };
}

module.exports = { createShellEvents };
```

The code block fixes the guards and API; populate `bindNavigationEvents` with app lines 912–971, `bindQuickViewEvents` with lines 974–976, and `bindGlobalEvents` with lines 981–993. Replace the direct references with the dependency names in the interface block without reordering statements. Do not use a generic event map and do not move `agenticFeature.bindToggleEvent`, `agenticFeature.bindEvents`, `chatFeature.bindEvents`, `knowledgeFeature.bindEvents`, or `adminFeature.bindEvents` into this module.

- [ ] **Step 4: Run focused verification**

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run build:renderer
git diff --check
```

Expected: all commands succeed.

- [ ] **Step 5: Commit the event leaf**

```powershell
git add -- renderer/features/shell/events.ts scripts/smoke-renderer-shell.ts
git commit -m "refactor(renderer): extract shell events"
```

---

### Task 6: Compose the Exact 15-Member Shell Facade

**Files:**
- Create: `renderer/features/shell/index.ts`
- Modify: `scripts/smoke-renderer-shell.ts`

**Interfaces:**
- Consumes: The four leaf factories from Tasks 2–5 and the flat named dependency object documented in their interface blocks.
- Produces: `createShellFeature(dependencies)` with exactly `mount`, `render`, `setView`, `renderSidebarSummary`, `showBootstrapWarning`, `withUiBusy`, `nextPaintFrame`, `resizePromptElement`, `conversationFindState`, `conversationFindToolbarHtml`, `syncConversationFindHighlights`, `bindNavigationEvents`, `bindQuickViewEvents`, `bindGlobalEvents`, and `renderShutdownProgress` in that insertion order.

- [ ] **Step 1: Add the failing facade contract**

Extend `scripts/smoke-renderer-shell.ts`:

```ts
assertExactKeys(shellModule, ['createShellFeature'], 'Shell index exports changed');
const shell = shellModule.createShellFeature(dependencies);
guard.assertSilent('Shell facade');
assert(
  JSON.stringify(Object.keys(shell)) === JSON.stringify([
    'mount', 'render', 'setView', 'renderSidebarSummary',
    'showBootstrapWarning', 'withUiBusy', 'nextPaintFrame',
    'resizePromptElement', 'conversationFindState',
    'conversationFindToolbarHtml', 'syncConversationFindHighlights',
    'bindNavigationEvents', 'bindQuickViewEvents', 'bindGlobalEvents',
    'renderShutdownProgress'
  ]),
  `Shell facade member order changed:${JSON.stringify(Object.keys(shell))}`
);
```

Invoke one representative method from each leaf and assert it reaches the same tested behavior without exposing `setPrimaryNavigationOpen`, `syncVisibleConversationFindHighlights`, conversation-find event actions, or sub-factory objects.

- [ ] **Step 2: Run the Shell smoke and verify failure**

```powershell
npm.cmd run smoke:renderer-shell
```

Expected: nonzero exit because `renderer/features/shell/index.ts` does not exist.

- [ ] **Step 3: Compose private APIs in the approved deterministic order**

Implement exact literal requires and factory order:

```ts
const { createConversationFind } = require('./conversation-find');
const { createShellNavigation } = require('./navigation');
const { createShutdownView } = require('./shutdown');
const { createShellEvents } = require('./events');

function createShellFeature(dependencies: any = {}) {
  const conversationFind = createConversationFind({
    state: dependencies.state,
    createConversationFindState: dependencies.createConversationFindState,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    focusElementWithoutScroll: dependencies.focusElementWithoutScroll,
    afterConversationRender: dependencies.afterConversationRender,
    getMarkdownViewer: dependencies.getMarkdownViewer,
    revealAgenticFindMatches: dependencies.revealAgenticFindMatches
  });
  const navigation = createShellNavigation({
    state: dependencies.state,
    esc: dependencies.esc,
    formatNumber: dependencies.formatNumber,
    afterConversationRender: dependencies.afterConversationRender,
    getKnowledgeStatCount: dependencies.getKnowledgeStatCount,
    activeJobCount: dependencies.activeJobCount,
    confirmKnowledgeNavigation: dependencies.confirmKnowledgeNavigation,
    showAdminNotice: dependencies.showAdminNotice,
    showChatNotice: dependencies.showChatNotice,
    mountChat: dependencies.mountChat,
    mountAgentic: dependencies.mountAgentic,
    mountKnowledge: dependencies.mountKnowledge,
    mountAdmin: dependencies.mountAdmin,
    renderChatSidebar: dependencies.renderChatSidebar,
    renderChatWorkspaceMode: dependencies.renderChatWorkspaceMode,
    renderAgentic: dependencies.renderAgentic,
    renderKnowledge: dependencies.renderKnowledge,
    renderAdmin: dependencies.renderAdmin,
    renderChatConversation: dependencies.renderChatConversation,
    syncVisibleConversationFindHighlights: conversationFind.syncVisibleConversationFindHighlights
  });
  const shutdown = createShutdownView();
  const events = createShellEvents({
    setPrimaryNavigationOpen: navigation.setPrimaryNavigationOpen,
    focusElementWithoutScroll: dependencies.focusElementWithoutScroll,
    handleConversationFindKeydown: conversationFind.handleConversationFindKeydown,
    openConversationFind: conversationFind.openConversationFind,
    moveConversationFind: conversationFind.moveConversationFind,
    closeConversationFind: conversationFind.closeConversationFind,
    updateConversationFindQuery: conversationFind.updateConversationFindQuery,
    setView: navigation.setView,
    renderChatWorkspaceMode: dependencies.renderChatWorkspaceMode,
    resizeChatPrompt: dependencies.resizeChatPrompt,
    resizeAgenticPrompt: dependencies.resizeAgenticPrompt,
    confirmKnowledgeNavigation: dependencies.confirmKnowledgeNavigation,
    handleChatCitationClick: dependencies.handleChatCitationClick
  });

  return {
    mount: navigation.mount,
    render: navigation.render,
    setView: navigation.setView,
    renderSidebarSummary: navigation.renderSidebarSummary,
    showBootstrapWarning: navigation.showBootstrapWarning,
    withUiBusy: navigation.withUiBusy,
    nextPaintFrame: navigation.nextPaintFrame,
    resizePromptElement: navigation.resizePromptElement,
    conversationFindState: conversationFind.conversationFindState,
    conversationFindToolbarHtml: conversationFind.conversationFindToolbarHtml,
    syncConversationFindHighlights: conversationFind.syncConversationFindHighlights,
    bindNavigationEvents: events.bindNavigationEvents,
    bindQuickViewEvents: events.bindQuickViewEvents,
    bindGlobalEvents: events.bindGlobalEvents,
    renderShutdownProgress: shutdown.renderShutdownProgress
  };
}

module.exports = { createShellFeature };
```

Every sub-factory receives an explicit literal object; do not replace these objects or the public return with spreads, generic maps, or dynamic dispatch.

- [ ] **Step 4: Run focused facade verification**

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run build:renderer
git diff --check
```

Expected: all commands succeed.

- [ ] **Step 5: Commit the Shell facade**

```powershell
git add -- renderer/features/shell/index.ts scripts/smoke-renderer-shell.ts
git commit -m "refactor(renderer): compose shell facade"
```

---

### Task 7: Rewire `app.ts` and Enforce the Final Architecture

**Files:**
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `scripts/smoke-renderer-bootstrap-resilience.ts`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `scripts/smoke-chat-text-attachments.ts`
- Test: `scripts/smoke-renderer-shell.ts`

**Interfaces:**
- Consumes: `createShellFeature` and all existing Admin, Chat, Knowledge, Agentic, model, and job facade methods.
- Produces: a sole renderer composition root with only `getAppApi`, `currentConfig`, and `bootstrap` as app-owned executable declarations; exact event/bootstrap ordering; no Shell implementation; at most 500 lines.

- [ ] **Step 1: Add failing Phase 7 architecture and retargeted source contracts**

Add the following exact contracts to `scripts/smoke-renderer-architecture.ts`:

```ts
const phase7ExportContracts = [
  ['renderer/features/shell/conversation-find.ts', ['createConversationFind']],
  ['renderer/features/shell/navigation.ts', ['createShellNavigation']],
  ['renderer/features/shell/shutdown.ts', ['createShutdownView']],
  ['renderer/features/shell/events.ts', ['createShellEvents']],
  ['renderer/features/shell/index.ts', ['createShellFeature']]
];

const phase7DependencyContracts = [
  ['renderer/features/shell/conversation-find.ts', []],
  ['renderer/features/shell/navigation.ts', []],
  ['renderer/features/shell/shutdown.ts', []],
  ['renderer/features/shell/events.ts', []],
  ['renderer/features/shell/index.ts', [
    './conversation-find', './events', './navigation', './shutdown'
  ]]
];

const shellFacadeMembers = [
  'mount', 'render', 'setView', 'renderSidebarSummary',
  'showBootstrapWarning', 'withUiBusy', 'nextPaintFrame',
  'resizePromptElement', 'conversationFindState',
  'conversationFindToolbarHtml', 'syncConversationFindHighlights',
  'bindNavigationEvents', 'bindQuickViewEvents', 'bindGlobalEvents',
  'renderShutdownProgress'
];
```

Add exact factory-member contracts matching Tasks 2–6 and exact executable-owner contracts for every moved declaration. Add `assertShellAppBoundary(appSource)` that verifies:

- `app.ts` requires `./features/shell` exactly once and never a Shell leaf;
- Shell leaves require neither app/state nor another feature;
- the app has no Shell constants, selectors, action literals, event/timer implementation, direct DOM listener registration, internal Shell member calls, or implementations named in Tasks 2–5;
- top-level executable declarations are exactly `getAppApi`, `currentConfig`, and `bootstrap`;
- `app.ts` has no more than 500 lines;
- facade construction order remains state → model → Agentic → jobs → Knowledge → Chat → Admin → Shell;
- the event call sequence exactly matches the block below;
- `app.ts` is still the sole renderer entry.

Add mutations that each fail with a targeted boundary message: double-quoted/alternate-path feature import, aliased Shell leaf import, bracket-member access, selector call, delegated `document` listener, direct `window` listener, `setInterval` outside bootstrap, Shell action literal, direct state navigation/find/shutdown member access, internal facade member call, extra facade key, extra executable binding, and an app fixture of 501 lines.

Retarget other smokes:

```ts
// smoke-renderer-bootstrap-resilience.ts
const renderIndex = bootstrap.indexOf('shellFeature.mount();');

// smoke-renderer-knowledge.ts
slugifyDeclaration.relativePath === 'renderer/shared/format.ts';
jobToneDeclaration.relativePath === 'renderer/shared/jobs.ts';

// smoke-knowledge-wiki-ui.ts
const bindGlobalEventsBlock = rendererFunctionSource(rendererSources, 'bindGlobalEvents');

// smoke-chat-text-attachments.ts
// Remove 'renderViews' from attachmentViews; the remaining declarations own every asserted marker.
```

In Wiki UI assertions, require `beginUiBusy` and `syncUiBusyState` from `navigation.ts`, and require unload protection from `bindGlobalEvents`. Do not use concatenated renderer source as a compatibility shortcut.

- [ ] **Step 2: Run the pre-integration contracts and verify they fail for app ownership**

Run:

```powershell
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:chat-attachments
```

Expected: the architecture/bootstrap/source assertions exit nonzero because `app.ts` still owns and invokes the old Shell implementation.

- [ ] **Step 3: Import the Shell facade and replace early cross-feature references with lazy ports**

Declare `let shellFeature = null` before any factory that references it and add only the index import:

```ts
const { createShellFeature } = require('./features/shell');
let shellFeature = null;
```

Use named forwarding closures wherever the Shell is created later:

```ts
withUiBusy: (...args) => shellFeature.withUiBusy(...args),
nextPaintFrame: (...args) => shellFeature.nextPaintFrame(...args),
renderViews: (...args) => shellFeature.mount(...args),
updateView: (...args) => shellFeature.render(...args),
resizePromptElement: (...args) => shellFeature.resizePromptElement(...args),
conversationFindState: (...args) => shellFeature.conversationFindState(...args),
syncConversationFindHighlights: (...args) => shellFeature.syncConversationFindHighlights(...args),
conversationFindToolbarHtml: (...args) => shellFeature.conversationFindToolbarHtml(...args),
setView: (...args) => shellFeature.setView(...args),
renderSidebarSummary: (...args) => shellFeature.renderSidebarSummary(...args)
```

Preserve the existing Agentic smoke ports exactly: `renderViews` forwards to `mount`, and `updateView` forwards to `render`. Factory construction must not invoke any closure while `shellFeature` is null.

- [ ] **Step 4: Construct Shell last with explicit named feature ports**

After `adminFeature = createAdminFeature(...)`, construct:

```ts
shellFeature = createShellFeature({
  state,
  createConversationFindState,
  esc,
  escAttr,
  formatNumber,
  focusElementWithoutScroll,
  afterConversationRender,
  getMarkdownViewer: () => window.ChatMarkdownViewer,
  revealAgenticFindMatches: (...args) => agenticFeature.revealFindMatches(...args),
  getKnowledgeStatCount: (...args) => knowledgeFeature.statCount(...args),
  activeJobCount,
  confirmKnowledgeNavigation: (...args) => knowledgeFeature.confirmNavigation(...args),
  showAdminNotice: (...args) => adminFeature.showNotice(...args),
  showChatNotice: (...args) => chatFeature.showNotice(...args),
  mountChat: (...args) => chatFeature.mount(...args),
  mountAgentic: (...args) => agenticFeature.mount(...args),
  mountKnowledge: (...args) => knowledgeFeature.mount(...args),
  mountAdmin: (...args) => adminFeature.mount(...args),
  renderChatSidebar: (...args) => chatFeature.renderSidebar(...args),
  renderChatWorkspaceMode: (...args) => chatFeature.render(...args),
  renderAgentic: (...args) => agenticFeature.render(...args),
  renderKnowledge: (...args) => knowledgeFeature.render(...args),
  renderAdmin: (...args) => adminFeature.render(...args),
  renderChatConversation: (...args) => chatFeature.renderConversation(...args),
  resizeChatPrompt: (...args) => chatFeature.resizePrompt(...args),
  resizeAgenticPrompt: (...args) => agenticFeature.resizePrompt(...args),
  handleChatCitationClick: (...args) => chatFeature.handleCitationClick(...args)
});
```

Use the exact existing Chat facade mapping shown above: `render` coordinates workspace-mode UI, `resizePrompt` sizes the Chat prompt, and `handleCitationClick` handles citation dispatch. Do not add a Chat implementation import or feature change.

- [ ] **Step 5: Delete app-owned Shell code and preserve explicit event order**

Delete every app-owned declaration moved in Tasks 2–5 plus `VIEW_META`, `MENU`, `PROMPT_AUTOSIZE_CHAR_LIMIT`, `SHUTDOWN_PHASES`, and shutdown state. Keep `getAppApi`, `currentConfig`, `jobsPollTimer`, and `bootstrap`.

Remove the transitional `const { ... } = chatFeature` alias block. Use direct Chat facade members in Admin/Shell composition and bootstrap so declarations such as `mountChatView`, `renderWorkspaceModeUi`, `showChatNotice`, `resizeWorkspacePrompt`, `renderWorkspaceSidebar`, `renderWorkspaceConversation`, `syncChatControls`, `handleChatCitationClick`, `applyInitialChatDefaults`, `refreshHistory`, `handleChatStream`, and `loadPromptResources` do not survive in the composition root.

Replace the old `bindEvents()` call with this exact sequence in `bootstrap`:

```ts
shellFeature.bindNavigationEvents();
agenticFeature.bindToggleEvent();
shellFeature.bindQuickViewEvents();
agenticFeature.bindEvents();
chatFeature.bindEvents();
shellFeature.bindGlobalEvents();
knowledgeFeature.bindEvents();
adminFeature.bindEvents();
```

Start bootstrap with:

```ts
shellFeature.mount();
shellFeature.render();
```

Use `shellFeature.showBootstrapWarning` for both bootstrap warnings and `shellFeature.renderShutdownProgress` for the shutdown subscription. Preserve all remaining bootstrap statements and the 12-entry `Promise.allSettled` list in their current order.

The completed bootstrap must retain this exact call skeleton; keep the current warning strings, error messages, optional checks, and timer callback bodies around these calls:

```ts
async function bootstrap() {
  shellFeature.mount();
  shellFeature.render();
  shellFeature.bindNavigationEvents();
  agenticFeature.bindToggleEvent();
  shellFeature.bindQuickViewEvents();
  agenticFeature.bindEvents();
  chatFeature.bindEvents();
  shellFeature.bindGlobalEvents();
  knowledgeFeature.bindEvents();
  adminFeature.bindEvents();
  agenticFeature.installSmokeHook();
  chatFeature.syncControls();
  adminFeature.syncConfigForm();

  const appApi = getAppApi();
  if (!appApi) {
    shellFeature.showBootstrapWarning(
      'Electron preload bridge is unavailable. 앱을 PersonalArchive.exe로 실행했는지, 또는 보안 프로그램이 preload script를 차단했는지 확인하세요.',
      'danger'
    );
    return;
  }
  if (typeof appApi.onChatStream === 'function') {
    appApi.onChatStream(chatFeature.handleStream);
  }
  if (typeof appApi.onWikiMaterializeStream === 'function') {
    appApi.onWikiMaterializeStream(knowledgeFeature.handleMaterializeStream);
  }
  if (typeof appApi.onShutdownProgress === 'function') {
    appApi.onShutdownProgress(shellFeature.renderShutdownProgress);
  }

  await chatFeature.loadPromptResources();
  try {
    state.configSnapshot = await appApi.getRuntimeConfig();
    chatFeature.applyInitialDefaults(state.configSnapshot.saved || state.configSnapshot.applied);
    chatFeature.syncControls();
    adminFeature.syncConfigForm();
  } catch (err) {
    shellFeature.showBootstrapWarning(`초기 설정을 불러오지 못했습니다: ${err.message}`, 'warning');
  }

  const settled = await Promise.allSettled([
    adminFeature.refreshConfig(),
    adminFeature.refreshStatus(),
    chatFeature.refreshHistory({ forceScrollToBottom: true }),
    knowledgeFeature.refreshStats(),
    refreshJobs(),
    adminFeature.refreshTokenMeta(),
    refreshRuntimeModels(),
    adminFeature.refreshModelCatalog(),
    adminFeature.refreshSkills(),
    adminFeature.refreshAgenticTools(),
    adminFeature.refreshAgenticMcp(),
    agenticFeature.restoreWorkspaceSelection()
  ]);
  const failed = settled
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.status === 'rejected');
  if (failed.length) {
    const first = failed[0].entry as any;
    const message = first.reason?.message || String(first.reason || 'renderer_initialization_failed');
    shellFeature.showBootstrapWarning(`일부 초기 화면 데이터를 불러오지 못했습니다: ${message}`, 'warning');
  }

  if (jobsPollTimer) clearInterval(jobsPollTimer);
  jobsPollTimer = setInterval(() => {
    refreshJobs().catch(() => {});
  }, 2500);
}

bootstrap().catch((err) => {
  adminFeature.showNotice(`초기화 실패: ${err.message}`, 'danger');
  chatFeature.showNotice(`초기화 실패: ${err.message}`, 'danger');
});
```

- [ ] **Step 6: Run the focused integration matrix and fix only ownership/port defects**

Run:

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:conversation-find
npm.cmd run smoke:long-prompt-rendering
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:chat-attachments
git diff --check
```

Expected: every smoke prints `{"ok":true}` (UI scripts may print their normal structured success payload), `renderer/app.ts` is at most 500 lines, and the diff check is silent.

- [ ] **Step 7: Commit the composition-root integration**

```powershell
git add -- renderer/app.ts scripts/smoke-renderer-architecture.ts scripts/smoke-renderer-bootstrap-resilience.ts scripts/smoke-renderer-knowledge.ts scripts/smoke-knowledge-wiki-ui.ts scripts/smoke-chat-text-attachments.ts scripts/smoke-renderer-shell.ts
git commit -m "refactor(renderer): reduce app to shell composition root"
```

---

### Task 8: Run Full Verification and Independent Phase Review

**Files:**
- Review: `docs/superpowers/specs/2026-08-06-renderer-phase-7-shell-design.md`
- Review: `docs/superpowers/plans/2026-08-06-renderer-phase-7-shell.md`
- Review: full Git range `98af43b..HEAD`
- Modify only if a validated finding requires correction: files already allowed by the design scope.

**Interfaces:**
- Consumes: Passing focused suites and the completed Phase 7 Git range.
- Produces: No unresolved Critical or Important design/composition/behavior findings and a passing 127-plus-suite `smoke:all` run including the new Shell suite.

- [ ] **Step 1: Verify repository scope and generated-file hygiene**

Run:

```powershell
git status --short --branch
git diff --stat 98af43b..HEAD
git diff --name-only 98af43b..HEAD
git diff --check 98af43b..HEAD
```

Expected: only the planned renderer, smoke, package, and plan files changed; no generated `build/`, `dist/`, or `output/` file is committed; the range diff check is silent.

- [ ] **Step 2: Run the full registered suite**

```powershell
npm.cmd run smoke:all
```

Expected: exit code 0 and all registered suites pass, including `smoke-renderer-shell`.

- [ ] **Step 3: Request an independent two-part review of the complete range**

Give a fresh reviewer both approved documents and `98af43b..HEAD`. Require two explicit passes:

```text
Pass 1 — spec compliance:
Compare every production and test change with the approved Phase 7 design and plan.
Report only Critical, Important, or Minor findings with file:line evidence.

Pass 2 — code quality and regression risk:
Check construction silence, facade boundaries, callback timing, state/order parity,
event guards, timer cleanup, source-test mutation strength, and accidental scope changes.
Report only actionable findings with file:line evidence.
```

Expected: either `No findings` for each pass or a finite evidence-backed list.

- [ ] **Step 4: Validate and remediate every Critical or Important finding**

For each reported item, reproduce it with the narrowest existing or new Shell smoke assertion before changing production code. Reject findings contradicted by source evidence. Apply only validated fixes, then run:

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-bootstrap-resilience
git diff --check
```

Expected: all commands pass. If remediation changed files, commit them together:

```powershell
git add -- renderer/app.ts renderer/features/shell scripts/smoke-renderer-shell.ts scripts/smoke-renderer-architecture.ts scripts/smoke-renderer-bootstrap-resilience.ts
git commit -m "fix(renderer): preserve shell extraction behavior"
```

If the independent review has no validated findings, do not create an empty commit.

- [ ] **Step 5: Rerun the final full gate after review**

```powershell
npm.cmd run smoke:all
git status --short --branch
git log --oneline --decorate -8
```

Expected: `smoke:all` exits 0, the worktree is clean, and the Phase 7 commits are contiguous above `98af43b`.

Do not merge, push, version, package, release, or delete the execution worktree in this task. Those integration actions require the separate branch-finishing workflow and the user's selected handoff.
