/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSshKnownHostStore } = require('../src/agentic/ssh/sshKnownHostStore');
const { createSshAuthPromptBroker } = require('../src/agentic/ssh/sshAuthPromptBroker');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ssh-security-'));
  const store = createSshKnownHostStore(tempRoot);
  const first = { host: 'Example.COM', port: 22, keyType: 'ssh-ed25519', fingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
  assert(store.verify(first).status === 'unknown', 'new host should be unknown');
  store.trust(first);
  assert(store.verify({ ...first, host: 'example.com' }).status === 'match', 'trusted host should match case-insensitively');
  const changed = { ...first, fingerprint: 'SHA256:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB' };
  assert(store.verify(changed).status === 'mismatch', 'changed host key should mismatch');
  let mismatchBlocked = false;
  try {
    store.trust(changed);
  } catch (err) {
    mismatchBlocked = String(err?.message || err).includes('ssh_host_key_mismatch');
  }
  assert(mismatchBlocked, 'host key mismatch should require explicit removal or replace');
  assert(store.remove({ host: first.host, port: 22 }) === 1, 'known host removal mismatch');

  const broker = createSshAuthPromptBroker({ timeoutMs: 5000 });
  let publicChallenge: any = null;
  broker.once('prompt', (challenge) => {
    publicChallenge = challenge;
    setImmediate(() => broker.respond({
      challengeId: challenge.challengeId,
      connectionAttemptId: challenge.connectionAttemptId,
      answers: ['secret-password']
    }));
  });
  const answers = await broker.request({
    connectionAttemptId: 'attempt-1',
    kind: 'password',
    label: 'Password'
  });
  assert(answers[0] === 'secret-password', 'auth broker response mismatch');
  assert(!JSON.stringify(publicChallenge).includes('secret-password'), 'public challenge must not contain answers');
  assert(broker.pending.size === 0, 'answered challenge should leave no pending secret');

  const aborted = new AbortController();
  const pending = broker.request({ connectionAttemptId: 'attempt-2', kind: 'keyboard_interactive', prompts: [{ text: 'Code', echo: false }] }, aborted.signal);
  aborted.abort();
  let cancelled = false;
  try {
    await pending;
  } catch (err) {
    cancelled = String(err?.message || err).includes('ssh_auth_prompt_cancelled');
  }
  assert(cancelled && broker.pending.size === 0, 'cancel should clear pending auth prompt');

  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
