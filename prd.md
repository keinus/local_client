# 개인 기록 (Private Archive) PRD

이 문서는 개인 기록의 제품 요구사항 문서다. 기술 구현 상세는 [기술 사양](./spec.md), RAG 세부 구현은 [RAG 설계 문서](./rag.md), 사용법은 [사용자 매뉴얼](./manual.md)을 기준으로 한다.

- 제품명: `개인 기록`
- 영문 보조명: `Private Archive`
- 코드 패키지: `personal-archive-desktop`
- 패키징 이름: `PrivateArchive`
- 현재 버전: `0.7.0`
- 문서 기준일: `2026-10-17`
- 제품 문장: 내 자료를 내 컴퓨터에 두고, 내가 검토한 근거만 답변에 쓰는 개인 지식 아카이브

## 1. 제품 비전

개인 기록은 사용자가 자기 자료를 온전히 소유하고, 정리하고, 근거를 남기며 질문할 수 있는 로컬 지식 작업 공간이다. 사용자는 자료를 외부 서비스에 맡기지 않고도 개인 archive를 만들고, 검토된 문서만 답변 근거로 사용하며, 필요한 경우 Agentic 작업을 통해 파일과 프로젝트를 다룰 수 있어야 한다.

이 제품은 “AI가 모든 자료를 대신 기억한다”는 약속보다 “사용자가 어떤 자료를 근거로 삼는지 끝까지 볼 수 있다”는 신뢰를 우선한다.

## 2. 문제 정의

### 2.1 사용자 문제

개인과 소규모 팀은 문서, 회의록, 코드, 리서치 노트, 운영 기록을 여러 폴더와 서비스에 흩어 둔다. LLM을 붙이면 답변은 빨라지지만 다음 문제가 남는다.

- 원본 자료가 어디로 전송되는지 불안하다.
- LLM이 어떤 문서를 근거로 답했는지 확인하기 어렵다.
- 미검토 원본과 정리된 지식이 섞여 답변 신뢰도가 떨어진다.
- 로컬 문서 검색, materialize, 질문, 실행 작업이 서로 다른 도구에 흩어진다.
- 긴 작업을 AI에게 맡길 때 파일 변경과 command 실행을 통제하기 어렵다.

### 2.2 시장/제품 기회

RAG 제품은 많지만, 상당수는 서버형 지식베이스, 팀 SaaS, 검색 API, 챗봇 embed에 초점이 있다. 개인 기록은 개인 데스크톱, 로컬 데이터 소유, 검토된 Wiki 근거, citation trace, workspace Agentic 실행을 한 제품 경험으로 묶는다.

## 3. 목표와 비목표

### 3.1 목표

- 로컬 데스크톱에서 개인 자료 archive를 만들 수 있다.
- 사용자가 관리하는 Wiki·초안과 내부 입력 스냅샷을 명확히 구분한다.
- Chat 답변은 Wiki 근거와 citation trace를 남긴다.
- upstream 모델 서버는 교체 가능해야 한다.
- 한국어·영문 semantic vector는 bundled E5 로컬 모델을 기본으로 사용한다.
- Agentic 작업은 workspace policy와 approval gate를 통해 통제한다.
- 주요 동작은 smoke script로 반복 검증할 수 있어야 한다.
- README, PRD, spec이 같은 제품 방향과 용어를 사용해야 한다.

### 3.2 비목표

- 멀티테넌트 SaaS 서비스
- 조직 단위 권한/RBAC
- 원격 동기화 기반 클라우드 노트 서비스
- 입력 스냅샷이나 구버전 raw 문서를 직접 답변 근거로 쓰는 자동 RAG
- 외부 공개 Embeddings API 제공
- 승인 없는 임의 파일 수정과 shell 실행
- 모든 LLM provider별 고유 기능을 완전 지원

## 4. 대상 사용자

| 사용자 | 상황 | 핵심 니즈 |
| --- | --- | --- |
| 개인 연구자 | 논문, 메모, 웹 clipping, 실험 기록을 모음 | 내 자료를 근거로 요약하고 citation 확인 |
| 개발자 | 코드베이스, 설계 문서, release note를 다룸 | 로컬 프로젝트 이해, 파일 작업, terminal 검증 |
| 보안/운영 담당자 | 로그, 정책 문서, 장애 기록, 절차서를 관리 | 근거가 남는 질의와 반복 가능한 점검 |
| 지식 노동자 | 보고서, 회의록, 고객 자료를 정리 | 원본과 검토 지식을 분리한 개인 archive |
| AI power user | 로컬/사내 모델 서버를 직접 운영 | OpenAI-compatible upstream과 local-first 저장 |

## 5. 포지셔닝

개인 기록은 다음 문장으로 설명한다.

> 내 컴퓨터 안에 두는 개인 지식 아카이브. 원본은 보관하고, 검토한 Wiki만 근거로 답한다.

제품 톤:

- 조용하고 신뢰감 있는 데스크톱 도구
- “AI 마법”보다 “근거, 소유, 통제”를 강조
- 전문가용이지만 첫 사용자는 빠르게 시작 가능
- 로컬과 개인 archive의 감각을 UI/문서/패키징에서 일관되게 표현

## 6. 핵심 사용자 여정

### 6.1 첫 실행과 모델 연결

1. 사용자가 앱을 실행한다.
2. Admin에서 upstream Base URL과 token을 입력한다.
3. 모델 동기화를 실행한다.
4. 기본 모델을 선택한다.
5. runtime status에서 연결 성공 여부를 확인한다.

성공 기준:

- 사용자는 endpoint path를 몰라도 기본 OpenAI-compatible 서버를 연결할 수 있다.
- 연결 실패 시 token, Base URL, model catalog path 문제를 구분할 수 있다.

### 6.2 Wiki 작성과 자료 가져오기

1. 사용자가 Knowledge에서 새 Wiki를 열어 직접 작성하거나 파일·Word 붙여넣기·URL을 가져온다.
2. 가져온 내용과 이미지·첨부를 같은 Wiki 편집기에서 확인하고 수정한다.
3. 필요하면 정리하기로 Wiki 초안을 만들고 검수 결과를 확인한다.
4. 초안을 저장하면 Wiki가 검색과 답변의 근거가 된다.
5. 작성 중 상태는 재개할 수 있고 KB ZIP으로 문서·원문 스냅샷·첨부를 백업한다.

성공 기준:

- Source 관리·보관 방식 선택·승격 단계가 없다.
- 원문 스냅샷과 위치·해시는 내부 검수·복구·출처 확인에 사용한다.
- 이전 버전의 raw 문서와 연결 정보는 읽기·백업·복원 호환성을 유지한다.
- 직접 편집한 Wiki와 저장 전 초안이 재생성·재시작으로 조용히 유실되지 않는다.

### 6.3 근거 기반 질문

1. 사용자가 Chat에서 질문한다.
2. 필요하면 이미지나 텍스트·코드 파일을 최대 4개 첨부한다.
3. 첨부가 없으면 Wiki RAG가 `active`이면서 freshness가 `current`인 Wiki page와 허용된 읽기 전용 MCP 근거를 검색한다.
4. 답변이 citation과 함께 표시된다.
5. 사용자는 citation modal과 RAG trace를 확인한다.
6. thread history와 첨부 metadata가 저장된다.

성공 기준:

- 사용자는 답변의 근거 문서를 확인할 수 있다.
- 검색 결과가 부족하면 Knowledge 정리 또는 vector 상태를 확인할 수 있다.

### 6.4 Agentic 작업 위임

1. 사용자가 Agentic 화면에서 workspace를 선택한다.
2. 새 대화에서 모델을 고르고, 필요하면 파일을 첨부하거나 turn-scoped slash command를 선택한다.
3. 첫 실행이 시작되면 모델이 해당 Agentic thread에 고정된다.
4. Agentic runtime이 필요한 파일 읽기, 검색, terminal command를 계획한다.
5. 설정된 MCP server가 있으면 tools/resources/prompts를 Agentic 도구로 사용할 수 있다.
6. write/patch/terminal/MCP mutating 작업은 approval을 요청한다.
7. 사용자가 승인하면 같은 thread·model로 작업이 resume된다.
8. 결과와 todo evidence가 session에 남는다.

성공 기준:

- 승인 대기와 완료 상태가 명확히 구분된다.
- 파일 변경 작업은 실제 산출물 검증 후 완료된다.
- 긴 작업은 todo/evidence 흐름으로 추적된다.

## 7. 기능 요구사항

### 7.1 브랜드와 문서

| ID | 요구사항 | 우선순위 |
| --- | --- | --- |
| PRD-BRAND-001 | 제품 표기는 `개인 기록`, 영문 보조명은 `Private Archive`를 사용한다. | P0 |
| PRD-BRAND-002 | README 첫 화면은 제품 가치, 소유감, 근거 기반 답변을 즉시 설명해야 한다. | P0 |
| PRD-BRAND-003 | README에는 제품 정체성을 보여주는 hero image를 포함한다. | P0 |
| PRD-BRAND-004 | README, PRD, spec은 서로 링크되어야 한다. | P0 |
| PRD-BRAND-005 | 기존 코드 패키지명과 제품 브랜딩의 차이를 문서에 명시한다. | P1 |

### 7.2 Knowledge archive

| ID | 요구사항 | 우선순위 |
| --- | --- | --- |
| PRD-KB-001 | 사용자는 하나의 Wiki 편집기에서 문서를 작성·수정하고 자료를 가져올 수 있어야 한다. | P0 |
| PRD-KB-002 | 입력 스냅샷·작성 중 초안·구버전 raw 문서는 기본 Chat RAG corpus에서 제외되어야 한다. | P0 |
| PRD-KB-003 | 신규 가져오기는 raw 문서 생성 없이 입력 스냅샷을 준비하고 Wiki로 저장되어야 한다. | P0 |
| PRD-KB-004 | 같은 편집기에서 LLM 정리와 검수를 실행하고 Wiki 초안을 저장할 수 있어야 한다. | P0 |
| PRD-KB-005 | 긴 문서는 제한된 입력 단위로 분석·작성·검수하고 중단 후 재개할 수 있어야 한다. | P1 |
| PRD-KB-006 | Wiki는 폴더·태그·문서 정보를 관리하고 원문 스냅샷·출처·근거 연결을 내부적으로 보존해야 한다. | P0 |
| PRD-KB-007 | Markdown folder import와 Wiki Markdown export를 지원해야 한다. | P0 |
| PRD-KB-008 | KB ZIP export/import로 archive를 백업하고 복원할 수 있어야 한다. | P0 |
| PRD-KB-009 | 구버전 raw 문서·source link·revision/hash와 작성 중 세션은 복원·재개 시 호환성을 유지해야 한다. | P0 |
| PRD-KB-010 | 구버전 출처 연결이 있는 Wiki는 마지막 반영 revision/hash 기준의 freshness와 충돌 정보를 보존해야 한다. | P0 |
| PRD-KB-011 | 자료 가져오기·LLM 정리·검수·저장은 같은 Wiki 편집기에서 이어서 실행할 수 있어야 한다. | P0 |
| PRD-KB-012 | Wiki 정리는 현재 초안·입력 스냅샷·schema를 사용하며 기존 변경안은 검토·적용 호환성을 유지해야 한다. | P0 |
| PRD-KB-013 | change set은 문서별 diff 검토, 적용, 거부를 지원하고 base revision 충돌 시 원자적으로 적용을 중단해야 한다. | P0 |
| PRD-KB-014 | change set 적용 시 Wiki 본문, claim, evidence, source link revision/hash와 vector revision을 일관되게 갱신해야 한다. | P0 |
| PRD-KB-015 | 사용자는 Wiki를 직접 편집하거나 AI 변경안을 만들 수 있고, 마지막 human/AI provenance가 현재 레코드에 보존되어야 한다. | P0 |
| PRD-KB-016 | 사용자는 폴더·문서 혼합 탐색기에서 Wiki를 한 번 클릭해 열고, 탐색기를 접거나 220~420px 범위에서 조절할 수 있어야 한다. | P1 |
| PRD-KB-017 | schema/lint는 stale claim, evidence 누락, orphan page, 끊어진 source link와 schema 위반을 finding으로 보고해야 한다. | P1 |
| PRD-KB-018 | Wiki는 `llm_managed`, `human_curated`, `hybrid` 관리 방식을 제공하고 현재 revision metadata에 origin과 변경 요약을 남겨야 한다. | P1 |
| PRD-KB-019 | assistant 답변은 자동 저장하지 않고, 사용자가 명시적으로 선택할 때만 편집 가능한 Wiki draft와 인용 출처 검토를 거쳐 저장해야 한다. | P1 |
| PRD-KB-020 | Wiki는 넓은 리더를 기본으로 제공하고, 구버전 원문 링크는 별도 관리 기능 없이 읽기 전용으로 확인할 수 있어야 한다. | P0 |

### 7.3 Chat and RAG

| ID | 요구사항 | 우선순위 |
| --- | --- | --- |
| PRD-RAG-001 | Chat은 Wiki RAG on/off와 Top-K 조정을 제공해야 한다. | P0 |
| PRD-RAG-002 | 기본 RAG corpus는 `active`이면서 freshness가 `current`인 Wiki page여야 한다. | P0 |
| PRD-RAG-003 | 답변에는 `[D#]` citation을 표시할 수 있어야 한다. | P0 |
| PRD-RAG-004 | 사용자는 citation modal에서 근거 문서를 확인할 수 있어야 한다. | P0 |
| PRD-RAG-005 | RAG trace는 검색, 포함, 생략, budget 정보를 제공해야 한다. | P1 |
| PRD-RAG-006 | ANN 또는 embedding이 실패해도 LanceDB BM25/exact/n-gram으로 복구해야 한다. 기본 모드에서는 벡터 출발점이 없는 graph 확장을 하지 않는다. | P0 |
| PRD-RAG-007 | 기본 검색은 current revision을 검증한 벡터 20개 순서를 유지하고 중복 없는 BM25 최대 2개·직접 링크 1단계 그래프 최대 3개를 추가해야 한다. `weighted_rrf`는 비교용이며 검색 중 SQLite hydrate를 수행하지 않아야 한다. | P0 |
| PRD-RAG-008 | 일반 Chat RAG는 문서 수와 모델 입력 토큰 한도로 검색 순위를 보존하고 경계 근거 발췌·하위 근거 제외를 수행해야 한다. 고정 문자/byte 상한으로 재축소하지 않으며 필수 입력 초과는 오류로 알려야 한다. | P0 |
| PRD-RAG-009 | 기본 검색과 RAG는 freshness가 `current`인 Wiki만 사용하고 `needs_refresh` 또는 충돌 page는 검토·적용 전까지 후보에서 제외해야 한다. | P0 |
| PRD-RAG-010 | Chat RAG는 명시적으로 자동 승인된 read-only 데이터 MCP 검색 결과를 기존 citation/budget 경로에 포함하고 MCP 실패 시 Wiki-only로 계속해야 한다. | P0 |
| PRD-RAG-011 | Chat과 Agentic은 최대 4개의 image/text attachment를 받아야 하며, 크기·MIME·binary 여부를 renderer와 main 경계에서 제한해야 한다. | P1 |
| PRD-RAG-012 | Chat UI는 attachment가 있는 요청에서 통합 RAG를 비활성화해 첨부 해석과 archive 검색을 암묵적으로 혼합하지 않아야 한다. | P1 |
| PRD-RAG-013 | Chat과 Agentic은 현재 렌더링된 대화 안에서 일치 결과를 이동하는 conversation find를 제공해야 한다. | P1 |
| PRD-RAG-014 | 문서 projection은 lexical/graph/head를 vector보다 먼저 확정해 embedding 지연 중에도 검색 가능해야 하며, vector 작업은 durable queue에서 재개할 수 있어야 한다. | P0 |
| PRD-RAG-015 | Chat·Agentic·Knowledge RAG 검색은 공통 `prepareRag()`에서 Wiki/MCP 병렬 검색, 1,900ms 대기 예산, 출처별 몫과 부분 결과 진단을 공유해야 한다. | P0 |

### 7.4 Provider gateway

| ID | 요구사항 | 우선순위 |
| --- | --- | --- |
| PRD-PROVIDER-001 | Provider는 OpenAI-compatible `/v1/models`를 제공해야 한다. | P0 |
| PRD-PROVIDER-002 | Provider는 OpenAI-compatible `/v1/chat/completions`를 제공해야 한다. | P0 |
| PRD-PROVIDER-003 | Provider key 기반 인증을 적용해야 한다. | P0 |
| PRD-PROVIDER-004 | upstream Base URL과 API path는 Admin에서 조정 가능해야 한다. | P0 |
| PRD-PROVIDER-005 | stream과 non-stream 응답을 모두 지원해야 한다. | P0 |
| PRD-PROVIDER-006 | upstream timeout과 bad response를 구조화된 오류로 반환해야 한다. | P0 |
| PRD-PROVIDER-007 | Wiki REST API는 loopback 전용이어야 한다. | P0 |

### 7.5 Agentic workspace

Agentic session, memory, approval, process 상태는 앱의 `data/agentic` home에 저장한다. 각 workspace의 실행 경계는 `.agentic/policy.json`으로 제한하며 write/patch/terminal/process 도구는 approval-gated로 실행한다.

| ID | 요구사항 | 우선순위 |
| --- | --- | --- |
| PRD-AGENT-001 | Agentic 실행 전 workspace 폴더를 선택해야 한다. | P0 |
| PRD-AGENT-002 | Provider 요청은 절대 경로 대신 `metadata.agentic.workspace_id`를 사용해야 하며, 누락되거나 registry에 없는 ID는 거부해야 한다. | P0 |
| PRD-AGENT-003 | workspace policy는 read/write/execute 범위를 제한해야 한다. | P0 |
| PRD-AGENT-004 | write/patch/terminal/process 실행은 approval gate를 거쳐야 한다. | P0 |
| PRD-AGENT-005 | 승인 후 resume run으로 작업을 이어갈 수 있어야 한다. | P0 |
| PRD-AGENT-006 | Agentic transcript는 reasoning, command, tool result를 구분해 보여야 한다. | P0 |
| PRD-AGENT-007 | 파일 산출물 작업은 완료 전 실제 변경 여부를 검증해야 한다. | P0 |
| PRD-AGENT-008 | broad task는 todo/evidence 기반으로 진행 상태를 보여야 한다. | P1 |
| PRD-AGENT-009 | Agentic은 Admin에서 등록한 stdio MCP server의 tools/resources/prompts를 사용할 수 있어야 한다. | P1 |
| PRD-AGENT-010 | MCP mutating 또는 read-only 여부가 불확실한 tool은 approval replay 경로를 통과해야 한다. | P0 |
| PRD-AGENT-011 | Agentic은 Admin에서 Superpowers를 skill pack으로 설치하고 `using-superpowers`를 bootstrap skill로 사용할 수 있어야 하며, plugin command hook은 자동 실행하지 않아야 한다. | P1 |
| PRD-AGENT-012 | Agentic은 `/plan`, `/구현`, `/design` 같은 slash command를 turn-scoped workflow 지시로 해석하고, `/design` 또는 디자인 관련 요청에는 `design.md`/`DESIGN.md`를 Project Design Context로 사용해야 한다. | P1 |
| PRD-AGENT-013 | 새 Agentic thread는 첫 실행 전 모델을 선택할 수 있고, 첫 실행 이후 follow-up·approval resume을 포함해 같은 모델을 강제해야 한다. | P0 |
| PRD-AGENT-014 | Agentic workspace는 Explorer와 VS Code로 열 수 있어야 하며, 실행 중에는 workspace 전환을 차단해야 한다. | P1 |
| PRD-AGENT-015 | `/misra`는 지정된 Airgap Docs MCP와 `/standards/misra` library로 route를 제한하고 unavailable 상태를 명시해야 한다. | P1 |
| PRD-AGENT-016 | MCP 연결은 앱 소유 utility process에서 재사용하고 요청 취소는 해당 scope만 닫아야 한다. | P0 |
| PRD-AGENT-017 | 데스크톱 실행은 분리된 start/resume IPC와 run 상태를 사용하고, HTTP 스트림 연결에 실행 수명을 묶지 않아야 한다. | P0 |
| PRD-AGENT-018 | SSH Linux workspace에서 파일·검색·foreground terminal·Git을 지원하고 연결 신뢰 확인과 재연결을 제공해야 한다. 원격 delegation·execute_code·artifact preview·worktree/PR 생성은 v1 범위 밖이다. | P1 |

### 7.6 Admin

| ID | 요구사항 | 우선순위 |
| --- | --- | --- |
| PRD-ADMIN-001 | upstream Base URL, token, 기본 모델을 설정할 수 있어야 한다. | P0 |
| PRD-ADMIN-002 | model catalog sync와 model profile 확인을 제공해야 한다. | P0 |
| PRD-ADMIN-003 | 모델별 컨텍스트 윈도우, 통합 근거 Top-K, 벡터/BM25/graph 몫과 MCP 근거 포함 여부를 조정할 수 있어야 한다. | P1 |
| PRD-ADMIN-004 | semantic vector 상태와 vector repair/rebuild 기능을 제공해야 한다. | P0 |
| PRD-ADMIN-005 | 검색 순위 선택, revision head 검증과 matched-chunk 조회 시간을 구분해 확인할 수 있어야 한다. | P1 |
| PRD-ADMIN-006 | Agentic tool policy와 process 상태를 확인할 수 있어야 한다. | P1 |
| PRD-ADMIN-007 | runtime status와 logging level을 확인/조정할 수 있어야 한다. | P1 |
| PRD-ADMIN-008 | Agentic MCP JSON 설정, server status, reload/test 기능을 제공해야 한다. | P1 |
| PRD-ADMIN-009 | MCP 상태는 warm/cold, discovery/call 시간, restart 횟수와 redaction된 오류를 제공해야 한다. | P1 |
| PRD-ADMIN-010 | Wiki write는 기본 `after_commit` vector drain을 예약하고, Admin은 queue 진행률·repair·manual drain·full rebuild를 제공해야 한다. | P0 |
| PRD-ADMIN-011 | 모델이 지원하는 추론 강도·추론 예산·합산 출력 예산을 검증하고 모델별로 저장하며, 저장 전 설정 초안을 화면 전환과 상태 갱신 중 보존해야 한다. | P0 |

### 7.7 Packaging and release

| ID | 요구사항 | 우선순위 |
| --- | --- | --- |
| PRD-REL-001 | Windows full zip release를 생성할 수 있어야 한다. | P0 |
| PRD-REL-002 | app.asar-only release asset을 생성할 수 있어야 한다. | P0 |
| PRD-REL-003 | release asset은 단일 `app.asar` entry 여부를 검증해야 한다. | P0 |
| PRD-REL-004 | 실제 앱 이름과 artifact name은 개인 기록/PrivateArchive 브랜딩을 따라야 한다. | P0 |

## 8. 비기능 요구사항

### 8.1 Privacy and data ownership

- 사용자 archive 데이터는 로컬 data root에 저장한다.
- provider key와 upstream token은 config JSON에 저장하지 않는다.
- Wiki REST API는 loopback 전용이어야 한다.
- 원문 스냅샷과 구버전 raw 문서는 출처 확인용으로 보존하며, 저장된 Wiki를 답변 근거로 사용한다.

### 8.2 Security

- Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`를 유지한다.
- renderer는 preload bridge만 사용한다.
- Agentic 도구는 workspace policy와 approval gate를 통과해야 한다.
- `.env`, `.git`, `node_modules`, `dist`, `build` 등 위험 경로와 workspace 밖 symlink escape를 차단한다.

### 8.3 Reliability

- semantic vector, upstream stream, Agentic tool call 실패는 구조화된 오류 또는 fallback으로 처리한다.
- 앱 시작 실패는 bootstrap error log에 남긴다.
- 긴 Chat RAG는 모델 입력 토큰 한도를 검사한다. 비-RAG byte fitting과 Agentic 세션 압축·1 MiB 전송 상한은 각각의 경로에서 적용한다.
- MCP, embedding, automatic search projection drain은 앱 소유 utility process에서 격리하고 비정상 종료 후 다음 요청에서 재생성한다.
- 앱 종료는 Provider, IPC job, MCP/search projection/embedding process, LanceDB와 SQLite를 순서대로 정리하고 진행 상태를 renderer에 표시한다.
- smoke script로 주요 회귀를 재현할 수 있어야 한다.

### 8.4 Performance

- RAG 검색은 공통 비동기 함수에서 Wiki/MCP를 병렬 실행한다. 현재 호출 경로는 별도 worker dispatch가 아니며 동기 JS·native I/O를 포함한 UI 응답 시간은 별도 측정한다.
- automatic search projection drain은 utility process에서 수행하고, 명시적 projection drain/rebuild와 import는 취소 가능한 job 흐름을 따른다.
- embedding은 장치·token 상한 안에서 동적 batch 축소를 지원하고, projection은 bounded pipeline과 fingerprint 기반 embedding cache를 사용해야 한다.
- MCP server connection과 discovery cache는 Chat RAG, Agentic, approval replay, Admin 사이에서 재사용한다.
- channel별 후보 상한을 적용하고 head 검증 후 벡터/BM25/graph 몫을 선택하여 matched chunk를 조회한다.
- locked 검색 평가는 Hit@5 `>= 0.70`, nDCG@5 `>= 0.4876322040467079`, hard-negative pair accuracy `>= 0.50`, hard-negative outrank rate `<= 0.40`을 만족해야 한다.
- locked latency는 warm search p95 `<= 200 ms`, semantic-first ranking p95 `<= 1 ms`를 만족해야 한다.
- 언어 slice Hit@5/nDCG@5 하한은 `ko-ko` `0.7666666666666667/0.5392236128228967`, `en-en` `0.90/0.7112411471351603`, `ko-en` `0.30/0.13984282650573865`, `en-ko` `0.35/0.24913457201178443`, exact `1.00/0.8436111914157038`이다.
- context budget은 모델 context window를 따르며, 수신 body·비-RAG·Agentic 전송의 byte 제한은 구분한다.

### 8.5 Maintainability

- 생성 산출물인 `build/`, `dist/`, `output/`은 소스 변경 대상이 아니다.
- renderer markdown viewer는 `renderer/chat-markdown-viewer.tsx`를 수정해야 한다.
- 새 검증은 `scripts/smoke-<area>.ts` 형식으로 추가한다.
- smoke 실패는 `SMOKE FAIL:` 메시지와 비정상 종료 코드로 표현한다.

## 9. UX 요구사항

### 9.1 첫 화면 문서 경험

README는 다음 순서로 읽혀야 한다.

1. 제품명과 한 줄 가치 제안
2. hero image
3. 제품 철학과 핵심 경험
4. 빠른 시작
5. 화면별 기능
6. 지식 모델과 기술 구조
7. 개발/검증/보안

### 9.2 앱 화면 경험

- Chat은 질문과 근거 확인을 빠르게 수행하는 공간이어야 한다.
- Chat/Agentic의 첨부와 대화 내 찾기는 keyboard와 pointer 양쪽에서 접근 가능해야 한다.
- Knowledge는 저장된 Wiki와 작성 중 초안을 구분하고 공통 편집기에서 가져오기·AI 정리·검수·저장을 제공해야 한다.
- Agentic은 thread model, 작업 실행 상태, TODO evidence와 approval 대기를 혼동 없이 보여야 한다.
- Admin은 연결, 모델, vector, policy 문제를 진단하기 쉬워야 한다.

### 9.3 언어와 용어

- 제품명은 `개인 기록`을 우선 사용한다.
- 영어 보조명은 `Private Archive`로 사용한다.
- 기능명은 기존 UI와 호환되도록 `Chat`, `Knowledge`, `Agentic`, `Admin`, `Wiki`를 유지한다.
- `RAG`는 내부 기술명으로 쓰되, 제품 가치 설명에서는 `근거 기반 답변`으로 풀어 쓴다.

## 10. 성공 지표

| 지표 | 목표 |
| --- | --- |
| 첫 실행 연결 성공률 | 사용자가 Admin에서 Base URL/token/model을 설정하고 첫 답변을 받을 수 있다. |
| citation 확인 가능성 | RAG 답변에서 최소 하나 이상의 citation 근거를 확인할 수 있다. |
| 저장 전후의 검색 경계 이해 | 사용자가 입력 자료·초안은 저장 전까지 검색과 답변의 근거가 아니라는 점을 이해한다. |
| smoke 회귀 검증 | 핵심 smoke가 기능 변경 후 통과한다. |
| Agentic 통제감 | approval 대기, 승인, resume, 완료 상태가 구분된다. |
| 문서 일관성 | README, PRD, spec이 같은 제품명과 개념을 사용한다. |

## 11. 릴리즈 범위

### 11.1 현재 구현 범위

- `개인 기록` 표시명과 `PrivateArchive` artifact naming
- SQLite 기반 raw/Wiki/history와 revision·freshness·change set·durable projection queue 관리
- LanceDB 벡터 우선 + BM25 추가 + 직접 링크 graph 검색, 비교용 weighted RRF와 citation-aware matched-chunk RAG
- Chat/Agentic image·text attachment와 conversation find
- workspace-scoped Agentic runtime, thread model lock, approval replay, skills와 slash command
- stdio MCP ZIP/manifest/manual 설치, persistent connection reuse, Agentic full capability와 read-only Chat RAG
- embedding, automatic search projection drain, MCP utility process와 graceful shutdown
- 공통 Wiki 편집기, 구성 v3·분리 검수, 초안 재개와 KB 복원 미리보기
- 모델별 생성 설정·컨텍스트 한도, 저장 전 Admin 초안 보존, SSH Linux workspace
- renderer feature/state/shared 모듈 분리와 구조·runtime 검사
- Windows installer/portable/zip, Linux package와 app.asar-only release 흐름

### 11.2 후속 범위

- Windows installer upgrade path 실기 검증과 과거 `LocalRag-*` asset 호환 정책
- Streamable HTTP/SSE MCP transport, OAuth와 remote auth flow
- cloud sync, multi-user sharing, RBAC
- first-run sample archive와 Wiki 작성·가져오기 안내
- attachment와 Wiki RAG를 하나의 명시적 multi-source 요청으로 결합하는 UX
- 이미 분리된 renderer feature의 경계 유지와 남은 store/IPC 대형 모듈 정리

## 12. Roadmap

### Phase 1. Local archive foundation — 완료

- local data root, secret store, SQLite Wiki/history
- raw/Wiki trust boundary와 citation RAG
- Private Archive branding과 packaging

### Phase 2. Retrieval and Agentic foundation — 완료

- LanceDB hybrid weighted-RRF search와 context budget fitting
- workspace Agentic, approval replay, session/memory/process/skills
- Wiki lifecycle, materialize, change set, import/export

### Phase 3. Runtime isolation and operational visibility — 완료

- persistent MCP utility process와 managed package flow
- shared embedding host와 automatic vector drain utility process
- renderer/bootstrap diagnostics와 coordinated graceful shutdown

### Phase 4. Authoring and maintainability — 일부 완료, 후속 개선

- first-run connection/archive guide와 sample data
- citation/trace 및 Agentic policy 설명 단순화
- 완료: renderer state/feature 분리, 공통 Wiki 편집기, 모델별 생성 설정과 SSH workspace
- 후속: 대형 store/IPC module 책임 분리
- release-grade vector/MCP 장기 실행 benchmark 확대

## 13. 수용 기준

### 13.1 README

- README 제목이 `개인 기록 (Private Archive)`로 시작한다.
- README에 `docs/assets/personal-archive-hero.png` 이미지가 포함된다.
- README에서 `prd.md`, `spec.md`, `rag.md`, `manual.md`로 이동할 수 있다.
- README에 과거 버전 기준 표기가 없어야 한다.

### 13.2 spec.md

- 전체 아키텍처가 Mermaid 또는 표로 설명되어야 한다.
- Electron, Renderer, IPC, Provider, Wiki/RAG, Agentic, Worker, Storage 책임이 분리되어야 한다.
- 구현 사상, 실행 로직, 상세 프로세스가 포함되어야 한다.
- 현재 코드 파일 경로를 기준으로 설명해야 한다.

### 13.3 prd.md

- 제품 비전, 문제 정의, 목표/비목표가 있어야 한다.
- 사용자 여정과 기능 요구사항이 있어야 한다.
- 비기능 요구사항, UX 요구사항, 성공 지표가 있어야 한다.
- 현재 migration 범위와 후속 범위가 분리되어야 한다.

### 13.4 검증

- Markdown 링크 대상 파일이 존재해야 한다.
- README의 이미지 경로가 존재해야 한다.
- 문서에 적힌 `npm run ...` 명령은 `package.json` scripts에 존재해야 한다.
- `git diff --check`가 whitespace 오류를 보고하지 않아야 한다.

## 14. 리스크와 대응

| 리스크 | 영향 | 대응 |
| --- | --- | --- |
| 문서 브랜딩과 앱 메타데이터 불일치 | 사용자가 release artifact 이름에서 혼란을 느낄 수 있음 | 표시명은 `개인 기록`, artifact-safe name은 `PrivateArchive`로 분리 |
| 한글 제품명과 영문 artifact 이름 병행 | 사용자가 두 이름의 관계를 혼동할 수 있음 | README/spec/PRD에 표시명과 패키징 이름을 함께 명시 |
| 기존 PRD 교체로 과거 상세 spec 정보 손실 | 오래된 기술 설명 일부가 빠질 수 있음 | 기술 상세는 `spec.md`와 `rag.md`로 역할 분리 |
| Agentic 기능 설명이 과도하게 무거움 | 신규 사용자가 부담을 느낄 수 있음 | README는 경험 중심, spec은 상세 중심으로 분리 |
| 이미지 생성 asset의 브랜드 일관성 부족 | README 인상이 흐려질 수 있음 | 텍스트 없는 hero image로 사용하고, 추후 실제 logo/brand system은 별도 제작 |

## 15. Open questions

- 기존 `LocalRag-*` release asset과 새 `PersonalArchive-*` asset의 장기 호환 전략이 필요하다.
- `appId` 변경 후 기존 설치본에서 새 설치본으로 넘어가는 Windows upgrade path 실기 검증이 필요하다.
- 첫 사용 시 새 Wiki의 가져오기·정리하기·저장 흐름을 얼마나 안내할지 결정해야 한다.
- attachment와 Wiki/MCP RAG를 동시에 사용하는 요청을 별도 명시 옵션으로 제공할지 결정해야 한다.
- stdio 이후 MCP remote transport와 OAuth를 어느 신뢰 경계에서 허용할지 결정해야 한다.
- `renderer/app.ts`, `src/wikiStore.ts`, `src/ipc.ts`의 책임 분리를 어떤 순서로 진행할지 결정해야 한다.
