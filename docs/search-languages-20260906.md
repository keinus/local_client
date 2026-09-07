# 언어별 코딩 RAG 개선 검증 — 2026-09-06

소스 구현과 재측정을 완료했다. 확대 24문항의 최종 RAG Hit@5는 **0% → 83.3%**, warm p95는 **317.7ms → 184.5ms**다. 다만 품질 목표 Hit/recall 90%, MRR 0.75를 충족하지 못했으며, 첫 요청의 부분 결과와 기존 문항의 개별 회귀가 남아 있다. **모든 최종 벤치는 exit 1이며 종합 합격이 아니다.**

Java 21, C17/C++17 이상, Python 3.13 이상, Go 지원 버전, C# 여러 버전이라는 사용자 기준을 반영했다. 검색 시간 목표 2초는 사용자가 직접 완화한 요구이며, 실패 점수에 맞춰 품질 기준을 내리지 않았다.

## 측정 및 변경 범위

- 장비: Core Ultra 7 155H, RAM 약 32GB, Intel Arc. 기존 multilingual-e5-small과 Wiki active generation 2를 사용했다.
- 확대 fixture는 Java/C/C++/C#/Python/Go 각 2주제의 영어·한국어 쌍, 총 24문항이다. 실행마다 첫 pass 24회와 warm 5회전 120개 표본을 구분한다. 서로 다른 질문은 24개뿐이며 120개의 독립 문제로 해석하지 않는다.
- 기존 Java/C/C++/MISRA/lint 24문항도 별도로 재검증했다. 기존 1초 보고서를 덮어쓰지 않았다. 모든 새 before/after 평가에는 같은 2초 시간 gate를 적용하고 1초 지표도 남겼다.
- 클라이언트 1900ms, MCP 내부 1700ms deadline을 공유한다. 후보 256개, 수화 문서 64개, 문서당 4MiB/총 24MiB 제한은 유지한다.
- C 한 글자와 C17/C++20, 버전 숫자, qualified identifier, C# using/짧은 API 식별자를 처리한다. 언어와 표준 라이브러리를 최대 2개 target 안에서 선택한다.
- 12개 코딩 catalog 항목의 api_filename_lookup만 추가했다. 최대 6개 이름으로 최대 2개 파일명 선검색 후 필요하면 기존 최대 2개 scoped 검색을 한다. 실제 선검색 루트와 호출 수를 routing에 기록한다.
- API export의 짧은 서명 바로 뒤 Summary를 같은 근거에 유지한다. 일반 안내·보안 절은 합치지 않는다. Wiki/MCP의 기존 quota는 유지하고 첫 근거의 코드 식별자 일치로 출처 순서를 정한다.
- 원문 문서를 추가·교체하거나 정답 문구를 삽입하지 않았다. 새 모델, 상주 서비스, 별도 색인, 전체 재색인은 없다. 설치 MCP 패키지는 교체하지 않았으며 --mcp-package-root로 수정한 소스를 실행했다.

## 확대 24문항 — warm 120회

| 경로 | Hit@5 | MRR@5 | p95 ms | max ms | partial | error | 완전한 2초 성공 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| MCP 이전 | 3.3% | 0.007 | 250.9 | 801.4 | 8.3% | 0.0% | 0.0% |
| MCP 최종 | 83.3% | 0.653 | 145.8 | 152.1 | 0.0% | 0.0% | 83.3% |
| RAG 이전 | 0.0% | 0.000 | 317.7 | 344.7 | 8.3% | 0.0% | 0.0% |
| RAG 최종 | 83.3% | 0.544 | 184.5 | 205.9 | 0.0% | 0.0% | 83.3% |

모든 최종 warm 표본은 1초/2초 초과가 0회이며 timeout도 0회다. 이는 이번 부하·표본의 관측값이다. 빠르더라도 정답 근거가 없으면 완전한 성공으로 계산하지 않는다.

| 언어 | 문항 수 | 이전 RAG Hit@5 | 최종 MCP Hit@5 | 최종 RAG Hit@5 |
| --- | ---: | ---: | ---: | ---: |
| Java | 4 | 0.0% | 50.0% | 50.0% |
| C | 4 | 0.0% | 100.0% | 100.0% |
| C++ | 4 | 0.0% | 100.0% | 100.0% |
| C# | 4 | 0.0% | 100.0% | 100.0% |
| Python | 4 | 0.0% | 100.0% | 100.0% |
| Go | 4 | 0.0% | 50.0% | 50.0% |

영어와 한국어의 최종 RAG Hit@5는 각각 83.3%, 83.3%다. 언어별 4문항의 100%는 해당 언어 전반의 성능 보장이 아니다.

## 첫 요청과 자원

- MCP 새 프로세스 3회에서 시작+첫 검색 최대 371.9ms. OS 디스크 캐시는 비우지 않았다.
- RAG 첫 검색 1846.1ms, partial=true. 정답 근거는 있었지만 완전한 성공으로 계산하지 않는다. 외부 worker dispatch, HTTP/UI, 모듈 로딩, LLM 생성은 이 경계 밖이다.
- MCP 서버 프로세스 peak RSS: 이전 35.9MiB → 최종 32.9MiB.
- RAG 실행 Node/Electron 프로세스 peak RSS: 이전 317.3MiB → 최종 321.0MiB. 두 peak를 더해 앱 전체 메모리라고 부르지 않는다.
- ripgrep/embedding 자식 프로세스와 GPU, 다른 앱의 자원은 합산 측정하지 않았다. local LLM 실행 중/색인 중 부하는 자동 생성하거나 검증하지 않았다. 자원값은 각각의 명시된 프로세스 범위만 의미한다.

## 기존 v1 24문항의 회귀 확인

- 직전 저장 결과 대비 MCP Hit@5 51.7% → 91.7%, RAG 45.8% → 83.3%.
- 최종 v1 RAG warm p95 383.1ms / max 888.2ms. 첫 요청 1860.0ms는 partial=true다.
- 종합 비율이 좋아져도 아래 개별 회귀는 남아 있다.
- MCP `cpp-vector-ko`: warm Hit@5 40.0% → 0.0%.
- RAG `java-resources-en`: warm Hit@5 100.0% → 0.0%.

## 남은 실패와 다음 작업

- 확대 평가에서 Java PreparedStatement 매개변수 바인딩과 Go context 취소·자원 해제의 영어/한국어 4문항이 실패한다. 맞는 파일은 찾아도 setter나 다른 함수 절을 선택해 필요한 설명을 전달하지 못한다. 자료를 대량 추가하기보다 파일 내부 절 선택과 최종 전달 순서 개선이 우선이다.
- 기존 RAG의 Java 자원 관리, 한국어 Java SQL/C++ vector/MISRA 검사기 질의도 상위 5개 조건을 만족하지 못한다. 중간 평가에서 발생했던 Python 보안 근거 회귀는 일반 절을 합치지 않도록 고쳐 해소했다.
- Java API는 JDK 21이지만 언어 사양은 SE 26이다. Java 21 언어 사양 보강이 남아 있다. Python은 3.14 자료이므로 3.13과 달라진 기능 확인, C#/.NET은 실제 TargetFramework/LangVersion 확인이 필요하다. Go는 별도 LTS 계열이 없으며 [공식 지원 정책](https://go.dev/doc/devel/release#policy)에 따라 최근 두 주요 버전을 지원한다.
- 이 평가는 API 근거 검색이며 버전 호환성, 생성 코드 정확도, 취약점 탐지율이나 MISRA 준수를 입증하지 않는다. 버전 및 검사 명령은 [로컬 코딩 기준](agentic-local-verification.md)을 따른다.

## 검증 보존 및 재현

- TypeScript 빌드 및 search-benchmark/config/search-deadline/mcp-rag/wiki-rag-worker/agentic-rag/embedding-host-rpc 스모크 통과. Python 전체 129개 테스트 통과 후 마지막 텍스트/절 처리 변경은 관련 12개 테스트를 재통과했다.
- fixture 바이트, 정답 원문의 SHA-256, Python/TypeScript 근거 판정 함수가 이전과 같은지 확인했다. catalog 라우팅 메타데이터는 변경되었다. 2초 service_level 집계는 추가됐고 품질 floor는 같다.
- 새 문항은 첫 before 측정 전에 고정했다. 이미 내용을 확인한 작은 공개 평가셋으로서 blind holdout이 아니다. 문항별 예외·정답 경로 하드코딩·gate 변경은 하지 않았으며 중간 실패와 회귀도 보존했다.
- 원시 표본에는 판정 값, 시간, 선택 경로, top-5 짧은 발췌가 남는다. 전체 반환 본문을 모두 저장하는 형식은 아니므로 저장 JSON만으로 근거 판정을 완전히 재실행할 수는 없다. 재검증은 보존 소스와 fixture로 검색을 다시 실행해야 한다.
- 산출물: `output/search-languages-20260905/`. `before/`는 확대 평가 전 상태, `after/*-validated.json`은 최종 결과, 나머지 after 파일은 중간 결과다. `final-source/`와 `run-manifest.json`은 최종 소스 및 해시를 보존한다. 기존 `output/search-ab-20260905/`는 그대로 유지했다.
- 재현 CLI: [검색 벤치마크 가이드](search-benchmark.md). `--latency-budget-ms 2000 --cases D:/study/private-agent-airgap-mcp/tests/fixtures/coding-languages-v2.json`을 사용하고 RAG에서는 `--mcp-package-root D:/study/private-agent-airgap-mcp`를 지정한다. 실행은 순차적으로 수행한다.
