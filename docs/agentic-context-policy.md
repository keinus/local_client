# Agentic 컨텍스트 정책

현재 Agentic은 Codex app-server를 사용합니다. 입력·대화 압축과 도구 문맥은 Codex가 관리하고 앱의 이전 context budget·완료 계약·원문 스냅샷 주입 루프는 제거했습니다.

앱은 현재 사용자 입력과 기존 RAG의 출처·검색 발췌를 전달합니다. 첫 전환에 한해 과거 사용자·답변 문맥을 옮기고 이후에는 native thread를 재개합니다. 이전 시스템·도구 프롬프트는 재주입하지 않습니다.

Admin의 스킬 관리 출처는 앱 번들, 앱 설치 폴더·스킬 팩, 로컬 workspace의 `.agentic/skills`입니다. 명시적 `/skill`은 Codex skill 입력으로 전달하며 SSH는 선택한 지원 파일을 원격에 복사합니다. Bootstrap 본문을 앱이 자동 삽입하지 않습니다. 프로젝트 지침 읽기는 Codex에 맡깁니다.

설정과 데이터 경계는 [Codex 실행 엔진](agentic-codex-runtime.md)을 참고하세요.
