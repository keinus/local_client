# Local RAG Electron Specification

이 문서는 `local-rag-electron` `0.5.30` 코드 기준으로 작성한 제품/기능 specification이다.

- 문서 기준일: `2026-06-10`
- 코드 기준: `main.ts`, `preload.ts`, `renderer/`, `src/`, `resources/prompts/`, `scripts/`
- 관련 문서: [README](./README.md), [사용자 매뉴얼](./manual.md)
- 생성 산출물 제외: `build/`, `dist/`, `output/`, `node_modules/`

## 1. 제품 정의

Local RAG Electron은 로컬 데스크톱에서 원본 자료를 저장하고, 검토된 Wiki 문서로 정리한 뒤, OpenAI 호환 Provider API와 Workspace UI를 통해 Wiki 근거 기반 LLM 답변을 생성하는 Electron 애플리케이션이다.

제품은 다음 하위 시스템으로 구성된다.

| 영역 | 주요 파일 | 책임 |
| --- | --- | --- |
| Electron shell | `main.ts`, `preload.ts` | 앱 부트스트랩, 보안 설정, preload bridge, Provider/IPC 시작 |
| Renderer UI | `renderer/app.ts`, `renderer/chat-markdown-viewer.tsx`, `renderer/styles.css` | Workspace, Knowledge, Admin 화면과 Markdown/citation 렌더링 |
| Provider gateway | `src/providerServer.ts` | OpenAI 호환 `/v1/models`, `/v1/chat/completions`, loopback Wiki REST API |
| API path config | `src/apiPaths.ts` | Provider route와 upstream endpoint 매핑 기본값, 검증, suffix 치환 |
| Wiki/RAG engine | `src/wikiStore.ts`, `src/wikiVectorStore.ts`, `src/wikiReranker.ts`, `src/workers/ragWorker.ts` | SQLite Wiki, FTS, semantic vector, rerank, RAG context 조립 |
| Model compatibility | `src/modelCatalog.ts`, `src/openAi*Transform.ts`, `src/llmClient.ts` | upstream endpoint 탐색, 모델 profile 추론, 메시지/tool/body 변환 |

핵심 제품 원칙은 `raw source`와 `approved Wiki page`를 분리하는 것이다. `raw`는 원본 보관층이며, Workspace RAG와 agentic Wiki 도구는 기본적으로 `wiki` layer의 active 문서만 답변 근거로 사용한다. raw source는 직접 Wiki 문서로 만들거나 LLM materialize를 거쳐야 기본 답변 근거가 된다.

## 2. 목표와 비목표

### 2.1 목표

- 로컬 파일/문서 지식을 raw source와 Wiki page로 관리한다.
- OpenAI-compatible upstream 서버를 하나의 local Provider endpoint로 감싼다.
- Workspace 채팅에서 Wiki RAG, citation, trace, history를 제공한다.
- Knowledge 화면에서 Wiki 문서, raw source, folder, import/export, materialize를 관리한다.
- Admin 화면에서 upstream 연결, token, 기본 모델, RAG budget, vector, rerank, history review, 고급 연결/로그 설정을 관리한다.
- 주요 동작은 `scripts/smoke-*.ts` 중심으로 반복 검증한다.

### 2.2 비목표

- 멀티유저 권한 모델
- 원격 서버형 배포와 외부 인증 서버
- OpenAI Responses API, Files API
- 외부 client용 Embeddings endpoint
- 임의 shell 실행 tool, 임의 파일 수정 tool, 임의 browsing tool
- raw source를 기본 Workspace RAG context에 직접 주입
- 앱 재시작 후에도 이어지는 영구 job queue

## 3. 실행 구조

### 3.1 Bootstrap

`main.ts`는 `app.whenReady()`에서 다음 순서로 초기화한다.

1. `resolveDataRoot()`로 `dirname(process.execPath)/data` 또는 portable `PORTABLE_EXECUTABLE_DIR/data`를 결정한다.
2. `assertInstallDirWritable()`로 data root 쓰기 가능 여부를 확인한다.
3. `ensureDataLayout()`로 `logs`, `secrets`, `doc_kb`, `wiki_assets`, `wiki_vectors`, `lancedb/wiki_vectors`를 생성한다.
4. `loadRuntimeConfig()`로 설정을 읽고 기본값을 병합한다.
5. `loadOrCreateProviderKey()`로 Provider key를 secret store에서 읽거나 생성한다.
6. `createLogger()`, `createHistoryStore()`, `createRuntimeState()`를 만든다.
7. `startProviderServer()`로 local Provider를 시작한다.
8. `registerIpc()`로 renderer-main IPC를 등록한다.
9. BrowserWindow를 생성하고 `renderer/index.html`을 로드한다.

초기화 실패 시 `data/logs/bootstrap-error.log`에 stack을 기록하고, LanceDB load 오류, secret 복호화 오류, 권한 오류는 사용자 친화적 메시지로 분기한다.

### 3.2 Electron 보안 기본값

BrowserWindow는 다음 값을 유지해야 한다.

- `contextIsolation: true`
- `sandbox: true`
- `nodeIntegration: false`
- `webSecurity: true`
- renderer는 `preload.ts`가 노출하는 `window.appApi`만 사용한다.
- `will-navigate`는 항상 차단한다.
- 새 창/외부 열기는 `ALLOWED_EXTERNAL_ORIGINS` 환경변수에 들어 있는 `http/https` origin만 `shell.openExternal()`로 허용한다.

### 3.3 Preload bridge

`preload.ts`는 `window.appApi`에 IPC invoke 함수와 streaming listener를 노출한다.

주요 group:

- 앱/설정: `getStatus`, `getPromptResource`, `selectDirectory`, `getRuntimeConfig`, `saveRuntimeConfig`
- Provider: `testChat`, `listProviderModels`, `abortChat`, `onChatStream`
- History: `listHistory`, `listHistoryThreads`, `setActiveHistoryThread`, `historyMeta`
- Wiki: `wikiInit`, `wikiStats`, `wikiListDocs`, `wikiGetDoc`, `wikiCreateDoc`, `wikiUpdateDoc`, `wikiMoveDoc`, `wikiReorderDocs`, `wikiDeleteDoc`
- Folder: `wikiListFolders`, `wikiCreateFolder`, `wikiRenameFolder`, `wikiDeleteFolder`
- Raw/source: `wikiAddRawSource`, `wikiReplaceRawSource`, `wikiSuggestSplit`, `wikiMaterializeRawSource`
- Retrieval/query/export/vector: `wikiSearch`, `wikiRelated`, `wikiQuery`, `wikiExportMarkdown`, `wikiRetryVectorSync`, `wikiRebuildVectorIndex`

## 4. 데이터와 설정

### 4.1 Data root

런타임 데이터는 저장소 루트가 아니라 실행 파일 기준 data 폴더에 저장된다.

```text
dirname(process.execPath)/data
```

portable 실행에서는:

```text
%PORTABLE_EXECUTABLE_DIR%/data
```

주요 위치:

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| Provider key | `data/secrets/provider_key.bin` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| local master key | `data/secrets/local_secret_key.bin` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 | `data/logs/bootstrap-error.log` |
| 채팅 history | `data/llm_wiki.sqlite` |
| Agentic session DB | `data/agentic/state.sqlite` |
| Agentic approvals/processes | `data/agentic/approvals.json`, `data/agentic/processes/` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers cache | `data/models/transformers/` |
| Knowledge analysis 결과 | `data/analysis/<jobId>/` |

### 4.2 Runtime config

`src/config.ts`의 기본 설정:

| 영역 | 키 | 기본값 |
| --- | --- | --- |
| provider | `listenHost` | `127.0.0.1` |
| provider | `port` | `17373` |
| provider | `requestBodyMaxBytes` | `8388608` |
| provider | `upstreamTimeoutMs` | `600000` |
| provider | `rateLimitRpm` | `0` |
| upstream | `baseUrl` | `UPSTREAM_BASE_URL` 또는 빈 값 |
| upstream | `profileId` | `UPSTREAM_PROFILE_ID` 또는 `default` |
| upstream | `model` | `UPSTREAM_MODEL` 또는 빈 값 |
| rag | `enabledDefault` | `true` |
| rag | `contextMaxCharsTotal` | `64000` |
| rag | `contextDocsMaxChars` | `52000` |
| rag | `docTopKDefault` | `20` |
| rag | `contextCompactionEnabled` | `true` |
| rag | `contextCompactionTimeoutMs` | `20000` |
| rag | `longContextSynthesisEnabled` | `true` |
| rag | `longContextSynthesisMinDocs` | `24` |
| rag | `longContextSynthesisGroupSize` | `10` |
| rag | `longContextSynthesisGroupMaxTokens` | `4096` |
| rag | `longContextSynthesisFinalMaxTokens` | `8192` |
| wiki | `databaseFile` | `llm_wiki.sqlite` |
| wiki | `databaseMode` | `file` |
| wiki | `databaseFlushOnClose` | `true` |
| wiki | `databaseRevisionKeepLatestPerDoc` | `10` |
| wiki | `databaseEventRetentionDays` | `30` |
| wiki | `databaseEventKeepMin` | `1000` |
| wiki | `databaseHistoryRetentionDays` | `180` |
| wiki | `databaseHistoryKeepThreads` | `500` |
| wiki | `databaseHistoryMessagesPerThread` | `500` |
| wiki | `maxRawSourceChars` | `40000` |
| wiki | `maxWikiPageChars` | `40000` |
| wiki | `queryMaxPages` | `8` |
| wiki | `bm25Limit` | `20` |
| wiki | `semanticLimit` | `20` |
| wiki | `semanticSearchEnabled` | `true` |
| wiki | `semanticScoreThreshold` | `0.7` |
| wiki | `embeddingProvider` | `local_transformers` |
| wiki | `embeddingModel` | `onnx-community/embeddinggemma-300m-ONNX` |
| wiki | `embeddingDimensions` | `512` |
| wiki | `embeddingDevice` | `auto` |
| wiki | `embeddingDtype` | `q8` |
| wiki | `embeddingBaseUrl` | 빈 값 |
| wiki | `embeddingTokenEnv` | `UPSTREAM_BEARER_TOKEN` |
| wiki | `embeddingTimeoutMs` | `60000` |
| wiki | `vectorSyncMode` | `manual` |
| logging | `level` | `INFO` |
| logging | `rotateMaxBytes` | `20971520` |
| logging | `rotateMaxFiles` | `5` |

`saveRuntimeConfig()`는 secret 값을 제거하고 저장한다. `upstream.token`, `wiki.embeddingApiKey`, `wiki.embedding.apiKey`는 config JSON에 persist하지 않는다.

hot reload 대상은 provider timeout, RAG 설정, upstream 설정, vector/rerank 설정이다. provider listen host/port, body limit, rate limit처럼 현재 Admin UI가 노출하지 않는 값은 설정 파일을 직접 바꾸더라도 프로세스 재시작이 필요할 수 있다.

### 4.3 Secret store

`src/secretStore.ts`는 local AES-256-GCM scheme인 `local_aes_gcm_v1`을 사용한다.

- master key: `data/secrets/local_secret_key.bin`, 32 bytes base64
- Provider key: `provider_key.bin`, 없으면 24 bytes random hex 생성
- upstream token: `openwebui_token_<profile>.bin`
- legacy plain secret은 읽을 때 encrypted scheme으로 migration한다.
- legacy DPAPI scheme은 `legacy_secret_scheme_dpapi_unsupported` 오류로 처리한다.
- optional upstream token 복호화 실패는 앱 부트스트랩을 막지 않고 빈 token으로 처리한다.

## 5. UI Specification

### 5.1 Workspace

Workspace는 `renderer/app.ts`의 기본 작업 화면이다.

지원 기능:

- thread sidebar와 최근 thread 복원
- 모델 선택과 모델 목록 새로고침
- streaming on/off
- RAG on/off
- Wiki Top-K 조정
- session preset:
  - `Balanced`: Top-K `20`
  - `Deep Wiki`: Top-K `30`
  - `Fast`: Top-K `8`
- 채팅 전송, streaming delta 표시, reasoning delta 표시
- renderer cancel: `provider:abort-chat`
- RAG trace 요약과 debug panel
- citation click modal
- citation audit prelude
- agentic event prelude
- payload too large 대응을 위한 client-side history compaction attempt
- drag/drop 및 모바일/좁은 화면용 layout 상태 관리

채팅 전송 로직:

1. 현재 thread의 visible message를 payload message로 정규화한다.
2. Workspace answer policy prompt를 system message로 사용한다.
3. `metadata.thread_id`, `metadata.client_request_id`, `metadata.rag.enabled`, `metadata.rag.doc_top_k`를 포함한다.
4. streaming이면 `streamRequestId`를 만들고 `onChatStream`으로 delta/reasoning/ragTrace/agentic/done 이벤트를 받는다.
5. non-streaming이면 completion payload에서 assistant message를 추출한다.
6. `request_too_large`류 응답이면 최근 message를 보존하고 오래된 history를 summary system message로 압축해 재시도한다.

### 5.2 Knowledge

Knowledge는 Wiki page와 raw source를 관리한다.

지원 기능:

- Wiki/source tab
- 문서 목록, 검색, 상세 보기
- Wiki page 생성, 수정, 삭제, 이동
- sort order/category 기반 reorder
- folder 생성, rename, delete
- tag/category/source filter
- raw source 추가, 본문 교체, 삭제
- raw source split suggestion
- raw source 직접 Wiki page 생성
- raw source LLM materialize preview
- materialize 결과 편집 후 Wiki 저장
- Markdown folder import
- Markdown export
- KB ZIP export/import
- link, backlink, claim, evidence, source evidence 표시
- `schema.md`, `log.md` system document 관리

규칙:

- raw source는 immutable 문서로 취급하며 일반 update는 차단한다.
- raw source 교체는 기존 row 삭제 후 같은 path로 새 revision을 insert한다.
- raw source 교체 시 source revision/hash가 맞지 않는 evidence를 가진 Wiki 문서는 `stale` 처리한다.
- system page 중 `schema.md`, `log.md`는 move가 차단된다.
- folder 삭제는 선택 folder path 하위의 active raw/wiki 문서와 persisted child folder row를 함께 삭제한다.
- root folder인 `wiki`, `raw` 삭제는 차단한다.

### 5.3 Admin

Admin은 runtime 연결과 검색 기본 정책을 관리하는 compact console이다.

지원 기능:

- upstream Base URL, token 저장
- model catalog fetch와 fallback catalog 표시
- 기본 model 선택
- model profile/capability/warning 표시
- 기본 RAG 활성화, Wiki Top-K, 총/Wiki context budget 설정
- 검색 조립 고급값: reverse packing 설정
- semantic vector provider/model/dimensions/base URL/token env/timeout, score cutoff, support status
- vector drain, repair resync, explicit full rebuild
- local rerank model, candidate limit, batch size, max token, timeout, weight, remote download, dtype 설정
- history review
- API timeout 설정
- logging level/rotation 설정

Admin에서 노출하지 않는 항목:

- provider listen host/port, body limit, rate limit
- context compaction/long-context synthesis 세부값
- model override 편집
- raw config snapshot, raw job details, 별도 diagnostics page

`schema.md`, `log.md`는 저장소 system doc으로 유지하되 현재 Admin UI의 조작 대상은 아니다. Knowledge 화면은 system document를 로드하고 문서별 편집 가능 여부를 별도 정책으로 제한한다.

## 6. OpenAI-compatible Provider

### 6.1 Endpoint

기본 주소:

```text
http://127.0.0.1:17373
```

지원 endpoint:

- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /v1/wiki/docs` loopback 전용
- `POST /v1/wiki/query` loopback 전용

위 endpoint는 기본값이다. 실제 route는 `apiPaths.providerModelsPath`, `apiPaths.providerChatCompletionsPath`, `apiPaths.providerWikiDocsPath`, `apiPaths.providerWikiQueryPath` 설정으로 매개변수화되며 Admin `API Paths`에서 편집할 수 있다.

`/v1/models`와 `/v1/chat/completions`는 `Authorization: Bearer <providerKey>`를 요구한다. Wiki REST API는 반대로 Authorization header를 거부하고 loopback remote address만 허용한다.

### 6.2 Chat request validation

`POST /v1/chat/completions`는 다음을 검증한다.

- JSON object body
- `model` non-empty string
- `messages` non-empty array
- role: `system`, `user`, `assistant`, `tool`
- content: string 또는 text-only content part array
- `stream`: boolean
- `n`: positive integer, 단 `n > 1`은 미지원
- `temperature`: 0 이상 2 이하 number
- `top_p`: 0 초과 1 이하 number
- `max_tokens`: positive integer
- `stop`: string 또는 string array
- `metadata.rag.doc_top_k`: positive integer, Provider 내부 clamp 최대 `100`

request body는 `provider.requestBodyMaxBytes`를 초과하면 `413 request_too_large`로 거부한다. `rateLimitRpm`이 0보다 크면 remote address와 key hint 기준으로 minute window rate limit을 적용한다.

### 6.3 Chat processing flow

Provider의 일반 chat 흐름:

1. Provider key 인증
2. body validation과 rate limit
3. `thread_id`, `client_request_id`, `metadata.rag`, `metadata.agentic` 추출
4. user message를 history에 `submitted` 상태로 append
5. RAG enabled이고 agentic이 아니면 reusable/persistent `ragWorker` 호출
6. RAG trace를 `X-Rag-Trace` base64 JSON header로 설정
7. model profile을 resolve하고 upstream request body를 변환
8. agentic enabled이면 agentic loop 실행
9. stream이면 upstream SSE를 relay하고 continuation protocol을 적용
10. non-stream이면 upstream JSON을 받고 continuation/empty retry를 적용
11. 답변, rag trace, citation audit, reasoning metadata를 history에 저장
12. upstream 미설정 시 mock 응답을 반환

client disconnect 또는 renderer cancel은 AbortController로 upstream fetch/RAG worker에 전파한다.

### 6.4 Continuation protocol

tool request, response format, agentic mode가 아닌 일반 text chat에서는 continuation protocol을 사용할 수 있다.

- Provider가 request별 sentinel을 system message로 주입한다.
- finish reason이 `length`, `max_tokens`, `token_limit`, `model_length`이거나 sentinel이 감지되면 최대 `3`회 continuation한다.
- streaming과 non-streaming 모두 continuation을 지원한다.
- accumulated assistant text와 reasoning text를 합산한다.
- sentinel은 사용자 응답에서 제거한다.

### 6.5 Empty response retry

non-stream completion에서 assistant content가 비어 있으면 retry prompt를 붙여 최대 `2`회 재시도한다. 그래도 비어 있으면 upstream payload를 그대로 반환하거나 오류 처리 흐름을 따른다.

### 6.6 RAG upstream error fallback

RAG가 활성화된 non-stream 요청에서 upstream이 다음 조건으로 실패하면 fallback을 시도한다.

- 500, 502, 503, 504
- 400 또는 413이면서 context length/token/input too large/OOM 계열 메시지

fallback 전략:

- included docs가 long-context fallback threshold 이상이면 `long_context_synthesis_on_upstream_error`
- 아니면 `compact_retry_on_upstream_error`

compact retry는 상위 Top-K doc hit 전체를 upstream LLM으로 압축하고, 사용 가능 context token 수에서 per-doc target chars를 동적 계산한 뒤 다시 호출한다. 별도 max docs cap이나 휴리스틱 압축 fallback은 없다. fallback 결과는 RAG trace의 `rag_error_fallback_*`와 `compaction_*` 필드에 기록한다.

### 6.7 Long-context synthesis

조건:

- RAG enabled
- non-stream
- agentic disabled
- adaptive context가 완전히 fit하지 않음
- included doc count가 `longContextSynthesisMinDocs` 이상

처리:

1. doc hit를 `longContextSynthesisGroupSize` 단위로 나눈다.
2. 각 group에 RAG context를 구성하고 `provider/group-synthesis.user.md` prompt로 partial answer를 만든다.
3. partial answer가 비면 fallback evidence draft를 생성한다.
4. partial들을 `provider/final-synthesis.system.md`와 `provider/final-synthesis.user.md`로 최종 합성한다.
5. group/final 호출 모두 continuation protocol을 사용할 수 있다.

## 7. Wiki REST API

### 7.1 공통 보안

`/v1/wiki/docs`, `/v1/wiki/query`는 다음 제약을 가진다.

- loopback remote address만 허용
- Authorization header가 있으면 `auth_header_not_supported`
- payload 어디에든 `token`, `apiKey`, `api_key`, `authorization`, `auth`, `bearer`, `baseUrl`, `base_url`, `headers`, `upstream`, `model` 키가 있으면 `external_runtime_input_not_allowed`

### 7.2 `POST /v1/wiki/docs`

입력:

- `path`: `wiki/*.md` safe path 필수
- `bodyMarkdown` 또는 `body_markdown` 또는 `markdown` 필수
- `mode`: `create`, `update`, `upsert`, `skip`, 기본 `upsert`
- optional: `type`, `title`, `summary`, `category`, `tags`, `sourceUri`

처리:

- 기존 path가 raw 등 wiki layer가 아니면 409
- `create`인데 있으면 409
- `update`인데 없으면 404
- `skip`이고 있으면 action `skipped`
- 생성/수정 시 Wiki FTS, links, claims/evidence, source links, vector queue를 갱신한다.
- 문서가 너무 크면 `split_required` 응답을 반환할 수 있다.

### 7.3 `POST /v1/wiki/query`

입력:

- `query` 또는 `question` 필수, 최대 16000 chars
- `topK`, `top_k`, `limit` optional positive integer

처리:

1. 내부 self-call로 `apiPaths.providerChatCompletionsPath`를 호출한다.
2. `metadata.thread_id = wiki-rest-api`, `metadata.rag.enabled = true`, `metadata.rag.doc_top_k = topK`를 사용한다.
3. completion payload에서 answer를 추출한다.
4. `X-Rag-Trace` header를 decode한다.
5. trace에서 citations를 만들고 citation audit를 수행한다.

응답:

- `ok`
- `answer`
- `citations`
- `citationAudit`
- `ragTrace`
- `completionId`
- `model`
- `usage`

## 8. Model/upstream compatibility

### 8.1 Endpoint mapping

`modelCatalog.ts`와 `llmClient.ts`는 `upstream.baseUrl`을 endpoint를 제외한 서버 기준 URL로 취급한다. 앱 시작과 설정 저장은 URL suffix 때문에 차단하지 않으며, Workspace, Wiki materialize, agentic 분석 등 LLM 호출은 이 Base URL 뒤에 `apiPaths.upstreamChatCompletionsPath`를 붙인다. 모델 카탈로그 조회는 Base URL 뒤에 `apiPaths.upstreamModelCatalogPath`를 붙인다. 기존 설정 호환을 위해 Base URL이 알려진 chat/model endpoint suffix로 끝나면 suffix를 제거한 뒤 설정 path를 붙인다.

기본 endpoint:

- Base URL `http://host:port` + `apiPaths.upstreamModelCatalogPath=/v1/models` -> `http://host:port/v1/models`
- Base URL `http://host:port` + `apiPaths.upstreamChatCompletionsPath=/v1/chat/completions` -> `http://host:port/v1/chat/completions`

위 매핑의 source/target path는 `apiPaths.upstreamChatCompletionsPath`, `apiPaths.upstreamModelCatalogPath`로 설정한다. Open WebUI endpoint를 사용할 때는 별도 Open WebUI 전용 키가 아니라 active upstream path 값을 Open WebUI 경로로 바꾼다.

채팅 요청과 모델 목록 조회는 endpoint fallback을 하지 않는다. 모델 목록 조회가 catalog endpoint를 만들 수 없거나 upstream이 404/405를 반환하면 fallback catalog를 반환한다.

### 8.2 Model catalog normalization

upstream payload의 `data`, `models`, array를 모두 모델 row로 받아들인다. 각 row에서 id, label, description, owner, parameter size, quantization, family, tokenizer, context window, max output tokens, supported parameters, modalities를 추출한다.

upstream catalog가 없거나 비면 fallback catalog를 사용한다.

- fallback model id: saved default model 또는 `local-mvp-model`
- context window: `128000`
- text in/out modality

### 8.3 Model profile

`openAiModelProfile.ts`는 model id와 metadata에서 다음을 추론한다.

- family: gpt, claude, gemini, qwen, deepseek, mistral, kimi, glm, llama, gemma, minimax, mimo, ling, phi 등
- input/output modality
- native tool call 가능성
- JSON mode/structured output 가능성
- temperature 지원 여부
- reasoning capability
- context/output token limit
- tool call strategy:
  - `native`
  - `native_then_json_fallback`
  - `json_fallback`
  - `disabled`
- max output token parameter:
  - `max_tokens`
  - `max_completion_tokens`
  - `omit`

`upstream.modelOverrides`는 tool call strategy, max output token parameter, native tool support, temperature, JSON mode, default extra body만 바꿀 수 있다. token/baseUrl/header/authorization 류 override는 validation에서 금지된다.

### 8.4 Request transform

`openAiModelTransform.ts`는 upstream body를 모델 profile에 맞춰 변환한다.

- system message를 앞쪽 하나로 정규화
- Claude 계열 content part/tool id 정리
- Mistral 계열 tool id 형식 정리와 tool/user 사이 bridge assistant message 삽입
- tool schema를 Gemini/Moonshot/Kimi 계열 제약에 맞게 sanitize
- tool history가 있는데 tools가 비어 있으면 `_noop` tool을 넣고 `tool_choice = none`
- 모델별 default temperature/top_p/top_k 적용
- gpt-5 호환처럼 필요한 경우 `max_tokens` 생략
- default extra body는 명시적으로 요청된 경우에만 병합

## 9. Wiki Storage Specification

### 9.1 SQLite

`wikiStore.ts`와 `historyStore.ts`는 `sqliteDb.ts`의 공용 `better-sqlite3` 연결을 사용한다.

- DB 파일: `data/llm_wiki.sqlite`
- 기본 모드: `databaseMode = file`
- 파일 모드: `journal_mode = WAL`
- `foreign_keys = ON`
- RAG worker도 `databaseMode = file`을 기본으로 사용한다. worker trace timings는 `sqlite_db_mode`와 `sqlite_db_memory`를 기록한다.
- Wiki import worker처럼 DB를 쓰는 worker는 파일 모드로 실행한다.
- maintenance는 문서별 최신 revision 보존, 오래된 event 보존 기간, history thread/message 상한을 적용하고 FTS optimize/VACUUM을 수행한다.

주요 table:

- `wiki_docs`
- `wiki_links`
- `wiki_claims`
- `wiki_evidence`
- `wiki_source_links`
- `wiki_assets`
- `wiki_folders`
- `wiki_events`
- `wiki_revisions`
- `vector_sync_queue`

FTS table:

- `wiki_docs_fts`
- `wiki_docs_trigram_fts`

### 9.2 Document model

`wiki_docs` 주요 필드:

- identity: `id`, `doc_pk`
- trust/layer: `layer` (`wiki`, `raw`, system성 문서)
- classification: `type`, `category`, `sort_order`
- path: unique Markdown-like path
- content: `title`, `summary`, `body_markdown`, `body_text`, `tags_json`, `tags_text`
- source: `source_uri`, `source_revision`, `content_hash`
- state: `status`, `immutable`, `revision`
- vector: `vector_hash`, `vector_status`, `vector_updated_at`
- timestamps: `created_at`, `updated_at`

path 생성 규칙:

- raw: `raw/<slug>.md`
- source summary: `wiki/sources/<slug>.md`
- concept: `wiki/concepts/<slug>.md`
- entity: `wiki/entities/<slug>.md`
- synthesis: `wiki/syntheses/<slug>.md`
- comparison: `wiki/comparisons/<slug>.md`
- query: `wiki/queries/<slug>.md`
- output: `wiki/outputs/<slug>.md`
- system: `schema.md`, `log.md`

safe path는 absolute path, drive path, `..`, `.` segment를 허용하지 않는다.

### 9.3 Create/update/move/delete

문서 생성:

- body에서 text를 normalize해 `body_text`를 만든다.
- FTS와 trigram index를 갱신한다.
- Wiki link, claim, evidence, source link, asset metadata를 rebuild한다.
- Wiki layer이면 vector sync queue에 upsert를 넣는다.
- `wiki_events`에 `doc_create`를 기록한다.

문서 수정:

- raw layer는 `allowRawUpdate` 없이는 수정 불가
- revision을 증가시킨다.
- `wiki_revisions`에 snapshot을 저장한다.
- FTS, links, claims/evidence, source links, assets를 rebuild한다.
- Wiki layer이면 vector status를 `pending`으로 설정하고 sync queue에 넣는다.

문서 이동:

- system page move는 차단한다.
- path/title/type/category/sort order를 갱신한다.
- revision snapshot을 만든다.
- target path, evidence source path, source link path를 rewrite한다.
- 다른 active 문서의 `[[oldPath]]` internal link를 `[[newPath]]`로 rewrite한다.

문서 삭제:

- hard delete 기본
- links, claims, evidence, source links, assets, revisions, vector sync queue row, FTS를 삭제한다.
- Wiki layer이면 vector delete queue를 넣는다.
- `wiki_events`에 `doc_delete`를 기록한다.

folder 삭제:

- `wiki` 또는 `raw` root 삭제는 차단한다.
- `path LIKE "<folderPath>/%"`인 descendant 문서를 모두 hard delete한다.
- persisted folder row는 선택 folder와 descendant folder 모두 삭제한다.
- `wiki_events`에 `folder_delete`와 삭제된 문서/folder 수를 기록한다.

### 9.4 System docs

초기화 시 다음 문서를 seed/maintain한다.

- `schema.md`: LLM Wiki role split, path convention, ingest/query workflow
- `log.md`: import/query/update 등 이벤트 log

Markdown import 등 구조 변경 후 `log.md`를 갱신한다.

### 9.5 Raw source lifecycle

raw source 추가:

- layer `raw`, type `source`, immutable `1`
- 기본 path `raw/<slug>.md`
- body length가 `maxRawSourceChars`를 초과하면 저장 대신 `split_required`와 candidate split 정보를 반환한다.

raw source 교체:

- `rawSourceEditMode`는 `replace_row`만 지원한다.
- 기존 raw row를 삭제하고 같은 path에 source revision+1로 새 row를 insert한다.
- 기존 evidence가 source revision/hash와 맞지 않으면 참조 Wiki doc을 `stale`로 표시한다.

split suggestion:

- Markdown heading이 있으면 heading 단위 line range 후보를 반환한다.
- heading이 없으면 12000 chars 단위 part 후보를 반환한다.

### 9.6 Markdown folder import/export

Import:

- 대상 folder를 재귀 탐색하되 symlink는 제외한다.
- `.md` 파일만 import한다.
- target mode:
  - `folder_name`
  - `custom`
- conflict policy:
  - `skip`
  - `overwrite`
  - `rename`
- frontmatter에서 title, summary/description, tags, category, type을 읽는다.
- 상대 Markdown link가 import 대상 `.md`이면 Wiki internal link `[[path|label]]`로 rewrite한다.
- import는 worker thread에서 진행하며 cancel 상태를 확인한다.

Export:

- active docs를 path 그대로 target dir 아래에 쓴다.
- body markdown만 export한다.

### 9.7 KB ZIP export/import

KB ZIP은 raw source와 Wiki Markdown 지식을 복원 가능한 bundle로 옮기는 portability 기능이다.

Export:

- 단일 `.zip` 파일을 만든다.
- ZIP 내부에는 `kb-export.json`, `raw/**/*.md`, `wiki/**/*.md`를 쓴다.
- manifest에는 schemaVersion, export 시각, doc metadata, folder, source link, claim/evidence를 포함한다.
- vector index, event log, revision history, job history, binary attachment 원본은 포함하지 않는다.
- active 문서와 stale Wiki 문서를 포함하되 archived 문서는 제외한다.

Import:

- `kb-export.json` manifest가 없거나 schemaVersion이 맞지 않으면 거부한다.
- ZIP entry path는 `raw/**/*.md`, `wiki/**/*.md`, `kb-export.json`만 허용하고 path traversal을 거부한다.
- 기본 conflict policy는 `overwrite`다.
- Wiki 문서는 같은 path가 있으면 update한다.
- raw source는 직접 update하지 않고 replace-row 방식으로 새 revision을 만든다.
- import 후 Wiki source link와 evidence는 복원된 raw source의 최신 revision/hash로 다시 연결한다.

## 10. Raw source materialize

`wikiMaterializeRawSource`는 raw source를 읽고 검토 가능한 Wiki document preview를 만든다.

Context 구성:

- raw source 본문
- related Wiki docs, 기본 최대 5개

runtime 요구:

- upstream Base URL 필요
- model 필요
- 기본 timeout은 provider upstream timeout

LLM 호출:

- raw body가 `12000` chars를 넘으면 chunked materialize를 먼저 시도한다.
- chunk target: `7000` chars
- chunk overlap: `500` chars
- max chunks: `80`
- chunked mode는 각 chunk fragment를 만든 뒤 하나의 source summary Wiki 문서로 조립한다.
- single-pass mode는 `wiki/materialize-source.*.md` prompt로 JSON 또는 Markdown 결과를 받는다.

응답 normalization:

- chat completion wrapper, tool call arguments, output text, fenced JSON, Markdown fallback을 모두 후보로 본다.
- 여러 change가 오면 `wiki/sources/` path와 body/title이 있는 change를 우선해 하나만 선택한다.
- target path는 반드시 `wiki/`로 시작해야 한다.
- `changeType`: `create`, `update`, `delete`
- delete가 아니면 bodyMarkdown 필수
- materialize 결과 Wiki page는 materialize 경로에서 `maxWikiPageChars`를 최소 `200000`까지 허용한다.
- claims가 있으면 evidence가 필요하다. 없는 경우 raw source에 대한 기본 claim/evidence를 생성한다.

Materialize 결과는 바로 저장하지 않고 renderer에서 편집 가능한 preview로 보여준다. 저장 시 일반 Wiki create/update 경로를 사용한다.

## 11. Retrieval Specification

### 11.1 Query term extraction

검색어에서 최대 기본 `16`개 term을 추출한다.

- double/single/backtick quoted phrase
- UUID
- STIX-like id
- MITRE ATT&CK id: `T####`, `T####.###`
- CVE id
- 특수문자 포함 token
- 특수문자를 분해한 identifier part
- 한글/영문/숫자 word

stop word 예:

- `the`, `and`, `for`, `with`, `from`, `this`, `that`
- `하는`, `있는`, `그리고`, `에서`, `으로`, `대한`, `무엇`, `어떤`, `관련`, `정리`

### 11.2 BM25 FTS

`wiki_docs_fts`:

- tokenizer: `unicode61`
- extra token chars: `_-.:/@#%+~$`
- indexed columns: `title`, `summary`, `body_text`, `body_markdown`, `tags_text`
- query는 term을 phrase로 감싸고 `OR`로 결합한다.
- active docs만 검색한다.
- 기본 layer는 `wiki`만 포함한다.

BM25 SQL weight:

```text
bm25(wiki_docs_fts, 0.0, 6.0, 3.0, 1.0, 1.0, 4.0)
```

SQLite FTS의 낮은 score가 좋은 점수이므로 relevance는 sigmoid 형태로 변환한다.

### 11.3 Trigram FTS

`wiki_docs_trigram_fts`:

- tokenizer: `trigram`
- indexed column: `body_markdown`
- 특수문자 포함 term만 최대 8개 사용
- URL, code identifier, ATT&CK/CVE/STIX-like 문자열 보강
- BM25 hit와 doc id 기준으로 merge한다.

### 11.4 Semantic vector

Semantic vector는 기본 ON이며 local Transformers embedding을 우선 사용한다. 모델 파일이나 LanceDB native module이 준비되지 않으면 vector path는 disabled 상태로 보고하고 BM25/trigram 검색은 계속 동작한다.

활성 조건:

- `wiki.semanticSearchEnabled !== false`
- `wiki.embeddingProvider = local_transformers`이면 bundled `onnx-community/embeddinggemma-300m-ONNX` 모델 파일, dimensions, device, dtype이 설정됨
- `wiki.embeddingProvider = openai_compatible`이면 embedding model/dimensions/baseUrl이 설정됨
- LanceDB module load 가능

vector text:

```text
title
summary
tags_text
body_text/body_markdown first 12000 chars
```

fingerprint:

- schema: `wiki-embedding-v1`
- text policy: `title-summary-tags-body12000-v1`
- provider/model/dimensions/device/dtype

table name은 fingerprint sha256 앞 16자를 사용한다.

embedding:

- `local_transformers`는 bundled Transformers.js 모델로 embedding을 생성한다. `auto` device는 WebGPU를 먼저 시도하고 실패하면 CPU로 fallback한다.
- `openai_compatible`은 `/embeddings` endpoint 후보를 탐색한다.
- request body: `{ model, input, encoding_format: "float" }`
- token은 `embeddingTokenEnv` 환경변수에서 읽는다.
- vector는 normalize한 뒤 저장한다.
- distance metric은 cosine이다.
- relevance는 `1 / (1 + distance)`이다.
- `semanticScoreThreshold` 미만은 필터링한다. `0`이면 cutoff를 사실상 끈다.
- search cache TTL은 60초, 최대 64개 key다.

vector sync:

- Wiki create/update/delete 후 `vector_sync_queue`에 upsert/delete를 넣는다.
- embedding runtime이 disabled 또는 unavailable이면 Wiki docs vector status를 `skipped` 또는 `failed` 상태로 정리한다.
- enabled면 retry/drain/repair resync에서 queue를 처리하고 doc별 `synced`, `failed`, `pending` 상태를 갱신한다.
- 기본 resync는 vector hash/status를 비교해 누락/변경 문서만 큐에 넣는다.
- vector table이 없는데 synced 상태 문서가 남아 있거나 모델 fingerprint가 바뀐 경우에는 자동 전체 재색인하지 않고 Admin에 이유를 표시한 뒤 explicit full rebuild를 요구한다.

### 11.5 Graph expansion

lexical/semantic seed가 있고 raw-only가 아닐 때 실행한다.

관계:

- outgoing Wiki link
- incoming backlink
- shared raw evidence source
- shared tag

seed docs는 후보에서 제거한다. graph hit에는 reason, fromPath, graph score를 debug trace에 남긴다.

### 11.6 Search merge and scoring

검색 merge는 reciprocal rank fusion을 사용한다.

source weight:

- BM25: `1`
- trigram: `0.7`
- semantic: `0.9`
- graph: `0.35`

추가 boost:

- title/path/tags/summary가 query 전체 또는 term을 포함하면 작은 boost
- 여러 source에서 나온 hit면 multi-source boost

검색 debug는 candidate count, timing, semantic hits, graph hits, rerank result, merged hits를 포함한다.

### 11.7 Local rerank

Local rerank는 항상 적용된다.

기본값:

- provider: `local_transformers`
- model: `woxpas-ai/bge-reranker-v2-m3-onnx`
- candidate limit: `24`
- batch size: `8`
- max length: `512`
- timeout: `20000 ms`
- score weight: `0.8`
- dtype: `q8`
- remote model download 허용: `true`

처리:

1. 상위 후보를 `Title`, `Path`, `Summary`, `Tags`, body 일부로 compact한다.
2. query-passage pair를 tokenizer에 넣는다.
3. sequence classification logits를 relevance로 변환한다.
4. model relevance와 normalized base search score를 `rerankScoreWeight`로 합성한다.
5. timeout이면 worker를 종료하고 기존 search score fallback을 사용한다.

Transformers cache:

- `data/models/transformers`
- packaged/bundled model path 후보
- `LOCAL_RAG_TRANSFORMERS_MODEL_PATH`

## 12. RAG Context Specification

### 12.1 RAG worker

`src/workers/ragWorker.ts`는 Provider에서 호출되며 persistent worker mode를 지원한다.

입력:

- `dataRoot`
- `queryForRetrieval`
- `safeDocTopK`
- `ragConfig`
- `wikiConfig`
- `upstreamConfig`
- `modelProfile`
- `maxOutputTokens`
- `messages`
- `budgets`

처리:

1. Wiki DB가 없으면 init한다.
2. `searchWikiDocs()`를 debug mode로 호출한다.
3. Wiki row를 context hit로 변환한다.
4. model profile 기반 adaptive budget을 계산한다.
5. `buildContextPackage()`로 context를 조립한다.
6. context capacity error retry 요청이면 compaction enabled와 upstream runtime을 확인한 뒤 selected Top-K hit 전체를 LLM compaction으로 repack한다.
7. context message를 첫 system message 뒤에 주입한다.
8. `docHits`, `retrievedDocHits`, transformed `messages`, `ragTrace`를 반환한다.

### 12.2 Adaptive budget

기본 context budget:

- total: `64000` chars
- docs: `52000` chars

adaptive budget은 다음을 추정한다.

- model context window, 기본 `128000` tokens
- output reserve, 기본 `8192` tokens 또는 요청 max token
- safety margin: context window의 8%, 최소 1024 tokens
- non-RAG prompt tokens
- RAG intro tokens: 220
- doc chars/token ratio

전체 RAG가 들어갈 것으로 추정되면 docs budget을 확장한다. 최대 adaptive context chars는 `1000000`이다.

### 12.3 Context selection

`contextAssembler.ts` 선택 규칙:

- relevance 기준 정렬: `rerank_score ?? score`
- absolute min score 기본 `0.012`
- relative min score 기본 top score의 `0.45`
- final chunk count는 요청 Top-K와 동일
- body 없는 hit는 제외

packing:

- context unit이 `document`이면 document body 사용
- chunk 기반 hit이면 matched chunk, previous sibling, next sibling, parent summary 순서로 packing
- budget 초과 시 match offset 주변 centered excerpt를 사용한다.
- intro prompt는 `resources/prompts/context/rag-intro.system.md`
- citation id는 렌더링 순서 기준 `[D1]`, `[D2]`로 부여한다.
- `reversePacking`이 true면 최종 렌더링 순서를 뒤집는다.

trace:

- requested top-k
- retrieved count
- selected before budget
- included/compacted/clipped/omitted count
- included hits
- omitted hits
- context chars/budget
- search candidate counts
- timings
- adaptive budget fields
- compaction fields

### 12.4 Context compaction

Compaction은 context capacity error retry 또는 upstream 400/413 context capacity fallback에서 실행된다. 일반 context package 조립은 omission/clipping을 trace에 기록하지만, 그 자체로 compaction을 시작하지 않는다.

설정:

- enabled 기본 true
- `contextCompactionEnabled=false`로 비활성화 가능
- timeout 기본 20000 ms
- LLM 사용은 고정이며 `useLlm`, `targetChars`, `maxDocs` 설정은 없다.

LLM compaction:

- enabled이고 upstream runtime 사용 가능할 때 JSON 응답을 요구한다.
- `compact_body`, `source_excerpts`, `preserved_facts`를 정규화한다.
- 오류, empty body, runtime unavailable 상태에서는 휴리스틱 fallback을 실행하지 않고 해당 hit를 uncompacted 상태로 유지하며 `compact_error`를 기록한다.

동적 target:

- `available_context_tokens`, non-RAG prompt token, source chars/token 추정치, selected Top-K hit 수로 per-doc target chars를 계산한다.
- retry payload가 여전히 크면 target chars를 단계적으로 줄인다.

문서 수:

- compaction 대상 수는 selected Top-K hit 수와 같다.
- 별도 max docs 설정이나 12개 cap은 없다.
- trace 호환성을 위해 기존 `balanced_compaction` 필드는 유지될 수 있다.

## 13. Citation Audit

`citationAudit.ts`는 휴리스틱 기반 audit를 수행한다.

기능:

- answer markdown에서 `[D1]`, `【D1】` 형식 citation id 추출
- available citation id는 explicit citations 또는 RAG trace included hits에서 가져온다.
- unsupported citation id 식별
- code block 제거 후 factual sentence 후보 추출
- citation 없는 factual sentence 최대 20개 수집
- citation coverage 계산

factual sentence 후보 조건:

- 길이 기준
- 숫자 포함
- API/HTTP/RAG/LLM/BM25/SQLite/LanceDB/Wiki/OpenAI/STIX/MITRE 등 기술 keyword 포함
- 한글 긴 문장

이 audit는 claim-level semantic verification이 아니다.

## 14. Agentic Specification

Agentic은 Chat의 옵션 토글이 아니라 별도 `Agentic` 화면에서 실행되는 workspace-scoped runtime이다. 기존 Workspace 화면의 사용자 표시명은 `Chat`으로 전환하고, 내부 compatibility key는 필요 시 `workspace`로 유지할 수 있다.

Agentic 실행 계약:

- `Agentic` 화면에서 사용자가 workspace 폴더를 선택해야 실행할 수 있다.
- 선택된 workspace 폴더는 Private Agent의 `TERMINAL_CWD`/기본 `workdir` 역할을 한다.
- renderer와 provider 요청은 절대 workspace path 대신 `workspace_id`를 전달한다.
- `metadata.agentic.enabled: true`인데 `workspace_id`가 없으면 provider는 `agentic_workspace_required`로 거부한다.
- registry에 없는 `workspace_id`는 `agentic_workspace_not_found`로 거부한다.
- 일반 Chat 요청은 file/terminal/process/delegation tool surface를 열지 않는다.

Agentic state root:

```text
data/agentic/
  state.sqlite
  workspaces.json
  approvals.json
  memories/
  processes/
  traces/
  cache/
```

Workspace portable files:

```text
<workspace>/.agentic/workspace.json
<workspace>/.agentic/policy.json
<workspace>/.agentic/.gitignore
```

`state.sqlite`는 sessions, messages, FTS, tool_events, prompt_snapshots, runs, processes, approvals를 저장한다. Prompt는 stable/context/volatile part로 구성하고, workspace project context와 memory snapshot, toolset hash, policy hash를 snapshot hash에 반영한다.

기본 workspace policy는 `readRoots: ['.']`, `writeMode: 'ask'`, `executeMode: 'ask'`, deny paths `.env`, `.git`, `node_modules`, `dist`, `build`, symlink root escape 차단을 포함한다. File write/patch와 terminal/process 실행은 approval-gated로 시작한다.

Approval record는 `runId`, `sessionId`, `toolCallId`, `toolName`, `arguments`, `cwd`, `workspaceId`, `createdAt`, `decision`, `replayResult`를 보존한다. 승인 결정은 `agentic:decide-approval`, 승인된 tool result 기반 재개는 `agentic:resume-run` IPC가 담당한다.

Admin의 `Always allow approvals` 설정이 켜진 새 run은 file/patch/terminal/process approval gate를 즉시 통과한다. 이 설정은 tool registry 생성 시 `agenticConfig.approvals.alwaysAllow`로 전달되어야 하며, 이미 만들어진 pending approval과 history event를 소급 변경하지 않는다.

Agentic mode는 request metadata에 `metadata.agentic.enabled: true`가 있을 때만 Provider-level에서 동작한다. Workspace 일반 대화는 기본적으로 agentic을 켜지 않는다.

### 14.1 Loop

`agenticLoop.ts` 처리:

1. model runtime과 max step을 검증한다. max steps 기본 5, clamp 1-12.
2. workspace policy와 approval gate를 적용하는 tool registry를 만든다.
3. agentic system prompt를 첫 system message 뒤에 삽입한다.
4. model profile event를 기록한다.
5. long-form 조건이면 planner path로 진입한다.
6. 각 step에서 `requestToolChat()`으로 native 또는 JSON fallback tool call을 요청한다.
7. tool call이 없으면 final text로 종료한다.
8. tool call이 있으면 timeout과 abort signal이 적용된 tool 실행 결과를 tool message/user fallback message로 되돌린다.
9. step limit에 도달하면 step-limit user prompt 후 final response를 요청한다.
10. 긴 답변 refusal이 감지되면 long-form planner fallback으로 전환한다.

Streaming request에서는 `agentic_event` SSE chunk를 보낸 뒤 최종 text를 stream한다.

### 14.1.1 Agentic transcript 렌더링 계약

Agentic 화면은 provider/backend 이벤트 스키마를 변경하지 않고, renderer에서 run-local transcript segment로 재구성한다. `liveOutput`과 `liveThinking`은 호환 필드로 유지하지만, UI의 주 렌더링 소스는 `agenticEvents -> agenticRunTranscriptSegments()`이다.

Segment 종류는 다음을 사용한다.

- `step_header`: `step_start`를 표시한다. 사용자가 현재 step의 시작을 먼저 볼 수 있어야 한다.
- `reasoning`: `reasoning_delta`와 event의 `reasoning`/`reasoning_content`만 포함한다. 일반 답변 text와 섞지 않는다.
- `assistant_text`: `text_delta`, `step_text_delta`, `section_delta`, `final_text`, run-level `finalText` fallback을 포함한다.
- `command`: `tool_start`의 tool call 이름과 입력을 표시한다. 기본 상태는 folded이다.
- `tool_result`: `tool_result`의 실행 로그/결과를 표시한다. 기본 상태는 folded이다.
- `approval`: `tool_result.output.approval_required === true`인 경우 표시한다.
- `recovery`: `recovery`, `recovery_limit`을 표시한다.
- `error`: runtime/stream error와 failed run의 `finalText`/`run.error`를 표시한다.

Reasoning 렌더링 규칙:

- 같은 run, 같은 step의 `reasoning_delta`는 하나의 `reasoning` segment로 합쳐야 한다.
- stream event retention cap 때문에 reasoning 앞부분이 사라지면 안 된다. renderer는 같은 step의 streaming delta event를 coalesce한 뒤 cap을 적용한다.
- provider는 `agentic_event.reasoning`과 `agentic_event.text`의 leading/trailing whitespace를 SSE wire에서 trim/collapse하지 않는다. 로그 요약만 compact할 수 있다.
- renderer는 reasoning chunk 경계에서 readable boundary를 보존한다. 코드 span/backtick, 한글-영문/숫자 경계는 필요한 공백을 보강하되, 한글-한글 stream 조각은 임의로 띄우지 않는다.
- 각 `reasoning` segment는 `message-think-details` UI 안에서 `ChatMarkdownViewer.renderMarkdown()`으로 Markdown 렌더링한다. run 전체 thinking block 하나로 합치지 않는다.
- `reasoning_delta`는 `agentic-live-output` 본문에 섞이면 안 된다. 화면에 보이는 일반 답변은 `assistant_text` segment만 담당한다.
- step 2 이후의 reasoning도 독립 segment로 유지되어야 하며, 새 step 시작이나 recovery event 때문에 직전 step reasoning segment를 삭제하거나 rollback하지 않는다.

Assistant/final text 렌더링 규칙:

- event transcript가 있는 run도 `final_text` event, `run.finalText`, `run.error`를 반드시 검토한다.
- accumulated `text_delta`/`step_text_delta`와 동일한 `final_text`는 중복 assistant segment로 렌더링하지 않는다.
- streaming 중 text delta가 없고 run이 `completed`이면 `run.finalText`를 `assistant_text`로 표시한다.
- run이 `failed`이면 `run.finalText` 또는 `run.error`를 `error` segment로 표시하되, 이미 받은 reasoning/command/result segment는 유지한다.

Approval 렌더링 규칙:

- 승인 요청은 별도 좌측 panel이 아니라 assistant message 안의 compact approval segment/panel로 표시한다.
- `agentic:list-approvals` refresh가 늦어도, stream의 `tool_result.output.approvalId`가 있으면 renderer는 그 event에서 pending approval row를 합성해 승인/거절 버튼을 보여야 한다.
- 승인 대기 중에는 현재 run이 종료된 것처럼 보이면 안 된다. 새 실행 버튼은 disabled 상태이고, label은 승인 대기를 나타내야 한다.

실행 상태 판단:

- renderer의 실행 중 판단은 `state.agenticRunning` 하나만 사용하지 않는다. active run status, `agenticStreamRequestId`, `running`, `queued`, `pending`, `waiting_approval` 상태를 함께 본다.
- provider stream의 `[DONE]`과 IPC `startAgenticRun`/`resumeAgenticRun` 반환 status가 terminal 상태 판단의 기준이다.
- progress `agentic_event`가 들어오는 동안 active run status는 `running`으로 유지한다. `tool_result.output.approval_required === true`이면 `waiting_approval`로 전환한다.
- terminal status는 provider가 stream을 모두 읽은 뒤 `completed`, `failed`, `waiting_approval`, `canceled` 중 하나로 반환한 값을 renderer가 반영한다.

Artifact recovery:

- `artifact_incomplete`는 일반 실패 로그가 아니라 recovery reason이다.
- 사용자가 파일 artifact 생성을 요구했는데 모델이 파일 write/patch와 read verification 없이 최종 답변하려 하면 runtime은 `recovery` event `{ reason: 'artifact_incomplete' }`를 emit하고 다음 step으로 넘어간다.
- approval-gated write가 `approval_required`를 반환한 경우 모델은 파일이 생성되었다고 주장하지 말고 승인 필요 상태를 답해야 한다. 이 경우 run status는 `waiting_approval`이어야 하며, approval 버튼이 message 안에 표시되어야 한다.

Event 저장 보존:

- `sessionDb.compactAgenticEventsForStorage()`는 저장 cap을 적용하기 전에 merge 가능한 streaming delta를 type/step/section 단위로 coalesce한다.
- coalesce 대상은 `reasoning_delta`, `text_delta`, `step_text_delta`이고, `tool_start`, `tool_result`, `approval`, `recovery`, `error`, `step_start`, `step_finish` 같은 구조 event의 순서와 payload는 유지한다.
- event cap은 긴 실행의 head/tail을 보존해야 하며, 단일 긴 reasoning/text segment가 cap 때문에 중간에서 사라지면 안 된다.
- 디버그 기준 source of truth는 app log의 stream payload, `state.sqlite`의 `runs.events_json`/`runs.final_text`, renderer의 transcript segment DOM이다.

Rendering smoke 요구사항:

- synthetic event 순서 `step_start -> reasoning_delta -> step_text_delta -> tool_start -> tool_result -> step_finish -> step_start -> reasoning_delta`에서 step 1 reasoning, step 1 assistant text, command, result, step 2 reasoning이 각각 별도 segment여야 한다.
- command/result segment는 기본 collapsed 상태여야 한다.
- Markdown reasoning에는 heading/list/code span이 실제 Markdown DOM으로 렌더링되어야 한다.
- debug stream parity에서는 두 개 이상의 reasoning chunk가 하나의 step reasoning segment로 합쳐지고, 두 개 이상의 text chunk가 하나의 assistant segment로 합쳐져야 한다.

### 14.2 Tool call strategy

`openAiToolClient.ts`는 모델 profile별 strategy를 적용한다.

- `native`: tools/tool_choice 사용
- `native_then_json_fallback`: native 실패 또는 invalid tool call만 있으면 JSON fallback
- `json_fallback`: tool instruction system prompt로 `{"tool": "...", "arguments": {...}}` 또는 `{"final": "..."}`를 요구
- `disabled`: tools 없이 final JSON fallback

tool call은 spec required argument를 검사하며 unknown tool/missing argument는 invalid로 처리한다.

### 14.3 Tools

현재 tool은 read-only 조회 도구와 approval-gated write/execute 도구로 나뉜다.

| Tool | 기능 | raw 접근 |
| --- | --- | --- |
| `rag_retrieve` | approved Wiki/RAG snippet 검색 | 아니오 |
| `wiki_search` | Wiki document metadata 검색 | 아니오 |
| `wiki_search_docs` | document-level evidence 검색 | 아니오 |
| `wiki_search_chunks` | chunk-level snippet 검색 | 아니오 |
| `wiki_read_chunk` | path/chunk index로 Wiki chunk 읽기 | 아니오 |
| `wiki_read_neighbors` | target chunk 주변 chunk, links, backlinks, evidence 읽기 | 아니오 |
| `raw_search_sources` | raw source 검색 | 예, `not_approved_for_answer` 표시 |
| `wiki_get_doc` | approved Wiki 문서 읽기 | 아니오 |
| `conversation_context` | 현재 thread 최근 visible message 읽기 | 아니오 |

path safety:

- Wiki path는 `wiki/*.md`만 허용
- raw path는 `raw/*.md`만 허용
- absolute/drive/`..`/`.` segment 차단
- raw document는 Wiki read tool에서 금지

### 14.4 Long-form planner

긴 보고서/문서/상세 분석 요청은 long-form planner를 사용할 수 있다.

조건:

- brief/short/간단히 계열 요청이면 사용하지 않는다.
- report/paper/analysis/guide/architecture/design/proposal/전략/기획 등과 long/detailed/full/전체/페이지 등 신호를 본다.
- 모델이 긴 답변 거부를 반환하면 fallback으로도 실행한다.

처리:

1. plan prompt로 section list를 만든다. 실패하면 기본 plan을 사용한다.
2. 각 section마다 `rag_retrieve`를 최대 3개 query로 실행한다.
3. section draft prompt로 section text를 작성한다.
4. 최종 report를 title, 요청 해석, 목차, section, conclusion으로 조립한다.



입력:

- `kbId`
- `sourceLayer`: `raw`, `wiki`, `all`
- `query`
- `scope`: `selected_sources`, `all_sources`
- `sourceUris`
- `scanUnit`: `auto`, `section`, `article`, `heading`, `chunk`
- `saveMode`: `preview_only`, `derived_doc`
- optional `threshold`

처리 단계:

1. `listWikiKbSources()`로 source row를 가져온다.
2. scope가 selected이면 source URI 순서대로 필터링한다.
5. `retrieveBulkUnits()`가 unit score를 계산한다. 현재 plan은 `read_all_units: true`라 모든 unit을 원래 순서로 읽는다.
6. `readBulkUnit()`이 각 unit에서 evidence rows를 추출한다. 모델 runtime이 없거나 실패하면 sentence 기반 fallback evidence를 사용한다.
9. result/trace/units 파일을 저장한다.

scan unit:

- `auto`: query가 조문/article 신호를 가지면 `article`, heading 신호면 `heading`, 아니면 `section`
- `article`: `제 N 조` 패턴 단위 grouping
- `heading`/`section`: Markdown heading section grouping
- `chunk`: row 그대로 chunk 단위

산출물:

```text
```

result stats:

- source count
- unit count
- read units
- accepted units
- evidence count
- output chars
- coverage sources
- continuation count

## 15. Knowledge Analysis Specification

Knowledge analysis는 `knowledgeAnalysis.ts` pipeline으로 실행된다.

입력:

- `kbId`
- `sourceLayer`: `raw`, `wiki`, `all`
- `scope`: `all`, `selected`
- `sourceUris`
- `goal`
- `writebackMode`: `metadata`, `derived_doc`, `both`

runtime:

- `agenticAnalysisEnabled`: true
- mode: `manual_only`
- max steps: `6`
- max sources: `40`
- parallel reads: `4`
- max followups: `2`
- schema version: `1`

처리 단계:

1. source rows를 수집하고 selected scope를 적용한다.
2. `buildAnalysisPlan()`이 subquery list를 만든다. 모델 planning 실패 시 휴리스틱 subquery를 사용한다.
3. 각 step에서 `retrieveAnalysisCandidates()`가 lexical score 기반 source group을 선택한다.
4. `readSourceGroup()`이 source summary, facts, tags, topics, entities, followups를 추출한다. 모델 실패 시 heuristic fallback.
5. `mergeAnalysisEvidence()`가 top tags/topics/entities, duplicate cluster, global summary, follow-up query를 만든다.
6. follow-up query가 남아 있고 limit 미만이면 다음 step을 실행한다.
7. 최종 merge 후 `writeAnalysisOutputs()`가 result와 writeback을 처리한다.

Duplicate detection:

- source summary/tags/topics token Jaccard score 사용
- threshold `0.58`
- 연결 graph로 cluster 구성

산출물:

```text
data/analysis/<jobId>/plan.json
data/analysis/<jobId>/trace.jsonl
data/analysis/<jobId>/evidence.jsonl
data/analysis/<jobId>/result.json
```

Wiki writeback:

- `wiki/analysis/<jobId>-summary.md`
- `wiki/analysis/<jobId>-duplicates.md`

metadata mode는 현재 result의 source count를 metadata entry count로 요약한다. derived/both mode는 Wiki 문서 2개를 upsert한다.

## 17. Job/Worker Specification

`jobManager.ts`는 메모리 기반 job registry다.

job fields:

- `job_id`
- `kind`
- `payload`
- `status`: `queued`, `running`, `completed`, `failed`, `canceled`
- `phase`
- `progress`
- `stats`
- `meta`
- `error`
- `result`
- `cancel_requested`
- timestamps
- `history`

최대 job 보관 수는 `500`이며, 초과 시 오래된 job부터 제거한다.

Worker job:

- `analysisWorker`
- `wikiImportWorker`

cancel:

- main process가 SharedArrayBuffer의 cancel flag를 `1`로 설정한다.
- worker에도 `{ type: "cancel" }` message를 보낸다.
- 750ms 안에 종료되지 않으면 terminate한다.
- worker 내부 pipeline은 `shouldCancel()`을 단계마다 확인한다.

## 18. History Specification

`historyStore.ts`는 공용 SQLite 연결을 통해 `data/llm_wiki.sqlite`를 사용한다.

구조:

- `history_threads`: thread metadata
- `history_messages`: message rows
- `history_ui`: last active thread 등

동작:

- visible message는 role이 `user` 또는 `assistant`이고 content가 non-empty인 row다.
- thread list는 visible message가 있는 thread만 표시한다.
- `client_request_id`가 있으면 같은 thread/role/request id message를 append 대신 update한다.
- active thread id는 store와 renderer localStorage에 best-effort로 저장한다.
- Provider는 submitted user message와 completed assistant message를 기록한다.
- assistant metadata에는 rag trace, citation audit, source, streaming status, continuation count, reasoning content, agentic trace 등이 들어갈 수 있다.

## 19. Markdown Viewer Specification

원본 파일은 `renderer/chat-markdown-viewer.tsx`다. 생성물 `build/renderer/chat-markdown-viewer.bundle.js`는 직접 수정하지 않는다.

기능:

- React Markdown rendering
- GFM, line breaks
- heading slug/autolink
- code highlight
- code copy button
- table/image/blockquote/input rendering
- inline code styling
- Mermaid rendering
- PlantUML/UML/StarUML 일부를 Mermaid compatible syntax로 전처리
- Mermaid/UML render 실패 시 같은 diagram stage 안에 오류 메시지 표시
- `<think>`, `<thinking>`, `<reasoning>` block 분리 표시
- citation text `[D1]`, `[D1, D2]`, `【D1】`를 citation link로 변환
- `chat:citation-click` custom event dispatch
- responsive layout tier
- scroll position 보존

Citation modal:

- citation link click은 상위 click handler로 bubble되지 않는다.
- citation modal은 `닫기` 버튼으로만 닫는다.
- 본문 click, drag/select, backdrop click, `Escape` key는 modal을 닫지 않는다.
- `Knowledge에서 열기`는 modal을 닫고 Knowledge detail로 이동한다.

수정 후:

```bash
npm run build:chat-viewer
```

## 20. Logging and Diagnostics

Logger:

- file: `data/logs/app.log`
- levels: `OFF`, `ERROR`, `INFO`, `DEBUG`
- default: `INFO`
- rotate max bytes: `20 MB`
- rotate max files: `5`

Provider log는 request id, auth/rate/validation error, upstream attempt URL, RAG trace summary, stream status, fallback status, agentic event summary를 기록한다.

Admin overview/status는 다음을 보여야 한다.

- upstream readiness와 Base URL
- token 저장 상태
- 기본 model/profile/timeout
- RAG 기본 활성화 여부와 Wiki Top-K/context budget
- embedding/vector support status

현재 renderer Admin UI는 raw config snapshot, raw job details, 별도 diagnostics page를 노출하지 않는다. 운영 상태 확인은 overview card, model meta, vector status, vector job progress, history review로 제한한다.

## 21. Security Requirements

필수 요구:

- Electron 보안 기본값을 약화하지 않는다.
- renderer는 Node API에 직접 접근하지 않는다.
- Provider key와 upstream token을 commit하지 않는다.
- token은 config JSON에 저장하지 않는다.
- Wiki REST API는 loopback-only이며 Authorization header를 거부한다.
- Wiki REST API payload로 runtime connection value를 주입할 수 없다.
- raw source와 approved Wiki page의 trust boundary를 유지한다.
- agentic tools는 workspace policy와 approval gate를 통과한 범위에서만 write/execute를 허용한다.
- raw search result는 `not_approved_for_answer`를 표시한다.
- `modelOverrides`는 secret/baseUrl/header override를 허용하지 않는다.
- external navigation과 window open을 allowlist 밖에서는 차단한다.

## 22. Build and Verification

주요 명령:

```bash
npm install
npm run build
npm run start
npm run build:chat-viewer
```

패키징:

```bash
npm run dist:win
npm run dist:win:portable
npm run dist:win:zip
npm run dist:linux
```

전체 smoke:

```bash
npm run smoke:all
```

핵심 smoke:

```bash
npm run smoke:config
npm run smoke:paths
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

실제 모델/네트워크 또는 모델 다운로드가 필요한 smoke:

```bash
npm run smoke:wiki-reranker-real
npm run smoke:rag-chat-40-docs:real
npm run smoke:rag-chat-40-docs:real-natural
```

새 smoke script 규칙:

- 파일명: `scripts/smoke-<area>.ts`
- 실패 시 `SMOKE FAIL:` 메시지
- 실패 시 비정상 종료 코드

## 23. Acceptance Criteria

현재 구현 기준으로 specification 충족을 판단하는 기준:

- 앱은 data root를 만들고 Provider, IPC, BrowserWindow를 시작한다.
- Electron security smoke가 context isolation, sandbox, nodeIntegration false, webSecurity true를 검증한다.
- Admin에서 upstream Base URL/token/model과 `apiPaths` endpoint 매핑을 저장하고 모델 목록을 가져오거나 fallback catalog를 보여준다.
- Provider는 기본적으로 `/v1/models`, `/v1/chat/completions`를 OpenAI-compatible 형식으로 제공하며, `apiPaths`로 route를 바꿀 수 있다.
- Provider chat은 streaming/non-streaming, RAG metadata, cancellation, history append를 지원한다.
- Wiki REST API는 loopback-only, no Authorization, runtime input rejection을 지킨다.
- Knowledge는 raw source와 Wiki page를 분리 관리한다.
- raw source는 기본 Workspace RAG에 직접 들어가지 않는다.
- Wiki search는 BM25, trigram, optional semantic, graph, optional rerank를 병합한다.
- RAG worker는 adaptive budget, context capacity retry compaction, context packing, citation trace를 생성한다.
- 답변에는 citation audit metadata가 저장될 수 있다.
- Agentic mode는 explicit metadata로만 켜지고 workspace policy 및 approval gate로 보호된 tools만 사용한다.
- Knowledge analysis job은 plan/trace/evidence/result를 저장하고 summary/duplicates 문서를 writeback할 수 있다.
- Markdown viewer는 citation click과 Mermaid/think block rendering을 지원한다.
- Citation modal은 닫기 버튼 외 interaction으로 닫히지 않아 본문 drag/copy가 가능해야 한다.
- 생성 산출물은 직접 수정하지 않고 원본 TS/TSX를 수정한다.

## 24. Known Limitations and Future Work

현재 한계:

- job registry는 메모리 기반이다.
- citation audit는 휴리스틱이며 claim-level semantic 검증이 아니다.
- semantic vector는 embedding 설정과 LanceDB가 준비되어야 동작한다.
- rerank는 CPU 기반이며 첫 실행 시 모델 다운로드가 필요할 수 있다.
- `wikiQuery()` 내부 fallback 구조는 Provider REST query보다 단순하다.
- Knowledge analysis retrieval은 현재 Wiki source row lexical fallback 중심이다.
- raw source materialize는 preview를 만들고 저장은 별도 UI action에 의존한다.

## 25. Code Cleanup and Refactoring Policy

현재 정리 방향은 큰 파일을 무조건 분할하기보다, unused code와 기능 중복을 먼저 줄인 뒤 자연스러운 경계만 모듈화하는 것이다.

삭제 우선순위:

1. repo 전체 참조가 정의 1회뿐인 renderer/helper 함수
2. 제거된 legacy UI flow의 renderer helper와 smoke assertion 잔재
3. 사용하지 않는 package dependency
4. 더 이상 호출되지 않는 fallback/parser/materialize helper

삭제 전 확인:

- `rg`로 repo 전체 참조를 확인한다.
- HTML string, `data-*` selector, IPC channel, worker entry, exported module API처럼 정적 호출이 아닌 사용 가능성을 확인한다.
- 생성물인 `build/`는 직접 수정하지 않고 원본 수정 후 build로 갱신한다.

중복 정리 후보:

- citation ID normalize, citation map 생성, Wiki path 추론
- `window.ChatMarkdownViewer.renderMarkdown` mount/unmount wrapper
- `schema.md`, `log.md` system path 판정과 move/delete/source-pick 정책
- job status label/tone/progress formatting

모듈화 기준:

- 같은 helper가 두 개 이상 화면/엔진에서 공유될 때만 새 모듈을 만든다.
- DOM을 직접 만지는 renderer helper와 순수 formatting/helper는 분리한다.
- store 계층에서는 DB transaction boundary를 유지하고, 문서 CRUD/folder/search/query/vector처럼 책임 단위가 분명할 때만 분리한다.
- smoke test가 존재하지 않는 영역은 삭제/모듈화 전에 최소 정적 smoke 또는 store smoke를 추가한다.

리팩토링 검증 묶음:

- renderer 정리: `npm run build`, `npm run smoke:knowledge-ui`, `npm run smoke:admin-diagnostics-ui`
- Wiki store 정리: `npm run smoke:wiki-store`, `npm run smoke:wiki-management`, 필요 시 `npm run smoke:wiki-query`
- Markdown viewer 정리: `npm run build:chat-viewer`와 citation/Mermaid interaction probe
- dependency 정리: `npm ls`, `npm run build`, 관련 smoke

## 26. Cleanup Candidates

현재 코드 분석 기준의 1차 후보:

- renderer 남은 검토 후보: `renderRagSearchDebugDetails`/`applyRagTraceToDebug` 흐름은 현재 별도 검색 debug state 생성 진입점이 없어 다음 패스에서 유지/삭제 또는 최근 RAG trace 표시 기능으로 복구 여부를 결정한다.
- Wiki store 검토 후보: `simpleDiff`, `relatedWikiRowsInDb`, `extractMaterializeLlmResponse`, `isMalformedJsonMaterialize`, `normalizeChunkMaterializeFragment`, `buildChunkedMaterializeResponse`, `combineRelevanceScores`
- 이번 dependency 정리에서 직접 의존성 제거: `remark-mermaid-plugin`, `rehype-raw`, `rehype-sanitize`, `apache-arrow`. `apache-arrow`는 `@lancedb/lancedb`의 transitive dependency로만 남긴다.

후보는 바로 삭제하지 않고 참조/간접 사용/기능 smoke를 확인한 뒤 낮은 위험도부터 처리한다.

## 27. Future Work

개선 후보:

- 영구 job queue
- citation audit 상세 UI와 semantic claim verification
- RAG eval fixture 확장과 preset별 품질 리포트
- embedding/rerank on-off 비교 리포트
- agentic trace replay
- raw source materialize 검토 workflow 강화
- `renderer/app.ts`, `wikiStore.ts`의 점진적 모듈 분리
- 문서 인코딩과 UI 문자열 정리
