/* eslint-disable no-console */
const crypto = require('node:crypto');
const net = require('node:net');
const { Server } = require('ssh2');
const { connectResolvedSshTarget } = require('../src/agentic/ssh/sshTransportConnector');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function createServer(onReady, expectedPassword = 'secret') {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return new Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === expectedPassword) return ctx.accept();
      ctx.reject();
    });
    client.on('ready', () => onReady(client));
  });
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return (server.address() as any).port;
}

async function main() {
  let jumpClosed = 0;
  const finalServer = createServer((client) => {
    client.on('session', (accept) => {
      const session = accept();
      session.on('sftp', (acceptSftp) => acceptSftp());
      session.on('exec', (acceptExec, _reject, info) => {
        const stream = acceptExec();
        stream.write(`jump:${info.command}`);
        stream.exit(0);
        stream.end();
      });
    });
  }, 'final-secret');
  const finalPort = await listen(finalServer);
  const jumpServer = createServer((client) => {
    client.on('close', () => { jumpClosed += 1; });
    client.on('session', (accept) => {
      const session = accept();
      session.on('sftp', (acceptSftp) => acceptSftp());
    });
    client.on('tcpip', (accept, reject, info) => {
      const upstream = net.connect(info.destPort, info.destIP);
      upstream.once('connect', () => {
        const stream = accept();
        stream.pipe(upstream).pipe(stream);
      });
      upstream.once('error', () => reject());
    });
  }, 'jump-secret');
  const jumpPort = await listen(jumpServer);
  const jumpTarget = {
    id: 'jump',
    host: '127.0.0.1',
    port: jumpPort,
    username: 'jump',
    transport: { kind: 'direct' }
  };
  const finalTarget = {
    id: 'final',
    host: '127.0.0.1',
    port: finalPort,
    username: 'final',
    transport: { kind: 'proxy_jump', hops: ['jump'] }
  };
  let verifiedHosts = 0;
  const verifiedEndpoints = new Set();
  const passwordPrompts = [];
  const handle = await connectResolvedSshTarget(finalTarget, {
    verifyHost: async (challenge) => {
      verifiedHosts += 1;
      verifiedEndpoints.add(`${challenge.host}:${challenge.port}`);
      return true;
    },
    resolveCredentials: async () => ({}),
    requestPassword: async (target) => {
      passwordPrompts.push(target.username);
      return target.username === 'jump' ? 'jump-secret' : 'final-secret';
    },
    resolveJumpTarget: async () => jumpTarget
  });
  const result: any = await handle.exec({ command: 'hostname', timeoutMs: 5000 });
  assert(result.ok && result.stdout === 'jump:hostname', 'final command should traverse ProxyJump');
  assert(verifiedEndpoints.size === 2, 'jump and final host keys should both be verified');
  assert(passwordPrompts.join(',') === 'jump,final', 'ProxyJump should prompt for the hop and final target independently');
  const jumpClosedBeforeFinalClose = jumpClosed;
  await handle.close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert(jumpClosed === jumpClosedBeforeFinalClose + 1, 'closing final handle should close the active jump SSH connection');
  await new Promise((resolve) => jumpServer.close(resolve));
  await new Promise((resolve) => finalServer.close(resolve));
  console.log(JSON.stringify({ ok: true, verifiedHosts, jumpClosed }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
