# 실제 PDF → Wiki 가져오기 검증 (2026-09-12)

**최종 판정: 두 PDF 모두 추출·생성·저장까지 실행했지만, 정리된 RAG용 Wiki 품질은 불합격이다.** 포프 14페이지는 Wiki 28개, Epic 28페이지는 Wiki 35개가 생성·저장됐다. Epic의 자동 분할은 호출 한도 중단 후 이어서 진행해야 완료됐다. 검증은 9월 12일에 시작해 9월 13일(KST)에 마쳤다.

이 보고서는 프로젝트의 Electron UI, preload, IPC, import worker, PDF 파서, LLM 분할 코드를 직접 실행한 결과를 기록한다. PDF 원문 추출과 Wiki 생성에는 대체 파서나 모의 LLM을 사용하지 않았다. Poppler로 만든 원본 페이지 이미지는 육안 대조에만 사용했다.

## 실행 조건과 재현

- 기준 커밋: `9269094916f9971a14b82e1ae18a4d64e396fb4e` (0.6.43).
- 실제 모델: `qwen3.8-27b@q4_k_s`. 개발 실행 설정의 provider/model을 사용했다.
- 별도 임시 data 디렉터리에 두 PDF의 Source와 Wiki를 보관했다. 실제 사용자 KB를 변경하지 않았다.
- 기본 자동 구성, 이미지 설명 생성 켜짐. 목표 크기는 UTF-8 바이트 수 / 3 추정 기준 2,400토큰이다. 모델의 실제 토큰 수와는 다르다.
- Browser plugin이 없어 저장소의 Electron CDP 도구를 사용했다. 실제 파일 선택, 변환 경고 확인, 생성 및 저장 UI를 거친다.
- 산출물: `output/knowledge-real-pdf-20260912/`. `run.json`에 실행 경로, 세션 ID, 격리 KB 위치가 있다. API 키는 산출물에 기록하지 않는다.

```powershell
npm.cmd run build:node
npm.cmd run build:renderer
node build/scripts/smoke-knowledge-real-pdf.js extract
node build/scripts/smoke-knowledge-real-pdf.js generate
# 생성된 Markdown을 검토한 뒤 격리된 테스트 KB에 저장하고 검색한다.
node build/scripts/smoke-knowledge-real-pdf.js save
```

`KNOWLEDGE_REAL_PDF_OUTPUT`으로 결과 디렉터리, `KNOWLEDGE_REAL_PDF_ONLY=pope|epic`으로 대상을 지정할 수 있다. 미완료 세션에서 `generate`를 다시 실행하면 프로젝트의 체크포인트 재개 경로를 사용한다. 하니스의 `ok: true`는 실행 완료이며 문서 품질 합격을 뜻하지 않는다.

이미 완료된 세션은 기존 초안을 반환한다. 처음부터 다시 재현하려면 `KNOWLEDGE_REAL_PDF_OUTPUT`을 새 디렉터리로 지정한 뒤 `extract`부터 실행한다. `search` 단계로 저장된 KB의 검색만 반복할 수 있다.

## 원문 추출에서 확인한 사실

| 항목 | 포프 C++ 코딩 표준 | Epic Unreal Engine 코딩 표준 |
|---|---:|---:|
| 실제 PDF 페이지 | 14 | 28 |
| 프로젝트가 추출한 페이지 | 14 | 28 |
| 추출 본문 길이 (UTF-16) | 17,313자 | 53,699자 |
| 자동 구성 추정 토큰 | 9,724 | 18,205 |
| 자동 분할 대상 | 예 | 예 |
| 파서가 인식한 그림 | 14 | 28 |
| NUL 문자 U+0000 | 3 | 49 |
| fenced 코드 블록 | 0 | 0 |

14페이지 문서도 크기 기준으로는 분할 대상이다. 28페이지 문서는 별도 분할 옵션 조작 없이 자동 분할 경로를 테스트한다.

두 문서는 텍스트 PDF인데, 배경 벡터를 포함한 영역이 합쳐져 거의 페이지 전체가 하나의 그림으로 인식됐다. 본문 텍스트와 페이지 이미지가 중복 보관되며, 기본 설정에서는 42페이지 모두 이미지 분석 대상이 된다. 포프 9페이지는 코딩 규칙이 없는 POCU 광고이고 10~14페이지는 댓글 영역이다.

두 원본 파일의 SHA-256은 프로젝트가 저장한 원본 blob ID와 일치했다(`original-file-integrity.json`). 파일 수집/보관과 이후 본문 정리 품질은 별도 판정 대상이다. 댓글의 감사 인사·반응 버튼·광고는 검색용 Wiki에 불필요하지만, 작성자가 남긴 규칙 보충 답변은 출처와 성격을 구분하면 유용할 수 있다.

본문 제목은 `## PDF 페이지 N`만 구조로 인식된다. 실제 주제 제목, 코드 들여쓰기, 코드 블록, 표의 열 관계가 평문으로 풀린다. Epic의 `Copy full snippet` 54개와 포프의 `답글` 41개도 추출 본문에 남는다. Epic의 일부 `C++`는 `C\u0000\u0000`로, 포프의 `file`/`fix up` 등은 합자 위치에 NUL이 들어간 상태로 추출된다.

원본과 대조한 주요 위치: 포프 1, 7~10, 14페이지, Epic 1, 8, 11~12페이지. Epic 1~2페이지의 UCLASS 예제, 11~12페이지의 const 반환값 예제는 원래 연속된 코드인데 추출물 중간에 페이지 제목과 그림이 끼어 있다.

## 실제 실행 중 발견하고 수정한 중단 오류

첫 실행은 포프 14페이지 이미지 분석 후 약 357초에 `knowledge_llm_http_400`으로 중단됐다. 서버의 실제 응답은 다음과 같다.

```text
'response_format.type' must be 'json_schema' or 'text'
```

`semanticSplitPlanner.ts`가 `json_object`를 지원하지 않는 서버에서 재시도하지 않았다. 이미지 분석에는 이미 해당 재시도 처리가 있었다. 분할 코드도 명시적인 response format 거부(400/422)에 한해 해당 옵션을 제거하고 재요청하도록 수정했다. 이후에도 응답 JSON, 블록 ID, 순서, 전체 커버리지 검증은 동일하게 적용된다. 인증 오류나 무관한 400 오류를 숨기지 않는다. 같은 실행의 후속 분할 요청에는 거절된 옵션을 재사용하지 않는다.

증거: `provider-diagnostic.json`, `pope-initial-http400.json`. 이 오류와 별개로 테스트 하니스의 초기 종료/재실행 및 CDP 변수 재선언 문제도 수정했다.

## 생성·분할·저장·검색 최종 결과

포프 14페이지 문서는 수정 후 재개 실행에서 약 1,358초(22분 38초), 분할 관련 호출 39회로 28개 Wiki 초안을 생성했다. 앞선 실행에서 끝낸 이미지 분석 14개는 체크포인트를 재사용했다. 초안은 원문 777블록과 이미지 분석 추가 본문을 빈틈·중복 범위 없이 정확히 포함했다. 이 커버리지 결과는 내용 정리 품질과 다르다.

| 포프 결과 항목 | 관측값 |
|---|---:|
| 생성 Wiki | 28개 |
| 서로 다른 제목 | 22개 |
| `문서 1` 제목 / 빈 요약 | 7개 |
| 구조 분할 복구 구간 | 7개 |
| 생성 본문 합계 | 42,132자 (원문 17,313자 대비 2.43배) |
| 300자 미만 Wiki / 최소 본문 | 6개 / 45자 |
| `답글` 출현 횟수 | 원문 41 → 생성 본문 90 |
| NUL 문자 / fenced 코드 블록 | 3개 / 0개 |

실제 생성물에서 다음 문제를 확인했다.

- `pope-generated-auto-wiki/003.md`의 끝은 `class Employee {`이고, `004.md`는 `public:`부터 시작한다. setter/getter 규칙의 좋은 예제가 두 Wiki로 갈라졌다.
- `004.md` 끝의 switch 규칙 설명은 문장 중간에서 끝나고, `005.md`가 `FALLTHROUGH 매크로를 추가한다`부터 시작한다.
- `008.md`는 45자짜리 `{ Assert(outWidth); Assert(outHeight); }`만 담는다. 제목과 요약에는 GetScreenDimension이 나오지만 본문에는 함수 선언, 매개변수 타입, 해당 규칙 설명이 없다.
- `014.md`에는 POCU 광고 원문뿐 아니라 흰 배경·회색 테두리·박스·빈 공간을 설명한 AI 문장까지 추가됐다.
- `015.md`부터 댓글 영역이 본격적으로 Wiki로 생성되며, `028.md`는 제목 자체가 `댓글과 사이트 푸터`이고 감사 인사·답글·공유·개인정보 처리방침 등을 포함한다.
- `001.md`의 LLM 계획 제목은 `C++ 코딩 표준`이었지만 자동 크기 정책 적용 후 `PDF 페이지 1`이 됐다. 첫 화면에서 원문과 Wiki 양쪽에 큰 페이지 이미지가 보이며, 텍스트 내용을 검토하려면 스크롤해야 한다.

따라서 포프 문서는 **파일 수집·원문 보관·자동 분할 초안 생성은 동작하지만, 잘 정리된 독립 Wiki 생성 품질은 불합격**이다.

Epic의 첫 자동 생성 실행은 약 945초(15분 45초)에 `knowledge_call_budget_exhausted`로 중단됐다. 28페이지 이미지 분석이 57회 호출을 사용했고, 34개 의미 분석 구간 중 5번째 처리에서 전체 64회 한도에 도달했다. 자동 분할 대상 판정은 됐지만 기본 설정의 한 번 실행으로 생성이 완료되지 않았다. 증거는 `epic-initial-call-budget.json`이다. 앱의 이어서 진행에서 이미지 28개와 완료된 분할 4개 구간을 재사용했고, 추가 약 2,080초(34분 40초), 호출 53회로 생성이 완료됐다. 두 실행의 생성 소요 시간 합계는 약 50분 25초다.

| Epic 결과 항목 | 관측값 |
|---|---:|
| 생성 Wiki | 35개 |
| 서로 다른 제목 | 20개 |
| `문서 1` 제목 / 빈 요약 | 16개 / 17개 |
| 구조 분할 복구 구간 | 17개 |
| 생성 본문 합계 | 120,804자 (원문 53,699자 대비 2.25배) |
| `Copy full snippet` 출현 | 원문 54 → 생성 본문 129 |
| NUL 문자 / fenced 코드 블록 | 49개 / 0개 |

35개 초안은 1,065개 원문 블록과 이미지 분석 추가 본문을 정확히 포함했고, 순서·범위 누락은 없었다. 두 문서의 모든 Wiki는 추정 2,400토큰 목표 이하였지만 의미 경계는 지켜지지 않았다.

- Epic `001.md`는 UCLASS 예제의 `GENERATED_BODY()`에서 끝나고 `002.md`에 나머지 클래스가 있다.
- `012.md`는 const 배열을 값으로 반환하는 나쁜 예제에서 끝나며, 좋은 참조/포인터 반환 예제는 `013.md`로 넘어간다.
- `023.md`/`024.md`의 switch, `028.md`/`029.md`의 FSomeClass, `030.md`/`031.md`의 ETeaFlags 예제도 중간에서 갈라졌다.
- `034.md` 끝은 `WindowsPlatform.h has:`이고, 실제 `#define PLATFORM_USE_PTHREADS 0`은 `035.md`에서 시작한다. 반면 228자짜리 `032.md`의 bool/FString 오버로드 경고는 짧아도 독립적으로 이해할 수 있다. 길이가 짧다는 이유만으로 불합격 판정을 내린 것은 아니다.
- 원본 Epic 2페이지와 파서 추출문은 `UPrimitiveComponent`인데, LLM 이미지 분석이 `UPPrimitiveComponent`라는 잘못된 식별자를 추가했다. 이 오기는 생성 Wiki와 실제 검색 문맥에도 노출됐다. 원본 페이지 이미지, `epic-generated-auto-wiki/002.md`, `search-results.json`을 대조했다.

## 저장 및 UI 검증

포프 28개와 Epic 35개, 총 63개 Wiki를 **수정하지 않은 초안 그대로 격리된 테스트 KB에 저장**했다. 저장된 모든 `body_markdown`이 해당 초안과 일치했고, 두 Source의 본문은 최초 추출문과 동일했다. 두 원본 PDF 파일의 해시도 일치한다. 실제 사용자 KB에는 이 시험 결과를 넣지 않았다.

두 문서 각각 첫·중간·마지막·최소·최대 길이 Wiki를 선택해 선택 ID, 제목, 연결된 원문 표시를 확인했다. 1488×1058 및 390×844 화면을 캡처했고, 저장 완료 목록에서 실제 Wiki를 여는 동작과 연결된 Source 표시도 확인했다. 렌더러 예외와 console error는 없었다.

UI의 목록·본문 전환과 저장·열기는 동작했다. 다만 긴 페이지 이미지가 원문과 Wiki의 첫 화면 대부분을 차지하며, 제목이 `문서 1`/`PDF 페이지 N`인 항목을 구분하기 어렵다. 저장 후 컬렉션 이름도 `1d99947ba7cd`, `2f1e90c509ed`처럼 세션 ID 조각이므로 원본 문서명으로 그룹을 식별하기 어렵다. 모바일에서는 목록과 본문을 전환할 수 있었으며, 좁은 저장 버튼의 줄바꿈과 선택한 항목이 목록 아래에 숨는 점은 추가 개선 대상이다.

주요 화면: `pope-review-008.png`, `pope-review-mobile.png`, `epic-generated-auto.png`, `epic-review-mobile-list.png`, `epic-reader.png`. 하니스는 저장 후 지식 추가가 마지막 작업 화면을 다시 여는 동작에 맞춰 작업 목록으로 이동하도록 보완했다.

## 실제 RAG 검색 문맥 검증

프로젝트의 `window.appApi.wikiSearch` → `wiki:search` → 실제 LanceDB 하이브리드 검색을 호출했다. `includeRaw:false`, 기본 의미 검색·그래프 검색, 상위 5개, `debug:true` 조건이다. 키워드 및 한국어 자연어 질문 10개와 잡음 확인 질문 1개를 사용했다. 평가 대상은 실제 반환된 `retrieval_text`이며 최종 답변 LLM의 정답률을 측정한 것은 아니다.

**저장 직후 검색 갱신 불일치가 재현됐다.** SQLite 상태는 Wiki 63개 동기화 완료, 대기 큐 0, 실패 0인데 메인 프로세스가 읽은 LanceDB는 heads 5개·vectors 0개였고, 11개 요청 모두 검색 결과가 없었다. 앱을 종료하고 다시 실행하자 같은 KB가 heads 68개·vectors 190개·chunks 234개로 보이며 검색이 가능해졌다. 데이터 손실과 구분되는 검색 가시성 문제다. `wikiSearchStore.ts`는 연결/테이블 핸들을 캐시하며 명시적인 최신 버전 갱신이 보이지 않으므로 프로세스 간 인덱스 갱신 반영을 우선 조사해야 한다. 캐시가 정확한 원인이라는 부분은 코드와 재실행 전후 결과를 바탕으로 한 추론이며 이번 작업에서 수정하지 않았다.

증거: `search-after-save-empty.json`, `index-after-save.json`, `search-after-restart-first.json`, `search-index-status.json`.

재실행 후 질의별 결과는 다음과 같다. 표의 판정은 상위 5개 문맥 전체를 원문과 대조한 결과다.

| 질의 | 반환 문맥 평가 |
|---|---|
| `public private 멤버 함수 이름 Pascal camel` | 실패. 메서드의 Pascal/camel 구분이 함께 회수되지 않고 멤버 순서·댓글 등이 상위에 나옴. |
| `UObject AActor prefix U A F naming convention` | 부분. U와 F 규칙은 회수되지만 AActor의 A 접두어 규칙은 상위 5개에 없음. |
| `const return value move semantics` | 통과. 1위에 반환값 const 금지 이유와 포인터/참조 대상 타입에 대한 예외가 함께 있음. |
| `UObjects pointers references` | 통과. 2위에 포인터 전달 규칙과 null 처리 조건이 있음. |
| `PLATFORM_USE_PTHREADS platform code` | 통과. 1위/2위에 플랫폼 추상화와 1/0 설정 예제가 있음. |
| `C++ standard library std atomic` | 통과. 1위에 atomic 사용 권장과 TAtomic 관련 근거가 있음. |
| `strongly typed enums enum class` | 통과. enum class 예제와 Blueprint용 uint8 조건이 상위 문맥에 있음. |
| 포프의 public/private 메서드 이름을 묻는 한국어 문장 | 통과. 1위에 파스칼/카멜 구분이 있음. 다만 다른 결과에는 댓글도 섞임. |
| `언리얼에서 UObject는 포인터와 참조 중 어떻게 전달해야 하나요?` | 실패. 상위 5개가 전부 포프 문서의 댓글·다른 규칙으로, Epic의 UObject 규칙이 없음. |
| 언리얼의 const 반환값 금지 이유와 예외를 묻는 한국어 문장 | 통과. 1위에 규칙과 예외가 있음. 2위 이후에는 포프 댓글 등 불필요한 문맥이 섞임. |
| `POCU 답글 Disqus` (잡음 확인) | 광고·댓글·사이트 푸터가 검색 대상임을 확인. |

첫 검색의 초기화 영향을 배제하기 위해 실패/부분 질의 3개를 임베딩 호스트가 준비된 같은 실행에서 다시 검색했다. 순위 일부는 바뀌었지만 위 두 실패와 접두어 부분 회수 결과는 같았다. 따라서 이 세 결과를 초기화 지연만으로 설명할 수 없다. 상세 원문/문맥 대조 근거는 `search-quality-evidence.json`, 최종 검색과 반복 결과는 `search-results.json`에 있다.

이는 작은 표본의 문맥 적합성 평가이며 전체 RAG 품질 점수로 일반화하지 않는다. 관련 규칙을 회수하는 경우가 있어도, 깨진 코드·오탈자·중복·댓글 잡음과 저장 직후 검색 불일치가 함께 있으므로 **현재 결과를 정리된 RAG용 Wiki라고 판단하기 어렵다.**

## 결과물

- [포프 Wiki 28개 목록](../output/knowledge-real-pdf-20260912/pope-wiki-index.md)
- [Epic Wiki 35개 목록](../output/knowledge-real-pdf-20260912/epic-wiki-index.md)
- [실행 환경·저장 결과](../output/knowledge-real-pdf-20260912/run.json)
- [내용·분할 정량 검사](../output/knowledge-real-pdf-20260912/quality-metrics.json)
- [검색 결과](../output/knowledge-real-pdf-20260912/search-results.json)
- [실제 실행 하니스](../scripts/smoke-knowledge-real-pdf.ts)

## 회귀 검증

- `npm.cmd run build:node`: 통과.
- `node build/scripts/smoke-knowledge-planner-provider.js`: 통과. 400/422 형식 거부, 후속 구간 옵션 유지, 호출 예산 계수, 무관한 400/401 오류 전파 확인.
- `node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-auto-wiki.js`: 통과.
- `node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-rich-import.js`: 통과.
- `node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-image-wiki.js`: 통과.

회귀 검증의 모의 응답은 코드 변경 검사에만 사용했다. 위 두 PDF의 실행 결과와 품질 판정은 실제 프로젝트 파서와 설정된 LLM의 응답을 사용한다.

## 품질 개선 시 우선순위

1. PDF의 실제 제목·문단·코드·표를 중간 표현에서 복원해야 한다. 페이지 배경을 그림으로 묶는 현상과 문자 매핑 실패를 먼저 처리한다. 텍스트가 정상인 페이지를 통째로 다시 OCR할 필요는 없다. 원본 파일과 Source는 계속 보관한다.
2. Wiki 본문 생성 계약을 정리해야 한다. 현재 `split-plan.system.md`는 본문 재작성을 금지하고 모든 원문 블록을 포함하도록 요구한다. `importService.ts`도 본문을 `sliceBlocks`로 구성한다. 제목·요약 생성과 분할만으로 광고·댓글 제거, 설명 재구성, 코드 정리를 달성할 수 없다. 규칙·근거·예외·좋은/나쁜 예제를 유지하는 본문 생성과 출처 연결을 별도 단계로 검증해야 한다.
3. 크기 제한과 의미 경계를 함께 검증해야 한다. `documentIr.ts`의 코드 보호는 fenced code가 입력될 때 효과가 있다. 지금처럼 PDF 코드의 각 줄이 평문 블록이면 32블록 분석 창의 경계가 코드/문장을 자를 수 있다. 페이지 번호를 Wiki 제목으로 우선하는 `autoWikiPolicy.ts`도 의미 있는 제목을 유지하도록 재검토할 필요가 있다.
4. 생성 직후 필수 규칙·조건·예외가 검색 문맥에서 함께 회수되는지 실제 검색으로 확인한다. 모든 바이트를 보존했다는 사실만으로 검색용 문서 품질을 보증할 수 없다.
