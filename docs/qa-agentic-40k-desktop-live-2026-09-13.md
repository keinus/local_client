# 수정 후 Agentic 40K 실제 모델 평가 — 2026-09-13

## 실행 조건

- 경로: 실제 렌더러 텍스트 첨부 조립 → 등록된 `agentic:start-run` IPC → desktop coordinator → Agentic runtime → 설정된 실제 모델.
- Electron 창/IPC 등록·이벤트 수신만 테스트 셸로 대체했다. 모델 응답은 모의하지 않았다. GUI에서 전송 버튼을 누른 평가는 아니다.
- 모델: `qwen3.8-27b@q4_k_s`, 로드 인스턴스 `unsloth/qwen3.8-27b`.
- 이번 실행 직전 확인한 실제 로드 컨텍스트: 65,536토큰. 앱에 저장된 컨텍스트는 `unknown`, 모델별 컨텍스트 override는 없음. 이전 평가 당시 로드 값 66,560과 다르다.
- 명세 본문: 해당 로드 모델 토크나이저 실측 40,066토큰 / 87,326자. 짧은 지시와 첨부 태그를 포함한 실제 제출: **40,119토큰 / 87,468자**.
- 모델 생성 옵션은 데스크톱 경로의 설정값을 사용한다. 평가기가 출력 토큰 수나 thinking 옵션을 추가하지 않았다.
- 새로운 격리된 워크스페이스와 데이터 디렉터리를 사용했다. 이 합성 과제의 파일 쓰기·명령 실행은 허용하고 MCP는 껐다. 실제 앱 설정 파일은 변경하지 않았다.
- 평가 상한은 30분·24단계. 제품의 전체 실행 제한을 뜻하지 않는다.
- 과제는 이전 평가와 동일한 아카이브 계획기 구현이다. R01~R18을 앞·중간·끝에 배치한 합성 명세로, 40K 전체가 독립된 필수 요구사항인 실무 명세는 아니다.
- 평가자는 실행 종료 후 별도 TypeScript 빌드, 공개 smoke, 비공개 기능 검사 28개, 보호 파일 불변성을 확인한다. 모델이 직접 필수 `npm.cmd test`를 성공적으로 실행했는지는 이벤트의 실행 명령·종료 코드로 따로 집계한다.

## 결과

**입력 전달과 생성 코드의 기능 검증은 통과했으나, Agentic의 자체 검증·최종 완료는 실패했다.** 30분 제한에 도달하기 전인 **675.031초(11분 15초)**에 반복 복구 제한으로 종료됐다.

| 항목 | 결과 |
| --- | --- |
| 실제 IPC 입력 접수 | 통과 |
| 실제 모델 요청 | 10회, 매번 제출 원문과 R01~R18 모두 보존 |
| 도구 실행 | 12회 |
| 구현 파일 | `src/paths.ts` 520바이트, `src/planner.ts` 6,418바이트 작성 |
| 평가자가 실행한 TypeScript 빌드 | 통과 |
| 평가자가 실행한 공개 smoke | 통과 |
| 평가자가 실행한 비공개 기능 검사 | **28/28 통과** |
| 보호 파일 | 전부 원본 유지 |
| 모델이 필수 `npm.cmd test` 실행 | **미실행** |
| Agentic 최종 완료 보고 | **미도달**, 최종 상태 `failed` |
| 입력/컨텍스트 압축 | 0회 |
| 출력 잘림 복구 | 7·9·10단계에서 3회 |
| 종료 오류 | `agentic_recovery_repeated`, `retryable: false` |

모델은 두 소스 파일을 쓰고 작성 완료 TODO를 갱신했지만, 자체 추가 테스트 작성과 필수 테스트 실행에 도달하지 못했다. 평가자는 종료 후 코드나 테스트를 수정하지 않고 별도 빌드·검사를 실행했다. 비공개 검사는 생성 코드의 기능 정확성을 평가하며, R18의 자체 검증·최종 보고 완료를 대신하지 않는다.

## 실패 원인과 해석 범위

7·9·10단계 응답의 실제 `finish_reason`은 모두 `length`였고, assistant 본문과 도구 호출 없이 reasoning만 반환됐다. 런타임은 이를 `truncation`으로 분류하여 이어쓰기 지시로 재시도했고, 세 번째에 반복 복구 한도가 소진됐다. 종료 메시지는 “모델이 truncation recovery를 3회 반복했습니다. 같은 오류가 계속 발생해 Agentic 실행을 중단합니다.”였다.

앱은 이번 실행에서도 컨텍스트 용량을 `unknown`으로 인식했다. 따라서 알려진 모델 용량을 사용하는 토큰 사전 압축·차단은 적용되지 않았다. `length` 응답은 용량 초과 HTTP 오류 복구 경로로 연결되지 않았으며, 실제 컨텍스트 압축 이벤트도 없었다. 마지막 요청의 앱 추정 입력량은 59,025토큰이었다. 이는 모델 토크나이저의 실측 전체 요청량이 아니다.

당시 스트리밍 로그에는 provider usage가 기록되지 않았다. 따라서 `length`의 정확한 서버 내부 원인이 컨텍스트 소진인지 별도 출력 한도인지 원본 로그만으로는 확정할 수 없었다. 이후 저장된 요청을 재전송하여 **`contextLengthReached`를 재현**했다. 마지막 요청은 앱 추정 59,025토큰에 비해 서버 입력 65,424토큰으로, 실제 로드 컨텍스트 65,536에 거의 도달했다. [입력 예측 오차와 3회 반복의 후속 분석](qa-agentic-context-truncation-2026-09-13.md)에 측정과 복구 경로를 기록했다. 20,000자 입력 제한·조용한 잘림의 수정은 이번 실제 모델 경로에서도 검증됐다.

별도로 재실행한 `build:node`, `smoke-agentic-long-input` 8개, `smoke-agentic-context-recovery`, `smoke-agentic-context-compression`, `smoke-agentic-context-policy`, `smoke-electron-security`, `smoke-agentic-entry-contract` 43개 및 변경 파일의 `git diff --check`는 통과했다. 이번 턴에서는 평가기와 결과 문서만 추가했으며 제품 코드·실제 앱 설정은 추가 수정하지 않았다.

## 근거와 재현

- [평가기](../scripts/eval-agentic-40k-desktop.ts)
- [입력 조건](../output/agentic-40k-eval-20260913/desktop-live-1/input-metadata.json)
- [제출된 원문](../output/agentic-40k-eval-20260913/desktop-live-1/submitted-prompt.md)
- [첫 실제 모델 요청](../output/agentic-40k-eval-20260913/desktop-live-1/request-01.json)
- [실행 이벤트](../output/agentic-40k-eval-20260913/desktop-live-1/events.jsonl)
- [최종 결과와 비공개 검사 항목](../output/agentic-40k-eval-20260913/desktop-live-1/result.json)
- [생성된 경로 처리 코드](../output/agentic-40k-eval-20260913/desktop-live-1/workspace/src/paths.ts)
- [생성된 계획기 코드](../output/agentic-40k-eval-20260913/desktop-live-1/workspace/src/planner.ts)
- [외부 공개 smoke 결과](../output/agentic-40k-eval-20260913/desktop-live-1/external-smoke.txt)

요청 본문과 합성 워크스페이스만 기록하며 인증 헤더·토큰은 저장하지 않는다. 토큰화 SDK는 측정에만 사용한다. 기존 실험 결과를 덮어쓰지 않도록 재실행 시 새 디렉터리를 지정한다.

```powershell
npm.cmd run build:node
$env:AGENTIC_40K_DESKTOP_OUTPUT='D:\study\local_client\output\agentic-40k-eval-20260913\desktop-live-2'
node build/scripts/run-electron-node.js build/scripts/eval-agentic-40k-desktop.js
```
