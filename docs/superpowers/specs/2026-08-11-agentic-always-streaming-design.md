# Agentic Always-Streaming Design

## Goal

Every OpenAI-compatible model request made by the Agentic runtime must use streaming, including native tool-call decisions, fallback tool protocols, long-form planning, final responses, retries, and LLM context compaction. Every external request with `metadata.agentic.enabled: true` must return SSE even when the caller omits `stream` or sends `stream: false`.

## Scope

This change applies only to Agentic model traffic and Agentic client responses. Ordinary Chat requests keep their existing caller-selected streaming or JSON response behavior. Local file, terminal, process, Wiki, and MCP tool execution do not use the OpenAI `stream` field; their potentially quiet execution periods are covered by the Agentic SSE heartbeat.

## Architecture

### Agentic upstream invariant

`src/agentic/openAiToolClient.ts` is the common request builder for all Agentic model calls. It will force the final transformed request body to `stream: true` after caller options, `extraBody`, and model-specific transforms have been applied. This placement prevents an omitted option or `extraBody.stream: false` from disabling streaming.

The context compactor will also request `stream: true` explicitly. The common request builder remains the enforcing boundary, while the explicit compactor option documents the intended behavior at the only currently known non-streaming production call site.

Providers that ignore `stream: true` and return one JSON completion remain supported by the existing response sniffing logic. Such a provider does not offer transport activity during generation, so its own server and proxy timeout configuration remains responsible for first-byte latency.

### Agentic downstream invariant

`src/providerServer.ts` will compute Agentic streaming as an invariant: after request validation and Agentic workspace validation, an Agentic request is treated as streaming regardless of the incoming `body.stream` value. A caller sending `stream: false` therefore receives an SSE response. Ordinary Chat requests continue to respect `body.stream`.

SSE responses will include `X-Accel-Buffering: no` to discourage buffering by compatible reverse proxies. During an active Agentic run, the provider will periodically write an SSE comment heartbeat. Heartbeats contain no completion or Agentic event payload, are ignored by existing SSE parsers, and stop when the response ends, the request disconnects, or the run exits.

### Data flow

1. Renderer or REST caller submits a chat completion with `metadata.agentic.enabled: true`.
2. Provider validates authentication, request shape, and Agentic workspace before opening SSE.
3. Provider treats the response as streaming and starts a heartbeat.
4. Agentic runtime calls `requestToolChat`; the common request builder forces upstream `stream: true`.
5. Upstream SSE chunks reset the Agentic LLM idle timer and are parsed for content, reasoning, and tool-call deltas.
6. Agentic progress and final chunks are written downstream; heartbeat comments cover quiet local tool execution and retry intervals.
7. All timers are cleared when the run or response terminates.

## Error handling

- Validation and workspace errors remain JSON errors because they occur before an Agentic run and before SSE headers are opened.
- Runtime errors after SSE starts remain Agentic error events followed by `[DONE]`.
- Client disconnects abort the Agentic run and stop heartbeat activity.
- A provider returning JSON despite `stream: true` continues through the existing JSON compatibility path.
- Upstream proxies that time out before emitting response headers cannot be kept alive by the client; deployment configuration must allow the model's maximum first-byte latency.

## Testing

Tests will prove these behaviors through red-green cycles:

1. A tool-bearing Agentic request streams when the caller omits `stream`.
2. `extraBody.stream: false` cannot disable Agentic streaming.
3. Context compaction sends a streaming upstream request and still returns the same summary text.
4. An external Agentic request with `stream: false` receives SSE, Agentic progress/final events, and `[DONE]`.
5. SSE headers disable proxy buffering.
6. Heartbeat comments are emitted during quiet Agentic work and cease after completion.
7. Existing Agentic transport recovery, long-form idle, IPC streaming, cancellation, and ordinary provider non-stream tests remain green.

## Compatibility

This intentionally changes the external contract for Agentic requests: `stream: false` is no longer honored when `metadata.agentic.enabled` is true. Callers must parse SSE for every Agentic request. Non-Agentic chat completions are unchanged.
