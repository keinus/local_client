# Cross-Surface Slate Redesign Design

## 상태

2026-08-12 대화에서 승인된 설계다. 사용자는 기존 기능과 정보 구조를 유지하면서
Chat, Agentic, Knowledge의 헤더, 패널, 작업면을 현재 Admin control deck의 시각
언어로 재구성하는 범위를 선택했다. 이어서 기존 emerald/green accent를 제거하고
세 가지 저채도 팔레트 중 첫 번째인 slate blue를 Admin을 포함한 전 화면의 공통
팔레트로 선택했다.

승인된 시각 기준은 다음 이미지다.

![승인된 slate blue 시각 기준](assets/2026-08-12-cross-surface-slate-redesign.png)

이 이미지는 색상, 표면 대비, 선택 상태, 컨트롤 밀도와 경계 표현의 기준이다.
화면별 정보 구조는 현재 제품의 실제 Chat, Agentic, Knowledge, Admin 구현을 기준으로
한다.

## 목표

Personal Archive의 네 주요 화면을 하나의 차분한 desktop workbench로 통일한다.
완료된 제품은 다음 결과를 제공해야 한다.

- Admin, Chat, Agentic, Knowledge가 동일한 slate/graphite 색상 토큰을 사용한다.
- 형광색, emerald, teal, green 계열을 전역 UI 상태와 컨트롤에서 제거한다.
- 기존 화면의 기능, 정보 구조, 데이터 흐름, DOM 계약과 IPC 계약을 보존한다.
- Chat, Agentic, Knowledge의 밝은 작업면을 어두운 작업면으로 바꾼다.
- Admin control deck의 1px 경계, 촘촘한 컨트롤, restrained surface layering과
  focus treatment를 다른 화면에 적용한다.
- 긴 대화, Agentic transcript, Knowledge 문서를 어두운 화면에서도 오래 읽을 수
  있는 대비와 행간으로 표시한다.
- 기존 반응형 전환과 drawer 동작을 유지하며 대표 desktop 및 narrow viewport에서
  가로 넘침이 없어야 한다.

## 비목표

- 새 기능, 새 route, 새 설정 키 또는 새 runtime state 추가
- Chat, Agentic, Knowledge, Admin의 preload 또는 IPC payload 변경
- 대화, 실행, 문서, 설정 데이터 모델 변경
- 새로운 UI framework, state library, icon package 또는 font dependency 추가
- 전역 탐색 항목이나 화면별 주요 기능의 삭제 또는 재명명
- renderer 생성물인 `build/renderer/*` 직접 수정
- Electron의 `contextIsolation`, `sandbox`, `nodeIntegration: false` 또는
  `webSecurity` 변경

## 공통 시각 체계

### 색상 토큰

공통 토큰은 전 화면에서 같은 의미를 가져야 한다.

| 역할 | 값 | 사용 |
| --- | --- | --- |
| app background | `#0c1118` | 화면의 가장 낮은 작업면 |
| navigation | `#0f1621` | 전역 navigation과 가장 어두운 rail |
| surface | `#131b26` | 주요 panel과 읽기 작업면 |
| raised surface | `#1a2533` | 입력, 선택 row, secondary control |
| hover surface | `#202d3d` | hover와 transient emphasis |
| border | `#304054` | 기본 1px 경계와 divider |
| strong border | `#41556d` | focus 주변과 중요 구획 |
| accent | `#6f8fb7` | 선택, 링크, primary action |
| accent strong | `#94afd0` | focus, active emphasis, 중요한 값 |
| selected tint | `rgba(111, 143, 183, 0.16)` | 선택 row와 soft badge |
| primary text | `#eef2f7` | 제목과 본문 |
| muted text | `#9ba8b8` | 설명과 metadata |
| faint text | `#748297` | eyebrow와 낮은 우선순위 정보 |
| warning | `#c59a5a` | 승인 대기, 경고, 주의 필요 상태 |
| danger | `#d4777b` | 실패, 거부, 파괴적 action |

Green, emerald, teal, cyan과 fluorescent 계열은 공통 UI에서 사용하지 않는다.
성공 상태도 green으로 돌아가지 않는다. 성공은 slate accent, check icon과 명시적
label을 함께 사용한다. Warning과 danger는 기존 의미를 유지하되 채도를 낮춘다.

### 형태와 밀도

- 일반 control 높이는 34~36px다.
- control radius는 8px, 큰 panel radius는 10px다.
- 구획은 spacing과 1px divider를 먼저 사용한다. shadow는 dialog처럼 실제 elevation이
  필요한 경우에만 제한적으로 사용한다.
- gradient, glow, neon outline과 장식적인 blur를 사용하지 않는다.
- 본문은 14~16px, metadata와 control label은 11~13px를 기준으로 한다.
- 기존 Pretendard/Noto Sans KR 계열 fallback과 mono font를 유지한다.
- 모든 interactive control은 2px `:focus-visible` outline 또는 그에 동등한 명확한
  focus 표시를 제공한다.

### 상태 표현

- selected/active: slate accent text 또는 border와 selected tint를 함께 사용한다.
- success: slate accent + check icon + 상태 label을 사용한다.
- running/loading: slate accent와 progress text를 사용하며 레이아웃을 교체하지 않는다.
- warning/pending approval: muted amber + icon + 설명 label을 사용한다.
- failure/rejection/destructive action: muted coral + icon + 설명 label을 사용한다.
- disabled: 낮은 text contrast와 surface 차이를 함께 사용하되 control 경계는 유지한다.
- 어떤 상태도 색상만으로 전달하지 않는다.

## 화면별 설계

### Global shell

현재 246px 전역 navigation을 네 화면에서 유지한다. 브랜드, Chat, Agentic,
Knowledge, Admin, at-a-glance summary와 narrow viewport drawer 동작을 보존한다.
navigation 배경은 `navigation` token을 사용하고 active menu는 selected tint, accent
border와 accent-strong text를 사용한다. 화면 전환 시 navigation DOM을 재생성하지
않는 현재 persistent shell 계약을 유지한다.

### Admin

현재 graphite control deck의 구조가 기준이다. 72px command bar, 216px 설정
navigation, main content와 contextual status rail을 유지한다. 구현 변경은 emerald
계열 Admin 전용 토큰을 slate 공통 토큰에 연결하고, hard-coded green 상태를 공통
semantic state로 교체하는 데 집중한다.

설정 검색, dirty filter, save/reset/reload action, 설정 page 순서, contextual rail,
draft persistence와 action-specific status는 변경하지 않는다. Token, model, Skill,
MCP, vector와 process action이 config dirty state와 분리되는 현재 계약도 유지한다.

### Chat

현재 conversation rail과 main conversation 구성을 유지한다. 화면 내부에는 Admin과
같은 리듬의 command bar를 사용해 page title, model selection, RAG mode와 세부 설정을
정리한다. control ID와 event handler는 현재 구현을 그대로 사용한다.

Conversation area는 밝은 문서판 대신 열린 dark surface가 된다. User message는
selected tint를 절제해 사용하고 assistant answer는 별도 card에 가두지 않은 readable
content flow로 표시한다. Message group은 spacing과 divider로 구분한다. Markdown
heading, table, code block, quote, citation과 copy action은 공통 slate token을 사용한다.

Composer는 main canvas 하단의 명확한 작업 영역으로 유지한다. Attachment, send,
clear, model/RAG status, streaming과 abort 동작은 바꾸지 않는다. 입력 focus와 streaming
중 disabled state가 색상 외에도 label과 control state로 드러나야 한다.

### Agentic

현재 focused run workspace 구조를 유지한다. Run header와 workspace context, center
tabs, transcript/activity, composer, 우측 work-plan/Git inspector가 기존 data와 event
흐름을 그대로 사용한다.

Transcript는 열린 dark surface에 배치하고 user, assistant, tool, approval, error
segment를 semantic state로 구분한다. Tool activity는 raised surface와 divider를
사용하되 모든 event를 독립 card로 만들지 않는다. Approval은 muted amber, failure와
rejection은 coral, running과 completed는 slate accent와 label로 표현한다.

Work plan, Git summary, history overlay, change view와 narrow inspector drawer의 기존
동작을 유지한다. Run 시작, 중지, 승인, 거부, follow-up composer와 model lock 동작은
시각 변경 때문에 새로운 control path를 만들지 않는다.

### Knowledge

현재 Knowledge rail, Wiki/Raw 전환, 검색, tree, document body와 relation/status panel을
유지한다. 문서 본문은 흰 paper surface 대신 `surface` 위에서 읽히는 dark document
canvas로 변경한다. 본문 line length와 기존 outline navigation을 보존한다.

Heading, paragraph, list, table, code block, link, relation, freshness, lint와 sync state가
공통 tokens를 사용한다. Editable/raw mode의 textarea, toolbar, chip, change-set review와
import progress도 같은 control treatment를 사용한다. 저장, 동기화, import, materialize,
review와 navigation-confirmation 흐름은 바꾸지 않는다.

## 구성요소 경계

공통 색상 의미는 `renderer/styles-v3/00-tokens.css`가 소유한다. 화면별 layout과
예외는 기존 ownership을 유지한다.

- `30-shell.css`: 전역 navigation과 shell surface
- `40-chat.css`: Chat command bar, conversation, Markdown host와 composer
- `50-agentic.css`: Agentic run workspace, transcript와 inspector
- `60-knowledge.css`: Knowledge navigation, document surface와 editor/review state
- `70-admin.css`: Admin control deck layout과 Admin-specific component composition
- `80-markdown.css`: 공유 가능한 Markdown surface treatment
- `90-responsive.css`: 기존 breakpoint와 화면별 drawer/collapse 전환

Markup 변경은 CSS로 안전하게 표현할 수 없는 command-bar grouping이나 landmark가
필요할 때만 해당 feature의 `view.ts`에서 수행한다. 기존 ID, `data-*` action attribute,
ARIA relationship과 root delegation target을 보존한다. 화면별 feature facade와
`renderer/app.ts` composition order는 변경하지 않는다.

## 데이터 흐름과 오류 처리

시각 변경은 데이터 흐름에 새 단계를 추가하지 않는다.

```text
existing renderer state
-> existing feature view render
-> existing DOM/event contract
-> shared slate tokens and feature layout styles
```

Chat streaming, Agentic run event, Knowledge save/sync/materialize와 Admin config save의
현재 update order를 유지한다. Loading 중에는 기존 content를 지우거나 layout을
바꾸지 않고 해당 action과 status만 갱신한다.

오류는 현재 feature-owned notice, inline error, transcript error 또는 status rail에
표시한다. 공통 danger token과 icon/label을 사용하지만 오류 문구, retry boundary,
draft preservation과 IPC error propagation은 변경하지 않는다.

## 반응형 동작

- 1440x900: 네 화면의 기본 desktop composition을 검증한다.
- 1024x768: secondary rail collapse 또는 drawer 전환 후 main task가 수평으로 잘리지
  않아야 한다.
- 760px 폭: 현재 global navigation drawer와 feature-specific drawer/overlay를 유지하고
  primary action, composer와 document controls가 viewport 안에 남아야 한다.
- 기존 breakpoint를 우선 사용한다. 새 breakpoint는 실제 clipping을 해결하는 최소
  범위에서만 추가한다.
- 어느 viewport에서도 `scrollWidth > clientWidth`인 주요 root가 없어야 한다.

## 접근성

- text와 control contrast는 실제 dark surface에서 WCAG AA를 만족해야 한다.
- focus indicator는 모든 button, input, select, textarea, disclosure와 keyboard-navigable
  row에서 보여야 한다.
- success, warning, failure와 selected state는 icon, label, border 또는 shape를 함께
  사용한다.
- 기존 label, `aria-live`, `aria-current`, `aria-expanded`, landmark와 keyboard navigation
  계약을 유지한다.
- `prefers-reduced-motion` 사용자는 새로운 상태 transition animation을 강제받지 않는다.

## 검증

구현은 정적 build가 아니라 실제 Electron render를 기준으로 검증한다.

1. `npm run build:chat-viewer`로 Markdown viewer bundle을 갱신한다.
2. Chat, Agentic, Knowledge, Admin renderer smoke와 architecture smoke를 실행한다.
3. 변경된 semantic token과 screen-scoped selector를 검증하는 smoke assertion을 추가한다.
4. 기존 Chat streaming/composer, Agentic run/approval, Knowledge navigation/save와 Admin
   search/dirty/save 경로를 실제 Electron UI에서 확인한다.
5. 1440x900, 1024x768, 760px에서 대표 화면과 상태를 캡처한다.
6. 승인된 시각 기준과 구현 캡처를 같은 크기의 comparison input으로 확인한다.
7. palette, navigation, top controls, surface hierarchy, typography, border/radius, semantic
   states, Markdown readability와 responsive overflow를 비교한다.
8. material mismatch를 수정한 뒤 재캡처하고, 마지막에 `npm run smoke:all`과
   `git diff --check`를 실행한다.

대표 검증 상태는 다음과 같다.

- Admin: AI 연결 page, selected navigation, save action, warning/status rail
- Chat: active grounded answer, citations/table, focused composer와 streaming/disabled state
- Agentic: running transcript, approval pending, failed event와 right inspector
- Knowledge: Wiki document read mode, raw/editor mode, sync/import status

## 완료 기준

- 승인된 slate palette가 네 화면에 일관되게 적용된다.
- green, emerald, teal, cyan과 fluorescent accent가 네 화면과 주요 상태에서 남지 않는다.
- 성공, 경고, 실패와 선택 상태가 색상 외의 signal을 가진다.
- Admin 구조와 모든 기존 설정 동작이 유지된다.
- Chat, Agentic, Knowledge가 dark workbench surface를 사용하면서 기존 정보 구조와 핵심
  workflow를 유지한다.
- 긴 Markdown, transcript와 Knowledge 문서가 dark surface에서 읽기 어렵지 않다.
- 1440x900, 1024x768, 760px에서 주요 content와 action이 잘리지 않는다.
- 기존 DOM ID, action attribute, feature facade, preload, IPC와 Electron security contract가
  변경되지 않는다.
- targeted smoke, 실제 Electron UI 검증, visual comparison과 `smoke:all`이 통과한다.
