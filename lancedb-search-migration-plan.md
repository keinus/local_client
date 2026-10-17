# LanceDB 검색 전환 전체 수정 계획

> 과거 전환 계획입니다. 현재 기본 순위는 벡터 우선 + BM25 추가 + 직접 링크 graph이며 이 문서의 RRF 기본값과 단계별 TODO를 현행 상태로 해석하지 않습니다. [현재 RAG 구현](rag.md)을 참고하세요.

> 구현 완료 상태(2026-08-20): 운영 DB를 초기화하고 fresh schema로 전환했으므로 이 문서의 shadow migration, `sqlite_legacy` rollback, vector 전용 table/IPC alias 단계는 적용하지 않는다. 현재 구현은 SQLite 문서·상태·`search_index_sync_queue`와 LanceDB active generation만 사용한다.

> 함수·테이블·마이그레이션·테스트 단위의 실행 절차는 [`lancedb-search-detailed-implementation-plan.md`](./lancedb-search-detailed-implementation-plan.md)를 따른다.

## 1. 문서 목적

전환 전 Wiki/RAG 검색은 SQLite BM25·FTS, LanceDB vector ANN, SQLite graph 조회, SQLite 문서 hydrate를 조합했다. 이 계획의 목표는 검색에 필요한 모든 읽기를 LanceDB로 옮기고 SQLite는 원본 문서와 애플리케이션 상태를 관리하는 control plane으로 한정하는 것이었다.

최종 구조는 다음 기능을 유지하거나 강화해야 한다.

- Vector ANN 검색
- BM25 FTS 검색
- n-gram 검색
- scalar 및 label-list 필터
- graph 확장 검색
- weighted RRF hybrid fusion
- 문서·chunk citation과 원문 위치 추적
- Wiki CRUD, revision, lint, claim/evidence, change set
- 백그라운드 색인, 재시도, 전체 rebuild, 상태 진단
- Chat RAG와 Agentic Wiki 도구의 기존 기능

MCP 검색과 MCP 실행 시간은 이번 변경 범위에서 제외한다.

## 2. 목표 아키텍처

```text
SQLite control plane
  wiki_docs / revisions / links / claims / evidence
  chat history / agentic state / jobs / durable outbox
                    |
                    | search projection queue
                    v
LanceDB retrieval plane
  wiki_search_meta_v2         active generation 포인터
  wiki_search_chunks_v2_gN    BM25 + n-gram + scalar + label-list
  wiki_search_vectors_v2_gN   ANN
  wiki_search_edges_v2_gN     graph projection
  wiki_search_heads_v2_gN     현재 revision과 삭제 상태
                    |
                    v
ANN + BM25 + n-gram -> 1차 RRF -> bounded graph expansion
                                  -> 최종 weighted RRF
                                  -> LanceDB chunk fetch
                                  -> RAG context/citation
```

### 아키텍처 원칙

1. 일반 검색 요청 중 SQLite를 읽지 않는다.
2. SQLite는 문서 원본과 상태의 source of truth이다.
3. LanceDB는 재생성 가능한 검색 projection이다.
4. 검색 결과 본문은 LanceDB의 `chunk_text`에서 가져온다.
5. LanceDB 장애 시 SQLite 검색으로 자동 fallback하지 않는다. 오류와 색인 상태를 노출해 검색 데이터 불일치를 숨기지 않는다.
6. 배포 전환 기간에만 명시적인 rollback 설정으로 구 검색 경로를 남긴다.
7. embedding이 지연되거나 비활성화되어도 BM25와 n-gram 검색은 동작해야 한다.
8. 외부 모델 reranker는 추가하지 않는다. fusion은 deterministic weighted RRF로 처리한다.

## 3. 현재 기준선과 완료 목표

현재 관측 예시:

| 구간 | 현재 시간 |
| --- | ---: |
| 전체 | 3,347ms |
| 검색 | 3,249ms |
| SQLite BM25 | 709ms |
| SQLite FTS | 104ms |
| LanceDB vector | 185ms |
| SQLite graph | 2,338ms |
| SQLite hydrate | 2.878ms |

완료 기준:

- MCP 제외 warm 검색 p50: 250ms 이하
- MCP 제외 warm 검색 p95: 500ms 이하
- graph p95: 100ms 이하
- RRF fusion p95: 5ms 이하
- LanceDB 최종 chunk fetch p95: 20ms 이하
- SQLite hydrate 호출 수: 0
- 검색 중 SQLite query 수: 0
- 기존 RAG 품질 baseline 하락 없음
- exact identifier, 한글 부분어, 영문, cross-lingual, graph-only fixture 통과
- 문서 수정·삭제 후 확정된 head revision보다 오래된 chunk가 결과에 포함되지 않음

목표 수치는 동일 PC, 동일 데이터, warm process, MCP 비활성 조건에서 측정한다. cold start와 embedding model 최초 로드는 별도로 기록한다.

## 4. LanceDB 데이터 모델

### 4.1 `wiki_search_meta_v2`

LanceDB에 active generation과 실제 table 이름을 기록한다. 전체 rebuild는 새 generation table을 만든 뒤 이 포인터를 마지막에 교체한다. 검색기는 SQLite가 아니라 이 meta row를 조회하거나 짧게 cache하여 active table set을 결정한다.

### 4.2 `wiki_search_chunks_v2_gN`

검색 가능한 chunk 본문과 메타데이터를 저장한다.

| 필드 | 용도 |
| --- | --- |
| `chunk_id` | 안정적인 chunk 식별자 |
| `doc_id` | SQLite Wiki 문서 ID |
| `revision` | 색인된 문서 revision |
| `chunk_index` | 문서 내 chunk 순서 |
| `char_start`, `char_end` | citation 원문 범위 |
| `title`, `path`, `summary` | 결과 표시 및 lexical 검색 |
| `chunk_text` | 최종 RAG 컨텍스트 본문 |
| `search_text` | BM25용 정규화 텍스트 |
| `identifier_text` | n-gram용 제목·경로·식별자 텍스트 |
| `tags` | `List<Utf8>` 태그 필터 |
| `layer`, `doc_type`, `status` | scalar 필터 |
| `source_kind` | materialized/raw 등 검색 범위 |
| `freshness_bucket` | freshness 필터·boost 입력 |
| `content_hash` | projection 일치 검증 |
| `updated_at` | 진단과 복구 |

인덱스:

- `search_text`: `Index.fts()` BM25
- `identifier_text`: `Index.fts({ baseTokenizer: 'ngram', ngramMinLength: 2, ngramMaxLength: 3 })`
- `chunk_id`, `doc_id`, `revision`, `path`: BTree
- `status`, `layer`, `doc_type`, `source_kind`, `freshness_bucket`: Bitmap 또는 cardinality에 맞는 scalar index
- `tags`: `Index.labelList()`

현재 설치된 `@lancedb/lancedb` 0.26.2 타입 정의에 FTS의 `ngram` tokenizer, BTree, Bitmap, LabelList가 노출되어 있다. 실제 Windows native runtime에서 생성·검색·재시작 후 재개방까지 되는지는 Phase 0 capability smoke로 먼저 확정한다.

### 4.3 `wiki_search_vectors_v2_gN`

| 필드 | 용도 |
| --- | --- |
| `chunk_id`, `doc_id`, `revision` | lexical chunk와 연결 |
| `embedding_model`, `embedding_dim` | 모델 호환성 검증 |
| `vector` | ANN 벡터 |
| `content_hash` | chunk projection 일치 검증 |

인덱스:

- `vector`: 기존 IVF-PQ를 우선 유지하고 데이터 규모별 HNSW-PQ/IVF-PQ benchmark 후 확정
- `chunk_id`, `doc_id`, `revision`: BTree

lexical과 vector를 분리한다. vector 생성 실패나 queue 적체가 lexical 검색을 막아서는 안 된다.

### 4.4 `wiki_search_edges_v2_gN`

| 필드 | 용도 |
| --- | --- |
| `edge_id` | 안정적인 edge ID |
| `from_doc_id`, `to_doc_id` | graph 방향 |
| `from_revision`, `to_revision` | 오래된 edge 차단 |
| `edge_type`, `reason` | 링크 종류와 설명 |
| `edge_score` | graph 순위 입력 |
| `updated_at` | 진단 |

인덱스:

- `from_doc_id`, `to_doc_id`: BTree
- `edge_type`: Bitmap
- 필요 시 역방향 검색용 row도 projection하여 OR 조건과 full scan을 피한다.

### 4.5 `wiki_search_heads_v2_gN`

LanceDB 여러 테이블 사이에 cross-table transaction이 없으므로 현재 revision을 결정하는 작은 commit-point 테이블을 둔다.

| 필드 | 용도 |
| --- | --- |
| `doc_id` | 문서 ID |
| `current_revision` | 검색에 허용된 revision |
| `status`, `deleted` | 검색 노출 상태 |
| `projection_generation` | rebuild 세대 |
| `content_hash` | SQLite 원본과 비교 |
| `committed_at` | 마지막 projection 확정 시각 |

upsert 순서:

1. 새 revision의 chunks를 기록한다.
2. embedding이 사용 가능하면 vectors를 기록한다.
3. edges를 기록한다.
4. 각 테이블의 기록과 hash를 확인한다.
5. head의 `current_revision`을 마지막에 갱신한다.
6. 이전 revision row를 비동기로 정리한다.

delete 순서:

1. head를 `deleted=true`로 갱신해 검색에서 즉시 숨긴다.
2. chunks, vectors, edges를 정리한다.
3. tombstone 보존 기간 후 head를 제거한다.

검색 최종 단계는 후보 `doc_id`의 head를 LanceDB에서 일괄 조회하고 revision과 삭제 상태를 검증한다. 따라서 중간 실패가 오래된 결과 노출로 이어지지 않는다.

## 5. 검색 알고리즘

### 5.1 Query 준비

- query trim 및 Unicode normalization
- path, snake_case, kebab-case, camelCase 식별자 변형 생성
- vector 검색이 켜진 경우 embedding은 요청당 한 번만 생성
- status/layer/type/tags/rawOnly 조건을 LanceDB filter 식으로 컴파일
- filter 값은 허용 목록으로 검증하고 문자열 직접 연결을 최소화

### 5.2 1차 후보 검색

가능한 채널은 병렬 실행한다.

- ANN: active `wiki_search_vectors_v2_gN`
- BM25: active `wiki_search_chunks_v2_gN.search_text`
- n-gram: active `wiki_search_chunks_v2_gN.identifier_text`

각 채널은 점수 크기 대신 순위를 반환한다. 거리와 BM25 점수의 scale 차이는 RRF에서 직접 섞지 않는다.

### 5.3 1차 RRF와 문서 그룹화

기본식:

```text
rrf_score(doc) = sum(channel_weight / (rrf_k + channel_rank))
```

초기 설정값:

| 채널 | 초기 weight |
| --- | ---: |
| ANN | 1.00 |
| BM25 | 0.85 |
| n-gram | 0.70 |
| graph | 0.20 |

- 기본 `rrf_k`는 기존 설정과 같은 60에서 시작한다.
- 같은 문서의 여러 chunk는 최고 chunk 점수와 제한된 보조 chunk 점수를 결합한다.
- 한 문서가 chunk 수만으로 과도한 이득을 얻지 않도록 문서당 반영 chunk 수를 제한한다.
- exact title/path/id 일치는 독립적인 deterministic boost 또는 exact-match 채널로 기록한다.

LanceDB 내장 `RRFReranker`는 2채널 hybrid의 참고 구현으로만 benchmark한다. n-gram, graph, 채널별 weight, 문서 grouping을 동일하게 제어하려면 `wikiSearchFusion.ts`의 애플리케이션 레벨 weighted RRF를 기본으로 한다.

### 5.4 Graph 확장

- 1차 RRF 상위 문서만 seed로 사용한다.
- seed 수와 문서당 edge 수를 제한한다.
- `from_doc_id IN (...)` 한 번과 필요 시 역방향 한 번으로 조회한다.
- N+1 edge 조회를 금지한다.
- edge revision과 head revision을 검증한다.
- graph 후보를 별도 ranked channel로 만들어 최종 RRF에 넣는다.
- graph-only 결과도 허용하되 최소 edge score와 최대 확장 수를 적용한다.

### 5.5 최종 검증과 fetch

1. fusion 상위 후보의 heads를 LanceDB에서 batch 조회한다.
2. current revision, status, deleted를 검증한다.
3. 선택된 `chunk_id`의 `chunk_text`와 citation 필드를 LanceDB에서 batch fetch한다.
4. 문서별 matched chunks를 원문 순서와 검색 점수에 맞춰 정리한다.
5. 기존 호출자가 사용할 normalized result를 반환한다.

SQLite hydrate는 수행하지 않는다.

## 6. 검색 결과 계약

외부 호출 범위를 줄이기 위해 `searchWikiDocs()` 이름과 입력 형식은 유지한다. 내부 반환값은 다음 normalized shape로 전환한다.

```ts
{
  id: string;
  doc_id: string;
  revision: number;
  title: string;
  path: string;
  summary: string;
  layer: string;
  status: string;
  search_score: number;
  search_sources: Array<'ann' | 'bm25' | 'ngram' | 'graph' | 'exact'>;
  matched_chunks: Array<{
    chunk_id: string;
    text: string;
    char_start: number;
    char_end: number;
    score: number;
    sources: string[];
  }>;
  retrieval_text: string;
}
```

호환 원칙:

- RAG는 `retrieval_text`와 `matched_chunks`만 사용한다.
- Agentic 도구에서 전체 본문이 반드시 필요한 명시적 문서 읽기는 기존 Wiki read API로 분리한다.
- 검색 API가 `body_markdown` 전체를 암묵적으로 제공하는 동작은 제거한다.
- `rawOnly` 검색도 raw projection을 LanceDB에서 조회한다.
- `relatedWikiDocs`, `queryWikiDocs` 등 일반 RAG 외 검색 진입점도 LanceDB facade를 사용한다.

## 7. 동기화와 복구 설계

### 7.1 Durable outbox

기존 SQLite `vector_sync_queue`의 검증된 재시도·finalize 구조를 폐기하지 않고 전체 search projection queue로 확장한다.

선택지:

- 1차 배포: 테이블 이름은 유지하고 `projection_mask`, `target_schema_version`, `generation` 컬럼을 추가한다.
- 안정화 후: 코드 명칭과 UI를 `search_index_sync_queue`로 변경한다.

작업 종류:

- `upsert_lexical`
- `upsert_vector`
- `upsert_edges`
- `commit_head`
- `delete`
- `cleanup_revision`
- `rebuild_generation`

lexical projection 성공과 vector projection 성공을 분리 기록한다. embedding 오류 때문에 lexical finalize가 롤백되어서는 안 된다.

### 7.2 Revision 및 race 처리

- queue 항목에 기대 revision과 content hash를 저장한다.
- 처리 중 문서가 다시 수정되면 오래된 작업의 head commit을 거부한다.
- physical Lance write 후 프로세스가 종료되어도 finalize marker로 재임베딩 없이 복구한다.
- table identity/schema version이 다르면 현재 generation으로 다시 projection한다.
- 동일 작업은 여러 번 수행해도 결과가 같은 idempotent operation이어야 한다.

### 7.3 Optimize 및 index 갱신

- batch ingest 중 매 문서마다 index를 rebuild하지 않는다.
- 일정 row 수 또는 drain 종료 시 optimize/index 갱신을 수행한다.
- index coverage와 unindexed row 수를 진단에 노출한다.
- optimize 실패는 head commit과 분리해 검색 가능 상태를 보존하되 pending maintenance로 남긴다.

## 8. 파일별 변경 계획

### 8.1 핵심 검색 계층

| 파일 | 변경 내용 |
| --- | --- |
| `src/wikiVectorStore.ts` | 기존 embedding/vector 코드를 projection 계층에서 재사용하고, 기존 vector table v1 읽기는 전환 기간 호환용으로 격리한다. |
| `src/wikiSearchStore.ts` 신규 | LanceDB v2 테이블 생성, schema 검증, FTS/n-gram/scalar/label-list/ANN index 생성, batch query와 batch fetch를 담당한다. |
| `src/wikiSearchProjection.ts` 신규 | SQLite 문서를 chunk/head/edge/vector row로 변환하고 revision commit 순서를 담당한다. |
| `src/wikiSearchTypes.ts` 신규 | 검색 입력, 후보, matched chunk, timing, diagnostics 타입을 정의한다. |
| `src/wikiSearchFusion.ts` | semantic-first fixed tier를 weighted RRF, 채널별 rank, 문서 grouping, exact match 처리로 교체한다. |
| `src/wikiStore.ts` | `searchWikiDocs()`를 LanceDB facade로 교체하고 SQLite BM25/graph/hydrate 호출을 제거한다. queue와 rebuild를 search projection 단위로 확장한다. |

`wikiSearchStore.ts`를 새로 두는 이유는 `wikiVectorStore.ts`에 lexical, graph, head, diagnostics까지 몰아넣지 않고 기존 embedding 코드를 분리하기 위해서다.

### 8.2 RAG 및 호출자

| 파일 | 변경 내용 |
| --- | --- |
| `src/workers/ragWorker.ts` | 전체 문서 대신 matched chunks로 context/citation을 만들고 timing 필드를 변경한다. |
| `src/agentic/toolRegistry.ts` | `rag_retrieve`, `wiki_search`, `wiki_search_docs`, `wiki_search_chunks`, `raw_search_sources`를 normalized result에 맞춘다. 재-chunking을 제거한다. |
| `src/ragEval.ts` | `body_markdown` 의존을 `retrieval_text`/matched chunks로 변경하고 채널별 candidate 수를 평가한다. |
| `src/citationAudit.ts` | ANN/BM25/n-gram/graph/RRF/fetch timing을 정규화하고 hydrate timing을 제거한다. |
| `src/providerServer.ts` | RAG trace 로그 필드와 사용자 표시 문자열을 새 timing 계약으로 변경한다. |

### 8.3 백그라운드 작업과 IPC

| 파일 | 변경 내용 |
| --- | --- |
| `src/wikiSearchSyncTask.ts` | search projection drain/rebuild task를 실행한다. |
| `src/wikiSearchProjectionHost.ts` | worker 입력, 진행률, 취소, 완료 payload를 search index 단위로 처리한다. |
| `src/embeddingHost.ts` | embedding prewarm는 유지하되 embedding 장애가 lexical 검색을 비활성화하지 않도록 상태 계약을 분리한다. |
| `src/ipc.ts` | search-index diagnostics, drain, rebuild, optimize 상태를 추가한다. 기존 IPC 채널은 alias로 유지해 preload 변경을 최소화한다. |
| `preload.ts` | 신규 IPC 이름을 공개하기로 결정한 경우에만 추가한다. alias만 사용할 경우 변경하지 않는다. |
| `main.ts` | 시작·종료 lifecycle에서 새 drain host 이름이나 초기화 순서가 바뀌는 경우에만 최소 변경한다. |

### 8.4 설정과 관리자 UI

| 파일 | 변경 내용 |
| --- | --- |
| `src/config.ts` | backend, 후보 수, RRF weight/k, graph 제한, n-gram 범위, optimize 정책과 legacy 설정 migration을 추가한다. |
| `renderer/features/admin/config-form.ts` | vector 전용 토글을 hybrid 검색 설정으로 정리한다. |
| `renderer/features/admin/pages/retrieval.ts` | LanceDB hybrid 구조와 각 채널 설정을 표시한다. |
| `renderer/features/admin/jobs-view.ts` | vector pending을 search index pending과 projection별 상태로 변경한다. |
| `renderer/features/admin/events.ts` | vector rebuild 버튼을 search index rebuild/optimize 작업으로 변경한다. |
| `renderer/features/admin/controller.ts` | 새 diagnostics payload를 렌더링한다. |
| `renderer/features/chat/rag.ts` | trace에 ANN, BM25, n-gram, graph, RRF, fetch를 표시하고 hydrate를 제거한다. |

### 8.5 문서

| 파일 | 변경 내용 |
| --- | --- |
| `prd.md` | SQLite hydrate 및 기존 fallback 요구사항을 LanceDB-only 검색과 revision head 요구사항으로 교체한다. |
| `rag.md` | 데이터 흐름, queue, fusion, graph, 장애 동작을 새 구조로 다시 기술한다. |
| `manual.md` | 설정, rebuild, diagnostics, timing 해석, 장애 복구 절차를 갱신한다. |
| `README.md` | 검색 저장소 역할과 운영 명령을 요약한다. |
| `qs-test-spec.md` | 품질·성능·migration acceptance case를 추가한다. |

생성 산출물인 `build/`, `dist/`, `output/`은 직접 수정하지 않는다.

## 9. 설정 초안

기존 설정과 호환되는 기본값을 둔다.

```ts
wikiSearchBackend: 'lance_hybrid'
wikiSearchAnnEnabled: true
wikiSearchAnnLimit: 60
wikiSearchBm25Limit: 40
wikiSearchNgramLimit: 40
wikiSearchGraphSeedLimit: 8
wikiSearchGraphPerSeedLimit: 12
wikiSearchGraphTotalLimit: 60
wikiSearchRrfK: 60
wikiSearchAnnWeight: 1.0
wikiSearchBm25Weight: 0.85
wikiSearchNgramWeight: 0.70
wikiSearchGraphWeight: 0.20
wikiSearchMaxChunksPerDoc: 3
wikiSearchIndexSchemaVersion: 2
```

기존 `semanticSearchEnabled`, `bm25Limit`, `semanticLimit`은 읽기 migration을 제공한다. UI 저장 이후에는 새 키를 canonical 설정으로 사용한다.

## 10. 단계별 구현 계획

### Phase 0. Capability와 baseline 고정

- [ ] 현재 dirty worktree와 변경 범위를 다시 확인한다.
- [ ] 현재 검색 100-case 품질 baseline을 저장한다.
- [ ] cold/warm latency를 각각 20회 이상 측정한다.
- [ ] LanceDB 0.26.2에서 FTS simple/ngram, label-list, bitmap, BTree, ANN을 생성한다.
- [ ] Windows packaged Electron 환경에서 table 재개방과 검색을 검증한다.
- [ ] 동일 테이블 복수 FTS column과 filter 결합 동작을 검증한다.
- [ ] graph `IN` batch 조회의 query plan과 75k edge 규모 성능을 측정한다.

중단 조건: n-gram 또는 label-list가 현재 native binary에서 동작하지 않으면 의존성 업데이트 여부를 먼저 결정한다. 기능을 흉내 내는 전체 table scan으로 진행하지 않는다.

### Phase 1. 타입과 v2 LanceDB schema

- [ ] `wikiSearchTypes.ts`를 추가한다.
- [ ] `wikiSearchStore.ts`를 추가한다.
- [ ] 네 개 v2 table schema와 schema version 검사를 구현한다.
- [ ] 모든 index를 idempotent하게 생성한다.
- [ ] index diagnostics와 row count API를 구현한다.
- [ ] old v1 vector table과 이름이 충돌하지 않도록 한다.

완료 조건: fixture data를 직접 삽입해 각 단일 채널 검색과 필터가 통과한다.

### Phase 2. Projection과 durable queue 확장

- [ ] chunk text와 검색용 정규화 텍스트를 생성한다.
- [ ] raw/materialized 문서를 모두 projection한다.
- [ ] Wiki links를 edge row로 projection한다.
- [ ] lexical/vector/edge/head 상태를 분리한다.
- [ ] head-last commit과 delete-first tombstone 순서를 구현한다.
- [ ] revision race, 재시도, finalize recovery를 구현한다.
- [ ] 기존 vector drain/rebuild API에 호환 alias를 둔다.
- [ ] 전체 v2 rebuild generation 작업을 구현한다.

완료 조건: create/update/delete/retry/crash-recovery 후 SQLite 원본과 Lance heads/hash가 일치한다.

### Phase 3. LanceDB hybrid query와 RRF

- [ ] query normalization과 filter compiler를 구현한다.
- [ ] ANN/BM25/n-gram을 병렬 실행한다.
- [ ] weighted RRF와 문서별 chunk grouping을 구현한다.
- [ ] bounded graph batch expansion과 2차 RRF를 구현한다.
- [ ] head revision batch 검증을 구현한다.
- [ ] 최종 chunk batch fetch를 구현한다.
- [ ] `searchWikiDocs()` facade에 shadow 실행 옵션을 추가한다.

완료 조건: 새 검색기는 검색 중 SQLite를 열지 않고 기존 품질 fixture를 통과한다.

### Phase 4. RAG와 Agentic 호출자 전환

- [ ] RAG context를 matched chunks 기반으로 만든다.
- [ ] citation offset과 revision을 보존한다.
- [ ] Agentic 검색 도구의 전체 본문 의존을 제거한다.
- [ ] 명시적 문서 읽기와 검색을 분리한다.
- [ ] rawOnly와 related 검색을 LanceDB로 전환한다.
- [ ] timing/candidate count 계약을 새 필드로 갱신한다.

완료 조건: Chat RAG, Agentic RAG, Wiki search/chunks/raw 도구가 기존 기능을 유지한다.

### Phase 5. 운영 UI, 설정, 진단

- [ ] 설정 migration과 새 기본값을 추가한다.
- [ ] 검색 채널별 상태와 queue lag를 관리자 화면에 표시한다.
- [ ] rebuild/drain/optimize 작업과 취소/진행률을 연결한다.
- [ ] Chat trace와 provider log를 새 timing으로 변경한다.
- [ ] LanceDB unavailable, stale projection, partial vector 상태의 메시지를 구분한다.

완료 조건: 사용자가 UI에서 검색 가능 여부와 지연 원인을 식별하고 복구 작업을 실행할 수 있다.

### Phase 6. Shadow migration과 read cutover

- [ ] 기존 SQLite 데이터를 v2 LanceDB shadow table로 전체 projection한다.
- [ ] 문서 수, current revision, hash, edge 수, vector coverage를 비교한다.
- [ ] 실제 query를 구 검색기와 새 검색기에 동시에 보내되 사용자 응답은 구 검색기를 사용한다.
- [ ] top-k overlap, MRR/nDCG, graph hit, exact hit, latency를 기록한다.
- [ ] 품질·성능 gate 통과 후 `lance_hybrid`를 기본 read backend로 전환한다.
- [ ] cutover 후에는 SQLite 자동 검색 fallback을 비활성화한다.
- [ ] 한 릴리즈 동안 명시적 rollback flag와 v1 구조를 유지한다.

완료 조건: 운영 데이터에서 queue lag가 0이고 acceptance gate를 만족한 상태로 LanceDB-only read가 동작한다.

### Phase 7. 정리

- [ ] 안정화 기간 후 SQLite FTS/trigram 검색 코드를 제거한다.
- [ ] SQLite graph hot-path와 hydrate 코드를 제거한다.
- [ ] legacy timing과 vector-only UI 명칭을 제거한다.
- [ ] old Lance vector table과 v1 index를 백업 후 제거한다.
- [ ] rollback 설정과 compatibility alias 제거 시점을 별도 릴리즈 노트에 명시한다.
- [ ] 제품 문서와 운영 절차를 최종 갱신한다.

SQLite FTS table 삭제는 별도 destructive migration으로 취급하며, backup과 rollback 기간 종료 전에는 수행하지 않는다.

## 11. 테스트 계획

### 신규 smoke 권장 파일

- `scripts/smoke-wiki-lance-capabilities.ts`
- `scripts/smoke-wiki-lance-schema.ts`
- `scripts/smoke-wiki-lance-fts.ts`
- `scripts/smoke-wiki-lance-ngram.ts`
- `scripts/smoke-wiki-lance-filters.ts`
- `scripts/smoke-wiki-lance-graph.ts`
- `scripts/smoke-wiki-lance-rrf.ts`
- `scripts/smoke-wiki-search-projection.ts`
- `scripts/smoke-wiki-search-revision-head.ts`
- `scripts/smoke-wiki-search-rebuild.ts`
- `scripts/smoke-wiki-search-lance-only.ts`

### 반드시 갱신할 기존 검증

- `scripts/smoke-wiki-search-fusion.ts`
- `scripts/smoke-wiki-search-fusion-integration.ts`
- `scripts/benchmark-wiki-search-fusion.ts`
- `scripts/smoke-wiki-rag-worker.ts`
- `scripts/smoke-citation-audit.ts`
- `scripts/smoke-config.ts`
- `scripts/smoke-agentic-rag.ts`
- `scripts/smoke-agentic-tool-registry.ts`
- `scripts/smoke-wiki-vector-*.ts` 중 queue/rebuild/index 계약을 검사하는 파일
- `scripts/smoke-all.ts`
- `package.json`의 관련 smoke script

현재 `package.json`, `scripts/smoke-all.ts`에는 사용자 변경이 있으므로 구현 시 해당 diff를 보존한 채 새 항목만 병합한다.

### 핵심 테스트 시나리오

1. 동일 query가 ANN, BM25, n-gram에서 중복 적중한다.
2. RRF가 점수 scale과 무관하게 안정적인 순위를 만든다.
3. 제목/path exact match가 일반 본문 적중보다 앞선다.
4. 한글 조사·부분어·띄어쓰기 변화가 n-gram으로 검색된다.
5. tag label-list와 status/layer filter가 함께 적용된다.
6. graph-only 이웃이 제한된 범위에서 포함된다.
7. vector가 없거나 embedding이 실패해도 lexical 결과가 반환된다.
8. 문서 수정 중 old/new revision이 공존해도 head revision만 노출된다.
9. 삭제 head 적용 직후 오래된 chunk가 숨겨진다.
10. drain 중 프로세스 종료 후 finalize marker로 복구된다.
11. rebuild 중 기존 generation 검색은 계속 가능하다.
12. LanceDB가 없거나 schema가 맞지 않으면 SQLite fallback 없이 명확한 오류가 반환된다.
13. 검색 호출 중 SQLite open/query를 spy로 감시해 0회임을 검증한다.
14. citation의 문서 ID, path, revision, char offset이 projection 원본과 일치한다.

## 12. 성능 측정 계획

새 benchmark는 채널별로 다음 시간을 분리한다.

- `query_prepare_ms`
- `embedding_ms`
- `ann_ms`
- `bm25_ms`
- `ngram_ms`
- `seed_rrf_ms`
- `graph_ms`
- `final_rrf_ms`
- `head_validate_ms`
- `fetch_ms`
- `total_search_ms`

측정 규칙:

- cold 1회와 warm 20회 이상을 분리한다.
- 평균만 보지 않고 p50, p95, max를 기록한다.
- 동일 데이터 snapshot과 query fixture를 사용한다.
- channel candidate limit 변경에 따른 recall/latency 곡선을 기록한다.
- graph는 seed 수와 edge 수별로 별도 측정한다.
- index가 없는 scan 결과를 acceptance 수치로 사용하지 않는다.

## 13. 전환 검증과 데이터 정합성

rebuild 완료 전에 다음 항목을 비교한다.

| 검증 항목 | 기준 |
| --- | --- |
| active Wiki 문서 수 | SQLite와 Lance heads가 일치 |
| revision | 모든 active head가 SQLite current revision과 일치 |
| content hash | 모든 active head가 원본 projection hash와 일치 |
| lexical chunk 수 | 예상 chunk count와 일치 |
| vector coverage | embedding 대상 chunk 중 성공/실패 수가 설명 가능 |
| graph edge 수 | 활성 revision 기준 SQLite link projection과 일치 |
| orphan row | head가 없는 current chunk/vector/edge가 0 |
| stale current row | head revision과 다른 결과 노출이 0 |

검색 품질 비교 지표:

- Recall@5, Recall@10
- MRR@10
- nDCG@10
- exact identifier hit rate
- graph-only hit rate
- top-10 overlap
- citation precision

기존 baseline보다 낮아진 경우 weight만 임의로 조정하지 않고 채널별 누락 원인을 먼저 구분한다.

## 14. 롤아웃과 롤백

### 롤아웃

1. v2 schema와 projection writer를 배포하되 read는 기존 경로를 유지한다.
2. background rebuild로 v2 데이터를 채운다.
3. shadow 비교를 활성화한다.
4. 품질·성능·정합성 gate를 통과한다.
5. 설정 기본값을 `lance_hybrid`로 전환한다.
6. 안정화 기간 후 legacy 검색 코드를 제거한다.

### 롤백

- cutover 직후 한 릴리즈 동안 명시적 `sqlite_legacy` backend 선택을 보존한다.
- rollback은 설정 변경과 앱 재시작만으로 가능하게 한다.
- v2 LanceDB table은 삭제하지 않고 진단용으로 보존한다.
- rollback 중에도 projection queue는 계속 쌓거나 명시적으로 pause 상태를 기록한다.
- 자동 fallback은 사용하지 않는다. 자동 fallback은 장애를 숨기고 성능 측정을 오염시키기 때문이다.

## 15. 위험과 완화책

| 위험 | 완화책 |
| --- | --- |
| LanceDB 다중 table 원자성 부재 | active `wiki_search_heads_v2_gN`을 마지막 commit point로 사용 |
| embedding 지연으로 문서 검색 누락 | lexical/vector table과 finalize 상태 분리 |
| n-gram 후보 폭증 | identifier 전용 field, 최소/최대 gram, candidate limit 적용 |
| graph full scan 재발 | from/to scalar index, seed/edge limit, batch query smoke |
| FTS 한국어 recall 부족 | 정규화된 search text와 n-gram 채널 병행 |
| chunk가 많은 문서의 RRF 과대평가 | 문서당 반영 chunk 수 제한 |
| rebuild 중 검색 중단 | generation 기반 shadow table과 head cutover |
| stale revision 노출 | head batch validation과 revision filter |
| 검색 API 호환성 깨짐 | `searchWikiDocs()` facade와 normalized adapter 유지 |
| 기존 dirty 변경 덮어쓰기 | 구현 전 diff 확인, 관련 파일에 최소 patch만 적용 |
| 디스크 사용량 증가 | 전환 기간 v1/v2 공존 용량 측정 후 cleanup gate 적용 |

## 16. 구현 단위와 커밋 권장 순서

1. `test: add LanceDB hybrid capability coverage`
2. `feat(search): add LanceDB v2 search schemas and indexes`
3. `feat(search): project Wiki lexical graph and revision heads`
4. `feat(search): add ANN BM25 ngram weighted RRF retrieval`
5. `refactor(rag): consume LanceDB matched chunks without SQLite hydrate`
6. `refactor(agentic): use normalized Wiki search results`
7. `feat(admin): expose hybrid search diagnostics and rebuild jobs`
8. `test(search): add migration quality and latency gates`
9. `docs: document LanceDB-only retrieval architecture`
10. `refactor(search): remove legacy SQLite retrieval after stabilization`

각 커밋은 최소한 `npm run build:node`와 해당 영역 smoke를 통과해야 한다. 최종 cutover 전에는 `npm run smoke:all`을 실행한다.

## 17. 최종 완료 정의

다음 조건을 모두 만족해야 작업을 완료로 본다.

- [ ] Wiki/RAG/Agentic 검색 결과가 LanceDB에서만 생성된다.
- [ ] 검색 요청 중 SQLite 읽기가 발생하지 않는다.
- [ ] SQLite는 문서·상태·queue source of truth로 유지된다.
- [ ] ANN, BM25, n-gram, scalar/label-list, graph, weighted RRF가 실제 index와 함께 동작한다.
- [ ] RAG context와 citation이 LanceDB chunk에서 만들어진다.
- [ ] embedding 장애 시 lexical 검색이 유지된다.
- [ ] revision race와 delete가 오래된 결과를 노출하지 않는다.
- [ ] queue drain, 재시도, rebuild, optimize, diagnostics가 UI와 IPC에서 동작한다.
- [ ] 기존 품질 baseline과 핵심 기능 smoke가 통과한다.
- [ ] warm p95 검색 시간이 목표 범위 안에 들어온다.
- [ ] 문서와 운영 절차가 현재 구현과 일치한다.

## 18. 이번 계획에서 변경하지 않는 영역

- MCP 서버 및 MCP 검색 orchestration
- Chat history 저장 구조
- Agentic session DB
- Wiki 편집, revision, lint, claim/evidence의 SQLite 저장 방식
- Electron 보안 기본값
- Markdown viewer 렌더링
- 생성 산출물의 직접 편집
