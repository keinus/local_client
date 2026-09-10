# 참고문헌과 근거의 범위

확인일: **2026-09-10**. 논문 연도는 최초 공개 기준이며 후속 개정본이 있을 수 있다. 공식 웹 문서는 계속 바뀌므로 실제 구현 시 버전과 API를 다시 고정한다. 아래 자료를 근거로 개념과 구현 특성을 설명했다. 특정 벤치마크 수치를 이 저장소의 성능으로 전용하지 않았다.

| 자료 | 연도·종류 | 리포트에서 사용하는 범위 |
| --- | --- | --- |
| [Lewis et al., Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks](https://arxiv.org/abs/2005.11401) | 2020, 연구 | 검색기·생성기 결합, RAG-Sequence·Token |
| [Guu et al., REALM](https://arxiv.org/abs/2002.08909) | 2020, 연구 | 검색을 포함하는 언어 모델 사전학습 |
| [Karpukhin et al., Dense Passage Retrieval](https://arxiv.org/abs/2004.04906) | 2020, 연구 | 질문·문서 인코더와 밀집 검색 |
| [Gao et al., RAG for Large Language Models: A Survey](https://arxiv.org/abs/2312.10997) | 2023, 서베이 | Naive·Advanced·Modular 분류 |
| [Gao et al., Precise Zero-Shot Dense Retrieval without Relevance Labels](https://arxiv.org/abs/2212.10496) | 2022, 연구 | HyDE의 가상 문서 기반 질의 표현 |
| [Yao et al., ReAct](https://arxiv.org/abs/2210.03629) | 2022, 연구 | 추론과 외부 행동을 결합하는 흐름 |
| [Asai et al., Self-RAG](https://arxiv.org/abs/2310.11511) | 2023, 연구 | 학습된 반성 토큰과 적응적 검색 |
| [Yan et al., Corrective Retrieval Augmented Generation](https://arxiv.org/abs/2401.15884) | 2024, 연구 | 검색 품질 평가와 보정 행동 |
| [Edge et al., From Local to Global: A Graph RAG Approach](https://arxiv.org/abs/2404.16130) | 2024, 연구 | 그래프·커뮤니티 요약과 전체 문서군 질의 |
| [Microsoft GraphRAG Query Overview](https://microsoft.github.io/graphrag/query/overview/) | 공식 문서 | Local·Global 등의 질의 경로 |
| [Faysse et al., ColPali](https://arxiv.org/abs/2407.01449) | 2024, 연구 | 페이지 이미지의 다중 벡터와 late interaction |
| [Liu et al., Lost in the Middle](https://arxiv.org/abs/2307.03172) | 2023, 연구 | 긴 컨텍스트에서 근거 위치에 따른 변화 |
| [Malkov & Yashunin, HNSW](https://arxiv.org/abs/1603.09320) | 2016, 연구 | 계층적 근접 그래프를 이용한 ANN |
| [Introduction to Information Retrieval: BM25](https://nlp.stanford.edu/IR-book/html/htmledition/okapi-bm25-a-non-binary-model-1.html) | 저자 공개 교재 | 단어 빈도 포화·문서 길이 정규화 |
| [Introduction to Information Retrieval: Ranked Evaluation](https://nlp.stanford.edu/IR-book/html/htmledition/evaluation-of-ranked-retrieval-results-1.html) | 저자 공개 교재 | 검색 순위 평가의 기본 개념 |
| [Elasticsearch: Reciprocal Rank Fusion](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/reciprocal-rank-fusion) | 공식 문서 | 서로 다른 점수의 결과를 순위로 결합 |
| [Sentence Transformers: Retrieve & Re-Rank](https://sbert.net/examples/sentence_transformer/applications/retrieve_rerank/README.html) | 공식 문서 | Bi-encoder·Cross-encoder 분업 |
| [multilingual-e5-base Model Card](https://huggingface.co/intfloat/multilingual-e5-base) | 모델 제공자 문서 | 접두사·정규화·입력 제한 |
| [pgvector](https://github.com/pgvector/pgvector) | 공식 구현 문서 | HNSW·IVFFlat, 필터와 반복 탐색 |
| [SQLite FTS5](https://www.sqlite.org/fts5.html) | 공식 문서 | 로컬 전문 검색의 구현 선택지 |
| [Es et al., Ragas](https://arxiv.org/abs/2309.15217) | 2023, 연구 | 검색·생성의 다차원 자동 평가 |
| [Ragas: Faithfulness](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/) | 공식 문서 | 주장별 근거 지지 여부 평가 |
| [Azure AI Search: Document-level Access Control](https://learn.microsoft.com/en-us/azure/search/search-document-level-access-overview) | 공식 문서 | 색인 권한 메타데이터와 질의 시 검사·동기화 |
| [OWASP: LLM Prompt Injection Prevention](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html) | 공식 보안 가이드 | 문서 기반 인젝션과 다층 방어 |

## 해석과 예시를 구분하는 규칙

RAG 도입 판단표, 참조 아키텍처, 완료 기준, 출시 계획은 위 자료를 바탕으로 작성한 설계 제안이다. 가상 A사 규정, 후보 수·토큰 예산·점수 계산·목표치는 설명용이다. 실제 도입 효과는 사용 데이터와 질문으로 검증해야 한다.

[리포트 목록](README.md) · [발표 페이지](index.html)
