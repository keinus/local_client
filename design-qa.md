# Knowledge Library Reader Redesign QA

## 비교 기준과 증거

- 시각적 원본: `docs/superpowers/specs/assets/2026-08-12-knowledge-library-reader-redesign.png`
- 구현 전체 화면: `output/wiki-reader-expanded.png`
- 구현 반응형 화면: `output/knowledge-library-reader-redesign/knowledge-1440x900.png`, `knowledge-1024x800.png`, `knowledge-760x900.png`
- 상태 화면: `knowledge-document-info-1440x900.png`, `knowledge-add-data-1440x900.png`
- 최종 전체 비교판: `output/knowledge-library-reader-redesign/qa/comparison-reader-full-final.png`
- 최종 집중 비교판: `output/knowledge-library-reader-redesign/qa/comparison-reader-focus-final.png`
- 뷰포트: 1440 x 900, 1024 x 800, 760 x 900 CSS px; 구현 캡처는 `deviceScaleFactor: 1`이다.
- 원본 이미지는 1586 x 992px이며 전체 비교판에서 1440 x 900px로 비례 정규화했다. 구현 lifecycle 캡처는 1440 x 1024px 중 상단 1440 x 900px를 사용했다.

원본은 일반 문서 트리와 한국어 보안 문서를 보여 주고, 구현 증거는 격리된 Electron 프로필의 검색 결과 또는 임시 lifecycle 문서를 보여 준다. 따라서 문서명·문서 수·검색 상태는 직접 일치 항목이 아니다. 비교 판정은 사용자가 선택한 시안의 정보 위계, 영역 비율, 리더 가독성, 다크 표면, 오버레이와 반응형 전환을 기준으로 했다.

## 최종 대조 결과

- 1440px: Wiki가 기본 탭이며 약 200px 탐색기와 우세한 리더가 나란히 배치된다. 리더는 760-860px 본문 폭, 28-32px 문서 제목, 17px/1.7 본문 규격을 유지한다.
- 1024px: 리더가 작업 영역을 소유하며 `문서 목록`을 열면 탐색기와 백드롭이 오버레이로 나타난다. 고정된 오른쪽 rail은 없다.
- 760px: 목록과 문서가 동시에 겹치지 않는 별도 pane으로 전환된다. 명령 헤더는 실제 콘텐츠 높이를 차지해 `관리`와 문서 제목이 겹치지 않는다.
- 문서 리더: 저장된 Markdown의 첫 H1이 표시 제목과 같을 때에만 리더 표현 계층에서 중복 H1을 생략한다. 다른 H1과 저장 원문은 유지한다.
- 작업 제어: `Wiki 편집`, `문서 정보`, `관리`가 문서 헤더의 명확한 우선순위로 모이고, 별도 빈 관리 스트립은 없다.
- 표와 코드: Markdown 표의 header/body, drawer, 데이터 추가 workspace가 모두 slate dark token을 사용한다. 밝은 흰색 작업 표면으로 회귀하지 않는다.
- 문서 정보: 비모달 오른쪽 drawer로 열리며 본문을 영구 축소하지 않는다. Source, backlink/outlink, revision, outline/lint 맥락이 한곳에 모인다.
- 데이터 추가: 정확히 다섯 입력 유형을 보여 주며 데스크톱에서는 집중 overlay, 좁은 화면에서는 full-screen 흐름으로 동작한다.

## 상호작용과 접근성 증거

- Wiki 검색의 ArrowUp/ArrowDown/Enter/Escape, 선택 문서 복원, 검색·목록·리더 scroll 보존을 실제 Electron lifecycle에서 검증했다.
- 1024px 탐색기 overlay, 760px 목록/문서 전환, 문서 정보 Escape/focus 복원, 데이터 추가 focus trap/취소/재개를 검증했다.
- 문서 표와 주요 surface의 computed background/text, 2px focus ring, 가로 overflow, permanent right rail 부재를 비공허한 CDP assertion으로 확인했다.
- 격리된 capture fixture는 UUID 경로의 소유권을 확인한 뒤 해당 Wiki 행만 삭제하며, portable 데이터 폴더도 검증 후 정리한다.
- lifecycle 결과의 `runtimeErrors`는 비어 있었고 최종 전체 smoke 144개가 통과했다.

## 발견 및 수정 이력

### Iteration 1 — blocked

- [P1] 검색 결과가 고정 200px grid row에 눌려 36px 높이로 겹쳤고 freshness badge가 밝은 표면을 사용했다.
- 수정: 결과 목록을 top-packed `max-content` row로 바꾸고 검색 결과 텍스트와 badge를 scoped dark slate token으로 정리했다.
- 재검증: 19개 결과의 첫 row는 114px, scroll height는 5750px이며 겹침이 없었다.

### Iteration 2 — blocked

- [P1] 기존 cross-surface 캡처는 빈 Knowledge 상태만 검사해 표, drawer, 데이터 추가, 1024px overlay가 없어도 통과할 수 있었다.
- 수정: 고유 임시 Wiki를 만들고 populated table, 1440px 문서 정보/데이터 추가, 1024px 열린 탐색기, 760px detail pane을 직접 검증·캡처하도록 만들었다. CSS contract도 실제 적용 rule/token을 검사하도록 강화했다.
- 재검증: 모든 required selector count가 양수이고 임시 Wiki 및 portable profile 정리가 확인됐다.

### Iteration 3 — blocked

- [P2] 760px에서 고정 44px Knowledge header 밖으로 `관리`가 넘쳐 문서 제목 영역과 겹쳤다.
- 수정: 760px 이하에서 명령 헤더가 실제 toolbar 높이를 차지하게 했다.
- 재검증: header는 y=72-272, detail은 y=272에서 시작하며 교차 영역이 없다.

### Iteration 4 — blocked

- [P2] 문서 header title 아래에 같은 Markdown H1이 반복되고, 보조 `관리` 메뉴가 별도 전폭 빈 strip을 차지했다.
- 수정: 표시 제목과 일치하는 첫 ATX H1만 reader 표현에서 생략하고, 관리 menu를 header action group으로 이동했다. 저장 Markdown과 불일치 H1은 유지된다.
- 재검증: populated lifecycle 화면에서 문서 제목은 한 번만 보이며 본문 heading·표는 유지되고, 빈 command strip이 사라졌다.

### Iteration 5 — passed

- 최신 1440/1024/760 populated 캡처와 문서 정보/데이터 추가 캡처를 모두 재검토했다.
- 정규화한 전체·집중 비교판에서 영역 비율, 문서 위계, dark surface, responsive pane 전환을 원본과 함께 대조했다.
- 남은 차이는 테스트 UUID·영문 콘텐츠 및 일반 트리와 검색 결과 간 상태 차이뿐이다. 이는 제품 레이아웃 결함이 아니며 P3 증거 콘텐츠 차이로 분류한다.

## 최종 판정

해결되지 않은 P0, P1, P2는 없다.

final result: passed
