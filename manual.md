# Local RAG Electron Manual

- 기준 버전: `local-rag-electron 0.5.1`
- 문서 기준일: `2026-05-13`
- 분석 기준: 현재 저장소의 `main.ts`, `preload.ts`, `renderer/*`, `src/*`, `scripts/*`, `package.json`
- 문서 원칙: 계획이 아니라 현재 구현되어 있는 화면, 저장소, 검색 루틴만 설명한다.

이 앱은 Electron 데스크톱 UI, 로컬 OpenAI 호환 Provider, LLM Wiki 저장소, Workspace RAG를 한 프로세스 묶음으로 제공한다. 현재 사용자 흐름의 지식베이스는 LLM Wiki가 중심이며, raw source는 Wiki page를 만들기 위한 원본 레이어다.

## 1. 핵심 구조

### 1.1 요청 흐름

Workspace에서 질문을 보내면 Renderer가 업스트림 모델을 직접 호출하지 않는다.

1. Renderer가 로컬 Provider의 `POST /v1/chat/completions` 경로를 호출한다.
2. Provider가 세션의 Wiki Top-K와 RAG 설정을 확인한다.
3. Workspace 요청은 현재 항상 `metadata.rag.enabled: true`로 전송된다.
4. Provider가 `ragWorker`를 통해 active Wiki page를 검색한다.
5. 검색 결과가 context message와 citation trace로 조립되어 기존 메시지 뒤에 삽입된다.
6. 업스트림 모델이 설정되어 있으면 업스트림으로 전달하고, 없으면 mock 응답을 반환한다.
7. 응답과 히스토리는 로컬 파일에 저장된다.

현재 Workspace 채팅 UI는 `metadata.agentic.enabled`를 보내지 않는다. Provider-level agentic mode는 외부 클라이언트가 `metadata.agentic.enabled: true`를 명시한 경우에만 실행된다.

### 1.2 데이터 저장 위치

런타임 데이터는 리포지토리 루트가 아니라 아래 기준으로 저장된다.

```text
dirname(process.execPath)/data
```

`PORTABLE_EXECUTABLE_DIR`을 지정하면 `<PORTABLE_EXECUTABLE_DIR>/data`가 사용된다.

대표 파일은 다음과 같다.

- 설정: `data/app-config.json`
- 채팅 히스토리: `data/chat-history.json`
- Agentic 실행 기록: `data/agentic-history.json`
- 로그: `data/logs/app.log`
- Provider key: `data/secrets/provider_key.bin`
- 업스트림 토큰: `data/secrets/openwebui_token_<profile>.bin`
- 로컬 master key: `data/secrets/local_secret_key.bin`
- Wiki DB: `data/llm_wiki.sqlite`
- Wiki assets: `data/wiki_assets/`
- Wiki vector store: `data/lancedb/wiki_vectors/`
- 분석 결과: `data/analysis/<jobId>/`
- KB 생성 결과: `data/bulk_query/<jobId>/`

`npm run start`로 개발 실행할 때는 Electron 바이너리 위치 기준의 `data/`를 볼 수 있으므로, 리포지토리 루트에 데이터가 없다고 해서 저장이 실패한 것은 아니다.

### 1.3 메인 메뉴

현재 사이드바 메뉴는 세 개다.

- `Workspace`: Wiki RAG 채팅과 KB 생성
- `Knowledge`: Wiki page, folder, raw source, Markdown import 관리
- `Admin`: 업스트림 연결, 기본 정책 관리, 작업 큐, 히스토리, 런타임 상태, raw diagnostics

## 2. 빠른 시작

1. `Admin`에서 업스트림 `Base URL`을 입력한다.
2. `토큰 저장`으로 Bearer token을 저장한다.
3. `모델 동기화` 후 기본 모델을 선택하고 `설정 저장`을 누른다.
4. `Knowledge`의 `Sources`에서 raw source를 추가하거나 `Markdown 가져오기`로 폴더를 가져온다.
5. raw source를 Wiki page로 직접 만들거나 LLM 정리로 Wiki 초안을 만든다.
6. `Workspace`에서 프리셋과 Wiki Top-K를 고른 뒤 질문한다.
7. 답변 citation을 눌러 근거 Wiki 문서를 확인한다.

## 3. Workspace

Workspace에는 `대화`와 `KB 생성` 모드가 있다.

### 3.1 대화 모드

대화 모드는 Wiki RAG를 붙인 채팅 화면이다.

- 모델 선택은 현재 세션의 다음 요청부터 적용된다.
- Workspace 대화는 항상 Wiki RAG를 켜고 active Wiki page만 검색한다.
- `Stream`을 켜면 SSE로 토큰이 순차 표시된다.
- `Wiki Top-K`는 검색 후보를 몇 개까지 가져올지 정한다.
- 요청 중에는 전송 버튼이 중지 동작으로 바뀌며 `provider:abort-chat`을 호출한다.
- payload가 너무 커서 `413`이 발생하면 최근 메시지를 보존하고 이전 대화를 규칙 기반으로 압축한 뒤 재시도한다.
- 답변 Markdown은 `renderer/chat-markdown-viewer.tsx`에서 구현된 viewer로 렌더링된다.
- 답변에 `[D1]` 같은 citation이 있으면 해당 Wiki 문서를 열 수 있다.

세션 프리셋은 세 개다.

- `Balanced`: Wiki Top-K `20`
- `Deep Wiki`: Wiki Top-K `30`
- `Fast`: Wiki Top-K `8`

프리셋은 현재 세션 상태만 바꾼다. Admin의 기본값을 저장하는 기능은 아니다.

### 3.2 RAG Trace와 Citation

Provider는 RAG가 실행된 요청에 compact RAG trace를 남긴다. Renderer는 assistant message metadata의 `rag_trace`를 읽어 citation map을 만든다.

확인 가능한 정보:

- 요청한 Top-K
- 검색된 문서 수와 context에 포함된 문서 수
- 누락, clip, compaction 수
- context chars와 budget
- 검색/pack/compaction timing
- included hit의 Wiki path, title, line 정보

검색 품질을 더 자세히 확인하려면 IPC `wiki:search`에 `debug: true`를 사용한다. 이 응답에는 `terms`, `bm25Query`, `trigramQuery`, `bm25Hits`, `trigramHits`, `semanticHits`, `mergedHits`, `timings`가 포함된다.

### 3.3 KB 생성 모드

KB 생성은 상위 몇 개 hit만 붙이는 일반 RAG와 다르게, 선택한 문서 또는 전체 문서를 순서대로 읽어 질의에 대한 근거를 모은 뒤 하나의 Wiki 답변 문서를 만든다.

현재 옵션:

- 대상 레이어: `Raw + Wiki`, `Raw`, `Wiki`
- 실행 범위: `선택 문서`, `전체 문서`
- 생성 결과: 단일 Wiki 답변 문서

선택 문서 실행에서는 문서를 하나 이상 선택해야 한다. 전체 문서 실행은 현재 필터의 대상 레이어 전체를 사용한다.

KB 생성 결과는 `data/bulk_query/<jobId>/` 아래에 plan, trace, units, result JSON/Markdown으로 저장된다. 화면에서는 결과 복사, 문서 저장, 이전 실행 다시 열기를 제공한다.

## 4. Knowledge

Knowledge는 LLM Wiki를 관리하는 화면이다. 현재 탭은 `Wiki`와 `Sources`다.

### 4.1 Wiki 탭

Wiki 탭은 active Wiki page와 `index.md`를 조회하고 편집한다.

가능한 작업:

- Wiki page 검색
- 제목/태그/본문 기준 검색
- category, source, tag, sort 기준 필터링
- folder/tree 기반 탐색
- Wiki folder 추가/이름 변경/삭제
- Wiki page 추가/수정/삭제
- Wiki page 이동과 순서 조정
- Wiki link 확인
- category와 sort order 조정
- Markdown 본문 보기/편집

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

raw source는 기본 Workspace RAG context에 직접 들어가지 않는다. 채팅 RAG worker는 `includeRaw: false`로 검색하므로, 원본은 Wiki page로 정리한 뒤 사용하는 흐름이 기본이다.

### 4.3 Markdown 가져오기

Knowledge 상단의 `Markdown 가져오기`는 로컬 폴더의 Markdown 파일을 Wiki page로 가져온다.

설정:

- Markdown 폴더
- Wiki 위치: 선택한 폴더명 사용 또는 직접 지정
- 대상 Wiki path
- 충돌 처리: 기존 문서 유지, 기존 Wiki 덮어쓰기, 새 이름으로 가져오기

가져오기 job은 `wiki_import`로 표시되며 Admin diagnostics와 Knowledge 상태 영역에서 진행률을 확인할 수 있다. 가져오기 중 Markdown 링크는 Wiki path 기준으로 rewrite되고, 완료 후 `index.md`가 재생성된다. Semantic embedding이 설정되어 있으면 vector sync도 예약된다.

## 5. 검색과 Retrieval

현재 Workspace RAG 검색은 단순한 fallback 체인이 아니라 아래 세 축을 병합한다.

1. 주요 키워드 추출
2. SQLite FTS5 BM25 검색
3. 특수문자 보강용 trigram 검색
4. 선택적 embedding vector 검색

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

중요한 점은 `body_markdown`도 BM25 검색 대상이라는 점이다. Markdown 원문 안에 있는 STIX ID, 링크, 코드성 식별자, 특수문자 포함 문자열을 plain text 변환 과정에서 잃지 않기 위한 목적이다.

FTS tokenizer는 `unicode61`이며 아래 문자를 token character로 보존한다.

```text
_-.:/@#%+~$
```

### 5.3 Trigram 보조 검색

`wiki_docs_trigram_fts`는 `body_markdown`만 trigram tokenizer로 별도 색인한다.

이 보조 인덱스는 `unicode61 tokenchars` 목록에 넣기 어려운 특수문자 조합까지 원문 기반으로 찾기 위한 장치다. BM25 검색을 대체하지 않고, 특수문자가 포함된 term이 있을 때 추가 후보를 보강한다.

### 5.4 Vector 검색

semantic search가 켜져 있고 embedding provider가 설정되어 있으면 vector 검색도 함께 실행된다. vector 검색은 키워드로 줄인 query가 아니라 사용자가 입력한 원문 query를 그대로 사용한다.

현재 vector store는 Wiki 문서 단위로 관리되고, vector sync는 Wiki write 이후 pending 상태에서 동기화된다. 기본값은 disabled이며, 현재 구현 backend는 OpenAI-compatible embeddings API다. LanceDB를 사용할 수 없거나 embedding/vector 검색이 실패해도 BM25/trigram 검색은 계속 동작한다.

### 5.5 병합과 Context 조립

BM25, trigram, semantic hit은 문서 ID 기준으로 병합된다.

- Wiki layer에는 점수 보너스가 붙는다.
- hit source는 `bm25`, `trigram`, `semantic` 형태로 누적된다.
- 최종 정렬은 병합 점수 기준이다.
- `contextAssembler`가 source diversity, final context chunk count, reverse packing, 글자 수 예산을 적용한다.
- `ragWorker`가 모델 context window와 output reserve를 추정해 adaptive context budget을 계산한다.
- context compaction은 기본 on이며, LLM compaction은 기본 off다.

현재 검색 전에 별도 exact SQL 검색을 먼저 실행하지 않는다.

## 6. Admin

Admin은 연결값과 기본 정책을 저장한다. Workspace에서 바꾸는 세션 값과 Admin 기본값은 다르다.

주요 설정:

- 업스트림 Base URL
- 업스트림 token
- 기본 모델
- 기본 RAG on/off. Workspace 채팅은 현재 RAG on으로 고정되며 이 값은 외부 Provider 요청의 기본 정책에 가깝다.
- Wiki Top-K 기본값
- Semantic embedding provider/model/dimensions/base URL
- Vector 재색인과 vector sync 대기열 재시도
- 총 context budget
- Wiki context budget
- final context chunk count
- reverse packing
- source diversity cap
- 지식 분석 설정
- logging level과 rotate 정책

Token은 `app-config.json`에 저장되지 않고 secret file로 저장된다. Base URL 저장과 token 저장은 별도 액션이다.

Semantic embedding은 기본 disabled다. 사용할 때는 Admin의 Semantic Vector 영역에서 `wiki.semanticSearchEnabled`, `wiki.embeddingProvider`, `wiki.embeddingModel`, `wiki.embeddingDimensions`, `wiki.embeddingBaseUrl`, `wiki.embeddingTokenEnv`를 저장한 뒤 vector rebuild를 실행한다.

### 6.1 Wiki System

Admin의 Wiki System 영역에서는 다음 시스템 문서를 관리한다.

- `schema.md`: Wiki 작성 규칙
- `log.md`: Wiki 변경/질의/승인 이벤트 로그

`schema.md`는 편집 가능하고, `log.md`는 조회 중심이다.

### 6.2 Diagnostics

작업과 진단 기능은 Admin 화면에 통합되어 있다.

제공 기능:

- job 목록 조회
- active/failed/completed 필터
- job ID 기반 취소
- history snapshot 조회
- runtime status 조회
- jobs/config raw diagnostics 확인

Job 상태는 메모리 기반으로 관리된다. 앱을 재시작하면 진행 중/최근 job 목록은 초기화될 수 있다. KB 생성 결과처럼 별도 파일로 저장되는 산출물은 `data/bulk_query/` 아래에 남는다.

## 7. Local Provider와 REST API

Provider의 OpenAI 호환 엔드포인트:

- `GET /v1/models`
- `POST /v1/chat/completions`

두 엔드포인트는 `Authorization: Bearer <providerKey>`가 필요하다.

로컬 전용 Wiki REST API:

- `POST /v1/wiki/docs`
- `POST /v1/wiki/query`

Wiki REST API는 loopback 요청만 허용하고 Authorization header를 거부한다. payload에도 token, api key, baseUrl, headers, upstream, model 같은 runtime 연결값을 넣을 수 없다.

`/v1/wiki/docs`는 `wiki/*.md` 경로의 문서를 `create`, `update`, `upsert`, `skip` 모드로 쓴다. `/v1/wiki/query`는 현재 앱 설정의 모델과 RAG를 사용해 Wiki 질문 답변과 citation을 반환한다.

## 8. 보안과 제한

Electron BrowserWindow는 다음 보안 기본값을 유지한다.

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`

추가로 새 창 열기와 임의 navigation을 제한하고, 허용된 외부 origin만 브라우저로 열 수 있다.

현재 제한:

- Provider는 OpenAI-compatible chat/models 일부만 제공한다.
- OpenAI Responses API, Files API, Embeddings API는 제공하지 않는다.
- `n > 1` chat completion은 지원하지 않는다.
- Workspace RAG는 Wiki KB만 사용한다.
- raw source는 기본 채팅 RAG에 직접 주입되지 않는다.
- Workspace 채팅 UI는 Provider-level agentic mode를 자동으로 켜지 않는다.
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
npm run smoke:wiki-import-folder
npm run smoke:wiki-rest-api
npm run smoke:knowledge-wiki-ui
```

IPC와 Provider 계약을 확인할 때:

```bash
npm run smoke:ipc-contract
npm run smoke:provider:validate
```

문서만 고친 경우에도, 검색 동작을 설명하는 문서를 바꿨다면 최소한 Wiki 관련 smoke를 같이 보는 것이 안전하다.
