const crypto = require('node:crypto');

const TOOLSETS = {
  rag: {
    name: 'rag',
    description: 'Local Wiki/RAG retrieval tools.',
    tools: ['rag_retrieve', 'wiki_search', 'wiki_search_docs', 'wiki_search_chunks', 'wiki_read_chunk', 'wiki_read_neighbors', 'wiki_get_doc', 'raw_search_sources']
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
    tools: ['session_search']
  },
  file: {
    name: 'file',
    description: 'Workspace-scoped file read/search/write tools.',
    tools: ['read_file', 'read_tool_result', 'search_files', 'write_file', 'patch']
  },
  terminal: {
    name: 'terminal',
    description: 'Approval-gated workspace command execution tools.',
    tools: ['terminal', 'process']
  },
  todo: {
    name: 'todo',
    description: 'Agent-local task planning and state tracking.',
    tools: ['todo']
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
  docs: {
    name: 'docs',
    description: 'Offline file-based Agentic documentation tools.',
    tools: ['docs_list', 'docs_search', 'docs_read']
  }
};

const TOOLSET_ALIASES = {
  default: ['rag', 'conversation'],
  base: ['rag', 'conversation'],
  workspace: ['file', 'memory', 'session_search'],
  act: ['file', 'terminal'],
  private_agent: ['rag', 'conversation', 'docs', 'file', 'terminal', 'todo', 'memory', 'session_search', 'skills', 'code_execution', 'delegation'],
  'private-cli': ['docs', 'file', 'terminal', 'todo', 'memory', 'session_search', 'skills', 'code_execution', 'delegation', 'cronjob', 'kanban'],
  'private-api-server': ['docs', 'file', 'terminal', 'todo', 'memory', 'session_search', 'skills', 'code_execution', 'delegation', 'cronjob'],
  'private-acp': ['docs', 'file', 'terminal', 'todo', 'memory', 'session_search', 'skills', 'code_execution', 'delegation'],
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

function resolveToolsetNames(input) {
  const requested = asArray(input).map((name) => String(name || '').trim()).filter(Boolean);
  const queue = requested.length ? requested.slice() : ['default'];
  const out = [];
  const seen = new Set();
  while (queue.length) {
    const name = String(queue.shift() || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    if (TOOLSET_ALIASES[name]) {
      queue.unshift(...TOOLSET_ALIASES[name]);
      continue;
    }
    if (!TOOLSETS[name]) throw new Error(`unknown_toolset:${name}`);
    out.push(name);
  }
  return out;
}

function resolveAllowedToolNames(input, availableToolNames) {
  const available = new Set(asArray(availableToolNames).map((name) => String(name || '').trim()).filter(Boolean));
  const names = resolveToolsetNames(input);
  const allowed = [];
  for (const toolsetName of names) {
    for (const toolName of TOOLSETS[toolsetName].tools) {
      if (!available.has(toolName) || allowed.includes(toolName)) continue;
      allowed.push(toolName);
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
