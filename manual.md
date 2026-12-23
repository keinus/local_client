# 개인 기록 (Private Archive) 사용 매뉴얼

### Agentic 실행 결과

Agentic은 Codex가 만든 답변·계획·도구 실행을 표시합니다. 실행 상태의 `완료`는 Codex 턴이 끝났다는 뜻입니다. 수행한 검사와 제한은 Codex 답변에서, 명령 출력과 종료 코드는 `검증` 탭에서 확인하세요. 이전 엔진의 별도 완료 심사와 자동 재작업은 제거했으며 과거 실행의 평가 기록은 계속 읽을 수 있습니다.

- 문서 기준일: `2026-12-13`
- 관련 문서: [README](./README.md), [PRD](./prd.md)

## 1. 준비와 설치

### 1.1 필요한 도구

- Node.js 22.13 이상(22.x) 또는 24.x 이상. 현재 잠금 의존성의 `pdfjs-dist`가 `>=22.13.0 || >=24`를 요구하며 이번 검증은 Node 24에서 수행했습니다.
- npm
- Windows에서 native module prebuild를 받지 못하는 환경이라면 Python 3, Visual Studio Build Tools C++ 도구

현재 프로젝트는 Electron 43.8.11, TypeScript, `better-sqlite3`, Transformers.js를 사용합니다. native module이 Electron ABI와 맞아야 하므로 설치 후 문제가 생기면 native rebuild를 다시 실행합니다.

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

왼쪽 메뉴에서 `Admin` 또는 `설정`을 엽니다.

- **환경 설정**에서 서버 주소, API 토큰, 기본 모델, 내 자료 검색, 최대 근거 수, 명령 실행 승인을 설정합니다. `모델과 연결 옵션`에서 모델별 응답 설정과 서버 요청 경로를, `검색 옵션`에서 벡터 검색과 순위를 조정합니다. Responses 경로와 Codex 상태는 `에이전트 옵션`에서 확인합니다.
- **도구 관리**에서 스킬과 MCP 서버를 관리합니다. 서버별 설정은 해당 서버의 상세 화면에서, 전체 설정은 `JSON 편집`에서 엽니다.
- MCP의 `command`에 `./tools/server.exe`처럼 경로를 입력하면 앱 실행 파일이 있는 폴더를 기준으로 찾습니다. `node`, `npx` 같은 명령 이름은 PATH에서 찾습니다. `cwd`도 실행 파일 기준이며 비워 두면 실행 파일이 있는 폴더를 사용합니다.
- `args`의 일반 상대 경로는 서버의 작업 폴더를 따릅니다. `args`나 `env`에서 앱 실행 파일 기준 경로가 필요하면 `{exeDir}/tools/server.js`처럼 입력하세요. 설정을 저장하면 앱의 `data/mcp` 아래에 있는 절대 경로는 상대 경로로 변환됩니다.
- **작업과 기록**에서 작업, 프로세스, 저장된 대화를 확인합니다. 검색 색인 복구와 로그 보관 정책은 각각 `인덱스 유지보수`와 `로그 설정`에서 관리합니다.

`설정 검색`은 `/` 또는 `Ctrl+K`로 열 수 있습니다. 값을 바꾸면 하단에 변경 건수가 표시됩니다. 건수를 누르면 변경 전후 값을 확인하고 해당 항목으로 돌아갈 수 있습니다. 다른 화면에서 편집한 값도 `변경 저장`으로 함께 저장합니다. API 토큰은 입력 창의 `토큰 저장`으로 따로 저장합니다.

#### SSH 프로젝트에서 Crowbett와 Serena 사용

1. **도구 관리 → MCP**에서 Crowbett 또는 Serena를 등록하고 서버 상세 화면에서 **서버 사용**과 **SSH 프로젝트에서 사용**을 켭니다. 서버별 설정 `agentic.mcp.servers[].sshEnabled`의 기본값은 꺼짐입니다.
2. 신뢰하는 Linux x64 프로젝트에서 첫 작업을 시작하면 서버별로 설치 및 실행 승인을 요청합니다. 승인은 현재 SSH 연결과 프로젝트, 패키지 버전에 한정됩니다. 재연결이나 버전 변경 시 다시 승인합니다. 이미 설치한 버전은 재전송하지 않습니다.
3. 워크스페이스 메뉴의 **원격 MCP**에서 이 연결에서 시작한 서버를 확인하거나 중지할 수 있습니다. 중지 후 다음 작업에서 다시 실행하며 Crowbett가 인덱스를 갱신합니다. **패키지 제거**는 확인 후 같은 계정의 프로젝트가 공유하는 해당 버전만 삭제합니다. 분석 캐시는 남습니다.

SSH 명령 실행과 SFTP, glibc, GNU tar, sha256sum, 홈 디렉터리 쓰기·실행 권한이 필요합니다. 설치 경로는 `~/.privatearchive/mcp/`, 프로젝트별 상태 경로는 `~/.privatearchive/workspaces/`입니다. 전체 읽기가 제한되거나 쓰기·실행이 금지된 프로젝트에서는 시작하지 않습니다. 설치 실패나 거절 시 기본 SSH 도구를 사용할 수 있습니다. 도구 구성이 바뀌면 기존 대화 내용을 새 Codex 스레드에 전달합니다.

모델에는 코드 그래프와 심볼 조회만 제공합니다. 원격 프로세스 자체는 SSH 계정 권한으로 실행되며 언어 서버가 프로젝트 설정을 실행하거나 `.serena` 파일을 생성할 수 있습니다. Serena에는 Python과 TypeScript 언어 서버를 포함합니다. 다른 언어는 서버 환경에 따라 추가 설치가 필요할 수 있습니다.

개발 및 배포 시 인터넷에 연결된 Linux x64 또는 WSL에서 `bash scripts/build-ssh-mcp.sh`를 먼저 실행합니다. `dist/ssh-mcp/`의 tar.gz 두 개와 각 SHA-256 파일이 앱 패키징 시 실행 파일 옆 `ssh-mcp/`에 복사됩니다. 기존 설치본에 별도로 복사할 때도 네 파일을 함께 둡니다. 신뢰할 수 있는 빌드에서 받은 파일만 사용하세요. Linux 통합 검사는 Node 빌드 후 `node build/scripts/smoke-ssh-mcp.js --linux`로 실행합니다.

### 2.2 Base URL 입력

모델 API의 접두 경로까지 포함한 Base URL을 입력합니다. 서버 유형을 따로 선택하지 않습니다.

예:

```text
http://127.0.0.1:1234/v1
http://192.168.50.23:8000/v1
https://webui.example/openai
https://gateway.example/proxy/v1
```

Strata·vLLM·LM Studio는 보통 `/v1`, Open WebUI의 OpenAI 연결은 `/openai`까지 입력합니다. 기본 설정에서는 이 주소 뒤에 모델 목록 조회용 `/models`, Codex 생성용 `/responses`를 붙입니다. 끝의 `/`는 생략해도 됩니다. 호스트 주소만 입력하면 기존 호환성을 위해 `/v1`을 사용합니다. reverse proxy가 `/proxy/v1`에 API를 제공한다면 `/proxy`가 아니라 `/proxy/v1` 전체를 입력합니다.

일반 연결은 Base URL만 설정하고 고급 API 경로는 기본값을 유지합니다. 기존 사용자 지정 `apiPaths`는 계속 적용되므로 이전에 경로를 변경했다면 함께 확인하세요. Open WebUI에는 JWT 또는 API 키 값만 입력합니다. 앱이 `Authorization: Bearer …` 헤더를 추가합니다.

연결한 서버는 Responses API를 지원해야 합니다. Open WebUI의 `/openai/responses`는 뒤에 연결된 모델 서버로 전달하므로 그 서버의 Responses 지원도 필요합니다. `/api/chat/completions`로 경로만 바꾸어도 Codex 프로토콜이 변환되지는 않습니다. HTTP 405가 나면 토큰뿐 아니라 요청 경로와 서버의 Responses 지원 여부를 확인하세요.

Chat과 RAG 답변·압축·합성은 main 프로세스의 생성 큐를 거쳐 로컬 Codex에서 처리합니다. `Stream`을 끄면 완성된 답변을 받습니다. 모델 목록, 로컬 검색과 임베딩은 생성 큐와 독립적으로 동작합니다.

Wiki의 `AI로 정리`는 별도 Codex 작업에서 Responses로 초안을 작성합니다. 가져오기 프로세스의 이미지 분석, 선택적 원문 대조와 구버전 검수에는 기본 `/chat/completions` 또는 설정한 `apiPaths.upstreamChatCompletionsPath`가 필요합니다. Agentic의 모델 한도와 대화 압축은 [Agentic 컨텍스트 정책](docs/agentic-context-policy.md)을 참고하세요.

### 2.3 Token 저장

새 서버가 인증을 요구하면 기본 모델 아래에 API 토큰 입력란이 표시됩니다. 토큰을 입력하면 모델 목록을 다시 확인하고, `변경 저장`을 누를 때 서버 주소 및 기본 모델과 함께 적용합니다. 현재 서버의 토큰만 바꾸려면 `토큰 등록` 또는 `토큰 교체`를 사용합니다.

중요:

- token은 `data/app-config.json`에 저장되지 않습니다.
- token은 `data/secrets/openwebui_token_<profile>.bin`에 암호화 저장됩니다.
- 새로 연결한 서버의 token은 서버 주소별로 관리합니다.
- profile ID를 바꾸면 profile별 token 파일도 달라집니다.

### 2.4 기본 모델 선택

새 서버 주소를 입력하면 모델 목록이 자동으로 표시됩니다. 모델이 하나면 자동으로 선택되고, 여러 개면 기본 모델을 선택한 뒤 `변경 저장`을 누릅니다. 모델 목록을 불러오지 못한 경우에는 현재 적용 중인 연결이 유지됩니다. 같은 서버에서 목록만 갱신하려면 `새로고침`을 사용합니다.

모델 catalog에는 가능한 경우 다음 정보가 표시됩니다.

- model id와 label
- context window
- max output tokens
- parameter size, quantization, family
- supported parameters
- tool call 전략
- JSON mode, temperature, reasoning 관련 추정값

모델 프로필은 컨텍스트 한도와 생성 옵션의 표시·검증에 사용됩니다. Codex의 도구 호출은 연결한 Responses 서버의 지원 범위를 따릅니다.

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
5. 앱이 대화와 근거를 로컬 Codex에 전달하고, Codex가 upstream Responses에 요청합니다.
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

답변의 `[D1]`, `[D2]`를 누르면 Wiki와 MCP 모두 **답변 당시 근거**를 먼저 보여줍니다. 답변에 사용한 구절은 대화에 저장되므로, Wiki를 수정하거나 삭제해도 다시 읽을 수 있습니다. **출처 정보**를 펼치면 경로나 줄 번호 등 기록된 정보를 확인할 수 있고, **현재 Wiki 열기**로 최신 본문을 볼 수 있습니다. 구절을 저장하기 전에 작성한 답변은 현재 Wiki 본문 또는 MCP 출처 정보를 표시합니다.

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

배포 앱은 시작 시 문서와 폴더가 없는 Knowledge에 기본 보안 Wiki를 자동으로 등록합니다. 왼쪽 컬렉션에서 **기본 보안 KB**를 펼치고 **기본 보안 KB 안내**를 열면 이전 보안 Wiki 원문과 탐지·대응, RFC 9411, CICIDS2017 문서로 이동할 수 있습니다.

### Wiki 읽기와 편집

목록 제목 옆에서 문서 수를 확인할 수 있습니다. KB 상단에는 실제 검색 색인 상태가 표시됩니다. 일부 문서만 검색할 수 있거나 키워드 색인이 먼저 준비된 경우, 남은 색인 대기·실패 건수 또는 벡터 준비 상태를 확인할 수 있습니다. 이 표시는 KB가 열려 있는 동안 자동으로 갱신됩니다.

왼쪽에서 전체 지식, 즐겨찾기, 최근 열람 또는 컬렉션을 선택합니다. 컬렉션을 펼칠 때 바로 아래 한 단계의 목록을 가져오며, 문서가 많으면 `문서 더 보기`로 이어서 불러옵니다. `기본 컬렉션`에는 최상위 Wiki가 표시됩니다.

목록에는 문서 제목, 컬렉션, 수정일이 표시됩니다. `목록 옵션`에서 카테고리와 정렬을 선택하세요. 검색어를 입력하고 Enter를 누르면 제목·본문을 검색하고 결과에 저장된 요약도 표시합니다.

문서를 열면 본문을 바로 읽을 수 있습니다. `문맥`을 열면 목차·관련 Wiki·문서 요약을 확인하거나 문서에 대해 질문할 수 있습니다. `편집`을 누르면 새 Wiki와 같은 편집기가 열립니다. 제목과 본문을 수정하고 `Wiki 저장`을 누르세요. 문서 정보의 태그·요약은 선택 사항입니다.

컬렉션의 관리 메뉴와 문서의 이동 메뉴로 위치·순서를 바꿀 수 있습니다. 문서 ID와 기존 링크는 유지됩니다. 창이 좁으면 탐색기는 필요할 때 여는 패널로 바뀝니다.

기존 검토 상태로 기본 검색에서 제외된 문서는 읽기 화면에 안내가 표시됩니다. 내용을 확인하고 편집기에서 저장하면 검색에 반영됩니다. 다른 창에서 먼저 수정한 문서는 충돌을 안내하며 덮어쓰지 않습니다.

### RAG 검색

Knowledge 상단의 **검색 옵션 → 검색 방식 → RAG 검색**을 선택하고 검색어를 입력한 뒤 Enter 또는 검색 버튼을 누릅니다. 일반 검색은 기본값으로 유지되며, 모드를 바꿔도 기존 검색어·필터·정렬과 RAG 결과 페이지를 보존합니다.

RAG 검색은 Chat과 같은 검색 엔진, 현재 Chat의 참고 자료 수(Top K), Wiki 최신성 정책, 허용된 MCP와 출처별 제한을 사용합니다. 기본 참고 자료 수는 설정의 `rag.docTopKDefault`(기본 25, 허용 1~100)입니다. 저장된 Top K는 유지하며 표준 preset은 25개입니다. KB의 컬렉션·태그 필터는 RAG 검색에 적용하지 않습니다. Raw·시스템 문서와 충돌 문서는 Chat과 동일하게 제외합니다.

결과는 답변 생성을 위한 문맥 조립 전의 통합 검색 순서로 표시합니다. LLM 답변을 생성하지 않으며, 10개씩 페이지를 나누어 최대 Top K개까지만 열람합니다. 페이지 이동은 재검색하지 않습니다. `검색 결과 N개`는 이번 검색에서 반환된 수이며 KB 전체의 일치 문서 수가 아닙니다.

Wiki 제목을 누르면 기존 문서 뷰어로 이동합니다. **근거와 출처 보기**에서 검색에 사용된 구절과 MCP 출처를 확인할 수 있습니다. 검색 취소 버튼 또는 검색창의 Escape로 진행 중인 요청을 중단할 수 있습니다. 일부 검색 경로가 시간 내 완료되지 않으면 부분 결과 안내와 확보한 근거를 표시합니다. 검색 시간 예산은 Chat과 동일한 900ms이며 전체 화면 응답 시간을 보장하는 값은 아닙니다.

### 새 Wiki와 공통 편집기

상단 `새 Wiki`를 누르면 제목과 본문을 바로 입력할 수 있습니다. 자료로 시작하려면 편집기 상단 `가져오기`를 누릅니다. 선택한 컬렉션에 저장하며, 컬렉션을 선택하지 않으면 기본 컬렉션에 저장합니다.

- **직접 작성:** 제목과 Markdown 본문을 입력합니다. `미리보기`로 확인하고 바로 저장할 수 있습니다.
- **가져오기:** `파일`에서 파일을 선택하거나 끌어놓습니다. 폴더 전체는 같은 탭의 `폴더 선택`으로 가져옵니다. `인터넷 주소`와 `붙여넣기`에서는 내용을 입력하고 `Wiki 초안 생성`을 누릅니다. 붙여넣은 자료에는 `태그 추가`로 태그를 붙일 수 있습니다.
- **AI로 정리:** 본문에 긴 원문을 넣고 한 번 누르면 Admin에 설정된 모델을 사용하는 전용 Agentic 작업이 한국어 Wiki 초안을 작성하고 필요하면 여러 편으로 나눕니다. `추가 요청`은 선택이며 비워 두어도 됩니다. 결과를 편집하고 `Wiki 저장`으로 반영합니다.
- **검토와 저장:** AI 결과도 제목·본문·태그·요약을 바로 수정합니다. 필요하면 `AI 적용 전으로 되돌리기`를 선택합니다. 여러 초안은 문서 정보에서 저장 제외 또는 다음 Wiki와 합치기를 할 수 있습니다. 최종 `Wiki 저장` 한 번으로 반영하며 페이지별 승인 단계는 없습니다.

본문을 입력하면 하단에 `미리보기`와 `AI로 정리`가 나타납니다. `작성 도구`에서 문서 정보와 AI 추가 요청을 열 수 있습니다. 가져온 초안에는 가져온 내용과 지원되는 검수 도구도 표시됩니다. 작은 창에서는 `본문으로` 또는 Escape 키로 본문에 돌아갑니다.

직접 작성 중인 내용은 이 기기에 자동 보관됩니다. 창을 닫은 뒤 `새 Wiki → 작성 도구 → 초안 목록`에서 직접 작성한 초안이나 가져오기 작업을 이어갈 수 있습니다. 생성 중 창을 닫아도 작업은 계속되며, 앱이 종료되면 목록에서 재개합니다. 재시작만으로 모델을 자동 호출하지 않습니다.

### 문서 가져오기와 자동 Wiki 구성

가져온 내용을 편집기에서 바로 수정한 뒤 저장하거나 `AI로 정리`할 수 있습니다. 변환 경고나 연결되지 않은 이미지가 있으면 내용을 확인하고 필요한 이미지를 연결하세요. `가져온 내용`는 필요할 때만 여는 참고 패널입니다.

AI는 원문 전체를 한국어 Markdown으로 정리합니다. 사실·조건·수치·표·수식·코드·예제·각주·참고문헌을 생략하거나 문서 크기를 맞추려고 내용을 추가하지 않습니다. 문서당 16,000토큰(최대 크기의 약 80%)을 목표로 자연스러운 절 경계에서 나누고, 마지막 문서는 짧아도 됩니다. 제목·요약·태그·본문을 포함한 상한은 20,000토큰입니다. 한 응답으로 완성하기 어려우면 같은 Wiki에 이어 씁니다. 작성 후 다시 합치는 단계나 필수 AI 검수는 없습니다. 완료한 초안과 승인된 쓰기 조각은 중단 후에도 보관합니다.

신규 자동 정리는 번들 Codex 실행기와 현재 앱의 Agentic이 사용하는 Responses/function tool 연결을 이용합니다. 지정한 모델·서버를 그대로 사용하며 다른 모델이나 구형 생성기로 자동 우회하지 않습니다. 원문 읽기·Wiki 초안 쓰기·완료 확인 도구만 허용하고 셸·임의 파일·MCP·사용자 스킬은 사용하지 않습니다. 한 작업 안에서 모델이 필요한 횟수만큼 읽고 이어 쓰며, 진척 없는 교정과 모델 요청 수는 제한됩니다. 연결이 지원되지 않으면 원문과 초안을 유지하고 오류를 표시합니다.

작성이 끝나면 `초안 준비 완료 · 원문 대조 미실행`으로 표시합니다. 원문 대조 없이 바로 편집·저장할 수 있습니다. `원문 대조 → 원문 대조 실행`은 선택한 Wiki와 연결된 원문을 읽기 전용으로 비교합니다. 대조 중에도 편집과 저장이 가능하며, 그동안 본문·제목·요약·태그가 바뀌면 이전 내용에 대한 결과를 채택하지 않습니다. 검수 실패와 미실행을 검수 통과로 표시하지 않습니다.

생성·편집·저장 시 최초 작성 모델의 토크나이저 식별자와 최종 내용 해시를 확인합니다. 편집하면 이전 크기 기록을 다시 측정합니다. 토크나이저가 없으면 UTF-8 바이트 상한으로 안전하게 입증되는 내용만 저장할 수 있으며, 입증할 수 없는 긴 초안은 편집 가능한 크기 미확인 상태로 남습니다. 내용을 줄이거나 최초 모델의 토크나이저로 다시 측정할 수 있습니다. 크기 정책은 저장 후 편집과 KB ZIP 백업·복원에도 보존합니다. 기존 v2~v4 자료와 검수 이력은 계속 열 수 있습니다.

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

자료 폴더는 `새 Wiki → 가져오기 → 파일 → 폴더 선택`에서 시작합니다. KB ZIP은 `관리 → 백업 복원`에서 원본 그대로 복원합니다.

### 자료 폴더에서 Wiki 생성

파일·여러 파일·URL·Word 붙여넣기·자료 폴더 모두 같은 Agentic Wiki 작성 흐름을 사용합니다. 자료마다 원문 스냅샷을 보관하고 순차 작성합니다. 구성과 문서 경계는 AI가 결정하고, 기본 목표는 Wiki당 16,000토큰, 상한은 20,000토큰입니다. 원문 대조는 생성 이후 선택 실행입니다. KB ZIP은 생성 대상이 아니라 백업 복원 대상입니다.

한 번에 선택할 수 있는 파일 수에는 상한이 없습니다. 폴더 가져오기는 총용량과 탐색 항목 수에 제한 없이 하위 폴더의 PDF·DOCX·Markdown·HTML·TXT·PNG·JPEG·WebP·GIF를 읽습니다. 폴더 밖의 파일과 심볼릭 링크는 따라가지 않습니다. Markdown의 로컬 이미지는 함께 보관하고 같은 폴더 내 문서 링크는 생성할 Wiki 경로로 연결합니다. 외부 이미지나 읽지 못한 첨부는 경고를 확인해야 생성을 진행합니다.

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

**환경 설정 → 모델과 연결 옵션**에서 편집 대상을 선택해 모델별 응답 옵션을 조정합니다. 기본 모델과 편집할 모델을 따로 선택할 수 있습니다. 서빙엔진을 알거나 선택할 필요가 없습니다. 여러 모델을 전환하며 편집한 초안도 함께 저장되고, 새 요청부터 적용됩니다.

| 설정 | 값 | 의미 |
| --- | --- | --- |
| Temperature (온도) | 빈칸 또는 `0`~`2` 사이의 숫자 | 응답의 무작위성을 조절합니다. 빈칸은 서버 기본값이며 `0`도 저장됩니다. 선택 모델 API가 temperature를 지원하지 않으면 숨깁니다. |
| 리즈닝 에포트 | 기본값 또는 지원 강도 | 모델 문서나 선택 모델의 API 메타데이터에 명시된 강도만 표시합니다. 지원 정보가 없으면 숨깁니다. |
| 리즈닝 버짓 | 빈칸, `0`, `-1`, 양의 정수 | 모델 API가 숫자 예산 필드를 지원한다고 명시한 경우만 표시합니다. `0`은 추론 중단 지원이 확인된 경우에만 허용합니다. `-1`의 의미는 API 필드에 따라 다릅니다. |
| 출력 및 추론 예산 | 빈칸 또는 양의 정수 | 모델 호출 1회에서 추론과 답변을 합친 최대 생성 토큰 수. 기본값은 요청 필드를 생략합니다. |

추론 강도는 모델이 지원하는 방식으로 추론 깊이를 조절합니다. 숫자 토큰 예산은 API의 생성 제어이며 모든 모델이 이해하는 공통 옵션은 아닙니다. 예를 들어 [Qwen3.8](https://huggingface.co/Qwen/Qwen3.8-27B)의 문서화된 강도는 `low`, `medium`, `xhigh`입니다. 모델 이름이나 `vllm` 같은 소유자 문자열만으로 숫자 예산을 지원한다고 간주하지 않습니다.

`thinking_token_budget`의 `-1`은 별도 추론 제한 해제를 요청하며, `reasoning_budget_tokens` 등의 `-1`은 API 기본 예산으로 안내합니다. 어느 경우도 무제한 생성을 보장하지 않으며 합산 예산·컨텍스트 크기·시간 제한을 해제하지 않습니다. 자동 이어쓰기나 Agentic 전체 실행의 누적 예산도 아닙니다. 추론 예산이 합산 예산 이상이면 답변이 잘릴 수 있습니다. 기존 **컨텍스트 윈도우**는 입력과 생성을 함께 수용하는 용량으로, 생성 예산과 다릅니다.

기본값에서는 해당 요청 필드를 생략합니다. **기본값으로 되돌리기** 후 저장하면 기존 고급 `defaultExtraBody`의 temperature와 추론 설정도 가려집니다. 요청별로 직접 지정한 값이 있으면 저장한 모델 설정보다 우선합니다. 내부 JSON 생성, Wiki 문서화, 대화 압축에는 작업별 제한이 우선합니다.

일반 Chat의 Codex 경로는 허용된 리즈닝 에포트를 턴에 전달하고 온도·top-p·합산 출력 상한을 필요에 따라 Responses 요청에 적용합니다. 아래 숫자 추론 예산 필드와 공급자별 매핑 설명은 Chat Completions 호환 경로의 계약입니다. Agentic의 `컨텍스트 윈도우 (토큰)`는 실행할 모델의 입력과 출력이 공유하는 한도입니다.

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

기본 endpoint path(저장값의 `/v1`은 호스트 주소만 입력한 경우의 기본 접두 경로이며, API 접두 경로가 있는 Base URL에는 중복해서 붙이지 않습니다):

| 설정 | 기본값 | 용도 |
| --- | --- | --- |
| `apiPaths.upstreamModelCatalogPath` | `/v1/models` | OpenAI 호환 upstream 모델 목록 |
| `apiPaths.upstreamChatCompletionsPath` | `/v1/chat/completions` | 가져오기 프로세스의 이미지 분석·원문 대조 등 호환 호출 |
| `apiPaths.upstreamResponsesPath` | `/v1/responses` | Chat·RAG 답변, Wiki 초안 작성, Agentic의 Codex 생성 요청 |

### Upstream timeout

`upstream.timeoutMs`의 기본값은 `900000`ms(15분)입니다. Chat 생성은 Codex에서 받은 답변·추론 등 진행 이벤트에 따라 idle 제한을 갱신합니다. 사용자 취소는 대기 중인 생성 요청이나 실행 중인 턴에 전달됩니다. 진행 중인 턴의 중단이 확인되면 호환 연결을 다시 사용할 수 있습니다. Agentic의 전송 재시도와 모델 문맥 복구는 [Codex 실행 엔진](docs/agentic-codex-runtime.md)을 참고하세요.

Wiki 작성과 원문 대조의 모델 요청은 `wiki.compositionFirstResponseTimeoutMs`(기본 `180000`ms), `wiki.compositionIdleTimeoutMs`(`60000`ms), `wiki.compositionOverallTimeoutMs`(`600000`ms)를 사용합니다. 세 값은 1~2147483647의 정수(ms)이며 저장 후 새 호출부터 반영됩니다. v5 작성은 첫 응답 본문 데이터를 기다린 뒤 후속 데이터에 따라 idle 제한을 갱신합니다. v5 작성 작업 전체에는 별도의 43분 제한도 있습니다. 원문 대조가 시간 초과로 끝나면 초안을 보관하고 대조 미완료로 표시합니다.

기존 기본값인 `60000`ms 또는 `600000`ms가 저장된 설정은 로드 시 15분 기본값으로 마이그레이션합니다. 사용자가 직접 지정한 다른 timeout 값은 유지합니다.

### RAG 기본값

주요 설정:

| 설정 | 기본값 | 설명 |
| --- | ---: | --- |
| `enabledDefault` | `true` | 요청 metadata가 없을 때 RAG 기본 on/off |
| `contextMaxCharsTotal` | `64000` | 공용 context 조립의 문자 budget. 일반 Chat RAG의 고정 상한으로는 사용하지 않음 |
| `contextDocsMaxChars` | `52000` | 공용 문서 조립의 문자 budget. 일반 Chat RAG의 고정 상한으로는 사용하지 않음 |
| `docTopKDefault` | `25` | 기본 통합 근거 Top-K이자 최종 context chunk 수 |
| `mcpSearchEnabled` | `true` | 승인된 읽기 전용 MCP 데이터 검색을 Chat RAG에 포함. 꺼도 활성 MCP 서버는 앱 시작 시 자동 연결 |
| `mcpSearchMaxServers` | `4` | 한 요청에서 검색할 MCP server 상한 |
| `mcpSearchMaxHits` | `8` | MCP hit 전역 상한. Wiki가 있으면 통합 Top-K의 약 1/3만 예약 |
| `mcpSearchTimeoutMs` | `900` | MCP discovery와 검색의 요청별 시간 상한 (100~900ms, 기존 큰 값도 900ms로 제한) |
| `mcpSearchMaxCharsPerHit` | `6000` | MCP 근거 한 건의 최대 문자 수 |
| `reversePacking` | `true` | 최종 rendering 순서 |
| `wiki.includeNeedsRefreshInRag` | `false` | `current`가 아닌 Wiki도 포함하는 고급 호환 옵션. `conflict`는 이 옵션을 켜도 제외 |

일반 Chat RAG는 요청의 `doc_top_k` 또는 `docTopKDefault`를 최대 근거 수로 사용합니다. 관련성 필터를 통과한 상위 결과가 모델 입력 한도에 들어가면 모두 포함하며, `rag.upstreamMaxBytes`(예: 33KB)나 고정 문자 예산으로 다시 줄이지 않습니다. 이 바이트 설정은 비-RAG 채팅과 공용 LLM 작업의 기존 제한으로 유지되지만 신규 Wiki 생성·원문 대조에는 적용하지 않습니다.

환경 설정 → 모델과 연결 옵션 → **컨텍스트 윈도우**에서 선택된 모델의 전체 토큰 한도를 설정합니다. 입력과 출력이 공유하는 한도이며, 출력 예약과 추정 오차 여유를 제외한 공간을 입력에 사용합니다. 범위는 0~2,097,152이고 **0은 자동**입니다. 값은 `upstream.modelOverrides[실제 모델 ID].contextWindow`에 저장되어 일반 채팅·RAG의 예산 계산에 적용됩니다. 저장 후 새 요청부터 적용되며 앱을 재시작해도 유지됩니다. 모델을 전환하면 해당 모델의 값을 표시하고, 저장 전 여러 모델에서 편집한 값도 보존합니다. 자동으로 되돌리면 수동 용량만 제거하고 다른 모델별 설정은 유지합니다. 이 설정은 서버에 로드된 모델의 실제 용량을 늘리지 않습니다. Agentic의 문맥 관리는 Codex에 맡깁니다.

기존 **전체 컨텍스트(chars)** 입력란은 제거했습니다. 예전 문자 예산을 토큰 용량으로 자동 변환하지 않습니다. `rag.contextMaxCharsTotal`은 이전 문자 기반 복구와 설정 파일 호환을 위해 유지되며 수동 모델 한도를 대체하지 않습니다. **근거 컨텍스트**는 문자 기반 근거 압축에 사용하는 별도 설정입니다. 슬라이더와 숫자 직접 입력은 모두 변경 표시와 저장 버튼에 반영됩니다.

일반 채팅·RAG의 모델 한도는 수동 모델별 설정 → 프로필 → 모델명 매핑 → 기본값 순서를 사용합니다. 메시지·이미지·도구 정의·응답 형식·모델별 변환을 계산하고, 출력 예약과 기존 안전 여유를 제외한 입력 한도 안에서 검색 점수가 높은 근거를 우선 보존합니다. 부족하면 마지막으로 들어갈 근거만 발췌하고 그 아래 순위는 제외합니다. 현재 질문이나 필수 입력 자체가 너무 크면 자르지 않고 `context_window_input_too_large`(413)를 반환합니다. 전송 직전과 이어쓰기에서도 검사하며, 서버가 실제 context 부족을 반환하는 경우의 기존 복구 경로는 유지됩니다. 추정치는 서버의 정확한 tokenizer/실제 배포 한도를 보장하지 않습니다.

### Context compaction

Context compaction은 일반 budget 초과만으로 바로 실행되지 않고, context capacity error retry 또는 upstream 400/413 context capacity fallback에서 동작할 수 있습니다.

기본값:

- enabled: false
- timeout: 20000 ms

문맥 압축을 사용하려면 `rag.contextCompactionEnabled`를 `true`로 설정합니다. 현재 Admin UI에는 compaction 세부 조정 필드가 없습니다. Compaction은 upstream LLM runtime을 사용하는 방식만 지원합니다. 별도 target chars 또는 max docs 설정은 없으며, 대상 문서 수는 selected Top-K hit 수와 같습니다. 사용 가능 context token 수가 확인되면 per-doc target chars를 동적으로 계산합니다. LLM runtime이 없거나 실패하면 휴리스틱 fallback 없이 해당 hit는 압축하지 않습니다.

### Long-context synthesis

검색 결과가 많고 일반 context 삽입으로 답변하기 어렵다고 판단되면 long-context synthesis를 사용할 수 있습니다.

기본값:

- enabled: false
- min docs: 24
- group size: 10
- group max tokens: 4096
- final max tokens: 8192

이 기능은 긴 RAG 답변을 여러 단계로 합성합니다. Stream 요청에서는 문서 그룹을 처리하는 동안 SSE heartbeat와 진행 comment를 보내고, 최종 합성의 reasoning과 답변 토큰은 생성되는 대로 전달합니다. 중간 그룹의 구조화된 초안은 최종 답변에 섞지 않으며, 빈 답변 재시도와 잘린 답변의 이어쓰기를 마친 뒤 한 번만 `[DONE]`을 보냅니다. Non-stream 요청은 합성 결과를 JSON으로 반환합니다.

### Semantic vector

Wiki 검색은 앱에 내장된 SQLite FTS5와 코사인 벡터 검색을 결합합니다. `data/wiki_search.sqlite`는 재구축 가능한 검색 색인입니다. 앱의 원본 문서 DB, 변경 대기열, 사용자 편집 이력은 그대로 유지합니다.

1. Semantic search enabled
2. embedding provider: `local_transformers`
3. embedding model: `exp-models/dragonkue-KoEn-E5-Tiny-ONNX`
4. embedding dimensions: `384`
5. embedding device: `cpu`
6. embedding dtype: `q8`
7. bundled model files under `resources/models/transformers/exp-models/dragonkue-KoEn-E5-Tiny-ONNX/`
8. search projection drain 또는 explicit full rebuild

기본값:

| 설정 | 기본값 |
| --- | --- |
| search backend | `sqlite_hybrid` |
| 코사인 벡터 검색 | `true` |
| semantic score threshold | `0.7` |
| embedding provider | `local_transformers` |
| embedding model | `exp-models/dragonkue-KoEn-E5-Tiny-ONNX` |
| embedding dimensions | `384` |
| embedding device | `cpu` |
| embedding dtype | `q8` |
| embedding batch mode/start/max | `fixed` / `1` / `1` |
| embedding batch token limit | `16384` |
| embedding cache | `true` |
| lexical-first projection | `true` |
| projection pipeline depth | `2` |
| 벡터 후보 상한 | `60` |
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

Tiny에는 `query: `와 `passage: `를 붙입니다. 새 문서와 수정본은 최대 512토큰, 본문 목표 448토큰, 겹침 32토큰의 청크별로 임베딩합니다. 초기 자료 10,920건은 문서마다 제목·요약·소제목·본문 발췌를 임베딩한 대표 벡터 하나를 함께 배포하고, 전문은 Markdown 청크로 색인합니다. 기본 자료는 빈 프로필에서만 한 번 설치합니다.

앱이 시작하면 로컬 모델을 미리 준비합니다. 임베딩과 색인 갱신은 같은 프로세스 안의 워커 스레드에서 동작합니다. 작업과 기록에서 처리 속도와 남은 문서 수를 확인할 수 있습니다.

키워드 색인과 문서 상태를 먼저 반영한 뒤 벡터 대기열을 처리합니다. 기본 임베딩 배치는 문단 1개입니다. 검색 900ms와 문맥 조립 100ms가 목표입니다. 이전 모델에서 전환할 때는 MCP 검색, 외부 문맥 압축, 장문 합성을 끕니다. 기본값에서는 MCP 검색, 외부 문맥 압축, 장문 합성을 사용하지 않습니다.

기존 설치본은 사용자 문서를 보존하고 새 검색 세대를 구축합니다. 자동 동기화 모드에서는 색인 파일이 없을 때 재구축합니다. 수동 모드에서는 전체 재색인을 실행하세요. 전체 재색인이 중단되면 기존 체크포인트에서 이어집니다.

Wiki가 생성·수정·삭제되면 `search_index_sync_queue`에 revision/hash가 기록됩니다. 기본 `after_commit` 모드에서는 공유 워커가 청크·벡터·링크를 기록하고 마지막에 문서의 최신본 정보를 갱신합니다. SQLite 트리거가 FTS5 색인을 동기화합니다. 앱 재시작 때 남은 작업도 이어서 처리하며, `manual`에서는 관리자가 동기화 또는 재색인을 실행할 때 처리합니다.

### SQLite 벡터 우선 + BM25 추가 검색

한국어로 된 일반 질문은 최종 상위 5개 근거에 대해 두 글자 단위의 일치도와 날짜·수량 단서를 점검해 순서를 보정합니다. 식별자, 구판 비교, 그래프 확장 결과는 이 단계에서 보호합니다.

BM25, n-gram, 코사인 벡터 검색을 결합하고 최신 revision·상태를 검증한 벡터 문서를 기본 20개 선택합니다. 일반 질의에서 BM25 1위도 벡터 후보에 있으면, 설정된 코사인 거리 차이 안에서 해당 문서 하나를 앞당깁니다. 인용구나 식별자가 있는 질의에는 기존 거리 보정을 적용합니다. 중복되지 않는 BM25 문서를 최대 2개, 직접 링크 1단계 그래프 문서를 최대 3개 추가합니다. 중복 문서의 청크는 합치되 벡터 근거를 먼저 보존합니다. 벡터 검색이 꺼져 있거나 실패하면 BM25를 총 상한까지 사용하고 exact/n-gram을 fallback으로 추가합니다.

```text
Cosine + BM25 + n-gram candidates
-> revision head validation
-> vector top 20 in original order
-> append unique BM25 top 2
-> append unique one-hop graph top 3 (total cap 25)
-> matched chunk fetch
-> citation context
```

Top K는 총 상한입니다. 기본값은 벡터 20개 + BM25 최대 2개 + 그래프 최대 3개이며 중복은 앞서 선택된 문서 전체와 비교합니다. 그래프를 꺼도 기본 요청은 벡터 20개 + BM25 최대 2개입니다. 명시적 20에서는 벡터 20개를 유지하며, 세 채널의 설정 합보다 큰 요청만 BM25·그래프 몫을 제외한 벡터 수를 늘립니다. `bm25MinAppend=2`에서는 가능한 BM25 문서 2개를 위해 벡터 뒤쪽 자리를 양보합니다(총 20이면 보통 18+2). 후보가 없으면 강제로 채우지 않고 `bm25MinimumShortfall`로 기록합니다. MCP 출처별 몫이나 모델 토큰 예산은 이후에도 적용되므로 최소 추가 수는 최종 모델 입력 보장이 아닙니다.

환경 설정 → 검색 옵션에서 검색 순서와 벡터 우선 수, BM25 추가 상한·최소 수, 그래프 추가 상한·토큰 상한을 조정합니다. 기본 순서에서 exact/n-gram/graph는 가산점이 아닙니다. 그래프는 기본 활성화이고 검색별 `graph:false` 또는 `wiki.graphEnabled=false`로 끕니다. 비교용 `weighted_rrf` 모드에서는 기존 ANN/BM25/n-gram/exact/graph weight `1.0/0.85/0.7/1.2/0.2`와 공통 출처·태그 확장을 사용합니다. SQLite hydrate는 없으며 trace의 기존 `seed_rrf_ms`/`final_rrf_ms` 키는 호환용 순위 처리 시간입니다. 최종 순위 처리 시간은 `ranking_ms`이며 검증 후 몫 배정인 `selection_ms`도 포함합니다. 실제 정책은 `debug.selection.mode` 및 `ragTrace.search_selection`을 확인합니다.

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
- SQLite generation, 필수 index, projection queue 상태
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

SQLite chunk table의 `search_text` FTS index와 unicode61 tokenizer를 사용합니다.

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

식별자는 SQLite FTS5 trigram으로 검색합니다. 검색된 제목·경로·소제목·태그를 원래 검색어와 다시 대조합니다. 한국어 일반 질문은 상위 5개 안에서 한글 두 글자 단위 일치율과 날짜·수량 표현을 반영합니다.

### 4.4 코사인 벡터 검색

Semantic vector는 기본 ON입니다.

- 앱에 동봉한 KoEn E5 Tiny로 임베딩하고 필터를 통과한 벡터를 코사인 거리로 비교합니다.
- 내장 임베딩은 CPU에서 Q8 ONNX 모델을 실행합니다. 기존 장치·정밀도 설정은 `cpu`와 `q8`로 정규화합니다.
- Admin의 projection drain은 누락/변경 문서와 graph dependent를 처리합니다.
- `Full rebuild`는 새 generation에 append한 뒤 head/hash/index 검증이 성공할 때만 active manifest를 바꿉니다.
- `after_commit` 큐 처리는 앱 내부 워커가 담당합니다.
- embedding 실패는 lexical/head projection과 분리해 상태에 기록하며 BM25/n-gram 검색은 계속 사용할 수 있습니다.
- 인덱스 유지보수의 `임베딩 준비`를 통해 모델을 다시 준비할 수 있으며 최근 cold/warm 실행 시간과 queue wait를 상태에 표시합니다.
- embedding text는 title, summary, tags, body 일부를 합친 값입니다.
- model, dimensions, text policy fingerprint로 SQLite table을 분리합니다.
- active manifest cache TTL은 짧게 유지하며 rebuild cutover 때 즉시 무효화합니다.
- 설정이 없는 독립 RAG 함수/worker 호출은 임의로 local model을 로드하지 않고 벡터 검색을 끈 채 lexical 검색을 사용합니다. 기본 벡터 우선 모드에서는 유효 벡터 출발점이 없으면 그래프를 확장하지 않습니다.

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

1. 환경 설정에서 서버 주소·인증·기본 모델을 설정합니다. 서버는 Responses API, SSE와 도구 호출을 지원해야 합니다.
2. **프로젝트 폴더 선택**에서 로컬 폴더나 SSH 작업공간을 고릅니다. 사이드바의 **프로젝트 추가(＋)** 로 로컬 폴더를 하나씩 등록합니다. 각 폴더가 해당 프로젝트의 작업 루트가 되며, `.agentic/workspace.json`과 `.agentic/policy.json`이 없으면 생성합니다.
3. 왼쪽 대화 목록에서 **새 대화**를 누르고 모델을 선택합니다. 실행 버튼 옆에서 프로젝트 쓰기 권한과 명령 승인 방식을 확인한 뒤 지시를 보냅니다. 대화 중에도 모델을 바꿀 수 있습니다. 실행 중이거나 승인을 기다리는 작업과 그 작업에 보내는 추가 지시는 기존 모델이 처리합니다. 다음 요청과 재시도, AI 전체 커밋에는 선택한 모델을 사용합니다. 대기열은 등록할 때 선택한 모델을 유지합니다. 답변 옆에서 실제 사용한 모델을 확인할 수 있습니다.
4. 실행 중 답변·추론·도구 활동을 확인하고 필요하면 취소합니다. 사용자 승인 모드의 명령은 승인 카드에서 결정합니다.
5. **대화 목록**에서 제목이나 상태로 프로젝트의 대화를 찾습니다. 후속 질문을 보내면 같은 대화에 답변이 이어지고 목록에 최신 실행 상태가 표시됩니다. 이전 대화를 열어 개별 실행 결과를 확인하고 계속 질문할 수 있습니다.

사이드바에서 로컬 또는 SSH 프로젝트 이름을 누르면 마지막 대화로 돌아갑니다. 이름 왼쪽 화살표로 대화 목록을 펼치거나 접고, 오른쪽 **＋** 로 해당 폴더에서 새 대화를 시작합니다. 폴더 경로는 프로젝트 이름에 마우스를 올려 확인할 수 있습니다. 대화 검색은 현재 프로젝트에 적용됩니다. 다른 프로젝트로 이동해도 실행 중인 작업은 계속됩니다. 실행 또는 승인 대기 표시가 있는 프로젝트를 열어 해당 대화에서 승인하거나 중지할 수 있습니다. SSH 프로젝트는 **프로젝트 추가(＋)** 에서 열 수 있습니다. 다른 프로젝트로 전환해도 연결은 유지됩니다. 연결을 종료하려면 상단 프로젝트 메뉴에서 **연결 끊기**를 누르세요. 연결이 끊긴 프로젝트는 사이드바에서 이름을 누르면 다시 연결됩니다.

왼쪽 메뉴에서 **Agentic**을 누르면 현재 연결된 서버의 모델 목록을 다시 불러옵니다. Agentic을 이미 열어 둔 상태에서도 메뉴를 다시 누르면 새 대화의 모델 목록이 갱신됩니다.

같은 모델 서버에 여러 모델이 있으면 한 프로젝트에서 각각 별도 대화를 열어 동시에 요청할 수 있습니다. 예를 들어 모델 A에 `/plan`을 보낸 뒤 **새 대화**에서 모델 B에 `/review`를 보냅니다. 목록에는 진행 중이거나 답변·승인이 필요한 대화의 상태가 표시됩니다. 항목에 마우스를 올리면 모델을 확인할 수 있습니다. 대화를 선택하면 그 대화의 출력과 초안이 열리고, 중지·질문 답변·승인도 해당 실행에 적용됩니다. 오른쪽 작업 검토에서 Git 변경은 프로젝트 전체 범위입니다.

### 리뷰·계획·목표 명령

- 로컬 Git 작업공간에서 `/review`를 보내면 미커밋 변경을 리뷰합니다. `/review --base <브랜치>`는 브랜치와 비교하고, `/review --commit <SHA>`는 해당 커밋을 검토합니다. 리뷰 범위를 설명하려면 `/review <검토 지시>`를 사용하세요. SSH 작업공간에서는 일반 Agentic 턴으로 검토합니다.
- `/plan <요청>`은 해당 요청을 Codex Plan 모드로 실행합니다. 다음 요청에서도 계획 모드를 사용하려면 `/plan`을 붙이세요.
- `/goal clear` 또는 `/목표 삭제`는 현재 대화에 저장된 목표를 삭제합니다. 실행 중이면 명령을 대기열에 추가하거나 현재 실행을 중지한 뒤 보낼 수 있습니다.

### 실행 중 후속 지시

- **대기열 추가** 또는 `Enter`로 지시를 예약합니다. 현재 실행이 정상 완료되면 같은 대화에서 추가한 순서대로 실행됩니다. 입력창 위 대기열에서 건별로 스티어링하거나 삭제할 수 있습니다.
- **스티어링** 또는 `Ctrl+Shift+Enter`로 진행 중인 Codex 턴에 지시를 추가합니다. 전달된 지시는 대화에 표시됩니다. `/goal`과 `/skill` 같은 슬래시 명령은 대기열에 추가해 별도 턴에서 실행합니다.
- Codex가 질문하면 Agentic 입력창 위 카드에서 최대 3개의 답변과 설명을 확인하고 하나를 고릅니다. 원하는 답이 없으면 **직접 입력**을 선택하고 키보드로 답을 씁니다. 선택지가 없는 질문은 답을 바로 입력합니다. 여러 질문은 **다음 질문**과 **이전**으로 이동하며, 마지막에 **답변 보내기**를 누르면 같은 실행이 이어집니다. 대화를 전환해도 작성 중인 답과 후속 지시 초안을 이어 쓸 수 있습니다. 보낸 답은 대화에서 다시 확인할 수 있습니다.
- 실행을 중지했거나 오류가 나면 남은 지시는 일시정지됩니다. **대기열 재개**를 누르면 다음 지시부터 시작합니다. 대기열은 앱을 실행하는 동안 유지됩니다.

환경 설정에서 명령 실행 승인 방식을 선택합니다. 에이전트 옵션에서 Codex 상태, Responses 경로, 에이전트의 RAG 사용과 승인 대기시간을 확인합니다. **항상 승인**이 기본이며 기본 로컬 작업공간의 파일 변경·명령·LAN·localhost 접근과 활성 MCP 도구 호출을 승인 요청 없이 진행합니다. 별도로 지정한 작업공간의 읽기·쓰기·실행 제한은 네이티브 파일·셸 도구에 유지됩니다. MCP 서버의 동작 범위는 서버 설정과 도구 allow/deny 목록으로 관리합니다. **사용자 승인**을 선택하면 로컬 파일 변경과 명령 실행에 대한 Codex 승인 요청을 확인합니다. 승인 방식과 대기시간은 기존 대화의 재개를 포함한 다음 실행부터 적용됩니다.

`agentic.apiMode`는 `responses`로 고정되고 기존 Chat Completions 저장값은 자동 전환됩니다. Agentic·Chat·Wiki 초안 작성의 Responses 경로는 `apiPaths.upstreamResponsesPath`에서 함께 설정합니다.

기본 로컬 작업공간의 항상 승인 실행에는 Windows 샌드박스 설정이 필요하지 않습니다. 사용자 승인이나 명시적으로 제한한 작업공간에서 Windows 초기 설정 안내가 나오면 같은 화면에서 Windows 실행 환경 설정을 누릅니다. Windows 관리자 권한 확인 창이 표시될 수 있습니다. 상태 새로고침만으로 설정을 실행하지 않습니다.

로컬 작업에서는 모델에 현재 OS 이름을 알려주고, Codex가 감지한 기본 셸의 문법을 사용하도록 안내합니다. Windows의 기본 셸은 PowerShell입니다.

### Agentic에서 KB 등록

로컬 작업공간을 선택한 뒤 `"D:\자료\운영기록" 폴더의 데이터를 KB에 등록해줘`처럼 요청하세요. Agentic은 선택한 모델과 작업공간 도구로 자료를 읽고 Wiki용 Markdown을 작성합니다. 준비한 `.md`·`.markdown` 파일이나 PA 형식의 KB ZIP은 `kb_register_file` 도구로 등록합니다. 도구에는 작업공간 안의 파일 경로를 전달합니다.

Markdown에는 `wiki/` 아래의 문서 경로를 지정할 수 있습니다. 생략하면 파일 경로에서 고정된 문서 경로를 만듭니다. ZIP은 백업에 기록된 경로를 사용합니다. 재등록하면 같은 경로의 문서를 건너뛰며 등록·건너뜀 수와 검색 색인 대기 상태를 반환합니다. **항상 승인** 모드에서는 KB 등록도 승인 카드 없이 진행하며, `이 문서도 넣어줘` 같은 후속 요청에도 같은 승인 방식을 적용합니다. **사용자 승인** 모드에서는 KB 등록 카드를 승인해야 합니다. 이전 버전에서 시작한 대화는 KB 등록을 처음 요청할 때 PA에 저장된 대화 내용을 새 Codex 세션으로 이어갑니다.

색인이 반영되면 Knowledge의 `RAG 검색`에서 문서를 확인할 수 있습니다. 수동 색인 설정에서는 검색 색인 작업을 실행하세요.

### 작업 화면

왼쪽 대화 목록에서 이전 대화를 열고, 중앙의 `대화`, `요청·계획`, `변경`, `검증`, `실행 기록` 탭을 사용합니다. Agentic에서 `Ctrl+I`로 새 대화를 시작하거나 `Ctrl+K`로 현재 프로젝트의 대화를 검색할 수 있습니다. 프로젝트 이름을 누르면 전체 경로와 Git 브랜치를 확인하고 탐색기나 VS Code를 열 수 있습니다.

넓은 화면에서는 실행을 선택하면 오른쪽에 `작업 검토` 패널이 열립니다. 좁은 화면에서는 **작업 검토**를 눌러 엽니다. 실행 기록에는 최근 활동 20개까지 표시되며 **전체 실행 기록 보기**로 상세 기록을 확인할 수 있습니다.

**Wiki 원문**에서 제목이나 본문을 검색하고 문서를 선택하면 대화 옆에서 저장된 원문을 읽을 수 있습니다. 첫 번째로 일치하는 본문 구절이 강조됩니다. 이 패널은 읽기 전용이며 열어 본 문서가 대화에 자동으로 첨부되지는 않습니다.

대화에는 답변과 승인 카드가 나타납니다. **답변 필요**가 표시되면 질문을 확인하고 답을 입력해 같은 대화에서 계속합니다. 활동과 실행 기록에는 Codex의 명령·도구 결과·추론이 표시됩니다. 작업 요약에서 명령 결과를 확인하고 검증 탭에서 각 명령의 출력과 종료 코드를 읽을 수 있습니다. 과거 엔진의 평가 내역은 이전 실행에서 계속 볼 수 있습니다.

인증·연결 오류가 나면 결과 카드의 **연결 설정 열기**에서 서버 주소와 인증을 확인합니다. 원래 지시와 첨부가 모두 있으면 같은 대화에서 재시도할 수 있습니다. 이전 기록에 빠진 첨부가 있으면 먼저 원래 지시를 불러오고 안내된 파일을 다시 추가합니다.

Agentic은 Codex의 `update_plan` 도구를 기본으로 켭니다. 모델이 도구를 호출하면 `작업 상태`와 `요청·계획`에 단계와 진행 상태가 표시됩니다.

실행 기록의 `불러온 호출 N개`는 현재 목록에 불러온 요청·응답 기록 수입니다. `다음 기록 있음`이 표시되면 더 불러올 수 있습니다. 앱 실행이 끝났지만 개별 도구의 종료 응답을 받지 못했다면 `결과 미수신`, 기록을 조회하지 못했다면 `상태 확인 필요`로 표시합니다. 이는 도구의 성공·실패 판정이 아니며, 탭을 다시 열거나 새로고침하면 저장된 최신 결과를 반영합니다.

변경 탭의 **마지막 커밋 이후**에는 Git이 추적하는 파일에서 사용자와 Agentic이 만든 변경이 함께 표시됩니다. 새 파일은 스테이징하면 비교에 포함됩니다. 첫 커밋 전에는 빈 트리를 기준으로 비교합니다. **작업 검토**에서 변경 파일 이름을 누르면 해당 파일의 diff가 열립니다. 미리보기 오른쪽의 확대 버튼으로 같은 파일을 전체 비교 화면에서 확인할 수 있습니다.

입력 중인 지시와 첨부는 프로젝트와 작업별로 저장됩니다. 앱을 다시 열면 작성하던 작업과 유효한 첨부가 복원됩니다. 일반 대화에서 **이어가기**를 누르면 작성 중인 초안과 첨부를 보관하고 현재 대화에 “계속”을 보냅니다. 대화 찾기와 텍스트·이미지 첨부를 사용할 수 있습니다. Codex가 지원하는 이미지 형식과 모델의 이미지 입력 지원이 필요합니다. 생성된 로컬 이미지 파일은 기존 산출물 미리보기에서 확인합니다.

### 검색과 확장

RAG가 켜져 있을 때 새 질문이나 검색 요청에 관련 Wiki/MCP 발췌를 보냅니다. 동일한 청크는 한 번만 붙이고 문서 본문과 전체 참고자료의 설정 한도를 지킵니다. “계속”, “다시”, “이어서”처럼 작업을 잇기만 하는 지시는 검색 없이 기존 Codex 스레드에 전달합니다.

도구 관리의 스킬 목록에서 기본 제공되는 Superpowers와 Matt Pocock 스킬을 관리할 수 있습니다. Superpowers Git 버전은 패키지 관리에서 별도로 설치하거나 업데이트할 수 있습니다. 활성 MCP 서버는 Codex에 연결하고 명시적으로 고른 `/skill`은 native skill 입력으로 넘깁니다. 일반 슬래시 명령은 입력한 명령과 함께 Codex에 전달합니다.

Playwright MCP는 앱에 포함되며 새 설치와 업데이트의 **도구 관리 → MCP 서버**에 자동 등록됩니다. 전체 MCP와 Playwright 항목을 켜면 Agentic에서 설치된 Google Chrome을 헤드리스 모드와 격리 프로필로 실행합니다. 이미 `playwright` ID를 쓰고 있으면 기존 설정이 우선합니다. 앱은 `agentic.mcp.bundledPlaywrightRegistered`에 등록 여부를 기록해 삭제한 항목이 다시 나타나는 것을 방지합니다.

### Windows 컴퓨터 제어

Windows x64에서 로컬 작업공간의 **새 대화 → 컴퓨터 제어**를 선택합니다. 처음에는 **패키지 ZIP 설치**를 눌러 배포 파일 `PrivateArchive-ComputerUse-0.8.5-win-x64.zip`을 압축을 풀지 않고 선택하세요. 일반 MCP 서버 관리에 등록할 필요가 없습니다. Python이 포함되어 있어 인터넷 연결 없이 설치할 수 있습니다.

설치 후 열린 창 하나를 고르고 일반 문장으로 지시를 입력하세요. 실행 전에는 **변경** 또는 **해제**할 수 있습니다. SSH, 기존 대화, 슬래시 명령과 쓰기 또는 실행이 금지된 작업공간에서는 사용할 수 없습니다.

설치 위치는 앱 데이터 폴더의 `mcp/computer-use/runtime`입니다. `app.asar`만 교체해도 호환되는 패키지를 그대로 사용합니다. 버전 불일치나 손상 안내가 나오면 표시된 ZIP을 다시 설치하세요. 파일 검증에 실패하면 기존 설치를 교체하지 않습니다. 컴퓨터 제어 패키지 없이도 일반 대화를 사용할 수 있습니다.

처음 읽기를 승인하면 이번 실행 동안 선택한 창의 UI 텍스트가 모델에 전달됩니다. 민감한 내용이 있는 창은 선택하지 마세요. 명령·파일이 ‘항상 승인’이어도 컴퓨터 제어의 버튼 실행과 텍스트 교체는 매번 승인을 요청합니다.

다른 창을 사용하는 중에는 대상 창을 앞으로 가져오지 않고 동작을 요청합니다. 백그라운드 실행을 지원하지 않는 버튼은 자동으로 재시도하지 않습니다. 앱이 스스로 창을 활성화하거나 사용자가 창을 전환해 동작 중 전경 창 변경이 감지되면 해당 실행의 컴퓨터 제어를 중단합니다. 이미 실행된 동작은 취소되지 않으므로 다시 시도하기 전에 결과를 확인하세요.

**중지**를 누르거나 어디서든 **Ctrl+Alt+Shift+F12**를 눌러 실행을 취소합니다. 이미 적용된 변경은 되돌리지 않습니다. 다음 실행에는 창 제어 권한이 이어지지 않습니다.

### SSH와 저장

SSH 연결 화면에서 호스트 키를 확인하고 필요하면 재연결합니다. Codex와 모델·MCP 연결은 로컬에 있습니다. 원격 파일은 SFTP로 처리하고, 셸 명령은 원격 Linux 작업 폴더의 `/bin/sh`에서 SSH 계정 권한으로 실행합니다. 모델에 이 원격 환경을 명시하며, 사용자 승인 모드에서는 명령 실행 전에 확인합니다. SSH 호스트에 Codex 설치나 포트 포워딩은 필요 없습니다.

별도 제한이 없는 작업공간에서는 로컬과 SSH 모두 **항상 승인**을 선택하면 로컬 Codex에 클라이언트 계정 범위의 전체 접근 권한을 부여합니다. **사용자 승인**에서는 작업 폴더와 시스템 임시 폴더에 쓰고 네트워크에 접근할 수 있습니다. SSH 세션에서 Codex의 로컬 작업 폴더는 세션용 폴더이며 프로젝트 명령은 계속 SSH로 실행합니다. 원격 계정 권한과 작업공간의 명시적 제한은 유지됩니다.

사용자 승인 모드에서 Codex가 MCP 도구 실행 승인을 요청하면 승인 카드에서 로컬 MCP 서버명, 도구명과 입력값을 확인하고 한 번씩 승인하거나 거절합니다. Playwright의 브라우저도 로컬에서 실행되므로 `localhost`는 클라이언트 PC를 가리킵니다.

작업 기록, Codex 대화, 첨부, 초안은 선택한 workspace의 `.agentic/history/`에 저장합니다. SSH workspace의 기록은 연결 후 원격 폴더에서 열 수 있습니다. 이전 버전이 앱에 저장한 SSH 작업 기록과 초안은 해당 workspace를 열 때 가져옵니다. 이전 버전의 대화를 처음 이어갈 때는 저장된 사용자 메시지와 답변을 전달합니다.

왼쪽 트리에는 프로젝트마다 최근 대화 5개를 표시합니다. 이전 대화는 ‘대화 더 보기’ 또는 검색으로 찾을 수 있습니다. 프로젝트를 다시 열면 캐시된 대화를 먼저 보여 주고 변경 사항을 확인합니다. `.agentic/history/history-index.json`에는 제목 미리보기와 상태 등 목록에 필요한 요약을 최신순으로 저장합니다. 색인이 없거나 손상된 경우 원본 기록에서 다시 만듭니다.

Windows x64의 새 Codex OSS 실행 엔진은 전체 설치본 또는 Windows ZIP으로 설치하세요. 기존 설치에서 `app.asar`만 교체하면 설치되어 있던 Codex를 사용합니다. [Codex 실행 엔진](docs/agentic-codex-runtime.md)

### Git 관리

왼쪽 메뉴에서 **Agentic**을 열고 중앙의 **변경** 탭에서 저장소를 선택합니다. 탭을 열면 Agentic에서 선택한 작업 공간을 우선 표시합니다. `작업 폴더 열기`로 다른 저장소를 열어도 Agentic의 작업 대상은 유지됩니다. Git 화면에서만 연 폴더는 앱을 종료할 때까지 목록에 남고, 해당 폴더에 `.agentic` 파일을 만들지 않습니다. SSH 작업 공간은 Agentic에서 먼저 연결하세요.

- 왼쪽에서 브랜치나 태그를 한 번 누르면 해당 커밋 기록을 봅니다. 실제 작업 브랜치를 바꾸려면 로컬 브랜치를 두 번 누르거나 오른쪽의 현재 브랜치 메뉴에서 선택한 뒤 전환을 확인하세요.
- 중앙에서 커밋을 고른 뒤 아래의 파일을 누르면 변경 전후를 비교할 수 있습니다. 병합 커밋은 첫 번째 부모와 비교합니다. 검색은 불러온 커밋의 메시지, 작성자, ID를 대상으로 합니다. 더 오래된 기록은 목록 아래에서 추가로 불러오세요.
- 오른쪽에서 파일 옆의 `+`로 스테이징하고 `−`로 해제합니다. 스테이징한 뒤 다시 수정한 파일은 두 목록에 각각 표시됩니다. 메시지를 입력하고 `Ctrl+Enter`를 누르면 스테이징한 내용만 현재 브랜치에 커밋됩니다.
- **AI 전체 커밋**을 누르고 대상을 확인하면 새 파일과 부분 스테이징된 파일까지 모두 스테이징합니다. 선택한 Agentic 모델에 파일명과 변경 내용 일부를 전송해 한국어 메시지를 생성하고 현재 브랜치에 커밋합니다. 전송 및 커밋 전에 민감한 파일이 없는지 확인하세요. 직접 입력한 메시지는 유지하고 푸시는 수행하지 않습니다. 생성 실패 시 브랜치와 스테이징 상태가 그대로라면 이전 스테이징을 복원합니다.
- `가져오기`는 원격 정보를 갱신합니다. `풀`은 병합 커밋 없이 현재 브랜치를 갱신할 수 있을 때만 진행합니다. `푸시`와 `커밋 후 푸시`는 확인 창에서 대상 브랜치를 확인한 뒤 실행하세요.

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
| Agentic 작업 기록·세션·첨부·초안 | workspace의 `.agentic/history/` |
| Agentic Windows 실행 환경 | `data/agentic/codex/` |
| 이전 Agentic session DB | `data/agentic/state.sqlite` |
| Wiki 작성용 Codex 상태 | `data/agentic/wiki-author-codex/` |
| Chat 생성용 Codex 작업 영역 | `data/codex/generation/` |
| Agentic skill packs | `data/agentic/skill-packs/` |
| 관리형 MCP packages | `data/mcp/packages/` |
| Chat 이미지 첨부 | `data/attachments/chat/` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| master key | `data/secrets/local_secret_key.bin` |
| 로그 | `data/logs/app.log` |
| bootstrap 오류 | `data/logs/bootstrap-error.log` |
| renderer 진단 | `data/logs/renderer-diagnostics.log` |
| Wiki assets | `data/wiki_assets/` |
| SQLite | `data/wiki_search.sqlite` |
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

패키징은 `electron-builder`를 사용합니다. `resources/`는 `extraResources`로 포함되며, native `.node`, `better-sqlite3`, `onnxruntime-node`, `@vscode/ripgrep-*` 실행 파일은 `asarUnpack`에 포함됩니다. Agentic 파일 검색과 터미널 명령은 배포물 안의 `rg` 실행 파일을 우선 사용합니다.

전체 설치본과 Windows ZIP은 제품 문서를 `resources/private-archive-docs-kb.zip`으로 제공합니다. 설치 폴더에서 이 파일을 찾아 `Knowledge → 관리 → 백업 복원`에서 선택하면 KB의 `Private Archive` 폴더에 추가됩니다. `app.asar` 교체 배포를 사용하는 경우에는 복원용 ZIP을 별도로 받아 같은 메뉴에서 선택합니다.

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
npm run smoke:graceful-embedding-shutdown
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
- SQLite native module load 오류
- secret decrypt 오류

native rebuild:

```bash
npm run rebuild:native
```

### upstream 모델 목록이 안 나옵니다

확인할 것:

- Admin의 Base URL이 `/v1`, `/openai` 등 API 접두 경로를 포함하고 `/models`, `/responses`를 제외한 주소인지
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
- Agentic: 모델 컨텍스트 한도와 Responses 서버 또는 프록시의 요청 크기 제한을 확인합니다. 모델의 컨텍스트 초과에는 Codex 세션 압축이 적용됩니다. 현재 지시·첨부만으로 제한을 넘으면 입력을 나눕니다.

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
- SQLite native module이 로드되는지
- token env에 실제 token이 들어 있는지
- search projection queue/실패 건수가 남아 있는지
- active generation과 필수 SQLite index가 준비됐는지
- projection drain 또는 explicit full rebuild가 필요한지

### 검색 순서 품질이나 지연을 확인하고 싶습니다

current Wiki가 active generation에 모두 반영됐는지 먼저 확인하고 `npm run benchmark:wiki-search-fusion -- --warm-runs 20`으로 품질·지연을 검사합니다. trace의 `graph_ms`가 높으면 graph 확장, `final_rrf_ms`가 높으면 후보 결합, `head_validate_ms`가 높으면 revision 검증, `fetch_ms`가 높으면 matched-chunk 조회를 점검합니다. ANN이 실패한 상태에서는 SQLite BM25/exact/n-gram으로 복구하므로 한국어·영문 의미 검색 품질이 낮아질 수 있습니다.

### 가져온 원문이나 작성 중 초안이 답변에 안 들어갑니다

Workspace RAG는 저장된 Wiki를 근거로 사용합니다. 새 Wiki 편집기에서 가져온 내용을 확인하거나 `정리하기`로 초안을 만든 뒤 저장하세요. 원문 스냅샷은 내부 검수·복구 데이터이며, 구버전 raw 문서는 출처 확인·백업 호환용으로 보존합니다. 별도의 Source 관리나 승격 단계는 없습니다.

### `주요 내용에 누락 가능성이 있을 수 있음` 안내가 보입니다

입력 원문과 Wiki 초안의 대조에서 누락·변경·불확실한 내용을 발견했다는 안내입니다. 검수 패널에서 해당 원문과 Wiki를 비교하고 필요하면 수정한 뒤 다시 검수하거나 `Wiki 저장`을 선택하세요. 의미 보존 경고와 구조적 저장 가능 여부는 별개입니다. 충돌·빈 본문·안전하지 않은 경로·본문 크기 제한 초과는 저장 전에 해결해야 합니다.

### job이 사라졌습니다


## 10. 운영 팁

- v5 Wiki 작성 중에는 완료한 Wiki 수와 처리한 원문 범위를 표시합니다. 완료하면 같은 편집기에서 각 초안을 열고 수정·저장할 수 있습니다.
- 중단한 작업은 `이어서 진행`으로 재개합니다. 완료한 초안은 별도로 열어 편집할 수 있으며, 아직 작성 중인 내용도 확인할 수 있습니다. 추가 요청이나 모델을 변경하면 이전 완료 초안을 보존하고 새 조건으로 작성합니다.
- 원문 대조는 사용자가 선택할 때만 실행합니다. 대조 중 편집·저장된 내용에 이전 판정이 적용되지 않으며, 불확실한 내용은 대조 패널에서 확인할 수 있습니다.
- 원문 배정·크기·전송 오류로 작성이 멈추면 원문과 승인된 조각을 보관합니다. 크기 미확인 초안은 내용을 줄이거나 최초 모델의 토크나이저로 다시 측정한 뒤 저장하세요.

- 기본 검색은 벡터 우선 + BM25 추가 + 직접 링크 그래프입니다. 벡터를 사용할 수 없을 때 BM25·exact·n-gram으로 복구합니다.
- semantic vector는 기본 ON 상태로 유지합니다.
- 검색 순서가 어색할 때 projection queue, active generation, channel별 timing을 확인하고 품질 benchmark를 실행합니다.
- 입력 자료는 Wiki 편집기에서 확인·저장한 뒤 답변에 사용합니다.
- UI 변경 후에는 관련 Playwright/CDP smoke를 우선 실행합니다.
- 보안 기본값인 Electron sandbox와 context isolation은 약화하지 않습니다.


로컬 Agentic의 언어 버전·검사 범위·검색 부분 결과 처리 기준: [docs/agentic-local-verification.md](docs/agentic-local-verification.md).

## Agentic RAG 검증

`npm.cmd run smoke:agentic-rag`는 검색 결과가 실제 Codex를 거쳐 모델 요청에 전달되는지 확인합니다. 공용 검색 회귀는 `npm.cmd run smoke:agentic-rag-suite`로 검사합니다. 실제 모델의 이해·생성 품질은 별도 평가 대상입니다.
