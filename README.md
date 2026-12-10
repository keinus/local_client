# 개인 기록 (Private Archive)

내 컴퓨터에 Wiki를 만들고, 답변에 쓰인 근거를 확인하며, 로컬·SSH 작업공간에서 Codex로 작업하는 데스크톱 앱입니다.

![개인 기록 Private Archive hero](./docs/assets/personal-archive-hero.png)

Wiki 작성과 열람, 로컬 검색은 모델 서버 없이 사용할 수 있습니다. AI로 자료를 정리하거나 질문하고 작업을 맡기면 요청에 필요한 본문, 첨부 내용, 검색 근거 등이 설정한 모델 서버로 전송됩니다. 읽기 전용 MCP 검색을 허용하면 해당 서버에도 검색어가 전달됩니다.

```text
직접 작성 / 가져오기 -> Wiki 편집 · AI 정리 -> 저장 -> 근거가 있는 답변
```

- 제품명: `개인 기록`
- 영문 보조명: `Private Archive`
- 코드 패키지: `personal-archive-desktop`
- 패키징 이름: `PrivateArchive`
- 현재 버전: `0.8.3`
- 문서 기준일: `2026-12-10`
- 주요 기술: Electron, TypeScript, SQLite, LanceDB, Transformers.js, React, OpenAI-compatible API
- 관련 문서: [사용자 매뉴얼](./manual.md), [제품 요구사항](./prd.md), [기술 사양](./spec.md), [RAG 설계 문서](./rag.md)
- 문서 탐색: [현행 문서와 과거 기록 구분](./docs/README.md), [코드에서 생성한 설정·API 기준표](./docs/runtime-reference.md)

## 브랜드 원칙

개인 기록은 다음 원칙을 우선합니다.

- **내 자료는 내 쪽에 둔다.** 런타임 데이터는 저장소가 아니라 실행 파일 기준 `data/` 아래에 저장됩니다.
- **Wiki 하나만 관리한다.** 직접 작성하거나 가져온 내용을 공통 편집기에서 정리하고 저장합니다.
- **AI 결과도 직접 편집한다.** AI는 초안을 작성하며, 사용자가 확인하고 저장한 Wiki를 검색과 답변에 사용합니다.
- **답변에는 출처가 남아야 한다.** Chat 답변은 `[D1]`, `[D2]` 형식 citation과 trace를 통해 어떤 문서가 쓰였는지 드러냅니다.
- **로컬 검색을 기본값으로 삼는다.** SQLite는 문서 원본·revision·상태·durable queue를 관리하고, 실제 검색은 LanceDB의 벡터 우선 검색과 중복 없는 BM25 추가로 수행합니다. n-gram은 fallback, 기본 활성화된 graph는 유효 벡터에서 직접 링크를 1단계 확장하는 데 사용합니다.
- **실행 권한을 확인한다.** Agentic의 기본 설정은 `항상 승인`입니다. 작업을 맡기기 전에 [실행 권한과 기록 위치](#agentic-runtime)를 확인하세요.

## 핵심 경험

### 1. 작성하거나 가져온다

Knowledge의 `새 Wiki`를 누르면 바로 편집기가 열립니다. 직접 작성하거나 상단 `가져오기`로 자료를 불러옵니다. 파일·Word 붙여넣기·인터넷 주소·자료 폴더의 원문을 보관하고 설정된 모델의 Agentic 작업으로 한국어 Wiki를 작성합니다. 원문 대조는 선택 실행입니다. 결과는 같은 편집기에서 확인해 저장하며 이미지와 첨부 자료를 유지합니다. Source 관리 단계는 없습니다.

### 2. 편집하고 저장한다

본문에 원문을 넣고 `AI로 정리`를 한 번 누르면 AI가 구성과 분할을 처리합니다. `추가 요청`은 특별한 요구가 있을 때만 입력합니다. 문서당 약 16,000토큰을 목표로 하고 20,000토큰을 넘지 않으며, 원문 대조는 필요할 때 실행합니다. AI 초안을 직접 고치고 미리본 뒤 `Wiki 저장`으로 반영합니다. 작성 중인 초안은 이어서 열 수 있고 기존 Wiki도 같은 편집기를 사용합니다. 여러 초안은 한 번에 저장할 수 있습니다.

### 3. 묻는다

Chat에서 RAG를 켜고 질문합니다. 답변은 선택된 Wiki page와 허용된 읽기 전용 데이터 MCP 검색 결과를 같은 context budget 안에서 사용하며 citation modal과 RAG trace로 근거를 확인할 수 있습니다.

### 4. 맡긴다

Agentic 화면에서는 작업공간을 선택해 번들 Codex로 작업을 실행합니다. 후속 지시는 같은 Codex 대화에서 이어가고, 계획·명령·승인·도구 결과는 실행 기록에서 확인합니다.

## 빠른 시작

### 1. 의존성 설치

```bash
npm install
```

`postinstall` 단계에서 TypeScript 빌드와 Electron ABI용 native module 재빌드가 함께 실행됩니다. native module 오류가 나면 아래 명령을 다시 실행합니다.

```bash
npm run rebuild:native
```

### 2. 개발 실행

```bash
npm run start
```

`npm run start`는 먼저 `npm run build`를 실행한 뒤 Electron 앱을 엽니다.

### 3. 모델 서버 연결

AI 기능을 사용하려면 `Admin`에서 Responses API와 스트리밍(SSE)을 지원하는 서버를 연결합니다. Wiki 자동 작성과 Agentic에는 도구 호출 지원도 필요합니다. 직접 Wiki를 작성하려면 이 단계를 건너뛰어도 됩니다.

1. `서버 주소`를 입력하면 모델 목록을 자동으로 불러옵니다.
2. 인증이 필요하면 모델 목록 아래에 표시되는 API 토큰 입력란에 값을 넣습니다.
3. 기본 모델을 선택하고 `변경 저장`을 한 번 누릅니다. 모델이 하나면 자동으로 선택됩니다.

Base URL에는 API 접두 경로까지 입력합니다. Strata·vLLM·LM Studio는 `http://host:port/v1`, Open WebUI의 OpenAI 연결은 `https://host/openai`, reverse proxy가 있다면 `https://host/proxy/v1`처럼 입력합니다. 기본 설정에서는 모델 목록은 `/models`, Chat·RAG·Wiki·Agentic 생성은 `/responses`를 이 주소 뒤에 붙입니다. 서버 유형은 선택하지 않습니다. 호스트 주소만 입력한 기존 설정에는 `/v1`을 붙이며, 고급 옵션의 사용자 지정 API 경로는 계속 사용할 수 있습니다.

Open WebUI에는 해당 서버의 JWT 또는 API 키 값을 토큰으로 저장합니다(`Bearer`는 앱에서 추가). Open WebUI의 `/openai/responses`는 연결된 모델 서버의 Responses API를 중계하므로, 해당 서버와 모델도 Responses API를 지원해야 합니다. Chat Completions만 지원하는 서버는 Base URL 변경만으로 연결할 수 없습니다.

일반 Chat, RAG 답변과 Chat의 문맥 압축·합성은 main 프로세스의 생성 큐에서 Codex를 사용합니다. Wiki의 `AI로 정리`는 별도 Codex 작업을 실행합니다. 선택 기능인 원문 대조와 이미지 분석은 Knowledge 가져오기 프로세스에서 설정된 Chat Completions 경로를 사용합니다.

모델 목록은 연결한 서버에서 불러옵니다. 기본 임베딩 모델과 Wiki 검색은 로컬에서 실행됩니다. Chat의 실시간 응답 표시를 꺼도 Codex와 모델 서버 사이에는 SSE가 필요합니다.

### 4. 자료 추가

Knowledge에서 자료를 넣는 방법은 다음과 같습니다.

- `새 Wiki`를 눌러 제목·본문을 입력하고 저장합니다.
- `새 Wiki → 가져오기`로 파일·붙여넣기·인터넷 문서를 편집기에 불러옵니다.
- 필요하면 `AI로 정리`한 뒤 결과를 수정하고 저장합니다.
- 자료 폴더는 `가져오기 → 파일 → 폴더 선택`으로 순차 작성합니다.
- KB ZIP은 `관리 → 백업 복원`에서 모델 호출 없이 복원합니다. 백업 검사 후 같은 문서가 있으면 `기존 문서 유지` 또는 `백업 내용으로 덮어쓰기`를 선택합니다.

### 5. 질문하고 근거 확인하기

Chat에서 질문을 입력합니다. 기본으로 켜진 **내 지식 사용**은 저장한 Wiki와 허용된 MCP 검색 도구에서 근거를 찾습니다. 이 옵션을 끄면 이전 대화는 유지하고 새 검색을 생략합니다. 파일을 첨부하면 해당 질문에는 `사용 자료: 첨부 N개`가 표시되고 Wiki와 MCP를 검색하지 않습니다.

답변의 `[D1]`, `[D2]`를 누르면 **답변 당시 근거**를 확인할 수 있습니다. Wiki를 수정하거나 삭제해도 대화에 저장된 인용 구절은 남습니다. 최신 문서와 비교하려면 **현재 Wiki 열기**를 선택하세요. 인용 구절이 저장되지 않은 이전 답변에는 현재 Wiki 본문이나 MCP 출처 정보가 표시됩니다.

## 화면 구성

### Chat

Chat은 Wiki와 읽기 전용 MCP 근거를 합친 RAG 대화와 history를 담당합니다.

- 모델 선택, 모델 새로고침, stream on/off
- **환경 설정 → 채팅 지침 → 개인 시스템 프롬프트**에서 답변 말투나 형식 등 개인 지침을 저장합니다. `chat.personalSystemPrompt`는 최대 4,000자이며, 저장 후 일반 채팅과 자료 검색 채팅의 다음 응답부터 기본 지침에 추가됩니다. 기본 지침만 사용하려면 입력란을 비운 뒤 저장하세요.
- `대화 설정 → 고급 설정`에서 참고할 자료 수(Top-K)와 실시간 응답 표시 조정
- PNG/JPEG/WEBP 이미지와 텍스트·코드 파일 첨부, 클립보드 붙여넣기
- 현재 대화 안에서 일치 항목을 이동하는 conversation find
- `출처 → 검색 진단 정보`에서 검색 과정 확인
- 가치 있는 assistant 답변을 편집 가능한 Wiki draft로 열어 인용된 출처를 검토한 뒤 명시적으로 저장
- 대화 thread 저장과 최근 thread 복원
- 실행 중 채팅 또는 job 취소

검색 범위는 참고할 자료 수를 조절합니다. 모델의 사고 수준이나 답변 길이는 바뀌지 않습니다. 변경한 설정은 다음 질문부터 적용되며 새 대화에서도 유지됩니다.

| Preset | 통합 근거 Top-K | 용도 |
| --- | ---: | --- |
| `표준` (`balanced`) | 25 | 일반 질문 |
| `넓게` (`deep`) | 30 | 더 넓은 근거 탐색 |
| `좁게` (`fast`) | 8 | 빠른 응답 |

### Knowledge

배포 앱은 문서와 폴더가 없는 Knowledge에 기본 보안 Wiki를 처음 한 번 등록합니다. **기본 보안 KB 안내**에서 이전 보안 Wiki 원문, 탐지·대응 가이드, RFC 9411 성능 벤치마크, CICIDS2017 평가 문서를 찾아볼 수 있습니다. 번들 사본을 로컬에 등록하므로 인터넷이나 모델 설정 없이 열 수 있습니다. 이미 문서나 폴더를 사용 중인 Knowledge는 기존 내용을 유지합니다.

Knowledge에서는 Wiki만 관리합니다.

- 전체 지식·즐겨찾기·최근 열람·컬렉션에서 문서 검색과 읽기
- `RAG 검색`에서 답변을 생성하지 않고 Wiki와 MCP 검색 결과 확인. `근거와 출처 보기`를 펼치면 검색된 구절과 출처가 표시됩니다.
- 직접 작성·가져오기·AI 정리·수정을 한 편집기에서 처리
- 제목·본문·미리보기, 선택 사항인 태그·요약·AI 요청
- 초안 자동 보관과 이어서 작성, AI 적용 되돌리기
- 여러 AI 초안을 편집한 뒤 한 번에 저장
- 기존 Wiki ID·경로·이미지·첨부 보존 및 동시 편집 충돌 확인
- 이미지 관리, Markdown 폴더 가져오기, KB ZIP 백업·복원

이전 Source 데이터는 호환성을 위해 남지만 새 Wiki 생성에는 Source 레코드를 만들지 않습니다.

### Agentic

Agentic은 지정한 로컬 또는 SSH 작업공간에서 Codex 작업을 실행하는 화면입니다.

- `대화 목록`에서 프로젝트의 대화를 전환하고 `작업 검토`에서 선택한 실행을 확인
- 중앙 `대화`·`요청·계획`·`변경`·`검증`·`실행 기록` 탭과 대화 내 `찾기`
- 프로젝트별 대화 목록에서 같은 서버의 여러 모델에 동시에 질의하고, 대화별로 진행 상태 확인·후속 질문·중지
- `작업 검토`의 파일별 Git diff 미리보기, 작업 진행, 검증 결과
- 실행 상태의 `완료`로 Codex 턴 종료 확인, `검증` 탭에서 명령 출력과 종료 코드 확인
- 대화에서 질문을 보낸 시각과 최종 답변 시각, 실행 소요 시간 확인
- 로컬 폴더 또는 SSH로 연결한 Linux 원격 폴더를 workspace로 선택
- `~/.ssh/config`, 앱 저장 profile, `user@host[:port]` Quick Connect
- host fingerprint와 password/passphrase/2FA prompt, SFTP 원격 폴더 탐색
- 원격 workspace가 열린 동안 유지되는 SSH session과 재연결·연결 로그·명시적 연결 끊기
- 로컬 workspace 이름 옆 메뉴에서 Explorer/VS Code 열기와 workspace 변경
- 좁은 화면에서는 `대화 목록`과 `작업 검토`를 화면 위에 겹쳐 열기
- 로컬 파일·패치·셸 도구와 SSH 파일·셸 도구
- 첫 실행 전 모델 선택과 대화별 모델 잠금
- 이미지·텍스트 파일 첨부와 대화 내 찾기
- 도구 관리의 스킬 목록에서 관리하는 Superpowers와 Matt Pocock 기본 스킬
- stdio MCP server의 tools/resources/prompts
- 작업공간의 파일·실행 정책과 설정된 승인 방식
- step-scoped reasoning과 folded command/result transcript
- 현재 작업과 TODO evidence를 보여 주는 진행 패널
- recovery, error, approval segment 표시
- 턴 중지·후속 지시와 `/goal`·`/목표`를 통한 자동 후속 턴
- 로컬 작업공간 내 준비된 Markdown과 KB ZIP의 명시적 KB 등록

SSH remote workspace는 Direct, `ProxyJump`, OpenSSH config에서 해석한 `ProxyCommand`를 지원합니다. Agentic file/search/foreground terminal/Git은 선택한 canonical Linux 폴더에서 실행되며, 한 run이 끝나도 같은 SSH 연결을 계속 사용합니다. 연결은 다른 workspace로 전환하거나 `연결 끊기`를 누르거나 앱을 종료할 때 닫힙니다. v1에서는 원격 background process reattach, remote artifact preview, delegation, `execute_code`, worktree/PR 생성은 지원하지 않습니다.

#### Git 관리

**Agentic → 변경** 탭을 열면 브랜치와 태그, 커밋 그래프, 스테이징된 파일과 작업 폴더의 변경을 한 화면에서 볼 수 있습니다. `작업 폴더 열기`로 다른 저장소를 살펴봐도 Agentic의 작업 대상은 유지됩니다. SSH 저장소는 Agentic에서 먼저 연결하세요.

1. 브랜치나 태그를 한 번 누르면 해당 커밋 기록이 표시됩니다. 실제 브랜치를 바꾸려면 현재 브랜치 메뉴에서 전환할 로컬 브랜치를 선택합니다.
2. 파일을 선택해 변경 전후를 비교하고 원하는 파일만 스테이징합니다. 메시지를 입력하고 `Ctrl+Enter`를 누르면 스테이징한 내용만 커밋됩니다.
3. `가져오기`로 원격 정보를 갱신합니다. `풀`은 빠른 전진(fast-forward)이 가능할 때만 진행합니다. `푸시`와 `커밋 후 푸시`는 확인 창에서 대상 브랜치를 확인한 뒤 실행합니다.

[Git 관리 사용법](manual.md#git-관리)

### Admin

Admin은 런타임 연결과 기본 정책을 관리합니다.

- upstream Base URL, token, 기본 모델 설정
- upstream model catalog와 chat endpoint 경로 설정
- 모델 catalog 동기화와 모델 profile 확인
- 모델별 추론 강도와 출력·추론 합산 예산 설정. 엔진을 선택할 필요 없이 모델이 지원하는 강도만 표시하며, 별도 숫자 추론 예산은 모델 API가 지원 정보를 제공할 때만 표시합니다. 기본값은 요청 필드를 생략합니다. 환경 설정 → 모델과 연결 옵션의 사용법은 [사용 설명서](manual.md#모델별-생성-설정)를 참고하세요.
- Upstream API idle timeout 설정(기본 15분, 스트림 청크마다 갱신, Agentic 단일 모델 호출 전체 상한 30분 이상)
- RAG context budget, 통합 근거 Top-K와 MCP 근거 포함 여부 설정
- `갱신 필요` Wiki를 기본 RAG에 포함할지 결정하는 명시적 고급 옵션(기본 off)
- semantic vector 상태와 내장 embedding runtime 확인
- vector drain, repair resync, explicit full rebuild
- history review
- runtime status와 vector status 요약
- Agentic tool policy, MCP server 상태, process 상태, approval 기본값
- logging level, rotate 정책, reverse packing 고급 설정

## 지식 모델

사용자는 Wiki 문서와 작성 중 초안을 관리합니다. 저장한 Wiki가 검색과 답변의 근거입니다. 입력 자료와 이미지 연결은 변환·초안 재개·첨부 보존·백업에 내부적으로 사용됩니다. 기존 Source와 근거 데이터는 호환성을 위해 유지되며 별도 Source 관리 화면은 제공하지 않습니다.

자동 정리는 원문 전체를 한국어 Markdown으로 충실하게 재작성하도록 지시합니다. 사실·조건·수치·표·수식·코드·예제·각주·참고문헌을 원문 순서대로 보존하며 크기를 맞추려고 요약하거나 내용을 추가하지 않습니다. v5는 설정된 모델의 전용 Agentic 작업으로 문서를 읽고, 약 16,000토큰을 목표로 자연스러운 주제 경계에서 Wiki를 작성합니다. 제목·요약·태그·본문을 포함한 상한은 20,000토큰입니다. 모델 응답 한도가 작으면 같은 Wiki에 이어 쓰며 작성 후 병합이나 자동 검수는 하지 않습니다. Responses와 function tool을 지원하는 연결이 필요하고 다른 모델로 자동 전환하지 않습니다. 크기 측정이 불가능한 초안은 편집 가능한 상태로 보관하고 최종 저장을 보류합니다. 선택 실행인 원문 대조는 지적만 반환하며 본문을 바꾸거나 저장을 막지 않습니다. [Wiki v5 작성과 원문 대조](spec.md#91-기본-ai-구성과-검수)

AI 정리는 편집 가능한 초안을 만들며 명시적으로 저장해야 Wiki가 바뀝니다. 기존 문서를 수정하면 ID와 경로를 유지하고 revision으로 동시 수정 충돌을 확인합니다. 일반 편집의 이전 본문 사본은 별도로 보관하지 않습니다.

Chat 답변은 자동으로 지식이 되지 않습니다. 사용자가 답변의 `Wiki에 저장`을 선택한 경우에만 제목, path, Markdown 본문과 citation Source가 들어 있는 draft를 열고, 사용자가 검토·편집한 뒤 저장합니다.

## 검색과 RAG

Wiki 검색은 질문에서 phrase, UUID, CVE, MITRE ATT&CK ID, STIX-like ID, 특수문자 포함 token을 추출한 뒤 LanceDB 채널을 결합합니다.

```text
ANN + BM25 + n-gram candidates
-> revision head validation
-> vector top 20 in original order
-> append up to 2 unique BM25 documents
-> append up to 3 unique one-hop graph documents (total cap 25)
-> matched chunk fetch
-> citation context
```

기본 `wiki.searchRankingMode=vector_first`는 벡터 후보를 우선 선택하고, 선택된 벡터 문서와 중복되지 않는 BM25 상위 문서를 뒤에 붙입니다. 일반 질의에서 BM25 1위가 벡터 후보에도 있으면, 코사인 거리 차이가 `denseLexicalWeight` 이내인 후보만 앞지를 수 있습니다. 인용구·식별자가 있는 질의와 BM25 1위가 이동하지 않은 경우에는 기존 방식대로 벡터 선두에 BM25 근거가 없을 때만 `cosine distance - denseLexicalWeight / BM25 순위`를 적용합니다. 기본 `wiki.denseLexicalWeight=0.01`이며 0이면 벡터 순서를 그대로 사용합니다(허용 범위 0~0.05). 한 문서만 이동하고 나머지 후보의 상대 순서와 출처별 할당량은 유지합니다.

ANN 전체 후보 60개와 중복을 비교하지 않으므로 ANN 40위 문서도 BM25 추가 후보가 될 수 있습니다. 중복 문서의 서로 다른 근거 청크는 합치되 벡터 청크를 우선 보존합니다. 최신 revision·상태 검증 뒤 선택하고 matched chunk만 가져오며 검색 요청 중 SQLite hydrate는 수행하지 않습니다.

기본 선택은 **벡터 20개 → 중복 없는 BM25 최대 2개 → 중복 없는 그래프 최대 3개**, 총 최대 25개입니다. 설정은 `wiki.denseTopK=20`, `wiki.bm25AppendTopN=2`, `wiki.graphAppendTopN=3`, `wiki.bm25MinAppend=0`이며 환경 설정 → 검색 옵션에서 조정합니다. 후보가 없거나 그래프를 꺼도 빈 몫을 다른 채널로 채우지 않습니다. Chat·Agentic·지식 RAG 검색의 기본 Top K는 25이고 저장된 사용자 설정은 유지됩니다. 명시적 Top K는 총 상한이며, 20이면 벡터 20개를 보존합니다. 설정된 세 채널 합보다 큰 명시적 요청만 벡터 몫을 늘리며 대량 조회 최대 1,000개 계약을 유지합니다.

`bm25MinAppend=2`는 총 상한 안에서 가능한 BM25 추가 문서 2개를 위해 벡터 뒤쪽 자리를 양보합니다. 25개에서는 보통 기본 방식과 같고, 20개에서는 벡터 18개+BM25 2개가 됩니다. 유효 후보 부족 시 복제하거나 무관한 문서를 만들어 채우지 않으며 부족분을 trace에 기록합니다. ANN이 실패하거나 유효 결과가 없을 때는 별도 복구 경로로 BM25를 총 상한까지 사용하고 exact/n-gram으로 보완합니다. 이때 벡터 출발점이 없으므로 그래프 확장은 하지 않습니다. 기존 weighted RRF는 `wiki.searchRankingMode=weighted_rrf`로 비교 실행할 수 있습니다.

그래프는 기본 활성화(`wiki.graphEnabled=true`)이며 검색별 `graph:false`로 끌 수 있습니다. 최신·유효한 벡터 상위 5개에서 명시적인 링크·역링크를 **1단계** 탐색하고, 출발점당 후보 최대 2개·전체 후보 최대 10개 중 최종 최대 3개를 선택합니다. 공통 원문 경유와 공통 태그 확장은 기본 모드에서 제외합니다. 질문 임베딩을 재사용하여 연결 문서마다 관련 청크 1개만 가져오며, 관련 청크가 없으면 문서 앞부분으로 대신 채우지 않습니다. `rag.graphContextMaxTokens=1200`은 출처 표시까지 포함한 그래프 전체의 추정 입력 토큰 상한입니다. 모델 문맥이 부족하면 뒤쪽 근거부터 더 줄어들며 실제 모델의 토크나이저와 추정치는 다를 수 있습니다. `search_selection.graphAdded`, `graph_context_estimated_tokens`, `omitted_hits`로 선택·토큰·누락을 확인합니다.

`npm.cmd run smoke:rag-graph`는 한도·중복·직접 링크·관련 청크·오래된 관계·토큰 예산·그래프 장애 복구를 검증합니다. `npm.cmd run benchmark:rag-graph`는 같은 인덱스에서 `20+5+0`, `20+2+0`, `20+2+3`을 비교하며 결과는 `output/rag_eval/graph/summary.json`에 기록합니다.

한국어 질문의 lexical 검색은 `연차는 어떻게 신청하나요?`에서 `연차`, `신청` 같은 후보 단어를 함께 검색합니다. 일반적인 질문 표현은 제외하고 각 단어의 원래 표기는 유지하며, 한 번에 조사·어미 하나만 보완합니다. 따옴표·백틱이 있는 질의는 그대로 처리하고 ANN에는 원래 질문을 전달합니다. 채팅 RAG, 지식 검색, Agentic의 공통 Wiki 검색에 적용되며 추가 모델이나 전체 재색인은 필요하지 않습니다. 완전한 한국어 형태소 분석이나 번역은 아니므로 동의어·복잡한 활용형의 검색은 의미 검색 결과에도 영향을 받습니다.

원형과 확장형은 같은 검색 개념의 대안으로 가중치를 나눕니다. BM25·n-gram·ANN 후보 수는 문서 단위로 채우고, 긴 문서의 청크가 중복되면 기존 필터와 시간 제한 안에서 다른 문서 후보를 보충합니다(채널별 최대 4회 조회·1,000행).

RAG는 `retrieval_order` 순서를 컨텍스트 조립까지 보존합니다. 순서 점수나 비교용 RRF 점수를 관련성 확률처럼 잘라내지 않습니다. 모델 토큰 한도에서는 벡터 근거부터 포함하고 BM25 누락 이유를 기록합니다. MCP와 혼합하면 기존 출처별 몫과 총 Top K가 적용되므로 로컬 25개 또는 BM25 2개의 최종 포함을 보장하지 않습니다. `ragTrace.search_selection`과 `included_hits`/`omitted_hits`의 `retrieval_tier`, `retrieval_order`로 검색·MCP 배분·토큰 누락을 구분할 수 있습니다. 답이 없는 질문을 판정하는 별도 확률 모델은 추가하지 않았습니다.

`npm run benchmark:rag-generalization`은 별도 임시 색인에 문서 96개와 질의 192개를 넣어 일반 질문·바꿔 말한 질문·대소문자 변경·교차 언어 검색을 검증합니다. 결과는 `output/rag_eval/generalization/latest.json`에 기록하며, 수정 전 기준보다 상위 5개 검색 성공 건수가 줄면 비정상 종료합니다. 초기 검토에서 독립적으로 만든 세트이며, 이후에는 회귀 검사용으로 사용합니다. 실제 사용자 문서나 LLM 답변의 정확도를 측정하는 평가와는 범위가 다릅니다.

`wiki.queryEmbeddingCacheEnabled=true`는 성공한 로컬 질의 벡터만 메모리에 최대 256개, 5분간 보관합니다. 원문은 해시로 대체하고 데이터 폴더·모델·차원·dtype·설정 기기·index generation별로 격리합니다. 실패·취소·원격 임베딩은 저장하지 않으며 DB를 닫으면 해당 폴더 캐시를 비웁니다. 검색 결과, revision 검증, 본문 읽기와 문맥 조립은 매번 실행합니다. 반복 검색에서 임베딩 재계산을 줄이며 첫 질의 성능은 별도로 측정해야 합니다. `false`로 끌 수 있고 벤치마크의 `--disable-query-cache`로 비교할 수 있습니다.

`npm run benchmark:rag-vector-first`는 같은 고정 문서·질의와 실제 로컬 임베딩으로 RRF(20/25), 벡터 단독, 벡터+BM25(20/25), 최소 2개 옵션(20/25)을 비교합니다. `output/rag_eval/vector-first/latest.json`에 언어별 Hit@1/5/20, 반환 상한 내 정답 문서, 32K/4K 컨텍스트 포함, BM25 추가·누락, 지연과 기존 품질 하한 통과 여부를 기록합니다. 비교 순서는 질의마다 순환합니다. 합성 96문서는 IVF-PQ 사용 규모보다 작으며, 답 없음 6건은 검색 결과 관찰이지 생성 답변 평가가 아닙니다. `npm run smoke:rag-vector-first`는 중복·최소 개수·fallback·1,000개 조회·컨텍스트·MCP 계약을 검사합니다.

`wiki.annRefineFactor`는 ANN의 PQ 근사 후보를 원본 벡터로 재정렬하는 배수입니다. 기본값은 `10`이며 `1~100` 정수로 설정합니다. 기존 설정에 키가 없어도 `10`이 적용됩니다. 값을 높이면 후보 재검사량과 검색 지연이 늘어날 수 있지만, 최종 문서 수나 RAG 컨텍스트 상한은 늘어나지 않습니다. 인덱스 재생성은 필요하지 않습니다.

`rag.mcpSearchEnabled=true`이고 MCP 전체 설정이 활성화된 경우, 앱은 `autoApproveReadOnly=true`이고 `ragSearchEnabled`가 꺼지지 않은 서버에서 `readOnlyHint=true`로 선언된 데이터 검색 도구만 추가 호출합니다. 새 Private Airgap Docs 패키지는 Chat 질문당 `search_docs` 한 번을 우선 호출하고, 이 capability가 없는 기존 패키지는 `list_libraries`/`query_docs` 경로로 자동 fallback합니다. Air-gap SAST의 `search_rules`도 기본 어댑터에 포함됩니다. MCP hit은 Wiki hit과 동일한 Top-K·모델 입력 토큰 예산 및 citation audit를 통과합니다. Wiki와 MCP 검색은 겹쳐 실행되므로 검색 준비 시간은 두 경로의 합보다 느린 branch에 가까우며, MCP가 느리거나 실패해도 Wiki 검색은 계속됩니다.

도구 관리 → MCP 서버에서 서버의 `상세`를 열고 `포함 해제`를 선택하면 Chat·Agentic·Knowledge의 공통 RAG 검색에서 해당 서버를 제외합니다. 이 경우에도 서버 자체와 Agentic tool/resource/prompt 접근은 계속 활성 상태로 남습니다. 기존 설정처럼 `ragSearchEnabled`가 없는 서버는 하위 호환을 위해 `true`로 처리합니다.

Wiki/MCP 혼합 순위는 각 검색기의 내부 순서와 기존 출처별 할당량을 유지하면서, 다음 근거 본문에 실제로 포함된 질의어 수를 비교합니다. 검색기가 선택적으로 반환한 `query_terms`는 최대 16개, 각 80자로 제한하고 원문 질의어와 합쳐 양쪽 본문에 똑같이 적용합니다. 한국어 기술 용어를 영어 문서와 비교할 수 있으며 메타데이터 자체에는 근거 점수를 주지 않습니다. 이 경로는 추가 모델 호출을 하지 않습니다. 현재 판본 코딩 평가와 원본 평가의 분리 기준은 [검색 검증](docs/search-benchmark.md)을 참고하세요.

MCP stdio 서버는 앱이 소유한 별도 utility process에서 관리됩니다. 앱 시작 뒤 활성 서버를 background warmup하고 Private Airgap Docs package router를 미리 compile하지만, Markdown 본문 전체를 미리 읽지는 않습니다. 같은 연결과 discovery cache를 Chat RAG, Agentic runtime, 승인 replay, Admin 상태/테스트가 공유합니다. Chat 또는 Agentic 요청이 끝나면 해당 요청 scope와 대기 중 호출만 취소하며 정상 MCP 서버 프로세스는 유지됩니다. 서버 설정이 바뀌거나 비활성화되면 변경된 서버만 다시 시작하고, 도구 관리 → MCP 서버 → 런타임 상태의 `전체 다시 불러오기`는 활성 서버를 명시적으로 다시 discovery합니다.

Private Docs 검색에는 앱의 공통 1900ms 검색 예산과 새 패키지 내부의 1700ms deadline이 따로 적용됩니다. 새 `search_docs`가 내부 deadline까지 모은 bounded evidence를 `partial`로 반환하면 사용할 수 있는 근거는 답변에 포함될 수 있습니다. 기존 legacy 서버가 앱 guard를 넘기면 100ms 뒤 응답 probe를 실행하고, 응답하지 않은 경우에만 그 서버 연결 하나를 교체합니다. 다른 MCP 연결과 Wiki 검색은 유지됩니다.

Chat RAG 상세 trace의 MCP 서버 행에는 `connection_reused`, `wait_ms`, `discovery_ms`, `tool_ms`, `restart_count`가 표시됩니다. Airgap 상세 timing의 `route_ms`, `ripgrep_ms`, `hydrate_ms`, `rank_ms`(JSON에서는 각각 `airgap.timing_ms.route`, `ripgrep`, `hydrate`, `rank`)는 범위 선택, 후보 검색, 본문 적재, 최종 정렬 시간을 뜻합니다. 선택된 scope ID와 `candidate_count`/`documents_read`는 router가 고른 공개 범위, 검색 후보 수, 실제 읽은 문서 수이며, `recovery_scheduled`는 legacy timeout 뒤 해당 연결의 100ms recovery probe가 예약됐음을 뜻합니다. `MCP warm`은 기존 연결과 discovery cache를 재사용한 요청, `MCP cold`는 시작 또는 discovery 비용을 낸 요청, `MCP timeout`은 요청 상한 초과입니다. 도구 관리 → MCP 서버에서는 서버별 warm/cold 상태, 최근 discovery/call 시간, 재시작 횟수와 redaction된 마지막 오류를 확인할 수 있습니다.

Semantic vector는 기본 ON입니다. `wiki.embeddingProvider` 기본값은 `local_transformers`이고, 한국어와 영문을 지원하는 내장 모델은 `dragonkue/multilingual-e5-small-ko-v2` (384 dims)로 고정됩니다. query 입력은 `query:`, 문서 chunk 입력은 `passage:` prefix를 붙입니다. 색인은 계속 chunk 단위로 저장·검색하며, Markdown 구조로 후보 경계를 빠르게 잡은 뒤 실제 E5 tokenizer로 각 최종 passage를 검증합니다. 기본 body target은 448 content token, overlap은 최대 32 content token입니다. title·summary·tags를 합친 metadata는 body 예산을 남기기 위해 특수 토큰을 포함해 최대 64 token으로 잘릴 수 있으며, 최종 passage 전체는 모델 특수 토큰까지 포함해 512 token을 넘지 않습니다. 로컬 임베딩은 배포에 포함된 Q8 ONNX 모델을 CPU에서 실행합니다. 기존 장치·정밀도 설정은 `cpu`와 `q8`로 정규화합니다.

Admin의 Semantic Vector 카드에서는 embedding을 명시적으로 미리 준비하고, projection drain/rebuild의 처리 속도, 경과 시간, ETA, 검색 가능 문서 수와 vector 대기 수를 확인할 수 있습니다. 앱 시작만으로 모델을 자동 적재하지는 않습니다. 로컬 embedding text batch는 설정된 token 상한과 CPU 최대 8개 내에서 동작하고, 메모리 압력 오류가 나면 자동으로 절반씩 줄여 재시도합니다. projection은 기본 깊이 2의 bounded pipeline으로 다음 batch의 chunk 준비·embedding과 직전 LanceDB commit을 겹칩니다.

색인은 기본적으로 두 단계입니다. 먼저 BM25/n-gram/graph/head를 commit해 문서를 즉시 검색 가능하게 만들고, vector mask만 durable queue에 남겨 같은 utility process가 이어서 채웁니다. embedding text와 model/dimensions/dtype/chunk-policy fingerprint가 같은 벡터는 LanceDB cache에서 재사용합니다. Full rebuild는 새 shadow generation에 append-only로 기록한 뒤 FTS·scalar·label-list index와 head/revision/hash를 검증해 먼저 전환하고, ANN은 후속 vector 단계가 완료된 뒤 사용할 수 있습니다. ANN을 사용할 수 없어도 LanceDB BM25/exact/n-gram 검색은 계속 동작합니다. 기본 모드에서는 유효 벡터 출발점이 없으면 graph 확장을 생략합니다.

검색 trace는 `embedding_ms`, `ann_ms`, `bm25_ms`, `ngram_ms`, `seed_rrf_ms`, `graph_ms`, `final_rrf_ms`, `head_validate_ms`, `fetch_ms`를 구분합니다. 과거 설정에 남은 `rerank*` 키는 불러오기·저장 과정에서 제거되며 별도 reranker는 사용하지 않습니다.

버전 관리되는 locked 평가의 승인 하한은 Hit@5 `0.70`, nDCG@5 `0.4876322040467079`, hard-negative pair accuracy `0.50`이고, hard-negative outrank rate 상한은 `0.40`입니다. warm search p95는 `200 ms` 이하, semantic-first ranking p95는 `1 ms` 이하를 요구합니다. 언어별 Hit@5/nDCG@5 하한은 `ko-ko` `0.7666666666666667/0.5392236128228967`, `en-en` `0.90/0.7112411471351603`, `ko-en` `0.30/0.13984282650573865`, `en-ko` `0.35/0.24913457201178443`, exact `1.00/0.8436111914157038`입니다.

## Agentic runtime

**번들 Codex App Server**는 일반 Chat, RAG 답변, Wiki 초안 작성, Agentic의 AI 백엔드입니다. 앱이 로컬에서 프로세스를 시작하고 종료합니다. 모델 서버는 Responses API와 SSE를 지원해야 하며, Wiki 작성과 Agentic에는 도구 호출 지원도 필요합니다. [플랫폼별 Codex 런타임](docs/agentic-codex-runtime.md)

Agentic 실행 전에는 작업공간 폴더를 선택합니다. 앱은 작업공간의 `.agentic/policy.json`과 `명령 실행 승인` 설정을 Codex에 적용합니다.

> **기본값은 항상 승인입니다.** 기본 로컬 작업공간에서는 Codex가 별도 확인 없이 호스트 파일을 변경하고 명령을 실행하며 로컬 네트워크에 접근할 수 있습니다. 활성화된 MCP 도구도 허용 범위 안에서 자동 승인됩니다. 실행 요청을 직접 확인하려면 `검색과 실행 기본값 → 명령 실행 승인 → 사용자에게 확인`을 선택하고 저장하세요. 다음 실행부터 적용됩니다.

Agentic은 RAG가 켜진 새 질문에서 기존 Wiki/MCP 검색 서비스를 호출하고 출처·제목·발췌를 Codex에 전달합니다. `계속` 같은 재개 지시는 저장된 대화에 바로 전달합니다. 작업용 MCP와 명시적으로 선택한 스킬은 Codex에 연결합니다.

Agentic의 작업 기록, Codex 대화, 첨부, 초안은 선택한 workspace의 `.agentic/history/`에 저장합니다. 다른 설치에서도 같은 workspace를 열면 이전 작업을 찾고 대화를 이어갈 수 있습니다. SSH workspace에서는 연결 후 원격 폴더에서 기록을 읽습니다. 검증 탭은 실제 명령의 종료 코드와 출력을 보여 줍니다.

로컬 Agentic은 모델에 OS 이름과 Codex가 감지한 셸을 안내합니다. Windows의 기본 셸은 PowerShell입니다. SSH 작업공간에서도 Codex는 로컬에서 실행하며, 파일 작업은 SFTP로, 셸 명령은 원격 Linux의 `/bin/sh`로 처리합니다. 모델에는 원격 실행 환경을 별도로 명시합니다.

설정·Windows 초기 실행 환경·권한·SSH는 [Codex 실행 엔진 안내](docs/agentic-codex-runtime.md), 언어별 검사 범위와 검색 부분 결과 처리는 [로컬 검증 기준](docs/agentic-local-verification.md)을 참고하세요.

## 데스크톱 내부 통신

Chat·Agentic·Wiki 기능은 Electron IPC와 main process 내부 서비스를 통해 사용합니다. 외부 클라이언트용 HTTP API와 수신 포트, Provider key는 제거되었습니다. AI 연결 설정은 앱에서 사용하는 upstream 서버 호출에만 적용됩니다.

## 데이터 저장 위치

설정, Chat 대화, Wiki 등 공용 데이터는 실행 파일 기준 `data/`에 저장됩니다. Agentic 작업 기록은 선택한 작업공간에 저장되므로 백업할 때 해당 폴더도 포함하세요.

```text
dirname(process.execPath)/data
```

portable 실행에서는 `PORTABLE_EXECUTABLE_DIR` 아래의 `data/`를 사용합니다.

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| local master key | `data/secrets/local_secret_key.bin` |
| 채팅 history | `data/llm_wiki.sqlite` |
| Agentic 작업 기록·세션·첨부·초안 | workspace의 `.agentic/history/` |
| Agentic Windows 실행 환경 | `data/agentic/codex/` |
| 이전 Agentic session DB | `data/agentic/state.sqlite` |
| Chat Codex 생성·Wiki 작성 영역 | `data/codex/generation/`, `data/agentic/wiki-author-codex/` |
| Agentic skill packs | `data/agentic/skill-packs/` |
| 관리형 MCP packages | `data/mcp/packages/` |
| Chat 이미지 첨부 | `data/attachments/chat/` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |
| Renderer 진단 로그 | `data/logs/renderer-diagnostics.log` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| RAG 평가 결과 | `output/rag_eval/` |

upstream token는 config JSON에 저장하지 않고 local AES-GCM secret file로 저장합니다.

## 프로젝트 구조

```text
.
├─ main.ts                         # Electron main process bootstrap
├─ preload.ts                      # 안전한 renderer bridge(window.appApi)
├─ renderer/
│  ├─ app.ts                       # feature 조립과 bootstrap
│  ├─ state.ts                     # renderer 상태 생성
│  ├─ features/                    # chat, knowledge, agentic, admin, shell
│  │  └─ agentic/git-workbench/    # 변경 탭의 Git 화면
│  ├─ shared/                      # 공용 모델·작업·첨부·편집기·표시 유틸
│  ├─ chat-markdown-viewer.tsx     # 채팅 Markdown viewer 원본
│  ├─ index.html
│  ├─ styles.css
│  ├─ styles-v3/                    # 화면별 renderer stylesheet (Knowledge 전용/반응형은 60-knowledge.css)
│  └─ assets/
├─ src/
│  ├─ chatService.ts               # 프로세스 내부 Chat/RAG 실행
│  ├─ ipc.ts                       # renderer-main IPC 계약과 worker job orchestration
│  ├─ config.ts                    # runtime config 기본값, merge, validation
│  ├─ apiPaths.ts                  # upstream endpoint path 기본값과 검증
│  ├─ secretStore.ts               # upstream token 암호화 저장
│  ├─ attachmentStore.ts           # image attachment 저장·검증
│  ├─ sqliteDb.ts                  # 공용 SQLite 연결, WAL/maintenance
│  ├─ historyStore.ts              # SQLite 기반 chat thread 저장
│  ├─ wikiStore.ts                 # SQLite Wiki, 상태, projection queue, import/export
│  ├─ wikiSearchProjection.ts      # SQLite 변경분의 LanceDB projection/rebuild
│  ├─ wikiSearchStore.ts           # LanceDB hybrid index와 query
│  ├─ wikiSearchFusion.ts          # vector-first union and comparison RRF
│  ├─ wikiVectorStore.ts           # tokenizer-aware chunking과 embedding 호출
│  ├─ contextAssembler.ts          # citation context packing
│  ├─ ragPreparationService.ts     # Chat·Agentic·Knowledge 공통 병렬 검색
│  ├─ ragContextBudget.ts          # 검색 순서 보존과 모델 입력 토큰 예산
│  ├─ knowledge/                   # 입력 스냅샷·문서 파싱·Wiki 작성·분리 검수
│  ├─ contextCompactor.ts          # 긴 context 압축
│  ├─ llmClient.ts                 # OpenAI 호환 LLM 호출 공통 유틸
│  ├─ modelCatalog.ts              # upstream 모델 목록 정규화
│  ├─ openAi*Transform.ts          # 모델별 메시지, token, tool schema 변환
│  ├─ embeddingHost.ts             # shared embedding utility-process RPC
│  ├─ wikiSearchProjectionHost.ts  # search projection utility-process RPC
│  ├─ mcpProcessHost.ts            # persistent MCP utility-process RPC
│  ├─ agentic/                     # workspace-scoped Agentic runtime
│  │  └─ gitManagement.ts          # 로컬·SSH Git 작업 공통 처리
│  └─ workers/                     # RAG/import/search projection/MCP/embedding entrypoints
├─ resources/
│  ├─ prompts/                     # runtime prompt templates
│  ├─ mcp/                         # packageable MCP runtime resources
│  ├─ models/transformers/         # bundled E5 embedding model
│  ├─ skills/                      # bundled Agentic skills and licenses
│  ├─ THIRD_PARTY_MODELS.md
│  └─ licenses/
├─ scripts/                        # build, packaging, smoke scripts
├─ build/                          # 생성 산출물
├─ dist/                           # 패키징 산출물
└─ output/                         # 평가/실행 산출물
```

`build/`, `dist/`, `output/`은 생성 산출물입니다. 채팅 Markdown viewer를 수정할 때는 `build/renderer/chat-markdown-viewer.bundle.js`가 아니라 `renderer/chat-markdown-viewer.tsx`를 수정하고 아래 명령을 실행합니다.

```bash
npm run build:chat-viewer
```

## 개발 명령

설치:

```bash
npm install
```

전체 빌드:

```bash
npm run build
```

TypeScript만 컴파일하려면 `npm run build:node`를 실행합니다. 렌더러 번들을 별도로 갱신하려면 다음 명령을 사용합니다.

```bash
npm run build:renderer
```

개발 실행:

```bash
npm run start
```

패키징:

```bash
npm run dist:win
npm run dist:win:portable
npm run dist:win:zip
npm run dist:linux
```

## 검증

README 등 제품 문서의 버전, 링크, npm 명령과 설정 기준표는 `npm run smoke:docs`로 검사합니다. 설정이나 API 변경으로 [런타임 기준표](docs/runtime-reference.md)가 오래된 경우 `npm run docs:sync`로 다시 생성합니다.

전체 smoke:

```bash
npm run smoke:all
```

자주 쓰는 개별 smoke:

```bash
npm run smoke:config
npm run smoke:chat-validation
npm run smoke:ipc-contract
npm run smoke:electron-security
npm run smoke:history
npm run smoke:context
npm run smoke:wiki-store
npm run smoke:wiki-lifecycle
npm run smoke:wiki-query
npm run smoke:wiki-search-projection
npm run smoke:wiki-search-korean
npm run smoke:rag-retrieval-quality
npm run smoke:wiki-rag-worker
npm run smoke:wiki-import-folder
npm run smoke:wiki-kb-zip
npm run smoke:agentic-rendering
npm run smoke:agentic-workspace-ui
npm run smoke:git-management
npm run smoke:agentic-session-db
npm run smoke:agentic-loop
npm run smoke:rag-eval-suite
npm run smoke:admin-diagnostics-ui
npm run smoke:chat-attachments
npm run smoke:chat-request-policy
npm run smoke:chat-focus-canvas
npm run smoke:chat-attachment-paste-ui
npm run smoke:conversation-find
npm run smoke:html-preview
npm run smoke:chat-model-sync
npm run smoke:agentic-slash-commands
npm run smoke:agentic-mcp-management
npm run smoke:mcp-process-manager
npm run smoke:mcp-rag
npm run smoke:wiki-search-rebuild-process
npm run smoke:long-prompt-rendering
npm run smoke:graceful-embedding-shutdown
npm run smoke:help-about-menu
npm run smoke:open-source-license-notice
```

실제 bundled E5 모델이 필요한 검색 품질 검증:

```bash
npm run benchmark:wiki-search-fusion -- --mode semantic-first-validation
npm run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20
npm run smoke:search-semantic-first-bundled-assets
npm run smoke:rag-chat-40-docs:real
npm run smoke:rag-chat-40-docs:real-natural
```

새 smoke script는 `scripts/smoke-<area>.ts` 형식을 따르고, 실패 시 `SMOKE FAIL:` 메시지와 비정상 종료 코드를 남겨야 합니다.

## 보안 기준

- Electron `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`를 유지합니다.
- renderer는 `preload.ts`의 `window.appApi`만 통해 main process와 통신합니다.
- upstream token은 commit하지 않습니다.
- token은 `app-config.json`에 저장하지 않습니다.
- 저장된 Wiki와 내부 입력 자료·구버전 원본의 검색 경계를 유지합니다.
- Agentic 도구는 workspace policy와 approval gate를 통과한 범위에서만 write/execute를 허용합니다.

## 기여 가이드

코드 스타일은 기존 TypeScript 스타일을 따릅니다.

- CommonJS module
- 2칸 들여쓰기
- 세미콜론
- 작은따옴표
- 함수와 변수는 `camelCase`
- React 컴포넌트는 `PascalCase`
- script 파일명은 `scripts/smoke-<area>.ts`처럼 kebab-case

커밋 메시지는 최근 히스토리에 맞춰 `feat:`, `feat(scope):`, `refactor:`, `docs:`, `chore:` 형식을 권장합니다.

## 문제 해결

### 앱이 시작되지 않습니다

`data/logs/bootstrap-error.log`를 확인합니다. native module 또는 permission 문제가 있으면 아래 명령을 먼저 시도합니다.

```bash
npm run rebuild:native
```

### 모델 목록이 비어 있습니다

Admin에서 Base URL, token, token 저장 상태를 확인합니다. Base URL에는 `/v1` 또는 `/openai` 등 API 접두 경로까지 입력하고 `/models`, `/responses`는 제외합니다. 이전에 API 경로를 직접 변경했다면 고급 옵션도 확인합니다.

### 모델 목록은 보이지만 답변이 생성되지 않습니다

모델 목록 조회와 답변 생성은 서로 다른 경로를 사용합니다. 서버와 프록시가 `/responses` 요청과 SSE 스트림을 지원하는지 확인하세요. Wiki 작성이나 Agentic에서만 실패한다면 선택한 모델의 도구 호출 지원 여부도 확인하세요. 오류 기록은 `data/logs/app.log`에 남습니다.

### Wiki 검색 결과가 부족합니다

먼저 Wiki page가 `active`이고 freshness가 `current`인지 확인한 다음 `npm run smoke:wiki-query`를 실행합니다. semantic vector는 기본 ON이므로 bundled multilingual E5 모델 파일, LanceDB index 상태, vector repair/full rebuild 상태도 확인합니다.

### Semantic vector가 동작하지 않습니다

`wiki.embeddingProvider` 기본값은 `local_transformers`입니다. Bundled multilingual E5 모델 파일, LanceDB native module, search projection queue/reindex 이유, active generation과 임베딩 런타임 상태를 Admin에서 확인하세요. 전체 재구축이 필요하다고 표시되면 증분 복구가 아니라 `전체 재색인`을 실행하세요. 기본 균형 모드는 UI 응답성을 우선하고 처리량 모드는 CPU·디스크 사용량을 높입니다. 작업은 별도 utility process에서 실행되며 중단된 shadow generation은 SQLite checkpoint에서 재개됩니다. 완료 전 검색은 마지막으로 검증된 active LanceDB generation을 계속 사용합니다.

### 검색 순서 품질을 확인하고 싶습니다

먼저 ANN 상태와 current Wiki의 색인 완료 여부를 확인하고 `npm run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20`을 실행하세요. 상세 trace의 `search_graph_ms`, `search_ranking_ms`, `search_head_validate_ms`, `search_fetch_ms`로 관계 확장, 후보 선택, revision 검증, LanceDB chunk fetch 중 어느 단계가 느린지 구분할 수 있습니다. `search_selection_ms`는 최신성 검증 뒤 벡터·BM25 몫을 결정하는 시간입니다.

### 가져온 자료가 채팅 근거로 바로 쓰이지 않습니다

가져온 자료와 작성 중 초안은 아직 검색 대상이 아닙니다. 같은 Wiki 편집기에서 내용을 확인하고 저장한 뒤 질문하세요. 이전 버전의 raw 문서는 출처 확인·백업 호환용으로 보존되며 별도 관리·승격 메뉴는 제공하지 않습니다.

### 첨부한 파일과 Wiki를 함께 참고하고 싶습니다

먼저 첨부 파일에 관해 질문한 뒤, 같은 대화에서 첨부 없이 **내 지식 사용**을 켜고 후속 질문을 보내세요. [채팅 화면과 자료 범위](docs/design/chat-redesign/README.md)

### 원문 대조 결과에 같은 문장이 반복됩니다

Knowledge 원문 대조 등에서 사용하는 Chat Completions 호환 클라이언트는 SSE 텍스트를 기본 `delta`로 조립합니다. 누적 텍스트를 보내는 호환 서버는 `upstream.modelOverrides[실제 모델 ID].streamTextMode`를 `"cumulative"`로 설정할 수 있습니다.
