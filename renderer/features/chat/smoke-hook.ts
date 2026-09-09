function createChatSmokeHook({ state, composerState, view, messagesView }) {
  function chatSmokeRenderHookEnabled() {
    try {
      return String(window.localStorage?.getItem('personal-archive:chat-smoke-render-hook') || '').trim() === '1';
    } catch {
      return false;
    }
  }

  function installChatSmokeRenderHook() {
    if (!chatSmokeRenderHookEnabled()) return;
    window.__chatSmokeRender = {
      renderConversation(input = {}) {
        const threadId = String(input.threadId || input.thread_id || 'chat-smoke-thread').trim();
        const messages = (Array.isArray(input.messages) ? input.messages : []).map((message, index) => ({
          ...message,
          id: String(message?.id || message?.message_id || `chat-smoke-message-${index}`),
          thread_id: String(message?.thread_id || threadId)
        }));
        const threadRows = Array.isArray(input.threads) && input.threads.length
          ? input.threads
          : [{ threadId, messages, updatedAt: Date.now() }];
        state.view = 'workspace';
        state.threadId = threadId;
        state.messages = messages;
        state.pendingMessages = [];
        state.threads = threadRows.map((thread, index) => ({
          ...thread,
          threadId: String(thread?.threadId || thread?.thread_id || `chat-smoke-thread-${index}`),
          messages: Array.isArray(thread?.messages) ? thread.messages : [],
          updatedAt: thread?.updatedAt || thread?.updated_at || Date.now()
        }));
        state.threadQuery = String(input.threadQuery || '');
        state.sending = false;
        view.renderWorkspaceSidebar();
        view.renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
        view.renderStatusSummary();
        return this.snapshot();
      },
      setModelOptionsError(error = '') {
        state.modelOptionsError = String(error || '');
        view.renderModelSelect();
        return this.snapshot();
      },
      showCitationModal(input = {}) {
        messagesView.showChatCitationModal(input);
        return Boolean(document.getElementById('chatCitationModal'));
      },
      snapshot() {
        const box = document.getElementById('chatMessages');
        return {
          threadId: String(state.threadId || ''),
          threadView: composerState ? { ...composerState.getThreadView() } : null,
          draft: composerState ? {
            text: composerState.getDraft().text,
            attachments: composerState.getDraft().attachments.map((row) => ({ id: row.clientId, name: row.name, kind: row.kind })),
            revision: composerState.getDraft().revision
          } : null,
          messageCount: Array.isArray(state.messages) ? state.messages.length : 0,
          articleCount: box?.querySelectorAll('article.message').length || 0,
          sourceStripCount: box?.querySelectorAll('[data-chat-source-strip]').length || 0,
          modelOptionsError: String(state.modelOptionsError || '')
        };
      }
    };
  }

  return {
    chatSmokeRenderHookEnabled,
    installSmokeHook: installChatSmokeRenderHook
  };
}

module.exports = { createChatSmokeHook };
