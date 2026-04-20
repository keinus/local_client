# Agentic Knowledge Analysis TODO

## Goal

- 문서 지식 정리용 백그라운드 job을 추가한다.
- 기존 채팅용 단발 RAG 흐름은 유지하고, 별도 analysis 파이프라인으로 분리한다.
- retrieval hit를 한꺼번에 context로 넣지 않고, 작은 subquery 단위로 검색하고 source group 단위로 읽은 뒤 근거를 누적해서 summary/tags/duplicates를 생성한다.
- 결과는 원문 오염 없이 metadata + derived document 형태로 저장한다.
- 작업이 오래 걸려도 괜찮으므로 progress/phase가 UI와 jobs 화면에 보여야 한다.

## Scope

- 1차 MVP 대상: 문서 KB
- 1차 산출물:
  - source별 `analysis_summary`
  - source별 `analysis_tags`
  - source별 `analysis_topics`
  - source별 `analysis_entities`
  - KB 단위 global summary
  - duplicate clusters
  - analysis trace / evidence 저장
- 2차 확장:
  - 코드 KB 분석
  - cross doc/code linking
  - conflict detection / freshness scoring

## Non-Goals

- 실시간 채팅 응답에서 multi-step agentic retrieval을 바로 수행하지 않는다.
- 원문 텍스트 body를 직접 rewrite하지 않는다.
- chunk 하나마다 LLM 호출하는 방식은 사용하지 않는다.

## Design Constraints

- read unit은 기본적으로 `source group` 단위로 한다.
  - 문서: `source_uri`
  - 코드: `repo_rel_path`
- 모든 중간 산출물은 JSON 또는 JSONL로 남긴다.
- 취소 가능해야 한다.
- incremental rerun이 가능해야 한다.
- metadata writeback과 derived doc writeback은 분리 가능한 옵션이어야 한다.

## Implementation Plan

### Phase 1: Config + Job + Storage

- [ ] [src/ragOptions.js](/home/keinus/local_rag/src/ragOptions.js:41)
  - agentic analysis 설정 추가
  - 초안 필드:
    - `agenticAnalysisEnabled`
    - `agenticAnalysisMode` = `off|manual_only|auto`
    - `agenticAnalysisModel`
    - `agenticAnalysisMaxSteps`
    - `agenticAnalysisMaxSources`
    - `agenticAnalysisParallelReads`
    - `agenticAnalysisMaxFollowups`
    - `agenticAnalysisWritebackMode` = `metadata|derived_doc|both`
    - `agenticAnalysisEnableGlobalSummary`
    - `agenticAnalysisEnableDedup`
    - `agenticAnalysisEnableEntities`
    - `agenticAnalysisEnableTopics`
    - `agenticAnalysisSchemaVersion`

- [ ] [src/config.js](/home/keinus/local_rag/src/config.js:18)
  - 새 `rag.agentic*` 설정 검증 추가
  - 범위 제한:
    - `agenticAnalysisMaxSteps`: `1..50`
    - `agenticAnalysisMaxSources`: `1..500`
    - `agenticAnalysisParallelReads`: `1..20`
    - `agenticAnalysisMaxFollowups`: `0..20`
  - `writebackMode`, `mode` enum 검증 추가

- [ ] `src/analysisStore.js` 신규
  - analysis 결과 저장 전용 파일
  - 책임:
    - `analysisJobDir(dataRoot, jobId)`
    - `writePlan(jobId, plan)`
    - `appendTrace(jobId, row)`
    - `appendEvidence(jobId, row)`
    - `writeResult(jobId, result)`
    - `readResult(jobId)`
    - `readTrace(jobId)`
  - 저장 경로:
    - `data/analysis/<job_id>/plan.json`
    - `data/analysis/<job_id>/trace.jsonl`
    - `data/analysis/<job_id>/evidence.jsonl`
    - `data/analysis/<job_id>/result.json`

- [ ] [src/jobManager.js](/home/keinus/local_rag/src/jobManager.js:3)
  - job 진행률 표시 강화를 위해 row 확장
  - 추가 필드:
    - `phase`
    - `progress`
    - `stats`
    - `meta`
  - `setStatus(jobId, status, error, extras)` 형태로 확장하거나 `setProgress()` 추가
  - UI가 폴링할 때 “작업 중”을 구체적으로 보여주기 위한 최소 정보 보장

### Phase 2: Analysis Pipeline Core

- [ ] `src/analysisPlanner.js` 신규
  - 입력:
    - 분석 목표
    - 대상 KB id
    - 전체 source 목록 또는 선택 source 목록
    - ragConfig / upstreamConfig
  - 출력:
    - subquery 목록
    - source selection strategy
    - 목표 coverage
  - 초기 구현:
    - heuristic planner 우선
    - 선택적으로 model planner fallback

- [ ] `src/analysisRetriever.js` 신규
  - 기존 `getDocHits()`를 재사용하되 결과를 context로 조립하지 않고 candidate pool로 축적
  - 역할:
    - subquery별 retrieval
    - source group 기준 dedupe
    - score aggregation
    - coverage 계산
    - follow-up seed 생성
  - 출력:
    - `candidate_groups[]`
    - `retrieval_summary`

- [ ] `src/analysisReader.js` 신규
  - source group을 하나씩 읽고 strict JSON extraction 수행
  - 입력:
    - subquery
    - source group
    - selected excerpts
  - 출력:
    - source별 summary
    - facts
    - tags
    - entities
    - topics
    - followups
    - confidence
  - 구현 포인트:
    - context는 해당 source의 대표 excerpt만 사용
    - 길면 representative snippets만 선택
    - 응답 형식은 schema validation 필수

- [ ] `src/analysisMerger.js` 신규
  - source별 extraction 결과를 병합
  - 역할:
    - tag/topic/entity 집계
    - 사실 클러스터 병합
    - duplicate candidate 생성
    - global summary input 생성
    - coverage 부족 source / followup query 선택

- [ ] `src/analysisWriter.js` 신규
  - 최종 결과를 metadata와 derived doc로 저장
  - 역할:
    - 문서 source metadata writeback
    - global summary derived doc writeback
    - duplicate report derived doc writeback
    - analysis result snapshot 저장

- [ ] `src/workers/analysisWorker.js` 신규
  - 전체 orchestration 담당
  - phase:
    - `planning`
    - `retrieving`
    - `reading`
    - `merging`
    - `writing`
    - `completed`
  - 취소 체크 지점:
    - subquery loop
    - source read loop
    - writeback 직전
  - worker message:
    - `status`
    - `progress`
    - `trace`
    - `result`
    - `error`

### Phase 3: Knowledge Writeback

- [ ] [src/knowledgeManager.js](/home/keinus/local_rag/src/knowledgeManager.js:177)
  - 문서 source summary 반환 구조에 analysis metadata 포함
  - 추가 필드:
    - `analysis_summary`
    - `analysis_tags`
    - `analysis_topics`
    - `analysis_entities`
    - `analysis_job_id`
    - `analysis_updated_at`
    - `duplicate_cluster_id`
    - `duplicate_cluster_size`
  - 리스트 API에서 preview와 함께 analysis summary를 보여줄 수 있도록 확장

- [ ] `src/docAnalysisStore.js` 신규 또는 `knowledgeManager.js` 내부 확장
  - source별 analysis metadata 저장/조회
  - 경로 후보:
    - `data/doc_kb/<kb_id>/analysis-metadata.json`
  - 키는 `source_uri`

- [ ] derived doc 저장 방식 결정 구현
  - `analysis://global-summary/<job_id>`
  - `analysis://duplicates/<job_id>`
  - `analysis://source-summary/<encoded_source_uri>`
  - 기존 doc ingest 경로를 재사용할지, 별도 lightweight write 경로를 둘지 결정

### Phase 4: IPC + UI

- [ ] [src/ipc.js](/home/keinus/local_rag/src/ipc.js:263)
  - 신규 IPC 추가:
    - `job:start-knowledge-analysis`
    - `job:get-analysis-result`
    - `knowledge:list-analysis-results`
    - `knowledge:apply-analysis-writeback` 또는 auto-writeback 옵션
  - payload 예:
    - `kbId`
    - `scope` = `all|selected`
    - `sourceUris[]`
    - `goal`
    - `writebackMode`
    - `includeGlobalSummary`
    - `includeDuplicates`

- [ ] [renderer/app.js](/home/keinus/local_rag/renderer/app.js:1815)
  - 문서 KB 화면에 “지식 정리 시작” 버튼 추가
  - 선택 문서만 정리 / 전체 정리 옵션 제공
  - jobs 패널에서 analysis job phase/progress 노출
  - 완료 후 detail pane 또는 modal에 결과 요약 표시
  - 최소 노출 항목:
    - 현재 phase
    - 처리한 source 수 / 전체 source 수
    - 생성된 태그 수
    - duplicate cluster 수
    - 마지막 업데이트 시간

- [ ] renderer 상태 모델 확장
  - `state.analysisResults`
  - `state.activeAnalysisJobId`
  - `state.analysisPreview`

### Phase 5: Tests + Diagnostics

- [ ] `scripts/smoke-knowledge-analysis.js` 신규
  - fixture 문서 여러 개 ingest
  - analysis job 실행
  - 결과 검증:
    - job completed
    - result.json 존재
    - summary 생성
    - tags 생성
    - duplicate cluster 생성
    - metadata writeback 반영

- [ ] `scripts/debug-knowledge-analysis.js` 신규
  - 특정 job id 또는 KB id 기준으로 trace / evidence / result 확인
  - 용도:
    - planner 출력 확인
    - source별 extraction 확인
    - follow-up loop 확인

- [ ] benchmark 확장
  - 기존 retrieval benchmark와 별도로 analysis benchmark 추가 여부 검토
  - 지표 후보:
    - source coverage
    - duplicate precision
    - tag precision
    - global summary completeness
    - average model calls per source
    - runtime per 100 sources

## Detailed Task Breakdown

### Task Group A: Config and Runtime Contracts

- [ ] `A1` [src/ragOptions.js](/home/keinus/local_rag/src/ragOptions.js:41)에 기본값 추가
  - `defaultRagSettings()`에 agentic analysis 관련 기본값 넣기
  - `normalizeRagSettings()`에 clamp/enum 처리 넣기
  - export된 runtime resolver를 추가할지 결정
  - 완료 조건:
    - `loadRuntimeConfig()`에서 새 필드가 기본값으로 보인다
    - 저장 후 재시작 없이 UI snapshot에서 값이 읽힌다

- [ ] `A2` [src/config.js](/home/keinus/local_rag/src/config.js:18)에 검증 로직 추가
  - `agenticAnalysisMode` enum 검증
  - `agenticAnalysisWritebackMode` enum 검증
  - max step/source/followup/parallel 범위 검증
  - `parallelReads <= maxSources` 같은 상식 검증 추가
  - 완료 조건:
    - invalid config 저장 시 명확한 `invalid_config:` 에러가 난다

- [ ] `A3` renderer admin 설정 화면 반영
  - [renderer/app.js](/home/keinus/local_rag/renderer/app.js:2622) 근처 admin form에 새 필드 추가 위치 설계
  - 최소 1차는 고급 설정 collapse 안에 숨겨도 됨
  - 완료 조건:
    - 설정 저장 후 `config:get`, `config:save` round-trip이 된다

### Task Group B: Persistent Analysis Storage

- [ ] `B1` `src/analysisStore.js` 신규 생성
  - 함수 초안:
    - `analysisRoot(dataRoot)`
    - `analysisJobDir(dataRoot, jobId)`
    - `planPath(dataRoot, jobId)`
    - `tracePath(dataRoot, jobId)`
    - `evidencePath(dataRoot, jobId)`
    - `resultPath(dataRoot, jobId)`
    - `writePlan(...)`
    - `appendTrace(...)`
    - `appendEvidence(...)`
    - `writeResult(...)`
    - `readResult(...)`
  - append는 JSONL 1줄 append 방식 사용
  - write는 atomic rename 사용
  - 완료 조건:
    - job 실행 중 중간 결과가 디스크에 누적된다
    - 앱 재시작 후에도 결과 파일을 읽을 수 있다

- [ ] `B2` trace/evidence row shape 고정
  - `trace.jsonl`와 `evidence.jsonl`에 반드시 들어가야 할 필드 정의
  - 최소 공통 필드:
    - `job_id`
    - `at`
    - `phase`
    - `event`
  - 완료 조건:
    - debug script가 각 줄을 schema-aware하게 읽을 수 있다

- [ ] `B3` `src/docAnalysisStore.js` 신규 생성
  - 경로:
    - `data/doc_kb/<kb_id>/analysis-metadata.json`
    - `data/doc_kb/<kb_id>/analysis-derived.json`
  - 함수 초안:
    - `readDocAnalysisMetadata(dataRoot, kbId)`
    - `writeDocAnalysisMetadata(dataRoot, kbId, map)`
    - `mergeDocAnalysisEntries(dataRoot, kbId, entries)`
    - `listDerivedAnalysisDocs(dataRoot, kbId)`
    - `upsertDerivedAnalysisDoc(dataRoot, kbId, row)`
  - 완료 조건:
    - source별 metadata를 idempotent하게 갱신할 수 있다

### Task Group C: Job and Worker Lifecycle

- [ ] `C1` [src/jobManager.js](/home/keinus/local_rag/src/jobManager.js:3) 확장
  - `startJob()` row에 `phase`, `progress`, `stats`, `meta` 기본값 추가
  - `setStatus()`에서 extras 병합 지원
  - `setProgress(jobId, progress, stats)` 또는 `updateJob(jobId, patch)` 추가
  - 완료 조건:
    - 기존 job 흐름이 깨지지 않고 구 job도 그대로 렌더링된다

- [ ] `C2` worker 공통 progress contract 정의
  - worker message 예:
    - `{ type: 'status', status, phase, progress, stats, meta }`
    - `{ type: 'trace', row }`
    - `{ type: 'result', result }`
    - `{ type: 'error', error }`
  - 완료 조건:
    - IPC 측에서 단일 switch로 처리 가능하다

- [ ] `C3` cancel propagation 설계
  - `jobs.cancelJob(jobId)` 호출 시 worker loop가 중단되도록 `shouldCancel()` 유틸 작성
  - planner/retriever/reader/writer 주요 루프마다 체크
  - 완료 조건:
    - 긴 analysis job 취소 시 `canceled`로 정상 종료

### Task Group D: Planner

- [ ] `D1` `src/analysisPlanner.js` 파일 생성
  - 입력:
    - `goal`
    - `scope`
    - `sourceUris`
    - `sourceRows`
    - `ragConfig`
    - `upstreamConfig`
  - 출력:
    - `plan = { subqueries, selection_strategy, coverage_targets, limits }`

- [ ] `D2` heuristic planner 구현
  - 목표 문구에서 intent 분해:
    - summary
    - tags
    - duplicates
    - topics
    - entities
  - 한국어/영어 키워드 둘 다 지원
  - 기본 subquery 템플릿:
    - 주제/책임
    - 핵심 엔티티
    - 운영 절차
    - 중복/유사 문서
  - 완료 조건:
    - goal 없이도 기본 analysis plan 생성 가능

- [ ] `D3` optional model planner fallback
  - 모델 사용 가능 시 stricter JSON plan 생성
  - 실패 시 heuristic fallback
  - 완료 조건:
    - baseUrl/model/token 미설정이어도 job이 동작한다

### Task Group E: Retriever and Screening

- [ ] `E1` `src/analysisRetriever.js` 생성
  - 기존 `getDocHits()` 재사용
  - subquery별 retrieval 실행
  - 결과를 `candidate_groups`로 변환

- [ ] `E2` source grouping 구현
  - key는 `source_uri`
  - 같은 source의 child hit 여러 개를 그룹으로 병합
  - group 필드 예:
    - `source_uri`
    - `title`
    - `max_score`
    - `hit_count`
    - `query_hits[]`
    - `representative_excerpts[]`
    - `matched_chunk_ids[]`
  - 완료 조건:
    - 동일 source가 여러 subquery에서 나와도 한 group으로 남는다

- [ ] `E3` screening 로직 구현
  - low-value source 제거 기준:
    - fused score 하위권
    - lexical evidence 없음
    - 동일 source 과다 중복
  - diversity 보장:
    - 한 subquery에만 편중되지 않도록 selection 균형화
  - 완료 조건:
    - `maxSources` 제한 내로 안정적으로 잘린다

- [ ] `E4` follow-up seed 생성
  - retrieval 결과에서 coverage gap이 보이면 follow-up query 후보 생성
  - 예:
    - 너무 broad한 주제
    - duplicate 신호 강함
    - entity는 잡히는데 procedure가 안 잡힘
  - 완료 조건:
    - `maxFollowups` 안에서 후속 질의가 dedupe된다

### Task Group F: Reader and Extraction

- [ ] `F1` `src/analysisReader.js` 생성
  - source group을 모델 또는 heuristic으로 읽고 JSON extraction
  - source별 context 조립 함수 포함
  - source group 하나당 최대 read budget 설정

- [ ] `F2` source context builder 구현
  - 입력:
    - representative excerpts
    - preview_text
    - matched sections
  - 출력:
    - 모델 입력용 compact context string
  - 문서 전체를 다 넣지 않고 대표 snippet만 선택
  - 완료 조건:
    - 같은 source라도 입력 길이가 안정적으로 bounded

- [ ] `F3` extraction schema validator 구현
  - 필수 필드:
    - `summary`
    - `facts[]`
    - `tags[]`
    - `topics[]`
    - `entities[]`
    - `followups[]`
    - `confidence`
  - JSON parse 실패 또는 schema mismatch 시 heuristic fallback
  - 완료 조건:
    - malformed model output에도 worker가 죽지 않는다

- [ ] `F4` heuristic reader fallback 구현
  - model unavailable 시 대표 excerpt 기반으로 tags/topics/entities를 규칙 기반 생성
  - 최소 summary는 preview_text에서 생성
  - 완료 조건:
    - 오프라인 환경에서도 smoke가 통과한다

### Task Group G: Merger and Dedup

- [ ] `G1` `src/analysisMerger.js` 생성
  - reader output들을 source별/KB 전체 관점으로 병합
  - 반환:
    - `source_results[]`
    - `global_summary_input`
    - `duplicate_candidates[]`
    - `aggregate_tags`
    - `aggregate_topics`
    - `aggregate_entities`

- [ ] `G2` tag/topic/entity aggregation
  - 빈도 + confidence 기반 정렬
  - normalize:
    - lowercase
    - whitespace compact
    - 중복 제거
  - 완료 조건:
    - 같은 의미의 중복 tag가 과도하게 쌓이지 않는다

- [ ] `G3` duplicate detection 1차 구현
  - source pair similarity 계산:
    - summary 유사도
    - tag/topic overlap
    - representative excerpt overlap
  - 1차는 heuristic clustering으로 충분
  - 출력:
    - `cluster_id`
    - `members`
    - `reason`
    - `confidence`
  - 완료 조건:
    - fixture에서 명백한 중복 1쌍 이상 잡힌다

- [ ] `G4` global summary synthesis input 생성
  - 상위 source summaries와 top tags/topics/entities를 합쳐 global summary용 compact input 생성
  - 완료 조건:
    - 최종 global summary가 원문 전체가 아니라 source summaries 기반으로 생성된다

### Task Group H: Writer and Writeback

- [ ] `H1` `src/analysisWriter.js` 생성
  - `writeResultSnapshot()`
  - `writeMetadata()`
  - `writeDerivedDocs()`
  - `writeAll()`

- [ ] `H2` metadata writeback 구현
  - [src/docAnalysisStore.js](/home/keinus/local_rag/src/docAnalysisStore.js:1) 또는 신규 파일에 source별 entry upsert
  - merge 정책:
    - `analysis_*` 필드는 overwrite
    - 기존 수동 tags가 있다면 `analysis_tags`와 분리 저장
  - 완료 조건:
    - knowledge list에서 analysis 필드가 조회된다

- [ ] `H3` derived document manifest/write 구현
  - 종류:
    - global summary
    - duplicate report
    - optional source summary docs
  - `analysis://...` URI 규칙 고정
  - 완료 조건:
    - 같은 job rerun 시 duplicate derived entry가 무한 증식하지 않는다

- [ ] `H4` writeback mode 반영
  - `metadata`
  - `derived_doc`
  - `both`
  - 완료 조건:
    - 설정/요청 payload에 따라 일부만 저장 가능

### Task Group I: Worker Orchestration

- [ ] `I1` `src/workers/analysisWorker.js` 생성
  - 단계별 함수 호출 순서:
    - load targets
    - plan
    - retrieve
    - read
    - merge
    - write
  - 각 phase 시작/종료마다 `status`와 `trace` 송신

- [ ] `I2` source loading 구현
  - 대상 source 목록을 [src/knowledgeManager.js](/home/keinus/local_rag/src/knowledgeManager.js:177) 기반으로 읽기
  - `scope=all|selected` 처리
  - source별 preview/content/title/tags 확보
  - 완료 조건:
    - source selection이 UI payload와 일치

- [ ] `I3` iteration loop 구현
  - 초기 plan으로 retrieval
  - candidate 읽기
  - coverage 부족 시 follow-up retrieval
  - `maxSteps` 도달 시 종료
  - 완료 조건:
    - 무한 루프 없이 deterministic하게 끝난다

- [ ] `I4` failure isolation 구현
  - 특정 source read 실패 시 job 전체 실패가 아니라 source-level error 누적
  - 결과 stats에 `failed_sources` 기록
  - 완료 조건:
    - 일부 source가 깨져도 job 전체는 완료 가능

### Task Group J: IPC and Main Process Integration

- [ ] `J1` [src/ipc.js](/home/keinus/local_rag/src/ipc.js:263)에 worker launcher 추가
  - `startAnalysisWorker(jobData, onMessage, onError, onExit)` 구현
  - `activeWorkerByJobId` 재사용

- [ ] `J2` `job:start-knowledge-analysis` 구현
  - payload 검증
  - target KB 확인
  - job 생성
  - worker 시작
  - worker 메시지를 jobs row와 analysisStore에 반영
  - 완료 조건:
    - renderer에서 job 시작 후 job id를 받는다

- [ ] `J3` 조회용 IPC 추가
  - `job:get-analysis-result`
  - `knowledge:list-analysis-results`
  - `knowledge:get-analysis-trace`
  - 완료 조건:
    - 완료 후 UI에서 result/trace를 볼 수 있다

### Task Group K: UI and UX

- [ ] `K1` [renderer/app.js](/home/keinus/local_rag/renderer/app.js:1815) 문서 KB 화면에 action 추가
  - 전체 정리 버튼
  - 선택 항목만 정리 버튼
  - goal 입력 필드 또는 presets 추가
  - 완료 조건:
    - 문서 화면에서 job 시작 가능

- [ ] `K2` jobs 패널 렌더링 확장
  - `phase`
  - `progress.current/total`
  - `stats.read_groups`
  - `stats.followups`
  - 마지막 처리 source
  - 완료 조건:
    - “작업 중”이 단순 queued/running이 아니라 구체적으로 보인다

- [ ] `K3` analysis result preview UI 추가
  - 완료 job에서:
    - global summary
    - top tags
    - duplicate cluster 수
    - source별 summary 일부
  - 상세 trace는 collapse/details로 숨김
  - 완료 조건:
    - 결과 확인에 별도 파일 열람이 필수는 아니다

- [ ] `K4` status polling 정리
  - 기존 jobs poll 루프 재사용
  - active analysis job 있으면 상세 결과도 주기적으로 갱신
  - 완료 조건:
    - 새로고침 없이 상태가 갱신된다

### Task Group L: Tests and Tooling

- [ ] `L1` `scripts/fixtures/knowledge-analysis/` 신규 fixture 추가
  - 중복 문서 2~3개
  - 주제가 섞인 문서 3~5개
  - 태그 추출이 쉬운 운영 문서 포함

- [ ] `L2` `scripts/smoke-knowledge-analysis.js` 구현
  - fixture ingest
  - analysis job 시작
  - 완료 polling
  - assertions:
    - result file 존재
    - metadata writeback 존재
    - duplicates 존재
    - global summary 존재

- [ ] `L3` `scripts/debug-knowledge-analysis.js` 구현
  - `--job-id`
  - `--kb-id`
  - `--trace`
  - `--result`
  - `--source-uri`
  - 완료 조건:
    - trace와 evidence를 CLI에서 빠르게 확인 가능

- [ ] `L4` 문서화
  - README 또는 manual에:
    - analysis job 목적
    - writeback 정책
    - 오프라인 fallback
    - 취소 방법
  - 완료 조건:
    - 운영자가 새 기능을 문서만 보고 사용할 수 있다

## Function Signature Draft

### `src/analysisPlanner.js`

```js
async function buildAnalysisPlan({
  goal,
  scope,
  sourceRows,
  ragConfig,
  upstreamConfig
}) {}
```

### `src/analysisRetriever.js`

```js
async function retrieveAnalysisCandidates({
  dataRoot,
  kbId,
  subqueries,
  maxSources,
  ragConfig,
  upstreamConfig,
  docStoreMode
}) {}
```

### `src/analysisReader.js`

```js
async function readSourceGroup({
  sourceGroup,
  subquery,
  ragConfig,
  upstreamConfig
}) {}
```

### `src/analysisMerger.js`

```js
function mergeAnalysisEvidence({
  sourceRows,
  evidenceRows,
  ragConfig
}) {}
```

### `src/analysisWriter.js`

```js
async function writeAnalysisOutputs({
  dataRoot,
  kbId,
  jobId,
  result,
  writebackMode
}) {}
```

## Acceptance Criteria

- [ ] analysis job을 시작하면 jobs 패널에 `planning -> retrieving -> reading -> merging -> writing` 순서가 보인다.
- [ ] analysis job이 오래 걸려도 UI가 멈추지 않는다.
- [ ] 중간 trace/evidence/result가 디스크에 저장된다.
- [ ] source별 summary/tags/topics/entities가 metadata로 기록된다.
- [ ] global summary와 duplicate report가 derived doc 또는 manifest로 기록된다.
- [ ] 일부 source read 실패가 전체 job 실패로 전파되지 않는다.
- [ ] job cancel이 동작한다.
- [ ] 오프라인/heuristic fallback으로도 smoke가 통과한다.

## Execution Flow Draft

1. 사용자가 KB 전체 또는 선택 source에 대해 analysis job 시작
2. planner가 목표를 subquery 목록으로 분해
3. retriever가 subquery별 candidate source groups 생성
4. screening으로 읽을 source groups를 제한
5. reader가 source group 단위로 JSON extraction 수행
6. merger가 facts/tags/topics/entities/duplicates 병합
7. 필요 시 follow-up query를 추가로 1~N회 수행
8. writer가 metadata / derived docs / result snapshot 저장
9. job 완료 후 UI에 결과 표시

## Data Schema Draft

### 1. Job Payload

```json
{
  "job_id": "uuid",
  "kind": "knowledge_analyze",
  "payload": {
    "kb_id": "default",
    "scope": "all",
    "source_uris": [],
    "goal": "문서 KB 전체를 요약/태그/중복 기준으로 정리",
    "writeback_mode": "both"
  },
  "status": "running",
  "phase": "reading",
  "progress": {
    "current": 12,
    "total": 47,
    "unit": "source_groups"
  },
  "stats": {
    "subqueries": 5,
    "retrieved_groups": 47,
    "read_groups": 12,
    "followups": 1
  }
}
```

### 2. `plan.json`

```json
{
  "schema_version": 1,
  "job_id": "uuid",
  "kb_id": "default",
  "goal": "문서 KB 전체를 요약/태그/중복 기준으로 정리",
  "scope": "all",
  "targets": {
    "source_count": 123
  },
  "subqueries": [
    {
      "id": "sq-1",
      "text": "문서 주제와 핵심 책임",
      "purpose": "topic_extraction",
      "priority": 1
    },
    {
      "id": "sq-2",
      "text": "중복되거나 거의 같은 문서",
      "purpose": "duplicate_detection",
      "priority": 2
    }
  ],
  "limits": {
    "max_steps": 10,
    "max_sources": 200,
    "parallel_reads": 4
  }
}
```

### 3. `trace.jsonl`

```json
{"at":"2026-04-20T15:00:00.000Z","phase":"planning","event":"plan_created","subquery_count":5}
{"at":"2026-04-20T15:00:02.000Z","phase":"retrieving","event":"subquery_done","subquery_id":"sq-1","candidate_groups":23}
{"at":"2026-04-20T15:00:05.000Z","phase":"reading","event":"source_read","source_id":"doc:paste://runbook-auth","confidence":0.84}
{"at":"2026-04-20T15:00:12.000Z","phase":"merging","event":"followup_added","query":"auth token ttl","reason":"coverage_gap"}
```

### 4. `evidence.jsonl`

```json
{
  "job_id": "uuid",
  "source_id": "doc:paste://runbook-auth",
  "source_uri": "paste://runbook-auth",
  "subquery_id": "sq-1",
  "summary": "이 문서는 인증 토큰 저장과 갱신 흐름을 설명한다.",
  "facts": [
    {
      "claim": "토큰은 로컬 캐시에 저장된다.",
      "citations": ["D3"],
      "confidence": 0.89
    }
  ],
  "tags": ["auth", "token", "cache"],
  "topics": ["authentication", "credential lifecycle"],
  "entities": ["provider token", "cache file"],
  "followups": ["token ttl", "cache invalidation"],
  "confidence": 0.84
}
```

### 5. `result.json`

```json
{
  "schema_version": 1,
  "job_id": "uuid",
  "kb_id": "default",
  "completed_at": "2026-04-20T15:01:00.000Z",
  "goal": "문서 KB 전체를 요약/태그/중복 기준으로 정리",
  "summary": {
    "global_summary": "KB는 인증, 배포, 운영 절차를 중심으로 구성되어 있다.",
    "top_topics": ["authentication", "deployment", "ops"],
    "top_entities": ["provider token", "Open WebUI", "cache path"]
  },
  "sources": [
    {
      "source_uri": "paste://runbook-auth",
      "analysis_summary": "인증 토큰 저장/만료/갱신 절차를 설명하는 운영 문서.",
      "analysis_tags": ["auth", "token", "ops"],
      "analysis_topics": ["authentication", "operations"],
      "analysis_entities": ["provider token", "cache file"],
      "confidence": 0.84,
      "citations": ["D1", "D3"]
    }
  ],
  "duplicates": [
    {
      "cluster_id": "dup-1",
      "members": ["file:///docs/auth.md", "paste://runbook-auth"],
      "reason": "high semantic overlap",
      "confidence": 0.91
    }
  ],
  "stats": {
    "source_count": 123,
    "read_count": 47,
    "followup_queries": 2,
    "model_calls": 51
  }
}
```

### 6. Document Analysis Metadata

파일 후보: `data/doc_kb/<kb_id>/analysis-metadata.json`

```json
{
  "paste://runbook-auth": {
    "analysis_job_id": "uuid",
    "analysis_updated_at": "2026-04-20T15:01:00.000Z",
    "analysis_summary": "인증 토큰 저장/만료/갱신 절차를 설명하는 운영 문서.",
    "analysis_tags": ["auth", "token", "ops"],
    "analysis_topics": ["authentication", "operations"],
    "analysis_entities": ["provider token", "cache file"],
    "duplicate_cluster_id": "dup-1",
    "duplicate_cluster_size": 2,
    "confidence": 0.84
  }
}
```

### 7. Derived Document Manifest

파일 후보: `data/doc_kb/<kb_id>/analysis-derived.json`

```json
[
  {
    "source_uri": "analysis://global-summary/uuid",
    "title": "Knowledge Analysis Global Summary",
    "source_type": "analysis",
    "job_id": "uuid",
    "kind": "global_summary"
  },
  {
    "source_uri": "analysis://duplicates/uuid",
    "title": "Knowledge Analysis Duplicate Report",
    "source_type": "analysis",
    "job_id": "uuid",
    "kind": "duplicate_report"
  }
]
```

## Writeback Policy

- 기본 정책:
  - 원문 body는 수정하지 않는다.
  - source metadata에 analysis 결과를 기록한다.
  - 긴 결과물은 derived doc로 따로 저장한다.
- 허용 writeback:
  - tags overwrite 또는 merge
  - analysis summary 저장
  - duplicate cluster metadata 저장
- 비허용 writeback:
  - 원문 본문 자동 rewrite
  - citation 없는 사실을 원문으로 재주입

## Suggested MVP Cut

- [ ] 문서 KB만 지원
- [ ] heuristic planner
- [ ] source group 단위 read
- [ ] summary/tags/duplicates만 생성
- [ ] metadata + derived doc writeback
- [ ] jobs 화면에 phase/progress 표시

## Rollout Order

1. config + store + job progress 확장
2. analysis worker 최소 루프 구현
3. metadata writeback
4. UI 시작 버튼 + 상태 표시
5. smoke test
6. dedup/global summary 고도화
7. 코드 KB 확장
