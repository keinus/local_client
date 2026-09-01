/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ensureSshWorkspace,
  listSshWorkspaces,
  getSshWorkspace,
  touchSshWorkspace,
  pinSshWorkspace,
  deleteSshWorkspace,
  saveSshWorkspacePolicy
} = require('../src/agentic/ssh/sshWorkspaceRegistry');
const { listAgenticWorkspaces, getAgenticWorkspace, publicAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ssh-registry-'));
  const workspace = ensureSshWorkspace(tempRoot, {
    targetId: 'config:devbox',
    targetLabel: 'devbox',
    hostFingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    canonicalRoot: '/srv/Project',
    displayName: 'Project'
  });
  assert(workspace.kind === 'ssh' && workspace.canonicalRoot === '/srv/Project', 'SSH workspace registration mismatch');
  assert(getSshWorkspace(tempRoot, workspace.id)?.id === workspace.id, 'SSH workspace lookup mismatch');
  assert(listSshWorkspaces(tempRoot).length === 1, 'SSH workspace list mismatch');
  assert(getAgenticWorkspace(tempRoot, workspace.id)?.kind === 'ssh', 'unified workspace lookup should include SSH');
  assert(listAgenticWorkspaces(tempRoot).some((row) => row.id === workspace.id), 'unified workspace list should include SSH');
  const projection = publicAgenticWorkspace(workspace);
  assert(projection.kind === 'ssh' && projection.platform === 'linux' && !('canonicalRoot' in projection), 'public SSH projection should hide canonical transport details');
  saveSshWorkspacePolicy(tempRoot, workspace.id, { readRoots: ['.'], writeMode: 'allow', executeMode: 'ask', denyPatterns: [] });
  assert(getSshWorkspace(tempRoot, workspace.id).policy.writeMode === 'allow', 'central SSH policy save mismatch');
  pinSshWorkspace(tempRoot, workspace.id, true);
  assert(getSshWorkspace(tempRoot, workspace.id).pinned === true, 'SSH workspace pin mismatch');
  assert(publicAgenticWorkspace(getSshWorkspace(tempRoot, workspace.id)).pinned === true, 'public SSH workspace projection should retain pin state');
  const beforeTouch = getSshWorkspace(tempRoot, workspace.id).lastActiveAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  touchSshWorkspace(tempRoot, workspace.id);
  assert(getSshWorkspace(tempRoot, workspace.id).lastActiveAt >= beforeTouch, 'SSH workspace touch mismatch');
  assert(deleteSshWorkspace(tempRoot, workspace.id) === true && !getSshWorkspace(tempRoot, workspace.id), 'SSH workspace delete mismatch');
  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, workspaceId: workspace.id }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
