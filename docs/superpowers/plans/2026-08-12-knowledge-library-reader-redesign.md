> 과거 설계 기록: 이 문서의 Source 관리·Source만 보관·승격 UI는 폐기되었습니다. 현재 제품은 [Wiki 작성 흐름](../../../README.md)을 따르며, 기존 raw 데이터와 초안은 호환 목적으로 유지합니다. 아래 내용은 당시 설계 이력입니다.

# Knowledge Library Reader Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Knowledge as a Wiki-first library with a dominant reader/editor, a compact or overlay document explorer, secondary Sources, and a five-entry data-add flow that uses the existing Wiki backend contracts.

**Architecture:** Keep the existing CommonJS `renderer/features/knowledge/` feature boundary and add two focused renderer modules: `library.ts` owns last-document, scroll, and search-result state; `add-data.ts` owns the data-add state machine and templates. Existing `controller.ts`, `review.ts`, and `import.ts` remain the adapters to Wiki CRUD, change sets, Markdown-folder jobs, and KB ZIP jobs, so no preload, IPC, database, RAG, or freshness contract changes are needed.

**Tech Stack:** Electron, CommonJS TypeScript, vanilla DOM templates and delegated events, CSS Grid, the existing Markdown viewer, localStorage-backed UI preferences, executable Node/Electron smoke scripts.

## Global Constraints

- Treat `docs/superpowers/specs/2026-08-12-knowledge-library-reader-redesign-design.md` and its selected image as the source of truth.
- At execution start, use `superpowers:using-git-worktrees`; the current checkout has unrelated edits in `package.json`, `renderer/styles-v3/70-admin.css`, `renderer/styles-v3/90-responsive.css`, and `scripts/smoke-admin-mcp-responsive-ui.ts` that must not be overwritten or committed.
- Keep Wiki as the default Knowledge tab; Sources stays a secondary tab and raw Sources remain excluded from default RAG until reviewed into Wiki.
- Default the desktop Wiki explorer to 200px, allow 180-280px resizing, and give the open reader at least 75% of the Knowledge stage at widths of 1180px and above.
- Use an explorer overlay below 1180px and separate list/document panes at 760px and below.
- Use a centered 760-860px reading column, 16-17px body text, 1.65-1.75 line height, and 28-32px document titles.
- Do not keep a permanent right inspector; Source links, backlinks/outlinks, revision metadata, claim/evidence, outline, and lint live in one non-modal `문서 정보` drawer.
- Preserve current revision conflicts, dirty-navigation confirmation, change-set review/apply, import cancellation, and job recovery behavior.
- Expose exactly the five supported data-add entries: `.md`/`.markdown`/`.txt` files, text/Markdown paste, Markdown folder, KB ZIP, and blank Wiki. Browser `File.text()` handles supported individual files; no arbitrary document extraction is promised.
- Do not add dependencies, a frontend framework, an icon package, or a font package.
- Do not modify `preload.ts`, `main.ts`, `src/ipc.ts`, `src/wikiStore.ts`, database schema, Wiki IPC payloads, RAG policy, Electron security defaults, or generated `build/renderer/*` files.
- Keep CommonJS modules, two-space indentation, semicolons, single quotes, existing DOM IDs where practical, and delegated `data-*` actions.
- Every new smoke failure must exit nonzero and print a `SMOKE FAIL:` prefix.

---

### Task 1: Add library session state and 200px layout defaults

**Files:**
- Create: `renderer/features/knowledge/library.ts`
- Modify: `renderer/features/knowledge/layout.ts`
- Modify: `renderer/features/knowledge/index.ts`
- Modify: `renderer/state.ts`
- Modify: `scripts/fixtures/renderer-state-defaults.ts`
- Modify: `scripts/smoke-renderer-state.ts`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- Consumes: `state.wikiDocs`, storage-compatible `getItem`/`setItem`, Wiki rows with `path`, `layer`, and `updated_at`.
- Produces: `createKnowledgeLibrary({ state, storage })` with `hydrate()`, `preferredDocument(rows, layer)`, `rememberSelection(path, layer)`, `rememberReaderScroll(path, scrollTop)`, `readerScrollFor(path)`, `moveSearchSelection(rows, direction)`, and `resetSearchSelection()`.
- Produces: `createKnowledgeLayout()` with the existing explorer APIs using a 200px default and 180-280px clamp.

- [ ] **Step 1: Add failing renderer-state and module-contract assertions**

In `scripts/smoke-renderer-state.ts`, change the width assertion and add the new state contract:

```ts
assert(first.wikiExplorerWidth === 200, 'Wiki explorer should start at 200px');
assert(first.wikiSearchActiveIndex === -1, 'Wiki search should start without an active result');
assert(first.wikiDocumentInfoDrawerOpen === false, 'document info drawer should start closed');
assert(first.wikiExplorerDrawerOpen === false, 'responsive explorer drawer should start closed');
assert(first.wikiReaderScrollByPath && typeof first.wikiReaderScrollByPath === 'object', 'reader scroll map missing');
assert(first.knowledgeAddData === null, 'data-add flow should be lazy');
```

Add `renderer/features/knowledge/library.ts` / `createKnowledgeLibrary` to `moduleContracts` in `scripts/smoke-renderer-knowledge.ts` and to the exact Knowledge module list in `scripts/smoke-renderer-architecture.ts`.

- [ ] **Step 2: Run the focused smokes and confirm failure**

Run:

```powershell
npm.cmd run smoke:renderer-state
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
```

Expected: FAIL because the defaults and `createKnowledgeLibrary` module do not exist.

- [ ] **Step 3: Add the exact renderer defaults and fixture parity**

Use these values in both `renderer/state.ts` and `scripts/fixtures/renderer-state-defaults.ts`:

```ts
wikiExplorerWidth: 200,
wikiExplorerCollapsed: false,
wikiExplorerDrawerOpen: false,
wikiDocumentInfoDrawerOpen: false,
wikiSearchActiveIndex: -1,
wikiReaderScrollByPath: {},
wikiLastPath: '',
wikiLastSourcePath: '',
knowledgeAddData: null,
```

Keep the existing `wikiSourceDrawerOpen` and `wikiOutlineDrawerOpen` defaults through Tasks 1-3 so each intermediate task remains buildable. Task 4 removes those legacy fields while replacing their layout/event uses with the single document-info drawer.

- [ ] **Step 4: Implement library persistence and deterministic fallback selection**

Create `renderer/features/knowledge/library.ts` with these constants and functions:

```ts
const LAST_WIKI_PATH_KEY = 'knowledge.lastWikiPath';
const LAST_SOURCE_PATH_KEY = 'knowledge.lastSourcePath';
const READER_SCROLL_KEY = 'knowledge.wikiReaderScrollByPath';
const READER_SCROLL_LIMIT = 20;

function createKnowledgeLibrary(dependencies: any = {}) {
  const { state = {}, storage = null } = dependencies;

  function preferenceStorage() {
    if (storage) return storage;
    try {
      return globalThis.localStorage || null;
    } catch {
      return null;
    }
  }

  function readJson(key, fallback) {
    try {
      const value = preferenceStorage()?.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      preferenceStorage()?.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch {
      // UI restoration is optional and must not block Knowledge.
    }
  }

  function hydrate() {
    state.wikiLastPath = String(preferenceStorage()?.getItem(LAST_WIKI_PATH_KEY) || state.wikiLastPath || '');
    state.wikiLastSourcePath = String(preferenceStorage()?.getItem(LAST_SOURCE_PATH_KEY) || state.wikiLastSourcePath || '');
    state.wikiReaderScrollByPath = readJson(READER_SCROLL_KEY, state.wikiReaderScrollByPath || {});
    state.wikiSearchActiveIndex = -1;
    return state;
  }

  function preferredDocument(rows, layer = 'wiki') {
    const docs = (Array.isArray(rows) ? rows : []).filter((row) => row?.path && row.layer === layer);
    const rememberedPath = layer === 'raw' ? state.wikiLastSourcePath : state.wikiLastPath;
    const remembered = docs.find((row) => row.path === rememberedPath);
    if (remembered) return remembered;
    return [...docs].sort((left, right) => {
      const dateDelta = Date.parse(String(right.updated_at || '')) - Date.parse(String(left.updated_at || ''));
      return Number.isFinite(dateDelta) && dateDelta !== 0 ? dateDelta : String(left.path).localeCompare(String(right.path), 'ko');
    })[0] || null;
  }

  function rememberSelection(path, layer = 'wiki') {
    const value = String(path || '').trim();
    if (!value) return '';
    if (layer === 'raw') {
      state.wikiLastSourcePath = value;
      write(LAST_SOURCE_PATH_KEY, value);
    } else {
      state.wikiLastPath = value;
      write(LAST_WIKI_PATH_KEY, value);
    }
    return value;
  }

  function rememberReaderScroll(path, scrollTop) {
    const value = String(path || '').trim();
    if (!value) return 0;
    const next = { ...(state.wikiReaderScrollByPath || {}), [value]: Math.max(0, Math.round(Number(scrollTop || 0))) };
    const entries = Object.entries(next).slice(-READER_SCROLL_LIMIT);
    state.wikiReaderScrollByPath = Object.fromEntries(entries);
    write(READER_SCROLL_KEY, state.wikiReaderScrollByPath);
    return state.wikiReaderScrollByPath[value];
  }

  function readerScrollFor(path) {
    return Math.max(0, Number(state.wikiReaderScrollByPath?.[String(path || '')] || 0));
  }

  function moveSearchSelection(rows, direction) {
    const count = Array.isArray(rows) ? rows.length : 0;
    if (!count) return resetSearchSelection();
    const delta = direction < 0 ? -1 : 1;
    const current = Number.isInteger(state.wikiSearchActiveIndex) ? state.wikiSearchActiveIndex : -1;
    state.wikiSearchActiveIndex = (current + delta + count) % count;
    return state.wikiSearchActiveIndex;
  }

  function resetSearchSelection() {
    state.wikiSearchActiveIndex = -1;
    return -1;
  }

  return {
    hydrate,
    preferredDocument,
    rememberSelection,
    rememberReaderScroll,
    readerScrollFor,
    moveSearchSelection,
    resetSearchSelection
  };
}

module.exports = { createKnowledgeLibrary };
```

- [ ] **Step 5: Wire the library into the Knowledge feature and change layout bounds**

In `renderer/features/knowledge/index.ts`, require and construct the library before view/controller construction:

```ts
const { createKnowledgeLibrary } = require('./library');

const library = createKnowledgeLibrary({
  state,
  storage: dependencies.storage
});
```

Pass `library` to view, controller, and events. In `renderer/features/knowledge/layout.ts`, use:

```ts
const WIKI_EXPLORER_MIN_WIDTH = 180;
const WIKI_EXPLORER_MAX_WIDTH = 280;
const WIKI_EXPLORER_DEFAULT_WIDTH = 200;
```

Update `scripts/smoke-renderer-knowledge.ts` layout assertions to require stored `999` to clamp to `280`, requested `100` to clamp to `180`, and persistence to write `'180'`. Add library assertions that remembered selection wins, a missing path falls back to the most recently updated row, scroll values round-trip, and search indices wrap.

- [ ] **Step 6: Run focused verification**

Run:

```powershell
npm.cmd run smoke:renderer-state
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
```

Expected: PASS with exact fixture parity and no construction-time browser access.

- [ ] **Step 7: Commit the state and layout foundation**

```powershell
git add renderer/features/knowledge/library.ts renderer/features/knowledge/layout.ts renderer/features/knowledge/index.ts renderer/state.ts scripts/fixtures/renderer-state-defaults.ts scripts/smoke-renderer-state.ts scripts/smoke-renderer-knowledge.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(knowledge): add library session state"
```

---

### Task 2: Replace the Knowledge shell with a compact library command bar and explorer

**Files:**
- Create: `scripts/smoke-knowledge-library-reader-ui.ts`
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/tree.ts`
- Modify: `renderer/features/knowledge/controller.ts`
- Modify: `renderer/styles-v3/60-knowledge.css`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Consumes: Task 1 `library.preferredDocument()` and `library.rememberSelection()`; existing `tree.renderStructureList()`, folder actions, selection mode, and controller refresh/load APIs.
- Produces: `renderKnowledgeCommandBar()`, `renderWikiExplorer(rows, filterActive)`, `renderSourceExplorer(rows, filterActive)`, and a reader-first `.knowledge-stage-body` with the selected document always resolved when a valid row exists.

- [ ] **Step 1: Create a failing structural smoke for the chosen design**

Create `scripts/smoke-knowledge-library-reader-ui.ts`:

```ts
/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const view = read('renderer/features/knowledge/view.ts');
  const styles = read('renderer/styles-v3/60-knowledge.css');
  assert(view.includes('data-knowledge-open-document-list'), 'document-list action missing');
  assert(view.includes('data-knowledge-add-data'), 'single data-add action missing');
  assert(!view.includes('data-wiki-import-markdown-folder>'), 'Markdown import must leave the permanent header');
  assert(view.includes('renderWikiExplorer'), 'compact Wiki explorer renderer missing');
  assert(view.includes('renderSourceExplorer'), 'secondary Sources explorer renderer missing');
  assert(view.includes('wiki-library-skeleton'), 'library loading skeleton missing');
  assert(view.includes('data-wiki-retry-document'), 'document retry action missing');
  assert(styles.includes('--wiki-explorer-width: 200px'), 'desktop explorer default must be 200px');
  assert(styles.includes('minmax(0, 1fr)'), 'reader track must remain fluid');
  console.log(JSON.stringify({ ok: true, suite: 'knowledge-library-reader-ui' }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
```

- [ ] **Step 2: Run the new smoke and confirm failure**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Expected: FAIL on the missing document-list/data-add actions and old header import button.

- [ ] **Step 3: Replace the mounted shell header**

In `mountKnowledgeView()`, keep the existing root IDs but replace the header actions with this structure:

```ts
<div class="knowledge-shell-header">
  <div class="knowledge-shell-toolbar">
    <div class="segmented-control knowledge-tab-switch" aria-label="Knowledge 영역"></div>
    <div id="knowledgeGlobalSearch" class="knowledge-global-search"></div>
    <div class="knowledge-shell-action-buttons">
      <button type="button" class="secondary" data-knowledge-open-document-list aria-expanded="false">문서 목록</button>
      <button type="button" data-knowledge-add-data>데이터 추가</button>
      <details class="knowledge-more-actions">
        <summary aria-label="Knowledge 관리">관리</summary>
        <div class="knowledge-more-popover">
          <button type="button" class="secondary" data-wiki-refresh="all">새로고침</button>
        </div>
      </details>
    </div>
  </div>
  <div id="knowledgeOpsBoard" class="knowledge-ops-board"></div>
  <div class="knowledge-stage-summary" id="knowledgeSummary"></div>
</div>
```

Add `<div id="knowledgeAddDataLayer"></div>` after `.knowledge-stage-body`; Task 6 fills it. Set the resizer ARIA range to 180/280 and value to 200.

Inside `.knowledge-stage-body`, immediately after `<aside class="knowledge-sidebar">`, add the responsive close surface used by Task 5:

```ts
<button type="button" class="wiki-explorer-drawer-backdrop" data-wiki-close-explorer-drawer aria-label="문서 목록 닫기" hidden></button>
```

- [ ] **Step 4: Extract compact Wiki and Source explorer renderers**

In `renderer/features/knowledge/view.ts`, introduce these exact functions and use them from `renderWikiKnowledgeWorkbench()`:

```ts
function renderWikiExplorer(rows, filterActive) {
  return `
    <div class="knowledge-library-stack wiki-navigator-stack wiki-explorer">
      <header class="wiki-explorer-head">
        <div class="wiki-explorer-title-row">
          <strong>문서</strong>
          <span class="pill subtle">${esc(String(rows.length))}</span>
        </div>
        <details class="wiki-explorer-filter-details">
          <summary>필터${filterActive ? ' · 적용 중' : ''}</summary>
          ${tree.renderNavigatorFilters(rows)}
        </details>
        <div class="wiki-explorer-compact-actions">
          <button type="button" class="secondary slim-btn" data-wiki-add-folder="wiki" data-wiki-folder-layer="wiki">폴더</button>
          ${tree.renderSelectionModeToggle('wiki')}
          <button type="button" class="secondary slim-btn" data-wiki-toggle-explorer="collapse">접기</button>
        </div>
      </header>
      ${tree.renderFolderDraftPanel('wiki')}
      ${tree.renderFolderMovePanel('wiki')}
      ${tree.selectionModeEnabled('wiki') ? tree.renderBulkMoveBar('wiki') : ''}
      <section class="knowledge-list-section wiki-navigator-tree-section" aria-label="Wiki 문서 목록">
        <div class="wiki-structure-list">${tree.renderStructureList(rows, { layer: 'wiki', filterActive })}</div>
      </section>
      <footer class="wiki-explorer-utilities">
        ${renderWikiPendingChangeSetsPanel()}
        ${renderWikiSystemMaintenancePanel()}
      </footer>
    </div>
  `;
}

function renderSourceExplorer(rows, filterActive) {
  return `
    <div class="knowledge-library-stack wiki-source-stack">
      ${editor.renderRawToolbar()}
      <label class="field knowledge-search-field">
        <span>Source 검색</span>
        <input id="wikiRawSearch" value="${escAttr(state.wikiRawSearchDraft)}" placeholder="제목, 내용, 태그 검색" />
      </label>
      ${tree.renderFolderDraftPanel('raw')}
      ${tree.renderFolderMovePanel('raw')}
      ${tree.selectionModeEnabled('raw') ? tree.renderBulkMoveBar('raw') : ''}
      <section class="knowledge-list-section wiki-source-tree-section" aria-label="Source 목록">
        <div class="wiki-structure-list">${tree.renderStructureList(rows, { layer: 'raw', filterActive })}</div>
      </section>
    </div>
  `;
}
```

Add these state fields to both `renderer/state.ts` and `scripts/fixtures/renderer-state-defaults.ts` in this task, adjacent to `wikiDocDetails`, and assert them in `scripts/smoke-renderer-state.ts`:

```ts
wikiLibraryLoading: false,
wikiDocLoadingPath: '',
wikiDocErrorByPath: {},
```

Remove KB ZIP and Markdown import entry points from the permanent explorer utilities in this task; Task 6 makes them data-add modes. Keep `renderWikiPendingChangeSetsPanel()`, `renderWikiSystemMaintenancePanel()`, folder actions, and multi-select controls in the compact explorer.

- [ ] **Step 5: Restore the last valid document instead of an arbitrary first row**

Change `selectedWikiDocForTab()` to resolve in this order: current valid selection, remembered per-layer selection, most recently updated valid row. The core replacement is:

```ts
const layer = tab === 'raw' ? 'raw' : 'wiki';
const candidates = visibleRows || (layer === 'raw' ? tree.filteredRawDocs() : tree.filteredPages());
const selected = tree.docByPath(state.wikiSelectedPath);
if (selected?.layer === layer && candidates.some((row) => row.path === selected.path)) return selected;
const fallback = library.preferredDocument(candidates, layer);
if (fallback) {
  state.wikiSelectedPath = fallback.path;
  library.rememberSelection(fallback.path, layer);
}
return fallback;
```

In `refreshWikiState()`, use the same `library.preferredDocument(state.wikiDocs, 'wiki')` fallback after deleted/invalid selections instead of `state.wikiDocs[0]`.

- [ ] **Step 6: Add geometry-preserving loading and document error states**

Wrap `refreshWikiState()` so it sets `state.wikiLibraryLoading=true` before the first async call, renders the workbench, and clears it in `finally`. At the top of each explorer renderer, use a fixed-row skeleton while loading and no rows exist:

```ts
function renderKnowledgeLibrarySkeleton() {
  return `<div class="wiki-library-skeleton" aria-busy="true" aria-label="Knowledge 목록 불러오는 중">${Array.from({ length: 8 }, (_, index) => `<span style="--skeleton-index:${index}"></span>`).join('')}</div>`;
}
```

In `loadWikiDocDetail()` record inline errors while preserving the current reader geometry:

```ts
async function loadWikiDocDetail(docPath) {
  const pathValue = String(docPath || '').trim();
  if (!pathValue || typeof knowledgeAppApi()?.wikiGetDoc !== 'function') return null;
  state.wikiDocLoadingPath = pathValue;
  state.wikiDocErrorByPath = { ...(state.wikiDocErrorByPath || {}), [pathValue]: '' };
  try {
    const detail = await knowledgeAppApi().wikiGetDoc({ path: pathValue });
    return cacheWikiDocDetail(detail);
  } catch (err) {
    state.wikiDocErrorByPath = { ...(state.wikiDocErrorByPath || {}), [pathValue]: String(err?.message || err) };
    throw err;
  } finally {
    if (state.wikiDocLoadingPath === pathValue) state.wikiDocLoadingPath = '';
  }
}
```

Before the normal document detail in `renderWikiDocDetail()`, render a `.wiki-reader-skeleton` when the selected detail is loading and no cached full body exists. When `state.wikiDocErrorByPath[path]` is non-empty, render an inline `.wiki-document-error` with `data-wiki-retry-document="<path>"` and `data-knowledge-open-document-list`; keep the explorer and command bar usable. The retry event clears that path's error, calls `loadWikiDocDetail(path)`, and re-renders in `finally`.

- [ ] **Step 7: Apply the compact 200px desktop geometry**

In `renderer/styles-v3/60-knowledge.css`, update the stage and explorer rules:

```css
.knowledge-stage-body {
  --wiki-explorer-width: 200px;
  display: grid;
  grid-template-columns: var(--wiki-explorer-width) minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

#view-knowledge .knowledge-sidebar {
  min-width: 0;
  overflow: hidden;
}

#view-knowledge .wiki-explorer-head {
  padding: 12px 10px 10px;
}

#view-knowledge .wiki-tree-page {
  min-height: 34px;
  padding-inline: 8px;
}

#view-knowledge .knowledge-detail,
#view-knowledge .knowledge-detail-host {
  min-width: 0;
  width: 100%;
}
```

Keep the existing dark slate tokens. Do not change global shell navigation width.

- [ ] **Step 8: Run the focused structural tests**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
npm.cmd run smoke:knowledge-wiki-ui
```

Expected: PASS with the single data-add header action and no old permanent Markdown-import action.

- [ ] **Step 9: Commit the library shell**

```powershell
git add scripts/smoke-knowledge-library-reader-ui.ts renderer/features/knowledge/view.ts renderer/features/knowledge/tree.ts renderer/features/knowledge/controller.ts renderer/state.ts scripts/fixtures/renderer-state-defaults.ts scripts/smoke-renderer-state.ts renderer/styles-v3/60-knowledge.css scripts/smoke-knowledge-wiki-ui.ts
git commit -m "feat(knowledge): build compact Wiki library shell"
```

---

### Task 3: Add search-result mode and keyboard navigation

**Files:**
- Modify: `renderer/features/knowledge/library.ts`
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `renderer/features/knowledge/tree.ts`
- Modify: `renderer/styles-v3/60-knowledge.css`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Modify: `scripts/smoke-knowledge-library-reader-ui.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Consumes: Task 1 `moveSearchSelection()` / `resetSearchSelection()`, current `tree.filteredPages()`, and rows containing title, path, summary/body, tags, and freshness metadata.
- Produces: `library.searchResultRows(rows, query) -> Array<{ row, title, path, snippet, tags }>` and `renderWikiSearchResults(rows)`; `ArrowUp`, `ArrowDown`, `Enter`, and `Escape` behavior on `#wikiDocSearch`.

- [ ] **Step 1: Add failing search-helper and DOM-contract tests**

Extend `scripts/smoke-renderer-knowledge.ts` with:

```ts
const results = library.searchResultRows([{
  layer: 'wiki',
  path: 'wiki/security/token.md',
  title: 'Token rotation',
  summary: 'Rotate credentials before expiry',
  tags: ['security']
}], 'rotate');
assert(results.length === 1, 'search rows should retain the matching Wiki');
assert(results[0].snippet.includes('Rotate credentials'), 'search result snippet missing');
assert(results[0].tags[0] === 'security', 'search result tags missing');
```

Extend `scripts/smoke-knowledge-library-reader-ui.ts` to require `role="listbox"`, `role="option"`, `aria-activedescendant`, `data-wiki-search-result`, and all four key names in `events.ts`.

- [ ] **Step 2: Run focused smokes and confirm failure**

Run:

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Expected: FAIL because `searchResultRows()` and the search result DOM do not exist.

- [ ] **Step 3: Implement normalized search view models**

Add this function inside `createKnowledgeLibrary()` and export it from the returned object:

```ts
function searchResultRows(rows, query) {
  const needle = String(query || '').trim().toLocaleLowerCase('ko');
  if (!needle) return [];
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const body = String(row.summary || row.body_markdown || row.body_text || '').replace(/\s+/g, ' ').trim();
    const lowerBody = body.toLocaleLowerCase('ko');
    const matchIndex = lowerBody.indexOf(needle);
    const start = Math.max(0, matchIndex < 0 ? 0 : matchIndex - 48);
    const snippet = body.slice(start, start + 150);
    return {
      row,
      title: String(row.title || row.path || ''),
      path: String(row.path || ''),
      snippet: `${start > 0 ? '…' : ''}${snippet}${start + 150 < body.length ? '…' : ''}`,
      tags: Array.isArray(row.tags) ? row.tags.slice(0, 3) : []
    };
  });
}
```

- [ ] **Step 4: Render search results in place of the tree**

Add `renderWikiSearchResults(rows)` to `view.ts` and call it from `renderWikiExplorer()` when `state.wikiDocSearch.trim()` is non-empty:

```ts
function renderWikiSearchResults(rows) {
  const results = library.searchResultRows(rows, state.wikiDocSearch);
  if (!results.length) {
    return '<div class="wiki-search-empty" role="status"><strong>검색 결과가 없습니다.</strong><span>검색어를 바꾸거나 Escape로 문서 트리로 돌아가세요.</span></div>';
  }
  return `
    <div class="wiki-search-results" role="listbox" aria-label="Wiki 검색 결과">
      ${results.map((result, index) => `
        <button
          type="button"
          id="wikiSearchResult-${index}"
          class="wiki-search-result ${index === state.wikiSearchActiveIndex ? 'active' : ''}"
          role="option"
          aria-selected="${index === state.wikiSearchActiveIndex ? 'true' : 'false'}"
          data-wiki-search-result="${escAttr(result.path)}"
        >
          <strong>${esc(result.title)}</strong>
          <span class="wiki-search-result-path">${esc(result.path)}</span>
          <span class="wiki-search-result-snippet">${esc(result.snippet)}</span>
          <span class="wiki-search-result-tags">${result.tags.map((tag) => `#${esc(tag)}`).join(' ')}</span>
          ${editor.renderFreshnessBadge(result.row, { compact: true })}
        </button>
      `).join('')}
    </div>
  `;
}
```

Set `aria-controls="knowledgeWikiSearchResults"`, `aria-activedescendant`, and `aria-expanded` on `#wikiDocSearch`; give the results wrapper `id="knowledgeWikiSearchResults"`.

- [ ] **Step 5: Implement the exact search keyboard contract**

In the delegated `keydown` handler, handle `#wikiDocSearch` before the existing Enter-submit branch:

```ts
if (event.target.id === 'wikiDocSearch' && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
  event.preventDefault();
  if (!state.wikiDocSearch) {
    state.wikiDocSearch = String(event.target.value || '').trim();
  }
  const results = library.searchResultRows(tree.filteredPages(), state.wikiDocSearch);
  library.moveSearchSelection(results, event.key === 'ArrowUp' ? -1 : 1);
  renderKnowledgeWorkbench();
  restoreKnowledgeInputFocus('wikiDocSearch', { preserveSelection: true });
  return;
}
if (event.target.id === 'wikiDocSearch' && event.key === 'Escape' && state.wikiDocSearch) {
  event.preventDefault();
  state.wikiDocSearch = '';
  state.wikiDocSearchDraft = '';
  library.resetSearchSelection();
  renderKnowledgeWorkbench();
  restoreKnowledgeInputFocus('wikiDocSearch');
  return;
}
if (event.target.id === 'wikiDocSearch' && event.key === 'Enter') {
  if (event.isComposing || Number(event.keyCode) === 229) return;
  event.preventDefault();
  state.wikiDocSearchDraft = event.target.value || '';
  state.wikiDocSearch = state.wikiDocSearchDraft.trim();
  const results = library.searchResultRows(tree.filteredPages(), state.wikiDocSearch);
  const index = state.wikiSearchActiveIndex >= 0 ? state.wikiSearchActiveIndex : 0;
  const target = results[index]?.row;
  if (target?.path) {
    state.wikiSelectedPath = target.path;
    library.rememberSelection(target.path, 'wiki');
    if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
    void loadWikiDocDetail(target.path).finally(() => renderKnowledgeWorkbench());
  } else {
    renderKnowledgeWorkbench();
  }
  return;
}
```

Expose the existing `restoreInputFocusAfterRender` helper from the `createKnowledgeView()` return object as `restoreInputFocus`. Pass it through `index.ts` event actions as `restoreInputFocus: view.restoreInputFocus`, and destructure it in `bindKnowledgeEvents()` as `restoreKnowledgeInputFocus`. Keep the existing `refreshInputFocus` action for folder-draft autofocus.

Handle click on `[data-wiki-search-result]` through the same selection/load path as `[data-wiki-select-doc]` while keeping the applied query and result scroll position.

- [ ] **Step 6: Style the result list and visible keyboard state**

Add scoped styles:

```css
#view-knowledge .wiki-search-results {
  display: grid;
  gap: 4px;
  overflow: auto;
  padding: 6px;
}

#view-knowledge .wiki-search-result {
  display: grid;
  gap: 3px;
  width: 100%;
  padding: 9px;
  text-align: left;
  background: transparent;
  border: 1px solid transparent;
}

#view-knowledge .wiki-search-result.active,
#view-knowledge .wiki-search-result:focus-visible {
  border-color: var(--accent);
  background: var(--accent-soft);
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
```

- [ ] **Step 7: Run search regression tests**

Run:

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Expected: PASS; Enter composition protection remains and no double-click contract is introduced.

- [ ] **Step 8: Commit search-result mode**

```powershell
git add renderer/features/knowledge/library.ts renderer/features/knowledge/view.ts renderer/features/knowledge/events.ts renderer/features/knowledge/tree.ts renderer/styles-v3/60-knowledge.css scripts/smoke-renderer-knowledge.ts scripts/smoke-knowledge-library-reader-ui.ts scripts/smoke-knowledge-wiki-ui.ts
git commit -m "feat(knowledge): add keyboard Wiki search results"
```

---

### Task 4: Build the dominant reader/editor and one document-info drawer

**Files:**
- Modify: `renderer/state.ts`
- Modify: `renderer/features/knowledge/layout.ts`
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `renderer/features/knowledge/editor.ts`
- Modify: `renderer/features/knowledge/index.ts`
- Modify: `renderer/styles-v3/60-knowledge.css`
- Modify: `renderer/styles-v3/80-markdown.css`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Modify: `scripts/fixtures/renderer-state-defaults.ts`
- Modify: `scripts/smoke-renderer-state.ts`
- Modify: `scripts/smoke-knowledge-library-reader-ui.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- Consumes: Task 1 `library.rememberReaderScroll()` / `readerScrollFor()`, existing context/lint/outline renderers, editor save/cancel, dirty-navigation confirmation, and change-set review.
- Produces: `layout.toggleDocumentInfo(open?)`, `layout.closeOverlays()`, `renderWikiDocumentInfoDrawer(doc)`, and reader/editor surfaces sharing `.wiki-document-canvas`.

- [ ] **Step 1: Make the smokes require a single drawer and dark Markdown tables**

Replace the old source/outline drawer assertions in `scripts/smoke-renderer-knowledge.ts`, `scripts/smoke-knowledge-wiki-ui.ts`, and `scripts/smoke-renderer-architecture.ts` with:

```ts
assert(layoutMembers.includes('toggleDocumentInfo'), 'single document-info toggle missing');
assert(layoutMembers.includes('closeOverlays'), 'overlay close API missing');
assert(viewText.includes('renderWikiDocumentInfoDrawer'), 'document-info drawer renderer missing');
assert(!viewText.includes('renderWikiSourceDrawer'), 'legacy Source drawer must be removed');
assert(!viewText.includes('renderWikiOutlineDrawer'), 'legacy outline drawer must be removed');
assert(knowledgeStylesText.includes('.wiki-page-markdown-section .markdown-viewer td'), 'Wiki table body override missing');
assert(knowledgeStylesText.includes('background: var(--surface-muted)'), 'Wiki table body must use a dark surface');
```

Extend `scripts/smoke-knowledge-library-reader-ui.ts` to require `data-wiki-toggle-document-info`, `role="complementary"`, `aria-label="문서 정보"`, `.wiki-editor-sticky-actions`, `max-width: 860px`, `font-size: 17px`, and `line-height: 1.7`.

- [ ] **Step 2: Run focused tests and confirm failure**

Run:

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:renderer-architecture
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Expected: FAIL on the legacy two-drawer API and missing reader typography contract.

- [ ] **Step 3: Replace the layout drawer API**

In `renderer/features/knowledge/layout.ts`, remove `toggleSourceDrawer`, `toggleOutlineDrawer`, and `closeDrawers`; add:

```ts
function toggleDocumentInfo(open = !state.wikiDocumentInfoDrawerOpen) {
  state.wikiDocumentInfoDrawerOpen = Boolean(open);
  return state.wikiDocumentInfoDrawerOpen;
}

function closeOverlays() {
  state.wikiDocumentInfoDrawerOpen = false;
  state.wikiExplorerDrawerOpen = false;
}
```

`hydrate()` must set both overlay booleans to `false`. Update the returned exact keys and the layout tests.

Remove `wikiSourceDrawerOpen` and `wikiOutlineDrawerOpen` from `renderer/state.ts` and `scripts/fixtures/renderer-state-defaults.ts` in this task, and update `scripts/smoke-renderer-state.ts` to require that the legacy fields are absent. This keeps Tasks 1-3 independently buildable while making the state migration atomic with the layout/event replacement.

- [ ] **Step 4: Consolidate context, outline, revision metadata, and lint in one drawer**

Replace `renderWikiSourceDrawer()` and `renderWikiOutlineDrawer()` with:

```ts
function wikiDocumentHeadings(doc) {
  return String(doc?.body_markdown || '')
    .split(/\r?\n/)
    .map((line) => line.match(/^(#{1,4})\s+(.+)$/))
    .filter(Boolean)
    .map((match) => ({ depth: match[1].length, label: match[2].replace(/\s+#+\s*$/, '').trim() }));
}

function renderWikiDocumentInfoDrawer(doc) {
  if (!state.wikiDocumentInfoDrawerOpen) return '';
  const headings = wikiDocumentHeadings(doc);
  return `
    <div class="wiki-drawer-layer is-open" data-wiki-drawer-layer="document-info">
      <button type="button" class="wiki-drawer-backdrop" data-wiki-close-overlays aria-label="문서 정보 닫기"></button>
      <aside class="wiki-context-drawer wiki-document-info-drawer" role="complementary" aria-label="문서 정보">
        <header class="wiki-context-drawer-head">
          <div><p class="eyebrow">DOCUMENT</p><h3>문서 정보</h3></div>
          <button type="button" class="secondary slim-btn" data-wiki-close-overlays>닫기</button>
        </header>
        ${renderWikiDocContextPanel(doc)}
        <section class="wiki-context-section">
          <div class="wiki-context-section-head"><strong>문서 위치</strong></div>
          <dl class="wiki-inspector-meta">
            <div><dt>Path</dt><dd>${esc(doc.path || '')}</dd></div>
            <div><dt>Revision</dt><dd>${esc(String(doc.revision || 1))}</dd></div>
          </dl>
        </section>
        <section class="wiki-context-section">
          <div class="wiki-context-section-head"><strong>목차</strong><span>${esc(String(headings.length))}</span></div>
          <nav class="wiki-outline-list" aria-label="Wiki 문서 목차">
            ${headings.map((heading, index) => `<button type="button" class="wiki-outline-link depth-${escAttr(String(heading.depth))}" data-wiki-scroll-heading="${escAttr(String(index))}">${esc(heading.label)}</button>`).join('') || '<p class="empty-note">표시할 제목이 없습니다.</p>'}
          </nav>
        </section>
        ${renderWikiLintPanel(doc)}
      </aside>
    </div>
  `;
}
```

Use a non-modal complementary region, not `aria-modal="true"`. The backdrop closes the drawer without disabling the reader.

- [ ] **Step 5: Simplify the reader command surface and preserve stale warnings**

In `renderWikiReadDetail()`, render only the primary `편집` and `문서 정보` buttons beside freshness/management badges. Keep AI edit, move, delete, new Wiki, and lint under the existing management disclosure. Replace the old source/outline calls with:

```ts
<button type="button" class="secondary" data-wiki-toggle-document-info aria-expanded="${state.wikiDocumentInfoDrawerOpen ? 'true' : 'false'}">문서 정보</button>
```

Keep the stale Source banner and `변경 검토` action directly below the header. Append `${renderWikiDocumentInfoDrawer(doc)}` once at the end of the reader card.

- [ ] **Step 6: Restore reader scroll after render and record it during reading**

After `setKnowledgeDetailHtml()` renders Markdown hosts, schedule:

```ts
const reader = detail.querySelector('.wiki-page-detail-layout');
const path = String(detail.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || '');
if (reader && path) {
  requestAnimationFrame(() => {
    reader.scrollTop = library.readerScrollFor(path);
  });
}
```

Add a capturing scroll listener in `events.ts`:

```ts
host.addEventListener('scroll', (event) => {
  const reader = event.target.closest?.('.wiki-page-detail-layout');
  if (!reader) return;
  const path = reader.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || state.wikiSelectedPath;
  library.rememberReaderScroll(path, reader.scrollTop);
}, true);
```

On all document/result/Source selections, call `library.rememberSelection(path, layer)` before rendering.

- [ ] **Step 7: Make reader and editor share the wide canvas**

Add `.wiki-document-canvas` to both read and edit root articles. In edit mode, keep title/tags/management fields above the Markdown textarea, move path/type/category/order into the management disclosure, and wrap save/cancel in:

```ts
<div class="wiki-editor-sticky-actions">
  <button type="button" data-wiki-save-doc="${escAttr(currentPath)}">저장</button>
  <button type="button" class="secondary" data-wiki-cancel-edit="${escAttr(currentPath)}">취소</button>
</div>
```

Do not change `confirmNavigation()`, editor baseline keys, expected revision payloads, or conflict handling.

- [ ] **Step 8: Apply reader typography and dark Markdown component overrides**

Use these scoped rules in `renderer/styles-v3/60-knowledge.css`:

```css
#view-knowledge .wiki-page-main {
  width: 100%;
  min-width: 0;
}

#view-knowledge .wiki-reader-content,
#view-knowledge .wiki-document-canvas .knowledge-editor-form {
  width: min(860px, calc(100% - 48px));
  margin-inline: auto;
}

#view-knowledge .wiki-page-title-block h2 {
  font-size: clamp(28px, 2.4vw, 32px);
  line-height: 1.2;
}

#view-knowledge .wiki-page-markdown-section .markdown-document {
  max-width: 860px;
  font-size: 17px;
  line-height: 1.7;
}

#view-knowledge .wiki-page-markdown-section .markdown-viewer th {
  background: var(--surface-dark-soft);
  color: var(--text-main);
}

#view-knowledge .wiki-page-markdown-section .markdown-viewer td {
  background: var(--surface-muted);
  color: var(--text);
  border-color: var(--line);
}

#view-knowledge .wiki-editor-sticky-actions {
  position: sticky;
  bottom: 0;
  z-index: 4;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 0;
  background: linear-gradient(180deg, transparent, var(--surface) 32%);
}
```

In `renderer/styles-v3/80-markdown.css`, ensure the shared `.markdown-table-wrap`, code shell, blockquote, and inline-code rules do not set white backgrounds. Knowledge-specific overrides stay in `60-knowledge.css` to avoid changing Chat rendering.

- [ ] **Step 9: Wire drawer Escape and focus restoration**

Replace old event selectors with `[data-wiki-toggle-document-info]` and `[data-wiki-close-overlays]`. On open, focus the drawer close button on the next animation frame. On Escape or close, render and restore focus to `[data-wiki-toggle-document-info]`. Keep the outline heading-scroll action and close only the document-info drawer after scrolling.

- [ ] **Step 10: Run reader/editor regressions**

Run:

```powershell
npm.cmd run smoke:renderer-state
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:markdown-security
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Expected: PASS; source freshness, conflict, editor draft, and Markdown sanitization assertions remain intact.

- [ ] **Step 11: Commit reader and document info**

```powershell
git add renderer/features/knowledge/layout.ts renderer/features/knowledge/view.ts renderer/features/knowledge/events.ts renderer/features/knowledge/editor.ts renderer/features/knowledge/index.ts renderer/styles-v3/60-knowledge.css renderer/styles-v3/80-markdown.css scripts/smoke-renderer-knowledge.ts scripts/smoke-knowledge-library-reader-ui.ts scripts/smoke-knowledge-wiki-ui.ts scripts/smoke-renderer-architecture.ts
git commit -m "feat(knowledge): expand Wiki reader and document info"
```

---

### Task 5: Implement 1180px explorer drawers and 760px pane navigation

**Files:**
- Modify: `renderer/features/knowledge/layout.ts`
- Modify: `renderer/features/knowledge/editor.ts`
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `renderer/styles-v3/60-knowledge.css`
- Modify: `renderer/styles-v3/90-responsive.css`
- Modify: `scripts/smoke-knowledge-library-reader-ui.ts`
- Modify: `scripts/smoke-cross-surface-ui.ts`
- Modify: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Consumes: `state.wikiExplorerDrawerOpen`, existing `state.knowledgeMobilePane`, Task 1 session/scroll state, and command-bar `[data-knowledge-open-document-list]`.
- Produces: `layout.toggleExplorerDrawer(open?)`, `editor.isExplorerDrawerMode()`, stack mode at 760px, and responsive DOM state via `data-explorer-drawer` / `data-mobile-pane`.

- [ ] **Step 1: Add failing breakpoint and geometry assertions**

Extend `scripts/smoke-knowledge-library-reader-ui.ts`:

```ts
const responsive = read('renderer/styles-v3/90-responsive.css');
assert(responsive.includes('@media (max-width: 1179px)'), '1180px explorer breakpoint missing');
assert(responsive.includes('@media (max-width: 760px)'), '760px pane breakpoint missing');
assert(responsive.includes("[data-explorer-drawer='open']"), 'responsive explorer open state missing');
assert(view.includes('data-explorer-drawer'), 'stage explorer state missing');
assert(view.includes('data-mobile-pane'), 'mobile list/detail state missing');
```

Extend `scripts/smoke-cross-surface-ui.ts` Knowledge snapshots to collect `.knowledge-sidebar`, `.knowledge-detail`, and `.wiki-reader-content` rectangles, then assert:

```ts
if (viewCase.key === 'knowledge' && viewport.width === 1440) {
  assert(snapshot.sidebarRect.width >= 180 && snapshot.sidebarRect.width <= 280, 'desktop Wiki explorer width drifted');
  assert(snapshot.detailRect.width >= snapshot.surfaceRect.width * 0.75, 'desktop reader lost dominant width');
}
if (viewCase.key === 'knowledge' && viewport.width === 1024) {
  assert(snapshot.detailRect.width >= snapshot.surfaceRect.width * 0.9, '1024px reader should own the stage');
}
```

- [ ] **Step 2: Run the structural smoke and confirm failure**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Expected: FAIL because the 1179px drawer state does not exist.

- [ ] **Step 3: Separate overlay mode from mobile stack mode**

In `editor.ts`, keep `isStackMode()` but change it to `matchMedia('(max-width: 760px)')`. Add:

```ts
function isExplorerDrawerMode() {
  return Boolean(globalThis.matchMedia?.('(max-width: 1179px)').matches);
}
```

Export it from the editor return object. In `layout.ts`, add:

```ts
function toggleExplorerDrawer(open = !state.wikiExplorerDrawerOpen) {
  state.wikiExplorerDrawerOpen = Boolean(open);
  return state.wikiExplorerDrawerOpen;
}
```

Pass `isExplorerDrawerMode` through `index.ts` as the exact event action `isExplorerDrawerMode: editor.isExplorerDrawerMode`; destructure it in `bindKnowledgeEvents()` as `isKnowledgeExplorerDrawerMode` and use it in the document-list click handler.

- [ ] **Step 4: Synchronize responsive DOM and document-list controls**

In `syncWikiLayout()`:

```ts
const overlayMode = editor.isExplorerDrawerMode();
stageBody.dataset.explorerDrawer = overlayMode && state.wikiExplorerDrawerOpen ? 'open' : 'closed';
const listButton = document.querySelector('[data-knowledge-open-document-list]');
if (listButton) {
  listButton.hidden = !overlayMode && !state.wikiExplorerCollapsed;
  listButton.setAttribute('aria-expanded', state.wikiExplorerDrawerOpen ? 'true' : 'false');
}
```

Clicking `[data-knowledge-open-document-list]` opens the explorer overlay at 761-1179px and sets `knowledgeMobilePane='list'` at 760px and below. Selecting a document closes the overlay; at mobile widths it sets the pane to `detail`. Escape closes the explorer overlay before clearing search.

Use these exact delegated branches:

```ts
const openListButton = event.target.closest('[data-knowledge-open-document-list]');
if (openListButton) {
  if (isKnowledgeStackMode()) setKnowledgeMobilePane('list');
  else if (isKnowledgeExplorerDrawerMode()) layout.toggleExplorerDrawer?.(true);
  renderKnowledgeWorkbench();
  resizeHost.requestAnimationFrame?.(() => host.querySelector('.knowledge-sidebar button, .knowledge-sidebar input')?.focus());
  return;
}
const closeListButton = event.target.closest('[data-wiki-close-explorer-drawer]');
if (closeListButton) {
  layout.toggleExplorerDrawer?.(false);
  renderKnowledgeWorkbench();
  resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
  return;
}
```

- [ ] **Step 5: Replace the old intermediate stack CSS**

In `renderer/styles-v3/90-responsive.css`, remove the 981-1080 Knowledge list/detail split and add:

```css
@media (max-width: 1179px) {
  #view-knowledge .knowledge-stage-body {
    grid-template-columns: minmax(0, 1fr);
    position: relative;
  }

  #view-knowledge .knowledge-sidebar {
    position: absolute;
    inset: 0 auto 0 0;
    z-index: 18;
    width: min(320px, 86vw);
    transform: translateX(-104%);
    transition: transform 160ms ease;
    box-shadow: var(--shadow-md);
  }

  #view-knowledge .wiki-explorer-drawer-backdrop {
    display: none;
    position: absolute;
    inset: 0;
    z-index: 17;
    border: 0;
    border-radius: 0;
    background: rgba(4, 8, 13, 0.64);
  }

  #view-knowledge .knowledge-stage-body[data-explorer-drawer='open'] .knowledge-sidebar {
    transform: translateX(0);
  }

  #view-knowledge .knowledge-stage-body[data-explorer-drawer='open'] .wiki-explorer-drawer-backdrop {
    display: block;
  }

  #view-knowledge .wiki-explorer-resizer {
    display: none;
  }
}

@media (max-width: 760px) {
  #view-knowledge .knowledge-stage-body[data-mobile-pane='list'] .knowledge-sidebar {
    position: relative;
    inset: auto;
    width: 100%;
    transform: none;
    box-shadow: none;
  }

  #view-knowledge .knowledge-stage-body[data-mobile-pane='list'] .knowledge-detail,
  #view-knowledge .knowledge-stage-body[data-mobile-pane='detail'] .knowledge-sidebar {
    display: none;
  }

  #view-knowledge .wiki-reader-content,
  #view-knowledge .wiki-document-canvas .knowledge-editor-form {
    width: min(100%, calc(100% - 24px));
  }
}

@media (prefers-reduced-motion: reduce) {
  #view-knowledge .knowledge-sidebar,
  #view-knowledge .wiki-drawer-layer {
    transition: none;
  }
}
```

Add a drawer backdrop associated with the explorer at intermediate widths, but do not mark the explorer as modal.

- [ ] **Step 6: Preserve state across resize and pane switches**

The resize handler must call `syncWikiLayout()` without resetting `wikiSelectedPath`, `wikiDocSearch`, `wikiSearchActiveIndex`, `wikiReaderScrollByPath`, or list scroll. Reuse `tree.captureKnowledgeListScroll()` / `restoreKnowledgeListScroll()` around any render caused by viewport state. Add lifecycle smoke assertions that a selected path remains selected after CDP resize 1440→1024→760→1440.

- [ ] **Step 7: Run responsive and lifecycle verification**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

When a local Electron instance is available, also run:

```powershell
npm.cmd run build
$env:SLATE_UI_CAPTURE_DIR='output/knowledge-reader-responsive-task5'
node build/scripts/smoke-cross-surface-ui.js
```

Expected: PASS at 1440x900, 1024x800, and 760x900 with no document-level horizontal overflow.

- [ ] **Step 8: Commit responsive library navigation**

```powershell
git add renderer/features/knowledge/layout.ts renderer/features/knowledge/editor.ts renderer/features/knowledge/view.ts renderer/features/knowledge/events.ts renderer/styles-v3/60-knowledge.css renderer/styles-v3/90-responsive.css scripts/smoke-knowledge-library-reader-ui.ts scripts/smoke-cross-surface-ui.ts scripts/smoke-knowledge-kb-lifecycle-ui.ts
git commit -m "feat(knowledge): add responsive library navigation"
```

---

### Task 6: Add the five-entry data-add state machine and workspace

**Files:**
- Create: `renderer/features/knowledge/add-data.ts`
- Create: `scripts/smoke-knowledge-add-data-flow-ui.ts`
- Modify: `renderer/features/knowledge/index.ts`
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `renderer/styles-v3/60-knowledge.css`
- Modify: `renderer/styles-v3/90-responsive.css`

**Interfaces:**
- Consumes: lazy `state.knowledgeAddData`, `slugifyClient`, raw rows for duplicate checks, browser file objects exposing `name` and `text()`, and rendering escapes.
- Produces: `createKnowledgeAddData({ state, esc, escAttr, slugifyClient })` with `open(mode?)`, `close()`, `setMode(mode)`, `readFiles(files)`, `setPasteDraft(input)`, `reviewRows(existingSources)`, `setCandidateIncluded(id, included)`, `goTo(step)`, `back()`, `markProgress(input)`, `markResult(input)`, `active()`, and `renderWorkspace(context)`.

- [ ] **Step 1: Create failing module and state-machine smoke tests**

Create `scripts/smoke-knowledge-add-data-flow-ui.ts` with this executable core:

```ts
/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const { createKnowledgeAddData } = loadRendererModule(
    path.join(__dirname, '..', '..', 'renderer', 'features', 'knowledge', 'add-data.ts')
  );
  const state = { knowledgeAddData: null };
  const flow = createKnowledgeAddData({
    state,
    esc: String,
    escAttr: String,
    slugifyClient: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  });
  flow.open();
  assert(flow.active().step === 'select', 'data-add should open at selection');
  assert(flow.active().mode === 'files', 'supported file input should be first');
  const candidates = await flow.readFiles([
    { name: 'Guide.md', text: async () => '# Guide\nready' },
    { name: 'binary.exe', text: async () => 'blocked' },
    { name: 'empty.txt', text: async () => '' }
  ]);
  assert(candidates[0].status === 'ready', 'Markdown file should be ready');
  assert(candidates[1].status === 'unsupported', 'unsupported file should be blocked');
  assert(candidates[2].status === 'empty', 'empty text file should be blocked');
  const review = flow.reviewRows([{ layer: 'raw', path: 'raw/guide.md', title: 'Guide' }]);
  assert(review[0].status === 'duplicate', 'existing Source duplicate should be shown');
  flow.setMode('paste');
  flow.setPasteDraft({ title: 'Pasted note', bodyMarkdown: 'body', tags: ['note'] });
  assert(flow.reviewRows([])[0].title === 'Pasted note', 'paste candidate missing');
  console.log(JSON.stringify({ ok: true, suite: 'knowledge-add-data-flow-ui' }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
```

Add the module contract to renderer knowledge/architecture smokes.

- [ ] **Step 2: Run the smoke and confirm failure**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-add-data-flow-ui.js
```

Expected: FAIL because `add-data.ts` does not exist.

- [ ] **Step 3: Implement the lazy flow model and five fixed modes**

Create `renderer/features/knowledge/add-data.ts` with:

```ts
const ADD_DATA_MODES = Object.freeze(['files', 'paste', 'markdown_folder', 'kb_zip', 'blank_wiki']);
const ADD_DATA_STEPS = Object.freeze(['select', 'review', 'organize', 'wiki_review', 'progress', 'result']);
const SUPPORTED_TEXT_FILE_RE = /\.(?:md|markdown|txt)$/i;

function createKnowledgeAddData(dependencies: any = {}) {
  const { state = {}, esc = String, escAttr = String, slugifyClient = String } = dependencies;

  function initialState(mode = 'files') {
    return {
      open: true,
      step: 'select',
      mode: ADD_DATA_MODES.includes(mode) ? mode : 'files',
      candidates: [],
      paste: { title: '', bodyMarkdown: '', tags: [] },
      organization: 'wiki_draft',
      grouping: 'per_source',
      combinedTitle: '',
      changeSetIds: [],
      changeSetResults: {},
      resultPaths: [],
      error: '',
      busy: false,
      returnFocusSelector: '[data-knowledge-add-data]'
    };
  }

  function active() {
    if (!state.knowledgeAddData) state.knowledgeAddData = initialState();
    return state.knowledgeAddData;
  }

  function open(mode = 'files') {
    const current = state.knowledgeAddData;
    state.knowledgeAddData = current?.candidates?.length
      ? { ...current, open: true }
      : initialState(mode);
    return state.knowledgeAddData;
  }

  function close() {
    active().open = false;
    return active();
  }

  function setMode(mode) {
    if (!ADD_DATA_MODES.includes(mode)) throw new Error(`unsupported_add_data_mode:${mode}`);
    active().mode = mode;
    active().step = 'select';
    active().error = '';
    return active();
  }

  async function readFiles(files) {
    const rows = await Promise.all(Array.from(files || []).map(async (file, index) => {
      const name = String(file?.name || `file-${index + 1}`);
      if (!SUPPORTED_TEXT_FILE_RE.test(name)) {
        return { id: `file-${index}`, name, title: name, bodyMarkdown: '', tags: [], included: false, status: 'unsupported' };
      }
      const bodyMarkdown = String(await file.text());
      return {
        id: `file-${index}-${name}`,
        name,
        title: name.replace(SUPPORTED_TEXT_FILE_RE, ''),
        bodyMarkdown,
        tags: [],
        included: Boolean(bodyMarkdown.trim()),
        status: bodyMarkdown.trim() ? 'ready' : 'empty'
      };
    }));
    active().candidates = rows;
    active().mode = 'files';
    return rows;
  }

  function setPasteDraft(input) {
    active().paste = {
      title: String(input?.title || ''),
      bodyMarkdown: String(input?.bodyMarkdown || ''),
      tags: Array.isArray(input?.tags) ? input.tags : []
    };
    return active().paste;
  }

  function reviewRows(existingSources) {
    const candidates = active().mode === 'paste'
      ? [{ id: 'paste', name: active().paste.title, ...active().paste, included: true, status: active().paste.bodyMarkdown.trim() ? 'ready' : 'empty' }]
      : active().candidates;
    return candidates.map((candidate) => {
      if (!['ready', 'duplicate'].includes(candidate.status)) return candidate;
      const slug = slugifyClient(candidate.title || candidate.name || 'source');
      const duplicate = (Array.isArray(existingSources) ? existingSources : []).find((row) => {
        const titleMatch = String(row.title || '').trim().toLocaleLowerCase('ko') === String(candidate.title || '').trim().toLocaleLowerCase('ko');
        return titleMatch || String(row.path || '') === `raw/${slug}.md`;
      });
      return duplicate ? { ...candidate, included: false, status: 'duplicate', duplicatePath: duplicate.path } : candidate;
    });
  }

  function setCandidateIncluded(id, included) {
    active().candidates = active().candidates.map((row) => row.id === id ? { ...row, included: Boolean(included) } : row);
    return active().candidates;
  }

  function goTo(step) {
    if (!ADD_DATA_STEPS.includes(step)) throw new Error(`unsupported_add_data_step:${step}`);
    active().step = step;
    active().error = '';
    return active();
  }

  function back() {
    const order = ['select', 'review', 'organize', 'wiki_review'];
    const index = Math.max(0, order.indexOf(active().step));
    return goTo(order[Math.max(0, index - 1)]);
  }

  function markProgress(input = {}) {
    active().step = 'progress';
    active().busy = true;
    active().error = String(input.error || '');
    return active();
  }

  function markResult(input = {}) {
    active().step = 'result';
    active().busy = false;
    active().resultPaths = Array.isArray(input.paths) ? input.paths.filter(Boolean) : [];
    active().error = String(input.error || '');
    return active();
  }

  function setOrganization(value) {
    active().organization = value === 'source_only' ? 'source_only' : 'wiki_draft';
    return active().organization;
  }

  function setGrouping(value) {
    active().grouping = value === 'combined' ? 'combined' : 'per_source';
    return active().grouping;
  }

  function setCombinedTitle(value) {
    active().combinedTitle = String(value || '').trim();
    return active().combinedTitle;
  }

  function rememberChangeSetResult(id, status, paths = []) {
    const key = String(id || '').trim();
    if (!key) return active().changeSetResults;
    active().changeSetResults = {
      ...(active().changeSetResults || {}),
      [key]: { status: String(status || ''), paths: Array.isArray(paths) ? paths.filter(Boolean) : [] }
    };
    return active().changeSetResults;
  }

  return {
    open,
    close,
    setMode,
    readFiles,
    setPasteDraft,
    reviewRows,
    setCandidateIncluded,
    goTo,
    back,
    markProgress,
    markResult,
    setOrganization,
    setGrouping,
    setCombinedTitle,
    rememberChangeSetResult,
    active,
    renderWorkspace
  };
}

module.exports = { createKnowledgeAddData };
```

Define `renderWorkspace(context)` in the same file in Step 4 before returning it.

- [ ] **Step 4: Render selection, review, organization, progress, and result states**

Implement `renderWorkspace({ existingSources, importStatusHtml, kbStatusHtml, reviewHtml })` with a dialog root and step indicator:

```ts
function renderWorkspace(context: any = {}) {
  const flow = active();
  if (!flow.open) return '';
  const labels = ['자료 선택', 'Source 확인', '정리 방식', 'Wiki 검토'];
  return `
    <div class="knowledge-add-data-layer" data-knowledge-add-data-layer>
      <button type="button" class="knowledge-add-data-backdrop" data-knowledge-close-add-data aria-label="데이터 추가 닫기"></button>
      <section class="knowledge-add-data-workspace" role="dialog" aria-modal="true" aria-labelledby="knowledgeAddDataTitle">
        <header class="knowledge-add-data-head">
          <div><p class="eyebrow">KNOWLEDGE</p><h2 id="knowledgeAddDataTitle">데이터 추가</h2></div>
          <button type="button" class="secondary" data-knowledge-close-add-data>닫기</button>
        </header>
        <ol class="knowledge-add-data-steps" aria-label="데이터 추가 진행 단계">
          ${labels.map((label, index) => `<li class="${index === ['select', 'review', 'organize', 'wiki_review'].indexOf(flow.step) ? 'active' : ''}">${index + 1}. ${label}</li>`).join('')}
        </ol>
        <div class="knowledge-add-data-body">${renderStepBody(flow, context)}</div>
        ${renderStepActions(flow)}
      </section>
    </div>
  `;
}
```

Use these concrete render helpers above `renderWorkspace()`:

```ts
function renderModeButton(mode, label, description) {
  const selected = active().mode === mode;
  return `<button type="button" class="knowledge-add-data-mode ${selected ? 'active' : ''}" data-knowledge-add-data-mode="${escAttr(mode)}" aria-pressed="${selected ? 'true' : 'false'}"><strong>${esc(label)}</strong><span>${esc(description)}</span></button>`;
}

function renderCandidateRows(context) {
  const rows = reviewRows(context.existingSources || []);
  return rows.map((row) => `
    <article class="knowledge-add-data-candidate status-${escAttr(row.status)}">
      <label>
        <input type="checkbox" data-knowledge-add-data-candidate="${escAttr(row.id)}" ${row.included ? 'checked' : ''} ${row.status === 'ready' ? '' : 'disabled'} />
        <strong>${esc(row.title || row.name)}</strong>
      </label>
      <span>${esc(row.status === 'ready' ? '저장 가능' : row.status === 'duplicate' ? `중복 가능성 · ${row.duplicatePath || ''}` : row.status === 'unsupported' ? '지원하지 않는 형식' : '빈 본문')}</span>
      ${row.bodyMarkdown ? `<p>${esc(row.bodyMarkdown.replace(/\s+/g, ' ').slice(0, 180))}</p>` : ''}
    </article>
  `).join('') || '<p class="empty-note">확인할 자료가 없습니다.</p>';
}

function renderStepBody(flow, context) {
  if (flow.step === 'select') {
    return `
      <div class="knowledge-add-data-mode-grid">
        ${renderModeButton('files', '텍스트 파일', '.md, .markdown, .txt')}
        ${renderModeButton('paste', '붙여넣기', '텍스트 또는 Markdown')}
        ${renderModeButton('markdown_folder', 'Markdown 폴더', '폴더 구조와 링크 보존')}
        ${renderModeButton('kb_zip', 'KB ZIP', '기존 Knowledge 백업 복원')}
        ${renderModeButton('blank_wiki', '빈 Wiki', '새 Wiki 직접 작성')}
      </div>
      ${flow.mode === 'files' ? '<label class="knowledge-add-data-dropzone">파일 선택<input type="file" data-knowledge-add-data-files accept=".md,.markdown,.txt" multiple /></label>' : ''}
      ${flow.mode === 'paste' ? `<div class="knowledge-add-data-paste"><label class="field"><span>제목</span><input data-knowledge-add-data-paste-title value="${escAttr(flow.paste.title)}" /></label><label class="field"><span>태그</span><input data-knowledge-add-data-paste-tags value="${escAttr(flow.paste.tags.join(', '))}" /></label><label class="field"><span>본문</span><textarea data-knowledge-add-data-paste-body>${esc(flow.paste.bodyMarkdown)}</textarea></label></div>` : ''}
      ${flow.mode === 'markdown_folder' ? `<div class="knowledge-add-data-import-entry"><button type="button" data-wiki-import-pick-folder>Markdown 폴더 선택</button><code>${esc(state.wikiImportFolderPath || '선택되지 않음')}</code><label class="field"><span>저장 위치</span><select id="wikiImportTargetMode"><option value="folder_name" ${state.wikiImportTargetMode === 'folder_name' ? 'selected' : ''}>폴더 이름 사용</option><option value="custom" ${state.wikiImportTargetMode === 'custom' ? 'selected' : ''}>직접 지정</option></select></label>${state.wikiImportTargetMode === 'custom' ? `<label class="field"><span>Wiki path</span><input id="wikiImportTargetPath" value="${escAttr(state.wikiImportTargetPath || '')}" placeholder="wiki/imports" /></label>` : ''}<label class="field"><span>충돌 처리</span><select id="wikiImportConflictPolicy"><option value="skip" ${state.wikiImportConflictPolicy === 'skip' ? 'selected' : ''}>건너뛰기</option><option value="overwrite" ${state.wikiImportConflictPolicy === 'overwrite' ? 'selected' : ''}>덮어쓰기</option><option value="rename" ${state.wikiImportConflictPolicy === 'rename' ? 'selected' : ''}>이름 변경</option></select></label>${context.importStatusHtml || ''}</div>` : ''}
      ${flow.mode === 'kb_zip' ? `<div class="knowledge-add-data-import-entry"><p>현재 KB ZIP의 raw Source와 Wiki를 기존 충돌 정책으로 복원합니다.</p>${context.kbStatusHtml || ''}</div>` : ''}
      ${flow.mode === 'blank_wiki' ? '<p class="panel-copy">데이터 저장 없이 넓은 Wiki 편집기를 엽니다.</p>' : ''}
    `;
  }
  if (flow.step === 'review') return `<div class="knowledge-add-data-candidates">${renderCandidateRows(context)}</div>`;
  if (flow.step === 'organize') {
    return `<fieldset class="knowledge-add-data-organization"><legend>정리 방식</legend><label><input type="radio" name="knowledgeAddDataOrganization" value="source_only" data-knowledge-add-data-organization ${flow.organization === 'source_only' ? 'checked' : ''} />Source만 보관</label><label><input type="radio" name="knowledgeAddDataOrganization" value="wiki_draft" data-knowledge-add-data-organization ${flow.organization === 'wiki_draft' ? 'checked' : ''} />Wiki 초안 만들기</label><label><input type="radio" name="knowledgeAddDataGrouping" value="per_source" data-knowledge-add-data-grouping ${flow.grouping === 'per_source' ? 'checked' : ''} />자료별 Wiki</label><label><input type="radio" name="knowledgeAddDataGrouping" value="combined" data-knowledge-add-data-grouping ${flow.grouping === 'combined' ? 'checked' : ''} />하나로 묶기</label>${flow.grouping === 'combined' ? `<label class="field"><span>묶음 제목</span><input data-knowledge-add-data-combined-title value="${escAttr(flow.combinedTitle || '')}" /></label>` : ''}</fieldset>`;
  }
  if (flow.step === 'wiki_review') return context.reviewHtml || '<p class="empty-note">검토할 Wiki 변경안이 없습니다.</p>';
  if (flow.step === 'progress') return `<div class="knowledge-add-data-progress" role="status" aria-live="polite" aria-busy="${flow.busy ? 'true' : 'false'}">${context.importStatusHtml || context.kbStatusHtml || '<p>자료를 처리하고 있습니다.</p>'}${flow.error ? `<p class="notice danger">${esc(flow.error)}</p>` : ''}</div>`;
  return `<div class="knowledge-add-data-result" role="status"><h3>${flow.error ? '처리를 완료하지 못했습니다.' : '데이터 추가 완료'}</h3>${flow.error ? `<p class="notice danger">${esc(flow.error)}</p>` : flow.resultPaths.map((path) => `<button type="button" data-knowledge-open-add-data-result="${escAttr(path)}">${esc(path)} 열기</button>`).join('')}</div>`;
}

function currentStepCanContinue(flow) {
  if (flow.step !== 'select') return true;
  if (['blank_wiki', 'kb_zip'].includes(flow.mode)) return true;
  if (flow.mode === 'markdown_folder') return Boolean(String(state.wikiImportFolderPath || '').trim());
  if (flow.mode === 'paste') return Boolean(flow.paste.title.trim() && flow.paste.bodyMarkdown.trim());
  return flow.candidates.some((row) => row.status === 'ready' && row.included);
}

function renderStepActions(flow) {
  if (['progress', 'result'].includes(flow.step)) return `<footer class="knowledge-add-data-actions"><button type="button" class="secondary" data-knowledge-restart-add-data>새로 시작</button>${flow.step === 'result' ? '<button type="button" data-knowledge-close-add-data>완료</button>' : ''}</footer>`;
  const submit = flow.step === 'organize';
  return `<footer class="knowledge-add-data-actions">${flow.step === 'select' ? '' : '<button type="button" class="secondary" data-knowledge-add-data-back>이전</button>'}<button type="button" ${submit ? 'data-knowledge-submit-add-data' : 'data-knowledge-add-data-next'} ${currentStepCanContinue(flow) ? '' : 'disabled'}>${submit ? '처리 시작' : '다음'}</button></footer>`;
}
```

- [ ] **Step 5: Wire the module and overlay host without backend submission**

Construct `addData` in `index.ts`, pass it to view/controller/events, and add its module contract to architecture tests. Add `view.renderAddDataWorkspace()` which updates `#knowledgeAddDataLayer` after every workbench render:

```ts
function renderAddDataWorkspace() {
  const host = document.getElementById('knowledgeAddDataLayer');
  if (!host) return;
  host.innerHTML = addData.renderWorkspace({
    existingSources: tree.filteredRawDocs(),
    importStatusHtml: imports.renderImportStatusHtml?.(imports.currentImportJob?.()) || '',
    kbStatusHtml: imports.renderKbZipStatusHtml?.(imports.currentKbImportJob?.()) || '',
    reviewHtml: renderAddDataChangeSetReviews()
  });
}
```

Expose the four existing helpers from `createKnowledgeImport()` under the exact names `renderImportStatusHtml`, `renderKbZipStatusHtml`, `currentImportJob`, and `currentKbImportJob`; their values delegate to `renderWikiImportStatusHtml`, `renderKbZipStatusHtml`, `currentWikiImportPanelJob`, and `currentWikiKbImportPanelJob`.

Open/close/mode/file/paste/include/back actions update the flow and re-render. Closing hides the flow but retains its state; opening again restores it. Add an explicit `새로 시작` action that replaces state with `initialState()` only after `window.confirm('현재 데이터 추가 초안을 지울까요?')`.

Use these delegated event branches so every Task 6 control has an exact state transition:

```ts
const addDataOpen = event.target.closest('[data-knowledge-add-data]');
if (addDataOpen) {
  addData.open();
  renderKnowledgeWorkbench();
  resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-add-data-layer] button, [data-knowledge-add-data-layer] input')?.focus());
  return;
}
const addDataClose = event.target.closest('[data-knowledge-close-add-data]');
if (addDataClose) {
  const returnSelector = addData.active().returnFocusSelector;
  addData.close();
  renderKnowledgeWorkbench();
  resizeHost.requestAnimationFrame?.(() => host.querySelector(returnSelector)?.focus());
  return;
}
const modeButton = event.target.closest('[data-knowledge-add-data-mode]');
if (modeButton) {
  addData.setMode(modeButton.dataset.knowledgeAddDataMode || 'files');
  renderKnowledgeWorkbench();
  return;
}
const includeCandidate = event.target.closest('[data-knowledge-add-data-candidate]');
if (includeCandidate) {
  addData.setCandidateIncluded(includeCandidate.dataset.knowledgeAddDataCandidate || '', includeCandidate.checked);
  renderKnowledgeWorkbench();
  return;
}
if (event.target.matches('[data-knowledge-add-data-organization]')) {
  addData.setOrganization(event.target.value);
  renderKnowledgeWorkbench();
  return;
}
if (event.target.matches('[data-knowledge-add-data-grouping]')) {
  addData.setGrouping(event.target.value);
  renderKnowledgeWorkbench();
  return;
}
if (event.target.matches('[data-knowledge-add-data-combined-title]')) {
  addData.setCombinedTitle(event.target.value);
  return;
}
```

In the delegated `change` listener, route `[data-knowledge-add-data-files]` to `addData.readFiles(event.target.files).then(() => renderKnowledgeWorkbench())`. In the delegated `input` listener, build the paste draft from the three current fields on every title/tag/body edit and call `addData.setPasteDraft({ title, tags: parseTags(tags), bodyMarkdown })`. Wire Back to `addData.back()`, Next to Task 7 `advanceAddData`, Submit to Task 7 `submitAddData`, and Restart to `addData.open()` after first setting `state.knowledgeAddData = null` inside the confirmed branch.

- [ ] **Step 6: Style overlay/full-screen data-add layouts and focus visibility**

Add desktop workspace styles in `60-knowledge.css` and narrow mode in `90-responsive.css`:

```css
#view-knowledge .knowledge-add-data-layer {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: grid;
  place-items: center;
}

#view-knowledge .knowledge-add-data-workspace {
  width: min(1040px, calc(100% - 40px));
  max-height: calc(100% - 40px);
  overflow: auto;
  border: 1px solid var(--line-strong);
  border-radius: 18px;
  background: var(--surface);
  box-shadow: var(--shadow-md);
}

#view-knowledge .knowledge-add-data-mode-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 760px) {
  #view-knowledge .knowledge-add-data-workspace {
    width: 100%;
    height: 100%;
    max-height: none;
    border-radius: 0;
  }

  #view-knowledge .knowledge-add-data-mode-grid {
    grid-template-columns: 1fr;
  }
}
```

All data-add controls need a 2px `:focus-visible` ring; status cannot rely on color alone.

- [ ] **Step 7: Run state-machine and renderer contract tests**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-add-data-flow-ui.js
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:knowledge-wiki-ui
```

Expected: PASS; closing/reopening preserves candidates and step state in renderer memory.

- [ ] **Step 8: Commit the data-add workspace shell**

```powershell
git add renderer/features/knowledge/add-data.ts scripts/smoke-knowledge-add-data-flow-ui.ts renderer/features/knowledge/index.ts renderer/features/knowledge/view.ts renderer/features/knowledge/events.ts scripts/smoke-renderer-knowledge.ts scripts/smoke-renderer-architecture.ts renderer/styles-v3/60-knowledge.css renderer/styles-v3/90-responsive.css
git commit -m "feat(knowledge): add data intake workspace"
```

---

### Task 7: Connect data-add modes to existing Source, change-set, import, and KB ZIP flows

**Files:**
- Modify: `renderer/features/knowledge/add-data.ts`
- Modify: `renderer/features/knowledge/controller.ts`
- Modify: `renderer/features/knowledge/import.ts`
- Modify: `renderer/features/knowledge/review.ts`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `renderer/features/knowledge/index.ts`
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `scripts/smoke-knowledge-add-data-flow-ui.ts`
- Modify: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Consumes: Task 6 flow state; existing `createRawSource(payload)`, `createChangeSetFromSource(rawPath)`, `selectImportFolder()`, `startMarkdownImport()`, `importKbZip()`, `applyChangeSet(id)`, and import job results with `importedPaths`.
- Produces: controller actions `advanceAddData()`, `submitAddData()`, `startBlankWikiFromAddData()`, `openAddDataResult(path)`, and import callbacks `onMarkdownImportCompleted(paths)` / `onKbImportCompleted(paths)`.

- [ ] **Step 1: Add failing adapter-routing assertions**

Extend `scripts/smoke-knowledge-add-data-flow-ui.ts` with source checks against controller/import/event text:

```ts
assert(controllerText.includes('async function submitKnowledgeAddData'), 'data-add submit adapter missing');
assert(controllerText.includes("case 'files':"), 'file Source route missing');
assert(controllerText.includes("case 'paste':"), 'paste Source route missing');
assert(controllerText.includes("case 'markdown_folder':"), 'Markdown folder route missing');
assert(controllerText.includes("case 'kb_zip':"), 'KB ZIP route missing');
assert(controllerText.includes("case 'blank_wiki':"), 'blank Wiki route missing');
assert(controllerText.includes('materializeWikiRawSource'), 'Wiki draft must use the reviewed materialize path');
assert(!controllerText.includes('wikiCreateDoc({ bodyMarkdown: candidate.bodyMarkdown'), 'Source intake must not publish Wiki directly');
assert(importText.includes('onMarkdownImportCompleted'), 'Markdown completion callback missing');
assert(importText.includes('onKbImportCompleted'), 'KB completion callback missing');
```

In `scripts/smoke-knowledge-kb-lifecycle-ui.ts`, add a UI path that opens data-add, selects paste, advances through Source review, chooses `Source만 보관`, submits, and verifies the resulting raw Source opens under Sources.

- [ ] **Step 2: Run adapter/lifecycle tests and confirm failure**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-add-data-flow-ui.js
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

Expected: FAIL on missing submission adapters and data-add selectors.

- [ ] **Step 3: Implement type-specific step advancement**

Add `advanceKnowledgeAddData()` in `controller.ts`:

```ts
async function advanceKnowledgeAddData() {
  const flow = addData.active();
  if (flow.step === 'select') {
    if (flow.mode === 'blank_wiki') return startBlankWikiFromAddData();
    if (flow.mode === 'kb_zip') return submitKnowledgeAddData();
    if (flow.mode === 'markdown_folder' && !String(state.wikiImportFolderPath || '').trim()) {
      return selectWikiImportFolder();
    }
    addData.goTo(flow.mode === 'markdown_folder' ? 'organize' : 'review');
  } else if (flow.step === 'review') {
    addData.goTo('organize');
  } else if (flow.step === 'organize') {
    return submitKnowledgeAddData();
  }
  renderKnowledgeWorkbench();
  return addData.active();
}
```

Expose the controller functions through exact action names in `index.ts`:

```ts
advanceAddData: controller.advanceAddData,
submitAddData: controller.submitAddData,
openAddDataResult: controller.openAddDataResult,
```

Destructure them in `events.ts` as `advanceKnowledgeAddData`, `submitKnowledgeAddData`, and `openKnowledgeAddDataResult`. The Task 6 Next/Submit/result selectors call these exact actions.

The review step uses `addData.reviewRows(state.wikiDocs.filter((row) => row.layer === 'raw'))`; blocked rows remain visible and excluded.

- [ ] **Step 4: Submit files and paste through Source first**

Implement the Source modes in `submitKnowledgeAddData()`:

```ts
async function saveAddDataSourceCandidates() {
  const flow = addData.active();
  const rows = addData.reviewRows(state.wikiDocs.filter((row) => row.layer === 'raw'))
    .filter((row) => row.included && row.status === 'ready');
  const savedPaths = [];
  for (const candidate of rows) {
    const out = await createWikiRawSource({
      title: candidate.title,
      summary: '',
      tags: candidate.tags,
      bodyMarkdown: candidate.bodyMarkdown,
      resetQuickDraft: false
    });
    if (out?.path) savedPaths.push(out.path);
  }
  return savedPaths;
}

async function submitKnowledgeAddData() {
  const flow = addData.active();
  addData.markProgress();
  renderKnowledgeWorkbench();
  try {
    switch (flow.mode) {
      case 'files':
      case 'paste': {
        const sourcePaths = await saveAddDataSourceCandidates();
        if (flow.organization === 'source_only') {
          addData.markResult({ paths: sourcePaths });
          state.knowledgeTab = 'raw';
          state.wikiSelectedPath = sourcePaths[0] || '';
          break;
        }
        const changeSetIds = [];
        for (const rawPath of sourcePaths) {
          const out = await materializeWikiRawSource(rawPath);
          if (out?.id) changeSetIds.push(String(out.id));
        }
        flow.changeSetIds = changeSetIds;
        addData.goTo('wiki_review');
        break;
      }
      case 'markdown_folder':
        await startWikiMarkdownImport();
        addData.markProgress();
        break;
      case 'kb_zip':
        await importWikiKbZip();
        addData.markProgress();
        break;
      case 'blank_wiki':
        return startBlankWikiFromAddData();
    }
  } catch (err) {
    addData.markResult({ error: String(err?.message || err) });
  }
  renderKnowledgeWorkbench();
  return addData.active();
}
```

`Wiki 초안 만들기` uses the existing `materializeWikiRawSource()` path so the LLM produces the structured RAG Markdown draft and Source-coverage review promised by the approved flow. `createWikiChangeSetFromSource()` remains available only for the explicit no-LLM Source action already present elsewhere.

When `grouping==='combined'`, replace `rows` inside `saveAddDataSourceCandidates()` with one candidate before saving:

```ts
const sourceCandidates = flow.grouping === 'combined'
  ? [{
      title: String(flow.combinedTitle || '').trim(),
      bodyMarkdown: rows.map((row) => row.bodyMarkdown).join('\n\n---\n\n'),
      tags: [...new Set(rows.flatMap((row) => row.tags || []))]
    }]
  : rows;
if (flow.grouping === 'combined' && !sourceCandidates[0].title) throw new Error('묶음 제목을 입력하세요.');
```

Iterate `sourceCandidates`, not `rows`. Do not combine when the user did not select this option.

- [ ] **Step 5: Reuse the existing change-set review and apply contract**

Add `renderAddDataChangeSetReviews()` in `view.ts`:

```ts
function renderAddDataChangeSetReviews() {
  const ids = addData.active().changeSetIds || [];
  return ids.map((id) => {
    const changeSet = review.findChangeSet(id);
    return changeSet ? review.renderChangeSetReview(changeSet) : '';
  }).join('');
}
```

The existing `[data-wiki-apply-change-set]` and reject events remain authoritative. After each apply/reject, call this helper and then re-render the overlay. Make the event branches await the controller promise without blocking the click handler:

```ts
if (wikiApplyChangeSetButton) {
  const id = wikiApplyChangeSetButton.dataset.wikiApplyChangeSet || '';
  void applyWikiChangeSet(id).then(() => {
    synchronizeAddDataChangeSetResult();
    renderKnowledgeWorkbench();
  });
  return;
}
if (wikiRejectChangeSetButton) {
  const id = wikiRejectChangeSetButton.dataset.wikiRejectChangeSet || '';
  void rejectWikiChangeSet(id).then(() => {
    synchronizeAddDataChangeSetResult();
    renderKnowledgeWorkbench();
  });
  return;
}
```

The synchronization helper is:

```ts
function synchronizeAddDataChangeSetResult() {
  const flow = addData.active();
  if (!flow.open || flow.step !== 'wiki_review' || !flow.changeSetIds.length) return flow;
  const changeSets = flow.changeSetIds.map((id) => {
    const live = review.findChangeSet(id);
    const result = flow.changeSetResults?.[id];
    return live || (result ? { id, status: result.status, items: result.paths.map((path) => ({ targetPath: path })) } : null);
  }).filter(Boolean);
  const terminal = new Set(['applied', 'rejected']);
  if (!changeSets.length || changeSets.some((row) => !terminal.has(String(row.status || '').toLowerCase()))) return flow;
  const paths = changeSets.flatMap((row) => flow.changeSetResults?.[row.id]?.paths || []);
  return addData.markResult({ paths });
}
```

In `applyWikiChangeSet()`, before the existing state cleanup removes the row, derive `appliedPaths` from `out.appliedDocs` (falling back to included `changeSet.items`) and call `addData.rememberChangeSetResult(changeSet.id, 'applied', appliedPaths)`. In `rejectWikiChangeSet()`, call `addData.rememberChangeSetResult(changeSet.id, 'rejected', [])` before cleanup. Conflict is intentionally non-terminal, so it leaves the flow at `wiki_review`, keeps edits, and shows the existing base-revision reason.

- [ ] **Step 6: Route folder and KB job completion back to the flow**

Add callbacks to `createKnowledgeImport()`:

```ts
onMarkdownImportCompleted: (...args) => controller.onMarkdownImportCompleted(...args),
onKbImportCompleted: (...args) => controller.onKbImportCompleted(...args)
```

At the existing completion points in `syncWikiImportState()` and `syncWikiKbImportState()`, after extracting `result.importedPaths`, call the matching callback. Controller handlers are:

```ts
function onMarkdownImportCompleted(paths) {
  if (addData.active().open && addData.active().mode === 'markdown_folder') addData.markResult({ paths });
}

function onKbImportCompleted(paths) {
  if (addData.active().open && addData.active().mode === 'kb_zip') addData.markResult({ paths });
}
```

Job failure/cancel keeps the flow open, clears `busy`, and places the existing parsed error text in its progress/result region. Existing global job status rendering remains.

When `[data-job-cancel]` belongs to `[data-knowledge-add-data-layer]`, await the existing `cancelJob(jobId)` result, then call `addData.markResult({ error: '작업을 취소했습니다.' })` and render the flow. Import synchronization may deliver the parsed canceled status afterward; it must update the same inline result rather than closing the workspace.

- [ ] **Step 7: Implement blank Wiki and result navigation**

Use existing editor state rather than a new creation API:

```ts
function startBlankWikiFromAddData() {
  addData.close();
  state.knowledgeTab = 'wiki';
  state.wikiEditorMode = 'create';
  state.wikiEditingPath = '';
  state.wikiCreateDraft = null;
  setKnowledgeMobilePane('detail');
  renderKnowledgeWorkbench();
  return true;
}

async function openAddDataResult(path) {
  const value = String(path || '').trim();
  if (!value) return null;
  addData.close();
  state.knowledgeTab = value.startsWith('raw/') ? 'raw' : 'wiki';
  state.wikiSelectedPath = value;
  library.rememberSelection(value, state.knowledgeTab);
  clearWikiEditorMode();
  setKnowledgeMobilePane('detail');
  await loadWikiDocDetail(value).catch(() => null);
  renderKnowledgeWorkbench();
  return value;
}
```

Wire `data-knowledge-open-add-data-result` and restore focus to the opened reader heading.

- [ ] **Step 8: Add dialog focus trap and draft-preserving close behavior**

Add this helper near the top of `bindKnowledgeEvents()` and call it before other key handling whenever the flow is open:

```ts
function trapAddDataFocus(event) {
  const layer = host.querySelector('[data-knowledge-add-data-layer]');
  if (!layer || event.key !== 'Tab') return false;
  const focusable = Array.from(layer.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
    .filter((element: any) => !element.hidden && element.getClientRects().length > 0);
  if (!focusable.length) return false;
  const first: any = focusable[0];
  const last: any = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}
```

Escape calls `addData.close()`, renders, and restores focus to `flow.returnFocusSelector`. Closing never clears candidates, paste body, organization, job ID, change-set IDs, or step. `새로 시작` is the only discard path.

- [ ] **Step 9: Run data-add integration tests**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-add-data-flow-ui.js
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:wiki-raw-ingest
```

Expected: PASS for Source-only, reviewable Wiki draft, folder import, KB restore, and oversized/empty Source behavior without a new IPC method.

- [ ] **Step 10: Commit backend adapters**

```powershell
git add renderer/features/knowledge/add-data.ts renderer/features/knowledge/controller.ts renderer/features/knowledge/import.ts renderer/features/knowledge/review.ts renderer/features/knowledge/events.ts renderer/features/knowledge/index.ts renderer/features/knowledge/view.ts scripts/smoke-knowledge-add-data-flow-ui.ts scripts/smoke-knowledge-kb-lifecycle-ui.ts scripts/smoke-knowledge-wiki-ui.ts
git commit -m "feat(knowledge): connect reviewed data intake flows"
```

---

### Task 8: Document, register, capture, and verify the redesign

**Files:**
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Modify: `scripts/smoke-slate-theme.ts`
- Modify: `scripts/smoke-cross-surface-ui.ts`
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `qs-test-spec.md`

**Interfaces:**
- Consumes: Tasks 1-7 complete UI, focused smoke scripts, selected design image, and existing cross-surface CDP capture runner.
- Produces: named npm smoke commands, inclusion in `smoke:all`, updated user/test documentation, and 1440/1024/760 visual evidence.

- [ ] **Step 1: Add failing final theme and documentation assertions**

In `scripts/smoke-slate-theme.ts`, require Knowledge reader table body, document drawer, and data-add surface to use dark tokens rather than literal white backgrounds:

```ts
assert(knowledge.includes('.wiki-document-info-drawer'), 'Knowledge document-info surface missing');
assert(knowledge.includes('.knowledge-add-data-workspace'), 'Knowledge data-add surface missing');
assert(!/\.wiki-page-markdown-section[^}]*background:\s*(?:#fff|white)/i.test(knowledge), 'Wiki reader returned to a white surface');
```

In `scripts/smoke-knowledge-library-reader-ui.ts`, read `README.md`, `manual.md`, and `qs-test-spec.md` and require the phrases `데이터 추가`, `문서 정보`, `200px`, `1180px`, and `760px` in the relevant Knowledge sections.

- [ ] **Step 2: Run final static tests and confirm documentation failure**

Run:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
npm.cmd run smoke:slate-theme
```

Expected: FAIL until documentation and final dark-surface rules are synchronized.

- [ ] **Step 3: Register focused smoke commands and the full suite**

Patch the existing dirty-sensitive files only in the isolated worktree. Add to `package.json`:

```json
"smoke:knowledge-library-reader-ui": "npm run build:node && node build/scripts/smoke-knowledge-library-reader-ui.js",
"smoke:knowledge-add-data-flow-ui": "npm run build:node && node build/scripts/smoke-knowledge-add-data-flow-ui.js"
```

Add both after `smoke-knowledge-wiki-ui` in `scripts/smoke-all.ts`:

```ts
nodeScript('smoke-knowledge-library-reader-ui'),
nodeScript('smoke-knowledge-add-data-flow-ui'),
```

- [ ] **Step 4: Update user and QA documentation**

Update `README.md` Knowledge bullets to state:

```markdown
- 기본 200px 문서 탐색기와 화면 대부분을 사용하는 Wiki reader/editor
- 1180px 미만 문서 목록 drawer, 760px 이하 목록/문서 전환
- 연결 Source, backlink/outlink, revision, claim/evidence, lint를 묶은 `문서 정보` drawer
- `데이터 추가`에서 텍스트 파일, 붙여넣기, Markdown folder, KB ZIP, 빈 Wiki를 시작하는 단계형 흐름
```

In `manual.md`, replace the old Knowledge instructions with the actual sequence: open Wiki, search/select/read, edit/save, open document info, switch to Sources for later raw lookup, and use data-add Source review→organization→Wiki review. State that `.md`, `.markdown`, and `.txt` are the only individual-file formats accepted in this flow.

In `qs-test-spec.md`, update `QS-KNOW-001` so the data-add workspace is an expected Knowledge-internal overlay/full-screen flow, then add viewport, keyboard search, document-info focus restoration, Source-only, Wiki-draft review, job resume, and dark table assertions.

- [ ] **Step 5: Run all focused verification before visual capture**

Run:

```powershell
npm.cmd run smoke:renderer-state
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:knowledge-library-reader-ui
npm.cmd run smoke:knowledge-add-data-flow-ui
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-raw-ingest
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:markdown-security
npm.cmd run smoke:slate-theme
```

Expected: every command exits 0; no smoke depends on a real upstream LLM.

- [ ] **Step 6: Capture and inspect the three required viewports**

Build and run the existing CDP capture with an explicit output directory:

```powershell
npm.cmd run build
$env:SLATE_UI_CAPTURE_DIR='output/knowledge-library-reader-redesign'
node build/scripts/smoke-cross-surface-ui.js
```

Inspect these files against `docs/superpowers/specs/assets/2026-08-12-knowledge-library-reader-redesign.png`:

```text
output/knowledge-library-reader-redesign/knowledge-1440x900.png
output/knowledge-library-reader-redesign/knowledge-1024x800.png
output/knowledge-library-reader-redesign/knowledge-760x900.png
```

Verify visually: the Wiki reader is dominant at 1440, explorer is an overlay at 1024, list/document are separate at 760, tables remain dark, no permanent right rail appears, and command/header controls do not wrap into a tall toolbar.

- [ ] **Step 7: Run repository-wide completion checks**

Run:

```powershell
npm.cmd run smoke:all
git diff --check
git status --short --branch
```

Expected: `smoke:all` exits 0, `git diff --check` prints nothing, and status contains only the intentional Knowledge redesign changes in the isolated worktree.

- [ ] **Step 8: Commit documentation and verification wiring**

```powershell
git add package.json scripts/smoke-all.ts scripts/smoke-slate-theme.ts scripts/smoke-cross-surface-ui.ts README.md manual.md qs-test-spec.md
git commit -m "docs(knowledge): document library reader workflow"
```

- [ ] **Step 9: Review the complete branch diff**

Run:

```powershell
git log --oneline --decorate -8
git diff --stat HEAD~8..HEAD
git diff --check HEAD~8..HEAD
```

Expected: eight scoped commits, no generated `build/renderer/*` files, and no changes to preload, IPC, Wiki storage, RAG, Admin CSS, or the user's release ZIP files.
