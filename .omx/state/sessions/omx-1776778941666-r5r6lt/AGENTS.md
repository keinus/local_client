# Repository Guidelines

## 프로젝트 구조 및 모듈 구성
`main.js`는 Electron 메인 프로세스를 시작하고, `preload.js`는 렌더러 브리지를 제공합니다. 핵심 로직은 `src/`에 있으며, 워커 스레드 진입점은 `src/workers/` 아래에 있습니다. UI는 `renderer/`에 있고, 채팅 마크다운 뷰어를 수정할 때는 생성물인 `renderer/chat-markdown-viewer.bundle.js`가 아니라 `renderer/chat-markdown-viewer.jsx`를 변경해야 합니다. 보조 스크립트와 자동 점검은 `scripts/`에, 제품 문서와 스펙은 루트의 `README.md`, `manual.md`, `prd.md` 등에 있습니다. `build/`, `dist/`, `output/`은 생성 산출물로 취급합니다.

## 빌드, 테스트, 개발 명령
의존성 설치와 네이티브 모듈 재빌드는 `npm install`을 사용합니다. 로컬 실행은 `npm run start`이며, 이 과정에서 채팅 뷰어 번들이 먼저 갱신됩니다. 마크다운 뷰어 JSX를 바꿨다면 `npm run build:chat-viewer`를 실행합니다. 패키징은 `npm run dist:win`, `npm run dist:win:portable`, `npm run dist:linux`를 사용합니다. 전체 검증은 `npm run smoke:all`, 개별 검증은 `npm run smoke:config`, `npm run smoke:electron-security`, `npm run smoke:openwebui:e2e`처럼 목적별 스크립트를 선택합니다.

## 코드 스타일 및 네이밍 규칙
기존 JavaScript 스타일을 따릅니다. CommonJS 모듈, 2칸 들여쓰기, 세미콜론, 작은따옴표를 유지하세요. 함수와 변수는 `camelCase`, React 컴포넌트는 `PascalCase`, 스크립트 파일명은 `scripts/smoke-doc-hybrid.js`처럼 kebab-case를 사용합니다. `main.js`에 설정된 Electron 보안 기본값인 `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`는 약화하지 않는 것이 원칙입니다.

## 테스트 지침
이 저장소는 별도 테스트 프레임워크보다 실행 가능한 스모크 스크립트를 중심으로 검증합니다. 새 검증은 `scripts/smoke-<area>.js` 형식으로 추가하고, 실패 시 비정상 종료 코드와 `SMOKE FAIL:` 메시지를 남기세요. IPC, provider 동작, 설정 검증, 인덱싱, 보안 관련 시작 로직을 바꿀 때는 해당 영역의 스모크 테스트를 함께 추가하거나 갱신해야 합니다.

## 커밋 및 PR 지침
최근 히스토리는 `feat:`, `feat(scope):`, `refactor:`, `docs:`, `chore:` 형식이 주류이므로 같은 규칙을 유지하고 명령형 요약을 사용하세요. PR에는 변경된 동작, 검증에 사용한 명령, 관련 이슈를 포함하고, 렌더러 UI 변경이면 스크린샷을 첨부하세요. 스모크 테스트에 필요한 환경 변수나 로컬 서비스가 있다면 본문에 명확히 적어야 합니다.

## 보안 및 설정 팁
런타임 데이터는 저장소 내부가 아니라 `dirname(process.execPath)/data` 아래에 기록됩니다. provider 키나 Open WebUI 토큰은 커밋하지 마세요. `npm run read:provider-key`는 로컬 확인 용도로만 사용하고, 새 설정 키를 추가했다면 `README.md`나 `manual.md`에도 함께 문서화하세요.

<!-- OMX:RUNTIME:START -->
<session_context>
**Session:** omx-1776778941666-r5r6lt | 2026-04-21T13:42:21.711Z

**Codebase Map:**
  src/: analysisMerger, analysisModel, analysisPlanner, analysisReader, analysisRetriever, analysisStore, analysisWriter, benchmarkHarness, bulkQuery, bulkQueryFormatter
  src/workers/: analysisWorker, bulkQueryWorker, codeIndexWorker, docIngestWorker, ragWorker
  scripts/: build-chat-markdown, cdp-smoke-utils, debug-knowledge-analysis, debug-rag-query, electron-after-pack, electron-before-build, read-provider-key, rebuild-native, smoke-all
  renderer/: app, chat-markdown-viewer.bundle
  (root): main, preload

**Explore Command Preference:** enabled via `USE_OMX_EXPLORE_CMD` (default-on; opt out with `0`, `false`, `no`, or `off`)
- Advisory steering only: agents SHOULD treat `omx explore` as the default first stop for direct inspection and SHOULD reserve `omx sparkshell` for qualifying read-only shell-native tasks.
- For simple file/symbol lookups, use `omx explore` FIRST before attempting full code analysis.
- When the user asks for a simple read-only exploration task (file/symbol/pattern/relationship lookup), strongly prefer `omx explore` as the default surface.
- Explore examples: `omx explore...

**Compaction Protocol:**
Before context compaction, preserve critical state:
1. Write progress checkpoint via state_write MCP tool
2. Save key decisions to notepad via notepad_write_working
3. If context is >80% full, proactively checkpoint state
</session_context>
<!-- OMX:RUNTIME:END -->
