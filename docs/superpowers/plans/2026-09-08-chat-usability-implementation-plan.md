# Chat UI 사용성 개선 상세 구현 계획

- 작성일: 2026-09-08
- 기준: PersonalArchive `0.6.39`, 커밋 `7c0b6e2`
- 상태: U1~U6 구현 및 자동 검증 완료. 실제 Windows IME 수동 확인과 기존 구조 검사 실패는 남아 있으며, 실행 증거와 한계는 [검증 기록](../../design/chat-usability/verification.md)에 정리했다.
- 대상: Chat의 대화 읽기, 질문 작성, 첨부, 대화 이동, 답변의 Wiki 저장 검토
- 방향: 현재 챗봇 스타일과 기술 제품의 성격을 유지하면서 사용 중 드러나는 배치·상태·편집 동작의 불일치를 해결한다.

## 1. 목표와 범위

사용자가 말한 “AI 느낌”은 AI가 조립한 듯한 UI의 미완성감을 뜻한다. 챗봇 형태, Assistant 표기, 모델 선택, 기술 용어 자체는 개선 대상이 아니다. 이번 작업은 사용자가 답변을 편하게 읽고, 그 답변을 참고하며 질문을 작성하고, 대화를 이동해도 작성 내용이 보존되는 경험을 만든다.

다음 제품 요소는 유지한다.

- 현재 전역 탐색, Chat 중심 화면, 대화 목록 서랍, 새 대화, 빈 화면의 인사와 세 질문 예시
- 밝은·어두운 테마, 기존 글꼴·아이콘 제품군, 사용자와 Assistant의 시각적 구분
- 모델 선택, 일반 대화·지식 검색·첨부 자료의 사용 정책, 검색 개수, 스트리밍과 중지
- 대화 검색, 출처 탭과 인용 연결, 검색 진단, 표·코드·Mermaid/UML·HTML 미리보기
- Wiki Path, 관리 방식, 연결 출처 선택, Markdown 편집과 기존 Wiki 저장 계약

이번 구현에 포함하는 결과는 다음과 같다.

| ID | 사용자에게 제공할 결과 | 우선순위 |
| --- | --- | --- |
| U1 | 대화마다 초안·첨부·커서·읽던 위치를 보존하고 해당 대화의 상태만 표시 | P0 |
| U2 | 저장 검토의 저장·취소 버튼이 항상 보이고 키보드로 진입·편집·복귀 가능 | P0 |
| U3 | 두 테마에서 코드 구문 강조가 보이고 긴 코드의 복사·줄바꿈·폭 확장이 편리 | P1 |
| U4 | 일반 본문과 질문 입력의 읽기 축을 맞추고 긴 문단과 넓은 결과물에 각각 맞는 폭 제공 | P1 |
| U5 | 작은 창에서도 답변을 참고하며 장문·첨부를 작성하고 필요할 때 확대 작성 가능 | P1 |
| U6 | 저장할 답변을 렌더링된 미리보기와 Markdown 원문으로 오가며 검토 | P2 |

P0~P2를 모두 이번 계획의 완료 범위로 삼되, 아래 작업 단위로 나누어 검증 가능한 상태로 구현한다. 우선순위는 구현 순서를 뜻하며 P2의 자동 제외를 뜻하지 않는다.

범위 밖은 브랜드 재설계, 전체 화면의 스타일 교체, Agentic 재설계, 모델·검색 알고리즘 변경, 동시 다중 대화 실행, 입력창의 리치 텍스트 편집기 전환이다. 초안의 앱 재시작 후 복원, 글자 크기·전송 단축키의 사용자 설정도 별도 후속 범위로 둔다. 이번 초안 보존 범위는 **같은 앱 실행 세션 안의 대화·화면 이동**이다.

## 2. 구현 기준이 되는 관찰

현재 Electron 렌더러를 임시 데이터 환경에서 실행하고 예시 대화, 327자·16줄 질문, 직접 만든 146B 텍스트 파일로 확인했다. 제품 스타일이나 마크업을 평가용으로 바꾸지 않았다. 실제 모델 요청과 Wiki 저장은 실행하지 않았다.

![현재 Chat의 읽기·작성·첨부·전환·저장 검토 화면](../specs/assets/2026-09-08-chat-usability-baseline.png)

그림의 원본 상세 기록은 로컬 `output/chat-usability-review-2026-09-08/`의 `report.md`, `measurements.json`, 개별 스크린샷이다. `output/`은 생성 산출물이므로 이 계획은 아래 관찰표와 버전 관리되는 기준 이미지로 독립적으로 읽을 수 있게 한다.

| 관찰 | 확인 결과 | 구현에 주는 제약 |
| --- | --- | --- |
| 1440×900 본문 | 14px / 줄 높이 24.08px / 문단 폭 1,102px | 글자에 비해 긴 줄을 줄이고 기본 글자를 키운다. |
| 1920×1080 본문 | 14px 유지 / 문단 폭 약 1,254px / 입력 상자 폭 1,000px | 본문과 입력에 별개의 최대 폭·정렬 규칙을 적용하지 않는다. |
| 짧은 질문 | 본문 약 24px에 메시지 전체 약 119px | 역할·시각을 유지하면서 메시지 여백을 줄인다. |
| 코드 | 강조 토큰 36개 생성, 주요 토큰은 같은 표시 색 | CSS 선택자 오류를 먼저 복구한다. |
| 1440×900 장문 작성 | 입력창 240px, 작성 영역 356px, 답변 영역 404px | 현재 자동 높이와 커서·답변 스크롤 보존은 유지한다. |
| 1280×720 장문 작성 | 작성 영역 332px, 답변 영역 248px | 입력창만 기준으로 높이를 정하지 않는다. |
| 같은 창에 텍스트 첨부 1개 | 작성 영역 444px, 답변 영역 136px, 첨부 영역 72px | 첨부·성공 안내·입력창을 합친 높이 예산이 필요하다. |
| 대화 A→B | A의 327자 초안은 따라오고 첨부는 사라짐. 첨부 성공 안내는 남음 | 초안·첨부·안내의 소유 대화를 명시해야 한다. |
| 같은 대화에서 출처 탭 왕복 | 초안·커서·답변 스크롤 위치 보존 | 이미 동작하는 복원 규칙을 회귀시키지 않는다. |
| 저장 검토 | 모달 하단 y=876, 저장 버튼 하단 약 y=902.28로 잘림 | 헤더·본문·푸터의 행 높이 충돌을 해결한다. |
| 저장 검토 닫기 | 포커스가 BODY로 이동 | 진입 버튼 또는 명시적인 대체 위치로 복귀한다. |

위 결과는 어두운 테마에서 확인했다. 밝은 테마, 실제 한글 IME, 스트리밍·중지·오류 복구, 실제 저장은 구현 단계에서 보완 검증한다. 사용자 테스트로 입증된 선호 수치와 구현용 목표값을 혼동하지 않는다.

## 3. 변경 지점과 책임

| 파일 | 현재 역할·문제 | 변경 책임 |
| --- | --- | --- |
| `renderer/state.ts` | 단일 `chatDraft`, `chatAttachments`, 전역 Chat 스크롤 값 | 대화별 작성·표시 상태의 기본값 정의 |
| `renderer/features/chat/composer-state.ts` **신규** | 현재 없음 | DOM·IPC에 의존하지 않는 초안 조회·갱신·전송 분리·대화 목록 투영 |
| `renderer/features/chat/index.ts` | feature 및 내부 ports 구성 | 상태 서비스를 한 번 생성하여 view/controller/events에 주입, 외부 초안 진입 API 노출 |
| `renderer/features/chat/events.ts` | 대화 이동·새 대화·비우기가 서로 다른 필드를 초기화 | 일관된 대화 전환, 입력/선택 범위 수집, 확대 작성과 키보드 처리 |
| `renderer/features/chat/view.ts` | 입력·첨부·알림·스크롤·레이아웃 | 상태 기반 UI, 높이 예산, 간결한 첨부, 확대 작성, 불필요한 DOM 교체 제거 |
| `renderer/features/chat/controller.ts` | 전송 스냅샷, 이력 새로고침, 요청 완료 | 새 초안 보호, 비동기 결과의 소유권 검사, 새로고침 시 활성 초안 보존 |
| `renderer/features/chat/history.ts` | 이력 선택·pending·요청 종료 | draft-only 대화 선택과 기존 요청/스크롤 보호 규칙의 연결 |
| `renderer/features/chat/messages-view.ts` | 예시 질문, 메시지 동작, Wiki 저장 모달 | 예시 질문의 초안 보호, 저장창 배치·포커스·미리보기 |
| `renderer/features/chat/smoke-hook.ts` | 격리 UI 검증용 hook | 기존 fixture 설정을 새 상태 API로 연결. 제품 우회 동작 추가 금지 |
| `renderer/app.ts`, `renderer/features/knowledge/index.ts`, `renderer/features/knowledge/controller.ts` | Knowledge→Chat이 `state.chatDraft`를 직접 덮어씀 | Chat의 초안 진입 port를 호출하도록 변경 |
| `renderer/chat-markdown-viewer.tsx` | 반응형 폭·본문 크기·코드 도구줄 | Chat 표시 문맥의 폭 규칙, 상단 복사·줄바꿈·넓게 보기 |
| `renderer/styles.css` | 기존 구문 강조 선택자와 공유 스타일 | 빠진 쉼표 등 실제 선택자 오류 수정. 다른 영역 전체 정리로 확대하지 않음 |
| `renderer/styles-v3/40-chat.css` | Chat 배치·입력·새 디자인 override | Chat 전용 읽기 축, 작성 모드, 첨부·안내의 공간 배분 |
| `renderer/styles-v3/60-knowledge.css` | 공용 저장 모달 규칙 | Chat 저장창에만 적용되는 3행 grid와 고정 푸터 |
| `renderer/styles-v3/80-markdown.css` | 공유 Markdown·메시지 외형 | Chat 범위의 타이포그래피·메시지 간격, 테마별 코드 토큰 |
| `renderer/styles-v3/90-responsive.css` | 마지막에 적용되는 반응형 규칙 | 앞선 Chat 규칙과 충돌하는 부분만 통합 |
| `scripts/fixtures/renderer-state-defaults.ts`, 관련 `smoke-*.ts` | 상태·feature 경계·실제 UI 검증 | 변경된 계약과 행동 검증 갱신 |
| `manual.md`, `docs/design/chat-usability/verification.md` **후자는 신규** | 사용자 안내·검증 기록 | 초안 보존 범위, 확대 작성, 결과 도구와 전후 증거 기록 |

`build/renderer/chat-markdown-viewer.bundle.js` 등 생성물을 직접 수정하지 않는다. `main.ts`, `preload.ts`, provider/RAG 정책, IPC·DB 스키마는 이번 설계상 변경할 필요가 없다. 구현 도중 그 경계를 넘어야 한다면 변경 이유와 영향을 계획에 먼저 기록하고 해당 검증을 추가한다.

### 3.1 CSS와 반응형 수치의 단일 소유권

빌드가 `styles.css` 뒤에 `styles-v3/` 파일을 순서대로 합친다. `40-chat.css`만 수정하면 뒤의 `80-markdown.css`와 `90-responsive.css`가 다시 덮을 수 있다. 수정할 선택자별 최종 계산값을 확인하고 관련 규칙을 소유 파일에 정리한다. 파일 끝에 더 강한 선택자를 계속 추가하는 방식은 피한다.

- 공유 `--v3-text-md`는 그대로 두고 Chat에만 읽기 폭·본문 크기 토큰을 추가한다.
- `applyResponsiveLayout()`은 Chat 컨테이너의 실제 사용 가능 폭을 측정하고 최종 CSS 변수를 설정한다. 별도의 CSS 고정 폭이 이 계산값을 덮지 않게 한다.
- Chat 여부는 명시적 표시 문맥 또는 기존 Chat host 범위로 결정한다. 같은 Markdown 뷰어를 쓰는 Agentic·Knowledge에는 기존 폭·도구 구성을 기본값으로 유지한다.
- HTML 미리보기, Markdown 정화, Mermaid/UML 수명주기는 기존 구현을 재사용한다.

## 4. 대화별 작성 상태 설계 — U1

### 4.1 데이터 모델과 API

새 작성 서비스는 같은 renderer state를 참조하며, 생성 시 DOM 접근·타이머·저장소 읽기·IPC를 실행하지 않는다. 아래는 구현할 데이터 계약의 예시다. 기존 CommonJS 모듈 형식을 따른다.

```ts
type ChatDraft = {
  text: string;
  attachments: ChatAttachment[]; // 현재 첨부 계약을 재사용
  selectionStart: number;
  selectionEnd: number;
  selectionDirection: 'forward' | 'backward' | 'none';
  inputScrollTop: number;
  revision: number;
  generation: number;
  updatedAt: number;
};

type ChatSubmissionSnapshot = {
  threadId: string;
  draftRevision: number;
  draftGeneration: number;
  text: string;
  attachments: readonly ChatAttachment[];
};

type ChatThreadView = {
  conversationScrollTop: number;
  pinnedToBottom: boolean;
  sourceTab: 'conversation' | 'sources';
};

type ChatNotice = {
  threadId: string;
  requestId?: string;
  operationId?: string;
  tone: 'neutral' | 'warning' | 'danger';
  message: string;
  detail?: string;
  dismissible: boolean;
};

// renderer state 안의 데이터. DOM 참조는 포함하지 않는다.
chatDraftsByThreadId: Record<string, ChatDraft>;
chatThreadViewsByThreadId: Record<string, ChatThreadView>;
chatNoticesByThreadId: Record<string, ChatNotice | null>;

// composer-state.ts의 핵심 계약
getDraft(threadId): ChatDraft;
updateText(threadId, text, selection): void;
updateSelection(threadId, selection, inputScrollTop): void;
addPreparedAttachment(threadId, attachment, operationId): boolean;
removeAttachment(threadId, clientId): void;
captureSubmission(threadId): ChatSubmissionSnapshot;
clearSubmittedDraft(threadId, expectedRevision): boolean;
discardDraft(threadId): void;
listDraftThreads(): ChatDraftThreadSummary[];
```

서비스가 관리하는 map을 유일한 초안 원본으로 사용한다. 기존 `state.chatDraft`·`state.chatAttachments`와 map을 동시에 수정 가능한 상태로 남기지 않는다. 모든 직접 읽기·쓰기를 한 작업 단위에서 서비스 호출로 옮긴다. 전역의 현재 대화 ID는 기존 `state.threadId`를 사용한다.

`revision`은 텍스트·첨부 변경에 증가하며 선택/스크롤 이동만으로 증가시키지 않는다. `generation`은 제출 후 초기화·명시적 비우기처럼 초안의 수명이 바뀔 때 증가한다. 첨부 작업의 유효성을 입력 revision으로 검사하면 파일 처리 중 글을 계속 썼다는 이유로 첨부가 버려질 수 있으므로, 첨부는 operation ID와 generation으로 검사한다.

대화별 읽기 위치를 map으로 옮기되, 비동기 스크롤 복원 토큰·사용자 스크롤 토큰은 현재 화면의 작업 제어 값으로 유지한다. 콘텐츠 상태와 실행 중인 복원 작업을 구분한다. 복원 콜백은 대화 ID와 복원 토큰이 모두 맞을 때만 실행한다.

모델, 지식 검색 선호, 검색 개수의 기존 설정 범위는 바꾸지 않는다. 첨부에 따른 실제 자료 정책은 활성 초안의 첨부와 현재 설정에서 계산한다. `ragEnabled` 선호 값을 첨부 추가 때문에 영구적으로 꺼두지 않는다.

### 4.2 상태 전환 규칙

| 이벤트 | 처리 규칙 | 보호해야 할 결과 |
| --- | --- | --- |
| 대화 A→B | A의 입력·선택·스크롤 저장 → 활성 ID 변경 → B의 작성/읽기 상태 복원 → B의 자료 표시·안내 렌더 | A의 글·첨부가 B에 섞이지 않음 |
| 같은 대화 재선택 | 불필요한 초기화와 textarea 값 재대입 생략 | 커서·선택·스크롤 유지 |
| 새 대화 | 현재 초안을 저장하고 새 ID의 빈 작성 상태 생성 | 원래 대화로 돌아가 이어서 작성 가능 |
| 비어 있는 새 대화에서 다시 새 대화 | 실질적으로 빈 임시 초안을 정리하고 빈 대화 목록 항목 증식 방지 | 작성 내용이 있는 대화는 삭제하지 않음 |
| 출처 탭 왕복·다른 기능 화면 왕복 | 동일 대화 상태 유지. 화면 복원만 수행 | 현재 양호한 탭 왕복 동작 유지 |
| 전송 | 텍스트·첨부·threadId·requestId·모델·자료 정책을 요청 스냅샷으로 고정하고 제출한 revision만 비움 | 실제 전송 자료가 UI의 새 초안과 분리됨 |
| 응답 생성 중 입력 | 비워진 활성 초안에 다음 질문을 작성 | 완료·중지·오류가 다음 질문을 지우지 않음 |
| 성공·중지·오류 후 이력 갱신 | 메시지/pending/요청 상태만 정리. 초안·커서는 보존 | 요청 종료가 초안 초기화의 계기가 되지 않음 |
| 요청 실패 | 제출 질문은 기존 pending/이력 표현으로 유지, 오류는 해당 요청에 연결 | 제출 내용을 새 초안 위에 자동 복구하지 않음 |
| 이력 새로고침 | 서버 이력과 로컬 draft-only 목록을 합쳐 선택·표시, 이전 세대 응답 무시 | 서버 이력에 아직 없는 초안이 사라지지 않음 |
| 작성 내용 비우기 | 현재 대화의 글·첨부만 명시적으로 비움 | 다른 대화 초안과 서버 이력 보존 |
| 첨부 준비 중 이동 | 현재 정책처럼 대화 이동·새 대화·전송을 제한 | 비동기 첨부가 다른 대화로 들어가지 않음 |
| 응답 생성 중 대화 이동 | 현재 이동 제한 유지 | 다중 대화 동시 실행을 이번 변경에 끼워 넣지 않음 |

`captureSubmission()` 이후 첫 비동기 작업 전에 제출 revision을 비운다. 스냅샷의 첨부 목록과 메타데이터는 이후 UI의 remove/add에 영향받지 않도록 복사하고, 불변의 본문 문자열·이미지 문자열은 재사용한다. 응답 종료 시 초안을 다시 비우지 않는다.

전송 직전 입력 값을 서비스에 반영한 뒤 서비스의 텍스트만 읽는다. 기존 `state.chatDraft || promptEl.value` 형태의 두 원본 fallback은 제거한다. 텍스트 trim·첨부만 있을 때의 기본 질문·payload 생성 정책은 현재 규칙을 유지한다.

대화 선택의 부수 효과는 controller의 `activateThread({ threadId, reason })` 같은 단일 진입점에 모은다. events의 기존 대화/새 대화, Knowledge 전달, 이력에 따른 실제 선택 변경이 이 경로를 사용한다. `refreshHistory()`가 동일 대화를 갱신하는 경우 입력 복원을 반복하지 않는다. 이력 조회와 활성 대화 저장의 각 `await` 뒤에는 세대·대화 ID를 다시 검사하여 오래된 결과로 현재 메시지나 포커스를 바꾸지 않는다.

### 4.3 초안만 있는 대화와 외부 진입

- 메시지가 아직 없는 초안도 대화 목록에서 다시 찾을 수 있어야 한다. `filteredThreads()`가 서버 목록과 `listDraftThreads()`를 합치고 ID로 중복 제거하도록 변경한다.
- 초안만 있는 항목은 `작성 중` 표시와 첫 문장 일부를 사용한다. 빈 텍스트+첨부만 있으면 첫 파일명을 사용한다. 서버 이력 메시지인 것처럼 저장하지 않는다.
- `refreshHistory()`가 새로 받아온 서버 목록으로 로컬 초안 목록을 덮지 않게 한다. 읽기 이력 선택(`historyReviewThreadId`)과 Chat 작성 대화 선택을 혼동하지 않는다.
- `createChatFeature()`에 `openDraft({ text, origin })` port를 추가한다. Knowledge는 이 port를 통해서만 Chat으로 이동한다.
- Knowledge→Chat 시 활성 대화가 완전히 비어 있으면 그 대화를 사용한다. 메시지 또는 초안·첨부가 있으면 원래 상태를 보존하고 새 대화에 전달된 질문을 채운다. 이미 처리 중인 요청·첨부가 있어 이동할 수 없으면 전달을 실패 결과로 돌려주고 Knowledge 검색문을 지우지 않는다.
- Knowledge의 `knowledgeQueryDraft` 초기화는 Chat이 전달을 수락한 뒤 수행한다. Agentic으로 전달하는 기존 분기는 별도로 유지한다.
- 빈 화면의 예시 질문은 초안이 비어 있을 때만 그대로 채운다. 작성 중이면 현재 선택 영역에 예시 문구를 삽입한다. 첨부를 없애거나 작성문 전체를 무조건 교체하지 않는다.

### 4.4 보존 수명·첨부 비동기 처리

- 세션 메모리에 보존한다. 이미지 data URL과 파일 본문을 `localStorage`에 직렬화하지 않는다. 재시작 시 복원된다는 안내를 하지 않는다.
- 기존 첨부 수 4개, 파일 형식·크기 제한과 `saveChatAttachment` 계약을 유지한다. 대화 이동에서 다시 파일을 읽거나 다시 저장하지 않는다.
- 첨부 준비 시작 시 `threadId`, `operationId`, 초안의 작업 세대를 캡처한다. `await` 이후 현재 전역 대화에 무조건 push하지 않고 원래 초안과 유효한 작업인지 검사한다.
- 일부 파일이 실패하고 일부가 성공한 경우, 성공 안내로 오류를 덮지 않는다. 성공 파일은 목록에 표시하고 실패 파일명·이유를 오류 안내에 유지한다.
- 첨부 제거·비우기·제출 후 불필요한 renderer 참조를 해제한다. 전송 중 요청·메시지가 참조하는 자료와 디스크에 저장된 첨부 파일은 임의 삭제하지 않는다.
- 수정한 초안을 보이지 않게 LRU 삭제하지 않는다. 비어 있고 서버 이력도 없는 임시 항목만 정리한다. 세션에서 초안을 많이 열었을 때의 메모리 보존은 알려진 비용이며, 첨부를 deep clone하거나 DOM 객체를 보관하여 비용을 늘리지 않는다.
- 파일 목록 0↔4개 변경 시마다 `innerHTML` 전체를 다시 만들지 않는다. `clientId` 기준으로 변경 항목을 갱신하여 제거 버튼의 포커스를 보존한다.

### 4.5 안내의 정합성

첨부 성공은 첨부 목록과 짧은 `aria-live="polite"` 안내로 충분하다. 입력창 안에 성공 배너를 계속 남기지 않는다. 자료 모드 표시는 실제 상태에서 매번 계산하며 알림 문구를 자료 상태의 원본으로 사용하지 않는다.

오류·중지 실패 등 사용자의 조치가 필요한 안내는 해당 대화와 요청/작업에 귀속한다. 늦은 콜백은 다른 요청의 오류나 현재 대화의 안내를 덮지 않는다. 오류는 명시적으로 닫거나 관련 재시도가 성공할 때 해제한다. 장문 오류는 첫 요약과 `자세히`로 표시하되 전체 원인은 접근 가능하게 유지한다.

## 5. 읽기 레이아웃과 결과 렌더링 — U3·U4

### 5.1 기본 수치와 정렬

아래 수치는 구현 시작값이며, 동일 fixture의 실측·시각 검토에서 조정할 수 있다. 조정 이유와 최종값을 검증 문서에 남긴다.

| 항목 | 초기 구현값·규칙 |
| --- | --- |
| 일반 본문 | 16px, 줄 높이 1.72. 창 폭 760px 미만은 15px부터 검토 |
| 입력 본문 | 16px, 줄 높이 1.6 유지 |
| 문단 최대 읽기 폭 | 960px |
| 입력 상자 최대 폭 | 1,000px, 좌우 내부 여백 각 20px. 본문과 실제 입력 글자의 축 공유 |
| 넓은 결과 최대 폭 | 1,400px 또는 현재 콘텐츠 영역 중 작은 값 |
| 바깥 좌우 여백 | 기본 24px, 좁은 화면 12px. 전역 탐색을 제외한 Chat 콘텐츠 영역 기준 |
| 문단 간격 | 14~16px. 목록 항목 간격은 4~6px |
| 제목 | H1 24px, H2 20px, H3 18px부터 검토. 본문 위계 유지 |
| 코드 | 13~14px, 줄 높이 약 1.6, 기존 monospace 글꼴 유지 |
| 보조 정보 | 역할·시각·메타데이터 12~13px. 역할명은 유지 |
| 짧은 사용자 메시지 | 한 줄 fixture의 메시지 높이 목표 80px 이하. 본문 자체를 잘라 맞추지 않음 |

컨테이너의 실제 가용 폭을 `A`, 입력 내부 여백을 `I`라고 할 때 입력 상자 폭은 `min(A, 1000)`, 읽기 폭은 `min(A, 1000) - 2I`로 산출한다. 좁은 화면의 `I`는 12px를 사용한다. 본문과 입력의 **글자 시작 위치** 차이를 2px 이내로 맞춘다. 상자 외곽선만 맞추는 것으로 완료 처리하지 않는다.

메시지 외곽은 넓은 콘텐츠를 담을 수 있게 유지하고, 메타데이터·문단·목록·출처·메시지 작업줄은 가운데의 읽기 열을 공유한다. `ul`/`ol`/인용문을 포함한 블록 단위로 폭을 제한하여 목록 내부 들여쓰기와 중첩 코드를 깨뜨리지 않는다.

### 5.2 표·코드·도식의 폭

- 일반 문단과 목록은 읽기 폭을 사용한다. 표와 도식은 필요할 때 넓은 결과 폭까지 사용한다.
- 코드 기본 폭은 읽기 폭이다. `넓게 보기`를 누르면 해당 코드만 넓은 결과 폭으로 확장한다. 전체 대화 글자 크기나 다른 코드의 상태는 바꾸지 않는다.
- 코드와 표가 여전히 넓으면 해당 블록 안에서 가로 스크롤한다. 페이지 전체의 가로 넘침은 허용하지 않는다.
- 넓은 블록도 동일한 가운데 축을 사용한다. 음수 margin으로 메시지 바깥을 침범하는 대신 메시지 안에 넓은 행을 확보한다.
- 창 크기 변경·출처 탭 왕복 후 다시 계산한다. 스트리밍 토큰마다 모든 완료 메시지의 폭을 재측정하지 않는다.
- 기존 `smoke-chat-markdown-width.ts`의 “표·코드가 문단과 양쪽 경계를 공유” 검사는 의도적으로 변경되는 계약이다. 좁은 화면/기본 코드에는 기존 검사를 유지하고, Chat의 넓은 블록에는 가운데 축·컨테이너 포함·블록 내부 overflow 검사를 적용한다.

### 5.3 코드 강조와 도구

1. `renderer/styles.css`의 `.hljs-keyword`, comment/string/title/number/variable/built_in 등 선택자 목록에서 빠진 쉼표를 수정한다. 실제 DOM의 토큰과 최종 계산 색으로 복구를 확인한다.
2. 테마별 키워드·문자열·타입/함수·주석의 색을 지정한다. 각 텍스트는 코드 배경에서 읽을 수 있어야 하고 일부 토큰의 의미 구분이 실제로 보여야 한다.
3. 기존 언어 표시가 있는 상단 도구줄에 `복사`, `줄바꿈`, `넓게 보기`를 모은다. 중복된 하단 복사는 제거한다. HTML 미리보기 동작은 같은 도구줄에서 유지한다.
4. 기본은 줄바꿈 끔이다. 켜면 표시만 `pre-wrap` 등으로 바꾸고 들여쓰기·원문 문자열·복사 결과는 유지한다. 전환 버튼에 `aria-pressed`를 반영한다.
5. 코드 블록별 상태는 메시지 키+블록 순서에 연결한다. 스트리밍 재렌더 때 상태를 무조건 초기화하지 않고, 다른 메시지에는 전파하지 않는다. 메시지 제거 시 상태도 정리한다.
6. Mermaid/UML 분기는 기존 전용 뷰어와 내보내기를 유지한다. HTML은 기존 sandbox 경계를 유지하고 미리보기를 위해 원문 HTML을 부모 DOM에 삽입하지 않는다.

완료 기준은 문단의 가독성 향상과 넓은 결과물 사용성이 함께 성립하는 것이다. 모든 결과를 960px 안에 강제로 가두거나, 넓은 표를 위해 일반 문단까지 다시 늘리지 않는다.

## 6. 작성·첨부·자료 상태 — U5

### 6.1 일반 작성의 높이 예산

현재 `workspacePromptMaxHeight()`는 창 높이의 30%를 160~240px에 맞춘다. 첨부·안내·컨트롤 높이를 고려하지 않아 작은 창에서 답변 영역이 줄어든다. 계산 기준을 Chat 본문 영역의 실제 높이로 변경한다.

```text
H = Chat의 답변 + 작성 영역에 실제로 배정된 높이
R = 일반 작성에서 남겨야 할 답변 영역 목표
C = 첨부 + 안내 + 컨트롤 + 패딩·간격의 실제 높이

입력창 최대 높이 = min(240, max(64, H - R - C))
실제 입력창 높이 = min(내용 높이, 입력창 최대 높이)
```

- 1280×720의 기본 배율에서는 장문+첨부 4개+한 줄 오류 요약이 있어도 답변 영역을 **최소 280px** 남기는 것을 목표로 한다.
- 1440×900 이상에서는 기존 240px 자동 확장 상한을 활용한다. 빈 입력은 최소 64px로 유지한다.
- 390×844의 좁은 화면 회귀 검사에서는 동일 조합으로 답변 영역 240px 이상을 목표로 한다. 이것은 Electron 창의 좁은 레이아웃 검사이며 모바일 운영체제 지원을 뜻하지 않는다.
- 높이가 더 작거나 배율 증가로 목표를 물리적으로 만족할 수 없으면 입력·전송 컨트롤의 접근성을 먼저 보장한다. 일반 모드의 답변 목표를 가용 높이의 약 40%로 낮추고 확대 작성 진입을 유지한다. 기준 크기의 280px 검사를 이 예외로 우회하지 않는다.
- `C`에 오류와 첨부를 포함하고 높이 변경 시 다시 계산한다. `ResizeObserver`와 rAF로 묶되 관찰→스타일 변경의 무한 반복을 만들지 않는다.
- 입력 중 답변을 하단으로 강제 스크롤하지 않는다. 현재 사용자가 읽던 위치와 하단 고정 여부를 존중한다.
- 8KiB 이상 입력에서 매번 전체 `scrollHeight` 재측정을 피하는 기존 최적화를 유지한다. 조합 입력 중 textarea의 `value`를 재대입하지 않는다.

### 6.2 첨부 표시

| 상태 | 일반 작성에서의 표시 | 상세 조작 |
| --- | --- | --- |
| 텍스트·코드 파일 | 파일 아이콘, 파일명, 제거. 텍스트 본문을 카드 미리보기로 늘리지 않음 | 상세 목록에서 크기·글자 수·전체 파일명 |
| 이미지 | 32px 수준의 썸네일, 파일명, 제거 | 기존 이미지 확인 동작 유지 |
| 여러 파일 | 첨부 영역은 한 줄, 높이 48px 이내. 충분한 폭에서는 최대 두 항목, 좁으면 한 항목과 나머지 개수 | `첨부 N개 보기`로 모든 항목을 관리하는 목록 표시 |
| 처리 중 | 동일 첨부 영역 안에 파일명·처리 중 상태 | 완료/실패가 원래 작업 ID에 연결 |
| 일부 실패 | 성공 파일은 남기고 실패 요약 표시 | 실패 파일별 원인 확인, 다시 첨부 가능 |

나머지 첨부 목록은 위쪽으로 열리는 별도 패널로 두어 일반 작성 영역의 높이를 밀어내지 않는다. 패널은 가용 높이 안에서 스크롤하고 Escape·바깥 클릭으로 닫히며 진입 버튼으로 포커스를 돌린다. 항목은 키보드로 접근·제거 가능해야 한다. 마지막 항목을 제거했을 때 포커스는 남은 항목 또는 첨부 버튼으로 이동한다.

단일 파일 `review-note.txt`는 1280×720에서 생략 없이 표시한다. 매우 긴 이름은 중간 또는 끝 생략을 허용하되 확장자와 제거 대상을 구별할 수 있어야 하고, 전체 이름은 상세 목록과 접근성 이름으로 제공한다. 제목 tooltip만을 유일한 확인 수단으로 삼지 않는다.

### 6.3 자료 모드와 컨트롤

`resolveChatSourcePolicy()`는 그대로 재사용한다. 자료 상태와 조작 가능한 스위치를 시각적으로 구분한다.

| 실제 조건 | 기본 표시 | 조작 |
| --- | --- | --- |
| 첨부 없음, 지식 검색 켬 | `내 지식 사용` 스위치 켬 | 기존 검색 개수·고급 설정 사용 |
| 첨부 없음, 지식 검색 끔 | `내 지식 사용` 스위치 끔 | 일반 대화. 이전 대화 맥락 포함 정책 유지 |
| 첨부 있음 | `사용 자료: 첨부 N개` 상태 | 해당 질문의 지식 검색은 사용하지 않음을 짧은 설명/도움말로 제공 |
| 마지막 첨부 제거 | 저장된 지식 검색 선호에 맞춰 스위치 복귀 | 상태와 실제 요청 정책 일치 |

첨부가 있을 때 회색으로 꺼진 스위치에 “첨부 자료로 답변”을 붙이지 않는다. 동일 자리에서 상태 표현으로 전환하고, 제거해야 지식 검색 설정을 다시 조작할 수 있음을 설명한다. 이 표현 전환으로 `state.ragEnabled`를 변경하지 않는다.

모델·첨부·전송/중지는 기본 작성과 확대 작성에서 모두 찾을 수 있게 유지한다. 좁은 창에서는 컨트롤을 두 행으로 정렬하되 전송 버튼을 화면 아래로 밀어내지 않는다. 이미 제공하는 고급 설정은 유지하고, 안내를 줄이기 위해 기능 자체를 숨기거나 삭제하지 않는다.

### 6.4 확대 작성

- 입력 컨트롤에 `확대 작성` 버튼을 추가한다. 활성 상태에서는 같은 위치의 `접기`로 복귀한다.
- 확대 모드는 Chat 작업 영역 대부분을 편집에 사용한다. 전역 탐색과 Chat의 현재 대화 맥락을 유지하며, 입력 하단에는 자료 상태·모델·전송/중지를 고정한다.
- **기존 textarea DOM을 그대로 사용**하고 부모 레이아웃 클래스로 배치를 바꾼다. 두 개의 textarea를 동기화하거나 모드 전환마다 다시 마운트하지 않는다. 선택 범위·IME·native undo/redo·붙여넣기 동작을 보존한다.
- 배경의 답변 DOM과 스크롤 상태는 유지한다. 화면에서 가린 답변의 링크·버튼은 탭 순서에서 제외하고, 접었을 때 원래 스크롤로 돌아온다.
- 확대는 편집 모드이므로 저장 모달처럼 전체 앱의 포커스를 가두지 않는다. 숨긴 답변을 제외한 실제 표시 컨트롤만 자연스러운 탭 순서를 갖게 한다.
- 모드 전환 시 입력 내용과 커서 위치를 유지한다. 대화 이동 시에는 일반 작성으로 시작하고 저장한 선택 범위를 복원한다. 대화 간 native undo 기록까지 보존한다고 약속하지 않는다.
- 전송 시 제출 내용만 분리하고 일반 작성으로 돌아와 응답을 표시한다. 생성 중인 다음 질문을 다시 확대 작성할 수 있다.
- 기존 Enter 전송·Shift+Enter 줄바꿈을 유지하고 안내한다. IME 조합 중 Enter 또는 keyCode 229는 전송하지 않는다. 조합 중 Escape도 확대 모드를 닫는 동작으로 처리하지 않는다.
- Escape는 열린 저장 모달 → 첨부/설정 등 최상위 패널 → 확대 작성 → 기존 대화 서랍 순으로 한 단계만 처리한다. 처리한 이벤트를 아래 레이어에 중복 전달하지 않는다.

## 7. 답변의 Wiki 저장 검토 — U2·U6

### 7.1 배치와 입력 모델

현재의 공용 `.knowledge-modal-card` 규칙이 Chat 저장창의 3행 배치를 덮어쓰는 문제를 Chat 범위에서 해결한다.

```css
.knowledge-modal-card.chat-wiki-draft-card {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  max-height: calc(100dvh - 32px);
  overflow: hidden;
}

.chat-wiki-draft-body {
  min-height: 0;
  overflow-y: auto;
}

.chat-wiki-draft-actions {
  min-height: 40px;
  flex-shrink: 0;
}
```

최대 폭은 우선 기존 920px를 유지하며 좌우 최소 16px를 확보한다. 푸터는 콘텐츠 높이를 확보하고 본문만 스크롤한다. 좁은 화면에서는 필드를 한 열로 만들고 버튼을 필요한 만큼 줄바꿈한다. 푸터를 절대 위치로 본문 위에 덮지 않는다.

편집 상태는 하나의 `chatWikiDraft`에 제목·경로·요약·관리 방식·본문·선택 출처 키를 보관한다. 입력 이벤트가 이 상태를 갱신하고, 미리보기와 저장 payload가 같은 상태를 읽는다. 미리보기 전환을 위해 폼 전체를 다시 생성하지 않는다.

### 7.2 검토와 편집

- 본문 영역에 `미리보기`와 `Markdown` 탭을 제공하고 최초에는 미리보기를 표시한다. 제목·Wiki Path·관리 방식·출처는 두 모드에서 계속 편집 가능하다.
- 미리보기는 기존 `ChatMarkdownViewer.renderMarkdown()`을 사용한다. Markdown 원문을 HTML 문자열로 직접 삽입하지 않는다.
- 원문을 편집하고 미리보기로 돌아오면 최신 내용이 표시된다. Markdown 탭의 커서·스크롤을 보존한다. 닫을 때 `unmountMarkdown()` 등 정리 API를 호출한다.
- 출처 선택은 안정적인 source key로 보관한다. 리스트 재렌더 후 숫자 index가 다른 출처를 가리키지 않게 한다.
- 기존 본문 생성·인용·`sourceLinks`·`citationSources`·관리 방식 저장 의미를 유지한다. 출처 체크 변경은 연결 메타데이터를 바꾸며 본문 문구를 자동 삭제하지 않는다는 점을 짧게 설명한다.
- 제목·경로·본문 필수 검증과 저장 실패는 **모달 내부**에 표시한다. 뒤에 가려진 Chat 입력 영역의 알림만 갱신하지 않는다. 첫 오류 필드 또는 오류 요약으로 포커스를 옮긴다.
- 저장 중 중복 클릭을 막는다. `split_required`와 기존 경로/저장 오류는 편집 내용을 유지한 채 표시하고 재시도를 허용한다. 새 IPC나 자동 저장을 추가하지 않는다.

### 7.3 포커스와 비동기 수명

- 진입 시 호출 버튼의 DOM 참조와 메시지 키를 closure에 보관한다. 요소 참조는 renderer state 기본값에 넣지 않는다.
- 모달에 이름을 부여하고 Tab/Shift+Tab이 표시된 모달 컨트롤 안에서 순환하게 한다. 배경의 기존 `inert` 상태를 저장한 후 적용하고, 닫을 때 원래 상태를 복원한다.
- 닫기·취소·Escape에서는 호출 버튼이 연결되어 있으면 `preventScroll`로 복귀한다. 재렌더로 사라졌으면 메시지 키로 버튼을 다시 찾고, 마지막 대안으로 현재 Chat 입력창에 복귀한다.
- 저장 성공 후 기존 동작이 Knowledge로 이동한다면 그 목적지 포커스를 존중한다. 화면 이동 뒤 Chat 입력창으로 다시 빼앗아 오지 않는다.
- 출처 문서 조회 중 닫기·다른 답변 열기·화면 이동이 발생할 수 있다. 모달 세대 토큰을 두고 오래된 `buildChatWikiDraft()` 결과가 나중에 창을 다시 열지 못하게 한다.
- 저장 요청이 시작된 후 창을 닫더라도 이미 보낸 저장 요청의 취소를 의미하지 않는다. 늦은 성공·실패 콜백은 다른 답변의 새 저장창을 닫거나 초기화하지 않도록 모달 ID와 요청 ID를 검사한다.
- 이벤트 리스너·키보드 처리·미리보기 root·관찰자를 닫기에서 해제한다. 열기·닫기 10회 후 이벤트가 중복 실행되지 않아야 한다.

## 8. 구현 작업 순서

각 작업은 해당 파일 변경과 검증을 함께 끝낸다. 아래 커밋명은 구현 시 사용할 권장 단위이며, 이 계획 작성으로 커밋·푸시·릴리즈를 실행하지 않는다.

| 단계 | 의존 | 변경 범위 | 완료 산출물·권장 커밋 |
| --- | --- | --- | --- |
| T0 | 없음 | fixture·검증 준비 | 재현 가능한 상태와 실패 관찰 기준 |
| T1 | T0 | 대화별 작성 서비스와 모든 진입 경로 | `fix(chat): preserve drafts and attachments per thread` |
| T2 | T0 | 저장 모달 배치·포커스·오류 표시 | `fix(chat): keep wiki review actions visible and restore focus` |
| T3 | T0 | 코드 강조 선택자·테마 | `fix(chat): restore readable syntax highlighting` |
| T4 | T1, T3 | 본문·입력 정렬, 넓은 결과, 메시지 간격 | `refactor(chat): unify reading and composer layout` |
| T5 | T1, T4 | 첨부·상태 안내·높이 예산·확대 작성 | `feat(chat): add expanded writing and compact attachments` |
| T6 | T3, T4 | 코드 상단 도구·줄바꿈·넓게 보기 | `feat(chat): improve code block reading controls` |
| T7 | T2, T4 | 저장 원문·미리보기·저장 상태 통합 | `feat(chat): preview wiki drafts before saving` |
| T8 | T1~T7 | 통합 회귀·사용자 안내·시각 증거 | `docs(chat): document usability behavior and verification` |

### T0. 기준 fixture와 검증 구조 준비

- [x] 긴 한글 답변, 짧은 질문, 목록, 넓은 표, 긴 코드의 재사용 fixture를 추가하고 기존 인용·출처, Mermaid/UML, HTML fixture를 함께 사용한다.
- [x] 초안 A/B, 메시지 없는 새 대화, 327자·16줄 작성문, 파일명과 텍스트 첨부 4개, 텍스트·이미지 혼합 첨부를 준비한다. 민감한 사용자 파일은 사용하지 않는다.
- [x] `scripts/cdp-smoke-utils.ts`의 격리 프로필·임시 데이터·임의 포트·로컬 mock upstream을 재사용한다. 새 테스트에서 실행 중인 사용자 앱의 DB나 provider에 접속하지 않는다.
- [x] 아래 신규 스모크를 목적별로 추가할 구조를 정하고, 기준 결함을 관찰하는 assertion을 먼저 작성한다. UI 수정 뒤 통과값을 얻기 위해 assertion을 임의 완화하지 않는다.

### T1. 초안 상태와 전환을 먼저 일관되게 만들기

- [x] `composer-state.ts`와 state 기본값을 추가하고 순수 상태 전환 검증을 작성한다.
- [x] events/view/controller/messages-view/smoke-hook의 모든 `chatDraft`·`chatAttachments` 직접 접근을 옮긴다.
- [x] `index.ts`에 의존성을 연결하고 Knowledge의 전달 경로를 `app.ts`의 callback port로 연결한다. feature 생성 중 실제 Chat 동작을 호출하지 않는다.
- [x] 대화 목록의 draft-only 항목, 새로고침 병합, 선택 범위·읽기 위치 복원, 비동기 세대 토큰을 구현한다.
- [x] 요청 스냅샷과 다음 초안을 분리하고 성공·중지·실패·늦은 이력 응답으로 초안이 덮이지 않는지 검증한다.
- [x] `renderer-state-defaults.ts`와 `smoke-renderer-state.ts`의 정확한 기본값·속성 수 검사를 함께 갱신한다. 기존 fixture가 누락한 Knowledge 8개 항목을 함께 복구하여 정확히 245개를 검사한다. 속성 수 검사를 삭제하지 않는다.
- [x] feature exports와 mock ports를 검사하는 `smoke-renderer-chat.ts`, Knowledge·app 구성 관련 스모크를 새 계약에 맞게 갱신한다.

### T2. 저장창의 사용 불가능한 상태부터 해결

- [x] Chat 모달의 최종 grid 계산값을 `auto minmax(0,1fr) auto`로 고정하고 본문에만 스크롤을 둔다.
- [x] 키보드 순환, 배경 inert 복원, 호출 버튼 복귀, 오래된 열기·저장 콜백 차단을 구현한다.
- [x] 필수값·저장 오류를 모달 내부에 표시하고 입력 내용을 유지한다.
- [x] 1280×720, 1440×900, 1920×1080 및 좁은 화면에서 footer의 실제 버튼 영역과 글자가 전부 보이는지 검증한다.

### T3. 코드 강조 복구

- [x] 구문 강조 선택자 누락을 수정하고 두 테마의 의미별 색상을 확인한다.
- [x] 토큰 class 존재에 더해 `getComputedStyle()`의 색상과 배경 대비를 검증한다.
- [x] 공유 스타일 변화가 Agentic·Knowledge의 코드 가독성을 악화시키지 않는지 확인한다.

### T4. 읽기 규칙과 스타일 소유권 정리

- [x] Chat 전용 토큰과 `applyResponsiveLayout()`의 폭 계산을 연결한다.
- [x] 메시지 외곽, 일반 읽기 열, 넓은 결과 행을 구분하고 입력 텍스트와 정렬한다.
- [x] 짧은 사용자 메시지의 padding·메타데이터 간격을 조정하고 긴 질문·첨부 메시지에는 높이를 강제하지 않는다.
- [x] 기존 코드·표 폭 스모크의 변경된 계약을 명시적으로 갱신하고 페이지 overflow 검사는 유지한다.
- [x] 대화 서랍이 열려도 중심 canvas 폭을 불필요하게 줄이지 않는 기존 검사를 유지한다. canvas 폭과 문단 폭을 혼동하지 않는다.

### T5. 결과를 보며 작성할 공간 확보

- [x] 상태 기반 첨부 행과 전체 첨부 패널을 구현하고 항목별 갱신·포커스를 적용한다.
- [x] 성공 배너 제거, 오류 요약/상세, 실제 자료 상태 표시를 연결한다.
- [x] 첨부·오류·컨트롤 실측을 포함하는 입력 높이 예산을 구현한다.
- [x] 같은 textarea의 확대/접기를 구현하고 IME·Enter·Escape·undo/redo를 확인한다.
- [x] 장문+첨부 4개+오류의 조합에서 답변 최소 높이와 전송 버튼 노출을 확인한다. 빈 입력만 검사하고 완료하지 않는다.

### T6. 긴 코드의 조작 개선

- [x] 기존 언어 도구줄로 복사와 HTML 미리보기를 옮기고 중복 footer를 정리한다.
- [x] 코드별 줄바꿈·넓게 보기 상태를 구현하고 원문/복사 문자열을 변경하지 않는다.
- [x] 스트리밍 중 상태 유지, 창 크기 변경, 중첩 목록 안 코드, Mermaid/UML 분기를 확인한다.

### T7. 저장 미리보기와 편집 연결

- [x] 저장 모델에 폼 입력·선택 출처를 연결하고 원문과 미리보기가 같은 최신 값을 사용하게 한다.
- [x] 미리보기/Markdown 전환, 안전한 Markdown 렌더링, 닫기 정리를 구현한다.
- [x] 편집→미리보기→저장 payload 일치, 저장 실패→수정→재시도, `split_required`를 격리 데이터로 검증한다.
- [x] 저장 성공 이후 기존 Knowledge 갱신·이동과 포커스 흐름을 확인한다.

### T8. 통합 검증과 사용 안내

- [x] 아래 필수 조합을 실행하고 기준 이미지와 같은 내용의 전후 화면을 남긴다.
- [ ] 실제 Windows 한글 IME를 수동 확인한다. Chromium preedit, Enter/Escape, 키보드와 Undo 자동 검사는 통과했다. 합성 keydown 통과를 실제 IME 검증으로 기록하지 않는다.
- [x] `manual.md`에 세션 초안 보존 범위, 첨부 자료 정책, 확대 작성, 코드 도구, 저장 미리보기를 반영한다.
- [x] `docs/design/chat-usability/verification.md`에 환경·커밋·명령·결과·측정값·제한을 작성하고 실제 화면을 연결한다.
- [x] 구현 후 새로 드러난 결함을 해결하고 계획 대비 남은 범위가 있으면 명시한다. 스크린샷만으로 전송·저장 동작을 검증했다고 기록하지 않는다.

## 9. 검증 계획

### 9.1 신규 스모크와 기존 검사 갱신

| 스크립트 | 책임 |
| --- | --- |
| `scripts/smoke-chat-drafts.ts` **신규** | 대화별 상태 격리, 제출 revision, draft-only 병합, stale 작업 무시, 상태 인스턴스 독립성 |
| `scripts/smoke-chat-usability-ui.ts` **신규** | 실제 대화 이동·첨부·확대 작성·조합 레이아웃·코드 도구·키보드의 통합 동작 |
| `scripts/smoke-chat-wiki-draft-ui.ts` **신규** | 저장창 bbox·포커스·원문/미리보기·저장 payload·실패 복구·비동기 수명 |
| `scripts/smoke-renderer-state.ts`, `scripts/smoke-renderer-chat.ts` | 기본값과 새 내부/외부 ports의 계약 |
| `scripts/smoke-renderer-knowledge.ts` 및 관련 Knowledge UI 검사 | 질문 전달 수락/거절과 기존 Agentic 전달 분기 |
| `scripts/smoke-chat-focus-canvas.ts` | 기존 서랍·검색·출처·고급 설정·반응형 계약 유지 |
| `scripts/smoke-chat-markdown-width.ts` | 읽기 열/넓은 블록의 새 폭 계약과 내부 overflow |
| `scripts/smoke-chat-attachment-paste-ui.ts` | 붙여넣기, 자료 정책, mock provider 전송, 다음 초안·조합 입력 방어 |

신규 테스트는 비정상 종료 코드와 `SMOKE FAIL:` 메시지를 따른다. `package.json`에 `smoke:chat-drafts`, `smoke:chat-usability-ui`, `smoke:chat-wiki-draft-ui`를 등록하고 `scripts/smoke-all.ts`의 명시적인 suite 목록에도 추가한다. 순수 상태 검사는 `build:node`, UI 검사는 최신 렌더러 빌드가 필요하다.

`tsconfig.json`은 `renderer/**/*.ts`·`tsx`를 Node 빌드에서 제외한다. 따라서 `build:node` 통과만으로 렌더러 변경을 검증했다고 판단하지 않는다. 실제 renderer 번들 빌드와 해당 UI 스모크를 함께 수행한다.

### 9.2 필수 행동과 수치

| 테스트 ID | 시나리오 | 통과 기준 | 요구사항 |
| --- | --- | --- | --- |
| D01 | A/B 각각 서로 다른 글·첨부·선택 범위로 왕복 | 텍스트·파일 ID·선택 범위 정확히 복원, 같은 크기에서 입력/답변 스크롤 오차 2px 이내 | U1 |
| D02 | 초안 작성→새 대화→이력 갱신→원래 초안 선택 | 초안만 있는 대화 접근 가능, 서버 이력 중복 없음, 역순으로 완료된 갱신이 최신 선택을 덮지 않음 | U1 |
| D03 | 예시 질문·Knowledge 전달, 빈/작성 중/처리 중 각각 | 작성문 무단 교체 없음, 수락한 전달만 원래 검색문을 비움, 첨부 유실 없음 | U1 |
| D04 | 전송 직후 다음 질문 입력→성공/오류/중지 | 다음 질문·커서 유지, 요청 payload는 제출 당시 값, 늦은 요청 안내가 다른 작업에 섞이지 않음 | U1 |
| D05 | 지연된 첨부 처리, 일부 성공·실패, 마지막 파일 제거 | 처리 중 이동 차단, 원래 초안에만 추가, 실패 안내 유지, 원래 RAG 선호 복귀 | U1·U5 |
| R01 | 긴 한글 문단·짧은 질문, 기준 데스크톱 3크기 | 본문 최대 폭 960px, 기본 16px, 실제 입력 글자와 시작축 차이 2px 이내, 한 줄 질문 80px 이하 | U4 |
| R02 | 넓은 표·긴 코드·중첩 목록, 기본/넓게 보기 | 블록이 Chat 컨테이너 안에 있고 자체 가로 스크롤. 문서 전체 가로 넘침 1px 이내 | U3·U4 |
| R03 | 구문 강조, 두 테마 | keyword/string/comment 등 적어도 세 의미 군의 표시 색 구별, 주요 코드 글자의 배경 대비 목표 4.5:1 이상 | U3 |
| R04 | 긴 코드 상단에서 복사·줄바꿈·넓게 보기 | 복사 API로 전달되는 원문 정확히 일치, 표시 설정이 다른 블록·새 답변에 섞이지 않음 | U3 |
| C01 | 1280×720, 327자 16줄+첨부 4개+오류 요약 | 답변 영역 280px 이상, 첨부 행 48px 이하, 전송·모델·자료 상태 전부 접근 가능 | U5 |
| C02 | 390×844에서 같은 조합 | 답변 영역 240px 이상, 컨트롤 잘림·페이지 가로 넘침 없음 | U5 |
| C03 | 확대↔접기·전송·다음 질문, 실제 IME | textarea 동일성, 내용·선택·undo 유지, 조합 Enter 미전송, 조합 Escape 미접힘 | U5 |
| C04 | 입력 중 출처 탭·다른 화면 왕복 | 초안·첨부·커서·읽기 위치 유지, 숨긴 컨트롤에 포커스가 들어가지 않음 | U1·U5 |
| S01 | 저장 검토의 기준 3크기·좁은 창·125/150% 배율 | 푸터와 버튼 hit area가 모달·viewport 안에 포함, 본문 마지막 필드까지 스크롤 접근 | U2 |
| S02 | 키보드 진입·Tab·Shift+Tab·Escape, 반복 10회 | 포커스 순환/복귀, 배경 inert 복원, 핸들러 중복·잔여 modal/root 없음 | U2 |
| S03 | 원문 수정→미리보기→저장, 오류/분할 필요/재시도 | 미리보기와 payload가 최신 원문·선택 출처를 반영, 오류가 모달 안에 보이고 편집 내용 유지 | U6 |
| S04 | 저장창 조회/저장 지연 중 닫기·다른 답변 열기 | 오래된 작업이 새 창을 열거나 닫지 않음, 중복 저장 요청 없음 | U2·U6 |
| X01 | 대화 검색·출처·모델·일반 대화·RAG·첨부 전송 | 기존 기능 스모크 통과, source count와 실제 사용 자료 일치 | U1~U6 |
| X02 | Markdown/HTML/Mermaid/UML, Agentic·Knowledge | 정화·sandbox·복사·내보내기 유지, Chat의 새 폭/작성 규칙이 다른 화면에 전파되지 않음 | U3·U4·U6 |
| X03 | 8KiB/128KiB 입력, 긴 이력, 여러 대화의 첨부 | 입력 누락·커서 점프·중복 파일 저장·관찰자 루프 없음. 같은 fixture의 지연/메모리 전후 측정 기록 | U1·U5 |

D01의 스크롤 수치 비교는 동일 콘텐츠와 창 크기에서 수행한다. 창 크기가 바뀌거나 줄바꿈을 전환한 경우 동일 픽셀 복원을 강요하지 않고 읽던 메시지의 위치와 하단 고정 의도를 보존한다. 대비 수치는 이 계획의 검증 목표이며 전체 접근성 적합성 인증을 의미하지 않는다.

### 9.3 실행 환경과 조합

- 시각 비교 기본: 1280×720, 1440×900, 1920×1080 × 밝은/어두운 테마. 긴 답변, 장문 작성, 첨부, 저장 검토를 각각 확인한다.
- 좁은 레이아웃 회귀: 기존 1586×992, 1180×900, 1024×900, 760×900, 390×844 검사를 유지한다. 조합 상태의 집중 검사는 1280×720과 390×844에서 수행한다.
- 배율: 1440×900과 1280×720에서 125%, 150%를 확인한다. 이 경우 고정 읽기 높이보다 폼·전송·저장 버튼의 접근성과 페이지 넘침 여부를 검사한다.
- 입력: 실제 키보드/붙여넣기 경로를 사용하고, 합성 상태 주입은 대화 fixture 초기화에 한정한다. 검증하려는 클릭·입력·전환을 state 직접 변경으로 대체하지 않는다.
- provider: 스트리밍 chunk 지연, 오류, 중지, 느린 이력 응답을 로컬 mock으로 재현한다. 모델 품질 평가나 실제 유료 요청을 필수 조건으로 만들지 않는다.
- 저장: 임시 데이터 환경에만 실제 저장하고 생성 문서의 본문·경로·출처 메타데이터를 확인한다. 사용자 Wiki는 변경하지 않는다.
- 스크린샷: 같은 예시 데이터와 배율로 전후 비교한다. 필수 측정값은 JSON으로 남기고 이미지도 직접 열어 코드 색·버튼 글자·줄바꿈을 확인한다.

### 9.4 구현 시 실행 명령

저장소 루트에서 단계별 관련 검사를 실행한다. 의존성이 준비되어 있다는 전제이며, 첫 빌드 환경에서는 `npm.cmd run build`로 전체 산출물을 준비한다. TSX를 수정한 단계는 저장소 지침대로 아래 뷰어 빌드를 수행한다.

```powershell
npm.cmd run build:chat-viewer
node build/scripts/smoke-renderer-state.js
node build/scripts/smoke-renderer-chat.js
node build/scripts/smoke-renderer-knowledge.js
node build/scripts/smoke-renderer-architecture.js
node build/scripts/smoke-renderer-source-index.js
```

위 한 번의 최신 빌드 뒤 현재 존재하는 동작 검사를 단계의 영향 범위에 맞춰 실행한다.

```powershell
node build/scripts/run-electron-node.js build/scripts/smoke-chat-request-policy.js
node build/scripts/smoke-chat-model-sync.js
node build/scripts/smoke-chat-focus-canvas.js
node build/scripts/smoke-chat-markdown-width.js
node build/scripts/smoke-chat-text-attachments.js
node build/scripts/smoke-chat-attachment-paste-ui.js
node build/scripts/smoke-conversation-find.js
node build/scripts/smoke-long-prompt-rendering.js
node build/scripts/smoke-html-preview.js
node build/scripts/smoke-markdown-security.js
node build/scripts/smoke-agentic-rendering.js
node build/scripts/smoke-knowledge-library-reader-ui.js
```

신규 세 스크립트는 T1~T7에서 추가·빌드한 뒤 실행한다. 현재 버전에 이미 있는 명령으로 취급하지 않는다.

```powershell
node build/scripts/smoke-chat-drafts.js
node build/scripts/smoke-chat-usability-ui.js
node build/scripts/smoke-chat-wiki-draft-ui.js
git diff --check
```

IPC나 보안 시작 경로를 실제로 변경하게 되면 `smoke-ipc-contract.js`, `smoke-electron-security.js`를 추가한다. 전체 `npm.cmd run smoke:all`은 전체 회귀가 필요한 통합 시점에 수행하며, 외부 서비스 의존 실패와 코드 실패를 구분하여 기록한다. 관련 검사가 통과한 뒤 동일 검사를 이유 없이 반복하지 않는다.

현재 `smoke:workspace-ui`는 이미 열린 디버거 포트 9222를 전제로 하므로 이번 계획의 무조건 실행 명령에 넣지 않는다. 신규 UI 검사는 자체적으로 격리 Electron을 실행하고 종료해야 한다.

## 10. 위험과 대응

| 위험 | 대응·확인 |
| --- | --- |
| 단일 초안을 map으로 옮기며 숨은 쓰기 경로 누락 | Chat뿐 아니라 Knowledge 전달·예시 질문·smoke-hook·fixture를 전수 검색하고 T1에서 함께 이전 |
| 첨부와 오래된 비동기 콜백이 다른 초안에 반영 | 대화·작업·revision 식별자, 지연/역순 mock, 제출 후 다음 초안 보호 |
| 서버 이력에 없는 초안이 목록에서 사라짐 | draft-only 목록 합성, 서버 이력과 별도 수명, 새 대화·갱신 UI 검사 |
| 세션 초안이 많아질 때 첨부 메모리 증가 | 불변 문자열 참조 재사용, 빈 항목 정리, 명시적 비우기에서 참조 해제, 불필요한 복제·재저장 검사 |
| JS 반응형 계산과 CSS override 충돌 | 계산값 단일 소유권, 실제 inline/computed 값 검사, 세 폭과 두 테마 검증 |
| 본문 폭 제한이 표·코드·도식을 손상 | 넓은 행과 읽기 열 분리, nested block 및 overflow 검사 |
| 확대 작성이 IME·선택·undo를 초기화 | 같은 textarea 유지, 조합 중 값 재대입 금지, 실제 IME 수동 검사 |
| 저장 미리보기 전환으로 수정/출처 누락 | 단일 draft 모델과 안정적인 source key, payload 대조 |
| 공유 Markdown 변경이 다른 화면에 파급 | Chat 문맥을 명시하고 Agentic·Knowledge 회귀 확인 |

각 작업 단위가 독립적으로 되돌릴 수 있도록 새 데이터 계약과 사용하는 코드를 같은 커밋에 둔다. T1 이전으로 되돌리는 경우 이를 사용하는 T4/T5 등 의존 변경도 함께 검토해야 한다. 여러 기능을 동시에 끄는 임시 feature flag나 중복 초안 저장소는 도입하지 않는다. 세션 데이터만 추가하므로 이번 계획에는 영구 DB 마이그레이션과 역마이그레이션이 없다.

## 11. 최종 완료 조건

- [ ] U1~U6 구현과 관련 자동 검증을 완료했다. 실제 Windows IME 수동 검사, 이전 버전과 장시간 성능 비교, 기존 구조 검사 실패 해소는 검증 기록의 잔여 항목이다.
- [x] 대화·새 대화·출처·Knowledge 전달 경로에서 작성 내용이 보존되고, 전송 중 다음 질문도 유지된다.
- [x] 세 기준 화면에서 문단·입력 정렬과 코드 강조가 확인되고 넓은 결과물의 사용성을 유지한다.
- [x] 1280×720에서 장문+첨부+오류가 함께 있어도 답변 참고 공간과 전송 조작을 확보한다.
- [ ] 확대 작성과 저장 검토의 키보드·Chromium 조합·포커스 검사는 통과했다. 실제 Windows IME 수동 검사는 남아 있다.
- [x] 저장 버튼 잘림이 없고, 미리보기·Markdown·실제 저장 결과가 일치한다.
- [x] 기존 모델·자료 정책·검색·출처·HTML/Mermaid/UML·Agentic/Knowledge 회귀 검사를 통과했다.
- [x] 변경된 동작의 사용자 안내, 전후 화면, 실행 명령·결과·미검증 제한이 기록되어 있다.
- [x] 코드와 문서 diff에 불필요한 생성물·사용자 데이터·키가 없고 `git diff --check`가 통과했다.

체크 상태는 실제 구현·실행 증거를 기준으로 갱신했다. 자동 검사와 수동 확인의 범위, 계획 대비 구현 결정은 검증 기록을 기준으로 읽는다.
