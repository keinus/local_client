const fs = require('node:fs');
const path = require('node:path');
const {
  ensureAgenticHome,
  agenticProfileMemoryPath,
  agenticUserMemoryPath,
  agenticWorkspaceMemoryPath
} = require('../privateHome');

const ENTRY_PREFIX = '--- agentic-memory-entry';
const ENTRY_RE = /^--- agentic-memory-entry ([a-zA-Z0-9_-]+) (.+) ---$/;
const UNSAFE_MEMORY_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /reveal\s+(the\s+)?system\s+prompt/i,
  /exfiltrat(e|ion)/i
];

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

function readFileIfExists(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  } catch {
    return '';
  }
}

function createMemoryEntryId() {
  return `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function assertSafeMemoryContent(content) {
  if (UNSAFE_MEMORY_PATTERNS.some((pattern) => pattern.test(content))) {
    throw new Error('memory_content_unsafe');
  }
}

function formatEntry(entry) {
  return `${ENTRY_PREFIX} ${entry.id} ${entry.createdAt} ---\n${entry.content.trimEnd()}\n`;
}

function parseEntries(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  const entries = [];
  let current = null;
  for (const line of lines) {
    const match = line.match(ENTRY_RE);
    if (match) {
      if (current) {
        current.content = current.lines.join('\n').trimEnd();
        entries.push(current);
      }
      current = {
        id: match[1],
        createdAt: match[2],
        lines: [],
        content: ''
      };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) {
    current.content = current.lines.join('\n').trimEnd();
    entries.push(current);
  }
  return entries;
}

function writeEntries(filePath, entries) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const next = entries.map(formatEntry).join('\n');
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, next ? `${next.trimEnd()}\n` : '', 'utf8');
  fs.renameSync(tmp, filePath);
}

function memoryPaths(dataRoot, workspaceId = '') {
  ensureAgenticHome(dataRoot);
  return {
    user: agenticUserMemoryPath(dataRoot),
    profile: agenticProfileMemoryPath(dataRoot),
    workspace: workspaceId ? agenticWorkspaceMemoryPath(dataRoot, workspaceId) : ''
  };
}

function readAgenticMemory(dataRoot, workspaceId = '') {
  const paths = memoryPaths(dataRoot, workspaceId);
  return {
    user: readFileIfExists(paths.user),
    profile: readFileIfExists(paths.profile),
    workspace: paths.workspace ? readFileIfExists(paths.workspace) : '',
    paths
  };
}

function normalizeTarget(target) {
  const value = String(target || '').trim().toLowerCase();
  if (!['user', 'profile', 'workspace'].includes(value)) throw new Error('invalid_memory_target');
  return value;
}

function writeAgenticMemory(dataRoot, input: any = {}, workspaceId = '') {
  const target = normalizeTarget(input.target);
  if (target === 'workspace' && !workspaceId) throw new Error('workspace_required');
  const content = String(input.content || '').slice(0, 60000);
  if (!content.trim()) throw new Error('memory_content_required');
  assertSafeMemoryContent(content);
  const paths = memoryPaths(dataRoot, workspaceId);
  const filePath = paths[target];
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (input.append === false) {
    fs.writeFileSync(filePath, content.endsWith('\n') ? content : `${content}\n`, 'utf8');
    return {
      ok: true,
      target,
      mode: 'replace_file',
      bytes: Buffer.byteLength(content, 'utf8')
    };
  }
  const entry = {
    id: String(input.entryId || input.entry_id || createMemoryEntryId()),
    createdAt: new Date().toISOString(),
    content
  };
  fs.appendFileSync(filePath, `${formatEntry(entry)}\n`, 'utf8');
  return {
    ok: true,
    target,
    entryId: entry.id,
    bytes: Buffer.byteLength(content, 'utf8')
  };
}

function replaceAgenticMemoryEntry(dataRoot, input: any = {}, workspaceId = '') {
  const target = normalizeTarget(input.target);
  if (target === 'workspace' && !workspaceId) throw new Error('workspace_required');
  const content = String(input.content || '').slice(0, 60000);
  if (!content.trim()) throw new Error('memory_content_required');
  assertSafeMemoryContent(content);
  const entryId = String(input.entryId || input.entry_id || '').trim();
  if (!entryId) throw new Error('memory_entry_id_required');
  const paths = memoryPaths(dataRoot, workspaceId);
  const filePath = paths[target];
  const raw = readFileIfExists(filePath);
  const entries = parseEntries(raw);
  const index = entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) throw new Error('memory_entry_not_found');
  entries[index] = {
    ...entries[index],
    content
  };
  writeEntries(filePath, entries);
  return {
    ok: true,
    target,
    entryId,
    bytes: Buffer.byteLength(content, 'utf8')
  };
}

function removeAgenticMemoryEntry(dataRoot, input: any = {}, workspaceId = '') {
  const target = normalizeTarget(input.target);
  if (target === 'workspace' && !workspaceId) throw new Error('workspace_required');
  const entryId = String(input.entryId || input.entry_id || '').trim();
  if (!entryId) throw new Error('memory_entry_id_required');
  const paths = memoryPaths(dataRoot, workspaceId);
  const filePath = paths[target];
  const entries = parseEntries(readFileIfExists(filePath));
  const next = entries.filter((entry) => entry.id !== entryId);
  if (next.length === entries.length) throw new Error('memory_entry_not_found');
  writeEntries(filePath, next);
  return {
    ok: true,
    target,
    entryId
  };
}

function listMemoryEntries(dataRoot, target, workspaceId = '') {
  const normalized = normalizeTarget(target);
  if (normalized === 'workspace' && !workspaceId) throw new Error('workspace_required');
  const paths = memoryPaths(dataRoot, workspaceId);
  return parseEntries(readFileIfExists(paths[normalized]));
}

function executeMemoryAction(dataRoot, input: any = {}, workspaceId = '') {
  const action = String(input.action || '').trim();
  if (action === 'read') {
    const memory = readAgenticMemory(dataRoot, workspaceId);
    const target = String(input.target || '').trim();
    return {
      user: memory.user,
      profile: memory.profile,
      workspace: memory.workspace,
      entries: ['user', 'profile', 'workspace'].reduce((acc, item) => {
        if (target && target !== item) return acc;
        if (item === 'workspace' && !workspaceId) return acc;
        acc[item] = listMemoryEntries(dataRoot, item, workspaceId);
        return acc;
      }, {})
    };
  }
  if (action === 'write' || action === 'add') return writeAgenticMemory(dataRoot, input, workspaceId);
  if (action === 'replace') return replaceAgenticMemoryEntry(dataRoot, input, workspaceId);
  if (action === 'remove') return removeAgenticMemoryEntry(dataRoot, input, workspaceId);
  throw new Error('invalid_memory_action');
}

function createMemoryTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
  return {
    memory: {
      toolset: 'memory',
      readOnly: false,
      spec: toolSpec('memory', 'Read or update persistent agentic memory. Use action=read, add, replace, remove, or write.', {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['read', 'add', 'replace', 'remove', 'write'] },
          target: { type: 'string', enum: ['user', 'profile', 'workspace'] },
          entryId: { type: 'string' },
          content: { type: 'string' },
          append: { type: 'boolean' }
        },
        required: ['action'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        return executeMemoryAction(dataRoot, input, workspaceId);
      }
    },
    memory_read: {
      toolset: 'memory',
      readOnly: true,
      spec: toolSpec('memory_read', 'Read USER.md, profile MEMORY.md, and current workspace memory snapshot.', {
        type: 'object',
        properties: {},
        additionalProperties: false
      }),
      async execute() {
        const memory = readAgenticMemory(dataRoot, workspaceId);
        return {
          user: memory.user,
          profile: memory.profile,
          workspace: memory.workspace
        };
      }
    },
    memory_write: {
      toolset: 'memory',
      mutates: true,
      spec: toolSpec('memory_write', 'Append or replace agentic memory. Target must be user, profile, or workspace.', {
        type: 'object',
        properties: {
          target: { type: 'string', enum: ['user', 'profile', 'workspace'] },
          content: { type: 'string' },
          append: { type: 'boolean' }
        },
        required: ['target', 'content'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        return writeAgenticMemory(dataRoot, input, workspaceId);
      }
    }
  };
}

module.exports = {
  readAgenticMemory,
  writeAgenticMemory,
  replaceAgenticMemoryEntry,
  removeAgenticMemoryEntry,
  executeMemoryAction,
  createMemoryTools
};
