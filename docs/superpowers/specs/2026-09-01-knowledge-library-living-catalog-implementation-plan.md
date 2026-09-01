# 개인 기록 Knowledge Library — Living Catalog 구현 계획

작성일: 2026-09-01

상태: 구현 전 계획

기준 시안: 1번 `Living Catalog`와 그 읽기 상태

## 1. 목표

Knowledge를 파일 트리와 편집기가 먼저 보이는 화면이 아니라, 개인 Wiki를 수집·정리·검색·열람하는 전문적인 지식 도서관으로 재구성한다.

사용자는 기본 화면에서 지식 전체와 컬렉션을 훑고 검색한다. 항목을 열면 같은 작업 공간 안에서 읽기 화면으로 자연스럽게 전환한다. Chat과 Agentic은 화면의 주인공이 아니라 도서관 전체, 현재 컬렉션 또는 현재 Wiki를 대상으로 질문하거나 조사하는 보조 도구로 배치한다.

이번 계획은 기존 Electron + TypeScript 렌더러와 IPC 계약을 유지하는 것을 전제로 한다. shadcn React 런타임을 새로 도입하지 않고, shadcn의 컴포넌트 조합·상태·접근성 원칙을 현재 DOM 템플릿과 semantic CSS에 적용한다.

## 2. 확정된 제품 방향

- 제품 이름은 `개인 기록`, 영문 보조명은 `Private Archive`로 사용한다.
- Knowledge 화면의 한국어 이름은 `지식 도서관`으로 사용한다. 글로벌 내비게이션의 `Knowledge` 표기는 유지할 수 있다.
- 기본 진입점은 문서 트리가 아니라 카탈로그다.
- Wiki가 주 데이터이며 Source는 Wiki를 뒷받침하는 근거다.
- 읽기는 모달이나 분할 미리보기가 아니라 중앙 카탈로그를 대체하는 전체 읽기 상태다.
- 편집은 명시적인 `편집` 행동으로만 시작한다. 읽기와 편집 상태를 시각적으로 섞지 않는다.
- Chat과 Agentic은 별도 화면으로 이동하되, 선택한 지식 범위를 실제 검색 조건으로 전달해야 한다.
- 기본 테마는 어두운 색이며 전역 테마 전환으로 같은 구조의 밝은 테마를 제공한다.
- AI 제품을 연상시키는 그라디언트, glow, 떠 있는 프롬프트 카드, 과도한 둥근 카드 묶음을 사용하지 않는다.

## 3. 범위

### 포함

- Living Catalog 정보 구조와 화면 배치
- 카탈로그 검색·필터·정렬·컬렉션 탐색
- 카탈로그에서 읽기 상태로의 전환과 정확한 복귀
- 읽기 본문, 목차, 출처, 관련 Wiki, 즐겨찾기, 편집 진입
- 도서관/컬렉션/현재 Wiki 범위의 Chat·Agentic handoff
- 어두운/밝은 테마
- 데스크톱과 좁은 화면의 반응형 동작
- 키보드 탐색, focus 복귀, 빈 상태, 오류 상태, loading 상태
- 현재 Knowledge 스모크 테스트와 실제 Electron 시각 검증 갱신

### 제외

- Wiki 저장 형식의 전면 변경
- Source 수집·materialize 파이프라인의 재작성
- Chat 또는 Agentic 화면 자체의 재설계
- 새로운 React 애플리케이션 또는 shadcn 런타임 도입
- 첫 단계에서의 DB 스키마 마이그레이션

## 4. 목표 정보 구조

```text
개인 기록
├─ Chat
├─ Agentic
├─ Knowledge
│  ├─ 전체 지식
│  ├─ 즐겨찾기
│  ├─ 최근 열람
│  ├─ 컬렉션
│  │  └─ 기존 wiki/ 폴더 계층
│  ├─ Source
│  └─ 휴지통
└─ Admin
```

컬렉션은 우선 기존 `wiki/` 경로의 폴더 prefix를 그대로 사용한다. 새 컬렉션 데이터 모델을 만들지 않는다. 즐겨찾기와 최근 열람은 문서 자체의 메타데이터를 오염시키지 않도록 renderer local persistence로 관리한다.

## 5. 화면 구조

### 5.1 데스크톱 기본 구조

```text
┌──────────────┬────────────────┬────────────────────────────┬──────────────────┐
│ 글로벌 메뉴 │ 도서관 탐색    │ 카탈로그 또는 Wiki Reader  │ 문맥 보조 패널    │
│ 224px        │ 232~252px      │ min 620px, 유동             │ 288~320px        │
└──────────────┴────────────────┴────────────────────────────┴──────────────────┘
```

- 글로벌 메뉴는 앱 전체에서 동일한 224px sidebar를 사용한다.
- 도서관 탐색 rail은 전체 지식, 즐겨찾기, 최근 열람, 컬렉션, Source, 휴지통을 담당한다.
- 중앙은 `catalog`, `reader`, `editor` 중 하나의 명확한 surface만 표시한다.
- 오른쪽 패널은 카탈로그에서는 질문·최근 열람·관련 컬렉션을, 읽기에서는 목차·출처·관련 Wiki를 표시한다.
- 패널 경계는 1px separator로만 구분하고 각 영역을 떠 있는 카드로 감싸지 않는다.

### 5.2 상단 command bar

- 카탈로그 상태에서는 `지식 도서관` 제목, 전역 검색, Wiki/Source 통계, 색인 상태, `지식 추가`를 표시한다.
- 읽기 상태에서도 전역 검색과 상태 정보는 유지한다. 사용자가 읽는 중에도 다른 지식을 바로 찾을 수 있어야 한다.
- 검색 입력은 제목·본문·태그·출처를 검색한다는 placeholder를 제공한다.
- 검색 범위와 고급 필터는 입력 오른쪽의 compact control과 `필터` 버튼으로 배치한다.
- 검색 결과는 별도 overlay가 아니라 중앙 카탈로그를 즉시 갱신한다.

## 6. 핵심 화면 상태

### 6.1 Catalog

카탈로그는 카드 grid가 아니라 정렬 가능한 전문 도구형 행 목록이다.

각 행은 다음 정보를 한 번에 비교할 수 있어야 한다.

| 열 | 내용 |
| --- | --- |
| 제목 및 요약 | 즐겨찾기, 문서 아이콘, 제목, 한 줄 요약 |
| 컬렉션 | `제품 전략 > 포지셔닝` 형태의 경로 |
| 출처 및 최신성 | 내 Wiki/연결 Source, current·refresh 필요 상태 |
| 업데이트 | 마지막 갱신 날짜 |

동작 규칙:

- 행 전체가 열기 대상이며 Enter/Space로도 열 수 있다.
- hover는 한 단계 밝은 표면, selected/focused는 낮은 채도의 blue 배경과 명확한 focus ring을 사용한다.
- 즐겨찾기 버튼은 행 열기와 별도 action이므로 이벤트 전파를 막고 접근 가능한 이름을 제공한다.
- 정렬은 업데이트, 제목, Source 수 순서를 지원한다.
- 검색·컬렉션·즐겨찾기·최근 열람은 같은 catalog renderer와 row 규칙을 공유한다.
- 문서 수가 많아질 경우를 고려해 현재 pagination/limit 계약을 유지하고, 필요하면 이후 virtual list를 붙일 수 있도록 렌더링 경계를 분리한다.

### 6.2 Reader

카탈로그 행을 열면 중앙 영역 전체가 reader로 바뀐다. 왼쪽 두 개의 navigation과 상단 전역 검색은 그대로 유지한다.

Reader header:

- `전체 지식으로` 또는 이전 컬렉션으로 돌아가는 back action
- 컬렉션 breadcrumb
- Wiki 제목
- 마지막 업데이트, 연결 Source 수, 예상 읽기 시간
- 즐겨찾기, 편집, more menu

Reader body:

- 기본 read-only
- 본문 최대 폭 840~920px
- 본문 15~16px, 행간 1.7 전후
- 제목, 목록, 인용, 표, 코드, 링크는 기존 shared Markdown renderer를 그대로 사용
- `[S1]` 같은 citation은 클릭 가능한 control이며 오른쪽 Source 탭의 대응 항목으로 이동
- 긴 표만 해당 container 안에서 가로 스크롤하고 화면 전체에는 가로 스크롤이 생기지 않음

오른쪽 문맥 패널:

- 탭: `목차`, `출처`, `관련 Wiki`
- 목차는 현재 heading을 표시하고 클릭 시 본문 위치로 이동
- 출처는 연결된 Source의 제목, 제공자, 날짜, 최신성, 짧은 근거를 표시
- 관련 Wiki는 backlinks와 outlinks를 구분하고 클릭 시 같은 reader 안에서 문서를 교체
- 상단에 범위 selector와 `Chat으로 질문`, `Agentic 조사 시작` action을 둠

### 6.3 Editor

- reader의 `편집` 버튼으로만 진입한다.
- 기존 create/edit/import/review 기능과 dirty-navigation 확인을 보존한다.
- 편집 중에는 back action이 곧바로 catalog로 가지 않고 기존 저장/취소 확인 규칙을 따른다.
- 저장 성공 후 기본 동작은 같은 문서의 reader로 돌아가는 것이다.
- `새 Wiki`, `가져오기`, `Source에서 생성`은 기존 add-data flow를 유지하되 command bar의 `지식 추가`에서 진입한다.

### 6.4 Source와 휴지통

- Source는 왼쪽 탐색에서 별도 catalog mode로 제공하되 Wiki보다 시각적 우선순위를 낮춘다.
- Source 행은 이름, 종류, 연결된 Wiki 수, 수집/갱신 시각, 상태를 보여준다.
- 휴지통은 현재 복구·영구 삭제 계약을 유지하며 destructive action을 명시적으로 분리한다.

## 7. 읽기 전환과 복귀 계약

카탈로그에서 문서를 여는 순간 다음 상태를 return snapshot으로 저장한다.

```ts
type KnowledgeCatalogReturnState = {
  navKey: 'all' | 'favorites' | 'recent' | 'collection' | 'source' | 'trash';
  collectionPath: string;
  query: string;
  searchScope: string;
  category: string;
  sourceFilter: string;
  sortMode: string;
  scrollTop: number;
  focusedPath: string;
};
```

전환 순서:

1. 현재 catalog filter, sort, scroll, focus를 snapshot으로 저장한다.
2. 선택한 path를 `wikiSelectedPath`에 기록하고 reader detail을 불러온다.
3. `knowledgeSurface`를 `reader`로 전환한다.
4. reader 제목에 focus를 이동하되 본문 스크롤은 문서별 저장값을 복원한다.
5. back action 실행 시 snapshot을 복원하고 해당 행이 보이도록 스크롤한다.
6. 원래 행이 삭제되었거나 필터 결과에서 사라졌다면 catalog 상단에 focus를 둔다.

직접 링크나 앱 복원으로 reader가 먼저 열린 경우에는 `전체 지식`, 기본 정렬, scroll 0을 fallback return state로 사용한다.

## 8. 상태 모델 변경

`renderer/state.ts`와 `scripts/fixtures/renderer-state-defaults.ts`를 항상 함께 갱신한다.

추가할 상태의 기준안:

```ts
knowledgeSurface: 'catalog' | 'reader' | 'editor';
knowledgeNavKey: 'all' | 'favorites' | 'recent' | 'collection' | 'source' | 'trash';
knowledgeActiveCollectionPath: string;
knowledgeCatalogReturnState: KnowledgeCatalogReturnState | null;
knowledgeCatalogScrollTop: number;
knowledgeReaderContextTab: 'outline' | 'sources' | 'related';
knowledgeQueryScope: 'library' | 'collection' | 'document';
wikiFavoritePaths: string[];
wikiRecentPaths: string[];
```

상태 원칙:

- `wikiSelectedPath`, `wikiDocs`, `wikiFolders`, `wikiEditorMode`, `knowledgeMobilePane` 등 기존 상태는 재사용한다.
- 중복되는 새 state를 만들지 않는다. `knowledgeSurface === 'editor'`와 기존 `wikiEditorMode` 간 책임은 controller에서 한 방향으로 동기화한다.
- 즐겨찾기는 path 집합, 최근 열람은 중복 없는 MRU 목록으로 저장한다.
- rename/move/delete 시 즐겨찾기·최근 열람·return snapshot의 path도 함께 정리한다.
- 문서별 reader scroll 저장 기능은 기존 `library.ts` 구현을 유지한다.

## 9. shadcn 원칙의 현재 구조 대응

| UX 역할 | shadcn 기준 | 현재 구현 방식 |
| --- | --- | --- |
| 글로벌/도서관 탐색 | Sidebar | 기존 semantic sidebar DOM과 CSS |
| 검색 | Command + Combobox | input + listbox/option ARIA, 기존 keyboard flow 재사용 |
| 필터·정렬 | Select, Dropdown Menu | 기존 button/select와 delegated events |
| 구획 | Separator | 1px token border |
| 스크롤 영역 | Scroll Area | native overflow와 focus/scroll 복원 |
| 컬렉션 접기 | Collapsible | 기존 tree expanded/collapsed 상태 |
| 문맥 탭 | Tabs | roving focus를 갖는 ARIA tablist |
| 오른쪽 패널 | Resizable/Sheet | 데스크톱 rail, 좁은 화면 drawer |
| 편집·추가 행동 | Button | primary/secondary/ghost/destructive 계층 |
| 추가 flow | Dialog/Sheet | 기존 add-data layer와 focus trap |
| loading | Skeleton | 고정 높이 행 skeleton |
| 빈 상태·오류 | Empty/Alert | 열린 canvas 안의 compact state block |
| 도움말 | Tooltip | 아이콘 버튼에만 제한적으로 사용 |

컴포넌트 모양을 복제하는 것이 아니라 상태 구분, keyboard interaction, focus management, 조합 원칙을 적용한다.

## 10. 테마와 시각 토큰

Knowledge 전용 hard-coded 색을 늘리지 않고 앱 전체 semantic token을 사용한다.

| 역할 | Dark | Light |
| --- | --- | --- |
| 앱 배경 | `#111416` | `#F7F8F9` |
| 글로벌 sidebar | `#0C0F11` | `#F2F4F6` |
| 기본 surface | `#171B1E` | `#FFFFFF` |
| 보조 surface | `#1C2125` | `#F1F3F5` |
| hover/강한 surface | `#22282D` | `#E9EDF0` |
| 본문 | `#EDF0F2` | `#171A1D` |
| 보조 본문 | `#A0A9B1` | `#65707A` |
| 경계선 | `#2B3238` | `#DEE3E7` |
| Primary | `#5D83D6` | `#315DCC` |
| 선택 배경 | `#182235` | `#EAF0FF` |

추가 규칙:

- radius는 기본 6px, 큰 panel도 8px 이하로 제한한다.
- shadow는 overlay/drawer와 실제 떠 있는 menu에만 사용한다.
- freshness의 초록·주황과 오류의 빨강은 의미가 있을 때만 사용하고 텍스트/아이콘을 함께 제공한다.
- 테마 전환은 전역 `renderer/features/shell/theme.ts`를 사용한다. Knowledge 안에 별도 테마 상태를 만들지 않는다.
- 4.5:1 본문 대비와 3:1 UI 경계/focus 대비를 두 테마에서 검증한다.

## 11. 파일별 구현 계획

### 상태와 조립

- `renderer/state.ts`
  - 새 Knowledge surface/navigation/return/favorite/recent/context state 추가
- `scripts/fixtures/renderer-state-defaults.ts`
  - renderer state와 동일한 기본값 추가
- `renderer/features/knowledge/index.ts`
  - catalog, reader context, handoff 모듈 조립

### 화면 렌더링

- `renderer/features/knowledge/view.ts`
  - 전체 shell과 surface router만 담당하도록 축소
  - command bar, library rail, center surface, utility rail mount point 제공
- `renderer/features/knowledge/catalog-view.ts` 신규
  - catalog header/column/row, empty/loading/error 렌더링
- `renderer/features/knowledge/reader-view.ts` 신규 또는 기존 reader 함수 분리
  - reader header/body와 Markdown viewer 연결
- `renderer/features/knowledge/context-view.ts` 신규
  - catalog utility와 reader의 outline/source/related tabs 렌더링
- `renderer/features/knowledge/library.ts`
  - return snapshot, recent/favorite persistence, reader scroll 복원 확장
- `renderer/features/knowledge/tree.ts`
  - 기존 folder tree를 library navigation의 collection section으로 재사용
  - catalog filter 결과 계산과 row selection 계약 정리

### 이벤트와 controller

- `renderer/features/knowledge/events.ts`
  - row open, back restore, favorite, tab keyboard, citation reveal, responsive drawer 이벤트 추가
  - 기존 검색 combobox keyboard와 dirty-navigation 계약 보존
- `renderer/features/knowledge/controller.ts`
  - `openWikiDocument`, `returnToCatalog`, `openRelatedWiki` 전환을 단일 진입점으로 통합
  - rename/move/delete 후 local path state 정리
- `renderer/features/knowledge/handoff.ts` 신규
  - Chat/Agentic 전환 payload 생성, dirty-state 확인, destination draft 설정과 focus 요청 담당
- `renderer/features/knowledge/editor.ts`
  - reader → editor → reader 상태 전환과 기존 metadata/source link 기능 연결

### 스타일

- `renderer/styles-v3/60-knowledge.css`
  - 기존 explorer/editor 중심 규칙을 Living Catalog shell, dense rows, reader, context rail 기준으로 재구성
  - 기존 selector를 한 번에 삭제하지 않고 새 root modifier 아래에서 단계적으로 교체
- `renderer/styles-v3/90-responsive.css`
  - 1180/900/760/390 폭별 rail/drawer/single-column 상태 구현
- `renderer/styles-v3/00-tokens.css`
  - 꼭 필요한 semantic token만 추가하고 hex 값을 Knowledge CSS에 직접 반복하지 않음

### 검색 범위 계약

- `renderer/features/chat/controller.ts`
  - handoff로 전달된 RAG scope를 `metadata.rag.scope`에 포함
- Agentic request 조립 모듈
  - 동일한 범위 계약을 사용하고 Wiki 검색 tool 또는 RAG context에 전달
- `src/ipc.ts`
  - scope payload를 길이·개수 제한과 안전한 Wiki path 규칙으로 검증
- `src/workers/ragWorker.ts`
  - validated scope를 `searchWikiDocs` input으로 전달
- `src/wikiSearchStore.ts`
  - `document`는 exact path, `collection`은 안전하게 escape한 path prefix, `library`는 필터 없음으로 compile
  - BM25, n-gram, ANN, graph seed/fetch 전 경로에 같은 predicate 적용
- `src/providerServer.ts`
  - provider-side RAG assembly에도 같은 범위 계약을 적용해 prepared/non-prepared 요청이 다르게 동작하지 않게 함

## 12. Chat·Agentic 범위 계약

UI label과 실제 검색 범위가 반드시 일치해야 한다.

```ts
type KnowledgeQueryScope =
  | { type: 'library' }
  | { type: 'collection'; pathPrefix: string }
  | { type: 'document'; wikiPath: string };
```

- `library`: 현재 활성 Wiki 전체
- `collection`: 선택한 `wiki/` folder prefix 아래의 문서만
- `document`: 현재 Wiki path만. 연결 Source는 reader에서 근거로 보여 주되, 별도 검색 후보로 포함하려면 main process가 검증한 allowlist 계약을 추가한다.

Handoff 시 다음을 수행한다.

1. 사용자가 질문을 입력했다면 draft에 보존한다.
2. 선택 scope를 validation 가능한 구조화 payload로 저장한다.
3. `setView('workspace')` 또는 Agentic view 전환을 호출한다.
4. 대상 composer에 scope badge와 해제 action을 표시한다.
5. 전송 시 prompt 문구가 아니라 RAG metadata/search predicate로 범위를 강제한다.
6. 응답 citation이 범위 밖이면 테스트를 실패시킨다.

실제 scope filter가 완성되기 전에는 `현재 Wiki만 대상으로 질문`이라고 표시하지 않는다. 1차 UI 단계에서는 `Chat에서 이어서 질문`처럼 전역 RAG임을 숨기지 않는 문구만 사용할 수 있다.

## 13. 반응형 동작

| 폭 | 동작 |
| --- | --- |
| `>= 1180px` | 글로벌 sidebar, 도서관 rail, 중앙 surface, 오른쪽 context rail 표시 |
| `900~1179px` | 오른쪽 context rail을 Sheet/drawer로 전환, 중앙 읽기 폭 우선 |
| `761~899px` | 도서관 rail도 접을 수 있게 하고 한 번에 하나의 보조 rail만 표시 |
| `<= 760px` | 글로벌/도서관/context를 drawer로 전환, 중앙 단일 열 |
| `<= 390px` | command bar action을 overflow menu로 이동, 표만 내부 가로 스크롤 |

반응형 전환 시에도 다음 상태를 잃지 않는다.

- 현재 catalog query/filter/sort/scroll
- 선택 Wiki와 reader scroll
- 열린 context tab
- drawer를 닫은 뒤의 focus return target
- 편집 중인 draft와 dirty 상태

## 14. 구현 단계

### 0단계 — 계약 고정과 회귀 안전망

- 새 surface/navigation state와 fixture 기본값을 먼저 정의한다.
- 기존 Knowledge smoke가 보호하는 검색, 읽기, 편집, Source 연결, dirty navigation 계약을 목록화한다.
- 새 DOM landmark와 data attribute를 smoke assertion에 먼저 추가한다.
- 기존 full UI 계획의 Knowledge 절보다 이 문서를 우선하는 것으로 문서 관계를 명시한다.

완료 조건:

- 기존 기능 계약과 새 UI 계약이 테스트 이름으로 구분된다.
- build가 통과하고, UI를 바꾸기 전 기존 스모크 실패가 없다.

### 1단계 — Living Catalog와 읽기 전환

- 도서관 rail과 catalog row를 구현한다.
- 기존 docs/folders/filter/sort API를 그대로 연결한다.
- return snapshot을 구현한다.
- reader header/body를 새 구조로 옮기고 shared Markdown viewer를 유지한다.
- 즐겨찾기와 최근 열람을 local persistence에 추가한다.

완료 조건:

- Knowledge 진입 시 catalog가 기본 표시된다.
- 검색, filter, sort, collection을 적용한 상태에서 문서를 열고 돌아와도 위치와 focus가 복원된다.
- reader가 모달이나 split preview 없이 중앙 전체를 사용한다.

### 2단계 — 문맥 패널과 Source 연결

- 목차, 출처, 관련 Wiki tab을 구현한다.
- citation 클릭 → Source tab → 대응 근거 focus 흐름을 연결한다.
- backlinks/outlinks와 Source 최신성 정보를 현재 detail payload에 연결한다.
- 오른쪽 패널의 desktop/drawer 동작을 완성한다.

완료 조건:

- reader 본문과 source evidence가 왕복 탐색된다.
- context rail을 닫고 다시 열어도 현재 tab과 focus 흐름이 유지된다.

### 3단계 — 실제 범위 제한 Chat·Agentic

- 공통 scope payload와 validator를 구현한다.
- prepared RAG와 provider-side RAG 검색에 같은 predicate를 적용한다.
- Chat/Agentic handoff, scope badge, scope 해제를 구현한다.
- collection rename/move/delete 시 pending scope를 무효화하거나 갱신한다.

완료 조건:

- document scope 응답의 모든 Wiki citation이 해당 path에 속한다.
- collection scope 응답의 모든 Wiki citation이 해당 prefix에 속한다.
- scope가 유효하지 않으면 조용히 전역 검색으로 넓히지 않고 사용자에게 알려준다.

### 4단계 — 반응형·테마·시각 QA

- Dark/Light 및 1440/1024/760/390 해상도를 캡처한다.
- overflow, 대비, focus, drawer, long title, empty/error/loading을 점검한다.
- 임시 legacy selector와 중복 CSS를 제거한다.
- 시안과 실제 데이터 화면을 비교해 밀도와 정렬을 조정한다.

완료 조건:

- 두 테마에서 핵심 텍스트와 controls가 대비 기준을 만족한다.
- 390px에서 화면 전체 가로 스크롤이 없다.
- catalog/reader/editor 각 상태의 실제 Electron screenshot이 승인된다.

## 15. 테스트 계획

기본 검증:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:knowledge-library-reader-ui
npm.cmd run smoke:knowledge-reader-fidelity-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:knowledge-add-data-flow-ui
npm.cmd run smoke:cross-surface-ui
```

추가/갱신할 검증:

- catalog가 기본 surface인지 확인
- catalog row의 keyboard open과 favorite action 분리
- search/filter/sort/scroll/focus return snapshot 복원
- direct reader open의 fallback back target
- citation과 Source tab 연결
- related Wiki 이동 후 back history
- editor dirty navigation 확인
- favorite/recent의 rename/move/delete 정합성
- scope validator의 unsafe path, 과도한 배열, 존재하지 않는 collection 거부
- BM25/n-gram/ANN/graph 결과가 동일 scope predicate를 지키는지 확인
- prepared RAG와 provider-side RAG 결과 범위 일치
- Dark/Light, 1440/1024/760/390 screenshot 및 overflow/contrast 검사

변경 규모가 크므로 마지막에는 `npm.cmd run smoke:all`을 실행한다. 외부 provider나 로컬 서비스가 필요한 스모크는 실행 조건과 미실행 사유를 결과에 남긴다.

## 16. 접근성 계약

- 글로벌 sidebar, 도서관 navigation, main, complementary rail을 landmark로 구분한다.
- catalog는 정보 비교가 목적이므로 table/list 의미를 일관되게 사용한다. click 가능한 `div`만으로 만들지 않는다.
- 검색은 `combobox`, 결과는 `listbox/option` 계약과 기존 Arrow/Enter/Escape 동작을 유지한다.
- context tabs는 `tablist/tab/tabpanel`과 roving focus를 제공한다.
- 아이콘 전용 action은 최소 36px hit area와 accessible name을 가진다.
- drawer와 add-data layer는 focus trap, Escape 닫기, opener focus return을 지원한다.
- 색상만으로 selected, freshness, error 상태를 구분하지 않는다.
- `prefers-reduced-motion`에서는 surface 전환 animation을 제거한다.

## 17. 주요 위험과 대응

| 위험 | 대응 |
| --- | --- |
| 기존 Knowledge CSS가 크고 selector 결합이 강함 | 새 root modifier와 surface 단위 stylesheet 구획으로 단계적 교체 |
| `view.ts`에 renderer 책임이 다시 집중됨 | catalog/reader/context 모듈로 분리하고 view는 조립만 담당 |
| UI scope와 실제 RAG scope 불일치 | 구조화 metadata, main-process validation, 모든 검색 channel의 공통 predicate 테스트 |
| path rename/move로 local state가 깨짐 | controller 성공 응답 직후 favorite/recent/return/pending scope를 원자적으로 갱신 |
| catalog 데이터가 커질 때 렌더링 저하 | metadata-only 목록, pagination 유지, row renderer 경계 분리 |
| 읽기 시안 때문에 편집 기능이 퇴행 | editor는 제거하지 않고 명시적 surface로 보존, lifecycle smoke 유지 |
| 밝은 테마가 별도 디자인처럼 어긋남 | 동일 semantic token 역할과 동일 구조 사용, 두 테마 동시 screenshot QA |

## 18. 완료 정의

다음 조건이 모두 충족되면 재설계 구현이 완료된 것으로 본다.

- Knowledge가 개인 Wiki 도서관으로 즉시 이해된다.
- 전체 지식, 컬렉션, 즐겨찾기, 최근 열람, Source를 같은 탐색 문법으로 사용할 수 있다.
- 문서를 열면 읽기에 집중하고, 돌아오면 이전 catalog 문맥이 정확히 복원된다.
- Source와 관련 Wiki가 본문을 방해하지 않으면서 필요할 때 확인된다.
- Chat/Agentic 범위 label과 실제 검색 범위가 일치한다.
- 편집·가져오기·Source 연결·휴지통 등 기존 lifecycle이 유지된다.
- Dark/Light와 지원 해상도에서 overflow, focus, 대비 회귀가 없다.
- 관련 Knowledge 스모크와 전체 build가 통과한다.

## 19. 문서 우선순위와 시각 참고

- 이 문서는 `docs/superpowers/specs/2026-08-30-private-archive-quiet-ledger-full-ui-plan.md`의 공통 shell/theme 원칙을 계승한다.
- Knowledge 화면에 대해서는 이 문서가 기존 계획의 일반적인 Knowledge 절보다 우선한다.
- 로컬 시각 참고 파일은 다음과 같다. 이 경로는 개발 환경 참고용이며 제품 빌드에는 포함하지 않는다.
  - Living Catalog: `C:\Users\keinu\.codex\generated_images\01a052b8-7471-7a40-9763-978d10d34900\exec-8a29c2cc-6775-46c8-8848-90d183bc003b.png`
  - Reader 상태: `C:\Users\keinu\.codex\generated_images\01a052b8-7471-7a40-9763-978d10d34900\exec-44f379f1-1f7d-48fc-a4ab-8f7aa49d02b3.png`
