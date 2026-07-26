# Agentic Context Recovery Implementation Plan

> **For Codex:** Execute this plan task-by-task with test-first development and
> fresh verification before declaring completion.

**Goal:** Add bounded multi-stage context recovery for OpenAI-compatible
agentic requests and surface every compaction stage in the UI and logs.

**Architecture:** Introduce pure recovery/error helpers and extend the existing
continuation compressor. Refactor the private runtime request loop into the
four-attempt state machine. Keep provider/session persistence unchanged by
enriching the existing `context_compression` event payload.

**Tech Stack:** TypeScript/CommonJS, Electron renderer, Node smoke scripts,
OpenAI-compatible chat completions.

---

### Task 1: Lock recovery behavior with failing smoke tests

**Files:**
- Modify: `scripts/smoke-agentic-context-compression.ts`
- Modify: `scripts/smoke-agentic-persistent-retry.ts`
- Modify: `scripts/smoke-agentic-rendering.ts`

Add assertions for exact error-code detection, bounded strategy order, minimal
history reset, terminal no-retry behavior, and Korean compaction event cards.
Run the focused smokes and confirm they fail for the missing behavior.

### Task 2: Implement compaction and capacity error primitives

**Files:**
- Create: `src/agentic/runtime/contextRecovery.ts`
- Modify: `src/agentic/runtime/contextCompressor.ts`
- Modify: `src/agentic/openAiToolClient.ts`

Preserve structured OpenAI error codes, prune internal recovery turns, retain
tool groups atomically, build minimal continuation messages, and provide event
metric helpers.

### Task 3: Implement the bounded runtime state machine

**Files:**
- Create: `src/agentic/runtime/llmContextCompactor.ts`
- Modify: `src/agentic/runtime/privateAgentRuntime.ts`
- Modify: `src/agentic/runtime/sessionManager.ts`

Perform deterministic, LLM, and history-reset recovery in order. Retry each
result once and throw a non-retryable terminal capacity error after the final
attempt.

### Task 4: Use context tokens, not agentic byte caps

**Files:**
- Modify: `src/agentic/runtime/privateAgentRuntime.ts`
- Modify: `src/agentic/openAiToolClient.ts`
- Modify: `src/providerServer.ts`
- Modify as needed: `src/modelCatalog.ts`

Skip the RAG byte budget for agentic requests. Run hard token preflight only
when the context window has an authoritative provider/configured source.

### Task 5: Render and log every compaction stage

**Files:**
- Modify: `renderer/app.ts`
- Modify: `src/providerServer.ts`
- Modify: `scripts/smoke-agentic-rendering.ts`

Retain events, show stage/phase/attempt/size cards, update live activity text,
and add structured provider log details.

### Task 6: Verify

Run:

- `npm.cmd run build`
- focused context-compression, persistent-retry, rendering, provider, and model
  profile smokes
- `npm.cmd run smoke:all` when focused verification passes

Review `git diff` to ensure pre-existing user changes remain intact.
