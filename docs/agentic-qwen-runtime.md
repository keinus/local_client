# Qwen과 OSS 모델 연결

Agentic은 모델별 자체 Qwen 프롬프트나 XML 도구 복구 루프를 사용하지 않습니다. Codex app-server가 모델 호출과 도구 실행을 담당합니다.

실행 환경 안내는 OSS 모델에 공통으로 적용합니다. 로컬에서는 OS 이름과 Codex가 감지한 셸을 안내하고, SSH에서는 원격 Linux와 `/bin/sh`를 명시합니다.

일반 Chat과 Agentic은 같은 AI 연결의 Responses 경로를 사용합니다. Agentic과 Wiki v5 작성까지 사용하려면 서버가 SSE 및 해당 Codex 도구 스키마를 지원해야 합니다. Chat Completions의 Qwen 어댑터는 Knowledge 원문 대조 등의 호환 호출에서 사용합니다.

현재 설정·검증 범위는 [Codex 실행 엔진](agentic-codex-runtime.md)을 참고하세요. 이전 Qwen 전용 런타임의 설계와 측정은 날짜가 붙은 계획·보고서와 Git 이력에 보존합니다.
