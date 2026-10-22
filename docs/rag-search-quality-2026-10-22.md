# RAG 검색 품질·시간 검증 — 2026-10-22

현재 판본의 48문항에서 개발 소스의 MCP 단독 및 Wiki+MCP+문맥 조립 경로가 고정 수용 기준을 모두 통과했다. 일반 Wiki 192문항의 각 회 기준과 별도 locked 평가도 통과했다. 판정은 문서 경로와 실제 전달 본문을 함께 확인하며, 생성 답변의 정확도는 측정하지 않는다.

## 수용 기준과 측정 범위

- 코딩 검색: Hit@5·근거 recall ≥90%, MRR@5 ≥0.75, 요청별 ≤2,000ms, 오류/timeout 0, partial ≤10%, 완전하고 유용한 2초 응답 ≥90%. 전체와 언어·분야 slice를 모두 판정한다.
- 최초 48문항과 순서를 섞은 반복 5회 240개 표본을 분리했다. 반복 240개는 독립 질의 240개가 아니다. seed=20260905, Top K=20, 평가 K=5, context=32,768 tokens, concurrency=1.
- Windows Intel(R) Core(TM) Ultra 7 155H, RAM 31.5 GiB, Electron 41.10.1, Node v24.18.0. 임베딩 intfloat/multilingual-e5-small, 설정 auto. Wiki 실제 active generation 2→2; 재색인하지 않았다.
- 실제 MCP stdio 왕복과 최종 문맥 조립을 포함한다. HTTP/UI, 외부 worker dispatch, LLM 생성은 제외한다. first pass는 시작 비용을 포함하지만 OS disk-cold 시험은 아니다. 다른 앱의 부하는 통제하지 않았다.

## 같은 현재 판본 평가의 전후 결과

| 경로 | Hit@5/recall | MRR@5 | 반복 p95 ms | 반복 최대 ms | 부분 결과 | 완전·유용 ≤2s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 기존 MCP | 85.4% | 0.715 | 224.9 | 313.6 | 4.2% | 83.3% |
| 개선 MCP | 100.0% | 0.927 | 187.0 | 267.4 | 0.0% | 100.0% |
| 기존 RAG | 83.3% | 0.518 | 818.4 | 1446.6 | 6.3% | 79.6% |
| 개선 RAG | 100.0% | 0.927 | 450.4 | 727.6 | 0.0% | 100.0% |

개선 RAG 최초 48문항도 모든 gate를 통과했다: Hit@5 100.0%, MRR 0.927, 최대 1447.6ms, partial 4.2%, 완전·유용 응답 95.8%. 전체 최초+반복 표본에서 오류·timeout·2초 초과는 0건이다. 반복 질의 벡터 캐시 hit은 238/240건이며, 문서 검색과 revision 검증은 매번 실행했다. 서로 다른 실행의 지연 차이 전체를 단일 변경의 인과 효과로 해석하지 않는다.

| RAG 분야 | 반복 표본 | Hit@5 | MRR@5 | p95 ms | partial |
| --- | ---: | ---: | ---: | ---: | ---: |
| java | 40 | 100.0% | 1.000 | 482.4 | 0.0% |
| java-security | 10 | 100.0% | 1.000 | 655.5 | 0.0% |
| cpp | 30 | 100.0% | 0.917 | 450.1 | 0.0% |
| cpp-security | 20 | 100.0% | 1.000 | 427.3 | 0.0% |
| c-security | 20 | 100.0% | 1.000 | 331.0 | 0.0% |
| misra-c | 30 | 100.0% | 1.000 | 448.3 | 0.0% |
| lint-static-analysis | 10 | 100.0% | 1.000 | 521.0 | 0.0% |
| c | 20 | 100.0% | 0.750 | 334.4 | 0.0% |
| csharp | 20 | 100.0% | 1.000 | 402.9 | 0.0% |
| python | 20 | 100.0% | 0.750 | 510.5 | 0.0% |
| go | 20 | 100.0% | 0.750 | 403.9 | 0.0% |

영어 MRR 0.917, 한국어 MRR 0.938이며 양쪽 Hit@5는 100%다. [개선 RAG 원시 결과](../output/rag-quality-20261022/coding-current-rag-verified.json), [이전 RAG](../output/rag-quality-20261022/coding-current-rag-before-quiet.json), [개선 MCP](../output/rag-quality-20261022/coding-current-mcp-verified.json), [이전 MCP](../output/rag-quality-20261022/coding-current-mcp-before.json).

## Wiki 고정 회귀 평가

기존 가중치 0 대조군은 매 회 native Hit@1 128/144로 목표 130에 미달했다. 개선 후 각 회 131/144이며, Top5 목표 180/192 및 native Top5 142/144, 문맥 포함 189/192, 대소문자 일관성 24/24, p95 200ms, 부분 결과 0, 개별 검색+조립 2초 기준을 모두 유지했다.

| 회 | 질의 벡터 캐시 hit | native Hit@1 | 전체 Hit@5 | 문맥 포함 | 검색 p95 ms | 검색+조립 최대 ms | partial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0/192 | 131/144 | 188/192 | 191/192 | 67.3 | 112.2 | 0 |
| 2 | 192/192 | 131/144 | 188/192 | 191/192 | 39.8 | 49.2 | 0 |
| 3 | 192/192 | 131/144 | 188/192 | 191/192 | 46.3 | 78.1 | 0 |

별도 400문서·100문항 평가의 locked test 20문항은 Hit@5 70.0%, nDCG@5 0.487632로 기존 floor를 유지했다. warm p95 38.3ms와 ranking p95 0.3ms도 통과했다. [Wiki 3회 결과](../output/rag-quality-20261022/generalization-cache-final.json), [가중치 0 대조군](../output/rag-quality-20261022/control-generalization.json), [locked 결과](../output/rag-quality-20261022/locked-cache-final/semantic-first-locked.json).

## 변경한 동작

1. ANN 선두가 BM25에 없을 때만 유효 cosine 거리와 bounded reciprocal BM25 rank로 가까운 후보 하나를 선두에 보낸다. 기본 weight=0.01, 0이면 원래 순서. 나머지 벡터·BM25·graph 할당량은 유지한다.
2. Markdown 제목 수준 건너뛰기와 fenced code를 올바르게 처리한다. API/본문 근거, 정확한 제목 anchor, 문서 내 드문 제약어를 사용하고, API와 그 API를 언급하는 개요를 최대 두 chunk 안에서 보존한다. 문서·질의별 정답 경로를 런타임에 하드코딩하지 않았다.
3. 한국어 기술 용어 및 일부 영어 어형을 정규화한다. API/규칙 번호가 없는 tool 검증 질의는 catalog의 선언된 parent guide로 좁혀 불필요한 rule-card 읽기를 줄인다. 검사기 이름 없는 표준 규칙 질문은 기본 표준 참조 범위로 보내며, 판본 문자열의 부분 alias 일치 때문에 CodeQL 자료로 좁혀지던 문제를 고쳤다.
4. MCP가 보낸 선택적 정규화 질의어를 길이·개수 제한 후 Wiki/MCP 본문에 동일하게 적용한다. 각 출처 내부 순서·몫은 유지한다. Agentic 대량 페이지는 기존 출처 교차 순서를 유지해 첫 페이지에서 외부 근거가 밀리지 않게 한다.
5. 로컬 질의 벡터만 최대 256개·5분간 메모리에 저장한다. 모델·차원·dtype·설정 기기·데이터 폴더·generation을 구분하고 원문은 해시화한다. 취소/실패/원격 요청은 저장하지 않는다. 검색 결과 자체를 캐시하지 않는다.
6. MCP는 hydration 뒤 350ms, ranking 뒤 50ms를 남겨 이미 확보한 근거를 반환할 수 있게 했다. 1.7초 서버 deadline, 2개 scope, 256개 후보, 64개 문서, 문서당 4MiB/총 24MiB 상한은 유지하며 조기 중단은 계속 partial이다.

## 원본 보존 및 추가 검증

사용자 승인으로 별도 현재 판본 fixture를 추가했다. 원본 v1/v2 SHA-256, 질의 48개, 기존 본문 정규식 전부를 보존했다. Java 기본 SE 21의 2개 및 명시적 Python 3.13의 4개 정답 경로만 별도 fixture에서 수정하고, 여섯 문항 모두 판본 표시 조건을 추가했다. 원본 평가 파일은 변경하지 않았다.

원본 v1 최종 Hit@5 91.7%, 원본 v2 83.3%이며 기존 판본 경로 때문에 실패로 남겼다. 이 두 실행은 질의 벡터 캐시 추가 전의 최종 검색 순위 구현으로 수행했다. [v1 원본 결과](../output/rag-quality-20261022/coding-v1-historical-final.json), [v2 원본 결과](../output/rag-quality-20261022/coding-v2-historical-final.json), [현재 판본 fixture](../scripts/fixtures/coding-current-editions.json).

이번 수정 전부터 있던 추가 8문항은 서버 검색의 전이 확인용으로 MCP 경로에서 별도 평가했다. 기존 Hit@5 75.0%, MRR 0.688 → 개선 Hit@5 100.0%, MRR 1.000, p95 66.2ms. 판정: PASS. 최초 재평가에서 기존과 같은 규칙 질문 2건의 누락을 발견해 표준/검사기 범위 선택을 후속 수정했다. 따라서 이 세트도 수정에 사용한 개발/회귀 자료이며 blind holdout이 아니다. [전이 이전](../output/rag-quality-20261022/transfer-mcp-before.json), [중간 실패](../output/rag-quality-20261022/transfer-mcp-final.json), [전이 이후](../output/rag-quality-20261022/transfer-mcp-routing-final.json).

검색 smoke 19개와 Python unittest 161개가 통과했다. 초기 실패한 Agentic pagination도 수정 후 1,000문서·20페이지를 확인했다. 광범위 lexical 재정렬은 locked nDCG를 낮춰 폐기했고, 제한된 선두 보정만 채택했다. 캐시 추가 전 Wiki 재측정의 4/576 ANN 예산 초과와 잘못 구성한 junction baseline, 중간 실패 보고서도 삭제하지 않았다. 새 질의의 GPU 지연이 모든 부하에서 사라졌다는 주장은 하지 않는다.

## 재현 및 적용 범위

기본 실행법과 판정은 [검색 벤치마크](search-benchmark.md)에 있다. 이번 순차 실행 스크립트는 [회귀 검증](../output/rag-quality-20261022/regression.cjs), [최종 비교](../output/rag-quality-20261022/final-comparison.cjs), [이전 소스 실행](../output/rag-quality-20261022/baseline-runtime.cjs)에 보존했다. 캐시를 끈 비교는 일반 Wiki 벤치의 --disable-query-cache로 실행한다. 변경 소스 해시·기준 commit·판정과 로그 목록은 [검증 manifest](../output/rag-quality-20261022/verification-manifest.json)에 있다.

local_client와 인접 private-agent-airgap-mcp 두 저장소의 개발 소스를 수정했다. MCP는 실행별 package-root override로 측정했으며 설치 패키지·저장 설정은 변경하지 않았다. 배포본 반영과 실제 제품 HTTP/UI·동시 부하·LLM 답변 평가는 이 결과에 포함되지 않는다.
