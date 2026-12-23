/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { openAgenticWorkspaceHistory, saveWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');

const posix = path.posix;
const DIR = 0o040755;
const FILE = 0o100644;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function missing() {
  const err: any = new Error('No such file');
  err.code = 2;
  return err;
}

function fakeRemote(options: any = {}) {
  const nodes = new Map<string, any>([
    ['/', { type: 'dir', mode: DIR }],
    ['/srv', { type: 'dir', mode: DIR }],
    ['/srv/project', { type: 'dir', mode: DIR }],
    ['/srv/project/AGENTS.md', { type: 'file', mode: FILE, content: Buffer.from('Use remote Linux tools only.\n') }],
    ['/srv/project/src', { type: 'dir', mode: DIR }],
    ['/srv/project/src/note.txt', { type: 'file', mode: FILE, content: Buffer.from('remote backend sentinel\n') }]
  ]);
  const attrs = (node) => ({ mode: node.mode, size: node.content?.length || 0, uid: node.uid ?? 1000, gid: node.gid ?? 1000, mtime: 1 });
  const sftp: any = {
    realpath(file, callback) {
      const normalized = posix.normalize(file);
      nodes.has(normalized) ? callback(null, normalized) : callback(missing());
    },
    stat(file, callback) {
      const node = nodes.get(posix.normalize(file));
      node ? callback(null, attrs(node)) : callback(missing());
    },
    lstat(file, callback) {
      this.stat(file, callback);
    },
    readdir(directory, callback) {
      const root = posix.normalize(directory);
      const rows = [];
      for (const [file, node] of nodes) {
        if (posix.dirname(file) !== root || file === root) continue;
        rows.push({ filename: posix.basename(file), attrs: attrs(node) });
      }
      callback(null, rows);
    },
    readFile(file, callback) {
      const node = nodes.get(posix.normalize(file));
      node?.type === 'file' ? callback(null, Buffer.from(node.content)) : callback(missing());
    },
    open(file, flags, callback) {
      const node = nodes.get(file);
      if (flags !== 'r' || node?.type !== 'file') return callback(missing());
      callback(null, Buffer.from(file));
    },
    read(handle, output, offset, length, position, callback) {
      const data = nodes.get(handle.toString()).content;
      callback(null, position >= data.length ? 0 : data.copy(output, offset, position, position + length));
    },
    close(_handle, callback) { callback(null); },
    chmod(file, mode, callback) {
      nodes.get(file).mode = 0o100000 | mode;
      callback(null);
    },
    chown(file, uid, gid, callback) {
      Object.assign(nodes.get(file), { uid, gid });
      callback(null);
    },
    writeFile(file, content, options, callback) {
      const target = posix.normalize(file);
      if (options.flag === 'wx' && nodes.has(target)) return callback(Object.assign(new Error('File exists'), { code: 4 }));
      nodes.set(target, { type: 'file', mode: 0o100000 | (options.mode ?? 0o644), content: Buffer.from(content) });
      callback(null);
    },
    mkdir(directory, options, callback) {
      nodes.set(posix.normalize(directory), { type: 'dir', mode: DIR });
      callback(null);
    },
    rename(from, to, callback) {
      const node = nodes.get(posix.normalize(from));
      if (!node) return callback(missing());
      nodes.set(posix.normalize(to), node);
      nodes.delete(posix.normalize(from));
      callback(null);
    },
    unlink(file, callback) {
      nodes.delete(posix.normalize(file)) ? callback(null) : callback(missing());
    }
  };
  const session = {
    ensureConnected: async () => undefined,
    withSftp: async (operation) => await operation(sftp, { exec: input => options.metadataExec?.(input, nodes) }),
    exec: async (input) => {
      if (input.command.includes('command -v rg')) {
        options.onSearch?.(input);
        if (options.rgMissing) {
          // A failed shell lookup exits 1 unless the command explicitly maps it
          // to a different status from ripgrep's successful no-match exit.
          const status = input.command.match(/exit\s+(\d+)/);
          return { ok: false, exitCode: status ? Number(status[1]) : 1, stdout: '', stderr: '' };
        }
        if (options.rgResult) return options.rgResult;
        if (input.command.includes('--files')) {
          return { ok: true, exitCode: 0, stdout: 'AGENTS.md\nsrc/note.txt\n', stderr: '' };
        }
        return { ok: true, exitCode: 0, stdout: 'src/note.txt:1:1:remote backend sentinel\n', stderr: '' };
      }
      if (input.command.includes("git '\"'\"'rev-parse'\"'\"' '\"'\"'--show-toplevel'\"'\"'")) {
        return { ok: true, exitCode: 0, stdout: '/srv/project\n', stderr: '' };
      }
      if (input.command.includes("git '\"'\"'branch'\"'\"' '\"'\"'--show-current'\"'\"'")) {
        return { ok: true, exitCode: 0, stdout: 'main\n', stderr: '' };
      }
      if (input.command.includes("git '\"'\"'status'\"'\"'")) {
        return { ok: true, exitCode: 0, stdout: '## main\0 M src/note.txt\0 M src/한글 파일.txt\0', stderr: '' };
      }
      return { ok: true, exitCode: 0, stdout: input.command, stderr: '' };
    }
  };
  return { nodes, session, sftp };
}

async function main() {
  const remote = fakeRemote();
  const backend = createSshWorkspaceBackend({
    workspaceId: 'ws_ssh_backend',
    canonicalRoot: '/srv/project',
    rootLabel: 'project',
    session: remote.session,
    policy: { readRoots: ['.'], writeMode: 'allow', executeMode: 'allow', denyPatterns: [] }
  });
  await backend.ensureReady();
  const entries = await backend.readdir('src');
  assert(entries.some((entry) => entry.path === 'src/note.txt' && entry.isFile), 'SSH backend readdir mismatch');
  assert((await backend.readFile('src/note.txt')).toString('utf8').includes('remote backend sentinel'), 'SSH backend read mismatch');
  await backend.writeFileAtomic('src/new.txt', Buffer.from('remote write\n'), { expectedExists: false });
  assert(remote.nodes.get('/srv/project/src/new.txt')?.content.toString('utf8') === 'remote write\n', 'SSH atomic write mismatch');
  await backend.writeFileAtomic('missing/subdir/file.txt', 'nested write', { expectedExists: false });
  assert(remote.nodes.get('/srv/project/missing/subdir/file.txt')?.content.toString() === 'nested write', 'SSH writes should create missing parents');
  const originalWriteFile = remote.sftp.writeFile;
  remote.sftp.writeFile = (_file, _content, _options, callback) => {
    callback(Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }));
  };
  let ambiguous = false;
  try {
    await backend.writeFileAtomic('src/ambiguous.txt', Buffer.from('unknown outcome'), { expectedExists: false });
  } catch (err) {
    ambiguous = String(err?.code || err?.message || err) === 'remote_operation_ambiguous';
  }
  assert(ambiguous, 'disconnect after remote write begins should be reported as ambiguous');
  remote.sftp.writeFile = originalWriteFile;
  const writes = await Promise.allSettled([
    backend.writeFileAtomic('src/race.txt', 'first', { expectedExists: false }),
    backend.writeFileAtomic('src/race.txt', 'second', { expectedExists: false })
  ]);
  assert(writes.filter((row) => row.status === 'fulfilled').length === 1, 'only one conditional creation may succeed');
  const canceled = new AbortController();
  remote.sftp.writeFile = (file, content, options, callback) => originalWriteFile(file, content, options, (error) => {
    canceled.abort();
    callback(error);
  });
  await require('node:assert/strict').rejects(backend.writeFileAtomic('src/canceled.txt', 'canceled', { signal: canceled.signal }), { name: 'AbortError' });
  assert(!remote.nodes.has('/srv/project/src/canceled.txt'), 'cancel must prevent publishing the temporary file');
  remote.sftp.writeFile = originalWriteFile;
  const search = await backend.search({ query: 'sentinel', path: '.', limit: 10 });
  assert(search.results[0]?.path === 'src/note.txt', 'SSH remote rg result mismatch');
  const withoutShell = await backend.search({ query: 'sentinel', path: '.', limit: 10, sftpOnly: true });
  assert(withoutShell.results[0]?.path === 'src/note.txt', 'SSH SFTP-only search mismatch');
  const singleFileSearch = await backend.search({ query: 'sentinel', path: 'src/note.txt', limit: 10 });
  assert(singleFileSearch.results[0]?.path === 'src/note.txt', 'SSH search should accept a file path without nesting the file name');
  const executed = await backend.exec({ command: 'pwd', cwd: 'src' });
  assert(executed.stdout.includes("cd -- '/srv/project/src'") && executed.stdout.includes("/bin/sh -lc 'pwd'"), 'SSH exec root wrapper mismatch');

  let escaped = false;
  try {
    await backend.readFile('../etc/passwd');
  } catch (err) {
    escaped = String(err?.message || err).includes('workspace_path_escape');
  }
  assert(escaped, 'SSH backend should reject path escape');

  const sshWorkspace = { id: backend.workspaceId, kind: 'ssh', root: backend.root };
  const previousRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ssh-history-'));
  try {
    saveWorkspaceAgenticRun(previousRoot, { workspaceId: sshWorkspace.id, threadId: 'shared-thread',
      runId: 'older', prompt: 'Legacy SSH history', status: 'completed', completedAt: '2025-01-01T00:00:00Z' });
    const history = await openAgenticWorkspaceHistory(sshWorkspace, backend, previousRoot);
    await history.save({ runId: 'recent', threadId: 'shared-thread', prompt: 'SSH history', status: 'running' });
    await history.save({ runId: 'recent', status: 'completed', finalText: 'Workspace answer' });
    const records = [...remote.nodes].filter(([name]) => /^\/srv\/project\/\.agentic\/history\/runs\/.+\.json$/.test(name));
    assert(records.length === 2,
      'both the imported record and the new record must live on the SSH workspace');
    assert(records.every(([, record]) => (record.mode & 0o777) === 0o600), 'SSH history records must be private');
    const reopened = await openAgenticWorkspaceHistory({ ...sshWorkspace, id: 'ws_other_install' }, backend);
    const index = remote.nodes.get('/srv/project/.agentic/history/history-index.json');
    assert(index && (index.mode & 0o777) === 0o600, 'SSH history index should be private');
    const originalRead = reopened.files.readJson;
    let recordReads = 0;
    reopened.files.readJson = async (name, required) => {
      if (name.startsWith('runs/')) recordReads++;
      return originalRead(name, required);
    };
    const preview = await reopened.list({ recentConversations: true, limit: 5 });
    assert(preview.runs[0]?.runId === 'recent' && preview.runs[0].status === 'completed' && !recordReads,
      'SSH previews must reuse the saved index without downloading run files');
    const run = await reopened.get('recent', { threadId: 'shared-thread' });
    assert(run?.finalText === 'Workspace answer' && run?.workspaceId === 'ws_other_install', 'fresh profile must reopen remote history');
    assert((await reopened.get('recent', { threadId: 'different-thread' })) === null, 'run detail must be scoped to its thread');
    const page = await reopened.list({ threadId: 'shared-thread', limit: 1 });
    assert(page.runs[0]?.runId === 'recent' && page.hasMore, 'SSH history must sort and paginate on the selected thread');
    assert((await reopened.context(run))[0]?.runId === 'older', 'older SSH history should be readable on another profile');
  } finally {
    if (path.dirname(fs.realpathSync(previousRoot)) === fs.realpathSync(os.tmpdir())) {
      fs.rmSync(previousRoot, { recursive: true, force: true });
    }
  }

  console.log(JSON.stringify({ ok: true, kind: backend.kind, root: backend.root }));
}

module.exports = { fakeRemote };

if (require.main === module) main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
