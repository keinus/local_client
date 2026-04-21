# Local RAG Electron Manual

- 기준 버전: `local-rag-electron 0.2.3`
- 문서 기준일: `2026-04-09`
- 분석 기준: 현재 저장소의 `main.js`, `preload.js`, `renderer/*`, `src/*`, `package.json`
- 문서 원칙: 계획이 아니라 "지금 실제로 구현되어 있는 것"만 설명한다.

## 1. 이 앱이 하는 일

Local RAG Electron은 하나의 Electron 데스크톱 앱 안에서 아래 기능을 함께 제공한다.

- 로컬 OpenAI 호환 Provider 서버
- 문서 지식베이스(Document KB) 수집, 저장, 검색
- 코드 지식베이스(Code KB) 저장, 레포 인덱싱, 검색
- 채팅 스레드와 마지막 활성 스레드 복원
- 업스트림 모델 연결, 토큰 저장, 로그/설정/히스토리 관리

앱 화면은 크게 4개다.

- `Workspace`
- `Knowledge`
- `Operations`
- `Admin`

왼쪽 사이드바는 모든 화면에서 공통으로 보인다.

- 화면 이동
- 새 대화 생성
- 대화 검색
- 최근 스레드 선택
- 간단한 상태 요약 확인

## 2. 빠른 시작

가장 빠른 사용 순서는 아래와 같다.

1. 의존성을 설치한다.
2. 앱을 실행한다.
3. `Admin`에서 업스트림 `Base URL`, 모델, 토큰을 확인한다.
4. `Workspace`에서 세션 프리셋과 모델을 고른 뒤 질문을 보낸다.
5. `Knowledge`에서 문서나 코드를 추가한다.
6. `Operations`에서 상태, 히스토리, 작업 내역을 확인한다.

개발용 실행 명령:

```bash
npm install
npm run start
```

Electron 네이티브 모듈이 맞지 않으면 아래를 먼저 다시 실행한다.

```bash
npm run rebuild:native
```

## 3. 설치와 실행

### 3.1 요구사항

- Node.js / npm
- 현재 실행 디렉터리에 대한 쓰기 권한
- `better-sqlite3`, `@lancedb/lancedb` 네이티브 모듈이 현재 Electron ABI와 호환되는 환경

### 3.2 설치

```bash
npm install
```

`postinstall` 단계에서 `npm run rebuild:native`가 실행된다.

### 3.3 개발 실행

```bash
npm run start
```

실행 전에 자동으로 아래가 준비된다.

- `renderer/chat-markdown-viewer.bundle.js` 재빌드
- Electron 창 실행

### 3.4 첫 실행 시 자동으로 준비되는 것

앱은 실행 시 아래를 자동으로 만든다.

- `data/` 루트 디렉터리
- `data/logs`
- `data/secrets`
- `data/doc_kb`
- `data/code_kb`
- `data/models`
- 기본 설정 파일
- Provider API key
- 기본 KB 디렉터리

### 3.5 실행이 바로 실패할 때 먼저 볼 것

- 실행 폴더에 쓰기 권한이 없는 경우
- `lancedb_required`인데 LanceDB 네이티브를 로드하지 못한 경우
- `better-sqlite3`가 현재 Electron ABI와 맞지 않는 경우
- 시크릿 파일이 손상된 경우

부팅 실패 시 우선 확인할 파일:

- `data/logs/bootstrap-error.log`

## 4. 데이터 저장 위치

이 프로젝트는 운영체제 기본 사용자 데이터 디렉터리가 아니라 아래 규칙을 사용한다.

```text
dirname(process.execPath)/data
```

즉, "실행 파일이 있는 폴더" 기준으로 `data`가 생긴다.

### 4.1 실행 방식별 실제 위치

- 패키지된 앱 실행: 실행 파일 옆 `data/`
- `npm run start`: 보통 `<repo>/node_modules/electron/dist/data/`
- Node로 스모크 스크립트 실행: 현재 Node 바이너리 경로 기준 `data/`

개발 중 가장 많이 헷갈리는 부분은 이 규칙이다.  
`app-config.json`이나 `chat-history.json`이 리포 루트에 생기는 것이 아니라, "실제로 실행한 바이너리" 옆에 생긴다.

### 4.2 주요 파일과 폴더

- 설정: `data/app-config.json`
- 히스토리: `data/chat-history.json`
- 로그: `data/logs/app.log`
- Provider key: `data/secrets/provider_key.bin`
- 업스트림 토큰: `data/secrets/openwebui_token_<profile>.bin`
- 문서 KB: `data/doc_kb/<kb_id>/`
- 코드 KB: `data/code_kb/<code_kb_id>/`

### 4.3 저장 방식 한눈에 보기

- 설정: JSON
- 히스토리: JSON
- 잡(Job) 상태: 메모리
- 문서 KB 원본 백업: JSON
- 문서 검색 인덱스: LanceDB + SQLite FTS5 또는 JSON fallback
- 코드 KB 원본 백업: JSON
- 코드 검색 인덱스: SQLite FTS5 또는 JSON fallback
- 시크릿: AES-GCM 암호화 파일

## 5. 화면 구성과 사용법

## 5.1 왼쪽 사이드바

왼쪽 사이드바에서 할 수 있는 일:

- `Workspace`, `Knowledge`, `Operations`, `Admin` 화면 전환
- `+ 새 대화`로 새 thread 생성
- `대화 검색`으로 thread 이름/최근 메시지 필터링
- 최근 thread 클릭으로 즉시 전환
- 현재 thread 표시
- 간단한 상태 카드 확인

사이드바의 대화 목록은 독립 스크롤 영역이다.  
대화 수가 많아져도 전체 페이지 길이가 늘어나지 않고, history 목록만 별도로 스크롤된다.

## 5.2 Workspace

`Workspace`는 현재 아래 두 블록으로 구성된다.

- 상단 `Session` 패널
- 하단 대화 패널

### 5.2.1 Session 패널

여기서 이번 스레드의 응답 성격을 즉시 조정한다.

노출 컨트롤:

- 모델 선택
- 모델 새로고침
- `RAG 사용`
- `스트리밍 응답`
- `문서 Top-K`
- `코드 Top-K`
- 세션 프리셋 버튼

세션 프리셋은 아래처럼 동작한다.

- `Balanced`: `RAG on`, `docTopK=8`, `codeTopK=8`
- `Docs`: `RAG on`, `docTopK=12`, `codeTopK=4`
- `Code`: `RAG on`, `docTopK=4`, `codeTopK=12`
- `Fast`: `RAG off`, `docTopK=4`, `codeTopK=4`

중요한 점:

- 이 값들은 "다음 요청부터" 즉시 적용된다.
- `Admin`의 기본값을 바꾸는 것이 아니라, 현재 스레드 세션 상태를 바꾸는 것이다.
- KB 선택 UI는 현재 없다. `Workspace`는 항상 `default` 문서 KB와 `default` 코드 KB를 사용한다.

### 5.2.2 대화 패널

실제 채팅 기능은 아래와 같다.

- 메시지 입력
- `보내기`
- `비우기`
- `Enter` 전송
- `Shift+Enter` 줄바꿈
- 스트리밍 응답 표시
- Markdown 렌더링

Assistant 메시지는 단순 문자열이 아니라 Markdown 뷰어로 렌더링된다.

- GFM 표
- 체크리스트
- 코드 블록
- 문법 강조
- Mermaid 다이어그램 렌더링
- 코드/블록 복사 버튼

### 5.2.3 대화 이력과 마지막 스레드 복원

현재 구현은 아래를 모두 지원한다.

- thread별 메시지 저장
- 마지막 활성 thread 저장
- 앱 재실행 후 마지막 thread 자동 복원
- 메시지가 아직 없는 새 thread도 유지

저장 위치:

- `chat-history.json`

### 5.2.4 채팅이 실제로 동작하는 방식

Renderer가 업스트림 LLM을 직접 호출하지 않는다.  
항상 로컬 Provider를 통해 간다.

흐름:

1. Renderer가 `provider:test-chat` IPC 호출
2. Main process가 로컬 HTTP Provider에 요청
3. Provider가 필요하면 RAG 컨텍스트를 붙임
4. 업스트림이 설정되어 있으면 업스트림으로 전달
5. 업스트림이 없으면 mock 응답 반환

업스트림 미설정 시 기본 응답:

```text
MVP 로컬 응답입니다. 현재 upstream 미설정 상태입니다.
```

### 5.2.5 긴 대화가 실패할 때

대화가 길어져 요청 본문이 커지면 `413`이 날 수 있다.  
이 경우 renderer는 이전 대화 일부를 요약한 system message로 압축해서 자동 재시도한다.

즉, 사용자는 별도 조작 없이도 아래 보호 로직을 받는다.

- 최근 메시지는 최대한 그대로 유지
- 이전 턴은 요약하여 payload 크기 축소
- 마지막 시도까지 실패하면 오류 표시

## 5.3 Knowledge

`Knowledge`는 실제로 "목록 + 상세 편집 + 추가 모달" 구조다.

화면 상단 기능:

- 문서 추가 버튼
- 코드 추가 버튼
- 문서/코드 탭 전환
- 작업 결과 notice
- 최근 결과 JSON 미리보기

현재 기본 UI는 대부분 direct IPC 호출을 사용한다.  
그래서 사용자는 Job을 생성하는 느낌보다 "바로 추가/수정/삭제"하는 느낌으로 쓰게 된다.

### 5.3.1 문서 관리

문서 추가 방식:

- Text
- File
- URL

#### Text 추가

- 제목
- 태그
- 본문 직접 입력

이 방식으로 들어간 문서는 `paste://...` source URI를 가진다.  
이 문서만 본문 직접 수정이 가능하다.

#### File 추가

- 파일 경로 입력
- 표시 제목 입력 가능
- 태그 입력 가능

허용 파일 확장자:

- `.txt`
- `.md`
- `.markdown`

#### URL 추가

- URL
- 표시 제목
- 태그

URL 수집 규칙:

- 최대 다운로드 크기: `20MB`
- 최대 redirect: `5`
- connect timeout: `5000ms`
- read timeout: `30000ms`
- `text/plain`, markdown 계열, HTML/XHTML 허용
- PDF는 차단

HTML URL이면 본문 텍스트를 추출해서 저장한다.  
스크립트/스타일/노이즈 태그는 제거된다.

#### 문서 상세에서 가능한 일

- 제목 수정
- 태그 수정
- 본문 수정(`paste` 문서만)
- 원본에서 다시 수집(`file`, `url`만)
- `reindex_required` 상태 확인
- 현재 retrieval 설정으로 재색인
- 삭제

#### 문서 검색

문서 검색 입력은 아래를 대상으로 한다.

- 제목
- source URI
- 태그

### 5.3.2 코드 관리

코드 추가 방식:

- Manual snippet 저장
- Repo 인덱싱

#### Manual 코드 저장

입력 항목:

- 파일 경로
- 언어
- 심볼 키워드
- 코드 스니펫

저장 후 가능한 일:

- 수정
- 삭제
- `reindex_required` 상태 확인
- 현재 retrieval 설정으로 재임베드

#### Repo 인덱싱

입력 항목:

- 레포 루트 경로

실행 옵션:

- 빠른 인덱싱
- 전체 재인덱싱

레포 상세에서 가능한 일:

- 빠른 재인덱싱
- 전체 재인덱싱
- 인덱스 제거
- 샘플 파일 목록 확인

#### Repo 인덱싱 대상 규칙

포함 확장자:

- `.py`
- `.js`
- `.ts`
- `.java`
- `.kt`
- `.go`
- `.rs`
- `.cpp`
- `.c`
- `.h`
- `.cs`
- `.sql`
- `.yaml`
- `.yml`
- `.toml`
- `.json`
- `.xml`
- `.ini`
- `.sh`
- `.ps1`
- `.bat`
- `.cmd`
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

추가 제한:

- 파일 1개 최대 `2MB`

### 5.3.3 왜 Operations에 Job이 잘 안 보일 수 있는가

현재 stock UI는 `Knowledge`에서 대부분 direct IPC를 사용한다.

- 문서 추가: direct
- 문서 수정/삭제: direct
- 수동 코드 저장/삭제: direct
- 레포 인덱싱: direct

즉, 내부에는 job API가 있지만 현재 기본 UI는 거의 사용하지 않는다.  
그래서 `Operations > Jobs`가 비어 있어도 이상이 아닐 수 있다.

## 5.4 Operations

`Operations`는 운영/진단 화면이다.

실제 기능:

- Job 목록 새로고침
- 상태 필터
- Job ID 직접 취소
- 카드 내 개별 Job 취소
- 히스토리 스냅샷 새로고침
- 런타임 상태 새로고침
- Raw diagnostics 확인

상단 요약 카드:

- Active Jobs
- Completed
- Failed
- History Store

이 화면은 현재 "실행 상태 확인" 용도가 크다.

- direct UI 위주라 Job이 항상 많지는 않음
- 앱이 이상할 때 가장 먼저 보는 화면

특히 아래를 먼저 보면 된다.

- `STATUS`
- `HISTORY`
- `Raw diagnostics`

## 5.5 Admin

`Admin`은 설정과 시크릿 관리 화면이다.

### 5.5.1 백엔드 연결과 모델

편집 가능한 항목:

- `Base URL`
- `API Timeout(ms)`
- `기본 모델`

기능:

- 모델 카탈로그 동기화
- 모델 메타데이터 카드 확인

중요한 점:

- `Workspace` 모델 목록은 로컬 Provider 기준
- `Admin` 모델 동기화는 입력한 `Base URL`과 토큰 기준

### 5.5.2 토큰 저장

가능한 일:

- Bearer token 저장
- 토큰 상태 확인
- 토큰 파일 경로/크기/수정시각 확인

토큰은 평문 JSON이 아니라 AES-GCM 암호화 파일로 저장된다.

### 5.5.3 RAG 기본 정책

설정 가능한 값:

- 기본 RAG 활성화
- 문서 Top-K 기본값
- 코드 Top-K 기본값
- 총 컨텍스트 글자수
- 문서 컨텍스트 예산
- 코드 컨텍스트 예산
- `Embedding Provider / Model`
- `Embedding Failure Policy`
- `Reranker Provider / Model / Failure Policy`
- `Query Expansion Mode / Provider / Model / Failure Policy`
- `Knowledge Analysis Enabled / Mode / Model`
- `Knowledge Analysis Max Steps / Max Sources / Parallel Reads / Max Follow-ups`
- `Knowledge Analysis Writeback Mode`
- `Knowledge Analysis Global Summary / Dedup / Entities / Topics`

현재 기본값:

- embedding provider: `builtin_nomic`
- embedding model: `nomic-ai/nomic-embed-text-v1.5`
- 앱에 동봉된 ONNX(`uint8`)를 CPU로 실행
- embedding failure policy: `strict`
- reranker provider: `openai_compatible`
- reranker model: 비어 있으면 upstream 기본 모델 사용
- query expansion provider: `openai_compatible`
- query expansion model: 비어 있으면 upstream 기본 모델 사용
- reranker/query expansion은 기본적으로 실제 모델 경로를 먼저 시도하고, 실패 시 fallback 정책에 따라 heuristic으로 내려갈 수 있다.
- knowledge analysis mode: `manual_only`
- knowledge analysis writeback mode: `both`

설정을 바꾼 뒤 기존 KB 항목과 embedding/contextualization 정보가 달라지면 Knowledge 화면에서 `reindex_required`로 표시된다.

Knowledge 화면 문서 탭에서는 백그라운드 지식 정리 작업을 시작할 수 있다.

- `전체 정리 시작`: 현재 문서 KB 전체를 대상으로 분석
- `선택 문서 정리`: 선택한 문서만 대상으로 분석
- 진행 상태는 Operations의 Jobs와 Knowledge 화면 상단 notice에서 확인
- 완료되면 문서 detail에 자동 정리 결과가 표시되고 metadata/derived doc writeback이 적용된다.

### 5.5.4 문서 수집 정책

설정 가능한 값:

- `Doc Store Mode`
- `URL Max Bytes`
- `Redirect Limit`
- `Connect Timeout(ms)`
- `Read Timeout(ms)`

`Doc Store Mode` 선택지:

- `lancedb_required`
- `lancedb_prefer`
- `json_only`

### 5.5.5 로그 정책

설정 가능한 값:

- 로그 레벨
- 로그 로테이션 최대 바이트
- 로그 보관 파일 수

### 5.5.6 저장 후 바로 반영되는 것과 아닌 것

즉시 반영되기 쉬운 것:

- Admin 화면에서의 모델 카탈로그 조회
- 토큰 저장 상태 메타 정보

앱 재시작 후 확실히 반영되는 것:

- Provider 연결값
- 채팅 경로에서 사용하는 업스트림 토큰
- Provider base URL / timeout / model의 applied 상태

현재 UI에서 바꿀 수 없는 설정:

- `provider.listenHost`
- `provider.port`
- `provider.requestBodyMaxBytes`
- `provider.rateLimitRpm`
- `upstream.profileId`

이 다섯 값은 `app-config.json`을 직접 수정해야 한다.

## 6. 내부 동작을 사용자가 알아두면 좋은 점

### 6.1 Provider API

로컬 Provider 기본 주소:

```text
http://127.0.0.1:17373
```

엔드포인트:

- `GET /v1/models`
- `POST /v1/chat/completions`

인증 방식:

```text
Authorization: Bearer <provider_key>
```

### 6.2 모델 목록 동작

- 업스트림이 없으면 fallback 모델 목록 반환
- 업스트림이 있으면 `/api/v1/models`와 `/v1/models`를 순차 시도
- 모델 메타데이터는 가능한 범위에서 정규화되어 UI 카드에 표시

### 6.3 채팅 시 RAG 주입

RAG가 켜져 있으면 아래가 자동으로 이뤄진다.

- 문서 hit 검색
- 코드 hit 검색
- 관련도 기반 필터링
- 컨텍스트 예산에 맞게 잘라내기
- system message로 주입

### 6.4 히스토리 저장

히스토리는 JSON store 하나로 관리된다.

- thread 목록 저장
- message 목록 저장
- 마지막 활성 thread 저장

Jobs와 달리 히스토리는 앱 재시작 후에도 남는다.

### 6.5 Job 저장 특성

Job은 메모리 기반이다.

- 앱 재시작 시 사라진다
- 최대 `500`개까지만 유지한다

즉, `Operations`의 Job 목록은 영구 이력이 아니라 "현재 실행 세션의 작업 상태"에 가깝다.

## 7. 빌드 방법

## 7.1 개발용 실행

```bash
npm install
npm run start
```

Markdown viewer만 수동으로 다시 만들고 싶다면:

```bash
npm run build:chat-viewer
```

## 7.2 네이티브 모듈 재정렬

```bash
npm run rebuild:native
```

이 명령은 대체로 아래 문제를 해결할 때 쓴다.

- `better-sqlite3` ABI mismatch
- Electron에서 네이티브 모듈 로드 실패

## 7.3 Windows 빌드

설치형 + portable:

```bash
npm run dist:win
```

portable 전용:

```bash
npm run dist:win:portable
```

예상 산출물:

- `dist/LocalRag-<version>-<arch>-setup.exe`
- `dist/LocalRag-<version>-<arch>-portable.exe`
- `dist/win-unpacked/LocalRag.exe`

중요한 점:

- Windows 네이티브 환경에서 빌드하는 것이 가장 안전하다.
- 빌드 시 `beforeBuild`에서 대상 플랫폼용 LanceDB 네이티브 패키지를 맞춘다.
- `afterPack`에서 산출물 안의 타깃 외 LanceDB 네이티브를 제거한다.
- `.node`, `better-sqlite3`, `@lancedb`는 `asarUnpack` 대상으로 포함된다.

WSL/Linux 주의:

- Windows 빌드는 환경에 따라 NSIS / Wine / 아카이브 단계에서 실패할 수 있다.
- 특히 `dist:win:portable`는 WSL에서 `*.nsis.7z` 관련 오류가 날 수 있으므로 native Windows 빌드를 권장한다.

## 7.4 Linux 빌드

```bash
npm run dist:linux
```

## 7.5 테스트와 스모크

전체 스모크:

```bash
npm run smoke:all
```

자주 쓰는 개별 스모크:

```bash
npm run smoke:provider:validate
npm run smoke:history
npm run smoke:knowledge-manage
npm run smoke:indexer
npm run smoke:doc-url-html
npm run smoke:electron-security
```

## 8. 트러블슈팅

### 8.1 `lancedb_not_installed`

원인:

- `docStoreMode`가 `lancedb_required`
- 현재 플랫폼용 LanceDB 네이티브를 못 읽음

확인할 것:

- 현재 빌드가 타깃 플랫폼용 네이티브를 포함했는지
- native rebuild가 필요한지

### 8.2 `better-sqlite3` 관련 오류

대응:

```bash
npm run rebuild:native
```

### 8.3 토큰을 저장했는데 채팅에는 바로 안 먹는다

정상일 수 있다.

- Admin 모델 동기화에는 바로 쓸 수 있음
- 채팅 경로 적용은 앱 재시작 후 확실함

### 8.4 Operations에 Job이 안 보인다

이상 아닐 수 있다.

- 현재 기본 UI는 direct IPC를 많이 사용함
- Job API는 있지만 stock UI가 거의 안 씀

### 8.5 설정 파일을 수정했는데 동작이 안 바뀐다

아래 값은 재시작 후 반영된다.

- Provider 연결값
- 업스트림 base URL
- 업스트림 token
- 업스트림 model applied 상태

### 8.6 데이터 파일이 어디 생겼는지 모르겠다

먼저 `dirname(process.execPath)/data` 규칙을 떠올리면 된다.  
개발 실행과 패키지 실행은 `data` 위치가 다르다.

## 9. 현재 한계

- UI는 `default` 문서 KB / `default` 코드 KB만 사용한다.
- PDF 수집은 지원하지 않는다.
- Provider API는 `models`, `chat.completions`만 제공한다.
- Job 이력은 영구 저장되지 않는다.
- Provider host/port/rate limit/profileId는 현재 UI에서 수정할 수 없다.
- `Knowledge` 기본 UI는 job 기반이 아니라 direct 호출 위주다.
- Windows portable 빌드는 WSL/Linux 환경에서 불안정할 수 있다.
