# Codex AI 백엔드

앱은 일반 Chat·RAG 답변, Wiki v5 초안 작성, Agentic에 번들 Codex App Server를 사용한다. Codex는 앱과 같은 컴퓨터에서 실행되며 stdio JSONL로 통신한다.

Windows x64는 Codex OSS 커밋 `e8f4f5e`를 사용한다. 이 빌드에는 SQLite WAL, Windows 설정 저장, 세션 재개 시 모델 공급자 복원 수정이 포함된다. 다른 지원 대상의 번들 버전은 `@openai/codex` 0.167.1이다. [Codex OSS 소스](https://github.com/keinus/codex-oss/commit/e8f4f5e42b354ef7d2e24ed98dc3413ff5a59820)

Windows x64의 실행 파일과 보조 바이너리는 `resources/codex-oss/x64`에 별도로 패키징하며 빌드에서 SHA-256을 확인한다. 새 엔진을 적용하려면 Windows 전체 ZIP을 사용한다. 이전 전체 배포본에 `app.asar`만 교체하면 설치되어 있는 엔진으로 실행한다. [빌드 출처 및 체크섬](../resources/codex-oss/x64/provenance.json)

## 실행과 모델 연결

- 일반 Chat과 RAG 답변·문맥 압축·합성은 main 프로세스의 생성 큐에서 요청마다 임시 Codex 스레드를 사용한다. 앱이 대화 이력과 검색 근거를 전달하며, 구조화 응답이 필요한 호출은 턴의 출력 스키마를 설정한다. Agentic은 별도의 영속 스레드에서 도구를 실행한다.
- Chat과 Agentic은 응답 후에도 Codex 프로세스와 연결을 유지한다. 같은 실행 설정의 유휴 연결을 재사용하며, 새 대화는 별도 thread를 만든다. 동시에 실행하는 요청은 각자 연결을 배정받는다. Agentic의 메모리에 남아 있는 대화에는 새 turn을 보내고, 재시작 후에는 저장된 thread를 재개한다. Chat의 임시 thread는 요청 종료 후 구독을 해제한다.
- 요청 취소는 해당 turn을 중단하고 활성 Goal을 일시 정지한다. 중단이 확인된 연결은 다시 사용할 수 있다. 연결 장애나 종료 여부가 불확실한 실행은 연결을 폐기하며 요청을 자동 재실행하지 않는다. 서버·인증·모델·권한·MCP/스킬·생성 옵션이 달라지면 호환되는 별도 연결을 사용한다. 사용하지 않는 연결은 5분 뒤 정리하고 앱 종료 시 모든 연결과 로컬 gateway를 닫는다.
- AI 연결에 입력한 Base URL은 API 접두 경로까지 포함한다. 기본 모델 목록은 `/models`, Codex 생성은 `/responses`를 붙인다. 호스트만 입력하면 `/v1`을 기본 접두 경로로 사용한다. 모델 서버는 Responses API와 SSE를 지원해야 하며, Agentic과 Wiki 작성에는 도구 호출도 필요하다. [API 경로 설정](../spec.md#72-api-path-설정)
- 모델 서버가 Agentic의 `namespace` 도구 타입을 HTTP 400 또는 422로 거부하면 앱은 하위 도구를 개별 도구로 펼쳐 한 번 다시 요청한다. 이후 같은 연결에서 이 형식을 사용하며 도구 호출의 원래 이름과 네임스페이스를 복원해 Codex에 전달한다.
- Agentic의 모델 요청을 보낼 때 기존 도구 호출의 인수가 JSON 객체로 해석되지 않으면 해당 호출과 짝이 되는 출력을 요청에서 제외한다. Codex는 원래 세션 기록을 보관한다.
- `agentic.apiMode`는 `responses`다. 기존 `chat_completions` 저장값은 로드할 때 이 값으로 전환한다. `apiPaths.upstreamResponsesPath`의 기본값은 `/v1/responses`이며 경로는 `/responses`로 끝나야 한다.
- Wiki v5 작성은 Knowledge 가져오기 프로세스가 시작하는 전용 Codex 작업이다. 원문 읽기·초안 추가·완료 확인을 위한 도구만 제공하며 체크포인트에서 재개한다. 같은 가져오기 프로세스의 선택적 원문 대조와 이미지 분석은 설정된 Chat Completions 경로를 사용한다. [Wiki 작성과 검수](../spec.md#91-기본-ai-구성과-검수)
- Chat의 Codex 생성은 지원되는 추론 강도와 출력 스키마를 턴에 전달한다. 출력 토큰 상한·온도·top-p를 조정할 때는 로컬 게이트웨이에서 Responses 요청에 적용한다.
- Windows의 제한 실행에서는 Codex의 샌드박스 준비 상태를 확인하며 지원 PC는 MXC를 사용한다. 기본 로컬 작업공간의 **항상 승인** 실행에는 이 설정이 필요 없다. 제한 실행의 초기 설정 또는 업데이트가 필요한 PC는 **설정 > 에이전트 실행 > Windows 실행 환경 설정**을 누른다. 이때 Windows 관리자 권한 확인 창이 표시될 수 있다. 상태 새로고침만으로 설정을 실행하지 않는다.

## 앱과 Codex의 역할

앱은 workspace 선택, `.agentic/policy.json`, 기존 실행 히스토리와 UI를 관리한다. `src/agentic/codexRunService.ts`가 thread/turn 수명과 취소를 연결하고 `src/agentic/codexEvents.ts`가 답변·추론·도구·계획·이미지 이벤트를 기존 화면에 전달한다. 로컬 Agentic의 개발자 지침에는 OS 이름을 명시하고, 명령 문법은 Codex가 `<environment_context>`에 기록한 실제 셸을 따르도록 안내한다. Windows의 PowerShell 도구는 Python을 UTF-8 모드로 실행한다. 모델에 전용 `apply_patch` 도구가 표시되면 이를 사용하고, 그 외에는 Git이 있을 때 UTF-8 표준 입력으로 `git apply --check`를 실행한 뒤 패치를 적용하도록 안내한다. Codex는 자체 기본 프롬프트를 사용하고 로컬 프로젝트 지침을 읽는다.

**설정 > 에이전트 실행 > 실행 승인**의 `agentic.approvals.executionMode`는 `always`가 기본이다. **항상 승인**은 기본 로컬 작업공간에서 Codex의 `:danger-full-access`와 `approvalPolicy=never`를 사용하여 호스트 파일 변경·명령 실행·LAN·localhost 접근을 승인 요청 없이 진행한다. 활성 MCP 서버에는 `default_tools_approval_mode=approve`를 전달하여 읽기 전용으로 표시되지 않은 도구도 자동 승인한다. 서버·도구 활성화와 allow/deny 목록은 그대로 적용한다. **사용자 승인**(`manual`)은 Codex의 로컬 파일 변경과 셸 실행 승인 요청을 사용자에게 전달한다. 기존 설정에 이 항목이 없으면 기본값을 적용한다. 저장한 값은 기존 대화의 재개를 포함한 다음 실행부터 사용한다.

로컬 Agentic 셸에는 앱에 포함된 ripgrep 실행 경로를 추가한다. 로컬과 SSH에서 파일을 탐색할 때는 `.gitignore`에 해당하는 경로를 건너뛰도록 안내한다.

사용자 승인 작업공간은 `:workspace`, 쓰기 금지 작업공간은 `:read-only`에서 상속한 프로필을 사용하며 로컬 Agentic의 네트워크 접근은 허용한다. 별도로 지정한 읽기 루트·차단 패턴·쓰기 및 실행 금지는 네이티브 파일·셸 도구에 항상 승인에서도 적용한다. MCP 서버의 동작 범위는 해당 서버와 도구 allow/deny 설정이 관리한다. 이런 명시적 파일·실행 제한이 있는 작업공간은 전체 접근 프로필로 전환하지 않는다. 앱은 thread 시작·재개 요청에도 현재 프로필을 명시하므로 저장된 과거 권한이 현재 설정을 덮어쓰지 않는다. 버전 1 정책을 읽을 때 앱의 기본 차단 목록과 일치하는 앞부분을 걷어내고 추가된 패턴을 적용한다. Chat·Wiki의 도구 없는 실행과 SSH를 위한 로컬 호스트의 격리 정책은 별도로 유지한다.

Codex 승인 요청은 원래 요청 ID에 응답한다. 승인된 명령을 앱이 다시 실행하는 replay 경로는 없다. 거절·타임아웃·취소·프로세스 종료 시 대기 요청을 정리하며, 연결이 끊겼다고 명령이나 턴을 자동 재실행하지 않는다.

Agentic의 새 연결을 시작할 때 선택한 모델의 서버 컨텍스트 한도를 조회한다. llama.cpp에서는 모델 목록의 `n_ctx`를 읽는다. 모델별 수동 한도가 더 낮으면 그 값을 적용한다. 모델 한도 설정이 바뀌면 연결을 다시 구성한다. Codex의 자동 압축 임계값은 모델 한도에서 답변과 후속 입력 여유를 뺀 값으로 설정한다.

모델 서버가 컨텍스트 초과 오류를 반환하면 서버가 보고한 더 낮은 한도나 기존 한도보다 보수적인 값을 적용한다. 같은 Codex 스레드의 이력을 압축하고 이전 작업을 한 번 이어서 시도한다. 압축이나 후속 요청이 실패하면 해당 오류를 표시한다.

Agentic의 전송 재시도는 Codex의 스트림 재시도에 맡긴다. HTTP 클라이언트 수준의 중복 재시도는 끄고, 연속 전송 실패는 최초 요청 이후 최대 두 번 재시도한다. 앱 로그의 `agentic_codex_provider` 항목에는 실행 ID, 실패 단계, 오류 코드, 확인할 수 있는 HTTP 상태와 요청 ID가 기록된다. 모델 입력, 서버 응답 본문, 인증 키는 이 진단에 포함하지 않는다.

읽기 root가 명시적으로 빈 배열이면 실행 전에 오류를 표시한다. 이를 전체 workspace 접근으로 바꾸지 않는다. 승인 대기는 실행마다 분리하므로 외부 요청 ID가 겹쳐도 다른 실행의 승인을 만료시키지 않는다.

Codex가 일반 추가 질문을 요청하면 Agentic 입력창 위에 선택지와 직접 입력란을 표시한다. **답변 보내기**는 원래 JSON-RPC 요청에 답변을 전달하고 현재 턴이 이어서 실행된다. 질문에 답하는 동안 후속 지시를 대기열에 추가할 수 있다. 비밀 값이나 MCP 양식이 필요한 요청은 해당 서비스에서 설정하도록 안내한 뒤 현재 턴을 중단한다.

로컬 Git 작업공간의 `/review`는 `review/start`로 미커밋 변경을 검토한다. `/review --base <브랜치>`, `/review --commit <SHA>`, `/review <검토 지시>`로 대상을 선택할 수 있다. 리뷰 결과는 작업 대화에 저장한다. SSH 작업공간의 `/review`는 원격 작업공간 도구를 쓰는 일반 턴으로 전달한다.

`/plan <요청>`은 `turn/start.collaborationMode`로 Codex Plan 모드를 사용한다. 제안한 계획은 작업 대화에 표시한다. 후속 요청에는 기본 모드를 적용하며, Plan 모드를 다시 사용하려면 `/plan`을 입력한다.

## RAG와 스킬·MCP

RAG는 기존 검색 전용 경로를 사용한다. “계속”, “다시”, “이어서 진행해줘”, “재개”, “continue”처럼 이어가기만 요청하면 Wiki와 MCP 검색을 건너뛰고 같은 Codex 스레드에 새 지시를 보낸다. 입력창의 **이어가기** 버튼은 “계속”을 즉시 보내며 작업별 초안과 첨부를 보관한다.

검색이 켜져 있고 새 질문이나 검색 요청이 들어오면 Wiki와 활성 MCP의 발췌에서 동일한 청크를 한 번만 넣는다. 출처와 제목을 붙인 결과는 문서 본문 합계와 전체 JSON 문자 수 한도 안에서 전달한다. `agentic.rag.enabled`, 요청의 RAG 선택, 서버별 검색 포함 설정과 검색 취소를 적용한다.

Admin에서 설치·관리하는 MCP 서버는 로컬 Codex의 MCP 설정으로 연결한다. 활성 서버와 도구 allow/deny 목록을 적용한다. `/skill`로 고른 스킬은 Codex의 명시적 skill 입력으로 전달한다.

## 로컬 작업공간에서 KB 등록

`src/agentic/codexKbRegistration.ts`의 `kb_register_file`은 로컬 작업공간 안의 준비된 UTF-8 Markdown 또는 PA KB ZIP을 등록한다. Markdown 대상 경로는 `wiki/` 아래에 지정하거나 파일 경로에서 결정하며, ZIP은 매니페스트의 경로를 사용한다. 기존 경로는 건너뛰고 등록 결과와 검색 갱신 상태를 돌려준다.

등록은 쓰기가 허용된 로컬 작업공간에서 동작한다. 사용자 승인 모드에서는 경로·파일 해시를 확인한 후 원래 도구 호출의 응답을 기다린다. 아직 등록 도구가 없는 대화에서 처음 요청하면 앱에 저장된 사용자·답변 문맥을 새 Codex 스레드로 이어 준다.

## 데이터와 과거 실행

Agentic은 선택한 workspace의 `.agentic/history/`에 실행 기록, Codex 세션, 첨부, 초안을 저장한다. 후속 실행은 OS 임시 폴더에서 Codex 세션을 열고, 변경된 세션을 workspace로 저장한 뒤 임시 폴더를 정리한다. 이전 버전의 세션은 workspace의 사용자 메시지와 답변으로 이어 간다. Windows 실행 환경 설정은 `data/agentic/codex/`에 있다. Chat 생성과 Wiki 작성은 각각 `data/codex/generation/`, `data/agentic/wiki-author-codex/`를 사용한다.

기존 앱 실행 기록은 계속 읽을 수 있다. 새 실행의 활동·도구 결과와 생성 이미지도 기존 UI에서 확인한다. 실행 상태의 `완료`는 Codex 턴 종료를 표시한다. 검증 탭은 실제 명령과 종료 코드를 표시한다. 이전 엔진의 완료 심사·문서 의미 검토·자동 재작업은 제거했다. 과거에 저장된 평가 기록은 그대로 표시한다. Codex의 원시 모델 HTTP 요청 전체는 앱 실행 로그에 기록하지 않는다.

## SSH workspace

SSH 작업공간에서도 Codex는 앱이 실행되는 컴퓨터에서 시작한다. 원격 호스트의 Codex 설치, 버전 맞춤, 역방향 포트 포워딩은 필요 없다. 모델 서버와 MCP에는 로컬에서 연결한다.

SSH 연결 중에 SFTP로 원격 workspace의 `.agentic/history/`를 읽고 저장한다. 이전 버전이 앱에 저장한 SSH 실행 기록과 초안은 workspace를 열 때 복사한다.

Codex의 SSH 도구가 기존 SSH 연결에서 파일 읽기·검색·쓰기를 수행한다. 파일 정책과 해시를 검사한다. 개발자 지침에는 SSH 작업공간이 Linux이고 `ssh_run_command`가 `/bin/sh`에서 실행되며, `<environment_context>`의 셸과 작업 경로는 로컬 Codex 호스트 정보라는 점을 명시한다. 원격 셸은 작업공간에서 시작하며 SSH 계정 권한으로 실행된다. **사용자 승인**을 선택하면 원격 명령도 실행 전에 확인한다. 실행이 금지되거나 읽기 전용 정책인 작업공간에서는 셸을 제공하지 않는다. 원격 호스트에서 Codex를 실행하던 이전 대화는 첫 전환 시 앱이 보관한 사용자 메시지와 답변으로 이어 간다. 원격 이미지 미리보기는 지원하지 않는다.

## 검증과 배포

실제 번들 Codex와 통제된 Responses 서버로 실행·연결·모델 문맥을 검사하는 명령은 [검증 안내](testing.md#codex-실행-검사)에 있다. `npm run smoke:agentic-kb-registration`은 로컬 Markdown·ZIP 등록, 기존 경로 보존과 승인 흐름을 검사한다. `npm run smoke:agentic-codex-package`는 Windows 패키지에 포함된 실행 파일의 버전과 stdio 초기화를 검사한다.

통제된 서버 테스트는 실제 OSS 모델의 도구 선택 품질이나 특정 서버 호환성을 증명하지 않는다. 실제 모델과 실제 SSH 호스트는 별도 확인이 필요하다.

공식 프로토콜은 [Codex App Server](https://learn.chatgpt.com/docs/app-server), 권한 설정은 [Permissions](https://learn.chatgpt.com/docs/permissions)를 참고한다.

## Native goals

Agentic의 `/goal <목표>` 또는 `/목표 <목표>`는 현재 대화의 `thread/goal/set`에 `origin: user`, `status: active`를 전송합니다. 별도 토큰 예산은 설정하지 않습니다. Codex가 자동 후속 턴과 목표 상태를 관리하며 앱은 첫 턴 종료 후에도 연결을 유지합니다. 목표가 종료된 뒤 진행 중인 턴의 최종 출력까지 받아 실행 기록에 저장합니다.

목표는 native API의 4,000자 제한을 시작 전에 검사합니다. 이미지·텍스트 첨부, 검색 근거, 이전 대화는 첫 입력 턴으로 전달하며 목표 문자열과 분리합니다. 컨텍스트 복구는 이번 실행에서 활성 상태였던 목표만 재활성화하며, 기존 목표의 예산과 사용량을 초기화하지 않습니다.

중지 버튼은 활성 목표를 native API로 일시 정지한 뒤 진행 중인 턴을 중단합니다. 앱 종료도 같은 정리 절차를 기다린 뒤 Codex 연결을 닫습니다. 같은 대화에서 `/goal <목표>`를 다시 보내면 기존 Codex 대화를 이어서 실행합니다. `Goal 완료 · Codex 판정`은 모델의 완료 판정이며 외부 검증을 대신하지 않습니다. 진행 불가·일시 정지·사용량/예산 한도는 완료와 구분합니다. 목표는 Codex의 영속 상태에 저장되고, 앱 기록에는 `codex_goal` 이벤트로 투영됩니다.

`/goal clear` 또는 `/목표 삭제`는 현재 대화의 목표를 `thread/goal/clear`로 삭제합니다. 새 모델 턴 없이 처리하며 작업공간을 다시 열어도 삭제 상태가 유지됩니다.

`npm run smoke:agentic-codex-goals`는 실제 번들 Codex와 통제된 Responses 서버로 목표 API 전송, 자동 후속 턴, 완료 후 최종 출력, 중지/재개, 진행 불가·컨텍스트 복구·SSH 상태를 확인합니다. `npm run smoke:agentic-goal-ui`는 목표 메뉴와 상태 표시를 검사합니다.
