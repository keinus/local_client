const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { loadRendererModule } = require('./renderer-module-runtime');
const { installElectronMock, startControlledUpstream, waitFor } = require('./smoke-agentic-ipc-local-provider');

async function main() {
  const root = path.resolve(__dirname, '..', '..');
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-approval-continuation-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot);
  const electronMock = installElectronMock();
  const upstream = await startControlledUpstream({ holdApprovalFinal: true });
  let lifecycle;
  try {
    const { registerIpc } = require('../src/ipc');
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    const { getApproval } = require('../src/agentic/approvalStore');
    const { approvalNeedsContinuation } = require('../src/agentic/approvalContinuation');
    assert.equal(approvalNeedsContinuation({
      runId: 'legacy-run', status: 'waiting_approval', events: [
        { type: 'approval_resume_projected', output: { toolCallId: 'reused-call-id' } },
        { type: 'tool_result', output: { approvalId: 'new-approval', approval_required: true } }
      ]
    }, { id: 'new-approval', runId: 'legacy-run', status: 'approved', toolCallId: 'reused-call-id' }), true,
    'an earlier projection with a reused tool-call id must not hide a later approval');
    require('../src/wikiStore').initWiki(dataRoot);
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    lifecycle = registerIpc({
      runtimeState: {
        appliedConfig: {
          provider: { listenHost: '127.0.0.1', port: 1, upstreamTimeoutMs: 20000 },
          upstream: { baseUrl: `http://127.0.0.1:${upstream.port}/v1/chat/completions`, model: 'agentic-smoke-model' },
          apiPaths: {}, rag: {}, wiki: {}, agentic: {}
        },
        upstreamProfileId: 'default', upstreamToken: '', upstreamTokenConfigured: false, upstreamTokenFromSecret: false
      },
      providerKey: 'unused-smoke-key', dataRoot,
      logFile: path.join(dataRoot, 'logs', 'smoke.log'),
      historyStore: { getStoreMode: () => 'memory', getStorePath: () => '', appendMessage: () => {}, appendTurn: () => {} }
    });
    const invoke = (channel, payload) => electronMock.handlers.get(channel)({}, payload);
    const load = (relative) => loadRendererModule(root, relative);
    const sharedEvents = load('renderer/shared/agentic-events.ts');
    const state: any = {
      agenticWorkspaceId: workspace.id, agenticWorkspaceRootLabel: workspaceRoot,
      agenticModel: 'agentic-smoke-model', agenticCanceling: false,
      agenticRuns: [], agenticRunEvents: [], agenticRunLastSequenceById: {},
      agenticApprovals: [], agenticApprovalsLoaded: false, agenticApprovalsRefreshing: false,
      agenticApprovalBusyIds: [], agenticFinalizedApprovalIds: []
    };
    const active = () => state.agenticRuns.find((row) => row.runId === state.agenticRunId);
    const noop = () => {};
    const methods = new Proxy({}, { get: () => noop });
    const transcript = load('renderer/features/agentic/transcript.ts').createAgenticTranscript({
      state, activeAgenticRun: active, ...sharedEvents, esc: String, escAttr: String,
      formatBytesCompact: String, formatNumber: String,
      appendAgenticReasoningChunk: (a, b) => String(a || '') + String(b || ''), clipConversationText: String
    });
    const workspaceView = { activeAgenticRun: active, selectedAgenticRun: active, agenticThreadModel: () => state.agenticModel };
    const runWorkspaceView = load('renderer/features/agentic/run-workspace-view.ts').createAgenticRunWorkspaceView({
      state, transcript, esc: String, escAttr: String, formatNumber: String
    });
    const view = load('renderer/features/agentic/view.ts').createAgenticView({
      state, transcript, transcriptView: methods, git: methods, workspace: workspaceView, runWorkspaceView,
      historyView: methods, modelService: methods, esc: String, escAttr: String, formatNumber: String
    });
    let failNextResume = false;
    let decisionCalls = 0;
    let resumeCalls = 0;
    const controller = load('renderer/features/agentic/run-controller.ts').createAgenticRunController({
      state, transcript, transcriptView: methods, workspace: workspaceView,
      git: { refreshAgenticGit: async () => {} }, view: methods,
      modelService: methods, attachments: {}, events: sharedEvents, storage: methods,
      getAppApi: () => ({
        listAgenticApprovals: (p) => invoke('agentic:list-approvals', p),
        decideAgenticApproval: (p) => { decisionCalls += 1; return invoke('agentic:decide-approval', p); },
        resumeAgenticRun: (p) => {
          resumeCalls += 1;
          const payload = failNextResume ? { ...p, model: 'mismatched-model' } : p;
          failNextResume = false;
          return invoke('agentic:resume-run', payload);
        },
        cancelAgenticRun: (p) => invoke('agentic:cancel-run', p)
      }),
      showNotice: noop, appendAgenticReasoningChunk: (a, b) => String(a || '') + String(b || '')
    });
    const originalSend = electronMock.webContents.send.bind(electronMock.webContents);
    electronMock.webContents.send = (channel, payload) => {
      originalSend(channel, payload);
      if (channel === 'agentic:run-event') controller.handleRunEvent(payload);
    };
    const panel = () => view.renderOutputApprovalPanel(active(), state.agenticApprovals);
    const stored = () => getWorkspaceAgenticRun(workspaceRoot, state.agenticRunId);
    async function startApprovalRun(runId) {
      const callsBefore = upstream.calls.length;
      state.agenticRunId = runId;
      state.agenticSelectedRunId = runId;
      state.agenticThreadId = `${runId}-thread`;
      state.agenticRunning = true;
      state.agenticRuns = [{ runId, threadId: state.agenticThreadId, model: state.agenticModel, status: 'running', agenticEvents: [] }];
      await invoke('agentic:start-run', {
        workspaceId: workspace.id, runId, threadId: state.agenticThreadId,
        model: state.agenticModel, prompt: 'APPROVAL_WRITE create approved.txt.', maxSteps: 5
      });
      await waitFor(() => upstream.calls.length === callsBefore + 2);
      await controller.refreshApprovals();
      const approval = state.agenticApprovals.find((row) => row.runId === runId);
      assert(approval, 'live approval should precede the original terminal event');
      assert.match(panel(), /data-agentic-decision="approve"/);
      return approval;
    }

    const liveApproval = await startApprovalRun('live-approval');
    const deciding = controller.decideApproval(liveApproval.id, true, state.agenticRunId);
    await waitFor(() => getApproval(dataRoot, liveApproval.id)?.status === 'approved' && resumeCalls === 1);
    assert.equal((await invoke('agentic:get-run', { runId: state.agenticRunId })).run.status, 'running');
    assert.equal(state.agenticRunning, true, 'continuation wait must keep cancellation available');
    const duplicate = invoke('agentic:resume-run', { approvalId: liveApproval.id, runId: state.agenticRunId });
    const approvedPath = path.join(workspaceRoot, 'approved.txt');
    fs.appendFileSync(approvedPath, '\nno second replay');
    upstream.releaseNext();
    await deciding;
    assert.equal((await duplicate).accepted, true);
    await waitFor(() => stored()?.status === 'completed');
    await controller.refreshApprovals();
    assert.equal(upstream.calls.length, 3, 'concurrent resume requests must start only one continuation');
    assert.equal(state.agenticRunEvents.filter((event) => event.type === 'approval_error').length, 0);
    assert.equal(transcript.agenticInputBlocked(active()), false);
    assert.equal(panel(), '');
    assert.equal(fs.readFileSync(approvedPath, 'utf8'), 'approved content\nno second replay');
    assert(stored().resumedApprovalIds.includes(liveApproval.id), 'continuation identity must survive history reload');
    const repeated = await invoke('agentic:resume-run', { approvalId: liveApproval.id, runId: state.agenticRunId });
    assert.equal(repeated.alreadyResumed, true);
    assert.equal(upstream.calls.length, 3, 'a completed approval must not rewind session history on repeat resume');

    const retryApproval = await startApprovalRun('retry-approval');
    upstream.releaseNext();
    await waitFor(() => stored()?.status === 'waiting_approval');
    failNextResume = true;
    await controller.decideApproval(retryApproval.id, true, state.agenticRunId);
    assert.equal(active().status, 'failed');
    assert.match(active().error, /agentic_thread_model_mismatch/);
    assert.equal(transcript.agenticInputBlocked(active()), false);
    assert.match(panel(), /data-agentic-decision="resume"/);
    assert.doesNotMatch(panel(), /data-agentic-decision="approve"/);
    assert.equal(state.agenticApprovalBusyIds.length, 0);
    // Simulate reload: recover using only persisted history and the approvals API.
    state.agenticRuns = [stored()];
    state.agenticApprovals = [];
    state.agenticFinalizedApprovalIds = [];
    await controller.refreshApprovals();
    assert(state.agenticApprovals.some((row) => row.id === retryApproval.id && row.resumeRequired));
    assert.match(panel(), /계속하기/);
    assert.equal(transcript.agenticInputBlocked(active()), false);
    fs.appendFileSync(approvedPath, '\nretry without replay');
    const decisionsBeforeRetry = decisionCalls;
    controller.handleApprovalClick({
      getAttribute: (name) => ({
        'data-agentic-approval': retryApproval.id,
        'data-agentic-approval-run-id': state.agenticRunId,
        'data-agentic-decision': 'resume'
      })[name]
    });
    await waitFor(() => stored()?.status === 'completed' && state.agenticApprovalBusyIds.length === 0);
    assert.equal(decisionCalls, decisionsBeforeRetry, 'continue button must skip approval replay');
    assert.equal(fs.readFileSync(approvedPath, 'utf8'), 'approved content\nretry without replay');
    await controller.refreshApprovals();
    assert.equal(panel(), '');

    const cancelApproval = await startApprovalRun('cancel-approval');
    const resumesBeforeCancel = resumeCalls;
    const cancelDecision = controller.decideApproval(cancelApproval.id, true, state.agenticRunId);
    await waitFor(() => resumeCalls > resumesBeforeCancel);
    await controller.cancelRun();
    await cancelDecision;
    assert.equal(stored().status, 'cancelled', 'cancel during handoff must not start a new run');
    assert.equal((await invoke('agentic:get-run', { runId: state.agenticRunId, workspaceId: workspace.id })).run.status, 'cancelled');
    assert.equal(transcript.agenticInputBlocked(active()), false);

    state.agenticRunning = false;
    state.agenticApprovalsLoaded = true;
    state.agenticApprovalsRefreshing = false;
    state.agenticApprovals = [];
    active().status = 'waiting_approval';
    assert.equal(transcript.agenticInputBlocked(active()), false, 'orphaned approval state must allow a new task');
    assert.match(panel(), /대기 중인 승인이 없습니다/);
    console.log(JSON.stringify({ ok: true, liveApproval: true, concurrentResume: true, retryAfterReload: true, cancelDuringHandoff: true, noDuplicateReplay: true }));
  } finally {
    await lifecycle?.beginShutdown();
    electronMock.restore();
    upstream.server.closeAllConnections?.();
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

main().catch((error) => {
  console.error(`SMOKE FAIL: ${error.stack || error.message || error}`);
  process.exitCode = 1;
});
