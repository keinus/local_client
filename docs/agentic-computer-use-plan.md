# Agentic Windows Computer Use 구현 계획

## 4단계 후 백그라운드 포커스 재검증 (2026-12-16)

계산기에서 첫 버튼의 UIA Invoke가 창을 앞으로 가져오는 현상을 재현했다. 자동 포커스만 꺼도 같은 현상이 발생했다. 전용 헬퍼의 UIA 자동 포커스를 끄고, 백그라운드 버튼은 LegacyIAccessible의 DoDefaultAction을 사용한다. 텍스트는 ValuePattern.SetValue로 교체한다. 버튼이 해당 방식을 지원하지 않으면 Invoke로 재시도하지 않는다.

- 수정 후 고정 입력으로 메모장 한글 교체·초기화 10회, 계산기 버튼 35회 모두 백그라운드에서 성공했다. 동작 전후 전경 HWND 변경은 0회였다. 두 앱의 지연 요청 취소도 통과했다.
- Windows 패키지의 app.asar와 별도 경로로 복사한 app.asar에서 기존 0.8.5 런타임으로 각각 두 앱의 읽기·동작·결과 조회를 확인했다. 별도 전경 입력란에 WM_CHAR를 직접 보낸 291자까지 포커스 이탈이나 내용 불일치가 없었다. 실제 키보드 입력 경로는 측정하지 않았다.
- Electron 승인 화면은 전용 WinForms 입력란으로 검증했다. 한글 교체 시 대상 창에 포커스가 없었고 거절·중지·비상 단축키가 통과했다.
- 동작 직전·직후 전경 창 변경과 미지원 버튼은 모의 검사했다. 변경을 감지하면 컴퓨터 제어 세션을 닫는다. 이미 전달한 동작, 검사 사이의 순간 전환, 앱이 나중에 자체적으로 창을 활성화하는 경우까지 막을 수는 없다.

## 4단계 오프라인 배포

앱에는 창 제어 코드와 `resources/computer-use/runtime.json`의 버전·해시만 포함한다. 런타임은 `dist/PersonalArchive-ComputerUse-0.8.5-win-x64.zip`과 같은 이름의 `.sha256` 파일로 별도 배포한다. 이 ZIP은 일반 MCP 서버 설치용이 아니다.

빌드 PC에서 Windows x64 Python 3.13으로 아래 명령을 실행한다. 기존 빌드 가상환경이 있다면 생성 단계를 생략한다. 최초 빌드는 [Python 3.13.17 공식 배포 페이지](https://www.python.org/downloads/release/python-31317/)의 Windows x64 내장 ZIP을 받아 공시된 SHA-256과 대조한다. 오프라인 빌드라면 `output/python-3.13.17-embed-amd64.zip`을 미리 준비한다.

```powershell
$venv = 'node_modules\electron\dist\data\mcp\windows-mcp'
python -m venv $venv
& "$venv\Scripts\python.exe" -m pip install -r resources/computer-use/requirements.txt
npm.cmd run build:computer-use
npm.cmd run smoke:agentic-computer-package
```

빌더는 설치된 배포판의 RECORD 해시로 수록 파일을 검증한다. ZIP 안에 Python 라이선스, 각 의존성의 라이선스와 색인 `licenses.json`, 파일 해시 목록 `runtime.json`을 포함한다. 앱에 고정한 해시가 다르면 기존 배포본을 덮어쓰지 않는다. 버전 변경 시 의존성과 라이선스를 검토하고 새 해시를 앱과 함께 갱신한다.

설치는 임시 폴더에 복사한 ZIP의 SHA-256 확인, 압축 해제, 런타임 버전 및 모듈 로딩 검사 순으로 진행한다. 모두 통과한 뒤 `data/mcp/computer-use/runtime`을 전환하고 이전 폴더는 `previous-<UUID>`로 보존한다. 사용 시에는 매니페스트 및 Python 실행 파일, DLL, 표준 라이브러리 ZIP, 경로 설정을 검사한다. 전체 의존성의 무결성 검사는 설치 시 ZIP 단위로 수행한다.

실제 빌드한 앱을 검사하려면 `npm.cmd run smoke:agentic-computer-package -- dist/win-unpacked/resources/app.asar`를 실행한다. 격리된 데이터 폴더에서 미설치, 취소, 잘못된 ZIP, 호환 설치, 이전 버전과 손상된 설치, 재설치를 확인한다.

## 3단계 사용자 화면

새 로컬 대화의 작성창에서 **컴퓨터 제어**를 누르면 Windows 창 목록을 조회한다. 프로그램 이름과 PID로 같은 제목의 창을 구분할 수 있다. 선택은 현재 작성 중인 대화에서만 유효하며 실행 요청에는 PID와 HWND만 포함한다. 선택 목록을 모델에 보내거나 초안과 함께 저장하지 않는다. 실행 중에는 대상과 승인 대기 상태, 긴급 정지 키를 표시한다.

실기 검사는 4단계의 ZIP을 준비한 뒤 실행한다. 네이티브 파일 선택 결과만 테스트용 ZIP으로 지정하고 실제 설치 경로를 거친다.

```powershell
npm.cmd run smoke:agentic-computer-ui
```

이 검사는 별도 Electron 인스턴스와 임시 Windows Forms 창을 띄운다. 테스트 서버가 Codex에 고정 도구 호출을 반환하고, 실제 창 선택과 승인 버튼을 거쳐 한글 입력을 확인한다. 승인 거절, 중지 버튼과 등록된 전역 긴급 정지 단축키 입력도 검사한다. 키 입력이 발생하므로 일반 자동 검사에서 제외한다. 2026-12-16 Windows 실기 검사에서 위 항목이 통과했다.

## 2단계 실행 엔진

- 새 로컬 대화의 `agentic:start-run` 요청에 한해 `computerUse: { hwnd, pid }`를 받는다. 둘 다 양의 정수이며 UIA 대상 창의 실제 소유 프로세스를 지정한다. 일반 실행, 이어지는 대화, 큐, SSH, 슬래시 명령에서는 권한을 자동으로 부여하지 않는다.
- `src/agentic/computerUse.ts`가 전역으로 한 실행만 허용한다. 전용 stdio 프로세스는 `data/mcp/computer-use/runtime/python.exe`를 사용한다. 실행 파일이 없거나 단축키 등록에 실패하면 시작하지 않는다.
- `computer_observe` 첫 호출은 앱과 창 정보를 확인한 뒤 UI 텍스트 전송 승인을 요청한다. 모델에는 최대 100개 요소의 제한된 텍스트와 일회성 요소 ID를 전달한다. 비밀번호로 표시된 UIA 요소와 하위 요소는 제외한다. 일반 필드에 입력한 민감 정보까지 자동으로 감지하지는 않는다. 승인 내역과 모델 대화에 창 제목, 입력값, 화면 텍스트가 남을 수 있다.
- `computer_act`는 현재 조회에서 발급한 ID에 대해 버튼 실행 또는 512자 이내 텍스트 교체를 요청한다. 매번 실제 승인 카드를 거치고 창, 프로세스, 요소 상태를 다시 확인한다. 승인 요청 후에는 다시 조회해야 한다. 선택 창이 변경되거나 도우미가 실패하면 해당 세션을 종료한다.
- **Ctrl+Alt+Shift+F12**와 기존 실행 중지는 실행을 취소한다. 취소, 실행 종료, 소유 렌더러 소멸 시 권한을 폐기하고 프로세스와 단축키를 정리한다. 이미 Windows가 수락한 동작을 취소하진 못한다.
- `npm.cmd run smoke:agentic-computer-session`은 실제 창을 조작하지 않고 실행 엔진, 승인, 취소, 재개 제한, 동시 실행, 도우미 오류를 검사한다. 실기에서는 별도 테스트용 Electron 프로세스에서 승인 콜백을 대체해 계산기 12 + 30 = 42, 임시 Windows 폼의 한글 입력과 비밀번호 필드 제외, 전역 단축키 등록·해제를 확인했다. 실제 사용자 승인 클릭과 키보드 단축키 입력은 3단계 UI 검증에 포함한다.

## 1단계 실기 검사

Windows-MCP 0.8.5의 기본 Click과 Type은 요소 번호도 좌표로 변환한다. 기본 서버는 Wait 단독 허용으로 stdio 연결과 실제 호출을 점검한다. 창 단위 조작에는 같은 패키지의 UI Automation 모듈을 별도 테스트 서버에서 사용한다. 메모장은 ValuePattern으로 쓰고 TextPattern으로 읽으며 계산기는 InvokePattern으로 버튼을 누르고 CalculatorResults를 읽는다.

실제 창을 변경하므로 이 검사는 전체 스모크에서 제외한다. Windows 테스트 세션에 빈 `pa-1234abcd.txt`를 메모장으로 열고 표준 계산기를 0으로 초기화한다. 다른 작업에 쓰던 창을 지정하지 않는다. 메모장의 최상위 HWND와 CalculatorApp 프로세스의 자식 창 HWND를 10진수로 준비한다. 계산기 외부 프레임의 핸들은 사용할 수 없다.

```powershell
python -m venv "$env:TEMP\pa-uia-test"
$python = "$env:TEMP\pa-uia-test\Scripts\python.exe"
& $python -m pip install windows-mcp==0.8.5
$notes = @(Get-Process Notepad | Where-Object { $_.MainWindowTitle -like '*pa-1234abcd*' })
$calculators = @(Get-Process CalculatorApp)
if ($notes.Count -ne 1 -or $calculators.Count -ne 1) { throw '테스트 창을 확인하세요' }
$noteHwnd = $notes[0].MainWindowHandle.ToInt64()
$calcHwnd = @'
import sys, win32gui as gui, win32process as proc
matches = []
def child(hwnd, _):
    if proc.GetWindowThreadProcessId(hwnd)[1] == int(sys.argv[1]):
        matches.append(hwnd)
def frame(hwnd, _):
    if gui.GetClassName(hwnd) == 'ApplicationFrameWindow':
        gui.EnumChildWindows(hwnd, child, None)
gui.EnumWindows(frame, None)
assert len(matches) == 1
print(matches[0])
'@ | & $python - $calculators[0].Id
if (!$calcHwnd -or !$noteHwnd) { throw '테스트 창 핸들을 확인하세요' }
npm.cmd run smoke:agentic-computer-use -- $python $noteHwnd pa-1234abcd $calcHwnd
```

Python 3.13에서 검증한다. 마지막에 로컬 모델 캐시 디렉터리를 추가하면 Transformers.js의 `onnx-community/Qwen2.5-0.5B-Instruct` q4로 앱 선택과 입력값 생성을 한 번 수행하고, 정답과 일치한 경우에만 각 동작을 5회 반복한다. 캐시가 없으면 다운로드하지 않고 실패한다. 캐시 인자를 생략하면 고정 입력으로 실행한다. 모델에 화면이나 창 내용은 전달하지 않는다. 이 검사는 실제 Agentic 대화나 자유 형식 명령의 성공률을 측정하지 않는다.

각 창에서 1초 지연 요청을 200ms 뒤 취소하고 결과가 바뀌지 않았는지 확인한다. 두 대상 창을 뒤에 둔 상태로 시작한다. 동작 전후 전경 창이 바뀌거나 각 앱의 백그라운드 실행 횟수가 0이면 실패한다. 테스트 도중 창을 바꾸거나 편집하지 않는다. 성공하면 메모장 내용을 비우고 계산기를 초기화한다. 계산기 기록이 남을 수 있다.

### 2026-12-16 실기 결과

- Windows-MCP 0.8.5와 프로젝트 MCP 관리자 연결, Wait 호출, 모델의 두 앱 분류와 입력 생성이 통과했다. 모델은 예시를 포함한 고정 프롬프트에서만 검증했다. 예시가 없는 탐색 시험에서는 잘못된 도구 선택과 수식 누락이 있었다.
- 최종 실행에서 메모장 한글 입력과 읽기, 계산기 12 + 30 = 42가 각각 5회 연속 성공했다. 두 지연 요청 모두 취소 뒤 입력이 없었다. 잘못된 프로세스와 파일명으로 시작한 메모장 서버는 각각 거절됐다.
- 수정 전 메모장 10회는 모두 백그라운드에서 동작했다. 계산기는 전경 전환 1회, 전경 동작 34회였다. 수정 후 결과는 문서 상단에 기록했다.
- 테스트 대상 외의 창 내용을 모델에 보내지 않았다. 다른 앱의 모든 입력을 감시하거나 실제 대화에서 모델이 화면 관찰과 재시도를 반복하는 과정은 검증하지 않았다.

## 목표와 범위

사용자가 새 로컬 Agentic 대화에서 직접 고른 Windows 창 하나를 대상으로, 모델이 UI 요소를 읽고 승인받은 동작을 수행한 뒤 결과를 다시 확인한다. 첫 검증은 메모장에 한글 문장 입력 후 내용 확인, 계산기에서 12 + 30 실행 후 42 확인으로 한다. 두 작업은 각각 별도 세션에서 진행한다.

첫 버전은 Windows 일반 권한과 텍스트 기반 UI Automation을 대상으로 한다. 웹은 기존 Chrome Playwright MCP를 유지한다. SSH, Plan 모드, 관리자 창, 다른 앱으로 전환, 임의 좌표 클릭, 전역 단축키 입력 도구, 클립보드, 자동 로그인과 화면 이미지의 모델 전송은 제외한다. 화면을 읽을 수 없으면 사용자에게 제어를 돌려준다.

## 설계

1. 사용자가 새 대화에서 Computer Use를 선택하고 대상 창과 모델에 전달될 UI 텍스트 범위를 확인한다. 기본값은 꺼짐이다. 작업 한 번에만 권한을 주며 취소, 완료, 오류, 창 닫힘, 앱 재시작 시 폐기한다. 재개한 대화에는 권한을 복원하지 않는다.
2. `src/agentic/codexRunInput.ts`에서 전용 동적 도구를 구성하고 `codexRunHandlers.ts`의 `item/tool/call`에서 처리한다. `codexRunThread.ts`는 새 스레드 생성 시 동적 도구를 전달하므로 기존 대화 중간에 도구를 추가하지 않는다. 재개 시 도구 정의가 남아도 실행 권한이 없으면 거절한다.
3. 앱이 실행별로 전용 로컬 프로세스를 관리한다. [Windows-MCP](https://github.com/CursorTouch/Windows-MCP)를 우선 검증하고, 배포 대안으로 [C# 구현](https://github.com/danielsimonjr/Windows-MCP)을 비교한다. `mcpManager.ts`의 stdio 호출, 취소, 종료 처리를 재사용할 수 있는지 확인한다. 일반 MCP 서버 목록, Codex 직접 연결, 채팅 RAG 검색에는 전용 서버를 등록하지 않는다.
4. 모델에는 선택 창의 UI 조회, 요소 실행, 텍스트 설정만 제공한다. 서버의 전체 도구 목록이나 원시 명령을 전달하지 않는다. 조회 시 비밀번호 필드와 무관한 창을 제외하고, 최근 조회에서 발급한 요소 ID만 받는다. 화면 내용은 신뢰할 수 없는 입력으로 취급한다.
5. `codexApprovals.ts`의 승인 카드를 재사용한다. 기존 전역 ‘항상 승인’과 독립적으로 변경 동작마다 대상 앱, 요소, 입력 내용을 확인받는다. 승인 대기 중에는 다른 입력을 보내지 않는다. 승인 UI로 포커스가 이동하는 경우 원래 창과 요소를 다시 검증하고, 대상이 달라졌거나 모호하면 실행을 중단한다. 실행 후 다시 조회해 결과를 판정하며 불확실한 변경을 자동 재시도하지 않는다.
6. 앱 전체에서 한 번에 한 실행만 데스크톱을 사용한다. 실행 ID, 대화, 대상 프로세스와 창을 매 호출에서 대조한다. 중지 버튼과 전역 긴급 정지는 권한 폐기, 대기 요청 취소, 전용 프로세스 종료 순으로 처리한다. 긴급 정지 키 등록이 실패하면 시작을 막는다. 이미 수행된 동작은 되돌릴 수 없음을 표시한다.

이 제약은 전용 도구 경로에 적용된다. 기존 셸과 사용자가 별도로 설치한 MCP까지 격리하는 기능은 아니다. 모델이 다른 도구로 우회할 수 없는 환경이 필요하면 별도 실행 권한 구성을 검증한 뒤 제공한다.

## 구현 순서와 통과 기준

| 단계 | 작업 | 통과 기준 | 예상 인일 |
|---|---|---|---|
| 1. 기술 검증 | 격리된 테스트 환경에서 후보 한 개를 고정 버전으로 실행한다. 실제 사용 모델과 UIA 동작, 시작 시간, 한글 입력, 취소를 확인한다. | 메모장과 계산기 각각 5회 연속 성공. 다른 창의 텍스트가 모델로 전달되지 않고 포커스 변경 시 잘못된 입력 0건 | 1~2 |
| 2. 실행 경로 | 전용 도구, 세션 소유권, 승인, 중지, 프로세스 정리를 구현한다. | 가짜 서버로 승인 거절, 만료, 재개, 동시 실행, 중지 후 지연 응답을 재현해 추가 입력 0건 확인 | 2~3 |
| 3. 사용자 화면 | Agentic 입력창에 진입점, 창 선택, 실행 상태, 승인 카드, 중지 버튼을 연결한다. | 선택 창과 다음 동작을 식별할 수 있고 앱이 뒤에 있어도 긴급 정지 가능 | 1~2 |
| 4. 배포와 회귀 검사 | 별도 Windows 패키지 설치와 버전 확인, 오류 안내, 매뉴얼 및 스모크 검사를 추가한다. | 신규 설치와 app.asar 단독 업데이트에서 패키지 없음·호환·불일치 상태 확인. 기존 Chrome, SSH, 일반 대화 동작 유지 | 2~3 |

합계 6~10인일은 기존 후보가 창 단위 조회와 요소 기반 조작을 지원한다는 가정이다. 1단계에서 전역 좌표 입력만 가능하거나 다른 창의 내용이 섞이면 해당 방식의 제품 통합을 보류한다. 이 경우 Windows UIA의 창 단위 조회와 요소 실행을 담당하는 소형 도우미를 별도 산정한다.

## 배포 및 검증

- `src/agentic/mcpInstallStore.ts`의 패키지 처리와 기존 데이터 경로를 활용하되 일반 서버 자동 등록과 분리한다. 버전, 라이선스, 체크섬, 포함 런타임을 확인하고 실행 시 최신 의존성을 내려받지 않는다. app.asar만 교체한 환경에 호환 패키지가 없으면 해당 기능만 비활성화하고 설치 방법을 안내한다.
- 자동 회귀 검사는 `scripts/smoke-agentic-computer-session.ts`에서 수행한다. `scripts/smoke-agentic-computer-use.ts`는 실제 데스크톱을 제어하므로 별도 실기 검사로 유지한다.
- `npm.cmd run build:node`, 신규 스모크와 기존 `smoke:agentic-codex-config`, `smoke:agentic-codex-runtime`, `smoke:agentic-mcp-management`, `smoke:agentic-cancel`, `smoke:config`, `smoke:electron-security`를 실행한다. 배포 전 `npm.cmd run smoke:all`로 회귀를 확인한다.
- Windows 실기 검증은 테스트 데이터로 진행한다. 한글, 배율 100%·150%, 다중 모니터, 같은 제목의 창 두 개, 승인 도중 대상 창 종료, 사용자 개입, 모델 응답 지연, 앱 재시작을 포함한다. 실행 로그와 저장 대화에 남는 UI 텍스트와 입력값을 확인하고 사용자에게 보관 범위를 안내한다.
- 후속 단계에서 선택 창 미리보기와 비전 모델 전송을 분리해 검토한다. 이미지 전송은 모델 호환성, 별도 동의, 민감 정보 처리, 전송량을 검증한 뒤 추가한다.
