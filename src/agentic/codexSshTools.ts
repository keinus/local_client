const crypto = require('node:crypto');
const { assertRemotePolicy } = require('./ssh/sshWorkspaceBackend');
const { normalizeWorkspacePolicy } = require('./workspacePolicy');

const FILE_LIMIT = 512 * 1024;
const TEXT_PAGE = 24 * 1024;
const text = { type: 'string' };
const offset = { type: 'integer', minimum: 0 };

function tool(name, description, properties, required) {
  return { type: 'function', name, description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false } };
}

const sshTools = [
  tool('ssh_list_files', 'List remote directory entries within the SSH workspace. Use . for its root.',
    { path: text, offset }, ['path']),
  tool('ssh_read_file', 'Read a UTF-8 file in the SSH workspace. Returns its SHA-256 for conditional edits. Offset is measured in characters.',
    { path: text, offset }, ['path']),
  tool('ssh_search_files', 'Find a literal substring in remote workspace files. Results are paginated.',
    { path: text, query: text, offset }, ['path', 'query']),
  tool('ssh_write_file', 'Write an entire UTF-8 file in the SSH workspace. Supply the hash from ssh_read_file, or null to create a new file.',
    { path: text, content: text, expected_sha256: { type: ['string', 'null'] } }, ['path', 'content', 'expected_sha256']),
  tool('ssh_run_command', 'Run a shell command on the SSH host. cwd is relative to the remote workspace.',
    { command: text, cwd: text }, ['command', 'cwd'])
];

function requiredText(value, field, allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) throw new Error(`ssh_tool_invalid_${field}`);
  return value;
}

function toolResult(success, value) {
  return { success, contentItems: [{ type: 'inputText', text: JSON.stringify(value) }] };
}

function createCodexSshTools(context, signal, confirmExecution) {
  const backend = context.backend;
  if (!backend) throw new Error('codex_ssh_workspace_unavailable');
  const policy = normalizeWorkspacePolicy(context.policy);
  if (!policy.readRoots.length) throw new Error('codex_read_roots_empty');
  const canRunShell = policy.executeMode !== 'deny' && policy.writeMode !== 'deny';

  const remoteCalls = new Map();
  async function call(name, args, approve) {
    const start = Math.max(0, Math.min(10000, Math.floor(Number(args.offset) || 0)));
    switch (name) {
      case 'ssh_list_files': {
        const dir = requiredText(args.path, 'path');
        const entries = (await backend.readdir(dir, signal)).filter((entry) => {
          if (entry.isSymbolicLink && !policy.allowSymlinks) return false;
          try { assertRemotePolicy(context.workspaceRoot, entry.path, policy, 'read'); return true; }
          catch { return false; }
        });
        return { entries: entries.slice(start, start + 100).map(({ path, type, size }) => ({ path, type, size })),
          nextOffset: start + 100 < entries.length ? start + 100 : null };
      }
      case 'ssh_read_file': {
        const file = requiredText(args.path, 'path');
        const bytes = await backend.readFile(file, { maxBytes: FILE_LIMIT, signal });
        if (bytes.includes(0)) throw new Error('ssh_tool_not_text');
        const contents = bytes.toString('utf8');
        const index = Math.max(0, Math.min(contents.length, Math.floor(Number(args.offset) || 0)));
        return { path: file, content: contents.slice(index, index + TEXT_PAGE), size: bytes.length,
          sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
          nextOffset: index + TEXT_PAGE < contents.length ? index + TEXT_PAGE : null };
      }
      case 'ssh_search_files': {
        const query = requiredText(args.query, 'query');
        if (query.length > 1024) throw new Error('ssh_tool_query_too_long');
        const result = await backend.search({ path: requiredText(args.path, 'path'), query, offset: start, limit: 30,
          sftpOnly: true }, signal);
        return { results: result.results.map((row) => ({ ...row, snippet: row.snippet?.slice(0, 500) })),
          nextOffset: result.nextOffset, scanLimited: result.scanLimited };
      }
      case 'ssh_write_file': {
        const file = requiredText(args.path, 'path');
        const content = requiredText(args.content, 'content', true);
        const sha256 = args.expected_sha256;
        if (sha256 !== null && (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256))) throw new Error('ssh_tool_expected_hash_required');
        if (policy.writeMode === 'deny') throw new Error('path_not_allowed:write');
        if (Buffer.byteLength(content) > FILE_LIMIT) throw new Error('workspace_file_too_large');
        const target = await backend.resolvePath(file, 'write', { allowMissing: true, signal });
        signal.throwIfAborted();
        return await backend.writeFileAtomic(target.relativePath, content, { signal,
          expectedExists: sha256 !== null, expectedHash: sha256 || '' });
      }
      case 'ssh_run_command': {
        if (!canRunShell) throw new Error('path_not_allowed:execute');
        const command = requiredText(args.command, 'command');
        if (command.length > 16000 || command.includes('\0')) throw new Error('ssh_tool_invalid_command');
        const target = await backend.resolvePath(requiredText(args.cwd, 'cwd'), 'execute', { signal });
        // The remote login shell can reach any file accessible to the SSH account.
        if (confirmExecution && !await approve('execute', { command, cwd: target.absolutePath })) throw new Error('approval_declined');
        signal.throwIfAborted();
        const result = await backend.exec({ command, cwd: target.relativePath, timeoutMs: 120000,
          maxOutputBytes: 48 * 1024 }, signal);
        return { ok: result.ok, exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr,
          truncated: result.truncated, timedOut: result.timedOut };
      }
      default: throw new Error('ssh_tool_unknown');
    }
  }

  return {
    remoteCalls,
    specs: sshTools.filter(({ name }) => (name !== 'ssh_write_file' || policy.writeMode !== 'deny')
      && (name !== 'ssh_run_command' || canRunShell)),
    async execute(name, args, approve) {
      try {
        signal.throwIfAborted();
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('ssh_tool_invalid_arguments');
        if (remoteCalls.has(name)) {
          const response = await remoteCalls.get(name)(args, approve);
          return { success: !response.isError, contentItems: [{ type: 'inputText',
            text: JSON.stringify(response.content || []).slice(0, 48000) }] };
        }
        const result = await call(name, args, approve);
        return toolResult(result.ok !== false, result);
      } catch (error) {
        return toolResult(false, { error: signal.aborted ? 'ssh_operation_aborted' : String(error?.message || error).slice(0, 300) });
      }
    }
  };
}

module.exports = { createCodexSshTools };
