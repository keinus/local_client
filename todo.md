# Hermes Agentic 전체 이식 Todo

## 목표
- `dist/hermes-agent`의 Python 구현은 참조 구현으로만 사용하고, 현재 Electron/TypeScript agentic 런타임에 Hermes식 동작을 native로 이식한다.
- 축소된 단계 구분 없이 transport, loop recovery, approval resume, tool executor, file/terminal/process, registry/toolsets, context/session, delegation, UI, docs, smoke 검증을 모두 완료 대상으로 둔다.
- 기존 Electron 보안 기본값과 workspace policy는 약화하지 않고, 현재 작업트리의 사용자 변경은 보존한다.

## Hermes 분석 요약
- Hermes는 provider별 응답을 `NormalizedResponse`로 정규화하고 tool call, usage, finish reason, reasoning, partial stream 상태를 loop가 동일하게 처리한다.
- Hermes loop는 invalid tool, malformed args, context overflow, partial stream, empty/length finish, max iteration을 recovery instruction과 final-only call로 복구한다.
- Hermes approval은 승인 후 새 프롬프트를 만드는 방식이 아니라 pending tool call/run state를 보존하고 같은 trajectory에서 replay/resume한다.
- Hermes tool executor는 preflight, execution, postflight 단계로 나뉘며 schema validation, tool scope, guardrail, approval, checkpoint, result persistence, mutation tracking을 수행한다.
- Hermes file tools는 read history, stale file 감지, per-path serialization, V4A patch, syntax/read-back 검증, generated/sensitive path guard를 제공한다.
- Hermes terminal/process는 local backend뿐 아니라 persistent process registry, process tree kill, stdin, wait/poll/log/notification/watch pattern을 일관되게 다룬다.
- Hermes registry/toolsets는 tool name shadowing을 차단하고, dynamic schema override, availability cache, toolset alias/include 검증, plugin/MCP 확장 지점을 가진다.

## 구현 체크리스트
- [ ] `PrivateAgentRuntime`에 `AgenticTransport`, `NormalizedAgenticResponse`, `AgenticToolCall`, `AgenticUsage`, `finishReason`, `reasoning`, `partialStreamState` 계약을 도입한다.
- [ ] OpenAI-compatible 호출을 transport 구현으로 분리하고 native tool call, JSON fallback, disabled tool mode를 동일한 normalized response로 변환한다.
- [ ] invalid tool name, invalid JSON args, missing required args, context overflow, stream truncation, empty response, length finish, provider 400/404/422 fallback recovery matrix를 통합한다.
- [ ] max step 도달 시 final-only recovery call을 수행하고, artifact completion 검증 실패 시 최종 답변을 막는다.
- [ ] `agentic:decide-approval`의 새 프롬프트 continuation 의존을 제거하고 `agentic:resume-run` 기반 same-run resume 계약을 추가한다.
- [ ] approval record에 `runId`, `sessionId`, `toolCallId`, `toolName`, `arguments`, `cwd`, `workspaceId`, `createdAt`, `decision`, `replayResult`를 저장한다.
- [ ] terminal/write/patch/process 위험 작업에 hard block, ask, allow, session allowlist, permanent allowlist를 분리 적용한다.
- [ ] `executeToolCallBatch`를 schema validation, scope validation, workspace/path guard, dangerous command guard, approval check, duplicate/delegate cap, conflict detection preflight로 개편한다.
- [ ] read-only 독립 도구는 병렬 실행하고 write/path mutation/process-affecting 도구는 path별 직렬화한다.
- [ ] tool result는 모델 재입력용 compact content와 UI/DB 저장용 full payload를 분리한다.
- [ ] file tools에 read history, stale-file 경고, external edit 감지, per-path lock, generated output guard, syntax check, write 후 read-back 검증을 추가한다.
- [ ] patch 도구에 Hermes V4A multi-file patch 입력과 실패 원인 분류를 추가한다.
- [ ] terminal tool에 PowerShell quoting, cwd 검증, env sanitize, dangerous command hardline, timeout, output truncation, background launch 검증을 추가한다.
- [ ] process registry에 persistent recovery, process tree kill, stdin write, wait/poll/log/kill/close, completion notification, watch pattern, session/run ownership을 추가한다.
- [ ] registry에 duplicate/shadow 차단, dynamic schema override, check cache invalidation, requirements metadata, unavailable reason을 추가한다.
- [ ] toolsets alias/include 검증을 추가하고 `private_agent`, `workspace`, `act`, `all`을 동일 규칙으로 정리한다.
- [ ] context builder에 project context, skill preprocessing, memory snapshot, compression hint, run state summary를 반영한다.
- [ ] context compression을 runtime recovery와 연결하고 compressed context lineage를 DB에 저장한다.
- [ ] `delegate_task`에 parent/child run lineage, child timeout, toolset restriction, child result summarization, concurrent child cap을 DB/UI에 저장한다.
- [ ] renderer Agentic UI의 approval resume, process list, child task, final answer, recovery 상태 표시와 한글 문자열 깨짐을 정리한다.
- [ ] README, manual, prd를 agentic enable 조건, workspace policy, approval resume, process lifecycle, smoke 실행법과 일치시킨다.

## 이번 구현 완료
- [x] `AgenticTransport`, `NormalizedAgenticResponse`, `AgenticToolCall`, `AgenticUsage` 타입과 OpenAI-compatible normalization helper를 추가했다.
- [x] OpenAI tool client 응답을 normalized transport response로 감싸 runtime이 동일한 shape를 받게 했다.
- [x] transport error classification에 provider tool schema rejection, context capacity, malformed response recovery code를 추가했다.
- [x] `executeToolCallBatch`에 unknown tool, missing required argument, unexpected argument, basic type mismatch preflight를 추가했다.
- [x] tool registry가 duplicate/shadow tool name을 기본 차단하도록 변경했다.
- [x] approval record가 `runId`, `toolCallId`, `toolName`, `arguments`, `cwd`, `replayResult`를 JSON state와 SQLite에 저장하도록 확장했다.
- [x] renderer approval flow를 `decide-approval` 후 `resume-run` 호출 구조로 변경하고, legacy continuation은 `continue:true`일 때만 동작하게 했다.
- [x] `agentic:resume-run`, `agentic:list-runs`, `agentic:get-run` IPC와 preload bridge를 추가했다.
- [x] file tool에 `expectedHash` stale check, write/read-back verification, V4A-style multi-file patch 입력을 추가했다.
- [x] terminal PowerShell argument quoting을 수정하고 process registry 종료 처리를 stdio가 닫힌 `close` 이벤트 기준으로 바꿨다.
- [x] process tool에 `close` operation과 completion/watch notification smoke 검증을 추가했다.
- [x] README, manual, prd의 outdated read-only Agentic 문구를 approval-gated tool 문구로 갱신했다.
- [x] Hermes parity 신규 smoke 9개를 추가하고 `package.json`, `smoke-all.ts`에 연결했다.

## 검증 체크리스트
- [x] `npm run build`
- [x] `npm run smoke:agentic-runtime-loop`
- [x] `npm run smoke:agentic-terminal-process`
- [x] `npm run smoke:agentic-workspace-ui`
- [x] `npm run smoke:agentic-context-compression`
- [x] `npm run smoke:agentic-delegation`
- [x] `npm run smoke:agentic-openai-json-fallback`
- [x] `npm run smoke:agentic-openai-native-then-fallback`
- [x] `npm run smoke:agentic-hermes-parity`
- [x] `npm run smoke:agentic-approval-resume`
- [x] `npm run smoke:agentic-tool-executor-preflight`
- [x] `npm run smoke:agentic-file-staleness`
- [x] `npm run smoke:agentic-v4a-patch`
- [x] `npm run smoke:agentic-transport-recovery`
- [x] `npm run smoke:agentic-process-lifecycle`
- [x] `npm run smoke:agentic-delegate-lineage`
- [x] `npm run smoke:agentic-ui-encoding`
- [x] `npm run smoke:all`
