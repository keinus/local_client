const { EventEmitter } = require('node:events');
const { RemoteWorkspaceSession } = require('./remoteWorkspaceSession');

class RemoteWorkspaceSessionManager extends EventEmitter {
  sessions: Map<string, any>;
  accepting: boolean;

  constructor() {
    super();
    this.sessions = new Map();
    this.accepting = true;
  }

  open(options: any = {}) {
    if (!this.accepting) throw new Error('ssh_session_manager_shutting_down');
    const workspaceId = String(options.workspaceId || '').trim();
    const targetId = String(options.targetId || '').trim();
    if (!workspaceId || !targetId) throw new Error('ssh_session_options_invalid');
    const existing = this.sessions.get(workspaceId);
    if (existing) {
      if (existing.targetId !== targetId) throw new Error('ssh_workspace_target_changed');
      return existing;
    }
    const session = new RemoteWorkspaceSession(options);
    session.on('state', (event) => this.emit('state', event));
    this.sessions.set(workspaceId, session);
    return session;
  }

  get(workspaceId) {
    return this.sessions.get(String(workspaceId || '').trim()) || null;
  }

  list() {
    return [...this.sessions.values()].map((session) => session.snapshot());
  }

  adopt(previousWorkspaceId, workspaceId) {
    const previousKey = String(previousWorkspaceId || '').trim();
    const nextKey = String(workspaceId || '').trim();
    if (!previousKey || !nextKey) throw new Error('ssh_session_adopt_invalid');
    const session = this.sessions.get(previousKey);
    if (!session) throw new Error('ssh_session_unknown');
    const existing = this.sessions.get(nextKey);
    if (existing && existing !== session) throw new Error('ssh_workspace_session_exists');
    this.sessions.delete(previousKey);
    session.workspaceId = nextKey;
    this.sessions.set(nextKey, session);
    return session;
  }

  async disconnect(workspaceId, reason: 'user' | 'workspace_changed' | 'app_shutdown' = 'user') {
    const key = String(workspaceId || '').trim();
    const session = this.sessions.get(key);
    if (!session) return false;
    await session.disconnect(reason);
    this.sessions.delete(key);
    return true;
  }

  async shutdown() {
    this.accepting = false;
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.allSettled(sessions.map((session) => session.disconnect('app_shutdown')));
  }
}

function createRemoteWorkspaceSessionManager() {
  return new RemoteWorkspaceSessionManager();
}

module.exports = {
  RemoteWorkspaceSessionManager,
  createRemoteWorkspaceSessionManager
};
