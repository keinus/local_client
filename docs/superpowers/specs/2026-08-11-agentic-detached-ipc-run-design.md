# Agentic Detached IPC Run Design

## Goal

Desktop Agentic runs must not keep an HTTP request to the embedded provider open for the lifetime of the run. The Electron main process starts and owns each desktop run, returns an accepted response immediately, and delivers live progress to renderer processes through Electron IPC. Upstream model requests remain scoped to individual model calls, and external Agentic REST callers keep the existing SSE contract.

## Problem

The desktop `agentic:start-run` and approval-resume paths currently POST an Agentic chat completion to the embedded provider and consume one SSE response until the entire run finishes. Local RAG, file, terminal, MCP, approval, and retry work therefore happens while the downstream HTTP connection remains open. Heartbeat comments reduce idle timeout risk but do not remove the long-lived connection or its dependency on renderer and HTTP response lifecycles.

This transport couples a desktop run to an HTTP connection that is unnecessary inside the Electron process. A client or response disconnect also aborts the provider request and therefore the Agentic run.

## Scope

This change applies to desktop Agentic execution initiated through Electron IPC:

- starting a run;
- resuming a run after approval;
- live text, reasoning, tool, approval, recovery, and terminal events;
- cancellation;
- active-run snapshot and renderer reconnection.

The following behavior remains unchanged:

- upstream OpenAI-compatible model calls continue to use `stream: true` and open only for the duration of one model call;
- external Agentic requests to the embedded provider's OpenAI-compatible REST endpoint continue to receive SSE, heartbeat comments, and `[DONE]`;
- ordinary Chat and RAG Chat keep their existing provider transports;
- Electron main-process termination stops in-memory runs; this design does not add cross-process job recovery.

## Chosen Approach

Extract transport-neutral Agentic run execution behind a main-process service and add a coordinator for desktop run ownership. IPC handlers call the coordinator directly instead of calling the embedded provider over HTTP. The coordinator returns an accepted snapshot immediately, runs the task in the background, publishes live events over a dedicated Agentic IPC channel, and retains enough active state for a reloaded renderer to recover missed progress.

An asynchronous embedded-provider job API was rejected because it would add HTTP endpoints, polling cursors, and duplicated job state while preserving an unnecessary internal HTTP boundary. Splitting the full Agentic loop into renderer-driven step POSTs was rejected because it would duplicate runtime orchestration and substantially enlarge the change.

## Architecture

### Transport-neutral run service

A focused Agentic run service wraps `runAgenticLoop` and the shared result projection and persistence required by both transports. It accepts resolved runtime configuration, workspace and thread context, messages, approval metadata, an abort signal, and an event callback. It returns one structured result with the final status, final text, events, model/session metadata, and normalized failure details.

The service does not know about Electron `WebContents`, HTTP requests, SSE framing, or renderer state. External REST handling converts service events to SSE. Desktop coordination converts the same service events to IPC envelopes.

### Desktop run coordinator

The Electron main process owns one coordinator with an active-run map keyed by `runId`. Each active entry contains:

- immutable run identity and workspace/thread/model metadata;
- an `AbortController`;
- current status and terminal-state guard;
- accumulated final text and reasoning;
- an ordered event journal;
- the next event sequence number;
- a caught background completion promise.

`startRun` and approval `resumeRun` perform synchronous validation and initialize the active entry before returning an accepted snapshot. They then schedule the transport-neutral service in the background. Every background promise has success, cancellation, and failure handlers so a detached rejection cannot escape the coordinator.

Only explicit cancellation, application shutdown, or a runtime terminal condition stops a desktop run. Loss of an IPC listener, renderer reload, or window recreation does not abort it.

### IPC adapter

`agentic:start-run` and `agentic:resume-run` keep their existing validation, workspace policy, model-lock, attachment, slash-command, and approval-context responsibilities. After validation they call the coordinator and return an accepted result without waiting for the model or tools.

Desktop Agentic start and resume no longer call `localProviderChatUrl`, `longLivedFetch`, or `postJson`. Their request payload no longer needs Agentic `stream` or `streamRequestId` fields.

The preload bridge exposes a dedicated `agentic:run-event` subscription. The main process publishes safe event envelopes to active application windows. Delivery failure to a destroyed or reloading renderer is ignored because the coordinator and persistence layer remain authoritative.

`agentic:cancel-run` aborts the coordinator's controller and waits for bounded settlement as it does today. The HTTP response reader cancellation branch is removed from desktop Agentic cancellation because there is no embedded-provider response reader.

### External REST adapter

The embedded provider continues to validate external Agentic REST requests, bind their lifetime to the HTTP request, and translate service events to SSE. Its forced downstream streaming, heartbeat, anti-buffering header, runtime error event, and `[DONE]` behavior remain intact.

An external REST client disconnect continues to abort only the run owned by that REST request. It does not affect desktop coordinator runs.

## Data Flow

### Start and live progress

1. Renderer registers the Agentic event listener.
2. Renderer invokes `agentic:start-run`.
3. The IPC adapter validates the request and resolves workspace, thread, model, prompt, attachments, and command metadata.
4. The coordinator creates the active snapshot, writes the initial workspace run record, schedules the background execution, and returns `accepted: true`.
5. The Agentic runtime opens an upstream POST/SSE request only when it needs a model response.
6. A model tool call closes that upstream response; local RAG or another tool runs without any embedded-provider HTTP request.
7. Runtime events are sequenced, retained in the active snapshot, persisted through the existing session runtime, and published as `agentic:run-event` IPC envelopes.
8. The next model step opens a new upstream POST/SSE request containing the tool result.
9. A terminal result, including the complete compact event journal, is written to workspace history before the terminal event is published. The active entry is then removed; later snapshots read the terminal workspace record.

### Renderer reload and reconciliation

The renderer installs its IPC listener before requesting run snapshots. Each published envelope contains:

```ts
{
  runId: string;
  workspaceId: string;
  threadId: string;
  sequence: number;
  event: AgenticEvent;
}
```

Active `list-runs` and `get-run` results overlay persisted workspace history with the coordinator snapshot, including accumulated events and `lastSequence`. The renderer merges snapshot and live events by `{ runId, sequence }`. Events arriving while the snapshot request is in flight are therefore retained and deduplicated rather than lost or rendered twice.

After a full Electron main-process restart no coordinator entry exists. Existing workspace-history reconciliation marks a stale `running` record as `agentic_run_interrupted`.

### Approval resume

An approval-required tool result terminates the current execution as `waiting_approval` and persists its event journal. After approval, `agentic:resume-run` resolves the existing thread and approval metadata, creates a new background execution through the same coordinator path, and returns immediately. Resume progress uses the same event envelope and snapshot contract as a new run.

## State and Error Contract

Pre-start validation errors reject the IPC invocation before an active entry is created. Once a run is accepted, all outcomes are represented through stored state and sequenced events.

Terminal statuses are:

- `completed` for a successful final answer;
- `failed` for a runtime or persistence-independent execution failure;
- `cancelled` for explicit cancellation or application shutdown cancellation;
- `waiting_approval` when execution intentionally pauses for user approval.

The terminal-state guard allows exactly one transition. Late events cannot revert or replace a terminal status. A runtime failure produces a normalized error event followed by a terminal done event and persists the same error details. Failure to publish IPC or save workspace-local history does not mask the runtime result; session persistence and in-memory snapshots remain available where applicable.

Cancellation is idempotent. Cancelling an active run aborts its signal and settles it as `cancelled`. Cancelling an unknown or already retired run returns the existing `no_active_run` result without mutating stored history.

## Renderer Contract

The renderer treats the return value from start and resume as acceptance only. It no longer finalizes a run or clears `agenticRunning` in the `start-run` invocation's `finally` block. Terminal IPC events or reconciled terminal snapshots release the active run state.

Agentic UI state no longer depends on `agenticStreamRequestId` or the general `provider:chat-stream` channel. That channel remains available to ordinary Chat. Existing transcript transformation and rendering continue to consume Agentic event objects; only their transport envelope changes.

## Testing

Executable smoke coverage must prove:

1. `agentic:start-run` returns an accepted snapshot before a controlled model request completes.
2. Desktop start, approval continuation, and resume do not call the embedded provider HTTP URL through `longLivedFetch` or `postJson`.
3. Upstream provider connections exist only during model calls and no HTTP request remains open while a controlled local RAG or tool operation is pending.
4. Text, reasoning, tool, approval, recovery, error, and terminal events are delivered through `agentic:run-event` with increasing sequence numbers.
5. Destroying or reloading the originating renderer does not abort the active run and the final result is stored.
6. Listener-first snapshot reconciliation merges events without loss or duplication.
7. Explicit cancellation aborts the runtime and stores one `cancelled` terminal state.
8. Approval-required and approval-resume flows preserve thread, model, run history, and live progress behavior.
9. External Agentic REST requests still receive SSE headers, heartbeat comments, progress, final content, and `[DONE]`, and still abort on client disconnect.
10. Ordinary Chat, RAG Chat, Agentic transcript rendering, workspace history, and shutdown smoke suites remain green.

## Documentation

README and manual transport descriptions must distinguish the two supported Agentic entry paths:

- Desktop Agentic runs execute directly in Electron main and use IPC for progress, with no embedded-provider HTTP request spanning the run.
- External Agentic REST requests remain SSE-only and keep heartbeat behavior.

The documentation must continue to state that Agentic upstream model calls stream for the duration of each individual model request.

## Non-goals

- Persisting or resuming an executing run after the Electron main process exits.
- Replacing upstream model streaming with non-streaming JSON.
- Changing external REST Agentic SSE compatibility.
- Changing ordinary Chat or RAG Chat transport.
- Adding polling, WebSocket, or MessagePort transports.
