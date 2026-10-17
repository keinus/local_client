> 과거 설계 기록: 이 문서의 Source 관리·Source만 보관·승격 UI는 폐기되었습니다. 현재 제품은 [Wiki 작성 흐름](../../../README.md)을 따르며, 기존 raw 데이터와 초안은 호환 목적으로 유지합니다. 아래 내용은 당시 설계 이력입니다.

# Knowledge Library Reader Redesign

## 상태와 시각 기준

2026-08-12 대화에서 승인된 Knowledge 전면 재설계다. Knowledge의 기본 역할을
Source 처리 화면이 아니라 **Wiki 검색, 조회, 읽기와 편집을 위한 라이브러리**로
정의한다. Source는 상단의 보조 탭으로 유지하고, Source 검토와 Wiki 생성은 사용자가
`데이터 추가`를 시작했을 때만 단계형 흐름으로 표시한다.

승인된 시각 기준은 다음 이미지다.

![승인된 Knowledge library reader](assets/2026-08-12-knowledge-library-reader-redesign.png)

이미지는 화면 비중, 위계와 밀도의 기준이다. 정확한 문구와 데이터는 현재 제품의
실제 모델과 이 문서의 계약을 따른다. 기존 cross-surface slate 토큰, 246px 전역
navigation과 dark workbench 언어는 유지한다.

## 목표

- 문서를 연 상태에서 Wiki 본문이 Knowledge 작업공간의 주인공이 되게 한다.
- 11,269개 이상의 문서를 검색, 폴더 탐색과 키보드 조작으로 빠르게 찾게 한다.
- 조회와 편집을 같은 넓은 문서 canvas에서 자연스럽게 전환한다.
- Source 전체 목록은 필요할 때 접근 가능한 보조 탭으로 유지한다.
- Source 수집, 확인, 정리와 Wiki 저장을 `데이터 추가` 흐름 안에서 이해 가능한 한
  작업으로 연결한다.
- desktop, 중간 폭과 narrow viewport에서 문서 가독성과 선택 맥락을 보존한다.

## 비목표

- Wiki, raw source, change set, revision, claim, evidence 또는 vector 데이터 모델 변경
- preload, IPC와 main-process 계약 변경
- Source를 기본 RAG corpus에 포함하거나 freshness 정책을 변경
- 새로운 frontend framework, state library, icon package 또는 font dependency 추가
- Chat, Agentic 또는 Admin의 정보 구조 재설계
- 생성물인 `build/renderer/*` 직접 수정
- Electron 보안 기본값 변경

## 기본 정보 구조

### 상단 command bar

Knowledge 상단에는 다음 요소만 상시 표시한다.

1. `Wiki / Sources` 전환
2. 현재 탭에 맞는 통합 검색
3. 접힌 탐색기를 여는 `문서 목록`
4. 유일한 주요 action인 `데이터 추가`

기존 `Markdown 가져오기`, 새 Wiki/Source, folder import와 KB ZIP 복원은 각기 다른
상단 button으로 노출하지 않는다. 새 Wiki 직접 작성은 `데이터 추가`의 첫 단계에
포함한다. 새로고침은 검색이나 문서 읽기보다 낮은 우선순위의 overflow action으로
옮긴다.

### Wiki 작업공간

1180px 이상의 desktop에서는 전역 navigation 오른쪽을 다음 두 영역으로 나눈다.

- 접을 수 있는 200px 문서 탐색기
- 남은 폭 전체를 사용하는 Wiki reader/editor

문서가 열렸을 때 reader는 Knowledge 내부 작업공간의 최소 75%를 차지해야 한다.
고정 우측 inspector는 두지 않는다. 탐색기를 접으면 reader가 즉시 전체 내부 폭을
사용한다.

### Sources 작업공간

`Sources`는 보조 탭으로 유지한다. 원본 검색, 폴더 탐색, 열기, 교체, 삭제와 원본
metadata 확인에 집중한다. Source에서 Wiki를 만드는 작업은 raw detail에 독립적으로
흩어 놓지 않고 `데이터 추가` 또는 명시적 `Wiki 변경안 만들기`로 진입하는 같은 검토
흐름을 사용한다.

### 초기 선택

Knowledge 재진입 시 마지막으로 열었던 탭, 문서와 읽기 위치를 복원한다. 선택한
문서가 삭제되었거나 필터에서 사라졌다면 최근에 열었던 유효한 Wiki를 선택한다.
Wiki가 하나도 없을 때만 `데이터 추가`와 `새 Wiki 직접 작성`을 제시한다. 문서가
존재하는데 선택만 없다는 이유로 큰 빈 canvas를 표시하지 않는다.

## Wiki 탐색과 검색

### 문서 탐색기

탐색기는 다음 정보를 작은 폭 안에서 우선순위대로 제공한다.

- 현재 문서가 포함된 folder tree
- 최근 문서
- 모든 문서
- 저장된 filter가 있다면 낮은 우선순위의 disclosure

folder create, rename, move, delete와 여러 항목 이동은 기존 기능을 유지하되 기본
탐색을 방해하지 않도록 overflow 또는 selection mode 안에 둔다. 유지보수와 KB ZIP
작업도 접힌 utility disclosure에 남긴다.

### 통합 검색

Wiki 검색은 제목, 본문과 태그를 검색한다. 검색이 활성화되면 탐색기의 tree 영역이
검색 결과 목록으로 전환된다. 각 결과는 다음 정보를 표시한다.

- 제목
- path 또는 folder
- 일치한 짧은 문맥
- 핵심 tag
- `최신`, `갱신 필요` 또는 `충돌` 상태

결과 선택은 reader의 문서만 교체하며 검색 query와 결과 scroll을 유지한다. 키보드
계약은 다음과 같다.

- `ArrowUp`/`ArrowDown`: 결과 이동
- `Enter`: 선택 결과 열기 또는 첫 결과 열기
- `Escape`: 검색 결과를 닫고 현재 문서 탐색기로 복귀

검색 실패는 결과 영역 안에 원인과 다시 시도 action을 표시한다. 기존 reader를
지우지 않는다.

## Wiki 조회 경험

Reader는 별도 card로 둘러싸지 않은 열린 dark document canvas다. 실제 본문 column은
약 760~860px를 기준으로 중앙에 두고, 주변 여백은 문서 길이와 viewport에 따라
유연하게 사용한다.

- 본문 기본 크기: 16~17px
- 본문 line-height: 장문 읽기에 적합한 약 1.65~1.75
- 제목: 현재 화면보다 작고 문서 본문보다 명확한 28~32px 범위
- 장문 line length: 한글 기준 약 55~70자

문서 header에는 title, summary, tag, freshness, management mode와 `편집`만 우선
표시한다. Source 연결, backlink/outlink, revision, lint, claim/evidence와 provenance는
`문서 정보` drawer에 둔다. 연결 Source가 stale이면 header 아래에 짧은 banner와
`변경 검토` action을 표시하지만 본문을 밀어내는 큰 panel은 만들지 않는다.

Markdown heading, paragraph, list, blockquote, inline code, code block과 table은 전부
slate dark surface를 사용한다. table body가 밝은 흰색으로 돌아가는 현재 결함을
허용하지 않으며 header/body text가 실제 background에서 WCAG AA 대비를 만족해야 한다.

## Wiki 편집 경험

`편집`을 누르면 reader의 폭과 scroll context를 유지한 채 Markdown editor로 전환한다.
별도의 좁은 form 화면으로 이동하지 않는다.

- title, tag와 management mode를 본문 위의 compact metadata 영역에서 편집한다.
- path, type, category, order와 revision 같은 고급 필드는 `문서 정보` 또는 `관리`
  disclosure에 둔다.
- Markdown textarea/editor는 reader와 같은 최대 폭을 사용한다.
- `저장`과 `취소`는 viewport 하단에 고정하되 본문을 가리지 않는다.
- dirty draft가 있을 때 문서나 탭을 바꾸면 기존 navigation confirmation을 사용한다.
- 저장 충돌은 편집 내용을 보존한 채 base revision과 재검토 action을 표시한다.

AI 수정, 이동, 삭제와 lint 실행은 저빈도 `관리` menu로 정리한다. AI 변경안은 기존
change-set 검토와 원자적 적용 계약을 유지한다.

## 문서 정보 drawer

고정 우측 rail을 없애고 `문서 정보` button으로 여는 overlay drawer를 사용한다.
drawer에는 다음을 grouping한다.

- Source link와 freshness
- tag, type, category, path와 revision
- management mode와 provenance
- backlink/outlink
- claim/evidence 요약
- lint finding과 실행 action

drawer를 닫으면 reader 폭이 그대로 유지된다. drawer는 `Escape`와 명확한 닫기
button으로 닫을 수 있고 focus를 호출한 control에 되돌린다.

## 데이터 추가 흐름

`데이터 추가`는 Knowledge 위에 넓은 단계형 workspace를 연다. 각 단계의 draft와
progress를 보존하므로 닫았다가 다시 열어 이어갈 수 있다. 다만 민감한 원문을 새
저장소나 브라우저 저장소에 복제하지 않고 기존 renderer state와 현재 job/store
계약 안에서만 보존한다.

### 1. 자료 선택

사용자는 다음 중 하나를 선택한다.

- 파일 또는 folder 선택
- text/Markdown 붙여넣기
- Markdown folder 가져오기
- KB ZIP 복원
- 빈 Wiki 직접 작성

기존 API가 지원하는 입력 형식만 표시한다. 복수 파일과 폴더는 한 batch로 요약한다.

### 2. Source 확인

추출한 title, 형식과 본문 preview를 보여 주고 다음 문제를 파일 단위로 표시한다.

- 중복 또는 충돌 가능성
- 지원하지 않는 형식
- 추출 실패 또는 빈 본문
- 대상 raw folder와 기본 tag

사용자는 문제가 있는 항목을 제외하거나 다시 선택할 수 있다. Source 저장 전에는
Wiki RAG에 포함된 것으로 표현하지 않는다.

### 3. 정리 방식 선택

사용자는 `Source만 보관` 또는 `Wiki 초안 만들기`를 선택한다. 여러 자료를 추가했다면
어떤 자료를 하나의 Wiki로 묶을지 또는 자료별 Wiki로 만들지 선택한다. 기본값은
자료별 초안이며, 사용자가 명시적으로 합치지 않으면 서로 다른 Source를 자동 병합하지
않는다.

### 4. Wiki 검토 및 저장

LLM 결과가 준비되면 title, target path, summary, tag와 Markdown body를 편집한다.
원본 반영 범위, 누락, 충돌, claim/evidence와 Source provenance를 기존 change-set
review 기준으로 확인한다. 저장은 현재 base revision 검증과 원자적 apply 계약을
그대로 사용한다.

완료 후 생성된 Wiki를 넓은 reader에서 즉시 열고 Source는 `Sources` 탭에서 관리한다.
`Source만 보관`을 선택했다면 저장한 Source detail 또는 Sources 목록으로 이동한다.

## 상태와 오류 처리

- library loading은 explorer와 reader geometry를 유지하는 skeleton으로 표시한다.
- 문서 fetch 실패는 reader 안에 다시 시도와 목록 복귀 action을 제공한다.
- 검색 실패는 검색 결과 영역에만 표시한다.
- Source 추출 실패는 실패한 자료와 재선택 action을 데이터 추가 단계 안에 표시한다.
- materialize job은 progress, cancel과 draft 준비 상태를 같은 단계 안에서 갱신한다.
- apply conflict는 편집과 검토 내용을 버리지 않고 충돌 원인을 표시한다.
- import/KB ZIP job 오류는 현재 job cancellation과 error parsing 계약을 유지한다.
- 모든 상태는 색상 외에 label, icon 또는 설명을 함께 사용한다.

## 반응형 동작

- `>= 1180px`: 200px explorer와 reader를 함께 표시한다. explorer는 접을 수 있다.
- `< 1180px`: explorer는 overlay drawer로 전환하고 reader가 전체 내부 폭을 사용한다.
- `<= 760px`: 목록과 문서를 독립 화면처럼 전환한다. 문서에는 `목록으로`가 있고,
  목록 선택 후 reader로 이동한다.
- 문서 선택, 검색 query, 결과 scroll, explorer scroll과 reader scroll은 가능한 범위에서
  viewport 전환 전후에 유지한다.
- 데이터 추가는 desktop에서는 넓은 overlay workspace, narrow viewport에서는 한 단계씩
  보이는 full-screen flow로 전환한다.
- 주요 root에 가로 overflow가 없어야 하며 table과 code는 document 내부에서만 수평
  scroll한다.

## 접근성

- 모든 text와 control은 실제 dark surface에서 WCAG AA contrast를 만족한다.
- search result와 tree는 현재 선택, focus와 확장 상태를 색상 외에도 표현한다.
- keyboard-navigable result, treeitem, drawer와 editor action에 명확한 2px focus ring을
  제공한다.
- `aria-current`, `aria-selected`, `aria-expanded`, `aria-busy`, `aria-live`와 dialog/drawer
  labeling을 실제 state와 동기화한다.
- modal인 데이터 추가 flow는 focus trap과 focus restoration을 제공한다. non-modal 문서
  정보 drawer는 다른 reader content를 잘못 modal로 선언하지 않는다.
- reduced-motion 환경에서 drawer와 view transition을 즉시 전환한다.

## 구현 경계

기존 Knowledge feature ownership을 유지한다.

- `renderer/features/knowledge/view.ts`: command bar, reader/editor, Sources와 add-data
  workspace composition
- `renderer/features/knowledge/tree.ts`: explorer, search result와 folder/selection rendering
- `renderer/features/knowledge/events.ts`: search keyboard, drawer, tab과 step navigation events
- `renderer/features/knowledge/layout.ts`: explorer width/collapse, drawer와 viewport state
- `renderer/features/knowledge/editor.ts`: reader-to-editor draft와 save/cancel behavior
- `renderer/features/knowledge/import.ts`: folder import, KB ZIP와 add-data job status
- `renderer/features/knowledge/review.ts`: materialize/change-set 검토
- `renderer/styles-v3/60-knowledge.css`: Knowledge desktop surface와 component styling
- `renderer/styles-v3/80-markdown.css`: 공유 Markdown dark table/code/readability
- `renderer/styles-v3/90-responsive.css`: 1180/760px 전환

현재 DOM ID와 `data-*` action attribute는 가능한 한 보존한다. 의미상 grouping을 바꿀
때도 root event delegation, preload API와 IPC payload를 변경하지 않는다. 새로운
client persistence가 꼭 필요하면 먼저 기존 `renderer/state.ts`와 storage helper의
범위를 확인하고 최소한의 UI state만 저장한다.

## 검증

구현은 다음 경로를 자동화와 실제 Electron render로 확인한다.

1. Wiki 진입 시 마지막 유효 문서 또는 최근 문서가 열린다.
2. explorer 접기/열기와 200px desktop 폭이 reader를 침범하지 않는다.
3. 검색, keyboard result 이동, `Enter` 열기와 `Escape` 복귀가 동작한다.
4. 문서를 바꿔도 query와 explorer scroll이 유지된다.
5. reader의 title, prose, table, code와 blockquote가 dark surface에서 읽힌다.
6. reader에서 편집으로 전환하고 저장/취소/dirty confirmation이 동작한다.
7. 문서 정보 drawer가 focus를 올바르게 이동하고 복원한다.
8. Sources 전환 후 원본 검색, 열기, 교체와 삭제가 유지된다.
9. 데이터 추가의 다섯 입력 유형, Source 확인, 정리 방식과 Wiki 검토가 기존 backend
   capability에 맞게 연결된다.
10. add-data를 닫고 다시 열었을 때 안전한 draft와 job progress가 복원된다.
11. 1440x900, 1024x800과 760x900에서 대표 상태를 캡처해 승인 이미지와 비교한다.
12. Knowledge renderer, Wiki UI/lifecycle/import/KB ZIP, architecture, slate theme와
   cross-surface UI smoke를 실행한다.
13. 마지막에 `npm run smoke:all`과 `git diff --check`를 실행한다.

필요한 smoke assertion은 기존 `scripts/smoke-knowledge-wiki-ui.ts`,
`scripts/smoke-knowledge-kb-lifecycle-ui.ts`, renderer architecture/knowledge smoke와
cross-surface capture에 추가한다. 기능별 smoke가 지나치게 커지면
`scripts/smoke-knowledge-library-reader-ui.ts`와
`scripts/smoke-knowledge-add-data-flow-ui.ts`처럼 독립시킨다.

## 완료 기준

- 열린 Wiki가 desktop Knowledge 내부 폭의 최소 75%를 차지한다.
- 본문은 760~860px 읽기 column, 16~17px body type과 일관된 dark Markdown을 사용한다.
- 탐색기는 desktop에서 200px이며 중간 폭에서는 drawer로 바뀐다.
- permanent right inspector와 큰 선택 없음 화면이 제거된다.
- Wiki search, tree, reader, editor와 Sources의 기존 핵심 동작이 유지된다.
- Source 검토와 Wiki 생성은 `데이터 추가` 또는 명시적 변경안 action 안에서만 보인다.
- 데이터 추가 완료 후 결과 문서 또는 저장한 Source로 명확히 이동한다.
- 1440, 1024와 760px에서 선택, query, scroll과 draft 맥락이 유지된다.
- table을 포함한 Markdown과 모든 상태가 접근 가능한 대비와 keyboard 동작을 가진다.
- preload, IPC, 데이터 모델, RAG freshness와 Electron security 계약이 변경되지 않는다.
- targeted smoke, 실제 Electron visual comparison, `smoke:all`과 `git diff --check`가 통과한다.
