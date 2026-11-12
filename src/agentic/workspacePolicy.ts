const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const POLICY_VERSION = 2;
const LEGACY_DENY_PATTERNS = ['.env', '.git', 'node_modules', 'dist', 'build'];
const LEGACY_SECRET_PATTERNS = ['.env', '*.pem', '*.key', '*token*', '*secret*'];

function workspaceAgenticDir(workspaceRoot) {
  return path.join(path.resolve(String(workspaceRoot || '')), '.agentic');
}

function workspacePolicyPath(workspaceRoot) {
  return path.join(workspaceAgenticDir(workspaceRoot), 'policy.json');
}

function defaultWorkspacePolicy() {
  return {
    version: POLICY_VERSION,
    readRoots: ['.'],
    writeMode: 'ask',
    executeMode: 'ask',
    denyPatterns: [],
    allowSymlinks: false,
    secrets: {
      denyPatterns: []
    }
  };
}

function normalizeMode(value, fallback = 'ask') {
  const mode = String(value || '').trim().toLowerCase();
  return ['ask', 'allow', 'deny'].includes(mode) ? mode : fallback;
}

function normalizeStringArray(value, fallback) {
  const arr = Array.isArray(value) ? value : fallback;
  return arr
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 200);
}

function normalizeDenyPatterns(value, version, legacyDefaults) {
  const patterns = normalizeStringArray(value, []);
  const startsWithLegacyDefaults = version === 1 && legacyDefaults.every((pattern, index) => patterns[index] === pattern);
  return startsWithLegacyDefaults ? patterns.slice(legacyDefaults.length) : patterns;
}

function normalizeWorkspacePolicy(policy) {
  const raw = policy && typeof policy === 'object' ? policy : {};
  const defaults = defaultWorkspacePolicy();
  const version = Number(raw.version) || defaults.version;
  return {
    version: version === 1 ? POLICY_VERSION : version,
    readRoots: normalizeStringArray(raw.readRoots || raw.read_roots, defaults.readRoots),
    writeMode: normalizeMode(raw.writeMode || raw.write_mode, defaults.writeMode),
    executeMode: normalizeMode(raw.executeMode || raw.execute_mode, defaults.executeMode),
    denyPatterns: normalizeDenyPatterns(raw.denyPatterns || raw.deny_patterns, version, LEGACY_DENY_PATTERNS),
    allowSymlinks: raw.allowSymlinks === true || raw.allow_symlinks === true,
    secrets: {
      denyPatterns: normalizeDenyPatterns(raw.secrets?.denyPatterns || raw.secrets?.deny_patterns, version, LEGACY_SECRET_PATTERNS)
    }
  };
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonFile(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function ensureWorkspaceAgenticGitignore(workspaceRoot) {
  const filePath = path.join(workspaceAgenticDir(workspaceRoot), '.gitignore');
  if (fs.existsSync(filePath)) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, ['*', '!workspace.json', '!policy.json', '!.gitignore', ''].join('\n'), 'utf8');
}

function ensureWorkspacePolicy(workspaceRoot) {
  const filePath = workspacePolicyPath(workspaceRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath)) {
    writeJsonFile(filePath, defaultWorkspacePolicy());
  }
  ensureWorkspaceAgenticGitignore(workspaceRoot);
  const policy = normalizeWorkspacePolicy(readJsonFile(filePath));
  writeJsonFile(filePath, policy);
  return policy;
}

function saveWorkspacePolicy(workspaceRoot, policy) {
  const filePath = workspacePolicyPath(workspaceRoot);
  const normalized = normalizeWorkspacePolicy(policy);
  writeJsonFile(filePath, normalized);
  ensureWorkspaceAgenticGitignore(workspaceRoot);
  return normalized;
}

function loadWorkspacePolicy(workspaceRoot) {
  const filePath = workspacePolicyPath(workspaceRoot);
  return normalizeWorkspacePolicy(readJsonFile(filePath));
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function workspacePolicyHash(policy) {
  const normalized = normalizeWorkspacePolicy(policy);
  return `sha256-${crypto.createHash('sha256').update(stableStringify(normalized)).digest('hex').slice(0, 32)}`;
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function nearestExistingPath(targetPath) {
  let current = path.resolve(targetPath);
  while (!fs.existsSync(current)) {
    const next = path.dirname(current);
    if (next === current) return current;
    current = next;
  }
  return current;
}

function realPathForPolicy(targetPath) {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) return fs.realpathSync(resolved);
  const existing = nearestExistingPath(resolved);
  const realExisting = fs.realpathSync(existing);
  const rel = path.relative(existing, resolved);
  return path.resolve(realExisting, rel);
}

function wildcardToRegExp(pattern) {
  const escaped = String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function isDeniedByPattern(relativePath, policy) {
  const normalizedRel = String(relativePath || '').replaceAll('\\', '/');
  const segments = normalizedRel.split('/').filter(Boolean);
  const basename = segments[segments.length - 1] || '';
  const patterns = [...policy.denyPatterns, ...policy.secrets.denyPatterns];
  return patterns.some((pattern) => {
    if (pattern.includes('*')) {
      const re = wildcardToRegExp(pattern);
      return re.test(basename) || re.test(normalizedRel);
    }
    return basename === pattern || segments.includes(pattern) || normalizedRel === pattern || normalizedRel.startsWith(`${pattern}/`);
  });
}

function isUnderAnyPolicyRoot(workspaceRoot, targetPath, roots) {
  const root = path.resolve(workspaceRoot);
  return normalizeStringArray(roots, ['.']).some((entry) => {
    const allowedRoot = path.resolve(root, entry);
    return isInside(allowedRoot, targetPath);
  });
}

function isPathAllowedByPolicy(workspaceRoot, targetPath, policyInput, operation = 'read') {
  const root = path.resolve(String(workspaceRoot || ''));
  const policy = normalizeWorkspacePolicy(policyInput);
  const op = String(operation || 'read').trim().toLowerCase();
  if (!['read', 'write', 'execute'].includes(op)) return false;
  if (op === 'write' && policy.writeMode === 'deny') return false;
  if (op === 'execute' && policy.executeMode === 'deny') return false;

  const target = path.resolve(root, String(targetPath || ''));
  if (!isInside(root, target)) return false;
  if (!isUnderAnyPolicyRoot(root, target, policy.readRoots)) return false;

  const rel = path.relative(root, target);
  if (isDeniedByPattern(rel, policy)) return false;

  try {
    const realRoot = fs.realpathSync(root);
    const realTarget = realPathForPolicy(target);
    const realTargetInsideRoot = isInside(realRoot, realTarget);
    if (!policy.allowSymlinks && !realTargetInsideRoot) return false;
    const canonicalRel = path.relative(realRoot, realTarget);
    if (isDeniedByPattern(canonicalRel, policy)) return false;
  } catch {
    return false;
  }
  return true;
}

module.exports = {
  workspaceAgenticDir,
  workspacePolicyPath,
  defaultWorkspacePolicy,
  normalizeWorkspacePolicy,
  loadWorkspacePolicy,
  ensureWorkspacePolicy,
  saveWorkspacePolicy,
  isPathAllowedByPolicy,
  workspacePolicyHash
};
