# QS Test Spec v0.8 - Local RAG Electron

- 기준일: 2026-06-09
- 기준 구현: `local-rag-electron 0.5.28`
- 기준 문서: `prd.md`
- 목적: 현재 코드와 실제 실행 결과를 기준으로 회귀 범위를 다시 고정한다.

## 1. 테스트 전략

현재 저장소의 품질 기준은 아래 5층으로 본다.

- 정적/모듈 검증
  - 설정 검증, IPC 계약, 보안 플래그, context assembler, embedder
- 로컬 smoke
  - Wiki 저장소, raw source, Markdown folder import, KB ZIP, vector/RAG, 지식 정리
- Electron 실동작 검증
  - Chat/Agentic/Knowledge/Admin 화면 진입, 채팅, 설정 저장, 스레드/지식 목록 반영
- Agentic 실동작 검증
  - step별 reasoning/assistant/command/result transcript, approval resume, session DB event 보존
- 외부 통합 검증
  - Open WebUI 연동, 실제 upstream 모델 목록/채팅

## 2. 2026-06-09 Agentic 기준선

v0.5.28의 Agentic 회귀 기준은 streaming event가 renderer에서 step별 transcript로 복원되는지 확인하는 것이다.

실행 완료 기준:

- `npm run smoke:agentic-rendering`
- `npm run smoke:agentic-workspace-ui`
- `npm run smoke:agentic-session-db`
- `npm run smoke:agentic-runtime-loop`
- `npm run smoke:agentic-file-tools`
- `npm run smoke:agentic-recovery-repeat`
- `npm run smoke:agentic-docs`

검증 메모:

- `reasoning_delta`는 step별 Markdown reasoning segment로만 렌더링되고 일반 answer output에 섞이면 안 된다.
- `tool_start`와 `tool_result`는 각각 folded command/result segment로 렌더링한다.
- approval은 좌측 별도 panel이 아니라 assistant message 안의 compact segment로 표시한다.
- failed run이어도 이미 받은 reasoning/command/result는 유지하고 `run.finalText` 또는 `run.error`를 error segment로 표시한다.
- session DB는 streaming delta를 coalesce한 뒤 cap을 적용해 긴 reasoning/text의 앞부분과 마지막 chunk를 보존한다.
- Admin `Always allow approvals`를 켠 새 run은 file/terminal/process tool approval을 요구하지 않는다.

## 3. 2026-06-09 실행 기준선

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
- `npm run smoke:knowledge-analysis`
- `npm run smoke:knowledge-wiki-ui`
- `npm run smoke:agentic-docs`

실행 메모:

- 예전 Document/Code KB 스크립트는 현재 Wiki/Knowledge smoke로 대체되었다.
- `smoke:openwebui:e2e`는 `OPENWEBUI_TOKEN` 부재로 이번 기준선에서 제외했다.
- 사용자 화면 기준 주요 view는 `Chat`, `Agentic`, `Knowledge`, `Admin`이다.
- SQLite 기반 smoke 중 Electron ABI가 필요한 경로는 npm script의 `run-electron-node.js` wrapper를 기준으로 본다.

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
  - history JSON 저장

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

- 목적: Chat 모델 목록이 applied config 기준으로 갱신되는지 확인한다.
- 절차:
  1. Admin 저장 후 앱 재시작
  2. Chat에서 모델 목록 새로고침
- 기대결과:
  - upstream 연결 시 원격 모델 목록이 나온다.
  - 연결 실패 시 fallback 모델 정보로 내려간다.

### QS-WORK-003 대화 압축 fallback

- 목적: 긴 대화로 payload가 커질 때 요약 fallback이 동작하는지 확인한다.
- 절차:
  1. Provider body max를 낮춘 별도 테스트 설정 사용
  2. 긴 대화를 누적한 뒤 새 질문 전송
- 기대결과:
  - 첫 시도 실패 후 이전 대화가 system summary로 압축된다.
  - 최종 요청은 성공한다.
- 현재 상태:
  - 코드 구현은 존재하지만 전용 smoke는 아직 없다.

### QS-WORK-004 Chat 세션 제어 확인

- 목적: Chat의 노출 세션 제어가 현재 RAG/Wiki 중심 UI와 맞는지 확인한다.
- 절차:
  1. Chat 화면 확인
- 기대결과:
  - 모델 선택, `Stream`, `RAG`, `Wiki Top-K`, preset 제어가 보인다.
  - 예전 Code KB용 `codeTopK` 제어는 보이지 않는다.
- 자동화 기준:
  - `smoke:workspace-ui`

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

- 목적: Wiki page vector sync와 LanceDB/embedding fallback 상태가 올바른지 확인한다.
- 절차:
  1. semantic vector를 켠 상태에서 Wiki page를 생성/수정한다.
  2. vector retry와 rebuild를 실행한다.
  3. LanceDB 또는 embedding provider가 없을 때 상태를 확인한다.
- 기대결과:
  - Wiki page는 vector queue에 들어가고 raw source는 기본 vector 대상에서 제외된다.
  - 반복 수정은 같은 문서의 queue row로 coalesce된다.
  - unavailable 환경은 failed/skipped로 정리되고 앱 기능 전체를 중단하지 않는다.
- 자동화 기준:
  - `smoke:wiki-vector-sync`
  - `smoke:wiki-vector-lancedb-missing`

### QS-KNOW-001 Knowledge UI와 job 상태

- 목적: Knowledge 화면의 Wiki/Raw 목록, import 진행률, 지식 정리 job 상태가 UI에 반영되는지 확인한다.
- 절차:
  1. Knowledge > Wiki/Raw tab을 전환한다.
  2. Markdown 가져오기 또는 KB ZIP 가져오기를 시작한다.
  3. 지식 정리를 실행하고 진행률/결과 표시를 확인한다.
- 기대결과:
  - 진행 중 job은 phase/progress/stats/error를 표시한다.
  - 완료 후 목록과 detail pane이 갱신된다.
  - 별도 작업 화면을 전제로 하지 않고 Knowledge/Admin 내부 상태 표시를 기준으로 본다.
- 자동화 기준:
  - `smoke:knowledge-wiki-ui`
  - `smoke:knowledge-analysis`
  - `smoke:job-manager`

### QS-ADMIN-001 설정 저장과 restartRequired

- 목적: 저장된 설정과 applied 설정이 분리되어 표시되는지 확인한다.
- 절차:
  1. Admin에서 base URL 또는 model 변경 후 저장
- 기대결과:
  - 저장은 즉시 된다.
  - `pendingRestart`가 true가 된다.
  - 재시작 전 채팅은 이전 applied 값을 계속 사용한다.

### QS-ADMIN-002 토큰 저장과 적용 차이

- 목적: 토큰 저장이 즉시 파일에는 반영되지만 chat path에는 재시작 후 반영된다는 점을 확인한다.
- 절차:
  1. token 저장
  2. Admin 모델 동기화
  3. 재시작 전후 채팅 비교
- 기대결과:
  - 모델 동기화는 즉시 될 수 있다.
  - 채팅 applied token 상태는 재시작 후 true가 된다.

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

- 목적: thread별 메시지가 JSON에 저장되는지 확인한다.
- 절차:
  1. 질문/응답 2쌍 생성
  2. `history:list`, `history:meta` 확인
- 기대결과:
  - `thread_id`, `role`, `content`, `created_at`, `metadata_json`이 저장된다.
- 자동화 기준:
  - `smoke:history`

## 5. 종료 기준

- P0/P1 결함 0건
- 자동화 smoke 전체 통과
- Electron 실기동 스모크 통과
- Open WebUI 연동이 필요한 릴리스는 `smoke:openwebui:e2e` 추가 통과
- Known issue로 남기는 항목은 문서와 릴리스 노트에 명시
