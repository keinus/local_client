const { completionForRun, completionPresentation } = require('../../../src/agentic/completionStatus');
const { agenticLayoutMode, agenticHistoryDocked, agenticReviewDocked } = require('./layout');

function createAgenticView(dependencies: any = {}) {
  const {
    state,
    composerState,
    transcript,
    transcriptView,
    git,
    workspace,
    runWorkspaceView,
    executionLogView,
    historyView,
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
    CHAT_ATTACHMENT_MAX_COUNT,
    renderSshSheet,
    syncSlashPicker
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
    restoreMessagesAfterViewRender: restoreAgenticMessagesAfterViewRender,
    unmountMessages: unmountAgenticMessages,
    renderRunMessagesFromState: renderAgenticRunMessagesFromState,
    renderMessages: renderAgenticMessages,
    bindOutputScroll: bindAgenticOutputScroll
  } = transcriptView;
  const { renderAgenticGitView, renderAgenticReviewGit, renderAgenticDiffPreview } = git;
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
    { command: 'document-organize', label: '문서정리' },
    { command: 'plan', label: '플랜' },
    { command: 'design', label: '디자인' },
    { command: 'goal', label: 'Goal' },
    { command: 'misra', label: 'MISRA' },
    { command: 'review', label: '리뷰' },
    { command: 'debug', label: '디버그' },
    { command: 'delegate', label: '분담' }
  ]);
  let agenticElapsedTimer = null;
  let focusedApprovalId = '';
  let deferredRender = null;
  const promptNodes = new Map();
  let promptParking = null;

  function capturePrompt() {
    return composerState?.capturePrompt(document.getElementById('agenticTaskPrompt'));
  }

  function finishComposition() {
    capturePrompt();
    if (!deferredRender) return;
    const options = deferredRender;
    deferredRender = null;
    render(options);
  }

  function updateShellKeepingEditor(host, html, keepMessages = false) {
    const shell = host.querySelector('[data-agentic-workspace-shell]');
    const canvas = shell.querySelector('.agentic-run-canvas');
    const composer = canvas.querySelector('[data-agentic-composer]');
    const template = document.createElement('template');
    template.innerHTML = html;
    const nextShell = template.content.querySelector('[data-agentic-workspace-shell]');
    const nextCanvas = nextShell.querySelector('.agentic-run-canvas');
    const nextComposer = nextCanvas.querySelector('[data-agentic-composer]');
    shell.className = nextShell.className;
    shell.dataset.agenticLayout = nextShell.dataset.agenticLayout;
    for (const selector of ['.agentic-diff-dock', '.agentic-portrait-review']) {
      const previous = shell.querySelector(selector);
      const next = nextShell.querySelector(selector);
      const scrollTop = previous.scrollTop;
      previous.replaceWith(next);
      next.scrollTop = scrollTop;
    }
    for (const selector of ['.agentic-task-inbox', '.agentic-workbench-header', '.agentic-work-inspector', '.agentic-drawer-scrim']) {
      const previous = shell.querySelector(selector);
      const scroller = selector === '.agentic-task-inbox' ? '.agentic-inbox-runs' : '.agentic-review-scroll';
      const scrollTop = previous.querySelector(scroller)?.scrollTop || 0;
      const next = nextShell.querySelector(selector);
      if (previous.querySelector('.agentic-history-project[open]')) next.querySelector('.agentic-history-project')?.setAttribute('open', '');
      previous.replaceWith(next);
      const nextScroller = next.querySelector(scroller);
      if (nextScroller) nextScroller.scrollTop = scrollTop;
    }
    canvas.querySelector('.agentic-center-bar').replaceWith(nextCanvas.querySelector('.agentic-center-bar'));
    const stage = canvas.querySelector('.agentic-center-stage');
    const nextStage = nextCanvas.querySelector('.agentic-center-stage');
    if (keepMessages) {
      // Streaming text, selection and native scroll state stay in the connected DOM.
      for (const panel of Array.from(stage.children)) {
        const nextPanel = nextStage.querySelector(`#${panel.id}`);
        if (!nextPanel) continue;
        if (panel.id !== 'agenticConversationPanel') {
          panel.replaceWith(nextPanel);
          continue;
        }
        panel.hidden = nextPanel.hidden;
        const messageStage = panel.querySelector('.agentic-message-stage');
        messageStage.className = nextPanel.querySelector('.agentic-message-stage').className;
        for (const selector of ['.agentic-empty-state', '.agentic-answer-meta']) {
          const previous = panel.querySelector(selector);
          const next = nextPanel.querySelector(selector);
          if (previous && next) previous.replaceWith(next);
          else if (previous) previous.remove();
          else if (next) (selector === '.agentic-empty-state' ? messageStage : panel.querySelector('.agentic-answer-viewer')).appendChild(next);
        }
      }
    } else stage.replaceWith(nextStage);
    composer.className = nextComposer.className;
    composer.hidden = nextComposer.hidden;
    for (const selector of ['.agentic-workspace-breadcrumb', '.agentic-composer-heading', '#agenticAttachmentPreview']) {
      composer.querySelector(selector).replaceWith(nextComposer.querySelector(selector));
    }
    const inputShell = composer.querySelector('.composer-input-shell');
    const prompt = inputShell.querySelector('pa-prompt-editor');
    const nextInputShell = nextComposer.querySelector('.composer-input-shell');
    const nextPrompt = nextInputShell.querySelector('pa-prompt-editor');
    prompt.disabled = nextPrompt.hasAttribute('disabled');
    prompt.setAttribute('placeholder', nextPrompt.getAttribute('placeholder') || '');
    // Keep the editor connected so streaming renders preserve focus and IME.
    for (const child of Array.from(inputShell.children)) if (child !== prompt) child.remove();
    for (const child of Array.from(nextInputShell.children)) if (child !== nextPrompt) inputShell.appendChild(child);
    for (const selector of ['.agentic-composer-context', '.agentic-composer-notice']) {
      const previous = composer.querySelector(selector);
      const next = nextComposer.querySelector(selector);
      if (previous && next) previous.replaceWith(next);
      else if (previous) previous.remove();
      else if (next) composer.insertBefore(next, selector === '.agentic-composer-context' ? composer.firstChild : null);
    }
    for (const child of Array.from(host.children)) if (child !== shell) child.remove();
    for (const child of Array.from(template.content.children)) if (child !== nextShell) host.appendChild(child);
  }

  function setAttachmentPanelOpen(open) {
    state.agenticAttachmentPanelOpen = open;
    renderAgenticAttachmentPreview();
  }

  function resizePrompt(promptEl = document.getElementById('agenticTaskPrompt')) {
    if (!promptEl) return;
    const scrollTop = promptEl.scrollTop;
    const maxHeight = Math.max(64, Math.min(120, window.innerHeight * 0.13));
    resizePromptElement(promptEl, maxHeight);
    promptEl.scrollTop = scrollTop;
  }

  function renderAgenticAttachmentPreview() {
    const host = document.getElementById('agenticAttachmentPreview');
    const attachBtn = document.getElementById('attachAgenticFileBtn');
    const attachments = Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [];
    if (attachBtn) {
      attachBtn.disabled = agenticInputBlocked() || Number(state.agenticAttachmentPendingCount || 0) > 0 || !state.agenticWorkspaceId;
    }
    if (!host) return;
    host.classList.toggle('hidden', !attachments.length);
    if (!attachments.length) {
      host.innerHTML = '';
      return;
    }
    host.classList.toggle('is-expanded', state.agenticAttachmentPanelOpen === true);
    host.innerHTML = `<button type="button" class="secondary slim-btn agentic-attachment-summary" data-agentic-attachments-toggle aria-expanded="${state.agenticAttachmentPanelOpen === true}">첨부 ${attachments.length}개 · ${state.agenticAttachmentPanelOpen ? '접기' : '자세히'}</button>` + attachments.map((attachment, index) => {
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
          <button type="button" class="chat-attachment-remove" data-agentic-attachment-remove="${escAttr(removeId)}" aria-label="${escAttr(label)} 첨부 삭제">×</button>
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
            return `<button type="button" role="menuitem" data-agentic-command-menu-action="attach" ${(state.agenticAttachments || []).length >= CHAT_ATTACHMENT_MAX_COUNT ? 'disabled title="첨부는 최대 4개까지 가능합니다"' : ''}>${esc(item.label)}</button>`;
          }
          const token = agenticCommandToken(item.command);
          return `<button type="button" role="menuitem" data-agentic-command-menu-action="command" data-agentic-command="${escAttr(item.command)}"><span>${esc(item.label)}</span><small>${esc(token)}</small></button>`;
        }).join('')}
      </div>
    ` : '';
    return `
      <button type="button" id="attachAgenticFileBtn" class="composer-attach-btn" title="파일 첨부 및 작업 모드" aria-label="파일 첨부 및 작업 모드" aria-haspopup="menu" aria-expanded="${open ? 'true' : 'false'}" ${isDisabled ? 'disabled' : ''}>
        <span>첨부·모드</span>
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
    const currentRunId = agenticRunIdValue(activeAgenticRun());
    const gitCounts = state.agenticGitStatus?.counts && typeof state.agenticGitStatus.counts === 'object'
      ? state.agenticGitStatus.counts
      : null;
    const knownDirtyCount = gitCounts && Object.hasOwn(gitCounts, 'dirty')
      ? Number(gitCounts.dirty || 0)
      : null;
    return `
      <div class="agentic-run-list">
        ${runs.map((run) => {
          const runId = agenticRunIdValue(run);
          const activity = agenticCurrentActivity(run);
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
                <span class="pill ${agenticStatusTone(activity.status)}">${esc(activity.runLabel)}</span>
                ${runId === currentRunId && knownDirtyCount !== null ? `<span>변경 ${esc(formatNumber(knownDirtyCount))}</span>` : ''}
                ${currentThread ? '<span class="pill subtle">현재 대화</span>' : ''}
                ${time ? `<span>${esc(time)}</span>` : ''}
              </span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderAgenticApprovalDecisionButtons(row, busy) {
    const id = String(row?.id || '');
    const runId = String(row?.runId || row?.run_id || '').trim();
    if (row?.status === 'approved' && row?.resumeRequired === true) {
      return `<button type="button" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="resume" ${busy ? 'disabled' : ''}>계속하기</button>`;
    }
    return `
      <button type="button" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="approve" ${busy ? 'disabled' : ''}>승인</button>
      <button type="button" class="secondary danger" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="reject" ${busy ? 'disabled' : ''}>거절</button>
    `;
  }

  function renderAgenticApprovalList(approvals) {
    if (!approvals.length) {
      return '<p class="empty-note agentic-approval-empty">대기 중인 승인이 없습니다.</p>';
    }
    return approvals.map((approval) => {
      const id = String(approval?.id || '');
      const busy = (Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []).includes(id);
      const presentation = runWorkspaceView.agenticApprovalPresentation(approval);
      const resumeRequired = approval?.status === 'approved' && approval?.resumeRequired === true;
      return `
        <article class="agentic-approval-interrupt" data-agentic-interrupt="approval" data-agentic-approval-id="${escAttr(id)}" role="alert" tabindex="-1">
          <header><span class="pill warning">${resumeRequired ? '승인 완료' : '확인 필요'}</span><h3 data-agentic-approval-purpose>${esc(presentation.purpose)}</h3></header>
          <dl>
            <div><dt>명령 / 입력</dt><dd data-agentic-approval-command>${esc(presentation.command)}</dd></div>
            <div><dt>영향 범위</dt><dd data-agentic-approval-scope>${esc(presentation.scope)}</dd></div>
            <div><dt>위험 수준</dt><dd data-agentic-approval-risk class="${escAttr(presentation.riskTone)}">${esc(presentation.riskLabel)}</dd></div>
            <div><dt>${resumeRequired ? '다음 단계' : '승인이 필요한 이유'}</dt><dd data-agentic-approval-reason>${resumeRequired ? '승인 처리 결과가 저장되었습니다. 계속하기를 누르면 작업을 재개합니다.' : esc(presentation.reason)}</dd></div>
          </dl>
          ${busy ? '<p class="agentic-approval-busy">처리 중입니다.</p>' : ''}
          <div class="agentic-approval-actions">${renderAgenticApprovalDecisionButtons(approval, busy)}</div>
        </article>
      `;
    }).join('');
  }

  function agenticApprovalRowsForRun(run, approvals) {
    const rows = Array.isArray(approvals) ? approvals : [];
    const runId = agenticRunIdValue(run);
    const status = String(run?.status || '').trim().toLowerCase();
    const events = agenticRunEventList(run);
    const resolved = new Set(events.filter((event) => event?.type === 'approval_resolved')
      .map((event) => String(event.output?.approvalId || event.output?.approval_id || '').trim()).filter(Boolean));
    const approvalEvents = events.filter(agenticEventRequiresApproval);
    const eventApprovalIds = new Set(approvalEvents
      .map((event) => String(event?.output?.approvalId || event?.output?.approval_id || '').trim())
      .filter(Boolean));
    const out = rows.filter((row) => {
      const id = String(row?.id || '').trim();
      const rowRunId = String(row?.runId || row?.run_id || '').trim();
      const rowStatus = String(row?.status || 'pending').trim().toLowerCase();
      if (!id || (rowStatus !== 'pending' && !(rowStatus === 'approved' && row?.resumeRequired === true))) return false;
      if (rowStatus === 'pending' && resolved.has(id)) return false;
      return rowRunId ? rowRunId === runId : eventApprovalIds.has(id);
    });
    const seen = new Set(out.map((row) => String(row?.id || '').trim()).filter(Boolean));
    const finalized = new Set((Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean));
    const canSynthesize = (status === 'running' || status === 'waiting_approval') &&
      (state.agenticApprovalsLoaded !== true || state.agenticApprovalsRefreshing === true);
    if (!canSynthesize) return out;
    for (const event of approvalEvents) {
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      const id = String(output.approvalId || output.approval_id || '').trim();
      if (!id || seen.has(id) || finalized.has(id) || resolved.has(id)) continue;
      seen.add(id);
      if (output.approval?.id === id) {
        out.push({ ...output.approval, id, runId, status: 'pending' });
        continue;
      }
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
    const onlyResumable = rows.length > 0 && rows.every((row) => row.status === 'approved' && row.resumeRequired === true);
    const loadedEmpty = !rows.length && state.agenticApprovalsLoaded === true && state.agenticApprovalsRefreshing !== true;
    return `
      <div class="agentic-output-approval-panel agentic-approval-banner" data-agentic-output-approval-panel>
        <span class="agentic-approval-status-dot" aria-hidden="true"></span>
        <div class="agentic-approval-banner-copy">
          <strong>${onlyResumable ? '작업을 재개할 수 있습니다' : loadedEmpty ? '대기 중인 승인이 없습니다' : '승인이 필요합니다'}</strong>
          <span>${onlyResumable ? '저장된 승인 처리 결과로 이어서 진행하세요.' : rows.length ? '계속하려면 아래 승인 요청을 검토하세요.' : loadedEmpty ? '새 작업을 시작할 수 있습니다.' : '승인 세부 정보를 불러오는 중입니다.'}</span>
        </div>
        <span class="pill warning">${rows.length ? esc(rows.length) : loadedEmpty ? '0' : '대기 중'}</span>
        ${rows.length ? `<div class="agentic-output-approval-list agentic-approval-list">${renderAgenticApprovalList(rows)}</div>` : ''}
      </div>
    `;
  }

  function renderAgenticOutcome(run) {
    const status = String(run?.status || '').toLowerCase();
    if (!['completed', 'failed', 'error', 'cancelled', 'canceled'].includes(status)) return '';
    const normalized = status === 'completed' ? 'completed' : status.startsWith('cancel') ? 'cancelled' : 'failed';
    const progress = runWorkspaceView.agenticTodoProgress(run);
    const dirty = changedFileCount();
    const incomplete = Math.max(0, progress.total - progress.completed);
    const verificationCount = runWorkspaceView.agenticVerificationRows(run).filter((row) => row.status === 'passed').length;
    const completion = completionForRun({ ...run, events: agenticRunEventList(run) });
    const presentation = completionPresentation(completion);
    const title = normalized === 'completed' ? presentation.title : normalized === 'failed' ? '작업 실패' : '작업 취소';
    const outcomeStatus = normalized === 'completed' && presentation.taskStatus !== 'complete' ? presentation.taskStatus : normalized;
    const missing = Math.max(incomplete, (completion?.assessment?.requirements || []).filter(row => row.status === 'missing').length
      + (completion?.assessment?.unmetUserRequests || []).length);
    const remainingLabel = missing ? `${formatNumber(missing)}개` : presentation.taskStatus === 'complete' ? '0개' : '확인 필요';
    const failure = normalized === 'failed'
      ? String(run?.error || run?.statusDetail || '활동 로그에서 실패 원인을 확인하세요.')
      : '';
    return `
      <section class="agentic-outcome" data-agentic-outcome data-agentic-outcome-status="${outcomeStatus}" aria-live="polite">
        <header><strong>${title}</strong>${failure ? `<span>${esc(failure)}</span>` : ''}</header>
        <dl class="agentic-outcome-summary">
          <div><dt>현재 workspace 변경</dt><dd>${formatNumber(dirty)}개 파일</dd></div>
          <div><dt>검증</dt><dd>${verificationCount ? `${formatNumber(verificationCount)}개 성공 근거` : '기록된 검증 없음'}</dd></div>
          <div><dt>남은 작업</dt><dd>${remainingLabel}</dd></div>
        </dl>
        <div class="agentic-outcome-actions">
          ${dirty ? '<button type="button" class="secondary slim-btn" data-agentic-git-details>변경 검토</button>' : ''}
          ${normalized === 'failed' ? '<button type="button" class="secondary slim-btn" data-agentic-center-view="logs">실패 로그 보기</button>' : ''}
          <button type="button" class="secondary slim-btn" data-agentic-workspace-action="vscode">VS Code에서 열기</button>
          ${normalized === 'failed' ? '<button type="button" class="secondary slim-btn" data-agentic-focus-composer>수정 후 다시 실행</button>' : ''}
        </div>
      </section>
    `;
  }

  function renderAgenticWorkspaceScopeSummary() {
    const policy = state.agenticWorkspacePolicy && typeof state.agenticWorkspacePolicy === 'object' ? state.agenticWorkspacePolicy : {};
    const readRoots = Array.isArray(policy.readRoots) && policy.readRoots.length ? policy.readRoots.join(', ') : '.';
    const writeDenied = policy.writeMode === 'deny';
    const executeDenied = policy.executeMode === 'deny' || (writeDenied && state.agenticWorkspaceKind === 'ssh');
    return `
      <div class="agentic-workspace-meta" data-agentic-workspace-scope>
        <span title="${escAttr(readRoots)}">읽기 root: ${esc(readRoots)}</span>
        <span>쓰기 ${writeDenied ? '차단' : '허용'}</span>
        <span>실행 ${executeDenied ? '차단' : '허용'}</span>
      </div>
    `;
  }

  function changedFileCount() {
    const status = state.agenticGitStatus;
    return Array.isArray(status?.files) ? status.files.length : Number(status?.counts?.files ?? status?.counts?.dirty ?? 0);
  }

  function verificationSummary(run, rows) {
    if (rows.length) {
      const required = rows.filter(row => !row.informational);
      const passed = required.filter(row => row.status === 'passed').length;
      const failed = required.filter(row => row.status === 'failed').length;
      return required.length
        ? `${formatNumber(required.length)}개 항목 · 통과 ${formatNumber(passed)}${failed ? ` · 실패 ${formatNumber(failed)}` : ''}`
        : `참고 기록 ${formatNumber(rows.length)}건`;
    }
    const commands = agenticRunEventList(run).filter(event => event.type === 'tool_result' && event.output?.type === 'commandExecution');
    return commands.length ? `명령 실행 기록 ${formatNumber(commands.length)}건` : '아직 검증 기록이 없습니다';
  }

  function renderVerificationShortcut(summary) {
    return `<button type="button" class="agentic-verify-summary" data-agentic-center-view="verification">
      <strong>검증 결과</strong><span data-agentic-verification-label>${esc(summary)}</span>
    </button>`;
  }

  function renderPortraitReview(run, hasWorkspace, mode, summary) {
    const visible = Boolean(run) && (mode === 'portrait' || mode === 'portrait-wide');
    return `<section id="agenticPortraitReview" class="agentic-portrait-review" data-agentic-portrait-review
      aria-label="작업 검토 요약" tabindex="-1"${visible ? '' : ' hidden'}>
      ${visible ? `<header class="agentic-review-header"><h2>작업 검토</h2>
        <button type="button" class="secondary slim-btn" data-agentic-inspector-toggle aria-controls="agenticWorkInspector" aria-expanded="${Boolean(state.agenticWorkInspectorOpen)}">자세히 보기</button>
      </header><div class="agentic-portrait-board">
        <section class="agentic-portrait-files" aria-label="변경 파일">${renderAgenticReviewGit(hasWorkspace, { inlinePreview: mode === 'portrait-wide' })}</section>
        ${renderVerificationShortcut(summary)}
      </div>` : ''}
    </section>`;
  }

  function renderAgenticReview(run, hasWorkspace, open, mode, summary) {
    const changed = changedFileCount();
    const tabs = [['changes', changed ? `변경 ${formatNumber(changed)}` : '변경'], ['activity', '작업'], ['verification', '검증']]
      .filter(([tab]) => tab !== state.agenticCenterView);
    const selected = tabs.some(([tab]) => tab === (state.agenticReviewTab || 'changes'))
      ? state.agenticReviewTab || 'changes' : 'activity';
    return `
      <aside id="agenticWorkInspector" class="panel agentic-work-inspector${state.agenticWorkInspectorOpen ? ' is-open' : ''}"
        data-agentic-work-inspector aria-labelledby="agenticReviewTitle" ${open ? '' : 'inert'}>
        <header class="agentic-review-header">
          <h2 id="agenticReviewTitle">작업 검토</h2>
          <button type="button" class="secondary slim-btn" data-agentic-inspector-toggle aria-label="작업 검토 닫기">닫기</button>
        </header>
        <div class="agentic-review-scroll">
          <div class="agentic-review-tabs" role="group" aria-label="작업 검토 보기">
            ${tabs.map(([tab, label]) => `<button type="button" class="secondary slim-btn" data-agentic-review-tab="${tab}" aria-pressed="${selected === tab}">${esc(label)}</button>`).join('')}
          </div>
          ${selected === 'changes' && open ? renderAgenticReviewGit(hasWorkspace, { inlinePreview: mode === 'wide' || mode === 'portrait-wide' || (mode === 'compact' && agenticHistoryDocked()) }) : ''}
          <div ${selected === 'activity' ? '' : 'hidden'}>
            <div id="agenticTodoInspectorMount">${runWorkspaceView.renderAgenticActivityTree(run)}</div>
            ${renderAgenticWorkspaceScopeSummary()}
          </div>
          ${selected === 'verification' ? `<div class="agentic-review-verification">
            ${runWorkspaceView.renderAgenticVerificationView(run)}
          </div>` : ''}
          ${run && open && selected === 'changes' && state.agenticCenterView !== 'verification' ? renderVerificationShortcut(summary) : ''}
        </div>
      </aside>`;
  }

  function renderAgenticWorkspaceActions(hasWorkspace) {
    const disabled = hasWorkspace ? '' : ' disabled';
    const pickerDisabled = state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 ? ' disabled' : '';
    const openDisabledReason = hasWorkspace ? '' : 'workspace를 먼저 선택하세요';
    return `
      <div class="agentic-workspace-actions" aria-label="workspace 동작">
        <button type="button" id="agenticWorkspacePickerBtn" class="agentic-workspace-picker-btn"${pickerDisabled}>${hasWorkspace ? 'workspace 변경' : 'workspace 선택'}</button>
        <button type="button" class="secondary agentic-workspace-open-btn" data-agentic-workspace-action="explorer" title="${escAttr(openDisabledReason || '탐색기에서 열기')}"${disabled}>탐색기에서 열기</button>
        <button type="button" class="secondary agentic-workspace-open-btn" data-agentic-workspace-action="vscode" title="${escAttr(openDisabledReason || 'VS Code에서 열기')}"${disabled}>VS Code에서 열기</button>
      </div>
    `;
  }








  function renderAgenticTodoPanelMount(output: any = undefined, options: any = {}) {
    if (arguments.length > 0) return renderAgenticTodoRows(output, options);
    const run = selectedAgenticRun();
    const presentation = runWorkspaceView.agenticRunPresentation(run);
    const mount = document.getElementById('agenticTodoInspectorMount');
    if (mount) mount.innerHTML = runWorkspaceView.renderAgenticTodoInspector(run);
    const labels = document.querySelectorAll('#view-agentic [data-agentic-verification-label]');
    if (labels.length) {
      const summary = verificationSummary(run, runWorkspaceView.agenticVerificationRows(run));
      for (const label of labels) label.textContent = summary;
    }
    const commandLog = document.querySelector('[data-agentic-command-log]');
    const preservedLog = executionLogView?.detach(run);
    if (commandLog) commandLog.outerHTML = runWorkspaceView.renderAgenticCommandLog(run);
    executionLogView?.sync(run, preservedLog, runWorkspaceView.agenticCommandLogRows(run));
    const status = document.querySelector<HTMLElement>('[data-agentic-run-status-label]');
    if (status) {
      status.className = `pill ${presentation.tone}`;
      status.dataset.agenticRunStatus = presentation.status;
      status.textContent = presentation.statusLabel;
    }
    const activity = document.querySelector<HTMLElement>('[data-agentic-current-activity]');
    if (activity) {
      activity.dataset.agenticActivitySource = presentation.activitySource;
      activity.textContent = presentation.activityLabel;
      activity.hidden = presentation.activityLabel === presentation.statusLabel;
    }
  }

  function renderAgenticHistoryListMount() {
    const mount = document.querySelector('[data-agentic-history-list]');
    if (mount) mount.innerHTML = historyView.renderAgenticHistoryList();
  }

  function renderAgenticAnswerViewer(context: any = {}) {
    const run = selectedAgenticRun();
    if (!run) {
      return `
        <section class="agentic-answer-viewer">
          <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage is-empty">
            ${context.hasWorkspace ? `
              <div class="agentic-empty-state" data-agentic-ready-state>
                <h3>${esc(historyView.workspaceIdentity().name)}에서 무엇을 할까요?</h3>
                <p>예: 프로젝트 구조 설명하기 · 오류 원인 찾기 · 변경 코드 검토하기</p>
              </div>
            ` : `
              <div class="agentic-empty-state">
                <h3>작업할 프로젝트를 선택하세요</h3>
                <p>프로젝트의 파일을 살펴보고, 코드를 수정하고, 결과를 함께 검토하세요.</p>
                <button type="button" class="primary" data-agentic-workspace-picker>프로젝트 폴더 선택</button>
              </div>
            `}
            <div id="agenticMessages" class="messages chat-messages agentic-messages" data-scroll-owner="agentic" role="log" aria-label="Agentic 실행 대화"></div>
          </div>
        </section>
      `;
    }

    const finishedAt = agenticRunTimeLabel(run.completedAt || run.updatedAt || run.startedAt);

    return `
      <section class="agentic-answer-viewer">
        <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage">
          <div id="agenticMessages" class="messages chat-messages agentic-messages" data-scroll-owner="agentic" role="log" aria-label="Agentic 실행 대화"></div>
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
    if (!snapshot || host.classList.contains('hidden')) return;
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

  function renderAgenticRunAction(context) {
    const stopping = state.agenticCanceling === true;
    const active = state.agenticRunning === true || stopping;
    const status = String(context.run?.status || '').trim().toLowerCase();
    const startLabel = context.attachmentBusy ? '첨부 처리 중...'
      : context.inputBlocked ? (status === 'waiting_approval' ? '승인 대기' : '실행 중') : '실행';
    const label = active ? (stopping ? '중지 중…' : '중지') : startLabel;
    const enabled = active ? context.hasWorkspace : context.canStart;
    return `<button type="button" id="startAgenticRunBtn" class="composer-send-btn${label === '실행' ? ' send-icon' : ''}"
      data-agentic-run-action="${active ? 'cancel' : 'start'}" title="${escAttr(label)}"${enabled ? '' : ' disabled'}${stopping ? ' aria-disabled="true"' : ''}>${esc(label)}</button>`;
  }

  function renderAgenticComposer(context: any = {}) {
    const activity = ['running', 'waiting_approval'].includes(context.run?.status) ? agenticCurrentActivity(context.run).activityLabel : '';
    const writeMode = state.agenticWorkspacePolicy?.writeMode === 'deny' ? 'deny' : 'allow';
    const writeLabel = writeMode === 'deny' ? '쓰기 차단' : '쓰기 허용';
    const canContinue = context.canStart && agenticRunMatchesCurrentThread(context.run);
    return `
      <div class="composer-shell agentic-composer-panel" data-agentic-composer="true" ${context.hasWorkspace ? '' : 'hidden'}>
        ${historyView.renderAgenticProjectHeader(context.hasWorkspace)}
        ${context.reference ? `<div class="agentic-composer-context" role="status">이전 결과를 참고하고 있습니다. 작성 대상: ${esc(context.activeTitle)} <button type="button" class="secondary slim-btn" data-agentic-return-active>작성 중인 작업으로</button>${!context.inputBlocked ? '<button type="button" class="secondary slim-btn" data-agentic-continue-selected>이 작업에서 이어서 작성</button>' : ''}</div>` : ''}
        <div class="composer-field">
          <div class="agentic-composer-heading"><label class="composer-label" for="agenticTaskPrompt"><span>${context.run ? '후속 지시' : '작업 지시'}</span><span data-agentic-composer-status role="status" aria-live="polite" title="${escAttr(activity)}" ${activity ? '' : 'hidden'}>${activity ? ` · ${esc(activity)}` : ''}</span></label></div>
          <div id="agenticAttachmentPreview" class="chat-attachment-preview hidden"></div>
          <div class="composer-input-shell">
            <pa-prompt-editor id="agenticTaskPrompt" data-prompt-density="compact" ${context.hasWorkspace ? '' : 'disabled'} data-input-role="combobox" aria-label="작업 지시" aria-description="슬래시로 명령과 스킬 열기" aria-expanded="false" placeholder="${context.run ? '후속 지시를 입력하세요' : '작업을 입력하세요'}">${esc(state.agenticTaskDraft || '')}</pa-prompt-editor>
            ${renderAgenticCommandMenu(!context.hasWorkspace || context.inputBlocked)}
            <span class="agentic-composer-permission" data-write-mode="${escAttr(writeMode)}" ${context.hasWorkspace && writeLabel ? '' : 'hidden'}>${esc(writeLabel || '')}</span>
            ${renderAgenticModelControl()}
            <input id="agenticFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
            <button type="button" class="secondary slim-btn" data-agentic-continue-run title="입력 없이 현재 작업 이어가기" ${canContinue ? '' : 'disabled'}>이어가기</button>
            ${renderAgenticRunAction(context)}
          </div>
        </div>
        <div class="agentic-composer-hint">Enter 실행 <span>·</span> Shift+Enter 줄바꿈</div>
        ${state.agenticComposerNotice ? `<p class="agentic-composer-notice" role="status">${esc(state.agenticComposerNotice)}</p>` : ''}
      </div>
    `;
  }

  function syncAgenticComposerStatus() {
    const host = document.querySelector('#view-agentic [data-agentic-composer-status]');
    if (!host) return;
    const run = activeAgenticRun();
    const activity = ['running', 'waiting_approval'].includes(run?.status) ? agenticCurrentActivity(run).activityLabel : '';
    const text = activity ? ` · ${activity}` : '';
    if (host.textContent !== text) host.textContent = text;
    host.title = activity;
    host.hidden = !activity;
  }

  function syncAgenticElapsedClock(run) {
    if (agenticElapsedTimer) clearInterval(agenticElapsedTimer);
    agenticElapsedTimer = null;
    const update = () => {
      const elapsed = runWorkspaceView.agenticRunPresentation(run).elapsedLabel;
      const label = document.querySelector('#view-agentic [data-agentic-elapsed]');
      if (label) label.textContent = elapsed;
    };
    update();
    if (runWorkspaceView.agenticRunPresentation(run).live) {
      agenticElapsedTimer = setInterval(update, 1000);
    }
  }

  function syncAgenticApprovalFocus(run) {
    const rows = agenticApprovalRowsForRun(run, state.agenticApprovals);
    const nextId = String(rows[0]?.id || '');
    if (nextId && nextId !== focusedApprovalId) {
      queueMicrotask(() => focusElementWithoutScroll(
        document.querySelector(`[data-agentic-approval-id="${CSS.escape(nextId)}"]`)
      ));
    } else if (!nextId && focusedApprovalId) {
      queueMicrotask(() => focusElementWithoutScroll(document.querySelector('[data-agentic-run-header]')));
    }
    focusedApprovalId = nextId;
  }

  function render(options: any = {}) {
    const host = document.getElementById('view-agentic');
    if (!host) return;
    const hasWorkspace = Boolean(state.agenticWorkspaceId);
    const run = selectedAgenticRun();
    const activeRun = activeAgenticRun();
    const reference = Boolean(run && String(run.threadId || run.thread_id || '') !== String(state.agenticThreadId || ''));
    const inputBlocked = agenticInputBlocked(activeRun);
    const attachmentBusy = Number(state.agenticAttachmentPendingCount || 0) > 0;
    const composerContext = {
      hasWorkspace, run: activeRun, inputBlocked, reference, attachmentBusy,
      canStart: hasWorkspace && !inputBlocked && !attachmentBusy && !reference,
      activeTitle: activeRun ? agenticRunTitle(activeRun) : '새 작업'
    };
    const draft = composerState ? { ...composerState.sync() } : null;
    const draftKey = composerState?.keyFor() || '';
    const previousPrompt = document.getElementById('agenticTaskPrompt');
    if (previousPrompt?.dataset.draftKey === draftKey && previousPrompt.dataset.composing === 'true') {
      deferredRender = { ...options, preserveMessages: deferredRender?.preserveMessages === false ? false : options.preserveMessages };
      const runAction = host.querySelector('#startAgenticRunBtn');
      if (runAction) runAction.outerHTML = renderAgenticRunAction(composerContext);
      return;
    }
    if (previousPrompt?.dataset.draftKey === draftKey && previousPrompt.value === String(state.agenticTaskDraft || '')) capturePrompt();
    const promptFocus = previousPrompt?.dataset.draftKey === draftKey ? captureAgenticPromptFocus(host) : null;
    const runActionFocused = document.activeElement?.id === 'startAgenticRunBtn';
    const keepEditor = previousPrompt?.dataset.draftKey === draftKey && Boolean(previousPrompt.closest('[data-agentic-composer]'));
    if (previousPrompt) promptNodes.set(previousPrompt.dataset.draftKey, previousPrompt);
    if (previousPrompt && !keepEditor) {
      if (!promptParking) {
        promptParking = document.createElement('div');
        promptParking.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;overflow:hidden';
        document.body.appendChild(promptParking);
      }
      // Keep inactive editors available for task draft and selection restoration.
      previousPrompt.tabIndex = -1;
      previousPrompt.id = '';
      if (typeof promptParking.moveBefore === 'function') promptParking.moveBefore(previousPrompt, null);
      else promptParking.appendChild(previousPrompt);
    }
    const preservedMessages = options.preserveMessages === true
      ? detachAgenticMessagesForViewRender({ keepConnected: keepEditor })
      : null;
    const preservedLog = executionLogView?.detach(run);
    const centerView = run && ['document', 'changes', 'conversation', 'verification', 'logs'].includes(String(state.agenticCenterView || ''))
      ? String(state.agenticCenterView)
      : 'conversation';
    const runStatus = String(run?.status || '').trim().toLowerCase();
    const historyDocked = agenticHistoryDocked();
    const historyExpanded = historyDocked ? !state.agenticHistoryCollapsed : state.agenticTaskInboxOpen;
    const inspectorExpanded = agenticReviewDocked() ? Boolean(run) && !state.agenticInspectorCollapsed : state.agenticWorkInspectorOpen;
    const mode = agenticLayoutMode();
    const showDiffDock = mode === 'ultrawide' && inspectorExpanded && Boolean(run);
    const pendingApprovals = agenticApprovalRowsForRun(activeRun, state.agenticApprovals).length;
    const selectedIsActive = run && activeRun && agenticRunIdValue(run) === agenticRunIdValue(activeRun);
    const headerApprovals = selectedIsActive && runWorkspaceView.agenticRunPresentation(run).status === 'waiting_approval' ? pendingApprovals : 0;
    const checks = runWorkspaceView.agenticVerificationRows(run);
    const summary = run ? verificationSummary(run, checks) : '';

    if (!preservedMessages) unmountAgenticMessages();
    const html = `
      <div class="agentic-focused-workspace${historyDocked && historyExpanded ? ' history-docked' : ''}${inspectorExpanded ? '' : ' inspector-collapsed'}" data-agentic-workspace-shell data-agentic-layout="${mode}">
        ${historyView.renderAgenticHistoryOverlay({ docked: historyDocked, hasWorkspace, newTaskDisabled: inputBlocked || attachmentBusy })}

        <div class="agentic-workbench-header">
          ${runWorkspaceView.renderAgenticRunHeader({
            run, runTitle: run ? agenticRunTitle(run) : '',
            workspaceName: hasWorkspace ? historyView.workspaceIdentity().name : '', workspaceKind: state.agenticWorkspaceKind,
            branch: state.agenticGitStatus?.branch || '', pendingApprovals: headerApprovals,
            newTaskDisabled: inputBlocked || attachmentBusy,
            historyExpanded, inspectorExpanded, inlineReview: Boolean(run) && mode === 'portrait-wide'
          })}
        </div>

        ${renderAgenticReview(run, hasWorkspace, inspectorExpanded, mode, summary)}
        <aside class="agentic-diff-dock" data-agentic-diff-dock aria-label="변경 미리보기"${showDiffDock ? '' : ' hidden'}>
          ${showDiffDock ? renderAgenticDiffPreview(hasWorkspace) : ''}
        </aside>

        <main class="panel agentic-run-canvas">
          ${runWorkspaceView.renderAgenticCenterTabs({
            hasRun: Boolean(run),
            pendingApprovals: headerApprovals ? 0 : pendingApprovals,
            changedFiles: changedFileCount(),
            activityCount: agenticRunEventList(run).length,
            verificationCount: checks.length,
            toolsHtml: `${renderAgenticCommandBadge(run)}${run && !['running', 'waiting_approval'].includes(runStatus) ? '<button type="button" class="secondary slim-btn" data-agentic-jump-result>결과로 이동</button>' : ''}<button type="button" class="secondary slim-btn agentic-jump-latest hidden" id="agenticJumpToLatestBtn" hidden>최신으로 이동</button>${conversationFindToolbarHtml('agentic')}`
          })}
          <div class="agentic-center-stage">
            <section id="agenticDocumentPanel" role="tabpanel" aria-labelledby="agenticCenterTab-document" data-agentic-center-panel="document" ${centerView === 'document' ? '' : 'hidden'}>${runWorkspaceView.renderAgenticWorkDocument(run)}</section>
            <section id="agenticChangesPanel" role="tabpanel" aria-labelledby="agenticCenterTab-changes" data-agentic-center-panel="changes" ${centerView === 'changes' ? '' : 'hidden'}>${renderAgenticGitView(hasWorkspace)}</section>
            <section id="agenticConversationPanel" role="tabpanel" aria-labelledby="agenticCenterTab-conversation" data-agentic-center-panel="conversation" ${centerView === 'conversation' ? '' : 'hidden'}>${renderAgenticAnswerViewer({ hasWorkspace })}</section>
            <section id="agenticVerificationPanel" role="tabpanel" aria-labelledby="agenticCenterTab-verification" data-agentic-center-panel="verification" ${centerView === 'verification' ? '' : 'hidden'}>${runWorkspaceView.renderAgenticVerificationView(run)}</section>
            <section id="agenticLogsPanel" role="tabpanel" aria-labelledby="agenticCenterTab-logs" data-agentic-center-panel="logs" ${centerView === 'logs' ? '' : 'hidden'}>${runWorkspaceView.renderAgenticCommandLog(run)}</section>
          </div>
          ${renderPortraitReview(run, hasWorkspace, mode, summary)}
          ${renderAgenticComposer(composerContext)}
        </main>
        <button type="button" class="agentic-drawer-scrim" data-agentic-drawer-scrim aria-label="패널 닫기"></button>
      </div>
      ${typeof renderSshSheet === 'function' ? renderSshSheet() : ''}
    `;
    if (keepEditor) updateShellKeepingEditor(host, html, Boolean(preservedMessages));
    else host.innerHTML = html;
    // Restore log nodes before transcript rendering can refresh the inspector.
    executionLogView?.sync(run, preservedLog, runWorkspaceView.agenticCommandLogRows(run));
    const placeholderPrompt = document.getElementById('agenticTaskPrompt');
    const retainedPrompt = promptNodes.get(draftKey);
    if (retainedPrompt && placeholderPrompt && retainedPrompt !== placeholderPrompt) {
      retainedPrompt.disabled = placeholderPrompt.disabled;
      if (retainedPrompt.value !== String(state.agenticTaskDraft || '')) retainedPrompt.value = String(state.agenticTaskDraft || '');
      if (retainedPrompt.isConnected && typeof placeholderPrompt.parentElement.moveBefore === 'function') {
        placeholderPrompt.parentElement.moveBefore(retainedPrompt, placeholderPrompt);
        placeholderPrompt.remove();
      } else placeholderPrompt.replaceWith(retainedPrompt);
      retainedPrompt.id = 'agenticTaskPrompt';
    }
    const prompt = document.getElementById('agenticTaskPrompt');
    if (prompt) {
      if (prompt.value !== String(state.agenticTaskDraft || '')) prompt.value = String(state.agenticTaskDraft || '');
      prompt.dataset.draftKey = draftKey;
      prompt.tabIndex = 0;
      if (draft) prompt.setSelectionRange(draft.selectionStart, draft.selectionEnd, draft.selectionDirection);
    }
    if (preservedMessages) {
      const placeholder = document.getElementById('agenticMessages');
      if (placeholder) {
        if (placeholder !== preservedMessages) placeholder.replaceWith(preservedMessages);
        restoreAgenticMessagesAfterViewRender(preservedMessages);
      }
    }
    renderAgenticAttachmentPreview();
    resizePrompt();
    if (prompt && draft) prompt.scrollTop = draft.scrollTop;
    if (!preservedMessages || !renderAgenticRunMessagesFromState(options.refreshRunId)) {
      renderAgenticMessages();
    }
    bindAgenticOutputScroll();
    restoreAgenticPromptFocus(host, promptFocus);
    if (runActionFocused && !host.classList.contains('hidden')) focusElementWithoutScroll(host.querySelector('#startAgenticRunBtn'));
    syncSlashPicker?.();
    syncAgenticElapsedClock(run);
    syncAgenticApprovalFocus(selectedAgenticRun());
  }

  function mount() {
    const host = document.getElementById('view-agentic');
    if (!host) return;
    render();
  }

  function onModelsChanged() {
    if (!state.modelOptionsLoading && state.view === 'agentic') render();
  }

  return {
    mount,
    render,
    resizePrompt,
    capturePrompt,
    finishComposition,
    setAttachmentPanelOpen,
    onModelsChanged,
    renderAttachmentPreview: renderAgenticAttachmentPreview,
    renderOutputApprovalPanel: renderAgenticOutputApprovalPanel,
    renderOutcome: renderAgenticOutcome,
    renderTodoPanelMount: renderAgenticTodoPanelMount,
    renderHistoryListMount: renderAgenticHistoryListMount,
    syncComposerStatus: syncAgenticComposerStatus
  };
}

module.exports = { createAgenticView };
