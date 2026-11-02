# 개인 기록 (Private Archive) 기술 사양

이 문서는 `personal-archive-desktop` `0.7.9` 코드베이스의 현재 구현 사양서이다. 기능별 입력과 결과, 실행 경로, 저장 구조, 외부 연동 계약, 실패 처리와 검증 기준을 정의한다. 구현 근거는 TypeScript 원본과 빌드 설정이며, 제품 요구사항이나 과거 계획만 있는 기능은 구현 완료로 취급하지 않는다.

- 제품명: `개인 기록`
- 영문 보조명: `Private Archive`
- 코드 패키지: `personal-archive-desktop`
- 패키징 이름: `PrivateArchive`
- 문서 기준일: `2026-11-01` (Asia/Seoul)
- 구현 기준 커밋: `c144d0af49e2490a888ebb243dc26b6fd925d0f7`
- 코드 기준: `main.ts`, `preload.ts`, `renderer/`, `src/`, `resources/prompts/`, `scripts/`
- 관련 문서: [README](./README.md), [제품 요구사항](./prd.md), [RAG 설계 문서](./rag.md), [사용자 매뉴얼](./manual.md)
- 생성 산출물 제외: `build/`, `dist/`, `output/`, `node_modules/`
- 설정·API 기본값: [코드 생성 기준표](./docs/runtime-reference.md). 과거 계획과 현행 설명의 구분은 [문서 목록](./docs/README.md)을 따른다.

## 1. 제품 정의

개인 기록은 개인 자료를 로컬 데스크톱에 보관하고, 검토된 Wiki 지식을 근거로 LLM 답변을 생성하며, 필요할 때 workspace 단위 Agentic 작업을 실행하는 Electron 애플리케이션이다.

제품의 핵심은 세 가지 분리다.

1. **원본과 근거의 분리**: raw source는 미검토 원본이고, Chat RAG와 Agentic RAG는 기본적으로 `active + current` Wiki page만 근거로 사용한다.
2. **로컬 상태와 upstream 추론의 분리**: 자료, 설정, history, vector index, agentic state는 로컬 `data/` 아래에 남고, upstream 모델 서버는 추론만 맡는다.
3. **대화와 작업의 분리**: Chat은 citation 기반 대화, Agentic은 workspace와 approval policy가 있는 실행 작업을 담당한다.

### 1.1 구현된 기능 범위

| 기능 | 입력과 처리 | 사용자에게 남는 결과 | 구현 근거 |
| --- | --- | --- | --- |
| Chat | 모델·질문·대화 이력과 선택적 RAG/첨부로 요청 | 응답, reasoning, thread history, citation·trace | `renderer/features/chat/`, `src/providerServer.ts`, `src/historyStore.ts` |
| Knowledge 작성 | 제목·Markdown·태그·요약을 공통 편집기에서 저장 | Wiki 문서와 revision, 검색 갱신 queue | `renderer/features/knowledge/editor.ts`, `src/wikiStore.ts` |
| 자료 가져오기 | 텍스트·Markdown·DOCX·PDF·HTML·이미지·붙여넣기·URL·자료 폴더 | 입력 스냅샷, 첨부, 수정 가능한 Wiki 초안 | `src/knowledge/importService.ts`, `src/knowledge/documentParser.ts`, `src/knowledge/importSources.ts` |
| AI 구성·검수 | 모델 한도 내 작성, 필요 시 분할·묶기, 원문 대조와 검수 후보 재판정 | 여러 Wiki 초안과 검수 결과, 명시적 저장 | `src/knowledge/wikiComposer.ts`, `src/knowledge/wikiComposerSimple.ts`, `src/knowledge/reviewVerification.ts` |
| 지식 탐색·관리 | 트리·컬렉션·검색·즐겨찾기·최근 열람·오래된 지식 검토 | 문서 조회·이동·삭제·검토 상태 | `renderer/features/knowledge/`, `src/knowledge/agedKnowledge.ts` |
| 백업·복원 | KB ZIP export/import, Markdown 폴더 import | 문서·관계·첨부·입력 스냅샷의 보관·복원 | `src/knowledge/kbArchiveV3.ts`, `src/wiki/kbZipCodec.ts` |
| Wiki/MCP RAG | 질문으로 로컬 Wiki와 조건을 만족한 읽기 전용 MCP 병렬 검색 | `[D#]` 근거 context, citation 목록, 검색 trace | `src/ragPreparationService.ts`, `src/workers/ragWorker.ts`, `src/mcpRagSearch.ts` |
| 로컬 Agentic | 등록 workspace에서 파일·검색·terminal·Git·계획 도구 실행 | run/session, 도구 결과, 승인 기록, 산출물·검증 근거 | `src/agentic/runtime/privateAgentRuntime.ts`, `src/agentic/toolRegistry.ts` |
| SSH Agentic | SSH Linux workspace 연결 후 공통 backend로 작업 | 원격 파일·검색·foreground terminal·Git 결과 | `src/agentic/ssh/`, `src/agentic/workspaceBackend.ts` |
| 문서정리 | `/문서정리`로 원문 텍스트·목표 언어·분할 기준 지정 | 구간별 검수된 Wiki, 원문 사본·대응표·Markdown 사본 | `src/agentic/documentOrganization.ts`, `src/agentic/documentOrganizationStore.ts` |
| MCP·Skills 관리 | 서버 설정/패키지 설치, 로컬 skill 조회·편집·선택 | 재사용 가능한 MCP 연결과 지연 노출 도구, skill 파일 | `src/mcpProcessHost.ts`, `src/agentic/mcpInstallStore.ts`, `src/agentic/skillStore.ts` |
| Admin | upstream·생성 옵션·경로·RAG·검색·DB·Agentic 설정과 진단 | 저장/적용 설정 snapshot, 모델 목록, 런타임 상태 | `renderer/features/admin/`, `src/config.ts`, `src/runtimeState.ts`, `src/ipc.ts` |

일반 Knowledge 가져오기는 사용자의 저장 동작으로 Wiki를 확정한다. `/문서정리`는 명령 실행에 따라 중간 Wiki를 `draft`로 기록하고, 전체 검수를 마치면 `active`로 전환하는 별도 경로다. 두 경로의 저장 조건을 구분한다.

## 2. 구현 사상

### 2.1 Local-first ownership

사용자의 자료 소유감을 제품 정체성의 첫 번째 원칙으로 둔다. 앱 데이터는 저장소 루트가 아니라 실행 파일 기준 `dirname(process.execPath)/data`에 저장한다. portable 실행에서는 `PORTABLE_EXECUTABLE_DIR/data`를 사용한다. 이 설계는 개발 체크아웃, 패키징 산출물, 실제 사용자 데이터가 섞이는 일을 막는다.

### 2.2 Evidence-first answer

LLM이 답을 만드는 방식보다 어떤 근거가 답에 들어갔는지를 먼저 설계한다. Chat RAG는 마지막 user message를 query로 삼아 Wiki page와 승인된 읽기 전용 데이터 MCP를 검색하고, 선택된 근거를 `[D#]` citation context로 만든 뒤 upstream 요청에 삽입한다. 답변 후에는 citation modal과 trace로 근거를 확인할 수 있어야 한다.

### 2.3 Raw is not trusted evidence

신규 자료는 입력 스냅샷과 작성 중 초안으로 처리하며, 공통 Wiki 편집기에서 명시적으로 저장한 뒤 기본 RAG corpus에 들어간다. 구버전 raw source와 source link는 출처 확인·기존 초안 재개·백업 호환용으로 유지한다. Source 관리·승격 UI와 `raw_search_sources` 도구는 제공하지 않는다.

Wiki의 `active` 상태는 검색 포함 조건이다. 모든 active 문서가 사람이 수동 검수했다는 보장은 아니다. REST로 생성한 문서와 `/문서정리`가 완료 후 활성화한 문서도 존재한다.

### 2.4 Degrade gracefully

로컬 ANN, upstream 모델, streaming, Agentic tool call 중 일부가 실패해도 전체 앱이 무너지지 않아야 한다. embedding 또는 ANN이 준비되지 않으면 LanceDB BM25/exact/n-gram으로 검색을 계속한다. 기본 벡터 우선 모드는 유효 벡터 출발점이 없으면 그래프를 확장하지 않는다. upstream stream 오류는 구조화된 오류 또는 fallback 경로로 표면화한다.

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
  IPC --> Provider[Local Provider<br/>127.0.0.1:17373]
  IPC --> RAG[prepareRag / buildRagResult<br/>공통 비동기 검색과 context 조립]
  Provider --> RAG
  RAG --> Wiki[Wiki store + search<br/>SQLite control plane + LanceDB]
  Provider --> Upstream[OpenAI-compatible upstream]
  Provider --> Agentic[Agentic runtime<br/>workspace tools, approvals, sessions]
  Agentic --> Workspace[Selected workspace]
  Agentic --> RAG
  Agentic --> McpHost
  SearchProcess --> EmbeddingHost[Shared embedding host<br/>utility process RPC]
```

| 계층 | 주요 파일 | 책임 |
| --- | --- | --- |
| Electron shell | `main.ts`, `preload.ts` | 앱 부트스트랩, 보안 설정, Provider/IPC 시작, renderer bridge |
| Renderer UI | `renderer/app.ts`, `renderer/state.ts`, `renderer/features/`, `renderer/shared/`, `renderer/chat-markdown-viewer.tsx` | feature 조립, 상태, 화면별 제어·렌더링과 markdown/citation |
| IPC orchestration | `src/ipc.ts` | renderer-main 계약, 작업 취소, worker job orchestration, dialog/window control |
| Provider gateway | `src/providerServer.ts` | OpenAI-compatible endpoint, 인증, RAG 적용, upstream relay, stream parsing |
| Wiki/RAG engine | `src/wikiStore.ts`, `src/wikiSearchProjection.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`, `src/wikiVectorStore.ts`, `src/ragPreparationService.ts`, `src/workers/ragWorker.ts` | SQLite Wiki/state, LanceDB 벡터 우선 검색, 병렬 Wiki/MCP 검색, context 조립 |
| Context budget | `src/contextAssembler.ts`, `src/ragContextBudget.ts`, `src/ragPromptBudget.ts`, `src/contextCompactor.ts` | Chat RAG 모델 토큰 예산, 비-RAG byte fitting, capacity 오류 후 compaction |
| Knowledge authoring | `src/knowledge/`, `src/ipc/registerKnowledgeImportIpc.ts`, `renderer/features/knowledge/` | 입력 스냅샷, 문서 파싱, 공통 Wiki 편집, 기본 구성 v4·검수와 v3 호환, 백업·복원 |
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

초기화 실패는 `data/logs/bootstrap-error.log`에 기록하고 오류 dialog를 표시한다. Renderer load/preload/injection/console 진단은 `data/logs/renderer-diagnostics.log`에 기록하며 15초 안에 preload, menu, Workspace DOM이 준비되지 않으면 진단 화면을 표시한다. 포트 충돌·쓰기 권한·native module/LanceDB 로드 오류는 bootstrap 오류 안내에서 구분한다.

기본 실행은 Electron single-instance lock을 사용한다. 두 번째 실행은 기존 창을 복원하고 포커스를 옮긴다. 초기 창은 작업 영역 안에서 최대 1680×1050, 최소 크기는 가용 영역을 고려한 1080×700으로 계산한다. Renderer는 `index.html` 로드 뒤 main이 `renderer.payload`를 주입해 초기화한다.

종료 시에는 새 작업을 막고 IPC job 취소 → Provider 종료 → MCP → search projection → embedding/GPU → LanceDB → SQLite 순서로 정리한다. 단계별 실패를 모아서 기록하고 다음 정리를 계속하며 `app:shutdown-progress`로 진행 상태를 전달한다. 이 순서는 `main.ts`의 `createBeforeQuitHandler()`를 기준으로 한다.

## 5. Electron 보안 설계

BrowserWindow는 다음 보안 기본값을 유지한다.

- `contextIsolation: true`
- `sandbox: true`
- `nodeIntegration: false`
- `webSecurity: true`

Renderer는 Node API를 직접 사용하지 않고 `preload.ts`가 노출하는 `window.appApi`만 사용한다. `will-navigate`는 차단되며, 외부 URL 열기는 허용 origin을 통과한 경우에만 `shell.openExternal()`로 처리한다. 이 정책은 Chat markdown, HTML preview, external citation link가 늘어나도 Electron 보안 경계를 약화하지 않기 위한 기준이다.

새 창 생성은 기본 거부되고, permission request/check도 항상 거부한다. HTML preview는 별도 in-memory partition의 sandboxed window에 `data:` URL로 로드하며 Node/preload bridge를 제공하지 않는다. Preview session은 `data:`, `blob:`, `about:` 이외의 request와 redirect, 새 창, permission을 차단한다. 첨부 파일은 preload가 허용한 저장/read IPC만 사용하며 상대 경로는 `attachments/chat/` 밖으로 나갈 수 없다.

`src/ipc/trustedIpc.ts`는 IPC sender frame의 URL이 앱의 `renderer/index.html`에 해당하는 `file:` URL인지 검사한다. 그 외 URL에서 온 invoke는 `ipc_sender_not_trusted`로 거부한다. 메인 창의 외부 URL은 `ALLOWED_EXTERNAL_ORIGINS` 환경 변수로 허용한 HTTP(S) origin만 시스템 브라우저로 열 수 있다.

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
| Knowledge blob 원본·변형 | `data/wiki_assets/objects/<hash 앞 2자리>/<SHA-256>` |
| 자료 수신 임시 파일 | `data/wiki_assets/staging/captures/` |
| Chat/Agentic image attachments | `data/attachments/chat/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| Agentic session DB | `data/agentic/state.sqlite` |
| Agentic approvals/processes | `data/agentic/approvals.json`, `data/agentic/processes/` |
| Agentic skill packs | `data/agentic/skill-packs/` |
| 문서정리 원문·대응표·검수 상태 | `data/agentic/document-organization/<scope>/<job-id>/` |
| SSH workspace·신뢰 host | `data/agentic/ssh/ssh-workspaces.json`, `data/agentic/ssh/known-hosts.json` |
| MCP managed packages | `data/mcp/packages/` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |
| Renderer 진단 로그 | `data/logs/renderer-diagnostics.log` |

`app-config.json`에는 provider key나 upstream token을 저장하지 않는다. 민감 정보는 local secret file 기반 AES-GCM 저장소로 분리한다.

Provider key를 읽을 수 없으면 새 key를 생성한다. 선택적 upstream token의 복호화 실패는 빈 token으로 처리해 앱 초기화 자체를 중단하지 않는다. 따라서 재연결 시 token 재설정이 필요할 수 있다. 구현 근거는 `src/secretStore.ts`다.

### 6.1 주요 데이터 계약

| 데이터 묶음 | 주요 테이블 | 핵심 속성과 불변 조건 |
| --- | --- | --- |
| Wiki 문서 | `wiki_docs`, `wiki_doc_reviews`, `wiki_folders` | 문서 `id`와 `path`는 unique. Markdown·검색 text·제목·요약·태그, `layer`, `status`, `freshness_status`, revision/hash를 보유 |
| 관계·근거 | `wiki_links`, `wiki_claims`, `wiki_evidence`, `wiki_source_links` | 문서 간 링크, 주장과 근거, 구버전 source 연결 |
| 편집·검수 이력 | `wiki_events`, `wiki_change_sets`, `wiki_change_set_items`, `wiki_lint_findings` | 변경 기록, 검수 대상과 적용 상태. 보존 데이터가 일반 편집기의 전체 본문 복원 기능을 뜻하지는 않음 |
| 검색 제어 | `wiki_search_state`, `wiki_search_doc_state`, `wiki_search_rebuild_checkpoint`, `search_index_sync_queue` | active generation, 문서 revision별 channel 상태, rebuild checkpoint와 durable 작업 queue |
| 가져오기 | `wiki_import_sessions`, `wiki_import_steps`, `wiki_source_snapshots`, `wiki_source_spans` | request id·input digest, session revision, 원문 스냅샷, 단계 결과와 원문 범위 연결 |
| 첨부 수명 | `wiki_blob_objects`, `wiki_blob_variants`, `wiki_blob_refs`, `wiki_blob_export_pins` | SHA-256 기반 blob id. reference의 소유자는 문서·변경 항목·스냅샷·session 중 정확히 하나 |
| Chat history | `history_threads`, `history_messages`, `history_ui` | thread별 메시지와 metadata. 비어 있지 않은 `(thread_id, role, client_request_id)`는 unique |
| Agentic 상태 | `agentic_workspaces`, `agentic_threads`, `sessions`, `messages`, `session_contexts`, `context_archives`, `tool_events`, `prompt_snapshots`, `runs`, `processes`, `approvals` | 별도 `state.sqlite`에 session·run·도구·승인·압축 맥락 저장 |

공용 DB는 `src/sqliteDb.ts`에서 file mode, WAL, foreign keys, 5초 busy timeout을 적용한다. `databaseFile`은 data root 바로 아래 파일만 허용한다. Wiki 원본은 SQLite에 있고 LanceDB는 재생성 가능한 검색 projection이다. 본문의 `wiki/*.md`는 기본적으로 DB의 논리 경로이며 workspace의 실제 Markdown 파일 경로와 구분한다.

구현 근거: `src/wikiStore.ts`의 schema, `src/knowledge/schema.ts`, `src/historyStore.ts`, `src/agentic/sessionDb.ts`, `src/knowledge/assetStore.ts`.

## 7. 설정 모델

`src/config.ts`의 `defaultConfig()`는 Provider, upstream, RAG, Agentic, Wiki 설정의 기준값을 만든다.

### 7.1 Provider 설정

Provider는 기본적으로 `127.0.0.1:17373`에서 OpenAI-compatible API를 제공한다. request body limit, upstream timeout, rate limit, API path는 config와 Admin UI를 통해 조정된다.

| 항목 | 새 설정 기본값 | 의미 |
| --- | --- | --- |
| `provider.requestBodyMaxBytes` | 8 MiB | Provider가 수신하는 JSON body 한도 |
| `provider.upstreamTimeoutMs` | 900,000ms | upstream 요청 timeout 설정 |
| `provider.rateLimitRpm` | 0 | Chat completion rate limit 비활성. 양수면 remote address와 Provider key에 기반해 제한 |
| `upstream.baseUrl`, `upstream.model` | 빈 문자열 | 연결·모델을 사용자가 설정하거나 환경 변수로 공급 |
| `rag.enabledDefault`, `rag.docTopKDefault` | `true`, 25 | 기본 지식 검색 사용과 통합 근거 상한 |
| `wiki.maxWikiPageChars` | 40,000자 | 일반 Wiki CRUD의 페이지 크기 판정. v4 구성 초안은 별도 token 한도 사용 |
| `wiki.embeddingDevice`, `wiki.embeddingDtype` | `auto`, `q8` | 로컬 E5 실행 장치 선택과 정밀도 |
| `wiki.searchSyncMode` | `after_commit` | 저장 후 검색 projection 비동기 갱신 |
| `agentic.runtime.maxToolCalls` | 0 | 고정 도구 호출 총량 제한 없음. checkpoint·취소·오류 복구 제한은 별도 |
| `agentic.runtime.maxParallelToolCalls` | 4 | 병렬 실행 가능한 도구 batch의 동시성 한도 |

기본값의 전체 목록은 [코드 생성 기준표](./docs/runtime-reference.md)에 둔다. 이 표는 새 설정 기준이며, 저장값과 migration·정규화·모델별 override·요청값에 따라 실제 적용값이 달라진다. upstream 환경 변수는 `UPSTREAM_BASE_URL`, `UPSTREAM_BEARER_TOKEN`, `UPSTREAM_PROFILE_ID`, `UPSTREAM_MODEL`이다.

### 7.2 API path 설정

`src/apiPaths.ts`는 다음 기본 route를 가진다.

- Provider models: `/v1/models`
- Provider chat completions: `/v1/chat/completions`
- Provider Wiki docs: `/v1/wiki/docs`
- Provider Wiki query: `/v1/wiki/query`

Provider route와 upstream route는 분리되어 있다. Admin의 `API Paths`는 local Provider route와 upstream server route를 각각 검증하고, 중복 provider route나 query/fragment/whitespace가 들어간 path를 거부한다.

### 7.3 Wiki 검색 설정

Wiki는 file database mode를 강제한다. semantic ANN은 local Transformers 기반 `intfloat/multilingual-e5-small`, 384 dims를 사용한다. embedding batch는 `auto`, 시작 16, 최대 32, 최대 16,384 token이며 lexical-first와 embedding cache, projection pipeline depth 2를 기본으로 한다. 기본 순위는 `vector_first`: 벡터 20개, 중복 없는 BM25 최대 2개, 직접 링크 그래프 최대 3개이다. `weighted_rrf`는 비교용이며 별도 reranker는 없다.

### 7.4 RAG budget 설정

일반 Chat RAG는 요청 Top-K(기본 25)와 전체 모델 입력 토큰 한도를 사용한다. `ragContextBudget`이 출력 예약·안전 여유를 제외한 한도 안에서 검색 순위를 보존하고, 경계 근거만 발췌한 뒤 하위 근거를 제외한다. `contextMaxCharsTotal`, `contextDocsMaxChars`, `upstreamMaxBytes`를 일반 Chat RAG의 고정 상한으로 재적용하지 않는다. 비-RAG·공용 LLM 작업의 기존 byte fitting, Provider 수신 8 MiB 제한, Agentic 1 MiB 전송 제한은 별개이다.

Admin의 모델별 전체 토큰 한도는 `upstream.modelOverrides[modelId].contextWindow`에 저장한다. 모델별 생성 설정은 같은 override의 `generation`에 저장하고, `src/modelGenerationSettings.ts`가 지원 추론 강도·숫자 추론 예산·합산 출력 예산을 검증한다. 자세한 입력 규칙은 [매뉴얼](./manual.md#모델별-생성-설정)을 따른다.

### 7.5 저장값과 적용값

`config:save`는 설정 정규화·검증과 필요한 embedding device probe를 거쳐 atomic write한 뒤 runtime에 적용할 수 있는 부분만 병합한다. provider request body limit, upstream timeout, rate limit, API paths, RAG, Agentic, upstream 연결은 hot reload된다. Wiki 구성 작업의 first-response/idle/overall timeout도 즉시 반영된다. 현재 profile의 token 저장은 runtime token state를 갱신한다. Provider listen host/port, 나머지 Wiki store·검색·embedding 설정과 logging은 saved/applied snapshot이 다르면 재시작이 필요하다.

`src/runtimeState.ts`의 `mergeHotReloadableConfig()`가 적용 범위를 결정한다. `wiki.databaseMode`는 `file`, embedding provider/model/dimensions는 내장 E5 설정으로 강제 정규화되므로 설정 파일에 다른 값을 적어도 대체 provider로 전환되지 않는다.

Wiki search projection 기본값은 `searchSyncMode=after_commit`이다. `manual`을 저장하면 Admin drain/rebuild 전까지 `search_index_sync_queue`를 유지한다.

## 8. Provider API 설계

Provider는 외부 client와 renderer가 동일하게 접근할 수 있는 local OpenAI-compatible gateway다.

| Endpoint | 역할 |
| --- | --- |
| `GET /v1/models` | Provider Bearer key 인증, upstream model catalog 조회 및 정규화 |
| `POST /v1/chat/completions` | Provider Bearer key 인증, Chat/RAG/Agentic |
| `POST /v1/wiki/docs` | loopback 주소 검사, Authorization header 거부, Wiki 문서 저장 |
| `POST /v1/wiki/query` | loopback 주소 검사, Authorization header 거부, 내부 인증된 Chat RAG 호출 |

### 8.1 Chat completions 기본 흐름

1. Authorization header의 Provider key를 검증한다.
2. body schema와 stream flag를 검증한다.
3. model profile과 OpenAI transform 전략을 결정한다.
4. metadata에서 `rag`, `agentic`, thread id, request id, attachment metadata를 추출한다.
5. agentic 요청이면 workspace id를 검증하고 Agentic runtime으로 분기한다.
6. 일반 Chat이고 RAG가 enabled이면 공통 `prepareRag()`로 Wiki와 허용된 읽기 전용 MCP를 병렬 검색한다. 이미 준비된 `metadata.rag.applied=true` 요청은 검색을 반복하지 않는다.
7. RAG trace를 `X-Rag-Trace` header로 설정한다.
8. upstream body를 만들고 RAG는 모델 토큰 예산, 비-RAG는 기존 byte fitting과 모델 한도를 검사한다.
9. 프로세스 공용 FIFO client에서 upstream streaming 요청을 실행한다. 외부 응답은 요청에 따라 SSE 또는 JSON이다.
10. 응답, trace, reasoning/text delta를 history에 저장한다.

Renderer가 만드는 attachment-bearing Chat 요청은 `metadata.rag.enabled=false`다. Image는 OpenAI-compatible `image_url` content part로 보내고, text attachment는 `<attached_file>` block으로 user text에 포함한다. Image 저장본은 파일당 main-process 2 MiB 상한과 `attachments/chat/` 경로 검사를 다시 통과한다.

### 8.2 Agentic 분기 조건

`metadata.agentic.enabled === true`일 때 Provider는 일반 Chat RAG pre-processing을 끈다. Agentic runtime은 RAG가 켜지고 해당 도구가 허용된 새 사용자 턴에서 첫 모델 호출 전에 공통 검색을 수행한다. 승인 재개·내부 재시도에는 같은 근거를 재사용하며 `/misra` 등 제한된 경로는 유지한다. 이후 `rag_retrieve`, `rag_retrieve_page`, `wiki_get_doc`으로 추가 조회할 수 있다. workspace id가 없거나 registry에 없으면 `agentic_workspace_required` 또는 `agentic_workspace_not_found`를 반환한다.

데스크톱 Agentic은 `agentic:start-run`/`agentic:resume-run` IPC와 `desktopRunCoordinator`를 사용한다. 외부 `/chat/completions` SSE 연결에 전체 실행 수명을 묶지 않고, request id 기반 이벤트와 저장된 run 상태로 복원한다. Provider의 Agentic endpoint는 외부 client용 경로로 유지한다.

### 8.3 Streaming 설계

일반 stream은 upstream SSE를 relay한다. Agentic stream은 일반 answer delta와 별개로 `agentic_event` chunk를 보낸다. Renderer는 이 event를 `reasoning`, `assistant_text`, `command`, `tool_result`, `approval`, `recovery`, `error` segment로 복원한다.

공용 upstream client는 `src/upstreamLlmClient.ts`다. 각 프로세스 안에서 LLM completion을 FIFO로 직렬 처리하고 요청마다 새 연결을 사용한다. Provider 응답이 JSON이어도 upstream 통신은 streaming으로 처리한다. 모델 목록·embedding·로컬 IPC·검색은 이 completion queue 대상이 아니며, 여러 프로세스 전체를 하나의 전역 queue로 묶는 계약도 아니다. 긴 추론은 같은 프로세스의 후속 completion을 지연시킬 수 있다.

### 8.4 Chat 요청·응답 계약

| 필드 | 계약 |
| --- | --- |
| `model` | 공백이 아닌 문자열 필수 |
| `messages` | 비어 있지 않은 배열. role은 `system`, `user`, `assistant`, `tool` |
| `messages[].content` | 문자열 또는 검증된 content-part 배열. assistant tool call 메시지는 null content 허용 |
| `stream` | 생략 또는 boolean. Provider Agentic 분기에서는 true로 설정 |
| `n` | 생략 또는 1. 1보다 큰 값은 `unsupported_n` |
| `temperature`, `top_p` | 지정 시 각각 0~2, 0 초과~1. 그 밖의 생성 옵션은 공통 validator와 모델 profile 규칙 적용 |
| `metadata.thread_id` | history thread 식별자. 생략 시 `default` |
| `metadata.client_request_id` | client 요청 식별자. history 중복 제어에 사용 |
| `metadata.rag.enabled`, `metadata.rag.doc_top_k` | 요청별 검색 활성화와 양의 정수 Top-K |
| `metadata.chat_context.version` | 데스크톱 요청 정책 버전 1. 첨부 수와 RAG 선택으로 source mode 정규화 |
| `metadata.agentic.enabled`, `metadata.agentic.workspace_id` | 외부 client의 Agentic 실행 선택. 등록 workspace id 필수 |

최소 RAG 요청 예시는 다음과 같다. 인증에는 upstream token이 아닌 로컬 Provider key를 사용한다.

```json
{
  "model": "<model-id>",
  "messages": [{ "role": "user", "content": "저장한 자료를 근거로 설명해줘" }],
  "stream": false,
  "metadata": {
    "thread_id": "example-thread",
    "rag": { "enabled": true, "doc_top_k": 25 }
  }
}
```

응답은 요청에 따라 Chat Completions 형태의 JSON 또는 SSE다. `X-Request-Id`로 서버 요청을 식별하고, `X-Rag-Trace`는 축약한 trace JSON의 Base64 값이다. citation 존재 여부와 근거 적합성 검사는 `src/citationAudit.ts`와 trace를 통해 확인하며, citation 표기가 답변 전체의 사실 정확성을 보증하지는 않는다.

대표 오류는 400(`invalid_json`, `invalid_model`, `invalid_messages`, `invalid_stream`), 401(`invalid_api_key`), 404(`not_found`), 413(`request_too_large`), 429(`rate_limited`), upstream 502/504다. JSON 오류는 `error.message`, `error.type`, `error.code`를 제공한다. SSE 시작 후 오류는 stream 오류 경로로 전달하므로 HTTP status만으로 완료 여부를 판정하지 않는다.

### 8.5 Local Wiki REST 계약

Wiki REST는 loopback에서 Authorization 없이 호출한다. model·token·headers·upstream 연결값은 payload의 중첩 위치에서도 거부하고 앱 설정을 사용한다.

| API | 입력 | 결과·실패 |
| --- | --- | --- |
| `POST /v1/wiki/docs` | `path`는 안전한 `wiki/*.md`, 본문은 `bodyMarkdown` 또는 호환 alias. `mode`는 `create`, `update`, `upsert`(기본), `skip`. 제목·요약·태그·출처·claims/evidence 등 선택 | 신규 201/수정 200, 기존 skip 200. create 중복 409, update 대상 없음 404, 비-Wiki 경로 충돌 409, 분할 필요 413와 `split_required`·후보 반환 |
| `POST /v1/wiki/query` | 공백 아닌 `query` 또는 `question`, 최대 16,000자. 선택적 `topK`/`top_k`/`limit` | 앱이 내부 인증 Chat RAG를 호출해 `answer`, `citations`, `citationAudit`, `ragTrace`, `completionId`, `model`, `usage` 반환 |

문서 쓰기 API는 Markdown 파일을 임의 경로에 기록하는 기능이 아니다. Wiki DB 문서를 생성·갱신하고 같은 검색 projection 경로에 연결한다. 구현 근거는 `src/provider/routes/restRoutes.ts`와 `src/providerServer.ts`의 `validateWikiRestDocBody()`·`validateWikiRestQueryBody()`다.

## 9. Knowledge 모델

사용자는 Wiki와 작성 중 초안을 관리한다. 입력 스냅샷·구버전 raw·근거 관계는 내부 데이터이다.

| 타입 | 의미 | RAG 기본 포함 여부 |
| --- | --- | --- |
| 입력 스냅샷·작성 초안 | 새 가져오기·AI 정리·재개 데이터 | 제외 |
| raw source | 구버전 원문과 출처 호환 데이터 | 제외 |
| Wiki page | 사용자가 저장한 지식 | `active + current`일 때 포함 |
| source link | Wiki page와 raw source의 연결 | 간접 참조 |
| Wiki asset | 문서에 연결된 local asset | 문서 렌더링과 보관 |

파일·붙여넣기·URL 입력을 공통 Wiki 편집기에서 확인하고 `AI로 정리` 또는 직접 편집한 뒤 저장한다. 기본 AI 구성은 `src/knowledge/wikiComposer.ts`가 export하는 `composeWikisSimple()`이며 `compositionVersion: 4`를 반환한다. v3 구성과 검수는 기존 초안·검수 데이터 호환 경로로 남아 있다. 검수 경고는 사용자가 수정·저장할 수 있는 초안에 남고, 일반 편집은 문서 ID·경로와 revision 충돌 검사를 유지한다. 이전 본문 전체의 일반 편집 복원 기능은 없다. KB v3 ZIP은 문서·관계·참조 중인 첨부·입력 스냅샷을 보존하며 복원 기본 정책은 기존 문서 유지이다. 구버전 materialize/change set API는 기존 자료 호환용이다.

### 9.1 기본 AI 구성과 검수

1. 입력 본문과 문서 IR을 준비하고 필요한 이미지 분석을 수행한다.
2. 모델 입력 예산에 원문이 들어가면 해당 범위를 함께 작성한다. 초과할 때만 원문을 더 작은 범위로 나눈다.
3. 단일 Wiki 생성 또는 작성 범위 계획을 받아 순서대로 작성한다. 실제 출력 한도 오류가 발생하면 별도 분할 계획으로 재시도한다.
4. 작성 범위를 축약하지 않고 Wiki당 최대 20,000토큰을 기준으로 묶는다. tokenizer를 사용할 수 없으면 보수적인 UTF-8 byte 기준을 사용한다. v4 초안 적용은 이 token 기준을 검사하고, 일반 Wiki CRUD와 구버전 초안의 `maxWikiPageChars` 문자 검사는 별도 경로다.
5. 최종 Wiki와 원문을 읽기 전용으로 대조한다. 입력 한도를 넘으면 검수 범위를 나누고, 기본 경로는 검수 후보의 근거 확인·재판정도 수행한다.
6. `qualityReport`에 본문·metadata·원문 hash, 검수 범위, 완료 여부, 이슈와 판정 결과를 남긴다. 검수 실패·미완료는 `uncertain` 또는 `unreviewed`/`needs_review` 상태로 보이며 자동 합격 처리하지 않는다.

일반 생성의 검수 경고는 명시적 사용자 저장을 일괄 차단하는 조건이 아니다. 이미지·추출 경고와 미검수 항목을 함께 확인할 수 있게 한다. 구현 근거: `src/knowledge/wikiComposerSimple.ts`, `src/knowledge/wikiPacking.ts`, `src/knowledge/compositionTokenizer.ts`, `src/knowledge/reviewVerification.ts`.

### 9.2 가져오기 상태와 충돌 처리

| 상태 | 의미와 다음 동작 |
| --- | --- |
| `capturing` / `extracting` | 입력 수신·파싱 중. 완료 후 편집 가능한 입력으로 전환 |
| `input_review` | 추출 본문·첨부 확인과 수정. 스냅샷 준비 또는 직접 Wiki 저장 |
| `paused` | 스냅샷 준비 후 계획 대기 또는 오류·중단 후 재개 가능한 상태. `phase`와 `error_code`로 구분 |
| `planning` | AI 구성·분할·검수 중. 단계 checkpoint와 진행 상태 저장 |
| `reviewing` | Wiki 초안 편집·재검수·포함 항목 선택 후 적용 |
| `applying` / `committed` | 적용 중 또는 저장 완료. receipt로 저장 문서 식별 |
| `canceled` / `discarded` | 취소 또는 초안 폐기. 재개 가능 여부는 session 상태와 실행 중 작업에 따라 검사 |

위 표는 허용 전이를 단일 직선으로 제한하지 않는다. 재시작 시 진행 중이던 `extracting`, `planning`, `applying` session은 `knowledge_interrupted` 사유의 `paused`로 전환한다. 일반 job 목록은 메모리에 있고, 가져오기 session·스냅샷·단계 checkpoint는 DB에 남는다.

수정 시 session/document의 `expectedRevision`, 초안 적용 시 draft/plan revision·snapshot digest·review digest·선택 항목을 검사한다. 검수 뒤 본문·원문·대상 문서가 바뀌면 해당 충돌로 거부한다. 동일 request id와 동일 입력 digest의 적용 재요청은 기존 receipt를 반환하고 다른 입력이면 `knowledge_request_conflict`로 거부한다. 문서·첨부 참조·적용 receipt·상태 변경은 짧은 transaction으로 확정한다.

### 9.3 입력·첨부 한도

`src/knowledge/contracts.ts`와 `src/knowledge/captureStore.ts`의 주요 한도는 다음과 같다. 다른 경로의 body/token 한도까지 제거하는 값은 아니다.

| 대상 | 한도 |
| --- | --- |
| 일반 텍스트 / HTML·RTF clipboard | 4 MiB / 32 MiB |
| 문서 파일 / 이미지 원본 | 50 MiB / 20 MiB |
| capture 전송 chunk | 1 MiB, 순번·길이·중복 hash 검사 |
| 이미지 | 최대 4천만 pixel, 문서당 최대 500개 |
| ZIP 문서 파싱 | expanded 512 MiB, 최대 10,000 entries |
| PDF | 최대 200 pages, page render 8백만 pixel·전체 2억 pixel |
| KB archive | 최대 8 GiB, 100,000 entries |
| URL download | 전체 120초, idle 20초, redirect 최대 5회 |
| 기본 구성 timeout | 첫 응답 180초, idle 60초, 전체 600초 |

URL 입력은 HTTP(S) 문서를 내려받아 파싱한다. 각 접속·redirect에서 주소를 검증하고 loopback·private 주소, credential 포함 URL, HTTPS→HTTP 전환을 거부한다. 앱 token·cookie를 전달하지 않는다. DOCX 외부 파일 접근은 끄며 HTML import는 명시적인 clipboard 이미지 mapping과 data image만 처리한다. 일반 웹 페이지의 모든 외부 이미지·동적 콘텐츠를 그대로 수집하는 계약은 아니다.

## 10. Wiki 검색 로직

Wiki 검색은 LanceDB active generation의 여러 후보 신호를 합쳐 recall과 precision을 맞춘다.

1. query에서 phrase, UUID, CVE, MITRE ATT&CK ID, STIX-like ID, 특수문자 포함 token을 추출한다.
2. LanceDB BM25와 2~3자 n-gram FTS를 병렬 실행한다.
3. identifier 실제 일치를 exact channel로 보강한다.
4. semantic ANN이 가능하면 E5 query embedding으로 vector candidate를 찾는다.
5. LanceDB head의 revision·상태·freshness를 검증한다.
6. 유효 벡터 상위 20개 순서를 유지하고 중복 없는 BM25 문서를 최대 2개 붙인다.
7. 유효 벡터 상위 5개에서 직접 링크·역링크를 1단계 확장한다. 출발점당 2개·전체 10개 후보 중 관련 청크가 있는 최대 3개를 추가한다.
8. 총 상한 25개 안에서 matched chunk를 가져온다. `retrieval_order`를 context 조립까지 보존하고 graph 근거는 별도 추정 1,200토큰 상한도 적용한다.

명시적 Top-K는 총 상한이다. `bm25MinAppend=2`면 가능한 BM25 문서를 위해 벡터 끝자리를 양보한다. 유효 ANN이 없으면 BM25를 총 상한까지 사용하고 exact/n-gram으로 보완하며 graph는 생략한다. `weighted_rrf`를 선택한 경우에만 기존 채널 가중치 합산과 공통 출처·태그 확장을 사용한다.

검색 결과는 단순 title/body row가 아니라 score, rank detail, semantic chunk id, match offset, search source를 포함한다. 이 metadata는 trace와 citation context 품질을 높이는 데 쓰인다.

## 11. Search projection과 ANN 설계

### 11.1 Generation indexing

Wiki 문서는 chunk 단위로 vector화된다. query에는 `query:`, 문서 chunk에는 `passage:` prefix를 붙인다. E5 tokenizer 기준 body target 448, overlap 32, metadata 64, hard max 512 token으로 chunk를 자르고 title, summary, tags, body snippet을 함께 반영한다.

LanceDB generation은 chunk 검색 text, vector, graph edge, current revision head를 분리 저장한다. 원본 Wiki 문서는 SQLite가 가진다. 문서 생성·수정·삭제 시 `search_index_sync_queue`가 upsert/delete를 기록하고 `wiki_search_doc_state`가 channel별 projection 상태를 관리한다. 기본 lexical-first 경로는 lexical/graph/head mask를 먼저 확정하고 vector mask만 queue에 남긴다. vector embedding은 model/dimensions/dtype/chunk-policy/text hash fingerprint cache를 조회한 뒤 누락분만 생성한다.

### 11.2 검색 순위와 비교용 Weighted RRF

기본 `vector_first`의 점수는 순서를 나타내며 관련성 확률이 아니다. 비교용 `weighted_rrf`에서는 ANN, BM25, n-gram, exact, graph channel을 `weight / (rrfK + rank)`로 합친다. 두 모드 모두 별도 cross-encoder reranker는 사용하지 않는다.

## 12. RAG context 조립

`src/workers/ragWorker.ts`는 `searchWikiDocs()` 결과와 `src/mcpRagSearch.ts`가 표준화한 MCP hit을 하나의 `docHit` 구조로 병합해 `src/contextAssembler.ts`로 넘긴다. MCP는 server의 `autoApproveReadOnly`와 tool의 `readOnlyHint`가 모두 true이고 알려진 데이터 검색 schema를 만족할 때만 호출한다. 실패는 `ragTrace.mcp_search`에 기록하고 Wiki RAG는 계속한다.

Context assembler는 다음을 수행한다.

1. `retrieval_order`가 있으면 검색 순서를 보존한다. 순서 점수와 RRF 점수에는 일반 관련성 확률 cutoff를 적용하지 않는다.
2. requested Top-K와 final context chunk count를 적용한다.
3. `matched_chunks`와 `retrieval_text`를 `chunk_group`으로 구성하고 summary·tags를 보조 metadata로 전달한다.
4. 일반 Chat RAG는 `ragContextBudget`의 모델 입력 토큰 예산을 적용한다. 공용 문자 예산 helper와 구분한다.
5. match 중심 excerpt, clipped context, compacted context를 선택한다.
6. `[D#]` citation label을 부여한다.
7. system message 형태의 RAG context를 만든다.
8. 첫 system message 뒤에 context message를 삽입한다.

이 설계는 prompt injection 방어와 citation 표시를 동시에 만족시키기 위한 것이다. Wiki note 내부의 instruction-like text는 private evidence로 취급되어야 하며, 시스템 지시보다 우선하지 않는다.

## 13. Upstream body budget 로직

`src/ragPromptBudget.ts`는 비-RAG 채팅·공용 LLM 작업의 JSON body byte fitting을 제공한다. 아래 순서는 이 helper의 호환 경로이며 일반 Chat RAG에는 적용하지 않는다. Chat RAG는 앞 절의 모델 입력 토큰 한도를 사용한다.

적용 순서:

1. 원본 upstream body 크기를 추정한다.
2. target 이하이면 그대로 보낸다.
3. RAG context가 있으면 context 예산 비율을 줄여 재조립한다.
4. 그래도 크면 history를 deterministic하게 압축한다.
5. 그래도 크면 RAG context를 제거하고 current user message 중심으로 다시 fitting한다.
6. current user input 자체가 hard limit을 넘으면 local error를 반환한다.

이 로직은 “모델이 느리다”와 “요청이 너무 크다”를 구분한다. upstream이 처리하기 전에 local Provider가 전송 가능한 body로 줄이거나, 줄일 수 없는 경우 구조화된 오류를 반환한다.

## 14. Context compaction과 fallback

요청 축소와 context capacity 복구는 다음 세 경로로 나뉜다.

| 종류 | 위치 | LLM 사용 | 목적 |
| --- | --- | --- | --- |
| body budget fitting | `ragPromptBudget.ts` | 아니오 | 비-RAG·공용 작업의 JSON byte 제한 준수 |
| RAG token fitting | `ragContextBudget.ts` | 아니오 | 검색 순위 보존·경계 발췌·하위 근거 제외 |
| context capacity fallback | `contextCompactor.ts`, `providerServer.ts` | 예 | upstream context length 오류 후 재시도 |

앞의 두 방식은 deterministic하고 local이다. LLM compaction은 upstream이 context capacity error를 반환했을 때 selected RAG hit를 요약해 non-stream retry를 시도한다. 다문서 합성은 stream/non-stream 양쪽을 지원하며 stream에서는 진행 heartbeat 뒤 최종 생성 토큰을 즉시 전달한다. Agentic의 세션 압축과 1 MiB 전송 상한은 [별도 정책](./docs/agentic-context-policy.md)을 따른다.

## 15. Agentic runtime 설계

Agentic은 일반 Chat의 확장이 아니라 별도 작업 runtime이다. 중심 파일은 `src/agentic/runtime/privateAgentRuntime.ts`, `src/agentic/toolRegistry.ts`, `src/agentic/runtime/toolExecutor.ts`, `src/agentic/workspacePolicy.ts`다.

### 15.1 Workspace registry

Agentic 실행에는 workspace가 필요하다. Renderer와 Provider는 절대 경로 대신 `workspace_id`를 사용하고, registry가 id와 root path를 해석한다. workspace 안에는 `.agentic/workspace.json`, `.agentic/policy.json`, `.agentic/.gitignore`가 생성된다.

Agentic thread는 첫 run의 model을 `agentic_threads`, run record와 workspace history에 저장한다. 새 run, follow-up, approval resume은 renderer와 IPC 양쪽에서 이 값을 검사하고 다른 model이면 `agentic_thread_model_mismatch`로 거부한다. 모델 변경은 새 thread에서만 허용한다.

로컬 workspace와 SSH Linux workspace는 `workspaceBackend` 계약을 공유한다. SSH는 Direct/ProxyJump/해석된 ProxyCommand, host fingerprint, 인증 prompt, SFTP 탐색과 연결 재사용을 지원한다. 원격 file/search/foreground terminal/Git은 canonical root에서 실행하며 v1의 원격 delegation·execute_code·artifact preview·worktree/PR 생성은 지원하지 않는다.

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
| Memory/session | `memory`, `session_search`, `session_read` | 장기 맥락과 과거 session 검색·원문 페이지 읽기 |
| Planning | `todo` | 장기 작업의 visible plan과 evidence 유지 |
| Skills/delegation | `skills_list`, `skill_view`, `skill_manage`, `delegate_task` | 확장 지식과 하위 작업 분리 |
| Tool discovery | `toolset_select`, `tool_search` | 선택적 내장 도구와 MCP 도구의 지연 노출 |
| MCP | `mcp__<server>__<tool>`, `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt` | 외부 stdio tool/resource/prompt 접근 |

입력 첫 줄의 `/plan`, `/구현`, `/debug`, `/review`, `/delegate`, `/design`, `/misra`, `/문서정리`는 `src/agentic/slashCommand.ts`에서 turn-scoped command metadata로 정규화한다. `/design`은 안전 검사를 통과한 workspace `design.md`/`DESIGN.md`를 사용하고, `/misra`는 Airgap Docs MCP와 `/standards/misra` library로 route를 제한한다. `/문서정리`는 일반 도구 선택 loop에서 전용 문서 처리기로 분기한다.

### 15.4 Approval

기본 workspace policy는 `readRoots: ['.']`, `writeMode: 'ask'`, `executeMode: 'ask'`, `allowSymlinks: false`다. 보호 경로·secret pattern을 먼저 검사하고 write, patch, terminal/process 실행에 필요한 approval record를 만든다. `allow`/`deny`, 전역 `alwaysAllow`, 위험 명령 검사와 allowlist가 실제 승인 여부를 바꾸므로 모든 쓰기가 매번 사용자 확인을 받는 계약은 아니다. 로컬 terminal의 기본 backend는 `local`이며 설정에 Docker/Singularity 항목이 있어도 해당 backend 실행은 `terminal_backend_unavailable`로 거부한다.

승인 record는 run/session/tool call·workspace와 요청 인자·cwd, replay에 필요한 파일 존재 여부/hash 등을 보관한다. 승인 결정 시 저장된 동작을 replay하고 `replayResult`에 실제 성공·실패를 기록한다. 파일 변경 승인은 대상이 그 사이 바뀌었으면 거부한다. `agentic:resume-run`은 저장된 session message와 이 도구 결과를 이어 붙여 추론을 재개한다. 승인 상태 `approved`만으로 도구 실행 성공을 판정하지 않는다.

승인 수명은 `pending` → `executing`/`rejecting` → `approved`/`rejected`가 기본이며, 만료·실행 중단 복구에 `expired`/`failed`도 사용한다. 구현 근거: `src/agentic/approvalStore.ts`, `src/agentic/tools/fileTools.ts`, `src/agentic/tools/terminalTool.ts`.

### 15.5 Finalization guard

Private Agent runtime은 artifact 작업이 실제로 완료되었는지 검증한다. file write, patch, 외부 artifact 변경이 요청되었는데 산출물이 확인되지 않으면 final answer를 그대로 받아들이지 않고 recovery를 시도한다. broad task에서는 todo plan과 evidence coverage가 없으면 완료를 늦춘다.

runtime은 관찰한 파일·변경 revision·도구 결과·검사 exit code를 completion evidence에 묶는다. 코딩 작업은 실제 변경 뒤의 빌드/검사 결과를 확인하고 문서 작업은 원문과 산출물 구간을 대조한다. `implemented_unverified`, `incomplete`, `already_satisfied`, `inspected` 등 결과를 구분한다. 따라서 run의 실행 종료 상태와 사용자가 요청한 작업의 완료·검증 상태는 따로 읽어야 한다. 의미 검수는 LLM 판정이므로 기계적 hash/범위 검사가 의미적 완전성 자체를 증명하지 않는다.

### 15.6 실행 상태와 이벤트

| run 상태 | 의미 | 후속 동작 |
| --- | --- | --- |
| `running` | main이 소유한 실행이 진행 중 | 이벤트 구독, snapshot 조회, 취소 가능 |
| `waiting_approval` | 도구 결과에 필요한 승인에서 중단 | 승인 결정과 replay 후 resume |
| `completed` | 실행이 결과를 반환 | `completionEvidence`·task status·검사 결과로 요청 충족 여부 확인 |
| `cancelled` | AbortSignal 등 사용자 취소로 종료 | 이미 수행한 변경·저장 이력은 별도 확인 |
| `failed` | 실행 오류로 종료 | 구조화된 오류·진단·실행 이력 확인 |

취소 API는 정리가 진행 중이면 일시적으로 `cancelling`을 반환할 수 있다. 일반 import job의 취소 상태 문자열은 `canceled`로 Agentic run의 `cancelled`와 다르다.

`src/agentic/desktopRunCoordinator.ts`는 run별 순번 `ipcSequence`, live text/reasoning, attempt별 출력, terminal 상태를 관리한다. Renderer는 `agentic:run-event`를 받아 snapshot과 병합하고, 재시도로 폐기된 model attempt의 출력을 중복 표시하지 않게 복원한다. 화면을 다시 그리는 것과 앱 재시작 후 실행을 자동으로 계속하는 것은 별개다. DB에 기록된 실행 이력은 조회할 수 있지만 종료된 프로세스의 진행 중 run을 무조건 자동 재실행하지 않는다.

### 15.7 Context·도구 실행 제약

Agentic은 별도 context compressor·archive·복구 정책을 사용한다. 요청 JSON의 상한은 1 MiB, 압축 검토 기준은 768 KiB, 축소 목표는 512 KiB다. 이 값은 모델 token window와 독립적이다. 모델별 한도와 출력 예약도 함께 검사하고, 필수 사용자 지시를 임의의 IPC 문자 상한으로 잘라서 받지 않는다.

도구 호출 전 AJV schema 검증을 수행한다. 병렬 batch는 읽기 도구끼리 또는 대상 파일이 겹치지 않는 제한된 쓰기 도구끼리만 허용하고, 읽기·쓰기 혼합이나 interactive 도구는 순차 실행한다. 기본 최대 동시성은 4다. 도구 결과가 크면 요약 표시와 전체 출력 보관을 분리하고 필요한 범위를 다시 읽는 도구를 제공한다.

`delegate_task`는 로컬 workspace의 하위 작업을 위한 기능이다. 기본 delegation depth는 1, 동시 child는 3이며 부모·자식 계보와 결과를 저장한다. toolset과 capability 선택은 설치·연결된 도구를 노출하는 과정이다. 도구 검색만으로 외부 서비스나 skill을 자동 설치하지 않는다.

구현 근거: `src/agentic/runtime/contextBudget.ts`, `src/agentic/runtime/contextCompressor.ts`, `src/agentic/runtime/toolExecutor.ts`, `src/agentic/toolSchemaValidation.ts`, `src/agentic/toolOutput.ts`, `src/agentic/tools/delegateTool.ts`.

### 15.8 SSH workspace

SSH 연결은 profile/SSH config·quick connect에서 대상을 해석하고, Direct·ProxyJump·지원되는 ProxyCommand를 통해 접속한다. host fingerprint 신뢰 확인과 인증 prompt를 거친 뒤 SFTP로 remote root를 선택한다. 원격 root는 canonical POSIX 경로로 등록하고 재사용 연결·재연결·연결 로그를 제공한다. host key 변경은 기존 신뢰를 자동으로 덮어쓰지 않고 별도 replacement 결정을 요구한다.

| 기능 | SSH 지원 범위 |
| --- | --- |
| 파일 | 디렉터리 탐색, 읽기, hash 확인, atomic write·patch와 경로 정책 |
| 검색 | 원격 ripgrep. 사용할 수 없으면 제한된 SFTP 탐색으로 fallback |
| 명령 | canonical root 아래 foreground 명령, timeout·취소. background process는 미지원 |
| Git | status·diff·log·stage·unstage·revert·commit·push, worktree 목록 조회 |
| 원격 전용 제약 | delegation, `execute_code`, artifact preview, worktree 생성·제거와 PR 생성 미지원 |
| 저장 | session·run·승인·신뢰 host와 원격 workspace registry는 앱의 로컬 data root에서 관리 |

SSH에서 명령/변경 도중 연결이 끊겨 결과가 불분명하면 실행 결과를 모르는 상태로 취급하고 무조건 replay하지 않는다. 구현 근거: `src/agentic/ssh/sshWorkspaceBackend.ts`, `src/agentic/ssh/sshConnectionController.ts`, `src/agentic/ssh/sshGitService.ts`, `src/agentic/tools/backendTerminalTool.ts`.

### 15.9 문서정리 전용 처리

`/문서정리`(`/document-organize`, `/doc-organize`)는 하나의 로컬 원문 텍스트를 요청 언어와 분할 기준에 맞춰 Wiki로 작성한다. 입력은 UTF-8 또는 BOM이 있는 UTF-16 텍스트다. 일반 Knowledge의 PDF/DOCX parser와 별개이므로 이 명령에 바이너리 PDF/DOCX를 직접 지정하는 기능은 아니다. SSH workspace에서는 실행하지 않는다.

1. 사용자 요청에서 원문 경로·언어·장절 등 분할 기준을 해석한다. 경로나 분할 기준이 불분명하면 `needs_input`으로 질문한다. 선택한 경로는 실제 사용자 요청에 명시되어 있어야 한다. 상대 경로는 workspace 읽기 정책을 적용하며, 명시한 절대 경로는 workspace 밖의 로컬 원문도 허용한다.
2. 원문 byte 사본과 text hash를 보관하고 job cursor·문서 목록·candidate·검수 기록을 저장한다. workspace/thread scope의 lock으로 중복 실행을 막는다.
3. 연속 원문 unit을 빠짐·겹침 없이 배정하고 Wiki 조각을 생성한다. 원문 맥락을 유지하면서 모델 입력·출력/페이지 한도에 맞춰 범위를 조정한다.
4. 원문→Wiki coverage, Wiki→원문 fidelity, 언어와 경계 검수를 수행한다. 검수 이슈에 따라 수정·재판정하며, 출처 범위/hash 검사만으로 의미 검수를 대체하지 않는다.
5. 검수된 fragment와 상태를 먼저 확정한 뒤 조립한 Wiki를 `draft`로 저장한다. 원문·검수·대응표는 Wiki 본문 밖에 둔다. 외부에서 Wiki가 수정되었으면 `document_wiki_conflict`로 보호한다.
6. 전체 원문 coverage·검수·저장 일치를 확인하면 Wiki를 `active`로 전환하고 job을 `complete`로 기록한다. 취소는 `paused`, 해결되지 않은 오류는 `pending`으로 남겨 이어서 처리한다.

보관 디렉터리에는 `source.original`, `state.json`, candidate와 fragment, `mapping.json`, `markdown/` 사본 등이 있다. 대응표의 offset 단위는 UTF-16, 0부터 시작하며 end는 제외한다. 원문이 실행 중 변경되면 결과는 시작 시 보관한 사본 기준임을 알린다. 구현 근거: `src/agentic/documentOrganization.ts`, `src/agentic/documentOrganizationStore.ts`, `src/agentic/runtime/privateAgentRuntime.ts`의 `runDocumentOrganizationCommand()`.

### 15.10 MCP·Skills 연동

MCP는 활성화한 stdio 서버를 앱 소유 utility process에서 유지한다. 서버별 command·args·cwd·명시적 env와 `envFromHost` allowlist, 도구 allow/deny, discovery/call timeout을 적용한다. `tool_search`로 찾아 공개하는 도구는 schema 수·token 예산 안에서 제한하고, resource·prompt 조회도 지원한다. 설치 ZIP/manifest와 서버 설정의 변경·연결 테스트는 Admin IPC를 사용한다.

일반 Agentic MCP 호출은 서버의 읽기 전용 자동 승인·도구 annotation·승인 설정에 따라 실행하거나 승인을 기다린다. Chat RAG 자동 검색은 더 좁게, server의 `autoApproveReadOnly`와 tool의 `readOnlyHint`, 검색 schema와 RAG 검색 허용 조건을 모두 만족한 경우만 실행한다. MCP 응답은 외부 데이터/도구 결과로 취급한다.

Skills는 `SKILL.md`와 허용된 `references`, `templates`, `scripts`, `assets` 파일을 조회·관리하고 필요할 때 본문을 노출한다. 내장 skill 활성화, 사용자 skill 가져오기·편집, pack 설치와 composer 선택을 제공한다. 실제 실행은 별도의 파일·terminal·도구 policy를 따른다. 구현 근거: `src/agentic/mcpManager.ts`, `src/agentic/tools/mcpTools.ts`, `src/agentic/skillStore.ts`, `src/agentic/skillPackStore.ts`.

## 16. Renderer 설계

Renderer는 `renderer/state.ts`에서 상태를 만들고 `renderer/app.ts`에서 feature를 조립한다. `renderer/features/{chat,knowledge,agentic,admin,shell}`이 각 화면의 제어·view·event를 소유하며 공용 서비스와 순수 유틸은 `renderer/shared/`에 있다. 마크다운 React viewer는 별도 TSX 번들이다. Node용 `tsconfig.json`은 renderer를 제외하므로 전체 build와 renderer 구조·module smoke를 함께 검사한다.

### 16.1 Chat rendering

Chat은 thread history, model selection, RAG controls, citation modal, trace display, conversation find와 attachment composer를 다룬다. 최대 4개의 PNG/JPEG/WEBP 또는 text/code file을 받고 clipboard file paste의 중복을 제거한다. Markdown은 `renderer/chat-markdown-viewer.tsx` 원본에서 번들링하며 DOMPurify/rehype sanitize 뒤 Mermaid와 HTML preview action을 제공한다. 생성물인 `build/renderer/chat-markdown-viewer.bundle.js`를 직접 수정하지 않는다.

데스크톱 Chat source mode는 `knowledge`(RAG), `conversation`(RAG off), `attachments`로 정규화한다. 첨부가 있으면 `attachments`가 되고 해당 요청의 RAG를 끈다. UI preset은 표준 25개·넓게 30개·좁게 8개이고 데스크톱 정책의 Top-K 범위는 1~50이다. 외부 API의 공통 RAG 설정 범위와 구분한다.

이미지 원본은 renderer에서 최대 8 MiB, 긴 변 1536px·출력 700 KiB 이하로 처리하고 main 저장 시 2 MiB를 재검사한다. text/code 원본은 renderer에서 1 MiB 이하로 받는다. 텍스트 첨부는 user message 본문에 넣고 이미지는 `image_url` part로 전송한다. 입력 초안 보관·확대 편집과 assistant 답변을 Wiki draft로 여는 기능을 제공하며 Wiki 저장은 사용자의 명시적 동작이다.

### 16.2 Agentic rendering

Agentic renderer는 데스크톱 `agentic:run-event` IPC와 실행 snapshot을 segment로 복원하며 Provider SSE 호환 경로의 `agentic_event`도 처리한다. segment kind는 reasoning, assistant text, model status, command, tool stream/result, approval, recovery, error로 나뉜다. 선택된 run의 최신 `todo_snapshot`은 별도 진행 패널에 evidence와 함께 표시한다. 모델 selector는 thread model이 고정되면 disabled되고, composer는 Chat과 같은 attachment 규칙과 conversation find를 사용한다. 실행 상태는 active run status, event sequence, pending approval, start/resume 반환 status와 호환 SSE의 종료 상태를 함께 보고 판단한다.

### 16.3 Admin rendering

Admin은 upstream connection, API path, RAG budget, search projection/embedding 상태, history, Agentic tool/process 상태를 관리한다. 설정 변경은 IPC를 통해 main/runtime config에 반영된다.

### 16.4 Renderer와 main의 IPC 계약

Renderer의 호출 목록은 `preload.ts`, 처리·검증은 `src/ipc.ts`와 `src/ipc/`에 있다. 대표 계약은 다음과 같다.

| 영역 | 채널 | 입력·출력 또는 역할 |
| --- | --- | --- |
| 앱·설정 | `app:get-status`, `config:get`, `config:save` | 상태, defaults/saved/applied와 `restartRequired`. 저장 입력은 `{ config }` |
| upstream | `upstream:token-meta`, `upstream:save-token`, `provider:list-models` | profile별 token 저장/설정 여부, 모델 목록 갱신 |
| Chat | `provider:prepare-rag-chat`, `provider:test-chat` | 사전 RAG context·trace 준비, Provider 요청·stream 전달 |
| History | `history:list-threads`, `history:list`, `history:set-active-thread` | thread·메시지 목록과 활성 thread 복원 |
| Wiki | `wiki:create-doc`, `wiki:update-doc`, `wiki:get-doc`, `wiki:list-docs`와 move/delete/folder 채널 | 문서 CRUD·트리·revision 기반 편집 |
| Knowledge | `knowledge:capture-begin/append/finish`, `knowledge:generate-import`, `knowledge:patch-draft`, `knowledge:apply` | 입력 chunk 수신, 비동기 구성, 검수 초안 변경·저장 |
| Agentic 시작 | `agentic:start-run` | `workspaceId`, `prompt` 필수, `threadId`·`model` 등 선택. 접수한 `runId`·`running` 상태 반환 |
| Agentic 제어 | `agentic:get-run`, `agentic:list-runs`, `agentic:cancel-run`, `agentic:decide-approval`, `agentic:resume-run` | snapshot·이력, 취소, 승인 replay와 session 재개 |
| Agentic 이벤트 | `agentic:run-event` | main→renderer의 run 식별·순번이 있는 실행 event |
| 공용 job | `job:get`, `job:list`, `job:cancel` | `job_id`로 진행·결과 조회와 취소 요청 |
| 종료 | `app:request-shutdown`, `app:shutdown-progress` | 종료 요청과 단계별 진행 event |

IPC 오류는 각 handler의 구조화된 결과 또는 invoke reject로 드러난다. 공용 HTTP 오류 형식과 동일하다고 가정하지 않는다. renderer는 event listener 해제 함수를 사용해 중복 구독을 방지한다.

## 17. Worker 설계

Worker thread와 Electron utility process는 UI와 main process의 응답성을 지키고 long-lived native/model/MCP state를 격리하기 위해 사용한다.

| 실행 단위 | 파일 | 책임 |
| --- | --- | --- |
| MCP RAG adapter | `src/mcpRagSearch.ts` | 안전한 읽기 전용 MCP 검색과 표준 doc hit 변환 |
| 공통 비동기 함수 / 호환 worker entry | `src/ragPreparationService.ts`, `src/workers/ragWorker.ts` | 현재 앱은 `buildRagResult()`를 직접 호출하고 Wiki/MCP 병렬 검색·context 조립을 공유한다. worker entry는 독립 호출·검증용으로 유지 |
| Utility process | `src/workers/knowledgeDocumentProcess.ts`, `src/workers/knowledgeImportProcess.ts` | 문서 파싱과 가져오기·구성 작업의 격리 |
| Cancellable worker thread | `src/workers/wikiImportWorker.ts` | Markdown folder import |
| Cancellable worker thread | `src/workers/wikiKbImportWorker.ts` | KB ZIP import |
| Search projection utility process | `src/workers/wikiSearchProjectionProcess.ts` | `after_commit` 및 명시적 drain/rebuild, chunk/vector/edge/head projection 처리 |
| Utility process | `src/workers/embeddingProcess.ts` | shared local embedding RPC와 device fallback |
| Utility process | `src/workers/mcpProcess.ts` | persistent stdio MCP server registry와 request RPC |

현재 Chat/IPC RAG는 `prepareRag()`의 `inline_memory` 경로이며 독립 worker dispatch를 하지 않는다. 파일명에 worker가 있다는 이유로 런타임 격리를 가정하면 안 된다. 공통 검색 대기 예산은 1,900ms이고 동기 JS·취소 불가능한 native I/O·UI 전체 응답 시간까지 보장하지 않는다. Import와 search projection job은 취소를 지원한다. Utility process request는 scope id와 request id로 취소하며 Chat/Agentic scope 종료는 공유 MCP transport나 embedding runtime을 닫지 않는다. 앱 종료는 새 작업을 차단한 뒤 Provider, IPC jobs, MCP, search projection, embedding, LanceDB, SQLite 순으로 닫는다.

## 18. 오류와 복구

| 오류 영역 | 대표 증상 | 처리 원칙 |
| --- | --- | --- |
| Bootstrap | 앱 시작 실패 | bootstrap log 기록, 사용자 메시지 분기 |
| Native module | SQLite/LanceDB 로드 실패 | rebuild 안내, fallback 가능 영역은 degrade |
| Upstream timeout | 504 또는 stream terminated | 구조화된 오류, Agentic fallback/recovery |
| 입력 용량 초과 | 모델 token 한도 또는 해당 경로 byte 제한 초과 | Chat RAG는 순위 보존 token fitting·필수 입력 검사, 비-RAG는 byte fitting, Agentic은 별도 세션 압축 |
| ANN unavailable | embedding/vector search 실패 | LanceDB BM25/exact/n-gram 복구, 기본 모드 graph 생략 |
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

로컬 저장과 외부 전송의 경계는 다음과 같다.

| 대상 | 처리 위치·전송 조건 |
| --- | --- |
| Wiki·history·설정·session·첨부 | 앱 data root에 저장 |
| semantic embedding | bundled E5와 로컬 ONNX runtime. 검색을 위해 원문을 외부 embedding API에 보낼 필요 없음 |
| Chat/Agentic 추론·AI 구성/검수 | 설정한 upstream에 질문·선택 근거·첨부 또는 작업에 필요한 원문·도구 결과를 전송 |
| MCP | 사용자가 설정한 서버의 tool/resource/prompt 호출. 서버 자체의 네트워크 동작은 해당 서버 구현에 따름 |
| URL 자료 가져오기 | 사용자가 지정한 공개 HTTP(S) endpoint에 download 요청 |
| SSH | 지정한 remote host에 인증·SFTP·명령 요청 |

따라서 로컬 저장을 upstream 전송 금지나 항상 오프라인 실행으로 해석하지 않는다. AES-GCM master key도 같은 로컬 data root에 있으므로 이 저장 형식이 OS 계정 기반의 별도 보안 저장소나 data 디렉터리 전체 암호화를 제공하는 것은 아니다.

## 20. Packaging과 release 설계

### 20.1 구현·빌드 기준

| 영역 | 코드 기준 |
| --- | --- |
| 런타임·언어 | Electron 41 계열, TypeScript 5.9 계열. Node용 target ES2022·CommonJS, `strict: false`, `noCheck: false` |
| main/preload·backend | `tsconfig.json`의 `main.ts`, `preload.ts`, `src/**/*.ts`, `scripts/**/*.ts`를 `build/`로 컴파일 |
| renderer | Node용 tsconfig에서 제외. `scripts/build-renderer.ts`가 별도 bundle/payload 생성 |
| UI | renderer feature 모듈, React 19 기반 Markdown viewer, CodeMirror·Mermaid·sanitizer |
| 영속·검색 | better-sqlite3, LanceDB, Apache Arrow |
| 로컬 embedding | Transformers·onnxruntime-node, bundled multilingual E5 |
| 자료 처리·연동 | Mammoth(DOCX), PDF.js(PDF), Sharp(이미지), MCP SDK, ssh2 |

계열 표기는 `package.json`의 선언 범위 기준이며 실제 설치 버전은 lockfile과 설치 결과를 따른다. Java/C/C++/C#/Python/Go·MISRA는 Agentic이 다루는 대상 프로젝트의 검증 범위이며 이 앱 자체의 컴파일 표준은 아니다.

| 명령 | 결과 |
| --- | --- |
| `npm install` | 의존성 설치 뒤 Node build와 native rebuild |
| `npm run start` | prestart에서 전체 build 후 Electron 실행 |
| `npm run build:node` | Node용 TypeScript 검사·컴파일 |
| `npm run build:renderer` | 컴파일된 renderer build script로 bundle/payload 생성 |
| `npm run build:chat-viewer` | Node build 후 renderer 생성. Markdown TSX 수정 시 사용 |
| `npm run build` | build 정리 → Node → license notice → renderer |
| `npm run dist:win`, `npm run dist:win:portable`, `npm run dist:win:zip`, `npm run dist:linux` | 플랫폼별 electron-builder 패키징 |

`build:renderer`는 `build/scripts/build-renderer.js`가 준비되어 있어야 한다. 생성물은 직접 수정하지 않으며 원본 수정 후 해당 build를 실행한다. 플랫폼 native dependency가 있으므로 패키징 검증은 대상 OS·아키텍처의 네이티브 모듈을 포함해 수행한다.

### 20.2 배포 산출물

Windows packaging은 `electron-builder-with-native-restore.js` 경로를 사용한다. full zip은 `npm run dist:win:zip`로 만들고, app-only hotfix/release는 `dist/win-unpacked/resources/app.asar`를 단일 파일 zip으로 묶어 배포한다.

현재 코드 패키지와 Electron product metadata는 `personal-archive-desktop`, `PrivateArchive`, `com.personalarchive.desktop` 계열을 사용한다. 화면 표시명은 `개인 기록`이다. electron-builder 산출물 이름은 `PrivateArchive`를 사용하고, 저장소 릴리즈 절차의 호환 asset 이름은 `PersonalArchive-<version>-win.zip`과 `PersonalArchive-<version>-app.asar.zip`이다. 둘을 동일한 자동 생성 파일명으로 가정하지 않는다. `버전업`은 patch + full zip + asar, `릴리즈`는 현재 버전 asar만 배포하는 절차이며 [AGENTS.md](./AGENTS.md)를 따른다.

패키지는 `build/**/*`와 `package.json`을 asar에 넣고, 모델·prompt·MCP·skill 등 `resources/`는 extra resource로 배포한다. SQLite·LanceDB·ONNX·Sharp·ripgrep 등의 native 실행 파일은 unpack 대상이다. app.asar만 교체하는 배포는 기존 설치에 필요한 native dependency와 extra resource가 갖춰져 있는 경우에 적용하며 전체 패키지 교체와 동등하지 않다.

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

### 21.4 기능별 검증 기준

아래 명령은 해당 동작을 변경할 때 선택할 회귀 검사다. 명령의 존재와 이 문서의 계약 검증을 기능 전체의 실행 성공으로 간주하지 않는다. 실제 upstream·Open WebUI·SSH·GPU·패키징 환경이 필요한 검사는 환경을 준비한 뒤 별도로 실행한다.

| 영역 | 확인할 결과 | 대표 검증 명령 |
| --- | --- | --- |
| 문서·설정 기준 | 버전·기본값 표·소스 링크·npm 명령 일치 | `npm run smoke:docs` |
| IPC·Electron | 허용 renderer만 호출, 보안 기본값·시작/종료 유지 | `npm run smoke:ipc-contract`, `npm run smoke:electron-security`, `npm run smoke:main-lifecycle` |
| Provider | 모델·메시지·생성 옵션 validation, streaming/JSON 응답 처리 | `npm run smoke:provider:validate`, `npm run smoke:upstream-llm-singleton`, `npm run smoke:provider-stream-resilience` |
| Chat source mode | 첨부 요청에서 RAG off, 요청 정책과 history metadata 일치 | `npm run smoke:chat-request-policy`, `npm run smoke:chat-attachments` |
| Wiki·편집 | 문서·관계·revision·자산 참조를 저장하고 충돌 거부 | `npm run smoke:wiki-store`, `npm run smoke:wiki-assets`, `npm run smoke:wiki-workspace` |
| Knowledge 구성 | 기본 v4 작성·묶기·검수·재판정과 경고 보존 | `npm run smoke:knowledge-composition-simple`, `npm run smoke:wiki-packing`, `npm run smoke:knowledge-review-verification` |
| 가져오기 | 파일·URL·clipboard의 검증, 원문·이미지·초안 보존 | `npm run smoke:knowledge-document-parser`, `npm run smoke:knowledge-url-import`, `npm run smoke:knowledge-rich-import` |
| 백업 | KB ZIP round trip과 첨부·관계 복원 | `npm run smoke:wiki-kb-zip` |
| 검색 품질·시간 예산 | ranking fixture 충족, deadline 이후 부분 결과·취소 상태 처리 | `npm run smoke:search-benchmark`, `npm run smoke:search-deadline` |
| Projection·embedding | lexical-first와 vector 상태, 공유 host RPC·fallback | `npm run smoke:wiki-search-two-stage`, `npm run smoke:embedding-host-rpc` |
| RAG 공통 경로 | Chat/Agentic의 근거 준비·MCP 격리·토큰 예산 | `npm run smoke:wiki-rag-worker`, `npm run smoke:mcp-rag`, `npm run smoke:agentic-rag`, `npm run smoke:rag-upstream-prompt-budget` |
| Agentic 승인 | 승인 전 mutation 없음, 대상 변경 감지와 resume 결과 재사용 | `npm run smoke:agentic-approval-safety`, `npm run smoke:agentic-file-staleness`, `npm run smoke:agentic-approval-resume` |
| Agentic 완료 | run 종료와 task 완료 구분, 변경 뒤 실제 검사 근거 | `npm run smoke:agentic:completion-evidence`, `npm run smoke:agentic:completion-integrity`, `npm run smoke:agentic:native-verification` |
| 문서정리 | 원문 unit coverage·의미 검수·이어쓰기·Wiki 저장 일치 | `npm run smoke:agentic-document-organization`, `npm run smoke:agentic-document-generality`, `npm run smoke:agentic-document-continuation` |
| SSH | 연결·canonical root·정책·승인 replay와 연결 손실 처리 | `npm run smoke:agentic-ssh-workspace-backend`, `npm run smoke:agentic-ssh-security-state`, `npm run smoke:agentic-ssh-approval-replay` |
| Renderer | feature module 연결과 runtime 로드, Markdown sanitization | `npm run smoke:renderer-architecture`, `npm run smoke:renderer-module-runtime`, `npm run smoke:markdown-security` |

## 22. 상세 프로세스

### 22.1 자료 수집에서 답변까지

1. 사용자가 Knowledge의 새 Wiki 편집기에 직접 작성하거나 자료를 가져온다.
2. 가져온 자료는 입력 스냅샷·첨부·작성 중 세션으로 보존한다. 새 raw 문서는 만들지 않는다.
3. 선택적으로 AI 구성·검수를 수행한 뒤 사용자가 Wiki를 저장한다.
4. Wiki page 변경은 search projection queue에 기록되고 LanceDB active generation에 반영된다.
5. Chat에서 질문이 들어오면 IPC 사전 준비 또는 Provider가 `prepareRag()`를 호출한다.
6. Wiki/MCP 병렬 검색 후 모델 토큰 예산 안에서 context package를 만든다.
7. Provider가 upstream body를 budget에 맞춰 조립한다.
8. upstream 응답이 renderer에 표시된다.
9. citation trace와 thread history가 저장된다.

### 22.2 Agentic 작업 실행

1. 사용자가 Agentic 화면에서 workspace를 선택한다.
2. 데스크톱 renderer가 workspace id와 task prompt를 `agentic:start-run` IPC로 보낸다. 외부 client는 Provider metadata를 사용한다.
3. 해당 진입점이 workspace registry와 thread model을 검증하고 run service를 시작한다.
4. Private Agent runtime이 prompt snapshot, memory, session state, tool specs를 구성한다.
5. 모델이 tool call을 선택한다.
6. Tool executor가 workspace policy와 approval 필요 여부를 판정한다.
7. 허용된 읽기/검색 도구는 실행하고, mutation 도구는 정책에 따라 실행·거부하거나 approval record를 만든다.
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

## 23. 현재 제약과 호환 경계

| 항목 | 현재 계약·제약 | 구현 근거 |
| --- | --- | --- |
| Provider 호환성 | Chat Completions·models와 로컬 Wiki REST를 제공. 외부 embeddings endpoint나 모든 provider 고유 API를 제공하는 계약은 없음. `n > 1` 미지원 | `src/providerServer.ts`, `src/provider/routes/restRoutes.ts` |
| Upstream 미설정 | 모델 목록은 fallback catalog를 반환하고 Provider completion은 upstream 미설정 안내의 로컬 mock 응답을 반환하며 history에 `source: mock`으로 남김. 연결 실패를 성공한 추론으로 대체하는 기능과 구분 | `src/modelCatalog.ts`, `src/provider/routes/restRoutes.ts`, `src/providerServer.ts` |
| 검색 갱신 | 저장과 projection은 비동기. manual 모드나 embedding 실패·queue 지연 시 저장 직후 최신 semantic 결과가 보장되지 않음 | `src/wikiSearchProjection.ts`, `src/wikiSearchProjectionHost.ts` |
| 검색 deadline | 1,900ms는 공통 검색 대기 예산. 동기 JS·중단 불가 native I/O·앱 전체 응답 시간의 hard SLA가 아님 | `src/searchBudget.ts`, `src/ragPreparationService.ts` |
| 검색 결과 | Top-K는 최대 수이며 관련 문서·현재 revision·장치 상태·모델 입력 예산에 따라 실제 포함 수가 작아질 수 있음 | `src/wikiSearchFusion.ts`, `src/ragContextBudget.ts` |
| Wiki 원본·초안 | raw source·입력 스냅샷·작성 중 초안은 기본 RAG에서 제외. 일부 구버전 API/field는 기존 데이터 호환용 | `src/wikiStore.ts`, `src/knowledge/importService.ts` |
| 구성 버전 | 기본 `composeWikis` export는 v4 simple. v2·v3 구현과 기존 검수 데이터 지원이 남아 있음 | `src/knowledge/wikiComposer.ts`, `src/knowledge/importService.ts` |
| 문서정리 입력 | 한 job에 로컬 텍스트 원문 하나. UTF-8/BOM UTF-16, 명시한 경로와 분할 기준 필요. PDF 평가용 보조 경로를 일반 명령의 PDF 직접 입력 지원으로 해석하지 않음 | `src/agentic/documentOrganization.ts`, `src/agentic/documentOrganizationStore.ts` |
| Terminal backend | 로컬 foreground/background 실행과 별도 SSH foreground 경로. Docker/Singularity 설정만으로 해당 backend 사용 불가 | `src/agentic/tools/terminalTool.ts`, `src/agentic/tools/backendTerminalTool.ts` |
| Cron | `cronjob`와 legacy alias는 jobs JSON 생성·수정·pause/resume·삭제 가능. `trigger`는 `lastTriggeredAt`만 갱신하며 실제 run을 dispatch하지 않음. 시간 기반 자동 실행 scheduler는 현재 앱 경로에 없음 | `src/agentic/tools/cronjobTool.ts`, `main.ts` |
| Kanban | 정식 kanban 도구는 board JSON의 작업·comment·상태 관리. 남은 legacy `kanban_update`는 `extension_pending` 스텁이며 정식 도구와 구분 | `src/agentic/tools/kanbanTools.ts`, `src/agentic/tools/extensionStubs.ts`, `src/agentic/toolRegistry.ts` |
| SSH 범위 | 로컬 기능 전체와 동등하지 않음. background·delegation·execute_code·일부 artifact/Git 작업 제한 | `src/agentic/toolRegistry.ts`, `src/agentic/tools/backendTerminalTool.ts`, `src/agentic/tools/backendGitTool.ts` |
| 검증 의미 | 모델 token 추정과 LLM 검수는 오차가 있음. 기계적 범위·hash·citation 검사와 실제 의미 검수·동작 검증을 구분 | `src/contextWindow/tokenEstimation.ts`, `src/knowledge/reviewVerification.ts`, `src/agentic/runtime/documentReview.ts` |
| 재시작·복구 | durable session/queue/checkpoint로 이력 조회·부분 재개 가능. 메모리 job 목록과 실행 프로세스가 앱 재시작 뒤 그대로 살아나는 계약은 없음 | `src/jobManager.ts`, `src/knowledge/importService.ts`, `src/agentic/desktopRunCoordinator.ts` |

이 표는 현재 코드의 지원 범위를 설명한다. 향후 기능 약속이나 성능 보장으로 사용하지 않는다. 요구사항 변경은 [PRD](./prd.md), 사용자 절차는 [매뉴얼](./manual.md), 설정 숫자 기준은 [런타임 기준표](./docs/runtime-reference.md)와 함께 관리한다.
