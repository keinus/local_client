# Agentic Full Approval Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make default/explicit always approval permit local LAN, loopback, commands and enabled MCP tools without approval prompts.

**Architecture:** Resolve the approval mode once at the Codex configuration boundary. Map automatic execution to native full-access permissions for ordinary local workspaces and explicit MCP approval; retain explicit workspace denials and isolated Chat/Wiki/SSH-host restrictions. Verify the installed binary before considering an OSS change or version update.

**Tech Stack:** TypeScript ES2022/CommonJS, Electron, Codex App Server 0.167.1.

**Spec:** User request on 2026-11-13: fix LAN/localhost blocking at its source and make full approval prompt-free; analyze the other findings with general code-level solutions rather than incident-specific branches.

## Global Constraints

- Change only the two policy defects, their tests and documentation.
- Keep Electron security settings intact.
- Existing explicit deny rules and tool allow/deny lists remain authoritative.
- Do not change the model server or credentials.
- Do not implement the other findings in this change.

## Review Focus

- Missing approval settings must behave like explicit `always`.
- Resuming an old restricted thread must use the current execution policy.
- MCP tools without read-only annotations must execute without prompting in automatic mode.
- Manual approval and explicit file/command denials must retain their behavior.
- Chat/Wiki and local execution for SSH workspaces must stay isolated.

## Tasks

- [x] Add native regression coverage for LAN/loopback requests and a mutating MCP fixture. Observe failures with the original code.
- [x] Centralize mode mapping in `src/agentic/codexConfig.ts`; apply it to process permissions, thread configuration and sandbox readiness in `codexRunService.ts`.
- [x] Verify fresh and resumed runs, default and explicit automatic mode, native MCP writes and manual/restricted execution.
- [x] Update `docs/agentic-codex-runtime.md` and `manual.md` to describe effective permissions.
- [x] Run Node build and relevant native runtime/config/extensions/SSH/generation/RAG/security smoke tests, then review the diff.
- [x] Analyze command/result contracts, generated-code validation, encoding boundaries and execution state projections; report structural proposals without implementing them.

## Evidence and rulings

- Before modification, the app sends `:workspace` or a profile with `network.enabled=false`, plus `approvalPolicy=never`; MCP tool policy is omitted.
- Native OSS supports `:danger-full-access` and `default_tools_approval_mode=approve`; verify with the installed binary rather than changing its default enforcement.
- The user explicitly requested implementation. Continue directly in the clean shared workspace; no additional approval, commit or publication is needed.
- Regression results: original native network test failed with CIM denial; original mutating MCP test failed without execution. Both passed after the configuration fix.
- Review found persisted built-in profiles overriding current process defaults. A legacy `:workspace` resume test reproduced the defect; explicitly sending `config.default_permissions` fixed it. Reverse full-access to read-only also passed.
- Passed: build, Codex config/runtime/live/network/windows/extensions/SSH/generation, config, Electron security, MCP RAG, Wiki RAG worker, Agentic RAG and embedding RPC.
- Live configured-server verification: qwen3.8-flash-next-iq3_s at 192.168.50.20:18080 executed LAN health/interface checks and Chrome MCP navigation to a loopback HTTP page, both successful with zero approval events. Evidence: `D:/study/agentic-qa-evidence/20261113-topology/full-approval-real-server.json`.
- Full `smoke:all` did not pass: `smoke-chat-usability-ui` timed out checking chat scrollTop/user-message height. The same standalone command reproduced the failure; no chat UI files were changed. Remaining full-suite cases were not reached.
- Independent final review reported no remaining concrete defect in this change.
