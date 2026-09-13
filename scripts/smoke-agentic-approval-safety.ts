/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assertProcessFixtureStopped } = require('./process-smoke-utils');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const {
  approvalsPath,
  decideApproval,
  getApproval,
  listPendingApprovals,
  requestApproval
} = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForFile(filePath, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) return;
    await delay(25);
  }
  throw new Error(`timed out waiting for ${filePath}`);
}

function writeNodeTreeFixture(dir) {
  const childPath = path.join(dir, 'approval-tree-child.js');
  const parentPath = path.join(dir, 'approval-tree-parent.js');
  fs.writeFileSync(childPath, [
    "const fs = require('node:fs');",
    'const markerPath = process.argv[2];',
    'const delayMs = Number(process.argv[3] || 0);',
    "setTimeout(() => fs.writeFileSync(markerPath, 'descendant-survived'), delayMs);"
  ].join('\n'), 'utf8');
  fs.writeFileSync(parentPath, [
    "const fs = require('node:fs');",
    "const { spawn } = require('node:child_process');",
    'const [childPath, markerPath, readyPath, markerDelayMs] = process.argv.slice(2);',
    "const child = spawn(process.execPath, [childPath, markerPath, markerDelayMs], { stdio: 'ignore' });",
    "fs.writeFileSync(readyPath + '.tmp', JSON.stringify({ parentPid: process.pid, childPid: child.pid }));",
    "fs.renameSync(readyPath + '.tmp', readyPath);",
    'setTimeout(() => process.exit(0), 60000);'
  ].join('\n'), 'utf8');
  return { childPath, parentPath };
}

function nodeTreeArgs(fixture, markerPath, readyPath, markerDelayMs = 30000) {
  return [fixture.parentPath, fixture.childPath, markerPath, readyPath, String(markerDelayMs)];
}

function terminalReplay(command, args, timeoutMs = 10000) {
  return {
    replay: {
      operation: 'terminal',
      input: { command, args, cwd: '.', timeoutMs }
    }
  };
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-approval-safety-'));
  const treeFixture = writeNodeTreeFixture(tempRoot);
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

  const stdinClosed = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'terminal',
    request: terminalReplay(process.execPath, [
      '-e',
      'const timer = setTimeout(() => process.exit(2), 5000); process.stdin.once("end", () => { clearTimeout(timer); console.log("APPROVAL_STDIN_CLOSED"); }); process.stdin.resume();'
    ], 1000)
  });
  const stdinClosedDecided = await decideApproval(dataRoot, stdinClosed.id, { approved: true, decidedBy: 'smoke' });
  assert(
    stdinClosedDecided.replayResult?.ok === true && String(stdinClosedDecided.replayResult?.stdout || '').includes('APPROVAL_STDIN_CLOSED'),
    'approved foreground replay should receive stdin EOF instead of waiting for interactive input'
  );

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

  if (process.platform === 'win32') {
    const cmdletArgs = requestApproval(dataRoot, {
      workspaceId: workspace.id,
      operation: 'terminal',
      request: terminalReplay('Write-Output', ['approval-cmdlet-args-ok'])
    });
    const cmdletArgsDecided = await decideApproval(dataRoot, cmdletArgs.id, { approved: true, decidedBy: 'smoke' });
    assert(
      cmdletArgsDecided.replayResult?.ok === true && String(cmdletArgsDecided.replayResult?.stdout || '').includes('approval-cmdlet-args-ok'),
      'approved PowerShell cmdlet + args input should replay through PowerShell instead of direct spawn'
    );
  }

  const staleApproval = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'write_file',
    request: { replay: { operation: 'write_file', input: { path: 'src/stale.txt', content: 'never\n' } } }
  });
  const staleApprovalFile = approvalsPath(dataRoot);
  const staleApprovalState = JSON.parse(fs.readFileSync(staleApprovalFile, 'utf8'));
  staleApprovalState.approvals = staleApprovalState.approvals.map((row) => row.id === staleApproval.id
    ? { ...row, createdAt: new Date(Date.now() - (25 * 60 * 60 * 1000)).toISOString() }
    : row);
  fs.writeFileSync(staleApprovalFile, JSON.stringify(staleApprovalState, null, 2), 'utf8');
  assert(!listPendingApprovals(dataRoot, workspace.id).some((row) => row.id === staleApproval.id), 'expired approval must not remain pending');
  assert(getApproval(dataRoot, staleApproval.id)?.status === 'expired', 'stale pending approval should reconcile to expired');
  let staleDecisionError = '';
  try {
    await decideApproval(dataRoot, staleApproval.id, { approved: true, decidedBy: 'smoke' });
  } catch (err) {
    staleDecisionError = String(err?.message || err);
  }
  assert(staleDecisionError.includes('approval_already_decided'), 'expired approval must not be replayed');
  assert(!fs.existsSync(path.join(workspaceRoot, 'src', 'stale.txt')), 'expired approval must not mutate the workspace');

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

  const timeoutMarker = path.join(tempRoot, 'approval-terminal-timeout-marker.txt');
  const timeoutReady = path.join(tempRoot, 'approval-terminal-timeout-ready.txt');
  const timeoutApproval = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'terminal',
    request: terminalReplay(process.execPath, nodeTreeArgs(treeFixture, timeoutMarker, timeoutReady), 1000)
  });
  const timeoutDecided = await decideApproval(dataRoot, timeoutApproval.id, { approved: true, decidedBy: 'smoke' });
  assert(timeoutDecided.replayResult?.error === 'terminal_timeout', 'approval replay timeout should surface terminal_timeout');
  assert(fs.existsSync(timeoutReady), 'approval timeout fixture should start its descendant');
  await assertProcessFixtureStopped(timeoutReady, 'approval replay timeout');
  assert(!fs.existsSync(timeoutMarker), 'approval replay timeout should terminate descendants before marker writes');

  const abortMarker = path.join(tempRoot, 'approval-terminal-abort-marker.txt');
  const abortReady = path.join(tempRoot, 'approval-terminal-abort-ready.txt');
  const abortApproval = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'terminal',
    request: terminalReplay(process.execPath, nodeTreeArgs(treeFixture, abortMarker, abortReady))
  });
  const abortController = new AbortController();
  const abortDecision = decideApproval(dataRoot, abortApproval.id, {
    approved: true,
    decidedBy: 'smoke',
    signal: abortController.signal
  });
  await waitForFile(abortReady);
  abortController.abort('approval_abort_smoke');
  const abortDecided = await abortDecision;
  assert(abortDecided.replayResult?.error === 'approval_abort_smoke', 'approval replay abort should surface its reason');
  await assertProcessFixtureStopped(abortReady, 'approval replay abort');
  assert(!fs.existsSync(abortMarker), 'approval replay abort should terminate descendants before marker writes');

  const interruptedPath = path.join(workspaceRoot, 'src', 'interrupted-lease.txt');
  const interrupted = requestApproval(dataRoot, {
    workspaceId: workspace.id,
    operation: 'write_file',
    request: {
      replay: {
        operation: 'write_file',
        input: { path: 'src/interrupted-lease.txt', content: 'must-not-replay\n' }
      }
    }
  });
  const approvalFile = approvalsPath(dataRoot);
  const approvalState = JSON.parse(fs.readFileSync(approvalFile, 'utf8'));
  approvalState.approvals = approvalState.approvals.map((row) => row.id === interrupted.id ? {
    ...row,
    status: 'executing',
    decision: { approved: true, startedAt: new Date(Date.now() - 120000).toISOString() },
    executionLease: {
      owner: 'crashed-process',
      startedAt: new Date(Date.now() - 120000).toISOString(),
      expiresAt: new Date(Date.now() - 60000).toISOString()
    }
  } : row);
  fs.writeFileSync(approvalFile, JSON.stringify(approvalState, null, 2), 'utf8');
  const reconciledApproval = getApproval(dataRoot, interrupted.id);
  assert(reconciledApproval?.status === 'failed', 'expired executing approval should reconcile to failed');
  assert(reconciledApproval?.replayResult?.error === 'approval_execution_interrupted', 'reconciled approval should expose interrupted execution');
  assert(!fs.existsSync(interruptedPath), 'approval lease reconciliation must not replay an unknown prior execution');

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
