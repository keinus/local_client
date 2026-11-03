const crypto = require('node:crypto');

const TOOLSETS = {
  tool_selection: {
    name: 'tool_selection',
    description: 'Load optional built-in toolsets for the current task.',
    tools: ['toolset_select']
  },
  rag: {
    name: 'rag',
    description: 'Local Wiki/RAG retrieval tools.',
    tools: ['rag_retrieve', 'rag_retrieve_page', 'wiki_search', 'wiki_search_docs', 'wiki_search_chunks', 'wiki_read_chunk', 'wiki_read_neighbors', 'wiki_get_doc', 'wiki_list_docs', 'rag_check_evidence']
  },
  conversation: {
    name: 'conversation',
    description: 'Current chat conversation context tools.',
    tools: ['conversation_context']
  },
  memory: {
    name: 'memory',
    description: 'Agentic long-term memory tools.',
    tools: ['memory']
  },
  session_search: {
    name: 'session_search',
    description: 'Agentic session search and history tools.',
    tools: ['session_search', 'session_read']
  },
  file: {
    name: 'file',
    description: 'Workspace-scoped file read/search/write tools.',
    tools: ['read_file', 'read_source', 'read_tool_result', 'search_files', 'write_file', 'patch']
  },
  terminal: {
    name: 'terminal',
    description: 'Approval-gated workspace command execution tools.',
    tools: ['terminal', 'process']
  },
  todo: {
    name: 'todo',
    description: 'Agent-local task planning and state tracking.',
    tools: ['todo', 'verification_plan']
  },
  skills: {
    name: 'skills',
    description: 'Local skill discovery and progressive disclosure tools.',
    tools: ['skills_list', 'skill_view', 'skill_manage']
  },
  clarify: {
    name: 'clarify',
    description: 'Controlled clarifying question tool.',
    tools: ['clarify']
  },
  code_execution: {
    name: 'code_execution',
    description: 'Small local code execution helper for tool orchestration.',
    tools: ['execute_code']
  },
  delegation: {
    name: 'delegation',
    description: 'Child agent delegation tools.',
    tools: ['delegate_task']
  },
  cronjob: {
    name: 'cronjob',
    description: 'Scheduled agentic run tools.',
    tools: ['cronjob']
  },
  kanban: {
    name: 'kanban',
    description: 'Dispatcher board tools.',
    tools: ['kanban_show', 'kanban_list', 'kanban_complete', 'kanban_block', 'kanban_heartbeat', 'kanban_comment', 'kanban_create', 'kanban_link', 'kanban_unblock']
  },
  git: {
    name: 'git',
    description: 'Workspace Git status, diff, commit, push, PR, and managed worktree tools. Repository initialization is intentionally not exposed.',
    tools: ['git_status', 'git_diff', 'git_log', 'git_stage', 'git_unstage', 'git_revert', 'git_commit', 'git_push', 'git_pr_create', 'git_worktree_list', 'git_worktree_create', 'git_worktree_remove']
  },
  mcp: {
    name: 'mcp',
    description: 'Configured MCP resources, prompts, and deferred server tools.',
    tools: ['tool_search', 'mcp_list_resources', 'mcp_read_resource', 'mcp_list_prompts', 'mcp_get_prompt']
  }
};

const TOOLSET_ALIASES = {
  default: ['rag', 'conversation'],
  base: ['rag', 'conversation'],
  workspace: ['file', 'memory', 'session_search'],
  act: ['file', 'terminal'],
  private_agent: ['file', 'git', 'terminal', 'todo', 'conversation', 'rag', 'memory', 'session_search', 'skills', 'code_execution', 'delegation', 'mcp', 'tool_selection'],
  'private-cli': ['file', 'terminal', 'git', 'todo', 'memory', 'session_search', 'skills', 'code_execution', 'delegation', 'cronjob', 'kanban', 'mcp'],
  'private-api-server': ['file', 'terminal', 'git', 'todo', 'memory', 'session_search', 'skills', 'code_execution', 'delegation', 'cronjob', 'mcp'],
  'private-acp': ['file', 'terminal', 'git', 'todo', 'memory', 'session_search', 'skills', 'code_execution', 'delegation', 'mcp'],
  files: ['file'],
  session: ['session_search'],
  cron: ['cronjob'],
  private_agent_legacy: ['rag', 'conversation', 'file', 'memory', 'session_search', 'terminal', 'delegation'],
  all: Object.keys(TOOLSETS)
};

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null || value === '') return [];
  return [value];
}

function optionSet(value) {
  return new Set(asArray(value).map((name) => String(name || '').trim()).filter(Boolean));
}

function resolveToolsetNames(input, options: any = {}) {
  const requested = asArray(input).map((name) => String(name || '').trim()).filter(Boolean);
  const queue = requested.length || Array.isArray(input) ? requested.slice() : ['default'];
  const out = [];
  const seen = new Set();
  const availableToolsets = optionSet(options.availableToolsets || options.available_toolsets);
  while (queue.length) {
    const name = String(queue.shift() || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    if (TOOLSET_ALIASES[name]) {
      queue.unshift(...TOOLSET_ALIASES[name]);
      continue;
    }
    if (name.startsWith('mcp:')) {
      if (availableToolsets.has(name) || options.allowDynamicMcp === true || options.allow_dynamic_mcp === true) {
        out.push(name);
        continue;
      }
      throw new Error(`unknown_toolset:${name}`);
    }
    if (!TOOLSETS[name]) throw new Error(`unknown_toolset:${name}`);
    out.push(name);
  }
  return out;
}

function resolveAllowedToolNames(input, availableToolNames, options: any = {}) {
  const available = new Set(asArray(availableToolNames).map((name) => String(name || '').trim()).filter(Boolean));
  const names = resolveToolsetNames(input, options);
  const toolsetForTool = typeof options.toolsetForTool === 'function' ? options.toolsetForTool : null;
  const allowed = [];
  for (const toolsetName of names) {
    const declared = TOOLSETS[toolsetName]?.tools || [];
    for (const toolName of declared) {
      if (!available.has(toolName) || allowed.includes(toolName)) continue;
      allowed.push(toolName);
    }
    if (toolsetForTool && (toolsetName === 'mcp' || toolsetName.startsWith('mcp:'))) {
      if (toolsetName.startsWith('mcp:') && available.has('tool_search') && !allowed.includes('tool_search')) {
        allowed.push('tool_search');
      }
      for (const toolName of available) {
        const entryToolset = toolsetForTool(toolName);
        if (toolsetName === 'mcp') {
          if (entryToolset === 'mcp' || String(entryToolset || '').startsWith('mcp:')) {
            if (!allowed.includes(toolName)) allowed.push(toolName);
          }
          continue;
        }
        if (entryToolset === toolsetName && !allowed.includes(toolName)) allowed.push(toolName);
      }
    }
  }
  return allowed;
}

function getAvailableToolsets(availableToolNames = []) {
  const available = new Set(asArray(availableToolNames).map((name) => String(name || '').trim()).filter(Boolean));
  return Object.values(TOOLSETS).map((toolset: any) => ({
    name: toolset.name,
    description: toolset.description,
    tools: toolset.tools.filter((toolName) => available.has(toolName)),
    declaredTools: toolset.tools.slice()
  }));
}

function toolsetHash(input, availableToolNames = []) {
  const names = resolveAllowedToolNames(input, availableToolNames);
  return crypto.createHash('sha256').update(JSON.stringify(names)).digest('hex');
}

module.exports = {
  TOOLSETS,
  TOOLSET_ALIASES,
  resolveToolsetNames,
  resolveAllowedToolNames,
  getAvailableToolsets,
  toolsetHash
};
