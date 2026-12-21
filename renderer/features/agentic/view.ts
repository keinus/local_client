const { completionPresentation } = require('../../../src/agentic/completionStatus');
const { isAgenticConnectionFailure, failedAgenticInput } = require('./failure-recovery');
const { agenticLayoutMode, agenticHistoryDocked, agenticReviewDocked, agenticDiffPlacement } = require('./layout');
const { currentAgenticFollowUpQueue, activeAgenticFollowUpScope } = require('./follow-ups');
const { pendingAgenticUserInput, renderAgenticUserInput } = require('./user-input');
const { mountAgenticWikiReview } = require('./wiki-review');
const { canChooseComputerWindow, selectedComputerWindow } = require('./computer-use');

const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function createAgenticView(dependencies: any = {}) {
  const {
    state,
    composerState,
    transcript,
    transcriptView,
    git,
    syncGitWorkbench,
    getAppApi,
    getMarkdownViewer,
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
    syncSshSheet,
    syncSlashPicker,
    followUpsAvailable
  } = dependencies;
  const {
    agenticCommandOptions,
    renderAgenticCommandBadge,
    agenticRunTitle,
    agenticRunTimeLabel,
    agenticRunIdValue,
    agenticRunEventList,
    agenticThreadUserInput,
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
  const { renderAgenticReviewGit, renderAgenticDiffPreview } = git;
  const {
    selectedAgenticRun,
    activeAgenticRun,
    agenticRunMatchesCurrentThread,
    agenticTodoPanelRun,
    agenticModelLocked,
    resolveAgenticModelSelection
  } = workspace;
  const { findModelRecord, agenticCapableModelRecords } = modelService;

  let agenticElapsedTimer = null;
  let focusedApprovalId = '';
  let focusedApprovalRunId = '';
  let deferredRender = null;
  let renderingShellMessages = false;
  const promptNodes = new Map();
  const attachmentPreviewMarkup = new WeakMap();
  let promptParking = null;

  function hasDraftContent(textRequired = false) {
    return Boolean(String(state.agenticTaskDraft || '').trim() || (!textRequired && state.agenticAttachments?.length));
  }

  function syncDraftRunAction() {
    const pending = state.agenticFollowUpSubmission;
    const sendingHere = pending && pending.key === composerState?.keyFor();
    for (const button of document.querySelectorAll('#view-agentic [data-accepts-draft]')) {
      button.disabled = Number(state.agenticAttachmentPendingCount || 0) > 0 ||
        Boolean(button.dataset.agenticFollowUpSubmit ? pending : sendingHere) || !hasDraftContent(button.dataset.acceptsDraft === 'reply') ||
        button.hasAttribute('data-agentic-steering-blocked');
    }
  }

  function capturePrompt() {
    const draft = composerState?.capturePrompt(document.getElementById('agenticTaskPrompt'));
    syncDraftRunAction();
    return draft;
  }

  function finishComposition() {
    capturePrompt();
    if (!deferredRender) return;
    const options = deferredRender;
    deferredRender = null;
    render(options);
  }

  function syncPanelChildren(parent, children, nextChildren) {
    for (let i = 0; i < Math.max(children.length, nextChildren.length); i++) {
      if (!nextChildren[i]) children[i].remove();
      else if (!children[i]) parent.appendChild(nextChildren[i]);
      else syncPanelNode(children[i], nextChildren[i]);
    }
  }

  // Update panel markup in place to retain native focus, disclosure and scrolling without measuring layout.
  function syncPanelNode(previous, next) {
    // Typing changes an input's live value without changing its HTML attribute.
    // Reconcile controlled fields even when their surrounding markup still matches.
    const fields = 'input[value], select';
    if (previous.isEqualNode(next) && !previous.matches?.(fields) && !previous.querySelector?.(fields)) return;
    if (previous.nodeType !== Node.ELEMENT_NODE || previous.nodeName !== next.nodeName || previous.id !== next.id) {
      previous.replaceWith(next);
      return;
    }
    if (previous.hasAttribute('data-agentic-full-log')) {
      if (previous.dataset.scope !== next.dataset.scope) previous.replaceWith(next);
      return;
    }
    if (previous.hasAttribute('data-agentic-wiki-review')) {
      if (previous.dataset.agenticWikiReview !== next.dataset.agenticWikiReview) previous.replaceWith(next);
      return;
    }
    if (previous.hasAttribute('data-agentic-legacy-body') || previous.id === 'agenticJumpToLatestBtn') return;
    const verificationRow = previous.hasAttribute('data-agentic-verification-status');
    if (verificationRow && previous.querySelector('strong')?.textContent !== next.querySelector('strong')?.textContent) {
      previous.replaceWith(next);
      return;
    }
    // A refreshed file or history list can put a different action in the same position.
    if (previous === document.activeElement && previous.tagName === 'BUTTON' && previous.getAttributeNames().some(name =>
      name.startsWith('data-') && name !== 'data-agentic-history-status' && previous.getAttribute(name) !== next.getAttribute(name))) {
      previous.replaceWith(next);
      return;
    }
    for (const name of previous.getAttributeNames()) {
      if (name === 'open' && previous.tagName === 'DETAILS') continue;
      if (!next.hasAttribute(name)) previous.removeAttribute(name);
    }
    if (previous.tagName === 'INPUT' && next.hasAttribute('value') && previous.value !== next.value) {
      previous.value = next.value;
    }
    const selectedValue = previous.tagName === 'SELECT' ? next.value : null;
    for (const name of next.getAttributeNames()) {
      const value = next.getAttribute(name);
      if (previous.getAttribute(name) !== value) previous.setAttribute(name, value);
    }
    const detail = verificationRow && previous.querySelector('details');
    const focused = detail && detail.contains(document.activeElement);
    syncPanelChildren(previous, Array.from(previous.childNodes), Array.from(next.childNodes));
    if (selectedValue !== null && previous.value !== selectedValue) previous.value = selectedValue;
    if (detail && !detail.isConnected && (detail.open || focused)) {
      const replacement = previous.querySelector('details');
      if (replacement) {
        replacement.open = detail.open;
        if (focused) replacement.querySelector('summary')?.focus({ preventScroll: true });
      }
    }
  }

  function syncPanelMarkup(panel, markup) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    syncPanelNode(panel, template.content.firstElementChild);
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
    if (shell.className !== nextShell.className) shell.className = nextShell.className;
    if (shell.dataset.agenticLayout !== nextShell.dataset.agenticLayout) shell.dataset.agenticLayout = nextShell.dataset.agenticLayout;
    const sameRun = shell.querySelector('[data-agentic-full-log]')?.dataset.scope === nextShell.querySelector('[data-agentic-full-log]')?.dataset.scope;
    for (const selector of ['.agentic-diff-dock', '.agentic-task-inbox',
      '.agentic-workbench-header', '.agentic-work-inspector', '.agentic-drawer-scrim', '.agentic-center-bar']) {
      const previous = shell.querySelector(selector);
      const next = nextShell.querySelector(selector);
      const dockChanged = previous.classList.contains('is-docked') !== next.classList.contains('is-docked');
      if (dockChanged || (!sameRun && selector === '.agentic-work-inspector') || (!keepMessages && selector === '.agentic-center-bar')) previous.replaceWith(next);
      else syncPanelNode(previous, next);
    }
    const stage = canvas.querySelector('.agentic-center-stage');
    const nextStage = nextCanvas.querySelector('.agentic-center-stage');
    for (const panel of Array.from(stage.children)) {
      const nextPanel = nextStage.querySelector(`#${panel.id}`);
      if (panel.id !== 'agenticConversationPanel') {
        if (!sameRun && ['agenticVerificationPanel', 'agenticLogsPanel'].includes(panel.id)) panel.replaceWith(nextPanel);
        else syncPanelNode(panel, nextPanel);
      } else if (!keepMessages) panel.replaceWith(nextPanel);
      else {
        // Streaming text, selection and native scroll state stay in the connected DOM.
        if (panel.hidden !== nextPanel.hidden) panel.hidden = nextPanel.hidden;
        const messageStage = panel.querySelector('.agentic-message-stage');
        const nextClass = nextPanel.querySelector('.agentic-message-stage').className;
        if (messageStage.className !== nextClass) messageStage.className = nextClass;
        const previous = messageStage.querySelector('.agentic-empty-state');
        const next = nextPanel.querySelector('.agentic-empty-state');
        if (previous && next) syncPanelNode(previous, next);
        else if (previous) previous.remove();
        else if (next) messageStage.prepend(next);
      }
    }
    if (composer.hidden !== nextComposer.hidden) composer.hidden = nextComposer.hidden;
    for (const selector of ['[data-agentic-goal]', '[data-agentic-follow-up-queue]', '.agentic-composer-hint', '.agentic-computer-status']) {
      syncPanelNode(composer.querySelector(selector), nextComposer.querySelector(selector));
    }
    const question = composer.querySelector('[data-agentic-user-input]');
    const nextQuestion = nextComposer.querySelector('[data-agentic-user-input]');
    if (question?.dataset.requestId !== nextQuestion?.dataset.requestId || question?.dataset.runId !== nextQuestion?.dataset.runId ||
      question?.dataset.page !== nextQuestion?.dataset.page || question?.dataset.status !== nextQuestion?.dataset.status) {
      question?.remove();
      if (nextQuestion) composer.insertBefore(nextQuestion, composer.querySelector('[data-agentic-follow-up-queue]'));
    }
    const inputShell = composer.querySelector('.composer-input-shell');
    const prompt = inputShell.querySelector('pa-prompt-editor');
    const nextInputShell = nextComposer.querySelector('.composer-input-shell');
    const nextPrompt = nextInputShell.querySelector('pa-prompt-editor');
    if (prompt.disabled !== nextPrompt.hasAttribute('disabled')) prompt.disabled = nextPrompt.hasAttribute('disabled');
    for (const name of ['placeholder', 'aria-label', 'aria-description', 'title']) {
      if (prompt.getAttribute(name) !== nextPrompt.getAttribute(name)) prompt.setAttribute(name, nextPrompt.getAttribute(name) || '');
    }
    // All controls follow the editor. Retain the editor even when a control is inserted/removed.
    syncPanelChildren(inputShell, Array.from(inputShell.children).slice(1), Array.from(nextInputShell.children).slice(1));
    for (const selector of ['.agentic-composer-context', '.agentic-composer-notice']) {
      const previous = composer.querySelector(selector);
      const next = nextComposer.querySelector(selector);
      if (previous && next) syncPanelNode(previous, next);
      else if (previous) previous.remove();
      else if (next) composer.insertBefore(next, selector === '.agentic-composer-context' ? composer.firstChild : null);
    }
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
    syncDraftRunAction();
    const host = document.getElementById('agenticAttachmentPreview');
    const attachBtn = document.getElementById('attachAgenticFileBtn');
    const attachments = Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [];
    if (attachBtn) {
      const sendingHere = state.agenticFollowUpSubmission?.key && state.agenticFollowUpSubmission.key === composerState?.keyFor();
      attachBtn.disabled = Boolean(sendingHere) || (agenticInputBlocked() && !followUpScope()) ||
        Number(state.agenticAttachmentPendingCount || 0) > 0 || !state.agenticWorkspaceId;
    }
    if (!host) return;
    host.classList.toggle('hidden', !attachments.length);
    if (!attachments.length) {
      if (host.firstChild) host.replaceChildren();
      attachmentPreviewMarkup.delete(host);
      return;
    }
    host.classList.toggle('is-expanded', state.agenticAttachmentPanelOpen === true);
    const markup = `<button type="button" class="secondary slim-btn agentic-attachment-summary" data-agentic-attachments-toggle aria-expanded="${state.agenticAttachmentPanelOpen === true}">첨부 ${attachments.length}개 · ${state.agenticAttachmentPanelOpen ? '접기' : '자세히'}</button>` + attachments.map((attachment, index) => {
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
    if (attachmentPreviewMarkup.get(host) !== markup) {
      host.innerHTML = markup;
      attachmentPreviewMarkup.set(host, markup);
    }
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
      <div id="agenticCommandMenu" class="agentic-command-menu" role="menu" aria-label="파일 첨부 및 작업 모드">
        <button type="button" role="menuitem" data-agentic-command-menu-action="attach" ${(state.agenticAttachments || []).length >= CHAT_ATTACHMENT_MAX_COUNT ? 'disabled title="첨부는 최대 4개까지 가능합니다"' : ''}>파일 첨부</button>
        ${agenticCommandOptions().map(({ command, label, token }) => `
          <button type="button" role="menuitem" data-agentic-command-menu-action="command" data-agentic-command="${escAttr(command)}"><span>${esc(label)}</span><small>${esc(token)}</small></button>
        `).join('')}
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
    const incomplete = Math.max(0, progress.total - progress.completed);
    const verification = runWorkspaceView.agenticVerificationSummary(run);
    const completion = verification.completion;
    const presentation = completionPresentation(completion);
    const title = normalized === 'completed' ? presentation.title : normalized === 'failed' ? '작업 실패' : '작업 취소';
    const showHeading = normalized !== 'completed' || presentation.showNotice !== false;
    const outcomeStatus = normalized === 'completed' && presentation.taskStatus !== 'complete' ? presentation.taskStatus : normalized;
    const missing = Math.max(incomplete, (completion?.assessment?.requirements || []).filter(row => row.status === 'missing').length
      + (completion?.assessment?.unmetUserRequests || []).length);
    const failure = normalized === 'failed'
      ? String(run?.error || run?.statusDetail || '활동 로그에서 실패 원인을 확인하세요.')
      : '';
    const threadId = run?.threadId || run?.thread_id;
    const workspaceId = run?.workspaceId || run?.workspace_id;
    const sameContext = threadId && threadId === state.agenticThreadId && (!workspaceId || workspaceId === state.agenticWorkspaceId);
    const original = failure && sameContext ? failedAgenticInput(run) : null;
    const retry = original?.canRetry && workspaceId && !transcript.agenticThreadUserInput(threadId);
    const recoveryBusy = original && (agenticInputBlocked(activeAgenticRun()) || Number(state.agenticAttachmentPendingCount || 0) > 0);
    const showVerification = verification.rows.length || (!verification.native && normalized === 'completed');
    if (!showHeading && !showVerification && !missing) return '';
    return `
      <section class="agentic-outcome" data-agentic-outcome data-agentic-outcome-status="${outcomeStatus}" aria-live="polite">
        ${showHeading ? `<header><strong>${title}</strong>${failure ? `<span>${esc(failure)}</span>` : ''}</header>` : ''}
        ${missing ? `<p>남은 작업 ${formatNumber(missing)}개</p>` : ''}
        <div class="agentic-outcome-actions">
          ${failure && isAgenticConnectionFailure(run) ? '<button type="button" class="secondary slim-btn" data-agentic-connection-settings>연결 설정 열기</button>' : ''}
          ${original?.prompt.trim() && agenticRunIdValue(run) ? `<button type="button" class="secondary slim-btn" data-agentic-recover-run="${escAttr(agenticRunIdValue(run))}" data-agentic-recovery-mode="${retry ? 'retry' : 'restore'}"${recoveryBusy ? ' disabled' : ''}>${retry ? '원래 지시로 재시도' : '원래 지시 불러오기'}</button>` : ''}
          ${showVerification ? `<button type="button" class="secondary slim-btn" data-agentic-center-view="verification">${esc(verification.label)}</button>` : ''}
          ${normalized === 'failed' ? '<button type="button" class="secondary slim-btn" data-agentic-center-view="logs">실패 로그 보기</button>' : ''}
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

  function syncProjectGitPanels(host, hasWorkspace) {
    function syncContents(panel, markup) {
      const template = document.createElement('template');
      template.innerHTML = markup;
      syncPanelChildren(panel, Array.from(panel.childNodes), Array.from(template.content.childNodes));
    }
    const documentPanel = host.querySelector('#agenticDocumentPanel:not([hidden])');
    if (documentPanel) syncContents(documentPanel, runWorkspaceView.renderAgenticWorkDocument(selectedAgenticRun()));
    syncGitWorkbench?.(host.querySelector('#agenticChangesPanel'));
    const review = host.querySelector('[data-agentic-review-git]');
    if (review) syncContents(review, renderAgenticReviewGit(hasWorkspace, { inlinePreview: review.dataset.agenticReviewGit === 'inline' }));
    const branch = host.querySelector('[data-agentic-git-branch]');
    if (branch) branch.textContent = state.agenticGitStatus?.branch || '';
    const dock = host.querySelector('[data-agentic-diff-dock]:not([hidden])');
    if (dock) syncContents(dock, renderAgenticDiffPreview(hasWorkspace));
    const count = changedFileCount();
    const tab = host.querySelector('#agenticCenterTab-changes');
    if (tab) tab.textContent = count ? `변경 ${formatNumber(count)}` : '변경';
    const reviewTab = host.querySelector('[data-agentic-review-tab="changes"]');
    if (reviewTab) reviewTab.textContent = count ? `변경 ${formatNumber(count)}` : '변경';
  }

  function renderVerificationShortcut(summary) {
    return `<button type="button" class="agentic-verify-summary" data-agentic-center-view="verification">
      <strong>검증 결과</strong><span data-agentic-verification-label>${esc(summary)}</span>
    </button>`;
  }

  function renderAgenticReview(run, hasWorkspace, open, mode, verification, sharedReview) {
    const changed = changedFileCount();
    const tabs = [['changes', changed ? `변경 ${formatNumber(changed)}` : '변경'], ['verification', verification.tabLabel],
      ['logs', '실행 기록'], ['activity', '요청·계획']]
      .filter(([tab]) => (tab === 'activity' ? 'document' : tab) !== state.agenticCenterView);
    const api = getAppApi?.();
    if (api?.wikiListDocs && api?.wikiGetDoc) tabs.push(['wiki', 'Wiki 원문']);
    const selected = tabs.some(([tab]) => tab === (state.agenticReviewTab || 'changes'))
      ? state.agenticReviewTab || 'changes' : state.agenticCenterView === 'document' ? 'changes' : 'activity';
    const fullView = selected === 'activity' ? 'document' : selected;
    const inlinePreview = agenticDiffPlacement(mode) === 'inline';
    return `
      <aside id="agenticWorkInspector" class="panel agentic-work-inspector${state.agenticWorkInspectorOpen ? ' is-open' : ''}"
        data-agentic-work-inspector aria-labelledby="agenticReviewTitle" ${open ? '' : 'inert'}>
        <header class="agentic-review-header">
          <h2 id="agenticReviewTitle">${selected === 'wiki' ? '원문 대조' : '작업 검토'}</h2>
          ${sharedReview && selected !== 'wiki' ? `<button type="button" class="secondary slim-btn" data-agentic-center-view="${fullView}">크게 보기</button>` : ''}
          <button type="button" class="secondary slim-btn" data-agentic-inspector-toggle aria-label="작업 검토 닫기">닫기</button>
        </header>
        <div class="agentic-review-tabs" role="group" aria-label="작업 검토 보기">
          ${tabs.map(([tab, label]) => `<button type="button" class="secondary slim-btn" data-agentic-review-tab="${tab}" aria-pressed="${selected === tab}"${tab === 'verification' ? ` title="${escAttr(verification.label)}"` : ''}>${esc(label)}</button>`).join('')}
        </div>
        <div class="agentic-review-scroll">
          ${runWorkspaceView.renderAgenticReviewSummary(run, agenticApprovalRowsForRun(run, state.agenticApprovals))}
          ${selected === 'changes' && open ? `<div data-agentic-review-git="${inlinePreview ? 'inline' : 'separate'}">${renderAgenticReviewGit(hasWorkspace, { inlinePreview })}</div>` : ''}
          ${selected === 'logs' && open ? runWorkspaceView.renderAgenticActivityView(run) : ''}
          ${selected === 'wiki' && open ? `<section data-agentic-wiki-review="${escAttr(JSON.stringify([state.agenticWorkspaceId, agenticRunIdValue(run)]))}"></section>` : ''}
          <div ${selected === 'activity' ? '' : 'hidden'}>
            ${run ? `<p class="agentic-review-request">${esc(run.prompt || run.task || '')}</p>` : ''}
            <div id="agenticTodoInspectorMount">${runWorkspaceView.renderAgenticActivityTree(run)}</div>
            ${renderAgenticWorkspaceScopeSummary()}
          </div>
          ${selected === 'verification' ? `<div class="agentic-review-verification">
            ${runWorkspaceView.renderAgenticVerificationView(run, verification)}
          </div>` : ''}
          ${run && open && selected === 'changes' && state.agenticCenterView !== 'verification' ? renderVerificationShortcut(verification.label) : ''}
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
    if (renderingShellMessages) return;
    const run = selectedAgenticRun();
    const presentation = runWorkspaceView.agenticRunPresentation(run);
    const reviewSummary = document.querySelector('[data-agentic-review-summary]');
    if (run && reviewSummary) {
      syncPanelMarkup(reviewSummary, runWorkspaceView.renderAgenticReviewSummary(run, agenticApprovalRowsForRun(run, state.agenticApprovals), presentation));
    }
    const mount = document.getElementById('agenticTodoInspectorMount');
    if (mount?.firstElementChild) syncPanelMarkup(mount.firstElementChild, runWorkspaceView.renderAgenticTodoInspector(run));
    const verification = runWorkspaceView.agenticVerificationSummary(run);
    const verificationTab = document.getElementById('agenticCenterTab-verification');
    const verificationChanged = verificationTab && verificationTab.title !== verification.label;
    if (verificationChanged) {
      for (const tab of document.querySelectorAll<HTMLElement>('#agenticCenterTab-verification, [data-agentic-review-tab="verification"]')) {
        tab.title = verification.label;
        tab.textContent = verification.tabLabel;
      }
      for (const label of document.querySelectorAll('#view-agentic [data-agentic-verification-label]')) label.textContent = verification.label;
    }
    if (verificationChanged || state.agenticCenterView === 'verification' || state.agenticReviewTab === 'verification') {
      const markup = runWorkspaceView.renderAgenticVerificationView(run, verification);
      for (const panel of document.querySelectorAll('#view-agentic [data-agentic-verification-view]')) syncPanelMarkup(panel, markup);
    }
    const historyRow = document.querySelector<HTMLElement>('[data-agentic-history-list] [aria-current="true"][data-agentic-run-id]');
    if (historyRow && historyRow.dataset.agenticRunId === agenticRunIdValue(run) &&
        historyRow.dataset.agenticHistoryStatus !== presentation.conversationStatus) {
      renderAgenticHistoryListMount();
    }
    const commandLog = document.querySelector('[data-agentic-command-log]');
    if (commandLog) syncPanelMarkup(commandLog, runWorkspaceView.renderAgenticCommandLog(run));
    const reviewLog = document.querySelector('[data-agentic-activity-view]');
    if (reviewLog) syncPanelMarkup(reviewLog, runWorkspaceView.renderAgenticActivityView(run));
    executionLogView?.sync(run, null, runWorkspaceView.agenticCommandLogRows(run), verification.completion);
    const status = document.querySelector<HTMLElement>('[data-agentic-run-status-label]');
    if (status) {
      status.className = `pill ${presentation.tone}`;
      status.dataset.agenticRunStatus = presentation.status;
      status.textContent = presentation.statusLabel;
    }
    syncAgenticCurrentActivity(presentation);
  }

  function syncAgenticCurrentActivity(presentation = null) {
    const label = document.querySelector<HTMLElement>('[data-agentic-current-activity]');
    if (!label) return;
    const { source, activityLabel, runLabel } = presentation
      ? { source: presentation.activitySource, activityLabel: presentation.activityLabel, runLabel: presentation.statusLabel }
      : agenticCurrentActivity(selectedAgenticRun());
    if (label.dataset.agenticActivitySource !== source) label.dataset.agenticActivitySource = source;
    if (label.textContent !== activityLabel) label.textContent = activityLabel;
    label.hidden = activityLabel === runLabel;
  }

  function renderAgenticHistoryListMount() {
    const mount = document.querySelector('[data-agentic-history-list]');
    if (!mount) return;
    const html = historyView.renderAgenticHistoryList();
    if (mount.firstElementChild) syncPanelMarkup(mount.firstElementChild, html);
    else mount.innerHTML = html;
  }

  function renderAgenticAnswerViewer(context: any = {}) {
    const run = selectedAgenticRun();
    if (!run) {
      return `
        <section class="agentic-answer-viewer">
          <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage is-empty">
            ${context.hasWorkspace ? `
              <div class="agentic-empty-state" data-agentic-ready-state>
                <h3>어떤 작업을 할까요?</h3>
              </div>
            ` : `
              <div class="agentic-empty-state">
                <h3>작업할 프로젝트를 선택하세요</h3>
                <button type="button" class="primary" data-agentic-workspace-picker>프로젝트 폴더 선택</button>
              </div>
            `}
            <div id="agenticMessages" class="messages chat-messages agentic-messages" data-scroll-owner="agentic" role="log" aria-label="Agentic 실행 대화"></div>
          </div>
        </section>
      `;
    }

    return `
      <section class="agentic-answer-viewer">
        <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage">
          <div id="agenticMessages" class="messages chat-messages agentic-messages" data-scroll-owner="agentic" role="log" aria-label="Agentic 실행 대화"></div>
        </div>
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


  function renderAgenticModelControl(context) {
    const selectedModel = resolveAgenticModelSelection();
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
    const disabled = agenticModelLocked?.();
    const currentModel = context.inputBlocked ? context.run?.model : '';
    const helperText = currentModel ? '모델 변경은 다음 요청부터 적용됩니다' : '이번 요청에 사용할 모델';
    return `
      <label class="agentic-model-control">
        <span>${currentModel ? '다음 모델' : '모델'}</span>
        <select id="agenticModelSelect" title="${escAttr(helperText)}" aria-label="Agentic 모델" ${disabled ? 'disabled' : ''}>
          ${rows.map((row) => `
            <option value="${escAttr(row.id)}" title="${escAttr(row.id)}" ${row.id === selectedModel ? 'selected' : ''}>${esc(row.label || row.id)}</option>
          `).join('')}
        </select>
        ${currentModel && currentModel !== selectedModel ? `<small data-agentic-current-model role="status" title="${escAttr(currentModel)}">현재 작업 · ${esc(currentModel)}</small>` : ''}
      </label>
    `;
  }

  function renderAgenticRunAction(context) {
    const stopping = state.agenticCanceling === true;
    const active = state.agenticRunning === true || stopping;
    const status = String(context.run?.status || '').trim().toLowerCase();
    const startLabel = context.attachmentBusy ? '첨부 처리 중...'
      : context.inputBlocked ? (status === 'waiting_approval' ? '승인 대기' : '실행 중') : context.userInput ? '답변 보내기' : '실행';
    const label = active ? (stopping ? '중지 중…' : '중지') : startLabel;
    const enabled = active ? context.hasWorkspace : context.canStart && hasDraftContent(Boolean(context.userInput));
    return `<button type="button" id="startAgenticRunBtn" class="composer-send-btn${label === '실행' ? ' send-icon' : ''}"
      data-agentic-run-action="${active ? 'cancel' : 'start'}"${!active && context.canCompose && !context.queue?.starting ? ` data-accepts-draft="${context.userInput ? 'reply' : 'prompt'}"` : ''} title="${escAttr(label)}"${enabled ? '' : ' disabled'}${stopping ? ' aria-disabled="true"' : ''}>${esc(label)}</button>`;
  }

  function followUpScope() {
    return followUpsAvailable?.() && activeAgenticFollowUpScope(state, activeAgenticRun(), selectedAgenticRun());
  }

  function renderFollowUpQueue({ queue, canFollowUp, canStart, userInput, steeringBlocked }) {
    if (!queue?.items.length) return '<section data-agentic-follow-up-queue hidden></section>';
    const pauseLabel = {
      cancelled: '실행 중지로 일시정지',
      failed: '실행 오류로 일시정지',
      needs_reply: '답변을 기다리는 중',
      waiting_approval: '승인을 기다리는 중',
      blocked: '목표 실행이 중단되어 일시정지',
      start_failed: '대기 지시 시작 실패'
    }[queue.paused];
    return `<section class="agentic-follow-up-queue" data-agentic-follow-up-queue aria-label="후속 지시 대기열">
      <div class="agentic-follow-up-queue-header">
        <strong role="status">대기열 ${queue.items.length}건</strong>
        ${pauseLabel ? `<span role="status">${esc(pauseLabel)}</span>` : ''}
        ${pauseLabel && canStart && !userInput && queue.paused !== 'needs_reply' ? '<button type="button" class="secondary slim-btn" data-agentic-follow-up-action="resume">대기열 재개</button>' : ''}
      </div>
      <ol class="agentic-follow-up-items">
        ${queue.items.map(item => `<li>
          <span class="agentic-follow-up-text" title="${escAttr([item.model, item.text].filter(Boolean).join(' · '))}">${esc(item.text)}</span>
          ${item.attachmentCount ? `<small>첨부 ${item.attachmentCount}개</small>` : ''}
          ${queue.busyId === item.id ? `<small role="status">${queue.starting ? '시작 중…' : '전송 중…'}</small>` : ''}
          ${canFollowUp && item.canSteer && !steeringBlocked ? `<button type="button" class="secondary slim-btn" data-agentic-follow-up-action="steer-queued" data-follow-up-id="${escAttr(item.id)}"${queue.busyId ? ' disabled' : ''}>스티어링</button>` : ''}
          <button type="button" class="secondary slim-btn" data-agentic-follow-up-action="remove" data-follow-up-id="${escAttr(item.id)}" title="이 지시를 대기열에서 삭제"${queue.busyId === item.id ? ' disabled' : ''}>삭제</button>
        </li>`).join('')}
      </ol>
    </section>`;
  }

  function renderFollowUpActions(context) {
    const pending = context.followUpPending ? state.agenticFollowUpSubmission.action : '';
    const disabled = context.attachmentBusy || state.agenticFollowUpSubmission || !hasDraftContent();
    return `<div class="agentic-follow-up-actions" role="group" aria-label="실행 중 후속 지시">
      <button type="button" class="secondary slim-btn" data-agentic-follow-up-submit="queue" data-accepts-draft="prompt" title="현재 실행 후 처리 · Enter"${disabled ? ' disabled' : ''}>${pending === 'queue' ? '추가 중…' : '대기열 추가'}</button>
      <button type="button" class="secondary slim-btn" data-agentic-follow-up-submit="steer" data-accepts-draft="prompt" title="진행 중인 턴에 전달 · Ctrl+Shift+Enter"${context.steeringBlocked ? ' data-agentic-steering-blocked' : ''}${disabled || context.steeringBlocked ? ' disabled' : ''}>${pending === 'steer' ? '전송 중…' : '스티어링'}</button>
    </div>`;
  }

  function agenticContextWindowStatus(run) {
    const usage = agenticRunEventList(run).findLast(event => event?.type === 'context_window')?.output;
    if (!Number.isSafeInteger(usage?.usedTokens) || usage.usedTokens < 0) return null;
    const { usedTokens, contextWindowTokens } = usage;
    const used = compactTokens.format(usedTokens).toLowerCase();
    const limit = contextWindowTokens == null ? '—' : compactTokens.format(contextWindowTokens).toLowerCase();
    return {
      label: `컨텍스트 ${used}/${limit}`,
      title: `${formatNumber(usedTokens)} / ${contextWindowTokens == null ? '—' : formatNumber(contextWindowTokens)} 토큰`
    };
  }

  function renderAgenticGoal() {
    for (const run of transcript.agenticConversationRuns().reverse()) {
      const events = agenticRunEventList(run);
      const update = events.findLast(event => event.type === 'codex_goal');
      const goal = update ? update.output?.goal : run.goal
        || events.findLast(event => event.type === 'done')?.output?.goal
        || (run.completionEvidence || run.stats?.completionEvidence)?.goal;
      // A clear event must stop the search before an older objective resurfaces.
      if (!update && !goal) continue;
      if (!goal?.objective || goal.status === 'complete') return '';
      const { label } = completionPresentation({ engine: 'codex', goal });
      return `<strong>${esc(label)}</strong><span>${esc(goal.objective)}</span>`;
    }
    return '';
  }

  function renderAgenticComposer(context: any = {}) {
    const canChoose = !context.reference && !context.run && getAppApi?.()?.listAgenticComputerWindows
      && canChooseComputerWindow(state);
    const target = canChoose && selectedComputerWindow(state);
    const live = state.agenticRunning && context.run?.computerLabel;
    const label = live || (target && target.title + ' · ' + target.app);
    const computerStatus = !live ? '동작별 승인' : state.agenticCanceling ? '중지 중'
      : agenticApprovalRowsForRun(context.run, state.agenticApprovals).length ? '승인 대기' : '실행 중';
    const contextWindow = agenticContextWindowStatus(context.run);
    const writeMode = state.agenticWorkspacePolicy?.writeMode === 'deny' ? 'deny' : 'allow';
    const writeLabel = writeMode === 'deny' ? '쓰기 차단' : '쓰기 허용';
    const applied = state.configSnapshot?.applied;
    const approvalMode = applied ? (applied.agentic?.approvals?.executionMode === 'manual' ? 'manual' : 'always') : 'unknown';
    const approvalLabel = { manual: '사용자 승인', always: '항상 승인', unknown: '승인 방식 미확인' }[approvalMode];
    const approvalHint = {
      manual: '명령 실행이나 파일 변경에 대한 승인 요청을 직접 확인합니다.',
      always: '작업공간에서 허용된 명령 실행과 파일 변경을 자동 승인합니다.',
      unknown: '현재 실행에 적용할 승인 설정을 확인할 수 없습니다.'
    }[approvalMode];
    const canContinue = context.canStart && agenticRunMatchesCurrentThread(context.run);
    const promptLabel = context.userInput ? '질문에 답변' : context.run ? '후속 지시' : '작업 지시';
    const shortcut = context.canFollowUp ? 'Enter 대기열 추가' : context.userInput ? 'Enter 답변 보내기' : 'Enter 실행';
    const keyboardHelp = `슬래시로 명령과 스킬 열기 · ${shortcut} · Shift+Enter 줄바꿈`;
    const placeholder = context.userInput?.kind === 'secret' ? '비밀 값은 서비스에서 설정하고 완료 여부를 알려 주세요'
      : context.userInput?.kind === 'elicitation' ? '서비스 설정을 완료했는지 알려 주세요'
      : context.userInput ? '질문에 대한 답변을 입력하세요' : context.run ? '후속 지시를 입력하세요' : '작업을 입력하세요';
    return `
      <div class="composer-shell agentic-composer-panel" data-agentic-composer="true" ${context.hasWorkspace ? '' : 'hidden'}>
        <div data-agentic-goal role="status">${renderAgenticGoal()}</div>
        ${context.reference ? `<div class="agentic-composer-context" role="status">이전 결과를 참고하고 있습니다. 작성 대상: ${esc(context.activeTitle)} <button type="button" class="secondary slim-btn" data-agentic-return-active>작성 중인 작업으로</button>${!context.inputBlocked ? '<button type="button" class="secondary slim-btn" data-agentic-continue-selected>이 작업에서 이어서 작성</button>' : ''}</div>` : ''}
        ${renderAgenticUserInput(context.liveQuestion, context.run?.runId || context.run?.run_id, { esc, escAttr }, context.run?.userInputDraft)}
        ${renderFollowUpQueue(context)}
        <div class="agentic-computer-status" role="status" ${label ? '' : 'hidden'}>
          ${label ? `<strong>컴퓨터 제어 · ${computerStatus}</strong>
            <span title="${escAttr(label)}">${esc(label)}</span>
            ${live ? '<kbd title="긴급 정지">Ctrl+Alt+Shift+F12</kbd>' : `
              <button type="button" class="secondary slim-btn" data-agentic-computer="choose">변경</button>
              <button type="button" class="secondary slim-btn" data-agentic-computer="clear">해제</button>`}` : ''}
        </div>
        <div class="composer-field">
          <div id="agenticAttachmentPreview" class="chat-attachment-preview hidden"></div>
          <div class="composer-input-shell">
            <pa-prompt-editor id="agenticTaskPrompt" data-prompt-density="compact" ${context.hasWorkspace ? '' : 'disabled'} data-input-role="combobox" aria-label="${promptLabel}" aria-description="${keyboardHelp}" title="${keyboardHelp}" aria-expanded="false" placeholder="${placeholder}">${esc(state.agenticTaskDraft || '')}</pa-prompt-editor>
            ${renderAgenticCommandMenu(!context.hasWorkspace || context.attachmentBusy || context.followUpPending || (context.inputBlocked && !context.canFollowUp))}
            ${renderAgenticModelControl(context)}
            <span class="agentic-composer-permission" data-write-mode="${escAttr(writeMode)}" title="${approvalHint}">
              <span>${esc(writeLabel)}</span><span class="sr-only">다음 실행의 승인 방식</span><span data-execution-approval="${approvalMode}">${label ? '명령·파일 ' : ''}${approvalLabel}</span>
            </span>
            <input id="agenticFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
            ${context.canFollowUp ? renderFollowUpActions(context) : context.userInput || !context.run ? '' : `<button type="button" class="secondary slim-btn" data-agentic-continue-run title="입력 없이 현재 작업 이어가기" ${canContinue ? '' : 'disabled'}>이어가기</button>`}
            ${renderAgenticRunAction(context)}
          </div>
        </div>
        <div class="agentic-composer-hint">
          ${canChoose && !target ? '<button type="button" class="secondary slim-btn" data-agentic-computer="choose" aria-haspopup="dialog" title="이번 실행에서 제어할 Windows 창 선택">컴퓨터 제어</button>' : ''}
          <span data-agentic-git-branch aria-label="Git 브랜치">${esc(state.agenticGitStatus?.branch || '')}</span>
          <span data-agentic-draft-storage role="status">${esc(composerState?.storageStatus?.() || '')}</span>
          <span data-agentic-context-window${contextWindow ? ` title="${escAttr(contextWindow.title)}"` : ' hidden'}>${esc(contextWindow?.label || '')}</span>
          <span class="agentic-command-hint">/ 명령과 스킬</span>
        </div>
        ${state.agenticComposerNotice ? `<p class="agentic-composer-notice" role="status">${esc(state.agenticComposerNotice)}</p>` : ''}
      </div>
    `;
  }

  function syncAgenticComposerStatus() {
    const draftStatus = document.querySelector('#view-agentic [data-agentic-draft-storage]');
    const notice = composerState?.storageStatus?.() || '';
    if (draftStatus && draftStatus.textContent !== notice) draftStatus.textContent = notice;
    const contextStatus = document.querySelector<HTMLElement>('#view-agentic [data-agentic-context-window]');
    if (!contextStatus) return;
    const contextWindow = agenticContextWindowStatus(activeAgenticRun());
    const label = contextWindow?.label || '';
    const title = contextWindow?.title || '';
    if (contextStatus.textContent !== label) contextStatus.textContent = label;
    if (contextStatus.title !== title) contextStatus.title = title;
    contextStatus.hidden = !contextWindow;
  }

  function syncAgenticElapsedClock() {
    if (agenticElapsedTimer) clearInterval(agenticElapsedTimer);
    agenticElapsedTimer = null;
    const update = () => {
      const { elapsedLabel, live } = runWorkspaceView.agenticRunPresentation(selectedAgenticRun());
      for (const label of document.querySelectorAll('#view-agentic [data-agentic-elapsed]')) {
        if (label.textContent !== elapsedLabel) label.textContent = elapsedLabel;
      }
      if (!live && agenticElapsedTimer) {
        clearInterval(agenticElapsedTimer);
        agenticElapsedTimer = null;
      }
      return live;
    };
    if (update()) agenticElapsedTimer = setInterval(update, 1000);
  }

  function syncAgenticApprovalFocus(run) {
    const rows = agenticApprovalRowsForRun(run, state.agenticApprovals);
    const nextId = String(rows[0]?.id || '');
    if (nextId && nextId !== focusedApprovalId) {
      queueMicrotask(() => focusElementWithoutScroll(
        document.querySelector(`[data-agentic-approval-id="${CSS.escape(nextId)}"]`)
      ));
    } else if (!nextId && focusedApprovalId && focusedApprovalRunId === agenticRunIdValue(run)) {
      queueMicrotask(() => focusElementWithoutScroll(document.querySelector('[data-agentic-run-header]')));
    }
    focusedApprovalId = nextId;
    focusedApprovalRunId = agenticRunIdValue(run);
  }

  function render(options: any = {}) {
    const host = document.getElementById('view-agentic');
    if (!host) return;
    const hasWorkspace = Boolean(state.agenticWorkspaceId);
    if (options.gitOnly) {
      syncProjectGitPanels(host, hasWorkspace);
      return;
    }
    const run = selectedAgenticRun();
    const activeRun = activeAgenticRun();
    const reference = Boolean(run && String(run.threadId || run.thread_id || '') !== String(state.agenticThreadId || ''));
    const inputBlocked = agenticInputBlocked(activeRun);
    const attachmentBusy = Number(state.agenticAttachmentPendingCount || 0) > 0;
    const canFollowUp = Boolean(followUpScope());
    const queue = reference ? null : currentAgenticFollowUpQueue(state);
    const followUpPending = Boolean(state.agenticFollowUpSubmission?.key && state.agenticFollowUpSubmission.key === composerState?.keyFor());
    const canCompose = hasWorkspace && !inputBlocked && !reference;
    const liveQuestion = canFollowUp ? pendingAgenticUserInput(transcript.agenticRunEventList(activeRun)) : null;
    const nativeReview = canFollowUp && state.agenticWorkspaceKind !== 'ssh' && transcript.agenticCommandFromRun(activeRun)?.command === 'review';
    const composerContext = {
      hasWorkspace, run: activeRun, inputBlocked, reference, attachmentBusy, canCompose, canFollowUp, queue, followUpPending,
      userInput: inputBlocked ? null : agenticThreadUserInput(state.agenticThreadId),
      liveQuestion, steeringBlocked: Boolean(liveQuestion || nativeReview),
      canStart: canCompose && !attachmentBusy && !queue?.starting && !followUpPending,
      activeTitle: activeRun ? agenticRunTitle(activeRun) : '새 작업'
    };
    const draft = composerState ? { ...composerState.sync() } : null;
    const draftKey = composerState?.keyFor() || '';
    const previousPrompt = document.getElementById('agenticTaskPrompt');
    const sameDraftKey = previousPrompt?.dataset.draftKey === draftKey;
    if (sameDraftKey && previousPrompt.dataset.composing === 'true') {
      deferredRender = { ...options, preserveMessages: deferredRender?.preserveMessages === false ? false : options.preserveMessages };
      const runAction = host.querySelector('#startAgenticRunBtn');
      if (runAction) runAction.outerHTML = renderAgenticRunAction(composerContext);
      syncAgenticComposerStatus();
      syncAgenticElapsedClock();
      return;
    }
    const keepEditor = sameDraftKey && Boolean(previousPrompt.closest('[data-agentic-composer]'));
    const keepDraft = keepEditor && previousPrompt.value === String(state.agenticTaskDraft || '');
    if (keepDraft) capturePrompt();
    const promptFocus = !keepDraft && sameDraftKey ? captureAgenticPromptFocus(host) : null;
    const runActionFocused = document.activeElement?.id === 'startAgenticRunBtn';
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
    const previousJump = document.getElementById('agenticJumpToLatestBtn');
    const preservedMessages = options.preserveMessages === true
      ? keepEditor ? document.getElementById('agenticMessages') : detachAgenticMessagesForViewRender()
      : null;
    const preservedLog = !keepEditor && executionLogView?.detach(run);
    const centerView = state.agenticCenterView === 'changes' ||
      (run && ['document', 'verification', 'logs'].includes(state.agenticCenterView))
      ? state.agenticCenterView : 'conversation';
    const runStatus = String(run?.status || '').trim().toLowerCase();
    const historyDocked = agenticHistoryDocked();
    const historyExpanded = hasWorkspace && (historyDocked ? !state.agenticHistoryCollapsed : state.agenticTaskInboxOpen);
    const inspectorExpanded = Boolean(run) && (agenticReviewDocked() ? !state.agenticInspectorCollapsed : state.agenticWorkInspectorOpen);
    const mode = agenticLayoutMode();
    const showDiffDock = mode === 'ultrawide' && inspectorExpanded && Boolean(run);
    const pendingApprovals = agenticApprovalRowsForRun(activeRun, state.agenticApprovals).length;
    const selectedIsActive = run && activeRun && agenticRunIdValue(run) === agenticRunIdValue(activeRun);
    const headerApprovals = selectedIsActive && runWorkspaceView.agenticRunPresentation(run).status === 'waiting_approval' ? pendingApprovals : 0;
    const verification = runWorkspaceView.agenticVerificationSummary(run);
    const shortcutApprovals = headerApprovals ? 0 : pendingApprovals;
    const sharedReview = inspectorExpanded && agenticReviewDocked() && centerView === 'conversation' && !shortcutApprovals;
    const toolsHtml = run && centerView === 'conversation' ? `
      <div class="agentic-center-tools">
        ${renderAgenticCommandBadge(run)}
        ${!['running', 'waiting_approval'].includes(runStatus) ? '<button type="button" class="secondary slim-btn" data-agentic-jump-result title="결과로 이동">결과로 이동</button>' : ''}
        <button type="button" class="secondary slim-btn agentic-jump-latest hidden" id="agenticJumpToLatestBtn" title="최신으로 이동" hidden>최신으로 이동</button>
        ${conversationFindToolbarHtml('agentic')}
      </div>` : '';

    if (!preservedMessages) unmountAgenticMessages();
    const html = `
      <div class="agentic-focused-workspace${historyDocked && historyExpanded ? ' history-docked' : ''}${inspectorExpanded ? '' : ' inspector-collapsed'}" data-agentic-workspace-shell data-agentic-layout="${mode}">
        ${historyView.renderAgenticHistoryOverlay({ docked: historyDocked, hasWorkspace })}
        <div data-agentic-resize="history" role="separator" tabindex="0" aria-orientation="vertical"
          aria-controls="agenticTaskInbox" aria-label="대화 목록 너비" aria-valuemin="200"></div>
        <div data-agentic-resize="review" role="separator" tabindex="0" aria-orientation="vertical"
          aria-controls="agenticWorkInspector" aria-label="작업 검토 너비" aria-valuemin="240"></div>

        <div class="agentic-workbench-header">
          ${runWorkspaceView.renderAgenticRunHeader({
            run, runTitle: run ? agenticRunTitle(run) : '',
            projectHeader: historyView.renderAgenticProjectHeader(hasWorkspace), pendingApprovals: headerApprovals,
            historyExpanded, inspectorExpanded, toolsHtml: sharedReview ? toolsHtml : ''
          })}
        </div>

        ${renderAgenticReview(run, hasWorkspace, inspectorExpanded, mode, verification, sharedReview)}
        <aside class="agentic-diff-dock" data-agentic-diff-dock aria-label="변경 미리보기"${showDiffDock ? '' : ' hidden'}>
          ${showDiffDock ? renderAgenticDiffPreview(hasWorkspace) : ''}
        </aside>

        <main class="panel agentic-run-canvas">
          ${runWorkspaceView.renderAgenticCenterTabs({
            hasRun: Boolean(run),
            sharedReview, pendingApprovals: shortcutApprovals,
            changedFiles: changedFileCount(),
            activityCount: agenticRunEventList(run).length,
            verification,
            toolsHtml: sharedReview ? '' : toolsHtml
          })}
          <div class="agentic-center-stage">
            <section id="agenticDocumentPanel" role="tabpanel" aria-labelledby="agenticCenterTab-document" data-agentic-center-panel="document" ${centerView === 'document' ? '' : 'hidden'}>${runWorkspaceView.renderAgenticWorkDocument(run)}</section>
            <section id="agenticChangesPanel" role="tabpanel" aria-labelledby="agenticCenterTab-changes" data-agentic-center-panel="changes" ${centerView === 'changes' ? '' : 'hidden'}></section>
            <section id="agenticConversationPanel" role="tabpanel" aria-labelledby="agenticCenterTab-conversation" data-agentic-center-panel="conversation" ${centerView === 'conversation' ? '' : 'hidden'}>${renderAgenticAnswerViewer({ hasWorkspace })}</section>
            <section id="agenticVerificationPanel" role="tabpanel" aria-labelledby="agenticCenterTab-verification" data-agentic-center-panel="verification" ${centerView === 'verification' ? '' : 'hidden'}>${runWorkspaceView.renderAgenticVerificationView(run, verification)}</section>
            <section id="agenticLogsPanel" role="tabpanel" aria-labelledby="agenticCenterTab-logs" data-agentic-center-panel="logs" ${centerView === 'logs' ? '' : 'hidden'}>${runWorkspaceView.renderAgenticCommandLog(run)}</section>
          </div>
          ${renderAgenticComposer(composerContext)}
        </main>
        <button type="button" class="agentic-drawer-scrim" data-agentic-drawer-scrim aria-label="패널 닫기"></button>
      </div>
    `;
    const previousQuestion = host.querySelector('#agenticQuestionText');
    if (keepEditor) updateShellKeepingEditor(host, html, Boolean(preservedMessages));
    else if (host.querySelector('[data-agentic-ssh-sheet]')) host.querySelector('[data-agentic-workspace-shell]').outerHTML = html;
    else host.innerHTML = html;
    const question = host.querySelector('#agenticQuestionText');
    if (question !== previousQuestion) {
      const viewer = getMarkdownViewer?.();
      if (previousQuestion) viewer?.unmountMarkdown?.(previousQuestion);
      if (question) viewer?.renderMarkdown?.(question, {
        content: question.textContent,
        messageKey: `agentic-question-${liveQuestion.requestId}-${question.closest('form').dataset.page}`,
        preserveScroll: false
      });
    }
    syncGitWorkbench?.(host.querySelector('#agenticChangesPanel'));
    const wikiReview = host.querySelector('[data-agentic-wiki-review]');
    if (wikiReview) mountAgenticWikiReview(wikiReview, getAppApi(), esc, escAttr);
    executionLogView?.sync(run, preservedLog, runWorkspaceView.agenticCommandLogRows(run), verification.completion);
    const placeholderPrompt = document.getElementById('agenticTaskPrompt');
    const retainedPrompt = promptNodes.get(draftKey);
    if (retainedPrompt && placeholderPrompt && retainedPrompt !== placeholderPrompt) {
      retainedPrompt.disabled = placeholderPrompt.disabled;
      for (const name of ['placeholder', 'aria-label', 'aria-description', 'title']) {
        retainedPrompt.setAttribute(name, placeholderPrompt.getAttribute(name) || '');
      }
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
      if (prompt.dataset.draftKey !== draftKey) prompt.dataset.draftKey = draftKey;
      if (prompt.tabIndex !== 0) prompt.tabIndex = 0;
      if (draft && !keepDraft) prompt.setSelectionRange(draft.selectionStart, draft.selectionEnd, draft.selectionDirection);
    }
    if (preservedMessages && !keepEditor) {
      const placeholder = document.getElementById('agenticMessages');
      if (placeholder) {
        if (placeholder !== preservedMessages) placeholder.replaceWith(preservedMessages);
        restoreAgenticMessagesAfterViewRender(preservedMessages);
      }
    }
    renderAgenticAttachmentPreview();
    if (!keepDraft) {
      resizePrompt();
      if (prompt && draft) prompt.scrollTop = draft.scrollTop;
    }
    // The shell already rendered the inspector and logs for this same state.
    renderingShellMessages = true;
    try {
      if (!preservedMessages || !renderAgenticRunMessagesFromState(options.refreshRunId)) renderAgenticMessages();
    } finally {
      renderingShellMessages = false;
    }
    const jump = document.getElementById('agenticJumpToLatestBtn');
    if (!keepEditor || !preservedMessages || previousJump !== jump) {
      bindAgenticOutputScroll();
    }
    restoreAgenticPromptFocus(host, promptFocus);
    if (runActionFocused && !host.classList.contains('hidden')) focusElementWithoutScroll(host.querySelector('#startAgenticRunBtn'));
    syncSlashPicker?.();
    syncAgenticElapsedClock();
    syncAgenticApprovalFocus(selectedAgenticRun());
    syncSshSheet?.(host);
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
    syncComposerStatus: syncAgenticComposerStatus,
    syncRunActivity: syncAgenticCurrentActivity
  };
}

module.exports = { createAgenticView };
