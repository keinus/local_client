# Local RAG Electron

Local RAG Electron은 개인 또는 소규모 팀이 로컬 데스크톱에서 지식 자료를 수집, 정리, 검색하고 LLM 질문 답변에 활용할 수 있게 만든 Electron 기반 RAG 작업 공간입니다. 앱 안에는 OpenAI 호환 Provider 서버, SQLite 기반 LLM Wiki, Workspace 채팅, KB 문서 생성, Knowledge 관리 화면, Admin 운영 도구가 함께 들어 있습니다.

- 패키지: `local-rag-electron`
- 현재 버전: `0.5.5`
- 문서 기준일: `2026-05-17`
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
- raw source 직접 Wiki화, LLM materialize, 긴 문서 chunk materialize
- Workspace Wiki RAG 채팅과 streaming 응답
- 대화 thread 저장과 최근 thread 복원
- `[D1]` 형식 citation, citation modal, citation audit 요약
- BM25, trigram, graph expansion, optional semantic vector 검색
- OpenAI-compatible embeddings API와 LanceDB 기반 vector index
- Transformers.js 기반 local CPU rerank
- context budget, adaptive context window, context compaction, long-context synthesis
- Provider-level read-only agentic tool loop
- KB 생성 모드로 여러 source를 읽고 하나의 Markdown 답변 문서 생성
- Knowledge analysis job으로 중복, 요약, entity/topic 분석 및 Wiki writeback
- Admin diagnostics, job monitor, history review, runtime status, vector status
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

Base URL은 OpenAI 호환 chat completions endpoint 계열을 자동 탐색합니다. 예를 들어 `/api/chat/completions`, `/api/v1/chat/completions`, `/v1/chat/completions`를 순서에 맞게 시도합니다.

### 4. Knowledge에 자료 추가

Knowledge 화면에서 자료를 넣는 방법은 세 가지입니다.

- `Sources`에서 raw source를 직접 추가합니다.
- raw source를 선택해 직접 Wiki page로 저장합니다.
- Markdown folder import로 `.md` 파일들을 Wiki page로 가져옵니다.

raw source는 원본 보관층입니다. Workspace의 기본 RAG 답변에 곧바로 들어가지 않으므로, 답변 근거로 쓰려면 Wiki page로 정리해야 합니다.

### 5. Workspace에서 질문

Workspace의 `대화` 모드에서 질문을 입력합니다. 기본 설정은 `Wiki RAG`가 켜져 있으며, 검색된 Wiki page가 context로 삽입되고 답변에는 `[D1]`, `[D2]` 같은 citation이 붙을 수 있습니다.

## 화면 구성

### Workspace

Workspace는 실제 작업 화면입니다.

- `대화`: Wiki RAG 기반 채팅
- `KB 생성`: 선택 또는 전체 문서를 읽고 하나의 답변 Markdown 생성
- 모델 선택, 모델 새로고침, stream on/off
- RAG on/off, Wiki Top-K 조정
- `Balanced`, `Deep Wiki`, `Fast` preset
- thread 목록과 bulk run 목록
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
- Wiki link, backlink, claim, evidence 확인
- KB 생성 source picker와 연동

### Admin

Admin은 운영과 진단 화면입니다.

- upstream Base URL, token profile, 기본 모델 설정
- 모델 catalog 동기화와 모델 profile 확인
- Provider request limit, timeout, rate limit 설정
- RAG context budget, final chunk count, source diversity 설정
- context compaction, long-context synthesis 설정
- semantic vector와 embedding backend 설정
- vector retry, vector rebuild
- local rerank 설정
- knowledge analysis 설정
- history review
- diagnostics, job monitor, runtime status
- raw config, raw job diagnostics
- Wiki system 문서 `schema.md`, `log.md` 확인과 편집
- logging level, rotate 정책, model override 고급 설정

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
│  ├─ secretStore.ts               # provider key와 upstream token 암호화 저장
│  ├─ historyStore.ts              # JSON 기반 chat thread 저장
│  ├─ wikiStore.ts                 # SQLite Wiki, FTS, import/export, materialize
│  ├─ wikiVectorStore.ts           # embedding 호출과 LanceDB vector index
│  ├─ wikiReranker.ts              # Transformers.js local rerank
│  ├─ contextAssembler.ts          # citation context packing
│  ├─ contextCompactor.ts          # 긴 context 압축
│  ├─ llmClient.ts                 # OpenAI 호환 LLM 호출 공통 유틸
│  ├─ modelCatalog.ts              # upstream 모델 목록 정규화
│  ├─ openAi*Transform.ts          # 모델별 메시지, token, tool schema 변환
│  ├─ agentic/                     # read-only agentic loop
│  ├─ workers/                     # RAG, bulk query, analysis, import worker
│  └─ *Store.ts                    # analysis, bulk query, doc analysis 저장소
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

Provider는 OpenAI-compatible `/models`와 `/chat/completions` 흐름을 제공합니다. Responses API, Files API, Embeddings API의 외부 Provider endpoint는 현재 제공하지 않습니다. Embeddings는 Wiki semantic vector index 내부 기능으로 upstream embedding API를 호출합니다.

## 검색과 RAG

Wiki 검색은 여러 신호를 합쳐 문서를 정렬합니다.

1. 질문에서 phrase, UUID, CVE, MITRE ATT&CK ID, STIX-like ID, 특수문자 포함 token을 추출합니다.
2. SQLite FTS5 BM25로 `title`, `summary`, `body_text`, `body_markdown`, `tags_text`를 검색합니다.
3. trigram FTS로 특수문자와 식별자 검색을 보강합니다.
4. 설정되어 있으면 OpenAI-compatible embeddings와 LanceDB semantic search를 추가합니다.
5. link, backlink, shared evidence, tag 기반 graph expansion을 추가합니다.
6. 설정되어 있으면 local cross-encoder rerank를 적용합니다.
7. context budget, source diversity, final chunk count를 적용해 `[D#]` citation context로 조립합니다.

Semantic vector는 optional입니다. `wiki.semanticSearchEnabled`는 기본 true이지만, `wiki.embeddingProvider` 기본값이 `disabled`이므로 embedding model, dimensions, Base URL, token env를 설정하고 vector rebuild를 실행해야 실제 vector 검색이 동작합니다.

Local rerank도 optional입니다. 기본 모델은 `woxpas-ai/bge-reranker-v2-m3-onnx`이며, `@huggingface/transformers`로 CPU에서 실행됩니다. 처음 켤 때 모델 다운로드가 필요할 수 있습니다.

## Agentic 도구

Provider-level agentic mode는 요청 metadata에 아래 값이 있을 때만 동작합니다.

```json
{
  "metadata": {
    "agentic": { "enabled": true }
  }
}
```

Workspace 일반 대화는 기본적으로 agentic mode를 켜지 않습니다. 현재 agentic tool registry는 read-only 도구만 제공합니다.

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
| 채팅 history | `data/chat-history.json` |
| Agentic history | `data/agentic-history.json` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| Knowledge analysis 결과 | `data/analysis/<jobId>/` |
| KB 생성 결과 | `data/bulk_query/<jobId>/` |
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
npm run smoke:wiki-rest-api
npm run smoke:agentic-tool-validation
npm run smoke:agentic-loop
npm run smoke:bulk-query-use-cases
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
- agentic 도구는 read-only로 제한합니다.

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

Admin에서 Base URL, token profile, token 저장 상태를 확인합니다. upstream 서버가 OpenAI-compatible `/models` 계열 endpoint를 제공해야 합니다.

### 답변이 mock처럼 보입니다

upstream Base URL이나 기본 모델이 비어 있거나 호출에 실패했을 수 있습니다. Admin의 runtime status와 `data/logs/app.log`를 확인합니다.

### Wiki 검색 결과가 부족합니다

먼저 Wiki page가 active 상태인지 확인하고 `npm run smoke:wiki-query`를 실행합니다. semantic vector를 켰다면 embedding 설정과 vector rebuild 상태도 확인합니다.

### Semantic vector가 동작하지 않습니다

`wiki.embeddingProvider` 기본값은 `disabled`입니다. Admin에서 provider, model, dimensions, embedding Base URL, token env를 설정하고 vector rebuild를 실행해야 합니다.

### Local rerank가 느립니다

rerank는 CPU에서 query-document pair를 다시 scoring합니다. `rerankCandidateLimit`, `rerankBatchSize`, `rerankMaxLength`를 줄이거나 필요할 때만 켭니다.

### raw source가 채팅 근거로 바로 쓰이지 않습니다

정상 동작입니다. raw source는 미검토 원본입니다. Knowledge에서 Wiki page로 정리한 뒤 질문하세요.
