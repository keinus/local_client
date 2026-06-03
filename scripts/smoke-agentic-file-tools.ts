/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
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
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-file-tools-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'note.txt'), 'alpha file tool target\nsecond line context\nthird line context\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'large.txt'), Array.from({ length: 40 }, (_row, index) => `line-${index + 1}`).join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, '.env'), 'TOKEN=secret\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'binary.bin'), Buffer.from([0, 1, 2, 0, 255]));
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const baseContext = {
    workspaceId: workspace.id,
    workspaceRoot: workspace.root,
    policy: workspace.policy,
    policyHash: workspace.policyHash
  };

  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'file-tools-smoke',
    workspaceContext: baseContext,
    toolsets: ['files']
  });
  assert(registry.names().includes('read_file'), 'files toolset should expose read_file');
  const read = await registry.execute('read_file', { path: 'src/note.txt' });
  assert(read.content.includes('alpha file tool target'), 'read_file should read workspace file');
  const paged = await registry.execute('read_file', { path: 'src/large.txt', offset: 10, limit: 15 });
  assert(paged.content.includes('10|line-10') && paged.content.includes('24|line-24'), 'read_file line offset/limit pagination mismatch');
  assert(paged.truncated === true && paged.nextOffset === 25, 'read_file should report next line offset when truncated');
  const search = await registry.execute('search_files', { query: 'file tool', glob: 'src/*.txt', contextLines: 1, limit: 5 });
  assert(search.results.some((row) => row.path === 'src/note.txt'), 'search_files should find workspace file');
  assert(search.results[0].line >= 1, 'search_files should include line numbers');
  await expectReject(registry.execute('read_file', { path: '../outside.txt' }), 'workspace_path_escape');
  await expectReject(registry.execute('read_file', { path: '.env' }), 'path_not_allowed:read');
  await expectReject(registry.execute('read_file', { path: 'binary.bin' }), 'binary_file_not_readable');

  const pending = await registry.execute('write_file', { path: 'src/new.txt', content: 'new content\n' });
  assert(pending.approval_required === true, 'write_file should request approval by default');
  assert(!fs.existsSync(path.join(workspaceRoot, 'src', 'new.txt')), 'approval-gated write should not modify file');
  assert(listPendingApprovals(dataRoot, workspace.id).some((row) => row.id === pending.approvalId), 'pending approval should be stored');
  const approved = await decideApproval(dataRoot, pending.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(approved.decision?.execution?.ok === true, 'approved write should execute stored replay operation');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'new.txt'), 'utf8') === 'new content\n', 'approved write content mismatch');

  const adminAllowRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'file-tools-smoke',
    workspaceContext: baseContext,
    toolsets: ['files'],
    agenticConfig: {
      approvals: { alwaysAllow: true }
    }
  });
  const adminAllowed = await adminAllowRegistry.execute('write_file', { path: 'src/admin-allow.txt', content: 'admin allow\n' });
  assert(adminAllowed.ok === true, 'admin alwaysAllow should execute write_file even when workspace writeMode is ask');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'admin-allow.txt'), 'utf8') === 'admin allow\n', 'admin alwaysAllow write content mismatch');

  const allowRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'file-tools-smoke',
    workspaceContext: {
      ...baseContext,
      policy: { ...workspace.policy, writeMode: 'allow' }
    },
    toolsets: ['files']
  });
  const written = await allowRegistry.execute('write_file', { path: 'src/new.txt', content: 'new content\n' });
  assert(written.ok === true, 'write_file should write when policy allows');
  const patched = await allowRegistry.execute('patch', { path: 'src/new.txt', find: 'new', replace: 'patched' });
  assert(patched.ok === true, 'patch should patch when policy allows');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'new.txt'), 'utf8').includes('patched content'), 'patched file content mismatch');
  const multiPatched = await allowRegistry.execute('patch', {
    path: 'src/new.txt',
    patches: [{ find: 'patched', replace: 'multi' }]
  });
  assert(multiPatched.ok === true && multiPatched.replacements === 1, 'patch should support patches array');

  console.log(JSON.stringify({ ok: true, approvals: listPendingApprovals(dataRoot, workspace.id).length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
