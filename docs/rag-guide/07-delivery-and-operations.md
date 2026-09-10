# 7. 실제 구축 절차와 운영·보안·지속 개선

제대로 된 RAG는 작은 범위에서 재현 가능한 기준선을 만든 뒤, 관찰된 실패를 하나씩 줄이며 완성한다. 운영에서는 답변 품질만큼 문서 갱신·삭제·권한·장애 복구가 중요하다. 아래 절차는 이 리포트의 참조 설계이며 실제 배포를 수행한 결과는 아니다.

## 7.1 단계별 구축 계획

| 순서 | 구현할 것 | 검토 가능한 산출물 | 다음 단계 진입 조건 |
| --- | --- | --- | --- |
| A. 범위·기준선 | 한 업무, 대표 문서, 질문·정답·근거 | 요구사항·평가 세트·검색 없는 비교군 | 기대 답과 보류 상황에 합의 |
| B. 지식 준비 | 파싱·청킹·메타데이터·색인 | 원문–청크 추적, 세대 manifest | 숫자·예외·권한·삭제 검증 |
| C. 검색 | 어휘·벡터·결합·선택적 재정렬 | 검색 추적과 유형별 평가 | 필요한 근거가 제한 시간에 회수됨 |
| D. 답변 | 문맥 구성·생성·인용·보류 | oracle 비교, 주장–근거 검사 | 실제 질문에서 품질 목표 충족 |
| E. 운영 | 로그·비용·권한·복구·회귀 자동화 | 대시보드·운영 절차·롤백 기록 | 제한된 파일럿과 복구 연습 통과 |

시간을 주 단위로 고정하기보다 위 산출물의 완료 여부로 진행한다. GraphRAG나 에이전트는 C·D의 실패 분석에서 필요성이 드러나면 별도 실험으로 추가한다.

## 7.2 최소 참조 구성

```text
원본 저장소 ── 연결기·파서 ── 청크/권한/버전 저장소
                                     ├─ 어휘 색인
                                     └─ 임베딩 색인

사용자 ─ 인증·정책 ─ 질의 서비스 ─ 검색·재정렬 ─ 문맥 구성
                                                    ↓
                                 인용 검사 ← 생성 모델
                                      ↓
                            답변 / 부분 답변 / 보류

평가·추적 서비스는 각 단계의 ID·시간·상태·버전을 연결한다.
```

소규모 환경에서는 단일 프로세스와 로컬 저장소로 책임 경계를 구현할 수 있다. 여러 사용자가 공유할 때는 인증·권한·작업 큐·동시성·영속 저장소를 명시한다. 분산 서비스를 늘리기 전에 복구·장애 원인 추적을 감당할 수 있는지 판단한다.

## 7.3 온라인 흐름의 TypeScript 의사코드

아래 코드는 **구성 요소의 계약과 순서를 설명하는 의사코드**다. 함수들의 실제 저장소·모델 어댑터는 생략했으며 그대로 실행되는 SDK 예제가 아니다. ES2022·TypeScript 표기를 사용한다.

```typescript
async function answerQuestion(request: RequestContext): Promise<RagResponse> {
  const deadline = performance.now() + request.totalBudgetMs;
  const signal = createDeadlineSignal(deadline, request.signal);

  try {
    // 범위는 인증된 주체와 서버 정책에서 만든다.
    const scope = await authorize(request.identity, signal);
    const query = await normalizeQuery(request.question, signal);
    const snapshot = await pinActiveIndexGeneration(signal);

    // 두 검색기는 반환 전에 범위·권한을 강제한다.
    // 검색 전용 하위 기한은 생성·검증에 쓸 시간을 남긴다.
    const searchSignal = createDeadlineSignal(
      Math.min(deadline, performance.now() + request.searchBudgetMs), signal
    );
    let channels;
    try {
      channels = await Promise.allSettled([
        lexicalSearch(query, scope, snapshot, searchSignal),
        vectorSearch(query, scope, snapshot, searchSignal)
      ]);
    } finally {
      disposeDeadlineSignal(searchSignal);
    }

    // 권한·정책 오류는 부분 성공으로 숨기지 않는다.
    throwIfPolicyFailure(channels);
    const candidates = fuseSuccessfulChannels(channels);
    const ranked = await rerank(query, candidates, signal);
    const current = await hydrateAndReauthorize(ranked, scope, snapshot, signal);
    const evidence = packEvidence(query, current, request.contextBudget);

    if (!hasRequiredEvidence(query, evidence)) {
      return makeAbstainedOrPartialResponse(query, evidence);
    }

    const draft = await generateWithCitations(query, evidence, signal);
    const checked = await verifyClaimsAndCitations(draft, evidence, signal);
    // 출력 직전 정책 변경을 확인하고 캐시·인용 링크에도 같은 범위를 적용한다.
    await revalidateResponseAccess(scope, evidence, signal);
    return finalizeResponse(checked, channels, snapshot);
  } catch (error) {
    return mapToSafeFailure(error);
  } finally {
    disposeDeadlineSignal(signal);
  }
}
```

`createDeadlineSignal`은 남은 기한과 사용자 취소를 결합하고 `dispose`는 타이머·리스너를 정리해야 한다. 모든 어댑터가 신호를 실제로 처리하거나 호출자의 대기를 기한 내 종료해야 한다. `Promise.allSettled` 자체에는 타임아웃 기능이 없다. native 추론이 중단 불가능하면 대기 종료와 작업 종료가 다르므로, 작업 슬롯을 중복 실행에 재사용하지 않는 별도 관리가 필요하다.

`hasRequiredEvidence`와 `verifyClaimsAndCitations`는 완벽한 판별기라는 뜻이 아니다. 룰·모델·사람 평가로 구현하고 오류율을 측정할 경계다. 완료 전 재권한 검사도 변경의 경쟁 조건을 완전히 없애지는 않으므로 정책 버전과 허용 가능한 반영 지연을 서비스 계약으로 정한다.

## 7.4 배치·캐시·비용

임베딩은 배치 크기와 메모리의 균형을 잡고, 내용·모델·전처리 버전을 키로 캐시한다. 답변 캐시는 정규화 질의만으로 공유하지 않는다. 인증된 주체 또는 검증된 동등 권한 범위, 정책 버전, 문서 세대, 모델·프롬프트 설정, 기준 시점을 키에 포함하고 반환 시 권한을 재확인한다.

```text
질의 비용 = 질의 임베딩 + 재작성 + 검색 인프라 배분
          + 재정렬 + 생성 입력/출력 + 검증 + 재시도
총비용 = 질의 비용 합 + 색인 구축·갱신 + 저장·운영 비용
```

로컬 모델도 무료 자원은 아니다. GPU·CPU 사용 시간, 메모리, 전력, 모델 적재와 관리 비용이 있다. 원격 모델의 최신 가격을 이 리포트에 고정하지 않고, 실제 공급자 계약과 사용량으로 계산하도록 한다. 비용은 답변 수뿐 아니라 성공적으로 해결한 질의 수당 비용도 비교한다.

## 7.5 보안과 데이터 경계

| 위험 | 구현 통제 | 검증 시나리오 |
| --- | --- | --- |
| 문서 권한 누락 | 인증된 질의 범위, 청크·부모·인용 재검사 | 일반 사용자·관리자의 동일 질문 비교 |
| 문서 기반 프롬프트 인젝션 | 자료와 지시 분리, 도구 허용 목록, 최소 권한 | 문서 안의 지시가 검색·전송 행동을 바꾸는지 |
| 외부 전송 | 데이터 등급별 임베딩·재정렬·생성 경로 제한 | 민감 문서가 외부 요청에 포함되는지 |
| 캐시·로그 누출 | 권한별 키·마스킹·보존 기간·접근 기록 | 다른 계정의 답변 재사용, 로그 조회 |
| 악성 파일·링크 | 파서 격리, 파일 크기 제한, 허용 URI | 압축 폭탄·악성 HTML·내부 URL 유도 |
| 삭제 후 재노출 | 모든 색인·캐시 무효화, 복구 시 삭제 재적용 | 삭제 후 검색·백업 복원·인용 접근 |

검색 문서에 악성 지시가 섞일 수 있으며, 문자열 필터와 프롬프트 구분자만으로 모든 우회가 차단되지는 않는다. 검색 결과는 신뢰 경계 밖의 데이터로 다루고, 실행 권한은 애플리케이션이 결정한다. [OWASP 프롬프트 인젝션 방어](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)

ACL 메타데이터 동기화가 늦으면 원본 권한 변경이 검색에 즉시 반영되지 않을 수 있다. 동기화 지연을 측정하고 긴급 차단 경로를 준비한다. [문서 수준 접근 제어](https://learn.microsoft.com/en-us/azure/search/search-document-level-access-overview)

## 7.6 관측·장애·복구

요청별 `traceId`에 색인 세대, 채널별 성공·기한 초과, 후보 수, 선택 근거 ID, 토큰·비용, 최종 상태를 연결한다. 모니터링은 전체 오류율뿐 아니라 데이터 갱신 지연, 문서별 파싱 실패, 검색 무결과 비율, 보류 비율, p50·p95·p99, 큐 대기를 포함한다.

| 장애 | 우선 조치 | 복구 후 확인 |
| --- | --- | --- |
| 새 색인 품질 하락 | 활성 세대 롤백 | 기존 모델·색인 호환, 삭제 재반영 |
| 벡터 검색 장애 | 검증된 어휘 검색 축소 모드 또는 보류 | 부분 상태 표시, 품질 회귀 |
| 재정렬 장애 | 기준선에서 허용한 순위 정책 또는 보류 | 비용·품질 차이와 경고 |
| 생성 서비스 장애 | 원문 검색 결과 제공 또는 오류 | 근거 없는 자동 대체 답변 방지 |
| 권한 저장소 장애 | 접근을 허용하지 않는 방향으로 실패 | 모든 캐시·조회 경로가 같은 정책인지 |

원문·메타데이터·색인의 백업 일관성을 확인하고 실제 복원을 연습한다. 재생성이 가능한 색인이라도 원본과 개정·권한 이벤트를 잃으면 동일한 상태로 복구하지 못할 수 있다. 롤백 대상에는 코드뿐 아니라 모델, 프롬프트, 파서, 청킹, 정책·색인 버전이 포함된다.

## 7.7 출시와 개선 루프

파일럿은 제한된 사용자와 업무로 시작하고, 오류 사례를 근거 ID와 함께 검토한다. 사용자의 낮은 평점을 바로 모델 학습 데이터로 쓰지 않는다. 검색 실패인지, 오래된 문서인지, 질문이 모호했는지, UI에서 출처를 못 찾았는지 분류한 후 정답과 근거를 검수한다.

개선된 평가 항목을 회귀 세트에 추가하고, 한 가지 변경을 비교해 품질·지연·비용을 확인한다. 중요한 유형의 퇴행이 없고 정한 목표에 맞으면 단계적으로 배포한다. 위험도에 따라 사람 검토나 보류 범위를 조정한다.

출시 전에는 답변 정확성·근거 충실도·보류 행동, 수정·삭제·권한 갱신, 기한·취소·동시성, 장애 시 축소 동작, 복구·롤백을 확인한다. 이 체크는 도구가 많다는 증거가 아니라 각 실패에 대해 시스템이 어떻게 행동하는지 확인하는 절차다.

## 7.8 이 저장소에 연결해서 읽는 방법

이 저장소에는 별도의 [현재 코딩 RAG 구현 방식](../coding-rag-implementation.md)과 [로컬 검증 프로필](../agentic-local-verification.md)이 있다. 이들 문서의 기준일과 구현 범위를 확인한 뒤 본 리포트의 요구사항·평가 틀과 대응시킬 수 있다. 이번 작업은 문서와 정적 발표 페이지 작성이며 검색 런타임 변경이나 해당 스모크 테스트의 실행 결과를 주장하지 않는다.

[이전](06-evaluation-and-diagnostics.md) · [목록](README.md) · [참고문헌](references.md)
