# Task 7 Report: Connect reviewed data-add flows

## Status

Implemented and verified all five data-add adapters against the existing Source, materialize/change-set, Markdown import, KB ZIP import, and blank Wiki editor paths.

- File and paste candidates are saved as raw Sources first. `source_only` ends at Source results; `wiki_draft` materializes each saved Source into the existing reviewable change-set flow.
- Markdown folder and KB ZIP modes reuse the existing picker/job implementations. Completion, failure, and cancellation update the open data-add result in place, and repeated job synchronization is idempotent.
- Blank Wiki opens the existing create editor. Result links close the overlay, load the selected Source/Wiki document, and move focus to the reader heading.
- Apply/reject results are recorded before existing change-set cleanup. Only `applied` and `rejected` are terminal; conflicts remain in review with the existing conflict recovery behavior.
- Empty/blocked candidates, missing combined titles, oversized Source results, and canceled pickers cannot produce false success states.

`review.ts` and `view.ts` needed no Task 7 diff because Task 6 already supplied `renderAddDataChangeSetReviews()` through the existing review renderer exactly at this boundary.

## TDD evidence

Tests were written or strengthened before each production behavior. Representative RED results were:

- adapter contract: `SMOKE FAIL: data-add submit adapter missing`
- real lifecycle: `wait_timeout:add_data_paste_review`
- progress recovery: `SMOKE FAIL: leaving progress must clear busy state`
- focus trap: `SMOKE FAIL: Shift+Tab must wrap to the last data-add control`
- change-set completion: `SMOKE FAIL: data-add apply must preserve applied result paths before cleanup`
- result navigation/focus: `wait_timeout:add_data_source_opened`
- failure handling: `SMOKE FAIL: empty or blocked Source intake must not report success`
- parsed cancellation: `SMOKE FAIL: parsed import cancellation must update the existing inline result`

The optional renderer contract smokes initially rejected the new Task 7 bindings. With parent authorization, only these Task 7 allowlists were aligned:

- import executable bindings: `onMarkdownImportCompleted`, `onKbImportCompleted`
- controller executable bindings: `startBlankWikiFromAddData`, `openKnowledgeAddDataResult`, `saveAddDataSourceCandidates`, `submitKnowledgeAddData`, `advanceKnowledgeAddData`, and the two completion callbacks
- events executable bindings: `trapAddDataFocus`, `synchronizeAddDataChangeSetResult`
- controller public factory members: `advanceAddData`, `submitAddData`, `startBlankWikiFromAddData`, `openAddDataResult`, and the two completion callbacks

The corresponding focused tests were rerun after each minimal production/contract change and passed. The lifecycle test's first reader assertion assumed Wiki markup for a raw Source; inspection showed the existing Source reader uses `[data-wiki-source-body]`, so the test was corrected without changing product markup.

## Final verification

The following commands were run sequentially from the final working tree and all exited 0:

```powershell
npm.cmd run build:node
node build/scripts/smoke-knowledge-add-data-flow-ui.js
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:wiki-raw-ingest
git diff --check
```

Observed results included:

- add-data flow: `{"ok":true,"suite":"knowledge-add-data-flow-ui"}`
- renderer knowledge and architecture: `{"ok":true}`
- lifecycle: the pasted Source-only result reopened `raw/data-add-paste-source.md` with its reader heading focused
- Wiki UI: `{"ok":true,"tabs":2,"actions":39}`
- Markdown folder import: `{"ok":true,"imported":3,"renamed":3}`
- KB ZIP export/import lifecycle: pass
- raw ingest: `{"ok":true,"source_revision":2}`

An initial attempt to run build-producing smoke commands concurrently hit a Windows `EPERM` race while both commands cleaned `build/`. All verification was rerun sequentially; no product failure remained.

## Self-review

- No backend, IPC, schema, dependency, asset, or generated-file changes were introduced.
- No raw candidate is published directly to Wiki; the Wiki-draft branch always calls the reviewed materialize path.
- `source_only` still creates and opens raw Sources without materialization.
- Existing import, conflict, cancellation, and error parsing remain authoritative; Task 7 only adapts their outcomes into flow state.
- Import terminal notifications retain their existing job-ID guards, so repeated synchronization cannot cause duplicate successful result transitions.
- `git diff --check` passed. The only scope additions beyond the brief's production/test list are the two explicitly authorized renderer contract allowlist files.
