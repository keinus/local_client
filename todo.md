# Workspace + BulkQuery 통합 설계

## 목표

- `Workspace`와 `BulkQuery`를 별도 화면이 아니라 하나의 작업면으로 통합한다.
- 공통 UI는 하나로 합치고, 실행 경로는 그대로 분리 유지한다.
  - Chat 모드: `sendChat()`
  - Bulk 모드: `startBulkQuery()`
- BulkQuery의 setup, 질의 대상 문서 선택은 접히는 컨트롤 패널로 제공한다.
- Bulk 결과는 우선 `run = pseudo thread` 형태로 좌측에서 탐색 가능하게 만든다.

## 현재 구조 분석

- 현재 `Workspace`와 `BulkQuery`는 둘 다 `setup panel + conversation panel` 구조를 별도로 렌더한다.
- 대화 렌더링은 둘 다 `ChatMarkdownViewer.renderConversation(...)`를 사용한다.
- 차이는 UI보다 실행 모델에 있다.
  - Chat: thread + streaming + history
  - Bulk: job + result catalog + trace
- 그래서 통합은 가능하지만, `실행 함수/저장 경로`까지 하나로 합치는 방식은 비추천이다.

## 권장 방향

### 1. 화면 통합

- `BulkQuery` 독립 뷰를 제거하고 `Workspace` 안에 모드 전환을 둔다.
- 상단 모드 전환:
  - `Chat`
  - `Bulk`
- 중앙 대화면은 공용으로 사용한다.
- 하단 composer도 공용으로 사용한다.
  - Chat 모드: `보내기`
  - Bulk 모드: `실행`

### 2. Bulk 컨트롤 접힘 패널

- Bulk 모드일 때만 `Bulk Controls` 패널을 노출한다.
- 기본은 접힘 상태로 두고, 사용자가 열면 아래 항목을 조정한다.
  - Scope
  - Output Format
  - Scan Unit
  - Save Mode
  - 문서 선택기
- 문서 선택기는 현재 구현한 modal picker를 유지하고, 진입점만 Workspace 안으로 옮긴다.

### 3. 좌측 사이드바

- Chat 모드:
  - 기존 thread list 유지
- Bulk 모드:
  - 기존 thread list 대신 `Bulk Runs` 목록 표시
  - 각 row는 최근 실행 결과 1건을 나타낸다.
  - 우선은 `run = pseudo thread`

## Bulk 결과를 thread처럼 다루는 방식

### Phase 1. Pseudo Thread

- `bulkQueryResults`의 각 row를 thread처럼 보이게 렌더한다.
- 좌측 목록에서 선택 시:
  - `syncBulkQueryState({ preferredJobId })`
  - 해당 run의 결과/trace를 로드
  - 중앙 conversation에 user/assistant 한 쌍으로 표시
- 장점:
  - 저장 스키마 변경이 거의 없다.
  - 빠르게 통합 가능하다.

### Phase 2. Real Bulk Session

- 필요하면 이후에 `bulk_session_id`를 도입한다.
- 같은 세션에서 여러 번 실행한 bulk query를 하나의 thread처럼 누적한다.
- 이 단계는 별도 확장으로 남긴다.
- 이번 통합 범위에서는 제외한다.

## 상태 모델 변경

### 추가 상태

- `state.workspaceMode = 'chat' | 'bulk'`
- `state.workspaceControlsExpanded = false`
- `state.workspaceSidebarMode = 'threads' | 'bulk_runs'`

### 유지 상태

- Chat 관련 상태는 그대로 유지
  - `threadId`
  - `messages`
  - `pendingMessages`
  - `sending`
- Bulk 관련 상태도 그대로 유지
  - `bulkQueryText`
  - `bulkQueryScope`
  - `bulkQuerySelectedSources`
  - `bulkQueryResults`
  - `activeBulkQueryJobId`
  - `activeBulkQueryResult`
  - `activeBulkQueryTrace`

## 렌더러 변경 계획

### 1. View 구조 정리

- `renderer/index.html`
  - `view-bulkQuery` 제거
- `renderer/app.js`
  - `VIEW_META`에서 `bulkQuery` 제거
  - `MENU`에서 `BulkQuery` 제거
  - `renderViews()`에서 Workspace에 통합 UI 추가

### 2. Workspace 공용 컨테이너

- 새 함수 후보:
  - `renderWorkspaceShell()`
  - `renderWorkspaceModeSwitch()`
  - `renderWorkspaceControls()`
  - `renderWorkspaceConversation()`
  - `renderWorkspaceSidebar()`

### 3. Conversation 통합

- 공용 conversation host를 하나만 둔다.
- 내부에서 모드별 메시지 빌더를 사용한다.
  - Chat: 기존 `state.messages + state.pendingMessages`
  - Bulk: `buildBulkQueryConversationMessages()`

### 4. Composer 통합

- 입력 textarea는 공용으로 두되 mode별 상태를 반영한다.
  - Chat 모드: `chatPrompt`
  - Bulk 모드: `bulkQueryText`
- 실행 버튼 동작:
  - Chat 모드: `sendChat()`
  - Bulk 모드: `startBulkQuery()`

### 5. Notice / Status 통합

- Workspace 상단 notice 영역을 공용으로 쓴다.
- 내부 텍스트만 모드별로 바꾼다.
  - Chat: `showChatNotice`
  - Bulk: `showBulkQueryNotice`

## 사이드바 변경 계획

### Chat 모드

- 현재 thread 검색/목록 유지

### Bulk 모드

- `Bulk Runs`
- row 항목:
  - query
  - completed_at
  - row count
  - source count
  - saved 여부
- 클릭 시 해당 run 활성화

### 구현 방식

- 새 함수 후보:
  - `renderWorkspaceSidebar()`
  - `renderBulkRunList()`
  - `bulkRunListItemHtml()`

## 백엔드 / 저장 구조

### 이번 단계에서 바꾸지 않는 것

- `sendChat()` 경로
- `startBulkQueryJob()` IPC
- bulk result 저장 포맷
- derived doc 저장 로직

### 이번 단계에서 활용하는 것

- `listBulkQueryResults`
- `getBulkQueryResult`
- `getBulkQueryTrace`
- `syncBulkQueryState({ preferredJobId })`

### 나중 단계에서만 고려

- `bulk_session_id`
- multi-turn bulk thread 저장

## 구현 순서

1. `Workspace`에 mode switch 추가
2. `BulkQuery` 독립 view 제거
3. conversation/composer 공용화
4. Bulk controls 접힘 패널 이식
5. 좌측 사이드바를 mode-aware로 변경
6. Bulk run list를 pseudo thread처럼 표시
7. 불필요해진 bulk 전용 렌더 코드 정리
8. smoke / UI 검증 업데이트

## 제거 대상

- `view-bulkQuery`
- `MENU.bulkQuery`
- Bulk 전용 독립 shell markup
- 통합 후 더 이상 쓰지 않는 `bulkQueryMessages`, `bulkQueryThreadLabel` 전용 DOM 참조

## 테스트 계획

### 스모크 유지

- `node scripts/smoke-bulk-query-use-cases.js`
- `node scripts/smoke-knowledge-manage.js`

### 추가 필요

- `scripts/smoke-workspace-bulk-mode.js`
  - Workspace에서 Bulk 모드 진입
  - 문서 선택
  - 실행
  - 결과가 공용 conversation에 표시되는지 확인
- `scripts/smoke-workspace-mode-switch.js`
  - Chat/Bulk 전환 시 상태가 올바르게 유지되는지 확인

## 리스크

- Chat thread와 Bulk run을 같은 좌측 패턴으로 보여도 의미가 다르므로 라벨링을 명확히 해야 한다.
- Workspace 공용화 과정에서 기존 chat input/state와 bulk input/state가 꼬일 수 있다.
- DOM id 재사용 시 이벤트 바인딩 충돌 가능성이 크므로 공용 id 재설계가 필요하다.

## 결정 사항

- 이번 통합은 `UI shell 통합`까지만 한다.
- Bulk는 우선 `run = pseudo thread`로 취급한다.
- 진짜 bulk session/thread 저장은 후속 과제로 남긴다.

## Task List

### Phase 1. Workspace 통합 뼈대

- [x] `renderer/index.html`에서 `view-bulkQuery` 제거
- [x] `renderer/app.js`에서 `VIEW_META.bulkQuery` 제거
- [x] `renderer/app.js`에서 `MENU.bulkQuery` 제거
- [x] `renderViews()`의 Workspace 마크업에 `Chat | Bulk` mode switch 추가
- [x] Workspace 내부에 공용 conversation host와 공용 composer host 배치

### Phase 2. Workspace 모드 상태

- [x] `state.workspaceMode` 추가
- [x] `state.workspaceControlsExpanded` 추가
- [x] `state.workspaceSidebarMode` 추가
- [x] `setView()/updateView()`에서 Bulk 독립 view 의존 제거
- [x] 모드 전환 시 Chat/Bulk 상태를 각각 유지하도록 렌더 경로 정리

### Phase 3. Conversation / Composer 공용화

- [x] 공용 conversation renderer 함수 추가
- [x] Chat 모드에서 기존 `renderMessages()` 결과를 공용 host에 렌더
- [x] Bulk 모드에서 `buildBulkQueryConversationMessages()` 결과를 공용 host에 렌더
- [x] 공용 composer submit dispatcher 추가
- [x] submit 시 Chat는 `sendChat()`, Bulk는 `startBulkQuery()`를 타도록 연결
- [x] composer 버튼/notice/copy/save/cancel 노출 조건을 mode-aware로 변경

### Phase 4. Bulk Controls 접힘 패널 이식

- [x] Bulk 전용 setup 패널을 Workspace 안의 접힘 패널로 이동
- [x] Bulk controls 펼침/접힘 토글 추가
- [x] Scope / Output / Scan / Save 설정 필드를 Workspace 안으로 이식
- [x] 문서 선택 modal 진입 버튼을 Workspace controls에 연결
- [x] Bulk controls가 접힌 상태에서도 현재 선택 요약이 보이도록 상단 summary 추가

### Phase 5. Sidebar 통합

- [x] Chat 모드에서 기존 thread list 유지
- [x] Bulk 모드에서 `Bulk Runs` 목록 렌더 추가
- [x] `bulkRunListItemHtml()` 또는 동등 helper 추가
- [x] Bulk run 선택 시 `syncBulkQueryState({ preferredJobId })` 호출
- [x] Bulk 모드에서 같은 검색 input을 mode-aware bulk run 검색으로 전환

### Phase 6. Bulk Run = Pseudo Thread

- [x] `bulkQueryResults` row를 sidebar item으로 표시
- [x] 선택된 run을 현재 active bulk result로 동기화
- [x] run 선택 시 conversation에 user/assistant 한 쌍이 안정적으로 렌더되는지 보장
- [x] 저장된 derived doc 여부를 sidebar item에서 표시
- [x] recent run 정렬/표시 기준을 `completed_at desc` + active job 우선으로 유지

### Phase 7. 기존 BulkQuery 코드 정리

- [x] `renderViews()`의 Bulk 전용 독립 shell 제거
- [x] `bulkQueryMessages`, `bulkQueryThreadLabel` 전용 DOM 참조 정리
- [x] Bulk 전용 독립 notice/status strip이 있으면 Workspace 공용 영역으로 흡수
- [x] 미사용 bulk 전용 렌더 함수/스타일 정리
- [x] dead event binding 및 obsolete selector 제거

### Phase 8. 스타일 정리

- [x] Workspace에서 Chat/Bulk mode switch 스타일 추가
- [x] Bulk controls 접힘 패널 스타일 추가
- [x] Workspace conversation/composer가 mode 전환 시 튀지 않도록 레이아웃 정리
- [x] Bulk sidebar list가 기존 thread list와 시각적으로 조화되게 조정
- [x] 통합 후 더 이상 쓰지 않는 Bulk 전용 스타일 제거

### Phase 9. 검증

- [x] `node --check renderer/app.js`
- [x] `node scripts/smoke-bulk-query-use-cases.js`
- [x] `node scripts/smoke-knowledge-manage.js`
- [x] `scripts/smoke-workspace-bulk-mode.js` 추가
- [x] `scripts/smoke-workspace-mode-switch.js` 추가
- [x] Workspace 통합 화면에 대한 실제 Electron UI 검증 1회 수행

### Open Questions

- [x] Bulk 모드에서도 같은 검색창을 유지하되, label/placeholder/query state만 mode-aware로 분리
- [x] Bulk 모드 sidebar 라벨은 `Bulk Runs`로 확정
- [x] Bulk composer placeholder는 Chat와 분리
- [x] 후속 단계의 `bulk_session_id` 도입은 별도 확장 문서/과제로 분리

## 검증 기록

- `node --check renderer/app.js`
- `node --check scripts/cdp-smoke-utils.js`
- `node --check scripts/smoke-workspace-mode-switch.js`
- `node --check scripts/smoke-workspace-bulk-mode.js`
- `node scripts/smoke-bulk-query-use-cases.js`
- `node scripts/smoke-knowledge-manage.js`
- `node_modules/.bin/electron . --remote-debugging-port=9222`
- `node scripts/smoke-workspace-mode-switch.js --port 9222`
- `node scripts/smoke-workspace-bulk-mode.js --port 9222`
