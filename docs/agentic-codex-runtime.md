# Agentic의 Codex 실행 엔진

Agentic의 화면과 Electron exe 진입점은 유지한다. 모델·도구 실행 루프, 시스템 프롬프트, 대화 문맥 관리는 앱에 포함한 Codex app-server 0.167.1이 담당한다. 기존 Agentic 엔진과 전용 프롬프트로 돌아가는 fallback은 없다.

## 실행과 모델 연결

- 사용자는 기존 exe를 실행한다. Agentic 요청을 받으면 앱이 번들 Codex를 숨김 자식 프로세스로 시작하고 JSONL stdio로 통신한다. 별도 Codex 설치나 API 서버 실행 명령은 필요하지 않다.
- OSS 모델을 실행하는 서버는 별도로 접근 가능해야 한다. AI 연결의 서버 주소·토큰·선택 모델을 사용하며 서버는 Responses API, SSE와 Codex가 보내는 도구 스키마를 지원해야 한다. Chat Completions만 지원하는 서버는 사용할 수 없다.
- `agentic.apiMode`는 `responses`다. 기존 `chat_completions` 저장값은 로드할 때 이 값으로 전환한다. `apiPaths.upstreamResponsesPath`의 기본값은 `/v1/responses`이며 경로는 `/responses`로 끝나야 한다.
- Codex는 모델 요청을 직접 관리한다. 일반 Chat·Wiki의 공용 upstream FIFO와 별개다. 기존 Agentic의 생성 예산·재시도·도구 출력 제한 설정은 새 엔진을 제어하지 않는다.
- Windows에서는 Codex의 샌드박스 준비 상태를 확인한다. 지원 PC는 MXC를 사용한다. 초기 설정 또는 업데이트가 필요한 PC는 **설정 > 에이전트 실행 > Windows 실행 환경 설정**을 누른다. 이때 Windows 관리자 권한 확인 창이 표시될 수 있다. 상태 새로고침만으로 설정을 실행하지 않는다.

## 앱과 Codex의 역할

앱은 workspace 선택, `.agentic/policy.json`, 기존 실행 히스토리와 UI를 관리한다. `src/agentic/codexRunService.ts`가 thread/turn 수명과 취소를 연결하고 `src/agentic/codexEvents.ts`가 답변·추론·도구·계획·이미지 이벤트를 기존 화면에 전달한다. 프로젝트 지침의 읽기와 적용은 Codex에 맡긴다. 앱은 별도 `baseInstructions`나 `developerInstructions`를 주입하지 않는다.

실행 권한은 Codex filesystem permission profile과 approval policy로 전달한다. 기본 파일 접근은 workspace의 읽기 root 안으로 제한하고 비밀 파일 패턴을 제외한다. 사용자가 Codex의 추가 권한 요청을 승인하면 그 승인 범위의 실행이 가능하므로 기본 제한과 승인된 실행을 구분해야 한다. Electron의 contextIsolation·sandbox·webSecurity 설정은 유지한다.

Codex 승인 요청은 원래 요청 ID에 응답한다. 승인된 명령을 앱이 다시 실행하는 replay 경로는 없다. 거절·타임아웃·취소·프로세스 종료 시 대기 요청을 정리하며, 연결이 끊겼다고 명령이나 턴을 자동 재실행하지 않는다.

읽기 root가 명시적으로 빈 배열이면 실행 전에 오류를 표시한다. 이를 전체 workspace 접근으로 바꾸지 않는다. 승인 대기는 실행마다 분리하므로 외부 요청 ID가 겹쳐도 다른 실행의 승인을 만료시키지 않는다.

Codex가 추가 질문을 요청하면 질문과 선택지를 대화에 표시하고 현재 턴을 중단한다. 사용자가 기존 후속 지시 입력란에 답변하면 같은 Codex thread에서 계속한다. 앱은 임의 답변을 선택하지 않는다. MCP의 별도 입력 양식은 지원하지 않으며, 해당 요청을 취소하고 서비스 설정을 완료하도록 안내한다.

## RAG와 스킬·MCP

RAG는 기존 `prepareRag()`의 검색 전용 경로를 사용한다. Wiki와 활성화된 MCP 검색 결과의 출처, 제목, 검색 발췌, matched chunks를 현재 사용자 입력과 함께 Codex에 전달한다. 자체 Agentic 시스템 프롬프트로 감싸거나 검색 결과를 전체 원문이라고 표시하지 않는다. `agentic.rag.enabled`와 요청의 RAG 선택, 서버별 검색 포함 설정, 검색 취소를 유지한다. 검색된 발췌만 전달하므로 전체 문서를 읽었다는 보장은 없다.

Admin에서 설치·관리하는 MCP 서버는 Codex의 MCP 설정으로 연결한다. 활성 서버와 도구 allow/deny 목록을 적용한다. `/skill`로 고른 스킬은 Codex의 명시적 skill 입력으로 전달한다. SSH 작업은 선택한 스킬과 지원 파일을 원격 전용 폴더에 복사한다. 나머지 slash 명령은 사용자가 입력한 명령을 전달하며, 이전 엔진의 별도 workflow 프롬프트는 삽입하지 않는다.

## 데이터와 과거 실행

Codex 설정·세션은 앱 데이터의 `data/agentic/codex` 아래 전용 CODEX_HOME에 저장한다. 앱 thread와 Codex thread의 연결 파일에는 thread/turn ID만 기록하고 인증키를 저장하지 않는다. 첫 전환 시 과거 사용자·답변 문맥을 넘기며 기존 시스템·도구 프롬프트는 제외한다. 이후 같은 thread의 요청은 native 세션을 재개한다.

기존 앱 실행 기록은 계속 읽을 수 있다. 새 실행의 활동·도구 결과와 생성 이미지도 기존 UI에서 확인한다. `Codex 응답 완료`는 턴 종료 표시이며 모든 사용자 요구나 테스트의 성공을 별도 심사했다는 뜻은 아니다. 검증 탭은 실제 명령과 종료 코드를 표시한다. 이전 엔진의 완료 심사·문서 의미 검토·자동 재작업은 제거했다. 과거에 저장된 평가 기록은 그대로 표시한다. Codex의 원시 모델 HTTP 요청 전체는 앱 실행 로그에 기록하지 않는다.

## SSH workspace

Codex 실행과 파일·명령 작업은 SSH 원격 호스트에서 수행한다. 원격 호스트의 PATH에 `codex-cli 0.167.1`이 있어야 하며 없거나 버전이 다르면 명확한 오류로 끝난다. 로컬 경로로 바꾸어 실행하지 않는다.

기존 SSH 연결의 원격 loopback 포트 전달로 로컬에 설정된 모델 서버와 MCP에 접근한다. 전달 대상은 해당 실행의 Responses 경로와 활성 MCP 서버로 한정하고 임시 인증 토큰을 사용한다. 원래 모델 인증키와 MCP 실행 환경은 로컬에 남긴다. SSH 서버가 원격 포트 전달을 허용해야 한다. 취소·종료 때 전달 포트와 클라이언트 scope를 닫는다. 원격 이미지 미리보기 등 기존 SSH UI 제한은 유지한다.

## 검증과 배포

`smoke:agentic-codex-client`, `smoke:agentic-codex-runtime`, `smoke:agentic-codex-config`, `smoke:agentic-codex-live`, `smoke:agentic-codex-extensions`, `smoke:agentic-codex-windows`, `smoke:agentic-codex-ssh`, `smoke:agentic-codex-gateway`가 새 경로를 검사한다. `smoke:agentic-rag`는 실제 검색 결과를 통제된 Responses 서버까지 전달한다. `smoke:agentic-completion-ui`는 실제 Electron 버튼·응답 상태를 확인한다. `smoke:agentic-codex-package`는 빌드한 Windows 패키지의 번들 실행 파일을 확인한다.

통제된 서버 테스트는 실제 OSS 모델의 도구 선택 품질이나 특정 서버 호환성을 증명하지 않는다. 실제 모델과 실제 SSH 호스트는 별도 확인이 필요하다. Codex 바이너리는 `app.asar.unpacked`에 포함되므로 이 전환을 처음 배포할 때는 전체 설치본/Windows zip이 필요하다. 기존 설치에 `app.asar`만 덮어쓰면 새 실행 파일이 누락될 수 있다.

공식 프로토콜은 [Codex App Server](https://learn.chatgpt.com/docs/app-server), 권한 설정은 [Permissions](https://learn.chatgpt.com/docs/permissions)를 참고한다.
