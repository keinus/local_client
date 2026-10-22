# 검색 성능 검증

이 검증은 노트북에서 사용할 근거를 빠르고 정확하게 반환하는지 평가한다. 생성 코드의 정확도나 정적 분석기의 취약점 탐지율을 측정하는 시험은 아니다. 벤치 자체는 런타임 검색 알고리즘이나 timeout 설정을 저장하지 않는다. 검색 코드 변경 전후를 같은 정답과 gate로 비교한다.

## 일반 Wiki RAG 순위 평가

`npm.cmd run benchmark:rag-generalization -- --runs 3 --output output/rag-generalization.json`은 고정 96문서·192질의를 실제 로컬 임베딩과 최종 문맥 조립으로 평가한다. 매 회 질의 순서를 고정 seed로 섞고 **각 회마다** 기존 품질 gate, 검색 p95 200ms, 부분 결과 0, 검색+조립의 개별 최대 2초를 검사한다. `--dense-lexical-weight 0`으로 기존 벡터 순서와 비교할 수 있으며 저장 설정은 바꾸지 않는다. 반복 표본은 독립 질의 수가 아니다. 후보 순위/거리·단계별 시간·소스 해시를 보고서에 남긴다.

질의 벡터 캐시가 켜진 실행은 각 행의 `queryEmbeddingCacheHit`와 첫 회/후속 회를 나누어 읽는다. `--disable-query-cache`는 동일 구현에서 캐시를 끄는 비교 옵션이다. 캐시 hit여도 ANN·BM25·graph·revision 확인·본문 읽기·문맥 조립은 실행한다. `timings.embedding_cache_hit`와 RAG trace의 `search_embedding_cache_hit`는 시간이 아닌 0/1 카운터다. 캐시 재사용 수치를 첫 질의 지연으로 표현하지 않는다.

별도 400문서 평가셋의 기존 품질 floor는 `benchmark-wiki-search-fusion.js --mode semantic-first-locked`로 확인한다. 일반 평가셋 한 종류의 개선으로 다른 평가셋의 nDCG·언어별 기준 실패를 덮지 않는다. 두 실행은 합성 Wiki이며 실제 MCP 검색과 제품 HTTP/UI 지연은 아래 runtime 평가와 구분한다.

## 측정 경계

| 실행 | 포함 | 제외 |
| --- | --- | --- |
| Airgap `tests/benchmark_fast_search.py` | 별도 Python 서버 시작, initialize, 실제 UTF-8 stdio MCP 왕복, 서버 내부 단계 | local_client adapter, Wiki, 최종 문맥 조립 |
| runtime `--mode mcp` | 기존 MCP process host, 실제 서버, RAG adapter의 결과 변환/잘림 | Wiki, 문맥 조립, HTTP/UI |
| runtime `--mode rag` | `prepareRag`의 Wiki + 선택한 MCP + 최종 문맥 조립 | HTTP/UI, 외부 worker dispatch, 모듈 로딩, LLM 생성 |
| runtime `--mode wiki` | 기존 active generation의 Wiki 검색 | MCP, 문맥 조립, HTTP/UI |

어느 한 결과만으로 HTTP/UI를 포함한 제품 전체의 2초 달성을 선언하지 않는다. Wiki benchmark는 기존 config/index가 필요하며 자동 재색인, 문서 추가, 설정 저장을 하지 않는다. MCP 모드에서는 선택한 읽기 전용 stdio 서버 하나만 시작한다. RAG 문맥 예산은 기본 32,768 tokens이며 `--context-tokens`로 대상 모델에 맞춘다. 추가 LLM 생성/compaction은 실행하지 않는다.

## 실행

먼저 판정 코드 자체를 검사한다.

```powershell
npm.cmd run smoke:search-benchmark
```

Airgap 저장소에서는 다음을 실행한다. 설치본을 평가하려면 `--package-root`로 **압축이 풀린 설치 패키지 디렉터리**를 지정한다. 실제 실행하는 Python은 해당 명령을 실행한 Python이므로 보고서의 Python 버전도 비교해야 한다.

```powershell
python -X utf8 -B -m unittest discover -s tests -p 'test_*.py'
python -X utf8 -B tests/benchmark_fast_search.py --output output/benchmark-idle.json
```

local_client 저장소에서는 기존 개발 실행용 데이터를 아래처럼 평가한다. 두 벤치마크는 **순서대로 실행**하며, 빌드/테스트/다른 벤치마크를 동시에 실행하지 않는다.

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/benchmark-wiki-search-runtime.js --data-root node_modules/electron/dist/data --cases D:/study/private-agent-airgap-mcp/tests/fixtures/coding-search-cases.json --mode mcp --output output/benchmark-mcp-client.json
node build/scripts/run-electron-node.js build/scripts/benchmark-wiki-search-runtime.js --data-root node_modules/electron/dist/data --cases D:/study/private-agent-airgap-mcp/tests/fixtures/coding-search-cases.json --mode rag --output output/benchmark-rag-client.json
```

Wiki만 검사할 때는 해당 Wiki corpus의 경로와 정답 본문을 담은 JSON을 `--cases`에 지정한다. Airgap용 정답을 Wiki에 없는 상태로 적용하면 누락으로 실패하는 것이 맞다. 예시 스키마:

```json
{
  "version": "project-search-v1",
  "cases": [{
    "id": "project-java-resource-en",
    "language": "en",
    "area": "java",
    "query": "Java resource ownership",
    "expected": [{
      "path": "wiki/concepts/java-resource-policy.md",
      "content_patterns": ["close", "resource"]
    }]
  }]
}
```

`content_patterns`는 신뢰하는 로컬 검증 파일의 정규식이다. Python/JavaScript 공통 문법을 사용하고 조건을 짧고 명확하게 유지한다. 파일 경로와 모든 본문 조건이 **동일한 전달 근거**에 있어야 한다. 제목/경로에만 단어가 있거나, 다른 판본이거나, 여러 chunk의 단어를 모아 조건을 만족하는 경우는 정답으로 인정하지 않는다.

## 표본과 판정

개발 MCP 소스를 비교할 때 runtime 명령에 `--mcp-package-root D:/study/private-agent-airgap-mcp`를 추가하면 해당 실행에만 cwd/PYTHONPATH를 덮어쓴다. 설정 파일이나 설치 패키지는 변경하지 않으며 보고서에 override 경로를 남긴다. 판정 코드와 24문항은 그대로 사용한다. 추가 `coding-search-transfer-v1.json`은 별도 집계하고, 구현 후 작성한 전이 사례이므로 blind holdout이라고 해석하지 않는다. 실제 비교 결과는 [2026-09-05 보고서](search-benchmark-20260905.md)에 기록한다.

2026-10-22 사용자 승인에 따라 `scripts/fixtures/coding-current-editions.json`에 원본 v1/v2를 합친 48문항의 현재 판본 평가를 추가했다. 질의·기존 본문 조건·품질/시간 gate는 유지한다. Java 기본 SE 21 두 문항과 명시적 Python 3.13 네 문항의 정답 경로만 현재 corpus로 옮기고, 이 여섯 문항에는 전달 본문의 판본 표시 조건을 **추가**했다. 파일에 원본 SHA-256 및 여섯 변경 내역을 기록한다. 원본 평가는 독립 실행하여 실패를 보존하며 이 추가 평가로 원본 결과를 덮어쓰지 않는다. 두 세트는 알려진 개발/회귀 문항이며 독립적인 blind holdout이 아니다.

최종 수치, 시행착오, 적용 범위와 재현 자료는 [2026-10-22 RAG 품질·시간 보고서](rag-search-quality-2026-10-22.md)에 기록했다.

```powershell
node build/scripts/run-electron-node.js build/scripts/benchmark-wiki-search-runtime.js --data-root node_modules/electron/dist/data --cases scripts/fixtures/coding-current-editions.json --mode rag --warm-runs 5 --mcp-package-root D:/study/private-agent-airgap-mcp --output output/coding-current-editions-rag.json
```

- 고정된 coding-search-v1은 12개 주제의 한국어/영어 쌍 24개다. Java, C/C++, MISRA 판본/규칙 번호, 안전한 코딩 및 검사기 근거 문서를 포함한다.
- 기본 warm 5회 = 120개 표본. 첫 노출 pass는 별도 기록하고 반복 질의 순서는 고정 seed로 섞는다. 120회가 120개 독립 질의라는 뜻은 아니다.
- Airgap은 별도 새 서버 3회로 시작/초기화/첫 검색을 분리한다. OS 파일 캐시는 비우지 않는다. runtime의 first_search도 disk-cold가 아니다.
- p50/p95/p99/max와 개별 1,000ms 및 2,000ms 초과 개수를 표시한다. 표본 100개 미만에는 p99 주의 표시가 붙는다. 현재 표본에서 초과가 없다는 사실은 향후 모든 부하에서의 보장이 아니다.
- Hit@1/5, MRR@5, expected 단위의 근거 recall, 오류/빈 결과/부분 결과/timeout 비율을 전체와 언어/영역별로 검사한다. 반복된 동일 근거는 recall을 늘리지 않는다.
- `useful_within_1s`는 필요한 근거가 모두 있고 오류/timeout 없이 1초 안에 반환된 경우다. `complete_useful_within_1s`는 여기에 partial=false 조건을 더한다.
- RAG runtime은 실제 최종 packed hit를 평가한다. `before_packing`과 비교하면 조립 단계에서 잃은 근거를 확인할 수 있다. 검색 결과 원문 metadata로 잘린 본문을 복원하여 채점하지 않는다.

사용자 승인에 따른 현재 수용 기준은 요청별 2,000ms 이내, 오류/timeout 0, Hit@5/근거 recall 90% 이상, MRR@5 0.75 이상, partial 10% 이하, 완전하고 유용한 2초 응답 90% 이상이다. 이 수치는 현재 측정 성능이 아니라 고정한 목표다. 작은 영역 slice에서는 사실상 모든 사례를 맞혀야 할 수 있다. 전체 평균으로 한국어/특정 영역 실패를 가리지 않는다.

품질/시간 실패 시에도 JSON report를 저장하고 **exit 1**을 반환한다. 벤치마크 코드 테스트 통과와 현재 검색 엔진의 벤치마크 통과를 구분한다. watchdog은 측정 목표가 아니라 고장 난 요청을 끝내는 장치이며, 목표 시간에서 강제로 측정값을 잘라 좋은 latency로 기록하지 않는다.

## 자원과 재현성

- 새 모델/DB/상주 서비스를 설치하지 않는다. 테스트 종료 시 시작한 프로세스를 정리한다.
- Airgap은 Windows 서버 프로세스의 OS peak working set과 CPU 누적 시간을 기록한다. ripgrep 자식, benchmark client, GPU는 제외된다. 다른 플랫폼에서 지원하지 않는 값은 null이다.
- runtime은 benchmark Node/Electron 프로세스의 RSS/heap/CPU 및 OS maxRSS를 기록한다. MCP/embedding/ripgrep 자식과 GPU의 총 사용량으로 해석하지 않는다.
- `--scenario idle|llm-running|indexing-active`는 사용자가 실제 부하를 준비한 뒤 붙이는 라벨이다. 벤치마크가 LLM/색인 부하를 자동 생성하거나 검증하지 않는다.
- 같은 장비/전원 설정/서버 패키지/Python/검색 설정/fixture로 비교한다. 필요하면 실제 로컬 LLM 사용 중 같은 명령을 다시 실행한다. 종합 메모리/GPU 수용 여부는 아직 이 도구만으로 판정할 수 없다.
- Airgap 정답 파일과 카탈로그 fingerprint 검증은 측정 **후** 수행한다. 측정 전에 본문을 읽어 cache를 데우지 않는다. 사용자 데이터와 로그가 들어갈 수 있는 report는 git에서 제외되는 output 아래에 보관한다.

## 2초 기준과 다국어 확장

두 CLI의 `--latency-budget-ms` 기본값은 `2000`이다. 원래 1초 기준 재평가에는 `--latency-budget-ms 1000`을 지정한다. report schema 3의 `service_level`은 원시 지연·오류·timeout·recall·partial로 매번 계산하며 기존 `useful_within_1s` 계열은 유지한다. 정확한 근거가 1.5초에 도착하는 경우 2초 성공으로만 집계한다. 오류나 부분 결과를 성공으로 승격하지 않는다.

`D:/study/private-agent-airgap-mcp/tests/fixtures/coding-languages-v2.json`은 Java, C, C++, C#, Python, Go 각 2개 주제의 영어/한국어 쌍 24문항이다. 사용자 버전을 검색어에 포함한다. 새 fixture는 첫 비교 전에 고정했고 원본 v1을 대체하지 않는다. 작은 공개 평가셋이며 독립 blind holdout이나 언어 전체의 대표 표본이라고 주장하지 않는다.

검색어의 버전은 평가 대상의 의도를 표시하지만 현재 판정기는 API 본문/경로 회수를 평가한다. 버전 호환성, 코드 실행 결과, 취약점 탐지율, MISRA 준수를 입증하지 않는다. 버전별 근거 부족은 별도로 기록한다.
