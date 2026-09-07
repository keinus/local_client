# 코딩 문서 보강 및 검증 — 2026-09-06

Java 21, C/C++, MISRA C/C++, Python 문서를 개발 MCP 소스에 보강했다. 추가 Markdown은 **1,044개**, 라이선스 파일까지 포함한 문서 디렉터리는 **약 10.2 MiB**다. 기존 corpus 약 288 MiB 대비 약 3.5%이며, 입력/출력 해시 manifest의 디스크 사용량은 별도다. 문서 개수를 검색 품질 향상으로 해석하지 않는다.

실제 앱의 별도 설치 MCP 패키지는 수정하지 않았다. 아래 실행은 `D:/study/private-agent-airgap-mcp`를 소스 경로로 지정했다.

## 추가한 자료

| 문서군 | 추가 Markdown | 내용과 판본 |
| --- | ---: | --- |
| Java SE21 | 22 | 전체 JLS 19개 장, 색인·서문·출처. 기본 언어 사양을 21로 변경하고 기존 26 파일 보존 |
| javac 21 | 2 | 컴파일 옵션, `--release`, preview, `-Xlint`, annotation processor 매뉴얼과 출처 |
| Python 3.13.15 | 377 | reference 11, tutorial 17, howto 28, 3.13 변경 사항 1, stdlib 319, 출처 1 |
| Clang 21.1.8 | 255 | 컴파일러/정적 분석/sanitizer 및 clang-tidy 매뉴얼 15, 검사 문서 239, 출처 1 |
| MISRA CodeQL | 385 | C 규칙군 207, C++ 규칙군 175의 검사 설명, 사용자 매뉴얼·재분류 문서·출처 |
| MISRA Cppcheck | 3 | 전체 공개 매뉴얼, addon 사용법, 출처 |

clang-tidy는 bugprone 91, CERT 41, cppcoreguidelines 41, concurrency 2, modernize 44, performance 20개 **문서군 전체**를 선택했다. 기존 cppreference/API 수천 개를 중복 수집하지 않았다. 새로운 분석기, 모델, DB, 상주 서비스는 설치하지 않았다.

MISRA 추가 자료는 공개 검사 구현의 설명·지원 정보·사용법이다. 정식 MISRA 규칙 전문이나 전체 준수 검증을 제공하지 않는다. 기존 C headline 175+46=221, C++ 메타데이터 179개와 프로젝트 운영 문서는 그대로다. 새 C 검사 설명은 구현의 C:2012 태그를 따르며 C:2025 전문으로 표시하지 않는다.

## 출처와 재현

- Java: [Oracle JLS SE21](https://docs.oracle.com/javase/specs/jls/se21/html/index.html), [javac 21](https://docs.oracle.com/en/java/javase/21/docs/specs/man/javac.html). 실제 판본의 이용 조건·저작권을 기록했다. SE21 사양은 로컬 내부 이용 범위이며 재배포 권한이 추가되는 것은 아니다.
- Python: [CPython 3.13.15 고정 소스](https://github.com/python/cpython/tree/4061bc4c35f7c26f25264666d4ba083b93d2f6f9/Doc), PSF 문서 라이선스.
- Clang: [LLVM 21.1.8 고정 소스](https://github.com/llvm/llvm-project/tree/2078da43e25a4623cab2d0d60decddf709aaea28), Apache-2.0 WITH LLVM-exception.
- MISRA 도구 자료: [CodeQL 고정 소스](https://github.com/github/codeql-coding-standards/tree/81c8723428542ffd449251e93dbd79336b3293e8), MIT; [Cppcheck 고정 소스](https://github.com/danmar/cppcheck/tree/4e62f0cca7ab881cc9d21c99d313812a37a81ac7), GPL-3.0-or-later.

MCP 저장소의 `scripts/supplement_coding_docs.py`와 `scripts/coding-doc-sources-20260906.json`으로 재현한다. 원문·포함 예제 등 1,176개 입력의 SHA-256을 고정했다. 생성 파일의 해시는 `private_mcp/airgap_docs/seed/sources/coding-supplement-manifest.json`에 있다. 변환기는 기존 RST 변환을 재사용하며 로컬 include 예제, 버전 주석, 코드 들여쓰기를 보존한다. HTML navigation과 숨겨진 Sphinx 테스트 준비 코드는 제거한다. 원본 사이트의 전체 렌더링·이미지·교차 링크를 재현하는 도구는 아니다.

수집은 개발 시 4개 worker, 원문 파일당 4 MiB 한도로 실행한다. 검색 중 다운로드하거나 manifest 전체를 읽는 코드는 추가하지 않았다. 검색 알고리즘·시간 예산·후보/읽기 상한은 이번 작업에서 그대로다.

## 검색 연결

- 기본 Java는 `/languages/java`의 SE21과 기존 `/stdlib/java`의 JDK21. `Java 26` 또는 `Java SE 26`은 `/languages/java-se26`을 선택한다.
- `Python 3.13`은 별도 language/stdlib 3.13.15 두 항목을 선택한다. 버전 없는 Python은 기존 3.14를 유지한다.
- `clang-tidy bugprone-use-after-move`, `clang static analyzer` 등 도구명이 있는 질의로 Clang 문서 범위를 선택한다.
- 기본 MISRA 규칙 검색은 기존 20개 문서 범위다. 새 CodeQL/Cppcheck 자료는 **기존 MISRA 디렉터리의 형제 디렉터리**에 두었다. 검색기가 static root를 재귀 탐색하므로, glob 메타데이터만으로는 새 하위 폴더를 제외할 수 없다는 점을 실제 파일 범위 검사로 확인했다.

## 검증 결과와 한계

전체 unittest **140개 통과**. 원문/생성물 해시, 변환된 예제·버전 주석, 판본 분리, 실제 검색 디렉터리 경계, 기존 MISRA 규칙 개수를 검사했다. 새 카탈로그에 맞춰 라우팅 테스트의 기대 ID/범위만 변경했으며 벤치 fixture와 판정기는 유지했다.

기존 고정 문항을 추가 전후 각각 3회 반복했다. 각 warm 표본은 24문항 × 3 = 72개이며, 독립된 72개 문제가 아니다. OS 디스크 캐시를 비우지 않았고 실제 LLM/색인 부하는 생성하지 않았다.

| 측정 | 추가 전 | 추가 후 최종 |
| --- | ---: | ---: |
| 언어 확대 MCP warm p95 / max | 138.9 / 152.7ms | 140.0 / 148.8ms |
| 언어 확대 RAG warm p95 / max | 182.9 / 187.9ms | 181.8 / 197.9ms |
| 언어 확대 MCP / RAG Hit@5 | 83.3% / 83.3% | 66.7% / 66.7% |
| 기존 Java/C++/MISRA MCP Hit@5 | 91.7% | 75.0% |
| 기존 Java/C++/MISRA MCP p95 / 부분 결과율 | 182.5ms / 0% | 193.7ms / 8.3% |
| RAG 첫 요청 | 1914.3ms, error·partial | 1866.5ms, partial |

warm 시간은 모두 2초 미만이지만, **모든 고정 벤치 실행은 종합 품질 gate 실패(exit 1)**다. 첫 RAG 요청도 완전한 성공으로 계산하지 않는다.

점수 하락을 다음과 같이 구분한다.

1. 확대 평가의 Python 4문항은 3.13을 물으면서 gold에는 기존 3.14 파일 경로가 들어 있다. 새 응답은 3.13.15 경로를 반환한다. Java 2문항도 기존 SE26 경로를 요구한다. 별도 실제 MCP 응답 진단에서 새 판본의 **단일 조각**이 기존 본문 정규식을 충족하는 것을 확인했지만, 이를 보정 점수로 발표하거나 gold를 수정하지 않았다. 이 진단은 의미적 정답 판정이나 독립 평가가 아니다.
2. MISRA CodeQL 일반 질의 2개는 새 검사 메타데이터 쪽으로 라우팅되어 기존 검증 지침이 검색 대상에서 빠진다. 후보 7→256개, 실제 읽기 7→64개로 늘면서 두 질의 모두 partial이 됐다. 한국어 상위 5개에는 무관한 개별 규칙 설명이 올라오는 **검색 관련성 회귀**가 있다. 영어 상위 결과의 반복된 공통 주의문에는 검사 메타데이터가 실제 실행·준수의 증거가 아니라는 내용이 남아 있다. 따라서 영어의 고정 경로 벤치 실패를 의미적 답변 근거의 완전한 소실로 단정하지 않는다. 기존 지침 제외, 중복된 주의문 위주 결과, 부분 결과 증가는 별도로 남은 문제다. 단계별 원인과 임시 조건 변경 실험은 [원인 분석](misra-search-root-cause-20260906.md)에 기록했다.

추가 문서에 대한 실제 stdio MCP 15개 확인 질의의 max는 1701.5ms였다. Clang `C17 clang strict aliasing`은 시간 초과·빈 결과, MISRA C++ CodeQL 규칙 질의 하나는 빈 결과였다. Java sealed 질의도 partial이었다. `concurrent.futures` 질의가 패키지 개요를 우선 반환하는 한계도 관찰했다. 통합 확인 사례이며 정답률을 계산하지 않았다.

넓은 `Python tutorial` 검색은 초기 검사에서 시간 초과가 있었고, 이전/현재 카탈로그를 교대로 재확인했을 때 모두 약 240ms 및 같은 읽기 상한의 partial을 반환했다. 처음 실패한 로그를 삭제하지 않았다.

언어 확대 실행의 MCP 단일 프로세스 peak RSS는 약 **32.3→32.6 MiB**, RAG Node/Electron 프로세스 peak RSS는 **321.0→325.7 MiB**였다. 이 수치는 MCP·ripgrep·임베딩 자식 프로세스와 GPU를 합친 전체 자원이 아니다. 작은 차이를 정밀한 메모리 개선/악화로 해석하지 않는다.

## 저장한 결과

`D:/study/local_client/output/corpus-supplement-20260906/`에 다음을 보존했다.

- `before/`: 이전 카탈로그, MCP v1/v2 및 RAG v2 결과.
- `after/*-final.json`: 최종 비교 3개. 같은 디렉터리의 앞선 실행도 보존.
- `documentation-probes.json`: 추가 문서 확인 질의의 전체 MCP 응답.
- `version-drift-diagnosis.json`: 정답 경로와 실제 판본·본문 조건 차이 진단. 점수 보정용이 아님.
- `run-manifest.json`: fixture/판정기/검색 알고리즘 불변 확인 및 최종 파일 해시.

수집 캐시와 최초 실패를 포함한 테스트 로그는 MCP 저장소의 `output/corpus-supplement-20260906/`에 있다. 기존 `output/search-ab-20260905/`, `output/search-languages-20260905/` 결과는 수정하지 않았다.
