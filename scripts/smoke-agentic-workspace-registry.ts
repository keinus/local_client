/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ensureAgenticWorkspace,
  getAgenticWorkspace,
  refreshWorkspaceMemoryContext,
  listAgenticWorkspaces,
  publicAgenticWorkspace,
  registryPath
} = require('../src/agentic/workspaceRegistry');
const { ensureSshWorkspace, saveSshWorkspacePolicy } = require('../src/agentic/ssh/sshWorkspaceRegistry');
const {
  ensureWorkspacePolicy,
  loadWorkspacePolicy,
  isPathAllowedByPolicy,
  workspacePolicyHash
} = require('../src/agentic/workspacePolicy');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-workspace-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  const outsideRoot = path.join(tempRoot, 'outside');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.mkdirSync(outsideRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'README.md'), '# Repo\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, '.env'), 'TOKEN=secret\n', 'utf8');
  fs.mkdirSync(path.join(workspaceRoot, 'build'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'build', 'secret.txt'), 'internal denied\n', 'utf8');
  fs.writeFileSync(path.join(outsideRoot, 'secret.txt'), 'outside\n', 'utf8');

  const first = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const second = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  assert(first.id === second.id, 'same folder should restore same workspace id');
  assert(first.root === fs.realpathSync(workspaceRoot), 'central registry should store real workspace root');
  assert(fs.existsSync(registryPath(dataRoot)), 'central workspace registry should exist');

  const workspaceJsonPath = path.join(workspaceRoot, '.agentic', 'workspace.json');
  const policyJsonPath = path.join(workspaceRoot, '.agentic', 'policy.json');
  const gitignorePath = path.join(workspaceRoot, '.agentic', '.gitignore');
  assert(fs.existsSync(workspaceJsonPath), 'workspace.json should be created');
  assert(fs.existsSync(policyJsonPath), 'policy.json should be created');
  assert(fs.existsSync(gitignorePath), '.agentic/.gitignore should be created');
  assert(readJson(workspaceJsonPath).id === first.id, 'workspace.json should store stable id');

  const policy = ensureWorkspacePolicy(workspaceRoot);
  assert(Array.isArray(policy.readRoots) && policy.readRoots.includes('.'), 'default policy should allow root reads');
  assert(policy.writeMode === 'ask', 'default write mode should be ask');
  assert(policy.executeMode === 'ask', 'default execute mode should be ask');
  assert(policy.denyPatterns.length === 0 && policy.secrets.denyPatterns.length === 0, 'new workspaces should have no app-provided deny patterns');
  assert(workspacePolicyHash(policy) === first.policyHash, 'registry should store policy hash');
  assert(isPathAllowedByPolicy(workspaceRoot, 'README.md', policy, 'read'), 'README should be readable');
  assert(isPathAllowedByPolicy(workspaceRoot, '.env', policy, 'read'), 'default policy should permit .env');
  assert(isPathAllowedByPolicy(workspaceRoot, 'build/secret.txt', policy, 'read'), 'default policy should permit build and secret filenames');
  assert(!isPathAllowedByPolicy(workspaceRoot, '..', policy, 'read'), 'root escape should be denied');
  const legacyPolicy = { ...policy, version: 1, denyPatterns: ['.env', '.git', 'node_modules', 'dist', 'build'],
    secrets: { denyPatterns: ['.env', '*.pem', '*.key', '*token*', '*secret*'] } };
  fs.writeFileSync(policyJsonPath, JSON.stringify(legacyPolicy), 'utf8');
  const migrated = loadWorkspacePolicy(workspaceRoot);
  assert(migrated.denyPatterns.length === 0 && migrated.secrets.denyPatterns.length === 0, 'loading old app defaults should remove both deny lists');
  assert(isPathAllowedByPolicy(workspaceRoot, '.env', migrated, 'read'), 'an existing workspace should regain default .env access');
  fs.writeFileSync(policyJsonPath, JSON.stringify({ ...legacyPolicy, denyPatterns: [...legacyPolicy.denyPatterns, 'vendor'] }), 'utf8');
  const extended = loadWorkspacePolicy(workspaceRoot);
  assert(extended.denyPatterns.length === 1 && extended.denyPatterns[0] === 'vendor', 'custom rules appended to old defaults should be preserved');
  fs.writeFileSync(policyJsonPath, JSON.stringify({ ...legacyPolicy, denyPatterns: ['build'] }), 'utf8');
  const custom = ensureWorkspacePolicy(workspaceRoot);
  assert(custom.denyPatterns.length === 1 && custom.denyPatterns[0] === 'build', 'a customized deny list should be preserved');
  assert(custom.secrets.denyPatterns.length === 0, 'an untouched legacy secret list should be cleared');
  assert(readJson(policyJsonPath).version === 2, 'ensuring an existing workspace should save the upgraded policy');

  let symlinkChecked = false;
  const escapeLink = path.join(workspaceRoot, 'escape-link');
  try {
    fs.symlinkSync(outsideRoot, escapeLink, process.platform === 'win32' ? 'junction' : 'dir');
    symlinkChecked = true;
  } catch {
    symlinkChecked = false;
  }
  if (symlinkChecked) {
    assert(!isPathAllowedByPolicy(workspaceRoot, path.join('escape-link', 'secret.txt'), policy, 'read'), 'symlink root escape should be denied');
  }

  let internalSymlinkChecked = false;
  const deniedLink = path.join(workspaceRoot, 'denied-link');
  try {
    fs.symlinkSync(path.join(workspaceRoot, 'build'), deniedLink, process.platform === 'win32' ? 'junction' : 'dir');
    internalSymlinkChecked = true;
  } catch {
    internalSymlinkChecked = false;
  }
  if (internalSymlinkChecked) {
    assert(!isPathAllowedByPolicy(workspaceRoot, path.join('denied-link', 'secret.txt'), custom, 'read'), 'symlink aliases must not bypass canonical deny patterns');
  }

  const copiedRoot = path.join(tempRoot, 'copied-repo');
  fs.mkdirSync(path.join(copiedRoot, '.agentic'), { recursive: true });
  fs.copyFileSync(workspaceJsonPath, path.join(copiedRoot, '.agentic', 'workspace.json'));
  const copied = ensureAgenticWorkspace(dataRoot, copiedRoot);
  assert(copied.id !== first.id, 'copied workspace identity must not collide with an existing workspace root');
  assert(listAgenticWorkspaces(dataRoot).some((row) => row.id === first.id), 'resolving an identity collision must preserve the original workspace');

  const loaded = getAgenticWorkspace(dataRoot, first.id);
  assert(loaded && loaded.id === first.id, 'workspace should be loaded from central registry');
  assert(listAgenticWorkspaces(dataRoot).some((row) => row.id === first.id), 'workspace should appear in list');
  const exposed = publicAgenticWorkspace(loaded);
  assert(exposed.id === first.id, 'public workspace should expose id');
  assert(!Object.prototype.hasOwnProperty.call(exposed, 'root'), 'public workspace should not expose raw root');
  assert(exposed.policy.writeMode === 'ask', 'public workspace should expose policy summary');
  const localContext = { workspaceId: first.id, workspaceRoot: first.root };
  assert(refreshWorkspaceMemoryContext(dataRoot, localContext).policy.denyPatterns.includes('build'), 'memory uses the latest local policy');
  const ssh = ensureSshWorkspace(dataRoot, { targetId: 'test-host', hostFingerprint: 'test-fingerprint', canonicalRoot: '/srv/project' });
  const remoteContext = { kind: 'ssh', workspaceId: ssh.id, workspaceRoot: ssh.canonicalRoot, backend: {} };
  saveSshWorkspacePolicy(dataRoot, ssh.id, { ...ssh.policy, writeMode: 'deny' });
  const fresh = refreshWorkspaceMemoryContext(dataRoot, remoteContext);
  assert(fresh.policy.writeMode === 'deny' && fresh.backend === remoteContext.backend, 'memory uses the latest SSH policy and the active backend');
  require('node:assert/strict').throws(() => refreshWorkspaceMemoryContext(dataRoot, { ...remoteContext, workspaceRoot: '/other' }), /workspace_changed/);
  fs.writeFileSync(policyJsonPath, '{', 'utf8');
  require('node:assert/strict').throws(() => refreshWorkspaceMemoryContext(dataRoot, localContext), /policy_unavailable/, 'a damaged policy must not grant the default background write permission');

  console.log(JSON.stringify({ ok: true, workspaceId: first.id, symlinkChecked, internalSymlinkChecked }));
}

main();
