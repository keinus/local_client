# Knowledge Library Reader Fidelity Correction

## 목적

이 문서는 기존 Knowledge Library Reader 재설계의 시각적 충실도 기준을 교정한다. 기존 구현은 기능과 반응형 동작은 갖췄지만, 선택된 원본 이미지의 정보 구조와 화면 밀도를 충분히 보존하지 못했다.

이번 교정의 최우선 목표는 다음 원본 화면을 실제 구현의 화면 계약으로 사용하는 것이다.

![Knowledge Library 기준 화면](assets/2026-08-12-knowledge-library-reader-redesign.png)

- 원본 크기: `1586 × 992px`
- 원본 상태: Wiki 탭, 문서 트리 열림, `security / Suricata × ATT&CK / 위협 융합 코피스 안내` 선택, 문서 정보 닫힘
- 비교 원칙: 같은 viewport, 같은 문서, 같은 트리 확장 상태, 같은 drawer 상태에서 비교한다.

기존의 검색, 문서 선택, 편집, 문서 정보, 데이터 추가, Sources, 작업 복구 기능은 유지한다. 시각적 충실도를 이유로 데이터 모델, IPC, preload 또는 Electron 보안 경계를 변경하지 않는다.

## 기존 판정의 문제

기존 `design-qa.md`는 원본과 다른 문서 및 다른 검색 상태를 비교하면서 리더 면적과 반응형 동작 위주로 합격 판정을 내렸다. 이 판정은 무효다.

다음 차이는 콘텐츠 차이가 아니라 P1 수준의 구조적 불일치로 취급한다.

- 문서 탐색기가 폴더 트리 대신 큰 필터 영역과 단일 결과 카드로 보이는 상태
- 원본과 다른 상단 검색 및 action 배치
- 과도한 본문 좌측 여백과 지나치게 좁은 문서 column
- 제목이 원본보다 크고 여러 줄로 꺾이는 상태
- 탐색기와 본문 사이의 열 비율 및 divider 위치가 다른 상태
- 문서 정보와 편집 action이 원본과 다른 위계로 표시되는 상태

## 데스크톱 화면 계약

### 전체 구조

`1586 × 992px`에서 화면은 다음 좌표를 기준으로 구성한다. 브라우저 또는 Electron의 1px 반올림 차이는 허용하지만, 각 주요 경계의 오차는 `±4px` 이내여야 한다.

| 영역 | 기준 좌표 및 크기 |
| --- | --- |
| 전역 navigation | `x=0..231`, 너비 `232px`, 전체 높이 |
| Knowledge command bar | `x=232..1585`, `y=0..69`, 높이 `70px` |
| 문서 탐색기 | `x=232..499`, `y=70..991`, 너비 `268px` |
| reader 작업 영역 | `x=500..1585`, `y=70..991` |
| reader 내부 시작 | reader 왼쪽에서 약 `35px`, `y≈91px` breadcrumb 시작 |
| reader 본문 오른쪽 | viewport 오른쪽에서 약 `31px` 이전에 끝남 |

Knowledge 화면에서만 전역 navigation의 시각 폭을 원본의 `232px`에 맞춘다. Chat, Agentic, Admin의 기존 화면 구조는 변경하지 않는다.

### 상단 command bar

상단 bar는 원본과 같은 한 줄 구조를 사용한다.

1. 왼쪽: `Wiki / Sources` segmented control, 약 `170 × 38px`
2. 중앙: 검색 input, 약 `360 × 38px`, command bar 중앙 정렬
3. 오른쪽: `문서 목록` secondary button
4. 가장 오른쪽: `데이터 추가` primary button

`관리`는 독립된 상단 텍스트 action으로 노출하지 않는다. 관리 기능은 문서 header 또는 기존 overflow menu 안에 유지한다. 탭 count badge는 원본에 없으므로 기본 desktop 상태에서 표시하지 않는다.

### 문서 탐색기

탐색기는 원본의 조밀한 폴더 트리 구조를 기본 상태로 사용한다.

- header: `문서 목록`과 오른쪽 collapse control
- search: `문서 검색` input과 filter icon/action
- tree: folder row와 document row를 동일한 세로 리듬으로 표시
- folder row 높이: 약 `34px`
- document row 높이: 약 `34px`
- 1단계 indent: 약 `20px`
- 선택 행: 밝은 slate-blue 배경, 왼쪽 icon과 오른쪽 상태 dot 유지
- 기본 화면에서 folder/selection 관리 button 묶음과 큰 filter summary는 숨기고 overflow 또는 filter disclosure 안으로 이동
- footer 관리 도구는 문서 탐색의 주 시선을 방해하지 않도록 접힌 상태로 둔다.

검색어가 활성화된 경우에만 tree 영역을 검색 결과 목록으로 전환한다. 검색 결과가 없는 기본 fixture를 사용해 폴더 트리 대신 빈 카드가 보이는 캡처는 시각 QA 증거로 인정하지 않는다.

### reader header

reader header는 원본의 위계와 밀도를 따른다.

- breadcrumb: 문서 본문 위의 작은 한 줄
- title: 기본 `28px`, 한 줄 표시를 우선하며 가용 폭을 충분히 제공
- summary: `14~15px`, title 아래 한 줄 또는 짧은 두 줄
- `편집`: title 오른쪽의 primary-secondary action
- `문서 정보`: reader 오른쪽 상단 action
- freshness/management badge는 실제 상태가 있을 때만 작게 표시하며 title 가용 폭을 침범하지 않음
- 별도의 빈 command strip 또는 큰 badge cluster를 만들지 않음

### reader body

본문은 원본처럼 reader 작업 영역의 대부분을 사용한다.

- 본문 container를 인위적으로 `760~860px` 중앙 정렬하지 않는다.
- reader 좌우 padding은 desktop에서 약 `35px / 31px`를 기준으로 한다.
- body type: `14~15px`
- line height: `1.55~1.65`
- H2: 약 `21px`
- section divider와 table은 reader 가용 폭을 자연스럽게 사용한다.
- table cell은 조밀한 행 높이와 slate border를 사용한다.
- 제목과 일치하는 저장 Markdown 첫 H1은 중복 표시하지 않되, 다른 H1은 유지한다.

## 기준 fixture

시각 QA용 fixture는 원본과 동일한 구조와 문구를 사용한다.

- folder tree
  - `security`
    - `Suricata × ATT&CK`
      - `개요`
      - `위협 융합 코피스 안내` (선택)
      - `탐지 룰 매핑 가이드`
      - `탐지 예제`
      - `대응 절차`
  - `detections`
  - `mitigations`
  - `guides`
  - `references`
  - `runbooks`
  - `techniques`
  - `templates`

선택 문서에는 원본과 같은 breadcrumb, 제목, 소개 문장, `개요`, `데이터 구성` 표, `활용 방법`, `참고` section을 사용한다. UUID fixture 또는 영문 smoke 문서는 기능 검증에는 사용할 수 있지만 최종 디자인 비교 캡처에는 사용할 수 없다.

## 반응형 동작

원본 충실도 기준은 desktop `1586 × 992px` 상태가 우선이다. 기존 반응형 기능은 다음과 같이 유지한다.

- `<1180px`: 문서 탐색기를 overlay drawer로 전환하고 reader를 전체 폭으로 사용
- `<=760px`: 목록과 문서를 별도 pane으로 전환
- 문서 선택, 검색 query, 검색 active row, 탐색기 scroll, reader scroll을 viewport 전환 후 유지
- 문서 정보 drawer와 데이터 추가 workspace의 focus trap 및 focus 복원을 유지

반응형 화면은 원본 desktop을 단순 축소하지 않고, 원본의 타이포·색상·action 위계를 유지한 채 기존 동작 계약을 따른다.

## 구현 경계

주요 변경 대상은 다음과 같다.

- `renderer/features/knowledge/view.ts`: command bar, 탐색기 header, reader header markup 조정
- `renderer/features/knowledge/tree.ts`: 원본과 같은 기본 tree 밀도 및 QA fixture 표현 지원
- `renderer/styles-v3/60-knowledge.css`: desktop 열, spacing, typography, action 위계
- `renderer/styles-v3/90-responsive.css`: 1180/760 전환을 새 desktop 구조에 맞게 유지
- `scripts/smoke-cross-surface-ui.ts`: 동일 상태 `1586 × 992px` fidelity fixture 및 캡처
- Knowledge renderer/lifecycle/style smoke: 구조 및 접근성 회귀 방지

생성물인 `build/renderer/*`는 직접 수정하지 않는다. 새 frontend framework, state library, icon package, font dependency는 추가하지 않는다.

## 검증 계약

### 시각 비교

1. 원본과 구현을 모두 `1586 × 992px`로 준비한다.
2. 같은 Suricata 문서와 같은 tree expansion을 표시한다.
3. 원본과 구현 이미지를 한 comparison board에 나란히 둔다.
4. 다음 P0/P1/P2를 모두 제거할 때까지 수정과 캡처를 반복한다.
   - 주요 열 경계 오차 `>4px`
   - command bar control 순서 또는 정렬 불일치
   - 기본 tree 대신 filter/search card 표시
   - 제목 크기 또는 가용 폭 때문에 발생하는 원본과 다른 줄바꿈
   - 본문 좌우 여백 또는 문서 밀도의 명백한 차이
   - 색상, border, radius, control height의 눈에 띄는 불일치
5. `design-qa.md`는 새 비교 증거로 전면 교체하고 `final result: passed`일 때만 완료로 판단한다.

### 기능 및 접근성

- Wiki/Sources 전환, 문서 선택, 검색, 편집, 문서 정보, 데이터 추가가 동작해야 한다.
- 검색 ArrowUp/ArrowDown/Enter/Escape 및 active descendant가 유지되어야 한다.
- drawer와 modal의 focus 이동 및 복원이 유지되어야 한다.
- 2px focus indicator, 실제 dark surface 대비, horizontal overflow 부재를 검증한다.
- `1586 × 992`, `1024 × 800`, `760 × 900`을 캡처한다.
- 관련 focused smoke와 `npm.cmd run smoke:all`, `git diff --check`를 최종 실행한다.

## 완료 기준

- 동일 상태 comparison에서 원본과 구현의 3열 구조, command bar, tree 밀도, reader header, 본문 폭이 시각적으로 일치한다.
- desktop 주요 경계가 측정 허용 오차 안에 있다.
- UUID 또는 검색 결과 상태가 아닌 원본 대응 fixture가 최종 증거에 사용된다.
- 기존 Knowledge 기능과 반응형·접근성 계약이 유지된다.
- 새 `design-qa.md`가 이전 잘못된 판정을 명시적으로 대체하고 `final result: passed`를 기록한다.
- 전체 smoke suite와 diff check가 통과한다.
