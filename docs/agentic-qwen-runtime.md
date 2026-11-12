# Qwen과 OSS 모델 연결

Agentic은 모델별 자체 Qwen 프롬프트나 XML 도구 복구 루프를 사용하지 않습니다. Codex app-server가 모델 호출과 도구 실행을 담당합니다.

실행 환경 안내는 OSS 모델에 공통으로 적용합니다. 로컬에서는 OS 이름과 Codex가 감지한 셸을 안내하고, SSH에서는 원격 Linux와 `/bin/sh`를 명시합니다.

서버는 Responses API·SSE·native 도구 스키마를 지원해야 합니다. API 호환성과 모델의 실제 작업 품질은 별개입니다. 일반 Chat의 Qwen 어댑터와 생성 설정은 기존 경로에 남습니다. Chat에서 정상 동작한다는 사실만으로 Agentic 호환성을 보장하지 않습니다.

현재 설정·검증 범위는 [Codex 실행 엔진](agentic-codex-runtime.md)을 참고하세요. 이전 Qwen 전용 런타임의 설계와 측정은 날짜가 붙은 계획·보고서와 Git 이력에 보존합니다.
