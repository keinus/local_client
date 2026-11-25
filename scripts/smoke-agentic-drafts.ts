/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const root = path.resolve(__dirname, '..', '..');
const { createAgenticComposerState } = loadRendererModule(root, 'renderer/features/agentic/composer-state.ts');
const { createAgenticWorkspace } = loadRendererModule(root, 'renderer/features/agentic/workspace.ts');

function openEditor(api: any = null) {
  const state: any = { agenticWorkspaceId: '', agenticThreadId: 'initial', agenticTaskDraft: '', agenticAttachments: [], agenticRuns: [] };
  const composer = createAgenticComposerState({ state, getAppApi: api ? () => api : undefined });
  const workspace = createAgenticWorkspace({
    state, composerState: composer, getAppApi: () => api, render() {}, resetOutputScrollState() {},
    transcript: { agenticRunIdValue: (run) => run?.runId || '', agenticRunThreadId: (run) => run?.threadId || '',
      agenticRunWorkspaceId: (run) => run?.workspaceId || '', mergeAgenticRunPreservingLocal: (run) => run },
    modelService: { defaultAgenticModelId: () => 'model', agenticCapableModelRecords: () => [{ id: 'model' }] },
    refreshApprovals: async () => {}, refreshGit: async () => {}, agenticEventIpcSequence: () => 0,
    storage: { loadStoredAgenticWorkspaceId: () => 'project-a', saveStoredAgenticWorkspaceId() {}, saveStoredAgenticThreadId() {} }
  });
  return { state, composer, workspace };
}

async function checkWorkspaceReopen() {
  const { workspace, composer, state } = openEditor();
  await workspace.applyAgenticWorkspaceSelection({ id: 'project-a' });
  composer.activate('editing-in-a');
  composer.setText('프로젝트 A에서 이어서 작성할 내용');
  await workspace.applyAgenticWorkspaceSelection({ id: 'project-b' });
  composer.activate('editing-in-b');
  composer.setText('프로젝트 B에서 이어서 작성할 내용');
  await workspace.applyAgenticWorkspaceSelection({ id: 'project-a' });
  assert.equal(state.agenticThreadId, 'editing-in-a', 'reopening a project must resume its own last task');
  assert.equal(state.agenticTaskDraft, '프로젝트 A에서 이어서 작성할 내용');
}

async function checkStorageFailuresAndRaces() {
  let finishWrite;
  let slowRead;
  const stored = { activeThreadId: 'initial', drafts: [{ threadId: 'initial', token: 'previous', text: '복원할 초안', updatedAt: 1, attachments: [] }] };
  let canRead = false;
  const api = {
    async readAgenticDrafts({ workspaceId }) {
      if (!canRead) throw new Error('disk unavailable');
      if (workspaceId === 'slow') return new Promise(resolve => { slowRead = resolve; });
      return workspaceId === 'project-a' ? stored : { activeThreadId: '', drafts: [] };
    },
    saveAgenticDraft(input) {
      if (input.active) return Promise.resolve();
      return new Promise((resolve, reject) => { finishWrite = { resolve, reject }; });
    }
  };
  const { workspace, state, composer } = openEditor(api);
  await workspace.applyAgenticWorkspaceSelection({ id: 'project-a' });
  assert.match(composer.storageStatus(), /불러오지 못/);
  assert.notEqual(state.agenticThreadId, 'initial', 'an unread project must not overwrite the existing draft');
  canRead = true;
  await workspace.applyAgenticWorkspaceSelection({ id: 'project-a' });
  assert.equal(state.agenticTaskDraft, '복원할 초안', 'a read retry lost the unchanged original');
  const first = workspace.applyAgenticWorkspaceSelection({ id: 'slow' });
  await workspace.applyAgenticWorkspaceSelection({ id: 'fast' });
  composer.setText('현재 프로젝트 입력');
  assert.match(composer.storageStatus(), /저장 중/);
  finishWrite.reject(new Error('disk full'));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(composer.storageStatus(), /저장하지 못/);
  assert.equal(state.agenticTaskDraft, '현재 프로젝트 입력');
  composer.setText('조금 전 입력');
  const earlier = finishWrite;
  composer.setText('최신 입력');
  finishWrite.resolve();
  await new Promise(resolve => setImmediate(resolve));
  earlier.reject(new Error('outdated completion'));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(composer.storageStatus(), /저장됨/);
  slowRead({ activeThreadId: 'old', drafts: [] });
  assert.equal(await first, false);
  assert.equal(state.agenticWorkspaceId, 'fast');
  assert.equal(state.agenticTaskDraft, '최신 입력', 'late read replaced a different project');
}

async function checkPortableDrafts() {
  const { createAgenticDraftStore } = require('../src/agentic/draftStore');
  const { buildUserMessageContent } = loadRendererModule(root, 'renderer/shared/attachments.ts');
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-draft-smoke-'));
  let store = createAgenticDraftStore(dataRoot);
  const runs = [{ runId: 'older', threadId: 'other-thread', workspaceId: 'project-a', status: 'completed' }];
  const api: any = {
    listAgenticWorkspaces: async () => ({ workspaces: [{ id: 'project-a' }, { id: 'project-b' }] }),
    listAgenticRuns: async () => ({ runs }),
    readAgenticDrafts: async ({ workspaceId }) => store.read(workspaceId),
    saveAgenticDraft: async (input) => store.save(input)
  };
  try {
    assert.deepEqual(store.read('project-a'), { activeThreadId: '', drafts: [] }, 'a fresh portable data directory starts empty');
    let editor = openEditor(api);
    await editor.workspace.restoreAgenticWorkspaceSelection();
    editor.workspace.startNewAgenticConversation();
    const taskId = editor.state.agenticThreadId;
    const longText = '줄바꿈을 보존합니다.\n'.repeat(14000);
    editor.composer.setText(longText);
    const op = editor.composer.beginAttachment();
    const source = 'full attachment content '.repeat(200) + 'END';
    const image = 'data:image/png;base64,iVBORw0KGgo=';
    editor.composer.addAttachment(op, { clientId: 'src', kind: 'text', name: 'source.txt', text: source, preview: 'full', textLength: source.length });
    editor.composer.addAttachment(op, { clientId: 'img', kind: 'image', id: 'deadbeef', name: 'picture.png', mime: 'image/png', path: 'attachments/chat/picture.png', dataUrl: image, thumbnailDataUrl: image });
    await editor.workspace.applyAgenticWorkspaceSelection({ id: 'project-b' });
    editor.composer.activate(taskId);
    editor.composer.setText('같은 대화 ID의 다른 프로젝트');
    store.close();
    store = createAgenticDraftStore(dataRoot);
    editor = openEditor(api);
    await editor.workspace.restoreAgenticWorkspaceSelection();
    assert.equal(editor.state.agenticThreadId, taskId, 'startup selected unrelated history over the active unsent task');
    assert.equal(editor.state.agenticTaskDraft.length, longText.length, 'the full prompt must survive a process restart');
    assert.equal(editor.state.agenticTaskDraft === longText, true);
    const followUp = editor.composer.snapshot();
    const parts = buildUserMessageContent(followUp.text, followUp.attachments);
    assert(parts[0].text.includes(source), 'the preview cannot replace full text at send time');
    assert.equal(parts[1].image_url.url, image, 'the restored image must be sendable');
    assert.equal(followUp.attachments[1].path, 'attachments/chat/picture.png');

    editor.state.agenticFollowUpSubmission = { key: followUp.key, action: 'steer' };
    store.accept('project-a', taskId, followUp.draftToken, followUp.savedDraftToken);
    editor.composer.setText('스티어링 전송 중에 수정한 초안');
    editor.state.agenticFollowUpSubmission = null;
    assert.equal(store.read('project-a').drafts[0].attachments[1]?.dataUrl, image, 'late text edits must retain their attachments after follow-up acceptance');
    const saved = editor.composer.snapshot();

    editor.composer.clearSubmitted(saved);
    assert.equal(store.read('project-a').drafts.length, 1, 'optimistic dispatch must keep the draft until the main process accepts');
    assert.equal(editor.composer.restoreSubmitted(saved), true, 'pre-accept failure restores the original prompt and both attachments');
    const next = editor.composer.snapshot();
    editor.composer.clearSubmitted(next);
    editor.composer.setText('수락을 기다리는 동안 새로 입력한 글');
    store.accept('project-a', taskId, next.draftToken);
    assert.equal(store.read('project-a').drafts[0].text, '수락을 기다리는 동안 새로 입력한 글', 'late acceptance removed newer input');
    assert.equal(store.read('project-a').drafts[0].attachments.length, 0, 'old attachments leaked into a new draft after optimistic dispatch');
    const final = editor.composer.snapshot();
    editor.composer.clearSubmitted(final);
    store.accept('project-a', taskId, final.draftToken);
    assert.equal(store.read('project-a').drafts.length, 0, 'accepted submissions must leave draft history');
    assert.equal(store.read('project-b').drafts[0].text, '같은 대화 ID의 다른 프로젝트');
    const archived = { runId: 'archived', workspaceId: 'project-a', threadId: taskId, status: 'completed', model: 'archived-model' };
    api.listAgenticRuns = async (input) => input.threadScoped
      ? { runs: input.threadId === taskId ? [archived] : [], hasMore: false } : { runs, hasMore: true };
    editor = openEditor(api);
    await editor.workspace.restoreAgenticWorkspaceSelection();
    assert.equal(editor.state.agenticTaskDraft, '');
    assert.equal(editor.state.agenticThreadId, taskId, 'the last blank task should reopen');
    assert.equal(editor.state.agenticSelectedRunId, 'archived', 'a restored task outside the recent history page lost its conversation');
    assert.equal(editor.state.agenticModel, 'archived-model');
    editor.composer.setText('마지막으로 저장된 문구');
    await new Promise(resolve => setImmediate(resolve));
    api.saveAgenticDraft = async () => { throw new Error('temporary save failure'); };
    editor.composer.setText('실행하기 직전에 수정한 문구');
    await new Promise(resolve => setImmediate(resolve));
    const unsaved = editor.composer.snapshot();
    assert.match(editor.composer.storageStatus(), /저장하지 못/);
    store.accept('project-a', taskId, unsaved.draftToken, unsaved.savedDraftToken);
    assert.equal(store.read('project-a').drafts.length, 0, 'an accepted run left an older acknowledged draft after the last edit failed to save');
    let acknowledge;
    api.saveAgenticDraft = (input) => {
      store.save(input);
      return new Promise(resolve => { acknowledge = resolve; });
    };
    editor.composer.setText('저장 확인이 늦게 도착한 이전 입력');
    api.saveAgenticDraft = async () => { throw new Error('disk full'); };
    editor.composer.setText('입력 즉시 실행');
    const immediate = editor.composer.snapshot();
    store.accept('project-a', taskId, immediate.draftToken, immediate.savedDraftToken);
    acknowledge();
    assert.equal(store.read('project-a').drafts.length, 0, 'late acknowledgements cannot leave a sent draft behind');

    api.listAgenticRuns = async () => ({ runs: [{ runId: 'queued-background', threadId: 'another-thread', workspaceId: 'project-a', status: 'running' }] });
    await editor.workspace.refreshAgenticRuns({ autoSelect: false });
    assert.equal(editor.state.agenticThreadId, taskId);
    assert.equal(editor.state.agenticRunning, false, 'a queue starting in another thread must not block this composer');
    assert(editor.workspace.selectRun('queued-background'));
    assert.equal(editor.state.agenticThreadId, 'another-thread');
    assert.equal(editor.state.agenticRunId, 'queued-background');
    assert.equal(editor.state.agenticRunning, true, 'opening the background run must enable its live actions');
  } finally {
    store.close();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

async function main() {
  await checkWorkspaceReopen();
  await checkStorageFailuresAndRaces();
  await checkPortableDrafts();
  const state: any = { agenticWorkspaceId: 'project-a', agenticThreadId: 'task-a', agenticTaskDraft: '', agenticAttachments: [], agenticDraftsByContext: {}, agenticRuns: [] };
  const composer = createAgenticComposerState({ state });
  composer.setText('작업 A 초안');
  const operation = composer.beginAttachment();
  composer.activate('task-b');
  assert.equal(state.agenticTaskDraft, '');
  composer.setText('작업 B 초안');
  assert.equal(composer.addAttachment(operation, { clientId: 'one', kind: 'text', name: 'a.txt', text: 'A' }), true);
  assert.equal(state.agenticAttachments.length, 0, 'late attachment crossed task boundary');
  composer.activate('task-a');
  assert.equal(state.agenticTaskDraft, '작업 A 초안');
  assert.equal(state.agenticAttachments.length, 1);
  const original = composer.snapshot();
  composer.setText('수정된 A');
  assert.equal(composer.clearSubmitted(original), false, 'old send cleared newer draft');
  const submitted = composer.snapshot();
  composer.activate('task-b');
  assert.equal(composer.clearSubmitted(submitted), true);
  assert.equal(state.agenticTaskDraft, '작업 B 초안');
  assert.equal(composer.addAttachment(operation, { clientId: 'late', name: 'late.txt', kind: 'text' }), false, 'cleared draft accepted stale attachment');
  assert.equal(composer.restoreSubmitted(submitted), true, 'failed submission was not restored');
  composer.activate('task-a');
  assert.equal(state.agenticTaskDraft, '수정된 A');
  const failedAgain = composer.snapshot();
  composer.clearSubmitted(failedAgain);
  composer.setText('다음 실행을 위한 새 초안');
  assert.equal(composer.restoreSubmitted(failedAgain), false, 'failed send overwrote next draft');
  composer.setText('');
  composer.removeAttachment('one');
  composer.activate('task-b', 'project-b');
  assert.equal(state.agenticTaskDraft, '', 'workspace drafts leaked');
  composer.activate('task-b', 'project-a');
  assert.equal(state.agenticTaskDraft, '작업 B 초안');

  state.agenticRuns = [{ runId: 'run-a', threadId: 'task-a', status: 'completed' }, { runId: 'run-b', threadId: 'task-b', status: 'completed' }];
  state.agenticRunId = 'run-b';
  state.agenticSelectedRunId = 'run-b';
  const workspace = createAgenticWorkspace({
    state, composerState: composer,
    transcript: { agenticRunIdValue: (run) => run?.runId || '', agenticRunThreadId: (run) => run?.threadId || '', agenticRunWorkspaceId: () => 'project-a', agenticInputBlocked: () => state.agenticRunning },
    modelService: { defaultAgenticModelId: () => 'test-model', agenticCapableModelRecords: () => [{ id: 'test-model' }] },
    storage: { saveStoredAgenticThreadId() {} }, getAppApi: () => ({}), render() {}, resetOutputScrollState() {}
  });
  workspace.selectRun('run-a');
  assert.equal(state.agenticThreadId, 'task-a', 'idle history did not switch execution target');
  assert.equal(state.agenticTaskDraft, '');
  workspace.selectRun('run-b');
  assert.equal(state.agenticTaskDraft, '작업 B 초안');
  state.agenticRunning = true;
  workspace.selectRun('run-a');
  assert.equal(state.agenticSelectedRunId, 'run-a');
  assert.equal(state.agenticRunId, 'run-b');
  assert.equal(state.agenticThreadId, 'task-b', 'preview moved the running task target');
  assert.equal(state.agenticTaskDraft, '작업 B 초안');
  state.agenticRunning = false;
  workspace.startNewAgenticConversation();
  const newId = state.agenticThreadId;
  assert.equal(state.agenticTaskDraft, '');
  assert(composer.listDrafts().some((row) => row.threadId === 'task-b'));
  composer.setText('아직 실행하지 않은 작업');
  workspace.startNewAgenticConversation();
  assert(workspace.selectDraft(newId));
  assert.equal(state.agenticTaskDraft, '아직 실행하지 않은 작업');
  assert.equal(state.agenticRunId, '');
  console.log(JSON.stringify({ ok: true, checks: ['task/workspace isolation', 'late attachment ownership', 'submission revision', 'history execution target', 'running preview',
    'draft-only history', 'SQLite restart with long text and both attachment types', 'project and archived task reopening', 'failed storage and out-of-order replies', 'accepted draft cleanup'] }));
}
main().catch((error) => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
