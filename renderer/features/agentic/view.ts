function createAgenticView(dependencies: any = {}) {
  const {
    state,
    transcript,
    transcriptView,
    git,
    workspace,
    modelService,
    esc,
    escAttr,
    formatBytesCompact,
    formatCharsCompact,
    formatNumber,
    focusElementWithoutScroll,
    resizePromptElement,
    conversationFindToolbarHtml,
    CHAT_ATTACHMENT_ACCEPT,
    CHAT_ATTACHMENT_MAX_COUNT
  } = dependencies;
  const {
    agenticCommandToken,
    renderAgenticCommandBadge,
    agenticRunTitle,
    agenticRunTimeLabel,
    agenticRunIdValue,
    agenticRunEventList,
    agenticEventRequiresApproval,
    agenticSegmentDataText,
    agenticTodosFromOutput,
    agenticTodoEvidenceText,
    agenticTodoStatusTone,
    agenticTodoStatusLabel,
    latestAgenticTodoOutput,
    agenticCurrentActivity,
    agenticInputBlocked
  } = transcript;
  const {
    detachMessagesForViewRender: detachAgenticMessagesForViewRender,
    unmountMessages: unmountAgenticMessages,
    renderRunMessagesFromState: renderAgenticRunMessagesFromState,
    renderMessages: renderAgenticMessages,
    bindOutputScroll: bindAgenticOutputScroll
  } = transcriptView;
  const { renderAgenticGitPanel, renderAgenticGitModal } = git;
  const {
    selectedAgenticRun,
    activeAgenticRun,
    agenticRunMatchesCurrentThread,
    agenticTodoPanelRun,
    agenticThreadModel,
    resolveAgenticModelSelection
  } = workspace;
  const { findModelRecord, agenticCapableModelRecords } = modelService;

  const AGENTIC_COMMAND_MENU_ITEMS = Object.freeze([
    { action: 'attach', label: '파일 첨부' },
    { command: 'plan', label: '플랜' },
    { command: 'design', label: '디자인' },
    { command: 'misra', label: 'MISRA' },
    { command: 'review', label: '리뷰' },
    { command: 'debug', label: '디버그' },
    { command: 'delegate', label: '분담' }
  ]);

  function resizePrompt(promptEl = document.getElementById('agenticTaskPrompt')) {
    resizePromptElement(promptEl);
  }

  function renderAgenticAttachmentPreview() {
    const host = document.getElementById('agenticAttachmentPreview');
    const attachBtn = document.getElementById('attachAgenticFileBtn');
    const attachments = Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [];
    if (attachBtn) {
      attachBtn.disabled = state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 || !state.agenticWorkspaceId || attachments.length >= CHAT_ATTACHMENT_MAX_COUNT;
    }
    if (!host) return;
    host.classList.toggle('hidden', !attachments.length);
    if (!attachments.length) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = attachments.map((attachment, index) => {
      const kind = String(attachment?.kind || '') === 'text' ? 'text' : 'image';
      const label = attachment.name || (kind === 'text' ? `Text ${index + 1}` : `Image ${index + 1}`);
      const src = attachment.thumbnailDataUrl || attachment.dataUrl || '';
      const removeId = attachment.clientId || attachment.id || '';
      const detail = kind === 'text'
        ? `${formatBytesCompact(attachment.size)} · ${formatCharsCompact(attachment.textLength)}`
        : attachment.width && attachment.height ? `${attachment.width}x${attachment.height}` : '';
      const media = kind === 'text'
        ? '<span class="chat-attachment-icon" aria-hidden="true">TXT</span>'
        : `<img src="${escAttr(src)}" alt="${escAttr(label)}" />`;
      return `
        <figure class="chat-attachment-chip ${kind === 'text' ? 'text-attachment' : ''}">
          ${media}
          <figcaption>
            <span class="chat-attachment-name" title="${escAttr(label)}">${esc(label)}</span>
            <span class="chat-attachment-size">${esc(detail || attachment.mime || kind)}</span>
          </figcaption>
          <button type="button" class="chat-attachment-remove" data-agentic-attachment-remove="${escAttr(removeId)}" aria-label="Remove attachment">×</button>
        </figure>
      `;
    }).join('');
  }

  function agenticStatusTone(status) {
    const value = String(status || '').toLowerCase();
    if (value === 'completed' || value === 'succeeded' || value === 'success') return 'good';
    if (value === 'running' || value === 'queued' || value === 'pending') return 'info';
    if (value === 'waiting_approval') return 'warning';
    if (value === 'failed' || value === 'error') return 'danger';
    if (value === 'canceled' || value === 'cancelled') return 'warning';
    return 'subtle';
  }


  function renderAgenticCommandMenu(disabled) {
    const isDisabled = disabled === true;
    const open = state.agenticCommandMenuOpen === true && !isDisabled;
    const menu = open ? `
      <div id="agenticCommandMenu" class="agentic-command-menu" role="menu" aria-label="Agentic command menu">
        ${AGENTIC_COMMAND_MENU_ITEMS.map((item) => {
          if (item.action === 'attach') {
            return `<button type="button" role="menuitem" data-agentic-command-menu-action="attach">${esc(item.label)}</button>`;
          }
          const token = agenticCommandToken(item.command);
          return `<button type="button" role="menuitem" data-agentic-command-menu-action="command" data-agentic-command="${escAttr(item.command)}"><span>${esc(item.label)}</span><small>${esc(token)}</small></button>`;
        }).join('')}
      </div>
    ` : '';
    return `
      <button type="button" id="attachAgenticFileBtn" class="composer-attach-btn" title="작업 메뉴" aria-label="작업 메뉴" aria-haspopup="menu" aria-expanded="${open ? 'true' : 'false'}" ${isDisabled ? 'disabled' : ''}>
        <span aria-hidden="true">+</span>
      </button>
      ${menu}
    `;
  }

  function renderAgenticTodoRows(output, options: any = {}) {
    const todos = agenticTodosFromOutput(output);
    if (!todos.length) return '';
    const rawLimit = Number(options?.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : todos.length;
    const visibleTodos = todos.slice(0, limit);
    const hiddenCount = Math.max(0, todos.length - visibleTodos.length);
    const listClasses = [
      'agentic-segment-todos',
      options?.compact ? 'compact' : '',
      hiddenCount ? 'has-more' : ''
    ].filter(Boolean).join(' ');
    return `
      <ul class="${escAttr(listClasses)}" data-agentic-todo-visible-count="${escAttr(visibleTodos.length)}" data-agentic-todo-total-count="${escAttr(todos.length)}">
        ${visibleTodos.map((todo) => {
          const status = String(todo?.status || 'pending').trim() || 'pending';
          const evidence = agenticTodoEvidenceText(todo);
          const completed = status === 'completed';
          const content = String(todo?.content || '');
          return `
            <li class="agentic-todo-row" data-agentic-todo-status="${escAttr(status)}" data-agentic-todo-evidence="${evidence ? 'true' : 'false'}">
              <span class="pill ${agenticTodoStatusTone(todo)}">${esc(agenticTodoStatusLabel(todo))}</span>
              <span class="agentic-todo-copy">
                <span class="agentic-todo-content" title="${escAttr(content)}">${esc(content)}</span>
                ${evidence
                  ? `<span class="agentic-todo-evidence" title="${escAttr(evidence)}">근거: ${esc(evidence)}</span>`
                  : completed ? '<span class="agentic-todo-evidence missing">완료 근거 없음</span>' : ''}
              </span>
            </li>
          `;
        }).join('')}
        ${hiddenCount ? `
          <li class="agentic-todo-more-row" data-agentic-todo-hidden-count="${escAttr(hiddenCount)}">
            <span class="pill">+${esc(formatNumber(hiddenCount))}</span>
            <span class="agentic-todo-more-copy">${esc(`${formatNumber(hiddenCount)} more tasks`)}</span>
          </li>
        ` : ''}
      </ul>
    `;
  }

  function renderAgenticRunList() {
    const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
    if (!runs.length) {
      return '<p class="empty-note">저장된 Agentic 실행 기록이 없습니다.</p>';
    }
    const selected = selectedAgenticRun();
    return `
      <div class="agentic-run-list">
        ${runs.map((run) => {
          const runId = agenticRunIdValue(run);
          const status = String(run?.status || 'completed');
          const active = selected && agenticRunIdValue(selected) === runId;
          const time = agenticRunTimeLabel(run?.completedAt || run?.startedAt || run?.createdAt);
          const currentThread = agenticRunMatchesCurrentThread(run);
          const commandBadge = renderAgenticCommandBadge(run, { compact: true });
          return `
            <button type="button" class="agentic-run-item ${active ? 'active' : ''}" data-agentic-run-id="${escAttr(runId)}" ${active ? 'aria-current="true"' : ''}>
              <span class="agentic-run-item-main">
                <strong>${esc(agenticRunTitle(run))}</strong>
              </span>
              <span class="agentic-run-item-meta">
                ${commandBadge}
                <span class="pill ${agenticStatusTone(status)}">${esc(status)}</span>
                ${currentThread ? '<span class="pill subtle">현재 대화</span>' : ''}
                ${time ? `<span>${esc(time)}</span>` : ''}
              </span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderAgenticApprovalList(approvals) {
    if (!approvals.length) {
      return '<p class="empty-note agentic-approval-empty">대기 중인 승인이 없습니다.</p>';
    }
    return approvals.map((approval) => {
      const id = String(approval?.id || '');
      const runId = String(approval?.runId || approval?.run_id || '').trim();
      const busy = (Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []).includes(id);
      return `
        <article class="agentic-approval-item">
          <span class="agentic-approval-status-dot" aria-hidden="true"></span>
          <span class="agentic-approval-content">
            <strong>${esc(approval?.operation || approval?.kind || 'approval')}</strong>
            <span>${esc(approval?.summary || approval?.path || id)}</span>
            <small>${busy ? '처리 중...' : '이 실행을 계속하려면 검토하세요.'}</small>
          </span>
          <div class="agentic-approval-actions">
            <button type="button" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="approve" ${busy ? 'disabled' : ''}>승인</button>
            <button type="button" class="secondary danger" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="reject" ${busy ? 'disabled' : ''}>거절</button>
          </div>
        </article>
      `;
    }).join('');
  }

  function agenticApprovalRowsForRun(run, approvals) {
    const rows = Array.isArray(approvals) ? approvals : [];
    const runId = agenticRunIdValue(run);
    const status = String(run?.status || '').trim().toLowerCase();
    const eventApprovalIds = new Set(agenticRunEventList(run)
      .filter(agenticEventRequiresApproval)
      .map((event) => String(event?.output?.approvalId || event?.output?.approval_id || '').trim())
      .filter(Boolean));
    const out = rows.filter((row) => {
      const id = String(row?.id || '').trim();
      const rowRunId = String(row?.runId || row?.run_id || '').trim();
      const rowStatus = String(row?.status || 'pending').trim().toLowerCase();
      if (!id || rowStatus !== 'pending') return false;
      return rowRunId ? rowRunId === runId : eventApprovalIds.has(id);
    });
    const seen = new Set(out.map((row) => String(row?.id || '').trim()).filter(Boolean));
    const finalized = new Set((Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean));
    const canSynthesize = (status === 'running' || status === 'waiting_approval') &&
      (state.agenticApprovalsLoaded !== true || state.agenticApprovalsRefreshing === true);
    if (!canSynthesize) return out;
    for (const event of agenticRunEventList(run)) {
      if (!agenticEventRequiresApproval(event)) continue;
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      const id = String(output.approvalId || output.approval_id || '').trim();
      if (!id || seen.has(id) || finalized.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        runId,
        status: 'pending',
        operation: output.operation || event.tool || 'approval',
        summary: `${output.operation || event.tool || 'approval'}: ${agenticSegmentDataText(event.input || output).slice(0, 240)}`,
        request: {
          tool: event.tool || '',
          input: event.input || {}
        }
      });
    }
    return out;
  }

  function renderAgenticOutputApprovalPanel(run, approvals) {
    const status = String(run?.status || '').trim().toLowerCase();
    const rows = agenticApprovalRowsForRun(run, approvals);
    if (status !== 'waiting_approval' && !rows.length) return '';
    return `
      <div class="agentic-output-approval-panel agentic-approval-banner" data-agentic-output-approval-panel>
        <span class="agentic-approval-status-dot" aria-hidden="true"></span>
        <div class="agentic-approval-banner-copy">
          <strong>승인이 필요합니다</strong>
          <span>${rows.length ? '계속하려면 아래 승인 요청을 검토하세요.' : '승인 세부 정보를 불러오는 중입니다.'}</span>
        </div>
        <span class="pill warning">${rows.length ? esc(rows.length) : '대기 중'}</span>
        ${rows.length ? `<div class="agentic-output-approval-list agentic-approval-list">${renderAgenticApprovalList(rows)}</div>` : ''}
      </div>
    `;
  }

  function renderAgenticWorkspaceScopeSummary() {
    const policy = state.agenticWorkspacePolicy && typeof state.agenticWorkspacePolicy === 'object' ? state.agenticWorkspacePolicy : {};
    const readRoots = Array.isArray(policy.readRoots) && policy.readRoots.length ? policy.readRoots.join(', ') : '.';
    const writeMode = String(policy.writeMode || 'ask');
    const executeMode = String(policy.executeMode || 'ask');
    return `
      <div class="agentic-workspace-meta" data-agentic-workspace-scope>
        <span title="${escAttr(readRoots)}">읽기 root: ${esc(readRoots)}</span>
        <span>쓰기: ${esc(writeMode)}</span>
        <span>실행: ${esc(executeMode)}</span>
      </div>
    `;
  }

  function agenticWorkspaceActionIcon(name) {
    if (name === 'vscode') {
      return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6"></path><path d="m10 13-2 2 2 2"></path><path d="m14 17 2-2-2-2"></path></svg>';
    }
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z"></path></svg>';
  }

  function renderAgenticWorkspaceActions(hasWorkspace) {
    const disabled = hasWorkspace ? '' : ' disabled';
    const pickerDisabled = state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 ? ' disabled' : '';
    const openDisabledReason = hasWorkspace ? '' : 'workspace를 먼저 선택하세요';
    return `
      <div class="agentic-workspace-actions" aria-label="workspace 동작">
        <button type="button" id="agenticWorkspacePickerBtn" class="agentic-workspace-picker-btn"${pickerDisabled}>${hasWorkspace ? 'workspace 변경' : 'workspace 선택'}</button>
        <button type="button" class="secondary agentic-workspace-open-btn" data-agentic-workspace-action="explorer" title="${escAttr(openDisabledReason || '탐색기로 열기')}" aria-label="탐색기로 workspace 열기"${disabled}>${agenticWorkspaceActionIcon('explorer')}</button>
        <button type="button" class="secondary agentic-workspace-open-btn" data-agentic-workspace-action="vscode" title="${escAttr(openDisabledReason || 'VS Code로 열기')}" aria-label="VS Code로 workspace 열기"${disabled}>${agenticWorkspaceActionIcon('vscode')}</button>
      </div>
    `;
  }








  function renderAgenticTodoPanel() {
    const run = agenticTodoPanelRun();
    const progress = agenticCurrentActivity(run);
    const output = latestAgenticTodoOutput(run);
    const todos = agenticTodosFromOutput(output);
    const activeCount = todos.filter((todo) => String(todo.status || '') === 'in_progress').length;
    const pendingCount = todos.filter((todo) => String(todo.status || 'pending') === 'pending').length;
    const completedCount = todos.filter((todo) => String(todo.status || '') === 'completed').length;
    const completedWithEvidence = todos.filter((todo) => String(todo.status || '') === 'completed' && agenticTodoEvidenceText(todo)).length;
    const completedWithoutEvidence = todos.filter((todo) => String(todo.status || '') === 'completed' && !agenticTodoEvidenceText(todo)).length;
    const statusTone = activeCount || completedWithoutEvidence ? 'warning' : todos.length && completedCount === todos.length ? 'good' : 'neutral';
    const statusText = todos.length ? `${formatNumber(todos.length)}개` : '대기';
    const summary = todos.length
      ? [
          activeCount ? `${formatNumber(activeCount)}개 진행 중` : '',
          pendingCount ? `${formatNumber(pendingCount)}개 대기` : '',
          completedWithEvidence ? `${formatNumber(completedWithEvidence)}개 근거와 함께 완료` : '',
          completedWithoutEvidence ? `${formatNumber(completedWithoutEvidence)}개 근거 없이 완료` : ''
        ].filter(Boolean).join(' · ')
      : '아직 이 실행의 작업 목록이 없습니다.';
    return `
      <section class="agentic-todo-panel" data-agentic-todo-panel data-agentic-run-status="${escAttr(progress.status)}">
        <div class="agentic-todo-title-row agentic-current-activity" data-agentic-current-activity data-agentic-activity-source="${escAttr(progress.source)}">
          <h3>현재 활동</h3>
          <span class="pill ${escAttr(progress.tone)}" data-agentic-current-activity-label>${esc(progress.activityLabel)}</span>
        </div>
        <div class="agentic-todo-head">
          <div class="agentic-todo-title-row">
            <h3>작업 목록</h3>
            <span class="pill ${statusTone}">${esc(statusText)}</span>
          </div>
          <p class="agentic-todo-summary-line">${esc(summary)}</p>
        </div>
        ${todos.length ? renderAgenticTodoRows({ todos }, { compact: true }) : ''}
      </section>
    `;
  }

  function renderAgenticTodoPanelMount() {
    const mount = document.getElementById('agenticTodoPanelMount');
    if (mount) mount.innerHTML = renderAgenticTodoPanel();
    const progress = agenticCurrentActivity(agenticTodoPanelRun());
    const meta = document.querySelector('[data-agentic-context-meta="tasks"]');
    if (meta) {
      meta.textContent = progress.runLabel;
      meta.setAttribute('data-agentic-run-status', progress.status);
    }
  }

  function agenticContextPanelOpen(key) {
    return state.agenticContextPanels?.[key] !== false;
  }

  function renderAgenticContextPanel(key, label, meta, content) {
    const open = agenticContextPanelOpen(key);
    return `
      <details class="agentic-context-panel" data-agentic-context-panel="${escAttr(key)}" ${open ? 'open' : ''}>
        <summary class="agentic-context-summary">
          <span>${esc(label)}</span>
          ${meta ? `<span class="agentic-context-meta" data-agentic-context-meta="${escAttr(key)}">${esc(meta)}</span>` : ''}
        </summary>
        <div class="agentic-context-body">${content}</div>
      </details>
    `;
  }

  function bindAgenticContextPanels(host) {
    host?.querySelectorAll('[data-agentic-context-panel]').forEach((panel) => {
      panel.addEventListener('toggle', () => {
        const key = String(panel.getAttribute('data-agentic-context-panel') || '').trim();
        if (!key) return;
        state.agenticContextPanels = {
          ...(state.agenticContextPanels || {}),
          [key]: Boolean(panel.open)
        };
      });
    });
  }

  function renderAgenticAnswerViewer() {
    const run = selectedAgenticRun();
    if (!run) {
      return `
        <section class="agentic-answer-viewer">
          <div class="agentic-section-head">
            <div>
              <p class="eyebrow">답변</p>
              <h3>새 작업</h3>
            </div>
            <div class="agentic-answer-actions">
              <button type="button" class="secondary slim-btn agentic-jump-latest hidden" id="agenticJumpToLatestBtn" hidden>최신으로 이동</button>
              ${conversationFindToolbarHtml('agentic')}
            </div>
          </div>
          <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage">
            <div id="agenticMessages" class="messages chat-messages agentic-messages" role="log" aria-label="Agentic 실행 대화" aria-live="polite"></div>
          </div>
        </section>
      `;
    }

    const status = String(run.status || 'completed');
    const finishedAt = agenticRunTimeLabel(run.completedAt || run.updatedAt || run.startedAt);
    const commandBadge = renderAgenticCommandBadge(run);

    return `
      <section class="agentic-answer-viewer">
        <div class="agentic-section-head">
          <div>
            <p class="eyebrow">답변</p>
            <h3>${esc(agenticRunTitle(run))}</h3>
            <p class="agentic-answer-subtitle">LLM 출력</p>
          </div>
          <div class="agentic-answer-actions">
            <button type="button" class="secondary slim-btn agentic-jump-latest hidden" id="agenticJumpToLatestBtn" hidden>최신으로 이동</button>
            ${conversationFindToolbarHtml('agentic')}
            ${commandBadge}
            <span class="pill ${agenticStatusTone(status)}">${esc(status)}</span>
          </div>
        </div>
        <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage">
          <div id="agenticMessages" class="messages chat-messages agentic-messages" role="log" aria-label="Agentic 실행 대화" aria-live="polite"></div>
        </div>
        ${finishedAt ? `<div class="agentic-answer-meta"><span>${esc(finishedAt)}</span></div>` : ''}
      </section>
    `;
  }

  function captureAgenticPromptFocus(host) {
    const promptEl = document.getElementById('agenticTaskPrompt');
    if (!promptEl || document.activeElement !== promptEl || !host.contains(promptEl)) return null;
    return {
      start: Number(promptEl.selectionStart || 0),
      end: Number(promptEl.selectionEnd || promptEl.selectionStart || 0),
      direction: promptEl.selectionDirection || 'none',
      scrollTop: Number(promptEl.scrollTop || 0),
      scrollLeft: Number(promptEl.scrollLeft || 0)
    };
  }

  function restoreAgenticPromptFocus(host, snapshot) {
    if (!snapshot || state.agenticGitModalOpen || host.classList.contains('hidden')) return;
    const promptEl = document.getElementById('agenticTaskPrompt');
    if (!promptEl || !promptEl.isConnected || promptEl.disabled) return;
    const active = document.activeElement;
    if (active && ![document.body, document.documentElement, host].includes(active) && active.isConnected) return;
    if (!focusElementWithoutScroll(promptEl)) return;
    const length = String(promptEl.value || '').length;
    const start = Math.max(0, Math.min(length, Number(snapshot.start || 0)));
    const end = Math.max(start, Math.min(length, Number(snapshot.end || start)));
    if (typeof promptEl.setSelectionRange === 'function') {
      promptEl.setSelectionRange(start, end, snapshot.direction || 'none');
    }
    promptEl.scrollTop = Math.max(0, Number(snapshot.scrollTop || 0));
    promptEl.scrollLeft = Math.max(0, Number(snapshot.scrollLeft || 0));
  }


  function renderAgenticModelControl() {
    const lockedModel = agenticThreadModel();
    const selectedModel = lockedModel || resolveAgenticModelSelection();
    const capable = agenticCapableModelRecords();
    const selectedRecord = findModelRecord(selectedModel);
    const rows = selectedModel && !capable.some((row) => row.id === selectedModel)
      ? [{
          ...(selectedRecord || {}),
          id: selectedModel,
          label: String(selectedRecord?.label || selectedModel).trim() || selectedModel
        }, ...capable]
      : capable;
    state.agenticModel = selectedModel;
    const disabled = Boolean(lockedModel || state.modelOptionsLoading || agenticInputBlocked());
    const helperText = lockedModel
      ? '이 대화에서는 모델이 고정됩니다'
      : state.modelOptionsLoading
        ? '모델 목록을 불러오는 중입니다'
        : '첫 실행 후 이 대화에 고정됩니다';
    return `
      <label class="agentic-model-control">
        <span>모델</span>
        <select id="agenticModelSelect" aria-label="Agentic 모델" ${disabled ? 'disabled' : ''}>
          ${rows.map((row) => `
            <option value="${escAttr(row.id)}" title="${escAttr(row.id)}" ${row.id === selectedModel ? 'selected' : ''}>${esc(row.label || row.id)}</option>
          `).join('')}
        </select>
        <small>${esc(helperText)}</small>
      </label>
    `;
  }

  function render(options: any = {}) {
    const host = document.getElementById('view-agentic');
    if (!host) return;
    const promptFocus = captureAgenticPromptFocus(host);
    const preservedMessages = options.preserveMessages === true
      ? detachAgenticMessagesForViewRender()
      : null;
    const hasWorkspace = Boolean(state.agenticWorkspaceId);
    const workspaceTitle = state.agenticWorkspaceDisplayName || '선택된 workspace 없음';
    const workspaceRoot = state.agenticWorkspaceRootLabel || 'private agent를 실행하기 전에 project folder를 선택하세요.';
    const run = activeAgenticRun();
    const runStatus = String(run?.status || '').trim().toLowerCase();
    const inputBlocked = agenticInputBlocked(run);
    const runButtonLabel = runStatus === 'waiting_approval' ? '승인 대기' : inputBlocked ? '실행 중' : '실행';
    const gitStatus = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
    const progress = agenticCurrentActivity(agenticTodoPanelRun());
    const runCount = Array.isArray(state.agenticRuns) ? state.agenticRuns.length : 0;

    if (!preservedMessages) unmountAgenticMessages();
    host.innerHTML = `
      <div class="agentic-shell agentic-layout">
        <aside class="panel agentic-sidebar">
          <section class="agentic-workspace-card ${hasWorkspace ? 'ready' : 'empty'}">
            <div class="agentic-section-head">
              <div>
                <p class="eyebrow">WORKSPACE</p>
                <h3>${esc(workspaceTitle)}</h3>
              </div>
              <span class="pill ${hasWorkspace ? 'good' : 'warning'}">${hasWorkspace ? '준비됨' : '필수'}</span>
            </div>
            <p class="agentic-workspace-root">${esc(workspaceRoot)}</p>
            ${renderAgenticWorkspaceScopeSummary()}
            ${renderAgenticWorkspaceActions(hasWorkspace)}
          </section>

          ${renderAgenticContextPanel('git', 'Git', renderAgenticGitPanel(hasWorkspace, { statusLabelOnly: true }), renderAgenticGitPanel(hasWorkspace))}

          ${renderAgenticContextPanel('tasks', '진행 단계', progress.runLabel, `
            <div id="agenticTodoPanelMount">
              ${renderAgenticTodoPanel()}
            </div>
          `)}

          ${renderAgenticContextPanel('runs', '실행 기록', `${formatNumber(runCount)}개`, `
            <section class="agentic-run-panel">
              <div class="agentic-run-panel-toolbar">
                <span>이전 실행을 선택해 결과를 다시 볼 수 있습니다.</span>
                <button type="button" class="secondary slim-btn" id="newAgenticConversationBtn" ${inputBlocked ? 'disabled' : ''}>새 대화</button>
              </div>
              ${renderAgenticRunList()}
            </section>
          `)}

        </aside>

        <main class="panel agentic-main">
          ${renderAgenticAnswerViewer()}

          <div class="composer-shell agentic-composer-panel" data-agentic-composer="true">
            <label class="composer-field">
              <span class="composer-label">작업</span>
              <div id="agenticAttachmentPreview" class="chat-attachment-preview hidden"></div>
              <div class="composer-input-shell">
                <textarea id="agenticTaskPrompt" ${hasWorkspace ? '' : 'disabled'} placeholder="작업 내용을 입력하세요. Enter 전송, Shift+Enter 줄바꿈">${esc(state.agenticTaskDraft || '')}</textarea>
                ${renderAgenticCommandMenu(!hasWorkspace || agenticInputBlocked(run))}
                <input id="agenticFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
                <button type="button" id="startAgenticRunBtn" class="composer-send-btn" ${!state.agenticWorkspaceId || agenticInputBlocked(run) || Number(state.agenticAttachmentPendingCount || 0) > 0 ? 'disabled' : ''}>${esc(Number(state.agenticAttachmentPendingCount || 0) > 0 ? '첨부 처리 중...' : runButtonLabel)}</button>
              </div>
            </label>
            <div class="composer-footer">
              <div class="composer-meta">
                ${renderAgenticModelControl()}
                <span class="notice ${hasWorkspace ? 'good' : 'warning'}">${hasWorkspace ? '선택한 workspace 범위를 사용합니다.' : '실행 전에 workspace를 선택하세요.'}</span>
              </div>
              <div class="toolbar wrap workspace-composer-secondary-actions">
                <button type="button" class="secondary slim-btn danger" id="cancelAgenticRunBtn" ${state.agenticRunning && !state.agenticCanceling ? '' : 'disabled'}>${state.agenticCanceling ? '중단 중...' : '취소'}</button>
              </div>
            </div>
          </div>
        </main>
      </div>
      ${renderAgenticGitModal(hasWorkspace)}
    `;
    if (preservedMessages) {
      const placeholder = document.getElementById('agenticMessages');
      if (placeholder) placeholder.replaceWith(preservedMessages);
    }
    resizePrompt();
    renderAgenticAttachmentPreview();
    if (!preservedMessages || !renderAgenticRunMessagesFromState(options.refreshRunId)) {
      renderAgenticMessages();
    }
    bindAgenticContextPanels(host);
    bindAgenticOutputScroll();
    restoreAgenticPromptFocus(host, promptFocus);
  }

  function mount() {
    const host = document.getElementById('view-agentic');
    if (!host) return;
    host.innerHTML = '';
    render();
  }

  function onModelsChanged() {
    if (!state.modelOptionsLoading && state.view === 'agentic') render();
  }

  return {
    mount,
    render,
    resizePrompt,
    onModelsChanged,
    renderAttachmentPreview: renderAgenticAttachmentPreview,
    renderOutputApprovalPanel: renderAgenticOutputApprovalPanel,
    renderTodoPanelMount: renderAgenticTodoPanelMount
  };
}

module.exports = { createAgenticView };
