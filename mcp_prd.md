# Agentic MCP 연동

Agentic 실행은 Codex app-server에 맡긴다. Admin의 MCP 설치·설정·테스트와 Chat/Knowledge/Agentic RAG의 읽기 전용 검색 서비스는 유지한다. 기존 Agentic tool registry·toolset·명령 replay 엔진은 제거했다.

## 실행 경로

- 로컬 Codex: 활성 stdio 서버의 command·args·env·cwd와 도구 allow/deny 목록을 native thread 설정으로 전달한다.
- SSH Codex: 앱이 기존 로컬 MCP facade를 실행별 scope로 열고, 인증된 Streamable HTTP gateway를 SSH loopback 전달 포트에 연결한다. 로컬 실행 경로나 인증 환경을 원격에 복사하지 않는다.
- RAG·Admin: 기존 mcpProcessHost/mcpConnectionRegistry가 연결 재사용·검색·진단을 관리한다. 서버별 ragSearchEnabled는 검색 포함 여부만 제어한다.

`src/agentic/codexConfig.ts`와 `src/agentic/codexRemoteGateway.ts`가 Codex 연결을 담당한다. 이벤트는 native MCP 도구 결과를 기존 UI로 변환하며 추가 권한은 Codex의 승인 요청에 응답한다. 이전 autoApproveReadOnly 설정을 native 실행의 권한 보장으로 해석하지 않는다.

## 설정 계약

`agentic.mcp`를 `app-config.json`의 Agentic 설정 하위에 추가한다.

```json
{
  "agentic": {
    "mcp": {
      "enabled": false,
      "maxRevealedTools": 12,
      "maxSchemaTokens": 6000,
      "discoveryTimeoutMs": 5000,
      "callTimeoutMs": 300000,
      "cacheTtlMs": 30000,
      "servers": [
        {
          "id": "local_docs",
          "title": "Local Docs",
          "enabled": true,
          "type": "stdio",
          "command": "node",
          "args": ["tools/mcp-server.js"],
          "cwd": "",
          "env": {},
          "envFromHost": [],
          "allowTools": [],
          "denyTools": [],
          "autoApproveReadOnly": false,
          "ragSearchEnabled": true
        }
      ]
    }
  }
}
```

정규화 규칙:

- `enabled`: 기본 `false`
- `type`: v1에서는 `stdio`만 허용
- `id`: `[a-zA-Z0-9_-]`만 허용하고 64자 이내
- `command`: 필수, 1024자 이내
- `args`: 문자열 배열, 최대 100개
- `cwd`: 선택값, 빈 문자열이면 앱 프로세스 cwd 사용
- `env`: plain string map, secret처럼 보이는 key는 저장 경고 표시
- `envFromHost`: host process env에서 전달할 env key allowlist
- `allowTools`: 비어 있으면 denyTools 제외 전체 허용
- `denyTools`: allowTools보다 우선
- `autoApproveReadOnly`: MCP tool annotation이 read-only일 때만 자동 승인 후보가 된다
- `ragSearchEnabled`: 기본 true. false면 Chat·Knowledge·Agentic의 공통 RAG 검색에서 제외하며 Agentic의 명시적 MCP 도구 접근은 유지한다
- `maxRevealedTools` / `maxSchemaTokens`: 지연 노출 도구 수·추정 schema token 상한, 기본 12개/6,000토큰

secret 정책:

- token/password/api key 원문을 문서나 smoke fixture에 넣지 않는다.
- UI diagnostics와 event output에서는 env key/value를 redaction한다.
- 가능한 경우 `env`보다 `envFromHost`를 권장한다.



## IPC 및 Admin UI

### 11.1 IPC

`preload.ts`와 `src/ipc.ts`가 제공하는 현재 MCP 관리 contract:

- `agentic:get-mcp-status`
  - process/server 상태, enabled/available, capability count, warm/cold timing, restart count, redaction된 last error 반환
- `agentic:list-mcp-installations`
  - `data/mcp/packages/`의 관리형 package 목록 반환
- `agentic:install-mcp-zip`, `agentic:install-mcp-manifest`
  - path traversal/symlink/manifest 검사를 거친 package 설치와 server row 생성
- `agentic:set-mcp-enabled`
  - MCP 전체 enable/disable
- `agentic:save-mcp-server`, `agentic:set-mcp-server-enabled`, `agentic:remove-mcp-server`
  - server edit/enable/remove와 runtime configuration reconcile
- `agentic:reload-mcp`
  - 활성 server connection/discovery를 명시적으로 다시 시작
- `agentic:test-mcp-server`
  - 관리 중인 server의 connect + discovery test

`config:get` / `config:save`의 Advanced JSON 경로도 전체 `agentic.mcp` 설정 저장을 계속 지원한다.

### 11.2 UI

Admin > MCP가 제공하는 화면:

- Install manifest, Import MCP ZIP, Add stdio server
- MCP 전체 enable/disable과 Reload all
- server detail edit/enable/remove/test
- Advanced JSON editor
- 서버 상태 목록
  - id/title
  - enabled
  - available
  - tools/resources/templates/prompts count
  - warm/cold, discovery/call ms, restart count
  - redaction된 last error와 stderr preview

UI는 기능 설명 문구를 길게 넣지 않고, 설정/상태/액션 중심으로 구성한다.



## 검증

`npm run smoke:agentic-codex-extensions`는 실제 Codex의 설정된 로컬 MCP 발견·호출을, `npm run smoke:agentic-codex-gateway`는 SSH 전달 경로의 인증·MCP HTTP protocol·scope 종료를 검사한다. 실제 원격 호스트 검증과는 구분한다. 설치·관리·검색 회귀는 `npm run smoke:agentic-mcp-management`, `npm run smoke:mcp-process-manager`, `npm run smoke:mcp-rag`로 확인한다.

[Codex 실행 엔진과 배포 제약](docs/agentic-codex-runtime.md)
