# Agentic Context Recovery Design

## Goal

Recover an agentic turn from an OpenAI-compatible upstream
`error.code = upstream_input_too_large` without an unbounded retry loop, while
showing every compaction stage to the user and retaining an audit trail.

## Constraints

- Use only OpenAI-compatible endpoints: `GET /v1/models` and
  `POST /v1/chat/completions`.
- Apply a hard preflight limit only when the model context window is known from
  provider metadata or an explicit configuration value.
- Do not impose the RAG `upstreamMaxBytes` cap on agentic model requests.
- Preserve the latest real user request exactly.
- Preserve valid assistant tool-call/tool-result groups atomically.
- Do not delete stored parent history. Continuations and resets operate on the
  outbound model context and retain the parent session for audit.

## Recovery State Machine

1. Send the original request.
2. On `upstream_input_too_large`, run deterministic compaction and retry once.
3. On the same error, run LLM map/reduce compaction with the selected model
   through `/v1/chat/completions`, then retry once.
4. On the same error, build a minimal continuation context containing the
   essential system contract, exact latest real user request, work ledger,
   workspace and artifact references, then retry once.
5. If the minimal continuation also returns the same error, throw
   `upstream_input_too_large_after_history_reset` as a non-retryable terminal
   error.

No model fallback or session-manager recovery message is allowed for a capacity
error. The LLM compactor recursively splits a chunk that is itself too large;
an unsplittable current user input fails terminally.

## Observability

Each compaction strategy emits `context_compression` events with:

- `strategy`: `deterministic`, `llm`, or `history_reset`
- `phase`: `started`, `completed`, or `failed`
- request and recovery attempt numbers
- reason and error code
- before/after message counts
- before/after estimated tokens
- summary size when applicable

The renderer keeps these events, shows a Korean transcript card for each phase,
and exposes the active stage in the run progress UI. Provider logs write the
same strategy, phase, attempt, and size metrics. Events remain in the persisted
run/session history.

## Context Window Discovery

Model catalog fields such as `context_length`, `context_window`,
`max_context_length`, and `max_input_tokens` are accepted when advertised.
An explicit configuration override has the next priority. Built-in model
knowledge may be displayed as an estimate but must not be treated as a hard
provider limit. Missing metadata remains unknown and skips hard preflight.

## Safety

The latest real user message and multimodal content are never silently
truncated. The final history reset removes prior outbound history only; it
does not erase database records. Terminal capacity errors are marked
non-retryable so the session manager cannot re-enter its persistent retry loop.
