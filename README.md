# Local RAG Electron


- 패키지: `local-rag-electron`
- 현재 버전: `0.5.30`
- 문서 기준일: `2026-06-10`
- 주요 기술: Electron, TypeScript, SQLite FTS5, LanceDB, Transformers.js, React, OpenAI-compatible API
- 관련 문서: [사용자 매뉴얼](./manual.md), [제품 요구사항](./prd.md)

## 핵심 개념

이 앱은 원본 자료와 답변 근거를 분리해서 다룹니다.

- `raw` source는 아직 검토되지 않은 원본 자료입니다.
- `wiki` page는 사용자가 검토하거나 앱이 생성한, 답변 근거로 쓸 수 있는 정리된 지식입니다.
- Workspace RAG 채팅은 기본적으로 `wiki` page만 검색합니다.
- raw source는 Knowledge에서 직접 Wiki page로 만들거나 LLM materialize로 정리한 뒤 답변 근거로 사용합니다.

이 구조는 "원본을 곧바로 답변에 섞는" 방식보다 느릴 수 있지만, 근거 신뢰도와 재사용성을 높이는 쪽을 우선합니다.

## 주요 기능

- 로컬 OpenAI 호환 Provider 서버
- OpenAI-compatible upstream 모델 카탈로그 조회와 채팅 중계
- 모델별 OpenAI 요청 변환, tool call 전략, JSON fallback 지원
- SQLite 기반 LLM Wiki 저장소
- Wiki page, raw source, folder, tag, category, sort order 관리
- Markdown folder import와 Wiki Markdown export
- raw source와 Wiki Markdown 지식을 단일 ZIP으로 내보내고 복원하는 KB ZIP export/import
- raw source 직접 Wiki화, LLM materialize, 긴 문서 chunk materialize
- Workspace Wiki RAG 채팅과 streaming 응답
- 대화 thread 저장과 최근 thread 복원
- `[D1]` 형식 citation, citation modal, citation audit 요약
- BM25, trigram, graph expansion, optional semantic vector 검색
- Bundled multilingual E5 embeddings와 LanceDB ANN vector index
- ONNX Runtime 기반 local GTE CPU rerank
- context budget, adaptive context window, LLM-only context compaction, long-context synthesis
- Provider-level Agentic tool loop with step-scoped reasoning, folded command/result transcript, approval resume, file/terminal/process/memory/session tools
- Knowledge analysis job으로 중복, 요약, entity/topic 분석 및 Wiki writeback
- Admin 연결/RAG/History/고급 설정, runtime status, vector status
- smoke script 중심 검증 체계

## 빠른 시작

### 1. 의존성 설치

```bash
npm install
```

`postinstall` 단계에서 TypeScript 빌드와 Electron ABI용 native module 재빌드가 함께 실행됩니다. native module 오류가 나면 아래 명령을 다시 실행합니다.

```bash
npm run rebuild:native
```

### 2. 개발 실행

```bash
npm run start
```

`npm run start`는 먼저 `npm run build`를 실행한 뒤 Electron 앱을 엽니다.

### 3. Admin에서 upstream 연결

앱이 열리면 `Admin`으로 이동해 다음 값을 설정합니다.

1. upstream `Base URL`을 입력합니다.
2. token이 필요한 서버라면 upstream token을 저장합니다.
3. `모델 동기화`로 모델 목록을 가져옵니다.
4. 기본 모델을 선택하고 설정을 저장합니다.

Base URL에는 endpoint를 제외한 upstream 서버 기준 URL을 입력합니다. 예를 들어 `http://host:port` 또는 reverse proxy prefix가 있다면 `http://host:port/proxy`처럼 저장합니다. Workspace, Wiki materialize, agentic 분석, 모델 동기화는 이 Base URL 뒤에 Admin `API Paths`의 경로를 붙여 호출합니다.

Admin의 `API Paths`에서 Provider 내부 route와 upstream 모델 목록 매핑 경로를 조정할 수 있습니다. 기본값은 OpenAI 호환 `GET /v1/models`, `POST /v1/chat/completions`, loopback Wiki REST `POST /v1/wiki/docs`, `POST /v1/wiki/query`입니다.

### 4. Knowledge에 자료 추가

Knowledge 화면에서 자료를 넣는 방법은 세 가지입니다.

- `Sources`에서 raw source를 직접 추가합니다.
- raw source를 선택해 직접 Wiki page로 저장합니다.
- Markdown folder import로 `.md` 파일들을 Wiki page로 가져옵니다.
- KB 패널의 KB ZIP 내보내기/가져오기로 raw source, Wiki Markdown, 주요 metadata/source link를 백업하고 복원합니다.

raw source는 원본 보관층입니다. Workspace의 기본 RAG 답변에 곧바로 들어가지 않으므로, 답변 근거로 쓰려면 Wiki page로 정리해야 합니다.

### 5. Workspace에서 질문

Workspace의 `대화` 모드에서 질문을 입력합니다. 기본 설정은 `Wiki RAG`가 켜져 있으며, 검색된 Wiki page가 context로 삽입되고 답변에는 `[D1]`, `[D2]` 같은 citation이 붙을 수 있습니다.

## 화면 구성

### Workspace

Workspace는 실제 작업 화면입니다.

- `대화`: Wiki RAG 기반 채팅
- 모델 선택, 모델 새로고침, stream on/off
- RAG on/off, Wiki Top-K 조정
- `Balanced`, `Deep Wiki`, `Fast` preset
- RAG trace와 citation 확인
- 실행 중 채팅 또는 job 취소

Preset 기본값:

| Preset | Wiki Top-K | 용도 |
| --- | ---: | --- |
| `Balanced` | 20 | 일반 질문 |
| `Deep Wiki` | 30 | 더 넓은 근거 탐색 |
| `Fast` | 8 | 빠른 응답 |

### Knowledge

Knowledge는 LLM Wiki와 원본 자료를 관리합니다.

- Wiki page 목록, 검색, 상세 보기
- Wiki page 생성, 수정, 이동, 삭제, 정렬
- folder 생성, 이름 변경, 삭제
- tag, category, source 기준 필터
- raw source 추가, 교체, 삭제
- raw source에서 직접 Wiki page 생성
- LLM materialize로 raw source를 Wiki 문서로 변환
- Markdown folder import
- KB ZIP export/import
- Wiki link, backlink, claim, evidence 확인

### Admin

Admin은 런타임 연결과 기본 정책을 관리하는 화면입니다.

- upstream Base URL, token, 기본 모델 설정
- Provider와 upstream model catalog endpoint 경로 설정
- 모델 catalog 동기화와 모델 profile 확인
- Provider API timeout 설정
- RAG context budget, Wiki Top-K 설정
- semantic vector 상태와 내장 embedding runtime 확인
- vector drain, repair resync, explicit full rebuild
- local rerank model과 재정렬 튜닝 설정
- history review
- runtime status와 vector status 요약
- logging level, rotate 정책, reverse packing 고급 설정

Context compaction은 기본적으로 켜져 있으며 `contextCompactionEnabled=false`로 끌 수 있습니다. 현재 Admin UI에는 compaction 세부 조정 필드가 없고, 설정 파일/런타임 설정 값으로만 제어합니다. 압축은 upstream LLM 런타임을 사용하는 방식만 지원하고, 별도 `targetChars`나 `maxDocs` 설정은 없습니다. 압축 대상 문서 수는 selected Top-K hit 수와 같고, per-doc target chars는 context capacity error에서 확인한 사용 가능 token 예산으로 동적 계산됩니다.

## 프로젝트 구조

```text
.
├─ main.ts                         # Electron main process bootstrap
├─ preload.ts                      # 안전한 renderer bridge(window.appApi)
├─ renderer/
│  ├─ app.ts                       # Workspace, Knowledge, Admin UI
│  ├─ chat-markdown-viewer.tsx     # 채팅 Markdown viewer 원본
│  ├─ index.html
│  ├─ styles.css
│  └─ assets/
├─ src/
│  ├─ providerServer.ts            # OpenAI 호환 Provider와 Wiki REST API
│  ├─ ipc.ts                       # renderer-main IPC 계약과 worker job orchestration
│  ├─ config.ts                    # runtime config 기본값, merge, validation
│  ├─ apiPaths.ts                  # Provider/upstream endpoint path 기본값과 검증
│  ├─ secretStore.ts               # provider key와 upstream token 암호화 저장
│  ├─ sqliteDb.ts                  # 공용 SQLite 연결, WAL/maintenance
│  ├─ historyStore.ts              # SQLite 기반 chat thread 저장
│  ├─ wikiStore.ts                 # SQLite Wiki, FTS, import/export, materialize
│  ├─ wikiVectorStore.ts           # embedding 호출과 LanceDB vector index
│  ├─ wikiReranker.ts              # Transformers.js local rerank
│  ├─ contextAssembler.ts          # citation context packing
│  ├─ contextCompactor.ts          # 긴 context 압축
│  ├─ llmClient.ts                 # OpenAI 호환 LLM 호출 공통 유틸
│  ├─ modelCatalog.ts              # upstream 모델 목록 정규화
│  ├─ openAi*Transform.ts          # 모델별 메시지, token, tool schema 변환
│  ├─ agentic/                     # workspace-scoped Agentic runtime
├─ resources/
│  ├─ prompts/                     # runtime prompt templates
│  ├─ THIRD_PARTY_MODELS.md
│  └─ licenses/
├─ scripts/                        # build, packaging, smoke scripts
├─ build/                          # 생성 산출물
├─ dist/                           # 패키징 산출물
└─ output/                         # 평가/실행 산출물
```

`build/`, `dist/`, `output/`은 생성 산출물입니다. 채팅 Markdown viewer를 수정할 때는 `build/renderer/chat-markdown-viewer.bundle.js`가 아니라 `renderer/chat-markdown-viewer.tsx`를 수정하고 아래 명령을 실행합니다.

```bash
npm run build:chat-viewer
```

## Agentic workspace runtime

Agentic 기능은 일반 Chat 화면의 토글이 아니라 별도 `Agentic` 화면에서 실행합니다. 기존 `Workspace` 표시는 사용자 화면에서 `Chat`으로 바뀌며, Chat은 Wiki RAG 기반 대화와 history를 담당합니다.

Agentic 실행 전에는 반드시 workspace 폴더를 선택해야 합니다. 선택된 폴더는 Private Agent의 `TERMINAL_CWD`/기본 `workdir`에 대응하며, renderer와 provider 요청은 절대 경로 대신 `workspace_id`를 사용합니다. Provider는 `metadata.agentic.enabled: true` 요청에서 `metadata.agentic.workspace_id`가 없거나 registry에 없으면 `agentic_workspace_required` 또는 `agentic_workspace_not_found`로 거부합니다.

Agentic 상태는 workspace 폴더가 아니라 앱 data 아래 중앙 home에 저장됩니다.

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

Workspace 폴더에는 portable identity와 policy만 둡니다.

```text
<workspace>/
  .agentic/
    workspace.json
    policy.json
    .gitignore
```

기본 policy는 `readRoots: ['.']`, `writeMode: 'ask'`, `executeMode: 'ask'`이며 `.env`, `.git`, `node_modules`, `dist`, `build` 같은 경로와 workspace 밖 symlink escape를 차단합니다. File write, patch, terminal/process 실행은 기본적으로 approval 요청으로 남고, policy가 `allow`일 때만 즉시 실행됩니다.

현재 Agentic runtime은 Private Agent 방식에 맞춰 workspace context, prompt snapshot, memory, session_search, file tools, terminal/process tools, approval store, 중앙 session DB를 사용합니다.

승인이 필요한 write/patch/terminal 작업은 approval record에 `runId`, `sessionId`, `toolCallId`, `toolName`, `arguments`, `cwd`, `workspaceId`, `replayResult`를 남깁니다. Renderer는 `agentic:decide-approval`로 승인 여부만 기록하고, 승인된 작업은 `agentic:resume-run`으로 저장된 session message와 tool result를 이어 붙여 재개합니다.

Agentic 출력은 provider의 `agentic_event`를 renderer에서 step별 transcript segment로 재구성해 표시합니다. Reasoning은 `reasoning_delta`만 모아 step별 Markdown 블록으로 렌더링하고, 일반 답변은 `assistant_text`에만 표시합니다. 모델이 선택한 tool call은 `command`, 실행 로그와 반환값은 `tool_result`로 분리하며 둘 다 기본 folded 상태입니다. `recovery`, `error`, `approval`도 같은 assistant message 안의 compact segment로 표시합니다.

실행 상태는 단순히 `state.agenticRunning` 하나로 판단하지 않습니다. renderer는 active run status, stream request id, pending approval, provider stream `[DONE]`, `startAgenticRun`/`resumeAgenticRun` 반환 status를 함께 보아 `running`, `waiting_approval`, `completed`, `failed`, `canceled`를 구분합니다. 승인 대기 중에는 새 실행 버튼이 다시 활성화되어 종료처럼 보이면 안 됩니다.

Admin의 `Always allow approvals`가 켜진 새 run에서는 file/terminal/process approval gate가 즉시 통과됩니다. 이미 생성된 pending approval이나 과거 실행 기록을 소급 변경하지는 않습니다.

세션 DB는 streaming `reasoning_delta`, `text_delta`, `step_text_delta`를 type/step/section 단위로 먼저 합친 뒤 저장 cap을 적용합니다. 따라서 긴 실행에서도 reasoning 앞부분이나 최종 답변이 이벤트 cap 때문에 사라지면 안 됩니다. 완료/실패 run은 event transcript가 있어도 `final_text`, `run.finalText`, `run.error`를 별도 segment로 보존하되, 이미 streaming text와 동일한 최종 답변은 중복 렌더링하지 않습니다.

Agentic smoke는 다음 명령으로 개별 검증할 수 있습니다.

```bash
npm run smoke:agentic-rendering
npm run smoke:agentic-workspace-ui
npm run smoke:agentic-session-db
npm run smoke:agentic-runtime-loop
npm run smoke:agentic-file-tools
npm run smoke:agentic-recovery-repeat
npm run smoke:agentic-hermes-parity
npm run smoke:agentic-approval-resume
npm run smoke:agentic-tool-executor-preflight
npm run smoke:agentic-file-staleness
npm run smoke:agentic-v4a-patch
npm run smoke:agentic-transport-recovery
npm run smoke:agentic-process-lifecycle
npm run smoke:agentic-delegate-lineage
npm run smoke:agentic-ui-encoding
```

## Provider API

기본 Provider 주소:

```text
http://127.0.0.1:17373
```

인증:

```text
Authorization: Bearer <providerKey>
```

Provider key는 `data/secrets/provider_key.bin`에 암호화 저장됩니다. 개발 중 확인이 필요하면 아래 명령을 사용합니다.

```bash
npm run read:provider-key
```

지원 endpoint:

- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /v1/wiki/docs` - local loopback 전용
- `POST /v1/wiki/query` - local loopback 전용

위 경로는 기본값이며 `data/app-config.json`의 `apiPaths` 또는 Admin `API Paths`에서 바꿀 수 있습니다. Base URL은 불변 기준 URL로 저장하고, 모델 catalog 조회는 `upstreamModelCatalogPath`, chat 호출은 `upstreamChatCompletionsPath`를 붙여 사용합니다.

모델 목록:

```bash
curl http://127.0.0.1:17373/v1/models \
  -H "Authorization: Bearer <providerKey>"
```

Chat completions:

```bash
curl http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <providerKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-mvp-model",
    "stream": false,
    "messages": [
      { "role": "user", "content": "Wiki 내용을 근거와 함께 요약해줘" }
    ],
    "metadata": {
      "rag": { "enabled": true, "doc_top_k": 20 }
    }
  }'
```

Provider는 OpenAI-compatible `/models`와 `/chat/completions` 흐름을 제공합니다. Responses API, Files API, Embeddings API의 외부 Provider endpoint는 현재 제공하지 않습니다. Wiki semantic vector index는 기본적으로 bundled `intfloat/multilingual-e5-small` local embedding을 사용합니다.

## 검색과 RAG

Wiki 검색은 여러 신호를 합쳐 문서를 정렬합니다.

1. 질문에서 phrase, UUID, CVE, MITRE ATT&CK ID, STIX-like ID, 특수문자 포함 token을 추출합니다.
2. SQLite FTS5 BM25로 `title`, `summary`, `body_text`, `body_markdown`, `tags_text`를 검색합니다.
3. trigram FTS로 특수문자와 식별자 검색을 보강합니다.
4. Bundled multilingual E5 local embeddings와 LanceDB semantic search를 추가합니다.
5. link, backlink, shared evidence, tag 기반 graph expansion을 추가합니다.
6. local cross-encoder rerank를 적용합니다.
7. context budget과 요청 Top-K를 적용해 `[D#]` citation context로 조립합니다.

Semantic vector는 기본 ON입니다. `wiki.embeddingProvider` 기본값은 `local_transformers`이고, 내장 모델은 `intfloat/multilingual-e5-small` (384 dims)로 고정됩니다. query 입력은 `query:`, 문서 chunk 입력은 `passage:` prefix를 붙이고 E5 tokenizer 기준 512 token 이하로 자릅니다. `auto` device는 WebGPU fp32를 먼저 시도하고 실패하면 CPU q8, CPU fp32 순서로 fallback합니다. fallback 결과는 저장 설정으로 쓰지 않고 runtime 상태로만 표시합니다. 모델 파일이 없으면 Admin에서 missing model로 표시되고 BM25/trigram fallback은 계속 동작합니다. Admin의 `Repair resync`는 누락/변경 문서만 다시 처리하고, `Full rebuild`는 사용자가 명시적으로 눌렀을 때만 전체 vector table을 재생성합니다.

Local rerank는 항상 적용됩니다. 기본 모델은 `onnx-community/gte-multilingual-reranker-base`이며, tokenizer는 Transformers.js를 사용하고 q8 ONNX session은 `onnxruntime-node`로 CPU에서 직접 실행합니다. 모델 자체는 8192 token까지 지원하지만, 노트북 latency를 우선해 기본 `rerankMaxLength`는 512로 유지합니다. 런타임 원격 모델 다운로드는 비활성화됩니다.

## Agentic 도구

Provider-level agentic mode는 요청 metadata에 아래 값이 있을 때만 동작합니다.

```json
{
  "metadata": {
    "agentic": { "enabled": true }
  }
}
```

Workspace 일반 대화는 기본적으로 agentic mode를 켜지 않습니다. Agentic tool registry는 Wiki/RAG 조회 도구와 함께 approval-gated file write, patch, terminal/process, memory, session search, skills, delegation 도구를 제공합니다.

Streaming agentic 호출은 일반 answer delta와 별개로 `agentic_event` SSE를 보냅니다. UI는 이 이벤트를 `step_header`, `reasoning`, `assistant_text`, `command`, `tool_result`, `approval`, `recovery`, `error` segment로 복원합니다. Debug 시에는 app log의 stream payload, `data/agentic/state.sqlite`의 `runs.events_json`/`final_text`, renderer DOM의 `data-agentic-segment-kind`를 함께 확인합니다.

- `rag_retrieve`
- `wiki_search`
- `wiki_search_docs`
- `wiki_search_chunks`
- `wiki_read_chunk`
- `wiki_read_neighbors`
- `raw_search_sources`
- `wiki_get_doc`
- `conversation_context`

파일 수정, shell 실행, 임의 네트워크 요청 도구는 제공하지 않습니다.

## 데이터 저장 위치

앱 데이터는 저장소 루트가 아니라 실행 파일 기준 data 폴더에 저장됩니다.

```text
dirname(process.execPath)/data
```

portable 실행에서는 `PORTABLE_EXECUTABLE_DIR` 아래의 `data/`를 사용합니다.

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| Provider key | `data/secrets/provider_key.bin` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| local master key | `data/secrets/local_secret_key.bin` |
| 채팅 history | `data/llm_wiki.sqlite` |
| Agentic session DB | `data/agentic/state.sqlite` |
| Agentic approvals/processes | `data/agentic/approvals.json`, `data/agentic/processes/` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| Knowledge analysis 결과 | `data/analysis/<jobId>/` |
| RAG 평가 결과 | `output/rag_eval/` |

upstream token과 provider key는 config JSON에 저장하지 않고 local AES-GCM secret file로 저장합니다.

## 개발 명령

설치:

```bash
npm install
```

전체 빌드:

```bash
npm run build
```

Node/Main 빌드:

```bash
npm run build:node
```

Renderer 번들:

```bash
npm run build:renderer
```

Markdown viewer 번들:

```bash
npm run build:chat-viewer
```

개발 실행:

```bash
npm run start
```

패키징:

```bash
npm run dist:win
npm run dist:win:portable
npm run dist:win:zip
npm run dist:linux
```

## 검증

전체 smoke:

```bash
npm run smoke:all
```

자주 쓰는 개별 smoke:

```bash
npm run smoke:config
npm run smoke:provider:validate
npm run smoke:ipc-contract
npm run smoke:electron-security
npm run smoke:history
npm run smoke:context
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-vector-sync
npm run smoke:wiki-rag-worker
npm run smoke:wiki-import-folder
npm run smoke:wiki-kb-zip
npm run smoke:wiki-rest-api
npm run smoke:agentic-rendering
npm run smoke:agentic-workspace-ui
npm run smoke:agentic-session-db
npm run smoke:agentic-runtime-loop
npm run smoke:agentic-file-tools
npm run smoke:agentic-recovery-repeat
npm run smoke:agentic-tool-validation
npm run smoke:agentic-loop
npm run smoke:knowledge-analysis
npm run smoke:rag-eval-suite
npm run smoke:admin-diagnostics-ui
```

실제 모델 다운로드와 네트워크가 필요한 검증:

```bash
npm run smoke:wiki-reranker-real
npm run smoke:rag-chat-40-docs:real
npm run smoke:rag-chat-40-docs:real-natural
```

새 smoke script는 `scripts/smoke-<area>.ts` 형식을 따르고, 실패 시 `SMOKE FAIL:` 메시지와 비정상 종료 코드를 남겨야 합니다.

## 보안 기준

- Electron `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`를 유지합니다.
- renderer는 `preload.ts`의 `window.appApi`만 통해 main process와 통신합니다.
- Provider key와 upstream token은 commit하지 않습니다.
- token은 `app-config.json`에 저장하지 않습니다.
- Wiki REST API는 loopback 전용입니다.
- Wiki REST API payload에서 token, api key, baseUrl, headers 같은 runtime 연결 값은 거부합니다.
- raw source와 approved Wiki page의 trust boundary를 유지합니다.
- agentic 도구는 workspace policy와 approval gate를 통과한 범위에서만 write/execute를 허용합니다.

## 기여 가이드

코드 스타일은 기존 TypeScript 스타일을 따릅니다.

- CommonJS module
- 2칸 들여쓰기
- 세미콜론
- 작은따옴표
- 함수와 변수는 `camelCase`
- React 컴포넌트는 `PascalCase`
- script 파일명은 `scripts/smoke-<area>.ts`처럼 kebab-case

커밋 메시지는 최근 히스토리에 맞춰 `feat:`, `feat(scope):`, `refactor:`, `docs:`, `chore:` 형식을 권장합니다.

## 문제 해결

### 앱이 시작되지 않습니다

`data/logs/bootstrap-error.log`를 확인합니다. native module 또는 permission 문제가 있으면 아래 명령을 먼저 시도합니다.

```bash
npm run rebuild:native
```

### 모델 목록이 비어 있습니다

Admin에서 Base URL, token, token 저장 상태를 확인합니다. Base URL에는 endpoint를 제외한 서버 기준 URL을 입력하고, `API Paths`의 upstream models/chat 경로가 실제 서버 규약과 맞는지 확인합니다.

### 답변이 mock처럼 보입니다

upstream Base URL이나 기본 모델이 비어 있거나 호출에 실패했을 수 있습니다. Admin의 runtime status와 `data/logs/app.log`를 확인합니다.

### Wiki 검색 결과가 부족합니다

먼저 Wiki page가 active 상태인지 확인하고 `npm run smoke:wiki-query`를 실행합니다. semantic vector는 기본 ON이므로 bundled multilingual E5 모델 파일, LanceDB index 상태, vector repair/full rebuild 상태도 확인합니다.

### Semantic vector가 동작하지 않습니다

`wiki.embeddingProvider` 기본값은 `local_transformers`입니다. Bundled multilingual E5 모델 파일, LanceDB native module, vector queue/reindex 이유, WebGPU fallback 상태를 Admin에서 확인하세요.

### Local rerank가 느립니다

rerank는 CPU에서 query-document pair를 다시 scoring합니다. 느리면 `rerankCandidateLimit`, `rerankBatchSize`, `rerankMaxLength`를 줄이세요.

### raw source가 채팅 근거로 바로 쓰이지 않습니다

정상 동작입니다. raw source는 미검토 원본입니다. Knowledge에서 Wiki page로 정리한 뒤 질문하세요.
