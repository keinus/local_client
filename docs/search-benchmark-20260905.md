# 로컬 검색 개선 전후 검증 — 2026-09-05

검색 지연과 최종 근거 회수는 개선됐지만 **고정된 품질 수용 기준에는 모두 미달**했다. 부분 결과, cold 요청, 빈 결과, 회귀 및 중간 실패를 삭제하지 않았다. 이 결과는 생성 코드의 정답률이나 정적 보안 분석기의 탐지율을 의미하지 않는다.

## 비교 조건

- Core Ultra 7 155H / 약 32GB RAM / Intel Arc 노트북. idle 라벨로 실행했으며 외부 부하를 자동 검증하지 않았다.
- 원래 24문항 × warm 5회 = 120개 표본, 첫 pass 24개 별도. 추가 전이 8문항 × 5회 = 40개 별도. 반복 실행 수를 독립 질문 수로 해석하지 않는다.
- 같은 seed, Top 5 판정, Wiki generation 2, 32,768-token 문맥 예산. 빌드/스모크/벤치를 겹쳐 실행하지 않았다.
- 원래 fixture와 Python/TypeScript 판정기 바이트 동일. catalog 및 정답 원문 SHA-256 동일. 설치본과 수정 전 소스의 live_index/server/search_routing은 줄바꿈 정규화 후 동일했다.
- 수정한 MCP는 `--mcp-package-root D:/study/private-agent-airgap-mcp`로 선택했다. 기존 설치 패키지와 앱 설정은 보존했다. 앱의 설치 패키지를 새 버전으로 교체하거나 배포하지 않았다.

## 최종 warm 결과

| 경로 | 표본 | p95 ms 전 → 후 | 최대 ms 전 → 후 | Hit@5 전 → 후 | 부분 결과 전 → 후 | 완전·유용한 1초 응답 전 → 후 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Airgap stdio | 120 | 292.1 → 245.6 | 309.0 → 271.9 | 25.0% → 51.7% | 50.0% → 16.7% | 12.5% → 37.5% |
| 클라이언트 MCP | 120 | 303.7 → 249.6 | 364.1 → 289.1 | 16.7% → 52.5% | 50.0% → 16.7% | 4.2% → 37.5% |
| 클라이언트 RAG | 120 | 375.1 → 349.5 | 3198.3 → 676.2 | 8.3% → 45.8% | 50.0% → 16.7% | 0.0% → 33.3% |
| 추가 전이 8문항 / stdio | 40 | 274.0 → 79.1 | 287.7 → 84.5 | 12.5% → 25.0% | 50.0% → 0.0% | 12.5% → 25.0% |

최종 warm 실행의 1초 초과는 각 경로 0회였다. 최종 RAG 144개 전체 표본의 최대는 891.5ms, 오류 0회였다. 준비되지 않은 첫 요청과 부분 결과를 포함한 수치이므로 모든 요청에서 정확한 근거를 1초 내 반환한다는 보장은 아니다.

## 첫 요청과 품질 한계

- RAG 첫 요청: 2876.5ms → 891.5ms. 최종 첫 요청은 partial=true, error=false. ANN 대기를 예산 안에서 끝냈기 때문에 완전한 검색 성공으로 인정하지 않는다.
- Airgap 새 프로세스 시작+첫 검색 3회 최대: 568.5ms → 528.4ms. OS 파일 캐시는 비우지 않았다.
- RAG MRR@5: 0.031 → 0.208. Hit@1은 0.0%다. 출처 순위를 교대로 배치해도 최상위 근거를 정확하게 선택하는 문제는 남는다.
- RAG 영어 Hit@5 58.3%, 한국어 33.3%. 전체 평균으로 언어별 실패를 가리지 않는다.
- 추가 전이 사례는 구현 후 작성해 첫 비교 전에 고정했다. blind holdout이 아니며 소수 사례다. 25%의 Hit@5는 광범위한 성능 개선을 입증하기에 부족하다.
- 기준은 Hit@5/recall 90%, MRR 0.75, partial 10% 이하, 완전·유용한 1초 응답 90%다. 모든 최종 벤치는 exit 1로 실패를 유지한다.

| RAG 영역 | 최종 Hit@5 |
| --- | ---: |
| java | 50.0% |
| java-security | 0.0% |
| cpp | 50.0% |
| cpp-security | 50.0% |
| c-security | 0.0% |
| misra-c | 83.3% |
| lint-static-analysis | 50.0% |

## 자원 범위

- Airgap stdio: Python 서버 peak working set 35.5 → 33.3MiB. ready 이후 누적 CPU는 15.23 → 7.20초. ripgrep/호출자/GPU 제외.
- 클라이언트 MCP: Node/Electron 자체 OS peak RSS 74.3 → 76.5MiB, 누적 CPU 0.14 → 0.16초. MCP/임베딩/ripgrep 자식 및 GPU 제외.
- 클라이언트 RAG: Node/Electron 자체 OS peak RSS 325.9 → 317.9MiB, 누적 CPU 49.91 → 50.44초. MCP/임베딩/ripgrep 자식 및 GPU 제외.
- 모델·reranker·DB·상주 분석기를 추가하지 않았다. 동시 로컬 LLM/색인 부하 및 자식 프로세스+GPU 총량은 미측정이다. 이 측정만으로 노트북 전체 여유 자원을 보증하지 않는다.

## 회귀와 변경 이력

- 첫 직접 검색 실행에서 긴 문서의 모든 일치 위치를 만든 뒤 64개로 잘라내는 자원 제한 오류를 확인했다. iterator 단계에서 64개로 제한하고 별도 회귀 테스트를 추가했다.
- 첫 RAG 실행의 cold 예산 만료 경로에서 TypeError가 발생했다. timedCall의 배열 기본값을 객체 결과로 취급한 오류를 수정하고 만료된 실제 Wiki 검색의 회귀 테스트를 추가했다.
- 중간 실행에서 java-resources-en이 기존 성공에서 실패로 바뀌었다. Markdown 부분 코드 표기가 compound identifier를 끊는 원인을 수정했다. 테스트는 별도의 two-phase-commit 표현을 사용하며 특정 정답 파일/문항 예외 처리를 추가하지 않았다.
- 최종 Airgap stdio의 문항별 Hit@5 하락: 없음 (고정 24문항 내 비교).
- 최종 클라이언트 MCP의 문항별 Hit@5 하락: 없음 (고정 24문항 내 비교).
- 최종 클라이언트 RAG의 문항별 Hit@5 하락: 없음 (고정 24문항 내 비교).
- 잘 나온 중간 실행을 최종 값으로 선택하지 않았다. 마지막 코드 상태의 마지막 순차 실행을 위 표에 사용했다. 정답/가중치/합격 gate를 점수에 맞춰 바꾸지 않았다.

## 보존 위치와 재현

원시 자료는 사용자 Wiki 본문을 포함할 수 있어 git 제외 경로에 보존한다. SHA-256 목록과 구현 단계별 hash도 같은 폴더에 있다. 변경 전 local_client revision은 c2494f98a615b220b64051841ab786756791462b, Airgap revision은 b8d1cd9ae36b2d13f27ba420e142e90e9568603a다.

- Airgap stdio: [변경 전](../output/search-ab-20260905/before/benchmark-airgap-installed-baseline.json) / [최종](../output/search-ab-20260905/after/airgap-final.json)
- 클라이언트 MCP: [변경 전](../output/search-ab-20260905/before/benchmark-mcp-client-baseline.json) / [최종](../output/search-ab-20260905/after/mcp-final.json)
- 클라이언트 RAG: [변경 전](../output/search-ab-20260905/before/benchmark-rag-client-baseline.json) / [최종](../output/search-ab-20260905/after/rag-final.json)
- 추가 전이 8문항 / stdio: [변경 전](../output/search-ab-20260905/before/airgap-transfer.json) / [최종](../output/search-ab-20260905/after/transfer-final.json)

초기 및 중간 결과 airgap-source.json, airgap-source-final.json, mcp-client.json, rag-client.json, rag-client-final.json, airgap-transfer.json도 after 폴더에 남겨 두었다.

```powershell
python -X utf8 -B D:/study/private-agent-airgap-mcp/tests/benchmark_fast_search.py --output output/airgap-rerun.json
node build/scripts/run-electron-node.js build/scripts/benchmark-wiki-search-runtime.js --data-root node_modules/electron/dist/data --cases D:/study/private-agent-airgap-mcp/tests/fixtures/coding-search-cases.json --mode mcp --mcp-package-root D:/study/private-agent-airgap-mcp --output output/mcp-rerun.json
node build/scripts/run-electron-node.js build/scripts/benchmark-wiki-search-runtime.js --data-root node_modules/electron/dist/data --cases D:/study/private-agent-airgap-mcp/tests/fixtures/coding-search-cases.json --mode rag --mcp-package-root D:/study/private-agent-airgap-mcp --output output/rag-rerun.json
```

구현 검증: TypeScript build:node, smoke-search-benchmark, smoke-config, smoke-search-deadline, smoke-mcp-rag, smoke-wiki-rag-worker, smoke-agentic-rag, smoke-embedding-host-rpc 통과. Airgap 전체 unittest 121개 통과, 최종 발췌 수정 뒤 관련 7개 재통과. embedding host 스모크에는 비동기 종료 중 조기 exit를 막는 keep-alive를 넣어 완료 JSON까지 확인했다.

## 남은 작업

[todo.md](../todo.md)의 미완료 항목을 유지한다. 대상 Java/C/C++ 프로젝트의 버전·명령이 정해지면 누락 문서와 실제 빌드/정적 분석 검증을 추가한다. 현재는 검색 품질 실패가 남아 있어 대량 자료 보강이나 새 모델 도입의 근거가 되지 않는다. HTTP/UI 및 외부 worker 전달까지의 실제 지연, 동시 LLM/색인 부하, GPU 포함 전체 자원 검증도 남아 있다.
