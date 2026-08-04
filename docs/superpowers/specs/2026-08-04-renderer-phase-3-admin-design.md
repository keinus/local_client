# Renderer Phase 3 Admin Design

## Status

Approved in conversation on 2026-08-04. This is the current-state design for
Phase 3 of `2026-08-03-renderer-app-modularization-master-design.md`. It is
written from the completed Phase 2 code at commit `a5747a3` and supersedes any
Admin task breakdown in the earlier leaf-first documents.

## Objective

Extract all Admin-owned rendering, configuration forms, history review,
provider/model administration, token handling, Skills, Agentic Tools, MCP
management, job/vector presentation, controllers, and event registration from
`renderer/app.ts` without changing observable behavior. Phase 3 ends with one
explicit Admin feature facade and no Admin implementation remaining in
`renderer/app.ts`.

## Current Baseline

At commit `a5747a3`:

- `renderer/app.ts` contains 17,685 source lines, 818,844 bytes, 752 top-level
  function declarations, and 80 top-level async functions;
- Phase 2 has extracted `renderer/state.ts` and the approved modules under
  `renderer/shared/`;
- `createModelService()` exposes the model catalog and refresh operations, and
  invokes an Admin render callback after Admin model state changes;
- `createJobService()` owns refresh and cancellation, but the renderer-wide
  active/vector job selectors still live in `renderer/app.ts`;
- Admin declarations are spread across the top-level presentation helpers,
  `renderViews()`, configuration form functions, async controllers, and the
  final section of the 1,976-line `bindEvents()` function;
- Chat history refresh directly calls `renderAdminHistoryReview()` and uses the
  Admin review selection helper;
- Knowledge job synchronization directly calls Admin vector rendering;
- the clean `smoke:all` list contains 123 suites.

## Fixed Constraints

- Preserve all user-visible behavior and UI.
- Preserve DOM IDs, selectors, generated markup order, strings, CSS hooks,
  focus behavior, accessibility attributes, state defaults, and mutation order.
- Preserve preload API names, payloads, call order, optional API checks, error
  propagation, and existing `try/catch/finally` boundaries.
- Preserve event registration and handler operation order.
- Preserve bootstrap order, model/job notification order, history refresh
  ordering, and the 2,500 ms jobs poll interval.
- Keep `renderer/app.ts` as the sole esbuild entry and keep CommonJS browser IIFE
  output.
- Add no dependency, framework, state library, generic registry, event bus,
  service locator, or global Context object.
- Do not modify CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`,
  preload, IPC, provider, or main-process behavior.
- Do not move Chat, Knowledge, Agentic, or Shell implementation except for the
  minimum composition callbacks required to remove their direct dependency on
  Admin declarations.
- Preserve UTF-8 Korean source text and the repository's two-space, semicolon,
  single-quote TypeScript style.
- Do not edit generated `build/`, `dist/`, or `output/` artifacts directly.
- Do not version-bump, release, push, or deploy as part of Phase 3.

## Dependency Direction

Phase 3 adds one feature boundary while later features remain in the
composition root:

```text
renderer/app.ts -> renderer/features/admin/* -> renderer/shared/*
                -> renderer/state.ts          -> renderer/shared/*
                -> renderer/shared/*
```

No Admin module may import `renderer/app.ts`, `renderer/state.ts`, another
feature, or `src/*`. The facade receives the existing state object, narrow
shared-service interfaces, the preload accessor, and named callbacks. Admin
internal modules may import other Admin modules only in the acyclic direction
established by `features/admin/index.ts`.

Before a declaration moves, every lexical dependency must be classified as one
of:

1. moved to the same Admin module;
2. imported from a Shared or lower-level Admin module;
3. supplied through a named facade dependency;
4. retained by a non-Admin owner and reached through a named callback;
5. a browser or ECMAScript platform global.

An unclassified identifier blocks the move. No compatibility body may remain
in `app.ts` after its implementation has moved.

## Admin Ownership Boundary

Admin owns:

- the Admin host contents and section navigation;
- runtime, connection, endpoint, retrieval, vector, logging, and advanced
  settings presentation;
- configuration form projection, parsing, validation, and model-catalog request
  construction;
- runtime/config/status/token metadata acquisition and presentation;
- Admin model catalog presentation;
- history review transforms, selection, and presentation;
- Skills and skill-pack presentation and actions;
- Agentic Tool diagnostics and process presentation and actions;
- MCP configuration, status, installation, testing, enablement, removal, and
  secret-warning presentation;
- generic Admin job list, vector progress, and Admin operations summary;
- Admin notices and Admin event listeners.

Admin does not own:

- Chat history acquisition, thread selection, Chat rendering, or Chat defaults;
- Knowledge import state synchronization, Wiki refresh, or Knowledge rendering;
- Agentic run/tool execution behavior;
- renderer-wide model or job acquisition;
- navigation, sidebar construction, global status presentation, preload stream
  subscriptions, bootstrap, or the jobs poll timer.

Cross-owner work is invoked through named callbacks. Admin never imports the
eventual Chat, Knowledge, Agentic, or Shell feature modules.

## Target Files and Responsibilities

### `renderer/features/admin/view.ts`

Own the Admin host markup, section normalization and navigation markup, Admin
overview, token/status presentation, history-review value transforms, and
history-review DOM rendering. It creates or updates Admin-owned DOM only.

Expected module API:

```ts
createAdminView({
  state,
  getCurrentConfig,
  jobService,
  agenticAdminView,
  jobsView
})
  -> {
    mount,
    render,
    renderOverview,
    renderTokenMeta,
    renderHistoryReview,
    normalizeSection,
    selectSection,
    showNotice
  }
```

`mount()` writes the exact current contents of `#view-admin`. `render()` retains
the current final calls into vector and Skills presentation through `jobsView`
and `agenticAdminView`. Neither operation binds events, calls preload, starts a
timer, or invokes a cross-feature callback.

### `renderer/features/admin/config-form.ts`

Own configuration value projection between `state.configSnapshot` and the
Admin DOM, API-path defaults, form parsing, numeric validation, megabyte/byte
conversion, current profile selection, and strict/non-strict model catalog
request construction.

Expected module API:

```ts
createAdminConfigForm({
  state,
  getCurrentConfig,
  modelService,
  renderAdminUi,
  renderModelCatalog,
  renderOverview,
  renderMcpPanel
}) -> {
  sync,
  read,
  buildModelCatalogRequest,
  currentProfileId,
  syncRangePair
}
```

The existing validation messages, fallback values, property creation order,
model metadata normalization, and form-to-config mutation order remain exact.

### `renderer/features/admin/agentic-admin.ts`

Own Admin-only Skills, skill-pack, Agentic Tools, process, and MCP value
semantics and presentation. This includes filtering, keys, templates, installed
row construction, selection, JSON projection, manifest/manual forms, status
labels, metrics, detail panels, and secret-warning updates.

Expected module API:

```ts
createAgenticAdminView({ state, getCurrentConfig, showNotice })
  -> {
    skillsHtml,
    toolsHtml,
    mcpHtml,
    renderSkills,
    renderTools,
    renderMcp,
    renderMcpPanel,
    updateMcpSecretWarning,
    beginNewSkill,
    setSkillEditorMode,
    clearSkillEditor,
    selectMcpServer,
    toggleMcpManualForm,
    toggleMcpManifestForm,
    linesFromTextarea
  }
```

Async preload calls do not belong in this module; `controller.ts` invokes them
and then calls these render operations.

### `renderer/features/admin/jobs-view.ts`

Own Admin-only job filtering and job-card presentation, Admin vector status and
progress presentation, job statistics formatting, and the Admin operations
summary. It consumes renderer-wide selectors from the shared job service.

Expected module API:

```ts
createAdminJobsView({
  state,
  getCurrentConfig,
  jobService,
  renderSidebarSummary,
  renderOverview
})
  -> {
    renderJobs,
    renderVectorStatus,
    renderVectorProgress,
    renderOpsSummary,
    setJobControls,
    renderRawJobs,
    renderCancelError
  }
```

Wiki import and KB ZIP job selection/synchronization remain Knowledge behavior
in `app.ts` until Phase 5.

### `renderer/features/admin/controller.ts`

Own all Admin-initiated preload operations and the exact local state/render
sequence around them: config/status/token refresh, config save, model catalog
refresh, Skills/skill packs, Agentic Tools/processes, MCP management, embedding
prewarm, vector rebuild, vector drain, and token save/check.

Expected module API:

```ts
createAdminController({
  state,
  getAppApi,
  configForm,
  adminView,
  agenticAdminView,
  jobsView,
  modelService,
  jobService,
  applyInitialChatDefaults,
  syncChatControls,
  renderKnowledgeSummary,
  renderWorkspaceSidebar,
  renderWorkspaceConversation,
  renderStatusSummary,
  refreshRuntimeModels,
  refreshHistory
}) -> {
  refreshConfig,
  refreshStatus,
  refreshTokenMeta,
  refreshModelCatalog,
  refreshSkills,
  installSuperpowersSkillPack,
  refreshAgenticTools,
  refreshAgenticMcp,
  reloadAgenticMcp,
  testAgenticMcpServer,
  installAgenticMcpZip,
  setAgenticMcpEnabled,
  setAgenticMcpServerEnabled,
  removeAgenticMcpServer,
  saveManualAgenticMcpServer,
  installAgenticMcpManifest,
  killAgenticProcess,
  openSkill,
  saveSkill,
  importSkillFolder,
  deleteSkill,
  toggleSkillPinned,
  toggleBuiltinSkill,
  saveConfig,
  saveUpstreamToken,
  prewarmEmbedding,
  rebuildVectorIndex,
  startVectorDrain
}
```

The named cross-owner callbacks are individual dependencies, not a context
object. They are called only at their current positions in the operation order.

### `renderer/features/admin/events.ts`

Own all listeners whose target and policy are Admin-owned, including the
Admin-root delegated click/input/change/keydown handlers and the existing
direct refresh, config, model, jobs, token, range, and vector listeners.

Expected module API:

```ts
bindAdminEvents({
  state,
  view,
  configForm,
  agenticAdminView,
  controller,
  jobsView,
  jobService
})
```

The binder is called once at the current Admin position in `bindEvents()`.
It preserves listener registration order, delegated action order, async `void`
behavior, optional chaining, and each current render call.

### `renderer/features/admin/index.ts`

Compose the six focused Admin units and export only the feature factory:

```ts
createAdminFeature({
  state,
  getAppApi,
  getCurrentConfig,
  modelService,
  jobService,
  applyInitialChatDefaults,
  syncChatControls,
  renderKnowledgeSummary,
  renderWorkspaceSidebar,
  renderWorkspaceConversation,
  renderStatusSummary,
  renderSidebarSummary,
  refreshRuntimeModels,
  refreshHistory,
  synchronizeKnowledgeJobs
}) -> {
  mount,
  render,
  bindEvents,
  syncConfigForm,
  refreshConfig,
  refreshStatus,
  refreshTokenMeta,
  refreshModelCatalog,
  refreshSkills,
  refreshAgenticTools,
  refreshAgenticMcp,
  onModelsChanged,
  onJobsChanged,
  onJobCancelError,
  selectHistoryReviewThread,
  onHistoryChanged,
  renderOpsSummary,
  showNotice,
  renderVectorStatus
}
```

Construction stores dependencies and creates closures only. It performs no DOM,
preload, callback, timer, storage, or render work.

`index.ts` resolves the two internal render callback cycles without module
cycles. It declares `adminView`, constructs `agenticAdminView` and `jobsView`
with lazy closures that call `adminView.showNotice()` and
`adminView.renderOverview()`, then assigns `adminView` before constructing the
form, controller, events, and facade. Construction-silence tests make it an
error for either lazy closure to run before assignment.

## Shared Job Service Extension

The following existing selectors are used by Admin plus Chat, Shell, or
Knowledge and therefore move from `app.ts` into the state-backed job service:

```ts
isTerminalJobStatus(status)
activeJobCount()
vectorRebuildJobs()
vectorDrainJobs()
vectorJobs()
latestVectorRebuildJob()
latestVectorDrainJob()
activeVectorRebuildJob()
activeVectorDrainJob()
currentVectorJob()
```

`createJobService()` returns these members in addition to `refreshJobs` and
`cancelSelectedJob`. Their bodies preserve array identity, ordering, preferred
job ID behavior, terminal-status checks, and null fallbacks. Admin-only job
filtering and card formatting do not enter Shared.

## Composition in `renderer/app.ts`

The composition root declares the Admin facade before constructing model/job
service callbacks, then assigns it before any callback can execute. The
construction-silence tests make that ordering safe.

Model service notification becomes:

```ts
onAdminModelsChanged() {
  adminFeature.onModelsChanged();
}
```

Job service notification retains its exact interleaving through the facade:

```text
Admin cancel field and filter assignment
-> Knowledge import synchronization
-> Knowledge KB synchronization
-> vector synchronization
-> Knowledge import rendering
-> KB status rendering
-> Admin vector rendering
-> Admin job rendering
-> Admin operations summary
-> Admin raw job output
```

`adminFeature.onJobsChanged()` calls the injected
`synchronizeKnowledgeJobs()` at the boundary between the first Admin control
updates and the later Admin render updates. This preserves order without an
Admin-to-Knowledge import.

`renderViews()` calls `adminFeature.mount()` after Knowledge host construction,
then calls `adminFeature.render()` where the current Admin render calls occur.
The existing `bindEvents()` calls `adminFeature.bindEvents()` at the exact former
Admin listener position. Bootstrap keeps each existing Admin refresh promise at
its current `Promise.allSettled` index.

## Cross-Feature Data Flow

### History

Chat remains responsible for history API acquisition, generation checks, active
thread selection, persistence, and Chat rendering. At the existing review
selection mutation point it calls the named Admin port:

```ts
state.historyReviewThreadId = adminFeature.selectHistoryReviewThread({
  groups,
  preferredThreadId: reviewPreferredThreadId,
  fallbackThreadId: state.threadId
});
```

At the former direct Admin render point it then calls:

```ts
adminFeature.onHistoryChanged({ messages: all, groups, meta });
```

The two calls preserve the current selection mutation and render positions.
Admin refresh and thread-selection events call the injected
`refreshHistory({ preferredHistoryThreadId })` port. Admin imports no Chat
helper.

### Configuration

`refreshConfig()` preserves this order:

```text
getRuntimeConfig -> state.configSnapshot
-> applyInitialChatDefaults
-> syncChatControls
-> Admin form sync
-> Knowledge summary render
-> Admin operations summary
-> raw config output
-> Admin notice
-> Admin overview
```

`saveConfig()` preserves form reading, WebGPU notice timing, save payload,
snapshot/model state mutation, draft clearing, form synchronization, raw output,
probe/restart notice selection, parallel status/token/runtime-model refresh, and
the final Admin model catalog refresh.

### Status

`refreshStatus()` preserves this order:

```text
getStatus -> state.status
-> Knowledge summary
-> Workspace sidebar
-> Workspace conversation
-> Admin operations summary
-> renderer status summary
-> Admin overview
-> Admin vector status
```

### Models and Jobs

Shared services mutate `state` before notifying Admin. Admin factory creation is
silent, so the composition callbacks cannot fire before facade assignment.
Cancellation refreshes jobs only after a successful cancel and reports the same
raw error presentation on failure.

## Error and Timing Preservation

- Function-local error boundaries move with their functions.
- `refreshConfig()`, `refreshStatus()`, and other currently rejecting refresh
  methods remain rejecting so bootstrap `Promise.allSettled` sees the same
  failure.
- Admin actions that currently catch errors continue to catch only the same
  operation range and retain the same notice text and tone.
- `finally` button/progress restoration remains after the same awaited work.
- Optional preload method checks return at the same point and do not acquire a
  new fallback.
- Fire-and-forget calls retain `void` or their existing explicit `.catch()`.
- No common error wrapper, retry loop, debounce, or schedule is introduced.
- Admin mount and render do not alter focus, scroll, or editor draft state beyond
  current behavior.
- The jobs poll timer, preload stream subscriptions, and bootstrap catch remain
  in `app.ts`.

## Migration Order

1. Add a failing real-module Admin behavior smoke and failing static owner/API
   contracts.
2. Extend the shared job service with the approved cross-feature selectors and
   update its behavior/API contracts.
3. Extract configuration form projection, parsing, validation, and model request
   construction.
4. Extract Admin host markup, overview, status/token, and history review.
5. Extract Admin job, vector, and operations presentation.
6. Extract Skills, Agentic Tools, process, and MCP value/presentation code.
7. Extract Admin async controllers with fake-preload behavior and order tests.
8. Compose the Admin facade and switch mount, model, job, history, and bootstrap
   callers.
9. Move Admin event registration at its current position, remove duplicate
   declarations and transitional aliases, and lock exact ownership.
10. Run the targeted Node/Electron gates, the complete local suite, and final
    artifact/status audits.

Every production step begins with a focused failing behavior or ownership
assertion and ends with the relevant build, architecture, behavior, and diff
checks green before its scoped commit.

## Test Design

### Shared Job Service Behavior

Extend `scripts/smoke-renderer-services.ts` to test literal job ordering,
terminal recognition, preferred vector IDs, active/fallback selection, empty
arrays, and construction silence. Assertions use the real service and hand-built
state rather than source text.

### Admin Module Behavior

Add `scripts/smoke-renderer-admin.ts`, using the existing real renderer module
runtime, to verify:

- feature and internal factory construction is silent against hostile preload,
  callback, timer, and DOM boundaries;
- exact host markup landmarks, Admin section selection, hidden state, and
  accessibility attributes;
- configuration projection, form parsing, numeric/unit validation, API-path
  fallback, model metadata, and strict catalog request inputs;
- history selection and review rendering against literal message/group fixtures;
- job filtering, vector progress, cancel state, operations summary, and raw
  output;
- Skills, Tools, process, and MCP filtering, selection, drafts, warnings, and
  presentation;
- each Admin controller's preload payload, state snapshot, callback/render
  ordering, optional API behavior, error boundary, and `finally` restoration;
- one lifecycle mount, one lifecycle bind, and no duplicated listener
  registration.

Each assertion names the production mutation that would make it fail.

### Static Gates

Extend `scripts/smoke-renderer-architecture.ts` to require all seven Admin files,
the exact CommonJS exports, the `createAdminFeature` facade API, exact declaration
ownership, no duplicates, no unresolved identifiers, and allowed dependency
direction. Existing source-contract smokes that assume an Admin declaration is
in `renderer/app.ts` are retargeted to exact declaration lookup; behavioral
assertions are not weakened.

### UI and Integration Gates

Run the existing Admin diagnostics and external-CDP Admin flows. Also run the
config, job, model, history, MCP, Skills, vector, Knowledge, Chat, and Agentic
contracts touched by the explicit ports. The full phase gate includes:

- `npm.cmd run build`;
- `smoke:renderer-module-runtime`, `smoke:renderer-services`, the new
  `smoke:renderer-admin`, `smoke:renderer-source-index`, and
  `smoke:renderer-architecture`;
- `smoke:config`, `smoke:job-manager`, `smoke:history`,
  `smoke:chat-model-sync`, `smoke:agentic-skills`,
  `smoke:agentic-mcp-management`, `smoke:knowledge-ui`,
  `smoke:wiki-vector-sync`, `smoke:wiki-vector-manual-drain`,
  `smoke:wiki-vector-rebuild-batch`, `smoke:embedding-device-probe`, and
  `smoke:admin-diagnostics-ui`;
- the external-CDP `smoke:admin-ui` flow against one isolated Electron profile;
- `npm.cmd run smoke:all`;
- `git diff --check` and a generated-artifact/status audit.

Real-LLM tests are not required for this phase because no Chat, Wiki generation,
or Agentic execution behavior changes; model catalog callback and request
contracts are covered with the real shared service and deterministic preload
fakes.

## Completion Criteria

- All seven Admin module files exist and satisfy the approved dependency
  direction.
- Every Admin-owned declaration has one exact owner under
  `renderer/features/admin/` and no compatibility body remains in `app.ts`.
- `renderer/app.ts` contains only Admin composition, named callback wiring,
  bootstrap refresh calls, and the current non-Admin implementation.
- The shared job service owns the approved cross-feature selectors with their
  current behavior.
- Admin construction is side-effect free; mount and event binding occur once at
  their current lifecycle positions.
- History, model, job, config, and status flows preserve their current mutation,
  callback, render, error, and fallback ordering.
- No Admin module imports another feature, `app.ts`, `state.ts`, or `src/*`.
- `renderer/app.ts` remains the sole renderer entry and no generated artifact is
  committed.
- Targeted static, behavior, Electron/CDP, and full local smoke gates pass.

## Non-Goals

- Extracting Chat, Knowledge, Agentic, or Shell feature modules.
- Redesigning the Admin UI, navigation, configuration schema, state shape, or
  preload contract.
- Changing model discovery, job execution, vector semantics, Skills behavior,
  MCP behavior, history storage, or provider behavior.
- Introducing a generic application context, event bus, store, registry,
  framework, or dependency.
- Performance optimization, new user functionality, version bump, release,
  push, PR, or deployment.
