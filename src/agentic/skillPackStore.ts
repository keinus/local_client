const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { resolveAgenticHome, assertInsideAgenticHome } = require('./privateHome');
const { isLocalSkillPath } = require('./localSkillPath');

const SUPERPOWERS_PACK_ID = 'superpowers';
const SUPERPOWERS_REPO_URL = 'https://github.com/obra/Superpowers.git';
const SUPERPOWERS_BRANCH = 'main';

function skillPacksRoot(dataRoot) {
  const root = assertInsideAgenticHome(dataRoot, path.join(resolveAgenticHome(dataRoot), 'skill-packs'));
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function normalizePackId(value, fallback = '') {
  const text = String(value || '').trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9._-]{0,63}$/.test(text)) return text;
  if (fallback) return fallback;
  throw new Error('invalid_skill_pack_id');
}

function skillPackDir(dataRoot, id) {
  const safeId = normalizePackId(id);
  return assertInsideAgenticHome(dataRoot, path.join(skillPacksRoot(dataRoot), safeId));
}

function readJsonIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readPackManifest(packDir) {
  const readLocal = (relative) => {
    const target = path.join(packDir, relative);
    return isLocalSkillPath(packDir, target) ? readJsonIfExists(target) : null;
  };
  return readLocal(path.join('.codex-plugin', 'plugin.json'))
    || readLocal('plugin.json')
    || {};
}

function packSkillsDir(packDir, manifest: any = {}) {
  const rel = String(manifest.skills || 'skills').trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (!rel || rel.includes('\0') || rel.split('/').some((part) => !part || part === '.' || part === '..')) {
    return path.join(packDir, 'skills');
  }
  const target = path.resolve(packDir, rel);
  const base = path.resolve(packDir);
  const diff = path.relative(base, target);
  if (diff.startsWith('..') || path.isAbsolute(diff)) return path.join(packDir, 'skills');
  return target;
}

function isDirectory(filePath) {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function countSkillFiles(root) {
  if (!isDirectory(root)) return 0;
  const stack = [root];
  let count = 0;
  while (stack.length && count < 1000) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const next = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!new Set(['.git', '.github', 'node_modules']).has(entry.name)) stack.push(next);
      } else if (entry.isFile() && entry.name === 'SKILL.md') {
        count += 1;
      }
    }
  }
  return count;
}

function gitHead(packDir) {
  const gitDir = path.join(packDir, '.git');
  if (!isDirectory(gitDir)) return '';
  const out = runGit(['rev-parse', '--short', 'HEAD'], packDir, { allowFailure: true });
  return out.ok ? out.stdout.trim() : '';
}

function publicPackRecord(dataRoot, id) {
  const safeId = normalizePackId(id);
  const dir = skillPackDir(dataRoot, safeId);
  const manifest = readPackManifest(dir);
  const skillsDir = packSkillsDir(dir, manifest);
  const skillCount = countSkillFiles(skillsDir);
  const repository = manifest.repository && typeof manifest.repository === 'object'
    ? String(manifest.repository.url || manifest.repository.type || '')
    : String(manifest.repository || manifest.homepage || (safeId === SUPERPOWERS_PACK_ID ? SUPERPOWERS_REPO_URL : ''));
  return {
    id: safeId,
    name: String(manifest.name || safeId),
    version: String(manifest.version || ''),
    description: String(manifest.description || ''),
    repository,
    installed: skillCount > 0,
    path: dir,
    skillsDir,
    skillCount,
    bootstrapSkillNames: safeId === SUPERPOWERS_PACK_ID ? ['using-superpowers'] : [],
    commit: gitHead(dir)
  };
}

function listSkillPacks(dataRoot) {
  const root = skillPacksRoot(dataRoot);
  const ids = new Set([SUPERPOWERS_PACK_ID]);
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) ids.add(normalizePackId(entry.name, entry.name));
    }
  } catch {
    // The root was just created and is readable best-effort.
  }
  return [...ids].sort().map((id) => publicPackRecord(dataRoot, id));
}

function listSkillPackSkillRoots(dataRoot) {
  const root = skillPacksRoot(dataRoot);
  const out = [];
  if (!isLocalSkillPath(resolveAgenticHome(dataRoot), root)) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const packId = normalizePackId(entry.name, entry.name);
    const dir = path.join(root, entry.name);
    const skillsDir = packSkillsDir(dir, readPackManifest(dir));
    if (isDirectory(skillsDir) && isLocalSkillPath(dir, skillsDir)) out.push({ packId, root: skillsDir });
  }
  return out.sort((a, b) => a.packId.localeCompare(b.packId));
}

function runGit(args, cwd, options: any = {}) {
  const result = spawnSync('git', args.map(String), {
    cwd,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: Number(options.timeoutMs || 120000)
  });
  const stdout = String(result.stdout || '');
  const stderr = String(result.stderr || '');
  const ok = result.status === 0 && !result.error;
  if (!ok && options.allowFailure !== true) {
    const message = result.error?.message || stderr.trim() || stdout.trim() || 'git_command_failed';
    throw new Error(`skill_pack_git_failed:${message.slice(0, 500)}`);
  }
  return {
    ok,
    status: result.status,
    stdout,
    stderr,
    error: result.error?.message || ''
  };
}

function installSuperpowersSkillPack(dataRoot, options: any = {}) {
  const target = skillPackDir(dataRoot, SUPERPOWERS_PACK_ID);
  const exists = fs.existsSync(target);
  const repoUrl = String(options.repository || options.repoUrl || SUPERPOWERS_REPO_URL).trim() || SUPERPOWERS_REPO_URL;
  const branch = String(options.branch || SUPERPOWERS_BRANCH).trim() || SUPERPOWERS_BRANCH;
  if (exists && !isDirectory(path.join(target, '.git'))) {
    const current = publicPackRecord(dataRoot, SUPERPOWERS_PACK_ID);
    if (current.installed) return { ok: true, updated: false, pack: current, warning: 'skill_pack_not_git_managed' };
    throw new Error('skill_pack_target_exists_without_git');
  }

  if (exists) {
    const shallow = runGit(['rev-parse', '--is-shallow-repository'], target).stdout.trim() === 'true';
    // Restore ancestry before merging, including tips disconnected by an earlier depth-1 fetch.
    const fetchArgs = shallow ? ['fetch', '--unshallow'] : ['fetch'];
    runGit([...fetchArgs, 'origin', branch], target);
    runGit(['checkout', branch], target);
    runGit(['merge', '--ff-only', `origin/${branch}`], target);
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    runGit(['clone', '--depth', '1', '--branch', branch, repoUrl, target], process.cwd());
  }
  const pack = publicPackRecord(dataRoot, SUPERPOWERS_PACK_ID);
  if (!pack.installed) throw new Error('superpowers_skills_not_found');
  return { ok: true, updated: exists, pack };
}

module.exports = {
  SUPERPOWERS_PACK_ID,
  SUPERPOWERS_REPO_URL,
  skillPacksRoot,
  skillPackDir,
  listSkillPacks,
  listSkillPackSkillRoots,
  installSuperpowersSkillPack
};
