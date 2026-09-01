/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseSshQuickConnect } = require('../src/agentic/ssh/sshQuickConnect');
const { createSshTargetResolver } = require('../src/agentic/ssh/sshTargetResolver');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ssh-config-'));
  const included = path.join(tempRoot, 'included.conf');
  const config = path.join(tempRoot, 'config');
  fs.writeFileSync(included, [
    'Host devbox',
    '  HostName dev.internal',
    '  User deploy',
    '  Port 2222',
    '  IdentityFile ~/.ssh/id_devbox',
    '  IdentitiesOnly yes',
    '  PasswordAuthentication no',
    '  KbdInteractiveAuthentication no',
    '  ProxyCommand cloudflared access ssh --hostname %h',
    ''
  ].join('\n'), 'utf8');
  fs.writeFileSync(config, [
    'Host *',
    '  ServerAliveInterval 11',
    '  ServerAliveCountMax 4',
    'Match host devbox',
    '  Port 9999',
    `Include ${path.basename(included)}`,
    'Host jumpbox',
    '  HostName jump.internal',
    '  User ops',
    '  ProxyJump bastion',
    ''
  ].join('\n'), 'utf8');

  const resolver = createSshTargetResolver({ includeDefaultConfig: false, configFiles: [config] });
  const listed = resolver.refresh();
  assert(listed.some((row) => row.alias === 'devbox' && row.transport === 'proxy_command'), 'config alias list should include ProxyCommand target');
  const devbox = resolver.resolve('devbox');
  assert(devbox.host === 'dev.internal' && devbox.username === 'deploy' && devbox.port === 2222, 'config target resolution mismatch');
  assert(devbox.transport.kind === 'proxy_command' && devbox.transport.command.includes('dev.internal'), 'ProxyCommand token expansion mismatch');
  assert(devbox.identitiesOnly === true && devbox.passwordAuthentication === false && devbox.kbdInteractiveAuthentication === false, 'authentication directives should be preserved');
  assert(devbox.keepaliveIntervalMs === 11000 && devbox.keepaliveCountMax === 4, 'Host * first-obtained values mismatch');
  const jumpbox = resolver.resolve('jumpbox');
  assert(jumpbox.transport.kind === 'proxy_jump' && jumpbox.transport.hops[0] === 'bastion', 'ProxyJump resolution mismatch');
  const direct = resolver.resolve('alice@example.com:2200');
  assert(direct.host === 'example.com' && direct.username === 'alice' && direct.port === 2200, 'Quick Connect direct resolution mismatch');
  const ipv6 = parseSshQuickConnect('bob@[2001:db8::1]:2222');
  assert(ipv6.host === '2001:db8::1' && ipv6.port === 2222, 'Quick Connect IPv6 mismatch');
  let passwordRejected = false;
  try {
    parseSshQuickConnect('ssh://user:password@example.com');
  } catch {
    passwordRejected = true;
  }
  assert(passwordRejected, 'Quick Connect URL password should be rejected');

  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, targets: listed.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
