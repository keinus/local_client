# Wiki Agent Authoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Run autonomous long-document Wiki authoring with one click, optional additional instructions and optional source review.

**Architecture:** A dedicated restricted Codex task in the import worker reads the immutable source and writes resumable Wiki drafts through three dynamic tools. The import service owns persistence and validates source coverage, assets and immutable size receipts. Existing editor/save routes remain the product surface.

**Tech Stack:** Existing TypeScript ES2022/CommonJS, Electron utility process, bundled Codex app server, SQLite, existing model tokenizer.

**Spec:** `docs/superpowers/specs/2026-11-12-wiki-agent-authoring-design.md` (approved for implementation by the user on 2026-11-15).

## Global Constraints

- Target 16,000 tokens, maximum 20,000 including metadata; no packing or generation-time AI review.
- Source information/order is preserved; natural topic boundaries determine documents, no fixed page count.
- Only read_document, write_wiki and finish_wikis are available. No shell, filesystem, MCP or user skills.
- One active authoring task; up to 64 model requests per run, 200 documents, bounded correction with retained checkpoints.
- Same configured provider/model; never fall back to a legacy composer or another provider.
- Completed chunks survive cancellation/restart; configuration/source changes cannot reuse incompatible state.
- Manual saving remains explicit. Unverified size does not mean validation passed; old v2-v4 drafts remain supported.
- Existing unrelated working tree changes are preserved. Use this checkout without committing or publishing unrelated work.
- Browser verification uses Chrome only.

## Review Focus

1. A long table/code block requires multiple append calls without being truncated or split into tiny Wikis (Task 1).
2. A late tool result after cancel and duplicate chunk delivery must not change accepted content twice (Task 1).
3. Concurrent edits/save during optional review must stay possible and stale results must be rejected (Task 2).
4. Saved v5 edits and ZIP round trips must retain the original size policy (Task 2).
5. A single button click and empty optional prompt must work for both manually pasted and imported sources (Task 3).

### Task 1: Restricted authoring runner and durable draft contract

**Files:** New `src/knowledge/wikiAgentRunner.ts`, `wikiAgentTools.ts`, `wikiSizePolicy.ts`, `resources/prompts/wiki/author-agent.system.md`, `scripts/smoke-knowledge-wiki-agent.ts`.

**Interfaces:** `composeWikisAgent(options)` consumes existing composer options plus `dataRoot`. It returns `{compositionVersion:5, mode:'llm', model, promptVersion, items, imageAnalysis, excludedSources:[], usage, audit, sizePolicy}`. Items carry title/tags/summary/body, sourceRanges/first/last, exact hashed primary sourceSpans, sizePolicy and sizeReceipt. Existing checkpoint get/put and onWikiCompleted callbacks persist progress. Size helpers expose asynchronous measurement and synchronous receipt validation for edited drafts and saved documents.

- [x] Add failing smoke cases for multi-document output, append/idempotency, EOF/coverage, malformed calls, unknown assets, size bounds, missing tokenizer, cancellation, restart/config mismatch, and bounded context recovery.
- [x] Implement isolated Codex client/process/gateway lifetime using existing modules and an injectable transport for deterministic smoke testing. No shared runtime behavior changes.
- [x] Implement source reads and transactional chunk writes, checkpoints after accepted writes, original model identity size measurements and explicit finish validation.
- [x] Verify build and targeted smoke; inspect implementation against the approved design before integration.

### Task 2: Import, review, persistence and size validation

**Files:** `src/knowledge/importService.ts`, `coverageValidator.ts`, `wikiComposer.ts`, `src/wikiStore.ts`, relevant import/archive smoke scripts.

**Interfaces:** New automatic generation delegates to Task 1. Existing v4 review remains reusable for v5 sourceSpans. Size policy/receipt are stored in source-span details and document metadata without secrets.

- [x] Add regression coverage for v5 generation with no AI review, save before review, stale review results, edit invalidation and existing-Wiki splitting.
- [x] Switch new automatic generation to v5, enforce one task, retain complete/partial checkpoints, allow editable drafts with unresolved size.
- [x] Run optional review without changing the session to planning; compare original item hashes before accepting its result.
- [x] Preserve size policy across edit, save and archive; validate final text before committing to SQLite.
- [x] Verify import-generation, import-IPC, asset and KB ZIP smoke commands.

### Task 3: One-click UI and documentation

**Files:** `renderer/features/knowledge/rich-import.ts`, `wiki-workspace-view.ts`, `quality-view.ts`, relevant renderer smoke scripts, README/manual/spec documentation.

- [x] Pin one-click behavior and optional instructions/review in renderer smoke checks.
- [x] Make AI로 정리 start generation from the current editor. Move 추가 요청 to a separate optional tool, expose 원문 대조 as an independent action, retain original text undo.
- [x] Show source preparation, writing and editable completed drafts without calling unreviewed results quality-approved.
- [x] Update documentation to explain v5, provider requirements and optional review.
- [x] Run renderer/build and Chrome verification; capture a screenshot.

### Task 4: End-to-end verification and review

- [x] Run node/renderer builds and all affected smoke checks; rerun failures after repair in this checkout.
- [x] Exercise bundled Codex with a local tool-capable fixture provider; test long-document authoring without legacy generation stages.
- [ ] Use configured live model for timing/quality comparison when available, keeping synthetic test results distinct from real-model evidence. **Not executed:** the configured private model endpoint timed out; no quality, 80% sizing, or speed claim is made from fixtures.
- [x] Review the complete scoped diff, repair findings and report any unexecuted checks with reasons.

## Execution notes

- 2026-11-15: User explicitly approved the existing design and requested implementation. No further design approval is needed. Current checkout contains unrelated active Agentic work; preserve it and keep changes scoped.
- Node and renderer builds passed. The core smoke exercises the actual bundled Codex with a local Responses provider, including a long fenced-code append, cancellation and same-thread resume, unavailable native-tool rejection, request budgets and three request deadlines.
- The v5 integration smoke covers optional review, edits/save during review, discarded stale reports, saved-document comparison without generation, trusted completed-draft recovery, changed-condition recovery, final size checks and ZIP policy preservation. The import-IPC smoke uses the real isolated worker and restricted Responses tool loop.
- The lifecycle smoke verifies shutdown waits for author and review cleanup; parent discard plus actual asset GC retains original HTML/text/image attachments; duplicate image references recover safely; original-model size measurement protects asset edits and title changes.
- Chrome desktop/mobile checks passed for a long pasted source with one click and empty instructions, imported sources, explicit batch save, saved-Wiki comparison, editing and saving while comparison runs, cancellation and resume. Latest screenshots: `C:/Users/keinu/AppData/Local/Temp/knowledge-import-ui-evidence-qbnAaa/agent-one-click-desktop.png` and `generated-mobile.png` in the same directory.
- Legacy compatibility checks passed: import generation, KB lifecycle UI, workspace, assets, KB ZIP, simple composition, fidelity and review verification. Document contracts and prompt resources passed. The core implementer also verified existing Codex live/context/extensions and timeout fixtures after the opt-in gateway additions.
- Review findings repaired include graceful child cleanup, size-policy restoration and tokenizer reconnection, saved-source comparison, attachment reachability, retained old completed drafts, optional-review navigation races, and title-edit size validation. Backlink rewriting now measures v5 changes before the transaction and revalidates the exact content at commit. Single, atomic, folder and bulk moves, concurrent edits and an explicit final body with a self-link passed the extended lifecycle smoke.
- Final node build and direct Electron runs of the lifecycle, integration and Wiki management suites passed after the last store changes. Existing wiki-store/wiki-lifecycle compatibility runs passed in the Electron Node wrapper; plain Node cannot load this workspace's Electron SQLite native module, so it is not the supported invocation for those suites. No commit, push, package release or application restart was performed.
- Final independent review found no remaining blocking correctness finding in the scoped implementation. The review record is `output/wiki-agent-review-report.md`; real-model preservation quality, exact target sizing and speed remain unverified because the configured endpoint was unavailable.
