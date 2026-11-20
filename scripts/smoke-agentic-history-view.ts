/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const { installElectronMock } = require('./smoke-agentic-ipc-local');

const repoRoot = path.resolve(__dirname, '..', '..');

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
    const composer = createAgenticComposerState({ state });
    let releaseIndex, releaseDetail;
    let indexGate = new Promise<void>(resolve => { releaseIndex = resolve; });
    let detailGate = Promise.resolve();
    let indexRequests = 0;
    let failIndex = true;
    const api = {
      async listAgenticRuns(p) {
        if (p.historyIndex) {
          indexRequests++;
          await indexGate;
          if (failIndex) throw new Error('index read failed');
        }
        return invoke('list-runs', p);
      },
      async getAgenticRun(p) { await detailGate; return invoke('get-run', p); }
    };
    const workspace = createAgenticWorkspace({ state, composerState: composer, getAppApi: () => api, render() {},
      resetOutputScrollState() {}, agenticEventIpcSequence: () => 0,
      transcript: { agenticRunIdValue: run => run?.runId || '', agenticRunThreadId: run => run?.threadId || '',
        agenticRunWorkspaceId: run => run?.workspaceId || '', mergeAgenticRunPreservingLocal: run => run },
      modelService: { defaultAgenticModelId: () => 'model', agenticCapableModelRecords: () => [] },
      storage: { saveStoredAgenticThreadId() {}, saveStoredAgenticWorkspaceId() {} } });
    const view = createAgenticHistoryView({ state, composerState: composer, esc: String, escAttr: String,
      runIdValue: run => run.runId, runTitle: run => run.prompt, runTimeLabel: String,
      runPresentation: run => ({ status: run.status, statusLabel: run.status === 'failed' ? '실패' : '완료' }) });
    await workspace.refreshAgenticRuns({ autoSelect: false });
    assert.equal(state.agenticRuns.length, 100);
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
    workspace.selectRun('saved-100');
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
    state.agenticRunning = true;
    assert.equal(await workspace.selectRun('saved-0'), true);
    assert.equal(workspace.selectedAgenticRun().finalText, '선택한 실행의 전체 결과');
    assert.equal(workspace.selectedAgenticRun().status, 'failed', 'an interrupted archival record must not become an active execution');
    assert.equal(state.agenticThreadId, 'thread-100');
    assert.equal(state.agenticRunId, 'saved-100');
    assert.equal(state.agenticTaskDraft, '실행 중인 작업의 초안');
    state.agenticRunning = false;
    workspace.selectRun('saved-0');
    assert.equal(state.agenticThreadId, 'thread-0');
    await workspace.refreshAgenticRuns();
    assert.equal(workspace.selectedAgenticRun().runId, 'saved-0', 'a recent-list refresh must preserve the open archived detail');
    workspace.selectRun('saved-100');
    assert.equal(state.agenticTaskDraft, '실행 중인 작업의 초안');

    indexGate = new Promise<void>(resolve => { releaseIndex = resolve; });
    workspace.searchHistory('고유 제목');
    await workspace.applyAgenticWorkspaceSelection(other);
    releaseIndex();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.agenticHistoryIndex, null, 'a late index must not appear in another project');
    assert.doesNotMatch(view.renderAgenticHistoryList(), /saved-0/);
  } finally {
    await lifecycle?.beginShutdown('smoke_complete');
    electron.restore();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function main() {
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
    hasWorkspace: true,
    workspaceTitle: 'local_client',
    newTaskDisabled: false
  });
  assert.match(overlay, /data-agentic-task-search/, 'history search input missing');
  assert.match(overlay, /aria-current="true"/, 'selected history row missing');
  assert.match(overlay, /data-agentic-workspace-actions="history"/, 'history workspace action group missing');
  assert.equal((overlay.match(/data-agentic-workspace-action=/g) || []).length, 2, 'workspace open actions should be directly visible');
  assert.equal((overlay.match(/data-agentic-workspace-picker/g) || []).length, 1, 'workspace picker should be directly visible');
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
  assert.match(emptySearch, /일치하는 작업이 없습니다/, 'filtered history empty state missing');

  projectState.agenticHistoryIndex = [
    ...state.agenticRuns,
    { runId: 'archived', threadId: 'older-thread', prompt: '오래된 고유 제목', status: 'failed' }
  ];
  state.agenticTaskSearchQuery = '고유 제목';
  assert.match(historyView.renderAgenticHistoryList(), /data-agentic-run-id="archived"/,
    'a project-wide title match must be selectable without adding old details to the active run list');
  state.agenticTaskSearchQuery = '찾을 수 없음';
  projectState.agenticHistoryPending = 'index';
  assert.doesNotMatch(historyView.renderAgenticHistoryList(), /일치하는 작업이 없습니다/, 'an unfinished search must not report an empty result');
  projectState.agenticHistoryPending = '';
  projectState.agenticHistoryError = { kind: 'index' };
  assert.match(historyView.renderAgenticHistoryList(), /data-agentic-history-retry/, 'failed history requests must offer a retry');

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
