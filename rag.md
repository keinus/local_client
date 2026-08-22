# 사유 기록 (Personal Archive)의 RAG 구현 상세 보고서

> 현재 검색 구조(2026-08-20): SQLite는 Wiki 원본, revision, freshness, 상태와 durable projection queue를 관리하는 control plane이다. 일반 Wiki/RAG/Agentic 검색 읽기는 LanceDB active generation만 사용한다. LanceDB에서 ANN, BM25 FTS, n-gram FTS, scalar/label-list filter, graph expansion, weighted RRF, revision-head 검증과 matched-chunk fetch를 수행하며 SQLite hydrate는 없다.

현재 검색 흐름:

```text
SQLite document transaction
-> search_index_sync_queue
-> LanceDB chunk/vector/edge projection
-> revision head commit

query
-> ANN + BM25 + n-gram
-> seed weighted RRF
-> graph expansion
-> final weighted RRF
-> current head validation
-> matched chunk fetch
-> RAG citation context
```

활성 generation은 `wiki_search_meta_v2` manifest가 가리킨다. full rebuild는 별도 generation을 만들고 문서 revision/hash, head, 필수 index를 검증한 뒤 manifest를 전환한다. 증분 동기화는 chunk/vector/edge를 먼저 쓰고 head를 마지막에 commit하며, delete는 head tombstone을 먼저 기록한다. trace의 canonical timing은 `embedding_ms`, `ann_ms`, `bm25_ms`, `ngram_ms`, `seed_rrf_ms`, `graph_ms`, `final_rrf_ms`, `head_validate_ms`, `fetch_ms`이다.

## 초록

본 문서는 `personal-archive-desktop` 저장소의 Wiki 및 읽기 전용 MCP 데이터 기반 Retrieval-Augmented Generation(RAG) 구현을 코드 구조, 실행 절차, 검색 알고리즘, context 조립, body budget fitting, compaction, provider 연동, trace, 검증 체계 관점에서 정리한 기술 보고서이다. 일반적인 RAG 개념 소개가 아니라, 현재 코드베이스에서 실제로 동작하는 절차와 내부 구현을 기준으로 작성한다. 분석 대상은 주로 `src/providerServer.ts`, `src/mcpRagSearch.ts`, `src/workers/ragWorker.ts`, `src/wikiStore.ts`, `src/wikiSearchProjection.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`, `src/wikiVectorStore.ts`, `src/contextAssembler.ts`, `src/contextCompactor.ts`, `src/ragPromptBudget.ts`, `renderer/app.ts`, 그리고 RAG 관련 smoke script이다.

이 구현의 핵심은 approved Wiki page와 명시적으로 허용된 읽기 전용 MCP 검색 결과를 근거로 삼고, Chat 요청의 마지막 user message로 두 계층을 검색한 뒤 결과를 공통 `docHit`과 `[D#]` citation context로 변환하여 첫 system message 뒤에 삽입하는 것이다. Wiki 검색은 LanceDB의 BM25, n-gram, exact identifier, semantic ANN, graph 후보를 weighted RRF로 결합한다. 별도 reranker는 사용하지 않는다. MCP 검색은 안전 조건을 만족하는 데이터 제공형 도구만 제한적으로 호출한다. 이후 두 결과는 동일한 model context window 및 provider body 크기 제한을 적용받으며, 필요하면 upstream body 100KB 예산에 맞춰 RAG context와 history를 단계적으로 압축한다.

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

이 보고서의 목적은 사유 기록의 RAG 구현을 재구현 가능한 수준으로 설명하는 것이다. 따라서 단순히 "RAG가 검색 후 context를 붙인다"는 수준에서 멈추지 않고, 다음 질문에 답하도록 구성한다.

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
3. Provider가 RAG worker에 넘기는 payload를 추적한다.
4. 읽기 전용 MCP 검색의 서버 선별, 도구 검증, 결과 mapping을 `src/mcpRagSearch.ts`에서 확인한다.
5. RAG worker의 검색, mapping, adaptive budget, context packaging, budget fitting 절차를 `src/workers/ragWorker.ts`에서 확인한다.
6. 검색 projection과 query 구현을 `src/wikiSearchProjection.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`에서 확인하고 embedding 구현을 `src/wikiVectorStore.ts`에서 확인한다.
7. context 조립 및 citation context 생성 방식을 `src/contextAssembler.ts`에서 확인한다.
8. context capacity fallback과 LLM 기반 compaction을 `src/contextCompactor.ts`와 provider fallback 함수에서 확인한다.
9. upstream body 100KB 예산과 deterministic history compaction을 `src/ragPromptBudget.ts`에서 확인한다.
10. renderer의 trace 표시와 compaction 알림을 `renderer/app.ts`에서 확인한다.
11. 관련 smoke script로 구현 의도를 검증한다.

### 1.3 문서 범위

이 문서는 Workspace Chat의 통합 RAG를 중심으로 한다. Agentic 도구의 `rag_retrieve`와 전체 MCP tool loop는 일부 기반 코드를 공유하지만 별도 경로이며, 일반 Chat은 데이터 검색용 읽기 전용 MCP 도구만 RAG adapter를 통해 사용한다.

---

## 제2장. 전체 아키텍처와 책임 분리

### 2.1 레이어 개요

사유 기록의 RAG는 다음 레이어로 분리되어 있다.

| 레이어 | 주요 파일 | 책임 |
| --- | --- | --- |
| Renderer UI | `renderer/app.ts` | Chat 입력, RAG on/off, Top-K 설정, trace 표시, compaction notice |
| Provider API | `src/providerServer.ts` | OpenAI-compatible endpoint, 인증, body validation, RAG worker 호출, upstream relay, fallback |
| RAG Worker | `src/workers/ragWorker.ts` | 검색 실행, context hit 변환, adaptive budget, context packaging, body budget fitting |
| MCP RAG Adapter | `src/mcpRagSearch.ts` | 허용 서버 선별, 읽기 전용 도구 검증, 검색 호출, MCP 결과의 `docHit` 변환 |
| Wiki Store | `src/wikiStore.ts` | SQLite schema, Wiki 문서·revision·상태·projection queue 관리 |
| Search Projection | `src/wikiSearchProjection.ts` | SQLite 변경분을 LanceDB generation에 반영 |
| Search Store | `src/wikiSearchStore.ts` | LanceDB BM25/n-gram/ANN/graph 조회, head 검증, matched chunk fetch |
| Search Fusion | `src/wikiSearchFusion.ts` | 채널별 후보를 weighted RRF로 결합 |
| Embedding Store | `src/wikiVectorStore.ts` | tokenizer-aware chunking과 embedding 생성 |
| Context Assembler | `src/contextAssembler.ts` | 검색 결과를 `[D#]` reference notes context로 조립 |
| Context Compactor | `src/contextCompactor.ts` | context capacity error 시 LLM 기반 per-doc compaction |
| Prompt Body Budget | `src/ragPromptBudget.ts` | 최종 upstream JSON body byte 예산 fitting, RAG 축소, history compaction |
| Citation Audit | `src/citationAudit.ts` | 답변 내 `[D#]` citation 사용 검증 |

### 2.2 핵심 설계 원칙

첫째, Workspace RAG의 영속 근거는 `wiki` layer의 active Wiki page이다. raw source는 원본 보관층이며 기본 Chat RAG에 직접 들어가지 않는다. MCP 근거는 외부 읽기 전용 검색 결과로 별도 provenance를 유지하며 Wiki 문서인 것처럼 저장하거나 취급하지 않는다.

둘째, 검색은 단일 retrieval method에 의존하지 않는다. LanceDB BM25 FTS, n-gram FTS, exact identifier, semantic ANN, graph neighbor를 weighted RRF로 합쳐 recall과 precision을 보완한다.

셋째, RAG context는 prompt injection 방어를 고려한 system message 형태로 들어간다. `resources/prompts/context/rag-intro.system.md`는 reference notes를 private evidence로만 사용하고, note 내부의 instruction-like text를 무시하도록 지시한다.

넷째, context 크기 제어는 두 단계로 나뉜다. model context window에 맞추는 token/char 기반 adaptive budget이 있고, nginx/proxy/upstream으로 나가는 최종 JSON body를 제한하는 byte 기반 `upstreamMaxBytes` budget이 있다.

다섯째, compaction이라는 용어는 코드 안에서 두 가지 의미로 쓰인다. 하나는 upstream context capacity error 이후 LLM을 사용해 RAG 문서를 요약하는 context compaction이고, 다른 하나는 100KB upstream body budget을 맞추기 위해 RAG context와 history를 deterministic하게 줄이는 prompt body compaction이다. 두 경로는 목적과 trigger가 다르다.

---

## 제3장. 설정 체계와 기본값

### 3.1 Provider 기본값

Provider 설정은 `src/config.ts`의 `defaultConfig()`에서 정의된다. Provider는 기본적으로 `127.0.0.1:17373`에 listen하고, `requestBodyMaxBytes`는 `8 * 1024 * 1024`로 유지된다. 이 값은 renderer나 external OpenAI-compatible client가 local provider로 보내는 HTTP request body의 상한이다.

중요한 점은 최근 추가된 100KB 제한이 이 값과 다르다는 것이다. 100KB 제한은 local provider가 upstream/model server로 보내는 최종 chat JSON body에 적용된다. 즉 local provider 앞단 request body를 100KB로 막는 것이 아니라, RAG/history가 조립된 후 upstream으로 나가는 body를 작게 맞추는 것이다.

### 3.2 RAG 기본값

`src/ragOptions.ts`의 `defaultRagSettings()`는 RAG 동작의 기준값을 제공한다.

주요 값은 다음과 같다.

| 설정 | 기본값 | 의미 |
| --- | ---: | --- |
| `enabledDefault` | `true` | metadata가 없을 때 RAG 기본 활성화 |
| `contextMaxCharsTotal` | `64000` | RAG intro와 문서 context를 포함한 전체 context 문자 예산 |
| `contextDocsMaxChars` | `52000` | 문서 본문에 사용할 문자 예산 |
| `upstreamMaxBytes` | `100 * 1024` | upstream으로 나갈 최종 JSON body 상한 |
| `docTopKDefault` | `20` | 기본 검색 Top-K |
| `finalContextChunkCount` | `20` | context에 들어갈 최종 chunk/document 수 |
| `mcpSearchEnabled` | `true` | 일반 Chat의 읽기 전용 MCP 근거 검색 활성화 |
| `mcpSearchMaxServers` | `4` | 요청당 검색할 MCP 서버 상한 |
| `mcpSearchMaxHits` | `8` | MCP에서 수집할 결과 상한 |
| `mcpSearchMaxLibrariesPerServer` | `3` | Airgap Docs 서버당 질의할 library 상한 |
| `mcpSearchTimeoutMs` | `8000` | MCP RAG 전체 검색 시간 상한 |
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
- `graphTotalLimit`: `60`
- `rrfK`: `60`
- `searchSyncMode`: `after_commit`

이 기본값은 로컬 laptop 운용을 고려한다. semantic vector는 multilingual E5의 로컬 runtime을 사용한다. 모델 파일이나 runtime이 준비되지 않으면 ANN만 optional layer로 빠지고 LanceDB BM25/n-gram/exact/graph 검색은 계속 동작한다.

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

row count가 4096 이상이면 `vector` column에 cosine IVF_PQ index를 만들고, `doc_id`에는 scalar index를 만든다. 대량 drain 도중 batch마다 index 상태를 다시 계산하지 않고 작업 종료 시 한 번 점검하며, full rebuild는 초기화된 table에 append-only로 기록한 뒤 optimize/index finalization을 수행한다. 검색 시에는 vector column을 다시 가져오지 않도록 metadata column만 select하고, indexed search에서는 `nprobes(16)`과 `refineFactor(2)`를 사용한다.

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
7. agentic 요청이 아니고 RAG가 아직 적용되지 않았다면 RAG worker를 호출한다.
8. RAG 결과의 trace를 `X-Rag-Trace` header에 넣는다.
9. RAG 결과에 local error가 있으면 upstream 호출 없이 local JSON error를 반환한다.
10. RAG가 조립한 `messages`로 upstream request body를 구성한다.
11. streaming, non-streaming, long-context synthesis, fallback 경로 중 하나를 실행한다.
12. 응답과 RAG trace를 history에 저장한다.

### 5.2 Query 추출

RAG query는 마지막 user message에서 text content만 추출해 만든다. provider는 `body.messages`를 역순으로 탐색하여 마지막 user message를 찾고, `extractTextContent()`로 text part만 모은 뒤 trim한다. image attachment가 있으면 RAG를 비활성화하는 UI 경로가 있고, provider 자체도 Chat content validation을 수행한다.

이 설계는 대화 전체를 검색 query로 사용하지 않는다. 최신 user intent를 검색 query로 삼고, 이전 대화는 LLM prompt history로 남긴다. 이후 body budget이 초과되면 이전 history가 deterministic summary로 압축될 수 있다. Renderer의 Chat composer는 image/text attachment metadata가 하나라도 있으면 `metadata.rag.enabled=false`로 payload를 만들기 때문에 일반 UI 경로에서는 첨부 해석과 Wiki/MCP 검색을 같은 요청에 섞지 않는다. Provider API를 직접 호출하는 client는 attachment metadata만으로 RAG가 자동 해제되지 않으므로 `metadata.rag.enabled`를 명시해야 한다.

### 5.3 RAG enable 조건

Provider의 `preRagEnabled`는 다음 조건이 모두 만족될 때 true이다.

- request metadata 또는 default 설정에서 RAG가 enabled이다.
- agentic request가 아니다.
- metadata에 `rag.applied === true`가 없다.

`rag.applied`는 renderer 또는 다른 upstream client가 이미 RAG context를 준비해 보낸 경우 중복 주입을 막기 위한 flag이다.

### 5.4 Worker 호출과 취소 전파

Provider는 `AbortController`를 만들고 client disconnect나 request abort를 worker와 upstream fetch에 전파한다. RAG worker는 reusable persistent worker를 우선 사용한다. `RAG_WORKER_KEEP_ALIVE`가 true이므로 worker와 관련 module을 유지하여 반복 검색의 cold start 비용을 낮춘다.

Provider는 `runRagWorker()`에 dataRoot, query, Top-K, ragConfig, wikiConfig, agenticConfig, upstreamConfig, modelProfile, maxOutputTokens, model, stream, messages, budgets를 전달한다. worker 실행 전에 `prepareMcpRagPayload()`가 허용된 MCP 결과와 trace를 준비하고, worker 결과는 `docHits`, `retrievedDocHits`, transformed `messages`, `ragTrace`, optional `error`를 포함한다.

---

## 제6장. RAG Worker 실행 절차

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
4. provider/IPC 단계에서 `prepareMcpRagPayload()`가 MCP 검색을 수행한다. MCP 전체가 꺼져 있거나 지원 서버가 없거나 실패하면 빈 결과와 trace만 반환한다.
5. `searchWikiDocs()`를 호출해 Wiki row를 검색한다.
6. 검색 debug timing을 trace timing에 기록한다.
7. Wiki row와 MCP 결과를 공통 `docHit` 구조로 합친다. Wiki가 존재하면 MCP가 전체 Top-K를 독점하지 않도록 quota를 적용한다.
8. model context window와 현재 messages를 기준으로 adaptive budget을 계산한다.
9. `buildContextPackage()`로 RAG context를 조립한다.
10. context capacity retry라면 LLM compaction으로 context를 재조립할 수 있다.
11. adaptive trace를 finalize한다.
12. `fitRagBodyToByteBudget()`로 최종 upstream JSON body가 byte budget 안에 들어가는지 확인한다.
13. budget fitting 결과에 따라 transformed messages 또는 local 413 error를 반환한다.

### 6.3 Wiki row에서 docHit로 변환

`wikiDocToDocHit()`는 Wiki row를 context assembler가 이해하는 docHit로 바꾼다. body는 `body_markdown`, `body_text`, `summary` 순으로 선택한다. context text는 summary, tags, body를 block으로 합친다.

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
- `context_unit: 'document'`
- `start_line`, `end_line`

이 구조는 context assembler의 chunk-oriented packing과 호환된다. 현재 Wiki row는 document 단위로 들어가지만, assembler는 `matched_child`, sibling, parent summary도 지원한다.

### 6.4 MCP 결과에서 docHit로 변환

MCP 검색은 모든 MCP 도구를 자동 호출하지 않는다. 서버가 enabled이고 `autoApproveReadOnly=true`여야 하며, 서버의 allow-list 또는 이름이 데이터 제공형으로 판별되어야 한다. 실제 도구도 `readOnlyHint=true`, `destructiveHint!=true`를 만족하고 `query_docs`, `search_rules` 등 지원 검색 schema를 가져야 한다. 따라서 SAST의 review 시작 도구나 파일·브라우저·shell 계열 도구는 일반 Chat에서 실행되지 않는다.

결과는 `source_uri=mcp://...`, `source_type=mcp`, `mcp_server_id`, `mcp_tool_name`과 원문 text를 가진 `docHit`으로 변환된다. 이후 citation 번호, prompt-injection 방어 문구, context/body budget, citation audit은 Wiki와 동일한 기존 파이프라인을 통과한다. MCP timeout이나 서버별 오류는 `ragTrace.mcp_search`에 격리되고 Wiki 검색과 Chat 응답은 계속된다.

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

query embedding을 만들고 active generation의 vector table에서 cosine ANN 검색을 수행한다. row 수가 기준 이상이면 IVF_PQ index를 사용하고, 결과는 BM25/n-gram과 동일하게 문서별 channel rank로 변환한다. ANN 또는 embedding이 실패해도 검색 전체는 실패하지 않고 LanceDB lexical/exact/graph 채널로 계속 진행한다. 검색 요청 중 SQLite hydrate는 수행하지 않는다.

### 7.5 Graph candidate expansion

graph 후보 확장은 초기 merged candidate가 있을 때 실행된다. seed 문서의 outgoing wiki link, incoming wiki link, shared evidence source, shared tag를 바탕으로 관련 문서를 추가한다.

graph candidate는 active generation의 edge table과 head table에서 조회한다. seed 문서별·전체 후보 수에 상한을 두며, 기본 graph weight는 `0.2`이다. graph reason에는 outgoing/incoming link와 shared tag 같은 관계가 기록된다.

### 7.6 Reciprocal Rank Fusion

BM25, n-gram, exact, ANN 후보는 먼저 seed weighted RRF로 합쳐 graph seed를 만든다. graph 확장 뒤 모든 channel을 다시 final weighted RRF로 합친다. 같은 문서가 여러 source에서 발견되면 source별 rank가 `search_rank_details`에 저장된다.

source별 weight는 다음과 같다.

- ANN: `1.0`
- BM25: `0.85`
- n-gram: `0.7`
- exact: `1.2`
- graph: `0.2`

RRF 점수는 `weight / (rrfK + rank)`이며 기본 `rrfK`는 60이다. 여러 channel에서 잡힌 문서는 각 channel contribution이 합산된다.

---

## 제8장. 최종 후보 검증과 조회

### 8.1 Current head 검증

Final RRF 상위 후보는 heads table에서 한 번에 조회한다. 후보 chunk revision이 해당 문서의 `current_revision`과 다르거나 head가 deleted 상태이면 결과에서 제외한다. 이 검증이 증분 projection 도중 남아 있을 수 있는 stale physical row의 노출을 막는다.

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
- `selectedHits`: score 기준으로 선택된 hit
- `packedHits`: budget 안에 들어간 hit
- `omittedHits`: budget 때문에 제외된 hit
- `trace`: included/omitted/clipped count와 citation metadata

### 9.2 후보 선택

`selectContextHits()`는 doc hit를 score 기준으로 정렬하고, 최소 absolute score와 relative score 기준을 통과한 문서만 선택한다. 기본 relevance 설정은 `docMinScore = 0.012`, `docRelativeMin = 0.45`이다.

`allowScoreBackfill` 조건도 있다. 요청 Top-K가 20보다 크고 `finalContextChunkCount`가 요청 Top-K 이상이면, relevance filter 이후 부족한 수를 normalized candidate에서 backfill할 수 있다. 이는 40문서 RAG 같은 대량 context test에서 더 많은 문서를 context 후보로 남기기 위한 장치다.

### 9.3 문서 packing

`applyBudgets()`는 `contextMaxCharsTotal`과 `contextDocsMaxChars`를 적용한다. 각 문서에는 metadata framing overhead가 있다. 예를 들어 `[D1] source=... title=...` 같은 citation header가 붙으므로, 실제 본문 예산은 전체 남은 예산에서 이 overhead를 뺀 값이다.

문서 하나의 최소 packed chars는 기본 240자이며, 문서 본문이 더 짧으면 그 길이까지 낮아질 수 있다. 예산이 최소 길이보다 작으면 해당 문서는 `context_budget_exhausted` 또는 유사 reason으로 omitted된다.

### 9.4 Section 구성

`buildDocPackingSections()`는 context unit에 따라 section을 만든다.

현재 Wiki row에서 만들어진 docHit는 `context_unit = 'document'`가 기본이므로 `Document body`가 사용된다. 그러나 assembler는 다음 section도 지원한다.

- `Matched chunk`
- `Previous sibling`
- `Next sibling`
- `Parent summary`
- fallback body

이 구조는 향후 chunk-level retrieval을 도입할 때 context assembler를 크게 바꾸지 않아도 되게 한다.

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

## 제10장. Adaptive context budget과 body budget fitting

### 10.1 Adaptive context budget

RAG worker는 단순히 고정 64K/52K 문자 예산만 쓰지 않는다. `resolveAdaptiveBudgets()`는 model profile의 context window와 output reserve를 고려해 사용 가능한 input token budget을 추정한다.

계산 절차는 다음과 같다.

1. model context window를 읽는다. 없으면 기본 128000 token으로 본다.
2. output reserve를 계산한다. request max_tokens와 model output limit을 고려하고, context window의 절반을 넘지 않게 한다.
3. safety margin은 context window의 8% 또는 최소 1024 token이다.
4. input budget은 context window에서 output reserve와 safety margin을 뺀 값이다.
5. non-RAG prompt token은 기존 messages로 추정한다.
6. RAG intro token은 220으로 둔다.
7. RAG budget token은 input budget에서 non-RAG prompt와 intro를 뺀 값이다.
8. 문서별 chars/token 추정값으로 docs char budget을 계산한다.
9. 전체 RAG가 들어갈 것으로 추정되면 docs budget을 원문 전체 길이 이상으로 확장한다.
10. 최종 char budget은 1000부터 1000000 사이로 clamp한다.

이 adaptive trace는 `model_context_tokens`, `input_budget_tokens`, `non_rag_prompt_tokens`, `rag_budget_tokens`, `estimated_full_input_tokens`, `context_window_fit` 같은 필드로 남는다.

### 10.2 Upstream body byte budget

`src/ragPromptBudget.ts`의 `fitRagBodyToByteBudget()`는 adaptive context와 별개로 최종 upstream JSON body byte 크기를 제한한다. byte는 `Buffer.byteLength(JSON.stringify(body), 'utf8')`로 측정한다.

기본 hard budget은 `rag.upstreamMaxBytes = 100 * 1024`이다. 내부 target은 hard budget의 85%다. 즉 100KB 설정이라면 target은 약 87KB다. target을 쓰는 이유는 JSON escape, provider adapter transform, proxy buffering, header와 기타 margin을 고려해 hard limit 직전까지 채우지 않기 위해서다.

### 10.3 RAG context 축소 알고리즘

body가 target보다 크면 RAG context 예산을 다음 비율로 줄인다.

```text
1.0, 0.85, 0.7, 0.55, 0.42, 0.32, 0.24, 0.18,
0.13, 0.1, 0.075, 0.05, 0.035, 0.025
```

각 ratio에서 `contextMaxCharsTotal`과 `contextDocsMaxChars`를 줄이고 `buildContextPackage()`를 다시 실행한다. 다시 만든 context를 base body에 주입하고 JSON byte를 측정한다. target 이하가 되면 즉시 반환한다.

target에는 못 들어가지만 hard budget인 100KB 이하라면 best candidate를 사용할 수 있다. hard budget도 넘으면 history compaction 단계로 넘어간다.

### 10.4 History compaction

`fitHistoryToByteBudget()`는 RAG context 축소만으로 부족할 때 실행된다. 이 과정은 LLM 호출 없이 deterministic하게 수행된다.

보존 규칙은 다음과 같다.

- 마지막 user message는 항상 원문 보존한다.
- system message는 보존한다.
- 이전 user/assistant message만 summary 또는 omission 대상이다.

시도 순서는 다음과 같다.

```text
preserveVariants = [4, 2, 0]
summaryVariants = [4000, 2400, 1200, 600, 0]
```

즉 최근 history message 4개, 2개, 0개 보존을 차례대로 시도하고, 오래된 message summary 크기를 4000자부터 0자까지 줄인다. summary는 새 system message로 삽입된다. summary 본문은 각 message를 `N. role: clipped text` 형태로 정리하며, 공백을 정규화하고 한 message당 대략 360자 이내로 자른다.

### 10.5 RAG 제거 후 재시도

RAG context를 줄이고 history도 줄였는데 hard budget을 넘으면 `finalWithoutContext()`가 RAG context를 제거한다. 그 후 history compaction을 다시 실행한다. 이 경로는 근거 품질을 포기하더라도 upstream proxy timeout을 방지하기 위한 최후의 정상 전송 경로다.

### 10.6 Local 413

현재 user message와 필수 system message만 남겼는데도 hard budget을 넘으면 자동으로 user 입력을 자르지 않는다. 대신 local 413 error를 반환한다.

error shape는 다음과 같다.

```json
{
  "status": 413,
  "code": "upstream_body_too_large",
  "message": "Current user message exceeds upstream body budget (...)"
}
```

Provider는 이 error를 받으면 upstream을 호출하지 않고 JSON error를 반환한다. 이는 최신 user intent를 훼손하지 않기 위한 안전 장치다.

---

## 제11장. Compaction, fallback, long-context synthesis

### 11.1 두 종류의 compaction

이 저장소에서 compaction은 두 가지로 구분해야 한다.

첫째, upstream body budget fitting의 deterministic compaction이다. 이는 `src/ragPromptBudget.ts`에서 실행되며 RAG context clipping/omission과 history summary를 통해 JSON byte를 줄인다. LLM을 호출하지 않는다.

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

Long-context synthesis는 많은 RAG 문서를 한 번의 prompt에 모두 넣기 어려울 때 사용하는 non-stream 전용 합성 경로다. 조건은 다음과 같다.

- stream 요청이 아니다.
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

### 11.5 Streaming 요청의 특수 처리

Streaming 요청에서 RAG body budget이 적용되면 provider는 upstream stream을 그대로 쓰지 않고 non-stream upstream call을 한 뒤, 결과 text를 SSE 형태로 replay할 수 있다. trace에는 `large_rag_stream_mode = 'nonstream_sse_replay'`가 남는다.

이 처리는 큰 RAG prompt와 streaming response가 결합될 때 proxy/read timeout과 partial stream failure를 줄이기 위한 운영상 선택이다.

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

`renderer/app.ts`는 `ragTrace`를 받아 status summary와 debug UI에 표시한다. `renderRagTraceSummary()`는 검색 요청 수, 검색 결과 수, 포함 수, timing, upstream budget 적용 여부, upstream byte, history compaction 여부, stream mode, compact/clip/omit 수를 한 줄 summary로 만든다.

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
| `smoke:rag-upstream-prompt-budget` | upstream body byte budget, RAG 축소, history compaction, local 413 |
| `smoke:rag-large-stream-budget` | streaming RAG에서 budget trace와 non-stream SSE replay |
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

`benchmark:wiki-search-runtime`은 fixture 생성부터 search projection queue, tokenizer-aware chunking, LanceDB generation write와 검색까지 product core path를 측정한다. `benchmark:wiki-search-fusion`은 ANN/BM25/n-gram/graph/RRF 채널별 품질과 지연을 측정한다.

### 13.2 Upstream prompt budget test

`scripts/smoke-rag-upstream-prompt-budget.ts`는 100KB upstream body budget의 핵심 regression test다. 이 test는 다음을 확인한다.

1. default upstream max가 `100 * 1024`인지 확인한다.
2. explicit 300000 byte 설정에서는 기존 대형 RAG body fitting이 budget 안에 들어오는지 확인한다.
3. 23개 이상의 RAG 문서와 긴 history가 있을 때 최종 body가 100KB 이하인지 확인한다.
4. RAG 축소만으로 부족하면 `history_compaction_applied` trace가 true인지 확인한다.
5. current user message가 너무 크면 local 413 error가 반환되는지 확인한다.

### 13.3 Streaming budget test

`scripts/smoke-rag-large-stream-budget.ts`는 streaming 요청에서 큰 RAG prompt가 있을 때 upstream에는 non-stream으로 보내고, provider가 SSE text를 replay하는 경로를 검증한다. 또한 `X-Rag-Trace` header에 `history_compaction_applied` 필드가 포함되는지도 확인한다.

### 13.4 UI static smoke

`scripts/smoke-knowledge-wiki-ui.ts`는 renderer bundle source에서 compaction notice 함수와 trace field handling이 존재하는지 확인한다. 이는 실제 browser e2e까지는 아니지만, RAG/history compaction trace를 받아 사용자 알림 경로가 유지되는지 static regression으로 잡는다.

---

## 제14장. 한계, 운영상 주의점, 개선 방향

### 14.1 현재 한계

첫째, 검색 결과는 chunk-level representation을 제공하지만 최종 context assembler는 문서 중심 field도 함께 사용한다. 검색된 chunk offset과 matched child 정보를 context 구성에 더 직접 연결하면 긴 문서 답변 품질을 더 개선할 수 있다.

둘째, context assembler는 chunk-oriented field를 지원하지만, 현재 Workspace RAG의 기본 Wiki row 변환은 document unit 중심이다. chunk-level retrieval을 완전히 활용하려면 Wiki 저장/색인 단계에서 child chunk와 parent summary를 더 적극적으로 생성해야 한다.

셋째, body budget fitting의 history summary는 deterministic clipping이다. 이는 LLM 호출이 없어 빠르고 안정적이지만, 의미 요약 품질은 제한된다. 대신 최신 user message를 훼손하지 않는다는 안정성이 있다.

넷째, LLM context compaction은 upstream runtime에 의존한다. upstream이 없거나 compaction model 호출이 실패하면 해당 compaction은 skipped된다.

다섯째, trace header는 compact representation이다. 모든 debug detail을 header에 넣으면 header size가 커질 수 있으므로 included hits는 20개, omitted hits는 8개 등으로 제한된다.

### 14.2 운영상 주의점

RAG timeout이나 proxy timeout을 분석할 때는 세 가지 body 크기를 구분해야 한다.

1. renderer에서 local provider로 들어오는 request body
2. provider 내부에서 RAG context를 조립한 logical prompt
3. provider가 upstream/model server로 보내는 최종 JSON body

`provider.requestBodyMaxBytes`는 첫 번째에 적용된다. `rag.upstreamMaxBytes`는 세 번째에 적용된다. nginx proxy 앞에서 timeout이 발생한다면 어느 방향의 request가 timeout인지 먼저 확인해야 한다.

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

## 결론

사유 기록의 RAG 구현은 단순 검색 주입 방식이 아니라, SQLite 문서·상태 저장소, LanceDB BM25/n-gram/ANN/graph 검색과 weighted RRF, citation-aware context assembler, adaptive token budget, upstream JSON byte budget, deterministic history compaction, LLM context compaction fallback, long-context synthesis가 결합된 다층 파이프라인이다.

이 구조의 핵심 장점은 로컬 환경에서 검색 품질과 운영 안정성을 동시에 추구한다는 점이다. BM25와 n-gram은 빠르고 안정적인 lexical recall을 제공하고, semantic ANN과 graph는 의미·관계 기반 recall을 보강하며 weighted RRF가 모델 rerank 없이 결과를 결합한다. context assembler는 citation id를 유지하여 답변 검증과 UI citation modal을 가능하게 한다. prompt budget fitter는 proxy 앞단 운영에서 문제가 되는 대형 upstream body를 RAG context 축소와 history compaction으로 제어한다.

반면 긴 문서의 semantic representation, chunk-level retrieval, LLM compaction 의존성, trace 표시 범위에는 개선 여지가 있다. 따라서 향후 발전 방향은 "더 많은 문서를 넣는 것"보다 "더 정확한 chunk를 찾고, 더 작은 body로, 더 검증 가능한 citation과 함께 보내는 것"에 초점을 맞추는 것이 타당하다.
