# 현재 코딩 RAG 구현 방식

작성 기준: 2026-09-07의 작업 트리. 클라이언트는 `D:/study/local_client`, 문서 MCP는 `D:/study/private-agent-airgap-mcp`의 수정 소스를 기준으로 한다. 설치된 MCP 패키지를 교체한 상태는 아니다.

현재 구현은 기존 Wiki 하이브리드 검색과 Airgap MCP의 Markdown 검색을 병렬로 실행하고, 양쪽 근거를 제한된 문맥 안에 배치하는 구조다. 이번 작업에서는 검색어 처리, 문서 범위 선택, 근거 발췌, 출처 배치, 시간 제한을 수정했다. 임베딩 모델 학습이나 새로운 검색 서버 구축은 수행하지 않았다.

**1. 전체 요청 흐름**

```mermaid
flowchart TD
    Q[사용자 질문] --> P[prepareRag: 클라이언트 deadline 생성]
    P --> W[Wiki: 기존 active index 검색]
    P --> M[MCP: search_docs fast 호출]
    W --> W1[BM25 · ngram · 설정상 활성화된 ANN]
    W1 --> W2[기존 순위 결합 · 선택적 graph · 최신 문서 검증]
    M --> M1[질의 정규화 · catalog 범위 선택]
    M1 --> M2[파일명 조건으로 선검색]
    M2 -->|후보 있음| M4[문서 읽기 · 절 점수 · 발췌]
    M2 -->|후보 없음 또는 선검색 대상 아님| M3[선택 범위에서 본문 검색]
    M3 --> M4
    W2 --> F[Wiki와 MCP 근거 배치]
    M4 --> F
    F --> C[기존 문맥 예산에 맞춰 조립]
    C --> R[근거 · 출처 · 버전 · 부분 결과 상태 전달]
```

진입점은 [ragPreparationService.ts](D:/study/local_client/src/ragPreparationService.ts)의 `prepareRag()`다. MCP 검색 Promise를 시작한 뒤 [ragWorker.ts](D:/study/local_client/src/workers/ragWorker.ts)의 `buildRagResult()`에 전달한다. 이 함수 안에서 Wiki 검색도 시작하여 두 결과를 함께 기다린다.

아래의 질의 치환과 파일명 선검색은 **MCP 경로**에 적용된다. Wiki가 동일한 한국어 치환 사전을 사용하는 것은 아니다.

**2. 검색 시간은 어떻게 제한하는가**

[searchBudget.ts](D:/study/local_client/src/searchBudget.ts)에 공통 유틸리티를 추가했다.

| 제한 | 코드의 현재 값 | 적용 방식 |
| --- | ---: | --- |
| 사용자 검색 목표 | 2,000ms | 측정·수용 기준 |
| 클라이언트 검색 예산 | 1,900ms | `searchDeadline()`으로 절대 종료 시각 계산 |
| Wiki BM25/ngram/ANN 종료 여유 | 150ms | 공통 deadline보다 먼저 기다림을 끝내 후속 검증 시간 확보 |
| Wiki graph 종료 여유 | 80ms | 공통 deadline 기준 |
| MCP 서버 내부 fast 검색 | 1,700ms | Python `perf_counter()` 기반 자체 deadline |
| MCP 설정 timeout | 기본 1,900ms | `mcpSearchTimeoutMs`, 허용 범위 100~1,900ms |

클라이언트 하위 단계에는 최초 deadline을 전달한다. 이미 더 짧은 deadline을 받은 단계가 새로 1.9초를 부여받지는 않는다. Python 서버는 클라이언트의 절대 시각을 전달받는 방식이 아니라, 서버에서 검색이 시작될 때 자체 1.7초 예산을 계산한다. 클라이언트의 timeout·취소가 바깥에서 추가로 적용된다.

`withinSearchBudget()`은 남은 시간이 없으면 작업을 시작하지 않고, 실행 중 만료되면 연결된 `AbortSignal`을 중단시킨 뒤 호출자의 대기를 끝낸다. 타이머와 abort listener는 완료 시 정리한다.

1.9초는 검색 대기 예산이다. 문맥 조립·기존 선택적 compaction·UI 전달·동기 코드·취소할 수 없는 native 작업 전체를 2초 안에 강제로 끝내는 장치는 아니다. 기존 벤치도 이 구분을 유지한다.

**3. Wiki 검색은 기존 기능을 재사용한다**

[wikiSearchStore.ts](D:/study/local_client/src/wikiSearchStore.ts)의 `searchWikiLanceHybrid()` 흐름은 다음과 같다.

1. 현재 활성 인덱스 manifest를 읽는다. 없거나 시간 안에 읽지 못하면 경고와 빈 결과를 반환한다.
2. BM25, ngram, 사용 설정에 따라 ANN을 병렬 실행한다. ANN에는 기존 질의 임베딩 생성이 포함된다.
3. 검색 채널의 후보를 문서 단위로 모아 기존 weighted RRF로 순위를 결합한다. 설정상 활성화된 기존 graph 검색도 제한된 범위에서 수행한다.
4. 문서 head와 revision을 확인하고 실제 근거 조각을 읽는다.
5. 일부 채널이 실패하면 완료된 채널의 후보로 후속 처리를 진행하면서 `sourceWarnings`를 남긴다. 후속 검증·본문 읽기까지 실패하면 결과가 비어 있을 수도 있다.

여기서 추가한 핵심은 공통 시간 예산과 취소 전달이다. 기존 Wiki 인덱스를 다시 만들거나 새 코드 그래프를 추가하지 않았다. 벤치에서는 기존 `multilingual-e5-small`과 active generation 2를 사용했지만, 제품의 모든 환경이 그 모델·generation에 고정되는 것은 아니다.

[embeddingHost.ts](D:/study/local_client/src/embeddingHost.ts)에서는 취소된 요청이 대기 큐에 있으면 제거한다. 이미 native 추론 중이라면 호출자의 대기만 종료하고 실행 중인 작업과 기존 watchdog은 유지한다. 검색 timeout 때문에 모델을 종료·재시작하거나 다음 추론을 동시에 추가 실행하지 않는다.

**4. MCP 질의를 검색 가능한 형태로 만든다**

[search_text.py](D:/study/private-agent-airgap-mcp/private_mcp/airgap_docs/search_text.py)와 [live_index.py](D:/study/private-agent-airgap-mcp/private_mcp/airgap_docs/live_index.py)의 `_query_terms()`가 담당한다.

| 처리 | 실제 동작 |
| --- | --- |
| 입력 정리 | NFKC 정규화, 앞뒤 공백 제거, 최대 4,000자 |
| 한국어 기술 용어 | 정적인 사전에서 최대 6개 항목을 치환. 예: `객체 수명 → object lifetime`, `정적 분석 → static analysis` |
| 미등록 한국어 | 그대로 남긴다. LLM 번역이나 형태소 분석은 없다 |
| 언어·버전 표기 | `Java21`을 띄어 쓰고, `C17`에는 C 라우팅 토큰, `C++20`에는 C++ 라우팅 토큰을 추가 |
| qualified identifier | `pathlib.Path`를 `pathlib`, `path`로, `std::span`을 `std`, `span`으로 분리. 최대 8개 구성요소 |
| 본문 검색어 | 언어명·버전 숫자·일반 불용어를 제외하고 최대 10개 유지 |
| 코드 키워드 예외 | 본문 검색에서 `using`을 유지하고 `errors.Is`처럼 식별자의 일부인 짧은 API 이름을 보존 |
| 후보 검색 anchor | 식별자를 찾으면 최대 3개를 우선 사용. 없으면 일반 검색어 사용 |

예를 들어 `Python 3.13 pathlib.Path resolve`는 라우팅에는 Python 정보를 남기고, 본문 검색에는 `pathlib`, `path`, `resolve` 같은 단어를 사용한다. `3.13`이라는 숫자가 본문에 반복되는 문서를 우선하는 것을 줄이기 위한 처리다. **Python 3.13 문서만 자동 선택한다는 뜻은 아니다.**

한국어 처리는 사전 문자열 치환이며 문맥을 이해하는 번역이 아니다. 사전 항목 순서, 표현 차이, 등록되지 않은 동의어의 영향을 받는다. 이 사전과 anchor 선택의 일반화는 아직 독립 평가로 확인하지 못했다.

**5. 어떤 문서 라이브러리를 찾을지 결정한다**

[search_routing.py](D:/study/private-agent-airgap-mcp/private_mcp/airgap_docs/search_routing.py)의 `CatalogSearchRouter`는 catalog에 있는 이름, 별칭, scope, 경로 토큰을 사용한다. 시작할 때 이 작은 메타데이터의 검색용 매핑을 만들며 원문 전체를 색인하지 않는다.

기존 점수 기준을 만족하는 라이브러리 중 1개를 우선 선택한다. 같은 계열의 언어 문서와 표준 라이브러리가 둘 다 후보 기준을 만족하면 나머지 1개도 선택한다. C#의 `/languages/csharp`와 `/stdlib/dotnet`은 같은 계열로 처리하며 .NET 쪽에 `c#`, `csharp` 별칭을 추가했다.

최대 검색 target은 2개다. 두 라이브러리를 선택하면 각각 scope 하나를 배정하고, 하나만 선택하면 기존 규칙에 따라 scope를 최대 두 개 사용할 수 있다. 언어와 표준 라이브러리를 무조건 둘 다 검색하는 것은 아니다. 조건을 만족하는 대상이 없으면 기존 `/local` fallback을 사용한다.

2026-09-07에 카탈로그 `routing_terms`를 추가했다. CodeQL/Cppcheck/Clang/javac 같은 도구명은 범위 선택에 사용하고, 다른 검색어가 있으면 API anchor·본문 검색어에서 제외한다. 도구명만 있는 질의는 유지한다. 이 설정이 있는 라이브러리에서 일반 설명 질의가 scope 하나를 선택하고 자리가 남으면 기존 `parent_scope_id`의 지침도 선택한다. 규칙 번호·API/검사기 ID가 있는 질의는 좁은 범위를 유지한다. 의미를 이해하는 질의 분류 모델은 없다.

**6. 파일명으로 먼저 범위를 좁힌다**

[catalog.json](D:/study/private-agent-airgap-mcp/private_mcp/airgap_docs/seed/catalog.json)의 다음 12개 항목에 `api_filename_lookup: true`를 설정했다. 2026-09-06 문서 보강에서는 Python 3.13의 language/stdlib, SE26 별도 항목, Clang을 추가해 총 16개가 사용한다. 요청당 선검색 횟수·문서 읽기 상한은 동일하다.

- 언어: Java, C, C++, C#, Python, Go.
- 표준 라이브러리: Java, C, C++, .NET, Python, Go.

질의의 식별자 구성요소와 본문 검색어에서 최대 6개 이름을 뽑는다. 선택한 라이브러리의 선언된 문서 루트 안에서 ripgrep에 `**/{name}.md`, `**/{name}-*.md` 조건을 주고 **그 파일의 본문도** 검색한다. 예를 들어 `pathlib`이면 `pathlib.md` 형태의 파일이 대상이 된다. 일반 scoped 검색은 기존 Markdown 확장자 조건을 사용한다.

이 선검색은 기본 scope보다 넓은 라이브러리 루트를 대상으로 할 수 있다. 대신 파일명 조건으로 본문을 읽을 대상을 좁힌다. 파일명 전체를 메모리에 상주시킨 인덱스는 없으며 요청마다 제한된 ripgrep 프로세스를 사용한다.

현재 분기 조건은 다음과 같다.

```text
선택한 최대 2개 라이브러리에서 파일명 선검색
    후보가 하나라도 있으면 → 그 후보로 문서 읽기와 순위 계산
    후보가 전혀 없으면     → 기존 scoped 본문 검색

scoped 검색까지 후보가 없고 target·시간 여유가 있으면
    → 기존 다음 scope 확장 경로를 한정적으로 사용
```

전체 후보가 비었는지를 기준으로 하므로, 한 라이브러리에서 후보가 나오면 다른 라이브러리의 일반 검색도 생략될 수 있다. 또한 파일명 선검색 후보가 의미적으로 충분한지를 검사하는 별도 품질 기준은 없다. 후보는 있었지만 최종 유용한 근거가 없는 경우에도 일반 검색을 다시 하지 않는다. 이것은 현재 구현의 제한이다.

최대 2개 선검색과 기존 최대 2개 scoped 검색이 같은 서버 deadline과 후보 상한을 공유한다. 선검색 프로세스들은 해당 요청 안에서 순차 실행한다. 이 상한은 한 fast 검색 호출 기준이며 앱 전체 동시 요청 수를 제한하는 설정은 아니다.

**7. 후보 문서를 읽고 근거가 될 절을 고른다**

`LiveDocsIndex.search_fast()`는 다음 상한 안에서 동작한다.

| 항목 | 현재 상한 |
| --- | ---: |
| 후보 레코드 | 256개 |
| 본문을 읽을 후보 문서 | 64개 |
| 문서당 본문 읽기 | 4MiB |
| 합계 본문 읽기 | 24MiB |
| ripgrep stdout / stderr | 호출당 2MiB / 64KiB |
| 한 문서에서 채택할 절 | 최대 2개 |
| 반환 결과 | 호출 요청에 따라 1~20개, 앱 MCP 기본 요청은 8개 |
| 한 결과 발췌 길이 | 최대 4,000자, 전체 token budget의 남은 양도 적용 |

선택 범위별로 후보 슬롯을 확보하고, 범위 안에서는 경로·빈도 순서로 정렬한 뒤 범위를 교대로 읽는다. 먼저 검색한 범위가 후보 256개·본문 64개를 독점하지 않게 하는 처리다. 같은 라이브러리의 두 scope도 별도 호출로 처리하되 기존 최대 2개 scoped 검색을 유지한다. 후보 점수에서 검색 루트 바깥의 공통 경로를 제외하고, 절 점수에서는 `sources/<corpus>/`를 제외한다. 하위 namespace/분류 경로는 유지한다.

본문은 기존 Markdown heading 경계로 나눈다. 그 다음 질의의 단어가 절에 얼마나 나타나는지 계산한다. 본문에 질의 단어가 하나도 없으면 제목이나 경로가 맞더라도 절 점수는 0이다. Markdown backtick을 제거한 문자열로 비교하며, 두 글자 이하 단어는 단어 경계도 검사한다.

현재 `_chunk_score()`의 주요 가산 규칙은 다음과 같다. 학습 모델의 점수가 아니라 코드에 정한 가중치다.

| 조건 | 점수 |
| --- | ---: |
| 본문에 나타난 서로 다른 검색어 | 단어당 +40 |
| 제목 일치 | 단어당 +30 |
| heading 경로 일치 | 단어당 +20 |
| 파일 경로 일치 | 단어당 +18 |
| tag 일치 | 단어당 +4 |
| 제목·heading·경로·본문 중 일치한 서로 다른 검색어 | 단어당 +16 |
| 모든 검색어가 위 일치 집합에 포함 | +80 |
| 전체 질의 문구 일치 | 제목 +100, 아니면 heading +80, 아니면 본문 +60 |

이 밖에 후보 점수는 최대 12, 단어 반복 횟수는 단어당 최대 12만 반영한다. 짧은 단어는 본문 일치 여부만 0/1로 반영한다. 점수가 높은 절을 문서당 최대 2개씩 남기고 전체 결과를 정렬한다.

수집기가 `airgap:generated-notice` / `airgap:metadata` 주석으로 표시한 공통 안내·출처 메타데이터는 원문 설명과 구분한다. 실제 설명이 일치하면 메타데이터 단어로 점수를 추가하지 않는다. 안내문이나 메타데이터에만 일치하는 결과는 최대 40점으로 남겨 규칙 ID·지원 정보 조회를 보존한다. 원문에는 표시와 내용을 그대로 유지한다. 공통 안내문은 제목 차이를 제외하고 한 번만 반환하며, 그 외에는 같은 라이브러리·판본에서 제목·코드를 포함한 본문 전체가 같은 경우만 중복으로 처리한다.

이 방식은 설명의 의미나 코드의 정확성을 판별하지 않는다. 같은 파일 안에서 질문과 단어가 많이 겹치는 다른 메서드가 정답 설명보다 먼저 나올 수 있다.

**8. 짧은 API 설명과 긴 절의 발췌를 처리한다**

`join_small_sections()`는 600자 이하의 2~6단계 heading 절 바로 뒤에 `Summary` 하위 절이 있는 경우 병합을 시작한다. 예를 들어 API 서명과 Summary 설명을 함께 전달하기 위한 처리다. 같은 부모에 속한 연속 하위 절을 전체 4,000자 안에서 결합하고, 형제 절이나 상위 절에 도달하면 멈춘다. 문서의 최상위 제목·서문과 일반 안내·보안 절을 무조건 합치지는 않는다.

`evidence_window()`는 긴 절의 앞부분만 자르는 대신, 질의 단어가 함께 나오는 연속 구간을 고른다. 최대 10개 단어에 대해 처음 64개 일치 위치까지만 확인한다. 후보 구간에서 서로 다른 검색어가 많이 포함된 곳을 선택하고, 가능하면 줄 경계를 살린다. 원문 일부를 잘라 반환하며 LLM 요약은 하지 않는다. 검색어가 매우 자주 등장하는 문서의 훨씬 뒤쪽 설명은 이 제한으로 놓칠 수 있다.

MISRA 질문은 별도로 `Rule 17.7 → RULE-17-7`, `Rule 8.2.4 → RULE-8-2-4`, `Directive 4.1 → DIR-4-1` 같은 2단/3단 식별자를 만든다. canonical 및 인쇄 표기의 전체 경계를 확인해 `8.2.4`와 `8.2.40` 등을 구별한다. 연도가 들어 있으면 판본 정보로 사용하고, 파일명에 연도가 명시된 후보는 그 연도가 일치하는지 확인한다. 규칙이 Markdown 표에 있으면 해당 행과 가능한 열 제목을 발췌한다. 연도가 없는 파일까지 판본 일치를 증명하거나, 상세 규칙을 실행 검사하는 기능은 아니다.

**9. Wiki와 MCP 결과를 최종 문맥에 배치한다**

[mcpRagSearch.ts](D:/study/local_client/src/mcpRagSearch.ts)는 읽기 전용 `search_docs`가 있으면 `mode: fast`로 한 번 호출한다. 해당 기능이 없는 legacy 서버에는 기존 `list_libraries`/`query_docs` 경로가 남아 있다. 반환된 `library_version`은 `[Documentation version: ...]`로 근거에 붙이고, 기존 결과별 문자 제한도 적용한다.

[ragWorker.ts](D:/study/local_client/src/workers/ragWorker.ts)의 `mergeExternalDocHits()`는 서로 다른 검색 엔진의 원점수를 직접 비교하지 않는다. 각 출처의 내부 순서와 기존 출처별 할당량을 유지한다.

- 기본 MCP 수집 상한은 8개다.
- Wiki 결과가 있으면 MCP 할당량은 전체 결과 한도의 대략 1/3이며 Wiki 자리를 최소 1개 남긴다. 예를 들어 결과 한도가 20이면 MCP는 최대 6개, 나머지는 Wiki다.
- Wiki가 없으면 MCP가 전체 결과 한도까지 사용할 수 있다.
- 각 출처의 **첫 번째 근거**만 보고 어느 출처를 먼저 배치할지 정한다. 질의에서 정규식으로 뽑은 최대 12개 코드 식별자가 근거의 앞 8,000자에 얼마나 등장하는지 비교한다. MCP가 더 많이 맞을 때 MCP부터 시작하고, 동률이면 Wiki부터 시작한다.
- 이후 출처별 순위를 번갈아 배치한다. 최종 위치 `i`에 `1 / (60 + i + 1)` 점수를 부여하여 후속 문맥 조립에서도 그 순서를 반영하도록 한다.

이 마지막 점수는 출처 간 신뢰도를 학습하거나 같은 문서를 양쪽에서 찾았는지 합의 점수를 계산하는 방식이 아니다. 정해진 배치 순서를 나타내는 값이다. 한 출처의 첫 결과가 나쁘면 뒤에 좋은 결과가 있어도 출처 시작 순서에 반영되지 않는다. AST로 코드를 해석하는 기능도 없다.

그 후 기존 모델별 문맥 예산·citation packing을 적용한다. 수집한 모든 근거가 최종 문맥에 그대로 남는 것은 아니므로 벤치는 검색 직후 결과와 최종 전달 결과를 구분한다.

**10. 부분 결과와 실패를 숨기지 않는다**

MCP 서버는 `partial`, `timed_out`, `routing.warning`을 반환한다. 후보·시간 제한에 걸린 경우에도 이미 얻은 근거가 반환될 수 있다. 취소된 ripgrep 프로세스는 종료와 회수를 시도하며 실패 상태도 기록한다.

Wiki는 검색 채널별 `sourceWarnings`를 남긴다. 최종 RAG는 Wiki 경고, MCP 오류, MCP 부분 결과·timeout 중 하나라도 있으면 `retrieval_partial`을 표시한다. Agentic Wiki 도구에도 부분 결과와 경고를 연결했다. 문맥에 근거가 있다는 것과 완전한 검색에 성공했다는 것은 별도로 다룬다.

MCP 원본 응답에는 선택 scope, 파일명 선검색 루트·단어, ripgrep 호출 수, 읽은 문서 수, route/ripgrep/hydrate/rank 시간이 들어간다. 클라이언트 trace는 별도 정제 과정을 거치므로 원본 진단 필드가 모두 그대로 유지되는 것은 아니다.

**11. 언어 버전과 정적 분석의 지원 범위**

Java 21, C17/C++17 이상, Python 3.13 이상, Go 지원 버전, C# 여러 버전이라는 기준을 문서에 기록했다. 런타임 검색에는 질의의 버전 표기를 정리하고 근거 문서의 catalog 버전을 전달하는 처리가 있다. 특정 JDK·Python·.NET 버전의 API만 강제로 검색하거나 호환성을 판정하는 엔진은 없다.

2026-09-06 문서 보강 후 개발 MCP의 기본 Java 언어 사양은 SE21이며 API는 기존 JDK21이다. SE26은 별도 항목으로 보존했다. Python 3.13.15 문서군을 추가해 `Python 3.13` 질의로 선택하며, 버전 없는 질의는 기존 3.14를 사용한다. Go 1.26, C# current/.NET 11 등은 기존 상태다. 프로젝트의 `pom.xml`, Gradle, CMake, `csproj`, `pyproject.toml`, `go.mod` 등을 확인하도록 Agentic 지침을 보강했지만, 이를 자동 분석하는 새 프로필 파서는 만들지 않았다. 보강 범위와 검증 한계는 [별도 보고서](coding-doc-supplement-20260906.md)에 기록했다.

lint·정적 보안 분석·MISRA 검사는 기존 terminal/Serena와 설치된 분석기를 필요할 때 실행하도록 지침을 추가한 수준이다. 새로운 분석기나 상주 검증 서비스를 설치하지 않았다. MCP가 규칙 설명을 반환하는 것은 코드 검사가 통과했다는 뜻이 아니다.

**12. 검증 상태와 과적합 우려**

기본 검색 오류와 시간·취소 동작에는 실행 가능한 테스트를 추가했다. 반면 한국어 사전, 파일명 우선 검색, Summary 결합, 출처 시작 순서 등은 공개된 개발용 문항의 실패를 보면서 수정했다. 이 규칙들이 처음 보는 실제 질문에도 유효한지는 독립 평가로 확인하지 못했다.

확대 평가의 83.3%는 개발용 24문항에서의 Hit@5다. 언어별 4문항의 100%를 해당 언어 전체의 정확도로 해석하지 않는다. 기존 Java 자원 관리 등 개별 회귀도 남아 있다. 구현의 설명과 검증된 성능 범위를 구분해야 한다.

관련 자료:

- [TODO와 남은 작업](D:/study/local_client/todo.md)
- [개발용 평가 결과·회귀·측정 한계](D:/study/local_client/docs/search-languages-20260906.md)
- [벤치마크 실행 및 판정 방법](D:/study/local_client/docs/search-benchmark.md)
- [언어 버전과 프로젝트 검증 기준](D:/study/local_client/docs/agentic-local-verification.md)
