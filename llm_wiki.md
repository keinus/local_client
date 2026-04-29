# LLM Wiki SQLite/LanceDB Design

문서 기준일: `2026-04-27`

기준 원문: Andrej Karpathy, `llm-wiki.md`

원문 URL: <https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>

## 1. 목적

이 문서는 Karpathy가 제안한 LLM Wiki 패턴을 이 Electron 앱에 맞게 구현하기 위한 설계 문서다. 저장소 구현은 Markdown 파일 디렉터리가 아니라 SQLite를 source of truth로 사용하고, LanceDB는 SQLite 문서에서 재생성 가능한 semantic index로 사용한다.

핵심 해석은 다음과 같다.

- LLM Wiki는 일반 RAG가 아니다.
- raw source를 질문 때마다 다시 조합하는 방식이 아니라, LLM이 지속적으로 갱신하는 중간 지식 계층을 둔다.
- 그 중간 계층은 사람이 읽을 수 있는 Markdown wiki page의 집합이다.
- 사용자는 source를 큐레이션하고, 질문하고, 큰 변경을 승인한다.
- LLM은 요약, cross-reference, entity/concept page 갱신, contradiction 후보 기록, index/log 유지보수를 맡는다.
- wiki는 매 ingest와 query를 통해 누적되는 compounding artifact여야 한다.

이 프로젝트에서 Markdown 파일은 기본 저장소가 아니다. SQLite row 하나가 논리적인 Markdown 문서 하나다. Markdown export는 Obsidian이나 백업 확인을 위한 단방향 덤프일 뿐, SQLite와 다시 동기화되는 저장소가 아니다.

## 2. 설계 원칙

### 2.1 Karpathy 패턴에서 반드시 지킬 것

| 원칙 | 이 프로젝트의 구현 |
| --- | --- |
| Raw sources는 immutable source of truth | `wiki_docs.layer = 'raw'`, `immutable = 1`, 편집은 replacement |
| Wiki는 LLM-maintained Markdown layer | `wiki_docs.layer = 'wiki'`, type별 page |
| Schema는 LLM 운영 규칙 | `schema.md`를 SQLite seed 문서로 저장 |
| Ingest는 단순 색인이 아님 | LLM이 기존 wiki를 읽고 통합 draft 생성 |
| Query는 wiki-first | `index.md`를 먼저 읽고 wiki page 우선 context 구성 |
| 좋은 query 결과는 보존 | `wiki/queries/<slug>.md` draft로 저장 후 approve |
| Lint는 건강 점검 | broken link, stale evidence, contradiction, orphan, data gap 검사 |
| Index/log는 특수 문서 | `index.md`, `log.md`를 system 문서로 유지 |
| Human-in-the-loop | LLM 변경은 draft/diff/approve 후 commit |

### 2.2 이 앱에서 추가로 지킬 것

- SQLite가 source of truth다.
- LanceDB는 derived semantic index이며 장애가 있어도 wiki write/query는 BM25 fallback으로 동작한다.
- 자동 chunk table과 chunk vector는 만들지 않는다.
- 긴 source는 사용자가 승인한 의미 단위 분할로 처리한다.
- 모든 SQLite write는 `wikiStore`를 통한다.
- provider key/token은 DB, log, draft에 저장하지 않는다.
- export 결과는 sync/restore 기능이 아니다.

## 3. 레이어 모델

Karpathy의 세 레이어를 SQLite row 모델로 보존한다.

| Karpathy layer | SQLite 표현 | 설명 |
| --- | --- | --- |
| Raw sources | `wiki_docs.layer = 'raw'` | 사용자가 추가한 원문 Markdown/text, LLM은 수정 금지 |
| Wiki | `wiki_docs.layer = 'wiki'` | LLM이 생성하고 유지하는 Markdown 지식 page |
| Schema | `wiki_docs.layer = 'schema'` | LLM maintainer의 운영 규칙 |

보조 system 문서도 `wiki_docs`에 저장한다.

| 문서 | SQLite 표현 | 역할 |
| --- | --- | --- |
| `index.md` | `layer = 'system'`, `type = 'index'` | page catalog, query의 첫 진입점 |
| `log.md` | `layer = 'system'`, `type = 'log'` | ingest/query/lint timeline |
| `wiki/lint-report.md` | `layer = 'system'`, `type = 'lint_report'` | Health report |

## 4. 저장 구조

런타임 데이터 루트:

```text
data/
  llm_wiki.sqlite
  wiki_assets/
  lancedb/
    wiki_vectors/
```

SQLite:

- `wiki_docs`: raw/source/wiki/schema/system Markdown 문서
- `wiki_docs_fts`: FTS5 BM25 검색 인덱스
- `wiki_links`: `[[path]]` 링크와 backlinks
- `wiki_claims`: page 안의 claim marker
- `wiki_evidence`: claim과 raw/wiki source 근거
- `wiki_assets`: Markdown image/attachment metadata
- `wiki_events`: 구조화 이벤트 로그
- `wiki_revisions`: wiki page 변경 이력
- `wiki_draft_sets`, `wiki_draft_changes`: LLM 제안 변경
- `wiki_lint_findings`: Health findings
- `vector_sync_queue`: LanceDB outbox

LanceDB:

- table: `wiki_docs`
- row 단위: `wiki_docs.id`
- 목적: semantic related-search와 rerank 후보 보조
- 금지: chunk 단위 vector

## 5. Path와 문서 타입

논리 path는 Markdown 파일 경로처럼 보이지만 실제 저장 위치는 SQLite다.

| type | path 예 |
| --- | --- |
| raw source | `raw/attention-is-all-you-need.md` |
| overview | `wiki/overview.md` |
| source summary | `wiki/sources/attention-is-all-you-need.md` |
| concept | `wiki/concepts/transformer.md` |
| entity | `wiki/entities/openai.md` |
| synthesis | `wiki/syntheses/local-rag-design.md` |
| comparison | `wiki/comparisons/sqlite-vs-markdown-files.md` |
| query | `wiki/queries/how-should-indexing-work.md` |
| output | `wiki/outputs/transformer-comparison-table.md` |
| schema | `schema.md` |
| index | `index.md` |
| log | `log.md` |

`layer`와 `type`은 분리한다. 예를 들어 `wiki/overview.md`는 `layer = 'wiki'`, `type = 'overview'`다.

## 6. No Chunking 원칙

이 시스템은 chunk 기반 RAG를 대체한다. 검색과 저장의 기본 단위는 chunk가 아니라 Markdown page다.

| 항목 | 정책 |
| --- | --- |
| 저장 단위 | Markdown 문서 1개 = `wiki_docs` row 1개 |
| 검색 단위 | `wiki_docs` row |
| vector 단위 | `wiki_docs.id` |
| 긴 source 처리 | 저장 전 `split_required` 반환 |
| 분할 기준 | heading 기반 후보 + 사용자 승인 |
| citation 위치 | `locator`, `quote_offset`, `quote_length`, `evidence_quote` |

자동 chunk table, parent/child chunk 구조, chunk vector는 만들지 않는다. source가 너무 길면 앱은 저장하지 않고 분할 후보를 보여준다. 사용자가 승인한 part만 별도 raw source로 저장한다.

## 7. Markdown 규약

Wiki page는 사람이 읽을 수 있어야 하며, 구조화 정보는 marker로 남긴다.

```markdown
# Transformer

## Summary

Transformer is an attention-based sequence model architecture.

## Key Claims

- [claim:claim-001] Attention can replace recurrent sequence processing.

## Evidence

- [evidence:ev-001] supports claim-001: [[raw/attention-is-all-you-need.md|Attention Is All You Need]], locator="Abstract", quote_offset=128, quote_length=96.

## Related

- [[wiki/concepts/attention.md]]
- [[wiki/overview.md]]
```

규칙:

- 내부 링크는 `[[path]]` 또는 `[[path|label]]`을 우선한다.
- strong claim은 evidence가 있거나 `unsupported` 상태여야 한다.
- evidence는 source path, source revision, source hash를 저장한다.
- raw source replacement 후 evidence revision/hash가 현재 raw와 다르면 stale이다.
- 근거가 부족한 내용은 `Unsupported / Needs source`로 남긴다.

## 8. Seed 문서

초기화는 다음 문서를 반드시 만든다.

```text
schema.md
index.md
log.md
wiki/overview.md
```

`schema.md` 최소 내용:

- role split: human은 source/query/approval, LLM은 wiki maintenance
- path conventions
- ingest workflow
- query workflow
- lint workflow
- claim/evidence/citation 규칙
- page 생성 남발 방지 규칙

`wiki/overview.md` 권장 섹션:

- `## Current Map`
- `## Main Syntheses`
- `## Important Entities`
- `## Open Questions`
- `## Recent Changes`

`index.md`는 content-oriented catalog다. query는 index를 먼저 읽고 관련 page를 고른다.

`log.md`는 chronological append-only timeline이다. heading prefix는 파싱 가능해야 한다.

```markdown
## [2026-04-27] ingest | Source Title
```

## 9. Ingest workflow

Karpathy 패턴에서 가장 중요한 workflow다. 새 raw source를 단순히 색인하지 않고 기존 wiki에 통합한다.

```text
사용자 raw source 추가
  -> raw source 저장 또는 split_required
  -> index.md, wiki/overview.md 읽기
  -> 관련 wiki page 검색
  -> LLM이 raw source와 관련 wiki page를 함께 읽음
  -> source_summary/concept/entity/synthesis/comparison/overview 변경 후보 생성
  -> claim/evidence/link 포함 구조화 JSON 검증
  -> draft/diff 생성
  -> 사용자가 approve/reject
  -> 승인된 변경만 wiki_docs에 commit
  -> index.md rebuild
  -> log.md append
  -> vector sync queue 기록
```

Materialize draft는 반드시 기존 wiki를 고려한다. 단순 첫 문장 요약이나 source_summary 1개 생성만으로는 Karpathy의 LLM Wiki에 충분하지 않다.

LLM materialize 응답은 구조화 JSON이어야 한다. 앱은 JSON validation 후 Markdown과 DB row로 변환한다. 외부 LLM 없이 검증하는 smoke는 fixture provider를 사용한다.

## 10. Query workflow

Query도 wiki-first다.

```text
사용자 질문
  -> index.md 읽기
  -> BM25 검색
  -> LanceDB semantic 검색 가능 시 병행
  -> 결과 merge/rerank
  -> wiki page 우선 context 구성
  -> evidence 부족 시 raw source fallback
  -> LLM answer 생성
  -> citations 포함
  -> 저장 가치가 있으면 query page draft 생성
  -> approve 후 wiki/queries/<slug>.md commit
```

답변 저장은 자동 commit하지 않는다. Query를 통해 발견한 비교, 분석, 연결은 draft로 남기고 승인 후 wiki에 누적한다.

## 11. Lint workflow

Lint는 wiki가 커질수록 유지보수 비용을 줄이기 위한 Health pass다.

검사 항목:

- broken link
- orphan page
- stale evidence
- unsupported claim
- contradiction 후보
- duplicate concept
- missing concept
- missing cross-reference
- data gap
- source suggestion
- vector drift
- broken asset

Deterministic lint는 외부 LLM 없이 동작해야 한다. Contradiction과 repair draft는 LLM-assisted lint로 확장할 수 있다.

## 12. LanceDB sync

SQLite와 LanceDB는 같은 transaction으로 묶지 않는다.

```text
SQLite transaction
  -> wiki_docs/FTS/links/claims/evidence/revisions/events 변경
  -> vector_sync_queue 기록
COMMIT
  -> LanceDB upsert/delete 시도
  -> 성공 시 vector_status = synced
  -> 실패 시 pending/failed + retry 가능
```

Vector input:

```text
title
summary
tags_text
body_text 앞부분 또는 retrieval summary
```

`vector_hash = sha256(model_id + '\n' + vector_text)`로 계산한다. hash가 같으면 upsert를 건너뛴다.

## 13. UI 원칙

Knowledge 화면은 파일 업로더가 아니라 LLM-maintained wiki workbench다.

필수 탭:

- Raw Sources
- Overview
- Wiki
- Drafts
- Schema
- Index
- Log
- Graph
- Health

핵심 UX:

- Raw source 추가/교체/분할/ingest
- Draft diff 확인과 change별 approve/reject
- Wiki page preview/editor
- claims/evidence/locator/backlinks 표시
- Overview 단독 탐색
- Health findings와 vector queue 표시
- Markdown export

LLM provider가 없어도 raw 저장, BM25 search, deterministic lint, export는 동작한다. Materialize와 query answer generation은 fixture provider 또는 실제 provider를 통해 검증한다.

## 14. 범위

MVP 포함:

- SQLite schema/seed
- raw add/replace/split_required
- no chunking
- FTS5 BM25
- LanceDB doc-level semantic index
- index-first materialize/query context
- LLM/fixture 기반 materialize draft
- draft/diff/approve
- claim/evidence/source revision 추적
- deterministic lint
- Markdown export
- Knowledge Wiki UI
- smoke test

MVP 제외:

- export 결과 재동기화
- export 기반 복구
- 기존 KB 자동 migration
- 자동 web search
- 자동 approve
- chunk table/vector
- graph 직접 편집

## 15. 완료 기준

이 설계가 완료됐다고 볼 수 있는 조건:

- raw source가 immutable/replacement 정책을 따른다.
- LLM materialize가 기존 wiki page를 읽고 multi-page draft를 만든다.
- approve 전에는 LLM 변경이 `wiki_docs`에 반영되지 않는다.
- query가 `index.md`를 먼저 읽고 wiki page를 raw source보다 우선한다.
- 저장된 query answer는 draft/approve를 거친다.
- claim/evidence/source_revision/source_hash로 stale 판정이 가능하다.
- lint가 data gap과 source suggestion을 기록한다.
- LanceDB 장애가 SQLite wiki를 망가뜨리지 않는다.
- export는 단방향 Markdown dump다.
