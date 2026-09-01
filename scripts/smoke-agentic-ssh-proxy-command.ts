/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Server } = require('ssh2');
const { connectResolvedSshTarget } = require('../src/agentic/ssh/sshTransportConnector');
const { openProxyCommandTransport } = require('../src/agentic/ssh/sshProxyCommandTransport');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return predicate();
}

async function startServer() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const server = new Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === 'proxy' && ctx.password === 'secret') return ctx.accept();
      ctx.reject();
    });
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('sftp', (acceptSftp) => acceptSftp());
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec();
          stream.write(`proxy:${info.command}`);
          stream.exit(0);
          stream.end();
        });
      });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-proxy-command-'));
  const configPath = path.join(tempRoot, 'config');
  const helperPath = path.join(tempRoot, 'proxy-helper.js');
  const markerPath = path.join(tempRoot, 'helper-closed.txt');
  fs.writeFileSync(configPath, 'Host fixture\n', 'utf8');
  fs.writeFileSync(helperPath, [
    "const fs = require('node:fs');",
    "const net = require('node:net');",
    'const port = Number(process.argv[2]);',
    'const marker = process.argv[3];',
    "const socket = net.connect(port, '127.0.0.1');",
    'let marked = false;',
    "const mark = () => { if (!marked) { marked = true; try { fs.writeFileSync(marker, 'closed'); } catch {} } };",
    "process.on('SIGTERM', () => { mark(); socket.destroy(); process.exit(0); });",
    "process.on('exit', mark);",
    'socket.on(\'close\', () => { mark(); process.exit(0); });',
    'process.stdin.pipe(socket);',
    'socket.pipe(process.stdout);',
    ''
  ].join('\n'), 'utf8');
  const server = await startServer();
  const address: any = server.address();
  const quote = (value) => `"${String(value).replace(/"/g, '\\"')}"`;
  const command = `${quote(process.execPath)} ${quote(helperPath)} ${address.port} ${quote(markerPath)}`;
  let untrustedRejected = false;
  try {
    openProxyCommandTransport({ target: { transport: { kind: 'proxy_command', command } } });
  } catch (err) {
    untrustedRejected = err?.message === 'ssh_proxy_command_untrusted_source';
  }
  assert(untrustedRejected, 'ProxyCommand without a selected config source must be rejected');
  const target = {
    id: 'proxy-fixture',
    host: 'fixture.internal',
    port: 22,
    username: 'proxy',
    transport: { kind: 'proxy_command', command, source: { path: configPath, line: 2 } }
  };
  const handle = await connectResolvedSshTarget(target, {
    verifyHost: async () => true,
    resolveCredentials: async () => ({ password: 'secret' })
  });
  const result: any = await handle.exec({ command: 'pwd', timeoutMs: 5000 });
  assert(result.ok && result.stdout === 'proxy:pwd', 'SSH should execute through the long-lived ProxyCommand transport');
  await handle.close();
  assert(await waitFor(() => fs.existsSync(markerPath)), 'closing the SSH handle should terminate the ProxyCommand helper');
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, helperClosed: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
