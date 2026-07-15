# 사유 기록 (Personal Archive) 기술 사양

이 문서는 `personal-archive-desktop` `0.6.3` 코드베이스의 기술 사양서이다. 목적은 현재 구현의 아키텍처, 구현 사상, 로직, 설계 결정, 상세 실행 프로세스를 한 문서에서 추적할 수 있게 만드는 것이다.

- 제품명: `사유 기록`
- 영문 보조명: `Personal Archive`
- 코드 패키지: `personal-archive-desktop`
- 패키징 이름: `PersonalArchive`
- 문서 기준일: `2026-06-26`
- 코드 기준: `main.ts`, `preload.ts`, `renderer/`, `src/`, `resources/prompts/`, `scripts/`
- 관련 문서: [README](./README.md), [제품 요구사항](./prd.md), [RAG 설계 문서](./rag.md), [사용자 매뉴얼](./manual.md)
- 생성 산출물 제외: `build/`, `dist/`, `output/`, `node_modules/`

## 1. 제품 정의

사유 기록은 개인 자료를 로컬 데스크톱에 보관하고, 검토된 Wiki 지식을 근거로 LLM 답변을 생성하며, 필요할 때 workspace 단위 Agentic 작업을 실행하는 Electron 애플리케이션이다.

제품의 핵심은 세 가지 분리다.

1. **원본과 근거의 분리**: raw source는 미검토 원본이고, Chat RAG와 Agentic RAG는 기본적으로 `active + current` Wiki page만 근거로 사용한다.
2. **로컬 상태와 upstream 추론의 분리**: 자료, 설정, history, vector index, agentic state는 로컬 `data/` 아래에 남고, upstream 모델 서버는 추론만 맡는다.
3. **대화와 작업의 분리**: Chat은 citation 기반 대화, Agentic은 workspace와 approval policy가 있는 실행 작업을 담당한다.

## 2. 구현 사상

### 2.1 Local-first ownership

사용자의 자료 소유감을 제품 정체성의 첫 번째 원칙으로 둔다. 앱 데이터는 저장소 루트가 아니라 실행 파일 기준 `dirname(process.execPath)/data`에 저장한다. portable 실행에서는 `PORTABLE_EXECUTABLE_DIR/data`를 사용한다. 이 설계는 개발 체크아웃, 패키징 산출물, 실제 사용자 데이터가 섞이는 일을 막는다.

### 2.2 Evidence-first answer

LLM이 답을 만드는 방식보다 어떤 근거가 답에 들어갔는지를 먼저 설계한다. Chat RAG는 마지막 user message를 query로 삼아 Wiki page와 승인된 읽기 전용 데이터 MCP를 검색하고, 선택된 근거를 `[D#]` citation context로 만든 뒤 upstream 요청에 삽입한다. 답변 후에는 citation modal과 trace로 근거를 확인할 수 있어야 한다.

### 2.3 Raw is not trusted evidence

raw source는 보관과 변환 후보일 뿐, 기본 답변 근거가 아니다. 사용자가 직접 Wiki page로 승격하거나 materialize 작업을 통해 정리한 뒤에야 기본 RAG corpus에 들어간다. 이 경계는 제품 신뢰도의 중심이다.

### 2.4 Degrade gracefully

로컬 vector, rerank, upstream 모델, streaming, Agentic tool call 중 일부가 실패해도 전체 앱이 무너지지 않아야 한다. semantic vector가 준비되지 않으면 BM25/trigram으로 fallback하고, rerank 실패 시 기존 score 순서를 사용하며, upstream stream 오류는 구조화된 오류 또는 fallback 경로로 표면화한다.

### 2.5 Approval before mutation

Agentic runtime은 읽기와 검색을 적극적으로 허용하지만, 파일 변경과 terminal/process 실행은 workspace policy와 approval gate를 통과해야 한다. 사용자가 맡기는 작업은 강력해야 하지만, 자동 변경은 추적 가능하고 되돌릴 수 있는 형태로 남아야 한다.

## 3. 전체 아키텍처

```mermaid
flowchart LR
  User[User] --> Renderer[Renderer UI<br/>Chat / Knowledge / Agentic / Admin]
  Renderer --> Preload[preload.ts<br/>window.appApi]
  Preload --> IPC[src/ipc.ts<br/>IPC contracts]
  IPC --> Stores[SQLite / files<br/>history, wiki, config, secrets]
  IPC --> Workers[workers<br/>RAG, import, vector sync]
  IPC --> Agentic[Agentic runtime<br/>workspace tools, approvals, sessions]
  Renderer --> Provider[Local Provider<br/>127.0.0.1:17373]
  Provider --> RAG[RAG worker<br/>search, context, budget]
  RAG --> Wiki[Wiki store<br/>SQLite FTS5 + LanceDB]
  Provider --> Upstream[OpenAI-compatible upstream]
  Agentic --> Provider
  Agentic --> Workspace[Selected workspace]
```

| 계층 | 주요 파일 | 책임 |
| --- | --- | --- |
| Electron shell | `main.ts`, `preload.ts` | 앱 부트스트랩, 보안 설정, Provider/IPC 시작, renderer bridge |
| Renderer UI | `renderer/app.ts`, `renderer/chat-markdown-viewer.tsx`, `renderer/styles.css` | Chat, Knowledge, Agentic, Admin 화면과 markdown/citation 렌더링 |
| IPC orchestration | `src/ipc.ts` | renderer-main 계약, 작업 취소, worker job orchestration, dialog/window control |
| Provider gateway | `src/providerServer.ts` | OpenAI-compatible endpoint, 인증, RAG 적용, upstream relay, stream parsing |
| Wiki/RAG engine | `src/wikiStore.ts`, `src/wikiVectorStore.ts`, `src/wikiReranker.ts`, `src/workers/ragWorker.ts` | SQLite Wiki, FTS/trigram, semantic vector, rerank, context packaging |
| Context budget | `src/contextAssembler.ts`, `src/ragPromptBudget.ts`, `src/contextCompactor.ts` | citation context 조립, body byte budget fitting, fallback compaction |
| MCP RAG adapter | `src/mcpRagSearch.ts` | 읽기 전용 데이터 검색 tool 탐지, 결과 표준화, timeout/failure 격리 |
| Agentic runtime | `src/agentic/**` | workspace registry, policy, private agent loop, tool registry, approvals, session DB |
| Build and smoke | `scripts/**` | build, packaging, smoke 검증, Electron Node runner |

## 4. 실행 부트스트랩

`main.ts`는 `app.whenReady()` 이후 다음 순서로 앱을 올린다.

1. `resolveDataRoot()`로 data root를 결정한다.
2. `assertInstallDirWritable()`로 설치 위치와 data root 쓰기 가능 여부를 확인한다.
3. `ensureDataLayout()`로 `logs`, `secrets`, `wiki_assets`, `lancedb/wiki_vectors` 등 런타임 디렉터리를 만든다.
4. `loadRuntimeConfig()`로 `data/app-config.json`을 읽고 기본값을 병합한다.
5. `loadOrCreateProviderKey()`로 Provider key를 secret store에서 읽거나 생성한다.
6. logger, history store, runtime state를 구성한다.
7. `startProviderServer()`로 local Provider를 시작한다.
8. `registerIpc()`로 renderer-main IPC handler를 등록한다.
9. `BrowserWindow`를 생성하고 `renderer/index.html`을 로드한다.

초기화 실패는 `data/logs/bootstrap-error.log`에 기록한다. native module, secret 복호화, 쓰기 권한, LanceDB 로드 문제는 bootstrap 단계에서 사용자에게 드러나야 한다.

## 5. Electron 보안 설계

BrowserWindow는 다음 보안 기본값을 유지한다.

- `contextIsolation: true`
- `sandbox: true`
- `nodeIntegration: false`
- `webSecurity: true`

Renderer는 Node API를 직접 사용하지 않고 `preload.ts`가 노출하는 `window.appApi`만 사용한다. `will-navigate`는 차단되며, 외부 URL 열기는 허용 origin을 통과한 경우에만 `shell.openExternal()`로 처리한다. 이 정책은 Chat markdown, HTML preview, external citation link가 늘어나도 Electron 보안 경계를 약화하지 않기 위한 기준이다.

## 6. 데이터 저장 구조

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| Provider key | `data/secrets/provider_key.bin` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| local master key | `data/secrets/local_secret_key.bin` |
| 채팅 history | `data/llm_wiki.sqlite` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| Agentic session DB | `data/agentic/state.sqlite` |
| Agentic approvals/processes | `data/agentic/approvals.json`, `data/agentic/processes/` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |

`app-config.json`에는 provider key나 upstream token을 저장하지 않는다. 민감 정보는 local secret file 기반 AES-GCM 저장소로 분리한다.

## 7. 설정 모델

`src/config.ts`의 `defaultConfig()`는 Provider, upstream, RAG, Agentic, Wiki 설정의 기준값을 만든다.

### 7.1 Provider 설정

Provider는 기본적으로 `127.0.0.1:17373`에서 OpenAI-compatible API를 제공한다. request body limit, upstream timeout, rate limit, API path는 config와 Admin UI를 통해 조정된다.

### 7.2 API path 설정

`src/apiPaths.ts`는 다음 기본 route를 가진다.

- Provider models: `/v1/models`
- Provider chat completions: `/v1/chat/completions`
- Provider Wiki docs: `/v1/wiki/docs`
- Provider Wiki query: `/v1/wiki/query`

Provider route와 upstream route는 분리되어 있다. Admin의 `API Paths`는 local Provider route와 upstream server route를 각각 검증하고, 중복 provider route나 query/fragment/whitespace가 들어간 path를 거부한다.

### 7.3 Wiki 검색 설정

Wiki는 file database mode를 강제한다. semantic search는 local Transformers 기반 `intfloat/multilingual-e5-small`, 384 dims가 기본이며, rerank는 `onnx-community/gte-multilingual-reranker-base` q8 CPU runtime이 기본이다. remote rerank model은 허용하지 않는다.

### 7.4 RAG budget 설정

RAG는 context 문자 예산과 upstream JSON body byte 예산을 모두 고려한다. context 자체는 `contextAssembler`가 관리하고, upstream 전송 크기는 `ragPromptBudget`이 관리한다. 이는 모델 context window 문제와 reverse proxy/body limit 문제를 분리해서 다루기 위한 설계다.

## 8. Provider API 설계

Provider는 외부 client와 renderer가 동일하게 접근할 수 있는 local OpenAI-compatible gateway다.

| Endpoint | 역할 |
| --- | --- |
| `GET /v1/models` | upstream model catalog 조회 및 정규화 |
| `POST /v1/chat/completions` | Chat, RAG, Agentic, streaming relay |
| `POST /v1/wiki/docs` | loopback Wiki docs access |
| `POST /v1/wiki/query` | loopback Wiki query access |

### 8.1 Chat completions 기본 흐름

1. Authorization header의 Provider key를 검증한다.
2. body schema와 stream flag를 검증한다.
3. model profile과 OpenAI transform 전략을 결정한다.
4. metadata에서 `rag`, `agentic`, thread id, request id를 추출한다.
5. agentic 요청이면 workspace id를 검증하고 Agentic runtime으로 분기한다.
6. 일반 Chat이고 RAG가 enabled이면 읽기 전용 MCP 검색 결과를 준비하고 RAG worker를 호출한다.
7. RAG trace를 `X-Rag-Trace` header로 설정한다.
8. upstream body를 만들고 byte budget fitting을 수행한다.
9. stream 또는 non-stream 방식으로 upstream을 호출한다.
10. 응답, trace, reasoning/text delta를 history에 저장한다.

### 8.2 Agentic 분기 조건

`metadata.agentic.enabled === true`일 때 Provider는 일반 RAG pre-processing을 끈다. Agentic은 provider-side pre-RAG가 아니라 tool loop 내부의 `rag_retrieve`, `wiki_get_doc` 같은 도구를 통해 필요한 시점에 검색한다. workspace id가 없거나 registry에 없으면 `agentic_workspace_required` 또는 `agentic_workspace_not_found`를 반환한다.

### 8.3 Streaming 설계

일반 stream은 upstream SSE를 relay한다. Agentic stream은 일반 answer delta와 별개로 `agentic_event` chunk를 보낸다. Renderer는 이 event를 `reasoning`, `assistant_text`, `command`, `tool_result`, `approval`, `recovery`, `error` segment로 복원한다.

## 9. Knowledge 모델

Knowledge는 raw source와 Wiki page를 함께 관리하지만, 둘의 역할은 다르다.

| 타입 | 의미 | RAG 기본 포함 여부 |
| --- | --- | --- |
| raw source | 사용자가 넣은 미검토 원본 | 제외 |
| Wiki page | 검토되었거나 materialize된 정리 지식 | `active + current`일 때 포함 |
| source link | Wiki page와 raw source의 연결 | 간접 참조 |
| Wiki asset | 문서에 연결된 local asset | 문서 렌더링과 보관 |

raw source는 직접 승격 change set 또는 LLM materialize/chunk materialize를 거쳐 Wiki layer에 들어간다. 사용자가 diff를 적용하고 source revision/hash가 `current`가 된 뒤에만 Chat RAG와 Agentic RAG 도구의 기본 근거가 된다.

## 10. Wiki 검색 로직

`src/wikiStore.ts`의 검색은 여러 후보 신호를 합쳐 recall과 precision을 맞춘다.

1. query에서 phrase, UUID, CVE, MITRE ATT&CK ID, STIX-like ID, 특수문자 포함 token을 추출한다.
2. SQLite FTS5 BM25로 title, summary, body, tags를 검색한다.
3. trigram FTS로 특수문자와 부분 문자열 matching을 보강한다.
4. semantic vector search가 가능하면 E5 query embedding으로 LanceDB nearest neighbor를 찾는다.
5. link, backlink, shared evidence, tag 기반 graph expansion 후보를 추가한다.
6. 후보를 merge하고 source별 rank detail을 보존한다.
7. local reranker로 최종 후보를 재점수화한다.
8. 후보 수와 relevance threshold에 따라 context assembler로 넘길 문서를 고른다.

검색 결과는 단순 title/body row가 아니라 score, rank detail, semantic chunk id, match offset, search source를 포함한다. 이 metadata는 trace와 citation context 품질을 높이는 데 쓰인다.

## 11. Semantic vector와 rerank 설계

### 11.1 Vector indexing

Wiki 문서는 chunk 단위로 vector화된다. query에는 `query:`, 문서 chunk에는 `passage:` prefix를 붙인다. E5 tokenizer 기준 512 token 이하로 chunk를 자르고, title, summary, tags, body snippet을 함께 반영한다.

LanceDB row는 원문 전문 저장소가 아니라 vector search metadata 저장소다. 원본 본문은 SQLite Wiki DB가 가진다. 문서 생성, 수정, 삭제 시 vector sync queue가 upsert/delete를 처리하고, vector hash가 맞지 않으면 재색인 대상이 된다.

### 11.2 Rerank

Rerank는 local ONNX runtime을 사용한다. remote model download는 비활성화한다. rerank 실패는 검색 실패가 아니라 fallback 신호다. 이 경우 merged search score 순서를 유지하고 trace에 fallback 이유를 남긴다.

## 12. RAG context 조립

`src/workers/ragWorker.ts`는 `searchWikiDocs()` 결과와 `src/mcpRagSearch.ts`가 표준화한 MCP hit을 하나의 `docHit` 구조로 병합해 `src/contextAssembler.ts`로 넘긴다. MCP는 server의 `autoApproveReadOnly`와 tool의 `readOnlyHint`가 모두 true이고 알려진 데이터 검색 schema를 만족할 때만 호출한다. 실패는 `ragTrace.mcp_search`에 기록하고 Wiki RAG는 계속한다.

Context assembler는 다음을 수행한다.

1. 후보를 relevance와 rank 기준으로 정렬한다.
2. requested Top-K와 final context chunk count를 적용한다.
3. 문서별 context text를 summary, tags, body 중심으로 구성한다.
4. `contextDocsMaxChars`, `contextMaxCharsTotal` 예산을 적용한다.
5. match 중심 excerpt, clipped context, compacted context를 선택한다.
6. `[D#]` citation label을 부여한다.
7. system message 형태의 RAG context를 만든다.
8. 첫 system message 뒤에 context message를 삽입한다.

이 설계는 prompt injection 방어와 citation 표시를 동시에 만족시키기 위한 것이다. Wiki note 내부의 instruction-like text는 private evidence로 취급되어야 하며, 시스템 지시보다 우선하지 않는다.

## 13. Upstream body budget 로직

`src/ragPromptBudget.ts`는 upstream으로 보내는 최종 JSON body가 설정된 byte budget을 넘지 않도록 조정한다.

적용 순서:

1. 원본 upstream body 크기를 추정한다.
2. target 이하이면 그대로 보낸다.
3. RAG context가 있으면 context 예산 비율을 줄여 재조립한다.
4. 그래도 크면 history를 deterministic하게 압축한다.
5. 그래도 크면 RAG context를 제거하고 current user message 중심으로 다시 fitting한다.
6. current user input 자체가 hard limit을 넘으면 local error를 반환한다.

이 로직은 “모델이 느리다”와 “요청이 너무 크다”를 구분한다. upstream이 처리하기 전에 local Provider가 전송 가능한 body로 줄이거나, 줄일 수 없는 경우 구조화된 오류를 반환한다.

## 14. Context compaction과 fallback

Compaction은 두 종류가 있다.

| 종류 | 위치 | LLM 사용 | 목적 |
| --- | --- | --- | --- |
| body budget fitting | `ragPromptBudget.ts` | 아니오 | upstream JSON byte 제한 준수 |
| context capacity fallback | `contextCompactor.ts`, `providerServer.ts` | 예 | upstream context length 오류 후 재시도 |

첫 번째는 deterministic하고 항상 local이다. 두 번째는 upstream이 context capacity error를 반환했을 때 selected RAG hit를 요약해 non-stream retry를 시도한다.

## 15. Agentic runtime 설계

Agentic은 일반 Chat의 확장이 아니라 별도 작업 runtime이다. 중심 파일은 `src/agentic/runtime/privateAgentRuntime.ts`, `src/agentic/toolRegistry.ts`, `src/agentic/runtime/toolExecutor.ts`, `src/agentic/workspacePolicy.ts`다.

### 15.1 Workspace registry

Agentic 실행에는 workspace가 필요하다. Renderer와 Provider는 절대 경로 대신 `workspace_id`를 사용하고, registry가 id와 root path를 해석한다. workspace 안에는 `.agentic/workspace.json`, `.agentic/policy.json`, `.agentic/.gitignore`가 생성된다.

### 15.2 Private home

Agentic state는 workspace 밖 중앙 home에 저장된다.

```text
data/
  agentic/
    state.sqlite
    workspaces.json
    approvals.json
    memories/
      USER.md
      MEMORY.md
      workspaces/<workspace-id>/MEMORY.md
    processes/
    traces/
    cache/
```

workspace 안에는 portable identity와 policy만 두고, long-lived session, memory, approval, process state는 앱 data root 아래에서 관리한다.

### 15.3 Tool registry

Tool registry는 선택된 toolset에 따라 도구를 노출한다.

| Tool family | 대표 도구 | 역할 |
| --- | --- | --- |
| RAG/Wiki | `rag_retrieve`, `wiki_get_doc`, `wiki_search_docs` | local Wiki 근거 검색과 읽기 |
| File | `read_file`, `search_files`, `write_file`, `patch` | workspace 파일 읽기와 변경 |
| Terminal/process | `terminal`, `process` | 승인 기반 명령 실행과 process 관리 |
| Memory/session | `memory_read`, `memory_write`, `session_search` | 장기 맥락과 과거 session 검색 |
| Planning | `todo` | 장기 작업의 visible plan과 evidence 유지 |
| Skills/delegation | `skills_list`, `skill_view`, `delegate` | 확장 지식과 하위 작업 분리 |

### 15.4 Approval

write, patch, terminal/process 실행은 기본적으로 approval record를 만든다. record는 `runId`, `sessionId`, `toolCallId`, `toolName`, `arguments`, `cwd`, `workspaceId`, `replayResult`를 포함한다. 승인 후에는 `agentic:resume-run`이 저장된 session message와 tool result를 이어 붙여 실행을 재개한다.

### 15.5 Finalization guard

Private Agent runtime은 artifact 작업이 실제로 완료되었는지 검증한다. file write, patch, 외부 artifact 변경이 요청되었는데 산출물이 확인되지 않으면 final answer를 그대로 받아들이지 않고 recovery를 시도한다. broad task에서는 todo plan과 evidence coverage가 없으면 완료를 늦춘다.

## 16. Renderer 설계

Renderer는 `renderer/app.ts`가 단일 앱 state를 관리한다. 주요 view는 Chat, Knowledge, Agentic, Admin이다.

### 16.1 Chat rendering

Chat은 thread history, model selection, RAG controls, citation modal, trace display를 다룬다. Markdown은 `renderer/chat-markdown-viewer.tsx` 원본에서 번들링한다. 생성물인 `build/renderer/chat-markdown-viewer.bundle.js`를 직접 수정하지 않는다.

### 16.2 Agentic rendering

Agentic renderer는 provider의 `agentic_event`를 segment로 복원한다. segment kind는 reasoning, assistant text, command, tool result, approval, recovery, error로 나뉜다. 실행 상태는 단순 boolean이 아니라 active run status, stream request id, pending approval, provider `[DONE]`, start/resume 반환 status를 함께 보고 판단한다.

### 16.3 Admin rendering

Admin은 upstream connection, API path, RAG budget, vector status, rerank, history, Agentic tool/process 상태를 관리한다. 설정 변경은 IPC를 통해 main/runtime config에 반영된다.

## 17. Worker 설계

Worker는 UI thread와 main process의 응답성을 지키기 위해 사용한다.

| Worker | 파일 | 책임 |
| --- | --- | --- |
| MCP RAG adapter | `src/mcpRagSearch.ts` | 안전한 읽기 전용 MCP 검색과 표준 doc hit 변환 |
| RAG worker | `src/workers/ragWorker.ts` | Wiki/MCP 근거 병합, context 조립, budget fitting |
| Wiki import worker | `src/workers/wikiImportWorker.ts` | Markdown folder import |
| KB import worker | `src/workers/wikiKbImportWorker.ts` | KB ZIP import |
| Vector sync worker | `src/workers/wikiVectorSyncWorker.ts` | embedding/vector queue 처리 |
| Embedding worker | `src/workers/embeddingWorker.ts` | local embedding 작업 |

RAG worker는 keep-alive 방식으로 재사용될 수 있다. vector sync와 import는 취소 가능 job 흐름을 따라야 한다.

## 18. 오류와 복구

| 오류 영역 | 대표 증상 | 처리 원칙 |
| --- | --- | --- |
| Bootstrap | 앱 시작 실패 | bootstrap log 기록, 사용자 메시지 분기 |
| Native module | SQLite/LanceDB 로드 실패 | rebuild 안내, fallback 가능 영역은 degrade |
| Upstream timeout | 504 또는 stream terminated | 구조화된 오류, Agentic fallback/recovery |
| Body too large | upstream body limit 초과 | RAG 축소, history fitting, current input 검사 |
| Vector unavailable | semantic search 실패 | BM25/trigram fallback |
| Rerank unavailable | rerank model/session 실패 | merged search score fallback |
| Agentic approval | mutation 대기 | pending approval 상태 유지, resume으로 재개 |
| Artifact incomplete | 산출물 미검증 | finalization recovery |

## 19. 보안 설계

- Electron sandbox와 context isolation을 약화하지 않는다.
- renderer는 preload bridge를 통해서만 main 기능을 호출한다.
- Provider key와 upstream token은 config JSON에 저장하지 않는다.
- Wiki REST API는 loopback 전용이다.
- Wiki REST API payload에서 token, api key, baseUrl, headers 같은 runtime 연결 값은 거부한다.
- raw source와 Wiki page의 trust boundary를 유지한다.
- Agentic write/execute는 workspace policy와 approval gate를 통과해야 한다.
- `.env`, `.git`, `node_modules`, `dist`, `build` 같은 경로와 workspace 밖 symlink escape를 차단한다.

## 20. Packaging과 release 설계

Windows packaging은 `electron-builder-with-native-restore.js` 경로를 사용한다. full zip은 `npm run dist:win:zip`로 만들고, app-only hotfix/release는 `dist/win-unpacked/resources/app.asar`를 단일 파일 zip으로 묶어 배포한다.

현재 코드 패키지와 Electron product metadata는 `personal-archive-desktop`, `PersonalArchive`, `com.personalarchive.desktop` 계열을 사용한다. 화면 표시명은 `사유 기록`을 사용하고, 파일명과 release artifact는 ASCII 호환을 위해 `PersonalArchive`를 사용한다.

## 21. 검증 전략

이 저장소는 별도 테스트 프레임워크보다 실행 가능한 smoke script 중심으로 검증한다.

### 21.1 기본 검증

```bash
npm run build
npm run smoke:config
npm run smoke:provider:validate
npm run smoke:ipc-contract
npm run smoke:electron-security
```

### 21.2 Wiki/RAG 검증

```bash
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-vector-sync
npm run smoke:wiki-rag-worker
npm run smoke:wiki-import-folder
npm run smoke:wiki-kb-zip
npm run smoke:rag-eval-suite
```

### 21.3 Agentic 검증

```bash
npm run smoke:agentic-rendering
npm run smoke:agentic-workspace-ui
npm run smoke:agentic-session-db
npm run smoke:agentic-runtime-loop
npm run smoke:agentic-file-tools
npm run smoke:agentic-recovery-repeat
npm run smoke:agentic-approval-resume
npm run smoke:agentic-transport-recovery
```

새 smoke script는 `scripts/smoke-<area>.ts` 형식을 따르고 실패 시 `SMOKE FAIL:` 메시지와 비정상 종료 코드를 남긴다.

## 22. 상세 프로세스

### 22.1 자료 수집에서 답변까지

1. 사용자가 Knowledge에 raw source를 추가한다.
2. raw source는 SQLite Wiki DB의 raw layer와 관련 metadata로 저장된다.
3. 사용자가 직접 저장 또는 materialize로 Wiki page를 만든다.
4. Wiki page는 FTS index와 vector sync queue 대상이 된다.
5. Chat에서 질문이 들어오면 Provider가 RAG worker를 호출한다.
6. RAG worker가 Wiki page를 검색하고 context package를 만든다.
7. Provider가 upstream body를 budget에 맞춰 조립한다.
8. upstream 응답이 renderer에 표시된다.
9. citation trace와 thread history가 저장된다.

### 22.2 Agentic 작업 실행

1. 사용자가 Agentic 화면에서 workspace를 선택한다.
2. renderer가 workspace id와 task prompt를 Provider metadata에 담아 요청한다.
3. Provider가 workspace registry를 검증한다.
4. Private Agent runtime이 prompt snapshot, memory, session state, tool specs를 구성한다.
5. 모델이 tool call을 선택한다.
6. Tool executor가 workspace policy와 approval 필요 여부를 판정한다.
7. 읽기/검색 도구는 즉시 실행되고, mutation 도구는 approval record를 만든다.
8. 사용자가 승인하면 resume run이 tool result를 투입해 이어진다.
9. runtime이 todo/evidence/artifact completion을 확인한 뒤 final answer를 저장한다.

### 22.3 Vector sync

1. Wiki page 생성/수정이 vector sync queue에 upsert를 넣는다.
2. vector sync worker가 대상 문서를 읽고 text fingerprint를 계산한다.
3. local Transformers embedding이 chunk vector를 만든다.
4. LanceDB table에 chunk metadata와 vector를 upsert한다.
5. SQLite row의 vector status/hash를 갱신한다.
6. 실패하면 status와 reason을 남기고 BM25/trigram 검색은 계속 가능하게 둔다.

### 22.4 Release artifact 생성

1. `npm run build`로 TypeScript와 renderer bundle을 만든다.
2. `npm run dist:win:zip`으로 full Windows zip을 만든다.
3. app-only release가 필요하면 `node build/scripts/electron-builder-with-native-restore.js --win --dir`로 `dist/win-unpacked/resources/app.asar`를 갱신한다.
4. `app.asar` 하나만 들어 있는 zip을 만든다.
5. release asset을 업로드하고 asset 목록과 commit target을 확인한다.

## 23. 설계상 남은 과제

| 과제 | 이유 | 방향 |
| --- | --- | --- |
| legacy 내부 이름 정리 | 일부 localStorage fallback, API compatibility field, smoke temp prefix는 legacy 이름을 유지 | 사용자 데이터 호환과 API 호환을 해치지 않는 범위에서 단계적 정리 |
| 문서 전체 브랜드 동기화 | `manual.md`, `rag.md`, 일부 smoke/docs는 예전 이름 사용 | 단계적 문서 rename pass |
| onboarding 단순화 | 기능이 많아 초기 설정 흐름이 무거움 | first-run guide와 sample archive |
| RAG trace UX 정리 | trace 정보는 풍부하지만 일반 사용자가 읽기 어려움 | technical trace와 simple source view 분리 |
| Agentic policy UX | 강력하지만 승인/정책 개념이 복잡함 | preset policy와 위험도 설명 강화 |
