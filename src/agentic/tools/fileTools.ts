const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { requestApproval } = require('../approvalStore');
const { assertPathAllowed } = require('../toolGuards');
const { byteLength, normalizeLimits } = require('../toolOutput');
const { normalizePatchList, applyPatches, parseV4aPatch } = require('../patchApply');
const { extractDocumentText, isExtractableDocument } = require('../documentExtract');
const { resolveRipgrepExecutable, withBundledRipgrepOnPath } = require('../ripgrepRuntime');
const { createBackendFileTools } = require('./backendFileTools');
const { withChunkedFileWrites } = require('./chunkedFileWrite');
const { createSourceEvidenceStore, sourceReadMetadata, sourceReadLines } = require('../sourceEvidence');
const { withSourceSnapshots } = require('./sourceSnapshotTools');
const { searchSingleFile } = require('../workspaceFileSearch');

const BINARY_EXTENSIONS = new Set([
  '.7z', '.avi', '.bin', '.bmp', '.class', '.dll', '.doc', '.docx', '.dylib', '.exe',
  '.gif', '.ico', '.jar', '.jpeg', '.jpg', '.mov', '.mp3', '.mp4', '.o', '.pdf',
  '.png', '.ppt', '.pptx', '.pyc', '.so', '.sqlite', '.tar', '.webp', '.xls',
  '.xlsx', '.zip'
]);
const IMAGE_EXTENSIONS = new Set(['.bmp', '.gif', '.ico', '.jpeg', '.jpg', '.png', '.webp']);
const READ_FILE_MAX_LINES = 2000;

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

function isBinaryExtension(filePath) {
  return BINARY_EXTENSIONS.has(path.extname(String(filePath || '')).toLowerCase());
}

function assertTextFile(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) throw new Error('image_file_not_readable:vision_analyze_unavailable');
  if (isBinaryExtension(filePath)) throw new Error('binary_file_not_readable');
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

function normalizeReadPagination(input: any = {}, limitsInput: any = {}) {
  const limits = normalizeLimits(limitsInput);
  const offset = Math.max(1, Math.floor(Number(input.offset || 1) || 1));
  const limit = Math.max(1, Math.min(READ_FILE_MAX_LINES, limits.maxLines, Math.floor(Number(input.limit || 500) || 500)));
  return { offset, limit };
}

function normalizeSearchPagination(input: any = {}) {
  const offset = Math.max(0, Math.floor(Number(input.offset || 0) || 0));
  const limit = Math.max(1, Math.min(200, Math.floor(Number(input.limit || 50) || 50)));
  return { offset, limit };
}

function lineNumbered(lines, startLine) {
  return lines.map((line, index) => `${startLine + index}|${line}`).join('\n');
}

function readFileAsText(filePath) {
  if (isExtractableDocument(filePath)) return extractDocumentText(filePath);
  assertTextFile(filePath);
  return fs.readFileSync(filePath, 'utf8');
}

function listFiles(root, policy, maxFiles = 5000) {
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
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const childRel = path.join(current.relativePath === '.' ? '' : current.relativePath, entry.name);
      if (entry.isDirectory()) {
        stack.push(childRel);
      } else if (entry.isFile()) {
        try {
          assertPathAllowed(root, childRel, policy, 'read');
        } catch {
          continue;
        }
        out.push(childRel.replaceAll('\\', '/'));
        if (out.length >= maxFiles) break;
      }
    }
  }
  return out.sort();
}

function similarityScore(a, b) {
  const left = String(a || '').toLowerCase();
  const right = String(b || '').toLowerCase();
  let score = 0;
  for (const token of right.split(/[\\/._-]+/).filter(Boolean)) {
    if (left.includes(token)) score += token.length;
  }
  if (path.basename(left) === path.basename(right)) score += 20;
  return score;
}

function similarFiles(root, policy, wanted) {
  return listFiles(root, policy, 3000)
    .map((file) => ({ file, score: similarityScore(file, wanted) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, 5)
    .map((row) => row.file);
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
  return {
    ok: false,
    approval_required: true,
    approvalId: approval.id,
    operation
  };
}

function rgAvailable() {
  try {
    return spawnSync(resolveRipgrepExecutable(), ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
      env: withBundledRipgrepOnPath()
    }).status === 0;
  } catch {
    return false;
  }
}

function runRgContent(root, query, glob, limit, offset, context) {
  const args = ['--line-number', '--column', '--no-heading', '--color', 'never'];
  if (context > 0) args.push('-C', String(context));
  if (glob) args.push('-g', glob);
  args.push(String(query || ''), '.');
  const result = spawnSync(resolveRipgrepExecutable(), args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 5 * 1024 * 1024,
    env: withBundledRipgrepOnPath()
  });
  if (![0, 1].includes(Number(result.status))) throw new Error('rg_search_failed');
  const lines = String(result.stdout || '').split(/\r?\n/).filter(Boolean);
  return lines.slice(offset, offset + limit).map((line) => {
    const match = line.match(/^(.+?):(\d+):(\d+):(.*)$/);
    if (!match) return { path: '', line: 0, column: 0, snippet: line };
    return {
      path: match[1].replaceAll('\\', '/'),
      line: Number(match[2] || 0),
      column: Number(match[3] || 0),
      snippet: match[4]
    };
  }).filter((row) => row.path);
}

function createFileTools(options: any = {}) {
  options = { ...options, sourceEvidence: options.sourceEvidence || createSourceEvidenceStore(options) };
  if (options.workspaceBackend?.kind === 'ssh') return withSourceSnapshots(withChunkedFileWrites(createBackendFileTools(options), options), options);
  const dataRoot = options.dataRoot;
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const policy = options.policy && typeof options.policy === 'object' ? options.policy : {};
  const approvalConfig = options.agenticConfig?.approvals || {};
  const alwaysAllow = approvalConfig.alwaysAllow === true || approvalConfig.always_allow === true;
  const outputLimits = options.agenticConfig?.toolOutput || {};

  function requireWorkspace() {
    if (!workspaceRoot || !workspaceId) throw new Error('workspace_required');
  }

  function resolveExistingReadPath(inputPath) {
    const target = assertPathAllowed(workspaceRoot, inputPath, policy, 'read');
    if (!fs.existsSync(target.absolutePath)) {
      return {
        target,
        missing: true,
        similarFiles: similarFiles(workspaceRoot, policy, target.relativePath)
      };
    }
    if (!fs.statSync(target.absolutePath).isFile()) throw new Error('not_a_file');
    return { target, missing: false, similarFiles: [] };
  }

  function requiresWriteApproval() {
    return policy.writeMode !== 'allow' && alwaysAllow !== true;
  }

  function normalizedPatchReplayInput(input: any = {}, relativePath) {
    return {
      path: relativePath,
      patches: normalizePatchList(input).map((patch) => ({
        old_string: patch.oldString,
        new_string: patch.newString,
        replace_all: patch.replaceAll
      }))
    };
  }

  const patchTool = {
    toolset: 'file',
    mutates: true,
    pathArg: 'path',
    spec: toolSpec('patch', 'Patch a UTF-8 workspace file using old_string/new_string. Read first; include unique surrounding context. Ambiguous matches fail without writing. Use replace_all only for every occurrence. Prefer patch for localized edits; use write_file for a requested whole-document rewrite after reading the existing content. Requires approval unless policy writeMode is allow.', {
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
        patches: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              old_string: { type: 'string' },
              oldString: { type: 'string' },
              new_string: { type: 'string' },
              newString: { type: 'string' },
              find: { type: 'string' },
              replace: { type: 'string' },
              replace_all: { type: 'boolean' },
              replaceAll: { type: 'boolean' }
            },
            additionalProperties: false
          }
        }
      },
      additionalProperties: false
    }),
    async execute(input: any = {}, ctx: any = {}) {
      requireWorkspace();
      const v4aPatch = String(input.v4aPatch || input.v4a_patch || '').trim();
      if (v4aPatch) {
        const plannedByPath = new Map();
        for (const item of parseV4aPatch(v4aPatch)) {
          const target = assertPathAllowed(workspaceRoot, item.path, policy, 'write');
          const key = process.platform === 'win32' ? target.absolutePath.toLowerCase() : target.absolutePath;
          let planned: any = plannedByPath.get(key);
          if (!planned) {
            assertTextFile(target.absolutePath);
            const original = fs.readFileSync(target.absolutePath, 'utf8');
            planned = {
              target,
              expectedHash: hashFile(target.absolutePath),
              original,
              next: original,
              replacements: 0,
              strategies: []
            };
            plannedByPath.set(key, planned);
          }
          const patched = applyPatches(planned.next, item);
          planned.next = patched.next;
          planned.replacements += patched.replacements;
          planned.strategies.push(...patched.strategies);
        }
        const planned: any[] = [...plannedByPath.values()];
        if (requiresWriteApproval()) {
          return createApprovalRequired(dataRoot, workspaceId, sessionId, 'patch', {
            path: planned.map((row) => row.target.relativePath).join(', '),
            oldPreview: compactText(v4aPatch, 800),
            newPreview: compactText(v4aPatch, 800),
            replay: {
              operation: 'patch',
              input: {
                v4aPatch,
                files: planned.map((row) => ({
                  path: row.target.relativePath,
                  expectedExists: true,
                  expectedHash: row.expectedHash
                }))
              }
            }
          }, ctx);
        }
        const written = [];
        try {
          for (const row of planned) {
            fs.writeFileSync(row.target.absolutePath, row.next, 'utf8');
            written.push(row);
          }
        } catch (err) {
          for (const row of written.reverse()) {
            try {
              fs.writeFileSync(row.target.absolutePath, row.original, 'utf8');
            } catch {
              // Preserve the original write error; rollback is best-effort.
            }
          }
          throw err;
        }
        const results = planned.map((row) => ({
            path: row.target.relativePath,
            replacements: row.replacements,
            strategies: row.strategies,
            verified: fs.readFileSync(row.target.absolutePath, 'utf8') === row.next
          }));
        return {
          ok: true,
          format: 'v4a',
          executionEvidence: { effect: planned.some((row) => row.original !== row.next) ? 'observed-change' : 'observed-no-change', changedPaths: planned.filter((row) => row.original !== row.next).map((row) => row.target.relativePath) },
          files: results,
          replacements: results.reduce((sum, row) => sum + Number(row.replacements || 0), 0),
          verified: results.every((row) => row.verified === true)
        };
      }
      if (!String(input.path || '').trim()) throw new Error('path_required');
      const target = assertPathAllowed(workspaceRoot, input.path, policy, 'write');
      assertTextFile(target.absolutePath);
      const expectedHash = String(input.expectedHash || input.expected_hash || '').trim();
      if (expectedHash && expectedHash !== hashFile(target.absolutePath)) {
        throw new Error('stale_file');
      }
      const original = fs.readFileSync(target.absolutePath, 'utf8');
      const patched = applyPatches(original, input);
      if (requiresWriteApproval()) {
        return createApprovalRequired(dataRoot, workspaceId, sessionId, 'patch', {
          path: target.relativePath,
          oldPreview: compactText(normalizePatchList(input).map((patch) => patch.oldString).join('\n---\n'), 800),
          newPreview: compactText(normalizePatchList(input).map((patch) => patch.newString).join('\n---\n'), 800),
          expectedHash: hashFile(target.absolutePath),
          expectedExists: true,
          strategies: patched.strategies,
          replay: {
            operation: 'patch',
            expectedHash: hashFile(target.absolutePath),
            expectedExists: true,
            input: normalizedPatchReplayInput(input, target.relativePath)
          }
        }, ctx);
      }
      fs.writeFileSync(target.absolutePath, patched.next, 'utf8');
      const verified = fs.existsSync(target.absolutePath) && fs.readFileSync(target.absolutePath, 'utf8') === patched.next;
      return { ok: true, path: target.relativePath, replacements: patched.replacements, strategies: patched.strategies, verified,
        executionEvidence: { effect: verified && original !== patched.next ? 'observed-change' : verified ? 'observed-no-change' : 'unknown', changedPaths: verified && original !== patched.next ? [target.relativePath] : [] } };
    }
  };

  return withSourceSnapshots(withChunkedFileWrites({
    read_file: {
      toolset: 'file',
      readOnly: true,
      pathArg: 'path',
      spec: toolSpec('read_file', 'Read a UTF-8 text file or extractable document (.ipynb, .docx, .xlsx) under the current workspace root with 1-indexed line pagination and line-numbered output. A read is capped at 2000 lines and may return fewer complete lines to fit context; follow returned nextOffset. Oversized single lines require read_source character pages.', {
        type: 'object',
        properties: {
          path: { type: 'string' },
          offset: { type: 'integer', minimum: 1, description: '1-indexed line number to start reading from.' },
          limit: { type: 'integer', minimum: 1, maximum: READ_FILE_MAX_LINES, description: 'Maximum number of lines, capped at 2000.' }
        },
        required: ['path'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        requireWorkspace();
        const resolved = resolveExistingReadPath(input.path);
        if (resolved.missing) {
          return { ok: false, error: 'file_not_found', path: resolved.target.relativePath, similarFiles: resolved.similarFiles };
        }
        const target = resolved.target;
        const { offset, limit } = normalizeReadPagination(input, outputLimits);
        const extracted = isExtractableDocument(target.absolutePath);
        const content = readFileAsText(target.absolutePath);
        const lines = content.split(/\r?\n/);
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        const startIndex = Math.max(0, offset - 1);
        const page = sourceReadLines(lines, offset, limit, options);
        const truncated = startIndex + page.length < lines.length;
        const lineNumberedPage = lineNumbered(page, offset);
        const limits = normalizeLimits(outputLimits);
        if ((!page.length && startIndex < lines.length) || byteLength(lineNumberedPage) > limits.maxBytes) {
          const snapshot = options.sourceEvidence.capture(target.relativePath, content);
          const start = content.split(/(?<=\n)/).slice(0, startIndex).join('').length;
          return {
            ok: false,
            error: 'read_file_page_too_large',
            path: target.relativePath,
            offset,
            limit,
            totalLines: lines.length,
            sizeBytes: Buffer.byteLength(content, 'utf8'),
            extracted,
            sourceSnapshot: snapshot,
            hint: `The requested page exceeds the current context or ${limits.maxBytes}-byte read allowance. Read exact characters using read_source sourceId="${snapshot.sourceId}" offset=${start}, or use fewer lines. No content from this page was delivered.`
          };
        }
        return {
          ok: true,
          path: target.relativePath,
          offset,
          limit: truncated && page.length < limit ? page.length : limit,
          totalLines: lines.length,
          sizeBytes: Buffer.byteLength(content, 'utf8'),
          extracted,
          sourceType: extracted ? path.extname(target.absolutePath).slice(1).toLowerCase() : 'text',
          sha256: hashFile(target.absolutePath),
          content: lineNumberedPage,
          sourceEvidence: sourceReadMetadata(options.sourceEvidence, target.relativePath, content, offset, page.length, lineNumberedPage),
          truncated,
          nextOffset: truncated ? offset + page.length : null
        };
      }
    },
    search_files: {
      toolset: 'file',
      readOnly: true,
      spec: toolSpec('search_files', 'Search workspace files by content or file name. path accepts a file or directory; a file scope finds literal text with match pagination. Directory search uses ripgrep when available and falls back to a UTF-8 scanner.', {
        type: 'object',
        properties: {
          query: { type: 'string' },
          pattern: { type: 'string' },
          target: { type: 'string', enum: ['content', 'files'] },
          path: { type: 'string' },
          glob: { type: 'string' },
          file_glob: { type: 'string' },
          context: { type: 'integer', minimum: 0, maximum: 10 },
          contextLines: { type: 'integer', minimum: 0, maximum: 10 },
          context_lines: { type: 'integer', minimum: 0, maximum: 10 },
          limit: { type: 'integer', minimum: 1, maximum: 200 },
          offset: { type: 'integer', minimum: 0 },
          fileGlob: { type: 'string' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        requireWorkspace();
        const query = String(input.query || input.pattern || '').trim();
        if (!query) throw new Error('query_required');
        const searchRoot = assertPathAllowed(workspaceRoot, input.path || '.', policy, 'read');
        if (fs.statSync(searchRoot.absolutePath).isFile()) {
          if (input.target !== 'files') assertTextFile(searchRoot.absolutePath);
          return searchSingleFile(searchRoot.relativePath, input.target === 'files' ? '' : fs.readFileSync(searchRoot.absolutePath, 'utf8'), input);
        }
        const targetMode = String(input.target || 'content').trim() || 'content';
        const glob = input.file_glob || input.fileGlob || input.glob || '';
        const context = Math.max(0, Math.min(10, Number(input.context ?? input.contextLines ?? input.context_lines ?? 0)));
        const { offset, limit } = normalizeSearchPagination(input);
        if (targetMode === 'files') {
          const all = listFiles(searchRoot.absolutePath, policy)
            .map((rel) => path.relative(workspaceRoot, path.join(searchRoot.absolutePath, rel)).replaceAll('\\', '/'))
            .filter((rel) => matchesGlob(rel, glob) && rel.toLowerCase().includes(query.toLowerCase()));
          const page = all.slice(offset, offset + limit).map((rel) => ({ path: rel }));
          return {
            ok: true,
            query,
            target: targetMode,
            results: page,
            matches: page,
            truncated: all.length > offset + limit,
            nextOffset: all.length > offset + limit ? offset + limit : null
          };
        }

        let results = [];
        if (rgAvailable()) {
          try {
            results = runRgContent(searchRoot.absolutePath, query, glob, limit, offset, context);
            results = results.flatMap((row) => {
              const workspaceRel = path.relative(workspaceRoot, path.join(searchRoot.absolutePath, row.path)).replaceAll('\\', '/');
              try {
                assertPathAllowed(workspaceRoot, workspaceRel, policy, 'read');
                return [{ ...row, path: workspaceRel }];
              } catch {
                return [];
              }
            });
          } catch {
            results = [];
          }
        }
        if (!results.length) {
          const allMatches = [];
          for (const rel of listFiles(searchRoot.absolutePath, policy)) {
            const workspaceRel = path.relative(workspaceRoot, path.join(searchRoot.absolutePath, rel)).replaceAll('\\', '/');
            if (!matchesGlob(workspaceRel, glob)) continue;
            let text = '';
            try {
              const target = assertPathAllowed(workspaceRoot, workspaceRel, policy, 'read');
              assertTextFile(target.absolutePath);
              text = fs.readFileSync(target.absolutePath, 'utf8');
            } catch {
              continue;
            }
            const lower = text.toLowerCase();
            const found = lower.indexOf(query.toLowerCase());
            if (found < 0) continue;
            const before = text.slice(0, found);
            const line = before.split(/\r?\n/).length;
            const lines = text.split(/\r?\n/);
            const startLine = Math.max(1, line - context);
            const endLine = Math.min(lines.length, line + context);
            allMatches.push({
              path: workspaceRel,
              line,
              startLine,
              endLine,
              snippet: compactText(lines.slice(startLine - 1, endLine).join('\n'), 1200)
            });
          }
          results = allMatches.slice(offset, offset + limit);
        }
        return {
          ok: true,
          query,
          target: targetMode,
          results,
          matches: results,
          truncated: results.length >= limit,
          nextOffset: results.length >= limit ? offset + limit : null
        };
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
      async execute(input: any = {}, ctx: any = {}) {
        requireWorkspace();
        const target = assertPathAllowed(workspaceRoot, input.path, policy, 'write');
        if (requiresWriteApproval()) {
          const expectedExists = fs.existsSync(target.absolutePath);
          const expectedHash = hashFile(target.absolutePath);
          return createApprovalRequired(dataRoot, workspaceId, sessionId, 'write_file', {
            path: target.relativePath,
            contentPreview: compactText(input.content, 1200),
            expectedHash,
            expectedExists,
            replay: {
              operation: 'write_file',
              expectedHash,
              expectedExists,
              input: {
                path: target.relativePath,
                content: String(input.content || '')
              }
            }
          }, ctx);
        }
        const beforeDigest = hashFile(target.absolutePath);
        fs.mkdirSync(path.dirname(target.absolutePath), { recursive: true });
        fs.writeFileSync(target.absolutePath, String(input.content || ''), 'utf8');
        const verifiedContent = fs.readFileSync(target.absolutePath, 'utf8');
        return {
          ok: true,
          path: target.relativePath,
          bytes: Buffer.byteLength(String(input.content || ''), 'utf8'),
          verified: verifiedContent === String(input.content || ''),
          executionEvidence: { effect: beforeDigest !== hashFile(target.absolutePath) ? 'observed-change' : 'observed-no-change', changedPaths: beforeDigest !== hashFile(target.absolutePath) ? [target.relativePath] : [], beforeDigest, afterDigest: hashFile(target.absolutePath) }
        };
      }
    },
    patch: patchTool,
    patch_file: {
      ...patchTool,
      spec: toolSpec('patch_file', 'Legacy alias for patch.', patchTool.spec.function.parameters)
    }
  }, options), options);
}

module.exports = {
  createFileTools
};
