# 개인 기록 (Private Archive) 기술 사양

이 문서는 `personal-archive-desktop` `0.6.23` 코드베이스의 기술 사양서이다. 목적은 현재 구현의 아키텍처, 구현 사상, 로직, 설계 결정, 상세 실행 프로세스를 한 문서에서 추적할 수 있게 만드는 것이다.

- 제품명: `개인 기록`
- 영문 보조명: `Private Archive`
- 코드 패키지: `personal-archive-desktop`
- 패키징 이름: `PrivateArchive`
- 문서 기준일: `2026-08-01`
- 코드 기준: `main.ts`, `preload.ts`, `renderer/`, `src/`, `resources/prompts/`, `scripts/`
- 관련 문서: [README](./README.md), [제품 요구사항](./prd.md), [RAG 설계 문서](./rag.md), [사용자 매뉴얼](./manual.md)
- 생성 산출물 제외: `build/`, `dist/`, `output/`, `node_modules/`

## 1. 제품 정의

개인 기록은 개인 자료를 로컬 데스크톱에 보관하고, 검토된 Wiki 지식을 근거로 LLM 답변을 생성하며, 필요할 때 workspace 단위 Agentic 작업을 실행하는 Electron 애플리케이션이다.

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

로컬 ANN, upstream 모델, streaming, Agentic tool call 중 일부가 실패해도 전체 앱이 무너지지 않아야 한다. embedding 또는 ANN이 준비되지 않으면 LanceDB BM25/n-gram/exact/graph로 검색을 계속하고, upstream stream 오류는 구조화된 오류 또는 fallback 경로로 표면화한다.

### 2.5 Approval before mutation

Agentic runtime은 읽기와 검색을 적극적으로 허용하지만, 파일 변경과 terminal/process 실행은 workspace policy와 approval gate를 통과해야 한다. 사용자가 맡기는 작업은 강력해야 하지만, 자동 변경은 추적 가능하고 되돌릴 수 있는 형태로 남아야 한다.

## 3. 전체 아키텍처

```mermaid
flowchart LR
  User[User] --> Renderer[Renderer UI<br/>Chat / Knowledge / Agentic / Admin]
  Renderer --> Preload[preload.ts<br/>window.appApi]
  Preload --> IPC[src/ipc.ts<br/>IPC contracts]
  IPC --> Stores[SQLite / files<br/>history, wiki, config, secrets]
  IPC --> Jobs[Worker threads / utility processes<br/>import, search projection jobs]
  IPC --> SearchHost[Search projection host]
  SearchHost --> SearchProcess[Search projection utility process]
  IPC --> McpHost[MCP process host]
  McpHost --> McpProcess[MCP utility process<br/>persistent server registry]
  Renderer --> Provider[Local Provider<br/>127.0.0.1:17373]
  Provider --> RAG[Reusable RAG worker<br/>search, context, budget]
  RAG --> Wiki[Wiki store + search<br/>SQLite control plane + LanceDB]
  Provider --> Upstream[OpenAI-compatible upstream]
  Provider --> Agentic[Agentic runtime<br/>workspace tools, approvals, sessions]
  Agentic --> Workspace[Selected workspace]
  Agentic --> McpHost
  SearchProcess --> EmbeddingHost[Shared embedding host<br/>utility process RPC]
```

| 계층 | 주요 파일 | 책임 |
| --- | --- | --- |
| Electron shell | `main.ts`, `preload.ts` | 앱 부트스트랩, 보안 설정, Provider/IPC 시작, renderer bridge |
| Renderer UI | `renderer/app.ts`, `renderer/chat-markdown-viewer.tsx`, `renderer/styles.css` | Chat, Knowledge, Agentic, Admin 화면과 markdown/citation 렌더링 |
| IPC orchestration | `src/ipc.ts` | renderer-main 계약, 작업 취소, worker job orchestration, dialog/window control |
| Provider gateway | `src/providerServer.ts` | OpenAI-compatible endpoint, 인증, RAG 적용, upstream relay, stream parsing |
| Wiki/RAG engine | `src/wikiStore.ts`, `src/wikiSearchProjection.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`, `src/wikiVectorStore.ts`, `src/workers/ragWorker.ts` | SQLite Wiki/state, LanceDB hybrid search, weighted RRF, context packaging |
| Context budget | `src/contextAssembler.ts`, `src/ragPromptBudget.ts`, `src/contextCompactor.ts` | citation context 조립, body byte budget fitting, fallback compaction |
| MCP RAG adapter | `src/mcpRagSearch.ts` | 읽기 전용 데이터 검색 tool 탐지, 결과 표준화, timeout/failure 격리 |
| Agentic runtime | `src/agentic/**` | workspace registry, policy, private agent loop, tool registry, approvals, session DB |
| Process isolation | `src/mcpProcessHost.ts`, `src/wikiSearchProjectionHost.ts`, `src/embeddingHost.ts`, `src/workers/*Process.ts` | MCP connection, automatic search projection, local embedding을 앱 소유 utility process로 격리 |
| Attachment handling | `src/attachmentStore.ts`, `renderer/app.ts` | image 저장/검증, text prompt 삽입, history metadata |
| Build and smoke | `scripts/**` | build, packaging, smoke 검증, Electron Node runner |

## 4. 실행 부트스트랩

`main.ts`는 `app.whenReady()` 이후 다음 순서로 앱을 올린다.

1. `resolveDataRoot()`로 data root를 결정한다.
2. `assertInstallDirWritable()`로 설치 위치와 data root 쓰기 가능 여부를 확인한다.
3. `ensureDataLayout()`로 `logs`, `secrets`, `attachments/chat`, `doc_kb`, `wiki_assets` 디렉터리를 만든다. LanceDB `lancedb/wiki_vectors`와 model cache는 사용하는 subsystem이 지연 생성한다.
4. `loadRuntimeConfig()`로 `data/app-config.json`을 읽고 기본값을 병합한다.
5. `loadOrCreateProviderKey()`로 Provider key를 secret store에서 읽거나 생성한다.
6. 공용 SQLite를 초기화하고 embedding host와 automatic search projection host를 설치한다.
7. Wiki store를 초기화한다.
8. history store와 hot-reload 가능한 runtime state를 구성한다.
9. MCP process host를 만들고 활성 server 설정을 utility process에 적용한 뒤 background warmup을 예약한다.
10. `startProviderServer()`를 호출하고 listen readiness를 기다린다.
11. `registerIpc()`로 renderer-main IPC handler와 cancellable job lifecycle을 등록한다.
12. application menu를 설치하고 `BrowserWindow`에서 `renderer/index.html`을 로드한다.
13. `did-finish-load` 후 build가 만든 gzip/base64 `renderer.payload`의 hash를 검증해 CSS와 JS를 주입한다.

초기화 실패는 `data/logs/bootstrap-error.log`에 기록한다. Renderer load/preload/injection/console 진단은 `data/logs/renderer-diagnostics.log`에 기록하며 15초 안에 preload, menu, Workspace DOM이 준비되지 않으면 진단 화면을 표시한다. native module, secret 복호화, 쓰기 권한, LanceDB 로드 문제는 bootstrap 단계에서 사용자에게 드러나야 한다.

## 5. Electron 보안 설계

BrowserWindow는 다음 보안 기본값을 유지한다.

- `contextIsolation: true`
- `sandbox: true`
- `nodeIntegration: false`
- `webSecurity: true`

Renderer는 Node API를 직접 사용하지 않고 `preload.ts`가 노출하는 `window.appApi`만 사용한다. `will-navigate`는 차단되며, 외부 URL 열기는 허용 origin을 통과한 경우에만 `shell.openExternal()`로 처리한다. 이 정책은 Chat markdown, HTML preview, external citation link가 늘어나도 Electron 보안 경계를 약화하지 않기 위한 기준이다.

새 창 생성은 기본 거부되고, permission request/check도 항상 거부한다. HTML preview는 별도 in-memory partition의 sandboxed window에 `data:` URL로 로드하며 Node/preload bridge를 제공하지 않는다. Preview session은 `data:`, `blob:`, `about:` 이외의 request와 redirect, 새 창, permission을 차단한다. 첨부 파일은 preload가 허용한 저장/read IPC만 사용하며 상대 경로는 `attachments/chat/` 밖으로 나갈 수 없다.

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
| Chat/Agentic image attachments | `data/attachments/chat/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| Agentic session DB | `data/agentic/state.sqlite` |
| Agentic approvals/processes | `data/agentic/approvals.json`, `data/agentic/processes/` |
| Agentic skill packs | `data/agentic/skill-packs/` |
| MCP managed packages | `data/mcp/packages/` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |
| Renderer 진단 로그 | `data/logs/renderer-diagnostics.log` |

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

Wiki는 file database mode를 강제한다. semantic ANN은 local Transformers 기반 `intfloat/multilingual-e5-small`, 384 dims가 기본이다. embedding batch는 `auto`, 시작 16, 최대 32, 최대 16,384 token이며 lexical-first와 embedding cache, projection pipeline depth 2를 기본으로 한다. 최종 순위는 별도 reranker 없이 LanceDB channel rank의 weighted RRF로 계산한다.

### 7.4 RAG budget 설정

RAG는 context 문자 예산과 upstream JSON body byte 예산을 모두 고려한다. context 자체는 `contextAssembler`가 관리하고, upstream 전송 크기는 `ragPromptBudget`이 관리한다. 이는 모델 context window 문제와 reverse proxy/body limit 문제를 분리해서 다루기 위한 설계다.

### 7.5 저장값과 적용값

`config:save`는 먼저 전체 설정을 검증해 atomic write한 뒤 runtime에 적용할 수 있는 부분만 병합한다. provider request body limit, upstream timeout, rate limit, API paths, RAG, Agentic, upstream 연결은 hot reload된다. 현재 profile의 token 저장도 runtime token state를 즉시 갱신한다. Provider listen host/port, Wiki store·embedding 설정과 logging은 시작 시 만든 service가 계속 사용하므로 saved/applied snapshot이 다르면 `restartRequired`가 true다.

Wiki search projection 기본값은 `searchSyncMode=after_commit`이다. `manual`을 저장하면 Admin drain/rebuild 전까지 `search_index_sync_queue`를 유지한다.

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
4. metadata에서 `rag`, `agentic`, thread id, request id, attachment metadata를 추출한다.
5. agentic 요청이면 workspace id를 검증하고 Agentic runtime으로 분기한다.
6. 일반 Chat이고 RAG가 enabled이면 읽기 전용 MCP 검색 결과를 준비하고 RAG worker를 호출한다.
7. RAG trace를 `X-Rag-Trace` header로 설정한다.
8. upstream body를 만들고 byte budget fitting을 수행한다.
9. stream 또는 non-stream 방식으로 upstream을 호출한다.
10. 응답, trace, reasoning/text delta를 history에 저장한다.

Renderer가 만드는 attachment-bearing Chat 요청은 `metadata.rag.enabled=false`다. Image는 OpenAI-compatible `image_url` content part로 보내고, text attachment는 `<attached_file>` block으로 user text에 포함한다. Image 저장본은 파일당 main-process 2 MiB 상한과 `attachments/chat/` 경로 검사를 다시 통과한다.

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

Wiki 검색은 LanceDB active generation의 여러 후보 신호를 합쳐 recall과 precision을 맞춘다.

1. query에서 phrase, UUID, CVE, MITRE ATT&CK ID, STIX-like ID, 특수문자 포함 token을 추출한다.
2. LanceDB BM25와 2~3자 n-gram FTS를 병렬 실행한다.
3. identifier 실제 일치를 exact channel로 보강한다.
4. semantic ANN이 가능하면 E5 query embedding으로 vector candidate를 찾는다.
5. seed weighted RRF 뒤 link, backlink, shared tag 기반 graph 후보를 확장한다.
6. final weighted RRF로 channel별 rank detail을 합친다.
7. LanceDB head에서 current revision을 검증하고 matched chunk를 가져온다.
8. 후보 수와 relevance threshold에 따라 context assembler로 넘길 문서를 고른다.

검색 결과는 단순 title/body row가 아니라 score, rank detail, semantic chunk id, match offset, search source를 포함한다. 이 metadata는 trace와 citation context 품질을 높이는 데 쓰인다.

## 11. Search projection과 ANN 설계

### 11.1 Generation indexing

Wiki 문서는 chunk 단위로 vector화된다. query에는 `query:`, 문서 chunk에는 `passage:` prefix를 붙인다. E5 tokenizer 기준 body target 448, overlap 32, metadata 64, hard max 512 token으로 chunk를 자르고 title, summary, tags, body snippet을 함께 반영한다.

LanceDB generation은 chunk 검색 text, vector, graph edge, current revision head를 분리 저장한다. 원본 Wiki 문서는 SQLite가 가진다. 문서 생성·수정·삭제 시 `search_index_sync_queue`가 upsert/delete를 기록하고 `wiki_search_doc_state`가 channel별 projection 상태를 관리한다. 기본 lexical-first 경로는 lexical/graph/head mask를 먼저 확정하고 vector mask만 queue에 남긴다. vector embedding은 model/dimensions/dtype/chunk-policy/text hash fingerprint cache를 조회한 뒤 누락분만 생성한다.

### 11.2 Weighted RRF

ANN, BM25, n-gram, exact, graph channel은 `weight / (rrfK + rank)` contribution으로 합친다. 별도 cross-encoder reranker는 사용하지 않는다.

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

Agentic thread는 첫 run의 model을 `agentic_threads`, run record와 workspace history에 저장한다. 새 run, follow-up, approval resume은 renderer와 IPC 양쪽에서 이 값을 검사하고 다른 model이면 `agentic_thread_model_mismatch`로 거부한다. 모델 변경은 새 thread에서만 허용한다.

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
| MCP | `mcp__<server>__<tool>`, `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt` | 외부 stdio tool/resource/prompt 접근 |

입력 첫 줄의 `/plan`, `/구현`, `/debug`, `/review`, `/delegate`, `/design`, `/misra`는 `src/agentic/slashCommand.ts`에서 turn-scoped command metadata로 정규화한다. `/design`은 안전 검사를 통과한 workspace `design.md`/`DESIGN.md`를 사용하고, `/misra`는 Airgap Docs MCP와 `/standards/misra` library로 route를 제한한다.

### 15.4 Approval

write, patch, terminal/process 실행은 기본적으로 approval record를 만든다. record는 `runId`, `sessionId`, `toolCallId`, `toolName`, `arguments`, `cwd`, `workspaceId`, `replayResult`를 포함한다. 승인 후에는 `agentic:resume-run`이 저장된 session message와 tool result를 이어 붙여 실행을 재개한다.

### 15.5 Finalization guard

Private Agent runtime은 artifact 작업이 실제로 완료되었는지 검증한다. file write, patch, 외부 artifact 변경이 요청되었는데 산출물이 확인되지 않으면 final answer를 그대로 받아들이지 않고 recovery를 시도한다. broad task에서는 todo plan과 evidence coverage가 없으면 완료를 늦춘다.

## 16. Renderer 설계

Renderer는 `renderer/app.ts`가 단일 앱 state를 관리한다. 주요 view는 Chat, Knowledge, Agentic, Admin이다.

### 16.1 Chat rendering

Chat은 thread history, model selection, RAG controls, citation modal, trace display, conversation find와 attachment composer를 다룬다. 최대 4개의 PNG/JPEG/WEBP 또는 text/code file을 받고 clipboard file paste의 중복을 제거한다. Markdown은 `renderer/chat-markdown-viewer.tsx` 원본에서 번들링하며 DOMPurify/rehype sanitize 뒤 Mermaid와 HTML preview action을 제공한다. 생성물인 `build/renderer/chat-markdown-viewer.bundle.js`를 직접 수정하지 않는다.

### 16.2 Agentic rendering

Agentic renderer는 provider의 `agentic_event`를 segment로 복원한다. segment kind는 reasoning, assistant text, model status, command, tool stream/result, approval, recovery, error로 나뉜다. 선택된 run의 최신 `todo_snapshot`은 별도 진행 패널에 evidence와 함께 표시한다. 모델 selector는 thread model이 고정되면 disabled되고, composer는 Chat과 같은 attachment 규칙과 conversation find를 사용한다. 실행 상태는 단순 boolean이 아니라 active run status, stream request id, pending approval, provider `[DONE]`, start/resume 반환 status를 함께 보고 판단한다.

### 16.3 Admin rendering

Admin은 upstream connection, API path, RAG budget, search projection/embedding 상태, history, Agentic tool/process 상태를 관리한다. 설정 변경은 IPC를 통해 main/runtime config에 반영된다.

## 17. Worker 설계

Worker thread와 Electron utility process는 UI와 main process의 응답성을 지키고 long-lived native/model/MCP state를 격리하기 위해 사용한다.

| 실행 단위 | 파일 | 책임 |
| --- | --- | --- |
| MCP RAG adapter | `src/mcpRagSearch.ts` | 안전한 읽기 전용 MCP 검색과 표준 doc hit 변환 |
| Reusable worker thread | `src/workers/ragWorker.ts` | Wiki/MCP 근거 병합, context 조립, budget fitting |
| Cancellable worker thread | `src/workers/wikiImportWorker.ts` | Markdown folder import |
| Cancellable worker thread | `src/workers/wikiKbImportWorker.ts` | KB ZIP import |
| Search projection utility process | `src/workers/wikiSearchProjectionProcess.ts` | `after_commit` 및 명시적 drain/rebuild, chunk/vector/edge/head projection 처리 |
| Utility process | `src/workers/embeddingProcess.ts` | shared local embedding RPC와 device fallback |
| Utility process | `src/workers/mcpProcess.ts` | persistent stdio MCP server registry와 request RPC |

RAG worker는 keep-alive 방식으로 재사용된다. Import와 명시적 search projection job은 message 기반 취소를 지원한다. Utility process request는 scope id와 request id로 취소하며, Chat/Agentic scope 종료는 공유 MCP transport나 embedding runtime을 닫지 않는다. 앱 종료는 새 작업을 차단한 뒤 Provider, IPC jobs, MCP, search projection, embedding, LanceDB, SQLite 순으로 닫는다.

## 18. 오류와 복구

| 오류 영역 | 대표 증상 | 처리 원칙 |
| --- | --- | --- |
| Bootstrap | 앱 시작 실패 | bootstrap log 기록, 사용자 메시지 분기 |
| Native module | SQLite/LanceDB 로드 실패 | rebuild 안내, fallback 가능 영역은 degrade |
| Upstream timeout | 504 또는 stream terminated | 구조화된 오류, Agentic fallback/recovery |
| Body too large | upstream body limit 초과 | RAG 축소, history fitting, current input 검사 |
| ANN unavailable | embedding/vector search 실패 | LanceDB BM25/n-gram/exact/graph 계속 사용 |
| MCP utility process 종료 | 진행 중 MCP RPC 실패 | inline fallback 없이 다음 요청에서 process 재생성·최신 설정 재적용 |
| Search projection process 종료 | automatic queue 중단 | backoff 후 재시작하고 durable queue/checkpoint 상태로 재개 |
| Agentic approval | mutation 대기 | pending approval 상태 유지, resume으로 재개 |
| Artifact incomplete | 산출물 미검증 | finalization recovery |

## 19. 보안 설계

- Electron sandbox와 context isolation을 약화하지 않는다.
- renderer는 preload bridge를 통해서만 main 기능을 호출한다.
- Provider key와 upstream token은 config JSON에 저장하지 않는다.
- Wiki REST API는 loopback 전용이다.
- Wiki REST API payload에서 token, api key, baseUrl, headers 같은 runtime 연결 값은 거부한다.
- Chat image path는 `attachments/chat/` 내부만 허용하고 file name은 content hash로 만든다.
- HTML preview는 별도 sandbox/partition에서 실행하고 외부 request, redirect, 새 창과 permission을 차단한다.
- raw source와 Wiki page의 trust boundary를 유지한다.
- Agentic write/execute는 workspace policy와 approval gate를 통과해야 한다.
- `.env`, `.git`, `node_modules`, `dist`, `build` 같은 경로와 workspace 밖 symlink escape를 차단한다.
- MCP env/args/stderr와 diagnostics는 secret pattern을 redaction하고, host env는 `envFromHost` allowlist만 전달한다.

## 20. Packaging과 release 설계

Windows packaging은 `electron-builder-with-native-restore.js` 경로를 사용한다. full zip은 `npm run dist:win:zip`로 만들고, app-only hotfix/release는 `dist/win-unpacked/resources/app.asar`를 단일 파일 zip으로 묶어 배포한다.

현재 코드 패키지와 Electron product metadata는 `personal-archive-desktop`, `PrivateArchive`, `com.personalarchive.desktop` 계열을 사용한다. 화면 표시명은 `개인 기록`을 사용하고, 파일명과 release artifact는 ASCII 호환을 위해 `PrivateArchive`를 사용한다. 기존 사용자 데이터와 업그레이드 경로를 보존하기 위해 코드 패키지와 appId는 유지한다.

## 21. 검증 전략

이 저장소는 별도 테스트 프레임워크보다 실행 가능한 smoke script 중심으로 검증한다.

### 21.1 기본 검증

```bash
npm run build
npm run smoke:config
npm run smoke:provider:validate
npm run smoke:ipc-contract
npm run smoke:electron-security
npm run smoke:main-lifecycle
npm run smoke:graceful-gpu-shutdown
npm run smoke:renderer-bootstrap-resilience
```

### 21.2 Wiki/RAG 검증

```bash
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-search-projection
npm run smoke:wiki-search-rebuild-process
npm run smoke:wiki-search-lance-only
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
npm run smoke:agentic-slash-commands
npm run smoke:agentic-mcp-management
npm run smoke:mcp-process-manager
npm run smoke:mcp-rag
npm run smoke:chat-attachments
npm run smoke:conversation-find
```

새 smoke script는 `scripts/smoke-<area>.ts` 형식을 따르고 실패 시 `SMOKE FAIL:` 메시지와 비정상 종료 코드를 남긴다.

## 22. 상세 프로세스

### 22.1 자료 수집에서 답변까지

1. 사용자가 Knowledge에 raw source를 추가한다.
2. raw source는 SQLite Wiki DB의 raw layer와 관련 metadata로 저장된다.
3. 사용자가 직접 저장 또는 materialize로 Wiki page를 만든다.
4. Wiki page 변경은 search projection queue에 기록되고 LanceDB active generation에 반영된다.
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

### 22.3 Search projection

1. Wiki page 생성/수정이 `search_index_sync_queue`에 revision/hash와 upsert를 넣는다.
2. 기본 `after_commit` 모드는 짧은 delay 동안 write를 병합하고 search projection utility process를 지연 시작한다.
3. utility process가 SQLite queue를 batch로 읽고 tokenizer-aware chunk를 만든다.
4. 첫 단계에서 LanceDB chunk/edge/head를 commit해 lexical 검색 가능 상태를 만들고 vector mask만 queue에 남긴다.
5. 둘째 단계에서 embedding cache를 조회하고, 누락 text는 CPU 8/WebGPU 32 및 token 상한 안의 동적 batch로 shared embedding host에 `index` priority RPC를 보낸다. 메모리 압력 오류는 batch를 절반으로 줄여 재시도한다.
6. 깊이 2의 bounded pipeline으로 다음 batch의 chunk 준비·embedding과 직전 batch의 LanceDB commit을 겹친다.
7. SQLite `wiki_search_doc_state`의 channel 상태와 indexed revision/hash를 갱신하고 남은 queue를 이어 처리한다.
8. 실패하면 exponential backoff와 status/reason을 남기고 기존 active generation 검색은 계속 가능하게 둔다.
9. Admin manual drain/rebuild도 같은 utility process host를 사용한다.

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
| onboarding 단순화 | 기능이 많아 초기 설정 흐름이 무거움 | first-run guide와 sample archive |
| RAG trace UX 정리 | trace 정보는 풍부하지만 일반 사용자가 읽기 어려움 | technical trace와 simple source view 분리 |
| Agentic policy UX | 강력하지만 승인/정책 개념이 복잡함 | preset policy와 위험도 설명 강화 |
| 대형 모듈 책임 분리 | `renderer/app.ts`, `src/wikiStore.ts`, `src/ipc.ts`가 많은 상태와 기능을 함께 보유 | 기능 경계별 module extraction과 smoke 유지 |
