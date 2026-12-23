/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const root = path.resolve(__dirname, '..', '..');
const { createAgenticComposerState } = loadRendererModule(root, 'renderer/features/agentic/composer-state.ts');
const preferences = new Map();
const { createAgenticWorkspace } = loadRendererModule(root, 'renderer/features/agentic/workspace.ts', {
  localStorage: { getItem: key => preferences.get(key), setItem: (key, value) => preferences.set(key, value),
    removeItem: key => preferences.delete(key) }
});

function openEditor(api: any = null, reconnectProject = undefined) {
  const state: any = { agenticWorkspaceId: '', agenticThreadId: 'initial', agenticTaskDraft: '', agenticAttachments: [], agenticRuns: [] };
  const composer = createAgenticComposerState({ state, getAppApi: api ? () => api : undefined });
  const workspace = createAgenticWorkspace({
    state, composerState: composer, getAppApi: () => api, reconnectProject, render() {}, resetOutputScrollState() {},
    transcript: { agenticRunIdValue: (run) => run?.runId || '', agenticRunThreadId: (run) => run?.threadId || '',
      agenticRunWorkspaceId: (run) => run?.workspaceId || '', mergeAgenticRunPreservingLocal: (run) => run },
    modelService: { defaultAgenticModelId: () => 'model', agenticCapableModelRecords: () => [{ id: 'model' }, { id: 'second-model' }] },
    refreshApprovals: async () => {}, refreshGit: async () => {}, agenticEventIpcSequence: () => 0,
    storage: { loadStoredAgenticWorkspaceId: () => 'project-a', saveStoredAgenticWorkspaceId() {}, saveStoredAgenticThreadId() {} }
  });
  return { state, composer, workspace };
}

async function checkConversationCache(kind) {
  let revision = '1';
  let archived = false;
  let details = 0;
  let release;
  let gate = Promise.resolve();
  const row = id => ({ workspaceId: id, threadId: 'thread-' + id, runId: 'run-' + id,
    status: 'completed', updatedAt: revision });
  const { state, workspace } = openEditor({
    async readAgenticDrafts({ workspaceId }) { return { activeThreadId: 'thread-' + workspaceId, drafts: [] }; },
    async listAgenticRuns({ workspaceId, historyIndex }) {
      if (!historyIndex) await gate;
      if (archived && !historyIndex) return { hasMore: true, runs: [{ ...row('recent'), summaryOnly: true }] };
      return { runs: [{ ...row(workspaceId), summaryOnly: true }] };
    },
    async getAgenticRun({ workspaceId }) {
      details++;
      return { run: { ...row(workspaceId), finalText: workspaceId + revision } };
    }
  });
  for (const id of ['a', 'b']) {
    await workspace.applyAgenticWorkspaceSelection({ id, kind, connectionState: 'connected' });
    await workspace.refreshAgenticRuns();
  }
  gate = new Promise<void>(resolve => { release = resolve; });
  archived = true;
  const returning = workspace.projectAction('a', 'open');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(workspace.selectedAgenticRun()?.finalText, 'a1', 'show cached ' + kind + ' conversation before list returns');
  release();
  await returning;
  assert.equal(details, 2, 'unchanged conversation should reuse its details');
  revision = '2';
  await workspace.projectAction('b', 'open', 'run-b');
  assert.equal(workspace.selectedAgenticRun()?.finalText, 'b2');
  assert.equal(details, 3, 'changed archived conversation should refresh its details');
  archived = false;
  gate = new Promise<void>(resolve => { release = resolve; });
  const late = workspace.projectAction('a', 'open');
  await new Promise(resolve => setImmediate(resolve));
  gate = Promise.resolve();
  await workspace.projectAction('b', 'open');
  release();
  await late;
  assert.equal(workspace.selectedAgenticRun()?.finalText, 'b2');
}

async function checkSshProjects() {
  const disconnected = [];
  const reconnects = [];
  const reads = [];
  const api = {
    async reconnectAgenticWorkspace(options) {
      reconnects.push({ ...options });
      return { connection: { state: 'connected' } };
    },
    async disconnectAgenticWorkspace({ workspaceId }) { disconnected.push(workspaceId); },
    async listAgenticRuns({ workspaceId }) { reads.push(workspaceId); return { runs: [] }; }
  };
  const { state, composer, workspace } = openEditor(api, record => sheet.chooseRecent(record));
  const { createAgenticHistoryView } = loadRendererModule(root, 'renderer/features/agentic/history-view.ts');
  const view = createAgenticHistoryView({ state, composerState: composer, esc: String, escAttr: String });
  for (const id of ['a', 'b']) {
    await workspace.applyAgenticWorkspaceSelection({
      id, kind: 'ssh', targetLabel: 'host-' + id, rootLabel: '/srv/app', displayName: 'app', connectionState: 'connected'
    });
    composer.setText('draft-' + id);
  }
  assert.deepEqual(disconnected, [], 'switching projects must keep idle SSH connections');
  const html = view.renderAgenticHistoryList();
  assert.equal(html.match(/data-agentic-project-action="remove"/g)?.length, 2);
  for (const id of ['a', 'b']) {
    assert(html.includes('data-project-id="' + id + '"') && html.includes('host-' + id));
    await workspace.projectAction(id, 'open');
    assert.equal(state.agenticWorkspaceId, id);
    assert.equal(state.agenticTaskDraft, 'draft-' + id);
  }
  const { createAgenticSshConnectionSheet } = loadRendererModule(root, 'renderer/features/agentic/ssh-connection-sheet.ts');
  const sheet = createAgenticSshConnectionSheet({
    state, workspace, getAppApi: () => api, render() {},
    refreshRuns: workspace.refreshAgenticRuns, async refreshGit() {}, async refreshApprovals() {}
  });
  await sheet.workspaceAction('disconnect');
  assert.deepEqual(disconnected, ['b']);
  reads.length = 0;
  await workspace.projectAction('a', 'open');
  assert(!reads.includes('b'));
  sheet.handleConnectionState({ workspaceId: 'b', state: 'connected' });
  assert.equal(state.agenticProjects.get('b').record.connectionState, 'connected');
  sheet.handleConnectionState({ workspaceId: 'b', state: 'disconnected' });
  assert.equal(state.agenticProjects.get('b').record.connectionState, 'disconnected');
  assert.equal(state.agenticWorkspaceConnectionState, 'connected');
  assert.deepEqual(reconnects, []);
  await workspace.projectAction('b', 'open');
  assert.deepEqual(reconnects, [{ workspaceId: 'b', reuseConnection: true }]);
  assert.equal(state.agenticWorkspaceId, 'b');
  assert.equal(state.agenticWorkspaceConnectionState, 'connected');
  assert.equal(state.agenticTaskDraft, 'draft-b');
  assert.equal(state.agenticSshFlow.open, false);
  const records = [...state.agenticProjects.values()].map(project => ({ ...project.record }));
  state.agenticRunning = true;
  await workspace.projectAction('b', 'remove');
  assert.match(view.renderAgenticHistoryList(), /실행 중인 작업을 먼저/);
  assert.deepEqual(disconnected, ['b']);
  state.agenticRunning = false;
  await workspace.projectAction('b', 'remove');
  assert.deepEqual(disconnected, ['b', 'b']);
  assert.equal(state.agenticWorkspaceId, 'a');
  assert.equal(state.agenticTaskDraft, 'draft-a');
  assert.doesNotMatch(view.renderAgenticHistoryList(), /data-project-id="b"/);
  const reopened = openEditor({ ...api, listAgenticWorkspaces: async () => ({ workspaces: records }) });
  await reopened.workspace.restoreAgenticWorkspaceSelection();
  assert.deepEqual([...reopened.state.agenticProjects.keys()], ['a']);
  await workspace.applyAgenticWorkspaceSelection(records[1]);
  assert.equal(state.agenticTaskDraft, 'draft-b');
  assert.equal(preferences.size, 0);
  sheet.handleConnectionState({ workspaceId: 'a', state: 'disconnected' });
  await workspace.projectAction('a', 'remove');
  assert.equal(state.agenticWorkspaceId, 'b');
  assert.deepEqual(disconnected, ['b', 'b']);
  await workspace.projectAction('b', 'remove');
  assert.deepEqual(disconnected, ['b', 'b', 'b']);
  assert.equal(state.agenticWorkspaceId, '');
  assert.equal(state.agenticProjects.size, 0);
  assert.equal(state.agenticTaskDraft, '');
  await workspace.applyAgenticWorkspaceSelection(records[0]);
  await workspace.applyAgenticWorkspaceSelection(records[1]);
  const disconnect = api.disconnectAgenticWorkspace;
  api.disconnectAgenticWorkspace = async () => { throw new Error('disconnect failed'); };
  await workspace.projectAction('a', 'remove');
  assert.equal(state.agenticProjects.has('a'), true);
  assert.match(view.renderAgenticHistoryList(), /연결을 해제하지 못했습니다/);
  api.disconnectAgenticWorkspace = disconnect;
  await workspace.projectAction('a', 'remove');
  assert.equal(state.agenticWorkspaceId, 'b');
  assert.equal(state.agenticTaskDraft, 'draft-b');
  assert.equal(state.agenticProjects.has('a'), false);
  assert.equal(disconnected.at(-1), 'a');
  preferences.clear();
}

async function checkWorkspaceReopen() {
  const calls = [];
  const remote = openEditor({
    listAgenticWorkspaces: async () => ({ workspaces: [{ id: 'project-a', kind: 'ssh', connectionState: 'disconnected' }] }),
    readAgenticDrafts: async () => {
      calls.push('read');
      return { activeThreadId: 'saved', drafts: [{ threadId: 'saved', text: 'remote draft', attachments: [] }] };
    },
    saveAgenticDraft: async () => { calls.push('write'); },
    listAgenticRuns: async () => { calls.push('history'); return { runs: [] }; }
  });
  await remote.workspace.restoreAgenticWorkspaceSelection();
  assert.equal(remote.state.agenticWorkspaceId, 'project-a');
  assert.deepEqual(calls, [], 'startup must not access disconnected SSH storage');
  remote.state.agenticWorkspaceConnectionState = 'connected';
  await remote.workspace.refreshAgenticRuns({ restoreDraft: true });
  assert.equal(remote.state.agenticTaskDraft, 'remote draft');
  assert.deepEqual(calls, ['read', 'history']);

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
  assert.match(composer.storageStatus(), /저장 중/, 'fast acknowledgements must not toggle the status on every keystroke');
  composer.setText('최신 입력 중');
  const latest = finishWrite;
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.match(composer.storageStatus(), /저장 중/, 'a delayed success must not replace a newer pending write');
  latest.resolve();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.match(composer.storageStatus(), /저장됨/);
  slowRead({ activeThreadId: 'old', drafts: [] });
  assert.equal(await first, false);
  assert.equal(state.agenticWorkspaceId, 'fast');
  assert.equal(state.agenticTaskDraft, '최신 입력 중', 'late read replaced a different project');
}

async function checkReloadDuringSubmission() {
  const workspaceId = 'reload';
  const threadId = 'a';
  const token = 'writer/0000000000000001';
  const stored = { activeThreadId: threadId, drafts: [
    { threadId, token, text: '이미 보낸 질문', attachments: [] },
    { threadId: 'b', token: 'sibling', text: '다른 대화의 초안', attachments: [] }
  ] };
  const accepted = { workspaceId, threadId, draftToken: 'writer/0000000000000002', savedDraftToken: '' };
  const api = { readAgenticDrafts: async () => stored, saveAgenticDraft: async () => {} };
  const editor = openEditor(api);
  await editor.workspace.applyAgenticWorkspaceSelection({ id: workspaceId });
  editor.composer.activate('b');
  editor.composer.acceptStoredDraft(accepted);
  assert.equal(editor.state.agenticTaskDraft, '다른 대화의 초안');
  editor.composer.activate(threadId);
  assert.equal(editor.state.agenticTaskDraft, '', 'acceptance after a reload must clear the matching restored revision');
  editor.composer.setText('새로 쓴 질문');
  editor.composer.acceptStoredDraft(accepted);
  assert.equal(editor.state.agenticTaskDraft, '새로 쓴 질문', 'late acceptance must keep a newer local edit');
  let finishRead;
  const loading = openEditor({ ...api, readAgenticDrafts: () => new Promise(resolve => { finishRead = resolve; }) });
  const pending = loading.workspace.applyAgenticWorkspaceSelection({ id: workspaceId });
  loading.composer.acceptStoredDraft(accepted);
  finishRead(stored);
  await pending;
  assert.equal(loading.state.agenticTaskDraft, '', 'an overlapping store read must not restore an already submitted revision');
}

async function checkPortableDrafts() {
  const { createAgenticDraftStore, createWorkspaceAgenticDraftStore } = require('../src/agentic/draftStore');
  const { openAgenticWorkspaceHistory } = require('../src/agentic/workspaceHistory');
  const { openAgenticSessionDb } = require('../src/agentic/sessionDb');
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
    // A pre-model portable database can still migrate directly to workspace history.
    const legacy = openAgenticSessionDb(dataRoot);
    legacy.exec(`CREATE TABLE agentic_drafts (workspace_id TEXT NOT NULL, thread_id TEXT NOT NULL, token TEXT NOT NULL,
      prompt TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (workspace_id, thread_id));
      CREATE TABLE agentic_draft_selection (workspace_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL);
      CREATE TABLE agentic_draft_attachments (workspace_id TEXT NOT NULL, thread_id TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (workspace_id, thread_id), FOREIGN KEY (workspace_id, thread_id) REFERENCES agentic_drafts ON DELETE CASCADE);
      INSERT INTO agentic_drafts VALUES ('legacy', 'old-thread', 'old-token', '이전 초안', 1);
      INSERT INTO agentic_draft_selection VALUES ('legacy', 'old-thread');`);
    legacy.close();
    const repo = path.join(dataRoot, 'workspace');
    fs.mkdirSync(repo);
    const openHistory = id => openAgenticWorkspaceHistory({ id, root: repo });
    const files = createWorkspaceAgenticDraftStore(dataRoot, openHistory);
    const migrated = await files.read('legacy');
    assert.equal(migrated.drafts[0].text, '이전 초안');
    await files.save({ workspaceId: 'legacy', threadId: 'old-thread', token: 'model-update', model: 'second-model', text: '이전 초안' });
    const reopened = createWorkspaceAgenticDraftStore(dataRoot, openHistory);
    assert.equal((await reopened.read('legacy')).drafts[0].model, 'second-model', 'workspace draft model must survive a restart');
    const fileApi = {
      readAgenticDrafts: ({ workspaceId }) => reopened.read(workspaceId),
      saveAgenticDraft: input => reopened.save(input)
    };
    const fileEditor = openEditor(fileApi);
    await fileEditor.workspace.applyAgenticWorkspaceSelection({ id: 'legacy' });
    fileEditor.composer.activate('model-only');
    fileEditor.composer.setModel('second-model');
    await reopened.drain();
    const restored = openEditor(fileApi);
    await restored.workspace.applyAgenticWorkspaceSelection({ id: 'legacy' });
    assert.equal(restored.state.agenticThreadId, 'model-only');
    assert.equal(restored.state.agenticTaskDraft, '');
    assert.equal(restored.state.agenticModel, 'second-model', 'an unsent model choice must restore even before typing a prompt');
    assert.deepEqual(store.read('project-a'), { activeThreadId: '', drafts: [] }, 'a fresh portable data directory starts empty');
    let editor = openEditor(api);
    await editor.workspace.restoreAgenticWorkspaceSelection();
    editor.workspace.startNewAgenticConversation();
    const taskId = editor.state.agenticThreadId;
    editor.composer.setModel('second-model');
    assert.equal(editor.composer.listDrafts().find(row => row.threadId === taskId)?.model, 'second-model', 'an explicit model choice belongs to its unsent conversation');
    const longText = '줄바꿈을 보존합니다.\n'.repeat(14000);
    editor.composer.setText(longText);
    const op = editor.composer.beginAttachment();
    const source = 'full attachment content '.repeat(200) + 'END';
    const image = 'data:image/png;base64,iVBORw0KGgo=';
    editor.composer.addAttachment(op, { clientId: 'src', kind: 'text', name: 'source.txt', text: source, preview: 'full', textLength: source.length });
    editor.composer.addAttachment(op, { clientId: 'img', kind: 'image', id: 'deadbeef', name: 'picture.png', mime: 'image/png', path: 'attachments/chat/picture.png', dataUrl: image, thumbnailDataUrl: image });
    await editor.workspace.applyAgenticWorkspaceSelection({ id: 'project-b' });
    editor.composer.activate(taskId);
    assert.notEqual(editor.state.agenticModel, 'second-model', 'model leaked to a different project with the same thread ID');
    editor.composer.setText('같은 대화 ID의 다른 프로젝트');
    store.close();
    store = createAgenticDraftStore(dataRoot);
    editor = openEditor(api);
    await editor.workspace.restoreAgenticWorkspaceSelection();
    assert.equal(editor.state.agenticThreadId, taskId, 'startup selected unrelated history over the active unsent task');
    assert.equal(editor.state.agenticModel, 'second-model', 'startup lost the model for a restored unsent draft');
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
    assert(!editor.composer.listDrafts().some(row => row.threadId === taskId), 'a sent model-only shell lingered in draft history');
    assert.equal(store.read('project-a').drafts.length, 1, 'optimistic dispatch must keep the draft until the main process accepts');
    assert.equal(editor.composer.restoreSubmitted(saved), true, 'pre-accept failure restores the original prompt and both attachments');
    assert.equal(editor.composer.listDrafts().find(row => row.threadId === taskId)?.model, 'second-model', 'a failed submission lost the chosen draft model');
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
  await checkReloadDuringSubmission();
  await checkSshProjects();
  await checkConversationCache('ssh');
  await checkConversationCache('local');
  await checkWorkspaceReopen();
  await checkStorageFailuresAndRaces();
  await checkPortableDrafts();
  const state: any = { agenticWorkspaceId: 'project-a', agenticThreadId: 'task-a', agenticTaskDraft: '', agenticAttachments: [], agenticDraftsByContext: {}, agenticRuns: [] };
  const composer = createAgenticComposerState({ state });
  composer.setText('작업 A 초안');
  const operation = composer.beginAttachment();
  const pending = { key: operation.key, action: 'steer' };
  composer.changeAttachmentPending(operation.key, 1);
  composer.setFollowUpSubmission(operation.key, pending);
  composer.activate('task-b');
  assert.equal(state.agenticTaskDraft, '');
  assert.equal(state.agenticAttachmentPendingCount, 0);
  assert.equal(state.agenticFollowUpSubmission, null);
  composer.setText('작업 B 초안');
  assert.equal(composer.addAttachment(operation, { clientId: 'one', kind: 'text', name: 'a.txt', text: 'A' }), true);
  assert.equal(state.agenticAttachments.length, 0, 'late attachment crossed task boundary');
  composer.activate('task-a');
  assert.equal(state.agenticAttachmentPendingCount, 1);
  assert.equal(state.agenticFollowUpSubmission, pending);
  assert.equal(state.agenticTaskDraft, '작업 A 초안');
  assert.equal(state.agenticAttachments.length, 1);
  const original = composer.snapshot();
  composer.setText('수정된 A');
  assert.equal(composer.clearSubmitted(original), false, 'old send cleared newer draft');
  const submitted = composer.snapshot();
  composer.activate('task-b');
  const b = composer.keyFor();
  composer.changeAttachmentPending(b, 1);
  composer.setFollowUpSubmission(b, { key: b, action: 'queue' });
  composer.changeAttachmentPending(operation.key, -1);
  composer.setFollowUpSubmission(operation.key, null);
  assert.equal(state.agenticAttachmentPendingCount, 1, 'completion of A attachment must not release B attachment');
  assert.equal(state.agenticFollowUpSubmission.key, b, 'completion of A follow-up must not release B submission');
  composer.changeAttachmentPending(b, -1);
  composer.setFollowUpSubmission(b, null);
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
  state.agenticRuns[1].status = 'running';
  state.agenticRunning = true;
  workspace.selectRun('run-a');
  assert.equal(state.agenticSelectedRunId, 'run-a');
  assert.equal(state.agenticRunId, 'run-a');
  assert.equal(state.agenticThreadId, 'task-a', 'opening another task must move the active composer');
  assert.equal(state.agenticTaskDraft, '');
  assert.equal(state.agenticRunning, false, 'a background run must leave the focused conversation writable');
  workspace.selectRun('run-b');
  assert.equal(state.agenticRunning, true);
  assert.equal(state.agenticTaskDraft, '작업 B 초안');
  workspace.startNewAgenticConversation();
  const newId = state.agenticThreadId;
  assert.notEqual(newId, 'task-b', 'a new conversation must open while B is running');
  workspace.startNewAgenticConversation();
  assert.equal(state.agenticThreadId, newId, 'repeated creation must reuse an untouched empty conversation');
  assert.equal(state.agenticTaskDraft, '');
  assert(composer.listDrafts().some((row) => row.threadId === 'task-b'));
  composer.setText('아직 실행하지 않은 작업');
  workspace.startNewAgenticConversation();
  assert(workspace.selectDraft(newId));
  assert.equal(state.agenticTaskDraft, '아직 실행하지 않은 작업');
  assert.equal(state.agenticRunId, '');
  console.log(JSON.stringify({ ok: true, checks: ['task/workspace isolation', 'late attachment ownership', 'submission revision', 'history execution target', 'background execution while switching',
    'draft-only history', 'blank conversation reuse', 'model choice across workspace and SQLite restarts', 'legacy draft migration', 'long text and both attachment types',
    'project and archived task reopening', 'failed storage and out-of-order replies', 'accepted draft cleanup across a renderer reload'] }));
}
main().catch((error) => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
