# Persistent Codex connections

The user approved retaining Codex connections after reviewing the process/thread/turn model. Chat and Agentic should reuse compatible running app-server processes. New conversations remain separate threads. Existing working-tree changes, including native goals and approvals, must be preserved.

Use an exclusive lease per execution: a compatible idle process is reused, while simultaneous executions obtain separate processes. This avoids changing the existing per-run event/approval adapters into a concurrent dispatcher. Prefer the process already hosting the requested Agentic thread. A loaded thread receives subsequent turns directly; after restart it is resumed from its saved ID. Chat retains ephemeral threads and caller-owned history, returning its process to the pool after unsubscribing the temporary thread.

Runtime identity includes the private home, upstream credentials/endpoint, model, permissions, MCP/skill configuration, and generation overrides. Hash identities in memory; never log or persist secrets. A thread moving to different settings must leave its previous runtime first. Gateways and their abort controllers live with the process, independently of request cancellation.

Cancellation interrupts only the leased turn and pauses native goals. Reuse only a runtime whose work has settled; discard uncertain or disconnected runtimes without replaying a turn. Shutdown awaits active cancellation and closes all idle and starting runtimes. Reclaim unused runtimes after five minutes; no new user-facing settings.

Alternatives: retaining a process per conversation uses more resources and does not reuse connections for new chats; multiplexing concurrent runs in a single process requires a larger event/approval rewrite. Exclusive reusable connections are the smallest change preserving current isolation.

Verify with the real bundled Codex and controlled local Responses servers: process reuse, new-thread history isolation, returning to an existing thread, concurrent cancellation isolation, runtime-setting changes, crash recovery without replay, and shutdown. Existing goal, approval, SSH, generation, RAG, and embedding checks remain required.
