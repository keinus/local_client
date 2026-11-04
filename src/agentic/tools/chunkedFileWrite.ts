const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fileWritePolicy, chunkedWriteSchema } = require('../fileWritePolicy');
const { validateToolArguments } = require('../toolSchemaValidation');
const locks = new Map();
const MAX_STAGED_BYTES = 16 * 1024 * 1024;

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function stagingDirectory(dataRoot, workspaceId, sessionId) {
  return path.join(dataRoot, 'agentic', 'file-write-chunks', digest(JSON.stringify([workspaceId, sessionId])));
}

function pendingFileWriteInstruction(options: any = {}) {
  const workspaceId = options.workspaceId || options.workspaceContext?.workspaceId;
  const sessionId = options.sessionId || options.threadId;
  if (!options.dataRoot || !workspaceId || !sessionId) return '';
  const directory = stagingDirectory(options.dataRoot, workspaceId, sessionId);
  if (!fs.existsSync(directory)) return '';
  const runIds = new Set([String(options.runId || options.requestId || ''), ...(options.fileWriteRunIds || [])]);
  const latest = new Map();
  for (const filename of fs.readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
    const state = JSON.parse(fs.readFileSync(path.join(directory, filename), 'utf8'));
    if (!runIds.has(state.runId)) continue;
    const previous = latest.get(state.path);
    if (!previous || state.createdAt >= previous.createdAt) latest.set(state.path, state);
  }
  const pending = [...latest.values()].filter(state => !state.result);
  if (!pending.length) return '';
  return 'File writes are still staged; do not claim completion. Continue write_file one chunk per response with path, content, write_id, chunk_index and final. content is required even for final=true. If all intended text is already acknowledged as staged, commit with content="" and final=true at nextChunkIndex; otherwise send the remaining text in content. Retry an unacknowledged final chunk with its exact original content: '
    + JSON.stringify(pending.slice(0, 16).map(state => ({ path: state.path, write_id: state.writeId, nextChunkIndex: state.final ? state.hashes.length - 1 : state.hashes.length })));
}

async function serialized(key, operation) {
  const previous = locks.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  locks.set(key, next);
  try { return await next; } finally { if (locks.get(key) === next) locks.delete(key); }
}

function saveState(filename, state) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(temporary, filename);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function withChunkedFileWrites(tools, options: any = {}) {
  const policy = fileWritePolicy(options.runtime);
  if (!policy.enabled) return tools;
  const original = tools.write_file;
  const schema = chunkedWriteSchema(policy.maxChars);
  tools.write_file = {
    ...original,
    spec: { type: 'function', function: {
      name: 'write_file',
      description: `Write a UTF-8 file in ordered chunks of at most ${policy.maxChars} characters. Send ONE chunk per response. Chunks are staged until final=true, then committed with the normal workspace approval policy.`,
      parameters: schema
    } },
    async execute(input: any = {}, ctx: any = {}) {
      const checked = validateToolArguments('write_file', schema, input);
      if (!checked.ok) throw new Error(checked.error);
      if (Buffer.from(input.content, 'utf8').toString('utf8') !== input.content) throw new Error('file_chunk_invalid_unicode');
      const workspaceId = String(options.workspaceId || options.workspaceBackend?.workspaceId || '');
      const sessionId = String(ctx.sessionId || options.sessionId || '');
      if (!options.dataRoot || !workspaceId || !sessionId) throw new Error('file_chunk_workspace_session_required');
      const backend = options.workspaceBackend || require('../workspaceBackend').resolveWorkspaceBackend(options);
      if (!backend || typeof backend.resolvePath !== 'function') throw new Error('file_chunk_workspace_backend_required');
      await backend.ensureReady(ctx.signal);
      const target = await backend.resolvePath(input.path, 'write', { allowMissing: true, signal: ctx.signal });
      const relativePath = String(target.relativePath || target.path || input.path).replaceAll('\\', '/');
      const filename = path.join(stagingDirectory(options.dataRoot, workspaceId, sessionId), digest(input.write_id) + '.json');
      return await serialized(filename, async () => {
        if (ctx.signal?.aborted) throw Object.assign(new Error('agentic_tool_aborted'), { name: 'AbortError' });
        const stat = await backend.lstat(relativePath);
        if (stat && !stat.isFile) throw new Error('not_a_file');
        const current = stat ? await backend.readFile(relativePath, { signal: ctx.signal }) : null;
        const currentHash = current ? digest(current) : '';
        let state = fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : null;
        const chunkHash = digest(JSON.stringify([input.content, input.final]));
        if (!state) {
          if (input.chunk_index !== 0) throw new Error('file_chunk_out_of_order:expected_0');
          state = { path: relativePath, writeId: input.write_id, runId: String(ctx.runId || ''), createdAt: Date.now(),
            expectedHash: currentHash, expectedExists: current !== null, chunks: [], hashes: [], bytes: 0, final: false };
        }
        if (state.path !== relativePath) throw new Error('file_chunk_write_id_conflict');
        const repeated = input.chunk_index < state.hashes.length;
        if (repeated && state.hashes[input.chunk_index] !== chunkHash) throw new Error('file_chunk_retry_conflict');
        if (repeated && state.finalHash && currentHash === state.finalHash) {
          state.result = { ok: true, path: relativePath, bytes: state.bytes, verified: true, committed: true, duplicate: true,
            executionEvidence: { effect: 'observed-no-change', changedPaths: [] } };
          state.chunks = [];
          saveState(filename, state);
          return state.result;
        }
        if (state.result) {
          if (!repeated) throw new Error('file_chunk_already_finalized');
          if (currentHash === state.finalHash) return { ok: true, path: relativePath, bytes: state.bytes, verified: true, committed: true, duplicate: true,
            executionEvidence: { effect: 'observed-no-change', changedPaths: [] } };
          if (state.result.approval_required && currentHash === state.expectedHash && (current !== null) === state.expectedExists) {
            const approval = require('../approvalStore').getApproval(options.dataRoot, state.result.approvalId);
            if (!approval || !['pending', 'executing'].includes(approval.status)) throw new Error('file_chunk_approval_not_pending');
            return state.result;
          }
          throw new Error('stale_file');
        }
        if (currentHash !== state.expectedHash || (current !== null) !== state.expectedExists) throw new Error('stale_file');
        if (!repeated) {
          if (state.final || input.chunk_index !== state.hashes.length) throw new Error(`file_chunk_out_of_order:expected_${state.hashes.length}`);
          if (state.bytes + Buffer.byteLength(input.content, 'utf8') > MAX_STAGED_BYTES) throw new Error('file_chunk_staging_limit');
          state.chunks.push(input.content);
          state.hashes.push(chunkHash);
          state.bytes += Buffer.byteLength(input.content, 'utf8');
          state.final = input.final;
          if (state.final) state.finalHash = digest(Buffer.from(state.chunks.join(''), 'utf8'));
          saveState(filename, state);
        }
        if (!state.final) return { ok: true, path: relativePath, staged: true, committed: false, writeId: input.write_id,
          nextChunkIndex: state.hashes.length, maxChunkChars: policy.maxChars,
          hint: 'The target file is unchanged. Send path, content, write_id, chunk_index and final in a NEW response, keeping path and write_id and using nextChunkIndex as chunk_index. content is required even for final=true; use content="" only if all intended text is already acknowledged as staged. final=true commits the complete file.' };
        const content = state.chunks.join('');
        state.finalHash = digest(Buffer.from(content, 'utf8'));
        const approvalPolicy = options.policy || backend.policy || {};
        const alwaysAllow = options.agenticConfig?.approvals?.alwaysAllow === true || options.agenticConfig?.approvals?.always_allow === true;
        if (approvalPolicy.writeMode !== 'allow' && !alwaysAllow) {
          const { requestApproval } = require('../approvalStore');
          const approval = requestApproval(options.dataRoot, {
            workspaceId, sessionId, runId: ctx.runId || '', toolCallId: ctx.toolCallId || '', toolName: 'write_file',
            arguments: ctx.toolArguments || input, cwd: ctx.cwd || '', operation: 'write_file',
            request: { path: relativePath, contentPreview: content.slice(0, 1200), expectedHash: state.expectedHash, expectedExists: state.expectedExists,
              replay: { operation: 'write_file', atomicWrite: true, expectedHash: state.expectedHash, expectedExists: state.expectedExists,
                input: { path: relativePath, content } } }
          });
          state.result = { ok: false, approval_required: true, approvalId: approval.id, operation: 'write_file' };
        } else {
          const written = await backend.writeFileAtomic(relativePath, Buffer.from(content, 'utf8'), {
            expectedHash: state.expectedHash, expectedExists: state.expectedExists, signal: ctx.signal
          });
          state.result = { ok: true, path: written.path, bytes: written.size, sha256: written.sha256, committed: true, verified: written.sha256 === state.finalHash,
            executionEvidence: { effect: state.expectedHash === written.sha256 ? 'observed-no-change' : 'observed-change',
              changedPaths: state.expectedHash === written.sha256 ? [] : [written.path], beforeDigest: state.expectedHash, afterDigest: written.sha256 } };
        }
        // Retain only receipt hashes once the full content is committed or held by the approval store.
        state.chunks = [];
        saveState(filename, state);
        return state.result;
      });
    }
  };
  return tools;
}

module.exports = { withChunkedFileWrites, pendingFileWriteInstruction };
