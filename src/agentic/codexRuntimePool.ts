const crypto = require('node:crypto');

function codexRuntimeKey(value) {
  const ordered = (row) => Array.isArray(row) ? row.map(ordered)
    : row && typeof row === 'object' ? Object.fromEntries(Object.keys(row).sort().map(key => [key, ordered(row[key])])) : row;
  return crypto.createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
}

// Each process has one active execution. Idle processes can retain several
// threads, but never send another run's events or approvals to a new owner.
function createCodexRuntimePool(options: any = {}) {
  const entries = new Set<any>();
  const idleTimeoutMs = options.idleTimeoutMs ?? 5 * 60 * 1000;
  let closed = false;

  function dispose(entry) {
    if (!entry.closing) entry.closing = (async () => {
      clearTimeout(entry.timer);
      entry.controller.abort('codex_runtime_closed');
      try {
        const resource = await entry.ready;
        await resource.close();
      } catch { /* Startup owns cleanup when it cannot return a resource. */ }
      finally { entries.delete(entry); }
    })();
    return entry.closing;
  }

  function deliver(entry, kind, message) {
    const params = message.params || {};
    const threadId = params.threadId || params.thread?.id;
    if (message.method === 'thread/closed' || (message.method === 'thread/status/changed' && params.status?.type === 'notLoaded')) {
      entry.threads.delete(threadId);
    }
    const owner = entry.owner;
    if (owner && !owner.threadId) {
      owner.pending.push({ kind, message });
      return;
    }
    if (owner && (!threadId || threadId === owner.threadId)) {
      owner.handlers[kind]?.(message);
    } else if (kind === 'onRequest') {
      try { entry.resource?.client.reject(message.id, 'No active execution for this thread'); } catch { /* Closed transport. */ }
    }
  }

  return {
    get closed() { return closed; },
    async acquire({ key, threadId = '', handlers, start, signal }) {
      signal?.throwIfAborted();
      if (closed) throw new Error('codex_runtime_pool_closed');
      // The same durable thread must not keep running under stale permissions
      // or credentials after its configuration changes.
      for (const entry of entries) {
        if (!threadId || !entry.threads.has(threadId)) continue;
        if (entry.busy) throw new Error('codex_thread_already_running');
        if (entry.key !== key) await dispose(entry);
      }
      signal?.throwIfAborted();
      if (closed) throw new Error('codex_runtime_pool_closed');
      const candidates = [...entries].filter(entry => entry.key === key && !entry.busy && !entry.closing && !entry.resource?.client.closed);
      let entry = candidates.find(entry => entry.threads.has(threadId)) || candidates[0];
      const owner = { handlers, threadId: '', pending: [] };
      if (!entry) {
        entry = { key, busy: true, owner, threads: new Set(), controller: new AbortController() };
        entries.add(entry);
        const callbacks = {
          onNotification: message => deliver(entry, 'onNotification', message),
          onRequest: message => deliver(entry, 'onRequest', message),
          getNetworkRecovery: () => entry.owner?.handlers.withNetworkRecovery,
          getWorkspaceMemoryReference: (threadId, turnId) => {
            const owner = entry.owner;
            return threadId && owner?.threadId === threadId ? owner.handlers.getWorkspaceMemoryReference?.(turnId) : undefined;
          },
          getProviderDiagnosticReporter: threadId => {
            const owner = entry.owner;
            if (!owner || (threadId && owner.threadId && owner.threadId !== threadId)) return undefined;
            // An in-flight request retains the reporter for the run that started it.
            return owner.handlers.onProviderDiagnostic;
          }
        };
        entry.ready = Promise.resolve().then(() => start(callbacks, entry.controller.signal)).then(resource => {
          entry.resource = resource;
          resource.client.onClose(() => { void dispose(entry); });
          return resource;
        });
      } else {
        clearTimeout(entry.timer);
        entry.busy = true;
        entry.owner = owner;
      }
      const abort = () => { void dispose(entry); };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        const resource = await entry.ready;
        signal?.throwIfAborted();
        if (closed || entry.closing || resource.client.closed) throw new Error('codex_runtime_closed');
        let released = false;
        return {
          client: resource.client,
          runtime: resource.runtime,
          hasThread: id => entry.threads.has(id),
          bindThread(id) {
            owner.threadId = id;
            entry.threads.add(id);
            for (const event of owner.pending.splice(0)) deliver(entry, event.kind, event.message);
          },
          forgetThread: id => entry.threads.delete(id),
          close: () => dispose(entry),
          async release() {
            if (released) return;
            released = true;
            if (entry.owner === owner) entry.owner = null;
            for (const event of owner.pending.splice(0)) {
              if (event.kind === 'onRequest') deliver(entry, event.kind, event.message);
            }
            entry.busy = false;
            if (closed || entry.closing || resource.client.closed) await dispose(entry);
            else {
              entry.timer = setTimeout(() => { void dispose(entry); }, idleTimeoutMs);
              entry.timer.unref?.();
            }
          }
        };
      } catch (error) {
        await dispose(entry);
        throw error;
      } finally {
        signal?.removeEventListener('abort', abort);
      }
    },
    async shutdown() {
      closed = true;
      await Promise.all([...entries].map(dispose));
    }
  };
}

module.exports = { createCodexRuntimePool, codexRuntimeKey };
