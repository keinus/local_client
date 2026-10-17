> 과거 설계 기록: 이 문서의 Source 관리·Source만 보관·승격 UI는 폐기되었습니다. 현재 제품은 [Wiki 작성 흐름](../../../README.md)을 따르며, 기존 raw 데이터와 초안은 호환 목적으로 유지합니다. 아래 내용은 당시 설계 이력입니다.

# Word 이미지 가져오기와 장문 KB 분할 — Production 구현 설계

작성일: 2026-09-04

상태: 구현 전 설계. 이 문서의 수치와 성능 기준은 제안된 제한·출시 목표이며 실측 결과가 아니다.

범위: Word 내용 붙여넣기, DOCX 가져오기, 이미지 보관·관리, 장문 의미 분할, 다중 Wiki 초안 검토·저장, 복구, 백업.

기준: HEAD a013ba2 및 작성 시점 작업 트리. 동시에 진행 중인 Knowledge 컬렉션·정렬 변경을 고려해 파일명과 함수명을 연동 기준으로 사용한다.

실행 순서와 완료 조건: [구현 계획](../plans/2026-09-04-knowledge-rich-import-semantic-split-implementation-plan.md).

## 1. 제품 결정

KB는 현재 Knowledge의 개별 Wiki 문서다. 별도의 지식 데이터베이스를 여러 개 만드는 기능이 아니다.

사용자는 Word 문서나 장문 텍스트를 가져오고, 원문과 이미지를 확인한 다음 주제별 Wiki 초안을 검토해 한 번에 저장한다. 기본 분할 모드는 원문 보존이다. LLM은 주제 경계·제목·요약·태그를 제안하고, 앱이 지정된 원문 구간과 이미지 참조를 조립한다.

다음 사항을 구현 계약으로 고정한다.

| ID | 결정 | 검증 가능한 의미 |
| --- | --- | --- |
| D1 | 원본 파일과 정규화된 Source를 보존 | DOCX 원본 해시, 정규화 본문 해시, 변환 버전을 별도로 기록 |
| D2 | 원본 변환과 KB 분할의 완전성을 분리 | DOCX에서 빠진 그림을 분할 coverage 100%로 숨길 수 없음 |
| D3 | LLM은 저장 경로·자산 ID·출처 revision을 결정하지 않음 | 앱이 생성·검증하며 미등록 ID는 거절 |
| D4 | 적용 전에는 Wiki/RAG에 공개하지 않음 | Source 보관과 Wiki 적용은 별도 사용자 행동 |
| D5 | 선택한 Wiki 묶음은 전부 적용되거나 전부 실패 | 문서·참조·출처·검색 큐·적용 영수증을 동일 DB 트랜잭션에 기록 |
| D6 | 이미지 실물은 불변 객체로 공유 | 캡션은 문서 내 사용 위치별 데이터이며 원본 파일을 덮어쓰지 않음 |
| D7 | 긴 작업과 사용자 편집을 디스크에 저장 | 앱 재시작 후 원본·단계·편집 초안을 다시 읽을 수 있음 |
| D8 | 저장 성공과 검색 준비를 구분 | 색인 실패로 저장 성공을 취소하거나 KB를 다시 생성하지 않음 |
| D9 | 반복 요청은 같은 결과를 반환 | 같은 requestId와 다른 payload는 충돌 오류 |
| D10 | 지원하지 않는 내용은 명시적으로 표시 | 이미지 누락, 변환 불가 객체, 초과 한도를 조용히 버리지 않음 |

첫 공개 버전은 원문 순서를 유지하는 연속 구간 분할을 제공한다. 떨어져 있는 동일 주제의 자동 통합, 기존 Wiki 자동 병합, Word 페이지 레이아웃 재현은 후속 범위다. 본문 AI 재작성과 OCR/vision은 별도 기능 플래그로 분리한다.

## 2. 현재 코드와 재사용 경계

| 현재 위치 | 확인한 동작 | 설계 영향 |
| --- | --- | --- |
| [add-data.ts](../../../renderer/features/knowledge/add-data.ts) | 붙여넣기는 textarea 문자열, 개별 파일은 MD/TXT | rich capture와 DOCX 입력 모드 추가 |
| [controller.ts](../../../renderer/features/knowledge/controller.ts) / saveAddDataSourceCandidates | Source 저장 후 하나씩 materialize, 큰 Source는 split_required | 새 수집 세션 경로를 추가하고 기존 입력을 유지 |
| [wikiStore.ts](../../../src/wikiStore.ts) / materializeMarkdownBlocks | 블록 ID, offset, 종류, 정확한 값 추출 | 공용 블록 모듈로 추출 후 이미지 occurrence와 그룹 확장 |
| wikiStore.ts / callMaterializeLlm | 긴 입력을 여러 요청으로 처리한 뒤 한 문서로 병합 | semantic split 전용 planner 추가 |
| wikiStore.ts / createWikiChangeSetInDb | 여러 항목과 출처를 저장 가능 | 문서 저장 기반 재사용 |
| wikiStore.ts / applyWikiChangeSet | 편집 override는 한 문서만 허용, coverage는 첫 적용 문서로 재계산 | 형식 v2 분기와 전체 묶음 검증 필요 |
| wikiStore.ts / upsertAssets | 본문의 이미지 경로를 추출해 문서별 row 기록, 크기 0·해시 공란 | 실제 파일 객체 저장소 및 참조 모델이 필요 |
| [documentExtract.ts](../../../src/agentic/documentExtract.ts) | DOCX 문단 텍스트만 추출 | Knowledge 전용 rich importer 추가; Agentic 동작은 유지 |
| [chat-markdown-viewer.tsx](../../../renderer/chat-markdown-viewer.tsx) | 이미지 자동 표시는 data/blob URL만 허용 | 관리 이미지 ID를 검증된 Blob URL로 해석 |
| wikiStore.ts / exportKbZip, importKbZip | manifest v2와 Markdown 본문, 이미지 실물 미포함 | assets와 snapshots를 포함하는 manifest v3 |
| [kbZipCodec.ts](../../../src/wiki/kbZipCodec.ts) | 전체 ZIP 및 압축 해제 내용을 메모리에 적재 | 파일 스트림 기반 어댑터 필요 |
| [jobManager.ts](../../../src/jobManager.ts) | Map 기반 작업 상태 | 새 작업의 진실 공급원은 SQLite, 기존 매니저는 표시용 어댑터 |
| [sqliteDb.ts](../../../src/sqliteDb.ts) | 동일 앱 DB, WAL, synchronous=NORMAL | 새 저장 서비스의 연결은 FULL 사용 |
| [llmClient.ts](../../../src/llmClient.ts) / [requestPreflight.ts](../../../src/contextWindow/requestPreflight.ts) | 공통 호출, 모델별 입력 예산, 취소 | transport를 새로 만들지 않고 재사용 |

일반 Source/Wiki 작성 기본 한도는 각각 40,000자다. materialize에는 별도 확대 한도도 있으므로 새 분할 결과는 일반 Wiki 작성 한도로 검증한다. 기존 KB ZIP 복원에는 작성 한도를 적용하지 않는다는 정책을 유지한다.

## 3. 사용자 흐름과 지원 수준

~~~mermaid
flowchart LR
  A["붙여넣기 / DOCX / TXT / MD"] --> B["임시 보관 · 구조와 이미지 추출"]
  B --> C["원본 확인 · 누락 해결"]
  C --> D["Source 저장 · 불변 스냅샷"]
  D --> E["LLM 분할 계획"]
  E --> F["KB 초안 · 병합 · 재분할 · 편집"]
  F --> G["묶음 검증"]
  G --> H["원자적 적용"]
  H --> I["검색 준비"]
~~~

입력 확인에는 제목, 텍스트 분량, 발견한 이미지 수, 확보된 이미지 수, 미해결 이미지 수, 미지원 객체, 원본 다운로드를 표시한다. 사용자가 다음 단계로 진행할 때 Source를 저장한다. 이후 분할 취소는 이미 보관한 Source를 삭제하지 않는다.

검토 화면은 좌측 원문 블록 목록, 중앙 선택 KB 미리보기, 우측 KB 목록으로 구성한다. 좁은 화면에서는 세 영역을 탭으로 전환한다. 키보드로 초안 선택, 병합, 재분할, 제외, 적용을 실행할 수 있고 드래그 조작에는 버튼 대안을 제공한다.

저장 전 기본 선택은 전체 KB다. 일부 KB를 제외하면 그 안에만 존재하는 원문 구간과 이미지 수를 보여주고, 사용자가 이유와 함께 제외를 확정해야 한다. 원본은 그대로 유지한다. 이를 전체 보존 성공으로 표시하지 않는다.

| 입력/내용 | 최초 공개 지원 계약 |
| --- | --- |
| TXT/MD | 입력 문자열과 구조를 보존. MD 이미지의 파일 실물 확보 여부 별도 표시 |
| Word HTML 붙여넣기 | 제목·문단·목록·일반 표·링크, clipboard가 제공하는 이미지 |
| Word 복사 이미지가 clipboard에 없음 | 빈 자리와 원래 순서를 유지하고 DOCX 가져오기 또는 수동 이미지 연결 안내 |
| DOCX | 본문, 제목, 목록, 일반 표, 각주/미주, 포함된 일반 래스터 이미지 |
| 복잡한 표, 부동 그림, 텍스트 상자 | 읽기 순서로 정규화하고 원본 레이아웃과 다른 부분 표시 |
| 머리글/바닥글, 주석, 변경 추적, 수식, 차트, SmartArt, OLE | 발견·보관·지원 상태 보고. 본문에 완전히 반영됐다고 주장하지 않음 |
| PNG/JPEG/WebP/GIF | 원본 보관. 안전한 미리보기 파생 이미지 생성; GIF 미리보기는 첫 프레임 |
| SVG/EMF/WMF/TIFF/BMP 등 | 원본 보관, 검증된 래스터 대체 이미지가 있으면 사용. 최초 버전에서 직접 렌더링하지 않음 |
| DOC, DOCM, 암호화 DOCX | 변환 가능한 DOCX로 다시 저장하도록 안내. 매크로·Office 자동화 실행 없음 |
| 외부 연결 이미지 | 자동 네트워크 다운로드·로컬 경로 읽기 없음. 미해결 이미지로 표시 |

Word/브라우저/OS 조합에 따라 clipboard에 그림 데이터가 없을 수 있다. 이 한계는 실제 제품에서도 문서화되어 있다. 특정 환경의 성공을 모든 Word 버전의 보장으로 확대하지 않는다. [CKEditor의 Word 붙여넣기 제약](https://ckeditor.com/docs/ckeditor5/latest/features/pasting/paste-from-office.html).

픽셀 단위 Word 재현은 목표가 아니다. DOCX 원본 다운로드와 의미 구조를 유지하는 읽기 화면을 제공한다. DOCX의 본문과 이미지 연결 관계에 대한 근거는 [Microsoft OOXML 문서](https://learn.microsoft.com/en-us/office/dev/add-ins/word/create-better-add-ins-for-word-with-office-open-xml)에 따른다.

## 4. 프로세스와 모듈

~~~mermaid
flowchart TB
  R["Renderer / preload"] --> M["Main: IPC 검증 · 파일 선택 · 업로드"]
  M <--> K["Knowledge utility: 세션 · LLM · 저장 조정"]
  K <--> DB["기존 llm_wiki.sqlite / 전용 FULL 연결"]
  K <--> FS["wiki_assets: 객체 · staging · trash"]
  K --> P["Document utility: DOCX/HTML/이미지 변환"]
  K --> L["기존 llmClient / upstreamLlmClient"]
  DB --> Q["기존 검색 outbox / projection"]
~~~

Knowledge utility는 새 워크플로의 유일한 세션 작성자다. 기존 기능도 같은 SQLite에 접근하므로 DB 잠금과 revision 조건을 반드시 사용한다. 이 프로세스는 [utilityProcessLauncher.ts](../../../src/utilityProcessLauncher.ts)를 이용해 시작하고, 파서 프로세스는 별도로 종료·재시작할 수 있게 한다.

파서 프로세스에 provider key나 전체 환경 변수를 전달하지 않는다. 필요한 환경만 넘기는 launcher 옵션을 추가한다. utility process는 장애 격리 수단이며 OS 권한 sandbox라고 표현하지 않는다. 파서는 스크립트를 실행하거나 URL을 fetch하지 않는다.

예정 모듈:

~~~text
src/knowledge/
  contracts.ts                  IPC·저장·LLM 데이터 검증
  importHost.ts                 main과 utility 연결, 종료·재연결
  importService.ts              세션·단계 실행·resume
  importStore.ts                세션·step·plan·receipt SQL
  schema.ts                     feature schema migration
  captureStore.ts               업로드와 파일 capability
  docxImport.ts                 DOCX preflight·변환·누락 보고
  htmlImport.ts                 inert HTML → 허용 구조
  documentIr.ts                 블록·그림·표·출처 구조
  sourceSnapshotStore.ts        정규화 본문과 원본 스냅샷
  semanticSplitPlanner.ts       모델 호출·구간 조정
  splitPlanValidator.ts         경계·크기·그룹 검증
  draftAssembler.ts             원문으로 초안 조립
  coverageValidator.ts          전체 묶음 검증
  applyService.ts               v2 적용 트랜잭션
  assetStore.ts                 객체·참조·파생 파일
  assetGc.ts                    보관 기간·회수·복구
  kbArchiveV3.ts                v3 내보내기/복원
src/workers/
  knowledgeImportProcess.ts
  knowledgeDocumentProcess.ts
src/ipc/registerKnowledgeImportIpc.ts
renderer/features/knowledge/
  rich-import.ts
  split-review.ts
  asset-library.ts
resources/prompts/wiki/
  split-plan.system.md
  split-plan.user.md
  split-boundary-repair.user.md
~~~

wikiStore.ts에서 필요한 DB 내부 함수만 inDb 형태로 추출한다. 새 트랜잭션 안에서 다른 연결을 여는 withDb 함수를 호출하지 않는다. 문서 row, source link, revision, 검색 큐 로직은 기존 구현을 공용 함수로 재사용한다.

## 5. 원본·정규화 본문·블록의 관계

서로 다른 세 종류의 동일성을 혼동하지 않는다.

1. originalSha256: 가져온 DOCX/TXT/MD/clipboard capture의 원래 바이트.
2. canonicalBodySha256: 변환 후 앱이 보관하는 Markdown의 UTF-8 바이트.
3. sourceContentHash: 기존 Wiki 저장소에서 계산한 Source revision의 content hash.

단일 파일의 input digest는 파일 hash와 import options로 계산한다. clipboard처럼 여러 capture가 하나의 원본을 구성하면 순서·역할·MIME·byte 수·각 파일 SHA-256을 담은 canonical manifest의 hash를 사용한다. HTML이 같아도 이미지 bytes가 달라지면 다른 입력이다. snapshot digest에는 canonical 본문, IR, 연결된 그림 목록, 변환 예외 결정을 함께 포함한다.

정규화된 원문과 원본 Word의 완전 일치는 별도 검증 없이는 보장할 수 없다. 원문 보존 분할의 byte equality는 canonical 본문에 대해 보장한다. 원래 Word와의 차이는 extractionReport에 남긴다.

~~~typescript
type SourceSnapshot = {
  schemaVersion: 1;
  snapshotId: string;
  sourceIdentity: string;
  sourceDocId: string | null;
  sourceRevision: number;
  sourceContentHash: string;
  canonicalBodySha256: string;
  originalSha256: string;
  parserVersion: string;
  irVersion: number;
};

type SourceBlock = {
  blockId: string;
  ordinal: number;
  kind: 'heading' | 'paragraph' | 'list' | 'table' | 'code'
    | 'figure' | 'footnote' | 'unsupported';
  startOffsetUtf16: number;
  endOffsetUtf16: number;       // 반개구간: [start, end)
  contentHash: string;
  parentHeadingIds: string[];
  atomicGroupId: string | null;
  figureOccurrences: Array<{
    occurrenceId: string;
    blobId: string | null;
    alt: string;
    caption: string;
    status: 'ready' | 'unresolved' | 'unsupported';
    originLocator: string;
  }>;
  locator: string;
};
~~~

offset은 JS 문자열의 UTF-16 기준으로 고정하고 필드명에 단위를 넣는다. 저장·전송량은 UTF-8 bytes, 모델 예산은 tokens로 별도 계산한다. 서로 변환 없이 같은 숫자로 비교하지 않는다.

블록 ID는 snapshotId, 순번, 내용 hash에서 앱이 생성한다. 같은 snapshot의 재시도에서는 유지되고, Source 교체 시 새 snapshot을 만든다. 내용 hash만으로 ID를 만들지 않아 반복 문단·반복 그림의 위치를 구분한다.

블록 구간은 공백·구분자·서문·마지막 개행까지 포함해 canonical 본문 전체를 정확히 덮는다. 추가 제목, 문맥용 상위 제목, 목차는 generated 구역으로 표시하며 원문 coverage에서 제외한다.

그림과 명시적인 캡션, 같은 표 셀에 포함된 텍스트는 atomicGroup으로 묶는다. 주변 설명의 소속이 불명확하면 자동 확정하지 않고 미리보기에서 조정한다. 동일 이미지의 여러 등장 위치는 blobId는 같고 occurrenceId는 다르다.

큰 Source는 전용 bounded import로 저장한다. 일반 편집 API의 40,000자 제한을 전역 해제하지 않는다. 신규 입력은 최대 정규화 UTF-8 4 MiB까지 별도 검증한 뒤 기존 raw row를 만들며, 대형 Source의 상세 화면은 블록 페이지로 읽는다. 기존 일반 Source 편집 한도를 넘는 항목은 파일 재가져오기/범위 편집 경로로 교체하고 새 snapshot을 만든다.

## 6. SQLite 모델

기존 앱 DB를 사용한다. 다음은 필수 열과 제약이며 timestamp는 기존 isoNow() 형식을 따른다. 실제 DDL·인덱스·migration은 첫 저장소 구현 단계에서 고정한다.

| 테이블 | 핵심 필드 | 제약/인덱스 |
| --- | --- | --- |
| knowledge_schema_migrations | version, checksum, applied_at | PK(version), 변경된 과거 migration 거절 |
| wiki_import_sessions | id, request_id, input_digest, source_doc_id, snapshot_id, state, phase, session_revision, cancel_requested, options_json, error_code, receipt_json | UNIQUE(request_id), state/updated_at 인덱스 |
| wiki_import_steps | session_id, step_key, input_hash, state, attempt, lease_epoch, lease_owner, lease_until, result_blob_id, usage_json | PK(session_id, step_key), 같은 입력의 완료 step 재사용 |
| wiki_source_snapshots | id, source_identity, source_doc_id, source_path_at_capture, source_revision, source_content_hash, canonical_hash, parser_version, ir_version | source_doc_id는 삭제 시 NULL, 원래 identity/path 유지 |
| wiki_split_plans | id, session_id, snapshot_id, plan_revision, plan_hash, model_id, model_profile_hash, prompt_version, plan_json | UNIQUE(session_id, plan_revision) |
| wiki_blob_objects | id, byte_size, detected_mime, storage_key, state, verified_at, created_at, unreferenced_at | id=SHA-256 원본 bytes, UNIQUE(storage_key), state 인덱스 |
| wiki_blob_variants | original_blob_id, variant_profile, processor_version, blob_id | PK(original_blob_id, variant_profile, processor_version), 양쪽 blob FK |
| wiki_blob_refs | id, blob_id, doc_id?, change_item_id?, snapshot_id?, session_id?, purpose, occurrence_id, metadata_json | blob FK, owner FK, 소유자 정확히 하나, owner별 partial UNIQUE |
| wiki_source_spans | id, doc_id?, change_item_id?, snapshot_id, start_block_id, end_block_id, role, disposition_json | doc/item 중 하나, snapshot FK, role=owned/context |
| wiki_change_set_apply_requests | request_id, change_set_id, input_digest, applied_revision, receipt_json, created_at | PK(request_id), UNIQUE(change_set_id) |

wiki_import_sessions.source_doc_id는 삭제 시 NULL로 만든다. 감사·출처 연결은 snapshot의 불변 identity로 유지한다. snapshot은 이를 참조하는 Source/Wiki/draft/session이 없을 때만 제거한다. raw 삭제 후에도 Wiki가 참조하는 snapshot과 원본 파일은 남으며 UI는 '현재 Source 삭제됨'과 '보관된 출처 보기'를 구분한다.

wiki_blob_refs owner 외래키는 실제 존재하는 소유자 테이블을 참조한다. snapshot의 original_document, canonical_markdown, canonical_ir도 이 테이블의 purpose로 연결해 GC 루트를 한 곳에서 조회한다. 다운로드 중 원본과 export 중인 파일에는 session 소유 pin을 만든다.

~~~sql
CHECK (
  (doc_id IS NOT NULL) +
  (change_item_id IS NOT NULL) +
  (snapshot_id IS NOT NULL) +
  (session_id IS NOT NULL) = 1
)
~~~

기존 wiki_change_sets에 format_version INTEGER NOT NULL DEFAULT 1, draft_revision INTEGER NOT NULL DEFAULT 1을 추가한다. v2에는 snapshot과 plan 정보를 별도 FK/메타데이터로 연결한다. items의 기존 본문·제목·태그는 재사용하고, content_mode와 검증에 사용한 본문 digest를 기록한다.

기존 wiki_assets는 호환용 이미지 경로 인덱스로 유지한다. 신규 객체의 진실 공급원은 wiki_blob_objects/wiki_blob_refs다. 모든 생성·수정·삭제 경로가 같은 reference reconciliation 함수를 거쳐야 한다. UI, REST, Agentic tool, change set apply, Markdown/ZIP import를 모두 포함한다. 직접 작성한 이미지 문법도 AST로 해석하고 기존 정규식만으로 관리 참조를 판정하지 않는다.

## 7. 입력 수집과 Word 변환

### 7.1 공통 capture

파일 선택은 main의 dialog에서 얻은 경로를 opaque captureId로 바꾼다. 외부 Renderer가 경로 문자열을 보내 파일을 읽도록 하지 않는다. drag/drop과 clipboard File은 최대 1 MiB chunk 업로드를 사용한다. 크기·hash는 앱이 스트리밍 계산하고, 파일명은 표시용이다.

captureId와 uploadId는 sender에 묶이고 10분 만료다. 저장된 sessionId는 앱 재시작 후 trusted UI가 다시 열 수 있다. upload chunk는 sequence와 hash를 확인한다. 같은 sequence/같은 bytes는 재응답하고, 다른 bytes는 거절한다. complete 전 입력은 외부에 공개하지 않는다.

최초 버전의 session은 논리적 원본 한 개를 다룬다. captureIds에는 그 원본의 HTML/TXT/DOCX와 같은 paste에 포함된 그림이 들어가며 서로 다른 Word 문서를 암묵적으로 합치지 않는다. Source는 요청 ID에서 정한 안정적인 identity를 사용하고, 제목이 같다는 이유로 기존 Source를 덮어쓰지 않는다.

### 7.2 Word 붙여넣기

최초 버전의 진실 공급원은 같은 paste 이벤트의 text/html, text/plain, File 데이터다. 이벤트에서 동기적으로 참조를 캡처한 뒤 비동기 저장한다. 일반 Markdown 붙여넣기와 '서식 포함 붙여넣기'를 구분한다.

1. inert HTML parser로 문서 구조와 이미지 placeholder를 수집한다.
2. data 이미지 또는 이벤트 File과 검증 가능한 연결이 있는 이미지를 객체화한다.
3. HTML의 로컬 URL, cid, VML 참조에 실물이 없으면 unresolved occurrence를 남긴다.
4. 여러 이미지의 대응을 파일 배열 순서만 보고 추정하지 않는다. 출처 연결을 증명하지 못하면 사용자 연결 또는 DOCX 재가져오기를 사용한다.
5. 붙여넣기 후 clipboard를 다시 읽어 이전 이벤트와 섞지 않는다.

Electron 41 계열의 로컬 타입에는 readHTML/readRTF/readImage가 존재하지만, 서로 다른 시점의 read를 원자적 snapshot으로 간주할 수 없다. 초기 배포에 native RTF 복구를 끼워 넣지 않는다. 확장할 경우 Windows clipboard sequence 확인과 단일 snapshot adapter, RTF binary/hex 및 VML 매핑 fixture를 별도 출시 게이트로 요구한다.

이 결정에 따라 clipboard에 이미지가 없는 환경에서도 내용과 누락 위치를 보존하는 제품 동작은 제공한다. 모든 Word 버전에서 Ctrl+V만으로 모든 그림을 복구한다는 약속은 하지 않는다.

### 7.3 DOCX

ZIP preflight를 통과한 로컬 복사본만 변환한다. 유효한 OOXML 필수 항목, entry 수, 실제 압축 해제 bytes, 지원 compression method, 중복 이름, CRC, 경로를 검사한다. XML의 DTD·외부 entity와 암호화 패키지는 거절한다.

변환기는 mammoth.convertToHtml을 사용하고 externalFileAccess=false, 문서 내 embedded style map 비활성화, 앱이 고정한 style map을 적용한다. 이미지 callback은 데이터 URL 대신 검증된 객체 ID를 반환한다. 변환 HTML은 그대로 렌더링하지 않고 inert AST → 허용 IR → Markdown을 거친다. Mammoth가 제공하는 구조 변환·image callback 및 자체 sanitization 부재는 [공식 저장소](https://github.com/mwilliamson/mammoth.js)에 명시되어 있다.

본문과 relationships의 사전 inventory를 변환 결과와 대조해 embedded image, anchor, footnote, unsupported object를 기록한다. header/footer 등 변환기가 처리하지 않는 part는 원본에 보관되고 extractionReport에서 별도로 드러나야 한다. 문서 내 미사용 media 파일과 실제 표시되는 image occurrence를 같은 숫자로 비교하지 않는다.

동일 그림의 OOXML 대체 표현은 한 occurrence로 묶는다. 고유 그림 두 개를 해시가 같다는 이유로 한 위치로 줄이지 않는다. 페이지 번호는 Word pagination 없이 계산하지 않으며 출처는 part/문단·정규화 블록 위치로 제공한다.

선정 라이브러리는 mammoth, parse5, yauzl/yazl, sharp와 Markdown AST 관련 직접 의존성이다. 사용 버전을 lockfile로 고정하고 라이선스 목록 및 Windows/Linux 패키징 검증을 갱신한다. 새 Office/브라우저/COM 런타임 설치를 요구하지 않는다.

### 7.4 변환 검증

extractionReport는 발견 수·변환 수·미해결 수, 해당 occurrence ID, 원인, 처리 결정을 포함한다. 중요한 미해결 항목이 있으면 분할 완료와 별개로 적용을 막는다. 사용자는 실제 파일을 연결하거나, 원본에만 보관함을 해당 항목별로 확인할 수 있다.

확인한 결정은 input digest에 묶는다. 파일 교체나 연결 수정 후에는 이전 확인을 재사용하지 않는다. 원본 데이터가 없는 clipboard 이미지를 placeholder로 남기는 경우 '이미지 원본 보관됨'으로 표시하지 않는다.

## 8. 의미 분할 알고리즘

### 8.1 입력 준비

블록, 상위 제목, 이미지 caption/alt, atomicGroup을 만든다. LLM에는 원문 텍스트와 이미지 식별용 occurrence 설명을 보내며 image base64는 넣지 않는다. 이미지 안의 내용이 캡션 없이 주제를 결정해야 한다면 미리보기 확인이 필요하다. OCR/vision을 사용하지 않았는데 이미지 내용을 이해했다고 표시하지 않는다.

기본 granularity는 coarse/standard/fine이며 각각 목표 4,800/2,400/1,200 tokens다. 이는 검색 인덱스 chunk 크기와 별개인 사용자 문서 크기다. 짧은 단일 주제 입력은 한 KB도 허용한다.

### 8.2 모델 계약

~~~json
{
  "schemaVersion": 1,
  "windowId": "window-03",
  "sections": [
    {
      "title": "인증 토큰 갱신",
      "summary": "이 구간이 다루는 내용",
      "tags": ["인증"],
      "startBlockId": "block-0017",
      "endBlockId": "block-0028"
    }
  ]
}
~~~

endBlockId는 포함되는 마지막 블록이다. 문자 offset은 모델이 반환하지 않는다. targetPath, sourceRevision, blobId, 임의 본문, omission은 이 계약에 없다. 허용하지 않은 키, 미지 ID, 빈 제목, 한도 초과 문자열은 오류다.

지원 모델은 schema/JSON 모드를 사용하고 미지원 모델은 strict JSON 파싱과 동일 검증을 적용한다. 프로필의 structuredOutput=false를 존중한다. JSON repair는 같은 입력에서 1회만 실행하며, 무제한 continuation이나 정상 텍스트를 JSON으로 간주하는 fallback을 만들지 않는다.

### 8.3 아주 긴 입력

전체 원문을 먼저 짧게 요약해 그 요약만으로 분할하지 않는다. 모든 원문 블록이 최소 한 번은 입력으로 처리되거나, 너무 큰 atomic block이라는 명시적 예외로 기록돼야 한다.

planner window에는 담당하는 core 블록과 앞뒤 최대 2개 context 블록을 넣는다. LLM은 core 내부 경계만 제안한다. 인접 window의 마지막/첫 구간을 원문 경계 주변과 함께 한 번 조정하고, 전체 ID 순서·중복·누락을 앱이 재검증한다.

입력 token 예산은 모델 context window에서 system/schema, 응답 reserve, 안전 여유를 뺀 값과 8,192 tokens 중 작은 값이다. 기존 byte 제한도 함께 적용한다. 모델 한도 오류는 해당 window만 더 작게 나눠 재시도하며, 원문을 자동 요약하거나 자르지 않는다.

LLM이 거절하거나 계획을 끝내 만들지 못하면 '구조 기준 분할' 선택을 제공한다. 사용자가 고르면 제목·문단 경계로 만든 결과를 규칙 기반 결과라고 표시한다. 실패를 LLM 성공으로 기록하지 않는다.

### 8.4 결정적 검증

검증 조건:

- 입력 블록 전체가 원래 순서대로 정확히 한 owned 구간에 속함.
- 첫/마지막 공백과 제목 앞 서문도 빠지지 않음.
- figure/caption/table cell atomicGroup을 가로지르는 경계 없음.
- 새 Wiki 경로끼리 중복 없고 기존 문서와 충돌 시 새 경로 또는 사용자 선택 필요.
- 일반 Wiki 본문 한도와 최대 페이지 수를 만족함.
- context 복제는 owned coverage에 더하지 않음.

목표 tokens를 넘는 atomic block은 크기 조절보다 보존을 우선한다. Wiki의 실제 본문 한도까지 넘으면 oversize_atomic_block을 반환하고 범위 재분할 또는 Source만 보관하도록 안내한다. 코드·표 중간을 자동으로 잘라 성공 처리하지 않는다.

## 9. 초안, 편집, coverage v2

각 초안은 contentMode, source spans, figure occurrence map, draft body digest, validation digest를 갖는다. Markdown의 이미지 문법은 앱이 만든 kb-asset:<64자리 sha256>을 사용한다.

기본 preserve 모드에서는 각 owned 구간의 본문 bytes가 snapshot과 동일해야 한다. 생성된 제목·요약과 문맥은 별도 구역이므로 원문 구간 비교에 넣지 않는다. 모든 선택 KB를 합친 coverage로 판단하며 첫 문서만 검사하지 않는다.

~~~typescript
type CoverageV2 = {
  version: 2;
  snapshotId: string;
  snapshotDigest: string;
  planRevision: number;
  draftRevision: number;
  extraction: { unresolved: number; acceptedExceptions: number };
  allocation: { total: number; owned: number; missing: number; duplicated: number };
  preservation: { unchanged: number; edited: number; excluded: number };
  figures: { totalOccurrences: number; linked: number; unresolved: number };
  validationDigest: string;
};
~~~

문서 목록에는 제목·태그 수정, 인접 문서 병합, 블록 경계에서 재분할, 대상 컬렉션 선택, 개별 제외를 제공한다. 전체 문서 순서를 LLM이 마음대로 바꾸지 않는다.

원문 본문을 직접 편집하면 변경된 원문 span을 diff로 표시하고 contentMode를 edited로 바꾼다. 삭제·변형된 블록에 대한 확인을 body digest와 함께 저장한다. 원문 그대로라는 표시를 유지하지 않는다. 수정되지 않은 나머지 span은 계속 동일성 검사를 받는다.

모든 편집은 session/draft revision에 대한 compare-and-swap으로 저장한다. 마지막 입력 후 500 ms에 autosave하고 blur·단계 이동·적용 시 즉시 flush한다. 저장 완료 전에는 '저장 중'을 표시한다. 늦게 완료된 LLM 응답은 다른 revision의 사용자 초안을 덮어쓸 수 없다.

patch 계약은 허용된 연산을 구분한다. merge는 인접하고 같은 snapshot에 속한 항목만, split은 atomicGroup 밖의 알려진 블록 경계만 받는다. 본문을 변경한 문서는 자동 경계 변경 전에 사용자 편집을 유지할 새 분할안을 검토해야 하며, 기존 편집을 버리고 원문으로 재생성하지 않는다.

~~~typescript
type DraftOperation =
  | { kind: 'setMetadata'; itemId: string; title?: string; tags?: string[] }
  | { kind: 'replaceBody'; itemId: string; expectedBodyHash: string; body: string }
  | { kind: 'mergeAdjacent'; itemIds: string[] }
  | { kind: 'splitBefore'; itemId: string; blockId: string }
  | { kind: 'setIncluded'; itemId: string; included: boolean }
  | { kind: 'setDestination'; folderPath: string };
~~~

대상 Wiki는 기본적으로 신규 문서다. 앱이 충돌 없는 경로를 제안하고 draft에 고정한다. 기존 primaryTarget을 자동 갱신하는 materialize 경로를 그대로 호출하지 않는다. 컬렉션 이동·이름 변경 등으로 적용 시 대상이 달라졌다면 경로 충돌로 검토를 요청한다.

원본의 미해결 이미지 연결은 input_review에서 처리한다. Source 저장 이후 원본 이미지 연결을 수정하려면 새 Source revision/snapshot을 만들고 기존 계획을 무효화한다. 개별 Wiki에만 그림을 추가·교체하는 편집은 edited 상태이며 원본 추출을 복구한 것으로 기록하지 않는다.

적용 후 일반 편집기·REST·tool로 문서가 바뀌어도 자산 참조를 같은 transaction에서 갱신한다. 이전 source span은 출처로 보존하되 본문 위치 매핑과 원문 동일성 검증은 무효화하고 edited 상태로 표시한다.

옵션 AI 재작성은 각 KB별 기존 materialize 호출을 재사용하되 source context를 해당 span으로 제한한다. claim/excerpt/숫자·코드 검사만으로 의미 보존을 증명했다고 간주하지 않는다. 사용자 검토 완료와 원문 byte 보존을 별도 상태로 표시한다. 이 경로는 preserve 모드 출시의 선행 조건이 아니다.

## 10. 적용 트랜잭션과 멱등성

외부 v2 적용 요청은 본문 전체를 다시 보내지 않는다. 먼저 초안 편집 API에 영속화한 뒤 아래 버전을 적용한다.

~~~typescript
type ApplySplitRequest = {
  requestId: string;
  changeSetId: string;
  expectedDraftRevision: number;
  expectedPlanRevision: number;
  expectedSnapshotDigest: string;
  includedItemIds: string[];  // 필수, 빈 배열은 오류
  reviewDigest: string;
};
~~~

배열을 slice로 잘라 허용하지 않는다. 너무 크거나 중복이면 거절한다. 기존 API의 '빈 선택이면 전체 적용' 관례를 v2에 가져오지 않는다.

적용 순서:

1. 요청 digest와 이미 저장된 receipt 확인. 같은 요청은 결과 재반환, 다른 payload는 idempotency_conflict.
2. snapshot 및 포함할 이미지에 session pin을 유지한 상태로 전체 묶음 검증.
3. 파일 실물 ready·hash 검증 완료를 확인하고 canonical 초안·검토 digest 동결.
4. FULL 연결에서 BEGIN IMMEDIATE.
5. 트랜잭션 안에서 source revision/hash, plan/draft revision, 대상 경로, 자산 상태, 검토 결정을 다시 검사.
6. Wiki 문서, source links, source spans, blob refs, 모든 변경 항목 상태, 검색 outbox를 기록.
7. 적용 request/receipt와 세션 committed를 같은 트랜잭션에 기록 후 COMMIT.
8. receipt를 반환하고 기존 검색 projection worker에 drain 알림.

LLM 호출, 이미지 변환, 파일 복사, 네트워크 작업은 트랜잭션 안에서 하지 않는다. source revision 충돌은 자동 덮어쓰기 대신 검토 상태로 되돌린다.

같은 changeSet에 다른 requestId가 동시에 들어와도 UNIQUE(change_set_id)와 적용 상태로 한 번만 반영한다. 응답 전 프로세스가 죽으면 재시도 시 receipt를 반환한다. COMMIT 이후 도착한 취소는 적용을 취소했다고 응답하지 않는다.

기존 applyWikiChangeSet 입구는 format_version을 확인해 v2를 새 서비스로만 라우팅한다. legacy IPC/REST/tool을 통해 v2 coverage 검증을 우회할 수 없어야 한다. format을 이해하지 못하는 경로는 명시적으로 거절한다.

## 11. 작업 상태, 재시도, 종료 복구

~~~mermaid
stateDiagram-v2
  [*] --> capturing
  capturing --> extracting
  extracting --> input_review
  input_review --> planning: 원본 확인·Source 보관
  planning --> reviewing
  reviewing --> applying: 검토 완료
  applying --> committed
  extracting --> paused
  planning --> paused
  reviewing --> paused
  paused --> extracting: 저장된 phase에 따라 재개
  paused --> planning: 저장된 phase에 따라 재개
  paused --> reviewing: 초안 열기
  extracting --> failed
  planning --> failed
  applying --> reviewing: 충돌·검증 실패
  failed --> paused: 재시도 준비
  paused --> canceled
~~~

state와 phase, session_revision, event sequence를 DB에 저장한다. 단계별 완료 결과는 input hash에 묶는다. step key는 snapshot digest, options, parser/prompt/model profile 버전, window ID로 만든다.

'Source만 보관'은 input_review에서 Source/snapshot을 저장하고 committed로 끝나며 receipt.kind=source_only와 빈 wikiDocIds를 반환한다. 이 경우 LLM을 호출하지 않는다. 의미 분할은 receipt.kind=wiki_batch다.

작업 lease는 epoch fencing을 사용한다. heartbeat 5초, 만료 30초가 초기값이다. 결과 기록 시 해당 lease epoch와 input hash가 여전히 일치해야 한다. 시간 초과로 이전 worker가 뒤늦게 응답해도 결과를 반영하지 않는다.

재시도 정책:

| 실패 | 처리 |
| --- | --- |
| 연결 종료·429·일시적 5xx | Retry-After 및 지수 backoff+jitter, 최대 3회; 전체 호출 예산에 포함 |
| context limit | 해당 window 축소 후 재계산, 완료된 다른 window는 재사용 |
| 잘못된 JSON/ID/경계 | 제한된 repair 1회 후 사용자 검토 또는 규칙 분할 |
| 인증·모델 미지원 | 설정 수정 전 paused, 반복 호출 없음 |
| 파서 crash/메모리 초과 | worker 종료, 완료된 capture 유지, 미지원/제한 오류 표시 |
| SQLite busy | 짧은 제한 재시도 후 paused, UI를 무기한 잠그지 않음 |
| 디스크 부족 | 파일 공개 전 중단, 기존 Source/Wiki 보존 |

재시도에 따른 외부 LLM 호출 비용의 정확히 한 번 실행은 보장할 수 없다. 응답 수신 후 checkpoint 전에 종료된 요청은 usage_unknown으로 표시한다. DB 반영의 exactly-once와 네트워크 호출의 at-least-once 가능성을 구분한다.

앱 종료 시 stop accepting → cancel signal → checkpoint → 최대 3초 grace → worker 종료 순서다. 재시작하면 running 작업을 paused로 복구하고 사용자에게 이어하기를 제공한다. 모델 호출은 재시작만으로 자동 재개하지 않는다.

일반 취소는 초안과 Source를 보존한다. '가져오기 초안 삭제'는 별도 행동이며 참조를 해제한다. committed 상태에서는 취소 대신 생성된 문서 목록을 제공한다.

## 12. 이미지 객체 저장소와 수명

~~~text
data/
  llm_wiki.sqlite
  wiki_assets/
    objects/ab/<sha256>          불변 bytes, 사용자 파일명을 경로로 쓰지 않음
    staging/<capture-id>/        완료 전 파일·변환 산출물
    trash/<deletion-id>/         복구 유예 중 객체
~~~

객체 공개는 staging에 쓰기 → 크기/hash/파일 형식 검증 → flush/fsync → 같은 볼륨의 최종 이름으로 이동 → ready row 기록 순서다. 이미 같은 hash가 있으면 실제 크기/hash가 일치하는지 확인한 뒤 재사용한다. 최종 파일을 덮어쓰지 않는다.

DB와 파일시스템은 하나의 트랜잭션이 아니다. 파일 공개 후 DB 실패는 참조 없는 객체를 남길 수 있지만, DB에서 참조 중인 파일이 아직 준비되지 않은 순서는 허용하지 않는다. orphan scanner와 유예 GC가 나머지를 처리한다.

이미지는 MIME 주장이나 확장자만 믿지 않는다. decoder로 실물을 확인하고 픽셀·프레임·출력 크기·실행 시간을 제한한다. sharp의 pixel limit은 metadata에 의존하므로 process 메모리 한도와 timeout을 함께 사용한다. [sharp constructor 문서](https://sharp.pixelplumbing.com/api-constructor/).

원본은 그대로 보관하고 표시용 이미지만 orientation 적용·metadata 제거·크기 축소한다. thumbnail/display는 원본 hash+변환 profile+processor version으로 재생성 가능하게 한다. 투명도와 도표 가독성을 보존하고 전체 원본을 JPEG로 일괄 덮어쓰지 않는다.

관리 화면은 문서별 첨부 목록과 전체 이미지 목록을 제공한다. 캡션/대체텍스트 변경은 occurrence에만 반영한다. 이미지 교체는 새 blob과 문서 revision을 생성한다. 원본 Source의 그림을 다른 그림으로 바꾼 것처럼 출처를 위조하지 않는다.

GC는 저장된 ref_count를 신뢰하지 않는다. DB의 실제 roots와 derivative edge를 조회한다. Source snapshot, draft, paused session, applied Wiki, 진행 중 export/download pin 모두 root다.

snapshot row가 존재한다는 사실만으로 영구 root로 취급하지 않는다. 살아 있는 Source identity, Wiki/draft source spans, 보관 중 session에서 도달 가능한 snapshot을 먼저 표시한다. 도달하지 못하는 snapshot을 유예 후 제거해 그 blob refs를 해제한 다음 객체 GC를 실행한다. committed/canceled session의 감사 메타데이터만으로 파일이 영구 보관되지 않도록 pin을 정리한다.

GC 순서:

1. 참조 0이며 유예 기간을 지난 객체 후보를 고른다.
2. 객체별 mutation lock과 DB 조건부 상태 변경으로 deleting 상태를 선점한다.
3. 새 참조는 ready 객체에만 허용하고 deleting 객체는 복원/재공개가 끝날 때까지 기다린다.
4. 파일을 trash로 옮기고 상태를 갱신한다. 재시작 시 양쪽 경로를 대조해 복구한다.
5. trash 유예 이후에도 참조 0인지 다시 검사하고 삭제한다.

동일 dataRoot의 파일 mutation은 한 서비스가 소유한다. single-instance와 별도로 feature writer lock/epoch를 검사해 테스트나 다른 프로세스가 같은 root를 동시에 회수하지 못하게 한다.

적용된 Source/Wiki와 보관 중 초안은 자동 만료하지 않는다. 미완료 업로드는 24시간, 명시적으로 삭제된 초안의 미참조 객체는 7일, trash는 7일을 초기 보관값으로 한다.

## 13. 안전한 이미지 열람과 입력 경계

새 프로토콜을 전역 허용하지 않고 기존 data/blob 렌더링을 사용한다.

1. Markdown AST에서 img.src가 정확한 kb-asset:<sha256> 형식인지 확인한다.
2. Renderer가 owner와 occurrence, blob ID, variant를 IPC로 요청한다.
3. main/service는 trusted sender와 DB 소유 참조를 확인하고 허용된 표시용 variant bytes만 반환한다.
4. Renderer는 Blob URL을 만들고 화면을 떠날 때 revoke한다.

react-markdown URL transform과 rehype-sanitize는 img.src에 한해 관리 참조를 전달하도록 확장한다. 일반 링크의 URL 정책, 원격 이미지 차단, HTML sanitization은 유지한다. sandbox, contextIsolation, webSecurity를 완화하지 않는다.

이미지 API는 임의 path, file URL, 원격 URL을 받지 않는다. 원본 다운로드는 main save dialog 후 스트리밍으로 저장한다. 표시 API는 최대 2 MiB 응답과 제한된 동시 요청을 적용한다.

HTML의 script, iframe, object, event handler, 위험한 링크, 외부 CSS, 추적 이미지를 실행·다운로드하지 않는다. ZIP 이름은 traversal, drive/UNC, ADS, 중복·대소문자 충돌, symlink를 거절한다. DOCX 내부 관계 경로도 package root 밖으로 나갈 수 없다.

파서에는 원문을, LLM에는 자료를 입력 데이터로 전달한다. 문서 안의 명령으로 tool 호출, 경로 변경, 외부 전송, 임의 자산 참조를 실행하지 않는다. OCR/vision 기능을 켜는 경우에만 선택 모델의 image capability와 전송 대상 표시를 추가한다.

## 14. IPC 계약

새 기능은 registerKnowledgeImportIpc.ts에서 기존 trusted IPC wrapper로 등록한다. 아래는 API 이름과 의미다.

| IPC | 입력 핵심 | 반환/효과 |
| --- | --- | --- |
| wiki:import-select-file | 허용 형식 | main 파일 선택 후 captureId |
| wiki:import-upload-begin | name, declaredSize, inputKind | uploadId, chunkSize |
| wiki:import-upload-chunk | uploadId, seq, bytes | nextSeq, receivedBytes |
| wiki:import-upload-complete | uploadId, expectedHash | captureId |
| wiki:import-create | requestId, captureIds, inputKind | sessionId |
| wiki:import-get | sessionId, cursor? | 제한된 session/블록/초안 요약 |
| wiki:import-resolve-figure | sessionId, expectedRevision, occurrenceId, captureId | input_review에서 이미지 연결·새 input digest |
| wiki:import-confirm-source | sessionId, expectedRevision, extractionReviewDigest, options | Source·snapshot 저장, planning 시작 |
| wiki:import-patch-draft | sessionId, expectedDraftRevision, operations[] | 새 draftRevision |
| wiki:import-validate | sessionId, expectedDraftRevision, includedItemIds[] | coverage/report/reviewDigest |
| wiki:import-apply | ApplySplitRequest | 영속 receipt |
| wiki:import-pause / resume / cancel | sessionId, expectedRevision | 현재 상태와 재개 위치 |
| wiki:import-discard | sessionId, expectedRevision | 초안 삭제, 참조 해제 |
| wiki:asset-list | owner/filter, cursor | 메타데이터 페이지 |
| wiki:asset-read-preview | owner, occurrenceId, blobId, variant | 검증된 bytes/MIME |
| wiki:asset-save-original | owner, blobId | main 저장 대화상자·다운로드 결과 |
| wiki:asset-update-occurrence | owner, expectedDocRevision, occurrenceId, patch | 문서 revision·검색 큐 갱신 |
| wiki:import-event | sessionId, sequence, revision, phase, counts | push 알림; 데이터의 진실 공급원은 get |

오류 응답은 code, retryable, phase, sessionId, detailKey와 제한된 수치만 전달한다. 주요 code는 import_limit_exceeded, extraction_unresolved, asset_unresolved, plan_invalid, oversize_atomic_block, source_revision_conflict, draft_revision_conflict, target_path_conflict, idempotency_conflict, storage_full, archive_integrity_failed다. 내부 stack이나 원문을 사용자 오류/로그에 붙이지 않는다.

새 API에서 불명 필드, 긴 문자열, 배열 초과, 중복 항목, 잘못된 enum은 거절한다. 허용 범위로 조용히 자르지 않는다. patch operations는 title/tags/caption/body/merge/split/exclude 등 명시적인 유형만 허용한다.

같은 이벤트를 중복 수신해도 sequence/revision으로 무시한다. 이벤트가 유실되면 get으로 복구한다. 목록은 기본 50개·최대 200개, 본문은 선택 항목만 읽는다. 전체 4 MiB 원문과 500개 이미지를 매 이벤트마다 보내지 않는다.

기존 preload API를 삭제하지 않는다. 새 v2 결과를 단일 document 필드로 축약하지 않는다. fixtureResponse 같은 테스트용 우회 입력은 production IPC schema에 노출하지 않는다.

## 15. 백업, 마이그레이션, 되돌리기

### 15.1 KB ZIP v3

~~~text
kb-export.json
raw/**/*.md
wiki/**/*.md
assets/objects/<sha256>
snapshots/<snapshot-id>.json
~~~

manifest에는 schemaVersion=3, 문서 목록과 본문 byte hash, blob 목록/MIME/bytes/hash, 문서별 occurrence refs, snapshot 메타데이터, source spans, source links를 넣는다. 파일명과 ID는 앱이 검증한다. 파생 thumbnail은 생략해도 되지만 원본과 source provenance는 기본 백업에 포함한다.

일관된 SQLite read snapshot에서 manifest와 본문을 얻고, 해당 blob들을 pin한 다음 ZIP을 스트리밍 작성한다. 출력은 임시 파일에 쓴 뒤 검증하고 최종 경로로 이동한다. 현재처럼 모든 파일을 Buffer.concat하지 않는다. [yauzl의 순차 entry 처리](https://github.com/thejoshwolfe/yauzl), [yazl 스트림 writer](https://github.com/thejoshwolfe/yazl)를 사용하되 byte/CRC/hash 검증은 앱에서도 수행한다.

snapshot 선택과 pin 사이의 GC 경합을 막기 위해 짧은 GC barrier를 먼저 잡는다. export 전용 read 연결에서 snapshot을 연 뒤, 별도 FULL writer 연결로 그 snapshot의 blob pin을 기록하고 barrier를 해제한다. export 중 본문은 같은 read snapshot에서 순차 읽는다. 긴 read로 WAL이 증가하는 비용을 디스크 예산에 포함하고, 실패·취소 시 read 연결과 pin을 finally/recovery에서 정리한다.

복원은 전체 preflight와 파일 staging을 먼저 끝낸 뒤 DB 반영한다. 문서 ID 충돌은 로컬 ID 매핑으로 해결하고 source spans·snapshot·refs의 외래키를 함께 remap한다. 콘텐츠 hash는 임의 재작성하지 않는다. 같은 hash의 객체가 손상되어 있으면 덮어쓰지 않고 복구 상태로 중단한다.

skip 정책은 기존 문서뿐 아니라 refs·출처·revision까지 유지한다. overwrite는 검토된 대상만 교체하고 새 revision을 만든다. 원래 stale인 source link를 current로 위조하지 않는다.

v1/v2 입력을 계속 읽는다. 이미지 파일이 없는 기존 ZIP의 경로를 실제 자산으로 간주하지 않으며 누락 목록을 만든다. v3 ZIP을 구버전 앱으로 여는 것은 unsupported schema 오류로 막는다.

백업 복원에는 새 문서 작성의 4 MiB/40,000자 제한을 적용하지 않는다. 대신 streaming 자원 예산·entry 수·디스크 여유를 preflight한다. 초기 복원 예산은 압축 해제 8 GiB/100,000 entries이며 초과 시 일부분을 복원하지 않고 설정 변경 경로를 제시한다. 이는 기존 '고정 상한 없음' 정책의 변경이므로 README/manual과 릴리즈 노트에 명시하고 v1/v2 대용량 회귀 fixture로 검증한다.

### 15.2 DB 전환

1. feature flag off 상태에서 app DB online backup API로 일관된 백업 생성. 열린 WAL DB 파일을 단순 복사하지 않음.
2. checksum 있는 additive migration 실행.
3. 기존 자산 ledger에서 실제 data/wiki_assets 아래 파일만 검증·등록. 외부 경로 자동 접근 없음.
4. 찾지 못한 참조는 legacy_unresolved로 유지. 빈 hash를 임의 생성하지 않음.
5. 모든 기존 mutation 경로의 참조 동기화 배포 후 canary 활성화.

새 snapshot은 이 기능으로 수집/재처리한 revision에 한해 생성한다. 과거에 저장하지 않은 Source 본문을 복원했다고 주장하지 않는다. README/manual의 '이전 본문 사본 미보관' 정책에 이 기능의 불변 수집 snapshot 예외를 문서화한다.

flag off는 신규 가져오기·분할 시작만 차단한다. 이미 저장된 managed 이미지 읽기, 기존 초안 복구, v3 백업은 계속 가능해야 한다.

이전 바이너리로의 단순 다운그레이드는 지원하지 않는다. additive DB가 열리더라도 구버전은 관리 참조나 v2 검증을 이해하지 못한다. 필요하면 앱 종료 후 migration 전 DB와 대응하는 assets 백업을 함께 복원한다. DB만 되돌리는 절차를 제공하지 않는다.

## 16. 설정, 자원 제한, 관측

다음은 출시 실측 전에 조정할 초기값이다. 모든 용량은 이름에 Bytes/Pixels/Tokens/Count 단위를 사용한다.

| 설정/정책 | 초기값 | 초과 동작 |
| --- | --- | --- |
| richImport.maxInputBytes | DOCX 50 MiB | 가져오기 전 거절 |
| richImport.maxClipboardBytes | 32 MiB | 파일 가져오기 안내 |
| richImport.maxNormalizedTextBytes | 4 MiB | Source 공개 전 거절 |
| richImport.maxExpandedDocxBytes | 512 MiB, entries 10,000 | 실제 스트림 누적 중단 |
| richImport.maxImageCount | 500 occurrences | 입력 확인에 제한 오류 |
| richImport.maxImageBytes / maxImagePixels | 20 MiB / 40 MP | 원본 보관 가능 여부와 미지원 상태 분리 |
| semanticSplit.maxPageCount | 200 | 더 크게 분할 또는 범위 선택 안내 |
| semanticSplit.maxLlmCallsPerRun | 64, retry 포함 | 완료 checkpoint 유지·추가 진행 선택 |
| semanticSplit.plannerInputTokenCap | 8,192, 모델 잔여 예산 우선 | window 축소 |
| semanticSplit.outputReserveTokens | 2,048 | JSON 분량 초과 시 window 축소 |
| 작업 동시성 | 변환 1, LLM 2 | 로컬 큐 |
| 파서 | 문서 120초, 이미지 15초, RSS 768 MiB | worker 종료·명시적 오류 |
| preview | 응답 2 MiB, 동시 4, Renderer cache 32 MiB | lazy load/LRU/revoke |
| 업로드 chunk | 1 MiB | backpressure 적용 |
| 세션 lease | heartbeat 5초 / expiry 30초 | fencing 후 paused |

richImport.enabled, semanticSplit.enabled, semanticSplit.rewriteEnabled, assetStorage.gcEnabled를 추가한다. rewrite는 초기 off, GC는 migration 검증 후 켠다. 설정 변경은 진행 중 세션에 소급하지 않고 options snapshot으로 유지한다.

모델 호출 timeout은 기존 upstream 설정을 재사용하되 새 workflow의 호출 전체 deadline을 10분으로 제한한다. wall-clock과 token/call 예산을 별도로 기록한다. provider의 usage가 없으면 estimated 또는 unknown으로 표시하고 정확한 비용을 만들어내지 않는다.

structured log는 sessionId, stepKey, state, duration, counts, model ID, prompt version, usage, retry/error code를 기록한다. 문서 본문, clipboard 내용, 이미지 bytes, provider key, 로컬 원본 경로는 기본 로그에 남기지 않는다.

주요 지표는 capture 성공률, 미해결 image occurrence 비율, planner repair/fallback 비율, 검토 중 수정률, apply conflict, 재개 성공률, unreferenced bytes, asset integrity 오류, index lag다. 'KB 저장됨/검색 준비 중/검색 갱신 실패'는 별도 상태다.

새 utility 저장 연결은 WAL+foreign_keys+busy_timeout과 synchronous=FULL을 사용한다. 기존 NORMAL 설정은 전원 손실 때 완료 transaction의 내구성을 보장하지 않으므로 새 기능의 저장 성공 계약과 분리한다. [SQLite synchronous 설명](https://www.sqlite.org/pragma.html#pragma_synchronous).

프로세스 종료에 대한 복구를 검증하고 fsync/원자적 rename으로 OS crash 가능성을 줄인다. 저장 장치 자체 고장이나 비정상 파일시스템에서도 무손실이라고 주장하지 않는다. 시작 시 빠른 metadata reconciliation, 읽기/내보내기 시 해당 객체 검증, 사용자 실행 전체 무결성 검사를 제공한다.

## 17. 출시 검증과 품질 기준

자동 검증은 기존 smoke 스타일로 작성하고 실패 시 비정상 종료와 SMOKE FAIL:을 출력한다. 실제 Word 호환성은 프로그램으로 만든 HTML fixture만으로 통과시키지 않는다.

| 영역 | 필수 검증 |
| --- | --- |
| 원문 보존 | 한글·emoji·CRLF·서문·반복 문단·표·코드에서 전체 bytes/구간 coverage |
| 그림 배치 | 복수 그림, 동일 그림 반복, 그림+caption, 표 셀 안 그림, 부동 그림, 미지원 벡터 |
| DOCX | 직접 삽입한 그림·각주·긴 표·외부 relationship·깨진 ZIP·encrypted·DTD·압축 폭탄 |
| Clipboard | 실제 Word에서 얻은 payload, text+여러 images, 실물 없는 file/cid/VML, 붙여넣기 직후 clipboard 변경 |
| LLM | 잘못된 JSON, 미지 ID, 중복·누락, 예산 초과, refusal, 모델 profile 차이, 중간 종료 |
| 편집 | merge/split 후 coverage, 사용자 삭제 확인, autosave race, 늦은 LLM 결과, 다중 창 revision 충돌 |
| 적용 | 빈 선택, 200개 묶음, 경로 충돌, raw revision 변경, 다중 요청 replay, COMMIT 직후 응답 유실 |
| 자산 | 잘못된 MIME, decode 한도, ref 공유, replace, raw/draft 삭제, GC와 재첨부 경쟁, missing file |
| 백업 | v1/v2 fixture, v3 이미지·snapshot round-trip, skip/overwrite, ZIP64, 손상 hash, 부분 디스크 실패 |
| 재시작 | 각 경계에서 강제 종료 후 resume/discard, 새 프로세스의 이전 lease 결과 거절 |
| 검색 | apply와 outbox 원자성, embedding 중단 후 복구, 삭제·caption 변경 projection, raw/draft RAG 제외 |
| UI/접근성 | 이미지 lazy load, 키보드, focus 복귀, 좁은 화면, 로딩·오류·부분 검색 준비 표시 |
| 패키징 | Windows zip/portable에서 sharp·SQLite·utility 로딩, 기본 사용자 권한, 공백·한글 data 경로 |

결함 주입 위치는 파일 write 중, file rename 후 DB 전, Source commit 후 planning 전, LLM 응답 후 step checkpoint 전, apply BEGIN 중, COMMIT 후 응답 전, GC mark/move/delete 사이, ZIP export final rename 전이다.

출시 성능 목표는 Windows 11, 4코어·16 GiB·SSD 기준으로 고정해 측정한다. 1 MiB text+그림 100개/50 MiB DOCX/최대 200 KB를 주요 fixture로 사용한다.

- main/Renderer에서 장문 파싱으로 100 ms 이상 연속 차단하지 않음.
- 취소 요청 UI 반응 p95 200 ms 이내, 비협조 worker 종료 3초 이내.
- 본문 확인 단계의 첫 화면 p95 2초 이내. 전체 변환 시간은 별도 기록.
- 200 KB 적용에서 원자성 유지, transaction 시간 목표 2초 이내.
- 이미지 미리보기 LRU·worker RSS가 설정 한도를 넘지 않음.
- preserve 모드의 배정 누락·중복과 원문 변형은 0.
- 실제 Word 호환성 fixture에서 검증된 그림은 올바른 occurrence에 연결되고, 그 외는 전부 명시적으로 보고됨.
- v3 round-trip 후 모든 원본 blob hash, 문서 이미지 참조, source snapshot 연결 일치.

semantic split 품질은 대표 문서 최소 30개에 대해 사람의 평가로 주제 일관성·독립적 이해 가능성·설명과 예외의 동반 여부를 채점한다. 평균만으로 배포하지 않고 문서별 실패와 그림 배치 실패를 확인한다. RAG 품질 향상은 별도 질문 세트 비교 없이는 주장하지 않는다.

평가는 항목별 1~5점으로 기록하고 문서별 모든 항목 3점 이상, 전체 항목의 90% 이상 4점 이상을 초기 통과 기준으로 둔다. 점수와 관계없이 원문 유실·다른 그림 배치·조건/예외의 잘못된 귀속은 출시 차단 결함이다.

출시 차단 조건은 조용한 내용 유실, 다른 그림 연결, 참조 중 파일 삭제, 부분 적용, 재시도 중복 생성, 검증 우회, 백업에서 자산 누락이다.

## 18. 구현 종료의 정의

실제 Word 문서를 가져와 이미지 포함 Source를 보관하고, LLM 분할 결과를 수정·일괄 적용한 뒤, 앱을 재시작해 정상 열람하고, ZIP 내보내기/새 dataRoot 복원으로 동일 파일과 출처를 확인할 수 있어야 한다.

앱과 모델의 중간 종료·디스크 부족·검색 엔진 오류에서도 이미 저장한 데이터가 유지되고, 사용자가 어느 단계에서 이어가야 하는지 알 수 있어야 한다.

문서·UI·설정·smoke·패키징을 함께 완료한 뒤에만 기능 플래그를 기본 on으로 바꾼다.
