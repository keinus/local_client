/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const {
  appendAgenticMessage,
  createAgenticSession,
  listAgenticSessionMessages,
  upsertAgenticThread
} = require('../src/agentic/sessionDb');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { AgenticSessionManager } = require('../src/agentic/runtime/sessionManager');
const { decideApproval, listPendingApprovals } = require('../src/agentic/approvalStore');
const { initWiki } = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function startUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      id: `chatcmpl-agentic-approval-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'smoke-model',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'approval resume final' },
          finish_reason: 'stop'
        }
      ]
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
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

  createAgenticSession(dataRoot, {
    id: 'session_project_resume',
    workspaceId: workspace.id,
    threadId: 'approval-thread',
    model: 'smoke-model',
    systemPrompt: 'Agentic Progress Output smoke system'
  });
  appendAgenticMessage(dataRoot, 'session_project_resume', {
    role: 'user',
    content: 'Create src/approved.txt'
  });
  appendAgenticMessage(dataRoot, 'session_project_resume', {
    role: 'assistant',
    content: '',
    tool_calls: [{
      id: 'tool_call_1',
      type: 'function',
      function: { name: 'write_file', arguments: '{"path":"src/approved.txt","content":"approved\\n"}' }
    }]
  });
  appendAgenticMessage(dataRoot, 'session_project_resume', {
    role: 'tool',
    tool_call_id: 'tool_call_1',
    name: 'write_file',
    content: JSON.stringify({ ok: true, result: output })
  });
  appendAgenticMessage(dataRoot, 'session_project_resume', {
    role: 'assistant',
    content: 'Approval is required before I can continue.'
  });
  upsertAgenticThread(dataRoot, {
    threadId: 'approval-thread',
    workspaceId: workspace.id,
    activeSessionId: 'session_project_resume',
    systemPrompt: 'Agentic Progress Output smoke system',
    promptSnapshotHash: 'approval-smoke-hash',
    status: 'active'
  });

  const upstream = await startUpstream();
  try {
    const manager = new AgenticSessionManager();
    const resumed = await manager.runTurn({
      dataRoot,
      runtime: {
        baseUrl: upstream.baseUrl,
        model: 'smoke-model'
      },
      threadId: 'approval-thread',
      workspaceContext: {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      },
      messages: [{ role: 'user', content: 'placeholder should not be appended during approval resume' }],
      approvalResume: {
        approvalId: decided.id,
        operation: decided.operation,
        toolCallId: decided.toolCallId,
        toolName: decided.toolName,
        replayResult: decided.decision.execution
      },
      maxSteps: 1,
      toolsets: ['conversation']
    });
    assert(resumed.finalText === 'approval resume final', 'approval projection final text mismatch');
    assert(resumed.events.some((event) => event.type === 'approval_resume_projected'), 'approval resume should emit projection event');
    const requestMessages = upstream.calls[0]?.messages || [];
    assert(requestMessages[0]?.role === 'system', 'approval resume request should inject cached system first');
    assert(!requestMessages.some((message) => String(message.content || '').includes('placeholder should not be appended')), 'approval resume placeholder should not enter session history');
    const assistantIndex = requestMessages.findIndex((message) => message.role === 'assistant' && Array.isArray(message.tool_calls));
    assert(assistantIndex >= 0, 'approval resume request should include original assistant tool call');
    assert(requestMessages[assistantIndex + 1]?.role === 'tool', 'projected approval result should follow assistant tool call');
    assert(requestMessages[assistantIndex + 1]?.tool_call_id === 'tool_call_1', 'projected approval result should use original tool call id');
    assert(!requestMessages.some((message) => String(message.content || '').includes('Approval is required before I can continue.')), 'approval status final should be removed before projection');
    const storedMessages = listAgenticSessionMessages(dataRoot, 'session_project_resume', 20);
    assert(storedMessages[storedMessages.length - 2]?.role === 'tool', 'projected tool result should be persisted before final assistant');
    assert(storedMessages[storedMessages.length - 2]?.content.includes('"ok":true'), 'persisted projected tool result should include approved execution');
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }

  console.log(JSON.stringify({ ok: true, approvalId: output.approvalId }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
