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
      const presentation = runPresentation(run, undefined, runs);
      const haystack = `${runTitle(run)} ${presentation.statusLabel} ${presentation.failedCommandLabel || ''}`.toLocaleLowerCase('ko-KR');
      return haystack.includes(needle);
    });
  }

  const runThreadId = run => String(run.threadId || run.thread_id || '').trim();
  const runTimestamp = run => run.updatedAt || run.updated_at || run.completedAt || run.completed_at
    || run.startedAt || run.started_at || run.createdAt || run.created_at || '';
  const runStart = run => run.startedAt || run.started_at || run.createdAt || run.created_at || runTimestamp(run);

  function groupHistoryConversations(runs) {
    const conversations = new Map();
    for (const run of runs) {
      const threadId = runThreadId(run);
      const key = threadId ? `thread:${threadId}` : `run:${runIdValue(run)}`;
      const conversation = conversations.get(key);
      if (!conversation) {
        conversations.set(key, { threadId, first: run, latest: run, runs: [run] });
        continue;
      }
      conversation.runs.push(run);
      if (runStart(run) <= runStart(conversation.first)) conversation.first = run;
      if (runTimestamp(run) > runTimestamp(conversation.latest)) conversation.latest = run;
    }
    return [...conversations.values()].sort((a, b) => String(runTimestamp(b.latest)).localeCompare(String(runTimestamp(a.latest))));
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
    const recent = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const index = state.agenticHistoryIndex;
    let allRuns = recent;
    if (index) {
      const byId = new Map(recent.map(run => [runIdValue(run), run]));
      const indexedIds = new Set(index.map(row => runIdValue(row)));
      allRuns = [...recent.filter(run => !indexedIds.has(runIdValue(run))), ...index.map(row => byId.get(runIdValue(row)) || row)];
    }
    const query = String(state.agenticTaskSearchQuery || '').trim().toLocaleLowerCase('ko-KR');
    const matchingRunIds = query ? new Set(filterAgenticHistoryRuns(allRuns, query).map(run => runIdValue(run))) : null;
    const matches = groupHistoryConversations(allRuns)
      .filter(conversation => !matchingRunIds || conversation.runs.some(run => matchingRunIds.has(runIdValue(run))));
    const matchingThreads = new Set(matches.map(conversation => conversation.threadId));
    const draftOnly = drafts.filter(draft => !matchingThreads.has(draft.threadId) && (!query || draft.text.toLocaleLowerCase('ko-KR').includes(query)));
    const limit = state.agenticHistoryLimit || 100;
    const conversations = matches.slice(0, limit);
    const needsIndex = query || limit > 100;
    const pending = state.agenticHistoryPending === 'index' && !needsIndex ? '' : state.agenticHistoryPending;
    const error = state.agenticHistoryError?.kind === 'index' && !needsIndex ? null : state.agenticHistoryError;
    const more = matches.length > limit || (!index && state.agenticHistoryHasMore && !query);
    let footer = '';
    if (pending) {
      const label = pending === 'detail' ? '선택한 작업을 여는 중…' : '프로젝트 작업 기록을 불러오는 중…';
      footer = `<p class="empty-note" role="status">${label}</p>`;
    } else if (error) {
      const label = error.kind === 'detail' ? '선택한 작업을 열지 못했습니다.' : '작업 기록을 불러오지 못했습니다.';
      footer = `<p class="empty-note" role="status">${label}</p><button type="button" class="secondary slim-btn" data-agentic-history-retry>다시 시도</button>`;
    } else if (more) {
      footer = '<button type="button" class="secondary slim-btn" data-agentic-history-more>작업 더 보기</button>';
    }
    if (!conversations.length && !draftOnly.length && !footer) {
      return query
        ? '<p class="empty-note agentic-history-empty">일치하는 작업이 없습니다.</p>'
        : '<p class="empty-note agentic-history-empty">아직 작업 히스토리가 없습니다.</p>';
    }
    const today = new Date();
    const todayStart = today.setHours(0, 0, 0, 0);
    const yesterdayStart = new Date(today).setDate(today.getDate() - 1);
    const weekStart = new Date(today).setDate(today.getDate() - (today.getDay() + 6) % 7);
    function historyGroup(day) {
      if (!Number.isFinite(day)) return '날짜 미상';
      if (day === todayStart) return '오늘';
      if (day === yesterdayStart) return '어제';
      if (day > todayStart) return '다른 날짜';
      return day >= weekStart ? '이번 주' : '이전 기록';
    }
    const groups = new Map<string, string[]>(
      ['작성 중', '오늘', '어제', '이번 주', '이전 기록', '다른 날짜', '날짜 미상'].map((group) => [group, []])
    );
    for (const draft of draftOnly) {
      const selected = !state.agenticSelectedRunId && draft.threadId === state.agenticThreadId;
      const title = draft.text.trim().split('\n')[0].slice(0, 100) || '첨부한 새 작업';
      groups.get('작성 중').push(`
        <button type="button" class="agentic-run-item${selected ? ' active' : ''}" data-agentic-history-status="draft"
          data-agentic-draft-thread-id="${escAttr(draft.threadId)}"${selected ? ' aria-current="true"' : ''}${state.agenticRunning ? ' disabled' : ''}>
          <span class="agentic-history-dot" aria-hidden="true"></span>
          <span class="agentic-run-item-main"><strong title="${escAttr(title)}">${esc(title)}</strong></span>
          <span class="agentic-run-item-meta"><span class="pill">초안</span>${draft.attachments.length ? `<span>첨부 ${draft.attachments.length}개</span>` : ''}</span>
        </button>`);
    }
    const selectedRunId = String(state.agenticSelectedRunId || '');
    for (const { threadId, first, latest: run, runs } of conversations) {
      const runId = runIdValue(run);
      const selected = Boolean(selectedRunId) && runs.some(row => runIdValue(row) === selectedRunId);
      const presentation = runPresentation(run, undefined, allRuns);
      const timestamp = runTimestamp(run) || undefined;
      const date = new Date(timestamp);
      const day = new Date(date).setHours(0, 0, 0, 0);
      const group = historyGroup(day);
      const title = runTitle(first);
      const shortTime = group === '오늘' || group === '어제'
        ? date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
        : runTimeLabel(timestamp);
      groups.get(group).push(`
        <button type="button" class="agentic-run-item${selected ? ' active' : ''}"
          data-agentic-run-id="${escAttr(runId)}" data-agentic-history-status="${escAttr(presentation.status)}"${selected ? ' aria-current="true"' : ''}>
          <span class="agentic-history-dot" aria-hidden="true"></span>
          <span class="agentic-run-item-main"><strong title="${escAttr(title)}">${esc(title)}</strong></span>
          <span class="agentic-run-item-meta">
            ${Number.isFinite(day) ? `<time datetime="${date.toISOString()}" title="${escAttr(date.toLocaleString('ko-KR'))}">${esc(shortTime)}</time>` : ''}
            <span class="pill ${escAttr(presentation.tone)}">${esc(presentation.statusLabel)}</span>
            <span class="pill danger" data-agentic-history-command-failure${presentation.failedCommandLabel ? '' : ' hidden'}>${esc(presentation.failedCommandLabel || '')}</span>
            ${drafts.some((draft) => draft.threadId === threadId) ? '<span class="pill">초안 있음</span>' : ''}
          </span>
        </button>
      `);
    }
    return `<div class="agentic-run-list">${Array.from(groups, ([label, rows]) => rows.length
      ? `<section class="agentic-history-group"><h3>${label}</h3>${rows.join('')}</section>` : '').join('')}${footer}</div>`;
  }

  function renderAgenticHistoryOverlay(context: any = {}) {
    const open = context.docked ? !state.agenticHistoryCollapsed : state.agenticTaskInboxOpen === true;
    const identity = workspaceIdentity();
    const workspaceControl = context.hasWorkspace
      ? `<details class="agentic-history-project">
          <summary title="${escAttr(identity.path)}"><span class="agentic-history-project-name">${esc(identity.name)}</span><small class="agentic-history-location">${esc(identity.location)}</small></summary>
          <div class="agentic-project-path" title="${escAttr(identity.path)}">${esc(identity.path)}</div>
          ${renderAgenticWorkspaceActions(true, 'history')}
        </details>`
      : '';
    return `
      <aside id="agenticTaskInbox" class="panel agentic-task-inbox${context.docked ? ' is-docked' : ''}${open ? ' is-open' : ''}"
        data-agentic-task-inbox aria-label="작업 히스토리" aria-hidden="${open ? 'false' : 'true'}"${open ? '' : ' inert'}>
        <header class="agentic-history-brand">
          <img src="assets/app-icon.png" width="38" height="38" alt="">
          <div><strong>개인 기록</strong><small lang="en">Private Archive</small></div>
          <button type="button" class="secondary slim-btn" data-agentic-history-close aria-label="작업 히스토리 닫기" title="작업 기록 닫기"><span aria-hidden="true">×</span></button>
        </header>
        <div class="agentic-task-inbox-head">
          <div class="agentic-task-inbox-actions">
            <button type="button" class="primary slim-btn" id="newAgenticConversationBtn"${context.newTaskDisabled ? ' disabled' : ''}>새 작업</button>
          </div>
        </div>
        <label class="agentic-history-search">
          <span class="sr-only">현재 프로젝트의 작업 제목 또는 상태 검색</span>
          <input type="search" value="${escAttr(state.agenticTaskSearchQuery || '')}" placeholder="프로젝트 작업 검색" data-agentic-task-search />
        </label>
        <nav class="agentic-inbox-runs" data-agentic-history-list aria-label="저장된 작업">${renderAgenticHistoryList()}</nav>
        ${workspaceControl ? `<footer class="agentic-history-workspace">${workspaceControl}</footer>` : ''}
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
