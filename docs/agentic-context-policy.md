# Agentic 컨텍스트 정책

Agentic은 Codex app-server의 native 세션과 문맥 압축을 사용합니다. `src/agentic/codexContext.ts`는 모델 서버가 알린 컨텍스트 한도와 더 작은 수동 설정을 반영하고, 출력·후속 입력 여유를 남겨 자동 압축 임계값을 정합니다.

앱은 현재 사용자 입력과 첨부를 전달합니다. RAG가 켜진 새 질의에는 출처와 검색 발췌를 설정된 문자 한도 안에서 추가하며, `계속` 같은 재개 지시는 기존 문맥을 사용합니다. 첫 전환에는 과거 사용자·답변 텍스트를 옮기고 이후에는 native thread를 재개합니다.

Responses 서버가 문맥 초과를 보고하면 앱은 더 작은 컨텍스트 한도로 같은 스레드를 연결하고 `thread/compact/start`를 실행합니다. 압축이 완료되면 이전 작업을 한 차례 이어갑니다. Responses 게이트웨이가 버퍼에 읽는 본문은 64 MiB까지이며, 모델 서버와 프록시의 요청 제한은 각 연결 설정을 따릅니다. [Responses 게이트웨이](../src/codexResponsesGateway.ts)

스레드를 시작하거나 재개할 때 개발자 지침으로 명령 실행 환경을 전달합니다. 로컬에서는 OS 이름과 Codex가 감지한 `<shell>`을 안내합니다. SSH에서는 원격 Linux의 `/bin/sh`를 명시합니다. 이때 Codex가 생성하는 `<environment_context>`의 셸과 작업 경로는 로컬 호스트를 가리킵니다.

Admin의 스킬 관리 출처는 앱 번들, 앱 설치 폴더·스킬 팩, 로컬 workspace의 `.agentic/skills`입니다. 명시적 `/skill`은 로컬 Codex에 전달합니다. SSH 작업공간의 루트 `AGENTS.md`는 읽기 정책 범위에서 전달합니다.

설정과 데이터 경계는 [Codex 실행 엔진](agentic-codex-runtime.md)을 참고하세요.
