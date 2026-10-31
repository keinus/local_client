const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { assertPathAllowed } = require('./toolGuards');
const { searchSingleFile } = require('./workspaceFileSearch');

function abortError(signal) {
  const err: any = new Error(String(signal?.reason || 'agentic_tool_aborted'));
  err.name = 'AbortError';
  err.code = 'agentic_tool_aborted';
  return err;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

function isContainedPath(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function nearestExistingRealPath(candidate) {
  let current = path.resolve(candidate);
  while (true) {
    try {
      return await fs.promises.realpath(current);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error('workspace_path_parent_missing');
    current = parent;
  }
}

function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function entryType(entry) {
  if (entry.isDirectory()) return 'directory';
  if (entry.isFile()) return 'file';
  if (entry.isSymbolicLink()) return 'symlink';
  return 'other';
}

class LocalWorkspaceBackend {
  workspaceId: string;
  kind: string;
  platform: string;
  root: string;
  rootLabel: string;
  policy: any;
  canonicalRoot: string;

  constructor(options: any = {}) {
    this.workspaceId = String(options.workspaceId || '').trim();
    this.kind = 'local';
    this.platform = process.platform;
    this.root = path.resolve(String(options.workspaceRoot || options.root || '').trim());
    this.rootLabel = String(options.rootLabel || path.basename(this.root) || this.root).trim();
    this.policy = options.policy && typeof options.policy === 'object' ? options.policy : {};
    this.canonicalRoot = '';
    if (!this.workspaceId || !this.root) throw new Error('workspace_required');
  }

  async ensureReady(signal?: AbortSignal) {
    throwIfAborted(signal);
    const stat = await fs.promises.stat(this.root);
    if (!stat.isDirectory()) throw new Error('workspace_not_directory');
    this.canonicalRoot = await fs.promises.realpath(this.root);
    throwIfAborted(signal);
  }

  async resolvePath(relativePath, operation = 'read', options: any = {}) {
    const target = assertPathAllowed(this.root, relativePath, this.policy, operation);
    const rootRealPath = this.canonicalRoot || await fs.promises.realpath(this.root);
    let containmentCandidate;
    try {
      containmentCandidate = await fs.promises.realpath(target.absolutePath);
    } catch (err) {
      if (err?.code !== 'ENOENT' || options.allowMissing !== true) throw err;
      containmentCandidate = await nearestExistingRealPath(path.dirname(target.absolutePath));
    }
    if (!isContainedPath(rootRealPath, containmentCandidate)) throw new Error('workspace_path_escape');
    return {
      ...target,
      root: rootRealPath,
      canonicalPath: containmentCandidate
    };
  }

  async lstat(relativePath) {
    const target = await this.resolvePath(relativePath, 'read', { allowMissing: true });
    try {
      const stat = await fs.promises.lstat(target.absolutePath);
      return {
        path: target.relativePath.replaceAll('\\', '/'),
        size: stat.size,
        mode: stat.mode,
        mtimeMs: stat.mtimeMs,
        isFile: stat.isFile(),
        isDirectory: stat.isDirectory(),
        isSymbolicLink: stat.isSymbolicLink()
      };
    } catch (err) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }
  }

  async readdir(relativePath = '.') {
    const target = await this.resolvePath(relativePath, 'read');
    const entries = await fs.promises.readdir(target.absolutePath, { withFileTypes: true });
    return entries
      .map((entry) => ({
        name: entry.name,
        path: path.join(target.relativePath === '.' ? '' : target.relativePath, entry.name).replaceAll('\\', '/'),
        type: entryType(entry),
        isFile: entry.isFile(),
        isDirectory: entry.isDirectory(),
        isSymbolicLink: entry.isSymbolicLink()
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  async readFile(relativePath, options: any = {}) {
    throwIfAborted(options.signal);
    const target = await this.resolvePath(relativePath, 'read');
    const stat = await fs.promises.stat(target.absolutePath);
    if (!stat.isFile()) throw new Error('not_a_file');
    const maxBytes = Math.max(1, Number(options.maxBytes || options.max_bytes || 16 * 1024 * 1024));
    if (stat.size > maxBytes) throw new Error('workspace_file_too_large');
    const content = await fs.promises.readFile(target.absolutePath);
    throwIfAborted(options.signal);
    return content;
  }

  async writeFileAtomic(relativePath, content, options: any = {}) {
    throwIfAborted(options.signal);
    const target = await this.resolvePath(relativePath, 'write', { allowMissing: true });
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), options.encoding || 'utf8');
    let current: Buffer | null = null;
    try {
      current = await fs.promises.readFile(target.absolutePath);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    if (options.expectedExists === true && !current) throw new Error('stale_file');
    if (options.expectedExists === false && current) throw new Error('stale_file');
    const expectedHash = String(options.expectedHash || options.expected_hash || '').trim();
    if (expectedHash && (!current || hashBuffer(current) !== expectedHash)) throw new Error('stale_file');

    await fs.promises.mkdir(path.dirname(target.absolutePath), { recursive: true });
    const tempPath = path.join(
      path.dirname(target.absolutePath),
      `.${path.basename(target.absolutePath)}.agentic-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`
    );
    try {
      await fs.promises.writeFile(tempPath, buffer, { mode: options.mode });
      throwIfAborted(options.signal);
      await fs.promises.rename(tempPath, target.absolutePath);
    } finally {
      try {
        await fs.promises.unlink(tempPath);
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
    }
    return {
      path: target.relativePath.replaceAll('\\', '/'),
      size: buffer.length,
      sha256: hashBuffer(buffer)
    };
  }

  async search(input: any = {}, signal?: AbortSignal) {
    throwIfAborted(signal);
    const query = String(input.query || input.pattern || '').toLowerCase();
    if (!query) throw new Error('query_required');
    const root = String(input.path || '.').trim() || '.';
    const scope = await this.lstat(root);
    if (scope?.isFile) return searchSingleFile(scope.path, input.target === 'files' ? '' :
      (await this.readFile(root, { maxBytes: 2 * 1024 * 1024, signal })).toString('utf8'), input);
    const targetMode = String(input.target || 'content').trim() || 'content';
    const limit = Math.max(1, Math.min(200, Number(input.limit || 50)));
    const maxFiles = Math.max(limit, Math.min(5000, Number(input.maxFiles || input.max_files || 5000)));
    const results: any[] = [];
    const stack = [root];
    let visited = 0;
    while (stack.length && visited < maxFiles && results.length < limit) {
      throwIfAborted(signal);
      const current = stack.pop();
      let entries = [];
      try {
        entries = await this.readdir(current);
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isDirectory) {
          stack.push(entry.path);
          continue;
        }
        if (!entry.isFile) continue;
        visited += 1;
        if (targetMode === 'files') {
          if (entry.path.toLowerCase().includes(query)) results.push({ path: entry.path });
        } else {
          try {
            const content = (await this.readFile(entry.path, { maxBytes: 2 * 1024 * 1024, signal })).toString('utf8');
            const index = content.toLowerCase().indexOf(query);
            if (index >= 0) {
              const line = content.slice(0, index).split(/\r?\n/).length;
              results.push({ path: entry.path, line, snippet: content.split(/\r?\n/)[line - 1] || '' });
            }
          } catch {
            // Skip binary, oversized, denied, and transiently unavailable files.
          }
        }
        if (visited >= maxFiles || results.length >= limit) break;
      }
    }
    return { query, target: targetMode, results, matches: results, truncated: results.length >= limit };
  }

  async exec(input: any = {}, signal?: AbortSignal) {
    throwIfAborted(signal);
    const command = String(input.command || '').trim();
    if (!command) throw new Error('command_required');
    const args = Array.isArray(input.args) ? input.args.map(String) : [];
    const cwdTarget = await this.resolvePath(input.cwd || input.workdir || '.', 'execute');
    const timeoutMs = Math.max(100, Math.min(1800000, Number(input.timeoutMs || input.timeout_ms || 300000)));
    const maxOutputBytes = Math.max(1024, Math.min(16 * 1024 * 1024, Number(input.maxOutputBytes || input.max_output_bytes || 1024 * 1024)));
    return await new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: cwdTarget.absolutePath,
        windowsHide: true,
        shell: input.shell === true,
        env: input.env && typeof input.env === 'object' ? { ...process.env, ...input.env } : process.env,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stdout = Buffer.alloc(0);
      let stderr = Buffer.alloc(0);
      let settled = false;
      const append = (current, chunk) => Buffer.concat([current, Buffer.from(chunk)]).subarray(-maxOutputBytes);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
      };
      const finishError = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const onAbort = () => {
        child.kill();
        finishError(abortError(signal));
      };
      const timer = setTimeout(() => {
        child.kill();
        const err: any = new Error('terminal_timeout');
        err.code = 'terminal_timeout';
        finishError(err);
      }, timeoutMs);
      child.stdout?.on('data', (chunk) => {
        stdout = append(stdout, chunk);
        input.onStdout?.(Buffer.from(chunk));
      });
      child.stderr?.on('data', (chunk) => {
        stderr = append(stderr, chunk);
        input.onStderr?.(Buffer.from(chunk));
      });
      child.on('error', finishError);
      child.on('close', (code, exitSignal) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          ok: code === 0,
          exitCode: code,
          signal: exitSignal || '',
          stdout: stdout.toString(input.encoding || 'utf8'),
          stderr: stderr.toString(input.encoding || 'utf8'),
          cwd: cwdTarget.absolutePath
        });
      });
      signal?.addEventListener?.('abort', onAbort, { once: true });
    });
  }
}

function createLocalWorkspaceBackend(options: any = {}) {
  return new LocalWorkspaceBackend(options);
}

module.exports = {
  LocalWorkspaceBackend,
  createLocalWorkspaceBackend
};
