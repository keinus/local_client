const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticHome, resolveAgenticHome } = require('../privateHome');
const { defaultWorkspacePolicy, normalizeWorkspacePolicy, workspacePolicyHash } = require('../workspacePolicy');

function sshWorkspaceRegistryPath(dataRoot) {
  return path.join(resolveAgenticHome(dataRoot), 'ssh', 'ssh-workspaces.json');
}

function sshWorkspacePolicyPath(dataRoot, workspaceId) {
  const id = String(workspaceId || '').trim();
  if (!/^ws_[a-f0-9]{12,64}$/i.test(id)) throw new Error('invalid_workspace_id');
  return path.join(resolveAgenticHome(dataRoot), 'workspaces', id, 'policy.json');
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(5).toString('hex')}`;
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

function normalizeCanonicalRoot(value) {
  const root = path.posix.normalize(String(value || '').trim());
  if (!path.posix.isAbsolute(root) || /[\0\r\n]/.test(root)) throw new Error('ssh_workspace_root_invalid');
  return root;
}

function normalizeRecord(input: any = {}) {
  try {
    const id = String(input.id || '').trim();
    if (!/^ws_[a-f0-9]{12,64}$/i.test(id)) return null;
    const targetId = String(input.targetId || input.target_id || '').trim();
    const hostFingerprint = String(input.hostFingerprint || input.host_fingerprint || '').trim();
    if (!targetId || !hostFingerprint) return null;
    const canonicalRoot = normalizeCanonicalRoot(input.canonicalRoot || input.canonical_root);
    const now = new Date().toISOString();
    return {
      id,
      kind: 'ssh',
      targetId,
      targetRef: input.targetRef && typeof input.targetRef === 'object'
        ? JSON.parse(JSON.stringify(input.targetRef))
        : null,
      targetLabel: String(input.targetLabel || input.target_label || targetId).slice(0, 300),
      hostFingerprint,
      canonicalRoot,
      displayName: String(input.displayName || input.display_name || path.posix.basename(canonicalRoot) || canonicalRoot).slice(0, 200),
      rootLabel: String(input.rootLabel || input.root_label || canonicalRoot).slice(0, 1000),
      createdAt: String(input.createdAt || input.created_at || now),
      updatedAt: String(input.updatedAt || input.updated_at || now),
      lastActiveAt: String(input.lastActiveAt || input.last_active_at || input.updatedAt || input.updated_at || now),
      pinned: input.pinned === true
    };
  } catch {
    return null;
  }
}

function readState(dataRoot) {
  ensureAgenticHome(dataRoot);
  const parsed = readJson(sshWorkspaceRegistryPath(dataRoot));
  return {
    version: 1,
    workspaces: Array.isArray(parsed?.workspaces) ? parsed.workspaces.map(normalizeRecord).filter(Boolean) : []
  };
}

function writeState(dataRoot, state) {
  writeJson(sshWorkspaceRegistryPath(dataRoot), { version: 1, workspaces: state.workspaces || [] });
}

function createSshWorkspaceId(input: any = {}) {
  const targetId = String(input.targetId || input.target_id || '').trim();
  const fingerprint = String(input.hostFingerprint || input.host_fingerprint || '').trim();
  const canonicalRoot = normalizeCanonicalRoot(input.canonicalRoot || input.canonical_root);
  if (!targetId || !fingerprint) throw new Error('ssh_workspace_identity_invalid');
  const hash = crypto.createHash('sha256').update(`ssh-v1\0${targetId}\0${fingerprint}\0${canonicalRoot}`).digest('hex').slice(0, 24);
  return `ws_${hash}`;
}

function loadSshWorkspacePolicy(dataRoot, workspaceId) {
  return normalizeWorkspacePolicy(readJson(sshWorkspacePolicyPath(dataRoot, workspaceId)) || defaultWorkspacePolicy());
}

function saveSshWorkspacePolicy(dataRoot, workspaceId, policy) {
  const normalized = normalizeWorkspacePolicy(policy);
  writeJson(sshWorkspacePolicyPath(dataRoot, workspaceId), normalized);
  return normalized;
}

function attachPolicy(dataRoot, record) {
  if (!record) return null;
  const policy = loadSshWorkspacePolicy(dataRoot, record.id);
  return { ...record, policy, policyHash: workspacePolicyHash(policy), platform: 'linux' };
}

function ensureSshWorkspace(dataRoot, input: any = {}) {
  const canonicalRoot = normalizeCanonicalRoot(input.canonicalRoot || input.canonical_root);
  const id = createSshWorkspaceId({ ...input, canonicalRoot });
  const state = readState(dataRoot);
  const previous = state.workspaces.find((workspace) => workspace.id === id);
  const now = new Date().toISOString();
  const record = normalizeRecord({
    ...input,
    id,
    canonicalRoot,
    createdAt: previous?.createdAt || now,
    updatedAt: now,
    lastActiveAt: now,
    pinned: previous?.pinned === true || input.pinned === true
  });
  if (!record) throw new Error('ssh_workspace_record_invalid');
  state.workspaces = state.workspaces.filter((workspace) => workspace.id !== id);
  state.workspaces.push(record);
  writeState(dataRoot, state);
  if (!fs.existsSync(sshWorkspacePolicyPath(dataRoot, id))) saveSshWorkspacePolicy(dataRoot, id, input.policy || defaultWorkspacePolicy());
  return attachPolicy(dataRoot, record);
}

function listSshWorkspaces(dataRoot) {
  return readState(dataRoot).workspaces
    .map((record) => attachPolicy(dataRoot, record))
    .sort((left, right) => Number(right.pinned) - Number(left.pinned) || String(right.lastActiveAt).localeCompare(String(left.lastActiveAt)));
}

function getSshWorkspace(dataRoot, workspaceId) {
  const id = String(workspaceId || '').trim();
  const record = readState(dataRoot).workspaces.find((workspace) => workspace.id === id);
  return attachPolicy(dataRoot, record);
}

function touchSshWorkspace(dataRoot, workspaceId) {
  const id = String(workspaceId || '').trim();
  const state = readState(dataRoot);
  const record = state.workspaces.find((workspace) => workspace.id === id);
  if (!record) throw new Error('workspace_unknown');
  const now = new Date().toISOString();
  record.updatedAt = now;
  record.lastActiveAt = now;
  writeState(dataRoot, state);
  return attachPolicy(dataRoot, record);
}

function pinSshWorkspace(dataRoot, workspaceId, pinned) {
  const id = String(workspaceId || '').trim();
  const state = readState(dataRoot);
  const record = state.workspaces.find((workspace) => workspace.id === id);
  if (!record) throw new Error('workspace_unknown');
  record.pinned = pinned === true;
  record.updatedAt = new Date().toISOString();
  writeState(dataRoot, state);
  return attachPolicy(dataRoot, record);
}

function deleteSshWorkspace(dataRoot, workspaceId) {
  const id = String(workspaceId || '').trim();
  const state = readState(dataRoot);
  const previousLength = state.workspaces.length;
  state.workspaces = state.workspaces.filter((workspace) => workspace.id !== id);
  if (state.workspaces.length === previousLength) return false;
  writeState(dataRoot, state);
  return true;
}

module.exports = {
  sshWorkspaceRegistryPath,
  sshWorkspacePolicyPath,
  normalizeCanonicalRoot,
  createSshWorkspaceId,
  ensureSshWorkspace,
  listSshWorkspaces,
  getSshWorkspace,
  touchSshWorkspace,
  pinSshWorkspace,
  deleteSshWorkspace,
  loadSshWorkspacePolicy,
  saveSshWorkspacePolicy
};
