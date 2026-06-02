/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  resolveAgenticHome,
  ensureAgenticHome,
  agenticStateDbPath,
  agenticMemoriesDir,
  agenticProfileMemoryPath,
  agenticUserMemoryPath,
  agenticWorkspaceMemoryPath
} = require('../src/agentic/privateHome');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-home-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const home = resolveAgenticHome(dataRoot);
  assert(home === path.resolve(dataRoot, 'agentic'), 'resolveAgenticHome should use dataRoot/agentic');

  const paths = ensureAgenticHome(dataRoot);
  assert(paths.root === home, 'ensureAgenticHome should return root');
  for (const dir of [
    paths.root,
    paths.memoriesDir,
    paths.workspaceMemoriesDir,
    paths.tracesDir,
    paths.processesDir,
    paths.kanbanDir,
    paths.cronDir,
    paths.skillsDir,
    paths.cacheDir
  ]) {
    assert(fs.existsSync(dir), `expected directory ${dir}`);
    assert(isInside(home, dir), `directory should stay under agentic home: ${dir}`);
  }

  assert(agenticStateDbPath(dataRoot) === path.join(home, 'state.sqlite'), 'state db path mismatch');
  assert(agenticMemoriesDir(dataRoot) === path.join(home, 'memories'), 'memories dir mismatch');
  assert(agenticProfileMemoryPath(dataRoot) === path.join(home, 'memories', 'MEMORY.md'), 'profile memory path mismatch');
  assert(agenticUserMemoryPath(dataRoot) === path.join(home, 'memories', 'USER.md'), 'user memory path mismatch');
  assert(fs.existsSync(agenticProfileMemoryPath(dataRoot)), 'profile memory should be created');
  assert(fs.existsSync(agenticUserMemoryPath(dataRoot)), 'user memory should be created');

  const workspaceMemory = agenticWorkspaceMemoryPath(dataRoot, 'ws_0123456789abcdef');
  assert(workspaceMemory === path.join(home, 'memories', 'workspaces', 'ws_0123456789abcdef', 'MEMORY.md'), 'workspace memory path mismatch');
  assert(!isInside(workspaceRoot, workspaceMemory), 'workspace memory should not live under workspace folder');
  assert(!fs.existsSync(path.join(workspaceRoot, 'state.sqlite')), 'workspace folder should not receive transcript db');

  console.log(JSON.stringify({ ok: true, home }));
}

main();
