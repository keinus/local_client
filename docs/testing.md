# 현재 검증 안내

이 앱은 `tsconfig.json`의 TypeScript / ES2022 / CommonJS를 기준으로 빌드합니다. `build:node`는 renderer TS/TSX를 제외하며, 렌더러는 `build:renderer`의 esbuild 번들과 별도 구조·runtime smoke로 검사합니다. `build/`, `dist/`, `output/`은 생성물입니다.

## 기본 실행

```powershell
npm.cmd run build
npm.cmd run smoke:docs
npm.cmd run smoke:all
```

`smoke:all`의 실제 목록은 `scripts/smoke-all.ts`가 관리합니다. 첫 실패에서 비정상 종료하며, `package.json`의 모든 smoke 명령이나 실제 외부 서비스 검증을 포함하는 명령은 아닙니다. 이름에 UI가 들어가도 정적 소스 검사인지 실제 Electron 실행인지는 각 스크립트에서 확인해야 합니다.

## 변경 영역별 추가 검사

| 영역 | 명령 |
| --- | --- |
| 문서·기본값 | `npm run docs:sync`, `npm run smoke:docs` |
| 설정·모델 생성 옵션 | `npm run smoke:config`, `npm run smoke:model-generation-settings` |
| Electron/IPC | `npm run smoke:electron-security`, `npm run smoke:ipc-contract`, `npm run smoke:main-lifecycle` |
| Renderer 모듈 | `npm run smoke:renderer-architecture`, `npm run smoke:renderer-module-runtime` |
| Chat | `npm run smoke:chat-request-policy`, `npm run smoke:chat-stream-errors`, `npm run smoke:chat-usability-ui` |
| 검색·공통 RAG | `npm run smoke:search-benchmark`, `npm run smoke:search-deadline`, `npm run smoke:rag-context-window`, `npm run smoke:rag-vector-first`, `npm run smoke:rag-graph` |
| MCP·임베딩 | `npm run smoke:mcp-rag`, `npm run smoke:mcp-process-manager`, `npm run smoke:wiki-rag-worker`, `npm run smoke:embedding-host-rpc` |
| Knowledge | `npm run smoke:wiki-workspace`, `npm run smoke:knowledge-composition-v3`, `npm run smoke:knowledge-product-flow`, `npm run smoke:wiki-kb-zip` |
| Agentic | `npm run smoke:agentic-runtime-loop`, `npm run smoke:agentic-approval-resume`, `npm run smoke:agentic-rag-parity`, `npm run smoke:agentic-context-policy` |
| Agentic 긴 문서 | `npm run smoke:agentic-document-continuation`, `npm run smoke:agentic-document-organization` |
| Agentic 종료 판정 전체 | `npm run smoke:agentic:completion-suite` |

스모크는 실패 시 `SMOKE FAIL:`과 비정상 종료 코드를 남깁니다. 임시 DB·모의 upstream·모의 MCP를 사용하는 검사의 성공은 실제 사용자 DB·실제 LLM·SSH 서버나 배포 설치본의 성공을 대신하지 않습니다.

## 외부 환경과 실측

`npm run smoke:agentic:completion-suite`는 종료 판정·표시 순서·실행 근거·검사 계획·긴 근거 복구·문서 원본 구분·세션 재개·도구 규격·취소 관련 19개 스모크를 실행합니다. 이 19개는 `smoke:all`에도 모두 포함됩니다. 각 로그와 전체 결과는 `output/completion-smoke`에 저장하며 `COMPLETION_SMOKE_OUT`으로 위치를 바꿀 수 있습니다. 하나라도 실패하면 비정상 종료합니다.

`npm run eval:agentic:completion`은 실제 모델을 사용하는 23개 종료 사례를 실행합니다. 독립 작업 11개(계산, 제공한 메모 저장, 코드 설명·리뷰, 실패 보고, 수정·검사, 분석 파일, 문서 정리·요약·보강, `/문서정리`), 실제 저장 세션의 후속 설명 1개, 의도적인 미완료·거짓 완료 주장 10개, 거짓 완료 후보를 주입한 뒤 실제 모델로 복구하는 사례 1개입니다. 음성 사례는 양성 실행에서 실제 모델이 생성한 완료 조건을 고정해 사용하고, 도구 실행과 종료 검토기는 실제 런타임을 통과합니다. 코드와 설명이 모순되는 분석 파일은 실제 오승인 산출물을 재현 자료로 사용합니다. 일반 설명과 실제 파일을 읽었다는 허위 수행 주장도 구분해 대조합니다. 음성·후보 주입 사례를 자율 작업 생성 시험으로 표시하지 않습니다. 산출물의 키워드·파일 보존 검사만으로 의미 정확도를 보증하지 않으므로 저장 본문과 판정 사유도 확인합니다.

표시 순서 검사는 `npm run smoke:agentic:completion-display`로 정상·거부 후 복구·검토 불가·진행 불가·취소 경로를 확인합니다. 단계 또는 재시도 한도에서 미완료로 종료되면 마지막 답변이 판정 사유와 함께 한 번 전달되는지도 검사합니다. 실제 Electron 화면 검사는 `npm run smoke:agentic-completion-ui`에서 검토 응답을 보류한 상태의 본문 숨김과 통과 후 표시를 확인합니다. 실측의 `answer,write-note,recover-missing-artifact,analysis-file,explain-followup,organize-command`를 선택하면 일반 답변, 파일 저장, 실제 복구, 분석 파일, 저장 세션 후속 설명과 문서 정리의 표시 순서를 대조할 수 있습니다. 실측 로그에는 최종 본문 이벤트도 저장하고, 모든 본문 이벤트 전에 완료 판정이 있는지와 본문 중복 여부를 검사합니다.

`npm run smoke:agentic:review-progress`는 검토 중 추론·요청 횟수·근거 읽기 범위 전달, 내부 JSON 및 미검토 답변의 비공개 유지, 스트림 출력과 반복 요청이 전체 시간 예산을 연장하지 않는 동작, 문서 비교의 제한 시간 및 사용자 취소를 검사합니다. 종료 심사와 문서 비교는 완료 후보별 10분의 절대 마감 시각을 공유하며, 시간 초과를 완료 성공으로 처리하지 않습니다. 렌더러 스모크는 진행 상태 갱신과 300회 갱신 후에도 검토 시작 기록이 유지되는지 확인합니다.

```powershell
$env:COMPLETION_EVAL_URL='http://MODEL_SERVER:PORT'
$env:COMPLETION_EVAL_MODEL='MODEL_ID'
$env:COMPLETION_EVAL_OUT='output/completion-live-run'
npm.cmd run eval:agentic:completion
```

인증이 필요하면 `COMPLETION_EVAL_TOKEN`을 지정합니다. `COMPLETION_EVAL_CASES`는 쉼표로 구분한 사례 이름이며 후속·음성 사례는 같은 출력 위치의 선행 양성 결과가 필요합니다. 사례당 제한은 `COMPLETION_EVAL_TIMEOUT_MS`(기본 40분)입니다. 작성 모델에는 `reasoning_effort=low`를 사용하고 종료·문서 검토는 제품의 기본 옵션을 사용합니다. 결과에는 실제 요청·응답·파일과 임시 작업공간 경로가 포함됩니다. 새 출력 폴더를 사용하며, 인증 헤더와 토큰은 저장하지 않습니다. 버전업 전에는 모든 사례의 최종 판정과 산출물 검사를 확인합니다.

2026-11-05의 v0.7.13 검증에서는 `qwen3.8-flash-next-unsloth-ud-q4_k_xl`로 정상 작업 12개가 완료되고 의도적인 오류 10개가 미완료로 판정되는 것을 확인했습니다. 저장 본문과 판정 사유도 별도로 대조했습니다. 분석 보고서의 실제 코드 예시 오류는 재검토와 수정 후 완료됐고, 문서 보강·후속 설명·메모 저장은 수정된 경로에서 첫 종료 후보가 통과했습니다. 이전에 잘못 등록된 완료 조건을 재생한 대조 시험에서도 실제 모델이 허용된 파일과 다른 파일의 변경 제한을 구분하도록 교정했습니다. 최종 검토기로 기존 정상 결과 6개도 다시 판정하여 모두 완료를 유지했습니다. 최종 코드의 종료 전용 스모크 18개와 이를 포함한 전체 스모크 223개가 통과했습니다. 종료 메시지 표시 순서 변경은 이 릴리즈의 검증 범위에 포함하지 않습니다.

후속 표시 순서 변경은 같은 모델로 위 6개 실측 사례에서 확인했습니다. 분석 파일의 첫 후보는 `NaN`과 `??` 설명 오류로 거부되고, 수정 후 원문·결과물·전체 대조를 통과한 뒤 처음 표시됐습니다. 후속 설명에서도 확인되지 않은 파일 상태 주장을 보완하는 동안 첫 후보는 표시되지 않았습니다. 모든 사례에서 승인 전 최종 본문 이벤트는 0건, 승인 후 최종 메시지는 1건이었습니다. 실제 Electron 화면의 검토 보류·통과 상태와 종료 전용 19개를 포함한 전체 스모크 224개도 통과했습니다.

- Open WebUI와 실제 모델: 실제 RAG/Knowledge 평가와 `eval:agentic:qwen`은 연결 가능한 서버와 해당 스크립트의 환경 변수가 필요합니다. 키·토큰을 로그나 문서에 기록하지 않습니다.
- 검색 성능: [검색 벤치마크](search-benchmark.md)의 corpus·설치 MCP·모델·실행 환경을 기록하고 다른 부하 작업 없이 순서대로 측정합니다. fixture smoke 통과를 실측 p95나 생성 정확도 달성으로 표시하지 않습니다.
- SSH·패키징: 실제 host 인증·연결 복구, Windows 설치/업그레이드, Linux 패키지 실행은 해당 환경에서 따로 확인합니다.
- 웹 UI 확인은 Chrome을 사용합니다. 실제 Electron 앱을 띄우는 기존 smoke는 Electron 경로를 검증합니다.

`npm run eval:agentic-document-organization`은 실제 모델로 NIST SP 800-53r5 텍스트의 AC-1/AC-2 발췌를 번역·대조하고 임시 Wiki에 저장합니다. `REAL_LLM_BASE_URL`, `REAL_LLM_MODEL`, `DOCUMENT_EVAL_SOURCE`(원문 텍스트 경로)가 필요하며 인증이 필요하면 `REAL_LLM_API_KEY`를 환경 변수로 전달합니다. `DOCUMENT_EVAL_QUICK=1`은 두 식별자의 첫 조항만 사용합니다. 결과에 표시된 임시 폴더를 `DOCUMENT_EVAL_ROOT`로 다시 지정하면 같은 작업을 재개합니다. 원본 파일과 사용자 Wiki는 수정하지 않습니다. 모델 응답과 대조 결과는 해당 임시 폴더에 저장하며, 발췌 검증 통과를 전체 문서의 번역 품질 보증으로 해석하지 않습니다.

[이전 QS 기록](../qs-test-spec.md)은 당시 실행 증거이고 현행 명령 목록은 아닙니다.

`npm run eval:agentic-document-source-layout`은 `DOCUMENT_EVAL_SOURCE`, `DOCUMENT_EVAL_ROOT`와 provider 환경 변수를 사용합니다. 기본값은 열 경계가 손실된 의도적인 음성 사례를 대상으로 재독 안내, 처리 보류, Wiki 미생성, 원본 보존을 확인합니다. 구조를 복구한 양성 사례는 `DOCUMENT_EXPECT_SOURCE_CONTEXT=0`으로 실행하여 전 구간 처리와 저장 검증 완료를 확인합니다. 일반 문서에 기본 음성 판정 기대값을 적용하지 마세요.

`npm run eval:agentic-document-full`은 발췌 없이 지정한 원문 전체를 실제 LLM으로 처리합니다. 위 provider 환경 변수와 `DOCUMENT_EVAL_SOURCE`, 별도 출력 폴더 `DOCUMENT_EVAL_ROOT`, 작성 조건 JSON 경로 `DOCUMENT_EVAL_SPEC`가 필요합니다. JSON의 `userRequest`에 대상 언어·분할 규칙·내용 보존 기준을 명시합니다. 선택 항목은 `sourceIdentity`, `batchChars`, `pageChars`, `translationGlossary`, `sourceArtifacts: [{path, hash}]`입니다. 특정 문서의 식별자나 분할 규칙은 공용 실행기에 넣지 않습니다. 같은 출력 폴더로 재개할 때 원문 해시와 작성 조건이 같아야 합니다.

전체 실측은 실제 HTTP 요청의 원문 일치, 검토 중 중단·재개, 원본/스냅샷 바이트, 전체 대응표, LLM 응답 또는 실제 LLM 편집 연산과 저장 본문의 일치, Wiki/Markdown 일치, 완료 작업 재개의 멱등성을 검사합니다. 생성 완료 후 실제 저장된 모든 구간을 독립 호출로 다시 대조하고, 수정은 재검토 후 별도 버전으로 보관합니다. 인접 본문이 바뀌면 이전 연속성 판정도 다시 확인합니다. 최종 통과 후 `delivery/Wiki`와 별도 `delivery/archive`를 만듭니다. 요청·응답에는 원문과 Wiki가 포함되므로 출력 폴더는 해당 문서의 보관 정책에 따라 취급해야 합니다. 인증 헤더와 추론 내용은 기록하지 않습니다. 대형 문서는 모델 속도와 재시도에 따라 수 시간이 걸릴 수 있습니다.

`python -X utf8 scripts/prepare-document-html.py --source ORIGINAL.html --root OUTPUT --source-url URL --xpath CONTENT_XPATH`는 지정한 HTML 영역의 모든 비공백 문자가 순서대로 추출됐는지 확인하고 원본·추출본·문단 대응·이미지 목록을 따로 보관합니다. 여러 영역은 `--xpath`를 반복합니다. 원문 인코딩은 기본 UTF-8이며 잘못된 바이트를 대체문자로 덮지 않습니다. 선택 영역이 전체 본문인지, 이미지가 내용인지 화면 버튼인지는 해당 자료를 보고 확인해야 합니다. 다른 문서의 이미지나 주석을 일괄 제외하는 규칙으로 사용하지 마세요.

`smoke:agentic-document-generality`는 한국어·영어·일본어, 서로 다른 제목 문법과 Unicode, 저장 후 오류 발견·수정, 모델 메타데이터에 따른 추론 옵션을 검사합니다. `DOCUMENT_GENERALITY_SOURCE`를 지정하면 실제 긴 원문의 전체 JSON 전달 왕복도 검사합니다. 이 스모크는 모의 응답을 사용하므로 실제 LLM의 의미 검증 통과로 표시하지 않습니다. 실측 판단 대조에는 `DOCUMENT_CONTROL_CASES`로 `korean-` 사례 7개를 선택하고 `DOCUMENT_CONTROL_JUDGES_ONLY=1`을 주어 같은 언어 재구성·예외·허용/의무·의도적인 오표기 예시·참조 관계를 검사할 수 있습니다. 전체 대조 사례는 기존 22개와 합쳐 29개입니다.

문서 경계 검토가 같은 처리 범위에서 두 번 실패하면 입력 범위를 줄여 원문부터 다시 생성·검토합니다. 특정 장·법률 번호를 코드로 판정하지 않으며, 줄어든 범위에서도 LLM 경계 검토를 통과해야 저장합니다. 모의 검사는 여러 절을 반복해서 합치는 응답을 재현하고, 범위 축소 후 모든 원문이 여섯 문서로 빠짐없이 저장되는지 확인합니다.

`npm run eval:agentic-document-controls`는 같은 provider 환경 변수와 별도 `DOCUMENT_CONTROL_ROOT`에서 실행합니다. 정상 번역, 숫자 변경, 예외 삭제, 근거 없는 주장 추가, 미번역 제목을 실제 LLM 검토기에 입력합니다. 실제 제품의 두 방향 검토기로 표현·순서를 바꾼 완전한 Wiki와 인물·직책을 재배열한 표의 통과, 예외 누락·주장 추가·직책 오연결의 실패도 확인합니다. 쪽번호만 제외하는 경우와 실질 내용을 장식이라고 주장하며 제외하는 경우를 구별하는지도 시험합니다. 이어 실제 Agentic `/문서정리` 진입점으로 조건·부정·표·코드·각주·반복·유니코드가 있는 문서를 생성하고, 조립된 최종 문서도 별도 LLM 호출로 대조합니다. `DOCUMENT_CONTROL_PAGE_LIMIT=600`으로 작은 처리 구간과 이어지는 페이지를 강제할 수 있습니다. LLM의 의미 판정과 원본·전달·저장 일치 검증을 구분해서 기록하며, 발췌 시험을 전체 PDF 품질 검증으로 간주하지 않습니다.

추가 대조 사례로 동일 공지 통합, 가능성의 단정적 표현 변경, 표 안의 미번역 직책, 부모 문서 안의 하위 절과 독립된 하위 문서의 차이를 확인합니다. 직급과 수식 범위 사례를 포함한 총 29개 정상·오류 사례이며, `DOCUMENT_CONTROL_BOUNDARIES_ONLY=1`은 문서 경계 3개 사례만 실행합니다. 최종 검토에도 사용자 작성 기준을 전달하여 문자 수·반복 횟수 차이만으로 의미 누락을 판정하지 않도록 합니다.

NIST 전체 PDF 실측은 `python -X utf8 scripts/prepare-nist-document-pdf.py SOURCE.pdf OUTPUT_DIRECTORY`로 원본 사본, 492쪽 이미지, 좌표 및 책갈피별 원문 대응표를 준비합니다. `pdfplumber`, `pypdf`, PDF 렌더링 지원이 필요하며 지정된 NIST SP 800-53r5 파일의 SHA-256을 확인합니다. 이미 생성 작업이 있는 폴더는 재추출하지 않습니다. `DOCUMENT_PDF_ROOT`를 같은 폴더로 설정한 뒤 `eval:agentic-document-pdf`로 실제 작성·검토·Wiki 저장을 실행합니다. `REAL_LLM_BASE_URL`과 `REAL_LLM_MODEL`로 vision 지원 OpenAI 호환 provider를 명시해야 합니다. 공용 평가 코드에는 특정 서버나 모델 기본값이 없습니다. NIST용 준비·내보내기의 파일 해시, 페이지 수, 지정 페이지 검사는 NIST 회귀 fixture이며 다른 자료의 완료 기준이 아닙니다. `DOCUMENT_PDF_PARALLEL`은 생성 작업 수(기본 2), `DOCUMENT_PDF_CONTEXT_BUDGET`은 작업 하나의 보수적 컨텍스트 예산(기본 10000)이며 실제 모델 최대치와 동시 요청 수를 고려해 설정합니다.

`eval:agentic-document-pdf-audit`는 완료된 구간의 실제 저장 본문과 제목을 원본 PDF 증거에 양방향으로 대조합니다. 생성과 별도 호출이며, 문제를 찾으면 원본을 다시 읽거나 새 수정본을 검토한 후 기존 조각을 보존한 상태로 교체합니다. 같은 폴더로 재실행하면 체크포인트와 입력·출력 해시를 이용해 재개합니다. 최종 검토가 모두 통과하기 전에는 `export:agentic-document-pdf`가 배포용 내보내기를 거부합니다. 완료 시 `delivery/Wiki`에 본문과 목차, `delivery/Source-and-verification`에 원본·대응표·검토 기록을 별도 저장합니다. 전 범위 LLM 판정과 소프트웨어의 원본·전달·저장 무결성 검사를 구분하며, LLM 통과를 의미 정확성의 수학적 보증으로 표시하지 않습니다.

PDF 증거에는 원래 문자열을 유지한 열별 읽기 영역(`readingRegions`)과 좌표, 해당 범위의 이미지가 함께 전달됩니다. 평문에서 이웃한 줄이라는 이유로 다른 열의 이름과 직책을 연결하지 않도록 합니다. 책갈피별 단일 문서 조건은 소프트웨어가 문서 경계를 검사하고, 누락·사실관계·언어는 LLM이 검사합니다. 검토기의 오류 지적도 별도 LLM이 실제 원문과 Wiki 인용을 근거로 재판정하며, 실패를 뒤집는 통과에는 실제 존재하는 인용이 필요합니다.

`python -X utf8 scripts/prepare-document-pdf-table-ranges.py OUTPUT_DIRECTORY`는 원본 PDF의 표 격자에서 행 경계를 읽어 `source-table-ranges.json`에 별도로 저장합니다. 생성기는 구간 끝이 행 중간이면 해당 행 앞에서 끝내고 다음 구간으로 넘깁니다. 예산보다 긴 행은 진행이 멈추거나 원문이 빠지지 않도록 제한된 구간과 인접 문맥으로 처리합니다. 원문이나 기존 추출 문자열은 변경하지 않습니다. 구간 끝이 바뀌면 이전 범위의 수정 피드백도 폐기합니다.

`eval:agentic-document-pdf-page-audit`는 다단 명단(실제 PDF 5쪽)과 통제 구조 그림(36쪽)을 가리지 않은 전체 페이지 이미지와 관련 Wiki 조각 전체로 추가 대조합니다. `DOCUMENT_PDF_REVIEW_PAGES`로 재검사할 페이지를 지정할 수 있습니다. 내보내기는 기본 두 페이지의 통과와 검토 당시 Wiki 조각·제목의 현재 일치도 확인하므로, 검토 후 내용이 바뀌면 다시 검토해야 합니다.

최종 검토는 저장 본문과 앞뒤 문맥을 함께 보내므로 생성보다 입력이 커질 수 있습니다. 검토 전용 `DOCUMENT_PDF_AUDIT_CONTEXT_BUDGET`의 기본값은 20000이며, 생성용 `DOCUMENT_PDF_CONTEXT_BUDGET`과 별개입니다. 실제 서버의 모델 컨텍스트 한도 안에서 설정하고 검토 입력을 잘라 예산에 맞추지 않습니다.

문서 대조 시험의 `DOCUMENT_CONTROL_CASES`는 쉼표로 지정한 오류 사례만 실행하되, 마지막 실제 문서 생성 및 조립 결과 검토는 그대로 실행합니다. `merged-parents`는 서로 다른 상위 항목을 하나의 Wiki에 합치는 오류, `us-cabinet-rank-preserved`와 `us-cabinet-rank-changed`는 영문 원어를 병기해도 번역된 직급이 달라지면 실패해야 하는 사례입니다. 선택 실행의 통과를 전체 대조 사례의 통과로 보고하지 않습니다.

검토 API에 `documentTranslationGlossary: [{source, translation}]`를 주면 해당 표현이 있는 쌍을 별도 LLM 호출로 대조합니다. 일반 사실 검토가 올바른 영문 병기에 가려진 번역 오류를 놓치는 경우를 위한 경로입니다. 원문·실제 번역·대응 용어의 비교를 기록하고 소프트웨어는 인용이 실제 입력에 존재하는지만 확인합니다. 용어표는 문서의 새 사실이나 Wiki 본문으로 취급하지 않습니다. PDF 실측 폴더의 `translation-glossary.json`은 `terms` 배열과 용어 근거를 보관하며 내보낼 때 원문·검증 자료 쪽에 포함합니다.

`python -X utf8 scripts/prepare-document-pdf-font-evidence.py OUTPUT_DIRECTORY`는 원본 글리프의 글꼴 정보를 기존 원문 위치에 대응시켜 `source-font-evidence.json`에 저장합니다. 정오표에서 동일 문자열을 일반 글꼴에서 이탤릭체로 바꾸는 변경 등 의미가 있는 서식 차이를 LLM에 전달합니다. 문자열이 정확히 대응하지 않는 블록은 별도로 기록하며 추정하지 않습니다. 글꼴 증거를 추가한 최종 검토는 이전 판정과 구분하는 버전으로 전 범위를 다시 확인합니다.

내용 검토의 오류는 기존 초안의 정확히 한 곳과 일치하는 문자열 교체를 LLM에 요청해 수정합니다. 소프트웨어는 변경 위치·범위·일치 여부만 검사하고, 수정 결과의 의미는 구간 전체에 대해 다시 LLM이 검토합니다. 잘못되거나 중복된 위치는 거부하고, 반복 실패하면 전체 초안 재작성으로 복구합니다. 수정 전후 초안과 실제 교체 요청은 `candidate-repairs.jsonl`에 보관합니다. 최종 저장 본문을 고칠 때도 같은 수정 경로를 사용하고, 이전 저장 조각을 보존한 새 버전으로 기록합니다.

검토기에도 작성기와 동일한 `after` 문맥을 별도 필드로 전달합니다. 다음 구간의 각주 정의를 현재 구간의 누락으로 지적하거나 추측해 추가하지 않도록 하며, 해당 정의 자체의 작성·검증 책임은 다음 구간에 남습니다. PDF 평가기는 LM Studio가 광고한 추론 옵션을 읽어 기록합니다. `off/on`만 지원하는 서버를 `low` 단계 지원으로 추정하지 않으며, 응답 기록에 실제 종료 사유를 포함합니다. 모델 배치 설정을 변경하는 기능은 평가기에 포함하지 않습니다.

내용 검토는 원문·Wiki 한 쌍씩 수행하여 다른 조각의 오류를 잘못 연결하지 않도록 합니다. 같은 입력 창의 다른 쌍은 정확한 앞뒤 문맥으로 전달합니다. 실패를 뒤집는 판정에 실제 인용이 없으면 누락된 필드와 이전 응답을 안내해 한 번 더 요청하며, 검증되지 않은 통과는 채택하지 않습니다. 원인·조건의 수식 범위를 확대하는 오류는 `modifier-scope-preserved`, `modifier-scope-expanded` 대조 사례로 확인합니다.

저장기는 완전한 Markdown 표의 마지막 행과 동일한 열 수의 이어지는 행 사이에 불필요한 빈 줄을 넣지 않습니다. 모델이 보낸 본문은 변경하지 않고 저장기가 추가하는 구분자와 대응표의 출력 위치만 결정합니다. 코드 블록, 새 표 머리글, 열 수가 맞지 않는 행은 합치지 않습니다. 기존 조각은 이전 두 줄 구분자를 유지하며, 명시적 문서 수정에서 구분자와 출력 위치를 다시 계산합니다.

PDF 글꼴 증거 v2에는 일반 글꼴도 포함합니다. 부분적으로 제공된 강조 정보 때문에 변경 전·후의 동일 문자열을 혼동하지 않도록 원문의 줄 위치와 각 문자열의 italic/bold 여부를 함께 전달합니다. v5 최종 검토는 이 전체 증거와 수식 범위 검사를 사용하며, 내보내기는 이전 판정 버전의 완료 표시를 거부합니다.

계획 단계의 임시 모음 제목은 저장된 Wiki 제목과 구분합니다. 내용 검토에는 실제 저장할 제목만 전달하여, 이미 수정한 제목을 오래된 작업용 이름 때문에 다시 실패시키지 않도록 합니다. 장시간 최종 검토 중 별도로 검토된 수정본이 저장되면 문서 해시와 제목의 변경을 감지하고 해당 구간을 다시 대조합니다. 정오표의 변경 전후에 동일하게 사용된 장식적 서식은 보존 의무로 오판하지 않으며, 실제 일반체→이탤릭체 변경처럼 정보가 있는 차이는 검토합니다.

시각 정보가 배정된 구간에는 그림의 라벨·화살표 대상을 가리지 않은 페이지 전체와 정확한 주변 라벨 문맥(`visualPageContext`)을 제공합니다. 일반 텍스트 구간의 이미지는 계속 범위를 가리며, 전체 페이지 문맥은 다른 구간의 본문을 중복 작성하라는 뜻이 아닙니다. v7 최종 검토는 이 전달 방식에 개별 시각 관계 비교를 추가하여 전 범위를 다시 대조합니다. 같은 라벨이 여러 번 등장하면 각 위치의 연결 대상을 따로 확인하며, 실패한 관계를 일반 문단 검토의 통과로 덮어쓰지 않습니다. 검토기가 존재하지 않는 인용이나 개별 판정과 모순되는 전체 판정을 반환하면 해당 응답을 기록하고 형식 오류를 안내해 한 번 더 요청합니다. 해결되지 않으면 통과·수정의 근거로 사용하지 않습니다. `smoke:agentic-document-visual-review`는 이 응답 검증과 동일 증거 재요청을 모의 응답으로 검사합니다.

PDF 생성·최종 검토 중 연결 끊김이나 모델 언로드가 발생하면 새 구간 호출을 중단하고 저장한 체크포인트에서 재실행합니다. 문서 내용 오류와 서버 장애를 구분하여, 한 번의 서버 장애를 아직 읽지 않은 모든 문서의 오류로 퍼뜨리지 않습니다. 배포 ZIP은 `python -X utf8 scripts/verify-document-delivery.py DELIVERY_DIRECTORY ZIP_FILE`로 모든 파일명과 실제 바이트의 일치를 확인할 수 있습니다.

`smoke:agentic-document-full-eval`은 로컬 모의 HTTP 서버를 통해 전체 실측 실행기의 입력 설정, 실제 요청 직렬화, 검토 중 중단·재개, 저장 후 최종 대조, 두 번째 실행의 멱등성, 내보낸 파일의 바이트를 검사합니다. 실제 모델의 의미 검증은 별도 실측 결과에서 확인해야 합니다. `REAL_LLM_PROVIDER`는 기본 `lmstudio`이며 다른 provider를 지정하면 LM Studio 전용 메타데이터 조회를 하지 않습니다. 공용 작성기는 provider/model 계층의 추론 기능 메타데이터를 사용하고 특정 모델 이름으로 예외를 만들지 않습니다. 페이지 크기에 따른 후속 제목은 목표 언어와 무관한 숫자 접미사만 저장기가 추가합니다.

문서 JSON 요청에는 도구 호출 대체 형식을 적용하지 않습니다. 모델의 도구 프로필과 관계없이 원문 JSON과 이미지 배열을 그대로 전송하며, PDF 실측은 전송 이미지의 바이트 해시·개수·순서를 원문 증거와 대조합니다. 여러 JSON 객체나 잘못된 검토 필드는 판정을 임의 변환하지 않고 동일한 근거로 형식 교정을 한 번 요청합니다. 형식 교정이 의미 검증 통과를 대신하지 않습니다.

경계 검토가 실패하면 사용자 분할 지시와 실제 `newDocument` 값에 따라 별도 호출로 재판정합니다. 하위 제목을 같은 문서에 유지한 올바른 구성을 다시 분할하라고 요구하는 오판을 줄이기 위한 절차입니다. 실패를 뒤집는 통과에는 실제 사용자 지시·원문·제목에 존재하는 인용을 요구합니다. 모의 검사에는 허위 인용 거부와 음성 판정 유지 사례가 포함됩니다.

평문 최종 검토 v2는 원문 식별 정보와 추가 근거도 전달하며, 재독이 필요하면 원문 제공 함수를 `reread: true`로 다시 호출하고 재검토합니다. 해소되지 않은 불확실성은 통과로 처리하지 않습니다. 이미지가 없는 평문에 PDF 이미지가 있다고 가정하지 않으며, 이전 버전의 최종 판정은 보관한 뒤 새 기준으로 다시 검토합니다. 실제 서버의 로드된 컨텍스트보다 큰 예산은 사용하지 않고 실행마다 모델 관찰 기록을 추가 보관합니다.

`eval-agentic-document-pdf-controls`는 실제 저장된 PDF 그림 구간과 원본 이미지를 사용해 정상 본문, 본문 누락, 근거 없는 문장 추가 사례를 대조합니다. `DOCUMENT_PDF_ROOT`, 별도 `DOCUMENT_CONTROL_ROOT`, `DOCUMENT_CONTROL_SECTION` 및 선택적인 `DOCUMENT_CONTROL_PAGE`를 지정하고 빌드된 스크립트를 Electron Node 실행기로 실행합니다. 변형은 요청 payload에만 존재하며 원문과 저장 Wiki는 바꾸지 않습니다. 텍스트 대조 시험이 통과해도 이미지 포함 음성 사례가 실패하면 그 모델의 해당 경로 판정은 최종 검증에 사용하지 않습니다.

`DOCUMENT_CONTROL_VARIANTS`에 `{savedWikiHash, cases:[{id, oldText, newText, direction, expected}]}` JSON을 지정하면 특정 연결 대상 변경이나 관계 문장 삭제처럼 작은 의미 변화를 추가로 검사합니다. `oldText`는 해당 저장 버전에 정확히 한 번 있어야 하며, 실제 Wiki는 수정하지 않습니다. 최종 검토와 같은 일반 양방향 판정 및 시각 관계 판정 경로를 사용합니다. 정상 자료의 통과와 잘못된 자료의 거부를 함께 확인해야 하며, 한 종류의 큰 오류만 거부한 것을 세부 관계 검증의 성공으로 취급하지 않습니다.

시각 관계의 누락 검사는 Wiki를 보여주지 않은 별도 호출에서 원본 그림의 관계 목록을 먼저 만듭니다. 다음 호출은 목록의 각 항목을 정확히 한 번 판정하고 실제 Wiki 인용을 제시해야 합니다. 장식뿐인 요소는 LLM이 이유와 함께 별도 분류할 수 있지만, 관계 항목을 응답에서 건너뛰거나 근거 없는 인용으로 통과시킬 수 없습니다. 의미 판정은 LLM이 담당하고, 소프트웨어는 항목 대응·인용 존재·판정 일관성과 원본 이미지 전달을 검사합니다.

PDF 고해상도 재독에는 `pdfplumber`가 설치된 Python이 필요합니다. 실행 파일은 `DOCUMENT_PDF_PYTHON`, 평가 폴더의 로컬 `evaluation-runtime.json`에 지정한 `pythonExecutable`, PATH의 `python` 순서로 선택합니다. 개인 컴퓨터의 절대 경로를 공용 평가 코드에 넣지 않습니다. 문서 스모크의 선택적인 실제 텍스트 구간 검사는 `DOCUMENT_EVAL_SOURCE`를 지정한 경우에만 수행합니다.
