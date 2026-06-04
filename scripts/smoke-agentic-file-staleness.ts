/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function expectReject(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(String(err.message || '').includes(code), `expected ${code}, got ${err.message}`);
    return;
  }
  throw new Error(`expected rejection ${code}`);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-file-stale-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'target.txt'), 'alpha\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'file-stale',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, writeMode: 'allow' },
      policyHash: workspace.policyHash
    },
    toolsets: ['file']
  });

  const read = await registry.execute('read_file', { path: 'src/target.txt' });
  assert(read.sha256, 'read_file should return sha256 for stale checks');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'target.txt'), 'external edit\n', 'utf8');
  await expectReject(registry.execute('patch', {
    path: 'src/target.txt',
    expectedHash: read.sha256,
    old_string: 'alpha',
    new_string: 'beta'
  }), 'stale_file');

  const fresh = await registry.execute('read_file', { path: 'src/target.txt' });
  const patched = await registry.execute('patch', {
    path: 'src/target.txt',
    expectedHash: fresh.sha256,
    old_string: 'external edit',
    new_string: 'fresh edit'
  });
  assert(patched.ok === true && patched.verified === true, 'fresh patch should write and verify');

  console.log(JSON.stringify({ ok: true, path: patched.path }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
