# Renderer App Leaf-First Refactor Design

> **SUPERSEDED — DO NOT IMPLEMENT.** This design has been replaced by
> `docs/superpowers/specs/2026-08-03-renderer-app-modularization-master-design.md`.
> Keep this file only as decision history.

## 목표

`renderer/app.ts`를 사용자 동작이나 UI를 변경하지 않고 기능별 모듈로 분리한다. 최종적으로 `app.ts`는 renderer 조립, preload 이벤트 구독, bootstrap만 담당하며 1,500줄 이하가 된다.

## 현재 상태

`renderer/app.ts`는 약 19,135줄, 939개 최상위 선언으로 구성되어 있다. 하나의 207줄 `state` 객체와 1,976줄 `bindEvents()`가 Chat, Knowledge, Agentic, Admin, 공통 shell 동작을 함께 소유한다. 가장 큰 기능 블록에는 Agentic transcript, Wiki workbench, Chat stream, Admin 설정과 renderer smoke hook이 포함된다.

esbuild는 `renderer/app.ts`를 단일 진입점으로 browser IIFE bundle에 묶는다. 따라서 소스 파일을 CommonJS 모듈로 분리해도 배포 형식과 `renderer/index.html`의 로딩 계약은 유지할 수 있다.

## 고정 제약

- 사용자에게 보이는 동작과 UI를 완전히 보존한다.
- DOM ID, selector, 생성 HTML, 사용자 문구와 CSS hook을 변경하지 않는다.
- preload API 이름, 요청 payload, 호출 순서와 오류 처리 방식을 변경하지 않는다.
- state 기본값과 기존 mutable state 갱신 방식을 유지한다.
- `requestAnimationFrame`, polling interval, stream ownership, scroll 복원 시점을 유지한다.
- 기존 smoke hook의 전역 이름, 입력과 반환 형태를 유지한다.
- Electron 보안 기본값이나 renderer 권한을 변경하지 않는다.

## 검토한 접근법

### 점진적 leaf-first 분리

상태와 DOM에 의존하지 않는 leaf부터 이동하고, presentation, event binder, controller 순서로 기능 경계를 만든다. 각 이동 후 빌드와 기능별 smoke를 실행할 수 있어 회귀 범위가 가장 작다.

### 기능별 일괄 분리

Chat, Knowledge, Agentic, Admin을 한 번에 별도 모듈로 이동한다. 최종 구조에는 빠르게 도달하지만 공유 state와 대형 `bindEvents()` 때문에 실패 원인을 격리하기 어렵다.

### 상태 컨테이너 선행 도입

새 `AppContext`, store 또는 event bus를 먼저 도입한 후 기능을 분리한다. 최종 구조는 명확하지만 state 갱신과 호출 시점을 함께 변경하므로 동작 완전 보존 요구와 맞지 않는다.

점진적 leaf-first 분리를 선택한다.

## 목표 구조

```text
renderer/
├─ app.ts                 # 조립, preload 구독, bootstrap
├─ core/
│  ├─ state.ts            # state 생성과 공용 renderer 타입
│  ├─ dom.ts              # DOM 조회, notice, busy 처리
│  ├─ format.ts           # 공용 순수 포맷터
│  └─ storage.ts          # localStorage와 legacy key 호환
└─ features/
   ├─ chat/               # 대화, 첨부, RAG trace, stream
   ├─ knowledge/          # Wiki 탐색, 편집, materialize, import
   ├─ agentic/            # 실행, transcript, approval, Git, stream
   ├─ admin/              # 설정, 모델, Skills, MCP, 상태
   └─ shell/              # 메뉴, 화면 전환, 종료 진행 표시
```

의존 방향은 `app.ts -> features -> core`로 제한한다. 기능 모듈은 다른 기능 모듈을 직접 import하지 않는다. 기능 간 동작은 `app.ts`가 명시적인 callback으로 연결해 순환 의존을 막는다.

모든 renderer 모듈은 저장소 관례에 맞춰 CommonJS와 2칸 들여쓰기를 사용한다. esbuild 진입점은 계속 `renderer/app.ts` 하나로 유지한다.

## 컴포넌트 책임

### `app.ts`

- renderer state를 한 번 생성한다.
- core와 각 기능 모듈에 필요한 dependency를 주입한다.
- preload stream과 shutdown 이벤트를 구독한다.
- 초기 render, 설정 로드와 refresh 작업을 기존 순서로 수행한다.
- polling timer를 시작한다.
- 기능 간 callback을 조립한다.

### `core`

- 기능 의미를 갖지 않는 공용 코드만 소유한다.
- 순수 포맷터와 parser는 입력으로만 결과가 결정되어야 한다.
- `state.ts`는 기존 기본값을 보존하고 하나의 mutable 객체를 생성한다.
- `dom.ts`는 기존 DOM 접근과 notice/busy 동작을 보존한다.
- `storage.ts`는 현재 key와 legacy key를 함께 처리하는 호환 동작을 보존한다.

### 기능 모듈

- 자기 화면의 render, 이벤트 등록, state 갱신과 preload 호출을 소유한다.
- 공용 state 객체, API 접근자, DOM helper와 교차 기능 callback을 명시적으로 받는다.
- 기능 외부 state를 직접 생성하거나 복제하지 않는다.
- 기능 간 직접 import와 숨은 전역 접근을 추가하지 않는다.

## 데이터 흐름

사용자 입력은 `기능별 event binder -> controller -> preload API -> state 갱신 -> 기능 render` 순서로 처리한다. stream과 shutdown 이벤트는 `bootstrap()`의 preload 구독에서 해당 기능 handler로 전달되고, 동일한 state 객체를 갱신한 후 기존 render 경로를 실행한다.

새 store, reducer, event bus 또는 immutable update 계층은 도입하지 않는다. 기존 state 객체 참조를 그대로 주입해 갱신 순서와 관찰 가능 동작을 유지한다.

## 분리 순서

1. 상수, 포맷터, parser, storage 함수처럼 state와 DOM에 의존하지 않는 leaf를 추출한다.
2. 입력을 받아 HTML이나 transcript data를 반환하는 기능별 presentation leaf를 추출한다.
3. `bindEvents()`를 `bindChatEvents`, `bindKnowledgeEvents`, `bindAgenticEvents`, `bindAdminEvents`, `bindShellEvents`로 나눈다. 기존 listener 등록 순서는 유지한다.
4. Admin, Chat, Knowledge, Agentic 순으로 state 변경과 preload API 호출을 기능 controller로 이동한다.
5. shell, preload 구독과 bootstrap을 정리해 `app.ts`를 composition root로 축소한다.

각 단계에서는 가능한 한 함수 본문을 그대로 이동하고 기존 함수 이름을 유지한다. 호출 형태를 바꿔야 하는 stateful 함수는 필요한 dependency를 하나의 명시적 context로 전달하되, 값 계산이나 실행 순서는 변경하지 않는다.

## 오류 처리와 비동기 계약

- 기존 `try/catch`, notice tone과 사용자 문구를 보존한다.
- 의도적으로 fire-and-forget인 호출의 `.catch(() => {})` 동작을 유지한다.
- bootstrap은 정적 shell을 먼저 render하고 preload bridge를 검사한 뒤 prompt와 config를 로드한다.
- 초기 refresh 묶음은 계속 `Promise.allSettled`를 사용해 일부 실패가 전체 초기화를 중단하지 않게 한다.
- Chat과 Agentic stream request ownership을 완료 IPC가 정리하는 기존 계약을 유지한다.
- render coalescing과 scroll pinning에 사용되는 animation frame 순서를 유지한다.
- 새 catch가 오류를 삼키거나 기존 오류가 추가로 전파되도록 바꾸지 않는다.

## 테스트 전략

각 추출 단위에서 `npm.cmd run build`를 실행하고 해당 기능 smoke를 실행한다.

- Chat: renderer bootstrap resilience, workspace UI, model sync, attachment smoke
- Knowledge: Wiki UI, KB lifecycle, replacement plan smoke
- Agentic: entry contract, workspace UI, rendering, completion smoke
- Admin: diagnostics UI와 prompt resource smoke
- 최종: `npm.cmd run smoke:all`

현재 일부 smoke는 `renderer/app.ts`의 source text만 직접 검사한다. 이 테스트들은 renderer TypeScript 모듈 전체를 안정된 순서로 읽는 공용 helper를 사용하도록 변경한다. 기존 assertion은 삭제하거나 완화하지 않고, 함수가 이동한 모듈에서도 같은 계약을 검사하게 한다.

새 구조 smoke는 다음을 검증한다.

- esbuild 진입점은 `renderer/app.ts`로 유지된다.
- `app.ts`는 1,500줄 이하이며 feature 구현을 다시 포함하지 않는다.
- 기능 모듈은 다른 기능 모듈을 직접 import하지 않는다.
- core는 features나 `app.ts`를 import하지 않는다.
- 필수 기능 디렉터리와 event binder가 존재한다.

## 완료 기준

- `renderer/app.ts`가 composition root, preload 구독과 bootstrap만 담당하고 1,500줄 이하이다.
- Chat, Knowledge, Agentic, Admin과 shell이 명시적인 모듈 경계를 가진다.
- 기능 간 직접 import나 순환 의존이 없다.
- UI 문자열, DOM 구조, API payload와 호출 순서에 의도된 변경이 없다.
- 기존 smoke assertion이 모두 유지되고 새 구조 경계 smoke가 추가된다.
- renderer build와 전체 smoke suite가 통과한다.

## 비목표

- 화면 디자인이나 사용자 흐름 변경
- state management 라이브러리 또는 frontend framework 추가
- preload, IPC, main process API 재설계
- CSS, `renderer/index.html`, Markdown viewer 구조 변경
- renderer 성능 최적화나 기능 추가
