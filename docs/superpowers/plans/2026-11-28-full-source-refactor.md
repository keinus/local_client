# Personal Archive 전체 소스 리팩토링 계획

**목표** — 현재 지원하는 기능을 모두 실행할 수 있게 유지하면서, 수정할 때 읽어야 하는 코드와 중복된 동작 구현을 줄인다.

**접근** — 기존 진입점을 기준으로 회귀 검사를 확보하고 IPC, Chat, Knowledge·검색, Agentic, 화면과 패키징을 독립적으로 검증할 수 있는 변경으로 진행한다. 먼저 같은 책임의 코드를 한곳에 모으고, 저장·실행·표시처럼 바뀌는 이유가 다른 코드를 분리한다.

**검토 기준** — 2026-11-28 로컬 워킹 트리, `package.json` 0.7.34, HEAD `e7b339d`. 진행 중인 워크스페이스 메모리, 임베딩 및 패키징 변경도 읽었다. 구현을 시작할 때 실제로 이어받을 기준에서 검사 결과와 파일 위치를 다시 기록한다. [저장소 지침](../../../AGENTS.md) · [제품 기능](../../../README.md) · [검증 안내](../../testing.md)

**기술 기준** — TypeScript, ES2022, CommonJS, Electron, SQLite, LanceDB. 렌더러는 별도 esbuild 번들 및 구조·실행 검사로 확인한다. 아래 검사명은 `npm.cmd run <검사명>`으로 실행한다.

## 1. 코드 리뷰 결과

TypeScript AST로 앱 진입점과 `src/`, `renderer/`의 소스 315개 약 9.7만 줄을 훑고, 큰 함수와 동일 코드 후보를 주요 진입점에서 따라갔다. 스모크와 도구의 TS 332개, 렌더러 CSS, 빌드·패키징 경로도 분리해 확인했다. 아래 분기 수는 해당 함수 스코프의 if, case, 삼항 연산자, 반복문, catch를 센 값이다.

| 우선 | 위치 | 확인한 구조와 작업 방향 |
| --- | --- | --- |
| 1 | [src/ipc.ts](../../../src/ipc.ts#L771) | 3,761줄. 정적 집계 기준 177개 핸들러 중 128개가 이 파일에 있다. 신뢰된 송신자 래퍼에서 기능별 등록 함수로 넘기고, 작업 상태와 종료의 소유권을 유지한다. |
| 1 | [src/chatService.ts](../../../src/chatService.ts#L2440) · [src/upstreamLlmClient.ts](../../../src/upstreamLlmClient.ts#L197) | 각각 3,443줄, 957줄. `handleChat` 947줄에 요청 준비·RAG·Agentic 호환 경로·전송·저장이 이어진다. upstream 응답 해석도 456줄 안에서 JSON, SSE, 초기 종료와 도구 델타를 처리한다. 전송 공통부와 요청 정책을 분리한다. |
| 1 | [src/wikiStore.ts](../../../src/wikiStore.ts#L8495) | 8,549줄. SQLite 초기화, 폴더·문서·리비전, Markdown 가져오기, Wiki 변환과 검수, ZIP, 색인 복구가 한 파일에 있다. 순수 로직을 먼저 꺼낸 뒤 DB 트랜잭션 단위로 분리한다. |
| 2 | [src/agentic/codexRunService.ts](../../../src/agentic/codexRunService.ts#L84) · [renderer/features/agentic/transcript.ts](../../../renderer/features/agentic/transcript.ts#L697) | `execute`는 586줄과 68개 분기, transcript 변환은 359줄과 80개 분기다. 실행 준비와 턴 소유권을 드러내고, 이벤트 해석과 화면 렌더링의 중복 판단을 줄인다. |
| 2 | [renderer/features/knowledge/events.ts](../../../renderer/features/knowledge/events.ts#L788) · [renderer/features/knowledge/rich-import.ts](../../../renderer/features/knowledge/rich-import.ts#L823) | Knowledge 클릭 콜백 하나가 799줄과 146개 분기다. 자료 추가, 목록, 리더, 폴더 정리, 편집 동작을 기존 UI 영역으로 모은다. |
| 3 | [renderer/styles.css](../../../renderer/styles.css#L864) · [renderer/styles-v3/60-knowledge.css](../../../renderer/styles-v3/60-knowledge.css) | 각각 8,762줄과 10,834줄이고 함께 번들된다. 기존 cascade와 미디어 조건을 확인한 뒤 실제로 같은 선언을 합친다. [스타일 번들 순서](../../../scripts/build-renderer.ts#L89) |

### 합칠 근거가 있는 코드

| 위치 | 통합 단위 |
| --- | --- |
| [llmClient](../../../src/llmClient.ts#L14) · [upstreamLlmClient](../../../src/upstreamLlmClient.ts#L30) | `completionContentText`, `completionReasoningText`, `completionFinishReason` 본문이 각각 같다. `llmClient`가 이미 의존하는 upstream 쪽 구현을 재사용하고, 기존 `llmClient.completionFinishReason` export는 유지한다. |
| [Admin MCP 토글](../../../renderer/features/admin/controller.ts#L280) | 전체 활성, 서버 활성, RAG 포함 토글이 busy 설정, 오류 초기화, 설정 스냅샷과 설치 목록 반영, 강제 갱신, `finally` 렌더를 반복한다. 실행 래퍼를 하나로 두고 채널, 선택 서버, 오류 문구는 각 동작에서 정한다. |
| [색인 작업 IPC](../../../src/ipc.ts#L3371) · [재구축 IPC](../../../src/ipc.ts#L3438) | 관리 작업 양쪽의 완료·실패 통계 정리와 coordinator 해제를 통합한다. 대기열이 비어 있을 때의 즉시 응답, 재구축 옵션, 작업별 시작 진행률을 각 핸들러에 둔다. |
| [로컬 정책 저장](../../../src/agentic/workspacePolicy.ts#L75) · [워크스페이스 등록](../../../src/agentic/workspaceRegistry.ts#L58) · [작업 기록](../../../src/agentic/workspaceHistory.ts#L389) | 같은 임시 파일 후 rename JSON 쓰기 세 곳과 같은 `.agentic/.gitignore` 생성 두 곳을 Agentic 범위에서 합칠 수 있다. 파일 모드/ACL·동시 수정을 검사하는 워크스페이스 메모리 저장과 디스크 동기화를 하는 앱 설정 저장은 각 저장 규칙을 유지한다. |
| [SSH 연결](../../../src/agentic/ssh/sshConnectionController.ts#L21) · [SSH 백엔드](../../../src/agentic/ssh/sshWorkspaceBackend.ts#L14) | 같은 SFTP 콜백 어댑터와 디렉터리 판정을 SSH 모듈에서 공유한다. 세션, 경로, 쓰기 승인 책임은 각 호출 경로에 둔다. |
| [MCP 연결 레지스트리](../../../src/agentic/mcpConnectionRegistry.ts#L85) · [MCP 관리자](../../../src/agentic/mcpManager.ts#L196) | 동일한 `signalError`와 `waitWithSignal`만 묶고, 호출 취소·연결 재사용·강제 재연결의 수명은 기존 소유자가 관리한다. |
| [패키징 전 훅](../../../scripts/electron-before-build.ts#L27) · [패키징 후 훅](../../../scripts/electron-after-pack.ts#L27) | 동일한 LanceDB·ripgrep 패키지 선택 규칙을 한 함수 집합으로 모은다. 설치 대상 선택과 실제 패키지 검증은 각 훅의 역할이다. |
| [레거시 Agentic CSS](../../../renderer/styles.css#L870) · [Agentic 영역 CSS](../../../renderer/styles-v3/50-agentic.css#L1038) | 같은 `.agentic-live-output .markdown-document`의 `white-space: normal`이 있다. 마지막 적용값을 비교해 동일하면 한 곳으로 정리한다. 겹친 responsive 규칙은 조건과 우선순위까지 확인한다. |

`asObject`, `clampInt`처럼 짧게 읽히는 함수는 동작 계약과 호출 영역이 일치할 때 해당 영역 안에서만 합친다. Chat의 `runReusableRagWorker`는 정적 호출 검색에서 발견되지 않았지만 같은 코드 묶음의 worker는 시작 시 warm-up 및 종료에 쓰이고 keep-alive 스모크도 있다. 기존 미사용 후보로 기록하고 이번 변경으로 실제 미사용이 된 부분만 정리한다. [Chat 수명주기](../../../src/chatService.ts#L3388) · [keep-alive 검사](../../../scripts/smoke-chat-validation.ts#L175)

### 분기를 줄이는 기준

- 입력 별칭은 경계에서 한 번 읽는다. Agentic의 `attemptId`/`attempt_id`, `callId`/`call_id`를 해당 소비 경로에서 한 번 해석하면 같은 변환을 이벤트 처리의 여러 단계에서 반복할 필요가 줄어든다. 저장된 구형 이벤트와 현재 이벤트를 모두 넣어 같은 화면을 확인한다.
- 상태 정리 코드는 기존 상태 소유자에 둔다. Admin의 세 가지 MCP 토글은 각자의 IPC를 호출하고, 공통 완료 흐름이 스냅샷·목록·busy 상태를 반영한다. 서버 비활성화와 RAG 포함 해제에 따른 실제 동작은 각각 확인한다.
- 실패·종료 처리는 짧은 가드로 드러낸다. Knowledge의 빈 입력, 취소된 선택, 모달 내부 이벤트는 해당 영역에서 반환한다. 정상 경로를 따라가며 폴더, 목록, 리더 동작의 순서를 읽을 수 있게 한다. [이벤트 변환](../../../renderer/features/agentic/transcript.ts#L697) · [MCP 토글](../../../renderer/features/admin/controller.ts#L280) · [Knowledge 클릭 처리](../../../renderer/features/knowledge/events.ts#L788)

## 2. 성공 조건과 보존할 계약

- 기능은 사용하던 진입점에서 실행되어야 한다. 화면 조작, preload IPC, 워커 메시지, 기존 로컬 데이터 재열기, 배포 앱 실행을 검증에 포함한다.
- 각 변경은 같은 입력에서 결과, 상태 순서, 오류 코드, 제한값, 취소 후 남는 데이터가 이전과 일치해야 한다. 고정 fixture의 ID·문서 순서·출처·진행 상태를 비교하고, 실행마다 달라지는 시각과 지연 시간은 의미에 맞게 비교한다.
- 소스의 책임 경계가 드러나야 한다. 이전·이후에 파일 크기와 가장 긴 함수, 중복 블록 수, 같은 조건을 다시 판단하는 지점을 비교한다. 한 파일을 나눈 뒤 해당 영역 전체 줄 수도 함께 본다.
- 공통화 단위는 입력과 오류·정리 계약이 같은 코드다. 책임이 하나이고 지역 상태를 강하게 공유하면 파일 안에서 이름 있는 함수로 먼저 나누는 편이 단순하다. 공개 계약은 CommonJS export와 기존 채널, 레코드, 설정 키를 유지한다.
- 저장·취소·재시도는 트랜잭션, 진행률, 마지막 유효 결과, 정리 순서까지 보존한다. 기존 설정, DB, 기록, KB ZIP으로 새 코드의 읽기·쓰기 및 재시작을 확인한다.
- Electron의 `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`, trusted IPC 송신자 검사와 기존 권한·마스킹 규칙을 유지한다. [Electron 진입점](../../../main.ts#L637) · [IPC 신뢰 경계](../../../src/ipc/trustedIpc.ts#L39)

| 기능 | 동일하게 실행할 시나리오 |
| --- | --- |
| Chat | 일반·RAG·첨부 우선·Agentic 호환 요청, 스트리밍과 JSON, 생각/본문/인용, 초안과 모델 전환, RAG 사전 준비 및 서비스 직접 준비, 컨텍스트 한도·이어쓰기, timeout·취소·부분 답변 저장과 대화 재열기. |
| Knowledge | 텍스트·붙여넣기·문서·URL·폴더·KB ZIP 경로, 원문·이미지와 첨부, Wiki 작성·검수·승인·저장, 변경 세트·리비전·폴더 이동/정렬, 읽기·검색·복원. 작업 실패나 종료 뒤에도 원문 및 작성 중 초안을 재개한다. |
| 검색·MCP | Chat, Knowledge, Agentic의 검색 호출과 상태, BM25·n-gram/exact·ANN·graph, 기존 랭킹 모드와 필터, 기존/신규 MCP 검색, 부분 근거·취소·tool timeout, 단계별 색인·중단 후 재개·재구축과 인용. MCP의 RAG 포함 설정과 도구 접근을 각각 확인한다. |
| Agentic | 로컬·SSH 연결과 복구, 읽기·쓰기·명령 승인, 워크스페이스 구분, 새 턴·후속 턴·재접속, Goal의 시작·중단·재개, 기술 작업/Git/실행 로그·아티팩트·스킬/MCP·KB 등록. 프로젝트 메모리의 첫 턴 적용과 후속 실행 격리까지 확인한다. |
| Admin·앱·패키지 | 저장/적용 예정 설정, 미저장 연결 미리보기와 주소별 토큰, MCP 설치/관리·색인 작업과 취소, 상태/진단, 시작·단일 인스턴스·종료, 도움말과 내장 문서, Windows/Linux 패키지에서 모델·Codex·SQLite/LanceDB·MCP 사용. |

## 3. 구현 순서와 단계별 검증

### 0. 기준선과 실행 계약 확보

- [ ] 기준 워킹 트리의 커밋·미커밋 상태와 환경을 기록하고 `build:node`, `build:renderer`, `smoke:all`을 실행한다. 지금의 문서 검사 실패는 아래 기준선 결과를 원인으로 삼아 제품 문서 목록의 의도와 실제 파일을 먼저 맞춘다.
- [ ] preload의 invoke 177개, 등록 177개, event 구독 8개를 현재 상태의 기준으로 기록한다. 채널 수에 더해 정상·거부 호출, 필수 응답 키, listener 해제, 실제로 등록된 핸들러와 등록 중복을 기존 `smoke-ipc-contract`에서 비교한다.
- [ ] 임시 데이터 루트에 기존 설정·DB·KB ZIP·Agentic 기록을 넣고 열기, 변경, 재시작 결과를 저장한다. 기존 fixture를 우선 쓴다. 이벤트 순서, 문서 해시와 인용, 들여온 자산, 승인과 부분 결과는 영역별로 실제 값으로 비교한다.
- [ ] `smoke:all`과 별도 명령 목록을 함께 관리한다. 현재 러너의 184개 실행 항목에는 검색 기준선, Wiki 작성 전용 검사, 패키징과 일부 화면 검사가 빠져 있다. 각 단계의 완료 기록에는 실행 경로와 결과를 남긴다. [통합 러너](../../../scripts/smoke-all.ts) · [등록 계약 검사](../../../scripts/smoke-ipc-contract.ts#L202)

### 1. IPC와 설정 경계부터 분리

- [ ] `src/ipc.ts`에서 history·attachment 핸들러를 먼저 `src/ipc/registerHistoryIpc.ts`, `src/ipc/registerAttachmentIpc.ts`로 이동한다. `registerSystemIpc`, `registerKnowledgeRagIpc`처럼 기존 `ipcMain` 래퍼와 필요한 함수만 받는다. 같은 방식으로 설정/연결, Wiki 문서, 검색 작업, Agentic workspace 핸들러를 순서대로 옮긴다.
- [ ] `registerIpc`에 등록과 요청 상태·종료 연결을 남긴다. provider의 `prepare-rag-chat`, `test-chat`, `abort-chat`과 Agentic start/cancel은 상태 Map을 공유하므로 서로 다른 커밋에서 같은 상태를 복제하지 않는다. preload의 구독 래퍼는 고정 채널의 payload 전달과 unsubscribe만 한 함수로 모을 수 있다.
- [ ] `validateRuntimeConfig`를 upstream/RAG/Wiki/Agentic 검증 단위로 나눈다. 같은 형태의 숫자 한계 검사는 인접한 항목의 규칙을 묶고, 입력 간 관계·마이그레이션·저장 오류 우선순위는 기존 코드에 맞춘다. 주소 변경 전 preview, legacy URL 복구, 저장 실패 시 기존 디스크/런타임 상태, 토큰 마스킹을 함께 확인한다.
- [ ] `smoke:ipc-contract`, `smoke:electron-security`, `smoke:main-lifecycle`, `smoke:config`, `smoke:upstream-adapters`, `smoke:model-generation-settings`, `smoke:graceful-embedding-shutdown`을 실행한다. 소스 위치에 묶인 검사는 이동한 파일을 읽게 갱신하고 실제 등록·차단·종료 순서 검사를 유지한다. [IPC 등록부](../../../src/ipc.ts#L771) · [설정 검증](../../../src/config.ts#L396)

### 2. Chat 요청과 공용 모델 전송 정리

- [ ] 응답 해석 함수 세 개를 먼저 공유한다. `completionText`의 추론 fallback과 기존 finish reason export도 확인한다. 응답 코드, thinking-only, tool-only, 비어 있거나 늦게 도착하는 JSON과 정상/조기 SSE 종료를 비교한다.
- [ ] `createChatService().request`와 `closeAsync`를 현재 진입점으로 둔다. `handleChat` 내부에 요청/권한 확인, RAG와 모델 입력 준비, 일반/Agentic 실행 선택, 완료·오류 기록의 단계가 드러나게 한다. 일반 stream/JSON은 모델 호출 입력과 기록할 결과를 공유하며 각자의 출력 처리를 유지한다. Agentic Chat 호환 경로의 결과 형식과 히스토리 정책을 고정한 뒤 독립 함수로 이동한다.
- [ ] `ragPromptBudget`, `ragContextBudget`, `chatContinuation`, `ragPreparationService`가 이미 하는 일을 사용한다. 동일 요청에서 예상 크기·추론·timeout을 반복 판정하는 경계만 줄인다. 길이 한도 재시도, streaming heartbeat, 준비된 RAG 재검색 여부, 연결 끊김 뒤 이력 저장은 fixture에 고정한다.
- [ ] `consumeUpstreamLlmResponse`는 확인한 wire 응답 형식마다 읽기 단계가 보이게 하고, `sse.ts`의 framing 및 Responses용 `responsesApi`를 재사용한다. singleton 연결·재시도 및 취소는 전송 수명주기의 일부로 남긴다.
- [ ] `smoke:chat-in-process`, `smoke:chat-request-policy`, `smoke:chat-stream-errors`, `smoke:chat-test-transport`, `smoke:llm-eof-buffer`, `smoke:llm-sse-assembly`, `smoke:llm-continuation`, `smoke:rag-upstream-error-fallback`, `smoke:rag-large-stream-budget`, `smoke:upstream-llm-singleton`, `smoke:codex-generation`을 실행한다. [Chat 진입점](../../../src/chatService.ts#L3400) · [upstream 응답 처리](../../../src/upstreamLlmClient.ts#L197)

### 3A. Wiki 저장 및 Knowledge 가져오기 분리

- [ ] `src/wikiStore.ts`의 export와 `knowledgeStoreInternals`를 기존 호출자가 계속 사용하게 한다. `materializeMarkdownBlocks`, `materializeCoverageReport` 및 함께 호출되는 순수 함수를 `src/wiki/materializeCoverage.ts`로 이동한다. 그 뒤 기존 `kbZipCodec.ts`와 같은 디렉터리에 ZIP manifest 검증과 문서 변환을 분리한다.
- [ ] 저장 로직은 schema/초기화, 문서·폴더·리비전, 작성 검수와 변경 세트, 가져오기/내보내기 순서로 나눈다. 각 문서 변경에서 문서·리비전·출처 링크·색인 대기열이 같은 DB 트랜잭션에 속하는 범위를 유지한다. 독립성이 확인된 부분을 분리하면서 좁은 함수 인자로 DB를 전달한다.
- [ ] `createImportService`는 취소·재개·수명주기와 작업별 검사를 소유한다. 작성/검수 계산과 초안 반영을 추출하고, 기존 `documentParser`, `wikiAgentRunner`, `assetStore`를 사용한다. 입력이 바뀐 사이 생성 완료, 앱 종료 중 진행 작업, 성공 직전 자산 정리, import 재시도와 원문 대조를 검증한다.
- [ ] v1/v2 ZIP을 읽는 기존 경로와 v3 자산·원문 스냅샷 경로를 별도로 실행한다. 문서/폴더 목록과 복원 결과가 같은 공통 절차만 공유한다. 기존 크기 한도, 취소, blob 참조 유지, skip/overwrite, 같은 ZIP 재수입에서 중복이 생기지 않는지 확인한다.
- [ ] `smoke:db-fresh-schema`, `smoke:wiki-store`, `smoke:wiki-workspace`, `smoke:wiki-materialize`, `smoke:wiki-import-folder`, `smoke:wiki-kb-zip`, `smoke:knowledge-import-ipc`, `smoke:knowledge-wiki-agent-integration`, `smoke:knowledge-wiki-agent-lifecycle`을 실행한다. [Wiki export](../../../src/wikiStore.ts#L8495) · [Knowledge import service](../../../src/knowledge/importService.ts#L18) · [KB v3 분기](../../../src/knowledge/kbArchiveV3.ts#L38)

### 3B. 색인과 검색 파이프라인 정리

- [ ] Wiki 쓰기에서 색인 대상 등록, SQLite 대기열·체크포인트, LanceDB projection과 검색을 기존 책임대로 나눈다. `queueSearchIndex`, `readSearchIndexQueueBatch`, `markSearchProjectionSuccess/Failure`는 같은 DB 핸들을 받는 `src/wiki/searchQueue.ts`에서 관리한다. 수동/자동 drain·rebuild와 잠금은 같은 상태를 공유한다. `wikiSearchProjection`은 작성, `wikiSearchStore`는 LanceDB I/O와 검색을 담당한다.
- [ ] `searchWikiLanceHybrid`에서 후보 조회, 순위·필터 적용, 유효 head 검증 및 chunk 적재를 드러낸다. 기본/구형 랭킹 모드, ANN 실패·부재 fallback, 질의/색인 cache, top-K와 검색 예산은 저장 설정에서 계속 적용한다. 같은 대기열 전이 또는 trace 값을 계산하는 부분은 해당 단계에서 한 번 정한다.
- [ ] 새 문서가 벡터 준비 전에도 검색되는지, 색인 작성 중 새 revision/삭제가 들어와도 오래된 head가 노출되지 않는지, rebuild 중단 후 체크포인트와 기존 active generation을 쓸 수 있는지 비교한다. 수동 작업 중 background 일시정지/재개와 모든 종료 상태의 해제를 검사한다.
- [ ] 검색에서는 현재 `prepareRag` 진입점을 사용한다. Chat·Knowledge·Agentic의 hit/trace와 MCP 검색 포함 옵션을 같은 fixture로 비교한다. 최신 `search_docs` 및 legacy `list_libraries`/`query_docs`의 독립 경로를 검사하고, 느린 MCP에도 로컬 결과와 부분 trace가 전달되는지 확인한다.
- [ ] `smoke:search-benchmark`, `smoke:search-deadline`, `smoke:wiki-search-projection`, `smoke:wiki-search-two-stage`, `smoke:wiki-search-rebuild-process`, `smoke:wiki-search-fusion-integration`, `smoke:mcp-rag`, `smoke:wiki-rag-worker`, `smoke:agentic-rag`, `smoke:embedding-host-rpc`, `smoke:rag-quality-gates`을 실행한다. 동일 설정·corpus·기기에서 locked 평가의 품질/지연 하한과 변경 전후 결과도 비교한다. [대기열 갱신](../../../src/wikiStore.ts#L891) · [검색 구현](../../../src/wikiSearchStore.ts#L1264) · [검색 재현 명령](../../search-benchmark.md)

### 4. Agentic 실행 수명과 저장 정리

- [ ] `createCodexRunService().execute` 내부의 workspace/입력 준비, runtime lease, thread 선택과 resume/recovery, turn, 결과 정리 순서가 드러나게 한다. 순수한 요청 조립부터 분리하고, 승인으로 대기하는 동안에는 수신 listener, turn, lease를 기존 실행이 함께 소유하게 한다.
- [ ] 기존 `codexRunLifecycle`, `codexSessionStore`, `desktopRunCoordinator`, `codexEvents`를 사용한다. 취소·오류·완료가 경합해도 terminal event와 최종 상태 저장은 한 번 처리하고, 시퀀스와 final text를 같은 순서로 복구한다. 렌더러의 live 표시, DB의 compact 저장, 기존 실행 replay는 각각의 출력 계약을 비교한다.
- [ ] SSH의 SFTP 중복과 Agentic JSON 저장 중복을 소규모 변경으로 처리한다. 로컬/SSH workspace 구분, 인증 프롬프트·호스트 키 확인, 상대 경로·파일 해시/승인, 메모리의 첫 턴 상태와 파일 권한, 실패 뒤 문서 보존을 고정한다. 모델 생성과 Agentic의 runtime pool 최적화는 수명 검사가 확보된 뒤 공통 호출 부분만 검토한다.
- [ ] `smoke:agentic-codex-runtime`, `smoke:agentic-ipc-local`, `smoke:agentic-cancel`, `smoke:agentic-desktop-run-coordinator`, `smoke:agentic-session-db`, `smoke:agentic-codex-goals`, `smoke:agentic-workspace-memory`, `smoke:agentic-ssh-workspace-backend`, `smoke:agentic-codex-ssh`, `smoke:codex-connections`, `smoke:mcp-process-manager`를 실행한다. Goal 경합 검사는 빌드 뒤 `node build/scripts/run-electron-node.js build/scripts/smoke-agentic-codex-goal-lifecycle.js`로 실행한다. 실제 Windows 제한 실행 환경과 SSH 호스트 시나리오는 별도 실행한다. [Codex 실행](../../../src/agentic/codexRunService.ts#L84) · [이벤트/저장 조정](../../../src/agentic/desktopRunCoordinator.ts#L45) · [지원 환경](../../agentic-codex-runtime.md)

### 5. 렌더러와 스타일 정리

- [ ] Knowledge의 거대한 click 핸들러에서 기존 Add Data, Catalog/폴더 정리, 리더, 편집기 동작을 가장 가까운 기능 모듈로 이동한다. 클릭 우선순위, 편집기와 모달의 전파 차단, focus 복귀, 키보드/IME, 목록 정렬과 스크롤 상태를 기존 시나리오에서 확인한다. `rich-import`는 진행/취소, 작성 폼과 입력 저장, 자산/미리보기의 경계로 정리한다.
- [ ] Agentic의 `buildAgenticRunTranscriptSegments`는 기존 event 별칭을 시작 부분에서 해석하고 승인, 텍스트·추론, 도구·이미지, 종료의 동작이 드러나게 나눈다. 최종 텍스트 중복 방지, 이전 attempt 제외, 이미지 전후의 메시지 순서, 증가분 렌더와 DOM 재사용을 유지한다.
- [ ] Admin은 MCP 토글의 공통 완료 흐름을 사용한다. Chat은 화면 패널·초안/입력, 대화 목록/스크롤, 메시지 스트리밍 표현을 기존 기능 파일에 맞춘다. Markdown은 `window.ChatMarkdownViewer`를 유지하고 TSX에서 인용 처리, 찾기/복사, 다이어그램 처리를 기능별로 정리한다. HTML과 SVG 정화 결과를 비교한다.
- [ ] CSS의 연속 블록을 나눌 때는 먼저 기존 stylesheet 결합 순서를 보존한다. 그 뒤 비교를 통해 확인한 중복 선언을 한 화면씩 줄인다. Electron 앱 스모크로 라이트/다크, 폭이 좁은 창, 일반 폭, 포커스, 목록 및 모달을 확인한다. 웹 미리보기가 필요한 경우 Chrome으로 확인한다.
- [ ] `build:renderer`, Markdown을 건드렸을 때 `build:chat-viewer`, `smoke:renderer-architecture`, `smoke:renderer-module-runtime`, `smoke:knowledge-layout-ui`, `smoke:knowledge-add-data-flow-ui`, `smoke:knowledge-kb-lifecycle-ui`, `smoke:chat-drafts`, `smoke:agentic-rendering`, `smoke:conversation-performance`, `smoke:markdown-security`, `smoke:markdown-selection`, `smoke:cross-surface-ui`를 실행한다. 정적 검사와 실제 Electron 화면 검사 결과를 남긴다. [Knowledge 이벤트](../../../renderer/features/knowledge/events.ts#L788) · [Agentic transcript](../../../renderer/features/agentic/transcript.ts#L697) · [렌더러 빌드](../../../scripts/build-renderer.ts#L89)

### 6. 빌드·패키징과 최종 실행 검증

- [ ] 동일 배포 대상 패키지 선택 함수만 합친다. DuckDuckGo/Serena 런처, Codex 번들 체크섬, 모델 자산, ASAR 내 런타임과 native 모듈 위치는 기존 패키지 검사로 확인한다. 패키징 헬퍼는 빌드 스크립트 내부에 둔다.
- [ ] 스모크 중복은 fixture 준비, CDP 연결/대기처럼 부수 작업에서 기존 헬퍼를 재사용한다. 테스트별 입력·기대 결과와 실제 Electron 실행 검사를 유지한다. 정적 소스 구조 검사 경로가 달라진 경우 이동한 모듈의 동일 계약을 보도록 수정한다.
- [ ] `smoke:docs`, `smoke:native-rebuild-metadata`, `smoke:packaged-lancedb-deps`, `smoke:packaged-product-docs`, `smoke:agentic-codex-package`, `smoke:mcp:serena`, `smoke:mcp:duckduckgo`를 확인한다. 필요한 패키지를 새로 만들어 Windows ZIP 및 Linux 패키지를 각각 깨끗한 데이터와 기존 버전 데이터에서 띄워 검증한다.
- [ ] 마지막에 `build`, `smoke:all`과 위 단계의 별도 검사를 다시 실행한다. 인증이 필요한 실제 모델·SSH 및 패키지 검증도 기능별 상태를 기록한다. 해당 기능의 실실행 증거가 확보될 때 그 변경 단위를 완료로 판정한다. [패키징 전 훅](../../../scripts/electron-before-build.ts) · [패키징 후 훅](../../../scripts/electron-after-pack.ts) · [검증 안내](../../testing.md)

## 4. 이번 리뷰의 기준선 결과

- `npm.cmd run build:node`가 통과했다. `npm.cmd run smoke:all`에서 전체 빌드 및 렌더러 번들, Codex/IPC/Chat/설정 등 문서 검사 앞의 실행 항목을 통과했다.
- `smoke:all`은 `smoke-doc-contracts`에서 종료 코드 1로 끝났다. 현재 워킹 트리에서 `rag.md`가 삭제되어 있는데 제품 문서 목록에는 포함되어 있다. 이 목록은 패키지의 내장 문서 ZIP에도 쓰인다. 원래 변경 의도를 확인한 기준에서 두 경로의 파일 목록을 맞추고 같은 명령을 다시 실행한다. [문서 검사](../../../scripts/smoke-doc-contracts.ts#L13) · [패키징 문서 목록](../../../scripts/bundle-product-docs.ts#L6)
- 통합 러너와 별도로 빌드된 `smoke-search-benchmark`, `smoke-search-deadline`, `smoke-wiki-rag-worker`, `smoke-knowledge-wiki-agent-lifecycle`을 실행해 통과했다.
- 통합 러너 중단 뒤 빌드된 렌더러 구조·모듈 실행·Knowledge·Agentic, Chat 초안, Admin 진단, Agentic 실행 조정·SSH 백엔드, MCP RAG, 임베딩 RPC, 2단계 Wiki 색인, KB ZIP 스모크를 개별 실행했다. 이 12개 검사가 통과했다.
- 실제 외부 모델·SSH 호스트와 새 Windows/Linux 배포본 검증은 구현 단계에 포함한다.

## 5. 1~6단계 반영과 실행 결과

기록·첨부 IPC 분리 및 `rag.md` 복원 직후의 워킹 트리를 비교 기준으로 사용했다. `npm.cmd run smoke:all`은 빌드부터 마지막 검사까지 184개를 실행해 종료 코드 0으로 끝났다.

| 단계 | 반영 및 확인 |
| --- | --- |
| 1. IPC·설정 | 설정·연결, Wiki 문서, 검색 작업, Agentic 워크스페이스 등록을 분리했다. preload 호출과 등록 177개, 이벤트 구독 8개, 신뢰된 송신자 검사, 작업 종료 순서를 확인했다. 읽기 전용 비교에서 설정 입력 7,150건의 결과와 오류가 일치했다. |
| 2. Chat | 요청 준비, 일반·Agentic 실행, 응답 해석과 기록을 분리했다. 기존 서비스 진입점과 completion 파서를 유지했다. JSON·SSE 비교 630건과 실제 HTTP 스모크에서 취소, 조기 종료, 재시도, 부분 답변과 기록을 확인했다. |
| 3. Wiki·Knowledge·검색 | 스키마, 문서·리비전, 폴더, KB ZIP, 색인 대기열과 가져오기 작성·검수·저장을 분리했다. ZIP v1·v2·v3, 중단 후 재개, 검색 예산을 확인했다. 같은 LanceDB 입출력을 재생한 124건에서 변경 전후의 결과, 순위, 추적 정보가 일치했다. |
| 4. Agentic | 입력, 런타임·스레드, 메모리 준비, 턴 이벤트와 결과 저장 책임을 분리했다. 실제 Codex 런타임의 로컬 제공자 fixture, Goal·승인·취소와 SQLite 재열기, 루프백 SSH 전송을 확인했다. |
| 5. 렌더러 | Knowledge 동작과 CSS를 나누고, Chat 입력·스크롤, Agentic 표시, Admin MCP 토글, Markdown 인용·찾기·복사·다이어그램을 정리했다. Chrome 대화 스모크와 실제 Electron 레이아웃을 실행했다. 4개 화면, 2개 테마, 4개 창 크기와 기존 원문의 읽기 전용 인용 모달을 확인했다. |
| 6. 패키징 | 대상별 네이티브 의존성 선택과 패키지 목록 검사 코드를 공통화했다. 새 Windows ZIP과 Linux AppImage에서 내장 문서 16개를 가져왔다. 두 앱에서 기존 SQLite 기록과 Wiki를 열고 신규 리비전을 저장한 뒤, 재시작과 LanceDB 검색을 확인했다. 패키지 내부 Codex를 각각 기동했고 Serena ZIP 설치, 도구 23개 탐색, TypeScript·Python 심볼과 참조 조회를 확인했다. |

`src/ipc.ts`는 3,728줄에서 2,331줄, `src/wikiStore.ts`는 8,549줄에서 4,952줄, `src/agentic/codexRunService.ts`는 681줄에서 247줄, Markdown 뷰어는 2,233줄에서 995줄로 줄었다. 새 파일을 포함한 변경 제품 소스의 합계는 55,836줄에서 57,060줄이다. 줄 수는 파일 끝의 공백을 제외해 집계했다.

locked 검색 평가의 전체 품질·지연 하한은 변경 전후 모두 통과했다. 언어별 `en-en` nDCG 하한은 양쪽 모두 미달해 locked 평가의 종료 코드는 1이었다. 동일한 이전 코드끼리 반복했을 때도 LanceDB 후보와 일부 순위가 달라져, 동일 입출력을 재생한 비교를 함께 기록했다. DuckDuckGo MCP의 단위 및 빌드 검사는 통과했고, 실시간 검사는 두 번 모두 HTTPS 검색 결과를 받지 못했다. 외부 모델·SSH 계정으로 접속하는 검사는 연결 정보가 필요한 상태다.

후속 검사에서 재빌드 시 같은 시각으로 등록된 벡터 작업이 무작위 ID에 따라 다른 Q8 배치로 묶이는 것을 확인했다. 동률을 문서 경로로 정렬하고, 일반 질의에서 BM25와 벡터 채널이 함께 찾은 BM25 1위 한 건만 설정된 코사인 거리 안에서 앞당겼다. 평가 문항과 합격 기준을 유지한 두 차례 새 인덱스에서 검색 결과 점수가 모두 일치했다. `en-en` Hit@5는 90%, nDCG@5는 0.7192였고, 모든 locked 기준을 통과했다. 일반 검색 576회도 모든 기준과 Top5·문맥 포함 검사를 통과했다. 일반 검색 Top1은 531회에서 528회로 바뀌었다.

DuckDuckGo MCP는 동일한 요청에 `/html`이 HTTP 202 챌린지를, HTML 양식의 POST 주소인 `/html/`이 HTTP 200 검색 결과를 반환했다. 패키지의 검색 주소를 수정한 뒤 기존 실시간 스모크에서 HTTPS 결과, 공개 페이지 조회, 루프백 주소 차단을 확인했다.
