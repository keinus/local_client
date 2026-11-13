# Agentic native goals implementation plan

> Use superpowers:executing-plans for this implementation.

**Goal:** Submit a native Codex goal from Agentic and keep the existing conversation running across automatic continuation turns.

**Architecture:** `/goal <objective>` maps to `thread/goal/set` with user provenance. Codex owns scheduling and durable state. The app observes goal and turn lifecycles, preserves the connection until the current turn and goal settle, and pauses the goal when the user stops execution. Ordinary prompts remain ordinary turns. No new retry loop or arbitrary token budget.

**Constraints:** TypeScript/ES2022/CommonJS; preserve full approval and scoped restrictions; Chrome for browser verification; use the configured LAN model and the existing topology workspace/conversation.

**Design choice:** Native API integration is sufficient; model-only prompt instructions cannot reliably establish the requested goal, and an app-managed continuation loop would duplicate Codex scheduling.

- [x] Reproduce missing goal submission and premature shutdown with a deterministic actual Codex fixture (`scripts/smoke-agentic-codex-goals.ts`). Cover completion after two turns, pause/cancel, resume, stopped status, and retained final output.
- [x] Add command routing in `src/agentic/slashCommand.ts` and the existing renderer command menu. Implement lifecycle handling in `src/agentic/codexRunService.ts` and a focused lifecycle module; project native goal state through existing events/completion UI.
- [x] Build and run focused Codex runtime/live/SSH/config/goal and command/UI tests. Review the diff for cancellation and notification races.
- [x] Restart the app, submit the unfinished topology objective to the existing conversation through Agentic, inspect native goal progress and resulting Rust artifacts, and verify the web GUI in Chrome. The integration test reached a running HTTP GUI; the generated topology task remains active and is not declared complete.
- [x] Document usage and report observed remaining failures with code-level remedies. Do not claim the underlying task complete solely because a model says so.

Review focus: resumed active goals can emit events before the request response; goal completion may arrive before final text; cancellation between turns must still pause persisted state; blocked/budget-limited goals must not appear complete; normal and SSH execution must remain compatible.

Verification notes: goal lifecycle/native fixtures, IPC including a >5 KB text attachment, goal UI, normal native runtime/live/SSH/config, Chat/Wiki generation, Electron security and network/resume restrictions passed. The original full Agentic rendering script stalled in its scroll scenario while its window was occluded; it was stopped. The focused goal UI test uses the existing frame-sampling launch flags and passed. Full `smoke:all` was not rerun; the preceding full-approval work recorded an unrelated chat-scroll failure there.

The production window still displayed a Windows firewall confirmation. The real configured-server continuation was submitted using the same desktop coordinator/run service and workspace history persistence, retaining the original native thread. No Windows permission setting was changed.

Shutdown verification: a goal/set commit racing application shutdown left the durable goal active before the fix. Shutdown now awaits the same run cleanup as cancellation instead of independently closing the native client. The new lifecycle reproduction, actual native goal fixtures and IPC smoke passed; the focused read-only review found no cleanup deadlock.

Live verification: the original configured LAN provider and native conversation continued for multiple context windows without approval requests. Rust builds and foreground scanning produced actual LAN nodes/links. Chrome opened `http://127.0.0.1:8760/`; the background process initially showed 14 nodes/0 links because of locale-dependent network collection. Goal repaired that collector and the restarted background server independently returned HTTP 200 with 29 nodes, 48 links, no missing host IPs and no dangling links. The native goal continues its final checks. It runs in the QA process using the app's coordinator/history path, not the restarted main window's coordinator. Evidence, current run metadata, the captured Chrome screenshot and structural proposals are under `D:/study/agentic-qa-evidence/20261113-topology/`. A separate actual-native tool inventory confirmed that this model's fallback metadata omits `apply_patch`; its remedy is documented as a proposal, not implemented in this change.
