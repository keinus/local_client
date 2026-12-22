/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createSshConnectionController } = require('../src/agentic/ssh/sshConnectionController');
const { registerAgenticWorkspaceIpc } = require('../src/ipc/registerAgenticWorkspaceIpc');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const directoryMode = 0o040755;
const fileMode = 0o100644;

function createSftp() {
  const files = new Map([
    ['/home/agentic/project/README.md', Buffer.from('remote project')]
  ]);
  const directories = new Set(['/', '/home', '/home/agentic', '/home/agentic/project', '/home/agentic/project/src']);
  const normalized = (value) => value === '.' ? '/home/agentic' : path.posix.normalize(String(value));
  const attrs = (value) => directories.has(value)
    ? { mode: directoryMode, size: 0, mtime: 1 }
    : files.has(value) ? { mode: fileMode, size: files.get(value).length, mtime: 1 } : null;
  return {
    realpath(value, callback) {
      const resolved = normalized(value);
      if (!attrs(resolved)) return callback(Object.assign(new Error('not found'), { code: 2 }));
      callback(null, resolved);
    },
    stat(value, callback) {
      const result = attrs(normalized(value));
      if (!result) return callback(Object.assign(new Error('not found'), { code: 2 }));
      callback(null, result);
    },
    lstat(value, callback) {
      this.stat(value, callback);
    },
    readdir(value, callback) {
      const root = normalized(value);
      const names = [...directories]
        .filter((candidate) => candidate !== root && path.posix.dirname(candidate) === root)
        .map((candidate) => ({ filename: path.posix.basename(candidate), attrs: attrs(candidate) }));
      for (const candidate of files.keys()) {
        if (path.posix.dirname(candidate) === root) names.push({ filename: path.posix.basename(candidate), attrs: attrs(candidate) });
      }
      callback(null, names);
    },
    readFile(value, callback) {
      const data = files.get(normalized(value));
      if (!data) return callback(Object.assign(new Error('not found'), { code: 2 }));
      callback(null, Buffer.from(data));
    },
    end() {}
  };
}

class FakeSession extends EventEmitter {
  workspaceId: string;
  targetId: string;
  state: string;
  generation: number;
  sftp: any;

  constructor(workspaceId, targetId) {
    super();
    this.workspaceId = workspaceId;
    this.targetId = targetId;
    this.state = 'disconnected';
    this.generation = 0;
    this.sftp = createSftp();
  }

  snapshot() {
    return { workspaceId: this.workspaceId, targetId: this.targetId, state: this.state, generation: this.generation, activeOperations: 0, queuedOperations: 0 };
  }

  async ensureConnected() {
    if (this.state !== 'connected') {
      this.state = 'connected';
      this.generation += 1;
      this.emit('state', this.snapshot());
    }
    return { sftp: this.sftp };
  }

  async withSftp(operation) {
    await this.ensureConnected();
    return await operation(this.sftp, this);
  }

  async exec(input) {
    return { ok: true, exitCode: 0, stdout: `remote:${input.command}`, stderr: '' };
  }

  async reconnect() {
    this.state = 'disconnected';
    return await this.ensureConnected();
  }

  async disconnect() {
    this.state = 'closed';
    this.emit('state', this.snapshot());
  }
}

class FakeSessionManager extends EventEmitter {
  sessions: Map<string, any>;

  constructor() {
    super();
    this.sessions = new Map();
  }

  open(options) {
    const session = this.sessions.get(options.workspaceId) || new FakeSession(options.workspaceId, options.targetId);
    session.on('state', (event) => this.emit('state', event));
    this.sessions.set(options.workspaceId, session);
    return session;
  }

  get(id) {
    return this.sessions.get(id) || null;
  }

  adopt(previousId, nextId) {
    const session = this.sessions.get(previousId);
    this.sessions.delete(previousId);
    session.workspaceId = nextId;
    this.sessions.set(nextId, session);
    return session;
  }

  async disconnect(id) {
    const session = this.sessions.get(id);
    if (!session) return false;
    await session.disconnect();
    this.sessions.delete(id);
    return true;
  }

  async shutdown() {
    for (const session of this.sessions.values()) await session.disconnect();
    this.sessions.clear();
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ssh-controller-'));
  const target = {
    id: 'ssh_target_fixture',
    source: 'ssh_config',
    alias: 'fixture',
    host: 'fixture.internal',
    port: 22,
    username: 'agentic',
    transport: { kind: 'direct' }
  };
  const targetResolver = {
    refresh: () => [{ id: target.id, alias: target.alias, label: target.alias, hostLabel: target.host, username: target.username, port: 22, transport: 'direct', source: 'ssh_config' }],
    listTargets: () => [{ id: target.id, alias: target.alias, label: target.alias, hostLabel: target.host, username: target.username, port: 22, transport: 'direct', source: 'ssh_config' }],
    resolve: () => ({ ...target }),
    resolveById: () => ({ ...target })
  };
  const manager = new FakeSessionManager();
  const controller = createSshConnectionController({ dataRoot, targetResolver, sessionManager: manager });
  const connected = await controller.connect({ targetId: target.id });
  controller.attempts.get(connected.connectionAttemptId).hostFingerprint = `SHA256:${'A'.repeat(43)}`;
  const listed = await controller.listDirectory({ connectionAttemptId: connected.connectionAttemptId, path: connected.home });
  assert(listed.entries.some((entry) => entry.name === 'project'), 'remote home directory should list project');
  await controller.listDirectory({ connectionAttemptId: connected.connectionAttemptId, path: '/home/agentic/project' });
  const opened = await controller.openWorkspace({ connectionAttemptId: connected.connectionAttemptId, path: '/home/agentic/project' });
  assert(opened.workspace.kind === 'ssh' && opened.session.state === 'connected', 'opened workspace should adopt the live connection');
  const backend = await controller.createWorkspaceBackend(opened.workspace);
  const content = await backend.readFile('README.md');
  assert(content.toString('utf8') === 'remote project', 'workspace backend should use the adopted SFTP session');
  assert(controller.status(opened.workspace.id).generation === 1, 'folder browse and backend read should reuse one connection generation');
  const handlers = new Map();
  registerAgenticWorkspaceIpc({ ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, dataRoot, sshConnections: controller, agenticDrafts: {} });
  const selectRecent = () => handlers.get('agentic:reconnect-workspace')(null, { workspaceId: opened.workspace.id, reuseConnection: true });
  const reused = await selectRecent();
  assert(reused.connection.generation === 1, 'returning to a recent SSH workspace must preserve the connection used by background runs');
  await controller.reconnect(opened.workspace.id);
  assert(controller.status(opened.workspace.id).generation === 2, 'explicit reconnect should perform exactly one new handshake');
  await controller.disconnect(opened.workspace.id);
  let connectedRequired = false;
  try {
    await controller.createWorkspaceBackend(opened.workspace);
  } catch (err) {
    connectedRequired = String(err?.message || err) === 'ssh_workspace_not_connected';
  }
  assert(connectedRequired, 'non-interactive provider path should require an already connected workspace');
  const saved = createSshConnectionController({ dataRoot, targetResolver });
  let attempts = 0;
  saved.connectorFor = () => async () => {
    attempts += 1;
    throw new Error('ssh_auth_cancelled');
  };
  await saved.reconnect(opened.workspace.id).catch(() => {});
  const afterCancel = attempts;
  await saved.createWorkspaceBackend(opened.workspace).catch(() => {});
  assert(afterCancel === 1 && attempts === 1, `cancelled SSH prompted ${afterCancel} times and reached ${attempts} after background access`);
  await saved.disconnect(opened.workspace.id);
  let pendingSignal: AbortSignal;
  saved.connectorFor = () => async ({ signal }) => {
    pendingSignal = signal;
    return saved.requestSecret(opened.workspace.id, 'password', [{ text: 'Password', echo: false }], {}, signal);
  };
  const pending = saved.ensureWorkspaceSession(opened.workspace.id).then(() => false, () => true);
  assert(await saved.cancel(opened.workspace.id, 'sheet_closed'), 'closing a saved workspace prompt should cancel its session');
  assert(pendingSignal?.aborted && await pending, 'cancellation should abort the pending SSH handshake');
  assert(!saved.sessionManager.get(opened.workspace.id), 'cancelled session should be removed');
  await saved.shutdown();
  const reopened = await selectRecent();
  assert(reopened.connection.state === 'connected', 'selecting a disconnected recent workspace must open it again');
  await controller.shutdown();
  assert(manager.sessions.size === 0, 'shutdown should close persistent sessions');
  fs.rmSync(dataRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, workspaceId: opened.workspace.id, generation: opened.session.generation }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
