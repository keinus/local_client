# Renderer Phase 6 Agentic Extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move all renderer-side Agentic implementation from `renderer/app.ts` into the exact Phase 6 Agentic feature modules while preserving every observable behavior and leaving Shell extraction for Phase 7.

**Architecture:** Extract Agentic by semantic responsibility in the order transcript, transcript DOM, Git/workspace, view, run controller, then events/smoke hook/facade. Each leaf factory receives explicit dependencies, `renderer/app.ts` imports only the Agentic index, and the final facade exposes exactly 11 named ports plus the one pure pre-state thread-ID export.

**Tech Stack:** Electron, TypeScript, CommonJS renderer modules, esbuild browser IIFE, TypeScript compiler API source contracts, Node/Electron/CDP smoke scripts, PowerShell npm commands.

## Global Constraints

- Preserve all user-visible behavior, UI text, DOM IDs, selectors, generated markup order, CSS hooks, focus behavior, and accessibility attributes.
- Preserve preload API names, payload shapes, call order, optional checks, error propagation, and fire-and-forget behavior.
- Preserve the single mutable state object, state defaults, mutation order, stored preference keys, request IDs, run shapes, event retention, replay rules, segment IDs, and 100-row limits.
- Preserve Markdown unmount -> DOM replacement -> mount order, animation-frame coalescing, partial/full rendering, live patch counters, mutation observation, scroll intent, pinning, and focus restoration.
- Preserve event registration order, capture options, keyboard composition guards, `preventDefault`, `stopPropagation`, and asynchronous call style.
- Feature factories are construction-silent: no DOM, storage, preload, callback, Markdown viewer, listener, observer, timer, microtask, animation-frame, or state side effect during construction.
- Agentic modules may import only their siblings and `renderer/shared/*`; they may not import Chat, Admin, Knowledge, Shell, `renderer/app.ts`, or `renderer/state.ts`.
- The final `renderer/app.ts` may import Agentic only through `./features/agentic`; cross-feature behavior uses named callbacks, never a generic context, event bus, registry, support namespace, or operation dispatcher.
- Keep `renderer/app.ts` as the sole renderer entry, CommonJS modules, two-space indentation, semicolons, and single quotes.
- Do not change CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`, preload, IPC, main-process, provider, prompt, persistence, or backend runtime behavior.
- Do not invoke a real LLM, network provider, or external service; all Phase 6 verification uses source contracts, fake preload/DOM objects, and the existing deterministic UI smokes.
- Do not extract Shell navigation, conversation find, shutdown, global resize, before-unload, quick-view, or final view coordination in Phase 6.
- Do not add a dependency, framework, retry, timeout, generalized error wrapper, version bump, push, package, release, or deployment.
- During Tasks 2-6, `renderer/app.ts` may use only the exact temporary leaf-factory imports and aliases required by that task. Task 7 replaces every temporary Agentic import and alias with the sole `./features/agentic` entry before the final architecture gate.
- The approved design is `docs/superpowers/specs/2026-08-06-renderer-phase-6-agentic-design.md`; the branch starts from design commit `8de3056`.

## Planned File Ownership

| File | Responsibility |
| --- | --- |
| `renderer/features/agentic/transcript.ts` | Command/run/event transformation, transcript segments, replay/error/todo summaries. |
| `renderer/features/agentic/transcript-view.ts` | Transcript DOM, Markdown lifecycle, lazy code, live patching, scroll and render scheduling. |
| `renderer/features/agentic/git.ts` | Agentic Git status/diff/worktree rendering and preload actions. |
| `renderer/features/agentic/workspace.ts` | Thread ID, workspace/thread selection, model lock, run history and restore. |
| `renderer/features/agentic/view.ts` | Agentic host, composer, attachments, panels, model control and view orchestration. |
| `renderer/features/agentic/run-controller.ts` | Attachments, approval, start/cancel, stream ownership and final reconciliation. |
| `renderer/features/agentic/events.ts` | Capture toggle and Agentic click/input/change/keydown/paste listeners. |
| `renderer/features/agentic/smoke-hook.ts` | Existing storage-gated `window.__agenticSmokeRender` contract. |
| `renderer/features/agentic/index.ts` | Construction, lazy cycles, exact two exports and exact 11-member facade. |
| `scripts/smoke-renderer-agentic.ts` | Progressive and final Phase 6 factory/runtime contract. |
| `scripts/smoke-renderer-architecture.ts` | Exhaustive owner/export/dependency/app-boundary contracts. |
| `renderer/app.ts` | Agentic construction/wiring plus Phase 7 Shell behavior only. |

## Approved Design Traceability

| Approved requirement | Owning plan work |
| --- | --- |
| Nine responsibility-specific modules | Tasks 2-7; exhaustive ownership in Task 8 |
| Exact two index exports and 11-member facade | Task 1 contract, Task 7 composition, Task 8 mutation gate |
| Pure pre-state thread-ID initialization | Task 4 behavior test and temporary wiring; Task 7 sole-entry cleanup |
| Transcript merge/segment/event behavior | Task 2 fixtures and focused rendering/history smokes |
| Transcript DOM, Markdown, lazy code, scroll, and counters | Task 3 runtime fixtures and UI smokes |
| Git/workspace/model-lock/restore behavior | Task 4 fake-preload tests and workspace/Git smokes |
| Host/composer/panels/focus/model rendering | Task 5 construction and DOM/UI smokes |
| Attachments/approval/start/cancel/stream behavior | Task 6 fake-preload fixtures and controller smokes |
| Split event binding and Shell listener order | Task 7 exact registration trace and idempotency test |
| Storage-gated smoke-hook parity | Task 7 snapshot/runtime checks |
| Final app boundary and dependency direction | Task 8 AST ownership, import, and mutation contracts |

---

### Task 1: Add the progressive Phase 6 Agentic contract smoke

**Files:**
- Create: `scripts/smoke-renderer-agentic.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `readRendererSources`, exact declaration/factory/export helpers, fake DOM/event targets, and current renderer shared modules.
- Produces: `smoke:renderer-agentic`, progressive stages `transcript`, `transcript-view`, `git-workspace`, `view`, `controller`, and `final`, plus the exact facade constants used through Phase 6.

- [x] **Step 1: Define exact module, index, and facade contracts**

Create these constants verbatim in `scripts/smoke-renderer-agentic.ts`:

```ts
const assert = require('node:assert/strict');

const AGENTIC_MODULE_FACTORIES = Object.freeze({
  transcript: ['renderer/features/agentic/transcript.ts', 'createAgenticTranscript'],
  transcriptView: ['renderer/features/agentic/transcript-view.ts', 'createAgenticTranscriptView'],
  git: ['renderer/features/agentic/git.ts', 'createAgenticGit'],
  workspace: ['renderer/features/agentic/workspace.ts', 'createAgenticWorkspace'],
  view: ['renderer/features/agentic/view.ts', 'createAgenticView'],
  controller: ['renderer/features/agentic/run-controller.ts', 'createAgenticRunController'],
  index: ['renderer/features/agentic/index.ts', 'createAgenticFeature']
});

const AGENTIC_INDEX_EXPORTS = Object.freeze([
  'createAgenticFeature',
  'createAgenticThreadId'
]);

const AGENTIC_FACADE_MEMBERS = Object.freeze([
  'mount', 'render', 'bindToggleEvent', 'bindEvents',
  'resizePrompt', 'revealFindMatches', 'onModelsChanged',
  'eventLabel', 'handleStream', 'restoreWorkspaceSelection',
  'installSmokeHook'
]);

const AGENTIC_AUXILIARY_EXPORTS = Object.freeze({
  events: [
    'renderer/features/agentic/events.ts',
    ['bindAgenticToggleEvent', 'bindAgenticEvents']
  ],
  smokeHook: [
    'renderer/features/agentic/smoke-hook.ts',
    ['createAgenticSmokeHook']
  ]
});
```

Parse `process.argv[2] || 'final'`. Each progressive stage must require every
factory completed up to that stage, and `final` must require all nine modules,
the exact two index exports, and the exact 11 facade members using
`Reflect.ownKeys()` rather than subset checks.

- [x] **Step 2: Add construction-silence and event-target fixtures**

Create spies that throw on `document` lookup/mutation, storage, supplied
callbacks, preload methods, Markdown viewer methods, `addEventListener`,
`MutationObserver`, timers, microtasks, and animation frames during factory
construction. Create a stable fake `#view-agentic` host that records listener
type, capture/options, and registration count for the final event test.

- [x] **Step 3: Register the smoke**

Add:

```json
"smoke:renderer-agentic": "npm run build:node && node build/scripts/smoke-renderer-agentic.js"
```

Insert `nodeScript('smoke-renderer-agentic')` in `scripts/smoke-all.ts`
immediately after `nodeScript('smoke-renderer-knowledge')`, preserving the
renderer feature order.

- [x] **Step 4: Build and prove the final contract is red**

```powershell
npm.cmd run build:node
npm.cmd run smoke:renderer-agentic
```

Expected: build succeeds, then the smoke exits nonzero because
`renderer/features/agentic/transcript.ts` does not exist. The failure message
must name that exact path.

- [x] **Step 5: Commit the red contract**

```powershell
git add -- scripts/smoke-renderer-agentic.ts scripts/smoke-all.ts package.json
git commit -m "test(renderer): define agentic feature contract"
```

### Task 2: Extract Agentic transcript transformation

**Files:**
- Create: `renderer/features/agentic/transcript.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`
- Modify: `scripts/smoke-agentic-rendering.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`

**Interfaces:**
- Consumes: `state`; `esc`, `escAttr`, `formatBytesCompact`, and `formatNumber`; `appendAgenticReasoningChunk` and `clipConversationText`; shared Agentic event helpers; and a lazy named `activeAgenticRun` callback.
- Produces: `createAgenticTranscript(dependencies)` with the exact 51-member internal API below. Only the factory is exported from the module.

The exact internal API is:

```ts
[
  'canonicalAgenticCommandName', 'agenticCommandToken', 'agenticCommandFromPrompt',
  'normalizeAgenticCommandForDisplay', 'agenticCommandFromRun',
  'agenticRunDisplayPrompt', 'renderAgenticCommandBadge',
  'agenticRunTitle', 'agenticRunTimeLabel', 'agenticRunIdValue',
  'agenticRunThreadId', 'agenticRunWorkspaceId', 'agenticRunEventList',
  'mergeAgenticRunPreservingLocal', 'agenticRunTranscriptSegments',
  'agenticLatestReasoningSegment',
  'agenticEventLabel', 'agenticEventSummary', 'agenticEventOutputText',
  'agenticEventRequiresApproval', 'agenticEventNeedsTranscriptRender',
  'agenticEventCanPatchLiveTranscript', 'agenticErrorStatus',
  'agenticStreamErrorEvent', 'agenticErrorGroups',
  'agenticSegmentKind', 'agenticIsStepActivitySegment',
  'agenticErrorGroupKey', 'agenticSegmentTitle', 'agenticSegmentSummary',
  'agenticSegmentDataText',
  'agenticInlineSummary', 'agenticModelStepSummary',
  'agenticStepActivitySummary', 'agenticStepActivityTone',
  'agenticTodosFromOutput', 'agenticTodoEvidenceText',
  'agenticTodoStatusTone', 'agenticTodoStatusLabel',
  'agenticToolInputSummary', 'agenticToolResultSummary',
  'latestAgenticTodoOutput', 'agenticCurrentActivity',
  'agenticRunAnswerText', 'agenticRunThinkingText', 'isAgenticRunLive',
  'agenticInputBlocked', 'shouldRenderAgenticManualMessages',
  'agenticConversationRuns', 'agenticRunMessages',
  'agenticConversationMessages'
]
```

- [x] **Step 1: Make the transcript stage assert the exact API and representative outputs**

In the `transcript` stage, require the module, assert the sole
`createAgenticTranscript` export, assert exact `Reflect.ownKeys()` equality for
the 51 members, and add deterministic checks for:

```ts
assert.deepStrictEqual(agenticCommandFromPrompt('/plan inspect renderer'), {
  command: 'plan',
  label: '플랜',
  token: '/plan',
  prompt: 'inspect renderer'
});
assert.deepStrictEqual(normalizeAgenticCommandForDisplay('구현'), {
  command: 'implement',
  label: '구현',
  token: '/구현'
});
assert.equal(agenticRunIdValue({ run_id: 'run-1' }), 'run-1');
assert.equal(agenticRunThreadId({ thread_id: 'thread-1' }), 'thread-1');
assert.equal(agenticRunWorkspaceId({ workspace_id: 'workspace-1' }), 'workspace-1');
```

Add one replay/final-text fixture, one grouped error fixture, and one todo/tool
summary fixture copied from the existing Agentic rendering smoke. Run the
stage before creating the module.

```powershell
npm.cmd run build:node
node build/scripts/smoke-renderer-agentic.js transcript
```

Expected: FAIL on the missing transcript module.

- [x] **Step 2: Move command, run identity, and event merge declarations**

Move the command constants and functions from `AGENTIC_COMMAND_LABELS` through
`renderAgenticCommandBadge`; run identity/time/text preference helpers; event
list/merge helpers; transcript segment construction/upsert/recovery/error
helpers; and event label/summary/output helpers into the factory. Import shared
helpers rather than copying them. Keep every literal, cap, key, order, and
fallback byte-for-byte.

Use this module shape:

```ts
function createAgenticTranscript(dependencies: any = {}) {
  const { state } = dependencies;
  return {
    canonicalAgenticCommandName,
    agenticCommandToken,
    agenticCommandFromPrompt,
    normalizeAgenticCommandForDisplay,
    agenticCommandFromRun,
    agenticRunDisplayPrompt,
    renderAgenticCommandBadge,
    agenticRunTitle,
    agenticRunTimeLabel,
    agenticRunIdValue,
    agenticRunThreadId,
    agenticRunWorkspaceId,
    agenticRunEventList,
    mergeAgenticRunPreservingLocal,
    agenticRunTranscriptSegments,
    agenticLatestReasoningSegment,
    agenticEventLabel,
    agenticEventSummary,
    agenticEventOutputText,
    agenticEventRequiresApproval,
    agenticEventNeedsTranscriptRender,
    agenticEventCanPatchLiveTranscript,
    agenticErrorStatus,
    agenticStreamErrorEvent,
    agenticErrorGroups,
    agenticSegmentKind,
    agenticIsStepActivitySegment,
    agenticErrorGroupKey,
    agenticSegmentTitle,
    agenticSegmentSummary,
    agenticSegmentDataText,
    agenticInlineSummary,
    agenticModelStepSummary,
    agenticStepActivitySummary,
    agenticStepActivityTone,
    agenticTodosFromOutput,
    agenticTodoEvidenceText,
    agenticTodoStatusTone,
    agenticTodoStatusLabel,
    agenticToolInputSummary,
    agenticToolResultSummary,
    latestAgenticTodoOutput,
    agenticCurrentActivity,
    agenticRunAnswerText,
    agenticRunThinkingText,
    isAgenticRunLive,
    agenticInputBlocked,
    shouldRenderAgenticManualMessages,
    agenticConversationRuns,
    agenticRunMessages,
    agenticConversationMessages
  };
}

module.exports = { createAgenticTranscript };
```

- [x] **Step 3: Move todo, tool, activity, and conversation projections**

Move the non-DOM todo/tool/activity helpers, run answer/thinking helpers,
live/input state predicates, conversation run/message projection, and their
private dependencies into the same factory. Leave HTML-producing todo rows,
transcript HTML, DOM mutation, state mutation, workspace selection, and run
controller actions in `renderer/app.ts`.

- [x] **Step 4: Instantiate once and keep temporary aliases exact**

Create one `agenticTranscript` after shared services and before any consumer.
Destructure the exact 51 methods under their existing declaration names so
unmoved app code calls the same identifiers. Delete the moved bodies and
constants from `app.ts`; do not retain compatibility copies.

- [x] **Step 5: Retarget only the source assertions owned by this task**

In `smoke-agentic-rendering.ts` and `smoke-agentic-workspace-ui.ts`, replace
`renderer/app.ts` assumptions for moved functions with
`rendererDeclarationSources()` or exact `transcript.ts` source. Keep
app-specific wiring assertions against `renderer/app.ts`. Add a mutation that
duplicates `agenticEventLabel` in app and require the source contract to fail.

- [x] **Step 6: Run the transcript gate**

```powershell
npm.cmd run build
node build/scripts/smoke-renderer-agentic.js transcript
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-thinking-history-merge
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-error-surface
npm.cmd run smoke:renderer-architecture
```

Expected: all commands exit zero, and current transcript/event outputs remain
unchanged.

- [x] **Step 7: Commit transcript extraction**

```powershell
git add -- renderer/features/agentic/transcript.ts renderer/app.ts scripts/smoke-renderer-agentic.ts scripts/smoke-agentic-rendering.ts scripts/smoke-agentic-workspace-ui.ts
git commit -m "refactor(renderer): extract agentic transcript"
```

### Task 3: Extract transcript DOM and live rendering

**Files:**
- Create: `renderer/features/agentic/transcript-view.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`
- Modify: `scripts/smoke-agentic-rendering.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-conversation-find.ts`

**Interfaces:**
- Consumes: `state`, the Task 2 transcript API, format/DOM/scroll helpers, an injected `getMarkdownViewer()` accessor, and lazy named view callbacks `renderOutputApprovalPanel`, `renderTodoPanelMount`, and `renderTodoRows`.
- Produces: `createAgenticTranscriptView(dependencies)` with exactly 14 internal methods:

```ts
[
  'scheduleMessagesRender', 'flushMessagesRender',
  'renderRunMessagesFromState', 'renderMessages',
  'unmountMessages', 'detachMessagesForViewRender',
  'appendLiveOutput', 'appendLiveThinking',
  'resetOutputScrollState', 'outputScrollElement',
  'revealFindMatches', 'handleLazyDetailsToggle',
  'bindOutputScroll', 'snapshotRenderCounters'
]
```

- [x] **Step 1: Add a red exact transcript-view contract**

The `transcript-view` stage must first pass the Task 2 transcript checks, then
require `createAgenticTranscriptView`, assert the exact 14 members, and verify
factory construction is silent. Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-renderer-agentic.js transcript-view
```

Expected: FAIL on the missing transcript-view module.

- [x] **Step 2: Move lazy code and transcript HTML**

Move `agenticLazyCodeByKey`, lazy code register/hydrate/clear/find helpers,
step/error/transcript HTML renderers, conversation-run markup, and message node
selection into `createAgenticTranscriptView`. Replace calls to moved
transformation helpers with the injected transcript API. Keep data attributes,
HTML order, escaping, labels, and lazy keys unchanged.

- [x] **Step 3: Move Markdown and message lifecycle**

Move live-thinking Markdown unmount/render/mount, run-message in-place update,
full message render, and manual/live message selection. Enforce this exact
replacement sequence in the progressive smoke:

```text
ChatMarkdownViewer.unmount(oldHost)
  -> replace or rewrite transcript DOM
  -> ChatMarkdownViewer.mount(newHost, existingOptions)
```

The accessor must be called only during render methods, never construction.

- [x] **Step 4: Move scrolling, observers, counters, and live patches**

Move the render frame IDs, render/patch counters, output mutation observer,
scroll intent/pinning/jump helpers, live plain text-node preparation, assistant
and reasoning appenders, scheduled post-mutation work, and output/thinking
patch methods. `snapshotRenderCounters()` returns exactly:

```ts
{
  fullRenderCount,
  partialRenderCount,
  liveOutputAppendCount,
  liveThinkingPatchCount
}
```

Do not schedule an observer, timer, or frame until an explicit render/bind/live
method runs.

Have `flushMessagesRender()` return `true` only when it canceled and flushed a
pending frame, and `false` when no frame existed. Existing callers ignore the
return value; the smoke hook uses it to preserve the current pending-frame
branch without exposing a render-frame variable.

- [x] **Step 5: Instantiate and remove moved app bodies**

Create one transcript-view factory using the Task 2 transcript API. Destructure
temporary aliases under the existing names used by the still-local view,
controller, conversation-find, events, and smoke hook. Delete all moved
implementations and module-level render counters from `app.ts`.

- [x] **Step 6: Retarget DOM/source assertions and run the focused gate**

Retarget only moved declaration assertions to `transcript-view.ts`. Add
mutation-sensitive assertions for Markdown lifecycle order, exactly one output
observer after binding, and no whole-view render per stream delta.

```powershell
npm.cmd run build
node build/scripts/smoke-renderer-agentic.js transcript-view
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-thinking-history-merge
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:conversation-find
npm.cmd run smoke:markdown-security
npm.cmd run smoke:renderer-architecture
```

- [x] **Step 7: Commit transcript DOM extraction**

```powershell
git add -- renderer/features/agentic/transcript-view.ts renderer/app.ts scripts/smoke-renderer-agentic.ts scripts/smoke-agentic-rendering.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-conversation-find.ts
git commit -m "refactor(renderer): extract agentic transcript view"
```

### Task 4: Extract Agentic Git and workspace policy

**Files:**
- Create: `renderer/features/agentic/git.ts`
- Create: `renderer/features/agentic/workspace.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-agentic-entry-contract.ts`

**Interfaces:**
- Consumes: state, transcript identity/merge methods, shared storage/format helpers, model service, `getAppApi`, `withUiBusy`, and lazy named render/approval/Git callbacks.
- Produces: `createAgenticGit(dependencies)` with exactly five methods:

```ts
[
  'renderAgenticGitPanel', 'renderAgenticGitModal',
  'refreshAgenticGit', 'runSelectedAgenticGitAction',
  'initSelectedAgenticGitRepository'
]
```

- Produces: `createAgenticWorkspace(dependencies)` with exactly 15 methods:

```ts
[
  'agenticThreadModel', 'agenticModelLocked',
  'resolveAgenticModelSelection', 'agenticRunMatchesCurrentThread',
  'selectedAgenticRun', 'activeAgenticRun',
  'explicitlySelectedAgenticRun', 'latestCurrentThreadAgenticRun',
  'agenticTodoPanelRun', 'applyAgenticWorkspaceSelection',
  'refreshAgenticRuns', 'startNewAgenticConversation',
  'selectAgenticWorkspace', 'openSelectedAgenticWorkspace',
  'restoreAgenticWorkspaceSelection'
]
```

- Produces: `workspace.ts` exact module exports `createAgenticWorkspace` and `createAgenticThreadId`.

- [x] **Step 1: Add red Git/workspace contracts**

The `git-workspace` stage asserts exact exports, exact five/15 method lists,
construction silence, and:

```ts
assert.equal(createAgenticThreadId(), `agentic-${stubbedNow}`);
```

Stub `Date.now`, assert it is read exactly once per explicit call, and restore
it in `finally`. Run the stage and require failure on the missing Git module.

- [x] **Step 2: Move Git presentation and preload actions**

Move Git status labels/tones/counts, scope/file/worktree markup, panel/modal,
refresh, action, and init functions into `createAgenticGit`. Preserve direct
preload optional checks, payload shapes, confirmation text, busy flags, state
write order, notice rows, and render timing. Supply render as a lazy callback;
do not call it during factory construction.

- [x] **Step 3: Move thread/model/run selection policy**

Move `createNewAgenticThreadId` as the renamed pure
`createAgenticThreadId`; move thread model, lock, selection, current-thread run
matching, selected/active/latest run helpers, and todo-panel run selection into
`createAgenticWorkspace`. Preserve the exact ID format and model fallback
order.

- [x] **Step 4: Move workspace actions, history, and restore**

Move workspace application, run refresh, new conversation, select/open
workspace actions, stored workspace/thread writes, open event rows, and
best-effort restore. Inject lazy `refreshApprovals`, `refreshGit`, and `render`
callbacks while they remain local in app. Keep restore's empty/catch behavior
and call order:

```text
apply selection -> refresh approvals -> refresh runs without render
  -> refresh Git without render -> render view
```

- [x] **Step 5: Preserve pre-state initialization through the pure export**

Temporarily import the initializer from
`./features/agentic/workspace` and replace:

```ts
initialAgenticThreadId: loadStoredAgenticThreadId() || createNewAgenticThreadId()
```

with:

```ts
initialAgenticThreadId: loadStoredAgenticThreadId() || createAgenticThreadId()
```

Require short-circuit behavior so `Date.now()` is not read when a stored ID
exists. Instantiate Git and workspace once, destructure their temporary APIs,
and delete all moved app declarations. Task 7 replaces this temporary leaf
import with the sole `./features/agentic` entry.

- [x] **Step 6: Retarget exact owners and run the focused gate**

```powershell
npm.cmd run build
node build/scripts/smoke-renderer-agentic.js git-workspace
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-workspace-history
npm.cmd run smoke:agentic-git
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-architecture
```

Expected: all commands exit zero with unchanged workspace restore, model lock,
run ordering, and Git behavior.

- [x] **Step 7: Commit Git/workspace extraction**

```powershell
git add -- renderer/features/agentic/git.ts renderer/features/agentic/workspace.ts renderer/app.ts scripts/smoke-renderer-agentic.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-agentic-entry-contract.ts
git commit -m "refactor(renderer): extract agentic workspace and git"
```

### Task 5: Extract the Agentic feature view

**Files:**
- Create: `renderer/features/agentic/view.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-agentic-rendering.ts`
- Modify: `scripts/smoke-agentic-completion-ui.ts`

**Interfaces:**
- Consumes: state, transcript, transcript-view, Git, workspace, model service, shared format/attachment helpers, and Shell ports `resizePromptElement` and `conversationFindToolbarHtml`.
- Produces: `createAgenticView(dependencies)` with exactly seven internal methods:

```ts
[
  'mount', 'render', 'resizePrompt', 'onModelsChanged',
  'renderAttachmentPreview', 'renderOutputApprovalPanel',
  'renderTodoPanelMount'
]
```

- [x] **Step 1: Add a red exact view contract**

The `view` stage must require all earlier stages, assert the sole
`createAgenticView` export and exact seven methods, and instantiate with throwing
DOM/model/Shell callbacks to prove construction silence. Run the stage and
require failure on the missing view module.

- [x] **Step 2: Move attachments, command menu, and summary panels**

Move Agentic attachment preview, status tone, command menu, run list, approval
panels, workspace scope/actions, todo rows/panel, `renderAgenticContextPanel`,
`bindAgenticContextPanels`, answer viewer, and model control into the view
factory. Keep the two context-panel declarations private. Use transcript,
transcript-view, Git, and workspace APIs; do not copy their logic.
Keep run-list, approval-list, workspace summary/actions, todo-row/panel, answer,
model-control, status-tone, and command-menu declarations private as well;
return only the seven methods in the contract above.

- [x] **Step 3: Move host markup and render orchestration**

Move prompt focus capture/restore and the complete `renderAgenticView` body.
Rename the public internal operation to `render` while keeping a temporary
`renderAgenticView` alias in app. Keep preserved-message detach/replace,
attachment preview, prompt resize, message partial/full fallback, context
binding, output scroll binding, and focus restore order exact.

- [x] **Step 4: Move Agentic mounting and model notification**

Implement:

```ts
function mount() {
  const host = document.getElementById('view-agentic');
  if (!host) return;
  host.innerHTML = '';
  render();
}

function onModelsChanged() {
  if (!state.modelOptionsLoading && state.view === 'agentic') render();
}
```

Move only the existing Agentic block from `renderViews()` into `mount` and the
model-service callback condition into `onModelsChanged`. The exact surrounding
Chat -> Agentic -> Knowledge -> Admin mount order remains app-owned.

- [x] **Step 5: Replace app callers with temporary view aliases**

Instantiate one view, destructure the exact seven methods under the old names
needed by local transcript-view/controller/events/hook callers, replace direct model-service render
with `agenticView.onModelsChanged()`, and delete moved view bodies. Keep
`renderViews()` and `updateView()` calling the temporary mount/render aliases
in their current positions.

- [x] **Step 6: Verify markup, focus, scrolling, and completion**

```powershell
npm.cmd run build
node build/scripts/smoke-renderer-agentic.js view
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-thinking-history-merge
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:conversation-find
npm.cmd run smoke:long-prompt-rendering
npm.cmd run smoke:markdown-security
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-architecture
```

- [x] **Step 7: Commit Agentic view extraction**

```powershell
git add -- renderer/features/agentic/view.ts renderer/app.ts scripts/smoke-renderer-agentic.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-agentic-rendering.ts scripts/smoke-agentic-completion-ui.ts
git commit -m "refactor(renderer): extract agentic view"
```

### Task 6: Extract run, approval, cancellation, and stream control

**Files:**
- Create: `renderer/features/agentic/run-controller.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-chat-text-attachments.ts`

**Interfaces:**
- Consumes: state, transcript, transcript-view, workspace, Git, lazy view render methods, model service, shared attachments/events/storage, `getAppApi`, and `withUiBusy`.
- Produces: `createAgenticRunController(dependencies)` with exactly 17 internal methods:

```ts
[
  'hasDuplicateAttachment', 'addAttachmentFiles', 'removeAttachment',
  'applyCommandDraft', 'updateRun', 'appendRunOutput',
  'appendRunThinking', 'appendRunEvent', 'appendFinalReplayChunk',
  'takeFinalReplayText', 'clearFinalReplay', 'refreshApprovals',
  'decideApproval', 'handleApprovalClick', 'startRun', 'cancelRun',
  'handleStream'
]
```

- [x] **Step 1: Add a red controller contract with behavior fixtures**

The `controller` stage asserts the sole factory export, exact 17 members,
construction silence, and representative operations using fake state and
preload:

- attachment duplicate does not append;
- stale stream request ID does not mutate the active run;
- matching text delta appends once and schedules one coalesced render;
- approval refresh preserves the generation/workspace guard;
- cancellation resets `agenticCanceling` on both success and error.

Run the stage and require failure on the missing controller module.

- [x] **Step 2: Move attachments, command draft, and run mutation helpers**

Move duplicate detection, file preparation, remove/preview coordination,
command draft application, run update/output/thinking/event helpers, and final
replay buffer operations. Preserve attachment limits, error event rows,
client IDs, prompt updates, reset timing, and replay cleanup.

- [x] **Step 3: Move approval lifecycle**

Move current approval run selection, refresh generation guards, decision,
continuation model/thread recovery, finalized IDs, busy IDs, and approval click
dispatch. Keep every optional preload check, payload property, event row,
render boundary, and `try/catch/finally` order unchanged.

- [x] **Step 4: Move run start and cancellation**

Move the complete start and cancel functions. Preserve prompt validation,
attachment prompt/user-content construction, stream request ID, optimistic
row shape, model lock selection, returned run normalization, final event merge,
model-mismatch recovery, cleanup in `finally`, cancellation reason, and
cancel-error behavior. Do not split or generalize their error boundaries.

- [x] **Step 5: Move Agentic stream handling**

Move `handleAgenticStream` and its private controller-only dependencies.
Preserve request ownership checks, event merge order, approval refresh timing,
incremental assistant/reasoning patch paths, scheduled render behavior,
terminal flush, and final replay dedupe. Do not replace it with a generic event
dispatcher.

- [x] **Step 6: Instantiate and keep external call sites named**

Create one controller, destructure temporary aliases under the existing app
names, rewire workspace lazy callbacks to controller approval methods, and
delete all moved bodies/state buffers from app. Chat continues using the
temporary `handleAgenticStream` and `agenticEventLabel` callbacks until Task 7.

- [x] **Step 7: Run the controller gate**

```powershell
npm.cmd run build
node build/scripts/smoke-renderer-agentic.js controller
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:agentic-approval-resume
npm.cmd run smoke:agentic-approval-safety
npm.cmd run smoke:agentic-cancel
npm.cmd run smoke:agentic-error-surface
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-architecture
```

- [x] **Step 8: Commit run controller extraction**

```powershell
git add -- renderer/features/agentic/run-controller.ts renderer/app.ts scripts/smoke-renderer-agentic.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-chat-text-attachments.ts
git commit -m "refactor(renderer): extract agentic run controller"
```

### Task 7: Compose Agentic events, smoke hook, and exact facade

**Files:**
- Create: `renderer/features/agentic/events.ts`
- Create: `renderer/features/agentic/smoke-hook.ts`
- Create: `renderer/features/agentic/index.ts`
- Modify: `renderer/app.ts`
- Modify: `renderer/features/chat/index.ts`
- Modify: `scripts/smoke-renderer-agentic.ts`
- Modify: `scripts/smoke-renderer-module-runtime.ts`
- Modify: `scripts/smoke-agentic-entry-contract.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`

**Interfaces:**
- Consumes: all completed Agentic factories, shared helpers, state, model service, `getAppApi`, `withUiBusy`, and named app-owned Shell callbacks that remain for Phase 7.
- Produces: `bindAgenticToggleEvent`, `bindAgenticEvents`, `createAgenticSmokeHook`, `createAgenticFeature`, exact index exports `createAgenticFeature`/`createAgenticThreadId`, and the exact 11-member public facade. The smoke-hook factory returns exactly `agenticSmokeRenderHookEnabled` and `installSmokeHook`.

- [x] **Step 1: Make the final stage red on missing events/index**

The default/final smoke requires:

```ts
assert.deepStrictEqual(
  Reflect.ownKeys(require('../renderer/features/agentic')),
  ['createAgenticFeature', 'createAgenticThreadId']
);

assert.deepStrictEqual(
  Reflect.ownKeys(createAgenticFeature(fakeDependencies)),
  [
    'mount', 'render', 'bindToggleEvent', 'bindEvents',
    'resizePrompt', 'revealFindMatches', 'onModelsChanged',
    'eventLabel', 'handleStream', 'restoreWorkspaceSelection',
    'installSmokeHook'
  ]
);
```

Run `npm.cmd run smoke:renderer-agentic`; expected failure names the missing
events or index module.

- [x] **Step 2: Move Agentic listener blocks verbatim**

Use module-level `WeakSet` guards named `toggleBoundHosts` and
`eventBoundHosts`. `bindAgenticToggleEvent` guards the stable host and copies
the current capture-phase `toggle` registration. `bindAgenticEvents` guards the
same host independently and copies the complete current inline `click`,
`input`, `change`, `keydown`, and `paste` listener bodies in that exact order.
The injected `actions` object has these exact named operations:

```ts
[
  'handleLazyDetailsToggle', 'handleApprovalClick',
  'resetOutputScrollState', 'render', 'openSelectedAgenticWorkspace',
  'refreshAgenticGit', 'initSelectedAgenticGitRepository',
  'runSelectedAgenticGitAction', 'selectAgenticWorkspace',
  'startNewAgenticConversation', 'applyCommandDraft', 'removeAttachment',
  'startRun', 'cancelRun', 'resizePrompt', 'addAttachmentFiles',
  'agenticModelLocked', 'agenticCapableModelRecords'
]
```

Keep direct state writes in the copied event bodies and route only the named
operations above through `actions`. Preserve arguments, capture option, event
order, Hangul literals, optional chaining, and void/non-void call style. Export
only `bindAgenticToggleEvent` and `bindAgenticEvents`. Do not move Shell
conversation-find or quick-view listeners.

- [x] **Step 3: Move the smoke hook without surface drift**

Move `agenticSmokeRenderHookEnabled` and the complete hook installer into
`createAgenticSmokeHook(dependencies)` in `smoke-hook.ts`; export only that
factory and return exactly `agenticSmokeRenderHookEnabled` and
`installSmokeHook`. Inject state, transcript, transcript-view, view,
controller, workspace, Shell `renderViews`/`updateView`, and scroll helpers.
Preserve exact storage keys, `window.__agenticSmokeRender`, method names,
default IDs, snapshot fields, counter values, scroll snapshot fields, stream
defaults, and method ordering. The installer is a no-op unless the
current/legacy preference resolves to `'1'`.

- [x] **Step 4: Compose factories with lazy named cycles**

Implement `createAgenticFeature(dependencies)` by creating the six factories in
this exact order: `createAgenticTranscript`, `createAgenticWorkspace`,
`createAgenticGit`, `createAgenticTranscriptView`, `createAgenticView`, then
`createAgenticRunController`. Pass each factory only the named dependencies
declared in its task's **Interfaces** section. Where a dependency points to a
factory created later, inject a named forwarding closure for that one method;
prove construction never invokes the closure. After the controller exists,
create the smoke-hook adapter and the two facade event binders. Return an
explicitly spelled 11-member object; do not spread any internal API.

- [x] **Step 5: Replace app aliases with the exact facade**

Create one `agenticFeature` after shared services and before dependent feature
lifecycle calls. Rewire:

- model changes -> `agenticFeature.onModelsChanged()`;
- Chat lazy callbacks -> `handleStream` and `eventLabel`;
- render/mount -> `mount` and `render` in the existing positions;
- conversation find -> `revealFindMatches`;
- resize -> `resizePrompt`;
- event order -> `bindToggleEvent`, Shell quick-view, then `bindEvents`;
- bootstrap -> `installSmokeHook`; and
- bootstrap refresh slot -> `restoreWorkspaceSelection`.

Delete every temporary Agentic factory/API alias from app. Keep only the one
Agentic feature binding and the pure pre-state initializer import.

- [x] **Step 6: Verify event order, one-bind behavior, facade wiring, and hook**

The progressive smoke must assert exact registration order:

```text
toggle(capture=true), click, input, change, keydown, paste
```

Call both bind methods twice and require six total registrations. Confirm no
registration occurs during construction. Use the runtime module smoke to
exercise a fake host and verify Agentic click/keydown paths call named
controller methods once.

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:conversation-find
```

- [x] **Step 7: Commit the Agentic facade**

```powershell
git add -- renderer/features/agentic renderer/features/chat/index.ts renderer/app.ts scripts/smoke-renderer-agentic.ts scripts/smoke-renderer-module-runtime.ts scripts/smoke-agentic-entry-contract.ts scripts/smoke-agentic-workspace-ui.ts
git commit -m "refactor(renderer): compose agentic feature"
```

### Task 8: Lock Phase 6 ownership and run the full gate

**Files:**
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `scripts/smoke-agentic-entry-contract.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-agentic-rendering.ts`
- Modify: `scripts/smoke-chat-text-attachments.ts`
- Modify: `scripts/smoke-conversation-find.ts`
- Modify: `docs/superpowers/plans/2026-08-06-renderer-phase-6-agentic.md`

**Interfaces:**
- Consumes: completed Agentic modules, Phase 1 architecture helpers, and all Phase 6 source/runtime smokes.
- Produces: exhaustive Phase 6 owner/export/factory/dependency/app-boundary contracts, retargeted source assertions, a green targeted matrix, and a green registered full gate.

- [x] **Step 1: Add exhaustive executable-binding ownership**

Create `phase6OwnerContracts`, `phase6ExportContracts`, and
`phase6FactoryContracts`. For every Agentic file, enumerate exact module-scope
and direct factory-scope function declarations, named function expressions,
and named arrow bindings. Exclude nested callbacks and lexical locals. Assert
each executable binding appears in exactly one approved module, every leaf has
its exact export list, `workspace.ts` has exactly two exports, `index.ts` has
exactly two exports, and every factory has its exact internal/public members.

- [x] **Step 2: Enforce Agentic dependency direction and sole entry**

Require literal relative imports to resolve and enforce:

```text
app -> features/agentic/index only
agentic sibling -> agentic sibling or shared only
shared -> no feature
```

Reject imports from Agentic to Chat/Admin/Knowledge/Shell/app/state and reject
app imports of `features/agentic/*` submodules. Test both quote styles and an
elementary alternate relative path mutation.

- [x] **Step 3: Add a structural positive app boundary**

Parse `renderer/app.ts` and allow only:

- `createAgenticThreadId`, `agenticFeature`, and the exact factory/facade calls;
- generic view/menu key `'agentic'` and `state.view` decisions;
- Shell conversation-find/navigation/focus selectors for exact
  `#agenticMessages`, `#agenticTaskPrompt`, and `#view-agentic`; and
- the Shell quick-view ordering point.

Reject structurally:

- `data-agentic-*` literals anywhere in app;
- Agentic host `addEventListener` calls;
- `state.agentic*` property or string-element access;
- direct Agentic preload properties/elements;
- executable bindings whose implementation is Agentic policy even when the
  binding has a generic name; and
- any internal Agentic API call outside the exact facade list.

Add mutation fixtures for every rejection category, including a generic
delegated listener using `closest('[data-agentic-approval]')` and a generic
`getAppApi()?.startAgenticRun({ prompt: 'test' })` call.

- [x] **Step 4: Retarget every moved source assertion to its exact owner**

Search all `scripts/smoke-*.ts` files for Agentic declaration assertions that
still name `renderer/app.ts` or inspect `bindEvents`. Replace each with
`rendererDeclarationSources()`, `rendererFunctionSource()`, or the exact
Agentic module source. Keep only true composition/Shell assertions against app.
Do not concatenate renderer source or keep a dead compatibility declaration.

- [x] **Step 5: Run the complete targeted Phase 6 matrix**

Run these commands sequentially:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-state
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-workspace-history
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-thinking-history-merge
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:agentic-approval-resume
npm.cmd run smoke:agentic-approval-safety
npm.cmd run smoke:agentic-cancel
npm.cmd run smoke:agentic-git
npm.cmd run smoke:agentic-error-surface
npm.cmd run smoke:agentic-ui-encoding
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:conversation-find
npm.cmd run smoke:long-prompt-rendering
npm.cmd run smoke:markdown-security
```

Expected: every command exits zero. UI smokes must report no renderer runtime
errors, unchanged markup/focus/scroll snapshots, and unchanged hook fields.

- [x] **Step 6: Run the registered full gate**

```powershell
npm.cmd run smoke:all
```

Expected: build succeeds and every registered suite, including the new
`smoke:renderer-agentic`, exits zero.

- [x] **Step 7: Audit scope, plan completion, and diff hygiene**

```powershell
git diff --check 8de3056..HEAD
git diff --stat 8de3056..HEAD
git status --short --branch
```

Confirm no CSS, HTML, preload, IPC, main-process, provider, prompt, persistence,
dependency, version, release, or unrelated feature production file changed.
Mark every completed checkbox in this plan only after its command has fresh
green evidence.

- [x] **Step 8: Commit the final Phase 6 gate**

```powershell
git add -- renderer scripts package.json docs/superpowers/plans/2026-08-06-renderer-phase-6-agentic.md
git commit -m "test(renderer): lock agentic feature ownership"
```

- [x] **Step 9: Request independent task and branch review**

For each task, compare its exact commit range with this plan and the approved
design, report Critical/Important/Minor findings, fix valid Critical/Important
findings with a focused re-review, and record fresh tests. After Task 8, request
one broad review of `8de3056..HEAD`. The final reviewer must confirm production
behavior parity, exact two exports, exact 11-member facade, construction
silence, event order, smoke-hook parity, structural app boundary, and no
Agentic implementation remaining in `renderer/app.ts`. After any final review
fix, rerun the affected focused matrix and `npm.cmd run smoke:all` before
integration.
