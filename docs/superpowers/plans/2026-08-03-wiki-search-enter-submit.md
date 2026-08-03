# Wiki Search Enter Submission Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Wiki and Raw Source text filtering run only after an IME-safe Enter submission.

**Architecture:** Keep the existing applied query fields as the source of truth for filtering and IPC cache keys, while adding draft fields for text currently displayed in the inputs. A delegated keydown handler commits one draft at a time and triggers the existing renderer/filter pipeline.

**Tech Stack:** Electron, TypeScript, DOM event delegation, SQLite-backed Knowledge IPC, executable smoke scripts.

## Global Constraints

- Preserve CommonJS-compatible TypeScript style, 2-space indentation, semicolons, and single quotes.
- Do not change generated `build/`, `dist/`, or `output/` artifacts directly.
- Ignore Enter while `event.isComposing` is true or `event.keyCode` is 229.
- Keep non-text Wiki filters immediately applied.

---

### Task 1: Protect Enter-only search behavior

**Files:**
- Modify: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `renderer/app.ts`

**Interfaces:**
- Consumes: the existing `wikiDocSearch`, `wikiRawSearch`, `renderKnowledgeWorkbench()`, and delegated Knowledge view events.
- Produces: `wikiDocSearchDraft`, `wikiRawSearchDraft`, and an IME-safe Enter submission path for both search inputs.

- [x] **Step 1: Write the failing behavior test**

  In the Electron lifecycle smoke, set `wikiDocSearch`, dispatch an `input` event, confirm the target result is still absent, dispatch a composing Enter and confirm it remains absent, then dispatch a normal Enter and wait for the target result.

- [x] **Step 2: Run the lifecycle smoke to verify RED**

  Run: `npm.cmd run smoke:knowledge-kb-lifecycle-ui`

  Expected: FAIL because the current input handler applies the query before Enter.

- [x] **Step 3: Implement separate draft and applied queries**

  Add draft state initialized to an empty string, render the inputs from the drafts, update only drafts from the delegated input handler, and add a delegated keydown branch that applies the appropriate draft on a non-composing Enter.

- [x] **Step 4: Update the static UI contract smoke**

  Replace the obsolete input-rerender/focus contract with assertions covering draft fields and the Enter submission function.

- [x] **Step 5: Run focused verification**

  Run: `npm.cmd run smoke:knowledge-wiki-ui`

  Run: `npm.cmd run smoke:knowledge-kb-lifecycle-ui`

  Expected: both commands exit successfully without `SMOKE FAIL:` output.

- [x] **Step 6: Run renderer build and inspect the diff**

  Run: `npm.cmd run build`

  Run: `git diff --check`

  Expected: TypeScript compilation succeeds and the diff has no whitespace errors.
