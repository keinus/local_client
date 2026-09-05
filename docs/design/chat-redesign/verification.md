# 검증 기록

2026-09-05. 변경한 실제 렌더러를 IAB에서 먼저 확인하고, 저장소의 격리 Electron 스모크 테스트로 IPC·첨부·반응형을 검증했다. 외부 브라우저나 Playwright CLI로 전환하지 않았다.

## 기능 검증

| 검증 | 결과 |
| --- | --- |
| `npm run build` | 통과: TypeScript, 렌더러, 라이선스 번들 |
| `node build/scripts/smoke-renderer-chat.js` | 통과: 기능 경계, 요청, 이벤트, 출처 매핑, 인용 없는 진단 |
| `node build/scripts/run-electron-node.js build/scripts/smoke-chat-request-policy.js` | 통과: 자료 모드 3개, IPC 검색 건너뛰기, HTTP provider 2개 요청, 이력 4개 기록 |
| `node build/scripts/smoke-chat-focus-canvas.js` | 통과: 목록 서랍, Escape/포커스 복귀, 검색, 출처, 설정, 일반 대화와 지식 검색 전환 |
| `node build/scripts/smoke-chat-attachment-paste-ui.js` | 통과: 이미지+텍스트 첨부, 자료 범위 표시/검색 잠금, 실제 provider 전송, 스트리밍 중 입력 유지, 한글 조합 Enter, Agentic 회귀 |
| `node build/scripts/smoke-chat-model-sync.js` | 통과 |
| `node build/scripts/smoke-chat-text-attachments.js` | 통과 |
| `node build/scripts/smoke-ipc-contract.js` | 통과: trusted sender 경계, 165개 IPC |
| `node build/scripts/smoke-electron-security.js` | 통과 |
| `node build/scripts/smoke-markdown-security.js` | 통과 |
| `git diff --check` | 통과 |

Electron에서 1586×992, 1180×900, 1024×900, 760×900, 390×844를 검사했다. 가로 넘침 없이 입력과 전송이 보였고, 긴 초안도 입력창 높이가 제한됐다. 밝은 테마 전송 버튼의 대비는 4.5:1 이상이다. 어두운 테마의 버튼은 #4169b8 / #fff로 조정해 5.33:1이다.

IAB에서는 시안 원본 크기 1504×1046 및 390×844에서 새 대화, 일반 대화 전환, 고급 설정 열기/닫기, 검색 범위 비활성화, 출처 탭 및 진단 정보 펼치기를 직접 확인했다. 브라우저 미리보기는 실제 렌더러 코드와 명시적인 예시 대화를 사용하며 Electron 브리지/외부 모델 호출을 대체하지 않는다. 실제 전송은 격리 Electron과 로컬 mock upstream으로 검증했다. 외부 모델의 답변 품질은 이번 검증 범위가 아니다.

## 시안 대조 기록

내장 Image Gen으로 만든 `concept.png`와 최신 구현 화면을 `view_image`로 직접 대조했다.

| 대조 항목 | 구현 확인 및 조정 |
| --- | --- |
| 정보 배치 | 왼쪽 전역 탐색, 상단 대화 관리, 중앙 질문 예시, 하단 입력창 유지 |
| 문구 | ‘무엇이 궁금하세요?’, 세 질문 예시, ‘내 지식 사용’, 안내문을 시안과 대조 |
| 글꼴 | 기존 제품의 한국어 UI 글꼴 유지. 제목 26~36px, 본문/입력 14~16px |
| 색상 | 기존 slate 토큰 유지. 주요 버튼은 읽기 쉬운 대비를 위해 파랑을 조금 어둡게 조정 |
| 아이콘 | 기존 Lucide 제품군의 파일/검색/비교/설정 아이콘, 파일 누락 없음 |
| 입력 영역 | 최대 1000px, 둥근 테두리, 모델·자료 범위·첨부·전송으로 단순화 |
| 설정 | 기본 노출에서 제외. 고급 설정 내부에 검색 개수/실시간 표시. 닫기 버튼의 불필요한 전체 폭을 수정 |
| 작은 화면 | 버튼 줄바꿈과 모델 선택기 확장, 설정 패널 높이 제한, 보내기 노출 |
| 포커스 | 입력창 전체의 포커스 표시 유지. 텍스트 영역과 바깥 입력창에 중복되던 테두리 제거 |

Above-the-fold 문구를 확인했다. 전역 탐색의 기존 ‘화면’ 레이블, ‘+ 새 대화’ 표기, 접근성 라벨, 오류 발생 시의 모델 복구 문구는 실제 제품 동작을 반영한 의도적인 차이이다. 시안의 글꼴 크기/사이드바를 그대로 복제하지 않고 공유 제품 스타일을 유지했으며, 입력창 폭 제한과 단색 표면을 사용한다. 이 차이를 제외한 핵심 배치·기능 노출을 시각 기준에 맞춰 검증했다.

## 증거와 범위

- `empty.png`, `conversation.png`, `compact.png`, `light.png`: 실제 격리 Electron 화면
- `empty-native.jpg`: 1504×1046 IAB 렌더링
- `concept.png`: 시각 기준 이미지, 내장 Image Gen 사용
- 화면은 검증용 예시 데이터를 사용한다. 사용자 대화/문서/키를 테스트 데이터로 사용하지 않았다.
- 전체 `smoke:all` 및 패키징/배포는 수행하지 않았다. 변경한 영역의 검증만 수행했다.
- 작업 시작 전에 있던 지식 가져오기, manual.md, design-qa.md 등의 변경은 보존했다.

IAB 브라우저 콘솔에는 Electron preload 브리지가 없는 웹 미리보기라는 경고만 확인됐다. 이 제한은 격리 Electron 스모크에서 실제 브리지를 사용해 별도로 검증했다.

임시 QA 산출물 삭제는 자동 승인 검토에서 정책상 거부되어 `output/chat-redesign`에 남겨두었다. 미리보기 서버와 브라우저 검증 세션은 종료했다.

