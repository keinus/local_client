# Agentic Qwen 런타임

Qwen Code `c069801657da82874aae0c5fadb070cdb479d82e`의 모델 capability, provider adapter, reasoning 보존, 텍스트 도구 복구 방식을 참고했다. 공개 가중치 3.8-27B의 effort는 공식 모델 카드로 별도 확인했다. 출처와 설계 판단은 [구현 계획](superpowers/plans/2026-09-09-agentic-qwen-runtime-hardening.md)에 있다. 실행 격리 기능은 추가하지 않았다.

## 모델과 서버 설정

기존 설정 파일의 `upstream.modelOverrides`에 **실제 서버가 받는 모델 ID**를 키로 사용한다. 아래 generation 값은 설정 방법을 보여 주는 예이며 자동으로 적용되는 공통 기본값이 아니다.

```json
{
  "upstream": {
    "modelOverrides": {
      "my-qwen-38": {
        "qwen": {
          "familyVariant": "qwen3.8-open",
          "serverKind": "chat-template",
          "toolTextFormat": "qwen-coder"
        },
        "defaultExtraBody": {
          "reasoning_effort": "medium",
          "chat_template_kwargs": { "preserve_thinking": true },
          "top_p": 0.95,
          "top_k": 20
        }
      }
    }
  },
  "agentic": {
    "runtime": {
      "maxToolCalls": 200,
      "maxParallelToolCalls": 4,
      "maxRepeatedRecoveryReason": 3,
      "maxDelegationDepth": 1,
      "maxConcurrentChildren": 3
    }
  }
}
```

| 설정 | 허용값 |
| --- | --- |
| `qwen.familyVariant` | `qwen3.5`, `qwen3.8-open`, `qwen3.8-max`, `qwen-coder`, `qwen-other` |
| `qwen.serverKind` | `chat-template` (vLLM/SGLang 등), `dashscope`, `ollama`, `unknown` |
| `qwen.toolTextFormat` | `qwen-coder` (function/parameter XML), `qwen-json` (JSON-tag) |
| `qwen.reasoning.mode` | `toggle`, `effort`, `unknown` |
| `qwen.reasoning.canDisable` | `true`, `false`, `"unknown"` |
| `qwen.reasoning.historyPolicy` | `all`, `current-user-turn`, `unknown` |
| `qwen.reasoning.supportedEfforts` | 확인한 effort 문자열 배열 |

3.5는 `chat_template_kwargs.enable_thinking`, 공개 3.8-27B는 `reasoning_effort: low/medium/xhigh`와 template kwargs를 사용한다. DashScope 3.8-max의 `high`를 공개 27B에 보내면 호출 전에 오류를 반환한다. mandatory thinking은 명시한 capability 또는 서버의 구체적인 오류를 통해 확인하며, 모든 3.8 모델에 적용하지 않는다. LM Studio/Open WebUI 같은 gateway 이름만으로 종단 서버 규약을 확정하지 않는다.

요청별 생성 옵션 → 모델 override → 서버 기본값 순으로 적용한다. Agentic provider 요청은 temperature, top_p, top_k, min_p, presence_penalty, frequency_penalty, repetition_penalty, stop, reasoning_effort 및 지원 thinking 필드만 전달한다. `extraBody`로 model/messages/tools/인증/출력 예산을 덮어쓸 수 없다. 충돌하는 명시 thinking 옵션은 오류로 반환한다. 미확인 route는 사용자가 보낸 필드를 보존하고, 자동 thinking 비활성화 적용 여부를 경고로 남긴다.

thinking 필수 오류의 학습은 endpoint + 정확한 모델 ID + Qwen capability/기본 옵션 조합별로 15분간 최대 128개 보관한다. 구체적인 400/422 오류에만 한 번 재시도하며 성공한 경우에만 학습한다. 설정이나 endpoint가 바뀌면 다른 키를 사용한다. 진단은 `model_step.output.warnings`에서 확인한다.

## 실행과 완료 판정

native 요청에는 텍스트 도구 문법을 강제하지 않는다. native 호출이 없고 정상 종료한 응답 전체가 완결된 도구 블록인 경우만 텍스트 호출을 복구한다. 코드 예시·설명 속 태그·length 종료·중단된 스트림은 실행하지 않는다. native 미지원이 명시된 400/422만 형식을 전환하며, 일반 400/504/전송 중단은 각각 입력 오류 또는 동일 형식의 통신 복구 경로로 처리한다.

`Invalid EOF state` / `HPE_INVALID_EOF_STATE`는 HTTP 응답이 정상적으로 끝나기 전에 연결이 닫힌 경우다. 원문 오류와 중첩 `cause`를 같은 연결 중단으로 판정하고, 현재 도구 호출 형식을 유지하며 설정된 재시도 한도(기본 3회) 안에서 재시도한다. 파일 내용 수신 중 끊긴 호출은 실행하지 않으며, 종료 신호와 완전한 도구 인자를 이미 받은 경우에는 HTTP 종료 오류가 있어도 완료된 호출을 보존한다. 오류 원문과 수집 가능한 `cause`는 `runtime_retry` 이벤트에 남는다. 반복되는 연결 중단의 원인은 추론 서버·게이트웨이 로그와 해당 요청의 경과 시간을 대조해 확인한다.

Qwen 스트림에서 완성된 도구 인자 뒤에 오는 빈 인자·메타데이터 조각은 기존 호출의 후속 조각으로 처리한다. 이를 새 미완성 호출로 등록하면 실제 인자가 완성됐어도 EOF 복구가 거부될 수 있다. 서버가 호출 번호를 재사용할 때도 후속 조각을 해당 호출 ID에 연결하며, 파일 내용 문자열 내부의 공백과 이스케이프는 보존한다. 실제 새 호출의 인자가 누락된 경우에는 완료로 처리하지 않는다.

실행 전에 원본 JSON Schema를 Ajv로 검사한다. draft-07과 2020-12, 중첩 객체, enum, bounds, nullable, 로컬 `$ref`를 지원하며, coercion·기본값 삽입·추가 속성 제거를 하지 않는다. 컴파일 실패·지원하지 않는 draft/keyword·외부 `$ref`가 있으면 도구를 비활성화하고 사유를 반환한다.

파일 도구의 실제 변경과 관측한 파일 digest를 작업 원장에 기록한다. 같은 테스트도 변경 이후 다시 허용하며, 상태와 결과가 같을 때만 반복 제한을 적용한다. terminal 성공이나 delegate의 답변만으로 파일 변경을 인정하지 않는다. 검증은 command/cwd/exitCode/완료 여부/검사 revision을 연결한다. 자식 결과는 파일 digest가 현재 내용과 일치하는 경우만 변경·검증 근거로 합친다.

백그라운드 검증은 이 실행에서 시작한 process의 `wait`/`get` 결과가 실제 종료됐을 때만 수집한다. 시작 이후 관측한 파일이 바뀌면 그 검증은 현재 revision의 근거가 되지 않는다. 임의 inline 코드나 shell chain의 마지막 exit code를 프로젝트 검증으로 간주하지 않는다. 실제 파일 변화나 새로운 성공 관측은 복구 구간을 갱신하고, todo·중간 안내만으로는 복구 한도를 초기화하지 않는다.

관측 범위는 정책상 읽을 수 있는 파일 최대 128개, 파일당 4 MiB다. 임의 shell/MCP 부작용이나 관측하지 않은 파일 변경을 완전히 감지하는 기능은 아니다. 검증 명령 인식도 일반적인 build/test/lint/smoke 실행 형태를 사용하므로 사용자 정의 검증 명령은 미검증으로 남을 수 있다. 이런 경우 성공을 추정하지 않고 최종 답변에 검증 한계를 명시한다. 실제 요구 충족 여부는 평가 fixture와 사용자의 diff 검토로 추가 확인한다.

도구 호출 예산은 root와 자식 전체에 적용되고 batch 시작 전에 차감한다. leaf는 별칭을 확장한 뒤 delegation/clarify/code_execution/memory를 제거하며 실제 실행 시 부모 도구 집합과 교집합을 검사한다. 명시적 빈 도구 집합은 빈 상태로 유지한다. 기존 workspace·승인·MCP 범위·timeout·생성 설정을 상속하며, SSH 위임은 기존처럼 제공하지 않는다.

continuation v2는 실제 사용자 요청 원문과 출처를 별도로 보존한다. 요약/tool output에서 사용자 제약을 추출하지 않는다. 누락된 사용자 원문을 복원하는 공간이 64,000자를 넘으면 `agentic_constraints_exceed_context`로 멈춘다. 최신 사용자 요청이 압축 후보 예산보다 크면 후보를 거부하고 원문을 유지한다. 압축 중 새 입력이 도착하거나 취소되면 오래된 후보를 반영하지 않는다. v1 세션도 읽을 수 있지만 저장되지 않은 과거 제약은 추정해서 복원하지 않으며, 이전 검증은 stale로 처리한다. v2의 변경 근거도 저장된 digest가 현재 파일과 일치하는지 다시 확인한다. 내부 tool-result 표식은 기존 DB 컬럼의 버전 있는 JSON envelope에 저장하므로 DB 스키마 변경 없이 복원한다.

usage는 provider가 보고한 값만 합산한다. 부모 결과의 `usage`와 `private_runtime_done.output.usage`에 자식·요약·복구 요청의 수집 가능한 사용량을 포함하며, 모델이 보고하지 않은 사용량은 추정하지 않는다. 세션별 DB usage는 해당 세션의 모델 호출 값으로 유지해 lineage 합산 시 중복 계산하지 않는다.

## 검증과 실제 모델 평가

오프라인 회귀 검사:

```powershell
npm.cmd run smoke:agentic:qwen-profile
npm.cmd run smoke:agentic:qwen-contract
npm.cmd run smoke:agentic:execution-evidence
npm.cmd run smoke:agentic:delegation-contract
```

실제 모델 코딩 평가:

```powershell
$env:REAL_LLM_BASE_URL = 'http://localhost:8000/v1/chat/completions'
$env:REAL_LLM_MODEL = 'Qwen/Qwen3.8-27B'
$env:REAL_LLM_SERVER_KIND = 'chat-template'
$env:REAL_LLM_GENERATION_JSON = '{"reasoning_effort":"medium","top_p":0.95,"top_k":20}'
# 인증이 필요한 서버는 REAL_LLM_API_KEY를 로컬 환경 변수로 설정한다.
npm.cmd run eval:agentic:qwen
```

`repair`, `two-files`, `already-satisfied`, `review`, `compaction`, `delegation`, `bounded-failure`를 새 임시 workspace에서 실행한다. `REAL_LLM_CASES=repair,compaction`으로 범위를 줄일 수 있다. 테스트 파일과 보호 파일의 내용, 외부 검증 명령, 변경 여부, 원장의 검증 근거로 판정한다. `two-files`는 숫자 입력 변환 helper와 덧셈 모듈의 변경을 함께 확인한다. 수정 루프·형식 오류·reasoning-only·위임 제한·느린 process·압축 중 추가 입력은 오프라인 회귀 검사에서도 별도로 검증한다.

`REAL_LLM_CONTEXT_TOKENS`는 실제 서버 할당량을 알고 있을 때만 지정한다. `REAL_LLM_MAX_TOKENS` 기본 8192, `REAL_LLM_CASE_TIMEOUT_MS` 기본 600000ms다. 모델별 반복 실행으로 비교하며 하드코딩된 sampling 최적값은 제공하지 않는다. `REAL_LLM_MODEL_REVISION`, `REAL_LLM_TEMPLATE_SHA256`, `REAL_LLM_QUANTIZATION`을 지정하면 모델 배포 정보를 보고서에 남긴다. 미지정 값은 null이며 추정하지 않는다.

`REAL_LLM_TOOL_STRATEGY`는 `native`, `native_then_json_fallback`(기본), `qwen_xml_fallback`을 선택한다. `REAL_LLM_SERVER_VERSION`에는 실제 서버 버전을 기록할 수 있다. 알려진 context 값은 configured 출처로 전달한다.

보고서는 `output/agentic-qwen-eval-<timestamp>.json`에 누적 저장한다(`REAL_LLM_REPORT`로 변경 가능). 모델/요청 옵션, prompt/schema hash, 호출·복구 수, 변경·검증 결과, root/child usage와 지연을 기록한다. API token과 전체 reasoning은 기록하지 않는다. 실제 모델 평가를 실행하지 않은 상태를 통과로 표시하지 않는다.
