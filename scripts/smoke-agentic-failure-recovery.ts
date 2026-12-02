/* eslint-disable no-console */
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const root = path.resolve(__dirname, '..', '..');
const documentStub = { getElementById: () => null };
const load = (name) => loadRendererModule(root, `renderer/${name}.ts`, { document: documentStub, queueMicrotask });
const { createAgenticComposerState } = load('features/agentic/composer-state');
const { createAgenticRunController } = load('features/agentic/run-controller');
const { createAgenticTranscript } = load('features/agentic/transcript');
const { createAgenticWorkspace } = load('features/agentic/workspace');
const { createAgenticRunWorkspaceView } = load('features/agentic/run-workspace-view');
const { createAgenticView } = load('features/agentic/view');
const attachments = load('shared/attachments');
const events = load('shared/agentic-events');
const format = load('shared/format');
const noOp = () => {};

function checkConnectionSettingsRoute() {
  const clicks = [];
  const host = { addEventListener(type, listener) { if (type === 'click') clicks.push(listener); } };
  let focused;
  const document = { addEventListener: noOp, querySelectorAll: () => [], getElementById(id) {
    if (id === 'view-agentic') return host;
    if (id === 'admin-ai-connection-heading') return { focus() { focused = id; } };
    return null;
  } };
  const { createAgenticFeature } = loadRendererModule(root, 'renderer/features/agentic/index.ts',
    { document, window: { addEventListener: noOp } });
  const state = { view: 'agentic', adminSection: 'operations/logs', agenticTaskDraft: '아직 보내지 않은 초안', agenticAttachments: [] };
  const feature = createAgenticFeature({ state, modelService: {}, getAppApi: () => ({}), setView: name => { state.view = name; } });
  feature.bindEvents();
  const button = { closest: selector => selector === '[data-agentic-connection-settings]' ? button : null };
  for (const click of clicks) click({ target: button, preventDefault: noOp });
  assert.equal(state.view, 'admin');
  assert.equal(state.adminSection, 'settings');
  assert.equal(focused, 'admin-ai-connection-heading');
  assert.equal(state.agenticTaskDraft, '아직 보내지 않은 초안');
}

async function main() {
  checkConnectionSettingsRoute();
  const state: any = { view: 'agentic', agenticWorkspaceId: 'project', agenticThreadId: 'thread', agenticModel: 'original',
    agenticRuns: [], agenticTaskDraft: '', agenticAttachments: [], agenticRunEvents: [], agenticApprovals: [] };
  const composer = createAgenticComposerState({ state });
  const requests = [];
  let readImage = async () => ({ dataUrl: 'data:image/png;base64,AQID' });
  const api = { startAgenticRun: async input => { requests.push(input); return { accepted: true }; },
    readChatAttachmentDataUrl: () => readImage() };
  const modelService = { defaultAgenticModelId: () => 'fallback', agenticCapableModelRecords: () => [{ id: 'original' }] };
  const transcript = createAgenticTranscript({ state, ...format, ...events, activeAgenticRun: () => workspace.activeAgenticRun() });
  const storage = { saveStoredAgenticThreadId: noOp, saveStoredAgenticWorkspaceId: noOp };
  const workspace = createAgenticWorkspace({ state, transcript, modelService, composerState: composer, getAppApi: () => api,
    render: noOp, resetOutputScrollState: noOp, storage });
  const runWorkspaceView = createAgenticRunWorkspaceView({ state, transcript, ...format });
  const transcriptView = { resetOutputScrollState: noOp, flushMessagesRender: () => false,
    renderRunMessagesFromState: () => false, renderMessages: noOp };
  const view = createAgenticView({ state, transcript, workspace, runWorkspaceView, modelService, transcriptView, git: {}, ...format });
  const controller = createAgenticRunController({ state, composerState: composer, transcript, transcriptView, workspace, modelService,
    git: { refreshAgenticGit: noOp }, view: { render: noOp, capturePrompt: noOp }, attachments, events, storage, getAppApi: () => api });
  state.agenticRuns = Array.from({ length: 100 }, (_, index) => ({
    runId: 'recent-' + index, threadId: 'other-' + index, workspaceId: 'project', status: 'completed'
  }));
  state.agenticRuns.push({ runId: 'first-turn', threadId: 'thread', workspaceId: 'project', model: 'original',
    status: 'completed', prompt: '대화의 첫 요청' });
  composer.setText('/plan 원래 지시');
  const file = { kind: 'text', clientId: 'source', name: 'source.txt', text: '원문 전체', textLength: 5, size: 13 };
  composer.addAttachment(composer.beginAttachment(), file);
  await controller.startRun();
  assert(transcript.agenticConversationRuns().some(run => run.runId === 'first-turn'),
    'starting a follow-up must keep the older turns of the open conversation');
  const id = requests[0].runId;
  assert.equal(state.agenticTaskDraft, '', 'accepted submission must have left the editor');
  controller.handleRunEvent({ workspaceId: 'project', threadId: 'thread', runId: id, sequence: 1, event: { type: 'run_terminal',
    output: { ok: false, status: 'failed', error: 'unexpected status 401 Unauthorized' } } });
  const failed = workspace.selectedAgenticRun();
  const outcome = view.renderOutcome(failed);
  assert.match(outcome, /연결 설정/, 'an accepted run that later fails HTTP 401 must offer connection settings');
  assert.match(outcome, /원래 지시로 재시도/, 'a complete original input must have an explicit retry action');
  assert.doesNotMatch(view.renderOutcome({ ...failed, error: 'ENOENT: file unavailable', statusDetail: 'failed' }),
    /연결 설정/, 'a missing file must not be classified as a provider connection failure');
  assert.match(view.renderOutcome({ ...failed, error: 'provider failed', statusDetail: 'failed',
    errorDetails: { status: 'failed', errorDetails: { status: 'failed', statusCode: 403 } } }), /연결 설정/,
    'a provider response status must remain actionable inside retained error details');

  composer.setText('보낼 필요가 없는 다음 초안');
  composer.addAttachment(composer.beginAttachment(), { ...file, clientId: 'draft', name: 'draft.txt' });
  state.agenticModel = 'changed-default';
  await Promise.all([controller.recoverRun(id, 'retry'), controller.recoverRun(id, 'retry')]);
  assert.equal(requests.length, 2, 'repeated recovery activation must produce exactly one new run');
  assert.notEqual(requests[1].runId, id);
  assert.equal(requests[1].rawPrompt, '/plan 원래 지시');
  assert.equal(requests[1].threadId, 'thread');
  assert.equal(requests[1].workspaceId, 'project');
  assert.equal(requests[1].model, 'original');
  assert.match(requests[1].userContent[0].text, /원문 전체/);
  assert.equal(requests[1].attachments[0].name, 'source.txt');
  assert.equal(state.agenticTaskDraft, '보낼 필요가 없는 다음 초안');
  assert.equal(state.agenticAttachments[0].name, 'draft.txt');
  controller.handleRunEvent({ workspaceId: 'project', threadId: 'thread', runId: requests[1].runId, sequence: 1,
    event: { type: 'run_terminal', output: { ok: true, status: 'completed' } } });

  const historical = { runId: 'old', workspace_id: 'project', thread_id: 'other', model: 'pinned',
    raw_prompt: '/review 이전 지시', prompt: '이전 지시', status: 'failed', error: 'ECONNREFUSED',
    attachments: [{ kind: 'image', name: 'diagram.png', path: 'attachments/chat/example.png' },
      { kind: 'text', name: 'missing.txt', preview: '일부', textLength: 20000 }] };
  state.agenticRunning = false;
  state.agenticRuns.unshift(historical);
  workspace.selectRun(historical.runId);
  assert.match(view.renderOutcome(historical), /원래 지시 불러오기/);
  await controller.recoverRun(historical.runId, 'restore');
  assert.equal(requests.length, 2, 'incomplete recovery must wait for user review');
  assert.equal(state.agenticTaskDraft, '/review 이전 지시');
  assert.equal(state.agenticAttachments.length, 1);
  assert.equal(state.agenticAttachments[0].dataUrl, 'data:image/png;base64,AQID');
  assert.match(state.agenticComposerNotice, /missing\.txt/);
  composer.setText('편집 중인 새 내용');
  await controller.recoverRun(historical.runId, 'restore');
  assert.equal(state.agenticTaskDraft, '편집 중인 새 내용');
  assert.equal(state.agenticAttachments.length, 1, 'repeated restore must not duplicate attachments');
  workspace.selectRun(id);
  assert.equal(state.agenticTaskDraft, '보낼 필요가 없는 다음 초안', 'switching back must preserve the first draft');
  await controller.recoverRun(historical.runId, 'retry');
  assert.equal(requests.length, 2, 'a stale outcome must not send from another thread');

  workspace.selectRun(historical.runId);
  historical.attachments.pop();
  let release;
  readImage = () => new Promise(resolve => { release = resolve; });
  const late = controller.recoverRun(historical.runId, 'retry');
  workspace.selectRun(id);
  release({ dataUrl: 'data:image/png;base64,AQID' });
  await late;
  assert.equal(requests.length, 2, 'a delayed image read must not send after switching threads');
  assert.equal(state.agenticTaskDraft, '보낼 필요가 없는 다음 초안');
  workspace.selectRun(historical.runId);
  composer.setText('');
  composer.removeAttachment(state.agenticAttachments[0].clientId);
  readImage = async () => { throw new Error('missing saved image'); };
  await controller.recoverRun(historical.runId, 'retry');
  assert.equal(requests.length, 2, 'a missing stored image must not result in a text-only retry');
  assert.match(state.agenticComposerNotice, /diagram\.png/);
  assert.equal(state.agenticTaskDraft, '/review 이전 지시');
  assert.equal(state.agenticAttachments.length, 0);

  const older = { ...historical, runId: 'older', model: 'superseded', attachments: [], raw_prompt: '', prompt: '계획 작성',
    agentic_command: { command: 'plan', token: '/plan', source: 'slash' } };
  state.agenticRuns.push(older);
  workspace.selectRun(older.runId);
  composer.setText('');
  assert.match(view.renderOutcome(older), /원래 지시 불러오기/, 'a conflicting thread model must require review');
  await controller.recoverRun(older.runId, 'retry');
  assert.equal(requests.length, 2, 'recovery must not send with a model different from the thread lock');
  assert.match(state.agenticComposerNotice, /모델/);
  assert.equal(state.agenticTaskDraft, '/plan 계획 작성', 'retained slash commands must survive legacy prompt restoration');
  const unknown = { ...older, runId: 'no-attachments-record', model: 'pinned', attachments: undefined };
  state.agenticRuns.unshift(unknown);
  workspace.selectRun(unknown.runId);
  composer.setText('');
  await controller.recoverRun(unknown.runId, 'restore');
  assert.equal(requests.length, 2);
  assert.match(state.agenticComposerNotice, /첨부 목록/);
  state.agenticRuns.unshift({ runId: 'question', threadId: 'other', workspaceId: 'project', status: 'completed',
    events: [{ type: 'codex_user_input', output: { kind: 'question' } }] });
  historical.attachments = [];
  workspace.selectRun(historical.runId);
  composer.setText('');
  assert.match(view.renderOutcome(historical), /원래 지시 불러오기/, 'an old instruction must not be sent as the answer to a pending question');
  await controller.recoverRun(historical.runId, 'retry');
  assert.equal(requests.length, 2);
  assert.match(state.agenticComposerNotice, /질문/);
  async function pendingRetry() {
    workspace.selectRun(id);
    let dispatched, rejectStart;
    const started = new Promise(resolve => { dispatched = resolve; });
    api.startAgenticRun = payload => {
      dispatched(payload.runId);
      return new Promise((_resolve, reject) => { rejectStart = reject; });
    };
    const finished = controller.recoverRun(id, 'retry');
    const runId = await Promise.race([started, finished.then(() => { throw new Error('the retry did not dispatch'); })]);
    return { runId, rejectStart, finished };
  }
  const firstRejection = await pendingRetry();
  workspace.selectRun(historical.runId);
  assert.equal(state.agenticThreadId, 'other', 'opening another conversation must move its composer while a start request is pending');
  assert.equal(state.agenticRunning, false, 'the selected conversation must derive its own busy state');
  firstRejection.rejectStart(new Error('rejected before acceptance'));
  await firstRejection.finished;
  assert.equal(state.agenticSelectedRunId, historical.runId, 'late rejection must preserve the selected conversation');
  assert.equal(state.agenticRuns.find(row => row.runId === firstRejection.runId)?.status, 'failed');
  const anotherRejection = await pendingRetry();
  await workspace.applyAgenticWorkspaceSelection({ id: 'project-b' }, { event: false });
  composer.setText('다른 프로젝트 초안');
  state.agenticRuns = [{ runId: 'current-b', workspaceId: 'project-b', threadId: state.agenticThreadId, status: 'running' }];
  state.agenticRunId = state.agenticSelectedRunId = 'current-b';
  state.agenticRunning = state.agenticCanceling = true;
  anotherRejection.rejectStart(new Error('late rejection after project switch'));
  await anotherRejection.finished;
  assert.equal(state.agenticRuns.length, 1, 'late rejection leaked a failed run into another workspace');
  assert.equal(state.agenticRunId, 'current-b');
  assert.equal(state.agenticRunning && state.agenticCanceling, true);
  assert.equal(state.agenticTaskDraft, '다른 프로젝트 초안');
  console.log(JSON.stringify({ ok: true, checks: ['accepted 401 and settings route', 'original payload and model',
    'draft preservation', 'historical attachments', 'pending question', 'stale read and late rejection'] }));
}

main().catch(error => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
