# Bug Audit and Repair Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 코드 검토와 기능 검사로 확인한 잘못된 서버 주소 저장 문제 및 문서 버전 불일치를 최소 범위로 수정한다.

**Architecture:** 기존 `config:save` 경계에서 변경된 upstream 주소를 저장 전에 검증한다. 기존 설정을 읽는 경로는 유지해 잘못된 주소를 가진 사용자도 Admin에서 복구할 수 있게 한다. 문서는 현행 버전 표기만 수정하고 런타임 기준표는 기존 생성기로 갱신한다.

**Tech Stack:** TypeScript / ES2022 / CommonJS, Electron IPC, 기존 Node/Electron 스모크 스크립트.

**Spec:** 사용자 요청인 “버그 수정 계획, 코드 및 기능 테스트로 버그 확인”과 후속 “계획대로 두 문제 수정하고 전체 스모크 테스트까지 다시 확인”, [AGENTS.md](../../../AGENTS.md), 아래 확인된 동작과 성공 조건. 조사 결과와 승인된 구현 계획이며 수정 후 검증 결과는 문서 끝에 기록한다.

## Global Constraints

- 기준: 2026-11-16, `D:\study\local_client`, `main`, HEAD `3e162e0829dda2dfd8acaafe5fcbfe78700cae25`, package `0.7.26`.
- 조사 시작 시 기존 변경 파일 13개가 있었다. 기존 변경을 보존하고 이번 수정과 무관한 코드·스타일·기능을 변경하지 않는다.
- 구현 기준은 `tsconfig.json`의 TypeScript, ES2022, CommonJS다.
- `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`를 약화하지 않는다.
- 임시 데이터·모의 upstream으로 검증한다. 사용자 DB, 실제 인증정보, 외부 LLM을 사용하지 않는다.
- 웹 UI 확인은 Chrome을 사용한다. 기존 Electron smoke는 실제 앱 경로를 검증한다.
- 새 의존성, 설정 옵션, 엔진 변경, 버전업·커밋·배포는 이 계획의 범위가 아니다.

## 확인된 문제와 성공 조건

### F1 — P2: 사용할 수 없는 upstream 주소가 기존 설정을 덮어쓴다

- 위치: `src/ipc.ts:2293`의 `config:save`, `src/config.ts:338`의 `normalizeRuntimeConfig`, `src/agentic/codexConfig.ts:58`의 런타임 URL 검증.
- 재현: 정상 주소 `http://127.0.0.1:1/proxy`를 가진 임시 설정에서 실제 `config:save` 핸들러로 `not-a-url`을 저장한다.
- 실제: 반환값의 saved/applied, 디스크, 재로드 값이 모두 `not-a-url`이 된다. `restartRequired`는 false다. 실제 모델 목록 핸들러는 `upstream_model_catalog_url_missing`, 생성 gateway는 `ERR_INVALID_URL / Invalid URL`을 반환한다. 재현 중 네트워크 요청은 0건이었다.
- UI 영향: 저장 이후 연결 상태 갱신에서 실패한다. 실제 controller는 최종적으로 “설정은 저장됐지만 연결 상태를 갱신하지 못했습니다…” 경고를 표시할 수 있다. Chrome 미리보기의 모의 저장 성공 표시만으로 이 결함을 판정하지 않았다.
- 원인: 과거 `a918952`의 API 경로 변경에서 접미사 제한과 함께 URL 형식 검증도 제거되었다. 현재 저장 검증은 값을 통과시키지만 실제 생성 경로는 유효한 HTTP(S) URL을 요구한다.
- 성공 조건: 잘못된 새 주소를 거절하고 기존 저장 파일·적용 설정을 보존한다. 이미 잘못된 주소가 저장되어 있어도 앱 시작, 다른 설정 변경, 주소 수정·비우기는 가능해야 한다.
- 증거: [재현 스크립트](../../../output/bug-audit-2026-11-16/repro-config-url.cjs), [재현 결과](../../../output/bug-audit-2026-11-16/repro-config-url.json), [독립 재실행](../../../output/bug-audit-2026-11-16/repro-config-url-root-check.log).

### F2 — P2: 문서 버전 불일치로 전체 스모크가 중단된다

- 위치: `README.md:17`, `prd.md:9`, `spec.md:3`, `docs/runtime-reference.md:6`.
- 재현: `npm.cmd run smoke:all` 또는 빌드 후 `node build/scripts/smoke-doc-contracts.js`.
- 실제: 패키지는 `0.7.26`인데 네 문서는 `0.7.25`로 남아 있다. 전체 스모크가 33번째 항목인 문서 검사에서 종료되어 이후 142개 항목을 실행하지 않는다.
- 추가 확인: 메모리 안에서 첫 기준표 검증만 생략한 진단에서도 README·PRD·스펙의 버전 불일치가 각각 검출됐다. 따라서 `docs:sync`만 실행하면 세 문서의 실패가 남는다.
- 성공 조건: 현행 네 문서의 버전이 package와 일치하며 원래 `smoke:docs`가 통과한다. 날짜가 붙은 과거 기록의 버전은 변경하지 않는다.
- 증거: [전체 검사 로그](../../../output/bug-audit-2026-11-16/smoke-all-unsandboxed.log), [후속 문서 진단](../../../output/bug-audit-2026-11-16/docs-after-reference-diagnostic.log).

## 수정 전 조사 검증 결과

- 전체 빌드: Node TypeScript, 라이선스 생성, 렌더러 번들 통과.
- `smoke:all`의 기존 175개 항목을 모두 실행했다. 원래 실행은 문서 실패에서 중단됐으며, 조사용 실행기가 원본 목록의 나머지 142개 명령을 수정 없이 순차 실행했다.
- 최초 항목별 결과: 173개 통과, 문서 검사 1개 실패, `smoke-llm-continuation` 1회 비정상 종료.
- `node build/scripts/smoke-llm-continuation.js`를 동일 작업 폴더에서 재실행하면 통과했다. Electron Node 대조 실행도 종료 코드 0이었다. 최초 종료 코드 `3221226505` (`0xC0000409`)의 원인은 확인되지 않았다. 재현된 제품 결함이나 완전히 해결된 문제로 간주하지 않는다.
- 조사 당시 재실행을 반영한 결과는 174개 통과, 문서 검사 1개 실패다. 원래 전체 명령 자체가 통과했다는 뜻은 아니다.
- 전체 목록 외 8개 검사 통과: `search-benchmark`, `search-deadline`, `conversation-grid`, `knowledge-wiki-agent`, `knowledge-wiki-agent-integration`, `knowledge-wiki-agent-lifecycle`, `admin-product-flow`, `wiki-rag-worker`.
- Chrome: `http://127.0.0.1:4337/`의 기존 관리 화면 미리보기에서 초기 렌더, 저장 실패 시 초안 보존, 재시도 성공, 검색 결과 없음·검색 해제를 확인했다. 경고·오류 콘솔 기록은 0건이었다. 메모리 IPC를 사용한 화면 검사이며 실제 서버 접속 성공을 증명하지 않는다.
- 샌드박스의 Codex timeout과 Electron `debugger_not_ready`는 동일 코드의 제한 밖 재실행에서 통과했다. 이 둘은 제품 결함으로 계산하지 않았다.
- 실제 외부 모델 품질·SSH 서버·배포 설치본·사용자 DB는 검사하지 않았다. 코드 검토는 최근 변경, 설정 저장, Wiki 작성, Agentic 상태 전환 및 실패 경로 중심이며 전 소스의 완전 검증은 아니다.
- 증거: [전체 명령 목록](../../../output/bug-audit-2026-11-16/suite-manifest.json), [후속 142개 결과](../../../output/bug-audit-2026-11-16/remaining-results.json), [continuation 재실행](../../../output/bug-audit-2026-11-16/llm-continuation-repeat.log).

## Review Focus

1. 잘못된 주소로 바꾸는 경우: 저장 파일과 적용 설정이 모두 보존되고 임베딩 reset/probe 이전에 거절된다 — Task 1.
2. 이전 버전에서 저장한 잘못된 주소: 앱을 시작할 수 있고 다른 설정 저장 및 주소 복구를 할 수 있다 — Task 1.
3. 초기 설정과 연결 해제: 빈 주소 저장을 허용한다 — Task 1.
4. 정상 연결 형식: HTTP/HTTPS, LAN·IPv6, `/v1`, 프록시 접두 경로, 사용자 API 경로를 유지한다 — Task 1.
5. 생성 경로에서 거절할 주소: 비HTTP 프로토콜, 사용자정보, query·fragment를 새 주소로 저장하지 않고 오류에 입력 원문을 노출하지 않는다 — Task 1.

## Task 1: 잘못된 주소 교체를 저장 전에 거절

**Files:**
- Modify: `src/ipc.ts` — `config:save`의 candidate 정규화 직후 검증.
- Test: `scripts/smoke-ipc-contract.ts` — 실제 trusted handler와 임시 dataRoot를 사용하는 회귀 검사.
- Test: `scripts/smoke-config.ts` — 기존 저장값 로드와 허용 경로의 호환성.

**Interfaces:**
- Consumes: 기존 `config:save(event, { config })`, `getAppliedConfig()`, `normalizeRuntimeConfig(rawConfig)`.
- Produces: 기존 설정 snapshot 응답을 유지한다. 잘못된 새 주소는 `invalid_config: upstream.baseUrl`을 포함하는 오류로 거절한다. 새로운 IPC나 설정 키는 추가하지 않는다.

- [x] **Step 1: 실제 IPC 실패 회귀 검사 추가**

  조사용 재현 파일의 임시 dataRoot·trusted handler 등록 방식을 기존 smoke에 옮긴다. 테스트 helper는 `async function checkConfigSaveUrlValidation(): Promise<void>`로 두고 기존 `main()`에서 호출한다. 아래 검사를 정상 주소가 저장된 fixture에서 수행한다. `strictAssert`는 `node:assert/strict`이며 `handlers`, `trustedEvent`, `runtimeState`, `configFile`은 fixture가 만든 값이다.

  ```typescript
  const beforeDisk = fs.readFileSync(configFile, 'utf8');
  const beforeApplied = structuredClone(runtimeState.appliedConfig);
  await strictAssert.rejects(
    handlers.get('config:save')(trustedEvent, {
      config: { ...beforeApplied, upstream: { ...beforeApplied.upstream, baseUrl: 'not-a-url' } }
    }),
    /invalid_config: upstream\.baseUrl/
  );
  strictAssert.equal(fs.readFileSync(configFile, 'utf8'), beforeDisk);
  strictAssert.deepEqual(runtimeState.appliedConfig, beforeApplied);
  ```

  같은 fixture에서 새 주소 `http://`, `ftp://127.0.0.1`, `http://user:pass@127.0.0.1`, `http://127.0.0.1?x=1`, `http://127.0.0.1#part`도 거절한다. 오류 문자열에 입력 원문을 포함하지 않는지 확인한다.

- [x] **Step 2: 수정 전 실패 확인**

  Run: `npm.cmd run build:node`, `node build/scripts/smoke-ipc-contract.js`.
  Expected: malformed 주소 저장이 아직 성공하므로 rejection assertion이 실패하고 `SMOKE FAIL:` 및 비정상 종료 코드를 남긴다.

- [x] **Step 3: 저장 경계에 최소 검증 추가**

  `src/ipc.ts`의 기존 `config:save` 핸들러에서 후보 주소와 현재 적용 주소가 다를 때만 검사한다. 빈 문자열은 허용한다. 그 외는 문자열이며 `new URL()`로 해석 가능한 HTTP(S), hostname 존재, username/password/search/hash 없음 조건을 만족해야 한다. 실패 시 일반적인 필드 오류를 던진다. 임베딩 reset/probe 및 저장보다 먼저 검사하고 네트워크 접속 검사는 하지 않는다.

  `loadRuntimeConfig`나 전역 `validateRuntimeConfig`의 로드 조건은 강화하지 않는다. 그렇게 하면 이미 저장된 잘못된 주소 때문에 앱이 시작되지 않아 Admin 복구가 막힐 수 있다. MCP 전용 저장 경로도 변경하지 않는다. 기존 Admin controller의 오류 표시를 사용한다.

- [x] **Step 4: 복구·호환성 회귀 검사 추가 및 같은 명령 재실행**

  `''`, `http://127.0.0.1:8080`, `http://192.168.50.23:8080/v1`, `https://example.invalid/proxy`, `http://[::1]:8080/proxy`가 저장·적용되고 사용자 API 경로가 유지되는지 확인한다. 외부 요청은 0건이어야 한다.

  이전 설정 파일에 `not-a-url`이 있는 경우 로드가 가능해야 한다. 주소를 그대로 둔 다른 설정 저장, 정상 주소로 교체, 빈 주소로 복구도 성공해야 한다. 잘못된 값을 직접 파일로 준비하는 것은 이전 버전 데이터에 대한 테스트 fixture다.

  Run: `npm.cmd run build:node`, `node build/scripts/smoke-ipc-contract.js`, `node build/scripts/smoke-config.js`, `node build/scripts/smoke-admin-product-flow.js`.
  Expected: 모두 종료 코드 0. 기존 IPC 수·신뢰 경계·설정 검증·저장 실패 시 초안 보존 검사도 유지된다.

## Task 2: 현재 문서 버전 동기화

**Files:**
- Modify: `README.md:17`, `prd.md:9`, `spec.md:3` — 현행 버전만 `0.7.26`으로 갱신.
- Generate: `docs/runtime-reference.md` — 기존 `scripts/sync-runtime-docs.ts` 사용.
- Test: 기존 `scripts/smoke-doc-contracts.ts`.

**Interfaces:**
- Consumes: `package.json.version`, 기존 `runtimeReference()` 및 문서 계약 검사.
- Produces: 현재 패키지 버전과 일치하는 현행 문서. 코드·패키지 버전은 변경하지 않는다.

- [x] **Step 1: 원래 문서 검사 실패 재확인**

  Run: `npm.cmd run smoke:docs`.
  Expected: `runtime reference is stale; run npm run docs:sync`로 실패. 제품 버전이 달라졌다면 그 시점의 package 버전을 기준으로 한다.

- [x] **Step 2: 현행 표기 수정 및 기준표 생성**

  README·PRD·스펙의 위 세 위치를 갱신하고 `npm.cmd run docs:sync`를 실행한다. 과거 릴리즈 기록이나 날짜가 붙은 계획 문서는 바꾸지 않는다.

- [x] **Step 3: 원래 명령으로 성공 확인**

  Run: `npm.cmd run smoke:docs`.
  Expected: `ok: true`, `documents: 15`, 현재 package 버전, 종료 코드 0.

## 최종 검증과 인계

- [x] 제품 수정 후 `npm.cmd run smoke:all`을 원래 명령 그대로 실행한다. 이번 조사용 이어 실행 결과로 전체 통과를 대신하지 않는다.
- [x] 공용 설정 저장 경로의 영향 검증으로 `smoke:search-benchmark`, `smoke:search-deadline`, `smoke:mcp-rag`, `smoke:wiki-rag-worker`, `smoke:agentic-rag`, `smoke:embedding-host-rpc`를 확인한다.
- [x] `smoke-llm-continuation`의 비정상 종료가 다시 발생하면 원인·로그·런타임을 수집한다. 재실행으로 숨기거나 assertion/타임아웃을 완화하지 않는다. 이번 전체 실행에서는 재현되지 않았으며, 이전 종료 원인은 확인되지 않은 관찰사항으로 남긴다.
- [x] 실제 Electron Admin에서 잘못된 주소 입력 → 저장 거절 → 기존 설정 유지 → 올바른 주소 재입력 흐름을 확인한다. Chrome의 mock 저장 응답만으로 백엔드 수정을 통과 처리하지 않는다.
- [x] `git diff --check`와 변경 범위를 확인하고 결과·한계를 보고한다. 기존 사용자 변경을 포함한 커밋·릴리즈는 별도 요청 범위다.

## 조사 완료 체크

- [x] 작업 트리와 성공 조건 확인.
- [x] 빌드, 기존 175개 항목, 추가 8개 기능 검사 실행.
- [x] 환경 제약·재현된 결함·재현 불가 종료를 구분.
- [x] 실제 IPC 재현과 독립 검토로 F1 확인.
- [x] 문서 검사 뒤에 숨은 추가 버전 불일치 확인.
- [x] Chrome 저장 실패·초안 보존·재시도·검색 상태 확인.
- [x] 수정 계획의 범위, 인터페이스, 회귀 조건을 자체 검토.

## 수정 후 검증 — 2026-11-16

- F1: 새 실제 IPC 회귀 검사는 수정 전 `SMOKE FAIL: Missing expected rejection.`으로 실패했다. 저장 경계에 검증을 추가한 뒤 동일 빌드·검사 명령이 통과했다. `smoke-config`, `smoke-admin-product-flow`도 통과했다. 이전 잘못된 설정의 로드·수정·비우기와 허용 URL 및 API 경로 호환성은 새 IPC 검사에 포함했다.
- F2: 원래 `npm.cmd run smoke:docs`의 실패를 확인하고 현행 문서 네 곳을 `0.7.26`으로 동기화했다. 동일 명령 재실행 결과는 `ok: true`, `documents: 15`, `version: 0.7.26`이다.
- 실제 Electron Admin: 잘못된 주소 저장 거절, 디스크·적용 설정 보존, 입력 초안 보존, 정상 프록시 주소 재입력 및 저장 성공을 확인했다. 렌더러 오류는 0건이다.
- 증거: [IPC 실패](../../../output/bug-fix-2026-11-16/ipc-red.log), [IPC 성공](../../../output/bug-fix-2026-11-16/ipc-green.log), [문서 실패](../../../output/bug-fix-2026-11-16/docs-red.log), [Electron 복구](../../../output/bug-fix-2026-11-16/admin-url-recovery.log).
- 원래 `npm.cmd run smoke:all`: 전체 빌드와 **175/175 항목 통과**, 종료 코드 0. 중단·이어 실행·재시도 없이 완료했다. [전체 로그](../../../output/bug-fix-2026-11-16/smoke-all.log).
- 추가 `npm.cmd run smoke:search-benchmark`, `npm.cmd run smoke:search-deadline`, `npm.cmd run smoke:wiki-rag-worker`: **3/3 통과**, 모두 종료 코드 0. MCP RAG·Agentic RAG·임베딩 호스트 RPC는 원래 전체 목록에서 통과했다. [추가 검사 결과](../../../output/bug-fix-2026-11-16/extra-results.json).
- 독립 검토: 이번 수정 6개 파일에 Critical/Important/Minor 지적 0건. 커밋이 없는 계획이므로 커밋 범위 대신 해당 파일들의 작업 트리 diff를 검토했다. 기존의 무관한 변경은 이 코드 검토 대상 밖이며, 전체 스모크는 현재 작업 트리를 검증했다.
- `git diff --check` 통과. 기존 변경 파일 13개의 SHA-256이 조사 시작 시점과 모두 일치한다. 제품·회귀 검사·현행 문서 6개 파일과 이 계획의 진행 기록만 수정했다. 버전업·커밋·배포는 수행하지 않았다.
- 검사에는 임시 데이터와 모의 upstream을 사용했다. 실제 외부 LLM·SSH 서버·사용자 DB·배포 설치본의 검증을 의미하지 않는다.
