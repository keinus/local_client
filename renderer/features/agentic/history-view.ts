function createAgenticHistoryView(dependencies: any = {}) {
  const {
    state,
    composerState,
    esc,
    escAttr,
    runIdValue,
    runTitle,
    runTimeLabel,
    runPresentation,
    defaultAgenticModelId
  } = dependencies;

  function filterAgenticHistoryRuns(runs: any[] = [], query = '') {
    const needle = String(query || '').trim().toLocaleLowerCase('ko-KR');
    if (!needle) return runs;
    return runs.filter((run) => {
      const presentation = runPresentation(run, undefined, runs);
      const haystack = [runTitle(run), presentation.conversationLabel, presentation.statusLabel].join(' ').toLocaleLowerCase('ko-KR');
      return haystack.includes(needle);
    });
  }

  const runThreadId = run => String(run.threadId || run.thread_id || '').trim();
  const runStart = run => run.startedAt || run.started_at || run.createdAt || run.created_at
    || run.completedAt || run.completed_at || run.updatedAt || run.updated_at || '';

  const runTime = run => run.completedAt || run.completed_at || runStart(run);

  function groupHistoryConversations(runs) {
    const conversations = new Map();
    for (const run of runs) {
      const threadId = runThreadId(run);
      const key = threadId ? `thread:${threadId}` : `run:${runIdValue(run)}`;
      const started = new Date(runStart(run)).getTime() || 0;
      const conversation = conversations.get(key);
      if (!conversation) {
        conversations.set(key, { threadId, first: run, firstStart: started, latest: run, latestStart: started, runs: [run] });
        continue;
      }
      conversation.runs.push(run);
      if (started < conversation.firstStart || (started === conversation.firstStart && runIdValue(run) < runIdValue(conversation.first))) {
        conversation.first = run;
        conversation.firstStart = started;
      }
      if (started > conversation.latestStart || (started === conversation.latestStart && runIdValue(run) > runIdValue(conversation.latest))) {
        conversation.latest = run;
        conversation.latestStart = started;
      }
    }
    return [...conversations.values()].sort((a, b) =>
      (new Date(runTime(b.latest)).getTime() || b.latestStart) -
      (new Date(runTime(a.latest)).getTime() || a.latestStart) ||
      b.latestStart - a.latestStart || runIdValue(b.latest).localeCompare(runIdValue(a.latest)));
  }

  function renderAgenticWorkspaceActions(hasWorkspace, anchor = 'canvas') {
    const normalizedAnchor = anchor === 'history' ? 'history' : 'canvas';
    const itemRole = normalizedAnchor === 'canvas' ? ' role="menuitem"' : '';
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
      <div class="agentic-workspace-quick-actions" role="${itemRole ? 'menu' : 'group'}" aria-label="프로젝트 작업" data-agentic-workspace-actions="${normalizedAnchor}">
        ${remote ? `<span class="pill agentic-ssh-state" data-state="${escAttr(connectionState)}">SSH · Linux · ${esc(connectionLabel)}</span>
        <button type="button"${itemRole} class="secondary slim-btn" data-agentic-ssh-workspace-action="reconnect">재연결</button>
        <button type="button"${itemRole} class="secondary slim-btn" data-agentic-ssh-workspace-action="disconnect">연결 끊기</button>
        <button type="button"${itemRole} class="secondary slim-btn" data-agentic-ssh-workspace-action="mcp">원격 MCP</button>
        <button type="button"${itemRole} class="secondary slim-btn" data-agentic-ssh-workspace-action="logs">로그</button>` : `<button type="button"${itemRole} class="secondary slim-btn" data-agentic-workspace-action="explorer"
          aria-label="탐색기에서 열기" title="탐색기에서 열기"${unavailableDescription}${disabled}>탐색기에서 열기</button>`}
        <button type="button"${itemRole} class="secondary slim-btn" data-agentic-workspace-action="vscode"
          aria-label="VS Code에서 열기" title="VS Code에서 열기"${unavailableDescription}${disabled}>VS Code에서 열기</button>
        <button type="button"${itemRole} class="secondary slim-btn" data-agentic-workspace-picker
          aria-label="프로젝트 변경" title="프로젝트 폴더 변경"${Number(state.agenticAttachmentPendingCount || 0) > 0 ? ' disabled' : ''}>프로젝트 변경</button>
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
    if (!hasWorkspace) return '';
    const identity = workspaceIdentity();
    const open = state.agenticWorkspaceMenuOpen === 'canvas';
    const branch = state.agenticGitStatus?.branch;
    const remote = state.agenticWorkspaceKind === 'ssh';
    return `
      <div class="agentic-run-identity agentic-workspace-menu-shell agentic-workspace-breadcrumb" data-agentic-workspace-breadcrumb>
        <button id="agenticProjectMenuToggle" type="button" class="agentic-project-toggle" data-agentic-workspace-menu-toggle="canvas"
          aria-haspopup="menu" aria-expanded="${open}" aria-controls="agenticProjectMenu" title="${escAttr(identity.path || identity.name)}">
          <strong class="agentic-run-project" data-agentic-project-name>${esc(identity.name)}</strong>${remote ? '<small>SSH</small>' : ''}<span class="sr-only"> 프로젝트 메뉴</span>
        </button>
        <div id="agenticProjectMenu" class="agentic-project-menu" data-agentic-workspace-menu="canvas"${open ? '' : ' hidden'}>
          <div class="agentic-project-location">${esc(identity.location)}${branch ? ` · <span aria-label="Git 브랜치">${esc(branch)}</span>` : ''}</div>
          <div class="agentic-project-path" data-agentic-project-path tabindex="0">${esc(identity.path || '프로젝트 경로 정보 없음')}</div>
          ${renderAgenticWorkspaceActions(true)}
        </div>
      </div>
    `;
  }

  function renderAgenticHistoryList() {
    const projects = state.agenticProjects;
    if (!projects?.size) return renderCurrentHistory();
    const rows = [];
    if (!projects.has(state.agenticWorkspaceId)) rows.push(renderCurrentHistory());
    for (const [id, project] of projects) {
      const current = id === state.agenticWorkspaceId;
      const { displayName, rootLabel } = project.record;
      const remote = project.record.kind === 'ssh';
      const offline = remote && project.record.connectionState !== 'connected';
      const target = remote ? project.record.targetLabel || 'SSH' : '';
      const name = (displayName || rootLabel) + (target ? ' · ' + target : '');
      const runs = current ? state.agenticRuns || [] : project.runs || [];
      const approvals = current ? state.agenticApprovals : project.approvals;
      const waitingIds = new Set((approvals || []).map(row => row.runId || row.run_id).filter(Boolean));
      const waiting = waitingIds.size || runs.some(run => run.status === 'waiting_approval');
      const running = runs.filter(run => run.status === 'running').length;
      const badge = offline ? '재연결' : waiting ? '승인 대기' : running ? `실행 ${running}` : '';
      const attr = `type="button" data-project-id="${escAttr(id)}"`;
      let body = '';
      if (project.expanded) {
        if (offline) body = '<p class="empty-note">프로젝트 이름을 눌러 다시 연결하세요.</p>';
        else if (current) body = renderCurrentHistory();
        else if (project.error) body = '<p class="empty-note">대화를 불러오지 못했습니다.</p>';
        else if (!project.runs) body = '<p class="empty-note">불러오는 중…</p>';
        else {
          const conversations = groupHistoryConversations(runs);
          const visible = project.showAll ? conversations : conversations.slice(0, 5);
          body = visible.map(({ first, latest }) => {
            const title = runTitle(first);
            const status = waitingIds.has(runIdValue(latest)) ? 'waiting_approval' : latest.status;
            return `<button ${attr} class="agentic-run-item" data-agentic-project-action="open" data-project-run="${escAttr(runIdValue(latest))}"
              data-agentic-history-status="${escAttr(status)}" title="${escAttr(title)}">
              <span class="agentic-history-dot" aria-hidden="true"></span><span class="agentic-run-item-main"><strong>${esc(title)}</strong></span>
              ${status === 'waiting_approval' || status === 'running' ? `<span class="agentic-history-detail">${status === 'running' ? '실행 중' : '승인 대기'}</span>` : ''}
            </button>`;
          }).join('') || '<p class="empty-note">아직 대화가 없습니다.</p>';
          if (project.hasMore || conversations.length > visible.length) {
            body += `<button ${attr} class="secondary slim-btn" data-agentic-project-action="more">대화 더 보기</button>`;
          }
        }
      }
      rows.push(`<section class="agentic-project-group">
        <div class="agentic-project-row${current ? ' is-current' : ''}">
          <button ${attr} data-agentic-project-action="toggle" aria-expanded="${project.expanded}" aria-label="${escAttr(name)} 대화 목록">›</button>
          <button ${attr} data-agentic-project-action="open" title="${escAttr(remote ? target + ' · ' + rootLabel : rootLabel)}"><span>${esc(name)}</span>${badge ? `<small>${badge}</small>` : ''}</button>
          <button ${attr} data-agentic-project-action="new" title="새 대화" aria-label="${escAttr(name)} 새 대화">＋</button>
          ${remote ? `<button ${attr} data-agentic-project-action="remove" title="연결 끊고 목록에서 제거 (기록 유지)" aria-label="${escAttr(name)} 목록에서 제거"${project.removing ? ' disabled' : ''}>×</button>` : ''}
        </div>
        ${project.removeError ? `<p class="empty-note" role="alert">${esc(project.removeError)}</p>` : ''}
        ${body ? `<div class="agentic-project-threads">${body}</div>` : ''}
      </section>`);
    }
    return `<div class="agentic-project-tree">${rows.join('')}</div>`;
  }

  function renderCurrentHistory() {
    const drafts = [...(composerState?.listDrafts() || [])];
    const recent = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    const index = state.agenticHistoryIndex;
    let allRuns = recent;
    if (index) {
      const byId = new Map(recent.map(run => [runIdValue(run), run]));
      const indexedIds = new Set(index.map(row => runIdValue(row)));
      allRuns = [...recent.filter(run => !indexedIds.has(runIdValue(run))), ...index.map(row => {
        const live = byId.get(runIdValue(row));
        return live ? { ...row, ...live, model: live.model || row.model, prompt: live.prompt || live.task || row.prompt } : row;
      })];
    }
    const emptyThreadId = state.agenticEmptyThreadId;
    if (state.agenticWorkspaceId && emptyThreadId && !drafts.some(draft => draft.threadId === emptyThreadId)
        && !allRuns.some(run => runThreadId(run) === emptyThreadId)) {
      drafts.unshift({ threadId: emptyThreadId, text: '', attachments: [] });
    }
    const query = String(state.agenticTaskSearchQuery || '').trim().toLocaleLowerCase('ko-KR');
    const matchingRunIds = query ? new Set(filterAgenticHistoryRuns(allRuns, query).map(run => runIdValue(run))) : null;
    const matches = groupHistoryConversations(allRuns)
      .filter(conversation => !matchingRunIds || conversation.runs.some(run => matchingRunIds.has(runIdValue(run))));
    const matchingThreads = new Set(matches.map(conversation => conversation.threadId));
    const draftTitle = draft => draft.text.trim().split('\n')[0].slice(0, 100) || (draft.attachments.length ? '첨부한 새 대화' : '새 대화');
    const draftOnly = drafts.filter(draft => !matchingThreads.has(draft.threadId) &&
      (!query || (draft.text || draftTitle(draft)).toLocaleLowerCase('ko-KR').includes(query)));
    const limit = state.agenticHistoryLimit || 5;
    const conversations = matches.slice(0, Math.max(0, limit - draftOnly.length));
    const needsIndex = query || limit > 5;
    const pending = state.agenticHistoryPending === 'index' && !needsIndex ? '' : state.agenticHistoryPending;
    const error = state.agenticHistoryError?.kind === 'index' && !needsIndex ? null : state.agenticHistoryError;
    const more = matches.length + draftOnly.length > limit || (!index && state.agenticHistoryHasMore && !query);
    let footer = '';
    if (pending) {
      const label = pending === 'detail' ? '선택한 대화를 여는 중…' : '프로젝트 대화를 불러오는 중…';
      footer = `<p class="empty-note" role="status">${label}</p>`;
    } else if (error) {
      const label = error.kind === 'detail' ? '선택한 대화를 열지 못했습니다.' : '대화 목록을 불러오지 못했습니다.';
      footer = `<p class="empty-note" role="status">${label}</p><button type="button" class="secondary slim-btn" data-agentic-history-retry>다시 시도</button>`;
    } else if (more) {
      footer = '<button type="button" class="secondary slim-btn" data-agentic-history-more>대화 더 보기</button>';
    }
    if (!conversations.length && !draftOnly.length && !footer) {
      return query
        ? '<p class="empty-note agentic-history-empty">일치하는 대화가 없습니다.</p>'
        : '<p class="empty-note agentic-history-empty">아직 대화가 없습니다.</p>';
    }
    const today = new Date();
    const todayStart = today.setHours(0, 0, 0, 0);
    const rows: string[] = [];
    for (const draft of draftOnly.slice(0, limit)) {
      const selected = !state.agenticSelectedRunId && draft.threadId === state.agenticThreadId;
      const title = draftTitle(draft);
      const model = draft.model || (selected && state.agenticModel) || defaultAgenticModelId?.() || '모델 미선택';
      rows.push(`
        <button type="button" class="agentic-run-item${selected ? ' active' : ''}" data-agentic-history-status="draft"
          data-agentic-draft-thread-id="${escAttr(draft.threadId)}"${selected ? ' aria-current="true"' : ''} title="${escAttr(title + ' · ' + model)}">
          <span class="agentic-history-dot" aria-hidden="true"></span>
          <span class="agentic-run-item-main"><strong>${esc(title)}</strong></span>
          ${draft.attachments.length ? `<span class="agentic-history-detail">첨부 ${draft.attachments.length}개</span>` : ''}
        </button>`);
    }
    const selectedRunId = String(state.agenticSelectedRunId || '');
    for (const { threadId, first, latest: run, runs } of conversations) {
      const runId = runIdValue(run);
      const selected = Boolean(selectedRunId) && runs.some(row => runIdValue(row) === selectedRunId);
      const presentation = runPresentation(run, undefined, allRuns);
      const status = presentation.conversationStatus || presentation.status;
      const label = presentation.conversationLabel || presentation.statusLabel;
      const outcome = status === 'completed' ? presentation.activityLabel || presentation.statusLabel
        : status === 'rejected' ? presentation.statusLabel : '';
      const detail = outcome !== label && presentation.tone !== 'good' &&
        !['작업 완료', '완료 판정 미확인'].includes(outcome) ? outcome : '';
      const hasDraft = drafts.some(draft => draft.threadId === threadId);
      const showMeta = status !== 'completed' || detail || hasDraft;
      const model = run.model || runs.find(turn => turn.model)?.model || '모델 미상';
      const timestamp = runTime(run) || undefined;
      const date = new Date(timestamp);
      const day = new Date(date).setHours(0, 0, 0, 0);
      const title = runTitle(first);
      const shortTime = day === todayStart
        ? date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
        : date.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
      rows.push(`
        <button type="button" class="agentic-run-item${selected ? ' active' : ''}"
          data-agentic-run-id="${escAttr(runId)}" data-agentic-history-status="${escAttr(status)}"${selected ? ' aria-current="true"' : ''} title="${escAttr(title + ' · ' + model + ' · ' + (outcome || label))}">
          <span class="agentic-history-dot" aria-hidden="true"></span>
          <span class="agentic-run-item-main"><strong>${esc(title)}</strong>
            ${Number.isFinite(day) ? `<time datetime="${date.toISOString()}" title="${escAttr(runTimeLabel(timestamp))}">${esc(shortTime)}</time>` : ''}</span>
          <span class="${showMeta ? 'agentic-run-item-meta' : 'sr-only'}">
            <span class="${status === 'completed' ? 'sr-only' : 'agentic-history-detail'}" data-agentic-history-label>${esc(label)}</span>
            ${detail ? `<span class="agentic-history-detail" title="${escAttr(detail)}">${esc(detail)}</span>` : ''}
            ${hasDraft ? '<span class="agentic-history-detail">초안 있음</span>' : ''}
          </span>
        </button>
      `);
    }
    return `<div class="agentic-run-list">${rows.join('')}${footer}</div>`;
  }

  function renderAgenticHistoryOverlay(context: any = {}) {
    const open = context.hasWorkspace && (context.docked ? !state.agenticHistoryCollapsed : state.agenticTaskInboxOpen === true);
    const identity = workspaceIdentity();
    const workspaceControl = context.hasWorkspace && !context.docked
      ? `<details class="agentic-history-project">
          <summary title="${escAttr(identity.path)}"><span class="agentic-history-project-name">${esc(identity.name)}</span><small class="agentic-history-location">${esc(identity.location)}</small></summary>
          <div class="agentic-project-path" title="${escAttr(identity.path)}">${esc(identity.path)}</div>
          ${renderAgenticWorkspaceActions(true, 'history')}
        </details>`
      : '';
    return `
      <aside id="agenticTaskInbox" class="panel agentic-task-inbox${context.docked ? ' is-docked' : ''}${open ? ' is-open' : ''}"
        data-agentic-task-inbox aria-label="프로젝트 대화 목록" aria-hidden="${open ? 'false' : 'true'}"${open ? '' : ' inert'}>
        <header class="agentic-history-brand">
          <strong>Agentic</strong>
          <button type="button" class="secondary slim-btn" data-agentic-history-close aria-label="대화 목록 닫기" title="대화 목록 닫기"><span class="control-icon icon-close" aria-hidden="true"></span></button>
        </header>
        ${workspaceControl ? `<div class="agentic-history-workspace">${workspaceControl}
          <button type="button" data-agentic-workspace-picker title="프로젝트 추가" aria-label="프로젝트 추가">＋</button></div>` : ''}
        <div class="agentic-task-inbox-head">
          <div class="agentic-task-inbox-actions">
            <button type="button" class="primary slim-btn" id="newAgenticConversationBtn" aria-keyshortcuts="Control+I"${context.hasWorkspace ? '' : ' disabled'}>새 대화</button>
          </div>
        </div>
        <label class="agentic-history-search">
          <span class="sr-only">현재 프로젝트의 대화 제목 또는 상태 검색</span>
          <input type="search" value="${escAttr(state.agenticTaskSearchQuery || '')}" placeholder="대화 검색" data-agentic-task-search aria-keyshortcuts="Control+K" />
        </label>
        ${context.docked ? `<div class="agentic-rail-project"><span>프로젝트</span>
          <button type="button" data-agentic-workspace-picker title="프로젝트 추가" aria-label="프로젝트 추가">＋</button></div>` : ''}
        <nav class="agentic-inbox-runs" data-agentic-history-list aria-label="대화">${renderAgenticHistoryList()}</nav>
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
