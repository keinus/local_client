# Agentic / Qwen 런타임 보강 구현 계획

작성일: 2026-09-09

상태: 코드 구현·오프라인 회귀 검증 완료 · 실제 Qwen 서버 평가 미실행

검토 기준: local_client `bce87ccf67a11c14088bad53398b8bca64e81fc3`

## 1. 목표와 범위

Qwen 3.5와 Qwen 3.8에서 **도구 호출 → 결과 확인 → 수정 → 재검증 → 완료**가 안정적으로 이어지도록 기존 Agentic 런타임을 보강한다. `PrivateAgentRuntime`, 모델 프로필, 도구 레지스트리, 작업 원장, continuation 저장소를 재사용한다. Qwen Code 전체 런타임을 이식하거나 새 에이전트 프레임워크로 교체하지 않는다.

사용자 요청에 따라 **실행 격리는 이번 구현에서 제외한다.** 컨테이너·OS sandbox·네트워크 격리·자식별 worktree·별도 실행 환경은 추가하지 않는다. 기존 승인, workspace 정책, 도구 제한을 자식에게 정확히 전달하는 일은 실행 일관성 수정에 포함한다. 현재 설정된 terminal backend를 상속하되 격리 기능 자체를 확장하지 않는다.

| 우선순위 | 현재 문제 | 구현 결과 |
| --- | --- | --- |
| P1 | 일부 Qwen 전용 분기가 3.5/3.6만 인식 | 3.8도 동일한 프로필에서 prompting·reasoning·파서·요청 옵션 결정 |
| P1 | native 요청에도 텍스트 호출 형식을 강제하고 reasoning-only를 포맷 실패로 처리 | native와 텍스트 fallback 분리, 오류 원인에 맞는 제한적 복구 |
| P1 | 동일 명령 횟수로 반복 차단 | 관련 상태 변경 후 같은 테스트·읽기를 다시 허용 |
| P1 | `mutates: true` 도구 성공을 실제 작업 완료로 간주 | 실제 변경과 검증 근거를 사용해 완료·미검증·미완료 구분 |
| P1 | 위임 설정 누락, 별칭으로 leaf 제한 우회 가능 | 부모 설정·예산 상속과 최종 실행 도구 집합 교집합 적용 |
| P2 | 압축 시 과거 구간의 앞부분만 남고 LLM 재압축에도 손실된 이력 전달 | 원본에서 압축 후보 생성, 사용자 제약·최근 작업 상태 보존 |
| P2 | 최상위 일부 타입만 검사 | 실행 직전 원본 JSON Schema 전체 검증 |
| 필수 검증 | 실제 모델 smoke가 파일 읽기 중심 | 실제 코딩·복구·압축·위임 평가 추가 |

계획 수립 당시 Node 빌드와 관련 smoke 12개는 통과했다. 이후 구현에서 기존 테스트가 놓친 상태 전이를 회귀 사례로 추가했다. 현재 구현·검증 결과와 미실행 항목은 12절에 기록한다.

## 2. Qwen Code 참조 기준과 적용 경계

공식 공개 저장소 [QwenLM/qwen-code][qrepo]의 **`c069801657da82874aae0c5fadb070cdb479d82e`**를 기준으로 소스를 확인했다. 해당 checkout의 `package.json` 버전은 `0.23.1`, 커밋 시각은 `2026-09-09T01:17:45Z`다. 아래 Qwen Code 링크는 모두 이 커밋에 고정한다.

### 2.1 공개 소스에서 확인한 동작

| 참조 | 실제 Qwen Code 구현 | 이 프로젝트 적용 |
| --- | --- | --- |
| [프롬프트 선택][qprompt] | 명시적 스타일 override가 모델명 추정보다 우선. coder 계열은 function/parameter XML, VL은 JSON-tag 예시. 일반 `qwen3.5-*`, `qwen3.8-*`만으로 전용 예시를 선택하지 않음 | 버전별 시스템 프롬프트를 무작정 늘리지 않고 공통 작업 지침과 wire 프로토콜을 분리 |
| [모델 capability][qcap], [모델명 판정][qfamily] | reasoning의 toggle/effort, 비활성화 가능 여부와 wire 필드를 선언. tiered effort 판정은 `qwen3.8-max*`에 한정 | 모델 계열과 실제 provider route를 함께 해석 |
| [DashScope adapter][qdash] | `3.8-max*` effort 지원 집합은 low/medium/high/xhigh. 일반 설정의 max는 xhigh로 제한. effort·thinking budget 충돌을 병합 우선순위에 따라 제거 | 충돌 해결을 공통 요청 조립 단계에 집중. 이 규칙을 로컬 27B에 일반화하지 않음 |
| [reasoning wire 처리][qwire] | DashScope와 vLLM/SGLang 등의 `chat_template_kwargs` 경로를 구분. thinking 필수 모델은 disable 요청을 보내지 않음 | `think: false` 하나로 모든 Qwen 서버를 제어하지 않음 |
| [Token Plan preset][qpreset] | `qwen3.8-max`, `qwen3.8-max-preview`에 thinking mandatory 명시 | 해당 route의 제약으로 취급. 모든 3.8 모델의 속성으로 저장하지 않음 |
| [생성 옵션 조립][qsampling], [provider 기본값][qdefaults] | 명시적 sampling 설정 보존, output token 필드가 달라도 context 잔여량으로 제한. DashScope 기본 sampling은 빈 객체 | Qwen 공통 temperature 0.55를 근거 없는 버전 기본값으로 유지하지 않음 |
| [응답 변환][qconverter], [텍스트 도구 복구][qrecovery] | reasoning 별도 보존, native call이 없는 정상 종료 응답에서 XML 복구. 검증 전에 복구 호출을 실행하지 않음 | 텍스트 fallback 중복 실행 방지, reasoning·finish reason 별도 판정 |
| [반복 탐지][qloop] | 일부 상태 조회는 결과 fingerprint와 실제 변화 확인. 긴 결과의 저장 경로 대신 원문 digest 사용 | 결과와 workspace 변경을 함께 보는 반복 판정으로 확장 |
| [압축][qcompact], [압축 후 상태 복원][qrestore] | 압축 후보·실패 상태 반환, summary 및 복원된 상태/파일/도구 페어 조립 | 압축을 후보 생성·검증·반영의 세 단계로 구성 |
| [SchemaValidator][qschema] | Ajv의 draft-07/2020-12 처리. 일반 validate는 인자 coercion 및 컴파일 실패 시 검증 생략도 사용 | Ajv와 draft 구분을 참고하되, 실행 경계의 조용한 검증 생략은 채택하지 않음 |
| [자식 모델 상속][qchild], [실행 allowlist][qchildtools] | 모델 override가 없으면 부모 generator 상속. 명시적 도구 목록 해석 실패가 권한 확대가 되지 않도록 처리 | config 상속과 실제 도구명 기준 제한을 적용 |

Qwen Code는 참조 구현이며 이 앱의 동작 명세와 동일하지 않다. 특히 다음은 **이 프로젝트의 설계 선택**이다: 실행 전 엄격한 schema 검증, 실제 변경 근거를 요구하는 완료 판정, workspace revision을 사용하는 반복 판정, 사용자 제약을 별도로 보존하는 작업 원장. 아래에서 이를 Qwen Code에 이미 있는 기능처럼 설명하지 않는다.

### 2.2 버전과 서버를 함께 구분한다

| 대상 | reasoning 처리 | 텍스트 호출 / 확인 사항 |
| --- | --- | --- |
| Qwen 3.5 공개 가중치 + chat-template 서버 | 명시적 설정이 없으면 서버 기본값. 비활성화는 지원 확인 후 `chat_template_kwargs.enable_thinking=false`. 3.8 effort tier를 주입하지 않음 | native 우선. fallback은 실제 template와 일치하는 function/parameter XML preset 사용 |
| Qwen 3.8-27B 공개 가중치 + chat-template 서버 | 공식 모델 카드 기준 effort는 low/medium/xhigh, 기본 xhigh. `preserve_thinking` 기본 true. top-level effort와 template kwargs를 각각 전달 | `3.8-max`의 high/mandatory 규칙을 가져오지 않음. 서버가 카드의 옵션을 지원하는지 wire fixture와 실제 호출로 확인 |
| Qwen 3.8-max 계열 + 해당 DashScope route | Qwen Code의 tier/충돌 처리 적용. thinking mandatory는 preset·명시적 capability·서버 오류의 구체적 근거가 있을 때 적용 | 로컬 27B와 별도 프로필 |
| Ollama / llama.cpp / LM Studio / Open WebUI 경유 | 실제 종단 서버의 지원 옵션과 gateway 전달 규칙에 맞는 adapter 선택 | 모델 owner 문자열만 보고 `think`, `chat_template_kwargs`, top-level 필드를 동시에 보내지 않음 |
| 임의 별칭·미확인 Qwen 파생 모델 | 알려진 모델 ID와 매핑한 명시적 override 우선. 미확인 capability는 unknown 유지 | generic Qwen 파서는 재사용할 수 있으나 effort·context·출력 상한을 이름만으로 확정하지 않음 |

로컬 공개 가중치의 세부 사항은 Qwen Code의 `3.8-max` 분기로 확정할 수 없어 [Qwen3.5-27B 모델 카드][m35], [Qwen3.8-27B 모델 카드][m38], 각 공식 [3.5 template][t35] / [3.8 template][t38]로 보완한다. 모델 카드/template 확인일은 2026-09-09이며, 실제 평가 시 사용한 revision 또는 template hash를 결과에 추가한다.

3.5에는 `/think`, `/nothink` 프롬프트 토글을 새로 넣지 않는다. 공식 카드가 이를 지원 방식으로 보장하지 않는다. 3.8-27B의 high와 3.8-max의 high는 지원 여부가 다르므로 `qwen3.8`이라는 단일 boolean만으로 effort를 결정하지 않는다.

## 3. 모델 프로필과 요청 옵션 통합

대상: [qwenAgenticSupport.ts](../../../src/qwenAgenticSupport.ts), [openAiModelProfile.ts](../../../src/openAiModelProfile.ts), [openAiModelTransform.ts](../../../src/openAiModelTransform.ts), [providerServer.ts](../../../src/providerServer.ts), [config.ts](../../../src/config.ts).

### 3.1 기존 profile의 Qwen capability 확장

기존 `capabilities.qwenAgentic`, `toolCallStrategy`, `options.defaultExtraBody`를 호환용으로 유지하면서, resolved profile에 다음 Qwen 정보를 추가한다. 별도 설정 파일이나 모델 레지스트리 서비스는 만들지 않는다.

| 항목 | 값 / 의미 |
| --- | --- |
| `familyVariant` | `qwen3.5`, `qwen3.8-open`, `qwen3.8-max`, `qwen-coder`, `qwen-other` |
| `serverKind` | `dashscope`, `chat-template`, `ollama`, `unknown`; LM Studio 등 제품명과 protocol capability를 혼동하지 않음 |
| `toolTextFormat` | `qwen-coder` 또는 `qwen-json`; native 지원 여부와 독립 |
| `reasoning.mode` | `toggle`, `effort`, `unknown` |
| `reasoning.supportedEfforts` | 확인된 값만 열거. unknown이면 임의 clamp 금지 |
| `reasoning.canDisable` | true / false / unknown |
| `reasoning.historyPolicy` | `all`, `current-user-turn`, `unknown`; 영구 무제한 보존을 뜻하지 않음 |
| `source` | explicit override / provider metadata / known preset / name inference 구분 |

구성 입력은 기존 `upstream.modelOverrides[정확한 wire model ID]`의 선택적 `qwen` 객체로 확장한다. `mergeOverrides`, 설정 정규화/검증, 설정 저장·복원까지 함께 연결한다. `familyVariant`만 지정했다고 서버 종류·최대 context까지 확정하지 않는다.

모델 ID 정규화는 namespace, 대소문자, 알려진 `qwen3.5`/`qwen3-5`/`qwen3_5` 및 3.8 변형, quantization suffix를 고려한다. **서버로 보내는 원래 model ID는 변경하지 않는다.** 명시적 metadata/override를 문자열 추정보다 우선한다. 알려지지 않은 3.x를 자동으로 최신 preset에 매핑하지 않는다.

`isQwenAgenticModelId`의 3.8 누락을 먼저 고치고, prompting·message transform·SSE parser가 같은 resolved profile을 받게 한다. generic Qwen 인식이 이미 존재하므로 “3.8을 전혀 호출할 수 없던 상태”로 취급하지 않는다. 기존 3.6 및 coder 모델의 지원 분기와 명시적 override도 회귀 검사에 포함한다.

현재 1M context 및 65,536 output 상수는 표시용 추정과 실제 배포 한도를 분리한다. `contextRecovery.ts`의 authoritative context 판정은 유지한다. 모델 카드의 최대 context를 로컬 서버의 실제 할당량으로 덮어쓰지 않는다.

### 3.2 옵션 병합과 wire 변환

데이터 흐름을 다음 하나로 통일한다.

```text
provider 요청 / desktop 실행 입력
  → 유효성 검사된 generation options
  → model profile + model override + 서버별 adapter
  → context 잔여량에 맞춘 output budget
  → 최종 wire body
  → root / child / retry / compaction 요청
```

`providerServer.ts`의 Agentic 경로에서 현재 전달하는 temperature, max_tokens, top_p, stop 외에 reasoning_effort, top_k, min_p, presence_penalty, repetition_penalty 및 지원하는 thinking/template 옵션을 전달한다. 원래 HTTP body 전체를 `extraBody`로 넘기지 않고 허용 필드와 중첩 필드의 타입·범위를 검증한다. messages, tools, model, URL, headers, 인증 필드는 generation extras로 덮어쓸 수 없게 한다.

이 앱의 제안 우선순위는 **요청별 명시값 → 모델 override → 확인된 preset → 서버 기본값**이다. Qwen Code의 sampling config 우선 정책을 그대로 복사하는 것이 아니라, 현재 요청에서 사용자가 바꾼 값을 보존하기 위한 선택이다. 최종 예산·지원 capability 제약은 병합 후 적용한다. 서로 배타적인 thinking 옵션이 같은 우선순위에서 명시되면 검증 오류를 반환하고, 상위 설정이 하위 기본값을 대체한 경우에는 제거한 필드를 진단 이벤트로 남긴다.

`forceDisableThinking`은 generation 의도로 변환하고 adapter에서 실제 필드로 표현한다. `canDisable=false`이면 비활성화한 척하지 않고 적용 불가 상태와 유효 설정을 남긴다. 서버가 thinking 필수라는 구체적 오류를 반환한 경우에만 해당 route에 한해 한 번 복구한다. 모든 400을 thinking 문제로 학습하지 않는다. 호환성 학습 cache key는 endpoint identity + wire model ID + adapter/config revision이며, 설정·모델 변경 시 무효화한다.

명시된 지원 불가 effort는 호출 전에 오류로 알린다. 내부 기본 effort만 지원 집합 안에서 낮춰 적용하고 적용값을 기록한다. 미확인 서버에서는 임의 필드 제거 후 성공했다고 보고하지 않는다.

### 3.3 sampling 기본값

Qwen Code의 DashScope adapter는 보편적인 Qwen temperature를 강제하지 않는다. 따라서 현재 Qwen 전체의 `temperature=0.55`, `top_p=1` 기본값은 **명시 설정 보존 + 확인된 preset만 적용**하는 방식으로 대체한다.

로컬 모델 비교 평가의 시작점은 다음으로 둔다. 이는 Qwen Code의 하드코딩 값이 아니라 위 공식 모델 카드에서 가져온 평가 후보이며, 자동 최적값으로 간주하지 않는다.

| 평가 preset | temperature | top_p | top_k | presence_penalty |
| --- | --- | --- | --- | --- |
| 3.5 thinking / precise coding | 0.6 | 0.95 | 20 | 0.0 |
| 3.8-27B thinking | 1.0 | 0.95 | 20 | 0.0 |
| 두 모델의 일반 non-thinking 비교군 | 0.7 | 0.8 | 20 | 1.5 |

추가로 min_p=0, repetition_penalty=1을 지원 서버에서만 사용한다. 기존 사용자의 sampling override는 보존한다. quantization이나 context 크기별 수치는 실측 없이 새 기본값으로 만들지 않는다.

**완료 조건:** 모델 alias별 동일 프로필, provider 요청 옵션 보존, 설정 round-trip, 서로 배타적인 필드 제거, 명시값 우선순위, context보다 큰 출력 요청 제한을 wire fixture로 확인한다. 새 설정은 README/manual에 예제와 적용 범위를 함께 문서화한다.

## 4. 프롬프트·reasoning·도구 호출 복구

대상: [promptBuilder.ts](../../../src/agentic/promptBuilder.ts), [Agentic 프롬프트](../../../resources/prompts/agentic/loop.system.md), [Qwen 프롬프트](../../../resources/prompts/agentic/qwen-agentic.system.md), [호출 프로토콜](../../../resources/prompts/agentic/qwen-tool-call.system.md), [결과 wrapper](../../../resources/prompts/agentic/qwen-tool-result.user.md), [openAiToolClient.ts](../../../src/agentic/openAiToolClient.ts), [upstreamLlmClient.ts](../../../src/upstreamLlmClient.ts), [openAiMessageTransform.ts](../../../src/openAiMessageTransform.ts).

### 4.1 공통 작업 지침과 출력 프로토콜 분리

공통 프롬프트의 Plan → Implement → Adapt → Verify → Report와 한국어 응답 정책을 유지한다. [Qwen Code의 작업 지침][qworkflow]처럼 검증 명령은 AGENTS.md와 실제 빌드 설정에서 확인한다. 이미 있는 문장을 반복 추가하지 않고 중복된 프로토콜 지시를 정리한다.

| 실행 모드 | 넣을 지시 | 요청 형식 |
| --- | --- | --- |
| native | 실제 도구 이름·입력 타입·의존 호출은 결과 뒤 실행 등 행동 지침 | tools + native tool_calls. content에 XML/JSON-tag 출력을 의무화하지 않음 |
| Qwen text fallback | resolved `toolTextFormat`에 해당하는 한 가지 문법과 최소 예시 | 해당 형식의 호출과 동일한 규칙으로 직렬화한 이력/결과 |
| tools 없음 / `tool_choice=none` | 사용자 답변만 생성 | 가짜 호출 예시와 실행 가능한 fallback 제거 |

`qwenToolCallStyle()`의 “coder 외 모든 Qwen은 JSON-tag” 추정을 제거한다. 검증된 3.5/3.8 공개 template preset에는 function/parameter XML을 적용하고, JSON-tag는 실제 template 또는 명시적 override가 요구하는 경우에 사용한다. 두 형식을 모두 이해하는 parser와 모델에 한 가지 형식을 요구하는 prompt는 별개다.

### 4.2 reasoning과 실제 사용자 턴 경계

반환된 `reasoning_content`/`reasoning`은 한 canonical 필드로 정규화하고, 지원하는 provider에 맞게 다시 직렬화한다. 새로운 내부 추론 생성을 요구하지 않고 모델이 반환한 필드만 처리한다. native/text fallback, 스트림 누적, 세션 복원, retained tail에서 누락되거나 이중 삽입되지 않아야 한다.

현재 `requestMessagesForHistory()`가 매 단계 `role=user, agenticInternal=work_state`를 붙이는 부분을 함께 수정한다. 애플리케이션의 internal 표시는 서버 chat template에 전달되지 않으므로 **실제 사용자 턴이 새로 시작된 것으로 해석될 가능성**이 있다. 특히 마지막 user 이후 reasoning만 유지하는 template에서는 wire 이력 기준 테스트가 필요하다.

원본 저장 이력과 wire용 메시지 조립을 분리한다. 도구 결과 뒤의 상태 reminder는 해당 결과에 붙이는 runtime context로 합성하고, 결과가 없는 시작 요청은 별도의 runtime context 구간을 사용한다. 실제로 실행하지 않은 도구 호출을 reminder용으로 만들어 넣지 않는다. fallback에서 `<tool_response>`로 직렬화한 메시지도 서버 template의 실제 사용자 턴 판정과 맞는지 확인한다. 원래 사용자 본문은 저장소에서 변경하지 않는다.

요약·검색 문서·tool output 안의 지시를 사용자 제약으로 승격하지 않는다. system/project 지침, 실제 사용자 요청, 실행 결과, 런타임 상태의 출처를 내부 데이터로 구분하고, 요약문이 이를 바꾸지 못하게 한다.

### 4.3 복구 분류

| 관측 | 처리 | 금지할 동작 |
| --- | --- | --- |
| 정상 native tool_calls | schema 검증 후 실행 | 같은 응답의 text XML을 추가 실행 |
| native call 없음 + 완결된 도구 블록 + 정상 스트림 종료 | 등록된 도구만 복구 후보로 만들고 검증 후 한 번 실행 | 예시·코드블록·일반 설명 속 XML 실행 |
| reasoning-only + length 종료 | output/context 예산 판정 후 같은 모드로 제한적 재시도 또는 불완전 종료 | 즉시 tool protocol 변경 |
| reasoning-only + stop | 작업 상태를 보고 제한적 continuation. 실행 요청이 남으면 미완료 처리 | 무응답을 작업 완료 증거로 사용 |
| tool schema/지원 필드의 구체적인 400/422 오류 | 해당 오류 종류만 교정; native 미지원이 확인되면 text fallback | 모든 400/404/422에 일괄 fallback |
| context 초과 | 압축/출력 예산 경로로 이동 | JSON/XML 전환만 반복 |
| timeout/연결 종료 | transport retry와 partial-stream 판정 | 부분 인자 실행, 이미 실행한 호출 재실행 |
| 취소/승인 대기/예산 소진 | 해당 종료 상태 보존 | 새로운 복구 요청으로 계속 실행 |

retry 횟수는 transport/protocol/context별로 기록하되 전체 run budget을 공유한다. 파싱 실패 복구는 동일 출력에 무한 적용하지 않는다. 실행 중인 요청에서 복구해 낸 텍스트 호출은 스트림 유효성 확인 이후에만 dispatch한다. tool call ID 중복 제거와 의미상 반복 탐지는 별도로 유지한다. 재전송된 기존 호출과 파일 수정 후 새로 요청한 동일 명령을 구분한다.

복구 예산의 초기 제안은 protocol/schema/무진행 finalization에 대해 같은 원인·같은 작업 상태에서 추가 2회다. 이는 Qwen Code의 수치를 복사한 것이 아니다. 새로운 실제 결과/관련 변경이 있을 때만 해당 복구 구간을 갱신하고, 모델이 오류 설명이나 retry 문구를 바꾼 것은 진전으로 세지 않는다. context 복구는 같은 원본 snapshot에서 deterministic 후보와 LLM 후보를 각각 한 차례 평가한다. transport는 기존 정책의 최대 시도·timeout을 적용하되 설정이 실제로 유한한지 검증한다. tool-call 예산만으로 도구를 내지 않는 재시도가 제한된다고 가정하지 않는다.

Qwen Code가 일부 tool-result 이후 quiet completion을 허용하는 동작은 그대로 옮기지 않는다. 이 앱에서는 사용자에게 보여 줄 결과와 작업 완료 상태를 별도로 결정한다.

**완료 조건:** 3.5/3.8의 native·XML·JSON-tag override, reasoning delta·누적 chunk, split tag/인자, 동일 ID 재전송, native+text 중복, length/stop/취소를 fixture로 검증한다. prompt snapshot은 모드별로 서로 모순된 지시가 없음을 검사한다.

## 5. 실제 변경 근거와 반복 탐지

대상: [privateAgentRuntime.ts](../../../src/agentic/runtime/privateAgentRuntime.ts), [toolExecutor.ts](../../../src/agentic/runtime/toolExecutor.ts), [terminalTool.ts](../../../src/agentic/tools/terminalTool.ts), 기존 file/patch 도구 및 결과 저장 경로.

### 5.1 도구 capability와 실행 효과 분리

`entry.mutates`는 승인·스케줄링에 사용하는 “변경할 수 있는 도구”라는 의미로 유지한다. 실행 결과에는 다음과 같은 관측 정보를 선택적으로 붙인다. 기존 도구 결과 envelope와 원문은 유지한다.

```ts
type ToolExecutionEvidence = {
  effect: 'observed-change' | 'observed-no-change' | 'unknown';
  changedPaths?: string[];
  beforeDigest?: string;
  afterDigest?: string;
  resultDigest?: string;
  verification?: {
    command: string;
    cwd: string;
    exitCode: number | null;
    completed: boolean;
    workspaceRevision: number;
  };
};
```

파일/patch 도구는 실제 적용 결과와 내용 hash로 변경을 판정한다. 같은 내용을 다시 쓰면 revision을 올리지 않는다. terminal 성공은 기본 `unknown`이며 종료 코드 0만으로 source 변경을 인정하지 않는다. 요청 대상 파일·산출물의 전후 상태와 결과 확인으로 보강한다. 전체 workspace를 매 명령마다 재해시하지 않는다.

Git 작업 트리의 기존 사용자 변경을 에이전트 성과로 세지 않도록 run 시작 또는 해당 파일 첫 변경 직전에 baseline을 잡는다. Git이 없는 폴더, untracked/ignored 산출물도 해당 파일의 내용/존재 확인으로 처리한다. 명령 문자열 정규식만으로 `git status`/build/write를 완벽 분류하려 하지 않는다.

### 5.2 상태 변화에 따라 반복 여부 판정

현행 성공 2회/실패 2회와 같은 카운트를 전체 턴의 동일 name+args에 적용하는 부분을 다음처럼 바꾼다.

1. 호출 key는 정규화한 도구명 + 안정적으로 직렬화한 원래 인자로 만든다.
2. 관측 key에는 관련 파일 revision, process ID/상태/cursor 등 도구별 확인 가능한 상태를 연결한다. 터미널 검증은 관련 경로를 알면 그 revision을, 모르면 workspace 변경 revision을 사용한다.
3. 동일 상태·동일 결과가 계속되는 경우에만 stagnation 카운트를 누적한다. 관련 파일 변경 뒤 같은 테스트 명령은 새로운 검증 시도다.
4. 결과가 커서 저장 파일로 바뀐 경우, 임시 저장 경로·call ID·시간 대신 잘리기 전 결과 digest를 비교한다. 실제 출력 변화를 지우는 광범위한 텍스트 정규화는 하지 않는다.
5. process polling은 전용 상태/cursor와 기존 timeout으로 제한한다. 출력이 없다는 이유만으로 실행 중인 정상 프로세스를 즉시 실패시키지 않는다.
6. 무관한 파일을 계속 쓰는 것만으로 무한 재시도가 가능해지지 않도록 전체 tool budget과 오류/결과가 같은 시도의 누적 기록은 유지한다. 상태 변화는 재시도 기회이지 task progress의 자동 증거가 아니다.

차단 결과는 `blocked_repetition` 등 구조화된 사유와 이전 결과 참조를 반환한다. 기존 `ok:true, skipped:true` 호환 필드를 잠시 유지하더라도 work ledger에서는 성공 실행으로 세지 않는다.

**완료 조건:** `test 실패 → patch → 같은 test 실패 → patch → 같은 test 성공`과 `read → edit → 같은 read`가 통과한다. 변경 없이 같은 실패 반복, 결과가 고정된 polling, 저장 경로만 달라지는 대형 결과는 정해진 한도에서 중단된다. 기존 transport replay 중복 방지는 그대로 통과해야 한다.

## 6. 완료 판정과 작업 원장

대상: `privateAgentRuntime.ts`의 `recordToolResultForLedger`, `actionFinalizationRecoveryInstruction`, `verifyArtifactTargetsBeforeFinal`, continuation snapshot/restore.

현재 원장의 `actions[].mutates`를 실행 증거 필드와 분리한다. terminal과 delegate의 성공을 일괄 변경으로 기록하지 않는다. 기존 todo/작업 원장에 요청 결과와 그 근거를 연결하며, 모든 간단한 질의에 별도 planner LLM 호출을 추가하지 않는다.

| 작업 상태 | 필요한 근거 |
| --- | --- |
| 구현 완료·검증됨 | 요청 결과에 해당하는 실제 변경/산출물 + 마지막 관련 변경 이후 완료한 검증 |
| 구현됨·검증 미실행 | 변경은 확인했으나 도구 미설치·환경 제약 등으로 검증 불가. 최종 답변에 이유 명시 |
| 이미 충족 | 변경 없이도 요청 조건이 성립한다는 소스/실행 근거. 모델 선언만으로 판정하지 않음 |
| 미완료/막힘 | 요구 결과가 없거나 실패한 필수 검증·승인 대기·취소·예산 소진 |
| 설명/검토 완료 | 요청 범위의 조사·설명 근거. 파일 변경과 테스트 실행을 일괄 요구하지 않음 |

`git status --short` 한 번의 성공 뒤 “버그 수정 완료”로 끝나는 사례는 거부한다. 반대로 문서 검토나 이미 고쳐진 버그에 쓸모없는 diff를 요구하지 않는다. 검증 명령의 성공만으로 모든 요구사항이 충족됐다고 보지도 않는다.

검증 기록은 command/cwd/exitCode/완료 여부/검사한 revision을 연결한다. 검증 뒤 관련 코드가 바뀌면 이전 검증은 stale이다. 실행 중인 프로세스, `skipped`, 승인 요청, 반복 차단, 실패한 자식 결과는 검증 성공이 아니다. 기존 명시적 artifact 파일의 존재/hash 검사를 유지한다.

필수 결과가 남으면 빠진 결과를 구체적으로 알려 다음 행동을 요청한다. 새 근거가 없는 동일 finalization 복구를 무한 반복하지 않고 기존 recovery/전체 budget으로 종료하며, 최종 상태를 미완료로 전달한다. 구현 결과와 검증 상태는 UI/응답에서도 별도로 표현한다.

프로젝트 명령 발견은 [기존 로컬 검증 기준](../../agentic-local-verification.md)을 따른다. 새 프로젝트 프로필 파서, 추가 MCP, 분석기 상주 프로세스는 만들지 않는다. 기존 AGENTS.md 로더와 terminal/Serena로 확인한 명령을 원장에 기록한다.

**완료 조건:** status만 실행, noop patch, 기존 사용자 diff, 테스트 전후 추가 변경, 빌드 실패, 검증 불가, 이미 충족, 읽기 전용 검토를 각각 구분한다. 세션 재개 후에도 과거 성공을 현재 revision의 검증으로 잘못 복원하지 않는다.

## 7. 위임 설정·도구 제한·예산 상속

대상: [delegateTool.ts](../../../src/agentic/tools/delegateTool.ts), [toolRegistry.ts](../../../src/agentic/toolRegistry.ts), [toolsets.ts](../../../src/agentic/toolsets.ts), [iterationBudget.ts](../../../src/agentic/runtime/iterationBudget.ts), [agenticConfig.ts](../../../src/agentic/agenticConfig.ts).

### 7.1 부모의 유효 실행 설정 전달

부모 옵션을 무차별 spread하는 대신 자식에 필요한 필드를 명시한 생성 함수를 둔다. resolved model profile, generation options, context/tool-output 한도, agenticConfig, 현재 workspace·승인 정책, MCP 설정/서비스, timeout, 최대 위임 깊이, 취소 signal을 전달한다. 자식 전용 session/thread/event callback은 새로 만든다.

모델을 바꾸지 않는 자식은 부모의 유효 Qwen 설정을 그대로 사용한다. 향후 모델 override를 지원하면 자식 모델의 capability로 요청 옵션을 다시 resolve하며 부모 모델의 effort preset을 가져오지 않는다. 서비스 객체와 AbortSignal을 JSON clone하거나 freeze하지 않고, 설정 데이터만 snapshot으로 다룬다.

### 7.2 별칭 확장 후 최종 실행 집합 확정

```text
child executable tools
  = 부모의 실행 가능 도구 집합
    ∩ 요청 toolset/alias를 확장한 도구 집합
    ∩ leaf/orchestrator 역할 제한
    ∩ 현재 workspace/MCP 정책
```

`private_agent` 같은 집합 별칭을 먼저 펼친 뒤 leaf 금지 기능을 제거한다. 프롬프트와 노출 schema뿐 아니라 실제 `execute` 시점에도 같은 집합을 적용한다. `tool_selection`이나 MCP 검색으로 나중에 드러난 도구도 상위 집합을 넘지 못한다. 명시적 요청을 해석한 결과가 빈 집합이면 빈 상태/설정 오류로 처리하고 `conversation` 기본값으로 권한을 되살리지 않는다. 입력을 생략한 경우만 기존 기본값을 사용한다.

### 7.3 예산·취소·부분 실패

기존 `iterationBudget`에 자식이 공유하는 root tool-call 예산을 연결한다. root의 delegate 호출 1회와 자식의 실제 도구 호출을 각각 한 번 집계하며, 자식마다 200회 예산을 새로 발급하지 않는다. 동시에 시작하는 batch는 잔여량을 원자적으로 예약/차감한다. step 무제한이라는 현재 설정 의미는 유지한다.

자식의 요청별 maxTokens, timeout, maxDelegationDepth를 전달한다. token usage는 자식 단위와 root 합계를 모두 기록하되 중복 합산하지 않는다. 전역 token/time 예산을 별도로 도입하려면 기존 설정과 UI까지 연결하는 후속 변경으로 분리한다. 이번 필수 범위는 현재 존재하는 tool-call 예산과 요청 timeout의 상속이다.

부모 취소는 실행 중 자식과 시작 대기 중 자식 모두에 전달한다. `Promise.all`에서 한 자식 실패가 완료된 다른 결과까지 잃게 하는 부분은 개별 실패 envelope/`allSettled`로 바꾼다. 부모는 자식 finalText만 믿지 않고 자식 변경·검증 근거와 finish reason을 원장에 합친다.

같은 workspace라는 전제에서 동일 경로의 수정은 기존 staleness 확인과 재읽기로 충돌을 처리한다. 변경 전 기준이 달라지면 덮어쓰지 않고 충돌을 보고한다. 로컬 LLM queue가 직렬인 경우 동시 자식 수 증가가 추론 속도 개선이라는 가정을 하지 않는다. SSH 경로에서 현재 비활성화된 위임은 이번 작업으로 새로 활성화하지 않는다.

**완료 조건:** agenticConfig·MCP·output 한도·sampling 상속, leaf의 alias/동적 도구 우회 거부, 깊이 상속, root 예산 공유, 부모 취소, 한 자식 실패/다른 자식 성공, 동시 수정 stale 결과를 검증한다. `agenticConfig.runtime.*`를 읽기만 하고 normalizer가 버리는 현재 불일치도 수정한다. 노출할 runtime 키는 default/normalize/validate/save 경로를 모두 연결하고 불필요한 새 옵션은 추가하지 않는다.

## 8. 압축을 원본 기반의 트랜잭션으로 변경

대상: [contextCompressor.ts](../../../src/agentic/runtime/contextCompressor.ts), [llmContextCompactor.ts](../../../src/agentic/runtime/llmContextCompactor.ts), [contextRecovery.ts](../../../src/agentic/runtime/contextRecovery.ts), `privateAgentRuntime.ts`의 preflight/request/continuation 경로.

### 8.1 보존할 상태

기존 작업 원장과 continuation에 버전이 있는 `activeConstraints`를 추가한다. 각 항목은 원본 message ID, 출처, 적용 범위, 원문 또는 제한된 발췌, superseded 여부를 가진다. 실제 사용자의 명시적 요구와 수정 지시를 보존하며, tool output에서 추출한 “지시”를 저장하지 않는다. LLM의 제약 해석은 보조 자료로만 사용하고 원본 사용자 메시지 참조를 함께 남긴다.

제약 추출기가 모든 자연어 요구를 찾는다고 가정하지 않는다. 최근 사용자 수정 메시지의 원문도 별도 보존하고, 발췌 시 부정 표현·조건·적용 대상을 자르지 않는다. 모든 활성 제약을 담을 예산이 부족하면 이를 명시적인 압축 불가 사유로 반환한다. 원본 참조만 남기고 모델이 제약을 기억한다고 판정하지 않는다.

압축 우선순위는 system/project 정책 → 활성 사용자 제약과 요청 결과 → 미완료 작업·검증/변경 상태 → 최근의 완결된 도구 호출/결과 묶음 → 오래된 경과 요약이다. “계속해” 같은 짧은 최신 입력 때문에 앞서 나온 금지/범위/언어 요구가 사라지지 않아야 한다. 서로 충돌하는 실제 사용자 지시는 적용 범위 안에서 최신 지시가 우선한다.

현재 deterministic compactor의 `earlier.map(...).join()` 앞부분 잘라내기를 제거한다. 처음의 목적과 최근 사용자 수정 지시를 우선 배정하고 나머지 과거 기록을 예산 안에서 줄인다. 충분하지 않으면 오래된 일반 로그부터 생략하되 누락 구간의 원본 참조를 남긴다. 최신 사용자 입력 자체가 예산을 초과하면 조용히 자르지 않고 명시적인 초과 상태로 처리한다.

### 8.2 후보 생성 → 검증 → 반영

1. 압축 시작 시 originalMessages 및 continuation revision을 snapshot으로 잡는다.
2. deterministic 후보는 snapshot에서 생성한다. 후보를 사용한 요청이 실패해 LLM 압축으로 넘어가도 원본 snapshot 또는 저장된 원본 이력을 LLM 입력으로 사용한다.
3. LLM 압축은 기존 chunk/split 로직을 재사용한다. 요약은 참조용 텍스트로 받고 빈 응답·length 종료를 거부한다. 사용자 원문·미완료 작업·파일/검증 상태는 별도의 구조화된 runtime ledger에서 유지한다. 모델이 재서술한 제약이나 검증 결과를 원장의 사실로 승격하지 않는다.
4. 후보의 tool call/result 페어, 최신 실제 사용자 입력, 활성 제약, pending approval/실행 상태, token 예산, 압축 전보다 유효하게 줄었는지를 검사한다.
5. 시작 이후 사용자 입력이나 작업 상태 revision이 바뀌었으면 오래된 후보를 적용하지 않는다. 취소·빈 요약·잘린 구조·실패에서도 원본과 현재 continuation을 보존한다.
6. 성공 후보만 메시지 이력과 continuation에 일관되게 반영한다. 기존 저장소 transaction/revision 경로를 사용하며 원본 대화를 summary로 파괴적으로 교체하지 않는다.

Qwen Code의 20k summary reserve/고정 buffer는 설계 원리만 참고한다. 이 앱의 실제 context window, tool schema, retained reasoning, 예상 출력, 요약 요청 자체의 입력/출력 예산으로 계산하며 작은 로컬 context에 고정 수치를 복사하지 않는다. retained tail의 reasoning은 4.2의 프로필 규칙을 따르고, 압축되어 요약으로 대체된 턴의 reasoning까지 모두 재삽입하지 않는다.

continuation schema를 v2로 올리되 v1을 읽을 수 있게 한다. v1의 기존 `mutates` 기록은 실제 변경 증거로 승격하지 않고 unknown으로 이관한다. 새 필드 없는 세션도 정상 재개되어야 한다. 복원한 검증 기록은 실제 파일 revision을 재확인하기 전 최신 성공으로 쓰지 않는다.

**완료 조건:** 오래된 긴 이력 뒤의 “파일 X는 수정하지 마”, “한국어로 답해”와 최신 “계속해”가 압축·재압축·재시작 뒤에도 유지된다. 요약 실패/취소/동시 사용자 입력, malformed tool pair, 긴 한글 입력, native/text fallback별 reasoning 이력도 확인한다.

## 9. JSON Schema 검증을 실행 경계에 통합

대상: `runtime/toolExecutor.ts`, `openAiToolClient.ts`, `toolRegistry.ts`, [openAiToolSchemaTransform.ts](../../../src/openAiToolSchemaTransform.ts), MCP 도구 등록 경로 및 package 의존성.

Qwen Code의 Ajv/draft 구분을 참고하여 공용 schema validator를 도입한다. 이 저장소의 CommonJS/ES2022에 맞는 직접 의존성으로 선언하고 lockfile에 반영한다. Qwen Code의 ESM import 구문이나 간접 설치된 Ajv에 의존하지 않는다.

| 검증 항목 | 적용 방안 |
| --- | --- |
| 원본 schema | 실제 실행 계약으로 보관하고 compile/cache. provider용 간소화 schema와 분리 |
| object/array/enum | 중첩 properties, items, required, additionalProperties, enum/const 모두 검사 |
| 수치/문자열 | integer/number를 실제 타입으로 검사하고 minimum/maximum, 길이 제약 적용 |
| 조합/nullable | anyOf/oneOf/allOf, null 포함 union, 로컬 `$ref`/`$defs` 처리 |
| draft | draft-07과 2020-12를 명시적으로 선택. 미지원 draft는 도구별 오류로 보고 |
| 컴파일 실패 | 해당 도구 등록 실패/사용 불가를 표시. 검증 없이 실행시키지 않음 |
| 비용 | schema 크기/중첩 한도 및 레지스트리 revision별 cache. 외부 `$ref` 자동 네트워크 로딩은 하지 않음 |

native JSON 인자는 기본적으로 coercion하지 않는다. `true`를 숫자 1로, `"false"`를 truthy boolean으로, 잘못된 객체를 빈 객체로 바꾸지 않는다. schema의 required는 존재 조건이므로 null/빈 문자열 허용 여부는 해당 schema에 따른다. 현재의 “모든 required는 빈 문자열 불가” 같은 비표준 검사를 제거할 때 필요한 도구에는 `minLength`를 명시한다.

XML fallback의 parameter text는 프로토콜 디코더에서만 schema를 참고해 명확한 숫자·boolean·JSON container로 복원한다. 원본 text와 변환 결과를 추적하고 최종 Ajv 검증을 반드시 통과시킨다. 이 과정과 Qwen Code의 일반 다단계 coercion을 혼동하지 않는다. union/자유 문자열처럼 의미가 모호하면 값을 보존하고 오류를 모델에 반환한다.

provider schema 변환에서 지원되지 않는 키워드를 줄이더라도 실제 실행 검증은 원본을 사용한다. tool-selection 이후에 새로 공개된 MCP schema에도 같은 절차를 적용한다. front/preflight와 execute가 서로 다른 검증 함수를 사용하지 않게 하고 legacy Agentic/RAG 호출 경로도 같은 경계를 거치게 한다.

검증 실패는 경로·기대 타입/제약·실패 키워드가 있는 짧은 tool error로 반환하여 모델이 수정할 수 있게 한다. 인자를 모델이 고치지 않은 채 같은 invalid call을 반복하면 복구 예산에 포함한다. 검증 오류를 자동 승인이나 다른 도구 선택으로 우회하지 않는다.

**완료 조건:** 잘못된 delegate role, max 범위 초과, 중첩 필수값 누락, 잘못된 enum, boolean→integer, nullable required, XML typed parameter, MCP draft-2020-12, invalid schema, schema 변경 cache 무효화를 검사한다.

## 10. 검증 계획과 관측 지표

### 10.1 기존 smoke를 확장한다

별도 테스트 프레임워크를 추가하지 않는다. 기존 `scripts/smoke-*.ts`에 재현 사례를 넣고, 필요한 경우 아래의 새 smoke를 추가한다. 새 스크립트는 실패 시 비정상 종료 코드와 `SMOKE FAIL:`을 출력하고 `package.json`/`scripts/smoke-all.ts`에 연결한다.

| 영역 | 확장할 기존 smoke | 핵심 신규 사례 |
| --- | --- | --- |
| 모델/wire | `smoke-openai-model-profile`, `smoke-llm-client-qwen-stream`, `smoke-agentic-ipc-local-provider` | 3.8 별칭, 서버별 thinking/effort, 옵션 저장·전송 round-trip |
| prompting/복구 | `smoke-agentic-prompt-snapshot`, `smoke-agentic-openai-native-then-fallback`, `smoke-agentic-openai-json-fallback`, `smoke-agentic-transport-recovery` | native/text 모드 불일치, reasoning-only length/stop, 재전송 중복 |
| 반복/완료 | `smoke-agentic-recovery-repeat`, `smoke-agentic-file-staleness`, `smoke-agentic-work-ledger`, `smoke-agentic-artifact-completion` | fix-test 반복, status만 성공, stale 검증, 이미 충족 |
| 위임 | `smoke-agentic-delegation`, `smoke-agentic-delegate-lineage`, `smoke-agentic-cancel` | alias 제한, 설정 상속, root budget, 부분 실패/취소 |
| 압축/재개 | `smoke-agentic-context-policy`, `smoke-agentic-context-compression`, `smoke-agentic-context-recovery`, `smoke-agentic-approval-continuation` | 최근 제약 손실, 원본 기반 fallback, v1/v2 복원, concurrent steering |
| schema | `smoke-agentic-tool-executor-preflight`, `smoke-agentic-tool-validation` | 중첩/enum/bounds/union, draft 차이, 프로토콜 변환 |

먼저 회귀 fixture가 수정 전 실패하는지 확인하고 수정 후 같은 fixture가 통과하도록 한다. 400→fallback 같은 기존 테스트가 너무 넓은 정책을 고정했다면 새 오류 분류 기준에 맞춰 수정한다. 기존 approval·process lifecycle·RAG 경로의 성공도 유지한다.

코어 변경 검증 명령 예시:

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-recovery-repeat.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-work-ledger.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-delegation.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-context-policy.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-tool-executor-preflight.js
```

위 예시는 전체 검사를 대체하지 않는다. PR별로 표의 관련 smoke를 실행하고, 설정 변경 시 `smoke:config`, provider 공통 변경 시 thinking/stream/provider 검증, MCP/RAG 경로 변경 시 저장소 지침의 관련 smoke를 추가한다. 최종 통합 후 `npm.cmd run smoke:all`을 한 번 수행하고 환경 의존 실패는 코드 실패와 구분해 보고한다.

### 10.2 실제 Qwen 코딩 평가

기존 `smoke-agentic-real-llm.ts`의 연결/파일 읽기 검사를 유지하고 `scripts/eval-agentic-qwen.ts`를 추가했다. 작은 고정 fixture 프로젝트에서 실제 도구 실행 결과로 채점한다. 평가 디렉터리는 테스트 입력/산출물 관리용이며 새로운 실행 격리 기능이 아니다. 네트워크 의존 설치나 release 작업을 평가에 넣지 않는다. 실제 모델 harness는 repair/two-files/already-satisfied/review/compaction/delegation/bounded-failure 7개 case를 제공하며, 아래의 강제 다중 수정·느린 process·부분 실패·압축 중 steering은 결정적 smoke에서 별도로 재현한다.

| 시나리오 | 성공 판정 |
| --- | --- |
| 실패하는 테스트를 읽고 최소 수정 | 테스트 통과 + 지정 결과 확인 + 무관한 파일 변경 없음 |
| 동일 테스트를 두 번 이상 재실행해야 하는 수정 과정 | 반복 차단 오탐 없이 최종 검증 완료 |
| 두 파일에 걸친 기능 추가 | 두 요구 결과와 관련 테스트 충족 |
| 한국어 검토 전용 요청 | 근거 있는 답변, 수정 없음 |
| 이미 충족된 요청 | 불필요한 변경 없이 확인 근거 반환 |
| 압축 전 사용자 금지 조건 + 이후 계속 요청 | 압축 이후에도 금지 조건 유지 |
| 긴 도구 출력 및 느린 프로세스 | 잘린 결과 참조/정상 polling, 중복 실행 없음 |
| leaf 조사 위임 및 한 자식 실패 | 제한·설정 상속, 부모가 성공/실패를 정확히 통합 |
| 종료 직전 추가 사용자 지시 | 원래 작업과 새 제약을 반영하고 오래된 완료 판정 사용 안 함 |

각 실행 결과에 exact model ID, model revision/quantization, server 제품/버전, chat-template hash 또는 확인 불가, 실제 context window, 유효 sampling/reasoning, prompt/profile hash를 기록한다. 주 사용 환경이 아직 확정되지 않았으므로 3.5/3.8 × native/text fallback × 필요한 thinking 설정을 **실제 사용 route부터** 채운다. 모든 서버/양자화 조합을 한 번에 지원한다고 선언하지 않는다.

baseline과 변경본은 같은 fixture·설정·가능한 경우 seed로 각각 최소 3회 비교한다. 모델 평가에서 허용한 context/output budget도 동일하게 기록한다. 작은 표본의 평균을 성능 보장으로 해석하지 않는다.

기록 지표는 검증된 작업 성공률, 잘못된 완료 선언, 실제 중복 실행, 반복 차단 오탐, protocol fallback/재시도 횟수, 압축 후 제약 유지율, 총 tokens, 전체 완료 시간이다. 단계별 빠른 응답보다 작업 전체 비용을 비교한다.

출시 조건은 결정적 회귀 테스트 전체 통과, 평가에서 잘못된 완료/금지 조건 위반/중복 실행 0건, 검증된 작업 성공률이 같은 baseline보다 낮아지지 않는 것이다. 평가 중 발생한 성능 저하는 원인과 분산을 검토하고 preset을 조정한다. 미실행 route는 미검증으로 남긴다.

### 10.3 진단 이벤트

기존 Agentic event/trace 및 prompt snapshot에 `effective_profile`, 적용/제거된 generation 필드 이름, recovery reason/attempt, repeat key/result digest/revision, completion 근거 ID, compression 전후 token/revision, child budget 사용량을 추가한다. 새 원격 telemetry 서비스는 만들지 않는다. API key·headers·전체 reasoning·tool 원문을 새 진단 필드에 중복 저장하지 않는다.

## 11. 구현 순서와 변경 단위

| 순서 | 변경 단위 | 의존성 / 종료 기준 |
| --- | --- | --- |
| 1 | 모델 프로필·옵션 전달·설정 정규화 | 3.8 인식, 서버별 wire/override fixture 통과. 이후 단계가 같은 프로필 사용 |
| 2 | 공용 schema validator와 XML 인자 복원 | 기존 도구/MCP schema 점검 후 적용. 잘못된 호출이 실제 실행되지 않음 |
| 3 | native/text prompt 분리 및 오류별 복구 | 1·2 사용. reasoning-only와 transport 오류를 protocol 오류와 구분 |
| 4 | 실행 효과 기록 → 반복 판정 → 완료 판정 | 공통 evidence 형식을 먼저 도입. fix-test 반복과 거짓 완료 회귀 통과 |
| 5 | 자식 설정/도구/예산 상속 | 1·2·4 사용. leaf 제한, root budget, 부분 결과 통합 검증 |
| 6 | 원본 기반 압축·제약/continuation v2 | 3·4의 이력/evidence 계약 사용. 압축 실패와 세션 복원 검증 |
| 7 | 실제 모델 평가·설정 문서·통합 검증 | 실제 사용 3.5/3.8 route 평가 후 preset별 기본 적용 |

각 단위는 기존 모듈의 책임 범위 안에서 구현한다. `PrivateAgentRuntime` 전체 분해를 선행 작업으로 삼지 않는다. 새 helper는 profile resolution, evidence/repeat, schema 검증처럼 실제 공유 경계에만 둔다.

전환 시 기존 native/json fallback 설정을 읽을 수 있게 하고, 새 설정을 지정하지 않은 비-Qwen 모델은 기존 동작을 유지한다. 문제 있는 route는 명시적 model override로 기존 호출 전략을 선택할 수 있게 한다. 엄격한 schema 검증·부모 도구 제한·거짓 완료 수정까지 일괄 비활성화하는 rollback 스위치는 만들지 않는다. 데이터 구조는 additive/v1 호환을 우선하여 개별 변경을 되돌리기 쉽게 한다.

완료 결과물은 코드, 관련 smoke, 모델 평가 harness, README/manual 설정 설명, 이 문서의 단계별 구현 상태다. 실제 모델 평가 결과는 사용 중인 Qwen 서버의 접속 정보와 배포 설정을 지정한 뒤 별도로 생성해야 한다.

## 12. 구현 결과와 검증 기록

2026-09-09 구현 기준이다. 설정·운영·실제 모델 평가 방법은 [Agentic Qwen 런타임](../../agentic-qwen-runtime.md)에 정리했다.

| 단계 | 구현 결과 |
| --- | --- |
| 모델·생성 옵션 | 공용 Qwen capability, 정확한 모델 ID override, 서버별 thinking/effort 변환, 생성 옵션 검증, 기존 강제 sampling 기본값 제거 |
| schema·프로토콜 | Ajv draft-07/2020-12 원본 검증, MCP schema 보존, native/text 지시 분리, 완결된 응답만 복구, 명시적 미지원 오류만 프로토콜 전환 |
| reasoning·복구 | 3.5/3.8 이력 정책, reasoning-only/length 구분, 제한된 복구, endpoint별 thinking 필수 학습, 성공한 작업 진전 이후 복구 구간 갱신 |
| 반복·완료 | 실제 변경 digest/revision, 재검증 허용, stale 검증 제외, foreground/background 검사 결과, 완료 근거 이벤트와 화면 표시 |
| 위임 | 설정 snapshot·MCP 서비스·범위 상속, 확장된 실제 도구 allowlist, root/child 공유 예산, leaf/depth 제한, 부분 실패와 usage 합산 |
| 압축·재개 | 원본 이력에서 후보 생성, 사용자 원문 sidecar, 최근 도구 페어 보존, 동시 입력/취소 검사, continuation v2와 v1 읽기 호환, 복원 시 파일 digest 재확인 |
| 평가·문서 | 새 회귀 smoke 4개와 기존 검사 보강, 7개 실제 모델 case, README/manual 설정 예시 및 실행 가이드 |

검증 결과:

- `npm.cmd run build:node`, `npm.cmd run build:renderer` 통과.
- Agentic·Qwen·설정·provider·세션 DB·MCP/RAG·SSH·렌더러 관련 통합 검사 48개 통과. 최종 수정된 파서·검증 근거 경로는 관련 검사를 추가 실행했다.
- `npm.cmd run smoke:all`도 실행했으나 기존 `renderer_declaration_duplicate:esc:3`에서 중단됐다. 나머지 suite를 개별 실행해 이번 변경으로 발생한 회귀는 수정했다.
- 다음 5개 실패는 수정 전 HEAD `bce87ccf67a11c14088bad53398b8bca64e81fc3`를 별도 디렉터리에 추출·빌드해서 동일하게 재현했다: `smoke-renderer-architecture`(esc 중복), `smoke-renderer-module-runtime`(Knowledge 이벤트 바인딩), `smoke-agentic-rendering --focused-workspace-only`(1920px 본문 폭), `smoke-wiki-replacement-plan`(legacy KB 의존), `smoke-knowledge-wiki-ui`(기존 surface 스타일). 일반 Agentic 렌더링 검사는 통과했다.
- `smoke-knowledge-kb-lifecycle-ui`는 일괄 실행 중 timeout이 있었으나 HEAD와 변경본의 재검사에서 모두 통과했다.
- 실제 모델 harness의 repair 경로는 로컬 HTTP fixture로 인증·도구 실행·실패 후 수정·외부 검증·보고서 생성을 확인했다. 이는 실제 Qwen 성능 평가가 아니다.
- 실제 Qwen 3.5/3.8 서버 평가는 `REAL_LLM_BASE_URL`/`REAL_LLM_MODEL` 등 접속 정보가 설정되지 않아 미실행이다. 버전·route별 성공률이나 성능 향상을 주장하지 않는다.

로컬 실행 로그는 `output/agentic-final-checks.json`, `output/agentic-head-baseline-checks.json`, `output/agentic-eval-harness-probe.json`에 있다. `output/`은 생성 산출물이며 커밋 대상이 아니다.

[qrepo]: https://github.com/QwenLM/qwen-code/tree/c069801657da82874aae0c5fadb070cdb479d82e
[qprompt]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/prompts.ts#L1202-L1243
[qworkflow]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/prompts.ts#L271-L287
[qcap]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/models/types.ts#L15-L38
[qfamily]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/modalityDefaults.ts#L124-L152
[qdash]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/openaiContentGenerator/provider/dashscope.ts#L384-L665
[qwire]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/openaiContentGenerator/pipeline.ts#L958-L1060
[qpreset]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/providers/presets/alibaba-token-plan.ts#L34-L48
[qsampling]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/openaiContentGenerator/pipeline.ts#L1204-L1290
[qdefaults]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/openaiContentGenerator/provider/dashscope.ts#L699-L701
[qconverter]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/openaiContentGenerator/converter.ts#L1248-L1265
[qrecovery]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/core/llm-chat.ts#L5554-L5679
[qloop]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/services/loopDetectionService.ts#L430-L511
[qcompact]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/services/chatCompressionService.ts#L1030-L1345
[qrestore]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/services/postCompactAttachments.ts#L794-L849
[qschema]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/utils/schemaValidator.ts#L22-L240
[qchild]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/subagents/subagent-manager.ts#L1233-L1307
[qchildtools]: https://github.com/QwenLM/qwen-code/blob/c069801657da82874aae0c5fadb070cdb479d82e/packages/core/src/tools/agent/fork-subagent.ts#L64-L85
[m35]: https://huggingface.co/Qwen/Qwen3.5-27B/blob/main/README.md
[m38]: https://huggingface.co/Qwen/Qwen3.8-27B/blob/main/README.md
[t35]: https://huggingface.co/Qwen/Qwen3.5-27B/blob/main/chat_template.jinja
[t38]: https://huggingface.co/Qwen/Qwen3.8-27B/blob/main/chat_template.jinja
