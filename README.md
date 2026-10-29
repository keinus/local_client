# 개인 기록 (Private Archive)

내 자료를 내 컴퓨터에 두고, 내가 검토한 근거만 답변에 쓰는 개인 지식 아카이브입니다.

![개인 기록 Private Archive hero](./docs/assets/personal-archive-hero.png)

개인 기록은 원본 자료, 정리된 지식, 질문과 답변, 작업 실행 기록을 한 곳에서 다룹니다. 자료는 먼저 내 로컬 저장소에 남고, 답변은 검토된 Wiki 문서와 citation을 중심으로 조립됩니다. 목표는 단순한 RAG 데모가 아니라, 사용자가 자기 자료의 소유권과 사용 맥락을 끝까지 유지하는 데스크톱 작업 공간입니다.

```text
직접 작성 / 가져오기 -> Wiki 편집 · AI 정리 -> 저장 -> 근거가 있는 답변
```

- 제품명: `개인 기록`
- 영문 보조명: `Private Archive`
- 코드 패키지: `personal-archive-desktop`
- 패키징 이름: `PrivateArchive`
- 현재 버전: `0.7.6`
- 문서 기준일: `2026-10-17`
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
- **자동 작업은 통제 가능해야 한다.** Agentic 실행은 workspace policy와 approval gate를 거쳐 file, patch, terminal, process 작업을 수행합니다.

## 핵심 경험

### 1. 작성하거나 가져온다

Knowledge의 `새 Wiki`를 누르면 바로 편집기가 열립니다. 직접 작성하거나 상단 `가져오기`로 자료를 불러옵니다. 파일·Word 붙여넣기·인터넷 주소·자료 폴더의 원문을 보관하고 공통 LLM으로 한국어 Wiki를 생성·검수합니다. 결과는 같은 편집기에서 확인해 저장하며 이미지와 첨부 자료를 유지합니다. Source 관리 단계는 없습니다.

### 2. 편집하고 저장한다

제목과 본문을 입력하고 필요하면 `AI로 정리`를 누릅니다. AI 초안을 직접 고치고 미리본 뒤 `Wiki 저장`으로 반영합니다. 작성 중인 초안은 이어서 열 수 있고 기존 Wiki도 같은 편집기를 사용합니다. 여러 초안은 한 번에 저장할 수 있습니다.

### 3. 묻는다

Chat에서 RAG를 켜고 질문합니다. 답변은 선택된 Wiki page와 허용된 읽기 전용 데이터 MCP 검색 결과를 같은 context budget 안에서 사용하며 citation modal과 RAG trace로 근거를 확인할 수 있습니다.

### 4. 맡긴다

Agentic 화면에서는 workspace 폴더를 선택하고 Private Agent 방식 작업을 실행합니다. 장기 작업은 session DB, reasoning transcript, tool result, approval resume을 통해 이어집니다.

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

### 3. upstream 연결

앱이 열리면 `Admin`에서 모델 서버를 연결합니다.

1. upstream `Base URL`을 입력합니다.
2. token이 필요한 서버라면 upstream token을 저장합니다.
3. `모델 동기화`로 모델 목록을 가져옵니다.
4. 기본 모델을 선택하고 설정을 저장합니다.

Base URL에는 endpoint를 제외한 upstream 서버 기준 URL을 입력합니다. 예를 들어 `http://host:port` 또는 reverse proxy prefix가 있다면 `http://host:port/proxy`처럼 저장합니다. Chat, Wiki materialize, Agentic 실행, 모델 동기화는 이 Base URL 뒤에 Admin `API Paths`의 경로를 붙여 호출합니다.

모든 upstream chat-completion 요청은 프로세스 전체에서 하나의 FIFO client를 공유합니다. 한 번에 LLM 요청 하나만 실행되며, Chat, RAG, Wiki materialize, 분석·압축, Agentic의 후속 요청은 앞선 응답이 끝날 때까지 비동기 대기합니다. 각 completion은 내부적으로 항상 streaming을 사용하고 요청마다 새 연결을 만든 뒤, `[DONE]` 또는 응답 끝까지 소비하고 연결을 닫은 후 다음 요청을 시작합니다. 따라서 긴 Chat이나 Agentic 응답은 뒤의 LLM 작업을 의도적으로 지연하지만 renderer IPC, 로컬 도구, 로컬 RAG 검색과 Node.js event loop는 차단하지 않습니다.

모델 catalog 조회, embedding 요청, Electron IPC, main process와 embedded Provider 사이의 loopback HTTP는 이 LLM FIFO 대상이 아닙니다. 일반 Chat의 `stream: false` 응답은 외부에는 계속 JSON으로 보이지만 upstream LLM 통신 자체는 streaming으로 처리됩니다.

### 4. 자료 추가

Knowledge에서 자료를 넣는 방법은 다음과 같습니다.

- `새 Wiki`를 눌러 제목·본문을 입력하고 저장합니다.
- `새 Wiki → 가져오기`로 파일·붙여넣기·인터넷 문서를 편집기에 불러옵니다.
- 필요하면 `AI로 정리`한 뒤 결과를 수정하고 저장합니다.
- 자료 폴더는 가져오기의 추가 메뉴에서 순차 생성·검수합니다. KB ZIP은 관리 메뉴의 `백업 복원`에서 LLM 호출 없이 원본 그대로 복원합니다.

### 질문하기

Chat에서 질문을 입력합니다. 기본 설정은 RAG가 켜져 있으며, 검색된 Wiki page와 조건을 만족한 데이터 MCP 결과가 context로 삽입되고 답변에는 `[D1]`, `[D2]` 같은 citation이 붙을 수 있습니다.

## 화면 구성

### Chat

Chat은 Wiki와 읽기 전용 MCP 근거를 합친 RAG 대화와 history를 담당합니다.

- 모델 선택, 모델 새로고침, stream on/off
- RAG on/off, 통합 근거 Top-K 조정
- `표준 · 25개`, `넓게 · 30개`, `좁게 · 8개` preset
- PNG/JPEG/WEBP 이미지와 텍스트·코드 파일 첨부, 클립보드 붙여넣기
- 현재 대화 안에서 일치 항목을 이동하는 conversation find
- citation, citation modal, RAG trace 확인
- 가치 있는 assistant 답변을 편집 가능한 Wiki draft로 열어 인용된 출처를 검토한 뒤 명시적으로 저장
- 대화 thread 저장과 최근 thread 복원
- 실행 중 채팅 또는 job 취소

Preset 기본값:

| Preset | 통합 근거 Top-K | 용도 |
| --- | ---: | --- |
| `표준` (`balanced`) | 25 | 일반 질문 |
| `넓게` (`deep`) | 30 | 더 넓은 근거 탐색 |
| `좁게` (`fast`) | 8 | 빠른 응답 |

### Knowledge

Knowledge에서는 Wiki만 관리합니다.

- 전체 지식·즐겨찾기·최근 열람·컬렉션에서 문서 검색과 읽기
- 직접 작성·가져오기·AI 정리·수정을 한 편집기에서 처리
- 제목·본문·미리보기, 선택 사항인 태그·요약·AI 요청
- 초안 자동 보관과 이어서 작성, AI 적용 되돌리기
- 여러 AI 초안을 편집한 뒤 한 번에 저장
- 기존 Wiki ID·경로·이미지·첨부 보존 및 동시 편집 충돌 확인
- 이미지 관리, Markdown 폴더 가져오기, KB ZIP 백업·복원

이전 Source 데이터는 호환성을 위해 남지만 새 Wiki 생성에는 Source 레코드를 만들지 않습니다.

### Agentic

Agentic은 workspace 폴더를 지정해 Private Agent 방식 작업을 실행하는 화면입니다. 일반 Chat의 토글이 아니라 별도 작업 모드로 분리되어 있습니다.

- 본문 폭을 유지한 채 `작업` 버튼으로 여는 320px 작업 히스토리 오버레이
- 중앙 Focus Canvas와 240px work inspector의 집중형 작업 공간
- 중앙 `대화`·`변경`·`활동` 탭과 탭 우측 대화 내 `찾기`
- 검색·실행 선택·새 작업을 지원하는 workspace별 작업 히스토리
- work inspector에 유지되는 compact Todo와 Git branch/변경/staged 요약
- `변경 검토`로 여는 전체 Git 파일·diff·stage/worktree 화면
- 로컬 폴더 또는 SSH로 연결한 Linux 원격 폴더를 workspace로 선택
- `~/.ssh/config`, 앱 저장 profile, `user@host[:port]` Quick Connect
- host fingerprint와 password/passphrase/2FA prompt, SFTP 원격 폴더 탐색
- 원격 workspace가 열린 동안 유지되는 SSH session과 재연결·연결 로그·명시적 연결 끊기
- 로컬 workspace 이름 옆 메뉴에서 Explorer/VS Code 열기와 workspace 변경
- 좁은 화면에서 `작업 상태` 버튼으로 여는 focus-trapped inspector drawer
- workspace-scoped file, patch, terminal, process 도구
- workspace를 Explorer 또는 VS Code로 열기
- 첫 실행 전 모델 선택과 대화별 모델 잠금
- 이미지·텍스트 파일 첨부와 대화 내 찾기
- memory, session search, skills, delegation 도구
- Admin > Skills에서 설치하는 Superpowers skill pack
- stdio MCP server의 tools/resources/prompts
- approval-gated write/execute
- step-scoped reasoning과 folded command/result transcript
- 현재 작업과 TODO evidence를 보여 주는 진행 패널
- recovery, error, approval segment 표시
- cancel, resume, approval replay

SSH remote workspace는 Direct, `ProxyJump`, OpenSSH config에서 해석한 `ProxyCommand`를 지원합니다. Agentic file/search/foreground terminal/Git은 선택한 canonical Linux 폴더에서 실행되며, 한 run이 끝나도 같은 SSH 연결을 계속 사용합니다. 연결은 다른 workspace로 전환하거나 `연결 끊기`를 누르거나 앱을 종료할 때 닫힙니다. v1에서는 원격 background process reattach, remote artifact preview, delegation, `execute_code`, worktree/PR 생성은 지원하지 않습니다.

### Admin

Admin은 런타임 연결과 기본 정책을 관리합니다.

- upstream Base URL, token, 기본 모델 설정
- Provider와 upstream model catalog endpoint 경로 설정
- 모델 catalog 동기화와 모델 profile 확인
- 모델별 추론 강도와 출력·추론 합산 예산 설정. 엔진을 선택할 필요 없이 모델이 지원하는 강도만 표시하며, 별도 숫자 추론 예산은 모델 API가 지원 정보를 제공할 때만 표시합니다. 기본값은 요청 필드를 생략합니다. Admin → AI 연결의 설정 방식은 [사용 설명서](manual.md#모델별-생성-설정)를 참고하세요.
- Provider API idle timeout 설정(기본 15분, 스트림 청크마다 갱신, Agentic 단일 모델 호출 전체 상한 30분 이상)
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

자동 정리는 제공된 원문 전체를 한국어 Markdown으로 충실하게 재작성합니다. 요약·축약·중요도에 따른 생략을 지시하지 않으며, 별도 문서 요약이나 범위별 개요도 생성하지 않습니다. 표의 모든 행과 값, 수식·코드·예제·각주·참고문헌·불확실성을 원문 순서대로 보존하도록 합니다. 원문 자체의 초록·결론도 번역해 유지합니다. 한 응답에 담기 어렵다면 연속된 원문 범위를 빠짐없이 계획해 순차 작성합니다. 작성 범위 수와 최종 Wiki 편수는 별개이며, 완성된 내용을 줄이지 않고 합친 실제 모델 토큰 수가 20,000 이하이면 한 편으로 묶고 초과할 때만 나눕니다. 병합에는 추가 생성 호출이 없습니다. 20,000토큰은 목표 분량이 아닌 상한이며 모델 출력 한도가 더 작으면 그 한도를 따릅니다. 신규 생성·검수에는 33KB 요청 제한이나 별도의 100KB·100K 상한을 적용하지 않고 로드된 실제 컨텍스트를 사용합니다. 검수는 원문 전체의 누락·오역·왜곡·근거 없는 추가를 보고하며 본문을 다시 쓰지 않습니다. 입력 범위 제한과 검수 미완료 상태는 표시합니다. [Wiki 생성·원문 대조](docs/knowledge-composition-simple.md)에 동작과 검증 방법을 설명합니다.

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

기본 `wiki.searchRankingMode=vector_first`는 벡터 후보를 우선 선택하고, 선택된 벡터 문서와 중복되지 않는 BM25 상위 문서를 뒤에 붙입니다. 벡터 1위가 BM25에서도 발견되면 원래 순서를 유지합니다. BM25 근거가 없는 1위에 대해서만 `cosine distance - denseLexicalWeight / BM25 순위`로 가까운 후보 하나를 앞에 옮깁니다. 기본 `wiki.denseLexicalWeight=0.01`이며 0이면 기존 벡터 순서를 그대로 사용합니다(허용 범위 0~0.05). 보정은 최대 해당 거리 차이 안에서만 작동하고 나머지 후보의 상대 순서는 보존합니다. 원시 BM25 점수를 벡터 점수에 더하거나 추가 모델을 호출하지 않습니다.

ANN 전체 후보 60개와 중복을 비교하지 않으므로 ANN 40위 문서도 BM25 추가 후보가 될 수 있습니다. 중복 문서의 서로 다른 근거 청크는 합치되 벡터 청크를 우선 보존합니다. 최신 revision·상태 검증 뒤 선택하고 matched chunk만 가져오며 검색 요청 중 SQLite hydrate는 수행하지 않습니다.

기본 선택은 **벡터 20개 → 중복 없는 BM25 최대 2개 → 중복 없는 그래프 최대 3개**, 총 최대 25개입니다. 설정은 `wiki.denseTopK=20`, `wiki.bm25AppendTopN=2`, `wiki.graphAppendTopN=3`, `wiki.bm25MinAppend=0`이며 Admin > 검색·근거에서 조정합니다. 후보가 없거나 그래프를 꺼도 빈 몫을 다른 채널로 채우지 않습니다. Chat·Agentic·지식 RAG 검색의 기본 Top K는 25이고 저장된 사용자 설정은 유지됩니다. 명시적 Top K는 총 상한이며, 20이면 벡터 20개를 보존합니다. 설정된 세 채널 합보다 큰 명시적 요청만 벡터 몫을 늘리며 대량 조회 최대 1,000개 계약을 유지합니다.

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

Admin > MCP의 서버별 `Chat RAG: On/Off`로 Chat·Agentic·Knowledge의 공통 RAG 검색에서 서버를 제외할 수 있습니다. `Off`로 바꿔도 서버 자체와 Agentic tool/resource/prompt 접근은 계속 활성 상태로 남습니다. 기존 설정처럼 `ragSearchEnabled`가 없는 서버는 하위 호환을 위해 `true`로 처리합니다.

Wiki/MCP 혼합 순위는 각 검색기의 내부 순서와 기존 출처별 할당량을 유지하면서, 다음 근거 본문에 실제로 포함된 질의어 수를 비교합니다. 검색기가 선택적으로 반환한 `query_terms`는 최대 16개, 각 80자로 제한하고 원문 질의어와 합쳐 양쪽 본문에 똑같이 적용합니다. 한국어 기술 용어를 영어 문서와 비교할 수 있으며 메타데이터 자체에는 근거 점수를 주지 않습니다. 이 경로는 추가 모델 호출을 하지 않습니다. 현재 판본 코딩 평가와 원본 평가의 분리 기준은 [검색 검증](docs/search-benchmark.md)을 참고하세요.

MCP stdio 서버는 앱이 소유한 별도 utility process에서 관리됩니다. 앱 시작 뒤 활성 서버를 background warmup하고 Private Airgap Docs package router를 미리 compile하지만, Markdown 본문 전체를 미리 읽지는 않습니다. 같은 연결과 discovery cache를 Chat RAG, Agentic runtime, 승인 replay, Admin 상태/테스트가 공유합니다. Chat 또는 Agentic 요청이 끝나면 해당 요청 scope와 대기 중 호출만 취소하며 정상 MCP 서버 프로세스는 유지됩니다. 서버 설정이 바뀌거나 비활성화되면 변경된 서버만 다시 시작하고, Admin의 `Reload all`은 활성 서버를 명시적으로 다시 discovery합니다.

Private Docs 검색에는 앱의 공통 1900ms 검색 예산과 새 패키지 내부의 1700ms deadline이 따로 적용됩니다. 새 `search_docs`가 내부 deadline까지 모은 bounded evidence를 `partial`로 반환하면 사용할 수 있는 근거는 답변에 포함될 수 있습니다. 기존 legacy 서버가 앱 guard를 넘기면 100ms 뒤 응답 probe를 실행하고, 응답하지 않은 경우에만 그 서버 연결 하나를 교체합니다. 다른 MCP 연결과 Wiki 검색은 유지됩니다.

Chat RAG 상세 trace의 MCP 서버 행에는 `connection_reused`, `wait_ms`, `discovery_ms`, `tool_ms`, `restart_count`가 표시됩니다. Airgap 상세 timing의 `route_ms`, `ripgrep_ms`, `hydrate_ms`, `rank_ms`(JSON에서는 각각 `airgap.timing_ms.route`, `ripgrep`, `hydrate`, `rank`)는 범위 선택, 후보 검색, 본문 적재, 최종 정렬 시간을 뜻합니다. 선택된 scope ID와 `candidate_count`/`documents_read`는 router가 고른 공개 범위, 검색 후보 수, 실제 읽은 문서 수이며, `recovery_scheduled`는 legacy timeout 뒤 해당 연결의 100ms recovery probe가 예약됐음을 뜻합니다. `MCP warm`은 기존 연결과 discovery cache를 재사용한 요청, `MCP cold`는 시작 또는 discovery 비용을 낸 요청, `MCP timeout`은 요청 상한 초과입니다. Admin > MCP에서는 서버별 warm/cold 상태, 최근 discovery/call 시간, 재시작 횟수와 redaction된 마지막 오류를 확인할 수 있습니다.

Semantic vector는 기본 ON입니다. `wiki.embeddingProvider` 기본값은 `local_transformers`이고, 한국어와 영문을 지원하는 내장 모델은 `intfloat/multilingual-e5-small` (384 dims)로 고정됩니다. query 입력은 `query:`, 문서 chunk 입력은 `passage:` prefix를 붙입니다. 색인은 계속 chunk 단위로 저장·검색하며, Markdown 구조로 후보 경계를 빠르게 잡은 뒤 실제 E5 tokenizer로 각 최종 passage를 검증합니다. 기본 body target은 448 content token, overlap은 최대 32 content token입니다. title·summary·tags를 합친 metadata는 body 예산을 남기기 위해 특수 토큰을 포함해 최대 64 token으로 잘릴 수 있으며, 최종 passage 전체는 모델 특수 토큰까지 포함해 512 token을 넘지 않습니다. `auto` device는 Intel을 포함한 WebGPU fp32를 먼저 시도하고 실패하면 CPU q8, CPU fp32 순서로 fallback합니다. fallback 결과는 저장 설정으로 쓰지 않고 runtime 상태로만 표시합니다.

Admin의 Semantic Vector 카드에서는 embedding을 명시적으로 미리 준비하고, projection drain/rebuild의 처리 속도, 경과 시간, ETA, 검색 가능 문서 수와 vector 대기 수를 확인할 수 있습니다. 앱 시작만으로 모델을 자동 적재하지는 않습니다. 로컬 embedding text batch는 기본 16개에서 시작하되 CPU 8개/WebGPU 32개와 16,384 token 상한 안에서 동작하고, 메모리 압력 오류가 나면 자동으로 절반씩 줄여 재시도합니다. projection은 기본 깊이 2의 bounded pipeline으로 다음 batch의 chunk 준비·embedding과 직전 LanceDB commit을 겹칩니다.

색인은 기본적으로 두 단계입니다. 먼저 BM25/n-gram/graph/head를 commit해 문서를 즉시 검색 가능하게 만들고, vector mask만 durable queue에 남겨 같은 utility process가 이어서 채웁니다. embedding text와 model/dimensions/dtype/chunk-policy fingerprint가 같은 벡터는 LanceDB cache에서 재사용합니다. Full rebuild는 새 shadow generation에 append-only로 기록한 뒤 FTS·scalar·label-list index와 head/revision/hash를 검증해 먼저 전환하고, ANN은 후속 vector 단계가 완료된 뒤 사용할 수 있습니다. ANN을 사용할 수 없어도 LanceDB BM25/exact/n-gram 검색은 계속 동작합니다. 기본 모드에서는 유효 벡터 출발점이 없으면 graph 확장을 생략합니다.

검색 trace는 `embedding_ms`, `ann_ms`, `bm25_ms`, `ngram_ms`, `seed_rrf_ms`, `graph_ms`, `final_rrf_ms`, `head_validate_ms`, `fetch_ms`를 구분합니다. 과거 설정에 남은 `rerank*` 키는 불러오기·저장 과정에서 제거되며 별도 reranker는 사용하지 않습니다.

버전 관리되는 locked 평가의 승인 하한은 Hit@5 `0.70`, nDCG@5 `0.4876322040467079`, hard-negative pair accuracy `0.50`이고, hard-negative outrank rate 상한은 `0.40`입니다. warm search p95는 `200 ms` 이하, semantic-first ranking p95는 `1 ms` 이하를 요구합니다. 언어별 Hit@5/nDCG@5 하한은 `ko-ko` `0.7666666666666667/0.5392236128228967`, `en-en` `0.90/0.7112411471351603`, `ko-en` `0.30/0.13984282650573865`, `en-ko` `0.35/0.24913457201178443`, exact `1.00/0.8436111914157038`입니다.

## Agentic runtime

관리 > 에이전트 실행 > **지식 검색(RAG) 사용**은 `agentic.rag.enabled`(기본값 `true`)로 저장됩니다. `false`이면 Agentic의 초기 통합 검색과 모든 내장 Wiki/RAG 도구(검색·목록·원문 읽기·근거 검사)를 차단합니다. 장문 RAG 전용 처리는 일반 Agentic 도구 루프로 진행하며 위임 작업에도 같은 정책이 적용됩니다. 저장 후 다음 실행과 승인 재개부터 적용되고, 이전 실행의 캐시된 RAG 근거는 다시 주입하지 않습니다. 이미 진행 중인 실행과 기존 대화 기록은 변경하지 않습니다. 일반 채팅의 `rag.enabledDefault`, 파일·Git·터미널·메모리와 일반 MCP 도구의 직접 호출은 이 설정의 영향을 받지 않습니다. 초기 검색은 기존 요청의 `ragEnabled` 조건도 충족해야 실행됩니다.

RAG가 켜져 있으면 Agentic도 새 사용자 질문마다 첫 모델 요청 전에 Chat과 같은 Wiki·읽기 전용 MCP 통합 검색을 실행합니다. `rag.docTopKDefault`와 서버별 `ragSearchEnabled`를 함께 적용하며, 여러 검색 구간을 첫 구간이나 2,200자로 잘라 버리지 않습니다. 검색 근거는 Chat과 같은 조립기로 모델의 컨텍스트 한도에 맞추고, 도구 실행 단계·승인 재개·내부 재시도에서는 같은 검색 결과를 재사용합니다. 추가 `rag_retrieve`도 같은 통합 검색을 사용합니다. `/misra`처럼 명시적으로 근거 경로를 제한한 명령은 해당 경로를 유지합니다.

많은 근거를 조사할 때는 `rag_retrieve_page`로 검색당 최대 1,000개 문서를 페이지별로 조회할 수 있습니다. `query`와 선택 항목 `topK`(기본·최대 1,000), `pageSize`(기본 20, 최대 50)를 전달하고, 다음 호출에 같은 `query`와 반환된 `pagination.nextCursor`를 `cursor`로 전달합니다. `pagination.hasMore=false`이면 마지막 페이지입니다. 검색 결과는 실행 내에서 15분간, 최근 3개 검색까지 보관하여 페이지 간 순서를 유지합니다. 만료된 커서는 `cursor` 없이 다시 검색해야 합니다. `pagination.totalResults`는 이번 검색에서 확보한 문서 수이며 전체 일치 문서 수는 아닙니다. 검색 시간 예산·MCP 서버별 포함 설정과 기존 MCP 결과 한도는 그대로 적용되며, 불완전한 검색은 `partial`과 `ragTrace`에 표시됩니다.

Agentic 실행 전에는 반드시 workspace 폴더를 선택해야 합니다. 선택된 폴더는 Private Agent의 `TERMINAL_CWD`/기본 `workdir`에 대응하며, renderer와 provider 요청은 절대 경로 대신 `workspace_id`를 사용합니다. Provider는 `metadata.agentic.enabled: true` 요청에서 `metadata.agentic.workspace_id`가 없거나 registry에 없으면 `agentic_workspace_required` 또는 `agentic_workspace_not_found`로 거부합니다.

데스크톱 Agentic 실행은 Electron main process가 소유합니다. 시작과 승인 후 재개 IPC는 동기 검증을 마치면 즉시 `accepted` 상태를 반환하고, 진행 상황은 전용 `agentic:run-event` IPC 채널로 전달합니다. 따라서 데스크톱 RAG나 tool 실행을 기다리는 동안 embedded Provider를 향한 HTTP 요청을 열어 두지 않습니다. Renderer가 reload되거나 window가 다시 만들어져도 실행은 취소되지 않으며, 실행 중 snapshot과 event sequence를 다시 읽어 놓친 진행 상황을 복원합니다.

외부 client가 Provider API로 직접 보내는 Agentic REST 요청은 계속 SSE 전용입니다. Provider는 즉시 heartbeat comment를 보낸 뒤 15초마다 반복하고 `X-Accel-Buffering: no`를 포함합니다. 모든 Agentic model 호출과 context compaction 요청은 개별 model 응답이 끝날 때까지만 upstream `stream: true` 연결을 사용합니다. Reverse proxy가 buffering이나 더 짧은 first-byte/idle timeout을 강제한다면 프록시에서도 buffering을 끄고 timeout을 heartbeat 간격보다 길게 잡아야 합니다. 일반 Chat의 `stream: false` JSON 응답 계약은 바뀌지 않습니다.

데스크톱 화면은 넓은 run canvas와 240px work inspector를 기본으로 사용합니다. 상단 `작업` 버튼은 320px 작업 히스토리를 overlay로 열기 때문에 대화 본문 폭을 줄이지 않습니다. 히스토리에서는 workspace별 실행을 검색·선택하거나 새 작업을 시작할 수 있고, 실행을 고르면 overlay가 닫히며 run header로 focus가 돌아옵니다. workspace 이름 옆 overflow menu에는 Explorer/VS Code 열기와 workspace 변경을 모았습니다.

run header는 실행 상태·현재 활동·Todo 진행률·경과 시간을 요약하고, 오른쪽 work inspector는 compact Todo와 Git branch/변경/staged 요약만 유지합니다. 완료 evidence는 Todo 행을 펼쳐 확인하고, 전체 Git 파일·diff·stage/worktree 작업은 `보기` 또는 `변경` 탭에서 수행합니다. 작은 화면에서는 work inspector가 `작업 상태` drawer로 전환되며 `Escape`와 focus 복원을 지원합니다.

Agentic 모델은 새 대화의 첫 실행 전에 선택합니다. 첫 run이 시작되면 해당 thread의 모델이 session DB와 workspace history에 고정되고, follow-up과 approval resume도 같은 모델을 사용합니다. 다른 모델이 필요하면 `새 대화`를 시작해야 하며, renderer와 IPC는 불일치 요청을 `agentic_thread_model_mismatch`로 거부합니다.

Chat과 Agentic composer는 한 요청에 최대 4개 파일을 받습니다. 이미지 원본은 PNG/JPEG/WEBP, 파일당 최대 8 MiB이며 renderer가 최대 1536px·약 700 KiB JPEG로 축소한 뒤 `data/attachments/chat/`에 content hash 이름으로 저장합니다. 텍스트·코드 파일은 파일당 최대 1 MiB이고 바이너리 여부를 검사한 뒤 `<attached_file>` block으로 prompt에 붙습니다. Chat UI는 첨부가 있는 요청에서 통합 RAG를 끄므로 첨부 해석과 Wiki/MCP 근거 검색을 한 요청에 섞지 않습니다. 이미지 입력은 선택한 upstream 모델이 image content part를 지원해야 합니다.

Agentic 상태는 workspace 폴더가 아니라 앱 data 아래 중앙 home에 저장됩니다.

```text
data/
  agentic/
    state.sqlite
    workspaces.json
    approvals.json
    memories/
      USER.md
      MEMORY.md
      workspaces/<workspace-id>/MEMORY.md
    processes/
    traces/
    cache/
```

Workspace 폴더에는 portable identity와 policy만 둡니다.

```text
<workspace>/
  .agentic/
    workspace.json
    policy.json
    .gitignore
```

기본 policy는 `readRoots: ['.']`, `writeMode: 'ask'`, `executeMode: 'ask'`이며 `.env`, `.git`, `node_modules`, `dist`, `build` 같은 경로와 workspace 밖 symlink escape를 차단합니다. File write, patch, terminal/process 실행은 기본적으로 approval 요청으로 남고, policy가 `allow`일 때만 즉시 실행됩니다.

승인이 필요한 write/patch/terminal 작업은 approval record에 `runId`, `sessionId`, `toolCallId`, `toolName`, `arguments`, `cwd`, `workspaceId`, `replayResult`를 남깁니다. Renderer는 `agentic:decide-approval`로 승인 여부만 기록하고, 승인된 작업은 `agentic:resume-run`으로 저장된 session message와 tool result를 이어 붙여 재개합니다.

Agentic Skills는 앱의 `resources/skills/bundled`, 사용자 설치 폴더, 설치된 `data/agentic/skill-packs/<pack-id>/skills`, 선택한 workspace의 `.agentic/skills`만 읽습니다. 미설치 `optional` 스킬과 호스트의 Codex/Claude/다른 앱 스킬·플러그인 캐시는 탐색하지 않습니다. `skills_list`는 한국어·영어 키워드로 검색하고, 현재 질의에 맞는 최대 8개만 초기 프롬프트에 추천합니다. `skill_view`는 본문을 필요할 때 읽으며 `offset`, `nextOffset`, `contentHash`로 긴 문서를 이어 읽습니다. Bootstrap 본문 자동 주입은 제거했습니다. 기존 `bootstrapSkillNames` 설정은 관련될 때 조회할 보조 이름으로만 사용합니다.

Admin > Skills의 명시적인 `Install Superpowers` 버튼은 `obra/Superpowers`를 앱 data에 git clone/update하는 기존 설치 기능입니다. 일반 스킬 검색·추천·조회는 네트워크 연결이나 자동 다운로드를 하지 않습니다. 설치 팩의 `.codex-plugin/plugin.json`은 로컬 `skills` 경로만 해석하며 session-start command hook은 실행하지 않습니다.

기본 Agentic은 파일·터미널·TODO·스킬 도구부터 시작하고 질의에 맞는 추가 도구를 노출합니다. 추가 기능은 `toolset_select`로 선택하며, 명시적으로 지정한 toolset의 권한 범위를 확장하지 않습니다. `agentic.context` 기본값은 `adaptiveTools: true`, `toolHistoryTokens: 16000`, `memoryMaxChars: 12000`, `projectMaxChars: 24000`입니다. `agentic.mcp.maxRevealedTools: 12`, `maxSchemaTokens: 6000`으로 검색 후 노출되는 MCP 스키마를 제한합니다. 상세 동작과 측정 한계는 [컨텍스트 정책](docs/agentic-context-policy.md)을 참고하세요.

Agentic 입력 첫 줄에는 `/plan`, `/구현`, `/debug`, `/review`, `/delegate`, `/design`, `/misra` 같은 slash command를 사용할 수 있습니다. `/design`은 작업 본문에서 명령 토큰을 제거하고, workspace 루트의 `design.md` 또는 `DESIGN.md`를 Project Design Context로 읽어 UI, frontend, renderer, CSS, visual, transcript rendering 관련 판단에만 사용합니다. 같은 디자인 키워드가 일반 요청에 들어와도 디자인 컨텍스트를 자동으로 붙입니다. `/misra`는 Private Airgap Docs MCP만 선택해 `query_docs`로 `MISRA 룰북`(`/standards/misra`)을 먼저 조회하며, 해당 서버나 library가 없으면 다른 출처로 조용히 대체하지 않고 unavailable 상태를 보고합니다.

`/문서정리 "원문.txt의 절대 경로"를 전체 내용을 담은 한국어 Wiki로 작성하고 장절별로 나눠줘`는 긴 원문을 구간별로 읽어 전체 의미를 보존한 Wiki를 작성합니다. 문장·표현·배치는 바꿀 수 있으며, 별도 LLM 호출로 원문→Wiki의 누락과 Wiki→원문의 근거 없는 추가·왜곡을 대조합니다. Wiki에는 작성한 내용만 넣고 원본 바이트·원문/Wiki 대응표·Markdown 사본은 별도 보관합니다. `/문서정리 계속`으로 저장한 구간부터 재개할 수 있습니다. 상세 검토 방식과 지원 형식은 [사용 설명서](manual.md)를 참고하세요.

Agentic MCP v1은 Admin > MCP에서 관리합니다. ZIP을 가져오거나 `Install manifest`에 JSON을 붙여넣으면 앱 data 아래 `mcp/packages/`에 관리 항목을 만들고, `agentic.mcp.servers[]` 설정을 자동으로 추가한 뒤 즉시 discovery test를 실행합니다. MCP의 전체 tool/resource/prompt capability는 Agentic registry에만 붙고, 일반 Chat에는 명시적으로 허용된 읽기 전용 데이터 검색 결과만 RAG evidence로 들어갑니다. 서버가 available이면 Agentic MCP tool은 `mcp__<serverId>__<toolName>` 형태의 provider-safe 이름으로 노출되고, resources/prompts는 `mcp_list_resources`, `mcp_read_resource`, `mcp_list_prompts`, `mcp_get_prompt` bridge tool로 접근합니다. MCP tool call은 기본 approval 대상이며, server 설정의 `autoApproveReadOnly`와 MCP tool annotation의 `readOnlyHint`가 모두 맞을 때만 자동 실행됩니다. `private-agent-airgap-mcp-0.5.28.zip`은 이 ZIP 설치 경로로 등록하며, Python 표준 라이브러리와 bundled ripgrep으로 seed 문서를 조회하는 MCP 서버로 실행됩니다.

ZIP 설치는 패키지 이름과 버전을 먼저 확인하고 최종 폴더에 바로 압축을 풉니다. ZIP 해시 계산과 파일 압축 해제는 스트리밍으로 처리하며, ZIP 파일·개별 파일·압축 해제 합계의 고정 용량 상한은 없습니다. ZIP64를 지원하고 경로·중복 항목·실제 해제 크기·CRC를 검증합니다. 항목 수 제한은 60,000개이며, 압축률 제한은 적용하지 않습니다. Windows에서 폴더 이름 변경이 잠금 때문에 실패하는 문제를 피하기 위해 `.tmp` 폴더를 만든 뒤 이름을 바꾸는 단계는 사용하지 않습니다. 같은 ZIP이나 manifest를 다시 설치하면 기존 폴더를 보존하고 새 폴더에 설치하며, 압축 해제와 패키지 검증이 끝나면 서버 설정을 전환하고 discovery test를 실행합니다. 압축 해제나 패키지 검증이 실패하면 새 폴더만 정리하고 기존 설정과 패키지를 유지합니다. 이전 설치 폴더는 자동으로 삭제하지 않습니다.

Admin > MCP의 설치된 서버 목록과 상세 화면에는 서버가 연결 시 응답한 **서버 버전**과 설치 메타데이터의 **패키지 버전**이 표시됩니다. 목록에서는 두 버전이 같으면 한 번만 표시하며, 아직 연결하지 않은 서버도 패키지 버전이 있으면 확인할 수 있습니다. 버전 정보가 없으면 `버전 미확인`으로 표시됩니다. 활성 서버의 `테스트` 또는 `상태 새로고침`으로 서버 버전을 확인할 수 있습니다.

Windows x64에서는 GitHub Release의 `PersonalArchive-0.6.20-duckduckgo-mcp-win-x64.zip`을 내려받아 **Admin > MCP > Import MCP ZIP**으로 가져오면 DuckDuckGo 웹 검색 MCP를 사용할 수 있습니다. ZIP에 CPython 3.13.14와 모든 의존성이 포함되어 있어 계정, 로그인, API 키, 시스템 Python, pip, uv, Node.js가 필요하지 않습니다. `search`는 DuckDuckGo 검색 결과를, `fetch_content`는 공개 HTTP(S) 페이지의 정리된 본문을 반환합니다. 두 도구는 읽기 전용으로 선언되며 private·loopback·link-local·cloud metadata 주소는 차단됩니다. 일반 HTTP 클라이언트를 거부하는 사이트에서는 번들된 `curl_cffi` fallback을 사용할 수 있습니다.

유지보수자는 아래 명령으로 동일한 ZIP을 재현 빌드하고, 실제 Import MCP ZIP 경로와 도구 호출까지 검증할 수 있습니다.

```powershell
npm run build:mcp:duckduckgo
npm run smoke:mcp:duckduckgo
```

Serena는 현재 릴리즈의 `PersonalArchive-<version>-serena-mcp-win-x64.zip`을 **Admin > MCP > Import MCP ZIP**으로 가져옵니다. 기존 `serena` 항목의 실행 경로가 새 패키지로 갱신됩니다. Python 런타임과 전체 Python 의존성, Node.js, TypeScript 언어 서버, Pyright를 포함하므로 JavaScript·TypeScript·Python 심볼 분석에 시스템 Python/Node/npm/uv나 실행 시 다운로드가 필요하지 않습니다. 다른 언어는 해당 언어 서버와 도구 체인이 필요합니다. 새로 설치한 Serena에서 `activate_project`로 작업 폴더를 선택하세요.

기존 ZIP은 MCP 연결 자체가 성공해도 프로젝트 초기화에서 Node/npm 또는 uv가 없어 분석에 실패할 수 있었습니다. 새 패키지는 번들된 언어 서버를 직접 실행하며, 설치 경로에 한글·공백이 있거나 설치 폴더를 옮긴 경우도 검증합니다. 빌드와 실제 MCP 심볼·참조 검색 검증 명령은 다음과 같습니다.

```powershell
npm.cmd run build:mcp:serena
npm.cmd run smoke:mcp:serena
```

패키지 구성, 설정 보존, 지원 범위는 [Serena 패키지 안내](resources/mcp/serena/README.md)를 참고하세요.

짧은 manifest는 server id를 key로 둔 아래 형태를 지원합니다.

```json
{
  "chrome-devtools": {
    "command": "npx",
    "args": ["-y", "chrome-devtools-mcp@latest"]
  }
}
```

고급 설정에서는 전체 MCP JSON을 직접 확인하거나 수정할 수 있습니다.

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
      "ragSearchEnabled": true,
      "envFromHost": ["PATH"]
    }
  ]
}
```

느리게 시작하는 서버는 `servers[].discoveryTimeoutMs`로 해당 서버만 1,000~60,000ms 범위에서 discovery 제한을 늘릴 수 있습니다. ZIP의 `mcp-package.json`에도 같은 필드를 사용할 수 있으므로, 모든 MCP 서버에 적용되는 전역 제한을 불필요하게 늘리지 않아도 됩니다.

MCP 서버의 `env`, `args`, stderr에는 secret이 섞일 수 있으므로 diagnostics와 event에는 redaction된 public 정보만 표시합니다. Provider key나 upstream token을 MCP 설정에 직접 저장하지 말고 필요한 경우 `envFromHost`로 로컬 환경 변수 이름만 전달하세요.

Agentic 출력은 main process의 sequenced `agentic:run-event`를 renderer에서 step별 transcript segment로 재구성합니다. 외부 REST client에서는 같은 runtime event가 SSE `agentic_event`로 전달됩니다. 일반 답변과 승인 카드는 중앙 `대화`, 전체 Git diff는 `변경`, reasoning·command·tool result의 시간순 기록은 `활동`에서 확인합니다. Reasoning은 `reasoning_delta`만 모아 step별 Markdown 블록으로 렌더링하고, 일반 답변은 `assistant_text`에만 표시합니다. 모델이 선택한 tool call은 `command`, 실행 로그와 반환값은 `tool_result`로 분리하며 둘 다 기본 folded 상태입니다.

## Provider API

기본 Provider 주소:

```text
http://127.0.0.1:17373
```

models/chat 인증:

```text
Authorization: Bearer <providerKey>
```

Provider key는 `data/secrets/provider_key.bin`에 암호화 저장됩니다. 개발 중 확인이 필요하면 아래 명령을 사용합니다.

```bash
npm run read:provider-key
```

지원 endpoint:

- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /v1/wiki/docs` - local loopback 전용, Authorization header를 보내면 거부
- `POST /v1/wiki/query` - local loopback 전용, Authorization header를 보내면 거부

위 경로는 기본값이며 `data/app-config.json`의 `apiPaths` 또는 Admin `API Paths`에서 바꿀 수 있습니다. Base URL은 불변 기준 URL로 저장하고, 모델 catalog 조회는 `upstreamModelCatalogPath`, chat 호출은 `upstreamChatCompletionsPath`를 붙여 사용합니다.

Chat completions 예시:

```bash
curl http://127.0.0.1:17373/v1/chat/completions \
  -H "Authorization: Bearer <providerKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-mvp-model",
    "stream": false,
    "messages": [
      { "role": "user", "content": "Wiki 내용을 근거와 함께 요약해줘" }
    ],
    "metadata": {
      "rag": { "enabled": true, "doc_top_k": 25 }
    }
  }'
```

Provider-level agentic mode는 요청 metadata에 아래 값이 있을 때만 동작합니다.

```json
{
  "metadata": {
    "agentic": { "enabled": true, "workspace_id": "<등록된 workspace ID>" }
  }
}
```

Workspace 일반 대화는 기본적으로 agentic mode를 켜지 않습니다. Agentic tool registry는 Wiki/RAG 조회 도구와 함께 approval-gated file write, patch, terminal/process, memory, session search, skills, delegation 도구를 제공합니다.

## 데이터 저장 위치

앱 데이터는 저장소 루트가 아니라 실행 파일 기준 data 폴더에 저장됩니다.

```text
dirname(process.execPath)/data
```

portable 실행에서는 `PORTABLE_EXECUTABLE_DIR` 아래의 `data/`를 사용합니다.

| 항목 | 위치 |
| --- | --- |
| 설정 | `data/app-config.json` |
| Provider key | `data/secrets/provider_key.bin` |
| upstream token | `data/secrets/openwebui_token_<profile>.bin` |
| local master key | `data/secrets/local_secret_key.bin` |
| 채팅 history | `data/llm_wiki.sqlite` |
| Agentic session DB | `data/agentic/state.sqlite` |
| Agentic approvals/processes | `data/agentic/approvals.json`, `data/agentic/processes/` |
| Agentic skill packs | `data/agentic/skill-packs/` |
| 관리형 MCP packages | `data/mcp/packages/` |
| Chat/Agentic 이미지 첨부 | `data/attachments/chat/` |
| 로그 | `data/logs/app.log` |
| 부트스트랩 오류 로그 | `data/logs/bootstrap-error.log` |
| Renderer 진단 로그 | `data/logs/renderer-diagnostics.log` |
| Wiki DB | `data/llm_wiki.sqlite` |
| Wiki assets | `data/wiki_assets/` |
| LanceDB vector store | `data/lancedb/wiki_vectors/` |
| Transformers model cache | `data/models/transformers/` |
| RAG 평가 결과 | `output/rag_eval/` |

upstream token과 provider key는 config JSON에 저장하지 않고 local AES-GCM secret file로 저장합니다.

## 프로젝트 구조

```text
.
├─ main.ts                         # Electron main process bootstrap
├─ preload.ts                      # 안전한 renderer bridge(window.appApi)
├─ renderer/
│  ├─ app.ts                       # feature 조립과 bootstrap
│  ├─ state.ts                     # renderer 상태 생성
│  ├─ features/                    # chat, knowledge, agentic, admin, shell
│  ├─ shared/                      # 공용 모델·작업·첨부·편집기·표시 유틸
│  ├─ chat-markdown-viewer.tsx     # 채팅 Markdown viewer 원본
│  ├─ index.html
│  ├─ styles.css
│  ├─ styles-v3/                    # 화면별 renderer stylesheet (Knowledge 전용/반응형은 60-knowledge.css)
│  └─ assets/
├─ src/
│  ├─ providerServer.ts            # OpenAI 호환 Provider와 Wiki REST API
│  ├─ ipc.ts                       # renderer-main IPC 계약과 worker job orchestration
│  ├─ config.ts                    # runtime config 기본값, merge, validation
│  ├─ apiPaths.ts                  # Provider/upstream endpoint path 기본값과 검증
│  ├─ secretStore.ts               # provider key와 upstream token 암호화 저장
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
│  └─ workers/                     # RAG/import/search projection/MCP/embedding entrypoints
├─ resources/
│  ├─ prompts/                     # runtime prompt templates
│  ├─ mcp/                         # packageable MCP runtime resources
│  ├─ models/transformers/         # bundled E5 embedding model
│  ├─ skills/                      # bundled/optional Agentic skills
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

Renderer 번들:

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

전체 smoke:

```bash
npm run smoke:all
```

자주 쓰는 개별 smoke:

```bash
npm run smoke:config
npm run smoke:provider:validate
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
npm run smoke:wiki-rest-api
npm run smoke:agentic-rendering
npm run smoke:agentic-workspace-ui
npm run smoke:agentic-session-db
npm run smoke:agentic-runtime-loop
npm run smoke:agentic-file-tools
npm run smoke:agentic-recovery-repeat
npm run smoke:agentic-tool-validation
npm run smoke:agentic-loop
npm run smoke:rag-eval-suite
npm run smoke:admin-diagnostics-ui
npm run smoke:chat-attachments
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
npm run smoke:graceful-gpu-shutdown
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
- Provider key와 upstream token은 commit하지 않습니다.
- token은 `app-config.json`에 저장하지 않습니다.
- Wiki REST API는 loopback 전용입니다.
- Wiki REST API payload에서 token, api key, baseUrl, headers 같은 runtime 연결 값은 거부합니다.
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

Admin에서 Base URL, token, token 저장 상태를 확인합니다. Base URL에는 endpoint를 제외한 서버 기준 URL을 입력하고, `API Paths`의 upstream models/chat 경로가 실제 서버 규약과 맞는지 확인합니다.

### 답변이 mock처럼 보입니다

upstream Base URL이나 기본 모델이 비어 있거나 호출에 실패했을 수 있습니다. Admin의 runtime status와 `data/logs/app.log`를 확인합니다.

### Wiki 검색 결과가 부족합니다

먼저 Wiki page가 `active`이고 freshness가 `current`인지 확인한 다음 `npm run smoke:wiki-query`를 실행합니다. semantic vector는 기본 ON이므로 bundled multilingual E5 모델 파일, LanceDB index 상태, vector repair/full rebuild 상태도 확인합니다.

### Semantic vector가 동작하지 않습니다

`wiki.embeddingProvider` 기본값은 `local_transformers`입니다. Bundled multilingual E5 모델 파일, LanceDB native module, search projection queue/reindex 이유, active generation과 WebGPU fallback 상태를 Admin에서 확인하세요. 전체 재구축이 필요하다고 표시되면 증분 복구가 아니라 `전체 재색인`을 실행하세요. 기본 균형 모드는 UI 응답성을 우선하고 처리량 모드는 GPU·디스크 사용량을 높입니다. 작업은 별도 utility process에서 실행되며 중단된 shadow generation은 SQLite checkpoint에서 재개됩니다. 완료 전 검색은 마지막으로 검증된 active LanceDB generation을 계속 사용합니다.

### 검색 순서 품질을 확인하고 싶습니다

먼저 ANN 상태와 current Wiki의 색인 완료 여부를 확인하고 `npm run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20`을 실행하세요. 상세 trace의 `search_graph_ms`, `search_ranking_ms`, `search_head_validate_ms`, `search_fetch_ms`로 관계 확장, 후보 선택, revision 검증, LanceDB chunk fetch 중 어느 단계가 느린지 구분할 수 있습니다. `search_selection_ms`는 최신성 검증 뒤 벡터·BM25 몫을 결정하는 시간입니다.

### 가져온 자료가 채팅 근거로 바로 쓰이지 않습니다

가져온 자료와 작성 중 초안은 아직 검색 대상이 아닙니다. 같은 Wiki 편집기에서 내용을 확인하고 저장한 뒤 질문하세요. 이전 버전의 raw 문서는 출처 확인·백업 호환용으로 보존되며 별도 관리·승격 메뉴는 제공하지 않습니다.

### 채팅 화면과 자료 범위

Chat의 **내 지식 사용**을 켜면 저장된 지식과 허용된 검색 도구에서 근거를 찾습니다. 끄면 이전 대화 내용을 사용하되 새 지식 검색은 수행하지 않습니다. 이미지·텍스트 파일을 첨부한 질문은 **첨부 자료로 답변**으로 표시되며, 해당 질문에서는 지식 검색을 사용하지 않습니다.

검색 자료 수와 실시간 응답 표시는 **대화 설정 → 고급 설정**에 있습니다. ‘표준/넓게/좁게’는 검색에서 참고할 자료 수를 바꾸며 모델의 사고 수준이나 답변 길이를 변경하지 않습니다. 설정은 다음 질문부터 적용되고 새 대화에서도 이어서 사용합니다. 검색 진단 정보는 답변 본문 대신 **출처 → 검색 진단 정보**에서 확인할 수 있습니다.

자세한 [채팅 기능 재검토와 화면 설계](docs/design/chat-redesign/README.md), 검증: `npm run smoke:chat-request-policy`, `npm run smoke:chat-focus-canvas`, `npm run smoke:chat-attachment-paste-ui`.


로컬 Agentic의 언어 버전·검사 범위·검색 부분 결과 처리 기준: [docs/agentic-local-verification.md](docs/agentic-local-verification.md).

Qwen 3.5/3.8 Agentic은 native 도구 호출을 우선하며, 서버별 thinking 옵션은 `upstream.modelOverrides[실제 모델 ID].qwen`에서 지정합니다. Qwen 공통 sampling 기본값을 강제하지 않습니다. `agentic.runtime`에는 부모·자식 공유 도구 호출 한도와 위임 깊이를 설정할 수 있습니다. 설정 예시와 실제 모델 평가 방법은 [Agentic Qwen 런타임](docs/agentic-qwen-runtime.md)을 참고하세요.

SSE의 본문·reasoning 텍스트는 모델 종류와 관계없이 기본적으로 수신한 delta를 그대로 이어 붙입니다. 누적된 전체 텍스트를 매번 보내는 서버에만 `upstream.modelOverrides[실제 모델 ID].streamTextMode`를 `"cumulative"`로 지정하세요. 기본값은 `"delta"`이며 이 설정은 클라이언트 조립에만 적용되어 서버 요청 본문에는 전송되지 않습니다. `function.arguments`는 두 모드 모두 delta로 조립합니다. 단일 답변은 완료 신호 뒤 usage 또는 `[DONE]`을 최대 250ms 기다립니다. 다중 답변과 미완성 이벤트·도구 인자는 별도 완료 검사를 유지합니다. 정상 EOF와 `[DONE]`에서도 미완성 도구 호출·이벤트를 검증하며, 명시적인 `finish_reason: "length"`는 도구 실행 없이 기존 잘림 복구로 처리합니다.
