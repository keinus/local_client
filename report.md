# 2026 RAG 논문 및 Karpathy GitHub 자료 기반 적용 분석 보고서

- 작성일: 2026-05-13
- 대상 프로젝트: `local-rag-electron` 0.5.1
- 조사 범위: 2026년에 공개된 RAG/Agentic RAG 관련 논문, Andrej Karpathy의 GitHub 저장소/Discussion 글, 현재 저장소 코드와 문서

## 1. 요약

이 프로젝트는 이미 로컬 OpenAI 호환 Provider, SQLite 기반 LLM Wiki, BM25/trigram/선택적 embedding vector 병합 검색, read-only agentic tools, long-form planner, smoke script 중심 검증을 갖춘 로컬 RAG 데스크톱 앱이다. 따라서 외부 연구를 적용할 때 가장 큰 효과가 나는 방향은 새로운 UI나 별도 모델 학습이 아니라 다음 네 가지다.

1. 현재 `rag_retrieve` 중심의 단일 검색 도구를 계층형 retrieval interface로 확장한다.
2. semantic search의 core path는 실제 embedding 계층으로 전환했으므로, embedding backend 운영 UX와 평가 harness를 붙인다.
3. smoke test를 넘어 query/evidence/answer 품질을 측정하는 RAG 평가 harness를 만든다.
4. agentic trace, retrieval budget, provenance, citation audit을 제품 기능으로 노출한다.

우선순위는 `평가 harness -> embedding 운영 UX/rebuild -> 계층형 retrieval tools -> citation/provenance audit -> graph/link 기반 확장` 순서가 적절하다. 기존 lexical vector 데이터는 호환 유지 대상이 아니라 rebuild 대상이며, semantic search의 의미는 "실제 embedding 검색"으로 단순화했다.

## 2. 참고 자료

### 2.1 2026년 논문 및 연구 자료

- A-RAG: Scaling Agentic Retrieval-Augmented Generation via Hierarchical Retrieval Interfaces, arXiv, 2026-02-04. https://arxiv.org/abs/2602.03442
- A-RAG 공식 구현 저장소. https://github.com/Ayanami0730/arag
- SoK: Agentic Retrieval-Augmented Generation for LLMs, arXiv, 2026-03-09. https://arxiv.org/abs/2603.07379
- Beyond the Parameters: A Comprehensive Review of Contextual Enrichment and Memory Management in Large Language Models, arXiv, 2026-04-04. https://arxiv.org/abs/2604.03174
- RAG-AIGC: Retrieval-Augmented Generation for Artificial Intelligence Generated Content, Springer, 2026. https://link.springer.com/article/10.1007/s41019-025-00335-5
- RAGChecker: A Fine-grained Framework for Diagnosing Retrieval-Augmented Generation, arXiv, 2024. https://arxiv.org/abs/2408.08067

### 2.2 Andrej Karpathy GitHub 자료

- `karpathy/nanochat`: ChatGPT 복제용 최소 end-to-end LLM training/inference codebase. https://github.com/karpathy/nanochat
- `nanochat` Discussion: Beating GPT-2, 2026-02-01. https://github.com/karpathy/nanochat/discussions/481
- `nanochat` Discussion: Guide: Counting the number of rs in strawberry. https://github.com/karpathy/nanochat/discussions/420
- `karpathy/llm.c`: LLM training in simple C/CUDA. https://github.com/karpathy/llm.c
- `karpathy/nanoGPT`: simple, hackable GPT training/inference repository. https://github.com/karpathy/nanoGPT
- `karpathy/minbpe`: minimal BPE tokenizer implementation. https://github.com/karpathy/minbpe

## 3. 현재 프로젝트 관찰

### 3.1 이미 강한 부분

- `README.md`와 `prd.md` 기준으로 이 앱은 로컬 Provider, LLM Wiki, Workspace RAG, Agentic mode, KB 생성, Admin diagnostics를 하나의 Electron 앱으로 묶고 있다.
- `src/wikiStore.ts`는 BM25 FTS, trigram FTS, 선택적 embedding vector search를 Reciprocal Rank Fusion 계열 점수와 간단한 field boost로 병합한다.
- `src/wikiVectorStore.ts`는 OpenAI-compatible embeddings API를 호출해 문서/query embedding을 만들고, embedding provider/model/dimensions 지문별 LanceDB table을 사용한다.
- `src/contextAssembler.ts`는 source diversity, final context chunk count, reverse packing, context budget, citation id 렌더링을 이미 갖추고 있다.
- `src/agentic/toolRegistry.ts`는 `rag_retrieve`, `wiki_search`, `wiki_get_doc`, `conversation_context`라는 read-only tool만 제공한다. 파일 수정이나 shell 실행 도구가 없어 로컬 지식 검색 agent로서 공격면이 제한적이다.
- `src/agentic/longFormPlanner.ts`는 장문 요청을 plan, section evidence collection, section drafting, final composition으로 나누고 있어 agentic workflow의 기본 골격이 있다.
- `scripts/smoke-*.ts`가 많고, 실패 시 `SMOKE FAIL:`을 내는 저장소 관례가 확립되어 있다.

### 3.2 약한 부분

- semantic embedding은 core path와 Admin 운영 UX가 전환되었지만 기본값은 disabled이고, 현재 구현 backend는 OpenAI-compatible embeddings API 하나다.
- retrieval/answer 품질을 측정하는 golden query set, expected source set, citation support metric이 아직 독립된 평가 산출물로 보이지 않는다.
- raw source는 Wiki page 생성을 위한 evidence layer이지만 `rag_retrieve`는 `includeRaw: true`로 검색한다. 모델이 raw와 approved Wiki page의 신뢰 차이를 혼동할 수 있다.
- `wikiStore.ts`와 `renderer/app.ts`가 매우 큰 파일이어서 retrieval/tool/evaluation 기능을 계속 같은 파일에 넣으면 Karpathy식 "작고 읽히는 코드" 방향과 멀어진다.

## 4. 적용 제안

### 4.1 RAG 평가 harness를 먼저 만든다

RAGChecker는 retrieval과 generation을 분리해 세밀하게 진단하는 방향을 제시한다. 이 프로젝트에는 이미 smoke script 문화가 있으므로, 별도 테스트 프레임워크보다 `scripts/smoke-rag-eval-suite.ts` 같은 실행형 평가가 잘 맞는다.

권장 구현:

- `scripts/fixtures/rag-eval-cases.ts`에 query, expected document paths, required identifiers, forbidden unsupported claims를 정의한다.
- 평가 출력은 `output/rag_eval/<timestamp>/report.md`와 JSON으로 남긴다.
- metric은 `hit@k`, `expected-source recall`, `citation coverage`, `unsupported-claim count`, `latency`, `context chars`, `tool call count`를 기록한다.
- 초기에는 LLM judge 없이 deterministic metric으로 시작한다. 이후 선택적으로 upstream model을 사용해 answer faithfulness를 판정한다.

왜 먼저 해야 하는가:

- 현재 검색 구조는 BM25/trigram/vector/RRF/boost가 이미 섞여 있어 변경 후 체감 품질만으로는 개선 여부를 판단하기 어렵다.
- Karpathy의 `nanochat`은 training run마다 report와 metrics를 남기는 실험 단위가 강하다. 이 프로젝트도 retrieval 변경을 "실험 결과가 남는 작업"으로 만들어야 한다.

### 4.3 semantic search를 실제 embedding으로 전환했다

구현은 `local-lexical-wiki-vector-v1`과 `lexicalVector()` 경로를 제거하고, `wiki.semanticSearchEnabled`가 켜져 있으며 embedding provider가 유효할 때만 LanceDB semantic 검색을 수행하도록 바뀌었다. 기본값은 disabled이므로 설정 전에는 BM25/trigram만 사용한다.

구현된 내용:

- OpenAI-compatible embeddings API backend를 추가했다.
- embedding provider/model/dimensions/text policy가 바뀌면 다른 LanceDB table name과 `vector_hash`를 사용한다.
- 기존 lexical vector table은 semantic 검색 경로에서 사용하지 않는다.
- embedding이 disabled이거나 설정이 불완전하면 vector sync/search를 건너뛰고 BM25/trigram으로 동작한다.
- Admin의 Semantic Vector 영역에서 backend/model/dimensions/base URL 상태를 보고 설정 저장, 대기열 재시도, vector 재색인을 실행할 수 있다.
- `scripts/smoke-wiki-vector-sync.ts`와 `scripts/smoke-wiki-query.ts`는 로컬 mock embeddings API로 실제 embedding 호출 경로를 검증한다.
- BM25/trigram은 lexical 검색의 주력으로 유지하고, lexical hash vector는 semantic 경로에서 제거한다.

남은 작업:

- 이 프로젝트의 Provider는 Embeddings API를 제공하지 않는다고 명시되어 있다. 내부 indexing용 embedding 호출을 추가하더라도 외부 `/v1/embeddings` 제공과는 별개로 설계하는 편이 안전하다.
- local embedding runtime을 추가하려면 packaging과 `asarUnpack` 범위를 다시 검토해야 한다.
- 평가 harness로 BM25/trigram only와 BM25/trigram+embedding을 비교해야 한다.

### 4.4 citation/provenance audit을 제품 기능으로 만든다

현재 `contextAssembler`는 `[D1]` 형태 citation을 요구하고, final context에 source id를 붙인다. 다음 단계는 답변 후 검증이다.

권장 구현:

- 답변에서 `[D\d+]` citation을 파싱한다.
- citation이 없는 factual sentence를 표시한다.
- cited source에 없는 고유명사, 날짜, ID, 수치가 답변에 등장하면 "근거 확인 필요"로 표시한다.
- UI에는 "검증" 접힘 영역으로 citation coverage, unsupported candidates, cited docs를 보여준다.
- smoke test에는 citation id가 실제 included hit에 매핑되는지 검사한다.

이 기능은 RAGChecker식 fine-grained diagnosis와 SoK의 agentic RAG 신뢰성 논의를 코드베이스에 맞게 낮은 비용으로 적용하는 방법이다.

### 4.5 raw source와 approved Wiki page의 신뢰 경계를 명확히 한다

현재 `wiki_search`는 `includeRaw: false`지만 `rag_retrieve`는 `includeRaw: true`다. raw source가 materialize 전 evidence layer라면, agent 기본 검색은 approved Wiki page만 대상으로 하는 것이 더 일관된다.

권장 변경:

- `rag_retrieve` 기본값을 `includeRaw: false`로 바꾸고, raw 검색이 필요할 때만 별도 `raw_search_sources` 도구를 사용한다.
- raw result에는 `trust_level: raw`, `not_approved_for_answer: true` 같은 명시적 metadata를 붙인다.
- raw source 기반 답변은 "초안/미승인 근거"로 UI에 표시한다.
- materialize 과정에서 raw -> wiki page provenance를 반드시 보존한다.

보안 측면:

- raw source는 prompt injection 문구를 포함할 가능성이 높다.
- read-only agent라도 tool result에 포함된 지시문을 모델이 따르는 문제가 생길 수 있으므로, raw와 approved layer 분리는 실질적인 방어선이다.

### 4.6 RAG preset을 단일 budget dial로 정리한다

Karpathy의 `nanochat` Discussion들은 작은 시스템에서도 능력과 비용을 한두 개의 명확한 dial로 조절하는 방식을 보여준다. 이 프로젝트는 Admin에 context budget, top-k, final chunk count, compaction, long-context synthesis, agentic steps 등 많은 knob가 있다.

권장 방향:

- 사용자-facing preset은 `Fast`, `Balanced`, `Deep Wiki`, `Audit` 정도로 제한한다.
- 각 preset은 내부적으로 topK, candidateLimit, semanticLimit, max tool steps, read chunk limit, context budget, citation audit 여부를 결정한다.
- Advanced Admin에서는 raw knob를 유지하되, Workspace는 preset 중심으로 단순화한다.
- 평가 harness는 preset별 점수와 latency를 비교한다.

예상 효과:

- 사용자가 검색 품질 문제를 재현하기 쉬워진다.
- smoke/eval 결과가 "Balanced에서 실패, Deep Wiki에서 성공"처럼 제품 언어로 정리된다.

### 4.7 agentic trace replay와 trajectory 평가를 강화한다

SoK Agentic RAG 관점에서는 최종 답변뿐 아니라 agent trajectory가 평가 대상이다. 이 프로젝트는 SSE `agentic_event`와 저장 trace가 이미 있으므로 확장 비용이 낮다.

권장 구현:

- 각 agent run에 `trace_id`를 부여한다.
- trace에는 query rewrite, tool input, tool output summary, selected chunk ids, omitted reason, budget 사용량을 저장한다.
- Admin diagnostics에서 trace replay를 볼 수 있게 한다.
- 평가 harness는 tool trajectory도 검사한다. 예: "Deep Wiki preset은 최소 2개 이상의 서로 다른 source를 읽어야 한다."

이렇게 하면 agent가 우연히 정답을 맞혔는지, 올바른 근거 수집 경로를 밟았는지 구분할 수 있다.

### 4.8 Wiki link graph를 retrieval 신호로 사용한다

GraphRAG 계열 접근을 그대로 대형 graph pipeline으로 도입할 필요는 없다. 이 프로젝트에는 이미 Wiki links, evidence, tags, path 구조가 있으므로 lightweight graph expansion이 적합하다.

권장 구현:

- BM25/trigram/vector top hits 이후, 같은 tag, outgoing link, incoming link, evidence source가 가까운 문서를 소량 확장한다.
- 확장 문서는 RRF 점수에 작은 graph boost만 준다. 직접 match보다 높은 점수를 주면 안 된다.
- debug에는 `graph_expanded_from`과 boost 값을 표시한다.
- smoke test는 link graph가 noisy하게 결과를 밀어올리지 않는지 확인한다.

이 접근은 graph 구조를 만들되 현재 SQLite Wiki 구조를 유지할 수 있다.

### 4.9 Karpathy식 작고 해킹 가능한 모듈 경계를 만든다

`nanoGPT`, `llm.c`, `minbpe`, `nanochat`에서 반복되는 장점은 "한눈에 들어오는 작은 구현, 재현 가능한 실행 스크립트, 명확한 report"다. 현재 프로젝트는 기능이 늘면서 `wikiStore.ts`와 `renderer/app.ts`가 너무 커졌다.

권장 파일 경계:

- `src/wikiChunkStore.ts`: chunk 생성, stable chunk id, heading/line range 관리.
- `src/wikiRetrieval.ts`: BM25/trigram/vector/graph candidate 병합.
- `src/wikiReranker.ts`: optional rerank backend.
- `src/ragEval.ts`: deterministic RAG evaluation metric.
- `src/agentic/traceStore.ts`: trace 저장과 replay.
- `scripts/smoke-rag-eval-suite.ts`: end-to-end 평가 smoke.

중요한 점은 대규모 리팩터링을 먼저 하지 않는 것이다. 새 기능을 새 모듈에 추가하고, 기존 `wikiStore.ts` export를 점진적으로 얇게 만드는 방식이 안전하다.

## 5. 단계별 실행 로드맵

### Phase 1: 측정 기반 만들기

- `scripts/fixtures/rag-eval-cases.ts` 추가.
- `scripts/smoke-rag-eval-suite.ts` 추가.
- 출력: hit@k, expected-source recall, citation coverage, latency, context chars.
- 기존 `npm run smoke:all`에는 바로 넣지 말고, 먼저 독립 스크립트로 안정화한다.

### Phase 2: semantic embedding 전환과 운영화

- core path는 OpenAI-compatible embedding backend로 전환했다.
- `local-lexical-wiki-vector-v1` 기반 LanceDB table은 더 이상 semantic 검색에 쓰지 않는다.
- embedding model id, dimensions, text policy를 config와 `vector_hash`에 포함했다.
- Admin에 embedding backend/model 상태와 rebuild action을 추가했다.
- 평가 harness로 BM25/trigram only와 BM25/trigram+embedding을 비교한다.

### Phase 3: retrieval 도구 계층화

- `wiki_search_docs`, `wiki_search_chunks`, `wiki_read_chunk`, `wiki_read_neighbors` 추가.
- `rag_retrieve`는 유지한다.
- long-form planner의 evidence collection이 새 도구를 쓰도록 option flag를 둔다.
- Agentic smoke test에 chunk read path를 추가한다.

### Phase 4: provenance와 raw trust boundary

- `rag_retrieve` 기본 검색 대상을 approved Wiki page로 제한한다.
- raw source 검색은 별도 도구로 분리한다.
- tool output에 trust level을 포함한다.
- citation audit UI와 smoke test를 추가한다.

### Phase 5: graph expansion과 trajectory replay

- Wiki link graph 기반 소량 확장을 추가한다.
- trace_id 기반 replay UI를 Admin diagnostics에 붙인다.
- trajectory-level evaluation case를 추가한다.

## 6. 적용하지 않는 편이 좋은 것

- 로컬 LLM training pipeline을 이 앱에 직접 넣는 것: `llm.c`와 `nanochat`은 학습 시스템으로서 훌륭하지만, 이 프로젝트의 현재 제품 가치는 로컬 지식 관리와 provider gateway다. 학습 기능은 의존성, 저장공간, GPU 요구사항을 크게 늘린다.
- GraphRAG 전용 대형 파이프라인: 현재 Wiki 구조와 SQLite/LanceDB 조합을 유지하면서 link expansion부터 시작하는 편이 낫다.
- 모델별 complex agent framework 도입: 이미 OpenAI-compatible provider와 model profile transform이 있으므로 LangChain류 런타임을 추가하면 중복 추상화가 커질 가능성이 높다.
- 모든 평가를 LLM judge에 맡기는 것: 초기 품질 회귀는 deterministic source recall과 citation coverage가 더 안정적이다.

## 7. 구현 반영 평가

2026-05-13 현재 `report.md`의 제안 대비 구현 반영 상태는 다음과 같다.

| 항목 | 상태 | 평가 |
| --- | --- | --- |
| Semantic search 실제 embedding 전환 | 반영 | lexical hash vector 경로를 제거하고 OpenAI-compatible embeddings API + LanceDB table fingerprint 구조로 전환했다. |
| 기존 vector 데이터 rebuild 전제 | 반영 | embedding provider/model/dimensions/text policy가 바뀌면 새 table과 `vector_hash`를 쓰므로 기존 lexical table과 장기 호환하지 않는다. |
| Admin embedding 운영 UX | 반영 | Admin에서 embedding 설정, 상태, vector sync retry, vector rebuild를 실행할 수 있다. |
| BM25/trigram fallback | 반영 | embedding이 disabled/실패 상태여도 BM25/trigram 검색은 계속 동작한다. |
| RAG 평가 harness | 미반영 | deterministic eval case, hit@k, citation coverage, BM25/trigram vs embedding 비교는 아직 없다. |
| 계층형 retrieval tools | 미반영 | `rag_retrieve` 분해, chunk read, neighbors read 도구는 아직 없다. |
| Citation/provenance audit | 미반영 | 답변 후 citation coverage/unsupported claim 검증 UI는 아직 없다. |
| Raw trust boundary 재정리 | 미반영 | raw source와 approved Wiki page의 agentic retrieval 기본 경계 조정은 아직 남아 있다. |
| Graph/link expansion | 미반영 | Wiki link graph 기반 확장/boost는 아직 없다. |

평가 결론: semantic embedding 전환은 제품 코드, 설정, Admin 운영, 스모크 검증까지 적절하게 반영되었다. 다만 보고서 전체 로드맵 기준으로는 Phase 2의 core와 운영 UX만 완료된 상태이며, Phase 1 평가 harness와 Phase 3 이후 retrieval/citation/graph 개선은 별도 구현 과제로 남아 있다.

## 8. 결론

2026년 Agentic RAG 논문들의 공통 방향은 "retrieval을 단일 함수가 아니라 agent가 조작할 수 있는 계층형 환경으로 만들고, 최종 답변뿐 아니라 근거 수집 trajectory까지 평가하라"는 쪽이다. Karpathy의 GitHub 자료에서 가져올 수 있는 교훈은 "작고 읽히는 구현, 실험별 report, synthetic/eval 데이터 중심의 반복"이다.

이 프로젝트에 가장 실용적인 적용은 다음 한 줄로 요약된다.

> 먼저 RAG 평가 harness를 만들고, semantic search를 실제 embedding으로 전환한 뒤, `rag_retrieve`를 계층형 search/read tools로 쪼개고 citation audit을 붙인다.

이 순서라면 현재 아키텍처를 크게 흔들지 않으면서도 검색 품질, 답변 신뢰성, 디버깅 가능성을 모두 개선할 수 있다.
