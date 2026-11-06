# Agentic Codex Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task-by-task.

**Goal:** Replace the original Agentic engine and system prompts with Codex app-server while retaining the exe/UI and supplying existing RAG evidence.
**Architecture:** Packaged Codex subprocess, JSONL client, thin event/approval adapter and persisted thread IDs. Existing app data and retrieval remain application-owned.
**Tech Stack:** TypeScript ES2022/CommonJS, Electron, Node child_process, Codex app-server 0.167.0.
**Spec:** ../specs/2026-11-06-agentic-codex-design.md

## Global Constraints

- Preserve Electron security and existing exe startup; use Chrome for browser verification.
- No legacy engine fallback or custom Agentic system prompt.
- Preserve RAG enabled/scope/cancellation behavior and source attribution.
- Do not expose credentials or use the developer's Codex home.
- Keep all work in the current checkout on a dedicated feature branch; no publication requested.

## Review Focus

- Fragmented JSONL, child crash and startup timeout: reject all waiting work without automatic side-effect replay.
- Concurrent runs and approvals: route by exact thread/turn/request identity; duplicate decisions cannot execute twice.
- Restart/history: resume the saved Codex thread and avoid resending old history/RAG every turn.
- Provider/auth/workspace isolation: use private config, redact secrets and never run SSH tasks locally.
- Removal completeness: production imports, resource copies and smoke commands must not retain the previous loop or prompt path.

### Task 1: Protocol transport and packaging

**Files:** src/agentic/codexClient.ts, src/agentic/codexProcess.ts, scripts/smoke-agentic-codex-client.ts, package.json/package-lock.json.
**Interfaces:** CodexClient.request(method, params), notify, respond, onNotification/onRequest, close; spawned process exposes stdin/stdout/stderr and exit lifecycle.
- [x] Add and run failing transport smoke: chunk framing, handshake, request rejection, shutdown.
- [x] Implement transport and pinned native executable resolution/packaging.
- [x] Run transport smoke and build:node; verify real executable version and initialization.

### Task 2: Codex run service, RAG and sessions

**Files:** src/agentic/codexRunService.ts, codexEvents.ts, codexSessionStore.ts, codexApprovals.ts, agenticRunService.ts, rag.ts; scripts/smoke-agentic-codex-runtime.ts.
**Interfaces:** execute(options) returns existing run result; onEvent emits UI events; approval broker list/decide/resume; close all clients on shutdown.
- [x] Add failing behavioral cases for streamed result, follow-up resume, cancellation, failed turn, approvals, RAG enabled/disabled and absence of custom system prompts.
- [x] Implement thread/turn lifecycle, UI event mapping, RAG input and private provider configuration.
- [x] Run smoke and controlled real-Codex Responses integration.

### Task 3: App integration and legacy removal

**Files:** src/ipc.ts, src/chatService.ts, src/agentic/desktopRunCoordinator.ts, renderer/features/agentic/run-controller.ts, agenticConfig.ts, SSH transport; old runtime/tool/prompt consumers and smoke manifests.
- [x] Add IPC/config/lifecycle/SSH coverage around the new interfaces.
- [x] Route both entry points, approvals and shutdown to Codex; retain UI behavior and app-owned data.
- [x] Remove original model/tool loop, prompt builder/resources and exclusively dependent code/tests; preserve shared retrieval and UI services.
- [x] Run build and relevant IPC/config/security/MCP/RAG checks; Chrome unavailable under Work settings, actual Electron UI verified instead (no browser fallback).

### Task 4: Documentation, review and completion audit

**Files:** README.md, manual.md, packaging checks and this plan.
- [x] Document runtime dependency, provider Responses requirement, settings, RAG and upgrade implications.
- [x] Review all changes with a fresh reviewer; fix material issues and rerun affected checks.
- [x] Audit each requirement against current source and runtime evidence; report actual model/UI/environment limitations without claiming unsupported success.

## Progress

- Baseline: clean main at 8d3a297; build:node and smoke-agentic-run-service passed.
- Ruling: implement on a dedicated branch in the current checkout to reuse existing native dependencies and keep the user's workspace directly reviewable.
- Ruling: use the existing OSS endpoint; this is not an OpenAI cloud API/key provisioning task.
- Task 1: transport smoke and actual Codex 0.167.0 initialization passed. Windows directory packaging passed; packaged binary resolution and stdio initialization passed without a global install (`smoke-agentic-codex-package`). The first package check failed against the old package as expected; one post-build run exposed a transient Windows cleanup lock, then bounded cleanup retries passed. This verifies bundled runtime startup, not the complete UI migration.
- Task 2: mock lifecycle/RAG/session/approval tests and two real turns against a controlled Responses endpoint passed. Remaining: workspace permission mapping, MCP secret/config transport, selected skills, execution-log integration and real tool execution.
- Task 3: both entry points use the Codex run service; old approval command replay removed. Removed 73 unreachable engine sources and 13 Agentic prompt resources. Full clean build passed; legacy smoke consumers still require migration before full verification.
- Task 3: added remote SSH process transport, cancellation and pinned Codex version preflight. `smoke-agentic-codex-ssh`, `smoke-agentic-ssh2-connection` and `smoke-agentic-ssh-session` passed. Remote credentials travel on stdin and remote CODEX_HOME is separate from the local path. A real SSH host has not been exercised; remote provider reachability and MCP path handling remain to resolve.
- Task 2 follow-up: explicit native filesystem permissions, MCP credentials in protocol config (not argv), selected skill inputs, scoped MCP selection, tool execution logging and real native tool execution now pass focused tests. Real Windows MXC execution writes inside the workspace and denies `.env` access. Native process environment strips this host's Codex runtime PATH injections.
- Task 3 follow-up: real IPC lifecycle/history/cancellation/provider-failure tests pass; real HTTP Agentic RAG retrieval against a controlled Responses endpoint passes, including long-tail evidence and disabled RAG. Runtime settings now show Responses, RAG and approval timeout; obsolete engine-only controls removed. Retired 96 obsolete engine tests while porting shared coverage. Long input, source-contract and remaining smoke manifests are being migrated.
- Remaining: native UI event projections, Windows fallback/readiness, SSH provider/MCP reachability, remaining tests/docs, Chrome verification, packaged rebuild, fresh review and final audit. A real SSH host and production OSS model have not been exercised. No release or commit has been performed.
- Follow-up verification: long text/text attachments/valid PNG images pass seven real IPC-to-Codex cases. An old corrupt PNG fixture caused native decoding failure; a generated valid PNG now verifies image delivery/dimensions. HTTP workspace validation, native streaming and downstream cancellation pass. Legacy replay-message builders removed from IPC. Obsolete completion fixtures and four more engine-specific scripts retired; completion UI smoke now uses real Codex/Responses.
- UI projection: native plans map to existing TODO snapshots, validated local image artifacts deduplicate, approval events share tool step IDs, nonzero command exits count as failures. Native runs display Codex response completion and actual command exit results; historical completion evidence remains readable. Image/plan, renderer Agentic, workspace UI, entry-contract and actual Electron completion-button tests pass.
- Windows: native readiness returns `ready` on this PC. Added read-only diagnostics and an explicit setup button/IPC for other PCs; no privileged setup was executed. Unit tests cover setup success/rejection without elevation. Native live test still passes including workspace write and `.env` denial.
- Extensions: pinned real Codex loads an explicitly selected skill and discovers/calls the configured local MCP tool. New Responses namespace tool shape (`namespace: mcp__fixture`, `name: ping`) is covered. Fake host-profile skill is absent from model input. Generic config, IPC trusted-sender boundary, Electron security, main lifecycle, upstream architecture, error diagnostics, generation settings and Qwen shared-parser checks pass. Admin renderer checks updated and now pass. MCP RAG, Wiki RAG worker and embedding host RPC pass.
- SSH remaining: added and tested `forwardLocalPort` reverse SSH forwarding with remote loopback binding, byte transport, ownership and abort cleanup. It is not yet wired to the Codex service. Next implement a per-run authenticated local Responses/MCP gateway over that tunnel so remote Codex can use existing local model/MCP endpoints. Remote Codex must still execute on the remote host; no local shell fallback.
- Final remaining work: gateway integration/tests; native interactive question behavior; deeper permissions/approval edge cases; docs (README/manual/spec/PRD/MCP and old runtime guides still describe the removed engine); clean build/full relevant smoke suite; Chrome visual inspection; refreshed packaged binary test; independent reviewer and requirement audit. Active work has not been declared complete.

- SSH gateway completed: authenticated per-run Responses and MCP proxy is wired into remote Codex via a loopback reverse SSH tunnel. Controlled tests verify payload/SSE/auth preservation, scoped MCP, origin rejection and cleanup. No real SSH host was used.
- Documentation updated: README/manual/spec/PRD/MCP/RAG/runtime guides now describe native ownership and first-install full-package requirement. Documentation contracts pass.
- Chrome check: CUA inventory returned no browsers and `Local browser use is disabled in Work settings`; no browser fallback was attempted. Actual Electron completion UI passed with pending/completed screenshots saved in the OS temp directory and visually inspected. First viewport is legible with existing layout and controls.
- Full regression collection is running; final status will be recorded below. Existing renderer API/contrast test failures are being separated from migration regressions.
- Fresh-context review completed by final_review (gpt-6-astra): four Important issues, no established Critical issues. Empty readRoots, approval execution ownership, native question visibility, and SSH MCP error content entered one fix pass. Reproductions failed before changes; config, broker/runtime and gateway focused tests now pass. Native question integration verification remains pending.
- Ruling: explicit native question handoff uses the existing transcript and follow-up composer, interrupts the current turn and resumes the same native thread on the user's reply; MCP forms cancel with an explanation. This keeps the existing UI and never invents an answer. Cost: questions end the current turn instead of a modal response within that turn.
- Ruling: an explicitly empty readRoots policy fails before native startup instead of synthesizing workspace-wide permission. Cost: such a workspace requires policy adjustment before Agentic can run.
- Final: minor (deferred): cancelling an opening SSH forward can leave its 15-second timeout timer alive until callback/timeout; the operation itself already rejects and forwarding cleanup remains bounded.
- Final: Ruling: production OSS quality and actual SSH-host behavior remain unverified because those environments were not exercised; controlled protocol tests are reported separately. Cost: deployment-specific model/SSH incompatibilities may remain.
- Final: Ruling: unrelated pre-existing renderer API expectation and contrast failures do not justify UI redesign in an engine migration; baseline evidence and rerun outcomes will be reported. Cost: those unrelated full-suite failures can remain.
- Final: Ruling: retired completion adjudication and workflow prompts stay deleted, as required by native Codex ownership. Cost: historical engine-specific evaluation behavior is not reproduced.

- Final fix verification: `smoke-agentic-codex-config`, `smoke-agentic-codex-runtime` (including duplicate IDs, decline/expiry and handoff), `smoke-agentic-codex-gateway` all passed after their failing reproductions. Pinned real Codex question handling initially returned `request_user_input is unavailable in Default mode`; enabling its bundled `default_mode_request_user_input` feature produced a visible question, no extra model request before the user reply, and successful same-thread continuation (six controlled model requests overall).
- Additional reproduced startup defect: simultaneous Windows diagnostics and first run failed native SQLite initialization in the same private home. Captured fixture-only stderr established the cause. Startup serialization now covers diagnostic shutdown and run thread initialization, not the ongoing turn; the real Electron completion test passed afterward. Temporary generated-file diagnostics were restored and a full clean build followed.
- Final full regression collection executed all 165 suites: initial four failures were renderer API expectation, transient light-theme contrast, old-engine error-surface expectations, and native first-start collision. Contrast passed an isolated rerun; error-surface was migrated to native failure/stream termination and passed; the first-start fix passed the same Electron test. The remaining renderer API test fails on unchanged HEAD source/test files (`syncComposerStatus` omitted from its expected factory list). Full suite is not reported as green.
- Final clean build passed. Ten focused Codex/protocol/config/runtime/live/extension/Windows/SSH/gateway/IPC/error suites and the 15-document contract check passed against the rebuilt output. Native error retries are Codex-owned; the application does not replay the turn. Package build/check is currently running.

- Final package verification: Windows directory build and packaged Codex stdio initialization passed. The generated dist/win-unpacked/PrivateArchive.exe itself passed the completion UI flow with isolated data, native Responses request, pending/cancel controls, visible answer and re-enabled run button; screenshot saved in OS temp and visually inspected. No global Codex install was used.
- Final audit: UI/exe retained; legacy engine and 13 prompt files removed; RAG evidence/cancellation retained; native skills/MCP, thread history, approvals, remote transport and private provider config covered. Ten focused suites, docs contract, final build and packaged exe UI passed. Of the 165-suite collection, three initial failures passed after fixes/reruns; one unchanged renderer architecture expectation remains failing. No production OSS endpoint or real SSH host was exercised. No commit, push, merge or release performed; current branch retains the reviewable changes.

- Test-release preparation: user explicitly requested a separate branch, commit and test release. Created `codex/agentic-app-server-test` and selected `0.7.17-codex.0` for a GitHub prerelease with a full Windows zip, because the new native executable cannot be delivered by app.asar alone.
- Actual OSS endpoint verification completed after the earlier audit: Qwen3.8 Flash Next passed native dialogue (44s), CSV read/write/verification (78s), real Wiki RAG evidence/source response (21s), and same-thread recall without new retrieval (7s). Test data was synthetic and application settings were unchanged.
- Release verification maintenance: the existing renderer contract's missing `syncComposerStatus` entry reproduced a failure, then adding the already-exported member made the same test pass. Product UI behavior was unchanged. This resolves the previously reported baseline failure for this test release.
- Test-release regression: `npm.cmd run smoke:all` completed successfully with all 165 suites at `0.7.17-codex.0`, including the renderer architecture and contrast checks. This supersedes the earlier incomplete full-suite result. Windows zip packaging and packaged-executable verification follow this commit before publication.
