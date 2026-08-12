# Knowledge Library Reader Fidelity Correction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Knowledge Wiki desktop surface so the rendered `1586 × 992px` state faithfully matches the selected reference image while preserving the existing reader, search, editing, Document Info, Sources, add-data, responsive, accessibility, IPC, and security behavior.

**Architecture:** Keep the current Knowledge feature modules and state contracts. Add one isolated visual-fidelity smoke fixture that creates the Suricata tree and document, then adjust only the Knowledge view composition and scoped CSS until measured desktop geometry and the rendered comparison match the reference. Existing responsive state machines and interaction handlers stay authoritative; tests protect them while desktop markup and styling change.

**Tech Stack:** Electron, TypeScript/CommonJS, delegated DOM events, existing renderer CSS/token system, executable smoke scripts, Electron CDP screenshot capture.

## Global Constraints

- The visual source of truth is `docs/superpowers/specs/assets/2026-08-12-knowledge-library-reader-redesign.png` at exactly `1586 × 992px`.
- Final visual evidence must use the same Suricata document, folder expansion, Wiki tab, closed Document Info drawer, and inactive search state as the source.
- Desktop geometry targets are: global navigation `232px`, Knowledge command bar `70px`, document explorer `268px`, reader left edge `500px`, each within `±4px`.
- Preserve Wiki/Sources switching, document selection, search keyboard behavior, edit mode, Document Info, data-add, persisted selection/scroll, and current `<1180px`/`<=760px` transitions.
- Do not change preload, IPC, main-process APIs, stored Wiki/Source schemas, RAG freshness policy, or Electron security settings.
- Do not add a frontend framework, state library, icon package, or font dependency.
- Do not edit generated `build/renderer/*` files directly.
- Final design QA must compare the source and implementation in one image at the same viewport and state. Different UUID/search-result content is invalid evidence.

---

### Task 1: Add a Reference-State Fidelity Harness

**Files:**
- Create: `scripts/smoke-knowledge-reader-fidelity-ui.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: existing isolated Electron/CDP launch pattern from `scripts/smoke-cross-surface-ui.ts`; existing renderer bridge Wiki save/delete/list APIs.
- Produces: `npm run smoke:knowledge-reader-fidelity-ui`; deterministic capture `output/knowledge-library-reader-fidelity/knowledge-reader-1586x992.png`; JSON geometry evidence containing `globalNav`, `commandBar`, `explorer`, `reader`, `title`, `search`, `documentListButton`, and `addDataButton` rectangles.

- [ ] **Step 1: Write the deterministic Suricata fixture definition**

Create a fixture with stable paths and Korean copy matching the reference rather than a UUID title:

```ts
const FIDELITY_FIXTURE_ROOT = 'wiki/fidelity/security/Suricata × ATT&CK';
const FIDELITY_SELECTED_PATH = `${FIDELITY_FIXTURE_ROOT}/위협 융합 코피스 안내.md`;
const FIDELITY_PAGES = [
  ['개요', '# 개요\n\nSuricata와 ATT&CK의 연결 개요입니다.'],
  ['위협 융합 코피스 안내', REFERENCE_DOCUMENT_MARKDOWN],
  ['탐지 룰 매핑 가이드', '# 탐지 룰 매핑 가이드'],
  ['탐지 예제', '# 탐지 예제'],
  ['대응 절차', '# 대응 절차']
];
```

Seed the eight top-level folders shown in the source (`security`, `detections`, `mitigations`, `guides`, `references`, `runbooks`, `techniques`, `templates`) and delete only paths owned by `wiki/fidelity/` in `finally`.

- [ ] **Step 2: Add same-state setup and screenshot capture**

The CDP runner must set the viewport and visible state before capture:

```ts
await setViewport(client, 1586, 992);
await evaluate(client, `(() => {
  state.knowledgeTab = 'wiki';
  state.wikiDocSearch = '';
  state.wikiDocSearchDraft = '';
  state.wikiSelectedPath = ${JSON.stringify(FIDELITY_SELECTED_PATH)};
  state.wikiExplorerCollapsed = false;
  state.wikiExplorerDrawerOpen = false;
  state.wikiDocumentInfoDrawerOpen = false;
  renderKnowledgeWorkbench();
})()`);
```

Wait for the selected Korean title, the five nested document rows, and the Markdown table before saving `knowledge-reader-1586x992.png`.

- [ ] **Step 3: Add failing geometry and state assertions**

Collect bounding rectangles and assert the reference contract:

```ts
assertNear(evidence.globalNav.width, 232, 4, 'global navigation width');
assertNear(evidence.commandBar.height, 70, 4, 'Knowledge command bar height');
assertNear(evidence.explorer.left, 232, 4, 'document explorer left edge');
assertNear(evidence.explorer.width, 268, 4, 'document explorer width');
assertNear(evidence.reader.left, 500, 4, 'reader left edge');
assert.equal(evidence.searchActive, false, 'reference capture must show the folder tree');
assert.equal(evidence.visibleNestedDocumentCount, 5, 'Suricata folder must show five document rows');
assert.equal(evidence.displayedTitle, 'Suricata × ATT&CK 위협 융합 코피스 안내');
assert.equal(evidence.documentInfoOpen, false);
```

Also assert command bar control order by comparing their `left` positions.

- [ ] **Step 4: Register and run the RED smoke**

Add:

```json
"smoke:knowledge-reader-fidelity-ui": "npm run build && node build/scripts/smoke-knowledge-reader-fidelity-ui.js --launch-isolated"
```

Register the compiled script in `scripts/smoke-all.ts`. Run:

```powershell
npm.cmd run smoke:knowledge-reader-fidelity-ui
```

Expected: `SMOKE FAIL:` for the current 44px command bar, 200px explorer, or wrong reader edge.

- [ ] **Step 5: Commit the RED harness**

```powershell
git add package.json scripts/smoke-all.ts scripts/smoke-knowledge-reader-fidelity-ui.ts
git commit -m "test(knowledge): define reader fidelity contract"
```

---

### Task 2: Recompose the Desktop Command Bar and Explorer

**Files:**
- Modify: `renderer/features/knowledge/view.ts`
- Modify: `renderer/features/knowledge/tree.ts`
- Modify: `scripts/smoke-renderer-knowledge.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Test: `scripts/smoke-knowledge-reader-fidelity-ui.ts`

**Interfaces:**
- Consumes: current `WIKI_TAB_DEFS`, `tree.renderStructureList`, `tree.renderNavigatorFilters`, `layout.toggleExplorer`, and existing `data-*` event attributes.
- Produces: reference-ordered command bar markup; compact explorer header with a separate tree search; unchanged data attributes for event delegation.

- [ ] **Step 1: Add failing markup contracts**

Require the command bar to expose four named groups in order and the explorer to expose compact controls:

```ts
assert.match(viewSource, /knowledge-shell-toolbar[\s\S]*knowledge-tab-switch[\s\S]*knowledge-global-search[\s\S]*data-knowledge-open-document-list[\s\S]*data-knowledge-add-data/);
assert.match(viewSource, /wiki-explorer-title-row[\s\S]*data-wiki-toggle-explorer="collapse"/);
assert.match(viewSource, /wiki-explorer-search-row[\s\S]*id="wikiTreeSearch"[\s\S]*wiki-explorer-filter-details/);
assert.doesNotMatch(viewSource, /knowledge-shell-action-buttons[\s\S]*knowledge-more-actions/);
```

Run `npm.cmd run smoke:renderer-knowledge` and confirm RED.

- [ ] **Step 2: Simplify the command bar markup without changing event APIs**

Recompose `mountKnowledgeView()` so the top row remains:

```html
<div class="knowledge-shell-toolbar">
  <div class="segmented-control knowledge-tab-switch" aria-label="Knowledge 영역"></div>
  <div id="knowledgeGlobalSearch" class="knowledge-global-search"></div>
  <div class="knowledge-shell-action-buttons">
    <button type="button" class="secondary" data-knowledge-open-document-list aria-expanded="false">문서 목록</button>
    <button type="button" data-knowledge-add-data>데이터 추가</button>
  </div>
</div>
```

Remove only the redundant top-level `knowledge-more-actions`. Preserve refresh and management entry points in the reader's existing overflow.

- [ ] **Step 3: Render tabs without desktop count pills**

Keep the tab buttons and labels, but move counts to accessible labels instead of visible badges:

```ts
const countLabel = count == null ? tab.label : `${tab.label} ${formatNumber(count)}개`;
return `<button type="button" class="secondary" aria-label="${escAttr(countLabel)}" data-knowledge-tab="${escAttr(tab.id)}"><span class="knowledge-tab-label">${esc(tab.label)}</span></button>`;
```

- [ ] **Step 4: Recompose the explorer header around navigation**

Use `문서 목록`, collapse, compact search, and filter disclosure. Move folder/selection management into the existing footer disclosure:

```html
<header class="wiki-explorer-head">
  <div class="wiki-explorer-title-row">
    <strong>문서 목록</strong>
    <button type="button" class="secondary icon-button" data-wiki-toggle-explorer="collapse" aria-label="문서 목록 접기">«</button>
  </div>
  <div class="wiki-explorer-search-row">
    <label><span class="sr-only">문서 검색</span><input id="wikiTreeSearch" placeholder="문서 검색" /></label>
    <details class="wiki-explorer-filter-details"><summary aria-label="문서 필터">필터</summary>${tree.renderNavigatorFilters(rows)}</details>
  </div>
</header>
```

If the product uses only the global `wikiDocSearch` state, wire `wikiTreeSearch` as the same search input through the existing delegated search handlers rather than introducing a second query state.

- [ ] **Step 5: Preserve tree semantics and compact labels**

In `tree.ts`, keep `role="tree"`, `role="treeitem"`, `aria-expanded`, `aria-selected`, move/rename/delete actions, and path identity. Add only class hooks needed to distinguish folder and document rows; do not fork a visual-only tree implementation.

- [ ] **Step 6: Run focused markup and behavior smokes**

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

Expected: all pass, including search keyboard and persisted selection.

- [ ] **Step 7: Commit the recomposition**

```powershell
git add renderer/features/knowledge/view.ts renderer/features/knowledge/tree.ts scripts/smoke-renderer-knowledge.ts scripts/smoke-knowledge-wiki-ui.ts
git commit -m "refactor(knowledge): align reader navigation structure"
```

---

### Task 3: Match Desktop Geometry, Density, and Typography

**Files:**
- Modify: `renderer/styles-v3/60-knowledge.css`
- Modify: `renderer/styles-v3/90-responsive.css`
- Modify: `scripts/smoke-slate-theme.ts`
- Modify: `scripts/smoke-knowledge-library-reader-ui.ts`
- Test: `scripts/smoke-knowledge-reader-fidelity-ui.ts`

**Interfaces:**
- Consumes: markup classes from Task 2 and existing slate tokens.
- Produces: measured `1586 × 992px` desktop geometry; unchanged responsive drawer/mobile state attributes.

- [ ] **Step 1: Add failing stylesheet ownership assertions**

Require exact desktop values from applying rule blocks rather than loose source literals:

```ts
assert.equal(ruleValue(knowledgeCss, '.knowledge-shell-header', 'height'), '70px');
assert.equal(ruleValue(knowledgeCss, '.knowledge-stage-body', '--wiki-explorer-width'), '268px');
assert.equal(ruleValue(knowledgeCss, '#view-knowledge .wiki-reader-content', 'width'), 'auto');
assert.equal(ruleValue(knowledgeCss, '#view-knowledge .wiki-page-title-block h2', 'font-size'), '28px');
```

Run `npm.cmd run smoke:knowledge-library-reader-ui` and confirm RED.

- [ ] **Step 2: Set the desktop shell geometry**

Apply the measured desktop values:

```css
#view-knowledge .knowledge-shell-panel {
  grid-template-rows: 70px minmax(0, 1fr);
}

#view-knowledge .knowledge-shell-header {
  height: 70px;
  min-height: 70px;
  padding: 0 31px 0 25px;
}

#view-knowledge .knowledge-stage-body {
  --wiki-explorer-width: 268px;
}
```

Update `syncWikiLayout()` defaults and `aria-valuenow` to `268`, retaining the existing keyboard-resize range or widening its maximum only if the reference default otherwise gets clamped.

- [ ] **Step 3: Match command bar control size and placement**

Use a three-column grid so the search is truly centered in the Knowledge content area:

```css
#view-knowledge .knowledge-shell-toolbar {
  display: grid;
  grid-template-columns: 170px minmax(280px, 360px) 1fr;
  align-items: center;
  column-gap: 24px;
}

#view-knowledge .knowledge-global-search {
  width: 360px;
  justify-self: center;
}

#view-knowledge .knowledge-shell-action-buttons {
  justify-self: end;
}
```

Set the segmented control, search, `문서 목록`, and `데이터 추가` to approximately `38px` height with the source's small radii.

- [ ] **Step 4: Match explorer density**

Set explorer padding, row heights, indentation, borders, and selection background:

```css
#view-knowledge .wiki-navigator-stack { gap: 0; padding: 0; }
#view-knowledge .wiki-explorer-head { padding: 16px 14px 12px; }
#view-knowledge .wiki-navigator-tree-section { padding: 8px 12px; }
#view-knowledge .wiki-tree-folder,
#view-knowledge .wiki-tree-page { min-height: 34px; padding-block: 5px; }
#view-knowledge .wiki-tree-page.active { border-radius: 5px; }
```

Do not hide folder disclosure controls, selection semantics, or overflow management actions.

- [ ] **Step 5: Match reader width and typography**

Remove the centered 860px constraint and use the reader surface:

```css
#view-knowledge .wiki-reader-content,
#view-knowledge .wiki-document-canvas .knowledge-editor-form {
  width: auto;
  margin: 0;
  padding: 18px 31px 40px 35px;
}

#view-knowledge .wiki-page-title-block h2 {
  font-size: 28px;
  line-height: 1.25;
  letter-spacing: -0.025em;
}

#view-knowledge .wiki-page-markdown-section .markdown-document {
  max-width: none;
  margin: 0;
  font-size: 15px;
  line-height: 1.62;
}
```

Reduce header badge density and align `편집` beside the title while keeping `문서 정보` on the right.

- [ ] **Step 6: Preserve responsive overrides**

Under `<1180px`, reset the desktop grid and use the existing overlay drawer. Under `<=760px`, keep the current list/detail pane and allow the command bar to wrap without horizontal overflow. Do not duplicate desktop widths into the responsive blocks.

- [ ] **Step 7: Run the fidelity smoke to GREEN**

```powershell
npm.cmd run smoke:knowledge-reader-fidelity-ui
npm.cmd run smoke:knowledge-library-reader-ui
npm.cmd run smoke:slate-theme
```

Expected: the geometry JSON is within `±4px`, the tree is visible, the title is the Suricata title, and the image exists at the expected path.

- [ ] **Step 8: Inspect the image before committing**

Open both:

- `docs/superpowers/specs/assets/2026-08-12-knowledge-library-reader-redesign.png`
- `output/knowledge-library-reader-fidelity/knowledge-reader-1586x992.png`

Reject the implementation if the tree is sparse, title wraps differently, controls are out of order, or the body retains a centered narrow column even when numeric geometry passes.

- [ ] **Step 9: Commit the visual implementation**

```powershell
git add renderer/features/knowledge/view.ts renderer/styles-v3/60-knowledge.css renderer/styles-v3/90-responsive.css scripts/smoke-slate-theme.ts scripts/smoke-knowledge-library-reader-ui.ts
git commit -m "fix(knowledge): match library reader reference"
```

---

### Task 4: Protect Interactions and Responsive States

**Files:**
- Modify: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`
- Modify: `scripts/smoke-cross-surface-ui.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `renderer/features/knowledge/events.ts` only if Task 2's shared search input requires event-target alignment
- Test: existing Knowledge renderer, lifecycle, cross-surface, import, security smokes

**Interfaces:**
- Consumes: reference-aligned DOM/CSS from Tasks 2–3.
- Produces: non-vacuous interaction evidence across `1586 × 992`, `1024 × 800`, and `760 × 900` without modifying backend contracts.

- [ ] **Step 1: Extend lifecycle assertions for the new desktop header**

Assert visible command controls and interaction targets by semantics, not brittle full HTML:

```ts
assert.equal(commandOrder.join('|'), 'Wiki/Sources|검색|문서 목록|데이터 추가');
assert.equal(explorerState.searchActive, false);
assert.equal(explorerState.selectedPath, FIDELITY_SELECTED_PATH);
```

Continue to assert immediate query Arrow/Enter selection, Document Info focus restoration, and all add-data focus paths.

- [ ] **Step 2: Add responsive state coverage with the fidelity fixture**

At `1024 × 800`, open `문서 목록` and require visible backdrop, explorer width, correct `aria-expanded`, and the Suricata selected row. At `760 × 900`, require detail-only initial state, working `목록으로`, no horizontal overflow, and unchanged selected path.

- [ ] **Step 3: Align delegated events only if the compact tree search ID changed**

Prefer keeping `id="wikiDocSearch"`. If both desktop header and explorer render a search control, only one may own that ID. Use `data-wiki-search-input` and update existing guards once:

```ts
const wikiSearchInput = event.target.closest?.('[data-wiki-search-input]');
if (wikiSearchInput && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
  // existing synchronized search behavior
}
```

Update the architecture allowlist only for a newly introduced owned helper, never to hide unrelated bindings.

- [ ] **Step 4: Run focused behavior and security suites**

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:cross-surface-ui
npm.cmd run smoke:knowledge-add-data-flow-ui
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:wiki-raw-ingest
npm.cmd run smoke:markdown-security
```

Expected: all exit `0`; captures contain populated Suricata content where fidelity is claimed.

- [ ] **Step 5: Commit regression protection**

```powershell
git add renderer/features/knowledge/events.ts scripts/smoke-knowledge-kb-lifecycle-ui.ts scripts/smoke-cross-surface-ui.ts scripts/smoke-renderer-architecture.ts
git commit -m "test(knowledge): protect reference-aligned reader states"
```

Omit unchanged files from the commit.

---

### Task 5: Run Blocking Design QA and Final Verification

**Files:**
- Modify: `design-qa.md`
- Create: `output/knowledge-library-reader-fidelity/comparison-1586x992.png` (ignored artifact)
- Create: `output/knowledge-library-reader-fidelity/knowledge-reader-1024x800.png` (ignored artifact)
- Create: `output/knowledge-library-reader-fidelity/knowledge-reader-760x900.png` (ignored artifact)

**Interfaces:**
- Consumes: reference image and captures from Tasks 1–4.
- Produces: a replacement QA report based only on same-state evidence; final green branch.

- [ ] **Step 1: Build the same-state comparison board**

Place the full source and full `1586 × 992px` implementation side by side without cropping away the navigation, command bar, explorer, or reader. Label only outside the screenshots. Do not normalize one image to a different aspect ratio.

- [ ] **Step 2: Inspect source and implementation together**

Open `comparison-1586x992.png` and classify visible differences:

- P0: unusable/broken or wrong screen
- P1: wrong information architecture, major geometry, missing tree/control, wrong same-state content
- P2: obvious typography, spacing, border, color, radius, or alignment mismatch
- P3: minor polish that does not change fidelity at normal viewing size

Fix every P0/P1/P2, recapture, and rebuild the comparison. Do not mark the QA passed based only on numeric assertions.

- [ ] **Step 3: Replace the invalid QA report**

Rewrite `design-qa.md` in UTF-8 and explicitly record:

```md
## Prior verdict correction

The earlier pass compared different content and states and is superseded by this report.

## Evidence

- Reference: `docs/superpowers/specs/assets/2026-08-12-knowledge-library-reader-redesign.png`
- Same-state implementation: `output/knowledge-library-reader-fidelity/knowledge-reader-1586x992.png`
- Comparison: `output/knowledge-library-reader-fidelity/comparison-1586x992.png`

final result: passed
```

Use `final result: blocked` if the two same-state images cannot be captured or compared.

- [ ] **Step 4: Run final focused verification**

```powershell
npm.cmd run smoke:knowledge-reader-fidelity-ui
npm.cmd run smoke:knowledge-library-reader-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:cross-surface-ui
npm.cmd run smoke:slate-theme
npm.cmd run smoke:markdown-security
```

- [ ] **Step 5: Run the full repository gate**

```powershell
npm.cmd run smoke:all
git diff --check
git status --short --branch
```

Expected: `smoke:all` reports all suites passing; diff check is silent; only intentional tracked changes remain before commit.

- [ ] **Step 6: Commit the accepted QA report**

```powershell
git add design-qa.md
git commit -m "docs(knowledge): record reference fidelity acceptance"
```

- [ ] **Step 7: Handoff with images first**

Show the user the same-state comparison and the `1586`, `1024`, and `760` captures. State any remaining P3 differences plainly; do not claim pixel fidelity beyond the measured and visually inspected evidence.

