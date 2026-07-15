# Agentic MCP Support PRD

## 1. 요약

Agentic runtime에 MCP(Model Context Protocol) 서버를 연결해 외부 tool, resource, prompt surface를 사용할 수 있게 한다. v1은 사용자가 선택한 범위에 맞춰 **Full MCP capability**를 지원하되, transport는 **stdio만** 지원한다. 설정은 Admin > Agentic Tools의 JSON editor에서 관리한다.

핵심 방향은 MCP를 별도 runtime으로 만들지 않고, 기존 Agentic `toolRegistry` / `toolExecutor` / approval / event / persisted tool result 경로에 붙이는 것이다. 이렇게 해야 MCP tool도 기존 file, terminal, docs, memory tool과 같은 검증, timeout, 결과 크기 제한, trace, approval replay를 통과한다.

## 2. 목표

- stdio 기반 MCP 서버를 app-level Agentic 설정으로 등록한다.
- MCP 서버의 tools, resources, resource templates, prompts를 discovery한다.
- MCP tools는 provider-safe Agentic tool schema로 동적 등록한다.
- MCP resources/prompts는 모델이 호출할 수 있는 bridge tool로 노출한다.
- MCP 호출 결과는 기존 Agentic tool result budget, persistence, event logging을 그대로 사용한다.
- Admin에서 MCP JSON 설정, 서버 상태, discovery 결과, 오류를 확인하고 reload/test할 수 있다.
- smoke test에서 mock stdio MCP 서버로 tools/resources/prompts 전체 경로를 검증한다.

## 3. 비목표

- v1에서는 Streamable HTTP, SSE, OAuth, remote auth flow를 지원하지 않는다.
- v1에서는 MCP server를 앱 부팅 시 전역 daemon으로 계속 유지하지 않는다.
- v1에서는 MCP resources/prompts를 system prompt에 자동 주입하지 않는다.
- v1에서는 MCP server marketplace, install flow, server package manager를 만들지 않는다.
- 일반 Chat에는 MCP 전체 capability나 mutating tool을 열지 않는다. `autoApproveReadOnly` server의 검증된 데이터 검색 tool 결과만 Chat RAG evidence로 허용하고, 전체 tools/resources/prompts surface는 Agentic 전용으로 유지한다.

## 4. 제품 결정

- Scope: Full MCP
  - tools/list, tools/call
  - resources/list, resources/templates/list, resources/read
  - prompts/list, prompts/get
- Transport: stdio only
- 설정 UX: JSON editor
- SDK: `@modelcontextprotocol/sdk@1.29.0`
  - 현재 repo는 CommonJS 빌드이므로 `@modelcontextprotocol/sdk`의 CJS-compatible export를 사용한다.
  - `@modelcontextprotocol/client`는 alpha line이고 ESM-only라 v1 기본값으로 사용하지 않는다.

## 5. 현재 코드 접점

- `src/agentic/toolRegistry.ts`
  - 동적 tool 등록의 주 접점이다.
  - MCP tools와 MCP bridge tools를 이 registry에 등록한다.
- `src/agentic/runtime/toolExecutor.ts`
  - preflight validation, timeout, result persistence, turn budget을 처리한다.
  - MCP 호출도 이 경로를 반드시 통과한다.
- `src/agentic/agenticConfig.ts`
  - Agentic 설정 normalize/default/validate 계층이다.
  - MCP 서버 목록과 timeout 설정을 여기에 추가한다.
- `src/agentic/toolsets.ts`
  - `mcp`와 `mcp:<serverId>` toolset resolution을 추가한다.
- `src/agentic/runtime/privateAgentRuntime.ts`
  - `private_agent` 기본 toolset을 통해 MCP tool schema를 model request에 노출한다.
  - run cancel/complete 시 MCP manager cleanup을 호출한다.
- `src/ipc.ts`, `preload.ts`, `renderer/app.ts`
  - Admin 설정, MCP status/reload/test IPC, JSON editor UI를 추가한다.

## 6. 설정 계약

`agentic.mcp`를 `app-config.json`의 Agentic 설정 하위에 추가한다.

```json
{
  "agentic": {
    "mcp": {
      "enabled": false,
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
          "autoApproveReadOnly": false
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

secret 정책:

- token/password/api key 원문을 문서나 smoke fixture에 넣지 않는다.
- UI diagnostics와 event output에서는 env key/value를 redaction한다.
- 가능한 경우 `env`보다 `envFromHost`를 권장한다.

## 7. MCP manager 설계

새 모듈을 추가한다.

- `src/agentic/mcpManager.ts`
- `src/agentic/tools/mcpTools.ts`

`mcpManager` 책임:

- 설정된 stdio 서버별 `Client`와 `StdioClientTransport` 생성
- 서버 connect, capability discovery, pagination 처리
- discovery cache TTL 적용
- `callTool`, `readResource`, `getPrompt` 실행
- timeout/cancel signal 전파
- stderr를 diagnostics/event용으로 짧게 capture
- run 종료, cancel, error 시 client close

SDK import:

```ts
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
```

지원 method:

- `client.listTools({ cursor }, { timeout })`
- `client.callTool({ name, arguments }, { timeout, resetTimeoutOnProgress, maxTotalTimeout })`
- `client.request({ method: 'resources/list', params: { cursor } }, { timeout })`
- `client.request({ method: 'resources/templates/list', params: { cursor } }, { timeout })`
- `client.request({ method: 'resources/read', params: { uri } }, { timeout })`
- `client.request({ method: 'prompts/list', params: { cursor } }, { timeout })`
- `client.request({ method: 'prompts/get', params: { name, arguments } }, { timeout })`
- `client.close()`

## 8. Tool 노출 방식

### 8.1 MCP tools

MCP tool은 Agentic provider-safe name으로 변환해 등록한다.

형식:

```text
mcp__<serverId>__<sanitizedToolName>
```

규칙:

- 소문자/숫자/underscore만 사용
- 연속 underscore는 하나로 축약
- 64자 초과 또는 collision 발생 시 hash suffix 추가
- 원본 server id와 tool name은 registry metadata에 보존

등록 예:

```ts
registry.register({
  name: 'mcp__local_docs__search',
  toolset: 'mcp:local_docs',
  schema,
  handler,
  readOnly,
  mutates,
  interactive: false
});
```

`schema.parameters`는 MCP `inputSchema`를 사용한다. 단, 없거나 유효하지 않으면 `{ type: 'object', properties: {}, additionalProperties: true }`로 fallback한다.

### 8.2 MCP resources/prompts bridge tools

resources/prompts는 동적 tool 하나씩 만들지 않고 bridge tool로 제공한다.

- `mcp_list_resources`
  - input: `{ serverId?: string, cursor?: string, limit?: number }`
  - output: 서버별 resources와 resource templates
- `mcp_read_resource`
  - input: `{ serverId: string, uri: string, offset?: number, limit?: number }`
  - output: content list, text preview, stored result id if large
- `mcp_list_prompts`
  - input: `{ serverId?: string, cursor?: string, limit?: number }`
  - output: prompt 목록과 argument schema/metadata
- `mcp_get_prompt`
  - input: `{ serverId: string, name: string, arguments?: object }`
  - output: prompt messages/content, text preview, stored result id if large

bridge tool은 `toolset: 'mcp'`, `readOnly: true`로 등록한다.

## 9. Toolset 계약

`src/agentic/toolsets.ts` 변경:

- `mcp`
  - bridge tools: `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt`
  - 동적 MCP tool은 runtime에서 `mcp:<serverId>` toolset으로 등록한다.
- `private_agent`, `private-cli`, `private-api-server`, `private-acp`
  - MCP가 configured/available이면 `mcp`를 포함한다.

동적 toolset resolution:

- `resolveToolsetNames(['mcp:local_docs'])`는 존재하는 MCP server id만 허용한다.
- 알 수 없는 `mcp:<serverId>`는 `unknown_toolset:mcp:<serverId>`로 실패한다.
- `getAvailableToolsets()`는 MCP 서버별 availability와 unavailable reason을 포함한다.

## 10. Approval 및 보안

기본 정책:

- MCP resource/prompt bridge tools는 read-only로 자동 실행 가능하다.
- MCP tool call은 기본적으로 approval 대상이다.
- 자동 승인 조건:
  - server config `autoApproveReadOnly === true`
  - MCP tool annotation 또는 schema metadata가 read-only임을 나타냄
  - tool name이 `denyTools`에 없음
  - approval mode가 전체적으로 deny/off 상태가 아님

approval record 확장:

```json
{
  "operation": "mcp_tool",
  "serverId": "local_docs",
  "toolName": "search",
  "sanitizedToolName": "mcp__local_docs__search",
  "arguments": {},
  "runId": "",
  "sessionId": "",
  "toolCallId": "",
  "workspaceId": "",
  "createdAt": "",
  "decision": "",
  "replayResult": null
}
```

거부/오류 처리:

- 서버 disabled: `mcp_server_disabled:<serverId>`
- 서버 미등록: `mcp_server_not_found:<serverId>`
- transport 실패: `mcp_connect_failed:<serverId>`
- discovery 실패: `mcp_discovery_failed:<serverId>`
- tool filtered: `mcp_tool_not_allowed:<serverId>:<toolName>`
- timeout: `mcp_tool_timeout`

## 11. IPC 및 Admin UI

### 11.1 IPC

`preload.ts`와 `src/ipc.ts`에 추가:

- `agentic:get-mcp-status`
  - 현재 설정, 서버별 enabled/available, tools/resources/prompts count, last error 반환
- `agentic:reload-mcp`
  - discovery cache invalidation 후 재탐색
- `agentic:test-mcp-server`
  - 특정 server config로 connect + discovery dry run

기존 `config:get` / `config:save`는 MCP 설정 저장을 계속 담당한다.

### 11.2 UI

Admin > Agentic Tools 섹션에 추가:

- MCP JSON editor
- Save는 기존 runtime config save 버튼을 사용
- Reload MCP 버튼
- Test selected server 버튼
- 서버 상태 목록
  - id/title
  - enabled
  - available
  - tools/resources/templates/prompts count
  - last error
  - stderr preview redacted

UI는 기능 설명 문구를 길게 넣지 않고, 설정/상태/액션 중심으로 구성한다.

## 12. 이벤트 및 출력

MCP 호출은 기존 Agentic event shape를 사용한다.

- `tool_start`
  - `tool`: sanitized name
  - `input`: original args + MCP metadata
- `tool_result`
  - `output`: normalized MCP result
- `tool_delta`
  - progress/stderr preview가 있으면 짧게 표시
- `error`
  - MCP manager/transport/tool error

MCP result normalization:

```json
{
  "ok": true,
  "serverId": "local_docs",
  "toolName": "search",
  "content": [],
  "isError": false,
  "structuredContent": {},
  "storedToolResult": false,
  "resultId": ""
}
```

큰 결과는 `maybePersistToolResult()`와 `read_tool_result` 경로를 사용한다.

## 13. 구현 단계

### Phase 1: 설정과 SDK

- `package.json` dependencies에 `@modelcontextprotocol/sdk` 추가
- `src/agentic/agenticConfig.ts`에 `mcp` default/normalize/validate 추가
- `scripts/smoke-config.ts`에 MCP 설정 정규화/거부 케이스 추가

완료 기준:

- `npm.cmd run build`
- `npm.cmd run smoke:config`

### Phase 2: MCP manager

- `src/agentic/mcpManager.ts` 추가
- stdio connect/discovery/call/read/get/close 구현
- timeout과 abort signal 처리
- diagnostics redaction 구현

완료 기준:

- mock stdio server에 connect 가능
- tools/resources/prompts discovery 가능
- cancel 시 client close 호출

### Phase 3: Registry integration

- `src/agentic/tools/mcpTools.ts` 추가
- MCP bridge tools 구현
- MCP discovered tools를 registry에 등록
- `src/agentic/toolsets.ts`에 `mcp`, `mcp:<serverId>` 처리 추가
- `src/agentic/toolRegistry.ts`에서 MCP tool map 병합

완료 기준:

- MCP disabled이면 tool schema에 노출되지 않음
- MCP enabled/configured이면 bridge tools와 discovered tools 노출
- provider-safe name collision 처리

### Phase 4: Approval/replay

- MCP tool mutability 판단과 approval 요청 생성
- approval replay metadata에 MCP 정보를 보존
- 승인 후 `agentic:resume-run`에서 MCP result projection이 기존 tool result처럼 이어짐

완료 기준:

- approval required MCP call이 pending approval로 표시됨
- 승인 후 동일 run/thread에서 재개됨
- 거부 시 모델이 tool failure를 보고 후속 진행 가능

### Phase 5: Admin UI

- `src/ipc.ts`, `preload.ts`에 MCP status/reload/test 추가
- `renderer/app.ts` Admin Agentic Tools 섹션에 JSON editor와 status panel 추가
- `scripts/smoke-admin-diagnostics-ui.ts` 갱신

완료 기준:

- UI에서 MCP config JSON이 표시/저장됨
- test/reload 결과와 오류가 redacted 상태로 표시됨

### Phase 6: 문서와 전체 smoke

- `README.md`, `manual.md`, `prd.md`에 MCP v1 범위와 설정 예시 반영
- `scripts/smoke-agentic-mcp.ts` 추가
- `package.json`에 `smoke:agentic-mcp` 추가
- `scripts/smoke-all.ts`에 MCP smoke 추가

완료 기준:

- 전체 지정 smoke 통과
- 문서가 stdio-only, Full MCP, secret policy를 명확히 설명

## 14. 테스트 계획

새 smoke:

- `scripts/smoke-agentic-mcp.ts`
  - mock stdio MCP server를 child process로 실행
  - tools/list, tools/call
  - resources/list, resources/templates/list, resources/read
  - prompts/list, prompts/get
  - sanitized tool name collision
  - disabled server
  - invalid config
  - large output persistence
  - timeout/error normalization

갱신할 smoke:

- `scripts/smoke-agentic-tool-registry.ts`
  - MCP disabled hidden
  - MCP configured visible
- `scripts/smoke-agentic-private-parity.ts`
  - private_agent alias가 available MCP를 포함
- `scripts/smoke-config.ts`
  - MCP config normalize/validate
- `scripts/smoke-admin-diagnostics-ui.ts`
  - Admin MCP editor/status rendering
- `scripts/smoke-all.ts`
  - MCP smoke 포함

검증 명령:

```powershell
npm.cmd run build
npm.cmd run smoke:config
npm.cmd run smoke:agentic-tool-registry
npm.cmd run smoke:agentic-private-parity
npm.cmd run smoke:agentic-mcp
npm.cmd run smoke:admin-diagnostics-ui
```

## 15. Acceptance Criteria

- MCP 설정이 없으면 기존 Agentic behavior가 변하지 않는다.
- stdio MCP 서버를 설정하면 Agentic registry에 MCP toolset이 나타난다.
- MCP tool schema가 model request tools에 provider-safe name으로 포함된다.
- 모델이 MCP tool을 호출하면 기존 `toolExecutor` 경로로 실행된다.
- MCP resource/prompt는 bridge tool로 list/read/get 가능하다.
- MCP tool 결과가 큰 경우 `storedToolResult`와 `read_tool_result`로 paging된다.
- MCP mutating/unknown tool은 approval gate를 통과해야 한다.
- Admin에서 MCP server status와 discovery error를 확인할 수 있다.
- mock MCP smoke와 기존 Agentic 핵심 smoke가 통과한다.

## 16. 구현 시 주의사항

- 구현 전 `git status --short --branch`로 사용자 변경을 먼저 확인한다.
- 기존 renderer/app.ts나 runtime 파일이 dirty이면 diff를 읽고 충돌 없이 작업한다.
- `build/`, `dist/`, `output/` 생성물은 직접 수정하지 않는다.
- UI 변경 후에는 renderer 관련 smoke를 반드시 포함한다.
- MCP stderr/stdout, env, args에는 secret이 섞일 수 있으므로 event와 diagnostics에서 redaction한다.
- MCP server output은 untrusted data로 취급한다. system prompt나 developer instruction처럼 해석하지 않는다.
