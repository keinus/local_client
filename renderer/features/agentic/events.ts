const { AGENTIC_HISTORY_DOCK_QUERY, AGENTIC_REVIEW_DOCK_QUERY, agenticLayoutMode, agenticHistoryDocked, agenticReviewDocked, agenticDiffPlacement } = require('./layout');
const { rememberAgenticUserInput, handleAgenticQuestionStep } = require('./user-input');

const toggleBoundHosts = new WeakSet();
const eventBoundHosts = new WeakSet();

function focusAgenticDrawer(host, selector) {
  const drawer = host?.querySelector?.(selector);
  if (!drawer || drawer.inert || !drawer.getClientRects().length) return;
  const first = [...drawer.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .find((element) => element.getClientRects().length);
  if (first) {
    first.focus?.({ preventScroll: true });
    if (drawer.contains(document.activeElement)) return;
  }
  if (!drawer.hasAttribute?.('tabindex')) drawer.setAttribute?.('tabindex', '-1');
  drawer.focus?.({ preventScroll: true });
}

function closeAgenticDrawers(state, actions, focusId = '') {
  if (!state.agenticTaskInboxOpen && !state.agenticWorkInspectorOpen && !state.agenticWorkspaceMenuOpen) return;
  state.agenticTaskInboxOpen = false;
  state.agenticWorkInspectorOpen = false;
  state.agenticWorkspaceMenuOpen = '';
  actions.render({ preserveMessages: true });
  if (focusId) queueMicrotask(() => document.getElementById(focusId)?.focus());
}

function trapAgenticDrawerFocus(event, drawer) {
  const focusable = [...drawer.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((element) => !element.closest('[hidden], [inert]') && element.getClientRects().length);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const fromModalSurface = drawer.closest('dialog[open]') && !focusable.includes(document.activeElement);
  if (event.shiftKey && (document.activeElement === first || fromModalSurface)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || fromModalSurface)) {
    event.preventDefault();
    first.focus();
  }
}

function bindAgenticToggleEvent({ host, actions }: any = {}) {
  if (!host || toggleBoundHosts.has(host)) return;
  toggleBoundHosts.add(host);
  host.addEventListener('toggle', actions.handleLazyDetailsToggle, true);
}

function bindPanelResize(host: HTMLElement, schedulePromptResize: () => void) {
  function panelSize(handle: HTMLElement) {
    const side = handle.dataset.agenticResize;
    const panel = document.getElementById(handle.getAttribute('aria-controls'));
    const canvas = host.querySelector<HTMLElement>('.agentic-run-canvas');
    const width = panel.offsetWidth;
    const min = Number(handle.ariaValueMin);
    const centerMin = parseInt(getComputedStyle(handle).getPropertyValue('--ag-center-min'), 10);
    const max = Math.max(min, width + canvas.offsetWidth - centerMin);
    handle.ariaValueMax = String(max);
    handle.ariaValueNow = String(width);
    return (delta: number) => {
      const next = Math.min(max, Math.max(min, width + (side === 'history' ? delta : -delta)));
      host.style.setProperty(`--ag-${side}-width`, `${next}px`);
      handle.ariaValueNow = String(next);
      schedulePromptResize();
    };
  }

  host.addEventListener('pointerdown', event => {
    const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-agentic-resize]');
    if (!handle || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const resize = panelSize(handle);
    handle.setPointerCapture(event.pointerId);
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId === event.pointerId) resize(pointer.clientX - event.clientX);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true });
  });
  host.addEventListener('focusin', event => {
    const handle = event.target as HTMLElement;
    if (handle.matches('[data-agentic-resize]')) panelSize(handle);
  });
  host.addEventListener('keydown', event => {
    const handle = event.target as HTMLElement;
    if (!handle.matches('[data-agentic-resize]') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    panelSize(handle)(event.key === 'ArrowLeft' ? -16 : 16);
  });
}

function bindAgenticEvents({ host, state, actions, attachmentFilesFromClipboard }: any = {}) {
  if (!host || eventBoundHosts.has(host)) return;
  eventBoundHosts.add(host);
  let promptResizeFrame = 0;
  bindPanelResize(host, schedulePromptResize);

  let historyDocked = agenticHistoryDocked();
  let reviewDocked = agenticReviewDocked();
  let layoutMode = agenticLayoutMode();
  function syncDocking() {
    const nextHistoryDocked = agenticHistoryDocked();
    const nextReviewDocked = agenticReviewDocked();
    const nextMode = agenticLayoutMode();
    if (historyDocked === nextHistoryDocked && reviewDocked === nextReviewDocked && layoutMode === nextMode) return;
    if (historyDocked !== nextHistoryDocked) state.agenticTaskInboxOpen = false;
    if (reviewDocked !== nextReviewDocked || layoutMode !== nextMode) state.agenticWorkInspectorOpen = false;
    historyDocked = nextHistoryDocked;
    reviewDocked = nextReviewDocked;
    layoutMode = nextMode;
    if (state.view === 'agentic') actions.render({ preserveMessages: true });
  }
  window.addEventListener?.('resize', syncDocking);
  for (const query of [AGENTIC_HISTORY_DOCK_QUERY, AGENTIC_REVIEW_DOCK_QUERY]) {
    window.matchMedia?.(query)?.addEventListener?.('change', syncDocking);
  }

  function schedulePromptResize() {
    if (promptResizeFrame) return;
    promptResizeFrame = window.requestAnimationFrame(() => {
      promptResizeFrame = 0;
      actions.resizePrompt();
    });
  }

  function focusGitButton(panel, attribute, value) {
    const buttons = host.querySelector(panel)?.querySelectorAll(`[${attribute}]`) || [];
    [...buttons].find(button => button.getAttribute(attribute) === value && !button.disabled
      && !button.closest('[hidden], [inert]') && button.getClientRects().length)?.focus({ preventScroll: true });
  }

  function focusAfterHistorySelection(result, focus) {
    const finish = opened => { if (opened !== false) queueMicrotask(focus); };
    if (result?.then) void result.then(finish);
    else finish(result);
  }

  function dismissProjectMenu(target) {
    if (!state.agenticWorkspaceMenuOpen || target?.closest?.('.agentic-workspace-menu-shell')) return;
    state.agenticWorkspaceMenuOpen = '';
    actions.render({ preserveMessages: true });
  }

  host.addEventListener('focusout', event => {
    if (event.relatedTarget && event.target?.closest?.('.agentic-workspace-menu-shell')) dismissProjectMenu(event.relatedTarget);
  });
  host.addEventListener('click', (event) => {
    const target = event.target;
    dismissProjectMenu(target);
    const computer = target?.closest?.('[data-agentic-computer]');
    if (computer) {
      if (computer.dataset.agenticComputer === 'clear') {
        state.agenticComputerSelection = null;
        actions.render({ preserveMessages: true });
      } else actions.chooseComputerWindow();
      return;
    }
    if (target?.closest?.('[data-question-previous]')) {
      handleAgenticQuestionStep(state, target.closest('[data-agentic-user-input]'), actions, true);
      return;
    }
    if (target?.closest?.('[data-agentic-task-inbox-toggle]')) {
      if (agenticHistoryDocked()) {
        state.agenticHistoryCollapsed = !state.agenticHistoryCollapsed;
        actions.render({ preserveMessages: true });
        queueMicrotask(() => document.getElementById('agenticTaskInboxToggle')?.focus());
        return;
      }
      const opening = !state.agenticTaskInboxOpen;
      state.agenticTaskInboxOpen = opening;
      state.agenticWorkInspectorOpen = false;
      state.agenticWorkspaceMenuOpen = '';
      actions.render({ preserveMessages: true });
      if (opening) queueMicrotask(() => focusAgenticDrawer(host, '[data-agentic-task-inbox]'));
      else queueMicrotask(() => document.getElementById('agenticTaskInboxToggle')?.focus());
      return;
    }
    if (target?.closest?.('[data-agentic-inspector-toggle]')) {
      if (agenticReviewDocked()) {
        state.agenticInspectorCollapsed = !state.agenticInspectorCollapsed;
        actions.render({ preserveMessages: true });
        queueMicrotask(() => document.getElementById('agenticInspectorToggle')?.focus());
        return;
      }
      const opening = !state.agenticWorkInspectorOpen;
      state.agenticWorkInspectorOpen = opening;
      if (!agenticHistoryDocked()) state.agenticTaskInboxOpen = false;
      state.agenticWorkspaceMenuOpen = '';
      actions.render({ preserveMessages: true });
      if (opening) queueMicrotask(() => focusAgenticDrawer(host, '[data-agentic-work-inspector]'));
      else queueMicrotask(() => document.getElementById('agenticInspectorToggle')?.focus());
      return;
    }
    if (target?.closest?.('[data-agentic-drawer-scrim]')) {
      const focusId = state.agenticTaskInboxOpen ? 'agenticTaskInboxToggle' : 'agenticInspectorToggle';
      closeAgenticDrawers(state, actions, focusId);
      return;
    }
    if (target?.closest?.('[data-agentic-history-close]')) {
      event.preventDefault();
      if (agenticHistoryDocked()) {
        state.agenticHistoryCollapsed = true;
        actions.render({ preserveMessages: true });
        queueMicrotask(() => document.getElementById('agenticTaskInboxToggle')?.focus());
        return;
      }
      closeAgenticDrawers(state, actions, 'agenticTaskInboxToggle');
      return;
    }
    const reviewTab = target?.closest?.('[data-agentic-review-tab]');
    if (reviewTab) {
      const tab = reviewTab.dataset.agenticReviewTab;
      state.agenticReviewTab = tab;
      actions.render({ preserveMessages: true });
      host.querySelector(`[data-agentic-review-tab="${tab}"]`)?.focus();
      return;
    }
    const documentFile = target?.closest?.('[data-agentic-document-file]');
    if (documentFile) {
      const file = state.agenticGitStatus?.files?.find(row => row.path === documentFile.dataset.agenticDocumentFile);
      if (file) actions.openGitDiff(file.path, file.staged && !file.unstaged ? 'staged' : 'unstaged');
      return;
    }
    const reviewFile = target?.closest?.('[data-agentic-review-file]');
    if (reviewFile) {
      event.preventDefault();
      event.stopPropagation();
      const workspaceId = state.agenticWorkspaceId;
      const filePath = reviewFile.dataset.agenticReviewFile;
      const file = state.agenticGitStatus?.files?.find(row => row.path === filePath);
      if (!workspaceId || !filePath || !file) return;
      const placement = agenticDiffPlacement(agenticLayoutMode());
      const nextPath = placement === 'inline' && state.agenticGitDiffPath === filePath ? '' : filePath;
      state.agenticReviewDiffPath = nextPath;
      state.agenticGitDiffPath = nextPath;
      if (nextPath) {
        state.agenticGitScope = file.staged && (!file.unstaged || state.agenticGitScope === 'staged') ? 'staged' : 'unstaged';
      }
      if (placement === 'center') {
        state.agenticWorkInspectorOpen = false;
        actions.openGitDiff(filePath, state.agenticGitScope);
        void actions.refreshAgenticGit({ background: true, diffOnly: true });
        return;
      }
      void actions.refreshAgenticGit({ render: true, diffOnly: true });
      focusGitButton('[data-agentic-work-inspector]', 'data-agentic-review-file', filePath);
      return;
    }
    const workspaceMenuToggle = target?.closest?.('[data-agentic-workspace-menu-toggle]');
    if (workspaceMenuToggle) {
      event.preventDefault();
      event.stopPropagation();
      const anchor = String(workspaceMenuToggle.getAttribute('data-agentic-workspace-menu-toggle') || 'canvas');
      const opening = state.agenticWorkspaceMenuOpen !== anchor;
      state.agenticWorkspaceMenuOpen = opening ? anchor : '';
      actions.render({ preserveMessages: true });
      queueMicrotask(() => {
        if (opening) {
          const menu = host.querySelector(`[data-agentic-workspace-menu="${anchor}"]`);
          const firstItem = menu?.querySelectorAll?.('[role="menuitem"]:not([disabled])')?.[0];
          firstItem?.focus?.();
        } else {
          host.querySelector(`[data-agentic-workspace-menu-toggle="${anchor}"]`)?.focus?.();
        }
      });
      return;
    }
    if (target?.closest?.('[data-agentic-show-approvals]')) {
      event.preventDefault();
      if (state.agenticSelectedRunId !== state.agenticRunId) actions.selectRun(state.agenticRunId);
      actions.selectCenterView('conversation', false);
      queueMicrotask(() => {
        const card = host.querySelector('#agenticMessages [data-agentic-approval-id]');
        card?.scrollIntoView({ block: 'center' });
        card?.focus({ preventScroll: true });
      });
      return;
    }
    const approvalButton = target?.closest?.('[data-agentic-approval]');
    if (approvalButton) {
      event.preventDefault();
      event.stopPropagation();
      actions.handleApprovalClick(approvalButton);
      return;
    }
    if (target?.closest?.('[data-agentic-connection-settings]')) {
      event.preventDefault();
      actions.openConnectionSettings();
      return;
    }
    const recovery = target?.closest?.('[data-agentic-recover-run]');
    if (recovery) {
      event.preventDefault();
      if (!recovery.disabled) void actions.recoverRun(recovery.dataset.agenticRecoverRun, recovery.dataset.agenticRecoveryMode);
      return;
    }
    const centerViewButton = target?.closest?.('[data-agentic-center-view]');
    if (centerViewButton) {
      event.preventDefault();
      if (centerViewButton.closest?.('[data-agentic-work-inspector]')) state.agenticWorkInspectorOpen = false;
      const viewName = String(centerViewButton.getAttribute('data-agentic-center-view') || 'conversation');
      actions.selectCenterView(viewName, true);
      return;
    }
    const inspectorSectionButton = target?.closest?.('[data-agentic-inspector-section]');
    if (inspectorSectionButton) {
      event.preventDefault();
      const section = String(inspectorSectionButton.getAttribute('data-agentic-inspector-section') || '');
      if (section === 'todos' || section === 'git') {
        state.agenticInspectorSections[section] = state.agenticInspectorSections[section] === false;
        actions.render({ preserveMessages: true });
      }
      return;
    }
    const projectButton = target?.closest?.('[data-agentic-project-action]');
    if (projectButton) {
      event.preventDefault();
      const { projectId, agenticProjectAction, projectRun } = projectButton.dataset;
      void actions.projectAction(projectId, agenticProjectAction, projectRun);
      return;
    }
    if (target?.closest?.('[data-agentic-history-more]')) {
      void actions.showMoreHistory();
      return;
    }
    if (target?.closest?.('[data-agentic-history-retry]')) {
      void actions.retryHistory();
      return;
    }
    const runButton = target?.closest?.('[data-agentic-run-id]');
    if (runButton) {
      const selected = actions.selectRun(String(runButton.getAttribute('data-agentic-run-id') || ''));
      focusAfterHistorySelection(selected, () => document.querySelector('[data-agentic-run-header]')?.focus?.());
      return;
    }
    const workspaceActionButton = target?.closest?.('[data-agentic-workspace-action]');
    if (workspaceActionButton) {
      event.preventDefault();
      event.stopPropagation();
      if (workspaceActionButton.disabled) return;
      const fromMenu = Boolean(state.agenticWorkspaceMenuOpen);
      state.agenticWorkspaceMenuOpen = '';
      actions.render({ preserveMessages: true });
      if (fromMenu) host.querySelector('#agenticProjectMenuToggle')?.focus({ preventScroll: true });
      actions.openSelectedAgenticWorkspace(String(workspaceActionButton.getAttribute('data-agentic-workspace-action') || ''));
      return;
    }
    const gitDetailsButton = target?.closest?.('[data-agentic-git-details]');
    if (gitDetailsButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitDetailsButton.disabled) return;
      state.agenticWorkInspectorOpen = false;
      const path = gitDetailsButton.dataset.agenticGitDetails;
      if (path) actions.openGitDiff(path, state.agenticGitScope);
      else actions.selectCenterView('changes', true);
      return;
    }
    const gitRefreshButton = target?.closest?.('[data-agentic-git-refresh]');
    if (gitRefreshButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitRefreshButton.disabled) return;
      void actions.refreshAgenticGit({ render: true });
      return;
    }
    const gitInitButton = target?.closest?.('[data-agentic-git-init]');
    if (gitInitButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitInitButton.disabled) return;
      void actions.initSelectedAgenticGitRepository();
      return;
    }
    const gitScopeButton = target?.closest?.('[data-agentic-git-scope]');
    if (gitScopeButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitScopeButton.disabled) return;
      state.agenticGitScope = String(gitScopeButton.getAttribute('data-agentic-git-scope') || 'unstaged');
      void actions.refreshAgenticGit({ render: true, diffOnly: true });
      focusGitButton('#agenticChangesPanel', 'data-agentic-git-scope', state.agenticGitScope);
      return;
    }
    const gitFileButton = target?.closest?.('[data-agentic-git-file]');
    if (gitFileButton) {
      event.preventDefault();
      event.stopPropagation();
      const filePath = String(gitFileButton.getAttribute('data-agentic-git-file') || '');
      state.agenticGitDiffPath = state.agenticReviewDiffPath = filePath;
      if (state.agenticCenterView !== 'changes') actions.selectCenterView('changes', false);
      void actions.refreshAgenticGit({ render: true, diffOnly: true });
      if (filePath) focusGitButton('#agenticChangesPanel', 'data-agentic-git-file', filePath);
      else focusGitButton('#agenticChangesPanel', 'data-agentic-git-scope', state.agenticGitScope || 'unstaged');
      return;
    }
    const gitActionButton = target?.closest?.('[data-agentic-git-action]');
    if (gitActionButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitActionButton.disabled) return;
      void actions.runSelectedAgenticGitAction(gitActionButton);
      return;
    }
    const draftButton = target?.closest?.('[data-agentic-draft-thread-id]');
    if (draftButton) {
      const selected = actions.selectDraft(draftButton.getAttribute('data-agentic-draft-thread-id'));
      focusAfterHistorySelection(selected, () => document.getElementById('agenticTaskPrompt')?.focus());
      return;
    }
    if (target?.closest?.('[data-agentic-return-active]')) {
      actions.selectRun(state.agenticRunId);
      return;
    }
    if (target?.closest?.('[data-agentic-continue-selected]')) {
      actions.selectRun(state.agenticSelectedRunId);
      return;
    }
    const continueRun = target?.closest?.('[data-agentic-continue-run]');
    if (continueRun) {
      if (!continueRun.disabled) void actions.startRun({ continuation: true });
      return;
    }
    if (target?.closest?.('[data-agentic-attachments-toggle]')) {
      actions.setAttachmentPanelOpen(!state.agenticAttachmentPanelOpen);
      return;
    }
    if (target?.closest?.('[data-agentic-jump-result]')) {
      actions.selectCenterView('conversation', false);
      queueMicrotask(() => actions.jumpToResult());
      return;
    }
    const sshActionButton = target?.closest?.('[data-agentic-ssh-action]');
    if (sshActionButton) {
      event.preventDefault();
      event.stopPropagation();
      void actions.handleAgenticSshAction?.(sshActionButton);
      return;
    }
    const sshWorkspaceActionButton = target?.closest?.('[data-agentic-ssh-workspace-action]');
    if (sshWorkspaceActionButton) {
      event.preventDefault();
      event.stopPropagation();
      void actions.handleAgenticSshWorkspaceAction?.(
        sshWorkspaceActionButton.getAttribute('data-agentic-ssh-workspace-action'), sshWorkspaceActionButton
      );
      return;
    }
    const picker = target?.closest?.('#agenticWorkspacePickerBtn, [data-agentic-workspace-picker]');
    if (picker) {
      state.agenticWorkspaceMenuOpen = '';
      actions.selectAgenticWorkspace({ invoker: picker });
      return;
    }
    if (target?.closest?.('#newAgenticConversationBtn')) {
      state.agenticTaskInboxOpen = false;
      state.agenticWorkspaceMenuOpen = '';
      const opened = actions.startNewAgenticConversation();
      focusAfterHistorySelection(opened, () => document.getElementById('agenticTaskPrompt')?.focus({ preventScroll: true }));
      return;
    }
    const commandMenuItem = target?.closest?.('[data-agentic-command-menu-action]');
    if (commandMenuItem) {
      const action = String(commandMenuItem.getAttribute('data-agentic-command-menu-action') || '');
      state.agenticCommandMenuOpen = false;
      if (action === 'attach') {
        actions.render();
        setTimeout(() => document.getElementById('agenticFileInput')?.click(), 0);
        return;
      }
      if (action === 'command') {
        actions.applyCommandDraft(commandMenuItem.getAttribute('data-agentic-command'));
        return;
      }
    }
    const attachButton = target?.closest?.('#attachAgenticFileBtn');
    if (attachButton) {
      if (attachButton.disabled) return;
      state.agenticCommandMenuOpen = !state.agenticCommandMenuOpen;
      actions.render();
      return;
    }
    const removeAttachmentButton = target?.closest?.('[data-agentic-attachment-remove]');
    if (removeAttachmentButton) {
      actions.removeAttachment(removeAttachmentButton.dataset.agenticAttachmentRemove);
      return;
    }
    const submitFollowUp = target?.closest?.('[data-agentic-follow-up-submit]');
    if (submitFollowUp) {
      if (!submitFollowUp.disabled) {
        document.getElementById('agenticTaskPrompt')?.focus();
        void actions.submitFollowUp(submitFollowUp.dataset.agenticFollowUpSubmit);
      }
      return;
    }
    const followUpAction = target?.closest?.('[data-agentic-follow-up-action]');
    if (followUpAction) {
      if (!followUpAction.disabled) void actions.changeFollowUp(followUpAction.dataset.agenticFollowUpAction, followUpAction.dataset.followUpId);
      return;
    }
    const runAction = target?.closest?.('#startAgenticRunBtn');
    if (runAction) {
      if (runAction.disabled || runAction.getAttribute('aria-disabled') === 'true') return;
      if (runAction.dataset.agenticRunAction === 'cancel') {
        if (state.agenticRunning) void actions.cancelRun();
      } else {
        void actions.startRun();
      }
      return;
    }
    if (state.agenticCommandMenuOpen && !target?.closest?.('#agenticCommandMenu')) {
      state.agenticCommandMenuOpen = false;
      actions.render();
      return;
    }
  });
  host.addEventListener('submit', (event) => {
    if (!event.target?.matches?.('[data-agentic-user-input]')) return;
    event.preventDefault();
    handleAgenticQuestionStep(state, event.target, actions);
  });
  host.addEventListener('input', (event) => {
    const question = event.target?.closest?.('[data-agentic-user-input]');
    if (question) {
      rememberAgenticUserInput(state, question);
      if (event.target.matches('[data-question-other]')) question.querySelector('textarea')?.focus();
    } else if (event.target?.matches?.('[data-agentic-task-search]')) {
      actions.searchHistory(event.target.value);
    } else if (event.target?.id === 'agenticTaskPrompt') {
      state.agenticTaskDraft = String(event.target.value || '');
      actions.capturePrompt?.();
      schedulePromptResize();
    } else if (event.target?.id === 'agenticGitCommitMessage') {
      state.agenticGitCommitMessage = String(event.target.value || '');
    } else if (event.target?.id === 'agenticGitWorktreeName') {
      state.agenticGitWorktreeName = String(event.target.value || '');
    } else if (event.target?.id === 'agenticGitWorktreeBase') {
      state.agenticGitWorktreeBase = String(event.target.value || '');
    }
  });
  host.addEventListener('change', (event) => {
    if (event.target?.id === 'agenticFileInput') {
      const files = event.target?.files;
      void actions.addAttachmentFiles(files);
      if (event.target) event.target.value = '';
    }
    if (event.target?.id !== 'agenticModelSelect' || actions.agenticModelLocked()) return;
    const selectedModel = String(event.target.value || '').trim();
    if (!actions.agenticCapableModelRecords().some((row) => row.id === selectedModel)) return;
    actions.setAgenticModel(selectedModel);
    actions.render({ preserveMessages: true });
  });
  host.addEventListener('keydown', (event) => {
    if (event.isComposing || Number(event.keyCode) === 229 || event.target?.dataset?.composing === 'true') return;
    if (event.repeat && event.target?.id === 'startAgenticRunBtn' && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      return;
    }
    const sshSheet = host.querySelector?.('[data-agentic-ssh-sheet]');
    if (state.agenticSshFlow?.open && sshSheet) {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        void actions.closeAgenticSshSheet?.();
        return;
      }
      if (event.key === 'Enter' && event.target?.id === 'agenticSshQuickConnect') {
        event.preventDefault();
        sshSheet.querySelector?.('[data-agentic-ssh-action="quick-connect"]')?.click?.();
        return;
      }
      if (event.key === 'Enter' && event.target?.id === 'agenticSshRemotePath') {
        event.preventDefault();
        sshSheet.querySelector?.('[data-agentic-ssh-action="go-path"]')?.click?.();
        return;
      }
      if (event.key === 'Enter' && event.target?.matches?.('[data-agentic-ssh-auth-answer]')) {
        event.preventDefault();
        sshSheet.querySelector?.('[data-agentic-ssh-action="auth-submit"]')?.click?.();
        return;
      }
      if (event.key === 'Tab') trapAgenticDrawerFocus(event, sshSheet.querySelector('.agentic-ssh-prompt') || sshSheet);
      return;
    }
    if (state.agenticWorkspaceId && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey &&
        !event.defaultPrevented && !state.agenticWorkInspectorOpen && ['KeyI', 'KeyK'].includes(event.code)) {
      event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'KeyI') {
        host.querySelector('#newAgenticConversationBtn')?.click();
      } else {
        const toggle = document.getElementById('agenticTaskInboxToggle');
        if (toggle?.getAttribute('aria-expanded') !== 'true') toggle?.click();
        queueMicrotask(() => host.querySelector('[data-agentic-task-search]')?.focus());
      }
      return;
    }
    if (actions.handleSlashKeydown?.(event)) return;
    const workspaceMenu = event.target?.closest?.('[data-agentic-workspace-menu]');
    if (workspaceMenu && ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape'].includes(String(event.key || ''))) {
      const anchor = String(state.agenticWorkspaceMenuOpen || workspaceMenu.getAttribute?.('data-agentic-workspace-menu') || 'canvas');
      event.preventDefault();
      if (event.key === 'Escape') {
        event.stopPropagation?.();
        state.agenticWorkspaceMenuOpen = '';
        actions.render({ preserveMessages: true });
        queueMicrotask(() => host.querySelector(`[data-agentic-workspace-menu-toggle="${anchor}"]`)?.focus?.());
        return;
      }
      const items = [...workspaceMenu.querySelectorAll('[role="menuitem"]:not([disabled])')];
      if (!items.length) return;
      const currentIndex = Math.max(0, items.indexOf(event.target));
      const nextIndex = event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowUp'
            ? (currentIndex - 1 + items.length) % items.length
            : (currentIndex + 1) % items.length;
      items[nextIndex]?.focus?.();
      return;
    }
    const openDrawer = state.agenticTaskInboxOpen
      ? host.querySelector('[data-agentic-task-inbox]')
      : state.agenticWorkInspectorOpen
        ? host.querySelector('[data-agentic-work-inspector]')
        : null;
    if (openDrawer && event.key === 'Escape') {
      event.preventDefault();
      closeAgenticDrawers(state, actions, state.agenticTaskInboxOpen ? 'agenticTaskInboxToggle' : 'agenticInspectorToggle');
      return;
    }
    if (openDrawer && event.key === 'Tab') trapAgenticDrawerFocus(event, openDrawer);
    const centerTab = event.target?.closest?.('[role="tab"][data-agentic-center-view]');
    if (centerTab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(String(event.key || ''))) {
      const tabs = [...document.querySelectorAll('[role="tab"][data-agentic-center-view]')];
      const currentIndex = Math.max(0, tabs.indexOf(centerTab));
      const nextIndex = event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : event.key === 'ArrowLeft'
            ? (currentIndex - 1 + tabs.length) % tabs.length
            : (currentIndex + 1) % tabs.length;
      const viewName = String(tabs[nextIndex]?.getAttribute('data-agentic-center-view') || 'conversation');
      event.preventDefault();
      actions.selectCenterView(viewName, true);
      return;
    }
    if (state.agenticCommandMenuOpen && event.key === 'Escape') {
      event.preventDefault();
      state.agenticCommandMenuOpen = false;
      actions.render();
      return;
    }
    const steer = state.agenticRunning && event.shiftKey && (event.ctrlKey || event.metaKey);
    if (event.target?.id === 'agenticTaskPrompt' && event.key === 'Enter' && (!event.shiftKey || steer)) {
      event.preventDefault();
      if (event.repeat) return;
      if (steer && host.querySelector('[data-agentic-steering-blocked]')) return;
      if (state.agenticRunning) void actions.submitFollowUp(steer ? 'steer' : 'queue');
      else void actions.startRun();
    }
  }, true);
  host.addEventListener('paste', (event) => {
    if (event.target?.id !== 'agenticTaskPrompt' || document.getElementById('attachAgenticFileBtn')?.disabled) return;
    const files = attachmentFilesFromClipboard(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void actions.addAttachmentFiles(files);
  }, true);
  for (const name of ['select', 'keyup', 'pointerup', 'blur', 'scroll']) {
    host.addEventListener(name, (event) => {
      if (event.target?.id === 'agenticTaskPrompt') actions.capturePrompt?.();
    }, true);
  }
  host.addEventListener('compositionstart', (event) => {
    if (event.target?.id === 'agenticTaskPrompt') event.target.dataset.composing = 'true';
  });
  host.addEventListener('compositionend', (event) => {
    if (event.target?.id !== 'agenticTaskPrompt') return;
    delete event.target.dataset.composing;
    state.agenticTaskDraft = String(event.target.value || '');
    actions.finishComposition?.();
  });
  window.addEventListener('resize', schedulePromptResize);
}

module.exports = { bindAgenticToggleEvent, bindAgenticEvents };
