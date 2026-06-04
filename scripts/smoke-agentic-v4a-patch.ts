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

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-v4a-patch-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'a.txt'), 'alpha\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'b.txt'), 'one\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'v4a-patch',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, writeMode: 'allow' },
      policyHash: workspace.policyHash
    },
    toolsets: ['file']
  });

  const result = await registry.execute('patch', {
    v4aPatch: [
      '*** Begin Patch',
      '*** Update File: src/a.txt',
      '@@',
      '-alpha',
      '+beta',
      '*** Update File: src/b.txt',
      '@@',
      '-one',
      '+two',
      '*** End Patch'
    ].join('\n')
  });
  assert(result.ok === true && result.format === 'v4a', 'v4a patch should apply');
  assert(result.files.length === 2 && result.verified === true, 'v4a patch should verify all files');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'a.txt'), 'utf8') === 'beta\n', 'first file mismatch');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'b.txt'), 'utf8') === 'two\n', 'second file mismatch');

  console.log(JSON.stringify({ ok: true, files: result.files.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
