# 현재 검증 안내

이 앱은 `tsconfig.json`의 TypeScript / ES2022 / CommonJS를 기준으로 빌드합니다. `build:node`는 renderer TS/TSX를 제외하며, 렌더러는 `build:renderer`의 esbuild 번들과 별도 구조·runtime smoke로 검사합니다. `build/`, `dist/`, `output/`은 생성물입니다.

## 기본 실행

```powershell
npm.cmd run build
npm.cmd run smoke:docs
npm.cmd run smoke:all
```

`smoke:all`의 실제 목록은 `scripts/smoke-all.ts`가 관리합니다. 첫 실패에서 비정상 종료하며, `package.json`의 모든 smoke 명령이나 실제 외부 서비스 검증을 포함하는 명령은 아닙니다. 이름에 UI가 들어가도 정적 소스 검사인지 실제 Electron 실행인지는 각 스크립트에서 확인해야 합니다.

## 변경 영역별 추가 검사

| 영역 | 명령 |
| --- | --- |
| 문서·기본값 | `npm run docs:sync`, `npm run smoke:docs` |
| 설정·모델 생성 옵션 | `npm run smoke:config`, `npm run smoke:model-generation-settings` |
| Electron/IPC | `npm run smoke:electron-security`, `npm run smoke:ipc-contract`, `npm run smoke:main-lifecycle` |
| Renderer 모듈 | `npm run smoke:renderer-architecture`, `npm run smoke:renderer-module-runtime` |
| Chat | `npm run smoke:chat-request-policy`, `npm run smoke:chat-stream-errors`, `npm run smoke:chat-usability-ui` |
| 검색·공통 RAG | `npm run smoke:search-benchmark`, `npm run smoke:search-deadline`, `npm run smoke:rag-context-window`, `npm run smoke:rag-vector-first`, `npm run smoke:rag-graph` |
| MCP·임베딩 | `npm run smoke:mcp-rag`, `npm run smoke:mcp-process-manager`, `npm run smoke:wiki-rag-worker`, `npm run smoke:embedding-host-rpc` |
| Knowledge | `npm run smoke:wiki-workspace`, `npm run smoke:knowledge-composition-v3`, `npm run smoke:knowledge-product-flow`, `npm run smoke:wiki-kb-zip` |
| Agentic | `npm run smoke:agentic-runtime-loop`, `npm run smoke:agentic-approval-resume`, `npm run smoke:agentic-rag-parity`, `npm run smoke:agentic-context-policy` |

스모크는 실패 시 `SMOKE FAIL:`과 비정상 종료 코드를 남깁니다. 임시 DB·모의 upstream·모의 MCP를 사용하는 검사의 성공은 실제 사용자 DB·실제 LLM·SSH 서버나 배포 설치본의 성공을 대신하지 않습니다.

## 외부 환경과 실측

- Open WebUI와 실제 모델: `smoke:openwebui:e2e`, 실제 RAG/Knowledge 평가와 `eval:agentic:qwen`은 연결 가능한 서버와 해당 스크립트의 환경 변수가 필요합니다. 키·토큰을 로그나 문서에 기록하지 않습니다.
- 검색 성능: [검색 벤치마크](search-benchmark.md)의 corpus·설치 MCP·모델·실행 환경을 기록하고 다른 부하 작업 없이 순서대로 측정합니다. fixture smoke 통과를 실측 p95나 생성 정확도 달성으로 표시하지 않습니다.
- SSH·패키징: 실제 host 인증·연결 복구, Windows 설치/업그레이드, Linux 패키지 실행은 해당 환경에서 따로 확인합니다.
- 웹 UI 확인은 Chrome을 사용합니다. 실제 Electron 앱을 띄우는 기존 smoke는 Electron 경로를 검증합니다.

[이전 QS 기록](../qs-test-spec.md)은 당시 실행 증거이고 현행 명령 목록은 아닙니다.
