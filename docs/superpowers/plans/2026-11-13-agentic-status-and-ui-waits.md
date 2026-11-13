# Agentic status projection and UI smoke waits

> **For agentic workers:** Use the approved scope below with test-first implementation.

**Goal:** Fix app-owned status/log presentation and bound Electron UI smoke waits.

**Architecture:** Codex remains authoritative for tool, turn and Goal outcomes. The app keeps status details associated with the status that produced them, displays missing results explicitly, and reloads logs when they become visible. UI test deadlines run in the Node test process, outside the renderer.

**Tech Stack:** TypeScript, ES2022, CommonJS, Electron, existing executable smoke scripts.

**Spec:** The user approved the preceding explanation of items 3 and 4 with “수정해”.

## Constraints

- Preserve existing uncommitted work in this workspace; no commit, release or native Goal policy change.
- Do not infer tool success/failure from a parent run ending or from output text.
- Preserve native result records; distinguish missing responses in the presentation.
- Remove the ambiguous runtime-event count from the log tab; label loaded call counts explicitly.
- Apply background/occlusion flags only to the test process.

## Review focus

- A sparse terminal update must replace details from the previous running state.
- A delayed running snapshot must not replace a newer terminal state or its details.
- An unanswered tool after run termination must remain unknown, and a later real result must replace it.
- A log tab closed during completion must refresh on reopening, including paginated rows.
- A CDP response that never arrives, arrives late, or disconnects must release its pending request.

## Task 1: Status and log presentation

- [x] Add failing assertions to workspace-history and renderer smoke tests for sparse terminal updates and snapshot races.
- [x] Update status/detail merging at state transitions, without adding a completion decision engine.
- [x] Remove the tab count; show loaded-call scope and missing-result status; refresh when reopening logs.
- [x] Verify history, coordinator, renderer, execution-log and real-DOM log view tests.

## Task 2: UI smoke deadlines

- [x] Reproduce an unanswered CDP request with a local WebSocket fixture and an outer test watchdog.
- [x] Add bounded connection/request lifetimes, clear timers and pending entries on all settlement paths, and expose evaluation timeouts to callers.
- [x] Wait for renderer readiness to become true; give the full rendering suite consistent frame-sampling flags and bounded Node-side waits.
- [x] Verify hung/late/disconnected CDP cases and the full Agentic rendering smoke; capture failure context and clean up the owned Electron process.

## Validation record

- RED: stale history detail, mismatched snapshot detail and unanswered CDP request reproduced before their fixes.
- GREEN: Node/renderer build; workspace history; renderer Agentic; history view; desktop coordinator; native execution-log DB; CDP deadlines; real-DOM log view; real Electron hung-promise deadline; full Agentic rendering including event-scroll preservation.
- The renderer readiness check initially returned `false` as success; fixed to wait for a true condition within a Node deadline.
- A bare never-resolving Promise in the deadline fixture was collected by V8. Retaining it on `window` reproduced a true pending evaluation; the request now exits after 100 ms and subsequent evaluations work.
- Fresh read-only review found a prior retry error leaking into sparse terminal status details. Added a failing regression, separated terminal metadata from historical errors, and confirmed renderer smoke passes.
- The first `npm.cmd run smoke:all` stopped at the renderer dependency contract for the new pure `runStatus` module. Registered the two permitted imports and confirmed `smoke-renderer-architecture` passes.
- The full suite rerun passed native Codex permissions, loopback/LAN, Goal lifecycle, IPC, renderer architecture and Agentic usability checks, then stopped at `smoke-chat-usability-ui`: the first user message measured 170 px at a 1280 px viewport against a <= 80 px assertion (scrollTop was 0; visibility was hidden). The same failure reproduced standalone and with the pre-change CDP helper loaded from HEAD in memory. Chat sources/styles were not changed by this task. Full-suite log: `output/agentic-status-ui-smoke-all.log`; baseline evidence: `output/agentic-status-chat-baseline/`.
- Final scoped verification: `node build/scripts/smoke-agentic-rendering.js` passed after all implementation changes; event-scroll position remained 9598 before/after and the original scroll container was retained. Final log: `output/agentic-status-ui-rendering.log`.
- Scope decision: missing-result status is a presentation of received evidence; native stored records and Goal state are preserved. Reopening/refreshing logs reloads the latest received results without restarting native work.
- The WebSocket fixture uses the already installed/locked `ws` 8.22.0; declared it as a direct development dependency with an offline, package-lock-only update. The CDP regression smoke passed again afterward.
