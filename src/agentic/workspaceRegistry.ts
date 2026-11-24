const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticHome, resolveAgenticHome } = require('./privateHome');
const {
  workspaceAgenticDir,
  ensureWorkspacePolicy,
  loadWorkspacePolicy,
  normalizeWorkspacePolicy,
  workspacePolicyPath,
  workspacePolicyHash
} = require('./workspacePolicy');
const { upsertAgenticWorkspaceInSessionDb } = require('./sessionDb');
const {
  listSshWorkspaces,
  getSshWorkspace,
  sshWorkspacePolicyPath,
  touchSshWorkspace
} = require('./ssh/sshWorkspaceRegistry');

const WORKSPACE_ID_PREFIX = 'ws_';

function registryPath(dataRoot) {
  return path.join(resolveAgenticHome(dataRoot), 'workspaces.json');
}

function normalizeWorkspaceRoot(workspaceRoot) {
  const root = path.resolve(String(workspaceRoot || '').trim());
  if (!root) throw new Error('workspace_required');
  let stat;
  try {
    stat = fs.statSync(root);
  } catch {
    throw new Error('workspace_not_found');
  }
  if (!stat.isDirectory()) throw new Error('workspace_not_directory');
  return fs.realpathSync(root);
}

function createWorkspaceId(workspaceRoot) {
  const root = normalizeWorkspaceRoot(workspaceRoot);
  const hash = crypto.createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 20);
  return `${WORKSPACE_ID_PREFIX}${hash}`;
}

function isValidWorkspaceId(id) {
  return /^ws_[a-f0-9]{12,64}$/i.test(String(id || '').trim());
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
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function normalizeRegistryState(raw) {
  const parsed = raw && typeof raw === 'object' ? raw : {};
  return {
    version: 1,
    workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : []
  };
}

function readRegistry(dataRoot) {
  ensureAgenticHome(dataRoot);
  return normalizeRegistryState(readJson(registryPath(dataRoot)));
}

function writeRegistry(dataRoot, state) {
  ensureAgenticHome(dataRoot);
  writeJson(registryPath(dataRoot), normalizeRegistryState(state));
}

function workspaceIdentityPath(workspaceRoot) {
  return path.join(workspaceAgenticDir(workspaceRoot), 'workspace.json');
}

function ensureWorkspaceGitignore(workspaceRoot) {
  const filePath = path.join(workspaceAgenticDir(workspaceRoot), '.gitignore');
  if (fs.existsSync(filePath)) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, ['*', '!workspace.json', '!policy.json', '!.gitignore', ''].join('\n'), 'utf8');
}

function ensureWorkspaceIdentity(workspaceRoot) {
  const root = normalizeWorkspaceRoot(workspaceRoot);
  const filePath = workspaceIdentityPath(root);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = readJson(filePath);
  const now = new Date().toISOString();
  const id = isValidWorkspaceId(existing?.id) ? String(existing.id).trim() : createWorkspaceId(root);
  const identity = {
    version: 1,
    id,
    displayName: String(existing?.displayName || existing?.name || path.basename(root) || root).slice(0, 200),
    createdAt: String(existing?.createdAt || existing?.created_at || now),
    updatedAt: now
  };
  writeJson(filePath, identity);
  ensureWorkspaceGitignore(root);
  return identity;
}

function normalizeWorkspaceRecord(record) {
  const raw = record && typeof record === 'object' ? record : {};
  return {
    id: String(raw.id || '').trim(),
    displayName: String(raw.displayName || raw.display_name || '').trim(),
    root: String(raw.root || '').trim(),
    rootLabel: String(raw.rootLabel || raw.root_label || raw.root || '').trim(),
    policyHash: String(raw.policyHash || raw.policy_hash || '').trim(),
    createdAt: String(raw.createdAt || raw.created_at || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.updated_at || new Date().toISOString()),
    lastActiveAt: String(raw.lastActiveAt || raw.last_active_at || raw.updatedAt || raw.updated_at || new Date().toISOString())
  };
}

function attachPolicy(record) {
  const normalized = normalizeWorkspaceRecord(record);
  if (!normalized.id || !normalized.root) return null;
  const policy = loadWorkspacePolicy(normalized.root);
  return {
    ...normalized,
    policy,
    policyHash: workspacePolicyHash(policy)
  };
}

function ensureAgenticWorkspace(dataRoot, workspaceRoot) {
  ensureAgenticHome(dataRoot);
  const root = normalizeWorkspaceRoot(workspaceRoot);
  let identity = ensureWorkspaceIdentity(root);
  const policy = ensureWorkspacePolicy(root);
  const policyHash = workspacePolicyHash(policy);
  const state = readRegistry(dataRoot);
  const now = new Date().toISOString();
  const idCollision = state.workspaces
    .map(normalizeWorkspaceRecord)
    .find((row) => {
      if (row.id !== identity.id || !row.root) return false;
      let registeredRoot = path.resolve(row.root);
      try {
        registeredRoot = fs.realpathSync(registeredRoot);
      } catch {
        // Preserve stale registry roots for collision detection without requiring them to exist.
      }
      return registeredRoot !== root;
    });
  if (idCollision) {
    identity = {
      ...identity,
      id: createWorkspaceId(root),
      createdAt: now,
      updatedAt: now
    };
    writeJson(workspaceIdentityPath(root), identity);
  }
  const previous = state.workspaces
    .map(normalizeWorkspaceRecord)
    .find((row) => row.id === identity.id);
  const record = {
    id: identity.id,
    displayName: identity.displayName || path.basename(root) || root,
    root,
    rootLabel: root,
    policyHash,
    createdAt: previous?.createdAt || identity.createdAt || now,
    updatedAt: now,
    lastActiveAt: now
  };
  const next = state.workspaces
    .map(normalizeWorkspaceRecord)
    .filter((row) => row.id && row.id !== record.id);
  next.push(record);
  writeRegistry(dataRoot, { ...state, workspaces: next });
  try {
    upsertAgenticWorkspaceInSessionDb(dataRoot, record);
  } catch {
    // JSON registry remains the compatibility source if SQLite is unavailable.
  }
  return {
    ...record,
    policy
  };
}

function listAgenticWorkspaces(dataRoot) {
  const state = readRegistry(dataRoot);
  const local = state.workspaces
    .map(attachPolicy)
    .filter(Boolean);
  return [...local, ...listSshWorkspaces(dataRoot)]
    .sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true)
      || String(b.lastActiveAt || '').localeCompare(String(a.lastActiveAt || '')));
}

function getAgenticWorkspace(dataRoot, workspaceId) {
  const id = String(workspaceId || '').trim();
  if (!id) return null;
  const state = readRegistry(dataRoot);
  const record = state.workspaces
    .map(normalizeWorkspaceRecord)
    .find((row) => row.id === id);
  return record ? attachPolicy(record) : getSshWorkspace(dataRoot, id);
}

function refreshWorkspaceMemoryContext(dataRoot, context) {
  const workspace = getAgenticWorkspace(dataRoot, context.workspaceId);
  if (!workspace || (workspace.canonicalRoot || workspace.root) !== context.workspaceRoot
    || (workspace.kind || 'local') !== (context.kind || 'local')) throw new Error('workspace_changed');
  // Registry lookups fall back to defaults for display. An unattended write needs the actual policy.
  const policyFile = workspace.kind === 'ssh' ? sshWorkspacePolicyPath(dataRoot, workspace.id) : workspacePolicyPath(workspace.root);
  const raw = readJson(policyFile);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('workspace_policy_unavailable');
  const policy = normalizeWorkspacePolicy(raw);
  return { ...context, policy, policyHash: workspacePolicyHash(policy), requireWorkspacePolicyFile: true };
}

function touchAgenticWorkspace(dataRoot, workspaceId) {
  const id = String(workspaceId || '').trim();
  if (!id) throw new Error('workspace_required');
  const state = readRegistry(dataRoot);
  const now = new Date().toISOString();
  let touched = false;
  const workspaces = state.workspaces.map((row) => {
    const record = normalizeWorkspaceRecord(row);
    if (record.id !== id) return record;
    touched = true;
    return {
      ...record,
      updatedAt: now,
      lastActiveAt: now
    };
  });
  if (!touched) return touchSshWorkspace(dataRoot, id);
  writeRegistry(dataRoot, { ...state, workspaces });
}

function agenticWorkspaceStorageRoot(dataRoot, workspace) {
  if (!workspace || typeof workspace !== 'object') throw new Error('workspace_unknown');
  if (workspace.kind !== 'ssh') return String(workspace.root || '').trim();
  const id = String(workspace.id || '').trim();
  if (!isValidWorkspaceId(id)) throw new Error('invalid_workspace_id');
  const storageRoot = path.join(resolveAgenticHome(dataRoot), 'workspaces', id, 'runtime');
  fs.mkdirSync(storageRoot, { recursive: true });
  return storageRoot;
}

function publicAgenticWorkspace(record) {
  const workspace = record && typeof record === 'object' ? record : {};
  const policy = workspace.policy && typeof workspace.policy === 'object' ? workspace.policy : {};
  return {
    id: String(workspace.id || '').trim(),
    kind: workspace.kind === 'ssh' ? 'ssh' : 'local',
    displayName: String(workspace.displayName || workspace.display_name || '').trim(),
    rootLabel: String(workspace.rootLabel || workspace.root_label || workspace.displayName || '').trim(),
    targetLabel: workspace.kind === 'ssh' ? String(workspace.targetLabel || workspace.target_label || '').trim() : '',
    platform: workspace.kind === 'ssh' ? 'linux' : process.platform,
    pinned: workspace.kind === 'ssh' && workspace.pinned === true,
    policyHash: String(workspace.policyHash || workspace.policy_hash || '').trim(),
    policy: {
      readRoots: Array.isArray(policy.readRoots) ? policy.readRoots : [],
      writeMode: String(policy.writeMode || 'ask'),
      executeMode: String(policy.executeMode || 'ask'),
      denyPatterns: Array.isArray(policy.denyPatterns) ? policy.denyPatterns : [],
      allowSymlinks: policy.allowSymlinks === true
    },
    lastActiveAt: String(workspace.lastActiveAt || workspace.last_active_at || '')
  };
}

module.exports = {
  registryPath,
  workspaceIdentityPath,
  createWorkspaceId,
  ensureAgenticWorkspace,
  listAgenticWorkspaces,
  getAgenticWorkspace,
  refreshWorkspaceMemoryContext,
  touchAgenticWorkspace,
  agenticWorkspaceStorageRoot,
  publicAgenticWorkspace
};
