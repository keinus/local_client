const { EventEmitter } = require('node:events');

function abortError(signal) {
  const err: any = new Error(String(signal?.reason || 'ssh_operation_aborted'));
  err.name = 'AbortError';
  err.code = 'ssh_operation_aborted';
  return err;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

function asErrorCode(err, fallback = 'ssh_connection_failed') {
  return String(err?.code || err?.message || fallback).trim() || fallback;
}

function isConnectionLoss(err) {
  const value = asErrorCode(err, '').toLowerCase();
  // SFTP reports SSH_FX_NO_CONNECTION and SSH_FX_CONNECTION_LOST as numeric status codes.
  if (value === '6' || value === '7') return true;
  return /ssh_connection|econn|epipe|socket|channel.*closed|no response|connection.*lost|connection.*reset/.test(value);
}

function stateSnapshot(session) {
  return {
    workspaceId: session.workspaceId,
    targetId: session.targetId,
    state: session.state,
    generation: session.generation,
    connectedAt: session.connectedAt,
    disconnectedAt: session.disconnectedAt,
    lastError: session.lastError,
    activeOperations: session.activeOperations,
    queuedOperations: session.operationQueue.length
  };
}

class RemoteWorkspaceSession extends EventEmitter {
  workspaceId: string;
  targetId: string;
  connector: any;
  maxConcurrentOperations: number;
  state: string;
  generation: number;
  connectedAt: string;
  disconnectedAt: string;
  lastError: string;
  handle: any;
  connectPromise: Promise<any> | null;
  private readonly lifetime = new AbortController();
  closePromise: Promise<any> | null;
  activeOperations: number;
  operationQueue: any[];
  intentionallyClosing: boolean;
  handleCleanup: (() => void) | null;

  constructor(options: any = {}) {
    super();
    this.workspaceId = String(options.workspaceId || '').trim();
    this.targetId = String(options.targetId || '').trim();
    this.connector = options.connector;
    this.maxConcurrentOperations = Math.max(1, Math.min(32, Number(options.maxConcurrentOperations || 8)));
    this.state = 'disconnected';
    this.generation = 0;
    this.connectedAt = '';
    this.disconnectedAt = '';
    this.lastError = '';
    this.handle = null;
    this.connectPromise = null;
    this.closePromise = null;
    this.activeOperations = 0;
    this.operationQueue = [];
    this.intentionallyClosing = false;
    this.handleCleanup = null;
    if (!this.workspaceId || !this.targetId || typeof this.connector !== 'function') {
      throw new Error('ssh_session_options_invalid');
    }
  }

  snapshot() {
    return stateSnapshot(this);
  }

  setState(state, details: any = {}) {
    this.state = state;
    if (details.error) this.lastError = asErrorCode(details.error);
    if (state === 'connected') {
      this.connectedAt = new Date().toISOString();
      this.disconnectedAt = '';
      this.lastError = '';
    }
    if (state === 'disconnected' || state === 'closed') {
      this.disconnectedAt = new Date().toISOString();
    }
    this.emit('state', { ...this.snapshot(), reason: String(details.reason || '') });
  }

  attachHandle(handle) {
    this.detachHandle();
    const onClose = () => this.handleDisconnected('ssh_connection_closed');
    const onEnd = () => this.handleDisconnected('ssh_connection_ended');
    const onError = (err) => this.handleDisconnected(asErrorCode(err));
    handle?.on?.('close', onClose);
    handle?.on?.('end', onEnd);
    handle?.on?.('error', onError);
    this.handleCleanup = () => {
      handle?.removeListener?.('close', onClose);
      handle?.removeListener?.('end', onEnd);
      handle?.removeListener?.('error', onError);
    };
  }

  detachHandle() {
    this.handleCleanup?.();
    this.handleCleanup = null;
  }

  handleDisconnected(reason) {
    if (!this.handle || this.intentionallyClosing) return;
    this.detachHandle();
    this.handle = null;
    this.setState('disconnected', { error: reason, reason });
  }

  async ensureConnected(signal?: AbortSignal) {
    signal = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal;
    throwIfAborted(signal);
    if (this.state === 'connected' && this.handle) return this.handle;
    if (this.state === 'closing' || this.state === 'closed') throw new Error('ssh_session_closed');
    if (this.connectPromise) return await this.connectPromise;

    const reconnecting = this.generation > 0;
    this.setState(reconnecting ? 'reconnecting' : 'connecting');
    this.connectPromise = (async () => {
      try {
        const handle = await this.connector({
          workspaceId: this.workspaceId,
          targetId: this.targetId,
          signal,
          generation: this.generation + 1
        });
        if (signal.aborted) {
          await handle?.close?.();
          throwIfAborted(signal);
        }
        if (!handle || typeof handle.close !== 'function' || !handle.sftp || typeof handle.exec !== 'function') {
          throw new Error('ssh_connection_handle_invalid');
        }
        this.handle = handle;
        this.generation += 1;
        this.attachHandle(handle);
        this.setState('connected');
        return handle;
      } catch (err) {
        this.handle = null;
        if (!this.lifetime.signal.aborted) this.setState('disconnected', { error: err });
        throw err;
      } finally {
        this.connectPromise = null;
      }
    })();
    return await this.connectPromise;
  }

  async acquireOperation(signal?: AbortSignal) {
    throwIfAborted(signal);
    if (this.activeOperations < this.maxConcurrentOperations) {
      this.activeOperations += 1;
      return;
    }
    await new Promise((resolve, reject) => {
      const entry: any = { resolve, reject, signal, cleanup: null };
      const onAbort = () => {
        const index = this.operationQueue.indexOf(entry);
        if (index >= 0) this.operationQueue.splice(index, 1);
        entry.cleanup?.();
        reject(abortError(signal));
      };
      entry.cleanup = () => signal?.removeEventListener?.('abort', onAbort);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      this.operationQueue.push(entry);
    });
  }

  releaseOperation() {
    const next = this.operationQueue.shift();
    if (next) {
      next.cleanup?.();
      next.resolve();
      return;
    }
    this.activeOperations = Math.max(0, this.activeOperations - 1);
  }

  async withOperation(operation, signal?: AbortSignal, options: any = {}) {
    const attempts = options.readOnly === true ? 2 : 1;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const handle = await this.ensureConnected(signal);
      await this.acquireOperation(signal);
      try {
        throwIfAborted(signal);
        if (handle !== this.handle || this.state !== 'connected') throw new Error('ssh_connection_lost');
        return await operation(handle);
      } catch (err) {
        if (attempt >= attempts || !isConnectionLoss(err) || signal?.aborted || this.state === 'closed' || this.state === 'closing') throw err;
        if (handle === this.handle) {
          await this.closeHandle('read_retry');
          if (this.state === 'connected' && !this.handle) {
            this.setState('disconnected', { error: err, reason: 'read_retry' });
          }
        }
      } finally {
        this.releaseOperation();
      }
    }
    throw new Error('ssh_operation_failed');
  }

  async withSftp(operation, signal?: AbortSignal, options: any = {}) {
    return await this.withOperation((handle) => operation(handle.sftp, handle), signal, options);
  }

  async exec(input: any = {}, signal?: AbortSignal) {
    return await this.withOperation((handle) => handle.exec(input, signal), signal, { readOnly: input.readOnly === true });
  }

  async reconnect(options: any = {}) {
    const attempts = Math.max(1, Math.min(3, Number(options.attempts || 3)));
    const baseDelayMs = Math.max(0, Number(options.baseDelayMs || 250));
    let lastError: any = null;
    await this.closeHandle('reconnect');
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await this.ensureConnected(options.signal);
      } catch (err) {
        lastError = err;
        if (attempt >= attempts || options.signal?.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
      }
    }
    throw lastError || new Error('ssh_reconnect_failed');
  }

  async closeHandle(reason) {
    const handle = this.handle;
    this.detachHandle();
    this.handle = null;
    if (!handle) return;
    try {
      await handle.close(reason);
    } catch {
      // Closing is best effort; the session state still converges to disconnected/closed.
    }
  }

  async disconnect(reason: 'user' | 'workspace_changed' | 'app_shutdown' = 'user') {
    if (this.closePromise) return await this.closePromise;
    if (this.state === 'closed') return;
    this.intentionallyClosing = true;
    this.setState('closing', { reason });
    this.lifetime.abort(reason);
    this.closePromise = (async () => {
      try {
        for (const queued of this.operationQueue.splice(0)) {
          queued.cleanup?.();
          queued.reject(new Error('ssh_session_closed'));
        }
        await this.closeHandle(reason);
        this.setState('closed', { reason });
      } finally {
        this.intentionallyClosing = false;
        this.closePromise = null;
      }
    })();
    return await this.closePromise;
  }
}

module.exports = {
  isConnectionLoss,
  RemoteWorkspaceSession,
  stateSnapshot
};
