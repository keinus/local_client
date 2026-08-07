# Chat UI Focused Canvas Redesign

## 상태

2026-08-07 대화에서 승인되었다. 사용자는 현재 Chat 화면 감사 후 생성된 세 개의
시각 시안 중 표시 순서 기준 1번을 선택했다.

이 문서는 현재 Chat 기능과 renderer 모듈 경계를 유지하면서, 선택한 시안의
대화 중심 정보 구조와 시각 체계를 실제 Electron 화면에 적용하기 위한 기준이다.

## 목표

Personal Archive Chat을 모델과 RAG 설정이 먼저 보이는 제어 화면에서, 답변을
읽고 근거를 확인한 뒤 다음 질문을 이어가는 대화 작업면으로 바꾼다.

완료된 화면은 다음 결과를 제공해야 한다.

- 전역 탐색과 대화 목록이 차지하는 고정 폭을 줄여 대화 캔버스를 넓힌다.
- 모델, 모드, RAG 상태를 하나의 Context 요약으로 통합한다.
- 일반 문단은 편안한 읽기 폭으로 제한하되 표, 코드와 Mermaid는 필요한 폭을
  사용할 수 있게 한다.
- 사용자 메시지, Assistant 답변, citation과 메시지 작업의 소유 관계를
  명확히 보여준다.
- 작성기를 한 개의 표면으로 단순화하고 긴 초안이 답변 영역을 과도하게
  침범하지 않게 한다.
- 900px와 760px 화면에서도 transcript를 화면의 주 작업 영역으로 유지한다.
- 기존 preload API, IPC payload, 대화 상태, RAG 동작과 Markdown 렌더링 기능을
  보존한다.

## 조사와 감사 근거

현재 화면의 실제 Electron 렌더러를 1440×900, 900×900, 760×900에서 캡처하고
빈 상태, 세부 설정, 실제 대화, 긴 초안과 citation 오류를 확인했다.

- 1440px 화면은 전역 내비게이션 246px과 대화 목록 292px을 고정 사용한다.
- 900px 화면은 메시지 영역 높이가 296px까지 줄어든다.
- 760px 화면은 메시지 영역 높이가 280px에 그친다.
- 모델, 모드, 상태와 RAG 범위가 상단의 여러 층에서 반복된다.
- citation 오류가 클릭 위치가 아니라 작성기 하단에 표시된다.
- 작성기는 바깥 카드, 입력 박스, footer의 삼중 표면이며 최대 400px까지
  확장된다.

전체 감사와 측정값은
`output/chat-ui-audit-2026-08-07/audit.md`와 같은 폴더의 `evidence.json`에
보관되어 있다.

제품 패턴은 ChatGPT Projects의 대화/도구 분리, Perplexity의 source 선택과
citation 투명성, Claude Projects의 프로젝트 지식과 chat 분리를 참고했다.
공통 원칙은 대화 표면에는 현재 작업에 필요한 맥락만 남기고, 관리 기능은
점진적으로 노출하는 것이다.

## 선택한 시각 방향

![선택한 Chat 시안 1](assets/2026-08-07-chat-ui-redesign-option-1.png)

선택안의 핵심은 `Focused Canvas`다. 좁은 graphite 전역 rail, 접을 수 있는
대화 목록, 최소화된 상단 Context bar, 가운데 읽기 열, 한 개 표면의 작성기를
사용한다. 밝은 대화 캔버스와 muted teal 강조색은 현재 Personal Archive의
토큰을 계승한다.

참조 이미지는 정보 구조, 비율, 위계와 밀도의 시각 목표다. 이미지에 표시된
합성 대화 제목, 시간과 문서명은 샘플이며 런타임 데이터가 우선한다.

## 범위

### 포함

- Chat 활성 상태의 전역 내비게이션 compact rail 표현
- 대화 목록 rail과 접기/열기 동작
- Chat 상단 header와 Context control 재구성
- transcript 폭, 사용자/Assistant 메시지 anatomy와 message toolbar
- citation source strip과 오류 피드백 위치
- 빈 상태와 시작 프롬프트
- 작성기 구조, 자동 확장, attachment와 send 배치
- 1180px, 1024px, 760px 기준 반응형 동작
- 접근성 label, focus, live region, 대비와 hit target 보강
- 변경 구조에 맞는 renderer smoke 검증

### 제외

- provider, RAG 검색, citation 생성과 thread 저장 방식 변경
- 새로운 모델 API 또는 새로운 Wiki 기능 추가
- Agentic, Knowledge와 Admin 콘텐츠 화면 재설계
- 모바일 전용 앱 또는 터치 전용 인터랙션 구현
- 대화 공유, 분기, 재생성과 같은 현재 존재하지 않는 기능 추가

## 정보 구조

Chat 화면은 다음 다섯 영역으로 나눈다.

1. `Global rail`: 제품 전역 이동과 브랜드만 소유한다.
2. `Conversation rail`: 새 대화, 대화 검색, 현재/최근 대화만 소유한다.
3. `Chat header`: 대화 제목, 찾기, Context 요약과 overflow만 소유한다.
4. `Transcript`: 메시지, citation과 메시지별 작업을 소유한다.
5. `Composer`: attachment, Sources, Mode, 입력과 전송을 소유한다.

상태, 모델과 검색 범위를 별도 카드로 반복하지 않는다. 정상 상태에서는
`Balanced · local-mvp-model · Wiki 20`처럼 하나의 Context control로 축약한다.

## 화면 구성

### Global rail

- 1181px 이상에서는 너비 92px의 compact rail을 사용한다.
- 브랜드 mark, Chat, Agentic, Knowledge, Admin과 하단 account affordance를
  배치한다.
- 아이콘과 짧은 이름을 함께 사용하고 현재 메뉴만 muted teal 표면으로
  강조한다.
- Chat 이외 화면의 기능과 route는 변경하지 않는다. compact 표현으로 인해
  다른 view의 레이아웃이 깨지지 않는지 회귀 검증한다.
- 1080px 이하에서는 현재처럼 메뉴 버튼으로 여는 overlay drawer가 된다.

### Conversation rail

- 1440px 기준 너비는 300–320px로 한다. Global rail과 합한 고정 폭은 현재
  538px보다 작아야 한다.
- header에는 `대화`, 접기 버튼과 전체 개수를 둔다.
- `+ 새 대화`를 rail의 첫 primary action으로 유지한다.
- 검색과 대화 목록은 하나의 연속된 surface에서 row separator로 구분한다.
- thread row는 제목, 한 줄 preview와 상대 시간을 보여준다.
- 1024px 이하에서는 고정 rail을 제거하고 Chat header의 `대화` 버튼이 여는
  overlay drawer로 전환한다.
- 760px에서 대화 목록을 상단 고정 rail로 바꾸지 않는다.

### Chat header와 Context

- header 높이는 기본 64px 이내로 유지한다.
- 왼쪽에는 현재 대화 제목, 오른쪽에는 Context control, 찾기와 overflow를 둔다.
- 기존 상태/모델/RAG 카드 세 개는 제거한다.
- Context control을 열면 다음 순서로 설정을 보여준다.
  - 응답 Mode: Balanced, Deep Wiki, Fast
  - Model: 현재 대화 모델 선택
  - Sources: 통합 RAG on/off와 현재 source scope
  - Advanced: Top-K와 실시간 응답
- 모델 목록 새로고침은 Context panel의 secondary action으로 남기되 정상
  대화 화면에는 노출하지 않는다.
- Context 값을 바꾸면 현재 대화에만 적용된다는 설명을 panel 안에 표시한다.

### Transcript

- prose reading column은 최대 800px로 하고 화면 가운데 정렬한다.
- 표, 코드, Mermaid와 넓은 미디어는 최대 980px까지 breakout할 수 있다.
- 사용자 메시지는 오른쪽 정렬, 최대 폭 72%의 soft teal bubble로 표현한다.
- Assistant 메시지는 흰 base surface 위의 editorial layout으로 표현하고
  전체 카드 테두리를 사용하지 않는다.
- role과 시간은 메시지 상단의 작은 meta row로 묶는다.
- 메시지 작업은 메시지 하단 toolbar에 `본문 복사`, `Wiki 저장`과 현재 존재하는
  작업만 배치한다. 영문 `Copy body`는 사용하지 않는다.
- 스트리밍 표시는 생성 중인 Assistant 메시지 meta에만 나타난다.

### Citation과 source

- citation chip은 현재 답변 안에서 `[D1]` 형식을 유지한다.
- Assistant 메시지 하단에 접을 수 있는 `출처 N개` source strip을 둔다.
- citation을 클릭하면 해당 source row를 펼치고 선택 상태를 표시한다.
- source row는 문서명, source kind, 경로/페이지와 열기 동작을 제공한다.
- 상세 원문은 기존 dialog 흐름을 유지하거나 우측 inspector로 확장할 수 있지만,
  기본 구현은 선택 시안과 같은 inline source strip을 사용한다.
- 문서를 찾을 수 없는 경우 오류를 같은 Assistant 메시지의 source strip에
  표시한다. 작성기 footer에는 citation 오류를 표시하지 않는다.

### Composer

- composer는 바깥 shell과 textarea가 하나의 surface처럼 읽히게 한다.
- 기본 높이는 104–120px, 자동 확장 상한은 240px로 한다.
- 상한을 넘는 텍스트는 textarea 내부 스크롤을 사용한다.
- 왼쪽부터 attachment, Sources, Mode를 배치하고 전송은 오른쪽 끝에 둔다.
- `비우기`는 상시 footer에서 제거하고 composer overflow 안으로 이동한다.
- 정상 상태 문구는 제거한다. 전송, 첨부 또는 provider 오류처럼 사용자가
  행동해야 하는 상태만 composer 인접 영역에 표시한다.
- 760px 이하에서 주요 control의 최소 hit target은 44×44px로 한다.

### 빈 상태

- 빈 상태는 transcript reading column과 같은 정렬 축을 사용한다.
- 큰 소개 문구 대신 한 문장의 안내와 3개 이하의 compact starter action을 둔다.
- starter는 `Wiki 요약`, `근거 찾기`, `수정 후보`의 현재 의도를 유지한다.
- starter action은 새 기능을 생성하지 않고 기존 draft 입력 동작을 호출한다.

## 반응형 기준

### 1180px 이하

- Global rail은 84px까지 축소할 수 있다.
- Conversation rail은 260px로 축소한다.
- Context control은 한 줄 요약을 유지하고 overflow action을 합친다.

### 1024px 이하

- Conversation rail은 overlay drawer로 전환한다.
- transcript와 composer가 남은 전체 폭을 사용한다.
- Global navigation은 메뉴 버튼으로 여는 drawer가 된다.
- 정상 상태에서 header와 composer를 제외한 transcript 높이는 viewport의
  55% 이상이어야 한다.

### 760px 이하

- Chat header는 제목과 `대화`/Context 두 개의 compact action만 우선 노출한다.
- 찾기와 overflow는 secondary menu로 이동한다.
- 사용자 메시지는 최대 폭 88%까지 허용한다.
- source strip은 한 열 row로 바뀐다.
- composer Mode와 Sources는 icon + 짧은 label로 축약한다.
- 문서 가로 overflow를 만들지 않는다.

## 상태와 오류 처리

- `idle`: 별도 상태 카드나 `준비됨` 문구를 표시하지 않는다.
- `streaming`: 현재 Assistant meta와 send/stop 위치에만 표시한다.
- `model unavailable`: Context control을 warning tone으로 바꾸고 panel 안에
  새로고침과 Admin 이동 경로를 제공한다.
- `RAG disabled`: Context 요약에서 `Sources off`를 명시한다.
- `citation missing`: 해당 메시지 source strip에서 경로와 실패 이유를 보여준다.
- `attachment error`: composer 바로 위에 표시하고 사용자가 닫을 수 있게 한다.
- `send error`: draft를 보존하고 composer 인접 영역에 재시도 가능한 오류를
  표시한다.
- `long draft`: composer 240px 상한 이후 내부 스크롤을 사용하며 transcript
  scroll position을 변경하지 않는다.

## 접근성

- `textarea`와 대화 검색은 visible 또는 visually-hidden label과 연결한다.
- 메시지 목록의 `role="log"`, `aria-live="polite"`를 유지한다.
- Context와 Conversation drawer trigger는 `aria-expanded`와 `aria-controls`를
  제공한다.
- citation 선택과 source strip 확장은 키보드로 실행할 수 있어야 한다.
- placeholder를 포함한 일반 텍스트 대비는 4.5:1 이상으로 조정한다.
- 760px 이하 interactive target은 최소 44×44px, 데스크톱은 최소 36px을
  유지한다.
- focus-visible ring은 background와 3:1 이상 구분되게 한다.
- motion 감소 설정에서는 drawer와 panel transition을 제거한다.

## 구현 경계

현재 모듈의 기능 소유권을 유지한다.

- `renderer/features/chat/view.ts`: shell, header, controls, composer와 empty state
- `renderer/features/chat/events.ts`: drawer, Context, composer와 keyboard event
- `renderer/features/chat/messages-view.ts`: message actions, citation source strip와
  citation detail 흐름
- `renderer/chat-markdown-viewer.tsx`: markdown, table, code, citation chip과 message
  anatomy
- `renderer/styles-v3/40-chat.css`: Chat layout, rail, header, composer
- `renderer/styles-v3/80-markdown.css`: transcript와 markdown message styling
- `renderer/styles-v3/90-responsive.css`: 1180/1024/760 반응형 전환

preload, IPC와 main-process contract는 변경하지 않는다. 시각 상태가 필요한
경우 renderer state에 view-only boolean을 추가하되 저장 schema를 늘리지 않는다.

## 검증 기준

### 기능

- 새 대화, 대화 검색/선택, 대화 찾기, model/mode/RAG/Top-K 변경이 기존과
  동일하게 동작한다.
- attachment 추가/제거, Enter 전송, Shift+Enter 줄바꿈과 draft 보존이 동작한다.
- markdown, table, code, Mermaid, copy와 Wiki 저장이 회귀하지 않는다.
- citation 클릭, source 펼침, 문서 열기와 missing-source 오류가 동작한다.

### 시각

- 1440×900에서 Global + Conversation 고정 폭 합계가 430px 이하이다.
- 1440×900에서 짧은 draft 기준 transcript 높이가 580px 이상이다.
- 900×900과 760×900에서 transcript 높이가 각각 460px 이상이다.
- 900px 이하에서 Conversation rail은 고정 폭이나 상단 고정 rail을 사용하지
  않는다.
- 일반 prose 폭은 800px 이하이며 표/코드는 필요 시 더 넓게 표시된다.
- composer는 짧은 draft에서 120px 이하, 긴 draft에서 240px 이하이다.
- 모든 검증 viewport에서 document horizontal overflow는 0px이다.

### 접근성 및 자동 점검

- keyboard-only로 새 대화, thread 선택, Context 변경, citation 열기와 전송을
  수행할 수 있다.
- visible focus, label 연결, live region과 contrast 점검을 수행한다.
- 기존 Chat/renderer smoke를 실행하고 새 레이아웃 owner와 breakpoint를
  검증하는 smoke를 추가하거나 갱신한다.
- Electron에서 빈 상태, 실제 대화, Context open, 긴 draft, citation success/error,
  1440px, 900px, 760px 화면을 다시 캡처해 선택 시안과 비교한다.

## 완료 조건

- 선택 시안의 정보 위계와 밀도가 현재 제품에서 재현된다.
- 감사에서 확인된 공간 손실, 중복 상태, composer 과성장과 citation 피드백
  분리 문제가 해결된다.
- 기존 Chat 기능과 IPC contract가 회귀하지 않는다.
- 관련 smoke와 실제 Electron visual QA가 통과한다.
