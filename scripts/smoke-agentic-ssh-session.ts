/* eslint-disable no-console */
const { EventEmitter } = require('node:events');
const { rejects } = require('node:assert/strict');
const { RemoteWorkspaceSession } = require('../src/agentic/ssh/remoteWorkspaceSession');
const { createRemoteWorkspaceSessionManager } = require('../src/agentic/ssh/remoteWorkspaceSessionManager');
const { createSshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { readWorkspaceMemory } = require('../src/agentic/workspaceMemoryFile');
const { fakeRemote } = require('./smoke-agentic-ssh-workspace-backend');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function fakeHandle(id, closeEvents) {
  const handle: any = new EventEmitter();
  handle.id = id;
  handle.sftp = { id: `sftp-${id}` };
  handle.exec = async (input) => ({ ok: true, connectionId: id, stdout: String(input.command || '') });
  handle.close = async (reason) => {
    closeEvents.push({ id, reason });
    handle.emit('close');
  };
  return handle;
}

async function main() {
  let connects = 0;
  const closeEvents = [];
  const states = [];
  const connector = async () => fakeHandle(`connection-${++connects}`, closeEvents);
  const session = new RemoteWorkspaceSession({
    workspaceId: 'ws_ssh_session_smoke',
    targetId: 'target-smoke',
    connector,
    maxConcurrentOperations: 2
  });
  session.on('state', (event) => states.push(event.state));

  const first = await session.exec({ command: 'first run' });
  const second = await session.exec({ command: 'second run' });
  assert(first.connectionId === 'connection-1' && second.connectionId === 'connection-1', 'runs should reuse one SSH connection');
  assert(connects === 1 && session.state === 'connected', 'session should stay connected after operations');

  session.handle.emit('close');
  assert(session.state === 'disconnected', 'unexpected close should mark the session disconnected');
  const afterReconnect = await session.exec({ command: 'after reconnect' });
  assert(afterReconnect.connectionId === 'connection-2' && connects === 2, 'next operation should reconnect within the same session');
  assert(session.generation === 2, 'session generation should advance after reconnect');

  await session.disconnect('user');
  assert(session.state === 'closed', 'explicit disconnect should close the session');
  assert(closeEvents.some((event) => event.id === 'connection-2' && event.reason === 'user'), 'active connection should close on user disconnect');
  assert(states.includes('connected') && states.includes('disconnected') && states.includes('closed'), 'state events should cover the lifecycle');

  let retryConnects = 0;
  const retrySession = new RemoteWorkspaceSession({
    workspaceId: 'ws_read_retry',
    targetId: 'target-read-retry',
    connector: async () => {
      const handle = fakeHandle(`retry-${++retryConnects}`, []);
      if (retryConnects === 1) handle.exec = async () => { throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }); };
      return handle;
    }
  });
  const retried = await retrySession.exec({ command: 'read only', readOnly: true });
  assert(retried.connectionId === 'retry-2' && retryConnects === 2, 'read-only operation should reconnect and retry once');
  await retrySession.disconnect('user');

  for (const code of [6, 7, 3, 4]) {
    const remote = fakeRemote();
    const root = '/srv/project';
    const workspaceId = 'ws_memory_retry';
    remote.nodes.set(root + '/memory.md', { type: 'file', mode: 0o100600, content: Buffer.from('remote notes') });
    let attempts = 0;
    const memorySession = new RemoteWorkspaceSession({ workspaceId, targetId: 'memory', connector: async () => {
      const handle = fakeHandle('memory-' + ++attempts, []);
      handle.sftp = { ...remote.sftp };
      if (attempts === 1) handle.sftp.open = (_path, _flags, cb) => cb(Object.assign(new Error('SFTP failure'), { code }));
      return handle;
    } });
    const backend = createSshWorkspaceBackend({ workspaceId, root, session: memorySession });
    const read = readWorkspaceMemory({ kind: 'ssh', workspaceId, workspaceRoot: root, backend });
    if (code === 6 || code === 7) {
      assert((await read).text === 'remote notes' && attempts === 2, 'SFTP connection loss should retry memory.md once');
    } else {
      await rejects(read, { code: code === 3 ? 'path_not_allowed' : 4 });
      assert(attempts === 1, 'permission and generic file errors must not reconnect');
    }
    await memorySession.disconnect('user');
  }

  const stopped = new RemoteWorkspaceSession({ workspaceId: 'ws_stopped', targetId: 'stopped', connector });
  await rejects(stopped.withSftp(async () => {
    await stopped.disconnect('user');
    throw Object.assign(new Error('Connection lost'), { code: 7 });
  }, undefined, { readOnly: true }), { code: 7 });
  assert(stopped.state === 'closed' && stopped.generation === 1, 'a late SFTP failure must not reopen a closed session');

  const manager = createRemoteWorkspaceSessionManager();
  const managed = manager.open({ workspaceId: 'ws_managed', targetId: 'target-managed', connector });
  assert(manager.open({ workspaceId: 'ws_managed', targetId: 'target-managed', connector }) === managed, 'manager should reuse workspace session objects');
  await managed.ensureConnected();
  await manager.shutdown();
  assert(manager.list().length === 0 && managed.state === 'closed', 'manager shutdown should close and remove sessions');

  console.log(JSON.stringify({ ok: true, connects, closeEvents: closeEvents.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
