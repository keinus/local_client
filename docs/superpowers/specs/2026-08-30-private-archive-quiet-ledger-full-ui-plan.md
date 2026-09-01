# 개인 기록 Quiet Ledger 전체 UI 재설계 계획

## 1. 결정 사항

- 제품 표기는 `개인 기록`, 영문 보조명은 `Private Archive`로 통일한다.
- 승인된 기준 시안은 [Quiet Ledger Chat](./assets/2026-08-30-private-archive-quiet-ledger-chat.png)이다.
- Chat, Agentic, Knowledge, Admin은 서로 다른 제품처럼 보이지 않도록 동일한 앱 셸, 색상 토큰, 선 체계, 컨트롤 높이와 타이포그래피를 사용한다.
- 기본 테마는 어두운 색이며, 앱 전체를 한 번에 밝은 색으로 전환할 수 있다. 사용자가 선택한 값은 로컬에 저장한다.
- shadcn의 Sidebar, Button, Toggle Group, Separator 조합 원칙을 현재 Electron + TypeScript 렌더러 구조에 맞게 적용한다. React나 shadcn 런타임을 새로 도입하지 않고 기존 기능과 IPC 계약을 유지한다.
- 장식적 그라디언트, 과도한 카드 중첩, 발광 효과, 큰 마케팅 문구를 사용하지 않는다. 정보 밀도가 높은 데스크톱 기록 도구로 보이게 한다.

## 2. 공통 디자인 시스템

### 2.1 색상

어두운 테마는 따뜻한 charcoal 계열을 바탕으로 하고, 선택·포커스·주요 행동에만 낮은 채도의 mineral blue를 사용한다.

| 역할 | Dark | Light |
| --- | --- | --- |
| 앱 배경 | `#111416` | `#F7F8F9` |
| 기본 표면 | `#171B1E` | `#FFFFFF` |
| 보조 표면 | `#1C2125` | `#F1F3F5` |
| 강한 표면 | `#22282D` | `#E9EDF0` |
| 본문 | `#EDF0F2` | `#171A1D` |
| 보조 본문 | `#A0A9B1` | `#65707A` |
| 희미한 본문 | `#737D86` | `#8A949D` |
| 경계선 | `#2B3238` | `#DEE3E7` |
| 강한 경계선 | `#3A434B` | `#CED5DB` |
| Primary | `#5D83D6` | `#315DCC` |
| Primary 강조 | `#82A3EA` | `#2449A7` |
| 선택 배경 | `#182235` | `#EAF0FF` |
| 글로벌 사이드바 | `#0C0F11` | `#F2F4F6` |

상태 색은 성공, 경고, 오류의 의미가 있는 경우에만 제한적으로 사용한다. 밝기 차이와 1px 경계선으로 구조를 나누며 표면마다 그림자를 넣지 않는다.

### 2.2 타이포그래피와 밀도

- UI 글꼴은 현재의 Pretendard/Noto Sans KR 계열을 유지한다.
- 본문 기본 크기는 14px, 보조 정보는 12px, 작은 메타 정보는 11px로 제한한다.
- 화면 제목은 18~20px, 섹션 제목은 14~16px로 사용한다.
- 본문 최대 읽기 폭은 840~920px, 응답 본문 행간은 1.7 전후로 유지한다.
- 기본 컨트롤 높이는 36px, 주요 목록 행은 40~44px로 맞춘다.

### 2.3 형태와 상태

- 기본 radius는 6px, 큰 패널도 8px를 넘기지 않는다.
- 주 패널은 카드로 띄우지 않고 열린 캔버스와 hairline separator로 나눈다.
- hover는 표면 밝기 한 단계 변화, active는 선택 배경과 왼쪽 2px 강조선, focus-visible은 2px blue outline을 사용한다.
- 아이콘 전용 버튼은 최소 36px 클릭 영역과 접근 가능한 이름을 가진다.
- 빈 상태, loading, error, disabled, selected 상태가 두 테마에서 모두 구분되어야 한다.

## 3. 전역 앱 셸 계획

### 데스크톱

- 224px 글로벌 사이드바 + 나머지 작업 영역 구조를 사용한다.
- 상단 브랜드 블록에 책 형태 표식, `개인 기록`, `Private Archive`를 배치한다.
- 주 메뉴는 Chat, Agentic, Knowledge, Admin 순서를 유지한다.
- 하단에는 테마 전환, 설정, 도움말을 둔다. 테마는 shadcn Toggle Group의 outline 패턴처럼 명확한 2상태 제어로 만든다.
- 활성 메뉴는 배경색과 2px 왼쪽 선으로 표시하고, 비활성 메뉴는 낮은 대비로 유지한다.

### 좁은 화면

- 760px 이하에서는 글로벌 사이드바가 왼쪽 drawer가 된다.
- 상단 52px 모바일 바에 메뉴 열기, 현재 화면 이름, 테마 전환을 둔다.
- drawer 바깥을 누르거나 Escape를 누르면 닫히고, 닫힌 후에는 열기 버튼으로 초점이 복귀한다.

## 4. Chat 상세 구현 계획

Chat은 승인 시안과 가장 직접적으로 일치해야 하는 기준 화면이다.

- 글로벌 사이드바 오른쪽에 284~292px 대화 목록 rail을 둔다.
- 대화 rail 상단은 `대화` 제목, 새 대화 버튼, 검색/정리 제어로 구성한다.
- 대화는 날짜 그룹과 단일 행 목록으로 표현한다. 선택 행은 카드가 아닌 선택 배경과 왼쪽 선으로 강조한다.
- 중앙 상단에는 대화 제목, 프리셋·모델·Wiki 범위를 한 줄 context strip으로 배치한다.
- 메시지는 말풍선 대신 문서형 transcript로 표시한다. 사용자 질문과 assistant 답변은 간격, 작은 역할 표기, 얇은 구분선으로 나눈다.
- 표, 인용, 코드, 출처는 본문 흐름 안에서 열린 형태로 표시한다. 출처는 별도 큰 카드가 아니라 작은 bordered row로 만든다.
- composer는 화면 아래에 고정된 단일 표면으로 유지하며 첨부, 입력, 전송, 모델 상태를 한 덩어리로 묶는다.
- 대화 rail 접기, 대화 선택, 검색, citation 열기, 첨부, 전송, 키보드 focus 동작을 그대로 유지한다.

## 5. Agentic 상세 구현 계획

- Quiet Ledger의 동일한 색상과 선 체계를 사용한다.
- 보조 rail은 workspace/run 목록과 상태 필터를 담당하고, 중앙은 실행 transcript, 오른쪽은 진행 상태와 승인/도구 상세를 담당한다.
- 중앙 transcript는 Chat과 같은 문서형 리듬을 쓰되 tool call, reasoning, approval은 작은 label과 좌측 상태선으로 구분한다.
- 실행 중 상태는 발광 애니메이션 대신 정적인 상태점, 진행 문구, 필요한 경우 얇은 progress line을 사용한다.
- 승인이 필요한 행동만 primary/destructive 버튼을 사용하고 나머지는 secondary/ghost 버튼으로 낮춘다.
- 터미널/코드 영역은 고정폭 글꼴과 강한 어두운 표면을 유지하되 앱 테마의 경계선과 radius를 따른다.
- workspace 전환, run 선택, prompt 입력, 승인/거절, 중지, 상세 panel 동작을 보존한다.

## 6. Knowledge 상세 구현 계획

- 글로벌 사이드바 다음에 292~310px explorer rail을 둔다.
- explorer 상단은 검색, 범위 필터, 새 문서/가져오기 행동으로 구성한다.
- 문서 트리와 검색 결과는 동일한 row 높이와 선택 상태를 사용한다.
- 중앙 reader/editor는 문서 제목, 메타 정보, 본문을 한 개의 열린 캔버스로 표시한다.
- 목차와 문서 상태 정보가 필요할 때만 오른쪽 보조 panel을 사용한다.
- 표의 header는 보조 표면, body는 기본 표면으로 하며 모든 grid line을 동일한 border token으로 통일한다.
- 탐색, 검색, 문서 선택, 편집/저장, 리뷰 상태, citation 이동, dirty-navigation 확인 동작을 보존한다.

## 7. Admin 상세 구현 계획

- 전역 셸 안에서 212~224px 설정 navigation, 중앙 form, 필요 시 오른쪽 상태 panel 구조를 사용한다.
- 설정 navigation은 General/Provider/RAG/Storage 등 기존 정보 구조를 유지하되 Chat 대화 rail과 같은 row 규칙을 사용한다.
- 중앙 form은 필드 그룹 사이 separator와 제목만 사용하며, 각 필드를 큰 카드로 감싸지 않는다.
- 입력, select, textarea, toggle, danger action은 공통 semantic token과 36px control 규칙을 따른다.
- 저장되지 않은 변경, 저장 성공, 연결 실패, provider 상태를 색상과 텍스트로 함께 표현한다.
- 검색, 설정 page 전환, 값 편집/복원/저장, provider 테스트, 위험 작업 확인 동작을 보존한다.

## 8. 반응형 계획

| 폭 | 동작 |
| --- | --- |
| `>= 1180px` | 글로벌 사이드바와 화면별 보조 rail을 모두 고정 표시한다. |
| `900~1179px` | 화면별 오른쪽 보조 panel을 접거나 overlay로 전환한다. |
| `761~899px` | 글로벌 사이드바는 유지할 수 있지만 보조 rail은 접기 가능한 drawer로 전환한다. |
| `<= 760px` | 글로벌 사이드바와 보조 rail 모두 drawer, 중앙 작업 영역은 단일 열이 된다. |

- 360px 폭에서도 수평 스크롤 없이 제목, 주요 행동, 입력기가 동작해야 한다.
- 데스크톱에서 줄바꿈되지 않던 command bar는 좁은 폭에서 두 줄 또는 overflow menu로 전환한다.
- 모든 overlay에는 scrim, Escape 닫기, 초점 복귀를 제공한다.

## 9. 구현 순서와 대상 파일

1. `renderer/styles-v3/00-tokens.css`에 dark 기본값과 light override를 정의한다.
2. `renderer/index.html`과 `main.ts`의 사용자 노출 브랜드를 `개인 기록 / Private Archive`로 바꾼다.
3. `renderer/features/shell/theme.ts`에 저장 가능한 테마 controller를 만들고 전역 셸에 연결한다.
4. `renderer/styles-v3/10-base.css`, `20-primitives.css`, `30-shell.css`에서 공통 컨트롤과 셸을 Quiet Ledger 규칙으로 맞춘다.
5. `40-chat.css`, `50-agentic.css`, `60-knowledge.css`, `70-admin.css`에서 화면별 표면과 separator를 semantic token으로 정리한다.
6. `90-responsive.css`에서 drawer와 좁은 화면 command bar를 검증한다.
7. 제품 문서와 현재 패키지 표기를 `개인 기록 / Private Archive`로 갱신한다. 안정적인 내부 storage key와 앱 ID는 migration 요청이 없으므로 보존하며, 이미 발행된 과거 release artifact 이름은 역사적 기록으로 유지한다.
8. renderer build와 관련 smoke를 갱신하고 실행한다.

## 10. 검증 기준

- 기본 시작 시 dark theme가 적용되고, light 전환 후 재시작해도 선택이 유지된다.
- 네 화면 모두 동일한 background, surface, border, text, focus token을 사용한다.
- Chat은 승인 시안의 정보 구조와 시각적 밀도에 가장 가깝다.
- 1440×900, 1024×768, 390×844에서 패널 경계, 제목, 목록, 본문, composer가 잘리거나 겹치지 않는다.
- 화면 전환, drawer, theme toggle, Chat rail, Knowledge 탐색, Agentic 실행 control, Admin navigation의 실제 클릭과 키보드 동작을 확인한다.
- console error가 없고 Electron 보안 smoke 및 관련 renderer smoke가 통과한다.
- 최종 구현 screenshot을 승인 시안과 같은 QA 입력에서 비교하고, 발견한 P0/P1/P2를 수정한 뒤 `design-qa.md`를 `final result: passed`로 끝낸다.
