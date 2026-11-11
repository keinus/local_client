function createAgenticHistoryView(dependencies: any = {}) {
  const {
    state,
    composerState,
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

  function renderAgenticWorkspaceActions(hasWorkspace, anchor = 'canvas') {
    const normalizedAnchor = anchor === 'history' ? 'history' : 'canvas';
    const disabled = hasWorkspace ? '' : ' disabled';
    const descriptionId = `agentic-workspace-actions-description-${normalizedAnchor}`;
    const unavailableDescription = hasWorkspace ? '' : ` aria-describedby="${descriptionId}"`;
    const remote = hasWorkspace && state.agenticWorkspaceKind === 'ssh';
    const connectionState = String(state.agenticWorkspaceConnectionState || 'disconnected');
    const connectionLabel = ({
      connected: '연결됨',
      connecting: '연결 중',
      reconnecting: '재연결 중',
      disconnected: '연결 끊김',
      closing: '연결 종료 중',
      closed: '연결 끊김'
    })[connectionState] || connectionState;
    return `
      <div class="agentic-workspace-quick-actions" role="group" aria-label="workspace 작업" data-agentic-workspace-actions="${normalizedAnchor}">
        ${remote ? `<span class="pill agentic-ssh-state" data-state="${escAttr(connectionState)}">SSH · Linux · ${esc(connectionLabel)}</span>
        <button type="button" class="secondary slim-btn" data-agentic-ssh-workspace-action="reconnect">재연결</button>
        <button type="button" class="secondary slim-btn" data-agentic-ssh-workspace-action="disconnect">연결 끊기</button>
        <button type="button" class="secondary slim-btn" data-agentic-ssh-workspace-action="logs">로그</button>` : `<button type="button" class="secondary slim-btn" data-agentic-workspace-action="explorer"
          aria-label="탐색기에서 열기" title="탐색기에서 열기"${unavailableDescription}${disabled}>탐색기</button>`}
        <button type="button" class="secondary slim-btn" data-agentic-workspace-action="vscode"
          aria-label="VS Code에서 열기" title="VS Code에서 열기"${unavailableDescription}${disabled}>VS Code</button>
        <button type="button" class="secondary slim-btn" data-agentic-workspace-picker
          aria-label="프로젝트 변경" title="프로젝트 폴더 변경"${state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 ? ' disabled' : ''}>프로젝트 변경</button>
        ${hasWorkspace ? '' : `<p id="${descriptionId}" class="sr-only">먼저 workspace를 선택하세요.</p>`}
      </div>
    `;
  }

  function workspaceIdentity() {
    const path = String(state.agenticWorkspaceRootLabel || '').trim();
    const displayName = String(state.agenticWorkspaceDisplayName || '').trim();
    const folderName = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
    return {
      name: displayName && displayName !== path ? displayName : folderName || '프로젝트 선택',
      path,
      location: state.agenticWorkspaceKind === 'ssh' ? `SSH · ${state.agenticWorkspaceTargetLabel || '원격 프로젝트'}` : '로컬 프로젝트'
    };
  }

  function renderAgenticProjectHeader(hasWorkspace) {
    const identity = workspaceIdentity();
    return `
      <div class="agentic-workspace-breadcrumb" data-agentic-workspace-breadcrumb aria-label="현재 작업 프로젝트">
        <svg class="agentic-project-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7V4h6l2 3h10v13H3V7Z" /></svg>
        <div class="agentic-workspace-breadcrumb-main">
          <div class="agentic-project-heading"><strong data-agentic-project-name title="${escAttr(identity.name)}">${esc(hasWorkspace ? identity.name : '프로젝트를 선택하세요')}</strong><span class="agentic-project-location">${esc(hasWorkspace ? identity.location : 'Agentic')}</span></div>
          <div class="agentic-project-path" data-agentic-project-path tabindex="0" title="${escAttr(identity.path)}">${esc(hasWorkspace ? identity.path || '프로젝트 경로 정보 없음' : '작업할 폴더를 연결하면 대화를 시작할 수 있습니다.')}</div>
        </div>
        ${renderAgenticWorkspaceActions(hasWorkspace, 'canvas')}
      </div>
    `;
  }

  function renderAgenticHistoryList() {
    const drafts = composerState?.listDrafts() || [];
    const allRuns = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const draftOnly = drafts.filter((draft) => !allRuns.some((run) => String(run.threadId || run.thread_id || '') === draft.threadId))
      .filter((draft) => !state.agenticTaskSearchQuery || draft.text.toLocaleLowerCase('ko-KR').includes(String(state.agenticTaskSearchQuery).toLocaleLowerCase('ko-KR')));
    const runs = filterAgenticHistoryRuns(
      Array.isArray(state.agenticRuns) ? state.agenticRuns : [],
      state.agenticTaskSearchQuery
    );
    if (!runs.length && !draftOnly.length) {
      return state.agenticTaskSearchQuery
        ? '<p class="empty-note agentic-history-empty">일치하는 작업이 없습니다.</p>'
        : '<p class="empty-note agentic-history-empty">아직 작업 히스토리가 없습니다.</p>';
    }
    return `<div class="agentic-run-list">${draftOnly.map((draft) => `
      <button type="button" class="agentic-run-item" data-agentic-draft-thread-id="${escAttr(draft.threadId)}" ${state.agenticRunning ? 'disabled' : ''}>
        <span class="agentic-run-item-main"><strong>${esc(draft.text.trim().split('\n')[0].slice(0, 100) || '첨부한 새 작업')}</strong></span>
        <span class="agentic-run-item-meta"><span class="pill">작성 중</span>${draft.attachments.length ? `<span>첨부 ${draft.attachments.length}개</span>` : ''}</span>
      </button>`).join('')}${runs.map((run) => {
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
            ${drafts.some((draft) => draft.threadId === String(run.threadId || run.thread_id || '')) ? '<span class="pill">초안 있음</span>' : ''}
            <time${timestamp ? ` datetime="${escAttr(timestamp)}"` : ''}>${esc(runTimeLabel(timestamp))}</time>
          </span>
        </button>
      `;
    }).join('')}</div>`;
  }

  function renderAgenticHistoryOverlay(context: any = {}) {
    const open = context.docked ? !state.agenticHistoryCollapsed : state.agenticTaskInboxOpen === true;
    const identity = workspaceIdentity();
    const workspaceControl = context.hasWorkspace
      ? `<details class="agentic-history-project">
          <summary title="${escAttr(identity.path)}">${esc(identity.name)}</summary>
          <div class="agentic-project-path" title="${escAttr(identity.path)}">${esc(identity.path)}</div>
          ${renderAgenticWorkspaceActions(true, 'history')}
        </details>`
      : '<button type="button" class="secondary slim-btn" data-agentic-workspace-picker>프로젝트 선택</button>';
    return `
      <aside id="agenticTaskInbox" class="panel agentic-task-inbox${context.docked ? ' is-docked' : ''}${open ? ' is-open' : ''}"
        data-agentic-task-inbox aria-label="작업 히스토리" aria-hidden="${open ? 'false' : 'true'}"${open ? '' : ' inert'}>
        <header class="agentic-task-inbox-head">
          <h2>Agentic</h2>
          <div class="agentic-task-inbox-actions">
            <button type="button" class="primary slim-btn" id="newAgenticConversationBtn"${context.newTaskDisabled ? ' disabled' : ''}>새 작업</button>
            <button type="button" class="secondary slim-btn" data-agentic-history-close aria-label="작업 히스토리 닫기">닫기</button>
          </div>
        </header>
        <label class="agentic-history-search">
          <span class="sr-only">작업 검색</span>
          <input type="search" value="${escAttr(state.agenticTaskSearchQuery || '')}" placeholder="작업 검색" data-agentic-task-search />
        </label>
        <div class="agentic-history-workspace">${workspaceControl}</div>
        <div class="agentic-inbox-runs" data-agentic-history-list>${renderAgenticHistoryList()}</div>
      </aside>
    `;
  }

  return {
    filterAgenticHistoryRuns,
    workspaceIdentity,
    renderAgenticProjectHeader,
    renderAgenticWorkspaceActions,
    renderAgenticHistoryList,
    renderAgenticHistoryOverlay
  };
}

module.exports = { createAgenticHistoryView };
