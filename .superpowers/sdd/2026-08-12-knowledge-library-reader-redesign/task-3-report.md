# Task 3 Report: Wiki Search Result Mode and Keyboard Navigation

## Implementation

- Added `library.searchResultRows(rows, query)` to normalize matching Wiki rows into title, path, contextual snippet, up to three tags, and original freshness-bearing row data.
- Replaced the Wiki explorer tree with an accessible in-place result list while a query is active. The list uses `role="listbox"`, direct result buttons with `role="option"`, active result state, and freshness badges.
- Added search input ARIA wiring: `aria-controls`, `aria-activedescendant`, and `aria-expanded`.
- Added delegated Wiki search keyboard behavior: ArrowUp/ArrowDown wrap the active result while retaining input focus, Enter opens the active (or first) result with IME composition protection, and Escape clears the applied/draft query and restores the tree.
- Routed result clicks through the existing document selection/loading path. Search list scroll state is captured/restored across detail renders.
- Exposed `restoreInputFocus` from the Knowledge view and passed it through the feature event actions; retained `refreshInputFocus` for folder drafts.
- Added scoped list/result keyboard-focus styles and smoke coverage for the helper, DOM/ARIA contract, keys, and re-render focus retention.

## TDD Evidence

### RED

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Observed expected failures:

```text
SMOKE FAIL: Knowledge library API changed: ... searchResultRows ... missing
SMOKE FAIL: Wiki search results should expose a listbox
```

An additional narrow focus-retention smoke initially failed with:

```text
SMOKE FAIL: Wiki search input should retain focus after rerender
```

### GREEN

Final prescribed suite:

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Results:

```text
smoke:renderer-knowledge: {"ok":true}
smoke:knowledge-wiki-ui: {"ok":true,"tabs":2,"actions":39}
build:node: exit 0
smoke-knowledge-library-reader-ui: {"ok":true,"suite":"knowledge-library-reader-ui"}
```

## Self-Review

- `git diff --check` completed with no whitespace errors.
- No dependencies, assets, generated files, or Electron security settings changed.
- Search Enter retains the existing IME composition guard and result clicks reuse the normal selection/load contract.

## Review Round 1

### Fixes

- Reset `wikiSearchActiveIndex` when `#wikiDocSearch` input changes, preventing a prior query's active result from carrying into a new query.
- Made Enter validate the active index against the current result count and select the first current result when the index is stale.
- Passed `tree.filteredPages` through the event actions so keyboard result lookup uses the active Wiki result set.
- Added `role="combobox"` and `aria-autocomplete="list"` to the Wiki search input.

### TDD RED

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Observed expected failures:

```text
SMOKE FAIL: changing a Wiki search query must reset its active result
SMOKE FAIL: Wiki search input should expose combobox semantics
```

The new renderer-knowledge smoke invokes the actual delegated input and keydown listeners, proving that a stale index of `5` is cleared on query input and that Enter opens `wiki/narrow.md` when the current result set contains one row.

### TDD GREEN

```powershell
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run build:node
node build/scripts/smoke-knowledge-library-reader-ui.js
```

Results:

```text
smoke:renderer-knowledge: {"ok":true}
smoke:knowledge-wiki-ui: {"ok":true,"tabs":2,"actions":39}
build:node: exit 0
smoke-knowledge-library-reader-ui: {"ok":true,"suite":"knowledge-library-reader-ui"}
```
