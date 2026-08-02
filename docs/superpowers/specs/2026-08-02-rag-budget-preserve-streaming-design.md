# RAG Budget 처리 중 실제 스트리밍 보존 설계

## 배경

현재 일반 Chat 요청이 `stream: true`이고 Wiki RAG 프롬프트 예산 처리가 적용되면 provider는 `large_rag_stream_mode=nonstream_sse_replay` 분기로 진입한다. 이 분기는 예산에 맞춘 요청 본문의 `stream` 값을 `false`로 덮어쓰고 upstream 전체 응답을 기다린 다음, 완성된 텍스트를 로컬 SSE 청크로 재생한다.

프롬프트 예산 처리는 upstream 호출 전에 요청 본문의 크기를 줄이는 작업이므로 응답 전송 방식과 독립적이다. 예산 적용 여부가 실제 upstream 스트리밍을 비활성화할 이유는 없다.

## 목표

- Wiki RAG 프롬프트 예산 처리가 적용돼도 원래 요청의 `stream: true`를 보존한다.
- 예산에 맞춘 요청 본문을 upstream streaming 경로로 전송한다.
- 전체 upstream completion을 기다리지 않고, 첫 upstream delta를 수신하는 즉시 IPC와 renderer까지 전달한다.
- continuation, reasoning delta, 취소, idle timeout, 최종 history 저장 동작을 유지한다.
- upstream 요청 본문 byte hard cap을 모든 최초 요청과 continuation 요청에서 유지한다.

## 비목표

- 다단계 long-context synthesis를 실시간 생성 방식으로 재설계하지 않는다.
- Agentic의 Qwen XML/JSON fallback 출력 스트리밍 정책을 변경하지 않는다.
- renderer의 Markdown DOM 예외를 함께 수정하지 않는다.
- RAG 검색, 문서 선택, 인용 생성 또는 프롬프트 압축 알고리즘을 변경하지 않는다.

## 선택한 접근

예산 처리 결과에서 `stream: true`를 그대로 유지하고 기존 `relayStreamWithContinuation()` 경로를 사용한다.

현재의 `replayLargeRagStream` 조건과 `completeNonStreamWithContinuation({ upstreamBody: { ...upstreamBody, stream: false } })` 분기를 제거한다. 예산이 적용된 streaming 요청도 일반 streaming 요청과 동일한 relay 분기로 흘려보낸다.

설정 스위치나 이중 실행 fallback은 추가하지 않는다. upstream이 `stream: true`를 무시하고 JSON completion을 반환하는 경우에는 기존 `relayUpstreamStream()`의 JSON 응답 감지 및 SSE 변환 호환 경로를 그대로 사용한다.

## 요청 데이터 흐름

1. Renderer가 `stream: true`인 Chat 요청을 IPC에 전달한다.
2. RAG worker 또는 renderer 사전 준비 경로가 검색 결과와 RAG trace를 구성한다.
3. Provider가 `fitChatBodyToByteBudget()`으로 history와 RAG context를 byte budget에 맞춘다.
4. Budget fitting 결과는 입력 요청의 `stream: true`를 보존한다.
5. Provider가 budget 적용 여부와 무관하게 `relayStreamWithContinuation()`을 호출한다.
6. 각 upstream 시도 직전에 `prepareBudgetedAttemptBody()`가 최종 byte hard cap을 검증한다.
7. `relayUpstreamStream()`이 upstream SSE frame을 수신하는 즉시 로컬 response에 기록한다.
8. IPC가 각 SSE delta를 `provider:chat-stream` 이벤트로 renderer에 전달한다.
9. Renderer가 pending assistant message를 갱신하고 animation frame 단위로 화면에 표시한다.
10. 완료 시 provider가 누적 assistant/reasoning 텍스트를 history에 저장하고 response를 종료한다.

## 핵심 불변 조건

- 입력이 `stream: true`이면 budget fitting 이후에도 `upstreamBody.stream === true`여야 한다.
- 최초 요청과 continuation 요청의 직렬화 크기는 설정된 upstream byte hard cap 이하여야 한다.
- provider는 첫 assistant/reasoning delta를 전체 completion보다 먼저 client에 기록해야 한다.
- 한 개 이상의 delta가 client에 전달된 후에는 동일 generation을 nonstream으로 재시도하지 않는다.
- continuation 경계에서 이미 전달한 assistant text를 다시 전송하지 않는다.
- upstream이 JSON completion을 반환한 경우에만 완료 후 로컬 SSE 변환이 허용된다. 이는 provider가 실제 streaming 응답을 받지 못한 호환 상황이다.

## Trace 및 관측성

예산 적용 trace 필드는 계속 유지한다.

- `upstream_prompt_budget_applied`
- `upstream_prompt_original_estimated_bytes`
- `upstream_prompt_estimated_bytes`
- `upstream_prompt_budget_bytes`
- `upstream_prompt_budget_target_bytes`

`large_rag_stream_mode=nonstream_sse_replay`는 더 이상 기록하지 않는다. 예산 적용 streaming 요청에는 `large_rag_stream_mode=upstream_stream`을 기록해 실제 upstream streaming 경로를 사용했음을 확인할 수 있게 한다.

Upstream이 streaming 요청에 JSON을 반환한 경우에는 `large_rag_stream_mode=json_sse_compat`으로 구분한다. 이 값은 응답 content type을 확인한 뒤 알 수 있으므로, response header가 이미 전송된 경우에는 서버 로그와 history metadata에 기록하는 것을 우선한다.

## 오류 및 취소 처리

- Upstream이 첫 delta 전에 HTTP 오류를 반환하면 기존 provider 오류 응답을 사용한다.
- 첫 delta 이후 stream이 끊기면 기존 partial stream 상태와 stream termination 오류를 유지한다. nonstream 재시도로 전환하지 않는다.
- Renderer 취소 또는 client disconnect는 기존 AbortSignal을 통해 현재 upstream reader와 continuation을 중단한다.
- Idle timeout은 upstream activity마다 재설정하는 기존 동작을 유지한다.
- Budget fitting 또는 hard cap 검증 실패는 upstream 호출 전에 명시적인 크기 오류로 종료한다.

## 테스트 변경

`scripts/smoke-rag-large-stream-budget.ts`를 실제 streaming 계약 검증으로 변경한다.

필수 검증 항목:

1. Budget 적용 요청에서 upstream이 `stream: true`를 받는다.
2. Upstream으로 전송된 최초 요청 본문이 byte hard cap 이하다.
3. Fake upstream이 첫 delta를 전송한 뒤 종료를 지연했을 때 client가 upstream 종료 전에 첫 delta를 받는다.
4. 여러 delta의 순서와 최종 assistant text가 유지된다.
5. `[DONE]`과 finish reason이 정상 전달된다.
6. Continuation 요청도 `stream: true`이며 각각 byte hard cap 이하다.
7. Continuation 전후 텍스트가 중복 없이 하나의 답변으로 이어진다.
8. Upstream이 `application/json` completion을 반환하면 기존 JSON-to-SSE 호환 처리가 유지된다.
9. 취소와 stream termination 관련 기존 smoke test가 계속 통과한다.

회귀 검증은 다음 기존 스모크를 포함한다.

- `npm run smoke:rag-large-stream-budget`
- `npm run smoke:rag-long-context-stream`
- `npm run smoke:llm-continuation`
- `npm run smoke:provider-stream-resilience`
- `npm run smoke:openwebui:e2e`

## 완료 기준

- Wiki RAG budget trace가 적용된 `stream: true` 요청에서 upstream 호출도 `stream: true`다.
- 실제 upstream 첫 delta가 completion 종료 전에 Chat 화면에 표시된다.
- 요청 본문 byte budget과 continuation 기능에 회귀가 없다.
- 예산 적용 요청이 더 이상 `nonstream_sse_replay`로 기록되지 않는다.
- 관련 스모크 테스트가 모두 통과한다.
