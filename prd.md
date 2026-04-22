# PRD / Current Implementation Spec

- 기준 버전: `local-rag-electron 0.2.7`
- 문서 기준일: `2026-04-22`
- 분석 기준: 현재 저장소 코드와 빌드 스크립트
- 문서 목적: 제품 개요, 구현 스펙, 운영 시 주의사항을 하나로 묶은 현재형 PRD

## 1. 제품 정의

Local RAG Electron은 "로컬 데스크톱 앱 + 로컬 OpenAI 호환 Provider + 로컬 지식베이스 관리 UI"를 결합한 작업 애플리케이션이다.

핵심 가치는 아래와 같다.

- 외부 클라이언트가 붙을 수 있는 로컬 OpenAI 호환 엔드포인트 제공
- 문서와 코드를 로컬에서 수집하고 즉시 검색 가능
- 지식 정리와 대량 조회까지 같은 앱 안에서 수행
- 설정, 시크릿, 로그, 히스토리, KB를 모두 로컬 파일로 유지

## 2. 목표와 비목표

### 2.1 현재 목표

- 업스트림 모델을 쓰되, 데스크톱 앱과 외부 호출은 로컬 Provider를 통해 통합한다.
- 문서와 코드 지식을 UI에서 쉽게 넣고, 채팅과 대량 조회에 재사용한다.
- 검색 결과를 단순 raw chunk가 아니라 rerank/query expansion/context packing이 적용된 컨텍스트로 주입한다.
- 백그라운드 작업을 UI에서 추적하고 취소할 수 있게 한다.
- 보안상 Electron 기본값을 유지한다.

### 2.2 현재 비목표

- 멀티유저/원격 협업
- 다중 KB 선택 UI
- OpenAI Responses API 제공
- Files API / Embeddings API 제공
- PDF 문서 수집/파싱
- 영구 Job queue
- 세분화된 권한/역할 관리
- UI에서 provider host/port 변경

## 3. 제품 스냅샷

현재 코드 기준 스냅샷:

- 앱은 `Workspace`, `Knowledge`, `Admin`을 주 화면으로 쓴다.
- `Operations` 뷰는 구현되어 있으나 현재 메인 메뉴에는 노출되지 않는다.
- 채팅은 항상 로컬 Provider를 통해 간다.
- 로컬 Provider는 `GET /v1/models`, `POST /v1/chat/completions`만 제공한다.
- 문서 KB는 LanceDB + SQLite FTS5 + JSON fallback 구조다.
- 코드 KB는 SQLite + JSON snapshot 구조다.
- 지식 정리와 대량 조회는 별도 background job으로 수행된다.
- `default` 문서 KB와 `default` 코드 KB를 고정 사용한다.

## 4. 사용자 시나리오

### 4.1 일반 채팅 사용자

1. Admin에서 Base URL, 토큰, 기본 모델을 설정한다.
2. Workspace에서 세션 프리셋과 Top-K를 조정한다.
3. 질문을 보내면 Provider가 필요 시 문서/코드 컨텍스트를 붙인다.
4. 응답과 히스토리가 로컬에 저장된다.

### 4.2 문서 운영 사용자

1. Knowledge에서 문서를 직접 입력하거나 파일/URL로 수집한다.
2. 문서마다 제목, 태그, 자동 정리 결과를 확인한다.
3. 필요하면 재수집, 재색인, 삭제를 수행한다.
4. 대량 조회나 일반 채팅에서 문서 KB를 재사용한다.

### 4.3 코드 이해 사용자

1. 수동 코드 스니펫을 저장하거나 레포를 인덱싱한다.
2. 코드 KB를 검색 가능한 상태로 유지한다.
3. 채팅에서 코드 Top-K를 조정해 답변 근거로 사용한다.

### 4.4 분석/정리 사용자

1. 선택 문서 또는 전체 문서에 대해 지식 정리를 실행한다.
2. 태그/주제/엔티티/중복 정보가 문서 메타데이터에 반영된다.
3. 전역 요약/중복 리포트가 파생 문서로 저장될 수 있다.

### 4.5 규정/문서 비교 사용자

1. Workspace를 bulk mode로 전환한다.
2. 문서를 선택하고 질의를 입력한다.
3. 조문/단락/헤딩 단위로 문서를 순차 읽어 표/목록/JSON 결과를 만든다.
4. 필요 시 결과를 파생 문서로 저장한다.

## 5. 화면별 요구사항

## 5.1 Workspace

필수 요구사항:

- 일반 채팅과 bulk query를 같은 작업면에서 전환 가능해야 한다.
- 세션 단위 모델, RAG, stream, 문서 Top-K, 코드 Top-K를 즉시 바꿀 수 있어야 한다.
- thread 목록과 bulk run 목록을 같은 사이드바 레이아웃에서 전환해 보여야 한다.
- 응답 중단이 가능해야 한다.
- 긴 히스토리로 인해 payload가 커지면 자동 요약 후 재시도해야 한다.

세부 현재 동작:

- 세션 프리셋 `Balanced`, `Docs`, `Code`, `Fast`
- 채팅 입력은 `Enter` 전송, `Shift+Enter` 줄바꿈
- bulk query 입력도 동일 단축키를 사용
- bulk 결과는 일반 채팅처럼 타임라인 스타일로 렌더링

## 5.2 Knowledge

필수 요구사항:

- 문서와 코드를 한 화면에서 관리하되 탭으로 분리해야 한다.
- 목록과 상세를 동시에 볼 수 있어야 한다.
- 모바일 폭에서는 목록/상세 스택 전환이 가능해야 한다.
- 문서 추가/코드 추가는 modal로 처리해야 한다.
- 선택 항목에 대해 수정, 재색인, 삭제가 가능해야 한다.

문서 탭 현재 요구:

- 문서 검색
- 문서 목록
- 자동 정리 요약 표시
- 태그 편집
- 직접 입력 문서 본문 수정
- 파일/URL 문서 재수집
- stale index 표시

코드 탭 현재 요구:

- 수동 코드와 레포 인덱스를 한 목록에서 탐색
- 수동 코드 수정
- 수동 코드 재임베딩
- 레포 빠른 인덱싱/전체 재인덱싱
- 레포 인덱스 제거

## 5.3 Admin

필수 요구사항:

- 업스트림 연결에 필요한 최소 입력을 우선 배치해야 한다.
- 토큰을 시크릿 저장소에 보관해야 한다.
- 모델 카탈로그를 조회하고 기본 모델을 저장해야 한다.
- 기본 RAG 정책을 저장해야 한다.
- 고급 튜닝은 숨김 영역으로 분리해야 한다.

핵심 정책:

- Base URL 저장과 token 저장은 서로 다른 액션이다.
- token은 config JSON이 아니라 secret store로 저장한다.
- config 저장 후 일부 값은 즉시 반영되고, 일부는 재시작이 필요할 수 있다.

## 5.4 Operations

현재 상태:

- renderer view는 구현됨
- jobs/history/status/raw diagnostics UI도 구현됨
- 하지만 메인 메뉴에서 직접 노출되지 않음

제품 관점 해석:

- 내부 운영 패널은 존재하지만 현재 기본 사용 플로우에 포함되어 있지 않다.

## 6. 기능 요구사항

## 6.1 Local Provider

현재 계약:

- `GET /v1/models`
- `POST /v1/chat/completions`

필수 동작:

- Bearer 인증
- 모델 목록 fallback
- 스트리밍/비스트리밍 모두 처리
- RAG on/off metadata 반영
- KB 선택 metadata 반영
- rate limit 지원
- mock response fallback

## 6.2 History Store

필수 동작:

- thread 생성
- 마지막 활성 thread 저장
- user/assistant 메시지 append
- thread 메타데이터 보존

저장 모드:

- 현재는 `json` only

## 6.3 Document KB

필수 동작:

- paste/file/url 수집
- HTML 본문 추출
- chunk 생성
- contextualization
- embedding
- hybrid retrieval
- source별 overwrite
- source별 delete

제약:

- 파일 확장자 allowlist
- URL 크기/timeout/redirect 제한
- PDF 차단

## 6.4 Code KB

필수 동작:

- manual snippet 저장
- repo indexing
- 증분 인덱싱
- reindex stale 상태 계산
- repo 삭제

제약:

- 확장자 allowlist
- 제외 디렉터리
- 2MB 파일 크기 제한

## 6.5 Retrieval

필수 동작:

- query normalization
- query classification
- dense/sparse hybrid
- query expansion
- reranking
- no-answer suppression
- context budget packing

기본값:

- doc top-k `8`
- code top-k `8`
- total context chars `24000`
- doc budget `14000`
- code budget `10000`

## 6.6 Knowledge Analysis

필수 동작:

- 전체 또는 선택 문서 분석
- plan 생성
- candidate retrieval
- source group read
- merge
- optional follow-up query
- metadata/derived_doc writeback

현재 writeback 결과:

- 문서별 `analysis_summary`, `analysis_tags`, `analysis_topics`, `analysis_entities`
- duplicate cluster 정보
- `analysis://global-summary/<jobId>`
- `analysis://duplicates/<jobId>`

## 6.7 Bulk Query

필수 동작:

- 선택 문서 또는 전체 문서 순차 스캔
- outline build
- unit retrieval
- unit read/extract
- 표/목록/JSON formatting
- optional derived doc writeback

현재 save 결과:

- `bulk://result/<jobId>`

## 7. 비기능 요구사항

## 7.1 보안

- Electron 보안 기본값 유지
- token은 별도 secret file에 AES-GCM 저장
- provider key는 로컬 생성
- renderer는 preload bridge만 사용

## 7.2 성능

- 문서 수집/코드 인덱싱/RAG/분석/대량 조회는 worker 분리
- UI는 2.5초 polling으로 job 상태 갱신
- manual update보다 background refresh를 우선

## 7.3 신뢰성

- JSON 쓰기는 atomic rename 패턴 사용
- 로그 로테이션 제공
- fallback retrieval 경로 유지
- 일부 실패 시 heuristic fallback 사용

## 7.4 운영성

- 상태 조회 IPC 제공
- token meta 조회 가능
- model catalog refresh 가능
- smoke script 중심 회귀 검증

## 8. 저장 계약

### 8.1 Config

파일:

- `data/app-config.json`

포함:

- provider
- rag
- upstream
- docIngest
- logging

비포함:

- upstream token

### 8.2 Secrets

폴더:

- `data/secrets`

포함:

- `provider_key.bin`
- `openwebui_token_<profile>.bin`
- local master key

### 8.3 History

파일:

- `data/chat-history.json`

포함:

- threads
- messages
- ui.last_active_thread_id

### 8.4 Document KB

폴더:

- `data/doc_kb/<kb_id>/`

핵심 파일/스토어:

- `parents.json`
- `chunks.json`
- `contextualization-cache.json`
- LanceDB
- SQLite sparse index

### 8.5 Code KB

폴더:

- `data/code_kb/<code_kb_id>/`

핵심 파일:

- `chunks.json`
- `index-manifest.json`
- `contextualization-cache.json`
- SQLite index

## 9. 설정 요구사항

### 9.1 즉시 반영되는 축

`applyHotReloadConfig` 기준으로 아래는 저장 후 즉시 런타임에 반영된다.

- provider request body limit
- upstream timeout
- provider rate limit
- rag config 전체
- upstream base URL/profile/model
- doc ingest config

### 9.2 즉시 반영과 별도 저장이 섞인 축

- token 저장은 config 저장과 별도
- token 저장 후 runtime token state는 즉시 갱신

### 9.3 재시작 주의

문서상으로는 일부 설정이 재시작 필요로 보일 수 있으므로 UI는 `restartRequired` 상태를 노출한다. 다만 실제 hot reload 범위는 위 항목 중심이다.

## 10. 현재 노출된 입력값과 해석

### Workspace 기본값

- 모델: config의 upstream model
- RAG: `enabledDefault`
- stream: renderer 기본 `true`
- doc top-k: `docTopKDefault`
- code top-k: `codeTopKDefault`

### Bulk Query 기본값

- query 예시 텍스트 preset 존재
- output `markdown_table`
- scan unit `auto`
- scope `selected_sources`
- save mode `preview_only`

### Admin 기본값

- provider port `17373`
- requestBodyMaxBytes `1048576`
- upstream timeout `60000`
- doc/url max `20MB`
- redirect `5`
- connect timeout `5000`
- read timeout `30000`
- log rotate `20MB x 5`

## 11. 알려진 갭과 현재 해석

- Operations 화면은 코드에 있지만 메뉴에서 빠져 있다.
- UI에서 KB 선택이 없으므로 다중 KB 구조가 코드에 일부 있어도 일반 사용자는 `default`만 쓴다.
- advanced 입력 중 일부는 자유 텍스트이므로 잘못된 값을 넣으면 실제 런타임 경로가 기대와 달라질 수 있다.
- PDF는 명시적으로 비지원이다.
- Job queue는 메모리 기반이므로 재시작 내구성이 없다.

## 12. 수용 기준

현재 제품 문서를 "구현 기준으로 정확하다"고 보기 위한 최소 기준은 아래다.

- README, PRD, Manual이 모두 `0.2.7` 기준으로 정렬되어 있어야 한다.
- Workspace에 bulk mode가 포함되어 있어야 한다.
- Operations가 "내부 구현은 있으나 메인 메뉴 미노출"로 설명되어야 한다.
- Admin의 기본/고급 설정 구분이 반영되어야 한다.
- 문서 KB, 코드 KB, 지식 정리, bulk query의 저장 결과와 제약이 명시되어야 한다.
