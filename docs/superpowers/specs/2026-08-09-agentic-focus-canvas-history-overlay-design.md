# Agentic Focus Canvas and History Overlay Redesign

## 상태

2026-08-09 대화에서 사용자가 기존 Agentic 화면 감사 결과와 세 가지 이미지 시안을 검토한 뒤 첫 번째 Focus Canvas 방향을 선택했다. 이후 대화 히스토리 배치를 추가한 수정 시안을 승인했다. 이 문서는 승인된 수정 시안을 구현 기준으로 고정한다.

![승인된 Agentic Focus Canvas와 작업 히스토리 오버레이](assets/2026-08-09-agentic-focus-canvas-history-overlay.png)

## 목표

Agentic 화면의 주 작업 영역을 대화 본문으로 되돌린다. 1440px 데스크톱에서 현재 약 621px인 Run canvas를 약 950px로 넓히고, 대화 히스토리는 필요할 때만 본문 위에 나타나는 오버레이로 제공한다. Todo와 Git 상태는 계속 확인할 수 있어야 하지만, 오른쪽 고정 영역은 240px 요약 패널을 넘지 않는다.

사용자는 다음 작업을 빠르게 수행할 수 있어야 한다.

- 넓은 폭에서 긴 모델 응답과 코드 블록을 읽는다.
- 상단 `작업` 버튼으로 대화 히스토리를 열고 검색하거나 다른 실행으로 전환한다.
- 새 작업을 시작하거나 현재 workspace를 확인한다.
- 현재 Todo 진행률과 Git 변경 수를 화면 이동 없이 확인한다.
- 전체 Todo 근거와 Git 파일·diff·stage 동작은 필요할 때만 상세 화면에서 확인한다.

## 설계 원칙

1. 대화 본문은 항상 가장 넓은 고정 영역이다.
2. 대화 히스토리는 본문을 밀지 않는 320px 오버레이다.
3. 오른쪽 작업 상태는 240px 읽기 전용 요약이며 상세 Git 동작을 중복하지 않는다.
4. 실행 상태는 Run header 한 줄에서만 요약한다.
5. workspace 변경, 탐색기 열기, VS Code 열기는 한 개의 workspace 메뉴에 모은다.
6. 기존 run, transcript, Todo, Git, approval, IPC와 preload 계약은 변경하지 않는다.

## 범위

### 포함

- 표준 데스크톱 Agentic 레이아웃을 `Run canvas + 240px Work inspector` 2열 구조로 변경
- 320px 작업 히스토리 오버레이와 열기·닫기·검색·실행 선택 동작
- 작업 히스토리의 새 작업 버튼, workspace 행과 workspace overflow 메뉴
- workspace 메뉴의 `탐색기에서 열기`, `VS Code에서 열기`, `workspace 변경`
- Run header의 실행 상태, 현재 활동, Todo 진행률, 경과 시간과 중지 동작을 한 줄로 정리
- 대화 본문의 읽기 폭과 idle composer 높이 축소
- Work inspector의 Todo와 Git 요약 밀도 축소
- 키보드 focus, Escape 닫기, focus 복원과 반응형 오버레이 동작
- 관련 renderer smoke, Electron 시각 캡처와 전체 smoke 갱신

### 제외

- Agentic run 저장 형식, DB schema, provider, prompt, tool registry 변경
- 새로운 Git 명령 또는 preload API 추가
- Chat, Knowledge, Admin 화면 변경
- 전역 내비게이션 폭과 정보 구조 변경
- 서버 검색 또는 대화 히스토리 데이터 마이그레이션

## 1440px 화면 구조

전역 내비게이션은 기존 약 246px를 유지한다. 전역 내비게이션 오른쪽의 Agentic view는 다음처럼 구성한다.

- `Run canvas`: 남은 폭에서 240px Work inspector를 제외한 전부, 목표 약 950px
- `Work inspector`: 고정 240px
- `History overlay`: 닫힌 상태 0px, 열린 상태 320px이며 Run canvas 위에 겹침

History overlay는 Agentic view의 왼쪽 가장자리에 붙는다. 열려 있어도 Run canvas와 Work inspector의 계산 폭은 변하지 않는다. 가벼운 border와 shadow만 사용하고 화면 전체를 강하게 어둡게 만들지 않는다.

## 화면 구성

### Run header

- 첫 행 왼쪽에는 작업 제목과 `작업` trigger를 둔다.
- 실행 중 상태는 `실행 중 · 파일 수정 중`, `1/3`, `26:20`, `중지`처럼 한 줄로 표시한다.
- 상태 label과 현재 활동에서 `실행 중`을 중복하지 않는다.
- `작업` trigger는 항상 현재 오버레이 상태를 `aria-expanded`로 전달한다.
- 두 번째 행에는 folder icon, workspace 이름, scope 요약과 workspace overflow trigger를 둔다.
- `대화`, `변경 N`, `활동 N` 탭은 기존 semantics와 view state를 유지한다.

### 작업 히스토리 오버레이

- 폭은 320px이며 desktop에서 Agentic view 전체 높이를 사용한다.
- header에는 `작업 히스토리`, 닫기 버튼과 작은 `새 작업` 버튼을 둔다.
- `작업 검색` 입력은 현재 로드된 run의 제목과 상태 label을 클라이언트에서만 필터링한다.
- workspace 행에는 folder icon, 현재 workspace 이름과 overflow trigger를 둔다.
- 실행 목록은 카드 묶음이 아니라 divider가 있는 조밀한 행으로 렌더링한다.
- 각 행은 제목, 상태, 마지막 갱신 시각과 변경 파일 수를 표시한다.
- 선택된 run은 `aria-current="true"`, 옅은 mint 배경과 왼쪽 accent로 구분한다.
- run을 선택하면 중앙 대화가 전환되고 overlay는 닫힌다.
- 검색 결과가 없으면 `일치하는 작업이 없습니다.`를 표시한다.
- overlay는 닫기 버튼, 바깥 클릭과 Escape로 닫히고 원래 `작업` trigger로 focus를 돌린다.
- overlay가 열려 있는 동안 Tab focus는 overlay 안에서 순환한다.

### Workspace 메뉴

- permanent full-width workspace 버튼 세 개를 제거한다.
- overflow 메뉴 안에 다음 순서로 배치한다.
  1. `탐색기에서 열기`
  2. `VS Code에서 열기`
  3. `workspace 변경`
- workspace가 없으면 열기 두 항목은 disabled이고 이유를 accessible description으로 전달한다.
- 메뉴는 Escape, 바깥 클릭과 항목 선택 후 닫힌다.

### 대화 본문과 Composer

- transcript surface는 Run canvas 전체 폭을 사용한다.
- 모델 응답의 읽기 폭은 최대 820px로 제한하고 넓은 canvas 안에서 가운데 정렬한다.
- 사용자 메시지, approval, failure와 outcome은 기존 상태 구분을 유지한다.
- idle composer 목표 높이는 약 140px이며 입력이 길어지거나 focus 상태일 때 기존 max-height까지 확장할 수 있다.
- 중앙 `변경`과 `활동` 화면은 넓어진 Run canvas 전체 폭을 사용한다.

### Work inspector

- desktop 폭은 240px이다.
- header에는 `작업 상태`, 완료 수와 slim progress bar를 둔다.
- Todo 행은 작은 상태 marker와 한 줄 제목만 기본 표시한다.
- Todo 근거는 기본 요약에서 숨기고 상세 expansion에서만 표시한다.
- Git은 `변경 N · staged N`과 `보기` 하나만 표시한다.
- branch 파일 목록, `새로고침`, `Stage all`, 개별 stage·revert와 diff는 중앙 `변경` 화면으로 이동한다.
- `보기`는 중앙 view를 `changes`로 전환한다.

## 상태와 데이터 흐름

기존 canonical run과 Git state를 복제하지 않는다.

```text
state.agenticRuns
  -> 작업 히스토리 제목·상태·시간 projection
  -> agenticTaskSearchQuery로 현재 renderer에서 필터
  -> run 선택 시 기존 selectedRunId 전환 경로 재사용

state.agenticTaskInboxOpen
  -> history overlay open/closed
  -> aria-expanded, focus trap, Escape와 focus restore

기존 Todo projection
  -> Work inspector의 완료 수, marker와 한 줄 제목

기존 Git status
  -> Work inspector의 변경/staged 수
  -> 중앙 changes view의 전체 파일과 동작
```

추가 renderer state는 `agenticTaskSearchQuery`와 workspace menu open state로 제한한다. persistent storage, IPC와 preload 계약은 추가하지 않는다.

## 반응형 규칙

### 1320px 이상

- 240px Work inspector를 고정한다.
- 작업 히스토리는 320px overlay로만 연다.
- 1440px viewport에서 Run canvas는 최소 900px를 목표로 한다.

### 1024px 이상 1319px 이하

- Work inspector는 224~240px 범위로 축소한다.
- 작업 히스토리는 동일한 overlay로 연다.
- Run canvas의 유효 폭이 720px 아래로 내려가지 않게 한다.

### 760px 이상 1023px 이하

- Work inspector도 오른쪽 overlay drawer로 전환한다.
- History와 Work inspector는 동시에 열지 않는다.
- 열린 drawer가 다른 drawer를 자동으로 닫는다.

### 760px 미만

- 기존 전역 navigation drawer 규칙을 유지한다.
- History와 Work inspector는 viewport 폭의 최대 88%, 상한 340px를 사용한다.
- 주요 control은 최소 44px target을 사용한다.
- document 전체 horizontal overflow를 만들지 않는다.

## 접근성

- `작업` trigger는 `aria-controls="agenticTaskInbox"`와 `aria-expanded`를 제공한다.
- History overlay는 `aria-label="작업 히스토리"`를 가진 complementary 또는 dialog 성격의 region으로 제공한다.
- 검색 입력은 visible label 또는 `aria-label="작업 검색"`을 가진다.
- 상태는 색상만 사용하지 않고 text 또는 accessible label을 함께 제공한다.
- selected run은 `aria-current`, active center tab은 `aria-selected`를 유지한다.
- History와 Work inspector overlay는 focus trap, Escape 닫기와 trigger focus 복원을 제공한다.
- workspace menu는 menu trigger의 expanded state와 keyboard 이동을 제공한다.
- reduced-motion에서는 overlay와 menu transition을 제거한다.

## 오류와 빈 상태

- run이 없으면 History overlay에 `아직 작업 히스토리가 없습니다.`와 `새 작업`을 표시한다.
- 검색 결과가 없으면 검색어를 지우는 명확한 빈 상태를 표시한다.
- workspace가 없으면 workspace row는 `workspace 선택`을 primary action으로 표시한다.
- workspace 열기 API 실패는 기존 workspace event와 notification 경로를 재사용한다.
- Git 상태를 불러올 수 없으면 Work inspector는 원인과 중앙 변경 화면 진입 동작만 표시한다.

## 구현 경계

- `renderer/features/agentic/view.ts`: Focus Canvas shell, History overlay mount, workspace 메뉴와 compact inspector 조립
- `renderer/features/agentic/run-workspace-view.ts`: compact Run header와 Todo projection markup
- `renderer/features/agentic/events.ts`: history search/selection, overlay와 menu focus lifecycle
- `renderer/features/agentic/git.ts`: compact Git summary와 중앙 changes view 경계
- `renderer/state.ts`: renderer-only search와 menu state 기본값
- `renderer/styles-v3/50-agentic.css`: 2열 desktop layout, overlay, compact inspector와 composer
- `renderer/styles-v3/90-responsive.css`: inspector/history drawer breakpoint
- `scripts/smoke-agentic-rendering.ts`: width, overlay, focus, search와 visual screenshot 검증
- `scripts/smoke-renderer-agentic.ts`: markup과 event contract 검증
- `scripts/fixtures/renderer-state-defaults.ts`: 새 renderer state fixture

## 검증 설계

테스트는 TDD 순서로 추가한다.

1. 기존 smoke에 새 layout contract를 먼저 추가하고 현재 구현에서 실패하는 것을 확인한다.
2. 1440px에서 Run canvas가 900px 이상이고 Work inspector가 248px 이하인지 확인한다.
3. History가 닫힌 상태에서 화면에 보이지 않고, 열린 뒤에도 Run canvas 폭이 바뀌지 않는지 확인한다.
4. History 검색이 run 제목을 필터링하고, run 선택 시 overlay가 닫히는지 확인한다.
5. History와 inspector overlay의 focus trap, Escape와 focus 복원을 breakpoint별로 확인한다.
6. workspace menu에 세 동작이 있고 permanent full-width 열기 버튼이 사라졌는지 확인한다.
7. Work inspector에 Todo 요약과 Git count·보기만 있고 Git 파일 목록과 action group이 중복되지 않는지 확인한다.
8. 중앙 changes view에서 기존 Git 기능이 그대로 작동하는지 확인한다.
9. 1440x900 open-history 상태를 승인 이미지와 비교하고 `design-qa.md`가 `final result: passed`가 될 때까지 P0~P2 차이를 수정한다.
10. 관련 smoke와 `npm.cmd run smoke:all`을 통과한다.

## 완료 조건

- 승인된 open-history 이미지와 같은 정보 계층과 배치가 구현된다.
- 1440px에서 대화 Run canvas가 최소 900px이며 History open/close로 폭이 변하지 않는다.
- workspace 동작이 overflow menu로 통합되고 기존 API 동작을 유지한다.
- compact Work inspector가 Todo와 Git 상태를 유지하면서 중앙 Git 기능을 중복하지 않는다.
- History 검색, run 전환, 새 작업, overlay와 menu keyboard 동작이 작동한다.
- 모든 지원 breakpoint에서 본문이 주 작업 영역으로 유지되고 horizontal overflow가 없다.
- 관련 smoke, Electron visual QA와 전체 `smoke:all`이 통과한다.
