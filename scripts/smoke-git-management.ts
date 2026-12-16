/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { spawn, spawnSync } = childProcess;
// Keep the real Git CLI, but replace gh with an argument recorder so PR tests cannot publish.
childProcess.spawn = (command, args, options) => command === 'gh'
  ? spawn(process.execPath, ['-p', 'JSON.stringify(process.argv.slice(1))', '--', ...args], options)
  : spawn(command, args, options);
const { getGitHistory, getGitCommit, getGitDiff, getGitStatus, executeGitAction, listGitWorktrees } = require('../src/agentic/gitService');
childProcess.spawn = spawn;
const { getSshGitHistory, getSshGitCommit, getSshGitDiff, getSshGitStatus, listSshGitWorktrees, runSshGitAction } = require('../src/agentic/ssh/sshGitService');

function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', input: '', windowsHide: true });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.error || result.stderr}`);
  return result.stdout.trim();
}

function configure(root) {
  git(root, 'config', 'user.name', '한글 Git Author');
  git(root, 'config', 'user.email', 'git-smoke@example.invalid');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'config', 'core.quotePath', 'true');
  git(root, 'config', 'commit.gpgSign', 'false');
}

function success(result) {
  assert.ok(result?.ok, JSON.stringify(result));
  return result;
}

async function rejected(promise, message) {
  const result = await promise.catch(error => ({ ok: false, error: error.message }));
  assert.equal(result?.ok, false, message);
  assert.ok(result?.error || result?.stderr || result?.code, message);
}

async function checkHistory(temp) {
  const root = path.join(temp, '이력 fixture');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  configure(root);
  const file = '첫 파일 [ab].txt';
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const action = (action, options: any = {}) => executeGitAction(root, { action, ...options });
  const empty = success(await getGitHistory(root));
  assert.deepEqual(empty.commits, [], 'an unborn repository has no history');
  assert.equal(empty.hasMore, false);
  write(file, 'first\nsecond\n');
  write('첫 파일 a.txt', 'neighbor\n');
  success(await action('stage', { path: file }));
  assert.equal(git(root, 'diff', '--cached', '--name-only', '-z'), file + '\0', 'the filename must be literal');
  success(await action('unstage', { path: file }));
  assert.equal(git(root, 'ls-files'), '', 'unstage before the first commit must leave an empty index');
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), 'first\nsecond\n');
  success(await action('stage', { all: true }));
  success(await action('unstage', { all: true }));
  assert.equal(git(root, 'ls-files'), '');
  success(await action('stage', { all: true }));
  success(await action('commit', { message: '처음\n\n본문 한 줄\n다음 줄' }));
  const first = git(root, 'rev-parse', 'HEAD');
  git(root, 'tag', '-a', 'v1', '-m', 'annotated');
  const firstCommit = success(await getGitCommit(root, { sha: first }));
  assert.equal(firstCommit.body, '본문 한 줄\n다음 줄');
  assert.equal(firstCommit.files.length, 2);
  const row = firstCommit.files.find(entry => entry.path === file);
  assert.equal(row.status, 'A');
  assert.equal(row.added, 2);
  assert.equal(row.deleted, 0);
  const firstPatch = success(await getGitDiff(root, { scope: 'commit', sha: first, path: file }));
  assert.ok(firstPatch.diff.includes('+first') && !firstPatch.diff.includes('neighbor'), 'root patch must filter exact paths');

  success(await action('create_branch', { name: 'feature/한글', baseRef: 'refs/tags/v1', checkout: false }));
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  success(await action('switch', { name: 'feature/한글' }));
  write('feature.txt', 'feature change\n');
  write('binary.dat', Buffer.from([0, 1, 2]));
  git(root, 'add', '--all');
  git(root, 'commit', '-q', '-m', '기능');
  const side = git(root, 'rev-parse', 'HEAD');
  success(await action('switch', { name: 'main' }));
  const renamed = '바꾼 파일.txt';
  git(root, 'mv', file, renamed);
  git(root, 'commit', '-q', '-m', '이름 변경');
  const main = git(root, 'rev-parse', 'HEAD');
  const moved = success(await getGitCommit(root, { sha: main })).files[0];
  assert.deepEqual([moved.status, moved.path, moved.originalPath, moved.added, moved.deleted], ['R', renamed, file, 0, 0]);
  const moveDiff = success(await getGitDiff(root, { scope: 'commit', sha: main, paths: [file, renamed] }));
  assert.match(moveDiff.diff, /rename from/);
  git(root, 'merge', '-q', '--no-ff', '-m', '한글 병합', 'feature/한글');
  const merge = git(root, 'rev-parse', 'HEAD');
  const history = success(await getGitHistory(root, { ref: 'refs/heads/main', limit: 2 }));
  assert.equal(history.commits.length, 2);
  assert.equal(history.hasMore, true);
  const latest = history.commits[0];
  assert.deepEqual(latest.parents, [main, side]);
  assert.equal(latest.sha, merge);
  assert.equal(latest.subject, '한글 병합');
  assert.equal(latest.author, '한글 Git Author');
  assert.ok(Number.isFinite(Date.parse(latest.date)));
  assert.ok(history.refs.some(row => row.ref === 'refs/heads/feature/한글' && row.name === 'feature/한글' && row.sha === side && row.kind === 'local'));
  assert.ok(history.refs.some(row => row.ref === 'refs/tags/v1' && row.sha === first && row.kind === 'tag'), 'annotated tags must point at the commit');
  const page = success(await getGitHistory(root, { skip: 2, limit: 2 }));
  assert.equal(page.hasMore, false);
  assert.equal(page.commits.length, 2);
  assert.deepEqual(page.commits[1].parents, []);
  assert.equal(new Set([...page.commits, ...history.commits].map(row => row.sha)).size, 4);
  assert.deepEqual(success(await getGitHistory(root, { ref: 'refs/tags/v1' })).commits.map(row => row.sha), [first]);
  const mergeDetail = success(await getGitCommit(root, { sha: merge }));
  assert.equal(mergeDetail.files.length, 2);
  assert.equal(mergeDetail.files.find(row => row.path === 'binary.dat').binary, true);
  assert.equal(mergeDetail.files.find(row => row.path === 'feature.txt').added, 1);
  const mergePatch = success(await getGitDiff(root, { scope: 'commit', sha: merge, path: 'feature.txt' }));
  assert.ok(mergePatch.diff.includes('+feature change') && !mergePatch.diff.includes('binary.dat'));

  write(renamed, 'first\nreplacement\n');
  git(root, 'rm', '-q', 'feature.txt');
  git(root, 'commit', '-am', 'edit and remove');
  const edit = success(await getGitCommit(root, { sha: git(root, 'rev-parse', 'HEAD') }));
  const change = edit.files.find(row => row.path === renamed);
  assert.deepEqual([change.status, change.added, change.deleted], ['M', 1, 1]);
  const removed = edit.files.find(row => row.path === 'feature.txt');
  assert.deepEqual([removed.status, removed.added, removed.deleted], ['D', 0, 1]);
  success(await action('create_branch', { name: 'from-first', baseRef: 'refs/tags/v1' }));
  assert.equal(git(root, 'branch', '--show-current'), 'from-first');
  assert.equal(git(root, 'rev-parse', 'HEAD'), first);
  success(await action('switch', { name: 'main' }));
  return { root, first, merge };
}

async function checkSafety(temp, root, first) {
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const action = (action, options: any = {}) => executeGitAction(root, { action, ...options });
  const untracked = path => getGitDiff(root, { scope: 'untracked', path });
  const fresh = '새 파일.txt';
  write(fresh, 'visible\n');
  write('large.txt', 'abc\n'.repeat(1000));
  write('.gitignore', 'ignored.txt\n');
  write('ignored.txt', 'private\n');
  const patch = success(await untracked(fresh));
  assert.match(patch.diff, /\+visible/);
  const limited = success(await getGitDiff(root, { scope: 'untracked', path: 'large.txt', maxChars: 1000 }));
  assert.ok(limited.truncated && limited.diff.length <= 1000);
  const nested = path.join(root, 'nested');
  fs.mkdirSync(nested);
  fs.writeFileSync(path.join(nested, 'child.txt'), 'child\n');
  const outsideDir = path.join(temp, 'outside');
  fs.mkdirSync(outsideDir);
  const outside = path.join(outsideDir, 'private.txt');
  fs.writeFileSync(outside, 'outside\n');
  const denied = ['../outside/private.txt', ':(literal)../outside/private.txt', outside, '.git/config', 'ignored.txt', 'binary.dat', '.', 'nested', ''];
  try {
    fs.symlinkSync(outsideDir, path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    denied.push('link/private.txt');
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    console.warn('SKIP: workspace symlink creation forbidden by host');
  }
  for (const name of denied) {
    await rejected(untracked(name), `untracked preview must reject ${name}`);
  }
  assert.equal((await getGitHistory(nested)).ok, false, 'nested workspaces must not read parent git history');
  assert.equal((await getGitCommit(nested, { sha: first })).ok, false);
  for (const spec of [':(glob)**', ':(exclude)missing', '.', 'nested', '../private.txt', 'nested/..', ':(literal).git/config']) {
    await rejected(action('stage', { path: spec }), `stage must reject broad selectors: ${spec}`);
  }
  for (const operation of ['stage', 'unstage', 'revert']) await rejected(action(operation), 'an empty selection must not affect all files');
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '', 'rejected inputs must not change the index');
  for (const ref of ['--all', 'refs/heads/main..HEAD', 'refs/heads/main^', 'refs/heads/no-such-ref', 'refs/stash']) {
    await rejected(getGitHistory(root, { ref }), `history must reject ${ref}`);
  }
  for (const sha of ['HEAD', '--output=bad', first.slice(0, 7), 'f'.repeat(40), git(root, 'rev-parse', 'HEAD^{tree}')]) {
    await rejected(getGitCommit(root, { sha }), `detail must reject ${sha}`);
    await rejected(getGitDiff(root, { scope: 'commit', sha, path: fresh }), `commit diff must reject ${sha}`);
  }
  await rejected(getGitDiff(root, { scope: 'branch', base: '--output=bad' }), 'branch diff cannot take arbitrary options');
  await rejected(action('switch', { name: 'v1' }), 'switch must be restricted to existing local branches');
  await rejected(action('create_branch', { name: '--force' }), 'branch name cannot be a Git option');
  await rejected(action('create_branch', { name: 'unsafe', baseRef: '--orphan' }), 'base must be a full ref or HEAD');
  await rejected(action('push', { remote: '--mirror', branch: 'main', publish: true }), 'push must not accept options');
  await rejected(action('push', { remote: temp, branch: 'main', publish: true }), 'push must require a registered remote');
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal(fs.existsSync(path.join(root, 'bad')), false);
  const managed = { dataRoot: path.join(temp, 'app-data'), workspaceId: 'ws_fixture' };
  const tree = success(await executeGitAction(root, { action: 'create_worktree', name: 'fixture', baseRef: 'refs/heads/main' }, managed));
  const list = success(await listGitWorktrees(root, managed));
  assert.equal(list.worktrees.filter(entry => entry.managed).length, 1);
  assert.equal(fs.realpathSync.native(list.worktrees.find(entry => entry.managed).path), fs.realpathSync.native(tree.path));
  assert.equal(list.worktrees.find(entry => entry.managed).detached, true);
  await rejected(executeGitAction(root, { action: 'remove_worktree', targetPath: root }, managed), 'main workspace must not be removable');
  success(await executeGitAction(root, { action: 'remove_worktree', targetPath: tree.path }, managed));
  assert.equal(fs.existsSync(tree.path), false);
  await rejected(action('create_pr', { head: 'other', title: 'Review' }), 'a stale PR source must be rejected');
  const pr = success(await action('create_pr', { head: 'main', title: 'Review', body: '' }));
  const prArgs = JSON.parse(pr.stdout);
  assert.equal(prArgs[prArgs.indexOf('--head') + 1], 'main');
  assert.equal(prArgs[prArgs.indexOf('--body') + 1], '');
}

async function checkIndexBoundaries(temp) {
  const root = path.join(temp, 'sha256');
  git(temp, 'init', '-q', '-b', 'main', '--object-format=sha256', root);
  configure(root);
  const replaced = path.join(root, 'original');
  fs.writeFileSync(replaced, 'initial\n');
  git(root, 'add', 'original');
  git(root, 'commit', '-qm', 'base');
  const sha = success(await getGitHistory(root)).commits[0].sha;
  assert.equal(sha.length, 64);
  assert.equal(success(await getGitCommit(root, { sha })).files[0].added, 1);
  git(root, 'switch', '-qc', 'side');
  fs.writeFileSync(path.join(root, 'added'), 'side\n');
  git(root, 'add', 'added');
  git(root, 'commit', '-qm', 'side');
  git(root, 'switch', '-q', 'main');
  git(root, 'merge', '--no-ff', '--no-commit', 'side');
  success(await executeGitAction(root, { action: 'unstage', all: true }));
  assert.ok(fs.existsSync(path.join(root, '.git', 'MERGE_HEAD')), 'unstaging files must preserve an in-progress merge');
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '');
  fs.unlinkSync(replaced);
  fs.mkdirSync(replaced);
  fs.writeFileSync(path.join(replaced, 'unselected'), 'unselected\n');
  await rejected(executeGitAction(root, { action: 'stage', path: 'original' }), 'a replaced file must not stage its new children');
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '');
}

async function checkIgnoredFiles(temp) {
  const root = path.join(temp, 'ignored-files');
  git(temp, 'init', '-q', '-b', 'main', root);
  configure(root);
  const env = path.join(root, '.env');
  fs.writeFileSync(path.join(root, '.gitignore'), '.env\n');
  git(root, 'add', '.gitignore');
  git(root, 'commit', '-qm', 'ignore local settings');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-qc', 'tracked');
  fs.writeFileSync(env, 'tracked defaults\n');
  git(root, 'add', '-f', '.env');
  git(root, 'commit', '-qm', 'track settings');
  git(root, 'switch', '-q', 'main');
  git(root, 'branch', '-u', 'tracked');
  const overwritten = [];
  for (const options of [
    { action: 'switch', name: 'tracked' },
    { action: 'create_branch', name: 'new', baseRef: 'refs/heads/tracked', checkout: true },
    { action: 'pull', expectedBranch: 'main', expectedHead: base, expectedUpstream: 'tracked' }
  ]) {
    git(root, 'switch', '-q', 'main');
    fs.writeFileSync(env, 'local settings\n');
    const result = await executeGitAction(root, options);
    if (result.ok || !result.stderr.includes('.env') || fs.readFileSync(env, 'utf8') !== 'local settings\n' ||
      git(root, 'branch', '--show-current') !== 'main' || git(root, 'rev-parse', 'HEAD') !== base) overwritten.push(options.action);
  }
  assert.deepEqual(overwritten, [], 'actions that failed to protect the ignored .env');
  assert.equal(git(root, 'branch', '--list', 'new'), '', 'a failed checkout must not create a branch');
}

async function checkLegacyPush(temp) {
  const root = path.join(temp, 'legacy');
  const origin = path.join(temp, 'origin.git');
  const fork = path.join(temp, 'fork.git');
  for (const remote of [origin, fork]) git(temp, 'init', '-q', '--bare', '-b', 'main', remote);
  git(temp, 'init', '-q', '-b', 'main', root);
  configure(root);
  git(root, 'remote', 'add', 'origin', origin);
  git(root, 'remote', 'add', 'fork', fork);
  git(root, 'commit', '-qm', 'base', '--allow-empty');
  git(root, 'push', '-qu', 'origin', 'main');
  const base = git(origin, 'rev-parse', 'main');
  git(root, 'config', 'push.default', 'simple');
  git(root, 'config', 'remote.pushDefault', 'fork');
  git(root, 'commit', '-qm', 'to default fork', '--allow-empty');
  await assert.rejects(executeGitAction(root, { action: 'push', gitOnly: true }), /git_push_target_required/,
    'the workbench must never fall back to the legacy push when the displayed target disappears');
  success(await executeGitAction(root, { action: 'push' }));
  assert.equal(git(origin, 'rev-parse', 'main'), base, 'legacy push must respect remote.pushDefault');
  assert.equal(git(fork, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'));
  git(root, 'config', 'remote.pushDefault', 'origin');
  git(root, 'config', 'branch.main.pushRemote', 'fork');
  git(root, 'commit', '-qm', 'to branch fork', '--allow-empty');
  success(await executeGitAction(root, { action: 'push' }));
  assert.equal(git(origin, 'rev-parse', 'main'), base, 'branch pushRemote must override the default remote');
  assert.equal(git(fork, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'));
  git(root, 'config', '--unset', 'branch.main.pushRemote');
  git(root, 'branch', '-m', 'topic');
  await rejected(executeGitAction(root, { action: 'push' }), 'push.default=simple must reject a different upstream branch name');
  assert.equal(git(origin, 'rev-parse', 'main'), base);
  git(root, 'config', 'remote.pushDefault', 'fork');
  success(await executeGitAction(root, { action: 'push', gitOnly: true, sourceBranch: 'topic', remote: 'origin', branch: 'main' }));
  assert.equal(git(origin, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'), 'explicit workbench push uses only the confirmed target');
}

async function checkExpectedState(temp) {
  const root = path.join(temp, 'expected');
  git(temp, 'init', '-q', '-b', 'main', root);
  configure(root);
  const file = path.join(root, 'tracked.txt');
  fs.writeFileSync(file, 'initial\n');
  const expected = { expectedBranch: 'main', expectedHead: '', expectedUpstream: '' };
  const action = (options) => executeGitAction(root, { ...expected, ...options });
  success(await action({ action: 'stage', path: 'tracked.txt' }));
  success(await action({ action: 'commit', message: 'initial' }));
  const sha = git(root, 'rev-parse', 'HEAD');
  git(root, 'branch', 'other');
  fs.writeFileSync(file, 'pending\n');
  for (const options of [
    { action: 'stage', all: true }, { action: 'unstage', all: true }, { action: 'revert', all: true },
    { action: 'commit', message: 'stale' }, { action: 'pull' },
    { action: 'switch', name: 'other' }, { action: 'create_branch', name: 'stale' }
  ]) {
    await assert.rejects(action(options), /git_head_changed/, options.action + ' must reject a stale HEAD');
    await assert.rejects(action({ ...options, expectedHead: sha, expectedBranch: 'other' }), /git_branch_changed/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'pending\n');
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '');
  expected.expectedHead = sha;
  git(root, 'branch', '-u', 'other');
  await assert.rejects(action({ action: 'pull' }), /git_upstream_changed/);
  success(await action({ action: 'stage', path: 'tracked.txt' }));
  git(root, 'switch', '-q', '--detach', 'HEAD');
  await assert.rejects(action({ action: 'unstage', all: true }), /git_branch_changed/);
  success(await action({ action: 'unstage', all: true, expectedBranch: 'detached' }));
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '');
}

async function checkRemotes(temp) {
  const root = path.join(temp, 'local');
  const remote = path.join(temp, 'remote.git');
  const peer = path.join(temp, 'peer');
  git(temp, 'init', '-q', '--bare', '-b', 'main', remote);
  git(temp, 'init', '-q', '-b', 'main', root);
  configure(root);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'base');
  const action = (action, options: any = {}) => executeGitAction(root, { action, ...options });
  await rejected(action('push'), 'publishing a new branch requires explicit approval');
  success(await action('push', { publish: true, remote: 'origin', branch: 'main' }));
  const status = success(await getGitStatus(root));
  assert.deepEqual([status.upstream, status.upstreamRemote, status.upstreamBranch], ['origin/main', 'origin', 'main']);
  git(temp, 'clone', '-q', remote, peer);
  configure(peer);
  git(peer, 'commit', '-q', '--allow-empty', '-m', 'new upstream');
  git(peer, 'push', '-q');
  success(await action('fetch'));
  assert.equal(success(await getGitStatus(root)).behind, 1);
  const history = success(await getGitHistory(root, { ref: 'refs/remotes/origin/main' }));
  assert.deepEqual(history.remotes, ['origin']);
  assert.equal(history.commits[0].subject, 'new upstream');
  assert.ok(history.refs.some(row => row.kind === 'remote' && row.name === 'origin/main'));
  success(await action('pull', { expectedBranch: status.branch, expectedHead: status.sha, expectedUpstream: status.upstream }));
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(peer, 'rev-parse', 'HEAD'));
  git(root, 'config', 'remote.origin.push', 'refs/heads/*:refs/heads/*');
  git(root, 'branch', 'must-not-push');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'publish one');
  await rejected(action('push', { remote: 'origin', branch: 'other', sourceBranch: 'main' }), 'reject stale push destination');
  await rejected(action('push', { remote: 'origin', branch: 'main', sourceBranch: 'other' }), 'reject stale push source');
  success(await action('push', { remote: 'origin', branch: 'main', sourceBranch: 'main' }));
  assert.equal(git(remote, 'branch', '--format=%(refname:short)'), 'main', 'only the confirmed branch may be pushed');
  git(peer, 'pull', '-q', '--ff-only');
  git(peer, 'commit', '-q', '--allow-empty', '-m', 'peer diverged');
  git(peer, 'push', '-q');
  git(root, 'config', 'pull.rebase', 'true');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'local diverged');
  const before = git(root, 'rev-parse', 'HEAD');
  await rejected(action('pull'), 'a divergent pull must fail without merging or rebasing');
  assert.equal(git(root, 'rev-parse', 'HEAD'), before);
}

async function checkIpc(temp, root, first) {
  const { registerAgenticWorkspaceIpc } = require('../src/ipc/registerAgenticWorkspaceIpc');
  const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
  const dataRoot = path.join(temp, 'ipc-data');
  const workspaceId = ensureAgenticWorkspace(dataRoot, root).id;
  const handlers = new Map();
  registerAgenticWorkspaceIpc({ dataRoot, ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } });
  let api;
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8'), {
    process: { platform: process.platform },
    exports: {},
    require: () => ({
      contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } },
      ipcRenderer: { invoke: (channel, payload) => handlers.get(channel)({}, payload) }
    })
  });
  assert.equal(typeof api.getAgenticGitHistory, 'function', 'preload must expose Git history');
  const history = success(await api.getAgenticGitHistory({ workspaceId, root: temp, ref: 'refs/tags/v1' }));
  assert.equal(history.commits[0].sha, first);
  assert.equal(success(await api.getAgenticGitCommit({ workspaceId, sha: first })).files.length, 2);
  await assert.rejects(api.getAgenticGitHistory({ root }), /workspace_required/);
  await assert.rejects(api.getAgenticGitCommit({ workspaceId: 'unknown', root, sha: first }), /workspace_unknown/);
}

async function checkSsh(root, first, merge) {
  const backend = {
    root: '/fixture', async ensureReady() {},
    async resolvePath(file) { return { canonicalPath: '/fixture/' + file }; },
    async exec({ command, maxOutputBytes, readOnly, onStdout }) {
      assert.ok(command.startsWith('git ') && maxOutputBytes > 0 && maxOutputBytes <= 120000);
      const args = Array.from(command.matchAll(/'([^']+)'/g), m => String(m[1]));
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { ok: true, stdout: '/fixture\n' };
      if (['switch', 'add', 'reset', 'fetch', 'merge'].includes(args[0])) assert.ok(!readOnly);
      else assert.equal(readOnly, true);
      const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', input: '', windowsHide: true });
      // Simulate the user changing branches in another terminal during the network round trip.
      if (args[0] === 'fetch' && result.status === 0) git(root, 'switch', '-q', 'feature/한글');
      onStdout?.(Buffer.from(result.stdout));
      return { ok: result.status === 0, exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
    }
  };
  const history = success(await getSshGitHistory({ backend, options: { ref: 'refs/tags/v1' } }));
  assert.equal(history.commits[0].sha, first);
  assert.equal(success(await getSshGitCommit({ backend, options: { sha: merge } })).files.length, 2);
  const diff = success(await getSshGitDiff({ backend, options: { scope: 'commit', sha: merge, path: 'feature.txt' } }));
  assert.match(diff.diff, /\+feature change/);
  const file = '새 파일.txt';
  assert.match(success(await getSshGitDiff({ backend, options: { scope: 'untracked', path: file } })).diff, /\+visible/);
  const limited = success(await getSshGitDiff({ backend, options: { scope: 'untracked', path: 'large.txt', maxChars: 1000 } }));
  assert.ok(limited.truncated && limited.diff.startsWith('diff --git') && limited.diff.length <= 1000);
  assert.equal(success(await listSshGitWorktrees({ backend })).worktrees[0].managed, false);
  const action = options => runSshGitAction({ backend, options });
  success(await action({ action: 'stage', path: file }));
  assert.ok(success(await getSshGitStatus({ backend })).files.find(row => row.path === file)?.staged);
  success(await action({ action: 'unstage', path: file }));
  success(await action({ action: 'switch', name: 'feature/한글' }));
  assert.equal(git(root, 'branch', '--show-current'), 'feature/한글');
  success(await action({ action: 'switch', name: 'main' }));
  git(root, 'branch', '-u', 'feature/한글');
  const beforePull = success(await getSshGitStatus({ backend }));
  await assert.rejects(action({ action: 'pull', expectedBranch: beforePull.branch, expectedHead: beforePull.sha,
    expectedUpstream: beforePull.upstream }), /git_branch_changed/, 'recheck the branch after the fetch completes');
  assert.equal(git(root, 'branch', '--show-current'), 'feature/한글');
  await rejected(action({ action: 'stage', path: ':(glob)**' }), 'remote stage must reject broad selectors');
  backend.root = '/different-workspace';
  await rejected(action({ action: 'stage', all: true }), 'remote writes must not target a parent repository');
  await rejected(listSshGitWorktrees({ backend }), 'a child workspace cannot list the parent repo worktrees');
}

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-management-smoke-'));
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CONFIG_GLOBAL = path.join(temp, 'no-global-config');
  process.env.GIT_TERMINAL_PROMPT = '0';
  try {
    assert.equal(typeof getGitHistory, 'function', 'workspace history is missing');
    const checks = await Promise.allSettled([checkIgnoredFiles(temp), checkLegacyPush(temp), checkExpectedState(temp)]);
    const failures = checks.filter(check => check.status === 'rejected').map(check => check.reason.stack);
    assert.deepEqual(failures, [], 'Git safety regressions');
    const { root, first, merge } = await checkHistory(temp);
    await checkSafety(temp, root, first);
    await checkIndexBoundaries(temp);
    await checkRemotes(temp);
    await checkIpc(temp, root, first);
    await checkSsh(root, first, merge);
    console.log(JSON.stringify({ ok: true }));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch(error => {
  console.error('SMOKE FAIL:', error.stack || error.message);
  process.exitCode = 1;
});
