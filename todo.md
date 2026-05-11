# LLM Wiki 일반 RAG 복귀 및 고품질 RAG 구축 TODO

작성일: 2026-05-11

## 결론

현재 질의응답은 렌더러가 `metadata.agentic.enabled = true`를 기본으로 보내고, 서버는 agentic이 켜지면 일반 RAG 전처리(`runRagWorkerOnce`)를 건너뛰는 구조다. 결과가 불안정하다면 채팅 기본값은 agentic이 아니라 일반 RAG로 되돌리는 것이 맞다.

목표 구조는 다음과 같다.

1. 채팅은 기본적으로 `사용자 질문 -> 하이브리드 검색 -> 재랭킹 -> 근거 패킹 -> LLM 답변`의 단일 RAG 경로를 탄다.
2. agentic loop는 채팅 기본값에서 제거하고, 필요할 때만 명시적으로 켜는 고급 옵션 또는 KB 분석/위키 정제용 오프라인 작업으로 남긴다.
3. RAG 품질은 문서 690개 전체를 무작정 넣는 방식이 아니라, 문서 단위 hybrid retrieval, reranker, 상위 20개 내외 문서 패킹, citation-preserving context assembly, 자동 평가셋으로 올린다.

## 구현 상태

- [x] 채팅 기본 경로를 agentic이 아닌 일반 Wiki RAG로 변경했다.
- [x] 렌더러 기본 payload에서 `metadata.agentic.enabled = true`를 제거했다.
- [x] `provider:test-chat` IPC가 agentic을 강제로 다시 켜지 않도록 변경했다.
- [x] UI 라벨을 `Agentic RAG`에서 `Wiki RAG`/`일반 RAG`로 변경했다.
- [x] 기본 Wiki Top-K를 20으로 올리고, context 예산을 문서 20개 전제에 맞게 늘렸다.
- [x] 검색 후보 수집을 문서 단위 BM25/trigram/semantic 후보의 RRF 기반 결합으로 변경했다.
- [x] title/path/tag/summary hit에 문서 단위 boost를 적용했다.
- [x] RAG context를 분할 단위가 아니라 `Document body` 문서 단위 패킹으로 변경했다.
- [x] 명시적으로 `metadata.agentic.enabled = true`를 보낸 agentic 경로는 계속 동작하도록 유지했다.
- [ ] 실제 embedding provider 교체와 BGE reranker 도입은 아직 남아 있다.
- [ ] golden query 기반 자동 평가는 아직 남아 있다.

## 현재 구현에서 확인한 문제

- `renderer/app.ts`
  - `state.agenticEnabled` 기본값이 `true`다.
  - `applyInitialChatDefaults()`, `syncChatControls()`, preset 적용 경로가 `state.agenticEnabled = true`를 강제한다.
  - `buildPayload()`가 항상 `metadata.rag.enabled = true`와 `metadata.agentic.enabled = true`를 같이 보낸다.
  - UI 라벨도 `Agentic RAG`를 기본 질의응답 모드처럼 보여준다.
- `src/providerServer.ts`
  - `agenticEnabled = body.metadata.agentic.enabled === true`로 판단한다.
  - `preRagEnabled = Boolean(ragEnabled && !agenticEnabled)`라서 agentic이 켜진 요청은 일반 RAG worker가 실행되지 않는다.
  - agentic이 켜지면 `runAgenticLoop()`가 답변을 만들고, 일반 RAG의 context injection, long-context synthesis, RAG trace는 기본 경로에서 빠진다.
- `src/workers/ragWorker.ts`
  - `searchWikiDocs()` 결과를 받아 context package를 만들지만, 현재 채팅 기본 요청에서는 agentic 때문에 이 경로가 비활성화된다.
- `src/wikiStore.ts`
  - BM25/trigram과 vector 결과를 합치지만, 검색 단위가 기본적으로 `wiki_docs` 문서 단위다.
  - 문서 단위 후보 수집, rank fusion, 재랭킹, 문서별 근거 추적이 아직 약하다.
- `src/wikiVectorStore.ts`
  - `WIKI_VECTOR_MODEL_ID = local-lexical-wiki-vector-v1`이고 64차원 lexical hash vector를 만든다.
  - 이름은 vector search지만 의미 기반 embedding 품질을 기대하기 어렵다. 이것은 semantic retriever가 아니라 lexical fallback에 가깝다.
- `src/contextAssembler.ts`
  - citation과 budget packing 구조는 이미 있다.
  - 문서 20개 정도를 LLM context에 넣을 수 있다면 별도 분할 색인보다 문서 전체 패킹과 문서별 citation 추적을 먼저 강화하는 편이 단순하다.

## Phase 0. 채팅 기본 경로를 일반 RAG로 복귀

- [x] `renderer/app.ts`에서 채팅 기본값을 변경한다.
  - [x] `state.agenticEnabled` 초기값을 `false`로 바꾼다.
  - [x] `applyInitialChatDefaults()`에서 `state.agenticEnabled = false`로 둔다.
  - [x] `syncChatControls()`에서 `state.agenticEnabled = true` 강제를 제거한다.
  - [x] session preset 적용 시 `agenticEnabled`를 켜지 않는다.
  - [x] `buildPayload()`에서 기본 payload는 다음처럼 보낸다.
    - `metadata.rag.enabled = true`
    - `metadata.rag.doc_top_k = state.docTopK`
    - `metadata.agentic`은 아예 생략하거나 `enabled: false`로 보낸다.
- [x] UI 문구를 정리한다.
  - [x] `Agentic RAG` 라벨을 일반 채팅에서는 `Wiki RAG` 또는 `RAG`로 바꾼다.
  - [x] agentic은 “고급/실험 기능” 또는 “KB 분석 자동화”로 분리해서 표시한다.
- [ ] `src/providerServer.ts`에서 agentic chat 진입 조건을 더 엄격하게 만든다.
  - [x] 기본값은 항상 `agenticEnabled = false`다.
  - [ ] agentic chat은 `metadata.agentic.enabled === true`뿐 아니라 별도 config 또는 mode가 켜져 있을 때만 허용한다.
  - [x] `ragEnabled === true`이면 기본적으로 `runRagWorkerOnce()`가 실행되어야 한다.
  - [x] agentic이 꺼진 상태에서 `X-Rag-Trace`와 history metadata에 일반 RAG trace가 남는지 확인한다.
- [x] 기존 agentic 구현은 삭제하지 말고 격리한다.
  - [x] `src/agentic/agenticLoop.ts`는 고급 실험 기능으로 유지한다.
  - [ ] KB 생성/분석용 `agenticAnalysis*` 설정은 채팅 agentic과 이름/설명을 분리한다.
  - [x] 채팅 품질을 높이는 핵심 경로에는 agentic tool loop를 넣지 않는다.

## Phase 1. 일반 RAG 회귀 검증

- [x] smoke test를 추가하거나 갱신한다.
  - [x] 기본 채팅 payload에 `metadata.agentic.enabled`가 들어가지 않는지 확인한다.
  - [x] 서버 로그 또는 응답 trace에서 `rag=true`, `pre_rag=true`, `agentic=false`가 되는지 확인한다.
  - [x] RAG hit가 있을 때 system context가 주입되는지 확인한다.
  - [x] agentic smoke test는 명시적으로 agentic을 켠 경우만 통과하도록 바꾼다.
- [ ] 수동 확인 시나리오를 만든다.
  - [ ] 위키에만 있는 사실 질문 10개를 준비한다.
  - [ ] 답변에 `[D1]` 같은 citation이 붙는지 확인한다.
  - [ ] 근거가 없으면 모른다고 답하는지 확인한다.
  - [ ] 같은 질문을 3회 반복했을 때 tool loop로 인한 답변 흔들림이 줄었는지 확인한다.

## Phase 2. RAG 품질 평가 기반부터 만든다

- [ ] `eval/rag-golden-queries.jsonl` 같은 golden query set을 만든다.
  - [ ] 최소 100개, 가능하면 200개 이상.
  - [ ] 각 항목은 `question`, `expected_doc_ids`, `expected_source_uris`, `expected_answer_points`, `must_not_claim`을 포함한다.
  - [ ] 질문 유형을 `fact_lookup`, `how_to`, `comparison`, `troubleshooting`, `global_summary`, `edge_case`로 태깅한다.
- [ ] 평가 metric을 자동 계산한다.
  - [ ] retrieval recall@5, recall@10, MRR, nDCG.
  - [ ] context precision, context recall.
  - [ ] citation coverage: 답변의 주요 주장마다 citation이 있는지.
  - [ ] citation correctness: citation이 실제 주장 근거인지.
  - [ ] faithfulness: 근거에 없는 주장을 만들지 않는지.
  - [ ] latency: p50/p95 검색, rerank, generation 시간.
- [ ] RAGAS류 reference-free 평가를 보조 지표로 붙인다.
  - [ ] RAGAS는 retrieval, context 사용, generation faithfulness를 나누어 빠르게 반복 평가하기 좋다.
  - [ ] 단, 최종 품질 판단은 golden set과 사람이 보는 citation correctness를 우선한다.
- [ ] 모든 질의응답에 RAG trace를 남긴다.
  - [ ] query variants.
  - [ ] BM25/dense/sparse/multivector 후보와 rank.
  - [ ] fusion score.
  - [ ] reranker score.
  - [ ] 최종 context documents, token/char budget, omission reason.
  - [ ] 답변 citation과 source mapping.

## Phase 3. 문서 단위 RAG를 유지하고 분할 색인은 만들지 않는다

- [x] 별도 분할 테이블은 만들지 않는다.
  - [x] LLM Wiki 문서가 비교적 작고 상위 20개 내외를 context에 넣을 수 있다는 전제를 우선한다.
  - [x] 구현 복잡도, reindex 비용, citation mapping 비용을 줄이기 위해 검색/재랭킹/패킹 단위는 `wiki_docs`로 유지한다.
  - [x] 문서가 커져서 context 예산을 초과하는 경우에만 query-time 발췌를 fallback으로 둔다. 이때도 별도 영구 색인은 만들지 않는다.
- [x] `wiki_docs`의 문서 단위 색인을 강화한다.
  - [x] FTS 검색에서 `title`, `summary`, `tags_text`, `body_text`, `body_markdown` 가중치를 분리한다.
  - [x] title/path/tag/source hit는 본문 hit보다 boost한다.
  - [x] trigram 검색은 한국어, 파일명, 코드 식별자, 오류 메시지 보강 용도로 유지한다.
  - [ ] 문서별 `summary`, `keywords`, `entities`, `source_uri`, `source_type`, `updated_at`을 검색 trace에 포함한다.
- [x] LLM context에는 문서 전체를 우선 넣는다.
  - [x] 최종 후보는 기본 12-20개 문서로 잡는다.
  - [x] 각 문서는 `title`, `source`, `summary`, `tags`, `body` 순서로 넣는다.
  - [ ] 문서가 예산을 초과하면 summary와 질문 관련 문단만 발췌한다.
  - [ ] 발췌가 발생하면 trace에 `pack=excerpted`와 원문 문서 id를 남긴다.
- [ ] 문서 전체를 넣는 전제의 품질 기준을 명확히 한다.
  - [ ] 20개 문서 context가 모델 context window의 60-70%를 넘지 않아야 한다.
  - [ ] 답변 생성용 token 예산을 별도로 남긴다.
  - [ ] 같은 source에서 너무 많은 문서가 들어오면 source diversity cap을 적용한다.

## Phase 4. 실제 semantic/hybrid retrieval로 교체

- [ ] `src/wikiVectorStore.ts`의 lexical hash vector를 실제 embedding provider로 교체한다.
  - [ ] embedding model id, dimension, normalization, distance metric을 config에 저장한다.
  - [ ] 기존 `local-lexical-wiki-vector-v1`은 fallback 또는 lexical-vector 실험으로만 남긴다.
  - [ ] 한국어와 영어가 섞인 문서라면 multilingual embedding을 우선 검토한다.
- [ ] 추천 1차 retrieval 구조를 구현한다.
  - [ ] document BM25/FTS top 80-150.
  - [ ] document dense embedding top 80-150.
  - [ ] document sparse embedding 또는 SPLADE/BGE-M3 sparse top 80-150.
  - [ ] title/path/tag/source boost 후보.
  - [ ] query가 전체 요약형이면 문서 summary와 folder/tag/community summary 문서도 후보에 포함한다.
- [x] 후보 결합은 단순 score add 대신 Reciprocal Rank Fusion(RRF)을 쓴다.
  - [x] BM25와 dense score scale이 다르므로 raw score 덧셈은 불안정하다.
  - [x] 각 retriever의 rank를 기준으로 `1 / (k + rank)`를 합산한다.
  - [x] 후보마다 `sparse_rank`, `dense_rank`, `rrf_score`를 trace에 남긴다.
  - [ ] title/path/tag boost의 개별 rank를 별도 trace 필드로 남긴다.
- [ ] query rewriting은 제한적으로 사용한다.
  - [ ] 짧거나 모호한 질문은 2-4개 query variant를 만든다.
  - [ ] HyDE는 recall이 낮은 경우에만 사용하고, 생성 문서는 절대 근거로 쓰지 않는다.
  - [ ] HyDE 결과는 embedding 검색용 synthetic query로만 쓰고 trace에 `synthetic=true`를 남긴다.

## Phase 5. 문서 단위 reranker를 필수 단계로 둔다

- [ ] 1차 후보 80-150개 문서를 reranker에 넣어 최종 12-20개 문서로 줄인다.
  - [ ] 로컬 우선 후보: `BAAI/bge-reranker-v2-m3`.
  - [ ] 더 높은 품질이 필요하고 자원이 충분하면 더 큰 multilingual reranker를 옵션으로 둔다.
  - [ ] 속도 문제 시 top 50만 rerank하거나 batch/caching을 넣는다.
- [ ] ColBERT-style late interaction 또는 BGE-M3 multi-vector를 검토한다.
  - [ ] cross-encoder reranker보다 빠른 고품질 후보 선별 계층으로 쓸 수 있다.
  - [ ] 문서 수가 690개 수준이면 우선 cross-encoder rerank가 단순하고 품질 이득이 크다.
- [ ] rerank 후 diversity selection을 한다.
  - [ ] 동일 source/section에서 과도하게 뽑히지 않도록 MMR 또는 source cap을 적용한다.
  - [ ] how-to 답변처럼 한 source의 여러 관련 문서가 필요한 경우에는 source cap을 완화한다.
- [ ] retrieval confidence를 계산한다.
  - [ ] reranker top score, top1/top2 gap, citation 가능 문서 수를 본다.
  - [ ] confidence가 낮으면 바로 답하지 않고 검색 확장, 질문 명확화, 또는 “근거 부족” 답변으로 간다.

## Phase 6. context assembly를 document-first로 바꾼다

- [ ] context budget은 char가 아니라 token 기준으로 관리한다.
  - [ ] 현재 char budget은 fallback으로 유지하되, model profile별 tokenizer 또는 근사 token estimator를 추가한다.
  - [ ] 답변용 context는 모델 context window 안에서 상위 12-20개 문서를 넣을 수 있게 잡는다.
- [ ] context에는 최종 선택된 문서를 그대로 넣는 것을 우선한다.
  - [ ] title.
  - [ ] summary.
  - [ ] tags/entities.
  - [ ] body.
  - [ ] source uri, title, line range.
- [ ] Lost in the Middle 문제를 피한다.
  - [ ] 가장 중요한 문서는 context 앞부분에 둔다.
  - [ ] 긴 context가 필요하면 마지막에도 핵심 source map/answer constraints를 둔다.
  - [ ] 관련도가 낮은 문서를 중간에 많이 넣지 않는다.
- [ ] compaction은 가능한 한 피하고, 필요할 때만 extractive-first로 한다.
  - [ ] 문서 전체가 들어가면 compaction하지 않는다.
  - [ ] 예산을 넘는 긴 문서만 질문 관련 문단과 주변 문장으로 발췌한다.
  - [ ] LLM compaction은 citation/source id를 보존할 수 있을 때만 켠다.
  - [ ] LLM이 요약한 문장은 원문 근거 line range를 잃지 않아야 한다.
- [ ] citation policy를 강화한다.
  - [ ] factual claim에는 citation을 요구한다.
  - [ ] citation 없는 단정이 많으면 후처리 검증에서 경고한다.
  - [ ] citation id는 doc id/source uri와 1:1로 trace 가능해야 한다.

## Phase 7. LLM Wiki 자체를 RAG 친화적으로 재구축

- [ ] KB 생성/분석 단계에서 agentic은 “채팅 답변”이 아니라 “색인 품질 향상”에 사용한다.
  - [ ] 원본 문서를 읽고 wiki page를 만드는 offline enrichment에만 사용한다.
  - [ ] 생성된 wiki claim은 반드시 원문 evidence span을 가져야 한다.
  - [ ] evidence가 없는 claim은 wiki에 저장하지 않거나 `unverified`로 표시한다.
- [ ] 각 wiki 문서에 RAG용 metadata를 보강한다.
  - [ ] 짧은 summary.
  - [ ] section summaries.
  - [ ] keywords.
  - [ ] entities.
  - [ ] related documents/backlinks.
  - [ ] claim/evidence pairs.
  - [ ] source freshness/revision.
- [ ] RAPTOR-style 분할 트리는 이번 범위에서는 만들지 않는다.
  - [ ] 대신 문서/폴더/태그 단위 summary를 별도 wiki 문서로 저장한다.
  - [ ] 상위 summary 문서도 기존 `wiki_docs` 검색 대상에 포함한다.
  - [ ] 다단계 추론이나 큰 흐름 질문에는 원문 문서와 summary 문서를 함께 검색한다.
- [ ] GraphRAG-style community summaries는 “전체 코퍼스 질문”에만 사용한다.
  - [ ] “전체 문서에서 주요 이슈가 뭐야?” 같은 global query는 일반 top-k 검색이 약하다.
  - [ ] entity graph와 community summary를 만들어 global summary query 전용 경로로 둔다.
  - [ ] 일반 fact lookup에는 GraphRAG를 기본으로 쓰지 않는다.

## Phase 8. generation prompt를 단순하고 엄격하게 만든다

- [ ] 일반 RAG system prompt는 짧게 유지한다.
  - [ ] “주어진 reference notes만 근거로 사용”
  - [ ] “근거 부족 시 확인 불가라고 말하기”
  - [ ] “사실 주장에는 citation 붙이기”
  - [ ] “retrieval 과정이나 tool 사용을 설명하지 않기”
- [ ] agentic event나 tool trace를 사용자 답변에 노출하지 않는다.
- [ ] temperature는 낮게 둔다.
  - [ ] 기본 `temperature = 0.1-0.3`.
  - [ ] creative 답변 모드가 필요하면 별도 옵션으로 분리한다.
- [ ] 답변 후처리 검증을 추가한다.
  - [ ] citation id가 존재하는지.
  - [ ] citation이 없는 숫자/고유명사/정책/절차 주장이 있는지.
  - [ ] “근거 없음”이어야 하는 질문에서 추측 답변이 나왔는지.

## Phase 9. 단계별 구현 순서

- [x] 1차 PR: 일반 RAG 복귀
  - [x] 렌더러 기본 payload에서 agentic 제거.
  - [x] provider 기본 경로가 `pre_rag=true`가 되도록 조정.
  - [x] UI 라벨 `Agentic RAG` 제거.
  - [x] smoke test 추가.
- [ ] 2차 PR: RAG trace/eval 기반
  - [ ] retrieval trace schema 정리.
  - [ ] golden query set 포맷 추가.
  - [ ] `scripts/smoke-rag-chat-default.ts` 또는 유사 스크립트 추가.
  - [ ] eval 결과를 JSON/Markdown으로 저장.
- [x] 3차 PR: 문서 단위 retrieval 강화
  - [x] `wiki_docs` FTS weighting 개선.
  - [x] title/path/tag/source boost 추가.
  - [x] 문서 단위 search trace 확장.
  - [x] 문서 전체 패킹 fallback 정리.
- [ ] 4차 PR: real embeddings
  - [ ] embedding provider abstraction 추가.
  - [ ] document embedding sync queue 추가.
  - [ ] 기존 lexical vector fallback 유지.
  - [ ] embedding model 변경 시 전체 reindex 처리.
- [ ] 5차 PR: hybrid retrieval + RRF
  - [ ] BM25/dense/sparse 후보를 분리 수집.
  - [ ] RRF fusion 구현.
  - [ ] source/title/tag boost와 trace 추가.
- [ ] 6차 PR: reranker
  - [ ] reranker provider abstraction 추가.
  - [ ] `bge-reranker-v2-m3` 로컬 실행 또는 외부 rerank API 옵션 추가.
  - [ ] batch/caching/timeout/fallback 구현.
- [ ] 7차 PR: context assembly 개선
  - [ ] token budget 기반 packing.
  - [ ] 상위 12-20개 문서 전체 패킹.
  - [ ] document-first ordering.
  - [ ] citation validation.
- [ ] 8차 PR: wiki enrichment
  - [ ] summary/keywords/entities/claim-evidence 생성.
  - [ ] RAPTOR summary index.
  - [ ] global query용 GraphRAG/community summary path.

## 권장 최종 아키텍처

```text
User Question
  -> query normalization
  -> intent detection
  -> query variants / optional HyDE
  -> candidate generation
       - document BM25/FTS
       - document trigram
       - dense embedding
       - sparse embedding
       - title/path/tag/source boost
       - summary/community index for global questions
  -> RRF fusion
  -> reranker
  -> confidence check
  -> diversity + top 12-20 documents
  -> document-first context assembly
  -> single LLM answer with citations
  -> citation/faithfulness validation
  -> history + trace 저장
```

## 완료 기준

- [ ] 기본 채팅 요청에서 agentic loop가 실행되지 않는다.
- [ ] 일반 질문에 대해 `rag=true`, `pre_rag=true`, `agentic=false` trace가 남는다.
- [ ] 위키에 있는 사실 질문 100개 기준 retrieval recall@10이 90% 이상이다.
- [ ] reranker 도입 후 answer faithfulness와 citation correctness가 기존보다 개선된다.
- [ ] 답변에 citation이 붙고, citation source를 UI/trace에서 추적할 수 있다.
- [ ] 근거가 없는 질문은 추측하지 않고 근거 부족을 말한다.
- [ ] p95 검색+rerank 시간이 사용 가능한 수준이다. 문서 690개 규모에서는 로컬 rerank top 50-100도 현실적인 목표다.

## 참고 논문 및 자료

- Lewis et al., “Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks” (2020): https://arxiv.org/abs/2005.11401
- Karpukhin et al., “Dense Passage Retrieval for Open-Domain Question Answering” (2020): https://arxiv.org/abs/2004.04906
- Cormack et al., “Reciprocal Rank Fusion outperforms Condorcet and Individual Rank Learning Methods” (2009): https://doi.org/10.1145/1571941.1572114
- Khattab and Zaharia, “ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction over BERT” (2020): https://arxiv.org/abs/2004.12832
- Gao et al., “Precise Zero-Shot Dense Retrieval without Relevance Labels” / HyDE (2022): https://arxiv.org/abs/2212.10496
- Asai et al., “Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection” (2023): https://arxiv.org/abs/2310.11511
- Liu et al., “Lost in the Middle: How Language Models Use Long Contexts” (2023/2024): https://arxiv.org/abs/2307.03172
- Es et al., “RAGAS: Automated Evaluation of Retrieval Augmented Generation” (2023): https://arxiv.org/abs/2309.15217
- Yan et al., “Corrective Retrieval Augmented Generation” (2024): https://arxiv.org/abs/2401.15884
- Sarthi et al., “RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval” (2024): https://arxiv.org/abs/2401.18059
- Chen et al., “BGE M3-Embedding: Multi-Lingual, Multi-Functionality, Multi-Granularity Text Embeddings” (2024): https://arxiv.org/abs/2402.03216
- BAAI BGE-M3 model card, hybrid retrieval + reranking recommendation: https://huggingface.co/BAAI/bge-m3
- BGE reranker v2 documentation: https://bge-model.com/bge/bge_reranker_v2.html
- Edge et al., “From Local to Global: A Graph RAG Approach to Query-Focused Summarization” (2024): https://arxiv.org/abs/2404.16130
