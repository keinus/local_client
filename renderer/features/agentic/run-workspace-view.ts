function createAgenticRunWorkspaceView(dependencies: any = {}) {
  const { state, transcript, esc, escAttr, formatNumber } = dependencies;
  const {
    latestAgenticTodoOutput, agenticTodosFromOutput, agenticTodoEvidenceText,
    agenticTodoStatusTone, agenticTodoStatusLabel, agenticCurrentActivity,
    agenticRunEventList, agenticRunTranscriptSegments,
    agenticIsStepActivitySegment, agenticSegmentTitle, agenticSegmentSummary
  } = transcript;

  function agenticTodoProgress(run) {
    const output = latestAgenticTodoOutput(run);
    const todos = agenticTodosFromOutput(output);
    const completed = todos.filter((todo) => String(todo?.status || '') === 'completed').length;
    const total = todos.length;
    return { completed, total, label: total ? `${completed}/${total} 완료` : '계획 없음', todos };
  }

  function elapsedLabel(milliseconds) {
    const seconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
    const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
    const remaining = String(seconds % 60).padStart(2, '0');
    return `${hours}:${minutes}:${remaining}`;
  }

  function agenticRunPresentation(run, nowMs = Date.now()) {
    const activity = agenticCurrentActivity(run);
    const progress = agenticTodoProgress(run);
    const startedMs = Date.parse(run?.startedAt || run?.createdAt || '');
    const terminalMs = Date.parse(run?.completedAt || run?.updatedAt || '');
    const active = ['running', 'waiting_approval'].includes(String(activity.status || ''));
    const endMs = active ? Number(nowMs) : terminalMs;
    return {
      status: String(activity.status || 'idle'),
      activitySource: String(activity.source || ''),
      statusLabel: String(activity.runLabel || '대기'),
      tone: String(activity.tone || 'subtle'),
      activityLabel: String(activity.activityLabel || '대기 중'),
      todoCompleted: progress.completed,
      todoTotal: progress.total,
      todoLabel: progress.label,
      elapsedLabel: elapsedLabel(Number.isFinite(startedMs) && Number.isFinite(endMs) ? endMs - startedMs : 0),
      live: active
    };
  }

  function agenticApprovalPresentation(row) {
    const request = row?.request && typeof row.request === 'object' ? row.request : {};
    const operation = String(row?.operation || row?.toolName || row?.tool || request.tool || '').toLowerCase();
    const args = row?.arguments && typeof row.arguments === 'object'
      ? row.arguments
      : request.input && typeof request.input === 'object'
        ? request.input
        : {};
    const purpose = /terminal|process|command/.test(operation)
      ? '명령 실행'
      : /write|patch|file/.test(operation)
        ? '파일 변경'
        : /git/.test(operation)
          ? 'Git 작업'
          : '도구 실행';
    const command = String(args.command || args.path || row?.summary || row?.request || operation || '요청 내용 없음');
    const scope = String(row?.cwd || args.cwd || args.workdir || state.agenticWorkspaceRootLabel || '현재 workspace');
    const lowRisk = /read|search|list|get/.test(operation);
    return {
      purpose,
      command,
      scope,
      riskLabel: lowRisk ? '낮음' : '확인 필요',
      riskTone: lowRisk ? 'good' : 'warning',
      reason: lowRisk
        ? '읽기 범위를 확인한 뒤 계속합니다.'
        : 'workspace에 변경 또는 실행 영향이 있어 승인이 필요합니다.'
    };
  }

  function renderAgenticRunHeader(context: any = {}) {
    const run = context.run && typeof context.run === 'object' ? context.run : null;
    const presentation = agenticRunPresentation(run);
    const title = String(context.runTitle || run?.prompt || run?.task || '새 Agentic 작업').trim();
    return `
      <header class="agentic-run-header" data-agentic-run-header tabindex="-1">
        <div class="agentic-run-title">
          <h2>${esc(title)}</h2>
        </div>
        <div class="agentic-run-state">
          <span class="agentic-run-announcement" role="status" aria-live="polite">
            <span class="pill ${escAttr(presentation.tone)}" data-agentic-run-status-label data-agentic-run-status="${escAttr(presentation.status)}">${esc(presentation.statusLabel)}</span>
            <span data-agentic-current-activity data-agentic-activity-source="${escAttr(presentation.activitySource)}">${esc(presentation.activityLabel)}</span>
          </span>
          <span data-agentic-todo-progress>${esc(presentation.todoLabel)}</span>
          <time data-agentic-elapsed>${esc(presentation.elapsedLabel)}</time>
        </div>
        <div class="agentic-run-toolbar">
          <button id="agenticTaskInboxToggle" type="button" class="secondary slim-btn agentic-history-trigger" data-agentic-task-inbox-toggle aria-controls="agenticTaskInbox" aria-expanded="${state.agenticTaskInboxOpen}">작업</button>
          <button id="agenticInspectorToggle" type="button" class="secondary slim-btn agentic-drawer-trigger" data-agentic-inspector-toggle aria-controls="agenticWorkInspector" aria-expanded="${state.agenticWorkInspectorOpen}">작업 상태</button>
          ${context.cancelable ? '<button type="button" class="secondary slim-btn danger" id="cancelAgenticRunBtn">중지</button>' : ''}
        </div>
      </header>
    `;
  }

  function renderAgenticCenterTabs(context: any = {}) {
    const selected = ['conversation', 'changes', 'activity'].includes(String(state.agenticCenterView || ''))
      ? String(state.agenticCenterView)
      : 'conversation';
    const centerViews = [
      ['conversation', '대화', 'agenticConversationPanel'],
      ['changes', `변경 ${formatNumber(Number(context.changedFiles || 0))}`, 'agenticChangesPanel'],
      ['activity', `활동 ${formatNumber(Number(context.activityCount || 0))}`, 'agenticActivityPanel']
    ];
    return `
      <div class="agentic-center-bar">
        <div class="agentic-center-tabs" data-agentic-center-tabs role="tablist" aria-label="실행 보기">
          ${centerViews.map(([view, label, panelId]) => `
            <button id="agenticCenterTab-${view}" type="button" role="tab"
              data-agentic-center-view="${view}" aria-controls="${panelId}"
              aria-selected="${selected === view}" tabindex="${selected === view ? '0' : '-1'}">${esc(label)}</button>
          `).join('')}
        </div>
        ${context.toolsHtml && selected === 'conversation' ? `<div class="agentic-center-tools">${context.toolsHtml}</div>` : ''}
      </div>
    `;
  }

  function renderAgenticActivityView(run) {
    const rows = agenticRunTranscriptSegments(run)
      .filter((segment) => agenticIsStepActivitySegment(segment));
    return `
      <div class="agentic-activity-view" data-agentic-activity-view>
        ${rows.length ? rows.map((segment) => `
          <article class="agentic-activity-row" data-agentic-activity-kind="${escAttr(segment.kind || '')}">
            <span class="agentic-activity-marker" aria-hidden="true"></span>
            <div><strong>${esc(agenticSegmentTitle(segment))}</strong><p>${esc(agenticSegmentSummary(segment))}</p></div>
          </article>
        `).join('') : '<p class="empty-note">표시할 활동이 없습니다.</p>'}
      </div>
    `;
  }

  function renderAgenticTodoInspector(run) {
    const progress = agenticTodoProgress(run);
    const presentation = agenticRunPresentation(run);
    const expanded = state.agenticInspectorSections?.todos !== false;
    return `
      <section class="agentic-todo-inspector" data-agentic-todo-inspector data-agentic-run-status="${escAttr(presentation.status)}">
        <header class="agentic-section-head">
          <div><p class="eyebrow">WORK PLAN</p><h3>작업 계획</h3></div>
          <button type="button" class="agentic-inspector-section-toggle" data-agentic-inspector-section="todos" aria-expanded="${expanded}">${esc(progress.label)}</button>
        </header>
        <div class="agentic-todo-list" data-agentic-todo-visible-count="${progress.total}" data-agentic-todo-total-count="${progress.total}" ${expanded ? '' : 'hidden'}>
          ${progress.todos.length ? progress.todos.map((todo) => {
            const status = String(todo?.status || 'pending');
            const evidence = agenticTodoEvidenceText(todo);
            const title = esc(todo?.content || todo?.title || '');
            const stateLabel = esc(agenticTodoStatusLabel(todo));
            const tone = escAttr(agenticTodoStatusTone(todo));
            const statusAttr = escAttr(status);
            if (evidence || status === 'completed') {
              return `
                <details class="agentic-todo-row ${tone}" data-agentic-todo-status="${statusAttr}">
                  <summary><span class="agentic-todo-summary"><span class="agentic-todo-state">${stateLabel}</span><strong class="agentic-todo-content">${title}</strong></span></summary>
                  ${evidence ? `<small class="agentic-todo-evidence">${esc(evidence)}</small>` : '<small class="agentic-todo-evidence missing">완료 근거 없음</small>'}
                </details>
              `;
            }
            return `
              <article class="agentic-todo-row ${tone}" data-agentic-todo-status="${statusAttr}">
                <span class="agentic-todo-state">${stateLabel}</span><strong class="agentic-todo-content">${title}</strong>
              </article>
            `;
          }).join('') : '<p class="empty-note">아직 작업 계획이 없습니다.</p>'}
        </div>
      </section>
    `;
  }

  return {
    agenticTodoProgress,
    agenticRunPresentation,
    agenticApprovalPresentation,
    renderAgenticRunHeader,
    renderAgenticCenterTabs,
    renderAgenticActivityView,
    renderAgenticTodoInspector
  };
}

module.exports = { createAgenticRunWorkspaceView };
