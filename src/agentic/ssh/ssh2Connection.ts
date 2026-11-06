const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const crypto = require('node:crypto');
const net = require('node:net');
const { Client, utils } = require('ssh2');

const INTERACTIVE_HANDSHAKE_TIMEOUT_MS = 5 * 60 * 1000;

function sshHostFingerprint(rawKey) {
  return `SHA256:${crypto.createHash('sha256').update(rawKey).digest('base64').replace(/=+$/g, '')}`;
}

function sshHostKeyType(rawKey) {
  try {
    const parsed = utils.parseKey(rawKey);
    const key = Array.isArray(parsed) ? parsed[0] : parsed;
    return String(key?.type || 'unknown');
  } catch {
    return 'unknown';
  }
}

function normalizeAuthOrder(value) {
  const source = Array.isArray(value) ? value : [];
  const mapped = source.map((item) => {
    const method = String(item || '').trim().toLowerCase();
    if (method === 'private_key' || method === 'privatekey') return 'publickey';
    if (method === 'keyboard_interactive' || method === 'keyboardinteractive') return 'keyboard-interactive';
    return method;
  }).filter((method) => ['none', 'agent', 'publickey', 'password', 'keyboard-interactive'].includes(method));
  return [...new Set(mapped)];
}

function appendBounded(buffer, chunk, maxBytes) {
  const combined = Buffer.concat([buffer, Buffer.from(chunk)]);
  return combined.length > maxBytes ? combined.subarray(combined.length - maxBytes) : combined;
}

function callbackPromise(register) {
  return new Promise((resolve, reject) => {
    register((err, value) => err ? reject(err) : resolve(value));
  });
}

class Ssh2ConnectionHandle extends EventEmitter {
  client: any;
  sftp: any;
  metadata: any;
  alive: boolean;
  closing: boolean;
  clientListeners: any;
  resources: any[];

  constructor(client, sftp, metadata: any = {}) {
    super();
    this.client = client;
    this.sftp = sftp;
    this.metadata = metadata;
    this.alive = true;
    this.closing = false;
    this.resources = Array.isArray(metadata.resources) ? metadata.resources : [];
    // A transport error can arrive in the small window before the workspace
    // session installs its listener. Keep EventEmitter from treating that as an
    // uncaught process error; the session still receives the same event.
    this.on('error', () => {});
    const onClose = () => {
      this.alive = false;
      this.emit('close');
    };
    const onEnd = () => this.emit('end');
    const onError = (err) => this.emit('error', err);
    client.on('close', onClose);
    client.on('end', onEnd);
    client.on('error', onError);
    this.clientListeners = { onClose, onEnd, onError };
  }

  async forwardOut(host, port) {
    if (!this.alive) throw new Error('ssh_connection_lost');
    return await callbackPromise((callback) => {
      this.client.forwardOut('127.0.0.1', 0, String(host || ''), Number(port || 22), callback);
    });
  }

  async forwardLocalPort(localPort, signal?: AbortSignal) {
    if (!this.alive) throw new Error('ssh_connection_lost');
    if (signal?.aborted) throw new Error('ssh_operation_aborted');
    if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) throw new Error('ssh_forward_port_invalid');
    const sockets = new Set<any>();
    let remotePort = 0;
    let closed = false;
    let closePromise;
    let rejectOpening;
    const close = () => {
      if (closed) return closePromise;
      closed = true;
      rejectOpening?.(new Error('ssh_operation_aborted'));
      this.client.removeListener('tcp connection', onConnection);
      this.removeListener('close', close);
      this.removeListener('end', close);
      signal?.removeEventListener('abort', close);
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      closePromise = remotePort && this.alive ? new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 3000);
        this.client.unforwardIn('127.0.0.1', remotePort, () => { clearTimeout(timer); resolve(); });
      }) : Promise.resolve();
      return closePromise;
    };
    const onConnection = (info, accept, reject) => {
      if (info.destPort !== remotePort) return;
      if (closed || info.destIP !== '127.0.0.1') { reject(); return; }
      const channel = accept();
      const socket = net.connect({ host: '127.0.0.1', port: localPort });
      sockets.add(channel);
      sockets.add(socket);
      const cleanup = () => { channel.destroy(); socket.destroy(); sockets.delete(channel); sockets.delete(socket); };
      channel.once('error', cleanup);
      socket.once('error', cleanup);
      channel.once('close', cleanup);
      socket.once('close', cleanup);
      channel.pipe(socket).pipe(channel);
    };
    this.client.on('tcp connection', onConnection);
    this.once('close', close);
    this.once('end', close);
    signal?.addEventListener('abort', close, { once: true });
    try {
      remotePort = await new Promise<number>((resolve, reject) => {
        rejectOpening = reject;
        const timer = setTimeout(() => reject(new Error('ssh_forward_timeout')), 15000);
        this.client.forwardIn('127.0.0.1', 0, (error, port) => {
          clearTimeout(timer);
          if (closed) { if (!error) this.client.unforwardIn('127.0.0.1', port, () => {}); reject(new Error('ssh_operation_aborted')); }
          else if (error) reject(new Error('codex_ssh_forwarding_unavailable'));
          else resolve(port);
        });
      });
      rejectOpening = null;
      if (closed || signal?.aborted) throw new Error('ssh_operation_aborted');
      return { port: remotePort, close };
    } catch (error) { await close(); throw error; }
  }

  async spawnProcess(command: string, signal?: AbortSignal) {
    if (!this.alive) throw new Error('ssh_connection_lost');
    if (signal?.aborted) throw new Error('ssh_operation_aborted');
    return await new Promise<any>((resolve, reject) => {
      let stream: any;
      let child: any;
      let settled = false;
      let exited = false;
      let exitCode = null;
      let exitSignal = null;
      const finish = (code = null, exitSignal = null) => {
        if (exited) return;
        exited = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.removeListener('close', onDisconnect);
        this.removeListener('end', onDisconnect);
        this.removeListener('error', onDisconnect);
        if (!settled) { settled = true; reject(new Error('ssh_process_start_failed')); }
        else child?.emit('exit', code, exitSignal);
      };
      const stop = () => {
        try { stream?.signal?.('TERM'); } catch { /* Channel may already be closed. */ }
        try { stream?.close?.(); } finally { finish(null, 'TERM'); }
      };
      const onAbort = () => stop();
      const onDisconnect = () => finish(null, 'ssh_connection_lost');
      const timer = setTimeout(() => stop(), 30000);
      this.once('close', onDisconnect);
      this.once('end', onDisconnect);
      this.once('error', onDisconnect);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.client.exec(command, {}, (error, channel) => {
        stream = channel;
        if (exited) { stream?.close?.(); return; }
        if (error) { finish(); return; }
        clearTimeout(timer);
        child = new EventEmitter();
        child.stdin = channel;
        child.stdout = channel;
        child.stderr = channel.stderr;
        child.stop = stop;
        child.on('error', () => {});
        channel.once('exit', (code, signalName) => { exitCode = code; exitSignal = signalName; });
        channel.once('close', () => finish(exitCode, exitSignal));
        channel.once('error', () => finish(null, 'ssh_channel_error'));
        settled = true;
        resolve(child);
      });
    });
  }

  async exec(input: any = {}, signal?: AbortSignal) {
    if (!this.alive) throw new Error('ssh_connection_lost');
    const command = String(input.command || '').trim();
    if (!command) throw new Error('command_required');
    // An explicit zero disables the execution deadline; omitted values retain
    // the normal command timeout. search_files supplies zero for both timers.
    const requestedTimeout = input.timeoutMs ?? input.timeout_ms;
    const timeoutMs = requestedTimeout === 0 ? 0
      : Math.max(100, Math.min(1800000, Number(requestedTimeout || 300000)));
    const idleTimeoutMs = Math.max(0, Math.min(timeoutMs || 1800000, Number(input.idleTimeoutMs) || 0));
    const maxOutputBytes = Math.max(1024, Math.min(16 * 1024 * 1024, Number(input.maxOutputBytes || input.max_output_bytes || 1024 * 1024)));
    return await new Promise((resolve, reject) => {
      let stream: any = null;
      let stdout = Buffer.alloc(0);
      let stderr = Buffer.alloc(0);
      let exitCode: any = null;
      let exitSignal = '';
      let settled = false;
      let idleTimer: any = null;
      const cleanup = () => {
        clearTimeout(timer);
        clearTimeout(idleTimer);
        signal?.removeEventListener?.('abort', onAbort);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const onAbort = () => {
        const err: any = new Error(String(signal?.reason || 'ssh_operation_aborted'));
        err.name = 'AbortError';
        err.code = 'ssh_operation_aborted';
        fail(err);
        closeStream();
      };
      const closeStream = () => {
        try {
          stream?.close?.();
          stream?.end?.();
        } catch {
          // Preserve the timeout/cancellation even if the channel is already closed.
        }
      };
      const onTimeout = (timeoutKind, limitMs) => {
        if (settled) return;
        const err: any = new Error('terminal_timeout');
        err.code = 'terminal_timeout';
        err.timeoutKind = timeoutKind;
        err.timeoutMs = limitMs;
        fail(err);
        closeStream();
      };
      const armIdleTimer = () => {
        if (settled || !idleTimeoutMs) return;
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => onTimeout('idle', idleTimeoutMs), idleTimeoutMs);
      };
      const timer = timeoutMs === 0 ? null : setTimeout(() => onTimeout('max', timeoutMs), timeoutMs);
      armIdleTimer();
      signal?.addEventListener?.('abort', onAbort, { once: true });
      if (signal?.aborted) return onAbort();
      const execOptions: any = {};
      if (input.env && typeof input.env === 'object') execOptions.env = input.env;
      this.client.exec(command, execOptions, (err, channel) => {
        if (err) return fail(err);
        stream = channel;
        if (settled) return closeStream();
        channel.on('data', (chunk) => {
          if (settled) return;
          stdout = appendBounded(stdout, chunk, maxOutputBytes);
          if (chunk.length) armIdleTimer();
          input.onStdout?.(Buffer.from(chunk));
        });
        channel.stderr?.on('data', (chunk) => {
          if (settled) return;
          stderr = appendBounded(stderr, chunk, maxOutputBytes);
          if (chunk.length) armIdleTimer();
          input.onStderr?.(Buffer.from(chunk));
        });
        channel.on('exit', (code, signalName) => {
          exitCode = code;
          exitSignal = String(signalName || '');
        });
        channel.on('error', fail);
        channel.on('close', () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({
            ok: exitCode === 0,
            exitCode,
            signal: exitSignal,
            stdout: stdout.toString(input.encoding || 'utf8'),
            stderr: stderr.toString(input.encoding || 'utf8')
          });
        });
      });
    });
  }

  async close() {
    if (this.closing || !this.client) return;
    this.closing = true;
    this.alive = false;
    try {
      this.sftp?.end?.();
    } catch {
      // Continue closing the SSH client.
    }
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(undefined);
      };
      const timer = setTimeout(() => {
        try {
          this.client.destroy?.();
        } catch {
          // The close deadline is bounded even when destroy fails.
        }
        finish();
      }, 2000);
      this.client.once('close', finish);
      try {
        this.client.end();
      } catch {
        finish();
      }
    });
    for (const resource of this.resources.splice(0).reverse()) {
      try {
        if (typeof resource === 'function') await resource();
        else await resource?.close?.();
      } catch {
        // Parent transports are best-effort cleanup after the final SSH client.
      }
    }
  }
}

async function resolvePrivateKey(target, credentials: any = {}) {
  if (credentials.privateKey || credentials.private_key) return credentials.privateKey || credentials.private_key;
  if (target.privateKey || target.private_key) return target.privateKey || target.private_key;
  const keyPath = String(credentials.privateKeyPath || credentials.private_key_path || target.privateKeyPath || target.private_key_path || '').trim();
  if (!keyPath) return undefined;
  return await fs.promises.readFile(keyPath);
}

async function connectSsh2(options: any = {}) {
  const target = options.target && typeof options.target === 'object' ? options.target : {};
  const verifyHost = options.verifyHost;
  if (typeof verifyHost !== 'function') throw new Error('ssh_host_verifier_required');
  const credentials = options.credentials && typeof options.credentials === 'object' ? options.credentials : {};
  const client = new Client();
  const privateKey = await resolvePrivateKey(target, credentials);
  const authOrder = normalizeAuthOrder(target.authOrder || target.auth_order || credentials.authOrder || credentials.auth_order);
  const host = String(target.host || '').trim();
  const port = Number(target.port || 22);
  const username = String(target.username || target.user || '').trim();
  if (!host || !username || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ssh_target_invalid');
  let handle: any = null;
  return await new Promise((resolve, reject) => {
    let settled = false;
    const finishError = (err) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener?.('abort', onAbort);
      try {
        client.destroy();
      } catch {
        // Preserve the original connection error.
      }
      reject(err);
    };
    const onAbort = () => {
      const err: any = new Error(String(options.signal?.reason || 'ssh_connection_cancelled'));
      err.name = 'AbortError';
      err.code = 'ssh_connection_cancelled';
      finishError(err);
    };
    options.signal?.addEventListener?.('abort', onAbort, { once: true });
    if (options.signal?.aborted) return onAbort();
    client.on('keyboard-interactive', (name, instructions, language, prompts, finish) => {
      if (typeof options.keyboardInteractive !== 'function') return finish([]);
      Promise.resolve(options.keyboardInteractive({
        name,
        instructions,
        language,
        prompts,
        target,
        signal: options.signal
      })).then((answers) => finish(Array.isArray(answers) ? answers.map(String) : []), () => finish([]));
    });
    client.once('error', finishError);
    client.once('ready', () => {
      client.sftp((err, sftp) => {
        if (err) return finishError(err);
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener?.('abort', onAbort);
        client.removeListener('error', finishError);
        handle = new Ssh2ConnectionHandle(client, sftp, {
          host,
          port,
          username,
          targetId: String(target.id || target.targetId || ''),
          resources: Array.isArray(options.resources) ? options.resources : []
        });
        resolve(handle);
      });
    });
    const config: any = {
      host,
      port,
      username,
      // ssh2 keeps `readyTimeout` running while an async host-key or auth prompt
      // is waiting for the user. Keep the configured network timeout as a floor,
      // but give interactive confirmation enough time to complete.
      readyTimeout: Math.max(
        INTERACTIVE_HANDSHAKE_TIMEOUT_MS,
        Number(target.connectTimeoutMs || target.connect_timeout_ms || 20000)
      ),
      keepaliveInterval: Math.max(0, Number(target.keepaliveIntervalMs || target.keepalive_interval_ms || 15000)),
      keepaliveCountMax: Math.max(1, Number(target.keepaliveCountMax || target.keepalive_count_max || 3)),
      tryKeyboard: typeof options.keyboardInteractive === 'function',
      hostVerifier(rawKey, callback) {
        const challenge = {
          host,
          port,
          username,
          keyType: sshHostKeyType(rawKey),
          fingerprint: sshHostFingerprint(rawKey),
          rawKey
        };
        Promise.resolve(verifyHost(challenge, options.signal)).then(
          (result) => callback(result === true || result?.trusted === true || result?.status === 'match'),
          () => callback(false)
        );
      }
    };
    if (authOrder.length) config.authHandler = authOrder;
    if (credentials.agent || target.agent) config.agent = credentials.agent || target.agent;
    if (privateKey) config.privateKey = privateKey;
    if (credentials.passphrase || target.passphrase) config.passphrase = credentials.passphrase || target.passphrase;
    if (credentials.password || target.password) config.password = credentials.password || target.password;
    if (target.sock) {
      config.sock = target.sock;
      delete config.host;
      delete config.port;
    }
    client.connect(config);
  });
}

function createSsh2Connector(options: any = {}) {
  if (typeof options.resolveTarget !== 'function') throw new Error('ssh_target_resolver_required');
  if (typeof options.verifyHost !== 'function') throw new Error('ssh_host_verifier_required');
  return async (input: any = {}) => {
    const target = await options.resolveTarget(input.targetId, input);
    const credentials = typeof options.resolveCredentials === 'function'
      ? await options.resolveCredentials(target, input)
      : target.credentials || {};
    return await connectSsh2({
      target,
      credentials,
      signal: input.signal,
      verifyHost: options.verifyHost,
      keyboardInteractive: options.keyboardInteractive
        ? (challenge) => options.keyboardInteractive({ ...challenge, connectionAttemptId: input.connectionAttemptId || '' })
        : null
    });
  };
}

function createKnownHostVerificationHandler(store, onUnknown) {
  if (!store || typeof store.verify !== 'function') throw new Error('ssh_known_host_store_required');
  return async (challenge, signal?: AbortSignal) => {
    const verification = store.verify(challenge);
    if (verification.status === 'match') return true;
    if (verification.status === 'mismatch') {
      const err: any = new Error('ssh_host_key_mismatch');
      err.code = 'ssh_host_key_mismatch';
      err.verification = verification;
      throw err;
    }
    if (typeof onUnknown !== 'function') return false;
    const trusted = await onUnknown({ ...verification }, signal);
    if (trusted !== true) return false;
    store.trust(verification);
    return true;
  };
}

module.exports = {
  sshHostFingerprint,
  sshHostKeyType,
  normalizeAuthOrder,
  Ssh2ConnectionHandle,
  connectSsh2,
  createSsh2Connector,
  createKnownHostVerificationHandler
};
