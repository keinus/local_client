/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decideApproval } = require('../src/agentic/approvalStore');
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
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'multi.txt'), 'first old\nunchanged between\nsecond old\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'stale.txt'), 'left old\nmiddle\nright old\n', 'utf8');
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

  const multiResult = await registry.execute('patch', {
    v4aPatch: [
      '*** Begin Patch',
      '*** Update File: src/multi.txt',
      '@@',
      '-first old',
      '+first new',
      '@@',
      '-second old',
      '+second new',
      '*** End Patch'
    ].join('\n')
  });
  assert(multiResult.ok === true && multiResult.files.length === 1, 'multiple hunks should update one file');
  assert(multiResult.replacements === 2 && multiResult.verified === true, 'multiple hunks should apply independently');
  assert(
    fs.readFileSync(path.join(workspaceRoot, 'src', 'multi.txt'), 'utf8') === 'first new\nunchanged between\nsecond new\n',
    'multiple hunk content mismatch'
  );

  const askRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'v4a-patch-stale',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolsets: ['file']
  });
  const stalePending = await askRegistry.execute('patch', {
    v4aPatch: [
      '*** Begin Patch',
      '*** Update File: src/stale.txt',
      '@@',
      '-left old',
      '+left new',
      '@@',
      '-right old',
      '+right new',
      '*** End Patch'
    ].join('\n')
  });
  assert(stalePending.approval_required === true, 'multiple hunk patch should preserve approval gating');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'stale.txt'), 'external edit\n', 'utf8');
  const staleDecision = await decideApproval(dataRoot, stalePending.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(staleDecision.replayResult?.error === 'approval_target_changed', 'multiple hunk replay should reject stale files');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'stale.txt'), 'utf8') === 'external edit\n', 'stale replay must not overwrite the file');

  console.log(JSON.stringify({ ok: true, files: result.files.length, multiHunkReplacements: multiResult.replacements }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
