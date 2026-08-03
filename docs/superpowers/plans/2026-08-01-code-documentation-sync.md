# Code and Documentation Synchronization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the repository's maintained Markdown documentation into agreement with the `personal-archive-desktop` 0.6.23 implementation.

**Architecture:** Treat application source, package scripts, preload/IPC contracts, and smoke tests as the source of truth. Update user guidance, product requirements, technical architecture, MCP design, RAG notes, and the QA baseline without editing generated artifacts or changing runtime behavior.

**Tech Stack:** Electron 41, TypeScript 5.9, React 19, SQLite/better-sqlite3, LanceDB, Transformers.js, Model Context Protocol SDK, Markdown documentation, executable smoke scripts.

## Global Constraints

- Preserve the current Korean-first product voice and `사유 기록 (Personal Archive)` branding.
- Do not edit `build/`, `dist/`, or `output/`; they are generated artifacts.
- Use `renderer/chat-markdown-viewer.tsx`, not its generated bundle, as the renderer source of truth.
- Keep Electron security defaults (`contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`) documented without weakening them.
- Do not add provider keys, upstream tokens, MCP secrets, or machine-specific absolute paths to documentation.
- Do not change production behavior as part of this documentation-only synchronization.

---

### Task 1: Freeze the implementation baseline

**Files:**
- Inspect: `package.json`
- Inspect: `main.ts`
- Inspect: `preload.ts`
- Inspect: `src/**/*.ts`
- Inspect: `renderer/app.ts`
- Inspect: `renderer/chat-markdown-viewer.tsx`
- Inspect: `scripts/**/*.ts`
- Inspect: `resources/mcp/duckduckgo/**`

**Interfaces:**
- Consumes: repository source and smoke contracts at `main`
- Produces: a verified map of runtime lifecycle, storage, configuration defaults, IPC channels, UI capabilities, worker boundaries, and available validation commands

- [ ] **Step 1: Confirm repository state and version**

Run: `git status --short --branch` and read `package.json`.

Expected: clean `main`, tracking `origin/main`, package version `0.6.23`.

- [ ] **Step 2: Inventory maintained source**

Run: `rg --files` while excluding `node_modules`, `build`, `dist`, `output`, runtime data, bundled third-party model binaries, and bundled third-party skill contents.

Expected: application-owned source is grouped into Electron shell, renderer, provider/IPC, Wiki/RAG, Agentic runtime, workers, scripts, prompts, and MCP packaging resources.

- [ ] **Step 3: Cross-check executable contracts**

Compare all `preload.ts` `ipcRenderer.invoke()` channels with `src/ipc.ts` `ipcMain.handle()` channels, and compare all documented `npm run` commands with `package.json#scripts`.

Expected: 116 unique invoke/handler pairs match and every documented npm script exists.

- [ ] **Step 4: Record documentation drift**

Confirm these code-backed gaps before editing:

- `qs-test-spec.md` still identifies 0.6.3 and JSON history.
- `manual.md` lists `wiki.vectorSyncMode` as `manual`, while `defaultConfig()` and migration version 2 use `after_commit`.
- Chat and Agentic file attachments, conversation find, Agentic thread model locking, and `/misra` are not fully documented.
- `spec.md` does not describe the current MCP, embedding, and vector-drain utility-process lifecycle.
- `mcp_prd.md` still calls persistent MCP processes and package installation non-goals even though both are implemented.

### Task 2: Update the user-facing README and manual

**Files:**
- Modify: `README.md`
- Modify: `manual.md`
- Reference: `renderer/app.ts`
- Reference: `src/attachmentStore.ts`
- Reference: `src/runtimeState.ts`
- Reference: `src/agentic/slashCommand.ts`

**Interfaces:**
- Consumes: current renderer controls and runtime configuration behavior
- Produces: accurate quick-start, screen, attachment, Agentic, storage, troubleshooting, and verification guidance

- [ ] **Step 1: Document Chat and Agentic attachments**

Add the implemented limits and behavior: maximum four files, PNG/JPEG/WEBP images up to 8 MiB before renderer conversion, text files up to 1 MiB, image persistence under `data/attachments/chat/`, text insertion through `<attached_file>` prompt blocks, clipboard paste support, and Chat RAG disabled for attachment-bearing UI requests.

- [ ] **Step 2: Document conversation and Agentic controls**

Describe per-surface conversation find, Agentic model selection before the first run, model locking for the lifetime of a thread, new-thread model switching, workspace open actions, and `/misra` routing to the configured Airgap Docs MCP `/standards/misra` library.

- [ ] **Step 3: Correct configuration application semantics**

Document that provider request limits/timeouts/rate limits, API paths, RAG, Agentic, upstream settings, and saved tokens hot-reload; provider host/port, Wiki settings, and logging remain restart-sensitive. Correct the vector sync default to `after_commit`.

- [ ] **Step 4: Refresh storage, structure, and smoke sections**

Add attachment, renderer diagnostics, MCP package, skill-pack, and utility-process paths/components. Add focused smoke commands for attachments, conversation find, HTML preview, model sync, MCP process management, vector drain, long prompt rendering, graceful shutdown, and license/menu behavior.

### Task 3: Update product and technical specifications

**Files:**
- Modify: `prd.md`
- Modify: `spec.md`
- Modify: `rag.md`
- Reference: `src/providerServer.ts`
- Reference: `src/mcpProcessHost.ts`
- Reference: `src/wikiVectorDrainHost.ts`
- Reference: `src/embeddingHost.ts`
- Reference: `src/workers/*.ts`

**Interfaces:**
- Consumes: verified product behavior and process topology
- Produces: current product requirements and an implementation-aligned architecture specification

- [ ] **Step 1: Extend product requirements**

Add requirements for Chat/Agentic attachments, conversation find, per-thread Agentic model invariants, persistent MCP connection reuse/diagnostics, automatic vector drain, and graceful shutdown.

- [ ] **Step 2: Correct the bootstrap and process topology**

Update `spec.md` with SQLite initialization, embedding/vector hosts, delayed reranker prewarm, MCP utility-process configuration/warmup, provider readiness, IPC registration, application menu installation, renderer payload injection/diagnostics, and coordinated shutdown.

- [ ] **Step 3: Update renderer, Agentic, and worker contracts**

Document the current preload surface, attachment handling, HTML preview isolation, conversation find, Agentic model locking, slash-command routing, persistent RAG worker, utility processes, and explicit worker-thread jobs.

- [ ] **Step 4: Align RAG operational notes**

Clarify that the renderer disables RAG for attachment-bearing Chat requests and add current MCP/vector process smoke coverage without changing the RAG algorithm description.

### Task 4: Reconcile the MCP PRD with the shipped design

**Files:**
- Modify: `mcp_prd.md`
- Reference: `src/agentic/mcpConnectionRegistry.ts`
- Reference: `src/agentic/mcpManager.ts`
- Reference: `src/agentic/mcpInstallStore.ts`
- Reference: `src/mcpProcessHost.ts`
- Reference: `src/mcpProcessProtocol.ts`
- Reference: `src/workers/mcpProcess.ts`
- Reference: `src/mcpRagSearch.ts`

**Interfaces:**
- Consumes: current app-owned MCP process, registry, install, Agentic, Chat RAG, and Admin contracts
- Produces: an MCP PRD that distinguishes shipped v1 behavior from remaining non-goals

- [ ] **Step 1: Replace superseded non-goals**

Remove claims that MCP processes are per-run and that package installation is out of scope. Retain stdio-only, no OAuth/remote transport, no automatic prompt injection, and no mutating Chat tools as non-goals.

- [ ] **Step 2: Describe the current manager topology**

Document the main-process scoped facade, MCP utility-process host/protocol, persistent per-server registry, configuration fingerprint reconciliation, discovery cache, request-scoped cancellation, crash recovery, and no inline fallback.

- [ ] **Step 3: Refresh install, IPC, Admin, and diagnostics contracts**

Include ZIP/manifest/manual installation, server enable/edit/remove, reload/test, status metrics, redaction, and shared Agentic/approval/Chat RAG consumers.

- [ ] **Step 4: Replace the historical phase list with implementation status**

Record the completed capability groups and current validation commands, including `smoke:agentic-mcp-management`, `smoke:mcp-process-manager`, `smoke:mcp-rag`, and `smoke:mcp:duckduckgo`.

### Task 5: Refresh the QA baseline and verify all documentation

**Files:**
- Modify: `qs-test-spec.md`
- Modify: `resources/mcp/duckduckgo/README.md` only if it conflicts with the actual artifact constant
- Verify: all modified Markdown files

**Interfaces:**
- Consumes: package script catalog and updated documentation
- Produces: a 0.6.23 QA baseline with current automated coverage and no stale storage/config claims

- [ ] **Step 1: Update QA metadata and strategy**

Set the baseline date to 2026-08-01 and implementation to `personal-archive-desktop 0.6.23`. Replace JSON-history wording with shared SQLite history and add utility-process/lifecycle coverage.

- [ ] **Step 2: Add current regression cases**

Add cases for attachments, conversation find, Agentic model locking, MCP persistence/management, automatic vector drain/recovery, renderer bootstrap/HTML preview, and graceful shutdown. Renumber the duplicate final `## 5` section.

- [ ] **Step 3: Run focused documentation and contract checks**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-docs
npm.cmd run smoke:config
npm.cmd run smoke:ipc-contract
npm.cmd run smoke:electron-security
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:agentic-slash-commands
npm.cmd run smoke:mcp-process-manager
npm.cmd run smoke:wiki-vector-drain-process
```

Expected: every command exits 0 without `SMOKE FAIL:`.

- [ ] **Step 4: Re-run documentation audits**

Check that every documented `npm run` script exists, relative Markdown links resolve, no stale `personal-archive-desktop 0.6.3`, JSON-history, or `vector sync mode | manual` claim remains, and `git diff --check` passes.

- [ ] **Step 5: Review the final diff**

Run: `git diff --stat`, `git diff --check`, and `git diff -- README.md manual.md prd.md spec.md rag.md mcp_prd.md qs-test-spec.md docs/superpowers/plans/2026-08-01-code-documentation-sync.md`.

Expected: documentation-only changes accurately match the inspected code; generated directories remain untouched.
