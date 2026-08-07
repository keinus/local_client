# Admin Settings Redesign Design

## 상태

2026-08-07 대화에서 승인되었다. 사용자는 세 개의 시각 시안 중 시안 2를
선택했고, 이후 정보 구조, 화면 구성과 상호작용, 구현 구조와 검증 기준을
순서대로 승인했다.

이 문서는 완료된 Renderer Phase 3 Admin 모듈 경계를 출발점으로 삼는다.
`2026-08-04-renderer-phase-3-admin-design.md`의 기능 소유권과 facade 방향은
유지하되, 당시 비목표였던 Admin UI와 워크플로를 이번 작업 범위에서
의도적으로 재설계한다.

## 목표

Personal Archive의 Admin 화면을 설정값 나열 중심 화면에서, 상태 확인과
운영 작업까지 한 맥락에서 처리할 수 있는 데스크톱 관리 콘솔로 바꾼다.

완료된 화면은 다음 결과를 제공해야 한다.

- 가로 탭을 제거하고 목적 중심의 세로 정보 구조를 제공한다.
- 자주 쓰는 설정과 현재 상태를 먼저 보여주고 전문 옵션은 각 영역 안에서
  단계적으로 노출한다.
- 설정 변경, 즉시 실행 작업, 리소스 관리를 시각적으로 구분한다.
- 기존 설정 키, preload API, IPC payload와 런타임 동작을 보존한다.
- 시안 2의 graphite 계열 색상, 높은 정보 밀도, 우측 상태 패널을 충실히
  반영한다.

## 조사 근거

재분류 원칙은 유사한 로컬 AI 및 개발 도구의 설정 구조를 참고했다.

- [Open WebUI](https://docs.openwebui.com/getting-started/essentials/)는 시스템,
  AI 연결, 도구와 문서 기능을 서로 다른 관리 맥락으로 분리한다.
- [AnythingLLM vector database settings](https://docs.anythingllm.com/setup/vector-database-configuration/overview)와
  [embedding settings](https://docs.anythingllm.com/features/embedding-models)는
  시스템 수준 검색 인프라와 워크스페이스 사용 흐름을 분리한다.
- [Jan settings](https://www.jan.ai/docs/desktop/settings)와
  [Jan MCP settings](https://www.jan.ai/docs/desktop/integrations/mcp-servers)는
  Model Provider, MCP, 앱 설정과 운영 작업을 구분한다.
- [VS Code settings](https://code.visualstudio.com/docs/configure/settings)는
  세로 그룹, 전체 설정 검색, 변경된 항목 필터와 항목별 위치 이동을
  제공한다.

이 사례에서 공통으로 확인된 원칙은 기능 소유권을 기준으로 탐색을 나누고,
검색으로 깊은 설정을 보완하며, 위험하거나 즉시 실행되는 작업을 일반
설정 저장과 분리하는 것이다.

## 현재 화면의 문제

현재 Admin 화면은 `연결`, `RAG`, `Skills`, `Agentic Tools`, `MCP`, `기록`,
`고급`을 같은 수준의 가로 탭으로 노출한다. 이 구조에는 다음 문제가 있다.

- 설정, 리소스 관리, 운영 상태가 같은 탐색 수준에 섞여 있다.
- `고급` 탭이 연결 제한시간, 검색 순서, 로그 정책을 함께 보관하는
  임시 수납공간 역할을 한다.
- 모든 탭에서 전역 상태 요약과 저장 버튼이 반복되어 현재 맥락이 약하다.
- 전역 설정 저장과 토큰, MCP, Skills, 재색인 같은 즉시 작업의 저장 방식이
  명확히 구분되지 않는다.
- 가로 탭은 항목 증가와 좁은 화면에 취약하고, 원하는 설정을 이름으로 찾는
  경로가 없다.
- `renderer/features/admin/view.ts`가 약 56KB로 커져 셸, 상태, 기록과 여러
  페이지 렌더링 책임을 함께 가진다.

## 선택한 시각 방향

![선택한 Admin 시안 2](assets/2026-08-07-admin-settings-redesign-option-2.png)

선택한 시안은 어두운 graphite 표면, emerald 계열 강조색, 촘촘한 폼,
내부 세로 탐색, 상단 검색과 저장 액션, 우측 상태 패널을 사용한다.

참조 이미지는 시각적 목표이지 새로운 전역 Shell 설계가 아니다. 기존
Personal Archive 전역 사이드바, 창 프레임과 앱 탐색은 유지하고 Admin
콘텐츠 영역만 참조 이미지에 맞춘다.

## 범위

### 포함

- Admin 콘텐츠 영역의 정보 구조, 색상, 레이아웃과 반응형 동작
- Admin 설정 검색과 변경된 설정 필터
- 설정 초안과 변경 상태 표시
- AI 연결, 검색·근거, 에이전트 실행 설정의 재배치
- Skills, MCP 서버, 상태·작업, 기록·로그 화면의 재구성
- 각 화면에 맞는 우측 상태 패널
- Admin 렌더러 모듈의 책임별 분할
- Admin 관련 렌더러, 설정, Electron UI 스모크와 시각 QA

### 제외

- 설정 스키마 또는 기본값 변경
- preload API, IPC, provider, worker와 main-process 동작 변경
- Chat, Knowledge, Agentic 또는 전역 Shell 재설계
- 새로운 프레임워크, 상태 라이브러리 또는 UI 의존성 도입
- 토큰 저장 방식이나 비밀정보 보안 정책 변경
- 릴리스, 버전 상승, 패키징, 배포

## 정보 구조

가로 탭을 제거하고 Admin 내부 세로 탐색을 세 그룹으로 나눈다.

```text
구성
|- AI 연결
|- 검색·근거
`- 에이전트 실행

리소스
|- Skills
`- MCP 서버

운영
|- 상태·작업
`- 기록·로그
```

초기 진입 화면은 `AI 연결`이다. 내부 페이지 선택은 현재 세션에 유지한다.
기존 section key는 새 key로 정규화하여 오래된 이벤트나 테스트 경로가
잘못된 화면을 만들지 않게 한다.

| 기존 section key | 새 page key |
| --- | --- |
| `runtime` | `ai-connection` |
| `retrieval` | `retrieval` |
| `tools` | `agent-runtime` |
| `skills` | `skills` |
| `mcp` | `mcp` |
| `history` | `records` |
| `advanced` | `ai-connection` |

`advanced`는 탐색 호환성을 위해 `AI 연결`로 이동시키지만, 그 안에 있던
개별 필드는 아래 재분류표에 따라 각 기능 페이지에 배치한다.

### 기존 항목 재분류

| 기존 위치 | 새 위치 | 하위 그룹 |
| --- | --- | --- |
| 연결: Base URL, 기본 모델, 모델 동기화 | AI 연결 | 연결 설정 |
| 연결: 토큰 저장, 확인, 노출 | AI 연결 | API 토큰 |
| 연결: local/upstream/model/chat/wiki API paths | AI 연결 | 고급 연결 옵션 |
| 고급: upstream timeout | AI 연결 | 고급 연결 옵션 |
| RAG: 기본 활성화, MCP 근거 포함 | 검색·근거 | 검색 정책 |
| RAG: Top-K, 전체·근거·upstream context budget | 검색·근거 | 컨텍스트 구성 |
| RAG: semantic cutoff, stale Wiki 포함 | 검색·근거 | 검색 품질 |
| RAG: embedding/rerank timeout, candidate, batch, weight | 검색·근거 | 임베딩·재랭킹 |
| 고급: reverse packing | 검색·근거 | 고급 검색 옵션 |
| Agentic Tools: output/persist threshold | 에이전트 실행 | 도구 출력 |
| Agentic Tools: approval mode, timeout, allow list | 에이전트 실행 | 승인 정책 |
| Agentic Tools: terminal backend/timeout | 에이전트 실행 | 터미널 런타임 |
| Agentic Tools: Python path/code mode, skill guard | 에이전트 실행 | 실행 환경 |
| Skills 탭 | Skills | 라이브러리·편집기 |
| MCP 탭 | MCP 서버 | 설치·설정·테스트 |
| vector prewarm/drain/repair/reindex/diagnostics | 상태·작업 | 검색 인프라 작업 |
| Agentic process 목록과 종료 | 상태·작업 | 실행 프로세스 |
| 기록 탭 | 기록·로그 | 대화 기록 검토 |
| 고급: log level, rotation size/files | 기록·로그 | 로그 정책 |

`고급`이라는 독립 화면은 두지 않는다. 전문 옵션은 해당 기능 페이지의
마지막 `고급 옵션` disclosure 안에 배치한다.

## 레이아웃

### 넓은 화면

Admin 콘텐츠는 세 열로 구성한다.

1. 216px 내부 탐색
2. `minmax(520px, 1fr)` 주 콘텐츠
3. 304px 맥락 상태 패널

열 간격은 20px를 기준으로 하고, 상단 툴바는 Admin 콘텐츠 상단에 sticky로
고정한다. 툴바에는 현재 페이지 제목, 설정 검색, `변경된 항목만` 필터와
저장 버튼을 둔다.

### 반응형

- 1180px 이하에서는 우측 상태 패널을 주 콘텐츠 하단의 접을 수 있는
  `현재 상태` 영역으로 이동한다.
- 900px 이하에서는 내부 탐색을 상단 메뉴 버튼이 여는 drawer로 바꾼다.
- 전역 Shell 사이드바 동작은 기존 `90-responsive.css` 계약을 유지한다.
- 1024x768에서도 설정 라벨, 입력값과 주요 액션이 가로로 잘리지 않아야
  한다.

## 시각 체계

Admin 전용 토큰은 `#view-admin` 범위에 두어 다른 화면을 변경하지 않는다.
목표 값은 선택 시안과 비교하며 조정하되, 출발값은 다음과 같다.

```text
background       #0d1319
surface          #121a22
raised surface   #18212a
border           #293641
accent           #39b88f
accent strong    #52cfa5
primary text     #eef3f6
muted text       #94a1ad
warning          #d9a441
danger           #e16d72
```

- 그림자보다 1px 경계와 표면 명도 차이로 계층을 만든다.
- 기본 모서리는 8px, 큰 컨테이너는 10px를 사용한다.
- 입력과 버튼 높이는 34~36px로 맞추고 설정 행은 56~68px 범위에서
  설명 유무에 따라 변한다.
- 기존 앱 서체와 아이콘 체계를 사용하며 새로운 폰트나 아이콘 패키지를
  추가하지 않는다.
- 성공 상태는 accent, 경고는 amber, 실패는 danger로 제한한다.

## 페이지 구조

모든 구성 페이지는 같은 골격을 사용한다.

```text
페이지 제목 + 짧은 설명
핵심 설정 그룹
보조 설정 그룹
고급 옵션 disclosure
우측 맥락 상태 패널
```

우측 패널은 전역 상태를 반복하지 않고 현재 페이지에 필요한 정보만
보여준다.

- AI 연결: upstream 응답, 지연시간, 서버, 프로토콜, 모델 기능, 토큰 상태
- 검색·근거: 임베딩 준비 상태, vector 문서/큐, 마지막 동기화와 검색 정책
- 에이전트 실행: 승인 정책, 터미널 backend, 실행 프로세스와 최근 오류
- Skills: 설치·활성·고정 수와 선택한 Skill 메타데이터
- MCP 서버: 활성·오류 서버 수와 선택 서버의 연결 상태
- 상태·작업: 별도 우측 패널 대신 작업 목록과 진단 요약을 주 콘텐츠로 확장
- 기록·로그: 기록 수, 로그 정책과 최근 오류 요약

## 검색과 탐색

설정 검색은 필드 registry를 사용한다. 각 항목은 안정적인 key, 표시 이름,
검색 키워드, 페이지 key와 대상 DOM ID를 가진다.

- 검색 결과는 페이지별로 묶어 최대 12개를 표시한다.
- 결과 선택 시 해당 페이지로 이동하고 대상 행을 스크롤한 뒤 잠시
  강조한다.
- `/`는 일반 입력 요소에 포커스가 없을 때 검색을 연다.
- `Escape`는 검색어와 결과를 닫는다.
- `변경된 항목만`은 설정 필드 registry의 dirty key를 기준으로 한다.
- Skills와 MCP의 개별 리소스 본문 검색은 이번 범위에 포함하지 않는다.
  다만 `Skill`, `MCP`, `서버` 같은 탐색 키워드는 해당 페이지로 이동한다.

## 설정 초안과 저장

설정값 저장은 다음 흐름을 따른다.

```text
config snapshot
-> form baseline
-> field draft
-> dirty registry
-> field validation
-> save payload
-> refreshed snapshot and baseline
```

- 기존 설정 키와 input DOM ID를 보존한다.
- 값이 baseline과 다르면 행 경계와 `변경됨` label을 표시한다.
- Admin 내부 페이지를 이동해도 draft와 dirty registry를 보존한다.
- Admin을 벗어났다가 현재 앱 세션 안에서 돌아와도 draft를 보존한다.
- dirty 항목이 없거나 validation error가 있으면 저장 버튼을 비활성화한다.
- 저장 버튼은 `변경사항 3개 저장`처럼 변경 수를 표시한다.
- 저장 성공 시 baseline을 새 snapshot으로 바꾸고 dirty 표시를 지운다.
- 저장 실패 시 draft와 dirty 표시를 유지하고 상단 오류 배너를 표시한다.

토큰은 기존 보안 저장소 API를 계속 사용하므로 전역 설정 저장에 포함하지
않는다. 토큰 입력 옆에 독립적인 저장·테스트 액션과 `보안 저장소에 저장됨`
상태를 표시한다.

## 즉시 실행 작업과 리소스 변경

다음 작업은 config dirty state에 참여하지 않는다.

- 모델 동기화와 연결·토큰 테스트
- embedding prewarm
- vector drain, repair와 full reindex
- 프로세스 종료
- Skill 저장, 활성화, 고정과 삭제
- MCP 설치, import, test, enable/disable과 삭제

각 작업은 누른 버튼만 진행 상태로 전환하고, 중복 실행이 위험한 동안 해당
액션만 비활성화한다. 결과는 버튼 주변과 맥락 상태 패널에 함께 반영한다.
다른 페이지로 이동해도 전역 job 상태에서 실행 중인 작업을 다시 표시한다.

삭제와 강제 종료는 확인 dialog를 사용한다. full reindex처럼 데이터 삭제는
아니지만 비용이 큰 작업은 예상 영향과 실행 중 취소 가능 여부를 확인한다.

## 오류, 로딩과 접근성

오류 표시는 세 수준으로 제한한다.

1. 필드 오류: 잘못된 입력 바로 아래에 원인과 허용 범위를 표시한다.
2. 페이지 오류: 저장 또는 페이지 데이터 갱신 실패를 sticky toolbar 아래
   banner로 표시한다.
3. 작업 오류: 해당 작업 행과 우측 상태 패널에 마지막 실패를 표시한다.

오류가 발생해도 전체 Admin 화면을 교체하지 않는다. 마지막 정상 상태에는
`마지막 확인` 시간을 붙여 오래된 정보임을 드러낸다. 로딩 중에는 기존 값을
유지하고 갱신 중 표시를 사용한다.

- 모든 입력은 visible label과 연결한다.
- 탐색과 disclosure는 키보드로 조작할 수 있어야 한다.
- 저장, 작업 완료와 실패 메시지는 적절한 `aria-live` 영역을 사용한다.
- accent, muted, warning과 danger 텍스트는 실제 배경에서 WCAG AA 대비를
  충족해야 한다.
- focus ring은 색상만이 아니라 2px 윤곽으로 표시한다.

## 코드 구조

외부 `createAdminFeature()` facade와 Admin의 preload/controller 소유권은
유지한다. 다른 feature는 새 페이지 모듈을 직접 import하지 않는다.

목표 내부 구조는 다음과 같다.

```text
renderer/features/admin/
|- navigation.ts
|- settings-search.ts
|- draft-state.ts
|- pages/
|  |- ai-connection.ts
|  |- retrieval.ts
|  |- agent-runtime.ts
|  |- skills.ts
|  |- mcp.ts
|  |- operations.ts
|  `- records.ts
|- view.ts
|- config-form.ts
|- controller.ts
|- events.ts
|- jobs-view.ts
`- index.ts
```

### 책임

- `navigation.ts`: 그룹·페이지 metadata, 기존 section alias 정규화와 탐색
  markup을 소유한다.
- `settings-search.ts`: 필드 registry 검색, 결과 그룹화, 변경 필터와 대상
  위치 이동을 소유한다.
- `draft-state.ts`: baseline, draft, dirty key와 필드 validation 결과를
  DOM과 독립적으로 관리한다.
- `pages/*`: 각 페이지 markup과 해당 맥락 상태 패널만 소유한다. preload를
  호출하거나 다른 페이지를 import하지 않는다.
- `view.ts`: Admin 셸 mount, 활성 페이지 선택, 공통 toolbar와 notice 영역을
  조합한다. 개별 페이지의 대형 markup을 보유하지 않는다.
- `config-form.ts`: 기존 config projection, parsing, 단위 변환과 payload
  validation을 유지하고 draft-state와 명시적인 interface로 연결한다.
- `controller.ts`: 기존 preload 호출, state mutation과 refresh 순서를
  유지한다.
- `events.ts`: Admin root event delegation, 검색·탐색·dirty 동기화를
  소유한다.
- `jobs-view.ts`: job filtering, vector 진행 상태와 운영 작업 표현을
  계속 소유한다.
- `index.ts`: 내부 모듈을 acyclic하게 조합하고 기존 feature facade를
  제공한다.

기존 `agentic-admin.ts`의 Skills, Tools와 MCP 표현 책임은 새 페이지 모듈로
옮긴다. 순수 변환이나 공통 markup helper가 필요하면 Admin 내부 leaf로만
추출하고 Shared로 승격하지 않는다. 외부 facade method와 controller 호출
순서는 가능한 한 유지하여 Chat, Knowledge, Agentic과 Shell의 회귀 범위를
제한한다.

## CSS 변경 경계

- 전역 색상 변경 없이 `renderer/styles-v3/70-admin.css`에서 Admin 전용
  토큰과 레이아웃을 정의한다.
- `renderer/styles-v3/90-responsive.css`에는 승인된 두 breakpoint 동작만
  추가한다.
- 공용 primitive 수정은 Admin 외 화면의 렌더링이 바뀌지 않는 경우에만
  허용한다.
- 생성물인 `build/renderer/*`는 직접 수정하지 않는다.

## 호환성 원칙

- 설정 키, 기본값, API payload와 preload method name은 바꾸지 않는다.
- 기존 input ID와 action data attribute는 기능적으로 동일한 control에
  재사용한다.
- 이전 `runtime`, `retrieval`, `tools`, `skills`, `mcp`, `history`,
  `advanced` section key는 새 page key로 정규화한다.
- 저장·refresh·job callback과 오류 전파 순서는 기존 controller contract를
  유지한다.
- Electron의 `contextIsolation`, `sandbox`, `nodeIntegration: false`,
  `webSecurity` 설정은 변경하지 않는다.

## 구현 순서

1. Admin renderer smoke에 새 정보 구조, section alias와 draft-state의 실패
   테스트를 추가한다.
2. navigation, field registry, search와 draft-state를 DOM 독립 leaf로 만든다.
3. 시안 2의 Admin 전용 토큰, 셸과 반응형 레이아웃을 구현한다.
4. AI 연결, 검색·근거, 에이전트 실행 페이지를 옮기고 기존 config ID와
   payload를 연결한다.
5. Skills, MCP, 상태·작업, 기록·로그 페이지를 옮기고 즉시 작업 상태를
   연결한다.
6. 검색, dirty 표시, 저장 오류와 접근성 상호작용을 완성한다.
7. targeted smoke, 전체 smoke와 시각 QA를 수행하고 발견된 차이를 수정한다.

각 단계는 기능 중복을 남기지 않는다. 새 owner로 이동한 markup과 helper는
기존 owner에서 제거한다.

## 테스트 설계

### Renderer 단위와 구조

`smoke:renderer-admin`을 확장하여 다음을 검증한다.

- 새 navigation group과 page 순서
- 기존 section key의 새 page alias
- field registry의 key, page와 DOM target 일관성
- baseline/draft/dirty 비교와 validation error 보존
- 검색 결과 그룹화, 변경 필터와 target 선택
- page factory construction silence
- config save 성공·실패 때 dirty state mutation 순서
- 기존 Admin facade 외부 member와 dependency direction

`smoke:renderer-architecture`는 page leaf가 다른 feature, `app.ts` 또는
`state.ts`를 import하지 않는지 검증한다.

### Electron UI

`smoke:admin-ui`와 `smoke:admin-diagnostics-ui`를 갱신하여 다음 실제 DOM
동작을 검증한다.

- 세로 탐색과 활성 상태
- 설정 검색 결과 선택과 행 강조
- 변경 수, 저장 enable/disable과 실패 후 draft 보존
- token과 config 저장 액션의 분리
- 고급 옵션 disclosure
- 즉시 작업의 진행·완료·실패 상태
- 1180px와 900px breakpoint 전후 레이아웃
- label, keyboard focus와 aria-live landmark

### 회귀와 시각 QA

최소 검증 명령은 다음이다.

```text
npm run build
npm run smoke:renderer-admin
npm run smoke:renderer-architecture
npm run smoke:config
npm run smoke:admin-ui
npm run smoke:admin-diagnostics-ui
npm run smoke:all
```

시각 fidelity 검사는 선택 시안의 원본 크기인 1487x1058에서 실제 Electron
Admin 화면을 캡처한다. 선택 시안 원본과 같은 viewport의 구현 캡처를
하나의 비교 입력으로 합쳐 색상, 열 폭, 간격, typography, border, radius와
잘림을 검사한다. 별도로 1440x900과 1024x768에서 반응형 동작을 검사한다.
차이가 남으면 수정 후 같은 방식으로 다시 비교한다.

## 완료 기준

- Admin 가로 탭과 독립 `고급` 페이지가 없다.
- 승인된 3개 그룹과 7개 페이지가 정확한 순서로 동작한다.
- 모든 기존 설정 항목과 운영 액션에 새 위치가 있으며 누락이 없다.
- 검색으로 모든 config 필드와 Admin 페이지에 도달할 수 있다.
- 변경된 설정이 내부 페이지 이동과 Admin 재진입 후에도 유지된다.
- config 저장, 토큰 저장과 즉시 실행 작업이 명확히 구분된다.
- 저장 실패 후 입력값이 사라지지 않는다.
- 기존 config, preload와 IPC contract가 변하지 않는다.
- 1440x900과 1024x768에서 가로 잘림 없이 사용할 수 있다.
- 선택 시안과의 시각 비교에서 주요 구조와 시각 체계가 일치한다.
- targeted smoke와 `smoke:all`이 모두 통과한다.

## 명시적 결정과 남은 질문

디자인 단계에서 필요한 결정은 모두 확정되었다. 구현 중 임의로 새로운
설정 키, 페이지, framework, 전역 Shell 변경 또는 저장 방식을 추가하지
않는다. 선택 시안과 이 문서가 충돌하면 기능 동작과 정보 구조에는 이
문서를, 색상·밀도·시각적 분위기에는 선택 시안을 우선 적용한다.
