const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSshWorkspaceBackend, isMissingError } = require('./ssh/sshWorkspaceBackend');

const MAX_HISTORY_FILE_BYTES = 256 * 1024 * 1024;
const HISTORY_PATH = '.agentic/history';

function parseHistoryJson(content) {
  try {
    return content === null ? null : JSON.parse(content.toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function createWorkspaceHistoryFiles(workspace, backend = null) {
  const remote = workspace.kind === 'ssh';
  // The app owns these files. Tool policy still applies to the separate backend
  // passed to the model, including when the workspace is read-only for tools.
  const historyBackend = remote ? createSshWorkspaceBackend({
    workspaceId: workspace.id, root: backend.root, session: backend.session
  }) : null;
  const root = remote ? backend.root : fs.realpathSync(workspace.root);

  function relativeName(name) {
    const parts = name.split('/');
    if (parts.some(part => !/^[A-Za-z0-9_.-]+$/.test(part) || part === '.' || part === '..')) {
      throw new Error('workspace_agentic_history_path_escape');
    }
    return `${HISTORY_PATH}/${name}`;
  }

  function localPath(name) {
    let current = root;
    const parts = relativeName(name).split('/');
    for (const part of parts) {
      current = path.join(current, part);
      if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw new Error('workspace_agentic_history_symlink');
      }
    }
    return current;
  }

  async function read(name, requireFile = false) {
    try {
      return remote
        ? await historyBackend.readFile(relativeName(name), { maxBytes: MAX_HISTORY_FILE_BYTES })
        : fs.readFileSync(localPath(name));
    } catch (error) {
      if (!requireFile && isMissingError(error)) return null;
      throw error;
    }
  }

  async function list(name) {
    try {
      if (remote) return (await historyBackend.readdir(relativeName(name))).filter(entry => entry.isFile);
      return fs.readdirSync(localPath(name), { withFileTypes: true }).filter(entry => entry.isFile());
    } catch (error) {
      if (isMissingError(error)) return [];
      throw error;
    }
  }

  async function write(name, value, options: any = {}) {
    if (remote) {
      return await historyBackend.writeFileAtomic(relativeName(name), value, { ...options, mode: 0o600 });
    }
    const file = localPath(name);
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      fs.writeFileSync(temporary, value, { mode: 0o600, flag: 'wx' });
      const exists = fs.existsSync(file);
      if ((options.expectedExists === false && exists) ||
        (options.expectedHash && (!exists || crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== options.expectedHash))) {
        throw new Error('stale_file');
      }
      fs.renameSync(temporary, file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  async function writeJson(name, value) {
    return await write(name, JSON.stringify(value));
  }

  async function readJson(name, requireFile = false) {
    return parseHistoryJson(await read(name, requireFile));
  }

  async function remove(name) {
    try {
      if (remote) await historyBackend.removeFile(relativeName(name));
      else fs.unlinkSync(localPath(name));
    } catch (error) {
      if (!isMissingError(error)) throw error;
    }
  }

  async function ensureGitignore() {
    const name = '.gitignore';
    const existing = remote ? await historyBackend.lstat(relativeName(name)) : fs.existsSync(localPath(name));
    if (existing) return;
    try {
      await write(name, '*\n', { expectedExists: false });
    } catch (error) {
      if (error?.message !== 'stale_file' && error?.code !== 'EEXIST') throw error;
    }
  }

  return { root, remote, localPath, read, list, write, writeJson, readJson, remove, ensureGitignore };
}

module.exports = { createWorkspaceHistoryFiles };
