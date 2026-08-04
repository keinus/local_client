# Renderer Phase 3 Admin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract every Admin-owned renderer responsibility from `renderer/app.ts` behind one explicit, side-effect-free Admin feature facade without changing visible UI, preload contracts, state mutation order, callback order, or event timing.

**Architecture:** `renderer/app.ts` remains the sole renderer entry and composition root. It constructs the shared model/job services, then `createAdminFeature()` with the single renderer state, selected service APIs, and named Chat/Knowledge/Shell callbacks. Six focused files under `renderer/features/admin/` own form, presentation, Admin Agentic management, jobs/vector presentation, controllers, and events; `index.ts` is the only feature export consumed by `app.ts`.

**Tech Stack:** Electron 41, TypeScript 5.9, CommonJS, esbuild browser IIFE, Node.js `vm`, browser DOM/File APIs, repository smoke scripts, PowerShell verification commands.

## Global Constraints

- Preserve all user-visible behavior and UI.
- Preserve DOM IDs, selectors, generated markup order, strings, CSS hooks, focus behavior, accessibility attributes, state defaults, and mutation order.
- Preserve preload API names, payloads, call order, optional API checks, error propagation, and existing `try/catch/finally` boundaries.
- Preserve event registration and handler operation order.
- Preserve bootstrap order, model/job notification order, history refresh ordering, and the 2,500 ms jobs poll interval.
- Keep `renderer/app.ts` as the sole esbuild entry and keep CommonJS browser IIFE output.
- Add no dependency, framework, state library, generic registry, event bus, service locator, or global Context object.
- Do not modify CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`, preload, IPC, provider, or main-process behavior.
- Do not move Chat, Knowledge, Agentic, or Shell implementation except for the minimum composition callbacks required to remove their direct dependency on Admin declarations.
- Preserve UTF-8 Korean source text and the repository's two-space, semicolon, single-quote TypeScript style.
- Do not edit generated `build/`, `dist/`, or `output/` artifacts directly.
- Do not version-bump, release, push, or deploy as part of Phase 3.
- Every production change starts with a failing behavioral or ownership smoke, ends with the targeted build/architecture checks passing, and is committed separately.
- The superseded `docs/superpowers/plans/2026-08-03-renderer-app-leaf-first-refactor.md` must not be executed.

## Locked File Map

| File | Responsibility |
|---|---|
| `renderer/shared/jobs.ts` | Existing job refresh/cancel service plus renderer-wide active/vector job selectors. |
| `renderer/features/admin/config-form.ts` | Config projection, parsing, validation, API paths, range synchronization, model request input, and current profile ID. |
| `renderer/features/admin/agentic-admin.ts` | Skills, skill packs, Agentic Tools/processes, MCP value semantics, markup, and focused rerenders. |
| `renderer/features/admin/jobs-view.ts` | Admin job cards, vector status/progress, job statistics, and operations summary. |
| `renderer/features/admin/view.ts` | Admin host mount, section UI, overview, token/model presentation, history review, and notices. |
| `renderer/features/admin/controller.ts` | Admin preload actions and exact state/callback/render/error sequences. |
| `renderer/features/admin/events.ts` | Admin listener registration and delegated event dispatch. |
| `renderer/features/admin/index.ts` | Internal composition and the only public Admin feature factory. |
| `renderer/app.ts` | Shared service creation, named Admin callback wiring, Admin lifecycle calls, bootstrap, and remaining non-Admin implementation. |
| `scripts/smoke-renderer-admin.ts` | Real-module behavior contracts for Admin subfactories, facade, controllers, DOM, and event binding. |
| `scripts/smoke-renderer-services.ts` | Shared job selector behavior and exact service API. |
| `scripts/smoke-renderer-architecture.ts` | Exact declaration ownership, exports, feature API, dependency direction, unresolved identifiers, and sole entry. |
| `scripts/smoke-admin-diagnostics-ui.ts` | Module-aware Admin source/UI contracts. |
| `scripts/smoke-agentic-workspace-ui.ts` | Module-aware Admin approval-control source contract. |
| `scripts/smoke-knowledge-wiki-ui.ts` | Updated Admin facade/job notification and vector rendering source contracts. |
| `package.json` | `smoke:renderer-admin` command. |
| `scripts/smoke-all.ts` | Include the new Admin behavior suite in the full local gate. |

---

### Task 1: Move cross-feature job selectors into the shared job service

**Files:**
- Modify: `scripts/smoke-renderer-services.ts`
- Modify: `renderer/shared/jobs.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- Consumes: `state.jobs`, `state.wikiVectorDrainJobId`, `state.wikiVectorRebuildJobId`, and the injected `terminalStatuses` set.
- Produces: `isTerminalJobStatus`, `activeJobCount`, `vectorRebuildJobs`, `vectorDrainJobs`, `vectorJobs`, `latestVectorRebuildJob`, `latestVectorDrainJob`, `activeVectorRebuildJob`, `activeVectorDrainJob`, and `currentVectorJob` as `createJobService()` members.

- [ ] **Step 1: Add failing service behavior and API assertions**

Extend `checkJobs()` with literal vector fixtures and exact expected keys:

```ts
state.jobs = [
  { job_id: 'drain-old', kind: 'wiki_vector_drain', status: 'completed' },
  { job_id: 'rebuild-active', kind: 'wiki_vector_rebuild', status: 'running' },
  { job_id: 'drain-active', kind: 'wiki_vector_drain', status: 'queued' },
  { job_id: 'other', kind: 'wiki_import', status: 'failed' }
];
state.wikiVectorDrainJobId = 'drain-active';
state.wikiVectorRebuildJobId = 'rebuild-active';

assertExactKeys(service, [
  'refreshJobs',
  'cancelSelectedJob',
  'isTerminalJobStatus',
  'activeJobCount',
  'vectorRebuildJobs',
  'vectorDrainJobs',
  'vectorJobs',
  'latestVectorRebuildJob',
  'latestVectorDrainJob',
  'activeVectorRebuildJob',
  'activeVectorDrainJob',
  'currentVectorJob'
], 'job service API changed');
assert(service.activeJobCount() === 2, 'active job count changed');
assert(service.vectorJobs().map((job) => job.job_id).join(',') === 'drain-old,rebuild-active,drain-active', 'vector job order changed');
assert(service.activeVectorDrainJob().job_id === 'drain-active', 'preferred active drain changed');
assert(service.activeVectorRebuildJob().job_id === 'rebuild-active', 'preferred active rebuild changed');
assert(service.currentVectorJob().job_id === 'drain-active', 'current vector job priority changed');
assert(service.isTerminalJobStatus('canceled') === true, 'terminal status recognition changed');
```

Run: `npm.cmd run smoke:renderer-services`

Expected: FAIL with `job service API changed` because the selector members do not exist.

- [ ] **Step 2: Implement the selectors inside `createJobService()`**

Move the existing selector bodies from `renderer/app.ts` into the service closure. Add the terminal predicate and return the exact API:

```ts
function isTerminalJobStatus(status) {
  return terminalStatuses.has(String(status || ''));
}

function activeJobCount() {
  return state.jobs.filter((job) => !isTerminalJobStatus(job.status)).length;
}

function vectorRebuildJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : [])
    .filter((job) => String(job.kind || '') === 'wiki_vector_rebuild');
}

function vectorDrainJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : [])
    .filter((job) => String(job.kind || '') === 'wiki_vector_drain');
}

function vectorJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : [])
    .filter((job) => new Set(['wiki_vector_drain', 'wiki_vector_rebuild']).has(String(job.kind || '')));
}
```

Keep the current preferred-ID and fallback bodies for the six latest/active/current selectors. Return all twelve members from the service.

- [ ] **Step 3: Wire the shared selectors into `app.ts` and remove their old bodies**

Destructure the added members from `createJobService()`:

```ts
const {
  refreshJobs,
  cancelSelectedJob,
  isTerminalJobStatus,
  activeJobCount,
  vectorRebuildJobs,
  vectorDrainJobs,
  vectorJobs,
  latestVectorRebuildJob,
  latestVectorDrainJob,
  activeVectorRebuildJob,
  activeVectorDrainJob,
  currentVectorJob
} = jobService;
```

Delete the ten moved selector declarations from `app.ts`. Keep Wiki import/KB selectors and `jobTone()` in `app.ts`; they are still consumed by Knowledge.

- [ ] **Step 4: Lock ownership and verify GREEN**

Update the job service owner/API contracts in `smoke-renderer-architecture.ts`, then run:

```powershell
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:job-manager
npm.cmd run smoke:knowledge-ui
npm.cmd run build
git diff --check
```

Expected: all commands exit zero.

- [ ] **Step 5: Commit the shared selector extraction**

```powershell
git add -- renderer/shared/jobs.ts renderer/app.ts scripts/smoke-renderer-services.ts scripts/smoke-renderer-architecture.ts
git commit -m "refactor(renderer): move shared job selectors"
```

### Task 2: Add the Admin behavior harness and extract the config form

**Files:**
- Create: `scripts/smoke-renderer-admin.ts`
- Create: `renderer/features/admin/config-form.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: `state`, `getCurrentConfig`, selected model service functions, Admin MCP JSON serialization, and named render callbacks.
- Produces module exports `createAdminConfigForm`, `previewMegabytesToBytes`, `previewPositiveInt`, `previewUnitNumber`, and `syncAdminRangePair`.
- Produces factory members `syncConfigForm`, `readConfigForm`, `buildModelCatalogRequestFromForm`, and `currentProfileId`.

- [ ] **Step 1: Register a failing real-module Admin smoke**

Add this package script next to the other renderer smoke commands:

```json
"smoke:renderer-admin": "npm run build:node && node build/scripts/smoke-renderer-admin.js"
```

Add `nodeScript('smoke-renderer-admin')` immediately after `smoke-renderer-services` in `scripts/smoke-all.ts`.

Create `scripts/smoke-renderer-admin.ts` with the existing `loadRendererModule()` helper, `assert()`, `assertExactKeys()`, and a construction guard equivalent to the service smoke. Its first check must load the missing config module:

```ts
function checkConfigFormConstruction() {
  const guard = constructionGuard();
  const configModule = loadRendererModule(
    repoRoot,
    'renderer/features/admin/config-form.ts',
    guard.globals
  );
  assertExactKeys(configModule, [
    'createAdminConfigForm',
    'previewMegabytesToBytes',
    'previewPositiveInt',
    'previewUnitNumber',
    'syncAdminRangePair'
  ], 'Admin config module exports changed');
}
```

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because `renderer/features/admin/config-form.ts` does not exist.

- [ ] **Step 2: Add literal config behavior contracts before moving code**

Use a deterministic element map and verify construction silence, profile/model request input, one invalid boundary, and one complete round trip:

```ts
assert(form.currentProfileId() === 'profile-a', 'Admin profile selection changed');
assert(JSON.stringify(form.buildModelCatalogRequestFromForm({ strict: true })) === JSON.stringify({
  baseUrl: 'http://127.0.0.1:1234',
  token: 'draft-token',
  profileId: 'profile-a',
  apiPaths: {
    providerModelsPath: '/api/provider/models',
    providerChatCompletionsPath: '/api/provider/chat/completions',
    providerWikiDocsPath: '/api/provider/wiki/docs',
    providerWikiQueryPath: '/api/provider/wiki/query',
    upstreamModelCatalogPath: '/v1/models',
    upstreamChatCompletionsPath: '/v1/chat/completions'
  },
  strict: true
}), 'Admin model catalog request changed');

elements.adminDocTopKDefault.value = '0';
assertThrows(
  () => form.readConfigForm(),
  '통합 근거 Top-K 값이 올바르지 않습니다.'
);
```

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because the module still does not exist.

- [ ] **Step 3: Create `config-form.ts` and move the exact declarations**

Move these declarations with their current bodies: `bytesToAdminMegabytes`, `previewMegabytesToBytes`, `ensureMegabytesToBytes`, `ensurePositiveInt`, `ensureUnitNumber`, `previewPositiveInt`, `previewUnitNumber`, `adminApiPathDefaults`, `adminApiPaths`, `readAdminApiPath`, `buildAdminApiPathsFromForm`, `currentProfileId`, `syncAdminRangePair`, `syncConfigForm`, `readConfigForm`, and `buildModelCatalogRequestFromForm`.

Wrap the stateful declarations in:

```ts
function createAdminConfigForm({
  state,
  getCurrentConfig,
  modelService,
  adminAgenticMcpJson,
  renderAdminMcpPanel,
  renderAdminUi,
  renderAdminModelCatalog,
  renderAdminOverview
}) {
  return {
    syncConfigForm,
    readConfigForm,
    buildModelCatalogRequestFromForm,
    currentProfileId
  };
}

module.exports = {
  createAdminConfigForm,
  previewMegabytesToBytes,
  previewPositiveInt,
  previewUnitNumber,
  syncAdminRangePair
};
```

Require `../../shared/attachments`, `../../shared/dom`, and `../../shared/format` for the exact Phase 2 helpers used by the moved bodies. Do not call any supplied callback during factory construction.

- [ ] **Step 4: Compose the config form temporarily in `app.ts`**

Create the factory after the model service and destructure its members under the existing declaration names. Pass the current app-local MCP and render functions as callbacks. Import the four pure helper exports for remaining Admin presentation call sites. Delete the moved bodies from `app.ts`.

- [ ] **Step 5: Verify GREEN and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:reranker-bundled-model
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- package.json scripts/smoke-all.ts scripts/smoke-renderer-admin.ts renderer/features/admin/config-form.ts renderer/app.ts
git commit -m "refactor(renderer): extract admin config form"
```

### Task 3: Extract Skills, Agentic Tools, and MCP presentation

**Files:**
- Create: `renderer/features/admin/agentic-admin.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: `state`, `getCurrentConfig`, shared format/DOM helpers, and a lazy `renderAdminUi` callback.
- Produces `createAgenticAdminView()` with exact Admin Skills/Tools/MCP HTML, value, selection, draft, warning, and focused render members.

- [ ] **Step 1: Add failing value and render contracts**

Add state fixtures for one built-in skill, one user skill, two MCP servers, one process, and a secret-like environment key. Assert the real factory behavior:

```ts
assert(view.filteredAdminSkills().map((skill) => skill.name).join(',') === 'user-skill', 'Admin skill filtering changed');
assert(view.adminSkillKey({ origin: 'user', name: 'user-skill' }) === 'user:user-skill', 'Admin skill key changed');
assert(view.adminAgenticMcpSecretWarning().includes('server-a.API_KEY'), 'Admin MCP secret warning changed');
assert(view.adminMcpInstalledRows().map((row) => row.id).join(',') === 'server-a,server-b', 'Admin MCP row merge order changed');
assert(view.adminAgenticToolsHtml().includes('data-admin-process-kill="proc-a"'), 'Admin process action markup changed');
```

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because `renderer/features/admin/agentic-admin.ts` does not exist.

- [ ] **Step 2: Move the exact Agentic Admin presentation declarations**

Move the complete declaration groups from `adminSkillKey` through `renderAdminSkills`, from `defaultAgenticMcpSettings` through `renderAdminMcpUi`, and `adminAgenticToolsHtml`. Preserve every HTML string and condition.

Return these externally consumed members from the factory:

```ts
return {
  adminSkillKey,
  adminSkillByKey,
  filteredAdminSkills,
  adminSkillsHtml,
  renderAdminSkills,
  defaultSkillTemplate,
  defaultAgenticMcpSettings,
  adminAgenticMcpJson,
  adminAgenticMcpSecretWarning,
  updateAdminMcpSecretWarning,
  adminMcpInstalledRows,
  adminMcpRowById,
  adminMcpManagementHtml,
  renderAdminMcpPanel,
  renderAdminMcpUi,
  adminAgenticToolsHtml
};
```

Export only `createAgenticAdminView` from the CommonJS module.

- [ ] **Step 3: Recompose config and Agentic Admin presentation in `app.ts`**

Instantiate `createAgenticAdminView()` before `createAdminConfigForm()`, pass `adminAgenticMcpJson` and `renderAdminMcpPanel` into the form factory, and destructure the remaining members under their current names. Delete every moved implementation from `app.ts`.

- [ ] **Step 4: Verify GREEN and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:agentic-skills
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/features/admin/agentic-admin.ts renderer/app.ts scripts/smoke-renderer-admin.ts
git commit -m "refactor(renderer): extract agentic admin view"
```

### Task 4: Extract Admin job, vector, and operations presentation

**Files:**
- Create: `renderer/features/admin/jobs-view.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: state, current config, shared job service, retained Knowledge `jobTone`, config preview helper, sidebar summary callback, and a lazy Admin overview callback.
- Produces job/vector/ops rendering plus `adminMiniStatHtml` and `formatCompactJobDuration` for other Admin units.

- [ ] **Step 1: Add failing job/vector DOM contracts**

Test an active drain, a failed generic job, an empty filter result, and a vector support snapshot. Assert literal state and DOM effects:

```ts
jobsView.renderJobs();
assert(elements.jobsList.innerHTML.includes('wiki_vector_drain'), 'Admin job kind rendering changed');
assert(elements.jobsList.innerHTML.includes('data-job-cancel="drain-active"'), 'Admin cancel action changed');

jobsView.renderAdminVectorProgress();
assert(elements.adminVectorProgress.className.includes('warning'), 'Admin vector progress tone changed');
assert(elements.adminVectorProgress.innerHTML.includes('remaining='), 'Admin vector progress detail changed');
assert(elements.adminDrainVectorSyncBtn.disabled === true, 'Admin vector action disablement changed');

jobsView.renderOpsSummary();
assert(calls.join(',') === 'sidebar,overview', 'Admin operations callback order changed');
```

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because `renderer/features/admin/jobs-view.ts` does not exist.

- [ ] **Step 2: Move Admin job and vector declarations**

Move these declarations with their current bodies: `metricCardHtml`, `adminMiniStatHtml`, `formatJobProgress`, `formatCompactJobDuration`, `vectorJobMetric`, `formatVectorJobThroughput`, `summarizeJobStats`, `filteredJobs`, `embeddingProviderLabel`, `vectorReasonLabel`, `vectorReasonRowsHtml`, `renderAdminVectorStatus`, `renderAdminVectorProgress`, `renderOpsSummary`, and `renderJobs`.

Build the factory API:

```ts
return {
  adminMiniStatHtml,
  formatCompactJobDuration,
  renderAdminVectorStatus,
  renderAdminVectorProgress,
  renderOpsSummary,
  renderJobs,
  setJobControls,
  renderRawJobs,
  renderCancelError
};
```

`setJobControls({ activeJob })` performs the current cancel field and job filter assignments. `renderRawJobs()` calls `setInfo('jobsRaw', state.jobs)`. `renderCancelError(err)` preserves the existing raw error text.

- [ ] **Step 3: Compose the jobs view temporarily in `app.ts`**

Pass `jobTone` as a named dependency because Knowledge still owns consumers of that value until Phase 5. Pass `renderSidebarSummary` and a lazy `renderAdminOverview` callback. Destructure existing render names and delete the moved bodies.

- [ ] **Step 4: Verify GREEN and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-services
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:wiki-vector-sync
npm.cmd run smoke:wiki-vector-manual-drain
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/features/admin/jobs-view.ts renderer/app.ts scripts/smoke-renderer-admin.ts
git commit -m "refactor(renderer): extract admin jobs view"
```

### Task 5: Extract the Admin host, overview, models, tokens, and history review

**Files:**
- Create: `renderer/features/admin/view.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: state, current config, model service, config pure helpers, Agentic Admin view, and jobs view.
- Produces Admin mount/render, section selection, overview, model/token display, history selection/display, operations forwarding, vector forwarding, and notice methods.

- [ ] **Step 1: Add failing mount, section, model, and history contracts**

Use exact literal fixtures and assert final DOM behavior rather than source movement:

```ts
adminView.mount();
assert(elements['view-admin'].innerHTML.includes('id="admin-panel-runtime"'), 'Admin runtime host changed');
assert(elements['view-admin'].innerHTML.includes('id="admin-panel-history"'), 'Admin history host changed');

state.adminSection = 'history';
adminView.renderAdminUi();
assert(sectionButtons.history.attributes['aria-selected'] === 'true', 'Admin selected tab ARIA changed');
assert(sectionPanels.runtime.hidden === true && sectionPanels.history.hidden === false, 'Admin section visibility changed');

const selected = adminView.selectHistoryReviewThread({
  groups: [{ threadId: 'a' }, { threadId: 'b' }],
  preferredThreadId: 'b',
  fallbackThreadId: 'a'
});
assert(selected === 'b', 'Admin history thread selection changed');
```

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because `renderer/features/admin/view.ts` does not exist.

- [ ] **Step 2: Move the exact Admin view declarations**

Move `ADMIN_SECTIONS`; `adminOverviewCardHtml`; the section helpers; structured history helpers from `structuredSummary` through `renderAdminHistoryReview`; `showAdminNotice`; `renderAdminUi`; `formatModelMetaValue`; `renderAdminModelCatalog`; `renderTokenMeta`; Admin HTML declarations from `adminCommandBarHtml` through `adminHistoryReviewHtml`; `adminAdvancedSettingsHtml`; and `renderAdminOverview`.

Create `mountAdminView()` from the exact former `admin.innerHTML` template in
`renderViews()`, and define `renderAdminView()` as the ordered
`renderAdminUi()`/`renderAdminOverview()` pair. Keep workspace, Agentic, and
Knowledge mounting in `app.ts`.

Return:

```ts
return {
  mount: mountAdminView,
  render: renderAdminView,
  renderAdminUi,
  renderAdminOverview,
  renderAdminModelCatalog,
  renderTokenMeta,
  selectHistoryReviewThread,
  renderAdminHistoryReview,
  showAdminNotice,
  renderOpsSummary: jobsView.renderOpsSummary,
  renderAdminVectorStatus: jobsView.renderAdminVectorStatus
};
```

`renderAdminView()` calls `renderAdminUi()` and `renderAdminOverview()` in the
current order.

- [ ] **Step 3: Replace direct Admin mount/render/history calls in `app.ts`**

Instantiate the view after Agentic Admin and jobs view creation. Recreate the config form with view methods as its render dependencies. Then:

- replace the Admin `innerHTML` block in `renderViews()` with `adminView.mount()`;
- replace `renderAdminUi(); renderAdminOverview();` in `updateView()` with `adminView.render()`;
- preserve the history review selection mutation by calling `selectHistoryReviewThread()` at the current line;
- call `renderAdminHistoryReview()` at the former render line;
- keep `showAdminNotice` available for bootstrap failure until facade composition.

- [ ] **Step 4: Verify GREEN and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:history
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:conversation-find
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/features/admin/view.ts renderer/app.ts scripts/smoke-renderer-admin.ts
git commit -m "refactor(renderer): extract admin view"
```

### Task 6: Extract Admin controllers behind fake-preload contracts

**Files:**
- Create: `renderer/features/admin/controller.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: state, `getAppApi`, config/view/jobs/Agentic Admin units, model/job services, and individually named Chat/Knowledge/Shell callbacks.
- Produces all Admin refresh, save, token, Skills, Tools/process, MCP, embedding, and vector actions.

- [ ] **Step 1: Add failing controller construction and ordering tests**

Construct against throwing boundaries, assert silence, then enable boundaries and record exact order for config/status/save operations:

```ts
await controller.refreshConfig();
assert(JSON.stringify(calls) === JSON.stringify([
  ['api:getRuntimeConfig'],
  ['chat:apply-defaults'],
  ['chat:sync-controls'],
  ['admin:sync-form'],
  ['knowledge:summary'],
  ['admin:ops'],
  ['admin:raw-config'],
  ['admin:notice'],
  ['admin:overview']
]), `Admin config refresh order changed: ${JSON.stringify(calls)}`);

await controller.refreshStatus();
assert(JSON.stringify(calls) === JSON.stringify([
  ['api:getStatus'],
  ['knowledge:summary'],
  ['workspace:sidebar'],
  ['workspace:conversation'],
  ['admin:ops'],
  ['renderer:status'],
  ['admin:overview'],
  ['admin:vector']
]), `Admin status refresh order changed: ${JSON.stringify(calls)}`);
```

Add payload/error/finally assertions for config save, MCP manual/manifest install, MCP removal cleanup failure, Skill save, prewarm, rebuild, and drain.

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because `renderer/features/admin/controller.ts` does not exist.

- [ ] **Step 2: Move the existing async Admin declarations**

Move these bodies into `createAdminController()`: `refreshAdminSkills`, `installAdminSuperpowersSkillPack`, `refreshAdminAgenticTools`, `refreshAdminAgenticMcp`, `reloadAdminAgenticMcp`, `testAdminAgenticMcpServer`, `installAdminAgenticMcpZip`, `setAdminAgenticMcpEnabled`, `setAdminAgenticMcpServerEnabled`, `removeAdminAgenticMcpServer`, `linesFromTextarea`, `saveManualAdminAgenticMcpServer`, `installAdminAgenticMcpManifest`, `killAdminAgenticProcess`, `openAdminSkill`, `beginNewAdminSkill`, `saveAdminSkillEditor`, `importAdminSkillFolder`, `deleteAdminSkill`, `toggleAdminSkillPinned`, `toggleBuiltinAdminSkill`, `refreshConfig`, `refreshStatus`, `refreshTokenMeta`, `saveAdminConfig`, `prewarmAdminEmbedding`, `rebuildAdminVectorIndex`, and `startAdminVectorDrain`.

Extract the former inline token-save listener body as `saveUpstreamToken()`.

Replace direct `window.appApi` receivers only with `getAppApi()`; keep payloads, optional checks, awaits, catches, notices, and finally blocks unchanged.

- [ ] **Step 3: Return the exact controller API and wire it temporarily**

```ts
return {
  refreshAdminSkills,
  installAdminSuperpowersSkillPack,
  refreshAdminAgenticTools,
  refreshAdminAgenticMcp,
  reloadAdminAgenticMcp,
  testAdminAgenticMcpServer,
  installAdminAgenticMcpZip,
  setAdminAgenticMcpEnabled,
  setAdminAgenticMcpServerEnabled,
  removeAdminAgenticMcpServer,
  saveManualAdminAgenticMcpServer,
  installAdminAgenticMcpManifest,
  killAdminAgenticProcess,
  openAdminSkill,
  beginNewAdminSkill,
  saveAdminSkillEditor,
  importAdminSkillFolder,
  deleteAdminSkill,
  toggleAdminSkillPinned,
  toggleBuiltinAdminSkill,
  refreshConfig,
  refreshStatus,
  refreshTokenMeta,
  saveAdminConfig,
  saveUpstreamToken,
  prewarmAdminEmbedding,
  rebuildAdminVectorIndex,
  startAdminVectorDrain
};
```

Instantiate the controller in `app.ts`, destructure the existing names, and remove every moved body and the inline token save body.

- [ ] **Step 4: Verify GREEN and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:config
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:agentic-skills
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:wiki-vector-manual-drain
npm.cmd run smoke:wiki-vector-rebuild-batch
npm.cmd run smoke:embedding-device-probe
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/features/admin/controller.ts renderer/app.ts scripts/smoke-renderer-admin.ts
git commit -m "refactor(renderer): extract admin controller"
```

### Task 7: Compose the Admin facade and switch cross-feature notifications

**Files:**
- Create: `renderer/features/admin/index.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: five Admin subfactories, a temporary legacy Admin event binder, state,
  shared services, and named app callbacks.
- Produces the single `createAdminFeature()` API consumed by `renderer/app.ts`.

- [ ] **Step 1: Add a failing exact facade and construction-silence contract**

```ts
assertExactKeys(feature, [
  'mount',
  'render',
  'bindEvents',
  'syncConfigForm',
  'refreshConfig',
  'refreshStatus',
  'refreshTokenMeta',
  'refreshModelCatalog',
  'refreshSkills',
  'refreshAgenticTools',
  'refreshAgenticMcp',
  'onModelsChanged',
  'onJobsChanged',
  'onJobCancelError',
  'selectHistoryReviewThread',
  'onHistoryChanged',
  'renderOpsSummary',
  'showNotice',
  'renderVectorStatus'
], 'Admin feature API changed');
guard.assertSilent('Admin feature');
```

Add a job notification assertion proving `setJobControls -> synchronizeKnowledgeJobs -> vector -> jobs -> ops -> raw`.

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because `renderer/features/admin/index.ts` does not exist.

- [ ] **Step 2: Implement `createAdminFeature()` composition**

Construct Agentic Admin and jobs view first with lazy view callbacks, then the
view, config form, and controller. Accept `bindAdminEvents` as a temporary named
dependency from `app.ts`; Task 8 moves that binder into the feature. Map public
names explicitly:

```ts
return {
  mount: adminView.mount,
  render: adminView.render,
  bindEvents: bindAdminEvents,
  syncConfigForm: configForm.syncConfigForm,
  refreshConfig: controller.refreshConfig,
  refreshStatus: controller.refreshStatus,
  refreshTokenMeta: controller.refreshTokenMeta,
  refreshModelCatalog: (options) => modelService.refreshAdminModelCatalog(
    configForm.buildModelCatalogRequestFromForm(options)
  ),
  refreshSkills: controller.refreshAdminSkills,
  refreshAgenticTools: controller.refreshAdminAgenticTools,
  refreshAgenticMcp: controller.refreshAdminAgenticMcp,
  onModelsChanged: adminView.renderAdminModelCatalog,
  onJobsChanged,
  onJobCancelError: jobsView.renderCancelError,
  selectHistoryReviewThread: adminView.selectHistoryReviewThread,
  onHistoryChanged: ({ messages, groups, meta }) =>
    adminView.renderAdminHistoryReview(messages, groups, meta),
  renderOpsSummary: jobsView.renderOpsSummary,
  showNotice: adminView.showAdminNotice,
  renderVectorStatus: jobsView.renderAdminVectorStatus
};
```

Define the notification body explicitly:

```ts
async function onJobsChanged({ activeJob }) {
  jobsView.setJobControls({ activeJob });
  await synchronizeKnowledgeJobs();
  jobsView.renderAdminVectorStatus();
  jobsView.renderJobs();
  jobsView.renderOpsSummary();
  jobsView.renderRawJobs();
}
```

- [ ] **Step 3: Replace direct subunit composition in `app.ts`**

Use a declared facade reference so shared-service callbacks are safe but cannot run during construction:

```ts
let adminFeature = null;

const modelService = createModelService({
  state,
  getAppApi,
  getCurrentConfig: currentConfig,
  onRuntimeModelsChanged() {
    renderModelSelect();
    if (!state.modelOptionsLoading && state.view === 'agentic') renderAgenticView();
  },
  onAdminModelsChanged() {
    adminFeature.onModelsChanged();
  }
});

const jobService = createJobService({
  state,
  getAppApi,
  terminalStatuses: TERMINAL_JOB_STATUSES,
  onJobsChanged({ activeJob }) {
    return adminFeature.onJobsChanged({ activeJob });
  },
  onCancelError(err) {
    adminFeature.onJobCancelError(err);
  }
});
```

Before creating `adminFeature`, wrap the current contiguous Admin listener block
in a temporary `bindLegacyAdminEvents()` function without changing any statement.
Pass it as `bindAdminEvents`, and replace that block's former position inside
the monolithic `bindEvents()` with `adminFeature.bindEvents()`.

Create `adminFeature` after both services. `synchronizeKnowledgeJobs()` must run
the current three async sync methods followed by the two Knowledge status
renders. Destructure only methods still used by non-Admin app code and bootstrap.

- [ ] **Step 4: Switch history, mount, render, bootstrap, and failure notices to the facade**

Preserve `Promise.allSettled` indexes by replacing each Admin expression in place:

```ts
adminFeature.refreshConfig(),
adminFeature.refreshStatus(),
refreshHistory({ forceScrollToBottom: true }),
refreshKbStats(),
jobService.refreshJobs(),
adminFeature.refreshTokenMeta(),
modelService.refreshRuntimeModels(),
adminFeature.refreshModelCatalog(),
adminFeature.refreshSkills(),
adminFeature.refreshAgenticTools(),
adminFeature.refreshAgenticMcp(),
restoreAgenticWorkspaceSelection()
```

At the existing history points, call `selectHistoryReviewThread()` before persistence and `onHistoryChanged()` after Chat/status renders. Use `showNotice()` in the final bootstrap catch.

- [ ] **Step 5: Verify GREEN and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:history
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/features/admin/index.ts renderer/app.ts scripts/smoke-renderer-admin.ts
git commit -m "refactor(renderer): compose admin feature"
```

### Task 8: Move Admin event registration behind the facade

**Files:**
- Create: `renderer/features/admin/events.ts`
- Modify: `renderer/features/admin/index.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: state plus the view, config form, Agentic Admin view, controller, jobs view, and job service APIs.
- Produces `bindAdminEvents()` and one facade `bindEvents()` lifecycle call.

- [ ] **Step 1: Add a failing listener registration-order contract**

Use element stubs that record `addEventListener(type, handler)` and assert the current leading/trailing registration landmarks:

```ts
bindAdminEvents(dependencies);
assert(registrations[0] === 'refreshJobs:click', 'Admin first listener changed');
assert(registrations.includes('view-admin:keydown'), 'Admin keydown delegation missing');
assert(registrations.includes('view-admin:click'), 'Admin click delegation missing');
assert(registrations.includes('view-admin:input'), 'Admin input delegation missing');
assert(registrations.includes('view-admin:change'), 'Admin change delegation missing');
assert(registrations.at(-1) === 'checkUpstreamToken:click', 'Admin final listener changed');
assert(new Set(registrations).size === registrations.length, 'Admin listener registration duplicated');
```

Run: `npm.cmd run smoke:renderer-admin`

Expected: FAIL because `renderer/features/admin/events.ts` does not exist.

- [ ] **Step 2: Move the exact Admin listener block**

Create `bindAdminEvents(dependencies)` and move the body of
`bindLegacyAdminEvents()` from `app.ts`. The body begins with the `refreshJobs`
click listener and ends with the `checkUpstreamToken` click listener. Preserve
every delegated selector, dataset key, branch order, `void` call, optional
element access, and direct render call.

Use this exact module surface:

The function parameters are `state`, `view`, `configForm`,
`agenticAdminView`, `controller`, `jobsView`, and `jobService`. Export no other
symbol:

```ts
module.exports = { bindAdminEvents };
```

- [ ] **Step 3: Bind through the feature at the current lifecycle position**

Import `bindAdminEvents` in `features/admin/index.ts`, construct its dependency
object from the private subunits, remove the temporary `bindAdminEvents` factory
argument, and expose the internal binder as the facade method. Delete
`bindLegacyAdminEvents()` from `app.ts`. The existing monolithic `bindEvents()`
keeps the same one call:

```ts
adminFeature.bindEvents();
```

Do not move Shell, Chat, Knowledge, Agentic, or global listeners in this phase.

- [ ] **Step 4: Verify GREEN and commit**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/features/admin/events.ts renderer/features/admin/index.ts renderer/app.ts scripts/smoke-renderer-admin.ts
git commit -m "refactor(renderer): extract admin events"
```

### Task 9: Lock exact Phase 3 ownership and retarget source contracts

**Files:**
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify only if a current assertion identifies a moved declaration owner: `scripts/smoke-reranker-bundled-model.ts`

**Interfaces:**
- Consumes: Phase 1 declaration lookup, exact exports, factory member lookup, unresolved identifier, dependency direction, and sole-entry checks.
- Produces one exact Phase 3 owner/API graph and module-aware source tests with no concatenated dead-code fallback.

- [ ] **Step 1: Add the complete exact-owner tables and run RED**

Add owner rows for:

```ts
const phase3OwnerContracts = [
  ['renderer/features/admin/config-form.ts', [
    'createAdminConfigForm', 'bytesToAdminMegabytes', 'previewMegabytesToBytes',
    'ensureMegabytesToBytes', 'ensurePositiveInt', 'ensureUnitNumber',
    'previewPositiveInt', 'previewUnitNumber', 'adminApiPathDefaults',
    'adminApiPaths', 'readAdminApiPath', 'buildAdminApiPathsFromForm',
    'currentProfileId', 'syncAdminRangePair', 'syncConfigForm',
    'readConfigForm', 'buildModelCatalogRequestFromForm'
  ]],
  ['renderer/features/admin/agentic-admin.ts', [
    'createAgenticAdminView', 'adminSkillKey', 'adminSkillByKey',
    'filteredAdminSkills', 'adminSkillRowHtml', 'defaultSkillTemplate',
    'adminSkillEditorHtml', 'adminSkillPackSummaryHtml', 'adminSkillsHtml',
    'renderAdminSkills', 'defaultAgenticMcpSettings', 'adminAgenticMcpJson',
    'adminAgenticMcpSecretWarning', 'updateAdminMcpSecretWarning',
    'adminAgenticMcpStatusHtml', 'adminMcpConfig', 'adminMcpServersFromConfig',
    'adminMcpStatusById', 'adminMcpInstalledRows', 'adminMcpStatusLabel',
    'adminMcpMetricLine', 'adminMcpInstalledRowHtml', 'adminMcpManualFormHtml',
    'adminMcpManifestFormHtml', 'adminMcpSelectedRow', 'adminMcpRowById',
    'adminMcpDetailsHtml', 'adminMcpManagementHtml', 'renderAdminMcpPanel',
    'renderAdminMcpUi', 'adminAgenticToolsHtml'
  ]],
  ['renderer/features/admin/jobs-view.ts', [
    'createAdminJobsView', 'metricCardHtml', 'adminMiniStatHtml',
    'formatJobProgress', 'formatCompactJobDuration', 'vectorJobMetric',
    'formatVectorJobThroughput', 'summarizeJobStats', 'filteredJobs',
    'embeddingProviderLabel', 'vectorReasonLabel', 'vectorReasonRowsHtml',
    'renderAdminVectorStatus', 'renderAdminVectorProgress', 'renderOpsSummary',
    'renderJobs', 'setJobControls', 'renderRawJobs', 'renderCancelError'
  ]],
  ['renderer/features/admin/view.ts', [
    'ADMIN_SECTIONS', 'createAdminView', 'adminOverviewCardHtml',
    'adminSectionKeys', 'normalizeAdminSection', 'adminSubnavHtml',
    'structuredSummary', 'structuredScalarHtml', 'structuredValueHtml',
    'historyRoleLabel', 'historyContentText', 'historyContentPreview',
    'historyMessageContentHtml', 'historyMetadataHtml',
    'historyMessageReviewHtml', 'resolveHistoryReviewThreadId',
    'buildHistoryReviewTurns', 'historyTurnMessageHtml',
    'historyTurnReviewHtml', 'renderAdminHistoryReview', 'showAdminNotice',
    'renderAdminUi', 'formatModelMetaValue', 'renderAdminModelCatalog',
    'renderTokenMeta', 'adminCommandBarHtml', 'adminConnectionSettingsHtml',
    'adminEndpointSettingsHtml', 'adminTokenSettingsHtml',
    'adminSettingsFolderChevronHtml', 'adminRagSettingsHtml',
    'adminVectorSettingsHtml', 'adminHistoryReviewHtml',
    'adminAdvancedSettingsHtml', 'renderAdminOverview', 'mountAdminView',
    'renderAdminView', 'selectHistoryReviewThread'
  ]],
  ['renderer/features/admin/controller.ts', [
    'createAdminController', 'refreshAdminSkills',
    'installAdminSuperpowersSkillPack', 'refreshAdminAgenticTools',
    'refreshAdminAgenticMcp', 'reloadAdminAgenticMcp',
    'testAdminAgenticMcpServer', 'installAdminAgenticMcpZip',
    'setAdminAgenticMcpEnabled', 'setAdminAgenticMcpServerEnabled',
    'removeAdminAgenticMcpServer', 'linesFromTextarea',
    'saveManualAdminAgenticMcpServer', 'installAdminAgenticMcpManifest',
    'killAdminAgenticProcess', 'openAdminSkill', 'beginNewAdminSkill',
    'saveAdminSkillEditor', 'importAdminSkillFolder', 'deleteAdminSkill',
    'toggleAdminSkillPinned', 'toggleBuiltinAdminSkill', 'refreshConfig',
    'refreshStatus', 'refreshTokenMeta', 'saveAdminConfig',
    'saveUpstreamToken', 'prewarmAdminEmbedding', 'rebuildAdminVectorIndex',
    'startAdminVectorDrain'
  ]],
  ['renderer/features/admin/events.ts', ['bindAdminEvents']],
  ['renderer/features/admin/index.ts', ['createAdminFeature', 'onJobsChanged']]
];
```

Run: `npm.cmd run smoke:renderer-architecture`

Expected: FAIL on the first wrong or duplicate owner until all transitional aliases are removed.

- [ ] **Step 2: Lock exact CommonJS exports and factory APIs**

Require exact CommonJS exports:

```ts
const phase3ExportContracts = [
  ['renderer/features/admin/config-form.ts', [
    'createAdminConfigForm', 'previewMegabytesToBytes',
    'previewPositiveInt', 'previewUnitNumber', 'syncAdminRangePair'
  ]],
  ['renderer/features/admin/agentic-admin.ts', ['createAgenticAdminView']],
  ['renderer/features/admin/jobs-view.ts', ['createAdminJobsView']],
  ['renderer/features/admin/view.ts', ['createAdminView']],
  ['renderer/features/admin/controller.ts', ['createAdminController']],
  ['renderer/features/admin/events.ts', ['bindAdminEvents']],
  ['renderer/features/admin/index.ts', ['createAdminFeature']]
];
```

Use `assertRendererModuleApi()` for every factory, including the exact facade list from Task 7. Update the Phase 2 `renderer/app.ts` owner row to remove `showAdminNotice` and the job service row to include Task 1 selectors.

- [ ] **Step 3: Retarget module-sensitive static tests**

In `smoke-admin-diagnostics-ui.ts`, read the exact Admin module sources and use `rendererDeclarationSource()` for named declarations. Keep renderer-wide absence assertions through `rendererContains()`/`rendererLacks()` so removed UI cannot hide in another module.

In `smoke-agentic-workspace-ui.ts`, assert `adminAgenticAlwaysAllow` against `renderer/features/admin/agentic-admin.ts` rather than `app.ts`.

In `smoke-knowledge-wiki-ui.ts`, inspect the Admin facade notification and exact `synchronizeKnowledgeJobs` callback ordering instead of requiring direct `renderAdminVectorStatus()` and `renderJobs()` calls inside the old job service callback.

Do not weaken the reranker form mutation assertion; `rendererFunctionSource(rendererSources, 'readConfigForm')` should continue to locate the moved declaration without a change.

- [ ] **Step 4: Run the complete static and targeted Node gate**

```powershell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:reranker-bundled-model
npm.cmd run build
git diff --check
```

Expected: all commands exit zero, unresolved renderer identifier count is zero, dependency violation count is zero, and `renderer/app.ts` remains the sole entry.

- [ ] **Step 5: Commit the Phase 3 ownership gate**

```powershell
git add -- scripts/smoke-renderer-architecture.ts scripts/smoke-admin-diagnostics-ui.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-knowledge-wiki-ui.ts scripts/smoke-reranker-bundled-model.ts
git commit -m "test(renderer): lock admin feature ownership"
```

### Task 10: Run Electron, full-suite, and final repository gates

**Files:**
- No production file expected.
- Modify only a reproduced failing owner or test file after adding a focused assertion that fails for the observed regression.

**Interfaces:**
- Consumes the completed Admin facade and every existing static/runtime integration contract.
- Produces fresh evidence for Admin UI behavior, cross-feature ports, the full local suite, and a clean source-only diff.

- [ ] **Step 1: Run self-launching Admin and cross-feature UI smokes**

```powershell
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:conversation-find
npm.cmd run smoke:agentic-rendering
```

Expected: all commands exit zero. Reproduce any failure alone before changing code.

- [ ] **Step 2: Run external-CDP Admin UI against one isolated app profile**

In PowerShell terminal A:

```powershell
$env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-phase-3-admin-ui'
New-Item -ItemType Directory -Force -Path $env:PORTABLE_EXECUTABLE_DIR | Out-Null
npm.cmd run build
& .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
```

While that process is open, run in terminal B:

```powershell
node build/scripts/smoke-admin-ui.js --port 9222
```

Expected: exit zero. Close Electron normally after the check; do not delete or reuse another development profile.

- [ ] **Step 3: Run the exact targeted phase gate**

```powershell
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:config
npm.cmd run smoke:job-manager
npm.cmd run smoke:history
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:agentic-skills
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:wiki-vector-sync
npm.cmd run smoke:wiki-vector-manual-drain
npm.cmd run smoke:wiki-vector-rebuild-batch
npm.cmd run smoke:embedding-device-probe
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run build
```

Expected: every command exits zero.

- [ ] **Step 4: Run the complete local suite**

Run:

```powershell
npm.cmd run smoke:all
```

Expected: `{"ok":true,"suites":124}`. The existing 123 suites plus `smoke-renderer-admin` account for 124.

- [ ] **Step 5: Audit the final diff and repository state**

```powershell
git diff --check
git status --short
git diff --stat cda53a8...HEAD
git log --oneline cda53a8..HEAD
```

Expected: no tracked `build/`, `dist/`, or `output/` artifacts; no credentials; only the approved Admin modules, shared job change, smoke infrastructure, source-contract updates, design/plan documents, and scoped commits.

## Completion Checklist

- [ ] All seven Admin module files exist and obey the approved dependency direction.
- [ ] Every Admin-owned declaration has one exact owner; no compatibility implementation remains in `app.ts`.
- [ ] `app.ts` contains only Admin construction, named callback wiring, lifecycle calls, and bootstrap refresh calls.
- [ ] Shared job selectors preserve ordering, preferred IDs, terminal checks, and null behavior.
- [ ] Admin factory construction is silent and Admin mount/event binding occur once at current lifecycle positions.
- [ ] Config, status, history, model, job, Skills, MCP, token, embedding, and vector flows preserve mutation/callback/render/error order.
- [ ] No Admin module imports another feature, `app.ts`, `state.ts`, or `src/*`.
- [ ] `renderer/app.ts` remains the sole renderer entry with zero unresolved identifiers and zero dependency violations.
- [ ] Targeted Node/Electron/CDP gates and all 124 local suites pass.
- [ ] `git diff --check` is silent and no generated artifact, credential, version bump, release, push, PR, or deployment is included.
