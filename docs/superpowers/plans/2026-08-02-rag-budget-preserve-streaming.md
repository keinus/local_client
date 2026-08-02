# RAG Budget Streaming Preservation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wiki RAG prompt budget fitting이 적용된 일반 Chat 요청에서도 `stream: true`를 upstream까지 보존하고, 첫 delta를 전체 completion 전에 renderer 경로로 전달한다.

**Architecture:** 요청 본문 축소는 기존 `fitChatBodyToByteBudget()`와 각 시도 직전의 `prepareBudgetedAttemptBody()`가 계속 담당한다. 예산 적용 streaming 요청은 별도 non-stream replay 분기 대신 기존 `relayStreamWithContinuation()`을 사용하며, upstream이 JSON completion을 반환한 경우에만 기존 JSON-to-SSE 호환 변환을 유지하고 그 transport mode를 로그와 history의 RAG trace에 남긴다.

**Tech Stack:** TypeScript, Node.js HTTP/fetch streams, OpenAI-compatible SSE, Electron provider server, executable smoke scripts

## Global Constraints

- 입력이 `stream: true`이면 budget fitting 이후에도 `upstreamBody.stream === true`여야 한다.
- 최초 요청과 continuation 요청의 직렬화 크기는 설정된 upstream byte hard cap 이하여야 한다.
- provider는 첫 assistant/reasoning delta를 전체 completion보다 먼저 client에 기록해야 한다.
- 한 개 이상의 delta가 client에 전달된 후에는 동일 generation을 nonstream으로 재시도하지 않는다.
- continuation 경계에서 이미 전달한 assistant text를 다시 전송하지 않는다.
- upstream이 JSON completion을 반환한 경우에만 완료 후 로컬 SSE 변환이 허용된다.
- 기존 AbortSignal 기반 client disconnect 취소와 upstream activity 기반 idle timeout 재설정 동작을 유지한다.
- 설정 스위치나 이중 실행 fallback을 추가하지 않는다.
- 다단계 long-context synthesis, Agentic Qwen fallback, renderer Markdown DOM, RAG 검색·압축 알고리즘은 변경하지 않는다.
- 기존 CommonJS 모듈 형식, 2칸 들여쓰기, 세미콜론, 작은따옴표 스타일을 유지한다.

---

## File Structure

- Modify: `scripts/smoke-rag-large-stream-budget.ts`
  - budget 적용 요청의 upstream body, 첫 delta 도착 시점, continuation, JSON-to-SSE 호환 계약을 검증한다.
- Modify: `src/providerServer.ts`
  - budget 적용 streaming 요청을 실제 streaming relay로 라우팅하고 transport mode를 RAG trace에 반영한다.
- Reference only: `docs/superpowers/specs/2026-08-02-rag-budget-preserve-streaming-design.md`
  - 승인된 범위, 불변 조건, 완료 기준의 기준 문서다.

### Task 1: Preserve real upstream streaming through RAG budget fitting

**Files:**
- Modify: `scripts/smoke-rag-large-stream-budget.ts:32-322`
- Modify: `src/providerServer.ts:3373-3499`
- Test: `scripts/smoke-rag-large-stream-budget.ts`

**Interfaces:**
- Consumes: `fitChatBodyToByteBudget({ body, ragConfig, trace })`, `prepareBudgetedAttemptBody(requestBody, { modelProfile, ragConfig })`, `relayStreamWithContinuation({ upstreamBody, res, ... })`.
- Produces: budget 적용 RAG 요청의 `large_rag_stream_mode: 'upstream_stream'` trace와, 최초·continuation upstream 호출 모두에서 `stream: true`인 실행 경로.

- [ ] **Step 1: Rewrite the smoke upstream as a gated SSE server and add early-read assertions**

`scripts/smoke-rag-large-stream-budget.ts`의 `completion()` 뒤에 실제 OpenAI-compatible stream frame과 reader 제어 helper를 추가한다.

```ts
function streamChunk(model, delta, finishReason = null) {
  return {
    id: `chatcmpl-rag-large-stream-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  };
}

function writeStreamChunk(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function createDeferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function extractFinishReasons(sseText) {
  const reasons = [];
  for (const line of String(sseText || '').split(/\r?\n/)) {
    if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
    const payload = JSON.parse(line.slice(6));
    const reason = String(payload?.choices?.[0]?.finish_reason || '').trim();
    if (reason) reasons.push(reason);
  }
  return reasons;
}

async function readUntilStreamText(resp, expectedText) {
  assert(resp.body, 'provider streaming response body should be present');
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`provider stream ended before early text: ${expectedText}`);
    text += decoder.decode(value, { stream: true });
    if (extractStreamText(text).includes(expectedText)) return { reader, decoder, text };
  }
}

async function readRemainingStream({ reader, decoder, text }) {
  let output = text;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  output += decoder.decode();
  return output;
}
```

`startBudgetCheckingUpstream()`의 state와 응답 분기를 다음 계약으로 바꾼다. byte cap을 먼저 검사하고, 모든 RAG 호출이 `stream: true`인지 검사한다. LS-01은 첫 content delta 뒤 gate에서 멈추고, LS-02는 두 SSE 응답으로 continuation을 유도한다.

```ts
const primaryRelease = createDeferred();
const state = {
  calls: [],
  failures: [],
  continuationCalls: [],
  primaryFirstDeltaSent: false,
  primaryStreamEnded: false,
  primaryRelease
};
```

```ts
if (bytes > HARD_BUDGET_BYTES) {
  state.failures.push(`upstream body over budget: ${bytes}`);
  res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
  return;
}
if (body.stream !== true) {
  state.failures.push('budgeted RAG request should preserve stream true upstream');
  res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
  return;
}
const messageText = Array.isArray(body.messages)
  ? body.messages.map((message) => String(message?.content || '')).join('\n')
  : '';
if (messageText.includes('Large Stream Continuation Budget LS-02')) {
  state.continuationCalls.push({ body, bytes });
  const callIndex = state.continuationCalls.length;
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, streamChunk(model, { role: 'assistant' }));
  if (callIndex === 1) {
    writeStreamChunk(res, streamChunk(model, { content: `continuation budget part 1 ${'a'.repeat(20000)}` }));
    writeStreamChunk(res, streamChunk(model, {}, 'length'));
  } else {
    writeStreamChunk(res, streamChunk(model, { content: 'continuation budget part 2' }));
    writeStreamChunk(res, streamChunk(model, {}, 'stop'));
  }
  res.end('data: [DONE]\n\n');
  return;
}
const contextMessage = Array.isArray(body.messages)
  ? body.messages.find((message) => String(message?.content || '').includes('[REFERENCE NOTES]'))
  : null;
if (!contextMessage) {
  state.failures.push('missing RAG context message');
  res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
  return;
}
res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
writeStreamChunk(res, streamChunk(model, { role: 'assistant' }));
writeStreamChunk(res, streamChunk(model, { content: 'large RAG stream answer ' }));
state.primaryFirstDeltaSent = true;
await primaryRelease.promise;
writeStreamChunk(res, streamChunk(model, { content: 'from budgeted context' }));
writeStreamChunk(res, streamChunk(model, {}, 'stop'));
res.end('data: [DONE]\n\n');
state.primaryStreamEnded = true;
```

첫 요청의 `await resp.text()`를 조기 reader 검사로 바꾸고, outer `finally`에서 gate를 항상 해제한다. 기존 trace·byte 검사는 유지하되 stream mode와 continuation 검사를 아래처럼 강화한다.

```ts
const earlyStream = await readUntilStreamText(resp, 'large RAG stream answer ');
assert(upstream.state.primaryFirstDeltaSent, 'mock upstream should have sent its first content delta');
assert(!upstream.state.primaryStreamEnded, 'client should receive the first delta before upstream completion');
upstream.state.primaryRelease.resolve();
const text = await readRemainingStream(earlyStream);
```

```ts
assert(upstream.state.calls[0].body.stream === true, 'upstream call should preserve stream true after RAG budgeting');
assert(text.includes('data: [DONE]'), 'provider should return SSE DONE marker');
assert(extractStreamText(text) === 'large RAG stream answer from budgeted context', 'provider should preserve ordered upstream deltas');
assert(extractFinishReasons(text).includes('stop'), 'provider should preserve the terminal finish reason');
assert(ragTrace.large_rag_stream_mode === 'upstream_stream', `large stream mode mismatch: ${ragTrace.large_rag_stream_mode}`);
assert(!logs.some((line) => line.includes('nonstream_sse_replay')), 'budgeted stream should not use nonstream SSE replay');
```

```ts
const continuationAnswer = extractStreamText(continuationText);
assert(upstream.state.continuationCalls.every((call) => call.body.stream === true), 'all continuation calls should preserve stream true');
assert(continuationAnswer.indexOf('continuation budget part 1') < continuationAnswer.indexOf('continuation budget part 2'), 'continuation text order should be preserved');
assert((continuationAnswer.match(/continuation budget part 1/g) || []).length === 1, 'first continuation text should not be duplicated');
assert((continuationAnswer.match(/continuation budget part 2/g) || []).length === 1, 'second continuation text should not be duplicated');
assert(continuationText.includes('data: [DONE]'), 'continuation stream should end with DONE');
```

```ts
} finally {
  upstream.state.primaryRelease.resolve();
  provider.close();
  upstream.server.close();
  await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
}
```

- [ ] **Step 2: Run the focused smoke and verify the new contract fails**

Run:

```powershell
npm.cmd run smoke:rag-large-stream-budget
```

Expected: FAIL with `provider stream ended before early text: large RAG stream answer` or the mock failure `budgeted RAG request should preserve stream true upstream`, because the current provider overwrites the upstream request with `stream: false`.

- [ ] **Step 3: Remove the non-stream replay branch and route budgeted requests through the normal stream relay**

In `src/providerServer.ts`, delete `const replayLargeRagStream = ...` and delete the complete `if (replayLargeRagStream) { ... }` block that calls `completeNonStreamWithContinuation()` and `writeCompletionTextStream()`.

At the beginning of the existing `if (isStream)` branch, add the budgeted stream trace update before calling `relayStreamWithContinuation()`:

```ts
if (isStream) {
  const budgetedRagStream = ragEnabled && ragTrace?.upstream_prompt_budget_applied === true;
  if (budgetedRagStream) {
    ragTrace = {
      ...ragTrace,
      large_rag_stream_mode: 'upstream_stream'
    };
    const updatedTraceHeader = ragTraceHeaderValue(ragTrace);
    if (updatedTraceHeader) res.setHeader('X-Rag-Trace', updatedTraceHeader);
    onLog(
      `req_id=${reqId} large_rag_stream_mode=upstream_stream upstream_prompt_estimated_bytes=${Number(ragTrace.upstream_prompt_estimated_bytes || 0)}`
    );
  }
  const streamed = await relayStreamWithContinuation({
    baseUrl: live.upstreamBaseUrl,
    token: live.upstreamToken,
    upstreamBody,
    modelProfile,
    signal: controller.signal,
    res,
    onAttempt,
    onStreamEvent: (line) => {
      rememberStreamHistoryPartial(line);
      logStreamEvent(line);
    },
    onContinue,
    onStreamActivity: armUpstreamTimeout,
    continuationSpec,
    deferEnd: true,
    ragConfig: live.ragConfig,
    apiPaths: live.apiPaths
  });
  appendCompletedHistoryTurn(streamed.assistantText, {
    streamed: true,
    source: 'upstream',
    done_seen: streamed.doneSeen,
    continuation_count: streamed.continuationCount,
    ...reasoningMetadata((streamed as any).reasoningText),
    rag_trace: ragTrace
  });
  if (!res.writableEnded) res.end();
  return;
}
```

`relayStreamWithContinuation()` 내부의 기존 `requestBody = { ...upstreamBody, stream: true }`와 매 시도 `prepareBudgetedAttemptBody()` 호출은 수정하지 않는다. 이 둘이 stream 보존과 hard cap을 각각 보장한다.

- [ ] **Step 4: Run the focused smoke and verify real streaming, continuation, and hard caps pass**

Run:

```powershell
npm.cmd run smoke:rag-large-stream-budget
```

Expected: PASS with JSON output containing `"ok":true`, `"mode":"upstream_stream"`, one primary upstream byte count, and two continuation byte counts at or below `100000`.

- [ ] **Step 5: Commit the real-streaming contract and routing change**

```powershell
git add -- scripts/smoke-rag-large-stream-budget.ts src/providerServer.ts
git diff --cached --check
git commit -m "fix: preserve streaming through RAG prompt budgeting"
```

### Task 2: Preserve JSON-completion compatibility and expose its transport mode

**Files:**
- Modify: `scripts/smoke-rag-large-stream-budget.ts:53-360`
- Modify: `src/providerServer.ts:1110-1406`
- Modify: `src/providerServer.ts:1677-1775`
- Modify: `src/providerServer.ts:3471-3497`
- Test: `scripts/smoke-rag-large-stream-budget.ts`

**Interfaces:**
- Consumes: Task 1의 `budgetedRagStream` local, `relayJsonCompletionTextAsSse()`, `relayUpstreamStream()`, `relayStreamWithContinuation()`.
- Produces: successful stream relay result의 `transportMode: 'upstream_stream' | 'json_sse_compat'`와, JSON fallback 때 history의 `rag_trace.large_rag_stream_mode === 'json_sse_compat'` 및 대응 서버 로그.

- [ ] **Step 1: Add a JSON-completion compatibility scenario that requires observable mode reporting**

Mock upstream의 LS-02 분기 뒤에 LS-03 분기를 추가한다. 요청은 `stream: true`지만 응답은 의도적으로 `application/json` completion이다.

```ts
if (messageText.includes('Large Stream JSON Compatibility LS-03')) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(completion(model, 'large RAG JSON compatibility answer')));
  return;
}
```

Continuation 검증 뒤에 다음 요청과 검사를 추가한다.

```ts
const jsonCompatResp = await fetch(`${baseUrl}/v1/chat/completions`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${providerKey}`
  },
  body: JSON.stringify({
    model,
    messages: [
      {
        role: 'system',
        content: [
          '[REFERENCE NOTES]',
          '[D1] source=wiki:large-stream title=Large Stream JSON Compatibility LS-03 pack=full',
          'Large Stream JSON Compatibility LS-03'
        ].join('\n')
      },
      { role: 'user', content: 'Answer using Large Stream JSON Compatibility LS-03.' }
    ],
    stream: true,
    metadata: {
      rag: { enabled: true, applied: true },
      rag_trace: {
        requested_top_k: 1,
        retrieved_count: 1,
        selected_before_budget_count: 1,
        included_count: 1,
        context_chars: 120,
        upstream_prompt_budget_bytes: HARD_BUDGET_BYTES,
        upstream_prompt_budget_target_bytes: 85000,
        upstream_prompt_original_estimated_bytes: 1200,
        upstream_prompt_estimated_bytes: 1200,
        upstream_prompt_budget_applied: true
      },
      thread_id: 'rag-large-stream-json-compatibility'
    }
  })
});
const jsonCompatText = await jsonCompatResp.text();
assert(jsonCompatResp.status === 200, `JSON compatibility status ${jsonCompatResp.status}: ${jsonCompatText.slice(0, 300)}`);
assert(extractStreamText(jsonCompatText) === 'large RAG JSON compatibility answer', 'JSON completion should remain compatible with SSE clients');
assert(jsonCompatText.includes('data: [DONE]'), 'JSON compatibility response should end with DONE');
assert(upstream.state.calls.at(-1).body.stream === true, 'JSON compatibility upstream request should still preserve stream true');
assert(logs.some((line) => line.includes('large_rag_stream_mode=json_sse_compat')), 'JSON compatibility mode should be logged');
```

- [ ] **Step 2: Run the focused smoke and verify compatibility observability fails**

Run:

```powershell
npm.cmd run smoke:rag-large-stream-budget
```

Expected: FAIL with `JSON compatibility mode should be logged`. Existing JSON-to-SSE conversion still supplies the answer, but no returned transport discriminator updates the trace or logs.

- [ ] **Step 3: Return and aggregate the stream transport mode**

In `relayJsonCompletionTextAsSse()`, add the compatibility discriminator to its return object:

```ts
return {
  doneSeen: true,
  assistantText: stripped.text,
  reasoningText: parts.reasoning,
  finishReason,
  sentinelFound: stripped.found,
  transportMode: 'json_sse_compat'
};
```

In the successful SSE return of `relayUpstreamStream()`, add the real-stream discriminator:

```ts
return {
  doneSeen,
  assistantText,
  reasoningText,
  finishReason,
  sentinelFound,
  transportMode: 'upstream_stream'
};
```

In `relayStreamWithContinuation()`, initialize and aggregate the mode across continuation attempts:

```ts
let continuationCount = 0;
let transportMode = 'upstream_stream';
```

Immediately after a successful `relayUpstreamStream()` call, before appending text, add:

```ts
if (streamed.transportMode === 'json_sse_compat') transportMode = 'json_sse_compat';
```

Include `transportMode` in both successful return sites:

```ts
return {
  ...streamed,
  assistantText: accumulated,
  reasoningText: accumulatedReasoning,
  doneSeen: true,
  continuationCount,
  transportMode
};
```

```ts
return {
  assistantText: accumulated,
  reasoningText: accumulatedReasoning,
  doneSeen: true,
  continuationCount,
  transportMode
};
```

- [ ] **Step 4: Update the completed RAG trace before history persistence**

In Task 1의 `if (isStream)` branch, immediately after `relayStreamWithContinuation()` returns and before `appendCompletedHistoryTurn()`, add:

```ts
const completedStreamMode = streamed.transportMode === 'json_sse_compat'
  ? 'json_sse_compat'
  : 'upstream_stream';
if (budgetedRagStream && ragTrace.large_rag_stream_mode !== completedStreamMode) {
  ragTrace = {
    ...ragTrace,
    large_rag_stream_mode: completedStreamMode
  };
  onLog(
    `req_id=${reqId} large_rag_stream_mode=${completedStreamMode} upstream_prompt_estimated_bytes=${Number(ragTrace.upstream_prompt_estimated_bytes || 0)}`
  );
}
```

Response header는 첫 SSE frame 전에 이미 `upstream_stream`으로 설정될 수 있으므로 완료 후 수정하지 않는다. 갱신된 `ragTrace`는 바로 이어지는 `appendCompletedHistoryTurn()`에 전달되어 history metadata와 서버 로그에 정확한 compatibility mode를 남긴다.

- [ ] **Step 5: Run the focused smoke and all scoped regressions**

Run each command and require exit code `0` with no `SMOKE FAIL:` output:

```powershell
npm.cmd run smoke:rag-large-stream-budget
npm.cmd run smoke:rag-long-context-stream
npm.cmd run smoke:llm-continuation
npm.cmd run smoke:provider-stream-resilience
npm.cmd run smoke:openwebui:e2e
```

Expected: all five commands PASS. The large-stream smoke reports `upstream_stream` for the gated SSE case and observes `json_sse_compat` in logs for the JSON completion case; long-context synthesis remains on its existing completed-response replay behavior; provider resilience keeps client disconnect, partial termination, and idle timeout behavior unchanged.

Execution note (2026-08-02): `smoke:rag-large-stream-budget`, `smoke:rag-long-context-stream`, `smoke:llm-continuation`, and `smoke:provider-stream-resilience` passed. `smoke:openwebui:e2e` could not start because `OPENWEBUI_TOKEN` was unavailable; the user approved proceeding with this external E2E recorded as pending.

- [ ] **Step 6: Review the final diff for scope and commit compatibility observability**

```powershell
git diff --check
git diff -- scripts/smoke-rag-large-stream-budget.ts src/providerServer.ts
git status --short
git add -- scripts/smoke-rag-large-stream-budget.ts src/providerServer.ts
git diff --cached --check
git commit -m "test: cover RAG stream transport compatibility"
```

### Task 3: Repair the stale long-context streaming fixture

**Files:**
- Modify: `scripts/smoke-rag-long-context-stream.ts:237`
- Modify: `docs/superpowers/plans/2026-08-02-rag-budget-preserve-streaming.md`
- Test: `scripts/smoke-rag-long-context-stream.ts`

**Interfaces:**
- Consumes: RAG worker의 adaptive input budget와 provider `prepareBudgetedAttemptBody()`의 context preflight.
- Produces: direct RAG 입력은 overflow하지만 group/final synthesis 입력은 model context에 들어가는 일관된 smoke model fixture.

- [ ] **Step 1: Preserve the observed failing baseline**

The unchanged smoke has already failed on both `main` and `codex/rag-budget-streaming` with:

```text
context_window_input_too_large: estimated input 781 tokens exceeds hard threshold 512 tokens
```

Diagnostic RAG trace values are `estimated_total_input_tokens: 480`, `input_budget_tokens: 0`, and `model_context_tokens: 1024`. This proves the fixture triggers long-context synthesis but gives the internal group prompt insufficient room.

- [ ] **Step 2: Change only the fixture context window**

In `scripts/smoke-rag-long-context-stream.ts`, change the model fixture from:

```ts
contextWindow: 1024,
maxOutputTokens: 512
```

to:

```ts
contextWindow: 1900,
maxOutputTokens: 512
```

At `1900`, the worker's direct input budget is `364`, so the estimated `480`-token direct RAG input still activates synthesis. The provider hard threshold for internal attempts becomes `1388`, so the observed `781`-token group prompt fits without weakening production context validation.

- [ ] **Step 3: Run the repaired long-context smoke**

```powershell
npm.cmd run smoke:rag-long-context-stream
```

Expected: PASS with `groupCalls:2` for four documents grouped by two, `finalCalls:1`, SSE content and reasoning replay, and `ragTrace.context_window_fit === false` for the original direct prompt.

- [ ] **Step 4: Commit the fixture repair and plan update**

```powershell
git add -- scripts/smoke-rag-long-context-stream.ts docs/superpowers/plans/2026-08-02-rag-budget-preserve-streaming.md
git diff --cached --check
git commit -m "test: repair long-context streaming fixture"
```

Final expected repository state: the approved design/plan documentation, the two streaming implementation commits, and one long-context fixture repair commit are ahead of `origin/main`; no renderer, Agentic, long-context synthesis production logic, configuration, or generated build artifact is modified.
