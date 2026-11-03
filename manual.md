# 개인 기록 (Private Archive) 사용 매뉴얼

### Agentic 검증 방안과 재작업

등록된 검증 방안이 없으면 검증 루틴과 검증 실패에 따른 재작업을 실행하지 않습니다. 검증은 미실행으로 기록하며, 미등록이나 PASS 부재만으로 작업 미완료를 판정하지 않습니다. 실제 구현·산출물 누락에 대한 완료 확인은 유지합니다.

검증을 수행할 때는 LLM이 `verification_plan`으로 검증 방안을 먼저 등록합니다. 실제 프로젝트 설정·검사 코드를 확인한 뒤 목적, 실행 절차, 명령과 작업 폴더, 관찰 가능한 PASS 조건, 선정 근거와 필요한 출력을 지정해야 합니다. 동작 검사는 assertion을 가진 코드로 실행하며, 설명이나 PASS 출력문만으로 통과할 수 없습니다. 검증 탭에서 등록된 방안과 실제 결과를 확인할 수 있습니다.

등록 후 같은 명령·작업 폴더에서 정상 종료하고 종료 코드 0과 모든 필수 출력을 충족해야 PASS입니다. 실패하면 LLM이 해당 실행의 원인과 다음 조치를 기록하고 요청 범위에서 수정·재검증합니다. 모든 필수 검사가 현재 코드에서 PASS이면 종료합니다. 관련 파일이 바뀌면 재검증이 필요하고, 이전 실행·원인 분석 이력은 보존됩니다. 같은 실패가 코드 변화 없이 3회 반복되면 진행 불가로 중단합니다. 실행 환경 누락은 성공으로 표시하지 않습니다. 실패 결과 보고만 요청한 작업은 코드를 자동 수정하지 않습니다. 문서의 의미 보존 검사는 기존 원문·수정본 비교를 사용합니다.


- 문서 기준일: `2026-10-17`
- 관련 문서: [README](./README.md), [PRD](./prd.md)

## 1. 준비와 설치

### 1.1 필요한 도구

- Node.js 22.13 이상(22.x) 또는 24.x 이상. 현재 잠금 의존성의 `pdfjs-dist`가 `>=22.13.0 || >=24`를 요구하며 이번 검증은 Node 24에서 수행했습니다.
- npm
- Windows에서 native module prebuild를 받지 못하는 환경이라면 Python 3, Visual Studio Build Tools C++ 도구

현재 프로젝트는 Electron 41, TypeScript, `better-sqlite3`, LanceDB, Transformers.js를 사용합니다. native module이 Electron ABI와 맞아야 하므로 설치 후 문제가 생기면 native rebuild를 다시 실행합니다.

### 1.2 의존성 설치

저장소 루트에서 실행합니다.

```bash
npm install
```

설치 과정에서 다음 작업이 자동으로 실행됩니다.

- TypeScript 빌드
- `better-sqlite3` 등 native dependency 재빌드

native module 관련 오류가 있으면 아래 명령을 실행합니다.

```bash
npm run rebuild:native
```

### 1.3 빌드 확인

```bash
npm run build
```

채팅 Markdown viewer만 수정한 경우에는 아래 명령으로 해당 번들을 갱신할 수 있습니다.

```bash
npm run build:chat-viewer
```

### 1.4 앱 실행

```bash
npm run start
```

`npm run start`는 빌드를 먼저 실행한 뒤 Electron 창을 엽니다.

## 2. 첫 실행 설정


### 2.1 Admin으로 이동

왼쪽 메뉴에서 `Admin`을 선택합니다.

Admin은 여러 section으로 나뉩니다.

- `연결`: Base URL, token, 모델 목록
- `RAG`: retrieval, context, semantic vector
- `History`: 대화 저장소 검토
- `고급`: API timeout, logging, reverse packing

`연결` section에는 `API Paths` 카드도 있습니다. 여기에서 로컬 Provider route와 upstream 모델 catalog 매핑 경로를 한곳에서 바꿀 수 있습니다.

### 2.2 Base URL 입력

upstream 서버 주소를 입력합니다.

예:

```text
http://127.0.0.1:11434
http://192.168.50.23:8080
http://192.168.50.23:8080/proxy
```

앱은 Base URL을 endpoint를 제외한 서버 기준 URL로 취급합니다. Workspace나 Wiki materialize 등은 이 값 뒤에 `apiPaths.upstreamChatCompletionsPath`를 붙이고, 모델 목록은 `apiPaths.upstreamModelCatalogPath`를 붙여 조회합니다. 설정 저장이나 앱 시작은 잘못된 Base URL 때문에 차단하지 않습니다.

모델 목록 조회에 쓰는 endpoint 매핑은 Admin `API Paths`의 `Upstream chat`, `Upstream models` 값으로 결정됩니다. Open WebUI를 사용할 때는 이 두 값을 `/api/chat/completions`, `/api/v1/models`로 직접 설정합니다.

모든 upstream chat-completion은 프로세스 전체에서 하나인 FIFO client를 거칩니다. Chat, RAG, Wiki materialize, 분석·압축, Agentic을 합쳐 한 번에 요청 하나만 실행하며, 나머지는 Promise queue에서 순서대로 대기합니다. 모든 completion 요청은 upstream에 `stream: true`로 전송되고 요청마다 새 연결을 사용합니다. client는 `[DONE]` 또는 응답 끝까지 받은 뒤 그 연결을 닫아야만 다음 요청을 시작합니다. 일반 Chat에서 `Stream`을 끈 경우에도 이 내부 규칙은 같고, 사용자에게 반환하는 응답 형식만 JSON입니다.

Agentic은 모델의 토큰 윈도우와 별도로 upstream 요청 JSON 전체에 **1 MiB(1,048,576바이트)** 상한을 적용합니다. 메시지, 파일 쓰기 인자, reasoning, 도구 정의와 JSON 이스케이프를 포함한 UTF-8 크기를 검사합니다. 작업공간 런타임은 상한 초과 시 전송 전에 기존 이력을 컴팩션하고, 모델 용량을 모르는 경우에도 같은 바이트 검사를 수행합니다. 최신 사용자 지시와 시스템 지시는 보존하며, 원래 대화는 로컬 세션 DB에 남습니다. 압축 후 요청, provider/protocol fallback, LLM 요약 요청도 상한을 넘겨 전송하지 않습니다. nginx의 HTML 응답을 포함한 HTTP 413도 같은 용량 복구 경로로 처리합니다. 필수 입력 자체를 줄일 수 없으면 `upstream_input_too_large_after_history_reset`으로 종료합니다.

`stream: true`는 응답을 나눠 받는 설정이며 요청 JSON 크기를 줄이지 않습니다. 아래 파일 쓰기 분할 옵션도 한 번에 생성할 파일 내용만 제한하므로 누적 이력의 요청 바이트 검사와 함께 적용됩니다.

요청이 **768 KiB**를 넘으면 오래된 문맥 정리를 시작하고 **512 KiB 이하**를 목표로 줄입니다. 최신 사용자 지시·시스템 지시 때문에 목표까지 줄이지 못할 수 있으며, 최종 1 MiB 상한은 항상 적용됩니다. 원문은 로컬 DB에 보존하고 LLM에는 작업 요약, 최근 대화와 필요한 근거만 보냅니다. 압축해도 세션 ID는 유지되며 재시작 시 활성 문맥 체크포인트와 이후 메시지를 복원합니다. 완료된 큰 도구 호출은 결과·파일 경로·해시·원문 참조로 대체하고, 아직 읽지 않은 최신 결과와 승인 대기 호출은 보호합니다. 성공한 파일 쓰기는 최신 결과라도 실행 확인 정보를 남기면서 큰 인자를 외부화할 수 있습니다.

`session_search`는 현재 대화에서 압축된 원문과 도구 인자까지 검색합니다. `session_read`는 검색된 `message_id`의 `content`, `tool_calls`, `reasoning`을 기본 4,000자/최대 8,000자씩 읽으며 `next_offset`과 이웃 메시지 ID를 제공합니다. offset은 JavaScript 문자열의 UTF-16 위치이고, `read_tool_result`의 행 번호와 다릅니다. 기본 검색 범위는 현재 작업공간이며 `all_profile`을 명시하면 프로필 전체를 조회합니다. 취소된 턴은 원문 보관만 하고 활성 문맥과 검색 결과에서 제외합니다.

긴 LLM 응답이 실행 중이면 뒤의 LLM 작업은 의도적으로 기다립니다. 이 대기는 Node.js event loop를 동기적으로 막지 않으므로 renderer IPC, 로컬 파일·도구 실행, Wiki/MCP 검색 같은 비-LLM 작업은 계속 진행할 수 있습니다. 모델 catalog, embedding, Electron IPC, main-to-embedded-provider loopback 통신은 이 FIFO에 포함되지 않습니다.

### 큰 파일 응답에서 연결이 끊기는 환경

관리자 **AI 연결**에서 **파일 쓰기 분할 사용**과 **호출당 파일 내용 최대 길이**를 지정합니다. 기본값은 켜짐 / 4,000자이며, 256~64,000자 사이에서 설정할 수 있습니다. 기존 설정 파일에 명시된 꺼짐 값은 유지합니다. 설정 키는 `upstream.fileWriteChunkingEnabled`, `upstream.fileWriteChunkMaxChars`입니다. 저장 후 시작하는 에이전트 실행부터 현재 upstream 연결의 모든 모델에 적용됩니다.

분할 모드에서는 모델에게 응답마다 도구 호출 하나와 파일 조각 하나만 생성하도록 지시합니다. `write_file`은 `write_id`, 0부터 시작하는 `chunk_index`, 마지막 조각의 `final: true`로 파일을 완성합니다. 조각은 런타임 데이터 폴더에 임시 보관하며 마지막 조각까지 받기 전에는 대상 파일을 변경하지 않습니다. 같은 조각의 재전송은 중복 저장하지 않고, 기존 승인·경로 제한과 변경 충돌 검사를 유지합니다. 로컬 및 SSH 작업공간에 적용됩니다.

파일 도구가 있는 모델 요청의 스트림이 끊기거나 크기 제한을 어기면 같은 요청의 조각 한도를 최대 두 번 절반으로 줄여 재시도합니다(기본 4,000 → 2,000 → 1,000자). 줄인 값은 해당 연결·세션에서 15분간 유지합니다. 인증 실패와 사용자 취소는 이 재시도를 하지 않습니다. 프롬프트와 도구 스키마로 생성량을 유도하는 기능이므로 프록시를 지나는 실제 응답 바이트 크기를 보장하지 않습니다. JSON·SSE·reasoning에 필요한 공간은 별도이며, 일반 최종 답변을 지정 길이에서 자르지 않습니다.

### 2.3 Token 저장

Bearer token이 필요한 서버라면 token 영역에 값을 입력하고 저장합니다.

중요:

- token은 `data/app-config.json`에 저장되지 않습니다.
- token은 `data/secrets/openwebui_token_<profile>.bin`에 암호화 저장됩니다.
- profile ID를 바꾸면 profile별 token 파일도 달라집니다.

### 2.4 모델 동기화

`모델 동기화`를 눌러 모델 catalog를 가져옵니다. catalog에서 기본 모델을 선택하고 설정을 저장합니다.

모델 catalog에는 가능한 경우 다음 정보가 표시됩니다.

- model id와 label
- context window
- max output tokens
- parameter size, quantization, family
- supported parameters
- tool call 전략
- JSON mode, temperature, reasoning 관련 추정값

모델별 profile은 OpenAI-compatible API 차이를 줄이는 데 사용됩니다. 예를 들어 일부 모델은 `max_tokens`를 생략하거나, native tool call 대신 JSON fallback을 사용합니다.

## 3. 화면별 사용법

## 3.1 Workspace

Workspace는 질문하고 답변을 받는 기본 작업 화면입니다.

### 대화 모드

1. 왼쪽 메뉴에서 `Chat`을 선택합니다.
2. 입력창 아래에서 모델을 선택합니다.
3. 저장된 지식을 참고하려면 `내 지식 사용`을 켭니다.
4. 필요하면 `대화 설정`에서 참고 자료 수와 실시간 표시를 조정합니다.
5. 질문을 입력하고 전송합니다.

대화 모드의 주요 옵션:

| 옵션 | 설명 |
| --- | --- |
| `모델` | 현재 대화에 사용할 upstream model |
| `Stream` | 응답 streaming 여부 |
| `RAG` | Wiki와 허용된 MCP 데이터 검색 context 삽입 여부 |
| `통합 근거 Top-K` | 최종 context에 넣을 Wiki+MCP 근거 수 |
| `표준` (`balanced`) | 기본 Top-K 25 |
| `넓게` (`deep`) | 기본 Top-K 30 |
| `좁게` (`fast`) | 기본 Top-K 8 |

전송하면 앱은 다음 순서로 동작합니다.

1. 마지막 사용자 질문을 retrieval query로 사용합니다.
2. Wiki page와 허용된 읽기 전용 데이터 MCP를 동시에 검색합니다.
3. context budget에 맞게 문서를 고릅니다.
4. system message 뒤에 RAG context를 삽입합니다.
5. upstream chat completions endpoint로 요청합니다.
6. streaming이면 delta를 받아 화면에 표시합니다.
7. 응답과 RAG trace를 history에 저장합니다.

### 초안과 확대 작성

질문, 첨부 파일, 선택 범위와 입력창·답변의 읽던 위치는 대화별로 보존됩니다. `대화 목록`, `새 대화`, 출처 탭, 다른 화면으로 이동해도 같은 앱 실행 세션 안에서는 돌아와서 이어 쓸 수 있습니다. 아직 보내지 않은 내용이 있는 대화는 목록에 `작성 중`으로 표시되고 검색할 수 있습니다. `대화 설정`의 `입력과 첨부 비우기`는 현재 대화의 초안만 지웁니다. 초안은 메모리에 보관하므로 앱을 종료하거나 다시 시작하면 복원되지 않습니다.

`확대 작성`을 누르면 같은 입력창을 넓혀 편집할 수 있습니다. `접기` 또는 Escape로 답변 화면으로 돌아옵니다. Enter는 전송, Shift+Enter는 줄바꿈이며, 한글 조합 중 Enter·Escape는 전송이나 접기로 처리하지 않습니다. 응답 생성 중에도 다음 질문을 작성할 수 있고, 현재 응답이 끝난 뒤 전송할 수 있습니다. 이때 전송 버튼은 현재 응답을 `중지`하는 역할을 합니다.

Knowledge에서 `Chat으로 질문`을 선택하면 기존에 작성하던 내용을 보존하고 새 질문 초안을 엽니다. 요청이나 첨부 처리 중에는 전달이 보류되며 Knowledge의 질문은 그대로 남습니다.

### 답변 읽기와 코드

일반 문단과 질문 입력은 같은 읽기 축을 사용합니다. 넓은 표와 도식은 답변 영역의 폭을 더 사용하며, 긴 표·코드는 블록 안에서 가로로 스크롤합니다. Chat 코드 상단의 `복사`는 코드 원문을 복사하고, `줄바꿈`과 `넓게 보기`는 해당 코드의 표시만 바꿉니다. HTML 코드에는 기존 브라우저 미리보기 동작도 제공됩니다.

### 파일 첨부

Chat 입력창의 `첨부` 버튼, Agentic의 `첨부·모드` 메뉴 또는 클립보드 붙여넣기로 파일을 추가할 수 있습니다. 한 요청에는 최대 4개를 첨부합니다. Chat은 파일을 한 줄로 요약하며 `첨부 N개 보기`에서 전체 파일명과 개별 제거 버튼을 확인할 수 있습니다. 일부 파일 처리에 실패하면 성공한 첨부는 유지하고 실패한 파일을 안내합니다.

| 종류 | 입력 제한 | 처리 방식 |
| --- | --- | --- |
| 이미지 | PNG/JPEG/WEBP, 파일당 최대 8 MiB | renderer가 최대 1536px·약 700 KiB JPEG로 축소하고 `data/attachments/chat/`에 SHA-256 이름으로 저장 |
| 텍스트·코드 | 파일당 최대 1 MiB, UTF-8 기반 text | binary 여부를 검사하고 전체 내용을 `<attached_file>` block으로 prompt에 삽입 |

텍스트 첨부는 Markdown, JSON/JSONL, CSV/TSV, HTML/CSS, JavaScript/TypeScript, Python, Java, C/C++, C#, Go, Rust, Ruby, PHP, shell/PowerShell, SQL, YAML, XML, 로그와 일반 text 계열을 지원합니다. 이미지 part를 실제로 이해하려면 선택한 upstream 모델이 vision/image input을 지원해야 합니다.

첨부가 있는 Chat 요청에는 `사용 자료: 첨부 N개`가 표시되며 해당 요청은 지식 검색을 사용하지 않습니다. 마지막 첨부를 제거하면 원래의 `내 지식 사용` 선호가 복원됩니다. 첨부 해석과 Wiki/MCP 근거 검색이 모두 필요하면 먼저 첨부 내용을 질문한 뒤 별도의 RAG 질문으로 이어가세요. 이미지 metadata와 저장 경로는 history에 남지만, 원본 8 MiB 파일 자체가 그대로 저장되는 것은 아닙니다.

### 대화 내 찾기

Chat과 Agentic 대화 상단의 `찾기`를 누르면 현재 화면에 렌더링된 메시지 안에서 검색할 수 있습니다. Enter 또는 아래쪽 버튼은 다음 결과, Shift+Enter 또는 위쪽 버튼은 이전 결과로 이동합니다. 이 기능은 thread 목록을 검색하는 sidebar 검색과 별개입니다.

### Citation 확인

답변에 `[D1]`, `[D2]` 같은 citation이 있으면 클릭할 수 있습니다. Wiki citation은 근거 문서로 이동하고, MCP citation은 server/tool/source URI metadata를 표시합니다.

Citation audit는 다음을 요약합니다.

- 사용 가능한 citation ID
- 답변에서 사용된 citation ID
- 존재하지 않는 citation ID
- citation이 없는 factual sentence 후보
- coverage 비율

이 audit는 문장 수준의 엄밀한 검증이 아니라 휴리스틱 기반 점검입니다.

### Chat 답변을 Wiki에 선택적으로 저장

재사용할 가치가 있는 assistant 답변은 해당 답변의 `Wiki에 저장`을 눌러 Wiki draft로 열 수 있습니다. 이 기능은 답변을 자동 저장하지 않습니다.

1. assistant 답변에서 `Wiki에 저장`을 선택합니다.
2. 제목, Wiki Path, 요약과 렌더링된 `미리보기`를 검토합니다. 본문을 수정하려면 `Markdown` 탭을 선택하고, 수정 후 `미리보기`로 다시 확인합니다.
3. 답변 인용에서 찾은 출처 또는 Wiki 연결 후보를 확인하고 필요한 항목만 선택합니다.
4. 관리 방식(`hybrid`, `human_curated`, `llm_managed`)을 선택합니다.
5. `검토한 내용으로 Wiki 저장`을 눌러 명시적으로 저장합니다.

저장·취소 버튼은 창 하단에 유지되고 긴 폼은 본문만 스크롤합니다. 저장 실패 안내는 검토 창 안에 표시되며 수정 내용과 선택한 출처는 재시도할 때 유지됩니다. 연결 출처를 선택하거나 해제해도 본문 문구는 바뀌지 않습니다. Escape로 닫으면 원래 `Wiki에 저장` 버튼으로 포커스가 돌아갑니다. 저장에 성공하면 해당 Wiki의 읽기 화면으로 이동합니다.

저장 전에는 Knowledge DB가 바뀌지 않습니다. citation Source가 없는 답변도 독립 Wiki로 저장할 수 있지만, 사실성 lint와 source 연결은 사용자가 별도로 보완해야 합니다.

### 응답 중단

응답 중에는 중단 버튼으로 provider request를 abort할 수 있습니다. streaming 중단 시 이미 표시된 내용은 pending message로 정리되고, 완료된 응답은 history에 저장됩니다.

### History와 thread

대화는 `data/llm_wiki.sqlite`의 SQLite 테이블에 thread 단위로 저장됩니다. 기본 실행 모드는 디스크 기반 SQLite 파일 모드이며, WAL과 maintenance를 통해 장기 저장 데이터를 관리합니다.

- 최근 thread 목록이 Workspace sidebar에 표시됩니다.
- 마지막 active thread ID는 history store와 `localStorage`에 best-effort로 저장됩니다.
- Admin의 History section에서 저장된 message와 metadata를 확인할 수 있습니다.
- DB maintenance는 오래된 `wiki_events`, history thread/message를 정책에 따라 정리한 뒤 compact 저장할 수 있습니다.

## 3.2 Knowledge

Knowledge에서는 Wiki만 관리합니다. 기존 Wiki의 경로·링크·첨부 자료는 유지되며, 별도의 Source 목록이나 Source 저장 단계는 없습니다. 이전 버전의 보관 자료는 호환성과 백업을 위해 유지됩니다. 구버전 원문 인용을 누르면 공통 인용 보기에서 읽기 전용으로 확인할 수 있습니다.

### Wiki 읽기와 편집

왼쪽에서 전체 지식, 즐겨찾기, 최근 열람 또는 컬렉션을 선택합니다. 컬렉션을 펼칠 때 바로 아래 한 단계의 목록을 가져오며, 문서가 많으면 `문서 더 보기`로 이어서 불러옵니다. `기본 컬렉션`에는 최상위 Wiki가 표시됩니다.

검색어를 입력하고 Enter를 누르면 제목·본문을 검색합니다. 문서를 열면 본문과 목차·관련 Wiki를 볼 수 있습니다. `편집`을 누르면 새 Wiki와 같은 편집기가 열립니다. 제목과 본문을 수정하고 `Wiki 저장`을 누르세요. 문서 정보의 태그·요약은 선택 사항입니다.

컬렉션의 관리 메뉴와 문서의 이동 메뉴로 위치·순서를 바꿀 수 있습니다. 문서 ID와 기존 링크는 유지됩니다. 창이 좁으면 탐색기는 필요할 때 여는 패널로 바뀝니다.

기존 검토 상태로 기본 검색에서 제외된 문서는 읽기 화면에 안내가 표시됩니다. 내용을 확인하고 편집기에서 저장하면 검색에 반영됩니다. 다른 창에서 먼저 수정한 문서는 충돌을 안내하며 덮어쓰지 않습니다.

### RAG 검색

Knowledge 상단의 **검색 옵션 → 검색 방식 → RAG 검색**을 선택하고 검색어를 입력한 뒤 Enter 또는 검색 버튼을 누릅니다. 일반 검색은 기본값으로 유지되며, 모드를 바꿔도 기존 검색어·필터·정렬과 RAG 결과 페이지를 보존합니다.

RAG 검색은 Chat과 같은 검색 엔진, 현재 Chat의 참고 자료 수(Top K), Wiki 최신성 정책, 허용된 MCP와 출처별 제한을 사용합니다. 기본 참고 자료 수는 설정의 `rag.docTopKDefault`(기본 25, 허용 1~100)입니다. 저장된 Top K는 유지하며 표준 preset은 25개입니다. KB의 컬렉션·태그 필터는 RAG 검색에 적용하지 않습니다. Raw·시스템 문서와 충돌 문서는 Chat과 동일하게 제외합니다.

결과는 답변 생성을 위한 문맥 조립 전의 통합 검색 순서로 표시합니다. LLM 답변을 생성하지 않으며, 10개씩 페이지를 나누어 최대 Top K개까지만 열람합니다. 페이지 이동은 재검색하지 않습니다. `검색 결과 N개`는 이번 검색에서 반환된 수이며 KB 전체의 일치 문서 수가 아닙니다.

Wiki 제목을 누르면 기존 문서 뷰어로 이동합니다. **근거와 출처 보기**에서 검색에 사용된 구절과 MCP 출처를 확인할 수 있습니다. 검색 취소 버튼 또는 검색창의 Escape로 진행 중인 요청을 중단할 수 있습니다. 일부 검색 경로가 시간 내 완료되지 않으면 부분 결과 안내와 확보한 근거를 표시합니다. 검색 시간 예산은 Chat과 동일한 1,900ms이며 전체 화면 응답 시간을 보장하는 값은 아닙니다.

### 새 Wiki와 공통 편집기

상단 `새 Wiki`를 누르면 제목과 본문을 바로 입력할 수 있습니다. 자료로 시작하려면 편집기 상단 `가져오기`를 누릅니다. 선택한 컬렉션에 저장하며, 컬렉션을 선택하지 않으면 기본 컬렉션에 저장합니다.

- **직접 작성:** 제목과 Markdown 본문을 입력합니다. `미리보기`로 확인하고 바로 저장할 수 있습니다.
- **가져오기:** PDF·DOCX·Markdown·HTML·TXT·PNG·JPEG·WebP·GIF 파일, 공개 인터넷 주소 또는 붙여넣은 내용을 같은 편집기로 가져옵니다. 여러 파일을 선택하거나 끌어놓으면 문서별로 순차 생성·검수하고 결과를 확인해 저장할 수 있습니다.
- **AI로 정리:** 입력한 내용이나 가져온 내용을 바탕으로 Admin에 설정된 모델이 Wiki 초안을 작성합니다. 도구 패널의 `정리 요청`에 원하는 구성을 적고 `정리하기`를 누릅니다. 요청은 비워 두어도 됩니다. 여러 Wiki가 필요하면 초안 목록이 표시됩니다.
- **검토와 저장:** AI 결과도 제목·본문·태그·요약을 바로 수정합니다. 필요하면 `AI 적용 전으로 되돌리기`를 선택합니다. 여러 초안은 문서 정보에서 저장 제외 또는 다음 Wiki와 합치기를 할 수 있습니다. 최종 `Wiki 저장` 한 번으로 반영하며 페이지별 승인 단계는 없습니다.

AI 정리·문서 정보·가져온 내용은 필요할 때 여는 도구 패널입니다. 작은 창에서는 본문과 도구를 전환하며, `본문으로`를 누르거나 Escape 키를 누르면 편집으로 돌아갑니다. 저장 버튼은 항상 창 하단에 표시됩니다.

직접 작성 중인 내용은 이 기기의 초안으로 자동 보관됩니다. 가져온 내용과 AI 초안은 로컬 작업으로 보관되며, `초안 목록`에서 이어서 엽니다. `나중에 이어서` 또는 닫기를 눌러도 저장한 초안은 유지됩니다. 생성 중 창을 닫아도 작업은 계속되며, 앱이 종료되면 목록에서 재개합니다. 재시작만으로 모델을 자동 호출하지 않습니다.

### 문서 가져오기와 자동 Wiki 구성

가져온 내용을 편집기에서 바로 수정한 뒤 저장하거나 `AI로 정리`할 수 있습니다. 변환 경고나 연결되지 않은 이미지가 있으면 내용을 확인하고 필요한 이미지를 연결하세요. `가져온 내용`는 필요할 때만 여는 참고 패널입니다.

AI에 제공된 원문 전체를 한국어 Markdown으로 재작성하도록 지시합니다. 요약·축약하거나 부수적인 내용이라는 이유로 생략하지 않습니다. 원문의 모든 절·문단·표 행과 값·수식·코드·예제·캡션·각주·부록·참고문헌과 불확실성을 보존합니다. 원문 자체의 초록과 결론은 유지하며 별도 개요·요약·결론을 만들지 않습니다. 이미 한국어인 부분은 내용을 유지하고 필요한 Markdown 형식만 정리합니다. 한 응답으로 완성하기 어렵다면 원문 순서의 연속 범위를 빠짐없이 계획해 순차 작성합니다. 작성 범위 수는 최종 Wiki 편수가 아닙니다. 완성된 본문을 그대로 연결해 메타데이터를 포함한 실제 토큰 수가 20,000 이하면 한 편으로 묶고 초과할 때만 나눕니다. 편수를 강제하거나 한 편에 맞추기 위해 내용을 줄이지 않습니다. 각 범위와 편은 내용을 구별할 수 있는 제목을 사용합니다. 20,000토큰은 상한이며 모델 출력 한도가 더 작으면 그 한도를 따릅니다. 요약 필드는 생성 응답에 필요하지 않으며 기존 문서나 수동 입력의 요약 정보는 보존합니다. 생성 중에는 진행 상황과 중지 버튼을 표시하고, 오류 시 완료한 초안을 보관해 재개할 수 있습니다. 새 Source 문서를 만들지 않으며 저장한 Wiki가 검색과 채팅의 근거가 됩니다.

신규 Wiki 생성·원문 대조에는 `rag.upstreamMaxBytes` 등 채팅용 바이트 제한(예: 33KB)을 적용하지 않습니다. 별도의 100KB 요청·100K 컨텍스트 상한도 제거하고, 로드된 모델의 실제 컨텍스트(확인할 수 없으면 모델 설정) 안에서 출력 토큰과 여유 공간을 확보합니다. LM Studio에서는 이미 로드된 모델의 토크나이저와 채팅 템플릿으로 입력·병합 크기를 측정합니다. 토크나이저를 사용할 수 없으면 보수적인 UTF-8 바이트 상한을 사용하고 여러 범위의 병합 제한을 알립니다. 입력이 들어가면 전체 원문을 한 번에 전달하고 검수도 원문과 전체 Wiki 묶음을 함께 비교합니다. 재시도·재분할이 없으면 단일 생성은 2~4회, N개 작성 범위는 N+2~N+4회 호출입니다. 전체 검수 뒤 위험 후보를 최대 한 번에 묶어서 확인하고, 확정 후보가 있으면 짧은 인용 쌍만 한 번 더 재판정합니다. 후보별 호출이나 자동 재작성은 하지 않습니다. 전체 검수와 후보 확인 응답은 최대 6,144토큰입니다. 짧은 재판정은 최대 4,096토큰이며 별도 추론을 활성화하지 않습니다. Wiki당 20,000토큰 상한과 서버 자체의 컨텍스트·수신 크기 제한은 그대로 적용됩니다.

작성이 끝나면 원문과 생성한 Wiki 전체를 함께 보내 완전성과 번역의 충실도를 검수합니다. 모든 절·표·예제·각주·참고문헌을 대조해 누락·오역·수치와 조건의 변경·불확실성의 왜곡·근거 없는 추가를 확인합니다. 핵심 결론이 유지되더라도 빠진 정보를 지적하도록 하며, 검수 중 본문은 다시 쓰지 않습니다. 검수 응답의 summary는 짧은 검수 판정이며 문서 요약이 아닙니다. 내용 검수에서 문제를 확인하고 수정하거나 저장할 수 있습니다. 본문이나 문서 정보를 바꾸면 이전 검수는 미검수로 표시됩니다. 신규 생성과 검수는 실제 모델 컨텍스트와 출력 예산을 사용하며 원문이나 Wiki가 들어가지 않을 때만 범위를 나눕니다. 부분 검수는 전체 누락·중복 확인의 한계를 표시합니다. 서버 오류나 잘못된 검수 응답은 검수 완료로 취급하지 않습니다.

생성 요청의 토큰 상한과 완료 여부를 확인하며, 잘린 응답은 저장 가능한 Wiki로 만들지 않고 더 작은 분할 계획을 요청합니다. 편집·병합 후에는 이전 생성 한도가 무효가 됩니다. 자동 병합은 실제 토큰 측정 기록을 보관합니다. 수동 편집·수동 병합에는 동기 검증을 사용하므로 UTF-8 바이트 수로 토큰의 보수적인 상한을 확인하므로 실제로 20,000토큰 이하인 긴 편집본도 크기 확인 안내가 나올 수 있습니다. 이 경우 내용을 줄이거나 AI로 다시 생성하세요. 구형 초안은 기존 검수 이력과 호환됩니다.

`내용 검수`는 선택한 Wiki의 결과만 표시합니다. `근거 보기`로 원문 구간을 확인하고 `본문 위치로`로 해당 내용을 편집할 수 있습니다. `이 Wiki 다시 검수`는 원문과 현재 내용을 대조하며 본문·제목·요약·태그를 바꾸지 않습니다. 저장한 뒤에는 `문서 관리 → 내용 검수`에서 기록과 마지막 검수 시점을 확인합니다. 저장 후 편집했다면 이전 결과임을 표시합니다. 중단된 작업의 `완료한 초안 편집`은 별도 초안을 만들며 원래 작업은 재개할 수 있도록 남겨 둡니다.

PNG·JPEG·WebP·GIF 이미지는 원본과 표시용 이미지를 보관합니다. GIF 미리보기와 분석에는 첫 프레임을 사용합니다. Word의 머리글·바닥글, 도형·수식·OLE, 병합 표와 문서 배치는 완전히 재현되지 않을 수 있으므로 변환 경고를 확인하세요. Word 클립보드에서 제공한 이미지도 보관합니다.

PDF는 텍스트와 그림 영역을 분리하며 스캔 페이지는 이미지로 보관합니다. 암호화 PDF는 암호를 해제한 사본을 사용하세요. 다단 문서와 표는 읽기 순서를 확인해야 합니다. AI 정리 시 이미지 입력 모델이 이미지 설명과 판독 텍스트를 생성합니다. 작은 글자·표·수식의 판독 결과는 직접 확인하세요.

인터넷 가져오기는 공개 HTTP/HTTPS의 PDF·DOCX·UTF-8 텍스트·HTML을 지원합니다. 로그인 쿠키나 앱 인증 정보를 보내지 않으며 외부 이미지·링크 문서를 연쇄 다운로드하지 않습니다. 로그인이나 JavaScript가 필요한 페이지는 파일로 내려받아 가져오세요. 로컬·사설 주소는 차단하고 URL 쿼리와 fragment는 보관하지 않습니다.

### 이미지 관리

`관리 → 이미지 관리`에서 이미지 미리보기, 확대, 원본 내려받기, 사용 문서와 위치를 확인합니다. Wiki의 이미지 설명을 수정하거나 해당 위치의 이미지를 교체·연결 제거할 수 있습니다. 다른 자료를 사용하려면 새 Wiki에서 가져오기를 시작하세요. 한 위치를 바꾸어도 다른 문서의 이미지와 보관된 원문은 유지됩니다.

`미사용 파일 정리`는 살아 있는 문서·초안·원문 스냅샷·진행 중 백업이 참조하는 파일을 보호합니다. 참조가 사라진 파일은 7일 후 휴지통으로 옮기고, 7일 더 보관한 뒤 삭제합니다. 비정상 종료로 남은 임시 파일도 7일 유예 후 정리합니다. 구버전 원본과 연결된 Wiki의 스냅샷도 참조가 살아 있는 동안 보호합니다.

새 가져오기 경로의 운영 한도:

| 항목 | 한도 |
| --- | --- |
| 텍스트·변환된 원문 | UTF-8 4 MiB |
| HTML과 클립보드 첨부 합계 | 32 MiB |
| PDF·DOCX 원본 / 다운로드 | 50 MiB (텍스트 4 MiB, HTML 32 MiB) |
| PDF | 페이지 수 상한 없음. 그림 처리 페이지당 800만 픽셀·합계 2억 픽셀, 페이지당 100,000개 연산 |
| 다운로드 | 전체 120초, 무응답 20초, 리다이렉트 최대 5회, 창당 1개·앱 전체 2개 동시 실행 |
| 문서 파서 | 별도 프로세스, 120초·RSS 768 MiB 한도 |
| DOCX 압축 해제 | 512 MiB, 10,000개 항목 |
| 이미지 | 각 20 MiB, 4,000만 픽셀, 입력당 최대 500개 |
| 분할 결과 | 최대 200개 Wiki, 페이지당 기존 `wiki.maxWikiPageChars` 적용 |
| LLM 호출 | 실행당 최대 64회, 완료 구간 재사용 가능 |
| 이미지 분석 요청 | 이미지당 180초, JSON 재시도 포함 최대 3회, 요청 본문 기본 4 MiB |

PDF는 페이지 수로 거부하지 않고 순서대로 처리하며 페이지마다 렌더링 자원을 정리합니다. 원본 용량·변환 본문·그림 처리량·파서 시간·메모리 한도는 적용됩니다. PDF의 원본 페이지 수와 분할 결과인 Wiki 개수는 별개입니다.

`wiki.richImportEnabled`의 기본값은 `true`입니다. `app-config.json`에서 `false`로 설정하고 앱을 재시작하면 신규 가져오기·분석을 중단합니다. 기존 문서 읽기, 이미지 관리, 기존 초안 검토·반영, 백업·복원은 유지됩니다.

`wiki.imageAnalysisMaxRequestBytes`는 이미지 분석 요청의 JSON 본문 한도이며 기본값은 `4194304`(4 MiB), 허용 범위는 32 KiB–8 MiB입니다. Base64 이미지도 포함합니다. 이미지 요청은 이 한도를 사용하고 텍스트 분할은 기존 RAG 요청 한도를 사용합니다. 설정 변경 후 앱을 재시작하세요.

### 기존 Wiki와 첨부 자료

기존 Wiki는 공통 편집기에서 계속 수정할 수 있습니다. AI 정리 결과를 저장해도 기존 문서 ID와 경로를 유지합니다. 다른 창에서 수정한 경우에는 충돌을 안내합니다. 명시적으로 저장하기 전에는 기존 Wiki 본문을 바꾸지 않습니다.

기존 이미지와 첨부 자료, 이전 버전의 Source·근거 연결은 삭제하지 않습니다. 변환 작업의 입력과 이미지 연결은 초안 재개와 첨부 보존·백업에 사용되며 사용자가 별도로 관리할 필요가 없습니다. 일반 편집의 과거 본문 복원은 제공하지 않습니다.

자료 폴더는 `새 Wiki → 가져오기 → 폴더에서 Wiki 생성`에서 시작합니다. KB ZIP은 `관리 → 백업 복원`에서 원본 그대로 복원합니다.

### 자료 폴더에서 Wiki 생성

파일·여러 파일·URL·Word 붙여넣기·자료 폴더 모두 같은 LLM 생성·원문 대조 검수 흐름을 사용합니다. 자료 선택 후 원문을 초안에 보관하고 자동으로 한국어 Wiki를 작성합니다. 작성 범위와 최종 편수는 별개이며, 내용을 줄이지 않고 합친 결과가 Wiki당 20,000토큰을 넘을 때만 분할합니다. 가져오기 전용 요약이나 편수 강제는 없습니다. 모델·컨텍스트·타임아웃은 일반 Wiki 생성과 같은 앱 설정을 사용합니다.

폴더는 하위 폴더의 PDF·DOCX·Markdown·HTML·TXT·PNG·JPEG·WebP·GIF를 읽습니다. 한 번에 최대 200개 자료, 폴더 합계 512 MiB, 탐색 항목 10,000개까지 처리합니다. 폴더 밖의 파일과 심볼릭 링크는 따라가지 않습니다. Markdown의 로컬 이미지는 함께 보관하고 같은 폴더 내 문서 링크는 생성할 Wiki 경로로 연결합니다. 외부 이미지나 읽지 못한 첨부는 경고를 확인해야 생성을 진행합니다.

여러 자료는 순차 생성합니다. 완료된 초안은 `다음 자료`로 이동하며 확인하고 `Wiki 저장`으로 저장합니다. 저장 전에는 기존 Wiki와 검색 결과를 바꾸지 않습니다. 원문 추출 경고가 있는 자료는 확인 단계에서 대기합니다. 모델 오류·취소 시 원문과 완료된 결과를 보관하며 `이어서 진행`으로 재개합니다. 앱을 다시 열어도 초안 목록에서 작업을 찾을 수 있습니다.

KB ZIP은 Wiki 생성 대상에서 제외합니다. `관리 → 백업 복원`은 기존 방식대로 문서·이미지·검수 이력을 복구하며 LLM을 호출하지 않습니다. 파일을 끌어놓아도 생성하지 않고 백업 복원을 안내합니다.

### 오래된 지식 검토

KB 왼쪽의 `오래된 지식`은 마지막 유효 확인 후 기본 90일이 지난 Wiki를 오래된 순으로 보여줍니다. 확인 이력이 없는 문서는 수정일을 기준으로 합니다. 기간은 30·90·180·365일로 바꿀 수 있고 제목·경로 검색을 지원합니다. KB 전체에서 조회하며 한 페이지에 최대 100개를 표시합니다.

체크박스로 문서를 선택하거나 `현재 페이지 전체 선택`을 사용한 뒤 `선택한 문서 현재 유효함`으로 일괄 확인합니다. 확인일만 오늘로 갱신되어 목록에서 빠지며, 같은 기간이 지나면 다시 표시됩니다. 본문·수정일·revision·원문 변경/충돌 상태와 RAG 검색 포함 여부는 바뀌지 않습니다. 문서 제목으로 내용을 읽고 `오래된 지식으로` 돌아오면 선택과 검색 조건이 유지됩니다. 검색 조건이나 페이지를 바꾸면 선택은 초기화됩니다.

`선택한 문서 삭제`는 제목과 개수가 표시되는 확인창을 거쳐 선택한 Wiki를 영구 삭제합니다. 선택 이후 문서가 수정되거나 삭제되면 전체 일괄 작업을 중단하고 다시 선택하도록 안내합니다. 유효 확인일은 앱 재시작 및 KB ZIP 백업·복원 후에도 유지됩니다. 이 목록은 사용자 검토용이며 오래됐다는 이유만으로 문서를 검색에서 제외하지 않습니다.

### KB ZIP export/import

KB 상단의 `관리 → KB ZIP 내보내기`에서 저장 위치를 선택하면 Wiki 문서와 원문 스냅샷·첨부 자료를 하나의 `.zip` 파일로 저장합니다. 구버전 raw 문서와 출처 연결도 호환성을 위해 포함합니다. 좁은 화면에서는 상단 더보기(···) 아이콘으로 관리 메뉴를 엽니다. ZIP에는 `kb-export.json` manifest와 현재 `raw/**/*.md`, `wiki/**/*.md` 문서가 들어가며 과거 revision 본문은 포함하지 않습니다.

`관리 → 백업 복원`은 manifest가 있는 ZIP만 복원합니다. 파일을 선택하면 추가될 문서와 같은 경로의 기존 문서 수를 먼저 보여 줍니다. 기본 선택은 `기존 문서 유지`(skip)이며 기존 본문, claim, evidence, source link와 revision 메타데이터를 변경하지 않습니다. `백업 내용으로 덮어쓰기`를 선택한 경우에만 기존 문서와 revision/hash 메타데이터를 갱신합니다. 미리보기 후 파일이 바뀌면 다시 선택해야 합니다. Wiki source link와 evidence는 manifest에 기록된 revision/hash provenance를 그대로 복원하므로, export 당시 `갱신 필요`였던 관계가 import만으로 `최신`으로 위조되지 않습니다.

KB ZIP 복원에는 `wiki.maxRawSourceChars`와 `wiki.maxWikiPageChars`의 문서 작성 제한(기본 40,000자)을 적용하지 않으며, 본문 전체를 그대로 복원합니다. 기존 v1/v2 ZIP은 파일 크기와 항목별·전체 압축 해제 용량에 고정 상한을 두지 않습니다. 경로, manifest, 본문 크기 일치 여부와 CRC 검증은 유지합니다.

이미지나 원문 스냅샷이 있는 KB는 v3 ZIP으로 내보냅니다. `kb-format-v3` 형식 표식, manifest, 현재 문서·폴더·근거 관계, 참조 중인 원본 파일·이미지·표시용 이미지·원문 스냅샷을 포함합니다. 이미지 본문 참조는 `kb-asset:<SHA-256>`로 유지하며 복원 시 CRC·SHA-256·참조 관계를 검사하고 표시용 이미지를 다시 생성합니다. v3은 압축 해제 합계 8 GiB, 100,000개 항목, 본문·객체·manifest 각각 64 MiB 한도를 적용하며 ZIP64를 지원합니다. 이전 앱 버전은 v3 ZIP을 읽을 수 없습니다.

KB ZIP에는 미완료 가져오기 세션과 검토 중인 초안은 포함하지 않습니다. 작업 중 상태까지 보관하거나 버전을 되돌릴 때는 앱을 종료한 뒤 `llm_wiki.sqlite`와 `wiki_assets/`를 포함한 `data/` 전체를 함께 백업·복원하세요. 첫 스키마 확장 전 자동 생성되는 `data/backups/before-knowledge-*.sqlite`는 DB 사본이며 이미지 파일 전체 백업을 대신하지 않습니다.

v3 복원은 아카이브에서 최신이었던 관계와 동일한 원문 바이트가 함께 복원된 경우에만 로컬 revision을 연결합니다. 오래된 관계를 최신으로 바꾸지 않습니다. 본문과 DB 관계는 검증 후 한 트랜잭션으로 반영합니다.

Markdown folder import는 일반 `.md`를 Wiki page로 가져오는 기능이고, KB ZIP import는 raw/wiki 계층과 주요 metadata를 복원하는 기능입니다.

## 3.3 Admin

### 모델별 생성 설정

Admin → **AI 연결 → 선택 모델 생성 설정**에서 선택한 모델의 요청별 생성 옵션을 편집합니다. 서빙엔진을 알거나 선택할 필요가 없습니다. 여러 모델을 전환하며 편집한 초안도 함께 저장되고, 새 요청부터 적용됩니다.

| 설정 | 값 | 의미 |
| --- | --- | --- |
| Temperature (온도) | 빈칸 또는 `0`~`2` 사이의 숫자 | 응답의 무작위성을 조절합니다. 빈칸은 서버 기본값이며 `0`도 저장됩니다. 선택 모델 API가 temperature를 지원하지 않으면 숨깁니다. |
| 리즈닝 에포트 | 기본값 또는 지원 강도 | 모델 문서나 선택 모델의 API 메타데이터에 명시된 강도만 표시합니다. 지원 정보가 없으면 숨깁니다. |
| 리즈닝 버짓 | 빈칸, `0`, `-1`, 양의 정수 | 모델 API가 숫자 예산 필드를 지원한다고 명시한 경우만 표시합니다. `0`은 추론 중단 지원이 확인된 경우에만 허용합니다. `-1`의 의미는 API 필드에 따라 다릅니다. |
| 출력 및 추론 예산 | 빈칸 또는 양의 정수 | 모델 호출 1회에서 추론과 답변을 합친 최대 생성 토큰 수. 기본값은 요청 필드를 생략합니다. |

추론 강도는 모델이 지원하는 방식으로 추론 깊이를 조절합니다. 숫자 토큰 예산은 API의 생성 제어이며 모든 모델이 이해하는 공통 옵션은 아닙니다. 예를 들어 [Qwen3.8](https://huggingface.co/Qwen/Qwen3.8-27B)의 문서화된 강도는 `low`, `medium`, `xhigh`입니다. 모델 이름이나 `vllm` 같은 소유자 문자열만으로 숫자 예산을 지원한다고 간주하지 않습니다.

`thinking_token_budget`의 `-1`은 별도 추론 제한 해제를 요청하며, `reasoning_budget_tokens` 등의 `-1`은 API 기본 예산으로 안내합니다. 어느 경우도 무제한 생성을 보장하지 않으며 합산 예산·컨텍스트 크기·시간 제한을 해제하지 않습니다. 자동 이어쓰기나 Agentic 전체 실행의 누적 예산도 아닙니다. 추론 예산이 합산 예산 이상이면 답변이 잘릴 수 있습니다. 기존 **컨텍스트 윈도우**는 입력과 생성을 함께 수용하는 용량으로, 생성 예산과 다릅니다.

기본값에서는 해당 요청 필드를 생략합니다. **기본값으로 되돌리기** 후 저장하면 기존 고급 `defaultExtraBody`의 temperature와 추론 설정도 가려집니다. 요청별로 직접 지정한 값이 있으면 저장한 모델 설정보다 우선합니다. 내부 JSON 생성, Wiki 문서화, 대화 압축에는 작업별 제한이 우선합니다.

모델 카탈로그의 `supported_parameters`와 `reasoning_efforts`(또는 `thinking.values`)를 지원 정보로 사용합니다. 단순히 `reasoning_effort`라는 필드 이름만 있는 경우 지원 강도를 추측하지 않습니다. 카탈로그에서 지원 정보를 제공하지 않으면 공식 모델 문서에 근거가 있는 강도만 표시하며 숫자 추론 예산은 숨깁니다. OpenAI 공식 API의 일부 모델은 해당 API의 문서화된 강도를 사용합니다. 엔진 선택으로 숨겨진 옵션을 강제로 활성화하는 기능은 없습니다.

카탈로그가 합산 예산 필드를 명시하거나 기존 `maxOutputTokensParam`이 설정되어 있으면 그 호환 정보를 우선합니다. 그렇지 않으면 기존 모델별 Chat Completions 호환 규칙을 사용합니다. 잘못된 정수·추론 중단과 활성화의 충돌·모델이 알린 최대 출력 한도 초과는 저장/요청 오류로 표시합니다. 앱의 추정 한도를 이유로 사용자 예산을 32K/64K로 줄이지 않습니다. 지원이 확인되지 않는 이전 저장값은 초기화할 수 있도록 표시하며, 해당 값을 사용하는 요청은 오류를 반환합니다. Open WebUI 등의 중간 서버가 기본값을 삽입하면 필드 생략 시 그 연결의 기본값이 적용될 수 있습니다.

설정은 `upstream.modelOverrides[실제 모델 ID].generation`에 저장됩니다. 예를 들어 Qwen3.8의 추론 강도를 medium으로 설정하고 합산 생성을 16,384토큰으로 제한하려면 다음 값을 사용합니다. 각 키의 `null`은 요청 필드를 생략하도록 명시적으로 초기화하며, 키가 없으면 기존 호환 설정을 이어받습니다.

```json
{
  "generation": {
    "reasoningEffort": "medium",
    "reasoningBudgetTokens": null,
    "maxCompletionTokens": 16384
  }
}
```

### 대상 모델의 생성 옵션 (2026-10-12 확인)

| 모델 | 추론 강도 | 현재 Admin 동작 |
| --- | --- | --- |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-27B) | 단계별 강도 미문서화, enable_thinking 지원 | 강도 항목 숨김 |
| [Qwen3.6](https://huggingface.co/Qwen/Qwen3.6-27B) | 단계별 강도 미문서화, enable_thinking 지원 | 강도 항목 숨김 |
| [Qwen3.8 27B](https://huggingface.co/Qwen/Qwen3.8-27B) | low / medium / xhigh | 해당 강도 표시·저장·전송 |
| [Gemma 4](https://ai.google.dev/gemma/docs/capabilities/thinking) | 단계별 강도 미문서화, enable_thinking 지원 | 강도 항목 숨김 |
| [GLM-5.3](https://docs.z.ai/guides/llm/glm-5.3) | low / high / max, 추론 필수 | 해당 강도 표시, none 및 추론 중단 거부 |
| [Qwen3.8 Flash Next](https://huggingface.co/Qwen/Qwen3.8-Flash-Next) | low / medium / xhigh | 해당 강도 표시·저장·전송 |
| [Kimi K3](https://platform.kimi.ai/docs/guide/kimi-k3-quickstart) | low / high / max, 공식 API에서 추론 필수 | 해당 강도 표시, none 및 추론 중단 거부 |

Qwen3.8의 [2.4T-A95B](https://huggingface.co/Qwen/Qwen3.8-2.4T-A95B)도 같은 세 강도를 지원하지만 27B와 달리 추론을 끌 수 없습니다. 모델 ID로 구분합니다. Qwen3.5·3.6·Gemma 4의 추론 켜기·끄기는 에포트와 다른 기능으로, 이번 세 항목의 Admin 폼에는 별도 스위치를 추가하지 않았습니다.

숫자 추론 예산과 0/-1은 위 모델들의 공통 규격이 아닙니다. 현재 Admin은 선택 모델 카탈로그가 지원을 명시한 세 숫자 예산 필드만 사용합니다. QwenCloud의 별도 `thinking_budget` API는 이 관리 폼에서 자동 활성화하지 않습니다. [QwenCloud API](https://docs.qwencloud.com/api-reference/chat/openai-chat)는 모델별 차이가 있으며, GLM-5.3은 이 필드를 무시하고 Kimi K3는 지원하지 않는다고 명시합니다. 이 두 모델에는 지원 메타데이터가 없는 숫자 예산을 전송하지 않고 오류로 처리합니다.

합산 출력 예산은 일반 Chat Completions에서 `max_tokens` 또는 카탈로그가 안내한 필드를 사용합니다. 공식 Kimi API(`api.moonshot.ai`)는 `max_completion_tokens`로 전송하고 고정 샘플링 인자는 생략합니다. QwenCloud의 확인된 상용 모델(Qwen3.5/3.6 Plus·Flash, Qwen3.8 Max·Flash)은 답변만 제한하는 `max_tokens` 대신 `max_completion_tokens`를 사용합니다. 해당 클라우드의 다른 Qwen 모델은 합산 필드 지원이 확인되지 않으면 합산 예산 입력을 비활성화합니다. 중계 API의 Kimi 모델은 공식 직결 API와 별도 계약이며, QwenCloud의 `kimi/kimi-k3`에는 문서상 `max`만 제공합니다.

### 연결 설정

Admin의 연결 section에서 다음 값을 설정합니다.

- upstream Base URL
- upstream token
- 기본 모델
- Provider/API endpoint path

설정 저장 후 provider request body limit, upstream idle timeout, rate limit, API path, RAG, Agentic, upstream 연결 설정은 실행 중인 runtime에 반영됩니다. 저장한 upstream token도 현재 profile과 같으면 즉시 적용됩니다. Provider listen host/port, Wiki 저장·검색·embedding 설정, logging 설정은 시작 시 구성된 store와 service가 계속 사용하므로 `재시작 필요`가 표시됩니다.

기본 endpoint path:

| 설정 | 기본값 | 용도 |
| --- | --- | --- |
| `apiPaths.providerModelsPath` | `/v1/models` | 로컬 Provider 모델 목록 |
| `apiPaths.providerChatCompletionsPath` | `/v1/chat/completions` | 로컬 Provider chat completions |
| `apiPaths.providerWikiDocsPath` | `/v1/wiki/docs` | loopback Wiki 문서 저장 REST |
| `apiPaths.providerWikiQueryPath` | `/v1/wiki/query` | loopback Wiki query REST |
| `apiPaths.upstreamModelCatalogPath` | `/v1/models` | OpenAI 호환 upstream 모델 목록 |
| `apiPaths.upstreamChatCompletionsPath` | `/v1/chat/completions` | OpenAI 호환 upstream chat endpoint 매핑 |

### Provider timeout

`provider.upstreamTimeoutMs`는 upstream 응답 헤더 또는 다음 스트림 청크를 기다리는 idle timeout입니다. 기본값은 `900000`ms(15분)이며 스트림 데이터가 들어올 때마다 다시 시작합니다. Agentic의 단일 모델 호출에는 `max(30분, idle timeout의 2배)`인 별도 overall timeout이 적용됩니다. 장시간 스트림은 앱이 이 두 한도를 직접 관리하므로 Undici의 기본 5분 body timeout이 먼저 연결을 끊지 않습니다.

Wiki 생성·작성·검수(v3/v4)의 모델 호출은 별도 설정을 사용합니다. `wiki.compositionFirstResponseTimeoutMs`는 첫 모델 응답 대기 제한(기본 `180000`ms), `wiki.compositionIdleTimeoutMs`는 응답 시작 후 데이터 무수신 제한(기본 `60000`ms), `wiki.compositionOverallTimeoutMs`는 호출 전체 제한(기본 `600000`ms)입니다. HTTP 헤더·빈 역할 이벤트·SSE keepalive는 첫 모델 응답으로 세지 않으며, 본문·추론·도구 호출·완료 이벤트가 오면 스트리밍 단계로 전환합니다. JSON 호환 응답은 JSON 본문 수신부터 스트리밍 제한을 적용합니다. 전체 제한은 다른 제한보다 짧아도 그대로 적용하며 재시도나 수신으로 연장하지 않습니다. 세 값은 1~2147483647의 정수(ms)이며 설정을 저장하면 다음 호출부터 반영됩니다. 앱과 실제 모델 평가 스크립트는 같은 `buildKnowledgeRuntime` 함수와 기본값을 사용합니다. 검수 시간 초과 시 완료한 본문은 보존하고 미검수로 표시합니다.

일반 Chat과 내부 LLM 요청은 첫 응답 이벤트를 받기 전에 연결이 끊기면 새 연결로 최대 두 번 재시도합니다. 원래 요청 내용과 시간 제한을 유지하며 사용자 취소는 재시도 대기 중에도 즉시 적용됩니다. 이미 응답 이벤트를 전달한 요청, 인증·인증서·잘못된 주소 오류는 자동 재전송하지 않습니다. Agentic은 자체 런타임의 재시도 정책을 사용합니다. 복구에 실패하면 `fetch failed (ECONNRESET)`처럼 확인 가능한 연결 오류 코드를 표시하며, 답변 도중 끊긴 스트림은 완료로 표시하지 않습니다.

JSON 응답을 요청한 경우와 다문서 합성 중에도 upstream의 reasoning/content/tool-call 청크 수신은 idle timeout을 갱신합니다. 단일 답변 SSE에서 `finish_reason`을 받으면 뒤따르는 usage 또는 `[DONE]`을 최대 250ms 기다린 뒤 해당 모델 요청의 연결을 정리합니다. 종료 표시와 완전한 도구 인자를 받은 후의 `Invalid EOF state` 등 전송 종료는 완료로 처리하지만, 미완성 프레임·도구 인자, 수신한 서버 오류, 사용자 취소는 성공으로 바꾸지 않습니다. 250ms보다 늦게 도착하는 usage 정보는 수집되지 않을 수 있습니다. `n > 1`인 다중 답변 요청에는 이 조기 종료를 적용하지 않습니다.

연결이 끝나면 이미 받은 SSE 버퍼를 먼저 해석합니다. 마지막 빈 줄이 빠졌더라도 완전한 JSON 이벤트 또는 `[DONE]`이면 조립에 반영합니다. 단일 답변에서 모든 도구 호출의 이름과 인자 JSON 객체가 완성됐으면, `finish_reason`과 `[DONE]`이 모두 없어도 연결 종료를 도구 호출 완료로 인정합니다. 일반 EOF와 `Invalid EOF state` 양쪽에 적용하며 결과의 `finishReasonInferred: true`로 서버의 종료 표시 없이 완료를 판정했음을 구분합니다. JSON이 잘렸거나 추가 도구 호출이 미완성인 경우, 수신한 서버 오류, 사용자 취소는 성공으로 바꾸지 않습니다. 도구 호출이 없는 일반 텍스트와 빈 응답은 종료 표시가 필요합니다. 오류 상세 정보의 `eofRecovery`에는 종료 형태, 버퍼 처리 전후 길이, 마지막 이벤트 반영 여부와 복구 불가 사유를 기록합니다.

RAG 입력 한도 오류 후 문서 압축과 최종 재요청에서도 실제 수신 청크(reasoning, content, SSE heartbeat comment 포함)가 Provider의 idle timeout을 갱신합니다. 압축용 JSON 요청의 형식 호환 재시도와 이어쓰기에도 같은 규칙을 적용합니다. 사용자 취소나 Provider의 idle timeout은 진행 중인 압축 요청에도 전달되며, 연결을 정리한 뒤 나머지 문서 처리와 최종 재요청을 중단합니다. Thinking 생성 설정은 이 연결 관리와 별개입니다.

Heartbeat와 토큰 전송은 무응답 시간을 기준으로 한 idle timeout에만 도움이 됩니다. Open WebUI 또는 그 앞의 서버가 요청 시작부터의 총 경과 시간으로 연결을 종료한다면 스트리밍으로 그 제한을 연장할 수 없습니다. 각 모델 호출은 응답 완료 후 연결을 닫고 다음 호출에 새 연결을 사용하지만, 외부 Provider의 표준 `/chat/completions` SSE 요청은 전체 작업 동안 유지되므로 서버의 고정 시간 제한이 계속 적용됩니다.

Timeout, 사용자 취소, 잘못된 SSE, 연결 오류가 발생하면 현재 요청 전용 연결을 파기한 뒤 FIFO lease를 해제합니다. Queue에서 아직 시작하지 않은 요청이 취소되면 upstream에 소켓이나 HTTP header를 만들지 않습니다.

기존 기본값인 `60000`ms 또는 `600000`ms가 저장된 설정은 로드 시 15분 기본값으로 마이그레이션합니다. 사용자가 직접 지정한 다른 timeout 값은 유지합니다.

### RAG 기본값

주요 설정:

| 설정 | 기본값 | 설명 |
| --- | ---: | --- |
| `enabledDefault` | `true` | Provider request metadata가 없을 때 RAG 기본 on/off |
| `contextMaxCharsTotal` | `64000` | 공용 context 조립의 문자 budget. 일반 Chat RAG의 고정 상한으로는 사용하지 않음 |
| `contextDocsMaxChars` | `52000` | 공용 문서 조립의 문자 budget. 일반 Chat RAG의 고정 상한으로는 사용하지 않음 |
| `docTopKDefault` | `25` | 기본 통합 근거 Top-K이자 최종 context chunk 수 |
| `mcpSearchEnabled` | `true` | 승인된 읽기 전용 MCP 데이터 검색을 Chat RAG에 포함 |
| `mcpSearchMaxServers` | `4` | 한 요청에서 검색할 MCP server 상한 |
| `mcpSearchMaxHits` | `8` | MCP hit 전역 상한. Wiki가 있으면 통합 Top-K의 약 1/3만 예약 |
| `mcpSearchTimeoutMs` | `1900` | MCP discovery와 검색의 요청별 시간 상한 (100~1900ms, 기존 큰 값도 1900ms로 제한) |
| `mcpSearchMaxCharsPerHit` | `6000` | MCP 근거 한 건의 최대 문자 수 |
| `reversePacking` | `true` | 최종 rendering 순서 |
| `wiki.includeNeedsRefreshInRag` | `false` | `current`가 아닌 Wiki도 포함하는 고급 호환 옵션. `conflict`는 이 옵션을 켜도 제외 |

일반 Chat RAG는 요청의 `doc_top_k` 또는 `docTopKDefault`를 최대 근거 수로 사용합니다. 관련성 필터를 통과한 상위 결과가 모델 입력 한도에 들어가면 모두 포함하며, `rag.upstreamMaxBytes`(예: 33KB)나 고정 문자 예산으로 다시 줄이지 않습니다. 이 바이트 설정은 비-RAG 채팅과 공용 LLM 작업의 기존 제한으로 유지되지만 신규 Wiki 생성·원문 대조에는 적용하지 않습니다. Provider의 수신 요청 크기 제한도 그대로 유지됩니다.

Admin → AI 연결 → **컨텍스트 윈도우 (토큰)**에서 선택된 모델의 전체 토큰 한도를 설정합니다. 입력과 출력이 공유하는 한도이며, 출력 예약과 추정 오차 여유를 제외한 공간을 입력에 사용합니다. 범위는 0~2,097,152이고 **0은 자동**입니다. 값은 `upstream.modelOverrides[실제 모델 ID].contextWindow`에 저장되어 일반 채팅·RAG·Agentic의 예산 계산에 적용됩니다. 저장 후 새 요청부터 적용되며 앱을 재시작해도 유지됩니다. 모델을 전환하면 해당 모델의 값을 표시하고, 저장 전 여러 모델에서 편집한 값도 보존합니다. 자동으로 되돌리면 수동 용량만 제거하고 다른 모델별 설정은 유지합니다. 이 설정은 서버에 로드된 모델의 실제 용량을 늘리지 않습니다. Agentic이 더 작은 실제 로드 용량을 확인하면 작은 값을 사용합니다.

기존 **전체 컨텍스트(chars)** 입력란은 제거했습니다. 예전 문자 예산을 토큰 용량으로 자동 변환하지 않습니다. `rag.contextMaxCharsTotal`은 이전 문자 기반 복구와 설정 파일 호환을 위해 유지되며 수동 모델 한도를 대체하지 않습니다. **근거 컨텍스트**는 문자 기반 근거 압축에 사용하는 별도 설정입니다. 슬라이더와 숫자 직접 입력은 모두 변경 표시와 저장 버튼에 반영됩니다.

일반 채팅·RAG의 모델 한도는 수동 모델별 설정 → 프로필 → 모델명 매핑 → 기본값 순서를 사용합니다. 메시지·이미지·도구 정의·응답 형식·모델별 변환을 계산하고, 출력 예약과 기존 안전 여유를 제외한 입력 한도 안에서 검색 점수가 높은 근거를 우선 보존합니다. 부족하면 마지막으로 들어갈 근거만 발췌하고 그 아래 순위는 제외합니다. 현재 질문이나 필수 입력 자체가 너무 크면 자르지 않고 `context_window_input_too_large`(413)를 반환합니다. 전송 직전과 이어쓰기에서도 검사하며, 서버가 실제 context 부족을 반환하는 경우의 기존 복구 경로는 유지됩니다. 추정치는 서버의 정확한 tokenizer/실제 배포 한도를 보장하지 않습니다.

### Context compaction

Context compaction은 일반 budget 초과만으로 바로 실행되지 않고, context capacity error retry 또는 upstream 400/413 context capacity fallback에서 동작할 수 있습니다.

기본값:

- enabled: true
- timeout: 20000 ms

`contextCompactionEnabled=false`로 끌 수 있습니다. 현재 Admin UI에는 compaction 세부 조정 필드가 없습니다. Compaction은 upstream LLM runtime을 사용하는 방식만 지원합니다. 별도 target chars 또는 max docs 설정은 없으며, 대상 문서 수는 selected Top-K hit 수와 같습니다. 사용 가능 context token 수가 확인되면 per-doc target chars를 동적으로 계산합니다. LLM runtime이 없거나 실패하면 휴리스틱 fallback 없이 해당 hit는 압축하지 않습니다.

### Long-context synthesis

검색 결과가 많고 일반 context 삽입으로 답변하기 어렵다고 판단되면 long-context synthesis를 사용할 수 있습니다.

기본값:

- enabled: true
- min docs: 24
- group size: 10
- group max tokens: 4096
- final max tokens: 8192

이 기능은 긴 RAG 답변을 여러 단계로 합성합니다. Stream 요청에서는 문서 그룹을 처리하는 동안 SSE heartbeat와 진행 comment를 보내고, 최종 합성의 reasoning과 답변 토큰은 생성되는 대로 전달합니다. 중간 그룹의 구조화된 초안은 최종 답변에 섞지 않으며, 빈 답변 재시도와 잘린 답변의 이어쓰기를 마친 뒤 한 번만 `[DONE]`을 보냅니다. Non-stream 요청은 합성 결과를 JSON으로 반환합니다.

### Semantic vector

Wiki 검색은 기본적으로 LanceDB hybrid backend를 사용합니다. SQLite는 문서 원본과 상태, 검색 projection queue를 보관하지만 검색 요청 중에는 SQLite FTS/graph/hydrate를 호출하지 않습니다. ANN은 기본 ON이며 bundled multilingual E5 local embedding을 사용합니다.

1. Semantic search enabled
2. embedding provider: `local_transformers`
3. embedding model: `intfloat/multilingual-e5-small`
4. embedding dimensions: `384`
5. embedding device: `auto` (WebGPU fp32 시도 후 CPU q8, CPU fp32 순서로 fallback)
6. embedding dtype: `q8`
7. bundled model files under `resources/models/transformers/intfloat/multilingual-e5-small/`
8. search projection drain 또는 explicit full rebuild

기본값:

| 설정 | 기본값 |
| --- | --- |
| search backend | `lance_hybrid` |
| ANN search | `true` |
| semantic score threshold | `0.7` |
| embedding provider | `local_transformers` |
| embedding model | `intfloat/multilingual-e5-small` |
| embedding dimensions | `384` |
| embedding device | `auto` |
| embedding dtype | `q8` |
| embedding batch mode/start/max | `auto` / `16` / `32` |
| embedding batch token limit | `16384` |
| embedding cache | `true` |
| lexical-first projection | `true` |
| projection pipeline depth | `2` |
| ANN candidate limit | `60` |
| ANN refine factor (`wiki.annRefineFactor`) | `10` (정수 `1~100`) |
| BM25 candidate limit | `40` |
| n-gram candidate limit | `40` |
| graph candidate limit | `10` |
| 검색 순서 (`wiki.searchRankingMode`) | `vector_first` (`weighted_rrf`는 비교용) |
| 벡터 우선 수 (`wiki.denseTopK`) | `20` (정수 `1~1000`) |
| BM25 추가 상한 (`wiki.bm25AppendTopN`) | `2` (정수 `0~1000`) |
| BM25 최소 추가 (`wiki.bm25MinAppend`) | `0` (`0~bm25AppendTopN`) |
| 그래프 추가 상한 (`wiki.graphAppendTopN`) | `3` (정수 `0~1000`) |
| 그래프 입력 토큰 상한 (`rag.graphContextMaxTokens`) | `1200` (정수 `0~32000`, 출처 포함 추정치) |
| 비교용 RRF k | `60` |
| search sync mode | `after_commit` |

Vector relevance는 cosine distance를 `1 - distance / 2`로 변환하고 0~1로 제한합니다. `semanticScoreThreshold` 미만의 vector hit는 제거됩니다. 기본 0.7은 cosine 0.4에 해당하며 정답 확률을 뜻하지 않습니다. 값을 `0`으로 두면 cutoff를 끕니다.

E5 입력은 query에는 `query:`, 문서 chunk에는 `passage:` prefix를 붙입니다. Markdown 구조와 E5 tokenizer로 만든 동일 chunk를 lexical/vector 양쪽에서 사용합니다. 기본 body target/overlap은 448/32 token이고 metadata 예산은 64 token입니다. LanceDB generation에는 검색용 chunk text, vector, graph edge, revision head를 분리 저장합니다. row count가 4096 이상이면 vector IVF_PQ를 만들고, lexical table에는 simple-tokenizer BM25와 2~3자 n-gram FTS, BTree/Bitmap/LabelList 인덱스를 생성합니다.

Admin의 `Embedding 준비`는 사용자가 눌렀을 때만 모델을 미리 적재합니다. 검색 projection drain/rebuild는 Electron 메인 프로세스가 아니라 저우선순위 utility process에서 실행되고, embedding은 별도 embedding process에 요청합니다. 따라서 chunking과 LanceDB write가 UI event loop를 점유하지 않으며 query embedding은 index 요청보다 우선 처리됩니다. 진행 화면에는 docs/s, 경과 시간, ETA, 검색 가능 문서와 vector 대기 상태를 표시합니다. `writing_chunks`, `writing_vectors`, `writing_graph`, `writing_heads` 중에는 전체 문서 수와 별도로 현재 stage row 수, stage 경과 시간과 write batch 진행을 갱신합니다.

기본 projection은 lexical-first 두 단계로 처리합니다. 첫 단계는 BM25/n-gram chunk, graph, revision head를 commit해 embedding 완료 전에도 문서를 검색할 수 있게 합니다. 둘째 단계는 vector mask만 남은 durable queue를 처리합니다. embedding batch는 설정한 시작값에서 CPU 8/WebGPU 32와 전체 token 상한 안에서 동작하며 메모리 압력 오류 시 절반으로 줄여 재시도합니다. 깊이 2의 bounded pipeline은 다음 batch의 chunk 준비·embedding과 직전 LanceDB write를 겹칩니다. model, dimensions, dtype, chunk policy와 정규화 text가 같은 embedding은 LanceDB cache에서 재사용합니다.

Admin의 `대기열 처리`는 키워드 색인 이후 남은 vector 단계도 이어서 실행합니다. `Queue`는 모든 필요한 단계가 끝나지 않은 문서 수이며, 각 batch 저장 완료 후 반영되고 실행 중에도 작업 상태 조회에 맞춰 갱신됩니다. 키워드 색인만 끝난 문서는 임베딩이 완료될 때까지 Queue에 남습니다. 실패하거나 진행이 없는 경우에는 작업을 중단하고 미완료 항목을 큐에 보존합니다. 취소 후 다시 실행하면 완료된 batch를 제외한 남은 작업을 처리합니다.

전체 재색인은 기본 `균형 모드 (UI 우선)`와 선택 가능한 `처리량 모드`를 제공합니다. 균형 모드는 batch를 작게 유지해 채팅 검색이 끼어들 수 있는 간격을 짧게 하고, 처리량 모드는 document/LanceDB write batch를 키웁니다. 새 generation은 lexical/graph/head를 append-only로 적재하고 FTS·scalar·label-list 인덱스와 head/hash를 검증한 뒤 active manifest를 전환합니다. vector는 후속 queue에서 채우고 충분한 row가 모이면 ANN 인덱스를 준비합니다. 완료된 문서 batch의 `doc_pk`와 누적 통계는 SQLite checkpoint에 저장되므로 취소·오류·앱 재시작 뒤 같은 설정과 실행 모드로 다시 시작하면 기존 shadow generation에서 이어집니다. 강제 전체 재색인은 checkpoint를 무시하고 새 generation을 만듭니다.

Wiki가 생성·수정·삭제되면 `search_index_sync_queue`에 revision/hash가 기록됩니다. 기본 `after_commit` 모드에서는 전용 utility process가 chunk/vector/edge를 기록하고 head를 마지막에 commit합니다. 증분 drain이 끝나면 FTS가 새 행을 포함하도록 active generation을 optimize합니다. 앱 재시작 때 남은 queue도 이어서 처리하며, `manual`에서는 Admin의 projection drain/rebuild 실행 전까지 보존합니다. 제거된 vector 전용 DB table, IPC와 설정 이름은 사용하지 않습니다.

### LanceDB 벡터 우선 + BM25 추가 검색

`wiki.annRefineFactor`는 PQ 근사 검색 뒤 원본 벡터로 재검사할 후보 배수입니다. 기본값 `10`은 ANN 요청 후보 수의 최대 10배를 재검사하며, 기존 `app-config.json`에 키가 없어도 적용됩니다. 검색 시 사용하는 값이므로 인덱스를 다시 만들 필요는 없습니다. 더 큰 값은 지연을 늘릴 수 있으며 최종 반환 문서 수와 RAG 컨텍스트 예산은 그대로 유지됩니다. 이전 재검사량으로 되돌리려면 `2`를 설정합니다.

BM25, n-gram, ANN을 병렬 실행하고 최신 revision·상태를 검증한 벡터 문서 20개 순서를 보존합니다. 중복되지 않는 BM25 문서를 최대 2개, 직접 링크 1단계 그래프 문서를 최대 3개 추가합니다. 중복 문서의 청크는 합치되 벡터 근거를 먼저 보존합니다. ANN이 없거나 실패하면 BM25를 총 상한까지 사용하고 exact/n-gram을 fallback으로 추가합니다.

```text
ANN + BM25 + n-gram candidates
-> revision head validation
-> vector top 20 in original order
-> append unique BM25 top 2
-> append unique one-hop graph top 3 (total cap 25)
-> matched chunk fetch
-> citation context
```

Top K는 총 상한입니다. 기본값은 벡터 20개 + BM25 최대 2개 + 그래프 최대 3개이며 중복은 앞서 선택된 문서 전체와 비교합니다. 그래프를 꺼도 기본 요청은 벡터 20개 + BM25 최대 2개입니다. 명시적 20에서는 벡터 20개를 유지하며, 세 채널의 설정 합보다 큰 요청만 BM25·그래프 몫을 제외한 벡터 수를 늘립니다. `bm25MinAppend=2`에서는 가능한 BM25 문서 2개를 위해 벡터 뒤쪽 자리를 양보합니다(총 20이면 보통 18+2). 후보가 없으면 강제로 채우지 않고 `bm25MinimumShortfall`로 기록합니다. MCP 출처별 몫이나 모델 토큰 예산은 이후에도 적용되므로 최소 추가 수는 최종 모델 입력 보장이 아닙니다.

Admin > 검색·근거에서 검색 순서와 벡터 우선 수, BM25 추가 상한·최소 수, 그래프 추가 상한·토큰 상한을 조정합니다. 기본 순서에서 exact/n-gram/graph는 가산점이 아닙니다. 그래프는 기본 활성화이고 검색별 `graph:false` 또는 `wiki.graphEnabled=false`로 끕니다. 비교용 `weighted_rrf` 모드에서는 기존 ANN/BM25/n-gram/exact/graph weight `1.0/0.85/0.7/1.2/0.2`와 공통 출처·태그 확장을 사용합니다. SQLite hydrate는 없으며 trace의 기존 `seed_rrf_ms`/`final_rrf_ms` 키는 호환용 순위 처리 시간입니다. 최종 순위 처리 시간은 `ranking_ms`이며 검증 후 몫 배정인 `selection_ms`도 포함합니다. 실제 정책은 `debug.selection.mode` 및 `ragTrace.search_selection`을 확인합니다.

기존 설치의 설정에 `rerank*` 키가 남아 있으면 불러오기·저장 과정에서 제거됩니다. 사용자에게 별도의 reranker 모델 설정은 노출하지 않습니다.

Locked 평가의 승인 기준:

| Metric | 기준 |
| --- | ---: |
| Hit@5 | `>= 0.70` |
| nDCG@5 | `>= 0.4876322040467079` |
| hard-negative pair accuracy | `>= 0.50` |
| hard-negative outrank rate | `<= 0.40` |
| warm search p95 | `<= 200 ms` |
| semantic-first ranking p95 | `<= 1 ms` |

언어 slice별 Hit@5/nDCG@5 하한:

| Slice | Hit@5 | nDCG@5 |
| --- | ---: | ---: |
| `ko-ko` | `0.7666666666666667` | `0.5392236128228967` |
| `en-en` | `0.90` | `0.7112411471351603` |
| `ko-en` | `0.30` | `0.13984282650573865` |
| `en-ko` | `0.35` | `0.24913457201178443` |
| `exact` | `1.00` | `0.8436111914157038` |

Validation 평가의 승인 하한은 Hit@5 `0.75`, nDCG@5 `0.5331530121845518`, hard-negative pair accuracy `0.50`이며 hard-negative outrank rate 상한은 `0.40`입니다.

### 운영 상태

Admin에서 확인할 수 있는 운영 항목:

- upstream 적용 상태와 token 저장 상태
- model catalog와 선택 모델 profile
- RAG 기본값과 context budget
- 읽기 전용 MCP 데이터 근거 포함 여부
- LanceDB generation, 필수 index, projection queue 상태
- search projection drain/rebuild/optimize job 진행 상태
- history summary와 저장된 message metadata
- API timeout, logging level, log rotate 설정

별도 diagnostics page, raw config snapshot과 raw job details는 현재 Admin UI에 노출하지 않습니다. 모델 override 전체 JSON 편집기 대신 모델별 생성 설정과 컨텍스트 윈도우 폼을 제공합니다.


## 4. 검색 동작 상세

### 4.1 Query term 추출

검색어에서 다음 유형을 추출합니다.

- 따옴표 phrase
- UUID
- CVE ID
- MITRE ATT&CK ID
- STIX-like ID
- 특수문자 포함 token
- 일반 한글, 영문, 숫자 token

기본 최대 term 수는 16입니다.

### 4.2 BM25

LanceDB chunk table의 `search_text` FTS index와 simple tokenizer를 사용합니다.

Index column:

- `title`
- `summary`
- `path`
- `tags_text`
- `heading`
- `chunk_text`

추가 token characters:

```text
_-.:/@#%+~$
```

제목·요약·경로·태그·heading·chunk text를 정규화해 함께 index합니다. 검색 결과는 chunk에서 문서별로 묶은 뒤 벡터 우선 선택과 중복 없는 BM25 추가에 사용합니다.

### 4.3 n-gram

LanceDB `identifier_text`에는 2~3자 n-gram FTS index를 둡니다. 제목, 경로, heading, tag의 한글 부분어와 식별자 조각을 보강하며, 결과는 원래 질의 term으로 다시 확인해 과도한 후보를 줄입니다.

### 4.4 ANN vector

Semantic vector는 기본 ON입니다.

- Bundled multilingual E5 local embedding을 호출합니다.
- `auto` device는 WebGPU fp32를 먼저 시도하고 실패하면 CPU q8, CPU fp32 순서로 fallback합니다.
- Admin의 projection drain은 누락/변경 문서와 graph dependent를 처리합니다.
- `Full rebuild`는 새 generation에 append한 뒤 head/hash/index 검증이 성공할 때만 active manifest를 바꿉니다.
- 자동 `after_commit` drain은 utility process가 담당하고, 로컬 embedding은 shared embedding host를 재사용합니다.
- embedding 실패는 lexical/head projection과 분리해 상태에 기록하며 BM25/n-gram 검색은 계속 사용할 수 있습니다.
- Admin의 `Warm embedding`은 명시적으로만 모델을 준비하며 최근 cold/warm 실행 시간과 queue wait를 상태에 표시합니다.
- embedding text는 title, summary, tags, body 일부를 합친 값입니다.
- model, dimensions, text policy fingerprint로 LanceDB table을 분리합니다.
- active manifest cache TTL은 짧게 유지하며 rebuild cutover 때 즉시 무효화합니다.
- 설정이 없는 독립 RAG 함수/worker 호출은 임의로 local model을 로드하지 않고 ANN을 끈 채 lexical 검색을 사용합니다. 기본 벡터 우선 모드에서는 유효 벡터 출발점이 없으면 그래프를 확장하지 않습니다.

기존 운영 data root의 검색 경로를 읽기 전용으로 측정합니다. 이 benchmark는 fixture를 추가하거나 재색인하지 않으며 정답 case 파일이 필요합니다. 자세한 모드와 측정 경계는 [검색 벤치마크](docs/search-benchmark.md)를 참고하세요.

```powershell
npm run benchmark:wiki-search-runtime -- --data-root="<data 경로>" --cases="<Wiki 정답 JSON>" --mode=wiki --warm-runs=10
```

### 4.5 Graph expansion

벡터 우선 모드는 유효한 벡터 검색 결과가 있으면 저장된 직접 링크를 1단계 확장합니다. 그래프는 문서를 노드, 저장된 관계를 연결로 보는 검색이며 LLM이 관계를 새로 추론하는 과정은 아닙니다.

- outgoing link
- incoming backlink

기본 출발점은 유효한 벡터 상위 5개(`graphSeedLimit`), 출발점당 후보 최대 2개(`graphPerSeedLimit`), 전체 후보 최대 10개(`graphTotalLimit`)입니다. 벡터·BM25에 이미 포함된 문서, 오래된 revision·삭제·검색 범위 밖의 관계를 제외한 뒤 최종 최대 3개를 붙입니다. 공통 원문을 경유하는 연결, 공통 태그, 새로 찾은 문서에서 다시 확장하는 2단계 연결은 기본 모드에 포함하지 않습니다. raw-only 검색과 ANN 실패·후보 없음 복구 경로에서도 그래프를 사용하지 않습니다.

질문 임베딩을 재사용해 연결 문서의 관련 청크를 고르고, 문서마다 1개만 전달합니다. 같은 vector cutoff를 통과하지 못하거나 청크를 읽을 수 없으면 제외하며 앞부분으로 대체하지 않습니다. 출처 표시를 포함한 그래프 전체의 입력 추정치를 `rag.graphContextMaxTokens`(기본 1200) 이내로 자릅니다. 실제 모델 토큰 수와 추정치는 다를 수 있습니다. 전체 모델 문맥 예산은 별도로 적용하며 우선순위가 뒤인 그래프부터 빠질 수 있습니다. `graph_context_max_tokens`, `graph_context_estimated_tokens`, `graph_token_budget_exhausted` 누락 사유를 trace에 기록합니다.

`npm.cmd run benchmark:rag-graph`는 동일한 합성 문서 288개에서 기존 질의 192개와 연결 관계를 알아야 적용 정책을 구분할 수 있는 질의 48개를 `20+5+0`, `20+2+0`, `20+2+3`으로 비교합니다. 32K/4K 모델 문맥의 근거 포함, 추정 토큰, 지연, 누락을 기록하고 답 없음 6건도 관찰합니다. 결과는 `output/rag_eval/graph/summary.json`이며 실제 생성 답변 정확도는 측정하지 않습니다.

### 4.6 검색 순서 보존

기본 `vector_first`는 `search_order`와 `search_tier`를 반환하고, 컨텍스트 조립에서도 `retrieval_order`/`retrieval_tier`로 유지합니다. `search_score_kind=retrieval_order`의 점수는 순서 표시용이며 관련성 확률이 아닙니다. `maxChunksPerDoc`까지만 근거 청크를 보존합니다. `search_selection`은 벡터 선택·BM25 추가·중복 병합·최소 개수 부족·MCP 몫으로 빠진 결과를 기록하고, `omitted_hits`는 토큰 예산 등 후속 누락 이유를 기록합니다. 인용문 역순 렌더링은 포함할 문서의 우선순위를 바꾸지 않습니다.

`npm run benchmark:rag-vector-first`는 고정 합성 문서 96개·양성 질의 192개로 RRF, 벡터 단독, BM25 추가 및 최소 2개 방식을 20/25개 상한에서 비교하고 32K/4K 문맥 포함도 측정합니다. 결과는 `output/rag_eval/vector-first/latest.json`입니다. 기존 품질 하한은 별도 비교 항목으로 보존하며 낮추지 않습니다. 답 없음 6건은 검색 관찰만 포함하며 생성 답변 정확도는 검증하지 않습니다.

### 4.7 Context 조립

검색 후보는 `contextAssembler`에서 처리됩니다.

- score와 relative threshold로 후보 필터링
- 요청 Top-K를 최종 context chunk count로 적용
- context budget 안에서 body clipping
- reverse packing 적용
- `[D#]` citation ID 부여
- trace에 included, omitted, compacted, clipped 정보를 기록

## 5. Provider API 사용

### 5.1 Provider key 확인

```bash
npm run read:provider-key
```

### 5.2 모델 목록

```bash
curl http://127.0.0.1:17373/v1/models \
  -H "Authorization: Bearer <providerKey>"
```

### 5.3 일반 채팅

```bash
curl http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <providerKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-mvp-model",
    "stream": false,
    "messages": [
      { "role": "user", "content": "요약해줘" }
    ]
  }'
```

### 5.4 RAG 채팅

```bash
curl http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <providerKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-mvp-model",
    "stream": false,
    "messages": [
      { "role": "user", "content": "Wiki 근거로 답해줘" }
    ],
    "metadata": {
      "rag": { "enabled": true, "doc_top_k": 20 },
      "thread_id": "manual-test"
    }
  }'
```

응답 header `X-Rag-Trace`에는 compact trace가 base64 JSON으로 들어갈 수 있습니다.

### 5.5 Agentic workspace mode

Agentic은 Chat 안에서 켜는 모드가 아니라 왼쪽 메뉴의 `Agentic` 화면에서 실행합니다.

Agentic 화면은 왼쪽 작업 상태와 중앙 결과·입력 영역으로 구성합니다. `작업 상태` 버튼으로 패널을 접어 본문을 넓힐 수 있습니다. 상단 `작업` 버튼은 작업 히스토리를 overlay로 엽니다. 중앙의 `요청·계획`, `변경 N`, `결과·대화`, `검증 N`, `실행 기록 N` 탭에서 요청, Git diff, 답변, 검증 근거, 실행 로그를 확인합니다. 완료된 답변은 `결과로 이동`으로 바로 읽을 수 있습니다.

`실행 기록`의 **요청 · 응답 전체**에서 각 모델·도구 호출을 펼치면 전송한 요청과 받은 응답을 읽기 쉬운 형태로 확인할 수 있습니다. 모델 요청은 시스템 지침, 사용자·모델 메시지, 도구 결과를 역할별로 보여 주며, 도구 정의와 요청 설정도 펼쳐 볼 수 있습니다. 응답은 본문, 모델이 제공한 추론, 도구 호출 인자, 토큰 사용량 등을 항목별로 표시합니다. 도구 요청과 결과 역시 명령, 경로, 표준 출력, 오류 출력 등으로 나눠 표시합니다.

- 모델 재시도와 fallback 호출은 각각 기록하며, 스트림 오류·취소 시에는 중단 시점까지 받은 내용을 보존합니다.
- 기록 본문은 로컬 `data/agentic/state.sqlite`의 별도 테이블에 저장합니다. 실행 이벤트 요약이나 모델 문맥 압축으로 본문을 줄이지 않습니다. 인증 헤더는 기록하지 않습니다.
- 본문은 호출을 펼칠 때 불러옵니다. 기록이 많으면 `다음 기록 더 보기`로 계속 조회할 수 있고, 진행 중 기록은 자동 갱신하거나 `새로고침`으로 다시 조회할 수 있습니다.
- 적용 전 실행은 기존 `런타임 기록`에서 저장된 내용을 펼쳐 확인합니다. 과거에 저장하지 않았거나 이미 잘린 내용, 도구·공급자가 반환하지 않은 내용은 복원할 수 없습니다.

작업 상태는 진행 단계와 완료·진행 중·대기 작업을 요약합니다. `변경` 탭은 현재 workspace의 파일과 diff를 우선 표시하고, 아래에서 커밋 메시지를 작성합니다. 일괄 stage·push·PR·worktree 작업은 `Git 작업 · worktree 관리`를 펼쳐 사용합니다. 이전 작업을 열어도 Git 영역은 현재 workspace 상태를 보여 줍니다.

초안, 첨부, 선택 범위와 입력창 스크롤은 앱이 열려 있는 동안 workspace와 작업별로 보존됩니다. `새 작업`을 시작해도 이전 초안은 히스토리의 `작성 중` 또는 `초안 있음` 항목으로 돌아갈 수 있습니다. 실행 중이 아닐 때 이전 작업을 선택하면 그 작업의 초안과 실행 대상으로 함께 전환합니다. 실행 중에는 이전 결과를 참고할 수 있으며, 입력창에 실제 작성 대상을 표시합니다. `작성 중인 작업으로`를 눌러 돌아가거나 실행 종료 후 `이 작업에서 이어서 작성`을 선택하세요. 앱 종료·재시작 후 초안 복원은 지원하지 않습니다.

긴 지시는 `넓게 쓰기`로 편집하고 `입력창 줄이기` 또는 Escape로 돌아옵니다. 탭 전환 후에도 선택 범위와 Undo를 유지합니다. 첨부는 한 줄로 표시하며 `자세히`에서 세부 정보를 확인합니다. 실행 접수에 실패하면 이후에 작성한 새 초안이 없는 경우 보낸 지시와 첨부를 복원합니다.

workspace 이름 옆에는 로컬 workspace의 `탐색기에서 열기`, `VS Code에서 열기`와 공통 `workspace 변경`을 모았습니다. SSH workspace에서는 대신 `SSH · Linux · 연결 상태`, `재연결`, `연결 끊기`, `로그`가 표시됩니다. workspace를 선택하지 않은 상태에서는 열기 동작이 비활성화되고 이유가 안내됩니다. 폭이 1024px보다 좁아지면 work inspector는 run header의 `작업 상태` 버튼으로 여는 drawer가 됩니다. `Escape`로 overlay나 drawer를 닫으면 focus가 원래 버튼으로 돌아갑니다.

1. `Agentic` 화면으로 이동합니다.
2. workspace 이름 옆 메뉴의 `workspace 선택` 또는 `workspace 변경`에서 로컬 폴더 또는 `원격에 연결…`을 선택합니다.
3. 로컬 폴더를 선택하면 해당 폴더 아래 `.agentic/workspace.json`과 `.agentic/policy.json`이 없을 때 자동 생성됩니다.
4. 로컬 workspace는 같은 메뉴에서 `탐색기에서 열기` 또는 `VS Code에서 열기`로 폴더를 열 수 있습니다.
5. 상단 `작업`을 눌러 이전 실행을 검색·선택하거나 `새 작업`을 시작합니다.
6. 첫 실행 전 Agentic 모델을 선택합니다.
7. 작업 지시 입력창에 요청을 입력하거나 파일을 첨부하고 `실행`을 누릅니다.
8. `대화`, `변경`, `활동`과 오른쪽 `작업 계획`에서 runtime event, tool activity, TODO evidence, approval 대기, Git 상태를 확인합니다. 전체 Git 상세는 `변경` 탭에서 확인합니다.

SSH 원격 workspace를 여는 흐름은 다음과 같습니다.

1. `원격에 연결…` sheet에서 `%USERPROFILE%\.ssh\config` alias, 앱 저장 profile, 최근 원격 폴더 중 하나를 선택하거나 `user@host`, `user@host:port`, `ssh://user@host:port`를 입력합니다.
2. 처음 보는 host는 key type과 SHA-256 fingerprint를 확인해 신뢰합니다. 저장된 fingerprint가 달라졌다면 자동으로 덮어쓰지 않으며 명시적인 교체 확인이 필요합니다.
3. SSH agent/private key를 먼저 사용하고 필요한 경우 key passphrase, password, keyboard-interactive/2FA 입력창에 응답합니다. 이 값은 renderer나 설정 파일에 저장하지 않습니다.
4. 연결된 서버의 home에서 SFTP 폴더 목록을 탐색하거나 절대경로를 입력하고, 선택한 폴더를 workspace로 엽니다.
5. Agentic file/search/foreground terminal/Git은 모두 SFTP `realpath`로 확인한 같은 Linux root를 사용합니다. 한 run이 끝나도 SSH 연결은 유지됩니다.
6. 다른 workspace로 전환하거나 `연결 끊기`를 누르거나 앱을 종료하면 SSH 연결과 `ProxyCommand` helper가 정리됩니다. 저장된 최근 workspace와 실행 history는 남아 있어 다시 연결할 수 있습니다.

원격 작업 완료 화면의 `VS Code에서 열기`는 저장된 SSH 접속 대상과 canonical 원격 폴더를 VS Code의 Remote - SSH로 전달합니다. 앱의 SSH 연결이 끊어진 상태에서도 사용할 수 있습니다. 로컬 PC에 VS Code와 Remote - SSH 확장이 필요하며, VS Code가 별도 SSH 연결을 생성하므로 인증을 다시 요청할 수 있습니다. SSH config 별칭은 그대로 사용하므로 해당 별칭의 포트, `IdentityFile`, `ProxyJump`, `ProxyCommand`를 VS Code에서도 사용할 수 있습니다. 앱 프로필의 사용자명·호스트·포트는 전달하지만 앱의 인증 정보나 전용 private key 설정은 공유하지 않으므로, 필요한 키는 VS Code가 사용하는 SSH config/agent에도 설정해야 합니다.

`ProxyCommand`는 사용자가 선택한 OpenSSH config에서 해석된 값만 transport로 실행합니다. Quick Connect 입력이나 Agentic prompt가 임의의 `ProxyCommand`를 만들 수는 없습니다. 연결 로그에는 단계와 오류 code만 남고 password, passphrase, 2FA, private key 경로, raw config, `ProxyCommand` 원문은 기록하지 않습니다.

SSH v1은 Linux server, foreground command, 기본 file/search/Git 작업에 집중합니다. 연결 단절 뒤 background process reattach, remote artifact preview/cache, remote delegation, remote `execute_code`, Git worktree/PR 생성은 지원하지 않습니다. 이런 도구는 원격 workspace의 모델 tool 목록에서도 제외하거나 명시적으로 unavailable로 반환합니다.

원격 file 도구는 canonical workspace root와 symlink 경계를 검사하지만, 승인된 terminal 명령은 OS sandbox가 아닙니다. `executeMode` approval은 명령 실행 의사를 확인하는 장치이며 SSH 계정 자체의 서버 권한을 축소하지 않으므로, 원격 계정과 서버 권한은 최소 권한으로 구성하세요.

Agentic의 모델 선택은 Chat과 독립적입니다. 새 Agentic 대화에서는 첫 실행 전에 모델을 선택할 수 있고, 첫 실행 이후에는 해당 대화에 모델이 고정됩니다. 다른 모델을 사용하려면 `새 대화`를 시작하세요. 후속 실행과 approval 승인 후 재개도 처음 선택한 모델을 계속 사용합니다. renderer와 main IPC가 저장된 thread model을 함께 검사하므로 불일치는 `agentic_thread_model_mismatch`로 거부됩니다.

Agentic 입력창의 `첨부·모드` 메뉴에서 파일 첨부와 slash command를 선택할 수 있습니다. 첨부 제한과 변환 규칙은 Chat과 같고, text 파일은 작업 prompt에 포함되며 image는 multimodal user content로 전달됩니다. 대화 상단의 `찾기`는 현재 Agentic transcript의 일치 결과를 이동합니다.

Agentic runtime의 예상하지 못한 오류 재시도는 `unexpectedRetryMaxAttempts`로 제한합니다. 기본값은 추가 재시도 3회이며 허용 범위는 0~20회입니다. `unexpectedRetryDelayMs`는 첫 재시도 지연으로 기본 1000ms이고, 이후 최대 30초까지 지수적으로 증가합니다. Context capacity 오류는 이 일반 재시도에 들어가지 않고 deterministic compaction, LLM compaction, minimal history reset을 각각 한 번만 거친 뒤에도 실패하면 종료됩니다.

Agentic workspace 폴더는 실행 기준 cwd입니다. session history, prompt snapshot, memory, approval, process registry는 기본적으로 앱 data의 `data/agentic` 아래에 저장됩니다. Workspace 폴더 안에는 portable identity와 policy만 저장합니다.

코딩 작업에서 기존 코드의 같은 문구가 여러 곳에 있으면 patch는 주변 문맥을 보강하도록 안내합니다. 전체 치환과 Windows 줄바꿈은 원문 기준으로 처리합니다. 파일 분할 쓰기를 켠 경우에도 여러 파일을 함께 읽는 호출은 허용되며, 파일을 쓰는 호출에는 분할 크기와 한 응답당 한 호출 제한이 적용됩니다.

실패한 검사는 코드 수정이나 다른 검사의 성공만으로 해결 처리하지 않습니다. 같은 명령과 작업 폴더에서 다시 성공해야 합니다. 검증만 요청한 작업도 실제 검사 결과를 확인하며, 검증을 실행할 수 없으면 미검증으로 보고합니다. 하위 작업 위임은 `task` 하나에 읽기·수정·검증 절차를 묶고, `tasks`는 서로 독립적인 작업에 사용합니다.

로컬 명령의 취소·timeout은 자식 프로세스 트리 종료를 기다립니다. Windows에서는 `taskkill /T /F`가 끝난 뒤 종료 확인 대기를 시작하므로 시스템 부하에 따라 취소 완료까지 추가 시간이 걸릴 수 있습니다. 백그라운드 시작 중 취소된 경우에도 종료 정리를 마친 뒤 취소 오류를 반환합니다.

```text
data/agentic/state.sqlite
data/agentic/memories/USER.md
data/agentic/memories/MEMORY.md
data/agentic/memories/workspaces/<workspace-id>/MEMORY.md
<workspace>/.agentic/workspace.json
<workspace>/.agentic/policy.json
```

Provider API로 직접 Agentic을 호출할 때는 `metadata.agentic.enabled: true`와 함께 `metadata.agentic.workspace_id`를 전달해야 합니다. workspace id가 없으면 `agentic_workspace_required`, registry에 없는 id면 `agentic_workspace_not_found`가 반환됩니다.

데스크톱 Agentic 실행은 Electron main process가 소유합니다. `agentic:start-run`은 검증 뒤 `accepted` 상태를 반환하며, 실행 진행은 전용 `agentic:run-event` IPC 채널로 전달됩니다. 실시간 승인 후 `agentic:resume-run`은 기존 실행의 종료와 이력 저장을 기다린 뒤 재개를 접수합니다. 이 대기 중에도 실행을 중지할 수 있습니다. 데스크톱 RAG와 tool 실행 중에는 embedded Provider를 향한 HTTP 요청을 열어 두지 않습니다. Renderer reload나 window 재생성은 실행을 취소하지 않으며, 실행 중 snapshot의 `lastSequence`와 event sequence로 놓친 진행 상황을 복원합니다.

Provider API를 직접 호출하는 외부 Agentic 요청은 body의 `stream` 값과 무관하게 항상 `text/event-stream`으로 응답합니다. Provider는 응답을 시작할 때 SSE heartbeat comment를 즉시 쓰고 이후 15초마다 반복하며, `X-Accel-Buffering: no` 헤더를 보냅니다. Agentic tool call, JSON fallback, long-form plan/section, context compaction을 포함한 모든 upstream LLM 요청은 개별 model 응답이 끝날 때까지만 `stream: true` 연결을 사용합니다. 직접 API를 호출하는 client는 JSON 한 건을 기다리지 말고 SSE delta와 `agentic_event`를 소비한 뒤 `[DONE]`에서 종료해야 합니다. Reverse proxy가 응답 buffering 또는 더 짧은 first-byte/idle timeout을 강제하면 프록시에서도 buffering을 끄고 timeout을 15초보다 길게 설정해야 합니다. 일반 Chat의 `stream: false` 요청은 계속 JSON으로 응답합니다.

외부 Provider API에서 SSH workspace id를 사용할 때는 desktop에서 해당 workspace가 이미 연결되어 있어야 합니다. 연결되지 않은 상태에서는 HTTP 요청이 password/2FA/fingerprint prompt를 대신 열거나 장시간 대기하지 않고 `ssh_workspace_not_connected`로 model 호출 전에 실패합니다.

기본 policy는 쓰기와 명령 실행을 즉시 수행하지 않고 approval 요청으로 남깁니다. `.env`, `.git`, `node_modules`, `dist`, `build`와 workspace 밖 symlink는 기본 차단됩니다.

Approval을 승인하면 `agentic:decide-approval`이 승인 결정과 replay 결과를 저장하고, UI는 `agentic:resume-run`으로 같은 run과 session message 흐름에 tool result를 붙입니다. Resume IPC는 기존 실행이 종료된 뒤 `accepted`를 반환하며, 재개한 실행의 완료를 기다리지 않습니다. 이후 진행과 terminal 결과는 같은 sequenced Agentic IPC event 채널로 전달됩니다. 동일 승인에 대한 중복 재개는 한 번만 시작합니다. 승인 처리 후 재개 접수에 실패하면 **계속하기**로 저장된 처리 결과를 이어서 전달할 수 있으며, 승인한 도구를 다시 실행하지 않습니다. 이 복구 요청은 이력을 다시 불러와도 표시됩니다. 대기 승인이 없는 이전 실행은 새 작업 버튼을 잠그지 않습니다. Background process는 `process` 도구의 `list`, `get`, `logs`, `notifications`, `stdin`, `wait`, `kill`, `close` operation으로 관리합니다.

Admin > Skills의 명시적인 `Install Superpowers` 버튼은 `obra/Superpowers`를 앱 data의 `agentic/skill-packs/superpowers`에 설치하거나 업데이트합니다. 일반 스킬 탐색은 네트워크를 사용하지 않고, 앱 번들·사용자 설치·설치 팩·선택한 프로젝트의 `.agentic/skills`만 읽습니다. 다른 앱의 Codex/Claude 스킬 폴더·플러그인 캐시와 미설치 optional 스킬은 참조하지 않습니다. 팩의 `.codex-plugin/plugin.json`에서는 로컬 `skills` 경로만 읽고 command hook은 실행하지 않습니다. Bootstrap 본문은 자동 주입하지 않습니다.

현재 요청에 맞는 스킬을 최대 8개 추천하고 `skills_list`에서 한국어·영어의 여러 키워드로 추가 검색할 수 있습니다. `skill_view`의 `truncated`가 true이면 `nextOffset`으로 다음 본문을 읽습니다. 기본 Agentic의 추가 도구는 `toolset_select`, 등록된 MCP 도구는 `tool_search`로 불러옵니다. MCP 검색 기본 반환 수는 3개이며 누적 노출은 12개/추정 6,000토큰 이내로 유지합니다. 자원이 없는 서버의 resource/prompt bridge는 노출하지 않습니다. 예산과 사용량 이벤트는 [컨텍스트 정책](docs/agentic-context-policy.md)에 정리했습니다.

스킬은 작업에 필요한 절차·전문 지식·검증 방법을 보완할 때 모델이 선택합니다. 단순 질의와 문구 교정은 직접 처리할 수 있습니다. 주요 개발 스킬에는 사용 조건·추가 가치·생략 조건을 짧게 안내하며, 앱 안내와 설치된 원문은 구분합니다. 사용자·프로젝트의 동명 스킬 설명은 우선합니다. 여러 줄 YAML 설명도 읽으며 잘못된 frontmatter는 검색 결과의 `metadataWarnings`로 확인할 수 있습니다.

선택한 스킬의 첫 본문 페이지에는 참고 파일 목록이 포함됩니다. 필요한 파일만 `skill_view`의 `relativePath`로 읽으며 SSH에서도 이 도구는 앱에 설치된 로컬 스킬을 읽습니다. 실패한 명령·검증이나 진행 중 TODO의 변경은 후보를 갱신할 수 있지만 자동 호출을 유발하지 않습니다. `skill_candidates`, `skill_observation` 이벤트에는 제공한 후보와 문서 해시·조회 범위를 기록합니다. 문서 조회는 절차 이행을 증명하지 않으며, 완료 판정은 실제 작업·검증 결과를 사용합니다.

Agentic 입력창 첫 줄에서 `/`를 입력하면 지원 명령과 현재 workspace에서 사용 가능한 스킬의 팝업이 열립니다. 이어서 이름·설명·한국어 별칭을 입력해 검색하고, `↑`/`↓`로 이동해 `Enter` 또는 `Tab`으로 선택하거나 항목을 클릭합니다. 선택은 입력만 완성하며 바로 실행하지 않습니다. `Esc`로 팝업을 닫고 원래 텍스트를 그대로 작성할 수 있습니다. 일반 텍스트 입력, `Enter` 전송과 `Shift+Enter` 줄바꿈도 계속 사용할 수 있습니다.

스킬을 선택하면 `/skill:systematic-debugging `처럼 입력됩니다. 작업 내용을 이어 작성해 전송하면 해당 스킬의 본문을 이번 요청에 적용합니다. 같은 문법을 직접 입력해도 동일하게 동작합니다. 목록에는 활성화된 앱 번들·사용자 설치·설치 팩·선택한 로컬 프로젝트의 `.agentic/skills`가 포함됩니다. SSH workspace에서는 앱에 설치된 스킬만 표시합니다. 설치되지 않았거나 비활성화된 스킬을 직접 지정하면 본문을 불러올 수 없음을 안내합니다.

Agentic 작업 입력 첫 줄의 slash command는 해당 turn에만 적용됩니다. `/plan`은 plan/writing-plans 계열 skill, `/구현`은 test-driven-development 계열 skill, `/debug`는 systematic-debugging, `/review`는 requesting-code-review, `/delegate`는 subagent-driven-development를 우선 적용합니다. `/design`은 workspace 루트의 `design.md` 또는 `DESIGN.md`를 Project Design Context로 읽고 UI, frontend, renderer, CSS, visual, transcript rendering 관련 작업에만 참고합니다. 일반 요청에도 해당 디자인 키워드가 있으면 같은 컨텍스트를 자동 적용합니다. `/misra`는 설정된 Private Airgap Docs MCP의 `MISRA 룰북`(`/standards/misra`)에 `query_docs`를 실행하도록 MCP route를 제한합니다. 필요한 서버나 library가 없으면 unavailable을 명시하고 다른 근거로 자동 대체하지 않습니다.

`/문서정리`는 원문 전체의 의미와 정보를 담은 Markdown Wiki를 작성하는 전용 명령입니다. 원문을 문자 그대로 옮기거나 같은 길이·문장 순서·PDF 배치를 유지하는 것이 목표가 아닙니다. 문장을 바꾸고 관련 정보를 표·목록으로 재구성할 수 있으며, 사실·관계·조건·예외·수치·예제·표 항목·각주·참조를 빠뜨리거나 새 주장을 추가하면 안 됩니다. 입력창에서 `/문서`를 입력하거나 첨부·모드 메뉴에서 **문서정리**를 선택하고 원문 경로, 작성 언어와 문서 분할 기준을 지정하세요.

```text
/문서정리 "C:\Users\keinu\Downloads\NIST.SP.800-53r5.txt"의 전체 내용을 담은 한국어 Wiki를 AC-1, AC-2 같은 최상위 통제 식별자별로 작성해. AC-1(1) 같은 하위 항목은 같은 문서에 두고, 표현과 구성을 바꾸더라도 모든 의미를 보존해.
/문서정리 "C:\Documents\manual.txt"를 각 장별 Wiki로 나누고 한국어로 번역해. 절·표·각주·부록을 생략하지 마.
/문서정리 계속
```

전체 원문을 모델에 넣지 않고 기본 약 3,000자 이내의 연속 구간을 처리합니다. 가능한 경우 문단·문장 끝에서 구간을 나누며, 작은 Wiki 페이지 상한 때문에 읽기 문맥까지 같은 크기로 제한하지 않습니다. LLM이 사용자 기준에 맞는 경계를 정하고 각 구간의 전체 내용을 작성합니다. 독립된 LLM 호출로 원문→Wiki의 누락과 Wiki→원문의 근거 없는 추가·왜곡을 각각 검토하고, 문서 계층·제목도 별도로 확인합니다. 한 검토의 판정을 다른 검토의 근거로 전달하지 않습니다. 실패한 구간은 수정 후 재검토하고, 입력 용량·출력 잘림·반복된 분할 오류가 있으면 구간을 줄입니다. 프로그램은 전 원문 구간의 처리 여부와 LLM이 반환한 본문이 Wiki·Markdown에 그대로 저장됐는지를 검사합니다. 원문 처리율은 의미 보존율이 아니며, 길이·해시·문자 일치로 내용 검토를 대체하지 않습니다.

PDF의 여러 열이 하나의 텍스트 줄로 합쳐지는 등 구조 손실이 의심되면 별도 LLM 호출로 원문 구조를 점검합니다. 구조를 확정할 수 없다는 판정이 나오면 해당 범위와 원문 인용을 표시하고 원본 PDF·열·셀 경계를 다시 확인하도록 안내합니다. 이때 추정으로 Wiki를 완성하지 않습니다. 복구한 자료는 별도 텍스트로 지정해 새 작업으로 처리합니다. 구조 점검도 모델 판단이므로 중요한 다단 표는 원본 레이아웃과 대조해야 합니다.

검토 모델에는 원문과 해당 번역을 짝지어 전달하고, 구간 경계에서는 직전에 저장한 번역 끝부분도 참고용으로 제공합니다. 직접 응답 모드를 지원하는 모델은 장시간 추론 없이 번역·대조하며, 해당 옵션을 거부하거나 추론이 필수인 모델은 지원되는 추론 방식으로 처리합니다. 출력 예산은 모델의 실제 컨텍스트·출력 한도 안에서 확보합니다.

내용이 맞아도 요청한 언어를 지키지 않은 결과를 찾기 위해 본문·목록·표 셀·직책의 언어를 별도 LLM 호출로 확인합니다. 사람·기관의 고유명사, 약어, URL, 코드·인용 문자열은 유지할 수 있지만 일반적인 직책 설명을 고유명사로 간주해 미번역 상태로 남기지 않습니다. 검토 기록의 `coverage`, `fidelity`, `language`는 각각 누락·근거/왜곡·언어 판정이며, 프로그램은 이 기록과 저장 일치를 검사합니다.

Wiki에는 작성한 내용만 저장합니다. 원문 파일은 수정하지 않으며 `data/agentic/document-organization/<scope>/<job>/`에 `source.original`(원본 바이트), `mapping.json`(원문 UTF-16 문자 범위와 Wiki 문서·범위·해시·검토 결과), `fragments/`, `markdown/`을 따로 보관합니다. 검토 전 본문은 `candidate.json`에 따로 두며 Wiki에 반영하지 않습니다. 검토 중 중단했다면 재개할 때 이 후보를 원문과 다시 대조합니다. 실행 결과에 보관 위치를 표시합니다. 별도 정보가 없는 반복 표현은 통합할 수 있고, 단순 쪽번호·장식·반복 머리말은 재현하지 않아도 됩니다. 해당 구간 전체가 배치 요소뿐이라면 LLM의 두 방향 검토를 거쳐 `disposition: layout_only`, 제외 이유, `path: null`로 대응표에 기록하며 빈 Wiki를 만들지 않습니다. 의미 있는 기호·주의사항·각주·참조나 해석이 불명확한 실질 내용은 장식으로 취급하지 않습니다.

중간 Wiki는 초안 상태로 저장하고 전 구간 검증이 끝나면 활성화합니다. 취소·오류 후 같은 대화에서 `/문서정리 계속`으로 재개하면 통과·저장한 구간을 다시 번역하지 않고, 응답 잘림으로 줄인 처리 구간 크기도 유지합니다. 원문 사본·번역 조각 손상이나 사용자의 Wiki 수정이 발견되면 덮어쓰지 않고 중단합니다. 분할 기준을 바꾸는 요청은 새 작업으로 만들며 기존 결과를 덮어쓰지 않습니다. 생성 경로는 `wiki/documents/<제목>-<작업ID>/0001-<절제목>.md` 형식입니다. 한 절이 Wiki 페이지 상한을 넘으면 같은 절의 후속 문서로 이어서 저장합니다.

현재 입력은 로컬 UTF-8 또는 BOM이 있는 UTF-16 텍스트 파일 하나입니다. 작업공간 밖 파일은 프롬프트에 명시한 절대 경로만 읽으며, 작업공간 접근 정책 전체를 확장하지 않습니다. SSH·PDF·DOCX는 텍스트로 내보낸 뒤 로컬 작업공간에서 사용하세요. 경로나 분할 기준이 불명확하면 질문합니다. 실제 문서가 길수록 번역·대조 모델 호출과 보관 공간이 추가로 필요합니다.

MCP의 전체 tool/resource/prompt 기능은 Agentic에서 사용하고, 통합 RAG는 허용된 읽기 전용 데이터 검색 결과만 근거로 사용합니다. RAG가 켜져 있으면 Agentic도 새 질문의 첫 모델 요청 전에 Chat과 같은 Wiki·MCP 검색을 수행하며, `rag.docTopKDefault`와 모델 컨텍스트 한도를 적용합니다. 검색 결과는 도구 실행 단계·승인 재개·내부 재시도에서 재사용하고 새 질문에서 갱신합니다. 추가 `rag_retrieve`도 같은 검색을 사용하며 여러 일치 구간을 보존합니다. `/misra`처럼 근거 경로를 제한한 명령은 해당 경로를 유지합니다.

대량 근거 조회 도구 `rag_retrieve_page`는 최대 1,000개 문서를 커서 방식으로 페이지네이션합니다. 최초 호출 예시는 `{"query":"휴가 정책","topK":1000,"pageSize":20}`입니다. 이후 같은 `query`와 응답의 `pagination.nextCursor`를 `cursor`에 넣어 호출하고, `pagination.hasMore=false`이면 종료합니다. 페이지 크기는 기본 20개·최대 50개이며 `topK`는 모든 페이지를 합한 문서 상한입니다. `pagination.totalResults`는 검색으로 확보한 문서 수입니다. 페이지별 본문과 일치 청크는 유지되며, 같은 커서를 재호출하면 같은 순서의 결과를 반환합니다. 커서는 해당 실행 내 최근 3개 검색에서 15분 동안 유효하며 만료·실행 재시작 시 `cursor` 없이 다시 검색합니다. `partial=true`이면 시간 초과나 검색 소스 경고를 `warnings`/`ragTrace`에서 확인합니다. 일반 Chat의 자동 RAG 문서 수와 기존 MCP 검색 한도는 바뀌지 않습니다.

Admin > MCP에서 `Install manifest`, `Import MCP ZIP`, `Add stdio server` 중 하나로 서버를 등록합니다. 서버별 `Chat RAG: On/Off`는 Chat·Agentic·Knowledge의 통합 RAG 검색 포함 여부를 바꾸며, `Off`여도 Agentic의 개별 MCP 도구와 서버 프로세스는 계속 사용할 수 있습니다. 기존 서버는 `ragSearchEnabled`가 없으면 `On`으로 처리됩니다. 등록 후 앱은 `agentic.mcp.servers[]` 설정을 자동으로 갱신하고 즉시 discovery test를 실행합니다. v1은 tools/list, tools/call, resources/list, resources/templates/list, resources/read, prompts/list, prompts/get을 지원하지만 transport는 stdio만 지원합니다. `dist/private-agent-airgap-mcp-0.5.24.zip`은 `Import MCP ZIP`으로 설치하며, Python 표준 라이브러리와 bundled ripgrep으로 seed 문서를 조회하는 MCP 서버로 실행됩니다.

앱은 MCP stdio 서버를 별도 utility process에서 장기 실행합니다. 앱 시작은 서버 warmup 완료를 기다리지 않으며, 활성 서버의 background discovery와 Private Airgap Docs package router compile을 시작합니다. 이 warmup은 검색 범위 metadata를 준비할 뿐 모든 Markdown 본문을 미리 읽지 않습니다. 진행 중 첫 요청이 오면 같은 시작 작업에 합류합니다. 준비된 연결은 Chat RAG, Agentic, 승인 replay, Admin 사이에서 공유되므로 두 번째 이후 요청은 일반적으로 프로세스 시작과 discovery 시간을 다시 내지 않습니다. Chat RAG에서는 MCP 조회와 Wiki 검색을 겹쳐 실행하므로 전체 retrieval 시간은 두 검색의 합보다 느린 branch에 가깝습니다. 요청 취소나 화면 작업 종료는 해당 scope만 닫고, 앱 종료·서버 비활성화·설정 변경·Admin reload만 실제 서버 전송을 닫습니다.

일반 Chat은 새 Private Airgap Docs에서 질문당 빠른 `search_docs` 한 번을 우선 사용합니다. 패키지가 이 tool을 제공하지 않으면 기존 `list_libraries`/`query_docs` 방식으로 fallback하므로 legacy package도 계속 동작합니다. Private Docs에는 앱이 소유하는 공통 1900ms 검색 예산과 새 패키지가 소유하는 1700ms 내부 deadline이 적용됩니다. 패키지의 `partial=true`는 deadline 안에 수집된 bounded evidence가 불완전할 수 있지만 여전히 사용 가능하다는 뜻이므로, 반환된 근거는 citation budget을 통과하면 답변에 포함될 수 있습니다.

Legacy Private Docs가 1900ms guard에 걸리면 앱은 100ms 뒤 그 서버에만 recovery probe를 보냅니다. probe에도 응답하지 않을 때만 해당 MCP 연결 하나를 교체하고, 건강한 다른 MCP 서버와 Wiki 검색은 유지합니다. Trace의 `recovery_scheduled=true`는 이 legacy recovery probe가 예약됐다는 뜻이지 즉시 모든 MCP를 재시작했다는 뜻이 아닙니다.

Admin > MCP 상태의 `warm/cold`, discovery ms, call ms, restart 횟수로 병목을 구분합니다. Chat RAG 상세 정보의 `MCP cold`는 프로세스 시작/discovery가 포함된 경우이고 `MCP warm`은 연결 재사용, `MCP timeout`은 요청 상한 초과입니다. Airgap trace의 `route_ms`, `ripgrep_ms`, `hydrate_ms`, `rank_ms`는 각각 범위 routing, ripgrep 후보 수집, Markdown 본문 적재, 최종 ranking 시간입니다. JSON 상세에서는 `airgap.timing_ms.route`, `ripgrep`, `hydrate`, `rank`로 표시됩니다. `selected`의 공개 library/scope ID는 실제로 검색한 범위이고, `candidate_count`는 찾은 후보 문서 수, `documents_read`는 hydrate 단계에서 실제로 읽은 문서 수입니다. MCP가 실패해도 일반 Chat은 Wiki-only 검색을 계속합니다. 설정의 env/args 및 stderr에 포함될 수 있는 비밀값은 상태와 trace에서 redaction됩니다.

DuckDuckGo 웹 검색이 필요하면 Windows x64용 GitHub Release asset인 `PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip`을 내려받고 **Admin > MCP > Import MCP ZIP**에서 선택하세요. ZIP에는 CPython 3.13.14와 모든 Python 의존성이 들어 있으므로 별도 계정, 로그인, API 키, 시스템 Python, pip, uv, Node.js가 필요하지 않습니다. 등록 후 Agentic에서 `search`로 DuckDuckGo를 검색하고 `fetch_content`로 공개 HTTP(S) 페이지의 본문을 가져올 수 있습니다. 두 도구는 읽기 전용이며 private·loopback·link-local·cloud metadata 주소를 차단합니다. 일반 HTTP 요청이 거부되면 번들된 `curl_cffi` fallback을 사용할 수 있습니다. 이 ZIP을 가져오는 것만으로 일반 Chat RAG 설정이나 동작이 바뀌지는 않습니다.

패키지 재빌드와 실제 ZIP 설치·검색·공개 페이지 가져오기·내부 주소 차단 검증은 각각 아래 명령으로 실행합니다.

```powershell
npm run build:mcp:duckduckgo
npm run smoke:mcp:duckduckgo
```

인터넷에서 찾은 MCP 실행 예시가 아래처럼 command/args만 있다면 그대로 `Install manifest`에 붙여넣을 수 있습니다.

```json
{
  "chrome-devtools": {
    "command": "npx",
    "args": ["-y", "chrome-devtools-mcp@latest"]
  }
}
```

전체 설정을 직접 다뤄야 할 때는 MCP detail의 `Advanced JSON`을 열어 확인합니다.

```json
{
  "enabled": true,
  "discoveryTimeoutMs": 5000,
  "callTimeoutMs": 300000,
  "servers": [
    {
      "id": "local_docs",
      "enabled": true,
      "type": "stdio",
      "command": "node",
      "args": ["tools/mcp-server.js"],
      "discoveryTimeoutMs": 15000,
      "autoApproveReadOnly": true,
      "ragSearchEnabled": true
    }
  ]
}
```

느리게 시작하는 서버는 `servers[].discoveryTimeoutMs`로 해당 서버만 1,000~60,000ms 범위에서 discovery 제한을 늘릴 수 있습니다. ZIP의 `mcp-package.json`에도 같은 필드를 사용할 수 있습니다.

MCP tool은 `mcp__<serverId>__<toolName>` 형태로 Agentic tool schema에 등록됩니다. Resource와 prompt는 `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt` bridge tool로 읽습니다. Mutating 또는 read-only 여부가 불확실한 MCP tool은 approval 요청으로 남고, 승인 후 replay 결과가 기존 tool result처럼 session에 이어집니다. MCP 설정에는 token 값을 직접 넣지 말고 필요한 경우 `envFromHost`로 환경 변수 이름만 전달하세요.

Agentic 출력은 step별로 읽습니다.

- `[step N]` header는 해당 판단/실행 단계가 시작되었음을 먼저 보여줍니다.
- `Reasoning - step N`은 모델의 `reasoning_delta`만 모은 블록입니다. 일반 답변과 섞이지 않으며 Markdown으로 렌더링됩니다.
- `Output - step N`은 사용자에게 보일 모델 답변 또는 다음 로그 설명입니다.
- `Command`는 모델이 선택한 tool call입니다. 기본적으로 접혀 있으며 펼치면 tool 이름, call id, 입력을 볼 수 있습니다.
- `Result`는 tool 실행 로그와 반환값입니다. 기본적으로 접혀 있으며 필요한 경우만 펼쳐 디버깅합니다.
- `Recovery`는 `empty_response`, `invalid_tool`, `artifact_incomplete` 같은 복구 시도를 표시합니다. `artifact_incomplete`는 파일 산출물이 필요한데 write/patch와 read-back 검증 없이 모델이 최종 답변하려 할 때 다음 step으로 되돌리는 신호입니다.
- `Error`는 복구 한도 초과, provider 오류, stream 중단 같은 최종 실패를 표시합니다.

Step의 오류 묶음을 펼치면 각 실패와 재시도에 대해 오류 원문, 중첩 `cause`와 호출 스택, 예외의 파일·행·열, 현재 함수와 호출한 함수, 직전에 완료한 모델/도구 작업, 오류가 전달된 함수 목록, 최근 실행 이력을 확인할 수 있습니다. 도구 이름·호출 ID·명령·작업 경로·종료 코드와 실행/세션/모델 식별 정보도 함께 기록됩니다. 병렬 도구는 호출 ID별 입력과 동시 요청 목록을 구분합니다. 예외를 던지지 않고 실패 결과를 반환한 도구는 실제 예외 발생 위치 대신 실패를 관측한 함수와 스택을 명시합니다. 스택의 행·열은 실행 중인 JavaScript 파일 기준입니다.

도구 호출은 실행 전에 이름과 JSON 스키마(필수 필드, 타입, 허용 값, 추가 필드)를 검사합니다. 명시적인 `null`·문자열·배열을 빈 인자 객체로 바꾸지 않습니다. 한 모델 응답에 유효한 호출과 잘못된 호출이 섞여 있으면 해당 응답 전체를 실행하지 않고, 검증 오류를 모델에 돌려주어 기존 복구 한도 내에서 수정하도록 합니다. 이는 잘못된 호출의 **실행을 차단**하는 기능이며, 모델이 처음부터 올바른 토큰만 생성하도록 보장하는 추론 서버의 제약 디코딩과는 구분됩니다.

도구 결과 요약과 오류/복구 상세에는 다음 분류, 판단 확실성, 실행 여부, 근거 및 확인할 항목을 표시합니다.

| 분류 | 판단 근거 |
| --- | --- |
| 모델 호출 형식 오류 | 이름·인자가 호출 규격과 불일치. 실행 전 차단됨 |
| 도구 설정 오류 | 앱에 등록된 스키마나 실행 함수가 잘못됨 |
| OS·환경 오류 | `ENOENT`, `EACCES` 등 구조화된 OS/연결 오류 코드 |
| 명령·구문 오류 의심 | 실패 종료와 stderr의 셸·CLI·언어 구문 오류 표식. 모델 명령인지 실행 파일 내부 오류인지는 미확정 |
| 실행 후 실패 | 실패 종료 코드, `ok: false`, MCP의 `isError: true` |
| 반환 결과 검증 실패 | 반환값 누락 또는 성공 표시와 실패 종료 코드 등의 모순 |
| 실행 정책 차단 / 시간 초과 / 취소 / 원인 미확정 | 정책 오류, 시간 제한, 취소 신호 또는 부족한 근거 |

`ENOENT`만으로 모델이 경로를 잘못 썼는지 설치가 누락됐는지 단정하지 않습니다. 빈 검색 결과나 정상 종료의 stderr만으로 실패 판정을 내리지 않습니다. 종료 코드 0은 작업 의도까지 충족했다는 보장이 아니며, 결과의 의미적 정확성은 실제 파일·테스트·작업별 검증으로 확인해야 합니다. 실행 후 실패·시간 초과는 이미 변경이 발생했을 수 있어, 분류 기능 자체가 변경 도구를 자동 재실행하지 않습니다. 분류와 검증 상세는 큰 출력의 별도 저장 및 실행 기록 재열기 이후에도 보존됩니다.

모델 통신 오류에는 요청 주소, 응답 상태·전송/압축 헤더·서버 요청 ID, 시간 제한·경과 시간·마지막 수신 시각, 수신 바이트/청크/SSE 수, `finish_reason`/`[DONE]` 수신 여부와 도구 인자의 완성 여부를 추가합니다. `모델 HTTP/스트리밍 진단`의 `responseAssembly`에는 오류 직전까지 조립한 `content`, `reasoningContent`, 도구별 `argumentsText`(파일 생성 내용 포함), 미처리 `unparsedBuffer`, JSON 응답의 `rawJson`, 마지막으로 해석을 시도한 `lastSseEvent`와 각 원문 길이를 기록합니다. `Invalid EOF state`의 연결 종료 주체처럼 클라이언트에서 확정할 수 없는 원인은 단정하지 않고 확인할 항목을 표시합니다. 진단은 실행 기록에 저장되어 다시 열어도 유지됩니다. 인증 정보는 마스킹하고 모델 요청 입력은 복사하지 않으며, 긴 응답/출력/스택은 크기 제한에 따라 앞뒤를 보존하고 생략량을 표시합니다. 이 정보는 변경 적용 후 발생하는 오류부터 수집되며 과거에 저장하지 않은 정보는 복원할 수 없습니다.

Agentic output 영역이 맨 아래에 붙어 있는 상태라면 새 segment가 들어올 때 자동으로 bottom sticky scroll이 유지됩니다. 사용자가 중간 로그를 직접 보고 있으면 강제로 스크롤을 끌어내리지 않습니다.

승인 요청은 `대화` 안의 구조화된 승인 카드로 표시됩니다. 카드에서 목적, 명령/입력, 영향 범위, 위험 수준, 승인 필요 이유를 확인한 뒤 승인하거나 거절합니다. 버튼이 보이지 않는데 `approval_required`가 stream에 있다면 `tool_result.output.approvalId`로 pending approval row를 합성해야 하는 상태입니다. Admin에서 `Always allow approvals`를 켠 뒤 새로 시작한 run은 file/terminal/process approval gate를 즉시 통과하지만, 이미 만들어진 pending approval이나 과거 기록은 소급 변경하지 않습니다.

디버깅할 때는 세 곳을 함께 확인합니다.

- app log의 `agentic_event` stream payload
- `data/agentic/state.sqlite`의 `runs.events_json`과 `runs.final_text`
- renderer DOM의 `data-agentic-segment-kind="reasoning"`, `"assistant_text"`, `"command"`, `"tool_result"`, `"approval"`, `"error"`

### 5.6 Agentic provider metadata

Qwen 3.5/3.8의 모델·서버별 reasoning 옵션은 `upstream.modelOverrides[wire model ID].qwen`으로 지정합니다. `familyVariant`, `serverKind`, `toolTextFormat`, `reasoning`을 지원하며, 모델 ID 자체는 바꾸지 않습니다. 공개 3.8-27B의 effort는 `low/medium/xhigh`, DashScope 3.8-max는 `low/medium/high/xhigh`로 구분합니다. 미확인 서버에는 임의 옵션 변환을 적용하지 않습니다.

`agentic.runtime`의 기본값은 `maxToolCalls: 0`(무제한), `toolCheckpointInterval: 200`, `maxParallelToolCalls: 4`, `maxRepeatedRecoveryReason: 3`, `maxDelegationDepth: 1`, `maxConcurrentChildren: 3`입니다. 기본적으로 도구 200회마다 진행 상태를 저장하고 같은 실행을 이어갑니다. `maxToolCalls`를 양수로 설정하면 부모와 자식이 공유하는 실제 상한이며 체크포인트가 이를 초기화하지 않습니다. 기존 설정에 저장된 200 등의 양수는 유지하므로 무제한 실행이 필요하면 0으로 변경하세요. 같은 응답 오류가 복구 한도를 소진하면 통신 재시도로 한도를 초기화하지 않습니다. 단계 수 무제한 설정은 유지합니다.

문서 편집은 읽은 원문과 쓰기 전 텍스트를 세션별 불변 스냅샷으로 보관합니다. `read_source`로 편집·압축 전 내용도 문자 범위별로 복원할 수 있습니다. 모델이 만든 문서 편집 완료 조건에 따라 읽기 전용 LLM이 원문과 결과를 양방향으로 분할 검토하고, 통과한 구간을 저장해 재개합니다. 파일 저장 일치 여부와 의미 검토 결과는 별도로 기록합니다. 검토 오류·근거 부족은 완료로 처리하지 않으며 `document_review_pending`으로 남깁니다. 대용량 문서는 검토 호출과 로컬 스냅샷 저장 공간이 추가로 필요합니다.

실행 화면에는 변경 근거와 마지막 변경 이후 검증을 바탕으로 `구현 및 검증 완료`, `구현됨 · 검증 미확인`, `이미 충족 · 검증 완료`, `작업 미완료`를 구분해 표시합니다. 일반 코드 변경이 확인됐고 검증을 별도로 요청하지 않았다면, 검사 결과가 없다는 이유만으로 완료된 작업을 반복시키지 않습니다. C/C++ 변경은 아래의 빌드·링크 확인 기준을 적용합니다. 실제 검사 실패나 근거 없는 검증 성공 주장은 계속 확인합니다. 최종 응답이 완료 검사를 통과하면 남아 있는 TODO 상태도 정리하며, TODO 정리는 개별 항목의 독립 검증을 의미하지 않습니다.

작업 시작 시 현재 선택된 LLM이 사용자 요청에서 완료 조건을 정합니다. 원래 요청과 중간 추가·변경 지시를 순서대로 보존하며, 단순한 “계속”은 이를 지우지 않습니다. 각 조건은 요청 원문과 연결되며 답변, 조사 근거, 실행 결과, 변경, 파일 산출물, 검사 성공, 제한 준수 중 필요한 증거를 지정합니다. 파일 수정 금지나 기존 함수 보존은 제한 준수 조건이며 테스트 성공을 요구하는 조건이 아닙니다. 일반 질의에는 답변 또는 조사 근거만 필요하고, 명령 실행·결과 보고 요청은 실패 결과를 정확히 보고해도 완료할 수 있습니다. 구현에 필요한 검사는 요청 범위와 위험에 맞추며 문서나 설명에 일률적으로 빌드를 요구하지 않습니다. 복구 과정에서 조건을 추가하거나 질의를 구현 요청으로 확대하지 않습니다.

최종 응답마다 LLM이 고정된 조건·원래 요청과 관찰된 근거를 대조해 충족·이미 충족·미충족·진행 불가를 판정합니다. 런타임은 인용된 증거가 실제로 존재하는지, 요청한 산출물이 이번 작업에서 생성·갱신됐는지, 실행이 종료됐는지, 검사가 현재 입력 상태에서 성공했는지를 확인합니다. 기존 파일의 반환이나 백그라운드 서비스 시작을 요청했다면 각각 기존 파일·시작 증거를 인정합니다. 답변의 실행·수정·검증 성공 주장도 근거가 필요합니다. 실행 종료(`status`)와 작업 판정(`taskStatus`), 검사 성공은 별도로 기록하고 화면·저장된 기록에 같은 판정을 표시합니다. 판정이 없으면 작업 완료로 표시하지 않습니다.

완료로 판단한 조건이나 성공 주장에 근거 ID가 빠지거나 다른 종류의 근거가 인용됐고, 해당 조건에 맞는 관찰 근거가 이미 있다면 판정 안에서 한 번 인용을 교정합니다. 파일 저장 실행 기록은 실제 변경·산출물 근거와 구분합니다. 인용 교정에 실패하면 `완료 판정 미확인`으로 남기며 파일 작성을 반복하지 않습니다. 실제 산출물 누락·다른 경로·오래된 버전·내용 미충족은 계속 미완료로 판정합니다.

판정에는 원문·변경 전후 내용과 터미널·MCP 출력 스냅샷을 전달합니다. 긴 근거는 판정 전용 읽기 도구로 나누어 읽고, 정확한 인용과 내용 해시가 포함된 중간 판정 기록으로 문맥을 압축·재개합니다. 작업 실행 도구를 호출하거나 결과물을 다시 작성하지 않습니다. 호출 사용량에 포함하며 지원 모델에서는 낮은 추론 강도를 사용합니다. 호출별 시간 한도는 연결 설정에 따라 45~180초(기본 90초), 단계당 최대 128회입니다. 일시적인 연결 오류와 형식 오류는 각각 한 번 판정 단계에서 복구합니다. 실패한 조건 생성은 다음 시도에서 재요청할 수 있습니다. 같은 조건·답변·근거의 성공 판정은 재사용합니다. 복구할 수 없는 오류·입력 한도 초과는 `완료 판정 미확인`, 문서 의미 검토 중단은 `완료 판정 대기`로 표시하며 구현을 다시 시작하지 않습니다. 요청 의도와 근거의 의미상 관련성은 LLM 판단에 의존합니다.

C/C++ 헤더·구현을 수정하면 선언·정의·호출부의 함수명과 한정자를 함께 확인하고, 현재 변경 상태에서 영향받은 대상을 빌드·링크하도록 안내합니다. `g++`, `clang++`, `cl`/`clang-cl`, CMake, Make/Ninja, MSBuild의 일반 빌드 명령을 인식합니다. `-c`, `-fsyntax-only`, `/Zs` 등의 성공은 링크 검증으로 인정하지 않으며, 관계없는 테스트의 성공으로 컴파일·링크 실패를 덮지 않습니다. 실패 진단의 일부는 작업 기록과 복구 안내에 남깁니다. 컴파일러가 없거나 사용자가 검사를 금지하면 그 사유와 빌드 미검증을 명시해 종료할 수 있습니다. 도구를 자동 설치하거나 언어 서버를 새로 실행하지 않습니다. 프로젝트의 검사 명령이 독자적인 래퍼이거나 response file에 숨겨져 있으면 자동 판정이 제한될 수 있습니다. 이 표시는 실행 근거이며 전체 코드의 무결성 보장은 아닙니다. 비교 근거와 C++ 재현 검사는 [C/C++ 검증 개선](docs/agentic-native-verification-2026-10-22.md)을 참고하세요.

추론과 최종 JSON이 같은 출력 한도를 사용하는 모델에는 판정 출력 여유를 확보합니다. 응답이 잘리면 문맥·모델 한도 안에서 출력 예산을 늘려 한 번 재시도합니다. 문맥에 들어가지 않는 예산을 강제하거나 무한 재시도하지 않습니다.

현재 실행에서 직접 컴파일러의 `-o` 또는 `/Fe`로 만든 실행 파일은 읽기 정책 안에서 내용 해시를 확인한 경우 `./app.exe`처럼 경로를 지정해 실행한 결과도 검사로 기록합니다. 테스트 실행이 실패하면 재빌드만으로는 실패 기록을 지우지 않으며 해당 실행도 다시 성공해야 합니다. 내용이 달라진 실행 파일, PATH로만 찾는 명령, 도움말 실행은 이전 빌드의 성공 근거를 물려받지 않습니다.

터미널과 쓰기 가능한 MCP로 변경한 로컬 파일도 실행 전후 관찰 범위 안에서 완료 근거에 포함합니다. 승인 후 실행도 전후 상태를 기록해 재개 시 전달합니다. 읽기 정책과 파일·시간 한도를 적용하며 SSH·비밀 파일·의존성·빌드 산출물 폴더는 일반 관찰에서 제외합니다. 명시된 SSH 산출물은 원격 백엔드에서 별도로 읽어 버전과 내용을 확인합니다. `python.exe -m pytest`, `.\gradlew.bat test` 등 Windows 검사 명령과 실행 파일 경로도 인식합니다. 완전한 입력 스냅샷이 있는 검사는 재개 후에도 입력이 같으면 유지하고, 달라지면 다시 확인합니다. 입력 범위가 불완전하거나 과거 형식이면 보수적으로 무효화합니다. 코드 검사와 무관한 메모 수정은 검사를 무효화하지 않지만 검사에서 읽는 문서·데이터는 입력에 포함합니다. 자세한 완료 기준과 관찰 한도는 [로컬 코딩 검증](docs/agentic-local-verification.md), 설정·진단·평가 명령은 [Agentic Qwen 런타임](docs/agentic-qwen-runtime.md)을 참고하세요.

```json
{
  "metadata": {
    "agentic": {
      "enabled": true,
      "tool_timeout_ms": 15000,
      "tool_output_max_chars": 12000
    },
    "rag": {
      "enabled": true,
      "doc_top_k": 20
    }
  }
}
```

Agentic mode는 step 수로 실행을 종료하지 않습니다. Wiki/conversation 조회뿐 아니라 workspace policy와 approval gate를 통과한 file, patch, terminal/process, memory, session search 도구를 사용합니다. 데스크톱 renderer에는 sequenced `agentic:run-event` IPC가 진행 상황을 전달하고, 외부 Provider REST 요청에는 `agentic_event` SSE가 같은 runtime 진행 상황을 전달합니다. Renderer는 IPC event를 step별 transcript로 복원하므로, reasoning text를 일반 답변 text에 섞거나 run 전체 thinking 블록 하나로 합치면 안 됩니다.

### 5.7 Local Wiki REST API

Wiki REST API는 loopback 전용입니다. Authorization header를 거부하고, payload 안의 token, api key, baseUrl, headers 같은 runtime 연결 값도 거부합니다.

지원 endpoint:

- `POST /v1/wiki/docs`
- `POST /v1/wiki/query`

`/v1/wiki/docs`는 `wiki/*.md` 경로 문서를 create, update, upsert, skip 방식으로 저장하는 용도입니다.

`/v1/wiki/query`는 내부적으로 Provider self-call을 사용해 Wiki RAG 답변, citation, citation audit, ragTrace를 반환합니다.

## 6. 데이터와 파일

앱 데이터 root:

```text
dirname(process.execPath)/data
```

Portable 실행:

```text
%PORTABLE_EXECUTABLE_DIR%/data
```

주요 파일:

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| Wiki DB | `data/llm_wiki.sqlite` |
| 채팅 history | `data/llm_wiki.sqlite` |
| Agentic session DB | `data/agentic/state.sqlite` |
| Agentic approvals/processes | `data/agentic/approvals.json`, `data/agentic/processes/` |
| Agentic skill packs | `data/agentic/skill-packs/` |
| 관리형 MCP packages | `data/mcp/packages/` |
| Chat/Agentic 이미지 첨부 | `data/attachments/chat/` |
| Provider key | `data/secrets/provider_key.bin` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| master key | `data/secrets/local_secret_key.bin` |
| 로그 | `data/logs/app.log` |
| bootstrap 오류 | `data/logs/bootstrap-error.log` |
| renderer 진단 | `data/logs/renderer-diagnostics.log` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB | `data/lancedb/wiki_vectors/` |
| Transformers cache | `data/models/transformers/` |

## 7. 빌드와 패키징

전체 빌드:

```bash
npm run build
```

Windows installer:

```bash
npm run dist:win
```

Windows portable:

```bash
npm run dist:win:portable
```

Windows zip:

```bash
npm run dist:win:zip
```

Linux:

```bash
npm run dist:linux
```

패키징은 `electron-builder`를 사용합니다. `resources/`는 `extraResources`로 포함되며, native `.node`, `better-sqlite3`, `onnxruntime-node`, `@lancedb`, `@vscode/ripgrep-*` 실행 파일은 `asarUnpack`에 포함됩니다. Agentic 파일 검색과 터미널 명령은 배포물 안의 `rg` 실행 파일을 우선 사용합니다.

## 8. 검증 명령

전체:

```bash
npm run smoke:all
```

기본 설정:

```bash
npm run smoke:config
npm run smoke:paths
npm run smoke:provider:validate
npm run smoke:ipc-contract
npm run smoke:electron-security
```

Provider와 upstream:

```bash
npm run smoke:provider
npm run smoke:openwebui:e2e
npm run smoke:upstream-adapters
npm run smoke:llm-continuation
```

Wiki와 RAG:

```bash
npm run smoke:wiki-store
npm run smoke:wiki-materialize
npm run smoke:wiki-lifecycle
npm run smoke:wiki-query
npm run smoke:db-fresh-schema
npm run smoke:wiki-search-projection
npm run smoke:wiki-search-rebuild-process
npm run smoke:wiki-lance-capabilities
npm run smoke:wiki-search-lance-only
npm run smoke:wiki-rag-worker
npm run smoke:wiki-import-folder
npm run smoke:wiki-kb-zip
npm run smoke:wiki-rest-api
npm run smoke:rag-eval-suite
```

Agentic:

```bash
npm run smoke:agentic-rendering
npm run smoke:agentic-workspace-ui
npm run smoke:agentic-session-db
npm run smoke:agentic-runtime-loop
npm run smoke:agentic-file-tools
npm run smoke:agentic-recovery-repeat
npm run smoke:agentic-loop
npm run smoke:agentic-rag
npm run smoke:agentic-tool-validation
npm run smoke:agentic-long-form
npm run smoke:agentic-cancel
npm run smoke:agentic-openai-json-fallback
npm run smoke:agentic-openai-native-then-fallback
npm run smoke:agentic-always-streaming
npm run smoke:agentic-slash-commands
npm run smoke:agentic-mcp-management
npm run smoke:mcp-process-manager
npm run smoke:mcp-rag
```

UI:

```bash
npm run smoke:workspace-ui
npm run smoke:knowledge-wiki-ui
npm run smoke:admin-ui
npm run smoke:admin-diagnostics-ui
npm run smoke:chat-attachments
npm run smoke:chat-attachment-paste-ui
npm run smoke:conversation-find
npm run smoke:html-preview
npm run smoke:long-prompt-rendering
npm run smoke:chat-model-sync
npm run smoke:renderer-bootstrap-resilience
npm run smoke:help-about-menu
```

Lifecycle과 packaging:

```bash
npm run smoke:main-lifecycle
npm run smoke:graceful-gpu-shutdown
npm run smoke:sqlite-lifecycle
npm run smoke:open-source-license-notice
npm run smoke:packaged-lancedb-deps
```

실제 bundled E5 또는 LLM이 필요한 검증:

```bash
npm run benchmark:wiki-search-fusion -- --mode semantic-first-validation
npm run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20
npm run smoke:search-semantic-first-bundled-assets
npm run smoke:rag-chat-40-docs:real
npm run smoke:rag-chat-40-docs:real-natural
```

## 9. 문제 해결

### 앱 시작에 실패합니다

확인할 것:

- `data/logs/bootstrap-error.log`
- native module ABI 오류
- data folder write permission
- LanceDB native module load 오류
- secret decrypt 오류

native rebuild:

```bash
npm run rebuild:native
```

### upstream 모델 목록이 안 나옵니다

확인할 것:

- Admin의 Base URL이 endpoint를 제외한 서버 기준 URL인지
- token이 필요한 서버인지
- token profile이 맞는지
- upstream이 설정 계열에 맞는 models endpoint를 제공하는지
- Admin model catalog 오류 메시지

### 응답이 비어 있거나 잘립니다

확인할 것:

- model max output token
- `max_tokens` 지원 여부
- `modelOverrides`
- continuation protocol 로그
- upstream timeout
- RAG context가 너무 큰지

### payload too large 오류가 납니다

오류가 발생한 경로를 먼저 구분합니다.

- 일반 Chat RAG: 모델별 `컨텍스트 윈도우 (토큰)`, 출력 예산과 참고 자료 수(Top K)를 확인합니다. 고정 문자 설정과 `rag.upstreamMaxBytes`는 이 경로를 줄이지 않습니다. 현재 질문 자체가 너무 크면 직접 나누어 입력합니다.
- 비-RAG 채팅·공용 LLM 작업: 기존 byte fitting과 `rag.upstreamMaxBytes`를 확인합니다. 신규 Wiki 생성·원문 대조는 이 바이트 제한 대신 모델 컨텍스트와 출력 예산을 확인합니다.
- Agentic: 1 MiB 전송 상한과 세션 압축 진단을 확인합니다. 필수 입력까지 초과하면 지시를 나눕니다.
- Provider 수신 요청은 별도 8 MiB 기본 상한이며 외부 프록시의 HTTP 413도 별도로 확인합니다.

### 검색 결과가 적습니다

확인할 것:

- Wiki page가 active인지
- 가져온 자료가 작성 중 초안에만 있고 Wiki로 저장되지 않은 상태인지
- tag나 category 필터가 걸려 있는지
- `npm run smoke:wiki-query`
- semantic vector cutoff가 너무 높은지

### Semantic vector가 계속 skipped입니다

확인할 것:

- embedding provider가 `local_transformers`인지
- bundled multilingual E5 모델 파일이 있는지
- embedding model과 dimensions가 내장값으로 고정되어 있는지
- LanceDB native module이 로드되는지
- token env에 실제 token이 들어 있는지
- search projection queue/실패 건수가 남아 있는지
- active generation과 필수 LanceDB index가 준비됐는지
- projection drain 또는 explicit full rebuild가 필요한지

### 검색 순서 품질이나 지연을 확인하고 싶습니다

current Wiki가 active generation에 모두 반영됐는지 먼저 확인하고 `npm run benchmark:wiki-search-fusion -- --warm-runs 20`으로 품질·지연을 검사합니다. trace의 `graph_ms`가 높으면 graph 확장, `final_rrf_ms`가 높으면 후보 결합, `head_validate_ms`가 높으면 revision 검증, `fetch_ms`가 높으면 matched-chunk 조회를 점검합니다. ANN이 실패한 상태에서는 LanceDB BM25/exact/n-gram으로 복구하므로 한국어·영문 의미 검색 품질이 낮아질 수 있습니다.

### 가져온 원문이나 작성 중 초안이 답변에 안 들어갑니다

Workspace RAG는 저장된 Wiki를 근거로 사용합니다. 새 Wiki 편집기에서 가져온 내용을 확인하거나 `정리하기`로 초안을 만든 뒤 저장하세요. 원문 스냅샷은 내부 검수·복구 데이터이며, 구버전 raw 문서는 출처 확인·백업 호환용으로 보존합니다. 별도의 Source 관리나 승격 단계는 없습니다.

### `주요 내용에 누락 가능성이 있을 수 있음` 안내가 보입니다

입력 원문과 Wiki 초안의 대조에서 누락·변경·불확실한 내용을 발견했다는 안내입니다. 검수 패널에서 해당 원문과 Wiki를 비교하고 필요하면 수정한 뒤 다시 검수하거나 `Wiki 저장`을 선택하세요. 의미 보존 경고와 구조적 저장 가능 여부는 별개입니다. 충돌·빈 본문·안전하지 않은 경로·본문 크기 제한 초과는 저장 전에 해결해야 합니다.

### job이 사라졌습니다


## 10. 운영 팁

- 지식 추가에서 긴 원문의 `이전`·`다음`은 Wiki 생성 중에도 사용할 수 있습니다. 모바일에서는 `원문`과 `생성 과정` 탭으로 이동합니다.
- Wiki 생성 중 `생성 과정`에 단계, 경과 시간, 모델 요청, 서버가 반환한 reasoning 및 응답을 표시합니다. reasoning을 제공하지 않는 모델은 응답만 표시하며, 재시도·호환 형식 전환·저장된 단계 재사용도 안내합니다.
- 완료하면 생성 기록을 접고 Wiki 초안을 렌더링합니다. 생성 기록은 다시 펼칠 수 있으며, 최근 12개 기록과 각 요청·응답 최대 16,000자(reasoning 8,000자)를 로컬 가져오기 세션에 보관합니다. 생략된 기록은 화면에 안내하고 이미지 바이너리와 인증 헤더는 기록하지 않습니다.
- 자동 Wiki 작성의 의미 검수에서 확신할 수 없는 내용은 초안에 확인 항목으로 남깁니다. 잘못된 원문 배정·요청 크기·전송 오류로 진행할 수 없으면 원문과 완료한 단계를 보관합니다. `이어서 진행`으로 재시도하세요. 이전 분할 모드의 구조 분할 fallback은 원문을 보존하고 복구 안내를 표시합니다.

- 기본 검색은 벡터 우선 + BM25 추가 + 직접 링크 그래프입니다. 벡터를 사용할 수 없을 때 BM25·exact·n-gram으로 복구합니다.
- semantic vector는 기본 ON 상태로 유지합니다.
- 검색 순서가 어색할 때 projection queue, active generation, channel별 timing을 확인하고 품질 benchmark를 실행합니다.
- 입력 자료는 Wiki 편집기에서 확인·저장한 뒤 답변에 사용합니다.
- UI 변경 후에는 관련 Playwright/CDP smoke를 우선 실행합니다.
- 보안 기본값인 Electron sandbox와 context isolation은 약화하지 않습니다.


로컬 Agentic의 언어 버전·검사 범위·검색 부분 결과 처리 기준: [docs/agentic-local-verification.md](docs/agentic-local-verification.md).

## Agentic RAG 원문 읽기와 보고서 검증

검색은 관련 발췌를 찾는 단계입니다. `rag_retrieve`/`rag_retrieve_page`의 결과가 문서 전문이나 저장소 전체를 뜻하지는 않습니다. 전체 자료 조사 요청에는 다음 도구를 사용합니다.

- `wiki_list_docs`: 승인된 로컬 Wiki 문서를 경로순으로 열거합니다. `pathPrefix`(기본 `wiki/`)와 `limit`(기본 25, 최대 50)을 지정하고 `pagination.nextAfterPath`를 다음 `afterPath`로 넘깁니다. 검색의 1,000건 상한은 적용하지 않습니다. 실시간 목록이므로 조사 중 문서가 추가·변경되면 목록을 다시 확인해야 합니다.
- `wiki_get_doc`: Markdown 표·줄바꿈·공백을 보존한 원문 페이지를 반환합니다. `path`로 시작하고 `pagination.nextOffset`과 첫 응답의 `contentHash`를 다음 요청에 전달합니다. 기본 8,000자, 최대 12,000자이며 위치는 UTF-16 문자 단위, 끝 위치는 제외입니다. 이모지의 두 코드 단위를 분리하지 않기 위해 경계에서 1자가 추가될 수 있습니다. `hasMore=false`까지 읽어야 문서 끝에 도달합니다. `coverage.complete`는 중간 누락 없이 전부 전달된 경우에만 참이며 끝부분만 읽으면 거짓입니다. 문서 내용 변경 시 이어 읽기를 거부하므로 offset 0부터 다시 시작합니다.
- `rag_check_evidence`: 필요한 문서 `paths`와 인용 `citations`를 현재 승인된 원문에 대조합니다. 인용에는 `path`, 읽기 결과의 `contentHash`, 정확한 `quote`를 넣습니다. 반복되는 인용문은 발생 횟수(`occurrenceCount`)와 처음 5개 후보 위치(`matchingOffsets`)를 반환하므로 필요한 `startOffset`을 지정해 재검증합니다. 읽지 않은 구간, 오래된 해시, 원문과 다른 인용은 검증 실패입니다. 한 번에 문서·인용 각각 최대 50개를 검사할 수 있습니다.

읽기 이력은 현재 도구 실행 인스턴스에 한정됩니다. 새 실행에서 검증하려면 다시 읽어야 합니다. 전체 읽기는 모델에 원문이 전달되었다는 뜻이며 모델의 이해·기억·보고서 완전성을 보증하지 않습니다. 인용 검증도 문자열 일치와 읽은 범위만 판정하므로 해석·계산·단위·정정·예외는 별도로 확인해야 합니다. 실제 보고서에는 출처 경로와 줄/문자 범위, 확인하지 못한 범위를 적습니다.

전체 문서를 읽는 요청은 일반 도구 루프에서 처리합니다. 별도 장문 계획 모드는 검색 발췌로 섹션을 작성하며 중복 출처 제거, 줄바꿈 보존, 절단·부분 검색 표시를 적용합니다. 이 모드는 전체 정독을 주장하지 않습니다. MCP 원문은 해당 서버가 제공하는 읽기 도구로 확인해야 하며 위 세 도구는 승인된 로컬 Wiki를 대상으로 합니다. 임포트 과정에서 추출되지 않은 PDF/이미지 원문을 이 도구가 복원하지는 않습니다.

검증 명령: `npm.cmd run smoke:agentic-rag-suite`. 실제 모델 평가는 앱 설정 폴더를 `AGENTIC_EVAL_CONFIG_ROOT`, 결과 폴더를 `AGENTIC_EVAL_OUTPUT`으로 지정한 뒤 `npm.cmd run eval:agentic-rag`를 실행합니다. 실제 모델을 호출하며 임시 Wiki 자료만 사용하고 저장된 연결·인증 설정은 변경하지 않습니다. 원문, 생성 보고서, 수치·인용·완독·모델 전달 원문 대조 결과를 결과 폴더에 저장합니다.
