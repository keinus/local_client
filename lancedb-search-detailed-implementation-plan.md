# LanceDB 검색 전환 세부 구현 계획

> 과거 전환 계획입니다. 현재 기본 순위는 벡터 우선 + BM25 추가 + 직접 링크 graph입니다. 아래 구현 순서·예정 작업·RRF 기본값은 당시 기록이며 [현재 RAG 구현](rag.md)이 현행 설명입니다.

> 구현 완료 상태(2026-08-20): DB reset과 함께 fresh schema cutover를 적용했다. 아래 단계 중 shadow migration, legacy SQLite 검색, vector 전용 queue/worker/IPC alias, 기존 vector 재사용은 최종 코드에 포함하지 않는다. canonical 구현은 `wikiSearchProjection.ts`, `wikiSearchStore.ts`, `wikiSearchFusion.ts`, `wikiSearchProjectionHost.ts`, `wikiSearchSyncTask.ts`이다.

## 1. 사용 방법과 범위

이 문서는 [`lancedb-search-migration-plan.md`](./lancedb-search-migration-plan.md)의 실행 명세다. 구현자는 아래 작업 ID 순서대로 진행하고 각 완료 조건과 smoke를 통과한 뒤 다음 단계로 이동한다.

포함 범위:

- Wiki/RAG/Agentic 일반 검색을 LanceDB로 통합
- SQLite는 문서 원본, revision, 상태, durable queue 관리에 유지
- ANN, BM25 FTS, n-gram FTS, scalar/label-list filter, graph, weighted RRF 구현
- SQLite hydrate 제거

MCP 검색 구현은 변경하지 않는다. 이 문서 자체도 코드 변경을 수행하지 않는다.

## 2. 고정 구현 결정

| 항목 | 결정 |
| --- | --- |
| 검색 source of truth | active LanceDB generation |
| 문서 source of truth | SQLite `wiki_docs`와 관련 테이블 |
| lexical/vector 저장 | 별도 LanceDB table |
| 전체 rebuild | generation별 shadow table 생성 후 meta pointer 교체 |
| incremental commit | chunks/vector/edges 기록 후 head를 마지막에 갱신 |
| 검색 fallback | Lance lexical 허용, SQLite 자동 fallback 금지 |
| embedding 실패 | lexical/head는 commit, vector만 skipped/failed |
| fusion | 애플리케이션 레벨 weighted RRF |
| model reranker | 추가하지 않음 |
| chunk 본문 | LanceDB `chunk_text`에 저장 |
| 검색 API | 기존 `searchWikiDocs()` facade 유지 |
| 구 IPC | 한 릴리즈 동안 alias 유지 |
| 구 SQLite FTS 삭제 | cutover 안정화와 rollback 기간 종료 후 별도 migration |

## 3. 신규 모듈과 책임

### 3.1 `src/wikiSearchTypes.ts`

런타임 로직 없이 검색 계층의 공통 타입을 정의한다.

```ts
export type WikiSearchChannel = 'ann' | 'bm25' | 'ngram' | 'exact' | 'graph';

export interface WikiSearchChunkCandidate {
  channel: WikiSearchChannel;
  rank: number;
  chunkId: string;
  docId: string;
  revision: number;
  rawScore: number;
}

export interface WikiSearchMatchedChunk {
  chunk_id: string;
  chunk_index: number;
  heading: string;
  text: string;
  char_start: number;
  char_end: number;
  start_line: number;
  end_line: number;
  score: number;
  sources: WikiSearchChannel[];
}

export interface WikiSearchHit {
  id: string;
  doc_id: string;
  revision: number;
  path: string;
  title: string;
  summary: string;
  type: string;
  layer: string;
  status: string;
  freshness_status: string;
  tags: string[];
  tags_text: string;
  search_score: number;
  fusion_score: number;
  search_sources: WikiSearchChannel[];
  search_rank_details: Partial<Record<WikiSearchChannel, number>>;
  matched_chunks: WikiSearchMatchedChunk[];
  retrieval_text: string;
}
```

추가 타입:

- `WikiSearchFilter`
- `WikiSearchGenerationManifest`
- `WikiSearchProjectionResult`
- `WikiSearchDiagnostics`
- `WikiSearchTimingBreakdown`
- `WikiSearchCandidateCounts`
- `WikiSearchWarning`

### 3.2 `src/wikiSearchStore.ts`

LanceDB 연결, table/index 관리, batch query/fetch만 담당한다. SQLite를 import하면 안 된다.

예정 export:

```ts
wikiSearchTableNames(generation, config)
openWikiSearchDb(dataRoot, options)
readActiveWikiSearchManifest(dataRoot, config)
writeActiveWikiSearchManifest(dataRoot, manifest, config)
createWikiSearchGeneration(dataRoot, generation, seedRows, config)
dropWikiSearchGeneration(dataRoot, generation, config)
ensureWikiSearchGenerationIndexes(dataRoot, generation, config)
getWikiSearchDiagnostics(dataRoot, config)

searchWikiAnnChunks(dataRoot, queryVector, options)
searchWikiBm25Chunks(dataRoot, query, options)
searchWikiNgramChunks(dataRoot, query, options)
searchWikiExactDocuments(dataRoot, terms, options)
searchWikiGraphCandidates(dataRoot, seeds, options)
readWikiSearchHeads(dataRoot, docIds, options)
fetchWikiSearchChunks(dataRoot, chunkIds, docIds, options)
readWikiSearchDocument(dataRoot, idOrPath, options)

upsertWikiSearchChunks(dataRoot, rows, options)
upsertWikiSearchVectors(dataRoot, rows, options)
replaceWikiSearchEdges(dataRoot, docIds, rows, options)
commitWikiSearchHeads(dataRoot, rows, options)
markWikiSearchHeadsDeleted(dataRoot, docIds, options)
cleanupWikiSearchRevisions(dataRoot, docIds, options)
closeWikiSearchDbs(dataRoot)
```

금지 사항:

- 이 모듈에서 `getAppDb`, `openWikiDb`, `withDb` 사용
- 검색 함수 내부의 문서별 table open
- 후보별 `toArray()` 호출
- 검증하지 않은 문자열로 `.where()` predicate 구성

### 3.3 `src/wikiSearchProjection.ts`

SQLite snapshot을 Lance row로 바꾸는 builder와 projection 순서를 담당한다.

```ts
buildWikiSearchChunks(doc, config)
buildWikiSearchChunkRows(doc, chunks, generation, config)
buildWikiSearchVectorRows(doc, chunks, vectors, generation, config)
buildWikiSearchEdgeRows(snapshot, generation, config)
buildWikiSearchHeadRow(doc, generation, status)
projectWikiSearchDocuments(dataRoot, items, config, options)
deleteWikiSearchDocuments(dataRoot, items, config, options)
finalizeWikiSearchProjection(dataRoot, config, options)
rebuildWikiSearchGeneration(dataRoot, config, options)
verifyWikiSearchGeneration(dataRoot, generation, config)
```

SQLite 조회는 queue batch snapshot을 만들 때 한 번에 수행한다. row builder에는 DB handle을 넘기지 않는다.

### 3.4 기존 `src/wikiVectorStore.ts`

embedding runtime과 vector normalization 역할은 유지한다.

- `normalizeWikiEmbeddingConfig()`, `embedTexts()`, batch embedding, local runtime/cache 유지
- `buildWikiVectorChunks()`는 공통 chunk builder를 사용하도록 변경
- `searchWikiVectorDocs()`는 전환 기간 `searchWikiAnnChunks()` 호환 wrapper로 유지
- 기존 v1 table name/hash/index 코드는 `legacy` 영역으로 격리
- 신규 projection writer는 `upsertWikiVectorDocs()` 대신 생성된 vector row를 `wikiSearchStore`에 전달

## 4. LanceDB 물리 schema

### 4.1 Table naming과 generation

```text
wiki_search_meta_v2
wiki_search_chunks_v2_g000001
wiki_search_vectors_v2_g000001_<embedding fingerprint 8자>
wiki_search_edges_v2_g000001
wiki_search_heads_v2_g000001
```

generation은 6자리 0-padding 정수다. table 이름은 내부 함수만 생성하고 사용자 입력을 포함하지 않는다.

### 4.2 `wiki_search_meta_v2`

active table set을 결정하는 LanceDB 내부 포인터다.

| 컬럼 | Arrow type | 설명 |
| --- | --- | --- |
| `manifest_id` | Utf8 | 항상 `active` |
| `schema_version` | Int32 | 2 |
| `generation` | Int64 | active generation |
| `chunks_table` | Utf8 | 실제 table 이름 |
| `vectors_table` | Utf8 | embedding disabled이면 빈 문자열 가능 |
| `edges_table` | Utf8 | 실제 table 이름 |
| `heads_table` | Utf8 | 실제 table 이름 |
| `embedding_fingerprint` | Utf8 | vector 호환성 |
| `projection_hash` | Utf8 | generation 검증 hash |
| `activated_at` | Utf8 | ISO timestamp |

전체 rebuild activation:

1. 새 generation의 네 table과 index 생성
2. 정합성 검증
3. 기존 `manifest_id='active'` 삭제
4. 새 active row 추가
5. manifest cache 무효화

meta 교체 사이에 조회가 들어오면 직전 cached manifest를 사용한다. 프로세스 최초 조회인데 meta가 비어 있으면 `wiki_search_index_not_ready`를 반환하며 SQLite 검색으로 전환하지 않는다.

### 4.3 `wiki_search_chunks_v2_gN`

```text
generation: Int64
chunk_id: Utf8
doc_id: Utf8
revision: Int64
chunk_index: Int32
heading: Utf8
char_start: Int32
char_end: Int32
start_line: Int32
end_line: Int32
title: Utf8
path: Utf8
summary: Utf8
chunk_text: Utf8
search_text: Utf8
identifier_text: Utf8
tags: List<Utf8>
tags_text: Utf8
layer: Utf8
doc_type: Utf8
status: Utf8
freshness_status: Utf8
source_kind: Utf8
content_hash: Utf8
updated_at: Utf8
```

본문 역할:

- `chunk_text`: citation/RAG에 사용하는 순수 원문 조각
- `search_text`: title, summary, tags, path, heading, chunk text를 정규화한 BM25 대상
- `identifier_text`: title, path, heading, tag와 식별자 변형만 포함한 n-gram 대상
- embedding용 metadata+본문은 vector 생성 중 메모리에서만 사용

인덱스:

```ts
Index.fts({ baseTokenizer: 'simple', lowercase: true })       // search_text
Index.fts({                                                    // identifier_text
  baseTokenizer: 'ngram',
  ngramMinLength: 2,
  ngramMaxLength: 3,
  prefixOnly: false,
  lowercase: true
})
Index.btree()                                                  // chunk_id, doc_id, revision, path
Index.bitmap()                                                 // status, layer, doc_type, freshness_status, source_kind
Index.labelList()                                              // tags
```

현재 설치된 `@lancedb/lancedb` 0.26.2 타입에는 위 API가 있다. 실제 Windows native 동작과 동일 table의 복수 FTS column 지원은 capability smoke에서 확정한다.

### 4.4 `wiki_search_vectors_v2_gN_*`

```text
generation: Int64
chunk_id: Utf8
doc_id: Utf8
revision: Int64
content_hash: Utf8
embedding_provider: Utf8
embedding_model: Utf8
embedding_dimensions: Int32
vector: FixedSizeList<Float32>
```

- `chunk_id`, `doc_id`, `revision`: BTree
- 4,096 rows 미만: flat search
- 이상: 기존 IVF-PQ 우선 유지
- 기본: cosine, `numSubVectors=24`, `numPartitions=clamp(round(sqrt(rows)), 64, 1024)`
- query: `nprobes=16`, `refineFactor=2`
- HNSW-PQ는 Phase 0 recall/p95 benchmark가 우수할 때만 채택

### 4.5 `wiki_search_edges_v2_gN`

```text
generation: Int64
edge_id: Utf8
owner_doc_id: Utf8
from_doc_id: Utf8
to_doc_id: Utf8
from_revision: Int64
to_revision: Int64
from_path: Utf8
to_path: Utf8
relation_type: Utf8
relation_key: Utf8
direction: Utf8
edge_score: Float32
content_hash: Utf8
updated_at: Utf8
```

projection 규칙:

- `wiki_links`마다 outgoing과 incoming row 생성
- unresolved link는 `to_doc_id=''`, `to_path` 유지
- `wiki_source_links`는 `relation_type='shared_evidence_source'`, `relation_key=raw_path`
- shared evidence pair를 O(n²)로 만들지 않고 relation key 2단계 batch 조회
- shared tag는 edge row 대신 head/chunk의 LabelList로 확장

인덱스:

- BTree: `owner_doc_id`, `from_doc_id`, `to_doc_id`, `from_path`, `to_path`, `relation_key`
- Bitmap: `relation_type`, `direction`

### 4.6 `wiki_search_heads_v2_gN`

```text
generation: Int64
doc_id: Utf8
current_revision: Int64
path: Utf8
title: Utf8
summary: Utf8
tags: List<Utf8>
tags_text: Utf8
layer: Utf8
doc_type: Utf8
status: Utf8
freshness_status: Utf8
deleted: Bool
content_hash: Utf8
committed_at: Utf8
```

- BTree: `doc_id`, `path`, `current_revision`
- Bitmap: `layer`, `doc_type`, `status`, `freshness_status`, `deleted`
- LabelList: `tags`

Head는 최종 후보 revision/status 검증과 graph-only 후보 metadata에 사용한다.

## 5. SQLite schema migration

### 5.1 `wiki_search_state`

`createSchemaSql()`에 추가한다.

```sql
CREATE TABLE IF NOT EXISTS wiki_search_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  schema_version INTEGER NOT NULL DEFAULT 2,
  active_generation INTEGER NOT NULL DEFAULT 0,
  building_generation INTEGER NOT NULL DEFAULT 0,
  requires_full_rebuild INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL DEFAULT 'initial_v2_build',
  active_manifest_json TEXT NOT NULL DEFAULT '{}',
  last_verified_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
```

이 table은 job coordination과 diagnostics용이며 일반 검색은 읽지 않는다.

### 5.2 `wiki_search_doc_state`

```sql
CREATE TABLE IF NOT EXISTS wiki_search_doc_state (
  doc_id TEXT PRIMARY KEY,
  target_revision INTEGER NOT NULL DEFAULT 0,
  target_hash TEXT NOT NULL DEFAULT '',
  target_generation INTEGER NOT NULL DEFAULT 0,
  lexical_status TEXT NOT NULL DEFAULT 'pending',
  vector_status TEXT NOT NULL DEFAULT 'pending',
  graph_status TEXT NOT NULL DEFAULT 'pending',
  head_status TEXT NOT NULL DEFAULT 'pending',
  indexed_revision INTEGER NOT NULL DEFAULT 0,
  indexed_hash TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_wiki_search_doc_state_status
  ON wiki_search_doc_state(lexical_status, vector_status, graph_status, head_status);
```

기존 `wiki_docs.vector_*`는 전환 기간 mirror하고 최종 삭제를 별도 migration으로 미룬다.

### 5.3 `vector_sync_queue` 확장

검증된 queue와 recovery 로직을 우선 재사용한다. `ensureTableColumn()`으로 추가한다.

```text
target_revision INTEGER NOT NULL DEFAULT 0
target_content_hash TEXT NOT NULL DEFAULT ''
target_generation INTEGER NOT NULL DEFAULT 0
required_mask INTEGER NOT NULL DEFAULT 0
completed_mask INTEGER NOT NULL DEFAULT 0
finalize_manifest_json TEXT NOT NULL DEFAULT '{}'
schema_version INTEGER NOT NULL DEFAULT 2
```

mask:

```text
LEXICAL = 1
VECTOR  = 2
GRAPH   = 4
HEAD    = 8
```

required mask:

- active Wiki: 15
- raw: `LEXICAL | GRAPH | HEAD`; raw vector를 켜면 VECTOR 추가
- system/schema: 검색 포함 정책에 따라 `LEXICAL | HEAD`
- delete/archive: HEAD 우선, 나머지는 cleanup

기존 `finalize_table_name` 등은 legacy recovery용으로 유지하고 신규 작업은 `finalize_manifest_json`을 canonical 상태로 사용한다.

## 6. Chunk builder 세부 작업

### CHUNK-1. 공통 결과 형식

현재 `buildWikiVectorChunks()` 결과를 다음 형식으로 확장한다.

```ts
{
  chunk_id,
  chunk_index,
  char_start,
  char_end,
  start_line,
  end_line,
  heading,
  chunk_text,
  embedding_text
}
```

### CHUNK-2. 기존 경계 재사용

- tokenizer가 있으면 현재 384 body token + 64 overlap 정책 유지
- tokenizer/embedding이 없으면 현재 Markdown char boundary fallback 사용
- chunk ID의 `doc_id:revision:index:start:end` 구성 유지
- UTF-16 boundary 보정 유지
- line/heading은 body 한 번 순회로 계산
- lexical/vector chunk 경계가 달라지지 않도록 builder를 한 번만 호출

### CHUNK-3. 검색 텍스트 정규화

추가 pure function:

```ts
normalizeWikiSearchText(value)
splitIdentifierVariants(value)
buildWikiBm25Text(doc, chunk)
buildWikiIdentifierText(doc, chunk)
```

identifier는 lowercase 원문과 `/`, `_`, `-`, `.`, `:`, camelCase 경계를 분리한 형태를 모두 포함한다. token 중복과 field 최대 길이를 제한한다.

## 7. Projection pipeline 세부 작업

### PROJ-1. Queue 등록 범위

`insertDocRow()`와 `updateDocRow()`의 변경은 search projection queue에 기록한다.

- 검색 가능한 `wiki`, `raw`, `system`, `schema` 모두 queue
- embedding 가능 여부와 projection queue 여부 분리
- `queueSearchIndex()`를 canonical 함수로 사용하고 vector 전용 alias는 제거
- queue에 revision, content hash, generation, required mask 기록

### PROJ-2. Graph dependent queue

문서 변경 시 함께 영향을 받는 graph owner를 queue한다.

```ts
queueSearchGraphDependents(db, { docId, oldPath, newPath, rawPath })
```

대상:

- `wiki_links.target_path`가 old/new path인 owner
- `wiki_links.to_doc_id`가 대상 doc인 owner
- 같은 `wiki_source_links.raw_path`를 공유하는 Wiki 문서
- raw 변경으로 freshness가 바뀐 Wiki 문서

dependent 항목은 graph mask만 추가하고 lexical/vector 재색인을 강제하지 않는다.

### PROJ-3. Batch snapshot

queue snapshot reader는 `search_index_sync_queue`와 관련 문서·관계만 읽도록 구성한다.

```ts
{
  queue,
  doc,
  links: [],
  sourceLinks: [],
  graphDependents: []
}
```

문서 batch를 먼저 읽고 대상 ID의 links/source links를 각각 한 SQL로 읽어 메모리에서 group한다. 문서별 SQLite N+1을 금지한다.

### PROJ-4. Upsert 순서

1. queue snapshot과 doc revision/hash 확인
2. chunks 생성
3. lexical rows batch upsert
4. vector required이고 가능하면 batch embedding 후 vector rows upsert
5. owner edge rows 교체
6. SQLite에 physical write manifest stage
7. snapshot이 유효한 항목만 head commit
8. SQLite doc state와 queue finalize
9. old revision cleanup 예약

vector 실패 정책:

- lexical/graph completed mask 보존
- transient 실패는 vector만 failed/retry
- embedding disabled는 vector skipped로 확정하고 head commit 허용
- vector 문제로 lexical 검색을 막지 않음

### PROJ-5. Delete 순서

1. Lance head를 `deleted=true`로 먼저 기록
2. 성공 후 SQLite finalize marker 기록
3. chunks/vectors/owner edges/target reverse edges 삭제
4. cleanup 실패 중에도 검색 노출 차단 유지
5. tombstone 보존 기간 후 head 제거

hard delete는 SQLite 원본 row가 없어도 queue `doc_id`만으로 끝낼 수 있어야 한다.

### PROJ-6. Idempotency와 재시도

- 같은 `doc_id + revision` row 삭제 후 add
- physical write 뒤 SQLite stage 전 crash 시 동일 결과로 재실행
- stale queue snapshot은 head commit 금지
- batch 실패 시 현재처럼 이분 분할
- 오류 메시지 1,000자 제한
- 한 drain에서 같은 doc 반복 처리 방지

### PROJ-7. Finalize/optimize

- drain 종료 또는 20 write batch마다 optimize 판단
- full rebuild는 모든 table optimize 후 index 생성/대기
- 필수 index 실패 시 generation activation 금지
- incremental index maintenance 실패는 maintenance pending으로 기록
- diagnostics에 table별 row count/index/unindexed 상태 반환

## 8. 전체 rebuild 세부 작업

### REBUILD-1. Generation 예약

SQLite transaction에서 `building_generation = max(active_generation, building_generation) + 1`로 예약하고 rebuild required/reason/시작 시각을 기록한다.

### REBUILD-2. Shadow build

- SQLite active 검색 대상을 PK 순 page 처리
- page 크기와 embedding batch 크기 분리
- chunks/edges/heads는 embedding과 무관하게 생성
- vectors는 embedding 대상만 생성
- page progress와 실패를 job payload에 기록
- 기존 active generation은 계속 검색에 사용

### REBUILD-3. 검증

`verifyWikiSearchGeneration()` 검사:

- SQLite 대상 문서 수와 head 수
- head revision/hash 일치
- head별 최소 1 chunk
- vector 대상 대비 coverage
- orphan chunk/vector/edge
- 필수 index 존재
- 대표 exact/BM25/ngram/ANN/graph query

### REBUILD-4. Cutover

1. 검증 결과를 SQLite state에 기록
2. Lance meta active manifest 교체
3. meta를 다시 읽어 generation 확인
4. SQLite `active_generation` 갱신
5. rebuild/building 상태 정리
6. manifest/search cache invalidation broadcast

SQLite state 갱신이 실패해도 검색은 Lance meta를 기준으로 한다. 다음 startup reconcile이 이를 복구한다.

### REBUILD-5. Generation cleanup

- 직전 generation은 rollback용으로 유지
- 그보다 오래된 generation만 삭제 후보
- active/previous manifest table이 아닌지 삭제 직전 확인
- 삭제는 별도 maintenance job에서만 수행

## 9. 검색 pipeline 세부 작업

### SEARCH-1. 입력 정규화

`normalizeWikiSearchRequest(input, config)`가 다음을 확정한다.

- query 최대 4,000자, IPC 표면은 현재 512자 유지 가능
- 결과 limit 1~100
- 채널별 candidate limit
- includeRaw/rawOnly/includeSystem
- freshness 정책
- layer/status/type/tag filter
- graph/ANN 활성 여부
- RRF weight와 `k`

빈 query는 빈 결과와 0 timing을 반환한다.

### SEARCH-2. Active manifest

- `readActiveWikiSearchManifest()` 호출
- cache key는 `dataRoot + schema version`
- cache TTL은 최대 5초로 시작하고 cutover/write event에서 invalidate
- manifest의 table 이름이 내부 allowlist pattern과 일치하는지 검증
- table이 없으면 `wiki_search_index_not_ready` 반환

초기 정확성 검증 기간에는 결과 cache를 두지 않는다. writer와 RAG worker가 다른 프로세스일 때 invalidation이 누락될 위험을 피하고, 성능이 필요하면 generation과 write epoch가 포함된 cache를 이후 추가한다.

### SEARCH-3. Filter compiler

`compileWikiSearchFilter()`는 모든 채널에 같은 visibility 정책을 적용한다.

기본:

```text
status = 'active'
layer = 'wiki'
freshness_status = 'current'
```

예외:

- `includeNeedsRefreshInRag=true`: freshness 확대
- `rawOnly=true`: `layer='raw'`, ANN/graph 기본 비활성
- `includeSystem=true`: system/schema 허용
- tag 조건: LabelList predicate 사용

enum은 allowlist로 검사하고 자유 문자열은 `escapeLanceStringLiteral()`을 거친다.

### SEARCH-4. 병렬 candidate 검색

```ts
const bm25Promise = searchWikiBm25Chunks(...);
const ngramPromise = searchWikiNgramChunks(...);
const exactPromise = searchWikiExactDocuments(...);
const annPromise = annEnabled
  ? embedTexts([query], config, { inputType: 'query' })
      .then(([vector]) => searchWikiAnnChunks(dataRoot, vector, options))
  : Promise.resolve([]);

const [bm25, ngram, exact, ann] = await Promise.all([
  bm25Promise,
  ngramPromise,
  exactPromise,
  annPromise
]);
```

- embedding과 ANN query 시간을 분리
- BM25/n-gram은 embedding과 동시에 실행
- 한 lexical 채널 실패가 다른 Lance 채널 결과를 버리지 않음
- active manifest/head가 없으면 전체 검색 unavailable

### SEARCH-5. 채널별 document rank

각 채널의 chunk 결과를 먼저 doc 단위로 group한다.

- 채널별 doc rank는 해당 문서의 최고 chunk rank
- supporting chunk는 문서당 최대 3개
- 같은 chunk가 여러 채널에 있으면 source만 병합
- chunk가 많은 문서에 추가 RRF 점수를 주지 않음
- raw score는 debug에서만 사용

### SEARCH-6. 1차 weighted RRF

기본값:

```text
rrfK = 60
annWeight = 1.00
bm25Weight = 0.85
ngramWeight = 0.70
exactWeight = 1.20
graphWeight = 0.20
```

문서 점수:

```text
sum(weight[channel] / (rrfK + documentRank[channel]))
```

동점 순서:

1. fusion score 내림차순
2. exact channel 포함 여부
3. 최고 채널 rank
4. path binary compare
5. doc ID binary compare

`fusion_score`와 `search_score`는 같은 raw RRF 값을 사용하여 요청 limit 변화로 점수가 바뀌지 않게 한다.

### SEARCH-7. Graph expansion

1차 RRF 상위 `graphSeedLimit`만 seed로 사용한다.

- direct: outgoing/incoming batch query
- shared evidence: seed relation key 조회 후 같은 key owner batch query
- shared tag: seed tag 최대 8개를 LabelList로 조회
- seed 자신 제거
- seed/문서당 edge/전체 graph limit 적용

graph contribution:

```text
edgeContribution = edgeScore / (rrfK + seedRank)
```

동일 후보의 relation을 합쳐 graph rank를 만든 후 최종 RRF의 graph channel로 넣는다.

### SEARCH-8. Head 검증

- 최종 RRF 상위 `max(limit * 3, 50)` doc ID를 한 번에 조회
- `deleted=false`, generation, visibility filter 확인
- candidate chunk revision과 head current revision이 다르면 제외
- graph-only 후보는 head metadata 사용
- 결과가 limit 미만이면 다음 후보 page를 최대 한 번 추가 검증

### SEARCH-9. Chunk fetch

- 선택된 chunk ID를 batch 조회
- graph-only 문서는 current revision의 첫 chunk 또는 summary 중심 chunk 조회
- 문서당 최대 `maxChunksPerDoc=3`
- 인접 chunk overlap 제거 또는 병합
- `retrieval_text`는 heading과 chunk text로 구성하고 문서 전체를 재조립하지 않음

### SEARCH-10. Debug 계약

```ts
debug: {
  backend: 'lance_hybrid',
  schemaVersion: 2,
  generation,
  candidateLimit,
  candidateCounts: {
    ann, bm25, ngram, exact, graph,
    merged, headValidated, returned
  },
  timings: {
    total_ms,
    manifest_ms,
    query_prepare_ms,
    embedding_ms,
    ann_ms,
    bm25_ms,
    ngram_ms,
    seed_rrf_ms,
    graph_ms,
    final_rrf_ms,
    head_validate_ms,
    fetch_ms
  },
  sourceWarnings,
  channels,
  mergedHits
}
```

한 릴리즈 동안 compatibility alias:

- `semantic_ms = embedding_ms + ann_ms`
- `trigram_ms = ngram_ms`
- `ranking_ms = final_rrf_ms`
- `hydrate_ms = 0`
- candidate `semantic = ann`, `trigram = ngram`

## 10. `src/wikiStore.ts` 수정

### STORE-1. 검색 facade

- 신규 `searchWikiLanceHybrid()` import
- `searchWikiDocs()`는 input/config normalize 후 신규 검색기로 위임
- 기존 array 또는 `{ hits, debug }` wrapper 형식 유지
- `searchWikiVectorDocs`와 `rankWikiSearchCandidatesSemanticFirst`의 production 조합 제거

### STORE-2. Legacy 검색 격리

다음 함수는 shadow/rollback backend에서만 사용하게 격리한다.

- `searchWikiDocsBm25()`
- `searchWikiDocsBm25Detailed()`
- `searchWikiDocsInDb()`
- `searchWikiDocsInDbDetailed()`
- `searchWikiDocsGraphCandidates()`
- `hydrateSearchDocs()`
- `hydrateSearchDocsInDb()`

cutover 기본 경로에서 호출되면 smoke가 실패하도록 spy를 둔다.

### STORE-3. Related/query

- `queryWiki()`는 기존 `searchWikiDocs()` facade 유지
- `relatedWikiDocs()`의 SQLite source body 조회와 BM25 fallback 제거
- id/path 요청은 Lance `readWikiSearchDocument()`로 query source 구성
- related 결과도 normalized hit 반환

### STORE-4. CRUD queue 연결

다음 mutation이 `queueSearchProjection()`을 호출하는지 확인한다.

- create/update/archive/hard delete
- move/moveAndUpdate/bulk move
- Markdown import와 KB zip import
- raw add/replace/materialize
- change set apply
- folder move로 path가 바뀐 문서
- source link 및 freshness 변경

SQLite transaction commit 이후 기존 background scheduler를 search projection scheduler로 호출한다.

### STORE-5. Stats

`wikiStats()`에 추가:

```text
searchPending
searchFailed
searchQueue
searchProjection
searchGeneration
searchIndexSupport
```

전환 기간에는 `vectorPending`, `vectorFailed`, `vectorQueue`, `vectorReindex`를 alias로 유지한다.

## 11. `src/wikiSearchFusion.ts` 수정

### FUSION-1. Config

```ts
{
  rrfK,
  annWeight,
  bm25Weight,
  ngramWeight,
  exactWeight,
  graphWeight,
  maxChunksPerDoc
}
```

legacy mapping:

- `semanticWeight -> annWeight`
- `lexicalWeight -> bm25Weight`

### FUSION-2. Functions

```ts
groupWikiChunkCandidatesByDoc(channelRows, options)
mergeWikiDocumentCandidates(channelGroups)
rankWikiCandidatesByWeightedRrf(candidates, config)
mergeWikiMatchedChunks(candidate, config)
```

`rankWikiSearchCandidatesSemanticFirst()`는 legacy export로 한 릴리즈 유지하고 신규 경로에서는 사용하지 않는다.

### FUSION-3. 결정성

- 입력 배열을 섞어도 결과 동일
- raw score scale이 달라도 channel rank가 같으면 동일
- 요청 limit이 달라도 동일 후보 score 동일
- path/doc ID tie-break가 locale에 의존하지 않음

## 12. `src/workers/ragWorker.ts` 수정

### RAG-1. `wikiDocToDocHit()`

- `matched_chunks` 우선 사용
- `retrieval_text`를 `text`, `raw_body_text`, `retrieval_text`에 사용
- 대표 chunk ID/text/excerpt 설정
- char/line offset은 matched chunk에서 가져옴
- `context_unit='chunk_group'`
- `dense_rank=ann`, `sparse_rank=min(bm25, ngram, exact)`

호환 fallback은 `retrieval_text -> body_markdown -> body_text -> summary` 순서로 한 릴리즈 유지한다.

### RAG-2. Timing

추가:

```text
search_embedding_ms
search_ann_ms
search_ngram_ms
search_seed_rrf_ms
search_final_rrf_ms
search_head_validate_ms
search_fetch_ms
```

삭제 대상:

```text
search_hydrate_ms
search_db_total_ms
```

SQLite memory telemetry는 검색 timing과 분리해 앱 진단으로만 유지한다.

### RAG-3. Citation

- source URI `wiki:${path}` 유지
- chunk ID, revision, char/line offset 보존
- 여러 chunk를 합쳐도 각 chunk citation metadata 배열 유지

## 13. `src/agentic/toolRegistry.ts` 수정

### TOOL-1. `compactDoc()`

- `retrieval_text`와 `matched_chunks` 우선
- 전체 본문 fallback은 explicit read tool에서만 사용
- `matched_chunk`를 semantic 전용이 아닌 channel-neutral 구조로 반환

### TOOL-2. `wiki_search_chunks`

현재 전체 Markdown을 `chunkMarkdownDoc()`로 다시 자르는 부분을 제거한다.

- `matched_chunks`를 직접 `flatMap()`
- Lance channel/RRF score 유지
- Lance chunk ID 사용
- 결과가 부족해도 문서를 재-chunk하지 않음

### TOOL-3. Exact fallback 제거

`augmentExactWikiMatches()`의 `listWikiDocs()` SQLite 검색을 제거한다. Lance exact 채널이 이 역할을 담당한다.

### TOOL-4. Raw search

`raw_search_sources`는 Lance lexical만 사용한다.

```text
rawOnly=true
ann=false
graph=false
bm25=true
ngram=true
exact=true
```

raw source 본문도 Lance chunk에서 반환한다.

### TOOL-5. Explicit read

`wiki_get_doc`, `wiki_read_chunk`, neighbor/evidence 조회는 문서 관리/명시적 읽기이므로 SQLite 사용을 유지할 수 있다. 검색 tool 내부에서 자동 호출하지 않는다.

## 14. `src/config.ts` 수정

### CONFIG-1. 신규 기본값

```ts
searchBackend: 'lance_hybrid',
searchSchemaVersion: 2,
annEnabled: true,
annLimit: 60,
bm25Limit: 40,
ngramLimit: 40,
exactLimit: 20,
graphEnabled: true,
graphSeedLimit: 8,
graphPerSeedLimit: 12,
graphTotalLimit: 60,
rrfK: 60,
annWeight: 1,
bm25Weight: 0.85,
ngramWeight: 0.7,
exactWeight: 1.2,
graphWeight: 0.2,
maxChunksPerDoc: 3,
searchManifestCacheTtlMs: 5000,
searchOptimizeWriteBatchThreshold: 20,
searchGenerationRetention: 2,
searchSyncMode: 'after_commit',
searchSyncModeVersion: 1
```

### CONFIG-2. Migration

- `semanticLimit -> annLimit`
- `semanticSearchEnabled -> annEnabled`
- 사용자가 저장한 기존 `bm25Limit`은 유지
- `vectorSyncMode -> searchSyncMode`
- 제거된 reranker key는 계속 삭제
- legacy backend는 rollback 기간에만 허용

### CONFIG-3. Validation

- limit: 저장값 1~1000, 요청 적용 시 1~100
- weight: 0~10
- `rrfK`: 1~1000
- max chunks: 1~10
- graph seed/per-seed/total 관계 검증
- schema version 지원 목록 `[2]`
- rollout 동안 backend `lance_hybrid|sqlite_legacy`, 안정화 후 `lance_hybrid`만 허용

## 15. IPC와 worker job 수정

### IPC-1. 검색 채널

기존 `wiki:search`, `wiki:related`, `wiki:query` 이름을 유지한다. 필요 입력을 추가할 때 크기와 배열 원소 수를 제한한다.

추가 후보:

- `includeRaw`, `rawOnly`, `includeSystem`
- `layer`, `types`, `tagsAny`, `tagsAll`
- `ann`, `graph`, `debug`

### IPC-2. 상태

`app:get-status`에 추가:

```text
lanceSearchStatus
searchProjectionHost
searchGeneration
searchTables
searchIndices
searchCoverage
```

`wikiVectorSupport`는 embedding runtime 상태만 나타내고, process 상태는 `searchProjectionHost`로만 노출한다.

### IPC-3. Job

canonical:

```text
job:start-wiki-search-drain
job:start-wiki-search-rebuild
job:start-wiki-search-optimize
```

legacy alias:

```text
job:start-wiki-vector-drain
job:start-wiki-vector-rebuild
```

job kind와 오류 코드는 `wiki_search_*`로 통일하고 UI 전환 전까지 legacy kind도 읽는다.

### WORKER-1. 파일 rename 지연

1차 구현은 파일 이름을 바꾸지 않고 내용을 일반화한다.

- `wikiSearchSyncTask.ts`: `runWikiSearchSyncTask()` 제공
- `wikiSearchProjectionHost.ts`: search projection runner 설치

기능 전환이 안정화된 뒤 파일 rename을 별도 refactor로 처리한다.

## 16. 관리자 UI와 trace 수정

### UI-1. Retrieval 설정

`renderer/features/admin/pages/retrieval.ts`:

- semantic-first 설명을 LanceDB hybrid + weighted RRF로 변경
- ANN, BM25, n-gram, graph on/off와 candidate limit
- RRF 설정은 접힌 고급 영역
- embedding 설정은 ANN 하위 영역 유지

`renderer/features/admin/config-form.ts`:

- 신규 field sync/read/validation
- `semanticSearchEnabled=true` 강제 대입 제거
- ANN off가 lexical off를 의미하지 않도록 처리

### UI-2. Job/diagnostics

`jobs-view.ts` 표시:

- active/building generation
- queue total/staged/failed
- lexical/vector/graph/head coverage
- chunks/vectors/edges/heads row count
- BM25/ngram/ANN/scalar/label-list index readiness
- last verify/optimize

### UI-3. Chat trace

`renderer/features/chat/rag.ts`와 `providerServer.ts` 표기:

```text
Embed / ANN / BM25 / n-gram / Graph / Seed RRF / RRF / Head / Fetch
```

`Hydrate`, `SQLite DB total`은 제거한다. compatibility trace를 읽을 때만 구 label을 지원한다.

### UI-4. Citation audit

`citationAudit.ts` output:

```text
annMs, bm25Ms, ngramMs, graphMs, rrfMs, fetchMs
```

한 릴리즈 동안 `semanticMs`, `rankingMs`, `hydrateMs` 입력도 읽되 신규 output에는 쓰지 않는다.

## 17. 테스트 파일별 구현

### TEST-0. Capability

신규 `scripts/smoke-wiki-lance-capabilities.ts`:

- Windows native module load
- FTS simple 생성/검색
- FTS n-gram 생성/부분어 검색
- BTree/Bitmap/LabelList 생성
- ANN 생성 또는 row threshold skip
- filter + FTS, filter + ANN
- close/reopen 후 동일 결과

실패 메시지는 `SMOKE FAIL:`과 기능명을 포함한다.

### TEST-1. Schema/index

신규 `scripts/smoke-wiki-lance-schema.ts`:

- 모든 Arrow field/type
- generation table naming
- index 생성 idempotency
- 필수 index 실패 시 generation activation 거부
- meta pointer read/write/cache invalidation

### TEST-2. Projection

신규 `scripts/smoke-wiki-search-projection.ts`:

- wiki/raw/system projection mask
- chunk text/offset/line/heading
- link/source/tag projection
- embedding disabled lexical commit
- batch N+1 방지

### TEST-3. Revision/head

신규 `scripts/smoke-wiki-search-revision-head.ts`:

- revision 1 검색
- revision 2 physical row 기록 전 head 1 유지
- revision 2 head commit 후 revision 1 제외
- stale queue가 newer head를 덮지 않음
- delete head 적용 직후 결과 제외
- cleanup 실패 중에도 삭제 문서 미노출

### TEST-4. Channel quality

신규:

- `scripts/smoke-wiki-lance-fts.ts`
- `scripts/smoke-wiki-lance-ngram.ts`
- `scripts/smoke-wiki-lance-filters.ts`
- `scripts/smoke-wiki-lance-graph.ts`

case:

- 한글 띄어쓰기/부분어
- path/snake/kebab/camel 식별자
- exact title/path
- tag any/all
- rawOnly
- freshness 제외/포함
- outgoing/incoming/shared evidence/shared tag
- graph seed/edge limit

### TEST-5. RRF

기존 `scripts/smoke-wiki-search-fusion.ts` 갱신:

- 채널 weight 수식
- document rank 기준
- chunk 수 편향 없음
- exact/graph 채널
- deterministic tie-break
- raw score 무관성
- 요청 limit 무관 score

### TEST-6. Lance-only 증명

신규 `scripts/smoke-wiki-search-lance-only.ts`:

- v2 검색 중 `openWikiDb`, `getAppDb`, SQLite `prepare` spy가 호출되면 실패
- search, related, raw search, agentic search chunks 각각 검사
- explicit `wiki_get_doc`는 범위에서 제외

### TEST-7. Worker/recovery

기존 `scripts/smoke-wiki-vector-*.ts`를 단계적으로 일반화한다.

- queue batch/read plan
- physical write 뒤 crash
- finalize marker recovery
- table identity mismatch
- partial batch 이분 재시도
- manual/background drain
- cancel/pause/resume/shutdown
- full rebuild generation cutover

legacy test는 alias 제거 시점까지 통과시킨다.

### TEST-8. RAG/Agentic

갱신:

- `scripts/smoke-wiki-rag-worker.ts`
- `scripts/smoke-agentic-rag.ts`
- `scripts/smoke-agentic-tool-registry.ts`
- `scripts/smoke-citation-audit.ts`
- `scripts/smoke-wiki-query.ts`

assert:

- 전체 body 대신 matched chunks 사용
- chunk ID/revision/offset citation 유지
- `wiki_search_chunks` 재-chunk 없음
- exact SQLite augment 없음
- hydrate timing 없음 또는 compatibility 0

### TEST-9. Benchmark/quality gate

`scripts/benchmark-wiki-search-fusion.ts` 구간:

- manifest/query prepare
- embedding/ANN
- BM25/n-gram
- seed RRF/graph/final RRF
- head validate/fetch

기존 accepted baseline의 최소 기준을 임의로 낮추지 않는다. 새 구조가 낮으면 query normalization, projection 누락, index coverage, candidate limit 순서로 원인을 조사한다.

### TEST-10. 전체 실행 목록 연결

- 신규 smoke를 `package.json`에 개별 명령으로 추가
- 빠른 핵심 묶음과 장시간 benchmark를 분리
- 필수 smoke를 `scripts/smoke-all.ts`에 추가
- 현재 두 파일에 사용자 변경이 있으면 기존 diff를 보존한 최소 patch만 적용

## 18. Patch 묶음과 완료 조건

### Patch A — Capability only

변경:

- LanceDB capability smoke
- 필요할 때만 dependency/API 호환 보정

완료:

- `npm run build:node`
- capability smoke
- packaged Electron에서 reopen 검증

### Patch B — Types/store/schema

변경:

- `wikiSearchTypes.ts`
- `wikiSearchStore.ts`
- schema/index smoke

완료:

- production 검색은 아직 legacy
- v2 table을 fixture로 단독 검증

### Patch C — SQLite state/queue migration

변경:

- `wikiStore.ts` schema
- queue reader/writer/status
- config migration
- queue smoke

완료:

- fresh schema의 search projection queue와 상태 table 생성
- legacy vector queue/worker 제거

### Patch D — Projection/rebuild generation

변경:

- `wikiSearchProjection.ts`
- vector embedding 연동
- worker task/host
- IPC job alias
- projection/recovery smoke

완료:

- full shadow generation 생성/검증 가능
- active 검색은 아직 v1

### Patch E — Hybrid search shadow mode

변경:

- `wikiSearchFusion.ts`
- Lance channel query
- shadow comparison/benchmark

완료:

- 사용자 응답은 legacy 결과
- new/old 품질과 latency가 기록됨

### Patch F — RAG/Agentic consumers

변경:

- RAG worker
- Agentic tool registry
- eval/citation
- normalized result adapter

완료:

- feature flag에서 신규 결과 계약 통과
- 전체 본문 재조회/재-chunk 없음

### Patch G — UI/diagnostics

변경:

- config form/retrieval/jobs/events/controller
- Chat trace/provider log
- IPC status

완료:

- 사용자가 generation, index, coverage, queue lag를 확인 가능

### Patch H — Read cutover

선행 조건:

- queue lag 0
- generation verify 통과
- 품질 baseline 통과
- warm p95 목표 통과
- packaged smoke 통과

변경:

- 기본 backend `lance_hybrid`
- SQLite 자동 fallback 비활성
- legacy backend는 명시적 rollback flag로만 유지

### Patch I — Cleanup

안정화 릴리즈 이후:

- SQLite FTS/graph/hydrate hot path 삭제
- vector-only 이름/alias 삭제
- old generation/v1 table cleanup job
- 제품·운영 문서 최종 갱신

## 19. 함수별 교체표

| 현재 함수/필드 | 신규 함수/필드 | 처리 |
| --- | --- | --- |
| vector 전용 queue writer | `queueSearchIndex` | 구 구현 제거 |
| vector 전용 retry | `retrySearchIndexQueue` | 구 구현 제거 |
| vector 전용 rebuild | `rebuildWikiSearchIndex` | 구 구현 제거 |
| vector 전용 scheduler | `scheduleSearchProjectionDrain` | 구 구현 제거 |
| vector 전용 diagnostics | `getWikiSearchDiagnostics` | embedding 상태는 별도 필드 |
| vector-only search | `searchWikiAnnChunks` | 구 구현 제거 |
| SQLite graph search | `searchWikiGraphCandidates` | 구 구현 제거 |
| semantic-first ranking | `mergeWikiDocumentCandidates` weighted RRF | 구 구현 제거 |
| `hydrateSearchDocs` | `fetchWikiSearchChunks` | SQLite hydrate 제거 |
| `semantic_*` | `ann_*` | trace alias 유지 |
| `trigram_*` | `ngram_*` | trace alias 유지 |
| `vectorPending` | `searchPending` | UI/API alias 유지 |

## 20. 성능 계측 구현

각 단계는 `performance.now()`로 측정하고 소수점 밀리초를 유지한다.

```text
manifest_ms
query_prepare_ms
embedding_ms
ann_ms
bm25_ms
ngram_ms
seed_rrf_ms
graph_ms
final_rrf_ms
head_validate_ms
fetch_ms
total_ms
```

규칙:

- `total_ms`는 하위 합과 병렬 실행 때문에 같지 않을 수 있음
- ANN에는 embedding을 포함하지 않음
- graph에는 seed RRF를 포함하지 않음
- fetch에는 head validation을 포함하지 않음
- compatibility `semantic_ms`만 embedding+ANN 합계
- 로그와 UI는 값이 실제로 존재할 때만 표시

성능 acceptance:

- 동일 PC/데이터, warm process 20회 이상
- MCP 제외 warm p50 250ms 이하
- MCP 제외 warm p95 500ms 이하
- graph p95 100ms 이하
- final RRF p95 5ms 이하
- fetch p95 20ms 이하
- 검색 중 SQLite query 0회

## 21. Shadow 비교 구현

`searchBackend='shadow_compare'`는 개발/검증 빌드에서만 허용한다.

동작:

1. legacy와 Lance 검색을 병렬 실행
2. 사용자에게 legacy 결과 반환
3. 다음 비교만 구조화 로그에 남김
   - top-5/top-10 overlap
   - first relevant rank
   - exact/graph fixture hit
   - 채널별 후보 수
   - 각 backend latency
4. query 원문/문서 본문은 기본 로그에 남기지 않음
5. 동일 query hash와 generation만 기록

정확도 gate:

- Recall@5/10
- MRR@10
- nDCG@10
- exact identifier hit rate
- graph-only hit rate
- citation precision

## 22. Startup/reconcile 동작

앱 시작 시:

1. SQLite Wiki schema migration
2. Lance module capability/status 확인
3. Lance active manifest 조회
4. SQLite `wiki_search_state`와 manifest generation 비교
5. 불일치면 SQLite control state만 reconcile
6. active manifest가 없으면 full rebuild required 표시
7. queue가 있으면 background drain 예약
8. 검색 worker는 manifest가 준비되기 전 명확한 not-ready 상태 반환

앱 시작을 전체 rebuild 완료까지 block하지 않는다.

## 23. 오류 코드

신규 오류/경고 코드를 고정한다.

```text
wiki_search_lancedb_unavailable
wiki_search_index_not_ready
wiki_search_schema_mismatch
wiki_search_manifest_invalid
wiki_search_generation_missing
wiki_search_required_index_missing
wiki_search_projection_stale
wiki_search_projection_failed
wiki_search_head_commit_failed
wiki_search_rebuild_verification_failed
wiki_search_filter_invalid
```

정책:

- 전체 검색 불가 오류와 일부 채널 warning 분리
- ANN/embedding만 실패하면 lexical 결과와 warning 반환
- head/manifest 문제는 stale 결과를 반환하지 않고 전체 검색 실패
- 오류에 provider token, query 본문, 문서 본문을 포함하지 않음

## 24. 코드 리뷰 체크리스트

### Correctness

- [ ] 검색 중 SQLite 접근이 없는가
- [ ] 모든 채널에 같은 visibility filter가 적용되는가
- [ ] head와 chunk/vector/edge revision을 검증하는가
- [ ] raw/system 노출 정책이 기존과 같은가
- [ ] embedding 실패가 lexical commit을 막지 않는가
- [ ] delete가 cleanup보다 먼저 숨겨지는가

### Performance

- [ ] ANN/BM25/n-gram이 병렬인가
- [ ] graph가 seed/edge limit을 지키는가
- [ ] N+1 table/query가 없는가
- [ ] index 없는 full scan을 정상 상태로 취급하지 않는가
- [ ] 최종 fetch가 batch인가
- [ ] optimize가 문서마다 실행되지 않는가

### Operations

- [ ] generation/schema version이 diagnostics에 보이는가
- [ ] queue 상태와 실제 coverage가 구분되는가
- [ ] rebuild 중 기존 generation 검색이 유지되는가
- [ ] cutover/rollback이 명시적이고 관측 가능한가
- [ ] old generation 삭제가 active table을 건드릴 수 없는가

### Compatibility

- [ ] `searchWikiDocs()` 입력과 array/debug wrapper가 유지되는가
- [ ] 기존 IPC alias가 rollback 기간 동안 동작하는가
- [ ] 기존 vector smoke가 alias 기간 동안 통과하는가
- [ ] `build/`, `dist/`, `output/`을 직접 수정하지 않았는가

## 25. 최종 완료 산출물

- LanceDB v2 schema/index 생성 코드
- generation 기반 rebuild와 active pointer
- SQLite durable projection queue와 복구 코드
- ANN/BM25/n-gram/exact/graph 검색
- weighted RRF와 document/chunk grouping
- LanceDB head 검증과 chunk fetch
- RAG/Agentic normalized result 소비
- 관리자 설정, diagnostics, drain/rebuild/optimize UI
- 신규/갱신 smoke와 benchmark 결과
- migration 전후 품질 비교 보고서
- cutover/rollback 운영 절차
- 갱신된 `README.md`, `manual.md`, `prd.md`, `rag.md`, `qs-test-spec.md`

## 26. 재구축 UI 격리 구현 결과

전체/복구 재색인과 수동 projection drain은 `worker_threads` 경로를 사용하지 않고 `wikiSearchProjectionProcess` utility process로 통합한다. 이 프로세스는 best-effort `BELOW_NORMAL` 우선순위로 실행하고, tokenizer·chunking·LanceDB write·optimize·index build·verification을 담당한다. embedding은 기존 embedding process에 priority `index` RPC로 요청하므로 UI 메인 event loop와 모델 실행 프로세스를 분리하고 query priority 요청이 index micro-batch 사이에 먼저 실행될 수 있게 한다.

재구축 실행 모드:

| 모드 | 문서 batch | embedding micro-batch | LanceDB write batch | 용도 |
| --- | ---: | ---: | ---: | --- |
| `balanced` | 24 | 2 | 2,000 | 기본값, 채팅/UI 우선 |
| `throughput` | 128 | 8 | 5,000 | 사용자가 명시적으로 선택한 일괄 재구축 |

새 shadow generation의 적재는 다음 순서다.

1. schema seed table을 만들되 FTS/scalar/label-list/ANN 인덱스는 연기한다.
2. SQLite `doc_pk` keyset pagination으로 문서 batch를 읽는다.
3. 신규 generation에는 chunk/vector/edge/head를 append-only로 적재한다.
4. 완료 batch마다 `wiki_search_rebuild_checkpoint`에 generation, fingerprint, 마지막 `doc_pk`, 누적 통계를 기록한다.
5. 취소·오류 뒤 설정 fingerprint와 실행 모드가 같으면 같은 generation을 재개한다. 재개 첫 batch만 partial write 정리를 위해 replace 경로를 사용한다.
6. 적재 완료 후 optimize → BM25/n-gram/scalar/label-list/ANN index build → head/hash 검증 → manifest cutover 순서로 완료한다.
7. 성공한 SQLite state transaction에서 checkpoint를 제거한다. `forceFullRebuild`는 checkpoint를 무시하고 새 generation을 예약한다.

진행 phase는 `chunking`, `writing_chunks`, `writing_vectors`, `writing_graph`, `optimizing`, `indexing`, `verifying`, `cutover`를 전달한다. 직접 IPC와 관리 작업 IPC 모두 동일한 utility-process host를 사용하며, 취소는 AbortSignal → process cancel message → batch 경계 cooperative cancel 순서로 전달한다.

추가 검증은 `smoke-wiki-search-rebuild-process`, `smoke-wiki-vector-drain-process`, `smoke-ipc-contract`, `smoke-renderer-admin`, `smoke-knowledge-wiki-ui`에서 담당한다.
