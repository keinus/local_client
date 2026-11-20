const path = require('node:path');
const { parseShortStatus } = require('../gitStatus');
const { unbornHeadEmptyTree } = require('../gitService');
const { shQuote, isRemoteConnectionLoss, remoteOperationAmbiguous } = require('./sshWorkspaceBackend');

function normalizePathspecs(input: any = {}) {
  const source = Array.isArray(input.paths) ? input.paths : Array.isArray(input.files) ? input.files : [input.path || input.file].filter(Boolean);
  return [...new Set<string>(source.map((value) => {
    const file = String(value || '');
    if (path.posix.isAbsolute(file) || file === '..' || file.startsWith('../') || file.includes('/../')) throw new Error('git_path_escape');
    if (file === '.git' || file.startsWith('.git/')) throw new Error('git_internal_path_not_allowed');
    return file;
  }).filter(Boolean))];
}

async function readGit(input, args) {
  await input.backend.ensureReady(input.signal);
  return input.backend.exec({ command: `git ${args.map(shQuote).join(' ')} </dev/null`, cwd: '.',
    timeoutMs: input.options?.timeoutMs || 30000, maxOutputBytes: input.options?.maxChars || 120000, readOnly: true }, input.signal);
}

async function hasWorkspaceRepository(input) {
  const probe = await readGit(input, ['rev-parse', '--show-toplevel']);
  if (!probe.ok) return false;
  if (String(probe.stdout || '').split(/\r?\n/)[0].trim() !== input.backend.root) throw new Error('git_repo_outside_workspace');
  return true;
}

async function getSshGitStatus(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, code: 'git_repo_required', error: 'git_repo_required', canInit: true };
  const branch = await readGit(input, ['branch', '--show-current']);
  const status = await readGit(input, ['status', '--porcelain=v1', '-z', '--branch', '--untracked-files=all']);
  if (!status.ok) return { ok: false, isRepo: true, error: status.stderr || 'git_status_failed' };
  const firstRecord = String(status.stdout || '').split('\0')[0];
  const files = parseShortStatus(status.stdout);
  return { ok: true, isRepo: true, branch: String(branch.stdout || '').trim(),
    branchLine: firstRecord.startsWith('## ') ? firstRecord.slice(3) : '', files, clean: files.length === 0,
    counts: { files: files.length, staged: files.filter((file) => file.staged).length,
      unstaged: files.filter((file) => file.unstaged).length, untracked: files.filter((file) => file.untracked).length, dirty: files.length } };
}

async function getSshGitDiff(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, code: 'git_repo_required', error: 'git_repo_required' };
  const options = input.options || {};
  const scope = String(options.scope || 'unstaged').trim().toLowerCase();
  const fromHead = ['head', 'all', 'last_run'].includes(scope);
  const args = ['diff', '--no-color'];
  if (scope === 'staged') args.push('--cached');
  if (fromHead) args.push('HEAD');
  if (scope === 'branch') args.push(String(options.base || options.baseRef || 'HEAD'));
  const paths = normalizePathspecs(options);
  args.push('--', ...paths);
  let result = await readGit(input, args);
  let note = scope === 'last_run' ? 'last_run_baseline_unavailable_using_HEAD' : '';
  if (fromHead && !result.ok) {
    const emptyTree = await unbornHeadEmptyTree(probe => readGit(input, probe));
    if (emptyTree) {
      result = await readGit(input, ['diff', '--no-color', emptyTree, '--', ...paths]);
      note = 'unborn_HEAD_using_empty_tree';
    }
  }
  return { ok: result.ok, isRepo: true, scope, diff: result.stdout || '', stderr: result.stderr || '', truncated: false, note };
}

async function listSshGitWorktrees(input: any = {}) {
  const result: any = await input.backend.exec({
    command: "git rev-parse --show-toplevel >/dev/null 2>&1 && git worktree list --porcelain",
    cwd: '.',
    timeoutMs: 15000,
    maxOutputBytes: 120000,
    readOnly: true
  }, input.signal);
  if (!result.ok) return { ok: false, isRepo: false, code: 'git_repo_required', worktrees: [] };
  const worktrees = [];
  let current: any = null;
  for (const line of String(result.stdout || '').split(/\r?\n/)) {
    if (!line.trim()) {
      if (current) worktrees.push(current);
      current = null;
      continue;
    }
    const [key, ...rest] = line.split(' ');
    const value = rest.join(' ');
    if (key === 'worktree') {
      if (current) worktrees.push(current);
      current = { path: value, head: '', branch: '', detached: false, bare: false };
    } else if (current && key === 'HEAD') current.head = value;
    else if (current && key === 'branch') current.branch = value.replace(/^refs\/heads\//, '');
    else if (current && key === 'detached') current.detached = true;
    else if (current && key === 'bare') current.bare = true;
  }
  if (current) worktrees.push(current);
  return { ok: true, isRepo: true, repoRoot: input.backend.root, worktrees };
}

async function runSshGitAction(input: any = {}) {
  const options = input.options && typeof input.options === 'object' ? input.options : {};
  const action = String(options.action || '').trim().toLowerCase();
  const paths = normalizePathspecs(options);
  let command = '';
  const pathArgs = paths.map(shQuote).join(' ');
  if (action === 'stage') command = options.all === true ? 'git add -A' : `git add -- ${pathArgs}`;
  else if (action === 'unstage') command = options.all === true ? 'git reset -- HEAD' : `git reset -- HEAD -- ${pathArgs}`;
  else if (action === 'revert') command = options.all === true ? 'git restore --worktree .' : `git restore --worktree -- ${pathArgs}`;
  else if (action === 'commit') {
    const message = String(options.message || '').trim();
    if (!message) throw new Error('git_commit_message_required');
    command = `git commit -m ${shQuote(message)}`;
  } else if (action === 'push') {
    const remote = String(options.remote || '').trim();
    const branch = String(options.branch || '').trim();
    command = `git push${remote ? ` ${shQuote(remote)}` : ''}${branch ? ` ${shQuote(branch)}` : ''}`;
  } else {
    throw new Error(`ssh_git_action_unsupported:${action}`);
  }
  let result: any;
  try {
    result = await input.backend.exec({ command, cwd: '.', timeoutMs: 120000, maxOutputBytes: 120000 }, input.signal);
  } catch (err) {
    if (isRemoteConnectionLoss(err)) throw remoteOperationAmbiguous(err);
    throw err;
  }
  return {
    ...result,
    action,
    error: result.ok ? '' : String(result.stderr || 'git_action_failed')
  };
}

async function initSshGitRepository(input: any = {}) {
  const result: any = await input.backend.exec({ command: 'git init', cwd: '.', timeoutMs: 30000, maxOutputBytes: 60000 }, input.signal);
  return { ...result, initialized: result.ok === true };
}

module.exports = {
  getSshGitStatus,
  getSshGitDiff,
  listSshGitWorktrees,
  runSshGitAction,
  initSshGitRepository
};
