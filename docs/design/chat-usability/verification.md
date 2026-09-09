# Chat 사용성 개선 구현·검증 기록

- 날짜: 2026-09-08
- 제품: PersonalArchive 0.6.39, 기준 커밋 `7c0b6e2`에 대한 작업 트리 변경
- 계획: [Chat UI 사용성 개선 상세 구현 계획](../../superpowers/plans/2026-09-08-chat-usability-implementation-plan.md)
- 결과: U1~U6 구현. 렌더러 빌드와 관련 스모크 19개 통과. 기존 구조 검사 1개는 이전 코드에도 있는 중복 선언 판정으로 실패했다. 실제 Windows IME 수동 확인은 남아 있다.

## 1. 적용한 동작

| 영역 | 구현 결과 |
| --- | --- |
| 대화별 초안 | 텍스트·첨부·선택 범위·입력 스크롤·답변 위치·출처 탭을 대화 ID로 관리한다. 초안만 있는 대화도 목록과 검색에서 찾을 수 있다. |
| 전송과 이동 | 전송 스냅샷을 다음 초안에서 분리한다. 성공·오류·중지는 다음 질문을 지우지 않는다. 초기 이력 조회와 역순 조회가 진행 중인 작성·첨부를 덮지 않는다. |
| 외부 질문 진입 | 예시 질문은 선택 위치에 삽입한다. Knowledge 전달은 기존 초안을 보존하며, 전달할 수 없으면 원래 질문과 안내를 남긴다. |
| 읽기 | 본문 16px / 행간 1.72, 최대 읽기 폭 958px. 입력 내부 텍스트와 정렬한다. 760px 미만에서는 15px과 좁은 여백을 사용한다. 표·도식은 더 넓게 표시하고 짧은 질문의 여백은 줄였다. |
| 작성 | 첨부 행은 44px이며 전체 목록에서 파일을 제거한다. 안내는 한 줄 요약과 상세로 나뉜다. 입력 최대 높이는 실제 첨부·안내·컨트롤·하단 여백을 포함해 계산한다. |
| 확대 작성 | 동일한 textarea를 확대한다. 선택 범위·Undo와 조합 입력을 유지하고 접기/Escape로 복귀한다. |
| 코드 | 누락된 CSS 선택자 쉼표를 수정했다. 테마별 색상과 상단 복사·줄바꿈·넓게 보기를 제공한다. 메시지·본문 구간·블록 위치로 표시 상태를 구분한다. |
| Wiki 저장 | 헤더·스크롤 본문·푸터의 세 행으로 구성했다. 최신 폼과 출처 선택을 하나의 모델로 관리하고 미리보기/Markdown을 전환한다. 오류·분할 필요 응답에서도 편집 내용을 유지한다. |
| 저장창 수명 | 포커스 순환과 호출 버튼 복귀, 배경 inert 복구, 중복 저장 차단, 늦은 조회·저장 결과 차단, 화면 이동 시 정리를 적용했다. |

초안은 앱 실행 세션의 메모리에만 보관한다. 재시작 복원이나 DB/IPC 마이그레이션은 추가하지 않았다. 기존 모델·검색 정책과 Electron 보안 설정은 유지했다.

## 2. 측정 결과

기준 평가에 사용한 동일한 답변 fixture와 작성문으로 전후 화면을 다시 캡처했다. 아래 기준 비교와 별도로 신규 통합 fixture는 첨부 4개·오류·표·코드·전송을 함께 검증한다.

| 조건 | 이전 관찰 | 구현 후 실측 |
| --- | --- | --- |
| 1440×900 본문 | 14px, 폭 1,102px, 입력 시작축 차이 61px | 16px, 폭 958px, 시작축 차이 0px |
| 1920×1080 본문 | 14px, 폭 약 1,254px | 16px, 폭 958px, 입력 시작축 차이 0px |
| 1280×720, 동일 327자·16줄+동일 텍스트 첨부 1개 | 답변 영역 136px, 첨부 영역 72px | 답변 영역 약 284px, 첨부 행 44px |
| 1280×720, 신규 327자·16줄+첨부 4개+오류 요약 | 계획 목표: 답변 280px 이상 | 약 284px, 입력 122px, 첨부 행 44px |
| 390×844, 같은 조합 | 계획 목표: 답변 240px 이상 | 약 244px, 입력 139px, 첨부 행 44px |
| 한 줄 질문 | 전체 높이 약 119px | 80px 이하 검사 통과 |
| 코드 토큰 대비 | 주요 토큰이 같은 색으로 표시됨 | 검사한 keyword/string/comment/number의 최소 대비: 어두운 테마 8.55:1, 밝은 테마 5.74:1 |
| 1280×720, Wiki 저장 검토 | 하단 버튼 잘림 | 저장 버튼 하단 y=685, 화면 내부 |
| 1280×720, Electron 배율 150% | 미검증 | 실제 CSS viewport 853×480, 본문 약 192px, 저장 버튼 하단 약 445px |

각 데스크톱 기준 크기와 두 테마에서 실제 문단·입력 정렬, 페이지 가로 넘침, 코드 색상 계산값을 검사했다. 넓은 표와 코드의 가로 스크롤은 블록 내부에 유지된다.

### 동일 fixture의 읽기 비교

이전 1440×900:

![기준 평가의 읽기 화면](assets/before-reading-1440.png)

구현 후 1440×900:

![같은 답변을 표시한 구현 후 화면](assets/after-reading-1440.png)

같은 장문·첨부를 입력한 1280×720:

![답변을 참고할 공간을 확보한 작성 화면](assets/after-writing-1280.png)

### 구현 후 주요 상태

![밝은 테마의 읽기 화면](assets/reading-light.png)

![390px 창에서 장문과 첨부 4개 작성](assets/writing-narrow.png)

![동일 textarea의 확대 작성](assets/expanded-writing.png)

![코드 상단 조작과 구문 강조](assets/code-tools.png)

![고정 푸터와 렌더링된 저장 미리보기](assets/wiki-preview.png)

![저장할 Markdown 편집](assets/wiki-markdown.png)

![Electron 150% 배율에서의 저장 검토](assets/wiki-zoom-150.png)

## 3. 실행한 검증

Windows의 프로젝트 Electron을 임시 데이터 디렉터리와 임의 디버깅 포트로 실행했다. Chat 전송은 로컬 HTTP mock provider를 사용했다. Wiki 저장은 격리된 SQLite에 실제로 실행하고 다시 읽었다. 사용자 데이터나 유료 upstream은 사용하지 않았다.

`npm.cmd run build:chat-viewer`로 Node TypeScript와 실제 렌더러 번들을 모두 빌드했다. 아래 스크립트는 빌드 후 `node build/scripts/<이름>.js`로 실행했다. request-policy만 저장소 지침에 따라 `node build/scripts/run-electron-node.js build/scripts/smoke-chat-request-policy.js`로 실행했다.

| 스모크 | 결과·확인 범위 |
| --- | --- |
| `smoke-chat-drafts` | 통과 — 초안 격리, 선택, 첨부 세대, 불변 제출, 초안 목록, 시작 중 첨부 보호, 역순 이력 응답 |
| `smoke-chat-usability-ui` | 통과 — 두 테마·기준 3크기, 390px 조합, 코드 복사/표시·스트리밍 중 상태 유지·중첩 코드, 대화·화면 왕복, Knowledge 수락/거절, 일부 첨부 실패·제거, 예시 삽입, 요청 성공/실패/중지, 실제 장문 입력 |
| `smoke-chat-wiki-draft-ui` | 통과 — 두 테마·4크기, 실제 Electron 125/150% 배율, Tab/Shift+Tab/Escape, 수정/미리보기, 실제 저장과 재조회, 실패 재시도, 반복 열기/닫기 |
| `smoke-renderer-state` | 통과 — 상태 기본값 245개와 독립성 |
| `smoke-renderer-chat` | 통과 — 생성 부작용 없음, 외부/내부 API, 이벤트 등록, 이력 조정 |
| `smoke-renderer-knowledge` | 통과 — Knowledge feature 계약 |
| `smoke-renderer-source-index` | 통과 — 소스 색인 |
| `smoke-chat-request-policy` | 통과 — 세 자료 모드, IPC 준비와 실제 provider 요청 |
| `smoke-chat-model-sync` | 통과 — 모델 변경 동기화 |
| `smoke-chat-focus-canvas` | 통과 — 서랍, 검색, 출처, 고급 설정, 기존 5개 반응형 크기, 밝은 테마 전송 버튼 |
| `smoke-chat-markdown-width` | 통과 — 읽기 열/넓은 표, 코드 내부 가로 스크롤, CSS 계산값, 페이지 넘침 |
| `smoke-chat-text-attachments` | 통과 — 첨부 계약 |
| `smoke-chat-attachment-paste-ui` | 통과 — 이미지+텍스트 붙여넣기, 자료 정책, 실제 mock 요청, 전송 중 입력, Agentic 첨부 회귀 |
| `smoke-conversation-find` | 통과 — Chat/Agentic 찾기와 포커스 복귀 |
| `smoke-long-prompt-rendering` | 통과 — 긴 입력의 scrollHeight 측정 0회, 짧은 입력 1회와 기존 자동 높이 |
| `smoke-html-preview` | 통과 — HTML 브라우저 미리보기, 외부 이미지·팝업·탐색 차단 |
| `smoke-markdown-security` | 통과 — 기존 Markdown 정화·보안 계약 |
| `smoke-agentic-rendering` | 통과 — 공유 Markdown·stream/thinking·첨부·스크롤 회귀 |
| `smoke-knowledge-library-reader-ui` | 통과 — Knowledge 읽기 화면 계약 |
| `smoke-renderer-architecture` | 기존 실패 — `renderer_declaration_duplicate:esc:3` |

저장창의 지연·역순 완료와 `split_required`는 **동일한 모달 factory에 지연된 port를 주입한 실제 브라우저 DOM 검사**로 추가 검증했다. 실저장 검사는 본문, 제목, 관리 방식, 출처 해제를 확인했고, factory 검사는 raw revision/hash/citation 메타데이터와 중복 저장을 확인했다.

UI 입력은 CDP의 마우스·키보드·텍스트 입력을 사용했다. 한글 조합 검사는 Chromium `Input.imeSetComposition`으로 preedit 상태를 만들고 Enter/Escape와 실제 textarea Undo를 검증했다. 이는 물리 키보드와 Windows 한국어 입력기를 사람이 직접 조작한 검사와 구분한다.

현재 실행에서 ASCII 8KiB와 128KiB 입력의 내용 보존과 컨트롤 노출을 확인했다. 입력 후 두 프레임 시간과 강제 GC 전후 heap을 JSON에 남겼다. 이 수치는 현재 fixture의 진단값이며 이전 버전 대비 속도·메모리 개선율이나 장시간 메모리 누수 검증으로 해석하지 않는다.

재실행 진입점은 `npm.cmd run smoke:chat-drafts`, `smoke:chat-usability-ui`, `smoke:chat-wiki-draft-ui`이며 `smoke-all.ts`에도 세 검사를 등록했다. 원시 결과는 [통합 측정](assets/usability-measurements.json), [저장 검토 측정](assets/wiki-usability-measurements.json), [동일 fixture 측정](assets/same-fixture-measurements.json)에 보관했다. 전체 이미지와 실행 중 실패 진단은 로컬 `output/chat-usability-implementation/`에 있다.

## 4. 계획 대비 결정과 제한

- **상태 기본값:** 계획의 기존 234개 fixture는 실제 소스에 먼저 추가돼 있던 Knowledge 필드 8개를 누락했다. 누락된 값을 함께 맞추고 Chat의 두 필드를 다섯 필드로 바꿔 245개를 정확히 검사한다. 속성 수 검사를 완화하지 않았다.
- **구조 검사:** 기준 커밋의 `knowledge/asset-library.ts`, `knowledge/rich-import.ts`에도 로컬 `esc` 별칭이 있으며 `shared/format.ts`의 함수와 함께 전역 중복으로 판정된다. `git show HEAD:<경로>`로 기존 선언을 확인했다. 이 작업에서 해당 Knowledge 구현이나 구조 검사 규칙을 바꾸지는 않았다. 전체 `smoke:all` 통과를 주장하지 않는다.
- **모달 분리:** 계획의 messages-view 책임 중 저장창 수명·폼·포커스를 `renderer/features/chat/wiki-draft-modal.ts`로 분리했다. source 추출은 기존 messages-view에 남겨 계약을 유지하고 지연 완료를 독립적으로 검증했다.
- **fixture 구성:** 기존 HTML·Agentic/Mermaid/UML 검사와 신규 Chat fixture를 함께 사용했다. 모든 결과 형식을 하나의 거대 fixture로 합치지는 않았다.
- **수동 확인:** 실제 Windows IME, 스크린리더, 물리 터치 기기의 사용자 검증은 수행하지 않았다. Chromium 조합 입력 및 키보드 검사는 통과했다.
- **장기 측정:** 이전 버전과 같은 장시간 부하의 성능·메모리 비교는 수행하지 않았다. 8KiB/128KiB 입력과 여러 대화의 첨부를 보존한 현재 실행만 기록했다.

사용자 동작은 [매뉴얼](../../../manual.md)에 반영했다. 소스와 문서를 변경했으며 빌드 산출물·키·사용자 데이터는 변경 파일에 포함하지 않았다.
