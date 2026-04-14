# RAG 개선 TODO

기준일:
- 작성일: `2026-04-12`
- 외부 자료는 주로 `2024-2025`의 논문/공식 엔지니어링 문서를 사용했다.

## 결론

이 프로젝트에 가장 적합한 1순위 방법론은 단일 논문 1개가 아니라 아래 조합이다.

`Contextual Hybrid RAG + Reranker`

구성:
- chunk별 문맥 보강(Contextual Retrieval)
- dense + sparse hybrid retrieval
- 상위 후보 reranking
- query type routing
- 저신뢰 질의에만 선택적 query expansion/HyDE

선정 이유:
- 현재 코드베이스가 이미 `dense+sparse hybrid`와 `context budget` 구조를 가지고 있어 가장 낮은 리스크로 업그레이드 가능하다.
- 최신 상용/production 자료 중 일반적인 문서/코드 QA에 대해 가장 일관되게 성능 향상을 보인 방법이 이 계열이다.
- GraphRAG/RAPTOR/CRAG는 특정 문제군에서는 강하지만, 이 앱의 현재 구조와 운영 비용을 고려하면 기본 경로로 채택하기엔 복잡도 대비 이득이 작다.

## 현재 구현 진단

현재 구현에서 성능 병목이 가장 큰 부분:

- `src/embedder.js`
  - 실제 의미 기반 임베딩이 아니라 `sha256` 기반 해시 임베딩이다.
  - retrieval 품질 저하의 가장 큰 원인으로 봐야 한다.
- `src/ragRetrievers.js`
  - 문서 검색은 이미 dense+sparse RRF 융합이 들어가 있지만 reranker가 없다.
  - query classifier, low-confidence fallback, adaptive retrieval depth가 없다.
- `src/docChunker.js`
  - `contextual_text`가 이미 있기는 하지만, 실제 contextual retrieval 수준의 chunk-specific 설명이 아니라 `title/section + body` 정도다.
- `src/codeIndexer.js`
  - 코드 chunking이 `120 lines + overlap 20`의 고정 규칙이라 함수/클래스 경계를 잘 반영하지 못한다.
- `src/contextAssembler.js`
  - top hit를 점수 컷오프 후 문자 수 기준으로 잘라 넣는 수준이다.
  - rerank 결과 반영, source diversity 제어, reverse packing, citation-friendly packing이 없다.
- 평가 체계 부재
  - retrieval 성능과 answer 품질을 지속적으로 비교할 오프라인 benchmark가 없다.

## 최신 방법론 평가

| 방법론 | 핵심 아이디어 | 장점 | 약점 | 이 프로젝트 적합도 | 판단 |
|---|---|---|---|---|---|
| Contextual Retrieval | chunk마다 원문 문맥을 붙여 contextual embedding + contextual BM25 수행 | 문서/코드 양쪽에 바로 적용 가능, hybrid와 궁합 좋음, production 구현 난이도 낮음 | 인덱싱 비용 증가, contextualization 단계 필요 | 매우 높음 | 기본축으로 채택 |
| Hybrid + HyDE + Rerank + Repack | query classification, hybrid retrieval, rerank, context repacking | 최신 실험에서 최고 성능 recipe 제시 | HyDE를 항상 켜면 지연/비용 증가 | 높음 | 부분 채택 |
| Late Chunking | long-context embedding으로 문서 전체 문맥을 반영한 뒤 chunk pooling | 긴 문서에서 chunk embedding 품질 향상 | long-context embedding/토큰 레벨 풀링 지원이 필요 | 중간~높음 | embedding provider가 지원하면 채택 |
| RAPTOR | 요약 트리를 만든 뒤 여러 추상화 수준에서 retrieval | 긴 문서, multi-hop, thematic QA에 강함 | 인덱싱 복잡도/비용 큼, 요약 품질 관리 필요 | 중간 | 2단계 이후 옵션 |
| GraphRAG / DRIFT / LazyGraphRAG | 그래프/커뮤니티 기반 global + local retrieval | 전역 질문, theme/trend/synthesis에 강함 | 구축 복잡도 큼, 현재 앱 용도보다 무거움 | 중간 이하 | 기본 경로로는 보류 |
| CRAG | retrieval evaluator로 검색 품질을 판단하고 교정 | retrieval failure 대응이 좋음 | 웹 검색/보조 검색이 섞여 private/local 기본 경로와 충돌 가능 | 중간 | 선택적 fallback로만 고려 |
| Self-RAG | 모델이 retrieval 필요 여부와 자기비평을 학습 | generation-side robustness 향상 | 전용 모델/학습이 필요 | 낮음 | 현재 범위 밖 |

## 근거 요약

### 1. Contextual Retrieval이 현재 가장 실전적이다

- Anthropic 공식 엔지니어링 문서(2024-09-19)는 `Contextual Embeddings`만으로 top-20 retrieval failure를 `35%` 줄였고, `Contextual Embeddings + Contextual BM25`는 `49%`, 여기에 reranking까지 더하면 `67%` 줄였다고 보고했다.
- 같은 문서에서 top-150 후보를 뽑고 reranker로 top-20을 남기는 구성을 사용했다.
- Anthropic Cookbook(2024-09-13)은 `9개 codebases / 248 queries` 평가에서 Pass@10이 대략 `87% -> 95%`로 올라갔다고 설명한다.
- 즉, 문서 KB뿐 아니라 코드 KB에도 바로 효과가 있는 방법이다.

### 2. 최신 best-practice 논문은 "하이브리드 + rerank"를 중심축으로 본다

- `Searching for Best Practices in Retrieval-Augmented Generation`(arXiv:2407.01219, 2024-07-01)은 최고 성능 recipe를 `query classification + Hybrid with HyDE + monoT5 + reverse + Recomp`로 제안했다.
- 같은 논문은 balanced efficiency recipe로 `query classification + Hybrid + TILDEv2 + reverse + Recomp`를 제안했다.
- 중요한 점은 논문이 retrieval과 reranking을 핵심 모듈로 보고, reranker 제거 시 성능 하락이 뚜렷하다고 명시했다.

### 3. Late Chunking은 긴 문서에서 유의미하지만, 기본축은 아니다

- Jina AI 공식 글(2024-08-22)은 naive chunking 대비 late chunking이 평가한 모든 BEIR 데이터셋에서 개선을 보였고, 문서가 길수록 개선 폭이 커진다고 설명한다.
- 하지만 이 방법은 long-context embedding 모델과 token-level pooling 경로가 있어야 깔끔하게 구현된다.
- 따라서 이 프로젝트에서는 `선택 가능한 고급 embedding 모드`로 넣는 게 맞다.

### 4. RAPTOR/GraphRAG는 강력하지만 현재 제품 범위와는 다르다

- RAPTOR(Stanford, arXiv:2401.18059, 2024-01-30)는 긴 문서의 multi-step reasoning에서 강력하고, QuALITY에서 absolute accuracy `20%` 개선 사례를 제시한다.
- Microsoft DRIFT(2024-10-31)는 local query에서도 Local Search 대비 comprehensiveness `78%`, diversity `81%` win-rate를 보고했다.
- Microsoft LazyGraphRAG(2024-11-25)는 local/global 혼합 질의에서 cost-quality tradeoff가 매우 좋고, 2025-06-06 기준 Microsoft Discovery/Azure Local 프리뷰에도 들어갔다.
- 다만 이 계열은 corpus-wide global question에 강한 대신, 현재 앱의 기본 용도인 일반 문서/코드 QA에는 구현 복잡도가 지나치게 높다.

### 5. CRAG는 기본 경로보다 fallback 경로에 가깝다

- CRAG(arXiv:2401.15884, 2024-01-29)는 retrieval evaluator와 corrective web search를 통해 표준 RAG를 개선한다.
- 하지만 private/local corpus가 핵심인 이 앱에서는 기본 흐름에 웹 교정을 넣는 순간 보안, 프라이버시, 운영 정책이 복잡해진다.
- 따라서 `retrieval confidence 기반 재검색/확장` 아이디어만 부분 차용하는 것이 적절하다.

## 최종 선정 방법론

이 프로젝트의 기본 RAG 경로는 아래로 재설계한다.

### 이름

`Contextual Hybrid RAG Stack`

### 정의

1. 문서/코드 chunk를 만들 때 chunk 단독 텍스트가 아니라 `chunk-specific context + chunk body`를 함께 저장한다.
2. dense retrieval과 BM25/FTS retrieval을 병행하고 RRF로 fuse한다.
3. 상위 후보를 reranker로 다시 정렬한다.
4. query classifier가 keyword/symbol 질의와 semantic 질의를 구분한다.
5. 저신뢰 query에서만 HyDE 또는 query expansion을 켠다.
6. 최종 context는 rerank 결과 기준으로 pack하고, source diversity와 token budget을 함께 관리한다.

### 왜 이게 가장 낫나

- 현재 저장소의 구조를 거의 버리지 않고 진화시킬 수 있다.
- 문서 KB와 코드 KB를 동시에 개선할 수 있다.
- retrieval 품질 향상의 근거가 연구 논문과 상용 엔지니어링 문서 둘 다에서 강하다.
- GraphRAG처럼 무거운 별도 인덱싱 체계를 바로 도입하지 않아도 된다.
- Self-RAG처럼 모델 파인튜닝이 필요하지 않다.

## 구현 TODO

## 1. 필수 1단계: 임베딩을 실제 모델로 교체

- [ ] `src/embedder.js`를 provider abstraction으로 교체한다.
- [ ] 최소 인터페이스:
  - `embedDocuments(texts, options)`
  - `embedQuery(text, options)`
  - `modelId`, `dimensions`, `supportsLongContext`, `supportsLateChunking`
- [ ] embedding provider는 vendor-agnostic으로 만든다.
- [ ] 저장 시 `embedding_model_id`, `embedding_version`, `embedded_at` 메타데이터를 함께 남긴다.
- [ ] 기존 해시 임베딩 데이터와 신규 임베딩 데이터를 구분하기 위한 reindex migration 경로를 만든다.
- [ ] 이 단계 완료 전에는 retrieval 품질 튜닝을 과하게 하지 않는다. 지금은 retriever보다 embedding 자체가 더 큰 병목이다.

## 2. 필수 2단계: Contextual Retrieval 인덱싱 도입

- [ ] `src/docChunker.js`의 `buildContextualText()`를 단순 title/section prefix가 아니라 진짜 contextualizer 단계로 교체한다.
- [ ] 문서 chunk마다 아래 2개를 분리 저장한다.
  - `raw_body_text`
  - `retrieval_text` = `chunk-specific context + raw_body_text`
- [ ] contextualizer 프롬프트는 최소 아래 정보를 넣어 만든다.
  - 문서 제목
  - 상위 section path
  - parent chunk 요약
  - 현재 child chunk 원문
- [ ] code KB도 동일하게 contextualize한다.
  - 파일 경로
  - repo 상대 경로
  - 언어
  - 추출 심볼
  - 상위 파일/모듈 요약
  - 현재 code chunk 원문
- [ ] contextualization 결과를 캐시하고, source hash가 같으면 재생성하지 않는다.
- [ ] `doc_kb`와 `code_kb` 모두 `contextualization_model_id`와 `contextualization_version`을 저장한다.

## 3. 필수 3단계: retrieval candidate generation 강화

- [ ] `src/ragRetrievers.js`에서 dense/sparse 후보 수를 늘린다.
  - 시작점: dense `50~100`, sparse `50~100`
- [ ] 현재 RRF는 유지하되 가중치를 query class별로 조정한다.
  - keyword/symbol query: sparse weight 상향
  - semantic query: dense weight 상향
- [ ] code query는 path/symbol match를 더 강하게 반영한다.
- [ ] retrieval 결과에 score만이 아니라 다음을 남긴다.
  - dense rank / sparse rank / rerank score
  - matched symbols
  - matched path tokens
  - source diversity group

## 4. 필수 4단계: reranker 추가

- [ ] document/code 공통 reranker adapter를 만든다.
- [ ] 초기 구현은 top-N 후보만 rerank한다.
  - 권장 시작점: retrieve top `100`, rerank top `50~100`, final select `8~20`
- [ ] `src/contextAssembler.js`는 raw retrieval score가 아니라 rerank score를 기준으로 pack하도록 바꾼다.
- [ ] reranker가 꺼져 있거나 실패하면 기존 hybrid score로 fallback한다.
- [ ] Admin에 다음 설정을 추가한다.
  - reranker on/off
  - reranker provider/model
  - rerank candidate count
  - final context chunk count

## 5. 필수 5단계: query router와 selective HyDE

- [ ] query classifier를 추가한다.
  - `keyword`
  - `semantic-local`
  - `code-symbol`
  - `multi-hop`
  - `global/theme`
- [ ] classifier 결과에 따라 retrieval 전략을 바꾼다.
- [ ] HyDE/query expansion은 항상 돌리지 말고 아래 조건에서만 켠다.
  - 첫 retrieval top score가 낮음
  - sparse/dense disagreement가 큼
  - multi-hop/global 질문으로 분류됨
- [ ] 이 프로젝트의 기본값은 `selective HyDE`여야 한다.
  - 이유: 최신 논문상 full HyDE는 성능은 좋지만 latency 비용이 크다.

## 6. 필수 6단계: context packing을 실제 production 수준으로 바꾸기

- [ ] `src/contextAssembler.js`에 reverse packing 옵션을 추가한다.
- [ ] doc/code hit를 단순 분리하지 말고 최종 relevance 기준으로 interleave할 수 있게 한다.
- [ ] 동일 source에서 너무 많은 chunk가 들어오면 diversity cap을 둔다.
- [ ] chunk 본문 외에 아래 메타를 명시적으로 준다.
  - source id
  - file path / section path
  - line range
  - retrieval rationale 간단 요약
- [ ] 최종 prompt에는 citation-friendly id(`[D3]`, `[C5]`)를 안정적으로 부여한다.

## 7. 코드 KB 전용 개선

- [ ] `src/codeIndexer.js`의 고정 line-window chunking을 함수/클래스/심볼 경계 중심으로 바꾼다.
- [ ] Tree-sitter 또는 언어별 lightweight parser 도입을 검토한다.
- [ ] 코드 contextualization은 파일 요약 + 심볼 설명 + 현재 chunk 목적을 붙인다.
- [ ] 코드 query는 `path`, `symbol`, `snippet`을 별도 필드로 검색/재정렬한다.
- [ ] repo 레벨 요약 또는 폴더 레벨 summary를 만들어 retrieval에 보조 신호로 쓴다.

## 8. 선택적 고급 기능

- [ ] embedding provider가 long-context/token-level pooling을 지원하면 `Late Chunking` 모드를 추가한다.
- [ ] 매우 긴 문서, 규정집, 논문 묶음, narrative corpus가 많아지면 `RAPTOR`를 실험한다.
- [ ] corpus-wide theme/trend 질문 수요가 확인되면 그때 `LazyGraphRAG/GraphRAG` 계열을 별도 query mode로 추가한다.
- [ ] retrieval confidence가 매우 낮을 때만 `CRAG`식 보조 검색 경로를 실험한다.
  - 기본값 off
  - private corpus 경로와 분리

## 9. 평가 체계

- [ ] 이 프로젝트 전용 benchmark를 만든다.
- [ ] query bucket을 최소 아래처럼 나눈다.
  - 문서 factual lookup
  - 문서 semantic lookup
  - 코드 symbol lookup
  - 코드 변경/구조 질문
  - multi-hop
  - global/theme
- [ ] retrieval metric:
  - Recall@20
  - MRR@10
  - nDCG@10
  - Pass@10
- [ ] answer metric:
  - groundedness/faithfulness
  - correctness
  - citation precision
  - no-answer precision
- [ ] `BenchmarkQED` 스타일로 local/global query를 분리해서 평가한다.
- [ ] 단계별 rollout 기준:
  - baseline 대비 retrieval metric 개선
  - p95 latency 허용 범위 내 유지
  - context token 증가량 통제

## 10. 우선순위

- [ ] `P0` 해시 임베딩 제거
- [ ] `P0` contextual retrieval 인덱싱 도입
- [ ] `P0` reranker 추가
- [ ] `P0` 평가 harness 구축
- [ ] `P1` query router + selective HyDE
- [ ] `P1` code-aware chunking
- [ ] `P1` improved context packing
- [ ] `P2` late chunking 옵션
- [ ] `P2` RAPTOR 실험
- [ ] `P3` GraphRAG/LazyGraphRAG 별도 모드

## 지금 당장 하지 말 것

- [ ] full GraphRAG를 기본 경로로 넣지 않는다.
- [ ] Self-RAG를 기본 해법으로 잡지 않는다.
- [ ] web search correction을 default on으로 넣지 않는다.
- [ ] embedding 교체 전에 chunking/rrf 파라미터만 과튜닝하지 않는다.

## 참고 자료

- Anthropic, “Introducing Contextual Retrieval,” 2024-09-19
  - https://www.anthropic.com/engineering/contextual-retrieval
- Anthropic Cookbook, “Enhancing RAG with contextual retrieval,” 2024-09-13
  - https://platform.claude.com/cookbook/capabilities-contextual-embeddings-guide
- Wang et al., “Searching for Best Practices in Retrieval-Augmented Generation,” arXiv:2407.01219, 2024-07-01
  - https://arxiv.org/abs/2407.01219
- Günther & Xiao, “Late Chunking in Long-Context Embedding Models,” Jina AI, 2024-08-22
  - https://jina.ai/news/late-chunking-in-long-context-embedding-models/
- Sarthi et al., “RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval,” arXiv:2401.18059, 2024-01-30
  - https://arxiv.org/abs/2401.18059
- Yan et al., “Corrective Retrieval Augmented Generation,” arXiv:2401.15884, 2024-01-29
  - https://arxiv.org/abs/2401.15884
- Microsoft Research, “Introducing DRIFT Search,” 2024-10-31
  - https://www.microsoft.com/en-us/research/blog/introducing-drift-search-combining-global-and-local-search-methods-to-improve-quality-and-efficiency/
- Microsoft Research, “LazyGraphRAG: Setting a new standard for quality and cost,” 2024-11-25
  - https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/
- Microsoft, `benchmark-qed`, 2025
  - https://github.com/microsoft/benchmark-qed


# RAG 구현 작업 태스크

기준 문서:
- `todo_rag.md`

작업 원칙:
- 기존 Electron MVP 구조를 유지하면서 `Contextual Hybrid RAG + Reranker` 스택으로 확장한다.
- 문서 KB와 코드 KB를 동일한 운영 개념으로 맞춘다.
- 변경 후 관련 스모크 테스트를 통과시킨다.

## 1. 기반 정비
- [x] 현재 RAG 설정 스키마를 확장한다.
- [x] 구현에 필요한 새 모듈을 추가한다.
- [x] 기존 데이터와 신규 데이터의 버전 차이를 구분할 수 있게 한다.

완료 기준:
- `config`에 임베딩, contextualization, reranker, query routing, packing 관련 설정이 존재한다.
- 구버전 인덱스/임베딩과 신버전 인덱스/임베딩을 식별할 수 있다.

## 2. 임베딩 provider abstraction
- [x] `src/embedder.js`를 async provider abstraction으로 재구성한다.
- [x] provider metadata(`modelId`, `dimensions`, `supportsLongContext`, `supportsLateChunking`)를 제공한다.
- [x] query/document embedding API를 분리한다.
- [x] reindex migration 판단 로직을 넣는다.

완료 기준:
- 문서/코드 인덱싱과 검색에서 동일한 임베딩 인터페이스를 사용한다.
- 저장된 chunk에 embedding metadata가 들어간다.

## 3. Contextual Retrieval 인덱싱
- [x] 문서 chunk에 `raw_body_text`, `retrieval_text`, contextualization metadata를 저장한다.
- [x] 코드 chunk에 `raw_body_text`, `retrieval_text`, contextualization metadata를 저장한다.
- [x] contextualization cache를 도입한다.

완료 기준:
- 문서/코드 모두 source hash가 같으면 contextualization cache를 재사용한다.
- 검색은 `retrieval_text` 기준으로 동작한다.

## 4. Code-aware chunking
- [x] 고정 line-window chunking을 심볼/블록 경계 우선 방식으로 대체한다.
- [x] 경로/언어/심볼/파일 요약을 코드 retrieval metadata로 저장한다.

완료 기준:
- 함수/클래스/헤더 경계를 우선하는 chunk가 생성된다.
- 코드 chunk는 path/symbol/snippet을 별도 검색 신호로 사용한다.

## 5. Retrieval 강화
- [x] query router를 추가한다.
- [x] 문서 검색을 adaptive dense+sparse hybrid로 확장한다.
- [x] 코드 검색을 dense+sparse hybrid + code-aware boost로 확장한다.
- [x] selective query expansion/HyDE fallback을 추가한다.

완료 기준:
- query class에 따라 후보 수와 가중치가 달라진다.
- low-confidence query에서만 확장 재검색이 수행된다.

## 6. Reranker
- [x] document/code 공통 reranker adapter를 만든다.
- [x] top-N rerank 후 최종 chunk selection을 수행한다.
- [x] reranker 실패 시 hybrid score fallback을 유지한다.

완료 기준:
- retrieval result에 dense/sparse rank와 rerank score가 함께 남는다.
- context packing은 rerank score를 우선 사용한다.

## 7. Context packing
- [x] reverse packing을 추가한다.
- [x] doc/code interleave packing을 추가한다.
- [x] source diversity cap과 citation-friendly id를 추가한다.
- [x] retrieval rationale metadata를 프롬프트에 반영한다.

완료 기준:
- 최종 context prompt가 안정적 citation id와 rationale을 포함한다.
- 동일 source 과다 포함이 제한된다.

## 8. UI / IPC / Worker 반영
- [x] 새 RAG 설정이 worker/provider/ipc/UI까지 전달되게 한다.
- [x] Admin에서 reranker/packing 관련 설정을 수정 가능하게 한다.

완료 기준:
- 앱 설정 저장/로드 경로에서 새 필드가 보존된다.
- rag worker가 새 검색/패킹 흐름을 사용한다.

## 9. 평가 및 테스트
- [x] retrieval benchmark harness를 추가한다.
- [x] 기존 스모크를 새 구조에 맞게 갱신한다.
- [x] 신규 스모크를 추가한다.
- [x] 관련 테스트를 실제로 실행한다.

완료 기준:
- 임베딩, 문서 hybrid retrieval, 코드 hybrid retrieval, reranking, context packing, benchmark harness가 검증된다.
- 실행 가능한 관련 스모크 테스트가 통과한다.
