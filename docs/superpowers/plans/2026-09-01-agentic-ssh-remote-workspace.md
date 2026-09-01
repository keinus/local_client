# Agentic SSH Remote Workspace Production Implementation Plan

작성일: 2026-09-01

상태: 구현 전 계획 · Remote SSH 사용성 보강 개정

목표 출시 범위: Windows 데스크톱 클라이언트에서 SSH로 연결된 Linux 프로젝트를 Agentic workspace로 안전하게 사용

> 구현자는 이 문서의 작업 순서와 각 단계의 완료 조건을 지킨다. 원격 workspace feature flag를 기본 활성화하기 전에 보안, 장애 복구, 패키징, 실제 OpenSSH 통합 테스트 게이트를 모두 통과해야 한다.

## 1. 목표

사용자가 로컬 폴더뿐 아니라 SSH 원격지의 Linux 디렉터리를 Agentic workspace로 등록하고, 기존 Agentic 경험과 동일한 workspace id 기반으로 다음 작업을 수행할 수 있게 한다.

- 프로젝트 컨텍스트 탐색
- 파일 목록, 읽기, 검색
- approval-gated 파일 쓰기와 patch
- foreground/background terminal과 process 제어
- Git status, diff, stage, unstage, revert, commit, push
- 실행 이력, approval resume, delegation
- 원격 산출물의 안전한 로컬 미리보기
- 연결 끊김, 재연결, 앱 종료 시 예측 가능한 상태 복구
- 기존 OpenSSH 설정을 다시 입력하지 않는 연결
- `user@host` 한 줄 연결, 저장된 원격지와 최근 폴더를 통한 빠른 재진입
- password, private-key passphrase, keyboard-interactive/2FA의 안전한 세션 프롬프트
- SFTP 기반 원격 폴더 탐색과 사용자가 열람·복사할 수 있는 연결 로그

최종 제품에서는 같은 Agentic 화면에서 local workspace와 SSH workspace를 선택할 수 있어야 한다. 일상적인 연결 경험은 VS Code Remote SSH의 핵심 흐름인 "저장된 대상 또는 한 줄 주소 선택 → 필요한 인증 입력 → 원격 폴더 선택 → 상태 확인과 재연결"에 준해야 한다. 벤치마크는 [VS Code Remote SSH](https://code.visualstudio.com/docs/remote/ssh)와 [VS Code Remote Agent Sessions](https://code.visualstudio.com/docs/agents/run/remote-agent-sessions)로 삼되, 전체 IDE 기능 parity가 아니라 이 문서의 사용성 acceptance matrix를 출시 계약으로 고정한다.

Renderer와 provider request는 실행 시 지금처럼 `workspace_id`만 사용한다. 연결 선택 UI에는 사용자가 이미 입력하거나 OpenSSH config에 공개적으로 적어 둔 alias, host label, username, port, root label의 redacted projection만 노출할 수 있다. Private key 원문, passphrase, password, 2FA 응답, agent socket 실제 경로, raw config 본문은 Electron main process 밖으로 노출하지 않는다.

## 2. 핵심 아키텍처 결정

### 2.1 SSH는 Terminal backend가 아니라 Workspace transport다

현재 `agentic.terminal.backend`는 command 실행 방법에만 영향을 주는 전역 설정이다. SSH를 여기에 추가하면 file, project context, Git UI, artifact, approval replay는 로컬 파일을 보고 Terminal만 원격을 보는 split-brain 상태가 된다.

따라서 SSH는 workspace record의 `kind`로 모델링한다.

```ts
type AgenticWorkspaceKind = 'local' | 'ssh';

type AgenticWorkspaceRecord = {
  id: string;
  kind: AgenticWorkspaceKind;
  displayName: string;
  root: string;
  rootLabel: string;
  policyHash: string;
  connectionTargetId?: string;
  remoteTargetHash?: string;
  remotePlatform?: 'linux';
  hostKeyFingerprint?: string;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string;
};
```

Local workspace는 기존 경로와 동작을 유지한다. SSH workspace에서 `root`는 Windows 경로가 아니라 canonical POSIX absolute path다. SSH root에는 `path.resolve()`를 사용하지 않는다.

### 2.2 모든 workspace I/O는 비동기 backend 계약을 거친다

Main process에 `WorkspaceBackend` 경계를 만들고 기존 local 구현과 새 SSH 구현을 같은 계약 뒤에 둔다.

```ts
type WorkspacePlatform = 'win32' | 'linux' | 'darwin';

interface WorkspaceBackend {
  readonly workspaceId: string;
  readonly kind: 'local' | 'ssh';
  readonly platform: WorkspacePlatform;
  readonly root: string;
  readonly capabilities: WorkspaceCapabilities;

  healthCheck(signal?: AbortSignal): Promise<WorkspaceHealth>;
  canonicalize(relativePath: string, operation: AgenticOperation): Promise<WorkspacePath>;
  lstat(relativePath: string): Promise<WorkspaceStat | null>;
  readdir(relativePath: string): Promise<WorkspaceDirEntry[]>;
  readFile(relativePath: string, options?: WorkspaceReadOptions): Promise<Buffer>;
  writeFileAtomic(relativePath: string, content: Buffer, options: WorkspaceWriteOptions): Promise<WorkspaceWriteResult>;
  search(input: WorkspaceSearchInput, signal?: AbortSignal): Promise<WorkspaceSearchResult>;
  exec(input: WorkspaceExecInput, signal?: AbortSignal): Promise<WorkspaceExecResult>;
  startProcess(input: WorkspaceProcessInput, signal?: AbortSignal): Promise<WorkspaceProcessHandle>;
  close(): Promise<void>;
}
```

Tool은 `workspaceRoot` 문자열과 Node `fs`를 직접 받지 않고 backend를 받는다. Local backend는 현재 동작을 감싸므로 기존 tool schema와 사용자 경험을 바꾸지 않는다.

### 2.3 SSH v1은 Linux만 지원한다

SSH handshake에서 `uname -s`를 확인하고 `Linux`가 아니면 `remote_platform_unsupported`로 등록을 중단한다. Windows OpenSSH server, WSL path translation, macOS remote는 이번 출시 범위에서 제외한다.

Remote shell은 `/bin/sh -lc`를 기본으로 하고, root와 structured argv는 POSIX single-quote escaping을 거친다. 모델 prompt의 Terminal 지침도 client OS가 아니라 workspace backend의 platform을 기준으로 생성한다.

### 2.4 연결 구현은 `ssh2`의 장기 세션과 SFTP를 사용한다

`ssh2`는 Node에서 exec channel, SFTP, keepalive, agent authentication, host-key verifier를 제공한다. 공식 API상 `hostVerifier`가 없으면 host key가 자동 수락되므로, production 연결에서는 verifier 없는 `connect()` 호출을 금지한다. 근거: [mscdex/ssh2 공식 README](https://github.com/mscdex/ssh2).

시스템 `ssh`/`scp` executable을 매 작업마다 spawn하는 구현은 다음 이유로 사용하지 않는다.

- 매 호출 handshake 비용과 인증 prompt 문제가 있다.
- SFTP file handle과 streaming channel lifecycle을 일관되게 관리하기 어렵다.
- shell quoting과 오류 분류가 command 문자열에 과도하게 결합된다.
- renderer reload, delegation, background process에서 연결 소유권이 불명확해진다.

### 2.5 원격 상태와 자격 증명은 분리한다

- Existing local registry인 `data/agentic/workspaces.json` 형식은 유지한다.
- SSH workspace는 `data/agentic/ssh-workspaces.json`에 별도로 저장한다.
- SSH connection profile은 `data/agentic/ssh/profiles.json`에 저장한다.
- OpenSSH config target은 원본 config를 read-only로 해석하고 앱 저장소에는 source path, alias, 비밀이 제거된 resolved projection만 cache한다.
- 신뢰한 host key는 `data/agentic/ssh/known-hosts.json`에 fingerprint로 저장한다.
- 최근에 연 원격 폴더와 pin 정보는 `data/agentic/ssh/recent-workspaces.json`에 저장한다.
- Remote workspace policy는 `data/agentic/workspaces/<workspace-id>/policy.json`에 중앙 저장한다.
- Private key 원문, passphrase, password는 어느 JSON/SQLite/log에도 저장하지 않는다.
- Agentic run/session/memory/approval은 기존 중앙 Agentic home을 사용한다.
- Remote root에 `.agentic` 폴더를 자동 생성하지 않는다.
- SSH registry/profile/trust 파일은 atomic write하고 POSIX에서는 `0600`, directory는 `0700`을 적용한다. Windows에서는 앱 data directory의 현재 사용자 ACL을 상속하고 다른 위치로 export하지 않는다.

별도 SSH registry를 사용하면 이전 버전으로 rollback해도 local registry를 그대로 읽을 수 있고, 구버전이 POSIX remote root를 Windows local path로 오해해 쓰는 위험을 피할 수 있다.

### 2.6 연결 대상은 앱 profile과 OpenSSH config를 하나의 목록으로 합친다

사용자에게는 "SSH profile 저장소"와 "SSH config 가져오기"를 서로 다른 제품 개념으로 노출하지 않는다. Main process의 `SshTargetResolver`가 다음 source를 합쳐 안정된 `targetId`를 만든다.

1. 기본 OpenSSH config: Windows의 `%USERPROFILE%\.ssh\config`
2. 사용자가 Settings에서 추가한 read-only config 파일
3. 앱에서 만든 연결 항목
4. 아직 저장하지 않은 Quick Connect 입력

OpenSSH config는 `Host`, `HostName`, `User`, `Port`, `IdentityFile`, `IdentitiesOnly`, `IdentityAgent`, `Include`, `ProxyJump`, `ConnectTimeout`, `ServerAliveInterval`, `ServerAliveCountMax`를 지원한다. `Host` pattern은 OpenSSH의 first-obtained-value 규칙과 wildcard/negation 순서를 fixture로 고정한다. 환경 변수와 `~` 확장은 main process의 허용된 path field에서만 수행한다. `Include`는 cycle, depth, 파일 수 제한을 둔다.

`ProxyJump`는 각 hop의 host-key 검증과 인증 prompt를 독립적으로 수행하는 `ssh2` tunnel chain으로 구현한다. 반면 임의 local command를 실행하는 `ProxyCommand`, `Match exec`, shell expansion은 보안상 실행하지 않는다. 해당 directive가 필수인 target은 목록에서 숨기지 않고 `지원되지 않는 SSH 설정` 상태와 문제 directive/config 위치를 표시한다. 앱은 사용자의 SSH config를 자동 수정하지 않으며, `SSH config 열기` action만 제공한다.

## 3. 제품 범위

### 3.1 Production launch 포함

| 영역 | Launch 동작 |
| --- | --- |
| Workspace 등록 | 저장된/OpenSSH config target 탐색, `user@host` Quick Connect, 연결 테스트, host fingerprint 확인, SFTP 폴더 탐색과 root 검증 |
| 인증 | SSH agent, private key, password, key passphrase, keyboard-interactive/2FA를 저장하지 않는 세션 prompt로 지원 |
| Project context | `AGENTS.md`, `CLAUDE.md`, `.cursorrules`, `.cursor/rules/*.mdc`, design context 원격 읽기 |
| File tools | list/read/search/write/patch, hash staleness, symlink escape 차단 |
| Terminal | Linux `/bin/sh`, foreground streaming, timeout, cancel, stdin closed |
| Process | background channel, logs, stdin, wait, kill, disconnect reconciliation |
| Git | status/diff/log/stage/unstage/revert/commit/push |
| Approval | remote identity에 결합된 승인과 재실행, ambiguous write 방지 |
| Delegation | 부모와 같은 workspace backend/profile을 참조하는 child run |
| Skills | bundled/user/pack skill은 로컬 유지, workspace skill은 원격 read-only 탐색 |
| Artifact | 원격 이미지/문서를 제한된 로컬 cache로 다운로드 후 preview/open |
| UI | local/SSH 구분, target 검색, 최근/고정 remote folder, 연결 progress, Linux 표시, reconnect, 상세 연결 로그, 기능 비가용 설명 |
| History | 중앙 session DB 기반 remote run 목록/복구 |

### 3.2 Launch에서 명시적으로 제외

- SSH password, passphrase, keyboard-interactive 응답 저장 또는 자동 완성
- SSH agent forwarding
- `ProxyCommand` 실행
- Windows 또는 macOS remote
- Remote Docker/Singularity와 SSH workspace의 중첩
- Remote `execute_code`의 localhost RPC parity
- Remote cron의 무인 재연결
- Remote Git worktree 생성/삭제
- 원격 폴더를 Windows Explorer로 직접 열기
- Offline local mirror 또는 양방향 sync

제외 기능은 tool capability에서 숨기거나 명확한 `unsupported_for_ssh_workspace` 결과를 반환한다. 모델에게 존재하는 것처럼 노출한 뒤 실행 시 실패하게 만들지 않는다. `execute_code` 대신 remote Terminal에서 `python3`를 실행할 수 있다.

### 3.3 Remote SSH 사용성 acceptance matrix

다음 표의 항목은 부가 기능이 아니라 feature flag 기본 활성화 전 필수 출시 게이트다.

| 사용성 항목 | 수정 계획의 출시 동작 | 목표 평가 |
| --- | --- | --- |
| 저장된 원격지 목록 | 앱 profile과 OpenSSH config alias를 한 목록에서 검색·정렬·pin하고 source를 표시 | 충족 |
| 기존 `~/.ssh/config` 재사용 | 기본/추가 config의 일반 연결 directive와 `Include`, `ProxyJump`를 read-only 해석; 재입력 없이 연결 | 충족 |
| `user@host` 빠른 연결 | `alias`, `user@host`, `user@host:port`, `ssh://user@host:port` 단일 입력과 선택적 저장 | 충족 |
| 원격 폴더 탐색기 | SFTP 디렉터리 browser, breadcrumb, 상위 이동, 새로고침, 숨김 파일, 직접 경로 이동, 폴더 선택 | 충족 |
| 최근에 연 원격 폴더 | target별 최근 목록, 전체 최근 목록, pin, 누락 경로 재검증과 제거 | 충족 |
| SSH agent/private key | 자동 선택, 명시적 agent/key 선택, OpenSSH `IdentityFile` 재사용 | 충족 |
| password/2FA/passphrase prompt | password와 key passphrase, multi-round keyboard-interactive challenge를 연결 중 modal로 받고 memory에서 즉시 폐기 | 충족 |
| host fingerprint 확인 | unknown host 확인, fingerprint 복사, mismatch hard block, hop별 검증 | 충족 |
| 연결 상태/reconnect | 단계별 progress, 상태 badge, 수동 reconnect, bounded 자동 reconnect, operation 안전성 보존 | 충족 |
| 사용자가 보는 상세 연결 로그 | redacted timeline drawer, 오류 code/복구 action, 복사와 진단 파일 export | 충족 |

Golden-path acceptance는 첫 연결과 반복 연결을 분리해 측정한다. 기존 config alias의 반복 연결은 workspace picker를 연 뒤 최근 폴더를 선택하는 것만으로 인증이 필요 없는 환경에서 2회 사용자 action 이내에 run 준비 상태가 되어야 한다. 새 `user@host` 연결은 주소 입력 외에 시스템이 이미 아는 값을 중복 입력시키지 않는다.

## 4. 현재 코드의 주요 결합점

구현 전에 다음 local-only 결합을 backend 경계 뒤로 이동해야 한다.

| 현재 파일 | 현재 결합 | 변경 방향 |
| --- | --- | --- |
| `src/agentic/workspaceRegistry.ts` | `fs.statSync`, `fs.realpathSync`, local `.agentic` identity | local/SSH registry 분리와 unified lookup |
| `src/agentic/workspacePolicy.ts` | Node path와 local realpath | platform-neutral lexical policy + backend canonicalization |
| `src/agentic/toolGuards.ts` | Windows host `path.resolve` | backend `canonicalize()` 호출 |
| `src/agentic/projectContext.ts` | sync local discovery/read | async backend discovery 또는 preloaded snapshot |
| `src/agentic/promptBuilder.ts` | sync project context, Windows Terminal 지침 | preloaded context와 backend platform guidance |
| `src/agentic/tools/fileTools.ts` | direct `fs`, local `rg` | backend file/search API |
| `src/agentic/tools/terminalTool.ts` | local spawn와 host shell | backend exec/process API |
| `src/agentic/tools/processRegistry.ts` | local child process map | local/SSH process adapter와 persisted connection state |
| `src/agentic/gitService.ts` | local `git` spawn, Windows path | backend structured exec와 POSIX repo root 검증 |
| `src/agentic/approvalStore.ts` | replay 시 local path/hash | remote binding 재검증과 idempotent replay |
| `src/agentic/workspaceHistory.ts` | workspace `.agentic/history` | remote는 central DB, local은 기존 호환 유지 |
| `src/agentic/imageArtifacts.ts` | local stat/read | remote download cache와 hash verification |
| `src/agentic/skillStore.ts` | workspace skill sync scan | workspace 부분만 backend scan으로 분리 |
| `src/ipc.ts` | local folder dialog와 local open/Git handlers | target/config/auth/folder/recent/trust/register/status/log IPC와 backend resolution |
| `renderer/features/agentic/workspace.ts` | local folder picker | 통합 target picker, Quick Connect, auth/trust sheet, SFTP folder browser, recent, connection log |

## 5. Runtime 구조

```text
Renderer
  ├─ run/provider API: workspace_id only
  └─ connection UI: redacted target/status/prompt projection
      └─ Electron Main / Provider
          ├─ SshTargetResolver
          │   ├─ OpenSSH config + app profiles + Quick Connect
          │   └─ AuthPromptBroker + HostTrust + RecentWorkspaceStore
          ├─ WorkspaceRegistry
          │   ├─ Local registry
          │   └─ SSH registry + profile + known hosts
          ├─ WorkspaceBackendRegistry
          │   ├─ LocalWorkspaceBackend
          │   └─ SshWorkspaceBackend
          │       └─ SshConnectionManager
          │           ├─ one pooled SSH Client per target/resolved-config/fingerprint
          │           ├─ SFTP session
          │           └─ exec/process channels
          └─ Agentic runtime
              ├─ project context snapshot
              ├─ file/terminal/git tools
              ├─ approval replay
              └─ artifact cache
```

### 5.1 Workspace backend registry

`WorkspaceBackendRegistry`는 workspace id로 record를 조회하고 backend lease를 반환한다.

```ts
type WorkspaceBackendLease = {
  backend: WorkspaceBackend;
  release(): Promise<void>;
};
```

- Local backend는 가벼운 객체이므로 즉시 생성할 수 있다.
- SSH backend는 connection manager의 pooled connection을 ref-count한다.
- Parent run과 delegate child가 같은 target을 사용해도 연결을 임의로 종료하지 않는다.
- Run 종료, cancel, main shutdown에서 반드시 lease를 release한다.
- Idle connection은 configurable TTL 후 닫는다.
- Renderer reload는 main-owned run과 connection을 종료하지 않는다.

### 5.2 Run 시작 preflight

Agentic run을 `accepted`로 반환하기 전에 local schema validation만 수행한다. 네트워크 preflight는 main-owned run 안에서 첫 sequenced event로 실행한다.

순서:

1. workspace id와 thread model 검증
2. backend lease 획득
3. SSH health check와 host fingerprint 재검증
4. SFTP `realpath`로 canonical root 재검증
5. platform/capability snapshot 로드
6. project context와 optional design context prefetch
7. tool registry를 capability에 맞게 구성
8. model/tool loop 시작

Preflight 중 실패하면 run은 `failed` terminal state로 기록하고 `workspace_connection_error` event를 발행한다. Renderer IPC promise를 장시간 열어 두지 않는다.

### 5.3 Capability handshake

등록과 reconnect 시 다음을 확인한다.

- SSH handshake/auth 성공
- SFTP subsystem 사용 가능
- `uname -s`가 `Linux`
- `uname -m`
- canonical remote root가 absolute path이고 directory임
- `/bin/sh` 사용 가능
- `git`, `rg`, `realpath`, `setsid`, `python3` 존재 여부
- remote root read 가능 여부
- remote root write probe는 수행하지 않음

Capabilities는 workspace record에 영구 신뢰값으로 사용하지 않고 TTL cache로 저장한다. 매 run preflight에서 root와 host fingerprint는 다시 검증한다.

```ts
type WorkspaceCapabilities = {
  fileRead: boolean;
  fileWrite: boolean;
  searchRg: boolean;
  terminalForeground: boolean;
  terminalBackground: boolean;
  processSignals: boolean;
  git: boolean;
  python3: boolean;
  artifactDownload: boolean;
};
```

## 6. SSH target, config와 인증

### 6.1 저장 모델과 public projection

앱 profile은 사용자가 직접 만든 값만 저장한다. OpenSSH config target은 config 파일과 alias를 source of truth로 삼으며 resolved secret을 복제 저장하지 않는다. Quick Connect target은 연결 성공 후 사용자가 `연결 저장`을 선택할 때만 앱 profile이 된다.

```ts
type SshTargetSource = 'openssh_config' | 'app_profile' | 'quick_connect';

type SshConnectionProfile = {
  id: string;
  source: Exclude<SshTargetSource, 'quick_connect'>;
  displayName: string;
  configFilePath?: string;
  hostAlias?: string;
  host?: string;
  port?: number;
  username?: string;
  authMode: 'auto' | 'agent' | 'private_key' | 'password';
  agentSocket?: string;
  privateKeyPath?: string;
  proxyJump?: string[];
  connectTimeoutMs?: number;
  keepaliveIntervalMs?: number;
  keepaliveCountMax?: number;
  createdAt: string;
  updatedAt: string;
};

type ResolvedSshTarget = {
  targetId: string;
  source: SshTargetSource;
  displayName: string;
  hostAlias?: string;
  host: string;
  port: number;
  username: string;
  identityFiles: string[];
  authOrder: Array<'agent' | 'private_key' | 'password' | 'keyboard_interactive'>;
  proxyJump: ResolvedSshHop[];
  configSources: Array<{ pathLabel: string; line?: number }>;
  unsupportedDirectives: string[];
};
```

Renderer에는 `SshTargetSummary`만 보내며 실제 `configFilePath`, `privateKeyPath`, `agentSocket`, config 원문은 `pathLabel` 또는 `configured` boolean으로 축약한다. UI에 필요한 alias, host label, username, port는 표시하되 diagnostics export에서 username/host를 가릴 수 있는 privacy option을 제공한다.

### 6.2 OpenSSH config 해석과 Quick Connect

- 기본 config는 `%USERPROFILE%\.ssh\config`를 자동 탐색하고 없으면 빈 목록으로 정상 처리한다.
- 추가 config는 사용자가 선택한 파일만 main process가 read-only로 읽는다. 파일 변경 watch는 debounce하고 parse 실패 시 마지막 정상 snapshot을 유지하면서 경고한다.
- `Include`는 원본 파일 기준 상대 경로와 `~`를 지원하되 최대 depth 8, 파일 128개, 총 2 MiB로 제한한다. cycle은 안정된 warning으로 보고한다.
- Host wildcard/negation, 복수 `Host` block, first-obtained-value, token expansion 중 지원 범위를 실제 OpenSSH config fixture로 검증한다.
- UI 목록은 concrete alias만 보여 준다. wildcard-only block은 다른 alias에 설정을 공급하지만 직접 target으로 만들지 않는다.
- 중복 alias는 config 우선순위와 source를 함께 표시하며 target detail에서 실제로 적용된 설정의 출처를 확인할 수 있다.
- `ProxyCommand`, `Match exec`, `LocalCommand`는 절대 실행하지 않는다. 필수 directive가 unsupported이면 연결 전에 정확한 이유를 표시한다.
- Quick Connect parser는 `alias`, `user@host`, `user@host:port`, `ssh://user@host:port`만 받는다. IPv6는 bracket 문법만 허용하고 control character, newline, URL password, query/fragment를 거부한다.
- Quick Connect alias도 먼저 OpenSSH config에 resolve하므로 `ssh my-devbox`와 같은 사용성을 제공한다.

Resolved 결과의 `host`는 hostname 또는 IP만 허용하고 control character/newline을 거부하며, `port`는 1~65535, `username`은 빈 값과 control character/newline을 거부한다. 이 값들은 command string interpolation에 사용하지 않고 `ssh2` option으로만 전달한다.

### 6.3 대화형 인증 prompt broker

인증 후보 순서는 OpenSSH config와 profile의 `authMode`를 바탕으로 agent → identity file → password → keyboard-interactive 순으로 결정하되, 사용자가 명시한 `IdentitiesOnly`와 auth mode를 존중한다. Private key는 main process에서만 읽는다.

Main-owned `SshAuthPromptBroker`가 다음 challenge를 renderer에 narrow event로 보낸다.

```ts
type SshAuthChallenge = {
  promptId: string;
  connectionAttemptId: string;
  targetLabel: string;
  hopLabel?: string;
  kind: 'password' | 'private_key_passphrase' | 'keyboard_interactive';
  title: string;
  prompts: Array<{ id: string; label: string; echo: boolean }>;
  attempt: number;
  expiresAt: string;
};
```

- Password, key passphrase, keyboard-interactive/2FA 응답은 renderer의 transient input에서 main으로 한 번 전송하고 연결 attempt memory에만 둔다.
- `keyboard-interactive`는 여러 prompt와 여러 round를 순서대로 지원한다. `echo: false`는 password-style input, `echo: true`는 일반 text input으로 표시한다.
- UI는 어느 host/hop이 무엇을 요구하는지 표시하고, `취소`를 누르면 해당 연결 attempt와 prompt queue를 모두 종료한다.
- prompt timeout은 기본 2분이고 만료, renderer reload, 창 종료, connection cancel 시 buffer reference를 해제한다.
- 실패 시 무한 반복하지 않고 auth method별 최대 3회 후 `ssh_auth_failed`로 종료한다. 새 시도는 사용자가 명시적으로 시작한다.
- `기억하기` checkbox는 제공하지 않는다. OS credential store 저장은 별도 보안 설계 전까지 범위 밖이다.
- Prompt label은 원격 서버가 보낸 untrusted text이므로 길이와 control character를 제한하고 HTML로 렌더링하지 않는다.
- Private key content와 모든 응답은 logger, IPC response, Redux/state snapshot, approval record, DOM 재사용 cache에 포함하지 않는다.
- SSH agent forwarding은 항상 false다.

### 6.4 Host trust

Unknown host flow:

1. 각 direct/ProxyJump hop의 `hostVerifier`가 raw key의 SHA-256 fingerprint를 계산한다.
2. 저장된 trust record가 없으면 handshake를 중단하고 `ssh_host_key_unknown`과 fingerprint를 main에 전달한다.
3. Renderer가 host, port, key type, fingerprint를 표시한다.
4. 사용자가 명시적으로 신뢰하면 trust record를 atomic write한다.
5. 새 연결을 시작하고 exact fingerprint 일치를 확인한다.

Known host mismatch flow:

- 자동 승인하거나 기존 record를 덮어쓰지 않는다.
- `ssh_host_key_mismatch`로 hard block한다.
- pending approval과 active connection을 무효화한다.
- 사용자가 별도의 `기존 신뢰 제거` 작업을 수행한 뒤 다시 등록해야 한다.

Trust record는 `(host, port, keyType, fingerprint)`를 저장하고 renderer에는 secret 없이 공개할 수 있다. System `known_hosts`는 일치 여부의 read-only hint로 사용할 수 있지만, 지원하지 않는 hashed/CA/certificate 형식을 자동 신뢰로 변환하지 않는다. 앱 trust store가 없고 system record가 확실히 일치하지 않으면 항상 사용자 확인을 거친다.

### 6.5 Connection lifecycle

- Connect timeout 기본 15초, configurable upper bound 60초
- SSH keepalive 기본 15초, 3회 미응답 시 disconnected
- SFTP operation별 timeout과 AbortSignal 지원
- 한 target/resolved-config/fingerprint당 pooled connection 1개, channel은 operation별 생성
- network/auth phase와 사용자 prompt phase를 구분하고 prompt 대기 중에는 connect timeout을 정지하되 전체 2분 prompt deadline은 유지
- auth failure는 자동 retry하지 않으며 UI가 새 연결을 명시적으로 요청
- network close는 read-only operation만 한 번 reconnect/retry 가능
- write/patch/git mutation은 완료 여부가 불명확하면 자동 retry하지 않고 `remote_operation_ambiguous` 반환
- main shutdown은 새 channel 생성을 중단하고 foreground/background channel을 정리한 후 connection을 종료

## 7. Remote path와 policy 보안

### 7.1 POSIX path module

SSH workspace에는 `node:path.posix`만 사용한다.

- Root 등록 시 SFTP `realpath` 결과를 canonical root로 저장한다.
- Tool input은 relative path만 허용한다.
- NUL, newline, absolute input, `..` escape를 거부한다.
- 결과 path가 root와 같거나 `root + '/'` prefix인지 segment 단위로 검증한다.
- Linux path는 case-sensitive이므로 workspace id 생성 시 lowercase하지 않는다.

Remote workspace id는 다음 stable identity의 SHA-256으로 생성한다.

```text
ssh-v2\0<resolved-target-hash>\0<host-key-fingerprint>\0<canonical-posix-root>
```

`resolved-target-hash`에는 normalized host/port/username과 ProxyJump hop identity를 포함하고 credential/key path는 포함하지 않는다. Alias가 다른 host로 resolve되거나 host/target/root가 바뀌면 기존 workspace를 retarget하지 않고 새 workspace로 등록한다.

### 7.2 원격 폴더 browser와 최근 workspace

Workspace 등록 전의 folder browser는 `WorkspaceBackend`와 분리된 `SshRemoteDirectoryService`가 선택된 SSH target의 SFTP session으로 directory metadata만 탐색한다. 이 service는 user-initiated `connectionAttemptId`에 결합되고 파일 내용 읽기·쓰기·exec를 제공하지 않으며, browser path가 Agentic tool의 root confinement를 우회하는 API로 재사용되지 않게 한다. 최초 위치는 target별 마지막 성공 위치, 없으면 SFTP `realpath('.')`, 그것도 실패하면 `/` 순으로 정한다.

- Breadcrumb 각 segment 이동, `위로`, `뒤로/앞으로`, `새로고침`, 현재 경로 직접 입력을 제공한다.
- Directory row에는 이름, 권한 부족/심볼릭 링크 상태만 표시하고 파일은 기본적으로 숨긴다. `파일도 표시`는 위치 이해를 위한 선택 옵션이며 파일을 workspace로 선택할 수는 없다.
- 숨김 항목 표시 toggle, 이름 filter, keyboard arrow/Enter/Backspace 동작을 제공한다.
- Loading skeleton, 빈 폴더, permission denied, SFTP 끊김, 경로 없음 상태를 서로 구분하고 각각 retry/reconnect/상위 이동 action을 둔다.
- 느린 대형 directory는 request id와 AbortSignal로 이전 요청을 취소하고 1,000개 초과 시 virtualized list와 검색 안내를 사용한다. Stale response가 현재 breadcrumb를 덮어쓰지 못하게 한다.
- Symlink directory 이동 전 `realpath` 결과와 표시 경로를 함께 보여 주며 loop detection과 최대 탐색 depth를 둔다.
- 선택 시 `realpath`, `stat(directory)`, Linux capability를 다시 검증하고 canonical path만 registry에 저장한다.
- 직접 경로 입력은 고급/보조 경로이며 browser와 동일한 검증을 거친다. Shell command로 path를 검사하지 않는다.

최근 workspace record는 `{ targetId, hostFingerprint, canonicalRoot, displayLabel, lastOpenedAt, pinned }`만 저장하며 target별 최대 10개, 전체 최대 50개로 제한한다. 성공적으로 workspace를 열고 preflight가 끝난 뒤에만 갱신한다. 최근 항목 선택 시 host fingerprint와 path를 재검증하고, 경로가 사라졌으면 `다시 찾기`와 `목록에서 제거`를 제공한다. Pin된 항목은 LRU 삭제에서 제외하고 target 삭제 시에는 사용자에게 recent/pin 정리 범위를 명시한다.

### 7.3 Symlink 방어

읽기/쓰기 전 다음 검증을 수행한다.

1. lexical relative path 검증
2. target 또는 nearest existing parent의 SFTP realpath 조회
3. canonical path가 canonical root 내부인지 확인
4. `allowSymlinks: false`이면 path segment의 `lstat`에서 symlink가 발견될 때 거부
5. write 직전에 parent canonical path 재검증
6. write 후 target canonical path와 hash 재검증

Remote host의 root 권한 사용자나 concurrent attacker가 filesystem을 바꾸는 것은 완전히 방어할 수 없다. 다만 app 자체가 symlink를 따라 workspace 밖을 읽거나 쓰지 않도록 매 operation에서 재검증한다.

### 7.4 Atomic write와 staleness

Remote write/patch는 다음 계약을 지킨다.

- Approval 요청 전에 target exists/hash/size/mtime snapshot 저장
- 승인 재실행 시 host fingerprint, canonical root, policy hash, target hash를 모두 재검증
- 같은 directory에 unpredictable temp file을 exclusive create
- content write 후 remote read-back SHA-256 검증
- mode가 있으면 보존
- SFTP atomic/posix rename capability로 replace
- rename 후 final hash 재검증
- 실패 시 temp file best-effort 삭제
- 완료 여부가 불명확한 disconnect는 성공으로 추정하거나 자동 재실행하지 않음

Batch v4a patch는 모든 파일을 먼저 계획/검증한다. Commit 단계에서 일부 파일만 교체된 경우 `partial_remote_patch`와 파일별 결과를 남기고 자동 rollback 성공 여부를 기록한다. Cross-file transaction을 보장한다고 표현하지 않는다.

### 7.5 Terminal은 sandbox가 아니다

File tool policy는 path confinement를 제공하지만 Terminal은 사용자의 SSH account 권한으로 arbitrary command를 실행한다. 현재 local Terminal과 동일하게 approval/dangerous-command gate를 적용하지만, OS sandbox라고 문서화하지 않는다.

## 8. Shell, Terminal, Process

### 8.1 Shell profile

`shellInvocation.ts`를 host `process.platform` 기반에서 workspace platform 기반으로 바꾼다.

```ts
type WorkspaceShellProfile = {
  platform: 'win32' | 'linux';
  shell: 'powershell-5.1' | 'posix-sh';
  command: string;
  args: string[];
};
```

- Local Windows는 기존 PowerShell 5.1 semantics를 보존한다.
- SSH Linux는 `/bin/sh -lc`를 사용한다.
- Structured executable + args는 POSIX quote helper를 거쳐 한 remote exec command로 만든다.
- `cwd`는 backend가 검증한 canonical remote directory만 사용한다.
- Foreground command는 PTY 없이 stdin closed로 실행한다.
- stdout/stderr를 분리하고 UTF-8 replacement decode와 기존 output limit를 적용한다.

PromptBuilder의 Terminal 지침은 workspace platform별로 생성한다. SSH Linux에서 PowerShell 지침을 출력하면 release blocker다.

### 8.2 Background process

- Dedicated SSH exec channel을 process handle로 유지한다.
- `setsid` capability가 있을 때만 background/process tool을 노출한다.
- Wrapper가 remote PID/PGID handshake를 먼저 출력한 뒤 사용자 command를 실행한다.
- PID marker는 일반 stdout에서 제거하고 process metadata에만 저장한다.
- stdin은 channel write로 전달한다.
- kill은 TERM -> grace -> KILL 순서로 remote process group에 적용한다.
- SSH disconnect 시 process 상태를 `connection_lost`로 기록한다.
- Reattach를 지원하지 않으므로 disconnected process를 `running`으로 계속 표시하지 않는다.
- 앱 재시작 시 기존 local behavior처럼 active remote process record를 `interrupted`로 reconcile한다.

원격 프로세스가 실제로 살아 있을 가능성이 있으면 UI와 log에 이를 명시한다. 확인되지 않은 remote PID에 자동 kill을 보내지 않는다.

## 9. Git

Git service는 `runGit(workspaceRoot, args)` 대신 `backend.execStructured('git', args)`를 사용한다.

- `git rev-parse --show-toplevel` 결과를 POSIX canonical root와 비교한다.
- Repo root가 workspace 밖이면 기존처럼 거부한다.
- Pathspec은 relative POSIX path만 허용한다.
- status/diff/log는 read-only retry 정책을 사용할 수 있다.
- stage/unstage/revert/commit/push는 ambiguous mutation retry 금지 대상이다.
- `gh pr create`는 remote `gh` capability가 확인된 경우에만 노출한다.
- SSH workspace에서 `git init`은 기존 explicit confirmation과 remote identity binding을 모두 요구한다.
- Remote worktree는 launch 범위에서 숨긴다.

Git UI는 disconnected, not-repo, git-unavailable, operation-ambiguous를 구분해 표시한다.

## 10. Project context, Skills, Artifact, History

### 10.1 Project context snapshot

현재 sync `loadProjectContext()`를 무조건 async로 전환해 모든 caller를 흔들기보다, 다음 prefetch 경계를 추가한다.

```ts
async function loadWorkspaceContextSnapshot(
  backend: WorkspaceBackend,
  policy: AgenticWorkspacePolicy
): Promise<WorkspaceContextSnapshot>;
```

`buildAgenticSystemPrompt()`는 preloaded snapshot이 있으면 사용하고, 기존 local-only test/legacy caller를 위해 sync local fallback을 한 migration 기간 유지한다. Remote run에서 fallback 사용은 금지한다.

Snapshot에는 project context files, hash, total chars, optional design context, platform/shell guidance가 포함된다. Remote content에도 기존 prompt-injection 검사를 동일하게 적용한다.

### 10.2 Skills

- Bundled/user/skill-pack은 앱 로컬 저장소를 계속 사용한다.
- Workspace skill root 탐색만 backend 기반 read-only scanner로 분리한다.
- Remote workspace skill은 이번 출시에서 수정/삭제할 수 없다.
- 최대 entry 수, depth, bytes, excluded directory를 local scanner와 동일하게 제한한다.
- Skill path에는 remote host/user 정보를 노출하지 않고 workspace-relative path만 반환한다.

### 10.3 Artifact cache

원격 artifact는 다음 경로로 다운로드한다.

```text
data/agentic/cache/remote-artifacts/<workspace-id>/<sha256>/<safe-name>
```

- 원격 path를 policy로 검증한다.
- 허용 extension, MIME sniff, 최대 byte를 적용한다.
- 다운로드 중 temp file을 사용하고 hash/size 확인 후 rename한다.
- Cache path만 Electron `shell.openPath`에 전달한다.
- `reveal`은 remote Explorer가 아니라 local cache folder를 연다.
- Cache metadata에 remote relative path, hash, fetchedAt를 저장한다.
- Eviction은 LRU/size cap을 적용하고 active preview는 삭제하지 않는다.

### 10.4 History와 approval

- Remote run history는 중앙 `state.sqlite`를 source of truth로 사용한다.
- Local workspace의 `.agentic/history` 호환 동작은 유지한다.
- Remote list/get IPC는 workspace filesystem을 읽지 않는다.
- Approval record에 `workspaceKind`, `connectionTargetId`, `hostKeyFingerprint`, `canonicalRoot`, `policyHash`, `remoteTargetHash`를 추가한다.
- Resume 시 binding 하나라도 다르면 기존 승인을 폐기하고 새 approval을 요구한다.

## 11. IPC와 UI 계약

### 11.1 새 IPC

Preload에는 request/response와 명시적 unsubscribe를 갖는 narrow API만 노출한다. 폴더 탐색, prompt, log stream은 모두 `connectionAttemptId`로 scope를 검증한다.

```text
agentic:list-ssh-targets
agentic:refresh-ssh-config-targets
agentic:add-ssh-config-file
agentic:remove-ssh-config-file
agentic:parse-ssh-quick-connect
agentic:save-ssh-profile
agentic:delete-ssh-profile
agentic:connect-ssh-target
agentic:cancel-ssh-connection
agentic:respond-ssh-auth-prompt
agentic:trust-ssh-host
agentic:remove-ssh-host-trust
agentic:list-ssh-remote-directory
agentic:validate-ssh-remote-directory
agentic:list-recent-ssh-workspaces
agentic:pin-recent-ssh-workspace
agentic:remove-recent-ssh-workspace
agentic:register-ssh-workspace
agentic:reconnect-workspace
agentic:get-workspace-connection-status
agentic:get-ssh-connection-log
agentic:export-ssh-diagnostics

event: agentic:ssh-auth-prompt
event: agentic:ssh-host-verification-required
event: agentic:ssh-connection-status-changed
event: agentic:ssh-connection-log-appended
```

Renderer가 받는 target에는 private key content/path, passphrase, password, 2FA 응답, 실제 agent socket, raw SSH config 본문을 포함하지 않는다. Error는 안정된 code, 단계, 사용자용 message, 허용된 recovery action으로 normalize한다. Auth response IPC는 `promptId`, answer array 외의 임의 connection option을 받지 않으며 prompt 소유 attempt와 만료를 main에서 재검증한다.

### 11.2 Workspace 선택 UX

Agentic workspace dropdown의 `원격에 연결…`을 일상 진입점으로 두고, Admin은 feature flag와 timeout 같은 운영 설정만 담당한다. 사용자가 연결을 위해 Admin 화면을 방문하게 만들지 않는다.

```text
Workspace 선택
├─ 이 컴퓨터
│  └─ 로컬 폴더 열기…
└─ SSH 원격
   ├─ 최근 폴더                         [pin된 항목 우선]
   ├─ 저장된 원격지                     [앱 + SSH config 통합]
   │  └─ target 선택 → 연결 → 폴더 선택
   ├─ 빠른 연결                         [alias 또는 user@host]
   └─ 연결 관리…                        [앱 항목/config 파일/신뢰]
```

상단 Quick Connect field는 command palette처럼 target alias/label/host를 동시에 검색한다. 정확한 저장 target이 있으면 바로 선택하고, 없으면 입력을 parse해 `연결` action을 제안한다. 각 row는 display name을 1차, `user@host:port` 또는 config source를 2차 정보로 표시한다. 인증 방식과 세부 timeout은 `고급 설정`에 두어 첫 화면의 필수 입력을 주소 하나로 제한한다.

### 11.3 첫 연결 journey

1. 사용자가 `원격에 연결…`을 연다. 기본 OpenSSH config를 비동기로 읽는 동안 skeleton을 보이고 로컬 workspace 동작은 막지 않는다.
2. 저장 target을 선택하거나 alias/`user@host`를 입력한다. Connection sheet 상단에는 target과 현재 단계가 고정된다.
3. `DNS 조회 → TCP 연결 → host 확인 → 인증 → SFTP → Linux 확인` progress를 단계별로 표시한다. 400ms 미만의 빠른 연결에는 불필요한 화면 전환을 만들지 않는다.
4. Unknown fingerprint이면 같은 sheet 안에서 host, port, hop, key type, SHA-256 fingerprint를 보여 주고 `신뢰하고 계속`을 요구한다.
5. Password/passphrase/2FA가 필요하면 해당 prompt만 foreground로 전환한다. 성공하면 자동으로 progress로 돌아간다.
6. 연결 성공 후 folder browser를 열고 remote home부터 탐색한다. 최근 경로가 있으면 별도 section으로 먼저 보여 준다.
7. 폴더 선택 시 canonical path/capability를 검증하고 workspace를 연다. 성공 후 recent를 갱신하고 사용자가 원하면 Quick Connect를 저장한다.

뒤로 가기는 현재 connection을 무조건 폐기하지 않는다. Target 선택으로 돌아가면 미등록 idle attempt를 닫고 credential memory를 지운다. 사용자가 연결 중 modal을 닫을 때는 `연결 계속` background option을 제공하지 않고 명시적으로 cancel한다.

### 11.4 반복 연결, 상태와 reconnect

- Workspace picker 첫 section에 pin 및 최근 SSH folder를 마지막 성공 순으로 표시한다. 이미 유효한 pooled connection이면 곧바로 preflight하고, 아니면 같은 target에 reconnect한다.
- 앱 시작 시 모든 remote에 선제 연결하지 않는다. 사용자가 workspace를 열거나 실행할 때 lazy reconnect한다.
- Header에는 `SSH · Linux`, target alias, root basename을 간결히 표시하고 전체 canonical path는 tooltip/detail에 둔다.
- 상태는 `연결됨`, `연결 중: 인증 대기`, `재연결 중 1/3`, `연결 끊김`, `인증 실패`, `host key 변경`, `설정 지원 안 됨`을 구분한다.
- 일시적 network close는 exponential backoff+jitter로 최대 3회 자동 reconnect하되, 사용자 prompt가 필요한 auth와 mutation ambiguous 상태는 자동 재개하지 않는다.
- Status badge를 누르면 `다시 연결`, `다른 원격지 열기`, `폴더 변경`, `연결 로그 보기`, `연결 끊기`를 제공한다.
- Reconnect는 기존 run을 임의 재실행하지 않고 다음 operation 준비만 수행한다. 연결 끊김 중에도 transcript/history는 열람 가능하다.
- 실행 중 workspace 변경 금지 규칙은 유지하되, 차단 이유와 `실행 중지 후 변경` action을 제공한다.

### 11.5 원격 폴더 browser UX

Folder sheet는 breadcrumb/path field, back/forward/up/refresh toolbar, recent/pin strip, directory list, `이 폴더 선택` primary action으로 구성한다. 경로를 입력해 Enter를 누르면 browser가 해당 위치로 이동하며 잘못된 경로는 field 아래에서 수정 가능하게 유지한다.

- Double-click/Enter는 directory 진입, single selection은 선택 후보 갱신, Backspace는 상위 이동이다.
- 이름, type/symlink, 접근 상태를 column으로 제공하며 날짜/크기 정보가 느리면 연결 blocking 없이 점진적으로 채운다.
- 숨김 항목 toggle과 client-side filter를 유지하되 target별 사용자 선호를 저장할 수 있다.
- Permission denied row는 disabled로 끝내지 않고 `권한이 없습니다` 설명과 상위 이동/retry를 제공한다.
- Disconnect가 발생하면 현재 breadcrumb와 selection을 보존하고 inline `다시 연결` 후 동일 path를 재검증한다.
- 등록된 remote workspace 안에서 `폴더 변경`을 선택하면 같은 target browser를 다시 열되 기존 workspace를 retarget하지 않고 새 workspace record를 만든다.
- `Explorer에서 열기`는 Windows Explorer가 아니라 이 앱의 `원격 폴더 찾아보기`로 명명한다. 다운로드 cache의 reveal action과 혼동하지 않는다.
- 안전한 OpenSSH alias가 있을 때만 보조 action으로 `VS Code에서 열기`를 표시하며 핵심 journey는 외부 앱에 의존하지 않는다.

### 11.6 인증과 host trust UX

- Prompt title은 `dev-server에 로그인`, 부제는 `alice@example.com · SSH config`처럼 대상/source를 명확히 한다. ProxyJump이면 `bastion (1/2)`를 함께 표시한다.
- Password, private-key passphrase, verification code는 label과 input purpose를 구분한다. Server-provided keyboard-interactive label은 text로 escape한다.
- Secret input은 기본 mask, press-and-hold reveal, Caps Lock 안내, submit 중 중복 제출 차단을 제공한다. 2FA code에 무조건 password autocomplete를 지정하지 않는다.
- `취소`는 현재 attempt 전체를 취소하며 어떤 credential도 저장되지 않았음을 안내한다. `기억하기` UI는 제공하지 않는다.
- Fingerprint는 monospace/plain text와 복사 action을 제공하고 unknown과 mismatch의 시각·문구를 명확히 다르게 한다. Mismatch 화면에는 `계속`을 제공하지 않고 신뢰 제거 경로와 보안 설명만 둔다.

### 11.7 사용자가 보는 연결 로그

Connection sheet와 header status menu에서 `연결 로그 보기` drawer를 연다. 단순 raw `ssh2` debug dump가 아니라 다음 phase를 timestamp와 duration을 가진 구조화 timeline으로 표시한다.

```text
14:03:11  SSH config에서 dev-server 해석                 완료
14:03:11  bastion.example.com host key 확인              완료
14:03:12  dev-server 인증                                사용자 입력 대기
14:03:24  SFTP subsystem 시작                            완료
14:03:24  /srv/project 확인                              완료
```

- 실패 row는 안정된 error code, 사용자 설명, `다시 시도`/`인증 다시 입력`/`SSH config 열기`/`신뢰 확인` 중 허용된 action을 함께 제공한다.
- Drawer는 현재 attempt와 이전 5개 attempt를 전환할 수 있고, app restart 후에는 redacted summary만 보존한다.
- `로그 복사`는 redaction된 text, `진단 파일 저장`은 app version/OS/timing/error codes/config directive source를 포함한 JSON 또는 text bundle을 만든다.
- Export 전에 host/username/path 포함 여부를 checkbox로 선택하게 하며 secret, key path, raw config line, prompt answer, remote file/command content는 어떤 선택에서도 제외한다.
- Production `ssh2` raw debug는 기본 off다. 진단 모드의 bounded ring buffer도 같은 redaction pipeline을 통과하며 사용자 로그와 분리한다.

### 11.8 접근성, 반응형과 일관된 피드백

- Target list, folder list, breadcrumb, prompt, trust dialog는 keyboard-only 완료와 논리적 focus order를 보장한다.
- Modal/sheet close 후 원래 workspace action으로 focus를 복귀하고, nested prompt 종료 후 connection progress heading으로 복귀한다.
- Connection progress와 새 log row는 `aria-live="polite"`, host mismatch와 연결 종료는 assertive error로 알린다. 지속적으로 갱신되는 timer는 live region에서 제외한다.
- 상태를 색상만으로 표현하지 않고 icon, label, 설명을 함께 쓴다. Fingerprint와 path는 복사 가능한 plain text로 제공한다.
- 1024px 이상은 target list와 detail/folder의 2-pane, 좁은 창은 drill-in 단일 pane을 사용한다. 320px 너비와 200% zoom에서도 primary/cancel action, secret prompt, breadcrumb가 가려지지 않아야 한다.
- Loading은 150ms 이내 spinner 남발을 피하고, 400ms 이후 skeleton/status, 10초 이후 slow-connection 안내를 단계적으로 표시한다.
- 모든 비동기 action은 중복 submit 방지, cancel 가능 여부, 성공/실패의 다음 action을 같은 위치에서 보여 준다.

표시 공통 규칙:

- Workspace header에 `로컬` 또는 `SSH · Linux` badge
- SSH label은 `target-name:/canonical/root`
- 사용자-facing 용어는 `원격지`, `연결`, `원격 폴더`로 통일하고 구현 용어인 profile/lease/SFTP는 고급 detail 외에는 노출하지 않는다.
- 빈 상태는 `SSH config가 없습니다`에서 끝내지 않고 Quick Connect field와 `SSH config 파일 추가` action을 제공한다.

## 12. 오류 분류와 관측성

안정된 오류 code를 정의한다.

```text
ssh_profile_not_found
ssh_config_not_found
ssh_config_parse_failed
ssh_config_directive_unsupported
ssh_quick_connect_invalid
ssh_host_key_unknown
ssh_host_key_mismatch
ssh_auth_prompt_timeout
ssh_auth_prompt_cancelled
ssh_auth_failed
ssh_connection_timeout
ssh_connection_lost
ssh_sftp_unavailable
ssh_remote_directory_permission_denied
ssh_remote_directory_stale
remote_platform_unsupported
remote_root_not_found
remote_root_not_directory
remote_path_escape
remote_symlink_not_allowed
remote_capability_unavailable
remote_command_timeout
remote_operation_ambiguous
partial_remote_patch
remote_artifact_too_large
```

Event/log에는 다음 correlation field를 포함한다.

- `runId`, `sessionId`, `workspaceId`
- `workspaceKind`
- `targetId`, `targetSource`, `connectionAttemptId`, 선택적인 `profileId`
- fingerprint의 앞 12자만 표시한 `hostFingerprintPrefix`
- operation id와 operation type
- connection phase, attempt, durationMs, bytes in/out
- retry 여부와 disconnect phase

다음 값은 기록하지 않는다.

- private key content
- passphrase/password/verification code/keyboard-interactive prompt answer
- raw SSH config line, private key path
- full agent socket path
- raw environment
- 원격 파일 내용
- command에 포함된 known secret value

Structured connection event는 `started | waiting_for_user | succeeded | failed | cancelled` state와 monotonic sequence를 가져 renderer reload와 늦게 도착한 event의 순서를 결정한다. 사용자 로그는 main-owned attempt buffer에서 현재 attempt와 직전 5개를 제공하고, disk에는 최근 20개 attempt의 redacted phase/error summary만 크기 제한을 두어 저장한다. 연결 log export와 운영 telemetry는 동일한 deny-by-default redaction schema를 사용한다.

SSH library debug log는 production에서 기본 off이며, 진단 모드에서도 secret redaction 후 bounded ring buffer만 유지한다. Raw exception stack은 renderer에 전달하지 않고 내부 진단에만 남기며, 사용자 drawer에는 안정된 code와 해결 가능한 다음 action을 표시한다. Redaction 실패가 감지되면 일부만 가리고 내보내는 대신 export 자체를 중단한다.

## 13. 구성과 feature flag

새 설정:

```ts
agentic: {
  remoteWorkspaces: {
    enabled: false,
    discoverDefaultSshConfig: true,
    additionalSshConfigFiles: [],
    connectTimeoutMs: 15000,
    authPromptTimeoutMs: 120000,
    operationTimeoutMs: 300000,
    keepaliveIntervalMs: 15000,
    keepaliveCountMax: 3,
    reconnectMaxAttempts: 3,
    idleConnectionTtlMs: 300000,
    recentWorkspaceLimit: 50,
    artifactCacheMaxBytes: 536870912,
    artifactMaxFileBytes: 26214400
  }
}
```

- 개발 단계에서는 `enabled: false`가 기본이다.
- 모든 release gate 통과 후 기본값을 true로 바꾸되 Admin에 kill switch를 유지한다.
- Kill switch를 끄면 새 SSH 연결/실행을 차단하지만 registry, history, approval audit를 삭제하지 않는다.
- 추가 SSH config 파일은 일반 `설정 > 원격 연결`에서도 관리하고, Admin에는 policy/kill switch만 둔다. 앱은 config 파일을 수정하지 않는다.
- 설정 validation과 일반 Settings/Admin UI를 함께 갱신한다.

## 14. 단계별 구현 계획

모든 Task는 다음 작업 규칙을 따른다.

1. Missing behavior를 증명하는 focused smoke를 먼저 추가하고 RED를 확인한다.
2. Production code는 해당 smoke를 통과하는 최소 경계부터 구현한다.
3. 관련 기존 local smoke와 새 SSH smoke를 함께 실행한다.
4. `git diff --check`와 secret/path projection 검사를 실행한다.
5. 한 Task를 독립 conventional commit으로 닫고 다음 Task로 진행한다.

### Task 1. 계약과 회귀 방지 기반

**Files**

- Create: `src/agentic/workspaceBackend.ts`
- Create: `src/agentic/workspaceBackendRegistry.ts`
- Create: `src/agentic/backends/localWorkspaceBackend.ts`
- Create: `scripts/smoke-agentic-workspace-backend.ts`
- Modify: `src/agentic/types.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Steps**

- [ ] `WorkspaceBackend`, capability, stat, path, exec, process result 타입을 정의한다.
- [ ] Local backend가 기존 `fs`, `spawn` 동작을 감싼다.
- [ ] Fake backend fixture를 만들어 path/read/write/exec 호출 기록이 가능하게 한다.
- [ ] Backend registry의 acquire/release/ref-count 계약을 고정한다.
- [ ] 기존 tool은 아직 변경하지 않고 local backend characterization smoke부터 만든다.

**Tests**

- [ ] Local canonical path, case handling, symlink deny, missing target
- [ ] Atomic write result와 expected hash mismatch
- [ ] Backend lease double release 방지
- [ ] AbortSignal pre-abort와 operation 중 abort

**완료 조건**

기존 local workspace 동작을 표현하는 backend contract smoke가 통과하고, production tool은 아직 기존 경로를 사용해 behavior change가 없어야 한다.

---

### Task 2. SSH dependency, target/config resolver, profile, trust store

**Files**

- Create: `src/agentic/ssh/sshProfileStore.ts`
- Create: `src/agentic/ssh/sshConfigResolver.ts`
- Create: `src/agentic/ssh/sshQuickConnect.ts`
- Create: `src/agentic/ssh/sshTargetResolver.ts`
- Create: `src/agentic/ssh/sshKnownHostStore.ts`
- Create: `src/agentic/ssh/sshErrors.ts`
- Create: `scripts/smoke-agentic-ssh-profile-store.ts`
- Create: `scripts/smoke-agentic-ssh-config.ts`
- Create: `scripts/smoke-agentic-ssh-host-key.ts`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `scripts/generate-open-source-licenses.ts`

**Steps**

- [ ] `ssh2`와 TypeScript 타입 dependency를 추가한다.
- [ ] Profile schema validation과 atomic JSON store를 구현한다.
- [ ] 기본/추가 OpenSSH config 탐색, `Include`, Host pattern/우선순위, 지원 directive resolver를 구현한다.
- [ ] App profile/OpenSSH alias/Quick Connect를 stable target projection으로 합친다.
- [ ] Quick Connect parser와 선택적 profile 저장을 구현한다.
- [ ] ProxyJump hop chain은 실행 plan으로 resolve하고 `ProxyCommand`/`Match exec`는 실행 전에 unsupported로 차단한다.
- [ ] Known-host fingerprint store와 unknown/match/mismatch state machine을 구현한다.
- [ ] 저장/IPC/log redaction contract를 테스트한다.
- [ ] Corrupt JSON recovery는 원본 backup 후 empty state로 시작하고 진단 event를 남긴다.

**Tests**

- [ ] Agent/private-key profile round-trip
- [ ] Windows default config, 추가 config, 상대/`~` Include, wildcard/negation, first-obtained-value fixture
- [ ] Include cycle/depth/size 제한과 malformed config의 마지막 정상 snapshot 유지
- [ ] `alias`, `user@host`, port, bracket IPv6 Quick Connect와 injection/URL password 거부
- [ ] 중복 alias source/우선순위와 unsupported directive 상태
- [ ] Invalid host/port/username/path 거부
- [ ] Unknown fingerprint는 연결 거부
- [ ] Exact match만 연결 허용
- [ ] Mismatch hard block과 explicit trust removal
- [ ] Profile public projection에 secret field 부재

**완료 조건**

Verifier 없는 SSH connect code가 source contract smoke에서 발견되지 않고, unknown/mismatch host가 자동 수락되지 않아야 한다.

---

### Task 3. SSH connection manager, 대화형 인증과 실제 OpenSSH handshake

**Files**

- Create: `src/agentic/ssh/sshConnectionManager.ts`
- Create: `src/agentic/ssh/sshAuthPromptBroker.ts`
- Create: `src/agentic/ssh/sshProxyJump.ts`
- Create: `src/agentic/ssh/sshCapabilities.ts`
- Create: `src/agentic/ssh/sshCommand.ts`
- Create: `scripts/fixtures/agentic-ssh-server/`
- Create: `scripts/smoke-agentic-ssh-connection.ts`
- Create: `scripts/smoke-agentic-ssh-auth-prompts.ts`
- Create: `scripts/smoke-agentic-ssh-linux-e2e.ts`

**Steps**

- [ ] Connect/auth/ready/error/close를 single-settlement promise로 감싼다.
- [ ] `hostVerifier`를 mandatory dependency로 주입한다.
- [ ] Agent/private key/password/passphrase/multi-round keyboard-interactive를 지원하는 prompt broker를 구현한다.
- [ ] Prompt timeout/cancel/renderer reload에서 secret reference와 pending connection을 폐기한다.
- [ ] ProxyJump를 hop별 verifier/auth를 가진 `forwardOut` tunnel chain으로 구현한다.
- [ ] Connection pool, keepalive, idle TTL, ref-count shutdown을 구현한다.
- [ ] SFTP session 획득과 channel timeout wrapper를 구현한다.
- [ ] Linux capability handshake와 canonical root validation을 구현한다.
- [ ] Test fixture는 runtime에 host key와 user key를 생성하고 repository에 key를 커밋하지 않는다.

**Tests**

- [ ] In-process `ssh2` server로 auth/host verification/close race
- [ ] Agent→key→password auth order, encrypted key passphrase, 잘못된 credential 최대 시도
- [ ] Keyboard-interactive 단일/복수 prompt와 2-round 2FA, echo true/false projection
- [ ] Prompt cancel/timeout/renderer reload 후 answer가 state/log/heap-retained broker queue에 없음
- [ ] 1-hop/2-hop ProxyJump의 hop별 unknown/mismatch/auth failure
- [ ] Docker 또는 외부 fixture OpenSSH로 SFTP와 `/bin/sh` 실행
- [ ] Korean stdout/stderr와 Korean filename
- [ ] Keepalive failure와 reconnect
- [ ] Connect 중 cancel과 main shutdown
- [ ] Linux 외 platform 응답 거부

**완료 조건**

실제 OpenSSH Linux fixture에서 100회 connect/acquire/release 반복과 30분 idle/keepalive soak 동안 leaked handle, unhandled rejection, orphan connection이 없어야 한다.

---

### Task 4. SSH registry와 session DB migration

**Files**

- Modify: `src/agentic/workspaceRegistry.ts`
- Modify: `src/agentic/sessionDb.ts`
- Modify: `src/agentic/privateHome.ts`
- Modify: `src/agentic/workspacePolicy.ts`
- Create: `src/agentic/ssh/sshRecentWorkspaceStore.ts`
- Create: `scripts/smoke-agentic-ssh-workspace-registry.ts`
- Create: `scripts/smoke-agentic-ssh-recent-workspaces.ts`
- Modify: `scripts/smoke-agentic-workspace-registry.ts`
- Modify: `scripts/smoke-agentic-session-db.ts`

**Steps**

- [ ] Existing local registry 파일과 ID를 변경하지 않는다.
- [ ] 별도 SSH registry read/write/normalize/public projection을 추가한다.
- [ ] Unified `get/list/touchAgenticWorkspace`가 두 registry를 합친다.
- [ ] Remote ID에 fingerprint와 case-sensitive canonical root를 포함한다.
- [ ] Target별/전체 recent limit, pin, LRU, atomic recovery와 public projection을 구현한다.
- [ ] Recent는 성공한 preflight 뒤에만 갱신하고 host/root 재검증 실패 상태를 보존한다.
- [ ] Remote policy를 central workspace state에 저장한다.
- [ ] SQLite `agentic_workspaces`에 `kind`, `root_label`, `transport_json` column migration을 추가한다.
- [ ] `PRAGMA table_info` 기반 idempotent migration smoke를 만든다.

**Tests**

- [ ] v1 local registry byte-compatible preservation
- [ ] 동일 remote root의 case 차이는 서로 다른 ID
- [ ] Target/resolved config/fingerprint가 바뀌면 새 ID
- [ ] Public projection에는 표시용 alias/user/host label만 있고 config/key/agent 실제 path와 secret은 없음
- [ ] Recent는 성공 후에만 생성되고 target별/전체 LRU, pin 보호, explicit remove가 동작
- [ ] Recent 선택 시 fingerprint/root 재검증, missing path의 다시 찾기/제거 상태
- [ ] New DB, old DB, 두 번 migration 모두 성공
- [ ] 구버전 rollback 시 local registry와 local 실행 영향 없음

**완료 조건**

Local workspace ID, policy, history smoke가 모두 그대로 통과하고 SSH record가 local registry에 기록되지 않아야 한다.

---

### Task 5. Remote filesystem와 policy guard

**Files**

- Create: `src/agentic/backends/sshWorkspaceBackend.ts`
- Create: `src/agentic/ssh/sshSftp.ts`
- Create: `src/agentic/ssh/sshRemoteDirectoryService.ts`
- Create: `src/agentic/remotePath.ts`
- Modify: `src/agentic/toolGuards.ts`
- Modify: `src/agentic/workspacePolicy.ts`
- Create: `scripts/smoke-agentic-ssh-filesystem.ts`
- Create: `scripts/smoke-agentic-ssh-path-security.ts`

**Steps**

- [ ] SFTP lstat/stat/realpath/readdir/read/write/temp/rename wrapper를 구현한다.
- [ ] 등록 전 browser 전용 directory-only service를 connection attempt scope, absolute POSIX validation, entry limit과 함께 구현한다.
- [ ] 모든 callback API를 timeout/abort/single settlement promise로 감싼다.
- [ ] POSIX lexical guard와 remote canonical guard를 분리한다.
- [ ] Symlink segment traversal과 nearest existing parent 검증을 구현한다.
- [ ] Bounded read와 stream backpressure를 구현한다.
- [ ] Same-directory temp + verified rename atomic write를 구현한다.
- [ ] Remote `rg --json` search와 capability unavailable 결과를 구현한다.

**Tests**

- [ ] `../`, absolute path, NUL/newline escape
- [ ] Root prefix collision(`/repo` 대 `/repo2`)
- [ ] Symlink file/dir/parent escape
- [ ] Broken symlink와 concurrent target change
- [ ] Hash mismatch, read-back mismatch, rename failure, disconnect during rename
- [ ] Large file byte limit와 large directory entry limit
- [ ] Browser service에서 file content/write/exec API 부재, attempt mismatch/취소/absolute path injection 거부
- [ ] Search argv에 quote/metacharacter가 있어도 injection 없음

**완료 조건**

Remote path security fixture의 모든 escape가 거부되고, mutation disconnect가 자동 retry되지 않으며 temp file cleanup 결과가 audit에 남아야 한다.

---

### Task 6. Project context와 prompt platform 분리

**Files**

- Modify: `src/agentic/projectContext.ts`
- Modify: `src/agentic/promptBuilder.ts`
- Modify: `src/agentic/slashCommand.ts`
- Modify: `src/agentic/runtime/privateAgentRuntime.ts`
- Modify: `src/agentic/agenticLoop.ts`
- Modify: `src/providerServer.ts`
- Modify: `src/ipc.ts`
- Create: `scripts/smoke-agentic-ssh-project-context.ts`
- Modify: `scripts/smoke-agentic-project-context.ts`
- Modify: `scripts/smoke-agentic-slash-commands.ts`

**Steps**

- [ ] Backend 기반 async context snapshot loader를 추가한다.
- [ ] Runtime preflight에서 snapshot을 한 번 만들고 prompt builder에 전달한다.
- [ ] Desktop IPC와 external provider 실행이 workspace id로 backend lease를 획득하도록 연결한다.
- [ ] Root context/design files를 remote read limit 안에서 로드한다.
- [ ] Existing prompt injection/invisible Unicode 검사를 유지한다.
- [ ] Terminal guidance를 workspace platform별 section으로 분리한다.
- [ ] Prompt snapshot hash에 platform, canonical root, project context hash를 포함한다.

**Tests**

- [ ] Remote `AGENTS.md` 우선순위와 `.cursor/rules` ordering
- [ ] Prompt injection block과 total char budget
- [ ] Linux prompt에 PowerShell 문구가 없음
- [ ] Local Windows prompt에는 기존 PowerShell 문구 유지
- [ ] Reconnect 후 context hash 변경이 snapshot에 반영

**완료 조건**

Remote Agentic 첫 model request에 정확한 Linux shell 지침과 remote project context가 들어가고 local prompt snapshot smoke가 회귀하지 않아야 한다.

---

### Task 7. File tools와 approval replay 전환

**Files**

- Modify: `src/agentic/tools/fileTools.ts`
- Modify: `src/agentic/patchApply.ts`
- Modify: `src/agentic/approvalStore.ts`
- Modify: `src/agentic/toolRegistry.ts`
- Modify: `src/agentic/runtime/privateAgentRuntime.ts`
- Create: `scripts/smoke-agentic-ssh-file-tools.ts`
- Create: `scripts/smoke-agentic-ssh-approval-replay.ts`
- Modify: `scripts/smoke-agentic-file-tools.ts`
- Modify: `scripts/smoke-agentic-file-staleness.ts`
- Modify: `scripts/smoke-agentic-v4a-patch.ts`

**Steps**

- [ ] File tool factory에 backend를 주입하고 direct workspace `fs` 호출을 제거한다.
- [ ] Local backend에서 기존 exact result shape를 유지한다.
- [ ] Remote read/list/search/document extraction을 구현한다.
- [ ] Document extraction은 size 제한 후 local temp cache로 내려받아 기존 extractor를 사용한다.
- [ ] Approval snapshot에 remote binding과 file hash를 저장한다.
- [ ] Replay가 새 backend lease를 얻고 모든 binding을 재검증한다.
- [ ] V4A multi-file partial result와 cleanup audit를 구현한다.

**Tests**

- [ ] read/list/search parity
- [ ] write/patch ask/allow/deny parity
- [ ] 승인 전후 file change 거부
- [ ] 승인 전후 host fingerprint/root/policy change 거부
- [ ] Disconnect before write, during upload, after rename 각각 분류
- [ ] Multi-file patch partial failure reporting

**완료 조건**

기존 local file smoke 전체와 remote file/approval smoke가 통과하고, remote mutation이 direct `fs` 또는 Windows path API를 호출하지 않아야 한다.

---

### Task 8. Terminal과 process 전환

**Files**

- Modify: `src/agentic/shellInvocation.ts`
- Modify: `src/agentic/tools/terminalTool.ts`
- Modify: `src/agentic/tools/processRegistry.ts`
- Modify: `src/agentic/dangerousCommand.ts`
- Modify: `src/agentic/processOutput.ts`
- Create: `scripts/smoke-agentic-ssh-terminal.ts`
- Create: `scripts/smoke-agentic-ssh-process.ts`
- Modify: `scripts/smoke-agentic-terminal-process.ts`
- Modify: `scripts/smoke-agentic-process-lifecycle.ts`

**Steps**

- [ ] Shell profile을 explicit platform 인자로 받는다.
- [ ] SSH foreground exec channel streaming, idle/max timeout, abort를 구현한다.
- [ ] Remote cwd를 backend에서 검증한 뒤 command를 만든다.
- [ ] Background PID/PGID handshake와 channel registry를 구현한다.
- [ ] TERM/KILL, stdin, logs, wait, close를 adapter별로 분리한다.
- [ ] Disconnect/app restart reconciliation state를 추가한다.
- [ ] Approval description에 remote workspace label을 표시하되 credential은 숨긴다.

**Tests**

- [ ] POSIX quoting, spaces, quotes, Unicode, empty args
- [ ] stdout/stderr streaming ordering과 output truncation
- [ ] Idle timeout, max timeout, cancel race, close race
- [ ] Background stdin/wait/kill/process group child cleanup
- [ ] Connection loss 후 running 상태가 남지 않음
- [ ] Dangerous command와 execute policy parity

**완료 조건**

실제 Linux fixture에서 foreground와 background child process가 cancel/kill 후 남지 않고, main process에 unhandled stream error가 없어야 한다.

---

### Task 9. Git service 전환

**Files**

- Modify: `src/agentic/gitService.ts`
- Modify: `src/agentic/tools/gitTool.ts`
- Modify: `src/ipc.ts`
- Modify: `renderer/features/agentic/git.ts`
- Create: `scripts/smoke-agentic-ssh-git.ts`
- Modify: `scripts/smoke-agentic-git.ts`

**Steps**

- [ ] Git runner를 backend structured exec로 바꾼다.
- [ ] Local return shape와 error code를 유지한다.
- [ ] Remote repo root와 pathspec을 POSIX 기준으로 검증한다.
- [ ] Read-only와 mutating retry policy를 분리한다.
- [ ] Worktree action을 SSH capability에서 숨긴다.
- [ ] Git IPC가 workspace root를 직접 꺼내지 않고 backend lease를 사용한다.

**Tests**

- [ ] status/diff/log과 Korean path
- [ ] stage/unstage/revert/commit
- [ ] push failure와 auth output redaction
- [ ] Repo root outside workspace 거부
- [ ] Mutation 직후 disconnect는 ambiguous로 분류하고 재실행하지 않음
- [ ] Remote non-repo와 git unavailable UI state

**완료 조건**

Remote Git inspector와 Agentic git tool이 같은 backend/result를 사용하고, UI와 model tool 결과가 서로 다른 repo를 볼 수 없어야 한다.

---

### Task 10. Skills, artifact, history, delegation 정합성

**Files**

- Modify: `src/agentic/skillStore.ts`
- Modify: `src/agentic/tools/skillsTool.ts`
- Modify: `src/agentic/imageArtifacts.ts`
- Create: `src/agentic/remoteArtifactCache.ts`
- Modify: `src/agentic/workspaceHistory.ts`
- Modify: `src/agentic/sessionStore.ts`
- Modify: `src/agentic/tools/delegateTool.ts`
- Modify: `src/agentic/tools/codeExecutionTool.ts`
- Create: `scripts/smoke-agentic-ssh-artifacts.ts`
- Create: `scripts/smoke-agentic-ssh-skills.ts`
- Create: `scripts/smoke-agentic-ssh-delegation.ts`

**Steps**

- [ ] Workspace skill scanner를 backend read-only 구현으로 분리한다.
- [ ] Remote artifact cache download/hash/eviction을 구현한다.
- [ ] Remote history list/get은 중앙 DB만 사용한다.
- [ ] Delegate child가 backend lease identity를 상속하고 독립 release한다.
- [ ] SSH workspace에서는 `execute_code` availability check가 false가 되게 한다.
- [ ] Remote cron/worktree capability를 registry에서 제거한다.

**Tests**

- [ ] Skill depth/size/path limit과 prompt injection content
- [ ] Artifact MIME/extension/size mismatch와 cache traversal
- [ ] Same hash cache reuse와 LRU eviction
- [ ] Renderer reload 후 remote history 복원
- [ ] Parent cancel이 child SSH channel을 중단
- [ ] Child completion이 parent connection을 닫지 않음

**완료 조건**

Tool registry가 SSH workspace에서 지원하지 않는 tool을 모델에 노출하지 않고, remote artifact 원문을 Electron shell에 직접 전달하지 않아야 한다.

---

### Task 11. IPC와 Remote SSH workspace UX

**Files**

- Modify: `src/ipc.ts`
- Modify: `preload.ts`
- Modify: `renderer/features/agentic/workspace.ts`
- Create: `renderer/features/agentic/ssh-target-picker.ts`
- Create: `renderer/features/agentic/ssh-connection-sheet.ts`
- Create: `renderer/features/agentic/ssh-auth-prompt.ts`
- Create: `renderer/features/agentic/ssh-folder-browser.ts`
- Create: `renderer/features/agentic/ssh-connection-log.ts`
- Create: `renderer/features/agentic/ssh-connection-settings.ts`
- Modify: `renderer/features/agentic/view.ts`
- Modify: `renderer/features/agentic/run-workspace-view.ts`
- Modify: `renderer/state.ts`
- Modify: `renderer/features/admin/agentic-admin.ts`
- Modify: `renderer/features/admin/config-form.ts`
- Modify: `renderer/features/admin/pages/agent-runtime.ts`
- Modify: `renderer/styles-v3/50-agentic.css`
- Modify: `src/agentic/agenticConfig.ts`
- Modify: `src/config.ts`
- Create: `scripts/smoke-agentic-ssh-workspace-ui.ts`
- Create: `scripts/smoke-agentic-ssh-folder-browser.ts`
- Create: `scripts/smoke-agentic-ssh-connection-log.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-ipc-contract.ts`
- Modify: `scripts/smoke-config.ts`
- Modify: `scripts/smoke-renderer-admin.ts`

**Steps**

- [ ] Target/config/Quick Connect/auth/folder/recent/trust/register/reconnect/status/log IPC와 runtime validation을 추가한다.
- [ ] Preload public projection, attempt ownership, event ordering, unsubscribe contract를 고정한다.
- [ ] Local/SSH picker에 recent/pin, 통합 target 검색, Quick Connect, empty/loading/error state를 구현한다.
- [ ] 연결 sheet에 단계별 progress, cancel, timeout, recovery action을 구현한다.
- [ ] Password/passphrase/multi-prompt keyboard-interactive modal과 secret lifetime을 구현한다.
- [ ] Unknown fingerprint trust와 mismatch hard-block UX를 hop label까지 포함해 구현한다.
- [ ] SFTP folder browser의 breadcrumb/history/up/refresh/path/filter/hidden/virtual list/selection을 구현한다.
- [ ] Workspace header badge/status/reconnect/folder change/action availability를 구현한다.
- [ ] 사용자 connection log drawer, redacted copy와 diagnostics export를 구현한다.
- [ ] 일반 Settings의 config file/앱 target 관리와 Admin kill switch/timeout/cache limit을 분리한다.
- [ ] Renderer durable state에 credential, raw SSH config, 실제 key/agent path를 저장하지 않는다.

**Tests**

- [ ] Keyboard-only target 검색, Quick Connect, trust, auth prompt, folder 탐색/선택, cancel, focus restore
- [ ] 기본 SSH config alias와 앱 target이 source label을 가진 단일 목록으로 표시
- [ ] `user@host` 한 줄 입력에서 중복 host/port/user form 없이 연결
- [ ] Password/passphrase 및 2-round keyboard-interactive prompt의 label/mask/submit/cancel
- [ ] Recent/pin 정렬, 성공 전 recent 미생성, missing path 복구
- [ ] Folder loading/empty/permission/disconnected/stale response/1,000개 virtual list
- [ ] Running 중 workspace 변경 차단
- [ ] Disconnect/reconnect/auth-wait/mismatch/unsupported-config 상태와 recovery action rendering
- [ ] `원격 폴더 찾아보기`, cache reveal wording, optional VS Code action의 구분
- [ ] 현재/과거 attempt connection timeline, error code/action, copy/export redaction
- [ ] Secret field가 submit/cancel/reload 후 DOM value/state/localStorage/log/IPC fixture에 없음
- [ ] 320px/200% zoom과 desktop 2-pane에서 modal/sheet/drawer overflow 및 focus trap
- [ ] 빠른 연결에서 flicker 없음, 400ms/10초 지연 feedback 단계

**완료 조건**

사용자가 Agentic 화면만으로 기존 config alias 또는 `user@host`를 선택하고, 필요한 인증을 입력하고, 원격 폴더를 탐색해 workspace를 열 수 있어야 한다. 반복 연결은 recent에서 2 action 이내, 모든 실패는 사용자가 보는 log와 실행 가능한 recovery action으로 설명되어야 하며 11.8의 keyboard/zoom 계약을 통과해야 한다.

---

### Task 12. Reliability, shutdown, retry, observability

**Files**

- Modify: `main.ts`
- Modify: `src/ipc.ts`
- Modify: `src/agentic/desktopRunCoordinator.ts`
- Modify: `src/agentic/agenticRunService.ts`
- Create: `src/agentic/ssh/sshConnectionEventStore.ts`
- Create: `src/agentic/ssh/sshDiagnosticsExporter.ts`
- Create: `scripts/smoke-agentic-ssh-recovery.ts`
- Create: `scripts/smoke-agentic-ssh-shutdown.ts`
- Create: `scripts/smoke-agentic-ssh-observability.ts`

**Steps**

- [ ] Main shutdown ordering에 SSH admission stop/drain/force-close를 추가한다.
- [ ] Read-only retry와 mutation ambiguous policy를 공통 helper로 만든다.
- [ ] Connection event를 sequenced Agentic event로 연결한다.
- [ ] Phase별 사용자 connection timeline과 최근 attempt summary store를 구현한다.
- [ ] Deny-by-default redaction을 공유하는 log copy/diagnostics exporter와 bounded internal diagnostics를 구현한다.
- [ ] Pending approval을 disconnect/host mismatch 시 안전 상태로 전환한다.
- [ ] Renderer reload와 provider external request 각각의 cancellation ownership을 검증한다.

**Fault injection matrix**

- [ ] DNS failure
- [ ] TCP connect timeout
- [ ] Auth failure
- [ ] Auth prompt 대기 중 renderer reload/timeout/cancel
- [ ] Host key mismatch
- [ ] OpenSSH config 변경/parse failure/unsupported directive
- [ ] SFTP subsystem unavailable
- [ ] Folder browser permission denied/large directory/stale response
- [ ] Read 중 disconnect
- [ ] Upload 중 disconnect
- [ ] Rename 직후 disconnect
- [ ] Terminal stdout 중 disconnect
- [ ] Git commit 직후 disconnect
- [ ] App shutdown 중 active child process

**완료 조건**

각 fault가 deterministic error code, 사용자 connection log, 허용된 recovery action과 terminal run state로 수렴하고, mutation은 중복 실행되지 않으며, 앱 종료 후 local/remote child와 socket leak가 없어야 한다. Export redaction golden fixture에서 credential/config/key path가 한 건이라도 발견되면 release gate를 실패시킨다.

---

### Task 13. 패키징, 성능, 보안 검증

**Files**

- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Modify: `scripts/smoke-electron-security.ts`
- Modify: `scripts/smoke-native-rebuild-metadata.ts`
- Create: `scripts/smoke-packaged-agentic-ssh.ts`
- Create: `scripts/benchmark-agentic-ssh.ts`

**Steps**

- [ ] `ssh2`와 optional native dependency가 Windows packaged app에서 load되는지 검증한다.
- [ ] License notice에 새 dependency를 포함한다.
- [ ] ASAR/asarUnpack 결과에서 필요한 module을 확인한다.
- [ ] Portable, zip/unpacked app에서 default SSH config alias, Quick Connect, ProxyJump와 실제 SSH fixture 연결을 수행한다.
- [ ] Packaged UI에서 agent/key/password/passphrase/keyboard-interactive 인증과 폴더 탐색/recent/reconnect/log export를 E2E로 수행한다.
- [ ] 10k file fixture, 1MB read, large diff, 30분 output stream benchmark를 실행한다.
- [ ] Security smoke에 renderer credential absence, auth prompt ownership, config directive 실행 차단, export redaction, host verifier mandatory, Electron defaults 보존을 추가한다.

**Release performance budgets**

- Warm pooled connection의 metadata operation p95가 test LAN에서 1초 이내
- 10k file fixture의 `rg` 검색 첫 결과가 5초 이내
- 1MB file read가 output limit와 memory bound를 지킴
- 30분 streaming에서 main heap이 지속 증가하지 않음
- Connection 100회 반복 후 active handle 수가 baseline으로 복귀
- 1,000개 directory row에서 folder browser scroll/input p95 frame이 100ms 이상 block되지 않음
- 인증이 필요 없는 warm recent workspace가 picker open 후 2 action 이내에 run-ready가 됨

환경 차이로 wall-clock budget을 안정적으로 재현할 수 없는 CI에서는 byte/handle/memory bound를 hard gate로 두고 latency는 release report에 기록한다.

**완료 조건**

개발 소스 실행뿐 아니라 실제 Windows packaged artifact에서 OpenSSH config/Quick Connect, key/agent/password/2FA 인증, folder browser/recent/log, SFTP, Terminal, Git이 동작해야 한다.

---

### Task 14. 문서, rollout, rollback

**Files**

- Modify: `README.md`
- Modify: `manual.md`
- Modify: `prd.md`
- Modify: `AGENTS.md` 필요 시 SSH release smoke 안내
- Create: `docs/agentic-ssh-operations.md`

**Steps**

- [ ] Linux remote prerequisite, OpenSSH config/Quick Connect, key/agent/password/2FA, fingerprint 확인 절차를 문서화한다.
- [ ] 원격 폴더 탐색, recent/pin 관리, 재연결, 사용자 connection log/export 절차를 문서화한다.
- [ ] Terminal이 sandbox가 아니라는 점과 approval 의미를 문서화한다.
- [ ] 지원/미지원 기능 matrix를 사용자 문서에 반영한다.
- [ ] Auth, mismatch, disconnect, ambiguous operation runbook을 작성한다.
- [ ] Feature flag rollout과 rollback 절차를 작성한다.
- [ ] 첫 release 전 threat model과 dependency review를 갱신한다.

**Rollout**

1. Internal flag only: target/config resolver, Quick Connect, auth prompt, handshake/read-only
2. Internal UX gate: folder browser/recent/reconnect/log와 사용성 matrix 10개 충족
3. Internal mutation: write/patch/foreground terminal/Git
4. Beta opt-in: background process/artifact/delegation 포함
5. Release candidate: packaged Windows + real Linux soak
6. GA: 기본 enabled, Admin kill switch 유지

**Rollback**

- `remoteWorkspaces.enabled=false`로 새 연결과 실행을 즉시 차단한다.
- SSH registry/profile/trust/history는 삭제하지 않는다.
- Active remote run은 cancel 요청 후 connection drain한다.
- Local registry와 local Agentic 동작은 계속 제공한다.
- 이전 binary는 별도 SSH registry를 읽지 않으므로 remote workspace만 숨겨지고 local workspace는 유지된다.

**완료 조건**

운영자가 host mismatch, key 만료, 원격 장애, ambiguous mutation, leaked process를 문서만으로 진단하고 안전하게 기능을 끌 수 있어야 한다.

## 15. 전체 검증 명령

구현 중 각 Task의 focused smoke를 먼저 실행한다. Release candidate에서는 최소 다음을 실행한다.

```powershell
npm.cmd run build
npm.cmd run smoke:config
npm.cmd run smoke:electron-security
npm.cmd run smoke:agentic-workspace-registry
npm.cmd run smoke:agentic-session-db
npm.cmd run smoke:agentic-project-context
npm.cmd run smoke:agentic-file-tools
npm.cmd run smoke:agentic-file-staleness
npm.cmd run smoke:agentic-terminal-process
npm.cmd run smoke:agentic-process-lifecycle
npm.cmd run smoke:agentic-git
npm.cmd run smoke:agentic-approval-resume
npm.cmd run smoke:agentic-approval-safety
npm.cmd run smoke:agentic-delegation
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-workspace-backend
npm.cmd run smoke:agentic-ssh-profile-store
npm.cmd run smoke:agentic-ssh-config
npm.cmd run smoke:agentic-ssh-host-key
npm.cmd run smoke:agentic-ssh-connection
npm.cmd run smoke:agentic-ssh-auth-prompts
npm.cmd run smoke:agentic-ssh-filesystem
npm.cmd run smoke:agentic-ssh-path-security
npm.cmd run smoke:agentic-ssh-recent-workspaces
npm.cmd run smoke:agentic-ssh-project-context
npm.cmd run smoke:agentic-ssh-file-tools
npm.cmd run smoke:agentic-ssh-approval-replay
npm.cmd run smoke:agentic-ssh-terminal
npm.cmd run smoke:agentic-ssh-process
npm.cmd run smoke:agentic-ssh-git
npm.cmd run smoke:agentic-ssh-artifacts
npm.cmd run smoke:agentic-ssh-delegation
npm.cmd run smoke:agentic-ssh-workspace-ui
npm.cmd run smoke:agentic-ssh-folder-browser
npm.cmd run smoke:agentic-ssh-connection-log
npm.cmd run smoke:agentic-ssh-recovery
npm.cmd run smoke:agentic-ssh-shutdown
npm.cmd run smoke:packaged-agentic-ssh
```

마지막으로 `npm.cmd run smoke:all`을 실행하고 실제 Windows packaged app에서 별도 Linux OpenSSH fixture를 대상으로 수동 acceptance를 수행한다.

## 16. Production acceptance checklist

### 기능

- [ ] Local workspace의 모든 기존 smoke가 통과한다.
- [ ] SSH Linux workspace 등록, 재시작 후 복원, 삭제가 동작한다.
- [ ] 앱 profile과 기본/추가 OpenSSH config alias가 저장된 원격지 한 목록에서 검색·선택된다.
- [ ] `alias`, `user@host`, port, IPv6 Quick Connect가 한 입력으로 연결되고 선택적으로 저장된다.
- [ ] Agent/private key/password/passphrase/multi-round keyboard-interactive/2FA가 실제 OpenSSH fixture에서 동작한다.
- [ ] SFTP folder browser로 직접 path 입력 없이 remote root를 찾고 선택할 수 있다.
- [ ] 최근 remote folder와 pin이 재시작 후 복원되고, stale/missing path를 안전하게 복구한다.
- [ ] Unknown fingerprint 확인, mismatch hard block, ProxyJump hop별 verification이 동작한다.
- [ ] 연결 단계/status/reconnect가 UI와 main 상태에서 일치한다.
- [ ] 사용자가 connection log를 열어 실패 단계와 recovery action을 확인하고 redacted log를 복사/export할 수 있다.
- [ ] Project context, file, Terminal, Git이 동일 canonical root를 사용한다.
- [ ] Approval resume가 동일 host/root/hash에서만 실행된다.
- [ ] Renderer reload 후 main-owned run과 history가 복원된다.

### 보안

- [ ] Unknown host가 자동 신뢰되지 않는다.
- [ ] Host key mismatch가 hard block된다.
- [ ] Private key 원문/password/passphrase/2FA 응답은 live prompt input과 connection attempt memory 외에는 어떤 registry, SQLite, log, DOM, renderer state, localStorage, diagnostics export에도 없다.
- [ ] 실제 key/agent path는 main-owned protected profile/config resolution에만 있고 workspace registry, SQLite, renderer, log, diagnostics export에는 없다.
- [ ] `ProxyCommand`, `Match exec`, `LocalCommand`와 config shell expansion이 실행되지 않는다.
- [ ] Remote path traversal과 symlink escape가 차단된다.
- [ ] Mutation disconnect가 자동 retry되지 않는다.
- [ ] Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`가 유지된다.

### 신뢰성

- [ ] Connect/auth/SFTP/exec timeout이 bounded다.
- [ ] Cancel과 shutdown 후 socket/channel/process leak가 없다.
- [ ] Background process disconnect state가 거짓 `running`으로 남지 않는다.
- [ ] Partial patch와 ambiguous Git operation이 사용자에게 숨겨지지 않는다.
- [ ] Corrupt profile/trust registry가 local Agentic 시작을 막지 않는다.
- [ ] Corrupt/cyclic/변경 중인 OpenSSH config가 local Agentic과 마지막 정상 target snapshot을 막지 않는다.
- [ ] Prompt cancel/timeout/reload와 folder request race 후 pending secret/request/socket leak가 없다.

### 운영

- [ ] Admin kill switch가 remote만 차단하고 local을 보존한다.
- [ ] Packaged Windows artifact에서 실제 Linux SSH E2E가 통과한다.
- [ ] Dependency license와 packaging 검증이 완료됐다.
- [ ] 장애 코드와 운영 runbook이 문서화됐다.
- [ ] Rollback 후 local registry/history에 손상이 없다.

## 17. 구현 순서 요약

```text
Backend contract + local characterization
  -> SSH target/config/Quick Connect + profile/trust
  -> auth prompt/ProxyJump/connection
  -> separate remote registry + DB migration
  -> recent store + remote folder browser + path/SFTP security
  -> project context/platform prompt
  -> file + approval
  -> terminal/process
  -> Git
  -> skills/artifact/history/delegation
  -> IPC/Remote SSH UX/Settings/Admin
  -> user connection log + fault injection/shutdown
  -> packaged E2E/performance/security
  -> staged rollout
```

각 단계는 local regression gate를 먼저 통과한 뒤 다음 단계로 진행한다. Remote read-only가 안정화되기 전에 mutation을 열지 않고, mutation의 ambiguous-state 처리가 완성되기 전에 feature flag 기본값을 활성화하지 않는다.
