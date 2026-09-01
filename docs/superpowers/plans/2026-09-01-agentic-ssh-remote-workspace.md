# Agentic SSH Remote Workspace 구현 계획

작성일: 2026-09-01

상태: 핵심 vertical slice 구현 완료 · 실제 외부 Linux host 수동 검증 및 staged rollout 전

목표 출시 범위: Windows 데스크톱 클라이언트에서 SSH로 연결한 Linux 서버의 특정 폴더를 Agentic workspace로 선택하고, 연결을 workspace 종료까지 유지하며 Agentic file/terminal/Git 작업을 수행한다.

## 1. 검토 기준과 결론

### 1.1 VS Code Remote SSH에서 참고할 제품 동작

[`microsoft/vscode-remote-release`](https://github.com/microsoft/vscode-remote-release)는 Remote-SSH 확장 본체의 공개 구현 저장소가 아니다. Microsoft README도 이 저장소를 피드백, 문서, 회귀 테스트용 저장소로 설명하며, `ssh/`에는 실제 연결 구현 대신 baseline SSH server fixture가 들어 있다. 따라서 공개되지 않은 내부 구조를 추정해 복제하지 않는다.

공식 문서에서 확인할 수 있는 제품 동작만 벤치마크로 삼는다.

- 저장된 SSH host 또는 `user@host`로 연결한다.
- 연결 과정과 상세 로그를 사용자에게 보여 준다.
- 연결된 host에서 폴더를 선택해 연다.
- 원격 창/workspace를 사용하는 동안 연결을 유지한다.
- 사용자가 `Close Remote Connection`을 실행하거나 앱을 닫으면 연결을 종료한다.
- Local Server Mode에서는 한 SSH process를 같은 remote에 연결된 창들이 재사용한다.

근거:

- [VS Code Remote Development using SSH](https://code.visualstudio.com/docs/remote/ssh)
- [Remote SSH Troubleshooting: Connection Mode](https://github.com/microsoft/vscode-remote-release/wiki/Remote-SSH-troubleshooting#remotesshuselocalserver---connection-mode)

### 1.2 이 제품의 결론

VS Code Server를 원격에 설치하는 구조까지 복제하지 않는다. 현재 Agentic runtime을 유지하고 Electron main process가 하나의 장기 `RemoteWorkspaceSession`을 소유한다.

```text
SSH 대상 선택
  -> 인증과 host 확인
  -> 한 SSH 연결 생성
  -> SFTP로 원격 폴더 선택
  -> workspace 등록 및 선택
  -> 같은 연결로 Agentic file/terminal/Git 실행
  -> run이 끝나도 연결 유지
  -> 명시적 연결 끊기 / workspace 닫기·전환 / 앱 종료에서 정리
```

이 계획은 다음 복잡도를 의도적으로 도입하지 않는다.

- Agentic turn마다 SSH lease 획득·반환
- ref-count 기반 범용 connection pool과 idle TTL eviction
- 폴더 검증과 등록 사이의 cryptographic registration ticket
- 여러 registry/DB를 하나의 분산 transaction처럼 묶는 설계
- 모든 명령을 위한 원격 daemon 또는 VS Code Server 유사 구성요소 설치
- 최초 출시에서 background process reattach, remote artifact cache, remote delegation 완전 지원

## 2. 목표와 범위

### 2.1 사용자 목표

사용자는 Agentic 화면에서 다음을 할 수 있어야 한다.

1. 기본 또는 추가 OpenSSH config의 host alias를 검색한다.
2. `user@host`, `user@host:port`, `ssh://user@host:port`를 한 줄로 입력한다.
3. SSH agent, private key, password, passphrase, keyboard-interactive/2FA로 인증한다.
4. 처음 보는 host fingerprint를 확인하고 신뢰한다.
5. SFTP 폴더 탐색기로 서버의 특정 폴더를 선택한다.
6. 선택한 폴더가 표시된 SSH workspace에서 Agentic을 실행한다.
7. 실행이 끝난 뒤에도 같은 연결에서 후속 Agentic 요청을 계속한다.
8. 상태 badge에서 재연결, 폴더 변경, 로그 보기, 연결 끊기를 실행한다.
9. 최근에 연 원격 폴더를 다시 선택한다.

### 2.2 v1 지원 범위

| 영역 | v1 동작 |
| --- | --- |
| 대상 | OpenSSH config alias, 앱 저장 profile, Quick Connect |
| Transport | direct, ProxyJump, ProxyCommand |
| 인증 | agent, private key, password, key passphrase, keyboard-interactive/2FA |
| Host trust | unknown fingerprint 확인, exact match, mismatch 차단 |
| 폴더 | SFTP 탐색, 경로 직접 입력, canonical directory 검증, 최근/pin |
| File | list/stat/read/write/patch, 상대 경로 confinement |
| Search | remote `rg` 우선, 없으면 제한된 fallback |
| Terminal | foreground exec, timeout/cancel, stdout/stderr stream |
| Git | status/diff/log와 기존 approval이 적용되는 mutation |
| Agentic context | 원격 `AGENTS.md`와 프로젝트 context 로드 |
| UI | 연결 progress, 상태 badge, reconnect, 사용자용 redacted log |

### 2.3 v1에서 제외하거나 후속으로 미룰 항목

- Windows/macOS SSH server
- SSH agent forwarding
- Remote Docker/Singularity 중첩
- 연결 단절 뒤 background process reattach
- remote `execute_code` localhost RPC parity
- 원격 artifact의 범용 로컬 cache와 자동 preview
- remote workspace에서의 delegate child 완전 지원
- 여러 app instance가 하나의 OS-level SSH master process를 공유하는 기능
- VS Code extension host 또는 VS Code Server 설치

## 3. 핵심 아키텍처

### 3.1 구성

```text
Renderer
  -> narrow preload IPC
      -> Electron Main
          -> SshTargetResolver
          -> RemoteWorkspaceSessionManager
              -> RemoteWorkspaceSession
                  -> ssh2 Client
                  -> SFTP session
                  -> exec channels
                  -> optional ProxyCommand helper
          -> WorkspaceBackend
              -> LocalWorkspaceBackend
              -> SshWorkspaceBackend
          -> Agentic runtime/tool registry
```

Renderer와 provider request는 `workspaceId`만 사용한다. Host, key, credential, raw SSH config, connection object는 main process 밖으로 내보내지 않는다.

### 3.2 WorkspaceBackend

Local과 SSH workspace가 같은 Agentic tool contract를 사용하도록 I/O 경계를 둔다.

```ts
interface WorkspaceBackend {
  readonly workspaceId: string;
  readonly kind: 'local' | 'ssh';
  readonly platform: 'win32' | 'linux';
  readonly rootLabel: string;

  ensureReady(signal?: AbortSignal): Promise<void>;
  readdir(relativePath: string): Promise<WorkspaceDirEntry[]>;
  lstat(relativePath: string): Promise<WorkspaceStat | null>;
  readFile(relativePath: string, options?: WorkspaceReadOptions): Promise<Buffer>;
  writeFileAtomic(relativePath: string, content: Buffer, options: WorkspaceWriteOptions): Promise<void>;
  search(input: WorkspaceSearchInput, signal?: AbortSignal): Promise<WorkspaceSearchResult>;
  exec(input: WorkspaceExecInput, signal?: AbortSignal): Promise<WorkspaceExecResult>;
}
```

Tool과 prompt/context loader는 raw `workspaceRoot`로 Node `fs`를 호출하지 않고 backend를 사용한다. Local backend는 현재 동작을 감싸 기존 local UX와 policy를 유지한다.

### 3.3 장기 RemoteWorkspaceSession

`RemoteWorkspaceSessionManager`는 main process 안에서 활성 SSH workspace별 session을 관리한다. 이는 범용 pool이 아니라 사용자가 연 workspace의 연결 수명주기 객체다.

```ts
type RemoteWorkspaceSessionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'closing'
  | 'closed';

interface RemoteWorkspaceSession {
  workspaceId: string;
  targetId: string;
  state: RemoteWorkspaceSessionState;
  ensureConnected(signal?: AbortSignal): Promise<void>;
  getSftp(): Promise<SftpClient>;
  exec(input: WorkspaceExecInput, signal?: AbortSignal): Promise<WorkspaceExecResult>;
  disconnect(reason: 'user' | 'workspace_changed' | 'app_shutdown'): Promise<void>;
}
```

수명주기 계약:

- 폴더를 workspace로 여는 시점에 session을 만들고 연결한다.
- 이후 모든 Agentic run과 tool call은 같은 `ssh2.Client`의 SFTP/exec channel을 사용한다.
- Agentic run 완료만으로 연결을 닫지 않는다.
- Renderer reload에도 main-owned session을 유지하고 상태를 다시 projection한다.
- 명시적 `연결 끊기`, 다른 workspace로 전환, workspace 삭제, 앱 종료에서만 정상 종료한다.
- 앱 시작 시 저장된 remote에 선제 연결하지 않는다. 사용자가 해당 workspace를 열 때 연결한다.
- 네트워크 단절 시 같은 session 객체가 내부 연결만 교체한다. backend와 tool은 새 connection object를 직접 알지 못한다.
- v1은 한 workspace의 동시 tool channel 수를 작은 고정값으로 제한하고 초과 요청은 queue한다. 별도 lease/ref-count API는 만들지 않는다.

### 3.4 연결 단절과 retry

- Keepalive는 15초, 3회 미응답을 기본값으로 한다.
- 연결이 끊기면 상태를 즉시 `disconnected`로 표시한다.
- 사용자 입력이 필요 없는 network 오류만 최대 3회 bounded reconnect한다.
- Password/2FA/host trust가 필요하면 자동 반복하지 않고 UI에 입력 action을 표시한다.
- Read/list/stat처럼 부작용 없는 operation은 reconnect 후 한 번 재시도할 수 있다.
- write/patch/Git mutation은 결과가 불명확하면 자동 재실행하지 않고 `remote_operation_ambiguous`로 종료한다.
- reconnect는 이전 Agentic run 전체를 다시 시작하지 않는다.

## 4. SSH 대상과 transport

### 4.1 대상 목록

우선순위:

1. `%USERPROFILE%\.ssh\config`
2. 사용자가 Settings에서 추가한 config 파일
3. 앱에서 저장한 profile
4. 저장하지 않은 Quick Connect 입력

지원할 일반 directive:

- `Host`, `HostName`, `User`, `Port`
- `IdentityFile`, `IdentitiesOnly`, `IdentityAgent`
- `Include`
- `ProxyJump`, `ProxyCommand`
- `PreferredAuthentications`, `PasswordAuthentication`, `KbdInteractiveAuthentication`
- `ConnectTimeout`, `ServerAliveInterval`, `ServerAliveCountMax`

Host wildcard, negation, first-obtained-value와 Include cycle/depth 제한을 구현한다. 초기 버전이 해석하지 못하는 directive는 연결 화면과 로그에서 정확히 표시한다.

### 4.2 ProxyCommand

ProxyCommand를 차단하지 않는다. 사용자가 선택한 기본/추가 OpenSSH config에서 resolve된 ProxyCommand를 SSH transport의 일부로 실행한다.

- Quick Connect, app profile form, LLM prompt, remote file 내용으로 ProxyCommand 문자열을 만들 수 없다.
- 별도 first-use approval modal이나 trust registry는 만들지 않는다. 사용자가 해당 config와 host를 선택한 행위를 실행 의사로 본다. 이는 시스템 `ssh`가 사용자 config를 적용하는 경험과 맞춘다.
- Main이 연결당 helper를 한 번 실행하고 stdin/stdout을 binary `Duplex`로 묶어 `ssh2.connect({ sock })`에 전달한다.
- file/terminal/Git tool call마다 ProxyCommand를 다시 실행하지 않는다.
- helper의 stdout은 SSH transport 전용이며 text log로 남기지 않는다.
- stderr는 크기를 제한하고 credential과 경로를 redaction한 사용자 연결 로그에 포함한다.
- cancel, disconnect, workspace 전환, 앱 종료에서 helper와 해당 descendant만 종료한다.
- 최종 target의 host key는 ProxyCommand 뒤에서도 `ssh2`의 mandatory `hostVerifier`로 검증한다.
- `ProxyUseFdpass yes`, `Match exec`, `LocalCommand`, config `RemoteCommand` 자동 실행은 v1에서 지원하지 않고 이유를 표시한다.

### 4.3 ProxyJump

ProxyJump는 `ssh2` 연결과 `forwardOut`으로 hop chain을 만든다. 각 앱이 직접 handshake하는 hop은 fingerprint와 인증을 각각 처리한다. 연결이 열린 뒤에는 최종 target session을 계속 재사용한다.

### 4.4 인증과 host trust

- 인증 후보는 config를 존중하면서 agent → identity file → password → keyboard-interactive 순으로 시도한다.
- Password, key passphrase, 2FA 응답은 transient renderer input에서 main으로 한 번 전달하고 attempt memory에서만 사용한다.
- Prompt submit/cancel/timeout 뒤 input 값과 pending challenge를 제거한다.
- Private key content와 실제 agent/key path는 renderer, workspace registry, log에 포함하지 않는다.
- `hostVerifier` 없는 production connect 호출을 금지한다.
- Unknown fingerprint는 host/port/key type/SHA-256을 보여 주고 사용자 신뢰 뒤 재연결한다.
- 저장된 host의 fingerprint mismatch는 hard block하고 자동 갱신하지 않는다.

## 5. 원격 폴더 선택과 workspace 등록

### 5.1 사용자 flow

1. `원격에 연결…`에서 target 또는 Quick Connect를 선택한다.
2. `config 해석 → transport → handshake → host 확인 → 인증 → SFTP` 진행 상태를 표시한다.
3. 연결되면 SFTP folder browser를 remote home에서 연다.
4. 사용자가 폴더를 선택한다.
5. Main이 선택 경로를 `realpath`하고 directory인지 확인한다.
6. Main이 canonical root로 SSH workspace record를 저장하고 선택한다.
7. Workspace header에 `SSH · Linux`, target alias, root basename, 연결 상태를 표시한다.

별도 registration ticket은 사용하지 않는다. `connectionAttemptId`와 선택 path를 받은 main이 현재 살아 있는 session에서 `realpath + stat`을 다시 수행하고, 그 결과만 registry에 저장한다. Renderer가 보낸 fingerprint나 canonical root는 저장 값으로 신뢰하지 않는다.

### 5.2 Folder browser

필수 UI:

- breadcrumb와 상위 폴더 이동
- 새로고침
- 현재 경로 직접 입력
- 폴더명 filter와 숨김 항목 toggle
- loading, empty, permission denied, disconnected, path missing 상태
- keyboard 이동과 Enter 선택
- 최근/pin 폴더 shortcut

Directory 응답에는 request id를 붙여 stale response가 현재 경로를 덮어쓰지 못하게 한다. 항목 수는 상한을 두고 초과 시 filter 사용을 안내한다. v1에서 별도의 무한 스크롤/복잡한 server-side pagination은 만들지 않는다.

### 5.3 Registry

Local registry 형식은 그대로 둔다. SSH workspace는 하나의 `ssh-workspaces.json`에 저장한다.

```ts
type SshWorkspaceRecord = {
  id: string;
  kind: 'ssh';
  targetId: string;
  hostFingerprint: string;
  canonicalRoot: string;
  displayName: string;
  rootLabel: string;
  createdAt: string;
  lastOpenedAt: string;
  pinned: boolean;
};
```

- 최근 목록은 이 record의 `lastOpenedAt`과 `pinned`에서 계산한다. 별도 recent store를 만들지 않는다.
- Remote policy는 app data 아래 workspace-id별 파일에 저장한다.
- Run history는 기존 중앙 session DB에 workspace id로 연결한다.
- Registry write는 기존 atomic JSON write 패턴을 사용한다. DB와 JSON을 하나의 transaction처럼 묶지 않는다.
- 시작 시 누락된 history projection은 workspace record에서 다시 만들 수 있게 idempotent upsert한다.

## 6. 원격 경로와 tool 실행

### 6.1 경로 규칙

- SSH 경로에는 `node:path.posix`만 사용한다.
- Workspace root는 선택 시 SFTP `realpath` 결과를 저장한다.
- File tool input은 relative path만 받는다.
- NUL, newline, absolute path, `..` escape를 거부한다.
- 각 file operation 전 symlink를 포함한 최종 canonical path가 root 안인지 확인한다.
- Linux path는 case-sensitive로 처리한다.

Terminal은 OS sandbox가 아니다. 기존 execute approval과 deny policy를 그대로 적용하고 UI/manual에서 이를 명확히 설명한다.

### 6.2 File과 patch

- Read는 SFTP stream과 size limit을 사용한다.
- Write는 같은 directory의 임시 파일에 쓰고 close 후 rename하는 per-file atomic write를 사용한다.
- 기존 파일 mode를 가능한 범위에서 유지한다.
- Multi-file patch는 순서대로 적용하고 일부만 성공하면 파일별 결과를 반환한다. cross-file transaction이나 자동 rollback을 약속하지 않는다.
- Mutation 중 disconnect되면 같은 write를 자동 재실행하지 않는다.

### 6.3 Search

- 연결 시 `rg` 존재 여부를 한 번 확인한다.
- 있으면 canonical root를 cwd로 remote `rg`를 실행한다.
- 없으면 파일 수, depth, 결과 수가 제한된 SFTP traversal fallback을 사용한다.
- 검색 결과 path는 다시 relative path로 정규화한다.

### 6.4 Terminal과 Git

- Foreground terminal은 같은 SSH session의 exec channel을 사용한다.
- 기본 command wrapper는 `cd -- <quoted-root> && /bin/sh -lc <quoted-command>`다.
- stdout/stderr chunk, exit code, signal, timeout, cancel을 기존 tool event로 연결한다.
- v1은 연결 단절 뒤 background process reattach를 지원하지 않는다. 장시간 작업은 bounded foreground timeout 안에서 실행한다.
- Git status/diff/log/stage/commit 등은 remote root에서 `git` CLI를 실행한다.
- Git이 없거나 repository가 아니면 tool과 UI에 명시적 unavailable 상태를 표시한다.
- Push 등 network mutation은 기존 approval 정책을 유지한다.

## 7. Agentic 실행 flow

SSH workspace는 선택 직후 연결된 상태이므로 run마다 별도의 복잡한 connection preflight state machine을 만들지 않는다.

```text
사용자 prompt 제출
  -> workspace record 확인
  -> session.ensureConnected()
  -> remote root stat
  -> project context 로드
  -> backend 기반 tool registry 구성
  -> model/tool loop
  -> run history 저장
  -> SSH session은 그대로 유지
```

규칙:

- 연결이 이미 살아 있으면 추가 handshake나 인증을 하지 않는다.
- 연결이 끊겨 있으면 model 호출 전에 reconnect한다.
- 사용자 인증이 필요하면 run을 시작하지 않고 connection sheet로 보낸다.
- 첫 모델 요청은 context와 tool registry 준비 뒤에만 보낸다.
- Run 성공, 실패, 취소 후에도 workspace가 열려 있으면 session을 유지한다.
- 기존 장기 `PrivateAgentRuntime`은 backend facade를 보관할 수 있지만 raw SSH Client/SFTP channel을 직접 보관하지 않는다.
- Runtime의 direct `fs`, `path.resolve(workspace.root)`, workspace-local history 접근을 backend/history adapter로 교체한다.
- Remote workspace에서 아직 지원하지 않는 tool은 registry에서 제외하고 모델 prompt에도 노출하지 않는다.

외부 provider 요청은 이미 활성화된 SSH workspace 연결이 있을 때만 실행한다. 연결이 없으면 `ssh_workspace_not_connected`로 model 호출 전에 실패하며, desktop connection sheet에서 먼저 연결한다. 외부 HTTP 요청을 위해 별도의 headless credential broker나 non-interactive reconnect 경로는 만들지 않는다.

## 8. UI/UX

### 8.1 Workspace picker

- `로컬 폴더 선택`
- `원격에 연결…`
- 최근/pin SSH folder
- OpenSSH alias와 앱 profile 통합 검색
- Quick Connect 한 줄 입력
- target source 표시: `SSH config`, `앱 저장`, `Quick Connect`

### 8.2 Connection sheet

진행 단계는 단순하게 유지한다.

```text
설정 읽는 중
연결 중
host 확인 필요
인증 필요
원격 폴더 여는 중
연결됨
```

오류에는 안정된 code와 한 개 이상의 실제 recovery action을 표시한다. 예: 다시 시도, config 열기, 다른 인증 사용, 기존 host 신뢰 제거.

### 8.3 Workspace header와 종료

Header badge 예시:

- `SSH · Linux · 연결됨`
- `SSH · 재연결 중`
- `SSH · 인증 필요`
- `SSH · 연결 끊김`

Badge menu:

- 다시 연결
- 폴더 변경
- 다른 원격지 열기
- 연결 로그 보기
- 연결 끊기

`연결 끊기`는 active Agentic run이 있으면 먼저 중지 확인을 받는다. 연결을 끊어도 workspace record와 history는 남는다. Workspace 삭제는 연결을 끊고 record를 제거하지만 profile과 host trust는 별도 사용자 action 없이는 지우지 않는다.

### 8.4 연결 로그

- Main-owned bounded memory buffer에 현재와 직전 연결 attempt의 단계, 시간, error code를 저장한다.
- 사용자 drawer에서 redacted 로그를 보고 복사할 수 있다.
- Password, passphrase, 2FA, private key, agent path, raw config, 전체 ProxyCommand와 environment를 기록하지 않는다.
- v1에서는 별도 telemetry pipeline과 복잡한 장기 connection event DB를 만들지 않는다.

## 9. IPC 계약

Preload에는 좁은 request/response API와 명시적 event unsubscribe만 노출한다.

```text
agentic:list-ssh-targets
agentic:refresh-ssh-targets
agentic:parse-ssh-quick-connect
agentic:save-ssh-profile
agentic:delete-ssh-profile
agentic:connect-ssh-target
agentic:cancel-ssh-connection
agentic:respond-ssh-auth-prompt
agentic:trust-ssh-host
agentic:list-ssh-remote-directory
agentic:open-ssh-workspace
agentic:reconnect-workspace
agentic:disconnect-workspace
agentic:delete-ssh-workspace
agentic:get-workspace-connection-status
agentic:get-ssh-connection-log

event: agentic:ssh-connection-state
event: agentic:ssh-auth-prompt
event: agentic:ssh-host-verification-required
```

`connectionAttemptId`는 prompt 소유권, cancel, stale folder response 구분에만 사용한다. Registration ticket이나 renderer durable state에는 사용하지 않는다.

Workspace public projection에는 다음만 포함한다.

```ts
type PublicAgenticWorkspace = {
  id: string;
  kind: 'local' | 'ssh';
  displayName: string;
  rootLabel: string;
  targetLabel?: string;
  platform: 'win32' | 'linux';
  connectionState?: RemoteWorkspaceSessionState;
  policy: PublicWorkspacePolicy;
};
```

## 10. 구현 단계

### Milestone 1. Backend 경계와 local 회귀

주요 파일:

- `src/agentic/workspaceBackend.ts` 신규
- `src/agentic/localWorkspaceBackend.ts` 신규
- `src/agentic/toolRegistry.ts`
- `src/agentic/runtime/privateAgentRuntime.ts`
- `src/ipc.ts`
- `src/providerServer.ts`

작업:

- 현재 file/context/terminal/Git/history의 direct local root 사용 지점을 목록화한다.
- LocalWorkspaceBackend로 감싸되 기존 schema와 동작을 바꾸지 않는다.
- Runtime과 tool registry가 backend를 받도록 변경한다.
- 모든 기존 local smoke를 먼저 통과시킨다.

완료 조건: SSH 코드 없이도 local Agentic 동작이 기존과 동일하다.

### Milestone 2. SSH 연결과 장기 session

주요 파일:

- `src/agentic/ssh/sshTargetResolver.ts` 신규
- `src/agentic/ssh/sshAuthPromptBroker.ts` 신규
- `src/agentic/ssh/sshKnownHostStore.ts` 신규
- `src/agentic/ssh/sshProxyJump.ts` 신규
- `src/agentic/ssh/sshProxyCommandTransport.ts` 신규
- `src/agentic/ssh/remoteWorkspaceSession.ts` 신규
- `src/agentic/ssh/remoteWorkspaceSessionManager.ts` 신규
- `src/agentic/ssh/sshWorkspaceBackend.ts` 신규

작업:

- Common OpenSSH config와 Quick Connect를 resolve한다.
- Direct/ProxyJump/ProxyCommand transport를 연결한다.
- Agent/key/password/passphrase/keyboard-interactive 인증을 구현한다.
- Host verifier와 known-host store를 구현한다.
- 같은 session에서 SFTP와 여러 foreground exec를 순서대로 실행한다.
- run 종료 뒤 연결 유지, renderer reload 뒤 상태 복원, 명시적 disconnect와 app shutdown cleanup을 구현한다.

완료 조건: 실제 Linux fixture에서 workspace session 하나로 `readdir → read → exec → read`가 동작하고 마지막 operation 뒤에도 연결이 유지되며 disconnect/app shutdown에서 socket과 helper가 닫힌다.

### Milestone 3. Target picker와 원격 폴더 열기

주요 파일:

- `preload.ts`
- `renderer/features/agentic/workspace.ts`
- `renderer/features/agentic/ssh-target-picker.ts` 신규
- `renderer/features/agentic/ssh-connection-sheet.ts` 신규
- `renderer/features/agentic/ssh-auth-prompt.ts` 신규
- `renderer/features/agentic/ssh-folder-browser.ts` 신규
- `renderer/features/agentic/ssh-connection-log.ts` 신규
- `src/agentic/workspaceRegistry.ts`
- `src/ipc.ts`

작업:

- 통합 target 검색과 Quick Connect를 구현한다.
- 연결 progress/auth/host 확인을 구현한다.
- SFTP folder browser와 `open-ssh-workspace`를 구현한다.
- SSH registry의 recent/pin을 구현한다.
- Header 상태 badge와 reconnect/disconnect/delete를 구현한다.
- 앱 시작 시 remote metadata만 복원하고 `refreshGit` 같은 eager remote I/O를 하지 않는다.

완료 조건: Agentic 화면만으로 host 연결부터 폴더 선택과 workspace header 표시까지 완료한다.

### Milestone 4. Agentic read/write/terminal/Git vertical slice

작업:

- Remote project context와 `AGENTS.md`를 backend로 읽는다.
- File list/read/search/write/patch를 연결한다.
- Foreground terminal과 Git을 연결한다.
- Remote platform용 `/bin/sh` prompt guidance를 적용한다.
- 기존 approval과 history를 workspace id 기반으로 연결한다.
- 실제 모델/tool loop를 E2E로 수행한다.

완료 조건: 선택한 remote folder에서 Agentic이 파일을 읽고 수정하고 테스트를 실행하며 Git diff를 설명할 수 있다. 같은 이름의 local decoy folder에는 접근하지 않는다.

### Milestone 5. 신뢰성·패키징·문서

작업:

- DNS/TCP/auth/fingerprint/SFTP/disconnect 오류를 안정된 code로 정규화한다.
- Read-only retry와 mutation ambiguous 처리를 구현한다.
- Cancel, workspace 전환, disconnect, app shutdown cleanup을 검증한다.
- Windows packaged app에서 `ssh2`와 ProxyCommand helper가 동작하는지 검증한다.
- README/manual에 연결, 인증, fingerprint, folder, reconnect, log, 제한 사항을 문서화한다.

완료 조건: packaged app의 실제 SSH fixture에서 golden path와 주요 복구 flow가 통과한다.

## 11. 테스트 계획

### 11.1 필수 unit/smoke

- OpenSSH alias/Include/wildcard/ProxyJump/ProxyCommand resolution
- Quick Connect IPv4/IPv6와 invalid input
- Unknown/exact/mismatch host fingerprint
- Agent/key/password/passphrase/two-round keyboard-interactive
- POSIX path traversal와 symlink escape
- SFTP atomic write와 disconnect 중 ambiguous mutation
- Session state와 reconnect
- Renderer secret absence와 event unsubscribe
- Local Agentic 전체 회귀

### 11.2 Golden path E2E

1. 앱을 시작하고 remote에 선제 연결되지 않았음을 확인한다.
2. SSH config alias 또는 `user@host`를 선택한다.
3. 필요한 host 확인과 인증을 완료한다.
4. Folder browser에서 `/srv/project` fixture를 선택한다.
5. Workspace header가 `SSH · Linux · 연결됨`을 표시한다.
6. Agentic에 `README를 읽고 git status를 설명해줘`를 요청한다.
7. Model이 remote file read/search/terminal/Git tool을 사용했음을 확인한다.
8. 첫 run이 끝난 뒤 같은 session id와 SSH connection으로 두 번째 prompt를 실행한다.
9. `연결 끊기` 후 socket과 ProxyCommand helper가 종료되는지 확인한다.
10. Recent에서 다시 열고 reconnect한 뒤 동일 root를 사용하는지 확인한다.
11. 앱 재시작 시 metadata만 복원되고 사용자 action 전에는 SSH 연결이 생기지 않는지 확인한다.

### 11.3 적정 신뢰성 기준

- Direct/ProxyJump/ProxyCommand 각각 connect/use/disconnect 20회 반복
- 5분 idle keepalive 뒤 후속 file/exec 성공
- 연결 중 cancel과 앱 shutdown에서 orphan socket/helper 없음
- Read 중 한 번의 network drop 후 bounded reconnect
- Write/Git mutation 직후 drop에서 자동 중복 실행 없음
- 1,000개 directory fixture에서 UI가 응답하고 filter 가능

30분 soak, 100회 ref-count lease 반복, 복잡한 pool eviction matrix는 v1 release gate에 포함하지 않는다. 실제 운영 문제가 확인되면 측정 근거와 함께 추가한다.

## 12. Production acceptance

### 기능

- [ ] 저장된 OpenSSH alias와 Quick Connect로 Linux host에 연결한다.
- [ ] ProxyJump와 ProxyCommand target이 연결되고 모든 tool call이 같은 장기 session을 사용한다.
- [ ] Agent/key/password/passphrase/keyboard-interactive/2FA 인증이 동작한다.
- [ ] Unknown host 확인과 mismatch 차단이 동작한다.
- [ ] SFTP browser에서 특정 폴더를 workspace로 선택한다.
- [ ] 최근/pin 폴더를 다시 열 수 있다.
- [ ] Project context, file, terminal, Git이 동일 canonical remote root를 사용한다.
- [ ] 한 Agentic run이 끝나도 SSH 연결이 유지된다.
- [ ] 연결 끊기, workspace 전환, 앱 종료에서 연결과 helper가 종료된다.
- [ ] 연결 상태와 사용자용 로그가 실제 main 상태와 일치한다.

### 보안과 신뢰성

- [ ] Renderer와 durable store에 password/passphrase/2FA/private key가 없다.
- [ ] Verifier 없는 SSH connect가 없다.
- [ ] File tool path traversal와 symlink escape가 차단된다.
- [ ] ProxyCommand는 사용자가 선택한 OpenSSH config에서만 온다.
- [ ] Mutation disconnect가 자동 retry되지 않는다.
- [ ] Local Agentic 회귀가 없다.
- [ ] Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`가 유지된다.
- [ ] Cancel/disconnect/shutdown 후 socket/channel/helper leak가 없다.

### 사용성

- [ ] 저장 target과 `user@host`가 한 picker에서 검색된다.
- [ ] 연결 단계, 인증, fingerprint, folder selection이 하나의 sheet 흐름으로 이어진다.
- [ ] 자주 쓰는 remote folder는 recent에서 2 action 이내에 다시 열린다.
- [ ] 실패 시 사용자가 로그와 실행 가능한 recovery action을 볼 수 있다.
- [ ] Keyboard만으로 target 선택, 인증, 폴더 탐색, 연결 끊기가 가능하다.

## 13. 구현 순서 요약

```text
Local backend characterization
  -> SSH target/auth/trust/transport
  -> long-lived RemoteWorkspaceSession
  -> picker + SFTP folder + workspace registry
  -> read-only Agentic vertical slice
  -> write/patch + foreground terminal + Git
  -> reconnect/error/log/shutdown
  -> packaged E2E + staged rollout
```

핵심 사용자 flow를 Milestone 4까지 먼저 관통한다. Background process reattach, artifact cache, delegation 같은 후속 기능 때문에 폴더 선택과 기본 Agentic 실행 출시를 늦추지 않는다.
