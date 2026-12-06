# 현재 검증 안내

이 앱은 `tsconfig.json`의 TypeScript / ES2022 / CommonJS를 기준으로 빌드합니다. `build:node`는 renderer TS/TSX를 제외하며, 렌더러는 `build:renderer`의 esbuild 번들과 별도 구조·runtime smoke로 검사합니다. `build/`, `dist/`, `output/`은 생성물입니다.

## 기본 실행

```powershell
npm.cmd run build
npm.cmd run smoke:docs
npm.cmd run smoke:all
```

`smoke:all`의 실제 목록은 `scripts/smoke-all.ts`가 관리합니다. 첫 실패에서 비정상 종료하며, `package.json`의 모든 smoke 명령이나 실제 외부 서비스 검증을 포함하는 명령은 아닙니다. 이름에 UI가 들어가도 정적 소스 검사인지 실제 Electron 실행인지는 각 스크립트에서 확인해야 합니다.

`npm install`로 프로젝트의 Node와 Electron을 준비한 뒤 Windows 스모크를 실행합니다. 두 런타임 모두 Windows 프로세스 종료 중 발생하던 libuv 경합 수정이 포함된 버전을 사용합니다. [Node.js 수정 내역](https://nodejs.org/en/blog/release/v24.20.0/)

## 변경 영역별 추가 검사

| 영역 | 명령 |
| --- | --- |
| 문서·기본값 | `npm run docs:sync`, `npm run smoke:docs` |
| 설정·모델 생성 옵션 | `npm run smoke:config`, `npm run smoke:model-generation-settings` |
| Base URL·경로 호환 | `npm run smoke:upstream-adapters`, `npm run smoke:agentic-codex-config` |
| Electron/IPC | `npm run smoke:electron-security`, `npm run smoke:ipc-contract`, `npm run smoke:main-lifecycle` |
| Renderer 모듈 | `npm run smoke:renderer-architecture`, `npm run smoke:renderer-module-runtime` |
| Chat | `npm run smoke:chat-request-policy`, `npm run smoke:chat-stream-errors`, `npm run smoke:chat-usability-ui` |
| 대화 레이아웃·작업 검토 | `npm run smoke:conversation-grid`, `npm run smoke:agentic-rendering`, `npm run smoke:agentic-git-diff` |
| 검색·공통 RAG | `npm run smoke:search-benchmark`, `npm run smoke:search-deadline`, `npm run smoke:rag-context-window`, `npm run smoke:rag-vector-first`, `npm run smoke:rag-graph` |
| MCP·임베딩 | `npm run smoke:mcp-rag`, `npm run smoke:mcp-process-manager`, `npm run smoke:wiki-rag-worker`, `npm run smoke:embedding-host-rpc` |
| Wiki v5 작성 도구·체크포인트 | `npm run smoke:knowledge-wiki-agent` |
| Wiki v5 편집·원문 대조·재개·저장·복원 | `npm run smoke:knowledge-wiki-agent-integration`, `npm run smoke:knowledge-wiki-agent-lifecycle`, `npm run smoke:knowledge-import-generation-ui` |
| Knowledge 편집·백업·구형 검수 호환 | `npm run smoke:wiki-workspace`, `npm run smoke:wiki-kb-zip`, `npm run smoke:knowledge-composition-v3`, `npm run smoke:knowledge-review-verification` |

스모크는 실패 시 `SMOKE FAIL:`과 비정상 종료 코드를 남깁니다. 임시 DB·모의 upstream·모의 MCP를 사용하는 검사의 성공은 실제 사용자 DB·실제 LLM·SSH 서버나 배포 설치본의 성공을 대신하지 않습니다.

## Codex 실행 검사

| 영역 | 명령 |
| --- | --- |
| Codex 프로토콜·설정·실행 수명·리뷰·계획·동일 턴 질문 응답·Goal 삭제 | `npm run smoke:agentic-codex-client`, `npm run smoke:agentic-codex-config`, `npm run smoke:agentic-codex-runtime`, `npm run smoke:agentic-ipc-local` |
| 워크스페이스 메모리 저장·복구와 새 대화의 첫 요청 | `npm run smoke:agentic-workspace-memory` |
| Agentic 실행·승인 표시와 재시작 복원 | `npm run smoke:agentic-completion-ui`, `npm run smoke:agentic-drafts` |
| Agentic 프로젝트 선택·작업 기록·오류 복구 | `npm run smoke:agentic-project-picker`, `npm run smoke:agentic-history-view`, `npm run smoke:agentic-failure-recovery` |
| 연결 재사용·취소·장애 후 폐기 | `npm run smoke:codex-connections` |
| 모델 컨텍스트 한도와 압축 복구 | `npm run smoke:agentic-codex-context` |
| 로컬 OS·셸 문맥, 재개와 잘못된 도구 이력 처리 | `npm run smoke:agentic-codex-live` |
| 로컬 실행 승인과 loopback·LAN 접근 | `npm run smoke:agentic-codex-network` |
| SSH OS·셸 문맥, 원격 파일과 명령 승인 | `npm run smoke:agentic-codex-ssh` |
| 스킬·MCP·공급자 스키마 호환 | `npm run smoke:agentic-codex-extensions` |
| crowbett Windows ZIP 설치·캐시 격리·증분 조회 | `npm run smoke:mcp:crowbett` |
| 로컬 Agentic의 작업공간별 crowbett 도구 호출 | `npm run smoke:agentic-crowbett` |
| native Goal 시작·진행·중지와 상태 표시 | `npm run smoke:agentic-codex-goals`, `npm run smoke:agentic-goal-ui` |
| 로컬 Agentic의 Markdown·KB ZIP 등록과 승인 | `npm run smoke:agentic-kb-registration` |
| Windows 초기 환경 | `npm run smoke:agentic-codex-windows` |
| Chat 스트리밍·RAG·공용 구조화 출력·Responses URL | `npm run smoke:codex-generation` |

`npm run smoke:agentic-ipc-local`과 `npm run smoke:agentic-long-input`은 실제 Codex를 통과하는 IPC·후속 대화·취소·긴 입력·첨부를 확인합니다. `npm run smoke:agentic-completion-ui`는 실제 Electron 화면의 실행 버튼·답변 표시를 검사합니다. `SMOKE_AGENTIC_LAN_URL`을 지정하면 네트워크 스모크가 해당 LAN URL의 응답도 확인합니다.

## 외부 환경과 실측

- Windows에 Ubuntu WSL이 있으면 Node 빌드 후 `node build/scripts/run-electron-node.js build/scripts/smoke-agentic-workspace-memory-file.js --wsl-acl`로 메모리 파일의 Windows 권한과 Linux POSIX ACL 보존을 함께 검사할 수 있습니다.
- 통제된 Responses 서버 검사와 실제 OSS 모델의 품질·API 호환성 검증을 구분합니다.
- 검색 성능은 [검색 벤치마크](search-benchmark.md)의 corpus·설치 MCP·모델·실행 환경을 기록해 측정합니다.
- 실제 SSH 호스트 인증·연결 복구, Windows 설치/업그레이드, Linux 패키지 실행은 해당 환경에서 확인합니다.
- 웹 UI 확인은 Chrome을 사용합니다. 기존 Electron smoke는 실제 앱 경로를 검증합니다.

날짜가 붙은 계획·QA 보고서와 [이전 QS 기록](../qs-test-spec.md)은 당시의 증거입니다. 과거 엔진의 평가 결과를 새 Codex 엔진의 품질 보장으로 사용하지 않습니다.
