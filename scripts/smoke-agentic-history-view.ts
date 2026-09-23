/* eslint-disable no-console */
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

function main() {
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

  const unavailableActions = historyView.renderAgenticWorkspaceActions(false, 'canvas');
  assert.match(unavailableActions, /disabled/, 'workspace open actions should be disabled without a workspace');
  assert.match(unavailableActions, /먼저 workspace를 선택하세요/, 'disabled workspace actions need an accessible reason');

  console.log(JSON.stringify({ ok: true, filteredRuns: filtered.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
