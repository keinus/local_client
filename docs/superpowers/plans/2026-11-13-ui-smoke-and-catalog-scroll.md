# UI smoke execution and catalog scroll restoration

> **For agentic workers:** Use superpowers:executing-plans to implement these tasks inline.

**Goal:** Make the seven reported UI checks reliable and preserve the Wiki catalog position across reader return and overlapping renders.

**Architecture:** A shared test-only Electron argument list keeps UI frames active while the test window is covered. Catalog render/return paths restore their scroll state before another render can capture an uninitialized position; later work must not overwrite newer user scrolling.

**Tech Stack:** TypeScript ES2022/CommonJS, Electron, existing executable smoke scripts and real renderer DOM.

**Spec:** The preceding UI failure analysis and the user's instruction “수정해”. No new product feature or public setting is requested.

## Global constraints

- Preserve all existing Codex, Goal, approval, status and log changes in the working tree.
- Apply background-frame settings only to test processes, never normal application startup.
- Keep real click, input, zoom, layout, history and native IME assertions; do not suppress failures.
- Do not commit, release or modify unrelated product behavior.

## Review focus

- Covered windows must continue rendering, without changing normal app power behavior.
- A delayed render cannot capture the temporary zero position of a newly created catalog.
- Restoring an old snapshot cannot undo a newer user scroll or navigation.
- Reader return preserves focus and works when document loading or rendering overlaps.
- The long-input test must still exercise native composition, paste, undo and redo.

### Task 1: Consistent UI smoke execution

**Files:** `scripts/cdp-smoke-utils.ts`, `scripts/chat-usability-smoke-utils.ts`, `scripts/smoke-agentic-rendering.ts`, `scripts/smoke-knowledge-living-catalog-ui.ts`.

- [x] Observe the existing failures and compare test-only frame settings. Prior diagnosis recorded stopped frame counters, 240 px versus 45 px editor height, missing versus 300 px inspector, and successful full Wiki modal and Agentic rendering checks.
- [x] Export one shared Electron UI smoke flag list and use it at the three launch sites covering the seven checks.
- [x] Build and run the affected checks sequentially; investigate remaining failures without weakening assertions.

### Task 2: Catalog scroll restoration

**Files:** `renderer/features/knowledge/view.ts`, `renderer/features/knowledge/events.ts`, `renderer/features/knowledge/library.ts`, `scripts/smoke-knowledge-living-catalog-ui.ts`.

- [x] Add a deterministic real-DOM regression for overlapping catalog renders, reader return, and user scrolling before queued callbacks settle; observe RED.
- [x] Fix the earliest state/DOM mismatch with the smallest change; observe the same regression GREEN.
- [x] Verify the complete catalog/reader UI check, related renderer/RAG checks, and `npm.cmd run smoke:all`.
- [x] Obtain one final fresh-context review and resolve substantive findings with reproductions.

## Progress and decisions

- Ruling: continue in the current workspace because the user requests fixes to the current combined working state, including authorized but uncommitted prior changes. Do not create a checkout that omits those inputs, stage them or commit them.
- Ruling: preserve existing assertions and distinguish any new failure from the seven historical failures. Passing a reduced diagnostic is not a passing full suite.
- Before this task, diagnostics showed catalog restoration writing 220, then a general render writing stale 0, then another restoration writing 220. Even with frame throttling disabled, the return position sometimes remained 0 after 1.5 seconds.
- RED: `node build/scripts/smoke-knowledge-living-catalog-ui.js --scroll-restore-only` observed `{initial:220,afterRenders:0,afterNewScroll:0,afterReturnScroll:0,focusRestored:false}`.
- After restoring scroll synchronously, overlapping renders retained 220 and newer user scrolling retained 80. Reader return still failed because the return snapshot changed an unset sort direction to `asc`, changing the cache key and replacing the loaded catalog with an empty loading state.
- Preserving the original sort direction and removing delayed snapshot writes made the same regression GREEN: `{initial:220,afterRenders:220,afterNewScroll:80,afterReturnScroll:80,focusRestored:true}`.
- Additional RED: the full long-input smoke timed out while submitting 99,999 characters in one `Input.insertText` call. A controlled run with bounded native input requests passed every original IME, undo/redo, clipboard, virtualization, height and layout assertion. The shared test input helper now sends 4 KiB chunks, preserves surrogate/CRLF boundaries and still submits empty text to clear a selection. No editor production code changed.
- Node/renderer build, renderer Knowledge smoke, CDP deadline smoke and `git diff --check` passed.
- The sequential seven-check run passed six checks and exposed a later Wiki editor click failure: its viewport-visible center was clipped by the modal body and landed below the editable area. The click helper now intersects ancestor clipping boxes and retains native pointer events and hit testing. The same full Wiki modal smoke then passed, including empty-field validation and actual save. All seven checks have passed individually; the final full-suite run is in progress.
- The single final reviewer identified one Important issue: a document response arriving after Back replaces the catalog DOM and loses the restored row focus. Reproduced with real IPC by opening and returning in one JS turn, then awaiting the subsequent render. RED preserved scroll 80 but lost both the returned-row focus and a newer row selection. The view now preserves only the currently focused catalog row during synchronous replacement. The same check is GREEN for the returned row, a newly selected row, and the search field; all retain scroll 80.
- Review ruling: no additional review round. Existing CDP deadline, Goal/status and reader/modal behavior outside this change remain out of scope. Native OS clipboard coverage was not added; existing native IME and undo/redo plus clipboard-event assertions remain intact.
- The first aggregate run was intentionally stopped before completion to incorporate this regression and fix. It is not counted as a passing run. A fresh complete aggregate run follows the final code changes.
- Final validation: `npm.cmd run smoke:all` completed with exit code 0 and `{ "ok": true, "suites": 174 }`. This includes the original seven UI failures, the full catalog regression, renderer/RAG coverage and the preceding Codex connection changes. Log: `output/ui-fix-smoke-all-final.log`; catalog evidence and screenshots: `output/knowledge-living-catalog/`. No commit or release was made.
