# 개인 기록 (Private Archive)의 RAG 구현 상세 보고서

> 현재 검색 구조(2026-10-17, v0.7.0): SQLite는 Wiki 원본, revision, freshness, 상태와 durable projection queue를 관리하는 control plane이다. 일반 Wiki/RAG/Agentic 검색 읽기는 LanceDB active generation만 사용한다. LanceDB에서 ANN, BM25 FTS, n-gram FTS, scalar/label-list filter, 벡터 우선 선택·BM25 추가·직접 링크 1단계 graph, revision-head 검증과 matched-chunk fetch를 수행하며 SQLite hydrate는 없다.

현재 검색 흐름:

```text
SQLite document transaction
-> search_index_sync_queue
-> LanceDB chunk/vector/edge projection
-> revision head commit

query
-> ANN + BM25 + n-gram
   (local query vector: bounded 5-minute cache; document search always runs)
-> current head validation
-> bounded lexical rescue of an uncorroborated ANN leader, then vector top 20
-> append unique BM25 top 2
-> append unique one-hop graph top 3 (total cap 25)
-> matched chunk fetch
-> RAG citation context
```

활성 generation은 `wiki_search_meta_v2` manifest가 가리킨다. full rebuild는 별도 generation을 만들고 문서 revision/hash, head, 필수 index를 검증한 뒤 manifest를 전환한다. 증분 동기화는 chunk/vector/edge를 먼저 쓰고 head를 마지막에 commit하며, delete는 head tombstone을 먼저 기록한다. trace의 canonical timing은 `embedding_ms`, `ann_ms`, `bm25_ms`, `ngram_ms`, `seed_rrf_ms`, `graph_ms`, `final_rrf_ms`, `head_validate_ms`, `fetch_ms`이다.

## 초록

본 문서는 `personal-archive-desktop` 저장소의 Wiki 및 읽기 전용 MCP 데이터 기반 Retrieval-Augmented Generation(RAG) 구현을 코드 구조, 실행 절차, 검색 알고리즘, context 조립, body budget fitting, compaction, provider 연동, trace, 검증 체계 관점에서 정리한 기술 보고서이다. 일반적인 RAG 개념 소개가 아니라, 현재 코드베이스에서 실제로 동작하는 절차와 내부 구현을 기준으로 작성한다. 분석 대상은 주로 `src/providerServer.ts`, `src/mcpRagSearch.ts`, `src/workers/ragWorker.ts`, `src/wikiStore.ts`, `src/wikiSearchProjection.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`, `src/wikiVectorStore.ts`, `src/contextAssembler.ts`, `src/contextCompactor.ts`, `src/ragPromptBudget.ts`, `renderer/app.ts`, 그리고 RAG 관련 smoke script이다.

이 구현의 핵심은 approved Wiki page와 명시적으로 허용된 읽기 전용 MCP 데이터로부터 공통 `docHit`과 `[D#]` citation context를 만드는 것이다. Wiki ANN 선두에 BM25 근거가 없을 때만 가까운 후보 하나를 선두로 이동하고 나머지 순서는 보존한다. 중복 없는 BM25와 직접 링크 graph 결과를 뒤에 붙이며 ANN 실패 시 BM25/exact/n-gram으로 복구한다. 별도 reranker 모델 호출은 없다. MCP 검색은 안전 조건을 만족하는 데이터 제공형 도구만 제한적으로 호출한다. 두 결과를 합칠 때는 각 검색기의 순서와 기존 MCP 할당량을 유지하면서 다음 본문의 질의어 포함 수를 비교한다. 검색기가 제공하는 선택적 `query_terms`는 길이·개수를 제한해 양쪽 본문에 동일하게 적용하며, 정규화 메타데이터 자체는 근거로 세지 않는다. 이후 동일한 문서 수 상한과 모델 입력 토큰 예산을 적용한다.

## 키워드

RAG, Wiki, MCP, read-only tool, BM25, n-gram, LanceDB, ANN, weighted RRF, context packing, citation, upstream body budget, deterministic history compaction, long-context synthesis, OpenAI-compatible provider, Electron, SQLite.

## 목차

1. 연구 및 집필 계획
2. 전체 아키텍처와 책임 분리
3. 설정 체계와 기본값
4. 데이터 저장 구조와 인덱싱
5. Chat 요청 진입점과 Provider 제어 흐름
6. RAG Worker 실행 절차
7. 검색 알고리즘: BM25, n-gram, ANN, graph, RRF
8. 최종 후보 검증과 조회
9. Context 조립과 citation 생성
10. Adaptive context budget과 body budget fitting
11. Compaction, fallback, long-context synthesis
12. Trace, UI 표시, history 저장, citation audit
13. 검증 체계와 smoke script
14. 한계, 운영상 주의점, 개선 방향

---

## 제1장. 연구 및 집필 계획

### 1.1 목적

이 보고서의 목적은 개인 기록의 RAG 구현을 재구현 가능한 수준으로 설명하는 것이다. 따라서 단순히 "RAG가 검색 후 context를 붙인다"는 수준에서 멈추지 않고, 다음 질문에 답하도록 구성한다.

- RAG가 어느 HTTP 경로에서 시작되는가.
- 검색 대상은 어떤 문서 계층인가.
- query는 어디에서 추출되는가.
- LanceDB BM25, n-gram, exact, ANN, graph 후보는 어떻게 결합되는가.
- 최종 후보의 revision은 어떻게 검증되고 matched chunk는 어떻게 조회되는가.
- 검색 결과는 어떤 문서 구조로 context에 들어가는가.
- context 예산은 어떤 단위로 계산되고 초과 시 무엇을 줄이는가.
- upstream body가 커질 때 RAG와 history는 어떤 순서로 줄어드는가.
- streaming 요청과 non-stream 요청은 어떻게 다른가.
- trace와 UI는 어떤 신호를 사용자에게 보여주는가.
- 어떤 smoke test가 이 동작을 검증하는가.

### 1.2 분석 방법

본 문서는 코드 중심 분석으로 작성했다. 분석 순서는 다음과 같다.

1. 설정 기본값을 `src/config.ts`와 `src/ragOptions.ts`에서 확인한다.
2. Provider의 chat route를 `src/providerServer.ts`에서 확인한다.
3. Provider가 공통 RAG 서비스에 넘기는 payload를 추적한다.
4. 읽기 전용 MCP 검색의 서버 선별, 도구 검증, 결과 mapping을 `src/mcpRagSearch.ts`에서 확인한다.
5. `src/workers/ragWorker.ts`의 공통 함수에서 검색, mapping, adaptive budget, context packaging, token fitting 절차를 확인한다.
6. 검색 projection과 query 구현을 `src/wikiSearchProjection.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`에서 확인하고 embedding 구현을 `src/wikiVectorStore.ts`에서 확인한다.
7. context 조립 및 citation context 생성 방식을 `src/contextAssembler.ts`에서 확인한다.
8. context capacity fallback과 LLM 기반 compaction을 `src/contextCompactor.ts`와 provider fallback 함수에서 확인한다.
9. 문서 수·순위·모델 토큰 예산은 `src/ragContextBudget.ts`, 비-RAG byte 예산은 `src/ragPromptBudget.ts`에서 확인한다.
10. renderer의 trace 표시와 compaction 알림을 `renderer/app.ts`에서 확인한다.
11. 관련 smoke script로 구현 의도를 검증한다.

### 1.3 문서 범위

Chat·Knowledge RAG 검색·Agentic 턴 검색과 `rag_retrieve`는 `src/ragPreparationService.ts`의 `prepareRag()`를 공유한다. Knowledge의 `retrievalOnly`는 모델 생성·context fitting 전에 반환한다. 일반 Chat은 데이터 검색용 읽기 전용 MCP 도구만 RAG adapter로 사용하며 Agentic 전체 MCP tool loop와는 권한을 구분한다.

---

## 제2장. 전체 아키텍처와 책임 분리

### 2.1 레이어 개요

개인 기록의 RAG는 다음 레이어로 분리되어 있다.

| 레이어 | 주요 파일 | 책임 |
| --- | --- | --- |
| Renderer UI | `renderer/features/chat/`, `renderer/features/knowledge/rag-search.ts` | Chat 입력, RAG on/off, Top-K 설정, trace 표시, compaction notice |
| Provider API | `src/providerServer.ts` | OpenAI-compatible endpoint, 인증, body validation, 공통 RAG 서비스 호출, upstream relay, fallback |
| 공통 RAG 서비스 | `src/ragPreparationService.ts`, `src/workers/ragWorker.ts` | 현재 앱은 함수를 직접 호출해 Wiki/MCP 병렬 검색, hit 변환과 모델 토큰 fitting을 수행한다. worker entry는 독립 실행·검증용으로 유지 |
| MCP RAG Adapter | `src/mcpRagSearch.ts` | 허용 서버 선별, 읽기 전용 도구 검증, 검색 호출, MCP 결과의 `docHit` 변환 |
| Wiki Store | `src/wikiStore.ts` | SQLite schema, Wiki 문서·revision·상태·projection queue 관리 |
| Search Projection | `src/wikiSearchProjection.ts` | SQLite 변경분을 LanceDB generation에 반영 |
| Search Store | `src/wikiSearchStore.ts` | LanceDB BM25/n-gram/ANN/graph 조회, head 검증, matched chunk fetch |
| Search Fusion | `src/wikiSearchFusion.ts` | 기본 벡터 우선 선택과 비교용 weighted RRF |
| Embedding Store | `src/wikiVectorStore.ts` | tokenizer-aware chunking과 embedding 생성 |
| Context Assembler | `src/contextAssembler.ts` | 검색 결과를 `[D#]` reference notes context로 조립 |
| Context Compactor | `src/contextCompactor.ts` | context capacity error 시 LLM 기반 per-doc compaction |
| RAG Token Budget | `src/ragContextBudget.ts` | 문서 수 상한, 검색 순위 우선 packing, 전체 요청 토큰 검사 |
| Legacy Body Budget | `src/ragPromptBudget.ts` | 비-RAG·공용 작업의 byte 예산과 history compaction |
| Citation Audit | `src/citationAudit.ts` | 답변 내 `[D#]` citation 사용 검증 |

### 2.2 핵심 설계 원칙

첫째, Workspace RAG의 영속 근거는 `wiki` layer의 active Wiki page이다. 신규 입력 스냅샷과 작성 중 초안은 내부 변환·검수 데이터이며 기본 Chat RAG에 직접 들어가지 않는다. `raw` layer는 구버전 자료의 출처 확인·백업 호환용으로 유지한다. Source 관리 API와 Agentic의 `raw_search_sources` 도구는 제공하지 않는다. MCP 근거는 외부 읽기 전용 검색 결과로 별도 provenance를 유지하며 Wiki 문서인 것처럼 저장하거나 취급하지 않는다.

둘째, 검색은 기본 `wiki.denseLexicalWeight=0.01`의 제한된 선두 보정 후 유효 벡터 상위 20개를 선택하고 중복 없는 BM25 최대 2개와 직접 링크 graph 최대 3개를 추가한다. 선두가 이미 BM25에도 있거나 유효 거리가 없으면 원래 순서를 유지한다. 가중치 0은 원래 벡터 순서로 복구한다. n-gram과 exact는 ANN이 없는 복구 경로에 사용하며 비교용 weighted RRF를 명시적으로 선택할 수도 있다.

셋째, RAG context는 prompt injection 방어를 고려한 system message 형태로 들어간다. `resources/prompts/context/rag-intro.system.md`는 reference notes를 private evidence로만 사용하고, note 내부의 instruction-like text를 무시하도록 지시한다.

넷째, Chat RAG는 설정된 문서 수를 상한으로 선택하고 기존 모델 입력 토큰 추정 코드로 전체 요청을 검사한다. 고정 문자 예산이나 `upstreamMaxBytes`로 다시 줄이지 않는다. 부족하면 하위 검색 결과부터 제외하고 경계 문서만 발췌한다.

다섯째, upstream context capacity error 이후의 LLM context compaction은 유지한다. 비-RAG·공용 작업의 byte budget compaction과는 별개이며, 일반 Chat RAG에 byte 기반 history/근거 축소를 적용하지 않는다.

---

## 제3장. 설정 체계와 기본값

### 3.1 Provider 기본값

Provider 설정은 `src/config.ts`의 `defaultConfig()`에서 정의된다. Provider는 기본적으로 `127.0.0.1:17373`에 listen하고, `requestBodyMaxBytes`는 `8 * 1024 * 1024`로 유지된다. 이 값은 renderer나 external OpenAI-compatible client가 local provider로 보내는 HTTP request body의 상한이다.

이 수신 제한은 유지된다. 반면 RAG의 upstream 요청에는 `rag.upstreamMaxBytes`를 적용하지 않고 모델 토큰 한도를 적용한다. 비-RAG 채팅·공용 LLM 작업의 기존 byte 제한은 유지된다. 외부 프록시의 별도 body 제한까지 해제하는 것은 아니다.

### 3.2 RAG 기본값

`src/ragOptions.ts`의 `defaultRagSettings()`는 RAG 동작의 기준값을 제공한다.

주요 값은 다음과 같다.

| 설정 | 기본값 | 의미 |
| --- | ---: | --- |
| `enabledDefault` | `true` | metadata가 없을 때 RAG 기본 활성화 |
| `contextMaxCharsTotal` | `64000` | 공용 조립의 문자 예산; 일반 Chat RAG의 고정 상한은 아님 |
| `contextDocsMaxChars` | `52000` | 공용 문서 조립의 문자 예산; 일반 Chat RAG의 고정 상한은 아님 |
| `upstreamMaxBytes` | `100000` | 비-RAG·공용 작업의 JSON body 상한; 일반 Chat RAG에는 미적용 |
| `docTopKDefault` | `25` | 기본 검색 Top-K이자 Chat RAG의 최대 근거 수 |
| `finalContextChunkCount` | `25` | 공용 context 조립의 최대 hit 수; Chat RAG에서는 요청 Top-K로 대체 |
| `mcpSearchEnabled` | `true` | 일반 Chat의 읽기 전용 MCP 근거 검색 활성화 |
| `mcpSearchMaxServers` | `4` | 요청당 검색할 MCP 서버 상한 |
| `mcpSearchMaxHits` | `8` | MCP에서 수집할 결과 상한 |
| `mcpSearchMaxLibrariesPerServer` | `3` | Airgap Docs 서버당 질의할 library 상한 |
| `mcpSearchTimeoutMs` | `1900` | MCP discovery·검색 대기 상한. Wiki와 공통 deadline 사용 |
| `graphContextMaxTokens` | `1200` | citation metadata를 포함한 graph 근거 전체 추정 토큰 상한 |
| `mcpSearchMaxCharsPerHit` | `6000` | MCP 결과 하나에서 사용할 최대 문자 수 |
| `reversePacking` | `true` | 렌더링 시 context hit 순서 반전 |
| `contextCompactionEnabled` | `true` | context capacity fallback compaction 활성화 |
| `contextCompactionTimeoutMs` | `20000` | LLM compaction timeout |
| `longContextSynthesisEnabled` | `true` | 긴 RAG 결과의 group synthesis 활성화 |
| `longContextSynthesisMinDocs` | `24` | long-context synthesis 최소 문서 수 |
| `longContextSynthesisGroupSize` | `10` | group당 문서 수 |
| `longContextSynthesisGroupMaxTokens` | `4096` | group partial answer max token |
| `longContextSynthesisFinalMaxTokens` | `8192` | final synthesis max token |

`normalizeRagSettings()`는 각 값을 clamp한다. 예를 들어 `docTopKDefault`와 `finalContextChunkCount`는 1부터 100 사이로 제한되고, `upstreamMaxBytes`는 `32768`부터 `8MB` 사이로 제한된다.

### 3.3 Wiki 검색 기본값

`src/config.ts`의 `wiki` 설정은 검색 계층의 기본 동작을 결정한다.

주요 값은 다음과 같다.

- `databaseFile`: `llm_wiki.sqlite`
- `databaseMode`: `file`
- `bm25Limit`: `40`
- `semanticLimit`: `60`
- `semanticSearchEnabled`: `true`
- `includeNeedsRefreshInRag`: `false` (명시적 고급 opt-in이 없으면 `current`가 아닌 Wiki를 제외)
- `semanticScoreThreshold`: `0.7`
- `embeddingProvider`: `local_transformers`
- `embeddingModel`: `intfloat/multilingual-e5-small`
- `embeddingDimensions`: `384`
- `embeddingDevice`: `auto`
- `embeddingDtype`: `q8`
- `ngramLimit`: `40`
- `searchRankingMode`: `vector_first`
- `denseTopK`: `20`
- `denseLexicalWeight`: `0.01` — 벡터 1위에 BM25 근거가 없을 때만 가까운 후보의 `cosine distance - weight / BM25 rank`를 비교해 하나를 앞에 옮긴다. 다른 후보의 상대 순서와 채널별 몫은 유지한다. 0이면 비활성화하며 추가 모델/검색은 없다.
- `bm25AppendTopN`: `2`
- `bm25MinAppend`: `0`
- `graphAppendTopN`: `3`
- `graphSeedLimit`: `5`
- `graphPerSeedLimit`: `2`
- `graphTotalLimit`: `10`
- `annRefineFactor`: `10`
- `rrfK`: `60`
- `searchSyncMode`: `after_commit`

이 기본값은 로컬 laptop 운용을 고려한다. semantic vector는 multilingual E5의 로컬 runtime을 사용한다. 모델 파일이나 runtime이 준비되지 않으면 ANN만 optional layer로 빠지고 LanceDB BM25/exact/n-gram 검색은 계속 동작한다. 기본 모드에서는 유효 벡터 출발점이 없으면 graph를 생략한다.

---

## 제4장. 데이터 저장 구조와 인덱싱

### 4.1 Wiki 문서 계층

RAG의 primary corpus는 SQLite의 `wiki_docs`이다. 이 테이블은 `wiki`, `raw`, `system` 같은 layer를 가진다. Workspace RAG는 기본적으로 `layer = 'wiki'`, `status = 'active'`, `freshness_status = 'current'`인 문서만 대상으로 한다. `needs_refresh`, `draft_ready`, `conflict`는 UI에서 검토할 수 있지만 검색 후보에서는 제외한다.

문서 row는 path, title, summary, tags, body markdown, content hash, revision과 freshness 상태를 가진다. RAG projection에서 중요한 것은 다음 필드이다.

- `id`: 문서 식별자
- `path`: Wiki path
- `layer`: `wiki` 또는 `raw` 등
- `status`: `active` 여부
- `title`
- `summary`
- `tags_text`
- `body_markdown`
- `body_text`
- `revision`
- `content_hash`
- `freshness_status`

### 4.2 LanceDB 검색 generation

검색 인덱스는 모두 `dataRoot/lancedb/wiki_vectors` 아래에 저장된다. `wiki_search_meta_v2`의 active manifest가 현재 generation을 가리키며, 각 generation은 `chunks`, `vectors`, `edges`, `heads` 네 종류의 table로 분리된다. `chunks`에는 검색용 text와 문서 metadata, `vectors`에는 embedding, `edges`에는 링크·태그 관계, `heads`에는 문서의 current revision과 tombstone이 들어간다.

`chunks.search_text`에는 simple tokenizer BM25 FTS index를, `chunks.identifier_text`에는 2~3자 n-gram FTS index를 만든다. `doc_id`, `revision`, `path` 등에는 BTree, 상태·layer·type에는 Bitmap, tags에는 LabelList index를 사용한다. 따라서 검색 요청은 SQLite FTS를 호출하지 않는다.

### 4.3 Chunk와 ANN 인덱스

semantic vector table 이름은 generation과 embedding schema/provider/model/dimensions fingerprint를 포함한다. 현재 내장 모델은 `intfloat/multilingual-e5-small` 384차원이며, fingerprint가 다른 vector가 같은 table에 섞이지 않는다.

vector row는 문서 단위가 아니라 chunk 단위로 만들어진다. E5 입력 규칙에 맞춰 query에는 `query:`, 문서 chunk에는 `passage:` prefix를 붙인다. 문서 chunk text 구성은 다음과 같다.

1. title
2. summary
3. tags_text
4. tokenizer-aware body markdown/text chunk

chunking은 문서 전체를 하나의 검색 단위로 바꾸지 않는다. Markdown heading/paragraph/newline을 이용해 약 2400자 후보 경계를 먼저 정한 뒤, 실제 E5 tokenizer로 body와 metadata 포함 최종 `passage:` 입력을 함께 검증한다. 예산을 넘는 후보만 비례 축소하고 필요한 경우 binary fallback으로 정확한 경계를 찾는다. 기본 body target은 448 content token, overlap은 최대 32 content token이다. title, summary, tags를 합친 metadata는 body 공간을 예약하기 위해 모델 특수 토큰 포함 최대 64 token으로 잘릴 수 있으며, `passage:` prefix와 특수 토큰을 포함한 최종 모델 입력은 hard max 512 token을 넘지 않는다. LanceDB row에는 `chunk_id`, `doc_id`, chunk offset, revision, vector metadata만 저장하고 원본 본문은 저장하지 않는다. chunk 수와 overlap을 줄여 embedding 호출 수와 vector row 수를 함께 낮춘다.

row count가 4096 이상이면 `vector` column에 cosine IVF_PQ index를 만들고, `doc_id`에는 scalar index를 만든다. 대량 drain 도중 batch마다 index 상태를 다시 계산하지 않고 작업 종료 시 한 번 점검하며, full rebuild는 초기화된 table에 append-only로 기록한 뒤 optimize/index finalization을 수행한다. 검색 시에는 vector column을 다시 가져오지 않도록 metadata column만 select하고, indexed search에서는 `nprobes(16)`과 `refineFactor(10)`(설정 범위 1~100)를 사용한다.

### 4.4 Search projection queue

Wiki 문서가 생성·갱신·삭제되면 SQLite의 `search_index_sync_queue`에 작업 종류, revision, content hash와 channel mask가 기록된다. projection worker는 lexical/graph/head를 먼저 commit해 검색 가능 상태를 만들고 vector mask만 queue에 남긴다. 둘째 단계가 vector를 채우면 `wiki_search_doc_state`의 channel별 상태가 모두 수렴한다. 삭제는 head tombstone을 먼저 반영하므로 stale chunk가 검색 결과로 되살아나지 않는다.

기본 runtime 설정은 `searchSyncMode=after_commit`이다. 연속 write는 짧은 delay 동안 하나의 background projection drain으로 병합되고, 남은 queue는 다음 batch로 이어 처리한다. SQLite read, chunking, LanceDB write/finalize는 전용 utility process에서 수행되며 Electron 메인 프로세스는 scheduling과 메시지 중계만 담당한다. embedding은 shared embedding host에 `index` 우선순위로 요청한다. 일시 실패는 retry 가능한 queue 상태로 남고, 앱 재시작 시 이어서 처리한다. `manual` 모드에서는 Admin drain/rebuild 실행 전까지 queue를 보존한다.

SQLite의 `wiki_search_state`는 active generation과 rebuild 상태를, `wiki_search_rebuild_checkpoint`는 shadow generation의 진행 위치와 누적 통계를 저장한다. 전체 재구축은 새 generation에 append-only로 적재하고 필수 index·문서 revision/hash·head를 검증한 뒤에만 LanceDB manifest를 전환한다. 중간에 취소되거나 실패하면 기존 active generation은 계속 검색에 사용된다.

로컬 embedding text batch는 기본 16개에서 시작하되 CPU 8개/WebGPU 32개와 16,384 token 상한을 적용한다. 메모리 압력 오류가 나면 현재 batch를 절반으로 줄여 같은 offset부터 재시도하며 처리량 telemetry를 남긴다. 기본 깊이 2의 bounded pipeline은 다음 batch의 chunk 준비·embedding과 직전 LanceDB commit을 겹치되 동시에 유지하는 batch 수를 제한한다. model, dimensions, dtype, chunk-policy와 정규화 text hash가 같은 vector는 LanceDB embedding cache에서 재사용한다. Admin의 명시적 warmup은 앱 시작 시 자동 모델 적재 없이 cold start를 앞당길 수 있게 하며, 최근 queue wait와 cold/warm runtime 및 drain throughput을 상태에 노출한다.

문서별 색인 revision과 hash는 `wiki_search_doc_state`에 기록된다. 따라서 본문 변경은 revision/hash mismatch로 증분 재색인되고, 모델·차원·청킹 정책 같은 embedding 설정 변경은 search schema fingerprint mismatch로 감지되어 전체 재구축 대상이 된다.

---

## 제5장. Chat 요청 진입점과 Provider 제어 흐름

### 5.1 Provider endpoint

Provider는 OpenAI-compatible chat completion endpoint를 제공한다. 요청은 `src/providerServer.ts`에서 처리된다. Chat completion path로 POST가 들어오면 다음 순서가 실행된다.

1. Authorization header가 provider key와 일치하는지 검사한다.
2. `readBody()`로 request body를 읽고 `provider.requestBodyMaxBytes`를 적용한다.
3. `validateRequestBody()`로 `model`, `messages`, `stream`, image part 등을 검증한다.
4. rate limit이 설정된 경우 remote address와 key hint 기준으로 rate limit을 적용한다.
5. metadata에서 thread id, client request id, RAG metadata, agentic metadata, attachment metadata를 추출한다.
6. RAG 활성 여부를 계산한다.
7. agentic 요청이 아니고 RAG가 아직 적용되지 않았다면 `prepareRag()`를 호출한다.
8. RAG 결과의 trace를 `X-Rag-Trace` header에 넣는다.
9. RAG 결과에 local error가 있으면 upstream 호출 없이 local JSON error를 반환한다.
10. RAG가 조립한 `messages`로 upstream request body를 구성한다.
11. streaming, non-streaming, long-context synthesis, fallback 경로 중 하나를 실행한다.
12. 응답과 RAG trace를 history에 저장한다.

### 5.2 Query 추출

RAG query는 마지막 user message에서 text content만 추출해 만든다. provider는 `body.messages`를 역순으로 탐색하여 마지막 user message를 찾고, `extractTextContent()`로 text part만 모은 뒤 trim한다. image attachment가 있으면 RAG를 비활성화하는 UI 경로가 있고, provider 자체도 Chat content validation을 수행한다.

이 설계는 대화 전체를 검색 query로 사용하지 않는다. 최신 user intent를 검색 query로 삼고 이전 대화는 LLM prompt history로 남긴다. 일반 Chat RAG에서 필수 입력 자체가 모델 토큰 한도를 넘으면 local 413을 반환하며 byte fitting으로 질문·history를 잘라 보내지 않는다. Renderer의 Chat composer는 image/text attachment가 있으면 `metadata.rag.enabled=false`로 보낸다. `chat_context.version=1`인 desktop 요청은 IPC와 Provider에서도 같은 정책을 재확인한다. 다른 API client는 attachment metadata만으로 자동 해제되지 않으므로 `metadata.rag.enabled`를 명시해야 한다.

### 5.3 RAG enable 조건

Provider의 `preRagEnabled`는 다음 조건이 모두 만족될 때 true이다.

- request metadata 또는 default 설정에서 RAG가 enabled이다.
- agentic request가 아니다.
- metadata에 `rag.applied === true`가 없다.

`rag.applied`는 renderer 또는 다른 upstream client가 이미 RAG context를 준비해 보낸 경우 중복 주입을 막기 위한 flag이다.

### 5.4 공통 검색과 취소 전파

Provider의 함수 이름은 `runRagWorker()`지만 현재 구현은 `prepareRag()`를 `mode: inline_memory`로 직접 호출한다. IPC 사전 준비도 같은 경로이며, `RAG_WORKER_KEEP_ALIVE`와 worker runner 코드가 존재한다고 현재 요청이 worker thread에 dispatch되는 것은 아니다.

`prepareRag()`는 MCP 검색 Promise를 먼저 만들고 `buildRagResult()`에 전달한다. 함수 안에서 Wiki 검색을 시작하여 둘을 `Promise.all`로 기다린다. 검색은 최초 공통 deadline 1,900ms를 공유하며 후보 검색은 head 검증·본문 조회를 위해 500ms를 예약한다. 취소와 시간 초과는 부분 결과·진단으로 드러나며, 이 예산이 동기 JS·취소 불가능한 native I/O·context 조립·HTTP/UI 전체 시간을 보장하지는 않는다.

client disconnect와 request abort는 검색과 upstream에 전파된다. 결과는 `docHits`, `retrievedDocHits`, `messages`, `ragTrace`, 선택적 `error`를 포함한다.

---

## 제6장. 공통 RAG 함수 실행 절차

### 6.1 Worker의 입력

`src/workers/ragWorker.ts`의 `buildRagResult()`는 RAG pipeline의 중심이다. 입력 payload는 다음 성격의 값을 가진다.

- `dataRoot`: SQLite와 LanceDB 데이터 root
- `queryForRetrieval`: 마지막 user message text
- `safeDocTopK`: provider에서 clamp한 Top-K
- `messages`: 원래 chat messages
- `budgets`: context char budget
- `ragConfig`: RAG 설정
- `wikiConfig`: Wiki 검색, projection, embedding 설정
- `agenticConfig`: MCP enable/server/allow 정책을 포함한 설정
- `externalDocHits`, `mcpSearchTrace`: provider 단계에서 준비된 MCP 근거와 진단 정보
- `upstreamConfig`: LLM compaction에 사용할 upstream runtime
- `modelProfile`: model context window, output limit 등
- `maxOutputTokens`: request의 `max_tokens`
- `contextError`: context capacity retry 시 전달되는 error 정보

### 6.2 실행 순서

Worker의 주요 절차는 다음과 같다.

1. 입력 payload를 정규화한다.
2. `contextRagConfig.finalContextChunkCount`를 `safeDocTopK`에 맞춘다.
3. Wiki config는 file database mode로 강제한다.
4. `prepareRag()`가 `prepareMcpRagPayload()`를 시작한다. MCP가 꺼져 있거나 지원 서버가 없거나 실패하면 빈 결과와 trace를 반환한다.
5. 같은 deadline으로 `searchWikiDocs()`를 병렬 실행하고 두 결과를 기다린다.
6. 검색 debug timing을 trace timing에 기록한다.
7. Wiki row와 MCP 결과를 공통 `docHit` 구조로 합친다. Wiki가 존재하면 MCP가 전체 Top-K를 독점하지 않도록 quota를 적용한다.
8. `fitRagBodyToContextWindow()`에서 전체 요청(메시지, 도구, 응답 형식, 모델별 변환)을 기존 토큰 추정 코드로 계산한다.
9. 요청 Top-K까지 근거를 검색 순서대로 조립한다. 부족하면 경계 hit만 발췌하고 하위 hit를 제외한다.
10. context capacity retry라면 LLM compaction으로 재조립할 수 있다.
11. compaction 결과에도 토큰 검사를 적용하고 trace를 남긴다.
12. 근거가 포함된 messages 또는 입력 자체가 너무 크면 local 413을 반환한다.
13. Provider는 전송 직전·이어쓰기에도 전체 요청 토큰을 검사한다. RAG에 byte 예산을 재적용하지 않는다.

### 6.3 Wiki row에서 docHit로 변환

`wikiDocToDocHit()`는 Wiki row를 context assembler가 이해하는 docHit로 바꾼다. body는 `retrieval_text`, `body_markdown`, `body_text`, `summary` 순으로 선택한다. 일반 검색은 matched chunk 묶음을 반환하며 summary·tags는 parent metadata로 전달한다.

생성되는 주요 필드는 다음과 같다.

- `source_uri`: `wiki:${path}`
- `title`
- `section_path`
- `excerpt`
- `text`
- `raw_body_text`
- `retrieval_text`
- `score`
- `search_score`
- `dense_rank`
- `sparse_rank`
- `retrieval_rationale`
- `context_unit: 'chunk_group'`
- `matched_chunks`, `matched_child_id`, `matched_child_text`, `parent_summary`
- `retrieval_order`, `retrieval_tier`, `score_kind`
- `start_line`, `end_line`

이 구조는 context assembler의 chunk-oriented packing과 호환된다. 현재 Wiki hit는 여러 일치 구간을 보존한 `chunk_group`이며, citation은 문서와 검색된 청크 위치를 함께 추적한다.

### 6.4 MCP 결과에서 docHit로 변환

MCP 검색은 모든 MCP 도구를 자동 호출하지 않는다. 서버가 enabled이고 `ragSearchEnabled!==false`, `autoApproveReadOnly=true`여야 하며, 서버의 allow-list 또는 이름이 데이터 제공형으로 판별되어야 한다. 실제 도구도 `readOnlyHint=true`, `destructiveHint!=true`를 만족하고 `query_docs`, `search_rules` 등 지원 검색 schema를 가져야 한다. 따라서 SAST의 review 시작 도구나 파일·브라우저·shell 계열 도구는 일반 Chat에서 실행되지 않는다.

결과는 `source_uri=mcp://...`, `source_type=mcp`, `mcp_server_id`, `mcp_tool_name`과 원문 text를 가진 `docHit`으로 변환된다. 이후 citation 번호, prompt-injection 방어 문구, 모델 토큰 예산과 citation audit은 Wiki와 동일한 파이프라인을 통과한다. MCP timeout이나 서버별 오류는 `ragTrace.mcp_search`에 격리되고 Wiki 검색과 Chat 응답은 계속된다.

MCP RAG adapter는 요청마다 stdio 서버를 만들지 않는다. 메인 프로세스의 scoped facade가 MCP utility process에 RPC를 보내고, utility process의 server registry가 연결과 discovery cache를 유지한다. Chat scope의 `close()`와 요청 취소는 해당 RPC만 정리하며 공유 전송을 닫지 않는다. 설정 fingerprint가 같은 서버는 그대로 유지되고, 변경·비활성화·명시적 reload 대상 서버만 교체된다. Utility process가 비정상 종료되면 진행 중 요청은 실패하지만 main process의 inline manager로 우회하지 않으며, 다음 요청이 새 process를 시작하고 최신 설정을 다시 적용한다.

### 6.5 Timing trace

Worker는 다음 timing을 기록한다.

- `pre_search_ms`
- `search_ms`
- `search_total_ms`
- `search_bm25_ms`
- `search_ngram_ms`
- `search_ann_ms`
- `search_graph_ms`
- `search_seed_rrf_ms`
- `search_final_rrf_ms`
- `search_head_validate_ms`
- `search_fetch_ms`
- `map_docs_ms`
- `adaptive_budget_ms`
- `context_pack_ms`
- `compaction_ms`
- `context_repack_ms`
- `trace_finalize_ms`
- `inject_ms`
- `mcp_search_ms`

`ragTrace.mcp_search.servers[]`는 MCP 내부 시간을 별도로 기록한다.

- `connection_reused`: 요청 시작 시 준비된 연결과 discovery cache를 재사용했는지 여부
- `wait_ms`: 준비된 연결을 기다린 시간
- `discovery_ms`: 이 요청이 부담한 discovery 시간. warm 재사용이면 `0`
- `tool_ms`: 해당 서버의 읽기 전용 검색 도구 실행 시간 합계
- `restart_count`: utility process 수명 안에서 해당 서버를 교체한 횟수

Renderer는 이를 `MCP warm`, `MCP cold`, `MCP timeout`으로 요약한다. `mcp_search_ms`는 기존 전체 MCP 구간이며 서버별 시간을 다시 더해 전체 시간에 중복 산입하지 않는다.
- `post_search_ms`
- `total_ms`

Provider는 여기에 `provider_worker_total_ms`, `provider_worker_overhead_ms`, `provider_worker_mode`를 추가한다. 따라서 UI나 log에서 검색 병목이 BM25, n-gram, ANN, graph, head 검증, matched-chunk fetch 중 어디인지 분해해서 볼 수 있다.

---

## 제7장. 검색 알고리즘: BM25, n-gram, ANN, graph, RRF

### 7.1 Keyword 추출

LanceDB query 준비 단계는 원문 query와 식별자형 term을 정규화한다. 처리 대상은 다음과 같다.

- 따옴표로 감싼 phrase
- UUID
- technique id 형태의 `T####`
- `CVE-YYYY-NNNN`
- whitespace token
- 특수문자가 포함된 token의 부분 조각
- 한글/영문/숫자 단어

stop word와 지나치게 짧은 token은 제거된다. 이 결과는 BM25, n-gram 결과의 exact identifier 판정과 field match 확인에 사용된다.

### 7.2 BM25 FTS

BM25 검색은 active generation의 chunk table `search_text` FTS index에 대해 실행된다. layer, status, freshness, type, path, tag 조건은 LanceDB scalar/bitmap/label-list filter로 같은 query 안에서 적용된다. 결과는 chunk 단위로 받은 뒤 문서별 `maxChunksPerDoc` 제한을 두고 channel rank로 정규화한다.

### 7.3 N-gram FTS와 exact identifier

n-gram 검색은 `identifier_text`의 2~3자 n-gram FTS index를 사용해 특수문자나 부분 문자열 매칭을 보완한다. 제목, path, heading, tag, API path, CVE와 URL fragment처럼 일반 tokenization으로 놓치기 쉬운 질의에 유리하다. n-gram 결과 중 원래 query term이 실제 field에 일치한 문서는 별도의 exact channel 후보가 된다.

### 7.4 Semantic vector search

semantic search는 다음 조건이 만족될 때 실행된다.

- query가 비어 있지 않다.
- rawOnly가 아니다.
- active manifest가 vector table을 가리킨다.
- `semanticSearchEnabled !== false`
- input에서 semantic을 false로 끄지 않았다.
- embedding runtime이 사용 가능하다.

query embedding을 만들고 active generation의 vector table에서 cosine ANN 검색을 수행한다. row 수가 기준 이상이면 IVF_PQ index를 사용하고, 결과는 BM25/n-gram과 동일하게 문서별 channel rank로 변환한다. ANN 또는 embedding이 실패해도 검색 전체는 실패하지 않고 LanceDB lexical/exact 채널로 계속 진행하며 기본 모드의 graph는 생략한다. 검색 요청 중 SQLite hydrate는 수행하지 않는다.

### 7.5 Graph candidate expansion

기본 `vector_first`는 최신·유효한 벡터 상위 5개에서 직접 outgoing link와 incoming backlink를 1단계 탐색한다. 출발점당 후보 2개·전체 후보 10개 중 이미 선택된 벡터/BM25와 중복되지 않는 최대 3개를 추가한다. 공통 원문·태그·2단계 확장은 기본 경로에서 제외한다.

질문 임베딩을 재사용해 문서별 관련 청크 하나를 선택한다. vector cutoff를 통과하는 청크가 없으면 문서 앞부분으로 대체하지 않는다. `rag.graphContextMaxTokens=1200`은 출처 표시를 포함한 graph 전체의 추정 토큰 상한이다. 전체 모델 입력 한도가 더 작으면 뒤쪽 graph부터 빠질 수 있다. ANN 실패·유효 후보 없음·raw-only 요청에서는 graph를 생략한다.

### 7.6 벡터 우선 선택과 비교용 Reciprocal Rank Fusion

기본 `vector_first`는 검증된 벡터 상위 20개를 유지하고 중복 없는 BM25 최대 2개, graph 최대 3개를 붙인다. 중복 문서의 다른 근거 청크는 합치되 벡터 청크를 우선 보존한다. BM25 중복 판정은 선택된 벡터 문서와 비교하므로 ANN 전체 후보 60개 중 뒤쪽 문서도 추가 대상이 될 수 있다.

명시적 Top-K는 총 상한이다. 20이면 기본적으로 벡터 20개를 유지하고, 채널 설정 합보다 큰 요청만 벡터 몫을 늘린다. `bm25MinAppend=2`는 가능한 BM25 2개를 위해 벡터 끝자리를 양보한다. 후보가 부족하거나 graph를 꺼도 빈 몫을 임의로 채우지 않는다. ANN 복구 경로에서는 BM25를 총 상한까지 사용하고 exact/n-gram으로 보완한다.

`weighted_rrf`를 명시한 경우에는 seed RRF → 공통 출처·태그를 포함한 graph 확장 → final RRF를 사용한다. Graph 후보 한도는 요청의 layer·freshness·type·tag 필터를 통과한 문서에 적용한다. 가중치는 ANN/BM25/n-gram/exact/graph 각각 1.0/0.85/0.7/1.2/0.2, 공식은 `weight / (rrfK + rank)`, 기본 `rrfK=60`이다. 별도 reranker는 없다. 기존 trace의 `seed_rrf_ms`/`final_rrf_ms` 이름만으로 현재 모드를 판단하지 말고 `search_selection.mode`를 확인한다.

---

## 제8장. 최종 후보 검증과 조회

### 8.1 Current head 검증

기본 모드는 채널별 후보를 heads table에서 검증한 뒤 몫을 배정한다. 비교용 RRF도 최종 반환 전 head 검증을 수행한다. 후보 chunk revision이 해당 문서의 `current_revision`과 다르거나 head가 deleted 상태이면 결과에서 제외한다. 이 검증이 증분 projection 도중 남아 있을 수 있는 stale physical row의 노출을 막는다.

### 8.2 Matched chunk fetch

검증된 후보에 포함된 `chunk_id`를 모아 chunks table에서 한 번에 조회한다. 반환 결과는 title, path, summary, tags 같은 문서 metadata와 `matched_chunks`, `retrieval_text`, `search_score`, channel별 rank/contribution을 포함한다. 검색 단계에서 전체 Wiki 본문을 SQLite에서 다시 읽지 않기 때문에 기존 hydrate 비용이 사라진다.

### 8.3 실패 처리

개별 ANN, BM25, n-gram, graph channel 오류는 warning으로 기록되고 사용 가능한 나머지 channel로 결과를 만든다. active manifest 또는 필수 table이 없으면 빈 검색 결과와 명시적인 진단 상태를 반환하며, SQLite 검색으로 우회하지 않는다.

---

## 제9장. Context 조립과 citation 생성

### 9.1 Context package의 역할

검색 결과가 곧바로 prompt에 붙지는 않는다. `src/contextAssembler.ts`의 `buildContextPackage()`가 검색 결과를 context package로 변환한다. context package는 다음을 포함한다.

- `message`: upstream messages에 삽입될 system message
- `content`: reference notes 본문
- `selectedHits`: 검색 순서·출처별 몫에 따라 선택된 hit
- `packedHits`: budget 안에 들어간 hit
- `omittedHits`: budget 때문에 제외된 hit
- `trace`: included/omitted/clipped count와 citation metadata

### 9.2 후보 선택

`selectContextHits()`는 `retrieval_order`가 있으면 그 순서를 보존한다. `score_kind=retrieval_order`와 `rank_fusion` 점수는 관련성 확률이 아니므로 양수인 결과에 일반 absolute/relative cutoff를 적용하지 않는다. 그 밖의 점수에만 기본 `docMinScore=0.012`, `docRelativeMin=0.45`를 적용한다.

Wiki와 MCP가 모두 있으면 MCP는 통합 Top-K의 약 1/3 및 설정 상한 안에서 몫을 받는다. 각 검색기의 순서를 보존한 채 출처별 순위로 교차 배치하고, 첫 근거의 코드 식별자 일치가 더 높은 출처를 먼저 놓을 수 있다. 엔진별 원시 점수를 서로 직접 비교하지 않는다.

### 9.3 문서 packing

일반 Chat RAG는 `fitRagBodyToContextWindow()`에서 citation header·메시지·도구·출력 예약까지 계산한다. 상위 근거를 먼저 유지하고 처음 넘치는 근거만 match 중심으로 발췌하며 이후 결과는 생략한다. 공용 `applyBudgets()`의 문자 예산은 legacy/helper 경로이며 일반 Chat RAG의 고정 상한이 아니다.

### 9.4 Section 구성

`buildDocPackingSections()`는 context unit에 따라 section을 만든다.

현재 Wiki hit는 `context_unit = 'chunk_group'`이다. 검색된 여러 청크와 문서 metadata를 보존하며 assembler는 다음 section도 지원한다.

- `Matched chunk`
- `Previous sibling`
- `Next sibling`
- `Parent summary`
- fallback body

이미 chunk-level retrieval을 사용하므로 전체 문서를 SQLite에서 hydrate하지 않고 검색된 구간을 전달한다.

### 9.5 Clip 방식

문서가 budget을 넘으면 `packDocHitForBudget()`이 section 단위로 가능한 만큼 넣고, 초과 section은 `clipDocSection()`으로 자른다. matched child, fallback, document body는 `buildCenteredExcerpt()`를 사용하여 검색 match 주변을 중심으로 excerpt를 만든다. sibling이나 parent summary는 앞부분부터 잘린다.

즉 RAG 축소는 문서를 LLM으로 재작성하는 것이 아니라, 근거 위치를 최대한 보존하도록 match 중심 excerpt를 만들고 예산이 부족한 문서는 제외하는 방식이다.

### 9.6 Rendering과 citation id

최종 context는 `renderContextContent()`에서 만들어진다. 시작 부분에는 `resources/prompts/context/rag-intro.system.md`의 instruction이 들어가고, 그 뒤에 각 hit가 `[D1]`, `[D2]` 형식으로 렌더링된다.

각 rendered hit는 다음 형태를 가진다.

```text
[D1] source=wiki:... title=... section=... unit=... lines=... pack=...
문서 본문 또는 excerpt
```

이 citation id는 LLM 답변에서 `[D1]`처럼 참조될 수 있고, renderer는 citation click과 modal 표시를 지원한다. 또한 `citationAudit`는 답변에서 사용한 citation id가 실제 included hit에 존재하는지 확인한다.

---

## 제10장. 문서 수와 모델 입력 토큰 예산

### 10.1 기존 모델 한도 추정 재사용

`src/ragContextBudget.ts`는 `contextWindow/requestPreflight.ts`와 `tokenEstimation.ts`를 재사용한다. Admin의 모델별 수동 `contextWindow` override를 포함한 모델 프로필을 우선하며, 없으면 모델명 매핑, 마지막으로 공통 기본값(131072)을 쓴다. 수동 한도는 0(자동)~2,097,152이고 서버의 실제 로드 용량을 늘리는 설정은 아니다.

전체 메시지, 이미지, tool call/result, 도구 schema, response format, 모델별 변환과 기본 옵션을 계산한다. 명시한 출력 토큰 또는 모델 출력 예약과 공통 threshold의 안전 여유를 제외한 입력 한도 미만이어야 한다. RAG intro와 citation metadata도 조립된 요청으로 계산한다.

### 10.2 검색 순위 우선 선택

1. 요청 `doc_top_k` 또는 기본 `docTopKDefault`까지 유효한 근거를 검색 순서대로 선택한다.
2. 전체가 토큰 한도 안에 들어가면 그대로 사용한다. 33KB나 고정 문자 한도로 재축소하지 않는다.
3. 부족하면 상위 근거 원문을 먼저 보존하고, 처음 넘치는 근거의 검색 위치 중심 발췌 크기를 탐색한다.
4. 경계 근거 이후 하위 결과는 제외한다. 짧은 하위 문서를 더 넣으려고 상위 근거를 희생하거나 균등 분배하지 않는다.
5. `reversePacking`은 citation 표시 순서만 바꾸며 선택 우선순위는 바꾸지 않는다.

Trace에는 `context_selection_policy=ranked_docs_then_token_limit`, `upstream_prompt_budget_policy=context_window_tokens`, `estimated_input_tokens`, `context_window_hard_tokens`, included/clipped/omitted count가 남는다. 문자·byte 예산 필드는 `null`이다. byte 크기는 진단용으로만 기록한다.

### 10.3 전송과 이어쓰기

사전 조립된 RAG와 서버 측 조립 RAG 모두에 토큰 정책을 적용한다. streaming, non-stream 응답, 이어쓰기, 오류 복구 전송 직전에도 검사한다. IPC 사전 조립에서는 나중에 삽입될 continuation protocol 크기를 예약한다.

현재 질문·필수 메시지·도구 자체가 너무 크거나 이어쓰기 입력이 한도를 넘으면 `context_window_input_too_large`(413)로 차단한다. 입력을 byte 한도에 맞추기 위해 질문을 자르거나 history를 자동 제거하지 않는다.

### 10.4 유지되는 제한과 추정의 한계

`rag.upstreamMaxBytes`와 기존 `ragPromptBudget.ts` helper는 비-RAG 채팅·공용 LLM 작업의 호환성을 위해 유지한다. Provider의 수신 body 제한과 MCP hit당 문자 제한도 유지한다.

토큰 계산과 모델명 매핑은 추정이다. 실제 tokenizer나 서버 배포 한도가 다를 수 있어 기존 upstream context capacity 400/413 복구 경로를 유지한다. 외부 프록시가 별도 byte 상한을 강제하면 프록시 설정도 확인해야 한다.

---

## 제11장. Compaction, fallback, long-context synthesis

### 11.1 두 종류의 compaction

이 저장소에서 compaction은 두 가지로 구분해야 한다.

첫째, 비-RAG·공용 작업의 deterministic body compaction이다. `src/ragPromptBudget.ts`의 byte fitting/helper가 담당하며 일반 Chat RAG에는 적용하지 않는다. Chat RAG의 토큰 초과 시 발췌·하위 근거 제외도 LLM 없이 수행하지만 byte fitting과는 별개이다.

둘째, context capacity error fallback의 LLM compaction이다. 이는 upstream이 400 또는 413 계열 context length error를 반환했을 때, selected RAG hit를 upstream LLM으로 압축해 재시도하는 경로다. `src/contextCompactor.ts`와 `completeCompactRagErrorFallback()`가 담당한다.

### 11.2 LLM context compaction

LLM context compaction은 `compactHitsForContext()`를 사용한다. 각 hit에 대해 compaction prompt를 만들고 upstream LLM에 JSON 응답을 요구한다. 응답에는 compact body, preserved facts, source excerpts가 들어올 수 있다.

Compaction 결과는 다음 metadata를 갖는다.

- `context_compacted: true`
- `compact_mode: 'llm'`
- `compact_target_chars`
- `compact_query_tokens`
- `compact_source_chars`
- `compact_error`

runtime을 사용할 수 없거나 timeout이 발생하면 해당 hit는 `llm_skipped` 상태가 되고 원문 또는 기존 hit가 유지된다. 이 경로는 deterministic body budget fitting과 달리 upstream LLM에 의존한다.

### 11.3 Context capacity fallback

Non-stream RAG 요청에서 upstream이 context capacity error를 반환하면 provider는 fallback을 시도할 수 있다. 조건은 다음과 같다.

- preRagEnabled이다.
- stream 요청이 아니다.
- agentic 요청이 아니다.
- compaction이 enabled이다.
- 아직 fallback을 시도하지 않았다.
- included RAG 문서가 있다.
- upstream status가 400 또는 413이다.
- error text가 context length, token limit, prompt too long 계열로 보인다.

fallback은 available context token을 error message에서 추출할 수 있으면 이를 사용한다. base prompt token, docs chars/token, 문서 수를 바탕으로 per-doc target chars를 계산한다. 이후 최대 6회까지 target chars를 줄이며 compacted package를 만들고, estimated input tokens가 available context token 아래로 내려가면 재시도한다.

### 11.4 Long-context synthesis

Long-context synthesis는 많은 RAG 문서를 단계적으로 합성하는 stream/non-stream 공통 경로다. 조건은 다음과 같다.

- agentic 요청이 아니다.
- adaptive context가 완전히 fit하지 않는다.
- long-context synthesis가 enabled이다.
- included 문서 수가 `longContextSynthesisMinDocs` 이상이다.

동작은 다음과 같다.

1. `docHits`를 group size 단위로 나눈다.
2. 각 group에 대해 group context message를 만든다.
3. group synthesis prompt로 partial answer를 생성한다.
4. partial이 비어 있으면 fallback evidence draft를 만든다.
5. 모든 partial answer를 final synthesis prompt에 넣어 최종 답변을 생성한다.

이 방식은 단일 prompt에 모든 문서를 넣지 않고, group-level partial evidence를 단계적으로 압축하여 최종 답변을 만든다.

### 11.5 Streaming과 공용 upstream 연결

큰 Chat RAG도 최종 답변 토큰을 upstream에서 받는 대로 전달한다. `large_rag_stream_mode=upstream_stream`이며 고정 byte 초과를 이유로 non-stream 호출 후 SSE replay로 전환하지 않는다. 다문서 합성은 그룹 처리 중 heartbeat/progress comment를 보내고 최종 합성만 실시간 전달한다. 중간 구조화 초안은 답변에 섞지 않는다.

Chat·Wiki·Agentic의 모든 completion은 프로세스 공용 FIFO client를 통과하며 한 번에 하나씩 실행한다. 외부 non-stream 요청도 내부 upstream 통신은 streaming이고 완성된 JSON으로 반환한다. idle timeout 기본값은 15분이며 청크 수신 때 갱신한다. 종료 표시 뒤 usage/DONE 대기와 EOF 복구 조건은 [매뉴얼](./manual.md#provider-timeout)에 설명한다.

---

## 제12장. Trace, UI 표시, history 저장, citation audit

### 12.1 RAG trace header

Provider는 RAG trace를 `X-Rag-Trace` header에 base64 JSON으로 넣는다. header에는 모든 내부 object를 그대로 넣지 않고 `compactRagTraceForHeader()`로 축약한 필드만 넣는다.

주요 필드는 다음과 같다.

- `requested_top_k`
- `retrieved_count`
- `selected_before_budget_count`
- `included_count`
- `compacted_count`
- `clipped_count`
- `omitted_count`
- `context_chars`
- `context_docs_budget`
- `context_total_budget`
- `upstream_prompt_budget_bytes`
- `upstream_prompt_budget_target_bytes`
- `upstream_prompt_original_estimated_bytes`
- `upstream_prompt_estimated_bytes`
- `upstream_prompt_budget_applied`
- `upstream_prompt_compacted_count`
- `upstream_prompt_omitted_count`
- `history_compaction_applied`
- `history_compaction_original_message_count`
- `history_compaction_preserved_message_count`
- `history_compaction_summary_chars`
- `large_rag_stream_mode`
- `search_candidate_counts`
- `timings`
- `included_hits`
- `omitted_hits`
- `rag_error_fallback_*`
- `compaction_*`

### 12.2 Renderer trace 표시

`renderer/features/chat/rag.ts`는 `ragTrace`를 받아 status summary와 debug UI에 표시한다. `renderRagTraceSummary()`는 검색 요청 수, 검색 결과 수, 포함 수, timing, upstream budget 적용 여부, upstream byte, history compaction 여부, stream mode, compact/clip/omit 수를 한 줄 summary로 만든다.

### 12.3 Compaction notice

Renderer는 `maybeShowRagCompactionNotice()`에서 다음 조건을 검사한다.

- `upstream_prompt_budget_applied === true`
- 또는 `history_compaction_applied === true`

둘 다 true이면 사용자에게 "요청이 커서 RAG 문서와 이전 대화를 압축해 보냈습니다."라는 알림을 표시한다. history만 압축되면 이전 대화 압축 알림, RAG만 축소되면 RAG 문서 압축 알림을 표시한다. `lastRagCompactionNoticeKey`로 동일 trace에 대한 중복 notice를 막고, 새 chat 요청이 시작되면 key를 reset한다.

### 12.4 History 저장

Provider는 user message를 submitted 상태로 먼저 history에 저장할 수 있다. 이후 assistant 답변이 완료되면 assistant message를 저장하면서 rag trace, citation audit, continuation count, reasoning metadata, source 정보를 metadata에 붙인다.

streaming 요청에서는 SSE frame을 파싱해 partial assistant text와 reasoning text를 축적한다. stream이 정상 종료되면 최종 text를 history에 저장하고, 오류가 발생하면 partial text가 있으면 partial source로 저장할 수 있다.

### 12.5 Citation audit

`src/citationAudit.ts`는 답변 markdown에서 `[D#]` citation id를 추출한다. available citation id는 explicit citations가 있으면 그것을 우선 사용하고, 없으면 rag trace의 included hits에서 만든다.

Audit은 다음을 계산한다.

- 사용된 citation id
- available citation id와 매칭되는 supported id
- 없는 citation을 참조한 unsupported id
- citation이 없는 factual sentence
- factual sentence count
- citation coverage
- warning count
- RAG search timing summary

factual sentence 판정은 휴리스틱이다. 숫자, API/HTTP/RAG/LLM/BM25/SQLite/LanceDB/Wiki/OpenAI/STIX/MITRE 같은 keyword, 긴 한글 문장 등을 factual candidate로 본다.

---

## 제13장. 검증 체계와 smoke script

### 13.1 핵심 smoke script

RAG 구현은 여러 smoke script로 검증된다. package script 기준 주요 항목은 다음과 같다.

| Script | 검증 목적 |
| --- | --- |
| `smoke:wiki-rag-worker` | RAG worker의 검색, context 조립, trace 반환 |
| `smoke:rag-llm-qa` | RAG 기반 LLM QA 경로 |
| `smoke:rag-chat-40-docs` | 많은 RAG 문서에서 included/omitted/trace 일관성 |
| `smoke:rag-upstream-error-fallback` | upstream context error fallback |
| `smoke:rag-upstream-prompt-budget` | 기존 byte budget helper와 history compaction 호환 회귀 |
| `smoke:rag-large-stream-budget` | 33KB 초과 RAG의 streaming·이어쓰기·JSON 호환 전송, token 초과 차단 |
| `smoke:rag-context-window` | 문서 수, 순위 보존, 토큰 예산, 모델명 추정, 이미지·도구·출력 예약 |
| `smoke:rag-eval-suite` | RAG 평가 fixture |
| `smoke:rag-chat-40-docs:real` | 실제 LLM 기반 40문서 RAG |
| `smoke:rag-chat-40-docs:real-natural` | 자연 질의 기반 실제 LLM RAG |
| `smoke:citation-audit` | citation audit 휴리스틱 |
| `smoke:context` | context assembler와 packing |
| `smoke:db-fresh-schema` | fresh SQLite schema에 current search state만 생성되고 legacy table/column이 없는지 검증 |
| `smoke:wiki-search-projection` | 문서 변경을 chunk/vector/edge/head generation에 반영 |
| `smoke:wiki-search-rebuild-process` | shadow generation rebuild, 검증, manifest cutover |
| `smoke:wiki-lance-capabilities` | BM25/n-gram/scalar/label-list/ANN index capability |
| `smoke:wiki-search-lance-only` | 검색 요청이 SQLite FTS/hydrate 없이 LanceDB만 사용하는지 검증 |
| `smoke:mcp-process-manager` | persistent MCP utility process 연결 재사용, 설정 reconcile, crash recovery |
| `smoke:mcp-rag` | read-only MCP hit의 Wiki RAG 병합과 failure isolation |

`benchmark:wiki-search-runtime`은 기존 config/index와 정답 case 파일을 사용해 Wiki/MCP/RAG 경로를 읽기 전용으로 측정하며 fixture 생성·재색인·설정 저장은 하지 않는다. `benchmark:wiki-search-fusion`은 ANN/BM25/n-gram/graph/RRF 채널별 품질과 지연을 측정한다.

### 13.2 토큰 예산과 기존 helper 회귀

`scripts/smoke-rag-context-window.ts`는 33KB 초과 20개 근거의 전체 포함, 작은 context에서 순위 보존·경계 발췌, 프로필 없는 모델명 추정, 이미지·도구·출력 예약, IPC continuation 예약, 입력 초과 차단을 확인한다. Worker가 요청의 도구와 출력 설정까지 계산하는지도 검증한다.

`scripts/smoke-rag-upstream-prompt-budget.ts`는 일반 Chat RAG의 현재 정책이 아니라 기존 byte fitting helper와 history compaction의 호환성을 검증한다.

### 13.3 실제 전송 회귀

`scripts/smoke-rag-large-stream-budget.ts`는 33KB 초과 RAG의 streaming·이어쓰기·non-stream 응답을 로컬 mock upstream으로 확인한다. 첫 delta를 지연 없이 전달하고 JSON 응답도 SSE와 호환되어야 한다. 추정 입력 한도 초과는 upstream 호출 전에 차단하며, 비-RAG의 기존 byte 제한은 유지되어야 한다.

### 13.4 UI static smoke

`scripts/smoke-knowledge-wiki-ui.ts`는 renderer bundle source에서 compaction notice 함수와 trace field handling이 존재하는지 확인한다. 이는 실제 browser e2e까지는 아니지만, RAG/history compaction trace를 받아 사용자 알림 경로가 유지되는지 static regression으로 잡는다.

---

## 제14장. 한계, 운영상 주의점, 개선 방향

### 14.1 현재 한계

- 검색은 matched chunk 묶음을 사용하므로 선택되지 않은 긴 문서의 다른 구간까지 답변 근거에 자동 포함하지 않는다.
- 검색 순위는 답변의 사실 정확도를 보장하지 않는다. 벡터 우선·graph benchmark는 검색/문맥 포함을 측정하며 실제 생성 답변의 정확도와 구분한다.
- 검색 deadline은 대기 예산이며 동기 JS·취소 불가능한 native I/O와 전체 UI 지연을 강제로 제한하지 못한다.
- LLM compaction은 upstream과 모델 품질에 의존하고 실패하면 skipped 상태를 남긴다.
- 모델 토큰 수와 graph 토큰 상한은 추정이다. 실제 tokenizer·서버 배포 한도와 차이가 있을 수 있다.
- trace header는 축약본이며 전체 근거·진단은 응답/history의 metadata와 함께 확인한다.

### 14.2 운영상 주의점

RAG timeout이나 proxy timeout을 분석할 때는 세 가지 body 크기를 구분해야 한다.

1. renderer에서 local provider로 들어오는 request body
2. provider 내부에서 RAG context를 조립한 logical prompt
3. provider가 upstream/model server로 보내는 최종 JSON body

`provider.requestBodyMaxBytes`는 첫 번째에 적용된다. `rag.upstreamMaxBytes`는 세 번째 중 비-RAG·공용 작업에 적용되며 일반 Chat RAG에는 적용되지 않는다. Agentic은 별도 1 MiB 전송 상한을 사용한다. nginx proxy 앞에서 timeout이 발생한다면 어느 방향의 request가 timeout인지 먼저 확인해야 한다.

### 14.3 개선 방향

향후 개선 방향은 다음과 같다.

1. context assembler의 `matched_child`, sibling, parent summary 구조를 실제 chunk retrieval output에 더 많이 연결한다.
2. vector index diagnostics와 25k+ chunk benchmark를 release check에 포함한다.
3. deterministic history summary에 중요도 기반 selection을 추가한다.
4. RAG trace를 별도 local debug endpoint 또는 history metadata에서 더 풍부하게 조회하게 한다.
5. ANN probe/refine와 channel candidate limit을 corpus 규모에 맞게 자동 조정한다.
6. long-context synthesis의 partial answer quality를 citation coverage와 함께 평가한다.
7. body budget fitting 결과를 Admin 진단 화면에서 request별로 더 명확히 보여준다.

---

## 구현 기준과 검증 범위

현재 구현은 SQLite 원본·상태 저장소, LanceDB 벡터 우선 선택·BM25 추가·직접 링크 graph, 공통 Wiki/MCP 병렬 검색, matched-chunk citation, 모델 입력 토큰 fitting을 연결한다. 비교용 weighted RRF와 비-RAG byte fitting을 현재 기본 경로와 구분한다.

설정 기본값과 API 경로는 [코드 생성 기준표](./docs/runtime-reference.md), 이번 대조 범위와 검증 결과는 [구현·문서 감사](./docs/implementation-doc-audit-2026-10-17.md)에 기록한다. 실제 외부 모델·SSH·설치본 품질은 해당 환경의 별도 검증이 필요하다.
