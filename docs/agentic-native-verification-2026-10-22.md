# Agentic C/C++ 검증 개선 — 2026-10-22

## 확인한 빈틈

기준 커밋 `d2dcb00`에는 파일 변경 관찰, 오래된 검증 무효화, 실패한 명령의 재검증, 안전한 patch가 이미 있다. 이번 작업에서는 다음 빈틈을 보완했다.

- `g++`/`clang++`/MSVC 직접 호출과 Make/Ninja/MSBuild가 검증 명령으로 인식되지 않았다. 실제 컴파일 실패가 완료 판정의 실패 검사 목록에 들어가지 않을 수 있었다.
- 코드 확장자 목록에서 `.cc`, `.hh`, `.ipp` 등이 빠져 있었다.
- C/C++ 변경 후 검사 생략을 허용하거나 단일 문법 검사·관계없는 테스트 성공으로 검증 상태를 표시할 수 있었다. 자유 함수 선언·정의 이름이 달라도 각 번역 단위의 문법 검사는 통과할 수 있다.
- 컴파일러 진단이 긴 도구 출력·과거 대화에만 남으면 다음 수정 단계가 오류 위치를 놓칠 수 있었다.

## Hermes / OpenCode에서 확인한 구현

2026-10-22에 공식 GitHub 소스를 직접 읽었다. 구현을 그대로 복사하지 않고 검사 결과를 모델의 다음 작업에 연결하는 방식을 적용했다.

| 대상 | 확인한 동작 | 이 저장소에 반영한 판단 |
| --- | --- | --- |
| Hermes `8f555f4f920066d088096718309e8e14a504009a` | 파일 쓰기 후 lint 및 선택적 LSP 진단. 편집 이전 오류와 새 오류를 구분하며, 기존 오류만 남아 있어도 정상으로 표시하지 않음. C/C++ clangd는 실제 프로젝트 설정 파일을 기준으로 선택 | 실제 오류를 다음 수정 단계에 남기고, 미실행을 성공과 구분. C++의 include/define/표준을 추측하는 파일별 자동 컴파일은 추가하지 않음 |
| OpenCode 배포판 `v1.19.3` | edit 결과에 LSP 오류를 포함. clangd의 루트는 `compile_commands.json`, `compile_flags.txt`, `.clangd`로 결정 | 오류 → 관련 선언/정의 재확인 → 수정 → 재검증의 피드백을 기존 terminal/runtime에 연결 |
| OpenCode 개발 브랜치 `1b1ad488f833e37af57d903d995a3bdbef752756` | 새 core edit/write 코드의 LSP 연결은 TODO. 현재 문서는 LSP가 기본 비활성이며 프로젝트 CLI 검사를 대안으로 권고 | 배포판과 개발 브랜치를 구분. LSP 도입만으로 C++ 문제를 해결했다고 해석하지 않음 |

근거: [Hermes lint/LSP](https://github.com/NousResearch/hermes-agent/blob/8f555f4f920066d088096718309e8e14a504009a/tools/file_operations_lint.py), [Hermes clangd 등록](https://github.com/NousResearch/hermes-agent/blob/8f555f4f920066d088096718309e8e14a504009a/agent/lsp/servers.py), [OpenCode 배포판 edit](https://github.com/anomalyco/opencode/blob/v1.19.3/packages/opencode/src/tool/edit.ts), [OpenCode 배포판 clangd](https://github.com/anomalyco/opencode/blob/v1.19.3/packages/opencode/src/lsp/server.ts), [OpenCode 개발판 edit](https://github.com/anomalyco/opencode/blob/1b1ad488f833e37af57d903d995a3bdbef752756/packages/core/src/tool/plugin/edit.ts), [OpenCode LSP 문서](https://opencode.ai/docs/lsp/).

## 적용 범위

1. C/C++ 파일을 바꾸면 도구 결과에 선언·정의·호출부와 실제 프로젝트 빌드 확인 안내를 붙인다. 모델이 일련의 관련 편집을 마친 뒤 검사하므로, 헤더만 먼저 바꾼 중간 상태에서 편집을 거부하지 않는다.
2. 일반적인 직접 컴파일러 호출과 네이티브 빌드 명령을 인정하고 컴파일 전용과 빌드를 구분한다. 도움말, 전처리, dry-run, clean, 셸 연결 명령은 성공 근거로 삼지 않는다. response file은 숨겨진 옵션을 추측하지 않는다.
3. C/C++ 변경에는 현재 상태의 빌드 근거가 필요하다. 문법 검사만 통과하거나 관계없는 Node 테스트가 성공해도 검증 완료로 표시하지 않는다. 실제 실패는 같은 명령·작업 폴더의 성공 재실행으로 해소한다.
4. 실패 검사에 제한된 진단 원문을 보존하고 작업 문맥과 완료 복구에 포함한다. 진단은 신뢰하지 않는 도구 데이터로 취급한다. 종료 신호가 있는 프로세스는 정상 완료로 인정하지 않는다.
5. 검증 환경이 없거나 사용자가 검사하지 말라고 했다면 현재 빌드 미검증을 명시하고 종료할 수 있다. 설치·추가 MCP·상주 언어 서버·프로젝트 프로필 파서는 추가하지 않았다.
6. 성공한 직접 컴파일러 호출의 명시적 `-o`/`/Fe` 출력을 읽기 정책 안에서 해시로 연결한다. 같은 실행에서 내용이 일치하는 실행 파일의 경로 지정 호출은 `native-execution` 검사로 기록한다. 빌드가 성공해도 실행이 실패하면 그 실패를 재실행으로 해소해야 한다. 최대 32개·파일당 기존 4 MiB 해시 한도이며 세션을 다시 시작하면 새 빌드로 연결을 수립한다. 임의 실행 파일이나 PATH 이름만으로 검증을 인정하지 않는다.

## 재현

```powershell
npm.cmd run smoke:agentic:native-verification
npm.cmd run smoke:agentic:completion-evidence

# 설치된 GCC/Clang 드라이버가 PATH에 없다면 실행 파일 경로를 지정한다.
$env:AGENTIC_CXX = 'C:/msys64/mingw64/bin/g++.exe'
$env:AGENTIC_EVAL_CONFIG_ROOT = 'node_modules/electron/dist/data'
$env:AGENTIC_EVAL_OUTPUT = 'output/agentic-native-quality/recheck'
$env:REAL_LLM_CASES = 'cpp-contract'
$env:AGENTIC_EVAL_STRATEGIES = 'baseline'
$env:REAL_LLM_CASE_TIMEOUT_MS = '360000'
npm.cmd run eval:agentic:coding
```

스모크는 실제 C++17 컴파일러로 const 불일치, 문법 검사가 놓치는 자유 함수명 불일치, 링크 실패, 수정 후 컴파일·링크·실행, 뒤늦은 헤더 변경, 백그라운드 검사, 대화 복원, 독립 채점기의 실패·성공을 확인한다. 컴파일러가 없으면 해당 실행은 명시적으로 SKIP하며 통과로 세지 않는다. `AGENTIC_CXX`를 지정했는데 실행할 수 없으면 실패한다.

실제 모델 평가의 `cpp-contract`는 읽기 전용 공개 헤더와 호출부, 오류가 있는 구현을 제공한다. 별도 채점기가 보호 파일 보존과 새 입력의 실제 컴파일·링크·실행 결과를 확인한다. 모델 평가 결과와 검증 한계는 아래에 기록한다.

## 검증 결과

앱에 저장된 `unsloth/qwen3.8-27b@q4_k_m`, `xhigh`, temperature 0, 출력 한도 8,192 tokens, 파일 분할 쓰기 활성화, 사례별 360초 조건으로 순차 실행했다. 설정과 인증 정보는 변경하거나 출력하지 않았다. 비교본은 현재 빌드 사본에서 이번 변경의 핵심 3개 런타임 파일과 공통 프롬프트를 `d2dcb00` 버전으로 되돌린 별도 폴더다. 기타 현재 작업 트리의 모듈은 동일하게 유지했다.

| 항목 | 수정 전 비교본 | 기본 이식본 |
| --- | --- | --- |
| 독립 채점기의 C++ 컴파일·링크·실행 | 통과 | 통과 |
| 공개 헤더·호출부·지침·보호 파일 보존 | 통과 | 통과 |
| 런타임 검증 기록 | checks가 비어 있고 verified=false | 독립된 빌드 명령의 종료 코드 기록, verified=true |
| 모델 호출 / 도구 호출 | 10 / 12 | 10 / 14 |
| 소요 시간 | 269.8초 | 356.3초 |

수정 전도 코드는 올바르게 고쳤다. 평가의 전체 판정이 실패한 이유는 C++ 검사 근거를 기록하지 못했기 때문이다. 따라서 이를 코드 정답률 0→100%나 속도 개선으로 해석하지 않는다. 기본 이식본은 처음에 빌드·실행·종료 코드 출력이 섞인 명령을 보냈고, 도구의 안내에 따라 컴파일과 실행을 독립 호출로 다시 수행했다. 한 번의 `invalid_tool` 복구도 있었다. 두 실행 모두 단회 평가다.

후속으로 실행 파일의 검사 근거 연결과 실패 진단의 작업 문맥 보존을 보강했다. 최종 런타임에서는 같은 성공 모델 기록의 14개 도구 호출을 새 임시 폴더에서 재실행해 빌드와 실행 2건의 검증 연결 및 최종 완료를 확인했다. 이는 모델을 다시 호출한 독립 평가가 아니다. 초기 재생은 파일 분할 쓰기 옵션을 누락해 테스트 파일 작성이 거부되었고, 원 평가의 옵션으로 맞춘 재생이 통과했다.

최종 C++ 스모크는 실제 GCC로 컴파일 오류, 링크 오류, 빌드 후 산술 동작 실패를 각각 재현하고 수정·재빌드·재실행을 확인했다. 컴파일 전용과 빌드의 구분, 무관한 테스트 성공, 바이너리 변조, 도움말·dry-run, 오래된 헤더 검증, 백그라운드 실행과 세션 복원도 검사했다. TypeScript 빌드와 기존 완료 근거·실행 근거·런타임 루프·작업 기록·문맥 복구·파일 staleness·도구 진단·실행 사전검사·오류 표면·코딩 채점기 스모크를 함께 확인했다.

원시 자료는 Git에서 제외되는 `output/agentic-native-quality/`에 보존한다: `before/report.json`, `improved/report.json`, `final-replay.json`, 비교본 생성 스크립트 `prepare-baseline.cjs`, 재생 스크립트 `replay-final.cjs`. 테스트 fixture와 독립 채점기는 `scripts/fixtures/agentic-native-coding.ts`, 회귀 검사는 `scripts/smoke-agentic-native-verification.ts`에 있다.

## 한계

명령 인식은 전체 빌드 그래프의 의미 분석이 아니다. 실제로 영향받은 대상이 선택됐는지는 프로젝트 지침과 모델의 조사에 의존한다. 정적 라이브러리 빌드만 성공해도 최종 실행 파일의 링크나 모든 런타임 버그를 보증하지 않는다. 임의 래퍼·response file은 자동 판정하지 않으며, 문법 검사와 최종 링크·테스트를 구분해야 한다. 이미 제공되는 Serena를 필요할 때 사용할 수 있지만 이번 변경에서 LSP를 자동 연결하지 않았다.

관찰에는 기존 파일 수·바이트·시간 한도가 적용된다. `build/`, `bin/`, `obj/` 등의 빌드 출력 폴더는 일반 관찰에서 제외한다. 그 밖의 위치에 생성되는 바이너리는 파일 변경으로 관찰되어 백그라운드 검증을 오래된 결과로 만들 수 있으므로 프로젝트의 전용 빌드 폴더를 사용한다. 모든 C++ 프로젝트나 모델의 오류율 감소를 입증하는 대규모 평가는 아니다.

직접 빌드 산출물의 실행 연결도 기존 읽기 정책을 준수한다. 기본 정책에서 읽기가 금지된 `build/` 아래 바이너리, SSH, 크기 한도 밖 파일은 해시로 연결하지 않으며 임의로 정책을 완화하지 않는다. 이런 프로젝트에서는 기존 `ctest` 등 명시적 테스트 명령을 사용한다. MSVC·Ninja·Make의 명령 분류는 회귀 사례로 확인했으며 이 환경에서 실제 MSVC로 빌드했다는 의미는 아니다.
