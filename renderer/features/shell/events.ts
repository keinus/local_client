const boundNavigationHosts = new WeakSet();
const boundQuickViewHosts = new WeakSet();
const boundGlobalHosts = new WeakSet();

function createShellEvents({
  setPrimaryNavigationOpen,
  focusElementWithoutScroll,
  handleConversationFindKeydown,
  openConversationFind,
  moveConversationFind,
  closeConversationFind,
  updateConversationFindQuery,
  setView,
  renderChatWorkspaceMode,
  resizeChatPrompt,
  resizeAgenticPrompt,
  confirmKnowledgeNavigation,
  handleChatCitationClick
}) {
  function bindNavigationEvents() {
    if (boundNavigationHosts.has(document)) return;
    boundNavigationHosts.add(document);

    window.matchMedia?.('(max-width: 760px)').addEventListener('change', () => setPrimaryNavigationOpen(false));
    const nav = document.getElementById('sideNav');
    nav?.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || !document.body.classList.contains('nav-open')) return;
      const first = document.getElementById('closeNavBtn');
      const last = nav.querySelector('[data-nav-open-help]');
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
    document.getElementById('openNavBtn').addEventListener('click', () => {
      setPrimaryNavigationOpen(true);
    });
    document.getElementById('closeNavBtn').addEventListener('click', () => {
      setPrimaryNavigationOpen(false);
      document.getElementById('openNavBtn')?.focus();
    });
    document.getElementById('navScrim').addEventListener('click', (event) => {
      const clientX = Number(event.clientX || 0);
      const clientY = Number(event.clientY || 0);
      const pointerDismiss = Number(event.detail || 0) > 0 && clientX > 0 && clientY > 0;
      setPrimaryNavigationOpen(false);
      if (!pointerDismiss) {
        focusElementWithoutScroll(document.getElementById('openNavBtn'));
        return;
      }
      window.requestAnimationFrame(() => {
        const hit = document.elementFromPoint(clientX, clientY);
        const prompt = hit?.closest?.('#chatPrompt, #agenticTaskPrompt');
        if (!focusElementWithoutScroll(prompt)) focusElementWithoutScroll(document.getElementById('openNavBtn'));
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !document.body.classList.contains('nav-open')) return;
      setPrimaryNavigationOpen(false);
      document.getElementById('openNavBtn')?.focus();
    });

    document.addEventListener('keydown', handleConversationFindKeydown);
    document.addEventListener('click', (event) => {
      const target = event.target;
      const openButton = target?.closest?.('[data-conversation-find-open]');
      if (openButton) {
        event.preventDefault();
        openConversationFind(openButton.dataset.conversationFindOpen);
        return;
      }
      const prevButton = target?.closest?.('[data-conversation-find-prev]');
      if (prevButton) {
        event.preventDefault();
        moveConversationFind(prevButton.dataset.conversationFindPrev, -1);
        return;
      }
      const nextButton = target?.closest?.('[data-conversation-find-next]');
      if (nextButton) {
        event.preventDefault();
        moveConversationFind(nextButton.dataset.conversationFindNext, 1);
        return;
      }
      const closeButton = target?.closest?.('[data-conversation-find-close]');
      if (closeButton) {
        event.preventDefault();
        closeConversationFind(closeButton.dataset.conversationFindClose);
      }
    });
    document.addEventListener('input', (event) => {
      const input = event.target?.closest?.('[data-conversation-find-input]');
      if (!input) return;
      updateConversationFindQuery(input.dataset.conversationFindInput, input.value || '');
    });
  }

  function bindQuickViewEvents() {
    if (boundQuickViewHosts.has(document)) return;
    boundQuickViewHosts.add(document);

    document.querySelectorAll('[data-quick-view]').forEach((button) => {
      button.addEventListener('click', () => setView(button.dataset.quickView));
    });
  }

  function bindGlobalEvents() {
    if (boundGlobalHosts.has(window)) return;
    boundGlobalHosts.add(window);

    window.addEventListener('resize', () => {
      renderChatWorkspaceMode();
      resizeChatPrompt();
      resizeAgenticPrompt();
    });
    window.addEventListener('beforeunload', (event) => {
      if (confirmKnowledgeNavigation('', { force: true, beforeUnload: true })) return;
      event.preventDefault();
      event.returnValue = '';
    });
    window.addEventListener('chat:citation-click', (event) => {
      queueMicrotask(() => {
        if (event.defaultPrevented || event.detail?.knowledgeHandled) return;
        void handleChatCitationClick(event);
      });
    });
  }

  return {
    bindNavigationEvents,
    bindQuickViewEvents,
    bindGlobalEvents
  };
}

module.exports = { createShellEvents };
