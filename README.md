# Local RAG Electron

- 기준 버전: `local-rag-electron 0.5.1`
- 문서 기준일: `2026-05-13`
- 기준 소스: `main.ts`, `preload.ts`, `renderer/*`, `src/*`, `scripts/*`, `package.json`
- 문서 원칙: 계획이 아니라 현재 저장소에 실제로 구현되어 있는 것만 설명한다.

Local RAG Electron은 Electron 데스크톱 앱 안에 로컬 OpenAI 호환 Provider, LLM Wiki, Workspace RAG 채팅, KB 답변 문서 생성, Admin diagnostics를 묶은 로컬 작업 환경이다. 기본 지식 흐름은 LLM Wiki이며, raw source는 Wiki page를 만들기 위한 원본 레이어로 취급한다.

관련 문서:

- [PRD](./prd.md)
- [Manual](./manual.md)

## 1. 제공 기능

현재 구현의 주요 기능은 다음과 같다.

- 로컬 OpenAI 호환 Provider
- 업스트림 OpenAI-compatible 모델 카탈로그 조회와 chat completion relay
- 모델별 capability profile, request/message/tool schema transform
- Workspace Wiki RAG 채팅
- Workspace KB 답변 문서 생성
- LLM Wiki page, folder, raw source 관리
- raw source의 LLM materialize와 Markdown 폴더 가져오기
- IPC/script-level Wiki Markdown export
- Wiki BM25/trigram 검색, 선택적 embedding vector 검색, RAG trace/citation 표시
- Provider-level 읽기 전용 Agentic tool loop
- 로컬 전용 Wiki REST API
- Admin 설정, model catalog, diagnostics, Wiki system 문서 관리
- 로컬 설정, 암호화 시크릿, 로그, 채팅 히스토리, 작업 산출물 저장

## 2. 화면 구성

현재 메인 메뉴는 세 개다.

- `Workspace`: Wiki RAG 채팅, 세션 설정, KB 생성
- `Knowledge`: Wiki page, folder, raw source, Markdown import 관리
- `Admin`: 업스트림 연결, 기본 RAG/분석/로그 설정, Wiki system 문서, job/status/history diagnostics

## 3. 프로젝트 구조

핵심 파일과 역할:

- `main.ts`: Electron main process 부팅, 데이터 루트 준비, Provider/IPC/UI 시작
- `preload.ts`: `window.appApi` 브리지와 채팅 stream 이벤트 구독 API
- `renderer/app.ts`: Workspace/Knowledge/Admin 단일 렌더러 UI
- `renderer/chat-markdown-viewer.tsx`: 채팅/Markdown 렌더러 원본
- `renderer/styles.css`: UI 스타일
- `src/providerServer.ts`: 로컬 Provider, Wiki REST API, RAG/agentic/continuation relay
- `src/ipc.ts`: Renderer와 main process 사이 IPC 계약
- `src/wikiStore.ts`: SQLite LLM Wiki, FTS, folder, import/export, materialize
- `src/wikiVectorStore.ts`: OpenAI-compatible embedding 호출과 LanceDB 기반 Wiki vector store
- `src/contextAssembler.ts`: RAG context 선택, citation, budget packing
- `src/contextCompactor.ts`: context compaction
- `src/ragOptions.ts`: RAG/analysis 기본값과 설정 정규화
- `src/agentic/*`: Provider-level 읽기 전용 agentic tool loop
- `src/bulkQuery*`: KB 답변 문서 생성
- `src/analysis*`: 지식 분석 job과 결과/trace 저장
- `src/workers/*`: worker thread entrypoint
- `scripts/*`: build, package hook, smoke 검증 스크립트

생성 산출물인 `build/`, `dist/`, `output/`은 직접 수정 대상이 아니다. 채팅 Markdown UI를 바꿀 때는 `build/renderer/chat-markdown-viewer.bundle.js`가 아니라 `renderer/chat-markdown-viewer.tsx`를 수정한 뒤 빌드한다.

## 4. 런타임 아키텍처

### Main Process

`main.ts`는 다음 순서로 앱을 시작한다.

1. `dirname(process.execPath)/data` 또는 `PORTABLE_EXECUTABLE_DIR/data`를 데이터 루트로 정한다.
2. 설치/실행 폴더 쓰기 가능 여부와 기본 디렉터리를 확인한다.
3. runtime config, provider key, logger, history store, runtime state를 로드한다.
4. 로컬 Provider를 시작한다.
5. IPC handler를 등록한다.
6. 보안 기본값이 적용된 `BrowserWindow`를 만든다.

Electron 보안 기본값은 `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`다. 새 창과 navigation은 제한되며, 외부 URL은 `ALLOWED_EXTERNAL_ORIGINS`에 명시된 origin만 시스템 브라우저로 열 수 있다.

### Preload

`preload.ts`는 `contextBridge.exposeInMainWorld('appApi', ...)`로 안전한 API만 노출한다. 포함 범주는 status/config/provider/history/wiki/job/knowledge IPC와 `provider:chat-stream` 구독이다.

### Renderer

`renderer/app.ts`는 별도 라우터 없이 세 화면을 직접 렌더링한다.

- Workspace 채팅은 항상 Wiki RAG를 켜고 Provider의 `/v1/chat/completions`를 호출한다.
- 현재 Workspace UI는 `metadata.agentic.enabled`를 넣지 않으므로 일반 pre-RAG 채팅이 기본이다.
- Provider는 외부 요청이 `metadata.agentic.enabled: true`를 보낼 때 내부 읽기 전용 agentic loop를 실행할 수 있다.
- 메시지의 RAG trace는 citation map으로 쓰이며, citation을 누르면 해당 Wiki 문서를 Knowledge에서 확인할 수 있다.

### Worker Threads

현재 worker entrypoint:

- `src/workers/ragWorker.ts`: Wiki 검색, adaptive context budget, context compaction, context message 생성
- `src/workers/analysisWorker.ts`: 지식 분석 job
- `src/workers/bulkQueryWorker.ts`: KB 답변 문서 생성
- `src/workers/wikiImportWorker.ts`: Markdown 폴더 가져오기

Job queue는 메모리 기반이다. worker는 job 상태/진행률/통계를 갱신하고, 취소 요청은 `SharedArrayBuffer`와 message fallback으로 전달된다.

## 5. 데이터 저장 위치

런타임 데이터는 저장소 루트가 아니라 실행 파일 기준 데이터 폴더에 저장된다.

```text
dirname(process.execPath)/data
```

`PORTABLE_EXECUTABLE_DIR` 환경 변수가 있으면 그 경로가 portable base dir로 사용된다.

주요 파일/폴더:

- 설정: `data/app-config.json`
- 채팅 히스토리: `data/chat-history.json`
- Agentic 실행 기록: `data/agentic-history.json`
- 로그: `data/logs/app.log`
- bootstrap 오류 로그: `data/logs/bootstrap-error.log`
- 로컬 master key: `data/secrets/local_secret_key.bin`
- Provider key: `data/secrets/provider_key.bin`
- 업스트림 토큰: `data/secrets/openwebui_token_<profile>.bin`
- Wiki DB: `data/llm_wiki.sqlite`
- Wiki assets: `data/wiki_assets/`
- Wiki vector store: `data/lancedb/wiki_vectors/`
- 지식 분석 결과: `data/analysis/<jobId>/`
- KB 생성 결과: `data/bulk_query/<jobId>/`

개발 실행에서는 `<repo>/node_modules/electron/dist/data/`처럼 Electron 바이너리 옆에 데이터가 생길 수 있다.

## 6. Provider 서버

Provider 기본값:

- listen host: `127.0.0.1`
- port: `17373`
- request body max: `1048576`
- upstream timeout: `60000ms`
- rate limit rpm: `0`

OpenAI 호환 엔드포인트:

- `GET /v1/models`
- `POST /v1/chat/completions`

로컬 전용 Wiki REST 엔드포인트:

- `POST /v1/wiki/docs`
- `POST /v1/wiki/query`

`/v1/models`와 `/v1/chat/completions`는 `Authorization: Bearer <providerKey>`가 필요하다. Wiki REST API는 loopback에서만 허용되고 Authorization header를 받지 않으며, token/baseUrl/header/model 같은 runtime 연결값을 payload로 넣을 수 없다.

Provider 특징:

- streaming/non-streaming chat completion 지원
- 업스트림 Base URL 후보 자동 구성: `/api/chat/completions`, `/api/v1/chat/completions`, `/v1/chat/completions`
- 업스트림 미설정 시 mock response fallback
- `metadata.rag.enabled`와 `metadata.rag.doc_top_k` 반영
- RAG trace를 `X-Rag-Trace` header와 history metadata에 저장
- payload 초과/응답 잘림 대응을 위한 continuation protocol
- 긴 non-stream RAG 응답의 long-context synthesis
- OpenAI-compatible 모델만 대상으로 하며 native provider adapter는 별도로 구현하지 않는다.

제한:

- `n > 1` 미지원
- OpenAI Responses API, Files API, Embeddings API 미지원
- 외부 클라이언트가 임의 tool definition을 주입해 실행하는 흐름은 미지원

## 7. 모델 Profile과 Agentic 처리

모델 카탈로그는 업스트림 `/models` 응답과 저장된 model metadata를 정규화한다. `supported_parameters`, modality, context/output token, provider metadata, 모델 ID 규칙을 사용해 다음 값을 만든다.

- `toolCallStrategy`
- native tools 지원 여부
- JSON mode 지원 여부
- reasoning/temperature 지원 여부
- context window와 output token 상한
- model warning

tool call 전략:

- `native`: GPT, Codex, o-series 계열처럼 native tools 우선
- `native_then_json_fallback`: Qwen, GLM, Kimi, DeepSeek, MiniMax 계열처럼 native tool call 후 JSON fallback
- `json_fallback`: Llama, Gemma, Mistral, Phi 계열처럼 JSON 계약 기반
- `disabled`: embedding, rerank, TTS, image 등 text QA에 맞지 않는 모델

Provider-level agentic mode는 요청 metadata에 `agentic.enabled: true`가 있을 때 실행된다. 등록된 도구는 모두 읽기 전용이다.

- `rag_retrieve`
- `wiki_search`
- `wiki_get_doc`
- `conversation_context`

현재 Workspace 채팅 UI는 agentic metadata를 보내지 않는다. 따라서 화면에서 보내는 일반 질문은 pre-RAG worker가 context를 주입하는 일반 Wiki RAG 채팅이다.

## 8. Wiki KB

Knowledge는 두 탭으로 구성된다.

- `Wiki`: 승인된 Wiki page, folder, `index.md` 조회/추가/수정/이동/정렬/삭제
- `Sources`: raw source 추가/replace/delete, raw source 직접 Wiki 변환, LLM materialize

추가 흐름:

- Markdown 폴더 가져오기: `.md`/`.markdown` 파일을 `wiki/<folder>` 또는 지정 경로 아래로 가져온다.
- 충돌 정책: `skip`, `overwrite`, `rename`
- 가져오기 중 frontmatter, 제목, 태그, 링크 rewrite를 반영하고 `index.md`를 재생성한다.
- Wiki export: `wiki:export-markdown` IPC와 `wikiStore.exportMarkdown`으로 active Wiki 문서를 지정 폴더에 내보낼 수 있다. 현재 Knowledge 화면에는 export 버튼을 노출하지 않는다.

시스템 문서:

- `schema.md`: Wiki 작성 규칙. Admin의 Wiki System 영역에서 편집한다.
- `log.md`: Wiki 변경/질의/승인 이벤트 로그. Admin에서 조회한다.
- `index.md`: Wiki 색인 페이지. Wiki viewer에서 기본으로 보여준다.

Workspace 채팅 RAG는 `includeRaw: false`, `includeSystem: false`로 검색한다. raw source는 기본 채팅 context에 직접 들어가지 않고, Wiki page 생성을 위한 원본 레이어로 남는다.

## 9. Retrieval

Wiki 검색은 아래 흐름으로 동작한다.

1. query에서 주요 term을 추출한다.
2. `wiki_docs_fts`로 BM25 검색한다.
3. 특수문자 포함 term이 있으면 `wiki_docs_trigram_fts`로 보조 검색한다.
4. semantic search가 켜져 있고 embedding provider가 설정되어 있으면 LanceDB vector 검색을 병행한다.
5. BM25/trigram/semantic hit을 문서 ID 기준으로 병합한다.
6. RAG worker가 source diversity, final context chunk count, reverse packing, adaptive context budget, compaction을 적용한다.

`wiki_docs_fts` 색인 컬럼:

- `title`
- `summary`
- `body_text`
- `body_markdown`
- `tags_text`

FTS tokenizer는 `unicode61`이며 다음 문자를 token character로 보존한다.

```text
_-.:/@#%+~$
```

`wiki_docs_trigram_fts`는 `body_markdown`만 trigram tokenizer로 색인한다. FTS 전에 별도 exact SQL pre-search를 수행하지 않는다.

Semantic vector 검색은 `wiki.semanticSearchEnabled: true`와 실제 embedding backend 설정이 모두 있을 때만 실행된다. 현재 구현된 backend는 OpenAI-compatible embeddings API이며, 앱이 외부 `/v1/embeddings` Provider endpoint를 제공한다는 의미는 아니다. 기본값은 disabled이므로 별도 설정 전에는 BM25/trigram만 사용한다.

`wiki:search`는 `debug: true`를 받을 수 있으며 `hits`와 함께 `terms`, `bm25Query`, `trigramQuery`, `bm25Hits`, `trigramHits`, `semanticHits`, `mergedHits`, `timings`를 반환한다.

## 10. Workspace

Workspace 모드:

- `대화`: Wiki RAG 채팅
- `KB 생성`: 선택/전체 문서를 읽어 단일 Wiki 답변 문서 생성

대화 모드:

- 모델 선택과 모델 목록 새로고침
- 세션 프리셋 `Balanced`, `Deep Wiki`, `Fast`
- Wiki RAG 고정
- Stream on/off
- Wiki Top-K 조정
- Markdown 응답 렌더링
- SSE 스트리밍 표시
- 요청 중단
- payload 초과 시 규칙 기반 대화 압축 후 재시도
- RAG citation에서 Knowledge 문서 열기

세션 프리셋:

- `Balanced`: Wiki Top-K `20`
- `Deep Wiki`: Wiki Top-K `30`
- `Fast`: Wiki Top-K `8`

KB 생성 모드:

- 대상 레이어: `Raw + Wiki`, `Raw`, `Wiki`
- 실행 범위: `selected_sources`, `all_sources`
- Renderer는 scan unit을 `auto`로 전송한다. IPC/worker 계약은 `auto`, `section`, `article`, `heading`, `chunk`를 검증한다.
- 선택 또는 전체 문서를 순차적으로 읽어 근거 수집
- 수집한 근거를 Markdown 답변으로 합성
- 결과를 `wiki/queries/*.md` 계열 Wiki 문서로 저장
- 결과 복사, 문서 저장, 이전 실행 다시 열기

## 11. Admin

Admin에서 저장 가능한 주요 범주:

- Provider request body limit, upstream timeout, rate limit
- 업스트림 Base URL
- 업스트림 token
- 기본 모델과 model metadata
- 기본 RAG 활성화 값
- Wiki Top-K 기본값
- Semantic embedding backend/model/dimensions/base URL과 vector 재색인
- 총 context budget
- Wiki context budget
- final context chunk count
- reverse packing
- source diversity cap
- 지식 분석 설정
- logging level과 rotate 정책
- Wiki System의 `schema.md`, `log.md`

`listenHost`와 `port`는 설정 파일 기본값에 있지만 현재 Admin UI의 hot reload 저장 흐름에서는 주로 request limit/timeout/rate limit, RAG, semantic embedding, upstream, logging 값을 다룬다. Base URL 저장과 token 저장은 별도 액션이고, token은 config JSON이 아니라 암호화 secret file에 저장된다.

Diagnostics:

- job 목록
- active/failed/completed 필터
- job ID 기반 취소
- history snapshot
- runtime status
- jobs/config raw diagnostics

## 12. 기본값

RAG 기본값:

- enabled default: `true`
- total context chars: `64000`
- Wiki context chars: `52000`
- Wiki Top-K default: `20`
- final context chunk count: `20`
- reverse packing: `true`
- source diversity cap: `2`
- context compaction: `enabled`
- LLM compaction: `false`
- compaction target chars: `1800`
- long-context synthesis: `enabled`

Wiki 기본값:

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
- vector sync mode: `after_commit`

## 13. 설치와 실행

```bash
npm install
npm run start
```

전체 빌드:

```bash
npm run build
```

마크다운 뷰어 TSX를 수정했다면:

```bash
npm run build:chat-viewer
```

네이티브 모듈 재빌드가 필요하면:

```bash
npm run rebuild:native
```

패키징:

```bash
npm run dist:win
npm run dist:win:portable
npm run dist:linux
```

## 14. 검증 명령

전체:

```bash
npm run smoke:all
```

대표 개별 검증:

```bash
npm run smoke:config
npm run smoke:history
npm run smoke:electron-security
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
npm run smoke:openwebui:e2e
```

## 15. 중요한 주의사항

- Workspace 채팅 RAG는 Wiki page만 기본 검색 대상으로 사용한다.
- raw source는 Knowledge에서 관리하고, 기본 채팅 RAG에는 직접 주입되지 않는다.
- 현재 Workspace UI는 agentic chat을 기본으로 켜지 않는다.
- Provider-level agentic mode는 외부 요청 metadata로 명시적으로 켜야 한다.
- FTS 전 exact SQL 검색은 수행하지 않는다.
- BM25는 `body_markdown`까지 검색하고, 특수문자 보강은 trigram sidecar가 담당한다.
- vector 검색은 실제 embedding backend가 설정된 경우에만 동작하며, 실패해도 BM25/trigram 검색은 계속 동작한다.
- Job 상태는 메모리 기반이므로 앱을 재시작하면 작업 목록은 초기화될 수 있다.
- Provider key와 upstream token은 커밋하지 않는다.
- Electron 보안 기본값을 약화하지 않는다.
