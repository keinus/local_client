/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { getGitStatus, getGitDiff, executeGitAction, initGitRepository } = require('../src/agentic/gitService');
const { parseShortStatus } = require('../src/agentic/gitStatus');
const { getSshGitStatus, getSshGitDiff } = require('../src/agentic/ssh/sshGitService');
const { loadRendererModule } = require('./renderer-module-runtime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', input: '', windowsHide: true });
  assert(result.status === 0, `git ${args.join(' ')}: ${result.stderr || result.error}`);
  return result.stdout;
}

function sshBackend(root) {
  return {
    root: '/fixture', async ensureReady() {}, async exec({ command, maxOutputBytes, readOnly }) {
      assert(readOnly && maxOutputBytes > 0 && maxOutputBytes <= 120000, 'remote Git reads must be bounded and read-only');
      const args = Array.from(command.matchAll(/'([^']+)'/g), m => String(m[1]));
      assert(command.startsWith('git ') && ['rev-parse', 'symbolic-ref', 'show-ref', 'hash-object', 'branch', 'status', 'diff'].includes(args[0]),
        'the SSH backend should only issue the expected Git queries');
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { ok: true, stdout: '/fixture\n' };
      if (args.includes('--stdin')) assert(/<\s*\/dev\/null/.test(command), 'remote Git must receive EOF when hashing the empty tree');
      const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', input: '', windowsHide: true });
      return { ok: result.status === 0, exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
    }
  };
}

function checkStatusRecords() {
  const name = ' 공백 -> "한글"\t줄\n바꿈.txt ';
  const original = 'original\\name.txt';
  const rows = parseShortStatus(`## main...origin/main\0R  ${name}\0${original}\0?? new.txt\0 M incomplete`);
  assert(rows.length === 2 && rows[0].path === name && rows[0].originalPath === original,
    'status must preserve literal whitespace, arrows, quotes, backslashes and newlines in paths');
  assert(rows[0].staged && rows[1].untracked, 'rename and untracked statuses must retain their flags');
  assert(parseShortStatus('R  destination\0incomplete-source').length === 0,
    'a truncated rename must not produce a corrupt path');
}

async function checkRepository(tempRoot, format) {
  const root = path.join(tempRoot, `Workspace-${format}`);
  fs.mkdirSync(root);
  git(root, ['init', '--quiet', `--object-format=${format}`]);
  git(root, ['config', 'user.name', 'Git Diff Smoke']);
  git(root, ['config', 'user.email', 'git-diff-smoke@example.invalid']);
  git(root, ['config', 'commit.gpgSign', 'false']);
  git(root, ['config', 'core.autocrlf', 'false']);
  git(root, ['config', 'core.quotePath', 'true']);
  const backend = sshBackend(root);
  for (const scope of ['head', 'all', 'last_run', 'branch']) {
    const empty = await getGitDiff(root, { scope });
    assert(empty.ok && empty.diff === '', `${format}: an empty unborn repository must return an empty diff`);
  }
  fs.writeFileSync(path.join(root, 'note.txt'), 'staged\n');
  git(root, ['add', 'note.txt']);
  fs.writeFileSync(path.join(root, 'note.txt'), 'working-tree\n');
  const staged = await getGitDiff(root, { scope: 'staged' });
  assert(staged.ok && staged.diff.includes('+staged'), `${format}: unborn staged diff must show index content`);
  for (const scope of ['head', 'all', 'last_run']) {
    const result = await getGitDiff(root, { scope });
    assert(result.ok && result.diff.includes('+working-tree'), `${format}: unborn ${scope} must compare the worktree to the empty tree: ${result.stderr}`);
    assert(result.note.includes('unborn'), `${format}: unborn fallback must be explicit`);
    const ssh = await getSshGitDiff({ backend, options: { scope } });
    assert(ssh.ok && ssh.diff === result.diff && ssh.note === result.note,
      `${format}: remote unborn ${scope} must match the local patch and identify its empty tree baseline: ${ssh.stderr}`);
  }
  const branch = await getGitDiff(root, { scope: 'branch' });
  assert(branch.ok && branch.diff === '', `${format}: an unborn branch has no committed diff`);
  assert(git(root, ['status', '--porcelain']).includes('AM note.txt'), 'read-only diff must not change the index');
  fs.writeFileSync(path.join(root, 'later.txt'), 'initial\n');
  git(root, ['add', 'note.txt', 'later.txt']);
  git(root, ['commit', '--quiet', '-m', 'initial']);
  const invalid = await getGitDiff(root, { scope: 'branch', base: 'missing-smoke-ref' });
  assert(!invalid.ok && invalid.stderr, 'invalid refs must remain errors after HEAD exists');

  fs.writeFileSync(path.join(root, 'note.txt'), 'staged before the run\n');
  git(root, ['add', 'note.txt']);
  const beforeRun = await getGitDiff(root, { scope: 'head' });
  assert(beforeRun.ok && beforeRun.diff.includes('+staged before the run'), 'the baseline fixture must already contain a staged user edit');
  fs.writeFileSync(path.join(root, 'later.txt'), 'edited during the run\n');
  fs.writeFileSync(path.join(root, 'untracked.txt'), 'untracked content\n');
  for (const scope of ['head', 'last_run']) {
    const current = await getGitDiff(root, { scope });
    const ssh = await getSshGitDiff({ backend, options: { scope } });
    assert(current.ok && current.diff.includes('+staged before the run') && current.diff.includes('+edited during the run')
      && !current.diff.includes('untracked'), `${format}: ${scope} must show all net tracked edits since the commit`);
    assert(ssh.ok && ssh.diff === current.diff, `${format}: remote ${scope} must show the same tracked edits`);
  }

  const unicodePath = '한글 파일.txt';
  fs.writeFileSync(path.join(root, unicodePath), 'before\n');
  git(root, ['add', unicodePath]);
  git(root, ['commit', '--quiet', '-m', 'unicode']);
  fs.writeFileSync(path.join(root, unicodePath), 'after 한글\n');
  const status = await getGitStatus(root);
  const file = status.files.find((row) => row.path === unicodePath);
  assert(file?.unstaged, 'status must return the original Unicode path');
  const diff = await getGitDiff(root, { path: file.path });
  assert(diff.ok && diff.diff.includes('+after 한글'), 'a path from status must work as a diff selection');
  const stage = await executeGitAction(root, { action: 'stage', path: file.path });
  assert(stage.ok, 'Unicode paths from status must also work in stage actions');
  git(root, ['commit', '--quiet', '-m', 'unicode edit']);
  const renamedPath = '이름 변경.txt';
  git(root, ['mv', unicodePath, renamedPath]);
  const renamed = (await getGitStatus(root)).files.find((row) => row.path === renamedPath);
  assert(renamed?.staged && renamed.originalPath === unicodePath, 'NUL status must preserve rename source and destination');

  if (process.platform === 'win32') {
    for (const variant of [root.toLowerCase(), root.toUpperCase()]) {
      assert((await getGitStatus(variant)).ok, 'Windows case variants must resolve to the same repository');
      assert((await getGitDiff(variant, {})).ok, 'Windows case variants must support diff');
    }
  }
  const nested = path.join(root, 'nested');
  fs.mkdirSync(nested);
  const nestedStatus = await getGitStatus(nested);
  assert(!nestedStatus.ok && nestedStatus.canInit === false, 'a child workspace must still reject its parent repository');

  fs.writeFileSync(path.join(root, 'note.txt'), 'working-tree\n'
    + Array.from({ length: 5000 }, (_, index) => `line-${index}-한글-${'x'.repeat(45)}`).join('\n') + '\n');
  const expected = git(root, ['diff', '--no-color', '--', 'note.txt']);
  const limited = await getGitDiff(root, { path: 'note.txt', maxChars: 1000 });
  assert(limited.ok && limited.truncated && limited.diff.length <= 1000, 'large diff must report truncation and respect the limit');
  assert(limited.diff === `${expected.slice(0, 997)}...`, 'large diff must preserve the prefix, including the file and hunk headers');
  const short = await getGitDiff(root, { scope: 'staged', path: renamedPath, maxChars: 1000 });
  assert(short.ok && !short.truncated, 'a short diff must not be marked truncated');
}

async function checkRenderer() {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const { createAgenticGit } = loadRendererModule(repoRoot, 'renderer/features/agentic/git.ts');
  const state: any = { agenticWorkspaceId: 'test', agenticGitScope: 'branch', agenticGitDiff: { diff: '+stale' } };
  let result: any = { ok: false, diff: '', stderr: 'fatal: bad revision missing' };
  let requestedScope = '';
  const api = createAgenticGit({
    state, esc: String, escAttr: String, formatNumber: String, render: () => undefined,
    getAppApi: () => ({
      getAgenticGitStatus: async () => ({ ok: true, isRepo: true, files: [] }),
      getAgenticGitDiff: async ({ scope }) => { requestedScope = scope; if (result instanceof Error) throw result; return result; }
    })
  });
  await api.refreshAgenticGit();
  assert(state.agenticGitError.includes('bad revision'), 'returned diff failures must populate the visible error');
  assert(!api.renderAgenticGitView(true).includes('이 범위에 diff가 없습니다.'), 'failed diffs must not be presented as an empty diff');
  result = { ok: true, diff: 'diff --git a/a b/a\n+new', truncated: true };
  await api.refreshAgenticGit();
  assert(!state.agenticGitError && api.renderAgenticGitView(true).includes('diff가 길어 일부만 표시'), 'successful retries must clear the error and show truncation');
  result = new Error('git_path_absolute_not_allowed');
  await api.refreshAgenticGit();
  assert(!state.agenticGitDiff && state.agenticGitError === result.message, 'thrown failures must clear stale diffs');
  state.agenticSelectedRunId = 'old-completed-run';
  state.agenticRunId = 'current-run';
  state.agenticGitScope = 'last_run';
  result = { ok: true, diff: '+included before the run' };
  state.agenticGitDiff = { ...result, scope: 'last_run', note: 'last_run_baseline_unavailable_using_HEAD' };
  assert(api.renderAgenticDiffPreview(true).includes('마지막 커밋 이후'), 'cached legacy diffs must identify the commit baseline before refreshing');
  await api.refreshAgenticGit();
  assert(requestedScope === 'head' && state.agenticGitScope === 'head', 'a legacy selection must request the current workspace HEAD scope');
  const view = api.renderAgenticGitView(true);
  assert(view.includes('data-agentic-git-scope="head"') && !view.includes('data-agentic-git-scope="last_run"'),
    'the changes panel must offer the canonical HEAD scope');
  for (const markup of [api.renderAgenticDiffPreview(true), view]) {
    assert(markup.includes('마지막 커밋 이후') && markup.includes('현재 작업 공간') && markup.includes('추적 파일')
      && markup.includes('+included before the run') && !markup.includes('Last run') && !markup.includes('실행 전 기준'),
      'viewing an old run must label the displayed patch as current tracked workspace changes since the last commit');
  }
  result = { ok: true, note: 'unborn_HEAD_using_empty_tree', diff: '+newly staged file' };
  await api.refreshAgenticGit();
  for (const markup of [api.renderAgenticDiffPreview(true), api.renderAgenticGitView(true)]) {
    assert(markup.includes('첫 커밋 전') && markup.includes('빈 트리') && markup.includes('+newly staged file'),
      'both views must identify the empty baseline before the first commit');
  }
}

async function checkRendererSelections() {
  const root = path.resolve(__dirname, '..', '..');
  const { createAgenticGit } = loadRendererModule(root, 'renderer/features/agentic/git.ts');
  const { esc, escAttr } = loadRendererModule(root, 'renderer/shared/format.ts');
  const state: any = { agenticWorkspaceId: 'one', agenticGitScope: 'unstaged' };
  const first = 'src/first.ts';
  const second = 'src/two & three.ts';
  const fresh = 'new.txt';
  const files = [{ path: first, unstaged: true }, { path: second, unstaged: true }, { path: fresh, untracked: true }];
  let pendingDiff;
  let renders = 0;
  const api = createAgenticGit({
    state, esc, escAttr, formatNumber: String, render: () => { renders++; },
    getAppApi: () => ({
      getAgenticGitStatus: async ({ workspaceId }) => ({ ok: true, isRepo: true, branch: workspaceId, files }),
      getAgenticGitDiff: query => new Promise(resolve => { pendingDiff = { query, finish: resolve }; })
    })
  });
  async function select(filePath, workspaceId = 'one') {
    state.agenticWorkspaceId = workspaceId;
    state.agenticGitDiffPath = state.agenticReviewDiffPath = filePath;
    pendingDiff = null;
    const done = api.refreshAgenticGit();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert(pendingDiff?.query.workspaceId === workspaceId && pendingDiff?.query.path === filePath,
      'the IPC request must read the file and workspace chosen by the user');
    return { done, finish: pendingDiff.finish };
  }

  const a = await select(first);
  const b = await select(second);
  a.finish({ ok: true, diff: '+obsolete-selection' });
  await a.done;
  assert(state.agenticGitBusy && !api.renderAgenticGitView(true).includes('obsolete-selection'),
    'an older response must not finish the current request or display its diff under a different filename');
  b.finish({ ok: true, diff: '@@ -1 +1 @@\n-old\n+<current>' });
  await b.done;
  const preview = api.renderAgenticDiffPreview(true);
  assert(!state.agenticGitBusy && preview.includes('src/two &amp; three.ts') && preview.includes('+&lt;current&gt;'),
    'the preview must pair the exact escaped path and escaped patch of the latest selection');
  assert(api.renderAgenticReviewGit(true).includes('+&lt;current&gt;')
    && !api.renderAgenticReviewGit(true, { inlinePreview: false }).includes('+&lt;current&gt;'),
    'only inline reviews should duplicate the selected patch next to the file list');
  const previousRenders = renders;
  const background = api.refreshAgenticGit({ render: true, diffOnly: true, background: true });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert(renders === previousRenders && api.renderAgenticDiffPreview(true).includes('+&lt;current&gt;'),
    'a background refresh must leave the selected patch visible while Git is reading');
  pendingDiff.finish({ ok: false, error: 'current read failed' });
  await background;
  assert(renders === previousRenders + 1 && !api.renderAgenticDiffPreview(true).includes('+&lt;current&gt;')
    && state.agenticGitError === 'current read failed', 'a failed background read must replace stale content in one render');

  const oldWorkspace = await select(first);
  const currentWorkspace = await select(first, 'two');
  currentWorkspace.finish({ ok: true, diff: '+current-workspace' });
  await currentWorkspace.done;
  oldWorkspace.finish({ ok: false, error: 'obsolete-workspace-error' });
  await oldWorkspace.done;
  assert(!state.agenticGitError && api.renderAgenticDiffPreview(true).includes('+current-workspace'),
    'a delayed failure in another workspace must not replace a current file with the same path');

  const aggregate = await select('');
  aggregate.finish({ ok: true, diff: 'diff --git a/first.ts b/first.ts\n+all-files-marker' });
  await aggregate.done;
  assert(api.renderAgenticDiffPreview(true).includes('all-files-marker'), 'the unselected dock must show the workspace patch');
  state.agenticGitDiffPath = state.agenticReviewDiffPath = first;
  assert(!api.renderAgenticDiffPreview(true).includes('all-files-marker')
    && !api.renderAgenticGitView(true).includes('all-files-marker'), 'an aggregate patch must never appear under a selected path');
  const untracked = await select(fresh);
  untracked.finish({ ok: true, diff: '' });
  await untracked.done;
  assert(api.renderAgenticDiffPreview(true).includes('추적되지 않은') && api.renderAgenticGitView(true).includes('추적되지 않은'),
    'the preview and changes panel must explain why an untracked file has no Git patch');
}

async function checkGitActions(tempRoot) {
  const { createAgenticGit } = loadRendererModule(path.resolve(__dirname, '..', '..'), 'renderer/features/agentic/git.ts');
  const root = path.join(tempRoot, 'Workspace with spaces');
  fs.mkdirSync(root);
  const nested = path.join(root, 'nested');
  const workspaceRoot = (workspaceId) => workspaceId === 'nested' ? nested : root;
  const state: any = { agenticWorkspaceId: 'root' };
  const api = createAgenticGit({
    state, esc: String, escAttr: String, formatNumber: String, render: () => undefined,
    addWorkspaceOpenEvent: () => undefined,
    getAppApi: () => ({
      getAgenticGitStatus: ({ workspaceId }) => getGitStatus(workspaceRoot(workspaceId)),
      getAgenticGitDiff: ({ workspaceId, ...options }) => getGitDiff(workspaceRoot(workspaceId), options),
      initAgenticGitRepository: ({ workspaceId }) => initGitRepository(workspaceRoot(workspaceId), { explicit: true, confirmation: 'git init' }),
      runAgenticGitAction: ({ workspaceId, ...options }) => executeGitAction(workspaceRoot(workspaceId), options)
    })
  });
  await api.refreshAgenticGit();
  assert(api.renderAgenticGitView(true).includes('data-agentic-git-init'), 'a new workspace must offer initialization');
  await api.initSelectedAgenticGitRepository();
  assert(!state.agenticGitError && state.agenticGitStatus?.isRepo, 'initialization must refresh the changes panel');
  git(root, ['config', 'user.name', 'Git Actions Smoke']);
  git(root, ['config', 'user.email', 'git-actions-smoke@example.invalid']);
  git(root, ['config', 'commit.gpgSign', 'false']);
  git(root, ['config', 'core.hooksPath', path.join(tempRoot, 'no-hooks')]);

  const file = 'first-commit.txt';
  fs.writeFileSync(path.join(root, file), 'content\n');
  await api.refreshAgenticGit();
  const button = (action, all = false, filePath = '') => ({ getAttribute: (name) => ({
    'data-agentic-git-action': action, 'data-agentic-git-all': all ? 'true' : null, 'data-agentic-git-path': filePath
  })[name] || null });
  state.agenticGitCommitMessage = 'First commit';
  await api.runSelectedAgenticGitAction(button('commit'));
  assert(state.agenticGitError.includes(file), `commit without staged changes must show Git's stdout: ${state.agenticGitError}`);
  assert(state.agenticGitCommitMessage === 'First commit', 'a failed commit must keep the message for retry');
  assert(!api.renderAgenticGitView(true).includes('diff를 불러오지 못했습니다.'), 'a failed commit must not be presented as a failed diff');
  await api.runSelectedAgenticGitAction(button('stage', true));
  assert(state.agenticGitStatus?.counts?.staged === 1, 'the changes panel must show the staged file');
  await api.runSelectedAgenticGitAction(button('commit'));
  assert(git(root, ['log', '-1', '--format=%s']).trim() === 'First commit' && !state.agenticGitError,
    'committing after staging must create the first commit and clear the error');

  const literal = '[ab].txt';
  const neighbor = 'a.txt';
  fs.writeFileSync(path.join(root, literal), 'before\n');
  fs.writeFileSync(path.join(root, neighbor), 'before\n');
  git(root, ['add', '--all']);
  git(root, ['commit', '--quiet', '-m', 'bracket names']);
  fs.writeFileSync(path.join(root, literal), 'literal-only\n');
  fs.writeFileSync(path.join(root, neighbor), 'neighbor-only\n');
  state.agenticGitDiffPath = literal;
  await api.refreshAgenticGit();
  const literalPreview = api.renderAgenticDiffPreview(true);
  assert(literalPreview.includes('+literal-only') && !literalPreview.includes('neighbor-only'),
    'a real filename containing pathspec metacharacters must show only that file');
  await api.runSelectedAgenticGitAction(button('stage', false, literal));
  assert(state.agenticGitStatus.files.find(row => row.path === literal)?.staged
    && !state.agenticGitStatus.files.find(row => row.path === neighbor)?.staged,
    'staging one visible file must not stage its pathspec neighbors');
  state.agenticGitScope = 'staged';
  await api.refreshAgenticGit({ diffOnly: true });
  assert(api.renderAgenticDiffPreview(true).includes('+literal-only'), 'the staged preview must show the actual index patch');
  await api.runSelectedAgenticGitAction(button('unstage', false, literal));
  assert(state.agenticGitStatus.counts.staged === 0 && state.agenticGitStatus.counts.unstaged === 2,
    'unstaging the file must leave both working-tree edits intact');

  git(root, ['config', 'status.showUntrackedFiles', 'normal']);
  fs.mkdirSync(path.join(root, 'brand-new'));
  for (const name of ['one.txt', 'two.txt']) fs.writeFileSync(path.join(root, 'brand-new', name), name);
  await api.refreshAgenticGit();
  const names = state.agenticGitStatus.files.filter(row => row.untracked).map(row => row.path);
  assert(names.includes('brand-new/one.txt') && names.includes('brand-new/two.txt') && !names.includes('brand-new/'),
    'new directories must expose each untracked file in the actual picker');
  const backend = sshBackend(root);
  const ssh = await getSshGitStatus({ backend });
  assert(ssh.files.filter(row => row.untracked).map(row => row.path).join() === names.join(),
    'the SSH Git command must enumerate the same individual untracked paths as the local adapter');
  const lastRun = await getSshGitDiff({ backend, options: { scope: 'last_run', path: 'a.txt' } });
  assert(lastRun.ok && lastRun.diff.includes('+neighbor-only') && lastRun.note === 'last_run_baseline_unavailable_using_HEAD',
    'the SSH adapter must disclose that the returned patch compares with HEAD');
  await api.runSelectedAgenticGitAction(button('stage', false, 'brand-new/one.txt'));
  assert(state.agenticGitStatus.files.find(row => row.path === 'brand-new/one.txt')?.staged
    && state.agenticGitStatus.files.find(row => row.path === 'brand-new/two.txt')?.untracked,
    'staging a new file must leave its sibling untracked');

  fs.mkdirSync(nested);
  state.agenticWorkspaceId = 'nested';
  await api.refreshAgenticGit();
  const view = api.renderAgenticGitView(true);
  assert(view.includes(state.agenticGitStatus.parentRepoRoot) && view.includes('저장소 루트를 작업 공간으로'), 'a nested workspace must explain how to open its Git repository');
  assert(!view.includes('data-agentic-git-init'), 'a nested workspace must not offer to initialize over its parent repository');
}

async function checkWorkspaceTransitions(tempRoot) {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const { createAgenticGit } = loadRendererModule(repoRoot, 'renderer/features/agentic/git.ts');
  const { createAgenticWorkspace } = loadRendererModule(repoRoot, 'renderer/features/agentic/workspace.ts');
  const state: any = {};
  const select = createAgenticWorkspace({
    state, transcript: {}, modelService: {}, storage: { saveStoredAgenticWorkspaceId() {} }
  }).applyAgenticWorkspaceSelection;
  const roots = {};
  for (const id of ['index', 'tree']) {
    const location = roots[id] = path.join(tempRoot, id);
    fs.mkdirSync(location);
    git(location, ['init', '--quiet']);
    fs.writeFileSync(path.join(location, 'same.txt'), 'base\n');
    git(location, ['add', 'same.txt']);
    git(location, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false',
      '-c', 'core.hooksPath=' + path.join(tempRoot, 'no-hooks'), 'commit', '--quiet', '-m', 'base']);
    fs.writeFileSync(path.join(location, 'same.txt'), id + '-change\n');
    if (id === 'index') git(location, ['add', 'same.txt']);
  }
  let rejectStatus;
  let slow = false;
  const gitView = createAgenticGit({
    state, esc: String, escAttr: String, formatNumber: String, render() {},
    getAppApi: () => ({
      getAgenticGitStatus: ({ workspaceId }) => slow ? new Promise((_resolve, reject) => { rejectStatus = reject; })
        : getGitStatus(roots[workspaceId]),
      getAgenticGitDiff: ({ workspaceId, ...options }) => getGitDiff(roots[workspaceId], options)
    })
  });
  await select({ id: 'index' });
  await gitView.refreshAgenticGit();
  assert(gitView.renderAgenticDiffPreview(true).includes('+index-change'), 'an initially staged-only workspace must show its index patch');
  await select({ id: 'tree' });
  await gitView.refreshAgenticGit();
  assert(gitView.renderAgenticDiffPreview(true).includes('+tree-change'),
    'a new unstaged-only workspace must show its own worktree patch after a staged-only workspace');
  state.agenticGitDiffPath = state.agenticReviewDiffPath = 'same.txt';
  state.agenticGitScope = 'staged';
  await select({ id: 'tree' });
  await gitView.refreshAgenticGit();
  assert(state.agenticGitScope === 'staged' && state.agenticGitDiffPath === 'same.txt' && !state.agenticGitDiff.diff,
    'reopening the same workspace must preserve the explicitly selected file and scope even when the patch is empty');
  await select({ id: 'index' });
  await gitView.refreshAgenticGit();
  state.agenticGitScope = 'unstaged';
  await select({ id: 'index' });
  await gitView.refreshAgenticGit();
  assert(state.agenticGitScope === 'unstaged' && !state.agenticGitDiffPath && !state.agenticGitDiff.diff,
    'reopening the workspace must retain an explicit aggregate Worktree view');

  slow = true;
  const outdated = gitView.refreshAgenticGit();
  await select({ id: 'tree' });
  await select({ id: 'index' });
  rejectStatus(new Error('obsolete same-id rejection'));
  await outdated;
  assert(!state.agenticGitError && !state.agenticGitStatus && !state.agenticGitBusy,
    'an old request must stay invalid after A to B to A even before another Git request begins');
}

async function main() {
  checkStatusRecords();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-git-diff-smoke-'));
  for (const format of ['sha1', 'sha256']) await checkRepository(tempRoot, format);
  await checkRenderer();
  await checkRendererSelections();
  await checkWorkspaceTransitions(tempRoot);
  await checkGitActions(tempRoot);
  console.log(JSON.stringify({ ok: true, formats: ['sha1', 'sha256'], checks: ['unborn', 'tracked-edits-since-head', 'legacy-scope', 'old-run-workspace-label', 'unicode', 'rename', 'case', 'workspace-boundary', 'invalid-ref', 'truncation', 'renderer-errors', 'selection-races', 'workspace-scope', 'background-refresh', 'untracked-preview', 'untracked-siblings', 'literal-path-actions', 'ssh-scope', 'init-stage-commit'] }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exitCode = 1;
});
