# Local RAG Electron

로컬에서 지식을 정리하고, 검색하고, 질문에 답하는 Electron 기반 RAG 작업 공간입니다. Local RAG Electron은 데스크톱 UI, 로컬 OpenAI 호환 Provider, SQLite 기반 LLM Wiki, Workspace RAG 채팅, KB 답변 문서 생성, Admin 진단 도구를 한 앱 안에 담고 있습니다.

이 저장소는 아직 빠르게 발전하는 프로젝트입니다. 문서는 현재 코드에 실제로 들어있는 기능을 기준으로 작성되어 있으며, 처음 만지는 분도 차근차근 따라올 수 있도록 친절한 설명을 우선합니다.

- 기준 버전: `local-rag-electron 0.5.1`
- 문서 기준일: `2026-05-13`
- 주요 런타임: Electron, TypeScript, SQLite FTS5, LanceDB, Transformers.js, OpenAI-compatible upstream
- 관련 문서: [제품 요구사항](./prd.md), [사용자 매뉴얼](./manual.md)

## 목차

- [무엇을 할 수 있나요?](#무엇을-할-수-있나요)
- [빠른 시작](#빠른-시작)
- [화면 구성](#화면-구성)
- [프로젝트 구조](#프로젝트-구조)
- [아키텍처 개요](#아키텍처-개요)
- [검색과 RAG](#검색과-rag)
- [로컬 Provider API](#로컬-provider-api)
- [설정과 데이터 저장](#설정과-데이터-저장)
- [개발 명령](#개발-명령)
- [검증과 스모크 테스트](#검증과-스모크-테스트)
- [보안 원칙](#보안-원칙)
- [기여 가이드](#기여-가이드)
- [문제 해결](#문제-해결)

## 무엇을 할 수 있나요?

Local RAG Electron의 핵심은 "내가 가진 자료를 로컬 Wiki로 정리하고, 그 Wiki를 근거로 질문에 답하게 하는 것"입니다.

주요 기능은 다음과 같습니다.

- 로컬 OpenAI 호환 Provider 제공
- 업스트림 OpenAI-compatible 모델 카탈로그 조회
- Workspace 기반 Wiki RAG 채팅
- KB 생성 모드로 선택/전체 문서에서 단일 답변 문서 생성
- LLM Wiki page, folder, raw source 관리
- Markdown 폴더 가져오기와 Wiki Markdown export
- SQLite FTS5 BM25 검색
- 특수문자/식별자 보강용 trigram 검색
- 선택적 OpenAI-compatible embedding + LanceDB semantic vector 검색
- 선택적 로컬 CPU cross-encoder rerank
- RAG trace, citation, citation audit 요약
- Provider-level 읽기 전용 Agentic tool loop
- 로컬 전용 Wiki REST API
- Admin 설정, 모델 카탈로그, vector rebuild, diagnostics, Wiki system 문서 관리
- 실행형 smoke script 중심 검증

## 빠른 시작

### 1. 의존성 설치

```bash
npm install
```

`postinstall` 단계에서 TypeScript 빌드와 네이티브 모듈 재빌드가 실행됩니다. 네이티브 모듈 문제가 생기면 아래 명령을 한 번 더 실행해도 됩니다.

```bash
npm run rebuild:native
```

### 2. 앱 실행

```bash
npm run start
```

`npm run start`는 먼저 `npm run build`를 실행한 뒤 Electron 앱을 엽니다.

### 3. Admin에서 모델 연결

앱이 열리면 `Admin`으로 이동해 다음 값을 설정합니다.

1. 업스트림 `Base URL`을 입력합니다.
2. Bearer token이 필요한 서버라면 `토큰` 영역에서 Secret을 저장합니다.
3. `모델 동기화`를 눌러 모델 목록을 가져옵니다.
4. 기본 모델을 고르고 `설정 저장`을 누릅니다.

업스트림이 아직 준비되지 않아도 앱은 mock 응답 fallback으로 동작합니다. 다만 실제 RAG 답변 품질을 보려면 chat completion을 지원하는 OpenAI 호환 서버가 필요합니다.

### 4. Knowledge에 자료 넣기

`Knowledge`에서 두 가지 방식으로 자료를 넣을 수 있습니다.

- `Sources` 탭에서 raw source를 추가한 뒤 Wiki page로 정리합니다.
- Markdown 폴더 가져오기로 `.md` 파일을 Wiki로 가져옵니다.

Workspace RAG는 기본적으로 승인된 Wiki page만 읽습니다. raw source는 원본 근거 레이어이며, 바로 답변 context에 들어가지 않습니다.

### 5. Workspace에서 질문

`Workspace`의 `대화` 모드에서 질문을 입력합니다. 답변에는 `[D1]` 같은 citation이 붙을 수 있고, citation을 누르면 해당 Wiki 문서를 Knowledge에서 확인할 수 있습니다.

## 화면 구성

현재 메인 메뉴는 세 개다.

- `Workspace`: Wiki RAG 채팅과 KB 답변 문서 생성
- `Knowledge`: Wiki page, folder, raw source, Markdown import 관리
- `Admin`: 연결 설정, 모델, RAG 정책, embedding/rerank, diagnostics 관리

### Workspace

Workspace는 실제 작업을 하는 화면입니다.

- `대화`: Wiki RAG를 붙인 채팅
- `KB 생성`: 선택한 문서 또는 전체 문서에서 질의에 대한 답변 Markdown 생성

대화 모드의 세션 프리셋은 다음과 같습니다.

| 프리셋 | Wiki Top-K | 추천 상황 |
| --- | ---: | --- |
| `Balanced` | 20 | 일반 질문 |
| `Deep Wiki` | 30 | 근거를 더 넓게 보고 싶을 때 |
| `Fast` | 8 | 빠른 응답이 더 중요할 때 |

### Knowledge

Knowledge는 지식베이스를 관리하는 화면입니다.

- `Wiki`: 승인된 Wiki 문서 관리
- `Sources`: raw source 관리
- Markdown 폴더 가져오기
- raw source에서 Wiki page 생성
- LLM materialize로 raw source를 Wiki 초안으로 변환
- Wiki link, folder, category, tag, 정렬 관리

### Admin

Admin은 운영과 진단을 담당합니다.

- 업스트림 Base URL과 token 저장
- 모델 카탈로그 동기화
- 기본 모델 저장
- 기본 RAG, context budget, source diversity 설정
- Semantic Vector 설정과 vector rebuild
- Local rerank 설정
- Knowledge analysis 설정
- 로그 레벨과 rotate 정책
- Job monitor, history snapshot, runtime status
- Wiki system 문서 `schema.md`, `log.md` 관리

## 프로젝트 구조

```text
.
├── main.ts                         # Electron main process 시작점
├── preload.ts                      # 안전한 renderer bridge
├── renderer/
│   ├── app.ts                      # Workspace, Knowledge, Admin UI
│   ├── chat-markdown-viewer.tsx    # 채팅 Markdown viewer 원본
│   ├── styles.css                  # 화면 스타일
│   └── assets/
├── src/
│   ├── providerServer.ts           # 로컬 Provider와 Wiki REST API
│   ├── ipc.ts                      # Renderer-main IPC 계약
│   ├── wikiStore.ts                # SQLite Wiki, FTS, import/export, materialize
│   ├── wikiVectorStore.ts          # embedding 호출과 LanceDB vector store
│   ├── wikiReranker.ts             # Transformers.js 기반 CPU rerank
│   ├── contextAssembler.ts         # context 선택, citation, budget packing
│   ├── contextCompactor.ts         # context compaction
│   ├── citationAudit.ts            # citation 사용/누락 점검
│   ├── ragEval.ts                  # deterministic RAG 평가 harness
│   ├── agentic/                    # 읽기 전용 agentic tool loop
│   └── workers/                    # worker thread entrypoint
├── scripts/                        # build, package, smoke scripts
├── build/                          # 생성 산출물
├── dist/                           # 패키징 산출물
└── output/                         # 평가/실행 산출물
```

`build/`, `dist/`, `output/`은 생성 산출물입니다. 직접 수정하지 않는 편이 안전합니다.

채팅 Markdown viewer를 바꿀 때는 생성물인 `build/renderer/chat-markdown-viewer.bundle.js`가 아니라 `renderer/chat-markdown-viewer.tsx`를 수정한 뒤 아래 명령을 실행합니다.

```bash
npm run build:chat-viewer
```

## 아키텍처 개요

### Electron main process

`main.ts`는 앱 실행 시 다음 순서로 초기화합니다.

1. 데이터 루트를 정합니다.
2. 설정, 시크릿, 로그, history store를 준비합니다.
3. 로컬 Provider를 시작합니다.
4. IPC handler를 등록합니다.
5. 보안 기본값이 적용된 `BrowserWindow`를 만듭니다.

Electron 보안 기본값은 유지해야 합니다.

- `contextIsolation: true`
- `sandbox: true`
- `nodeIntegration: false`
- `webSecurity: true`

### Preload bridge

`preload.ts`는 `window.appApi`만 renderer에 노출합니다. Renderer는 Node API를 직접 만지지 않고 이 브리지를 통해 Provider, config, history, Wiki, job, diagnostics 기능을 호출합니다.

### Provider server

`src/providerServer.ts`는 로컬 OpenAI 호환 Provider입니다. Workspace UI도 이 Provider를 통해 질문을 보냅니다.

지원하는 OpenAI 호환 엔드포인트:

- `GET /v1/models`
- `POST /v1/chat/completions`

로컬 전용 Wiki REST API:

- `POST /v1/wiki/docs`
- `POST /v1/wiki/query`

### Worker threads

무거운 작업은 worker로 분리되어 UI를 막지 않습니다.

- `ragWorker`: Wiki 검색과 context 조립
- `bulkQueryWorker`: KB 답변 문서 생성
- `analysisWorker`: 지식 분석 job
- `wikiImportWorker`: Markdown 폴더 가져오기

## 검색과 RAG

검색은 단순 키워드 매칭 하나로 끝나지 않습니다. 현재 Wiki 검색은 BM25, trigram, semantic vector, graph expansion, optional rerank를 조합합니다.

### BM25 검색

SQLite FTS5의 `unicode61` tokenizer를 사용합니다. 검색 대상 컬럼은 다음과 같습니다.

- `title`
- `summary`
- `body_text`
- `body_markdown`
- `tags_text`

`body_markdown`을 검색 대상에 포함하는 이유는 Markdown 원문 속 ID, 링크, 코드성 식별자, 특수문자 조합을 잃지 않기 위해서입니다.

FTS token character:

```text
_-.:/@#%+~$
```

### Trigram 보조 검색

`wiki_docs_trigram_fts`는 `body_markdown`을 trigram tokenizer로 별도 색인합니다. STIX ID, CVE, URL 조각, 기호가 섞인 문자열처럼 일반 tokenizer가 놓칠 수 있는 검색어를 보강합니다.

### Semantic vector 검색

Semantic vector 검색은 OpenAI-compatible embeddings API와 LanceDB를 사용합니다. 검색 토글은 기본으로 켜져 있지만, embedding provider 기본값은 `disabled`라서 backend/model/dimensions/base URL이 준비된 경우에만 실행됩니다.

Semantic vector 검색은 다음 조건이 모두 맞을 때만 실행됩니다.

- `wiki.semanticSearchEnabled: true`
- `wiki.semanticScoreThreshold: 0.7`
- `wiki.embeddingProvider: openai_compatible`
- embedding model, dimensions, base URL 설정 완료
- LanceDB 사용 가능

LanceDB 검색은 cosine distance로 실행하고, 내부 relevance score는 `1 / (1 + cosine_distance)`로 환산합니다. `semanticScoreThreshold` 미만인 vector hit은 top-k 안에 들어와도 버리며, threshold를 통과한 문서가 top-k보다 적거나 0개여도 그대로 반환합니다. `0`으로 설정하면 cutoff를 끕니다.

Semantic vector 검색은 BM25/trigram을 대체하지 않습니다. 실패하면 debug에 오류를 남기고 lexical 검색은 계속 동작합니다.

### Local CPU rerank

Local rerank는 `@huggingface/transformers`와 ONNX sequence classification 모델을 사용합니다. 기본 모델은 다국어 CPU rerank에 맞춘 `woxpas-ai/bge-reranker-v2-m3-onnx`이며, 기본 dtype은 다운로드 크기와 CPU 지연을 줄이기 위해 `q8`입니다.

기본값은 꺼져 있습니다. Admin의 `Semantic Vector` 영역에서 `Local rerank`를 켜면, 검색 병합 후보 상위 N개를 cross-encoder가 다시 점수화합니다.

주요 설정:

- `rerankEnabled`
- `rerankModel`
- `rerankCandidateLimit`
- `rerankBatchSize`
- `rerankMaxLength`
- `rerankTimeoutMs`
- `rerankScoreWeight`
- `rerankAllowRemoteModels`
- `rerankDtype`

모델 다운로드를 허용하면 처음 실행 시 Hugging Face 모델 파일을 내려받습니다. 운영 환경에서 완전 오프라인으로 쓰려면 모델 캐시를 미리 준비하고 remote download를 끄는 방식이 좋습니다.

기본 모델 실사용 검증은 별도 real smoke로 실행합니다. 이 명령은 처음 실행할 때 약 560MB의 q8 ONNX 모델 파일을 내려받습니다.

```bash
npm run smoke:wiki-reranker-real
```

이 검증은 `woxpas-ai/bge-reranker-v2-m3-onnx`를 실제로 로드해 query-document pair를 점수화하고, 다운로드 후 `rerankAllowRemoteModels: false` 상태에서도 캐시 실행이 되는지 확인합니다.

### Rerank 모델을 배포물에 포함하기

기본 배포는 모델을 포함하지 않고 필요할 때 다운로드합니다. 완전 오프라인 배포가 필요하면 q8 모델 캐시를 `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/` 아래에 준비한 뒤 패키징합니다. `electron-builder`는 `resources/`를 `extraResources`로 포함하며, 앱은 패키지의 `resources/models/transformers` 또는 `LOCAL_RAG_TRANSFORMERS_MODEL_PATH`를 로컬 모델 경로로 먼저 확인합니다.

배포 포함 시 주의할 점:

- q8 ONNX 모델만 포함해도 배포 크기가 약 560MB 증가합니다.
- 모델 고지문은 [resources/THIRD_PARTY_MODELS.md](./resources/THIRD_PARTY_MODELS.md)에 보관합니다.
- 라이선스 원문은 [resources/licenses/MIT.txt](./resources/licenses/MIT.txt)와 [resources/licenses/Apache-2.0.txt](./resources/licenses/Apache-2.0.txt)에 보관합니다.
- ONNX export repo는 `license: mit`로 표시하지만, 원본 `BAAI/bge-reranker-v2-m3` 모델은 `license: apache-2.0`로 표시되어 있습니다. 둘 다 재배포가 가능한 permissive 계열이므로 포함 배포는 가능하다고 판단하되, 배포물에는 모델 출처 URL, 라이선스 고지, 인용 정보를 함께 보존하는 방식이 안전합니다.
- 저장소에는 대용량 모델 파일을 커밋하지 않도록 `resources/models/transformers/`가 `.gitignore`에 포함되어 있습니다.

### Raw-only 검색

raw source는 승인된 답변 근거가 아닙니다. agentic 도구의 `raw_search_sources`는 이제 `rawOnly: true`로 실제 raw layer만 검색합니다. wiki+raw를 섞은 뒤 필터링하지 않으므로 Wiki 결과가 상위 후보를 채워 raw 결과가 밀려나는 문제가 없습니다.

### RAG context 조립

검색 후보는 `contextAssembler`에서 다음 정책으로 최종 context가 됩니다.

- source diversity cap
- final context chunk count
- reverse packing
- model context window
- output token reserve
- context char budget
- optional context compaction

답변에는 `[D1]` 같은 citation ID가 포함될 수 있고, citation audit은 citation 사용/누락 상태를 요약합니다.

## Agentic 도구

Provider-level agentic mode는 요청 metadata에 `agentic.enabled: true`가 있을 때만 실행됩니다. Workspace UI의 일반 대화는 현재 이 값을 자동으로 보내지 않습니다.

현재 tool registry의 도구는 모두 읽기 전용입니다.

- `rag_retrieve`
- `wiki_search`
- `wiki_search_docs`
- `wiki_search_chunks`
- `wiki_read_chunk`
- `wiki_read_neighbors`
- `raw_search_sources`
- `wiki_get_doc`
- `conversation_context`

파일 수정, shell 실행, 임의 네트워크 호출 도구는 제공하지 않습니다.

## 로컬 Provider API

기본 Provider 설정:

- Host: `127.0.0.1`
- Port: `17373`
- 인증: `Authorization: Bearer <providerKey>`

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
    "messages": [
      { "role": "user", "content": "Wiki에서 중요한 내용을 요약해줘" }
    ],
    "stream": false,
    "metadata": {
      "rag": { "enabled": true, "doc_top_k": 20 }
    }
  }'
```

Provider는 OpenAI-compatible chat/models 일부를 제공합니다. Responses API, Files API, Embeddings API는 현재 제공하지 않습니다.

## 설정과 데이터 저장

런타임 데이터는 저장소 루트가 아니라 실행 파일 기준 데이터 폴더에 저장됩니다.

```text
dirname(process.execPath)/data
```

`PORTABLE_EXECUTABLE_DIR`을 지정하면 그 아래의 `data/`가 사용됩니다.

주요 저장 위치:

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| 채팅 히스토리 | `data/chat-history.json` |
| Agentic 기록 | `data/agentic-history.json` |
| 로그 | `data/logs/app.log` |
| Provider key | `data/secrets/provider_key.bin` |
| 업스트림 token | `data/secrets/openwebui_token_<profile>.bin` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| Wiki vector store | `data/lancedb/wiki_vectors/` |
| Transformers 모델 캐시 | `data/models/transformers/` |
| KB 생성 결과 | `data/bulk_query/<jobId>/` |
| RAG 평가 결과 | `output/rag_eval/` |

token은 `app-config.json`에 저장하지 않습니다. 로컬 master key와 AES-GCM 기반 secret file로 저장됩니다.

## 개발 명령

설치:

```bash
npm install
```

개발 실행:

```bash
npm run start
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

패키징:

```bash
npm run dist:win
npm run dist:win:portable
npm run dist:linux
```

## 검증과 스모크 테스트

전체 검증:

```bash
npm run smoke:all
```

자주 쓰는 개별 검증:

```bash
npm run smoke:config
npm run smoke:provider:validate
npm run smoke:ipc-contract
npm run smoke:electron-security
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-vector-sync
npm run smoke:wiki-rag-worker
npm run smoke:wiki-reranker-real
npm run smoke:wiki-import-folder
npm run smoke:wiki-rest-api
npm run smoke:agentic-tool-validation
npm run smoke:rag-eval-suite
npm run smoke:admin-diagnostics-ui
```

새 smoke script를 추가할 때는 `scripts/smoke-<area>.ts` 형식을 따르고, 실패 시 `SMOKE FAIL:` 메시지와 비정상 종료 코드를 남겨주세요.

## 보안 원칙

이 앱은 로컬 작업 도구지만, RAG와 raw source를 다루기 때문에 보안 경계가 중요합니다.

- Electron 보안 기본값을 약화하지 않습니다.
- Renderer는 preload bridge를 통해서만 main process와 통신합니다.
- Provider key와 upstream token은 커밋하지 않습니다.
- token은 config JSON에 저장하지 않습니다.
- Wiki REST API는 loopback 전용입니다.
- Wiki REST API는 Authorization header와 runtime 연결값 payload를 거부합니다.
- raw source는 승인된 답변 근거가 아닙니다.
- agentic 도구는 읽기 전용으로 유지합니다.

## 기여 가이드

기여를 환영합니다. 작은 개선도 좋습니다.

권장 흐름:

1. 관련 코드를 먼저 읽습니다.
2. 기존 스타일을 유지합니다.
3. 변경 범위를 작게 잡습니다.
4. 필요한 smoke script를 추가하거나 갱신합니다.
5. 변경한 영역의 검증 명령을 PR 본문에 적습니다.

코드 스타일:

- CommonJS 모듈
- TypeScript
- 2칸 들여쓰기
- 세미콜론
- 작은따옴표
- 함수/변수 `camelCase`
- React 컴포넌트 `PascalCase`
- smoke script 파일명 `scripts/smoke-<area>.ts`

커밋 메시지는 최근 히스토리와 맞춰 `feat:`, `feat(scope):`, `refactor:`, `docs:`, `chore:` 형식을 권장합니다.

## 문제 해결

### 앱은 열리는데 실제 모델 답변이 안 나와요

Admin에서 Base URL, token, 기본 모델을 확인하세요. 업스트림이 OpenAI-compatible chat completions를 지원해야 합니다.

### Wiki 검색 결과가 이상해요

먼저 `npm run smoke:wiki-query`를 실행해 검색 계층이 정상인지 확인하세요. Semantic vector를 켰다면 embedding 설정과 vector rebuild 상태도 확인하세요.

### Semantic vector 검색이 안 돼요

Semantic search 토글은 기본 enabled지만 embedding provider는 기본 `disabled`입니다. Admin에서 provider, model, dimensions, base URL, token env를 설정하고 vector rebuild를 실행해야 합니다. 관련 문서가 너무 적게 나오면 `Score cutoff`를 낮추고, 비연관 문서가 끼면 값을 올리세요.

### Local rerank를 켰는데 느려요

rerank는 후보마다 query-document pair를 모델에 통과시키므로 BM25보다 느립니다. 기본값은 `q8` 모델을 사용하고, timeout이 나면 rerank worker를 종료해 CPU 작업을 끊습니다. 계속 느리면 `rerankCandidateLimit`, `rerankBatchSize`, `rerankMaxLength`를 줄여보세요.

### raw source가 채팅 답변에 안 들어와요

정상 동작입니다. raw source는 미승인 원본 레이어이며, 기본 Workspace RAG는 Wiki page만 검색합니다. raw 내용을 답변 근거로 쓰려면 먼저 Wiki page로 정리하세요.

### Electron native module 오류가 나요

아래 명령을 실행해 네이티브 모듈을 다시 빌드하세요.

```bash
npm run rebuild:native
```

### 문서만 수정했는데 어떤 검증을 돌리면 좋나요?

문서가 기능 설명을 바꿨다면 최소한 아래 명령을 권장합니다.

```bash
npm run smoke:admin-diagnostics-ui
```

검색 설명을 바꿨다면 아래도 함께 실행하는 편이 좋습니다.

```bash
npm run smoke:wiki-query
```
