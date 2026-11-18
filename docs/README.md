# 문서 안내

현행 제품 동작은 아래 문서와 코드 생성 기준표를 함께 확인합니다. 작성일이 붙은 계획·QA·측정 보고서는 당시의 설계와 실행 증거이며, 현재 기본값이나 지원 범위를 대신하지 않습니다.

## 현행 동작과 운영

| 문서 | 역할 |
| --- | --- |
| [README](../README.md) | 제품 개요·설치·핵심 동작 |
| [사용 매뉴얼](../manual.md) | 화면 조작·설정·문제 해결 |
| [PRD](../prd.md) | 현재 요구사항과 후속 범위 |
| [기술 사양](../spec.md) | 실행 경로·저장·보안·프로세스 구조 |
| [RAG 구현](../rag.md) | 검색·근거 배치·토큰 예산·복구 |
| [MCP 사양](../mcp_prd.md) | stdio MCP 설치·검색·권한·연결 수명 |
| [런타임 기준표](runtime-reference.md) | 코드에서 생성한 버전·API path·설정 기본값 |
| [검증 안내](testing.md) | 자동 검사 범위와 외부 환경이 필요한 검증 |
| [Codex 실행 엔진](agentic-codex-runtime.md) | 모델 연결, Chat·Wiki·Agentic 실행 경로, Goal·KB 등록·SSH |
| [Agentic 컨텍스트](agentic-context-policy.md) | 스킬 출처·입력 예산·세션 압축 |
| [Agentic 로컬 검증](agentic-local-verification.md) | 프로젝트별 빌드·정적 검사 정책 |
| [Qwen 런타임](agentic-qwen-runtime.md) | OSS 모델 연결과 전환 안내 |
| [Wiki v5 작성과 원문 대조](../spec.md#91-기본-ai-구성과-검수) | 작성 도구, 체크포인트, 토큰 상한, 선택 검수 |
| [검색 벤치마크](search-benchmark.md) | 재현 명령·측정 경계·품질 gate |

## 이력과 참고 자료

- `superpowers/plans/`, `superpowers/specs/`: 날짜별 설계·구현 계획. 폐기된 Source UI, vector 전용 API, 과거 RRF 기본값과 제거된 smoke 명령이 포함될 수 있습니다. 완료 상태도 작성 당시의 상태입니다.
- [LanceDB 전환 계획](../lancedb-search-migration-plan.md)과 [세부 계획](../lancedb-search-detailed-implementation-plan.md): 2026-08 전환 이력입니다. 현재 순위 정책은 벡터 우선입니다.
- [QS 테스트 기록](../qs-test-spec.md), `qa-*`, 날짜가 붙은 검색·MISRA 보고서: 당시 환경과 결과를 보존합니다. 과거 PASS는 이번 변경의 검증 결과가 아닙니다.
- [코딩 RAG 구현 기록](coding-rag-implementation.md): 2026-09-07의 클라이언트와 별도 Airgap MCP 작업 트리 기록입니다. 외부 저장소 경로와 당시 시간 배분을 현행 설치본의 보장으로 해석하지 않습니다.
- [Wiki v2 구성](knowledge-llm-composition.md), [Wiki v3 호환](knowledge-composition-v3.md), [Wiki v4 호환](knowledge-composition-simple.md), [자동 Wiki 계획](knowledge-auto-wiki-plan.md), [rich import 검증](knowledge-rich-import-validation.md)은 이전 생성·검토 경로와 호환 데이터를 설명합니다.
- [디자인 기준](../design.md)은 작업 시 참조하는 디자인 문맥이며 [디자인 QA](../design-qa.md)와 `design/`, `prototypes/`는 특정 시점의 화면·검증 자료입니다.
- [RAG 학습 리포트](rag-guide/README.md)는 제품 독립적인 교육 자료입니다. 가상의 수치와 권장 설계를 이 앱의 실제 구현·성능으로 사용하지 않습니다.
- [TODO](../todo.md)는 2026-09 검색 개선 작업의 완료 기록입니다. 저장소 전체의 미구현 기능 목록이 아닙니다.

## 변경할 때

동작 변경은 해당 현행 문서에 반영하고 설정 기본값·API path·버전이 바뀌면 `npm run docs:sync`를 실행합니다. `npm run smoke:docs`는 기준표와 코드의 일치, 현행 문서의 로컬 링크·소스 경로·npm 명령·버전을 검사합니다. 자연어 동작 설명은 자동 검사가 의미까지 보장하지 않으므로 기능 smoke와 호출 경로 대조가 함께 필요합니다.

2026-10-17의 대조 범위·수정 사항·검증 한계는 [구현·문서 감사](implementation-doc-audit-2026-10-17.md)에 기록합니다.
