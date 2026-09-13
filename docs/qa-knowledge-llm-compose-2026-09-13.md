# LLM 문서 구성 구현과 실제 PDF 재시험

2026-09-13 · Personal Archive 0.6.43 · 설정된 실제 모델 `qwen3.8-27b@q4_k_s`

**LLM이 Wiki 구성과 본문을 결정하는 경로를 구현했고, 두 PDF의 추출·생성·UI 저장·즉시 검색까지 실행했다. 과도한 분할과 잡음은 크게 줄었지만, 원문 누락과 잘못된 설명이 남아 무검토 RAG 사용 품질은 통과로 판정하지 않는다.**

후속 [품질 원인 감사](D:/study/local_client/docs/qa-knowledge-composition-audit-2026-09-13.md)에서 Epic enum 예제와 포프 Rule 57은 최초 작성본에 존재했으나 재검토가 삭제했다는 점을 확인했다. 이 보고서의 최종 생성물 판정은 유지하며, 원인과 대조 실험은 후속 보고서를 참고한다.

## 변경한 동작

- LLM 분석용 입력 구간과 저장되는 Wiki 경계를 분리했다. LLM이 전체 구성, 제목, 요약, 근거 범위, 제외 이유를 결정한다. 문서 수나 Wiki 목표 토큰 수를 지정하지 않는다.
- 전체 계획 재검토와 실제 원문을 이용한 경계 검토를 수행한다. 각 Wiki의 내부 목차도 LLM이 결정하며, 내부 작성 구간을 별도 Wiki로 저장하지 않는다.
- 본문 작성 후 LLM이 원문 근거와 문제점을 먼저 기록하고 수정 본문을 반환한다. 코드에서는 응답 형식, 출처 범위의 중복·누락, 요청 한도와 이미지 참조를 검증한다. 실패를 기계적 분할 성공으로 바꾸지 않는다.
- PDF의 표시용 Markdown 이스케이프를 모델 입력에서 정확히 되돌린다. 원본 PDF와 저장된 Source는 보존한다. native text와 중복되는 페이지 이미지를 모델이 다시 판독하지 않도록 선택 절차를 적용했다.
- 실제 LM Studio 시험에서 확인한 JSON 형식 오류와 추론 출력 한도 소진을 수정했다. 단계별 JSON Schema, 요청별 직접 응답 모드, 호환 재시도 및 체크포인트 재개를 적용했다.
- 검토 UI에 Wiki 목록, 연결된 원문, 구성 이유, 불확실한 내용과 제외 범위를 표시한다. 좁은 화면에서는 원문/Wiki 전환과 목록을 제공한다. 시험 중 발견한 긴 제목 잘림도 수정했다.
- 별도 프로세스의 LanceDB 인덱스 갱신을 기존 연결에서 읽도록 수정했다. 이전 시험에서 필요했던 앱 재시작 없이 저장 직후 검색된다.

[구현 설계](D:/study/local_client/docs/knowledge-llm-composition.md)

## 실제 실행 범위

시험 경로는 **Electron UI → preload/IPC → import worker → 프로젝트 PDF 파서 → 프로젝트 LLM 구성·작성·대조 → UI 확인·저장 → wikiSearch**다. 외부 파서나 대체 LLM 응답으로 생성물을 만들지 않았다. 원본 PDF 렌더링 이미지는 독립적인 육안 대조에만 사용했다.

원본은 사용자가 지정한 `D:/study`의 두 PDF다. PDF 전체 페이지 수와 원본 SHA-256 일치를 확인했다. 생성물은 수작업으로 고치지 않고 별도 테스트 KB에 그대로 저장했다.

- 실제 시험 KB: `C:/Users/keinu/AppData/Local/Temp/knowledge-real-pdf-KMqKQl/data`
- 실행 산출물: `D:/study/local_client/output/knowledge-llm-compose-20260913-final`
- 사용자의 기존 KB에는 시험 문서를 추가하지 않았다.
- 실행 도중 수정과 체크포인트 재개가 있었다. 최종 초안의 `calls`는 마지막 재개 호출의 값이며 전체 생성 비용이나 최초 실행 속도로 해석하면 안 된다. 최종 결과는 프로젝트가 생성·검토하고 재개한 실제 결과다.

## 분할·파싱·저장 결과

| 항목 | 포프 C++ 표준 | Epic C++ 표준 |
| --- | ---: | ---: |
| PDF 페이지 | 14 | 28 |
| 추출 문자 | 17,313 | 53,699 |
| 이전 생성 Wiki | 28 | 35 |
| 이번 생성 Wiki | **8** | **10** |
| 이번 생성 본문 문자 합계¹ | 16,051 | 51,114 |
| Wiki 최소 / 최대 문자 | 219 / 4,463 | 782 / 9,383 |
| 고유 제목 | 8 / 8 | 10 / 10 |
| 코드 블록 | 43 | 54 |
| 생성 본문 NUL / 답글 UI / Copy full snippet | 0 / 0 / 0 | 0 / 0 / 0 |
| 생성 본문의 페이지 이미지 | 0 | 0 |
| Source 블록 | 777 | 1,065 |
| Wiki 근거로 배정 / 명시적 제외 | 756 / 21 | 1,065 / 0 |
| UI 저장 | 8 / 8 | 10 / 10 |

¹ Wiki 사이의 구분 줄바꿈을 포함한 측정값이다. 블록 배정은 출처 추적의 완전성이지 생성 내용의 의미적 완전성을 뜻하지 않는다.

두 문서 모두 저장된 Wiki 본문이 생성 초안과 정확히 같았고, 저장된 Source가 최초 추출 본문과 정확히 같았다. PDF native text에는 줄바꿈·일부 누락 글리프가 남아 있으며, 문자 단위의 완벽한 파싱을 주장하지 않는다.

생성물 전체: [포프 Wiki 8개](D:/study/local_client/output/knowledge-llm-compose-20260913-final/pope-wiki-index.md), [Epic Wiki 10개](D:/study/local_client/output/knowledge-llm-compose-20260913-final/epic-wiki-index.md), [측정값](D:/study/local_client/output/knowledge-llm-compose-20260913-final/quality-metrics.json)

## 내용 품질 검토

18개 생성 Wiki를 모두 읽고 프로젝트가 추출한 원문과 대조했다. public/private 명명, fallthrough 예외, U/A/F 접두사, 표준 라이브러리 제약, const 반환형, 람다, enum, UObject 전달, 플랫폼 코드의 규칙·예외·예제를 집중적으로 확인했다. 원본 PDF 페이지 이미지도 함께 확인했다. 프로젝트 내부 LLM 검토와 이 사후 검토는 별개다.

좋아진 점:

- 일반 제목과 짧은 원문 조각 대신 주제가 있는 제목과 본문을 생성한다. 중복 페이지 이미지, 광고 구간, 답글 버튼, Copy full snippet 같은 UI 잡음이 크게 줄었다.
- 포프의 public/private 이름 차이와 fallthrough 규칙·예외·전체 예제가 보존됐다. 작성자의 유용한 Q&A는 출처를 구분해 남았다.
- Epic의 `UPrimitiveComponent`가 정확히 보존됐다. U/A/F 접두사 표, const 반환 금지 이유와 포인터·참조 예외, UObject 포인터 규칙과 AActor 예제가 함께 보존됐다.

남은 주요 실패:

| 생성물 | 확인한 문제 | 판정 |
| --- | --- | --- |
| Epic Wiki 6 | 페이지 16–17에 걸친 `EFlags` 예제에서 닫는 `};`와 `ENUM_CLASS_FLAGS(EFlags)` 호출이 빠졌다. 해당 원문 블록은 실제로 추출·배정돼 있다. | 생성 누락, 중요 |
| Epic Wiki 6 요약 | `enum class`가 `UENUMs`를 대체한다고 잘못 요약했다. 원문은 일반 enum과 UENUM 모두에서 구식 namespaced enum 표기를 대체한다는 뜻이다. 본문의 UENUM 예제는 유지됐다. | 근거 없는 의미 변경 |
| Epic Wiki 2 | Unreal Header Tool이 대부분의 경우 올바른 접두사를 요구한다는 문장이 빠졌다. | 생성 누락 |
| Epic Wiki 5–6 | 람다의 명시적 반환형 규칙이 람다 문서에서 떨어져 enum 문서의 첫 절이 됐다. | LLM 경계 판단 실패 |
| 포프 Wiki 4 | Rule 57의 다음 줄인 `이름을 사용한다.`를 누락하고 원문이 잘렸다는 잘못된 불확실성 설명을 붙였다. | 생성 누락·잘못된 설명 |
| 포프 Wiki 3 | 두 줄에 걸친 완전한 include 규칙에 원문이 불완전하다는 불필요한 설명을 추가했다. | 근거 없는 추가 |
| 포프 Wiki 4 | 필요하면 허용되는 `uint8_t` enum 예제를 조건 없이 위반으로 표현했다. | 조건 왜곡 |
| 포프 Wiki 8 | 포인터 공백 표기 설명 일부가 예제와 어긋나고, 과거 댓글 규칙 번호·레이아웃 수정 대화가 일부 남았다. | 설명·잡음 문제 |

이외에 제목의 규칙 번호가 경계 수정 전 상태로 남거나, 219자짜리 Wiki를 따로 만드는 사례가 있었다. Epic 플랫폼 Wiki에는 파서가 만든 페이지 그림 캡션을 원문 그림 참조처럼 소개하는 불필요한 문장이 추가됐다. 전체 상세 근거는 [내용 검토 기록](D:/study/local_client/output/knowledge-llm-compose-20260913-final/manual-quality-review.json)에 있다.

**LLM에 구성과 검토를 맡기는 구현은 작동하지만, 같은 모델의 재검토만으로 누락·의미 변경이 해결되지는 않았다.** 코드의 출처 범위 검사를 통과해도 본문에서 정보가 빠질 수 있다. 따라서 현재 결과는 검토 가능한 Wiki 초안이며 자동 저장·무검토 활용 품질을 보증하지 않는다.

## 저장 직후 RAG 검색

같은 Electron 프로세스에서 18개 Wiki를 저장한 뒤 `includeRaw:false`, `limit:5`로 검색했다. 11개 고유 검색어와 3개 반복 검색 모두 결과가 존재했다. 저장 후 `searchPending=0`, `searchFailed=0`, Wiki 18개 vector 동기화 상태를 확인했다. 전체 통계의 vector pending 3개는 남아 있어 전체 시스템 문서까지 모두 vector 동기화됐다고 표현하지 않는다.

내용 질문 10개 중 상위 5개 검색 문맥에 필요한 근거가 있는 것은 **9개**, 실패는 **1개**였다. 이 점수는 검색 근거 존재 여부다. 최종 답변 LLM을 호출하는 RAG 질의응답 시험은 수행하지 않았다.

| 검색 질문·주제 | 이전 재시작 후 | 이번 저장 직후 | 관련 근거 순위 |
| --- | --- | --- | ---: |
| 포프 public/private + Pascal/camel | 실패 | 통과 | 1 |
| Epic U/A/F 접두사 | 부분 | 통과 | 1 |
| 영어 const 반환과 move | 통과 | 통과 | 1 |
| 영어 UObject 포인터/참조 | 통과 | 통과 | 4 |
| PLATFORM_USE_PTHREADS | 통과 | 통과 | 1 |
| 표준 라이브러리 atomic | 통과 | 통과 | 1 |
| strongly typed enum | 통과 | 근거 검색 통과² | 1 |
| 한국어 포프 메서드 명명 질문 | 통과 | 통과 | 1 |
| 한국어 Unreal UObject 전달 질문 | 실패 | 통과, 순위 낮음 | 5 |
| 한국어 Unreal const 반환 이유·예외 | 통과 | **실패** | 없음 |

² enum 검색 문맥에는 위에서 확인한 손상된 예제와 잘못된 요약도 포함된다. 근거 검색 통과를 내용 정확성 통과로 보지 않는다.

한국어 Unreal const 질문은 상위 5개가 모두 포프 문서였다. 한국어 UObject 질문도 1–4위는 포프이고 5위에서 올바른 Unreal 규칙을 얻는다. 문서가 적절히 생성된 경우에도 언어·출처를 구분하는 검색 품질 문제가 남는다. 이전 대비 전체 근거 검색은 개선됐지만 개별 회귀도 확인했다.

POCU·답글·Disqus 잡음 검색에서는 이전 광고·댓글 UI 문맥을 되찾지 않았다. 다만 관련 없는 결과는 반환하므로 검색의 무응답 판단 기능까지 통과한 것은 아니다. 세 가지 반복 검색은 최초 판정과 같았다.

[검색 원본 결과](D:/study/local_client/output/knowledge-llm-compose-20260913-final/search-results.json) · [질문별 판정](D:/study/local_client/output/knowledge-llm-compose-20260913-final/retrieval-review.json)

## 화면 검토

실제 저장 과정에서 데스크톱 1488×1058과 좁은 화면 390×844를 캡처했다. Wiki 선택과 원문 연결, 목록 이동, 확인 후 저장, 저장된 Wiki 열기를 실행했다. 긴 제목 수정 후에는 실제 생성 초안을 별도 KB 복제본에서 검토 상태로 재현해 화면만 다시 확인했다. 이 UI 재검사는 추가 LLM 생성이나 저장 시험이 아니며 최종 저장 결과는 변경하지 않았다.

[데스크톱 원문/Wiki 비교](D:/study/local_client/output/knowledge-llm-compose-20260913-final/ui-recheck/epic-review-009.png) · [좁은 화면](D:/study/local_client/output/knowledge-llm-compose-20260913-final/ui-recheck/epic-review-mobile.png) · [목록](D:/study/local_client/output/knowledge-llm-compose-20260913-final/ui-recheck/epic-review-mobile-list.png) · [저장된 Wiki](D:/study/local_client/output/knowledge-llm-compose-20260913-final/epic-reader.png)

## 회귀 검증과 재현

Node/renderer 빌드, `smoke-knowledge-auto-wiki` 및 LLM 구성 회귀, rich import, 이미지 Wiki, PDF import, prompt resources, renderer knowledge, Wiki index visibility가 통과했다. 검색 변경 관련 search benchmark/deadline, MCP RAG, Wiki RAG worker, agentic RAG, embedding host RPC도 통과했다. 회귀 스크립트의 모델 대체 응답은 제어 흐름 검증용이며 위 실제 PDF 생성 품질 결과와 구분한다. 최종 `git diff --check`도 통과했다.

새 결과 디렉터리를 지정해 순서대로 실행한다. `generate`는 설정된 실제 provider를 호출한다. 생성물을 검토한 다음 `save`를 실행한다.

```powershell
npm.cmd run build:node
npm.cmd run build:renderer
$env:KNOWLEDGE_REAL_PDF_OUTPUT='D:/study/local_client/output/knowledge-llm-compose-new-run'
node build/scripts/smoke-knowledge-real-pdf.js extract
node build/scripts/smoke-knowledge-real-pdf.js generate
# 생성 문서 검토 후 별도 시험 KB에 저장하고 같은 프로세스에서 검색
node build/scripts/smoke-knowledge-real-pdf.js save
```

원문이 추출됐는지, 원하는 Wiki 구성이 됐는지, 내용이 정확한지, 검색 문맥이 충분한지는 각각 별도 판정해야 한다. 이번 시험은 앞의 실행·저장 경로와 과도한 분할 감소를 확인했고, 내용 품질과 일부 검색 질문의 실패도 재현 가능한 산출물로 남겼다.
