# Agentic 컨텍스트 예산·잘림 복구 수정 검증

## 변경 결과

- 모델 용량 조회는 선택적이다. 확인된 LM Studio 경로에서 실제 로드 인스턴스 용량을 보강하며, 모델 조회 API가 없거나 실패한 provider는 기존 명시적 설정·신뢰 가능한 메타데이터 또는 `unknown`으로 계속 실행한다.
- Agentic 요청의 입력 예산에 기본 15% 추정 오차 여유를 적용하고, provider usage를 통해 같은 모델·서버의 배율을 보정한다. 요청 비용 누적과 마지막 물리적 요청의 사용량을 분리하여 내부 형식 복구가 입력 추정을 부풀리지 않도록 했다.
- 최신 사용자 원문은 길이와 무관하게 보존하고 과거 이력만 압축한다. 기존 압축기가 60,000자 초과 최신 입력 때문에 과거 이력 압축까지 거부하던 경로를 수정했다.
- 생성 중 reasoning이 창을 채웠지만 다음 입력 여유는 충분한 경우, 마지막 최대 4,000자를 미검증 진행 메모로 전달한다. 입력 공간이 부족하면 과거 이력을 압축한다. 메모·복구 지시까지 포함한 다음 요청을 검사하므로 지시를 지웠다 되붙이는 것을 진척으로 인정하지 않는다.
- 다른 provider로 fallback할 때 조회된 한도·전용 옵션·추정 배율을 원래 provider로부터 상속하지 않는다.

정확한 모델 토크나이저를 제품에 추가한 변경은 아니다. 보수적 추정과 실측 usage 보정을 사용하며, 모르는 용량을 임의의 값으로 채우지 않는다. 자세한 정책은 [Agentic 컨텍스트 정책](agentic-context-policy.md)에 기록했다.

## 회귀 검증

TypeScript와 렌더러 빌드가 통과했다. 다음 smoke 스크립트를 실행했다.

| 영역 | 통과한 스크립트 |
| --- | --- |
| 새 예산·provider 호환 검증 | `smoke-agentic-context-budget` |
| 컨텍스트·긴 입력 | `smoke-agentic-context-recovery`, `smoke-agentic-context-compression`, `smoke-agentic-context-policy`, `smoke-agentic-long-input` |
| Agentic 실행·도구 규약 | `smoke-agentic-runtime-loop`, `smoke-agentic-qwen-contract`, `smoke-agentic-entry-contract`, `smoke-agentic-transport-recovery` |
| 모델·설정·전송 | `smoke-config`, `smoke-provider-validate`, `smoke-openai-model-profile`, `smoke-chat-model-sync`, `smoke-upstream-llm-architecture`, `smoke-upstream-adapters`, `smoke-upstream-llm-singleton`, `smoke-llm-client-qwen-stream` |
| 렌더러·Electron | `smoke-renderer-shared`, `smoke-electron-security` |

새 테스트는 미지원 조회 API, 조회 시간 초과, 사용자 취소, 모델·인스턴스 선택, 실제 로드 용량 갱신, 명시적 설정의 우선순위, usage 미지원, Chat Completions 전용 provider, provider fallback, 최신 160K자 원문 보존, 도구 호출·응답 짝, reasoning 압축·진행점 보존, 동일 요청 재전송 방지까지 포함한다. 외부 모델을 호출하지 않는 제어된 fixture 검증이다.

```powershell
npm.cmd run smoke:agentic-context-budget
```

전체 `smoke:all` 통과를 의미하지는 않는다. 변경 영역의 위 검증을 실행했다.

## 실제 모델 40K 평가

최종 평가 실행 디렉터리는 [desktop-live-3](../output/agentic-40k-eval-20260913/desktop-live-3/input-metadata.json)이다. 실제 렌더러 첨부 조립 → 등록된 IPC → desktop coordinator → 실제 모델 경로를 사용한다. Electron 창·IPC 등록 셸만 대체했으며 모델 응답은 모의하지 않는다.

- 모델: `qwen3.8-27b@q4_k_s`.
- 제출 원문: 해당 로드 모델 토크나이저 기준 40,119토큰·87,468자.
- 실제 로드 컨텍스트: 65,536토큰.
- 원문 SHA-256: `da002ae50ae47a8c7bbd3b90f0f114b0ea9ce8b822fd3d559a150c3b029e6009`.
- 실제 앱 설정은 수정하지 않고 격리된 합성 워크스페이스를 사용한다.

최종 결과는 **기능 검증 통과, 전체 실행 미완료**다. 30분 제한은 실행 전에 설정했으며, 제한을 늘려 성공으로 바꾸거나 생성 코드를 평가자가 수정하지 않았다.

| 항목 | 관측 결과 |
| --- | --- |
| 전체 실행 | `cancelled`, `timedOut: true`, `passed: false` |
| 실행 시간 | 1,800,398ms, 약 30분 |
| 모델 요청 | 10회, 이 중 9회 응답 완료 후 usage 수집 |
| 원문 보존 | 10회 모두 원문 일치, 요구사항 R01~R18 유지 |
| 사전 이력 압축 | 2회 완료, 최신 사용자 원문 보존 |
| 출력 잘림·잘림 복구 | 관측된 `length` 종료 0회, 잘림 복구 0회 |
| 동일 요청 본문 | 요청 JSON 10개의 SHA-256 모두 다름 |
| 모델 자체 테스트 | 첫 `npm.cmd test` 실패 후 타입 오류를 스스로 수정, 두 번째 실행 통과 |
| 독립 검증 | TypeScript 빌드·공개 smoke 통과, 별도 기능 검증 **28/28** |
| 보호 파일 | 타입·설정·테스트 파일 원본 유지, 허용된 구현 파일 2개만 수정 |
| 최종 응답 | 테스트 통과 후 파일을 다시 읽어 검토하던 중 제한 도달, 최종 응답 없음 |

입력 추정 검토는 완료된 9개 응답의 서버 usage와 비교했다. 추정치는 출력 예약량을 제외한 입력 예산이며, 문자 추정에 1.15배 여유를 반영한 값이다.

| 요청 | 입력 예산 추정 | 실제 입력 토큰 | 추정 여유 |
| --- | ---: | ---: | ---: |
| 1 | 49,751 | 46,593 | +6.78% |
| 2 | 52,048 | 48,873 | +6.50% |
| 3 | 54,263 | 51,600 | +5.16% |
| 4 | 50,928 | 47,876 | +6.37% |
| 5 | 53,766 | 50,405 | +6.67% |
| 6 | 54,349 | 51,079 | +6.40% |
| 7 | 55,210 | 51,959 | +6.26% |
| 8 | 50,913 | 47,893 | +6.31% |
| 9 | 51,270 | 48,291 | +6.17% |

이 실행에서는 기존에 관측된 7~10% 과소 추정 대신 5.2~6.8%의 입력 여유가 생겼고, 실제 용량을 인지한 사전 압축이 작동했다. 잘림이 발생하지 않아 실제 모델에서의 잘림 후 이어쓰기 경로 자체는 이번 실행으로 검증하지 못했다. 해당 경로는 제어된 회귀 테스트로 검증했다. 열 번째 요청은 취소되어 완료된 입력 usage가 없으므로 정확도 표에서 제외했다.

생성 코드의 기능 품질은 통과했지만, 긴 추론과 재검토로 인해 최종 응답까지 완료하는 신뢰성은 아직 확인되지 않았다. 한 모델의 단일 실행이므로 모든 provider의 추정 정확도나 40K 입력 작업의 완료를 보장하는 결과로 해석하지 않는다.

근거 파일:

- [실행·채점 결과](../output/agentic-40k-eval-20260913/desktop-live-3/result.json)
- [입력 추정·usage·요청 해시 집계](../output/agentic-40k-eval-20260913/desktop-live-3/context-audit.json)
- [실제 실행 이벤트](../output/agentic-40k-eval-20260913/desktop-live-3/events.jsonl)
- [생성한 경로 처리 코드](../output/agentic-40k-eval-20260913/desktop-live-3/workspace/src/paths.ts), [생성한 계획 코드](../output/agentic-40k-eval-20260913/desktop-live-3/workspace/src/planner.ts)
- [수정 전 과소 추정·3회 잘림 원인 분석](qa-agentic-context-truncation-2026-09-13.md)
