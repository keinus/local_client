const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { startCodexResponseServer, replyCodexText, replyCodexCall } = require('./fixtures/codex-responses');

async function waitFor(predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_for_timeout');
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

function registerLocalAgenticIpc(dataRoot, baseUrl, { model = 'oss-test', sshConnectionController = undefined } = {}) {
  const { registerIpc } = require('../src/ipc');
  return registerIpc({ dataRoot, logFile: path.join(dataRoot, 'test.log'),
    runtimeState: { appliedConfig: { upstream: { baseUrl, model }, apiPaths: {},
      rag: { enabledDefault: false }, wiki: {}, agentic: { rag: { enabled: false } } }, upstreamToken: '' },
    historyStore: { getStoreMode: () => 'memory', getStorePath: () => '', appendMessage: () => {}, appendTurn: () => {} },
    sshConnectionController });
}

async function verifyConcurrentModels(invoke, upstream, workspaceId, sentRunEvents, otherWorkspace) {
  const first = { workspaceId, threadId: 'multi-a', runId: 'ipc-multi-a', model: 'oss-model-a', prompt: 'FIRST_MODEL_REQUEST' };
  const second = { workspaceId, threadId: 'multi-b', runId: 'ipc-multi-b', model: 'oss-model-b', prompt: 'SECOND_MODEL_REQUEST' };
  const waitForRequest = (run) => waitFor(() => upstream.requests.find(row => JSON.stringify(row.body.input).includes(run.prompt)), 20000);
  const waitForTerminal = (run) => waitFor(() => sentRunEvents.find(({ channel, payload }) =>
    channel === 'agentic:run-event' && payload.runId === run.runId && payload.event.type === 'run_terminal')?.payload, 20000);

  await invoke('save-draft', { ...first, text: first.prompt, token: 'revision-a' });
  assert.equal((await invoke('start-run', { ...first, draftToken: 'revision-a' })).accepted, true);
  assert(sentRunEvents.some(({ channel, payload }) => channel === 'agentic:draft-accepted' && payload.workspaceId === workspaceId
    && payload.threadId === first.threadId && payload.draftToken === 'revision-a'), 'acceptance must notify the renderer that restored the draft');
  const firstRequest = await waitForRequest(first);
  assert.equal((await invoke('start-run', second)).accepted, true);
  const secondRequest = await waitForRequest(second);
  assert.equal(firstRequest.closed, false, 'A must stay connected while B reaches the same provider');
  assert.equal(secondRequest.closed, false);
  assert.equal(firstRequest.url, secondRequest.url);
  assert.equal(firstRequest.body.model, first.model);
  assert.equal(secondRequest.body.model, second.model);
  assert(!JSON.stringify(secondRequest.body.input).includes(first.prompt), 'B must start with its own conversation history');
  for (const run of [first, second]) {
    const { runs } = await invoke('list-runs', { workspaceId, threadId: run.threadId, threadScoped: true });
    assert.deepEqual(runs.map(row => [row.runId, row.model, row.status]), [[run.runId, run.model, 'running']]);
  }
  const page = await invoke('list-runs', { workspaceId, limit: 1 });
  const sidebar = await invoke('list-runs', { workspaceId, limit: 1, summaries: true });
  const live = [...sidebar.runs, ...(sidebar.additionalActiveRuns || [])];
  assert.deepEqual(live.map(row => row.runId).sort(), [first.runId, second.runId]);
  assert(live.every(row => !row.summaryOnly && row.status === 'running'));
  assert.equal(page.runs.length, 1);
  const allActive = [...page.runs, ...(page.additionalActiveRuns || [])].filter(row => row.status === 'running');
  assert.deepEqual(allActive.map(row => row.runId).sort(), [first.runId, second.runId],
    'reopening a project must discover every active run even with a single history row per page');

  const other = { ...first, workspaceId: otherWorkspace.id, runId: 'ipc-other-root', prompt: 'OTHER_PROJECT_REQUEST' };
  assert.equal((await invoke('start-run', other)).accepted, true);
  const otherRequest = await waitForRequest(other);
  assert(!JSON.stringify(otherRequest.body.input).includes(first.prompt));
  const otherIndex = await invoke('list-runs', { workspaceId: other.workspaceId, historyIndex: true });
  assert.deepEqual(otherIndex.runs.map(row => row.runId), [other.runId]);

  assert.equal((await invoke('cancel-run', first)).ok, true);
  const cancelled = await waitForTerminal(first);
  assert.equal(cancelled.workspaceId, workspaceId);
  assert.equal(cancelled.threadId, first.threadId);
  await waitFor(() => firstRequest.closed, 8000);
  assert.equal((await invoke('get-run', first)).run.status, 'cancelled');
  assert.equal(otherRequest.closed, false, 'the same thread id in another project must stay connected');
  replyCodexText(otherRequest.res, 'OTHER_PROJECT_RESULT');
  assert.equal((await waitForTerminal(other)).workspaceId, other.workspaceId);
  assert.equal((await invoke('get-run', other)).run.finalText, 'OTHER_PROJECT_RESULT');
  assert(!(await invoke('list-runs', { workspaceId, historyIndex: true })).runs.some(row => row.runId === other.runId));
  assert.equal((await invoke('get-run', second)).run.status, 'running');
  assert.equal(secondRequest.closed, false, 'stopping A must leave the B response stream open');
  replyCodexText(secondRequest.res, 'SECOND_MODEL_RESULT');
  const completed = await waitForTerminal(second);
  assert.equal(completed.workspaceId, workspaceId);
  assert.equal(completed.threadId, second.threadId);
  const { run } = await invoke('get-run', second);
  assert.equal(run.status, 'completed', run.error);
  assert.equal(run.finalText, 'SECOND_MODEL_RESULT');
}


async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-ipc-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot);
  const electronMock = installElectronMock();
  let mode = 'hold';
  let goalResponses = 0;
  let questionResponses = 0;
  const upstream = await startCodexResponseServer(({ res }) => {
    if (mode === 'goal') {
      if (++goalResponses === 2) replyCodexCall(res, 'update_goal', { status: 'complete' }, 'goal-complete');
      else replyCodexText(res, goalResponses === 1 ? 'Continue the active goal.' : 'IPC_GOAL_DONE');
    } else if (mode === 'plan-question') {
      if (++questionResponses === 1) replyCodexCall(res, 'request_user_input', { questions: [{
        id: 'method', header: 'Method', question: 'Which method should be in the plan?',
        isOther: true, isSecret: false, options: [{ label: 'First', description: 'First method' }, { label: 'Second', description: 'Second method' }]
      }] }, 'plan-question');
      else replyCodexText(res, '<proposed_plan>\n# Native plan\n\n- Use the chosen method.\n</proposed_plan>');
    } else if (mode === 'review') {
      replyCodexText(res, JSON.stringify({ findings: [], overall_correctness: 'patch is correct',
        overall_explanation: 'IPC_REVIEW_DONE', overall_confidence_score: 0.92 }));
    } else if (mode === 'answer') replyCodexText(res);
    else if (mode === 'fail') res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'controlled provider failure', type: 'invalid_request_error' } }));
  });
  let lifecycle;
  try {
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { saveWorkspaceAgenticRun, getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    saveWorkspaceAgenticRun(workspaceRoot, { runId: 'prior', workspaceId: workspace.id, threadId: 'ipc-thread', model: 'oss-test', status: 'completed',
      prompt: 'Prior user request', finalText: 'Prior assistant answer', messages: [{ role: 'user', content: 'Prior user request' }],
      events: [
        { type: 'tool_start', step: 1, callId: 'validation', tool: 'terminal', input: { command: 'echo workspace' } },
        { type: 'tool_result', step: 1, callId: 'validation', tool: 'terminal', output: { stdout: 'workspace' } }
      ],
      startedAt: new Date().toISOString(), completedAt: new Date().toISOString() });
    const register = (root, sshConnectionController = undefined) => registerLocalAgenticIpc(root, upstream.baseUrl, { sshConnectionController });
    lifecycle = register(dataRoot);
    const invoke = (name, payload) => electronMock.handlers.get('agentic:' + name)({}, payload);
    const draftContext = { workspaceId: workspace.id, threadId: 'ipc-thread' };
    const desktop = { ...draftContext, computerUse: { pid: 11, hwnd: 22 }, model: 'oss-test' };
    await assert.rejects(invoke('start-run', { ...desktop, prompt: '/plan inspect' }), /computer_use_unavailable/);
    if (process.platform === 'win32') {
      await assert.rejects(invoke('start-run', { ...desktop, prompt: 'Inspect' }), /computer_use_new_thread_required/);
      await assert.rejects(invoke('start-run', { ...desktop, threadId: 'missing-owner', prompt: 'Inspect' }), /computer_use_owner_missing/);
    }
    await invoke('save-draft', { ...draftContext, text: 'Current request', token: 'submitted-revision', attachments: [] });
    await assert.rejects(invoke('start-run', { ...draftContext, prompt: '', draftToken: 'submitted-revision' }), /prompt_required/);
    assert.equal((await invoke('read-drafts', draftContext)).drafts[0].text, 'Current request');
    const accepted = await invoke('start-run', { ...draftContext, runId: 'ipc-native', prompt: 'Current request', model: 'oss-test', draftToken: 'submitted-revision' });
    assert(accepted.accepted && accepted.status === 'running');
    assert.equal((await invoke('read-drafts', draftContext)).drafts.length, 0, 'the main process must clear an accepted draft even if the renderer has gone away');
    await waitFor(() => {
      const run = getWorkspaceAgenticRun(workspaceRoot, 'ipc-native');
      if (run?.status === 'failed') throw new Error('Native IPC fixture failed before generation: ' + run.error);
      return upstream.requests[0];
    }, 20000);
    const input = JSON.stringify(upstream.requests[0].body.input);
    assert(input.includes('Prior user request') && input.includes('Prior assistant answer') && input.includes('Current request'));
    assert.equal((await invoke('get-run', { workspaceId: workspace.id, runId: 'ipc-native' })).run.status, 'running');
    replyCodexText(upstream.requests[0].res);
    const completed = await waitFor(() => { const row = getWorkspaceAgenticRun(workspaceRoot, 'ipc-native'); return row?.status === 'completed' && row; }, 20000);
    assert.equal(completed.finalText, 'Codex fixture answer');
    assert(electronMock.sentRunEvents.some((row) => row.payload?.runId === 'ipc-native'));
    mode = 'answer';
    await invoke('start-run', { workspaceId: workspace.id, threadId: 'ipc-thread', runId: 'ipc-followup', prompt: 'Follow-up request', model: 'oss-test' });
    const followup = await waitFor(() => {
      const row = getWorkspaceAgenticRun(workspaceRoot, 'ipc-followup');
      return row && row.status !== 'running' && row;
    }, 20000);
    assert.equal(followup.status, 'completed', followup.error);
    const todos = [{ content: 'Inspect fixture', status: 'completed' },
      { content: 'Verify fixture', status: 'in_progress' }, { content: 'Report fixture', status: 'pending' }];
    saveWorkspaceAgenticRun(workspaceRoot, { ...followup, events: [...followup.events,
      { type: 'todo_snapshot', output: { todos: todos.slice(0, 1) } },
      { type: 'todo_snapshot', tool: 'todo', output: { engine: 'codex', todos } }] });
    assert(JSON.stringify(upstream.requests.at(-1).body.input).includes('Codex fixture answer'));

    mode = 'hold';
    const otherRoot = fs.mkdtempSync(path.join(dataRoot, 'other-project-'));
    await verifyConcurrentModels(invoke, upstream, workspace.id, electronMock.sentRunEvents, ensureAgenticWorkspace(dataRoot, otherRoot));
    const queueScope = { workspaceId: workspace.id, threadId: 'queue-thread' };
    const activeFollowUp = { ...queueScope, runId: 'ipc-queue-active' };
    const changeFollowUps = (action, payload = {}) => invoke('follow-ups', { ...activeFollowUp, ...payload, action });
    const queueStart = upstream.requests.length;
    await invoke('start-run', { ...activeFollowUp, prompt: 'Original task', model: 'oss-test' });
    const held = await waitFor(() => upstream.requests[queueStart], 20000);
    await invoke('save-draft', { ...queueScope, text: '/plan', token: 'invalid-plan', attachments: [] });
    await assert.rejects(changeFollowUps('queue', { rawPrompt: '/plan', draftToken: 'invalid-plan' }), /prompt_required/);
    assert.equal((await invoke('read-drafts', queueScope)).drafts.find(row => row.threadId === queueScope.threadId)?.text, '/plan');
    await invoke('save-draft', { ...queueScope, text: 'First queued task', token: 'first-queued-revision', attachments: [] });
    const queueFile = { kind: 'text', name: 'queue.txt', text: 'Saved queue attachment', textLength: 22 };
    for (const rawPrompt of ['/review', '/goal clear']) {
      await assert.rejects(changeFollowUps('queue', { rawPrompt, submittedAttachments: [queueFile] }), /codex_command_attachments_unsupported/);
    }
    const firstQueued = await changeFollowUps('queue', { rawPrompt: 'First queued task', draftToken: 'first-queued-revision',
      attachments: [queueFile], submittedAttachments: [queueFile], userContent: [{ type: 'text', text: 'First queued task\nSaved queue attachment' }] });
    const secondQueued = await changeFollowUps('queue', { rawPrompt: 'Second queued task' });
    const removed = await changeFollowUps('queue', { rawPrompt: 'Never execute this queued task' });
    await changeFollowUps('remove', { id: removed.id });
    const steerQueued = await changeFollowUps('queue', { rawPrompt: 'Steer from the queue' });
    await assert.rejects(changeFollowUps('steer', { threadId: 'different-thread', rawPrompt: 'Wrong scope' }), /no_active_run/);
    await changeFollowUps('steer', { rawPrompt: 'Steer from the composer' });
    await changeFollowUps('steer-queued', { id: steerQueued.id });
    assert.equal((await invoke('read-drafts', queueScope)).drafts.length, 0);
    const waiting = await invoke('list-runs', queueScope);
    assert.deepEqual(waiting.followUps.threads.find(row => row.threadId === queueScope.threadId).items.map(row => row.id),
      [firstQueued.id, secondQueued.id], 'the main process owns the ordered queue');
    assert(waiting.runs.every(row => row.runId !== firstQueued.id && row.runId !== secondQueued.id));
    assert.equal(upstream.requests.length, queueStart + 1, 'queued requests must wait for the active run');
    mode = 'answer';
    replyCodexText(held.res, 'Original result');
    const secondCompleted = await waitFor(() => {
      const row = getWorkspaceAgenticRun(workspaceRoot, secondQueued.id);
      return row && row.status !== 'running' && row;
    }, 20000);
    assert.equal(secondCompleted.status, 'completed', secondCompleted.error);
    assert.equal(getWorkspaceAgenticRun(workspaceRoot, firstQueued.id).prompt, 'First queued task');
    assert.equal((await invoke('get-run', { ...queueScope, runId: firstQueued.id, includeAttachments: true })).attachments[0].text, queueFile.text);
    assert.equal(getWorkspaceAgenticRun(workspaceRoot, removed.id), null);
    assert.equal(getWorkspaceAgenticRun(workspaceRoot, steerQueued.id), null);
    const queueEvents = electronMock.sentRunEvents.filter(row => row.channel === 'agentic:run-event').map(row => row.payload);
    const terminalIndex = id => queueEvents.findIndex(row => row.runId === id && row.event.type === 'run_terminal');
    const startedIndex = id => queueEvents.findIndex(row => row.runId === id && row.event.type === 'queued_run_started');
    assert(terminalIndex(activeFollowUp.runId) >= 0 && startedIndex(firstQueued.id) > terminalIndex(activeFollowUp.runId));
    assert(terminalIndex(firstQueued.id) >= 0 && startedIndex(secondQueued.id) > terminalIndex(firstQueued.id));
    assert.deepEqual(getWorkspaceAgenticRun(workspaceRoot, activeFollowUp.runId).events
      .filter(event => event.type === 'user_steer').map(event => event.text), ['Steer from the composer', 'Steer from the queue']);

    mode = 'hold';
    const beforeCancel = upstream.requests.length;
    const cancelScope = { workspaceId: workspace.id, threadId: 'cancel-thread', runId: 'ipc-cancel' };
    await invoke('start-run', { ...cancelScope, prompt: 'Hold until cancellation', model: 'oss-test' });
    await waitFor(() => upstream.requests.length > beforeCancel, 20000);
    const paused = await invoke('follow-ups', { ...cancelScope, action: 'queue', rawPrompt: 'Run only after resuming' });
    await invoke('cancel-run', cancelScope);
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, 'ipc-cancel')?.status === 'cancelled', 20000);
    assert.equal((await invoke('list-runs', cancelScope)).followUps.threads.find(row => row.threadId === cancelScope.threadId).paused, 'cancelled');
    assert.equal(getWorkspaceAgenticRun(workspaceRoot, paused.id), null);
    mode = 'answer';
    await invoke('follow-ups', { ...cancelScope, action: 'resume' });
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, paused.id)?.status === 'completed', 20000);

    mode = 'hold';
    const failureScope = { workspaceId: workspace.id, threadId: 'failure-thread', runId: 'ipc-fail' };
    const failureStart = upstream.requests.length;
    const attachment = { kind: 'text', name: 'example.txt', text: 'Full workspace attachment', textLength: 25 };
    await invoke('start-run', { ...failureScope, prompt: 'Provider failure case', model: 'oss-test',
      attachments: [attachment], submittedAttachments: [attachment] });
    const failing = await waitFor(() => upstream.requests[failureStart], 20000);
    const pausedAfterFailure = await invoke('follow-ups', { ...failureScope, action: 'queue', rawPrompt: 'Keep this queued after failure' });
    mode = 'fail';
    failing.res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'controlled provider failure', type: 'invalid_request_error' } }));
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, 'ipc-fail')?.status === 'failed', 20000);
    assert.equal((await invoke('list-runs', failureScope)).followUps.threads.find(row => row.threadId === failureScope.threadId).paused, 'failed');
    assert.equal(getWorkspaceAgenticRun(workspaceRoot, pausedAfterFailure.id), null);
    assert((await invoke('list-approvals', { workspaceId: workspace.id })).approvals.length === 0);
    mode = 'goal';
    const objective = 'Use the attached reference to finish the goal.';
    const rawPrompt = '/goal ' + objective;
    const prompt = rawPrompt + '\n<attached_file>' + 'ATTACHMENT_EVIDENCE '.repeat(300) + '</attached_file>';
    const beforeGoal = upstream.requests.length;
    await invoke('start-run', { workspaceId: workspace.id, threadId: 'goal-thread', runId: 'ipc-goal', prompt, rawPrompt,
      userContent: [{ type: 'text', text: prompt }], model: 'oss-test' });
    const goalRun = await waitFor(() => { const row = getWorkspaceAgenticRun(workspaceRoot, 'ipc-goal'); return row?.status === 'completed' && row; }, 20000);
    assert.equal(goalRun.completionEvidence.goal.objective, objective, 'IPC must separate objective from composed attachments');
    assert.equal(goalRun.completionEvidence.goal.status, 'complete');
    assert.match(goalRun.finalText, /IPC_GOAL_DONE/);
    assert(JSON.stringify(upstream.requests[beforeGoal].body.input).includes('ATTACHMENT_EVIDENCE'));
    const waitForRun = id => waitFor(() => {
      const row = getWorkspaceAgenticRun(workspaceRoot, id);
      return row && row.status !== 'running' && row;
    }, 20000);

    const beforeClear = upstream.requests.length;
    await invoke('start-run', { workspaceId: workspace.id, threadId: 'goal-thread', runId: 'ipc-goal-clear', prompt: '/goal clear', model: 'oss-test' });
    const clearedGoal = await waitForRun('ipc-goal-clear');
    assert.equal(clearedGoal.status, 'completed', clearedGoal.error);
    assert.match(clearedGoal.finalText, /목표를 삭제했습니다/);
    assert(clearedGoal.events.some(event => event.type === 'codex_goal' && event.output.goal === null));
    assert.equal(upstream.requests.length, beforeClear, 'clearing a persisted goal must not start a model turn');

    mode = 'plan-question';
    const questionScope = { workspaceId: workspace.id, threadId: 'plan-thread', runId: 'ipc-plan' };
    const beforePlan = upstream.requests.length;
    await invoke('start-run', { ...questionScope, prompt: '/plan Prepare a small plan', model: 'oss-test' });
    const question = await waitFor(() => electronMock.sentRunEvents.find(row => row.payload?.runId === questionScope.runId
      && row.payload.event?.type === 'codex_user_input_requested')?.payload.event.output, 12000);
    assert.equal((await invoke('get-run', questionScope)).run.status, 'running');
    assert.equal(upstream.requests.length, beforePlan + 1);
    assert.match(JSON.stringify(upstream.requests[beforePlan].body.input), /Plan Mode/i, 'the provider must receive the native plan instructions');
    assert.equal(upstream.requests[beforePlan].body.model, 'oss-test');

    mode = 'review';
    const git = (args) => execFileSync('git', args, { cwd: workspaceRoot, stdio: 'pipe' });
    git(['init', '-q']);
    fs.writeFileSync(path.join(workspaceRoot, 'review.txt'), 'Before review\n');
    git(['add', '--', 'review.txt']);
    git(['-c', 'user.name=IPC fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'review baseline']);
    fs.writeFileSync(path.join(workspaceRoot, 'review.txt'), 'After review\n');
    await invoke('start-run', { workspaceId: workspace.id, threadId: 'review-thread', runId: 'ipc-review', prompt: '/review', model: 'oss-review' });
    const review = await waitForRun('ipc-review');
    assert.equal(review.status, 'completed', review.error);
    assert.match(review.finalText, /IPC_REVIEW_DONE/);
    assert.equal(upstream.requests.at(-1).body.model, 'oss-review');
    assert.equal(upstream.requests.at(-1).url, upstream.requests[beforePlan].url);
    assert.equal((await invoke('get-run', questionScope)).run.status, 'running', 'a review on a second model must complete while the plan waits for its answer');

    mode = 'plan-question';
    const answer = { ...questionScope, requestId: question.requestId, answers: { method: 'A custom method' } };
    assert.throws(() => invoke('answer-user-input', { ...answer, threadId: 'wrong-thread' }), /agentic_user_input_expired/);
    assert.deepEqual(await invoke('answer-user-input', answer), { ok: true });
    assert.throws(() => invoke('answer-user-input', answer), /agentic_user_input_expired/);
    const plan = await waitForRun(questionScope.runId);
    assert.equal(plan.status, 'completed', plan.error);
    assert.match(plan.finalText, /Native plan/);
    assert.match(JSON.stringify(upstream.requests.at(-1).body.input), /A custom method/);
    assert.equal(upstream.requests.at(-1).body.model, 'oss-test');
    assert.equal(plan.events.filter(event => event.type === 'codex_thread').length, 1);
    assert(plan.events.some(event => event.type === 'codex_user_input_resolved'));

    await invoke('save-draft', { ...draftContext, active: true });
    const imageDraft = { kind: 'image', name: 'draft.png', mime: 'image/png', dataUrl: 'data:image/png;base64,YQ==' };
    await invoke('save-draft', { ...draftContext, text: 'Workspace draft', token: 'restored-revision', attachments: [imageDraft] });
    await invoke('save-draft', { ...draftContext, text: 'Workspace draft after edit', token: 'final-revision' });
    await lifecycle.beginShutdown('restart_with_fresh_profile');
    const codexHome = path.join(dataRoot, 'agentic', 'codex');
    assert(!fs.existsSync(path.join(codexHome, 'sessions')), 'the app data directory must not retain native conversations');
    assert(!fs.existsSync(path.join(codexHome, 'app-threads')), 'the app data directory must not retain native thread mappings');
    const freshDataRoot = path.join(dataRoot, 'fresh-profile');
    const reopened = ensureAgenticWorkspace(freshDataRoot, workspaceRoot);
    lifecycle = register(freshDataRoot);
    const drafts = await invoke('read-drafts', { workspaceId: reopened.id });
    assert.equal(drafts.drafts[0]?.text, 'Workspace draft after edit');
    assert.equal(drafts.drafts[0]?.attachments[0]?.dataUrl, imageDraft.dataUrl);
    assert.equal(drafts.activeThreadId, draftContext.threadId);
    assert((await invoke('list-runs', { workspaceId: reopened.id })).runs.some((row) => row.runId === 'ipc-followup'));
    assert.equal((await invoke('get-execution-log', { workspaceId: reopened.id, runId: 'prior', recordId: 'tool:1:validation' })).record.response.stdout,
      'workspace', 'tool output comes from the selected workspace');
    const failed = await invoke('get-run', { workspaceId: reopened.id, runId: 'ipc-fail', includeAttachments: true });
    assert.equal(failed.attachments[0].text, attachment.text);
    assert.equal((await invoke('get-run', { workspaceId: reopened.id, runId: 'ipc-fail' })).attachments, undefined);
    await assert.rejects(invoke('list-runs', { threadId: 'ipc-thread' }), /workspace_required/);
    mode = 'answer';
    await invoke('start-run', { ...draftContext, workspaceId: reopened.id, runId: 'ipc-after-restart', prompt: '계속' });
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, 'ipc-after-restart')?.status === 'completed', 20000);
    assert(JSON.stringify(upstream.requests.at(-1).body.input).includes('Follow-up request'));
    const resumed = getWorkspaceAgenticRun(workspaceRoot, 'ipc-after-restart');
    assert.deepEqual(resumed.events.find(event => event.type === 'todo_snapshot')?.output.todos, todos);
    const lastInput = upstream.requests.at(-1).body.input.filter(item => item.role === 'user').at(-1);
    assert(lastInput.content.some(part => part.text?.includes(JSON.stringify(todos))));
    const reopenedScope = { ...draftContext, workspaceId: reopened.id };
    await invoke('start-run', { ...reopenedScope, runId: 'ipc-resume-again', prompt: '계속' });
    const again = await waitForRun('ipc-resume-again');
    assert.equal(again.status, 'completed', again.error);
    assert.deepEqual(again.events.filter(event => event.type === 'todo_snapshot').map(event => event.output.todos), [todos]);
    await invoke('start-run', { ...reopenedScope, runId: 'ipc-new-task', prompt: 'Start a separate task' });
    const newTask = await waitForRun('ipc-new-task');
    assert.equal(newTask.status, 'completed', newTask.error);
    assert(!newTask.events.some(event => event.type === 'todo_snapshot'));
    assert.equal(getWorkspaceAgenticRun(workspaceRoot, 'ipc-after-restart').events.find((event) => event.type === 'codex_thread')?.output.threadId,
      completed.events.find((event) => event.type === 'codex_thread')?.output.threadId, 'the native thread must resume from the workspace');
    await invoke('start-run', { workspaceId: reopened.id, threadId: 'goal-thread', runId: 'ipc-goal-cleared', prompt: '/goal clear', model: 'oss-test' });
    assert.match((await waitForRun('ipc-goal-cleared')).finalText, /삭제할 목표가 없습니다/, 'the deleted goal must stay deleted after reopening the workspace');

    await lifecycle.beginShutdown('ssh_history_scope');
    const { ensureSshWorkspace } = require('../src/agentic/ssh/sshWorkspaceRegistry');
    const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
    const { fakeRemote } = require('./smoke-agentic-ssh-workspace-backend');
    const ssh = ensureSshWorkspace(freshDataRoot, { targetId: 'ssh-fixture', hostFingerprint: 'SHA256:fixture', canonicalRoot: '/srv/project' });
    const sshScope = { workspaceId: ssh.id, threadId: 'ssh-conversation' };
    createAgenticSessionStore(freshDataRoot).appendRun({ ...sshScope, runId: 'stale-local-run', status: 'completed',
      model: 'oss-test', finalText: 'LOCAL_ONLY_REPLY', messages: [{ role: 'user', content: 'LOCAL_ONLY_REQUEST' }] });
    const remote = fakeRemote();
    const backend = { root: ssh.canonicalRoot, session: remote.session, ensureReady: async () => {}, readFile: async () => null };
    lifecycle = register(freshDataRoot, { on() {}, async shutdown() {}, async createWorkspaceBackend() { return backend; } } as any);
    await invoke('start-run', { ...sshScope, runId: 'ssh-current', prompt: 'Current SSH request' });
    await waitFor(() => electronMock.sentRunEvents.some(row => row.payload.runId === 'ssh-current'
      && row.payload.event?.type === 'run_terminal'), 20000);
    const sshRequest = JSON.stringify(upstream.requests.at(-1).body.input);
    assert.match(sshRequest, /Current SSH request/);
    assert(!sshRequest.includes('LOCAL_ONLY_'), 'SSH follow-ups must use remote conversation context even when a stale local session exists');
    const sshHistory = await invoke('list-runs', { workspaceId: ssh.id });
    assert.deepEqual(sshHistory.runs.map(row => [row.runId, row.status]), [['ssh-current', 'completed']]);

    console.log('PASS: Electron IPC runs concurrent models at one endpoint, stops one conversation independently, resumes native Codex, runs review and plan, and clears a persisted goal');
  } finally {
    await lifecycle?.beginShutdown('smoke_complete');
    await upstream.close();
    electronMock.restore();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (require.main === module) void main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
module.exports = { installElectronMock, registerLocalAgenticIpc, waitFor };
