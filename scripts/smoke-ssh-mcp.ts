const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Server } = require('ssh2');
const { connectSsh2 } = require('../src/agentic/ssh/ssh2Connection');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { normalizeWorkspacePolicy } = require('../src/agentic/workspacePolicy');
const { prepareRemoteMcp, manageRemoteMcp } = require('../src/agentic/ssh/remoteMcpManager');
const { codexThreadConfig } = require('../src/agentic/codexConfig');
const { normalizeMcpSettings } = require('../src/agentic/agenticConfig');

async function main() {
  const mcp = normalizeMcpSettings({ enabled: true, servers: ['crowbett', 'serena'].map(id => ({
    id, enabled: true, sshEnabled: true, autoApproveReadOnly: true, command: 'local'
  })) });
  const policy = normalizeWorkspacePolicy({});
  const signal = AbortSignal.timeout(180000);
  const session: any = { ensureConnected: async () => session.handle, withOperation: fn => fn(session.handle) };
  const context = { kind: 'ssh', workspaceRoot: '/project', backend: { session, policy, canonicalRoot: '', resolvePath: async () => {} } };
  const options = { context, signal, policy, mcp, report: console.log, approve: async () => true };
  assert.deepEqual(codexThreadConfig({ agenticConfig: { mcp }, workspaceContext: context }).mcp_servers, {});
  const { setMcpServerEnabledConfig } = require('../src/agentic/mcpInstallStore');
  const toggled = setMcpServerEnabledConfig({ agentic: { mcp } }, 'serena', false, true);
  const updated = normalizeMcpSettings(toggled.agentic.mcp).servers.find(row => row.id === 'serena');
  assert.equal(updated.enabled, true);
  assert.ok(!updated.sshEnabled);
  const statuses = [];
  const blocked = await prepareRemoteMcp({ ...options, policy: { ...policy, denyPatterns: ['.env'] },
    report: (_, status) => statuses.push(status) });
  assert.equal(blocked.specs.length, 0);
  assert.deepEqual(statuses, ['ssh_mcp_policy_restricted', 'ssh_mcp_policy_restricted']);
  if (!process.argv.includes('--linux')) return;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'privatearchive-test-'));
  const root = path.join(home, "project '한글");
  context.workspaceRoot = root;
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'fixture.py'), 'def test_function():\n    return 42\n');
  const env = { ...process.env, HOME: home };
  let uploads = 0;
  context.backend.canonicalRoot = root;
  const password = crypto.randomUUID();
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const server = new Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
    client.on('authentication', ctx => ctx.method === 'password' && ctx.password === password ? ctx.accept() : ctx.reject());
    client.on('ready', () => client.on('session', accept => {
      const channel = accept();
      channel.on('sftp', open => {
        const sftp = open();
        let fd;
        sftp.on('OPEN', (req, file) => {
          assert.ok(file.startsWith(home + '/.privatearchive/') && !file.includes('..'));
          fd = fs.openSync(file, 'wx', 0o600);
          uploads++;
          sftp.handle(req, Buffer.from('upload'));
        });
        sftp.on('WRITE', (req, _, offset, bytes) => {
          assert.equal(fs.writeSync(fd, bytes, 0, bytes.length, offset), bytes.length);
          sftp.status(req, 0);
        });
        sftp.on('CLOSE', req => { fs.closeSync(fd); sftp.status(req, 0); });
      });
      channel.on('exec', (open, _, info) => {
        const stream = open();
        const child = spawn('/bin/sh', ['-c', info.command], { env });
        stream.pipe(child.stdin);
        child.stdout.pipe(stream, { end: false });
        child.stderr.pipe(stream.stderr, { end: false });
        stream.on('close', () => child.kill());
        child.on('close', code => { stream.exit(code || 0); stream.end(); });
      });
    }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  session.handle = await connectSsh2({ target: { host: '127.0.0.1', port: server.address().port,
    username: 'agentic', authOrder: ['password'] }, credentials: { password }, verifyHost: () => true });
  try {
    await prepareRemoteMcp({ ...options, approve: async () => false });
    assert.equal(uploads, 0);
    const { calls } = await prepareRemoteMcp(options);
    console.log([...calls.keys()]);
    assert.equal(uploads, 2);
    const status = await calls.get('ssh_crowbett_codegraph_status')({});
    assert.ok(!status.isError);
    const overview = calls.get('ssh_serena_get_symbols_overview');
    await assert.rejects(overview({ relative_path: '../escape' }), /path_invalid/);
    assert.match(JSON.stringify((await overview({ relative_path: 'fixture.py' })).content), /test_function/);
    await prepareRemoteMcp({ ...options, approve: () => assert.fail('duplicate approval') });
    assert.equal(uploads, 2);
    const rows = await manageRemoteMcp(context.backend, 'stop', 'crowbett', null);
    assert.equal(rows.find(row => row.id === 'crowbett').running, false);
    await prepareRemoteMcp(options);
    assert.equal(uploads, 2);
    const removed = await manageRemoteMcp(context.backend, 'remove', 'crowbett', () => true);
    assert.equal(removed.length, 1);
  } finally {
    await session.handle.close();
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

main().then(() => console.log('SSH MCP OK')).catch(error => { console.error('SMOKE FAIL:', error); process.exit(1); });
