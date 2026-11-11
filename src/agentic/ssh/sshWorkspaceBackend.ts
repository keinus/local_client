const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { version: codexVersion } = require('@openai/codex/package.json');
const { normalizeWorkspacePolicy } = require('../workspacePolicy');
const { searchSingleFile } = require('../workspaceFileSearch');

const posix = path.posix;
const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const S_IFLNK = 0o120000;

function sftpCall(sftp, method, ...args) {
  return new Promise((resolve, reject) => {
    if (!sftp || typeof sftp[method] !== 'function') return reject(new Error(`sftp_method_unavailable:${method}`));
    sftp[method](...args, (err, value) => err ? reject(err) : resolve(value));
  });
}

function sftpErrorCode(err) {
  return String(err?.code || err?.message || '').toLowerCase();
}

function isMissingError(err) {
  const code = sftpErrorCode(err);
  return code === '2' || code.includes('no such file') || code.includes('not found') || code.includes('enoent');
}

function isDirectory(attrs: any = {}) {
  return (Number(attrs.mode || 0) & S_IFMT) === S_IFDIR;
}

function isFile(attrs: any = {}) {
  return (Number(attrs.mode || 0) & S_IFMT) === S_IFREG;
}

function isSymbolicLink(attrs: any = {}) {
  return (Number(attrs.mode || 0) & S_IFMT) === S_IFLNK;
}

function normalizeRelativePath(value) {
  const raw = (String(value == null ? '.' : value).trim() || '.').replaceAll('\\', '/');
  if (/[\0\r\n]/.test(raw) || posix.isAbsolute(raw) || /^[a-z]:/i.test(raw)) throw new Error('workspace_path_escape');
  const normalized = posix.normalize(raw).replace(/\/+$/, '');
  if (normalized === '..' || normalized.startsWith('../')) throw new Error('workspace_path_escape');
  return normalized === '' ? '.' : normalized;
}

function pathInside(root, candidate) {
  if (!posix.isAbsolute(candidate)) return false;
  const relative = posix.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('../') && !posix.isAbsolute(relative));
}

function workspaceRelativePath(root, value) {
  const raw = String(value == null ? '.' : value).trim() || '.';
  if (/[\0\r\n]/.test(raw)) throw new Error('workspace_path_escape');
  if (!posix.isAbsolute(raw)) return normalizeRelativePath(raw);
  const absolute = posix.normalize(raw);
  if (!pathInside(root, absolute)) throw new Error('workspace_path_escape');
  return normalizeRelativePath(posix.relative(root, absolute) || '.');
}

function wildcardToRegExp(pattern) {
  const escaped = String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function deniedByPolicy(relativePath, policy) {
  const normalized = String(relativePath || '').replace(/^\.\//, '');
  const segments = normalized.split('/').filter(Boolean);
  const basename = segments[segments.length - 1] || '';
  const patterns = [...(policy.denyPatterns || []), ...(policy.secrets?.denyPatterns || [])];
  return patterns.some((pattern) => {
    const raw = String(pattern || '').trim();
    if (!raw) return false;
    if (raw === '.env') return basename === '.env' || basename.startsWith('.env.');
    if (raw.includes('*')) {
      const re = wildcardToRegExp(raw);
      return re.test(basename) || re.test(normalized);
    }
    return basename === raw || segments.includes(raw) || normalized === raw || normalized.startsWith(`${raw}/`);
  });
}

function assertRemotePolicy(workspaceRoot, relativePath, policyInput, operation) {
  const policy = normalizeWorkspacePolicy(policyInput);
  const op = String(operation || 'read');
  if (op === 'write' && policy.writeMode === 'deny') throw new Error('path_not_allowed:write');
  if (op === 'execute' && policy.executeMode === 'deny') throw new Error('path_not_allowed:execute');
  if (deniedByPolicy(relativePath, policy)) throw new Error(`path_not_allowed:${op}`);
  const roots = Array.isArray(policy.readRoots) && policy.readRoots.length ? policy.readRoots : ['.'];
  const allowed = roots.some((root) => {
    try {
      const normalizedRoot = workspaceRelativePath(workspaceRoot, root);
      return normalizedRoot === '.' || relativePath === normalizedRoot || relativePath.startsWith(`${normalizedRoot}/`);
    } catch {
      return false;
    }
  });
  if (!allowed) throw new Error(`path_not_allowed:${op}`);
  return policy;
}

function shQuote(value) {
  return `'${String(value || '').replace(/'/g, `'"'"'`)}'`;
}

function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function isRemoteConnectionLoss(err) {
  const value = String(err?.code || err?.message || err || '').toLowerCase();
  return /ssh_connection|econn|epipe|socket|channel.*closed|no response|connection.*lost|connection.*reset/.test(value);
}

function remoteOperationAmbiguous(cause) {
  const err: any = new Error('remote_operation_ambiguous');
  err.code = 'remote_operation_ambiguous';
  err.cause = cause;
  return err;
}

class SshWorkspaceBackend {
  workspaceId: string;
  kind: string;
  platform: string;
  root: string;
  rootLabel: string;
  policy: any;
  session: any;
  canonicalRoot: string;

  constructor(options: any = {}) {
    this.workspaceId = String(options.workspaceId || '').trim();
    this.kind = 'ssh';
    this.platform = 'linux';
    this.root = posix.normalize(String(options.canonicalRoot || options.root || '').trim());
    this.rootLabel = String(options.rootLabel || posix.basename(this.root) || this.root).trim();
    this.policy = normalizeWorkspacePolicy(options.policy || {});
    this.session = options.session;
    this.canonicalRoot = '';
    if (!this.workspaceId || !posix.isAbsolute(this.root) || !this.session) throw new Error('ssh_workspace_backend_invalid');
  }

  async ensureReady(signal?: AbortSignal) {
    await this.session.ensureConnected(signal);
    await this.session.withSftp(async (sftp) => {
      const root = String(await sftpCall(sftp, 'realpath', this.root));
      if (!posix.isAbsolute(root)) throw new Error('ssh_workspace_root_invalid');
      const attrs: any = await sftpCall(sftp, 'stat', root);
      if (!isDirectory(attrs)) throw new Error('workspace_not_directory');
      this.canonicalRoot = posix.normalize(root);
      this.root = this.canonicalRoot;
    }, signal, { readOnly: true });
  }

  async spawnCodex(options: any = {}, signal?: AbortSignal) {
    const token = String(options.env?.PRIVATEARCHIVE_CODEX_API_KEY || '');
    if (/[\r\n\0]/.test(token)) throw new Error('codex_provider_token_invalid');
    const handle = await this.session.ensureConnected(signal);
    const version = await handle.exec({ command: 'codex --version', timeoutMs: 15000, maxOutputBytes: 1024 }, signal);
    if (!version.ok || String(version.stdout || '').trimEnd() !== `codex-cli ${codexVersion}`) {
      throw new Error(`codex_remote_version_required:${codexVersion}`);
    }
    const scope = crypto.createHash('sha256').update(this.workspaceId).digest('hex').slice(0, 24);
    // Read credentials over the encrypted channel, never in the remote command line.
    const command = [
      'IFS= read -r PRIVATEARCHIVE_CODEX_API_KEY || exit 65',
      'export PRIVATEARCHIVE_CODEX_API_KEY',
      `export CODEX_HOME="$HOME/.local/share/PrivateArchive/codex/${scope}"`,
      'umask 077',
      'mkdir -p -- "$CODEX_HOME" || exit 73',
      `cd -- ${shQuote(this.root)} || exit 72`,
      `exec codex app-server --listen stdio:// ${(options.args || []).map(shQuote).join(' ')}`
    ].join('\n');
    const child = await handle.spawnProcess(command, signal);
    child.stdin.write(`${token}\n`);
    return child;
  }

  async forwardCodexPort(localPort, signal?: AbortSignal) {
    const handle = await this.session.ensureConnected(signal);
    return await handle.forwardLocalPort(localPort, signal);
  }

  async stageCodexSkill(skill, signal?: AbortSignal) {
    const { listSkillResources, resolveSkillFile } = require('../skillStore');
    const resources = listSkillResources(skill, 2000);
    if (resources.truncated) throw new Error('codex_remote_skill_too_large');
    const files = ['SKILL.md', ...resources.files].map((relative) => ({
      relative, content: fs.readFileSync(resolveSkillFile(skill, relative))
    }));
    if (files.reduce((size, row) => size + row.content.length, 0) > 32 * 1024 * 1024) throw new Error('codex_remote_skill_too_large');
    const digest = crypto.createHash('sha256');
    for (const file of files) digest.update(file.relative).update(file.content);
    const directory = digest.digest('hex');
    const handle = await this.session.ensureConnected(signal);
    const home = await handle.exec({ command: 'printf %s "$HOME"', timeoutMs: 15000 }, signal);
    const remoteHome = String(home.stdout || '');
    if (!home.ok || !posix.isAbsolute(remoteHome) || /[\r\n\0]/.test(remoteHome)) throw new Error('codex_remote_home_invalid');
    const root = posix.join(remoteHome, '.local', 'share', 'PrivateArchive', 'codex-skills', directory);
    const dirs = [...new Set(files.map((file) => posix.dirname(posix.join(root, file.relative))))];
    const prepared = await handle.exec({ command: `umask 077; mkdir -p -- ${dirs.map(shQuote).join(' ')}`, timeoutMs: 15000 }, signal);
    if (!prepared.ok) throw new Error('codex_remote_skill_prepare_failed');
    await this.session.withSftp(async (sftp) => {
      for (const file of files) {
        if (signal?.aborted) throw new Error('ssh_operation_aborted');
        await sftpCall(sftp, 'writeFile', posix.join(root, file.relative), file.content, { mode: 0o600 });
      }
    }, signal);
    return posix.join(root, 'SKILL.md');
  }

  async nearestExistingRealPath(sftp, absolutePath) {
    let current = absolutePath;
    while (true) {
      try {
        return String(await sftpCall(sftp, 'realpath', current));
      } catch (err) {
        if (!isMissingError(err)) throw err;
      }
      const parent = posix.dirname(current);
      if (parent === current) throw new Error('workspace_path_parent_missing');
      current = parent;
    }
  }

  async resolvePath(relativePath, operation = 'read', options: any = {}) {
    const root = this.canonicalRoot || this.root;
    const relative = workspaceRelativePath(root, relativePath);
    assertRemotePolicy(root, relative, this.policy, operation);
    const absolutePath = relative === '.' ? root : posix.join(root, relative);
    return await this.session.withSftp(async (sftp) => {
      let canonicalPath;
      try {
        canonicalPath = String(await sftpCall(sftp, 'realpath', absolutePath));
      } catch (err) {
        if (!isMissingError(err) || options.allowMissing !== true) throw err;
        const canonicalParent = await this.nearestExistingRealPath(sftp, posix.dirname(absolutePath));
        canonicalPath = posix.join(canonicalParent, posix.basename(absolutePath));
      }
      canonicalPath = posix.normalize(canonicalPath);
      if (!pathInside(root, canonicalPath)) throw new Error('workspace_path_escape');
      return { root, absolutePath, canonicalPath, relativePath: relative };
    }, options.signal, { readOnly: true });
  }

  async lstat(relativePath) {
    const target = await this.resolvePath(relativePath, 'read', { allowMissing: true });
    return await this.session.withSftp(async (sftp) => {
      try {
        const attrs: any = await sftpCall(sftp, 'lstat', target.absolutePath);
        return {
          path: target.relativePath,
          size: Number(attrs.size || 0),
          mode: Number(attrs.mode || 0),
          mtimeMs: Number(attrs.mtime || 0) * 1000,
          isFile: isFile(attrs),
          isDirectory: isDirectory(attrs),
          isSymbolicLink: isSymbolicLink(attrs)
        };
      } catch (err) {
        if (isMissingError(err)) return null;
        throw err;
      }
    }, undefined, { readOnly: true });
  }

  async readdir(relativePath = '.') {
    const target = await this.resolvePath(relativePath, 'read');
    return await this.session.withSftp(async (sftp) => {
      const entries: any[] = await sftpCall(sftp, 'readdir', target.absolutePath) as any[];
      return entries.map((entry) => {
        const attrs = entry.attrs || {};
        return {
          name: String(entry.filename || ''),
          path: posix.join(target.relativePath === '.' ? '' : target.relativePath, String(entry.filename || '')),
          type: isDirectory(attrs) ? 'directory' : isFile(attrs) ? 'file' : isSymbolicLink(attrs) ? 'symlink' : 'other',
          isFile: isFile(attrs),
          isDirectory: isDirectory(attrs),
          isSymbolicLink: isSymbolicLink(attrs),
          size: Number(attrs.size || 0),
          mode: Number(attrs.mode || 0),
          mtimeMs: Number(attrs.mtime || 0) * 1000
        };
      }).sort((left, right) => left.name.localeCompare(right.name));
    }, undefined, { readOnly: true });
  }

  async readFile(relativePath, options: any = {}) {
    const target = await this.resolvePath(relativePath, 'read', { signal: options.signal });
    return await this.session.withSftp(async (sftp) => {
      const attrs: any = await sftpCall(sftp, 'stat', target.absolutePath);
      if (!isFile(attrs)) throw new Error('not_a_file');
      const maxBytes = Math.max(1, Number(options.maxBytes || options.max_bytes || 16 * 1024 * 1024));
      if (Number(attrs.size || 0) > maxBytes) throw new Error('workspace_file_too_large');
      const content: any = await sftpCall(sftp, 'readFile', target.absolutePath);
      const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content || '');
      if (buffer.length > maxBytes) throw new Error('workspace_file_too_large');
      return buffer;
    }, options.signal, { readOnly: true });
  }

  async ensureDirectory(sftp, absoluteDirectory) {
    const root = this.canonicalRoot || this.root;
    const relative = posix.relative(root, absoluteDirectory);
    if (relative === '' || relative === '.') return;
    let current = root;
    for (const segment of relative.split('/').filter(Boolean)) {
      current = posix.join(current, segment);
      try {
        const attrs: any = await sftpCall(sftp, 'stat', current);
        if (!isDirectory(attrs)) throw new Error('workspace_parent_not_directory');
      } catch (err) {
        if (!isMissingError(err)) throw err;
        await sftpCall(sftp, 'mkdir', current, { mode: 0o755 });
      }
      const canonical = String(await sftpCall(sftp, 'realpath', current));
      if (!pathInside(root, posix.normalize(canonical))) throw new Error('workspace_path_escape');
    }
  }

  async writeFileAtomic(relativePath, content, options: any = {}) {
    const target = await this.resolvePath(relativePath, 'write', { allowMissing: true, signal: options.signal });
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), options.encoding || 'utf8');
    let mutationStarted = false;
    try {
      return await this.session.withSftp(async (sftp) => {
        let current: Buffer | null = null;
        try {
          const value: any = await sftpCall(sftp, 'readFile', target.absolutePath);
          current = Buffer.isBuffer(value) ? value : Buffer.from(value || '');
        } catch (err) {
          if (!isMissingError(err)) throw err;
        }
        if (options.expectedExists === true && !current) throw new Error('stale_file');
        if (options.expectedExists === false && current) throw new Error('stale_file');
        const expectedHash = String(options.expectedHash || options.expected_hash || '').trim();
        if (expectedHash && (!current || hashBuffer(current) !== expectedHash)) throw new Error('stale_file');

        await this.ensureDirectory(sftp, posix.dirname(target.absolutePath));
        const tempPath = posix.join(
          posix.dirname(target.absolutePath),
          `.${posix.basename(target.absolutePath)}.agentic-${crypto.randomBytes(6).toString('hex')}.tmp`
        );
        try {
          mutationStarted = true;
          await sftpCall(sftp, 'writeFile', tempPath, buffer, { mode: options.mode || 0o644 });
          if (typeof sftp.ext_openssh_rename === 'function') {
            await sftpCall(sftp, 'ext_openssh_rename', tempPath, target.absolutePath);
          } else {
            await sftpCall(sftp, 'rename', tempPath, target.absolutePath);
          }
        } finally {
          try {
            await sftpCall(sftp, 'unlink', tempPath);
          } catch (err) {
            if (!isMissingError(err)) throw err;
          }
        }
        return { path: target.relativePath, size: buffer.length, sha256: hashBuffer(buffer) };
      }, options.signal);
    } catch (err) {
      if (mutationStarted && isRemoteConnectionLoss(err)) throw remoteOperationAmbiguous(err);
      throw err;
    }
  }

  async search(input: any = {}, signal?: AbortSignal) {
    const query = String(input.query || input.pattern || '').trim();
    if (!query) throw new Error('query_required');
    const searchRoot = await this.resolvePath(input.path || '.', 'read', { signal });
    const scope = await this.lstat(searchRoot.relativePath);
    if (scope?.isFile) return searchSingleFile(scope.path, input.target === 'files' ? '' :
      (await this.readFile(scope.path, { maxBytes: 2 * 1024 * 1024, signal })).toString('utf8'), input);
    const targetMode = String(input.target || 'content').trim() || 'content';
    const limit = Math.max(1, Math.min(200, Math.floor(Number(input.limit) || 50)));
    const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
    const pageResults = (rows) => {
      const results = rows.slice(offset, offset + limit);
      const truncated = rows.length > offset + limit;
      return { ok: true, query, target: targetMode, results, matches: results, truncated, nextOffset: truncated ? offset + limit : null };
    };
    const rgArgs = targetMode === 'files'
      ? `--line-buffered --files --hidden --glob '!.git'`
      : `--line-buffered --line-number --column --no-heading --color never -- ${shQuote(query)} .`;
    // Reserve 1 for ripgrep's no-match result; a missing executable needs SFTP fallback.
    const command = `cd -- ${shQuote(searchRoot.absolutePath)} && if command -v rg >/dev/null 2>&1; then rg ${rgArgs}; else exit 127; fi`;
    const onOutput = (chunk) => { if (chunk.length) input.onActivity?.(); };
    const result: any = await this.session.exec({
      command, idleTimeoutMs: 0, timeoutMs: 0,
      maxOutputBytes: 5 * 1024 * 1024, readOnly: true,
      onStdout: onOutput, onStderr: onOutput
    }, signal);
    if (result.ok || result.exitCode === 1) {
      const rows = String(result.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => {
        const match = targetMode === 'files' ? null : line.match(/^(.+?):(\d+):(\d+):(.*)$/);
        if (targetMode !== 'files' && !match) return null;
        try {
          const file = normalizeRelativePath(targetMode === 'files' ? line : match[1]);
          const relative = normalizeRelativePath(posix.join(searchRoot.relativePath === '.' ? '' : searchRoot.relativePath, file));
          assertRemotePolicy(this.canonicalRoot || this.root, relative, this.policy, 'read');
          if (targetMode === 'files') {
            return relative.toLowerCase().includes(query.toLowerCase()) ? { path: relative } : null;
          }
          return { path: relative, line: Number(match[2]), column: Number(match[3]), snippet: match[4] };
        } catch {
          return null;
        }
      }).filter(Boolean);
      return pageResults(rows);
    }
    // Fall back to SFTP when the optional remote executable is absent or fails.
    const results: any[] = [];
    const stack = [searchRoot.relativePath];
    let visited = 0;
    while (stack.length && visited < 5000 && results.length < offset + limit + 1) {
      const current = stack.pop();
      let entries = [];
      try {
        entries = await this.readdir(current);
      } catch {
        continue;
      }
      for (const entry of entries) {
        try {
          assertRemotePolicy(this.canonicalRoot || this.root, entry.path, this.policy, 'read');
        } catch {
          continue;
        }
        if (entry.isDirectory) stack.push(entry.path);
        if (!entry.isFile) continue;
        visited += 1;
        if (targetMode === 'files') {
          if (entry.path.toLowerCase().includes(query.toLowerCase())) results.push({ path: entry.path });
        } else {
          try {
            const text = (await this.readFile(entry.path, { maxBytes: 2 * 1024 * 1024, signal })).toString('utf8');
            const index = text.toLowerCase().indexOf(query.toLowerCase());
            if (index >= 0) results.push({ path: entry.path, line: text.slice(0, index).split(/\r?\n/).length, snippet: text.split(/\r?\n/)[text.slice(0, index).split(/\r?\n/).length - 1] || '' });
          } catch {
            // Ignore non-text, denied, and oversized files in fallback search.
          }
        }
        if (visited >= 5000 || results.length >= offset + limit + 1) break;
      }
    }
    return pageResults(results);
  }

  async exec(input: any = {}, signal?: AbortSignal) {
    const command = String(input.command || '').trim();
    if (!command) throw new Error('command_required');
    const cwd = await this.resolvePath(input.cwd || input.workdir || '.', 'execute', { signal });
    return await this.session.exec({
      ...input,
      command: `cd -- ${shQuote(cwd.absolutePath)} && /bin/sh -lc ${shQuote(command)}`
    }, signal);
  }
}

function createSshWorkspaceBackend(options: any = {}) {
  return new SshWorkspaceBackend(options);
}

module.exports = {
  normalizeRelativePath,
  assertRemotePolicy,
  shQuote,
  isRemoteConnectionLoss,
  remoteOperationAmbiguous,
  SshWorkspaceBackend,
  createSshWorkspaceBackend
};
