function createAgenticHistoryView(dependencies: any = {}) {
  const {
    state,
    esc,
    escAttr,
    runIdValue,
    runTitle,
    runTimeLabel,
    runPresentation
  } = dependencies;

  function filterAgenticHistoryRuns(runs: any[] = [], query = '') {
    const needle = String(query || '').trim().toLocaleLowerCase('ko-KR');
    if (!needle) return runs;
    return runs.filter((run) => {
      const presentation = runPresentation(run);
      const haystack = `${runTitle(run)} ${presentation.statusLabel}`.toLocaleLowerCase('ko-KR');
      return haystack.includes(needle);
    });
  }

  function renderAgenticWorkspaceMenu(hasWorkspace, anchor = 'canvas') {
    const normalizedAnchor = anchor === 'history' ? 'history' : 'canvas';
    const open = state.agenticWorkspaceMenuOpen === normalizedAnchor;
    const disabled = hasWorkspace ? '' : ' disabled';
    const descriptionId = `agentic-workspace-menu-description-${normalizedAnchor}`;
    const menuId = `agentic-workspace-menu-${normalizedAnchor}`;
    const unavailableDescription = hasWorkspace ? '' : ` aria-describedby="${descriptionId}"`;
    return `
      <div class="agentic-workspace-menu-shell">
        <button type="button" class="secondary slim-btn agentic-workspace-menu-trigger"
          data-agentic-workspace-menu-toggle="${normalizedAnchor}"
          aria-controls="${menuId}" aria-haspopup="menu" aria-expanded="${open}">더보기</button>
        ${open ? `
          <div id="${menuId}" class="agentic-workspace-menu" role="menu" data-agentic-workspace-menu="${normalizedAnchor}">
            <button type="button" role="menuitem" data-agentic-workspace-action="explorer"${unavailableDescription}${disabled}>탐색기에서 열기</button>
            <button type="button" role="menuitem" data-agentic-workspace-action="vscode"${unavailableDescription}${disabled}>VS Code에서 열기</button>
            <button type="button" role="menuitem" data-agentic-workspace-picker>workspace 변경</button>
            ${hasWorkspace ? '' : `<p id="${descriptionId}" class="sr-only">먼저 workspace를 선택하세요.</p>`}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderAgenticHistoryList() {
    const runs = filterAgenticHistoryRuns(
      Array.isArray(state.agenticRuns) ? state.agenticRuns : [],
      state.agenticTaskSearchQuery
    );
    if (!runs.length) {
      return state.agenticTaskSearchQuery
        ? '<p class="empty-note agentic-history-empty">일치하는 작업이 없습니다.</p>'
        : '<p class="empty-note agentic-history-empty">아직 작업 히스토리가 없습니다.</p>';
    }
    return `<div class="agentic-run-list">${runs.map((run) => {
      const runId = runIdValue(run);
      const selected = String(state.agenticSelectedRunId || '') === runId;
      const presentation = runPresentation(run);
      const timestamp = run.updatedAt || run.completedAt || run.startedAt || run.createdAt || '';
      return `
        <button type="button" class="agentic-run-item${selected ? ' active' : ''}"
          data-agentic-run-id="${escAttr(runId)}"${selected ? ' aria-current="true"' : ''}>
          <span class="agentic-run-item-main"><strong>${esc(runTitle(run))}</strong></span>
          <span class="agentic-run-item-meta">
            <span class="pill ${escAttr(presentation.tone)}">${esc(presentation.statusLabel)}</span>
            <time${timestamp ? ` datetime="${escAttr(timestamp)}"` : ''}>${esc(runTimeLabel(timestamp))}</time>
          </span>
        </button>
      `;
    }).join('')}</div>`;
  }

  function renderAgenticHistoryOverlay(context: any = {}) {
    const open = state.agenticTaskInboxOpen === true;
    const workspaceControl = context.hasWorkspace
      ? `<strong title="${escAttr(context.workspaceTitle || '')}">${esc(context.workspaceTitle || 'workspace')}</strong>`
      : '<button type="button" class="secondary slim-btn" data-agentic-workspace-picker>workspace 선택</button>';
    return `
      <aside id="agenticTaskInbox" class="panel agentic-task-inbox${open ? ' is-open' : ''}"
        data-agentic-task-inbox aria-label="작업 히스토리" aria-hidden="${open ? 'false' : 'true'}"${open ? '' : ' inert'}>
        <header class="agentic-task-inbox-head">
          <h2>작업 히스토리</h2>
          <div class="agentic-task-inbox-actions">
            <button type="button" class="primary slim-btn" id="newAgenticConversationBtn"${context.newTaskDisabled ? ' disabled' : ''}>새 작업</button>
            <button type="button" class="secondary slim-btn" data-agentic-history-close aria-label="작업 히스토리 닫기">닫기</button>
          </div>
        </header>
        <label class="agentic-history-search">
          <span class="sr-only">작업 검색</span>
          <input type="search" value="${escAttr(state.agenticTaskSearchQuery || '')}" placeholder="작업 검색" data-agentic-task-search />
        </label>
        <div class="agentic-history-workspace">${workspaceControl}${renderAgenticWorkspaceMenu(context.hasWorkspace, 'history')}</div>
        <div class="agentic-inbox-runs" data-agentic-history-list>${renderAgenticHistoryList()}</div>
      </aside>
    `;
  }

  return {
    filterAgenticHistoryRuns,
    renderAgenticWorkspaceMenu,
    renderAgenticHistoryList,
    renderAgenticHistoryOverlay
  };
}

module.exports = { createAgenticHistoryView };
