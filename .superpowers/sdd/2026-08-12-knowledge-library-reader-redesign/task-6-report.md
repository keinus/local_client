# Task 6 Report: Five-entry data-add state machine and workspace

## Status

Implemented and verified the visible data-add workspace shell. The flow has exactly five entry modes:

- individual `.md`, `.markdown`, and `.txt` files
- pasted text or Markdown
- Markdown folder
- KB ZIP
- blank Wiki

The implementation intentionally stops at the Task 7 boundary. Next and Submit delegate to optional `advanceKnowledgeAddData` and `submitKnowledgeAddData` actions; Task 6 does not perform imports, Source writes, Wiki creation, or change-set submission.

## Implementation

- Added `createKnowledgeAddData()` with lazy state, fixed mode/step validation, text-file classification, Source duplicate review, inclusion state, organization/grouping state, progress/result state, and escaped workspace rendering.
- Ordinary close/reopen preserves the selected mode, current step, candidates, paste draft, and blank-Wiki state. Confirmed `새로 시작` is the only UI action that clears the flow state.
- Kept Source and Wiki organization choices explicit (`source_only` versus `wiki_draft`; per-Source versus combined Wiki grouping).
- Added the dialog overlay host, existing raw Source rows, existing Markdown-folder/KB-ZIP status HTML, and change-set review host plumbing.
- Added delegated open/close/mode/file/paste/include/organization/grouping/combined-title/back/restart actions, focus entry/return behavior, and optional Task 7 Next/Submit delegation.
- Added desktop and full-screen narrow layouts, visible textual statuses, and a 2px `:focus-visible` ring for every workspace control.
- Exposed the existing import helpers as `renderImportStatusHtml`, `renderKbZipStatusHtml`, `currentImportJob`, and `currentKbImportJob` without changing backend behavior.

## TDD record

### State-machine/UI module

1. Added `scripts/smoke-knowledge-add-data-flow-ui.ts` before `add-data.ts`.
2. Ran `npm.cmd run build:node` followed by `node build/scripts/smoke-knowledge-add-data-flow-ui.js`.
3. The brief's one-argument loader example first failed with `Expected value for entry point at index 0 to be a string, got undefined`; the repository helper requires `(repoRoot, relativePath)`, so the test harness was corrected.
4. Re-ran and observed the intended RED: `Could not resolve "renderer/features/knowledge/add-data.ts"`.
5. Added the minimal state machine/rendering implementation and observed GREEN: `{"ok":true,"suite":"knowledge-add-data-flow-ui"}`.

The module smoke covers: initially closed rendering, exactly five modes, dialog semantics, ready/unsupported/empty files, existing raw Source duplicates, candidate exclusion, file/paste/blank-Wiki close/reopen preservation, Source-only and Wiki grouping state, and progress/result transitions.

### Delegated UI behavior

1. Added real `bindKnowledgeEvents()` behavior coverage with an in-memory host and real add-data flow before event integration.
2. `npm.cmd run smoke:renderer-knowledge` produced the intended RED: `data-add open action must render`.
3. Added the minimal delegated listeners and observed GREEN after correcting test-double selector/async behavior.
4. Added an initial-workbench behavior test and observed RED: `workbench render must not activate a closed lazy data-add flow`.
5. Removed the eager `active()` read from the view integration and observed GREEN.
6. Added combined-title typing coverage and observed RED: `combined title input delegation missing`.
7. Moved that transition to the delegated `input` listener and observed GREEN.

The renderer smoke also verifies open/close rendering, focus entry/return, mode changes, paste/tag parsing, file reads, Back, confirmed Restart, and calls to injected Task 7 Next/Submit fakes.

### Contract/baseline corrections

- The first architecture run exposed stale Task 5 allowlists for `toggleExplorerDrawer`, `isExplorerDrawerMode`, and the already-exported view `syncLayout`. Only those existing contracts were aligned; production Task 5 code was not changed.
- The first `smoke:knowledge-wiki-ui` run built successfully, then failed on two stale pre-Task-5 breakpoint assertions. With parent approval, only those assertions were updated to the approved contract: stack mode at `<=760px`, explorer drawer mode at `761-1179px`.

## Final verification

The following were run sequentially from the final working tree and all exited 0:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-add-data-flow-ui.js
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:knowledge-wiki-ui
```

Observed final results:

- TypeScript build: pass
- `knowledge-add-data-flow-ui`: `{"ok":true,"suite":"knowledge-add-data-flow-ui"}`
- `renderer-knowledge`: `{"ok":true}`
- `renderer-architecture`: `{"ok":true}`
- full renderer build inside `knowledge-wiki-ui`: pass
- `knowledge-wiki-ui`: `{"ok":true,"tabs":2,"actions":39}`
- `git diff --check`: pass

## Self-review

- No new dependencies, assets, frameworks, backend calls, IPC contracts, or generated-file edits were introduced.
- User-controlled titles, bodies, statuses, and paths are escaped before rendering; existing trusted status HTML remains delegated to the existing import renderers.
- Source duplicate checks use only the supplied raw Source rows, preserving the Source/Wiki boundary.
- The flow does not open during normal workbench rendering; only the explicit open action activates lazy state.
- Next and Submit remain intentionally inert in the real runtime until Task 7 provides controller actions.
