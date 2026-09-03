/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { loadRendererModule } = require('./renderer-module-runtime');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-vscode-'));
  const handlers = new Map();
  const opened = [];
  let openError = null;
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return {
      BrowserWindow: { getAllWindows: () => [] },
      dialog: {},
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      shell: {
        async openExternal(uri) {
          if (openError) throw openError;
          opened.push(uri);
        },
        async openPath() { throw new Error('unexpected_local_explorer'); }
      }
    };
    return originalLoad.apply(this, [request, parent, isMain]);
  };
  let lifecycle;
  try {
    const { registerIpc, __test } = require('../src/ipc');
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { ensureSshWorkspace } = require('../src/agentic/ssh/sshWorkspaceRegistry');
    const { createSshConnectionController } = require('../src/agentic/ssh/sshConnectionController');
    const { saveSshProfile } = require('../src/agentic/ssh/sshProfileStore');
    const { vscodeRemoteUri } = require('../src/agentic/ssh/vscodeRemoteUri');
    const configPath = path.join(dataRoot, 'ssh-config');
    fs.writeFileSync(configPath, [
      'Host devbox',
      '  HostName dev.internal',
      '  User deploy',
      '  Port 2222',
      '  ProxyJump bastion',
      '  IdentityFile ~/.ssh/project_key',
      'Host MixedCase',
      '  HostName mixed.internal',
      '  User deploy',
      ''
    ].join('\n'));
    const sshOptions = { dataRoot, targetResolverOptions: { includeDefaultConfig: false, configFiles: [configPath] } };
    const initialController = createSshConnectionController(sshOptions);
    const cases: any[] = [
      { input: 'devbox', authority: 'devbox' },
      { input: 'MixedCase', descriptor: { hostName: 'MixedCase' } },
      { input: 'Deploy@remote.internal:2201', descriptor: { hostName: 'remote.internal', user: 'Deploy', port: 2201 } },
      { input: 'ssh://deploy@remote.internal:2202', descriptor: { hostName: 'remote.internal', user: 'deploy', port: 2202 } },
      { input: 'deploy@[2001:db8::1]:2203', descriptor: { hostName: '2001:db8::1', user: 'deploy', port: 2203 } }
    ];
    const remoteRoot = '/srv/한글 project #1%?/folder.with.dot';
    for (const row of cases) {
      const target = initialController.resolveTarget({ quickConnect: row.input });
      row.workspace = ensureSshWorkspace(dataRoot, {
        targetId: target.id,
        targetRef: target.targetRef,
        targetLabel: 'Display label is not a connection address',
        rootLabel: 'Display path is not the canonical root',
        hostFingerprint: 'SHA256:smoke',
        canonicalRoot: remoteRoot
      });
    }
    const profile = saveSshProfile(dataRoot, {
      host: 'profile.internal', username: 'profile-user', port: 2204,
      identityFiles: [path.join(dataRoot, 'private-key')]
    });
    cases.push({
      descriptor: { hostName: 'profile.internal', user: 'profile-user', port: 2204 },
      workspace: ensureSshWorkspace(dataRoot, {
        targetId: profile.id, targetRef: { kind: 'profile', id: profile.id },
        hostFingerprint: 'SHA256:smoke', canonicalRoot: remoteRoot
      })
    });
    await initialController.shutdown();

    // Recreate the controller to exercise saved targets without a live session
    // or the first controller's Quick Connect cache.
    const controller = createSshConnectionController(sshOptions);
    controller.sessionManager.open = () => { throw new Error('must_not_open_app_ssh_session'); };
    lifecycle = registerIpc({
      runtimeState: { appliedConfig: {} }, providerKey: '', dataRoot,
      logFile: '', historyStore: {}, sshConnectionController: controller
    });
    const trustedEvent = { senderFrame: { url: __test.trustedRendererUrl() } };
    const openVSCode = (payload) => handlers.get('agentic:open-workspace-in-vscode')(trustedEvent, payload);
    for (const row of cases) {
      const out = await openVSCode({ workspaceId: row.workspace.id, path: '/ignored', uri: 'https://ignored.invalid' });
      assert.equal(out.path, remoteRoot);
      const uri = new URL(opened.at(-1));
      assert.equal(uri.protocol, 'vscode:');
      assert.equal(uri.host, 'vscode-remote');
      assert.equal(uri.search, '');
      assert.equal(uri.hash, '');
      const remotePath = decodeURIComponent(uri.pathname);
      const slash = remotePath.indexOf('/', 1);
      assert.equal(remotePath.slice(slash), `${remoteRoot}/`, 'must preserve the canonical Linux folder and escape URI delimiters');
      const authority = remotePath.slice(1, slash);
      assert.ok(authority.startsWith('ssh-remote+'));
      const address = authority.slice('ssh-remote+'.length);
      if (row.authority) assert.equal(address, row.authority, 'must retain the SSH config alias and its proxy/key settings');
      else assert.deepEqual(JSON.parse(Buffer.from(address, 'hex').toString('utf8')), row.descriptor);
      assert.equal(controller.status(row.workspace.id).state, 'disconnected');
    }
    assert.throws(() => vscodeRemoteUri({ canonicalRoot: 'relative' }, {}), /ssh_workspace_root_invalid/);

    const localRoot = path.join(dataRoot, 'local project #한글');
    fs.mkdirSync(localRoot);
    const local = ensureAgenticWorkspace(dataRoot, localRoot);
    await openVSCode({ workspaceId: local.id });
    const localUri = new URL(opened.at(-1));
    assert.equal(localUri.host, 'file', 'local workspace should retain the file protocol action');
    assert.equal(decodeURIComponent(localUri.pathname), `/${localRoot.replace(/\\/g, '/')}`);
    const countBeforeInvalid = opened.length;
    await assert.rejects(openVSCode({}), /workspace_required/);
    await assert.rejects(openVSCode({ workspaceId: 'unknown' }), /workspace_unknown/);
    await assert.rejects(async () => handlers.get('agentic:open-workspace-in-vscode')(
      { senderFrame: { url: 'https://untrusted.invalid' } }, { workspaceId: local.id }
    ), /ipc_sender_not_trusted/);
    const unknownTarget = ensureSshWorkspace(dataRoot, {
      targetId: 'missing-target', hostFingerprint: 'SHA256:smoke', canonicalRoot: '/srv/missing'
    });
    await assert.rejects(openVSCode({ workspaceId: unknownTarget.id }), /ssh_target_unknown/);
    assert.equal(opened.length, countBeforeInvalid, 'invalid requests must not reach the OS');

    const { createAgenticWorkspace } = loadRendererModule(path.resolve(__dirname, '..', '..'), 'renderer/features/agentic/workspace.ts');
    const events = [];
    const state: any = { agenticWorkspaceId: cases[0].workspace.id, agenticWorkspaceKind: 'ssh', agenticRunning: false };
    const workspaceActions = createAgenticWorkspace({
      state, transcript: {}, modelService: {}, storage: {},
      getAppApi: () => ({
        openAgenticWorkspaceInVSCode: openVSCode,
        openAgenticWorkspaceInExplorer: () => { throw new Error('unexpected_explorer_call'); }
      }),
      addWorkspaceOpenEvent: (type, message) => events.push({ type, message })
    });
    await workspaceActions.openSelectedAgenticWorkspace('vscode');
    assert.equal(opened.length, countBeforeInvalid + 1, 'completed remote workspace action must reach VS Code IPC');
    assert.equal(events.at(-1).type, 'workspace_opened');
    await workspaceActions.openSelectedAgenticWorkspace('explorer');
    assert.equal(events.at(-1).type, 'workspace_open_error');
    assert.match(events.at(-1).message, /로컬 탐색기/);
    openError = new Error('protocol_handler_missing');
    await workspaceActions.openSelectedAgenticWorkspace('vscode');
    assert.equal(events.at(-1).type, 'workspace_open_error');
    assert.match(events.at(-1).message, /protocol_handler_missing/);
    state.agenticWorkspaceId = '';
    await workspaceActions.openSelectedAgenticWorkspace('vscode');
    assert.match(events.at(-1).message, /먼저 선택/);
    console.log(JSON.stringify({ ok: true, remoteCases: cases.length, rendererToIpc: true }));
  } finally {
    await lifecycle?.beginShutdown();
    Module._load = originalLoad;
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.stack || err}`);
  process.exit(1);
});
