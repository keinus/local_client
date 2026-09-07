# MISRA / CodeQL 검색 수정 및 검증 — 2026-09-07

규칙 번호 파서, 도구명 처리, 검색 범위별 후보 배분, 생성된 안내문·메타데이터의 점수와 중복 처리를 수정했다. 기존 MISRA 영어 검증 문항의 구체적 근거가 회복됐고, 3단 규칙 및 검사기 ID 조회가 정상 문서를 반환한다. **한국어 검증 문항의 정확한 절 선택과 넓은 질의의 부분 결과는 남았다. 모든 고정 벤치의 종합 품질 gate는 여전히 실패한다.**

구현은 `D:/study/private-agent-airgap-mcp`의 개발 소스다. 앱의 별도 설치 MCP 패키지를 교체하지 않았다. 앱 검증에는 `--mcp-package-root D:/study/private-agent-airgap-mcp`를 명시했다. 앱 런타임 TypeScript, 벤치 문항·판정기·품질 기준은 이번 작업에서 변경하지 않았다.

## 구현

1. **규칙 식별자 전체 일치.** [search_text.py](D:/study/private-agent-airgap-mcp/private_mcp/airgap_docs/search_text.py)의 `rule_reference` / `rule_pattern`이 두 단계·세 단계 숫자와 canonical/인쇄 표기를 처리한다. `Rule 8.2.4`를 `RULE-8-2`로 자르지 않으며 `8.2.40`이나 뒤에 번호가 더 붙은 표기는 동일 규칙으로 인정하지 않는다. 후보 검색·최종 필터·표 행 발췌에서 같은 경계를 사용한다.
2. **도구명과 코드 식별자 구분.** 카탈로그 `routing_terms`에 CodeQL/Cppcheck/Clang/javac를 명시했다. 도구명은 라이브러리·scope 선택에 사용하고, 다른 내용 검색어가 있으면 API anchor나 본문 점수의 중심으로 사용하지 않는다. 도구명만 있는 질의와 `cpp/misra/...` 검사기 ID도 처리한다. 이름 목록은 카탈로그 메타데이터이며 정답 문구·파일 매핑이 아니다.
3. **지침 범위와 후보 배분.** 도구 라이브러리의 일반 설명 질의에서는 기존 `parent_scope_id`의 지침 범위를 빈 두 번째 target에 포함한다. 규칙/API 식별자가 있으면 좁은 조회를 유지한다. 동일 라이브러리의 두 scope도 별도 검색하여 첫 범위가 모든 후보 슬롯을 차지하지 못하게 하고, 본문은 범위를 교대로 읽는다. 후보 정렬에서 공통 검색 루트를, 절 점수에서 `sources/<corpus>/`를 제외한다. 하위 namespace/분류 경로는 유지한다.
4. **원문 설명과 생성된 필드 구분.** [수집 스크립트](D:/study/private-agent-airgap-mcp/scripts/supplement_coding_docs.py)는 공통 주의문과 메타데이터에 HTML 주석 표시를 붙인다. 원문 설명이 일치하면 메타데이터 단어로 그 점수를 부풀리지 않는다. 메타데이터만 일치하는 조회와 공통 주의문은 최대 40점으로 유지하여 식별자·지원 정보 조회를 보존한다. 반복된 표시 안내문은 한 번만 반환한다. 그 외에는 같은 라이브러리·판본에서 제목·코드를 포함한 전체 내용이 같은 경우만 중복으로 처리한다.

이 처리는 문서의 의미를 이해하는 분류기나 분석기 실행 기능이 아니다. 자연어만으로 상세 규칙을 찾는 경우도 메타데이터 범위를 검색할 수 있다. 사용자 매뉴얼·규칙 설명·지원 태그의 내용을 삭제하지 않았다. 생성한 382개 규칙 문서에서 표시 주석을 제거하면 변경 전 파일 해시와 모두 일치한다. 나머지 수집 출력의 파일 해시는 동일하다. 입력 원문의 고정 해시도 유지했다. 추가된 주석은 총 49,360 bytes다.

상한은 그대로다: target 최대 2개, 파일명 선검색 최대 2회와 scoped 검색 최대 2회, 후보 256개, 본문 64개, 문서당 4MiB·총 24MiB, MCP 내부 1,700ms, 앱 1,900ms. 후보 제한에 걸리면 계속 partial로 기록한다. 새 모델·DB·상주 프로세스·전체 색인은 추가하지 않았다.

## 고정 벤치 결과

수정 전 소스를 보존한 뒤 새 baseline을 측정했다. 각 평가셋은 24문항 × warm 3회 = 72표본이다. 독립된 72문항이 아니다. MCP의 프로세스 첫 요청은 별도 1회이며 OS 디스크 캐시는 비우지 않았다. 벤치·빌드·스모크를 동시에 실행하지 않았다.

| 측정 | 수정 전 | 최종 수정 후 |
| --- | ---: | ---: |
| 기존 평가 MCP Hit@5 | 75.0% | 79.2% |
| 기존 평가 MCP MRR@5 | 0.7014 | 0.7431 |
| 기존 평가 MCP p95 / max | 203.1 / 221.3ms | 191.1 / 205.8ms |
| 기존 평가 MCP 부분 결과율 | 8.3% | 8.3% |
| 기존 평가 MCP 완전하고 유용한 2초 응답률 | 75.0% | 75.0% |
| 다국어 MCP Hit@5 / MRR@5 | 66.7% / 0.5486 | 66.7% / 0.5486 |
| 다국어 MCP p95 / max | 159.5 / 172.5ms | 159.3 / 173.6ms |
| 다국어 RAG Hit@5 / MRR@5 | 66.7% / 0.4681 | 66.7% / 0.4681 |
| 다국어 RAG p95 / max | 189.4 / 237.0ms | 422.2 / 491.2ms |

기존 MCP 평가에서 달라진 품질 판정은 MISRA 영어 검증 1문항뿐이다. 기존 지침의 `metadata`와 `not proof`를 포함한 절이 1위로 회복됐다. 다국어 MCP/RAG의 **문항별** Hit@1/5·MRR·근거 recall은 수정 전과 동일하다. 중간 구현에서 C# 한 문항의 정답이 2위→3위로 밀린 결과도 보존했다. 공통 루트만 제외하고 내부 분류 경로를 보존한 최종 구현에서 회복됐다.

최종 RAG 기존 평가도 따로 실행했다. Hit@5 79.2%, p95 218.3ms, max 261.0ms다. MISRA 영어 근거가 최종 문맥에서도 1위에 남는다. 한국어 문항은 정답 경로의 다른 절과 관련 지침들이 반환되지만, 고정한 본문 조건을 충족하는 절이 상위 5개에 없으므로 실패다. 영어 문항도 partial이어서 완전한 성공으로 승격하지 않는다. 해당 RAG v1의 이번 수정 전 실행은 없으므로 RAG v1 개선율은 계산하지 않는다.

표의 warm 검색은 2초를 넘지 않았고 오류·timeout도 없었다. 그러나 첫 다국어 RAG 요청은 수정 전 1,903.5ms의 error·partial, 수정 후 1,879.9ms의 partial이었다. 첫 요청의 완전한 성공이나 제품 전체의 2초 달성을 선언하지 않는다.

이번 최종 RAG v2 실행의 지연 증가는 기록상 **Wiki 임베딩 단계**에서 나타났다. 임베딩 p95는 67.7→309.9ms이고, MCP 검색 단계 p95는 184→178ms였다. 가장 느린 491.2ms 요청에서 Wiki 전체 검색은 약 484.9ms, MCP 검색은 54ms였다. 이 자료만으로 임베딩 변동의 시스템 원인을 확정하지 않는다. 빠른 중간 결과로 최종 수치를 대체하지 않았으며 `latency-diagnosis.json`에 단계별 기록을 보존했다.

서버 단일 프로세스 peak RSS는 다국어 MCP 실행에서 약 32.8→32.0MiB, RAG Node/Electron 프로세스 peak RSS는 약 325.2→315.6MiB였다. 자식 프로세스·GPU 합계가 아니며 작은 실행 차이를 메모리 개선으로 주장하지 않는다. 실제 로컬 LLM 실행 중·색인 중의 통제된 부하는 측정하지 않았다.

## 검증과 남은 문제

- 전체 MCP unittest **149개 통과**. 합성 문서군에서 후보 독점, 정확한 규칙 경계, 도구명/API 구분, 생성 안내와 원문 경고의 구별, 다른 API 보존을 검사했다.
- 앱 `build:node` 및 search-benchmark, search-deadline, mcp-rag, wiki-rag-worker, agentic-rag, embedding-host-rpc 스모크가 모두 통과했다. 빌드는 한 번 수행하고 생성된 스모크 스크립트를 순차 실행했다.
- 구현 전에 고정한 통합 확인 질의 19개와 전체 MCP 응답을 보존했다. `6.9.2`, 다른 3단 규칙 `8.2.4`의 한영 표기, C 규칙·Directive, 검사기 ID를 확인했다. 존재하지 않는 `8.2.400`은 다른 규칙으로 대체하지 않고 빈 결과를 반환한다. 이 19개는 독립 holdout이나 정확도 벤치로 주장하지 않는다.
- 초기 두 전체 테스트 실행에서 넓은 `Python tutorial`이 시간 초과했다. 후속 전후 코드 교대 진단에서는 양쪽 모두 약 248~727ms의 부분 결과를 반환했고, 최종 전체 테스트는 통과했다. 초기 실패 로그는 남겼으며 재현 성공을 모든 cold 요청의 안정성으로 해석하지 않는다.
- 한국어 복합 용어의 의미 보존, 정확한 절 선택, 넓은 범위의 부분 결과, Python `concurrent.futures`의 개요 우선 반환은 남은 문제다. 이번 작업에서 한국어 번역 사전이나 복합 용어 가중치를 추가하지 않았다.
- 기존 Java/Python 판본과 gold 경로 차이는 그대로 유지한다. 이전 판본 경로를 새 경로로 바꿔 점수를 올리지 않았다. 문서 회수 점수는 생성 코드의 정확도나 정적분석 탐지 성능이 아니다.

## 재현 및 보존

원시 결과는 [output/misra-search-fix-20260907](D:/study/local_client/output/misra-search-fix-20260907/run-manifest.json)에 있다. `before/`에는 소스·벤치·프로브를, `after/*-final.json`에는 최종 결과를, `final-source/`에는 최종 소스를 보존했다. 중간 결과와 실패 로그도 유지한다. `comparison.json`은 문항별 변경, `run-manifest.json`은 평가셋·판정기·검색 상한·원문·Wiki generation 불변 확인과 산출물 해시를 담는다.

```powershell
# D:/study/private-agent-airgap-mcp
python -X utf8 -B -m unittest discover -s tests -p 'test_*.py'
python -X utf8 -B tests/benchmark_fast_search.py --warm-runs 3 --cold-runs 1 --output output/recheck-v1.json
python -X utf8 -B tests/benchmark_fast_search.py --cases tests/fixtures/coding-languages-v2.json --warm-runs 3 --cold-runs 1 --output output/recheck-v2.json

# D:/study/local_client — 위 실행이 끝난 다음 수행
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/benchmark-wiki-search-runtime.js --data-root node_modules/electron/dist/data --cases D:/study/private-agent-airgap-mcp/tests/fixtures/coding-languages-v2.json --mode rag --mcp-package-root D:/study/private-agent-airgap-mcp --warm-runs 3 --output output/recheck-rag-v2.json
```
