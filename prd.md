# PRD v0.7 - Local RAG Electron

- 문서 기준일: 2026-04-01
- 기준 구현: `local-rag-electron 0.2.2`
- 검증 근거:
  - 저장소 전체 소스 재검토
  - `npm run smoke:all`
  - `npm run smoke:doc-url-html` 별도 재실행
  - Electron 앱 실기동 및 화면 캡처
- 문서 원칙:
  - 목표 상태가 아니라 현재 코드와 실행 결과를 기록한다.
  - UI에 없는 기능과 IPC/백엔드에만 존재하는 기능을 분리해서 적는다.

## 1. 제품 스냅샷

이 제품은 단일 Electron 데스크톱 앱이다. 현재 구현은 아래 4개 축을 하나의 실행 안에서 제공한다.

- 로컬 OpenAI 호환 Provider 서버
- upstream LLM 연결과 모델 카탈로그 조회
- 문서 KB 수집, 색인, 검색
- 코드 KB 저장, 레포 인덱싱, 검색

현재 구현의 핵심 성격:

- Provider는 `GET /v1/models`와 `POST /v1/chat/completions`만 제공한다.
- renderer UI는 `default` 문서 KB와 `default` 코드 KB만 사용한다.
- 문서 검색은 LanceDB dense 검색과 SQLite FTS5 sparse 검색을 섞는 하이브리드 구조다.
- 코드 검색은 SQLite FTS5(`code_fts`, `code_tri`)를 우선 사용하고, 불가 시 `chunks.json` fallback으로 내려간다.
- 채팅은 항상 로컬 Provider를 경유한다. renderer가 upstream을 직접 호출하지 않는다.
- Job 큐와 이력은 메모리 기반이며 앱 재시작 시 사라진다.

## 2. 목표와 비목표

### 2.1 목표

- 외부 클라이언트가 붙을 수 있는 로컬 OpenAI 호환 진입점을 제공한다.
- 데스크톱 UI에서 문서와 코드를 수집하고 바로 질의할 수 있게 한다.
- upstream URL, 토큰, 모델, RAG 기본 정책을 로컬에 저장한다.
- 설정, 시크릿, 히스토리, KB 스냅샷, 로그를 모두 로컬 파일로 유지한다.

### 2.2 비목표

- 다중 KB 생성/선택 UI
- `responses`, `embeddings`, `files` 등 추가 OpenAI API
- PDF 파일 파싱/인덱싱
- 코드/문서 reranker, 평가셋, 자동 튜닝
- 실행 중 Provider host/port/rate limit의 hot reload
- renderer에서 고급 세션 제어 UI 노출

## 3. 런타임 구조

### 3.1 프로세스와 책임

- `main process`
  - 데이터 루트 생성
  - 설정, 시크릿, 로그, 히스토리 로드
  - 로컬 Provider 서버 시작
  - IPC handler 등록
  - worker 생성과 종료 관리

- `renderer process`
  - `Workspace`, `Knowledge`, `Operations`, `Admin` 4개 화면 렌더링
  - 채팅, 문서/코드 수집, 운영 진단, 설정 저장 처리

- `preload`
  - `window.appApi` 노출
  - 현재 33개 invoke 채널과 1개 스트림 구독(`onChatStream`)을 브리지한다.

### 3.2 worker

현재 worker는 아래 3개다.

- `docIngestWorker`
- `codeIndexWorker`
- `ragWorker`

worker pool은 없고, 요청이나 job 단위로 새 worker를 만든다.

### 3.3 Electron 보안 기본값

`BrowserWindow`는 아래 값을 강제한다.

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`

추가 보안 동작:

- `will-navigate` 차단
- 새 창 열기 차단
- `ALLOWED_EXTERNAL_ORIGINS` 환경 변수에 등록된 origin만 `shell.openExternal` 허용

## 4. 실제 사용자 표면

### 4.1 전역 네비게이션

왼쪽 사이드바는 모든 화면에서 아래 기능을 제공한다.

- 뷰 전환
- 새 대화 생성
- 스레드 검색
- 현재/최근 스레드 목록

### 4.2 Workspace

현재 DOM 기준으로 실제 노출 기능:

- 모델 선택
- 모델 목록 새로고침
- 채팅 입력
- Enter 전송 / Shift+Enter 줄바꿈
- 대화 렌더링

실제 동작:

- 채팅은 `provider:test-chat` IPC를 통해 로컬 Provider HTTP 서버를 호출한다.
- 기본값은 스트리밍 응답이다.
- 응답 본문이 너무 커서 `413`이 나면 이전 대화를 요약 system message로 압축해 재시도한다.
- 스레드별 대화 이력은 `chat-history.json`에 누적된다.

현재 코드에는 아래 세션 상태와 프리셋 로직이 존재한다.

- `ragEnabled`
- `docTopK`
- `codeTopK`
- `stream`
- `balanced|docs|code|fast` 프리셋

하지만 현재 renderer DOM에는 이 값을 직접 바꾸는 컨트롤이 없다. 즉, 채팅 화면에서 사용자가 조작 가능한 것은 사실상 모델 선택과 프롬프트 입력뿐이다.

### 4.3 Knowledge

문서 탭의 실제 UI 기능:

- 텍스트/Markdown 직접 추가
- `.txt`, `.md`, `.markdown` 파일 수집
- URL 수집
- 문서 검색 필터
- paste 문서 직접 수정
- file/url 문서 제목/태그 수정 후 원본 재수집
- 문서 삭제

코드 탭의 실제 UI 기능:

- 수동 코드 스니펫 저장
- 저장된 수동 코드 수정/삭제
- 레포 빠른 인덱싱
- 레포 전체 재인덱싱
- 인덱싱된 레포 제거
- 코드 검색 필터

중요한 현재 제약:

- Knowledge 화면은 전부 direct IPC 호출을 사용한다.
- 현재 stock UI는 job 기반 인입/인덱싱 API를 호출하지 않는다.
- 따라서 기본 UI 사용만으로는 `Operations > Jobs`에 항목이 생기지 않을 수 있다.

### 4.4 Operations

실제 UI 기능:

- Job 목록 조회
- Job 상태 필터(`all`, `active`, `failed`, `completed`)
- Job ID 기반 취소
- 히스토리 요약 조회
- 런타임 상태 JSON 조회
- Raw diagnostics 노출

현재 의미:

- 화면 자체는 완성되어 있으나, job 생성은 별도 IPC나 향후 UI에 의존한다.
- direct 호출 위주의 현재 UI만 사용할 경우 운영 화면은 진단/상태 확인 용도가 더 크다.

### 4.5 Admin

현재 UI에서 수정 가능한 설정:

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

토큰 관련 실제 동작:

- Upstream token은 `data/secrets/openwebui_token_<profile>.bin`에 암호화 저장된다.
- 토큰 저장 직후 Admin 화면의 모델 카탈로그 조회에는 사용할 수 있다.
- 채팅 경로와 applied 상태에는 앱 재시작 후 반영된다.

## 5. Provider 구현 스펙

### 5.1 엔드포인트

- `GET /v1/models`
- `POST /v1/chat/completions`

### 5.2 인증

- `Authorization: Bearer <provider_key>`
- provider key는 없거나 손상되면 재생성된다.

### 5.3 요청 검증

`POST /v1/chat/completions`는 현재 아래를 검증한다.

- `model` 필수
- `messages` 필수
- role 허용값: `system|user|assistant|tool`
- `content`는 문자열 또는 `{ type: "text", text: string }[]`
- `stream`은 boolean
- `n`은 양의 정수만 허용, `n > 1`은 거부
- `temperature`는 `0..2`
- `top_p`는 `0 < top_p <= 1`
- `max_tokens`는 양의 정수
- `stop`은 `string|string[]`
- `metadata.rag.doc_top_k`, `metadata.rag.code_top_k`는 양의 정수

### 5.4 모델 목록

- upstream base URL이 없으면 fallback model catalog를 반환한다.
- upstream이 있으면 `/api/v1/models`와 `/v1/models`를 순차 시도한다.
- 모델 메타는 아래 필드까지 정규화한다.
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

### 5.5 채팅 경로

- KB 선택 우선순위는 header > body metadata > default다.
- 문서/코드 KB가 명시되었는데 없으면 `404 kb_not_found`.
- `doc_top_k`, `code_top_k`는 각각 `1..20`으로 clamp한다.
- RAG가 켜져 있으면 `ragWorker`가 문서/코드 hit를 뽑고 context system message를 주입한다.
- upstream body에는 `metadata`를 넘기지 않는다.
- upstream base URL이 없으면 고정 mock 응답을 돌려준다.

mock 응답 텍스트:

- `MVP 로컬 응답입니다. 현재 upstream 미설정 상태입니다.`

### 5.6 upstream 연결 방식

모델 목록 후보 경로:

- `/api/v1/models`
- `/v1/models`

채팅 후보 경로:

- `/api/chat/completions`
- `/v1/chat/completions`
- `/api/v1/chat/completions`

### 5.7 스트리밍

- upstream stream은 SSE를 그대로 relay한다.
- `[DONE]`이 없으면 `stream_truncated` 로그를 남긴다.
- 클라이언트 연결이 끊기면 upstream fetch를 abort하고 `client_disconnected`를 기록한다.

### 5.8 히스토리 저장

- 사용자/어시스턴트 메시지는 `chat-history.json`에 append한다.
- thread 단위로 저장되며 `req_id`, `client_request_id`, `streamed`, `source` 메타를 함께 남긴다.

## 6. Workspace 상세 동작

### 6.1 모델 목록

- Workspace의 모델 목록 새로고침은 applied config 기준 Provider model list를 조회한다.
- Admin의 모델 동기화는 현재 폼 값과 textarea token을 사용해 미리보기처럼 동작할 수 있다.

### 6.2 대화 압축 fallback

UI는 긴 대화에서 payload가 커질 때 아래 순서로 fallback한다.

- raw history 그대로 재전송
- 오래된 메시지만 partial summary로 압축
- 전체 이전 대화를 full summary로 압축

현재 요약 상수:

- recent raw preserve: 2 messages
- partial summary max chars: 2600
- full summary max chars: 1600
- partial per-message chars: 280
- full per-message chars: 160

### 6.3 markdown 렌더링

채팅 렌더러는 아래를 지원한다.

- GFM
- 줄바꿈 유지
- heading slug/anchor
- code syntax highlight
- Mermaid 렌더링
- 코드/블록 복사 버튼

## 7. 문서 KB 구현 스펙

### 7.1 입력 경로

- text ingest
- file ingest
- url ingest
- paste/edit/delete/refresh

파일 허용 확장자:

- `.txt`
- `.md`
- `.markdown`

URL 허용 content type:

- `text/plain`
- markdown 계열
- `text/html`
- `application/xhtml+xml`

URL 차단 항목:

- `application/pdf`
- `.pdf` URL
- 그 외 허용되지 않은 content type

### 7.2 URL 수집 규칙

- redirect 최대 5회
- connect timeout 기본값 `5000ms`
- read timeout 기본값 `30000ms`
- 최대 다운로드 기본값 `20MB`
- content-type이 비어 있어도 HTML 시그니처가 보이면 HTML로 처리한다.

### 7.3 HTML 처리

현재 HTML URL은 차단하지 않는다. 대신 아래처럼 평문 추출을 수행한다.

- `<script>`, `<style>`, `<noscript>`, `<template>`, `<svg>` 제거
- 블록 요소를 개행으로 변환
- HTML entity decode
- `<title>` 추출 시 문서 제목으로 사용

### 7.4 청킹

현재 chunker 수치:

- child target: 520 tokens
- child max: 720 tokens / 3200 chars
- parent target: 900 tokens
- parent max: 1400 tokens / 6400 chars
- child overlap: 15%

구조 보존 대상:

- heading
- paragraph
- list
- table
- fenced code block

각 child row 메타:

- `chunk_id`
- `parent_id`
- `section_path`
- `start_offset`, `end_offset`
- `prev_chunk_id`, `next_chunk_id`
- `excerpt`
- `contextual_text`
- `token_count`

각 parent row 메타:

- `parent_id`
- `section_path`
- `body_text`
- `contextual_text`
- `excerpt`

### 7.5 임베딩

- ONNX가 아니라 해시 기반 768차원 JS 임베더를 사용한다.
- 문서와 질의 모두 최대 512 tokens만 사용한다.
- query에는 `Represent this sentence for searching relevant passages:` prefix를 붙인다.

### 7.6 저장

문서는 항상 snapshot을 유지한다.

- `data/doc_kb/<kb_id>/chunks.json`
- `data/doc_kb/<kb_id>/parents.json`

`docStoreMode`가 `json_only`가 아니면 아래 인덱스도 함께 유지한다.

- dense: `data/doc_kb/<kb_id>/lancedb`
- sparse: `data/doc_kb/<kb_id>/index.sqlite`

### 7.7 검색

검색 순서:

- query를 keyword 성격인지 semantic 성격인지 분류
- dense topK와 sparse topK를 넓게 뽑음
- Reciprocal Rank Fusion으로 결합
- parent context 또는 prev/next chain으로 hit 확장
- relevance threshold로 약한 hit 제거

현재 relevance 기본값:

- doc absolute min score: `0.012`
- doc relative min: `0.65`

현재 동적 가중치:

- keyword query: dense `0.85`, sparse `1.25`
- semantic query: dense `1.15`, sparse `0.95`

### 7.8 tags 처리

- tags 입력 UI와 저장 경로는 존재한다.
- tags는 문서 row 메타로 보관된다.
- 현재 검색 ranking이나 필터에 직접 쓰이지는 않는다.
- 기존 LanceDB table schema에 `tags`가 없으면 tagged row 추가 시 schema mismatch 가능성이 있다.

## 8. 코드 KB 구현 스펙

### 8.1 입력 경로

- manual snippet 저장
- repo 빠른 인덱싱
- repo 전체 재인덱싱
- manual edit/delete
- repo remove

### 8.2 레포 인덱싱 규칙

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

추가 규칙:

- 파일 크기 2MB 초과는 skip
- chunk는 120 lines target, 20 lines overlap
- snippet은 8000 chars까지 저장
- 심볼은 정규식으로 최대 200개 추출

### 8.3 저장

- snapshot: `data/code_kb/<code_kb_id>/chunks.json`
- manifest: `data/code_kb/<code_kb_id>/index-manifest.json`
- sqlite: `data/code_kb/<code_kb_id>/index.sqlite`

manual code는 pseudo repo root `manual://<codeKbId>`로 SQLite에 동기화된다.

### 8.4 검색

SQLite 사용 가능 시:

- `code_fts` BM25 검색
- `code_tri` trigram 검색
- RRF 융합

SQLite 불가 시:

- `chunks.json` 기반 path/symbol/snippet scoring
- 3자 이상 질의면 trigram 유사도 보조

### 8.5 현재 상태

- Node 기반 smoke(`smoke:indexer`, `smoke:kb-reset`)는 2026-04-01 기준 `sqlite_index=true`로 통과했다.
- 하지만 같은 날짜의 Electron 실기동 로그에서는 `better-sqlite3 ABI mismatch under Electron` 경고가 출력되며 SQLite가 비활성화됐다.
- 따라서 현재 저장소의 “코드 자체”는 SQLite 경로를 지원하지만, 실제 Electron 런타임에서는 `npm run rebuild:native`가 선행되지 않으면 fallback으로 내려갈 수 있다.

## 9. 데이터, 시크릿, 로그, 히스토리, Job

### 9.1 데이터 루트

규칙은 항상 `dirname(process.execPath)/data`다.

실행 방식별 예시:

- Node smoke 스크립트:
  - `/home/keinus/.nvm/versions/node/v22.12.0/bin/data`
- `npm run start` / Electron binary 실행:
  - `<repo>/node_modules/electron/dist/data`
- 패키지된 앱:
  - 패키지 실행 파일 옆 `data`

### 9.2 주요 파일

- `data/app-config.json`
- `data/chat-history.json`
- `data/logs/app.log`
- `data/logs/bootstrap-error.log`
- `data/secrets/provider_key.bin`
- `data/secrets/openwebui_token_<profile>.bin`
- `data/secrets/local_secret_key.bin`
- `data/doc_kb/<kb_id>/*`
- `data/code_kb/<code_kb_id>/*`

### 9.3 시크릿

- 알고리즘: `AES-256-GCM`
- scheme: `local_aes_gcm_v1`
- master key: `data/secrets/local_secret_key.bin`

추가 동작:

- legacy plain text blob는 읽는 시점에 암호화 포맷으로 재저장
- DPAPI legacy blob는 자동 복호화하지 않는다
- optional upstream token 복호화 실패는 빈 문자열 처리

### 9.4 로그

- 파일: `data/logs/app.log`
- 기본 회전: `20MB x 5`
- 레벨: `OFF|ERROR|INFO|DEBUG`
- 마스킹: 현재 없음

### 9.5 히스토리

- 저장 방식: JSON 단일 파일
- thread별 메시지 append
- 메시지 개수 상한은 코드상 없다

### 9.6 Job Manager

- 메모리 기반
- 최대 500건 보관 후 오래된 job trim
- 상태 이력과 결과 payload 저장
- 앱 재시작 시 초기화

## 10. 설정과 재시작 의미

### 10.1 기본값

- Provider host/port: `127.0.0.1:17373`
- request body max: `1048576`
- upstream timeout: `60000`
- rate limit RPM: `0`
- rag default: enabled, doc/code topK `8`
- rag budgets: total `24000`, docs `14000`, code `10000`
- doc store mode: `lancedb_required`
- url max bytes: `20971520`
- redirect limit: `5`
- connect timeout: `5000`
- read timeout: `30000`
- log level: `INFO`

### 10.2 저장과 적용

- `config:save`는 파일을 즉시 덮어쓴다.
- main process의 적용값은 부팅 시점 snapshot이다.
- renderer의 `pendingRestart`는 saved/applied JSON 차이를 그대로 반영한다.

실무적으로 재시작이 필요한 영역:

- Provider listen host/port
- Provider timeout/rate limit/body max
- upstream base URL
- upstream token applied 상태
- 기본 모델
- doc store mode와 URL 수집 제한
- log level / rotation 정책

## 11. 검증 기준선

### 11.1 2026-04-01 확인 결과

- `smoke:all` 전체 스위트는 코드 기준으로 통과했다.
- `smoke:doc-url-html`은 샌드박스에서 로컬 bind 제약 때문에 별도 재실행이 필요했지만 기능 자체는 통과했다.
- `smoke:openwebui:e2e`는 외부 토큰이 필요해 이번 기준선에는 포함하지 않았다.
- Electron 실기동과 5개 화면 캡처를 완료했다.

### 11.2 현재 구현상 주의점

- Operations 화면은 존재하지만 stock UI는 job 생성 API를 호출하지 않는다.
- Admin 화면은 Provider host/port/body limit/rate limit/profileId를 노출하지 않는다.
- Workspace에는 내부적으로 RAG/stream/top-k 상태가 있지만 현재 DOM에서 직접 조작할 수 없다.
- 문서 tags는 UI/API surface가 있으나 LanceDB schema 회귀가 부족하다.
- `better-sqlite3`는 Node smoke와 Electron 런타임의 결과가 다를 수 있으므로, 릴리스 전에는 Electron 네이티브 ABI 검증이 별도로 필요하다.
