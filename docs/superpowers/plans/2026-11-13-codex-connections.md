# Persistent Codex Connections Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Retain compatible Codex processes across Chat and Agentic requests without mixing conversations or weakening cancellation.

**Architecture:** An exclusive runtime pool owns initialized clients, process-lifetime gateways, loaded-thread identities, and idle cleanup. Services lease connections and retain their existing run-local projections and approval handling.

**Tech Stack:** TypeScript ES2022/CommonJS, Electron, bundled Codex 0.167.1, executable smoke scripts.

**Spec:** `docs/superpowers/specs/2026-11-13-codex-connections-design.md`

## Global Constraints

- Preserve the existing dirty working tree; implement in the current workspace and do not commit unrelated work.
- Preserve private CODEX_HOME, credentials, execution permissions, native goals, SSH and RAG behavior.
- Do not replay failed or ambiguously disconnected turns.
- Five-minute idle reclamation; no additional public configuration or UI.

## Review Focus

- Cancellation while process/thread startup is pending must not leave late work running.
- A thread changing policy/provider must not remain loaded in two runtimes.
- Native goal updates and automatic turns may precede the initiating RPC response.
- Old-thread notifications and approval requests must not reach a subsequent lease.
- Shutdown must include starting, active, idle and already-closing resources.

### Task 1: Reusable runtime ownership and Agentic integration

**Files:** create `src/agentic/codexRuntimePool.ts`, `scripts/smoke-codex-connections.ts`; modify `src/agentic/codexRunService.ts` and affected lifecycle smokes.

**Interfaces:** `createCodexRuntimePool().acquire({ key, threadId, handlers, start, signal })` returns an exclusive lease with `client`, `runtime`, `hasThread`, `bindThread`, `forgetThread`, `release`, and `close`. `codexRuntimeKey(value)` hashes configuration. Pool `shutdown()` waits for all owned resources.

- [x] Add a real-runtime smoke asserting the first process remains alive, later requests reuse it, and new conversations have independent histories.
- [x] Run `npm.cmd run build:node` and `node build/scripts/run-electron-node.js build/scripts/smoke-codex-connections.js`; observe the reuse assertion fail.
- [x] Implement pooling, thread reuse, independent gateway lifetime, settled-turn cancellation, settings transitions and shutdown.
- [x] Extend behavioral checks for concurrent requests, startup cancellation, crashes and cleanup; run lifecycle and native goal smokes.

### Task 2: Chat integration and cross-path verification

**Files:** modify `src/codexGeneration.ts`, generation/lifecycle smokes, `package.json`, `scripts/smoke-all.ts`, `docs/agentic-codex-runtime.md`.

**Interfaces:** Chat leases the same runtime primitive, creates an ephemeral thread per generation and unsubscribes it after settlement. Existing install/shutdown exports remain stable.

- [x] Add failing generation reuse, history isolation, override isolation and cancellation-followed-by-success checks.
- [x] Implement process reuse while retaining caller-owned history, schemas, tools and generation settings.
- [x] Update test teardown to explicitly close persistent runtimes.
- [x] Run build, focused Codex/IPC/RAG/embedding smokes, and `npm.cmd run smoke:all`; report any unrelated/environment failures accurately.
- [x] Review the final diff with a fresh reviewer and resolve substantive findings with reproductions.

## Progress and decisions

- User authorization: implement the connection-retention architecture already discussed; no additional approval gate.
- Ruling: use the current working tree because its uncommitted goal/approval changes are required inputs; no branch switching or automatic commits.
- Pre-flight: both services share runtime ownership only; their different thread/history semantics remain unchanged.
- RED: the real-runtime connection smoke failed first on Agentic process exit, then on Chat process exit. Both reuse paths subsequently passed.
- Extended RED: immediate startup cancellation returned the pool's string error instead of AbortError in both services. Each service now preserves its request cancellation contract.
- Focused checks passed: runtime pool ownership/idle/shutdown, Agentic approvals/lifecycle, native multi-turn goals, Chat/RAG/schema generation, MCP/Wiki RAG, and embedding host RPC.
- Final review: independent reviewer found missing approval-mode identity for loaded read-only threads without MCP. The new behavioral regression failed as predicted; runtime identity now includes the effective approval policy.
- Review regression: the identical native runtime smoke passed after the identity fix, including switching a retained read-only thread from automatic to manual approval.
- Full-suite initial run stopped at the legacy-permissions migration fixture: its old injected process was still writing the thread. The fixture now explicitly ends the earlier app session before current-version resume. HTTP/evaluation fixture teardown also closes retained runtimes.
- The next full run passed the build and first 47 suites, then stopped at `smoke-chat-usability-ui` (seeded conversation scroll/height timeout). Continuing the suite list found `smoke-chat-wiki-draft-ui` (draft modal timeout during zoom) and `smoke-long-prompt-rendering` (short editor did not shrink). The first two failures reproduced individually. These UI sources and checks were not changed for connection retention; their failures are recorded without claiming a clean full-suite result.

## Final verification

- Passed `npm.cmd run smoke:codex-connections`: pool ownership, event isolation, idle reclamation, pending-start shutdown, real Agentic/Chat reuse, independent histories, concurrency, cancellation, crash recovery, credential/generation-setting changes, startup cancellation and process cleanup.
- Passed the native runtime, goal, goal-lifecycle, generation, context recovery and network-permission checks, including the approval-mode regression from review.
- Passed the Node/renderer build and focused Agentic RAG, MCP RAG, Wiki RAG worker and embedding-host RPC checks.
- `npm.cmd run smoke:all` did not pass. After its stop, the remaining compiled suite list was executed sequentially without dropping checks: 163 of 170 suite entries passed in aggregate; seven UI entries failed as listed below. No baseline checkout was tested, so these are not asserted to be pre-existing failures.

| Failed suite entry | Observed failure |
| --- | --- |
| `smoke-chat-usability-ui` | Initial conversation scroll/height condition timed out; reproduced individually. |
| `smoke-chat-wiki-draft-ui` | Wiki draft modal save readiness timed out during zoom; reproduced individually. |
| `smoke-long-prompt-rendering` | Short Chat editor did not shrink. |
| `smoke-agentic-project-layout` | Inspector was not to the right of the conversation. |
| `smoke-agentic-rendering` | CDP `Runtime.evaluate` timed out. |
| `smoke-agentic-rendering --task-reset-only` | Expected current-task streaming text was absent. |
| `smoke-knowledge-living-catalog-ui` | Catalog scroll position was not restored. |

Logs: `output/codex-connections-smoke-all.log` and `output/codex-connections-smoke-remainder.log`. UI changes and their repair are outside this connection-retention task; no such changes were made here.
