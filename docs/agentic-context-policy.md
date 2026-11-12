# Agentic 컨텍스트 정책

현재 Agentic은 Codex app-server를 사용합니다. 입력·대화 압축과 도구 문맥은 Codex가 관리하고 앱의 이전 context budget·완료 계약·원문 스냅샷 주입 루프는 제거했습니다.

앱은 현재 사용자 입력과 기존 RAG의 출처·검색 발췌를 전달합니다. 첫 전환에 한해 과거 사용자·답변 문맥을 옮기고 이후에는 native thread를 재개합니다. 이전 시스템·도구 프롬프트는 재주입하지 않습니다.

스레드를 시작하거나 재개할 때 개발자 지침으로 명령 실행 환경을 전달합니다. 로컬에서는 OS 이름과 Codex가 감지한 `<shell>`을 안내합니다. SSH에서는 원격 Linux의 `/bin/sh`를 명시합니다. 이때 Codex가 생성하는 `<environment_context>`의 셸과 작업 경로는 로컬 호스트를 가리킵니다.

Admin의 스킬 관리 출처는 앱 번들, 앱 설치 폴더·스킬 팩, 로컬 workspace의 `.agentic/skills`입니다. 명시적 `/skill`은 로컬 Codex에 전달합니다. SSH 작업공간의 루트 `AGENTS.md`는 읽기 정책 범위에서 전달합니다.

설정과 데이터 경계는 [Codex 실행 엔진](agentic-codex-runtime.md)을 참고하세요.
