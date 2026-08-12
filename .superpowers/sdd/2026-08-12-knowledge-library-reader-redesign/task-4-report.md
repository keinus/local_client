# Task 4 Report: Dominant Wiki Reader and Document Info

## Implementation

- Replaced the legacy Source/outline drawer state and layout methods with `wikiDocumentInfoDrawerOpen`, `toggleDocumentInfo(open?)`, and `closeOverlays()`; hydration now closes both responsive overlays.
- Consolidated Source context, backlinks/outlinks/tags, path/revision metadata, heading outline, and lint into one non-modal `role="complementary"` document-info drawer.
- Reduced the reader command surface to edit and document info, while retaining stale Source review directly under the header and keeping AI edit, new Wiki, move, lint, and delete under management.
- Restored per-document reader scroll after Markdown rendering and persisted captured reader scroll. Document, result, Source, system, lint, linked-page, and edit selections now persist before rendering.
- Added `.wiki-document-canvas` to reader and Wiki editor surfaces. Editor title/tags/management remain above the Markdown body; path/type/category/order moved under a management disclosure; save/cancel use sticky actions without changing draft baselines, revision payloads, conflict handling, or dirty-navigation confirmation.
- Added the scoped 860px reader/editor measure, 17px/1.7 prose, dark table cells, and sticky editor actions. Shared Markdown surfaces in `80-markdown.css` already used dark v3 tokens, so no shared Chat styling change was needed.
- Updated renderer state fixtures and exact architecture contracts, including pre-existing Task 2/3 `restoreInputFocus`, explorer/search renderers, and `searchResultRows` members exposed by the current branch.

## Files

- `renderer/state.ts`
- `renderer/features/knowledge/editor.ts`
- `renderer/features/knowledge/events.ts`
- `renderer/features/knowledge/layout.ts`
- `renderer/features/knowledge/view.ts`
- `renderer/styles-v3/60-knowledge.css`
- `scripts/fixtures/renderer-state-defaults.ts`
- `scripts/smoke-knowledge-library-reader-ui.ts`
- `scripts/smoke-knowledge-wiki-ui.ts`
- `scripts/smoke-renderer-architecture.ts`
- `scripts/smoke-renderer-knowledge.ts`
- `scripts/smoke-renderer-state.ts`

## TDD Evidence

### RED

The updated contracts were run before production changes and failed for the intended missing behavior:

```text
smoke:renderer-knowledge: Knowledge layout API changed; legacy closeDrawers/two-toggle API returned
smoke:knowledge-wiki-ui: single document-info toggle missing
smoke:renderer-architecture: single document-info toggle missing
smoke-knowledge-library-reader-ui: document-info action missing
smoke:renderer-state: state property count changed: 222
smoke:renderer-knowledge (scroll behavior): reader scroll events must persist the selected document position
```

### GREEN

Fresh final verification:

```text
npm.cmd run smoke:renderer-state                 PASS {"ok":true,"properties":220}
npm.cmd run smoke:renderer-knowledge             PASS {"ok":true}
npm.cmd run smoke:renderer-architecture          PASS {"ok":true}
npm.cmd run smoke:knowledge-wiki-ui              PASS {"ok":true,"tabs":2,"actions":39}
npm.cmd run smoke:markdown-security              PASS {"ok":true,"mermaidVersion":"^11.16.0","domPurifyVersion":"^3.4.11"}
npm.cmd run build:node                           PASS (exit 0)
node build/scripts/smoke-knowledge-library-reader-ui.js
                                                   PASS {"ok":true,"suite":"knowledge-library-reader-ui"}
```

## Self-Review

- `git diff --check` completed with no whitespace errors.
- No dependencies, assets, generated files, Electron security defaults, editor baseline keys, expected revision payloads, or conflict branches changed.
- Legacy drawer state, methods, renderer names, and event selectors are absent from production sources.
- Stale Source warning/review, dirty navigation, Markdown sanitization, and change-set review remain covered by the prescribed regression suite.

## Review Round 1

### Fixes

- Kept the live reader DOM intact when an outline entry is activated. The handler now scrolls the existing heading, closes document-info state, removes only the document-info layer, and updates the trigger's expanded state without calling `renderKnowledgeWorkbench()`.
- Moved primary Edit and Document Info controls into the same Wiki header toolbar as freshness/management badges. The stale Source warning remains immediately after the unified header, and the following command strip now contains only the management disclosure.
- Added delegated click behavior coverage proving outline navigation does not rebuild/detach the reader, plus real rendered-reader HTML coverage proving badges and primary commands share the header and do not remain in the management strip.

### TDD RED

Command:

```powershell
npm.cmd run smoke:renderer-knowledge
```

First behavior failure:

```text
SMOKE FAIL: outline navigation must not rebuild or detach the reader
```

After the outline fix, the rendered-reader fixture was completed and the second behavior failed as intended:

```text
SMOKE FAIL: reader primary commands must share the badge header
```

### TDD GREEN

Commands and exact success results:

```powershell
npm.cmd run smoke:renderer-knowledge
# {"ok":true}

npm.cmd run smoke:knowledge-wiki-ui
# {"ok":true,"tabs":2,"actions":39}

node build/scripts/smoke-knowledge-library-reader-ui.js
# {"ok":true,"suite":"knowledge-library-reader-ui"}

npm.cmd run smoke:renderer-architecture
# {"ok":true}

git diff --check
# exit 0, no whitespace errors
```

### Review Notes

- The reader and Markdown mount are not replaced during outline navigation, so the scheduled reader-scroll restoration path is not invoked by the outline click.
- Stale warning placement, drawer contents, change-set review, editor/conflict behavior, and deferred focus work were not changed.
