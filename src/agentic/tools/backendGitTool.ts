const path = require('node:path');
const { requestApproval } = require('../approvalStore');
const { shQuote } = require('../ssh/sshWorkspaceBackend');

function toolSpec(name, description, parameters) {
  return { type: 'function', function: { name, description, parameters } };
}

function normalizeGitPath(value) {
  const file = String(value || '').replaceAll('\\', '/').replace(/^"|"$/g, '').trim();
  if (!file) return '';
  if (path.posix.isAbsolute(file) || file === '..' || file.startsWith('../') || file.includes('/../')) throw new Error('git_path_escape');
  if (file === '.git' || file.startsWith('.git/')) throw new Error('git_internal_path_not_allowed');
  return file;
}

function normalizePathspecs(input: any = {}) {
  const source = Array.isArray(input.paths) ? input.paths : Array.isArray(input.files) ? input.files : [input.path || input.file].filter(Boolean);
  return [...new Set(source.map(normalizeGitPath).filter(Boolean))] as string[];
}

function parseShortStatus(stdout) {
  return String(stdout || '').split(/\r?\n/).filter(Boolean).map((line) => {
    const xy = line.slice(0, 2);
    const rawPath = line.length > 3 ? line.slice(3) : '';
    const arrowIndex = rawPath.indexOf(' -> ');
    const file = normalizeGitPath(arrowIndex >= 0 ? rawPath.slice(arrowIndex + 4) : rawPath);
    const originalPath = arrowIndex >= 0 ? normalizeGitPath(rawPath.slice(0, arrowIndex)) : '';
    const untracked = xy === '??';
    const staged = !untracked && xy[0] !== ' ' && xy[0] !== '?';
    const unstaged = !untracked && xy[1] !== ' ';
    return { path: file, originalPath, xy, staged, unstaged, untracked };
  });
}

function approvalRequired(dataRoot, workspaceId, sessionId, action, input, ctx: any = {}) {
  const approval = requestApproval(dataRoot, {
    workspaceId,
    sessionId: ctx.sessionId || sessionId,
    runId: ctx.runId || '',
    toolCallId: ctx.toolCallId || '',
    toolName: ctx.toolName || `git_${action}`,
    arguments: input,
    operation: 'git_action',
    request: {
      action,
      summary: `git ${action}`,
      replay: { operation: 'git_action', input: { ...input, action } }
    }
  });
  return { ok: false, approval_required: true, approvalId: approval.id, operation: 'git_action', action };
}

function createBackendGitTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const backend = options.workspaceBackend;
  const workspaceId = String(options.workspaceId || backend?.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();

  async function git(args, input: any = {}, signal?: AbortSignal) {
    await backend.ensureReady(signal);
    const command = `git ${args.map(shQuote).join(' ')}`;
    return await backend.exec({ command, cwd: '.', timeoutMs: input.timeoutMs || 30000, maxOutputBytes: input.maxChars || 120000, readOnly: true }, signal);
  }

  async function requireRepo(signal?: AbortSignal) {
    const probe: any = await git(['rev-parse', '--show-toplevel'], {}, signal);
    if (!probe.ok) return null;
    const root = String(probe.stdout || '').split(/\r?\n/)[0].trim();
    if (root !== backend.root) throw new Error('git_repo_outside_workspace');
    return root;
  }

  const pathSelection = {
    path: { type: 'string' },
    paths: { type: 'array', items: { type: 'string' } },
    all: { type: 'boolean' }
  };

  const approval = (action, input, ctx) => {
    normalizePathspecs(input);
    return approvalRequired(dataRoot, workspaceId, sessionId, action, input || {}, ctx);
  };

  return {
    git_status: {
      toolset: 'git',
      readOnly: true,
      spec: toolSpec('git_status', 'Inspect Git status on the active SSH workspace.', { type: 'object', properties: {}, additionalProperties: false }),
      async execute(input: any = {}, ctx: any = {}) {
        if (!await requireRepo(ctx.signal)) return { ok: false, isRepo: false, code: 'git_repo_required', error: 'git_repo_required', canInit: true };
        const branch: any = await git(['branch', '--show-current'], input, ctx.signal);
        const status: any = await git(['status', '--short', '--branch'], input, ctx.signal);
        if (!status.ok) return { ok: false, isRepo: true, error: status.stderr || 'git_status_failed' };
        const lines = String(status.stdout || '').split(/\r?\n/);
        const branchLine = lines[0]?.startsWith('## ') ? lines.shift().slice(3) : '';
        const files = parseShortStatus(lines.join('\n'));
        return {
          ok: true,
          isRepo: true,
          branch: String(branch.stdout || '').trim(),
          branchLine,
          files,
          clean: files.length === 0,
          counts: {
            files: files.length,
            staged: files.filter((file) => file.staged).length,
            unstaged: files.filter((file) => file.unstaged).length,
            untracked: files.filter((file) => file.untracked).length,
            dirty: files.length
          }
        };
      }
    },
    git_diff: {
      toolset: 'git',
      readOnly: true,
      spec: toolSpec('git_diff', 'Read a Git diff on the active SSH workspace.', {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['unstaged', 'staged', 'branch', 'head', 'all', 'last_run'] },
          path: { type: 'string' },
          paths: { type: 'array', items: { type: 'string' } },
          base: { type: 'string' },
          baseRef: { type: 'string' },
          maxChars: { type: 'integer', minimum: 1000, maximum: 120000 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        if (!await requireRepo(ctx.signal)) return { ok: false, isRepo: false, code: 'git_repo_required', error: 'git_repo_required' };
        const scope = String(input.scope || 'unstaged');
        const args = ['diff'];
        if (scope === 'staged') args.push('--cached');
        if (scope === 'head' || scope === 'all' || scope === 'last_run') args.push('HEAD');
        if (scope === 'branch') args.push(String(input.base || input.baseRef || 'HEAD'));
        const paths = normalizePathspecs(input);
        if (paths.length) args.push('--', ...paths);
        const result: any = await git(args, input, ctx.signal);
        return { ok: result.ok, isRepo: true, scope, diff: result.stdout || '', stderr: result.stderr || '', truncated: false };
      }
    },
    git_log: {
      toolset: 'git',
      readOnly: true,
      spec: toolSpec('git_log', 'Read recent Git commits on the active SSH workspace.', {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        if (!await requireRepo(ctx.signal)) return { ok: false, isRepo: false, code: 'git_repo_required', error: 'git_repo_required' };
        const limit = Math.max(1, Math.min(50, Number(input.limit || 20)));
        const result: any = await git(['log', `-${limit}`, '--pretty=format:%H%x09%h%x09%an%x09%aI%x09%s'], input, ctx.signal);
        const commits = String(result.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => {
          const [hash, shortHash, author, authoredAt, ...subject] = line.split('\t');
          return { hash, shortHash, author, authoredAt, subject: subject.join('\t') };
        });
        return { ok: result.ok, isRepo: true, commits, stderr: result.stderr || '' };
      }
    },
    git_stage: { toolset: 'git', mutates: true, spec: toolSpec('git_stage', 'Stage remote Git changes after approval.', { type: 'object', properties: pathSelection, additionalProperties: false }), execute: async (input: any = {}, ctx: any = {}) => approval('stage', input, ctx) },
    git_unstage: { toolset: 'git', mutates: true, spec: toolSpec('git_unstage', 'Unstage remote Git changes after approval.', { type: 'object', properties: pathSelection, additionalProperties: false }), execute: async (input: any = {}, ctx: any = {}) => approval('unstage', input, ctx) },
    git_revert: { toolset: 'git', mutates: true, spec: toolSpec('git_revert', 'Revert remote Git changes after approval.', { type: 'object', properties: pathSelection, additionalProperties: false }), execute: async (input: any = {}, ctx: any = {}) => approval('revert', input, ctx) },
    git_commit: { toolset: 'git', mutates: true, spec: toolSpec('git_commit', 'Commit staged remote Git changes after approval.', { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false }), execute: async (input: any = {}, ctx: any = {}) => approval('commit', input, ctx) },
    git_push: { toolset: 'git', mutates: true, spec: toolSpec('git_push', 'Push remote Git changes after approval.', { type: 'object', properties: { remote: { type: 'string' }, branch: { type: 'string' } }, additionalProperties: false }), execute: async (input: any = {}, ctx: any = {}) => approval('push', input, ctx) }
  };
}

module.exports = {
  createBackendGitTools,
  normalizeGitPath,
  normalizePathspecs,
  parseShortStatus
};
