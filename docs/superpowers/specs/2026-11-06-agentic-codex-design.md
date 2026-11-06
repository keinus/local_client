# Agentic Codex engine replacement

## Authorized outcome

Keep the Electron exe entry point and Agentic UI. Replace the original Agentic engine with Codex app-server, remove its model/tool loop and custom system prompts, and retain RAG retrieval as context supplied to Codex. This follows the user's explicit implementation goal after reviewing the app-server approach.

## Architecture

Electron owns a packaged, version-pinned Codex child process and communicates over JSONL stdio. A small adapter translates thread/turn/item/approval messages into the existing Agentic UI event contract. Codex owns prompting, tool execution, context management, and conversation persistence. The app owns its workspace registry, historical UI records, attachments, and retrieval service. Use an app-private CODEX_HOME under the existing data directory; never inherit the developer's Codex account/configuration. Reuse the selected upstream model and endpoint as a Responses provider. Keep credentials out of arguments, logs, and persisted thread mappings.

Existing app threads map to Codex thread IDs; runs map to turns. On first use, transfer prior user/assistant conversation as context without legacy system/tool messages. Later turns send only new input plus current RAG evidence. No baseInstructions/developerInstructions override and no old Agentic prompt composition. Configured MCP servers and explicitly selected skills remain usable through Codex.

RAG uses the existing retrieval path (including enabled MCP search sources), supplies source identity and excerpts as reference data, emits existing retrieval progress, honors cancellation and rag.enabled, and does not replace the user request. It does not generate an agent system prompt.

Approval requests stay pending in Codex; the existing buttons reply to the original request instead of locally replaying commands. Interrupts, process exit, transport errors, and stale approvals must settle deterministically. Never replay a turn automatically after an ambiguous disconnection. Preserve the Electron security settings and map workspace execution permissions without silently granting additional access.

SSH workspaces must execute the Codex process on the remote host through the existing SSH connection, never run remote paths on the local host. Remote Codex availability/errors must be explicit. Existing UI records stay readable; old engine continuation payloads are not executable after migration.

## Approaches

Use app-server for persistent threads, incremental activity, cancellation and approval handling. codex exec is simpler for one-off jobs but does not fit this UI lifecycle. Keeping the original agent loop and replacing only its LLM transport contradicts the requested removal.

## Verification

Build TypeScript and renderer; cover JSONL framing, request IDs, lifecycle, approvals, cancellation, thread resume, provider isolation, RAG propagation, and no old prompts with executable smoke tests. Exercise the pinned real Codex executable against a controlled Responses server. Run relevant IPC/config/security/MCP/RAG smoke checks, inspect packaged binary resolution, and verify the UI in Chrome if available. Audit removal with source/dependency searches. Actual production model compatibility is distinct from controlled protocol verification and must be reported accurately.
