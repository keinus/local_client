# Agentic Focus Canvas 디자인 QA

## 비교 기준

- Source visual truth: `D:\study\local_client\docs\superpowers\specs\assets\2026-08-09-agentic-focus-canvas-history-overlay.png`
- Implementation screenshot: `D:\study\local_client\output\agentic-focus-canvas-qa-implementation\history-reference-1635x962.png`
- Full-view comparison: `D:\study\local_client\output\agentic-focus-canvas-qa-implementation\history-reference-comparison.png`
- Source pixels: 1635 × 962, sRGB, 1×
- Implementation pixels: 1635 × 962, sRGB, CSS viewport 1635 × 962, deviceScaleFactor 1
- Density normalization: 불필요. source와 implementation을 같은 픽셀 크기와 1× 밀도로 비교했다.
- State: Agentic 실행 중, 작업 히스토리 오버레이 열림, 실행 항목 선택, Work inspector 표시
- Additional responsive evidence: `D:\study\local_client\output\agentic-focus-canvas-qa-implementation\history-1440.png` (1440 × 900)와 1180, 1024, 760px 자동 검증

## 전체 화면 비교

`history-reference-comparison.png`에서 source와 implementation을 한 캔버스에 1:1로 배치해 비교했다. 320px 히스토리 오버레이가 중앙 대화 캔버스 폭을 바꾸지 않고 열리며, 240px Work inspector와 중앙의 넓은 Focus Canvas가 의도한 우선순위를 유지한다. 헤더, 대화/변경/활동 탭, transcript, composer, Todo, Git 요약의 수직 흐름과 주요 경계선·반경·색 대비도 동일한 디자인 방향을 따른다.

별도 crop은 만들지 않았다. 원본 크기의 병렬 비교가 3282 × 962이어서 히스토리 행, 상단 상태, Todo 행, Git 요약, composer까지 확대 없이 판독할 수 있었고, 원본 상세 보기에서 각 영역을 개별 확인했다.

## 필수 fidelity surface

- Fonts and typography: 기존 제품의 한글 시스템 폰트와 굵기 체계를 유지했다. 제목/상태/본문/보조 정보의 계층, 줄 높이, 말줄임이 안정적이며 본문 폭은 최대 820px로 읽기 좋게 제한된다.
- Spacing and layout: 중앙은 `minmax(0, 1fr)`, inspector는 240px다. 히스토리는 320px absolute overlay라 캔버스를 축소하지 않는다. Todo는 한 줄 요약으로 밀도를 낮췄고 1024px 미만에서는 inspector가 drawer로 전환된다.
- Colors and tokens: 네이비 내비게이션, 화이트 캔버스, 청록색 실행/선택 상태를 기존 제품 토큰으로 연결했다. overlay scrim은 `rgba(16, 31, 28, 0.035)`로 낮춰 본문 가독성을 보존했다.
- Image quality and assets: 비교 대상에 사진·로고 일러스트 같은 래스터 자산은 없다. 아이콘은 기존 제품 아이콘 집합을 재사용하며 CSS/임시 이미지 대체물을 추가하지 않았다.
- Copy and content: `작업`, `작업 히스토리`, `새 작업`, `작업 상태`, `보기`처럼 행동을 직접 설명하는 한국어 라벨을 사용했다. workspace가 없을 때 Explorer/VS Code 액션은 비활성화 이유를 접근 가능한 설명으로 제공한다.
- States and accessibility: 검색, 실행 선택, 새 작업, 닫기, workspace 메뉴, Arrow/Home/End/Escape 키보드 이동, focus 복원, overlay 외부 클릭, reduced motion을 검증했다. 1440/1180/1024/760px에서 겹침과 주요 컨트롤 clipping이 없다.

## 비교 이력 및 해결된 Findings

- [P2] 히스토리 오버레이 scrim이 source보다 진해 중앙 본문을 과도하게 눌렀다.
  - Fix: scrim opacity를 0.035로 낮췄다.
  - Post-fix evidence: 최종 1635 × 962 병렬 비교에서 본문 계층이 유지되고 overlay 경계만 은은하게 분리된다.
- [P2] 완료 Todo의 evidence trigger가 별도 줄을 만들어 inspector 밀도가 source보다 높았다.
  - Fix: native `details/summary` 안에 상태와 제목을 한 줄로 결합하고 evidence는 접힌 상태로 이동했다.
  - Post-fix evidence: 최종 비교에서 Todo 세 행이 compact list로 유지된다.
- [P2] 초기 smoke fixture의 assistant 본문이 비어 있어 source와 정보 밀도를 비교하기 어려웠다.
  - Fix: 실제 작업 설명과 변경 요약을 담은 realistic fixture를 추가했다.
  - Post-fix evidence: transcript 본문과 activity card의 위계 및 최대 본문 폭을 최종 캡처에서 확인했다.
- [P2] 장문 assistant 출력이 중첩 `content-visibility`의 고유 높이로 축약되어 실제 내용만큼 scroll range가 생기지 않았다.
  - Fix: scroll list의 직접 자식은 축소되지 않게 하고, top-level message와 assistant text segment는 실제 높이를 계산하도록 조정했다.
  - Post-fix evidence: 전체 rendering smoke에서 11,039px transcript의 중간 위치를 유지한 채 runtime event를 추가하고, 18,134px로 늘어난 뒤에도 동일 scroll container와 사용자 위치가 보존됐다. 수정 후 1635 × 962 구현 화면을 다시 캡처해 최종 병렬 비교했다.

현재 남은 P0/P1/P2 finding은 없다.

## Follow-up Polish

- [P3] source와 smoke fixture의 시각·작업명·event 수는 데이터 차이로 완전히 같지 않다. 실제 제품 데이터가 바뀌는 영역이며 레이아웃 fidelity에는 영향을 주지 않는다.
- [P3] 운영체제 기본 글꼴 렌더링에 따라 한글 획의 antialiasing이 source 이미지와 미세하게 달라질 수 있다.

## 기능 검증

- 히스토리 열기/닫기, 검색 필터, 실행 선택 후 검색 초기화와 focus 복원
- workspace overflow menu의 키보드 이동과 disabled action 안내
- overlay open 전후 run canvas width 불변
- 1440px에서 run canvas 954px, Work inspector 240px, history 320px
- 1180px에서 run canvas 732px, 1024px에서 788px, 760px에서 inspector drawer 전환
- inspector에는 Git 요약만 표시하고 전체 파일/diff/stage는 `변경` 화면에 유지
- Electron smoke에서 렌더링 오류와 runtime interaction assertion 실패 없음

final result: passed
