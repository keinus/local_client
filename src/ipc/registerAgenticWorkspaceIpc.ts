const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { BrowserWindow, dialog, shell } = require('electron');
const path = require('node:path');
const {
  ensureAgenticWorkspace,
  listAgenticWorkspaces,
  getAgenticWorkspace,
  touchAgenticWorkspace,
  publicAgenticWorkspace
} = require('../agentic/workspaceRegistry');
const { saveSshWorkspacePolicy, pinSshWorkspace } = require('../agentic/ssh/sshWorkspaceRegistry');
const { targetPublicProjection: targetPublicSshTarget } = require('../agentic/ssh/sshConnectionController');
const { vscodeRemoteUri } = require('../agentic/ssh/vscodeRemoteUri');
const {
  getSshGitStatus,
  getSshGitHistory,
  getSshGitCommit,
  getSshGitDiff,
  listSshGitWorktrees,
  runSshGitAction,
  initSshGitRepository
} = require('../agentic/ssh/sshGitService');
const {
  inspectAgenticImageArtifact,
  publicAgenticImageArtifact,
  agenticImageArtifactDataUrl
} = require('../agentic/imageArtifacts');
const { saveWorkspacePolicy } = require('../agentic/workspacePolicy');
const {
  getGitStatus,
  getGitHistory,
  getGitCommit,
  getGitDiff,
  executeGitAction,
  listGitWorktrees,
  initGitRepository
} = require('../agentic/gitService');
const { asObject, asString } = require('./payload');

function vscodeFileUriForPath(targetPath) {
  const normalized = path.resolve(targetPath).replace(/\\/g, '/');
  const encodedPath = normalized
    .split('/')
    .map((segment, index) => {
      if (index === 0 && /^[A-Za-z]:$/.test(segment)) return segment;
      return encodeURIComponent(segment);
    })
    .join('/');
  return `vscode://file/${encodedPath}`;
}

function registerAgenticWorkspaceIpc({ ipcMain, dataRoot, sshConnections, agenticDrafts, generateCommitMessage = null }) {
  // Native folder picks grant access only to Git handlers and only for this app session.
  const gitFolders = new Map<string, any>();

  function gitWorkspace(payload) {
    const id = asString(asObject(payload), 'workspaceId', '', 160).trim();
    if (!id) throw new Error('workspace_required');
    const selected = gitFolders.get(id);
    if (selected) {
      if (fs.realpathSync.native(selected.root) !== selected.root) throw new Error('workspace_root_changed');
      return selected;
    }
    const workspace = getAgenticWorkspace(dataRoot, id);
    if (!workspace) throw new Error('workspace_unknown');
    return workspace;
  }

  function agenticWorkspaceRootFromPayload(payload) {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    return localWorkspaceRoot(getAgenticWorkspace(dataRoot, workspaceId));
  }

  function localWorkspaceRoot(workspace) {
    if (!workspace?.root) throw new Error('workspace_unknown');
    if (workspace.kind === 'ssh') throw new Error('ssh_workspace_local_path_unavailable');
    const targetPath = path.resolve(workspace.root);
    let stat;
    try {
      stat = fs.statSync(targetPath);
    } catch {
      throw new Error(`workspace_not_found:${targetPath}`);
    }
    if (!stat.isDirectory()) throw new Error(`workspace_not_directory:${targetPath}`);
    return targetPath;
  }

  function agenticImageArtifactFromPayload(payload) {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const artifactPath = asString(p, 'path', '', 4096).trim();
    if (!workspaceId) throw new Error('workspace_required');
    if (!artifactPath) throw new Error('image_artifact_path_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace?.root) throw new Error('workspace_unknown');
    if (workspace.kind === 'ssh') throw new Error('ssh_workspace_artifacts_unsupported');
    return inspectAgenticImageArtifact({
      workspaceRoot: workspace.root,
      workspaceId,
      policy: workspace.policy || {},
      path: artifactPath
    });
  }

  ipcMain.handle('agentic:open-workspace-in-explorer', async (_event, payload) => {
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    const error = await shell.openPath(targetPath);
    if (error) throw new Error(`open_path_failed:${targetPath}:${error}`);
    return { ok: true, path: targetPath };
  });

  ipcMain.handle('agentic:open-workspace-in-vscode', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    if (workspace.kind === 'ssh') {
      const target = sshConnections.resolveWorkspaceTarget(workspace);
      await shell.openExternal(vscodeRemoteUri(workspace, target));
      return { ok: true, path: workspace.canonicalRoot };
    }
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    const uri = vscodeFileUriForPath(targetPath);
    await shell.openExternal(uri);
    return { ok: true, path: targetPath };
  });

  ipcMain.handle('agentic:resolve-artifact', async (_event, payload) => {
    const artifact = agenticImageArtifactFromPayload(payload);
    return {
      ok: true,
      artifact: publicAgenticImageArtifact(artifact),
      dataUrl: agenticImageArtifactDataUrl(artifact)
    };
  });

  ipcMain.handle('agentic:open-artifact', async (_event, payload) => {
    const artifact = agenticImageArtifactFromPayload(payload);
    const error = await shell.openPath(artifact.absolutePath);
    if (error) throw new Error(`open_artifact_failed:${error}`);
    return { ok: true, artifact: publicAgenticImageArtifact(artifact) };
  });

  ipcMain.handle('agentic:reveal-artifact', async (_event, payload) => {
    const artifact = agenticImageArtifactFromPayload(payload);
    shell.showItemInFolder(artifact.absolutePath);
    return { ok: true, artifact: publicAgenticImageArtifact(artifact) };
  });

  ipcMain.handle('agentic:select-workspace', async (event, payload) => {
    const p = asObject(payload);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: asString(p, 'title', 'Select Agentic workspace', 128).trim() || 'Select Agentic workspace',
      buttonLabel: asString(p, 'buttonLabel', 'Select', 64).trim() || 'Select',
      properties: ['openDirectory']
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true, workspace: null };
    }
    if (p.gitOnly === true) {
      const root = fs.realpathSync.native(result.filePaths[0]);
      const existing = listAgenticWorkspaces(dataRoot).find(w => w.kind !== 'ssh' && w.root === root);
      if (existing) return { canceled: false, workspace: publicAgenticWorkspace(existing) };
      const id = 'git_' + createHash('sha256').update(root).digest('hex').slice(0, 24);
      const workspace = { id, root, rootLabel: root, displayName: path.basename(root) || root, kind: 'local' };
      gitFolders.set(id, workspace);
      return { canceled: false, workspace: publicAgenticWorkspace(workspace) };
    }
    const workspace = ensureAgenticWorkspace(dataRoot, result.filePaths[0]);
    return {
      canceled: false,
      workspace: publicAgenticWorkspace(workspace)
    };
  });

  ipcMain.handle('agentic:list-workspaces', async (_event, payload) => {
    const workspaces = listAgenticWorkspaces(dataRoot);
    if (asObject(payload).gitOnly === true) {
      const registered = new Set(workspaces.map(w => w.root));
      workspaces.push(...[...gitFolders.values()].filter(w => !registered.has(w.root)));
    }
    return {
      ok: true,
      workspaces: workspaces.map((workspace) => ({
        ...publicAgenticWorkspace(workspace),
        ...(workspace.kind === 'ssh' ? { connectionState: sshConnections.status(workspace.id).state } : {})
      }))
    };
  });

  ipcMain.handle('agentic:read-drafts', (_event, payload) => agenticDrafts.read(asString(payload, 'workspaceId', '', 160)));
  ipcMain.handle('agentic:save-draft', (_event, payload) => agenticDrafts.save(asObject(payload)));

  ipcMain.handle('agentic:list-ssh-targets', async () => ({
    ok: true,
    targets: sshConnections.listTargets()
  }));

  ipcMain.handle('agentic:refresh-ssh-targets', async () => ({
    ok: true,
    targets: sshConnections.refreshTargets()
  }));

  ipcMain.handle('agentic:parse-ssh-quick-connect', async (_event, payload) => {
    const p = asObject(payload);
    const target = sshConnections.resolveTarget({
      quickConnect: asString(p, 'value', '', 1000).trim() || asString(p, 'target', '', 1000).trim()
    });
    return { ok: true, target: targetPublicSshTarget(target) };
  });

  ipcMain.handle('agentic:save-ssh-profile', async (_event, payload) => ({
    ok: true,
    profile: sshConnections.saveProfile(asObject(payload))
  }));

  ipcMain.handle('agentic:delete-ssh-profile', async (_event, payload) => {
    const p = asObject(payload);
    return { ok: sshConnections.deleteProfile(asString(p, 'profileId', '', 200).trim()) };
  });

  ipcMain.handle('agentic:connect-ssh-target', async (_event, payload) => {
    return await sshConnections.connect(asObject(payload));
  });

  ipcMain.handle('agentic:cancel-ssh-connection', async (_event, payload) => {
    const p = asObject(payload);
    return {
      ok: await sshConnections.cancel(
        asString(p, 'connectionAttemptId', '', 200).trim(),
        asString(p, 'reason', 'user', 200).trim() || 'user'
      )
    };
  });

  ipcMain.handle('agentic:respond-ssh-auth-prompt', async (_event, payload) => ({
    ok: sshConnections.respondAuth(asObject(payload))
  }));

  ipcMain.handle('agentic:trust-ssh-host', async (_event, payload) => ({
    ok: sshConnections.trustHost(asObject(payload))
  }));

  ipcMain.handle('agentic:list-ssh-remote-directory', async (_event, payload) => {
    return await sshConnections.listDirectory(asObject(payload));
  });

  ipcMain.handle('agentic:open-ssh-workspace', async (_event, payload) => {
    const opened = await sshConnections.openWorkspace(asObject(payload));
    return {
      ok: true,
      workspace: {
        ...publicAgenticWorkspace(opened.workspace),
        connectionState: opened.session.state
      },
      connection: opened.session
    };
  });

  ipcMain.handle('agentic:reconnect-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (p.reuseConnection === true && ['connected', 'connecting', 'reconnecting'].includes(sshConnections.status(workspaceId).state)) {
      const session = await sshConnections.ensureWorkspaceSession(workspaceId);
      return { ok: true, connection: session.snapshot() };
    }
    return { ok: true, connection: await sshConnections.reconnect(workspaceId) };
  });

  ipcMain.handle('agentic:disconnect-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    return { ok: await sshConnections.disconnect(workspaceId) };
  });

  ipcMain.handle('agentic:delete-ssh-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    return { ok: await sshConnections.removeWorkspace(workspaceId) };
  });

  ipcMain.handle('agentic:pin-ssh-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = pinSshWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim(), p.pinned === true);
    return { ok: true, workspace: publicAgenticWorkspace(workspace) };
  });

  ipcMain.handle('agentic:get-workspace-connection-status', async (_event, payload) => {
    const p = asObject(payload);
    return { ok: true, connection: sshConnections.status(asString(p, 'workspaceId', '', 160).trim()) };
  });

  ipcMain.handle('agentic:manage-ssh-mcp', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = getAgenticWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim());
    if (workspace?.kind !== 'ssh') throw new Error('ssh_workspace_required');
    const backend = await sshConnections.createWorkspaceBackend(workspace, undefined, { requireConnected: true });
    const { manageRemoteMcp } = require('../agentic/ssh/remoteMcpManager');
    const rows = await manageRemoteMcp(backend, p.action, p.id, async version => {
      const result = await dialog.showMessageBox({
        type: 'warning', buttons: ['취소', '패키지 제거'], defaultId: 0, cancelId: 0,
        message: `${workspace.targetLabel || workspace.id}에서 ${p.id} ${version} 패키지를 제거할까요?`,
        detail: '다른 프로젝트에서도 사용하는 실행 파일입니다. 분석 캐시는 유지됩니다. SSH 사용을 켜 두면 다음 작업에서 다시 설치를 요청합니다.'
      });
      return result.response === 1;
    });
    return { ok: true, rows };
  });

  ipcMain.handle('agentic:get-ssh-connection-log', async (_event, payload) => {
    const p = asObject(payload);
    return {
      ok: true,
      entries: sshConnections.connectionLog(
        asString(p, 'workspaceId', '', 200).trim() || asString(p, 'connectionAttemptId', '', 200).trim()
      )
    };
  });

  ipcMain.handle('agentic:save-workspace-policy', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    const policy = workspace.kind === 'ssh'
      ? saveSshWorkspacePolicy(dataRoot, workspace.id, asObject(p.policy))
      : saveWorkspacePolicy(workspace.root, asObject(p.policy));
    touchAgenticWorkspace(dataRoot, workspaceId);
    return {
      ok: true,
      workspace: publicAgenticWorkspace({
        ...workspace,
        policy
      })
    };
  });

  function gitRead(local, remote) {
    return async (_event, payload) => {
      const options = asObject(payload);
      const workspace = gitWorkspace(options);
      if (workspace.kind === 'ssh') {
        const backend = await sshConnections.createWorkspaceBackend(workspace, undefined, { requireConnected: options.gitOnly === true });
        return remote({ dataRoot, workspace, backend, options });
      }
      return local(localWorkspaceRoot(workspace), options);
    };
  }

  ipcMain.handle('agentic:git-status', gitRead(getGitStatus, getSshGitStatus));
  ipcMain.handle('agentic:git-history', gitRead(getGitHistory, getSshGitHistory));
  ipcMain.handle('agentic:git-commit', gitRead(getGitCommit, getSshGitCommit));
  ipcMain.handle('agentic:git-diff', gitRead(getGitDiff, getSshGitDiff));

  ipcMain.handle('agentic:git-worktrees', gitRead(
    (root, p) => listGitWorktrees(root, { dataRoot, workspaceId: p.workspaceId.trim() }), listSshGitWorktrees
  ));

  ipcMain.handle('agentic:git-action', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = gitWorkspace(p);
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace, undefined, { requireConnected: p.gitOnly === true });
      return await runSshGitAction({ dataRoot, workspace, backend, options: p, generateCommitMessage });
    }
    const targetPath = localWorkspaceRoot(workspace);
    return await executeGitAction(targetPath, p, { dataRoot, workspaceId, generateCommitMessage });
  });

  ipcMain.handle('agentic:git-init', async (event, payload) => {
    const p = asObject(payload);
    const workspace = gitWorkspace(p);
    const targetPath = workspace.kind === 'ssh' ? workspace.rootLabel : localWorkspaceRoot(workspace);
    const win = BrowserWindow.fromWebContents(event.sender);
    const confirmation = win
      ? await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: ['취소', 'Git 저장소 초기화'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: 'Git 저장소 초기화',
          message: '선택한 workspace에서 git init을 실행할까요?',
          detail: targetPath
        })
      : await dialog.showMessageBox({
          type: 'warning',
          buttons: ['취소', 'Git 저장소 초기화'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: 'Git 저장소 초기화',
          message: '선택한 workspace에서 git init을 실행할까요?',
          detail: targetPath
        });
    if (confirmation.response !== 1) return { ok: false, canceled: true, initialized: false };
    if (workspace.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace, undefined, { requireConnected: p.gitOnly === true });
      return await initSshGitRepository({ dataRoot, workspace, backend });
    }
    return await initGitRepository(targetPath, {
      explicit: true,
      confirmation: 'git init'
    });
  });
}

module.exports = { registerAgenticWorkspaceIpc };
