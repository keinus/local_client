# Local RAG Electron Manual

- 기준 구현: `local-rag-electron 0.2.2`
- 문서 기준일: 2026-04-01
- 이 문서는 현재 renderer UI와 실제 실행 결과를 기준으로 다시 쓴 사용자 매뉴얼이다.

## 1. 앱이 하는 일

이 앱은 하나의 Electron 창 안에서 아래를 같이 제공한다.

- 로컬 OpenAI 호환 Provider 서버
- 문서 KB 수집과 검색
- 코드 KB 수집과 검색
- 로컬 설정, 시크릿, 로그, 히스토리 저장

UI는 아래 4개 화면으로 나뉜다.

- `Workspace`
- `Knowledge`
- `Operations`
- `Admin`

## 2. 설치와 실행

의존성 설치:

```bash
npm install
```

앱 실행:

```bash
npm run start
```

앱이 부팅 중 바로 종료되면 먼저 아래를 의심하면 된다.

- `@lancedb/lancedb` 네이티브 불일치
- `better-sqlite3` Electron ABI 불일치
- 실행 폴더 쓰기 권한 부족

필요 시:

```bash
npm run rebuild:native
```

## 3. 데이터 저장 위치

규칙은 항상 `dirname(process.execPath)/data`다.

주요 파일:

- 설정: `data/app-config.json`
- 히스토리: `data/chat-history.json`
- 시크릿: `data/secrets/`
- 문서 KB: `data/doc_kb/<kb_id>/`
- 코드 KB: `data/code_kb/<code_kb_id>/`
- 로그: `data/logs/`

실행 방식에 따라 실제 절대경로는 달라진다.

- Node smoke 스크립트: `/home/keinus/.nvm/versions/node/v22.12.0/bin/data`
- `npm run start`: `<repo>/node_modules/electron/dist/data`
- 패키지 앱: 패키지 실행 파일 옆 `data`

## 4. 빠른 시작

1. `Admin`에서 `Base URL`, `기본 모델`, `API Timeout`을 확인한다.
2. 필요하면 같은 화면에서 `Bearer Token`을 저장한다.
3. `Workspace`에서 질문을 보내 응답이 오는지 본다.
4. `Knowledge`에서 문서 1건과 코드 1건을 넣는다.
5. `Operations`에서 상태 JSON과 히스토리를 확인한다.

주의:

- upstream이 비어 있어도 앱은 죽지 않는다.
- 이 경우 채팅은 mock 응답으로 동작한다.

## 5. 화면 미리보기

아래 이미지는 2026-04-01 실제 Electron 실행 화면을 캡처한 것이다. 캡처 시점에는 설명용 샘플 문서, 코드, job, 채팅 1건이 들어 있다.

### Workspace

![Workspace](output/screenshots/workspace.png)

- 모델 선택과 질문 전송이 이 화면의 핵심이다.
- 왼쪽 사이드바에서 새 대화, 스레드 검색, 스레드 전환을 한다.

### Knowledge - Documents

![Knowledge Docs](output/screenshots/knowledge-docs.png)

- 문서 목록, 상세 보기, 수정/삭제가 한 화면에 묶여 있다.
- paste 문서는 본문 직접 수정이 가능하다.

### Knowledge - Code

![Knowledge Code](output/screenshots/knowledge-code.png)

- 수동 코드 항목과 인덱싱된 레포를 같은 화면에서 본다.
- 수동 코드는 편집/삭제, 레포는 재인덱싱/제거가 중심이다.

### Operations

![Operations](output/screenshots/operations.png)

- Job 목록, 히스토리 요약, 런타임 상태를 보는 화면이다.
- stock UI는 direct 호출 위주라 평소에는 Job이 많지 않을 수 있다.

### Admin

![Admin](output/screenshots/admin.png)

- upstream 연결, 모델, 토큰, RAG 기본값, 문서 수집 정책, 로그 정책을 관리한다.

## 6. 화면별 사용법

### 6.1 Workspace

이 화면에서 실제로 할 수 있는 일:

- 모델 선택
- 모델 목록 새로고침
- 질문 입력
- 메시지 전송
- 스레드 생성과 전환

현재 구현에서 알아둘 점:

- 채팅은 renderer가 upstream을 직접 호출하지 않고 로컬 Provider를 HTTP로 호출한다.
- 기본 동작은 스트리밍 응답이다.
- 현재 DOM에는 `RAG on/off`, `doc top-k`, `code top-k`, `stream` 제어 UI가 없다.
- 긴 대화로 payload가 커지면 내부적으로 이전 대화를 압축해서 재시도한다.

upstream 미설정 시 기본 응답:

- `MVP 로컬 응답입니다. 현재 upstream 미설정 상태입니다.`

### 6.2 Knowledge

문서 추가 방식:

- Text
- File
- URL

문서 상세에서 가능한 일:

- 제목 수정
- 태그 수정
- paste 문서 본문 수정
- file/url 문서 원본 다시 수집
- 삭제

문서 입력 규칙:

- 파일은 `.txt`, `.md`, `.markdown`만 허용한다.
- URL은 plain text, markdown, HTML을 수집할 수 있다.
- PDF URL은 차단한다.
- HTML은 본문 텍스트를 추출해서 넣는다.

코드 추가 방식:

- Manual snippet 저장
- Repo 빠른 인덱싱
- Repo 전체 재인덱싱

코드 상세에서 가능한 일:

- manual snippet 수정/삭제
- indexed repo 재인덱싱/제거

현재 구현상 중요한 차이:

- UI에는 “Job으로 실행” 버튼이 없다.
- Knowledge 화면의 기본 동작은 direct IPC 호출이다.
- 즉, 사용자는 기다리는 동안 spinner보다 결과 notice를 보게 된다.

### 6.3 Operations

볼 수 있는 정보:

- 최근 Job 목록
- Job 상태 filter
- Job ID 기반 취소
- 히스토리 저장 상태
- 런타임 상태 JSON
- Raw diagnostics

실제 사용 팁:

- 기본 UI만 사용하면 Job 목록이 비어 있을 수 있다.
- 이 화면은 현재 “운영 상태 확인” 비중이 “작업 큐 운영”보다 크다.
- 앱이 이상하면 `STATUS`, `HISTORY`, `Raw diagnostics`부터 본다.

### 6.4 Admin

현재 화면에서 바꿀 수 있는 항목:

- Base URL
- API Timeout
- 기본 모델
- Upstream token 저장
- RAG 기본값
- 컨텍스트 글자수 예산
- 문서 수집 제한
- 로그 레벨과 회전 수치

현재 화면에 없는 항목:

- Provider host
- Provider port
- requestBodyMaxBytes
- rateLimitRpm
- upstream profileId

이 다섯 항목은 현재 UI가 아니라 `app-config.json` 수동 편집 영역이다.

토큰 동작:

- 저장 즉시 암호화 파일에 기록된다.
- Admin의 모델 동기화에는 바로 활용될 수 있다.
- Workspace 채팅 경로에는 앱 재시작 후 반영된다.

## 7. Provider API 사용

기본 주소:

- `http://127.0.0.1:17373`

엔드포인트:

- `GET /v1/models`
- `POST /v1/chat/completions`

인증:

- `Authorization: Bearer <provider_key>`

provider key 읽기:

```bash
DATA_ROOT=<data_root> npm run read:provider-key
```

비스트림 예시:

```bash
curl -sS http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <provider_key>" \
  -H "Content-Type: application/json" \
  -d '{
    "model":"local-mvp-model",
    "messages":[{"role":"user","content":"안녕하세요"}],
    "stream":false
  }'
```

RAG 제어 metadata:

- `metadata.rag.enabled`
- `metadata.rag.doc_top_k`
- `metadata.rag.code_top_k`
- `metadata.kb_id`
- `metadata.code_kb_id`
- `metadata.thread_id`
- `metadata.client_request_id`

## 8. 운영 팁

### 8.1 재시작이 필요한 변경

아래는 저장만으로 끝나지 않고 재시작이 필요한 영역이다.

- upstream base URL
- upstream token applied 상태
- 기본 모델
- Provider timeout
- 문서 수집 정책
- 로그 정책

### 8.2 코드 검색 품질

Node 기반 smoke의 2026-04-01 결과는 아래와 같다.

- `smoke:indexer`: `sqlite_index=true`
- `smoke:kb-reset`: `sqlite_index=true`

다만 같은 날짜의 Electron 실기동 로그에서는 `better-sqlite3` ABI mismatch 경고가 출력되어 SQLite가 꺼지고 fallback 검색으로 내려갔다. 즉, 현재 저장소는 “Node smoke는 통과하지만 Electron 런타임은 네이티브 재빌드가 필요할 수 있는 상태”로 보는 것이 정확하다.

권장 조치:

```bash
npm run rebuild:native
```

재실행 후에도 경고가 남으면 Electron 기준으로 코드 검색 정밀도가 낮아질 수 있다.

### 8.3 문서 태그 주의

문서 태그 입력 UI와 저장 코드 자체는 존재한다. 다만 기존 LanceDB table schema에 `tags` 필드가 없는 상태에서 tagged row를 넣으면 schema mismatch가 날 수 있다. 실사용 전에는 tags 회귀 테스트를 먼저 돌리는 편이 안전하다.

## 9. 검증 명령

전체 smoke:

```bash
npm run smoke:all
```

주요 개별 smoke:

```bash
npm run smoke:provider:validate
npm run smoke:lancedb
npm run smoke:indexer
npm run smoke:kb-reset
npm run smoke:doc-atomic
npm run smoke:doc-reindex
npm run smoke:doc-hybrid
npm run smoke:doc-url-html
```

Open WebUI 연동 smoke:

```bash
OPENWEBUI_BASE_URL=http://127.0.0.1:8080 \
OPENWEBUI_TOKEN=<token> \
npm run smoke:openwebui:e2e
```

## 10. 문제 해결

### 10.1 앱이 시작하지 않음

먼저 확인할 파일:

- `data/logs/bootstrap-error.log`

주요 원인:

- LanceDB 네이티브 누락
- `better-sqlite3` ABI mismatch
- 실행 폴더 쓰기 권한 부족

### 10.2 토큰 저장 후에도 채팅에 반영되지 않음

- 토큰 파일 저장과 applied token은 다르다.
- Admin에서 저장 후 앱을 재시작한다.

### 10.3 Knowledge에서 작업은 됐는데 Job 목록이 비어 있음

- 현재 UI는 direct 호출 위주다.
- Job 목록이 비어 있어도 수집/인덱싱 자체는 정상일 수 있다.

### 10.4 PDF URL이 들어가지 않음

- 현재 구현은 PDF URL을 의도적으로 거부한다.
- HTML과 plain text URL만 수집 대상으로 본다.

## 11. 보안과 로그 주의사항

- provider key와 token은 `data/secrets/`에 암호화 저장된다.
- 로그는 마스킹하지 않는다.
- `DEBUG` 로그는 prompt, context, response 일부를 그대로 남길 수 있다.
- 외부 링크는 allowlist origin만 브라우저로 열린다.
