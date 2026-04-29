# LLM Wiki Functional Specification

문서 기준일: `2026-04-27`

기초 문서:

- `llm_wiki.md`
- `llm_wiki_tdd.md`
- Andrej Karpathy `llm-wiki.md`: <https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>

## 1. 개요

LLM Wiki는 chunk 기반 RAG를 대체하는 persistent, compounding Markdown wiki 시스템이다. 사용자는 raw source를 큐레이션하고 질문한다. LLM은 source를 읽고 기존 wiki를 갱신하는 draft를 만든다. 사용자는 diff를 검토하고 approve한 변경만 commit한다.

이 구현은 backend database로 SQLite와 LanceDB를 사용한다.

- SQLite: source of truth
- LanceDB: SQLite 문서에서 재생성 가능한 doc-level semantic index
- Markdown export: 단방향 산출물

## 2. 핵심 원칙

| ID | 원칙 | 기준 |
| --- | --- | --- |
| P-001 | RAG 재조합이 아니라 persistent wiki | ingest/query 결과가 wiki page로 누적된다 |
| P-002 | Raw source immutable | LLM은 raw를 수정하지 않고, 사용자 편집은 replacement다 |
| P-003 | LLM owns wiki layer | LLM은 source_summary, concept, entity, synthesis, comparison, overview draft를 만든다 |
| P-004 | Schema guides LLM | `schema.md`가 운영 규칙과 page convention을 담는다 |
| P-005 | Human approves writes | LLM 변경은 draft/diff/approve 전에는 `wiki_docs`에 반영되지 않는다 |
| P-006 | Index-first query | query context build는 `index.md` read로 시작한다 |
| P-007 | No chunk tables | 저장/검색/vector 기본 단위는 document다 |
| P-008 | Evidence traceability | claim은 source path/revision/hash/locator/quote와 연결된다 |
| P-009 | Local-first persistence | SQLite/LanceDB는 local data root 아래에 있다 |

## 3. 범위

### 3.1 MVP 포함

- SQLite schema 생성과 seed
- `schema.md`, `index.md`, `log.md`, `wiki/overview.md`
- raw source add/replace
- split_required와 사용자 승인 분할
- SQLite FTS5 BM25
- LanceDB document-level semantic related-search
- LLM 또는 fixture provider 기반 materialize draft
- draft/diff/approve/reject/conflict
- claim/evidence/locator/source_revision/source_hash 저장
- index-first wiki query
- query answer draft 저장
- deterministic lint
- LLM-assisted contradiction lint hook
- Markdown export
- Knowledge Wiki UI
- smoke test

### 3.2 MVP 제외

- export 결과 재동기화
- export 기반 복구
- 기존 KB 자동 import/migration
- 자동 web search 실행
- 자동 approve
- chunk table
- chunk vector
- graph 기반 직접 편집

## 4. 용어

| 용어 | 정의 |
| --- | --- |
| Raw source | 사용자가 추가한 원문 Markdown/text 문서 |
| Wiki page | LLM이 생성/갱신하는 Markdown 지식 문서 |
| Schema | LLM maintainer 운영 규칙 문서 |
| Index | `index.md`, content-oriented catalog |
| Log | `log.md`, chronological append-only timeline |
| Overview | `wiki/overview.md`, 전체 지식 지도와 핵심 synthesis |
| Claim | wiki page 안의 주장 단위 |
| Evidence | claim을 support/refute하는 근거 단위 |
| Locator | source 안의 사람이 이해 가능한 위치 |
| Draft | commit 전 LLM 변경 묶음 |
| Approve | draft change를 실제 wiki state에 반영하는 사용자 action |
| Stale evidence | evidence가 참조한 source revision/hash가 현재 source와 다른 상태 |

## 5. Data Model

### 5.1 `wiki_docs`

필수 필드:

- `id`
- `layer`
- `type`
- `path`
- `title`
- `source_uri`
- `mime_type`
- `output_format`
- `body_markdown`
- `body_text`
- `summary`
- `tags_json`
- `tags_text`
- `status`
- `immutable`
- `content_hash`
- `source_revision`
- `vector_hash`
- `vector_status`
- `revision`
- `created_at`
- `updated_at`

규칙:

- `path`는 unique다.
- raw source는 `layer = 'raw'`, `type = 'source'`, `immutable = 1`이다.
- raw replacement는 `UPDATE body_markdown`이 아니라 기존 row delete 후 같은 path의 새 row insert다.
- wiki page update는 revision을 증가시키고 `wiki_revisions`를 남긴다.
- active 문서만 기본 검색과 export 대상이다.

### 5.2 `wiki_docs_fts`

FTS5 table이다.

검색 대상:

- `title`
- `summary`
- `body_text`
- `tags_text`

Acceptance:

- create/update/delete 후 FTS 결과가 최신이어야 한다.
- BM25 실패 시 LIKE fallback은 허용하되 기본 경로는 FTS5다.

### 5.3 `wiki_links`

Markdown 내부 링크에서 계산한다.

규칙:

- `[[path]]`와 `[[path|label]]`을 지원한다.
- 저장 시 해당 문서의 outlinks를 재계산한다.
- backlinks는 `target_path`로 조회한다.
- broken link는 lint finding으로 기록한다.

### 5.4 `wiki_claims`

필수 필드:

- `doc_id`
- `claim_id`
- `claim_text`
- `claim_type`
- `confidence`
- `status`

규칙:

- `(doc_id, claim_id)`는 unique다.
- Markdown marker `[claim:<claim_id>]`와 동기화한다.
- strong claim은 evidence가 있거나 `unsupported` 상태여야 한다.

### 5.5 `wiki_evidence`

필수 필드:

- `doc_id`
- `claim_id`
- `evidence_id`
- `source_path`
- `source_revision`
- `source_hash`
- `locator`
- `quote_offset`
- `quote_length`
- `evidence_quote`

규칙:

- `(doc_id, claim_id, evidence_id)`는 unique다.
- stale 판정 기준은 `source_path`, `source_revision`, `source_hash`다.
- `source_doc_id`는 보조값이다.
- `quote_offset = -1`은 offset 계산 불가를 의미한다.

### 5.6 `wiki_draft_sets`, `wiki_draft_changes`

규칙:

- draft는 commit 전 변경 묶음이다.
- change는 `create`, `update`, `delete`, `noop` 중 하나다.
- 각 change는 `target_path`, `base_content_hash`, `draft_body_markdown`, `diff_markdown`을 가진다.
- approve 시 현재 target hash가 base hash와 다르면 conflict다.
- selected change만 commit한다.
- reject는 `wiki_docs`를 변경하지 않는다.

### 5.7 `wiki_assets`

규칙:

- Markdown image/attachment link를 metadata row로 저장한다.
- binary는 `data/wiki_assets/` 아래에 둘 수 있다.
- asset hash와 local path는 가능한 경우 저장한다.
- broken asset은 lint finding이다.

### 5.8 `wiki_events`, `wiki_revisions`, `wiki_lint_findings`

규칙:

- `wiki_events`는 구조화 timeline이다.
- `log.md`는 사람이 읽는 append-only timeline이다.
- `wiki_revisions`는 wiki page 변경 이력이다.
- `wiki_lint_findings`는 Health UI와 repair workflow의 입력이다.

### 5.9 `vector_sync_queue`

규칙:

- SQLite transaction 안에서는 queue만 기록한다.
- LanceDB upsert/delete는 commit 후 처리한다.
- 실패 시 attempts, last_error, vector_status를 남긴다.
- rebuild는 SQLite active docs 기준으로 가능해야 한다.

## 6. Page Types

| layer | type | path |
| --- | --- | --- |
| raw | source | `raw/<slug>.md` |
| wiki | overview | `wiki/overview.md` |
| wiki | source_summary | `wiki/sources/<slug>.md` |
| wiki | concept | `wiki/concepts/<slug>.md` |
| wiki | entity | `wiki/entities/<slug>.md` |
| wiki | synthesis | `wiki/syntheses/<slug>.md` |
| wiki | comparison | `wiki/comparisons/<slug>.md` |
| wiki | query | `wiki/queries/<slug>.md` |
| wiki | output | `wiki/outputs/<slug>.md` |
| schema | schema | `schema.md` |
| system | index | `index.md` |
| system | log | `log.md` |
| system | lint_report | `wiki/lint-report.md` |

## 7. Functional Requirements

### 7.1 Store

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-STORE-001 | 앱은 `llm_wiki.sqlite`를 생성해야 한다 | 빈 data root에서 `wiki:init` 후 DB 파일과 모든 table 존재 |
| FR-STORE-002 | seed 문서를 생성해야 한다 | `schema.md`, `index.md`, `log.md`, `wiki/overview.md` 존재 |
| FR-STORE-003 | 모든 write는 `wikiStore`를 통해야 한다 | renderer/service가 SQLite에 직접 쓰지 않음 |
| FR-STORE-004 | path unique를 보장해야 한다 | 중복 path create 실패 또는 명시 update만 허용 |
| FR-STORE-005 | chunk table을 만들지 않아야 한다 | schema에 chunk 저장 table 없음 |
| FR-STORE-006 | revision history를 남겨야 한다 | wiki update 후 `wiki_revisions` row 생성 |

### 7.2 Raw Source

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-RAW-001 | raw source는 raw layer로 저장한다 | `layer = raw`, `type = source`, `immutable = 1` |
| FR-RAW-002 | 긴 source는 저장하지 않고 split 필요 상태를 반환한다 | `split_required`, chunk row 없음 |
| FR-RAW-003 | split은 사용자 승인 후 저장한다 | part docs 생성, 자동 chunking 없음 |
| FR-RAW-004 | raw replacement는 row replacement다 | 기존 row delete 후 같은 path 새 row insert |
| FR-RAW-005 | replacement는 revision을 증가시킨다 | `source_revision = previous + 1` |
| FR-RAW-006 | replacement는 stale evidence 후보를 만든다 | revision/hash mismatch finding |
| FR-RAW-007 | asset metadata를 추적한다 | image/attachment link가 `wiki_assets`에 반영 |

### 7.3 Materialize

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-MAT-001 | materialize는 기존 wiki를 읽어야 한다 | raw, `index.md`, `wiki/overview.md`, related pages가 prompt/context에 포함 |
| FR-MAT-002 | materialize는 LLM 또는 fixture provider를 사용한다 | deterministic plumbing만으로 완료로 보지 않음 |
| FR-MAT-003 | LLM 응답은 구조화 JSON이어야 한다 | validation 실패 시 draft 생성 안 함 |
| FR-MAT-004 | materialize 직후 wiki state는 변하지 않아야 한다 | `wiki_docs` 불변, draft tables만 변경 |
| FR-MAT-005 | single source는 multiple page changes를 제안할 수 있어야 한다 | source_summary 외 concept/entity/synthesis/comparison/overview 후보 허용 |
| FR-MAT-006 | claims/evidence/links를 draft에 포함해야 한다 | approve 후 DB relation 생성 |

### 7.4 Draft/Diff/Approve

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-DRAFT-001 | draft는 여러 change를 포함한다 | `wiki_draft_changes` row 다수 허용 |
| FR-DRAFT-002 | change별 diff를 제공한다 | `diff_markdown` 존재 |
| FR-DRAFT-003 | selected approve를 지원한다 | selectedChangeIds 외 변경 없음 |
| FR-DRAFT-004 | reject는 wiki state를 바꾸지 않는다 | rejected 후 `wiki_docs` 불변 |
| FR-DRAFT-005 | conflict를 감지한다 | base hash mismatch 시 commit 거부 |
| FR-DRAFT-006 | approve 후 index/log가 갱신된다 | `index.md`, `log.md`, `wiki_events` 갱신 |

### 7.5 Search and Query

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-SEARCH-001 | BM25 검색을 제공한다 | FTS5 title/summary/body/tags 검색 |
| FR-SEARCH-002 | LanceDB semantic search를 제공한다 | disabled/failure 시 BM25 fallback |
| FR-SEARCH-003 | query는 index-first다 | `index.md` read가 context build 첫 단계 |
| FR-SEARCH-004 | wiki page를 raw보다 우선한다 | ranking layer bonus 또는 context ordering |
| FR-QUERY-001 | query answer는 LLM 또는 fixture provider가 생성한다 | 단순 검색 결과 나열은 최종 answer로 보지 않음 |
| FR-QUERY-002 | citations를 포함한다 | wiki/raw/source evidence citation 존재 |
| FR-QUERY-003 | 저장 답변은 draft/approve를 거친다 | approve 전 query page 없음 |

### 7.6 Lint

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-LINT-001 | broken link를 찾는다 | 없는 `[[path]]` finding |
| FR-LINT-002 | orphan page를 찾는다 | inbound 없는 wiki page finding |
| FR-LINT-003 | stale evidence를 찾는다 | source revision/hash mismatch finding |
| FR-LINT-004 | unsupported claim을 찾는다 | evidence 없는 strong claim finding |
| FR-LINT-005 | missing concept 후보를 만든다 | 반복 등장 concept 후보 |
| FR-LINT-006 | data gap/source suggestion을 기록한다 | 근거 부족 항목에 follow-up 제안 |
| FR-LINT-007 | vector drift를 찾는다 | SQLite/LanceDB hash mismatch finding |
| FR-LINT-008 | contradiction lint hook을 둔다 | LLM-assisted contradiction pass를 별도 실행 가능 |

### 7.7 Export

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-EXPORT-001 | active docs를 Markdown으로 export한다 | path 구조대로 `.md` 생성 |
| FR-EXPORT-002 | export는 단방향이다 | SQLite state 변경 없음 |
| FR-EXPORT-003 | export는 sync/restore가 아니다 | import/sync side effect 없음 |

### 7.8 UI

| ID | 요구사항 | Acceptance Criteria |
| --- | --- | --- |
| FR-UI-001 | Knowledge는 wiki workbench 탭을 제공한다 | Raw Sources, Overview, Wiki, Drafts, Schema, Index, Log, Graph, Health |
| FR-UI-002 | Raw Sources는 add/replace/split/ingest를 제공한다 | 각 action 접근 가능 |
| FR-UI-003 | Drafts는 diff approve/reject를 제공한다 | change별 선택 approve 가능 |
| FR-UI-004 | Wiki는 claims/evidence/locator/backlinks를 표시한다 | 선택 doc 우측 패널 |
| FR-UI-005 | Health는 lint/vector 상태를 표시한다 | stale evidence, unsupported claim, vector queue |
| FR-UI-006 | Query는 context preview와 save draft를 제공한다 | answer citations와 draft 저장 |

## 8. Workflow Specification

### 8.1 Init

1. data root 생성
2. SQLite schema 생성
3. seed docs 생성
4. FTS consistency 확인
5. vector queue 상태 반환

### 8.2 Add Raw Source

1. body length 검사
2. path 검증 또는 slug 생성
3. raw row insert
4. body_text/content_hash 계산
5. FTS insert
6. assets 추출
7. vector queue 기록
8. event 기록

길이 초과 시 저장하지 않고:

```json
{ "status": "split_required", "candidates": [] }
```

### 8.3 Replace Raw Source

1. path로 기존 raw 조회
2. next source revision 계산
3. 기존 raw row delete
4. 같은 path 새 raw row insert
5. FTS delete/insert
6. vector delete/upsert queue 기록
7. evidence stale 검사
8. event 기록

### 8.4 Create Materialize Draft

1. raw source 읽기
2. `index.md` 읽기
3. `wiki/overview.md` 읽기
4. related wiki page 검색
5. LLM 또는 fixture provider 호출
6. response JSON validation
7. body/claims/evidence/link diff 생성
8. draft 저장

성공 조건:

- `wiki_docs`는 변하지 않는다.
- `wiki_draft_sets`, `wiki_draft_changes`만 생성된다.

### 8.5 Approve Draft

1. draft status 확인
2. selected changes 확인
3. target content hash 확인
4. transaction 시작
5. docs/FTS/links/claims/evidence/revisions/events 갱신
6. index/log 갱신
7. vector queue 기록
8. transaction commit

### 8.6 Query

1. `index.md` 읽기
2. BM25 검색
3. semantic 검색 가능 시 병행
4. result merge/rerank
5. wiki context 구성
6. evidence 부족 시 raw fallback
7. LLM 또는 fixture provider answer 생성
8. citations 생성
9. 저장 요청 시 query draft 생성

### 8.7 Lint

1. deterministic lint 실행
2. optional LLM-assisted contradiction lint 실행
3. findings 저장
4. `wiki/lint-report.md` 갱신
5. `log.md` append

## 9. IPC Specification

IPC channel은 kebab-case를 사용하고 preload method는 camelCase를 사용한다.

| IPC channel | preload method | 설명 |
| --- | --- | --- |
| `wiki:init` | `wikiInit` | DB 초기화와 seed |
| `wiki:stats` | `wikiStats` | wiki 통계 |
| `wiki:list-docs` | `wikiListDocs` | doc 목록 |
| `wiki:get-doc` | `wikiGetDoc` | doc 상세 |
| `wiki:create-doc` | `wikiCreateDoc` | wiki doc 생성 |
| `wiki:update-doc` | `wikiUpdateDoc` | wiki/schema doc 수정 |
| `wiki:delete-doc` | `wikiDeleteDoc` | delete/archive |
| `wiki:add-raw-source` | `wikiAddRawSource` | raw source 추가 |
| `wiki:replace-raw-source` | `wikiReplaceRawSource` | raw replacement |
| `wiki:suggest-split` | `wikiSuggestSplit` | split 후보 |
| `wiki:create-materialize-draft` | `wikiCreateMaterializeDraft` | materialize draft 생성 |
| `wiki:list-drafts` | `wikiListDrafts` | draft 목록 |
| `wiki:get-draft` | `wikiGetDraft` | draft 상세 |
| `wiki:approve-draft` | `wikiApproveDraft` | draft commit |
| `wiki:reject-draft` | `wikiRejectDraft` | draft reject |
| `wiki:search` | `wikiSearch` | BM25/semantic search |
| `wiki:related` | `wikiRelated` | related docs |
| `wiki:query` | `wikiQuery` | wiki-first query |
| `wiki:lint` | `wikiLint` | lint 실행 |
| `wiki:export-markdown` | `wikiExportMarkdown` | 단방향 export |
| `wiki:retry-vector-sync` | `wikiRetryVectorSync` | vector retry |
| `wiki:rebuild-vector-index` | `wikiRebuildVectorIndex` | vector rebuild |

## 10. Non-Functional Requirements

| ID | 요구사항 | 기준 |
| --- | --- | --- |
| NFR-001 | 로컬 우선 | SQLite와 LanceDB는 local data root 사용 |
| NFR-002 | 보안 | provider key/token을 DB/log/draft에 저장하지 않음 |
| NFR-003 | 안정성 | SQLite write와 LanceDB write는 outbox로 분리 |
| NFR-004 | 복구성 | vector index는 SQLite에서 재생성 가능 |
| NFR-005 | 테스트성 | 필수 smoke는 외부 LLM 없이 fixture/deterministic 경로로 통과 |
| NFR-006 | 투명성 | LLM 변경은 diff와 citations로 검토 가능 |
| NFR-007 | 성능 | 1,000 docs BM25 search 300ms 목표 |

## 11. Acceptance Test Mapping

| 기능 | Smoke |
| --- | --- |
| Replacement guard | `scripts/smoke-wiki-replacement-plan.js` |
| Store/schema/seed | `scripts/smoke-wiki-store.js` |
| Vector sync | `scripts/smoke-wiki-vector-sync.js` |
| Assets | `scripts/smoke-wiki-assets.js` |
| Raw ingest/replace/split | `scripts/smoke-wiki-raw-ingest.js` |
| Materialize draft | `scripts/smoke-wiki-materialize.js` |
| Query | `scripts/smoke-wiki-query.js` |
| Lint | `scripts/smoke-wiki-lint.js` |
| Export | `scripts/smoke-wiki-export.js` |
| UI | `scripts/smoke-knowledge-wiki-ui.js` |

## 12. Done Definition

MVP 완료 조건:

- `llm_wiki.md`, `llm_wiki_tdd.md`, `llm_wiki_spec.md`의 금지 사항을 위반하지 않는다.
- 필수 smoke가 통과한다.
- Materialize/query는 LLM 또는 fixture provider 기반 구조화 응답을 검증한다.
- Knowledge UI에서 source 추가부터 draft approve, query draft 저장, lint 확인까지 연결된다.
- raw source replacement가 direct update 없이 동작한다.
- claim/evidence/source_revision/source_hash 기반 stale 판정이 동작한다.
- LanceDB 장애 시 BM25 fallback이 동작한다.
- export는 단방향 Markdown dump로만 동작한다.
- 기존 KB 자동 migration이나 compatibility wrapper가 없다.

## 13. Open Questions

- `deleteWikiDoc` 기본 동작을 hard delete로 유지할지 archive로 바꿀지
- `wiki_lint_findings.status = ignored`를 MVP에 포함할지
- materialize prompt fixture를 source type별로 얼마나 세분화할지
- LLM-assisted contradiction lint를 별도 smoke로 둘지
- chart/canvas output을 Markdown spec만 저장할지 asset 생성까지 할지
