# 개인 기록 (Private Archive) 기술 사양

이 문서는 `personal-archive-desktop` `0.8.11` 코드베이스의 현재 구현 사양서이다. 기능별 입력과 결과, 실행 경로, 저장 구조, 외부 연동 계약, 실패 처리와 검증 기준을 정의한다.

- 제품명: `개인 기록`
- 영문 보조명: `Private Archive`
- 코드 패키지: `personal-archive-desktop`
- 패키징 이름: `PrivateArchive`
- 문서 기준일: `2026-12-13` (Asia/Seoul)
- 코드 기준: `main.ts`, `preload.ts`, `renderer/`, `src/`, `resources/prompts/`, `scripts/`
- 관련 문서: [README](./README.md), [제품 요구사항](./prd.md), [RAG 설계 문서](./rag.md), [사용자 매뉴얼](./manual.md)
- 생성 산출물 제외: `build/`, `dist/`, `output/`, `node_modules/`
- 설정·API 기본값: [코드 생성 기준표](./docs/runtime-reference.md). 과거 계획과 현행 설명의 구분은 [문서 목록](./docs/README.md)을 따른다.

## 1. 제품 정의

개인 기록은 개인 자료를 로컬 데스크톱에 보관하고, 검토된 Wiki 지식을 근거로 LLM 답변을 생성하며, 필요할 때 workspace 단위 Agentic 작업을 실행하는 Electron 애플리케이션이다.

제품의 핵심은 세 가지 분리다.

1. **원본과 근거의 분리**: raw source는 미검토 원본이고, Chat RAG와 Agentic RAG는 기본적으로 `active + current` Wiki page만 근거로 사용한다.
2. **앱 데이터와 upstream 추론의 분리**. 자료, 설정, Chat history, vector index는 앱의 `data/`에 저장한다. Agentic 기록은 선택한 workspace에 저장하고 upstream 모델 서버는 추론을 맡는다.
3. **대화와 작업의 분리**: Chat은 citation 기반 대화, Agentic은 workspace와 approval policy가 있는 실행 작업을 담당한다.

### 1.1 구현된 기능 범위

| 기능 | 입력과 처리 | 사용자에게 남는 결과 | 구현 근거 |
| --- | --- | --- | --- |
| Chat | 모델·질문·대화 이력과 선택적 RAG/첨부로 요청 | 응답, reasoning, thread history, citation·trace | `renderer/features/chat/`, `src/chatService.ts`, `src/historyStore.ts` |
| Agentic 변경 | 작업 공간 ID와 참조, 커밋 ID, 파일 경로로 이력과 변경 조회 | 커밋 그래프, 파일 비교, 스테이징·커밋 및 원격 동기화 결과 | `renderer/features/agentic/git-workbench/index.tsx`, `src/agentic/gitManagement.ts`, `src/ipc/registerAgenticWorkspaceIpc.ts` |
| Knowledge 작성 | 제목·Markdown·태그·요약을 공통 편집기에서 저장 | Wiki 문서와 revision, 검색 갱신 queue | `renderer/features/knowledge/editor.ts`, `src/wikiStore.ts` |
| 자료 가져오기 | 텍스트·Markdown·DOCX·PDF·HTML·이미지·붙여넣기·URL·자료 폴더 | 입력 스냅샷, 첨부, 수정 가능한 Wiki 초안 | `src/knowledge/importService.ts`, `src/knowledge/documentParser.ts`, `src/knowledge/importSources.ts` |
| AI 구성·검수 | 원문 순서에 따른 v5 Wiki 초안 작성, 사용자 선택에 따른 원문 대조 | 편집 가능한 Wiki 초안, 크기 검증, 명시적 저장 | `src/knowledge/wikiAgentRunner.ts`, `src/knowledge/wikiAgentTools.ts`, `src/knowledge/importService.ts` |
| 지식 탐색·관리 | 트리·컬렉션·검색·즐겨찾기·최근 열람·오래된 지식 검토 | 문서 조회·이동·삭제·검토 상태 | `renderer/features/knowledge/`, `src/knowledge/agedKnowledge.ts` |
| 백업·복원 | KB ZIP export/import, Markdown 폴더 import | 문서·관계·첨부·입력 스냅샷의 보관·복원 | `src/knowledge/kbArchiveV3.ts`, `src/wiki/kbZipCodec.ts` |
| Wiki/MCP RAG | 질문으로 로컬 Wiki와 조건을 만족한 읽기 전용 MCP 병렬 검색 | `[D#]` 근거 context, citation 목록, 검색 trace | `src/ragPreparationService.ts`, `src/workers/ragWorker.ts`, `src/mcpRagSearch.ts` |
| 로컬 Agentic | 번들 Codex의 파일·명령·MCP 실행 | 답변·도구 결과·native 세션 | `src/agentic/codexRunService.ts` |
| SSH Agentic | 로컬 Codex와 SSH 도구 | 원격 파일·승인된 명령 | `src/agentic/codexSshTools.ts`, `src/agentic/ssh/` |
| MCP·Skills 관리 | 서버 설정/패키지 설치, 로컬 skill 조회·편집·선택 | RAG·Admin용 MCP 연결, Codex MCP 설정, skill 파일 | `src/mcpProcessHost.ts`, `src/agentic/codexConfig.ts`, `src/agentic/skillStore.ts` |
| Admin | upstream·생성 옵션·경로·RAG·검색·DB·Agentic 설정과 진단 | 저장/적용 설정 snapshot, 모델 목록, 런타임 상태 | `renderer/features/admin/`, `src/config.ts`, `src/runtimeState.ts`, `src/ipc.ts` |

Knowledge 가져오기는 사용자가 저장할 때 Wiki를 확정한다. Agentic에서는 로컬 작업공간의 준비된 Markdown과 KB ZIP을 `kb_register_file`로 등록한다. `/문서정리`의 입력은 Codex 작업 지시로 전달한다.

## 2. 구현 사상

### 2.1 Local-first ownership

사용자의 자료 소유감을 제품 정체성의 첫 번째 원칙으로 둔다. 앱 데이터는 저장소 루트가 아니라 실행 파일 기준 `dirname(process.execPath)/data`에 저장한다. portable 실행에서는 `PORTABLE_EXECUTABLE_DIR/data`를 사용한다. 이 설계는 개발 체크아웃, 패키징 산출물, 실제 사용자 데이터가 섞이는 일을 막는다.

### 2.2 Evidence-first answer

LLM이 답을 만드는 방식보다 어떤 근거가 답에 들어갔는지를 먼저 설계한다. Chat RAG는 마지막 user message를 query로 삼아 Wiki page와 승인된 읽기 전용 데이터 MCP를 검색하고, 선택된 근거를 `[D#]` citation context로 만든 뒤 upstream 요청에 삽입한다. 답변 후에는 citation modal과 trace로 근거를 확인할 수 있어야 한다.

### 2.3 Raw is not trusted evidence

신규 자료는 입력 스냅샷과 작성 중 초안으로 처리하며, 공통 Wiki 편집기에서 명시적으로 저장한 뒤 기본 RAG corpus에 들어간다. 구버전 raw source와 source link는 출처 확인·기존 초안 재개·백업 호환용으로 유지한다. Source 관리·승격 UI와 `raw_search_sources` 도구는 제공하지 않는다.

Wiki의 `active` 상태는 검색 포함 조건이다. 수동 편집과 자료 가져오기는 사용자가 저장할 때 검색 갱신을 예약한다. 원문 대조 결과는 별도의 검수 데이터로 관리한다.

### 2.4 Degrade gracefully

로컬 ANN, upstream 모델, streaming, Agentic tool call 중 일부가 실패해도 전체 앱이 무너지지 않아야 한다. embedding 또는 ANN이 준비되지 않으면 LanceDB BM25/exact/n-gram으로 검색을 계속한다. 기본 벡터 우선 모드는 유효 벡터 출발점이 없으면 그래프를 확장하지 않는다. upstream stream 오류는 구조화된 오류 또는 fallback 경로로 표면화한다.

### 2.5 작업공간 정책과 실행 승인

Agentic의 읽기·쓰기·셸 범위는 적용된 workspace policy에 따른다. 기본값인 항상 승인은 허용된 작업을 자동 실행하며, 사용자 승인 모드에서는 Codex의 권한 요청을 UI에서 처리한다.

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
  IPC --> Chat[In-process Chat service]
  IPC --> RAG[prepareRag / buildRagResult<br/>공통 비동기 검색과 context 조립]
  IPC --> Agentic[Codex run service<br/>workspace, approvals, sessions]
  Chat --> RAG
  RAG --> Wiki[Wiki store + search<br/>SQLite control plane + LanceDB]
  RAG --> McpHost
  Chat --> ChatCodex[공용 생성 큐 / Codex 임시 스레드]
  ChatCodex --> Upstream[Upstream 모델 API]
  Jobs --> WikiCodex[Knowledge 가져오기 / Codex 작성]
  WikiCodex --> Upstream
  Agentic --> Workspace[Selected workspace]
  Agentic --> RAG
  Agentic --> Upstream
  Agentic --> NativeMcp[Codex native MCP]
  SearchProcess --> EmbeddingHost[Shared embedding host<br/>utility process RPC]
```

| 계층 | 주요 파일 | 책임 |
| --- | --- | --- |
| Electron shell | `main.ts`, `preload.ts` | 앱 부트스트랩, 보안 설정, 채팅 서비스/IPC 시작, renderer bridge |
| Renderer UI | `renderer/app.ts`, `renderer/state.ts`, `renderer/features/`, `renderer/shared/`, `renderer/chat-markdown-viewer.tsx` | feature 조립, 상태, 화면별 제어·렌더링과 markdown/citation |
| IPC orchestration | `src/ipc.ts` | renderer-main 계약, 작업 취소, worker job orchestration, dialog/window control |
| 내부 채팅 서비스 | `src/chatService.ts`, `src/codexGeneration.ts` | 내부 채팅 검증, RAG, 공용 생성 큐, Codex 이벤트의 Chat 응답 변환 |
| Wiki/RAG engine | `src/wikiStore.ts`, `src/wikiSearchProjection.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`, `src/wikiVectorStore.ts`, `src/ragPreparationService.ts`, `src/workers/ragWorker.ts` | SQLite Wiki/state, LanceDB 벡터 우선 검색, 병렬 Wiki/MCP 검색, context 조립 |
| Context budget | `src/contextAssembler.ts`, `src/ragContextBudget.ts`, `src/ragPromptBudget.ts`, `src/contextCompactor.ts` | Chat RAG 모델 토큰 예산, 비-RAG byte fitting, capacity 오류 후 compaction |
| Knowledge authoring | `src/knowledge/`, `src/ipc/registerKnowledgeImportIpc.ts`, `renderer/features/knowledge/` | 입력 스냅샷, Wiki v5 작성, 선택 원문 대조, v2~v4 자료 호환, 백업·복원 |
| MCP RAG adapter | `src/mcpRagSearch.ts` | 읽기 전용 데이터 검색 tool 탐지, 결과 표준화, timeout/failure 격리 |
| Agentic runtime | `src/agentic/codexRunService.ts`, `src/agentic/codexRuntimePool.ts` | 작업공간 정책, Codex 연결·세션, 승인·이벤트 투영 |
| Process isolation | `src/mcpProcessHost.ts`, `src/wikiSearchProjectionHost.ts`, `src/embeddingHost.ts`, `src/workers/*Process.ts` | MCP connection, automatic search projection, local embedding을 앱 소유 utility process로 격리 |
| Attachment handling | `src/attachmentStore.ts`, `renderer/app.ts` | image 저장/검증, text prompt 삽입, history metadata |
| Build and smoke | `scripts/**` | build, packaging, smoke 검증, Electron Node runner |

## 4. 실행 부트스트랩

`main.ts`는 `app.whenReady()` 이후 다음 순서로 앱을 올린다.

1. `resolveDataRoot()`로 data root를 결정한다.
2. `assertInstallDirWritable()`로 설치 위치와 data root 쓰기 가능 여부를 확인한다.
3. `ensureDataLayout()`로 `logs`, `secrets`, `attachments/chat`, `doc_kb`, `wiki_assets` 디렉터리를 만든다. LanceDB `lancedb/wiki_vectors`와 model cache는 사용하는 subsystem이 지연 생성한다.
4. `loadRuntimeConfig()`로 `data/app-config.json`을 읽고 기본값을 병합한다.
6. 공용 SQLite를 초기화하고 embedding host와 automatic search projection host를 설치한다.
7. Wiki store를 초기화한다.
8. history store와 hot-reload 가능한 runtime state를 구성한다.
9. MCP process host를 만들고 활성 server 설정을 utility process에 적용한 뒤 background warmup을 예약한다.
10. `createChatService()`로 내부 채팅 서비스를 생성한다.
11. `registerIpc()`로 renderer-main IPC handler와 cancellable job lifecycle을 등록한다.
12. application menu를 설치하고 `BrowserWindow`에서 `renderer/index.html`을 로드한다.
13. `did-finish-load` 후 build가 만든 gzip/base64 `renderer.payload`의 hash를 검증해 CSS와 JS를 주입한다.

초기화 실패는 `data/logs/bootstrap-error.log`에 기록하고 오류 dialog를 표시한다. Renderer load/preload/injection/console 진단은 `data/logs/renderer-diagnostics.log`에 기록하며 15초 안에 preload, menu, Workspace DOM이 준비되지 않으면 진단 화면을 표시한다. 포트 충돌·쓰기 권한·native module/LanceDB 로드 오류는 bootstrap 오류 안내에서 구분한다.

기본 실행은 Electron single-instance lock을 사용한다. 두 번째 실행은 기존 창을 복원하고 포커스를 옮긴다. 초기 창은 작업 영역 안에서 최대 1680×1050, 최소 크기는 가용 영역을 고려한 1080×700으로 계산한다. Renderer는 `index.html` 로드 뒤 main이 `renderer.payload`를 주입해 초기화한다.

종료 시에는 새 작업을 막고 IPC job 취소 → 채팅 서비스 종료 → MCP → search projection → embedding/GPU → LanceDB → SQLite 순서로 정리한다. 단계별 실패를 모아서 기록하고 다음 정리를 계속하며 `app:shutdown-progress`로 진행 상태를 전달한다. 이 순서는 `main.ts`의 `createBeforeQuitHandler()`를 기준으로 한다.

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
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| local master key | `data/secrets/local_secret_key.bin` |
| 채팅 history | `data/llm_wiki.sqlite` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| Knowledge blob 원본·변형 | `data/wiki_assets/objects/<hash 앞 2자리>/<SHA-256>` |
| 자료 수신 임시 파일 | `data/wiki_assets/staging/captures/` |
| Chat image attachments | `data/attachments/chat/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| 이전 Agentic session DB | `data/agentic/state.sqlite` |
| Agentic 작업 기록·세션·첨부·초안 | workspace의 `.agentic/history/` |
| Agentic Windows 실행 환경 | `data/agentic/codex/` |
| Chat 및 Wiki 작성의 별도 Codex 작업 영역 | `data/codex/generation/`, `data/agentic/wiki-author-codex/` |
| Agentic skill packs | `data/agentic/skill-packs/` |
| SSH workspace·신뢰 host | `data/agentic/ssh/ssh-workspaces.json`, `data/agentic/ssh/known-hosts.json` |
| MCP managed packages | `data/mcp/packages/` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |
| Renderer 진단 로그 | `data/logs/renderer-diagnostics.log` |

`app-config.json`에는 upstream token을 저장하지 않는다. 민감 정보는 local secret file 기반 AES-GCM 저장소로 분리한다.

선택적 upstream token의 복호화 실패는 빈 token으로 처리해 앱 초기화 자체를 중단하지 않는다. 따라서 재연결 시 token 재설정이 필요할 수 있다. 구현 근거는 `src/secretStore.ts`다.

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

`src/config.ts`의 `defaultConfig()`는 채팅, upstream, RAG, Agentic, Wiki 설정의 기준값을 만든다.

### 7.1 Upstream 제한시간

`upstream.timeoutMs`의 기본값은 900,000ms다. Chat의 Codex 생성에서는 답변·추론 등 진행 이벤트를 기준으로 idle 타이머를 갱신한다. 기존 `provider.upstreamTimeoutMs`의 사용자 지정값은 로드 시 옮긴다.

### 7.2 API path 설정

`src/apiPaths.ts`는 `upstream.baseUrl`의 경로를 API 접두 경로로 사용한다. 기본 설정의 `/v1/models`, `/v1/responses`, `/v1/chat/completions`는 각각 `/models`, `/responses`, `/chat/completions`를 접두 경로에 붙인다. 예를 들어 `https://host/proxy/v1`의 Codex 요청은 `https://host/proxy/v1/responses`로 간다. 호스트만 입력한 주소에는 기본 접두 경로 `/v1`을 사용한다.

모델 목록은 `apiPaths.upstreamModelCatalogPath`, Codex의 Chat·Wiki 작성·Agentic은 `apiPaths.upstreamResponsesPath`를 사용한다. Knowledge 가져오기 프로세스의 원문 대조 등 Chat Completions 호출은 `apiPaths.upstreamChatCompletionsPath`를 사용한다. 사용자 지정 경로를 유지하며 Codex의 Responses 경로는 `/responses`로 끝나야 한다. 저장 기본값은 [런타임 기준표](docs/runtime-reference.md)에 있다.

### 7.3 Wiki 검색 설정

Wiki는 file database mode를 강제한다. semantic ANN은 local Transformers 기반 `exp-models/dragonkue-KoEn-E5-Tiny-ONNX` 모델로 384차원 벡터를 생성한다. 임베딩은 기본적으로 배치 크기를 1로 고정하고(`fixed`) 최대 16,384토큰을 허용하며 lexical-first와 embedding cache, projection pipeline depth 2를 기본으로 한다. 기본 순위는 `vector_first`: 벡터 20개, 중복 없는 BM25 최대 2개, 직접 링크 그래프 최대 3개이다. `weighted_rrf`는 비교용이며 별도 reranker는 없다.

### 7.4 RAG budget 설정

일반 Chat RAG는 요청 Top-K(기본 25)와 전체 모델 입력 토큰 한도를 사용한다. `ragContextBudget`이 출력 예약·안전 여유를 제외한 한도 안에서 검색 순위를 보존하고, 경계 근거만 발췌한 뒤 하위 근거를 제외한다. `contextMaxCharsTotal`, `contextDocsMaxChars`, `upstreamMaxBytes`를 일반 Chat RAG의 고정 상한으로 재적용하지 않는다. 비-RAG 채팅은 기존 byte fitting을 적용한다. Agentic의 검색 발췌 문자 한도와 세션 압축은 [Agentic 컨텍스트 정책](docs/agentic-context-policy.md)을 따른다.

Admin의 모델별 전체 토큰 한도는 `upstream.modelOverrides[modelId].contextWindow`에 저장한다. 모델별 생성 설정은 같은 override의 `generation`에 저장하고, `src/modelGenerationSettings.ts`가 지원 추론 강도·숫자 추론 예산·합산 출력 예산을 검증한다. 자세한 입력 규칙은 [매뉴얼](./manual.md#모델별-생성-설정)을 따른다.

### 7.5 저장값과 적용값

`config:save`는 설정 정규화·검증과 필요한 embedding device probe를 거쳐 atomic write한 뒤 runtime에 적용할 수 있는 부분만 병합한다. upstream timeout, API paths, RAG, Agentic, upstream 연결은 hot reload된다. Wiki 구성 작업의 first-response/idle/overall timeout도 즉시 반영된다. 현재 profile의 token 저장은 runtime token state를 갱신한다. 나머지 Wiki store·검색·embedding 설정과 logging은 saved/applied snapshot이 다르면 재시작이 필요하다.

`src/runtimeState.ts`의 `mergeHotReloadableConfig()`가 적용 범위를 결정한다. `wiki.databaseMode`는 `file`, embedding provider/model/dimensions는 내장 E5 설정으로 강제 정규화되므로 설정 파일에 다른 값을 적어도 대체 provider로 전환되지 않는다.

Wiki search projection 기본값은 `searchSyncMode=after_commit`이다. `manual`을 저장하면 Admin drain/rebuild 전까지 `search_index_sync_queue`를 유지한다.

## 8. 프로세스 내부 채팅 설계

`src/chatService.ts`는 Electron main process 안에서 Chat/RAG를 실행합니다. IPC는 내부 `request()`를 호출하고 응답을 renderer event로 전달합니다. 외부 HTTP API, 수신 포트와 인증키는 제공하지 않습니다.

### 8.1 Chat completions 기본 흐름

1. 신뢰된 renderer의 IPC 요청을 받는다.
2. body schema와 stream flag를 검증한다.
3. model profile과 OpenAI transform 전략을 결정한다.
4. metadata에서 `rag`, `agentic`, thread id, request id, attachment metadata를 추출한다.
5. agentic 요청이면 workspace id를 검증하고 Agentic runtime으로 분기한다.
6. 일반 Chat이고 RAG가 enabled이면 공통 `prepareRag()`로 Wiki와 허용된 읽기 전용 MCP를 병렬 검색한다. 이미 준비된 `metadata.rag.applied=true` 요청은 검색을 반복하지 않는다.
7. RAG trace를 `X-Rag-Trace` header로 설정한다.
8. upstream body를 만들고 RAG는 모델 토큰 예산, 비-RAG는 기존 byte fitting과 모델 한도를 검사한다.
9. 프로세스 공용 FIFO에서 임시 Codex 스레드를 만들고 upstream Responses로 생성한다. 내부 Chat 응답은 요청에 따라 SSE 또는 JSON이다.
10. 응답, trace, reasoning/text delta를 history에 저장한다.

Renderer가 만드는 attachment-bearing Chat 요청은 `metadata.rag.enabled=false`다. Image는 OpenAI-compatible `image_url` content part로 보내고, text attachment는 `<attached_file>` block으로 user text에 포함한다. Image 저장본은 파일당 main-process 2 MiB 상한과 `attachments/chat/` 경로 검사를 다시 통과한다.

### 8.2 Agentic 분기 조건

`metadata.agentic.enabled === true`이면 일반 Chat RAG prompt 조립 대신 Codex 실행 서비스로 전달한다. workspace id가 없거나 registry에 없으면 요청을 거부한다. 데스크톱은 start-run IPC와 desktopRunCoordinator를 통해 실행 상태와 이벤트를 관리한다. 기존 RAG 검색은 Codex 서비스에서 검색 전용으로 수행하고 근거만 전달한다.

### 8.3 Streaming 설계

일반 stream은 Codex의 텍스트·추론 이벤트를 Chat Completions 형태로 투영한다. 내부 Agentic stream의 `agentic_event` chunk는 답변, 추론, 명령, 도구 결과, 승인, 복구, 오류 등을 전달한다. 데스크톱 Agentic은 전용 `agentic:run-event` IPC를 사용한다.

`src/upstreamLlmClient.ts`의 main 프로세스 생성 큐는 `src/codexGeneration.ts`가 설치한 Codex 전송을 사용한다. Chat은 호환 연결의 임시 스레드에 대화 이력을 주입한다. Agentic은 영속 스레드를 재개하며, Wiki 작성은 가져오기 프로세스에서 별도 Codex 클라이언트를 사용한다.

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
| `metadata.agentic.enabled`, `metadata.agentic.workspace_id` | 내부 Agentic 실행 선택. 등록 workspace id 필수 |

내부 RAG 요청 예시는 다음과 같다.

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

검증 오류와 upstream 오류는 `error.message`, `error.type`, `error.code`로 전달한다. 스트림은 종료 표시 또는 오류까지 소비한다.

## 9. Knowledge 모델

사용자는 Wiki와 작성 중 초안을 관리한다. 입력 스냅샷·구버전 raw·근거 관계는 내부 데이터이다.

| 타입 | 의미 | RAG 기본 포함 여부 |
| --- | --- | --- |
| 입력 스냅샷·작성 초안 | 새 가져오기·AI 정리·재개 데이터 | 제외 |
| raw source | 구버전 원문과 출처 호환 데이터 | 제외 |
| Wiki page | 사용자가 저장한 지식 | `active + current`일 때 포함 |
| source link | Wiki page와 raw source의 연결 | 간접 참조 |
| Wiki asset | 문서에 연결된 local asset | 문서 렌더링과 보관 |

파일·붙여넣기·URL 입력을 공통 Wiki 편집기에서 확인해 직접 편집하거나 `AI로 정리`를 실행한 뒤 저장한다. 일반 편집은 문서 ID·경로와 revision 충돌 검사를 유지한다. KB v3 ZIP은 문서·관계·참조 중인 첨부·입력 스냅샷을 보존하며 기본 복원 정책은 기존 문서 유지다. 구버전 materialize/change set API는 저장 자료를 읽고 적용하는 호환 경로다.

패키징 시 빈 임시 DB에 안내 문서와 `original-wiki.zip`의 Wiki를 등록한다. 문서 수와 SQLite 무결성을 확인하고 Brotli로 압축한 DB와 검증 정보를 `resources/default-kb/`에 배포한다. 앱은 대상 DB 파일이 없을 때만 준비 창을 표시하고 비동기로 복원한다. 임시 파일의 크기와 SHA-256을 확인한 뒤 DB 경로로 옮긴다. 기존 DB는 삭제 이력을 포함해 보존한다. 검색 색인은 기존 초기화 절차에서 설정에 따라 갱신한다.

### 9.1 기본 AI 구성과 검수

1. `src/knowledge/importService.ts`가 고정된 원문 스냅샷과 문서 IR을 준비한다. 이미지 분석을 선택한 경우 해당 결과를 작성에 제공한다.
2. `src/knowledge/wikiComposer.ts`의 `composeWikis`는 `src/knowledge/wikiAgentRunner.ts`의 `composeWikisAgent()`를 호출한다. 전용 Codex 프로세스와 설정된 모델의 streaming Responses를 사용하며, `src/knowledge/wikiAgentTools.ts`의 `read_document`, `write_wiki`, `finish_wikis`만 허용한다.
3. 작성 도구는 원문의 위치를 커서로 확인하고 순번이 있는 Markdown 조각을 누적한다. 도구가 인정한 조각과 완료 초안을 `wiki-agent:v5` 체크포인트에 기록한다. 전체 원문의 읽기·할당, 최종 초안과 크기 검증이 끝나면 `compositionVersion: 5`의 완료 초안을 반환한다. 중단 시 완료 초안을 따로 편집할 수 있다.
4. Wiki당 제목·요약·태그·본문을 합쳐 16,000토큰을 목표로 쓰고, 저장 시 20,000토큰 상한을 검증한다. `src/knowledge/wikiSizePolicy.ts`는 작성 모델의 토크나이저 또는 보수적 UTF-8 바이트 상한으로 측정한다. 상한 이내임을 확인하지 못한 초안은 편집 가능 상태로 보관한다. 크기 정책과 측정 근거는 저장 후 편집 및 KB ZIP 백업·복원에도 적용한다.
5. 사용자는 크기가 검증된 초안을 바로 저장하거나 원문 대조를 실행할 수 있다. 선택 대조는 `src/knowledge/wikiComposerSimple.ts`의 `recheckWikiSimple()`을 사용한다. 대조 동안 편집·저장이 가능하며 본문·문서 정보·원문 참조가 바뀌거나 저장이 끝난 경우 이전 대조 결과를 반영하지 않는다.

v2~v4의 작성·분할·검수와 체크포인트는 기존 자료의 호환 경로다. 구조·크기 검증과 원문 대조 결과는 편집기에서 각각 표시한다.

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

이 로직은 “모델이 느리다”와 “요청이 너무 크다”를 구분한다. upstream이 처리하기 전에 local 채팅 서비스가 전송 가능한 body로 줄이거나, 줄일 수 없는 경우 구조화된 오류를 반환한다.

## 14. Context compaction과 fallback

요청 축소와 context capacity 복구는 다음 세 경로로 나뉜다.

| 종류 | 위치 | LLM 사용 | 목적 |
| --- | --- | --- | --- |
| body budget fitting | `ragPromptBudget.ts` | 아니오 | 비-RAG·공용 작업의 JSON byte 제한 준수 |
| RAG token fitting | `ragContextBudget.ts` | 아니오 | 검색 순위 보존·경계 발췌·하위 근거 제외 |
| context capacity fallback | `contextCompactor.ts`, `chatService.ts` | 예 | upstream context length 오류 후 재시도 |

앞의 두 방식은 deterministic하고 local이다. LLM compaction은 upstream이 context capacity error를 반환했을 때 selected RAG hit를 요약해 non-stream retry를 시도한다. 다문서 합성은 stream/non-stream 양쪽을 지원하며 stream에서는 진행 heartbeat 뒤 최종 생성 토큰을 즉시 전달한다. Agentic의 세션 압축은 [Agentic 컨텍스트 정책](./docs/agentic-context-policy.md)을 따른다.

## 15. Agentic runtime 설계

Agentic의 실행 엔진은 번들 Codex app-server다. Electron이 자식 프로세스를 시작하고 stdio JSONL로 initialize, thread/start 또는 thread/resume, turn/start를 호출한다. 기존 모델·도구 루프와 Agentic 전용 프롬프트는 제거했다. [플랫폼별 Codex 런타임](docs/agentic-codex-runtime.md)

`src/agentic/codexClient.ts`는 프레이밍·요청 ID·오류·종료를 처리한다. `src/agentic/codexRunService.ts`는 app thread와 native thread 연결, RAG 전달, 취소·승인을 담당한다. `src/agentic/codexEvents.ts`는 기존 UI 이벤트로 변환한다. upstream 인증은 게이트웨이가 HTTP 헤더에 적용하고, Codex가 게이트웨이에 사용하는 인증 값은 자식 환경으로 전달한다.

workspace registry와 `.agentic/policy.json`으로 작업공간을 관리한다. 기본 로컬 작업공간은 Codex 내장 권한 프로필을 사용한다. 별도로 설정한 읽기 루트나 차단 패턴은 사용자 지정 권한 프로필에 적용한다. `agentic.approvals.executionMode`의 기본값 `always`는 허용된 파일 변경과 셸 실행을 자동으로 진행한다. `manual`은 Codex의 로컬 파일 변경과 셸 실행 승인 요청을 사용자에게 전달한다. 승인·거절은 원래 native 요청에 응답하며, 과거 승인 재개 payload는 실행할 수 없다.

Codex 세션은 workspace의 `.agentic/history/`에 저장한다. 실행 중에는 OS 임시 폴더에서 native thread를 열고 턴이 끝나면 저장한 뒤 정리한다. 이전 버전에서 전환할 때는 workspace의 과거 사용자 메시지와 답변으로 이어 간다. Codex가 기본 프롬프트를 관리하며, 앱은 `thread/start`와 `thread/resume`의 `developerInstructions`로 명령 실행 환경을 안내한다. 로컬에서는 OS 이름과 `<environment_context>`의 `<shell>`에 맞는 문법을 안내한다. Windows 기본 셸은 PowerShell이다.

RAG는 `src/ragPreparationService.ts`의 retrievalOnly 검색 결과를 사용한다. 검색 발췌와 출처를 현재 사용자 입력에 첨부하고 활성화·scope·취소 정책을 유지한다. 설정된 MCP와 명시적 skill 입력은 Codex에 연결한다.

`/goal`·`/목표`는 Codex native Goal을 설정한다. Codex가 후속 턴을 실행하며 앱은 진행·일시 정지·한도 도달·완료 상태를 `codex_goal` 이벤트로 기록한다. 로컬 쓰기 허용 작업공간의 `kb_register_file`은 준비된 Markdown 또는 PA KB ZIP을 앱의 Wiki 저장·복원에 연결한다. 기존 경로는 건너뛰며 사용자 승인 모드에서는 등록 전에 응답을 기다린다.

SSH 작업의 Codex 프로세스와 MCP 연결은 로컬에서 실행한다. `src/agentic/codexSshTools.ts`가 원격 SFTP와 `ssh_run_command`를 제공한다. 명령은 원격 Linux 작업공간의 `/bin/sh`에서 SSH 계정 권한으로 실행한다. 앱은 모델에 원격 OS·셸을 명시하고, `<environment_context>`의 셸과 작업 경로가 로컬 Codex 호스트에 속한다고 안내한다. 사용자 승인 모드에서는 명령 실행 전에 확인한다.

`src/codexResponsesGateway.ts`는 이전 도구 호출의 인수가 JSON 객체로 해석되지 않으면 해당 호출과 짝이 되는 출력을 모델 요청에서 제외한다. Codex는 원래 세션 기록을 보관한다. 공급자가 `namespace` 도구 스키마를 거부하면 게이트웨이는 개별 도구로 변환해 한 번 다시 요청하고 Codex에 원래 도구 식별자를 돌려준다.

실행 상태의 `완료`는 Codex 턴 종료를 표시한다. 검증 화면은 실제 명령 종료 코드와 도구 결과를 표시하며, 과거 실행의 완료 평가 데이터도 계속 렌더링한다. 로컬 이미지 산출물은 경로·형식 검증 후 미리보기에 전달한다.

Windows 초기 환경, SSH 제약, 패키징·검증 범위는 [Codex 실행 엔진](docs/agentic-codex-runtime.md)을 따른다.

## 16. Renderer 설계

Renderer는 `renderer/state.ts`에서 상태를 만들고 `renderer/app.ts`에서 feature를 조립한다. `renderer/features/{chat,knowledge,agentic,admin,shell}`이 각 화면의 제어·view·event를 소유하며 공용 서비스와 순수 유틸은 `renderer/shared/`에 있다. 마크다운 React viewer는 별도 TSX 번들이다. Node용 `tsconfig.json`은 renderer를 제외하므로 전체 build와 renderer 구조·module smoke를 함께 검사한다.

### 16.1 Chat rendering

Chat은 thread history, model selection, RAG controls, citation modal, trace display, conversation find와 attachment composer를 다룬다. 최대 4개의 PNG/JPEG/WEBP 또는 text/code file을 받고 clipboard file paste의 중복을 제거한다. Markdown은 `renderer/chat-markdown-viewer.tsx` 원본에서 번들링하며 DOMPurify/rehype sanitize 뒤 Mermaid와 HTML preview action을 제공한다. 생성물인 `build/renderer/chat-markdown-viewer.bundle.js`를 직접 수정하지 않는다.

데스크톱 Chat source mode는 `knowledge`(RAG), `conversation`(RAG off), `attachments`로 정규화한다. 첨부가 있으면 `attachments`가 되고 해당 요청의 RAG를 끈다. UI preset은 표준 25개·넓게 30개·좁게 8개이고 데스크톱 정책의 Top-K 범위는 1~50이다. 공용 RAG 설정 범위와 구분한다.

이미지 원본은 renderer에서 최대 8 MiB, 긴 변 1536px·출력 700 KiB 이하로 처리하고 main 저장 시 2 MiB를 재검사한다. text/code 원본은 renderer에서 1 MiB 이하로 받는다. 텍스트 첨부는 user message 본문에 넣고 이미지는 `image_url` part로 전송한다. 입력 초안 보관·확대 편집과 assistant 답변을 Wiki draft로 여는 기능을 제공하며 Wiki 저장은 사용자의 명시적 동작이다.

### 16.2 Agentic rendering

Agentic renderer는 데스크톱 `agentic:run-event` IPC와 실행 snapshot을 segment로 복원하며 내부 스트림의 `agentic_event`도 처리한다. segment kind는 reasoning, assistant text, model status, command, tool stream/result, approval, recovery, error로 나뉜다. 선택된 run의 최신 `todo_snapshot`은 별도 진행 패널에 evidence와 함께 표시한다. 모델 selector는 thread model이 고정되면 disabled되고, composer는 Chat과 같은 attachment 규칙과 conversation find를 사용한다. 실행 상태는 active run status, event sequence, pending approval, start/resume 반환 status와 호환 SSE의 종료 상태를 함께 보고 판단한다.

`작업 검토`에서는 현재 작업공간의 Git 변경 파일을 펼쳐 diff를 볼 수 있다. `작업`은 native 계획과 활동을, `검증`은 명령별 실행 결과를 표시한다. 이력의 실행 결과와 현재 Git 파일 상태는 각각 조회한다.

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
| Knowledge | `knowledge:capture-begin/append/finish/release`, `knowledge:generate-import`, `knowledge:patch-draft`, `knowledge:apply` | 입력 chunk 수신 및 임시 파일 정리, 비동기 구성, 검수 초안 변경·저장 |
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
| Utility process | `src/workers/knowledgeDocumentProcess.ts`, `src/workers/knowledgeImportProcess.ts` | 문서 파싱, 가져오기, 전용 Codex 작성과 호환 검수 |
| Cancellable worker thread | `src/workers/wikiImportWorker.ts` | Markdown folder import |
| Cancellable worker thread | `src/workers/wikiKbImportWorker.ts` | KB ZIP import |
| Search projection utility process | `src/workers/wikiSearchProjectionProcess.ts` | `after_commit` 및 명시적 drain/rebuild, chunk/vector/edge/head projection 처리 |
| Utility process | `src/workers/embeddingProcess.ts` | shared local embedding RPC와 device fallback |
| Utility process | `src/workers/mcpProcess.ts` | persistent stdio MCP server registry와 request RPC |

현재 Chat/IPC RAG는 `prepareRag()`의 `inline_memory` 경로이며 독립 worker dispatch를 하지 않는다. 파일명에 worker가 있다는 이유로 런타임 격리를 가정하면 안 된다. 공통 검색 대기 예산은 900ms이고 동기 JS·취소 불가능한 native I/O·UI 전체 응답 시간까지 보장하지 않는다. Import와 search projection job은 취소를 지원한다. Utility process request는 scope id와 request id로 취소하며 Chat/Agentic scope 종료는 공유 MCP transport나 embedding runtime을 닫지 않는다. 앱 종료는 새 작업을 차단한 뒤 채팅 서비스, IPC jobs, MCP, search projection, embedding, LanceDB, SQLite 순으로 닫는다.

## 18. 오류와 복구

| 오류 영역 | 대표 증상 | 처리 원칙 |
| --- | --- | --- |
| Bootstrap | 앱 시작 실패 | bootstrap log 기록, 사용자 메시지 분기 |
| Native module | SQLite/LanceDB 로드 실패 | rebuild 안내, fallback 가능 영역은 degrade |
| Upstream timeout | 504 또는 stream terminated | 현재 요청의 오류 표시, Codex 스트림 재시도와 취소 |
| 입력 용량 초과 | 모델 token 한도 또는 해당 경로 byte 제한 초과 | Chat RAG는 순위 보존 token fitting·필수 입력 검사, 비-RAG는 byte fitting, Agentic은 별도 세션 압축 |
| ANN unavailable | embedding/vector search 실패 | LanceDB BM25/exact/n-gram 복구, 기본 모드 graph 생략 |
| MCP utility process 종료 | 진행 중 MCP RPC 실패 | inline fallback 없이 다음 요청에서 process 재생성·최신 설정 재적용 |
| Search projection process 종료 | automatic queue 중단 | backoff 후 재시작하고 durable queue/checkpoint 상태로 재개 |
| Agentic approval | 파일·명령 등 권한 결정 대기 | 원래 요청에 승인·거절을 전달하고 현재 턴을 이어감 |
| Wiki 작성 중단 | 완료 초안 또는 진행 체크포인트 남음 | 작업 재개 또는 완료 초안을 별도 편집 |

## 19. 보안 설계

- Electron sandbox와 context isolation을 약화하지 않는다.
- renderer는 preload bridge를 통해서만 main 기능을 호출한다.
- upstream token은 config JSON에 저장하지 않는다.
- Wiki 조작은 허용된 renderer의 IPC로 받는다. AI 연결 값은 앱의 저장된 설정으로 결정한다.
- Chat image path는 `attachments/chat/` 내부만 허용하고 file name은 content hash로 만든다.
- HTML preview는 별도 sandbox/partition에서 실행하고 외부 request, redirect, 새 창과 permission을 차단한다.
- raw source와 Wiki page의 trust boundary를 유지한다.
- Agentic write/execute는 적용된 workspace policy와 실행 승인 설정을 따른다.
- 작업공간에 지정한 읽기 루트·차단 패턴·쓰기·실행 제한은 Codex 권한 프로필에 전달한다. `kb_register_file`은 실제 파일 경로가 로컬 작업공간 안에 있는지도 검사한다.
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
| 런타임·언어 | Electron 43.8.11, TypeScript 5.9 계열. Node용 target ES2022·CommonJS, `strict: false`, `noCheck: false` |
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
npm run smoke:chat-validation
npm run smoke:ipc-contract
npm run smoke:electron-security
npm run smoke:main-lifecycle
npm run smoke:graceful-embedding-shutdown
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
| Provider | 모델·메시지·생성 옵션 validation, streaming/JSON 응답 처리 | `npm run smoke:chat-validation`, `npm run smoke:upstream-llm-singleton`, `npm run smoke:chat-stream-resilience` |
| Chat source mode | 첨부 요청에서 RAG off, 요청 정책과 history metadata 일치 | `npm run smoke:chat-request-policy`, `npm run smoke:chat-attachments` |
| Wiki·편집 | 문서·관계·revision·자산 참조를 저장하고 충돌 거부 | `npm run smoke:wiki-store`, `npm run smoke:wiki-assets`, `npm run smoke:wiki-workspace` |
| Knowledge 구성 | v5 작성 도구, 체크포인트, 선택 대조, 저장·복원 시 크기 정책 | `npm run smoke:knowledge-wiki-agent`, `npm run smoke:knowledge-wiki-agent-integration`, `npm run smoke:knowledge-wiki-agent-lifecycle` |
| 가져오기 | 파일·URL·clipboard의 검증, 원문·이미지·초안 보존 | `npm run smoke:knowledge-document-parser`, `npm run smoke:knowledge-url-import`, `npm run smoke:knowledge-rich-import` |
| 백업 | KB ZIP round trip과 첨부·관계 복원 | `npm run smoke:wiki-kb-zip` |
| 검색 품질·시간 예산 | ranking fixture 충족, deadline 이후 부분 결과·취소 상태 처리 | `npm run smoke:search-benchmark`, `npm run smoke:search-deadline` |
| Projection·embedding | lexical-first와 vector 상태, 공유 host RPC·fallback | `npm run smoke:wiki-search-two-stage`, `npm run smoke:embedding-host-rpc` |
| RAG 공통 경로 | Chat/Agentic의 근거 준비·MCP 격리·토큰 예산 | `npm run smoke:wiki-rag-worker`, `npm run smoke:mcp-rag`, `npm run smoke:agentic-rag`, `npm run smoke:rag-upstream-prompt-budget` |
| Renderer | feature 연결, 대화 레이아웃과 변경 미리보기, Markdown sanitization | `npm run smoke:renderer-architecture`, `npm run smoke:conversation-grid`, `npm run smoke:markdown-security` |

## 22. 상세 프로세스

### 22.1 자료 수집에서 답변까지

1. 사용자가 Knowledge의 새 Wiki 편집기에 직접 작성하거나 자료를 가져온다.
2. 가져온 자료는 입력 스냅샷·첨부·작성 중 세션으로 보존한다. 새 raw 문서는 만들지 않는다.
3. 선택적으로 AI 구성·검수를 수행한 뒤 사용자가 Wiki를 저장한다.
4. Wiki page 변경은 search projection queue에 기록되고 LanceDB active generation에 반영된다.
5. Chat에서 질문이 들어오면 IPC 사전 준비 또는 채팅 서비스가 `prepareRag()`를 호출한다.
6. Wiki/MCP 병렬 검색 후 모델 토큰 예산 안에서 context package를 만든다.
7. 채팅 서비스가 upstream body를 budget에 맞춰 조립한다.
8. upstream 응답이 renderer에 표시된다.
9. citation trace와 thread history가 저장된다.

### 22.2 Agentic 작업 실행

1. 사용자가 Agentic 화면에서 workspace를 선택한다.
2. 데스크톱 renderer가 workspace id와 task prompt를 `agentic:start-run` IPC로 보낸다.
3. 해당 진입점이 workspace registry와 thread model을 검증하고 run service를 시작한다.
4. `src/agentic/codexRunService.ts`가 현재 권한과 MCP 설정에 맞는 연결을 확보하고 스레드를 시작하거나 재개한다.
5. 사용자 입력과 필요한 검색 근거를 전달해 Codex 턴을 시작한다.
6. Codex가 도구를 실행하고 SSH나 KB 등록 등 앱 도구는 등록된 핸들러로 호출한다.
7. 사용자 승인이 필요한 경우 `agentic:decide-approval`로 원래 대기 요청에 응답한다. `agentic:resume-run`은 같은 실행의 상태를 반환하는 호환 진입점이다.
8. 턴과 해당하는 Goal의 상태, 답변·계획·도구 이벤트, native thread/turn ID를 저장한다.

### 22.3 Search projection

1. Wiki page 생성/수정이 `search_index_sync_queue`에 revision/hash와 upsert를 넣는다.
2. 기본 `after_commit` 모드는 짧은 delay 동안 write를 병합하고 search projection utility process를 지연 시작한다.
3. utility process가 SQLite queue를 batch로 읽고 tokenizer-aware chunk를 만든다.
4. 첫 단계에서 LanceDB chunk/edge/head를 commit해 lexical 검색 가능 상태를 만들고 vector mask만 queue에 남긴다.
5. 둘째 단계에서 embedding cache를 조회하고, 누락 text는 CPU 최대 8개 및 token 상한 안의 동적 batch로 shared embedding host에 `index` priority RPC를 보낸다. 메모리 압력 오류는 batch를 절반으로 줄여 재시도한다.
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
| Upstream 미설정 | 모델 목록은 fallback catalog를 반환하고 Provider completion은 upstream 미설정 안내의 로컬 mock 응답을 반환하며 history에 `source: mock`으로 남김. 연결 실패를 성공한 추론으로 대체하는 기능과 구분 | `src/modelCatalog.ts`, `src/chatService.ts` |
| 검색 갱신 | 저장과 projection은 비동기. manual 모드나 embedding 실패·queue 지연 시 저장 직후 최신 semantic 결과가 보장되지 않음 | `src/wikiSearchProjection.ts`, `src/wikiSearchProjectionHost.ts` |
| 검색 deadline | 900ms는 공통 검색 대기 예산. 동기 JS·중단 불가 native I/O·앱 전체 응답 시간의 hard SLA가 아님 | `src/searchBudget.ts`, `src/ragPreparationService.ts` |
| 검색 결과 | Top-K는 최대 수이며 관련 문서·현재 revision·장치 상태·모델 입력 예산에 따라 실제 포함 수가 작아질 수 있음 | `src/wikiSearchFusion.ts`, `src/ragContextBudget.ts` |
| Wiki 원본·초안 | raw source·입력 스냅샷·작성 중 초안은 기본 RAG에서 제외. 일부 구버전 API/field는 기존 데이터 호환용 | `src/wikiStore.ts`, `src/knowledge/importService.ts` |
| 구성 버전 | 기본 `composeWikis`는 v5 Codex 작성. v2~v4 초안과 기존 검수 데이터를 지원 | `src/knowledge/wikiComposer.ts`, `src/knowledge/importService.ts` |
| Terminal backend | Codex native 명령 도구. 로컬과 SSH 실행 위치를 분리 | `src/agentic/codexRunService.ts` |
| SSH 범위 | 로컬 Codex, SFTP, Admin 승인 방식에 따른 셸 실행. 원격 이미지 미리보기는 미지원 | `src/agentic/codexSshTools.ts` |
| 검증 의미 | 모델 답변·턴 종료와 실제 동작 검증 성공을 구분 | `src/agentic/completionStatus.ts`, `src/knowledge/reviewVerification.ts` |
| 재시작·복구 | durable session/queue/checkpoint로 이력 조회·부분 재개 가능. 메모리 job 목록과 실행 프로세스가 앱 재시작 뒤 그대로 살아나는 계약은 없음 | `src/jobManager.ts`, `src/knowledge/importService.ts`, `src/agentic/desktopRunCoordinator.ts` |

이 표는 현재 코드의 지원 범위를 설명한다. 향후 기능 약속이나 성능 보장으로 사용하지 않는다. 요구사항 변경은 [PRD](./prd.md), 사용자 절차는 [매뉴얼](./manual.md), 설정 숫자 기준은 [런타임 기준표](./docs/runtime-reference.md)와 함께 관리한다.
