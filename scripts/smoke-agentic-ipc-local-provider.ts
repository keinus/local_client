/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { once } = require('node:events');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function waitFor(predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_for_timeout');
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function writeStreamChunk(res, model, delta, finishReason = null) {
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-ipc-direct-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`);
}

function writeTextCompletion(res, model, text) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, model, { content: text });
  writeStreamChunk(res, model, {}, 'stop');
  res.end('data: [DONE]\n\n');
}

function writeToolCall(res, model, id, name, args) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeStreamChunk(res, model, {
    tool_calls: [{
      index: 0,
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) }
    }]
  });
  writeStreamChunk(res, model, {}, 'tool_calls');
  res.end('data: [DONE]\n\n');
}

async function startControlledUpstream(options: any = {}) {
  const calls = [];
  const pending = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const messageText = messages.map((message) => String(message?.content || '')).join('\n');
    const toolMessages = messages.filter((message) => message?.role === 'tool');
    const record: any = { method: req.method, url: req.url, body, closed: false };
    calls.push(record);
    assert(body.stream === true, 'every desktop Agentic upstream request must stream');

    if (messageText.includes('APPROVAL_WRITE') || toolMessages.some((message) => String(message?.content || '').includes('approved.txt'))) {
      if (!toolMessages.length) {
        const legacyApproval = messageText.includes('LEGACY_APPROVAL_WRITE');
        writeToolCall(res, body.model, 'call_approval_write', 'write_file', {
          path: legacyApproval ? 'legacy-approved.txt' : 'approved.txt',
          ...(body.tools?.find(tool => tool.function?.name === 'write_file')?.function?.parameters?.properties?.write_id
            ? { write_id: 'ipc-approved', chunk_index: 0, final: true } : {}),
          content: legacyApproval ? 'legacy approved content' : 'approved content'
        });
        return;
      }
      const toolText = toolMessages.map((message) => String(message?.content || '')).join('\n');
      if (options.holdApprovalFinal === true && toolText.includes('approval_required')) {
        const gate = deferred();
        record.gate = gate;
        pending.push(record);
        res.on('close', () => { record.closed = true; gate.resolve(false); });
        const released = await gate.promise;
        if (!released || res.destroyed || res.writableEnded) return;
      }
      writeTextCompletion(
        res,
        body.model,
        toolText.includes('approval_required')
          ? 'Approval is required before I can continue.'
          : 'approval continuation complete'
      );
      return;
    }

    if (messageText.includes('DESKTOP_RAG_DISABLED')) {
      const ragTools = require('../src/agentic/toolsets').TOOLSETS.rag.tools;
      assert((body.tools || []).every((tool) => !ragTools.includes(tool.function?.name)), 'disabled desktop run must omit RAG tools');
      assert(!messageText.includes('[REFERENCE NOTES]'), 'disabled desktop run must not inject evidence');
      assert(messageText.includes('Agentic RAG is disabled'), 'desktop prompt must reflect disabled RAG');
      writeTextCompletion(res, body.model, 'desktop RAG disabled answer');
      return;
    }

    if (messageText.includes('DESKTOP_EVIDENCE')) {
      assert(!toolMessages.length, 'initial evidence must not require a model tool call');
      assert(messageText.includes('No embedded provider connection is required during local RAG.'), 'desktop first request must include retrieved evidence');
      assert(body.tools.some((tool) => tool?.function?.name === 'rag_retrieve'), 'RAG tools must be visible without a query keyword');
      writeTextCompletion(res, body.model, 'desktop RAG final answer');
      return;
    }

    res.on('close', () => {
      record.closed = true;
      record.gate?.resolve(false);
    });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    res.write(': gated\n\n');
    const gate = deferred();
    record.gate = gate;
    pending.push(record);
    const released = await gate.promise;
    if (!released || res.destroyed || res.writableEnded) return;
    writeStreamChunk(res, body.model, { content: record.answer || 'stream final answer' });
    writeStreamChunk(res, body.model, {}, 'stop');
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    port: server.address().port,
    releaseNext(answer = 'stream final answer') {
      const record = pending.find((row) => !row.released && !row.closed);
      if (!record) throw new Error('upstream_gate_missing');
      record.released = true;
      record.answer = answer;
      record.gate.resolve(true);
    }
  };
}

function installElectronMock() {
  const handlers = new Map();
  const sentRunEvents = [];
  const webContents = {
    destroyed: false,
    isDestroyed() { return this.destroyed; },
    send(channel, payload) { sentRunEvents.push({ channel, payload }); }
  };
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        BrowserWindow: {
          fromWebContents: () => null,
          getAllWindows: () => [{ webContents }]
        },
        dialog: {
          showOpenDialog: async () => ({ canceled: true, filePaths: [] })
        },
        ipcMain: {
          handle: (channel, handler) => handlers.set(channel, handler)
        },
        shell: {}
      };
    }
    return originalLoad.apply(this, [request, parent, isMain]);
  };
  return {
    handlers,
    sentRunEvents,
    webContents,
    restore: () => { Module._load = originalLoad; }
  };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ipc-direct-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const electronMock = installElectronMock();
  const upstream = await startControlledUpstream();
  try {
    const { registerIpc } = require('../src/ipc');
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { initWiki, createWikiDoc, rebuildWikiSearchIndex } = require('../src/wikiStore');
    const { getWorkspaceAgenticRun, saveWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    initWiki(dataRoot);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/desktop-detached-evidence.md',
      title: 'Desktop Detached Evidence',
      summary: 'Desktop detached IPC evidence fixture.',
      bodyMarkdown: '# Desktop Detached Evidence\n\nNo embedded provider connection is required during local RAG.',
      tags: ['agentic', 'ipc']
    });
    const searchRebuild = await rebuildWikiSearchIndex(dataRoot, {}, { semanticSearchEnabled: false });
    assert(searchRebuild.ok, 'desktop RAG fixture index must be ready');
    saveWorkspaceAgenticRun(workspaceRoot, {
      runId: 'agentic_run_prior_smoke',
      workspaceId: workspace.id,
      threadId: 'agentic-ipc-direct-smoke',
      model: 'agentic-smoke-model',
      status: 'completed',
      prompt: 'Analyze the current project first.',
      finalText: 'Prior analysis found the Electron IPC layer.',
      messages: [{ role: 'user', content: 'Analyze the current project first.' }],
      startedAt: new Date(Date.now() - 2000).toISOString(),
      completedAt: new Date(Date.now() - 1000).toISOString()
    });
    const agenticConfig: any = {};
    const lifecycle = registerIpc({
      runtimeState: {
        appliedConfig: {
          provider: {
            listenHost: '127.0.0.1',
            port: 1,
            upstreamTimeoutMs: 5000
          },
          upstream: {
            baseUrl: `http://127.0.0.1:${upstream.port}/v1/chat/completions`,
            fileWriteChunkingEnabled: true,
            fileWriteChunkMaxChars: 2000,
            model: 'agentic-smoke-model'
          },
          apiPaths: {},
          rag: {},
          wiki: {},
          agentic: agenticConfig
        },
        upstreamProfileId: 'default',
        upstreamToken: '',
        upstreamTokenConfigured: false,
        upstreamTokenFromSecret: false
      },
      providerKey: 'unused-provider-key',
      dataRoot,
      logFile: path.join(dataRoot, 'logs', 'smoke.log'),
      historyStore: {
        getStoreMode: () => 'memory',
        getStorePath: () => '',
        appendMessage: () => {},
        appendTurn: () => {}
      }
    });

    const startHandler = electronMock.handlers.get('agentic:start-run');
    const listHandler = electronMock.handlers.get('agentic:list-runs');
    const getHandler = electronMock.handlers.get('agentic:get-run');
    const logHandler = electronMock.handlers.get('agentic:get-execution-log');
    const cancelHandler = electronMock.handlers.get('agentic:cancel-run');
    const listApprovalsHandler = electronMock.handlers.get('agentic:list-approvals');
    const decideApprovalHandler = electronMock.handlers.get('agentic:decide-approval');
    const resumeHandler = electronMock.handlers.get('agentic:resume-run');
    assert(typeof startHandler === 'function', 'agentic:start-run handler missing');
    assert(typeof listHandler === 'function', 'agentic:list-runs handler missing');
    assert(typeof getHandler === 'function', 'agentic:get-run handler missing');
    assert(typeof logHandler === 'function', 'agentic:get-execution-log handler missing');
    assert(typeof cancelHandler === 'function', 'agentic:cancel-run handler missing');
    assert(typeof listApprovalsHandler === 'function', 'agentic:list-approvals handler missing');
    assert(typeof decideApprovalHandler === 'function', 'agentic:decide-approval handler missing');
    assert(typeof resumeHandler === 'function', 'agentic:resume-run handler missing');

    const requestedRunId = 'agentic_run_client_smoke';
    const originEvents = [];
    const accepted = await startHandler({ sender: { send: (channel, payload) => originEvents.push({ channel, payload }) } }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: 'Explain the IPC direct upstream design briefly.',
      runId: requestedRunId,
      stream: true,
      streamRequestId: 'legacy-stream-id-must-be-ignored',
      threadId: 'agentic-ipc-direct-smoke'
    });
    assert(accepted.ok === true && accepted.accepted === true, 'desktop run must be accepted');
    assert(accepted.status === 'running', 'accepted run must remain running');
    await waitFor(() => upstream.calls.length === 1);
    const firstBody = upstream.calls[0].body;
    const conversationText = firstBody.messages.map((message) => String(message?.content || '')).join('\n');
    assert(conversationText.includes('Analyze the current project first.'), 'prior user prompt missing');
    assert(conversationText.includes('Prior analysis found the Electron IPC layer.'), 'prior assistant answer missing');
    assert(conversationText.includes('Explain the IPC direct upstream design briefly.'), 'current prompt missing');
    assert(firstBody.model === 'agentic-smoke-model', 'selected model missing');
    assert(conversationText.includes('at most 2000 characters'), 'IPC runtime must pass connection chunk settings');
    assert(firstBody.parallel_tool_calls === false, 'IPC chunk mode must request one tool call');

    const activeList = await listHandler({}, { workspaceId: workspace.id, limit: 100 });
    const activeRow = activeList.runs.find((run) => run.runId === requestedRunId);
    assert(activeRow?.status === 'running', 'active list snapshot missing');
    const activeGet = await getHandler({}, { workspaceId: workspace.id, runId: requestedRunId });
    assert(activeGet.run?.status === 'running', 'active get snapshot missing');

    upstream.releaseNext();
    const completed = await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, requestedRunId);
      return run?.status === 'completed' ? run : null;
    });
    assert(completed.finalText === 'stream final answer', 'terminal result must be persisted');
    const fullLog = await logHandler({}, { workspaceId: workspace.id, runId: requestedRunId, after: 0 });
    assert(fullLog.records.length === 3, 'contract, answer and completion review exchanges must be reachable through IPC');
    const details = await Promise.all(fullLog.records.map((record) => logHandler({}, { workspaceId: workspace.id, runId: requestedRunId, recordId: record.recordId })));
    const fullDetail = details.find((detail) => detail.record.response.content === 'stream final answer');
    assert(fullDetail, 'answer exchange must remain available alongside completion evaluation');
    assert(JSON.stringify(fullDetail.record.request) === JSON.stringify(firstBody), 'IPC must return the exact sent body');
    assert(fullDetail.record.response.content === 'stream final answer', 'IPC must return the complete response');
    assert((await logHandler({}, { workspaceId: workspace.id, runId: 'other-run', recordId: fullLog.records[0].recordId })).record === null, 'IPC must isolate run records');
    assert(originEvents.every((row) => row.channel !== 'provider:chat-stream'), 'origin renderer must not receive provider stream events');
    const directEvents = electronMock.sentRunEvents.filter((row) => row.payload?.runId === requestedRunId);
    assert(directEvents.length > 0, 'dedicated run events missing');
    assert(directEvents.every((row) => row.channel === 'agentic:run-event'), 'wrong desktop run event channel');
    assert(directEvents.every((row, index) => index === 0 || row.payload.sequence > directEvents[index - 1].payload.sequence), 'run event sequences must increase');

    const destroyedRunId = 'agentic_run_renderer_destroyed';
    await startHandler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: 'Explain renderer-independent completion briefly.',
      runId: destroyedRunId,
      threadId: 'agentic-renderer-destroyed-smoke'
    });
    await waitFor(() => upstream.calls.length === 2);
    electronMock.webContents.destroyed = true;
    upstream.releaseNext('renderer-independent answer');
    const destroyedCompleted = await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, destroyedRunId);
      return run?.status === 'completed' ? run : null;
    });
    assert(destroyedCompleted.finalText === 'renderer-independent answer', 'renderer destruction aborted Main-owned run');
    electronMock.webContents.destroyed = false;

    const ragRunId = 'agentic_run_desktop_rag';
    const beforeRagCalls = upstream.calls.length;
    await startHandler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: 'DESKTOP_EVIDENCE: Explain desktop detached evidence.',
      runId: ragRunId,
      threadId: 'agentic-desktop-rag-smoke',
      maxSteps: 5
    });
    const ragCompleted = await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, ragRunId);
      return run?.status === 'completed' ? run : null;
    });
    assert(ragCompleted.finalText === 'desktop RAG final answer', 'desktop RAG final answer missing');
    assert(upstream.calls.length - beforeRagCalls === 1, 'desktop RAG must answer in one model request when initial evidence is sufficient');
    assert(ragCompleted.events.some((event) => event.type === 'rag_search_result'), 'desktop initial RAG trace missing');

    const cancelRunId = 'agentic_run_cancel_smoke';
    await startHandler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: 'Wait until explicitly cancelled.',
      runId: cancelRunId,
      threadId: 'agentic-cancel-direct-smoke'
    });
    await waitFor(() => upstream.calls.length === beforeRagCalls + 3);
    const cancelled = await cancelHandler({}, { runId: cancelRunId, reason: 'renderer_canceled' });
    assert(cancelled.ok === true && cancelled.status === 'cancelled', 'coordinator cancellation result mismatch');
    const cancelStored = getWorkspaceAgenticRun(workspaceRoot, cancelRunId);
    assert(cancelStored?.status === 'cancelled', 'cancelled run not persisted');

    saveWorkspaceAgenticRun(workspaceRoot, {
      runId: 'agentic_stale_running',
      workspaceId: workspace.id,
      threadId: 'agentic-stale-smoke',
      model: 'agentic-smoke-model',
      status: 'running',
      prompt: 'stale',
      startedAt: new Date().toISOString()
    });
    const staleList = await listHandler({}, { workspaceId: workspace.id, limit: 100 });
    const stale = staleList.runs.find((run) => run.runId === 'agentic_stale_running');
    assert(stale?.status === 'failed' && stale.error === 'agentic_run_interrupted', 'stale run reconciliation missing');

    const approvalRunId = 'agentic_run_approval_smoke';
    const approvalSequenceStart = electronMock.sentRunEvents.length;
    const approvalCallsStart = upstream.calls.length;
    await startHandler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: 'APPROVAL_WRITE create approved.txt.',
      runId: approvalRunId,
      threadId: 'agentic-approval-direct-smoke',
      maxSteps: 5
    });
    const waitingApproval = await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, approvalRunId);
      return run?.status === 'waiting_approval' ? run : null;
    });
    assert(upstream.calls.length === approvalCallsStart + 2, 'approval pause should close each of its two upstream responses');
    const approvals = await listApprovalsHandler({}, { workspaceId: workspace.id });
    const approval = approvals.approvals.find((row) => row.runId === approvalRunId);
    assert(approval?.id, 'pending approval missing');
    const decision = await decideApprovalHandler({}, {
      approvalId: approval.id,
      approved: true,
      continue: false
    });
    assert(decision.ok === true && decision.approval?.status === 'approved', 'approval decision failed');
    const resumed = await resumeHandler({ sender: { send: () => {} } }, {
      approvalId: approval.id,
      runId: approvalRunId,
      threadId: 'agentic-approval-direct-smoke',
      model: 'agentic-smoke-model',
      stream: true,
      streamRequestId: 'legacy-approval-stream-id'
    });
    assert(resumed.accepted === true && resumed.status === 'running', 'resume must return accepted');
    const resumedTerminal = await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, approvalRunId);
      return run?.status === 'completed' ? run : null;
    });
    assert(resumedTerminal.model === 'agentic-smoke-model', 'resume must preserve model lock');
    assert(fs.readFileSync(path.join(workspaceRoot, 'approved.txt'), 'utf8') === 'approved content', 'approved write was not executed');
    assert(upstream.calls.length === approvalCallsStart + 3, 'approval resume should open one new upstream request');
    const approvalRunEvents = electronMock.sentRunEvents
      .slice(approvalSequenceStart)
      .filter((row) => row.payload?.runId === approvalRunId);
    const oldMaxSequence = Math.max(...waitingApproval.events.map((event) => Number(event.ipcSequence || 0)), 0);
    const resumedSequences = approvalRunEvents
      .map((row) => Number(row.payload?.sequence || 0))
      .filter((sequence) => sequence > oldMaxSequence);
    assert(resumedSequences.length > 0 && Math.min(...resumedSequences) === oldMaxSequence + 1, 'approval resume sequence must continue monotonically');
    assert(!electronMock.sentRunEvents.some((row) => row.channel === 'provider:chat-stream'), 'approval resume must not use provider stream');

    const legacyRunId = 'agentic_run_legacy_approval_smoke';
    const legacyCallsStart = upstream.calls.length;
    await startHandler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: 'LEGACY_APPROVAL_WRITE create legacy-approved.txt.',
      runId: legacyRunId,
      threadId: 'agentic-legacy-approval-smoke',
      maxSteps: 5
    });
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, legacyRunId)?.status === 'waiting_approval');
    const legacyApprovals = await listApprovalsHandler({}, { workspaceId: workspace.id });
    const legacyApproval = legacyApprovals.approvals.find((row) => row.runId === legacyRunId);
    assert(legacyApproval?.id, 'legacy continuation approval missing');
    const legacyDecision = await decideApprovalHandler({}, {
      approvalId: legacyApproval.id,
      approved: true,
      continue: true,
      runId: legacyRunId,
      threadId: 'agentic-legacy-approval-smoke',
      model: 'agentic-smoke-model',
      stream: true,
      streamRequestId: 'legacy-decide-stream-id'
    });
    assert(legacyDecision.ok === true, 'legacy approval decision failed');
    assert(legacyDecision.continuation?.accepted === true, 'legacy continuation must return accepted');
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, legacyRunId)?.status === 'completed');
    assert(fs.readFileSync(path.join(workspaceRoot, 'legacy-approved.txt'), 'utf8') === 'legacy approved content', 'legacy approved write was not executed');
    assert(upstream.calls.length === legacyCallsStart + 3, 'legacy approval continuation request count mismatch');
    const legacyResumeBody = upstream.calls.at(-1).body;
    const legacyToolText = legacyResumeBody.messages
      .filter((message) => message?.role === 'tool')
      .map((message) => String(message?.content || ''))
      .join('\n');
    assert(legacyToolText.includes('legacy-approved.txt') && legacyToolText.includes('"ok":true'), 'approved replay result missing from continuation request');

    const shutdownRunId = 'agentic_run_shutdown_smoke';
    await startHandler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: 'Wait until application shutdown.',
      runId: shutdownRunId,
      threadId: 'agentic-shutdown-direct-smoke'
    });
    await waitFor(() => upstream.calls.length === legacyCallsStart + 4);
    agenticConfig.rag = { enabled: false };
    await startHandler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id, model: 'agentic-smoke-model', prompt: 'DESKTOP_RAG_DISABLED: Explain supplied text.',
      runId: 'agentic_desktop_rag_disabled', threadId: 'agentic-desktop-rag-disabled', maxSteps: 3
    });
    const disabledRun = await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, 'agentic_desktop_rag_disabled');
      return run?.status === 'completed' ? run : null;
    });
    assert(disabledRun.finalText === 'desktop RAG disabled answer', 'disabled desktop run must complete');
    assert(!disabledRun.events.some((event) => event.type.startsWith('rag_search')), 'desktop initial RAG must not run when disabled');
    const shutdown = await lifecycle.beginShutdown();
    assert(shutdown.ok === true && shutdown.canceledRequests >= 1, 'shutdown must cancel active coordinator runs');
    const shutdownStored = getWorkspaceAgenticRun(workspaceRoot, shutdownRunId);
    assert(shutdownStored?.status === 'cancelled', 'shutdown cancellation not persisted');

    console.log(JSON.stringify({
      ok: true,
      upstreamCalls: upstream.calls.length,
      runEvents: electronMock.sentRunEvents.length
    }));
  } finally {
    electronMock.restore();
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

if (require.main === module) {
  void main().catch((error) => {
    console.error(`SMOKE FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
    process.exitCode = 1;
  });
}

module.exports = { installElectronMock, startControlledUpstream, waitFor };
