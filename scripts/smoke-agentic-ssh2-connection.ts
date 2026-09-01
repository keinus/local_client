/* eslint-disable no-console */
const crypto = require('node:crypto');
const { Server } = require('ssh2');
const { connectSsh2, createKnownHostVerificationHandler } = require('../src/agentic/ssh/ssh2Connection');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function startServer() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const server = new Server({
    hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })]
  }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === 'agentic' && ctx.password === 'secret') return ctx.accept();
      ctx.reject();
    });
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('sftp', (acceptSftp) => {
          acceptSftp();
        });
        session.on('exec', (acceptExec, rejectExec, info) => {
          const stream = acceptExec();
          stream.write(`remote:${info.command}`);
          stream.stderr.write('warning');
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
  const server = await startServer();
  const address: any = server.address();
  const records = [];
  const store = {
    verify(challenge) {
      const found = records.find((row) => row.host === challenge.host && row.port === challenge.port && row.keyType === challenge.keyType);
      if (!found) return { ...challenge, status: 'unknown' };
      return { ...challenge, status: found.fingerprint === challenge.fingerprint ? 'match' : 'mismatch' };
    },
    trust(challenge) {
      records.push(challenge);
    }
  };
  let unknownPrompts = 0;
  const verifyHost = createKnownHostVerificationHandler(store, async () => {
    unknownPrompts += 1;
    await new Promise((resolve) => setTimeout(resolve, 1250));
    return true;
  });
  const target = {
    id: 'fixture',
    host: '127.0.0.1',
    port: address.port,
    username: 'agentic',
    authOrder: ['password'],
    connectTimeoutMs: 1000,
    keepaliveIntervalMs: 1000,
    keepaliveCountMax: 2
  };
  const handle = await connectSsh2({ target, credentials: { password: 'secret' }, verifyHost });
  const result = await handle.exec({ command: 'pwd', timeoutMs: 5000 });
  assert(result.ok === true && result.stdout === 'remote:pwd', 'SSH exec stdout mismatch');
  assert(result.stderr === 'warning', 'SSH exec stderr mismatch');
  assert(unknownPrompts === 1 && records.length === 1, 'first host key should be explicitly trusted once');
  await handle.close();

  const second = await connectSsh2({ target, credentials: { password: 'secret' }, verifyHost });
  assert(unknownPrompts === 1, 'trusted host should reconnect without another unknown prompt');
  await second.close();
  await new Promise((resolve) => server.close(resolve));
  console.log(JSON.stringify({ ok: true, unknownPrompts }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
