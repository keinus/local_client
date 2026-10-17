# Agentic MCP Support PRD

문서 기준일: 2026-10-17. 현재 설정 기본값은 [런타임 기준표](docs/runtime-reference.md), 일반 RAG 호출 경로는 [RAG 구현](rag.md)을 함께 따른다.

## 1. 요약

Agentic runtime에 MCP(Model Context Protocol) 서버를 연결해 외부 tool, resource, prompt surface를 사용할 수 있게 한다. v1은 사용자가 선택한 범위에 맞춰 **Full MCP capability**를 지원하되, transport는 **stdio만** 지원한다. 서버는 Admin > MCP에서 ZIP, manifest 또는 manual stdio 설정으로 관리한다.

MCP server connection과 discovery cache는 앱이 소유한 별도 utility process에서 장기 실행한다. Main process는 request-scoped facade와 IPC host만 보유하고, Agentic `toolRegistry` / `toolExecutor` / approval / event / persisted tool result 경로와 Chat의 read-only RAG adapter가 같은 MCP process를 공유한다. 따라서 MCP tool도 기존 file, terminal, docs, memory tool과 같은 검증, timeout, 결과 크기 제한, trace, approval replay를 통과하면서 매 요청마다 stdio server를 다시 시작하지 않는다.

## 2. 목표

- stdio 기반 MCP 서버를 app-level Agentic 설정으로 등록한다.
- MCP 서버의 tools, resources, resource templates, prompts를 discovery한다.
- MCP tools는 provider-safe Agentic tool schema로 동적 등록한다.
- MCP resources/prompts는 모델이 호출할 수 있는 bridge tool로 노출한다.
- MCP 호출 결과는 기존 Agentic tool result budget, persistence, event logging을 그대로 사용한다.
- Admin에서 MCP JSON 설정, 서버 상태, discovery 결과, 오류를 확인하고 reload/test할 수 있다.
- MCP ZIP/manifest/manual install, enable/disable, edit/remove lifecycle을 제공한다.
- 활성 stdio server connection과 discovery cache를 Chat RAG, Agentic, approval replay, Admin에서 재사용한다.
- 일반 Chat에는 명시적으로 허용된 read-only 데이터 검색 결과만 citation evidence로 제공한다.
- utility process crash, 설정 변경, 요청 취소와 앱 종료의 lifecycle을 scope별로 관리한다.
- smoke test에서 mock stdio MCP 서버로 tools/resources/prompts 전체 경로를 검증한다.

## 3. 비목표

- v1에서는 Streamable HTTP, SSE, OAuth, remote auth flow를 지원하지 않는다.
- v1에서는 MCP resources/prompts를 system prompt에 자동 주입하지 않는다.
- v1에서는 공개 marketplace, 자동 dependency resolver, package 서명 신뢰 체계를 제공하지 않는다.
- v1에서는 utility process 장애 시 main process inline manager로 우회하지 않는다.
- 일반 Chat에는 MCP 전체 capability나 mutating tool을 열지 않는다. `autoApproveReadOnly` server의 검증된 데이터 검색 tool 결과만 Chat RAG evidence로 허용하고, 전체 tools/resources/prompts surface는 Agentic 전용으로 유지한다.

## 4. 제품 결정

- Scope: Full MCP
  - tools/list, tools/call
  - resources/list, resources/templates/list, resources/read
  - prompts/list, prompts/get
- Transport: stdio only
- 설정 UX: Admin > MCP의 package/manifest/manual form, server detail과 Advanced JSON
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
  - `private_agent`에서 `tool_search`를 먼저 노출하고 선택된 MCP tool schema만 model request에 추가한다.
  - run scope를 MCP facade에 연결하고 cancel/complete 시 해당 pending request만 정리한다.
- `src/agentic/mcpConnectionRegistry.ts`
  - server fingerprint, persistent connection, discovery cache, restart count를 관리한다.
- `src/mcpProcessHost.ts`, `src/mcpProcessProtocol.ts`, `src/workers/mcpProcess.ts`
  - main/utility process RPC, configuration reconcile, request cancellation, crash recovery를 담당한다.
- `src/agentic/mcpInstallStore.ts`
  - ZIP/manifest package를 `data/mcp/packages/`에 안전하게 설치하고 runtime config row를 만든다.
- `src/mcpRagSearch.ts`
  - read-only data search tool을 탐지하고 Chat RAG용 doc hit/trace로 정규화한다.
- `src/ipc.ts`, `preload.ts`, `renderer/app.ts`
  - install/edit/remove/enable, status/reload/test IPC와 Admin UI를 제공한다.

## 6. 설정 계약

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

## 7. MCP manager 설계

현재 구현은 세 계층으로 나뉜다.

- Main process `src/mcpProcessHost.ts`
  - Electron `utilityProcess.fork()`를 통해 `src/workers/mcpProcess.ts`를 지연 시작한다.
  - scope/request id를 붙인 RPC를 보내고 pending call을 추적한다.
  - utility process가 종료되면 진행 중 RPC를 실패시키고, 다음 configure/request에서 새 process를 만든다.
  - main process 안에서 별도 `McpManager`로 우회하지 않는다.
- Utility process `src/workers/mcpProcess.ts`
  - `src/agentic/mcpConnectionRegistry.ts`를 보유한다.
  - 설정 fingerprint가 같은 server connection과 discovery cache를 유지한다.
  - 변경·비활성화·삭제된 server만 닫고 새 설정을 적용한다.
- Server manager `src/agentic/mcpManager.ts`
  - stdio `Client`와 `StdioClientTransport`를 만들고 capability pagination, tool/resource/prompt call, timeout, stderr capture와 redaction을 담당한다.

Lifecycle 규칙:

- 앱 시작은 MCP warmup 완료를 기다리지 않는다. Background discovery와 첫 foreground request는 같은 start promise에 합류한다.
- Chat RAG, Agentic runtime, approval replay, Admin status/test는 scope가 다른 facade를 만들지만 같은 server registry를 사용한다.
- scope `close()`와 request cancel은 대기 중 RPC만 정리하고 공유 server transport를 닫지 않는다.
- `Reload all`, server 설정 변경/비활성화/삭제와 앱 종료만 해당 persistent connection을 닫는다.
- status에는 `connectionReused`, wait/discovery/call 시간, `restartCount`, redaction된 last error를 제공한다.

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

등록과 모델 노출은 구분한다. `tool_search`의 기본 반환 수는 3개이며 설치·허용된 서버 범위 안에서 검색한 도구만 누적 예산 내에 노출한다. 사용하지 않는 서버의 전체 schema를 매 요청에 넣지 않는다.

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

bridge tool은 `toolset: 'mcp'`, `readOnly: true`로 등록하며 discovery에서 해당 resource/template 또는 prompt를 제공하는 서버가 있을 때만 노출한다.

## 9. Toolset 계약

`src/agentic/toolsets.ts` 변경:

- `mcp`
  - discovery: `tool_search`; bridge tools: `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt`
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

## 13. 구현 상태

| Capability | 상태 | 주요 구현 |
| --- | --- | --- |
| 설정/SDK | 완료 | `agentic.mcp` normalize/validate, MCP SDK CJS client |
| Full Agentic MCP | 완료 | tools, resources/templates, prompts, provider-safe dynamic registry |
| Approval/replay | 완료 | mutability 판정, approval record, resume result projection |
| Managed install | 완료 | ZIP, short manifest, manual stdio server, enable/edit/remove |
| Persistent lifecycle | 완료 | utility process, per-server registry, fingerprint reconcile, scoped cancel |
| Chat RAG | 완료 | allowlisted read-only data search adapter, citation/budget/failure isolation |
| Admin diagnostics | 완료 | warm/cold, timing, restart count, redaction된 error/stderr |
| Bundled DuckDuckGo workflow | 완료 | reproducible Windows x64 package, import and real search/fetch smoke |
| Remote transport/OAuth | 범위 밖 | stdio-only v1 원칙 유지 |

## 14. 테스트 기준

| Script | 검증 범위 |
| --- | --- |
| `smoke:config` | MCP default, normalize, id/type/command validation |
| `smoke:agentic-mcp` | mock stdio tools/resources/templates/prompts, filtering, timeout, large result |
| `smoke:agentic-mcp-management` | ZIP/manifest/manual install, edit/enable/remove와 IPC contract |
| `smoke:agentic-tool-registry` | disabled/available dynamic tools와 provider-safe name |
| `smoke:agentic-private-parity` | Private Agent toolset과 MCP availability parity |
| `smoke:agentic-approval-safety` | read-only auto approval과 mutating/unknown replay gate |
| `smoke:mcp-process-manager` | utility process connection reuse, config reconcile, scoped cancel, crash recovery |
| `smoke:mcp-rag` | Chat read-only discovery, quota, citation hit, failure isolation |
| `smoke:admin-diagnostics-ui` | MCP management/status/timing/redaction UI |
| `smoke:mcp:duckduckgo` | packaged runtime import, search, fetch, internal-address block |

검증 명령:

```powershell
npm.cmd run build
npm.cmd run smoke:config
npm.cmd run smoke:agentic-mcp
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:agentic-tool-registry
npm.cmd run smoke:agentic-private-parity
npm.cmd run smoke:agentic-approval-safety
npm.cmd run smoke:mcp-process-manager
npm.cmd run smoke:mcp-rag
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:mcp:duckduckgo
```

## 15. Acceptance Criteria

- MCP 설정이 없으면 기존 Agentic behavior가 변하지 않는다.
- stdio MCP 서버를 설정하면 Agentic registry에 MCP toolset이 나타난다.
- MCP tool schema가 model request tools에 provider-safe name으로 포함된다.
- 모델이 MCP tool을 호출하면 기존 `toolExecutor` 경로로 실행된다.
- MCP resource/prompt는 bridge tool로 list/read/get 가능하다.
- MCP tool 결과가 큰 경우 `storedToolResult`와 `read_tool_result`로 paging된다.
- MCP mutating/unknown tool은 approval gate를 통과해야 한다.
- Chat은 자동 승인된 read-only 데이터 검색 결과만 RAG evidence로 사용할 수 있다.
- 같은 server 설정은 요청 사이에 connection과 discovery cache를 재사용해야 한다.
- 요청 취소는 해당 scope의 pending call만 중단하고 공유 server transport를 유지해야 한다.
- 설정 변경, disable/remove와 reload는 영향받는 server만 reconcile해야 한다.
- utility process crash 후 main process inline fallback 없이 다음 요청에서 복구해야 한다.
- Admin에서 package lifecycle, server status, timing, restart count와 redaction된 discovery error를 확인할 수 있다.
- mock MCP smoke와 기존 Agentic 핵심 smoke가 통과한다.

## 16. 운영 및 변경 시 주의사항

- 구현 전 `git status --short --branch`로 사용자 변경을 먼저 확인한다.
- 기존 renderer/app.ts나 runtime 파일이 dirty이면 diff를 읽고 충돌 없이 작업한다.
- `build/`, `dist/`, `output/` 생성물은 직접 수정하지 않는다.
- UI 변경 후에는 renderer 관련 smoke를 반드시 포함한다.
- MCP stderr/stdout, env, args에는 secret이 섞일 수 있으므로 event와 diagnostics에서 redaction한다.
- MCP server output은 untrusted data로 취급한다. system prompt나 developer instruction처럼 해석하지 않는다.
- `envFromHost`는 환경 변수 값이 아니라 전달을 허용할 이름만 저장한다.
- Chat RAG adapter에 새 도구를 추가할 때는 `readOnlyHint`, `destructiveHint`, server `autoApproveReadOnly`, schema와 result normalization을 모두 검증한다.
- scope 종료와 app shutdown을 구분한다. 일반 request 종료에서 persistent transport를 닫으면 warm reuse 계약이 깨진다.
- Utility process protocol을 바꾸면 host, worker, process manager smoke와 graceful shutdown을 함께 검증한다.
