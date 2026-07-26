# Agentic Final Replay Deduplication Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render each Agentic final answer exactly once while preserving live Agentic progress, recovery history, long-form sections, and OpenAI-compatible final response transport.

**Architecture:** Treat `agentic_event` text as live transcript content and treat top-level `delta.content` received by `handleAgenticStream` as an authoritative final replay. Buffer replay chunks per run without patching the DOM, then promote the joined replay to `run.finalText` when `done` arrives so the existing transcript final-text deduplication performs one final render.

**Tech Stack:** Electron, TypeScript/CommonJS, renderer DOM APIs, CDP-based smoke tests.

## Global Constraints

- Preserve the existing Electron security defaults.
- Do not change the OpenAI-compatible provider stream payload.
- Do not clip long final replies; replay storage must support outputs larger than 120,000 characters.
- Keep live `agentic_event.text_delta`, `step_text_delta`, and `section_delta` rendering behavior.
- Do not commit or push unless the user requests it.

---

### Task 1: Add a failing replay regression test

**Files:**
- Modify: `scripts/smoke-agentic-rendering.ts`
- Modify: `renderer/app.ts` only to expose the existing stream handler through the smoke-only hook during the implementation step

**Interfaces:**
- Consumes: `window.__agenticSmokeRender.renderRun(run)` and renderer `handleAgenticStream(event)`.
- Produces: `window.__agenticSmokeRender.streamEvent(event)`, which injects a payload using one stable smoke stream request id and returns the current renderer snapshot.

- [ ] **Step 1: Write the failing renderer smoke scenario**

Add a scenario that renders a running Agentic run, sends `agentic_event.text_delta` with `"\nfinal answer body"`, sends the trimmed transport replay `"final answer body"`, and sends `done`. Capture the number of occurrences before and after `done`, the assistant segment count, and the final segment text.

- [ ] **Step 2: Run the focused smoke test and verify failure**

Run:

```powershell
npm.cmd run smoke:agentic-rendering
```

Expected: `SMOKE FAIL` because the current mirror queue appends the trimmed transport replay and the rendered answer occurs twice.

### Task 2: Replace mirrored-prefix matching with final replay buffering

**Files:**
- Modify: `renderer/app.ts:396`
- Modify: `renderer/app.ts:7073`
- Modify: `renderer/app.ts:15270`
- Modify: `renderer/app.ts:15335`
- Modify: `renderer/app.ts:18600`
- Test: `scripts/smoke-agentic-rendering.ts`

**Interfaces:**
- Produces: `appendAgenticFinalReplayChunk(runId: string, text: string): void`.
- Produces: `takeAgenticFinalReplayText(runId: string): string`.
- Produces: `clearAgenticFinalReplay(runId: string): void`.
- Consumes: top-level Agentic stream `event.delta` chunks and `event.done`.

- [ ] **Step 1: Replace renderer state**

Replace `agenticMirroredTextByRunId` with `agenticFinalReplayChunksByRunId`, storing an array of exact transport chunks per run.

- [ ] **Step 2: Replace the mirror helper functions**

Implement append, take, and clear helpers. `takeAgenticFinalReplayText` must join once, delete the run entry, and return the exact joined text. `clearAgenticFinalReplay` must support cancellation and failed runs that never receive `done`.

- [ ] **Step 3: Separate progress rendering from transport replay**

Remove calls that record `text_delta`, `step_text_delta`, or `section_delta` into the old mirror queue. Keep their transcript and live DOM updates unchanged.

- [ ] **Step 4: Finalize replay only at stream completion**

For `event.delta`, append only to the replay buffer. For `event.done`, take and trim the replay, update `run.finalText` when non-empty, then run the existing scheduled/full render path. Do not create a `step: 0` text event from replay chunks.

- [ ] **Step 5: Clear replay state on nonstandard exits**

Reset all replay buffers for a new conversation and clear the active run buffer in Agentic start/approval `finally` paths so cancellation cannot retain chunks.

- [ ] **Step 6: Expose the real stream path to smoke tests**

Add smoke-only `streamEvent(event)` that assigns a stable `state.agenticStreamRequestId`, calls `handleAgenticStream`, flushes a pending Agentic render when appropriate, and returns a snapshot.

- [ ] **Step 7: Run the focused smoke test**

Run:

```powershell
npm.cmd run smoke:agentic-rendering
```

Expected: PASS with one occurrence of the whitespace-normalized final answer before and after completion.

### Task 3: Verify adjacent Agentic flows

**Files:**
- No additional files expected.

**Interfaces:**
- Consumes: completed Task 2 renderer behavior.
- Produces: verification evidence for normal completion, IPC transport, and long-form output.

- [ ] **Step 1: Run completion UI verification**

```powershell
npm.cmd run smoke:agentic-completion-ui
```

Expected: PASS.

- [ ] **Step 2: Run Agentic IPC verification**

```powershell
npm.cmd run smoke:agentic-ipc-local-provider
```

Expected: PASS.

- [ ] **Step 3: Run long-form verification**

```powershell
npm.cmd run smoke:agentic-long-form
```

Expected: PASS.

- [ ] **Step 4: Inspect the final diff and worktree**

Run:

```powershell
git diff --check
git status --short
```

Expected: no whitespace errors and only the plan, renderer, and smoke-test files modified.
