const path = require('node:path');
const { statusPreview, RECORD_LIMIT } = require('../gitStatus');
const { unbornHeadEmptyTree } = require('../gitService');
const {
  normalizePathspecs, literalPaths, readGitHistory, readGitCommit, readFileDiff, upstreamInfo,
  safeBaseRef, gitActionArgs, runGitActionCommand, parseGitWorktrees, autoCommit
} = require('../gitManagement');
const { shQuote, isRemoteConnectionLoss, remoteOperationAmbiguous } = require('./sshWorkspaceBackend');

async function readGit(input, args, options: any = {}) {
  const maxOutputBytes = Math.max(1000, Math.min(120000, Number(options.maxChars) || 120000));
  const prefixLimit = options.fullRecords ? RECORD_LIMIT : maxOutputBytes;
  // The SSH transport keeps the tail for terminal output. Git records need the prefix.
  const chunks = [];
  let bytes = 0;
  const result = await input.backend.exec({
    command: `git ${args.map(shQuote).join(' ')} </dev/null`, cwd: '.', timeoutMs: 30000, maxOutputBytes, readOnly: true,
    onStdout(chunk) {
      if (bytes < prefixLimit) chunks.push(chunk.subarray(0, prefixLimit - bytes));
      bytes += chunk.length;
    }
  }, input.signal);
  if (!chunks.length) return result;
  return { ...result, stdout: Buffer.concat(chunks).toString('utf8'), truncated: bytes > prefixLimit };
}

async function hasWorkspaceRepository(input) {
  await input.backend.ensureReady(input.signal);
  const probe = await readGit(input, ['rev-parse', '--show-toplevel']);
  if (!probe.ok) return false;
  if (String(probe.stdout || '').split(/\r?\n/)[0].trim() !== input.backend.root) throw new Error('git_repo_outside_workspace');
  return true;
}

async function getSshGitStatus(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, code: 'git_repo_required', error: 'git_repo_required', canInit: true };
  const [branch, head, status, tracking] = await Promise.all([
    readGit(input, ['branch', '--show-current']),
    readGit(input, ['rev-parse', '--verify', 'HEAD']),
    readGit(input, ['status', '--porcelain=v1', '-z', '--branch', '--untracked-files=all'], { fullRecords: true }),
    upstreamInfo(readGit.bind(null, input))
  ]);
  if (!status.ok) return { ok: false, isRepo: true, error: status.stderr || 'git_status_failed' };
  const firstRecord = String(status.stdout || '').split('\0')[0];
  const preview = statusPreview(status, 120000);
  const { files } = preview;
  return { ok: true, isRepo: true, branch: String(branch.stdout || '').trim() || 'detached',
    sha: String(head.stdout || '').trim(), ...tracking, ...preview,
    branchLine: firstRecord.startsWith('## ') ? firstRecord.slice(3) : '', clean: files.length === 0 && !preview.truncated,
    counts: { files: files.length, staged: files.filter((file) => file.staged).length,
      unstaged: files.filter((file) => file.unstaged).length, untracked: files.filter((file) => file.untracked).length, dirty: files.length } };
}

async function getSshGitHistory(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, error: 'git_repo_required' };
  return readGitHistory(readGit.bind(null, input), input.options);
}

async function getSshGitCommit(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, error: 'git_repo_required' };
  return readGitCommit(readGit.bind(null, input), input.options);
}

async function getSshGitDiff(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, code: 'git_repo_required', error: 'git_repo_required' };
  const options = input.options || {};
  const scope = String(options.scope || 'unstaged').trim().toLowerCase();
  const paths = normalizePathspecs(options);
  if (scope === 'commit' || scope === 'untracked') {
    return readFileDiff(readGit.bind(null, input), options, scope, paths, async file => {
      const target = await input.backend.resolvePath(file, 'read', { regularFile: true, signal: input.signal });
      if (target.canonicalPath !== path.posix.join(input.backend.root, file)) throw new Error('git_path_not_allowed');
    });
  }
  const fromHead = ['head', 'all', 'last_run'].includes(scope);
  const args = ['diff', '--no-color', '--no-ext-diff', '--no-textconv'];
  if (scope === 'staged') args.push('--cached');
  if (fromHead) args.push('HEAD');
  if (scope === 'branch') args.push(safeBaseRef(String(options.base || options.baseRef || 'HEAD')));
  args.push('--', ...literalPaths(paths));
  let result = await readGit(input, args, options);
  let note = scope === 'last_run' ? 'last_run_baseline_unavailable_using_HEAD' : '';
  if (fromHead && !result.ok) {
    const emptyTree = await unbornHeadEmptyTree(probe => readGit(input, probe));
    if (emptyTree) {
      result = await readGit(input, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', emptyTree, '--', ...literalPaths(paths)], options);
      note = 'unborn_HEAD_using_empty_tree';
    }
  }
  return { ok: result.ok, isRepo: true, scope, diff: result.stdout || '', stderr: result.stderr || '', truncated: !!result.truncated, note };
}

async function listSshGitWorktrees(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, code: 'git_repo_required', worktrees: [] };
  const result = await readGit(input, ['worktree', 'list', '--porcelain', '-z']);
  return { ok: result.ok, isRepo: true, repoRoot: input.backend.root,
    worktrees: parseGitWorktrees(result.stdout), stderr: result.stderr || '' };
}

async function runSshGitAction(input: any = {}) {
  if (!await hasWorkspaceRepository(input)) return { ok: false, isRepo: false, error: 'git_repo_required' };
  const options = input.options && typeof input.options === 'object' ? input.options : {};
  const action = String(options.action || '').trim().toLowerCase();
  const paths = normalizePathspecs(options);
  const read = readGit.bind(null, input);
  let args = await gitActionArgs(read, action, options, paths);
  if (action === 'commit') {
    const message = String(options.message || '').trim();
    if (!message) throw new Error('git_commit_message_required');
    args = ['commit', '-m', message.slice(0, 4000)];
  }
  if (!args && action !== 'auto_commit') throw new Error(`ssh_git_action_unsupported:${action}`);
  const write = command => input.backend.exec({
    command: `git ${command.map(shQuote).join(' ')} </dev/null`, cwd: '.', timeoutMs: 120000, maxOutputBytes: 120000
  }, input.signal);
  let result: any;
  try {
    if (action === 'auto_commit') return await autoCommit(read, write, options, input.generateCommitMessage);
    result = await runGitActionCommand(read, write, action, options, args);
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
  getSshGitHistory,
  getSshGitCommit,
  getSshGitDiff,
  listSshGitWorktrees,
  runSshGitAction,
  initSshGitRepository
};
