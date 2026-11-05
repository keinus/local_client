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
          if (info.command.startsWith('timeout-fixture:')) {
            const mode = info.command.split(':')[1];
            let ticks = 0;
            const timer = setInterval(() => {
              ticks += 1;
              if (mode !== 'silent' && (mode !== 'stall' || ticks <= 3)) {
                const output = mode === 'stderr' ? stream.stderr : stream;
                output.write(`tick-${ticks}\n`);
              }
              if (ticks === 12 && ['stdout', 'stderr'].includes(mode)) {
                clearInterval(timer);
                stream.exit(0);
                stream.end();
              }
            }, 100);
            const stop = () => clearInterval(timer);
            client.once('close', stop);
            stream.on('close', () => {
              stop();
              client.removeListener('close', stop);
            });
            return;
          }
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
  for (const output of ['stdout', 'stderr']) {
    const active = await handle.exec({ command: `timeout-fixture:${output}`, timeoutMs: 3000, idleTimeoutMs: 500 });
    assert(active.ok && active[output].includes('tick-12'), `${output} activity should extend the SSH idle timeout`);
  }
  for (const mode of ['silent', 'stall', 'busy']) {
    const startedAt = Date.now();
    let failure: any = null;
    try {
      await handle.exec({ command: `timeout-fixture:${mode}`, timeoutMs: 1500, idleTimeoutMs: 500 });
    } catch (err) { failure = err; }
    const expectedKind = mode === 'busy' ? 'max' : 'idle';
    assert(failure?.code === 'terminal_timeout' && failure.timeoutKind === expectedKind,
      `${mode} should report the ${expectedKind} timeout`);
    assert(failure.timeoutMs === (mode === 'busy' ? 1500 : 500), 'timeout diagnostics should report the applied limit');
    if (mode === 'stall') assert(Date.now() - startedAt >= 750, 'idle countdown must start again after the last output');
  }
  let fixedTimeout: any = null;
  try {
    await handle.exec({ command: 'timeout-fixture:busy', timeoutMs: 500 });
  } catch (err) { fixedTimeout = err; }
  assert(fixedTimeout?.code === 'terminal_timeout' && fixedTimeout.timeoutKind === 'max',
    'SSH commands without an idle timeout must retain their total execution limit');
  const controller = new AbortController();
  const cancelTimer = setTimeout(() => controller.abort('cancel-search'), 250);
  let cancelled: any = null;
  try {
    await handle.exec({ command: 'timeout-fixture:busy', timeoutMs: 3000, idleTimeoutMs: 500 }, controller.signal);
  } catch (err) { cancelled = err; } finally { clearTimeout(cancelTimer); }
  assert(cancelled?.code === 'ssh_operation_aborted', 'active SSH search must remain cancellable');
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
