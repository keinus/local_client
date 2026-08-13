# Airgap MCP 메타데이터 기반 범위 검색 설계

**작성일:** 2026-08-13

**상태:** 승인됨 (2026-08-14)

**대상 저장소:** `local_client`, `private-agent-airgap-mcp`

## 1. 목적

Chat RAG에서 Private Airgap Docs MCP가 대형 문서 라이브러리를 통째로 `ripgrep` 검색하다가 8초 전역 제한에 도달하는 문제를 해결한다.

핵심 방식은 문서 본문을 읽거나 별도 모델을 호출하지 않고, 패키지 카탈로그에 선언된 라이브러리·하위 폴더 메타데이터를 시작 시 역색인으로 컴파일한 뒤 질의 토큰으로 검색 범위를 최대 두 개의 관련 scope로 제한하는 것이다.

이 설계는 다음 두 문제를 함께 해결한다.

1. MCP 내부 검색 자체가 8초를 소비하지 않도록 실제 파일 탐색 범위를 줄이고 자체 마감 시간을 둔다.
2. Desktop Chat의 Wiki 검색과 MCP 검색을 동시에 시작해 두 검색 시간이 합산되지 않게 한다.

## 2. 관측된 현상과 원인

최근 Chat RAG 추적은 다음과 같았다.

- 전체: 11,213ms
- Wiki 검색: 3,122ms
- MCP: 8,007ms
- MCP worker: 8,007ms
- BM25: 1,000ms
- FTS: 668ms
- Vector: 164ms
- Graph: 1,947ms

MCP 상세 추적에서는 다음 차이가 확인되었다.

- `airgap_llm_sast`: 기존 프로세스를 재사용했고 tool discovery 없이 약 3ms에 완료
- `private_airgap_docs`: 기존 프로세스를 재사용했지만 요청이 8,007ms에 취소

따라서 주원인은 MCP 프로세스 시작이나 tool discovery가 아니다. 동일한 실제 질의를 라이브 라이브러리에 직접 실행한 결과는 다음과 같았다.

| 검색 범위 | 첫 실행 | OS 파일 캐시가 데워진 후 |
|---|---:|---:|
| `/local` | 20.6ms | - |
| `/frameworks/go-services` | 24.1ms | - |
| `/languages/csharp` | 10,573.9ms | 약 284ms |

C# 첫 실행에서는 `ripgrep`만 약 10,409ms가 걸렸고, 368개 후보 중 최대 64개 문서를 읽었다. C# 라이브러리는 Markdown 1,032개, 약 7.66MB이며 전체 패키지는 Markdown 34,804개, 약 310MB이다.

결론은 다음과 같다.

- 현재의 앱 시작 시 MCP warm-up은 프로세스와 연결만 준비하며 문서 파일을 OS 캐시에 올리지는 않는다.
- 첫 검색에서 발생하는 다수의 작은 파일 열기와 메타데이터 I/O가 병목이다.
- 전체 310MB와 34,804개 파일을 시작 시 미리 읽는 방식은 시작 비용이 크고 OS 캐시 퇴거에 따라 효과가 불안정하다.
- 병렬화만 적용하면 체감 총시간은 줄 수 있지만, 넓은 MCP 검색은 여전히 8초에 취소된다.

## 3. 목표와 성공 기준

### 3.1 기능 목표

- Chat 검색은 단일 MCP tool 호출로 라이브러리와 하위 scope를 선택하고 검색한다.
- 폴더 선택은 카탈로그 메타데이터와 결정적 토큰 규칙만 사용한다.
- 라우팅 단계에서는 문서 파일을 열거나 임베딩, LLM, 외부 네트워크를 사용하지 않는다.
- 기존 Agentic 명시 검색과 기존 패키지를 깨지 않는다.
- MCP가 실패하거나 시간 제한에 걸려도 Wiki와 다른 MCP 결과는 유지한다.

### 3.2 성능 기준

- 메타데이터 라우팅 p95: 5ms 미만
- warm 상태의 Chat Private Docs fast 검색 p95: 500ms 미만
- OS 파일 캐시가 비어 있는 대표 대형 라이브러리 질의: 2.5초 미만
- MCP 서버 내부 fast 검색 마감: 2,000ms
- 앱의 Private Docs 전용 취소 guard: 2,500ms
- 앱의 8초 전역 MCP 제한까지 Private Docs 요청을 끌지 않고, 내부 마감 시 부분 결과 또는 빈 구조화 결과를 반환
- Wiki와 MCP의 결합 대기시간은 원칙적으로 `max(Wiki, MCP) + 결합 오버헤드`이며 두 시간을 합산하지 않음

라우터 단독 시제품에서는 200개 scope와 100,000회 라우팅 평균이 약 0.113ms였다. 이 수치는 성공 판정값이 아니라 메타데이터 역색인 방식의 비용이 파일 검색에 비해 무시할 수준임을 확인한 참고값이다.

### 3.3 비목표

- 모든 문서 본문을 메모리나 OS 파일 캐시에 미리 적재하지 않는다.
- 이 변경에서 SQLite FTS 인덱스를 패키지에 추가하지 않는다.
- 의미 임베딩 모델이나 LLM 기반 폴더 분류기를 추가하지 않는다.
- 기존 `query_docs`의 명시적 라이브러리 검색 의미를 바꾸지 않는다.
- 새 UI나 사용자 설정 화면을 만들지 않는다. 기존 RAG trace를 확장하는 것으로 충분하다.

## 4. 검토한 대안

### 4.1 선택: 명시적 catalog scope + 역색인 라우터

카탈로그가 라이브러리별 검색 scope, glob, 별칭, 기본 scope를 선언한다. MCP 초기화 시 별칭 토큰에서 scope ID로 가는 역색인을 만든다.

장점은 결정적이고, 패키지 용량 증가가 매우 작으며, 검색 전에 파일을 스캔하지 않는다는 점이다. 동의어와 한국어 표현을 명시할 수 있고, 검색 범위를 테스트로 고정할 수 있다.

단점은 새 대형 라이브러리를 추가할 때 scope 메타데이터도 관리해야 한다는 점이다.

### 4.2 대안: 폴더명 자동 휴리스틱

폴더 경로의 단어만 토큰화하면 카탈로그 작성량은 줄지만 `asynchronous-programming`과 `async`, `language-integrated-query`와 `LINQ`처럼 경로에 직접 나타나지 않는 동의어를 놓친다. 폴더 구조 변경에도 취약하다.

폴더명은 낮은 가중치의 보조 토큰으로는 사용하되 유일한 라우팅 정보로 사용하지 않는다.

### 4.3 대안: 사전 생성 SQLite FTS

첫 검색의 다중 파일 I/O를 가장 안정적으로 제거할 수 있다. 그러나 인덱스 파일로 배포 크기가 커지고, 패키징·버전 동기화·증분 갱신 복잡도가 추가된다. 현재 병목은 관련 폴더를 좁히는 것만으로 먼저 해결할 여지가 크므로 이번 범위에서는 제외한다.

scope 방식으로도 대표 cold 질의가 2.5초 목표를 지속적으로 넘는 경우에만 다음 단계로 재검토한다.

### 4.4 대안: 앱 시작 후 전체 문서 prewarm

전체 패키지를 읽어 OS 캐시를 채우는 방식은 시작 시 약 310MB, 34,804개 파일에 대한 I/O를 유발한다. 다른 앱과 메모리 압력에 의해 캐시가 퇴거될 수 있어 성능 보장도 어렵다. 프로세스와 라우터 초기화만 warm-up하고 본문 전체 prewarm은 하지 않는다.

## 5. 제안 아키텍처

```mermaid
flowchart LR
    Q["Chat 질의"] --> P["Wiki와 MCP를 동시에 시작"]
    P --> W["기존 Wiki 하이브리드 검색"]
    P --> S["Private Docs search_docs 1회 호출"]
    S --> N["NFKC·casefold·기술 토큰 정규화"]
    N --> R["catalog 역색인 lookup"]
    R --> T["최대 2개 library/scope target"]
    T --> G["scope 제한 ripgrep"]
    G --> H["전역 후보 cap으로 hydrate·rank"]
    H --> O["결과 + routing/timing/partial 상태"]
    W --> M["RAG 결과 결합"]
    O --> M
```

구성 요소는 세 부분이다.

1. `private-agent-airgap-mcp`: scope 메타데이터, 라우터, 제한 검색, `search_docs` tool을 제공한다.
2. `local_client` MCP 연동: `search_docs` capability가 있으면 한 번 호출하고, 구버전 패키지는 기존 호출 방식으로 fallback한다.
3. `local_client` Chat IPC: Wiki와 MCP payload 준비를 병렬로 시작한다.

## 6. 카탈로그 메타데이터

대형 라이브러리는 기존 라이브러리 항목에 다음 개념을 추가한다.

```json
{
  "id": "/languages/csharp",
  "title": "C#",
  "aliases": ["c#", "csharp", "씨샵"],
  "document_count": 1032,
  "byte_size": 7660000,
  "fast_broad_allowed": false,
  "fast_default_scopes": ["tour", "fundamentals"],
  "search_scopes": [
    {
      "id": "linq",
      "globs": ["sources/microsoft-learn-dotnet/docs/csharp/linq/**/*.md"],
      "aliases": ["linq", "language integrated query", "groupby", "group join", "쿼리 구문"],
      "priority": 30
    },
    {
      "id": "async",
      "globs": ["sources/microsoft-learn-dotnet/docs/csharp/asynchronous-programming/**/*.md"],
      "aliases": ["async", "await", "task", "asynchronous", "비동기"],
      "priority": 30
    }
  ]
}
```

필드 의미는 다음과 같다.

- `search_scopes`: 검색 가능한 하위 범위를 선언한다. glob은 패키지 제작자가 정하며 사용자 질의로 만들지 않는다.
- `aliases`: 제품에서 실제로 사용되는 기술명, 약어, 영문 동의어, 필요한 한국어 표현이다.
- `fast_default_scopes`: 확신도 있는 scope가 없을 때 검색할 작은 개요 범위다.
- `fast_broad_allowed`: scope 없이 전체 라이브러리를 fast 검색해도 되는 작고 검증된 라이브러리에만 명시적으로 `true`를 준다.
- `document_count`, `byte_size`: 패키지 빌드 시 기록하는 관측·검증용 값이다. 런타임에 이를 얻기 위한 파일 스캔은 하지 않는다.
- `priority`: 동일 점수에서 제품상 대표성이 높은 scope를 안정적으로 선택하기 위한 작은 tie-breaker다. 질의 일치 점수를 대신할 수 없다.

패키지 검증기는 다음을 검사한다.

- scope ID는 라이브러리 내부에서 유일하다.
- 모든 glob의 정규화된 실제 경로가 해당 seed 또는 local root 아래에 있다.
- `fast_broad_allowed: false`인 fast 검색 대상은 하나 이상의 scope와 기본 scope를 가진다.
- 기본 scope ID가 실제 scope를 참조한다.
- 빈 별칭, 중복 정규화 별칭, 존재하지 않는 glob은 빌드 또는 smoke 단계에서 실패한다.

## 7. 토큰 정규화와 범위 선택

### 7.1 정규화

질의는 다음 순서로 처리한다.

1. Unicode NFKC 정규화
2. Unicode-aware casefold
3. `c#`, `c++`, `.net`, `asp.net`, `groupby` 같은 기술 표기를 보존하는 `[\w#+.:-]{2,}` 계열 규칙으로 토큰 추출
4. 영문과 한국어의 짧은 불용어 제거
5. 첫 등장 순서를 유지해 중복 제거
6. 최대 24개 토큰으로 제한

한국어 형태소 분석기는 사용하지 않는다. 기술 검색은 카탈로그에 `비동기`, `쿼리 구문`처럼 실제 표현을 별칭으로 넣고 NFKC·casefold·정확 토큰 및 구문 일치로 처리한다. 이 방식은 빠르고 오프라인 패키지에서 결과가 재현된다.

### 7.2 시작 시 역색인

MCP initialize 단계에서 카탈로그만 읽어 다음 맵을 메모리에 만든다.

- 정규화된 전체 alias phrase → library/scope postings
- alias를 구성하는 개별 token → library/scope postings
- library ID, title, alias → library postings
- scope ID와 폴더명 토큰 → 낮은 가중치의 scope postings

본문이나 디렉터리는 이 단계에서 열지 않는다. 카탈로그가 변경되지 않는 한 프로세스 수명 동안 동일한 인덱스를 재사용한다.

질의에서는 최대 24개 토큰으로 catalog의 최대 alias 길이까지만 연속 n-gram을 만들고 phrase 맵을 조회한다. 그 뒤 개별 token posting을 조회한다. 따라서 비용은 전체 scope 수가 아니라 질의 토큰 수와 실제로 맞은 posting 수에 비례한다.

### 7.3 점수 규칙

라우터는 전체 scope 목록을 매번 순회하지 않고 질의의 phrase와 token에 해당하는 posting만 합산한다. 기본 가중치는 다음과 같다.

| 일치 종류 | 점수 |
|---|---:|
| 정규화된 alias phrase 전체 일치 | +100 |
| 기술 기호를 포함한 단일 alias 토큰 정확 일치 | +40 |
| alias의 모든 토큰이 질의에 존재 | +30 |
| 일반 alias 토큰 일치 | 토큰당 +10 |
| library ID/title/alias 일치 | +20 |
| scope ID 또는 폴더명 토큰 일치 | 토큰당 +4 |
| catalog priority tie-breaker | 최대 +3 |

`task`, `guide`, `reference`처럼 여러 scope에 넓게 나타나는 토큰은 posting 빈도에 따라 일반 토큰 점수를 낮추거나 0으로 만든다. 정확한 phrase와 `c#`, `.net`, `linq` 같은 구별력이 높은 기술 토큰은 감쇠하지 않는다.

초기 상수는 `MIN_LIBRARY_SCORE=20`, `MIN_SCOPE_SCORE=30`, `SECOND_TARGET_MARGIN=15`로 둔다. 일반 alias 토큰이 8개 이상의 scope posting에 등장하면 라우팅 점수를 0으로 만들며, 기술 기호 토큰과 전체 alias phrase 일치는 이 규칙에서 제외한다. 동점은 점수, catalog priority, library ID, scope ID 순서로 결정해 실행마다 같은 결과를 낸다.

### 7.4 선택 상한과 확신도

- fast 모드의 검색 target은 library/scope 쌍을 합쳐 최대 2개다.
- scope 별칭 posting은 소속 library에도 점수를 주므로 `LINQ`처럼 라이브러리명이 없는 질의도 C# library를 함께 식별한다.
- library는 최소 20점, scope는 최소 30점을 만족해야 직접 선택한다.
- library는 식별됐지만 scope가 30점에 못 미치면 전체 라이브러리를 열지 않고 해당 라이브러리의 `fast_default_scopes`를 점수·priority 순으로 선택한다.
- 두 번째 target은 각 최소 점수를 만족하고 최고 target과의 점수 차이가 15점 이내일 때만 포함한다.
- `fast_broad_allowed: true`인 소형 라이브러리만 scope 없는 전체 검색 target이 될 수 있다.
- 어떤 패키지 library도 식별되지 않으면 기존 로컬 문서 검색을 보존하기 위해 `/local`의 catalog 선언 scope 또는 fast-safe root만 마지막 fallback으로 선택한다. `/local`도 전체 2초 마감과 후보 cap을 따르며, 안전한 선언이 없으면 패키지 전체를 대신 검색하지 않고 빈 결과를 반환한다.
- target 수와 위 상수는 fixture 테스트로 변경을 감지한다. 실제 질의 fixture를 갱신하지 않은 임의 tuning은 허용하지 않는다.

예상 예시는 다음과 같다.

| 질의 일부 | 선택 target |
|---|---|
| `C# LINQ GroupBy` | `/languages/csharp:linq` |
| `C# async await cancellation` | `/languages/csharp:async` |
| `Go 서비스 graceful shutdown` | `/frameworks/go-services`의 lifecycle 관련 scope |
| `C#을 처음 배우는 순서` | C#의 `tour`, 필요 시 `fundamentals` |

## 8. MCP tool 계약

### 8.1 새 `search_docs`

Chat 통합 검색용으로 다음 의미의 tool을 추가한다.

```text
search_docs(
  query: string,
  mode: "fast" = "fast",
  max_results: integer = 20
)
```

- `query`는 서버가 직접 정규화한다. 클라이언트가 보낸 토큰을 신뢰하지 않는다.
- 초기 버전의 `mode`는 `fast`만 허용한다. 자세한 명시 검색은 기존 `query_docs`를 사용한다.
- `max_results`는 서버 상한을 넘을 수 없다.
- 한 호출 안에서 라이브러리 선택, scope 선택, `ripgrep`, hydrate, rank를 끝낸다.
- 기존처럼 `list_libraries` 후 여러 `query_docs`를 호출하지 않으므로 stdio 서버의 직렬 요청 큐에서 호출이 누적되지 않는다.

논리적 반환값에는 최소한 다음 상태가 포함된다.

```json
{
  "results": [],
  "partial": false,
  "timed_out": false,
  "fallback_used": false,
  "routing": {
    "selected": [
      {"library_id": "/languages/csharp", "scope_id": "linq"}
    ]
  },
  "timing_ms": {
    "route": 1.0,
    "ripgrep": 120.0,
    "hydrate": 4.0,
    "rank": 1.0,
    "total": 130.0
  }
}
```

MCP content에는 사용자에게 주입할 결과 본문과 출처만 포함하고, 위 진단 정보는 구조화 결과 또는 앱 내부 trace 메타데이터로 전달한다.

### 8.2 기존 tool 호환성

- `list_libraries`, `query_docs`, `/misra` 동작은 유지한다.
- Agentic UI에서 사용자가 라이브러리를 명시한 검색은 `query_docs`를 계속 사용하므로 thorough 검색 의미가 바뀌지 않는다.
- `local_client`는 discovery 결과에 `search_docs`가 있으면 새 경로를 사용한다.
- 설치된 0.5.22 등 구버전 패키지에 `search_docs`가 없으면 현재의 `list_libraries` + `query_docs` 경로로 fallback한다.
- capability fallback은 버전 문자열 비교가 아니라 실제 tool 존재 여부로 판단한다.

## 9. 제한 검색 실행

### 9.1 검색 예산

fast 요청 하나는 다음의 공유 예산을 사용한다.

- 서버 벽시계 마감: 2,000ms
- target: 최대 2개
- hydrate 후보: 모든 target을 합쳐 최대 64개
- 최종 결과: 기본 20개, 서버 상한 이내
- scope 확장: 최초 검색이 0건이고 시간이 남을 때 최대 한 번

target마다 64개를 읽지 않고 요청 전체에 하나의 후보 cap을 적용한다. 여러 glob이 같은 라이브러리 root 아래 있으면 하나의 제한된 `ripgrep` 명령으로 합친다. 서로 다른 root라서 명령이 둘 필요한 경우에도 같은 마감과 후보 예산을 공유한다.

### 9.2 제한적 fallback

- 확신도 있는 scope가 없으면 `fast_default_scopes`만 검색한다.
- 선택 scope에서 결과가 0건이면 남은 시간이 충분할 때만 선언된 parent 또는 두 번째 기본 scope로 한 번 확장한다.
- fast 모드에서는 `fast_broad_allowed: false`인 라이브러리 전체 glob으로 확장하지 않는다.
- 메타데이터가 불완전한 대형 라이브러리는 느린 전체 검색을 시도하지 않고 `partial: true`와 진단 코드를 반환한다.

### 9.3 취소와 subprocess 종료

Python MCP 서버가 요청 마감 시간을 소유한다. 각 `ripgrep` subprocess는 남은 시간보다 짧은 timeout으로 실행하고, timeout 또는 클라이언트 취소 시 자식 프로세스를 종료한 뒤 결과를 반환한다. 앱의 취소만 기다리면서 `ripgrep`이 백그라운드에 남지 않게 한다.

마감 전까지 얻은 안전한 결과가 있으면 `partial: true`, `timed_out: true`로 반환한다. 결과가 없더라도 구조화된 빈 응답을 반환해 stdio 요청을 끝낸다.

## 10. Desktop Chat 통합

현재 Desktop Chat IPC 경로는 `prepareMcpRagPayload`를 먼저 `await`한 뒤 Wiki의 `buildRagResult`를 실행해 두 시간이 합산된다. provider 경로에서 이미 사용하는 패턴과 동일하게 다음 순서로 바꾼다.

1. `externalPayloadPromise = prepareMcpRagPayload(...)`로 MCP 검색을 시작한다.
2. promise를 즉시 await하지 않고 `buildRagResult`에 전달한다.
3. `buildRagResult`가 Wiki 로컬 검색과 MCP 검색을 겹쳐 실행하고 결합 시점에만 기다린다.

`searchAirgapDocs`는 다음 순서로 동작한다.

1. warm 상태에서 캐시된 capability를 확인한다.
2. `search_docs`가 있으면 질의당 한 번 호출한다.
3. 없으면 구버전 호출 방식으로 fallback한다.
4. 새 서버와 legacy 서버 모두 Private Docs 전용 2,500ms guard로 감싼다. 새 서버는 2,000ms 안에 스스로 종료하고, 응답하지 않는 구버전만 앱이 취소한다.
5. 동기식 legacy 서버가 취소 후 100ms 안에 idle로 돌아오지 않으면 Private Docs 자식 프로세스만 재시작한다. 다른 MCP 서버나 Chat 작업은 종료하지 않는다.
6. Private Docs 실패는 서버 단위로 격리하고 SAST 등 다른 MCP payload를 보존한다.

병렬화는 MCP 내부 개선을 대체하지 않는다. 새 서버는 2초 내부 마감과 scope 제한을 지키고, Chat은 그 결과를 Wiki와 병렬로 기다린다.

## 11. 시작 시 warm-up

기존 MCP manager의 앱 시작 warm-up은 유지한다. 추가되는 작업은 카탈로그 JSON을 읽어 작은 역색인을 만드는 것뿐이다.

- MCP 프로세스 시작
- initialize 및 tool discovery
- catalog schema 검증
- phrase/token posting 컴파일

문서 본문 읽기, 전체 디렉터리 순회, `ripgrep` 실행은 warm-up에 포함하지 않는다. 따라서 앱 시작 시간과 디스크 사용량을 예측 가능하게 유지한다.

## 12. 관측 가능성

MCP와 앱 trace에 다음 필드를 기록한다.

- `route_ms`
- 선택한 `library_id`, `scope_id`
- 고려한 posting 수와 선택 target 수
- catalog에 기록된 선택 범위의 예상 문서 수
- `ripgrep_ms`
- 후보 수와 실제 hydrate 문서 수
- `partial`, `timed_out`, `fallback_used`
- 새 tool 사용 또는 legacy fallback 여부
- MCP 검색과 Wiki 검색의 시작·종료 시각 또는 overlap 시간

기본 trace에는 원문 질의, 문서 본문, 비밀 키, 사용자 로컬 절대경로를 기록하지 않는다. 라이브러리와 scope ID는 패키지의 공개 식별자만 사용한다.

## 13. 보안과 경로 안전성

- 검색 path와 glob은 서명·배포된 catalog 값에서만 온다.
- 사용자 query 토큰을 path 문자열로 조합하지 않는다.
- catalog load 시 모든 root와 glob을 정규화하고 허용된 seed 또는 local root 내부인지 확인한다.
- junction, symlink, `..` 등으로 root 밖으로 나가는 경로는 거부한다.
- 기존 read-only tool annotation과 경로 allowlist를 유지한다.
- subprocess에는 인자 배열을 사용하고 shell 문자열 보간을 하지 않는다.
- 오류 메시지와 trace에서 로컬 절대경로 및 민감한 질의 내용을 redaction한다.

## 14. 오류 처리

| 상황 | 동작 |
|---|---|
| 일치하는 scope 없음 | 작은 기본 scope만 검색, 전체 대형 라이브러리 검색 금지 |
| 선택 scope 결과 0건 | 시간이 남으면 선언된 범위로 한 번만 확장 |
| `ripgrep` 실패 | 해당 target을 실패 처리하고 다른 target의 결과는 유지 |
| 내부 2초 마감 | 자식 프로세스를 종료하고 부분 또는 빈 구조화 결과 반환 |
| 새 tool 없음 | legacy tool 호출로 fallback |
| legacy 요청이 2.5초 초과 | 앱이 Private Docs 요청만 취소하고, 계속 busy이면 해당 자식 프로세스만 재시작 |
| Private Docs 서버 실패 | Wiki, SAST 등 다른 근거는 정상 결합 |
| catalog 무효 | 잘못된 라이브러리를 fast 검색에서 제외하고 명확한 진단 기록 |
| 클라이언트 취소 | 실행 중 subprocess까지 종료하고 추가 hydrate 중단 |

## 15. 테스트 전략

### 15.1 `private-agent-airgap-mcp` 단위 테스트

- NFKC와 casefold 정규화
- `C#`, `C++`, `.NET`, `ASP.NET`, `GroupBy`, 한국어 토큰 보존
- 불용어 제거, 중복 제거, 24개 상한
- catalog에서 phrase/token 역색인 생성
- `LINQ` → C# `linq`, `async/await` → C# `async` 등 fixture 라우팅
- ambiguous token의 posting 감쇠와 최소 확신도
- 최대 target 2개 및 두 번째 target margin
- low-confidence 기본 scope fallback
- `fast_broad_allowed` 정책
- glob 경로 containment와 symlink/junction 방어
- 전역 후보 64개 상한
- 내부 마감 시 partial 응답 및 `ripgrep` 종료
- `search_docs` schema와 read-only annotation
- 기존 `query_docs` 회귀 테스트

실제 시간에 민감한 단위 테스트 대신 fake clock과 recording search runner를 사용한다. 선택되지 않은 폴더가 search runner에 전달되지 않았음을 직접 검증한다.

### 15.2 패키지 smoke 및 benchmark

- 모든 catalog scope glob이 실제 파일을 하나 이상 가리키는지 검증
- 대형 라이브러리가 fast 정책 메타데이터를 갖는지 검증
- 실제 C# cold/warm 대표 질의 benchmark
- 선택한 scope 밖 파일이 candidate에 포함되지 않는지 검증
- cold 대표 질의 2.5초 및 warm p95 500ms 목표 확인
- 서버 요청이 8초 전역 timeout까지 남지 않는지 검증
- 빌드 zip을 설치한 실제 stdio MCP 프로세스에서 단일 `search_docs` 호출 확인

### 15.3 `local_client` smoke 테스트

- 새 capability 발견 시 `search_docs` 한 번만 호출
- 새 capability가 없으면 legacy 호출로 fallback
- 2.5초를 넘은 동기식 legacy 요청이 다른 MCP 서버에 영향을 주지 않고 취소·재시작됨
- partial 또는 timeout 구조화 결과 파싱
- Private Docs 실패 시 SAST와 Wiki 결과 유지
- Desktop IPC에서 Wiki와 MCP 작업 시간이 실제로 overlap
- RAG trace에 routing/timing 필드가 포함되고 원문과 로컬 절대경로는 노출되지 않음
- 기존 Agentic 명시 `query_docs` 검색 회귀 없음

## 16. 배포와 호환성

1. `private-agent-airgap-mcp`에 catalog schema, 라우터, `search_docs`, 테스트를 추가한다.
2. 현재 source 버전 0.5.23의 다음 패치 버전인 0.5.24로 패키징한다.
3. `local_client`에 capability 기반 새 경로와 legacy fallback을 추가한다.
4. Desktop Chat IPC의 Wiki/MCP 병렬 시작을 적용한다.
5. 새 MCP zip을 앱에 import해 실제 stdio smoke와 cold benchmark를 수행한다.
6. 성공 기준을 충족한 뒤 문서와 배포 자산을 갱신한다.

`local_client`와 MCP 패키지의 배포 시점이 달라도 동작해야 한다.

- 새 앱 + 구 패키지: legacy fallback
- 새 앱 + 새 패키지: 단일 `search_docs`
- 구 앱 + 새 패키지: 기존 `list_libraries`, `query_docs`가 유지되므로 기존 동작

## 17. 예상 위험과 완화

### 별칭 누락

폴더는 정확히 좁혔지만 관련 scope를 못 찾을 수 있다. 대표 질의 fixture를 catalog 옆에 두고 모든 fixture가 기대 target으로 라우팅되는지 검증한다. 운영 trace의 익명화된 scope 선택·fallback 빈도를 통해 별칭 보강 필요성을 찾는다.

### 지나치게 좁은 범위

최대 두 target과 한 번의 제한 확장으로 recall이 줄 수 있다. 정확 phrase를 강하게 반영하고, 첫 검색이 0건이면 선언된 parent/default scope로 한 번 확장한다. fast 모드의 품질이 부족한 특정 작업은 기존 명시 `query_docs`를 사용할 수 있다.

### catalog 유지보수 비용

모든 작은 라이브러리를 세분화하지 않는다. broad 검색이 검증된 소형 라이브러리는 `fast_broad_allowed`로 유지하고, 대형 또는 실제 cold 지연이 큰 라이브러리부터 scope를 선언한다. 패키지 빌드 검증이 누락과 깨진 glob을 즉시 잡는다.

### cold 파일 I/O 잔존

선택 scope 자체가 지나치게 크면 첫 검색은 여전히 느릴 수 있다. scope별 예상 문서 수와 실제 `ripgrep_ms`를 trace하고, 큰 scope는 하위 scope로 나눈다. 이 방식으로도 목표를 만족하지 못할 때만 prebuilt SQLite FTS를 후속 설계로 검토한다.

## 18. 결정 요약

- 앱 시작 시 MCP 프로세스와 catalog 라우터만 준비한다.
- 문서 전체 prewarm은 하지 않는다.
- catalog의 명시적 scope와 별칭을 토큰 역색인으로 컴파일한다.
- Chat은 `search_docs` 한 번으로 최대 두 scope만 검색한다.
- fast 검색은 2초 내부 마감, 전역 후보 64개, 한 번의 제한 확장을 가진다.
- 대형 라이브러리는 scope 없이 전체 검색으로 fallback하지 않는다.
- 기존 `query_docs`와 구버전 패키지는 호환한다.
- Desktop Chat은 Wiki와 MCP를 병렬 시작한다.
- 실제 cold benchmark가 목표를 못 맞출 때만 SQLite FTS를 다음 단계로 검토한다.
