/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { isWorkspaceBackend } = require('../src/agentic/workspaceBackend');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { loadProjectContextFromBackend } = require('../src/agentic/projectContext');
const { buildAgenticSystemPrompt } = require('../src/agentic/promptBuilder');
const { completionFixture } = require('./fixtures/completion-runtime');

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
  const nodes = new Map([
    ['/', { type: 'dir', mode: DIR }],
    ['/srv', { type: 'dir', mode: DIR }],
    ['/srv/project', { type: 'dir', mode: DIR }],
    ['/srv/project/AGENTS.md', { type: 'file', mode: FILE, content: Buffer.from('Use remote Linux tools only.\n') }],
    ['/srv/project/src', { type: 'dir', mode: DIR }],
    ['/srv/project/src/note.txt', { type: 'file', mode: FILE, content: Buffer.from('remote backend sentinel\n') }]
  ]);
  const attrs = (node) => ({ mode: node.mode, size: node.content?.length || 0, mtime: 1 });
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
    writeFile(file, content, options, callback) {
      nodes.set(posix.normalize(file), { type: 'file', mode: FILE, content: Buffer.from(content) });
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
    withSftp: async (operation) => await operation(sftp),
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

async function verifySshFilePathsAndSearch(dataRoot) {
  const failures = [];
  const check = async (name, run) => {
    try {
      await run();
    } catch (err) {
      failures.push(`${name}: ${err?.message || err}`);
    }
  };
  const createBackend = (remote, root = '/srv/project', policy: any = {}) => createSshWorkspaceBackend({
    workspaceId: 'ws_ssh_path_regression', canonicalRoot: root, session: remote.session,
    policy: { readRoots: ['.'], writeMode: 'allow', executeMode: 'allow', denyPatterns: [], ...policy }
  });
  const remote = fakeRemote();
  const backend = createBackend(remote);
  const registry = createAgenticToolRegistry({ dataRoot, workspaceBackend: backend, toolsets: ['files'] });

  const codingFixture = async (reviewer?) => {
    const codingRemote = fakeRemote();
    const codingBackend = createBackend(codingRemote);
    await codingBackend.writeFileAtomic('value.cjs', 'module.exports = 2;\n');
    await codingBackend.writeFileAtomic('test.cjs', "require('node:assert/strict').equal(require('./value.cjs'), 2);\n");
    const fixture = await completionFixture(['change', 'check'], {
      workspaceContext: { kind: 'ssh', workspaceRoot: codingBackend.root, workspaceId: codingBackend.workspaceId,
        backend: codingBackend, policy: codingBackend.policy },
      task: 'Make value.cjs export 2 and verify with node test.cjs. Avoid unnecessary edits if already correct.',
      reviewer: reviewer || (input => ({ requirements: input.contract.requirements.map(row => ({ id: row.id,
        status: row.kind === 'change' ? 'already_satisfied' : 'satisfied', reason: 'The source already exports 2 and the check passed.',
        evidenceIds: input.observations.filter(item => item.kind === 'source' || item.kind === 'execution').map(item => item.id) })), claims: [] }))
    });
    await fixture.run('read_file', { path: 'value.cjs' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    return { ...fixture, remote: codingRemote, backend: codingBackend };
  };
  await check('already-correct remote source can complete after passing verification', async () => {
    const fixture = await codingFixture();
    const outcome = await fixture.assess();
    assert(outcome.verified === true && outcome.taskStatus === 'complete',
      `already-correct SSH source should be current: ${JSON.stringify(outcome.assessment)}`);
  });
  await check('external SSH mutation invalidates a previously passing check', async () => {
    const fixture = await codingFixture();
    await fixture.backend.writeFileAtomic('value.cjs', 'module.exports = 0;\n');
    const outcome = await fixture.assess();
    assert(outcome.verificationPlan.status !== 'passed', 'SSH check must not retain PASS after its input changes');
    assert(outcome.verified === false, 'changed SSH source cannot remain verified');
  });
  await check('new unobserved SSH inputs invalidate a previously passing check', async () => {
    const fixture = await codingFixture();
    await fixture.backend.writeFileAtomic('new-input.cjs', 'throw new Error("new failing test input");\n');
    const outcome = await fixture.assess();
    assert(outcome.verificationPlan.status !== 'passed', 'new SSH inputs must invalidate previous PASS even without a prior read_file');
  });
  await check('remote terminal mutations update evidence and invalidate PASS', async () => {
    const fixture = await codingFixture();
    const execute = fixture.remote.session.exec;
    fixture.remote.session.exec = async input => {
      const result = await execute(input);
      if (input.command.includes('change.cjs')) fixture.remote.nodes.get('/srv/project/value.cjs').content = Buffer.from('module.exports = 0;\n');
      return result;
    };
    const executed = await fixture.run('terminal', { command: 'node change.cjs' });
    assert(executed.results[0].executionEvidence.changedPaths.includes('value.cjs'), 'remote terminal changes must be observed');
    assert((await fixture.assess()).verificationPlan.status !== 'passed', 'remote terminal changes invalidate prior checks');
  });
  await check('SSH mutation while the completion reviewer runs invalidates its verdict', async () => {
    const fixture = await codingFixture();
    const fetch = fixture.runtime.options.fetchImpl;
    fixture.runtime.options.fetchImpl = async (url, init) => {
      const result = await fetch(url, init);
      fixture.remote.nodes.get('/srv/project/value.cjs').content = Buffer.from('module.exports = 0;\n');
      return result;
    };
    const outcome = await fixture.assess();
    assert(outcome.verified === false && outcome.review.reason === 'evidence_changed_during_review',
      'a verdict based on earlier SSH inputs must not certify changed inputs');
  });
  await check('unavailable remote input observations cannot retain PASS', async () => {
    const fixture = await codingFixture();
    fixture.remote.sftp.readdir = (_directory, callback) => callback(new Error('connection lost'));
    const outcome = await fixture.assess();
    assert(outcome.verificationPlan.status !== 'passed', 'incomplete remote observations cannot certify old PASS');
  });
  await check('unobserved symlinks cannot silently preserve a remote PASS', async () => {
    const fixture = await codingFixture();
    fixture.remote.nodes.set('/srv/project/dependency.cjs', { type: 'symlink', mode: 0o120777, content: Buffer.from('value.cjs') });
    assert((await fixture.assess()).verificationPlan.status !== 'passed', 'an unobserved symlink dependency must make the check unverified');
  });
  await check('explicitly read source inside an ignored directory remains a verification input', async () => {
    const fixture = await codingFixture();
    await fixture.backend.writeFileAtomic('bin/value.cjs', 'module.exports = 2;\n');
    await fixture.run('read_file', { path: 'bin/value.cjs' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    await fixture.backend.writeFileAtomic('bin/value.cjs', 'module.exports = 0;\n');
    assert((await fixture.assess()).verificationPlan.status !== 'passed', 'known source inputs in ignored directories must invalidate PASS');
  });
  await check('SSH reruns are not blocked by a cached repeat state after external input changes', async () => {
    const fixture = await codingFixture();
    const call = { id: 'repeat-state', name: 'terminal', arguments: { command: 'node test.cjs' } };
    for (let i = 0; i < 4; i++) fixture.runtime.recordToolCallForRepeatGuard(call, { ok: true, exitCode: 0 });
    assert(fixture.runtime.blockRepeatedToolCallResult(call), 'unchanged repeated checks should be bounded');
    await fixture.backend.writeFileAtomic('new-input.cjs', 'module.exports = 0;\n');
    const executed = await fixture.run('terminal', call.arguments);
    assert(!executed.results[0].repeated, 'new remote input must allow a real rerun in the same turn');
  });
  await check('SSH observation responds to cancellation even if SFTP stalls', async () => {
    const fixture = await codingFixture();
    let started;
    const observing = new Promise(resolve => { started = resolve; });
    fixture.remote.sftp.readdir = () => { started(); };
    const controller = new AbortController();
    fixture.runtime.options.signal = controller.signal;
    const pending = fixture.assess().then(() => 'completed', () => 'cancelled');
    await observing;
    controller.abort(new Error('cancel observation'));
    let timer;
    try {
      const result = await Promise.race([pending, new Promise(resolve => { timer = setTimeout(() => resolve('stalled'), 100); })]);
      assert(result === 'cancelled', 'a stalled SFTP observation must not block user cancellation');
    } finally { clearTimeout(timer); }
  });

  await check('search has no deadline and still reports output activity', async () => {
    let activity = 0;
    const activeBackend = createBackend(fakeRemote({ onSearch(input) {
      assert(input.idleTimeoutMs === 0 && input.timeoutMs === 0, 'SSH search must disable both idle and total execution deadlines');
      assert(input.command.includes('--line-buffered'), 'ripgrep output must stream without pipe buffering');
      input.onStdout?.(Buffer.from('match\n'));
      input.onStderr?.(Buffer.from('warning\n'));
      input.onStdout?.(Buffer.alloc(0));
    } }));
    const tools = createAgenticToolRegistry({ dataRoot, workspaceBackend: activeBackend, toolsets: ['files'] });
    await tools.execute('search_files', { query: 'sentinel' }, { onActivity: () => { activity += 1; } });
    assert(activity === 2, 'only nonempty stdout/stderr should report search activity');
  });

  await check('remote completion observes directory creation and its nested layout', async () => {
    const target = { path: 'scaffold', pathType: 'directory' };
    const completionBackend = createBackend(remote, '/srv/project', { readRoots: ['/srv/project/'] });
    const fixture = await completionFixture([{ kind: 'change', ...target }, { kind: 'artifact', ...target },
      { kind: 'artifact', path: 'scaffold/tests/unit', pathType: 'directory' }], {
      workspaceContext: { kind: 'ssh', workspaceRoot: completionBackend.root, workspaceId: completionBackend.workspaceId, backend: completionBackend, policy: completionBackend.policy },
      task: 'Create scaffold/src/main.c and an empty scaffold/tests/unit directory.'
    });
    await fixture.run('write_file', { path: 'scaffold/src/main.c', content: 'int main(void) { return 0; }\n' });
    remote.nodes.set('/srv/project/scaffold/tests', { type: 'dir', mode: DIR });
    remote.nodes.set('/srv/project/scaffold/tests/unit', { type: 'dir', mode: DIR });
    remote.nodes.set('/srv/project/scaffold/private.key', { type: 'file', mode: FILE });
    const result = await fixture.assess();
    assert(result.taskStatus === 'complete', JSON.stringify(result.assessment?.requirements));
    const input = JSON.parse(fixture.requests.at(-1).messages[1].content);
    const artifact = input.observations.find(row => row.kind === 'artifact' && row.path === target.path);
    const entries = new Map(JSON.parse(artifact.content).map(row => [row.path, row.type]));
    assert(entries.get('tests/unit') === 'directory' && entries.get('src/main.c') === 'file', 'reviewer needs the types of nested entries, including empty directories');
    assert(!entries.has('private.key'), 'directory evidence must follow the SSH read policy');
    remote.nodes.delete('/srv/project/scaffold/tests/unit');
    assert((await fixture.assess()).taskStatus === 'incomplete', 'the remaining parent and source file cannot prove a missing nested directory');
    for (const file of [...remote.nodes.keys()]) if (file === '/srv/project/scaffold' || file.startsWith('/srv/project/scaffold/')) remote.nodes.delete(file);
    assert((await fixture.assess()).taskStatus === 'incomplete', 'removed remote tree cannot support the old verdict');
  });

  await check('absolute read_file', async () => {
    const read = await registry.execute('read_file', { path: '/srv/project/src/note.txt' });
    assert(read.ok && read.content.includes('remote backend sentinel'), 'in-workspace absolute file should be readable');
  });
  await check('remote read roots use POSIX workspace paths', async () => {
    const root = '/root/data/cs';
    const scopedRemote = fakeRemote({ rgMissing: true });
    for (const directory of ['/root', '/root/data', root, `${root}/src`]) {
      scopedRemote.nodes.set(directory, { type: 'dir', mode: DIR });
    }
    for (const file of ['src/note.txt', 'README.md', 'src/.env']) {
      scopedRemote.nodes.set(`${root}/${file}`, { type: 'file', mode: FILE, content: Buffer.from('remote root sentinel\n') });
    }
    for (const readRoot of ['.', './', root, `${root}/`, 'src', 'src/', './src/', `${root}/src/`]) {
      const scoped = createBackend(scopedRemote, root, { readRoots: [readRoot] });
      const tools = createAgenticToolRegistry({ dataRoot, workspaceBackend: scoped, toolsets: ['files'] });
      for (const file of ['src/note.txt', `${root}/src/note.txt`, `${root}/src\\note.txt`]) {
        const read = await tools.execute('read_file', { path: file });
        assert(read.ok && read.content.includes('remote root sentinel'), `read_file failed with readRoots=${readRoot}, path=${file}`);
      }
      const search = await tools.execute('search_files', { query: 'sentinel', path: `${root}/src/` });
      assert(search.results.length === 1 && search.results[0].path === 'src/note.txt', `search must use the same read roots and deny patterns: ${readRoot}`);
      for (const file of [`${root}/src/.env`, `${root}-other/note.txt`, `${root}/../outside.txt`,
        ...(readRoot.includes('src') ? [`${root}/README.md`] : [])]) {
        let error = '';
        try { await tools.execute('read_file', { path: file }); } catch (err) { error = String(err?.message || err); }
        assert(/^(path_not_allowed:read|workspace_path_escape)$/.test(error), `read root normalization must preserve boundaries: ${readRoot}, ${file}`);
      }
    }
    for (const readRoots of [[`${root}-other`], ['/root/data'], ['/'], ['../'], ['C:/root/data/cs'], ['/outside', `${root}/src/`]]) {
      const scoped = createBackend(scopedRemote, root, { readRoots });
      let error = '';
      try { await scoped.readFile(`${root}/src/note.txt`); } catch (err) { error = String(err?.message || err); }
      assert(readRoots.length > 1 ? !error : error === 'path_not_allowed:read', `only roots within the SSH workspace may grant access: ${readRoots}`);
    }
  });
  await check('absolute search_files', async () => {
    const search = await registry.execute('search_files', { query: 'sentinel', path: '/srv/project/src/note.txt' });
    assert(search.results[0]?.path === 'src/note.txt', 'absolute file scope should return workspace-relative results');
    const directory = await registry.execute('search_files', { query: 'sentinel', path: '/srv/project' });
    const read = await registry.execute('read_file', { path: directory.results[0]?.path });
    assert(read.ok && read.content.includes('sentinel'), 'directory search results should round-trip to read_file');
  });
  await check('filesystem root workspace', async () => {
    const rootBackend = createBackend(remote, '/');
    await rootBackend.ensureReady();
    assert((await rootBackend.readFile('srv/project/src/note.txt')).toString().includes('sentinel'), 'root workspace should allow descendants');
    const search = await rootBackend.search({ query: 'sentinel', path: '/srv/project/src/note.txt' });
    assert(search.results[0]?.path === 'srv/project/src/note.txt', 'root workspace should normalize absolute file scopes');
  });
  await check('path containment', async () => {
    for (const file of ['../etc/passwd', '/etc/passwd', '/srv/project-other/file', '/srv/project/../outside', '\\etc\\passwd', 'C:\\srv\\project\\src\\note.txt']) {
      let error = '';
      try { await backend.resolvePath(file); } catch (err) { error = String(err?.message || err); }
      assert(error === 'workspace_path_escape', `expected path escape rejection for ${file}, got ${error}`);
    }
  });
  await check('Unicode and spaces', async () => {
    remote.nodes.set('/srv/project/src/한글 파일.txt', { type: 'file', mode: FILE, content: Buffer.from('unicode sentinel') });
    for (const file of ['src/한글 파일.txt', 'src\\한글 파일.txt', '/srv/project/src/../src/한글 파일.txt']) {
      const read = await registry.execute('read_file', { path: file });
      assert(read.ok && read.content.includes('unicode sentinel'), `Unicode read failed for ${file}`);
    }
  });
  await check('missing ripgrep', async () => {
    const fallback = createBackend(fakeRemote({ rgMissing: true }));
    const search = await fallback.search({ query: 'sentinel', path: '.' });
    assert(search.results.some((row) => row.path === 'src/note.txt'), 'missing rg should trigger SFTP search');
    assert((await fallback.readFile(search.results[0].path)).toString().includes('sentinel'), 'fallback results should be readable');
  });
  await check('filename query before limit', async () => {
    const search = await backend.search({ query: 'note', target: 'files', path: '.', limit: 1 });
    assert(search.results.length === 1 && search.results[0].path === 'src/note.txt', 'filename query should filter before pagination');
    assert(!search.truncated && search.nextOffset === null, 'exactly one match should be a complete page');
  });
  await check('search result pagination', async () => {
    const paged = createBackend(fakeRemote({ rgResult: {
      ok: true, exitCode: 0, stdout: 'src/note.txt:1:1:sentinel one\nsrc/note.txt:2:1:sentinel two\nsrc/note.txt:3:1:sentinel three\n', stderr: ''
    } }));
    const search = await paged.search({ query: 'sentinel', offset: 1, limit: 1 });
    assert(search.results[0]?.line === 2 && search.truncated && search.nextOffset === 2, 'search should honor match offset');
  });
  await check('denied search paths', async () => {
    const denied = createBackend(fakeRemote({ rgResult: {
      ok: true, exitCode: 0, stdout: '.env:1:1:sentinel\nsrc/note.txt:1:1:sentinel\n', stderr: ''
    } }));
    const search = await denied.search({ query: 'sentinel', limit: 1 });
    assert(search.results.length === 1 && search.results[0].path === 'src/note.txt', 'search should skip unreadable policy paths before limiting results');
  });
  await check('scoped directory search', async () => {
    for (const readRoot of ['.', 'src/', '/srv/project/src/']) {
      const scoped = createBackend(fakeRemote({ rgResult: {
        ok: true, exitCode: 0, stdout: './note.txt:1:1:remote backend sentinel\n', stderr: ''
      } }), '/srv/project', { readRoots: [readRoot] });
      const search = await scoped.search({ query: 'sentinel', path: '/srv/project/src' });
      assert(search.results[0]?.path === 'src/note.txt', 'scoped rg paths should include the directory exactly once');
      assert((await scoped.readFile(search.results[0].path)).toString().includes('sentinel'), 'scoped results should be readable');
    }
  });
  await check('fallback filename pagination', async () => {
    const fallback = createBackend(fakeRemote({ rgMissing: true }));
    const first = await fallback.search({ query: '.txt', target: 'files', limit: 1 });
    assert(first.results[0]?.path === 'src/note.txt' && !first.truncated, 'fallback should return only matching filenames');
    const next = await fallback.search({ query: '.txt', target: 'files', offset: 1, limit: 1 });
    assert(next.results.length === 0 && next.nextOffset === null, 'fallback should honor filename offset');
  });
  await check('absolute paths preserve policy', async () => {
    for (const [policy, file, operation] of [
      [{ readRoots: ['src'] }, '/srv/project/AGENTS.md', 'read'],
      [{ denyPatterns: ['note.txt'] }, '/srv/project/src/note.txt', 'read'],
      [{ writeMode: 'deny' }, '/srv/project/src/note.txt', 'write'],
      [{ executeMode: 'deny' }, '/srv/project/src', 'execute']
    ]) {
      let error = '';
      try { await createBackend(fakeRemote(), '/srv/project', policy).resolvePath(file, operation); } catch (err) { error = String(err?.message || err); }
      assert(error === `path_not_allowed:${operation}`, 'absolute paths must enforce the same workspace policy');
    }
  });
  await check('ripgrep no matches', async () => {
    const noMatchRemote = fakeRemote({ rgResult: { ok: false, exitCode: 1, stdout: '', stderr: '' } });
    noMatchRemote.sftp.readdir = () => { throw new Error('no-match must not start fallback traversal'); };
    const search = await createBackend(noMatchRemote).search({ query: 'sentinel' });
    assert(search.results.length === 0, 'rg no-match should remain empty');
  });
  await check('canonical path containment', async () => {
    const linkedRemote = fakeRemote();
    const realpath = linkedRemote.sftp.realpath;
    linkedRemote.sftp.realpath = (file, callback) => file === '/srv/project/src/link.txt'
      ? callback(null, '/etc/passwd') : realpath(file, callback);
    let error = '';
    try { await createBackend(linkedRemote).readFile('src/link.txt'); } catch (err) { error = String(err?.message || err); }
    assert(error === 'workspace_path_escape', 'remote symlinks must not escape the workspace');
    linkedRemote.sftp.realpath = (_file, callback) => callback(null, 'srv/project/src/note.txt');
    error = '';
    try { await createBackend(linkedRemote, '/').readFile('srv/project/src/note.txt'); } catch (err) { error = String(err?.message || err); }
    assert(error === 'workspace_path_escape', 'SFTP canonical paths must be absolute even for a root workspace');
  });
  assert(!failures.length, `SSH path/search regressions:\n${failures.join('\n')}`);
}

async function verifySshSkills(dataRoot, backend, projectContext) {
  const fixtures = [
    ['agentic/skills/ssh-installed-skill/SKILL.md', '# SSH Installed Skill\n\nInstalled user skill sentinel.'],
    ['agentic/skill-packs/superpowers/skills/systematic-debugging/SKILL.md', '# Systematic Debugging\n\nInstalled pack skill sentinel.'],
    ['agentic/skill-packs/superpowers/skills/systematic-debugging/references/guide.md', 'Installed pack reference sentinel.'],
    ['.agentic/skills/systematic-debugging/SKILL.md', '# Systematic Debugging\n\nWrong local workspace sentinel.']
  ];
  for (const [relativePath, content] of fixtures) {
    const filePath = path.join(dataRoot, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }
  // Skill reads must stay in app storage, even if the remote root matches a local path.
  const skillBackend = Object.create(backend);
  for (const name of ['ensureReady', 'readdir', 'lstat', 'readFile', 'writeFileAtomic', 'search', 'exec']) {
    skillBackend[name] = async () => { throw new Error('skills_must_not_access_remote_backend'); };
  }
  for (const adaptiveTools of [false, true]) {
    const workspaceContext = {
      workspaceId: backend.workspaceId,
      workspaceRoot: dataRoot,
      ...(adaptiveTools ? {} : { kind: 'ssh' }),
      backend: skillBackend,
      projectContext,
      policy: backend.policy
    };
    const registry = createAgenticToolRegistry({ dataRoot, workspaceContext, toolsets: 'private_agent', adaptiveTools });
    const toolNames = registry.toolSpecs().map((tool) => tool.function.name);
    assert(toolNames.includes('skills_list') && toolNames.includes('skill_view'), 'SSH should expose skill search and read schemas, including adaptive mode');
    assert(!registry.names().includes('skill_manage'), 'SSH should not expose local skill mutations');
    const found = await registry.execute('skills_list', { query: 'systematic-debugging' });
    const pack = found.skills.find((skill) => skill.name === 'systematic-debugging');
    assert(pack?.origin === 'pack', 'SSH search should find installed packs without local workspace overrides');
    const viewed = await registry.execute('skill_view', { name: pack.name, skillId: pack.id });
    assert(viewed.content.includes('Installed pack skill sentinel.'), 'SSH should read the installed Superpowers skill body');
    const reference = await registry.execute('skill_view', { name: pack.name, skillId: pack.id, relativePath: 'references/guide.md' });
    assert(reference.content.includes('Installed pack reference sentinel.'), 'SSH should read skill supporting files from app storage');
    const user = await registry.execute('skill_view', { name: 'ssh-installed-skill' });
    assert(user.origin === 'user' && user.content.includes('Installed user skill sentinel.'), 'SSH should read installed user skills');
    const bundled = await registry.execute('skill_view', { name: 'writing-plans' });
    assert(bundled.origin === 'builtin', 'SSH should read bundled skills');
    const prompt = buildAgenticSystemPrompt({ dataRoot, workspaceContext, toolNames, query: 'systematic-debugging' });
    assert(prompt.systemPrompt.includes('## Available Skills') && prompt.systemPrompt.includes('- systematic-debugging:'), 'SSH model prompt should include relevant skill guidance from exposed tools');
    assert(prompt.systemPrompt.includes('workspace_kind: ssh'), 'backend-only SSH context should retain SSH prompt scoping');
  }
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
  assert(isWorkspaceBackend(backend), 'SSH backend should satisfy WorkspaceBackend contract');
  await backend.ensureReady();
  const entries = await backend.readdir('src');
  assert(entries.some((entry) => entry.path === 'src/note.txt' && entry.isFile), 'SSH backend readdir mismatch');
  assert((await backend.readFile('src/note.txt')).toString('utf8').includes('remote backend sentinel'), 'SSH backend read mismatch');
  await backend.writeFileAtomic('src/new.txt', Buffer.from('remote write\n'), { expectedExists: false });
  assert(remote.nodes.get('/srv/project/src/new.txt')?.content.toString('utf8') === 'remote write\n', 'SSH atomic write mismatch');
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
  const search = await backend.search({ query: 'sentinel', path: '.', limit: 10 });
  assert(search.results[0]?.path === 'src/note.txt', 'SSH remote rg result mismatch');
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

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ssh-backend-registry-'));
  await verifySshFilePathsAndSearch(tempRoot);
  const projectContext = await loadProjectContextFromBackend(backend);
  assert(projectContext.files.some((file) => file.relativePath === 'AGENTS.md' && file.content.includes('remote Linux')), 'remote AGENTS.md should load through the backend');
  await verifySshSkills(tempRoot, backend, projectContext);
  const prompt = buildAgenticSystemPrompt({
    dataRoot: tempRoot,
    workspaceContext: {
      workspaceId: backend.workspaceId,
      workspaceRoot: backend.root,
      kind: 'ssh',
      platform: 'linux',
      backend,
      projectContext,
      policy: backend.policy
    },
    toolNames: ['read_file', 'terminal', 'git_status']
  });
  assert(prompt.systemPrompt.includes('workspace_kind: ssh') && prompt.systemPrompt.includes('Use remote Linux tools only.'), 'SSH system prompt should use remote project context and platform guidance');
  const registry = createAgenticToolRegistry({
    dataRoot: tempRoot,
    threadId: 'ssh-backend-smoke',
    sessionId: 'ssh-backend-smoke',
    workspaceContext: {
      workspaceId: backend.workspaceId,
      workspaceRoot: backend.root,
      rootLabel: backend.rootLabel,
      policy: backend.policy,
      backend
    },
    toolsets: ['files', 'terminal', 'git']
  });
  const names = registry.names({ toolsets: ['files', 'terminal', 'git'] });
  assert(names.includes('read_file') && names.includes('terminal') && names.includes('git_status'), 'SSH registry should expose backend tools');
  assert(!registry.names({ toolsets: ['private_agent'] }).includes('execute_code'), 'SSH registry should omit local execute_code');
  assert(!registry.names({ toolsets: ['private_agent'] }).includes('delegate_task'), 'SSH registry should omit unsupported delegation');
  const registryRead = await registry.execute('read_file', { path: 'src/note.txt' });
  assert(registryRead.content.includes('remote backend sentinel'), 'SSH registry read_file should use backend');
  const registryTerminal = await registry.execute('terminal', { command: 'pwd', workdir: 'src' });
  assert(registryTerminal.ok === true && registryTerminal.stdout.includes('/srv/project/src'), 'SSH registry terminal should use backend');
  const registryGit = await registry.execute('git_status', {});
  assert(registryGit.ok === true && registryGit.branch === 'main' && registryGit.files[0]?.path === 'src/note.txt', 'SSH registry git_status should use backend');
  assert(registryGit.files[1]?.path === 'src/한글 파일.txt', 'SSH Git status must preserve Unicode paths');
  fs.rmSync(tempRoot, { recursive: true, force: true });

  console.log(JSON.stringify({ ok: true, kind: backend.kind, root: backend.root, tools: names.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
