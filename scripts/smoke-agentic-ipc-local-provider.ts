/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { once } = require('node:events');
const { Agent, getGlobalDispatcher, setGlobalDispatcher } = require('undici');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(req): Promise<any> {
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

async function startDelayedProvider() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push({
      method: req.method,
      url: req.url,
      auth: req.headers.authorization || '',
      body
    });
    if (body.stream === true) {
      const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => String(msg.content || '')).join('\n') : '';
      if (messageText.includes('Terminate the IPC stream')) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.write(`data: ${JSON.stringify({
          choices: [{ index: 0, delta: { content: 'partial before terminated stream' }, finish_reason: null }]
        })}\n\n`);
        res.destroy(new Error('terminated'));
        return;
      }
      if (messageText.includes('Pause beyond global body timeout')) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.write(`data: ${JSON.stringify({
          choices: [{ index: 0, delta: { content: 'before ' }, finish_reason: null }]
        })}\n\n`);
        await new Promise((resolve) => setTimeout(resolve, 2200));
        res.write(`data: ${JSON.stringify({
          choices: [{ index: 0, delta: { content: 'after' }, finish_reason: 'stop' }]
        })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      res.write(`data: ${JSON.stringify({
        choices: [{ index: 0, delta: { agentic_event: { type: 'section_delta', step: 1, text: 'stream section draft' } }, finish_reason: null }],
        agentic_event: { type: 'section_delta', step: 1, text: 'stream section draft' }
      })}\n\n`);
      res.write(`data: ${JSON.stringify({
        choices: [{ index: 0, delta: { content: 'stream final answer' }, finish_reason: null }]
      })}\n\n`);
      res.write(`data: ${JSON.stringify({
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
      })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id: `chatcmpl-agentic-ipc-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'smoke-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'ipc delayed provider ok' },
            finish_reason: 'stop'
          }
        ]
      }));
    }, 150);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, calls, port: server.address().port };
}

function installElectronMock() {
  const handlers = new Map();
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        BrowserWindow: {
          fromWebContents: () => null
        },
        dialog: {
          showOpenDialog: async () => ({ canceled: true, filePaths: [] })
        },
        ipcMain: {
          handle: (channel, handler) => handlers.set(channel, handler)
        }
      };
    }
    return originalLoad.apply(this, [request, parent, isMain]);
  };
  return {
    handlers,
    restore: () => {
      Module._load = originalLoad;
    }
  };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-ipc-local-provider-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const electronMock = installElectronMock();
  let provider: any = null;
  try {
    const { registerIpc } = require('../src/ipc');
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
    const { requestApproval } = require('../src/agentic/approvalStore');
    const { getWorkspaceAgenticRun, saveWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    provider = await startDelayedProvider();
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    createAgenticSessionStore(dataRoot).appendRun({
      runId: 'agentic_run_prior_smoke',
      sessionId: 'agentic_session_prior_smoke',
      workspaceId: workspace.id,
      threadId: 'agentic-ipc-local-provider-smoke',
      model: 'smoke-model',
      status: 'completed',
      messages: [{ role: 'user', content: 'Analyze the current project first.' }],
      finalText: 'Prior analysis found the project has an Electron renderer and IPC layer.',
      createdAt: Date.now() - 2000,
      completedAt: Date.now() - 1000
    });
    registerIpc({
      runtimeState: {
        appliedConfig: {
          provider: {
            listenHost: '127.0.0.1',
            port: provider.port,
            upstreamTimeoutMs: 1000
          },
          upstream: {
            model: 'smoke-model'
          },
          apiPaths: {},
          rag: {},
          wiki: {},
          agentic: {}
        },
        upstreamProfileId: 'default',
        upstreamToken: '',
        upstreamTokenConfigured: false,
        upstreamTokenFromSecret: false
      },
      providerKey: 'provider-smoke-key',
      dataRoot,
      logFile: path.join(dataRoot, 'logs', 'smoke.log'),
      historyStore: {
        getStoreMode: () => 'memory',
        getStorePath: () => '',
        appendMessage: () => {},
        appendTurn: () => {}
      }
    });

    const handler = electronMock.handlers.get('agentic:start-run');
    assert(typeof handler === 'function', 'agentic:start-run handler missing');
    const requestedRunId = 'agentic_run_client_smoke';
    const sentStreamEvents = [];
    const out = await handler({
      sender: {
        send: (channel, payload) => sentStreamEvents.push({ channel, payload })
      }
    }, {
      workspaceId: workspace.id,
      model: 'agentic-smoke-model',
      prompt: '/plan Run the IPC delayed provider smoke.',
      runId: requestedRunId,
      stream: true,
      streamRequestId: 'agentic-stream-smoke',
      threadId: 'agentic-ipc-local-provider-smoke'
    });

    assert(out.ok === true, 'agentic IPC run should complete');
    assert(out.runId === requestedRunId, 'agentic IPC should preserve renderer run id');
    assert(out.status === 'completed', `agentic IPC status ${out.status}`);
    assert(out.finalText === 'stream final answer', 'final text mismatch');
    assert(provider.calls.length === 1, `expected one provider call, got ${provider.calls.length}`);
    assert(provider.calls[0].auth === 'Bearer provider-smoke-key', 'provider auth header mismatch');
    assert(provider.calls[0].body?.model === 'agentic-smoke-model', 'selected Agentic model not forwarded');
    assert(provider.calls[0].body?.stream === true, 'agentic IPC should request provider stream');
    const providerMessages = provider.calls[0].body?.messages || [];
    assert(providerMessages.length === 3, `expected continued conversation messages, got ${providerMessages.length}`);
    assert(providerMessages[0]?.role === 'user' && providerMessages[0]?.content === 'Analyze the current project first.', 'prior user message not forwarded');
    assert(providerMessages[1]?.role === 'assistant' && providerMessages[1]?.content === 'Prior analysis found the project has an Electron renderer and IPC layer.', 'prior assistant final answer not forwarded');
    assert(providerMessages[2]?.role === 'user' && providerMessages[2]?.content === 'Run the IPC delayed provider smoke.', 'current user prompt not appended last');
    assert(provider.calls[0].body?.metadata?.agentic?.workspace_id === workspace.id, 'workspace id not forwarded');
    assert(provider.calls[0].body?.metadata?.agentic?.command?.command === 'plan', 'slash command metadata not forwarded');
    assert(Array.isArray(provider.calls[0].body?.metadata?.agentic?.skill_names) && provider.calls[0].body.metadata.agentic.skill_names.includes('writing-plans'), 'slash command skill names not forwarded');
    assert(provider.calls[0].body?.metadata?.client_request_id === requestedRunId, 'client request id not forwarded');
    assert(out.agenticCommand?.command === 'plan', 'agentic IPC result should include command metadata');
    const storedRun = getWorkspaceAgenticRun(workspaceRoot, requestedRunId);
    assert(storedRun?.prompt === 'Run the IPC delayed provider smoke.', 'workspace history should store slash-stripped prompt');
    assert(storedRun?.rawPrompt === '/plan Run the IPC delayed provider smoke.', 'workspace history should store raw slash prompt');
    assert(storedRun?.model === 'agentic-smoke-model', 'workspace history should store selected Agentic model');
    assert(storedRun?.agenticCommand?.command === 'plan', 'workspace history should store command metadata');
    assert(sentStreamEvents.some((event) => event.channel === 'provider:chat-stream' && event.payload?.agentic?.type === 'section_delta'), 'agentic stream event not forwarded');
    assert(sentStreamEvents.some((event) => event.payload?.delta === 'stream final answer'), 'agentic stream delta not forwarded');
    assert(sentStreamEvents.some((event) => event.payload?.done === true), 'agentic stream done not forwarded');

    let modelMismatchError = '';
    try {
      await handler({ sender: { send: () => {} } }, {
        workspaceId: workspace.id,
        model: 'other-agentic-model',
        prompt: 'Attempt to switch the locked Agentic model.',
        runId: 'agentic_run_model_mismatch_smoke',
        stream: false,
        threadId: 'agentic-ipc-local-provider-smoke'
      });
    } catch (err: any) {
      modelMismatchError = String(err?.message || err);
    }
    assert(modelMismatchError === 'agentic_thread_model_mismatch', `unexpected model mismatch error: ${modelMismatchError}`);
    assert(provider.calls.length === 1, 'model mismatch must not call provider');

    const concurrentRunPromise = handler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-concurrent-model',
      prompt: 'Start a delayed first run.',
      runId: 'agentic_run_concurrent_first_smoke',
      stream: false,
      threadId: 'agentic-ipc-concurrent-first-smoke'
    });
    const listRunsHandler = electronMock.handlers.get('agentic:list-runs');
    assert(typeof listRunsHandler === 'function', 'agentic:list-runs handler missing');
    const activeReservationList = await listRunsHandler({}, {
      workspaceId: workspace.id,
      threadId: 'agentic-ipc-concurrent-first-smoke',
      threadScoped: true,
      limit: 10
    });
    assert(activeReservationList.runs?.[0]?.status === 'running', 'active first-run reservation must remain running');
    const callsBeforeDuplicateRun = provider.calls.length;
    let duplicateActiveRunError = '';
    try {
      await handler({ sender: { send: () => {} } }, {
        workspaceId: workspace.id,
        model: 'agentic-concurrent-model',
        prompt: 'Reuse the active run id.',
        runId: 'agentic_run_concurrent_first_smoke',
        stream: false,
        threadId: 'agentic-ipc-concurrent-first-smoke'
      });
    } catch (err: any) {
      duplicateActiveRunError = String(err?.message || err);
    }
    assert(duplicateActiveRunError === 'agentic_run_already_active', `unexpected duplicate active run error: ${duplicateActiveRunError}`);
    assert(provider.calls.length === callsBeforeDuplicateRun, 'duplicate active run id must not call provider');
    let concurrentMismatchError = '';
    try {
      await handler({ sender: { send: () => {} } }, {
        workspaceId: workspace.id,
        model: 'agentic-concurrent-other-model',
        prompt: 'Race the first run with another model.',
        runId: 'agentic_run_concurrent_mismatch_smoke',
        stream: false,
        threadId: 'agentic-ipc-concurrent-first-smoke'
      });
    } catch (err: any) {
      concurrentMismatchError = String(err?.message || err);
    }
    const concurrentRun = await concurrentRunPromise;
    assert(concurrentRun.ok === true, 'concurrent first run should complete');
    assert(concurrentMismatchError === 'agentic_thread_model_mismatch', `unexpected concurrent model mismatch error: ${concurrentMismatchError}`);
    assert(provider.calls.length === 2, 'concurrent model mismatch must not call provider');

    saveWorkspaceAgenticRun(workspaceRoot, {
      runId: 'agentic_run_orphaned_reservation_smoke',
      workspaceId: workspace.id,
      threadId: 'agentic-ipc-orphaned-reservation-smoke',
      model: 'agentic-orphaned-model',
      status: 'running',
      prompt: 'Interrupted before provider completion.',
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      completedAt: new Date(Date.now() - 60_000).toISOString()
    });
    const reconciledList = await listRunsHandler({}, {
      workspaceId: workspace.id,
      threadId: 'agentic-ipc-orphaned-reservation-smoke',
      threadScoped: true,
      limit: 10
    });
    assert(reconciledList.runs?.[0]?.status === 'failed', 'orphaned running reservation should reconcile to failed');
    assert(reconciledList.runs?.[0]?.error === 'agentic_run_interrupted', 'orphaned reservation should expose interruption error');
    assert(reconciledList.runs?.[0]?.model === 'agentic-orphaned-model', 'orphan reconciliation must preserve the thread model');

    const approval = requestApproval(dataRoot, {
      workspaceId: workspace.id,
      sessionId: 'agentic_session_approval_smoke',
      runId: requestedRunId,
      operation: 'write_file',
      request: {
        replay: {
          operation: 'write_file',
          input: {
            path: 'approved.txt',
            content: 'approved content'
          }
        }
      }
    });
    const approvalHandler = electronMock.handlers.get('agentic:decide-approval');
    assert(typeof approvalHandler === 'function', 'agentic:decide-approval handler missing');
    const approvalStreamEvents = [];
    const approved = await approvalHandler({
      sender: {
        send: (channel, payload) => approvalStreamEvents.push({ channel, payload })
      }
    }, {
      approvalId: approval.id,
      approved: true,
      continue: false
    });

    assert(approved.ok === true, 'approval decision should complete');
    const resumeHandler = electronMock.handlers.get('agentic:resume-run');
    assert(typeof resumeHandler === 'function', 'agentic:resume-run handler missing');
    let approvalThreadMismatchError = '';
    try {
      await resumeHandler({ sender: { send: () => {} } }, {
        approvalId: approval.id,
        runId: requestedRunId,
        stream: false,
        threadId: 'agentic-ipc-wrong-approval-thread-smoke'
      });
    } catch (err: any) {
      approvalThreadMismatchError = String(err?.message || err);
    }
    assert(approvalThreadMismatchError === 'agentic_approval_thread_mismatch', `unexpected approval thread mismatch error: ${approvalThreadMismatchError}`);
    assert(provider.calls.length === 2, 'approval thread mismatch must not call provider');
    const resumed = await resumeHandler({
      sender: {
        send: (channel, payload) => approvalStreamEvents.push({ channel, payload })
      }
    }, {
      approvalId: approval.id,
      runId: requestedRunId,
      stream: true,
      streamRequestId: 'agentic-approval-stream-smoke',
      threadId: 'agentic-ipc-local-provider-smoke'
    });
    assert(resumed.ok === true, 'approved operation should resume run');
    assert(resumed.finalText === 'stream final answer', 'approval continuation final text mismatch');
    assert(provider.calls.length === 3, `expected approval continuation provider call, got ${provider.calls.length}`);
    assert(provider.calls[2].body?.model === 'agentic-smoke-model', 'approval continuation should preserve Agentic thread model');
    assert(provider.calls[2].body?.stream === true, 'approval continuation should request provider stream');
    assert(provider.calls[2].body?.metadata?.agentic?.workspace_id === workspace.id, 'approval continuation workspace id not forwarded');
    assert(provider.calls[2].body?.metadata?.thread_id === 'agentic-ipc-local-provider-smoke', 'approval continuation thread id not forwarded');
    assert(fs.readFileSync(path.join(workspaceRoot, 'approved.txt'), 'utf8') === 'approved content', 'approved replay did not execute write_file');
    assert(approvalStreamEvents.some((event) => event.channel === 'provider:chat-stream' && event.payload?.streamRequestId === 'agentic-approval-stream-smoke' && event.payload?.delta === 'stream final answer'), 'approval continuation stream delta not forwarded');
    assert(approvalStreamEvents.some((event) => event.payload?.streamRequestId === 'agentic-approval-stream-smoke' && event.payload?.done === true), 'approval continuation stream done not forwarded');

    const failingApproval = requestApproval(dataRoot, {
      workspaceId: workspace.id,
      sessionId: 'agentic_session_approval_failure_smoke',
      operation: 'terminal',
      request: {
        replay: {
          operation: 'terminal',
          input: {
            command: 'node -e "process.exit(7)"',
            workdir: '.',
            timeoutMs: 5000
          }
        }
      }
    });
    const failedExecutionContinuation = await approvalHandler({
      sender: {
        send: () => {}
      }
    }, {
      approvalId: failingApproval.id,
      approved: true,
      continue: true,
      stream: false,
      threadId: 'agentic-ipc-local-provider-smoke'
    });
    assert(failedExecutionContinuation.ok === true, 'failed approved execution should still complete approval decision');
    assert(failedExecutionContinuation.approval?.decision?.execution?.ok === false, 'terminal replay should capture failed execution');
    assert(failedExecutionContinuation.continuation?.ok === true, 'failed approved execution should still start continuation');
    assert(provider.calls.length === 4, `expected failed execution continuation provider call, got ${provider.calls.length}`);
    assert(provider.calls[3].body?.stream === false, 'non-stream approval continuation should preserve stream=false');
    assert(provider.calls[3].body?.model === 'agentic-smoke-model', 'legacy approval continuation should use the persisted thread model');
    const failedExecutionReplay = provider.calls[3].body?.metadata?.approval_resume?.replay_result;
    assert(failedExecutionReplay?.ok === false, 'failed execution result should be forwarded to continuation metadata');

    const terminatedStreamEvents = [];
    const terminated = await handler({
      sender: {
        send: (channel, payload) => terminatedStreamEvents.push({ channel, payload })
      }
    }, {
      workspaceId: workspace.id,
      model: 'agentic-failure-model',
      prompt: 'Terminate the IPC stream.',
      runId: 'agentic_run_terminated_stream_smoke',
      stream: true,
      streamRequestId: 'agentic-terminated-stream-smoke',
      threadId: 'agentic-ipc-local-provider-failure-smoke'
    });
    assert(terminated.ok === false, 'terminated stream should return a failed run instead of throwing');
    assert(terminated.status === 'failed', `terminated stream status ${terminated.status}`);
    assert(String(terminated.error || '').trim(), 'terminated stream should include an error message');
    assert(terminatedStreamEvents.some((event) => event.payload?.streamRequestId === 'agentic-terminated-stream-smoke' && event.payload?.error), 'terminated stream should notify renderer with stream error');
    assert(terminatedStreamEvents.some((event) => event.payload?.streamRequestId === 'agentic-terminated-stream-smoke' && event.payload?.done === true), 'terminated stream should notify renderer with done');
    const storedFailedRun = getWorkspaceAgenticRun(workspaceRoot, 'agentic_run_terminated_stream_smoke');
    assert(storedFailedRun?.model === 'agentic-failure-model', 'failed first run should retain the Agentic thread model');

    const cancelRunId = 'agentic_run_cancelled_model_smoke';
    const cancelRunPromise = handler({ sender: { send: () => {} } }, {
      workspaceId: workspace.id,
      model: 'agentic-cancel-model',
      prompt: 'Cancel this delayed Agentic run.',
      runId: cancelRunId,
      stream: false,
      threadId: 'agentic-ipc-cancel-model-smoke'
    });
    const cancelHandler = electronMock.handlers.get('agentic:cancel-run');
    assert(typeof cancelHandler === 'function', 'agentic:cancel-run handler missing');
    const cancelDecision = await cancelHandler({}, {
      runId: cancelRunId,
      reason: 'smoke_cancel'
    });
    const canceledRun = await cancelRunPromise;
    assert(cancelDecision.ok === true, 'active Agentic run cancellation should be accepted');
    assert(canceledRun.status === 'cancelled', `cancelled Agentic run status ${canceledRun.status}`);
    const storedCanceledRun = getWorkspaceAgenticRun(workspaceRoot, cancelRunId);
    assert(storedCanceledRun?.model === 'agentic-cancel-model', 'cancelled first run should retain the Agentic thread model');

    const originalDispatcher = getGlobalDispatcher();
    const shortBodyDispatcher = new Agent({ bodyTimeout: 1000, headersTimeout: 5000 });
    setGlobalDispatcher(shortBodyDispatcher);
    let delayedBodyRun;
    try {
      delayedBodyRun = await handler({ sender: { send: () => {} } }, {
        workspaceId: workspace.id,
        model: 'agentic-body-timeout-model',
        prompt: 'Pause beyond global body timeout.',
        runId: 'agentic_run_body_timeout_guard_smoke',
        stream: true,
        streamRequestId: 'agentic-body-timeout-guard-smoke',
        threadId: 'agentic-ipc-body-timeout-guard-smoke'
      });
    } finally {
      setGlobalDispatcher(originalDispatcher);
      await shortBodyDispatcher.close();
    }
    assert(delayedBodyRun?.ok === true, 'Agentic IPC stream should use the app-managed timeout instead of global Undici body timeout');
    assert(delayedBodyRun?.finalText === 'before after', `Agentic IPC delayed stream text mismatch: ${delayedBodyRun?.finalText}`);

    console.log(JSON.stringify({ ok: true, calls: provider.calls.length, runId: out.runId, streamEvents: sentStreamEvents.length, approvalStreamEvents: approvalStreamEvents.length }));
  } finally {
    electronMock.restore();
    if (provider?.server) {
      provider.server.close();
      await once(provider.server, 'close');
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
