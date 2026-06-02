const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { requestApproval } = require('../approvalStore');
const { assertPathAllowed } = require('../toolGuards');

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

function compactText(value, maxChars = 12000) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3))}...`;
}

function hashFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return '';
  }
}

function assertTextFile(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(4096);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (buffer.subarray(0, bytes).includes(0)) throw new Error('binary_file_not_readable');
  } finally {
    fs.closeSync(fd);
  }
}

function wildcardToRegExp(pattern) {
  const normalized = String(pattern || '').replaceAll('\\', '/').trim();
  if (!normalized || normalized === '*') return /^.*$/;
  const escaped = normalized.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/__GLOBSTAR__/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function matchesGlob(relativePath, glob) {
  const normalized = String(relativePath || '').replaceAll('\\', '/');
  const pattern = String(glob || '').trim();
  if (!pattern) return true;
  return wildcardToRegExp(pattern).test(normalized);
}

function normalizePatchList(input: any = {}) {
  const patches = Array.isArray(input.patches) && input.patches.length
    ? input.patches
    : [{ find: input.find, replace: input.replace }];
  return patches.map((patch) => ({
    find: String(patch?.find || ''),
    replace: String(patch?.replace || '')
  }));
}

function applyPatches(original, input: any = {}) {
  let next = String(original || '');
  let replacements = 0;
  for (const patch of normalizePatchList(input)) {
    if (!patch.find) throw new Error('patch_find_required');
    if (!next.includes(patch.find)) throw new Error('patch_find_not_found');
    next = next.replace(patch.find, patch.replace);
    replacements += 1;
  }
  return { next, replacements };
}

function listFiles(root, policy, maxFiles = 2000) {
  const out = [];
  const stack = ['.'];
  while (stack.length && out.length < maxFiles) {
    const rel = stack.pop();
    let current;
    try {
      current = assertPathAllowed(root, rel, policy, 'read');
    } catch {
      continue;
    }
    let entries = [];
    try {
      entries = fs.readdirSync(current.absolutePath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const childRel = path.join(current.relativePath === '.' ? '' : current.relativePath, entry.name);
      if (entry.isDirectory()) {
        stack.push(childRel);
      } else if (entry.isFile()) {
        out.push(childRel.replaceAll('\\', '/'));
        if (out.length >= maxFiles) break;
      }
    }
  }
  return out;
}

function createApprovalRequired(dataRoot, workspaceId, sessionId, operation, request) {
  const approval = requestApproval(dataRoot, {
    workspaceId,
    sessionId,
    operation,
    request
  });
  return {
    ok: false,
    approval_required: true,
    approvalId: approval.id,
    operation
  };
}

function createFileTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const policy = options.policy && typeof options.policy === 'object' ? options.policy : {};
  const maxOutputChars = Number(options.maxOutputChars || 12000);

  function requireWorkspace() {
    if (!workspaceRoot || !workspaceId) throw new Error('workspace_required');
  }

  const patchTool = {
    toolset: 'file',
    mutates: true,
    pathArg: 'path',
    spec: toolSpec('patch', 'Replace exact text in a UTF-8 workspace file. Supports find/replace or patches[]. Requires approval unless policy writeMode is allow.', {
      type: 'object',
      properties: {
        path: { type: 'string' },
        find: { type: 'string' },
        replace: { type: 'string' },
        patches: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              find: { type: 'string' },
              replace: { type: 'string' }
            },
            required: ['find', 'replace'],
            additionalProperties: false
          }
        }
      },
      required: ['path'],
      additionalProperties: false
    }),
    async execute(input: any = {}) {
      requireWorkspace();
      const target = assertPathAllowed(workspaceRoot, input.path, policy, 'write');
      assertTextFile(target.absolutePath);
      const original = fs.readFileSync(target.absolutePath, 'utf8');
      const patched = applyPatches(original, input);
      if (policy.writeMode !== 'allow') {
        return createApprovalRequired(dataRoot, workspaceId, sessionId, 'patch', {
          path: target.relativePath,
          findPreview: compactText(normalizePatchList(input).map((patch) => patch.find).join('\n---\n'), 500),
          replacePreview: compactText(normalizePatchList(input).map((patch) => patch.replace).join('\n---\n'), 500),
          expectedHash: hashFile(target.absolutePath),
          replay: {
            operation: 'patch',
            expectedHash: hashFile(target.absolutePath),
            input: {
              path: target.relativePath,
              find: input.find,
              replace: input.replace,
              patches: Array.isArray(input.patches) ? input.patches : undefined
            }
          }
        });
      }
      fs.writeFileSync(target.absolutePath, patched.next, 'utf8');
      return { ok: true, path: target.relativePath, replacements: patched.replacements };
    }
  };

  return {
    read_file: {
      toolset: 'file',
      readOnly: true,
      pathArg: 'path',
      spec: toolSpec('read_file', 'Read a UTF-8 text file under the current workspace root.', {
        type: 'object',
        properties: {
          path: { type: 'string' },
          offset: { type: 'integer', minimum: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 60000 },
          maxChars: { type: 'integer', minimum: 1, maximum: 60000 }
        },
        required: ['path'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        requireWorkspace();
        const target = assertPathAllowed(workspaceRoot, input.path, policy, 'read');
        assertTextFile(target.absolutePath);
        const offset = Math.max(0, Number(input.offset || 0));
        const maxChars = Math.max(1, Math.min(60000, Number(input.limit || input.maxChars || maxOutputChars)));
        const content = fs.readFileSync(target.absolutePath, 'utf8');
        const slice = content.slice(offset, offset + maxChars);
        const truncated = offset + maxChars < content.length;
        return {
          path: target.relativePath,
          offset,
          limit: maxChars,
          sizeChars: content.length,
          content: slice,
          truncated,
          nextOffset: truncated ? offset + maxChars : null
        };
      }
    },
    search_files: {
      toolset: 'file',
      readOnly: true,
      spec: toolSpec('search_files', 'Search UTF-8 files under the current workspace root.', {
        type: 'object',
        properties: {
          query: { type: 'string' },
          glob: { type: 'string' },
          contextLines: { type: 'integer', minimum: 0, maximum: 10 },
          limit: { type: 'integer', minimum: 1, maximum: 50 }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        requireWorkspace();
        const query = String(input.query || '').trim();
        if (!query) throw new Error('query_required');
        const limit = Math.max(1, Math.min(50, Number(input.limit || 20)));
        const contextLines = Math.max(0, Math.min(10, Number(input.contextLines || input.context_lines || 0)));
        const results = [];
        for (const rel of listFiles(workspaceRoot, policy)) {
          if (!matchesGlob(rel, input.glob)) continue;
          let text = '';
          try {
            const target = assertPathAllowed(workspaceRoot, rel, policy, 'read');
            assertTextFile(target.absolutePath);
            text = fs.readFileSync(target.absolutePath, 'utf8');
          } catch {
            continue;
          }
          const lower = text.toLowerCase();
          const index = lower.indexOf(query.toLowerCase());
          if (index < 0) continue;
          const before = text.slice(0, index);
          const line = before.split(/\r?\n/).length;
          const lines = text.split(/\r?\n/);
          const startLine = Math.max(1, line - contextLines);
          const endLine = Math.min(lines.length, line + contextLines);
          results.push({
            path: rel,
            line,
            startLine,
            endLine,
            snippet: compactText(lines.slice(startLine - 1, endLine).join('\n'), 800)
          });
          if (results.length >= limit) break;
        }
        return { query, results };
      }
    },
    write_file: {
      toolset: 'file',
      mutates: true,
      pathArg: 'path',
      spec: toolSpec('write_file', 'Write a UTF-8 text file under the current workspace root. Requires approval unless policy writeMode is allow.', {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' }
        },
        required: ['path', 'content'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        requireWorkspace();
        const target = assertPathAllowed(workspaceRoot, input.path, policy, 'write');
        if (policy.writeMode !== 'allow') {
          const expectedHash = hashFile(target.absolutePath);
          return createApprovalRequired(dataRoot, workspaceId, sessionId, 'write_file', {
            path: target.relativePath,
            contentPreview: compactText(input.content, 1000),
            expectedHash,
            replay: {
              operation: 'write_file',
              expectedHash,
              input: {
                path: target.relativePath,
                content: String(input.content || '')
              }
            }
          });
        }
        fs.mkdirSync(path.dirname(target.absolutePath), { recursive: true });
        fs.writeFileSync(target.absolutePath, String(input.content || ''), 'utf8');
        return { ok: true, path: target.relativePath, bytes: Buffer.byteLength(String(input.content || ''), 'utf8') };
      }
    },
    patch: patchTool,
    patch_file: {
      ...patchTool,
      spec: toolSpec('patch_file', 'Replace exact text in a UTF-8 workspace file. Requires approval unless policy writeMode is allow.', {
        type: 'object',
        properties: {
          path: { type: 'string' },
          find: { type: 'string' },
          replace: { type: 'string' },
          patches: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                find: { type: 'string' },
                replace: { type: 'string' }
              },
              required: ['find', 'replace'],
              additionalProperties: false
            }
          }
        },
        required: ['path'],
        additionalProperties: false
      })
    }
  };
}

module.exports = {
  createFileTools
};
