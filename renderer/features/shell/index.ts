const { createConversationFind } = require('./conversation-find');
const { createShellNavigation } = require('./navigation');
const { createShutdownView } = require('./shutdown');
const { createShellEvents } = require('./events');
const { createShellTheme } = require('./theme');

function createShellFeature(dependencies: any = {}) {
  const theme = createShellTheme();
  const conversationFind = createConversationFind({
    state: dependencies.state,
    createConversationFindState: dependencies.createConversationFindState,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    focusElementWithoutScroll: dependencies.focusElementWithoutScroll,
    afterConversationRender: dependencies.afterConversationRender,
    getMarkdownViewer: dependencies.getMarkdownViewer,
    revealAgenticFindMatches: dependencies.revealAgenticFindMatches
  });
  const navigation = createShellNavigation({
    state: dependencies.state,
    esc: dependencies.esc,
    formatNumber: dependencies.formatNumber,
    afterConversationRender: dependencies.afterConversationRender,
    getKnowledgeStatCount: dependencies.getKnowledgeStatCount,
    activeJobCount: dependencies.activeJobCount,
    confirmKnowledgeNavigation: dependencies.confirmKnowledgeNavigation,
    showAdminNotice: dependencies.showAdminNotice,
    showChatNotice: dependencies.showChatNotice,
    mountChat: dependencies.mountChat,
    mountAgentic: dependencies.mountAgentic,
    onAgenticOpen: dependencies.onAgenticOpen,
    mountKnowledge: dependencies.mountKnowledge,
    mountAdmin: dependencies.mountAdmin,
    renderChatSidebar: dependencies.renderChatSidebar,
    renderChatWorkspaceMode: dependencies.renderChatWorkspaceMode,
    renderAgentic: dependencies.renderAgentic,
    renderKnowledge: dependencies.renderKnowledge,
    renderAdmin: dependencies.renderAdmin,
    renderChatConversation: dependencies.renderChatConversation,
    syncVisibleConversationFindHighlights: conversationFind.syncVisibleConversationFindHighlights
  });
  const shutdown = createShutdownView();
  const events = createShellEvents({
    setPrimaryNavigationOpen: navigation.setPrimaryNavigationOpen,
    focusElementWithoutScroll: dependencies.focusElementWithoutScroll,
    handleConversationFindKeydown: conversationFind.handleConversationFindKeydown,
    openConversationFind: conversationFind.openConversationFind,
    moveConversationFind: conversationFind.moveConversationFind,
    closeConversationFind: conversationFind.closeConversationFind,
    updateConversationFindQuery: conversationFind.updateConversationFindQuery,
    setView: navigation.setView,
    renderChatWorkspaceMode: dependencies.renderChatWorkspaceMode,
    resizeChatPrompt: dependencies.resizeChatPrompt,
    resizeAgenticPrompt: dependencies.resizeAgenticPrompt,
    confirmKnowledgeNavigation: dependencies.confirmKnowledgeNavigation,
    handleChatCitationClick: dependencies.handleChatCitationClick
  });

  return {
    mount() {
      theme.mount();
      navigation.mount();
    },
    render: navigation.render,
    setView: navigation.setView,
    renderSidebarSummary: navigation.renderSidebarSummary,
    showBootstrapWarning: navigation.showBootstrapWarning,
    withUiBusy: navigation.withUiBusy,
    nextPaintFrame: navigation.nextPaintFrame,
    resizePromptElement: navigation.resizePromptElement,
    conversationFindState: conversationFind.conversationFindState,
    conversationFindToolbarHtml: conversationFind.conversationFindToolbarHtml,
    syncConversationFindHighlights: conversationFind.syncConversationFindHighlights,
    bindNavigationEvents: events.bindNavigationEvents,
    bindQuickViewEvents: events.bindQuickViewEvents,
    bindGlobalEvents: events.bindGlobalEvents,
    renderShutdownProgress: shutdown.renderShutdownProgress,
    applyTheme: theme.applyTheme,
    getTheme: theme.getTheme
  };
}

module.exports = { createShellFeature };
