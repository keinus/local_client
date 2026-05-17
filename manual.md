# Local RAG Electron 사용 매뉴얼

이 문서는 Local RAG Electron `0.5.5`를 설치하고, 자료를 넣고, Wiki RAG로 질문하고, KB 문서를 생성하고, Admin에서 운영 상태를 확인하는 절차를 설명합니다.

- 문서 기준일: `2026-05-17`
- 관련 문서: [README](./README.md), [PRD](./prd.md)

## 1. 준비와 설치

### 1.1 필요한 도구

- Node.js 20 이상
- npm
- Windows에서 native module prebuild를 받지 못하는 환경이라면 Python 3, Visual Studio Build Tools C++ 도구

현재 프로젝트는 Electron 33, TypeScript, `better-sqlite3`, LanceDB, Transformers.js를 사용합니다. native module이 Electron ABI와 맞아야 하므로 설치 후 문제가 생기면 native rebuild를 다시 실행합니다.

### 1.2 의존성 설치

저장소 루트에서 실행합니다.

```bash
npm install
```

설치 과정에서 다음 작업이 자동으로 실행됩니다.

- TypeScript 빌드
- `better-sqlite3` 등 native dependency 재빌드

native module 관련 오류가 있으면 아래 명령을 실행합니다.

```bash
npm run rebuild:native
```

### 1.3 빌드 확인

```bash
npm run build
```

채팅 Markdown viewer만 수정한 경우에는 아래 명령으로 해당 번들을 갱신할 수 있습니다.

```bash
npm run build:chat-viewer
```

### 1.4 앱 실행

```bash
npm run start
```

`npm run start`는 빌드를 먼저 실행한 뒤 Electron 창을 엽니다.

## 2. 첫 실행 설정

첫 실행 후에는 Admin에서 upstream 모델 서버를 연결하는 것이 좋습니다. upstream이 없어도 일부 화면은 열리지만, 실제 LLM 응답, materialize, KB 생성, analysis 품질은 upstream 모델이 있어야 자연스럽게 동작합니다.

### 2.1 Admin으로 이동

왼쪽 메뉴에서 `Admin`을 선택합니다.

Admin은 여러 section으로 나뉩니다.

- `연결`: Base URL, token, 모델 목록
- `RAG`: retrieval, context, semantic vector, rerank
- `지식 정리`: knowledge analysis 설정
- `History`: 대화 저장소 검토
- `진단`: job, runtime, raw diagnostics
- `Wiki System`: `schema.md`, `log.md`
- `고급`: logging, request limit, model override

### 2.2 Base URL 입력

upstream 서버 주소를 입력합니다.

예:

```text
http://127.0.0.1:11434
https://openwebui.example.com
```

앱은 OpenAI 호환 endpoint를 자동 탐색합니다.

- 모델 목록: `/api/v1/models`, `/v1/models`
- 채팅: `/api/chat/completions`, `/api/v1/chat/completions`, `/v1/chat/completions`

### 2.3 Token 저장

Bearer token이 필요한 서버라면 token 영역에 값을 입력하고 저장합니다.

중요:

- token은 `data/app-config.json`에 저장되지 않습니다.
- token은 `data/secrets/openwebui_token_<profile>.bin`에 암호화 저장됩니다.
- profile ID를 바꾸면 profile별 token 파일도 달라집니다.

### 2.4 모델 동기화

`모델 동기화`를 눌러 모델 catalog를 가져옵니다. catalog에서 기본 모델을 선택하고 설정을 저장합니다.

모델 catalog에는 가능한 경우 다음 정보가 표시됩니다.

- model id와 label
- context window
- max output tokens
- parameter size, quantization, family
- supported parameters
- tool call 전략
- JSON mode, temperature, reasoning 관련 추정값

모델별 profile은 OpenAI-compatible API 차이를 줄이는 데 사용됩니다. 예를 들어 일부 모델은 `max_tokens`를 생략하거나, native tool call 대신 JSON fallback을 사용합니다.

## 3. 화면별 사용법

## 3.1 Workspace

Workspace는 질문하고 답변을 받는 기본 작업 화면입니다.

### 대화 모드

1. 상단 mode switch에서 `대화`를 선택합니다.
2. 모델을 선택합니다.
3. `RAG`가 켜져 있는지 확인합니다.
4. 필요하면 preset 또는 `Wiki Top-K`를 조정합니다.
5. 질문을 입력하고 전송합니다.

대화 모드의 주요 옵션:

| 옵션 | 설명 |
| --- | --- |
| `모델` | 현재 대화에 사용할 upstream model |
| `Stream` | 응답 streaming 여부 |
| `RAG` | Wiki RAG context 삽입 여부 |
| `Wiki Top-K` | retrieval 후보 수 |
| `Balanced` | 기본 Top-K 20 |
| `Deep Wiki` | 기본 Top-K 30 |
| `Fast` | 기본 Top-K 8 |

전송하면 앱은 다음 순서로 동작합니다.

1. 마지막 사용자 질문을 retrieval query로 사용합니다.
2. Wiki page를 검색합니다.
3. context budget에 맞게 문서를 고릅니다.
4. system message 뒤에 RAG context를 삽입합니다.
5. upstream chat completions endpoint로 요청합니다.
6. streaming이면 delta를 받아 화면에 표시합니다.
7. 응답과 RAG trace를 history에 저장합니다.

### Citation 확인

답변에 `[D1]`, `[D2]` 같은 citation이 있으면 클릭할 수 있습니다. citation modal에서 해당 source URI, title, section, context pack 정보를 확인하고 Knowledge의 문서로 이동할 수 있습니다.

Citation audit는 다음을 요약합니다.

- 사용 가능한 citation ID
- 답변에서 사용된 citation ID
- 존재하지 않는 citation ID
- citation이 없는 factual sentence 후보
- coverage 비율

이 audit는 문장 수준의 엄밀한 검증이 아니라 휴리스틱 기반 점검입니다.

### 응답 중단

응답 중에는 중단 버튼으로 provider request를 abort할 수 있습니다. streaming 중단 시 이미 표시된 내용은 pending message로 정리되고, 완료된 응답은 history에 저장됩니다.

### History와 thread

대화는 `data/chat-history.json`에 thread 단위로 저장됩니다.

- 최근 thread 목록이 Workspace sidebar에 표시됩니다.
- 마지막 active thread ID는 history store와 `localStorage`에 best-effort로 저장됩니다.
- Admin의 History section에서 저장된 message와 metadata를 확인할 수 있습니다.

## 3.2 KB 생성 모드

KB 생성은 여러 source를 읽어 하나의 Markdown 답변 문서를 만드는 기능입니다. 일반 채팅보다 더 긴 결과와 근거 표를 만들 때 사용합니다.

### 실행 절차

1. Workspace에서 `KB 생성` 모드를 선택합니다.
2. `자료 레이어`를 고릅니다.
3. 실행 범위를 선택합니다.
4. source picker에서 문서를 선택합니다.
5. 질문 또는 생성 목표를 입력합니다.
6. 실행합니다.
7. 결과 Markdown을 확인합니다.
8. 필요하면 `문서로 저장`으로 Wiki query 문서에 저장합니다.

### 자료 레이어

| 값 | 설명 |
| --- | --- |
| `Raw + Wiki` | raw source와 Wiki page를 모두 읽습니다. |
| `Raw` | raw source만 읽습니다. |
| `Wiki` | 정리된 Wiki page만 읽습니다. |

### 실행 범위

| 값 | 설명 |
| --- | --- |
| `선택 문서` | source picker에서 선택한 문서만 읽습니다. |
| `전체 문서` | 해당 layer의 전체 문서를 읽습니다. |

### scan unit

현재 IPC는 다음 scan unit을 지원합니다.

- `auto`
- `section`
- `article`
- `heading`
- `chunk`

UI에서는 기본적으로 `auto`를 사용합니다. 내부적으로 outline을 만든 뒤 candidate unit을 선택하고, 각 unit에서 evidence row를 추출한 다음 Markdown 답변을 합성합니다.

### 출력 파일

KB 생성 job 산출물은 아래 위치에 저장됩니다.

```text
data/bulk_query/<jobId>/
```

주요 파일:

- `plan.json`
- `trace.jsonl`
- `units.jsonl`
- `result.json`
- `result.md`

`saveMode`가 `derived_doc`이면 결과는 `wiki/queries/<slug>.md` 형태의 Wiki page로도 저장됩니다.

## 3.3 Knowledge

Knowledge는 raw source와 Wiki page를 관리하는 화면입니다.

### Wiki tab

Wiki tab에서는 정리된 문서를 관리합니다.

가능한 작업:

- 문서 검색
- 문서 상세 보기
- 새 Wiki page 생성
- 문서 수정
- 문서 이동
- 문서 삭제
- folder 생성, 이름 변경, 삭제
- category와 sort order 기반 정렬
- tag 필터
- source 연결 확인
- link와 backlink 확인
- claim과 evidence 확인

Workspace RAG는 기본적으로 active 상태의 Wiki page를 검색합니다.

### Sources tab

Sources tab은 raw source를 관리합니다.

가능한 작업:

- raw source 추가
- raw source 본문 교체
- raw source 삭제
- raw source에서 직접 Wiki page 생성
- LLM materialize 실행
- raw source와 연결된 Wiki page 확인

raw source는 미검토 자료입니다. `raw_search_sources` agentic tool은 raw-only 검색을 할 수 있지만, 결과에는 `not_approved_for_answer: true` 성격이 붙습니다.

### 직접 Wiki page 만들기

raw source를 선택한 뒤 직접 Wiki로 추가할 수 있습니다. 이 방식은 raw 본문을 바탕으로 기본 Wiki page draft를 만들고, 사용자가 제목, 요약, tag, body를 조정해서 저장하는 흐름입니다.

### LLM materialize

LLM materialize는 raw source를 하나의 Wiki 문서로 정리합니다.

동작 방식:

- 짧은 문서는 single pass로 처리합니다.
- 긴 문서는 chunk로 나누어 fragment를 생성한 뒤 하나의 문서로 합칩니다.
- 결과 path는 기본적으로 `wiki/sources/<slug>.md`를 선호합니다.
- source coverage, claim, evidence metadata를 함께 만들 수 있습니다.

materialize에는 upstream model이 필요합니다. 설정이 없거나 호출에 실패하면 오류가 표시됩니다.

### Markdown folder import

Markdown folder import는 폴더 안의 `.md` 파일을 Wiki로 가져옵니다.

설정 항목:

- 가져올 폴더
- target mode
- custom target path
- conflict policy

Conflict policy:

- `skip`: 기존 문서 유지
- `overwrite`: 기존 Wiki 문서 덮어쓰기
- `rename`: 새 이름으로 가져오기

Import job은 worker thread에서 실행되고 job monitor에 표시됩니다. 완료 후 Wiki index와 vector sync queue가 갱신됩니다.

## 3.4 Admin

### 연결 설정

Admin의 연결 section에서 다음 값을 설정합니다.

- upstream Base URL
- upstream profile ID
- upstream token
- 기본 모델

설정 저장 후 일부 값은 즉시 반영됩니다. Provider listen host와 port처럼 프로세스 시작 시 필요한 값은 재시작이 필요할 수 있습니다.

### RAG 기본값

주요 설정:

| 설정 | 기본값 | 설명 |
| --- | ---: | --- |
| `enabledDefault` | `true` | Provider request metadata가 없을 때 RAG 기본 on/off |
| `contextMaxCharsTotal` | `64000` | 전체 context 문자 budget |
| `contextDocsMaxChars` | `52000` | 문서 context 문자 budget |
| `docTopKDefault` | `20` | 기본 Wiki Top-K |
| `finalContextChunkCount` | `20` | 최종 context chunk 수 |
| `sourceDiversityCap` | `2` | 같은 source group에서 가져올 최대 chunk |
| `reversePacking` | `true` | 최종 rendering 순서 |

### Context compaction

문서가 budget을 초과하면 context compaction이 동작할 수 있습니다.

기본값:

- enabled: true
- LLM compaction: false
- target chars: 1800
- max docs: 12
- timeout: 20000 ms

LLM compaction을 켜려면 upstream model runtime이 필요합니다. 꺼져 있으면 휴리스틱 fallback compaction을 사용합니다.

### Long-context synthesis

검색 결과가 많고 일반 context 삽입으로 답변하기 어렵다고 판단되면 long-context synthesis를 사용할 수 있습니다.

기본값:

- enabled: true
- min docs: 24
- group size: 10
- group max tokens: 4096
- final max tokens: 8192

이 기능은 non-stream 요청에서 긴 RAG 답변을 여러 단계로 합성하는 데 사용됩니다.

### Semantic vector

Semantic vector를 사용하려면 다음 값이 필요합니다.

1. Semantic search enabled
2. embedding provider: `openai_compatible`
3. embedding model
4. embedding dimensions
5. embedding Base URL
6. token env
7. vector rebuild

기본값:

| 설정 | 기본값 |
| --- | --- |
| semantic search | `true` |
| semantic score threshold | `0.7` |
| embedding provider | `disabled` |
| semantic limit | `20` |
| vector sync mode | `after_commit` |

Vector relevance는 cosine distance를 `1 / (1 + distance)`로 변환합니다. `semanticScoreThreshold` 미만의 vector hit는 제거됩니다. 값을 `0`으로 두면 cutoff를 끕니다.

### Local rerank

Local rerank는 BM25, trigram, semantic, graph로 모은 후보를 CPU cross-encoder로 다시 정렬합니다.

기본값:

| 설정 | 기본값 |
| --- | --- |
| enabled | `false` |
| provider | `local_transformers` |
| model | `woxpas-ai/bge-reranker-v2-m3-onnx` |
| candidate limit | `24` |
| batch size | `8` |
| max length | `512` |
| timeout ms | `20000` |
| score weight | `0.8` |
| allow remote models | `true` |
| dtype | `q8` |

처음 실행할 때 모델 파일 다운로드가 필요할 수 있습니다. offline 배포를 하려면 `resources/models/transformers/` 아래에 모델 cache를 준비합니다.

### Knowledge analysis

Knowledge analysis는 source를 읽고 지식 정리 결과를 생성하는 job입니다.

설정:

- mode: `off`, `manual_only`, `auto`
- model
- max steps
- max sources
- parallel reads
- max followups
- writeback mode: `metadata`, `derived_doc`, `both`
- global summary, dedup, entities, topics toggle

결과는 `data/analysis/<jobId>/`에 저장됩니다.

주요 파일:

- `plan.json`
- `trace.jsonl`
- `evidence.jsonl`
- `result.json`

`derived_doc` 또는 `both` writeback에서는 `wiki/analysis/<jobId>-summary.md`, `wiki/analysis/<jobId>-duplicates.md` 계열 문서를 생성합니다.

### Diagnostics

Diagnostics에서 확인할 수 있는 항목:

- active, completed, failed, canceled job
- job progress, phase, stats, history
- job cancel
- runtime status
- config snapshot
- raw job diagnostics
- history summary
- vector support status
- log file path

Job queue는 메모리 기반입니다. 앱을 재시작하면 job list는 초기화될 수 있지만, analysis와 bulk query의 파일 산출물은 data 폴더에 남습니다.

## 4. 검색 동작 상세

### 4.1 Query term 추출

검색어에서 다음 유형을 추출합니다.

- 따옴표 phrase
- UUID
- CVE ID
- MITRE ATT&CK ID
- STIX-like ID
- 특수문자 포함 token
- 일반 한글, 영문, 숫자 token

기본 최대 term 수는 16입니다.

### 4.2 BM25

SQLite FTS5 `unicode61` tokenizer를 사용합니다.

Index column:

- `title`
- `summary`
- `body_text`
- `body_markdown`
- `tags_text`

추가 token characters:

```text
_-.:/@#%+~$
```

`body_markdown`을 index에 포함하는 이유는 code, link, ID, 특수문자 포함 문자열이 Markdown 원문에 남아 있는 경우가 많기 때문입니다.

### 4.3 Trigram

`wiki_docs_trigram_fts`는 `body_markdown`만 trigram tokenizer로 index합니다. 일반 tokenizer가 놓치기 쉬운 식별자, URL 조각, 보안 ID 검색을 보강합니다.

### 4.4 Semantic vector

Semantic vector는 optional입니다.

- OpenAI-compatible embeddings API를 호출합니다.
- embedding text는 title, summary, tags, body 일부를 합친 값입니다.
- model, dimensions, text policy fingerprint로 LanceDB table을 분리합니다.
- 검색 cache TTL은 60초입니다.
- 실패해도 BM25와 trigram 검색은 계속 동작합니다.

### 4.5 Graph expansion

초기 후보가 있을 때 다음 관계로 가까운 문서를 확장합니다.

- outgoing link
- incoming backlink
- shared evidence source
- shared tag

raw-only 검색에서는 graph expansion을 사용하지 않습니다.

### 4.6 Rerank

rerank가 켜져 있으면 상위 후보를 query-document pair로 scoring합니다. rerank score는 모델 relevance와 기존 retrieval score를 `rerankScoreWeight`로 섞은 composite score입니다.

Timeout이 발생하면 해당 worker를 종료하고 기존 search score 정렬로 fallback합니다.

### 4.7 Context 조립

검색 후보는 `contextAssembler`에서 처리됩니다.

- score와 relative threshold로 후보 필터링
- source diversity cap 적용
- final context chunk count 적용
- context budget 안에서 body clipping
- reverse packing 적용
- `[D#]` citation ID 부여
- trace에 included, omitted, compacted, clipped 정보를 기록

## 5. Provider API 사용

### 5.1 Provider key 확인

```bash
npm run read:provider-key
```

### 5.2 모델 목록

```bash
curl http://127.0.0.1:17373/v1/models \
  -H "Authorization: Bearer <providerKey>"
```

### 5.3 일반 채팅

```bash
curl http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <providerKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-mvp-model",
    "stream": false,
    "messages": [
      { "role": "user", "content": "요약해줘" }
    ]
  }'
```

### 5.4 RAG 채팅

```bash
curl http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <providerKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-mvp-model",
    "stream": false,
    "messages": [
      { "role": "user", "content": "Wiki 근거로 답해줘" }
    ],
    "metadata": {
      "rag": { "enabled": true, "doc_top_k": 20 },
      "thread_id": "manual-test"
    }
  }'
```

응답 header `X-Rag-Trace`에는 compact trace가 base64 JSON으로 들어갈 수 있습니다.

### 5.5 Agentic mode

```json
{
  "metadata": {
    "agentic": {
      "enabled": true,
      "max_steps": 5,
      "tool_timeout_ms": 15000,
      "tool_output_max_chars": 12000
    },
    "rag": {
      "enabled": true,
      "doc_top_k": 20
    }
  }
}
```

Agentic mode는 read-only local tools로 Wiki와 conversation context를 조회합니다. streaming 요청에서는 `agentic_event` SSE가 진행 상황으로 전달됩니다.

### 5.6 Local Wiki REST API

Wiki REST API는 loopback 전용입니다. Authorization header를 거부하고, payload 안의 token, api key, baseUrl, headers 같은 runtime 연결 값도 거부합니다.

지원 endpoint:

- `POST /v1/wiki/docs`
- `POST /v1/wiki/query`

`/v1/wiki/docs`는 `wiki/*.md` 경로 문서를 create, update, upsert, skip 방식으로 저장하는 용도입니다.

`/v1/wiki/query`는 내부적으로 Provider self-call을 사용해 Wiki RAG 답변, citation, citation audit, ragTrace를 반환합니다.

## 6. 데이터와 파일

앱 데이터 root:

```text
dirname(process.execPath)/data
```

Portable 실행:

```text
%PORTABLE_EXECUTABLE_DIR%/data
```

주요 파일:

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| Wiki DB | `data/llm_wiki.sqlite` |
| 채팅 history | `data/chat-history.json` |
| Agentic history | `data/agentic-history.json` |
| Provider key | `data/secrets/provider_key.bin` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| master key | `data/secrets/local_secret_key.bin` |
| 로그 | `data/logs/app.log` |
| bootstrap 오류 | `data/logs/bootstrap-error.log` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB | `data/lancedb/wiki_vectors/` |
| Transformers cache | `data/models/transformers/` |
| Analysis | `data/analysis/<jobId>/` |
| Bulk query | `data/bulk_query/<jobId>/` |

## 7. 빌드와 패키징

전체 빌드:

```bash
npm run build
```

Windows installer:

```bash
npm run dist:win
```

Windows portable:

```bash
npm run dist:win:portable
```

Windows zip:

```bash
npm run dist:win:zip
```

Linux:

```bash
npm run dist:linux
```

패키징은 `electron-builder`를 사용합니다. `resources/`는 `extraResources`로 포함되며, native `.node`, `better-sqlite3`, `onnxruntime-node`, `@lancedb` 관련 파일은 `asarUnpack`에 포함됩니다.

## 8. 검증 명령

전체:

```bash
npm run smoke:all
```

기본 설정:

```bash
npm run smoke:config
npm run smoke:paths
npm run smoke:provider:validate
npm run smoke:ipc-contract
npm run smoke:electron-security
```

Provider와 upstream:

```bash
npm run smoke:provider
npm run smoke:openwebui:e2e
npm run smoke:upstream-adapters
npm run smoke:llm-continuation
```

Wiki와 RAG:

```bash
npm run smoke:wiki-store
npm run smoke:wiki-query
npm run smoke:wiki-vector-sync
npm run smoke:wiki-rag-worker
npm run smoke:wiki-import-folder
npm run smoke:wiki-rest-api
npm run smoke:rag-eval-suite
```

Agentic:

```bash
npm run smoke:agentic-loop
npm run smoke:agentic-rag
npm run smoke:agentic-tool-validation
npm run smoke:agentic-long-form
npm run smoke:agentic-cancel
npm run smoke:agentic-openai-json-fallback
npm run smoke:agentic-openai-native-then-fallback
```

UI:

```bash
npm run smoke:workspace-ui
npm run smoke:workspace-mode-switch
npm run smoke:workspace-bulk-mode
npm run smoke:knowledge-wiki-ui
npm run smoke:admin-ui
npm run smoke:admin-diagnostics-ui
```

실제 LLM 또는 모델 다운로드가 필요한 검증:

```bash
npm run smoke:wiki-reranker-real
npm run smoke:rag-chat-40-docs:real
npm run smoke:rag-chat-40-docs:real-natural
npm run smoke:bulk-query-40-doc-llm
```

## 9. 문제 해결

### 앱 시작에 실패합니다

확인할 것:

- `data/logs/bootstrap-error.log`
- native module ABI 오류
- data folder write permission
- LanceDB native module load 오류
- secret decrypt 오류

native rebuild:

```bash
npm run rebuild:native
```

### upstream 모델 목록이 안 나옵니다

확인할 것:

- Base URL이 맞는지
- token이 필요한 서버인지
- token profile이 맞는지
- upstream이 `/models` 계열 endpoint를 제공하는지
- Admin model catalog 오류 메시지

### 응답이 비어 있거나 잘립니다

확인할 것:

- model max output token
- `max_tokens` 지원 여부
- `modelOverrides`
- continuation protocol 로그
- upstream timeout
- RAG context가 너무 큰지

### payload too large 오류가 납니다

Workspace는 history compaction summary를 사용해 payload를 줄이려고 시도합니다. 그래도 크면 다음 값을 조정합니다.

- `contextMaxCharsTotal`
- `contextDocsMaxChars`
- `Wiki Top-K`
- `finalContextChunkCount`
- `contextCompactionEnabled`

### 검색 결과가 적습니다

확인할 것:

- Wiki page가 active인지
- raw source만 넣고 Wiki page로 만들지 않은 상태인지
- tag나 category 필터가 걸려 있는지
- `npm run smoke:wiki-query`
- semantic vector cutoff가 너무 높은지

### Semantic vector가 계속 skipped입니다

확인할 것:

- embedding provider가 `openai_compatible`인지
- embedding model과 dimensions가 입력되었는지
- embedding Base URL이 `/embeddings` 계열 endpoint로 연결되는지
- token env에 실제 token이 들어 있는지
- vector rebuild 또는 retry를 실행했는지

### Rerank가 실패합니다

확인할 것:

- `@huggingface/transformers` 설치 상태
- remote model download 허용 여부
- offline 모델 cache 위치
- `LOCAL_RAG_TRANSFORMERS_MODEL_PATH`
- timeout과 max length

실제 모델 검증:

```bash
npm run smoke:wiki-reranker-real
```

### raw source가 답변에 안 들어갑니다

정상 동작입니다. Workspace RAG는 approved Wiki page를 기본 근거로 사용합니다. raw source를 직접 Wiki page로 만들거나 LLM materialize 후 다시 질문하세요.

### job이 사라졌습니다

Job manager는 메모리 기반입니다. 앱 재시작 후 job list는 초기화될 수 있습니다. 다만 analysis와 bulk query의 파일 결과는 `data/analysis/<jobId>/`, `data/bulk_query/<jobId>/` 아래에 남습니다.

## 10. 운영 팁

- 처음에는 BM25와 trigram 기본 검색만으로 시작합니다.
- 검색 recall이 부족할 때 semantic vector를 켭니다.
- 검색 순서가 어색할 때 local rerank를 켭니다.
- raw source는 바로 답변에 쓰지 말고 Wiki page로 정리합니다.
- 긴 답변이 필요하면 일반 채팅보다 KB 생성 모드를 사용합니다.
- UI 변경 후에는 관련 Playwright/CDP smoke를 우선 실행합니다.
- 보안 기본값인 Electron sandbox와 context isolation은 약화하지 않습니다.
