const fs = require('node:fs');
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

function registerAgenticWorkspaceIpc({ ipcMain, dataRoot, sshConnections, agenticDrafts }) {
  function agenticWorkspaceRootFromPayload(payload) {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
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
    const workspace = ensureAgenticWorkspace(dataRoot, result.filePaths[0]);
    return {
      canceled: false,
      workspace: publicAgenticWorkspace(workspace)
    };
  });

  ipcMain.handle('agentic:list-workspaces', async () => {
    return {
      ok: true,
      workspaces: listAgenticWorkspaces(dataRoot).map((workspace) => ({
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

  ipcMain.handle('agentic:git-status', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = getAgenticWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim());
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await getSshGitStatus({ dataRoot, workspace, backend });
    }
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    return await getGitStatus(targetPath);
  });

  ipcMain.handle('agentic:git-diff', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = getAgenticWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim());
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await getSshGitDiff({ dataRoot, workspace, backend, options: p });
    }
    const targetPath = agenticWorkspaceRootFromPayload(p);
    return await getGitDiff(targetPath, p);
  });

  ipcMain.handle('agentic:git-worktrees', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = getAgenticWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim());
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await listSshGitWorktrees({ dataRoot, workspace, backend });
    }
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    return await listGitWorktrees(targetPath);
  });

  ipcMain.handle('agentic:git-action', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await runSshGitAction({ dataRoot, workspace, backend, options: p });
    }
    const targetPath = agenticWorkspaceRootFromPayload(p);
    return await executeGitAction(targetPath, p, { dataRoot, workspaceId });
  });

  ipcMain.handle('agentic:git-init', async (event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    const targetPath = workspace.kind === 'ssh' ? workspace.rootLabel : agenticWorkspaceRootFromPayload(p);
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
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await initSshGitRepository({ dataRoot, workspace, backend });
    }
    return await initGitRepository(targetPath, {
      explicit: true,
      confirmation: 'git init'
    });
  });
}

module.exports = { registerAgenticWorkspaceIpc };
