# Local RAG Electron TODO

작성 기준:
- `manual.md`, `README.md` 기준으로 현재 구현/제약을 정리했다.
- 보안 항목은 실제 구현(`main.js`, `src/docIngest.js`, `src/secretStore.js`, `renderer/chat-markdown-viewer.jsx`)도 참고해 구체화했다.

## 1. 추가적으로 필요한 기능

- [ ] `P0` `Workspace`에서 문서 KB/코드 KB 선택, thread별 KB 바인딩, 최근 선택 복원 지원. 현재 채팅은 항상 `default` KB만 사용한다.
- [ ] `P1` 문서 수집 포맷 확대. PDF, DOCX, CSV, HTML 파일, 압축 해제 없는 단일 아카이브 메타 확인 등 실제 업무 문서 입력 폭을 넓혀야 한다.
- [ ] `P1` Repo 인덱싱 설정 확장. `.gitignore` 반영, include/exclude pattern, 최대 파일 크기, 언어별 규칙, symlink 처리 옵션이 필요하다.
- [ ] `P1` 대화 export/import, 검색 고도화 추가.
- [ ] `P1` Provider API 확장. `/v1/embeddings`와 추가 호환 계층을 제공해 외부 툴 연동 범위를 넓혀야 한다.
- [ ] `P2` 설정, 히스토리, KB, 시크릿의 선택적 백업/복원 기능 추가. 운영 이전과 장애 복구를 수동 파일 복사에 의존하지 않게 해야 한다.
- [ ] `P2` 대규모 저장소용 watcher 또는 스케줄 재인덱싱 추가. 현재는 수동 재인덱싱 중심이라 유지 비용이 높다.

## 2. 수정해야 할 기능

- [ ] `P0` 설정 저장값과 실제 적용값을 UI에서 분리 표기한다. 특히 upstream token, `Base URL`, 모델, provider 관련 값은 "저장됨"과 "재시작 후 적용" 상태를 명확히 보여줘야 한다.
- [ ] `P1` 긴 대화 자동 요약 재시도 UX 보완. 요약이 언제 발생했는지, 어떤 메시지가 압축됐는지, 재시도 실패 원인이 무엇인지 사용자에게 보여줘야 한다.
- [ ] `P1` `provider.listenHost`, `provider.port`, `provider.requestBodyMaxBytes`, `provider.rateLimitRpm`, `upstream.profileId`를 UI에서 안전하게 수정할 수 있게 한다.
- [ ] `P1` Windows portable/WSL 빌드 안정화와 배포 체크리스트 정리. 현재 문서상 빌드 실패 가능성이 커 운영 비용이 높다.
- [ ] `P2` 로그/진단 화면 개선. `Raw diagnostics` 외에 최근 실패 작업, KB 상태, 인덱스 크기, 저장 용량, 마지막 에러 원인을 카드 형태로 보여주면 운영성이 좋아진다.

## 3. 더 발전시켜야 할 내용

- [ ] `P1` RAG 품질 평가 체계 구축. retrieval recall, top-k, chunking, context budget, 응답 품질을 regression test로 관리해야 한다.
- [ ] `P1` Doc/Code 검색 고도화. metadata filter, tag filter, hybrid score tuning, reranking, source dedupe, chunk preview를 지원해야 한다.
- [ ] `P1` 로컬 임베딩/재랭킹 모델 선택지 추가. upstream 의존을 줄이고 완전 로컬 모드 경쟁력을 높여야 한다.
- [ ] `P1` 대규모 레포/문서셋 성능 개선. 병렬 인덱싱, 배치 크기 조절, 취소 응답성, 메모리 상한 제어가 필요하다.
- [ ] `P2` 상태 관측성 강화. 인덱싱 속도, 큐 길이, 평균 응답 시간, 문서 수, 코드 파일 수 같은 운영 메트릭을 누적해야 한다.
- [ ] `P2` 설정/데이터 스키마 버전 관리와 마이그레이션 체계 확립. 버전 업 시 설정, KB, 시크릿 포맷 변화를 안전하게 처리해야 한다.

## 4. 보안적으로 보강해야 할 내용

- [ ] `P0` URL 문서 수집의 SSRF 방어 추가. 현재는 redirect, timeout, size 제한은 있지만 localhost, private IP, link-local, metadata endpoint, DNS rebinding, redirect 후 내부망 유입 차단이 필요하다.
- [ ] `P0` 시크릿 저장소를 OS 보안 저장소와 연동한다. 현재 AES-GCM 암호화는 되어 있지만 master key도 같은 `data/secrets` 아래에 있어 로컬 탈취 저항성이 약하다.
- [ ] `P0` 파일/레포 인덱싱 경로 검증 강화. symlink traversal, 네트워크 경로, 특수 파일, binary 파일, 초대형 파일, 순환 디렉터리를 차단하거나 명시적으로 처리해야 한다.
- [ ] `P0` Markdown/Mermaid 렌더링 보안 회귀 테스트 추가. Markdown sanitize와 Mermaid strict 모드가 있어도 SVG 주입과 raw HTML 허용 범위가 바뀌면 XSS가 생길 수 있으니 테스트로 고정해야 한다.
- [ ] `P1` Provider 노출 정책 강화. 기본 loopback 유지, non-loopback 바인딩 시 강한 경고/확인, per-client key 또는 key rotation, 접속 출처 제한이 필요하다.
- [ ] `P1` 로그 민감정보 마스킹 강화. provider key, upstream token, `Authorization` 헤더, 외부 URL query, 로컬 민감 경로가 로그나 진단 JSON에 남지 않도록 해야 한다.
- [ ] `P1` rate limit와 동시성 제한을 기본 활성화 수준으로 재설계한다. 현재 `provider.rateLimitRpm=0`은 무제한이므로 로컬 악성 프로세스나 오동작 클라이언트에 취약하다.
- [ ] `P1` 외부 링크 열기 정책 검증 강화. `shell.openExternal` 허용 origin 관리 UI, 문서화, 테스트가 필요하며 스킴 우회나 allowlist 오설정을 막아야 한다.
- [ ] `P1` 의존성/공급망 보안 강화. lockfile 점검, 정기적 `npm audit`, SBOM 생성, 릴리스 해시 검증, 서드파티 라이브러리 업데이트 정책이 필요하다.
- [ ] `P2` 시크릿 회전/폐기 절차 마련. provider key와 upstream token을 UI에서 재발급/폐기하고 손상된 secret blob 복구 동작을 운영 친화적으로 만들어야 한다.
- [ ] `P2` Electron 렌더러 보안 정책을 테스트로 고정한다. `contextIsolation`, `sandbox`, 외부 리소스 로드 차단, 내비게이션 차단 상태가 릴리스마다 유지되도록 해야 한다.
