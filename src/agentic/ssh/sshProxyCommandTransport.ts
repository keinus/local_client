const { Duplex } = require('node:stream');
const { spawn } = require('node:child_process');
const { terminateProcessTree } = require('../tools/processRegistry');

function compactStderr(chunks, maxBytes = 8192) {
  const buffer = Buffer.concat(chunks);
  return buffer.subarray(Math.max(0, buffer.length - maxBytes)).toString('utf8').trim();
}

function openProxyCommandTransport(input: any = {}) {
  const target = input.target && typeof input.target === 'object' ? input.target : {};
  const transport = target.transport && typeof target.transport === 'object' ? target.transport : {};
  const command = String(transport.command || '').trim();
  const source = transport.source && typeof transport.source === 'object' ? transport.source : null;
  if (transport.kind !== 'proxy_command' || !command || !source?.path) {
    throw new Error('ssh_proxy_command_untrusted_source');
  }
  const child = spawn(command, [], {
    shell: true,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: process.env
  });
  const stderrChunks: Buffer[] = [];
  child.stderr?.on('data', (chunk) => {
    stderrChunks.push(Buffer.from(chunk));
    while (Buffer.concat(stderrChunks).length > 16384 && stderrChunks.length > 1) stderrChunks.shift();
  });
  const socket = Duplex.from({ writable: child.stdin, readable: child.stdout });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      socket.destroy();
    } catch {
      // Continue terminating the helper.
    }
    if (child.exitCode != null || child.signalCode) return;
    await terminateProcessTree(child, { graceMs: 750, forceWaitMs: 1500 });
  };
  child.once('error', (err) => socket.destroy(err));
  child.once('exit', (code, signal) => {
    if (closed) return;
    const detail = compactStderr(stderrChunks);
    const err: any = new Error('ssh_proxy_command_failed');
    err.code = 'ssh_proxy_command_failed';
    err.exitCode = code;
    err.signal = signal;
    err.stderrAvailable = Boolean(detail);
    socket.destroy(err);
  });
  if (input.signal) {
    const onAbort = () => void close();
    input.signal.addEventListener('abort', onAbort, { once: true });
    child.once('exit', () => input.signal.removeEventListener('abort', onAbort));
  }
  return {
    socket,
    close,
    pid: child.pid || 0,
    source: { path: String(source.path), line: Number(source.line || 0) },
    redactedLabel: `ProxyCommand from ${String(source.path)}`
  };
}

module.exports = {
  openProxyCommandTransport
};
