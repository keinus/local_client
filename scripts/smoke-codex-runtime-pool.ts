import assert from 'node:assert/strict';
const { createCodexRuntimePool } = require('../src/agentic/codexRuntimePool');

async function main() {
  const resources = [];
  const events = [];
  const handlers = { onNotification: message => events.push(message.params.value) };
  const start = async callbacks => {
    let closed = false;
    const listeners = new Set<any>();
    const rejected = [];
    const client = {
      get closed() { return closed; },
      reject: id => rejected.push(id),
      onClose: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      async close() {
        if (closed) return;
        closed = true;
        for (const listener of listeners) listener(new Error('closed'));
      }
    };
    const resource = { client, callbacks, rejected, close: () => client.close() };
    resources.push(resource);
    return resource;
  };
  const pool = createCodexRuntimePool({ idleTimeoutMs: 30 });
  try {
    const first = await pool.acquire({ key: 'settings-a', start, handlers });
    first.bindThread('alpha');
    await first.release();
    const next = await pool.acquire({ key: 'settings-a', start, handlers });
    assert.equal(next.client, first.client, 'idle connections must be reused');
    resources[0].callbacks.onNotification({ method: 'item/completed', params: { threadId: 'alpha', value: 'OLD' } });
    resources[0].callbacks.onNotification({ method: 'thread/started', params: { thread: { id: 'beta' }, value: 'NEW' } });
    next.bindThread('beta');
    assert.deepEqual(events, ['NEW'], 'buffered setup events must be routed only to their conversation');
    resources[0].callbacks.onRequest({ id: 7, method: 'item/tool/requestUserInput', params: { threadId: 'alpha' } });
    assert.deepEqual(resources[0].rejected, [7], 'inactive-thread requests must not reach another run');
    await assert.rejects(pool.acquire({ key: 'settings-b', threadId: 'alpha', start, handlers }), /already_running/);
    const parallel = await pool.acquire({ key: 'settings-a', start, handlers });
    assert.notEqual(parallel.client, next.client, 'a leased connection cannot be reused concurrently');
    parallel.bindThread('gamma');
    await parallel.release();
    await next.release();
    const changed = await pool.acquire({ key: 'settings-b', threadId: 'alpha', start, handlers });
    assert(first.client.closed, 'configuration changes must retire the old loaded thread runtime');
    changed.bindThread('alpha');
    resources.at(-1).callbacks.onNotification({ method: 'thread/closed', params: { threadId: 'alpha' } });
    assert.equal(changed.hasThread('alpha'), false, 'unloaded threads must be resumed on next use');
    await changed.release();
    await new Promise(resolve => setTimeout(resolve, 60));
    assert(resources.every(resource => resource.client.closed), 'idle cleanup must close every unused runtime');
  } finally { await pool.shutdown(); }

  const starting = createCodexRuntimePool();
  let finishStartup;
  let markStarting;
  const begun = new Promise<void>(resolve => { markStarting = resolve; });
  const gate = new Promise<void>(resolve => { finishStartup = resolve; });
  const pending = starting.acquire({ key: 'pending', handlers, start: async callbacks => {
    markStarting();
    await gate;
    return start(callbacks);
  } });
  const rejected = assert.rejects(pending, /runtime_closed/);
  await begun;
  let stopped = false;
  const shutdown = starting.shutdown().then(() => { stopped = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stopped, false, 'shutdown must wait for an in-flight startup');
  finishStartup();
  await rejected;
  await shutdown;
  assert(resources.at(-1).client.closed, 'a process arriving during shutdown must be closed');
  console.log('SMOKE PASS: runtime ownership, event isolation, settings changes, idle expiry and startup shutdown');
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
