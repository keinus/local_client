# Wiki Reader-First Explorer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the selected collapsible Explorer-style Wiki navigator with a wide reader and remove persisted Wiki/Source body revision history while retaining current-state freshness and conflict metadata.

**Architecture:** Keep the existing `renderer/features/knowledge/` feature boundary. Add a small renderer-only layout controller for explorer/drawer preferences, simplify the existing mixed folder/document tree into the sole Wiki navigator, and keep the reader fluid. Convert `src/wikiStore.ts` to current-record persistence by removing historical snapshot storage and APIs while preserving monotonic counters and hashes used by freshness, vectors, and change sets.

**Tech Stack:** Electron, CommonJS TypeScript, vanilla DOM templates/events, CSS Grid, SQLite via `better-sqlite3`, executable smoke scripts.

## Global Constraints

- Preserve the selected Personal Archive visual system and existing Electron security defaults.
- The open Wiki owns at least 70% of the Knowledge content width at the default desktop viewport.
- Explorer width defaults to 260px and clamps between 220px and 420px.
- A single click or `Enter` opens a document; double-click is never required.
- Source changes mark linked Wikis stale and never overwrite Wiki content automatically.
- Retain current Wiki/Source bodies, hashes, counters, links, change-set validation, and vector synchronization.
- Delete historical Markdown snapshots, revision restore APIs, revision UI, and backup revision history.
- Do not edit generated `build/` renderer artifacts directly.
- Keep CommonJS, two-space indentation, semicolons, and single quotes.

---

### Task 1: Convert the Wiki store to current-record persistence

**Files:**
- Modify: `scripts/smoke-wiki-lifecycle.ts`
- Modify: `scripts/smoke-wiki-store.ts`
- Modify: `src/wikiStore.ts`

**Interfaces:**
- Consumes: existing `initWiki`, `wikiDbPath`, `addRawSource`, `replaceRawSource`, `createWikiDoc`, and `updateWikiDoc` APIs.
- Produces: the same current-document APIs and monotonic `revision` / `source_revision` fields, with no `wiki_revisions` table or snapshot writes.

- [ ] **Step 1: Replace history/restore lifecycle assertions with a failing current-only storage assertion**

Remove `listWikiRevisions` and `restoreWikiRevision` from the lifecycle smoke imports. After creating and updating both a Source and Wiki, inspect the database directly:

```ts
const Database = require('better-sqlite3');
const db = new Database(wikiDbPath(dataRoot));
const historyTable = db.prepare(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'wiki_revisions'"
).get();
assert(!historyTable, 'wiki_revisions must not exist after current-only migration');
db.close();

const currentRaw = getWikiDoc(dataRoot, { path: rawV1.path }, config);
assert(currentRaw.body_markdown.includes('replacement marker'), 'Source must keep the current body');
assert(Number(currentRaw.source_revision) > 1, 'Source counter must still advance');

const currentWiki = getWikiDoc(dataRoot, { path: syncedWiki.path }, config);
assert(currentWiki.body_markdown.includes('manual marker'), 'Wiki must keep the current body');
assert(Number(currentWiki.revision) > 1, 'Wiki counter must still advance');
```

- [ ] **Step 2: Run the focused store tests and confirm the new assertion fails**

Run: `npm.cmd run smoke:wiki-lifecycle`

Expected: FAIL because `wiki_revisions` still exists and the removed history imports/usages no longer match the intended API.

- [ ] **Step 3: Remove snapshot schema and write paths while preserving counters**

In `src/wikiStore.ts`:

```ts
function removeWikiRevisionHistory(db) {
  db.exec('DROP TABLE IF EXISTS wiki_revisions');
}
```

Call it inside the existing initialization transaction after current tables and columns are ready. Remove:

- `CREATE TABLE wiki_revisions` and its index;
- `ensureTableColumn` calls for that table;
- `insertWikiRevision`, `ensureWikiRevisionSnapshots`, and every invocation;
- revision-row deletion statements from document deletion; and
- restore/list functions and exports.

Keep `wiki_docs.revision`, `wiki_docs.source_revision`, `content_hash`, and `vector_indexed_revision`. Updating a current row must still increment counters and invalidate vector state exactly once.

- [ ] **Step 4: Add an idempotent migration regression to the store smoke**

Initialize the same data root twice and verify both calls succeed while current records remain:

```ts
initWiki(dataRoot);
const before = getWikiDoc(dataRoot, { path: wiki.path });
initWiki(dataRoot);
const after = getWikiDoc(dataRoot, { path: wiki.path });
assert(after.content_hash === before.content_hash, 'repeated migration must preserve current Wiki content');
```

- [ ] **Step 5: Run store and lifecycle verification**

Run:

```powershell
npm.cmd run smoke:wiki-store
npm.cmd run smoke:wiki-lifecycle
```

Expected: PASS; current bodies and counters remain, and no history table exists.

- [ ] **Step 6: Commit the current-record store change**

```powershell
git add src/wikiStore.ts scripts/smoke-wiki-store.ts scripts/smoke-wiki-lifecycle.ts
git commit -m "refactor(wiki): keep current document state only"
```

---

### Task 2: Remove revision history from materialization and KB backup

**Files:**
- Modify: `scripts/smoke-wiki-materialize.ts`
- Modify: `scripts/smoke-wiki-kb-zip.ts`
- Modify: `scripts/smoke-wiki-export.ts`
- Modify: `src/wikiStore.ts`

**Interfaces:**
- Consumes: current Source body, current linked Wiki pages, related current Sources, KB export/import APIs.
- Produces: materialization context without `previousRaw`; backup manifests without `revisionHistory`; import stats without `revisionHistoryRestored`.

- [ ] **Step 1: Write failing materialization and backup assertions**

Add assertions that previous snapshots are absent and current content remains sufficient:

```ts
assert(!context.previousRaw, 'materialization context must not retain a previous Source body');
assert(!context.trace.includes('previous_raw_revision'), 'trace must not advertise removed history');
```

For the KB manifest:

```ts
assert(!Object.prototype.hasOwnProperty.call(manifest, 'revisionHistory'), 'KB manifest must omit revision history');
assert(!Object.prototype.hasOwnProperty.call(imported.stats, 'revisionHistoryRestored'), 'KB import must not restore revision history');
```

- [ ] **Step 2: Run the tests and verify failure**

Run:

```powershell
npm.cmd run smoke:wiki-materialize
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:wiki-export
```

Expected: FAIL on `previousRaw`, `revisionHistory`, or old history-dependent imports.

- [ ] **Step 3: Remove historical materialization context**

Delete the `wiki_revisions` lookup in the materialization context builder and return only:

```ts
return {
  trace: ['schema', linkedWikiRows.length ? 'linked_wiki' : '', relatedSourceRows.length ? 'related_sources' : '', 'raw'].filter(Boolean),
  schema,
  raw: currentRaw,
  linkedWiki: linkedWikiRows,
  relatedSources: relatedSourceRows
};
```

Update prompt copy that says the model reads or records immutable previous revisions. Keep the instruction that Source changes produce a reviewable proposal and never update Wiki automatically.

- [ ] **Step 4: Remove backup history serialization and restoration**

Remove `manifest.revisionHistory`, `restoreKbRevisionHistory`, revision-path accumulation, and `revisionHistoryRestored`. Existing current-document overwrite/skip/conflict policies remain unchanged. Continue incrementing current counters when an imported current document replaces an existing one.

- [ ] **Step 5: Run materialization and backup verification**

Run:

```powershell
npm.cmd run smoke:wiki-materialize
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:wiki-export
npm.cmd run smoke:wiki-import-folder
```

Expected: PASS without historical snapshot fields.

- [ ] **Step 6: Commit history-free materialization and backup**

```powershell
git add src/wikiStore.ts scripts/smoke-wiki-materialize.ts scripts/smoke-wiki-kb-zip.ts scripts/smoke-wiki-export.ts
git commit -m "refactor(wiki): remove revision history from knowledge flows"
```

---

### Task 3: Remove revision APIs and renderer revision state

**Files:**
- Modify: `scripts/smoke-wiki-replacement-plan.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `src/ipc.ts`
- Modify: `preload.ts`
- Modify: `renderer/state.ts`
- Modify: `renderer/features/knowledge/controller.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `renderer/features/knowledge/index.ts`
- Modify: `renderer/features/knowledge/view.ts`

**Interfaces:**
- Consumes: current Wiki CRUD, lint, Source link, and change-set APIs.
- Produces: a smaller Knowledge facade with no `restoreRevision`, no preload history methods, and no revision DOM actions.

- [ ] **Step 1: Change static smokes to require complete revision-surface removal**

Replace positive checks with negative assertions:

```ts
[
  'wiki:list-revisions',
  'wiki:restore-revision',
  'wikiListRevisions',
  'wikiRestoreRevision',
  'renderWikiRevisionPanel',
  'data-wiki-restore-revision'
].forEach((token) => {
  assert(!combinedSource.includes(token), `removed revision surface remains: ${token}`);
});
```

Remove `restoreRevision` from exact controller/facade member expectations.

- [ ] **Step 2: Run the static smokes and verify failure**

Run:

```powershell
npm.cmd run smoke:wiki-replacement-plan
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
```

Expected: FAIL because IPC, preload, renderer state, and revision markup still exist.

- [ ] **Step 3: Remove the public revision surface**

Delete `listWikiRevisions` / `restoreWikiRevision` imports and IPC handlers from `src/ipc.ts`, and delete these bridge methods from `preload.ts`:

```ts
wikiListRevisions: (payload) => ipcRenderer.invoke('wiki:list-revisions', payload),
wikiRestoreRevision: (payload) => ipcRenderer.invoke('wiki:restore-revision', payload),
```

Remove renderer revision caches, loading flags, controller methods, event delegates, facade wiring, `renderWikiRevisionPanel`, and every call site.

- [ ] **Step 4: Retarget lifecycle UI coverage**

In `scripts/smoke-knowledge-kb-lifecycle-ui.ts`, replace revision-panel/restore steps with current-body assertions after direct edit and Source replacement. Ensure there is no visible restore control.

- [ ] **Step 5: Run security and renderer verification**

Run:

```powershell
npm.cmd run smoke:wiki-replacement-plan
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:electron-security
```

Expected: PASS with no revision API or UI token.

- [ ] **Step 6: Commit revision surface removal**

```powershell
git add src/ipc.ts preload.ts renderer/state.ts renderer/features/knowledge scripts/smoke-wiki-replacement-plan.ts scripts/smoke-knowledge-wiki-ui.ts scripts/smoke-knowledge-kb-lifecycle-ui.ts scripts/smoke-renderer-knowledge.ts scripts/smoke-renderer-architecture.ts
git commit -m "refactor(knowledge): remove revision restore surface"
```

---

### Task 4: Add focused Wiki layout state and preferences

**Files:**
- Create: `renderer/features/knowledge/layout.ts`
- Modify: `renderer/state.ts`
- Modify: `renderer/features/knowledge/index.ts`
- Modify: `scripts/smoke-renderer-knowledge.ts`

**Interfaces:**
- Consumes: shared renderer state and a storage-like object with `getItem` / `setItem`.
- Produces: `createKnowledgeLayout({ state, storage })` with `hydrate`, `setExplorerWidth`, `toggleExplorer`, `toggleSourceDrawer`, `toggleOutlineDrawer`, and `closeDrawers`.

- [ ] **Step 1: Write a failing layout factory smoke**

Add exact behavior checks:

```ts
const layout = createKnowledgeLayout({ state, storage });
layout.hydrate();
assert(state.wikiExplorerWidth === 260, 'invalid stored width must fall back to 260');
layout.setExplorerWidth(999);
assert(state.wikiExplorerWidth === 420, 'explorer width must clamp to 420');
layout.setExplorerWidth(100);
assert(state.wikiExplorerWidth === 220, 'explorer width must clamp to 220');
layout.toggleExplorer();
assert(state.wikiExplorerCollapsed === true, 'explorer must collapse');
layout.toggleSourceDrawer(true);
assert(state.wikiSourceDrawerOpen === true && state.wikiOutlineDrawerOpen === false, 'drawers must be mutually exclusive');
```

- [ ] **Step 2: Run the factory smoke and verify failure**

Run: `npm.cmd run smoke:renderer-knowledge`

Expected: FAIL because `createKnowledgeLayout` does not exist.

- [ ] **Step 3: Implement the minimal layout controller**

Use these storage keys and constants:

```ts
const EXPLORER_WIDTH_KEY = 'knowledge.wikiExplorerWidth';
const EXPLORER_COLLAPSED_KEY = 'knowledge.wikiExplorerCollapsed';
const DEFAULT_EXPLORER_WIDTH = 260;
const MIN_EXPLORER_WIDTH = 220;
const MAX_EXPLORER_WIDTH = 420;
```

Factory construction must be side-effect free. `hydrate()` reads storage during Knowledge mount, and setters write only validated primitive values. Storage errors are ignored and in-memory state remains usable.

- [ ] **Step 4: Wire layout state through the Knowledge feature**

Add these renderer state fields:

```ts
wikiExplorerWidth: 260,
wikiExplorerCollapsed: false,
wikiSourceDrawerOpen: false,
wikiOutlineDrawerOpen: false
```

Construct the layout factory in `renderer/features/knowledge/index.ts`, inject it into view/events, and expose no new app-level facade members.

- [ ] **Step 5: Run renderer architecture verification**

Run:

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
```

Expected: PASS; construction remains silent and the new module has a focused boundary.

- [ ] **Step 6: Commit layout state**

```powershell
git add renderer/features/knowledge/layout.ts renderer/features/knowledge/index.ts renderer/state.ts scripts/smoke-renderer-knowledge.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(knowledge): add wiki layout preferences"
```

---

### Task 5: Build the integrated collapsible explorer

**Files:**
- Modify: `renderer/features/knowledge/tree.ts`
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `renderer/styles.css`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Consumes: existing lazy Wiki tree rows and layout controller.
- Produces: one `role="tree"` mixing folders/documents, a collapse button, and an accessible resizer using `data-wiki-explorer-resizer`.

- [ ] **Step 1: Add failing structural and CSS assertions**

Require the selected structure:

```ts
assert(viewText.includes('data-wiki-toggle-explorer'), 'Wiki explorer collapse control missing');
assert(viewText.includes('data-wiki-explorer-resizer'), 'Wiki explorer resizer missing');
assert(!viewText.includes('wiki-navigator-search-panel'), 'duplicate navigator panel must be removed');
assert(stylesText.includes('--wiki-explorer-width'), 'explorer width CSS variable missing');
assert(/grid-template-columns:\s*var\(--wiki-explorer-width\)\s+minmax\(0,\s*1fr\)/.test(stylesText), 'reader-first grid missing');
```

Add a DOM step that clicks one `.wiki-tree-page` row once and expects the detail title to change.

- [ ] **Step 2: Run the UI smoke and verify failure**

Run: `npm.cmd run smoke:knowledge-wiki-ui`

Expected: FAIL because the collapse/resizer structure and reader-first grid are absent.

- [ ] **Step 3: Simplify the Wiki sidebar to one explorer surface**

In `renderWikiKnowledgeWorkbench`, render one explorer header containing search, compact filter access, `새 폴더`, `새 Wiki`, management mode, and collapse. Render the existing mixed tree immediately below it. Remove the separate toolbar/search/tree card stack and move maintenance/import utilities into collapsed details below the tree.

- [ ] **Step 4: Implement pointer and keyboard behavior**

Keep existing single-click document selection. Add collapse and resizer delegates. The resizer uses pointer capture, calls `layout.setExplorerWidth(startWidth + deltaX)`, updates `--wiki-explorer-width`, and stops on `pointerup` / `pointercancel`. Give the separator `role="separator"`, `aria-orientation="vertical"`, and arrow-key adjustments in 16px increments.

- [ ] **Step 5: Implement the reader-first grid CSS**

Use:

```css
.knowledge-stage-body {
  --wiki-explorer-width: 260px;
  grid-template-columns: var(--wiki-explorer-width) minmax(0, 1fr);
}

.knowledge-stage-body.wiki-explorer-collapsed {
  grid-template-columns: 0 minmax(0, 1fr);
}

.knowledge-stage-body.wiki-explorer-collapsed .knowledge-sidebar,
.knowledge-stage-body.wiki-explorer-collapsed .wiki-explorer-resizer {
  visibility: hidden;
  pointer-events: none;
}
```

Keep the existing compact breakpoint that switches list/detail panes instead of forcing the desktop resizer into portrait widths.

- [ ] **Step 6: Run explorer verification**

Run:

```powershell
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:renderer-knowledge
```

Expected: PASS for structure, one-click opening, collapse, resize, and keyboard semantics.

- [ ] **Step 7: Commit the explorer implementation**

```powershell
git add renderer/features/knowledge/tree.ts renderer/features/knowledge/view.ts renderer/features/knowledge/events.ts renderer/styles.css scripts/smoke-knowledge-wiki-ui.ts
git commit -m "feat(knowledge): add collapsible wiki explorer"
```

---

### Task 6: Widen the reader and move Source context into a drawer

**Files:**
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `renderer/styles.css`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Consumes: `editor.docSourceLinks(doc)`, freshness metadata, change-set creation/open-Source actions, and layout drawer state.
- Produces: `data-wiki-toggle-source-drawer`, `data-wiki-close-drawers`, a stale-Source banner, and an overlay `aside` that reserves no grid width.

- [ ] **Step 1: Add failing reader and drawer assertions**

Require:

```ts
assert(viewText.includes('data-wiki-toggle-source-drawer'), 'Source drawer trigger missing');
assert(viewText.includes('wiki-source-drawer'), 'Source drawer missing');
assert(viewText.includes('자동 반영되지 않습니다'), 'manual freshness copy missing');
assert(!/grid-template-columns:[^;]*repeat\(3/.test(stylesText), 'reader must not reserve three permanent columns');
```

In the lifecycle UI smoke, change a Source, open its linked Wiki, assert `갱신 필요`, open the drawer, and confirm both the changed Source and `갱신안 만들기` are visible.

- [ ] **Step 2: Run UI tests and verify failure**

Run:

```powershell
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

Expected: FAIL because Source context is still inline/advanced content and the drawer trigger is missing.

- [ ] **Step 3: Build the reader header and Source-change banner**

For Wiki documents, render the title/freshness/tags/actions in one header. When any link has `freshness_status !== 'fresh'`, render:

```html
<div class="wiki-source-change-banner" role="status">
  <span>연결된 Source가 변경되었습니다. Wiki에는 자동 반영되지 않습니다.</span>
  <button type="button" class="secondary slim-btn" data-wiki-create-change-set>변경 검토</button>
</div>
```

The only strong primary action is `Wiki 편집`.

- [ ] **Step 4: Render Source and outline overlay drawers**

The Source trigger shows `연결된 Source N` and an amber dot when any link is stale. The drawer is an absolutely positioned `aside` anchored to `.knowledge-detail`, overlays the reader, closes on `Escape` or backdrop click, and returns focus to its trigger. Each Source row shows current status/date and uses existing open-Source and change-set actions.

The document outline uses the same overlay shell and derives headings from the rendered Markdown host; it remains closed by default.

- [ ] **Step 5: Set the reading measure and preserve edit behavior**

Use a fluid reader surface with a Markdown measure between 760px and 860px:

```css
.wiki-reader-content {
  width: min(100%, 860px);
  margin-inline: auto;
}

.wiki-context-drawer {
  position: absolute;
  inset: 0 0 0 auto;
  width: min(380px, 88vw);
  z-index: 6;
}
```

Do not apply the reading max-width to edit textareas; the editor uses the available reader width. Preserve dirty-navigation prompts and focus restoration.

- [ ] **Step 6: Run reader and Source freshness verification**

Run:

```powershell
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-management
npm.cmd run smoke:wiki-materialize
```

Expected: PASS; the reader is wide, stale Source context remains visible on demand, and Wiki content is never auto-overwritten.

- [ ] **Step 7: Commit reader-first Source context**

```powershell
git add renderer/features/knowledge/view.ts renderer/features/knowledge/events.ts renderer/styles.css scripts/smoke-knowledge-wiki-ui.ts scripts/smoke-knowledge-kb-lifecycle-ui.ts
git commit -m "feat(knowledge): prioritize wiki reading workspace"
```

---

### Task 7: Update documentation and run the final verification gate

**Files:**
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `prd.md`
- Modify: any smoke script whose assertions intentionally referenced removed revision history

**Interfaces:**
- Consumes: completed current-only store and reader-first renderer.
- Produces: documentation that describes current-state storage, explicit Wiki refresh proposals, and the new explorer interaction.

- [ ] **Step 1: Update product documentation**

Replace version-history and restore claims with:

```md
Wiki와 Source는 현재 본문만 보관합니다. 수정 시 현재 레코드를 교체하고,
revision/hash 값은 충돌 감지·최신성·벡터 동기화를 위한 메타데이터로만 증가합니다.
Source 변경은 연결된 Wiki를 `갱신 필요`로 표시하지만 자동 반영하지 않습니다.
```

Document single-click open, explorer collapse/resize, Source drawer, and explicit update proposal review.

- [ ] **Step 2: Run TypeScript and focused regression verification**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-store
npm.cmd run smoke:wiki-lifecycle
npm.cmd run smoke:wiki-management
npm.cmd run smoke:wiki-materialize
npm.cmd run smoke:wiki-export
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-vector-sync
npm.cmd run smoke:electron-security
```

Expected: every command exits 0 with its normal `SMOKE PASS` message.

- [ ] **Step 3: Run the full smoke gate**

Run: `npm.cmd run smoke:all`

Expected: exit 0. Environment-dependent real-provider tests may report their established skip message, not a product failure.

- [ ] **Step 4: Inspect the final rendered Wiki screen**

Run the app with `npm.cmd run start`, open Knowledge → Wiki at 1440×1024, and capture the reader with the explorer expanded, collapsed, and Source drawer open. Verify:

- no clipped controls or unexpected horizontal scrolling;
- document workspace is at least 70% of Knowledge width;
- 220px/420px width clamps work;
- focus returns after closing drawers;
- changed Source state is visible and never auto-applied; and
- no revision/restore UI remains.

- [ ] **Step 5: Commit documentation and final smoke updates**

```powershell
git add README.md manual.md prd.md scripts
git commit -m "docs: describe current-only knowledge management"
```

- [ ] **Step 6: Confirm a clean handoff**

Run:

```powershell
git status --short --branch
git log -7 --oneline
```

Expected: no uncommitted implementation files and the task commits are visible in order.
