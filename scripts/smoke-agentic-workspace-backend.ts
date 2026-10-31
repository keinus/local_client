/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalWorkspaceBackend } = require('../src/agentic/localWorkspaceBackend');
const { isWorkspaceBackend, resolveWorkspaceBackend } = require('../src/agentic/workspaceBackend');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-workspace-backend-'));
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'note.txt'), 'backend sentinel\n', 'utf8');
  const workspaceContext = {
    workspaceId: 'ws_backend_smoke',
    workspaceRoot,
    rootLabel: 'repo',
    policy: { readRoots: ['.'], writeMode: 'allow', executeMode: 'allow', denyPatterns: [] }
  };
  const backend = createLocalWorkspaceBackend(workspaceContext);
  assert(isWorkspaceBackend(backend), 'local backend should satisfy WorkspaceBackend contract');
  await backend.ensureReady();

  const entries = await backend.readdir('src');
  assert(entries.some((entry) => entry.path === 'src/note.txt' && entry.isFile), 'backend readdir should list files');
  assert((await backend.readFile('src/note.txt')).toString('utf8') === 'backend sentinel\n', 'backend read mismatch');
  const write = await backend.writeFileAtomic('src/new.txt', Buffer.from('new backend file\n'), { expectedExists: false });
  assert(write.path === 'src/new.txt', 'backend write path mismatch');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'new.txt'), 'utf8') === 'new backend file\n', 'backend write mismatch');

  const search = await backend.search({ query: 'sentinel', path: 'src', limit: 10 });
  assert(search.results.some((row) => row.path === 'src/note.txt'), 'backend search should find content');
  const singleFileSearch = await backend.search({ query: 'sentinel', path: 'src/note.txt', limit: 10 });
  assert(singleFileSearch.results.some(row => row.path === 'src/note.txt'), 'backend search should accept a file path');
  const executable = process.execPath;
  const executed = await backend.exec({ command: executable, args: ['-e', 'process.stdout.write(process.cwd())'], cwd: 'src' });
  assert(executed.ok === true && path.resolve(executed.stdout) === path.resolve(workspaceRoot, 'src'), 'backend exec cwd mismatch');

  let escaped = false;
  try {
    await backend.readFile('../outside.txt');
  } catch (err) {
    escaped = String(err?.message || err).includes('workspace_path_escape');
  }
  assert(escaped, 'backend should reject workspace escape');

  const autoBackend = resolveWorkspaceBackend({ workspaceContext });
  assert(isWorkspaceBackend(autoBackend) && autoBackend.kind === 'local', 'workspace context should resolve local backend');
  const registry = createAgenticToolRegistry({
    dataRoot: path.join(tempRoot, 'data'),
    workspaceContext: { ...workspaceContext, backend },
    toolsets: ['files']
  });
  assert(registry.workspaceBackend === backend, 'tool registry should retain the supplied workspace backend');
  const read = await registry.execute('read_file', { path: 'src/note.txt' });
  assert(read.content.includes('backend sentinel'), 'existing local file tools should remain operational');

  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, kind: backend.kind, platform: backend.platform }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
