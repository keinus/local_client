# Agentic Always-Streaming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Force every Agentic model request and every accepted Agentic completion response to use streaming, with downstream SSE heartbeats for proxy-safe quiet periods.

**Architecture:** Enforce the upstream invariant once in `openAiToolClient`, after every caller-controlled request field is merged. Enforce the downstream invariant in `providerServer` after Agentic validation, add a reusable SSE heartbeat lifecycle, and migrate smoke clients from JSON-only parsing to a shared Agentic SSE parser.

**Tech Stack:** Electron, TypeScript/CommonJS, Node HTTP, Undici `Response`, OpenAI-compatible SSE, executable smoke scripts.

## Global Constraints

- Ordinary non-Agentic Chat must continue to honor caller-selected `stream: false` JSON responses.
- Agentic requests with `metadata.agentic.enabled: true` must return SSE even when `stream` is absent or false.
- Every Agentic upstream model request must contain `stream: true`, including tool calls, fallbacks, retries, long-form work, and LLM context compaction.
- SSE heartbeat frames must be comments, must not alter assistant text or Agentic events, and must stop on completion or disconnect.
- Preserve Electron security defaults and the repository's CommonJS, two-space indentation, semicolon, and single-quote style.

---

### Task 1: Enforce Agentic upstream streaming

**Files:**
- Create: `scripts/smoke-agentic-always-streaming.ts`
- Modify: `src/agentic/openAiToolClient.ts:454-511`
- Modify: `src/agentic/runtime/llmContextCompactor.ts:52-80`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `buildToolRequest(options)` and `summarizeChunk(chunk, options)`.
- Produces: the invariant that `buildToolRequest(...).body.stream === true` for every Agentic request.

- [ ] **Step 1: Write the failing upstream invariant smoke assertions**

Add assertions that exercise real request construction:

```ts
const omitted = buildToolRequest({ ...toolRequest, stream: undefined });
assert(omitted.body.stream === true, 'Agentic tool request must stream when stream is omitted');

const overridden = buildToolRequest({
  ...toolRequest,
  stream: true,
  extraBody: { stream: false }
});
assert(overridden.body.stream === true, 'extraBody must not disable Agentic streaming');
```

Use a real `summarizeChunk` call with a capturing `fetchImpl`; assert the captured JSON body has `stream === true` and return an SSE completion containing the summary.

- [ ] **Step 2: Run the new smoke and verify RED**

Run: `npm.cmd run build:node; node build/scripts/run-electron-node.js build/scripts/smoke-agentic-always-streaming.js`

Expected: FAIL because omitted `stream` and `extraBody.stream: false` currently produce false, and context compaction explicitly requests false.

- [ ] **Step 3: Force the final Agentic request body to stream**

After model transformation in `buildToolRequest`, enforce the invariant at the last mutation point:

```ts
const transformed = transformChatBodyForModel(body, { ... });
transformed.body.stream = true;
```

Change the compactor call site to document its contract:

```ts
stream: true,
```

- [ ] **Step 4: Run the upstream smoke and verify GREEN**

Run: `npm.cmd run build:node; node build/scripts/run-electron-node.js build/scripts/smoke-agentic-always-streaming.js`

Expected: upstream invariant and compactor assertions pass.

---

### Task 2: Force Agentic downstream SSE and add heartbeats

**Files:**
- Modify: `src/providerServer.ts:762-768`
- Modify: `src/providerServer.ts:975-984`
- Modify: `src/providerServer.ts:2889-2913`
- Modify: `src/providerServer.ts:3136-3367`
- Test: `scripts/smoke-agentic-always-streaming.ts`

**Interfaces:**
- Produces: `startSseHeartbeat(res, options?) => () => void` for scoped heartbeat cleanup.
- Produces: `X-Accel-Buffering: no` on SSE responses.
- Consumes: validated `agenticEnabled`, HTTP response lifecycle, and existing SSE framing.

- [ ] **Step 1: Add failing provider and heartbeat assertions**

Start the real provider with a fake upstream. Submit an Agentic body containing `stream: false`, then assert:

```ts
assert(resp.headers.get('content-type')?.includes('text/event-stream'), 'Agentic response must be SSE');
assert(resp.headers.get('x-accel-buffering') === 'no', 'SSE buffering must be disabled');
assert(raw.includes('data: [DONE]'), 'Agentic SSE must terminate with DONE');
assert(upstream.calls.every((body) => body.stream === true), 'all Agentic upstream calls must stream');
```

Exercise the heartbeat helper with a 10ms test interval. Assert at least two `: agentic-heartbeat` comments arrive, call the returned stop function, then assert the count no longer changes.

- [ ] **Step 2: Run the provider smoke and verify RED**

Run: `npm.cmd run build:node; node build/scripts/run-electron-node.js build/scripts/smoke-agentic-always-streaming.js`

Expected: FAIL because `stream: false` currently produces JSON and no heartbeat helper or anti-buffering header exists.

- [ ] **Step 3: Implement SSE headers and heartbeat lifecycle**

Extend `writeSseHeaders`:

```ts
'X-Accel-Buffering': 'no'
```

Implement a scoped helper with a 15-second production default:

```ts
function startSseHeartbeat(res, options: any = {}) {
  const intervalMs = Math.max(10, Number(options.intervalMs || 15000));
  let stopped = false;
  const write = () => {
    if (stopped || res.destroyed || res.writableEnded) return;
    if (!res.headersSent) writeSseHeaders(res);
    res.write(': agentic-heartbeat\n\n');
  };
  write();
  const timer = setInterval(write, intervalMs);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
```

After Agentic workspace validation, normalize `body.stream = true`. Start the heartbeat immediately before `runAgenticLoop`, and stop it in the Agentic branch's `finally` path so success, failure, cancellation, and disconnect all clean up.

- [ ] **Step 4: Export the heartbeat helper under `__test` and verify GREEN**

Run: `npm.cmd run build:node; node build/scripts/run-electron-node.js build/scripts/smoke-agentic-always-streaming.js`

Expected: forced SSE, anti-buffering header, heartbeat cleanup, and non-Agentic JSON compatibility assertions pass.

---

### Task 3: Migrate Agentic provider smokes to the SSE-only contract

**Files:**
- Create: `scripts/agentic-smoke-http.ts`
- Modify: `scripts/smoke-agentic-artifact-completion.ts`
- Modify: `scripts/smoke-agentic-real-llm.ts`
- Modify: `scripts/smoke-agentic-recovery-repeat.ts`
- Modify: `scripts/smoke-agentic-runtime-loop.ts`
- Modify: `scripts/smoke-agentic-cancel.ts`
- Modify: `scripts/smoke-agentic-openai-json-fallback.ts`
- Modify: `scripts/smoke-agentic-openai-native-then-fallback.ts`
- Modify: `scripts/smoke-agentic-rag.ts`
- Modify: `scripts/smoke-agentic-loop.ts`
- Modify: `scripts/smoke-agentic-long-form.ts`
- Modify: `scripts/smoke-agentic-long-form-stream-idle.ts`

**Interfaces:**
- Produces: `postAgenticSse(url, options)` returning `{ status, headers, raw, finalText, reasoningText, events, doneSeen }`.
- Consumes: `longLivedFetch`, `shiftSseFrames`, and `extractSseDataLines`.

- [ ] **Step 1: Write the shared Agentic SSE smoke client**

Implement a client that posts JSON with `longLivedFetch`, consumes SSE frames, ignores comment-only frames, accumulates `choices[0].delta.content`, captures `agentic_event`, and records `[DONE]`.

```ts
async function postAgenticSse(url, options: any = {}) {
  const resp = await longLivedFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: JSON.stringify(options.body || {}),
    signal: options.signal
  });
  const raw = await resp.text();
  const shifted = shiftSseFrames(raw);
  const frames = [...shifted.frames, shifted.remaining].filter((frame) => frame.trim());
  let finalText = '';
  let reasoningText = '';
  let doneSeen = false;
  const events = [];
  for (const frame of frames) {
    for (const data of extractSseDataLines(frame)) {
      if (data === '[DONE]') {
        doneSeen = true;
        continue;
      }
      const parsed = JSON.parse(data);
      const delta = parsed?.choices?.[0]?.delta || {};
      finalText += String(delta.content || '');
      reasoningText += String(delta.reasoning_content || delta.reasoning || '');
      const event = parsed?.agentic_event || delta.agentic_event;
      if (event) events.push(event);
    }
  }
  return { status: resp.status, headers: resp.headers, raw, finalText, reasoningText, events, doneSeen };
}
```

- [ ] **Step 2: Replace JSON-only Agentic provider calls**

For each listed smoke, replace `postJson(...); await resp.json()` only where `metadata.agentic.enabled === true`. Preserve non-Agentic JSON probes unchanged. Assert `doneSeen` and use `finalText` instead of `payload.choices[0].message.content`.

- [ ] **Step 3: Run the migrated Agentic smoke set**

Run the following after one `npm.cmd run build`:

```powershell
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-runtime-loop.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-artifact-completion.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-recovery-repeat.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-openai-json-fallback.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-openai-native-then-fallback.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-rag.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-loop.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-long-form.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-long-form-stream-idle.js
```

Expected: every command exits 0 and every migrated Agentic provider response observes `[DONE]`.

---

### Task 4: Document and verify the completed contract

**Files:**
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Test: `scripts/smoke-agentic-always-streaming.ts`

**Interfaces:**
- Documents: Agentic is SSE-only, heartbeat interval is 15 seconds, and upstream first-byte proxy timeout remains an infrastructure constraint.

- [ ] **Step 1: Add the new smoke command and full-suite registration**

Add:

```json
"smoke:agentic-always-streaming": "npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-agentic-always-streaming.js"
```

Register `smoke-agentic-always-streaming` in `scripts/smoke-all.ts` next to the other Agentic transport tests.

- [ ] **Step 2: Update product documentation**

Document that all Agentic model calls force `stream: true`, Agentic REST responses are always SSE regardless of the input flag, SSE heartbeats are comments emitted every 15 seconds, and reverse proxies must not buffer SSE or impose a first-byte timeout shorter than model startup latency.

- [ ] **Step 3: Run focused verification**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-always-streaming
npm.cmd run smoke:agentic-transport-recovery
npm.cmd run smoke:agentic-long-form-stream-idle
npm.cmd run smoke:agentic-ipc-local-provider
npm.cmd run smoke:provider-nonstream-delayed-json
npm.cmd run smoke:provider-stream-resilience
```

Expected: all commands exit 0.

- [ ] **Step 4: Inspect the final diff and repository state**

Run: `git diff --check; git status --short --branch; git diff --stat`

Expected: no whitespace errors; only the planned source, smoke, documentation, and generated build artifacts allowed by repository conventions are changed.
