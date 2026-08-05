# Renderer Phase 5 Knowledge Extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move all Knowledge renderer implementation and events from `renderer/app.ts` into an exact, side-effect-free Knowledge feature facade without changing behavior.

**Architecture:** Build `renderer/features/knowledge/` leaf-first: review, tree, editor, import, view, controller, events, then facade composition. Each factory receives `state`, shared primitives, and explicit named callbacks; `renderer/app.ts` remains the sole cross-feature wiring point. Lazy closures resolve controller/view cycles only when methods are invoked.

**Tech Stack:** Electron renderer, CommonJS TypeScript, browser DOM APIs, existing renderer AST/architecture smoke harness, executable smoke scripts.

## Global Constraints

- Preserve CommonJS, 2-space indentation, semicolons, and single quotes.
- Do not change CSS, `renderer/index.html`, copy, IPC, preload, main-process behavior, Wiki persistence, vector behavior, or request payloads.
- Knowledge may import sibling Knowledge modules, `renderer/shared/*`, and only `../../../src/wikiChangeSetReviewState` outside the renderer tree.
- Knowledge may not import Chat, Admin, Agentic, Shell, `renderer/app.ts`, or `renderer/state.ts`.
- Factories must not touch DOM, timers, animation frames, storage, preload APIs, or supplied callbacks during construction.
- Preserve listener order, capture/passive options, dirty-navigation boundaries, DOM IDs/data attributes, Markdown lifecycle, API payloads, optimistic updates, refresh order, and notice text.
- Do not version-bump, push, package, release, or deploy during Phase 5.
- The superseded `docs/superpowers/plans/2026-08-03-renderer-app-leaf-first-refactor.md` is inventory reference only and must not be executed.

---

### Task 1: Add the Phase 5 Knowledge contract smoke

**Files:**
- Create: `scripts/smoke-renderer-knowledge.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Test: `scripts/smoke-renderer-knowledge.ts`

**Interfaces:**
- Consumes: `readRendererSources`, `rendererDeclaration`, `commonJsExportNames`, and CommonJS loading guards used by existing renderer feature smokes.
- Produces: `npm.cmd run smoke:renderer-knowledge`, initially failing because Knowledge modules do not exist.

- [x] **Step 1: Register the smoke command and full-suite entry**

Add this exact package script beside the other renderer feature smokes:

```json
"smoke:renderer-knowledge": "npm run build:node && node build/scripts/smoke-renderer-knowledge.js"
```

Add `['smoke:renderer-knowledge', []]` immediately after the Chat renderer smoke in `scripts/smoke-all.ts`.

- [x] **Step 2: Write the failing exact module contract**

Create a smoke that initially requires the first exact module and export:

```ts
const moduleContracts = [
  ['renderer/features/knowledge/review.ts', ['createKnowledgeReview']]
];
```

Tasks 3 through 7 append their own modules to this array immediately before
their RED run. Task 7 completes the final array with `tree.ts`, `editor.ts`,
`import.ts`, `view.ts`, `controller.ts`, `events.ts`, and `index.ts` in that
order. This keeps each task red for its own missing production module and green
after that module is implemented.

Define the exact final facade ports:

```ts
const facadeMembers = [
  'mount', 'render', 'bindEvents', 'showNotice', 'confirmNavigation',
  'isStackMode', 'setMobilePane', 'statCount', 'docSourceLinks',
  'typeFromPath', 'getDocument', 'createDocument', 'onDraftSaved',
  'openDocument', 'renderSummary', 'synchronizeJobs', 'refresh',
  'refreshStats', 'handleMaterializeStream', 'clearEditorMode',
  'loadDocument', 'renderWorkbench'
];
```

Reuse the Admin/Chat construction guard pattern and additionally trap
`setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`,
`requestAnimationFrame`, and `cancelAnimationFrame`.

- [x] **Step 3: Run the new smoke and verify the expected failure**

Run:

```powershell
npm.cmd run smoke:renderer-knowledge
```

Expected: FAIL because `renderer/features/knowledge/review.ts` is missing.

- [x] **Step 4: Commit the red contract**

```powershell
git add -- package.json scripts/smoke-all.ts scripts/smoke-renderer-knowledge.ts
git commit -m "test(renderer): define knowledge feature contract"
```

### Task 2: Extract change-set review state and rendering

**Files:**
- Create: `renderer/features/knowledge/review.ts`
- Modify: `renderer/app.ts:1-17,5511-5648,6866-7319,9182-9201,9359-9529`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`
- Test: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Consumes: `state`; shared `esc`, `escAttr`, `formatNumber`, `buildMarkdownCitationMap`; view callbacks `renderMarkdownHosts`, `setDetailHtml`; controller callbacks `refreshChangeSets`, `refreshDocument`.
- Produces: `createKnowledgeReview(dependencies)` with `activeMaterializedDocForRaw`, `activeMaterializeStreamForRaw`, `normalizeChangeSetItem`, `normalizeChangeSet`, `rememberChangeSet`, `hydrateCurrentDocs`, `resetToRawSourceDetail`, `renderChangeSetPreview`, `renderChangeSetReview`, `collectMaterializedDoc`, `findChangeSet`, `collectChangeSetDraft`, `hasDirtyDrafts`, `clearDirtyDrafts`, `setItemIncluded`, `includedItemIds`, `setOmissionAccepted`, `acceptedOmissionIds`, `coverageBlockReason`, `buildApplyPayload`, `clearDraft`, and `isSingleMaterializeChangeSet`.

- [x] **Step 1: Narrow the red smoke to the review factory API**

Add an exact factory-member assertion:

```ts
assertFactoryMembers('renderer/features/knowledge/review.ts', 'createKnowledgeReview', [
  'activeMaterializedDocForRaw', 'activeMaterializeStreamForRaw',
  'normalizeChangeSetItem', 'normalizeChangeSet', 'rememberChangeSet',
  'hydrateCurrentDocs', 'resetToRawSourceDetail', 'renderChangeSetPreview',
  'renderChangeSetReview', 'collectMaterializedDoc', 'findChangeSet',
  'collectChangeSetDraft', 'hasDirtyDrafts', 'clearDirtyDrafts'
]);
```

- [x] **Step 2: Move the change-set helper import and review declarations**

Create the factory with the only allowed renderer-to-source import:

```ts
const reviewState = require('../../../src/wikiChangeSetReviewState');

function createKnowledgeReview(dependencies: any = {}) {
  const { state } = dependencies;
  const callbacks = dependencies.callbacks || {};
  // Move the existing review declarations here unchanged.
  return {
    activeMaterializedDocForRaw,
    activeMaterializeStreamForRaw,
    normalizeChangeSetItem: normalizeWikiChangeSetItem,
    normalizeChangeSet: normalizeWikiChangeSet,
    rememberChangeSet: rememberWikiChangeSet,
    hydrateCurrentDocs: hydrateWikiChangeSetCurrentDocs,
    resetToRawSourceDetail,
    renderChangeSetPreview: renderWikiChangeSetPreview,
    renderChangeSetReview: renderWikiChangeSetReview,
    collectMaterializedDoc,
    findChangeSet: findWikiChangeSet,
    collectChangeSetDraft: collectWikiChangeSetDraft,
    hasDirtyDrafts: reviewState.hasDirtyMaterializeDrafts,
    clearDirtyDrafts: reviewState.clearDirtyMaterializeDrafts
  };
}

module.exports = { createKnowledgeReview };
```

Move normalization, coverage, omission, preview, legacy review, materialized
editor, collection, and apply-draft bodies without compatibility copies.
Remove the direct `../src/wikiChangeSetReviewState` import from `app.ts`.

- [x] **Step 3: Instantiate the review factory through a temporary local API**

In `app.ts`, create `knowledgeReview` with lazy render/refresh callbacks and
destructure existing local names. No callback may run during construction.

- [x] **Step 4: Run focused review and source-boundary tests**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:renderer-architecture
```

Expected: review UI, omission acceptance, dirty drafts, and exact source import pass.

- [x] **Step 5: Commit the review extraction**

```powershell
git add -- renderer/features/knowledge/review.ts renderer/app.ts scripts/smoke-renderer-knowledge.ts
git commit -m "refactor(renderer): extract knowledge review"
```

### Task 3: Extract tree, filtering, folders, and pagination

**Files:**
- Create: `renderer/features/knowledge/tree.ts`
- Modify: `renderer/app.ts:4806-5472,5657-6207,6250-6713`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Consumes: `state`, shared formatting/DOM primitives, and lazy callbacks `loadTreeChildren`, `loadMoreTreeDocs`, `loadMoreFilterDocs`, `confirmNavigation`, `renderWorkbench`, `clearEditorMode`.
- Produces: `createKnowledgeTree(dependencies)` with the original tree ports `pageCategory`, `sortOrder`, `sortablePagesForCategory`, `canEditDoc`, `canDeleteDoc`, `docs`, `folders`, `treeLayer`, `pathLayer`, `docByPath`, `treeAncestorPaths`, `treeRefreshPathsForDocMove`, `rowsForLayer`, `cacheTreeChildren`, `removeDocPathFromState`, `rewriteClientPathState`, `removeClientPathState`, `openFolderDraft`, `openFolderMoveDraft`, `selectedMoveDocs`, `selectedDeleteDocs`, `clearMoveSelection`, `renderStructureList`, `renderNavigatorFilters`, and `handleTreeScroll`; plus the named temporary ports still consumed by the local Task 6 controller/view code: `initialPageRenderLimit`, `nodePageRenderLimit`, `filterPageLimit`, `availableCategories`, `renderCategoryOptions`, `nextSortOrderForCategory`, `filteredRawDocs`, `filteredPages`, `isAdminSystemPath`, `isGeneratedPath`, `treeRootPath`, `normalizeTreeParentPath`, `treeCacheKey`, `treeChildrenForPath`, `isTreePathLoading`, `mergeDocs`, `mergeRowsByPath`, `parentFolderPathForDoc`, `treeLoadedDocCount`, `treeHasMoreDocs`, `treeNextPageOffset`, `filterModeActive`, `filterSearchQuery`, `filterCacheKey`, `filterCache`, `filterLoading`, `folderDescendantDocCount`, `docFileName`, `setMoveDocSelected`, `activeFolderDraft`, `activeFolderMoveDraft`, `folderDraftTargetPath`, `folderMoveTargetPath`, `removeTreeCollapsedPathPrefix`, `captureListScroll`, `restoreListScroll`, `renderFolderDraftPanel`, `renderFolderMovePanel`, `renderFolderOptions`, `renderMoveControl`, `renderBulkMoveBar`, `selectionModeEnabled`, and `renderSelectionModeToggle`. The progressive smoke asserts this exact internal API; no hidden support namespace or operation-dispatch escape hatch is allowed. The final Knowledge facade remains unchanged.

- [x] **Step 1: Add the exact tree factory-member test and run it red**

Assert the member list above and run `npm.cmd run smoke:renderer-knowledge`.
Expected: FAIL on the missing `createKnowledgeTree`.

- [x] **Step 2: Move pure tree/path/filter declarations**

Move the path/category/sort/filter helpers, document/folder selectors, cache
keys, merge functions, ancestor refresh paths, tree construction, folder draft
state, selection state, and path rewrite helpers into the factory. Preserve the
exact constants `40`, `100`, `300`, and `1000` where they currently govern
pages and large trees.

- [x] **Step 3: Move tree and navigator rendering**

Move folder draft/move panels, bulk controls, lazy tree rows, overflow/loading/
error rows, structure list, navigator filters, and scroll sentinels. Replace
controller calls with lazy callback invocations only inside event-time methods.

- [x] **Step 4: Wire the temporary tree API and remove moved bodies**

Instantiate `createKnowledgeTree({ state, callbacks })`, destructure the existing
names in `app.ts`, and delete each original declaration. Do not create aliases
that contain copied implementation bodies.

- [x] **Step 5: Verify tree behavior**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:wiki-management
npm.cmd run smoke:renderer-architecture
```

- [x] **Step 6: Commit the tree extraction**

```powershell
git add -- renderer/features/knowledge/tree.ts renderer/app.ts scripts/smoke-renderer-knowledge.ts
git commit -m "refactor(renderer): extract knowledge tree"
```

### Task 4: Extract editor and import policy

**Files:**
- Create: `renderer/features/knowledge/editor.ts`
- Create: `renderer/features/knowledge/import.ts`
- Modify: `renderer/app.ts:371-605,918-982,1105-1351,4918-4946,6714-6865,7320-8048,9212-9280`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`
- Test: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Produces: `createKnowledgeEditor(dependencies)` with the original editor ports `statCount`, `rawSourceLimitChars`, `renderRawBodySizeMeter`, `updateRawBodySizeMeter`, `docFreshnessStatus`, `docManagementMode`, `sourceDraftIsDirty`, `rememberEditorDraftFromForm`, `clearEditorMode`, `clearEditorBaseline`, `confirmNavigation`, `isStackMode`, `setMobilePane`, `chipFieldLimitForId`, `chipFieldValuesFromId`, `renderChipItemsHtml`, `detailFormPayload`, `typeFromPath`, `docSourceLinks`, and `sourceEditorValue`; plus the named temporary ports still consumed by the local Task 5 through 7 view/controller/event code: `renderFreshnessBadge`, `renderManagementBadge`, `sourceDraftState`, `hasDirtySourceDrafts`, `editorSessionKey`, `captureEditorBaseline`, `editorFormIsDirty`, `rememberSourceDraft`, `clearSourceDraft`, `syncSourceDirtyUi`, `currentMobilePane`, `renderMobileBackButton`, `renderRawToolbar`, `renderDocActionStrip`, and `renderDocBody`. The progressive smoke asserts this exact 36-member internal API; no hidden support namespace or operation-dispatch escape hatch is allowed. The final Knowledge facade remains unchanged.
- Produces: `createKnowledgeImport(dependencies)` with `importErrorMessage`, `kbImportErrorMessage`, `renderImportPanel`, `renderImportStatus`, `renderKbZipPanel`, `renderKbZipStatus`, `synchronizeJobs`, `syncImportState`, and `syncKbImportState`.

- [x] **Step 1: Add exact editor/import factory tests and run them red**

Assert both modules export only their named factory and the member lists above.
Run `npm.cmd run smoke:renderer-knowledge`.

- [x] **Step 2: Move editor draft and navigation policy**

Move raw-size, freshness/management, source draft, editor baseline, dirty
navigation, mobile pane, chips, edit permissions, raw toolbar, document action
strip/body, detail form payload, type/path, links, and source editor value.
Receive review dirty-state methods and tree document selectors explicitly.

- [x] **Step 3: Move import and KB ZIP policy/presentation**

Move job selectors, exact error parsing and Korean messages, progress and
completion summaries, controls, import panel, KB ZIP panel, and job ID sync.
Use the shared job list from `state` and named callbacks for render/notice only.

- [x] **Step 4: Wire both APIs and remove original declarations**

Instantiate review, tree, editor, then import in that order. Provide lazy
callbacks for view/controller methods not constructed yet.

- [x] **Step 5: Verify editor/import behavior**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-kb-zip
```

- [x] **Step 6: Commit the editor/import extraction**

```powershell
git add -- renderer/features/knowledge/editor.ts renderer/features/knowledge/import.ts renderer/app.ts scripts/smoke-renderer-knowledge.ts
git commit -m "refactor(renderer): extract knowledge editor and import"
```

### Task 5: Extract complete Knowledge presentation

**Files:**
- Create: `renderer/features/knowledge/view.ts`
- Modify: `renderer/app.ts:4779-4805,5473-5510,5696-5843,6172-6249,6827-8172`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`
- Test: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Consumes: `state`, tree/editor/review/import APIs, shared format/DOM/citation primitives, and lazy controller callbacks.
- Produces: `createKnowledgeView(dependencies)` with `mount`, `render`, `showNotice`, `renderSummary`, `renderWorkbench`, `setDetailHtml`, `renderMarkdownHosts`, `refreshInputFocus`, `renderImportStatuses`, and `sourceDisplayTitle`. The progressive smoke asserts this exact 10-member internal API; `sourceDisplayTitle` is the named lazy port shared by the still-local Task 6 controller and the editor composition. The final Knowledge facade remains the exact 22 members defined in Task 1.

- [x] **Step 1: Add the exact view factory test and run it red**

Run `npm.cmd run smoke:renderer-knowledge`; expected failure is the missing view factory.

- [x] **Step 2: Move Knowledge-only view composition**

Move summary/tab rendering, display titles, inline tags, input focus and list
scroll capture/restore, Markdown preview/host lifecycle, source/detail context,
relations, revisions, lint, pending reviews, maintenance, and the full
Knowledge workbench. Use tree/editor/review/import methods rather than copied
helpers.

- [x] **Step 3: Preserve DOM and Markdown lifecycle exactly**

Keep `window.ChatMarkdownViewer` calls, citation options, mount keys, all IDs,
data attributes, HTML ordering, `unmount` before replacement, focus restoration,
and compact/portrait pane behavior unchanged.

- [x] **Step 4: Wire the temporary view API and remove moved bodies**

Instantiate the view with lazy controller closures. Destructure the current
names needed by still-local controller/events and delete original declarations.

- [x] **Step 5: Verify presentation**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:markdown-security
npm.cmd run smoke:renderer-bootstrap-resilience
```

- [x] **Step 6: Commit presentation**

```powershell
git add -- renderer/features/knowledge/view.ts renderer/app.ts scripts/smoke-renderer-knowledge.ts
git commit -m "refactor(renderer): extract knowledge presentation"
```

### Task 6: Extract the Knowledge controller

**Files:**
- Create: `renderer/features/knowledge/controller.ts`
- Modify: `renderer/app.ts:4947-5656,8186-8429,8614-8637,9131-9593`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`
- Test: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Consumes: `state`, tree/editor/review/import/view APIs, `getAppApi`, `withUiBusy`, shared job service, and named cross-feature callbacks.
- Produces: `createKnowledgeController(dependencies)` with `getDocument`, `createDocument`, `onDraftSaved`, `openDocument`, `loadTreeChildren`, `loadMoreTreeDocs`, `loadMoreFilterDocs`, `loadDocument`, `refreshSelectedDocument`, `refreshChangeSets`, `refresh`, `refreshStats`, `runAction`, `saveRawSource`, `materializeRawSource`, `cancelMaterialize`, `openChangeSet`, `applyChangeSet`, `rejectChangeSet`, `draftEditWithLlm`, `loadRevisions`, `runLint`, `handleMaterializeStream`, `ensureFilterDocs`, `canCancelMaterialize`, `synchronizeJobs`, `moveDocument`, `restoreRevision`, `bulkMoveDocuments`, `bulkDeleteDocuments`, `exportKbZip`, `importKbZip`, `selectImportFolder`, `startMarkdownImport`, `createFolder`, `renameFolder`, `moveFolder`, `deleteFolder`, `reorderDocuments`, `createRawSource`, `createChangeSetFromSource`, `saveDocument`, `deleteDocument`, `saveMaterializedDocument`, and `cancelJob`. The progressive smoke asserts this exact 45-member internal API. The additional named ports are required by the Task 7 event consumers and the earlier view/import lazy callbacks so all Knowledge preload/job orchestration remains controller-owned; `runAction` must not receive preload closures, and hidden support or generic string dispatch remains forbidden. The final Knowledge facade remains unchanged.

- [x] **Step 1: Add the exact controller factory test and run it red**

Assert the export and member list above. Run `npm.cmd run smoke:renderer-knowledge`.

- [x] **Step 2: Move loading and synchronization operations**

Move tree/filter/detail/change-set loading, refresh after move/bulk move/delete,
Wiki refresh, expanded-path rehydration, job synchronization coordination,
vector state, stats, and materialize stream handling. Preserve request IDs and
the current refresh sequence.

- [x] **Step 3: Move all Knowledge mutations**

Move CRUD/folder/bulk actions, source save, materialize/cancel, change-set open/
apply/reject, LLM draft edit, revisions, lint, friendly error mapping, optimistic
state writes, confirmations, and `try/catch/finally` bodies unchanged.

- [x] **Step 4: Wire the controller and eliminate temporary local operations**

Construct the controller after the view. Replace earlier lazy closures with
controller method references resolved at invocation time. Remove every moved
controller declaration from `app.ts`.

- [x] **Step 5: Verify controller behavior**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-lifecycle
npm.cmd run smoke:wiki-management
npm.cmd run smoke:wiki-materialize
npm.cmd run smoke:wiki-replacement-plan
```

- [x] **Step 6: Commit the controller**

```powershell
git add -- renderer/features/knowledge/controller.ts renderer/app.ts scripts/smoke-renderer-knowledge.ts
git commit -m "refactor(renderer): extract knowledge controller"
```

### Task 7: Compose the facade and move Knowledge events

**Files:**
- Create: `renderer/features/knowledge/index.ts`
- Create: `renderer/features/knowledge/events.ts`
- Modify: `renderer/app.ts:204-350,9594-11144,11402-11472`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Test: `scripts/smoke-renderer-module-runtime.ts`

**Interfaces:**
- Produces: `bindKnowledgeEvents({ host, state, actions })`, idempotent and registration-order preserving.
- Produces: `createKnowledgeFeature(dependencies)` with exactly the 22 facade ports defined in Task 1.

- [x] **Step 1: Add facade construction-silence and one-bind tests**

Instantiate the feature under trapped DOM/storage/timer/animation-frame globals.
Assert zero touches and zero supplied callback calls. Call `bindEvents()` twice
against a fake `#view-knowledge` and assert the existing registration order is
recorded only once.

- [x] **Step 2: Compose the feature with lazy cycles**

Use this construction order:

```ts
review = createKnowledgeReview(...);
tree = createKnowledgeTree(...);
editor = createKnowledgeEditor(...);
imports = createKnowledgeImport(...);
view = createKnowledgeView(...);
controller = createKnowledgeController(...);
```

Return an explicitly spelled facade object; do not spread internal APIs.

- [x] **Step 3: Move only Knowledge event listeners**

Move the `#view-knowledge` scroll, toggle, input, change, keydown, focusout, and
click delegates plus the Knowledge-only resize listener into `events.ts`.
Keep Shell navigation, document-level conversation find, Agentic events, global
resize/beforeunload/citation listeners, and Admin binding in `app.ts`.

- [x] **Step 4: Replace Chat/Admin temporary callbacks with facade ports**

Wire Chat `knowledgePorts` to `statCount`, `docSourceLinks`, `typeFromPath`,
`getDocument`, `createDocument`, `onDraftSaved`, and `openDocument`. Wire Admin
summary/job callbacks to `renderSummary` and `synchronizeJobs`. All closures
must tolerate construction order and invoke the facade only at call time.

- [x] **Step 5: Replace bootstrap and stream wiring**

Use `knowledgeFeature.bindEvents()`, `knowledgeFeature.handleMaterializeStream`,
`knowledgeFeature.refreshStats()`, and the facade render/refresh methods. Delete
all local Knowledge aliases that are no longer required.

- [x] **Step 6: Verify facade and cross-feature wiring**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:knowledge-wiki-ui
```

- [x] **Step 7: Commit facade and events**

```powershell
git add -- renderer/features/knowledge/index.ts renderer/features/knowledge/events.ts renderer/app.ts scripts/smoke-renderer-knowledge.ts
git commit -m "refactor(renderer): compose knowledge feature"
```

### Task 8: Lock exact Phase 5 ownership and run the phase gate

**Files:**
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `scripts/smoke-wiki-replacement-plan.ts`
- Modify: `docs/superpowers/plans/2026-08-05-renderer-phase-5-knowledge.md`

**Interfaces:**
- Consumes: completed Knowledge modules and Phase 1 architecture helpers.
- Produces: exact Phase 5 owner/export/factory/dependency/source-import/sole-entry contracts and a green full gate.

- [x] **Step 1: Add exhaustive owner and exact export contracts**

Create `phase5OwnerContracts`, `phase5ExportContracts`, and
`phase5FactoryContracts`. List every module-scope and direct factory-scope
executable binding now owned by each Knowledge module, including named arrow and
function-expression bindings while excluding nested callbacks and lexical
locals. Require exact single-factory exports for leaves and exact facade members
for `index.ts`.

- [x] **Step 2: Close the app boundary**

Parse app dependencies and require exactly `./features/knowledge` for Knowledge,
regardless of quote style. Structurally reject Knowledge state access, direct
Wiki/Knowledge executable bindings, and Knowledge DOM selector ownership except
the exact inert busy selector. Retain only the approved facade composition
bindings and Shell/global listeners.

- [x] **Step 3: Retarget source smokes to exact owners**

Replace each `renderer/app.ts` source assumption for moved declarations with
`rendererDeclarationSources()` or an exact module source. Do not concatenate all
renderer files to make an assertion pass.

- [x] **Step 4: Run the complete targeted Phase 5 matrix**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-replacement-plan
npm.cmd run smoke:wiki-lifecycle
npm.cmd run smoke:wiki-management
npm.cmd run smoke:wiki-materialize
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:markdown-security
```

Expected: every command exits zero.

- [x] **Step 5: Run the full phase gate**

```powershell
npm.cmd run smoke:all
```

Expected: build succeeds and all registered suites, including
`smoke:renderer-knowledge`, exit zero.

- [x] **Step 6: Self-review scope and commit the gate**

Run `git diff --check`, inspect `git diff --stat 8ebe6c8`, mark every completed
checkbox in this plan, and commit only Phase 5 files:

```powershell
git add -- renderer scripts package.json docs/superpowers/plans/2026-08-05-renderer-phase-5-knowledge.md
git commit -m "test(renderer): lock knowledge feature ownership"
```

- [x] **Step 7: Request an independent review**

Ask the reviewer to compare the branch against
`docs/superpowers/specs/2026-08-05-renderer-phase-5-knowledge-design.md`, report
Critical/Important/Minor findings, and verify that no Knowledge implementation
or direct review-state import remains in `renderer/app.ts`. Fix valid findings,
rerun the affected focused tests, and repeat `npm.cmd run smoke:all` before
claiming completion.

Review correction round 1 closed three Important gaps: scope-correct ownership
of 13 factory-direct arrow bindings, a structural positive app boundary, and an
external review-state exception restricted to exact `review.ts`. The focused
checks, 17-command matrix, and 126-suite full gate were rerun from scratch.
