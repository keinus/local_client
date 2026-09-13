# Agentic 긴 입력 수정 검증 — 2026-09-13

## 변경

- `agentic:start-run`의 20,000자 프롬프트 제한과 메시지 텍스트 조각의 20,000자 잘림을 제거했다. 첨부 로딩·이미지 검증 정책은 유지한다.
- 기존 Agentic 토큰 사전 압축과 요청 직전 검사가 같은 예산 계산을 사용한다. 압축 후에도 전체 메시지·reasoning·도구 스키마와 출력 여유분이 예산을 초과하면 기존 용량 복구 경로로 처리한다. 복구 후보도 다시 검사한다.
- 선택한 모델과 다른 ID의 메타데이터/프로필을 컨텍스트 한도로 사용하지 않는다. 정규화된 용량이 없으면 보관된 provider raw 메타데이터를 확인하되, 명시된 용량을 raw의 이론적 최대 용량으로 덮어쓰지 않는다.
- 모델 용량이 unknown이면 임의의 문자 수나 모델 이름의 추정 용량으로 거부하지 않는다. 기존 서버 오류 복구가 처리한다. 서버의 실제 로드 용량을 새 API로 자동 조회하는 기능을 추가한 것은 아니다.

## 검증 결과

| 검증 | 결과 |
| --- | --- |
| `npm.cmd run build:node` | 통과 |
| `smoke-agentic-long-input` | 8개 통과. 실제 첨부 조립 → 등록된 IPC → 런타임 → 로컬 HTTP fixture |
| `smoke-agentic-context-recovery` | 통과. 압축 후 전송 예산, 도구 스키마 초과, 긴 최신 입력을 보존한 이력 축소, 메타데이터 출처·모델 ID 검증 추가 |
| `smoke-agentic-context-policy` | 통과 |
| `smoke-agentic-context-compression` | 통과 |
| `smoke-agentic-runtime-loop` | 통과, 30회 fixture 호출 |
| `smoke-agentic-entry-contract` | 43개 통과 |
| `smoke-electron-security` | 통과 |
| `eval-agentic-40k-entry` | 원래 40,066토큰 명세의 87,326자·R01~R18 전부 보존 |
| 변경 파일 `git diff --check` | 통과 |

긴 입력 스모크는 20,000/20,001자 경계, 160,036자 본문(로컬 추정 40,009토큰), 텍스트 첨부, 이미지 첨부, 복수 텍스트 조각, known/unknown 용량을 확인했다. 통과한 7건은 모델 요청 본문의 텍스트·이미지를 원문과 비교했다. 같은 긴 입력에 4,096토큰 용량을 설정한 1건은 IPC가 접수한 후 원문을 보존한 상태로 용량 오류로 종료했고 모델 HTTP 호출은 0회였다.

이전 평가에서 실제 모델 토크나이저로 40,066토큰을 측정한 명세는 별도의 소스 추출 진단으로 확인했다. 원본 `output/agentic-40k-eval-20260913/desktop-entry.json`은 수정 전 기록으로 보존하고, 결과는 `desktop-entry-after-fix.json`에 저장했다. 이번 회귀 검증은 실제 모델의 구현 과제를 다시 실행하거나 UI에서 전송 버튼을 누른 E2E 평가는 아니다.

## 기존 통합 테스트 실패

`smoke-agentic-ipc-local-provider`는 `desktop RAG tool missing`에서 실패했다. 수정한 제품 모듈 3개를 HEAD 버전으로 메모리에서 대체해 실행해도 같은 오류가 발생했다. 작업 트리의 제품 파일을 되돌리지 않고 비교했다.

진단 과정에서 테스트의 adaptive tool 선택을 비활성화하면 다음 `desktop RAG result missing Wiki fixture` 검증에서 실패했다. 이 테스트 설정 변경은 모두 되돌렸다. 이번 긴 입력 수정의 통과 항목으로 집계하지 않으며, 전체 `smoke:all` 통과를 주장하지 않는다.

커밋·릴리즈 및 실제 앱 설정 변경은 수행하지 않았다.
