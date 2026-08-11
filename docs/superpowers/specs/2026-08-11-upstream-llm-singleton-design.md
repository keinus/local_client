# Upstream LLM Singleton Design

## Goal

All OpenAI-compatible chat-completion requests to the configured upstream LLM serving server must pass through one process-wide component. The component serializes requests globally, always uses streaming upstream responses, creates a fresh transport connection for each request, and closes that connection when the response body finishes, is cancelled, or fails.

The singleton owns coordination state, not a reusable socket. At most one upstream LLM completion request may be active anywhere in the application.

## Problem

Upstream LLM traffic currently enters through two transport paths:

- `src/llmClient.ts` selects `longLivedFetch` for streaming calls and `postJsonFetch` for non-streaming calls. Agentic execution, analysis, Wiki generation, paged text, JSON generation, and LLM context compaction depend on this path.
- `src/providerServer.ts` independently selects the same transports for ordinary Chat, RAG synthesis, continuations, and fallback requests.

`longLivedFetch` owns a module-level Undici `Agent`, so completed requests may leave an idle TCP connection available for a later request. Separate callers can also start upstream requests concurrently. These behaviors violate the required one-request/one-response execution model and make stale keep-alive connections a possible source of reset or terminated-stream failures.

## Scope

The centralized component covers every production request to an upstream OpenAI-compatible chat-completions endpoint, including:

- ordinary Chat;
- RAG Chat final synthesis and continuation;
- Agentic model steps, tool-call fallback, recovery, planning, and finalization;
- analysis and structured JSON generation;
- Wiki generation and editing requests routed through `llmClient`;
- context compression and summarization;
- retries, continuation requests, and compact fallbacks.

Model catalog requests such as `GET /models` and embedding requests are excluded. They are not chat-completion question/answer operations and keep their existing transport and concurrency behavior.

The renderer-to-main IPC transport and main-to-embedded-provider loopback transport are also excluded. The change governs only requests that leave the application for the configured upstream LLM serving server.

## Considered Approaches

### Central singleton upstream client

A dedicated component owns a FIFO queue, streaming transport, connection lifetime, and the process-wide active-request limit. Existing higher-level LLM workflows delegate all outbound completion traffic to it.

This approach is selected because it creates one enforceable boundary and directly represents the required semantics.

### Shared mutex around existing transports

A global mutex could be placed around the existing `llmClient` and `providerServer` fetch calls. This would reduce the immediate code change, but streaming parsing, connection cleanup, and upstream access would remain duplicated. It would not establish one component as the only legal outbound boundary and would allow future direct fetches to bypass the mutex.

This approach is rejected.

### Embedded provider as the only broker

All internal consumers could POST to the embedded provider and let that server serialize upstream traffic. This would centralize network access, but it would add an unnecessary loopback HTTP request to direct Agentic and internal LLM operations and reintroduce long-lived local request coupling that the detached Agentic design removed.

This approach is rejected.

## Architecture

### Singleton ownership

`UpstreamLlmClient` is instantiated once per Electron main process and returned through one module-level accessor. It owns:

- one FIFO queue of pending requests;
- at most one active request lease;
- queue and active-request diagnostics;
- the upstream streaming transport factory;
- response-body completion and connection cleanup;
- cancellation of queued requests before dispatch.

Singleton does not mean one persistent socket. Every dispatched request creates its own Undici dispatcher and TCP/TLS connection. No dispatcher is shared between calls.

### Logical synchronous execution

The component provides logical synchronization without blocking the Node.js event loop. Callers receive Promises. The first caller acquires the active lease; later callers remain pending in FIFO order.

The lease remains held through the entire response lifecycle. Receiving HTTP headers is not completion. The component releases the lease only after one of these terminal conditions:

- the upstream SSE body reaches `[DONE]` or a terminal finish frame and is fully closed or cancelled;
- the upstream body reaches end-of-stream;
- the caller cancels through its `AbortSignal`;
- an idle or overall timeout aborts the request;
- connection, protocol, parsing, or consumer processing fails.

After cleanup completes, the next non-cancelled queued request may connect.

### Streaming-only completion protocol

All upstream chat-completion request bodies use `stream: true`, including workflows that currently request a non-streaming JSON response. The component consumes SSE frames and exposes normalized streaming deltas plus a final accumulated result.

The normalized result contains the data existing callers require:

- visible content;
- reasoning content;
- assembled tool calls;
- finish reason;
- usage when supplied by the server;
- provider error status and payload;
- raw or normalized stream events for the embedded provider relay path.

Structured JSON callers accumulate the streamed content and parse it only after the request has completed. Existing continuation, response-format fallback, context recovery, and tool-schema fallback decisions remain in their higher-level modules.

### One request, one connection

Each active request creates a dedicated Undici dispatcher configured for long streaming bodies but no connection reuse. For HTTP/1.1 the request also communicates close semantics where supported. The dispatcher is never placed in a shared pool.

On normal stream completion the component closes the dispatcher gracefully so the server observes the completed HTTP response followed by transport shutdown. On abort or error it destroys the dispatcher so a broken stream cannot remain cached. Cleanup is idempotent and must complete before the FIFO lease is released.

The expected server-side lifecycle is:

1. accept a new TCP/TLS connection;
2. receive one streaming POST;
3. send the complete streaming response;
4. observe graceful connection close after the body, or reset only for cancellation/error;
5. accept a different connection for the next queued request.

### Consumer migration

`src/llmClient.ts` becomes a high-level compatibility facade over the singleton. It retains message transformation, JSON/text continuation, completion parsing helpers, and test dependency injection, but no longer chooses between `longLivedFetch` and `postJsonFetch` for production upstream access.

`src/providerServer.ts` delegates ordinary Chat and RAG upstream completion requests to the same singleton. Its downstream SSE response to local or external clients remains independent from the upstream connection. Chat can continue streaming deltas to the renderer while holding the single upstream lease.

Agentic, analysis, Wiki, and context-compaction modules already route through `llmClient`; they do not receive independent network clients. Their behavior changes through the centralized facade rather than by adding transport logic to each caller.

`longLivedFetch` remains available only for loopback streaming from Electron main to the embedded provider. It is not an allowed upstream LLM completion transport.

## Data Flow

For two concurrent callers A and B:

1. A enters the singleton, acquires the active lease, and creates connection A.
2. B enters the singleton and waits in the FIFO queue without opening a socket or sending an HTTP request.
3. A streams deltas to its consumer.
4. A reaches terminal response state; connection A closes.
5. The singleton releases A's lease.
6. B acquires the lease and creates a distinct connection B.
7. B streams its response and closes connection B at completion.

Local RAG and tools run outside the active upstream request after a model response has finished. A later model step re-enters the same queue as a new request.

## Cancellation and Failure Contract

A request cancelled while queued is removed or skipped without opening a socket. It rejects with an abort-compatible error and cannot delay later live requests.

An active cancellation propagates to the upstream fetch, destroys the dedicated dispatcher, releases the lease once cleanup settles, and permits the next queued request to start.

HTTP errors still consume or cancel the complete response body before cleanup. Stream truncation, malformed SSE, timeout, and consumer parsing failures all release the lease exactly once. No error path may strand the singleton in an active state.

Retries and continuations are new queue entries. They cannot overlap the failed or completed attempt that caused them.

## Fairness and Backpressure

The queue is global and FIFO across workspaces, Chat, Agentic, Wiki, and maintenance workflows. A long response blocks every later upstream LLM request by design. No priority lane or concurrency override is provided.

Queue depth may be exposed for diagnostics, but the initial implementation does not add user-facing queue controls. Existing caller cancellation remains the mechanism for abandoning queued or active work.

## Enforcement

Executable architecture checks must ensure that production chat-completion traffic cannot bypass the singleton. Outside the centralized component and explicitly allowed loopback transport:

- no module may call `undici.fetch`, global `fetch`, `longLivedFetch`, `postJsonFetch`, `http.request`, or `https.request` for an upstream chat-completions URL;
- `llmClient` and `providerServer` must import the singleton boundary;
- all upstream completion bodies observed by integration tests must contain `stream: true`.

Test-only injected fetch implementations remain allowed where they exercise parsing or failure behavior without creating a production bypass.

## Testing

Smoke coverage must prove:

1. Two simultaneously submitted completion requests produce a maximum upstream concurrency of exactly one.
2. The second request does not create a connection or send headers until the first response body terminates and its dispatcher is closed.
3. Two sequential requests use two distinct server-observed sockets.
4. Each normally completed request causes its socket to close promptly after the complete body is consumed.
5. A queued cancellation sends no request and does not block the following queue entry.
6. Active cancellation, timeout, HTTP failure, truncated SSE, and malformed stream cleanup release the queue for the next request.
7. All upstream completion request bodies use `stream: true`, including structured JSON, summarization, and continuation workflows.
8. Chat still relays live deltas and `[DONE]` to its downstream consumer.
9. Agentic still performs local RAG and tools only between completed upstream requests.
10. Context compaction, JSON fallback, long-context synthesis, Wiki generation, and retry behavior remain functional.
11. An architecture smoke test rejects any new production chat-completion network path outside the singleton.
12. The full repository smoke suite remains green.

## Documentation

README and manual transport descriptions must state:

- all upstream chat-completion traffic passes through one process-wide client;
- upstream completion requests are globally serialized;
- every upstream completion uses streaming;
- every request uses a fresh connection that closes when its response completes;
- model catalog, embedding, loopback provider, and renderer IPC transports are separate concerns.

## Trade-offs

The design intentionally sacrifices throughput and low-latency parallelism. A long Chat or Agentic response delays every other LLM workflow, including summaries and Wiki generation. New TCP and TLS handshakes add per-request latency and CPU cost.

These costs are accepted because LLM inference time dominates handshake time in this application, while strict request isolation avoids stale keep-alive reuse and provides a deterministic one-request/one-response lifecycle.

## Non-goals

- Serializing embedding or model-catalog requests.
- Replacing downstream Chat SSE or renderer IPC streaming.
- Blocking the Node.js event loop with synchronous network I/O.
- Adding request priorities, multiple provider lanes, or configurable concurrency.
- Sharing a socket, dispatcher, pool, or HTTP/2 session between completion requests.
