# QS Test Spec v0.9 - 개인 기록 (Private Archive)

> 과거 검증 기록: 아래 버전·PASS·명령은 2026-08-01 당시 기준이며 제거된 vector 전용 smoke도 포함합니다. 현행 실행 방법은 [검증 안내](docs/testing.md), 현재 동작은 [기술 사양](spec.md)을 따릅니다.

- 기준일: 2026-08-01
- 기준 구현: `personal-archive-desktop 0.6.23`
- 기준 문서: `prd.md`
- 목적: 현재 코드와 실제 실행 결과를 기준으로 회귀 범위를 다시 고정한다.

## 1. 테스트 전략

현재 저장소의 품질 기준은 아래 6층으로 본다.

- 정적/모듈 검증
  - 설정 검증, IPC 계약, 보안 플래그, context assembler, embedder
- 로컬 smoke
  - Wiki 저장소, raw source, Markdown folder import, KB ZIP, vector/RAG, 지식 정리
- Electron 실동작 검증
  - Chat/Agentic/Knowledge/Admin 화면 진입, 첨부, HTML preview, 설정 저장, 스레드/지식 목록 반영
- Agentic 실동작 검증
  - 대화별 model lock, step별 transcript, TODO evidence, approval resume, session DB event 보존
- Process/lifecycle 검증
  - reusable RAG worker, MCP/embedding/vector utility process, scoped cancellation, graceful shutdown
- 외부 통합 검증
  - Open WebUI 연동, 실제 upstream 모델 목록/채팅

## 2. 2026-08-01 Agentic 기준선

v0.6.23의 Agentic 회귀 기준은 thread model invariant, persistent session/recovery와 streaming event가 renderer에서 step별 transcript/TODO evidence로 복원되는지 함께 확인하는 것이다.

실행 완료 기준:

- `npm run smoke:agentic-rendering`
- `npm run smoke:agentic-workspace-ui`
- `npm run smoke:agentic-session-db`
- `npm run smoke:agentic-runtime-loop`
- `npm run smoke:agentic-file-tools`
- `npm run smoke:agentic-recovery-repeat`
- `npm run smoke:agentic-docs`
- `npm run smoke:agentic-slash-commands`
- `npm run smoke:agentic-mcp-management`
- `npm run smoke:mcp-process-manager`

검증 메모:

- `reasoning_delta`는 step별 Markdown reasoning segment로만 렌더링되고 일반 answer output에 섞이면 안 된다.
- `tool_start`와 `tool_result`는 각각 folded command/result segment로 렌더링한다.
- approval은 좌측 별도 panel이 아니라 assistant message 안의 compact segment로 표시한다.
- failed run이어도 이미 받은 reasoning/command/result는 유지하고 `run.finalText` 또는 `run.error`를 error segment로 표시한다.
- session DB는 streaming delta를 coalesce한 뒤 cap을 적용해 긴 reasoning/text의 앞부분과 마지막 chunk를 보존한다.
- Admin `Always allow approvals`를 켠 새 run은 file/terminal/process tool approval을 요구하지 않는다.
- 첫 run의 model은 thread에 고정되고 follow-up/resume에서 다른 model을 요청하면 거부된다.
- `/misra`는 Private Airgap Docs MCP와 `/standards/misra` library로 route를 제한한다.
- MCP request scope가 닫혀도 공유 stdio server connection과 discovery cache는 유지된다.

## 3. 2026-08-01 실행 기준선

실행 완료:

- `npm run smoke:provider:validate`
- `npm run smoke:paths`
- `npm run smoke:job-manager`
- `npm run smoke:ipc-contract`
- `npm run smoke:electron-security`
- `npm run smoke:history`
- `npm run smoke:config`
- `npm run smoke:logger`
- `npm run smoke:context`
- `npm run smoke:prompt-resources`
- `npm run smoke:wiki-store`
- `npm run smoke:wiki-raw-ingest`
- `npm run smoke:wiki-import-folder`
- `npm run smoke:wiki-kb-zip`
- `npm run smoke:wiki-query`
- `npm run smoke:wiki-rag-worker`
- `npm run smoke:wiki-vector-sync`
- `npm run smoke:knowledge-wiki-ui`
- `npm run smoke:agentic-docs`
- `npm run smoke:chat-attachments`
- `npm run smoke:conversation-find`
- `npm run smoke:html-preview`
- `npm run smoke:main-lifecycle`
- `npm run smoke:graceful-embedding-shutdown`
- `npm run smoke:wiki-vector-drain-process`

실행 메모:

- 예전 Document/Code KB 스크립트는 현재 Wiki/Knowledge smoke로 대체되었다.
- `smoke:openwebui:e2e`는 `OPENWEBUI_TOKEN` 부재로 이번 기준선에서 제외했다.
- 사용자 화면 기준 주요 view는 `Chat`, `Agentic`, `Knowledge`, `Admin`이다.
- SQLite 기반 smoke 중 Electron ABI가 필요한 경로는 npm script의 `run-electron-node.js` wrapper를 기준으로 본다.
- `smoke:all`은 빠른 회귀 묶음이며 실제 LLM, real model download, packaged DuckDuckGo network 검증은 별도 명령으로 분리한다.
- `smoke:chat-attachment-paste-ui`의 EOF hold 구간은 terminal SSE frame과 renderer 완료 처리 사이의 짧은 timing window를 관찰한다. 2026-08-01 검증에서 `중지` 대신 이미 `보내기`로 복귀한 일시 실패가 1회 있었고 단독 재실행은 통과했다. Provider는 upstream EOF가 아니라 terminal frame에서 local response를 끝낼 수 있으므로 이 assertion은 안정화 대상이다.
- `smoke:agentic-completion-ui`는 preload API 확인 후 고정 1초만 기다리고 Agentic navigation을 클릭한다. `smoke:all` 누적 부하에서 renderer app script와 event listener 설치가 늦어지면 `agentic_view_visible` timeout이 날 수 있으며, 2026-08-01 단독 재실행은 통과했다. Nav element와 renderer readiness를 조건으로 기다리도록 smoke harness를 보강해야 한다.

## 4. 자동화 커버리지 매핑

### 4.1 Provider/API

- `smoke:provider:validate`
  - 요청 body validation
  - metadata strip
  - KB 선택 우선순위
  - top-k clamp
  - rate limiter

- `smoke:provider`
  - 비스트림 채팅
  - 스트림 채팅
  - invalid key
  - `n > 1`
  - content-part array
  - invalid stop/max_tokens/temperature/top_p
  - header KB not found

### 4.2 Knowledge Raw/Wiki

- `smoke:wiki-store`
  - Wiki/Raw SQLite schema, FTS/trigram, folder/tree, revision, source link

- `smoke:wiki-raw-ingest`
  - raw source 추가, immutable update 차단, replace revision, split-required

- `smoke:wiki-import-folder`
  - Markdown folder import, frontmatter, relative link rewrite, overwrite/skip/rename

- `smoke:wiki-kb-zip`
  - raw/wiki 계층, manifest, source link/evidence hash를 포함한 ZIP export/import

- `smoke:wiki-materialize`
  - raw source를 Wiki draft로 변환하고 evidence/source link contract를 검증

### 4.3 Wiki/RAG 검색

- `smoke:wiki-query`
  - Wiki-only 기본 검색, BM25/trigram/semantic/graph merge, citation 반환

- `smoke:wiki-rag-worker`
  - Workspace RAG worker가 approved Wiki page만 기본 context로 주입

- `smoke:wiki-vector-sync`
  - Wiki page vector queue, raw source vector skip, rebuild/retry

- `smoke:rag-eval-suite`
  - Wiki RAG 응답 품질 회귀와 context selection

- `smoke:citation-audit`
  - citation ID, missing citation, factual sentence coverage 요약

### 4.4 Shell/Runtime

- `smoke:paths`
  - data root 계산
  - data layout 생성

- `smoke:config`
  - 설정 validation

- `smoke:history`
  - shared SQLite의 history thread/message/UI state 저장

- `smoke:logger`
  - 회전 로그

- `smoke:job-manager`
  - job 상태/결과/history

- `smoke:ipc-contract`
  - preload invoke와 ipcMain handler 일치

- `smoke:electron-security`
  - Electron 보안 기본값

- `smoke:context`
  - context hit relevance filtering과 deterministic output

- `smoke:main-lifecycle`, `smoke:graceful-embedding-shutdown`
  - Provider/IPC/utility process/LanceDB/SQLite 종료 순서와 renderer 진행 표시

- `smoke:mcp-process-manager`
  - MCP utility process connection reuse, config reconcile, scope cancel, crash recovery

- `smoke:wiki-vector-drain-process`
  - automatic `after_commit` vector drain utility process와 shutdown

### 4.5 Agentic

- `smoke:agentic-rendering`
  - `agenticRunTranscriptSegments()` 기반 segment builder
  - step별 reasoning Markdown 렌더링
  - command/result folded 기본 상태
  - debug stream parity와 final text 중복 방지
  - failed run final error segment 보존

- `smoke:agentic-workspace-ui`
  - Agentic 화면 진입과 workspace 선택 흐름
  - output bottom sticky 유지
  - approval panel 위치와 실행 버튼 상태

- `smoke:agentic-session-db`
  - `runs.events_json` 저장
  - streaming delta coalesce 후 retention cap 적용
  - 긴 reasoning/text head/tail 보존

- `smoke:agentic-runtime-loop`
  - tool loop 진행
  - recovery 반복 한도
  - `Always allow approvals` 설정 전달

- `smoke:agentic-file-tools`
  - read/write/patch tool preflight
  - write 후 read-back 검증
  - stale file guard

- `smoke:agentic-recovery-repeat`
  - `empty_response`, `invalid_tool`, `artifact_incomplete` 반복 복구
  - 같은 오류 반복 시 중단 메시지 표면화

- `smoke:agentic-slash-commands`
  - `/plan`, `/구현`, `/debug`, `/review`, `/delegate`, `/design`, `/misra` 정규화와 route

- `smoke:agentic-mcp-management`
  - ZIP/manifest/manual server 등록과 enable/edit/remove IPC

## 5. 기능 시험 항목

아래 TC는 자동화 여부와 무관하게 계속 유지해야 하는 시험 범위다.

### QS-ELEC-001 Renderer 격리 확인

- 목적: renderer에서 Node 직접 접근이 차단되는지 확인한다.
- 절차:
  1. 앱 실행
  2. DevTools console에서 `typeof require`, `typeof process`, `window.require?.('fs')` 확인
- 기대결과:
  - direct Node API 접근이 불가하다.
  - 앱 크래시가 없다.
- 자동화 기준:
  - `smoke:electron-security`

### QS-ELEC-002 외부 링크 allowlist 확인

- 목적: 허용 origin 외에는 외부 브라우저로 열리지 않음을 확인한다.
- 절차:
  1. `ALLOWED_EXTERNAL_ORIGINS` 미설정 상태에서 외부 링크 클릭
  2. 허용 origin 설정 후 동일 링크 클릭
- 기대결과:
  - 미허용 origin은 열리지 않는다.
  - 허용 origin만 `shell.openExternal`로 열린다.

### QS-PATH-001 실행 모드별 데이터 루트 확인

- 목적: `dirname(process.execPath)/data` 규칙이 실행 형태에 따라 일관되게 적용되는지 확인한다.
- 절차:
  1. Node smoke 스크립트 실행
  2. `npm run start` 실행
  3. 패키지 앱 실행
- 기대결과:
  - 규칙 자체는 동일하다.
  - 실제 절대경로는 실행 바이너리에 따라 달라진다.
- 자동화 기준:
  - `smoke:paths`

### QS-ELEC-003 Electron 네이티브 모듈 ABI 확인

- 목적: Node smoke와 별개로 Electron 런타임에서 `better-sqlite3`가 실제 로드되는지 확인한다.
- 절차:
  1. `npm run start` 실행
  2. 로그에서 `better-sqlite3 ABI mismatch under Electron` 여부 확인
  3. 필요 시 `npm run rebuild:native` 후 재실행
- 기대결과:
  - 경고 없이 SQLite 경로가 활성화된다.
  - 경고가 있으면 fallback 동작으로 분류하고 릴리스 블로커 여부를 판단한다.

### QS-ELEC-004 HTML preview 격리와 종료 lifecycle

- 목적: 실행 가능한 HTML preview와 장기 실행 process가 Electron 보안/종료 경계를 벗어나지 않는지 확인한다.
- 절차:
  1. Markdown HTML code block에서 preview를 연다.
  2. 외부 HTTP request, redirect, 새 창과 permission을 시도한다.
  3. MCP, embedding 또는 vector drain이 준비된 상태에서 앱 종료를 요청한다.
- 기대결과:
  - preview는 별도 sandbox/partition에서 열리고 Node/preload bridge가 없다.
  - `data:`, `blob:`, `about:` 이외 request와 redirect, 새 창, permission이 차단된다.
  - 종료 진행 상태가 표시되고 Provider, jobs, utility process, DB가 제한 시간 안에 정리된다.
- 자동화 기준:
  - `smoke:html-preview`
  - `smoke:main-lifecycle`
  - `smoke:graceful-embedding-shutdown`

### QS-PROV-001 `/v1/models` fallback 응답

- 목적: upstream 미설정 시 fallback 모델 목록을 반환하는지 확인한다.
- 절차:
  1. upstream base URL 미설정
  2. `GET /v1/models` 호출
- 기대결과:
  - HTTP 200
  - 최소 1개 모델
  - 기본 모델 ID가 응답 data에 포함된다.

### QS-PROV-002 비스트리밍 채팅

- 목적: `chat.completion` 계약을 지키는지 확인한다.
- 절차:
  1. `stream=false` 요청
- 기대결과:
  - HTTP 200
  - `object=chat.completion`
  - `choices[0].message.role=assistant`
- 자동화 기준:
  - `smoke:provider`

### QS-PROV-003 스트리밍 채팅

- 목적: SSE chunk와 `[DONE]` 종료를 확인한다.
- 절차:
  1. `stream=true` 요청
- 기대결과:
  - HTTP 200
  - `chat.completion.chunk` 이벤트가 1개 이상 온다.
  - 마지막에 `[DONE]`이 온다.
- 자동화 기준:
  - `smoke:provider`

### QS-PROV-004 요청 validation

- 목적: 미지원 파라미터와 잘못된 타입을 거부하는지 확인한다.
- 절차:
  1. `n=2`
  2. 잘못된 `stop`
  3. `max_tokens=0`
  4. `temperature=3`
  5. `top_p=0`
- 기대결과:
  - 적절한 `400`과 오류 코드가 반환된다.
- 자동화 기준:
  - `smoke:provider`
  - `smoke:provider:validate`

### QS-AGENTIC-001 step별 reasoning transcript

- 목적: Agentic reasoning이 step별로 분리되어 Markdown으로 보이는지 확인한다.
- 절차:
  1. `step_start -> reasoning_delta -> step_text_delta -> tool_start -> tool_result -> step_start -> reasoning_delta` synthetic event를 렌더링한다.
  2. DOM에서 `data-agentic-segment-kind="reasoning"` 개수와 step 값을 확인한다.
  3. reasoning 안의 heading/list/code span Markdown DOM을 확인한다.
- 기대결과:
  - step 1 reasoning과 step 2 reasoning이 각각 별도 block이다.
  - reasoning text가 `agentic-live-output` 일반 답변 본문에 섞이지 않는다.
- 자동화 기준:
  - `smoke:agentic-rendering`

### QS-AGENTIC-002 command/result folded 렌더링

- 목적: 모델 명령과 tool 결과가 답변/추론과 분리되어 접힌 상태로 표시되는지 확인한다.
- 절차:
  1. `tool_start`, `tool_result` event를 포함한 run을 렌더링한다.
  2. command/result segment의 `details` open 상태를 확인한다.
- 기대결과:
  - command/result는 기본 collapsed이다.
  - 펼치면 tool 이름, call id, input/output을 확인할 수 있다.
- 자동화 기준:
  - `smoke:agentic-rendering`

### QS-AGENTIC-003 approval과 Always allow

- 목적: 승인 대기와 Always allow 설정이 UI/런타임 양쪽에서 일치하는지 확인한다.
- 절차:
  1. approval이 필요한 write 또는 terminal tool을 실행한다.
  2. approval panel이 assistant message 안에 표시되는지 확인한다.
  3. Admin `Always allow approvals`를 켠 새 run에서 같은 tool을 실행한다.
- 기대결과:
  - 기본 정책에서는 compact approval panel과 승인/거절 버튼이 보인다.
  - 승인 대기 중에는 run이 종료된 것처럼 보이지 않는다.
  - Always allow가 켜진 새 run에서는 approval 없이 tool이 실행된다.
- 자동화 기준:
  - `smoke:agentic-workspace-ui`
  - `smoke:agentic-runtime-loop`

### QS-AGENTIC-004 session DB event 보존

- 목적: 긴 stream에서도 reasoning/text chunk가 저장 cap 때문에 유실되지 않는지 확인한다.
- 절차:
  1. 650개 이상의 streaming chunk를 가진 run event를 저장한다.
  2. `runs.events_json`에서 첫 chunk와 마지막 chunk가 모두 복원되는지 확인한다.
- 기대결과:
  - merge 가능한 delta가 coalesce된 뒤 cap이 적용된다.
  - 완료/실패 final text가 transcript와 함께 보존된다.
- 자동화 기준:
  - `smoke:agentic-session-db`

### QS-AGENTIC-005 대화별 모델 잠금

- 목적: Agentic thread가 첫 run의 model을 follow-up과 approval resume까지 일관되게 사용하는지 확인한다.
- 절차:
  1. 새 Agentic 대화에서 model A를 선택하고 첫 run을 시작한다.
  2. 같은 thread에서 model B로 follow-up 또는 resume을 요청한다.
  3. `새 대화`에서 model B를 선택한다.
- 기대결과:
  - 첫 run 뒤 model selector가 잠기고 thread/session/workspace history에 model A가 저장된다.
  - 같은 thread의 model B 요청은 `agentic_thread_model_mismatch`로 거부된다.
  - 새 thread에서는 model B를 선택할 수 있다.
- 자동화 기준:
  - `smoke:agentic-workspace-ui`
  - `smoke:agentic-workspace-history`
  - `smoke:agentic-approval-resume`

### QS-AGENTIC-006 MCP persistent lifecycle

- 목적: 여러 consumer가 MCP 연결을 재사용하고 요청 취소·설정 변경·crash를 올바르게 분리하는지 확인한다.
- 절차:
  1. mock stdio MCP를 활성화하고 Admin status, Agentic call, Chat RAG를 순서대로 실행한다.
  2. 한 request scope를 취소한 뒤 다음 MCP call을 실행한다.
  3. server 설정을 변경하고 utility process를 비정상 종료한 뒤 다시 호출한다.
- 기대결과:
  - 설정이 같으면 connection/discovery cache를 재사용한다.
  - scope 취소는 해당 pending RPC만 중단한다.
  - 설정 변경은 영향받은 server만 reconcile한다.
  - crash 시 inline fallback 없이 진행 중 요청이 실패하고 다음 요청이 새 process를 시작한다.
- 자동화 기준:
  - `smoke:agentic-mcp`
  - `smoke:agentic-mcp-management`
  - `smoke:mcp-process-manager`
  - `smoke:mcp-rag`

### QS-PROV-005 KB 선택 우선순위

- 목적: KB 선택이 header > body > default 순서로 적용되는지 확인한다.
- 절차:
  1. header와 body에 서로 다른 KB ID를 넣는다.
  2. body만 넣는다.
  3. 둘 다 빼고 default를 본다.
- 기대결과:
  - header가 최우선이다.
  - 없으면 body, 그다음 default다.
- 자동화 기준:
  - `smoke:provider:validate`

### QS-PROV-006 upstream 미설정 mock 응답

- 목적: upstream 미설정 상태에서 앱이 죽지 않고 mock 응답을 반환하는지 확인한다.
- 절차:
  1. Admin에서 base URL 비움
  2. Chat에서 질문 전송
- 기대결과:
  - 채팅이 성공한다.
  - mock 응답 문구가 저장된다.

### QS-WORK-001 스레드 생성과 전환

- 목적: 스레드 생성, 목록 갱신, 검색이 정상 동작하는지 확인한다.
- 절차:
  1. 새 대화 생성
  2. 서로 다른 질문 2개 전송
  3. 사이드바에서 스레드 검색/전환
- 기대결과:
  - 새 스레드가 목록 최상단에 보인다.
  - 최근 메시지 preview가 표시된다.
  - 전환 시 해당 스레드 메시지만 보인다.

### QS-WORK-002 모델 목록 새로고침

- 목적: Chat 모델 목록이 저장된 upstream config와 동기화되는지 확인한다.
- 절차:
  1. Admin에서 Base URL과 기본 model을 저장한다.
  2. 재시작하지 않고 Chat으로 돌아온다.
  3. 모델 목록을 새로고침한다.
- 기대결과:
  - 저장된 upstream 설정과 현재 profile token이 즉시 적용된다.
  - upstream 연결 시 원격 모델 목록이 나온다.
  - 연결 실패 시 fallback 모델 정보로 내려간다.
- 자동화 기준:
  - `smoke:chat-model-sync`

### QS-WORK-003 대화 압축 fallback

- 목적: 긴 대화로 payload가 커질 때 요약 fallback이 동작하는지 확인한다.
- 절차:
  1. Provider body max를 낮춘 별도 테스트 설정 사용
  2. 긴 대화를 누적한 뒤 새 질문 전송
- 기대결과:
  - 첫 시도 실패 후 이전 대화가 system summary로 압축된다.
  - 최종 요청은 성공한다.
- 자동화 기준:
  - `smoke:rag-upstream-prompt-budget`
  - `smoke:long-prompt-rendering`

### QS-WORK-004 Chat 세션 제어 확인

- 목적: Chat의 노출 세션 제어가 현재 RAG/Wiki 중심 UI와 맞는지 확인한다.
- 절차:
  1. Chat 화면 확인
- 기대결과:
  - 모델 선택, `Stream`, `RAG`, `Wiki Top-K`, preset 제어가 보인다.
  - 예전 Code KB용 `codeTopK` 제어는 보이지 않는다.
- 자동화 기준:
  - `smoke:workspace-ui`

### QS-WORK-005 Chat/Agentic 파일 첨부

- 목적: image/text attachment의 입력 제한, 전송, 저장과 history 복원이 일치하는지 확인한다.
- 절차:
  1. PNG/JPEG/WEBP와 text/code file을 선택하거나 clipboard에서 붙여넣는다.
  2. 4개 초과, 8 MiB 초과 image, 1 MiB 초과 text, binary file을 각각 시도한다.
  3. 첨부 요청을 전송하고 thread를 다시 연다.
- 기대결과:
  - 최대 4개만 허용하고 중복 clipboard image를 제거한다.
  - image는 축소 후 `data/attachments/chat/`에 content hash로 저장된다.
  - text는 `<attached_file>` block으로 prompt에 들어간다.
  - Chat attachment 요청은 RAG가 disabled이고 history에 안전한 metadata가 남는다.
- 자동화 기준:
  - `smoke:chat-attachments`
  - `smoke:chat-attachment-paste-ui`
  - `smoke:agentic-workspace-ui`

### QS-WORK-006 대화 내 찾기

- 목적: Chat과 Agentic transcript에서 현재 검색 결과를 keyboard와 button으로 이동할 수 있는지 확인한다.
- 절차:
  1. 같은 단어가 여러 번 포함된 Chat/Agentic 대화를 연다.
  2. `찾기`를 열고 검색어를 입력한다.
  3. Enter/Shift+Enter와 이전/다음 버튼을 사용한다.
- 기대결과:
  - match count와 active index가 갱신된다.
  - active match가 scroll 영역에 표시된다.
  - 닫으면 highlight와 검색 state가 정리된다.
- 자동화 기준:
  - `smoke:conversation-find`

### QS-WIKI-001 raw source 추가와 교체

- 목적: raw source가 원본 보관층으로 추가되고 직접 update 대신 replace revision으로 교체되는지 확인한다.
- 절차:
  1. Knowledge > Raw에서 새 source를 추가한다.
  2. 같은 path의 원본 본문을 저장한다.
  3. 큰 원본을 추가해 split-required 흐름을 확인한다.
- 기대결과:
  - raw source는 `layer=raw`, `immutable=1`로 저장된다.
  - 교체 시 path는 유지되고 `source_revision`과 hash가 갱신된다.
  - split-required source는 자동 저장되지 않는다.
- 자동화 기준:
  - `smoke:wiki-raw-ingest`

### QS-WIKI-002 Wiki page와 folder 관리

- 목적: Wiki page CRUD, folder/tree, source link, revision 관리가 정상 동작하는지 확인한다.
- 절차:
  1. Knowledge > Wiki에서 page와 folder를 생성한다.
  2. page 수정, 이동, 삭제, folder rename/delete를 수행한다.
  3. raw source와 연결된 Wiki page를 만든다.
- 기대결과:
  - FTS/trigram index와 revision이 갱신된다.
  - source link count와 linked path가 양쪽 목록에 반영된다.
  - traversal path와 허용 범위 밖 경로는 거부된다.
- 자동화 기준:
  - `smoke:wiki-store`
  - `smoke:wiki-management`

### QS-WIKI-003 Markdown folder import

- 목적: Markdown 폴더를 Wiki page로 가져오고 frontmatter/link/conflict 정책을 보존하는지 확인한다.
- 절차:
  1. `.md` 파일이 있는 폴더를 선택한다.
  2. overwrite, skip, rename 정책을 각각 실행한다.
  3. 상대 Markdown link와 H1/title/frontmatter를 확인한다.
- 기대결과:
  - 가져온 문서는 `wiki/<target>/...` 경로에 생성된다.
  - frontmatter title, summary, category, tags가 반영된다.
  - 내부 상대 링크는 Wiki link로 rewrite된다.
- 자동화 기준:
  - `smoke:wiki-import-folder`

### QS-WIKI-004 KB ZIP export/import

- 목적: raw source와 Wiki page를 복원 가능한 ZIP bundle로 내보내고 가져오는지 확인한다.
- 절차:
  1. raw source와 source-linked Wiki page를 만든다.
  2. KB ZIP을 내보낸 뒤 새 data root로 가져온다.
  3. 동일 path를 가진 bundle을 overwrite로 다시 가져온다.
- 기대결과:
  - ZIP에는 `kb-export.json`, `raw/**/*.md`, `wiki/**/*.md`만 포함된다.
  - 복원된 Wiki source link와 evidence hash는 복원된 raw revision/hash를 가리킨다.
  - path traversal, 잘못된 manifest, unsupported schema는 거부된다.
- 자동화 기준:
  - `smoke:wiki-kb-zip`

### QS-WIKI-005 raw source LLM materialize

- 목적: raw source를 편집 가능한 Wiki draft로 정리하고 저장 전 검토 단계를 유지하는지 확인한다.
- 절차:
  1. Raw source에서 `LLM으로 정리`를 실행한다.
  2. 생성된 target path, title, tags, summary, body, evidence를 수정한다.
  3. `정리된 내용을 Wiki로 저장`을 누른다.
- 기대결과:
  - 결과는 즉시 저장되지 않고 renderer의 preview/editor로 먼저 표시된다.
  - 저장된 Wiki page는 `wiki/sources/<slug>.md` 계열 경로와 source link/evidence를 가진다.
  - materialize 기준 raw hash가 달라졌으면 conflict를 표시한다.
- 자동화 기준:
  - `smoke:wiki-materialize`

### QS-WIKI-006 Wiki query와 Workspace RAG

- 목적: 기본 RAG가 approved Wiki page만 검색하고 raw source를 바로 답변 근거로 쓰지 않는지 확인한다.
- 절차:
  1. 동일 키워드를 가진 raw source와 Wiki page를 만든다.
  2. Chat에서 Wiki RAG 질문을 실행한다.
  3. `/v1/wiki/query`를 loopback에서 호출한다.
- 기대결과:
  - 기본 검색 결과는 Wiki layer 문서로 제한된다.
  - 답변에는 citation과 context trace가 포함된다.
  - raw source는 직접 Wiki page로 만들거나 materialize 후에만 기본 답변 근거가 된다.
- 자동화 기준:
  - `smoke:wiki-query`
  - `smoke:wiki-rag-worker`

### QS-WIKI-007 Semantic vector와 fallback

- 목적: 기본 `after_commit` vector sync와 LanceDB/embedding fallback 상태가 올바른지 확인한다.
- 절차:
  1. semantic vector를 켠 상태에서 Wiki page를 생성/수정한다.
  2. 별도 수동 drain 없이 queue가 자동 처리되는지 확인한다.
  3. vector retry와 rebuild를 실행한다.
  4. LanceDB 또는 embedding provider가 없을 때 상태를 확인한다.
- 기대결과:
  - Wiki page는 vector queue에 들어가고 raw source는 기본 vector 대상에서 제외된다.
  - 반복 수정은 같은 문서의 queue row로 coalesce된다.
  - `after_commit` 모드에서는 vector drain utility process가 queue를 자동 소비한다.
  - unavailable 환경은 failed/skipped로 정리되고 앱 기능 전체를 중단하지 않는다.
- 자동화 기준:
  - `smoke:wiki-vector-sync`
  - `smoke:wiki-vector-drain-process`
  - `smoke:wiki-vector-lancedb-missing`

### QS-KNOW-001 Knowledge library reader와 지식 추가

- 목적: Knowledge의 Wiki reader, 반응형 문서 탐색, `문서 정보`, `지식 추가` workspace와 재개 가능한 job 상태가 하나의 흐름으로 동작하는지 확인한다.
- 절차:
  1. 1440px에서 Knowledge > Wiki를 열고 기본 232px 문서 탐색기에서 검색한다.
  2. 검색 결과를 `ArrowUp`/`ArrowDown`으로 이동하고 `Enter`로 선택한 뒤 `Escape`로 결과를 닫는다.
  3. 문서를 읽고 편집·저장한 뒤 `문서 정보` drawer를 열어 Source, backlink/outlink, revision, claim/evidence, lint를 확인하고 닫는다.
  4. 1180px 미만에서 문서 목록 drawer를 열고, 760px 이하에서 목록/문서 전환을 확인한다.
  5. Sources로 전환해 raw-only 조회를 확인한 뒤 `지식 추가`에서 텍스트 파일 또는 붙여넣기를 선택한다.
  6. Source 검토 → 정리 → Wiki 초안 검토를 진행하고, 중간에 workspace를 닫았다 다시 열어 job을 재개한다.
- 기대결과:
  - 1440px에서는 Wiki reader가 화면 대부분을 사용하고 232px 탐색기가 유지된다.
  - 1180px 미만에서는 탐색기가 overlay drawer이며, 760px 이하에서는 목록과 문서가 동시에 겹치지 않는다.
  - 키보드 검색 선택 후 reader loading 상태가 먼저 보이고, `문서 정보`를 닫으면 열기 버튼으로 focus가 복원된다.
  - Sources 결과는 raw-only이며 승인 Wiki 대신 기본 RAG 근거로 사용되지 않는다. 검색창은 하나이며 원본은 읽기로 열린다. `수정 → 저장` 후 변경한 Markdown이 표시된다.
  - 기본 목록은 가로로 넘치지 않고, 열 조절선은 실제 셀 경계에 맞는다. 두 테마에서 요약 텍스트 대비는 4.5:1 이상이다.
  - `smoke:knowledge-layout-ui`로 390~1586px의 목록·reader·Source와 Chat·Agentic·Admin의 CSS 영향을 확인한다.
  - Wiki 초안은 검토 전 저장되지 않고, 진행 중 job은 phase/progress/stats/error와 함께 재개된다.
  - reader의 Markdown table header/body와 `문서 정보`, `지식 추가` surface는 literal white가 아닌 dark theme token을 사용한다.
  - 완료 후 문서 목록과 detail pane이 갱신된다.
- 자동화 기준:
  - `smoke:knowledge-library-reader-ui`
  - `smoke:knowledge-add-data-flow-ui`
  - `smoke:knowledge-wiki-ui`
  - `smoke:knowledge-kb-lifecycle-ui`
  - `smoke:job-manager`

### QS-ADMIN-001 설정 저장과 hot reload/restartRequired

- 목적: hot reload 가능한 설정과 재시작이 필요한 설정의 applied 상태가 정확히 분리되는지 확인한다.
- 절차:
  1. Admin에서 upstream base URL/model, RAG 또는 Agentic 설정을 변경하고 저장한다.
  2. 재시작 없이 Chat/Agentic에서 변경값을 사용한다.
  3. config file에서 Provider listen host/port, Wiki storage 또는 logging 설정을 변경한 뒤 상태를 확인한다.
- 기대결과:
  - upstream, API path, Provider request limit/timeout/rate, RAG와 Agentic 설정은 저장 직후 applied 상태에 반영된다.
  - Provider listen host/port, Wiki storage와 logging처럼 시작 시 구성되는 값이 달라지면 saved/applied 차이와 `pendingRestart`가 표시된다.
- 자동화 기준:
  - `smoke:config`
  - `smoke:chat-model-sync`

### QS-ADMIN-002 토큰 즉시 적용

- 목적: 암호화 토큰 저장 뒤 현재 profile의 runtime credential이 즉시 갱신되는지 확인한다.
- 절차:
  1. token 저장
  2. Admin 모델 동기화
  3. 재시작하지 않고 Chat과 Knowledge 경로에서 upstream 요청
- 기대결과:
  - token file과 Admin token metadata가 갱신된다.
  - 현재 applied profile과 일치하면 모델 동기화, Chat, Knowledge 요청에 즉시 적용된다.
  - 다른 profile의 token 저장은 현재 applied profile credential을 바꾸지 않는다.

### QS-ADMIN-003 UI 비노출 설정 확인

- 목적: Provider host/port/body max/rate limit/profileId가 현재 Admin UI에 없음을 회귀로 고정한다.
- 절차:
  1. Admin 화면 확인
- 기대결과:
  - 위 5개 항목은 폼에 없다.
  - 변경이 필요하면 config file 수동 편집이 필요하다.

### QS-DATA-001 시크릿 저장 형식

- 목적: provider key와 upstream token이 암호화 blob로 저장되는지 확인한다.
- 절차:
  1. 앱 실행 후 provider key 생성
  2. token 저장
  3. `data/secrets/*.bin` 확인
- 기대결과:
  - plain text가 아니라 `local_aes_gcm_v1` JSON blob가 기록된다.

### QS-DATA-002 로그 회전

- 목적: 로그가 최대 파일 수를 넘기지 않고 회전되는지 확인한다.
- 절차:
  1. 작은 rotateMaxBytes로 다량 로그 생성
- 기대결과:
  - `app.log`, `app.log.1`, `app.log.2`...만 남고 max를 넘는 파일은 없다.
- 자동화 기준:
  - `smoke:logger`

### QS-HIST-001 히스토리 저장

- 목적: thread별 메시지와 UI state가 공유 SQLite DB에 저장되는지 확인한다.
- 절차:
  1. 질문/응답 2쌍 생성
  2. `history:list`, `history:meta` 확인
  3. `data/llm_wiki.sqlite`의 `history_threads`, `history_messages`, `history_ui` 확인
- 기대결과:
  - `thread_id`, `role`, `content`, `created_at`, `metadata_json`이 저장된다.
  - 기존 `chat-history.json`이 있으면 한 번 migration된 뒤 SQLite가 기준 저장소가 된다.
- 자동화 기준:
  - `smoke:history`

## 6. 종료 기준

- P0/P1 결함 0건
- 자동화 smoke 전체 통과
- Electron 실기동 스모크 통과
- Open WebUI 연동이 필요한 릴리스는 `smoke:openwebui:e2e` 추가 통과
- Known issue로 남기는 항목은 문서와 릴리스 노트에 명시
