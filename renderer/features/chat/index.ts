const { createChatHistory } = require('./history');
const { createChatRag } = require('./rag');
const { createChatMessagesView } = require('./messages-view');
const { createChatView } = require('./view');
const { createChatController } = require('./controller');
const { bindChatEvents } = require('./events');
const { createChatSmokeHook } = require('./smoke-hook');
const { createChatComposerState } = require('./composer-state');

function createChatFeature({
  state,
  getAppApi,
  modelService,
  jobService,
  shellPorts,
  conversationFind,
  knowledgePorts,
  adminPorts,
  agenticPorts
}) {
  let rag = null;
  let view = null;
  let controller = null;
  let eventsBound = false;
  const composerState = createChatComposerState({ state });

  const history = createChatHistory({
    state,
    renderWorkspaceConversation: (...args) => view.renderWorkspaceConversation(...args),
    restoreWorkspacePromptFocusAfterRequest: (...args) => controller.restoreWorkspacePromptFocusAfterRequest(...args),
    syncChatComposerState: (...args) => view.syncChatComposerState(...args),
    flushWorkspaceConversationRender: (...args) => view.flushWorkspaceConversationRender(...args),
    messageThinkingContent: (...args) => rag.messageThinkingContent(...args)
  });

  rag = createChatRag({
    state,
    showNotice: (...args) => view.showChatNotice(...args),
    renderStatus: (...args) => view.renderStatusSummary(...args)
  });

  const messagesView = createChatMessagesView({
    state,
    composerState,
    history,
    rag,
    modelService,
    getSessionPresetLabels: () => controller.sessionPresetLabels,
    view: {
      currentSessionPresetKey: (...args) => view.currentSessionPresetKey(...args),
      chatSuggestionCardHtml: (...args) => view.chatSuggestionCardHtml(...args),
      workspaceRetrievalLabel: (...args) => view.workspaceRetrievalLabel(...args),
      workspacePromptElement: (...args) => view.workspacePromptElement(...args),
      resizeWorkspacePrompt: (...args) => view.resizeWorkspacePrompt(...args),
      afterConversationRender: (...args) => view.afterConversationRender(...args),
      workspaceChatScrollElement: (...args) => view.workspaceChatScrollElement(...args),
      workspaceChatScrollTopBeforeRender: (...args) => view.workspaceChatScrollTopBeforeRender(...args),
      restoreWorkspaceChatScrollAfterRender: (...args) => view.restoreWorkspaceChatScrollAfterRender(...args)
    },
    conversationFind,
    knowledgePorts,
    showNotice: (...args) => view.showChatNotice(...args)
  });

  controller = createChatController({
    state,
    composerState,
    getAppApi,
    modelService,
    history,
    rag,
    view: {
      syncChatControls: (...args) => view.syncChatControls(...args),
      renderStatusSummary: (...args) => view.renderStatusSummary(...args),
      renderWorkspaceSidebar: (...args) => view.renderWorkspaceSidebar(...args),
      renderWorkspaceConversation: (...args) => view.renderWorkspaceConversation(...args),
      shouldHonorAsyncWorkspaceForceScroll: (...args) => view.shouldHonorAsyncWorkspaceForceScroll(...args),
      flushWorkspaceConversationRender: (...args) => view.flushWorkspaceConversationRender(...args),
      workspacePromptElement: (...args) => view.workspacePromptElement(...args),
      syncChatComposerState: (...args) => view.syncChatComposerState(...args),
      showChatNotice: (...args) => view.showChatNotice(...args),
      renderModelSelect: (...args) => view.renderModelSelect(...args),
      resizeWorkspacePrompt: (...args) => view.resizeWorkspacePrompt(...args),
      renderChatAttachmentPreview: (...args) => view.renderChatAttachmentPreview(...args),
      scheduleWorkspaceConversationRender: (...args) => view.scheduleWorkspaceConversationRender(...args),
      captureWorkspaceDraft: (...args) => view.captureWorkspaceDraft(...args),
      restoreWorkspaceDraft: (...args) => view.restoreWorkspaceDraft(...args),
      setComposerExpanded: (...args) => view.setComposerExpanded(...args),
      setWorkspaceConversationRailOpen: (...args) => view.setWorkspaceConversationRailOpen(...args)
    },
    adminPorts,
    agenticPorts,
    shellPorts: { nextPaintFrame: shellPorts.nextPaintFrame, setView: shellPorts.setView }
  });

  view = createChatView({
    state,
    composerState,
    modelService,
    history,
    rag,
    messagesView,
    sessionPresets: controller.sessionPresets,
    sessionPresetLabels: controller.sessionPresetLabels,
    shellPorts,
    knowledgePorts: { wikiStatCount: knowledgePorts.wikiStatCount },
    jobService
  });
  const smokeHook = createChatSmokeHook({ state, composerState, view, messagesView });

  function renderChatFeature() {
    view.renderWorkspaceModeUi();
    view.restoreWorkspaceDraft();
  }

  return {
    mount: view.mount,
    render: renderChatFeature,
    bindEvents: () => {
      if (eventsBound) return;
      bindChatEvents({ state, composerState, view, controller, history, messagesView, modelService, shellPorts });
      smokeHook.installSmokeHook();
      eventsBound = true;
    },
    showNotice: view.showChatNotice,
    workspacePromptElement: view.workspacePromptElement,
    resizePrompt: view.resizeWorkspacePrompt,
    renderSidebar: view.renderWorkspaceSidebar,
    renderConversation: view.renderWorkspaceConversation,
    renderStatus: view.renderStatusSummary,
    syncControls: view.syncChatControls,
    onModelsChanged: view.renderModelSelect,
    threadDisplayTitle: history.threadDisplayTitle,
    createNewThreadId: controller.createNewThreadId,
    persistActiveThreadId: controller.persistActiveThreadId,
    applyInitialDefaults: controller.applyInitialChatDefaults,
    applySessionPreset: controller.applySessionPreset,
    refreshHistory: controller.refreshHistory,
    pendingMessagesForThread: history.pendingMessagesForThread,
    clearPendingStream: history.clearPendingStream,
    cancel: controller.cancelActiveChat,
    send: controller.sendChat,
    openDraft: controller.openDraft,
    handleStream: controller.handleChatStream,
    handleCitationClick: messagesView.handleChatCitationClick,
    loadPromptResources: controller.loadPromptResources
  };
}

module.exports = { createChatFeature };
