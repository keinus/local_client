# Vector Drain Utility Process Design

## Problem

`after_commit` vector queue scheduling currently calls
`retryVectorSyncQueue()` from the Electron main process. Embedding inference is
already isolated in a reusable utility or child process, and explicit vector
drain and rebuild jobs use a worker thread, but the automatic queue consumer
still performs SQLite reads and writes, text preparation, hashing, and LanceDB
operations on the main event loop. A large automatic drain can therefore delay
renderer IPC and make the UI feel blocked.

## Scope

Move only the automatic `after_commit` vector queue consumer into a dedicated
OS process. Keep explicit manual drain and rebuild jobs on their existing worker
path. Reuse the currently warm embedding host and model; do not load another
embedding model in the vector process.

The change does not alter the queue schema, vector identity rules, embedding
model, semantic search behavior, Admin UI, or existing batch-size defaults.

## Architecture

### Main-process drain host

A vector drain host owns one lazily started, long-lived utility process. The
host exposes an asynchronous drain interface to the existing background
scheduler and is responsible for:

- starting and restarting the process;
- allowing only one automatic drain command at a time;
- relaying embedding requests to the existing embedding host with `index`
  priority;
- returning progress, completion, and normalized errors to the scheduler; and
- requesting graceful cancellation and shutdown.

Use Electron `utilityProcess.fork()` in the packaged application and the same
hidden `child_process.fork()` fallback pattern used by the embedding process
when Electron utility processes are unavailable.

Install the host alongside the embedding host during Electron and provider
server startup, before Wiki initialization can schedule automatic work. The
host registers a narrow process-backed runner with `wikiStore`; missing host
installation is a reported unavailable state and never enables inline work.

The main process retains only debounce, request coalescing, retry scheduling,
manual-job coordination, and small control-message handling. It must never fall
back to running an automatic drain inline.

### Vector drain process

The vector process receives one drain command at a time. It performs the
existing `retryVectorSyncQueue()` workflow against file-backed SQLite and
LanceDB, including queue reads, text preparation, hashing, vector writes,
durable marker updates, finalization, and progress calculation.

The process stays alive between commands so repeated document writes do not pay
native module and process startup costs. It receives a fresh data-root and Wiki
configuration snapshot with every command. It closes its local vector and
SQLite resources during graceful shutdown.

The process transport supports both Electron's `process.parentPort` and Node
child-process IPC. Process-specific transport code is kept outside the vector
queue algorithm.

### Warm embedding reuse

The vector process installs an embedding runner that sends an
`embedding_request` to the main-process drain host. The host calls the existing
`embedTextsWithHost()` with `priority: 'index'` and sends the vectors and runtime
status back to the vector process.

This preserves one shared embedding runtime. A model warmed by Admin, vector
indexing, or semantic queries remains warm for automatic drain work. Existing
`probe`, `query`, and `index` priority ordering remains authoritative; a query
can run before the next index request, while an already active embedding batch
is not preempted.

Text and vector messages remain bounded by the existing CPU and WebGPU
embedding batch sizes. Progress messages remain rate-limited.

## Scheduling and Coordination

`scheduleVectorSyncDrain()` keeps its current `after_commit` checks, debounce,
coalescing, limit merging, preferred-document behavior, and capped exponential
retry policy. Its execution step delegates to the process-backed drain runner
instead of calling `retryVectorSyncQueue()` directly.

The scheduler permits one active automatic command. Additional writes merge
into pending state and trigger another command after the active command
finishes.

The existing manual vector worker coordinator pauses automatic scheduling,
requests cancellation of an active automatic command, waits for its current
batch to finalize, and only then starts a manual drain or rebuild. Automatic
scheduling resumes after the manual job finishes. Automatic and manual paths
must not write LanceDB concurrently.

## Cancellation and Shutdown

Cancellation is cooperative and observed at existing batch boundaries. A
completed batch runs its durable marker and finalization path before the command
ends, leaving later documents queued.

Application shutdown follows this order:

1. stop automatic scheduling and request vector-process cancellation;
2. wait for the current automatic batch to finalize;
3. stop active manual vector workers;
4. shut down the vector drain process;
5. close the shared embedding host; and
6. close vector and application databases.

If graceful vector-process shutdown exceeds its timeout, terminate the process.
Durable queue and finalize-marker semantics make the remaining work recoverable
on the next drain or application start.

## Failure Handling

An unexpected vector-process exit rejects the active command. The scheduler
keeps the durable queue and applies its existing maximum of three exponential
backoff retries, starting a fresh process for each retry. The host records its
state and last normalized error for the existing diagnostic status collection;
no Admin layout change is required. Repeated failure leaves the queue for a
future write, manual action, or application restart.

An embedding-host failure fails the active command without starting a second
embedding runtime. A physical vector upsert interrupted before its durable
marker may be repeated idempotently. A persisted finalize marker is recovered
by the existing no-reembedding finalization path.

Process start failures, malformed messages, request timeouts, config changes,
and shutdown races return normalized errors. None of these cases may cause an
inline main-process drain fallback.

## Component Boundaries

- `wikiStore` owns durable queue semantics and background scheduling policy.
- The main-process vector drain host owns process lifecycle and embedding RPC.
- The vector process owns automatic drain execution and local native resources.
- `embeddingHost` continues to own the only shared local embedding runtime.
- The manual worker coordinator owns exclusion between automatic and explicit
  vector jobs.

The scheduler consumes a narrow asynchronous runner contract so its coalescing
and retry behavior can be tested without starting a real process. The runner
accepts the data root, merged drain request, config snapshot, progress callback,
and cancellation predicate, and resolves with the existing vector drain result
shape.

## Verification

Add or update executable smoke coverage for the following:

- an automatic `after_commit` drain executes in a PID different from the
  Electron main PID;
- a main-process timer or IPC probe remains responsive while the vector process
  performs deliberately slow work;
- a prewarmed embedding runtime reports a warm automatic drain request rather
  than loading a second model;
- repeated scheduling coalesces work and never creates concurrent automatic
  consumers;
- a forced vector-process exit preserves the queue and restarts on retry;
- durable finalize markers recover without reembedding after interruption;
- manual drain and rebuild wait for automatic batch-boundary cancellation;
- shutdown finalizes the current batch and leaves later documents queued; and
- process start or embedding RPC failure never invokes the inline drain path.

Run the focused vector scheduler, sync worker, drain, rebuild, repair, lifecycle,
and embedding-host RPC smoke tests. Finish with the complete TypeScript and
renderer build and `git diff --check`.

## Acceptance Criteria

- Automatic vector queue consumption performs no SQLite, hashing, text
  preparation, or LanceDB work on the Electron main event loop.
- The automatic consumer is a separate OS process.
- Automatic drain work reuses the existing warm embedding process and model.
- Existing queue durability, identity recovery, priority, batching, manual-job
  coordination, and shutdown guarantees remain intact.
- Vector process failure leaves recoverable durable work and never degrades to
  inline main-process processing.
