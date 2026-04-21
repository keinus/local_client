# Local RAG Electron Product

Electron 기반 로컬 RAG 클라이언트 + 로컬 OpenAI 호환 Provider Product입니다.

기준 문서:
- `prd.md`
- `api-contract.md`
- `manual.md`

## 핵심 기능

- Electron 보안 기본값 적용
  - `contextIsolation=true`
  - `nodeIntegration=false`
  - `sandbox=true`
  - `webSecurity=true`
- 데이터 저장 경로 고정
  - `dirname(process.execPath)/data`
- Provider 서버
  - `POST /v1/chat/completions`
  - Bearer 인증
  - `stream=false` JSON, `stream=true` SSE
  - RAG 주입(Mode-R) 기본 활성
  - 옵션형 로컬 rate limit (`provider.rateLimitRpm`)
- Doc KB
  - LanceDB dense 인덱스 + JSON fallback
  - SQLite FTS5 sparse 인덱스 + hybrid 검색 상태를 런타임/UI에서 노출
  - 입력: text/file/url (+ optional tags)
  - URL 제한: redirect 5회, connect 5s, read 30s, 20MB
  - HTML 텍스트 추출, PDF 차단
  - parent/child chunking + contextualized retrieval text 저장
- Code KB
  - JSON dense vector + SQLite FTS5(`code_fts`, `code_tri`)
  - manual code + indexed repo 동시 지원
  - 증분 인덱싱(신규/변경/삭제/무변경)
- Retrieval 품질 경로
  - 기본 embedding provider: `builtin_nomic`
  - 기본 embedding model: `nomic-ai/nomic-embed-text-v1.5`
  - embedding 실패 정책: `strict|fallback_to_builtin`
  - 번들 포함된 ONNX(`uint8`)를 `Transformers.js + onnxruntime-node`로 CPU 실행
  - 기본 contextualization provider: `heuristic`
  - 기본 reranker / query expansion provider: `openai_compatible`
  - reranker / query expansion model을 비우면 upstream 기본 모델 사용
  - query routing + adaptive hybrid fusion + selective query expansion
  - 실제 reranker / query expansion provider 경로 + heuristic fallback metadata
  - Unicode-aware 한국어/멀티링구얼 query normalization
  - matched-child 중심 문서 packing + reindex required 상태 노출
- Worker Thread 분리
  - doc ingest worker
  - code index worker
  - rag worker
- 설정/히스토리/로그
  - 설정: `data/app-config.json`
  - 히스토리: `data/chat-history.json`
  - 로그 회전: `20MB x 5`

## 구현된 RAG 기술 상세

### 1. 전체 파이프라인

현재 RAG 경로는 아래 순서로 동작합니다.

1. 지식 수집
   - 문서: paste / local file / URL
   - 코드: manual snippet / repository index
2. 구조 기반 chunking
3. contextualization으로 retrieval 전용 텍스트 생성
4. embedding + sparse index 생성
5. dense/sparse hybrid retrieval
6. query expansion, reranking, no-answer suppression
7. context budget packing 후 Provider 업스트림 호출에 주입

문서 인입, 코드 인덱싱, 검색 주입은 각각 worker thread(`docIngestWorker`, `codeIndexWorker`, `ragWorker`)로 분리되어 UI와 Provider 요청을 막지 않도록 구성되어 있습니다.

### 2. 문서 RAG

- 입력 경로
  - `paste`: 즉시 본문을 chunking/embedding 합니다.
  - `file`: 현재 구현상 `.txt`, `.md`, `.markdown`만 허용합니다.
  - `url`: redirect 5회, connect timeout 5초, read timeout 30초, 최대 20MB 제한으로 수집합니다.
  - `text/html`, `application/xhtml+xml`은 `<script>`, `<style>`, `<noscript>` 등을 제거한 뒤 title/body 텍스트를 추출합니다.
  - PDF는 차단합니다.
- 구조 인식 chunking
  - Markdown heading, list, code fence, table, paragraph를 먼저 구조 블록으로 파싱합니다.
  - 그 뒤 section 단위로 묶어서 parent/child 2단계 chunk를 만듭니다.
  - parent chunk 기본값: target `900` tokens, max `1400` tokens, max `6400` chars
  - child chunk 기본값: target `520` tokens, max `720` tokens, max `3200` chars, overlap `15%`
  - 각 child에는 `prev_chunk_id`, `next_chunk_id`, `start_offset`, `end_offset`, `start_line`, `end_line`이 기록됩니다.
- contextualization
  - 기본값은 heuristic contextualizer입니다.
  - 문서 title, section path, parent summary, chunk summary를 합쳐 `retrieval_text`를 만듭니다.
  - 필요하면 OpenAI-compatible chat completion 경로를 contextualizer로 사용할 수 있습니다.
  - 결과는 KB별 contextualization cache에 저장되어 같은 chunk를 반복 생성하지 않도록 되어 있습니다.
- 저장 구조
  - 항상 JSON snapshot(`chunks.json`, `parents.json`)이 유지됩니다.
  - dense backend는 LanceDB `doc_chunks` 테이블을 우선 사용합니다.
  - LanceDB를 쓸 수 없거나 `json_only` 모드면 JSON 벡터를 cosine similarity로 직접 검색합니다.
  - sparse backend는 SQLite FTS5를 사용하고, unavailable이면 JSON lexical fallback으로 내려갑니다.
- retrieval packing
  - 문서 hit는 matched child를 중심으로 이전 sibling, 다음 sibling, parent summary를 붙여서 확장합니다.
  - 그 다음 parent 기준으로 collapse하여 긴 문서 전체가 아니라 매치 구간 중심의 컨텍스트만 upstream에 전달합니다.

### 3. 코드 RAG

- 지식 소스
  - manual code snippet을 직접 저장할 수 있습니다.
  - local repository를 인덱싱할 수 있습니다.
  - manual code는 내부적으로 `manual://<codeKbId>` pseudo repo로 취급되어 repo index와 같은 retrieval 경로를 탑니다.
- repository 인덱싱
  - 포함 확장자: `.py`, `.js`, `.ts`, `.java`, `.kt`, `.go`, `.rs`, `.cpp`, `.c`, `.h`, `.cs`, `.sql`, `.yaml`, `.yml`, `.toml`, `.json`, `.xml`, `.ini`, `.sh`, `.ps1`, `.bat`, `.cmd`, `.md`
  - 제외 디렉터리: `.git`, `node_modules`, `dist`, `build`, `target`, `out`, `venv`, `.venv`, `__pycache__`
  - 파일 크기 `2MB` 초과는 건너뜁니다.
  - SHA-256 + manifest 기반으로 신규/변경/삭제/무변경을 판별하는 증분 인덱싱을 수행합니다.
- semantic code chunking
  - 함수, 클래스, import, heading, code fence 같은 경계를 우선 boundary로 삼습니다.
  - 기본 chunk 크기: target `80` lines, max `140` lines, overlap `12` lines
  - 각 chunk에 `symbols`, `file_summary`, `repo_rel_path`, `language`를 붙여 retrieval에 사용합니다.
- contextualization/embedding
  - 코드 chunk는 repo 상대 경로, 절대 경로, language, symbols, file summary, chunk purpose를 합친 `retrieval_text`를 생성합니다.
  - dense vector는 JSON snapshot에 항상 저장됩니다.
  - manual code도 같은 contextualization + embedding 경로를 사용하고 SQLite sparse index에도 동기화됩니다.
- sparse retrieval
  - SQLite FTS5 `code_fts`와 trigram 기반 `code_tri`를 함께 사용합니다.
  - path, symbol, snippet 신호를 함께 사용해 exact match와 partial match를 동시에 잡습니다.

### 4. Retrieval 오케스트레이션

- query normalization / classification
  - 모든 query는 Unicode NFKC 정규화, 소문자화, 공백 정리, 한/영 저신호 토큰 제거를 거칩니다.
  - identifier split(`fooBar`, `foo_bar`, `a/b/c.js`)과 char n-gram을 함께 사용합니다.
  - query는 `semantic-local`, `keyword`, `code-symbol`, `multi-hop`, `global/theme`로 분류됩니다.
  - 분류 결과에 따라 dense/sparse 가중치와 candidate mix가 달라집니다.
- embedding
  - 기본 dense embedding provider는 `builtin_nomic`입니다.
  - 번들 모델은 `nomic-ai/nomic-embed-text-v1.5`의 `onnx/model_uint8.onnx`입니다.
  - embedding endpoint는 base URL에서 `/v1/embeddings`, `/api/v1/embeddings` 등을 자동 추론합니다.
  - 실패 정책이 `fallback_to_builtin`이면 builtin lexical embedding으로 자동 전환됩니다.
  - builtin nomic embedding은 `search_document:` / `search_query:` prefix를 붙여 mean pooling 후 layer norm + L2 normalize를 적용합니다.
  - builtin lexical embedding은 fallback/호환 경로로 남아 있습니다.
  - legacy hash embedding도 하위 호환용으로 남아 있습니다.
- candidate 생성과 hybrid fusion
  - dense/sparse 후보 수는 `denseCandidateMin/Max`, `sparseCandidateMin/Max` 범위에서 query와 Top-K에 맞게 자동 조정됩니다.
  - dense rank와 sparse rank는 weighted Reciprocal Rank Fusion(RRF, `k=60`)으로 합쳐집니다.
  - 문서는 LanceDB + SQLite 조합이 정상 경로이고, 코드는 JSON dense + SQLite sparse 조합이 정상 경로입니다.
  - backend가 빠지면 `degraded_mode`와 `retrieval_warning`가 결과에 남습니다.
- query expansion
  - 모드: `off`, `selective`, `always`
  - `multi-hop`, `global/theme`, 또는 low-confidence retrieval일 때 자동 확장됩니다.
  - heuristic expansion은 identifier split, 한/영 bilingual hint, 구조/흐름 요약형 query, HYDE 유사 보강 query를 생성합니다.
  - OpenAI-compatible query expansion provider를 붙일 수 있고, 실패 시 `strict` 또는 `fallback_to_heuristic` 정책을 택할 수 있습니다.
- reranker
  - 기본적으로 reranker가 활성화되어 있습니다.
  - heuristic reranker는 dense rank, sparse rank, lexical/body/path/symbol match, exact phrase 신호를 함께 사용합니다.
  - OpenAI-compatible chat completion을 JSON reranker로 사용할 수 있습니다.
  - 결과에는 `matched_terms`, `matched_symbols`, `matched_path_tokens`, `retrieval_rationale`, fallback metadata가 함께 남습니다.
- no-answer suppression
  - 상위 결과 3개가 모두 lexical evidence가 약하고 score도 낮으면 빈 결과를 반환합니다.
  - 의미 없는 weak hit를 upstream에 넣지 않기 위한 safety gate입니다.

### 5. Context Assembly와 Provider 주입

- relevance filtering
  - retrieval 결과는 absolute/relative threshold로 한 번 더 걸러집니다.
  - 낮은 score의 doc/code hit는 context에 포함되지 않습니다.
- diversity / budget control
  - 기본 source diversity cap은 `2`입니다.
  - 최종 context 후보 수 기본값은 `12` chunks입니다.
  - 기본 context budget은 총 `24000` chars, 문서 `14000`, 코드 `10000`입니다.
- 문서 우선 packing 순서
  - `Matched chunk -> Previous sibling -> Next sibling -> Parent summary`
  - 길이 제한이 걸리면 매치 중심 excerpt를 우선 보존합니다.
- 주입 형식
  - 최종 컨텍스트는 `[D1]`, `[C1]` 같은 bracketed citation id를 가진 system message로 렌더링됩니다.
  - 이 메시지는 기존 대화의 첫 번째 system message 바로 뒤에 삽입됩니다.
- Provider 연동
  - 로컬 Provider는 OpenAI-compatible `POST /v1/chat/completions`를 제공합니다.
  - `stream=false` JSON, `stream=true` SSE 둘 다 지원합니다.
  - RAG를 끈 요청은 원본 messages를 그대로 upstream에 전달합니다.

### 6. 재색인, 품질 검증, 회귀 방지

- 재색인 감지
  - embedding model/version 또는 contextualization model/version이 바뀌면 기존 문서, manual code, indexed repo가 `reindex_required`로 표시됩니다.
  - 문서는 `refresh_source` 또는 `reembed`, manual code는 `reembed_manual_code`, repo는 `reindex_repo` 전략으로 구분됩니다.
- 스모크 테스트
  - `npm run smoke:doc-hybrid`: 문서 parent/child chunking, LanceDB dense, SQLite sparse, matched-child packing 검증
  - `npm run smoke:code-hybrid`: 코드 hybrid retrieval, path/symbol hit 검증
  - `npm run smoke:doc-reindex`: 문서 재색인 상태 검증
  - `npm run smoke:rag-fallbacks`: reranker/query expansion fallback 정책 검증
  - `npm run smoke:rag-controls`: reranker on/off, bilingual selective expansion 검증
  - `npm run smoke:context`: relevance filtering, deterministic packing, citation context 검증
  - `npm run smoke:knowledge-manage`: manual code / indexed repo 관리 경로 검증
- retrieval benchmark
  - `npm run smoke:rag-benchmark`는 fixture 기반 retrieval benchmark를 수행합니다.
  - 현재 harness는 `recall@20`, `mrr@10`, `ndcg@10`, `pass@10`, `no_answer_precision` 같은 회귀 지표를 기록합니다.
  - 최신 측정값은 `scripts/fixtures/rag-benchmark/latest-result.json`에 저장됩니다.

## 요구사항

- Node.js / npm
- `@lancedb/lancedb` (기본 모드가 required)

## 설치

```bash
npm install
```

## 실행

```bash
npm run start
```

## 데이터 경로

- 루트: `dirname(process.execPath)/data`
- 주요 파일:
  - `data/app-config.json`
  - `data/chat-history.json`
  - `data/secrets/provider_key.bin`
  - `data/secrets/openwebui_token_<profile>.bin`
  - `data/doc_kb/<kb_id>/lancedb/`
  - `data/code_kb/<kb_id>/index.sqlite`
  - `data/logs/`

## 빠른 확인

Provider 키 확인:

```bash
DATA_ROOT=<exe_dir>/data npm run read:provider-key
```

로컬 Provider 스모크:

```bash
PROVIDER_URL=http://127.0.0.1:17373 PROVIDER_KEY=<provider_key> npm run smoke:provider
```

Open WebUI E2E 스모크:

```bash
OPENWEBUI_BASE_URL=http://127.0.0.1:8080 \
OPENWEBUI_TOKEN=<token> \
npm run smoke:openwebui:e2e
```

## 테스트

전체:

```bash
npm run smoke:all
```

개별:

```bash
npm run smoke:provider:validate
npm run smoke:paths
npm run smoke:job-manager
npm run smoke:embedder-doc
npm run smoke:lancedb
npm run smoke:ipc-contract
npm run smoke:electron-security
npm run smoke:history
npm run smoke:config
npm run smoke:logger
npm run smoke:indexer
npm run smoke:kb-reset
npm run smoke:doc-atomic
npm run smoke:doc-reindex
npm run smoke:doc-url-html
npm run smoke:context
npm run smoke:knowledge-manage
npm run smoke:doc-hybrid
npm run smoke:code-hybrid
npm run smoke:rag-benchmark
npm run smoke:rag-fallbacks
npm run smoke:rag-controls
```

## Windows 배포(.exe) 빌드

이 프로젝트는 네이티브 모듈(`better-sqlite3`, `@lancedb/lancedb`)을 **앱에 포함**해서 배포하도록 설정되어 있습니다.

배포 빌드 전제:
- Windows에서 빌드 권장(네이티브 ABI/아키텍처 일치)
- `npm ci` 또는 `npm install`로 의존성 설치
- `postinstall`에서 `electron-builder install-app-deps`가 실행되어 Electron ABI 재빌드
- `build.beforeBuild`(`scripts/electron-before-build.js`)에서 빌드 타깃 기준 LanceDB 네이티브를 자동 선택
  - Windows x64: `@lancedb/lancedb-win32-x64-msvc`
  - Windows arm64: `@lancedb/lancedb-win32-arm64-msvc`
  - Linux x64: `@lancedb/lancedb-linux-x64-gnu`
  - Linux arm64: `@lancedb/lancedb-linux-arm64-gnu`
- `build.afterPack`(`scripts/electron-after-pack.js`)에서 산출물에 타깃 외 LanceDB 네이티브 패키지 제거

빌드 실행:

```bash
npm run dist:win
```

포터블 전용 빌드(설치형 제외):

```bash
npm run dist:win:portable
```

- `package.json`의 기존 `build` 설정을 그대로 유지한 채 `portable` 타깃만 선택합니다.
- WSL/Linux 환경에서는 설치형(NSIS) 빌드에 `wine`이 필요할 수 있습니다.
- portable 전용 빌드는 WSL/Linux에서도 동작할 수 있지만, 네이티브 의존성 다운로드가 가능해야 합니다.

Linux 빌드:

```bash
npm run dist:linux
```

출력물:
- `dist/*-setup.exe` (NSIS 설치 프로그램, `dist:win` 실행 시)
- `dist/*-portable.exe` (portable, `dist:win` 또는 `dist:win:portable` 실행 시)
- `dist/win-unpacked/` (언팩 실행 이미지)

포함/패키징 정책:
- `dependencies`에 네이티브 모듈 포함
- `asar=true`
- `asarUnpack`에 `.node` 및 네이티브 모듈 경로 지정
  - `node_modules/**/*.node`
  - `node_modules/better-sqlite3/**`
  - `node_modules/@lancedb/**`

검증 권장 순서:
1. `dist/win-unpacked/*.exe` 먼저 실행
2. 앱 상태에서 LanceDB 활성(`lanceEnabled`) 확인
3. 문서 인입/검색, 코드 인덱싱 스모크 수행
4. 설치형(NSIS) 실행 후 동일 검증 반복

주의:
- 본 앱은 `dirname(process.execPath)/data` 경로에 직접 기록합니다.
- 설치 경로가 쓰기 가능해야 정상 동작합니다.
- 기본값이 `docIngest.docStoreMode=lancedb_required`라 LanceDB 로드 실패 시 앱이 부팅되지 않습니다.

## 설정

런타임 설정은 `data/app-config.json`에 저장됩니다.

주요 키:
- `provider.listenHost` (default `127.0.0.1`)
- `provider.port` (default `17373`)
- `provider.requestBodyMaxBytes` (default `1048576`)
- `provider.upstreamTimeoutMs` (default `60000`)
- `provider.rateLimitRpm` (default `0`, 0이면 비활성)
- `rag.enabledDefault` (default `true`)
- `rag.docTopKDefault` (default `8`)
- `rag.codeTopKDefault` (default `8`)
- `rag.contextMaxCharsTotal` (default `24000`)
- `rag.contextDocsMaxChars` (default `14000`)
- `rag.contextCodeMaxChars` (default `10000`)
- `rag.embeddingProvider` (default `builtin_nomic`)
- `rag.embeddingModel` (default `nomic-ai/nomic-embed-text-v1.5`)
- `rag.embeddingDimensions` (default `768`)
- `rag.embeddingVersion` (default `"builtin-nomic-v1.5-uint8"`)
- `rag.embeddingFallbackPolicy` (`strict|fallback_to_builtin`)
- `rag.contextualizationProvider` (default `heuristic`)
- `rag.contextualizationModel` (default `heuristic-contextualizer-v1`)
- `rag.contextualizationVersion` (default `"1"`)
- `rag.rerankerEnabled` (default `true`)
- `rag.rerankerProvider` (default `openai_compatible`)
- `rag.rerankerModel` (default `""`, 비우면 upstream 기본 모델 사용)
- `rag.rerankerFallbackPolicy` (`strict|fallback_to_heuristic`)
- `rag.rerankCandidateCount` (default `60`)
- `rag.finalContextChunkCount` (default `12`)
- `rag.sourceDiversityCap` (default `2`)
- `rag.reversePacking` (default `true`)
- `rag.queryExpansionMode` (default `selective`)
- `rag.queryExpansionProvider` (default `openai_compatible`)
- `rag.queryExpansionModel` (default `""`, 비우면 upstream 기본 모델 사용)
- `rag.queryExpansionFallbackPolicy` (`strict|fallback_to_heuristic`)
- `rag.queryExpansionMaxQueries` (default `2`)
- `rag.hydeEnabled` (default `true`)
- `rag.agenticAnalysisEnabled` (default `true`)
- `rag.agenticAnalysisMode` (`off|manual_only|auto`, default `manual_only`)
- `rag.agenticAnalysisModel` (default `""`, 비우면 upstream 기본 모델 사용)
- `rag.agenticAnalysisMaxSteps` (default `6`)
- `rag.agenticAnalysisMaxSources` (default `40`)
- `rag.agenticAnalysisParallelReads` (default `4`)
- `rag.agenticAnalysisMaxFollowups` (default `2`)
- `rag.agenticAnalysisWritebackMode` (`metadata|derived_doc|both`, default `both`)
- `rag.agenticAnalysisEnableGlobalSummary` (default `true`)
- `rag.agenticAnalysisEnableDedup` (default `true`)
- `rag.agenticAnalysisEnableEntities` (default `true`)
- `rag.agenticAnalysisEnableTopics` (default `true`)
- `rag.denseCandidateMin` / `rag.denseCandidateMax` (default `50` / `100`)
- `rag.sparseCandidateMin` / `rag.sparseCandidateMax` (default `50` / `100`)
- `docIngest.docStoreMode` (`lancedb_required|lancedb_prefer|json_only`)

재색인 규칙:
- embedding/contextualization 설정이 바뀌면 기존 문서/코드 항목은 `reindex_required`로 표시됩니다.
- `paste` 문서: 현재 본문 기준 재임베드
- `file`/`url` 문서: 원본에서 다시 수집
- manual code: 스니펫 재임베드
- indexed repo: 레포 재인덱싱

지식 정리 백그라운드 분석:
- Knowledge 화면 문서 탭에서 전체 KB 또는 선택 문서를 대상으로 분석 job을 시작할 수 있습니다.
- 분석은 source 단위로 읽으면서 요약, 태그, 엔티티, 주제, 중복 후보를 생성합니다.
- 결과는 `data/analysis/<job_id>/` 아래 `plan.json`, `trace.jsonl`, `evidence.jsonl`, `result.json`으로 저장됩니다.
- writeback이 켜져 있으면 문서 metadata와 derived docs(`analysis://global-summary/<job_id>`, `analysis://duplicates/<job_id>`)에도 반영됩니다.

## API 요약

엔드포인트:
- `POST /v1/chat/completions`

인증:
- `Authorization: Bearer <provider_key>`

오류 코드 예:
- `invalid_api_key`
- `unsupported_n`
- `kb_not_found`
- `rate_limited`
- `upstream_timeout`
- `upstream_bad_response`

자세한 계약:
- `api-contract.md`

## 트러블슈팅

- `lancedb_not_installed`:
  - `npm install @lancedb/lancedb`
- `better-sqlite3` Electron ABI mismatch:
  - `npm run rebuild:native`
- 부팅 실패:
  - `data/logs/bootstrap-error.log` 확인
- 429 응답:
  - `provider.rateLimitRpm` 설정 확인
- Open WebUI API 테스트:
  - `smoke:openwebui:e2e` 사용

## 참고 문서

- 사용자 매뉴얼: `manual.md`
- API 계약: `api-contract.md`
- PRD: `prd.md`
