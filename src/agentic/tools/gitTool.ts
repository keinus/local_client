const { requestApproval } = require('../approvalStore');
const {
  getGitStatus,
  getGitDiff,
  getGitLog,
  listGitWorktrees
} = require('../gitService');
const { createBackendGitTools } = require('./backendGitTool');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters
    }
  };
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
      summary: gitActionSummary(action, input),
      replay: {
        operation: 'git_action',
        input: {
          ...input,
          action
        }
      }
    }
  });
  return {
    ok: false,
    approval_required: true,
    approvalId: approval.id,
    operation: 'git_action',
    action
  };
}

function gitActionSummary(action, input: any = {}) {
  const paths = Array.isArray(input.paths) ? input.paths : Array.isArray(input.files) ? input.files : [input.path || input.file].filter(Boolean);
  if (action === 'commit') return `git commit: ${String(input.message || '').slice(0, 120)}`;
  if (action === 'push') return 'git push';
  if (action === 'create_pr') return 'gh pr create';
  if (action === 'create_worktree') return `git worktree add: ${String(input.name || input.base || input.baseRef || 'HEAD')}`;
  if (action === 'remove_worktree') return `git worktree remove: ${String(input.path || input.targetPath || '')}`;
  if (paths.length) return `git ${action}: ${paths.join(', ')}`;
  return `git ${action}: all`;
}

function createGitTools(options: any = {}) {
  if (options.workspaceBackend?.kind === 'ssh') return createBackendGitTools(options);
  const dataRoot = options.dataRoot;
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();

  function requireWorkspace() {
    if (!workspaceRoot || !workspaceId) throw new Error('workspace_required');
  }

  function approval(action, input, ctx: any = {}) {
    requireWorkspace();
    return approvalRequired(dataRoot, workspaceId, sessionId, action, input || {}, ctx);
  }

  const pathSelection = {
    path: { type: 'string', description: 'Single workspace-relative path.' },
    paths: { type: 'array', items: { type: 'string' }, description: 'Workspace-relative paths.' },
    all: { type: 'boolean', description: 'Apply to all applicable files when no path is supplied.' }
  };

  return {
    git_status: {
      toolset: 'git',
      readOnly: true,
      spec: toolSpec('git_status', 'Inspect current Git branch, upstream, dirty counts, and changed files for the selected workspace. Does not initialize repositories.', {
        type: 'object',
        properties: {},
        additionalProperties: false
      }),
      async execute() {
        requireWorkspace();
        return await getGitStatus(workspaceRoot);
      }
    },
    git_diff: {
      toolset: 'git',
      readOnly: true,
      spec: toolSpec('git_diff', 'Read a Git diff for unstaged, staged, branch, HEAD/all, or last_run fallback scope.', {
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
      async execute(input: any = {}) {
        requireWorkspace();
        return await getGitDiff(workspaceRoot, input);
      }
    },
    git_log: {
      toolset: 'git',
      readOnly: true,
      spec: toolSpec('git_log', 'Read recent Git commit history for the selected workspace.', {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 50 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        requireWorkspace();
        return await getGitLog(workspaceRoot, input);
      }
    },
    git_worktree_list: {
      toolset: 'git',
      readOnly: true,
      spec: toolSpec('git_worktree_list', 'List Git worktrees for the selected workspace.', {
        type: 'object',
        properties: {},
        additionalProperties: false
      }),
      async execute() {
        requireWorkspace();
        return await listGitWorktrees(workspaceRoot);
      }
    },
    git_stage: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_stage', 'Stage selected files or all changes. Requires user approval.', {
        type: 'object',
        properties: pathSelection,
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('stage', input, ctx);
      }
    },
    git_unstage: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_unstage', 'Unstage selected files or all staged changes. Requires user approval.', {
        type: 'object',
        properties: pathSelection,
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('unstage', input, ctx);
      }
    },
    git_revert: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_revert', 'Discard tracked working-tree changes for selected files or all tracked files. Requires user approval. Does not remove untracked files.', {
        type: 'object',
        properties: pathSelection,
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('revert', input, ctx);
      }
    },
    git_commit: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_commit', 'Create a Git commit from currently staged changes. Requires user approval.', {
        type: 'object',
        properties: {
          message: { type: 'string' }
        },
        required: ['message'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('commit', input, ctx);
      }
    },
    git_push: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_push', 'Push the current branch or supplied remote/branch. Requires user approval.', {
        type: 'object',
        properties: {
          remote: { type: 'string' },
          branch: { type: 'string' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('push', input, ctx);
      }
    },
    git_pr_create: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_pr_create', 'Create a GitHub pull request with gh pr create. Requires user approval and GitHub CLI authentication.', {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          base: { type: 'string' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('create_pr', input, ctx);
      }
    },
    git_worktree_create: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_worktree_create', 'Create a managed Git worktree under the Agentic private home. Requires user approval.', {
        type: 'object',
        properties: {
          name: { type: 'string' },
          base: { type: 'string' },
          baseRef: { type: 'string' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('create_worktree', input, ctx);
      }
    },
    git_worktree_remove: {
      toolset: 'git',
      mutates: true,
      spec: toolSpec('git_worktree_remove', 'Remove a managed Agentic Git worktree. Requires user approval.', {
        type: 'object',
        properties: {
          path: { type: 'string' },
          targetPath: { type: 'string' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return approval('remove_worktree', input, ctx);
      }
    }
  };
}

module.exports = {
  createGitTools
};
