# Embedding Singleton and Vector Drain Pipeline Design

## Problem

The application already routes local embedding requests through one reusable
embedding utility process, but the runtime remains lazy: the model is loaded by
the first real query, drain, rebuild, or explicit Admin warm-up. A cold vector
drain therefore pays model initialization and document preparation
sequentially.

Vector preparation is also serial. Each document is token-aware chunked before
the next document is prepared, and all chunks are prepared before embedding
starts. The resulting rows are then written to LanceDB after embedding
finishes. Long documents spend most of their drain time in repeated tokenizer
calls, while short documents still pay avoidable gaps between preparation,
embedding, and storage.

## Scope

Implement these changes only:

1. Start loading the configured local embedding model in the background during
   application startup and expose it through a module-level singleton API used
   by all consumers.
2. Add a batched tokenizer fast path for ordinary documents while preserving
   the existing exact token-budget algorithm as a fallback.
3. Pipeline chunk preparation, embedding, and LanceDB writes with bounded
   buffering and a single writer.

The following remain out of scope:

- semantic chunk or embedding reuse across document revisions;
- queue schema or vector identity changes;
- increasing the durable vector write limits;
- set-based SQLite finalize rewrites;
- multiple embedding processes or concurrent LanceDB writers;
- changes to the embedding model, dimensions, retrieval quality, or search
  ranking.

## Background Startup Policy

Application startup must not wait for model loading. After runtime config and
the application database have been initialized, the Electron main process
starts embedding preparation in the background. Provider startup and window
creation continue immediately.

Background preparation applies only when semantic search is enabled and the
configured provider is `local_transformers`. Disabled and remote-compatible
embedding configurations report a skipped warm-up without starting a local
model process.

Warm-up failure must not fail application startup. It is recorded in runtime
status and the application log. The failed preparation is not retained as the
permanent singleton result: a later query, vector job, Admin warm-up, or
explicit retry can attempt preparation again.

## Embedding Runtime Singleton

### Public facade

Add a focused `embeddingRuntime` module as the application-facing singleton.
It exposes a narrow API:

- `install()` installs the underlying host-backed embedding runner once;
- `start(config, options)` begins or joins background model preparation;
- `embed(texts, config, options)` joins preparation when necessary and performs
  an embedding request;
- `status(config)` returns lifecycle, runtime-device, error, and host telemetry
  state;
- `reset(reason)` invalidates the current generation and prepares the next
  configured runtime lazily or through a new startup call; and
- `close(options)` shuts down the singleton and its utility process.

The existing `embeddingHost` remains responsible for the priority queue,
process lifecycle, telemetry, timeouts, and communication with
`workers/embeddingProcess`. The facade is the public composition boundary; it
does not move inference into Electron's main process and does not create a
second model owner.

### Singleton identity and generation

Preparation is keyed by the existing local embedding runtime fingerprint. For
one fingerprint and generation, the facade owns at most one preparation
Promise. Concurrent startup, drain, search, and Admin calls join that Promise.

A successful preparation transitions the runtime to `ready`. A failed Promise
transitions it to `failed`, records the normalized error, and is removed from
the joinable preparation map so a future call can retry. Configuration reset or
shutdown increments a generation. Completion from an older generation may be
observed for cleanup and telemetry but cannot replace the current generation's
state.

The singleton reports at least `idle`, `loading`, `ready`, `failed`,
`stopping`, and `stopped`. Existing host telemetry remains available through
the facade so Admin diagnostics do not need a second source of truth.

### Consumer migration

Electron startup, provider startup, IPC jobs, embedding device probes, semantic
queries, vector workers, and the automatic vector drain host call the facade.
Worker and vector-process embedding RPC continues to terminate in the Electron
main process, where it delegates to the same singleton.

The automatic background warm-up uses `index` priority. Explicit Admin warm-up
retains `probe` priority. Queries retain `query` priority. An active inference
batch remains non-preemptible, and the existing priority ordering selects the
next request.

## Batched Tokenizer Fast Path

### Candidate generation

For a window of documents, generate deterministic character-based candidate
boundaries using the existing Markdown-aware boundary preference and UTF-16
safety helpers. Build candidate metadata, body, passage, and overlap strings
without invoking the tokenizer for every boundary independently.

Submit the candidate strings to the tokenizer as bounded arrays with
`padding: false`, `truncation: false`, and `return_tensor: false`. Token counts
are derived from the returned row arrays or attention masks. Batch size is
bounded independently of embedding batch size so dense or unusually large
documents cannot create an unbounded tokenizer request.

### Fast-path acceptance

A document uses the fast path only when every generated chunk can be proven to
satisfy all existing invariants:

- body content is at most 384 tokens;
- the complete E5 passage, including prefix and special tokens, is at most 512
  tokens;
- overlap is at most 64 tokens and, where the preceding body is large enough,
  at least 48 tokens;
- chunks cover the original body from offset zero through its final offset with
  no gap and strict forward progress;
- preferred Markdown boundaries remain deterministic; and
- no boundary splits a UTF-16 surrogate pair.

The metadata-only behavior and metadata token budget remain unchanged.

### Exact fallback

If the batched tokenizer cannot return one count per candidate, any candidate
exceeds a budget, overlap cannot be proven, metadata requires fitting, or a
coverage invariant fails, process that document with the existing exact
token-aware algorithm. Dense CJK, punctuation-heavy input, oversized metadata,
and tokenizer implementation differences are expected fallback cases, not
drain failures.

Fast and fallback paths must produce the same externally visible chunk schema.
The existing chunking fingerprint and vector table identity remain unchanged
because retrieval semantics and limits do not change. Tests compare exact
boundaries for representative ordinary fixtures before retaining this identity.
If equivalence cannot be demonstrated, the fast path must be revised rather
than changing the fingerprint as part of this work.

## Bounded Vector Pipeline

### Ownership

The vector utility process or explicit vector worker owns pipeline
orchestration. The embedding singleton remains in the Electron main process
and performs inference through existing RPC. LanceDB handles remain local to
the vector execution process or worker. `wikiStore` continues to own queue
selection, durable marker staging, finalization, failure isolation, and retry
semantics.

### Stages

The pipeline has three bounded stages:

1. **Prepare:** Read one document window and create verified chunks using the
   batched tokenizer fast path or exact fallback.
2. **Embed:** Send verified chunk texts to the singleton in the existing CPU or
   WebGPU embedding microbatch sizes and combine returned vectors with chunk
   metadata.
3. **Write:** Accumulate embedded rows into the existing maximum of 32 documents
   or 512 KiB of source bodies, then execute the existing LanceDB replace or
   append operation.

Each pipeline slot keeps document identity and revision metadata so SQLite
staging applies to the same queue snapshots selected before preparation.

### Concurrency and buffering

Preparation of the next window may run while the current window is embedding.
Embedding of the next microbatches may run while the previous completed write
group is being written. The pipeline permits:

- one active preparation window;
- one active embedding request, as enforced by the singleton host; and
- one active LanceDB writer.

At most one completed write group and one next preparation window may be held
beyond the active stages. Backpressure stops preparation when those slots are
full. The pipeline does not use unbounded `Promise.all`, does not launch
parallel tokenizer work for the same tokenizer instance, and does not write to
one LanceDB table concurrently.

Embedding results remain grouped by their source documents before durable
status is staged. A document is never marked staged until all of its chunks are
embedded and its corresponding physical LanceDB operation succeeds.

### Startup overlap

Because startup calls `embeddingRuntime.start()` without awaiting it, vector
document preparation can begin while the singleton is loading. When the first
embedding microbatch reaches the embed stage, it joins the same preparation
Promise. This overlaps cold model initialization with SQLite reads and chunk
preparation without starting a duplicate runtime.

## Failure, Cancellation, and Shutdown

### Warm-up and runtime failures

Background warm-up failure is logged and surfaced in singleton diagnostics but
does not stop UI or provider startup. A real embedding request joins an active
preparation or retries after a failed one. The existing request timeout remains
authoritative.

Configuration reset invalidates old completion using the generation check and
starts preparation for the new configuration only when explicitly requested by
startup/config handling or by the next consumer. Shutdown prevents new starts,
waits for or terminates the current host operation using existing timeout
rules, and ends in `stopped`.

### Pipeline failures

When preparation fails after exact fallback, or embedding or write fails, the
pipeline stops accepting new documents. Already successful physical writes are
staged and finalized with existing durable marker semantics. The failed write
group enters the existing recursive binary split path so one bad document does
not discard successful siblings.

No subsequent stage may commit results for a document whose queue snapshot has
become stale. Existing compare-and-set staging and finalization checks remain
the authority.

### Cancellation

Cancellation is checked before reading another window, before dispatching each
embedding microbatch, and after every physical write group. Prepared but
unembedded data and embedded but unwritten buffers are discarded. An active
embedding request is not force-preempted. An active LanceDB write completes,
then its successfully written documents are staged and finalized before the
job rejects with `job_canceled`.

Automatic/manual exclusion and batch-boundary cancellation continue to be
owned by the existing vector job coordinator. The pipeline must not weaken the
shutdown ordering that closes vector execution before the embedding singleton.

## Observability

Extend vector benchmark and job results with additive phase metrics:

- `preparationMs`;
- `embeddingWaitMs` and `embeddingMs`;
- `writeMs`;
- tokenizer batch count;
- exact-fallback document count;
- prepared, embedded, and written chunk counts; and
- maximum buffered documents and chunks.

Existing `elapsedMs`, `docsPerSecond`, `etaMs`, `writeBatches`, embedding host
queue wait, cold/warm state, and runtime-device metrics remain intact. Metrics
are observational and may not fail indexing.

## Verification

### Embedding singleton

- Concurrent calls from startup, query, vector RPC, and Admin join one model
  preparation and create one embedding utility process.
- Electron provider and renderer startup complete without waiting for a
  deliberately delayed model load.
- A cold startup warm-up and first drain share one preparation Promise.
- Preparation failure leaves the app running and a later request retries.
- Configuration generation changes reject stale readiness updates.
- Reset and shutdown close the one underlying runtime without leaking queued
  callers.

### Tokenizer batching

- Ordinary multilingual Markdown produces boundaries identical to the current
  exact algorithm with fewer tokenizer calls.
- Dense CJK, metadata-heavy, punctuation-heavy, long-whitespace, and
  supplementary-Unicode fixtures exercise exact fallback where required.
- All passage, body, overlap, coverage, Markdown-boundary, determinism, and
  surrogate-pair assertions in `smoke-wiki-vector-chunks` continue to pass.
- A malformed or incomplete batched tokenizer response falls back safely.

### Pipeline

- Barrier-controlled fakes prove preparation overlaps embedding and embedding
  overlaps writing.
- Instrumentation proves at most one embedding request and one LanceDB write are
  active at a time.
- Buffer high-water marks remain within configured bounds.
- Embedding failure, write failure, recursive split retry, stale queue rows,
  cancellation, finalize recovery, and shutdown preserve existing durability.
- Automatic utility-process drains and explicit worker drains exercise the same
  pipeline implementation.

Run the focused embedding host/RPC, vector chunk, vector batch, vector process,
sync worker, manual drain, rebuild, repair, lifecycle, and cancellation smoke
tests. Run the production-path vector drain benchmark for short and long
fixtures in stub mode, followed by a small real WebGPU or CPU run when the
bundled model is available. Finish with the complete build and
`git diff --check`.

## Acceptance Criteria

- The local embedding model begins loading in the background during normal app
  startup without delaying provider or renderer availability.
- All local embedding consumers use one facade and one underlying model
  process; concurrent starts never load duplicate runtimes.
- Ordinary token-aware chunk preparation uses batched tokenizer calls while all
  existing retrieval-quality invariants remain unchanged.
- Chunk preparation, embedding, and LanceDB writing overlap with bounded memory
  and exactly one writer.
- Existing query priority, cancellation boundaries, queue CAS checks, durable
  finalize recovery, automatic/manual exclusion, and shutdown guarantees remain
  intact.
- The benchmark reports phase timing and demonstrates improvement without
  changing vector identity, retrieval behavior, or output schema.
