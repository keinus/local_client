# Agentic Focused Run Workspace Redesign

## 상태

2026-08-08 대화에서 최종 승인되었다. 사용자는 최초 시안 1번의 결과 중심 캔버스를 선택한 뒤,
TODO와 Git이 보이지 않는 문제와 고정된 `계획 → 실행 → 검증 → 검토` 단계 표현의 한계를
지적했다. 최종안은 고정 단계 flow를 제거하고, TODO와 Git을 상시 보이는 작업 패널에 통합한
수정 시안이다.

![승인된 Agentic 수정 시안](assets/2026-08-08-agentic-focused-run-workspace.png)

## 목표

Agentic 화면을 대화와 운영 정보가 경쟁하는 콘솔에서, 하나의 작업을 지시하고 진행을 감독하며
결과와 변경 사항을 검토하는 집중형 작업 공간으로 바꾼다.

사용자는 화면을 연 뒤 다음 질문에 즉시 답할 수 있어야 한다.

- 지금 어떤 작업이 실행 중인가?
- 현재 무엇을 하고 있으며 얼마나 진행됐는가?
- 사용자 확인이나 승인이 필요한가?
- 어떤 TODO가 완료·진행·대기 상태인가?
- Git에는 어떤 변경이 있으며 어디에서 검토하고 처리하는가?
- 완료 또는 실패 후 다음 행동은 무엇인가?

## 설계 원칙

1. 실행 상태는 하나의 Run header에서만 요약한다.
2. 진행률은 고정 단계가 아니라 현재 활동과 실제 TODO 상태에서 파생한다.
3. transcript는 대화와 결과를 읽는 공간으로 유지하고 운영 정보는 작업 패널에 둔다.
4. TODO는 항상 보이게 하고 Git은 요약을 항상 보이되 상세 diff는 중앙 캔버스를 사용한다.
5. 승인과 오류는 사용자의 행동이 필요한 순간에만 강한 interrupt surface로 나타낸다.
6. 기존 Agentic 런타임, workspace 정책, 승인, Git, 모델 잠금과 저장 계약을 유지한다.

## 범위

### 포함

- Agentic 전용 task inbox, Run header, 중앙 view 전환, transcript, composer 재배치
- 오른쪽 작업 패널의 TODO와 Git 요약
- Git 상세 화면을 modal에서 중앙 `변경` view로 전환
- 시작 전, 실행 중, 승인 대기, 완료, 실패, 취소 상태
- workspace 선택과 정책 요약, 실행 기록, 현재 활동, TODO 근거, Git 상태와 모든 기존 Git 작업
- 데스크톱 폭 축소에 따른 task inbox와 작업 패널의 drawer 전환
- 키보드, focus, live region, target size와 상태 표현 보강
- 관련 renderer와 Agentic smoke 및 실제 Electron 시각 검증 갱신

### 제외

- Agentic provider, prompt, tool registry, IPC, preload API 또는 DB schema 변경
- run, event, TODO, approval, Git payload와 저장 방식 변경
- 새로운 Git 기능이나 새로운 Agentic 명령 추가
- Chat, Knowledge, Admin 콘텐츠 화면 재설계
- 모바일 전용 앱 또는 웹 서비스 구현

## 정보 구조

1440px 데스크톱 화면은 다음 네 영역으로 구성한다.

1. `Global navigation`: 기존 제품 전역 내비게이션과 브랜드를 유지한다.
2. `Task inbox`: workspace별 Agentic 실행 기록과 새 작업 진입점만 담당한다.
3. `Run canvas`: Run header, view 전환, transcript/diff/activity와 composer를 담당한다.
4. `Work inspector`: TODO와 Git 요약을 상시 표시한다.

workspace 정책, TODO, Git과 실행 기록을 한 rail에 같은 위계로 나열하지 않는다. 실행 기록은
Task inbox, 현재 실행의 운영 정보는 Work inspector가 각각 소유한다.

## 화면 구성

### Global navigation

- 현재 Personal Archive 브랜드와 Chat, Agentic, Knowledge, Admin 경로를 유지한다.
- Agentic 화면 전용 상태나 실행 카운트는 전역 내비게이션에 추가하지 않는다.
- shell의 기존 폭과 축소 동작을 사용한다.

### Task inbox

- desktop 기본 폭은 280px 안팎이며 공간이 부족하면 240px까지 줄일 수 있다.
- 상단에 `작업 인박스`, 새 작업 버튼과 workspace group을 둔다.
- task row에는 제목, 상태, 마지막 활동 시각과 변경 파일 수를 표시한다.
- 상태는 `실행 중`, `확인 필요`, `완료`, `실패`, `취소됨`으로 제품 언어를 사용한다.
- workspace 선택과 정책 변경은 inbox header의 workspace control에서 연다.
- TODO와 Git 상세는 Task inbox에 두지 않는다.

### Run header

- 작업 제목, workspace, 실행 상태, 현재 활동, TODO 완료율, 경과 시간과 중지/재시도 동작을
  한 줄 또는 두 줄 안에 배치한다.
- `계획 → 실행 → 검증 → 검토` 같은 고정 stepper는 사용하지 않는다.
- 실행 중 표시 예시는 `실행 중 · 인터뷰 문서 분류 중 · 1/3 완료 · 00:03:18`이다.
- `중지`는 실행 중에만 보이며 composer에 중복하지 않는다.
- 승인 대기 시 상태와 현재 활동을 `확인 필요 · 명령 실행 승인 대기`로 바꾸고 interrupt card로
  focus를 이동한다.

### 중앙 view 전환

Run header 아래에 `대화`, `변경 N`, `활동 N` 세 view를 둔다.

- `대화`: 사용자 지시, Agentic 응답, 완료 결과와 승인/오류 interrupt를 표시한다.
- `변경`: Git 파일 목록, scope, diff와 Git 동작을 중앙 캔버스에서 표시한다.
- `활동`: reasoning, tool, command와 process 로그를 시간 순서로 표시한다.

현재 view는 underline과 `aria-selected`로 구분한다. view를 전환해도 선택한 run, transcript
scroll, Git 선택 파일과 Work inspector 상태를 유지한다.

### Transcript

- 전체 transcript를 둘러싼 큰 card 테두리를 제거하고 문서형 surface로 표현한다.
- 사용자 메시지는 얕은 teal surface, 모델 응답은 기본 surface의 editorial layout을 사용한다.
- reasoning과 tool activity는 기본 접힘 상태의 한 줄 요약으로 표시한다.
- TODO 목록과 Git 파일 목록을 transcript 안에 반복하지 않는다.
- 완료 시 마지막 응답에 `완료 결과`, `변경`, `검증`, `남은 위험`, `다음 행동`을 구조화한다.

### Work inspector

desktop 기본 폭은 320px이며 하나의 연속된 surface에서 두 section을 divider로 나눈다.

#### 작업 계획

- 항상 inspector 상단에 표시한다.
- header에는 `작업 계획`과 `완료 수/전체 수`를 표시한다.
- 각 TODO는 완료, 진행 중, 대기 상태를 아이콘과 텍스트로 함께 나타낸다.
- 완료 TODO는 근거를 한 줄로 표시하고 길면 펼칠 수 있다.
- 현재 활동은 진행 중 TODO와 연결하되 일치하지 않을 때는 Run header의 현재 활동을 우선한다.
- Git 상세 view를 열어도 TODO section은 유지한다.

#### Git 변경

- branch, 변경 파일 수, staged 수와 최대 5개 changed file row를 기본 표시한다.
- 파일을 선택하거나 `변경 검토`를 누르면 중앙 `변경` view를 연다.
- inspector에는 `Stage all`과 `Commit`처럼 빈도가 높고 결과가 명확한 동작만 둔다.
- 개별 stage/unstage, revert, push, PR, worktree와 전체 diff는 중앙 `변경` view가 담당한다.
- 변경이 없으면 `변경 사항 없음`과 branch만 표시한다.
- Git이 아니거나 Git 실행 파일을 사용할 수 없으면 원인과 가능한 다음 행동을 표시한다.

### Git 상세 view

- 현재 modal의 기능을 중앙 `변경` view로 이동한다.
- 상단에는 scope `Worktree`, `Staged`, `Branch`, `Last run`과 branch/upstream을 둔다.
- 넓은 화면에서는 changed file list와 diff를 나란히, 좁은 화면에서는 file list 선택 후 diff를
  전체 폭으로 표시한다.
- file row는 path, XY 상태와 stage/unstage/revert 동작을 제공한다.
- commit message, commit, push, PR과 worktree 관리는 Git view의 toolbar 또는 overflow에 둔다.
- 파괴적인 revert와 worktree 제거는 기존 확인 절차를 유지한다.
- Git view를 닫는 대신 `대화` view로 전환하며 선택한 file과 scope를 보존한다.

### Composer

- 입력 영역, 첨부/작업 메뉴와 실행 또는 후속 지시 전송을 하나의 surface에 둔다.
- model, workspace와 permission은 하단 context row에 축약한다.
- 실행 중에도 후속 지시를 작성할 수 있지만 Agentic runtime이 받을 수 없는 상태라면 이유를
  명시하고 제출을 비활성화한다.
- 승인 대기와 중지 상태를 composer 버튼으로 중복 표시하지 않는다.
- 첫 실행 후 모델 고정 정책과 workspace 범위 설명은 context control에서 확인할 수 있다.

## 핵심 흐름

### 새 작업

1. 사용자가 Task inbox에서 새 작업을 선택한다.
2. workspace가 없으면 중앙 빈 상태에서 workspace 선택을 첫 행동으로 제공한다.
3. workspace 선택 후 policy와 model은 composer context row에서 확인·변경한다.
4. 사용자가 지시를 전송하면 새 task row를 만들고 Run header를 실행 상태로 전환한다.

### 실행 중

1. stream event가 현재 활동과 transcript activity를 갱신한다.
2. TODO event가 Work inspector와 Run header 완료율을 갱신한다.
3. Git 상태가 변경되면 `변경 N` count와 inspector file list를 갱신한다.
4. 사용자는 transcript를 읽거나 `변경`, `활동` view로 전환할 수 있다.

### 승인 대기

1. Run header 상태를 `확인 필요`로 바꾼다.
2. 대화 view 최상단 또는 최신 모델 응답 직후에 승인 interrupt card를 표시한다.
3. card는 목적, 명령/도구, 영향 범위, 위험 수준, 필요한 이유와 승인 결과를 구분한다.
4. `이번만 승인`, 허용 범위가 명확한 session-level 승인, `거절`을 제공한다.
5. 결정 후 focus는 실행 상태 또는 다음 사용자 행동으로 복귀한다.

### 완료

1. Run header를 `완료`와 완료 시각으로 바꾼다.
2. TODO 근거를 최종 반영하고 미완료 항목은 남은 작업으로 표시한다.
3. transcript 마지막에 완료 결과를 구조화한다.
4. `변경 검토`, `편집기에서 열기`, 후속 지시를 우선 행동으로 제공한다.

### 실패와 취소

- 실패는 반복되는 error card 대신 `실패 지점`, `원인`, `영향`, `권장 복구`를 한 번 요약한다.
- `수정 후 재시도`, `실패 로그 보기`, `후속 지시`를 제공한다.
- 원시 event와 전체 로그는 `활동` view에서 보존한다.
- 취소된 run은 기존 부분 결과와 Git 변경을 유지하고 상태를 `취소됨`으로 표시한다.

## 상태와 데이터 흐름

현재 renderer Agentic state와 preload 계약을 유지한다.

```text
Agentic run/event stream
  -> 기존 transcript와 TODO projection
  -> Run header 현재 활동/완료율
  -> 대화 또는 활동 view

Git status/diff preload API
  -> Work inspector Git 요약
  -> 중앙 변경 view의 scope/file/diff

사용자 view 선택
  -> renderer-only active Agentic view state
  -> 대화/변경/활동 mount 전환
```

추가되는 상태는 renderer 전용 view state로 제한한다.

- active center view: `conversation | changes | activity`
- task inbox open/collapsed
- work inspector open/collapsed
- inspector section expansion

run, TODO, Git과 approval의 source of truth를 복제하지 않는다. UI는 기존 canonical state에서
필요한 projection을 계산한다.

## 구현 경계

현재 feature module 책임을 유지한다.

- `renderer/features/agentic/view.ts`: shell, Task inbox, Run header, view switcher, inspector와 composer
- `renderer/features/agentic/transcript-view.ts`: 대화와 활동 transcript rendering
- `renderer/features/agentic/git.ts`: Git summary와 중앙 Git 상세 view
- `renderer/features/agentic/events.ts`: view 전환, drawer, inspector와 Git interaction
- `renderer/features/agentic/run-controller.ts`: 실행, 승인, 취소와 stream 상태
- `renderer/features/agentic/workspace.ts`: workspace, thread와 model lock 정책
- `renderer/styles-v3/50-agentic.css`: desktop layout과 Agentic component styling
- `renderer/styles-v3/90-responsive.css`: 폭별 rail/drawer 전환

`renderer/app.ts`, preload와 main-process contract는 확장하지 않는다. 하나의 module이 비대해지면
view 전용 rendering helper를 Agentic 내부 module로 분리하되 feature facade를 확장하지 않는다.

## 반응형 기준

### 1320px 이상

- Global navigation, Task inbox, Run canvas, Work inspector 네 영역을 모두 표시한다.
- Run canvas의 최소 유효 폭은 560px, Work inspector는 300~340px를 유지한다.
- Task inbox는 240~300px 범위에서 줄어든다.

### 1024~1319px

- Task inbox를 기본 접힘 또는 overlay drawer로 전환한다.
- Work inspector는 300~320px로 유지한다.
- 중앙 view는 남은 폭 전체를 사용한다.

### 760~1023px

- Task inbox와 Work inspector를 각각 toolbar trigger로 여는 overlay drawer로 전환한다.
- Run header는 상태와 현재 활동을 두 줄로 줄이고 경과 시간은 overflow로 이동할 수 있다.
- `대화`, `변경`, `활동` view switcher와 composer는 항상 접근 가능해야 한다.

### 760px 미만

- shell의 기존 global navigation drawer 동작을 사용한다.
- Agentic은 단일 중앙 surface를 사용하고 Task inbox와 Work inspector는 한 번에 하나만 연다.
- Git diff는 가로 overflow를 허용하되 document 전체 horizontal overflow는 만들지 않는다.

## 접근성

- view switcher는 tablist/tab/tabpanel 또는 동일한 keyboard semantics를 제공한다.
- Task inbox의 현재 run은 `aria-current`, 현재 view는 `aria-selected`로 표시한다.
- 상태는 색뿐 아니라 텍스트와 아이콘으로 구분한다.
- 주요 control은 최소 36px, 좁은 화면에서는 44px target을 사용한다.
- 모든 interactive control에 명시적 label과 visible focus ring을 제공한다.
- run event 전체를 live region으로 읽지 않는다. 상태, 승인 요청과 완료/실패 요약만 알린다.
- drawer와 approval interrupt는 focus 이동, trap, Escape 닫기와 원래 trigger 복귀를 제공한다.
- Git diff와 긴 로그는 keyboard scroll이 가능하고 file 선택 상태가 screen reader에 전달돼야 한다.

## 검증 설계

### 정적·renderer smoke

- `npm.cmd run build`
- `npm.cmd run smoke:renderer-agentic`
- `npm.cmd run smoke:renderer-architecture`
- `npm.cmd run smoke:agentic-workspace-ui`
- `npm.cmd run smoke:agentic-rendering`
- `npm.cmd run smoke:agentic-completion-ui`
- `npm.cmd run smoke:agentic-git`
- `npm.cmd run smoke:agentic-approval-resume`
- `npm.cmd run smoke:agentic-approval-safety`
- `npm.cmd run smoke:agentic-cancel`
- `npm.cmd run smoke:agentic-error-surface`
- `npm.cmd run smoke:agentic-ui-encoding`

새 renderer 검증은 다음을 확인한다.

- 고정 4단계 stepper가 존재하지 않는다.
- Run header가 현재 활동과 TODO 완료율을 canonical state에서 계산한다.
- TODO와 Git summary가 desktop Work inspector에 함께 존재한다.
- `대화`, `변경`, `활동` 전환이 run과 각 view의 선택/scroll 상태를 보존한다.
- changed file 또는 `변경 검토`가 중앙 Git view를 연다.
- 기존 Git scope와 동작이 modal 없이 동일한 payload로 호출된다.
- 승인, 실패와 완료 상태가 중복 없이 올바른 위치에 나타난다.
- breakpoint별 drawer와 focus 복귀가 작동한다.

### Electron 시각 검증

1440×900과 1440×1024에서 시작 전, 실행 중, 승인 대기, 완료, 실패와 Git 상세 상태를
캡처한다. 1180×900, 1024×900, 760×900에서 rail/drawer 전환과 horizontal overflow를 확인한다.
승인된 시안과 실제 캡처를 같은 viewport에서 비교하고, 레이아웃·간격·타이포·테두리·focus와
잘림 차이를 수정한 뒤 다시 비교한다.

최종 gate로 `npm.cmd run smoke:all`을 실행한다.

## 완료 조건

- 실행 상태가 Run header 한 곳에 명확히 요약되고 고정 단계 flow가 제거된다.
- TODO가 desktop에서 항상 보이며 완료 근거와 현재 진행 항목을 구분한다.
- Git branch, 변경 파일과 staged 상태가 항상 보이고 상세 diff가 중앙 view에서 작동한다.
- 현재 Git의 scope, file, stage/unstage/revert, commit, push, PR과 worktree 기능이 유지된다.
- transcript, 활동 로그, 승인, 완료 결과와 오류 복구가 서로 중복되지 않는다.
- 시작 전부터 실패까지 핵심 상태가 keyboard와 screen reader로 조작 가능하다.
- 모든 지정 breakpoint에서 Run canvas가 주 작업 영역으로 유지되고 document overflow가 없다.
- preload, IPC, provider, 저장과 run semantics가 변경되지 않는다.
- 대상 smoke와 Electron 시각 검증 및 `smoke:all`이 통과한다.
