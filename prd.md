# PRD / Current Implementation Spec

- 기준 버전: `local-rag-electron 0.5.1`
- 문서 기준일: `2026-05-13`
- 분석 기준: 현재 저장소 코드와 smoke 스크립트
- 문서 목적: 제품 정의, 구현 범위, 검색/저장/Provider 계약, 수용 기준을 현재형으로 정리한다.

## 1. 제품 정의

Local RAG Electron은 로컬 데스크톱 앱, 로컬 OpenAI 호환 Provider, LLM Wiki 기반 지식 관리 UI를 결합한 개인 작업 애플리케이션이다. 사용자는 raw source를 Wiki page로 정리하고, Workspace에서 Wiki RAG 채팅이나 KB 답변 문서 생성을 실행한다.

현재 제품의 핵심 가치는 다음과 같다.

- 외부 클라이언트와 Renderer가 함께 사용할 수 있는 로컬 OpenAI 호환 Provider 제공
- raw source와 Wiki page를 SQLite 기반 LLM Wiki로 관리
- Markdown 폴더 가져오기와 IPC/script-level Wiki Markdown export 제공
- Workspace 채팅에서 Wiki RAG context와 citation 제공
- KB 생성으로 선택/전체 문서를 순차 스캔하고 단일 Wiki 답변 문서 생성
- Provider-level 읽기 전용 agentic tool loop 제공
- 모델별 OpenAI-compatible request transform과 capability profile 제공
- 설정, 시크릿, 히스토리, 로그, Wiki DB, vector store, 작업 산출물을 로컬 파일로 유지

## 2. 현재 목표와 비목표

### 2.1 목표

- 업스트림 모델 연결을 로컬 Provider 뒤로 통합한다.
- 기본 사용자 지식 흐름을 LLM Wiki 하나로 단순화한다.
- Workspace 채팅은 Wiki page를 대상으로 한 RAG를 기본 동작으로 제공한다.
- Wiki page 본문 Markdown까지 검색 대상으로 삼아 식별자와 특수문자 포함 문자열을 찾는다.
- BM25, 특수문자 보강용 trigram, 선택적 embedding vector 검색 결과를 병합한다.
- RAG context는 모델 context window와 설정된 char budget을 함께 고려해 조립한다.
- 긴 응답은 continuation protocol과 long-context synthesis로 잘림을 완화한다.
- 무거운 RAG, 분석, KB 생성, Markdown import 작업은 worker로 분리한다.
- Electron 보안 기본값을 유지한다.

### 2.2 비목표

- 멀티유저/원격 협업
- OpenAI Responses API
- Files API / Embeddings API 제공
- 영구 Job queue
- 세분화된 권한/역할 관리
- 기본 Workspace RAG에서 legacy 문서 KB/코드 KB 사용
- raw source를 기본 채팅 RAG context에 직접 주입
- FTS 전 exact SQL fallback 체인 재도입
- 외부 클라이언트가 임의 tool definition을 주입해 main process에서 실행하는 범용 tool 플랫폼

## 3. 구현 스냅샷

현재 코드 기준 스냅샷:

- 앱 화면은 `Workspace`, `Knowledge`, `Admin` 세 개다.
- Workspace에는 `대화`와 `KB 생성` 모드가 있다.
- Workspace 대화 요청은 항상 로컬 Provider를 거친다.
- Workspace 대화는 현재 `metadata.rag.enabled: true`를 보내고 `metadata.agentic.enabled`는 보내지 않는다.
- Provider는 `GET /v1/models`, `POST /v1/chat/completions`를 제공한다.
- Provider는 loopback 전용 `POST /v1/wiki/docs`, `POST /v1/wiki/query`도 제공한다.
- Knowledge는 `Wiki`와 `Sources` 탭, Markdown 폴더 가져오기 흐름을 제공한다.
- Admin은 연결, model catalog, 기본 RAG 정책, semantic embedding 설정/상태/rebuild, 분석, 네트워크, 로그, Wiki system 문서, job monitor, history/status/raw diagnostics를 관리한다.
- Job 목록은 메모리 기반이며, KB 생성/분석 같은 산출물은 파일로 저장된다.

## 4. 사용자 시나리오

### 4.1 Workspace RAG 사용자

1. Admin에서 업스트림 Base URL, token, 기본 모델을 설정한다.
2. Knowledge에서 raw source를 추가하거나 Markdown 폴더를 Wiki로 가져온다.
3. 필요하면 raw source를 LLM materialize로 Wiki page 초안으로 만든다.
4. Workspace에서 세션 프리셋과 Wiki Top-K를 고른다.
5. 질문을 보낸다.
6. 답변 citation을 눌러 근거 Wiki 문서를 확인한다.
7. 답변이 이상하면 `wiki:search` debug, RAG trace, Knowledge 검색 결과를 확인한다.

### 4.2 Wiki 관리자

1. Sources에 raw source를 추가하거나 replace한다.
2. raw source에서 Wiki page를 직접 만들거나 LLM materialize를 실행한다.
3. Markdown 폴더를 가져올 때 대상 Wiki path와 충돌 정책을 선택한다.
4. Wiki 탭에서 page/folder를 검토하고 category, sort order, tag, link를 정리한다.
5. `schema.md`와 `log.md`는 Admin의 Wiki System 영역에서 관리한다.
6. 화면 동선 밖의 IPC/script 작업이 필요하면 active Wiki 문서를 Markdown 폴더로 export한다.

### 4.3 KB 생성 사용자

1. Workspace를 KB 생성 모드로 전환한다.
2. 대상 레이어를 `Raw + Wiki`, `Raw`, `Wiki` 중 선택한다.
3. 실행 범위를 선택 문서 또는 전체 문서로 고른다.
4. 질의를 입력하고 작업을 실행한다.
5. 생성된 Markdown 결과를 확인한다.
6. 결과를 단일 Wiki 답변 문서로 저장한다.

### 4.4 운영 사용자

1. Admin에서 active/failed/completed job을 확인한다.
2. 필요한 경우 job ID로 취소한다.
3. history snapshot과 runtime status를 확인한다.
4. raw diagnostics로 jobs/config 상태를 점검한다.

### 4.5 외부 Provider 클라이언트

1. `data/secrets/provider_key.bin`의 Provider key를 로컬에서 확인한다.
2. `GET /v1/models`로 사용 가능한 모델을 조회한다.
3. `POST /v1/chat/completions`로 chat completion을 호출한다.
4. Wiki RAG가 필요하면 `metadata.rag.enabled`와 `metadata.rag.doc_top_k`를 보낸다.
5. 읽기 전용 agentic RAG가 필요하면 `metadata.agentic.enabled: true`를 명시한다.

## 5. 기능 요구사항

### 5.1 Local Provider

필수 동작:

- Bearer 인증
- 모델 목록 조회
- chat completions relay
- streaming/non-streaming 응답 처리
- request body size limit
- rate limit
- upstream timeout
- RAG metadata 반영
- Wiki Top-K metadata 반영
- compact RAG trace header와 history metadata 저장
- 업스트림 미설정 시 mock response fallback
- provider key 로컬 생성과 암호화 secret 저장
- upstream Base URL별 모델/채팅 URL 후보 구성

제한:

- `n > 1` 미지원
- Responses API 미지원
- Files API 미지원
- Embeddings API 미지원
- 외부 요청의 arbitrary tool execution 미지원

### 5.2 Provider Agentic Mode

필수 동작:

- `metadata.agentic.enabled: true`인 chat completion 요청에서만 실행
- 내부 read-only tool registry 사용
- streaming 요청에서는 tool 진행 이벤트를 SSE `agentic_event`로 전달
- 완료된 실행 trace를 `data/agentic-history.json`에 저장
- 모델별 tool call 전략에 따라 native tool call 또는 JSON fallback 적용

현재 도구:

- `rag_retrieve`
- `wiki_search`
- `wiki_get_doc`
- `conversation_context`

제약:

- 파일 수정, shell 실행, 임의 네트워크 도구는 제공하지 않는다.
- 현재 Workspace 채팅 UI는 agentic mode를 기본으로 켜지 않는다.

### 5.3 Workspace

필수 동작:

- 대화와 KB 생성 모드 전환
- 세션 단위 model, stream, Wiki Top-K 변경
- 세션 프리셋 `Balanced`, `Deep Wiki`, `Fast`
- Wiki RAG 고정
- 응답 중단
- 긴 히스토리의 payload 초과 시 규칙 기반 압축 후 재시도
- Markdown 응답 렌더링
- RAG citation 표시와 Knowledge 문서 열기

프리셋:

- `Balanced`: Wiki Top-K `20`
- `Deep Wiki`: Wiki Top-K `30`
- `Fast`: Wiki Top-K `8`

RAG trace 표시 요구:

- 요청 Top-K
- 검색/포함/누락/압축/clip 카운트
- context chars와 budget
- 검색/pack/compaction timing
- included hit 기반 citation map

### 5.4 KB 생성

필수 동작:

- source layer: `raw`, `wiki`, `all`
- scope: `selected_sources`, `all_sources`
- scan unit: `auto`, `section`, `article`, `heading`, `chunk`
- 선택 문서 실행 시 source URI 필수
- 작업 상태, progress, stats 갱신
- 결과 JSON과 Markdown 저장
- 결과를 Wiki derived doc으로 저장

저장 파일:

- `data/bulk_query/<jobId>/plan.json`
- `data/bulk_query/<jobId>/trace.jsonl`
- `data/bulk_query/<jobId>/units.jsonl`
- `data/bulk_query/<jobId>/result.json`
- `data/bulk_query/<jobId>/result.md`

### 5.5 Knowledge

필수 동작:

- Wiki page 목록/상세 조회
- Wiki page 추가/수정/삭제
- Wiki page move/reorder
- Wiki folder 목록/추가/이름 변경/삭제
- Wiki page 검색, category/tag/source/sort 필터
- raw source 추가/replace/delete
- raw source에서 Wiki page 생성
- raw source LLM materialize
- Markdown 폴더 가져오기
- IPC/script-level Wiki Markdown export
- Wiki link 기반 탐색
- `index.md` 색인 페이지 유지

기본 정책:

- Workspace RAG는 raw source를 직접 주입하지 않는다.
- raw source는 Wiki page 생성을 위한 evidence/source layer다.
- active Wiki page가 채팅 RAG의 기본 검색 단위다.
- `schema.md`, `log.md`는 Admin Wiki System에서 관리한다.

### 5.6 Local Wiki REST API

`POST /v1/wiki/docs`:

- loopback request만 허용
- Authorization header 금지
- runtime 연결값 payload 금지
- `path`는 `wiki/*.md`만 허용
- `mode`: `create`, `update`, `upsert`, `skip`
- `bodyMarkdown` 또는 `body_markdown` 또는 `markdown` 필수

`POST /v1/wiki/query`:

- loopback request만 허용
- Authorization header 금지
- runtime 연결값 payload 금지
- `query` 또는 `question` 필수
- `topK`, `top_k`, `limit` 지원
- 내부 `/v1/chat/completions` self-call을 사용해 RAG 답변과 citation을 반환

### 5.7 Admin Diagnostics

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

### 5.8 Admin Config

필수 동작:

- 업스트림 Base URL 저장
- 업스트림 token secret 저장
- 모델 카탈로그 새로고침과 기본 모델 저장
- 기본 RAG 정책 저장
- context budget과 source diversity 설정
- 지식 분석 설정
- logging 설정
- Wiki System의 `schema.md`, `log.md` 관리

설정 저장 특성:

- token은 `app-config.json`에 저장하지 않는다.
- Base URL 저장과 token 저장은 별도 액션이다.
- hot reload 대상은 runtime state에 즉시 반영된다.
- listen host/port 변경은 현재 UI의 주 저장 흐름이 아니다.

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

semantic search가 활성화되어 있고 실제 embedding backend가 설정되어 있으면 LanceDB vector 검색을 병행한다. 기본값은 disabled이며, 현재 구현 backend는 OpenAI-compatible embeddings API다.

요구사항:

- 원문 query를 그대로 vector 검색에 사용한다.
- lexical hash vector를 semantic 검색 경로로 사용하지 않는다.
- vector 검색 실패는 BM25/trigram 검색 실패로 취급하지 않는다.
- debug 응답에 semantic hit 또는 오류를 남긴다.
- Wiki 문서 단위 vector sync 상태를 관리한다. embedding backend/model/dimensions가 바뀌면 새 LanceDB table과 `vector_hash` 기준으로 재색인한다.
- `vectorSyncMode`는 현재 `after_commit`만 허용한다.
- Admin에 embedding backend/model 상태와 rebuild action을 노출한다.

### 6.5 결과 병합

병합 정책:

- 문서 ID 기준으로 BM25/trigram/semantic hit을 합친다.
- source 목록은 `search_sources`에 누적한다.
- Wiki layer에 우선순위 보너스를 준다.
- 최종 hit은 `search_score` 기준으로 정렬한다.
- context 조립 단계에서 `finalContextChunkCount`, `reversePacking`, `sourceDiversityCap`, context budget을 적용한다.
- RAG worker는 모델 context window와 요청 output token을 고려해 adaptive char budget을 계산한다.
- context compaction은 기본 enabled이며 LLM compaction은 기본 off다.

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
    mergedHits,
    timings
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
- upstream profile/model/base URL/model metadata/overrides
- wiki
- logging

비포함:

- 업스트림 token

### 7.2 Secrets

폴더:

- `data/secrets`

포함:

- `local_secret_key.bin`
- `provider_key.bin`
- `openwebui_token_<profile>.bin`

시크릿은 `local_aes_gcm_v1` scheme으로 암호화 저장된다. legacy plain secret은 읽을 때 암호화 scheme으로 이관된다.

### 7.3 History

파일:

- `data/chat-history.json`

포함:

- threads
- messages
- 마지막 활성 thread
- assistant message metadata의 RAG trace와 agentic trace

### 7.4 Agentic History

파일:

- `data/agentic-history.json`

포함:

- 최근 agentic run
- event 요약
- tool loop messages

### 7.5 Wiki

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
- `wiki_source_links`
- `wiki_folders`
- `wiki_events`
- `vector_sync_queue`
- `wiki_docs_fts`
- `wiki_docs_trigram_fts`

FTS schema가 오래되었거나 row count가 맞지 않으면 시작 시 검색 테이블을 재생성하고 다시 채운다.

### 7.6 Analysis

폴더:

- `data/analysis/<jobId>/`

파일:

- `plan.json`
- `trace.jsonl`
- `evidence.jsonl`
- `result.json`

### 7.7 KB 생성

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
- total context chars: `64000`
- Wiki context chars: `52000`
- Wiki Top-K default: `20`
- final context chunk count: `20`
- reverse packing: `true`
- source diversity cap: `2`
- context compaction enabled: `true`
- LLM compaction: `false`
- context compaction target chars: `1800`
- context compaction max docs: `12`
- long-context synthesis enabled: `true`
- long-context synthesis min docs: `24`
- long-context group size: `10`

Wiki:

- database file: `llm_wiki.sqlite`
- max raw source chars: `40000`
- max Wiki page chars: `40000`
- query max pages: `8`
- bm25 limit: `20`
- semantic limit: `20`
- semantic search enabled: `false`
- embedding provider: `disabled`
- embedding model: 빈 문자열
- embedding dimensions: `0`
- embedding base URL: 빈 문자열
- embedding token env: `UPSTREAM_BEARER_TOKEN`
- embedding timeout ms: `60000`
- query raw fallback: `true`
- raw source edit mode: `replace_row`
- write query answers: `manual`
- default query output format: `markdown`
- vector sync mode: `after_commit`

## 9. 보안 요구사항

- Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`를 약화하지 않는다.
- Renderer는 preload bridge를 통해서만 main process와 통신한다.
- token은 config JSON에 저장하지 않는다.
- Provider key와 upstream token은 secret file에 저장한다.
- 임의 navigation과 새 창 열기를 제한한다.
- 허용된 외부 origin만 외부 브라우저로 연다.
- Wiki REST API는 loopback 전용이며 Authorization header를 거부한다.
- Wiki REST payload에는 token/baseUrl/header/model 같은 runtime 연결값을 넣을 수 없다.

## 10. 알려진 제약과 해석

- 기본 사용자 지식 흐름은 Wiki 중심이다.
- legacy 문서/코드 KB 관련 디렉터리가 남아 있더라도 Workspace RAG의 기본 검색 대상은 아니다.
- raw source는 기본 채팅 RAG hit으로 쓰지 않는다.
- Workspace 채팅 UI는 현재 일반 Wiki RAG이며 Provider-level agentic mode를 자동으로 켜지 않는다.
- vector 검색은 실제 embedding backend가 설정된 경우에만 동작하며, 실패해도 BM25/trigram 검색은 동작한다.
- Job queue는 재시작 내구성이 없다.
- FTS tokenchars에 없는 모든 기호가 unicode61 BM25 token으로 보존되는 것은 아니며, 이를 보강하기 위해 trigram sidecar를 둔다.
- Admin의 기본 RAG on/off 값은 외부 Provider 요청의 기본 정책에 가깝고, Workspace 채팅 UI는 RAG on으로 고정한다.

## 11. 검증 기준

문서와 구현이 현재 기준으로 맞다고 보기 위한 최소 수용 기준:

- README, Manual, PRD가 `0.5.1`과 `2026-05-13` 기준으로 정렬되어 있어야 한다.
- 화면 구성이 `Workspace`, `Knowledge`, `Admin`으로 설명되어야 한다.
- Workspace 프리셋이 `Balanced=20`, `Deep Wiki=30`, `Fast=8`로 설명되어야 한다.
- Workspace 채팅이 현재 일반 Wiki RAG이며 agentic metadata를 기본으로 보내지 않는다고 설명되어야 한다.
- RAG 검색 대상이 active Wiki page 중심으로 설명되어야 한다.
- raw source가 기본 채팅 RAG에 직접 들어가지 않는다고 설명되어야 한다.
- `body_markdown` BM25 색인과 trigram 보조 검색이 설명되어야 한다.
- vector 검색과 vector sync가 실제 embedding backend 설정에 따른 optional 기능으로 설명되어야 한다.
- `debug: true` 검색 결과 계약이 설명되어야 한다.
- local-only Wiki REST API가 설명되어야 한다.
- exact SQL pre-search/fallback을 사용하지 않는다고 명시되어야 한다.

대표 검증 명령:

```bash
npm run smoke:provider:validate
npm run smoke:ipc-contract
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-rag-worker
npm run smoke:wiki-vector-sync
npm run smoke:wiki-import-folder
npm run smoke:wiki-rest-api
npm run smoke:knowledge-wiki-ui
npm run smoke:admin-diagnostics-ui
npm run smoke:all
```
