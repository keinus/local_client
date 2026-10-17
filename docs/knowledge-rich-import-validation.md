# 문서 가져오기·의미 분할 구현 및 검증

> 과거 검증 기록입니다. Source 보관·승격과 분할 UI는 이후 공통 Wiki 편집기로 대체되었습니다. 현재 사용법은 [매뉴얼](../manual.md), 생성·검수는 [구성 v3](knowledge-composition-v3.md)를 따릅니다. 아래 성공 결과는 당시 실행 증거입니다.

2026-09-04, Windows / Electron 개발 빌드.

## 구현 범위

- Knowledge 상단 문서 가져오기·분할: 텍스트, Word HTML 클립보드, DOCX, PDF, 이미지 파일, 공개 HTTP/HTTPS URL 입력.
- PDF 페이지별 본문과 래스터·벡터 그림 영역 PNG, 스캔 페이지 보관, 페이지·영역 provenance. 원본 PDF 바이트 유지.
- URL 스트리밍 다운로드, 취소·오류 정리, 리다이렉트별 DNS 검증과 IP 고정, 출처 보관과 쿼리 제거.
- 이미지 바이트 보관, 명확한 단일 이미지 대응, 불명확한 위치의 수동 연결과 변환 경고 확인.
- Source 저장은 모델 호출 없이 원본 이미지와 태그를 보관. 기존 이미지 Source의 Wiki 생성 버튼에서도 새 검토 초안을 만들 수 있음.
- Wiki 생성 시 이미지 입력 모델에 실제 이미지와 Source 제목·태그·캡션·주변 본문을 전달하고, 설명·판독 텍스트·확인 필요 항목을 생성. 원본 Source는 변경하지 않음.
- 분할 모델은 인접 원문 블록의 범위와 메타데이터를 생성. 앱이 원문과 이미지 설명을 조립하고, 생성 내용은 페이지별 검토 확인 후 저장.
- 보수적인 입력 예산, 앞뒤 문맥, 인접 구간 경계 재검토, 컨텍스트 초과 시 입력 축소, 제한된 재시도, 분석 체크포인트.
- 검토 중 제목·경로·요약·태그·본문 편집, 인접 합치기·나누기, 포함 여부, 편집·제외 확인.
- SQLite에 세션·원문 스냅샷·초안·적용 영수증 보관. 원본 변경과 초안 revision 충돌 검사, 한 트랜잭션으로 전체 Wiki 반영.
- 이미지 확대·원본 다운로드·사용 위치·설명 수정·교체·연결 제거, 참조와 유예 기간을 고려한 파일 정리.
- 이미지와 원문 스냅샷을 포함한 v3 KB ZIP. v1/v2 호환 경로 유지.
- 파서는 별도 프로세스에서 실행하고, HTML을 브라우저 문서에 파싱하거나 원격 이미지·로컬 파일 URL을 자동 조회하지 않음. Electron 보안 설정 유지.

코드는 `src/knowledge/`와 `src/workers/knowledge*Process.ts`, IPC는 `src/ipc/registerKnowledgeImportIpc.ts`, UI는 `renderer/features/knowledge/rich-import.ts`와 `asset-library.ts`에 있다. 이미지 표시는 기존 Markdown 렌더러에 문서/세션 소유권을 전달해 연결한다. 기존 문서 변경 경로도 이미지 참조를 갱신한다.

## 검증 결과

`npm run build` 성공. 최초 Word·이미지 구현에서 아래 16개 스모크 검증 성공:

| 스모크 | 확인한 내용 |
| --- | --- |
| `smoke-knowledge-document-parser` | DOCX 내 이미지·표·캡션, Unicode/CRLF 블록 보존, HTML 비실행, ZIP 경로·용량, XML entity 차단, 잘못된 LLM 범위 거부, 컨텍스트 축소·경계 확인·체크포인트 재사용 |
| `smoke-knowledge-rich-import` | Source·이미지 원본 바이트, 여러 Wiki, revision 충돌, 저장 도중 DB 실패 시 전체 롤백, 재시도 중복 방지, 기존 적용 API 우회 차단, ZIP64/v3 복원·폴더·skip·최신 관계, 이미지 교체·제거, GC 유예, Source 삭제 후 원문 유지, 중단·재개·원본 변경 거부 |
| `smoke-knowledge-rich-import-ui` | 실제 Electron IPC·파서 프로세스·LLM HTTP 경로, 클립보드 입력, 이미지 미리보기, 2개 Wiki, 편집 확인, 저장 후 목록 갱신, 이미지 관리, 렌더러 재시작 후 결과 조회, 별도 텍스트/이미지 클립보드 항목 보존 |
| `smoke-config` | 기존 설정과 `wiki.richImportEnabled` 검증 |
| `smoke-prompt-resources` | 분할 프롬프트 포함 빌드 리소스 |
| `smoke-ipc-contract` | handle/invoke와 trusted sender 경계 (이미지 Source → Wiki 확장 후 165개) |
| `smoke-electron-security` | Electron 보안 기본값 |
| `smoke-main-lifecycle` | 기존 종료 순서 |
| `smoke-wiki-store` | 기존 Wiki 저장 |
| `smoke-wiki-assets` | 기존 Wiki asset 처리 |
| `smoke-wiki-lifecycle` | Source revision과 변경안 적용 |
| `smoke-wiki-materialize` | 기존 단일 Wiki materialize |
| `smoke-wiki-kb-zip` | 기존 ZIP export/import |
| `smoke-renderer-knowledge` | Knowledge 모듈 연결 |
| `smoke-markdown-security` | 기존 Markdown 보안 계약 |
| `smoke-knowledge-add-data-flow-ui` | 기존 데이터 추가 흐름 |

새 검증은 `npm run smoke:knowledge-document-parser`, `npm run smoke:knowledge-rich-import`, `npm run smoke:knowledge-rich-import-ui`로 재실행한다. `smoke:all` 목록에도 등록했다. 이번 변경에서는 전체 `smoke:all` 대신 위 영향 영역을 실행했다.

PDF·URL 확장에서 추가한 검증:

| 스모크 | 확인한 내용 |
| --- | --- |
| `smoke-knowledge-pdf-import` | 검색 가능한 본문, 서로 떨어진 래스터 그림 2개, 벡터 도표와 내부 라벨, 스캔 페이지, 추출 PNG의 픽셀·좌표, 1,000페이지 텍스트 PDF의 마지막 페이지까지 누락 없는 처리, 손상된 PDF, 큰 이미지·디코드 실패 시 조용한 누락 방지 |
| `smoke-knowledge-url-import` | 실제 로컬 HTTP fixture로 스트리밍·리다이렉트·IP 고정, 사설/혼합 DNS·위장 루프백·HTTPS downgrade 차단, 용량·형식 검사, 취소와 부분 파일 정리, HTML 외부 이미지 비조회, IPC 소유권·중복 요청·취소, 별도 PDF 파서, SQLite Source·그림 저장, 분할 범위, 원본·출처·그림 provenance의 v3 복원 |
| 확장된 `smoke-knowledge-rich-import-ui` | 실제 Electron 파일 입력으로 PDF 업로드, 4개 그림 스크롤/지연 로딩·재방문, 페이지·OCR 경고, Wiki 저장, 이미지 관리의 PDF 페이지 표시, URL 실패 후 파일 입력으로 복구, 390px 레이아웃 |

새 스모크는 `npm run smoke:knowledge-pdf-import`, `npm run smoke:knowledge-url-import`로 실행하며 `smoke:all`에도 등록했다. 기존 문서 파서·rich import·IPC·Electron security·Knowledge renderer·Markdown security·Wiki KB ZIP도 재검증해 이번 확장의 영향 영역 10개 스모크가 통과했다. HTTP 검증은 테스트 전용 전송 함수로 공개 주소의 연결을 로컬 fixture로 매핑한다. 제품 코드에는 사설 주소 허용 플래그가 없다. 실제 인터넷 서버의 로그인·인증·접근 제한 호환성은 자동 검증에 포함하지 않는다.

PDF.js `6.3.289`와 `@napi-rs/canvas 1.0.8`을 고정했다. 현재 PDF.js는 일부 operator stream 오류에서 부분 결과를 먼저 반환하고, 이미지 디코드 실패를 null 이미지로 전달한다. 전용 worker port의 오류·null 이미지 응답을 감시해 이런 입력은 변환 실패로 처리한다. 의존성을 변경할 때 위 두 회귀 검증을 유지해야 한다. 네이티브 canvas 모듈의 `asarUnpack` 설정을 포함한다.

이미지 Source → Wiki 확장에서 추가한 검증:

| 스모크 | 확인한 내용 |
| --- | --- |
| `smoke-knowledge-image-wiki` | 모델 호출 없는 이미지·태그 Source 저장, 기존 Source 재사용, 실제 JPEG 바이트·태그·캡션 전달, 잘못된 JSON 재시도, 생성 내용 검토 필수, 원본 불변, 이미지 연결, 모델·프롬프트·입력 해시 provenance의 편집·백업·복원 유지 |
| 동일 스모크의 실패·경계 검증 | 이미지 미지원 모델 거부, 취소 후 완료한 이미지 결과 재사용, 태그 변경 시 캐시 무효화, 이미지 분석·분할 합계 64회 제한, 모델 출력의 Markdown/HTML 이스케이프, 긴 판독 텍스트 보존과 Wiki 크기 제한에 따른 분할 |
| 확장된 `smoke-knowledge-rich-import-ui` | 실제 Electron에서 이미지 파일·태그를 Source로 저장할 때 모델 호출 없음, 저장한 Source의 Wiki 생성 버튼 연결, 이미지 설명 생성·검토·승인·저장, 기존 Word/PDF/URL 흐름 유지 |
| 설정·리소스 | 이미지 요청 전용 용량 제한 검증, 이미지 설명 프롬프트를 포함한 19개 프롬프트 리소스 |

최종 빌드 후 이미지 Wiki·rich import·문서 파서·PDF·URL·Wiki KB ZIP·IPC·설정·프롬프트·Electron security·Knowledge renderer·Markdown security·rich import UI·기존 데이터 추가 흐름의 14개 스모크가 통과했다. 신규 검증은 `npm run smoke:knowledge-image-wiki`로 재실행하며 `smoke:all`에도 등록했다. UI fixture는 총 4회의 분할 요청과 2회의 이미지 분석 요청을 검증했다. 실제 외부 이미지 모델의 판독 정확도는 이 계약 검증에 포함하지 않는다.

이미지 분석은 원본을 변경하지 않고 격리 파서에서 만든 최대 2048px JPEG를 전송한다. 이미지별 완료 체크포인트에는 입력·모델·프롬프트 해시와 결과를 보관하며 base64 이미지 요청은 저장하지 않는다. 재개 시 생성 옵션을 복원하고, Source revision 및 제목·태그 변경은 생성 종료와 적용 단계에서 검사한다. 생성 설명과 provenance는 v3 ZIP에 포함한다.

Electron UI 검증은 연결된 Browser plugin이 없어 저장소의 기존 CDP 하네스를 사용했다. 데이터와 LLM HTTP 응답은 격리된 임시 환경의 fixture이며 사용자 런타임 데이터와 외부 모델을 사용하지 않았다. 최종 실행에서 renderer exception 0개, console error 0개, 390px 화면 가로 넘침 0px였다.

화면과 기계 판독 결과는 `output/knowledge-rich-import/`에 생성된다:

- `input-review-desktop.png`
- `split-review-desktop.png`, `split-review-mobile.png`
- `image-library-desktop.png`, `image-library-light.png`
- `clipboard-separate-payloads.png`
- `pdf-url-input.png`, `url-error-recovery.png`
- `pdf-input-review-desktop.png`, `pdf-input-review-mobile.png`, `pdf-image-library.png`
- `image-source-before-wiki.png`, `image-wiki-review.png`
- `evidence.json`

PDF fixture와 개별 추출 그림, 페이지/영역 메타데이터는 `output/knowledge-pdf-import/`에서 확인한다.

### 2026-09-05 PDF 페이지 수 제한 제거

가져오기 단계의 200페이지 상한과 복원 단계의 그림 출처 페이지 상한을 제거했다. 페이지를 순서대로 처리하고 렌더링 자원을 정리하는 방식은 유지한다. 페이지별로 헤더·이스케이프된 본문·그림 참조를 포함한 실제 UTF-8 출력 용량을 누적 검사한다. 원본 용량, 본문 용량, 그림 처리량, 파서 시간·메모리 한도는 계속 적용한다.

`npm run build`와 PDF 가져오기·URL 가져오기·Wiki KB ZIP·문서 파서·이미지 Wiki 스모크 5개가 통과했다. 1,000페이지 텍스트 PDF의 전체 본문과 마지막 페이지를 검증했고, URL fixture는 202페이지 PDF로 바꾸어 201·202페이지 그림의 추출·Wiki 저장·v3 백업 복원 후 페이지 번호 보존을 확인했다. 이는 페이지 수 상한 제거에 대한 회귀 검증이며 모든 대형 문서가 다른 자원 한도 내에서 처리된다는 보장은 아니다.

## 운영·호환 범위

2026-09-05 화면 개편: 가져오기 방식 선택 → 원문 옆 생성 설정 → LLM 생성 → 원문/Wiki 대조 검토로 연결한다. 선택한 Wiki의 원문 구간을 조회하는 미리보기 API를 확장하고, 구간이 해당 세션에 속하는지 검증한다. 보기·편집, 인접 분할·합치기, 확인 후 일괄 저장, 전체 원문 전환, 키보드 구분선 조절과 390px 탭 전환을 검증했다. 빌드 및 영향 영역 스모크 7개가 통과했으며 자세한 화면 비교는 루트의 [design-qa.md](../design-qa.md)에 기록했다.

구체적인 입력 한도와 사용법은 [매뉴얼](../manual.md#word이미지-가져오기와-여러-kb로-분할)을 따른다. 최초 확장 전 DB 백업을 만들고, `wiki.richImportEnabled=false`로 신규 가져오기를 중단할 수 있다. 재시작이 필요하며 기존 자료와 검토 초안·백업은 사용할 수 있다.

v3 ZIP은 첫 항목 `kb-format-v3`로 식별한다. 압축 해제 합계 8 GiB, 100,000개 항목, 본문·객체·manifest 각각 64 MiB가 한도다. 저장 완료된 문서와 참조된 원문·이미지를 백업하며 미완료 세션/초안은 포함하지 않는다. 작업 상태나 이전 앱 버전으로 복구하려면 앱을 종료한 뒤 SQLite와 `wiki_assets/`를 포함한 `data/` 전체를 함께 보관해야 한다.

실제 Microsoft Word 버전별 OS 클립보드 형식 조합, 사용자의 외부 LLM 분할·이미지 판독 품질, 최대 크기 부하·전원 차단·배포 패키지 설치는 이번 자동 검증에 포함하지 않았다. DOCX는 생성한 OOXML fixture로, 클립보드는 Electron의 ClipboardEvent fixture로 검증했다. native RTF, Word COM, 별도 OCR 엔진, 비인접 주제 합치기, EMF/WMF 미리보기는 이번 구현 범위 밖이다.
