/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-approval-resume-'));
  const dataRoot = path.join(tempRoot, 'data');
  const workspaceRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig: {},
    threadId: 'approval-thread',
    workspaceContext: {
      workspaceId: workspace.id,
      workspaceRoot: workspace.root,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    },
    toolsets: ['file']
  });

  const batch = await executeToolCalls(registry, [
    { id: 'tool_call_1', name: 'write_file', arguments: { path: 'src/approved.txt', content: 'approved\n' } }
  ], {
    dataRoot,
    runId: 'run_approval_resume',
    sessionId: 'session_approval_resume',
    workspaceId: workspace.id
  });

  const output = batch.results[0].output;
  assert(output.approval_required === true, 'write should request approval');
  const pending = listPendingApprovals(dataRoot, workspace.id).find((row) => row.id === output.approvalId);
  assert(pending, 'pending approval should be stored');
  assert(pending.runId === 'run_approval_resume', 'approval should preserve runId');
  assert(pending.toolCallId === 'tool_call_1', 'approval should preserve toolCallId');
  assert(pending.toolName === 'write_file', 'approval should preserve toolName');
  assert(pending.arguments?.path === 'src/approved.txt', 'approval should preserve tool arguments');
  assert(pending.workspaceId === workspace.id, 'approval should preserve workspace');
  assert(pending.sessionId === 'session_approval_resume', 'approval should preserve session');

  const decided = await decideApproval(dataRoot, output.approvalId, { approved: true, decidedBy: 'smoke' });
  assert(decided.status === 'approved', 'approval should be approved');
  assert(decided.replayResult?.ok === true, 'approved replay result should be stored at top level');
  assert(decided.decision?.execution?.ok === true, 'approved replay execution should be stored in decision');
  assert(fs.readFileSync(path.join(workspaceRoot, 'src', 'approved.txt'), 'utf8') === 'approved\n', 'approved replay should write file');

  console.log(JSON.stringify({ ok: true, approvalId: output.approvalId }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
