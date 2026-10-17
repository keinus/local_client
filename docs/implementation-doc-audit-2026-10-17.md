# 구현·문서 대조 (2026-10-17)

기준은 검토 시작 시 `main`의 `188b9db`, 패키지 `0.7.0`이다. 시작 작업 트리는 깨끗했다. 문서와 회귀 검사 기준을 현재 동작에 맞추고, 검증 중 재현된 Windows 프로세스 종료와 비교용 RRF graph 후보 누락 결함도 수정했다.

## 검토 범위와 방법

검토 시작 시 runtime prompt/번들 skill을 제외한 추적 Markdown 144개를 목록화하고 npm 명령·로컬 링크를 검사했다. 루트 제품 문서와 현행 기능별 문서는 호출 경로·설정·상태 계약에 대조했다. 날짜별 설계·QA·벤치마크 기록과 제품 독립적인 RAG 교육 자료는 현행 사양과 분리했다. 과거 실행 결과를 현재 PASS로 고치거나 삭제하지 않는다.

| 영역 | 확인한 구현 경계 | 문서 |
| --- | --- | --- |
| 시작·저장·보안·종료 | `main.ts`, `preload.ts`, `src/paths.ts`, `src/secretStore.ts`, `src/runtimeState.ts`, IPC와 lifecycle smoke | README, spec, manual |
| 설정·모델·Provider | `src/config.ts`, `src/apiPaths.ts`, `src/modelGenerationSettings.ts`, `src/providerServer.ts`, `src/provider/routes/restRoutes.ts`, upstream client·변환 smoke | runtime-reference, spec, manual |
| Wiki·검색·색인 | `src/wikiStore.ts`, `src/wikiSearchStore.ts`, `src/wikiSearchFusion.ts`, projection·embedding host | rag, spec, manual, prd |
| 공통 RAG·예산 | `src/ragPreparationService.ts`, `src/workers/ragWorker.ts`, `src/ragContextBudget.ts`, `src/ragPromptBudget.ts`, `src/contextAssembler.ts` | rag, spec, manual |
| Wiki 작성·검수·복원 | `src/knowledge/`, `src/ipc/registerKnowledgeImportIpc.ts`, `renderer/features/knowledge/`, 구성·workspace·ZIP smoke | spec, manual, knowledge-composition-v3 |
| Agentic·SSH·MCP | runtime·run coordinator·toolsets·MCP 도구·config·SSH backend와 관련 smoke | spec, mcp_prd, Agentic 정책 문서 |
| Renderer·Chat·Admin | `renderer/app.ts`, `state.ts`, `features/`, `shared/`, 구조·runtime·UI smoke | README, spec, manual |
| 빌드·배포·검증 | `package.json`, `tsconfig.json`, builder wrapper, `scripts/smoke-all.ts` | docs/testing, runtime-reference, spec |

이는 모든 소스 행의 독립적인 정확성 증명이나 보안 감사가 아니다. 공개 진입점과 공용 정책의 연결, 현행 문서의 동작 주장, 저장소 회귀 검사를 중심으로 수행한 전 영역 대조다. 연결된 별도 Airgap MCP·Serena 저장소의 구현을 수정하거나 배포하지 않았다.

## 발견한 불일치와 수정

| 불일치 | 확인 근거 | 수정 |
| --- | --- | --- |
| 현재 버전이 0.6.23, 기준일이 8월로 남음 | `package.json` 0.7.0 | README·PRD·spec·manual 기준 갱신 |
| RRF가 기본 검색이라고 설명 | `defaultConfig`, `wikiSearchFusion` | 벡터 20 + BM25 2 + 직접 링크 graph 3, RRF 비교 모드 명시 |
| Top-K 20, MCP timeout 8000, graph 후보 60, ANN refine 2 | config·ragOptions·search store | 25 / 1900ms / 10 / 10으로 갱신 |
| ANN 실패 때도 기본 graph 확장한다고 설명 | 유효 벡터 seed를 요구하는 graph 경로 | BM25/exact/n-gram 복구와 graph 생략 명시 |
| 별도 RAG worker와 순차 MCP 검색을 현재 경로로 설명 | Provider/IPC → `prepareRag` → `buildRagResult` | 직접 함수 호출, Wiki/MCP 병렬 실행, deadline 한계 명시 |
| 일반 Chat RAG에 고정 문자·byte fitting을 적용한다고 설명 | `ragContextOnly`, `fitRagBodyToContextWindow` | 토큰 예산, 비-RAG byte 예산, Agentic 1 MiB를 분리 |
| 문서 전체 context와 향후 chunk 도입을 설명 | `wikiDocToDocHit`의 `chunk_group`·`retrieval_text` | 현재 matched-chunk 묶음과 순서 보존 명시 |
| 큰 RAG stream을 JSON 호출 후 replay한다고 설명 | Provider의 `upstream_stream`와 합성 streaming | 실시간 최종 토큰·그룹 처리 heartbeat 명시 |
| Source 관리·승격을 현재 사용자 절차로 설명 | 공통 Wiki 편집기·snapshot IPC | 작성/가져오기/AI 정리/명시 저장과 legacy 호환 구분 |
| Agentic은 도구 호출 때만 RAG를 한다고 설명 | `prepareTurnRag` | 새 턴 첫 모델 호출 전 검색과 승인 재개 시 재사용 명시 |
| 데스크톱 Agentic이 Provider SSE로 시작한다고 설명 | `desktopRunCoordinator`·start/resume IPC | 데스크톱 IPC와 외부 Provider 경로 분리 |
| 도구명이 memory_read/write, delegate로 남음 | `src/agentic/toolsets.ts` | memory, session_read, delegate_task와 지연 도구 검색 반영 |
| MCP 전체 schema와 모든 bridge 상시 노출로 설명 | mcpTools·mcpToolSearch | tool_search, 12개/6000토큰 상한, capability별 bridge 명시 |
| renderer가 단일 app.ts라는 설명 | state/features/shared 구조 | 구현 완료한 모듈 분리 반영 |
| 갱신 필요 옵션으로 conflict도 포함한다고 설명 | `wikiSearchStore`의 conflict 제외 | conflict는 opt-in 상태에서도 제외 명시 |
| Provider 인증·release 파일명 범위가 모호함 | REST handler·package build·AGENTS | models/chat Bearer와 Wiki loopback·Authorization 거부 구분, builder/호환 asset 이름 구분 |
| Node 20 지원과 runtime benchmark 재색인 설명 | 잠금 의존성 engines·benchmark CLI | Node 22.13/24 이상과 기존 색인·정답 case 입력 명시 |
| 과거 계획·QA가 현재 지침처럼 읽힘 | 날짜별 계획과 폐기된 smoke 명령 | docs/README·testing 추가와 이력 안내 |
| Windows 취소·timeout이 종료 확인 전에 실패하거나 시작 중 취소를 먼저 반환함 | terminal/process lifecycle 재현 및 약 5초 걸린 taskkill | taskkill 완료 뒤 종료 대기를 시작하고 background 등록 중 취소도 cleanup을 await |
| 비교용 RRF graph에서 시스템 backlink가 seed 후보 한도를 소진함 | Wiki query fixture의 index/log 링크가 실제 Wiki 링크보다 먼저 집계됨 | layer·freshness 필터를 통과한 후보만 quota에 포함하도록 수정 |

## 회귀 검사 기준 보정

- 렌더러 구조 검사: 프로젝트 header/identity, Admin interaction, Wiki 복원·삭제·검토 이력 모듈의 실제 공개 API와 의존성을 반영했다. exact contract와 금지 의존성 검사는 유지한다.
- Agentic 이벤트 검사: 실제 keydown/paste capture listener를 검사한다. 기능 이벤트·중복 바인딩 검사는 유지한다.
- Agentic 입력창 검사: textarea 시절의 60px/400px·host overflow 가정 대신 compact editor의 48px/120px와 내부 문서의 실제 스크롤을 검사한다.
- Qwen 메시지 검사: 현재 사용자 턴의 reasoning 보존과 다음 사용자 턴에서의 제거를 각각 검사한다.
- Knowledge RAG UI 검사: 삭제된 구형 editor selector를 공통 Wiki 편집기 필드·저장 완료 화면으로 교체한다. 필터와 무관하게 선택한 문서를 편집하는지, 다른 문서를 바꾸지 않는지, 검색 모드 전환 시 query/page를 유지하는지 검사한다.
- Knowledge 리더·카탈로그 검사: Wiki 전용 화면과 현재 3개 열을 검사한다. 스크롤 복원 fixture의 focus가 검증 직전에 스크롤을 0으로 바꾸지 않도록 `preventScroll`을 사용한다.
- Wiki query 검사: 기본 vector-first의 ANN 없는 fallback은 graph를 생략하고, weighted RRF 비교 모드에서는 lexical seed graph를 검사한다.
- 프로세스 종료 검사: 기존 실제 process tree 종료 검사를 유지하고, taskkill 소요 시간이 종료 대기보다 긴 상황을 별도의 결정적 회귀 검사로 추가했다. terminal과 approval replay 호출자는 비동기 background 등록을 기다린다.
- `smoke:docs`를 추가하여 생성 기준표·현행 링크·소스 경로·npm 명령·버전의 재발 불일치를 검사하고 `smoke:all`에 포함한다. 자연어 설명의 의미까지 자동 검증하는 도구는 아니다.

## 실행 검증

검토 중 `npm run smoke:all`은 오래된 renderer 구조 계약에서 처음 중단됐다. 나머지 범위를 빠뜨리지 않기 위해 같은 suite 목록을 순차 실행해 개별 결과를 수집하고 발견한 실패를 따로 재검증했다. 상세 실행 로그는 로컬 `output/doc-audit/`에 있으며, 이 디렉터리는 생성 산출물로 커밋하지 않는다.

| 검사 | 결과 |
| --- | --- |
| `npm.cmd run build` | TypeScript·license 생성·renderer bundle 통과. 마지막 검색 변경 뒤 `build:node`도 통과 |
| 기존 전체 suite 188종 순차 실행 | 최초 179 PASS / 9 FAIL. 9개 실패 모두 수정 후 개별 재검증 PASS |
| 신규 문서·프로세스 종료 검사 | `smoke-doc-contracts`, `smoke-agentic-process-termination` PASS. 현재 `smoke:all` 목록은 190종 |
| 종료 코드 변경 영향 | terminal/process lifecycle와 approval resume·continuation·safety PASS |
| 검색 코드 변경 영향 12종 | rag-graph, agentic-rag, agentic-rag-parity, agentic-rag-pagination, mcp-rag, wiki-search-hydration, wiki-search-fusion-integration, embedding-host-rpc, wiki-rag-worker, search-deadline, rag-vector-first, search-benchmark 모두 PASS |
| 전체 목록 밖 제품 정책 3종 | model-generation-settings, admin-product-flow, knowledge-product-flow PASS |
| 변경 형식 | `git diff --check` PASS |

9개 재검증 항목은 renderer-module-runtime, knowledge-rag-search-ui, openai-message-transform, agentic-terminal-process, agentic-rendering, agentic-process-lifecycle, wiki-query, knowledge-library-reader-ui, knowledge-living-catalog-ui다. RAG 편집·저장과 데스크톱/모바일 화면, 카탈로그 왕복·스크롤·포커스, Agentic 입력창·진행 이벤트를 실제 Electron으로 검사했다. 원본 결과는 `suite-results.json`, 후속 묶음은 `recheck-results.json`·`search-results.json`, 마지막 query/UI 결과는 `final-query.log`·`final-rag-ui.log`에 보존했다. 수정 이후에는 영향 검사와 실패 항목을 재실행했으며 전체 190종을 하나의 `smoke:all` 명령으로 다시 실행한 결과는 아니다.

실제 외부 LLM/Open WebUI 호출, 실제 SSH host, Windows 설치·업그레이드/Release 업로드와 Linux 실행은 이번 자동 검증 범위에 포함하지 않는다. 새 성능 benchmark를 실행하지 않았으므로 문서에 보존된 품질·지연 수치를 이번 작업의 측정 결과로 주장하지 않는다.
