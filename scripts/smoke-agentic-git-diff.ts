/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { getGitStatus, getGitDiff, executeGitAction, initGitRepository } = require('../src/agentic/gitService');
const { parseShortStatus } = require('../src/agentic/gitStatus');
const { loadRendererModule } = require('./renderer-module-runtime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', input: '', windowsHide: true });
  assert(result.status === 0, `git ${args.join(' ')}: ${result.stderr || result.error}`);
  return result.stdout;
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
  }
  const branch = await getGitDiff(root, { scope: 'branch' });
  assert(branch.ok && branch.diff === '', `${format}: an unborn branch has no committed diff`);
  assert(git(root, ['status', '--porcelain']).includes('AM note.txt'), 'read-only diff must not change the index');
  git(root, ['add', 'note.txt']);
  git(root, ['commit', '--quiet', '-m', 'initial']);
  const invalid = await getGitDiff(root, { scope: 'branch', base: 'missing-smoke-ref' });
  assert(!invalid.ok && invalid.stderr, 'invalid refs must remain errors after HEAD exists');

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
  const api = createAgenticGit({
    state, esc: String, escAttr: String, formatNumber: String, render: () => undefined,
    getAppApi: () => ({
      getAgenticGitStatus: async () => ({ ok: true, isRepo: true, files: [] }),
      getAgenticGitDiff: async () => { if (result instanceof Error) throw result; return result; }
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
  git(root, ['config', 'status.showUntrackedFiles', 'all']);

  const file = 'first-commit.txt';
  fs.writeFileSync(path.join(root, file), 'content\n');
  await api.refreshAgenticGit();
  const button = (action, all = false) => ({ getAttribute: (name) => ({
    'data-agentic-git-action': action, 'data-agentic-git-all': all ? 'true' : null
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

  fs.mkdirSync(nested);
  state.agenticWorkspaceId = 'nested';
  await api.refreshAgenticGit();
  const view = api.renderAgenticGitView(true);
  assert(view.includes(state.agenticGitStatus.parentRepoRoot) && view.includes('저장소 루트를 작업 공간으로'), 'a nested workspace must explain how to open its Git repository');
  assert(!view.includes('data-agentic-git-init'), 'a nested workspace must not offer to initialize over its parent repository');
}

async function main() {
  checkStatusRecords();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-git-diff-smoke-'));
  for (const format of ['sha1', 'sha256']) await checkRepository(tempRoot, format);
  await checkRenderer();
  await checkGitActions(tempRoot);
  console.log(JSON.stringify({ ok: true, formats: ['sha1', 'sha256'], checks: ['unborn', 'unicode', 'rename', 'case', 'workspace-boundary', 'invalid-ref', 'truncation', 'renderer-errors', 'init-stage-commit'] }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exitCode = 1;
});
