# PRD / Current Implementation Spec

- 기준 버전: `local-rag-electron 0.2.8`
- 문서 기준일: `2026-05-04`
- 분석 기준: 현재 저장소 코드와 smoke 스크립트
- 문서 목적: 제품 정의, 구현 범위, 검색 계약, 수용 기준을 현재형으로 정리한다.

## 1. 제품 정의

Local RAG Electron은 로컬 데스크톱 앱, 로컬 OpenAI 호환 Provider, LLM Wiki 기반 지식 관리 UI를 결합한 개인 작업 애플리케이션이다.

현재 제품의 핵심 가치는 다음과 같다.

- 외부 클라이언트와 Renderer가 함께 사용할 수 있는 로컬 OpenAI 호환 Provider 제공
- raw source와 Wiki page를 SQLite 기반 LLM Wiki로 관리
- Workspace 채팅에서 Wiki RAG 컨텍스트를 자동 주입
- Bulk query로 선택한 Wiki 문서를 순차 스캔하고 구조화 결과 생성
- 검색 결과 디버그를 UI와 IPC에서 확인 가능
- 설정, 시크릿, 히스토리, 로그, Wiki DB, 작업 산출물을 로컬 파일로 유지

## 2. 현재 목표와 비목표

### 2.1 목표

- 업스트림 모델 연결을 로컬 Provider 뒤로 통합한다.
- 기본 사용자 지식 흐름을 LLM Wiki 하나로 단순화한다.
- Wiki page 본문 Markdown까지 검색 대상으로 삼아 식별자와 특수문자 포함 문자열을 찾는다.
- BM25, 특수문자 보강용 trigram, vector 검색 결과를 병합한다.
- 사용자가 검색 실패 여부를 판단할 수 있도록 최근 RAG 검색 결과를 노출한다.
- 무거운 RAG, 분석, Bulk query 작업은 worker로 분리한다.
- Electron 보안 기본값을 유지한다.

### 2.2 비목표

- 멀티유저/원격 협업
- OpenAI Responses API
- Files API / Embeddings API 제공
- 영구 Job queue
- 세분화된 권한/역할 관리
- 기본 Workspace RAG에서 별도 문서 KB/코드 KB 사용
- FTS 전 exact SQL fallback 체인 재도입

## 3. 구현 스냅샷

현재 코드 기준 스냅샷:

- 앱 화면은 `Workspace`, `Knowledge`, `Operations`, `Admin` 네 개다.
- 채팅 요청은 항상 로컬 Provider를 거친다.
- Provider는 `GET /v1/models`, `POST /v1/chat/completions`만 제공한다.
- Workspace RAG는 LLM Wiki page만 기본 검색 대상으로 사용한다.
- Knowledge는 `Wiki`와 `Sources` 탭으로 구성된다.
- Admin은 연결, 기본 RAG 정책, 분석, 네트워크, 로그, Wiki system 문서를 관리한다.
- Operations는 job monitor, history snapshot, runtime status, raw diagnostics를 제공한다.
- Job 목록은 메모리 기반이며, Bulk query 결과 같은 산출물은 파일로 저장된다.

## 4. 사용자 시나리오

### 4.1 Workspace RAG 사용자

1. Admin에서 업스트림 Base URL, token, 모델을 설정한다.
2. Workspace에서 세션 프리셋과 Wiki Top-K를 고른다.
3. RAG를 켠 상태로 질문한다.
4. 답변이 이상하면 최근 RAG 검색 결과에서 terms, BM25 query, hit 목록을 확인한다.
5. 필요한 Wiki page가 hit에 없다면 Knowledge에서 Wiki 본문/태그/path를 보강한다.

### 4.2 Wiki 관리자

1. Sources에 raw source를 추가하거나 replace한다.
2. raw source에서 Wiki page를 직접 만들거나 LLM materialize를 실행한다.
3. Wiki 탭에서 page를 검토하고 category, sort order, tag, link를 정리한다.
4. `schema.md`와 `log.md`는 Admin의 Wiki System 영역에서 관리한다.

### 4.3 Bulk query 사용자

1. Workspace를 대량 조회 모드로 전환한다.
2. 출력 형식, 스캔 단위, 범위, 저장 방식을 선택한다.
3. 대상 Wiki 문서를 선택하거나 전체 문서를 대상으로 실행한다.
4. 결과를 미리보기로 확인하거나 파생 Wiki 문서로 저장한다.

### 4.4 운영 사용자

1. Operations에서 active/failed/completed job을 확인한다.
2. 필요한 경우 job ID로 취소한다.
3. history snapshot과 runtime status를 확인한다.
4. raw diagnostics로 jobs/config 상태를 점검한다.

## 5. 기능 요구사항

### 5.1 Local Provider

필수 동작:

- Bearer 인증
- 모델 목록 조회
- chat completions relay
- streaming/non-streaming 응답 처리
- RAG on/off metadata 반영
- Wiki Top-K metadata 반영
- rate limit
- 업스트림 미설정 시 mock response fallback
- provider key 로컬 생성과 secret 저장

제한:

- `n > 1` 미지원
- tool/function calling 오케스트레이션 미지원
- Responses API 미지원

### 5.2 Workspace

필수 동작:

- 일반 채팅과 bulk query 모드 전환
- 세션 단위 model, RAG, stream, Wiki Top-K 변경
- 세션 프리셋 `Balanced`, `Deep Wiki`, `Fast`
- 응답 중단
- 긴 히스토리의 payload 초과 시 자동 요약 후 재시도
- Markdown 응답 렌더링
- 최근 RAG 검색 결과 표시

RAG 디버그 표시 요구:

- query
- 추출 terms
- BM25 FTS query
- 최종 hit 목록
- path/title/source/score/summary

### 5.3 Knowledge

필수 동작:

- Wiki page 목록/상세 조회
- Wiki page 추가/수정/삭제
- Wiki page 검색, category/tag/source/sort 필터
- raw source 추가/replace/delete
- raw source에서 Wiki page 생성
- raw source materialize
- Wiki link 기반 탐색
- `index.md` 색인 페이지 유지

기본 정책:

- Workspace RAG는 raw source를 직접 주입하지 않는다.
- raw source는 Wiki page 생성을 위한 evidence/source layer다.
- 승인된 Wiki page가 채팅 RAG의 기본 검색 단위다.

### 5.4 Operations

필수 동작:

- job 목록 표시
- active/failed/completed 필터
- job 취소
- history snapshot 표시
- runtime status 표시
- raw diagnostics 표시

제약:

- job queue는 메모리 기반이다.
- 재시작 후 job 목록 내구성을 보장하지 않는다.

### 5.5 Admin

필수 동작:

- Provider host/port/request limit/rate limit 설정
- 업스트림 Base URL 저장
- 업스트림 token secret 저장
- 모델 카탈로그 새로고침과 기본 모델 저장
- 기본 RAG 정책 저장
- context budget과 source diversity 설정
- agentic analysis 설정
- logging 설정
- Wiki System의 `schema.md`, `log.md` 관리

## 6. Retrieval 요구사항

### 6.1 검색 입력 처리

검색은 입력 전체를 그대로 FTS에 던지지 않고 주요 keyword를 추출한다.

추출 대상:

- quoted phrase
- STIX-like ID
- UUID
- MITRE ATT&CK ID
- CVE ID
- 특수문자 포함 token
- 일반 영문/숫자/한글 단어

기본 최대 term 수는 `16`이며, stop word와 중복 term은 제거한다.

### 6.2 BM25 검색

`wiki_docs_fts`는 SQLite FTS5 `unicode61` tokenizer를 사용한다.

검색 컬럼:

- `title`
- `summary`
- `body_text`
- `body_markdown`
- `tags_text`

token character:

```text
_-.:/@#%+~$
```

요구사항:

- Markdown 원문인 `body_markdown`을 반드시 색인한다.
- STIX ID, UUID, ATT&CK ID, CVE 같은 식별자 검색을 보존한다.
- FTS query는 추출 term을 phrase로 감싸고 `OR`로 묶는다.
- BM25 결과는 active 문서만 반환한다.

### 6.3 Trigram 보조 검색

`wiki_docs_trigram_fts`는 `body_markdown`만 색인한다.

요구사항:

- 특수문자가 포함된 term이 있을 때 trigram query를 만든다.
- `unicode61 tokenchars`로 다루기 어려운 기호 조합을 보강한다.
- BM25 결과와 중복되는 문서는 병합한다.

### 6.4 Vector 검색

semantic search가 활성화되어 있으면 vector 검색을 병행한다.

요구사항:

- 원문 query를 그대로 vector 검색에 사용한다.
- vector 검색 실패는 BM25 검색 실패로 취급하지 않는다.
- debug 응답에 semantic hit 또는 오류를 남긴다.
- Wiki 문서 단위 vector sync 상태를 관리한다.

### 6.5 결과 병합

병합 정책:

- 문서 ID 기준으로 BM25/trigram/semantic hit을 합친다.
- source 목록은 `search_sources`에 누적한다.
- Wiki layer에 우선순위 보너스를 준다.
- 최종 hit은 `search_score` 기준으로 정렬한다.
- context 조립 단계에서 `finalContextChunkCount`, `reversePacking`, `sourceDiversityCap`, context budget을 적용한다.

명시적 비요구사항:

- FTS 전에 exact SQL 검색을 수행하지 않는다.
- 복잡한 fallback 루틴을 추가하지 않는다.

### 6.6 Debug 계약

`wiki:search`와 `searchWikiDocs`는 `debug: true`를 받으면 다음 구조를 반환한다.

```js
{
  hits,
  debug: {
    query,
    terms,
    bm25Query,
    trigramTerms,
    trigramQuery,
    bm25Hits,
    trigramHits,
    semanticHits,
    mergedHits
  }
}
```

이 계약은 검색 품질 디버깅의 기준이다.

## 7. 저장 계약

### 7.1 Config

파일:

- `data/app-config.json`

포함:

- provider
- rag
- upstream profile/model/base URL
- wiki
- logging

비포함:

- 업스트림 token

### 7.2 Secrets

폴더:

- `data/secrets`

포함:

- `provider_key.bin`
- `openwebui_token_<profile>.bin`
- local master key

### 7.3 History

파일:

- `data/chat-history.json`

포함:

- threads
- messages
- 마지막 활성 thread

### 7.4 Wiki

파일/폴더:

- `data/llm_wiki.sqlite`
- `data/wiki_assets/`
- `data/lancedb/wiki_vectors/`

핵심 테이블:

- `wiki_docs`
- `wiki_revisions`
- `wiki_assets`
- `wiki_links`
- `wiki_claims`
- `wiki_evidence`
- `wiki_docs_fts`
- `wiki_docs_trigram_fts`

FTS schema가 오래되었거나 row count가 맞지 않으면 시작 시 검색 테이블을 재생성하고 다시 채운다.

### 7.5 Bulk Query

폴더:

- `data/bulk_query/<jobId>/`

파일:

- `plan.json`
- `trace.jsonl`
- `units.jsonl`
- `result.json`
- `result.md`

## 8. 기본값

Provider:

- listen host: `127.0.0.1`
- port: `17373`
- request body max: `1048576`
- upstream timeout: `60000ms`
- rate limit rpm: `0`

RAG:

- enabled default: `true`
- total context chars: `24000`
- Wiki context chars: `14000`
- Wiki Top-K default: `8`
- final context chunk count: `12`
- reverse packing: `true`
- source diversity cap: `2`

Wiki:

- database file: `llm_wiki.sqlite`
- max raw source chars: `40000`
- max Wiki page chars: `40000`
- query max pages: `8`
- bm25 limit: `20`
- semantic limit: `20`
- semantic search enabled: `true`
- raw source edit mode: `replace_row`
- write query answers: `manual`
- vector sync mode: `after_commit`

## 9. 보안 요구사항

- Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`를 약화하지 않는다.
- Renderer는 preload bridge를 통해서만 main process와 통신한다.
- token은 config JSON에 저장하지 않는다.
- 임의 navigation과 새 창 열기를 제한한다.
- 허용된 외부 origin만 외부 브라우저로 연다.

## 10. 알려진 제약과 해석

- 기본 사용자 지식 흐름은 Wiki 중심이다.
- legacy 문서/코드 KB가 코드에 남아 있더라도 Workspace RAG의 기본 검색 대상은 아니다.
- raw source는 기본 채팅 RAG hit으로 쓰지 않는다.
- vector 검색은 optional이며 실패해도 BM25 검색은 동작한다.
- Job queue는 재시작 내구성이 없다.
- FTS tokenchars에 없는 모든 기호가 unicode61 BM25 token으로 보존되는 것은 아니며, 이를 보강하기 위해 trigram sidecar를 둔다.

## 11. 검증 기준

문서와 구현이 현재 기준으로 맞다고 보기 위한 최소 수용 기준:

- README, Manual, PRD가 `0.2.8`과 `2026-05-04` 기준으로 정렬되어 있어야 한다.
- 화면 구성이 `Workspace`, `Knowledge`, `Operations`, `Admin`으로 설명되어야 한다.
- Workspace 프리셋이 `Balanced`, `Deep Wiki`, `Fast`로 설명되어야 한다.
- RAG 검색 대상이 Wiki page 중심으로 설명되어야 한다.
- `body_markdown` BM25 색인과 trigram 보조 검색이 설명되어야 한다.
- `debug: true` 검색 결과 계약이 설명되어야 한다.
- exact SQL pre-search/fallback을 사용하지 않는다고 명시되어야 한다.

대표 검증 명령:

```bash
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-rag-worker
npm run smoke:wiki-vector-sync
npm run smoke:ipc-contract
npm run smoke:knowledge-wiki-ui
npm run smoke:all
```
