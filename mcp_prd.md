# Agentic MCP 연동

Agentic 실행은 Codex app-server에 맡긴다. Admin의 MCP 설치·설정·테스트와 Chat/Knowledge/Agentic RAG의 읽기 전용 검색 서비스는 유지한다. 기존 Agentic tool registry·toolset·명령 replay 엔진은 제거했다.

## 실행 경로

- 로컬 및 SSH 작업에서 활성 stdio MCP 서버의 command·args·env·cwd와 도구 allow/deny 목록을 로컬 Codex의 native thread 설정으로 전달한다. MCP 서버 프로세스는 앱이 실행되는 컴퓨터에서 시작한다.
- RAG·Admin의 서버 연결·검색·진단은 `src/mcpProcessHost.ts`와 `src/agentic/mcpConnectionRegistry.ts`가 관리한다. 서버별 `ragSearchEnabled`는 공통 검색의 포함 여부를 제어한다.

`src/agentic/codexConfig.ts`가 native MCP 설정을 전달한다. 항상 승인 모드는 `default_tools_approval_mode=approve`, 사용자 승인 모드는 `auto`를 사용한다. 서버 및 도구별 활성화 설정은 두 모드에 적용한다. 도구 실행 이벤트는 앱 UI에 투영하고 추가 승인에는 원래 Codex 요청으로 응답한다.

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
- `autoApproveReadOnly`는 공통 RAG 검색의 서버 사용 조건이다. 해당 도구도 `readOnlyHint=true`이고 `destructiveHint`가 `true`가 아니어야 한다.
- `ragSearchEnabled`: 기본 true. false면 Chat·Knowledge·Agentic의 공통 RAG 검색에서 제외하며 Agentic의 명시적 MCP 도구 접근은 유지한다
- `maxRevealedTools`와 `maxSchemaTokens`는 이전 설정 파일을 위한 호환 필드다. Codex에는 활성 서버와 허용·차단 도구 목록을 전달한다.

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

Admin의 `MCP 서버`에서 다음 작업을 할 수 있다.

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

`npm run smoke:agentic-codex-extensions`는 실제 Codex의 로컬 MCP 발견·호출을 검사한다. 설치·관리·검색 회귀는 `npm run smoke:agentic-mcp-management`, `npm run smoke:mcp-process-manager`, `npm run smoke:mcp-rag`로 확인한다.

[Codex 실행 엔진과 배포 제약](docs/agentic-codex-runtime.md)
