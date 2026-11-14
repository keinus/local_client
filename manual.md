# 개인 기록 (Private Archive) 사용 매뉴얼

### Agentic 실행 결과

Agentic은 Codex가 만든 답변·계획·도구 실행을 표시합니다. `Codex 응답 완료`는 턴이 끝났다는 뜻입니다. 수행한 검사와 제한은 답변 및 실제 명령 출력에서 확인하세요. 이전 엔진의 별도 완료 심사와 자동 재작업은 제거했으며 과거 실행의 평가 기록은 계속 읽을 수 있습니다.

- 문서 기준일: `2026-11-12`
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

`연결` section에는 `API Paths` 카드도 있습니다. 여기에서 앱이 호출하는 upstream 모델 catalog와 chat 경로를 바꿀 수 있습니다.

### 2.2 Base URL 입력

upstream 서버 주소를 입력합니다.

예:

```text
http://127.0.0.1:11434
http://192.168.50.23:8080
http://192.168.50.23:8080/proxy
```

앱은 Base URL을 서버 기준 URL로 취급합니다. Codex 모델 요청은 `apiPaths.upstreamResponsesPath`, 모델 목록 조회는 `apiPaths.upstreamModelCatalogPath`를 사용합니다.

모델 목록 조회에 쓰는 endpoint 매핑은 Admin `API Paths`의 `Upstream chat`, `Upstream models` 값으로 결정됩니다. Open WebUI를 사용할 때는 이 두 값을 `/api/chat/completions`, `/api/v1/models`로 직접 설정합니다.

Chat, RAG 답변, Wiki 생성, 분석·압축은 공용 생성 큐를 거쳐 로컬 Codex에서 처리합니다. 일반 Chat에서 `Stream`을 끄면 완성된 답변을 반환합니다. Agentic은 별도의 Codex 스레드에서 동작합니다.

Agentic은 모델의 토큰 윈도우와 별도로 upstream 요청 JSON 전체에 **1 MiB(1,048,576바이트)** 상한을 적용합니다. 메시지, 파일 쓰기 인자, reasoning, 도구 정의와 JSON 이스케이프를 포함한 UTF-8 크기를 검사합니다. 작업공간 런타임은 상한 초과 시 전송 전에 기존 이력을 컴팩션하고, 모델 용량을 모르는 경우에도 같은 바이트 검사를 수행합니다. 최신 사용자 지시와 시스템 지시는 보존하며, 원래 대화는 로컬 세션 DB에 남습니다. 압축 후 요청, provider/protocol fallback, LLM 요약 요청도 상한을 넘겨 전송하지 않습니다. nginx의 HTML 응답을 포함한 HTTP 413도 같은 용량 복구 경로로 처리합니다. 필수 입력 자체를 줄일 수 없으면 `upstream_input_too_large_after_history_reset`으로 종료합니다.

`stream: true`는 응답을 나눠 받는 설정이며 요청 JSON 크기를 줄이지 않습니다. 아래 파일 쓰기 분할 옵션도 한 번에 생성할 파일 내용만 제한하므로 누적 이력의 요청 바이트 검사와 함께 적용됩니다.

요청이 **768 KiB**를 넘으면 오래된 문맥 정리를 시작하고 **512 KiB 이하**를 목표로 줄입니다. 최신 사용자 지시·시스템 지시 때문에 목표까지 줄이지 못할 수 있으며, 최종 1 MiB 상한은 항상 적용됩니다. 원문은 로컬 DB에 보존하고 LLM에는 작업 요약, 최근 대화와 필요한 근거만 보냅니다. 압축해도 세션 ID는 유지되며 재시작 시 활성 문맥 체크포인트와 이후 메시지를 복원합니다. 완료된 큰 도구 호출은 결과·파일 경로·해시·원문 참조로 대체하고, 아직 읽지 않은 최신 결과와 승인 대기 호출은 보호합니다. 성공한 파일 쓰기는 최신 결과라도 실행 확인 정보를 남기면서 큰 인자를 외부화할 수 있습니다.

`session_search`는 현재 대화에서 압축된 원문과 도구 인자까지 검색합니다. `session_read`는 검색된 `message_id`의 `content`, `tool_calls`, `reasoning`을 기본 4,000자/최대 8,000자씩 읽으며 `next_offset`과 이웃 메시지 ID를 제공합니다. offset은 JavaScript 문자열의 UTF-16 위치이고, `read_tool_result`의 행 번호와 다릅니다. 기본 검색 범위는 현재 작업공간이며 `all_profile`을 명시하면 프로필 전체를 조회합니다. 취소된 턴은 원문 보관만 하고 활성 문맥과 검색 결과에서 제외합니다.

긴 LLM 응답이 실행 중이면 뒤의 LLM 작업은 의도적으로 기다립니다. 이 대기는 Node.js event loop를 동기적으로 막지 않으므로 renderer IPC, 로컬 파일·도구 실행, Wiki/MCP 검색 같은 비-LLM 작업은 계속 진행할 수 있습니다. 모델 catalog, embedding, Electron IPC, 앱 내부 채팅 호출은 이 FIFO에 포함되지 않습니다.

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

응답 중에는 중단 버튼으로 채팅 요청을 취소할 수 있습니다. streaming 중단 시 이미 표시된 내용은 pending message로 정리되고, 완료된 응답은 history에 저장됩니다.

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
- Upstream API endpoint path

설정 저장 후 upstream idle timeout, API path, RAG, Agentic, upstream 연결 설정은 실행 중인 runtime에 반영됩니다. 저장한 upstream token도 현재 profile과 같으면 즉시 적용됩니다. Wiki 저장·검색·embedding 설정, logging 설정은 시작 시 구성된 store와 service가 계속 사용하므로 `재시작 필요`가 표시됩니다.

기본 endpoint path:

| 설정 | 기본값 | 용도 |
| --- | --- | --- |
| `apiPaths.upstreamModelCatalogPath` | `/v1/models` | OpenAI 호환 upstream 모델 목록 |
| `apiPaths.upstreamChatCompletionsPath` | `/v1/chat/completions` | OpenAI 호환 upstream chat endpoint 매핑 |

### Upstream timeout

`upstream.timeoutMs`는 upstream 응답 헤더 또는 다음 스트림 청크를 기다리는 idle timeout입니다. 기본값은 `900000`ms(15분)이며 스트림 데이터가 들어올 때마다 다시 시작합니다. Agentic 모델 요청의 시간 제한과 복구는 Codex가 관리합니다. 장시간 스트림은 앱이 이 두 한도를 직접 관리하므로 Undici의 기본 5분 body timeout이 먼저 연결을 끊지 않습니다.

Wiki 생성·작성·검수(v3/v4)의 모델 호출은 별도 설정을 사용합니다. `wiki.compositionFirstResponseTimeoutMs`는 첫 모델 응답 대기 제한(기본 `180000`ms), `wiki.compositionIdleTimeoutMs`는 응답 시작 후 데이터 무수신 제한(기본 `60000`ms), `wiki.compositionOverallTimeoutMs`는 호출 전체 제한(기본 `600000`ms)입니다. HTTP 헤더·빈 역할 이벤트·SSE keepalive는 첫 모델 응답으로 세지 않으며, 본문·추론·도구 호출·완료 이벤트가 오면 스트리밍 단계로 전환합니다. JSON 호환 응답은 JSON 본문 수신부터 스트리밍 제한을 적용합니다. 전체 제한은 다른 제한보다 짧아도 그대로 적용하며 재시도나 수신으로 연장하지 않습니다. 세 값은 1~2147483647의 정수(ms)이며 설정을 저장하면 다음 호출부터 반영됩니다. 앱과 실제 모델 평가 스크립트는 같은 `buildKnowledgeRuntime` 함수와 기본값을 사용합니다. 검수 시간 초과 시 완료한 본문은 보존하고 미검수로 표시합니다.

Codex가 모델 연결과 재시도를 관리합니다. 사용자가 취소하거나 응답 시간 제한에 도달하면 진행 중인 턴을 중단합니다.

JSON 응답을 요청한 경우와 다문서 합성 중에도 upstream의 reasoning/content/tool-call 청크 수신은 idle timeout을 갱신합니다. 단일 답변 SSE에서 `finish_reason`을 받으면 뒤따르는 usage 또는 `[DONE]`을 최대 250ms 기다린 뒤 해당 모델 요청의 연결을 정리합니다. 종료 표시와 완전한 도구 인자를 받은 후의 `Invalid EOF state` 등 전송 종료는 완료로 처리하지만, 미완성 프레임·도구 인자, 수신한 서버 오류, 사용자 취소는 성공으로 바꾸지 않습니다. 250ms보다 늦게 도착하는 usage 정보는 수집되지 않을 수 있습니다. `n > 1`인 다중 답변 요청에는 이 조기 종료를 적용하지 않습니다.

연결이 끝나면 이미 받은 SSE 버퍼를 먼저 해석합니다. 마지막 빈 줄이 빠졌더라도 완전한 JSON 이벤트 또는 `[DONE]`이면 조립에 반영합니다. 단일 답변에서 모든 도구 호출의 이름과 인자 JSON 객체가 완성됐으면, `finish_reason`과 `[DONE]`이 모두 없어도 연결 종료를 도구 호출 완료로 인정합니다. 일반 EOF와 `Invalid EOF state` 양쪽에 적용하며 결과의 `finishReasonInferred: true`로 서버의 종료 표시 없이 완료를 판정했음을 구분합니다. JSON이 잘렸거나 추가 도구 호출이 미완성인 경우, 수신한 서버 오류, 사용자 취소는 성공으로 바꾸지 않습니다. 도구 호출이 없는 일반 텍스트와 빈 응답은 종료 표시가 필요합니다. 오류 상세 정보의 `eofRecovery`에는 종료 형태, 버퍼 처리 전후 길이, 마지막 이벤트 반영 여부와 복구 불가 사유를 기록합니다.

RAG 입력 한도 오류 후 문서 압축과 최종 재요청에서도 실제 수신 청크(reasoning, content, SSE heartbeat comment 포함)가 앱의 upstream idle timeout을 갱신합니다. 압축용 JSON 요청의 형식 호환 재시도와 이어쓰기에도 같은 규칙을 적용합니다. 사용자 취소나 앱의 upstream idle timeout은 진행 중인 압축 요청에도 전달되며, 연결을 정리한 뒤 나머지 문서 처리와 최종 재요청을 중단합니다. Thinking 생성 설정은 이 연결 관리와 별개입니다.

Heartbeat와 토큰 전송은 idle timeout을 갱신합니다. upstream 서버가 전체 요청 시간에 적용하는 별도 제한은 서버 설정을 따릅니다.

Timeout, 사용자 취소, 잘못된 SSE, 연결 오류가 발생하면 현재 요청 전용 연결을 파기한 뒤 FIFO lease를 해제합니다. Queue에서 아직 시작하지 않은 요청이 취소되면 upstream에 소켓이나 HTTP header를 만들지 않습니다.

기존 기본값인 `60000`ms 또는 `600000`ms가 저장된 설정은 로드 시 15분 기본값으로 마이그레이션합니다. 사용자가 직접 지정한 다른 timeout 값은 유지합니다.

### RAG 기본값

주요 설정:

| 설정 | 기본값 | 설명 |
| --- | ---: | --- |
| `enabledDefault` | `true` | 요청 metadata가 없을 때 RAG 기본 on/off |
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

일반 Chat RAG는 요청의 `doc_top_k` 또는 `docTopKDefault`를 최대 근거 수로 사용합니다. 관련성 필터를 통과한 상위 결과가 모델 입력 한도에 들어가면 모두 포함하며, `rag.upstreamMaxBytes`(예: 33KB)나 고정 문자 예산으로 다시 줄이지 않습니다. 이 바이트 설정은 비-RAG 채팅과 공용 LLM 작업의 기존 제한으로 유지되지만 신규 Wiki 생성·원문 대조에는 적용하지 않습니다.

Admin → AI 연결 → **컨텍스트 윈도우 (토큰)**에서 선택된 모델의 전체 토큰 한도를 설정합니다. 입력과 출력이 공유하는 한도이며, 출력 예약과 추정 오차 여유를 제외한 공간을 입력에 사용합니다. 범위는 0~2,097,152이고 **0은 자동**입니다. 값은 `upstream.modelOverrides[실제 모델 ID].contextWindow`에 저장되어 일반 채팅·RAG의 예산 계산에 적용됩니다. 저장 후 새 요청부터 적용되며 앱을 재시작해도 유지됩니다. 모델을 전환하면 해당 모델의 값을 표시하고, 저장 전 여러 모델에서 편집한 값도 보존합니다. 자동으로 되돌리면 수동 용량만 제거하고 다른 모델별 설정은 유지합니다. 이 설정은 서버에 로드된 모델의 실제 용량을 늘리지 않습니다. Agentic의 문맥 관리는 Codex에 맡깁니다.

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

## 5. Agentic 사용

목표를 계속 수행하려면 입력창에 `/goal <구체적인 목표>`를 보내세요. `/목표`도 같은 명령입니다. Codex가 목표를 저장하고 여러 턴에 걸쳐 자동으로 이어서 실행합니다. `중지`는 목표를 일시 정지합니다. 같은 대화에서 `/goal <목표>`를 다시 보내면 이전 작업을 이어갑니다. 상태에는 진행 중·일시 정지·진행 불가·한도 도달·완료를 구분해 표시하며, `Goal 완료 · Codex 판정`은 Codex의 판정임을 뜻합니다.

### 시작하기

기존 exe를 실행한 뒤 왼쪽 메뉴의 Agentic을 엽니다. 번들 Codex app-server는 자동으로 시작·종료합니다. OSS 모델 서버는 별도로 연결 가능해야 합니다.

1. AI 연결에서 서버 주소·인증·모델을 설정합니다. 서버는 Responses API, SSE와 도구 호출을 지원해야 합니다.
2. Agentic의 workspace 선택 또는 workspace 변경에서 로컬 폴더나 SSH 작업공간을 고릅니다. 로컬 폴더의 `.agentic/workspace.json`과 `.agentic/policy.json`이 없으면 생성합니다.
3. 새 작업에서 모델을 선택하고 요청을 입력합니다. 첫 실행 뒤에는 같은 thread의 모델을 유지합니다.
4. 실행 중 답변·추론·도구 활동을 확인하고 필요하면 취소합니다. 사용자 승인 모드의 명령은 승인 카드에서 결정합니다.
5. 작업 히스토리에서 이전 대화를 열어 이어서 요청합니다. 새 실행은 저장된 Codex thread를 재개합니다.

설정 > 에이전트 실행에는 Codex 상태, Responses 경로, RAG 사용과 실행 승인이 있습니다. **항상 승인**이 기본이며 기본 로컬 작업공간의 파일 변경·명령·LAN·localhost 접근과 활성 MCP 도구 호출을 승인 요청 없이 진행합니다. 별도로 지정한 작업공간의 읽기·쓰기·실행 제한은 네이티브 파일·셸 도구에 유지됩니다. MCP 서버의 동작 범위는 서버 설정과 도구 allow/deny 목록으로 관리합니다. **사용자 승인**을 선택하면 로컬 파일 변경과 명령 실행에 대한 Codex 승인 요청을 확인합니다. 승인 방식과 대기시간은 기존 대화의 재개를 포함한 다음 실행부터 적용됩니다.

`agentic.apiMode`는 `responses`로 고정되고 기존 Chat Completions 저장값은 자동 전환됩니다. `apiPaths.upstreamResponsesPath` 기본값은 `/v1/responses`입니다. 일반 Chat·Wiki 호출 방식은 유지됩니다.

기본 로컬 작업공간의 항상 승인 실행에는 Windows 샌드박스 설정이 필요하지 않습니다. 사용자 승인이나 명시적으로 제한한 작업공간에서 Windows 초기 설정 안내가 나오면 같은 화면에서 Windows 실행 환경 설정을 누릅니다. Windows 관리자 권한 확인 창이 표시될 수 있습니다. 상태 새로고침만으로 설정을 실행하지 않습니다.

로컬 작업에서는 모델에 현재 OS 이름을 알려주고, Codex가 감지한 기본 셸의 문법을 사용하도록 안내합니다. Windows의 기본 셸은 PowerShell입니다.

### Agentic에서 KB 등록

로컬 작업공간을 선택한 뒤 `"D:\자료\운영기록" 폴더의 데이터를 KB에 등록해줘`처럼 요청하세요. Agentic은 선택한 모델과 작업공간 도구로 자료를 읽고 Wiki용 Markdown을 작성합니다. 준비한 `.md`·`.markdown` 파일이나 PA 형식의 KB ZIP은 `kb_register_file` 도구로 등록합니다. 도구에는 작업공간 안의 파일 경로를 전달합니다.

Markdown에는 `wiki/` 아래의 문서 경로를 지정할 수 있습니다. 생략하면 파일 경로에서 고정된 문서 경로를 만듭니다. ZIP은 백업에 기록된 경로를 사용합니다. 재등록하면 같은 경로의 문서를 건너뛰며 등록·건너뜀 수와 검색 색인 대기 상태를 반환합니다. **항상 승인** 모드에서는 KB 등록도 승인 카드 없이 진행하며, `이 문서도 넣어줘` 같은 후속 요청에도 같은 승인 방식을 적용합니다. **사용자 승인** 모드에서는 KB 등록 카드를 승인해야 합니다. 이전 버전에서 시작한 대화는 KB 등록을 처음 요청할 때 PA에 저장된 대화 내용을 새 Codex 세션으로 이어갑니다.

색인이 반영되면 Knowledge의 `RAG 검색`에서 문서를 확인할 수 있습니다. 수동 색인 설정에서는 검색 색인 작업을 실행하세요.

### 작업 화면

상단 `작업 기록`에서 이전 작업을 열고, 중앙의 `대화`, `요청·계획`, `변경`, `검증`, `실행 기록` 탭을 사용합니다. `작업 검토`에는 변경 파일, 작업 진행, 검증 근거가 있습니다. 화면 폭에 따라 고정 패널이나 화면 위에 겹쳐 열리는 패널로 표시됩니다.

대화에는 답변과 승인 카드가 나타납니다. 활동과 실행 기록에는 Codex의 명령·도구 결과·추론이 표시됩니다. 검증 탭은 실제 명령과 종료 코드를 보여 줍니다. 종료 코드 0이 모든 요청을 충족했다는 보장은 아닙니다. 과거 엔진의 평가 내역은 이전 실행에서 계속 볼 수 있습니다.

Agentic은 Codex의 `update_plan` 도구를 기본으로 켭니다. 모델이 도구를 호출하면 `작업 상태`와 `요청·계획`에 단계와 진행 상태가 표시됩니다.

실행 기록의 `불러온 호출 N개`는 현재 목록에 불러온 요청·응답 기록 수입니다. `다음 기록 있음`이 표시되면 더 불러올 수 있습니다. 앱 실행이 끝났지만 개별 도구의 종료 응답을 받지 못했다면 `결과 미수신`, 기록을 조회하지 못했다면 `상태 확인 필요`로 표시합니다. 이는 도구의 성공·실패 판정이 아니며, 탭을 다시 열거나 새로고침하면 저장된 최신 결과를 반영합니다.

변경 탭은 현재 workspace의 Git 상태와 diff를 보여 줍니다. 과거 실행을 열어도 Git 영역은 현재 파일 상태입니다. 커밋·stage·push·worktree UI와 탐색기·VS Code 열기는 기존대로 사용합니다.

입력 초안·첨부·선택 범위는 앱이 열린 동안 작업별로 유지됩니다. 넓게 쓰기와 대화 찾기, 텍스트·이미지 첨부를 사용할 수 있습니다. Codex가 지원하는 이미지 형식과 모델의 이미지 입력 지원이 필요합니다. 생성된 로컬 이미지 파일은 기존 산출물 미리보기에서 확인합니다.

### 검색과 확장

RAG를 켜면 기존 Wiki/MCP 검색 결과의 출처·제목·발췌를 Codex 입력으로 전달합니다. `agentic.rag.enabled`와 요청의 검색 선택을 따릅니다. 발췌 전달은 원문 전체의 완독을 뜻하지 않습니다.

Admin의 MCP 설치·설정·테스트와 Skills 관리 화면은 유지됩니다. 활성 MCP 서버는 Codex에 연결하고 명시적으로 고른 `/skill`은 native skill 입력으로 넘깁니다. 다른 slash 명령은 원래 명령을 전달하며 이전 엔진 전용 workflow 프롬프트는 삽입하지 않습니다.

### SSH와 저장

SSH 연결 화면에서 호스트 키를 확인하고 필요하면 재연결합니다. Codex와 모델·MCP 연결은 로컬에 있습니다. 원격 파일은 SFTP로 처리하고, 셸 명령은 원격 Linux 작업 폴더의 `/bin/sh`에서 SSH 계정 권한으로 실행합니다. 모델에 이 원격 환경을 명시하며, 사용자 승인 모드에서는 명령 실행 전에 확인합니다. SSH 호스트에 Codex 설치나 포트 포워딩은 필요 없습니다.

앱 실행 기록은 `data/agentic`, Codex 상태와 세션은 `data/agentic/codex`에 저장합니다. 과거 사용자·답변 문맥은 첫 전환 때 전달하고 이전 시스템·도구 프롬프트는 제외합니다. 과거 승인 재개 데이터로 명령을 다시 실행하지 않습니다.

첫 전환 배포는 전체 설치본/Windows zip으로 설치하세요. `app.asar`만 교체하면 새 실행 파일이 누락될 수 있습니다. 자세한 경계와 검증은 [Codex 실행 엔진](docs/agentic-codex-runtime.md)을 참고하세요.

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
npm run smoke:chat-validation
npm run smoke:ipc-contract
npm run smoke:electron-security
```

Chat과 upstream:

```bash
npm run smoke:chat-in-process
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
npm run smoke:rag-eval-suite
```

Agentic:

```bash
npm run smoke:agentic-rendering
npm run smoke:agentic-workspace-ui
npm run smoke:agentic-session-db
npm run smoke:agentic-loop
npm run smoke:agentic-rag
npm run smoke:agentic-cancel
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

## Agentic RAG 검증

`npm.cmd run smoke:agentic-rag`는 검색 결과가 실제 Codex를 거쳐 모델 요청에 전달되는지 확인합니다. 공용 검색 회귀는 `npm.cmd run smoke:agentic-rag-suite`로 검사합니다. 실제 모델의 이해·생성 품질은 별도 평가 대상입니다.
