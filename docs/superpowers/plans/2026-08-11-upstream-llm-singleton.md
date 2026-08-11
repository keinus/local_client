# Upstream LLM Singleton Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Route every upstream chat-completion request through one process-wide FIFO client that permits exactly one active streaming request, uses a fresh connection per request, and closes that connection before starting the next request.

**Architecture:** A new `UpstreamLlmClient` owns the global queue, timeout/cancellation wiring, OpenAI-compatible SSE consumption, normalized completion result, and per-request Undici dispatcher. `llmClient` and `providerServer` become the only high-level adapters over that singleton; all existing Agentic, Wiki, analysis, compaction, Chat, and RAG workflows reach the upstream server through those adapters.

**Tech Stack:** TypeScript/CommonJS, Electron main process, Node.js, Undici 7, OpenAI-compatible SSE, executable smoke scripts, PowerShell verification commands.

## Global Constraints

- Every production request to an upstream chat-completions endpoint passes through one process-wide `UpstreamLlmClient` singleton.
- The singleton owns a global FIFO queue and permits exactly one active upstream completion request across Chat, Agentic, RAG, Wiki, analysis, compaction, retry, and continuation workflows.
- Logical serialization uses Promises and must not block the Node.js event loop.
- Every upstream completion body contains `stream: true`, including structured JSON, summaries, and requests whose downstream client expects non-stream JSON.
- A queue lease remains held until `[DONE]`, valid terminal end-of-stream, cancellation, timeout, or failure cleanup has completed; receiving response headers is not completion.
- Every dispatched request creates a fresh Undici dispatcher/socket and closes or destroys it before the next queued request connects. No socket, dispatcher, pool, or HTTP/2 session is shared between requests.
- A queued request cancelled before dispatch never opens a socket or sends HTTP headers.
- Model catalog, embedding, Electron IPC, and main-to-embedded-provider loopback traffic are outside this singleton.
- Preserve downstream Chat SSE, Agentic IPC events, external REST compatibility, continuation behavior, provider-specific tool parsing, and existing timeout/error contracts.
- Preserve CommonJS modules, two-space indentation, semicolons, single quotes, and Electron security defaults.
- Follow red-green-refactor: no production behavior change is written until its focused smoke test has failed for the intended missing behavior.

## File Structure

- Create `src/upstreamLlmClient.ts`: singleton FIFO scheduler, per-request transport, SSE consumption, normalized completion result, cancellation, timeout, and diagnostics.
- Create `scripts/smoke-upstream-llm-singleton.ts`: real HTTP-server proof of global single-flight execution, distinct sockets, prompt closure, FIFO ordering, and cancellation/error release.
- Modify `src/llmClient.ts`: delegate all completion traffic to the singleton, force streaming for JSON/text/Agentic callers, and retain public parsing helpers as compatibility adapters.
- Modify `src/agentic/openAiToolClient.ts`: consume the singleton-normalized completion and pass live delta callbacks into the request rather than reading a response body independently.
- Modify `scripts/smoke-llm-client-delayed-json.ts`, `scripts/smoke-llm-continuation.ts`, `scripts/smoke-llm-stream-resilience.ts`, and `scripts/smoke-agentic-always-streaming.ts`: characterize streaming-only internal completion behavior and preserved parsing/recovery.
- Modify `src/providerServer.ts`: replace direct `longLivedFetch`/`postJsonFetch` upstream access with the singleton and adapt Chat/RAG relay and non-stream downstream projection.
- Modify `scripts/smoke-provider-nonstream-delayed-json.ts`, `scripts/smoke-provider-stream-resilience.ts`, `scripts/smoke-rag-long-context-stream.ts`, `scripts/smoke-rag-upstream-error-fallback.ts`, and `scripts/smoke-agentic-ipc-local-provider.ts`: prove ordinary Chat, RAG, and Agentic share the same upstream lane.
- Create `scripts/smoke-upstream-llm-architecture.ts`: enforce the singleton as the only production chat-completion network boundary.
- Modify `package.json` and `scripts/smoke-all.ts`: register the new executable smokes.
- Modify `README.md` and `manual.md`: document global serialization, streaming-only completion traffic, and one-request/one-connection behavior.

---

### Task 1: Build the single-flight, one-connection upstream client

**Files:**
- Create: `scripts/smoke-upstream-llm-singleton.ts`
- Create: `src/upstreamLlmClient.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Produces: `createUpstreamLlmClient(dependencies?)` for real-behavior tests with injectable `fetchImpl` and `AgentCtor` only at construction.
- Produces: `getUpstreamLlmClient()` returning one module-level process singleton.
- Produces: `client.request(options) => Promise<UpstreamLlmCompletion>`.
- Consumes: `{ url, headers?, body, signal?, idleTimeoutMs?, overallTimeoutMs?, timeoutCode?, profile?, onEvent?, onActivity?, fetchImpl? }`.
- Produces live events shaped as `{ raw, data, payload, done, contentDelta, reasoningDelta, toolCallDeltas, finishReason }`.
- Produces final fields `{ status, ok, headers, content, reasoningContent, toolCalls, finishReason, usage, payload, errorText, doneSeen, transportMode }`.
- Produces diagnostics through `client.snapshot()` shaped as `{ active: boolean, activeRequestId: string, queued: number, sequence: number }`.

- [ ] **Step 1: Write the failing singleton transport smoke**

Create `scripts/smoke-upstream-llm-singleton.ts` around a real `node:http` server. The server must record connection identity, concurrent request count, received bodies, and socket close events. Use deferred response gates so request A remains active while request B is submitted:

```ts
/* eslint-disable no-console */
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

const { createUpstreamLlmClient } = require('../src/upstreamLlmClient');

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_for_timeout');
}

async function main() {
  const gates = [deferred(), deferred(), deferred()];
  const calls: any[] = [];
  const sockets = new Map<any, number>();
  const closedSockets: number[] = [];
  let nextSocketId = 0;
  let active = 0;
  let maxActive = 0;

  const server = http.createServer(async (req, res) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) raw += chunk;
    const socketId = sockets.get(req.socket);
    const call = { socketId, body: JSON.parse(raw), started: Date.now() };
    calls.push(call);
    const gate = gates[calls.length - 1];
    await gate.promise;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `answer-${calls.length}` }, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.end('data: [DONE]\n\n');
    active -= 1;
  });
  server.on('connection', (socket) => {
    const id = ++nextSocketId;
    sockets.set(socket, id);
    socket.on('close', () => closedSockets.push(id));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const client = createUpstreamLlmClient();
  const url = `http://127.0.0.1:${(server.address() as any).port}/v1/chat/completions`;
  const first = client.request({ url, body: { model: 'smoke', messages: [] } });
  const second = client.request({ url, body: { model: 'smoke', messages: [] } });
  await waitFor(() => calls.length === 1);
  assert.equal(maxActive, 1);
  assert.equal(client.snapshot().queued, 1);
  assert.equal(calls[0].body.stream, true);

  gates[0].resolve();
  const firstResult = await first;
  assert.equal(firstResult.content, 'answer-1');
  await waitFor(() => closedSockets.includes(calls[0].socketId));
  await waitFor(() => calls.length === 2);
  assert.notEqual(calls[0].socketId, calls[1].socketId);
  assert.equal(maxActive, 1);
  gates[1].resolve();
  await second;
  await waitFor(() => closedSockets.includes(calls[1].socketId));

  const queuedAbort = new AbortController();
  const third = client.request({ url, body: { model: 'smoke', messages: [] } });
  const cancelled = client.request({ url, body: { model: 'smoke', messages: [] }, signal: queuedAbort.signal });
  queuedAbort.abort('queued_cancel');
  await assert.rejects(cancelled, /queued_cancel|aborted/);
  await waitFor(() => calls.length === 3);
  gates[2].resolve();
  await third;
  assert.equal(calls.length, 3, 'queued cancellation must not reach the server');

  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  console.log(JSON.stringify({ ok: true, calls: calls.length, maxActive, sockets: nextSocketId }));
}

void main().catch((error) => {
  console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
});
```

- [ ] **Step 2: Register the smoke and verify RED**

Add to `package.json`:

```json
"smoke:upstream-llm-singleton": "npm run build:node && node build/scripts/run-electron-node.js build/scripts/smoke-upstream-llm-singleton.js"
```

Add `electronScript('smoke-upstream-llm-singleton')` beside the other upstream adapter smokes in `scripts/smoke-all.ts`.

Run:

```powershell
npm.cmd run build:node
```

Expected: FAIL with `Cannot find module '../src/upstreamLlmClient'` from the new smoke.

- [ ] **Step 3: Implement the FIFO scheduler and per-request dispatcher**

Create `src/upstreamLlmClient.ts` with a queue entry that owns its abort listener and a drain loop that does not start the next entry until `execute()` has consumed and cleaned up the current response:

```ts
const { Agent, fetch: undiciFetch } = require('undici');
const { shiftSseFrames, extractSseDataLines } = require('./sse');

function createAbortError(reason = 'aborted') {
  const error: any = new Error(String(reason || 'aborted'));
  error.name = 'AbortError';
  error.code = String(reason || 'aborted');
  error.reason = reason;
  return error;
}

function createUpstreamLlmClient(dependencies: any = {}) {
  const fetchImpl = dependencies.fetchImpl || undiciFetch;
  const AgentCtor = dependencies.AgentCtor || Agent;
  const queue: any[] = [];
  let active: any = null;
  let sequence = 0;

  const drain = () => {
    if (active) return;
    while (queue.length) {
      const entry = queue.shift();
      if (entry.signal?.aborted) {
        entry.cleanupQueuedAbort();
        entry.reject(createAbortError(entry.signal.reason));
        continue;
      }
      active = entry;
      entry.cleanupQueuedAbort();
      Promise.resolve(execute(entry.options, {
        fetchImpl: entry.options.fetchImpl || fetchImpl,
        AgentCtor
      }))
        .then(entry.resolve, entry.reject)
        .finally(() => {
          active = null;
          queueMicrotask(drain);
        });
      return;
    }
  };

  const request = (options: any = {}) => new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal?.aborted) {
      reject(createAbortError(signal.reason));
      return;
    }
    const requestId = `upstream_llm_${++sequence}`;
    const abortQueued = () => {
      const index = queue.indexOf(entry);
      if (index >= 0) queue.splice(index, 1);
      entry.cleanupQueuedAbort();
      reject(createAbortError(signal?.reason));
    };
    const entry: any = {
      requestId,
      options: { ...options, requestId },
      signal,
      resolve,
      reject,
      cleanupQueuedAbort: () => signal?.removeEventListener?.('abort', abortQueued)
    };
    signal?.addEventListener?.('abort', abortQueued, { once: true });
    queue.push(entry);
    drain();
  });

  return {
    request,
    snapshot: () => ({
      active: Boolean(active),
      activeRequestId: String(active?.requestId || ''),
      queued: queue.length,
      sequence
    })
  };
}
```

Implement `execute()` in the same file with these exact lifecycle rules:

1. clone the caller body and overwrite `stream: true` after all caller fields;
2. create `new AgentCtor({ bodyTimeout: 0, headersTimeout: 0, pipelining: 0 })`;
3. create an internal `AbortController`, propagate the external signal, and arm an idle timer before fetch plus an overall timer;
4. call the injected or real fetch with the dedicated dispatcher and `Connection: close` added after caller headers;
5. refresh the idle timer and call `onActivity` on every body chunk;
6. consume JSON compatibility bodies or SSE frames completely;
7. call `await dispatcher.close()` on successful completion;
8. call `await dispatcher.destroy(error)` after abort, timeout, malformed stream, connection failure, or consumer callback failure;
9. clear timers and signal listeners in `finally` before resolving/rejecting, so `drain()` cannot dispatch the next entry early.

Use an idempotent cleanup closure:

```ts
let cleaned = false;
async function cleanup(error = null) {
  if (cleaned) return;
  cleaned = true;
  clearTimeout(idleTimer);
  clearTimeout(overallTimer);
  externalSignal?.removeEventListener?.('abort', abortByExternal);
  if (error) await dispatcher.destroy(error);
  else await dispatcher.close();
}
```

- [ ] **Step 4: Centralize SSE normalization in the singleton**

Move the OpenAI-compatible stream accumulation responsibilities currently inside `llmClient.completionStreamText` into private helpers in `src/upstreamLlmClient.ts`. Preserve these behaviors exactly:

- sniff JSON compatibility responses when `Content-Type` is not reliable;
- use `shiftSseFrames` and `extractSseDataLines`;
- reject malformed data with `invalid_upstream_sse_json`;
- accumulate visible content and reasoning separately;
- merge indexed/id-based OpenAI tool-call deltas;
- use `QwenStreamingToolCallParser` and `normalizeStreamingTextDelta` when a Qwen profile is supplied;
- emit live normalized events through `onEvent`;
- accept `[DONE]` or end-of-stream after a finish reason as terminal;
- reject EOF without `[DONE]` or finish reason as `provider_stream_terminated` and attach partial text/reasoning metadata;
- return non-2xx bodies through `errorText` and parsed `payload` without treating them as a successful completion.

The final event/result projection must be explicit:

```ts
return {
  status: Number(response.status || 0),
  ok: response.ok === true,
  headers: response.headers,
  content: normalizedParts.content,
  reasoningContent: normalizedParts.reasoning,
  toolCalls: orderedToolCalls(toolCallsByKey),
  finishReason,
  usage,
  payload: jsonPayload,
  errorText,
  doneSeen,
  transportMode
};
```

Do not resolve the request at the first `finish_reason`; keep consuming until `[DONE]` or body EOF so the response is fully received before graceful connection shutdown.

- [ ] **Step 5: Verify GREEN, cancellation, and error release**

Extend the smoke with an active-abort route and a malformed-SSE route. Submit a valid request behind each failure and assert it starts, proving the lease was released. Then run:

```powershell
npm.cmd run smoke:upstream-llm-singleton
```

Expected: PASS with `maxActive: 1`, three initial calls on three distinct sockets, queued cancellation absent from server records, and post-error requests completing.

- [ ] **Step 6: Commit the core client**

```powershell
git add src/upstreamLlmClient.ts scripts/smoke-upstream-llm-singleton.ts package.json scripts/smoke-all.ts
git commit -m "feat(llm): add serialized upstream client"
```

---

### Task 2: Route internal LLM and Agentic completions through the singleton

**Files:**
- Modify: `src/llmClient.ts`
- Modify: `src/agentic/openAiToolClient.ts`
- Modify: `scripts/smoke-llm-client-delayed-json.ts`
- Modify: `scripts/smoke-llm-continuation.ts`
- Modify: `scripts/smoke-llm-stream-resilience.ts`
- Modify: `scripts/smoke-agentic-always-streaming.ts`

**Interfaces:**
- Consumes: `getUpstreamLlmClient().request(options)` from Task 1.
- Preserves: `chatJson`, `runPagedText`, `runPagedJson`, `completionFinishReason`, `completionText`, and `completionStreamText` exports.
- Changes: `chatCompletion(options)` returns `{ completion, url }`, where `completion` is the normalized Task 1 result rather than an unread upstream `Response`.
- Produces: live Agentic deltas by passing `onEvent` into the singleton request before dispatch.

- [ ] **Step 1: Write failing streaming-only facade assertions**

In `scripts/smoke-llm-client-delayed-json.ts`, change the controlled upstream to emit SSE and record every request body. Add concurrent `chatJson` and `runPagedText` calls and assert:

```ts
assert(upstream.calls.every((call) => call.body.stream === true), 'all llmClient completions must stream');
assert.equal(upstream.maxActive, 1, 'llmClient calls must share the singleton lane');
assert.equal(upstream.socketIds.size, upstream.calls.length, 'llmClient must not reuse upstream sockets');
```

In `scripts/smoke-agentic-always-streaming.ts`, retain the existing context-compactor assertion and add a `chatJson({ stream: false, fetchImpl })` case whose captured body must still contain `stream: true`.

- [ ] **Step 2: Run focused smokes to verify RED**

Run:

```powershell
npm.cmd run smoke:llm-client-delayed-json
npm.cmd run smoke:agentic-always-streaming
```

Expected: FAIL because non-stream `llmClient` calls still send `stream: false` and `chatCompletion` still selects its own transport.

- [ ] **Step 3: Replace `llmClient` transport selection with the singleton**

Remove the production imports of `postJsonFetch` and `longLivedFetch` from `src/llmClient.ts`. Import `getUpstreamLlmClient` and make `chatCompletion` force streaming at the final network boundary:

```ts
const { getUpstreamLlmClient } = require('./upstreamLlmClient');

async function chatCompletion(options: any = {}): Promise<any> {
  const runtime = buildRuntime(options);
  const urls = buildChatCompletionUrls(runtime.baseUrl, runtime.apiPaths);
  if (!urls.length) throw new Error('upstream_chat_url_missing');
  const body = { ...(options.body || {}), stream: true };
  const prepared = prepareUpstreamJsonBody(body, runtime.maxBodyBytes ? { maxBytes: runtime.maxBodyBytes } : {});
  const completion = await getUpstreamLlmClient().request({
    url: urls[0],
    headers: {
      'Content-Type': 'application/json',
      ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {}),
      ...(options.headers && typeof options.headers === 'object' ? options.headers : {})
    },
    body: JSON.parse(prepared.json),
    signal: options.signal,
    idleTimeoutMs: runtime.timeoutMs,
    overallTimeoutMs: runtime.overallTimeoutMs,
    profile: options.modelProfile,
    fetchImpl: options.fetchImpl,
    onEvent: options.onEvent
  });
  return { completion, url: urls[0] };
}
```

Keep byte-budget and context-window preflight before queue insertion so locally invalid requests do not occupy the singleton.

- [ ] **Step 4: Adapt text, JSON, and Agentic consumers**

Update the three direct `chatCompletion` consumers in `llmClient` and `openAiToolClient`:

- `requestJsonPayload` reads `result.completion.content`, parses JSON, and uses the normalized finish reason;
- `runPagedText` always calls the streaming singleton and appends normalized content/reasoning;
- `requestToolChatOnce` supplies an `onEvent` adapter that forwards content, reasoning, and tool-call deltas to the existing `options.onDelta`, then reads the normalized tool calls and finish reason.

Use this projection in `openAiToolClient`:

```ts
const result = await chatCompletion({
  runtime: options.runtime,
  timeoutCode: options.timeoutCode || 'agentic_llm_timeout',
  signal: options.signal,
  fetchImpl: options.fetchImpl,
  disableBodyByteLimit: true,
  skipContextWindowPreflight: true,
  modelProfile: built.profile,
  body: built.body,
  onEvent: (event) => {
    if (event.contentDelta) options.onDelta?.({ delta: event.contentDelta });
    if (event.reasoningDelta) options.onDelta?.({ reasoning: event.reasoningDelta });
    for (const toolCallDelta of event.toolCallDeltas || []) {
      options.onDelta?.({ toolCallDelta });
    }
  }
});
const completion = result.completion;
```

Keep `completionStreamText(resp, options)` as a compatibility helper for parser-specific smokes, but implement it by delegating to an exported `consumeUpstreamLlmResponseForTest` parser from the singleton module. Production callers must not use it to consume a network response independently.

- [ ] **Step 5: Verify internal workflows GREEN**

Run:

```powershell
npm.cmd run smoke:llm-client-delayed-json
npm.cmd run smoke:llm-continuation
npm.cmd run smoke:llm-stream-resilience
npm.cmd run smoke:agentic-always-streaming
npm.cmd run smoke:agentic-openai-json-fallback
npm.cmd run smoke:agentic-context-compression
```

Expected: all commands exit 0; every observed completion body streams, continuations remain sequential, tool calls/reasoning remain intact, and malformed/truncated stream behavior is unchanged.

- [ ] **Step 6: Commit the internal-client migration**

```powershell
git add src/llmClient.ts src/agentic/openAiToolClient.ts scripts/smoke-llm-client-delayed-json.ts scripts/smoke-llm-continuation.ts scripts/smoke-llm-stream-resilience.ts scripts/smoke-agentic-always-streaming.ts
git commit -m "refactor(llm): route internal completions through singleton"
```

---

### Task 3: Route ordinary Chat and RAG provider traffic through the singleton

**Files:**
- Modify: `src/providerServer.ts`
- Modify: `scripts/smoke-provider-nonstream-delayed-json.ts`
- Modify: `scripts/smoke-provider-stream-resilience.ts`
- Modify: `scripts/smoke-rag-long-context-stream.ts`
- Modify: `scripts/smoke-rag-upstream-error-fallback.ts`
- Modify: `scripts/smoke-agentic-ipc-local-provider.ts`

**Interfaces:**
- Consumes: the same `getUpstreamLlmClient().request(options)` singleton used by Task 2.
- Preserves: downstream provider HTTP status, non-stream JSON response shape, streaming SSE chunks, `[DONE]`, continuation, history persistence, RAG trace, and client-disconnect cancellation.
- Produces: one queued upstream request per Chat/Agentic model attempt, with downstream stream events projected from singleton `onEvent` callbacks.

- [ ] **Step 1: Write failing cross-feature serialization assertions**

Extend `scripts/smoke-agentic-ipc-local-provider.ts` so its controlled upstream records `active`, `maxActive`, socket IDs, and close events. While a gated desktop Agentic request is active, start an ordinary provider Chat request against the same process. Assert before releasing Agentic:

```ts
assert.equal(upstream.calls.length, callsBeforeChat + 1, 'ordinary Chat must wait behind active Agentic');
assert.equal(upstream.maxActive, 1, 'Chat and Agentic must share one upstream lane');
```

After releasing Agentic, assert Chat starts on a new socket and completes. In `scripts/smoke-provider-nonstream-delayed-json.ts`, assert the inbound downstream request may remain `stream: false` while the controlled upstream body is `stream: true`.

- [ ] **Step 2: Run integration smokes to verify RED**

Run:

```powershell
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:provider-nonstream-delayed-json
```

Expected: FAIL because `providerServer` still owns a separate transport and can overlap Agentic/internal singleton traffic; the non-stream provider path still sends `stream: false` upstream.

- [ ] **Step 3: Replace `providerServer` direct upstream fetches**

Remove the `postJsonFetch` and `longLivedFetch` imports from `src/providerServer.ts` and import `getUpstreamLlmClient`. Replace `fetchUpstreamChatCompletion` with a wrapper that performs existing body transformation/budget checks and then calls the singleton:

```ts
async function fetchUpstreamChatCompletion({
  baseUrl,
  token,
  upstreamBody,
  signal,
  onAttempt,
  onEvent,
  onActivity,
  apiPaths = null,
  ragConfig = null,
  timeoutMs = 900000
}) {
  const urls = buildChatCompletionUrls(baseUrl, apiPaths);
  if (!urls.length) throw new Error('upstream_chat_url_missing');
  const budget = normalizeUpstreamMaxBudget(ragConfig || {});
  const prepared = prepareUpstreamJsonBody(
    { ...upstreamBody, stream: true },
    { maxBytes: budget.maxBytes }
  );
  onAttempt?.(urls[0]);
  const completion = await getUpstreamLlmClient().request({
    url: urls[0],
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.parse(prepared.json),
    signal,
    idleTimeoutMs: timeoutMs,
    overallTimeoutMs: Math.max(30 * 60 * 1000, timeoutMs * 2),
    onEvent,
    onActivity
  });
  return { completion, url: urls[0] };
}
```

Retain the current prompt-budget and model-profile transformation order. Do not route the loopback `runInternalWikiQuery` call or IPC-to-provider stream through this singleton; those URLs point to the embedded provider and are outside the upstream boundary.

- [ ] **Step 4: Adapt non-stream downstream responses and upstream errors**

Refactor `fetchCompletionPayload` and `completeNonStreamWithContinuation` to consume the normalized completion. For a successful streamed upstream result, synthesize the same OpenAI-compatible payload currently returned downstream:

```ts
const payload = completionPayloadWithText({
  id: `chatcmpl-${cryptoRandomId()}`,
  object: 'chat.completion',
  created: Math.floor(Date.now() / 1000),
  model: upstreamBody.model,
  choices: [],
  usage: completion.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
}, completion.content, completion.finishReason || 'stop');
```

Preserve reasoning metadata and tool-call data where the existing downstream contract exposes them. For a non-2xx completion, use `completion.status`, `completion.errorText`, and `completion.payload` in the existing fallback/error classifiers.

- [ ] **Step 5: Adapt streaming downstream relay**

Replace unread-response relay with singleton live events. The `onEvent` adapter must:

- ignore the upstream `[DONE]` because `providerServer` owns downstream finalization;
- forward valid raw upstream data frames for ordinary deltas;
- suppress or rewrite length finish frames when continuation is required;
- update `onStreamActivity` on every frame;
- retain accumulated content/reasoning from the normalized result for history and fallback;
- write exactly one downstream `[DONE]` after all continuation attempts finish.

Keep `startSseHeartbeat`, `X-Accel-Buffering: no`, downstream client abort propagation, and partial-history recovery unchanged.

- [ ] **Step 6: Verify Chat/RAG/Agentic integration GREEN**

Run:

```powershell
npm.cmd run smoke:provider-nonstream-delayed-json
npm.cmd run smoke:provider-stream-resilience
npm.cmd run smoke:rag-long-context-stream
npm.cmd run smoke:rag-upstream-error-fallback
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:agentic-rag
```

Expected: all commands exit 0; Chat and Agentic never overlap upstream, non-stream downstream clients still receive JSON, streaming clients retain live SSE, and every upstream attempt uses a distinct closed socket.

- [ ] **Step 7: Commit the provider migration**

```powershell
git add src/providerServer.ts scripts/smoke-provider-nonstream-delayed-json.ts scripts/smoke-provider-stream-resilience.ts scripts/smoke-rag-long-context-stream.ts scripts/smoke-rag-upstream-error-fallback.ts scripts/smoke-agentic-ipc-local-provider.ts
git commit -m "refactor(provider): serialize upstream completions"
```

---

### Task 4: Enforce the singleton boundary and document the behavior

**Files:**
- Create: `scripts/smoke-upstream-llm-architecture.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Modify: `README.md`
- Modify: `manual.md`

**Interfaces:**
- Consumes: the final production dependency graph from Tasks 1-3.
- Produces: an executable architecture contract that fails when a production module bypasses `UpstreamLlmClient` for chat completions.
- Produces: user-facing documentation of queueing, streaming, and connection lifetime.

- [ ] **Step 1: Write the failing architecture smoke**

Create `scripts/smoke-upstream-llm-architecture.ts` that reads source files with `fs.readFileSync` and asserts:

```ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const upstreamClient = read('src/upstreamLlmClient.ts');
const llmClient = read('src/llmClient.ts');
const providerServer = read('src/providerServer.ts');
const longLivedFetch = read('src/longLivedFetch.ts');

assert(/getUpstreamLlmClient/.test(llmClient));
assert(/getUpstreamLlmClient/.test(providerServer));
assert(!/postJsonFetch|longLivedFetch/.test(llmClient), 'llmClient must not own an upstream transport');
assert(!/postJsonFetch|longLivedFetch/.test(providerServer), 'providerServer must not own an upstream transport');
assert(/new AgentCtor\([\s\S]*pipelining:\s*0/.test(upstreamClient));
assert(/stream:\s*true/.test(upstreamClient));
assert(/dispatcher\.close/.test(upstreamClient) && /dispatcher\.destroy/.test(upstreamClient));
assert(/longLivedDispatcher/.test(longLivedFetch), 'loopback streaming transport should remain separate');
```

Also scan all `src/**/*.ts` files. Allow chat-completion URL construction only in `src/upstreamLlmClient.ts`, `src/llmClient.ts` for local preflight/address resolution if still required, `src/modelCatalog.ts` for pure URL construction, and `src/providerServer.ts` for inbound route matching. Reject outbound `fetch`, `undiciFetch`, `postJsonFetch`, `longLivedFetch`, `http.request`, or `https.request` adjacent to a chat-completion URL in any other production file.

- [ ] **Step 2: Register and run the architecture smoke to verify RED**

Add to `package.json`:

```json
"smoke:upstream-llm-architecture": "npm run build:node && node build/scripts/smoke-upstream-llm-architecture.js"
```

Register `nodeScript('smoke-upstream-llm-architecture')` immediately after the singleton behavior smoke in `scripts/smoke-all.ts`.

Run the smoke before completing any remaining import cleanup. Expected: FAIL if either legacy upstream transport import or direct completion fetch remains.

- [ ] **Step 3: Remove the last bypasses and verify GREEN**

Use:

```powershell
rg -n "postJsonFetch|longLivedFetch|undiciFetch|fetch\(|http\.request|https\.request" src
```

Classify every match. Keep only:

- the centralized upstream completion transport in `src/upstreamLlmClient.ts`;
- the loopback provider stream in `src/ipc.ts`/`src/longLivedFetch.ts`;
- model catalog and embedding transports;
- unrelated internal HTTP APIs.

Run:

```powershell
npm.cmd run smoke:upstream-llm-architecture
npm.cmd run smoke:upstream-llm-singleton
```

Expected: both exit 0.

- [ ] **Step 4: Update README and manual**

Document this exact operational contract in both files:

```text
All upstream chat-completion requests share one process-wide FIFO client. Only one request may be active at a time. Every completion uses streaming internally, creates a fresh connection, consumes the complete response, and closes that connection before the next queued request starts. Model catalog, embedding, and loopback provider traffic are separate and are not serialized by this queue.
```

Explain that a long Chat or Agentic response intentionally delays later LLM operations, while renderer IPC and local tools/RAG continue without blocking the Node.js event loop.

- [ ] **Step 5: Run focused documentation and architecture verification**

Run:

```powershell
npm.cmd run smoke:upstream-llm-architecture
npm.cmd run smoke:agentic-docs
npm.cmd run smoke:prompt-resources
```

Expected: all commands exit 0 and documentation contains no stale claim that upstream completion sockets are pooled or reusable.

- [ ] **Step 6: Commit enforcement and documentation**

```powershell
git add scripts/smoke-upstream-llm-architecture.ts package.json scripts/smoke-all.ts README.md manual.md
git commit -m "test(llm): enforce singleton upstream boundary"
```

---

### Task 5: Perform final regression and requirement verification

**Files:**
- Verify only; modify a prior task's owned files only if a failure identifies a missed requirement.

**Interfaces:**
- Consumes: all completed tasks and the approved design spec.
- Produces: fresh evidence for build, focused transport behavior, full regression, clean tracked worktree state, and commit history.

- [ ] **Step 1: Run the focused transport matrix**

```powershell
npm.cmd run build
npm.cmd run smoke:upstream-llm-singleton
npm.cmd run smoke:upstream-llm-architecture
npm.cmd run smoke:llm-client-delayed-json
npm.cmd run smoke:llm-continuation
npm.cmd run smoke:llm-stream-resilience
npm.cmd run smoke:provider-nonstream-delayed-json
npm.cmd run smoke:provider-stream-resilience
npm.cmd run smoke:rag-long-context-stream
npm.cmd run smoke:rag-upstream-error-fallback
npm.cmd run smoke:agentic-always-streaming
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:agentic-context-compression
```

Expected: every command exits 0.

- [ ] **Step 2: Run the complete repository smoke suite**

```powershell
npm.cmd run smoke:all
```

Expected: exit 0 and the final JSON reports every registered suite as passed. The suite count must increase by two for `smoke-upstream-llm-singleton` and `smoke-upstream-llm-architecture` relative to the pre-change count.

- [ ] **Step 3: Audit the final requirement evidence**

Confirm from fresh smoke output and source inspection:

```powershell
rg -n "getUpstreamLlmClient|stream:\s*true|pipelining:\s*0|dispatcher\.(close|destroy)" src scripts
git diff --check
git status --short --branch
git log --oneline -6
```

Expected:

- server-observed maximum upstream completion concurrency is `1`;
- sequential completions use distinct sockets and each socket closes before the next request starts;
- all upstream completion bodies stream;
- queued cancellation causes no network call;
- errors and active cancellation release the queue;
- only model catalog, embedding, loopback, and unrelated HTTP paths bypass the singleton;
- no unintended tracked changes are present.

- [ ] **Step 4: Commit only if verification required a corrective change**

If a regression required code changes, return to the owning task's focused RED/GREEN test, then commit only those corrective files with a scoped conventional message. If no files changed, do not create an empty commit.
