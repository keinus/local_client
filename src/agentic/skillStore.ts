const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseSkillMetadata } = require('./skillMetadata');
const { resolveAgenticHome, assertInsideAgenticHome } = require('./privateHome');
const { applyPatches } = require('./patchApply');
const { listSkillPackSkillRoots } = require('./skillPackStore');
const { isLocalSkillPath } = require('./localSkillPath');

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const EXCLUDED_DIR_NAMES = new Set(['.git', '.github', '.hub', '.archive', 'node_modules']);
const DEFAULT_ALLOWED_SUBDIRS = ['references', 'templates', 'scripts', 'assets'];

function uniquePaths(rows) {
  return [...new Set(rows.filter(Boolean).map((row) => path.resolve(String(row))))];
}

function normalizeSkillName(value) {
  const name = String(value || '').trim().toLowerCase();
  if (!SKILL_NAME_RE.test(name)) throw new Error('invalid_skill_name');
  if (name.includes('mcp')) throw new Error('mcp_skill_not_allowed');
  return name;
}

function isMcpSkillPath(filePath) {
  return String(filePath || '')
    .split(/[\\/]+/)
    .some((part) => String(part || '').toLowerCase().includes('mcp'));
}

function resourceSkillRootCandidates() {
  const resourcesPath = String((process as any).resourcesPath || '').trim();
  return uniquePaths([
    path.join(__dirname, '..', '..', '..', 'resources', 'skills'),
    path.join(__dirname, '..', '..', 'resources', 'skills'),
    resourcesPath ? path.join(resourcesPath, 'skills') : '',
    resourcesPath ? path.join(resourcesPath, 'resources', 'skills') : '',
    path.join(process.cwd(), 'resources', 'skills'),
    path.join(process.cwd(), 'build', 'resources', 'skills')
  ]);
}

function existingResourceSkillRoots() {
  const found = resourceSkillRootCandidates().filter((root) => {
    try {
      return fs.existsSync(root) && fs.statSync(root).isDirectory();
    } catch {
      return false;
    }
  });
  return found.slice(0, 1);
}

function userSkillsRoot(dataRoot) {
  const root = assertInsideAgenticHome(dataRoot, path.join(resolveAgenticHome(dataRoot), 'skills'));
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function skillUsagePath(dataRoot) {
  return assertInsideAgenticHome(dataRoot, path.join(userSkillsRoot(dataRoot), '.usage.json'));
}

function loadSkillUsage(dataRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(skillUsagePath(dataRoot), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveSkillUsage(dataRoot, usage) {
  const filePath = skillUsagePath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(usage && typeof usage === 'object' ? usage : {}, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function mutateSkillUsage(dataRoot, name, mutator) {
  const safeName = normalizeSkillName(name);
  const usage = loadSkillUsage(dataRoot);
  const current = usage[safeName] && typeof usage[safeName] === 'object' ? usage[safeName] : {};
  const next = mutator({
    name: safeName,
    state: String(current.state || 'active'),
    pinned: current.pinned === true,
    agentCreated: current.agentCreated === true,
    patchCount: Number(current.patchCount || 0),
    lastUsedAt: String(current.lastUsedAt || ''),
    lastPatchedAt: String(current.lastPatchedAt || ''),
    createdAt: String(current.createdAt || new Date().toISOString())
  });
  if (next) usage[safeName] = next;
  else delete usage[safeName];
  saveSkillUsage(dataRoot, usage);
  return usage[safeName] || null;
}

function markSkillUsed(dataRoot, name) {
  if (!dataRoot) return null;
  return mutateSkillUsage(dataRoot, name, (row) => ({
    ...row,
    lastUsedAt: new Date().toISOString()
  }));
}

function bumpSkillPatched(dataRoot, name) {
  return mutateSkillUsage(dataRoot, name, (row) => ({
    ...row,
    patchCount: Number(row.patchCount || 0) + 1,
    lastPatchedAt: new Date().toISOString()
  }));
}

function markSkillAgentCreated(dataRoot, name) {
  return mutateSkillUsage(dataRoot, name, (row) => ({
    ...row,
    agentCreated: true,
    state: row.state || 'active'
  }));
}

function setSkillPinned(dataRoot, name, pinned) {
  return mutateSkillUsage(dataRoot, name, (row) => ({
    ...row,
    pinned: pinned === true
  }));
}

function forgetSkillUsage(dataRoot, name) {
  return mutateSkillUsage(dataRoot, name, () => null);
}

function skillStatePath(dataRoot) {
  return assertInsideAgenticHome(dataRoot, path.join(resolveAgenticHome(dataRoot), 'skills-state.json'));
}

function readSkillState(dataRoot) {
  if (!dataRoot) return { disabledBuiltins: [] };
  const filePath = skillStatePath(dataRoot);
  if (!fs.existsSync(filePath)) return { disabledBuiltins: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const disabledBuiltins = Array.isArray(raw?.disabledBuiltins)
      ? raw.disabledBuiltins.map((name) => String(name || '').trim()).filter(Boolean)
      : [];
    return { disabledBuiltins: [...new Set(disabledBuiltins)].sort() };
  } catch {
    return { disabledBuiltins: [] };
  }
}

function writeSkillState(dataRoot, state) {
  const disabledBuiltins = Array.isArray(state?.disabledBuiltins)
    ? [...new Set(state.disabledBuiltins.map((name) => normalizeSkillName(name)))].sort()
    : [];
  const filePath = skillStatePath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify({ disabledBuiltins }, null, 2), 'utf8');
  return { disabledBuiltins };
}

function readSkillHeader(filePath, root, origin, state, extra: any = {}) {
  const content = fs.readFileSync(filePath, 'utf8');
  const dir = path.dirname(filePath);
  const name = normalizeSkillName(path.basename(dir));
  const titleMatch = content.match(/^#\s+(.+)$/m);
  const metadata = parseSkillMetadata(content);
  const description = typeof metadata.fields.description === 'string' ? metadata.fields.description.trim() : '';
  const tags = metadata.fields.tags || metadata.fields.metadata?.private?.tags;
  const disabledBuiltins = new Set(state?.disabledBuiltins || []);
  const rel = path.relative(root, dir).replaceAll('\\', '/');
  const packId = String(extra.packId || '').trim();
  return {
    id: packId ? `${origin}:${packId}:${name}` : `${origin}:${name}`,
    name,
    title: titleMatch ? String(titleMatch[1]).trim() : name,
    description,
    compatibility: typeof metadata.fields.compatibility === 'string' ? metadata.fields.compatibility.trim() : '',
    tags: Array.isArray(tags) ? tags.filter((tag) => typeof tag === 'string').slice(0, 20) : [],
    metadataWarnings: metadata.warnings,
    contentHash: crypto.createHash('sha256').update(content).digest('hex'),
    origin,
    packId,
    enabled: origin === 'builtin' ? !disabledBuiltins.has(name) : true,
    editable: origin === 'user',
    deletable: origin === 'user',
    hasReferences: hasSupportingFiles(dir),
    usage: state?.usage?.[name] || null,
    path: filePath,
    dir,
    root,
    relativeDir: rel
  };
}

function hasSupportingFiles(dir) {
  return listSkillResources({ dir }, 1).files.length > 0;
}

function listSkillResources(skill, limit = 24) {
  const files = [];
  const stack = [''];
  let visited = 0;
  while (stack.length && visited++ < 100) {
    const rel = stack.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(skill.dir, rel), { withFileTypes: true }); } catch { continue; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || EXCLUDED_DIR_NAMES.has(entry.name) || entry.isSymbolicLink()) continue;
      const child = [rel, entry.name].filter(Boolean).join('/');
      if (entry.isDirectory()) stack.push(child);
      else if (entry.isFile() && child !== 'SKILL.md') {
        // Use the same containment policy as skill_view, including junction protection.
        try { resolveSkillFile(skill, child); } catch { continue; }
        if (files.length >= limit) return { files, truncated: true };
        files.push(child);
      }
    }
  }
  return { files: files.sort(), truncated: stack.length > 0 };
}

function scanSkillRoot(root, origin, state, out, extra: any = {}) {
  if (!root || !fs.existsSync(root)) return;
  // A skill installation may not redirect discovery to another agent's home.
  if (fs.lstatSync(root).isSymbolicLink()) return;
  const stack = [root];
  while (stack.length && out.length < 500) {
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
        if (!EXCLUDED_DIR_NAMES.has(entry.name)) stack.push(next);
        continue;
      }
      if (!entry.isFile() || entry.name !== 'SKILL.md') continue;
      if (isMcpSkillPath(next)) continue;
      try {
        out.push(readSkillHeader(next, root, origin, state, extra));
      } catch {
        // Ignore malformed or unreadable skill files.
      }
    }
  }
}

function listAllSkillRecords(options: any = {}) {
  const state: any = readSkillState(options.dataRoot || '');
  state.usage = options.dataRoot ? loadSkillUsage(options.dataRoot) : {};
  const out = [];
  if (options.workspaceRoot) {
    const root = path.join(options.workspaceRoot, '.agentic', 'skills');
    if (isLocalSkillPath(options.workspaceRoot, root)) scanSkillRoot(root, 'workspace', state, out);
  }
  if (options.dataRoot) {
    const root = userSkillsRoot(options.dataRoot);
    if (isLocalSkillPath(resolveAgenticHome(options.dataRoot), root)) scanSkillRoot(root, 'user', state, out);
    for (const pack of listSkillPackSkillRoots(options.dataRoot)) {
      scanSkillRoot(pack.root, 'pack', state, out, { packId: pack.packId });
    }
  }
  for (const root of existingResourceSkillRoots()) {
    const bundled = path.join(root, 'bundled');
    if (isLocalSkillPath(root, bundled)) scanSkillRoot(bundled, 'builtin', state, out);
  }
  // includeExternal is deliberately ignored, including legacy callers passing true.
  // Only workspace skills, explicitly installed user skills/packs and bundled skills exist here.
  return out;
}

function listSkills(options: any = {}) {
  const includeDisabled = options.includeDisabled === true;
  const seen = new Set();
  const out = [];
  for (const skill of listAllSkillRecords(options)) {
    if (!includeDisabled && !skill.enabled) continue;
    if (seen.has(skill.name)) continue;
    seen.add(skill.name);
    out.push(skill);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function listManageableSkills(dataRoot) {
  return listAllSkillRecords({ dataRoot, includeExternal: false, includeDisabled: true })
    .filter((skill) => ['user', 'builtin', 'pack'].includes(skill.origin))
    .sort((a, b) => `${a.name}:${a.origin}`.localeCompare(`${b.name}:${b.origin}`));
}

function resolveSkillFile(skill, relativePath = '') {
  const rel = String(relativePath || 'SKILL.md').trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (!rel || rel.includes('\0') || rel.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('invalid_skill_relative_path');
  }
  const target = path.resolve(skill.dir, rel);
  const base = path.resolve(skill.dir);
  const diff = path.relative(base, target);
  if (diff === '' || diff.startsWith('..') || path.isAbsolute(diff)) throw new Error('skill_path_escape');
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error('skill_file_not_found');
  const realBase = fs.realpathSync(base);
  const realTarget = fs.realpathSync(target);
  const realDiff = path.relative(realBase, realTarget);
  if (realDiff.startsWith('..') || path.isAbsolute(realDiff)) throw new Error('skill_path_escape');
  return target;
}

function normalizeSupportingFilePath(filePath, allowedSubdirs = DEFAULT_ALLOWED_SUBDIRS) {
  const rel = String(filePath || '').trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (!rel || rel.includes('\0') || rel.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('invalid_skill_relative_path');
  }
  const first = rel.split('/')[0];
  const allowed = new Set((Array.isArray(allowedSubdirs) ? allowedSubdirs : DEFAULT_ALLOWED_SUBDIRS).map(String));
  if (!allowed.has(first)) throw new Error('skill_supporting_file_subdir_not_allowed');
  return rel;
}

function userSkillDir(dataRoot, name) {
  const safeName = normalizeSkillName(name);
  const dir = assertInsideUserSkills(dataRoot, path.join(userSkillsRoot(dataRoot), safeName));
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new Error('skill_not_found');
  return dir;
}

function validateSkillContent(content, options: any = {}) {
  const maxBytes = Number(options.maxSkillBytes || options.max_skill_bytes || 200000);
  const text = String(content || '').replace(/\r\n?/g, '\n');
  const errors = [];
  const warnings = [];
  if (!text.trim()) errors.push('skill_content_required');
  if (Buffer.byteLength(text, 'utf8') > maxBytes) errors.push('skill_content_too_large');
  if (!/^#\s+.+$/m.test(text)) warnings.push('skill_title_heading_missing');
  warnings.push(...parseSkillMetadata(text).warnings);
  const unsafe = [
    [/^allowed-tools\s*:/mi, 'allowed_tools_field_not_allowed'],
    [/\bsudo\b/i, 'sudo_reference'],
    [/\b(private|openai|api)[_-]?(key|token|secret)\b/i, 'secret_reference'],
    [/\brm\s+-rf\b/i, 'recursive_delete_reference'],
    [/\b(curl|wget)\b.*\|\s*(ba)?sh\b/i, 'remote_script_pipe_reference'],
    [/\bmcp\b/i, 'mcp_reference_not_allowed']
  ];
  for (const [pattern, label] of unsafe) {
    if ((pattern as RegExp).test(text)) warnings.push(label);
  }
  const guardMode = String(options.guardMode || options.guard_mode || 'strict');
  if (guardMode === 'strict' && warnings.some((warning) => warning === 'mcp_reference_not_allowed' || warning === 'allowed_tools_field_not_allowed')) {
    errors.push(...warnings.filter((warning) => warning === 'mcp_reference_not_allowed' || warning === 'allowed_tools_field_not_allowed'));
  }
  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)]
  };
}

function readSkillContent(options: any = {}) {
  const skillId = String(options.skillId || '').trim();
  const name = normalizeSkillName(options.name || skillId.split(':').pop());
  const origin = String(options.origin || '').trim();
  const relativePath = String(options.relativePath || '').trim();
  const includeDisabled = options.includeDisabled === true;
  const skills = skillId
    ? listAllSkillRecords(options).filter((skill) => skill.id === skillId)
    : origin
    ? listAllSkillRecords(options).filter((skill) => skill.name === name && skill.origin === origin)
    : listSkills({ ...options, includeDisabled });
  const skill = skills.find((row) => row.name === name);
  if (!skill) throw new Error('skill_not_found');
  if (!includeDisabled && !skill.enabled) throw new Error('skill_disabled');
  const filePath = resolveSkillFile(skill, relativePath);
  return {
    ...skill,
    path: filePath,
    relativePath: relativePath || 'SKILL.md',
    content: fs.readFileSync(filePath, 'utf8')
  };
}

function assertInsideUserSkills(dataRoot, targetPath) {
  const root = userSkillsRoot(dataRoot);
  const resolved = path.resolve(targetPath);
  const rel = path.relative(root, resolved);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return resolved;
  throw new Error('skill_path_escape');
}

function saveUserSkill(dataRoot, input: any = {}) {
  const name = normalizeSkillName(input.name);
  const dir = assertInsideUserSkills(dataRoot, path.join(userSkillsRoot(dataRoot), name));
  const filePath = assertInsideUserSkills(dataRoot, path.join(dir, 'SKILL.md'));
  const exists = fs.existsSync(filePath);
  if (exists && input.overwrite !== true) throw new Error('skill_exists');
  const content = String(input.content || input.body || '').replace(/\r\n?/g, '\n').trimEnd();
  if (!content.trim()) throw new Error('skill_content_required');
  const validation = validateSkillContent(content, input.validation || {});
  if (!validation.ok) throw new Error(`skill_validation_failed:${validation.errors.join(',')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, `${content}\n`, 'utf8');
  if (!exists) markSkillAgentCreated(dataRoot, name);
  return readSkillContent({ dataRoot, name, origin: 'user', includeExternal: false, includeDisabled: true });
}

function copySkillDir(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (EXCLUDED_DIR_NAMES.has(entry.name)) continue;
    const source = path.join(sourceDir, entry.name);
    const target = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      copySkillDir(source, target);
    } else if (entry.isFile()) {
      fs.copyFileSync(source, target);
    }
  }
}

function resolveCodexSkillPath(skill, codexHome) {
  if (skill.origin !== 'builtin' || !process.versions.electron) return skill.path;
  const archivePath = /^(.*?[\\/]app\.asar)[\\/]/i.exec(skill.root)?.[1];
  if (!archivePath) return skill.path;
  const archive = require('original-fs').statSync(archivePath);
  if (!archive.isFile()) return skill.path;

  // Native Codex needs real files. Keep the bundle layout for relative references.
  const snapshot = crypto.createHash('sha256')
    .update(JSON.stringify([skill.root, archive.size, archive.mtimeMs, archive.ino]))
    .digest('hex').slice(0, 20);
  const cacheRoot = path.join(codexHome, 'bundled-skills');
  const targetRoot = path.join(cacheRoot, snapshot);
  const targetPath = path.join(targetRoot, path.relative(skill.root, skill.path));
  if (fs.existsSync(targetPath)) return targetPath;

  fs.mkdirSync(cacheRoot, { recursive: true });
  const staging = fs.mkdtempSync(path.join(cacheRoot, '.staging-'));
  try {
    copySkillDir(skill.root, staging);
    try {
      fs.renameSync(staging, targetRoot);
    } catch (error) {
      // Another app instance may have published the same snapshot.
      if (!fs.existsSync(targetPath)) throw error;
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  return targetPath;
}

function importSkillFolder(dataRoot, input: any = {}) {
  const sourceDir = path.resolve(String(input.sourceDir || input.path || '').trim());
  if (!sourceDir || !fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new Error('skill_source_dir_not_found');
  }
  const sourceSkillFile = path.join(sourceDir, 'SKILL.md');
  if (!fs.existsSync(sourceSkillFile) || !fs.statSync(sourceSkillFile).isFile()) throw new Error('skill_file_required');
  const name = normalizeSkillName(input.name || path.basename(sourceDir));
  const targetDir = assertInsideUserSkills(dataRoot, path.join(userSkillsRoot(dataRoot), name));
  if (fs.existsSync(targetDir)) {
    if (input.overwrite !== true) throw new Error('skill_exists');
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  copySkillDir(sourceDir, targetDir);
  return readSkillContent({ dataRoot, name, origin: 'user', includeExternal: false, includeDisabled: true });
}

function deleteUserSkill(dataRoot, name) {
  const safeName = normalizeSkillName(name);
  const usage = loadSkillUsage(dataRoot)[safeName];
  if (usage?.pinned === true) throw new Error('skill_pinned');
  const targetDir = assertInsideUserSkills(dataRoot, path.join(userSkillsRoot(dataRoot), safeName));
  if (!fs.existsSync(targetDir)) throw new Error('skill_not_found');
  fs.rmSync(targetDir, { recursive: true, force: true });
  forgetSkillUsage(dataRoot, safeName);
  return { ok: true, name: safeName };
}

function writeSkillSupportingFile(dataRoot, input: any = {}) {
  const name = normalizeSkillName(input.name);
  const allowedSubdirs = input.allowedSubdirs || input.allowed_subdirs || DEFAULT_ALLOWED_SUBDIRS;
  const rel = normalizeSupportingFilePath(input.filePath || input.file_path, allowedSubdirs);
  const dir = userSkillDir(dataRoot, name);
  const target = assertInsideUserSkills(dataRoot, path.join(dir, rel));
  const content = String(input.fileContent != null ? input.fileContent : input.file_content || '');
  const validation = validateSkillContent(content || 'x', { maxSkillBytes: input.maxSkillBytes || input.max_skill_bytes || 200000, guardMode: 'off' });
  if (!validation.ok) throw new Error(`skill_file_validation_failed:${validation.errors.join(',')}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
  bumpSkillPatched(dataRoot, name);
  return { ok: true, name, relativePath: rel, bytes: Buffer.byteLength(content, 'utf8') };
}

function removeSkillSupportingFile(dataRoot, input: any = {}) {
  const name = normalizeSkillName(input.name);
  const allowedSubdirs = input.allowedSubdirs || input.allowed_subdirs || DEFAULT_ALLOWED_SUBDIRS;
  const rel = normalizeSupportingFilePath(input.filePath || input.file_path, allowedSubdirs);
  const dir = userSkillDir(dataRoot, name);
  const target = assertInsideUserSkills(dataRoot, path.join(dir, rel));
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error('skill_file_not_found');
  fs.unlinkSync(target);
  bumpSkillPatched(dataRoot, name);
  return { ok: true, name, relativePath: rel };
}

function patchUserSkillFile(dataRoot, input: any = {}) {
  const name = normalizeSkillName(input.name);
  const dir = userSkillDir(dataRoot, name);
  const rel = input.filePath || input.file_path
    ? normalizeSupportingFilePath(input.filePath || input.file_path, input.allowedSubdirs || input.allowed_subdirs || DEFAULT_ALLOWED_SUBDIRS)
    : 'SKILL.md';
  const target = assertInsideUserSkills(dataRoot, path.join(dir, rel));
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error('skill_file_not_found');
  const original = fs.readFileSync(target, 'utf8');
  const patched = applyPatches(original, input);
  if (rel === 'SKILL.md') {
    const validation = validateSkillContent(patched.next, input.validation || {});
    if (!validation.ok) throw new Error(`skill_validation_failed:${validation.errors.join(',')}`);
  }
  fs.writeFileSync(target, patched.next.endsWith('\n') ? patched.next : `${patched.next}\n`, 'utf8');
  bumpSkillPatched(dataRoot, name);
  return { ok: true, name, relativePath: rel, replacements: patched.replacements, strategies: patched.strategies };
}

function editUserSkill(dataRoot, input: any = {}) {
  const name = normalizeSkillName(input.name);
  const content = String(input.content || '').replace(/\r\n?/g, '\n').trimEnd();
  const validation = validateSkillContent(content, input.validation || {});
  if (!validation.ok) throw new Error(`skill_validation_failed:${validation.errors.join(',')}`);
  const dir = userSkillDir(dataRoot, name);
  fs.writeFileSync(assertInsideUserSkills(dataRoot, path.join(dir, 'SKILL.md')), `${content}\n`, 'utf8');
  bumpSkillPatched(dataRoot, name);
  return readSkillContent({ dataRoot, name, origin: 'user', includeExternal: false, includeDisabled: true });
}

function listSkillFiles(dataRoot, name) {
  const dir = userSkillDir(dataRoot, name);
  const out = [];
  const stack = ['.'];
  while (stack.length && out.length < 500) {
    const rel = stack.pop();
    const current = path.join(dir, rel);
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const childRel = path.join(rel === '.' ? '' : rel, entry.name).replaceAll('\\', '/');
      if (entry.isDirectory()) stack.push(childRel);
      else if (entry.isFile()) out.push(childRel);
    }
  }
  return out.sort();
}

function manageSkill(dataRoot, input: any = {}, settings: any = {}) {
  const action = String(input.action || '').trim();
  if (!settings.skillManageEnabled && settings.skillManageEnabled !== undefined) {
    throw new Error('skill_manage_disabled');
  }
  const validationSettings = {
    maxSkillBytes: settings.maxSkillBytes || settings.max_skill_bytes,
    guardMode: settings.guardMode || settings.guard_mode
  };
  if (action === 'create') {
    return saveUserSkill(dataRoot, {
      name: input.name,
      content: input.content,
      overwrite: input.overwrite === true,
      validation: validationSettings
    });
  }
  if (action === 'edit') return editUserSkill(dataRoot, { ...input, validation: validationSettings });
  if (action === 'patch') return patchUserSkillFile(dataRoot, { ...input, validation: validationSettings, allowedSubdirs: settings.allowedSubdirs });
  if (action === 'delete') {
    if (String(input.absorbed_into || '').trim()) normalizeSkillName(input.absorbed_into);
    return deleteUserSkill(dataRoot, input.name);
  }
  if (action === 'write_file') return writeSkillSupportingFile(dataRoot, { ...input, allowedSubdirs: settings.allowedSubdirs, maxSkillBytes: settings.maxSkillBytes });
  if (action === 'remove_file') return removeSkillSupportingFile(dataRoot, { ...input, allowedSubdirs: settings.allowedSubdirs });
  throw new Error('invalid_skill_manage_action');
}

function setBuiltinSkillEnabled(dataRoot, name, enabled) {
  const safeName = normalizeSkillName(name);
  const builtin = listAllSkillRecords({ dataRoot, includeExternal: false, includeDisabled: true })
    .find((skill) => skill.name === safeName && skill.origin === 'builtin');
  if (!builtin) throw new Error('builtin_skill_not_found');
  const state = readSkillState(dataRoot);
  const disabled = new Set(state.disabledBuiltins || []);
  if (enabled) disabled.delete(safeName);
  else disabled.add(safeName);
  writeSkillState(dataRoot, { disabledBuiltins: [...disabled] });
  return readSkillContent({
    dataRoot,
    name: safeName,
    origin: 'builtin',
    includeExternal: false,
    includeDisabled: true
  });
}

module.exports = {
  normalizeSkillName,
  resourceSkillRootCandidates,
  existingResourceSkillRoots,
  userSkillsRoot,
  readSkillState,
  writeSkillState,
  listSkills,
  listAllSkillRecords,
  listManageableSkills,
  readSkillContent,
  resolveCodexSkillPath,
  resolveSkillFile,
  validateSkillContent,
  saveUserSkill,
  importSkillFolder,
  deleteUserSkill,
  setBuiltinSkillEnabled,
  loadSkillUsage,
  markSkillUsed,
  setSkillPinned,
  listSkillFiles,
  listSkillResources,
  writeSkillSupportingFile,
  removeSkillSupportingFile,
  manageSkill
};
