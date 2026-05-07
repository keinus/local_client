# TODO: LLM Long Output Continuation

## Goal

LLM 조회/생성 기능에서 모델 출력이 길어 잘리는 경우, 자동으로 이어서 요청하고 결과를 모아 하나의 응답 또는 산출물로 조립한다.

## Implementation Status

- [x] Common LLM client: `src/llmClient.ts`
- [x] Agentic JSON calls delegate to `chatJson`: `src/analysisModel.ts`
- [x] KB bulk synthesis uses paged JSON merge: `src/bulkQuerySynthesizer.ts`
- [x] Raw source materialize retries truncated/invalid JSON: `src/wikiStore.ts`
- [x] General chat combines non-stream and stream continuations: `src/providerServer.ts`
- [x] Smoke coverage for JSON repair, paged merge, text continuation, provider stream/non-stream, and cancellation: `scripts/smoke-llm-continuation.ts`

## Current LLM Call Paths

1. General chat
   - UI payload: `renderer/app.ts`
   - IPC bridge: `src/ipc.ts`
   - Upstream forwarding: `src/providerServer.ts`

2. Agentic analysis and KB generation JSON calls
   - Shared JSON caller: `src/analysisModel.ts`
   - Main users:
     - `src/analysisPlanner.ts`
     - `src/analysisReader.ts`
     - `src/analysisMerger.ts`
     - `src/bulkQueryReader.ts`
     - `src/bulkQuerySynthesizer.ts`
     - `src/contextCompactor.ts`

3. Raw source materialize
   - LLM request: `src/wikiStore.ts`
   - Prompt builders:
     - `buildMaterializeMessages`
     - `buildMaterializeChunkMessages`

## Design Direction

Add a common LLM client module, for example `src/llmClient.ts`, and move repeated OpenAI-compatible chat completion behavior into it.

Suggested APIs:

- `chatCompletion(options)`
  - Sends one OpenAI-compatible `/chat/completions` request.
  - Handles URL fallback from `buildChatCompletionUrls`.
  - Handles timeout, token header, request body, and response parsing.

- `chatJson(options)`
  - Replaces or wraps `modelJsonChat`.
  - Uses `response_format: { type: 'json_object' }`.
  - Parses JSON and returns structured output.

- `runPagedText(options)`
  - For long Markdown/plain text generation.
  - Appends continuation parts until complete.

- `runPagedJson(options)`
  - For long structured output.
  - Uses cursor/page based JSON schema instead of raw string concatenation.
  - Merges pages, validates schema, and returns a single structured result.

## Truncation Detection

Detect incomplete output using multiple signals:

- `finish_reason === 'length'`
- provider-specific equivalent finish reason
- invalid or partial JSON when JSON output is expected
- unfinished Markdown/code block when text output is expected
- configured maximum continuation round count reached

## Continuation Protocol

For text/Markdown:

1. First request asks for the full answer.
2. If truncated, send a continuation request with:
   - previous output tail
   - instruction to continue exactly from the previous output
   - instruction not to repeat prior content
3. Append returned text to the accumulated output.
4. Stop when finish reason is complete or max continuation count is reached.

For JSON:

Use page/cursor schema instead of appending partial JSON.

Example response shape:

```json
{
  "items": [],
  "nextCursor": "",
  "done": true,
  "summary": ""
}
```

Continuation request includes the previous `nextCursor` and asks only for the next page. The caller merges `items` and keeps final metadata.

## Path-Specific Plan

### 1. General Chat

Files:

- `renderer/app.ts`
- `src/ipc.ts`
- `src/providerServer.ts`

Plan:

- Keep the UI seeing one assistant response.
- In non-stream mode, detect length truncation and request continuation before returning final response.
- In stream mode, relay each continuation into the same SSE response so the renderer appends to the same pending assistant message.
- Preserve cancellation behavior across continuation requests.
- Add trace metadata showing continuation count and truncation reason.

### 2. Agentic Analysis / KB Generation

Files:

- `src/analysisModel.ts`
- `src/analysisPlanner.ts`
- `src/analysisReader.ts`
- `src/analysisMerger.ts`
- `src/bulkQueryReader.ts`
- `src/bulkQuerySynthesizer.ts`
- `src/contextCompactor.ts`

Plan:

- Replace direct `modelJsonChat` internals with `llmClient.chatJson`.
- Add `runPagedJson` for outputs that can grow large.
- Start with `src/bulkQuerySynthesizer.ts`, because KB answer Markdown can become long.
- Keep smaller extraction calls single-shot unless they hit truncation.
- Store continuation stats in job trace when called from a managed job.

### 3. Raw Source Materialize

Files:

- `src/wikiStore.ts`

Plan:

- Keep existing input chunking.
- Convert output handling to fragment collection:
  - each chunk returns a bounded fragment
  - final assembler creates one Wiki document
- If a chunk fragment is truncated, continue only that fragment.
- Validate final document before exposing it to the renderer.

## Implementation Order

1. Add `src/llmClient.ts` with single-request `chatCompletion` and `chatJson`.
2. Refactor `src/analysisModel.ts` to call `chatJson`.
3. Add `runPagedJson` and apply it to `src/bulkQuerySynthesizer.ts`.
4. Add tests for truncated JSON/page merging.
5. Add materialize fragment continuation in `src/wikiStore.ts`.
6. Add general chat text continuation in `src/providerServer.ts`.
7. Add smoke tests for:
   - chat continuation
   - KB generation continuation
   - materialize continuation
   - cancellation during continuation

## Test Notes

Use a fake upstream server in smoke tests that returns:

- first response with `finish_reason: "length"`
- second response with remaining content and `finish_reason: "stop"`
- JSON page responses with `done: false` then `done: true`
- malformed partial JSON to verify fallback or continuation behavior

Expected assertions:

- final user-facing output is one combined response
- duplicated continuation text is removed or avoided
- job trace records continuation count
- cancellation stops the active continuation request
- JSON output validates after page merge
