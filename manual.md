# Local RAG Electron Manual

- 기준 버전: `local-rag-electron 0.2.8`
- 문서 기준일: `2026-05-04`
- 분석 기준: 현재 저장소의 `main.ts`, `preload.ts`, `renderer/*`, `src/*`, `scripts/*`, `package.json`
- 문서 원칙: 계획이 아니라 현재 구현되어 있는 화면, 저장소, 검색 루틴만 설명한다.

이 앱은 Electron 데스크톱 UI, 로컬 OpenAI 호환 Provider, LLM Wiki 저장소, Workspace RAG를 한 프로세스 묶음으로 제공한다. 현재 사용자 흐름의 지식베이스는 LLM Wiki가 중심이며, 과거의 별도 문서 KB/코드 KB 중심 UI는 기본 동선에서 제거되어 있다.

## 1. 핵심 구조

### 1.1 요청 흐름

Workspace에서 질문을 보내면 Renderer가 업스트림 모델을 직접 호출하지 않는다.

1. Renderer가 로컬 Provider의 `POST /v1/chat/completions` 경로를 호출한다.
2. Provider가 세션의 RAG 설정과 Wiki Top-K를 확인한다.
3. RAG가 켜져 있으면 `ragWorker`가 LLM Wiki에서 관련 Wiki page를 검색한다.
4. 검색 결과가 context message로 조립되어 기존 메시지 뒤에 삽입된다.
5. Agentic이 켜져 있으면 Provider가 읽기 전용 tool loop를 실행해 Wiki/RAG/대화 컨텍스트 도구 결과를 모델에 재주입한다.
6. 업스트림 모델이 설정되어 있으면 업스트림으로 전달하고, 없으면 mock 응답을 반환한다.
7. 응답과 히스토리는 로컬 파일에 저장된다.

### 1.2 데이터 저장 위치

런타임 데이터는 리포지토리 루트가 아니라 아래 기준으로 저장된다.

```text
dirname(process.execPath)/data
```

대표 파일은 다음과 같다.

- 설정: `data/app-config.json`
- 채팅 히스토리: `data/chat-history.json`
- Agentic 실행 기록: `data/agentic-history.json`
- 로그: `data/logs/app.log`
- Provider key: `data/secrets/provider_key.bin`
- 업스트림 토큰: `data/secrets/openwebui_token_<profile>.bin`
- Wiki DB: `data/llm_wiki.sqlite`
- Wiki assets: `data/wiki_assets/`
- KB 생성 결과: `data/bulk_query/<jobId>/`

`npm run start`로 개발 실행할 때는 Electron 바이너리 위치 기준의 `data/`를 볼 수 있으므로, 리포지토리 루트에 데이터가 없다고 해서 저장이 실패한 것은 아니다.

### 1.3 메인 메뉴

현재 사이드바 메뉴는 세 개다.

- `Workspace`: 채팅과 KB 생성
- `Knowledge`: Wiki page와 raw source 관리
- `Admin`: 업스트림 연결, 기본 정책 관리, 작업 큐, 히스토리, 런타임 상태, raw diagnostics

## 2. 빠른 시작

1. `Admin`에서 업스트림 `Base URL`을 입력한다.
2. `토큰 저장`으로 Bearer token을 저장한다.
3. `모델 새로고침` 후 기본 모델을 저장한다.
4. `Knowledge`의 `Sources`에서 raw source를 추가한다.
5. raw source를 Wiki page로 생성하거나, `Wiki`에서 직접 page를 만든다.
6. `Workspace`에서 RAG를 켜고 질문한다.
7. 검색이 의심되면 Workspace 상태 패널의 `최근 RAG 검색 결과`를 확인한다.

## 3. Workspace

Workspace에는 `대화`와 `KB 생성` 모드가 있다.

### 3.1 대화 모드

대화 모드는 Wiki RAG를 붙인 일반 채팅 화면이다.

- 모델 선택은 현재 세션의 다음 요청부터 적용된다.
- 대화 모드는 항상 Agentic RAG로 실행되며 LLM Wiki page를 검색해 답변 컨텍스트로 넣는다.
- 모델이 필요한 Wiki/RAG 도구를 선택해 호출하고, 결과를 반영해 답변한다.
- `Stream`을 켜면 SSE로 토큰이 순차 표시된다.
- `Wiki Top-K`는 검색된 Wiki 후보를 몇 개까지 컨텍스트 후보로 볼지 정한다.
- 요청 중에는 전송 버튼이 중지 동작으로 바뀌며 `provider:abort-chat`을 호출한다.
- payload가 너무 커서 `413`이 발생하면 최근 메시지를 보존하고 이전 대화를 요약한 뒤 재시도한다.

세션 프리셋은 세 개다.

- `Balanced`: RAG on, Wiki Top-K `8`
- `Deep Wiki`: RAG on, Wiki Top-K `14`
- `Fast`: RAG on, Wiki Top-K `4`

프리셋은 현재 세션 상태만 바꾼다. Admin의 기본값을 저장하는 기능은 아니다.

Agentic 대화 모드의 현재 도구는 모두 읽기 전용이다.

- `rag_retrieve`: Wiki/RAG 검색 결과와 근거 snippet을 반환한다.
- `wiki_search`: Wiki 문서 목록과 metadata를 검색한다.
- `wiki_get_doc`: 허용된 `wiki/*.md` 문서 본문을 읽는다.
- `conversation_context`: 현재 thread의 최근 메시지를 읽는다.

Workspace 채팅 요청은 항상 `metadata.rag.enabled: true`와 `metadata.agentic.enabled: true`로 전송된다. tool 실행 상태는 스트리밍 응답의 `agentic_event`로 전달되고, 완료된 실행 trace는 `data/agentic-history.json`에 저장된다. 파일 수정, shell 실행, 임의 tool definition 주입은 현재 지원하지 않는다.

성능 정책:

- 채팅 전송 시 `최근 RAG 검색 결과`용 디버그 검색은 자동으로 따로 실행하지 않는다.
- Agentic 요청에서는 Provider의 선행 RAG worker 주입을 건너뛰고, 모델이 호출하는 agentic tool RAG만 사용한다.
- context compaction LLM 호출은 기본 off이며, 기본 compaction은 로컬 규칙 기반으로 처리한다.

긴 보고서 요청:

- `report`, `page`, `장문`, `보고서`처럼 긴 산출물을 암시하는 요청은 내부 long-form planner가 처리한다.
- planner는 먼저 목차와 섹션별 검색 질의를 만들고, 섹션마다 `rag_retrieve`를 실행한 뒤 별도 LLM 호출로 섹션을 작성한다.
- 최종 응답은 섹션 결과를 로컬에서 합성한 Markdown 보고서다. 따라서 모델에 한 번에 긴 보고서를 쓰게 해서 거절되거나 잘리는 경우를 줄인다.

### 3.2 RAG 검색 디버그

Workspace 상태 패널에는 최근 입력에 대한 `최근 RAG 검색 결과`가 표시된다.

표시되는 내용:

- 사용자가 보낸 검색 query
- 추출된 주요 검색어
- BM25용 FTS query
- 최종 병합 hit 목록
- hit별 title, Wiki path, 검색 source, 점수, 요약 일부

이 패널은 답변 내용이 이상할 때 가장 먼저 확인해야 하는 곳이다. 예를 들어 STIX ID를 물었는데 관련 Wiki page가 hit에 없다면, 모델 문제가 아니라 검색 단계에서 후보가 올라오지 않은 것이다.

IPC의 `wiki:search`는 `debug: true`를 받을 수 있다. 이 경우 일반 hit 배열 대신 다음 구조를 반환한다.

```js
{
  hits,
  debug: {
    query,
    terms,
    bm25Query,
    trigramQuery,
    bm25Hits,
    trigramHits,
    semanticHits,
    mergedHits
  }
}
```

UI는 이 중 사용자가 바로 볼 만한 query, terms, BM25 query, merged hits를 보여준다. 더 자세한 BM25/trigram/vector 후보는 IPC 응답으로 확인한다.

### 3.3 KB 생성 모드

KB 생성은 상위 몇 개 hit만 붙이는 일반 RAG와 다르게, 선택한 문서 또는 전체 문서를 순서대로 읽어 질의에 대한 근거를 모은 뒤 하나의 Wiki 답변 문서를 만든다.

현재 옵션:

- 실행 범위: `선택 문서`, `전체 문서`
- 생성 결과: 단일 Wiki 답변 문서

KB 생성 결과는 `data/bulk_query/<jobId>/` 아래에 plan, trace, units, result JSON/Markdown으로 저장된다. 최종 답변은 `wiki/queries/*.md` 경로의 Wiki 문서로 자동 저장된다.

## 4. Knowledge

Knowledge는 LLM Wiki를 관리하는 화면이다. 현재 탭은 `Wiki`와 `Sources`다.

### 4.1 Wiki 탭

Wiki 탭은 승인된 Wiki page와 `index.md`를 조회하고 편집한다.

가능한 작업:

- Wiki page 검색
- 제목/태그/본문 기준 검색
- category, source, tag, sort 기준 필터링
- 폴더/tree 기반 탐색
- Wiki page 추가/수정/삭제
- Wiki link 확인
- category와 sort order 조정
- Markdown 본문 편집

Wiki page는 Workspace RAG의 기본 검색 대상이다. `schema.md`, `log.md` 같은 시스템 문서는 일반 Knowledge 편집 흐름과 분리되어 Admin의 Wiki System 영역에서 관리한다.

### 4.2 Sources 탭

Sources 탭은 raw source를 관리한다. raw source는 Wiki page를 만들기 위한 원본 재료다.

가능한 작업:

- raw source 추가
- raw source replace
- raw source 삭제
- raw source에서 Wiki page 직접 생성
- LLM을 사용한 raw source materialize
- source 본문/요약/태그 확인

raw source는 기본 Workspace RAG 컨텍스트에 직접 들어가지 않는다. 채팅 RAG worker는 `includeRaw: false`로 검색하므로, 원본은 Wiki page로 정리한 뒤 사용하는 흐름이 기본이다.

## 5. 검색과 Retrieval

현재 Workspace RAG 검색은 단순한 fallback 체인이 아니라 아래 세 축을 병합한다.

1. 주요 키워드 추출
2. SQLite FTS5 BM25 검색
3. 선택적 vector 검색

### 5.1 키워드 추출

입력 query에서 다음 단서를 추출한다.

- 따옴표/백틱으로 감싼 phrase
- STIX 형태 ID: `attack-pattern--...`
- UUID
- MITRE ATT&CK ID: `T1548`, `T1548.002`
- CVE ID
- 특수문자가 포함된 token
- 일반 영문/숫자/한글 단어

불필요한 stop word는 제거하고, 중복은 대소문자 무시 기준으로 제거한다. 기본 최대 term 수는 `16`이다.

### 5.2 BM25 FTS

`wiki_docs_fts`는 다음 컬럼을 색인한다.

- `title`
- `summary`
- `body_text`
- `body_markdown`
- `tags_text`

중요한 변경점은 `body_markdown`도 BM25 검색 대상이라는 점이다. Markdown 원문 안에 있는 STIX ID, 링크, 코드성 식별자, 특수문자 포함 문자열을 plain text 변환 과정에서 잃지 않기 위한 목적이다.

FTS tokenizer는 `unicode61`이며 아래 문자를 token character로 보존한다.

```text
_-.:/@#%+~$
```

따라서 `attack-pattern--67720091-eee3-4d2d-ae16-8264567f6f5b` 같은 값은 하이픈에서 잘려 나가는 대신 phrase term으로 검색될 수 있다.

### 5.3 Trigram 보조 검색

`wiki_docs_trigram_fts`는 `body_markdown`만 trigram tokenizer로 별도 색인한다.

이 보조 인덱스는 `unicode61 tokenchars` 목록에 넣기 어려운 특수문자 조합까지 원문 기반으로 찾기 위한 장치다. BM25 검색을 대체하지 않고, 특수문자가 포함된 term이 있을 때 추가 후보를 보강한다.

### 5.4 Vector 검색

semantic search가 켜져 있으면 vector 검색도 함께 실행된다. vector 검색은 키워드로 줄인 query가 아니라 사용자가 입력한 원문 query를 그대로 사용한다.

현재 vector store는 Wiki 문서 단위로 관리되고, vector sync는 Wiki write 이후 pending 상태에서 동기화된다. vector 검색 실패는 치명 오류가 아니며 BM25 검색은 계속 동작한다.

### 5.5 병합과 컨텍스트 조립

BM25, trigram, semantic hit은 문서 ID 기준으로 병합된다.

- Wiki layer에는 점수 보너스가 붙는다.
- hit source는 `bm25`, `trigram`, `semantic` 형태로 누적된다.
- 최종 정렬은 병합 점수 기준이다.
- `contextAssembler`가 source diversity, final context chunk count, reverse packing, 글자 수 예산을 적용한다.

현재 검색 전에 별도 exact SQL 검색을 먼저 실행하지 않는다. 검색 루틴을 단순하게 유지하기 위해 키워드 기반 BM25, 특수문자 보강용 trigram, vector 검색 병합으로 정리되어 있다.

## 6. Admin

Admin은 연결값과 기본 정책을 저장한다. Workspace에서 바꾸는 세션 값과 Admin 기본값은 다르다.

주요 설정:

- Provider listen host/port
- Provider request body limit
- Provider rate limit
- 업스트림 Base URL
- 업스트림 token
- 기본 모델
- 기본 RAG on/off. Workspace 채팅은 항상 Agentic RAG로 고정되며 이 값은 외부 Provider 요청과 기본 정책 표시에만 사용된다.
- Wiki Top-K 기본값
- 총 context budget
- Wiki context budget
- final context chunk count
- reverse packing
- source diversity cap
- agentic analysis 설정
- logging level과 rotate 정책

Token은 `app-config.json`에 저장되지 않고 secret file로 저장된다. Base URL 저장과 token 저장은 별도 액션이다.

### 6.1 Wiki System

Admin의 Wiki System 영역에서는 다음 시스템 문서를 관리한다.

- `schema.md`: Wiki 작성 규칙
- `log.md`: Wiki 변경/질의/승인 이벤트 로그

`schema.md`는 편집 가능하고, `log.md`는 조회 중심이다.

## 7. Admin diagnostics

작업과 진단 기능은 Admin 화면에 통합되어 있다.

제공 기능:

- job 목록 조회
- active/failed/completed 필터
- job ID 기반 취소
- history snapshot 조회
- runtime status 조회
- jobs/config raw diagnostics 확인

Job 상태는 메모리 기반으로 관리된다. 앱을 재시작하면 진행 중/최근 job 목록은 초기화될 수 있다. KB 생성 결과처럼 별도 파일로 저장되는 산출물은 `data/bulk_query/` 아래에 남는다.

## 8. 보안과 제한

Electron BrowserWindow는 다음 보안 기본값을 유지한다.

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`

추가로 새 창 열기와 임의 navigation을 제한하고, 허용된 외부 origin만 브라우저로 열 수 있다.

현재 제한:

- Provider는 `GET /v1/models`, `POST /v1/chat/completions`만 제공한다.
- OpenAI Responses API, Files API, Embeddings API는 제공하지 않는다.
- `n > 1` chat completion은 지원하지 않는다.
- Workspace RAG는 Wiki KB만 사용한다.
- raw source는 기본 채팅 RAG에 직접 주입되지 않는다.
- Job queue는 영구 큐가 아니다.

## 9. 검증 명령

전체 검증:

```bash
npm run smoke:all
```

검색과 Wiki 흐름을 따로 확인할 때:

```bash
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-rag-worker
npm run smoke:wiki-vector-sync
npm run smoke:knowledge-wiki-ui
```

IPC와 Provider 계약을 확인할 때:

```bash
npm run smoke:ipc-contract
npm run smoke:provider-validate
```

문서만 고친 경우에도, 검색 동작을 설명하는 문서를 바꿨다면 최소한 Wiki 관련 smoke를 같이 보는 것이 안전하다.
