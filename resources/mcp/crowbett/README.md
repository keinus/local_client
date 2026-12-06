# Crowbett Code Graph MCP for Windows x64

도구 관리 → MCP 서버에서 PersonalArchive-<앱 버전>-crowbett-mcp-win-x64.zip을 가져옵니다. crowbett를 지원하는 PersonalArchive에서 로컬 Agentic 작업공간을 선택하고 질문하면 첫 코드 색인을 생성합니다. TypeScript, TSX, JavaScript, Python, Go, Rust, C, C++를 지원합니다.

패키지는 Windows 실행 파일과 라이선스를 포함하며, 색인과 조회는 로컬에서 실행합니다. 앱은 선택한 프로젝트에 파서 스레드 2개를 지정하고 인덱스를 앱 데이터 폴더의 mcp-workspaces/crowbett 아래에 작업공간별로 저장합니다. 돌아온 작업공간의 기존 인덱스를 재사용하고 MCP 조회 시 변경된 파일을 갱신합니다.

codegraph_callers는 호출 함수와 계층을 보여 줍니다. 같은 함수 안에서 여러 번 호출한 줄을 확인하려면 codegraph_refs의 kind를 call로 지정합니다. 관리 화면의 연결 테스트는 도구 목록을 확인하며 작업공간 인덱스는 로컬 Agentic 실행에서 준비됩니다.

유지보수 명령은 npm.cmd run build:mcp:crowbett, npm.cmd run smoke:mcp:crowbett, npm.cmd run smoke:agentic-crowbett입니다. 빌드는 lock-win-x64.json으로 Windows 배포 파일의 SHA-256을 확인합니다. upstream MIT 라이선스는 ZIP의 LICENSE에 포함됩니다.

[crowbett/codegraph v0.1.2 릴리스](https://github.com/crowbett/codegraph/releases/tag/v0.1.2)
