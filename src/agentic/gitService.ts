const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ensureAgenticHome, assertInsideAgenticHome } = require('./privateHome');
const { parseShortStatus } = require('./gitStatus');

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_OUTPUT_CHARS = 120000;
const MANAGED_WORKTREE_NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function compactText(value, maxChars = MAX_OUTPUT_CHARS) {
  const text = String(value || '');
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text: `${text.slice(0, Math.max(1, maxChars - 3))}...`,
    truncated: true
  };
}

function runProcess(command, args, cwd, options: any = {}) {
  const timeoutMs = Math.max(1000, Math.min(300000, Number(options.timeoutMs || DEFAULT_TIMEOUT_MS)));
  const maxChars = Math.max(1000, Math.min(MAX_OUTPUT_CHARS, Number(options.maxChars || MAX_OUTPUT_CHARS)));
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, Array.isArray(args) ? args.map(String) : [], {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env
      });
    } catch (err) {
      resolve({
        ok: false,
        exitCode: -1,
        stdout: '',
        stderr: String(err?.message || err || 'spawn_failed'),
        error: String(err?.code || err?.message || 'spawn_failed')
      });
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // Ignore process exit races.
      }
      const out = compactText(stdout, maxChars);
      const err = compactText(stderr, maxChars);
      resolve({
        ok: false,
        exitCode: null,
        signal: 'timeout',
        timeoutMs,
        stdout: out.text,
        stderr: err.text || 'command_timeout',
        truncated: out.truncated || err.truncated,
        error: 'command_timeout'
      });
    }, timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      // Keep one extra character so compactText can detect truncation even
      // after later chunks have been discarded. Preserve the diff headers.
      stdout = (stdout + String(chunk || '')).slice(0, maxChars + 1);
    });
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + String(chunk || '')).slice(0, maxChars + 1);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        exitCode: -1,
        stdout: '',
        stderr: String(err?.message || err || 'spawn_failed'),
        error: String(err?.code || err?.message || 'spawn_failed')
      });
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const out = compactText(stdout, maxChars);
      const err = compactText(stderr, maxChars);
      resolve({
        ok: code === 0,
        exitCode: code,
        signal: signal || '',
        stdout: out.text,
        stderr: err.text,
        truncated: out.truncated || err.truncated
      });
    });
  });
}

function runGit(workspaceRoot, args, options: any = {}) {
  const root = path.resolve(String(workspaceRoot || ''));
  if (!root) throw new Error('workspace_required');
  return runProcess('git', Array.isArray(args) ? args : [], root, options);
}

function runGh(workspaceRoot, args, options: any = {}) {
  const root = path.resolve(String(workspaceRoot || ''));
  if (!root) throw new Error('workspace_required');
  return runProcess('gh', Array.isArray(args) ? args : [], root, options);
}

function oneLine(value) {
  return String(value || '').split(/\r?\n/)[0]?.trim() || '';
}

function normalizeGitPath(value) {
  const file = String(value || '');
  return process.platform === 'win32' ? file.replaceAll('\\', '/') : file;
}

function normalizePathspecs(input: any = {}) {
  const raw = Array.isArray(input.paths) ? input.paths : Array.isArray(input.files) ? input.files : [input.path || input.file].filter(Boolean);
  const out = [];
  for (const item of raw) {
    const file = normalizeGitPath(item);
    if (!file) continue;
    if (path.isAbsolute(file) || /^[A-Za-z]:/.test(file)) throw new Error('git_path_absolute_not_allowed');
    if (file === '..' || file.startsWith('../') || file.includes('/../')) throw new Error('git_path_escape');
    if (file === '.git' || file.startsWith('.git/')) throw new Error('git_internal_path_not_allowed');
    out.push(file);
  }
  return [...new Set(out)];
}

function nonRepoResult(extra: any = {}) {
  return {
    ok: false,
    isRepo: false,
    code: 'git_repo_required',
    error: 'git_repo_required',
    canInit: true,
    ...extra
  };
}

function isGitUnavailable(result: any = {}) {
  const text = `${result.error || ''} ${result.stderr || ''}`.toLowerCase();
  return text.includes('enoent') || text.includes('not found') || text.includes('not recognized');
}

async function probeRepoRoot(workspaceRoot) {
  const workspace = path.resolve(String(workspaceRoot || ''));
  const result: any = await runGit(workspace, ['rev-parse', '--show-toplevel'], { timeoutMs: 10000, maxChars: 20000 });
  if (!result.ok) return { repoRoot: null, result };
  const repoRoot = path.resolve(oneLine(result.stdout));
  // Resolve actual directory names on Windows without weakening the boundary
  // check for genuinely different repositories or case-sensitive filesystems.
  if (fs.realpathSync.native(repoRoot) !== fs.realpathSync.native(workspace)) {
    return {
      repoRoot: null,
      outsideWorkspaceRoot: repoRoot,
      result: {
        ...result,
        ok: false,
        error: 'git_repo_outside_workspace',
        stderr: `Git repository root is outside the selected workspace: ${repoRoot}`
      }
    };
  }
  return { repoRoot, result };
}

async function resolveRepoRoot(workspaceRoot) {
  const probe = await probeRepoRoot(workspaceRoot);
  return probe.repoRoot;
}

async function requireRepo(workspaceRoot) {
  const repoRoot = await resolveRepoRoot(workspaceRoot);
  if (!repoRoot) return null;
  return repoRoot;
}

function countStatusFiles(files) {
  const counts = {
    files: files.length,
    staged: 0,
    unstaged: 0,
    untracked: 0,
    dirty: 0
  };
  for (const file of files) {
    if (file.staged) counts.staged += 1;
    if (file.unstaged) counts.unstaged += 1;
    if (file.untracked) counts.untracked += 1;
  }
  counts.dirty = counts.staged + counts.unstaged + counts.untracked;
  return counts;
}

async function upstreamInfo(repoRoot) {
  const upstream: any = await runGit(repoRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { timeoutMs: 10000, maxChars: 20000 });
  if (!upstream.ok) return { upstream: '', ahead: 0, behind: 0 };
  const ref = oneLine(upstream.stdout);
  const counts: any = await runGit(repoRoot, ['rev-list', '--left-right', '--count', `${ref}...HEAD`], { timeoutMs: 10000, maxChars: 20000 });
  const parts = oneLine(counts.stdout).split(/\s+/).map((value) => Number(value || 0));
  return {
    upstream: ref,
    behind: Number.isFinite(parts[0]) ? parts[0] : 0,
    ahead: Number.isFinite(parts[1]) ? parts[1] : 0
  };
}

async function getGitStatus(workspaceRoot) {
  const probe = await probeRepoRoot(workspaceRoot);
  const repoRoot = probe.repoRoot;
  if (!repoRoot && isGitUnavailable(probe.result)) {
    return {
      ok: false,
      isRepo: false,
      code: 'git_unavailable',
      error: 'git_unavailable',
      canInit: false,
      stderr: probe.result?.stderr || probe.result?.error || ''
    };
  }
  if (!repoRoot && probe.outsideWorkspaceRoot) {
    return nonRepoResult({
      code: 'git_repo_outside_workspace',
      error: 'git_repo_outside_workspace',
      canInit: false,
      parentRepoRoot: probe.outsideWorkspaceRoot,
      stderr: probe.result?.stderr || ''
    });
  }
  if (!repoRoot) return nonRepoResult({ stderr: probe.result?.stderr || '' });
  const [branch, sha, shortStatus, upstream] = await Promise.all([
    runGit(repoRoot, ['branch', '--show-current'], { timeoutMs: 10000, maxChars: 20000 }),
    runGit(repoRoot, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 10000, maxChars: 20000 }),
    runGit(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { timeoutMs: 10000, maxChars: 60000 }),
    upstreamInfo(repoRoot)
  ]);
  if (!(shortStatus as any).ok) {
    return { ok: false, isRepo: true, repoRoot, error: 'git_status_failed', stderr: (shortStatus as any).stderr || '', files: [] };
  }
  const files = parseShortStatus((shortStatus as any).stdout || '');
  const counts = countStatusFiles(files);
  return {
    ok: true,
    isRepo: true,
    repoRoot,
    branch: oneLine((branch as any).stdout) || 'detached',
    sha: oneLine((sha as any).stdout),
    upstream: upstream.upstream,
    ahead: upstream.ahead,
    behind: upstream.behind,
    clean: counts.dirty === 0 && !(shortStatus as any).truncated,
    truncated: (shortStatus as any).truncated === true,
    counts,
    files
  };
}

async function defaultBranchBase(repoRoot) {
  const upstream = await upstreamInfo(repoRoot);
  if (upstream.upstream) return upstream.upstream;
  for (const candidate of ['origin/main', 'origin/master', 'main', 'master']) {
    const exists: any = await runGit(repoRoot, ['rev-parse', '--verify', candidate], { timeoutMs: 8000, maxChars: 20000 });
    if (exists.ok) return candidate;
  }
  return 'HEAD';
}

async function unbornHeadEmptyTree(repoRoot) {
  const options = { timeoutMs: 10000, maxChars: 20000 };
  const head: any = await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD'], options);
  if (head.ok) return '';
  const symbolic: any = await runGit(repoRoot, ['symbolic-ref', '--quiet', 'HEAD'], options);
  if (!symbolic.ok) return '';
  const ref: any = await runGit(repoRoot, ['show-ref', '--verify', '--quiet', oneLine(symbolic.stdout)], options);
  if (ref.exitCode !== 1) return '';
  // Without -w this computes the repository's SHA-1/SHA-256 empty tree ID
  // without writing objects or changing the index.
  const empty: any = await runGit(repoRoot, ['hash-object', '-t', 'tree', '--stdin'], options);
  return empty.ok ? oneLine(empty.stdout) : '';
}

async function getGitDiff(workspaceRoot, input: any = {}) {
  const repoRoot = await requireRepo(workspaceRoot);
  if (!repoRoot) return nonRepoResult();
  const scope = String(input.scope || 'unstaged').trim().toLowerCase();
  const paths = normalizePathspecs(input);
  const maxChars = Math.max(1000, Math.min(MAX_OUTPUT_CHARS, Number(input.maxChars || input.max_chars || 60000)));
  let args;
  let baseRef = String(input.baseRef || input.base || '').trim();
  let note = '';
  const emptyTree = ['branch', 'head', 'last_run', 'all'].includes(scope) ? await unbornHeadEmptyTree(repoRoot) : '';
  if (scope === 'staged') {
    args = ['diff', '--cached', '--no-color', '--'];
  } else if (scope === 'branch') {
    if (emptyTree) {
      args = ['diff', '--no-color', emptyTree, emptyTree, '--'];
      note = 'unborn_branch_no_commits';
    } else {
      baseRef = baseRef || await defaultBranchBase(repoRoot);
      args = ['diff', '--no-color', `${baseRef}...HEAD`, '--'];
    }
  } else if (scope === 'head' || scope === 'last_run' || scope === 'all') {
    args = ['diff', '--no-color', emptyTree || 'HEAD', '--'];
    if (emptyTree) note = 'unborn_HEAD_using_empty_tree';
    else if (scope === 'last_run') note = 'last_run_baseline_unavailable_using_HEAD';
  } else {
    args = ['diff', '--no-color', '--'];
  }
  args.push(...paths);
  const result: any = await runGit(repoRoot, args, { timeoutMs: 30000, maxChars });
  return {
    ok: result.ok,
    isRepo: true,
    repoRoot,
    scope,
    baseRef,
    paths,
    diff: result.stdout || '',
    stderr: result.stderr || '',
    exitCode: result.exitCode,
    truncated: result.truncated === true,
    note
  };
}

async function getGitLog(workspaceRoot, input: any = {}) {
  const repoRoot = await requireRepo(workspaceRoot);
  if (!repoRoot) return nonRepoResult();
  const limit = Math.max(1, Math.min(50, Math.floor(Number(input.limit || 12) || 12)));
  const result: any = await runGit(repoRoot, ['log', `-${limit}`, '--date=short', '--pretty=format:%h%x09%ad%x09%an%x09%s'], {
    timeoutMs: 15000,
    maxChars: 60000
  });
  const commits = String(result.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => {
    const [hash, date, author, ...subject] = line.split('\t');
    return { hash, date, author, subject: subject.join('\t') };
  });
  return {
    ok: result.ok,
    isRepo: true,
    repoRoot,
    commits,
    stderr: result.stderr || ''
  };
}

function actionSummary(action, paths, input: any = {}) {
  if (paths.length) return `${action}: ${paths.join(', ')}`;
  if (input.all === true || input.all === 'true') return `${action}: all`;
  return action;
}

async function listGitWorktrees(workspaceRoot) {
  const repoRoot = await requireRepo(workspaceRoot);
  if (!repoRoot) return nonRepoResult();
  const result: any = await runGit(repoRoot, ['worktree', 'list', '--porcelain'], { timeoutMs: 15000, maxChars: 60000 });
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
  return {
    ok: result.ok,
    isRepo: true,
    repoRoot,
    worktrees,
    stderr: result.stderr || ''
  };
}

function managedWorktreeRoot(dataRoot, workspaceId) {
  if (!dataRoot) throw new Error('data_root_required');
  const id = String(workspaceId || '').trim();
  if (!id) throw new Error('workspace_id_required');
  const home = ensureAgenticHome(dataRoot);
  return assertInsideAgenticHome(dataRoot, path.join(home.root, 'worktrees', id));
}

function managedWorktreePath(dataRoot, workspaceId, name) {
  const raw = String(name || '').trim() || `worktree-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  const safe = raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  if (!MANAGED_WORKTREE_NAME_RE.test(safe)) throw new Error('invalid_worktree_name');
  return assertInsideAgenticHome(dataRoot, path.join(managedWorktreeRoot(dataRoot, workspaceId), safe));
}

async function executeGitAction(workspaceRoot, input: any = {}, options: any = {}) {
  input = asObject(input);
  const action = String(input.action || input.operation || '').trim().toLowerCase();
  if (!action) throw new Error('git_action_required');
  if (action === 'init') throw new Error('git_init_requires_explicit_user_command');
  if (action === 'list_worktrees') return await listGitWorktrees(workspaceRoot);

  const repoRoot = await requireRepo(workspaceRoot);
  if (!repoRoot) return nonRepoResult({ action });
  const paths = normalizePathspecs(input);
  let result: any;
  if (action === 'stage') {
    const args = paths.length ? ['add', '--', ...paths] : ['add', '--all'];
    result = await runGit(repoRoot, args, { timeoutMs: 30000, maxChars: 60000 });
  } else if (action === 'unstage') {
    const args = paths.length ? ['restore', '--staged', '--', ...paths] : ['reset', '--'];
    result = await runGit(repoRoot, args, { timeoutMs: 30000, maxChars: 60000 });
  } else if (action === 'revert') {
    if (!paths.length && input.all !== true && input.all !== 'true') throw new Error('git_revert_path_or_all_required');
    const args = paths.length ? ['restore', '--worktree', '--', ...paths] : ['restore', '--worktree', '--', '.'];
    result = await runGit(repoRoot, args, { timeoutMs: 30000, maxChars: 60000 });
  } else if (action === 'commit') {
    const message = String(input.message || '').trim();
    if (!message) throw new Error('commit_message_required');
    result = await runGit(repoRoot, ['commit', '-m', message.slice(0, 4000)], { timeoutMs: 60000, maxChars: 60000 });
  } else if (action === 'push') {
    const remote = String(input.remote || '').trim();
    const branch = String(input.branch || '').trim();
    const args = ['push'];
    if (remote && branch) args.push(remote, branch);
    result = await runGit(repoRoot, args, { timeoutMs: 120000, maxChars: 60000 });
  } else if (action === 'create_pr') {
    const args = ['pr', 'create'];
    const title = String(input.title || '').trim();
    const body = String(input.body || '').trim();
    const base = String(input.base || '').trim();
    if (title) args.push('--title', title);
    if (body) args.push('--body', body);
    if (base) args.push('--base', base);
    if (!title && !body) args.push('--fill');
    result = await runGh(repoRoot, args, { timeoutMs: 120000, maxChars: 60000 });
    if (!result.ok && String(result.error || result.stderr || '').toLowerCase().includes('enoent')) {
      return { ok: false, action, code: 'gh_unavailable', error: 'gh_unavailable', stderr: result.stderr || '' };
    }
  } else if (action === 'create_worktree') {
    const baseRef = String(input.baseRef || input.base || 'HEAD').trim() || 'HEAD';
    const targetPath = input.targetPath
      ? assertInsideAgenticHome(options.dataRoot, input.targetPath)
      : managedWorktreePath(options.dataRoot, options.workspaceId, input.name);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    result = await runGit(repoRoot, ['worktree', 'add', targetPath, baseRef], { timeoutMs: 60000, maxChars: 60000 });
    return {
      ok: result.ok,
      action,
      repoRoot,
      path: targetPath,
      baseRef,
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      exitCode: result.exitCode
    };
  } else if (action === 'remove_worktree') {
    const targetPath = String(input.targetPath || input.path || '').trim();
    if (!targetPath) throw new Error('worktree_path_required');
    const resolved = assertInsideAgenticHome(options.dataRoot, targetPath);
    const managedRoot = managedWorktreeRoot(options.dataRoot, options.workspaceId);
    const rel = path.relative(managedRoot, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('managed_worktree_required');
    result = await runGit(repoRoot, ['worktree', 'remove', resolved], { timeoutMs: 60000, maxChars: 60000 });
  } else {
    throw new Error(`unsupported_git_action:${action}`);
  }

  return {
    ok: result.ok,
    action,
    summary: actionSummary(action, paths, input),
    repoRoot,
    paths,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    exitCode: result.exitCode
  };
}

async function initGitRepository(workspaceRoot, input: any = {}) {
  const explicit = input.explicit === true || input.explicit === 'true';
  const confirmation = String(input.confirmation || input.confirm || '').trim().toLowerCase();
  if (!explicit || confirmation !== 'git init') {
    throw new Error('git_init_requires_explicit_user_command');
  }
  const root = path.resolve(String(workspaceRoot || ''));
  const probe = await probeRepoRoot(root);
  if (probe.outsideWorkspaceRoot) {
    return {
      ok: false,
      initialized: false,
      code: 'git_repo_outside_workspace',
      error: 'git_repo_outside_workspace',
      parentRepoRoot: probe.outsideWorkspaceRoot,
      stderr: probe.result?.stderr || ''
    };
  }
  const existing = probe.repoRoot;
  if (existing) {
    return {
      ok: true,
      alreadyInitialized: true,
      repoRoot: existing,
      status: await getGitStatus(root)
    };
  }
  const result: any = await runGit(root, ['init'], { timeoutMs: 30000, maxChars: 60000 });
  if (!result.ok && isGitUnavailable(result)) {
    return {
      ok: false,
      initialized: false,
      code: 'git_unavailable',
      error: 'git_unavailable',
      stdout: result.stdout || '',
      stderr: result.stderr || result.error || '',
      exitCode: result.exitCode
    };
  }
  return {
    ok: result.ok,
    initialized: result.ok,
    repoRoot: result.ok ? (await resolveRepoRoot(root)) || root : '',
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    exitCode: result.exitCode,
    status: result.ok ? await getGitStatus(root) : null
  };
}

module.exports = {
  runGit,
  getGitStatus,
  getGitDiff,
  getGitLog,
  listGitWorktrees,
  executeGitAction,
  initGitRepository
};
