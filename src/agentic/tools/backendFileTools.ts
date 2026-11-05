const crypto = require('node:crypto');
const path = require('node:path');
const { requestApproval } = require('../approvalStore');
const { byteLength, normalizeLimits } = require('../toolOutput');
const { normalizePatchList, applyPatches, parseV4aPatch } = require('../patchApply');
const { createSourceEvidenceStore, sourceReadMetadata, sourceReadLines } = require('../sourceEvidence');

const READ_FILE_MAX_LINES = 2000;
const BINARY_EXTENSIONS = new Set([
  '.7z', '.avi', '.bin', '.bmp', '.class', '.dll', '.doc', '.docx', '.dylib', '.exe',
  '.gif', '.ico', '.jar', '.jpeg', '.jpg', '.mov', '.mp3', '.mp4', '.o', '.pdf',
  '.png', '.ppt', '.pptx', '.pyc', '.so', '.sqlite', '.tar', '.webp', '.xls',
  '.xlsx', '.zip'
]);

function toolSpec(name, description, parameters) {
  return { type: 'function', function: { name, description, parameters } };
}

function compactText(value, maxChars = 12000) {
  const text = String(value || '');
  return text.length <= maxChars ? text : `${text.slice(0, Math.max(1, maxChars - 3))}...`;
}

function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function assertTextBuffer(relativePath, buffer) {
  const extension = path.posix.extname(String(relativePath || '')).toLowerCase();
  if (BINARY_EXTENSIONS.has(extension) || buffer.subarray(0, Math.min(buffer.length, 4096)).includes(0)) {
    throw new Error('binary_file_not_readable');
  }
}

function normalizePagination(input: any = {}, limitsInput: any = {}) {
  const limits = normalizeLimits(limitsInput);
  const offset = Math.max(1, Math.floor(Number(input.offset || 1) || 1));
  const limit = Math.max(1, Math.min(READ_FILE_MAX_LINES, limits.maxLines, Math.floor(Number(input.limit || 500) || 500)));
  return { offset, limit };
}

function createApprovalRequired(dataRoot, workspaceId, sessionId, operation, request, ctx: any = {}) {
  const approval = requestApproval(dataRoot, {
    workspaceId,
    sessionId: ctx.sessionId || sessionId,
    runId: ctx.runId || '',
    toolCallId: ctx.toolCallId || '',
    toolName: ctx.toolName || operation,
    arguments: ctx.toolArguments || request?.replay?.input || {},
    cwd: ctx.cwd || '',
    operation,
    request
  });
  return { ok: false, approval_required: true, approvalId: approval.id, operation };
}

function createBackendFileTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const backend = options.workspaceBackend;
  const workspaceId = String(options.workspaceId || backend?.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const policy = options.policy && typeof options.policy === 'object' ? options.policy : backend?.policy || {};
  const outputLimits = options.agenticConfig?.toolOutput || {};
  const alwaysAllow = options.agenticConfig?.approvals?.alwaysAllow === true || options.agenticConfig?.approvals?.always_allow === true;
  const sourceEvidence = options.sourceEvidence || createSourceEvidenceStore(options);
  if (!backend || typeof backend.readFile !== 'function') throw new Error('workspace_backend_required');

  function requiresWriteApproval() {
    return policy.writeMode !== 'allow' && alwaysAllow !== true;
  }

  async function readText(relativePath, signal?: AbortSignal) {
    const buffer = await backend.readFile(relativePath, { maxBytes: 16 * 1024 * 1024, signal });
    assertTextBuffer(relativePath, buffer);
    return { buffer, text: buffer.toString('utf8') };
  }

  const patchTool = {
    toolset: 'file',
    mutates: true,
    pathArg: 'path',
    spec: toolSpec('patch', 'Patch a UTF-8 file in the active workspace backend. Read first and include unique surrounding context; ambiguous matches fail without writing. Use replace_all only for every occurrence. Requires approval unless writeMode is allow.', {
      type: 'object',
      properties: {
        path: { type: 'string' },
        expectedHash: { type: 'string' },
        expected_hash: { type: 'string' },
        v4aPatch: { type: 'string' },
        v4a_patch: { type: 'string' },
        old_string: { type: 'string' },
        oldString: { type: 'string' },
        new_string: { type: 'string' },
        newString: { type: 'string' },
        replace_all: { type: 'boolean' },
        replaceAll: { type: 'boolean' },
        find: { type: 'string' },
        replace: { type: 'string' },
        patches: { type: 'array', items: { type: 'object' } }
      },
      additionalProperties: false
    }),
    async execute(input: any = {}, ctx: any = {}) {
      await backend.ensureReady(ctx.signal);
      const v4aPatch = String(input.v4aPatch || input.v4a_patch || '').trim();
      if (v4aPatch) {
        const planned = [];
        const byPath = new Map();
        for (const item of parseV4aPatch(v4aPatch)) {
          let row: any = byPath.get(item.path);
          if (!row) {
            const original = await readText(item.path, ctx.signal);
            row = { path: item.path, original: original.text, originalBuffer: original.buffer, next: original.text, replacements: 0, strategies: [] };
            byPath.set(item.path, row);
            planned.push(row);
          }
          const patched = applyPatches(row.next, item);
          row.next = patched.next;
          row.replacements += patched.replacements;
          row.strategies.push(...patched.strategies);
        }
        if (requiresWriteApproval()) {
          return createApprovalRequired(dataRoot, workspaceId, sessionId, 'patch', {
            path: planned.map((row) => row.path).join(', '),
            oldPreview: compactText(v4aPatch, 800),
            newPreview: compactText(v4aPatch, 800),
            replay: {
              operation: 'patch',
              input: { v4aPatch, files: planned.map((row) => ({ path: row.path, expectedExists: true, expectedHash: hashBuffer(row.originalBuffer) })) }
            }
          }, ctx);
        }
        const files = [];
        for (const row of planned) {
          try {
            await backend.writeFileAtomic(row.path, Buffer.from(row.next), { expectedExists: true, expectedHash: hashBuffer(row.originalBuffer), signal: ctx.signal });
            const verified = (await backend.readFile(row.path, { signal: ctx.signal })).toString('utf8') === row.next;
            files.push({ path: row.path, ok: true, replacements: row.replacements, strategies: row.strategies, verified, changed: verified && row.original !== row.next });
          } catch (err) {
            files.push({ path: row.path, ok: false, error: String(err?.code || err?.message || err), replacements: 0, verified: false });
            break;
          }
        }
        return {
          ok: files.length === planned.length && files.every((row) => row.ok && row.verified),
          format: 'v4a',
          files,
          replacements: files.reduce((sum, row) => sum + Number(row.replacements || 0), 0),
          partial: files.some((row) => row.ok) && files.some((row) => !row.ok),
          verified: files.length === planned.length && files.every((row) => row.verified === true),
          executionEvidence: {
            effect: files.some((row) => row.changed) ? 'observed-change' : files.length === planned.length && files.every((row) => row.verified) ? 'observed-no-change' : 'unknown',
            changedPaths: files.filter((row) => row.changed).map((row) => row.path)
          }
        };
      }

      const relativePath = String(input.path || '').trim();
      if (!relativePath) throw new Error('path_required');
      const original = await readText(relativePath, ctx.signal);
      const expectedHash = String(input.expectedHash || input.expected_hash || '').trim();
      if (expectedHash && expectedHash !== hashBuffer(original.buffer)) throw new Error('stale_file');
      const patched = applyPatches(original.text, input);
      if (requiresWriteApproval()) {
        return createApprovalRequired(dataRoot, workspaceId, sessionId, 'patch', {
          path: relativePath,
          oldPreview: compactText(normalizePatchList(input).map((row) => row.oldString).join('\n---\n'), 800),
          newPreview: compactText(normalizePatchList(input).map((row) => row.newString).join('\n---\n'), 800),
          expectedHash: hashBuffer(original.buffer),
          expectedExists: true,
          replay: { operation: 'patch', expectedHash: hashBuffer(original.buffer), expectedExists: true, input: { ...input, path: relativePath } }
        }, ctx);
      }
      await backend.writeFileAtomic(relativePath, Buffer.from(patched.next), { expectedExists: true, expectedHash: hashBuffer(original.buffer), signal: ctx.signal });
      const verified = (await backend.readFile(relativePath, { signal: ctx.signal })).toString('utf8') === patched.next;
      return { ok: true, path: relativePath, replacements: patched.replacements, strategies: patched.strategies, verified,
        executionEvidence: { effect: verified ? original.text === patched.next ? 'observed-no-change' : 'observed-change' : 'unknown', changedPaths: verified && original.text !== patched.next ? [relativePath] : [] } };
    }
  };

  return {
    read_file: {
      toolset: 'file',
      readOnly: true,
      pathArg: 'path',
      spec: toolSpec('read_file', 'Read a UTF-8 text file from the active workspace backend with line pagination. Context limits may reduce the returned page; follow nextOffset to read the remaining exact lines.', {
        type: 'object',
        properties: {
          path: { type: 'string' },
          offset: { type: 'integer', minimum: 1 },
          limit: { type: 'integer', minimum: 1, maximum: READ_FILE_MAX_LINES }
        },
        required: ['path'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        await backend.ensureReady(ctx.signal);
        const relativePath = String(input.path || '').trim();
        const stat = await backend.lstat(relativePath);
        if (!stat) return { ok: false, error: 'file_not_found', path: relativePath, similarFiles: [] };
        if (!stat.isFile) throw new Error('not_a_file');
        const { offset, limit } = normalizePagination(input, outputLimits);
        const { buffer, text } = await readText(relativePath, ctx.signal);
        const lines = text.split(/\r?\n/);
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        const startIndex = offset - 1;
        const page = sourceReadLines(lines, offset, limit, options);
        const content = page.map((line, index) => `${offset + index}|${line}`).join('\n');
        const limits = normalizeLimits(outputLimits);
        if ((!page.length && startIndex < lines.length) || byteLength(content) > limits.maxBytes) {
          const snapshot = sourceEvidence.capture(relativePath, text);
          const start = text.split(/(?<=\n)/).slice(0, startIndex).join('').length;
          return { ok: false, error: 'read_file_page_too_large', path: relativePath, offset, limit, totalLines: lines.length, sizeBytes: buffer.length,
            sourceSnapshot: snapshot, hint: `No page content delivered. Use read_source sourceId="${snapshot.sourceId}" offset=${start} or read fewer lines.` };
        }
        const truncated = startIndex + page.length < lines.length;
        return {
          ok: true,
          path: relativePath,
          offset,
          limit: truncated && page.length < limit ? page.length : limit,
          totalLines: lines.length,
          sizeBytes: buffer.length,
          extracted: false,
          sourceType: 'text',
          sha256: hashBuffer(buffer),
          content,
          sourceEvidence: sourceReadMetadata(sourceEvidence, relativePath, text, offset, page.length, content),
          truncated,
          nextOffset: truncated ? offset + page.length : null
        };
      }
    },
    search_files: {
      toolset: 'file',
      readOnly: true,
      spec: toolSpec('search_files', 'Search file names or UTF-8 content in the active workspace backend. path accepts a file or directory; a file scope finds literal text with match pagination.', {
        type: 'object',
        properties: {
          query: { type: 'string' },
          pattern: { type: 'string' },
          target: { type: 'string', enum: ['content', 'files'] },
          path: { type: 'string' },
          glob: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 200 },
          offset: { type: 'integer', minimum: 0 }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        await backend.ensureReady(ctx.signal);
        return await backend.search({ ...input, onActivity: ctx.onActivity }, ctx.signal);
      }
    },
    write_file: {
      toolset: 'file',
      mutates: true,
      pathArg: 'path',
      spec: toolSpec('write_file', 'Write a UTF-8 text file through the active workspace backend. Requires approval unless writeMode is allow.', {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        await backend.ensureReady(ctx.signal);
        const relativePath = String(input.path || '').trim();
        const stat = await backend.lstat(relativePath);
        const current = stat?.isFile ? await backend.readFile(relativePath, { signal: ctx.signal }) : null;
        const expectedExists = Boolean(current);
        const expectedHash = current ? hashBuffer(current) : '';
        if (requiresWriteApproval()) {
          return createApprovalRequired(dataRoot, workspaceId, sessionId, 'write_file', {
            path: relativePath,
            contentPreview: compactText(input.content, 1200),
            expectedHash,
            expectedExists,
            replay: { operation: 'write_file', expectedHash, expectedExists, input: { path: relativePath, content: String(input.content || '') } }
          }, ctx);
        }
        const result = await backend.writeFileAtomic(relativePath, Buffer.from(String(input.content || '')), { expectedHash, expectedExists, signal: ctx.signal });
        return { ok: true, path: result.path, sizeBytes: result.size, sha256: result.sha256,
          executionEvidence: { effect: expectedHash === result.sha256 ? 'observed-no-change' : 'observed-change', changedPaths: expectedHash === result.sha256 ? [] : [result.path] } };
      }
    },
    patch: patchTool,
    patch_file: patchTool
  };
}

module.exports = {
  createBackendFileTools
};
