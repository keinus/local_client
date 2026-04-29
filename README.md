# Local RAG Electron

- 기준 버전: `local-rag-electron 0.2.7`
- 문서 기준일: `2026-04-22`
- 기준 소스: `main.js`, `preload.js`, `renderer/*`, `src/*`, `scripts/*`, `package.json`
- 문서 원칙: 계획이 아니라 "현재 저장소에 실제로 구현되어 있는 것"만 설명한다.

Local RAG Electron은 하나의 Electron 데스크톱 앱 안에 아래 기능을 묶은 로컬 작업 환경이다.

- 로컬 OpenAI 호환 Provider 서버
- 업스트림 모델 연결과 모델 카탈로그 조회
- 문서 KB 수집, 저장, 검색
- 코드 KB 저장, 레포 인덱싱, 검색
- 지식 정리 분석과 대량 조회
- 로컬 설정, 시크릿, 로그, 히스토리, 작업 상태 관리

관련 문서:

- [PRD](./prd.md)
- [Manual](./manual.md)

## 1. 지금 이 프로젝트가 제공하는 것

현재 구현은 "로컬 게이트웨이 + 지식 수집 UI + 검색 주입 + 작업 관리" 조합에 가깝다.

- Renderer는 업스트림 LLM을 직접 호출하지 않는다.
- 모든 채팅 요청은 로컬 Provider `POST /v1/chat/completions`를 거친다.
- 문서 KB와 코드 KB는 현재 UI 기준으로 항상 `default` KB를 사용한다.
- 문서 KB는 dense + sparse hybrid 구조이고 fallback 경로가 있다.
- 코드 KB는 manual snippet과 indexed repo를 동시에 지원한다.
- 무거운 작업은 worker thread로 분리된다.
- Job 상태는 메모리 기반이며 앱 재시작 시 초기화된다.
- 채팅 히스토리와 KB 데이터는 파일에 남는다.

## 2. 화면 구성 요약

현재 메인 네비게이션에 노출되는 화면은 3개다.

- `Workspace`
- `Knowledge`
- `Admin`

코드상으로는 `Operations` 화면도 구현되어 있지만, 현재 `MENU`에는 연결되어 있지 않아 기본 사이드바에서는 직접 진입할 수 없다. 즉, Operations는 "내부 구현은 있으나 현재 주 네비게이션에는 미노출" 상태다.

### Workspace

- 일반 채팅 모드
- 대량 조회(Bulk Query) 모드
- 모델 선택
- 세션 단위 RAG on/off
- 세션 단위 stream on/off
- 세션 단위 문서/코드 Top-K 조정
- 최근 thread 또는 bulk run 전환

### Knowledge

- 문서 라이브러리 탐색
- 문서 추가: 직접 입력, 파일, URL
- 문서 수정/재수집/재색인/삭제
- 수동 코드 저장
- 레포 인덱싱
- 코드 수정/재색인/삭제
- 문서 자동 정리 실행

### Admin

- 업스트림 Base URL
- 기본 모델
- Bearer Token 저장
- 기본 RAG 정책
- 문서 수집 기본 정책
- 지식 정리 기본 정책
- 고급 Retrieval/분석/네트워크/로그 설정

## 3. 런타임 아키텍처

### 3.1 프로세스 구성

#### Main Process

주요 책임:

- 데이터 루트 생성
- 설정 로드
- 시크릿 로드
- 로그 준비
- 히스토리 스토어 준비
- 기본 KB seed 생성
- 로컬 Provider 서버 시작
- IPC 등록
- BrowserWindow 생성

핵심 파일:

- `main.js`

#### Preload

주요 책임:

- `window.appApi` 브리지 노출
- 안전한 IPC invoke 래핑
- 채팅 스트림 이벤트 구독 API 제공

핵심 파일:

- `preload.js`

#### Renderer

주요 책임:

- 모든 UI 렌더링
- 세션 상태 관리
- 채팅/대량 조회/지식 관리/관리자 설정 UI
- 작업 진행 상태 표시

핵심 파일:

- `renderer/index.html`
- `renderer/app.js`
- `renderer/styles.css`
- `renderer/chat-markdown-viewer.jsx`

#### Worker Threads

현재 저장소에서 실사용되는 worker:

- `src/workers/docIngestWorker.js`
- `src/workers/codeIndexWorker.js`
- `src/workers/ragWorker.js`
- `src/workers/analysisWorker.js`
- `src/workers/bulkQueryWorker.js`

특징:

- worker pool은 없다.
- 작업 시작 시 worker를 만들고 종료 시 정리한다.
- UI는 job polling으로 상태를 갱신한다.

### 3.2 보안 기본값

Electron 창은 아래 값을 강제한다.

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`

추가 동작:

- `will-navigate` 차단
- 새 창 열기 차단
- `ALLOWED_EXTERNAL_ORIGINS`에 등록된 `http/https origin`만 외부 브라우저 열기 허용

## 4. 데이터 저장 위치

이 프로젝트는 OS 기본 사용자 데이터 폴더를 쓰지 않는다. 항상 아래 규칙을 쓴다.

```text
dirname(process.execPath)/data
```

즉, 실행 바이너리 옆에 `data/`가 생긴다.

### 실행 방식별 흔한 위치

- 패키지 앱 실행: 설치/포터블 실행 파일 옆 `data/`
- `npm run start`: 보통 `<repo>/node_modules/electron/dist/data/`
- Node 스모크 스크립트 실행: Node 바이너리 기준 `data/`

### 주요 파일/폴더

- 설정: `data/app-config.json`
- 히스토리: `data/chat-history.json`
- 로그: `data/logs/app.log`
- 부팅 실패 로그: `data/logs/bootstrap-error.log`
- Provider key: `data/secrets/provider_key.bin`
- 업스트림 토큰: `data/secrets/openwebui_token_<profile>.bin`
- 문서 KB: `data/doc_kb/<kb_id>/`
- 코드 KB: `data/code_kb/<code_kb_id>/`
- 번들 모델 리소스 루트: 패키징 시 `models/`

## 5. Provider 서버 상세

로컬 Provider는 OpenAI 호환 HTTP 인터페이스를 일부 구현한다.

### 제공 엔드포인트

- `GET /v1/models`
- `POST /v1/chat/completions`

### 인증

- `Authorization: Bearer <providerKey>` 필요
- Provider key는 앱이 로컬에서 생성/보관한다.

### 채팅 요청 처리 흐름

1. 요청 본문 검증
2. rate limit 검사
3. KB 선택과 Top-K 계산
4. 필요 시 `ragWorker`로 문서/코드 검색
5. 검색 결과를 system message 컨텍스트로 삽입
6. 업스트림이 있으면 업스트림으로 전달
7. 업스트림이 없으면 로컬 mock 응답 반환
8. 사용자/어시스턴트 메시지를 히스토리에 저장

### 스트리밍

- `stream=false`: JSON 응답
- `stream=true`: SSE relay
- Renderer는 `provider:test-chat` IPC를 통해 스트림을 구독한다.
- 사용자 중단 시 `provider:abort-chat`로 fetch abort를 시도한다.

### 검증되는 요청 항목

- `model`
- `messages`
- `stream`
- `n`
- `temperature`
- `top_p`
- `max_tokens`
- `stop`
- `metadata.rag.doc_top_k`
- `metadata.rag.code_top_k`

### 현재 미구현/제한

- `n > 1`
- OpenAI Responses API
- function/tool calling 오케스트레이션
- embeddings/files API
- 멀티유저 권한 분리

## 6. 문서 KB 상세

### 입력 경로

- 직접 입력(`paste://...`)
- 파일 경로
- URL

### 파일 허용 형식

- `.txt`
- `.md`
- `.markdown`

### URL 수집 제약

- redirect 최대 `5`
- connect timeout `5000ms`
- read timeout `30000ms`
- 최대 다운로드 크기 `20MB`
- HTML 허용
- PDF 차단

### HTML 처리

- `script`, `style`, `noscript`, `template`, `svg` 제거
- `<title>` 추출
- block 요소 기준 개행 정리
- HTML entity decode

### 색인 흐름

1. 구조 기반 문서 chunking
2. parent/child chunk 생성
3. contextualization
4. embedding
5. dense/sparse 인덱스 업서트
6. JSON snapshot 저장

### 저장 특성

- `parents.json`, `chunks.json` 유지
- dense: LanceDB 우선
- sparse: SQLite FTS5 우선
- 실패 시 JSON fallback 경로 유지

### 문서 수정/재색인 정책

- 직접 입력 문서는 제목, 태그, 본문 직접 수정 가능
- 파일/URL 문서는 제목, 태그만 바꾸고 원본에서 다시 수집하는 방식
- embedding/contextualization 설정이 바뀌면 `reindex_required` 노출

## 7. 코드 KB 상세

### 수동 코드

- 파일 경로
- 언어
- 심볼 키워드
- 코드 스니펫

저장 시:

- manual entry로 저장
- contextualization + embedding 수행
- 코드 검색 경로에 즉시 반영

### 레포 인덱싱

포함 확장자:

- `.py`, `.js`, `.ts`, `.java`, `.kt`, `.go`, `.rs`, `.cpp`, `.c`, `.h`, `.cs`
- `.sql`, `.yaml`, `.yml`, `.toml`, `.json`, `.xml`, `.ini`
- `.sh`, `.ps1`, `.bat`, `.cmd`
- `.md`

제외 디렉터리:

- `.git`
- `node_modules`
- `dist`
- `build`
- `target`
- `out`
- `venv`
- `.venv`
- `__pycache__`

기타 제한:

- 파일 크기 `2MB` 초과는 스킵
- manifest 기반 증분 인덱싱
- 전체 재인덱싱 옵션 지원

### 코드 색인 흐름

1. 파일 스캔
2. SHA-256 비교
3. semantic code chunking
4. contextualization
5. embedding
6. SQLite/JSON snapshot 반영

## 8. Retrieval 품질 계층

현재 RAG는 단순 벡터 검색이 아니라 아래 계층을 가진다.

- query normalization
- query routing
- dense + sparse hybrid candidate 생성
- query expansion
- reranking
- no-answer suppression
- context packing

### 기본값

- embedding provider: `builtin_nomic`
- embedding model: `nomic-ai/nomic-embed-text-v1.5`
- contextualization provider: `heuristic`
- reranker provider: `openai_compatible`
- query expansion mode: `selective`
- query expansion provider: `openai_compatible`

### fallback

- embedding 실패 시 `fallback_to_builtin`
- reranker/query expansion 실패 시 `fallback_to_heuristic`

## 9. Workspace 기능 상세

### 채팅 모드

- 모델 선택
- 모델 목록 새로고침
- 세션 프리셋
- RAG on/off
- stream on/off
- 문서 Top-K
- 코드 Top-K
- Markdown 응답 렌더링
- SSE 스트리밍 표시
- 요청 중단
- payload 초과 시 대화 압축 재시도

### 대량 조회 모드

대량 조회는 일반 RAG와 목적이 다르다.

- 일반 RAG: 상위 일부 chunk를 뽑아 질문에 붙인다.
- 대량 조회: 선택한 문서를 순서대로 읽고 구조화된 결과를 만든다.

현재 제공 옵션:

- 출력 형식: `markdown_table`, `markdown_list`, `json`
- 스캔 단위: `auto`, `section`, `article`, `heading`, `chunk`
- 범위: `selected_sources`, `all_sources`
- 저장: `preview_only`, `derived_doc`

부가 기능:

- 문서 선택기
- 태그/유형 필터
- 선택 문서 순서 drag-and-drop
- 결과 복사
- 결과를 파생 문서로 저장
- 이전 bulk run 다시 열기

## 10. 지식 정리(Analysis)

문서 자동 정리는 현재 "문서 메타데이터 보강 + 파생 문서 생성" 기능이다.

### 입력

- 전체 문서 또는 선택 문서
- 선택적 goal 텍스트

### 내부 단계

1. planning
2. retrieving
3. reading
4. merging
5. follow-up query scheduling
6. result writeback

### 출력

- 문서별 요약
- 분석 태그
- 주제
- 엔티티
- 중복 문서 군집 정보
- 전역 요약 문서
- 중복 리포트 문서

### writeback mode

- `metadata`
- `derived_doc`
- `both`

## 11. 작업(Job) 시스템

현재 Job 종류:

- `doc_ingest_text`
- `doc_ingest_file`
- `doc_ingest_url`
- `code_index_repo`
- `knowledge_analyze`
- `bulk_query`

특징:

- 메모리 기반
- 최대 500개까지 유지
- 최근 순 정렬
- cancel flag 지원
- 상태 이력 저장

터미널 상태:

- `completed`
- `failed`
- `canceled`

## 12. 채팅 히스토리

히스토리는 `data/chat-history.json`에 저장된다.

저장 내용:

- thread 메타데이터
- 메시지 목록
- 마지막 활성 thread

특징:

- 빈 thread도 유지 가능
- 앱 재실행 후 마지막 thread 복원
- user/assistant 메시지 모두 저장
- provider source, stream 여부 같은 metadata 일부 저장

## 13. Admin에서 바꾸는 값들

자세한 사용법은 `manual.md`에 정리되어 있지만, 현재 저장 가능한 범주는 아래와 같다.

### 필수 연결 정보

- Base URL
- 기본 모델
- Bearer Token

### 기본 RAG 정책

- 기본 RAG 활성화
- 문서 Top-K 기본값
- 코드 Top-K 기본값
- 총 컨텍스트 글자수
- 문서/코드 컨텍스트 배분

### 문서 수집 정책

- `docStoreMode`
- URL 최대 크기
- redirect limit
- connect timeout
- read timeout

### 지식 정리 정책

- 기능 on/off
- `off | manual_only | auto`
- 분석 모델
- 최대 step/source/followup/parallel read
- 전역 요약/중복/엔티티/주제 토글

### Retrieval 세부 튜닝

- embedding provider/model/policy
- contextualization provider/model
- reranker on/off/provider/model/policy
- rerank candidate count
- final context chunk count
- reverse packing
- source diversity cap
- query expansion mode/provider/model/policy

## 14. 설치와 실행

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

## 15. 검증 명령

전체:

```bash
npm run smoke:all
```

대표 개별 검증:

```bash
npm run smoke:config
npm run smoke:history
npm run smoke:electron-security
npm run smoke:doc-hybrid
npm run smoke:code-hybrid
npm run smoke:knowledge-analysis
npm run smoke:workspace-ui
npm run smoke:openwebui:e2e
```

## 16. 현재 구현 기준의 중요한 주의사항

- 사이드바 메뉴에는 `Operations`가 보이지 않는다. 내부 뷰는 있지만 현재 주 UI에서 비노출이다.
- 개발 실행 시 데이터 경로가 리포 루트가 아니라 Electron 바이너리 옆일 수 있다.
- 문서 KB와 코드 KB는 현재 UI에서 `default`만 사용한다.
- Job 상태는 메모리 기반이므로 앱을 재시작하면 진행 상황 목록은 초기화된다.
- 파일/URL 문서는 본문 직접 수정이 아니라 재수집/재색인 방식이다.
- Admin의 일부 고급 입력은 자유 텍스트지만, 실제로는 코드가 기대하는 값만 넣는 것이 안전하다.

## 17. 이 저장소를 읽을 때 핵심 파일

- 앱 부팅: `main.js`
- 브리지: `preload.js`
- UI: `renderer/app.js`
- Provider 서버: `src/providerServer.js`
- 설정: `src/config.js`
- 문서 수집: `src/docIngest.js`
- 코드 인덱싱: `src/codeIndexer.js`
- 지식 관리: `src/knowledgeManager.js`
- 지식 정리: `src/knowledgeAnalysis.js`
- 대량 조회: `src/bulkQuery.js`
- 작업 관리: `src/jobManager.js`


  - Sources: 원본 자료를 추가하고 목록을 보는 곳입니다. 원본은 Wiki가 근거로 삼는 raw source입니다.
  - Wiki: 승인된 Wiki 페이지를 조회하는 곳입니다. 원본에서 파생된 요약, 개념, 합성 페이지를 읽습니다.
  - Drafts: LLM이 만든 변경안을 검토하고 승인하는 곳입니다. Wiki에 바로 쓰지 않고 diff를 보고 approve합니다.
  - Query: Wiki를 대상으로 질문하고 답변을 생성하는 곳입니다. 답변을 draft로 저장할 수도 있습니다.
  - Lint: Wiki 상태를 점검하는 곳입니다. 깨진 링크, 근거 부족, 오래된 증거 같은 문제를 찾습니다.
  - Schema: Wiki 작성 규칙과 구조를 담은 시스템 페이지입니다.
  - Index: 현재 Wiki의 색인 페이지입니다. 어떤 페이지와 주제가 있는지 보는 기준점입니다.
  - Log: Wiki 변경/질의/승인 같은 이벤트 로그를 보는 곳입니다.