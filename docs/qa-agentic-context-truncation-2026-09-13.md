# Agentic 입력 컨텍스트 추정과 출력 잘림 3회 분석

대상은 [수정 후 40K 실제 모델 평가](qa-agentic-40k-desktop-live-2026-09-13.md)의 `desktop-live-1` 실행이다. 원본 요청 10개를 보존한 상태에서 같은 로드 모델의 토크나이저와 서버 usage를 사용해 추가 측정했다. 제품 코드와 실제 앱 설정은 이번 분석에서 변경하지 않았다.

## 결론

현재 추정치는 이 사례의 컨텍스트 초과를 예방하기에는 부정확하다. 사용자 입력은 6.35%, 마지막 전체 요청은 9.78% 과소 추정했다. 더 직접적인 문제는 실제 로드 컨텍스트 65,536을 앱이 `unknown`으로 인식하여 사전 압축·출력 여유분 확보를 건너뛴 것이다.

저장된 잘림 요청을 재전송하자 서버의 `stats.stop_reason: contextLengthReached`가 재현됐다. 긴 입력에 과거 reasoning·도구 이력이 누적되어 출력 공간을 소진한 사례다. 복구는 컨텍스트를 줄이지 않고 동일한 이어쓰기 지시만 적용했으며, 9·10번째 HTTP 요청 본문은 완전히 같았다.

## 입력량 예측 정확도

| 측정 대상 | 앱 추정 | 실제 토큰 | 과소 추정 | 실제 대비 오차 |
| --- | ---: | ---: | ---: | ---: |
| 제출한 사용자 텍스트 | 37,572 | 40,119 | 2,547 | -6.35% |
| 1번째 전체 요청 | 43,251 | 46,605 | 3,354 | -7.20% |
| 7번째 전체 요청 | 58,098 | 64,127 | 6,029 | -9.40% |
| 9·10번째 전체 요청 | 59,025 | 65,424 | 6,399 | -9.78% |

사용자 텍스트는 원문을 로드된 Qwen 토크나이저로 측정했다. 전체 요청은 저장된 `messages`와 `tools`를 그대로 재전송하여 서버의 `usage.prompt_tokens`로 측정했다. 9번째 값은 10번째와 요청 본문 해시가 같다는 사실에 근거한다. 구성 요소별 원문 토큰 합계를 전체 채팅 템플릿 토큰 수로 취급하지 않았다.

실제 한도를 알았다고 가정해 단순 차감하면, 마지막 요청은 추정상 6,511토큰이 남지만 실제 잔여량은 **112토큰**이다. 이는 단순 표시 오차를 넘어 생성 가능 여부를 다르게 판단하게 만드는 오차다. 이 한 모델·합성 과제의 측정값이며 다른 모델과 문서의 오차율을 보장하지 않는다.

[`tokenEstimation.ts`](../src/contextWindow/tokenEstimation.ts)의 추정은 모델 토크나이저를 쓰지 않는다. ASCII 비공백은 문자당 1/4, 한·중·일 문자는 1/1.7, 공백은 1/16토큰으로 계산한다. 도구 정의·도구 호출은 JSON 길이 기반의 별도 계산을 사용하며 실제 모델의 채팅 템플릿과 같지 않다.

마지막 요청의 일부 구성 요소를 별도로 측정하면 다음과 같다. 도구 결과 행은 role·tool-call ID 등 메시지 오버헤드를 제외한 **본문 문자열**이다.

| 본문 구성 요소 | 앱 문자열 추정 | 실제 원문 토큰 |
| --- | ---: | ---: |
| 사용자 원문 | 37,572 | 40,119 |
| 저장된 reasoning | 9,843 | 11,197 |
| 도구 결과 본문 | 3,440 | 5,292 |

따라서 한국어 원문뿐 아니라 코드·JSON·도구 결과가 누적되면서 전체 오차가 커졌다. 실제 추정은 reasoning을 누락한 것이 아니라 **포함하면서도 과소 계산**한 것이다.

## 한도를 알지 못한 원인

추가 조회 시에도 로드 모델은 `qwen3.8-27b@q4_k_s`, 인스턴스는 `unsloth/qwen3.8-27b`, 실제 컨텍스트는 **65,536**이었다.

- LM Studio `/v1/models`의 해당 행은 `id`, `object`, `owned_by`만 제공했다. 컨텍스트 값이 없었다.
- `/api/v1/models`에는 `loaded_instances[].config.context_length: 65536`이 있었다. SDK `getContextLength()`와 재전송 응답의 `model_info.context_length`도 일치했다.
- 앱의 [`apiPaths.ts`](../src/apiPaths.ts) 기본 모델 목록 경로는 `/v1/models`다. [`modelCatalog.ts`](../src/modelCatalog.ts)는 그 응답의 메타데이터를 정규화하지만 이 로드 인스턴스 정보를 보강하지 않는다.
- 저장된 `modelMeta.contextWindow`와 모델별 override 모두 없어서 [`resolveAuthoritativeContextWindowTokens`](../src/agentic/runtime/contextRecovery.ts)는 0을 반환했다. 모델 이름에서 추론한 이론적 용량은 실제 로드 한도로 신뢰하지 않는 정책이다.
- [`preflightCompressContextForRequest`](../src/agentic/runtime/privateAgentRuntime.ts)는 용량이 0이면 도구 이력 제한 처리 후 토큰 사전 압축을 건너뛴다. 이번 실행의 도구 이력은 별도 제한에도 도달하지 않아 압축이 0회였다.

즉, 기존 프롬프트 예산 검사는 존재하지만 **이 서버의 실제 용량을 그 검사에 연결하지 못했다**. 65,536이 전달되었다면 출력 reserve 기본값 8,192에 따라 추정 입력 상한은 57,344가 되고, 적어도 7번째 요청부터 사전 압축 조건에 걸린다. 다만 추정 오차까지 해결되는 것은 아니다.

## 출력 잘림의 직접 재현

추가 진단은 같은 모델과 저장된 요청을 사용했다. 서버 내부 종료 사유를 읽기 위해 LM Studio의 `/api/v0/chat/completions`에 비스트리밍으로 보냈으며, 진단 출력 상한만 명시했다. 반환된 도구 호출을 실행하지 않았고 원래 Agentic 실행을 이어서 진행하지 않았다. 이 API는 `usage`, `stats.stop_reason`, `model_info`를 제공한다. [LM Studio 공식 문서](https://lmstudio.ai/docs/developer/rest/endpoints).

| 진단 요청 | 입력 토큰 | 진단 출력 상한 | 생성 토큰 | 서버 종료 사유 |
| --- | ---: | ---: | ---: | --- |
| 7번째 원문 | 64,127 | 512 | 512 | `maxPredictedTokensReached` |
| 7번째 원문 | 64,127 | 2,048 | 1,409 | **`contextLengthReached`** |
| 10번째 원문 | 65,424 | 512 | 110 | **`contextLengthReached`** |
| 10번째에서 과거 reasoning 필드만 제외 | 54,211 | 512 | 512 | `maxPredictedTokensReached` |

7번째 요청은 잔여 컨텍스트 1,409토큰을 모두 사용했다. 10번째는 컨텍스트 65,536 중 입력이 65,424를 차지하여 출력 상한 512까지 갈 수 없었다. 원래 실행의 출력 상한 `max_tokens`·`max_completion_tokens`는 모두 미지정이었다. 진단에서는 상한을 명시해도 그보다 먼저 컨텍스트 한도에 걸리는 것을 확인했다.

두 종류의 종료 모두 OpenAI 호환 응답에서는 `finish_reason: length`로 나타났다. 따라서 `length` 하나만 보고 “출력 토큰 설정이 작다”와 “전체 컨텍스트가 찼다”를 구분할 수 없다. 원래 스트리밍 로그에 서버 usage·상세 종료 사유가 없어 당시 실행의 정확한 생성 토큰은 소급 측정할 수 없지만, 동일 요청의 컨텍스트 소진은 위와 같이 재현했다.

원래 사용한 `/v1/chat/completions` 스트리밍 경로에서도 10번째 본문에 출력 상한 512와 `stream_options: { include_usage: true }`만 추가하여 교차 확인했다. **입력 65,424·출력 110·`finish_reason: length`**로 native 진단과 입력량이 일치했다. 해당 서버는 이 옵션을 주면 usage를 제공할 수 있다. 원래 요청에는 이 옵션이 없었으며 모든 `model_usage` 이벤트가 `available: false`였다.

reasoning을 제외한 비교 요청은 공간 누적의 원인을 분리하는 실험이다. 출력 상한 512로 제한했으므로 이 실험 자체는 과제 완료나 reasoning 제거 정책의 품질 검증을 의미하지 않는다.

## reasoning 누적과 복구 반복

4단계에서 reasoning 38,230자, 해당 문자열 기준 **9,739토큰**을 생성했다. Qwen 경로는 도구 호출 전 reasoning을 다음 요청의 `reasoning_content`로 보존한다. 마지막 요청에 남은 reasoning 원문은 44,629자·11,197토큰이었다. 이를 진단에서 제외하면 실제 전체 요청이 11,213토큰 줄었다. 차이는 템플릿 오버헤드가 포함된 전체 요청에서 측정한 값이다.

원래 실행의 순서는 다음과 같다.

1. 7단계: 본문·도구 호출 없이 reasoning 4,593자 후 `length`. 복구 횟수 1.
2. 8단계: TODO 완료 갱신 도구 2개 실행. 새 파일 작성이나 테스트 실행은 없었다. 이력은 더 늘었다.
3. 9단계: 본문·도구 호출 없이 reasoning 455자 후 `length`. 복구 횟수 2.
4. 10단계: 본문·도구 호출 없이 reasoning 378자 후 `length`. 복구 횟수 3에서 `agentic_recovery_repeated`로 종료.

[`responseRecovery.ts`](../src/agentic/runtime/responseRecovery.ts)는 `length`를 `truncation`으로 분류한다. [`recover`](../src/agentic/runtime/privateAgentRuntime.ts)는 이어쓰기 지시를 넣지만, 이 경로에서 과거 이력 압축·출력 예산 조정·실제 용량 재확인을 수행하지 않는다. HTTP 입력 초과 오류에 대한 용량 복구 경로와 연결되지도 않는다.

잘린 응답의 본문은 빈 문자열이어서 부분 assistant 메시지를 저장하지 않았다. `requestMessagesForHistory`는 내부 복구 지시 중 마지막 하나만 보존하고, Qwen에서는 같은 지시를 마지막 도구 결과에 주입했다. 상태를 바꾸는 도구 호출도 없으므로 **9·10번째 요청은 SHA-256까지 같았다**.

```text
dda23d15c4e200c2ee4cae1ff0dab6c44f7f4dbbd75428ffb7ad4459bc04ca97
```

반복 카운터는 모든 성공 응답에서 초기화되지 않는다. `recordToolCallForRepeatGuard`는 새로운 실질적 도구 성공에서 초기화하지만 `todo` 등 상태 관리 도구는 제외한다. 그래서 8단계 TODO 성공을 사이에 두고도 7·9·10단계가 3회로 집계됐다. 이 제한은 막힌 루프를 끝낸 장치이며, 제한값을 높여도 출력 공간 부족은 그대로다.

## 필요한 개선

1. LM Studio의 실제 로드 인스턴스 용량을 모델 메타데이터와 런타임 예산에 연결한다. 이론적 최대 용량과 로드 용량을 구분하고 모델·인스턴스 변경 시 갱신한다.
2. 가능하면 토크나이저와 실제 채팅 템플릿을 이용해 전체 요청을 센다. 지원하지 않는 서버에서는 provider usage와의 오차 측정으로 보수적으로 보정한다. 이 사례의 10%를 모든 모델에 고정 적용하는 것으로 정확성이 보장되지는 않는다.
3. 실제 입력·reasoning·도구 응답·최종 출력의 여유를 함께 관리하고, 압축 후에도 다음 요청이 그 예산에 들어가는지 다시 검증한다. 사용자 최신 원문의 임의 잘림을 다시 도입하지 않는다.
4. `length` 복구에서 컨텍스트 소진과 개별 출력 상한 도달을 구분한다. 컨텍스트 소진이면 도구 호출·응답 짝과 필요한 상태를 보존하며 오래된 reasoning·도구 이력을 압축한 후 재요청한다. 동일한 포화 요청을 다시 보내지 않는다.
5. provider가 지원할 때 스트리밍 usage를 요청·기록하고, UI와 로그에 실측/추정 및 한도 출처를 구분한다.

## 측정 산출물

- [진단 스크립트](../output/agentic-40k-eval-20260913/context-audit.cjs)
- [모델 및 실제 로드 용량](../output/agentic-40k-eval-20260913/context-audit/metadata.json)
- [전체 요청 추정 및 구성 요소 토큰 실측](../output/agentic-40k-eval-20260913/context-audit/token-counts.json)
- [첫 요청의 실제 입력량](../output/agentic-40k-eval-20260913/context-audit/probe-1.json)
- [7번째 요청 컨텍스트 소진](../output/agentic-40k-eval-20260913/context-audit/probe-7-context.json)
- [10번째 요청 컨텍스트 소진](../output/agentic-40k-eval-20260913/context-audit/probe-10.json)
- [과거 reasoning 제외 비교](../output/agentic-40k-eval-20260913/context-audit/probe-10-without-reasoning.json)
- [원래 v1 스트리밍 경로 교차 검증](../output/agentic-40k-eval-20260913/context-audit/probe-10-v1-stream.json)
- [v1 스트리밍 진단 스크립트](../output/agentic-40k-eval-20260913/context-audit-v1.cjs)
- [원본 요청·도구 실행·평가 결과](../output/agentic-40k-eval-20260913/desktop-live-1/result.json)

진단 스크립트는 인증 정보를 실행 중 기존 설정에서 읽지만 헤더와 토큰을 산출물에 저장하지 않는다. 원래 모델 응답은 재생성으로 바뀔 수 있으므로 재현 결과와 원본 실행 관측은 구분한다.
