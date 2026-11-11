import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Duplex, PassThrough } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const { Ssh2ConnectionHandle } = require('../src/agentic/ssh/ssh2Connection');
const { SshWorkspaceBackend } = require('../src/agentic/ssh/sshWorkspaceBackend');
const { version: codexVersion } = require('@openai/codex/package.json');

async function main() {
  const transport: any = new EventEmitter();
  const channel: any = new PassThrough();
  channel.stderr = new PassThrough();
  let closed = false;
  let command = '';
  channel.signal = (value) => { assert.equal(value, 'TERM'); };
  channel.close = () => { closed = true; channel.emit('close'); };
  transport.exec = (value, _options, callback) => { command = value; callback(null, channel); };
  const handle = new Ssh2ConnectionHandle(transport, {});
  const controller = new AbortController();
  const child = await handle.spawnProcess('codex app-server --listen stdio://', controller.signal);
  assert.equal(child.stdin, channel);
  assert.equal(child.stdout, channel);
  assert.equal(child.stderr, channel.stderr);
  let exited = false;
  child.on('exit', () => { exited = true; });
  controller.abort('cancel');
  assert(closed);
  assert(exited, 'SSH channel closure must settle the protocol client');

  const localServer = net.createServer(socket => socket.end('tunnel response'));
  await new Promise<void>(resolve => localServer.listen(0, '127.0.0.1', resolve));
  const forwardedPorts = [];
  transport.forwardIn = (host, port, callback) => { assert.equal(host, '127.0.0.1'); assert.equal(port, 0); callback(null, 48123); };
  transport.unforwardIn = (host, port, callback) => { forwardedPorts.push({ host, port }); callback(null); };
  const tunnelController = new AbortController();
  try {
    const tunnel = await handle.forwardLocalPort((localServer.address() as any).port, tunnelController.signal);
    assert.equal(tunnel.port, 48123);
    const forwarded: any = new PassThrough();
    let rejected = false;
    let accepted = false;
    transport.emit('tcp connection', { destIP: '127.0.0.1', destPort: 48124 }, () => { accepted = true; return forwarded; }, () => { rejected = true; });
    assert(!accepted && !rejected, 'another tunnel must own its own incoming channel');
    const remoteOutput = new PassThrough();
    const remoteInput = new PassThrough();
    const channel = Duplex.from({ readable: remoteInput, writable: remoteOutput });
    const response = new Promise<string>(resolve => remoteOutput.once('data', data => resolve(data.toString())));
    transport.emit('tcp connection', { destIP: '127.0.0.1', destPort: 48123 }, () => channel, () => assert.fail('owned channel rejected'));
    assert.equal(await response, 'tunnel response');
    tunnelController.abort();
    await tunnel.close();
    assert.deepEqual(forwardedPorts, [{ host: '127.0.0.1', port: 48123 }]);
    assert.equal(transport.listenerCount('tcp connection'), 0);
  } finally { await new Promise<void>(resolve => localServer.close(() => resolve())); }

  let bootstrap = '';
  let remoteVersion = codexVersion;
  const remote = { stdin: { write: (value) => { bootstrap += value; } } };
  const backend = new SshWorkspaceBackend({ workspaceId: 'workspace', root: '/work/space with quote\'s',
    session: { ensureConnected: async () => ({
      exec: async () => ({ ok: true, stdout: `codex-cli ${remoteVersion}\n` }),
      spawnProcess: async (value) => { command = value; return remote; }
    }) }
  });
  const options = { args: ['-c', 'model="oss-test"'], env: { CODEX_HOME: 'C:\\private\\local', PRIVATEARCHIVE_CODEX_API_KEY: 'secret-ssh-key' } };
  assert.equal(await backend.spawnCodex(options), remote);
  assert.equal(bootstrap, 'secret-ssh-key\n');
  assert(!command.includes('secret-ssh-key'));
  assert(!command.includes('C:\\private'));
  assert(command.includes('app-server'));
  assert(command.includes('PRIVATEARCHIVE_CODEX_API_KEY'));
  assert(command.includes('CODEX_HOME='));
  const versionError = { message: `codex_remote_version_required:${codexVersion}` };
  remoteVersion = `${codexVersion}-alpha.1`;
  await assert.rejects(backend.spawnCodex(options), versionError);
  await assert.rejects(backend.spawnCodex({ ...options, env: { PRIVATEARCHIVE_CODEX_API_KEY: 'bad\nkey' } }), /codex_provider_token_invalid/);
  const missing = new SshWorkspaceBackend({ workspaceId: 'workspace', root: '/work', session: {
    ensureConnected: async () => ({ exec: async () => ({ ok: false, stdout: '' }) })
  } });
  await assert.rejects(missing.spawnCodex(options), versionError);
  const skillDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-ssh-skill-'));
  try {
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# Selected skill');
    fs.mkdirSync(path.join(skillDir, 'references'));
    fs.writeFileSync(path.join(skillDir, 'references', 'example.txt'), 'supporting reference');
    const writes = [];
    backend.session = {
      ensureConnected: async () => ({ exec: async (input) => ({ ok: true, stdout: input.command.startsWith('printf') ? '/home/test user' : '' }) }),
      withSftp: async (callback) => callback({ writeFile: (file, bytes, _options, done) => { writes.push({ file, text: bytes.toString() }); done(null); } })
    };
    const staged = await backend.stageCodexSkill({ dir: skillDir, path: path.join(skillDir, 'SKILL.md'), root: skillDir });
    assert(staged.startsWith('/home/test user/.local/share/PrivateArchive/codex-skills/'));
    assert(staged.endsWith('/SKILL.md'));
    assert.equal(writes.length, 2);
    assert(writes.some((row) => row.text === 'supporting reference'));
  } finally { fs.rmSync(skillDir, { recursive: true, force: true }); }
  console.log('PASS: SSH Codex transport, cancellation, pinned remote version and secret bootstrap');
}

void main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
