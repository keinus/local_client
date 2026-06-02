# Private Agent Agentic Runtime Adoption Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `dist/private-agent`의 `AIAgent` 중심 agentic runtime을 이 프로젝트에 이식하고, 별도 `Agentic` 화면에서 사용자가 지정한 workspace 폴더를 실행 기준 cwd로 사용하게 만든다.

**Architecture:** 핵심 이식 대상은 화면이 아니라 Private Agent의 실행 커널이다. 앱 데이터 아래에 `PRIVATE_HOME`에 대응하는 agentic home을 두고, 그 안에 session DB, memory, prompt snapshot, trace, approval, dispatcher state를 저장한다. Workspace 폴더는 session state의 주 저장소가 아니라 `TERMINAL_CWD`/workdir에 대응하는 실행 기준이며, 폴더 내부 `.agentic/`에는 portable policy와 workspace identity만 둔다.

**Tech Stack:** Electron, TypeScript/CommonJS, IPC bridge, OpenAI-compatible provider server, `better-sqlite3`, Node child process, existing smoke scripts.

---

## 이식 방향

Private Agent의 agentic 기능은 `workspace_id` 기반 상태 모델이 아니라 `AIAgent.run_conversation()` 중심의 반복 실행 루프, tool registry/toolsets, 중앙 session DB, prompt snapshot, memory, session_search, file/terminal/process 도구, context compression, delegation, cron, kanban, MCP 확장이 결합된 runtime이다.

따라서 이 계획의 개발 전략은 다음 순서를 따른다.

1. 먼저 제품 진입 계약을 고정한다. 기존 `Workspace`는 `Chat`으로 바꾸고, `Agentic`은 별도 상위 화면으로 만든다.
2. `Agentic` 화면에서 workspace 폴더를 지정한 뒤에만 agentic 실행을 허용한다.
3. 그 다음 Private Agent와 같은 runtime kernel을 만든다.
4. 그 runtime이 사용할 agentic home, session DB, prompt snapshot, memory, tool registry를 만든다.
5. Workspace 선택은 runtime의 cwd/workdir 지정 계층으로 연결한다.
6. UI는 runtime 상태를 관찰하고 승인/취소/재개를 제어하는 shell로 만든다.
7. Cron, Kanban, MCP는 핵심 interactive runtime 이후 같은 architecture 위에 단계적으로 붙인다.

이 방향이면 `Agentic` 화면과 workspace UX는 유지하면서도, 실제 agentic loop는 Private Agent 구현 방식에 맞게 이식된다.

## 제품 화면 구조

이 계획의 제품 구조는 다음 결정을 전제로 한다.

1. 현재 앱의 `Workspace` 화면 명칭은 `Chat`으로 바꾼다.
2. `Chat`은 기존 대화, thread, RAG, 일반 provider 요청을 담당한다.
3. `Agentic`은 `Chat`과 같은 레벨의 별도 상위 화면으로 만든다.
4. `Agentic` 화면은 workspace 폴더를 지정하기 전에는 agentic 실행을 시작할 수 없다.
5. 사용자가 `Agentic`에서 선택한 workspace 폴더가 Private Agent의 `TERMINAL_CWD`/기본 `workdir` 역할을 한다.
6. Private Agent 기능은 `Agentic` 화면에서만 실행한다. 일반 `Chat` 요청은 file/terminal/process/delegation 같은 agentic tool surface를 열지 않는다.
7. `Chat`에서 `Agentic`으로 prompt를 넘기는 기능은 허용하되, 이 경우에도 `Agentic` 화면에서 workspace 폴더 선택과 권한 scope 확인을 거친 뒤 실행한다.

여기서 `workspace`라는 단어는 두 의미로 분리한다.

| 구분 | 의미 | 처리 |
|---|---|---|
| 기존 앱 화면 `Workspace` | 일반 채팅 작업면 | 표시명을 `Chat`으로 변경 |
| Agentic workspace 폴더 | agent가 파일을 읽고 명령을 실행할 프로젝트 폴더 | `Agentic` 화면에서 사용자가 선택 |

따라서 사용자가 보는 기본 흐름은 다음과 같다.

```text
앱 실행
  -> Chat 화면: 기존 채팅 기능 사용
  -> Agentic 화면 진입
      -> workspace 폴더 선택
      -> .agentic/workspace.json, .agentic/policy.json 확인 또는 생성
      -> 중앙 agentic state에 workspace id/root 등록
      -> tool scope와 approval policy 표시
      -> agentic task 작성
      -> Private Agent runtime 실행
      -> timeline, tool calls, approval, memory, process 상태 표시
```

이 흐름은 단순히 폴더를 저장하는 UI가 아니다. workspace 폴더 지정 후에야 project context, file tools, terminal/process cwd, session_search workspace filter, delegation child workspace hint가 모두 같은 root를 기준으로 묶인다.

## 이식 원칙

### 1. Agentic Home은 `PRIVATE_HOME` 대응 계층이다

Private Agent는 `PRIVATE_HOME` 또는 `~/.private`를 profile 단위 상태 루트로 사용한다. 이 프로젝트에서는 앱 data 아래에 다음 구조를 만든다.

```text
data/
  agentic/
    state.sqlite
    memories/
      MEMORY.md
      USER.md
      workspaces/
        <workspace-id>/
          MEMORY.md
    traces/
    approvals.json
    processes/
    kanban/
    cron/
    cache/
```

`data/agentic`은 Private Agent의 `PRIVATE_HOME`에 대응한다. session history, prompt snapshot, memory, trace, approval, process registry, cron/kanban state는 기본적으로 이 중앙 상태 루트에 저장한다.

### 2. Workspace 폴더는 상태 루트가 아니라 실행 기준이다

Workspace 폴더는 Private Agent의 `TERMINAL_CWD`와 `workdir`에 대응한다. Agentic 화면에서 사용자가 폴더를 지정하면 runtime은 그 폴더를 다음 용도로 사용한다.

- project context 파일 탐색 기준
- file tool의 기본 root
- terminal/process tool의 기본 cwd
- delegation child prompt의 workspace path hint
- session filtering과 UI grouping의 기준
- workspace policy 적용 기준

Workspace 폴더 내부에는 portable한 최소 설정만 둔다.

```text
<workspace>/
  .agentic/
    workspace.json
    policy.json
    .gitignore
```

`workspace.json`은 stable workspace id와 표시 이름을 저장한다. `policy.json`은 read/write/execute scope, deny path, approval 기본값, secret pattern, symlink 처리 정책을 저장한다. 민감한 transcript, prompt snapshot, memory 원문, process log는 기본적으로 workspace 폴더에 두지 않는다.

### 3. Provider 요청은 경로가 아니라 workspace id를 전달한다

Renderer는 절대 경로를 provider request에 직접 넣지 않는다. Main/IPC가 폴더 선택을 처리하고 중앙 registry에 workspace id를 등록한다. Provider는 `metadata.agentic.workspace_id`를 받아 registry에서 검증된 root와 policy를 조회한다.

```json
{
  "metadata": {
    "thread_id": "chat-thread-id",
    "agentic": {
      "enabled": true,
      "workspace_id": "workspace-id",
      "session_id": "agentic-session-id"
    }
  }
}
```

`agentic.enabled: true`인데 `workspace_id`가 없으면 요청을 거부한다. 일반 Chat 요청은 agentic metadata 없이 기존 provider path를 사용한다.

### 4. Private Agent식 runtime이 제품 기능보다 먼저다

Agentic 화면은 중요하지만 이식의 성공 기준은 UI가 아니다. 최소 성공 기준은 다음 runtime 기능이다.

- 중앙 session DB와 prompt snapshot
- stable/context/volatile system prompt builder
- tool registry와 toolset resolution
- memory와 session_search
- tool-call validation, recovery, result feedback loop
- file/search tool
- approval-gated write/patch/terminal/process tool
- context compression과 session lineage
- delegation child agent

이 기능 없이 workspace 화면만 추가하면 Private Agent 구현을 이식한 것이 아니다.

## 변경 영역

### Agentic Runtime Core

| 파일 | 책임 |
|---|---|
| `src/agentic/types.ts` | session, message, tool call, workspace, policy, runtime event의 공통 타입 |
| `src/agentic/privateHome.ts` | 앱 data 기반 agentic home 경로 계산과 디렉터리 초기화 |
| `src/agentic/sessionDb.ts` | `state.sqlite` schema, sessions/messages/tool events/prompt snapshots/FTS 관리 |
| `src/agentic/workspaceRegistry.ts` | workspace id, root, display name, last active, policy version 중앙 등록 |
| `src/agentic/workspacePolicy.ts` | `.agentic/policy.json` 생성, 로드, 정규화, deny/allow 판정 |
| `src/agentic/projectContext.ts` | workspace root 기준 context 파일 탐색과 prompt용 정리 |
| `src/agentic/promptBuilder.ts` | stable/context/volatile prompt part 구성과 snapshot key 계산 |
| `src/agentic/toolsets.ts` | Private Agent식 toolset 정의와 alias/include resolution |
| `src/agentic/toolRegistry.ts` | tool schema, handler, check function, dynamic schema override 등록 |
| `src/agentic/runtime/privateAgentRuntime.ts` | `AIAgent.run_conversation()`에 대응하는 중심 실행 루프 |
| `src/agentic/runtime/iterationBudget.ts` | parent/child agent별 iteration budget 관리 |
| `src/agentic/runtime/toolExecutor.ts` | tool call validation, dispatch, 병렬/순차 실행, result ordering |
| `src/agentic/runtime/responseRecovery.ts` | invalid JSON, invalid tool, empty response, truncation, fallback recovery |
| `src/agentic/runtime/contextCompressor.ts` | 긴 대화 압축, session lineage split, active task 보존 |
| `src/agentic/runtime/providerAdapter.ts` | provider별 request/response normalize, reasoning/tool call field 처리 |

### Agentic Tools

| 파일 | 책임 |
|---|---|
| `src/agentic/tools/fileTools.ts` | `read_file`, `write_file`, `patch`, `search_files` |
| `src/agentic/tools/terminalTool.ts` | foreground/background command 실행, timeout, cwd, approval |
| `src/agentic/tools/processRegistry.ts` | background process poll/log/wait/kill/stdin 관리 |
| `src/agentic/tools/memoryTool.ts` | `MEMORY.md`, `USER.md`, workspace memory 읽기/쓰기 |
| `src/agentic/tools/sessionSearchTool.ts` | central DB FTS 검색, lineage 제외, session 요약 |
| `src/agentic/tools/todoTool.ts` | agent-local todo state 관리 |
| `src/agentic/tools/delegateTool.ts` | child runtime 생성, toolset 제한, timeout, interrupt propagation |
| `src/agentic/tools/cronjobTool.ts` | 예약 agent run 생성/조회/수정 |
| `src/agentic/tools/kanbanTools.ts` | dispatcher worker protocol용 `kanban_*` tool |
| `src/agentic/tools/clarifyTool.ts` | 사용자 확인이 필요한 경우의 controlled clarification |
| `src/agentic/tools/codeExecutionTool.ts` | 격리된 계산/스크립트 실행 도구 |
| `src/agentic/approvalStore.ts` | write/execute approval 요청, 응답, audit record |
| `src/agentic/toolGuards.ts` | root escape, symlink, secret path, dangerous command guard |

### UI, IPC, Provider

| 파일 | 책임 |
|---|---|
| `renderer/app.ts` | `Workspace` 표시명을 `Chat`으로 전환, `Agentic` 화면 host 추가 |
| `renderer/styles.css` | Agentic workspace picker, run timeline, approval panel, memory/scope panel |
| `renderer/chat-markdown-viewer.tsx` | Agentic 결과 rendering이 markdown viewer 확장을 요구할 때만 수정 |
| `preload.ts` | workspace 선택, agentic run 시작/취소/재개, approval API 노출 |
| `src/ipc.ts` | dialog, registry, state query, approval, runtime event bridge |
| `src/providerServer.ts` | `metadata.agentic` 검증과 `PrivateAgentRuntime` 실행 연결 |
| `main.ts` | 필요한 IPC wiring과 안전한 folder dialog 연결 |

### Smoke와 문서

| 파일 | 책임 |
|---|---|
| `scripts/smoke-agentic-private-home.ts` | agentic home 생성과 경로 분리 검증 |
| `scripts/smoke-agentic-session-db.ts` | session/message/system prompt/FTS/lineage 검증 |
| `scripts/smoke-agentic-tool-registry.ts` | tool registry, toolset resolution, availability filtering 검증 |
| `scripts/smoke-agentic-prompt-snapshot.ts` | first-turn prompt snapshot 저장과 session 내 재사용 검증 |
| `scripts/smoke-agentic-memory.ts` | `MEMORY.md`/`USER.md` snapshot과 memory write 검증 |
| `scripts/smoke-agentic-session-search.ts` | current lineage 제외와 summary fallback 검증 |
| `scripts/smoke-agentic-runtime-loop.ts` | model tool call -> tool result -> final answer loop 검증 |
| `scripts/smoke-agentic-file-tools.ts` | read/search/write/patch scope와 approval 검증 |
| `scripts/smoke-agentic-terminal-process.ts` | terminal/process lifecycle과 approval 검증 |
| `scripts/smoke-agentic-delegation.ts` | child session, toolset narrowing, timeout, interrupt 검증 |
| `scripts/smoke-agentic-context-compression.ts` | compression 후 parent/child session lineage 검증 |
| `scripts/smoke-agentic-workspace-ui.ts` | Chat/Agentic 분리와 workspace picker 기본 흐름 검증 |
| `README.md` | Chat/Agentic 구조, agentic home, workspace policy 설명 |
| `manual.md` | Agentic workspace 선택, 권한 승인, memory/session_search 사용법 |
| `prd.md` | 제품 구조와 runtime parity 범위 반영 |

## 데이터 모델

### `state.sqlite`

중앙 DB는 Private Agent의 `state.db` 역할을 한다.

| 테이블 | 책임 |
|---|---|
| `agentic_workspaces` | workspace id, root, display name, policy hash, last active |
| `sessions` | session id, source, workspace id, parent session id, model, config, system prompt snapshot, status |
| `messages` | session id별 user/assistant/tool message, tool call, reasoning field |
| `messages_fts` | session transcript 검색용 FTS |
| `messages_fts_trigram` | CJK substring 검색용 trigram FTS |
| `tool_events` | tool call 시작/완료/오류/승인 대기/승인 거절 event |
| `prompt_snapshots` | prompt hash, source input hash, created at |
| `runs` | UI에서 관찰하는 개별 execution run |
| `processes` | background process session 상태 |
| `approvals` | write/execute 승인 요청과 결정 audit |

`sessions.parent_session_id`는 context compression과 delegation child session을 모두 표현한다. `session_search`는 이 lineage를 따라 current session과 같은 root lineage를 결과에서 제외한다.

### Memory 파일

Private Agent parity를 위해 built-in memory는 agentic home의 profile memory를 기본으로 둔다.

```text
data/agentic/memories/
  MEMORY.md
  USER.md
```

Workspace별 memory는 이 프로젝트의 제품 요구를 반영한 추가 계층이다.

```text
data/agentic/memories/workspaces/<workspace-id>/MEMORY.md
```

Prompt injection 순서는 다음과 같다.

1. `USER.md`
2. profile `MEMORY.md`
3. workspace `MEMORY.md`

Memory snapshot은 session 시작 시 고정한다. 같은 session 안에서는 disk memory가 바뀌어도 system prompt snapshot은 바꾸지 않는다. memory tool 응답은 live state를 보여줄 수 있지만, system prompt는 session snapshot을 유지한다.

Memory에 저장하지 않는 항목은 다음과 같다.

- 현재 task 진행 상황
- 일시적 계획
- 방금 실행한 명령 결과
- PR 번호
- commit SHA
- 일회성 파일 경로
- 이번 run에서만 유효한 오류

이 항목은 memory가 아니라 session history와 session_search가 담당한다.

## Runtime Contract

### `AgenticRuntimeContext`

모든 agentic run은 다음 context를 가진다.

| 필드 | 의미 |
|---|---|
| `agenticHome` | `data/agentic` 절대 경로 |
| `workspaceId` | stable workspace id |
| `workspaceRoot` | 실행 기준 root, Private Agent의 `TERMINAL_CWD` 대응 |
| `allowedRoot` | file/process tool이 벗어나면 안 되는 root |
| `policy` | workspace policy와 app-level approval policy를 합친 결과 |
| `sessionId` | 현재 session id |
| `parentSessionId` | compression/delegation child인 경우 parent session id |
| `threadId` | Chat에서 넘어온 경우 원본 thread id |
| `enabledToolsets` | model에 노출할 toolset 목록 |
| `disabledToolsets` | 강제로 숨길 toolset 목록 |
| `modelProfile` | provider/model/base_url/reasoning/fallback 설정 |
| `promptSnapshotId` | 재사용할 prompt snapshot id |
| `runId` | UI timeline과 cancel을 연결할 run id |

### Toolsets

Private Agent의 기본 구조를 TypeScript로 옮긴다.

| Toolset | Tools |
|---|---|
| `file` | `read_file`, `write_file`, `patch`, `search_files` |
| `terminal` | `terminal`, `process` |
| `skills` | `skills_list`, `skill_view` |
| `todo` | `todo` |
| `memory` | `memory` |
| `session_search` | `session_search` |
| `clarify` | `clarify` |
| `code_execution` | `execute_code` |
| `delegation` | `delegate_task` |
| `cronjob` | `cronjob` |
| `kanban` | `kanban_show`, `kanban_list`, `kanban_complete`, `kanban_block`, `kanban_heartbeat`, `kanban_comment`, `kanban_create`, `kanban_link`, `kanban_unblock` |
| `private-cli` | interactive agent 기본 도구 묶음 |
| `safe` | terminal/public network 없이 read/search/memory/session_search 중심 도구 |

Tool registry는 각 tool에 대해 다음 metadata를 가진다.

- `name`
- `toolset`
- `schema`
- `handler`
- `checkFn`
- `dynamicSchemaOverrides`
- `maxResultSizeChars`
- `readOnly`
- `requiresApproval`
- `agentLocal`

`checkFn` 결과는 짧은 TTL로 캐시한다. terminal backend, MCP 연결, 환경 변수, 외부 실행 가능 여부 같은 check가 매 요청마다 반복되지 않게 한다.

## 개발 단계

### Phase 1: Agentic Home과 Session DB

**목표:** Private Agent의 `PRIVATE_HOME/state.db`에 대응하는 중앙 상태 루트를 만든다.

- [ ] `data/agentic` 경로 계산 규칙을 정한다.
- [ ] app data와 workspace 폴더를 명확히 분리한다.
- [ ] `state.sqlite` 초기화와 migration entrypoint를 만든다.
- [ ] `sessions` table에 `system_prompt`, `parent_session_id`, `workspace_id`, model/config/status/cost/token field를 둔다.
- [ ] `messages` table에 role/content/tool_call/tool_result/reasoning metadata를 저장한다.
- [ ] `messages_fts`와 `messages_fts_trigram`을 만든다.
- [ ] session prompt snapshot update API를 만든다.
- [ ] compression child와 delegation child가 parent lineage를 가질 수 있게 한다.
- [ ] DB write contention을 줄이기 위해 WAL 설정과 busy timeout을 적용한다.

**완료 기준:** 한 session의 prompt snapshot, messages, tool events를 저장하고, FTS로 검색하며, parent-child lineage를 조회할 수 있다.

### Phase 2: Workspace 선택과 Chat/Agentic 화면 분리

**목표:** 제품 표면은 `Chat`과 `Agentic`으로 분리하되, workspace는 runtime cwd로만 취급한다.

- [ ] 기존 `Workspace` 표시명을 `Chat`으로 바꾼다.
- [ ] `Agentic` 상위 화면을 추가한다.
- [ ] Agentic 초기 화면은 workspace 폴더 선택 전에는 실행 composer를 비활성화한다.
- [ ] 폴더 선택은 main process dialog로 처리한다.
- [ ] 선택된 폴더에 `.agentic/workspace.json`이 없으면 생성한다.
- [ ] `.agentic/policy.json`이 없으면 기본 policy를 생성한다.
- [ ] 중앙 DB의 `agentic_workspaces`에 workspace id와 root를 등록한다.
- [ ] Renderer는 workspace root 대신 workspace id만 보관한다.
- [ ] Chat에서 Agentic으로 prompt를 넘길 때도 workspace 선택이 먼저 필요하게 한다.

**완료 기준:** 같은 폴더를 다시 선택하면 같은 workspace id가 복원되고, workspace id 없이 agentic run을 시작할 수 없다.

### Phase 3: Tool Registry와 Toolset Resolution

**목표:** Private Agent의 `tools.registry`, `model_tools`, `toolsets` 구조를 이식한다.

- [ ] tool registry entry 타입을 정의한다.
- [ ] tool 등록 API를 만든다.
- [ ] toolset 정의와 include/alias resolution을 만든다.
- [ ] `enabledToolsets`가 있으면 해당 toolset만 노출한다.
- [ ] `disabledToolsets`는 마지막에 차감 적용한다.
- [ ] `checkFn`이 false인 tool은 schema에서 제외한다.
- [ ] `dynamicSchemaOverrides`를 schema 생성 시점에 병합한다.
- [ ] agent-local tool과 일반 registry-dispatch tool을 구분한다.
- [ ] UI와 smoke에서 현재 사용 가능한 toolset 목록을 조회할 수 있게 한다.

**완료 기준:** 같은 runtime context에서 tool profile을 바꾸면 model에 노출되는 tool schema가 달라지고, unavailable tool은 schema에 들어가지 않는다.

### Phase 4: Prompt Builder와 Project Context

**목표:** Private Agent처럼 system prompt를 stable/context/volatile 계층으로 구성하고 session 첫 턴 snapshot을 재사용한다.

- [ ] stable part에 identity, core behavior, tool-use guidance를 둔다.
- [ ] tool 노출 여부에 따라 memory/session_search/kanban guidance를 조건부로 추가한다.
- [ ] skills toolset이 있으면 skills prompt snapshot을 stable part에 넣는다.
- [ ] context part는 workspace root 기준 project context 파일로 만든다.
- [ ] project context 탐색 순서는 `.private.md`, `PRIVATE.md`, `AGENTS.md`, `agents.md`, `CLAUDE.md`, `claude.md`, `.cursorrules`, `.cursor/rules/*.mdc`로 한다.
- [ ] volatile part에 memory snapshot, timestamp, session id, model/provider, workspace hint를 넣는다.
- [ ] session 첫 턴에 system prompt를 생성하고 DB에 저장한다.
- [ ] 같은 session의 후속 요청은 DB에 저장된 system prompt를 재사용한다.
- [ ] prompt snapshot hash에는 project context hash, memory snapshot hash, toolset hash, policy hash, model profile hash를 포함한다.

**완료 기준:** 같은 session에서는 memory나 policy 파일이 바뀌어도 system prompt가 흔들리지 않고, 새 session에서는 새 snapshot이 생성된다.

### Phase 5: Memory Tool과 Background Review

**목표:** Private Agent의 `MEMORY.md`/`USER.md` 기반 장기 기억을 이식하고 workspace memory는 추가 계층으로 붙인다.

- [ ] agentic home의 `memories/MEMORY.md`와 `memories/USER.md`를 만든다.
- [ ] workspace별 `memories/workspaces/<workspace-id>/MEMORY.md`를 만든다.
- [ ] session 시작 시 세 memory 파일을 읽고 frozen snapshot을 만든다.
- [ ] memory tool은 read/write/list/delete 성격의 operation을 제공한다.
- [ ] memory write는 user/profile/workspace target을 명시하게 한다.
- [ ] task progress와 transient result 저장을 거부하는 validation을 둔다.
- [ ] final response 후 background memory review hook을 둘 수 있게 runtime event를 만든다.
- [ ] memory review agent는 `memory`와 `skills` toolset만 갖는 제한된 child runtime으로 실행한다.

**완료 기준:** session prompt에는 frozen memory snapshot이 들어가고, memory tool의 live write는 다음 session부터 prompt에 반영된다.

### Phase 6: Session Search

**목표:** Private Agent의 session recall을 중앙 DB FTS와 summary 기반으로 이식한다.

- [ ] `session_search` tool schema를 등록한다.
- [ ] query가 있으면 FTS/trigram FTS에서 matching messages를 찾는다.
- [ ] query가 비어 있으면 최근 session 목록을 반환한다.
- [ ] current session lineage는 결과에서 제외한다.
- [ ] delegation child와 compression child는 root parent session으로 resolve한다.
- [ ] hidden source session은 기본 검색에서 제외한다.
- [ ] top sessions는 raw transcript가 아니라 focused summary로 반환한다.
- [ ] summarizer provider가 없거나 실패하면 bounded raw preview fallback을 반환한다.
- [ ] Agentic UI 기본값은 current workspace filter로 두되, tool 자체는 `current_workspace`와 `all_profile` scope를 지원한다.

**완료 기준:** 현재 session과 같은 lineage는 검색 결과에 나오지 않고, 과거 session은 요약 형태로 model에 제공된다.

### Phase 7: Private Agent Runtime Loop

**목표:** `AIAgent.run_conversation()`에 대응하는 TypeScript runtime loop를 만든다.

- [ ] run 시작 시 session을 만들거나 기존 session을 resume한다.
- [ ] session DB에서 기존 messages를 불러온다.
- [ ] 첫 턴이면 prompt builder로 system prompt를 만들고 저장한다.
- [ ] 후속 턴이면 저장된 system prompt를 재사용한다.
- [ ] model request 전에 context compression 필요 여부를 검사한다.
- [ ] provider adapter가 OpenAI-compatible request와 provider별 차이를 normalize한다.
- [ ] model response에서 assistant content, reasoning, tool calls를 normalize한다.
- [ ] tool call JSON이 invalid이면 tool error result를 만들어 loop에 돌려준다.
- [ ] 존재하지 않는 tool name이면 tool error result를 만들어 loop에 돌려준다.
- [ ] tool calls가 있으면 tool executor로 실행하고 결과를 messages에 append한다.
- [ ] tool 결과를 다시 model context에 넣고 다음 iteration을 진행한다.
- [ ] final answer가 나오면 session/run 상태를 complete로 저장한다.
- [ ] empty response, truncation, invalid tool loop, provider failure는 recovery policy로 처리한다.
- [ ] cancel 요청은 parent와 active child runtime에 interrupt로 전파한다.

**완료 기준:** model이 tool call을 요청하면 tool 실행 결과가 다시 model로 들어가고, 최종 assistant answer까지 같은 run timeline에 저장된다.

### Phase 8: Tool Execution, File Tools, Approval

**목표:** Private Agent의 local action layer를 workspace policy와 approval로 감싼다.

- [ ] `read_file`은 allowed root와 deny path를 검사한다.
- [ ] `search_files`는 workspace root 기준으로 파일명/본문 검색을 수행한다.
- [ ] `write_file`은 approval required event를 생성하고 승인 후에만 실행한다.
- [ ] `patch`는 diff preview와 approval record를 남기고 승인 후 적용한다.
- [ ] symlink가 workspace root 밖을 가리키면 차단한다.
- [ ] `.env`, credential, key file, app data private state는 기본 deny path에 넣는다.
- [ ] tool result는 max size를 넘으면 요약 또는 truncation marker를 붙인다.
- [ ] read-only tool은 병렬 실행 후보로 두고, write/execute tool은 순차 실행한다.
- [ ] tool result 순서는 model이 요청한 tool call 순서를 유지한다.

**완료 기준:** root 밖 read/write가 차단되고, write/patch는 UI approval 없이는 실행되지 않는다.

### Phase 9: Terminal과 Process Tool

**목표:** Private Agent의 `terminal`/`process` actuation layer를 승인 기반으로 이식한다.

- [ ] terminal command schema에 command, workdir, timeout, background, notify option을 둔다.
- [ ] workdir이 없으면 workspace root를 사용한다.
- [ ] workdir이 workspace root 밖이면 policy가 허용한 경우만 실행한다.
- [ ] dangerous command는 approval required event를 만든다.
- [ ] foreground command는 timeout과 stdout/stderr capture를 갖는다.
- [ ] background command는 process registry에 session을 남긴다.
- [ ] `process` tool은 poll/log/wait/kill/stdin operation을 제공한다.
- [ ] command output은 log redaction과 size cap을 적용한다.
- [ ] UI는 running process와 kill action을 보여준다.

**완료 기준:** 승인된 command는 workspace cwd에서 실행되고, background process는 이후 tool call과 UI에서 추적/종료할 수 있다.

### Phase 10: Context Compression

**목표:** 긴 agentic loop에서 단순 truncation 대신 Private Agent식 session lineage split을 수행한다.

- [ ] token budget warning과 compression trigger를 정의한다.
- [ ] compressor는 active user task, tool results, pending decisions를 보존하는 summary를 만든다.
- [ ] compression 발생 시 parent session을 `end_reason='compression'`으로 닫는다.
- [ ] child continuation session을 만들고 `parent_session_id`를 설정한다.
- [ ] child session은 compressed summary와 최신 context로 이어간다.
- [ ] session_search는 compression lineage를 하나의 current lineage로 보고 제외한다.
- [ ] prompt snapshot은 continuation session에 맞게 새로 저장한다.

**완료 기준:** 긴 대화가 압축되어도 session_search가 자기 자신을 검색하지 않고, 사용자는 같은 run이 이어진 것으로 본다.

### Phase 11: Delegation

**목표:** `delegate_task`를 child `PrivateAgentRuntime` 생성으로 이식한다.

- [ ] delegate tool은 single task와 batch tasks를 지원한다.
- [ ] child는 parent의 provider/model/base_url/api key를 기본 상속한다.
- [ ] delegation config는 child provider override를 지원한다.
- [ ] child session은 `parent_session_id`로 parent session을 참조한다.
- [ ] child prompt에는 workspace path hint를 넣는다.
- [ ] child가 workspace를 `/workspace` 같은 임의 경로로 가정하지 못하게 prompt rule을 둔다.
- [ ] leaf child는 `delegation`, `clarify`, `memory`, `execute_code`를 기본 제거한다.
- [ ] orchestrator child는 config가 허용할 때만 `delegation` toolset을 유지한다.
- [ ] `max_concurrent_children`, `child_timeout_seconds`, `max_spawn_depth`, `orchestrator_enabled`를 적용한다.
- [ ] parent cancel은 active children에 interrupt로 전파한다.
- [ ] child result는 summary/self-report로 취급하고 parent가 검증해야 한다는 guidance를 둔다.
- [ ] memory manager는 delegation 결과 hook을 받을 수 있다.

**완료 기준:** parent runtime이 child runtime을 생성하고, child는 제한된 toolset과 같은 workspace hint로 실행되며, 결과는 parent tool result로 돌아온다.

### Phase 12: Skills

**목표:** Private Agent의 skills prompt와 skills tools를 agentic runtime에 연결한다.

- [ ] skills directory 위치를 agentic home 기준으로 정한다.
- [ ] `skills_list`는 사용 가능한 skill metadata를 반환한다.
- [ ] `skill_view`는 특정 skill 내용을 반환한다.
- [ ] platform/toolset 조건에 따라 skill 노출을 필터링한다.
- [ ] prompt builder는 loaded skills와 relevant skills를 stable part에 넣는다.
- [ ] skills prompt snapshot을 disk cache와 in-process cache로 관리한다.
- [ ] background review agent가 skills 개선 제안을 남길 수 있는 hook을 둔다.

**완료 기준:** skills toolset이 켜진 session에서만 skills guidance와 skills tools가 model schema에 노출된다.

### Phase 13: Cronjob

**목표:** 현재 턴에 묶이지 않는 미래 시점 독립 agent run을 지원한다.

- [ ] cron state를 agentic home 아래에 저장한다.
- [ ] cronjob tool은 create/list/update/delete/run-now operation을 제공한다.
- [ ] job에는 prompt, schedule, enabled toolsets, model/provider override, workdir, no-agent mode를 저장한다.
- [ ] scheduler는 due job을 독립 session으로 실행한다.
- [ ] cron job의 workdir은 workspace registry나 절대 경로 policy를 통해 검증한다.
- [ ] UI는 예약된 agent run과 최근 실행 결과를 보여준다.

**완료 기준:** 사용자가 예약한 prompt가 지정된 workdir/toolset으로 독립 실행되고 session DB에 기록된다.

### Phase 14: Kanban Dispatcher

**목표:** Private Agent의 장기 multi-agent coordination layer를 이식한다.

- [ ] kanban board DB를 agentic home 아래에 둔다.
- [ ] task table은 status, assignee, parent/child relation, workspace_kind, workspace_path, worker_pid, heartbeat를 가진다.
- [ ] workspace_kind는 `scratch`, `dir`, `worktree`를 지원한다.
- [ ] `dir`과 `worktree` workspace_path는 절대 경로만 허용한다.
- [ ] dispatcher는 ready task를 claim하고 worker process를 spawn한다.
- [ ] worker env에는 board DB, task id, workspace path, agentic home을 주입한다.
- [ ] worker는 `kanban-worker` skill과 kanban toolset을 갖고 시작한다.
- [ ] `kanban_complete`, `kanban_block`, `kanban_heartbeat`, `kanban_comment`, `kanban_create`를 구현한다.
- [ ] dispatcher는 crashed/timed-out worker를 감지하고 task를 reclaim 또는 blocked로 전환한다.

**완료 기준:** board task가 worker process로 실행되고, worker는 workspace에서 작업한 뒤 kanban tool로 durable handoff를 남긴다.

### Phase 15: MCP와 Plugin Tool 확장

**목표:** Private Agent처럼 외부 tool surface를 tool registry에 동적으로 연결한다.

- [ ] MCP server별 toolset alias를 만든다.
- [ ] MCP tool schema를 registry entry로 등록한다.
- [ ] MCP availability check를 toolset check로 연결한다.
- [ ] credential과 remote access scope는 workspace policy와 app-level config로 제한한다.
- [ ] MCP tool 결과도 max size, redaction, event logging을 통과하게 한다.
- [ ] UI는 활성 MCP toolset과 unavailable reason을 표시한다.

**완료 기준:** MCP tool은 built-in tool과 같은 registry/filter/approval/event 경로를 통과한다.

### Phase 16: Agentic UI Runtime

**목표:** UI를 runtime observer/controller로 만든다.

- [ ] Agentic 화면은 workspace picker, composer, session list, run timeline으로 구성한다.
- [ ] timeline에는 model request, assistant partial, tool start, tool result, approval pending, error, compression, delegation spawn/complete를 표시한다.
- [ ] approval panel은 file write, patch, terminal/process 실행 요청을 보여준다.
- [ ] memory panel은 user/profile/workspace memory를 구분해서 보여준다.
- [ ] scope panel은 현재 workspace root, toolsets, deny paths, approval policy를 보여준다.
- [ ] process panel은 background process 상태와 kill action을 보여준다.
- [ ] cancel button은 current run과 active children/processes에 interrupt를 보낸다.
- [ ] session resume은 DB의 prompt snapshot과 messages를 기준으로 이어간다.

**완료 기준:** 사용자는 Agentic 화면에서 workspace를 선택하고, run을 시작하고, tool activity를 보고, 승인/거절/취소/재개를 할 수 있다.

### Phase 17: Documentation and Smoke

**목표:** runtime parity와 제품 UX를 문서화하고 자동 검증을 추가한다.

- [ ] README에 Chat/Agentic 분리와 agentic home 구조를 설명한다.
- [ ] manual에 workspace 선택, 권한 승인, memory, session_search, process 관리 방법을 설명한다.
- [ ] prd에 Private Agent runtime parity 범위와 단계별 도입 범위를 반영한다.
- [ ] `npm run smoke:agentic-private-home`을 추가한다.
- [ ] `npm run smoke:agentic-session-db`를 추가한다.
- [ ] `npm run smoke:agentic-tool-registry`를 추가한다.
- [ ] `npm run smoke:agentic-prompt-snapshot`을 추가한다.
- [ ] `npm run smoke:agentic-memory`를 추가한다.
- [ ] `npm run smoke:agentic-session-search`를 추가한다.
- [ ] `npm run smoke:agentic-runtime-loop`를 추가한다.
- [ ] `npm run smoke:agentic-file-tools`를 추가한다.
- [ ] `npm run smoke:agentic-terminal-process`를 추가한다.
- [ ] `npm run smoke:agentic-delegation`을 추가한다.
- [ ] `npm run smoke:agentic-context-compression`을 추가한다.
- [ ] `npm run smoke:agentic-workspace-ui`를 추가한다.
- [ ] `npm run smoke:all`에 안정화된 agentic smoke를 연결한다.

**완료 기준:** 핵심 runtime smoke가 모두 통과하고, UI 변경은 문서와 수동 검증 경로가 있다.

## 실행용 상세 태스크

이 섹션은 위 개발 단계를 실제 작업자가 바로 실행할 수 있도록 현재 저장소 구조에 맞춰 확장한 계획이다. 현재 worktree 기준으로 이미 `src/agentic/agenticLoop.ts`, `src/agentic/toolRegistry.ts`, `src/agentic/sessionStore.ts`, `src/providerServer.ts`, `renderer/app.ts`, `preload.ts`, `src/ipc.ts`에 agentic 초기 구현이 있다. 이 구현은 보존 가능한 부분을 흡수하되, Private Agent parity를 위해 runtime 중심 구조로 재편한다.

공통 실행 규칙:

- 모든 smoke script는 실패 시 `SMOKE FAIL:`로 시작하는 메시지와 비정상 종료 코드를 남긴다.
- TypeScript는 기존 CommonJS 스타일, 2칸 들여쓰기, 세미콜론, 작은따옴표를 따른다.
- `build/`, `dist/`, `output/`은 직접 수정하지 않는다.
- `src/agentic/agenticLoop.ts`의 기존 export인 `runAgenticLoop`, `createAgenticRunId`, `summarizeAgenticEvents`는 호환 wrapper로 유지한다.
- renderer에서 절대 workspace path를 provider request body에 직접 넣지 않는다. renderer는 `workspaceId`만 보관하고, main/provider가 registry에서 root를 조회한다.
- 구현 작업 시작 전에는 `superpowers:using-git-worktrees` 또는 별도 feature branch를 사용한다. main/master에서 바로 구현하지 않는다.
- 새 smoke가 Node만 필요하면 `package.json`에 `"smoke:<name>": "npm run build && node build/scripts/<name>.js"` 형식으로 추가한다.
- 새 smoke가 Electron native module 또는 Electron 환경을 필요로 하면 `"smoke:<name>": "npm run build && node build/scripts/run-electron-node.js build/scripts/<name>.js"` 형식으로 추가한다.
- 새 smoke를 `scripts/smoke-all.ts`에 넣을 때 Node smoke는 `nodeScript('<name>')`, Electron smoke는 `electronScript('<name>')`를 사용한다.

### Task 0: 기준선 확인과 실행 브랜치 준비

**Files:**
- Read: `package.json`
- Read: `tsconfig.json`
- Read: `src/agentic/agenticLoop.ts`
- Read: `src/agentic/toolRegistry.ts`
- Read: `src/agentic/sessionStore.ts`
- Read: `src/providerServer.ts`
- Read: `src/ipc.ts`
- Read: `preload.ts`
- Read: `renderer/app.ts`
- Read: `scripts/smoke-all.ts`

- [ ] **Step 1: 현재 상태 기록**

Run:

```powershell
git status --short
```

Expected: 현재 작업 중인 변경을 확인한다. 사용자 변경으로 보이는 파일은 되돌리지 않는다.

- [ ] **Step 2: 빌드 기준선 확인**

Run:

```powershell
npm run build
```

Expected: 기존 코드 기준 TypeScript와 renderer bundle이 빌드된다. 실패하면 agentic 구현 전에 원인을 기록하고 사용자에게 공유한다.

- [ ] **Step 3: 현재 agentic smoke 기준선 확인**

Run:

```powershell
npm run smoke:agentic-loop
npm run smoke:agentic-tool-validation
npm run smoke:agentic-cancel
```

Expected: 기존 agentic smoke의 현재 통과/실패 상태를 기록한다. 이 세 smoke는 이후 호환성 유지 기준으로 사용한다.

### Task 1: Product Entry Contract 고정

**Files:**
- Modify: `renderer/app.ts`
- Modify: `renderer/styles.css`
- Modify: `preload.ts`
- Modify: `src/ipc.ts`
- Create: `scripts/smoke-agentic-entry-contract.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** 기존 `Workspace` 화면은 `Chat`으로 표시하고, 별도 `Agentic` 화면에서 workspace 폴더 선택 후에만 agentic 실행을 시작하게 만든다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-entry-contract.ts`.

검증 항목:

- `renderer/app.ts`의 `VIEW_META.workspace.title` 또는 menu label이 사용자 화면에서 `Chat`으로 표시된다.
- `MENU`에 `agentic` view가 있다.
- `state.view` 기본값은 기존 호환을 위해 내부 key `workspace`를 유지하거나, migration이 있으면 `chat`으로 변환한다.
- `preload.ts`가 `selectAgenticWorkspace`, `listAgenticWorkspaces`, `startAgenticRun`, `cancelAgenticRun` API를 노출한다.
- `src/ipc.ts`에 `agentic:select-workspace`, `agentic:list-workspaces`, `agentic:start-run`, `agentic:cancel-run` handler가 있다.
- agentic workspace id 없이 start-run을 시도하면 거부하도록 handler 또는 provider contract가 존재한다.

Run:

```powershell
npm run build && node build/scripts/smoke-agentic-entry-contract.js
```

Expected: 아직 구현 전이므로 `SMOKE FAIL:`로 실패한다.

- [ ] **Step 2: renderer navigation 변경**

`renderer/app.ts`에서 사용자 표시명만 `Workspace`에서 `Chat`으로 바꾼다. 내부 key는 기존 코드 영향이 크므로 첫 단계에서는 `workspace`를 compatibility key로 유지한다.

필수 상태:

- `VIEW_META.workspace.title = 'Chat'`
- `MENU`의 `workspace` label은 `Chat`
- `MENU`에 `{ key: 'agentic', label: 'Agentic', detail: 'workspace 기반 자동 작업' }` 항목 추가
- `state.agenticWorkspaceId`, `state.agenticWorkspaceRootLabel`, `state.agenticRuns`, `state.agenticRunEvents`, `state.agenticApprovals` 추가

- [ ] **Step 3: Agentic view shell 추가**

`renderer/app.ts`에 `renderAgenticView()` 계층을 만든다.

필수 UI 요소:

- workspace picker button
- selected workspace summary
- workspace 선택 전 disabled composer
- task textarea
- run/cancel button
- run timeline container
- approval panel placeholder
- memory/scope/process panel placeholder

이 단계에서는 runtime 구현이 없어도 된다. 단, start button은 workspace 선택 전 비활성화되어야 한다.

- [ ] **Step 4: preload와 IPC 계약 추가**

`preload.ts`에 다음 API를 추가한다.

```ts
selectAgenticWorkspace: (payload) => ipcRenderer.invoke('agentic:select-workspace', payload),
listAgenticWorkspaces: () => ipcRenderer.invoke('agentic:list-workspaces'),
startAgenticRun: (payload) => ipcRenderer.invoke('agentic:start-run', payload),
cancelAgenticRun: (payload) => ipcRenderer.invoke('agentic:cancel-run', payload),
```

`src/ipc.ts`에는 아직 runtime이 없어도 최소 handler를 둔다.

필수 동작:

- `agentic:select-workspace`는 기존 `app:select-directory`와 같은 dialog를 사용하고, 이후 Task 3의 registry 함수로 연결할 수 있게 payload shape를 고정한다.
- `agentic:list-workspaces`는 registry 구현 전에는 빈 목록을 반환하지 말고 Task 3에서 구현할 함수 호출 위치를 만든다.
- `agentic:start-run`은 `workspaceId`가 없으면 `workspace_required` 오류를 던진다.
- `agentic:cancel-run`은 기존 `provider:abort-chat` 흐름에 연결 가능한 `runId`/`clientRequestId` 계약을 반환한다.

- [ ] **Step 5: package script와 smoke-all 연결**

`package.json`에 추가:

```json
"smoke:agentic-entry-contract": "npm run build && node build/scripts/smoke-agentic-entry-contract.js"
```

`scripts/smoke-all.ts`에 `nodeScript('smoke-agentic-entry-contract')`를 기존 UI smoke 근처에 추가한다.

- [ ] **Step 6: 검증**

Run:

```powershell
npm run smoke:agentic-entry-contract
npm run build
```

Expected: 둘 다 통과한다.

### Task 2: Agentic 공통 타입과 Agentic Home

**Files:**
- Create: `src/agentic/types.ts`
- Create: `src/agentic/privateHome.ts`
- Create: `scripts/smoke-agentic-private-home.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** Private Agent의 `PRIVATE_HOME`에 대응하는 `data/agentic` 상태 루트를 만든다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-private-home.ts`.

검증 항목:

- 임시 `dataRoot`를 넘기면 `resolveAgenticHome(dataRoot)`가 `<dataRoot>/agentic`을 반환한다.
- `ensureAgenticHome(dataRoot)`가 `memories`, `traces`, `processes`, `cache`, `kanban`, `cron` 디렉터리를 만든다.
- `memories/MEMORY.md`와 `memories/USER.md`가 없으면 빈 파일로 생성된다.
- workspace 폴더에는 transcript나 prompt snapshot을 만들지 않는다.

Run:

```powershell
npm run build && node build/scripts/smoke-agentic-private-home.js
```

Expected: 모듈이 없으므로 실패한다.

- [ ] **Step 2: `types.ts` 작성**

정의할 최소 타입:

- `AgenticWorkspace`
- `AgenticWorkspacePolicy`
- `AgenticRuntimeContext`
- `AgenticSession`
- `AgenticMessage`
- `AgenticToolEvent`
- `AgenticRunEvent`
- `AgenticApprovalRequest`
- `AgenticToolDefinition`
- `AgenticToolHandler`
- `AgenticToolsetName`

필수 필드:

- `workspaceId`, `workspaceRoot`, `allowedRoot`
- `sessionId`, `parentSessionId`, `threadId`, `runId`
- `enabledToolsets`, `disabledToolsets`
- `promptSnapshotId`
- `requiresApproval`, `readOnly`, `agentLocal`

- [ ] **Step 3: `privateHome.ts` 작성**

필수 export:

- `resolveAgenticHome(dataRoot: string): string`
- `ensureAgenticHome(dataRoot: string): AgenticHomePaths`
- `agenticStateDbPath(dataRoot: string): string`
- `agenticMemoriesDir(dataRoot: string): string`
- `agenticProfileMemoryPath(dataRoot: string): string`
- `agenticUserMemoryPath(dataRoot: string): string`
- `agenticWorkspaceMemoryPath(dataRoot: string, workspaceId: string): string`

경로는 `path.resolve(dataRoot, 'agentic')` 아래로 정규화한다.

- [ ] **Step 4: package script와 smoke-all 연결**

`package.json`에 추가:

```json
"smoke:agentic-private-home": "npm run build && node build/scripts/smoke-agentic-private-home.js"
```

`scripts/smoke-all.ts`에 `nodeScript('smoke-agentic-private-home')` 추가.

- [ ] **Step 5: 검증**

Run:

```powershell
npm run smoke:agentic-private-home
npm run build
```

Expected: 둘 다 통과한다.

### Task 3: Workspace Registry와 Policy

**Files:**
- Create: `src/agentic/workspacePolicy.ts`
- Create: `src/agentic/workspaceRegistry.ts`
- Create: `scripts/smoke-agentic-workspace-registry.ts`
- Modify: `src/ipc.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** Agentic 화면에서 사용자가 선택한 폴더를 stable workspace로 등록하고 `.agentic/workspace.json`, `.agentic/policy.json`을 관리한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-workspace-registry.ts`.

검증 항목:

- 임시 workspace 폴더 등록 시 `.agentic/workspace.json`, `.agentic/policy.json`, `.agentic/.gitignore`가 생성된다.
- 같은 폴더를 다시 등록하면 같은 workspace id가 복원된다.
- `policy.json` 기본값은 `readRoots: ['.']`, `writeMode: 'ask'`, `executeMode: 'ask'`, deny pattern에 `.env`, `.git`, `node_modules`, `dist`, `build`를 포함한다.
- symlink root escape는 policy guard에서 거부된다.
- 중앙 registry는 workspace root를 저장하지만 renderer API는 workspace id 중심 response를 반환한다.

Run:

```powershell
npm run build && node build/scripts/smoke-agentic-workspace-registry.js
```

Expected: 모듈이 없으므로 실패한다.

- [ ] **Step 2: policy module 작성**

`workspacePolicy.ts` export:

- `defaultAgenticWorkspacePolicy(): AgenticWorkspacePolicy`
- `loadWorkspacePolicy(workspaceRoot: string): AgenticWorkspacePolicy`
- `ensureWorkspacePolicy(workspaceRoot: string): AgenticWorkspacePolicy`
- `isPathAllowedByPolicy(workspaceRoot: string, targetPath: string, policy: AgenticWorkspacePolicy, operation: 'read' | 'write' | 'execute'): boolean`
- `workspacePolicyHash(policy: AgenticWorkspacePolicy): string`

모든 target path는 `fs.realpathSync.native` 가능한 경우 realpath 기준으로 검사한다. 존재하지 않는 write target은 부모 디렉터리 realpath를 검사한다.

- [ ] **Step 3: registry module 작성**

`workspaceRegistry.ts` export:

- `ensureAgenticWorkspace(dataRoot: string, workspaceRoot: string): AgenticWorkspace`
- `listAgenticWorkspaces(dataRoot: string): AgenticWorkspace[]`
- `getAgenticWorkspace(dataRoot: string, workspaceId: string): AgenticWorkspace | null`
- `touchAgenticWorkspace(dataRoot: string, workspaceId: string): void`

초기 구현은 Task 4의 DB가 생기기 전에도 동작하도록 `data/agentic/workspaces.json`을 compatibility registry로 사용할 수 있다. Task 4에서 DB 저장소로 옮기되 export 계약은 유지한다.

- [ ] **Step 4: IPC 연결**

`src/ipc.ts`의 `agentic:select-workspace`는 `ensureAgenticWorkspace(dataRoot, selectedPath)`를 호출한다.

응답 shape:

```json
{
  "ok": true,
  "workspace": {
    "id": "stable-id",
    "displayName": "folder-name",
    "rootLabel": "D:\\Study\\project",
    "policyHash": "sha256-0123456789abcdef"
  }
}
```

- [ ] **Step 5: 검증**

Run:

```powershell
npm run smoke:agentic-workspace-registry
npm run smoke:agentic-entry-contract
```

Expected: 둘 다 통과한다.

### Task 4: Session DB와 Prompt Snapshot Store

**Files:**
- Create: `src/agentic/sessionDb.ts`
- Create: `src/agentic/promptSnapshotStore.ts`
- Modify: `src/agentic/sessionStore.ts`
- Create: `scripts/smoke-agentic-session-db.ts`
- Create: `scripts/smoke-agentic-prompt-snapshot.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** JSON 파일 기반 `agentic-history.json`을 Private Agent식 중앙 SQLite session DB로 대체하되, 기존 export는 호환 wrapper로 유지한다.

- [ ] **Step 1: 실패하는 session DB smoke 작성**

Create `scripts/smoke-agentic-session-db.ts`.

검증 항목:

- `openAgenticSessionDb(dataRoot)`가 `data/agentic/state.sqlite`를 만든다.
- `sessions` table에 `id`, `source`, `workspace_id`, `thread_id`, `model`, `system_prompt`, `parent_session_id`, `started_at`, `ended_at`, `end_reason`이 있다.
- `messages` table에 `session_id`, `role`, `content`, `tool_call_id`, `tool_name`, `metadata_json`이 있다.
- `messages_fts`와 `messages_fts_trigram`이 생성된다.
- parent session과 child session lineage를 저장/조회할 수 있다.
- CJK query가 trigram FTS fallback으로 검색된다.

- [ ] **Step 2: 실패하는 prompt snapshot smoke 작성**

Create `scripts/smoke-agentic-prompt-snapshot.ts`.

검증 항목:

- session 생성 후 `updateSystemPrompt(sessionId, prompt)`가 `sessions.system_prompt`를 저장한다.
- 같은 session 재개 시 prompt builder를 다시 호출하지 않고 저장된 prompt를 반환한다.
- 새 session은 새 snapshot id를 가진다.

- [ ] **Step 3: `sessionDb.ts` 작성**

필수 export:

- `openAgenticSessionDb(dataRoot: string): AgenticSessionDb`
- `createSession(input): AgenticSession`
- `endSession(sessionId, reason): void`
- `updateSystemPrompt(sessionId, systemPrompt): void`
- `appendMessage(sessionId, message): void`
- `getMessages(sessionId, options): AgenticMessage[]`
- `getSession(sessionId): AgenticSession | null`
- `getSessionLineageRoot(sessionId): string`
- `searchMessages(query, options): AgenticSearchResult[]`
- `listSessions(options): AgenticSession[]`

DB는 WAL과 busy timeout을 설정한다.

- [ ] **Step 4: `sessionStore.ts` 호환 wrapper 교체**

기존 `createAgenticSessionStore(dataRoot)` export는 유지한다.

호환 동작:

- `appendRun()`은 `sessions`, `messages`, `tool_events`에 저장한다.
- `listRuns(threadId, limit)`은 DB에서 최근 session summary를 반환한다.
- `listMessages(threadId, limit)`은 DB message를 OpenAI message 형태로 반환한다.
- `getStorePath()`는 `state.sqlite` path를 반환한다.

- [ ] **Step 5: package script와 smoke-all 연결**

추가 scripts:

```json
"smoke:agentic-session-db": "npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-agentic-session-db.js",
"smoke:agentic-prompt-snapshot": "npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-agentic-prompt-snapshot.js"
```

- [ ] **Step 6: 검증**

Run:

```powershell
npm run smoke:agentic-session-db
npm run smoke:agentic-prompt-snapshot
npm run smoke:agentic-loop
```

Expected: 새 DB smoke와 기존 loop smoke가 모두 통과한다.

### Task 5: Provider Agentic Workspace Contract

**Files:**
- Modify: `src/providerServer.ts`
- Modify: `src/ipc.ts`
- Create: `scripts/smoke-agentic-workspace-required.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** `metadata.agentic.enabled === true`인 provider 요청은 반드시 `workspace_id`를 요구하고, registry에서 조회한 context로 runtime을 실행한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-workspace-required.ts`.

검증 항목:

- provider `/chat/completions`에 `metadata.agentic.enabled: true`만 보내면 HTTP 400과 code `agentic_workspace_required`가 반환된다.
- 알 수 없는 `workspace_id`는 HTTP 400과 code `agentic_workspace_not_found`를 반환한다.
- 유효한 `workspace_id`는 `runAgenticLoop` 또는 새 runtime context에 `workspaceRoot`를 전달한다.
- 일반 Chat 요청은 agentic workspace 검증을 타지 않는다.

- [ ] **Step 2: provider validation 추가**

`src/providerServer.ts`의 agentic metadata parsing 근처에 다음 계약을 넣는다.

필수 동작:

- `agenticMetadata.workspace_id || agenticMetadata.workspaceId`를 읽는다.
- agentic enabled인데 workspace id가 없으면 `jsonError(res, 400, 'Agentic workspace required', 'agentic_workspace_required')`.
- registry 조회 실패 시 `agentic_workspace_not_found`.
- 조회된 `workspaceRoot`, `policy`, `workspaceId`를 runtime options에 포함한다.

- [ ] **Step 3: IPC start-run payload 고정**

`src/ipc.ts`의 `agentic:start-run`은 provider:test-chat 또는 provider endpoint 호출 전에 다음 metadata를 강제한다.

```json
{
  "metadata": {
    "agentic": {
      "enabled": true,
      "workspace_id": "ws_0123456789abcdef"
    }
  }
}
```

- [ ] **Step 4: 검증**

Run:

```powershell
npm run smoke:agentic-workspace-required
npm run smoke:provider-validate
```

Expected: 둘 다 통과한다.

### Task 6: Project Context와 Prompt Builder

**Files:**
- Create: `src/agentic/projectContext.ts`
- Create: `src/agentic/promptBuilder.ts`
- Modify: `src/agentic/agenticLoop.ts`
- Create: `scripts/smoke-agentic-project-context.ts`
- Modify: `scripts/smoke-agentic-prompt-snapshot.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** Private Agent처럼 workspace root 기준 project context를 읽고 system prompt를 stable/context/volatile part로 구성한다.

- [ ] **Step 1: 실패하는 project context smoke 작성**

Create `scripts/smoke-agentic-project-context.ts`.

검증 항목:

- 임시 workspace에 `AGENTS.md`, `.private.md`, `.cursorrules`, `.cursor/rules/a.mdc`를 만들면 우선순위대로 prompt context에 들어간다.
- `.agentic/policy.json` 원문은 model prompt에 직접 들어가지 않고 요약된 scope만 들어간다.
- workspace root 밖 파일은 읽지 않는다.

- [ ] **Step 2: `projectContext.ts` 작성**

필수 export:

- `discoverProjectContextFiles(workspaceRoot: string): ProjectContextFile[]`
- `loadProjectContext(workspaceRoot: string, policy): ProjectContextSnapshot`
- `projectContextHash(snapshot): string`

탐색 순서:

1. `.private.md`
2. `PRIVATE.md`
3. `AGENTS.md`
4. `agents.md`
5. `CLAUDE.md`
6. `claude.md`
7. `.cursorrules`
8. `.cursor/rules/*.mdc`

- [ ] **Step 3: `promptBuilder.ts` 작성**

필수 export:

- `buildAgenticSystemPromptParts(context): { stable: string; context: string; volatile: string }`
- `buildAgenticSystemPrompt(context): string`
- `computePromptSnapshotKey(context): string`
- `getOrCreatePromptSnapshot(db, context): PromptSnapshot`

조건부 guidance:

- memory toolset이 있으면 memory 저장/금지 규칙 포함
- session_search toolset이 있으면 past session recall 규칙 포함
- kanban toolset이 있으면 worker protocol 포함
- terminal/process toolset이 있으면 cwd와 approval 규칙 포함

- [ ] **Step 4: `agenticLoop.ts`를 prompt builder wrapper로 연결**

기존 `agenticSystemMessage()`를 새 prompt builder 호출로 대체한다. `runAgenticLoop(options)`는 `options.workspaceContext`가 있으면 새 system prompt를 사용하고, 없으면 기존 smoke 호환 system prompt를 사용한다.

- [ ] **Step 5: 검증**

Run:

```powershell
npm run smoke:agentic-project-context
npm run smoke:agentic-prompt-snapshot
npm run smoke:agentic-loop
```

Expected: 모두 통과한다.

### Task 7: Private Agent식 Tool Registry와 Toolsets

**Files:**
- Create: `src/agentic/toolsets.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Create: `scripts/smoke-agentic-tool-registry.ts`
- Modify: `scripts/smoke-agentic-tool-validation.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** 현재 wiki/RAG 중심 registry를 Private Agent의 registry/toolset 구조로 확장한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-tool-registry.ts`.

검증 항목:

- `registerTool()`로 tool name/toolset/schema/handler/checkFn/dynamicSchemaOverrides를 등록할 수 있다.
- `resolveToolsets(['file', 'memory'])`가 해당 tool name 목록을 반환한다.
- `enabledToolsets`가 있으면 그 toolset만 schema에 노출된다.
- `disabledToolsets`는 마지막에 차감된다.
- `checkFn`이 false인 tool은 schema에 없다.
- `dynamicSchemaOverrides`가 schema 생성 시 병합된다.
- 기존 `createAgenticToolRegistry()` 호출은 기존 smoke를 깨지 않는다.

- [ ] **Step 2: `toolsets.ts` 작성**

정의할 toolsets:

- `file`
- `terminal`
- `skills`
- `todo`
- `memory`
- `session_search`
- `clarify`
- `code_execution`
- `delegation`
- `cronjob`
- `kanban`
- `private-cli`
- `safe`

`private-cli`는 interactive 기본 묶음으로 시작하되, cron/kanban/MCP는 checkFn으로 비활성일 수 있다.

- [ ] **Step 3: `toolRegistry.ts` 확장**

기존 wiki tools는 `file`이 아니라 `rag` 또는 `wiki` 성격의 compatibility toolset으로 등록한다.

필수 export:

- `createAgenticToolRegistry(options)`
- `createToolRegistry(options)`
- `registerBuiltinAgenticTools(registry, context)`
- `registry.toolSpecs(options)`
- `registry.names(options)`
- `registry.execute(name, args, ctx)`
- `registry.getAvailableToolsets()`

- [ ] **Step 4: 기존 tool validation smoke 갱신**

`scripts/smoke-agentic-tool-validation.ts`가 invalid tool name, invalid JSON, tool error result를 새 registry에서도 검증하게 한다.

- [ ] **Step 5: 검증**

Run:

```powershell
npm run smoke:agentic-tool-registry
npm run smoke:agentic-tool-validation
npm run smoke:agentic-rag
```

Expected: 새 registry smoke와 기존 agentic RAG smoke가 모두 통과한다.

### Task 8: Memory Tool

**Files:**
- Create: `src/agentic/tools/memoryTool.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Modify: `src/agentic/promptBuilder.ts`
- Create: `scripts/smoke-agentic-memory.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** Private Agent의 `MEMORY.md`/`USER.md` 기반 장기 기억을 이식한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-memory.ts`.

검증 항목:

- `memories/MEMORY.md`, `memories/USER.md`, `memories/workspaces/<workspace-id>/MEMORY.md`를 구분한다.
- session 시작 시 frozen snapshot을 prompt에 넣는다.
- 같은 session 중 disk memory가 바뀌어도 system prompt snapshot은 바뀌지 않는다.
- memory write tool은 `target: 'user' | 'profile' | 'workspace'`를 요구한다.
- task progress, commit SHA, PR 번호, 방금 실행한 명령 결과 저장 요청은 거부된다.

- [ ] **Step 2: memory tool 작성**

지원 operation:

- `read`
- `append`
- `replace`
- `delete_entry`

모든 write operation은 profile/workspace target을 명시한다. workspace target은 `workspaceId`가 있을 때만 허용한다.

- [ ] **Step 3: prompt builder 연결**

`promptBuilder.ts`의 volatile part에 `USER.md`, profile `MEMORY.md`, workspace `MEMORY.md` snapshot을 순서대로 넣는다.

- [ ] **Step 4: 검증**

Run:

```powershell
npm run smoke:agentic-memory
npm run smoke:agentic-prompt-snapshot
```

Expected: 둘 다 통과한다.

### Task 9: Session Search Tool

**Files:**
- Create: `src/agentic/tools/sessionSearchTool.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Modify: `src/agentic/promptBuilder.ts`
- Create: `scripts/smoke-agentic-session-search.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** 중앙 SQLite FTS 기반 과거 session recall을 제공한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-session-search.ts`.

검증 항목:

- 과거 session message가 query로 검색된다.
- current session lineage는 결과에서 제외된다.
- compression child와 delegation child는 root parent session으로 resolve된다.
- query가 비어 있으면 최근 session 목록을 반환한다.
- workspace scope `current_workspace`는 현재 workspace session만 반환한다.
- scope `all_profile`은 profile 전체를 검색한다.

- [ ] **Step 2: session search tool 작성**

지원 input:

- `query`
- `limit`
- `scope: 'current_workspace' | 'all_profile'`

결과는 raw transcript가 아니라 session별 summary object로 반환한다. summarizer provider가 없으면 bounded preview를 반환한다.

- [ ] **Step 3: prompt guidance 연결**

memory에 저장하지 않는 transient 정보는 session_search로 찾으라는 guidance를 추가한다.

- [ ] **Step 4: 검증**

Run:

```powershell
npm run smoke:agentic-session-search
npm run smoke:agentic-memory
```

Expected: 둘 다 통과한다.

### Task 10: Private Agent Runtime Loop로 교체

**Files:**
- Create: `src/agentic/runtime/iterationBudget.ts`
- Create: `src/agentic/runtime/providerAdapter.ts`
- Create: `src/agentic/runtime/responseRecovery.ts`
- Create: `src/agentic/runtime/toolExecutor.ts`
- Create: `src/agentic/runtime/privateAgentRuntime.ts`
- Modify: `src/agentic/agenticLoop.ts`
- Modify: `src/providerServer.ts`
- Create: `scripts/smoke-agentic-runtime-loop.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** 기존 `runAgenticLoop()`를 Private Agent식 runtime kernel wrapper로 전환한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-runtime-loop.ts`.

검증 항목:

- fixture model이 tool call을 반환하면 runtime이 tool을 실행하고 tool result를 다시 model context에 넣는다.
- invalid JSON tool call은 tool error result로 환류된다.
- invalid tool name은 tool error result로 환류된다.
- empty response는 recovery prompt 또는 controlled error로 처리된다.
- max iteration 초과 시 final synthesis turn을 수행한다.
- streaming mode에서는 `agentic_event` SSE가 유지된다.
- existing `runAgenticLoop()` export로도 같은 동작이 호출된다.

- [ ] **Step 2: runtime modules 작성**

`PrivateAgentRuntime` 책임:

- session create/resume
- prompt snapshot load/create
- provider request normalize
- response normalize
- tool validation
- tool execution
- event emission
- DB persistence
- interrupt propagation

`IterationBudget`은 parent/child agent별 독립 budget을 가진다.

- [ ] **Step 3: `agenticLoop.ts` wrapper화**

`runAgenticLoop(options)`는 다음을 수행한다.

- `options.workspaceContext`가 있으면 `PrivateAgentRuntime.runConversation()` 호출
- 없으면 기존 smoke 호환 path 또는 기본 workspace-less test context 사용
- 기존 return shape `{ finalText, finishReason, steps, toolCalls, events, messages }` 유지

- [ ] **Step 4: provider 연결**

`src/providerServer.ts`의 agentic branch는 `runAgenticLoop()`에 다음을 넘긴다.

- `dataRoot`
- `workspaceContext`
- `sessionId`
- `threadId`
- `runId`
- `modelProfile`
- `enabledToolsets`
- `disabledToolsets`

- [ ] **Step 5: 검증**

Run:

```powershell
npm run smoke:agentic-runtime-loop
npm run smoke:agentic-loop
npm run smoke:agentic-openai-json-fallback
npm run smoke:agentic-openai-native-then-fallback
```

Expected: 모두 통과한다.

### Task 11: File Tools와 Approval Store

**Files:**
- Create: `src/agentic/approvalStore.ts`
- Create: `src/agentic/toolGuards.ts`
- Create: `src/agentic/tools/fileTools.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Modify: `src/agentic/workspacePolicy.ts`
- Create: `scripts/smoke-agentic-file-tools.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** workspace root 기준 file read/search/write/patch를 구현하고 write/patch는 approval-gated로 시작한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-file-tools.ts`.

검증 항목:

- `read_file`은 workspace root 안 파일을 읽는다.
- root 밖 path와 root 밖 symlink는 거부된다.
- `.env`와 deny path는 거부된다.
- `search_files`는 workspace root 안에서만 검색한다.
- `write_file`과 `patch`는 approval 없이는 `approval_required` result를 반환한다.
- 승인 후 write/patch가 적용되고 approval audit record가 남는다.

- [ ] **Step 2: approval store 작성**

지원 export:

- `createApprovalRequest(dataRoot, request)`
- `resolveApproval(dataRoot, approvalId, decision)`
- `getApproval(dataRoot, approvalId)`
- `listPendingApprovals(dataRoot, workspaceId)`

초기 저장소는 `data/agentic/approvals.json` 또는 Task 4 DB의 `approvals` table 중 하나를 사용한다. DB가 준비되어 있으면 DB를 우선한다.

- [ ] **Step 3: file tools 작성**

Tools:

- `read_file`
- `search_files`
- `write_file`
- `patch`

모든 tool은 `toolGuards.ts`를 통해 root/policy/deny/symlink 검사를 통과해야 한다.

- [ ] **Step 4: 검증**

Run:

```powershell
npm run smoke:agentic-file-tools
npm run smoke:agentic-tool-registry
```

Expected: 둘 다 통과한다.

### Task 12: Terminal과 Process Tool

**Files:**
- Create: `src/agentic/tools/terminalTool.ts`
- Create: `src/agentic/tools/processRegistry.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Modify: `src/agentic/approvalStore.ts`
- Create: `scripts/smoke-agentic-terminal-process.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** Private Agent의 `terminal`/`process` actuation layer를 workspace cwd와 approval로 이식한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-terminal-process.ts`.

검증 항목:

- command workdir 기본값은 workspace root다.
- workspace 밖 workdir은 policy 허용 없이는 거부된다.
- dangerous command는 approval required event를 만든다.
- 승인된 foreground command는 stdout/stderr/exitCode를 반환한다.
- background command는 process id를 만들고 registry에 저장한다.
- `process` tool은 `poll`, `log`, `wait`, `kill`, `stdin` operation을 지원한다.
- cancel은 running foreground/background process에 interrupt를 전달한다.

- [ ] **Step 2: process registry 작성**

지원 export:

- `startBackgroundProcess(context, command)`
- `getProcess(processId)`
- `pollProcess(processId)`
- `readProcessLog(processId, options)`
- `waitProcess(processId, timeoutMs)`
- `killProcess(processId)`
- `writeProcessStdin(processId, input)`

Windows에서는 `Start-Process`가 아니라 Node `child_process.spawn`을 사용하고, shell option은 command policy에 따라 제한한다.

- [ ] **Step 3: terminal/process tools 등록**

`terminal` tool은 foreground/background command를 통합 처리한다. `process` tool은 기존 process registry operation을 호출한다.

- [ ] **Step 4: 검증**

Run:

```powershell
npm run smoke:agentic-terminal-process
npm run smoke:agentic-cancel
```

Expected: 둘 다 통과한다.

### Task 13: Context Compression

**Files:**
- Create: `src/agentic/runtime/contextCompressor.ts`
- Modify: `src/agentic/runtime/privateAgentRuntime.ts`
- Modify: `src/agentic/sessionDb.ts`
- Create: `scripts/smoke-agentic-context-compression.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** 긴 agentic loop에서 parent session을 compression으로 닫고 child continuation session으로 이어간다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-context-compression.ts`.

검증 항목:

- token/char budget 초과 시 compressor가 summary를 만든다.
- parent session `end_reason`이 `compression`으로 저장된다.
- child session은 `parent_session_id`를 가진다.
- child session prompt snapshot은 새로 저장된다.
- session_search는 parent/child lineage를 current lineage로 보고 제외한다.

- [ ] **Step 2: compressor 작성**

초기 compressor는 provider summarizer가 없을 때 deterministic summary를 만든다. provider summarizer가 있으면 model summary를 사용한다.

보존 대상:

- 현재 사용자 목표
- pending tool result
- 최근 assistant decision
- approval pending state
- workspace root와 policy summary

- [ ] **Step 3: runtime 연결**

`PrivateAgentRuntime`은 model request 전에 compression trigger를 검사한다. compression 후에는 새 session id로 이어서 실행한다.

- [ ] **Step 4: 검증**

Run:

```powershell
npm run smoke:agentic-context-compression
npm run smoke:agentic-session-search
```

Expected: 둘 다 통과한다.

### Task 14: Delegation Tool

**Files:**
- Create: `src/agentic/tools/delegateTool.ts`
- Modify: `src/agentic/runtime/privateAgentRuntime.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Create: `scripts/smoke-agentic-delegation.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** `delegate_task`를 child `PrivateAgentRuntime` 생성으로 구현한다.

- [ ] **Step 1: 실패하는 smoke 작성**

Create `scripts/smoke-agentic-delegation.ts`.

검증 항목:

- parent가 single child task를 생성한다.
- batch tasks는 `max_concurrent_children` 제한을 따른다.
- child session은 parent session id를 가진다.
- child prompt에는 workspace path hint가 들어간다.
- leaf child는 `delegation`, `clarify`, `memory`, `execute_code` toolset을 받지 않는다.
- orchestrator role은 config가 허용할 때만 delegation toolset을 유지한다.
- timeout 시 child interrupt와 diagnostic result가 parent로 반환된다.
- parent cancel은 active child에 전파된다.

- [ ] **Step 2: delegation config 기본값 추가**

`src/config.ts` 또는 agentic config module에 다음 기본값을 둔다.

- `childTimeoutSeconds: 600`
- `maxConcurrentChildren: 3`
- `maxSpawnDepth: 1`
- `orchestratorEnabled: true`

- [ ] **Step 3: delegate tool 작성**

Input:

- `goal`
- `context`
- `toolsets`
- `role`
- `tasks`

Output:

- child별 status
- summary
- session id
- duration
- toolsets
- error diagnostic

- [ ] **Step 4: 검증**

Run:

```powershell
npm run smoke:agentic-delegation
npm run smoke:agentic-runtime-loop
```

Expected: 둘 다 통과한다.

### Task 15: Agentic Runtime UI 완성

**Files:**
- Modify: `renderer/app.ts`
- Modify: `renderer/styles.css`
- Modify: `preload.ts`
- Modify: `src/ipc.ts`
- Create: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** Agentic 화면을 runtime observer/controller로 완성한다.

- [ ] **Step 1: 실패하는 UI smoke 작성**

Create `scripts/smoke-agentic-workspace-ui.ts`.

검증 항목:

- navigation에 `Chat`, `Agentic`, `Knowledge`, `Admin`이 보인다.
- Agentic 진입 시 workspace picker가 보인다.
- workspace 선택 전 run button은 disabled다.
- workspace 선택 후 scope panel에 root label, toolsets, deny path, approval mode가 보인다.
- streaming 중 `agentic_event`가 timeline에 누적된다.
- approval pending event가 approval panel에 표시된다.
- cancel button이 active run을 취소한다.
- process panel이 running process placeholder 또는 실제 registry 상태를 표시한다.

- [ ] **Step 2: state와 render 함수 정리**

`renderer/app.ts`에 Agentic 전용 상태와 render 함수를 둔다.

권장 함수:

- `renderAgenticView()`
- `renderAgenticWorkspacePicker()`
- `renderAgenticComposer()`
- `renderAgenticTimeline()`
- `renderAgenticApprovalPanel()`
- `renderAgenticScopePanel()`
- `renderAgenticMemoryPanel()`
- `renderAgenticProcessPanel()`

기존 Workspace/Chat render 함수와 섞이지 않게 한다.

- [ ] **Step 3: stream event 연결**

기존 `onChatStream`의 `agentic` payload를 Agentic timeline state로 누적한다. Chat 화면에서도 답변 메시지의 agentic prelude는 유지하되, 상세 timeline은 Agentic 화면에서 본다.

- [ ] **Step 4: approval/cancel 연결**

`preload.ts`와 `src/ipc.ts`에 approval API를 추가한다.

- `listAgenticApprovals`
- `resolveAgenticApproval`
- `listAgenticProcesses`

- [ ] **Step 5: 검증**

Run:

```powershell
npm run smoke:agentic-workspace-ui
npm run smoke:workspace-ui
```

Expected: Agentic UI smoke와 기존 Workspace UI smoke가 모두 통과한다. 기존 smoke가 내부 key `workspace`를 가정하면 smoke를 `Chat` 표시명과 compatibility key 기준으로 갱신한다.

### Task 16: Docs와 Smoke 통합

**Files:**
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `prd.md`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Create: `scripts/smoke-agentic-docs.ts`

**Purpose:** 사용법과 개발 검증 경로를 문서화하고 `smoke:all`에 핵심 agentic smoke를 연결한다.

- [ ] **Step 1: 실패하는 docs smoke 작성**

Create `scripts/smoke-agentic-docs.ts`.

검증 항목:

- `README.md`에 Chat/Agentic 분리, agentic home, workspace policy가 설명되어 있다.
- `manual.md`에 Agentic workspace 선택, 권한 승인, memory/session_search, process 관리가 설명되어 있다.
- `prd.md`에 Private Agent runtime parity 범위와 staged extension이 들어 있다.
- `package.json`에 새 smoke script가 모두 등록되어 있다.
- `scripts/smoke-all.ts`가 핵심 agentic smoke를 포함한다.

- [ ] **Step 2: 문서 갱신**

문서에 포함할 필수 내용:

- `Chat`은 일반 대화/RAG 화면
- `Agentic`은 workspace 폴더 지정 후 실행하는 별도 화면
- `data/agentic`은 Private Agent `PRIVATE_HOME` 대응 상태 루트
- `.agentic/policy.json`은 portable policy
- file write/patch/terminal/process는 approval-gated
- memory와 session_search의 역할 차이
- cron/kanban/MCP는 같은 runtime 기반의 staged extension

- [ ] **Step 3: smoke-all 순서 정리**

`scripts/smoke-all.ts`에 다음 순서로 agentic smoke를 배치한다.

1. `smoke-agentic-entry-contract`
2. `smoke-agentic-private-home`
3. `smoke-agentic-workspace-registry`
4. `smoke-agentic-session-db`
5. `smoke-agentic-prompt-snapshot`
6. `smoke-agentic-project-context`
7. `smoke-agentic-tool-registry`
8. 기존 `smoke-agentic-loop`
9. 기존 `smoke-agentic-tool-validation`
10. `smoke-agentic-memory`
11. `smoke-agentic-session-search`
12. `smoke-agentic-runtime-loop`
13. `smoke-agentic-file-tools`
14. `smoke-agentic-terminal-process`
15. `smoke-agentic-context-compression`
16. `smoke-agentic-delegation`
17. `smoke-agentic-workspace-ui`
18. `smoke-agentic-docs`

- [ ] **Step 4: 최종 검증**

Run:

```powershell
npm run smoke:agentic-docs
npm run smoke:all
```

Expected: 모든 smoke가 통과한다. 환경 의존성이 있는 smoke는 명확한 skip 조건과 skip message를 가져야 한다.

### Task 17: Autonomous Extensions 설계 고정

**Files:**
- Create: `src/agentic/tools/cronjobTool.ts`
- Create: `src/agentic/tools/kanbanTools.ts`
- Create: `src/agentic/mcpToolAdapter.ts`
- Create: `scripts/smoke-agentic-extension-stubs.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Purpose:** Cron, Kanban, MCP를 완성하지 않아도 core runtime과 같은 registry/event/session/approval 경로를 타도록 확장 지점을 고정한다.

- [ ] **Step 1: extension stub smoke 작성**

Create `scripts/smoke-agentic-extension-stubs.ts`.

검증 항목:

- cronjob/kanban/MCP toolset은 registry에 존재한다.
- 기본 checkFn이 false면 model schema에는 노출되지 않는다.
- config 또는 env로 checkFn을 true로 만들면 schema에 노출된다.
- stub handler는 `not_configured` 또는 `extension_not_enabled` error result를 반환한다.

- [ ] **Step 2: stub modules 작성**

각 module은 tool schema와 checkFn을 제공한다. 실제 scheduler/dispatcher/MCP client는 별도 구현으로 남기되, runtime contract는 이 단계에서 고정한다.

- [ ] **Step 3: 검증**

Run:

```powershell
npm run smoke:agentic-extension-stubs
npm run smoke:agentic-tool-registry
```

Expected: 둘 다 통과한다.

## 개발 전략

### Milestone 0: Product Entry Contract

첫 번째로 제품 진입 구조를 고정한다. 전체 UI를 완성하지는 않더라도, 실행 경로가 `Chat`과 `Agentic`으로 분리되어야 이후 runtime 구현이 잘못된 화면에 붙지 않는다.

1. 기존 `Workspace` 표시명은 `Chat`으로 바꾼다.
2. `Agentic` 상위 화면 route/state를 만든다.
3. Agentic workspace picker를 만든다.
4. workspace 폴더 선택 전에는 agentic composer와 run button을 비활성화한다.
5. workspace id 없이 들어오는 provider agentic 요청은 거부한다.
6. Chat에서 Agentic으로 넘긴 prompt는 draft로만 전달하고, 실행은 Agentic workspace 선택 후에만 허용한다.

이 단계의 산출물은 아직 완전한 Private Agent runtime이 아니어도 된다. 하지만 agentic 기능이 일반 Chat 안에서 모드처럼 켜지는 구조가 아니라, 별도 Agentic 화면에서 workspace 폴더를 지정한 뒤 실행되는 구조여야 한다.

### Milestone 1: Runtime Foundation

제품 진입 구조가 고정되면 runtime foundation을 만든다.

1. Agentic home
2. Session DB
3. Tool registry/toolsets
4. Prompt builder
5. Memory
6. Session search

이 단계의 산출물은 UI 없이도 smoke script에서 runtime context를 만들고 session을 저장/검색할 수 있어야 한다.

### Milestone 2: Interactive Agent Loop

두 번째 마일스톤은 Private Agent의 core loop를 세운다.

1. Provider adapter
2. Runtime loop
3. Tool validation/recovery
4. Tool result feedback
5. File read/search
6. Prompt snapshot reuse

이 단계가 끝나면 file read/search 도구를 호출하는 단순 agentic task가 최종 답변까지 완료되어야 한다.

### Milestone 3: Local Action Layer

세 번째 마일스톤은 실제 로컬 side effect를 다룬다.

1. Approval store
2. File write/patch
3. Terminal foreground command
4. Background process registry
5. Process control
6. UI approval bridge

이 단계부터 Agentic은 실제 workspace 변경과 명령 실행을 할 수 있다. 이 기능을 제외하면 Private Agent port라고 부르지 않는다.

### Milestone 4: Continuity and Multi-Agent

네 번째 마일스톤은 긴 작업과 하위 agent를 처리한다.

1. Context compression
2. Session lineage split
3. Delegation
4. Child timeout/concurrency/depth guard
5. Background memory/skills review

이 단계가 끝나면 긴 agentic loop와 child agent 작업이 안정적으로 이어져야 한다.

### Milestone 5: Product Runtime UI

다섯 번째 마일스톤은 Milestone 0에서 고정한 `Agentic` 화면을 실제 runtime observer/controller로 완성한다.

1. Chat/Agentic navigation polish
2. Workspace picker polish
3. Run timeline
4. Approval panel
5. Memory/scope/process panel
6. Session resume UX

UI는 runtime의 상태를 직접 재해석하지 않고, runtime event와 state DB를 표시한다.

### Milestone 6: Autonomous Extensions

여섯 번째 마일스톤은 Private Agent의 장기 실행 확장을 붙인다.

1. Skills
2. Cronjob
3. Kanban dispatcher
4. MCP dynamic tools

이 마일스톤은 interactive runtime 위에 올라간다. 별도 architecture를 만들지 않는다.

## 검증 매트릭스

| 영역 | 검증 기준 |
|---|---|
| Agentic home | app data 아래 중앙 상태 루트가 생성되고 workspace 폴더와 분리된다 |
| Workspace | workspace id가 stable하게 복원되고 provider에는 id만 전달된다 |
| Session DB | prompt snapshot, parent lineage, FTS/trigram search가 동작한다 |
| Prompt | stable/context/volatile part가 구성되고 session 내 snapshot이 재사용된다 |
| Tool registry | enabled/disabled toolset, availability, dynamic schema가 반영된다 |
| Memory | `USER.md`, profile `MEMORY.md`, workspace `MEMORY.md`가 구분된다 |
| Session search | current lineage를 제외하고 과거 session summary를 반환한다 |
| Runtime loop | tool call을 실행하고 result를 모델에 환류해 final answer를 만든다 |
| File tools | root escape와 secret path가 차단되고 write/patch는 approval을 요구한다 |
| Terminal/process | command 실행과 background process lifecycle이 기록/제어된다 |
| Compression | child session으로 lineage split되고 current lineage 검색이 제외된다 |
| Delegation | child toolset 제한, timeout, interrupt propagation이 동작한다 |
| UI | run timeline, approval, cancel, resume이 runtime state와 일치한다 |
| Cron/Kanban/MCP | core runtime과 같은 session/tool/event/approval 경로를 사용한다 |

## 범위 결정

첫 구현 범위에서 `Agentic` 화면만 만들고 실제 file/process execution을 제외하는 전략은 채택하지 않는다. Private Agent 이식의 최소 범위에는 local action layer가 포함된다. 다만 안전을 위해 file write, patch, terminal, process는 기본적으로 approval-gated로 시작한다.

Cron, Kanban, MCP는 첫 interactive runtime 완성 후 붙인다. 이들은 제외가 아니라 2차 parity 범위다. DB, tool registry, runtime event 구조는 처음부터 이 확장을 수용하도록 설계한다.

## 완료 정의

이 계획의 구현이 완료되었다고 판단하려면 다음 조건을 만족해야 한다.

1. Agentic run이 workspace root를 cwd로 삼아 project context를 읽는다.
2. System prompt snapshot이 session DB에 저장되고 재사용된다.
3. Model tool call이 registry를 통해 실행되고 결과가 다시 model context로 들어간다.
4. Memory와 session_search가 Private Agent와 같은 역할 분리를 가진다.
5. File write/patch와 terminal/process가 approval과 audit record를 거친다.
6. Context compression이 session lineage를 만들고 self-search를 방지한다.
7. Delegation child가 제한된 toolset과 workspace hint로 실행된다.
8. Agentic UI는 runtime state를 보여주고 승인/취소/재개를 제어한다.
9. 주요 runtime smoke가 `npm run smoke:all` 또는 명시 agentic smoke command에서 검증된다.
