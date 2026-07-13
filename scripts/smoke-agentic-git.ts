/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const {
  runGit,
  getGitStatus,
  getGitDiff,
  executeGitAction,
  initGitRepository
} = require('../src/agentic/gitService');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

async function expectReject(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(String(err.message || '').includes(code), `expected ${code}, got ${err.message}`);
    return;
  }
  throw new Error(`expected rejection ${code}`);
}

function gitAvailable() {
  const result = spawnSync('git', ['--version'], {
    encoding: 'utf8',
    windowsHide: true
  });
  return result.status === 0;
}

async function main() {
  if (!gitAvailable()) {
    console.log(JSON.stringify({ ok: true, skipped: 'git_unavailable' }));
    return;
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-git-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'note.txt'), 'alpha\n', 'utf8');

  const before = await getGitStatus(workspaceRoot);
  assert(before.ok === false && before.code === 'git_repo_required', 'non-repo status should not initialize Git');
  assert(!fs.existsSync(path.join(workspaceRoot, '.git')), 'git status must not create .git');
  await expectReject(initGitRepository(workspaceRoot, { explicit: false, confirmation: 'git init' }), 'git_init_requires_explicit_user_command');
  assert(!fs.existsSync(path.join(workspaceRoot, '.git')), 'implicit init rejection must not create .git');

  const initialized = await initGitRepository(workspaceRoot, { explicit: true, confirmation: 'git init' });
  assert(initialized.ok === true && fs.existsSync(path.join(workspaceRoot, '.git')), 'explicit init should create .git');
  await runGit(workspaceRoot, ['config', 'user.email', 'agentic-smoke@example.local']);
  await runGit(workspaceRoot, ['config', 'user.name', 'Agentic Smoke']);
  await runGit(workspaceRoot, ['add', 'note.txt']);
  const firstCommit: any = await runGit(workspaceRoot, ['commit', '-m', 'initial commit']);
  assert(firstCommit.ok === true, `initial commit failed: ${firstCommit.stderr}`);

  const nestedWorkspaceRoot = path.join(workspaceRoot, 'nested-workspace');
  fs.mkdirSync(nestedWorkspaceRoot, { recursive: true });
  const nestedStatus = await getGitStatus(nestedWorkspaceRoot);
  assert(nestedStatus.ok === false && nestedStatus.code === 'git_repo_outside_workspace' && nestedStatus.canInit === false, 'parent Git repositories must not be treated as the selected workspace repository');
  const nestedInit = await initGitRepository(nestedWorkspaceRoot, { explicit: true, confirmation: 'git init' });
  assert(nestedInit.ok === false && nestedInit.code === 'git_repo_outside_workspace', 'git init must not create a nested repository under an out-of-scope parent repository');
  assert(!fs.existsSync(path.join(nestedWorkspaceRoot, '.git')), 'parent repository rejection must not create a nested .git directory');

  fs.writeFileSync(path.join(workspaceRoot, 'note.txt'), 'alpha\nbeta\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'new.txt'), 'new\n', 'utf8');
  const dirty = await getGitStatus(workspaceRoot);
  assert(dirty.ok === true && dirty.clean === false, 'status should detect dirty repo');
  assert(dirty.counts.unstaged >= 1 && dirty.counts.untracked >= 1, 'status should count unstaged and untracked files');
  const diff = await getGitDiff(workspaceRoot, { scope: 'unstaged', path: 'note.txt' });
  assert(diff.ok === true && diff.diff.includes('+beta'), 'git_diff should include unstaged file change');

  const stage = await executeGitAction(workspaceRoot, { action: 'stage', path: 'note.txt' }, { dataRoot, workspaceId: 'smoke' });
  assert(stage.ok === true, `git stage failed: ${stage.stderr}`);
  let staged = await getGitStatus(workspaceRoot);
  assert(staged.files.some((row) => row.path === 'note.txt' && row.staged), 'stage action should stage selected file');
  const unstage = await executeGitAction(workspaceRoot, { action: 'unstage', path: 'note.txt' }, { dataRoot, workspaceId: 'smoke' });
  assert(unstage.ok === true, `git unstage failed: ${unstage.stderr}`);
  staged = await getGitStatus(workspaceRoot);
  assert(staged.files.some((row) => row.path === 'note.txt' && !row.staged && row.unstaged), 'unstage action should unstage selected file');

  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'agentic-git-smoke',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, executeMode: 'allow' }
    },
    toolsets: ['git'],
    agenticConfig: {
      approvals: { alwaysAllow: true }
    }
  });
  const names = registry.names();
  assert(names.includes('git_status') && names.includes('git_diff') && names.includes('git_stage'), 'git toolset should expose Git tools');
  assert(!names.includes('git_init'), 'git toolset must not expose git_init');
  const toolStatus = await registry.execute('git_status', {});
  assert(toolStatus.ok === true && toolStatus.isRepo === true, 'git_status tool should read repo state');
  const pending = await registry.execute('git_stage', { path: 'note.txt' });
  assert(pending.approval_required === true && pending.operation === 'git_action', 'git_stage should request approval');
  assert(listPendingApprovals(dataRoot, workspace.id).some((row) => row.id === pending.approvalId), 'git approval should be stored');
  const approved = await decideApproval(dataRoot, pending.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(approved.decision?.execution?.ok === true, 'approved git action should replay successfully');
  const afterApproval = await getGitStatus(workspaceRoot);
  assert(afterApproval.files.some((row) => row.path === 'note.txt' && row.staged), 'approved git stage should modify index');

  const terminalRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'agentic-git-smoke-terminal',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, executeMode: 'allow' }
    },
    toolsets: ['terminal'],
    agenticConfig: {
      approvals: { alwaysAllow: true }
    }
  });
  const terminal = await terminalRegistry.execute('terminal', { command: 'git init' });
  assert(terminal.ok === false && terminal.error === 'git_init_requires_explicit_user_command', 'terminal git init should be blocked even when execution is allowed');

  console.log(JSON.stringify({ ok: true, files: afterApproval.files.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
