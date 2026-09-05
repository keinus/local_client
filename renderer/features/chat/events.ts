const { focusElementWithoutScroll } = require('../../shared/dom');
const { chatAttachmentFilesFromClipboard } = require('../../shared/attachments');

function bindChatEvents({
  state,
  view,
  controller,
  history,
  messagesView,
  modelService,
  shellPorts
}) {
  const {
    showChatNotice,
    workspacePromptElement,
    renderWorkspaceSidebar,
    renderWorkspaceConversation,
    renderStatusSummary,
    syncChatControls,
    normalizeSessionTuningValue,
    renderWorkspaceTuningUi,
    renderModelSelect,
    syncWorkspaceStatusPanel,
    setWorkspaceConversationRailOpen,
    setWorkspaceChatTab,
    setWorkspaceContextOpen,
    setWorkspaceComposerMenuOpen,
    isWorkspaceConversationDrawer,
    addChatAttachmentFiles,
    removeChatAttachment,
    setActiveWorkspacePromptValue,
    renderChatAttachmentPreview,
    resizeWorkspacePrompt,
    currentWorkspaceMode,
    workspaceChatScrollElement,
    rememberWorkspaceChatScroll
  } = view;
  const {
    createNewThreadId,
    persistActiveThreadId,
    cancelActiveChat,
    sendChat,
    applySessionPreset
  } = controller;
  const { clearPendingStream, pendingMessagesForThread } = history;
  const { showChatWikiDraftModal } = messagesView;
  const { fallbackModelId, refreshRuntimeModels } = modelService;
  let chatPromptResizeFrame = 0;

  function scheduleChatPromptResize() {
    if (chatPromptResizeFrame) return;
    chatPromptResizeFrame = window.requestAnimationFrame(() => {
      chatPromptResizeFrame = 0;
      resizeWorkspacePrompt();
    });
  }

  const workspaceViewHost = document.getElementById('view-workspace');
  workspaceViewHost.addEventListener('click', async (event) => {
    const tab = event.target.closest('[data-workspace-chat-tab]');
    if (tab) {
      setWorkspaceChatTab(tab.dataset.workspaceChatTab);
      return;
    }
    if (event.target.closest('[data-conversation-find-open="workspace"]')) {
      setWorkspaceChatTab('conversation');
    }
    const contextTarget = event.target.closest('[data-workspace-context-target]');
    if (contextTarget) {
      setWorkspaceComposerMenuOpen(false);
      setWorkspaceContextOpen(true, String(contextTarget.dataset.workspaceContextTarget || ''));
      return;
    }
    const threadNavigationTarget = event.target.closest('#newThreadBtn, #newConversationBtn, #threadList [data-thread-id]');
    if (threadNavigationTarget && (state.sending || Number(state.chatAttachmentPendingCount || 0) > 0)) {
      showChatNotice(state.sending ? '응답이 끝난 뒤 스레드를 변경할 수 있습니다.' : '첨부 처리가 끝난 뒤 스레드를 변경할 수 있습니다.', 'warning');
      return;
    }
    if (event.target.closest('#newThreadBtn, #newConversationBtn')) {
      state.historyRefreshGeneration = Math.max(0, Number(state.historyRefreshGeneration || 0)) + 1;
      state.threadId = createNewThreadId();
      state.messages = [];
      state.chatDraft = '';
      state.chatAttachments = [];
      clearPendingStream();
      if (isWorkspaceConversationDrawer()) {
        focusElementWithoutScroll(workspacePromptElement());
        setWorkspaceConversationRailOpen(false);
      }
      renderWorkspaceSidebar();
      renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
      renderStatusSummary();
      showChatNotice('', 'neutral');
      focusElementWithoutScroll(workspacePromptElement());
      await persistActiveThreadId(state.threadId);
      return;
    }

    const button = event.target.closest('#threadList [data-thread-id]');
    if (!button) return;
    const nextThreadId = String(button.dataset.threadId || '').trim();
    if (!nextThreadId) return;
    if (nextThreadId === state.threadId) {
      if (isWorkspaceConversationDrawer()) {
        setWorkspaceConversationRailOpen(false);
        focusElementWithoutScroll(workspacePromptElement());
      }
      return;
    }
    state.historyRefreshGeneration = Math.max(0, Number(state.historyRefreshGeneration || 0)) + 1;
    state.threadId = nextThreadId;
    const current = state.threads.find((row) => row.threadId === state.threadId);
    state.messages = current ? current.messages : [];
    state.chatAttachments = [];
    clearPendingStream();
    if (isWorkspaceConversationDrawer()) {
      setWorkspaceConversationRailOpen(false);
      focusElementWithoutScroll(workspacePromptElement());
    }
    renderWorkspaceSidebar();
    renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
    renderStatusSummary();
    await persistActiveThreadId(state.threadId);
  });
  workspaceViewHost.addEventListener('input', (event) => {
    if (event.target?.id !== 'threadSearch') return;
    state.threadQuery = event.target.value || '';
    renderWorkspaceSidebar();
  });
  workspaceViewHost.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && String(event.key).toLowerCase() === 'f') {
      setWorkspaceChatTab('conversation');
    }
    const tab = event.target.closest('[data-workspace-chat-tab]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 'conversation' : event.key === 'End' ? 'sources'
        : tab.dataset.workspaceChatTab === 'conversation' ? 'sources' : 'conversation';
      setWorkspaceChatTab(next);
      document.querySelector(`[data-workspace-chat-tab="${next}"]`)?.focus();
      return;
    }
    if (event.key === 'Tab' && state.workspaceConversationDrawerOpen) {
      const rail = document.getElementById('workspaceConversationRail');
      const controls = Array.from(rail.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]'))
        .filter((node) => node.getClientRects().length);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    if (state.workspaceComposerMenuOpen) {
      event.preventDefault();
      setWorkspaceComposerMenuOpen(false);
      focusElementWithoutScroll(document.getElementById('toggleComposerMenuBtn'));
      return;
    }
    if (state.workspaceChatControlsExpanded) {
      event.preventDefault();
      setWorkspaceContextOpen(false);
      focusElementWithoutScroll(document.getElementById('toggleWorkspaceChatControlsBtn'));
      return;
    }
    if (isWorkspaceConversationDrawer() && state.workspaceConversationDrawerOpen) {
      event.preventDefault();
      focusElementWithoutScroll(document.getElementById('openConversationRailBtn'));
      setWorkspaceConversationRailOpen(false);
    }
  });

  document.getElementById('workspaceModelSelect').addEventListener('change', (event) => {
    state.model = String(event.target.value || '').trim() || fallbackModelId();
    syncChatControls();
  });
  document.getElementById('workspacePresetSelect')?.addEventListener('change', (event) => {
    applySessionPreset(event.target.value);
  });
  document.getElementById('sessionRagEnabled').addEventListener('change', (event) => {
    state.ragEnabled = Boolean(event.target.checked);
    if (!state.ragEnabled) {
      state.ragSearchDebug = null;
      state.ragSearchDebugRequestId = '';
    }
    syncChatControls();
    renderStatusSummary();
  });
  document.getElementById('sessionStream').addEventListener('change', (event) => {
    state.stream = Boolean(event.target.checked);
    syncChatControls();
  });
  document.getElementById('sessionDocTopK').addEventListener('change', (event) => {
    state.docTopK = normalizeSessionTuningValue(event.target.value, state.docTopK);
    syncChatControls();
  });
  document.getElementById('sessionDocTopK').addEventListener('input', (event) => {
    state.docTopK = normalizeSessionTuningValue(event.target.value, state.docTopK);
    renderWorkspaceTuningUi();
    renderStatusSummary();
  });
  document.getElementById('sessionDocTopKRange').addEventListener('input', (event) => {
    state.docTopK = normalizeSessionTuningValue(event.target.value, state.docTopK);
    syncChatControls();
  });
  document.getElementById('refreshModelListBtn').addEventListener('click', () => {
    refreshRuntimeModels().catch((err) => {
      state.modelOptionsError = err.message;
      renderModelSelect();
    });
  });
  document.getElementById('openConversationRailBtn')?.addEventListener('click', () => {
    const drawerMode = isWorkspaceConversationDrawer();
    setWorkspaceConversationRailOpen(true);
    if (!drawerMode) focusElementWithoutScroll(document.getElementById('toggleConversationRailBtn'));
  });
  document.getElementById('toggleConversationRailBtn')?.addEventListener('click', () => {
    const drawerMode = isWorkspaceConversationDrawer();
    if (drawerMode) focusElementWithoutScroll(document.getElementById('openConversationRailBtn'));
    setWorkspaceConversationRailOpen(false);
    if (!drawerMode) focusElementWithoutScroll(document.getElementById('openConversationRailBtn'));
  });
  document.getElementById('workspaceRailScrim')?.addEventListener('click', () => {
    setWorkspaceConversationRailOpen(false);
    focusElementWithoutScroll(document.getElementById('openConversationRailBtn'));
  });
  document.getElementById('openChatAdminSettingsBtn')?.addEventListener('click', () => {
    state.adminSection = 'ai-connection';
    shellPorts?.setView?.('admin');
  });
  document.getElementById('closeChatSettingsBtn')?.addEventListener('click', () => {
    setWorkspaceContextOpen(false);
    focusElementWithoutScroll(document.getElementById('toggleWorkspaceChatControlsBtn'));
  });
  workspaceViewHost.addEventListener('pointerdown', (event) => {
    if (state.workspaceChatControlsExpanded && !event.target.closest('#workspaceChatControlsPanel, #toggleWorkspaceChatControlsBtn')) {
      setWorkspaceContextOpen(false);
    }
  });
  document.getElementById('toggleWorkspaceChatControlsBtn').addEventListener('click', () => {
    setWorkspaceComposerMenuOpen(false);
    setWorkspaceContextOpen(!state.workspaceChatControlsExpanded);
  });
  document.getElementById('toggleComposerMenuBtn')?.addEventListener('click', () => {
    setWorkspaceComposerMenuOpen(!state.workspaceComposerMenuOpen);
  });
  document.getElementById('sendChatBtn').addEventListener('click', () => {
    if (state.sending) {
      cancelActiveChat();
      return;
    }
    sendChat();
  });
  document.getElementById('attachChatImageBtn')?.addEventListener('click', () => {
    if (state.sending || Number(state.chatAttachmentPendingCount || 0) > 0) return;
    document.getElementById('chatFileInput')?.click();
  });
  document.getElementById('chatFileInput')?.addEventListener('change', (event) => {
    const files = event.target?.files;
    void addChatAttachmentFiles(files);
    if (event.target) event.target.value = '';
  });
  document.getElementById('chatAttachmentPreview')?.addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-chat-attachment-remove]');
    if (!removeButton) return;
    removeChatAttachment(removeButton.dataset.chatAttachmentRemove);
  });
  document.getElementById('clearChatPromptBtn').addEventListener('click', () => {
    if (Number(state.chatAttachmentPendingCount || 0) > 0) return;
    const promptEl = workspacePromptElement();
    if (!promptEl) return;
    setActiveWorkspacePromptValue('');
    state.chatAttachments = [];
    renderChatAttachmentPreview();
    promptEl.value = '';
    resizeWorkspacePrompt();
    setWorkspaceComposerMenuOpen(false);
    promptEl.focus();
  });
  document.getElementById('chatPrompt').addEventListener('input', (event) => {
    setActiveWorkspacePromptValue(event.target.value || '');
    scheduleChatPromptResize();
  });
  document.getElementById('chatPrompt').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      if (state.sending) return;
      sendChat();
    }
  });
  document.getElementById('chatPrompt')?.addEventListener('paste', (event) => {
    if (currentWorkspaceMode() !== 'chat' || state.sending) return;
    const files = chatAttachmentFilesFromClipboard(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void addChatAttachmentFiles(files);
  });
  document.getElementById('chatMessages').addEventListener('scroll', () => {
    rememberWorkspaceChatScroll(workspaceChatScrollElement());
  }, { passive: true });
  document.getElementById('chatMessages').addEventListener('click', (event) => {
    const saveWikiButton = event.target.closest('[data-chat-save-wiki]');
    if (!saveWikiButton) return;
    const index = Number(saveWikiButton.dataset.chatSaveWiki || -1);
    const combined = [...state.messages, ...pendingMessagesForThread(state.threadId)];
    const message = Number.isFinite(index) && index >= 0 ? combined[index] : null;
    if (!message || message.role !== 'assistant' || message.streaming) {
      showChatNotice('Wiki에 저장할 완료된 Assistant 답변을 찾을 수 없습니다.', 'warning');
      return;
    }
    void showChatWikiDraftModal(message);
  });
  document.getElementById('view-workspace').addEventListener('scroll', () => {
    rememberWorkspaceChatScroll(workspaceChatScrollElement());
  }, { passive: true });
  document.querySelectorAll('[data-session-preset]').forEach((button) => {
    button.addEventListener('click', () => applySessionPreset(button.dataset.sessionPreset));
  });
}

module.exports = { bindChatEvents };
