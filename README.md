# Local RAG Electron

- 기준 버전: `local-rag-electron 0.2.8`
- 문서 기준일: `2026-05-04`
- 기준 소스: `main.js`, `preload.js`, `renderer/*`, `src/*`, `scripts/*`, `package.json`
- 문서 원칙: 계획이 아니라 현재 저장소에 실제로 구현되어 있는 것만 설명한다.

Local RAG Electron은 Electron 데스크톱 앱 안에 로컬 OpenAI 호환 Provider, LLM Wiki 관리 UI, Workspace RAG, Bulk query, 작업 상태 관리를 묶은 로컬 작업 환경이다.

관련 문서:

- [PRD](./prd.md)
- [Manual](./manual.md)

## 1. 제공 기능

현재 구현은 Wiki 중심 로컬 RAG 앱이다.

- 로컬 OpenAI 호환 Provider
- 업스트림 모델 연결과 모델 카탈로그 조회
- LLM Wiki page와 raw source 관리
- Workspace 채팅의 Wiki RAG 검색 주입
- 최근 RAG 검색 결과 디버그 표시
- Wiki 문서 대상 Bulk query
- Operations 화면의 job/status/history diagnostics
- 로컬 설정, 시크릿, 로그, 히스토리 저장

## 2. 화면 구성

현재 메인 메뉴는 네 개다.

- `Workspace`: 채팅, 세션 설정, Bulk query
- `Knowledge`: Wiki page와 raw source 관리
- `Operations`: job monitor, history snapshot, runtime status, raw diagnostics
- `Admin`: 업스트림 연결, 기본 RAG 정책, 분석/로그/네트워크 설정, Wiki system 문서

## 3. 런타임 아키텍처

### Main Process

핵심 파일: `main.js`

주요 책임:

- 데이터 루트 생성
- 설정과 시크릿 로드
- 로그 준비
- 히스토리 스토어 준비
- LLM Wiki 초기화
- 로컬 Provider 시작
- IPC 등록
- BrowserWindow 생성

### Preload

핵심 파일: `preload.js`

주요 책임:

- `window.appApi` 브리지 노출
- 안전한 IPC invoke 래핑
- 채팅 스트림 이벤트 구독 API 제공

### Renderer

핵심 파일:

- `renderer/index.html`
- `renderer/app.js`
- `renderer/styles.css`
- `renderer/chat-markdown-viewer.jsx`

주요 책임:

- Workspace/Knowledge/Operations/Admin UI 렌더링
- 세션 상태 관리
- 채팅, Bulk query, Wiki 관리, Admin 설정 처리
- RAG 검색 디버그 표시

### Worker Threads

실사용 worker:

- `src/workers/ragWorker.js`
- `src/workers/analysisWorker.js`
- `src/workers/bulkQueryWorker.js`

작업 시작 시 worker를 만들고 완료/실패/취소 시 정리한다. Job queue는 메모리 기반이다.

## 4. 데이터 저장 위치

런타임 데이터는 항상 아래 기준으로 저장된다.

```text
dirname(process.execPath)/data
```

주요 파일/폴더:

- 설정: `data/app-config.json`
- 히스토리: `data/chat-history.json`
- 로그: `data/logs/app.log`
- Provider key: `data/secrets/provider_key.bin`
- 업스트림 토큰: `data/secrets/openwebui_token_<profile>.bin`
- Wiki DB: `data/llm_wiki.sqlite`
- Wiki assets: `data/wiki_assets/`
- Wiki vector store: `data/lancedb/wiki_vectors/`
- Bulk query 결과: `data/bulk_query/<jobId>/`

개발 실행에서는 `<repo>/node_modules/electron/dist/data/`처럼 Electron 바이너리 옆에 데이터가 생길 수 있다.

## 5. Provider 서버

로컬 Provider는 OpenAI 호환 HTTP 인터페이스 일부를 제공한다.

엔드포인트:

- `GET /v1/models`
- `POST /v1/chat/completions`

특징:

- `Authorization: Bearer <providerKey>` 필요
- streaming/non-streaming 지원
- Workspace RAG 설정을 metadata로 반영
- 업스트림 설정이 없으면 mock response fallback
- `n > 1`, Responses API, Files API, Embeddings API는 미지원

## 6. Wiki KB

Knowledge는 두 탭으로 구성된다.

- `Wiki`: 승인된 Wiki page와 `index.md`를 조회하고 추가/수정/삭제한다.
- `Sources`: raw source를 추가/replace/delete하고, raw source에서 Wiki page를 생성한다.

시스템 문서:

- `schema.md`: Wiki 작성 규칙. Admin의 Wiki System 영역에서 편집한다.
- `log.md`: Wiki 변경/질의/승인 이벤트 로그. Admin에서 조회한다.
- `index.md`: Wiki 색인 페이지. Wiki viewer에서 기본으로 보여준다.

Workspace 채팅 RAG는 기본적으로 active Wiki page만 검색한다. raw source는 `includeRaw: false`로 제외되며, Wiki page 생성을 위한 원본 레이어로 취급한다.

## 7. Retrieval

현재 Wiki 검색은 복잡한 exact fallback 체인 대신 아래 흐름으로 단순화되어 있다.

1. query에서 주요 keyword를 추출한다.
2. `wiki_docs_fts`로 BM25 검색한다.
3. 특수문자 포함 term이 있으면 `wiki_docs_trigram_fts`로 보조 검색한다.
4. semantic search가 켜져 있으면 원문 query로 vector 검색한다.
5. BM25/trigram/semantic hit을 문서 ID 기준으로 병합한다.
6. context assembler가 source diversity, final context chunk count, reverse packing, context budget을 적용한다.

### 검색 대상

`wiki_docs_fts`는 다음 컬럼을 색인한다.

- `title`
- `summary`
- `body_text`
- `body_markdown`
- `tags_text`

`body_markdown`을 포함하므로 Markdown 원문에 있는 STIX ID, UUID, ATT&CK ID, CVE, 링크, 코드성 식별자를 검색할 수 있다.

FTS tokenizer는 `unicode61`이며 다음 문자를 token character로 보존한다.

```text
_-.:/@#%+~$
```

`wiki_docs_trigram_fts`는 `body_markdown`만 trigram tokenizer로 색인한다. 이 보조 인덱스는 token character 목록에 넣기 어려운 특수문자 조합을 원문 기반으로 찾기 위한 장치다.

### 검색 디버그

Workspace 상태 패널의 `최근 RAG 검색 결과`는 최근 입력에 대해 다음 정보를 보여준다.

- query
- 추출된 terms
- BM25 FTS query
- 최종 hit 목록
- hit별 path/title/source/score/summary

IPC의 `wiki:search`는 `debug: true`를 받을 수 있으며, `bm25Hits`, `trigramHits`, `semanticHits`, `mergedHits`까지 포함한 debug 객체를 반환한다.

## 8. Workspace

채팅 모드:

- 모델 선택
- 모델 목록 새로고침
- 세션 프리셋 `Balanced`, `Deep Wiki`, `Fast`
- RAG on/off
- Stream on/off
- Wiki Top-K
- Markdown 응답 렌더링
- SSE 스트리밍 표시
- 요청 중단
- payload 초과 시 대화 압축 재시도
- 최근 RAG 검색 결과 표시

프리셋:

- `Balanced`: RAG on, Wiki Top-K `8`
- `Deep Wiki`: RAG on, Wiki Top-K `14`
- `Fast`: RAG off, Wiki Top-K `4`

Bulk query 모드:

- 출력 형식: `markdown_table`, `markdown_list`, `json`
- 스캔 단위: `auto`, `section`, `article`, `heading`, `chunk`
- 범위: `selected_sources`, `all_sources`
- 저장: `preview_only`, `derived_doc`
- 결과 복사
- 결과를 파생 Wiki 문서로 저장
- 이전 bulk run 다시 열기

## 9. Admin

저장 가능한 주요 범주:

- Provider host/port/request body limit/rate limit
- 업스트림 Base URL
- 업스트림 token
- 기본 모델
- 기본 RAG 활성화
- Wiki Top-K 기본값
- 총 context budget
- Wiki context budget
- final context chunk count
- reverse packing
- source diversity cap
- agentic analysis 설정
- logging 설정
- Wiki System의 `schema.md`, `log.md`

Base URL 저장과 token 저장은 별도 액션이다. Token은 config JSON이 아니라 secret file에 저장된다.

## 10. 설치와 실행

```bash
npm install
npm run start
```

마크다운 뷰어 JSX를 수정했다면:

```bash
npm run build:chat-viewer
```

네이티브 모듈 재빌드가 필요하면:

```bash
npm run rebuild:native
```

## 11. 검증 명령

전체:

```bash
npm run smoke:all
```

대표 개별 검증:

```bash
npm run smoke:config
npm run smoke:history
npm run smoke:electron-security
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-rag-worker
npm run smoke:wiki-vector-sync
npm run smoke:ipc-contract
npm run smoke:knowledge-wiki-ui
npm run smoke:openwebui:e2e
```

## 12. 중요한 주의사항

- Workspace 채팅 RAG는 Wiki page만 기본 검색 대상으로 사용한다.
- raw source는 Knowledge에서 관리하고, 기본 채팅 RAG에는 직접 주입되지 않는다.
- FTS 전 exact SQL 검색은 수행하지 않는다.
- BM25는 `body_markdown`까지 검색하고, 특수문자 보강은 trigram sidecar가 담당한다.
- vector 검색은 optional이며 실패해도 BM25 검색은 계속 동작한다.
- Job 상태는 메모리 기반이므로 앱을 재시작하면 작업 목록은 초기화될 수 있다.
- Electron 보안 기본값인 `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`를 약화하지 않는다.

## 13. 핵심 파일

- 앱 부팅: `main.js`
- 브리지: `preload.js`
- UI: `renderer/app.js`
- Provider 서버: `src/providerServer.js`
- 설정: `src/config.js`
- RAG 기본값: `src/ragOptions.js`
- Context 조립: `src/contextAssembler.js`
- Wiki 저장소와 검색: `src/wikiStore.js`
- Wiki 벡터 저장소: `src/wikiVectorStore.js`
- 지식 정리: `src/knowledgeAnalysis.js`
- Bulk query: `src/bulkQuery.js`
- 작업 관리: `src/jobManager.js`
