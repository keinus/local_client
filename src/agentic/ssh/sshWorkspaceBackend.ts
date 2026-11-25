const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { normalizeWorkspacePolicy } = require('../workspacePolicy');
const { searchSingleFile } = require('../workspaceFileSearch');

const posix = path.posix;
const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const S_IFLNK = 0o120000;
const writesByWorkspace = new Map<string, Promise<any>>();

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

function staleFile() {
  return Object.assign(new Error('stale_file'), { code: 'stale_file' });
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

// SFTP v3 does not expose POSIX access ACLs. Operate on verified open file descriptors
// so a path replacement cannot redirect the metadata write outside the remote workspace.
const copyPosixAccess = [
  'import os, stat, sys',
  'def checked(path):',
  '    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)',
  '    info = os.fstat(fd)',
  '    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or os.readlink("/proc/self/fd/" + str(fd)) != path: sys.exit(1)',
  '    return fd',
  'def attrs(fd):',
  '    return {key: os.getxattr(fd, key) for key in os.listxattr(fd) if not key.startswith("user.")}',
  'def access(fd):',
  '    s = os.fstat(fd)',
  '    return (s.st_uid, s.st_gid, stat.S_IMODE(s.st_mode), attrs(fd))',
  'src, dst = (checked(path) for path in sys.argv[1:])',
  'uid, gid, mode, original = access(src)',
  'old_uid, old_gid, old_mode, inherited = access(dst)',
  'if old_mode & 0o077 or mode & 0o7000: sys.exit(1)',
  'key = "system.posix_acl_access"',
  'if {k:v for k,v in original.items() if k != key} != {k:v for k,v in inherited.items() if k != key}: sys.exit(1)',
  'if (uid, gid) != (old_uid, old_gid): os.fchown(dst, uid, gid)',
  'if key in original: os.setxattr(dst, key, original[key])',
  'elif key in inherited: os.removexattr(dst, key)',
  'os.fchmod(dst, mode)',
  'if access(src) != access(dst): sys.exit(1)'
].join('\n');

function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

// Read one extra byte to detect growth after stat without allocating or transferring the whole file.
async function readBounded(sftp, file: string, maxBytes: number, signal?: AbortSignal) {
  const handle = await sftpCall(sftp, 'open', file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(maxBytes + 1);
    let count = 0;
    while (count < buffer.length) {
      signal?.throwIfAborted();
      const read = Number(await sftpCall(sftp, 'read', handle, buffer, count, buffer.length - count, count));
      if (!read) break;
      count += read;
    }
    if (count > maxBytes) throw new Error('workspace_file_too_large');
    return buffer.subarray(0, count);
  } finally { await sftpCall(sftp, 'close', handle); }
}

function isRemoteConnectionLoss(err) {
  if ([6, 7].includes(Number(err?.code))) return true;
  const value = (String(err?.code || '') + ' ' + String(err?.message || err || '')).toLowerCase();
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
  currentPolicy?: () => any;
  session: any;
  canonicalRoot: string;

  constructor(options: any = {}) {
    this.workspaceId = String(options.workspaceId || '').trim();
    this.kind = 'ssh';
    this.platform = 'linux';
    this.root = posix.normalize(String(options.canonicalRoot || options.root || '').trim());
    this.rootLabel = String(options.rootLabel || posix.basename(this.root) || this.root).trim();
    this.policy = normalizeWorkspacePolicy(options.policy || {});
    this.currentPolicy = options.currentPolicy;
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

  async nearestExistingRealPath(sftp, absolutePath) {
    let current = absolutePath;
    while (true) {
      try {
        const canonical = String(await sftpCall(sftp, 'realpath', current));
        return posix.join(canonical, posix.relative(current, absolutePath));
      } catch (err) {
        if (!isMissingError(err)) throw err;
      }
      const parent = posix.dirname(current);
      if (parent === current) throw new Error('workspace_path_parent_missing');
      current = parent;
    }
  }

  async resolvePath(relativePath, operation = 'read', options: any = {}) {
    return await this.session.withSftp(sftp => this.resolveSftpPath(sftp, relativePath, operation, options),
      options.signal, { readOnly: true });
  }

  async resolveSftpPath(sftp, relativePath, operation, options) {
    const root = this.canonicalRoot || this.root;
    const relative = workspaceRelativePath(root, relativePath);
    const policy = assertRemotePolicy(root, relative, this.policy, operation);
    const absolutePath = relative === '.' ? root : posix.join(root, relative);
    let canonicalPath;
    try {
      canonicalPath = String(await sftpCall(sftp, 'realpath', absolutePath));
    } catch (err) {
      if (!isMissingError(err) || options.allowMissing !== true) throw err;
      if (options.regularFile) {
        let link;
        try { link = await sftpCall(sftp, 'lstat', absolutePath); }
        catch (statError) { if (!isMissingError(statError)) throw statError; }
        if (link) throw new Error('workspace_symlink_not_allowed');
      }
      const canonicalParent = await this.nearestExistingRealPath(sftp, posix.dirname(absolutePath));
      canonicalPath = posix.join(canonicalParent, posix.basename(absolutePath));
    }
    canonicalPath = posix.normalize(canonicalPath);
    if (!pathInside(root, canonicalPath)) throw new Error('workspace_path_escape');
    const canonicalRelative = workspaceRelativePath(root, canonicalPath);
    if (!policy.allowSymlinks && canonicalRelative !== relative) throw new Error('workspace_symlink_not_allowed');
    assertRemotePolicy(root, canonicalRelative, policy, operation);
    let attrs: any = null;
    if (options.regularFile) {
      try { attrs = await sftpCall(sftp, 'lstat', canonicalPath); }
      catch (err) { if (!isMissingError(err) || !options.allowMissing) throw err; }
      if (attrs && !isFile(attrs)) throw new Error('path_not_allowed:' + operation);
      if (attrs && operation === 'write' && !(attrs.mode & 0o222)) throw new Error('path_not_allowed:write');
      if (attrs && attrs.size > options.maxBytes) throw new Error('workspace_file_too_large');
    }
    return { root, absolutePath, canonicalPath, relativePath: relative, attrs };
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

  async readdir(relativePath = '.', signal?: AbortSignal) {
    const target = await this.resolvePath(relativePath, 'read', { signal });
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
    }, signal, { readOnly: true });
  }

  async readFile(relativePath, options: any = {}) {
    const maxBytes = Math.max(1, Number(options.maxBytes || options.max_bytes || 16 * 1024 * 1024));
    return await this.session.withSftp(async (sftp) => {
      const target = await this.resolveSftpPath(sftp, relativePath, 'read', { regularFile: options.regularFile, maxBytes });
      const attrs: any = target.attrs || await sftpCall(sftp, 'stat', target.absolutePath);
      if (!isFile(attrs)) throw new Error('not_a_file');
      if (Number(attrs.size || 0) > maxBytes) throw new Error('workspace_file_too_large');
      if (options.regularFile) return await readBounded(sftp, target.canonicalPath, maxBytes, options.signal);
      const content: any = await sftpCall(sftp, 'readFile', target.absolutePath);
      const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content || '');
      if (buffer.length > maxBytes) throw new Error('workspace_file_too_large');
      return buffer;
    }, options.signal, { readOnly: true });
  }

  async ensureDirectory(sftp, absoluteDirectory, signal?: AbortSignal) {
    const root = this.canonicalRoot || this.root;
    const relative = posix.relative(root, absoluteDirectory);
    if (relative === '' || relative === '.') return;
    let current = root;
    for (const segment of relative.split('/').filter(Boolean)) {
      signal?.throwIfAborted();
      current = posix.join(current, segment);
      try {
        const attrs: any = await sftpCall(sftp, 'stat', current);
        if (!isDirectory(attrs)) throw new Error('workspace_parent_not_directory');
      } catch (err) {
        if (!isMissingError(err)) throw err;
        signal?.throwIfAborted();
        try {
          await sftpCall(sftp, 'mkdir', current, { mode: 0o755 });
        } catch (mkdirError) {
          const attrs = await sftpCall(sftp, 'stat', current).catch(() => null);
          if (!attrs || !isDirectory(attrs)) throw mkdirError;
        }
      }
      const canonical = String(await sftpCall(sftp, 'realpath', current));
      if (!pathInside(root, posix.normalize(canonical))) throw new Error('workspace_path_escape');
    }
  }

  async writeFileAtomic(relativePath, content, options: any = {}) {
    const target = await this.resolvePath(relativePath, 'write', { allowMissing: true, signal: options.signal });
    const key = `${this.workspaceId}:${target.canonicalPath}`;
    const previous = writesByWorkspace.get(key);
    const write = (previous || Promise.resolve()).catch(() => {}).then(
      () => this.writeResolvedFile(target, content, options));
    writesByWorkspace.set(key, write);
    try { return await write; }
    finally { if (writesByWorkspace.get(key) === write) writesByWorkspace.delete(key); }
  }

  async removeFile(relativePath) {
    const target = await this.resolvePath(relativePath, 'write');
    await this.session.withSftp(sftp => sftpCall(sftp, 'unlink', target.absolutePath));
  }

  async writeResolvedFile(target, content, options) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), options.encoding || 'utf8');
    const signal = options.signal;
    let mutationStarted = false;
    try {
      signal?.throwIfAborted();
      return await this.session.withSftp(async (sftp, handle) => {
        const destination = options.preserveMode ? target.canonicalPath : target.absolutePath;
        const checksExistence = typeof options.expectedExists === 'boolean';
        const expectedHash = String(options.expectedHash || options.expected_hash || '').trim();
        const checkCurrent = async (publish = false) => {
          const resolved = await this.resolveSftpPath(sftp, target.relativePath, 'write', {
            allowMissing: true, regularFile: options.preserveMode, maxBytes: options.maxBytes
          });
          if (resolved.canonicalPath !== target.canonicalPath) throw staleFile();
          let attrs = resolved.attrs;
          if (!options.preserveMode && (checksExistence || expectedHash)) {
            try { attrs = await sftpCall(sftp, 'stat', destination); }
            catch (err) { if (!isMissingError(err)) throw err; }
          }
          if (checksExistence && Boolean(attrs) !== options.expectedExists) throw staleFile();
          if (expectedHash) {
            if (!attrs) throw staleFile();
            if (attrs.size > options.maxBytes) throw new Error('workspace_file_too_large');
            const value: any = options.preserveMode && options.maxBytes
              ? await readBounded(sftp, destination, options.maxBytes, signal) : await sftpCall(sftp, 'readFile', destination);
            const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value || '');
            if (bytes.length > options.maxBytes) throw new Error('workspace_file_too_large');
            if (hashBuffer(bytes) !== expectedHash) throw staleFile();
          }
          options.beforeCommit?.(resolved, publish);
          return attrs;
        };
        if (buffer.length > options.maxBytes) throw new Error('workspace_file_too_large');
        const original = await checkCurrent();
        const shared = options.preserveMode && Boolean(original?.mode & 0o077);
        if (shared && (!options.assertAclAccess || !handle?.exec)) throw new Error('workspace_memory_acl_unavailable');
        if (shared) options.assertAclAccess(target);

        signal?.throwIfAborted();
        await this.ensureDirectory(sftp, posix.dirname(destination), signal);
        const tempPath = posix.join(
          posix.dirname(destination),
          `.${posix.basename(destination)}.agentic-${crypto.randomBytes(12).toString('hex')}.tmp`
        );
        let ownsTemp = false;
        try {
          signal?.throwIfAborted();
          mutationStarted = true;
          await sftpCall(sftp, 'writeFile', tempPath, buffer, { flag: 'wx', mode: options.preserveMode ? 0o600 : options.mode ?? 0o644 });
          ownsTemp = true;
          if (shared) {
            options.assertAclAccess(target);
            signal?.throwIfAborted();
            const command = '/usr/bin/python3 -I -S -c ' + shQuote(copyPosixAccess) + ' ' + shQuote(destination) + ' ' + shQuote(tempPath);
            const result = await handle.exec({ command, timeoutMs: 10000, maxOutputBytes: 1024 }, signal);
            if (!result?.ok) throw new Error('workspace_memory_acl_unavailable');
          } else if (original && options.preserveMode) {
            const temp: any = await sftpCall(sftp, 'lstat', tempPath);
            if (!isFile(temp) || !Number.isInteger(original.uid) || !Number.isInteger(original.gid)) throw new Error('workspace_memory_acl_unavailable');
            if (original.uid !== temp.uid || original.gid !== temp.gid) {
              await sftpCall(sftp, 'chown', tempPath, original.uid, original.gid);
            }
            if ((original.mode & 0o7777) !== (temp.mode & 0o7777)) {
              await sftpCall(sftp, 'chmod', tempPath, original.mode & 0o7777);
            }
          }
          const latest = await checkCurrent(true);
          if (original && options.preserveMode && (original.mode !== latest?.mode || original.uid !== latest.uid
            || original.gid !== latest.gid)) throw staleFile();
          signal?.throwIfAborted();
          if (options.expectedExists !== false && typeof sftp.ext_openssh_rename === 'function') {
            try { await sftpCall(sftp, 'ext_openssh_rename', tempPath, destination); }
            catch (err) {
              if (Number(err.code) !== 8 && !/does not support this extended request/i.test(err.message)) throw err;
              await checkCurrent(true);
              signal?.throwIfAborted();
              await sftpCall(sftp, 'rename', tempPath, destination);
            }
          } else {
            await sftpCall(sftp, 'rename', tempPath, destination);
          }
          ownsTemp = false;
        } finally {
          // Cleanup must not mask an ambiguous rename or remove the destination on legacy servers.
          if (ownsTemp) await sftpCall(sftp, 'unlink', tempPath).catch(() => {});
        }
        return { path: target.relativePath, size: buffer.length, sha256: hashBuffer(buffer) };
      }, signal);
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
    const pageResults = (rows, scanLimited = false) => {
      const results = rows.slice(offset, offset + limit);
      const truncated = rows.length > offset + limit;
      return { ok: true, query, target: targetMode, results, matches: results, truncated, scanLimited, nextOffset: truncated ? offset + limit : null };
    };
    const rgArgs = targetMode === 'files'
      ? `--line-buffered --files --hidden --glob '!.git'`
      : `--line-buffered --line-number --column --no-heading --color never -- ${shQuote(query)} .`;
    // Reserve 1 for ripgrep's no-match result; a missing executable needs SFTP fallback.
    const command = `cd -- ${shQuote(searchRoot.absolutePath)} && if command -v rg >/dev/null 2>&1; then rg ${rgArgs}; else exit 127; fi`;
    const onOutput = (chunk) => { if (chunk.length) input.onActivity?.(); };
    const result: any = input.sftpOnly ? null : await this.session.exec({
      command, idleTimeoutMs: 0, timeoutMs: 0,
      maxOutputBytes: 5 * 1024 * 1024, readOnly: true,
      onStdout: onOutput, onStderr: onOutput
    }, signal);
    if (result?.ok || result?.exitCode === 1) {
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
    const scanLimit = input.sftpOnly ? 1000 : 5000;
    let bytesLeft = input.sftpOnly ? 8 * 1024 * 1024 : Infinity;
    let visited = 0;
    while (stack.length && visited < scanLimit && bytesLeft > 0 && results.length < offset + limit + 1) {
      signal?.throwIfAborted();
      const current = stack.pop();
      let entries = [];
      try {
        entries = await this.readdir(current, signal);
      } catch {
        continue;
      }
      for (const entry of entries) {
        signal?.throwIfAborted();
        if (visited >= scanLimit || bytesLeft <= 0 || results.length >= offset + limit + 1) break;
        if (input.sftpOnly) visited += 1;
        try {
          assertRemotePolicy(this.canonicalRoot || this.root, entry.path, this.policy, 'read');
        } catch {
          continue;
        }
        if (entry.isDirectory) stack.push(entry.path);
        if (!entry.isFile) continue;
        if (!input.sftpOnly) visited += 1;
        if (targetMode === 'files') {
          if (entry.path.toLowerCase().includes(query.toLowerCase())) results.push({ path: entry.path });
        } else {
          try {
            const buffer = await this.readFile(entry.path, { maxBytes: Math.min(2 * 1024 * 1024, bytesLeft), signal });
            bytesLeft -= buffer.length;
            const text = buffer.toString('utf8');
            const index = text.toLowerCase().indexOf(query.toLowerCase());
            if (index >= 0) results.push({ path: entry.path, line: text.slice(0, index).split(/\r?\n/).length, snippet: text.split(/\r?\n/)[text.slice(0, index).split(/\r?\n/).length - 1] || '' });
          } catch {
            // Ignore non-text, denied, and oversized files in fallback search.
          }
        }
      }
    }
    return pageResults(results, visited >= scanLimit || bytesLeft <= 0);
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
  isMissingError,
  isRemoteConnectionLoss,
  remoteOperationAmbiguous,
  SshWorkspaceBackend,
  createSshWorkspaceBackend
};
