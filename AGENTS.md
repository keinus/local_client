# Repository Guidelines

## 구현 및 변경 원칙
- 구현 전에 주요 가정과 성공 조건을 명시한다. 결과에 영향을 주는 모호함이나 여러 해석은 설명하고 필요한 사항만 확인한다. 기존 지침과 사용자 요청으로 확정된 사항은 재확인하지 않는다.
- 요청을 해결하는 가장 단순한 구현을 선택하고, 더 단순한 대안이 있으면 설명한다. 요청하지 않은 기능, 불필요한 추상화·설정 옵션·추측성 확장을 추가하지 않는다.
- 변경은 요청 구현과 그에 필요한 검증·문서화·배포 범위로 제한한다. 무관한 코드·주석·포맷을 수정하거나 정상 동작을 임의로 리팩터링하지 않는다.
- 이번 변경으로 미사용 상태가 된 코드만 정리한다. 기존의 무관한 미사용 코드는 발견 사실만 알린다.
- 여러 단계의 작업은 짧은 계획과 단계별 검증 방법을 제시한다. 단순한 작업은 설명과 절차를 그 규모에 맞게 줄인다.

## 프로젝트 구조 및 모듈 구성
`main.ts`는 Electron 메인 프로세스를 시작하고, `preload.ts`는 렌더러 브리지를 제공합니다. 핵심 로직은 `src/`에 있으며, 워커 스레드 진입점은 `src/workers/` 아래에 있습니다. UI는 `renderer/`에 있고, 채팅 마크다운 뷰어를 수정할 때는 생성물인 `build/renderer/chat-markdown-viewer.bundle.js`가 아니라 `renderer/chat-markdown-viewer.tsx`를 변경해야 합니다. 보조 스크립트와 자동 점검은 `scripts/`에, 제품 문서와 스펙은 루트의 `README.md`, `manual.md`, `prd.md` 등에 있습니다. `build/`, `dist/`, `output/`은 생성 산출물로 취급합니다.

## 빌드, 테스트, 개발 명령
의존성 설치와 네이티브 모듈 재빌드는 `npm install`을 사용합니다. 로컬 실행은 `npm run start`이며, 이 과정에서 TypeScript와 렌더러 번들이 먼저 갱신됩니다. 마크다운 뷰어 TSX를 바꿨다면 `npm run build:chat-viewer`를 실행합니다. 패키징은 `npm run dist:win`, `npm run dist:win:portable`, `npm run dist:win:zip`, `npm run dist:linux`를 사용합니다. 전체 검증은 `npm run smoke:all`, 개별 검증은 `npm run smoke:config`, `npm run smoke:electron-security`, `npm run smoke:openwebui:e2e`처럼 목적별 스크립트를 선택합니다.

## 릴리즈 단축 요청
### 기본 배포 절차
사용자가 `버전업`이라고 말하면 제안만 하지 말고 즉시 end-to-end 배포 작업으로 처리합니다. 기본 흐름은 `git status --short --branch`로 범위를 확인한 뒤 `npm.cmd version patch --no-git-tag-version`로 패치 버전을 올리고, 변경 사항을 커밋/푸시/머지한 다음 `npm.cmd run dist:win:zip`로 Windows zip을 빌드합니다. 이어서 `node build/scripts/electron-builder-with-native-restore.js --win --dir`로 `dist/win-unpacked/resources/app.asar`를 갱신하고, `app.asar` 하나만 들어 있는 `PersonalArchive-<version>-app.asar.zip`을 만듭니다. GitHub Release의 태그는 `v<package.json version>`을 사용하고, `dist/PersonalArchive-<version>-win.zip`과 `PersonalArchive-<version>-app.asar.zip`을 release asset에 올린 뒤 asset 목록과 `origin/main` 동기화를 확인합니다.

사용자가 `릴리즈`라고 말하면 버전은 올리지 않고 즉시 현재 버전 기준 배포 작업으로 처리합니다. 기본 흐름은 변경 사항을 커밋/푸시/머지하고 `node build/scripts/electron-builder-with-native-restore.js --win --dir`로 빌드한 뒤, `dist/win-unpacked/resources/app.asar`만 `PersonalArchive-<version>-app.asar.zip` 단일 파일 zip으로 압축해서 현재 `v<package.json version>` GitHub Release asset에 추가합니다. 이 경우 full Windows zip은 만들거나 업로드하지 않습니다.

두 단축 요청 모두 repo가 이미 `main`에서 `origin/main`을 추적 중이면 사용자가 말한 "머지"는 별도 PR 없이 mainline commit/push/tag/release 흐름으로 해석합니다. 다른 브랜치에 있으면 필요한 경우 `main`으로 병합한 뒤 진행합니다. 작업 트리가 섞여 있고 사용자가 전체 변경을 포함하겠다고 명시하지 않은 경우에는 사용자 변경을 보호하기 위해 커밋 전에 포함 범위만 짧게 확인합니다. 사용자가 `버전업 전체` 또는 `릴리즈 전체`처럼 전체 포함을 명시하면 `git add -A`로 현재 작업 트리 전체를 의도적으로 포함합니다.

## 코드 스타일 및 네이밍 규칙
기존 TypeScript 스타일을 따릅니다. CommonJS 모듈, 2칸 들여쓰기, 세미콜론, 작은따옴표를 유지하세요. 함수와 변수는 `camelCase`, React 컴포넌트는 `PascalCase`, 스크립트 파일명은 `scripts/smoke-doc-hybrid.ts`처럼 kebab-case를 사용합니다. `main.ts`에 설정된 Electron 보안 기본값인 `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`는 약화하지 않는 것이 원칙입니다.

## 테스트 지침
이 저장소는 별도 테스트 프레임워크보다 실행 가능한 스모크 스크립트를 중심으로 검증합니다. 새 검증은 `scripts/smoke-<area>.ts` 형식으로 추가하고, 실패 시 비정상 종료 코드와 `SMOKE FAIL:` 메시지를 남기세요. IPC, provider 동작, 설정 검증, 인덱싱, 보안 관련 시작 로직을 바꿀 때는 해당 영역의 스모크 테스트를 함께 추가하거나 갱신해야 합니다.

버그 수정은 가능한 경우 재현 검사로 수정 전 실패와 수정 후 성공을 확인한다. 실행한 검사가 실패하면 수정 후 같은 명령과 작업 폴더에서 다시 확인한다. 이 문서에 명시한 필수 검증은 참조 문서의 선택적 검증 예외보다 우선한다. 환경 제약이나 사용자 지시로 검증하지 못하면 미실행·실패 항목과 이유를 보고하며, 검증 성공으로 표시하지 않는다.

## 로컬 코딩 검증 프로필
- 이 앱의 구현 기준은 `tsconfig.json`의 TypeScript, ES2022, CommonJS다. Java/C/C++/C#/Python/Go 및 MISRA는 검색·Agentic이 지원할 대상이며 이 저장소 자체의 빌드 표준이 아니다.
- Node 코드 빌드: `npm.cmd run build:node`. 검색 판정: `npm.cmd run smoke:search-benchmark`. 검색 시간 예산/부분 결과: `npm.cmd run smoke:search-deadline`.
- MCP/RAG/임베딩 호스트를 변경하면 관련 `smoke:mcp-rag`, `smoke:wiki-rag-worker`, `smoke:agentic-rag`, `smoke:embedding-host-rpc`를 확인한다. 공용 검색·설정 변경은 모든 호출 경로의 영향 범위를 포함한다.
- 다른 Java/C/C++/C#/Python/Go 프로젝트를 작업할 때는 해당 프로젝트 AGENTS.md에 실제 빌드 설정에서 확인한 언어 버전, MISRA 판본, 빌드/테스트/lint 명령과 검사 범위를 기록한다. 분석기는 이미 설치된 도구를 필요할 때 순차 실행한다. 세부 기준은 `docs/agentic-local-verification.md`를 따른다.

## 커밋 및 PR 지침
최근 히스토리는 `feat:`, `feat(scope):`, `refactor:`, `docs:`, `chore:` 형식이 주류이므로 같은 규칙을 유지하고 명령형 요약을 사용하세요. PR에는 변경된 동작, 검증에 사용한 명령, 관련 이슈를 포함하고, 렌더러 UI 변경이면 스크린샷을 첨부하세요. 스모크 테스트에 필요한 환경 변수나 로컬 서비스가 있다면 본문에 명확히 적어야 합니다.

## 보안 및 설정 팁
런타임 데이터는 저장소 내부가 아니라 `dirname(process.execPath)/data` 아래에 기록됩니다. provider 키나 Open WebUI 토큰은 커밋하지 마세요. `npm run read:provider-key`는 로컬 확인 용도로만 사용하고, 새 설정 키를 추가했다면 `README.md`나 `manual.md`에도 함께 문서화하세요.
