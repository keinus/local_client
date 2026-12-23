/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const { installElectronMock } = require('./smoke-agentic-ipc-local');

const repoRoot = path.resolve(__dirname, '..', '..');

function checkConcurrentConversations() {
  const { createAgenticHistoryView } = loadRendererModule(repoRoot, 'renderer/features/agentic/history-view.ts');
  const { createAgenticTranscript } = loadRendererModule(repoRoot, 'renderer/features/agentic/transcript.ts');
  const { createAgenticRunWorkspaceView } = loadRendererModule(repoRoot, 'renderer/features/agentic/run-workspace-view.ts');
  const sharedEvents = loadRendererModule(repoRoot, 'renderer/shared/agentic-events.ts');
  const start = (minute) => new Date(Date.UTC(2026, 10, 1, 9, minute)).toISOString();
  const question = { requestId: 'choice', questions: [{ id: 'file', question: '어느 파일을 검토할까요?', options: [] }] };
  const older: any = { runId: 'older', threadId: 'a', prompt: '', startedAt: start(1), status: 'running',
    events: [{ type: 'todo_snapshot', output: { todos: [{ content: '로그 확인', status: 'in_progress' }] } }] };
  const latest = { runId: 'latest', threadId: 'b', model: 'model-b', prompt: '검토할 자료 선택', startedAt: start(2), status: 'running',
    events: [{ type: 'codex_user_input_requested', output: question }] };
  const state: any = { agenticWorkspaceId: 'project', agenticRunning: true, agenticRuns: [older, latest],
    agenticHistoryIndex: [{ ...older, prompt: '먼저 시작한 작업', model: 'model-a', status: 'completed' }],
    agenticThreadId: 'b', agenticSelectedRunId: 'latest', agenticModel: 'default-model' };
  const transcript = createAgenticTranscript({ state, ...sharedEvents, clipConversationText: text => text });
  const runView = createAgenticRunWorkspaceView({ state, transcript, esc: String, escAttr: String, formatNumber: String });
  const view = createAgenticHistoryView({ state, composerState: { listDrafts: () => [
    { threadId: 'draft', text: '작성하던 요청', attachments: [], model: 'draft-model' }
  ] }, esc: String, escAttr: String, runIdValue: transcript.agenticRunIdValue, runTitle: transcript.agenticRunTitle,
    runTimeLabel: transcript.agenticRunTimeLabel, runPresentation: runView.agenticRunPresentation });
  const rowFor = (html, attribute, id) => (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || [])
    .find(row => row.includes(`${attribute}="${id}"`)) || '';
  const runRow = id => rowFor(view.renderAgenticHistoryList(), 'data-agentic-run-id', id);
  const runOrder = () => Array.from(view.renderAgenticHistoryList().matchAll(/data-agentic-run-id="([^"]+)"/g), match => match[1]);
  assert.deepEqual(runOrder(), ['latest', 'older']);
  older.updatedAt = start(3);
  assert.deepEqual(runOrder(), ['latest', 'older'], 'background activity must not move a conversation ahead of a later user turn');
  assert.match(runRow('older'), /model-a/, 'history metadata supplies the model when the live run has none');
  assert.match(runRow('older'), />진행 중</);
  assert.match(runRow('latest'), /aria-current="true"/);
  assert.match(runRow('latest'), />답변 필요</, 'a live Codex question must be visible on its conversation row');
  state.agenticTaskSearchQuery = '답변 필요';
  assert.deepEqual(runOrder(), ['latest'], 'the visible conversation state must also be searchable');
  state.agenticTaskSearchQuery = '';
  const draft = rowFor(view.renderAgenticHistoryList(), 'data-agentic-draft-thread-id', 'draft');
  assert.match(draft, /draft-model/);
  assert.doesNotMatch(draft, /disabled/, 'other conversations must stay selectable during execution');
  const runningDetails = runView.renderAgenticReviewSummary(older);
  assert.match(runningDetails, /로그 확인/);
  assert.match(runView.renderAgenticReviewSummary(latest), /어느 파일을 검토할까요\?/);
  assert.doesNotMatch(runView.renderAgenticReviewSummary(latest), /로그 확인/);
  older.status = 'waiting_approval';
  const approval = { id: 'change', runId: 'older', status: 'pending', operation: 'execute', arguments: { command: 'npm test' } };
  assert.match(runView.renderAgenticReviewSummary(older, [approval]), /npm test/);
  assert.match(runRow('older'), />승인 필요</);
  for (const [status, label] of [['failed', '실패'], ['cancelled', '중지됨'], ['completed', '완료']]) {
    older.status = status;
    assert.ok(runRow('older').includes('>' + label + '<'), 'missing conversation status ' + label);
    assert.deepEqual(runOrder(), ['latest', 'older']);
  }
  older.completedAt = start(3);
  assert.deepEqual(runOrder(), ['older', 'latest'], 'a later finish moves the conversation to the top');
  assert.doesNotMatch(view.renderAgenticHistoryList(), /agentic-history-group|<h3>/);
  assert.ok(runRow('older').includes(`datetime="${start(3)}"`));
  older.completionEvidence = { taskStatus: 'incomplete', checks: [{ exitCode: 1 }] };
  assert.match(runRow('older'), /작업 미완료 · 검증 실패/, 'a finished run must retain the specific verification outcome');
  state.agenticRuns.unshift({ runId: 'follow-up', threadId: 'a', startedAt: start(4), prompt: '후속 요청', status: 'running' });
  older.updatedAt = start(5);
  assert.deepEqual(runOrder(), ['follow-up', 'latest'], 'a later user turn moves its thread; updates to the first turn cannot replace it');
  assert.match(runRow('follow-up'), /먼저 시작한 작업/, 'a new turn keeps the original conversation title');

  state.agenticEmptyThreadId = state.agenticThreadId = 'empty-thread';
  state.agenticSelectedRunId = '';
  const empty = rowFor(view.renderAgenticHistoryList(), 'data-agentic-draft-thread-id', 'empty-thread');
  assert.match(empty, /aria-current="true"/);
  assert.match(empty, /새 대화/);
  assert.match(empty, /default-model/);
  const sidebar = view.renderAgenticHistoryOverlay({ hasWorkspace: true });
  assert.match(sidebar, /id="newAgenticConversationBtn"[^>]*>새 대화</);
  assert.ok(sidebar.indexOf('class="agentic-history-project"') < sidebar.indexOf('id="newAgenticConversationBtn"'),
    'the selected project must introduce its new conversation action and conversation list');
  assert.doesNotMatch(runView.renderAgenticRunHeader({ run: latest }), /data-agentic-new-task|newAgenticConversationBtn/);
}

async function checkArchivedHistory() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-history-search-'));
  const electron = installElectronMock();
  let lifecycle;
  try {
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { saveWorkspaceAgenticRun, workspaceRunDir } = require('../src/agentic/workspaceHistory');
    const { registerIpc } = require('../src/ipc');
    const archiveRoot = path.join(root, 'archive');
    const otherRoot = path.join(root, 'other');
    fs.mkdirSync(archiveRoot);
    fs.mkdirSync(otherRoot);
    const archive = ensureAgenticWorkspace(root, archiveRoot);
    const other = ensureAgenticWorkspace(root, otherRoot);
    saveWorkspaceAgenticRun(otherRoot, { workspaceId: other.id, runId: 'outside', prompt: '오래된 고유 제목' });
    const oldDir = workspaceRunDir(archiveRoot);
    fs.mkdirSync(oldDir, { recursive: true });
    const legacyFile = path.join(oldDir, 'legacy-run.json');
    fs.writeFileSync(legacyFile, JSON.stringify({ version: 1, workspace_id: archive.id, run_id: 'saved-0', thread_id: 'thread-0',
      task: '오래된 고유 제목', final_text: '선택한 실행의 전체 결과', status: 'running', completed_at: '2025-01-01T00:00:00.000Z' }));
    for (let i = 1; i <= 100; i += 1) {
      const at = new Date(Date.UTC(2025, 0, 1, 0, 0, i)).toISOString();
      saveWorkspaceAgenticRun(archiveRoot, { workspaceId: archive.id, threadId: 'thread-' + i, runId: 'saved-' + i,
        prompt: '일반 작업', finalText: '최근 실행의 결과', status: 'completed',
        events: [{ type: 'text_delta', text: 'saved detail' }], startedAt: at, completedAt: at });
    }
    lifecycle = registerIpc({ dataRoot: root, logFile: path.join(root, 'smoke.log'), runtimeState: {}, historyStore: {} });
    const invoke = (name, payload) => electron.handlers.get('agentic:' + name)({}, payload);
    const state: any = { agenticWorkspaceId: archive.id, agenticThreadId: 'draft', agenticRuns: [], agenticAttachments: [], agenticTaskDraft: '' };
    const { createAgenticWorkspace } = loadRendererModule(repoRoot, 'renderer/features/agentic/workspace.ts');
    const { createAgenticComposerState } = loadRendererModule(repoRoot, 'renderer/features/agentic/composer-state.ts');
    const { createAgenticHistoryView } = loadRendererModule(repoRoot, 'renderer/features/agentic/history-view.ts');
    const { createAgenticTranscript } = loadRendererModule(repoRoot, 'renderer/features/agentic/transcript.ts');
    const transcript = createAgenticTranscript({ state });
    const composer = createAgenticComposerState({ state });
    let releaseIndex, releaseDetail;
    let indexGate = new Promise<void>(resolve => { releaseIndex = resolve; });
    let detailGate = Promise.resolve();
    let indexRequests = 0;
    let listRequests = 0;
    let detailRequests = 0;
    let failIndex = true;
    const api = {
      async listAgenticRuns(p) {
        listRequests++;
        if (p.historyIndex) {
          indexRequests++;
          await indexGate;
          if (failIndex) throw new Error('index read failed');
        }
        return invoke('list-runs', p);
      },
      async getAgenticRun(p) { detailRequests++; await detailGate; return invoke('get-run', p); }
    };
    const workspace = createAgenticWorkspace({ state, composerState: composer, getAppApi: () => api, render() {},
      async refreshGit() {}, async refreshApprovals() {},
      resetOutputScrollState() {}, agenticEventIpcSequence: () => 0,
      transcript: { agenticRunIdValue: run => run?.runId || '', agenticRunThreadId: run => run?.threadId || '',
        agenticRunWorkspaceId: run => run?.workspaceId || '', mergeAgenticRunPreservingLocal: run => run },
      modelService: { defaultAgenticModelId: () => 'model', agenticCapableModelRecords: () => [] },
      storage: { saveStoredAgenticThreadId() {}, saveStoredAgenticWorkspaceId() {} } });
    const view = createAgenticHistoryView({ state, composerState: composer, esc: String, escAttr: String,
      runIdValue: run => run.runId, runTitle: run => run.prompt, runTimeLabel: String,
      runPresentation: run => ({ status: run.status, statusLabel: run.status === 'failed' ? '실패' : '완료' }) });
    await workspace.refreshAgenticRuns({ autoSelect: false });
    assert.equal(state.agenticRuns.length, 5);
    assert.equal(indexRequests, 0, 'initial render must not request the full index');
    assert.equal((view.renderAgenticHistoryList().match(/data-agentic-run-id=/g) || []).length, 5);
    assert(state.agenticRuns.every(run => run.summaryOnly && !('events' in run) && !('finalText' in run)));
    assert.equal(detailRequests, 0);
    assert.doesNotMatch(view.renderAgenticHistoryList(), /오래된 고유 제목/);
    assert.match(view.renderAgenticHistoryList(), /data-agentic-history-more/);
    workspace.searchHistory('미완성');
    workspace.searchHistory('고유 제목');
    assert.match(view.renderAgenticHistoryList(), /role="status"/);
    releaseIndex();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(view.renderAgenticHistoryList(), /data-agentic-history-retry/);
    failIndex = false;
    await workspace.retryHistory();
    assert.match(view.renderAgenticHistoryList(), /data-agentic-run-id="saved-0"/,
      'workspace history search must include titles older than the 100 most recent runs');
    assert.doesNotMatch(view.renderAgenticHistoryList(), /data-agentic-run-id="outside"/);
    assert.equal(state.agenticHistoryIndex.length, 101);
    assert.equal(fs.readdirSync(oldDir).length, 101, 'a metadata search must not rewrite archived interrupted runs');
    assert(state.agenticHistoryIndex.every(run => !('events' in run) && !('messages' in run) && !('finalText' in run)));
    workspace.searchHistory('실패');
    assert.match(view.renderAgenticHistoryList(), /오래된 고유 제목/);
    assert.equal(indexRequests, 2, 'typing must reuse the project index');
    workspace.searchHistory('');
    await workspace.showMoreHistory();
    assert.equal((view.renderAgenticHistoryList().match(/data-agentic-run-id=/g) || []).length, 101);
    assert.doesNotMatch(view.renderAgenticHistoryList(), /data-agentic-history-more/);
    saveWorkspaceAgenticRun(archiveRoot, { workspaceId: archive.id, threadId: 'thread-0', runId: 'older-turn',
      prompt: '같은 대화의 이전 요청', finalText: '앞선 대화의 맥락', completedAt: '2024-12-31T23:59:00.000Z' });
    await workspace.refreshAgenticRuns({ autoSelect: false });
    await new Promise(resolve => setImmediate(resolve));
    workspace.searchHistory('같은 대화의 이전 요청');
    await new Promise(resolve => setImmediate(resolve));
    const matchedConversation = view.renderAgenticHistoryList();
    assert.match(matchedConversation, /data-agentic-run-id="saved-0"/,
      'a match on an older prompt must open the most recent turn of that conversation');
    assert.doesNotMatch(matchedConversation, /data-agentic-run-id="older-turn"/);
    composer.activate('thread-0');
    composer.setText('이전 스레드에 남겨 둔 초안');
    composer.activate('draft');
    workspace.searchHistory('남겨 둔 초안');
    assert.match(view.renderAgenticHistoryList(), /data-agentic-draft-thread-id="thread-0"/,
      'indexing an older saved run must not hide a search match on its draft');
    assert.equal(await workspace.selectDraft('thread-0'), true);
    assert.equal(state.agenticSelectedRunId, 'saved-0', 'a draft attached to an archived run must open the saved conversation');
    assert.equal(state.agenticTaskDraft, '이전 스레드에 남겨 둔 초안');
    assert.equal(state.agenticRuns.find(run => run.runId === 'older-turn')?.finalText, '앞선 대화의 맥락',
      'opening an old result must restore nearby full turns from the same archived conversation');
    await workspace.selectRun('saved-100');
    await workspace.refreshAgenticRuns();
    workspace.searchHistory('고유 제목');
    await new Promise(resolve => setImmediate(resolve));

    detailGate = new Promise<void>(resolve => { releaseDetail = resolve; });
    const staleSelection = workspace.selectRun('saved-0');
    workspace.selectRun('saved-100');
    releaseDetail();
    assert.equal(await staleSelection, false, 'an earlier slow click must not displace the latest selection');
    assert.equal(state.agenticSelectedRunId, 'saved-100');
    composer.setText('실행 중인 작업의 초안');
    state.agenticRuns.find(run => run.runId === 'saved-100').status = 'running';
    state.agenticRunning = true;
    assert.equal(await workspace.selectRun('saved-0'), true);
    assert.equal(workspace.selectedAgenticRun().finalText, '선택한 실행의 전체 결과');
    assert.equal(workspace.selectedAgenticRun().status, 'failed', 'an interrupted archival record must not become an active execution');
    assert.equal(state.agenticThreadId, 'thread-0');
    assert.equal(state.agenticRunId, 'saved-0');
    assert.equal(state.agenticTaskDraft, '이전 스레드에 남겨 둔 초안');
    assert.equal(state.agenticRuns.find(run => run.runId === 'saved-100').status, 'running');
    assert.equal(workspace.selectedAgenticRun().startedAt, '2025-01-01T00:00:00.000Z',
      'opening an archived record without a start time must keep its known historical date');
    assert.deepEqual(Array.from(transcript.agenticConversationRuns(), (run: any) => run.runId), ['older-turn', 'saved-0'],
      'switching during another run must show the entire selected conversation');
    await workspace.refreshAgenticRuns();
    assert.equal(workspace.selectedAgenticRun().runId, 'saved-0', 'a recent-list refresh must preserve the open archived detail');
    await workspace.selectRun('saved-100');
    assert.equal(state.agenticTaskDraft, '실행 중인 작업의 초안');

    for (let i = 1; i <= 12; i += 1) {
      const at = new Date(Date.UTC(2024, 11, 30, 0, 0, i)).toISOString();
      saveWorkspaceAgenticRun(archiveRoot, { workspaceId: archive.id, threadId: 'thread-100', runId: 'prior-turn-' + i,
        prompt: '오래된 요청 ' + i, finalText: '이어지는 대화', startedAt: at, completedAt: at });
    }
    await workspace.refreshAgenticRuns({ autoSelect: false });
    saveWorkspaceAgenticRun(archiveRoot, { workspaceId: archive.id, threadId: 'thread-100', runId: 'saved-100',
      status: 'completed', finalText: '기록을 새로 읽은 결과', completedAt: '2025-01-01T00:01:41.000Z' });
    assert.equal(await workspace.selectRun('saved-100'), true);
    assert.equal(workspace.selectedAgenticRun().finalText, '기록을 새로 읽은 결과',
      'recent rows must use the newly read result when opening a conversation');
    assert.equal(state.agenticRuns.filter(run => run.threadId === 'thread-100').length, 13,
      'opening the task from the recent list must restore every turn in that conversation');

    indexGate = new Promise<void>(resolve => { releaseIndex = resolve; });
    await workspace.refreshAgenticRuns({ autoSelect: false });
    workspace.searchHistory('고유 제목');
    await workspace.applyAgenticWorkspaceSelection(other);
    releaseIndex();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.agenticHistoryIndex, null, 'a late index must not appear in another project');
    assert.doesNotMatch(view.renderAgenticHistoryList(), /saved-0/);

    composer.activate('thread-100', archive.id);
    await workspace.applyAgenticWorkspaceSelection(archive, { event: false });
    await workspace.refreshAgenticRuns();
    assert.equal(state.agenticSelectedRunId, 'saved-100');
    assert.equal(state.agenticRuns.filter(run => run.threadId === 'thread-100').length, 13,
      'reopening the workspace must restore all turns of its open conversation');
    await workspace.projectAction(other.id, 'toggle');
    assert.doesNotMatch(view.renderAgenticHistoryList(), /data-project-run="outside"/);
    await workspace.projectAction(other.id, 'toggle');
    assert.match(view.renderAgenticHistoryList(), /data-project-run="outside"/);
    await workspace.projectAction(other.id, 'open', 'outside');
    assert.equal(state.agenticWorkspaceId, other.id);
    assert.equal(state.agenticSelectedRunId, 'outside');
    assert.equal(state.agenticWorkspaceRootLabel, otherRoot);
    await new Promise(resolve => setImmediate(resolve));
    const preview = view.renderAgenticHistoryList();
    assert.equal((preview.match(/data-project-run=/g) || []).length, 5);
    assert.match(preview, /data-agentic-project-action="more"/);
    assert.doesNotMatch(preview, /data-agentic-history-more/);
    const beforeExpand = indexRequests;
    await workspace.projectAction(archive.id, 'more');
    assert.equal(indexRequests, beforeExpand + 1);
    assert.equal((view.renderAgenticHistoryList().match(/data-project-run=/g) || []).length, 101);
    const beforeNew = detailRequests;
    await workspace.projectAction(archive.id, 'new');
    assert.equal(detailRequests, beforeNew);
    composer.setText('보존할 초안');
    const beforeList = listRequests;
    const sidebar = state.agenticRuns;
    assert.equal(workspace.startNewAgenticConversation(), true);
    assert.equal(listRequests, beforeList);
    assert.equal(detailRequests, beforeNew);
    assert.equal(state.agenticRuns, sidebar);
    assert.equal(state.agenticWorkspaceId, archive.id);
    assert.equal(state.agenticSelectedRunId, '');
    assert.equal(state.agenticThreadId, state.agenticEmptyThreadId);
  } finally {
    await lifecycle?.beginShutdown('smoke_complete');
    electron.restore();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function main() {
  checkConcurrentConversations();
  const { createAgenticHistoryView } = loadRendererModule(
    repoRoot,
    'renderer/features/agentic/history-view.ts'
  );
  const state = {
    agenticTaskInboxOpen: true,
    agenticTaskSearchQuery: '관리자',
    agenticWorkspaceMenuOpen: 'history',
    agenticSelectedRunId: 'run-2',
    agenticRuns: [
      {
        runId: 'run-1',
        prompt: 'Agentic 화면을 재설계해',
        status: 'running',
        updatedAt: '2026-08-09T02:24:00.000Z'
      },
      {
        runId: 'run-2',
        prompt: '관리자 설정 화면 개선',
        status: 'completed',
        updatedAt: '2026-08-09T00:10:00.000Z'
      }
    ]
  };
  const historyView = createAgenticHistoryView({
    state,
    esc: (value) => String(value),
    escAttr: (value) => String(value),
    formatNumber: (value) => String(value),
    runIdValue: (run) => String(run?.runId || ''),
    runTitle: (run) => String(run?.prompt || ''),
    runTimeLabel: () => '오늘 09:10',
    runPresentation: (run) => ({
      status: run.status,
      statusLabel: run.status === 'completed' ? '완료' : '실행 중',
      tone: run.status === 'completed' ? 'good' : 'running'
    })
  });

  const filtered = historyView.filterAgenticHistoryRuns(
    state.agenticRuns,
    state.agenticTaskSearchQuery
  );
  assert.equal(filtered.length, 1, 'history title search should return one matching run');
  assert.equal(filtered[0].runId, 'run-2', 'history title search returned the wrong run');

  const overlay = historyView.renderAgenticHistoryOverlay({
    hasWorkspace: true
  });
  assert.match(overlay, /data-agentic-task-search/, 'history search input missing');
  assert.match(overlay, /aria-current="true"/, 'selected history row missing');
  assert.match(overlay, /data-agentic-workspace-actions="history"/, 'history workspace action group missing');
  assert.equal((overlay.match(/data-agentic-workspace-action=/g) || []).length, 2, 'workspace open actions should be directly visible');
  assert.equal((overlay.match(/data-agentic-workspace-picker/g) || []).length, 2, 'drawer must offer project addition alongside the project menu');
  assert.match(overlay, /<\/details>\s*<button[^>]*data-agentic-workspace-picker[^>]*aria-label="프로젝트 추가"/,
    'adding a project must not require expanding the current folder details');
  assert.doesNotMatch(overlay, />더보기</, 'workspace actions should not be hidden behind a more menu');
  assert.match(overlay, /탐색기에서 열기/, 'Explorer workspace action missing');
  assert.match(overlay, /VS Code에서 열기/, 'VS Code workspace action missing');
  assert.match(overlay, /프로젝트 변경/, 'workspace picker action missing');

  const projectState = state as any;
  projectState.agenticWorkspaceRootLabel = 'D:\\study\\local_client\\';
  projectState.agenticWorkspaceDisplayName = '';
  assert.equal(historyView.workspaceIdentity().name, 'local_client', 'Windows folder name fallback');
  assert.equal(historyView.workspaceIdentity().path, 'D:\\study\\local_client\\', 'full selected path should be preserved');
  projectState.agenticWorkspaceRootLabel = '/srv/apps/local_client';
  projectState.agenticWorkspaceDisplayName = '/srv/apps/local_client';
  projectState.agenticWorkspaceKind = 'ssh';
  projectState.agenticWorkspaceTargetLabel = 'dev@build-host';
  assert.equal(historyView.workspaceIdentity().name, 'local_client', 'POSIX path used as displayName should resolve to folder name');
  assert.equal(historyView.workspaceIdentity().location, 'SSH · dev@build-host', 'remote target should be distinguished');
  projectState.agenticWorkspaceDisplayName = '사용자가 정한 프로젝트';
  assert.equal(historyView.workspaceIdentity().name, '사용자가 정한 프로젝트', 'custom project names should be preserved');
  const projectHeader = historyView.renderAgenticProjectHeader(true);
  assert.match(projectHeader, /data-agentic-project-path[^>]*tabindex="0"/, 'full path must be keyboard accessible');
  assert.match(projectHeader, /\/srv\/apps\/local_client/, 'remote full path must be visible');
  assert.doesNotMatch(projectHeader, /data-agentic-workspace-action="explorer"/, 'SSH should keep its remote actions instead of opening a local folder');
  assert.match(projectHeader, /data-agentic-workspace-action="vscode"/, 'SSH projects should retain their VS Code shortcut');

  state.agenticTaskSearchQuery = '찾을 수 없음';
  const emptySearch = historyView.renderAgenticHistoryList();
  assert.match(emptySearch, /일치하는 대화가 없습니다/, 'filtered history empty state missing');

  projectState.agenticHistoryIndex = [
    ...state.agenticRuns,
    { runId: 'archived', threadId: 'older-thread', prompt: '오래된 고유 제목', status: 'failed' }
  ];
  state.agenticTaskSearchQuery = '고유 제목';
  assert.match(historyView.renderAgenticHistoryList(), /data-agentic-run-id="archived"/,
    'a project-wide title match must be selectable without adding old details to the active run list');
  state.agenticTaskSearchQuery = '찾을 수 없음';
  projectState.agenticHistoryPending = 'index';
  assert.doesNotMatch(historyView.renderAgenticHistoryList(), /일치하는 대화가 없습니다/, 'an unfinished search must not report an empty result');
  projectState.agenticHistoryPending = '';
  projectState.agenticHistoryError = { kind: 'index' };
  assert.match(historyView.renderAgenticHistoryList(), /data-agentic-history-retry/, 'failed history requests must offer a retry');

  projectState.agenticHistoryIndex = null;
  projectState.agenticHistoryError = null;
  projectState.agenticTaskSearchQuery = '';
  projectState.agenticRuns[1].threadId = 'admin-thread';
  projectState.agenticRuns.unshift({
    runId: 'admin-follow-up', threadId: 'admin-thread', prompt: '후속 검증 요청', status: 'running',
    updatedAt: '2026-08-09T02:30:00.000Z'
  });
  const grouped = historyView.renderAgenticHistoryList();
  assert.equal((grouped.match(/data-agentic-run-id=/g) || []).length, 2,
    'a follow-up in the same thread must keep a single task entry alongside the separate conversation');
  assert.match(grouped, /data-agentic-run-id="admin-follow-up" data-agentic-history-status="running" aria-current="true"/);
  assert.match(grouped, /관리자 설정 화면 개선/, 'the task keeps the first request title');
  assert.doesNotMatch(grouped, /후속 검증 요청/);
  projectState.agenticTaskSearchQuery = '후속 검증';
  assert.match(historyView.renderAgenticHistoryList(), /data-agentic-run-id="admin-follow-up"/,
    'follow-up prompts must remain searchable under the original task');

  const unavailableActions = historyView.renderAgenticWorkspaceActions(false, 'canvas');
  assert.match(unavailableActions, /disabled/, 'workspace open actions should be disabled without a workspace');
  assert.match(unavailableActions, /먼저 workspace를 선택하세요/, 'disabled workspace actions need an accessible reason');

  await checkArchivedHistory();
  console.log(JSON.stringify({ ok: true, filteredRuns: filtered.length, archivedProjectRuns: 101 }));
}

main().catch(err => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exitCode = 1;
});
