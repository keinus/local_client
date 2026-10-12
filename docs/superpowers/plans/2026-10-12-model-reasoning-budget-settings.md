# 모델별 추론 및 생성 예산 설정

작성·수정: 2026-10-12
상태: 구현 완료. TypeScript·렌더러 빌드 및 관련 스모크 21개 통과. 실제 모델 서버의 추론 품질·예산 집행은 별도 검증 대상.

## 요구사항과 결정

사용자는 모델 인퍼런스 요청에서 추론 강도, 가능한 경우 숫자 추론 예산, 출력·추론 합산 예산을 설정한다. 모든 항목의 기본값은 요청 필드를 생략하여 연결된 API의 기본값을 사용한다. 서빙엔진 이름이나 버전, 서버 시작 옵션을 사용자가 선택하도록 요구하지 않는다.

추론 강도는 모델이 지원하는 값만 제공한다. 숫자 추론 예산은 모델 자체의 보편적인 지시가 아니라 서버 API의 생성 제어이므로, 선택 모델의 API 메타데이터에 지원 필드가 명시된 경우에만 제공한다. 엔진 이름만으로 옵션을 활성화하지 않는다. `0`과 `-1`도 보편적인 모델 규격으로 취급하지 않는다.

이 정책은 이전 초안의 수동 엔진 선택 및 엔진별 일괄 지원 가정을 대체한다.

## 공식 근거

| 출처 | 확인 내용 | 구현에 적용하는 판단 |
| --- | --- | --- |
| [Qwen3.8 모델 카드](https://huggingface.co/Qwen/Qwen3.8-27B) | 추론 강도 low, medium, xhigh를 명시 | 해당 모델에는 문서화된 강도만 표시. 모델 카드만으로 숫자 예산을 추정하지 않음 |
| [Qwen3.5 모델 카드](https://huggingface.co/Qwen/Qwen3.5-27B) | enable_thinking으로 추론 활성화 여부 제어 | Boolean 스위치를 low/medium/high 강도로 바꾸어 표시하지 않음 |
| [vLLM 추론 출력](https://docs.vllm.ai/en/stable/features/reasoning_outputs/) | 추론 예산 도달 시 종료 문자열을 넣는 서버 제어 | 모델 공통 인자로 취급하지 않음. vllm 소유자 문자열만으로 지원을 판단하지 않음 |
| [Ollama OpenAI 호환 API](https://docs.ollama.com/api/openai-compatibility) | 모델별 추론 강도 지원값이 다르고 미지원 값이 기본값으로 처리될 수 있음 | API에서 필드를 받아 준다는 사실만으로 해당 모델의 효과를 보장하지 않음 |
| [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) | 모델별 reasoning_effort와 합산 max_completion_tokens | 공식 API에 한해 확인된 모델별 강도 목록 사용. 합산 예산은 추론과 보이는 출력을 포함 |
| [llama.cpp 서버](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md), [요청 처리](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-common.cpp) | 숫자 예산은 서버가 집행하며 요청 -1은 서버 설정 영향을 받음 | 모든 연결에서 -1을 무제한으로 표시하지 않음 |

## Admin 동작

Admin → AI 연결 → 선택 모델 생성 설정에 아래 항목을 둔다.

| 항목 | 기본값 | 표시·검증 |
| --- | --- | --- |
| 리즈닝 에포트 | 기본값 | 선택 모델 메타데이터의 강도 목록 또는 공식 모델/API 문서로 확인된 강도만 표시 |
| 리즈닝 버짓 | 빈칸 | 선택 모델의 supported_parameters에 지원 필드가 있을 때만 표시 |
| 출력 및 추론 예산 | 빈칸 | 기존 Chat Completions 출력 제한 호환 규칙 사용. 실제 모델 출력 한도 초과는 오류 |

- 서빙엔진 선택 UI와 generationAdapter 기반 지원 추론을 제거한다.
- 지원이 확인되지 않는 추론 항목은 숨긴다. 설정 검색이나 변경 항목 필터에서도 다시 나타나지 않는다.
- 이전에 저장한 미지원 값은 초기화를 위해 표시하고, 해당 값을 쓰는 요청은 오류를 반환한다.
- 모델을 전환해도 모델별 편집 초안을 유지한다. 저장 시 변경한 모델 설정을 함께 반영한다.
- 비동기로 카탈로그를 받으면 현재 모델의 지원 항목을 다시 계산한다.
- 연결 주소를 편집하면 이전 연결의 모델 메타데이터를 지원 근거로 재사용하지 않는다.
- 기본값으로 되돌리기는 기존 고급 추론 기본값도 명시적으로 초기화한다.
- 추론 중단 지원이 확인된 모델만 숫자 0을 허용한다.
- thinking_token_budget의 -1은 별도 추론 제한 해제로, 다른 예산 필드의 -1은 API 기본 예산으로 안내한다. 어느 경우도 합산 예산·컨텍스트·시간 제한 해제를 뜻하지 않는다.
- 숫자 예산이 합산 예산 이상이면 답변 잘림 가능성을 표시한다.
- 합산 예산은 호출 1회의 제한이며 Agentic 전체 작업의 누적 토큰 제한이 아니다.

## 설정 형식

upstream.modelOverrides의 실제 모델 ID 아래 generation을 저장한다. 예시는 Qwen3.8의 medium 강도와 합산 16,384토큰이다.

```json
{
  "upstream": {
    "modelOverrides": {
      "Qwen/Qwen3.8-27B": {
        "generation": {
          "reasoningEffort": "medium",
          "reasoningBudgetTokens": null,
          "maxCompletionTokens": 16384
        }
      }
    }
  }
}
```

| 키 | 형식 |
| --- | --- |
| reasoningEffort | null 또는 해당 모델에 지원이 확인된 enum |
| reasoningBudgetTokens | null 또는 -1 이상 정수. API 지원 정보 추가 검증 |
| maxCompletionTokens | null 또는 양의 정수. 실제 출력 한도 추가 검증 |

정수 상한은 2,147,483,647이다. 키가 없으면 기존 defaultExtraBody 호환 설정을 이어받고, null은 해당 필드를 명시적으로 생략한다. 기존 generationAdapter 값은 지원 근거로 사용하지 않으며 해당 모델을 편집·저장하면 제거한다.

설정 로드에서는 형식만 검증한다. 카탈로그가 아직 없다는 이유로 앱 시작을 차단하지 않는다. 편집 및 실제 요청에서는 모델의 지원 여부를 검사한다.

## 지원 판정

1. 선택 모델 카탈로그의 reasoning_efforts / reasoningEfforts / thinking.values가 있으면 해당 목록을 사용한다.
2. 없으면 기존 Qwen 모델 사양 또는 공식 OpenAI 호스트의 확인된 모델별 표를 사용한다.
3. reasoning_effort 필드 이름만 제공되면 지원 단계가 확인된 것으로 간주하지 않는다.
4. 숫자 예산은 supported_parameters / supportedParameters에 명시된 reasoning_budget_tokens, thinking_budget_tokens, thinking_token_budget 중 하나만 사용한다.
5. 출력 제한 필드는 기존 maxOutputTokensParam, 카탈로그의 지원 필드, 공식 API 및 기존 모델 호환 규칙 순으로 판정한다.
6. 다른 모델의 카탈로그 지원값을 기본 모델에서 상속하지 않는다.
7. 추정 최대 출력값은 하드 리밋으로 사용하지 않는다.

모델 메타데이터가 부족한 연결에서 모든 옵션을 자동으로 발견하는 것은 불가능하다. 이때 임의 강도나 엔진별 숫자 예산을 만들어 보내지 않고 기본값을 유지한다. 모델 문서에 나온 강도를 사용하는 경우에도 연결된 API와 템플릿이 그 필드를 전달·적용해야 한다.

## 요청 병합과 호출 경로

일반 요청의 우선순위는 요청별 명시값 → 저장한 모델 설정 → 기존 고급 기본값 → 필드 생략이다. 명시적인 추론 중단 요청은 저장된 활성화 기본값보다 우선한다. 서로 모순되는 요청 내 옵션은 HTTP 400을 반환한다.

내부 JSON 생성, Wiki 문서화, 컨텍스트 압축에는 작업별 생성 정책을 적용하여 사용자 채팅 예산이 내부 작업을 끊지 않도록 한다. 강도와 예산은 일반 채팅, Provider API, RAG, Agentic 경로에서 동일한 공통 변환을 거친다. 기본값일 때 앱이 임의의 강도나 32K/64K 생성 한도를 주입하지 않는다.

## 수정 위치

| 파일 | 내용 |
| --- | --- |
| src/modelGenerationSettings.ts | 공통 설정 형식, 지원 판정, 우선순위 병합과 충돌 검증 |
| src/modelCatalog.ts, renderer/shared/models.ts | 지원 인자·강도·실제 출력 한도 메타데이터 보존 |
| src/openAiModelProfile.ts | 모델별 생성 설정 및 지원 프로필. 다른 모델 메타데이터 누수 방지 |
| src/openAiModelTransform.ts | 실제 요청 필드 변환, 고정 한도와 강도 기본값 제거 |
| src/config.ts | 새 generation 스키마 검증 |
| src/generationOptions.ts, src/providerServer.ts | Provider 입력 검증·전달·HTTP 400 오류 |
| src/ragContextBudget.ts, src/llmClient.ts | RAG 전달, 내부 작업별 정책 |
| src/agentic/openAiToolClient.ts, src/agentic/runtime/llmContextCompactor.ts, src/agentic/runtime/privateAgentRuntime.ts | Agentic 요청과 압축 정책 |
| renderer/features/admin/model-generation-form.ts | 모델별 초안, 지원 항목 표시, 초기화·검증 |
| renderer/features/admin/config-form.ts, events.ts, index.ts | 저장·변경 이벤트와 비동기 카탈로그 갱신 |
| renderer/features/admin/pages/ai-connection.ts, settings-search.ts, view.ts | 화면 구성, 검색과 숨김 유지 |
| renderer/styles-v3/70-admin.css | 기존 Admin 디자인에 맞춘 배치 |
| scripts/smoke-model-generation-settings.ts | 기본값·우선순위·미지원 옵션·모델 간 격리 검증 |
| scripts/smoke-model-generation-ui.ts, scripts/chat-usability-smoke-utils.ts | Electron 화면과 모의 API를 통한 저장부터 실제 전송까지 검증 |
| scripts/smoke-renderer-admin.ts, scripts/smoke-openai-model-profile.ts, scripts/renderer-architecture.ts | 관련 회귀 검사와 순수 공통 모듈 의존성 허용 |
| README.md, manual.md | 사용법과 지원 정보가 없는 경우의 동작 |

## 검증 계획 및 범위

- TypeScript 및 렌더러 빌드.
- 설정, 모델 프로필, Provider, Agentic Qwen 계약, RAG 컨텍스트 및 내부 작업 회귀 검사.
- Electron에서 1440px/760px 화면, 기본값·0·-1 입력, 저장과 재로드, 요청별 우선순위, 오류 표시 검사.
- 엔진 선택 UI가 없는지, vllm 소유자만 있는 알 수 없는 모델에 옵션이 생기지 않는지 확인.
- Qwen3.8에는 low/medium/xhigh만 표시하고 숫자 예산은 숨기는지 확인.
- 비동기 카탈로그 수신 및 검색 이후에도 지원 여부에 따른 표시를 유지하는지 확인.
- 모의 API가 받은 실제 body에서 기본값 필드 생략과 저장값 전달 확인.

실제 서빙 모델의 추론 토큰 수와 응답 품질은 이 로컬 검증으로 보장하지 않는다. 실제 연결에서 선택 옵션이 적용되는지 별도 확인이 필요하다. 전체 renderer architecture 스모크에는 이번 변경과 무관한 Agentic history-view API 기대 목록 불일치가 있어 별도 기록하며, 의존성과 미해결 식별자 검사는 독립 확인한다.

검증 결과: config, model-generation-settings, openai-model-profile, renderer-admin, renderer-shared, renderer-source-index, provider-validate, provider-thinking, agentic-qwen-profile, agentic-qwen-contract, llm-continuation, ipc-contract, rag-context-window, agentic-context-compression, wiki-materialize, wiki-materialize-continuation, mcp-rag, wiki-rag-worker, agentic-rag, embedding-host-rpc, model-generation-ui 통과. Electron UI 검사에서 모의 API 요청 4회를 확인했고 데스크톱·좁은 화면·Qwen3.8 전용 표시 화면을 캡처했다.

## 지정 모델 7종 대조 및 보완 (2026-10-12)

일반 모델 계열 이름만으로 모든 추론 옵션을 제공할 수 없다. 아래 결과는 공식 모델 카드와 제조사 API 문서를 대조한 것이며, 해당 모델을 실제 서빙하여 추론 품질이나 토큰 집행을 측정한 결과가 아니다.

| 대상 | 공식 추론 강도 | 별도 숫자 추론 예산 | 합산 생성 제한 | 코드 확인 및 보완 |
| --- | --- | --- | --- | --- |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-27B) | 단계별 강도 미문서화. enable_thinking Boolean | 모델 고유 공통 필드 없음. API에 따라 다름 | 로컬 호환 API의 max_tokens | 강도·미확인 숫자 예산 숨김 유지 |
| [Qwen3.6](https://huggingface.co/Qwen/Qwen3.6-27B) | 단계별 강도 미문서화. enable_thinking Boolean | API별 | 로컬 호환 API의 max_tokens | qwen3.6 프로필 누락을 추가. 강도 목록은 만들지 않음 |
| [Qwen3.8 27B](https://huggingface.co/Qwen/Qwen3.8-27B) | low / medium / xhigh | API별 | 로컬 호환 API의 생성 제한 | 기존 지원 유지 |
| [Gemma 4](https://ai.google.dev/gemma/docs/capabilities/thinking) | 단계별 강도 미문서화. 템플릿 enable_thinking | API별 | 공식 Transformers 예제는 max_new_tokens. 앱은 Chat Completions 경로 사용 | 강도 숨김. 미확인 지원이라는 안내 대신 Boolean 모델임을 안내 |
| [GLM-5.3](https://docs.z.ai/guides/llm/glm-5.3) | low / high / max. 추론 필수 | 제조사 API의 별도 예산 미문서화. QwenCloud thinking_budget은 무시됨 | max_tokens. 제조사 API는 최대 출력 128K 안내 | 누락된 강도 추가, none/false/0 거부. 미확인 숫자 예산 오류 |
| [Qwen3.8 Flash Next](https://huggingface.co/Qwen/Qwen3.8-Flash-Next) | low / medium / xhigh | API별 | 로컬 호환 API의 생성 제한 | 27B만 인식하던 프로필에 Flash Next 및 FP8 등 접미사 지원 추가 |
| [Kimi K3](https://platform.kimi.ai/docs/guide/kimi-k3-quickstart), [모델 카드](https://huggingface.co/moonshotai/Kimi-K3) | low / high / max. 공식 API 및 모델은 추론 필수 | 공식 API 미문서화. QwenCloud thinking_budget도 미지원 | 공식 API max_completion_tokens. 로컬 모델 카드 예제 max_tokens | 강도 추가, 추론 중단 거부. 공식 엔드포인트에서 합산 필드와 고정 샘플링 처리 |

[Qwen3.8-2.4T-A95B](https://huggingface.co/Qwen/Qwen3.8-2.4T-A95B)도 확인했다. 강도는 low/medium/xhigh지만 추론을 끌 수 없으므로 27B와 분리하여 강제한다. Qwen3.8-Max 공식 클라우드 API의 high는 xhigh로 매핑되는 호환 별칭이므로 실제 강도 목록에서는 제거했다.

### API별 차이와 아직 제공하지 않는 기능

- [QwenCloud Chat API](https://docs.qwencloud.com/api-reference/chat/openai-chat)의 thinking_budget은 모델 이름만으로 활성화할 수 있는 공통 파라미터가 아니다. Qwen3.8에서는 reasoning_effort와 동시 지정할 수 없으며 0도 항상 추론 즉시 중단을 뜻하지 않는다. GLM-5.3은 무시하며 Kimi K3는 지원하지 않는다. 현재 관리 폼에는 이 공급자 전용 필드의 자동 매핑을 추가하지 않았다. 기존 호환 요청 경로와 구분한다.
- 같은 문서에서 상용 Qwen의 max_tokens는 답변만 제한할 수 있다. 공식 엔드포인트의 문서화된 Qwen3.5/3.6 Plus·Flash 및 Qwen3.8 Max·Flash는 max_completion_tokens를 사용하도록 보완했다. 다른 클라우드 Qwen 모델은 카탈로그가 합산 필드를 알리지 않으면 입력을 비활성화하여 답변 한도를 합산 한도로 오표시하지 않는다.
- QwenCloud의 Alibaba 제공 kimi-k3와 Moonshot 중계 kimi/kimi-k3는 계약이 다르다. 후자는 해당 문서상 max만 지원한다. Alibaba 제공 모델의 비추론 지원을 Moonshot 공식 API에 일반화하지 않는다.
- Qwen3.5·3.6·Gemma 4의 별도 추론 켜기·끄기 UI는 이번 세 항목에 포함하지 않는다. Boolean 지원을 단계별 에포트로 표현하지 않는다.
- 모델을 자체 별칭으로 노출하거나 프록시가 옵션을 변환하는 경우, 모델 카탈로그 지원 정보 또는 기존 명시적 모델 호환 설정이 필요하다. 제공하지 않은 지원 정보를 서버 이름으로 추측하지 않는다.

### 추가 구현 검증

src/qwenModelProfile.ts, src/modelGenerationSettings.ts, src/openAiModelTransform.ts, src/agentic/openAiToolClient.ts와 Admin 안내를 보완했다. GLM/Kimi에 내부 JSON fallback이 자동으로 think=false를 넣지 않도록 하며, 공식 Kimi API의 temperature/top_p/n/penalty/thinking 호환 인자를 생략한다. 일반 채팅과 Agentic의 저장 강도 전송을 함께 검증한다.

스모크에는 지정 모델 목록, Qwen 2.4T의 필수 추론, 미래 버전 오인식 방지, 강도·숫자 예산 오류, 공식 Kimi 출력 필드, 클라우드 답변 한도와 합산 한도 구분을 추가했다. Electron UI는 7개 대상 모델의 옵션 표시를 확인하고 Flash Next·GLM-5.3·Kimi K3의 저장값이 모의 API로 전달되는지 확인한다.

보완 후 검증 결과: TypeScript 및 renderer 빌드, 위 관련 스모크 21개 모두 통과. 확장된 UI 검사는 모의 API 요청 7회, 1440px/760px 배치, 필수 추론 안내를 확인했다. renderer 의존성·미해결 식별자와 git diff --check도 통과했다. 실제 모델 서버의 요청 수락·토큰 집행은 미검증이며 앞서 기록한 전체 architecture 검사 불일치는 이번 보완 범위와 무관하다.
