# Local RAG Electron PRD

이 문서는 Local RAG Electron의 현재 제품 요구사항과 구현 범위를 정리합니다. 새로 참여하는 분이 "이 앱이 무엇을 목표로 하고, 어디까지 구현되어 있으며, 어떤 기준으로 변경을 받아들일 수 있는지"를 빠르게 이해할 수 있도록 작성했습니다.

- 제품명: Local RAG Electron
- 패키지명: `local-rag-electron`
- 기준 버전: `0.5.1`
- 문서 기준일: `2026-05-13`
- 관련 문서: [README](./README.md), [사용자 매뉴얼](./manual.md)

## 1. 제품 정의

Local RAG Electron은 개인 또는 소규모 팀이 로컬에서 지식을 수집, 정리, 검색, 질문 응답까지 수행할 수 있도록 돕는 Electron 기반 데스크톱 앱이다.

제품은 크게 네 가지를 하나로 묶는다.

1. 로컬 OpenAI 호환 Provider
2. SQLite 기반 LLM Wiki
3. Wiki RAG Workspace
4. Admin 운영/진단 도구

사용자는 raw source를 바로 답변에 넣기보다, Wiki page로 정리한 뒤 Workspace에서 신뢰 가능한 근거로 활용한다. 이 구조는 자료 수집 레이어와 답변 근거 레이어를 분리해 RAG 품질과 안전성을 높이는 것을 목표로 한다.

## 2. 문제 정의

개인 지식 관리와 로컬 RAG 도구는 보통 다음 문제가 있다.

- 문서는 많은데 질문에 쓸 근거가 정리되어 있지 않다.
- 원본 자료와 검토된 지식이 뒤섞인다.
- 검색 품질을 디버깅하기 어렵다.
- 외부 LLM 서버 연결 설정이 도구마다 흩어진다.
- UI, Provider, 지식 저장소, 평가 스크립트가 따로 놀아 재현성이 낮다.

Local RAG Electron은 이 문제를 "로컬 Wiki 중심의 단일 작업 흐름"으로 해결한다.

## 3. 제품 목표

### 3.1 핵심 목표

- 사용자가 raw source를 로컬 Wiki로 정리할 수 있어야 한다.
- Workspace 질문은 기본적으로 승인된 Wiki page만 근거로 사용해야 한다.
- 로컬 Provider를 통해 UI와 외부 클라이언트가 같은 RAG 경로를 사용할 수 있어야 한다.
- BM25/trigram/semantic/rerank 검색을 단계적으로 켜고 끌 수 있어야 한다.
- 답변 근거, trace, citation audit을 통해 결과를 검토할 수 있어야 한다.
- smoke script로 주요 계약을 반복 검증할 수 있어야 한다.

### 3.2 비목표

현재 제품 범위에 포함하지 않는다.

- 멀티유저 협업
- 원격 권한/역할 관리
- OpenAI Responses API
- Files API 제공
- 외부 `/v1/embeddings` Provider 제공
- 영구 Job queue
- 범용 tool execution 플랫폼
- 외부 클라이언트의 임의 tool definition 실행
- raw source를 기본 Workspace RAG context에 직접 주입
- FTS 전 exact SQL fallback 체인 재도입

## 4. 사용자와 페르소나

### 4.1 개인 지식 사용자

- 목표: 로컬 Markdown, 메모, 조사 자료를 Wiki로 정리하고 질문에 답하게 한다.
- 주요 화면: Knowledge, Workspace
- 성공 기준: citation을 눌러 근거 문서를 확인할 수 있다.

### 4.2 RAG 운영 사용자

- 목표: 검색 품질, context budget, embedding/rerank 설정을 조정한다.
- 주요 화면: Admin, Workspace trace
- 성공 기준: 설정 변경 후 smoke/eval 결과로 품질 변화를 확인할 수 있다.

### 4.3 개발자/기여자

- 목표: Provider, Wiki, retrieval, UI 기능을 안전하게 확장한다.
- 주요 도구: `npm run build`, smoke scripts
- 성공 기준: 변경 범위가 작고 검증 명령이 명확하다.

### 4.4 외부 Provider 클라이언트 사용자

- 목표: 로컬 OpenAI 호환 endpoint를 통해 Wiki RAG 답변을 받는다.
- 주요 API: `/v1/models`, `/v1/chat/completions`
- 성공 기준: Provider key 인증과 metadata 기반 RAG 설정이 동작한다.

## 5. 화면 요구사항

앱 화면은 `Workspace`, `Knowledge`, `Admin` 세 개다.

### 5.1 Workspace

Workspace는 사용자가 질문하고 답변을 받는 주 작업 화면이다.

필수 기능:

- 대화 모드
- KB 생성 모드
- 모델 선택
- 모델 목록 새로고침
- Stream on/off
- 세션 프리셋
- Wiki Top-K 조정
- 요청 중단
- Markdown 답변 렌더링
- RAG citation 표시
- citation 클릭 시 Knowledge 문서 열기
- payload 초과 시 규칙 기반 압축 후 재시도

세션 프리셋:

| 프리셋 | Wiki Top-K | 설명 |
| --- | ---: | --- |
| `Balanced` | 20 | 기본값 |
| `Deep Wiki` | 30 | 더 넓은 검색 |
| `Fast` | 8 | 빠른 응답 |

현재 Workspace 대화는 일반 Wiki RAG다. `metadata.agentic.enabled`를 기본으로 보내지 않는다.

### 5.2 Knowledge

Knowledge는 LLM Wiki와 raw source를 관리한다.

필수 기능:

- Wiki page 목록
- Wiki page 상세 조회
- Wiki page 생성/수정/삭제
- Wiki page 이동/정렬
- Wiki folder 생성/이름 변경/삭제
- category/tag/source/sort 필터
- raw source 추가/replace/delete
- raw source에서 Wiki page 직접 생성
- raw source LLM materialize
- Markdown 폴더 가져오기
- Wiki link와 evidence 확인
- `index.md` 색인 페이지 유지

정책:

- active Wiki page가 기본 RAG 검색 대상이다.
- raw source는 미승인 원본 레이어다.
- raw source는 기본 Workspace RAG context에 직접 들어가지 않는다.

### 5.3 Admin

Admin은 연결, 설정, 운영, 진단을 담당한다.

필수 기능:

- 업스트림 Base URL 저장
- 업스트림 token secret 저장
- 모델 카탈로그 동기화
- 기본 모델 저장
- 기본 RAG 정책 저장
- context budget 설정
- Semantic Vector 설정
- vector sync retry
- vector rebuild
- Local rerank 설정
- 지식 분석 설정
- logging 설정
- Wiki System 문서 관리
- job monitor
- history snapshot
- runtime status
- raw diagnostics

Admin에 embedding backend/model 상태와 rebuild action을 노출한다.
Admin에 semantic score cutoff를 노출해 top-k 결과라도 낮은 relevance score면 제외할 수 있어야 한다.

## 6. Provider 요구사항

### 6.1 OpenAI 호환 Provider

필수 endpoint:

- `GET /v1/models`
- `POST /v1/chat/completions`

필수 동작:

- Bearer 인증
- request body size limit
- rate limit
- upstream timeout
- streaming/non-streaming 지원
- 업스트림 URL 후보 자동 구성
- 업스트림 미설정 시 mock response fallback
- RAG metadata 반영
- compact RAG trace header 반환
- history metadata 저장
- continuation protocol
- long-context synthesis

제한:

- `n > 1` 미지원
- Responses API 미지원
- Files API 미지원
- Embeddings API Provider endpoint 미지원
- arbitrary external tools 미지원

### 6.2 Wiki REST API

로컬 전용 endpoint:

- `POST /v1/wiki/docs`
- `POST /v1/wiki/query`

보안 요구:

- loopback request만 허용
- Authorization header 거부
- token, api key, baseUrl, headers, upstream, model 같은 runtime 연결값 payload 거부

`/v1/wiki/docs` 요구:

- `path`는 `wiki/*.md`만 허용
- `mode`: `create`, `update`, `upsert`, `skip`
- Markdown 본문 필수

`/v1/wiki/query` 요구:

- `query` 또는 `question` 필수
- `topK`, `top_k`, `limit` 지원
- 내부 Provider self-call로 RAG 답변과 citation 반환
- citation audit metadata 반환

## 7. Agentic 요구사항

Provider-level agentic mode는 외부 요청이 `metadata.agentic.enabled: true`를 명시할 때만 동작한다.

필수 요구:

- read-only tool registry 사용
- streaming 요청에서 `agentic_event` SSE 전달
- agentic history 저장
- native tool call과 JSON fallback 전략 지원
- raw source와 approved Wiki의 trust boundary 유지

현재 도구:

- `rag_retrieve`
- `wiki_search`
- `wiki_search_docs`
- `wiki_search_chunks`
- `wiki_read_chunk`
- `wiki_read_neighbors`
- `raw_search_sources`
- `wiki_get_doc`
- `conversation_context`

금지:

- 파일 수정 tool
- shell 실행 tool
- 임의 네트워크 요청 tool
- raw source를 승인된 답변 근거처럼 표시

## 8. Retrieval 요구사항

### 8.1 검색 입력 처리

검색어에서 다음 단서를 추출한다.

- quoted phrase
- STIX-like ID
- UUID
- MITRE ATT&CK ID
- CVE ID
- 특수문자 포함 token
- 일반 영문/숫자/한글 단어

기본 최대 term 수는 `16`이다.

### 8.2 BM25

`wiki_docs_fts` 요구:

- SQLite FTS5 사용
- `unicode61` tokenizer 사용
- `body_markdown` 포함 색인
- active 문서만 반환
- term은 phrase로 감싸고 `OR`로 묶기

색인 컬럼:

- `title`
- `summary`
- `body_text`
- `body_markdown`
- `tags_text`

token character:

```text
_-.:/@#%+~$
```

### 8.3 Trigram

`wiki_docs_trigram_fts` 요구:

- `body_markdown`만 색인
- 특수문자 포함 term 검색 보강
- BM25 hit과 문서 ID 기준 병합

### 8.4 Semantic Vector

Semantic vector 검색은 optional이다.

요구:

- semantic search 토글 기본값 enabled
- embedding provider 기본값 disabled
- OpenAI-compatible embeddings API backend
- LanceDB table 사용
- provider/model/dimensions/text policy 기반 table/fingerprint 분리
- cosine distance 기반 검색
- `semanticScoreThreshold` 미만 vector hit 제거
- embedding 실패 시 BM25/trigram fallback
- Admin에서 설정과 rebuild 가능
- debug에 semantic hit 또는 오류 표시

Semantic vector 검색은 앱이 외부 `/v1/embeddings` endpoint를 제공한다는 뜻이 아니다.

### 8.5 Graph Expansion

BM25/trigram/semantic 후보가 있을 때 Wiki link, backlink, shared evidence, tag 기반의 lightweight graph 후보를 확장할 수 있다.

요구:

- 직접 lexical/semantic match보다 과도하게 높은 점수를 주지 않는다.
- debug에 `graphHits`를 남긴다.
- raw-only 검색에서는 graph expansion을 끈다.

### 8.6 Local Rerank

Local rerank는 optional이다.

요구:

- 기본값 disabled
- provider: `local_transformers`
- 기본 모델: `woxpas-ai/bge-reranker-v2-m3-onnx`
- CPU 실행
- `@huggingface/transformers` 사용
- 후보 상위 N개에 대해 query-document pair sequence classification
- 모델 score와 기존 retrieval score를 composite으로 병합
- 실패 시 기존 `search_score` 정렬로 fallback
- debug에 rerank model, candidate count, timing, error를 남긴다.
- timeout 시 rerank worker를 종료해 진행 중인 CPU 추론을 끊는다.
- 실제 기본 모델 검증은 `npm run smoke:wiki-reranker-real`로 분리한다.
- 기본 배포판은 모델을 포함하지 않는다. 오프라인 배포판은 `resources/models/transformers`에 q8 모델 파일을 별도로 준비해 포함할 수 있다.
- 모델 포함 배포 시 `resources/THIRD_PARTY_MODELS.md`의 출처, 라이선스, 인용 정보와 `resources/licenses/MIT.txt`, `resources/licenses/Apache-2.0.txt`를 함께 배포한다.
- ONNX export repo는 MIT로 표시되고 원본 BAAI 모델은 Apache-2.0로 표시되므로, 배포 판단은 더 보수적인 Apache-2.0 고지 의무까지 만족하는 것을 기준으로 한다.

### 8.7 Raw-only 검색

`raw_search_sources` 요구:

- 실제 raw layer만 검색
- wiki+raw 후보를 가져온 뒤 raw만 필터링하지 않는다.
- semantic, graph, rerank를 끈다.
- 결과에 `not_approved_for_answer: true`를 표시한다.

### 8.8 결과 병합

요구:

- 문서 ID 기준으로 후보 병합
- `search_sources` 누적
- RRF 계열 점수 사용
- field boost는 보조 신호로 제한
- `rerank_score`는 rerank 적용 시 모델 반영 점수로 사용
- context 조립 단계에서 source diversity와 budget 적용

명시적 비요구:

- FTS 전 exact SQL 검색을 먼저 실행하지 않는다.

## 9. Citation과 Audit 요구사항

답변 신뢰성을 높이기 위해 citation 관련 정보를 저장하고 노출한다.

요구:

- context hit에 citation ID 부여
- assistant message metadata에 RAG trace 저장
- 답변에서 사용된 `[D#]` citation 추출
- 존재하지 않는 citation ID 표시
- factual sentence 중 citation 없는 문장 수 요약
- REST query 응답에도 citation audit 포함
- UI에서 assistant message 상단에 audit 요약 표시

현재 audit은 기초형이다. claim-level semantic verification은 향후 확장 대상이다.

## 10. KB 생성 요구사항

필수 입력:

- query
- source layer: `raw`, `wiki`, `all`
- scope: `selected_sources`, `all_sources`
- scan unit: `auto`, `section`, `article`, `heading`, `chunk`

필수 산출물:

- `plan.json`
- `trace.jsonl`
- `units.jsonl`
- `result.json`
- `result.md`

저장 위치:

```text
data/bulk_query/<jobId>/
```

결과는 Wiki 답변 문서로 저장할 수 있어야 한다.

## 11. RAG 평가 요구사항

평가 harness는 smoke script 문화에 맞춰 실행형 스크립트로 제공한다.

현재 요구:

- fixture 기반 deterministic eval
- expected source recall
- required identifier recall
- latency 기록
- Markdown report 출력

명령:

```bash
npm run smoke:rag-eval-suite
```

향후 확장:

- preset별 비교
- embedding on/off 비교
- rerank on/off 비교
- citation coverage
- trajectory-level metric

## 12. 저장 계약

### 12.1 Config

파일:

```text
data/app-config.json
```

포함:

- provider
- rag
- upstream
- wiki
- logging

비포함:

- upstream token

### 12.2 Secrets

폴더:

```text
data/secrets/
```

포함:

- `local_secret_key.bin`
- `provider_key.bin`
- `openwebui_token_<profile>.bin`

### 12.3 Wiki

주요 파일/폴더:

- `data/llm_wiki.sqlite`
- `data/wiki_assets/`
- `data/lancedb/wiki_vectors/`
- `data/models/transformers/`

핵심 테이블:

- `wiki_docs`
- `wiki_revisions`
- `wiki_assets`
- `wiki_links`
- `wiki_claims`
- `wiki_evidence`
- `wiki_source_links`
- `wiki_folders`
- `wiki_events`
- `vector_sync_queue`
- `wiki_docs_fts`
- `wiki_docs_trigram_fts`

### 12.4 History

파일:

- `data/chat-history.json`
- `data/agentic-history.json`

## 13. 기본값

### 13.1 Provider

| 항목 | 기본값 |
| --- | --- |
| listen host | `127.0.0.1` |
| port | `17373` |
| request body max | `1048576` |
| upstream timeout | `60000` |
| rate limit rpm | `0` |

### 13.2 RAG

| 항목 | 기본값 |
| --- | ---: |
| enabled default | `true` |
| total context chars | `64000` |
| Wiki context chars | `52000` |
| Wiki Top-K default | `20` |
| final context chunk count | `20` |
| reverse packing | `true` |
| source diversity cap | `2` |
| context compaction | `enabled` |
| LLM compaction | `false` |

### 13.3 Wiki

| 항목 | 기본값 |
| --- | --- |
| database file | `llm_wiki.sqlite` |
| bm25 limit | `20` |
| semantic limit | `20` |
| semantic search | `true` |
| semantic score threshold | `0.7` |
| embedding provider | `disabled` |
| vector sync mode | `after_commit` |
| query raw fallback | `true` |
| raw source edit mode | `replace_row` |
| write query answers | `manual` |

### 13.4 Rerank

| 항목 | 기본값 |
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

## 14. 보안 요구사항

필수 요구:

- Electron `contextIsolation` 유지
- Electron `sandbox` 유지
- `nodeIntegration: false` 유지
- `webSecurity` 유지
- Renderer는 preload bridge만 사용
- token은 config JSON에 저장하지 않기
- Provider key와 upstream token은 secret file로 저장
- Wiki REST API는 loopback 전용
- Wiki REST API는 Authorization header 거부
- raw source와 approved Wiki의 trust boundary 유지
- agentic 도구는 읽기 전용 유지

## 15. 수용 기준

문서와 구현이 현재 기준으로 맞다고 판단하기 위한 최소 기준:

- README, Manual, PRD가 `0.5.1` 기준 기능을 설명한다.
- 화면 구성이 `Workspace`, `Knowledge`, `Admin` 세 개로 설명된다.
- Workspace 채팅이 현재 일반 Wiki RAG라고 설명된다.
- raw source가 기본 채팅 RAG context에 직접 들어가지 않는다고 설명된다.
- `raw_search_sources`가 raw-only 검색임을 설명한다.
- `body_markdown` BM25 색인을 설명한다.
- trigram 보조 검색을 설명한다.
- Semantic vector 검색이 optional임을 설명한다.
- Local CPU rerank가 optional임을 설명한다.
- citation audit이 기초형으로 들어간 상태임을 설명한다.
- RAG eval smoke가 설명된다.
- 보안 기본값을 약화하지 않는다고 설명한다.

대표 검증 명령:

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
npm run smoke:agentic-tool-validation
npm run smoke:rag-eval-suite
npm run smoke:admin-diagnostics-ui
```

## 16. 향후 개선 방향

우선순위가 높은 개선 후보:

- RAG eval fixture 확대
- preset별 retrieval 품질 비교
- embedding on/off와 rerank on/off 비교 리포트
- citation audit 상세 UI
- agentic trace replay
- trajectory-level 평가
- `wikiStore.ts`와 `renderer/app.ts`의 점진적 모듈 분리

큰 리팩터링보다 작은 모듈 추가와 smoke 검증을 먼저 선호한다.
