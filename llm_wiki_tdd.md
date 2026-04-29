# LLM Wiki TDD Plan

문서 기준일: `2026-04-27`

기초 문서:

- `llm_wiki.md`
- `llm_wiki_spec.md`
- Karpathy `llm-wiki.md`: <https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>

## 1. 목적

이 문서는 SQLite/LanceDB 기반 LLM Wiki를 test driven development 방식으로 구현하기 위한 테스트 순서와 완료 기준을 정의한다.

테스트가 고정해야 하는 핵심은 다음이다.

- 이 기능은 chunk 기반 RAG가 아니다.
- raw source는 immutable이고 replacement로만 바뀐다.
- LLM은 기존 wiki를 읽고 multi-page draft를 만든다.
- approve 전에는 LLM 변경이 `wiki_docs`에 commit되지 않는다.
- query는 `index.md`를 먼저 읽고 wiki page를 raw보다 우선한다.
- LanceDB는 source of truth가 아니라 derived doc-level index다.

## 2. 테스트 원칙

- smoke script는 실패 시 non-zero exit code와 `SMOKE FAIL:` 메시지를 출력한다.
- 필수 smoke는 외부 LLM 없이 통과해야 한다.
- LLM이 필요한 materialize/query는 fixture provider 또는 fixture JSON으로 검증한다.
- 실제 provider end-to-end는 optional smoke로 분리한다.
- no chunking invariant는 여러 phase에서 반복 검증한다.
- renderer는 SQLite에 직접 접근하지 않고 IPC만 사용한다.

## 3. 테스트 계층

| 계층 | 대상 | 실행 방식 |
| --- | --- | --- |
| Unit | parser, slug, hash, body_text, link/claim/evidence extraction | Node script 또는 모듈 테스트 |
| Store integration | SQLite schema, FTS, revisions, drafts, transactions | `scripts/smoke-wiki-store.js` |
| Service integration | raw ingest, vector queue, materialize, query, lint, export | `scripts/smoke-wiki-*.js` |
| UI smoke | Knowledge tabs, draft approve, health display | `scripts/smoke-knowledge-wiki-ui.js` |
| Optional E2E | 실제 provider materialize/query | 별도 optional smoke |

## 4. 공통 하네스

각 smoke는 독립 data root를 사용한다.

```text
/tmp/local-rag-wiki-smoke-<name>/
  llm_wiki.sqlite
  wiki_assets/
  lancedb/
```

공통 helper:

```js
function assert(condition, message);
function tempDataRoot(name);
function openWikiDb(dataRoot);
function readDocByPath(db, path);
function listRows(db, table);
function sampleRawMarkdown(name);
```

Fixture provider 규칙:

- 네트워크를 사용하지 않는다.
- prompt/context를 검사할 수 있어야 한다.
- 응답은 고정 JSON이다.
- invalid fixture는 validation failure를 검증한다.
- materialize fixture는 source_summary 1개만이 아니라 concept/entity/synthesis/overview 후보를 포함해야 한다.

권장 fixture:

```text
scripts/fixtures/wiki/
  raw-transformer.md
  raw-transformer-revised.md
  raw-llm-wiki.md
  materialize-transformer-response.json
  query-transformer-response.json
  contradiction-lint-response.json
  invalid-materialize-response.json
```

## 5. Red-Green-Refactor 순서

### Phase 0: Replacement Guard

목표: 새 LLM Wiki가 기존 chunk KB 위에 compatibility wrapper로 얹히지 않는다는 전제를 고정한다.

테스트:

```text
scripts/smoke-wiki-replacement-plan.js
```

Red:

- `wiki:*` IPC가 없으면 실패한다.
- `doc_chunks`, `doc_parents`, chunk vector table 생성 코드가 새 wiki 경로에 있으면 실패한다.
- Knowledge UI에 legacy docs/code 탭이 노출되면 실패한다.

Green:

- wiki IPC channel과 preload method가 존재한다.
- `wikiStore`가 legacy KB module에 의존하지 않는다.
- vector store에 `chunk_id`가 없다.
- Knowledge UI에 Raw Sources, Overview, Wiki, Drafts, Schema, Index, Log, Graph, Health가 있다.

Refactor:

- legacy 코드는 단계적으로 제거하되 새 wiki path에서 import하지 않는다.

### Phase 1: SQLite Store

목표: SQLite source of truth와 seed를 만든다.

테스트:

```text
scripts/smoke-wiki-store.js
```

Red:

- 빈 data root에서 DB/table/seed가 없으면 실패한다.
- chunk 관련 table이 있으면 실패한다.
- claim/evidence marker가 row로 반영되지 않으면 실패한다.
- draft 생성이 `wiki_docs`를 변경하면 실패한다.

Green:

- `wiki_docs`, `wiki_docs_fts`, `wiki_links`, `wiki_claims`, `wiki_evidence`, `wiki_assets`, `wiki_events`, `wiki_revisions`, `wiki_draft_sets`, `wiki_draft_changes`, `wiki_lint_findings`, `vector_sync_queue`가 생성된다.
- `schema.md`, `index.md`, `log.md`, `wiki/overview.md`가 seed 된다.
- create/update/delete가 FTS, links, revisions, events를 갱신한다.
- draft 생성은 `wiki_docs`를 변경하지 않는다.

Refactor:

- parser와 hash/slug helper를 pure function으로 분리한다.

### Phase 2: LanceDB Doc-Level Sync

목표: LanceDB를 doc-level derived index로 고정한다.

테스트:

```text
scripts/smoke-wiki-vector-sync.js
```

Red:

- chunk-level vector row가 있으면 실패한다.
- SQLite write 실패와 LanceDB failure가 같은 transaction처럼 묶이면 실패한다.

Green:

- SQLite commit 후 `vector_sync_queue`가 생성된다.
- hash가 같으면 upsert를 skip한다.
- LanceDB 실패 시 queue와 status가 남고 BM25 fallback이 가능하다.
- rebuild는 SQLite active docs 기준으로 동작한다.

Refactor:

- vector text 생성과 vector hash 계산을 pure function으로 유지한다.

### Phase 3: Raw Source Ingest

목표: raw source와 no chunking invariant를 검증한다.

테스트:

```text
scripts/smoke-wiki-raw-ingest.js
scripts/smoke-wiki-assets.js
```

Red:

- 긴 source를 자동 chunk로 저장하면 실패한다.
- raw source direct update가 있으면 실패한다.
- image link가 있는데 `wiki_assets`가 비어 있으면 실패한다.

Green:

- 제한 이하 source는 `layer = raw`, `type = source`, `immutable = 1`, `source_revision = 1`로 저장된다.
- 제한 초과 source는 `split_required`를 반환하고 저장하지 않는다.
- split 승인 시 raw part docs만 생성된다.
- replacement는 기존 row delete 후 같은 path 새 row insert다.
- source revision이 증가한다.
- 기존 evidence는 stale 후보가 된다.
- Markdown image/attachment link는 `wiki_assets` metadata로 등록된다.

Refactor:

- split suggestion은 heading 기반 후보만 만들고 저장은 사용자 승인 후 한다.

### Phase 4: LLM Materialize Draft

목표: Karpathy식 ingest를 고정한다. LLM은 raw source만 요약하지 않고 기존 wiki를 읽고 여러 page 변경 draft를 만든다.

테스트:

```text
scripts/smoke-wiki-materialize.js
```

Red:

- materialize 직후 `wiki_docs`가 변경되면 실패한다.
- prompt/context에 `index.md`, `wiki/overview.md`, related wiki page가 없으면 실패한다.
- source_summary 하나만 생성하고 concept/entity/synthesis/overview 후보가 전혀 없으면 실패한다.
- invalid LLM JSON이 draft로 저장되면 실패한다.

Green:

- fixture response로 `wiki_draft_sets`와 `wiki_draft_changes`가 생성된다.
- draft에는 source_summary와 하나 이상의 concept/entity/synthesis/comparison/overview 후보가 포함될 수 있다.
- 각 change는 `base_content_hash`, `diff_markdown`, `draft_claims_json`, `draft_evidence_json`을 가진다.
- approve한 change만 `wiki_docs`, `wiki_claims`, `wiki_evidence`, `wiki_links`에 반영된다.
- approve 후 `index.md`, `log.md`, `wiki_events`, FTS, vector queue가 갱신된다.
- reject한 draft는 `wiki_docs`를 변경하지 않는다.

Refactor:

- LLM response validation은 commit path 전에 끝낸다.
- deterministic fallback은 smoke helper로 남기되 product materialize의 대체물로 취급하지 않는다.

### Phase 5: Wiki Query

목표: query가 wiki-first로 동작하고 가치 있는 답변을 draft로 누적한다.

테스트:

```text
scripts/smoke-wiki-query.js
```

Red:

- query가 `index.md`를 읽기 전에 raw source부터 읽으면 실패한다.
- answer가 단순 검색 결과 나열이면 실패한다.
- saveMode가 draft/manual인데 바로 `wiki/queries` page를 만들면 실패한다.

Green:

- context build는 `index.md` read로 시작한다.
- BM25와 semantic 결과가 merge된다.
- wiki evidence가 부족한 경우에만 raw fallback을 사용한다.
- fixture provider answer에 citations가 포함된다.
- 저장 요청 시 query page draft가 생성된다.
- approve 후에만 `wiki/queries/<slug>.md`가 생성된다.

Refactor:

- rank merge, context builder, answer generator, query draft writer를 분리한다.

### Phase 6: Lint

목표: wiki 건강 상태를 deterministic하게 검사하고 LLM-assisted contradiction lint 확장 지점을 둔다.

테스트:

```text
scripts/smoke-wiki-lint.js
```

Red:

- broken link를 놓치면 실패한다.
- source replacement 후 stale evidence를 놓치면 실패한다.
- unsupported claim을 놓치면 실패한다.
- data gap/source suggestion이 생성되지 않으면 실패한다.

Green:

- broken link, orphan, stale evidence, unsupported claim, duplicate concept, missing concept, data gap, source suggestion, vector drift finding이 생성된다.
- `wiki_lint_findings`와 `wiki/lint-report.md`가 갱신된다.
- `log.md`에 lint entry가 추가된다.
- LLM-assisted contradiction lint는 fixture로 별도 검증 가능하다.

Refactor:

- deterministic lint와 LLM-assisted lint를 분리한다.

### Phase 7: UI Smoke

목표: Knowledge 화면이 LLM Wiki workbench 역할을 한다.

테스트:

```text
scripts/smoke-knowledge-wiki-ui.js
```

Red:

- 9개 wiki 탭이 없으면 실패한다.
- draft diff approve/reject action이 없으면 실패한다.
- claims/evidence/locator 표시가 없으면 실패한다.
- Health에서 stale/vector 상태를 볼 수 없으면 실패한다.

Green:

- Raw source 추가와 split_required 상태가 표시된다.
- Drafts에서 change별 diff와 approve/reject가 가능하다.
- Wiki page에서 claims/evidence/locator/backlinks가 보인다.
- Overview는 단독 탭에서 열린다.
- Health는 lint findings와 vector queue를 표시한다.

Refactor:

- UI state는 selected doc, selected draft, active tab 중심으로 단순화한다.

### Phase 8: Markdown Export

목표: export가 단방향 dump임을 검증한다.

테스트:

```text
scripts/smoke-wiki-export.js
```

Red:

- export가 SQLite state를 변경하면 실패한다.
- export 결과를 다시 import/sync하려는 동작이 있으면 실패한다.

Green:

- active docs가 path 구조대로 `.md` 파일로 생성된다.
- export summary에 file count와 target dir이 포함된다.
- `wiki_events` row count는 export 전후 동일하다.

Refactor:

- export service는 write path와 분리한다.

## 6. 상세 테스트 케이스

### 6.1 Store

| ID | Given | When | Then |
| --- | --- | --- | --- |
| STORE-001 | 빈 data root | `wiki:init` | 모든 wiki table 생성 |
| STORE-002 | 빈 data root | `wiki:init` | seed docs 생성 |
| STORE-003 | body에 `[[wiki/concepts/a.md]]` | create doc | `wiki_links` row 생성 |
| STORE-004 | body에 `[claim:claim-001]` | create doc | `wiki_claims` row 생성 |
| STORE-005 | evidence marker와 source path | create doc | `wiki_evidence` row 생성 |
| STORE-006 | draft 생성 input | create draft | `wiki_docs` row count 불변 |
| STORE-007 | update doc | commit | `wiki_revisions` 증가 |

### 6.2 Raw Source

| ID | Given | When | Then |
| --- | --- | --- | --- |
| RAW-001 | 짧은 Markdown | add raw | raw doc와 FTS row 생성 |
| RAW-002 | `maxRawSourceChars` 초과 | add raw | `split_required`, 저장 없음 |
| RAW-003 | split 후보 승인 | save split | raw part docs만 생성 |
| RAW-004 | 기존 raw path | replace raw | 기존 row 삭제, 새 row insert, revision 증가 |
| RAW-005 | replacement 전 evidence | replace raw 후 lint | stale evidence finding |

### 6.3 Materialize

| ID | Given | When | Then |
| --- | --- | --- | --- |
| MAT-001 | raw와 기존 wiki pages | create materialize draft | prompt/context에 index, overview, related pages 포함 |
| MAT-002 | fixture response | create draft | multiple draft changes 생성 |
| MAT-003 | invalid fixture response | create draft | draft 생성 실패 |
| MAT-004 | pending draft | approve selected | 선택 change만 commit |
| MAT-005 | target hash 변경 | approve | conflict 상태 |
| MAT-006 | rejected draft | reject | `wiki_docs` 불변 |

### 6.4 Query

| ID | Given | When | Then |
| --- | --- | --- | --- |
| QUERY-001 | index와 wiki pages | query | index-first context 기록 |
| QUERY-002 | semantic disabled | query | BM25 fallback 성공 |
| QUERY-003 | fixture answer | query | citations 포함 |
| QUERY-004 | answer save draft | query | query page draft 생성, commit 없음 |
| QUERY-005 | approved query draft | approve | `wiki/queries/<slug>.md` 생성 |

### 6.5 Lint

| ID | Given | When | Then |
| --- | --- | --- | --- |
| LINT-001 | 없는 path 링크 | lint | broken link finding |
| LINT-002 | inbound 없는 concept | lint | orphan finding |
| LINT-003 | evidence 없는 claim | lint | unsupported claim finding |
| LINT-004 | source revision mismatch | lint | stale evidence finding |
| LINT-005 | repeated term | lint | missing concept 후보 |
| LINT-006 | unsupported claim | lint | data gap/source suggestion |
| LINT-007 | vector hash mismatch | lint | vector drift finding |

### 6.6 UI

| ID | Given | When | Then |
| --- | --- | --- | --- |
| UI-001 | app start | Knowledge open | 9개 탭 표시 |
| UI-002 | pending draft | Drafts open | diff와 approve/reject 표시 |
| UI-003 | wiki doc selected | Wiki open | claims/evidence/backlinks 표시 |
| UI-004 | vector failure | Health open | retry action 표시 |
| UI-005 | long source paste | Raw Sources | split_required와 split suggestion 표시 |

## 7. 필수 Smoke

MVP 필수:

```bash
npm run smoke:wiki-replacement-plan
npm run smoke:wiki-store
npm run smoke:wiki-vector-sync
npm run smoke:wiki-assets
npm run smoke:wiki-raw-ingest
npm run smoke:wiki-materialize
npm run smoke:wiki-query
npm run smoke:wiki-lint
npm run smoke:wiki-export
npm run smoke:knowledge-wiki-ui
```

Optional:

```bash
npm run smoke:wiki-provider-e2e
npm run smoke:wiki-contradiction-llm
```

## 8. 금지 사항

- chunk table 추가 금지
- chunk vector 추가 금지
- 기존 KB 자동 migration 금지
- raw source direct update 금지
- approve 전 LLM draft commit 금지
- export 결과를 SQLite와 동기화 금지
- renderer에서 SQLite 직접 접근 금지
- provider secret을 DB/log/draft에 저장 금지

## 9. Refactor 체크리스트

각 phase의 green 이후 확인한다.

- 테스트 이름이 동작을 설명하는가
- 실패 메시지가 원인을 바로 보여주는가
- fixture가 구현 세부사항에 과도하게 묶이지 않았는가
- store transaction 경계가 명확한가
- LLM fixture provider와 deterministic fallback이 분리되어 있는가
- no chunking invariant가 계속 검증되는가
- materialize/query가 Karpathy식 compounding wiki 요구를 검증하는가
