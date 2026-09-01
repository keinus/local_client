const { createBackendGitTools, normalizePathspecs } = require('../tools/backendGitTool');
const { shQuote, isRemoteConnectionLoss, remoteOperationAmbiguous } = require('./sshWorkspaceBackend');

function remoteGitTools(input: any = {}) {
  return createBackendGitTools({
    dataRoot: input.dataRoot,
    workspaceId: input.workspace?.id,
    workspaceBackend: input.backend,
    sessionId: input.sessionId || 'renderer_git'
  });
}

async function getSshGitStatus(input: any = {}) {
  return await remoteGitTools(input).git_status.execute({}, { signal: input.signal });
}

async function getSshGitDiff(input: any = {}) {
  return await remoteGitTools(input).git_diff.execute(input.options || {}, { signal: input.signal });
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
