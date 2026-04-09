# Local RAG Electron MVP

Electron 기반 로컬 RAG 클라이언트 + 로컬 OpenAI 호환 Provider MVP입니다.

기준 문서:
- `prd.md`
- `api-contract.md`
- `MANUAL.md`

## 핵심 기능

- Electron 보안 기본값 적용
  - `contextIsolation=true`
  - `nodeIntegration=false`
  - `sandbox=true`
  - `webSecurity=true`
- 데이터 저장 경로 고정
  - `dirname(process.execPath)/data`
- Provider 서버
  - `POST /v1/chat/completions`
  - Bearer 인증
  - `stream=false` JSON, `stream=true` SSE
  - RAG 주입(Mode-R) 기본 활성
  - 옵션형 로컬 rate limit (`provider.rateLimitRpm`)
- Doc KB
  - LanceDB 기반 인덱싱/검색
  - 입력: text/file/url (+ optional tags)
  - URL 제한: redirect 5회, connect 5s, read 30s, 20MB
  - HTML/PDF 차단
- Code KB
  - SQLite + FTS5(`code_fts`, `code_tri`)
  - 증분 인덱싱(신규/변경/삭제/무변경)
- Worker Thread 분리
  - doc ingest worker
  - code index worker
  - rag worker
- 설정/히스토리/로그
  - 설정: `data/app-config.json`
  - 히스토리: `data/chat-history.json`
  - 로그 회전: `20MB x 5`

## 요구사항

- Node.js / npm
- `@lancedb/lancedb` (기본 모드가 required)

## 설치

```bash
npm install
```

## 실행

```bash
npm run start
```

## 데이터 경로

- 루트: `dirname(process.execPath)/data`
- 주요 파일:
  - `data/app-config.json`
  - `data/chat-history.json`
  - `data/secrets/provider_key.bin`
  - `data/secrets/openwebui_token_<profile>.bin`
  - `data/doc_kb/<kb_id>/lancedb/`
  - `data/code_kb/<kb_id>/index.sqlite`
  - `data/logs/`

## 빠른 확인

Provider 키 확인:

```bash
DATA_ROOT=<exe_dir>/data npm run read:provider-key
```

로컬 Provider 스모크:

```bash
PROVIDER_URL=http://127.0.0.1:17373 PROVIDER_KEY=<provider_key> npm run smoke:provider
```

Open WebUI E2E 스모크:

```bash
OPENWEBUI_BASE_URL=http://127.0.0.1:8080 \
OPENWEBUI_TOKEN=<token> \
npm run smoke:openwebui:e2e
```

## 테스트

전체:

```bash
npm run smoke:all
```

개별:

```bash
npm run smoke:provider:validate
npm run smoke:paths
npm run smoke:job-manager
npm run smoke:embedder-doc
npm run smoke:lancedb
npm run smoke:ipc-contract
npm run smoke:electron-security
npm run smoke:history
npm run smoke:config
npm run smoke:logger
npm run smoke:indexer
npm run smoke:kb-reset
npm run smoke:doc-atomic
npm run smoke:doc-reindex
npm run smoke:context
```

## Windows 배포(.exe) 빌드

이 프로젝트는 네이티브 모듈(`better-sqlite3`, `@lancedb/lancedb`)을 **앱에 포함**해서 배포하도록 설정되어 있습니다.

배포 빌드 전제:
- Windows에서 빌드 권장(네이티브 ABI/아키텍처 일치)
- `npm ci` 또는 `npm install`로 의존성 설치
- `postinstall`에서 `electron-builder install-app-deps`가 실행되어 Electron ABI 재빌드
- `build.beforeBuild`(`scripts/electron-before-build.js`)에서 빌드 타깃 기준 LanceDB 네이티브를 자동 선택
  - Windows x64: `@lancedb/lancedb-win32-x64-msvc`
  - Windows arm64: `@lancedb/lancedb-win32-arm64-msvc`
  - Linux x64: `@lancedb/lancedb-linux-x64-gnu`
  - Linux arm64: `@lancedb/lancedb-linux-arm64-gnu`
- `build.afterPack`(`scripts/electron-after-pack.js`)에서 산출물에 타깃 외 LanceDB 네이티브 패키지 제거

빌드 실행:

```bash
npm run dist:win
```

포터블 전용 빌드(설치형 제외):

```bash
npm run dist:win:portable
```

- `package.json`의 기존 `build` 설정을 그대로 유지한 채 `portable` 타깃만 선택합니다.
- WSL/Linux 환경에서는 설치형(NSIS) 빌드에 `wine`이 필요할 수 있습니다.
- portable 전용 빌드는 WSL/Linux에서도 동작할 수 있지만, 네이티브 의존성 다운로드가 가능해야 합니다.

Linux 빌드:

```bash
npm run dist:linux
```

출력물:
- `dist/*-setup.exe` (NSIS 설치 프로그램, `dist:win` 실행 시)
- `dist/*-portable.exe` (portable, `dist:win` 또는 `dist:win:portable` 실행 시)
- `dist/win-unpacked/` (언팩 실행 이미지)

포함/패키징 정책:
- `dependencies`에 네이티브 모듈 포함
- `asar=true`
- `asarUnpack`에 `.node` 및 네이티브 모듈 경로 지정
  - `node_modules/**/*.node`
  - `node_modules/better-sqlite3/**`
  - `node_modules/@lancedb/**`

검증 권장 순서:
1. `dist/win-unpacked/*.exe` 먼저 실행
2. 앱 상태에서 LanceDB 활성(`lanceEnabled`) 확인
3. 문서 인입/검색, 코드 인덱싱 스모크 수행
4. 설치형(NSIS) 실행 후 동일 검증 반복

주의:
- 본 앱은 `dirname(process.execPath)/data` 경로에 직접 기록합니다.
- 설치 경로가 쓰기 가능해야 정상 동작합니다.
- 기본값이 `docIngest.docStoreMode=lancedb_required`라 LanceDB 로드 실패 시 앱이 부팅되지 않습니다.

## 설정

런타임 설정은 `data/app-config.json`에 저장됩니다.

주요 키:
- `provider.listenHost` (default `127.0.0.1`)
- `provider.port` (default `17373`)
- `provider.requestBodyMaxBytes` (default `1048576`)
- `provider.upstreamTimeoutMs` (default `60000`)
- `provider.rateLimitRpm` (default `0`, 0이면 비활성)
- `rag.enabledDefault` (default `true`)
- `rag.docTopKDefault` (default `8`)
- `rag.codeTopKDefault` (default `8`)
- `docIngest.docStoreMode` (`lancedb_required|lancedb_prefer|json_only`)

## API 요약

엔드포인트:
- `POST /v1/chat/completions`

인증:
- `Authorization: Bearer <provider_key>`

오류 코드 예:
- `invalid_api_key`
- `unsupported_n`
- `kb_not_found`
- `rate_limited`
- `upstream_timeout`
- `upstream_bad_response`

자세한 계약:
- `api-contract.md`

## 트러블슈팅

- `lancedb_not_installed`:
  - `npm install @lancedb/lancedb`
- 부팅 실패:
  - `data/logs/bootstrap-error.log` 확인
- 429 응답:
  - `provider.rateLimitRpm` 설정 확인
- Open WebUI API 테스트:
  - `smoke:openwebui:e2e` 사용

## 참고 문서

- 사용자 매뉴얼: `MANUAL.md`
- API 계약: `api-contract.md`
- PRD: `prd.md`
