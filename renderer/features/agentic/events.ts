const toggleBoundHosts = new WeakSet();
const eventBoundHosts = new WeakSet();

function bindAgenticToggleEvent({ host, actions }: any = {}) {
  if (!host || toggleBoundHosts.has(host)) return;
  toggleBoundHosts.add(host);
  host.addEventListener('toggle', actions.handleLazyDetailsToggle, true);
}

function bindAgenticEvents({ host, state, actions, attachmentFilesFromClipboard }: any = {}) {
  if (!host || eventBoundHosts.has(host)) return;
  eventBoundHosts.add(host);
  host.addEventListener('click', (event) => {
    const target = event.target;
    const approvalButton = target?.closest?.('[data-agentic-approval]');
    if (approvalButton) {
      event.preventDefault();
      event.stopPropagation();
      actions.handleApprovalClick(approvalButton);
      return;
    }
    const runButton = target?.closest?.('[data-agentic-run-id]');
    if (runButton) {
      state.agenticSelectedRunId = String(runButton.getAttribute('data-agentic-run-id') || '');
      actions.resetOutputScrollState();
      actions.render();
      return;
    }
    const workspaceActionButton = target?.closest?.('[data-agentic-workspace-action]');
    if (workspaceActionButton) {
      event.preventDefault();
      event.stopPropagation();
      if (workspaceActionButton.disabled) return;
      actions.openSelectedAgenticWorkspace(String(workspaceActionButton.getAttribute('data-agentic-workspace-action') || ''));
      return;
    }
    const gitModalClose = target?.closest?.('[data-agentic-git-modal-close]');
    if (gitModalClose || target?.getAttribute?.('data-agentic-git-modal-backdrop') != null) {
      event.preventDefault();
      event.stopPropagation();
      state.agenticGitModalOpen = false;
      actions.render();
      return;
    }
    const gitDetailsButton = target?.closest?.('[data-agentic-git-details]');
    if (gitDetailsButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitDetailsButton.disabled) return;
      state.agenticGitModalOpen = true;
      actions.render();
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
      void actions.refreshAgenticGit({ render: true });
      return;
    }
    const gitFileButton = target?.closest?.('[data-agentic-git-file]');
    if (gitFileButton) {
      event.preventDefault();
      event.stopPropagation();
      state.agenticGitDiffPath = String(gitFileButton.getAttribute('data-agentic-git-file') || '').trim();
      void actions.refreshAgenticGit({ render: true });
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
    if (target?.closest?.('#agenticWorkspacePickerBtn')) {
      actions.selectAgenticWorkspace();
      return;
    }
    if (target?.closest?.('#newAgenticConversationBtn')) {
      actions.startNewAgenticConversation();
      return;
    }
    const commandMenuItem = target?.closest?.('[data-agentic-command-menu-action]');
    if (commandMenuItem) {
      const action = String(commandMenuItem.getAttribute('data-agentic-command-menu-action') || '');
      state.agenticCommandMenuOpen = false;
      if (action === 'attach') {
        if (state.agenticRunning) return;
        actions.render();
        setTimeout(() => document.getElementById('agenticFileInput')?.click(), 0);
        return;
      }
      if (action === 'command') {
        actions.applyCommandDraft(commandMenuItem.getAttribute('data-agentic-command'));
        return;
      }
    }
    if (target?.closest?.('#attachAgenticFileBtn')) {
      if (state.agenticRunning) return;
      state.agenticCommandMenuOpen = !state.agenticCommandMenuOpen;
      actions.render();
      return;
    }
    const removeAttachmentButton = target?.closest?.('[data-agentic-attachment-remove]');
    if (removeAttachmentButton) {
      actions.removeAttachment(removeAttachmentButton.dataset.agenticAttachmentRemove);
      return;
    }
    if (target?.closest?.('#startAgenticRunBtn')) {
      actions.startRun();
      return;
    }
    if (target?.closest?.('#cancelAgenticRunBtn')) {
      actions.cancelRun();
      return;
    }
    if (state.agenticCommandMenuOpen && !target?.closest?.('#agenticCommandMenu')) {
      state.agenticCommandMenuOpen = false;
      actions.render();
    }
  });
  host.addEventListener('input', (event) => {
    if (event.target?.id === 'agenticTaskPrompt') {
      state.agenticTaskDraft = String(event.target.value || '');
      actions.resizePrompt(event.target);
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
    state.agenticModel = selectedModel;
    actions.render();
  });
  host.addEventListener('keydown', (event) => {
    if (state.agenticGitModalOpen && event.key === 'Escape') {
      event.preventDefault();
      state.agenticGitModalOpen = false;
      actions.render();
      return;
    }
    if (state.agenticCommandMenuOpen && event.key === 'Escape') {
      event.preventDefault();
      state.agenticCommandMenuOpen = false;
      actions.render();
      return;
    }
    if (event.target?.id === 'agenticTaskPrompt' && event.key === 'Enter' && !event.shiftKey) {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      if (state.agenticRunning) return;
      actions.startRun();
    }
  });
  host.addEventListener('paste', (event) => {
    if (event.target?.id !== 'agenticTaskPrompt' || state.agenticRunning) return;
    const files = attachmentFilesFromClipboard(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void actions.addAttachmentFiles(files);
  });
}

module.exports = { bindAgenticToggleEvent, bindAgenticEvents };
