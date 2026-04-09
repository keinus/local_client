# PRD / Current Implementation Spec

- 기준 버전: `local-rag-electron 0.2.3`
- 문서 기준일: `2026-04-09`
- 분석 기준: 현재 저장소 코드 전체와 빌드 스크립트
- 문서 목적: 제품 개요 문서이면서 동시에 "현재 구현 기준의 개발 문서" 역할을 한다.
- 작성 원칙:
  - 계획보다 현재 구현을 우선한다.
  - UI에 있는 기능과 코드에만 있는 기능을 분리한다.
  - 빌드/배포/운영 시 실제로 헷갈리는 지점을 명시한다.

## 1. 제품 한줄 요약

Local RAG Electron은 하나의 Electron 앱 안에서 아래를 동시에 제공하는 로컬 지식 기반 작업 앱이다.

- 로컬 OpenAI 호환 Provider 서버
- 업스트림 LLM 연결 및 모델 카탈로그 조회
- 문서 KB 수집/색인/검색
- 코드 KB 저장/레포 인덱싱/검색
- 로컬 설정/시크릿/로그/히스토리 관리

## 2. 제품 목표와 비목표

## 2.1 목표

- 외부 클라이언트나 내부 renderer가 붙을 수 있는 로컬 OpenAI 호환 진입점을 제공한다.
- 데스크톱 UI에서 문서와 코드를 넣고 곧바로 질문할 수 있게 한다.
- 설정, 시크릿, 로그, 히스토리, KB 데이터를 모두 로컬 파일로 관리한다.
- 문서 검색과 코드 검색을 분리하되, 최종 채팅에는 하나의 컨텍스트로 합쳐 넣는다.

## 2.2 현재 비목표

- 다중 KB 생성/선택 UI
- OpenAI `responses` / `embeddings` / `files` API 제공
- PDF 수집과 파싱
- 영구 Job queue
- 멀티유저/원격 협업
- Provider host/port를 UI에서 바꾸는 운영 콘솔

## 3. 제품 스냅샷

현재 구현의 성격을 먼저 요약하면 아래와 같다.

- Provider API는 `GET /v1/models`, `POST /v1/chat/completions` 두 개만 제공한다.
- 채팅은 항상 로컬 Provider를 통해 간다. renderer가 업스트림을 직접 호출하지 않는다.
- UI는 항상 `default` 문서 KB와 `default` 코드 KB를 사용한다.
- 문서 검색은 LanceDB dense + SQLite FTS5 sparse + JSON fallback 구조다.
- 코드 검색은 SQLite FTS5 우선, 실패 시 JSON fallback 구조다.
- 잡(Job)은 메모리 기반이며 재시작 시 사라진다.
- 히스토리는 JSON 파일에 영구 저장된다.
- 마지막 활성 스레드는 앱 재시작 후 복원된다.

## 4. 런타임 아키텍처

## 4.1 프로세스 구성

### Main Process

책임:

- 데이터 루트 준비
- 설정 로드
- 시크릿 로드
- 로그 초기화
- 히스토리 스토어 초기화
- 로컬 Provider 서버 시작
- IPC handler 등록
- Electron 창 생성

핵심 파일:

- `main.js`

### Preload

책임:

- 안전한 renderer 브리지 제공
- IPC invoke API 노출
- 스트리밍 이벤트 구독 API 노출

핵심 파일:

- `preload.js`

### Renderer

책임:

- 4개 메인 뷰 렌더링
- 채팅 / 세션 / 수집 / 운영 / 설정 UI
- 로컬 상태 관리
- 스트리밍 응답 표시

핵심 파일:

- `renderer/index.html`
- `renderer/app.js`
- `renderer/styles.css`
- `renderer/chat-markdown-viewer.jsx`

### Worker Threads

현재 worker는 아래 세 종류다.

- `docIngestWorker`
- `codeIndexWorker`
- `ragWorker`

worker pool은 없다.  
요청 또는 Job마다 새 worker를 만들고 종료한다.

## 4.2 부팅 순서

부팅 순서는 대략 아래와 같다.

1. `dataRoot = dirname(process.execPath)/data` 계산
2. 쓰기 가능 여부 확인
3. 디렉터리 레이아웃 생성
4. 런타임 설정 로드
5. `docStoreMode=lancedb_required`이면 LanceDB 사용 가능 여부 확인
6. Provider key 로드 또는 생성
7. 업스트림 토큰 로드
8. logger 생성
9. history store 생성
10. 기본 KB 디렉터리 seed
11. Provider 서버 시작
12. IPC 등록
13. BrowserWindow 생성

## 4.3 BrowserWindow 정책

`BrowserWindow` 강제값:

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`

보안 동작:

- `will-navigate` 차단
- 새 창 열기 차단
- `ALLOWED_EXTERNAL_ORIGINS`에 있는 origin만 `shell.openExternal` 허용

창 크기 정책:

- 선호 크기: `1480 x 920`
- 최소 기준: `1180 x 760`
- 실제 디스플레이 작업 영역에 맞춰 자동 clamp

## 4.4 데이터 루트 계약

고정 규칙:

```text
dirname(process.execPath)/data
```

이 규칙의 의미:

- 패키지 앱: 실행 파일 옆에 데이터가 쌓인다.
- 개발 실행: Electron 바이너리 폴더 기준으로 쌓인다.
- 스모크 스크립트: Node 바이너리 폴더 기준으로 쌓일 수 있다.

## 5. 모듈별 책임

## 5.1 `src/config.js`

책임:

- 기본 설정 생성
- 설정 병합
- 설정 검증
- 설정 저장

주요 기본값:

- `provider.listenHost = 127.0.0.1`
- `provider.port = 17373`
- `provider.requestBodyMaxBytes = 1048576`
- `provider.upstreamTimeoutMs = 60000`
- `provider.rateLimitRpm = 0`
- `rag.enabledDefault = true`
- `rag.contextMaxCharsTotal = 24000`
- `rag.contextDocsMaxChars = 14000`
- `rag.contextCodeMaxChars = 10000`
- `rag.docTopKDefault = 8`
- `rag.codeTopKDefault = 8`
- `docIngest.docStoreMode = lancedb_required`
- `docIngest.urlMaxBytes = 20MB`
- `docIngest.redirectLimit = 5`
- `docIngest.connectTimeoutMs = 5000`
- `docIngest.readTimeoutMs = 30000`
- `logging.level = INFO`
- `logging.rotateMaxBytes = 20MB`
- `logging.rotateMaxFiles = 5`

## 5.2 `src/secretStore.js`

책임:

- Provider key 생성/로드
- 업스트림 토큰 저장/로드
- 마스터 키 관리
- AES-256-GCM 기반 암복호화

특징:

- 시크릿은 `data/secrets/*.bin` JSON payload로 저장
- 마스터 키는 `local_secret_key.bin`
- legacy/plain secret는 읽는 시점에 현재 포맷으로 마이그레이션

## 5.3 `src/historyStore.js`

책임:

- thread 목록 저장
- message 목록 저장
- 마지막 활성 thread 저장

저장 파일:

- `data/chat-history.json`

특징:

- store mode는 현재 항상 `json`
- 새 thread도 메시지 없이 유지 가능
- `last_active_thread_id`를 별도로 기록

## 5.4 `src/logger.js`

책임:

- 파일 로그 기록
- 레벨 필터링
- 로그 로테이션

출력 파일:

- `data/logs/app.log`

## 5.5 `src/providerServer.js`

책임:

- 로컬 HTTP Provider 서버 제공
- 인증
- 모델 목록 프록시 / fallback
- 채팅 검증
- RAG 컨텍스트 결합
- 업스트림 프록시 또는 mock 응답
- 히스토리 저장
- rate limiting

## 5.6 `src/modelCatalog.js`

책임:

- 모델 카탈로그 URL 정규화
- `/api/v1/models`, `/v1/models` 경로 탐색
- 모델 메타데이터 정규화
- fallback catalog 생성

## 5.7 `src/docIngest.js` + `src/docChunker.js` + `src/docKbStore.js`

책임:

- 텍스트 / 파일 / URL 문서 수집
- HTML 본문 추출
- 문서 parent/child chunk 생성
- 임베딩 생성
- LanceDB / SQLite / JSON 저장
- dense / sparse 검색

구현 포인트:

- parent chunk와 child chunk를 분리 저장
- contextual text 생성
- 문서 source URI 기준 재수집/교체 가능

## 5.8 `src/codeIndexer.js` + `src/codeKbStore.js`

책임:

- 수동 코드 저장
- 레포 walk
- 코드 chunk 생성
- SQLite FTS 인덱싱
- manifest 기반 증분 인덱싱
- JSON fallback export

## 5.9 `src/knowledgeManager.js`

책임:

- 문서 목록/상세 요약 생성
- 문서 수정/재수집/삭제
- 수동 코드 항목 CRUD
- 인덱싱된 레포 목록/삭제

## 5.10 `src/jobManager.js`

책임:

- 메모리 기반 job 상태 관리
- 상태 이력 저장
- 취소 요청 처리

특징:

- 최대 `500`개 유지
- 앱 종료 시 사라짐

## 6. 현재 UI 명세

## 6.1 전역 네비게이션

모든 화면 공통으로 제공되는 요소:

- 메뉴 전환
- 새 대화
- 대화 검색
- 최근 thread 리스트
- 현재 thread 표시
- 요약 카드(`Upstream`, `Knowledge`, `Jobs`)

## 6.2 Workspace

현재 실제 DOM 기준으로 `Workspace`는 "세션 조정 + 채팅" 구조다.

### 상단 Session 패널

실제 노출 컨트롤:

- 모델 선택
- 모델 새로고침
- 세션 프리셋
- `RAG 사용`
- `스트리밍 응답`
- `문서 Top-K`
- `코드 Top-K`

현재 세션 프리셋:

- `balanced`
- `docs`
- `code`
- `fast`

세부 값:

- `balanced`: `true / 8 / 8`
- `docs`: `true / 12 / 4`
- `code`: `true / 4 / 12`
- `fast`: `false / 4 / 4`

### 하단 채팅 패널

실제 노출 기능:

- 채팅 메시지 리스트
- 프롬프트 입력
- `보내기`
- `비우기`
- 상태 notice

현재 UX 포인트:

- 마지막 활성 thread 복원
- 스트리밍 중 pending assistant bubble 표시
- `Enter` 전송, `Shift+Enter` 줄바꿈
- assistant 메시지는 Markdown renderer 사용

Renderer markdown 뷰어 기능:

- GFM
- 줄바꿈 보존
- heading slug
- heading anchor
- syntax highlight
- Mermaid 렌더링
- 복사 버튼

### 현재 Workspace의 제약

- KB 선택 UI 없음
- model 외의 고급 sampling 파라미터 UI 없음
- thread title 편집 UI 없음
- multi-profile upstream UI 없음

## 6.3 Knowledge

`Knowledge`는 `docs/code` 탭과 목록/상세/추가 모달 구조다.

### 문서 탭

실제 가능한 일:

- 문서 검색
- 문서 목록 선택
- 문서 편집
- 문서 삭제
- 문서 추가 모달 열기

문서 추가 모달 모드:

- `Text`
- `File`
- `URL`

문서 상세 수정 규칙:

- `paste` source: 제목, 태그, 본문 수정 가능
- `file`, `url` source: 제목/태그 수정 가능, 원본에서 다시 수집 가능

### 코드 탭

실제 가능한 일:

- 수동 코드 검색
- 수동 코드 편집/삭제
- 레포 목록 선택
- 빠른 인덱싱
- 전체 재인덱싱
- 레포 인덱스 제거

코드 추가 모달 모드:

- `Manual`
- `Repo`

### 현재 Knowledge UI의 중요한 성격

- 기본 UI는 direct IPC 호출 중심
- job API는 존재하지만 stock UI가 거의 사용하지 않음
- 결과는 spinner보다 notice / JSON preview 형태로 확인하는 구조

## 6.4 Operations

실제 제공 기능:

- Job 목록 표시
- 상태 필터
- Job ID 직접 취소
- 카드 내 개별 취소
- 히스토리 스냅샷 갱신
- 런타임 상태 갱신
- Raw diagnostics 표시

현재 의미:

- 운영 화면은 존재하지만 stock UI가 job API를 많이 사용하지 않음
- 따라서 현재는 "작업 큐 콘솔"보다 "운영 진단 화면" 성격이 더 큼

## 6.5 Admin

실제 편집 가능한 설정:

- `upstream.baseUrl`
- `provider.upstreamTimeoutMs`
- `upstream.model`
- `rag.enabledDefault`
- `rag.docTopKDefault`
- `rag.codeTopKDefault`
- `rag.contextMaxCharsTotal`
- `rag.contextDocsMaxChars`
- `rag.contextCodeMaxChars`
- `docIngest.docStoreMode`
- `docIngest.urlMaxBytes`
- `docIngest.redirectLimit`
- `docIngest.connectTimeoutMs`
- `docIngest.readTimeoutMs`
- `logging.level`
- `logging.rotateMaxBytes`
- `logging.rotateMaxFiles`

현재 UI에서 수정할 수 없는 설정:

- `provider.listenHost`
- `provider.port`
- `provider.requestBodyMaxBytes`
- `provider.rateLimitRpm`
- `upstream.profileId`

토큰 동작:

- 저장 즉시 암호화 파일에 기록
- Admin 모델 카탈로그 동기화에는 즉시 사용 가능
- Provider의 applied token 경로는 앱 재시작 후 확실히 반영

## 7. 채팅 / Provider / RAG 상세 스펙

## 7.1 Provider API

엔드포인트:

- `GET /v1/models`
- `POST /v1/chat/completions`

인증:

- `Authorization: Bearer <provider_key>`

## 7.2 모델 목록 동작

`GET /v1/models` 처리 규칙:

- 업스트림 base URL이 없으면 fallback model catalog 반환
- 업스트림이 있으면 모델 카탈로그를 프록시
- 실패 시 `502` 또는 `504`

정규화 메타데이터:

- `id`
- `label`
- `description`
- `ownedBy`
- `parameterSize`
- `quantization`
- `family`
- `families`
- `format`
- `tokenizer`
- `contextWindow`
- `maxOutputTokens`

## 7.3 채팅 요청 검증

현재 `POST /v1/chat/completions`는 아래를 검증한다.

- `model` 필수
- `messages` 필수
- 허용 role: `system | user | assistant | tool`
- `content`는 string 또는 text-part array
- `stream`은 boolean
- `n`은 양의 정수, `n > 1` 금지
- `temperature`는 `0..2`
- `top_p`는 `(0, 1]`
- `max_tokens`는 양의 정수
- `stop`은 `string | string[]`
- `metadata.rag.doc_top_k`, `metadata.rag.code_top_k`는 양의 정수

## 7.4 KB 선택 규칙

우선순위:

- header
- body metadata
- default

현재 사용되는 헤더/메타:

- `x-kb-id`
- `x-code-kb-id`
- `metadata.kb_id`
- `metadata.code_kb_id`

하지만 현재 stock UI는 항상 아래를 보낸다.

- `kb_id = default`
- `code_kb_id = default`

## 7.5 RAG 처리 흐름

RAG가 켜져 있으면:

1. 마지막 user 메시지에서 query 추출
2. `ragWorker` 실행
3. 문서 hit / 코드 hit 검색
4. 관련도 기준 필터링
5. 예산에 맞게 context clipping
6. system message 형태로 주입
7. 업스트림으로 전달

컨텍스트 기본 예산:

- 총 `24000`
- 문서 `14000`
- 코드 `10000`

Top-K 기본값:

- 문서 `8`
- 코드 `8`

Provider는 Top-K를 최종적으로 `1..20` 범위로 clamp한다.

## 7.6 업스트림 프록시 vs mock 응답

업스트림이 설정되면:

- `/api/chat/completions`
- `/v1/chat/completions`
- `/api/v1/chat/completions`

경로를 순차 시도한다.

업스트림이 없으면:

- JSON 응답 또는 SSE mock stream을 반환
- 기본 assistant 텍스트는  
  `MVP 로컬 응답입니다. 현재 upstream 미설정 상태입니다.`

## 7.7 히스토리 저장 규칙

채팅 성공 시 thread 히스토리에 아래가 저장된다.

- user 메시지
- assistant 메시지
- streamed 여부
- source(`upstream` / `mock`)
- req_id / client_request_id 등 메타

streaming일 때도 최종 assistant 텍스트를 history에 남긴다.

## 7.8 Renderer 측 보호 로직

Renderer는 아래 보호 로직을 가진다.

- streaming SSE delta 누적 표시
- payload 과대(`413`) 시 history compaction fallback
- 현재 thread 기준 메시지 자동 복원
- active thread를 localStorage + history store 양쪽에 저장

## 8. 문서 수집 스펙

## 8.1 입력 종류

- text
- file
- url

## 8.2 파일 허용 규칙

허용 확장자:

- `.txt`
- `.md`
- `.markdown`

그 외 파일은 `unsupported_file_type` 오류로 거부된다.

## 8.3 URL 허용 규칙

허용 content-type:

- `text/plain`
- markdown 계열
- `text/html`
- `application/xhtml+xml`

금지:

- PDF
- 알 수 없는 바이너리 타입

기본 제한:

- 최대 크기 `20MB`
- redirect `5`
- connect timeout `5000ms`
- read timeout `30000ms`

## 8.4 문서 청킹 구조

문서 청킹은 parent/child 2계층이다.

- child target tokens: `520`
- child max tokens: `720`
- child max chars: `3200`
- parent target tokens: `900`
- parent max tokens: `1400`
- parent max chars: `6400`
- overlap ratio: `0.15`

저장되는 대표 필드:

- `source_uri`
- `source_type`
- `title`
- `section_path`
- `excerpt`
- `body_text`
- `contextual_text`
- `vector`
- `token_count`

## 8.5 문서 검색 구조

문서 검색은 아래 조합이다.

- dense: LanceDB 또는 JSON vector fallback
- sparse: SQLite FTS5 또는 JSON keyword fallback
- fuse: RRF
- expand: parent/neighbor context 확장
- collapse: source/parent 단위 중복 정리

## 9. 코드 인덱싱 스펙

## 9.1 입력 종류

- manual snippet
- repo index

## 9.2 레포 walk 규칙

포함 확장자:

- `.py`, `.js`, `.ts`, `.java`, `.kt`, `.go`, `.rs`, `.cpp`, `.c`, `.h`, `.cs`
- `.sql`, `.yaml`, `.yml`, `.toml`, `.json`, `.xml`, `.ini`
- `.sh`, `.ps1`, `.bat`, `.cmd`, `.md`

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

제외 조건:

- 파일 크기 `2MB` 초과

## 9.3 코드 청킹

기본 코드 chunk 규칙:

- target line count: `120`
- overlap: `20`
- snippet 최대 길이: `8000 chars`

저장 필드:

- `path`
- `start_line`
- `end_line`
- `language`
- `symbols`
- `snippet`
- `source_type`

## 9.4 코드 검색 구조

우선순위:

1. SQLite FTS / trigram
2. JSON fallback

현재 repo 인덱싱은 manifest를 이용해 증분 처리한다.

- 신규 파일
- 변경 파일
- 삭제 파일
- 무변경 파일

결과 값에는 보통 아래가 포함된다.

- `indexed_new`
- `indexed_changed`
- `deleted`
- `unchanged`

## 10. 저장 모델

## 10.1 설정

파일:

- `data/app-config.json`

특징:

- 저장 시 secret은 제외
- validate 통과 후 저장
- applied / saved / defaults snapshot 비교 가능

## 10.2 시크릿

파일:

- `data/secrets/provider_key.bin`
- `data/secrets/openwebui_token_<profile>.bin`
- `data/secrets/local_secret_key.bin`

## 10.3 히스토리

파일:

- `data/chat-history.json`

대략적인 구조:

- `threads`
- `messages`
- `ui.last_active_thread_id`

## 10.4 문서 KB

예시 파일:

- `data/doc_kb/default/chunks.json`
- `data/doc_kb/default/parents.json`
- `data/doc_kb/default/index.sqlite`
- `data/doc_kb/default/lancedb/`

## 10.5 코드 KB

예시 파일:

- `data/code_kb/default/chunks.json`
- `data/code_kb/default/index.sqlite`
- `data/code_kb/default/index-manifest.json`

## 10.6 로그

파일:

- `data/logs/app.log`
- `data/logs/app.log.1`
- ...

## 11. IPC 표면

현재 preload는 `35`개의 invoke API와 `1`개의 stream 구독 API를 노출한다.

## 11.1 상태/설정

- `app:get-status`
- `config:get`
- `config:save`
- `upstream:token-meta`
- `upstream:save-token`

## 11.2 Provider

- `provider:test-chat`
- `provider:list-models`
- `provider:chat-stream` 이벤트

## 11.3 History

- `history:list`
- `history:list-threads`
- `history:set-active-thread`
- `history:meta`

## 11.4 KB / Knowledge

- `kb:add-doc`
- `kb:add-code`
- `kb:stats`
- `kb:list-doc-sources`
- `kb:update-doc-source`
- `kb:delete-doc-source`
- `kb:list-manual-code`
- `kb:save-manual-code`
- `kb:delete-manual-code`
- `kb:list-indexed-repos`
- `kb:remove-indexed-repo`
- `kb:reset-doc`
- `kb:reset-code`

## 11.5 Direct ingest / index

- `doc:ingest-text`
- `doc:ingest-file`
- `doc:ingest-url`
- `code:index-repo`

## 11.6 Job API

- `job:start-doc-ingest-url`
- `job:start-doc-ingest-text`
- `job:start-doc-ingest-file`
- `job:start-code-index-repo`
- `job:get`
- `job:list`
- `job:cancel`

현재 stock renderer는 이 Job API를 전부 적극적으로 쓰지 않는다.  
이 점이 현재 제품의 중요한 구현 특성이다.

## 12. 빌드 / 테스트 / 배포

## 12.1 주요 npm 스크립트

- `npm run start`
- `npm run build:chat-viewer`
- `npm run rebuild:native`
- `npm run dist:win`
- `npm run dist:win:portable`
- `npm run dist:linux`
- `npm run smoke:all`

## 12.2 채팅 뷰어 번들

`renderer/chat-markdown-viewer.bundle.js`는 아래에서 재빌드된다.

- `prestart`
- `beforeBuild`
- 필요 시 수동 `npm run build:chat-viewer`

## 12.3 Windows 패키징

패키징 설정 핵심:

- `productName = LocalRag`
- `asar = true`
- `asarUnpack`에 `.node`, `better-sqlite3`, `@lancedb`
- `win.target = [nsis, portable]`
- NSIS 설치형 파일명: `*-setup.exe`
- portable 파일명: `*-portable.exe`

## 12.4 네이티브 모듈 패키징 전략

`beforeBuild`:

- 채팅 뷰어 번들 생성
- 타깃 플랫폼/아키텍처에 맞는 LanceDB 네이티브 패키지 설치 또는 재사용

`afterPack`:

- 타깃 외 LanceDB 네이티브 패키지 제거
- 최종 산출물 안에 필요한 `.node` 존재 여부 검증

## 12.5 스모크 테스트

`smoke:all`은 현재 아래 성격의 검증을 순서대로 수행한다.

- Provider validation
- paths
- job manager
- embedder/doc
- lancedb
- IPC contract
- Electron security
- history
- config
- logger
- context
- knowledge manage
- indexer
- KB reset
- doc atomic / reindex / hybrid / url html

## 12.6 현재 빌드 시 주의사항

Windows 빌드 권장 환경:

- native Windows

이유:

- `better-sqlite3`, `@lancedb/lancedb`는 네이티브 모듈
- NSIS / portable 패키징은 WSL에서 불안정할 수 있음

현재 알려진 주의사항:

- `npm run dist:win:portable`는 WSL/Linux에서 환경에 따라 `*.nsis.7z` intermediate archive 오류가 날 수 있다.
- 따라서 문서상 지원 명령은 존재하지만 실무적으로는 native Windows 빌드를 권장한다.

## 13. 현재 한계와 후속 과제

현재 한계:

- UI는 단일 default KB만 사용
- PDF 수집 없음
- Job 영구 저장 없음
- Provider host/port/rate limit/profileId UI 없음
- stock UI는 job API를 거의 사용하지 않음
- 다중 업스트림 profile UI 없음
- 설치 경로 쓰기 권한이 없으면 앱이 바로 실패

자연스러운 다음 단계:

- 다중 KB 선택 UI
- job 기반 Knowledge UI 옵션
- PDF 수집
- Provider 운영 설정 UI
- persistent job store
- build pipeline 안정화, 특히 WSL 기반 Windows portable 빌드
