const fs = require('node:fs');
const path = require('node:path');

function resolveAgenticHome(dataRoot) {
  const root = String(dataRoot || '').trim();
  if (!root) throw new Error('data_root_required');
  return path.resolve(root, 'agentic');
}

function assertInsideAgenticHome(dataRoot, targetPath) {
  const home = resolveAgenticHome(dataRoot);
  const resolved = path.resolve(String(targetPath || ''));
  const rel = path.relative(home, resolved);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return resolved;
  throw new Error('agentic_home_path_escape');
}

function agenticStateDbPath(dataRoot) {
  return assertInsideAgenticHome(dataRoot, path.join(resolveAgenticHome(dataRoot), 'state.sqlite'));
}

function agenticMemoriesDir(dataRoot) {
  return assertInsideAgenticHome(dataRoot, path.join(resolveAgenticHome(dataRoot), 'memories'));
}

function agenticProfileMemoryPath(dataRoot) {
  return assertInsideAgenticHome(dataRoot, path.join(agenticMemoriesDir(dataRoot), 'MEMORY.md'));
}

function agenticUserMemoryPath(dataRoot) {
  return assertInsideAgenticHome(dataRoot, path.join(agenticMemoriesDir(dataRoot), 'USER.md'));
}

function normalizeWorkspaceId(workspaceId) {
  const id = String(workspaceId || '').trim();
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(id)) throw new Error('invalid_workspace_id');
  return id;
}

function agenticWorkspaceMemoryPath(dataRoot, workspaceId) {
  const id = normalizeWorkspaceId(workspaceId);
  return assertInsideAgenticHome(dataRoot, path.join(agenticMemoriesDir(dataRoot), 'workspaces', id, 'MEMORY.md'));
}

function ensureFile(filePath, initialContent) {
  if (fs.existsSync(filePath)) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, initialContent, 'utf8');
}

function ensureAgenticHome(dataRoot) {
  const root = resolveAgenticHome(dataRoot);
  const paths = {
    root,
    stateDbPath: agenticStateDbPath(dataRoot),
    memoriesDir: agenticMemoriesDir(dataRoot),
    profileMemoryPath: agenticProfileMemoryPath(dataRoot),
    userMemoryPath: agenticUserMemoryPath(dataRoot),
    workspaceMemoriesDir: assertInsideAgenticHome(dataRoot, path.join(root, 'memories', 'workspaces')),
    tracesDir: assertInsideAgenticHome(dataRoot, path.join(root, 'traces')),
    approvalsPath: assertInsideAgenticHome(dataRoot, path.join(root, 'approvals.json')),
    processesDir: assertInsideAgenticHome(dataRoot, path.join(root, 'processes')),
    toolResultsDir: assertInsideAgenticHome(dataRoot, path.join(root, 'tool-results')),
    kanbanDir: assertInsideAgenticHome(dataRoot, path.join(root, 'kanban')),
    cronDir: assertInsideAgenticHome(dataRoot, path.join(root, 'cron')),
    skillsDir: assertInsideAgenticHome(dataRoot, path.join(root, 'skills')),
    skillsStatePath: assertInsideAgenticHome(dataRoot, path.join(root, 'skills-state.json')),
    cacheDir: assertInsideAgenticHome(dataRoot, path.join(root, 'cache'))
  };
  for (const dir of [
    paths.root,
    paths.memoriesDir,
    paths.workspaceMemoriesDir,
    paths.tracesDir,
    paths.processesDir,
    paths.toolResultsDir,
    paths.kanbanDir,
    paths.cronDir,
    paths.skillsDir,
    paths.cacheDir
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  ensureFile(paths.profileMemoryPath, '# Profile Memory\n\n');
  ensureFile(paths.userMemoryPath, '# User Memory\n\n');
  if (!fs.existsSync(paths.approvalsPath)) {
    fs.writeFileSync(paths.approvalsPath, JSON.stringify({ approvals: [] }, null, 2), 'utf8');
  }
  return paths;
}

module.exports = {
  resolveAgenticHome,
  assertInsideAgenticHome,
  ensureAgenticHome,
  agenticStateDbPath,
  agenticMemoriesDir,
  agenticProfileMemoryPath,
  agenticUserMemoryPath,
  agenticWorkspaceMemoryPath
};
