# Codex AI 백엔드

일반 채팅, RAG 답변, Wiki 생성·검수, Agentic은 앱에 포함한 Codex App Server 0.167.1을 사용한다. Electron이 로컬에서 실행하고 stdio로 통신한다. Wiki 저장, 검색, 인덱싱과 임베딩은 기존 로컬 서비스가 담당한다.

## 실행과 모델 연결

- 사용자는 기존 exe를 실행한다. Agentic 요청을 받으면 앱이 번들 Codex를 숨김 자식 프로세스로 시작하고 JSONL stdio로 통신한다. 별도 Codex 설치나 API 서버 실행 명령은 필요하지 않다.
- OSS 모델을 실행하는 서버는 별도로 접근 가능해야 한다. AI 연결의 서버 주소·토큰·선택 모델을 사용하며 서버는 Responses API, SSE와 Codex가 보내는 도구 스키마를 지원해야 한다. Chat Completions만 지원하는 서버는 사용할 수 없다.
- 모델 서버가 Agentic의 `namespace` 도구 타입을 HTTP 400 또는 422로 거부하면 앱은 하위 도구를 개별 도구로 펼쳐 한 번 다시 요청한다. 이후 같은 실행에서 이 형식을 사용하며 도구 호출의 원래 이름과 네임스페이스를 복원해 Codex에 전달한다.
- `agentic.apiMode`는 `responses`다. 기존 `chat_completions` 저장값은 로드할 때 이 값으로 전환한다. `apiPaths.upstreamResponsesPath`의 기본값은 `/v1/responses`이며 경로는 `/responses`로 끝나야 한다.
- Chat·Wiki는 공용 생성 큐에서 요청마다 임시 Codex 스레드를 사용한다. 앱이 대화 이력과 검색 근거를 제공하고, Wiki의 JSON 스키마는 해당 턴의 출력 스키마로 전달한다. 스트리밍과 취소를 지원한다. Agentic은 별도의 영속 스레드에서 도구를 실행한다.
- 추론 강도와 출력 스키마는 Codex에 전달한다. 출력 토큰 상한, 온도, top-p는 필요한 경우 로컬 루프백에서 Codex의 Responses 요청에 적용한다. Chat Completions 전용 옵션과 공급자별 스트리밍 보정은 적용되지 않는다.
- Windows에서는 Codex의 샌드박스 준비 상태를 확인한다. 지원 PC는 MXC를 사용한다. 초기 설정 또는 업데이트가 필요한 PC는 **설정 > 에이전트 실행 > Windows 실행 환경 설정**을 누른다. 이때 Windows 관리자 권한 확인 창이 표시될 수 있다. 상태 새로고침만으로 설정을 실행하지 않는다.

## 앱과 Codex의 역할

앱은 workspace 선택, `.agentic/policy.json`, 기존 실행 히스토리와 UI를 관리한다. `src/agentic/codexRunService.ts`가 thread/turn 수명과 취소를 연결하고 `src/agentic/codexEvents.ts`가 답변·추론·도구·계획·이미지 이벤트를 기존 화면에 전달한다. 프로젝트 지침의 읽기와 적용은 Codex에 맡긴다. 앱은 별도 `baseInstructions`나 `developerInstructions`를 주입하지 않는다.

**설정 > 에이전트 실행 > 실행 승인**의 `agentic.approvals.executionMode`는 `always`가 기본이다. **항상 승인**은 허용된 파일 변경과 셸 실행을 자동으로 진행한다. **사용자 승인**(`manual`)은 허용된 파일 변경을 자동으로 적용하고 셸 실행 승인을 사용자에게 요청한다. 기존 설정에 이 항목이 없으면 기본값을 적용한다. 저장한 값은 다음 실행부터 사용한다.

로컬 Codex는 filesystem permission profile에 지정된 작업공간 범위에서 실행한다. 파일 경로와 비밀 파일 제한을 적용하며, `.agentic/policy.json`의 `deny`는 두 모드 모두에서 우선한다. 기존 `ask` 및 `allow` 값은 해당 작업을 허용하고, 확인 여부는 Admin의 승인 방식에 따른다.

Codex 승인 요청은 원래 요청 ID에 응답한다. 승인된 명령을 앱이 다시 실행하는 replay 경로는 없다. 거절·타임아웃·취소·프로세스 종료 시 대기 요청을 정리하며, 연결이 끊겼다고 명령이나 턴을 자동 재실행하지 않는다.

읽기 root가 명시적으로 빈 배열이면 실행 전에 오류를 표시한다. 이를 전체 workspace 접근으로 바꾸지 않는다. 승인 대기는 실행마다 분리하므로 외부 요청 ID가 겹쳐도 다른 실행의 승인을 만료시키지 않는다.

Codex가 추가 질문을 요청하면 질문과 선택지를 대화에 표시하고 현재 턴을 중단한다. 사용자가 기존 후속 지시 입력란에 답변하면 같은 Codex thread에서 계속한다. 앱은 임의 답변을 선택하지 않는다. MCP의 별도 입력 양식은 지원하지 않으며, 해당 요청을 취소하고 서비스 설정을 완료하도록 안내한다.

## RAG와 스킬·MCP

RAG는 기존 `prepareRag()`의 검색 전용 경로를 사용한다. Wiki와 활성화된 MCP 검색 결과의 출처, 제목, 검색 발췌, matched chunks를 현재 사용자 입력과 함께 Codex에 전달한다. 자체 Agentic 시스템 프롬프트로 감싸거나 검색 결과를 전체 원문이라고 표시하지 않는다. `agentic.rag.enabled`와 요청의 RAG 선택, 서버별 검색 포함 설정, 검색 취소를 유지한다. 검색된 발췌만 전달하므로 전체 문서를 읽었다는 보장은 없다.

Admin에서 설치·관리하는 MCP 서버는 로컬 Codex의 MCP 설정으로 연결한다. 활성 서버와 도구 allow/deny 목록을 적용한다. `/skill`로 고른 스킬은 Codex의 명시적 skill 입력으로 전달한다.

## 데이터와 과거 실행

Codex 설정·세션은 앱 데이터의 `data/agentic/codex` 아래 전용 CODEX_HOME에 저장한다. 앱 thread와 Codex thread의 연결 파일에는 thread/turn ID만 기록하고 인증키를 저장하지 않는다. 첫 전환 시 과거 사용자·답변 문맥을 넘기며 기존 시스템·도구 프롬프트는 제외한다. 이후 같은 thread의 요청은 native 세션을 재개한다.

기존 앱 실행 기록은 계속 읽을 수 있다. 새 실행의 활동·도구 결과와 생성 이미지도 기존 UI에서 확인한다. `Codex 응답 완료`는 턴 종료 표시이며 모든 사용자 요구나 테스트의 성공을 별도 심사했다는 뜻은 아니다. 검증 탭은 실제 명령과 종료 코드를 표시한다. 이전 엔진의 완료 심사·문서 의미 검토·자동 재작업은 제거했다. 과거에 저장된 평가 기록은 그대로 표시한다. Codex의 원시 모델 HTTP 요청 전체는 앱 실행 로그에 기록하지 않는다.

## SSH workspace

SSH 작업공간에서도 Codex는 앱이 실행되는 컴퓨터에서 시작한다. 원격 호스트의 Codex 설치, 버전 맞춤, 역방향 포트 포워딩은 필요 없다. 모델 서버와 MCP에는 로컬에서 연결한다.

Codex의 SSH 도구가 기존 SSH 연결에서 파일 읽기·검색·쓰기를 수행한다. 파일 정책과 해시를 검사한다. 원격 셸은 작업공간에서 시작하며 SSH 계정 권한으로 실행된다. **사용자 승인**을 선택하면 원격 명령도 실행 전에 확인한다. 실행이 금지되거나 읽기 전용 정책인 작업공간에서는 셸을 제공하지 않는다. 이전 원격 Codex 대화는 앱에 남은 대화 이력으로 이어 간다. 원격 이미지 미리보기는 지원하지 않는다.

## 검증과 배포

`smoke:codex-generation`은 실제 Codex를 사용한 일반 채팅 스트리밍, Wiki 구조화 출력과 취소를 확인한다. `smoke:agentic-codex-ssh`는 실제 Codex와 모의 SSH 연결로 원격 파일 작업·명령 승인 경로를 확인한다. `smoke:agentic-codex-extensions`는 `namespace`를 거부하는 Responses 서버에서 MCP 도구 실행과 최종 답변을 확인한다. `smoke:agentic-rag`는 검색 결과가 통제된 Responses 서버에 전달되는지 확인한다. `smoke:agentic-codex-package`는 Windows 패키지에 포함된 실행 파일을 검사한다.

통제된 서버 테스트는 실제 OSS 모델의 도구 선택 품질이나 특정 서버 호환성을 증명하지 않는다. 실제 모델과 실제 SSH 호스트는 별도 확인이 필요하다. Codex 바이너리는 `app.asar.unpacked`에 포함되므로 이 전환을 처음 배포할 때는 전체 설치본/Windows zip이 필요하다. 기존 설치에 `app.asar`만 덮어쓰면 새 실행 파일이 누락될 수 있다.

공식 프로토콜은 [Codex App Server](https://learn.chatgpt.com/docs/app-server), 권한 설정은 [Permissions](https://learn.chatgpt.com/docs/permissions)를 참고한다.
