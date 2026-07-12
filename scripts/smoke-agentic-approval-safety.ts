/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const {
  decideApproval,
  getApproval,
  listPendingApprovals,
  requestApproval
} = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function terminalReplay(command, args) {
  return {
    replay: {
      operation: 'terminal',
      input: { command, args, cwd: '.', timeoutMs: 10000 }
    }
  };
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-approval-safety-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'a.txt'), 'alpha\n', 'utf8');
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'b.txt'), 'one\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const askRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'approval-safety',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolsets: ['file']
  });

  const v4aPending = await askRegistry.execute('patch', {
    v4aPatch: [
      '*** Begin Patch',
      '*** Update File: src/a.txt',
      '@@',
      '-alpha',
      '+middle',
      '*** Update File: src/a.txt',
      '@@',
      '-middle',
      '+beta',
      '*** Update File: src/b.txt',
      '@@',
      '-one',
      '+two',
      '*** End Patch'
    ].join('\n')
  });
  assert(v4aPending.approval_required === true, 'V4A patch should request approval');
  const v4aApproval = listPendingApprovals(dataRoot, workspace.id).find((row) => row.id === v4aPending.approvalId);
  assert(v4aApproval?.request?.replay?.input?.files?.length === 2, 'V4A approval should preserve per-file stale state');
  const v4aDecided = await decideApproval(dataRoot, v4aPending.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(v4aDecided.replayResult?.ok === true && v4aDecided.replayResult?.format === 'v4a', 'approved V4A replay should succeed');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'a.txt'), 'utf8') === 'beta\n', 'approved V4A first file mismatch');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'b.txt'), 'utf8') === 'two\n', 'approved V4A second file mismatch');

  const stalePending = await askRegistry.execute('write_file', { path: 'src/late.txt', content: 'approved-content\n' });
  fs.writeFileSync(path.join(workspaceRoot, 'src', 'late.txt'), 'intervening-content\n', 'utf8');
  const staleDecided = await decideApproval(dataRoot, stalePending.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(staleDecided.replayResult?.error === 'approval_target_changed', 'new-file approval should reject a file that appeared before replay');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'late.txt'), 'utf8') === 'intervening-content\n', 'stale new-file approval must not overwrite intervening content');

  const slow = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'terminal',
    request: terminalReplay(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 350)'])
  });
  const fast = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'write_file',
    request: {
      expectedExists: false,
      replay: {
        operation: 'write_file',
        expectedExists: false,
        input: { path: 'src/concurrent.txt', content: 'concurrent\n' }
      }
    }
  });
  await Promise.all([
    decideApproval(dataRoot, slow.id, { approved: true, decidedBy: 'smoke' }),
    decideApproval(dataRoot, fast.id, { approved: true, decidedBy: 'smoke' })
  ]);
  assert(getApproval(dataRoot, slow.id)?.status === 'approved', 'slow concurrent approval status should remain approved');
  assert(getApproval(dataRoot, fast.id)?.status === 'approved', 'fast concurrent approval status should remain approved');

  const once = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'write_file',
    request: {
      expectedExists: false,
      replay: {
        operation: 'write_file',
        expectedExists: false,
        input: { path: 'src/once.txt', content: 'once\n' }
      }
    }
  });
  const duplicate = await Promise.allSettled([
    decideApproval(dataRoot, once.id, { approved: true, decidedBy: 'smoke-a' }),
    decideApproval(dataRoot, once.id, { approved: true, decidedBy: 'smoke-b' })
  ]);
  assert(duplicate.filter((row) => row.status === 'fulfilled').length === 1, 'the same approval must execute only once');
  assert(duplicate.filter((row) => row.status === 'rejected' && String(row.reason?.message || '').includes('approval_already_decided')).length === 1, 'duplicate approval should be rejected as already decided');

  const rejectedOnce = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'write_file',
    request: { replay: { operation: 'write_file', input: { path: 'src/rejected.txt', content: 'never\n' } } }
  });
  const duplicateRejection = await Promise.allSettled([
    decideApproval(dataRoot, rejectedOnce.id, { approved: false, decidedBy: 'smoke-a' }),
    decideApproval(dataRoot, rejectedOnce.id, { approved: false, decidedBy: 'smoke-b' })
  ]);
  assert(duplicateRejection.filter((row) => row.status === 'fulfilled').length === 1, 'the same rejection must be recorded only once');
  assert(duplicateRejection.filter((row) => row.status === 'rejected' && String(row.reason?.message || '').includes('approval_already_decided')).length === 1, 'duplicate rejection should be rejected as already decided');
  assert(getApproval(dataRoot, rejectedOnce.id)?.status === 'rejected', 'single rejection should reach the final rejected state');

  const noisy = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'terminal',
    request: terminalReplay(process.execPath, ['-e', "process.stdout.write('x'.repeat(250000))"])
  });
  const noisyDecided = await decideApproval(dataRoot, noisy.id, { approved: true, decidedBy: 'smoke' });
  const noisyOutput = String(noisyDecided.replayResult?.stdout || '');
  assert(Buffer.byteLength(noisyOutput, 'utf8') <= 60000, 'approval terminal stdout should remain bounded while the process runs');
  assert(noisyOutput.includes('Output truncated while process was running'), 'bounded approval terminal output should disclose truncation');
  assert(noisyOutput.split('Output truncated while process was running').length === 2, 'bounded approval terminal output should contain one truncation marker');

  const allowRegistry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'approval-output-safety',
    agenticConfig: { toolOutput: { maxBytes: 4096, maxLines: 2000, maxLineLength: 4000 } },
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: { ...workspace.policy, executeMode: 'allow' },
      policyHash: workspace.policyHash
    },
    toolsets: ['terminal']
  });
  const terminalOutput = await allowRegistry.execute('terminal', {
    command: process.execPath,
    args: ['-e', "process.stdout.write('y'.repeat(250000))"],
    timeoutMs: 10000
  });
  assert(Buffer.byteLength(String(terminalOutput.stdout || ''), 'utf8') <= 4096, 'direct terminal stdout should remain within configured maxBytes');
  assert(String(terminalOutput.stdout || '').includes('Output truncated while process was running'), 'direct terminal output should disclose live truncation');

  console.log(JSON.stringify({
    ok: true,
    v4aFiles: v4aDecided.replayResult.files.length,
    concurrentApprovals: 2,
    approvalOutputBytes: Buffer.byteLength(noisyOutput, 'utf8'),
    terminalOutputBytes: Buffer.byteLength(String(terminalOutput.stdout || ''), 'utf8')
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
