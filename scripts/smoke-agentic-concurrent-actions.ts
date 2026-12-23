const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const root = path.resolve(__dirname, '..', '..');
const load = name => loadRendererModule(root, 'renderer/' + name + '.ts', { document: { getElementById: () => null } });
const { createAgenticComposerState } = load('features/agentic/composer-state');
const { createAgenticRunController } = load('features/agentic/run-controller');
const { createAgenticTranscript } = load('features/agentic/transcript');
const { createAgenticWorkspace } = load('features/agentic/workspace');
const events = load('shared/agentic-events');
const attachments = load('shared/attachments');
const noop = () => {};

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function harness(api: any = {}, attachmentOverrides: any = {}) {
  const state: any = { view: 'agentic', agenticWorkspaceId: 'project', agenticThreadId: 'a',
    agenticRuns: ['a', 'b'].map(id => ({ runId: id + '1', threadId: id, workspaceId: 'project',
      model: 'model-' + id, status: 'running', liveOutput: '', agenticEvents: [] })),
    agenticAttachments: [], agenticRunEvents: [], agenticTaskDraft: '' };
  const composer = createAgenticComposerState({ state });
  const transcript = createAgenticTranscript({ state, ...events, activeAgenticRun: () => workspace.activeAgenticRun() });
  const modelService = { defaultAgenticModelId: () => 'model-a', agenticCapableModelRecords: () => [{ id: 'model-a' }, { id: 'model-b' }] };
  const workspace = createAgenticWorkspace({ state, composerState: composer, transcript, modelService,
    storage: {}, getAppApi: () => api, render: noop, resetOutputScrollState: noop });
  const paints = [];
  const paint = area => () => { paints.push(area); };
  const controller = createAgenticRunController({ state, composerState: composer, transcript, workspace, modelService,
    attachments: { ...attachments, ...attachmentOverrides }, events, getAppApi: () => api,
    appendAgenticReasoningChunk: (left, right) => left + right, nextPaintFrame: noop, showNotice: paint('notice'),
    git: { refreshAgenticGit: noop }, view: { render: paint('shell'), renderHistoryListMount: paint('history'),
      syncComposerStatus: paint('composer'), renderAttachmentPreview: paint('attachments') },
    transcriptView: { resetOutputScrollState: noop, scheduleMessagesRender: paint('transcript'),
      renderRunMessagesFromState: paint('transcript'), renderMessages: paint('transcript'), flushMessagesRender: paint('transcript'),
      appendLiveOutput: paint('output'), appendLiveThinking: paint('thinking') } });
  const run = id => state.agenticRuns.find(row => row.runId === id);
  // This is the workspace selection port's contract. Exercise controller callbacks independently of navigation.
  function select(threadId, runId = threadId + '1') {
    composer.activate(threadId);
    const row = run(runId);
    state.agenticRunId = state.agenticSelectedRunId = row?.runId || '';
    state.agenticRunning = row?.status === 'running' || Boolean(row?.approvalResumePendingId);
    state.agenticCanceling = Boolean(row?.cancelPending);
    state.agenticModel = row?.model || 'model-' + threadId;
    state.agenticRunEvents = [];
  }
  function emit(threadId, runId, sequence, event) {
    controller.handleRunEvent({ workspaceId: 'project', threadId, runId, sequence, event });
  }
  select('a');
  return { state, composer, controller, select, emit, run, paints, workspace, transcript };
}

async function completedDuringRefresh() {
  const summary = { runId: 'a1', workspaceId: 'project', threadId: 'a', status: 'running', summaryOnly: true, updatedAt: 'first' };
  const { workspace, state, transcript, run } = harness({
    listAgenticRuns: async () => ({ runs: [summary] }),
    getAgenticRun: async () => ({ run: { ...summary, summaryOnly: false, status: 'completed', lastSequence: 8 } })
  });
  await workspace.refreshAgenticRuns();
  assert.equal(run('a1').status, 'completed');
  assert.equal(transcript.agenticInputBlocked(), false, 'completed detail must unlock the composer');
  assert.equal(state.agenticRunLastSequenceById.a1, 8);
}

async function terminalRender() {
  const { emit, paints, state } = harness({ listAgenticApprovals: async () => ({ approvals: [] }) });
  state.agenticApprovalsLoaded = true;
  state.agenticApprovals = [];
  emit('a', 'a1', 1, { type: 'run_terminal', output: { status: 'completed', finalText: 'done' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(paints, ['shell'], 'the shell already renders the transcript and unchanged approvals');
}

async function backgroundEvents() {
  const { state, select, emit, run, composer, paints } = harness();
  select('b');
  composer.setText('writing B');
  emit('a', 'a1', 1, { type: 'text_delta', text: 'output A' });
  emit('a', 'a1', 1, { type: 'text_delta', text: 'duplicate' });
  emit('a', 'a1', 2, { type: 'reasoning_delta', reasoning: 'thinking A' });
  assert.equal(run('a1').liveOutput, 'output A');
  assert.equal(run('a1').liveThinking, 'thinking A');
  assert.deepEqual(paints, [], 'background tokens must leave the mounted transcript, composer and sidebar alone');
  emit('a', 'a1', 3, { type: 'section_start', message: 'next' });
  assert.equal(run('a1').liveOutput, 'output A\n\n## next\n\n', 'section spacing belongs to the run that produced the section');
  emit('a', 'a1', 4, { type: 'codex_user_input_requested', output: { requestId: 'q', questions: [{ id: 'answer', question: 'A?' }] } });
  assert(paints.includes('history'), 'a background question must update the sidebar');
  run('a1').userInputDraft = { requestId: 'q', answers: { answer: 'draft A' } };
  run('b1').userInputDraft = { requestId: 'q', answers: { answer: 'draft B' } };
  emit('a', 'a1', 5, { type: 'codex_user_input_resolved', output: { requestId: 'other' } });
  assert.equal(run('a1').userInputDraft.answers.answer, 'draft A');
  emit('a', 'a1', 6, { type: 'codex_user_input_resolved', output: { requestId: 'q' } });
  assert(!run('a1').userInputDraft);
  run('a1').userInputDraft = { requestId: 'last', answers: {} };
  emit('a', 'a1', 7, { type: 'run_terminal', output: { status: 'completed', finalText: 'done A' } });
  emit('a', 'a2', 1, { type: 'queued_run_started', output: { model: 'model-a', rawPrompt: 'next A' } });
  await Promise.resolve();
  assert(!run('a1').userInputDraft);
  assert.equal(run('a2').status, 'running');
  assert.equal(state.agenticRunId, 'b1');
  assert.equal(state.agenticRunning, true);
  assert.equal(run('b1').userInputDraft.answers.answer, 'draft B');
  assert.equal(state.agenticTaskDraft, 'writing B');
  assert.equal(state.agenticRunEvents.length, 0, 'A events must stay out of B’s selected-run log');
  assert(paints.every(area => area === 'history'), 'a background action or terminal event replaced B’s view');
}

async function overlappingCancel() {
  const a = deferred(), b = deferred();
  const sent = [];
  const { state, controller, select, run } = harness({ cancelAgenticRun(input) {
    sent.push(input.runId);
    return (input.runId === 'a1' ? a : b).promise;
  } });
  const cancelA = controller.cancelRun();
  select('b');
  const cancelB = controller.cancelRun();
  select('a');
  assert.equal(state.agenticCanceling, true, 'returning to A must show its in-flight cancellation');
  select('b');
  a.resolve({ ok: true, status: 'cancelled' });
  await cancelA;
  assert.equal(run('a1').status, 'cancelled');
  assert.equal(state.agenticCanceling, true, 'A’s response must not release B’s cancel button');
  assert.equal(state.agenticRunEvents.length, 0);
  b.resolve({ ok: true, status: 'cancelled' });
  await cancelB;
  select('empty');
  await controller.cancelRun();
  assert.deepEqual(sent, ['a1', 'b1'], 'a composer without a run must never send a wildcard cancellation');
}

async function cancelPendingStart() {
  const request = deferred(), canceled = [];
  const { state, composer, controller, select } = harness({
    startAgenticRun: () => request.promise,
    cancelAgenticRun: async input => { canceled.push(input.runId); return { ok: true, status: 'cancelled' }; }
  });
  select('c');
  composer.setText('start C');
  const start = controller.startRun(), runId = state.agenticRunId;
  const cancel = controller.cancelRun();
  select('b');
  assert.deepEqual(canceled, [], 'cancellation cannot race ahead of run registration');
  request.resolve({ accepted: true });
  await Promise.all([start, cancel]);
  assert.deepEqual(canceled, [runId]);
  assert.equal(state.agenticRunId, 'b1');
  assert.equal(state.agenticRunning, true);
}

async function overlappingFollowUps() {
  const starts = { a: deferred(), b: deferred() };
  const sends = { a: deferred(), b: deferred() };
  const payloads = [];
  const { state, composer, controller, select } = harness({
    startAgenticRun: input => starts[input.threadId].promise,
    updateAgenticFollowUps(input) { payloads.push(input); return sends[input.threadId].promise; }
  });
  state.agenticRuns = [];
  select('a');
  composer.setText('start A');
  const startA = controller.startRun(), a = state.agenticRunId;
  select('b');
  composer.setText('start B');
  const startB = controller.startRun(), b = state.agenticRunId;
  assert(a && b && a !== b);
  select('a', a);
  composer.setText('follow A');
  const followA = controller.submitFollowUp('queue');
  select('b', b);
  composer.setText('follow B');
  const followB = controller.submitFollowUp('steer');
  assert.equal(payloads.length, 0, 'each follow-up must wait for its own pending start acceptance');
  starts.b.resolve({ accepted: true });
  await startB;
  assert.deepEqual(payloads.map(row => [row.threadId, row.runId, row.action, row.rawPrompt]), [['b', b, 'steer', 'follow B']]);
  starts.a.resolve({ accepted: true });
  await startA;
  assert.deepEqual(payloads.map(row => row.runId), [b, a]);
  sends.a.resolve({ ok: true });
  await followA;
  assert.equal(state.agenticFollowUpSubmission?.action, 'steer', 'settling A must preserve B’s submission');
  assert.equal(state.agenticTaskDraft, 'follow B');
  sends.b.resolve({ ok: false });
  await followB;
  assert.equal(state.agenticTaskDraft, 'follow B', 'an unaccepted follow-up keeps its captured draft');
  select('a', a);
  assert.equal(state.agenticTaskDraft, '');
}

async function approvalOwnership() {
  const decision = deferred(), caller = [];
  const { state, controller, select, run } = harness({
    decideAgenticApproval: () => decision.promise,
    resumeAgenticRun: async input => { caller.push(input); return { accepted: true, status: 'running' }; }
  });
  run('a1').status = 'waiting_approval';
  state.agenticApprovals = [{ id: 'approval', runId: 'a1', status: 'pending' }];
  select('b');
  const promise = controller.decideApproval('approval', true, 'a1');
  assert.equal(state.agenticRunId, 'b1', 'an approval-owned action stole the selected conversation');
  assert.equal(state.agenticModel, 'model-b');
  decision.resolve({ ok: true });
  await promise;
  assert.deepEqual(caller.map(row => [row.approvalId, row.runId, row.threadId, row.model]), [['approval', 'a1', 'a', 'model-a']]);
  assert.equal(state.agenticRunEvents.length, 0);
  assert.equal(run('a1').status, 'running');
  state.agenticApprovals = [{ id: 'legacy', status: 'pending' }];
  run('a1').agenticEvents.push({ type: 'tool_result', output: { approval_required: true, approval_id: 'legacy' } });
  await controller.decideApproval('legacy', true);
  assert.equal(caller[1].runId, 'a1', 'a legacy approval without an explicit owner must follow its recorded event');
  assert.equal(caller[1].model, 'model-a');
  await controller.decideApproval('unowned', true);
  assert.equal(caller.length, 2, 'a stale approval cannot borrow the selected run');
}

async function concurrentApprovalLists() {
  const pages = [];
  const { state, select, emit, run, paints } = harness({ listAgenticApprovals() {
    const page = deferred();
    pages.push(page);
    return page.promise;
  } });
  const request = id => ({ type: 'tool_result', output: { approval_required: true, approval_id: id } });
  select('b');
  emit('b', 'b1', 1, request('approve-b'));
  emit('a', 'a1', 1, request('approve-a'));
  pages[0].resolve({ approvals: [] });
  await new Promise(resolve => setImmediate(resolve));
  paints.length = 0;
  const approvals = [{ id: 'approve-b', runId: 'b1', status: 'pending' }, { id: 'approve-a', runId: 'a1', status: 'pending' }];
  pages[1].resolve({ approvals });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.agenticApprovals.length, 2);
  assert(paints.includes('shell'), 'the latest workspace approval list must expose a changed approval on the visible thread');
  paints.length = 0;
  emit('a', 'a1', 2, { type: 'text_delta', text: 'another tool is still streaming' });
  assert.equal(run('a1').status, 'waiting_approval', 'unrelated progress must not release a pending approval');
  assert.deepEqual(paints, [], 'a pending background approval must not cause per-token sidebar redraws');
  emit('a', 'a1', 3, { type: 'approval_resolved', output: { approval_id: 'approve-a', approved: true } });
  pages[2].resolve({ approvals: [approvals[0]] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run('a1').status, 'running');
  assert(paints.every(area => area === 'history'), 'updating only A’s approval must preserve the active view');
}

async function remainingApproval() {
  const response = deferred();
  const { controller, select, emit, run, state } = harness({
    decideAgenticApproval: async () => ({ ok: true }), resumeAgenticRun: () => response.promise
  });
  for (const [index, id] of ['codex_one', 'codex_two'].entries()) {
    emit('a', 'a1', index + 1, { type: 'tool_result', output: { approval_required: true, approval_id: id } });
  }
  const approve = controller.decideApproval('codex_one', true, 'a1');
  select('b');
  emit('a', 'a1', 3, { type: 'approval_resolved', output: { approval_id: 'codex_one', approved: true } });
  response.resolve({ accepted: true, status: 'running', lastSequence: 3 });
  await approve;
  assert.equal(run('a1').status, 'waiting_approval', 'resuming one approval must keep the other approval visible');
  assert.equal(state.agenticRunId, 'b1');
}

async function discoveredSuccessor() {
  const snapshot = deferred();
  const reads = [];
  const { controller, select, emit, run, state, composer } = harness({ getAgenticRun(input) {
    reads.push([input.workspaceId, input.threadId, input.runId]);
    return snapshot.promise;
  } });
  run('a1').status = 'completed';
  select('a');
  composer.setText('A draft after reloading');
  emit('a', 'a2', 2, { type: 'text_delta', text: 'middle' });
  assert.equal(state.agenticRunId, 'a2', 'a previously completed turn must release the composer to its live successor');
  assert.equal(state.agenticSelectedRunId, 'a2');
  assert.equal(state.agenticRunning, true);
  assert.equal(state.agenticTaskDraft, 'A draft after reloading');
  select('b');
  emit('a', 'a2', 3, { type: 'text_delta', text: ' tail' });
  emit('a', 'a2', 4, { type: 'run_terminal', output: { status: 'completed', finalText: 'complete successor' } });
  snapshot.resolve({ ok: true, run: { runId: 'a2', workspaceId: 'project', threadId: 'a', model: 'model-a', status: 'running',
    prompt: 'submitted before reload', liveOutput: 'first middle', lastSequence: 2, events: [
      { type: 'text_delta', text: 'first ', ipcSequence: 1 }, { type: 'text_delta', text: 'middle', ipcSequence: 2 }
    ] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, [['project', 'a', 'a2']], 'only a previously unseen run needs its coordinator snapshot');
  assert.equal(run('a2').prompt, 'submitted before reload');
  assert.equal(run('a2').model, 'model-a');
  assert.equal(run('a2').status, 'completed', 'a delayed snapshot must preserve a newer terminal event');
  assert.equal(run('a2').liveOutput, 'first middle tail', 'the recovered prefix and newer local suffix must each appear once');
  assert.equal(run('a2').finalText, 'complete successor');
  assert.equal(state.agenticRunId, 'b1', 'hydration must never change another conversation’s selected run');
  emit('b', 'b-queued', 1, { type: 'queued_run_started', output: { model: 'model-b', rawPrompt: 'already has metadata' } });
  assert.equal(state.agenticRunId, 'b1', 'an existing active owner must retain its composer');
  assert.equal(reads.length, 1);
}

async function hydratedQuestionResolution() {
  const snapshot = deferred();
  const { state, select, emit, run } = harness({ getAgenticRun: () => snapshot.promise });
  run('a1').status = 'completed';
  select('a');
  const question = { type: 'codex_user_input_requested', output: { requestId: 'request', questions: [{ id: 'answer', question: 'A?' }] } };
  emit('a', 'a2', 1, question);
  run('a2').userInputDraft = { requestId: 'request', answers: { answer: 'typed' } };
  const resolved = { type: 'codex_user_input_resolved', output: { requestId: 'request' } };
  snapshot.resolve({ run: { runId: 'a2', threadId: 'a', workspaceId: 'project', model: 'model-a', status: 'running', lastSequence: 2,
    events: [{ ...question, ipcSequence: 1 }, { ...resolved, ipcSequence: 2 }] } });
  await new Promise(resolve => setImmediate(resolve));
  emit('a', 'a2', 2, resolved);
  assert.equal(state.agenticRunLastSequenceById.a2, 2);
  assert(!run('a2').userInputDraft, 'a resolution consumed by the snapshot watermark must clear the matching draft');
}

async function liveInputOwnership() {
  const a = deferred(), b = deferred(), answers = [];
  const nextQuestion = { requestId: '2', questions: [{ id: 'next', question: 'Next?' }] };
  const { controller, select, run } = harness({ updateAgenticFollowUps: noop,
    getAgenticRun: async () => ({ run: { runId: 'a1', threadId: 'a', workspaceId: 'project', status: 'running', lastSequence: 2, events: [
      { type: 'codex_user_input_resolved', output: { requestId: '1', expired: true }, ipcSequence: 1 },
      { type: 'codex_user_input_requested', output: nextQuestion, ipcSequence: 2 }
    ] } }), answerAgenticUserInput(input) {
    answers.push([input.threadId, input.runId, input.requestId, input.answers.answer]);
    return (input.threadId === 'a' ? a : b).promise;
  } });
  const draftA = run('a1').userInputDraft = { requestId: '1', status: '', feedback: '' };
  const draftB = run('b1').userInputDraft = { requestId: '1', status: '', feedback: '' };
  const sendA = controller.answerUserInput('a1', draftA, { answer: 'answer A' });
  await controller.answerUserInput('a1', draftA, { answer: 'duplicate' });
  select('b');
  await controller.answerUserInput('a1', draftA, { answer: 'stale' });
  const sendB = controller.answerUserInput('b1', draftB, { answer: 'answer B' });
  b.resolve({ ok: true });
  a.resolve({ ok: false });
  await Promise.all([sendA, sendB]);
  assert.deepEqual(answers, [['a', 'a1', '1', 'answer A'], ['b', 'b1', '1', 'answer B']]);
  assert.equal(draftA.status, 'expired');
  assert(!run('a1').userInputDraft, 'an expired card must recover the missed resolution and release the next question');
  assert.equal(run('a1').agenticEvents.at(-1).output.requestId, '2');
  assert.equal(draftB.feedback, '');
  assert.equal(draftB.status, 'sending', 'an expired answer in A cannot re-enable B’s accepted form');
}

async function attachmentOwnership() {
  const a = deferred(), b = deferred();
  const { state, controller, select } = harness({}, { isChatImageFile: () => false,
    prepareChatTextAttachment: file => (file.name === 'a.txt' ? a : b).promise });
  select('a', '');
  const addingA = controller.addAttachmentFiles([{ name: 'a.txt' }]);
  select('b', '');
  assert.equal(state.agenticAttachmentPendingCount, 0, 'reading an attachment for A must leave B usable');
  const addingB = controller.addAttachmentFiles([{ name: 'b.txt' }]);
  a.resolve({ name: 'a.txt', kind: 'text', text: 'A', size: 1 });
  await addingA;
  assert.equal(state.agenticAttachmentPendingCount, 1);
  assert.equal(state.agenticAttachments.length, 0);
  b.resolve({ name: 'b.txt', kind: 'text', text: 'B', size: 1 });
  await addingB;
  assert.equal(state.agenticAttachments[0].name, 'b.txt');
  select('a', '');
  assert.equal(state.agenticAttachmentPendingCount, 0);
  assert.equal(state.agenticAttachments[0].name, 'a.txt');
}

async function main() {
  const checks = [completedDuringRefresh, terminalRender, backgroundEvents, overlappingCancel, cancelPendingStart, overlappingFollowUps, approvalOwnership,
    concurrentApprovalLists, remainingApproval, discoveredSuccessor, hydratedQuestionResolution, liveInputOwnership, attachmentOwnership];
  const results = await Promise.allSettled(checks.map(check => check()));
  const failures = results.flatMap((result, i) => result.status === 'rejected' ? [checks[i].name + ': ' + result.reason.stack] : []);
  if (failures.length) throw new Error(failures.join('\n'));
  console.log(JSON.stringify({ ok: true, checks: checks.map(check => check.name) }));
}

main().catch(error => { console.error('SMOKE FAIL: ' + error.message); process.exitCode = 1; });
