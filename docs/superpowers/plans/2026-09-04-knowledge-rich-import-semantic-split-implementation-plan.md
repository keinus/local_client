> 과거 설계 기록: 이 문서의 Source 관리·Source만 보관·승격 UI는 폐기되었습니다. 현재 제품은 [Wiki 작성 흐름](../../../README.md)을 따르며, 기존 raw 데이터와 초안은 호환 목적으로 유지합니다. 아래 내용은 당시 설계 이력입니다.

# Word 이미지 가져오기·장문 KB 분할 구현 계획

작성일: 2026-09-04

상태: 구현 전. 아래 신규 모듈·스모크 이름은 구현할 대상이며 현재 존재하거나 실행 완료됐다는 뜻이 아니다.

설계 기준: [Production 설계](../specs/2026-09-04-knowledge-rich-import-semantic-split-production-design.md).

목표 결과: Word/TXT/MD 입력 → 원본·그림 확인 → Source 보관 → 의미별 KB 초안 → 수정·일괄 저장 → 재시작 후 열람 → 이미지 포함 ZIP 복원.

## 1. 실행 원칙

- 현재 작업 트리의 Knowledge UI·컬렉션·정렬 변경은 구현 시작 시 다시 확인한다. 다른 작업의 diff를 되돌리거나 묶어 커밋하지 않는다.
- 기본 모드는 원문 보존 분할이다. AI 재작성·OCR·native RTF 복구는 기본 기능 출시와 분리한다.
- 기능 플래그가 off여도 이미 저장한 관리 이미지와 출처를 열 수 있어야 한다.
- 각 단계는 실제 입출력 또는 상태 전이를 검증한다. 구현 텍스트와 같은 assertion만 추가해 통과시키지 않는다.
- 모듈 분리는 필요한 함수만 대상으로 한다. wikiStore 전체 재작성이나 기존 Chat 첨부 저장소 통합을 선행 과제로 만들지 않는다.
- 모든 신규 SQLite 작업은 기존 앱 DB를 사용한다. 파일 저장소는 data/wiki_assets 안에 둔다.
- 다음 단계의 UI를 위해 저장·복구 계약을 생략하지 않는다.

## 2. P0 — 호환성 fixture와 계약 확정

산출물:

- scripts/fixtures/knowledge-rich-import/에 합성 DOCX, Markdown, clipboard manifest, 예상 occurrence와 내용 목록.
- 개인정보를 포함하지 않는 실제 Word 복사 payload fixture.
- Windows 11 + Microsoft 365 Word + 앱에 잠긴 Electron 버전의 호환성 기록.
- DOCX와 clipboard 각각 '정상/미해결/미지원' 사례 및 기대 UI 상태.
- DB schema와 wire contract의 versioned fixture.
- library lockfile 변경과 라이선스·패키징 요구 정리.

검증할 항목:

1. 그림 두 개와 동일 그림 반복을 원래 위치에 대응할 수 있는가.
2. file/cid/VML만 전달됐을 때 실물이 없다는 사실을 탐지하는가.
3. 표 안 이미지, 부동 그림, 각주, 캡션, 텍스트 상자의 읽기 순서가 어떤가.
4. DOCX image callback이 변환기 메시지와 함께 모든 확인 가능한 그림을 보고하는가.
5. 복잡한 Word 객체가 사라질 때 warning/report가 남는가.
6. Electron 41 로컬 타입을 기준으로 clipboard, preload, utility, asset byte 전송이 작동하는가.

완료 조건:

- 비교 기준을 원본 bytes / canonical content / semantic grouping으로 분리한 fixture manifest가 있음.
- 일반 Word 입력의 필수 사례가 성공하거나 미지원 계약으로 명확히 보고됨.
- 실제 Word 테스트를 하지 않은 환경은 미검증으로 남김.
- 모델 호출 없이 importer 계약을 검증할 수 있음.

## 3. P1 — 저장 모델·불변 객체·마이그레이션

추가:

- src/knowledge/schema.ts, contracts.ts, assetStore.ts, sourceSnapshotStore.ts.
- wiki_import_sessions/steps, wiki_source_snapshots, wiki_split_plans.
- wiki_blob_objects/variants/refs, wiki_source_spans, apply request/receipt.
- 기존 change set format_version/draft_revision.
- schema migration checksum 및 SQLite 일관 백업 경로.

변경:

- src/sqliteDb.ts: 기존 연결 설정을 몰래 변경하지 않고 feature용 FULL 연결 생성·종료 경로 제공.
- src/wikiStore.ts: 필요한 insert/update/delete/source-link/outbox 코드를 db 전달형 함수로 추출.
- src/paths.ts: staging/objects/trash 생성.
- src/config.ts: off 상태 기능 플래그와 단위 있는 제한값 검증.

필수 검증:

- 기존 DB에 migration을 두 번 적용해도 결과가 같음.
- 잘못된 migration checksum이나 모르는 새 버전은 쓰기 중단.
- 원본 해시·크기 불일치, 다른 소유자 참조, 중복 image occurrence를 탐지.
- write/rename/DB commit 사이 강제 실패 후 재시작으로 정리 가능.
- 동일 bytes는 파일 하나, 다른 문서·위치는 각각의 참조를 유지.
- ON DELETE와 snapshot 보존 규칙을 실제 DB에서 검증.

스모크:

- 신규 smoke-knowledge-schema.ts
- 신규 smoke-knowledge-asset-store.ts
- 기존 smoke:sqlite-init, smoke:sqlite-lifecycle, smoke:wiki-assets

완료 조건: UI 없이 capture 파일 → ready blob → snapshot/ref → 재시작 조회가 가능하다. 참조가 남은 blob은 삭제 후보가 될 수 없다.

## 4. P2 — durable 세션·utility host·전송

추가:

- src/knowledge/importHost.ts, importService.ts, importStore.ts, captureStore.ts.
- src/workers/knowledgeImportProcess.ts, knowledgeDocumentProcess.ts.
- src/ipc/registerKnowledgeImportIpc.ts와 preload의 좁은 API.

변경:

- utilityProcessLauncher에 환경 allowlist 옵션 추가. 기존 호출자 동작은 유지.
- jobManager는 새 durable session을 표시하는 어댑터로 사용.
- main lifecycle에 신규 작업 stop/checkpoint/terminate와 재연결 추가.

세부 작업:

1. captureId/uploadId를 sender에 묶고 1 MiB chunk 업로드 구현.
2. 동일 chunk 재전송·내용 다른 재전송 구분.
3. step lease epoch, input hash, CAS 결과 기록.
4. restart 시 running → paused 및 resume checkpoint 선택.
5. 상태 이벤트 sequence와 get 기반 복구.
6. 원문·provider key를 로그/영속 job payload에서 제외.
7. 취소와 commit 완료가 경합할 때 DB receipt 우선 반환.

스모크:

- 신규 smoke-knowledge-import-jobs.ts
- 신규 smoke-knowledge-import-ipc.ts
- 기존 smoke:ipc-contract, smoke:electron-security, smoke:main-lifecycle

완료 조건: worker를 종료하거나 UI를 닫아도 저장된 입력·완료 step이 유지된다. 예전 lease의 응답, untrusted sender, 임의 경로, 큰 payload가 거절된다.

## 5. P3 — rich 입력과 Word 이미지 변환

추가:

- src/knowledge/docxImport.ts, htmlImport.ts, documentIr.ts.
- ZIP streaming preflight와 제한된 image decoder.
- extractionReport 및 per-occurrence resolution.

의존성 작업:

- mammoth, parse5, yauzl/yazl, sharp를 직접 의존성으로 검토·고정.
- Markdown AST 사용 패키지는 기존 transitive 경로에 의존하지 않고 필요한 것만 직접 선언.
- package-lock, open-source license 생성, asar/unpacked/native 배치를 함께 갱신.

세부 작업:

1. DOCX를 staging으로 복사하고 SHA-256을 계산.
2. ZIP 항목/실제 bytes/CRC/OOXML relationships를 검사.
3. 외부 파일 access와 embedded style map을 끈 변환 실행.
4. image callback과 OOXML inventory로 원본/미리보기/occurrence를 연결.
5. HTML에서 실행 가능한 요소를 제거한 후 IR/Markdown 생성.
6. 변환 전 inventory와 결과를 대조해 누락 보고.
7. 같은 paste 이벤트에서 받은 HTML/File을 수집. 출처가 불명확한 순서 기반 이미지 대응 금지.
8. 미해결 이미지에 파일 수동 연결과 DOCX 재가져오기 경로 제공.
9. Source 확인 후 raw row와 불변 snapshot을 한 번 저장.

스모크:

- 신규 smoke-knowledge-rich-import.ts
- 신규 smoke-knowledge-import-limits.ts
- 기존 smoke:wiki-raw-ingest, smoke:wiki-store

완료 조건: 4만 자를 넘는 지원 크기의 Source를 이 경로로 보관할 수 있고, Word 그림의 위치·개수가 fixture와 맞는다. 미지원 객체가 있으면 성공 수치에 숨겨지지 않는다.

## 6. P4 — 안전한 이미지 표시·참조 수명

변경:

- renderer/chat-markdown-viewer.tsx의 img 전용 관리 asset 해석, URL transform, sanitize 규칙.
- Knowledge reader/review에 owner context 전달.
- 기존 Wiki 생성·편집·삭제, REST, Agentic tool, Markdown/ZIP import에 reference reconciliation 연결.
- 일반 Chat 첨부 제한·JPEG 축소 경로는 Knowledge 원본 보관에 재사용하지 않음.

세부 작업:

- 미리보기 variant bytes 조회와 Blob URL LRU/revoke.
- 원본 다운로드 main save dialog.
- occurrence별 캡션·대체텍스트와 참조 문서 목록.
- replace는 새 객체와 Wiki revision 생성.
- raw 삭제 후에도 Wiki가 참조하는 snapshot 열람.
- GC는 dry-run부터 시작하고 공유 참조/paused draft/export pin을 검증한 뒤 실제 회수 활성화.

스모크:

- 신규 smoke-knowledge-asset-lifecycle.ts
- 신규 smoke-knowledge-asset-renderer.ts
- 기존 smoke:markdown-security, smoke:wiki-assets, smoke:wiki-lifecycle

완료 조건: 재시작 후 이미지가 표시되고 원본 다운로드 hash가 일치한다. 임의 경로나 다른 owner로 이미지를 읽을 수 없고, 한 KB 삭제로 다른 KB의 그림이 사라지지 않는다.

## 7. P5 — LLM 분할·원문 조립

추가:

- semanticSplitPlanner.ts, splitPlanValidator.ts, draftAssembler.ts.
- split-plan system/user 및 경계 repair prompt.

변경:

- 기존 materializeMarkdownBlocks를 공용화하되 기존 단일 문서 테스트를 유지.
- 기존 llmClient와 contextWindow preflight를 이용하는 bounded planner 호출.
- src/promptResources.ts와 prompt resource 스모크에 새 prompt 등록.

세부 작업:

1. 그림·caption·표 셀 그룹 생성.
2. 모든 블록을 다루는 core/context windows 구성.
3. strict JSON 계약 검증과 인접 window 경계 조정.
4. 원문 전체 순서/누락/중복/atomicGroup/페이지 한도 검증.
5. 원문 문자열에서 초안 조립; 모델이 본문이나 자산 경로를 만들어내지 않음.
6. 단계 결과를 prompt/model/profile/options digest에 묶어 저장.
7. 64회 예산 도달 시 checkpoint를 남기고 추가 진행 선택 제공.
8. 실패 시 명시적인 구조 기준 분할 경로 제공.

스모크:

- 신규 smoke-knowledge-semantic-split.ts
- 신규 smoke-knowledge-split-budget.ts
- 기존 smoke:wiki-materialize, smoke:context, smoke:llm-continuation
- 기존 smoke:prompt-resources 및 신규 opt-in smoke-knowledge-real-llm.ts

완료 조건: mock 모델로 모든 오류 경로를 재현할 수 있고 preserve 결과가 원문 bytes와 일치한다. 실제 모델 품질 검증은 별도 opt-in 실행으로 기록한다.

## 8. P6 — 다중 초안 검토·원자적 적용

추가:

- coverageValidator.ts, applyService.ts.
- renderer/features/knowledge/split-review.ts.
- v2 draft patch/validate/apply APIs.

변경:

- wikiChangeSetReviewState의 단일 문서 가정을 버전별로 분리.
- wikiStore/applyWikiChangeSet의 v2 dispatch와 legacy 우회 차단.
- add-data/controller/events/state에 durable 세션 상태 연결.
- renderer 모듈 등록·번들 입력과 renderer architecture/module runtime 스모크에 신규 모듈 반영.

세부 작업:

1. 초안 목록·원문 범위·이미지 누락·coverage 화면.
2. 제목/태그/본문 수정, 인접 병합, 경계 재분할, 부분 제외.
3. body digest에 묶인 편집·제외 확인.
4. 500 ms autosave, 이동·적용 전 flush, 다중 창 CAS 충돌 표시.
5. source/plan/draft/asset 조건을 검증한 원자적 apply와 receipt.
6. 빈 includedItemIds는 오류, 과다 배열은 거절.
7. 저장 성공과 검색 준비 상태 분리.
8. Source만 보관하는 입력 선택과 분할 취소 이후 Source 유지 안내.

스모크:

- 신규 smoke-knowledge-split-apply.ts
- 신규 smoke-knowledge-split-review-ui.ts
- 기존 smoke:knowledge-add-data-flow-ui, smoke:wiki-lifecycle, smoke:wiki-rag-worker

완료 조건: 200개 묶음에서 일부만 적용될 수 없다. UI 우회 IPC·REST·tool, 동시 apply, commit 후 응답 유실에서도 중복 생성이나 검증 우회가 없다.

## 9. P7 — 이미지 관리·백업 v3·복구 도구

추가:

- renderer/features/knowledge/asset-library.ts.
- kbArchiveV3.ts, assetGc.ts.
- 무결성 검사와 안전한 orphan 정리 명령/API.

변경:

- exportKbZip/importKbZip의 버전별 streaming adapter.
- 기존 KB import worker에 v3 서비스 라우팅.
- README/manual에 이미지 보관·snapshot 정책·지원 한도·ZIP 호환성 추가.

세부 작업:

1. 전체/문서별 이미지 목록, 확대, download, caption, 사용처.
2. 일관된 export snapshot과 blob pin.
3. 원본·snapshot·occurrence를 포함하는 v3 manifest.
4. v1/v2 읽기 호환, v3 reference remap, skip/overwrite 전 범위 처리.
5. dry-run restore 보고와 디스크 여유·압축 해제 예산.
6. blob/snapshot reachability → trash → 지연 삭제.
7. migration 이전 복원과 feature off 상태의 읽기 호환 문서.

스모크:

- 신규 smoke-knowledge-kb-v3.ts
- 신규 smoke-knowledge-asset-gc.ts
- 기존 smoke:wiki-kb-zip, smoke:wiki-export, smoke:wiki-import-folder

완료 조건: 새 dataRoot로 복원한 후 원본 파일·이미지·출처 snapshot이 원래와 동일하다. 백업 도중 edit/delete/GC를 실행해도 묶음이 깨지지 않는다.

## 10. P8 — 결함 주입·성능·패키징·출시

아래 검증은 구현 후 실행한다. 이 설계 작업에서 실행한 것으로 기록하지 않는다.

~~~powershell
npm.cmd run build
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-schema.js
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-rich-import.js
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-semantic-split.js
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-split-apply.js
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-asset-lifecycle.js
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-kb-v3.js
~~~

새 스모크를 smoke-all에 연결하고 실제 UI 프로세스·child crash 테스트는 해당 실행 방식을 별도 등록한다. 위 명령 목록은 대표 예시이며 P1~P7의 필수 검증 전체가 출시 게이트다.

필수 결함 주입:

- rename 전후, DB transaction 전후, COMMIT 후 response 전 강제 종료.
- 활성 writer/old lease 경합, 디스크 full, DB busy, 이미지 손상.
- LLM 429/거절/끊김/잘못된 JSON/usage 없음.
- GC deleting과 새 첨부 연결 동시 실행.
- source 수정과 draft apply 경합.
- export 진행 중 문서 교체와 assets 회수.

실제 환경 검증:

- Windows 11 + Microsoft 365 Word에서 본문·복수 이미지 붙여넣기.
- 같은 DOCX를 직접 import한 결과와 canonical/그림 위치 비교.
- 지원 버전별로 성공·미지원·미검증 표 작성.
- 다크/라이트, 좁은 화면, 키보드 조작, 확대 이미지 종료 후 focus 복귀.
- Windows zip/portable 및 Linux 패키지에서 native dependency·utility 로딩.
- 비관리자 권한, 한국어 사용자명, 공백 경로, 네트워크 차단 상태.
- 16 GiB 장치에서 설계의 메모리·지연 목표 측정.

순서:

1. reader와 schema를 먼저 배포하고 새 생성 기능 off.
2. 합성/실제 Word canary로 assets와 Source 수집 활성화.
3. preserve split과 다중 apply 활성화.
4. v3 backup/restore 왕복, restart recovery, live LLM 문서별 평가 통과.
5. 전체 스모크와 패키지 검증 후 기본 on.
6. 실제 회수 GC는 dry-run 결과 검토 후 활성화.

릴리즈 자체는 별도 사용자 배포 요청에 따라 수행한다. 이 계획은 버전업·커밋·푸시·릴리즈 실행 요청을 대신하지 않는다.

## 11. 추후 기능

다음 항목은 별도 품질 기준을 가진다.

| 기능 | 선행 조건 |
| --- | --- |
| KB별 AI 재작성 | span별 원문 검토, 숫자·코드·이미지 보존 검사, 의미 평가 |
| OCR·vision 설명 | 이미지 입력 모델 지원 확인, 원문과 추출 텍스트 구분, 검색 provenance |
| native RTF/Windows clipboard 복구 | 원자적 capture/sequence, binary와 VML fixture, native 패키징 |
| 흩어진 동일 주제 통합 | 다중 source span ownership, 문맥·중복 평가 |
| 기존 KB 자동 갱신·병합 | 명시적 target 선택, source snapshot/문서 revision 충돌 처리 |
| SVG/EMF/WMF 등 미리보기 | 안전한 변환기, 실제 Word fallback 매핑, 픽셀·시간·메모리 제한 |

## 12. 완료 체크리스트

- [ ] 대표 DOCX에서 텍스트·그림·캡션을 함께 가져온다.
- [ ] clipboard에 없는 그림을 누락 상태로 정확히 표시한다.
- [ ] 긴 Source와 원본 파일을 디스크에 보관한다.
- [ ] LLM 계획이 전체 원문을 누락·중복 없이 나눈다.
- [ ] 사용자가 여러 초안을 편집·병합·재분할할 수 있다.
- [ ] 앱 재시작 후 초안과 완료 단계를 복구한다.
- [ ] 여러 KB를 단 한 번, 원자적으로 적용한다.
- [ ] 이미지가 여러 문서에서 공유되고 삭제·교체·GC가 안전하다.
- [ ] 검색 실패와 저장 실패를 구분한다.
- [ ] ZIP으로 내보내고 새 설치에서 원본·이미지·출처를 복원한다.
- [ ] 보안·장애·회귀·UI·패키징 검증과 사용자 문서를 완료한다.
