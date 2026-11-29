const { esc } = require('../../shared/format');

const CHAT_PROMPT_AUTOSIZE_CHAR_LIMIT = 8 * 1024;

function createChatComposerView({ state, composerState, restoreThreadScroll }) {
  let composerObserver = null;
  let composerResizeFrame = 0;
  let composerLayoutSignature = '';

  function showChatNotice(text, tone = 'neutral', owner: any = {}) {
    const threadId = owner.threadId || state.threadId;
    if (owner.requestId && owner.requestId !== state.activeChatRequestId) return;
    const notices = state.chatNoticesByThreadId || (state.chatNoticesByThreadId = {});
    Object.defineProperty(notices, threadId, {
      value: text ? { text: String(text), tone, ...owner, threadId } : null,
      enumerable: true, configurable: true, writable: true
    });
    if (threadId === state.threadId) renderChatNotice();
  }

  function renderChatNotice() {
    const host = document.getElementById('chatSystemMessage');
    if (!host) return;
    const notice = state.chatNoticesByThreadId?.[state.threadId];
    const signature = JSON.stringify(notice || null);
    if (host.dataset.notice === signature) return;
    host.dataset.notice = signature;
    host.className = `notice ${notice?.tone || 'neutral'}`;
    host.hidden = !notice;
    host.innerHTML = notice ? `<span class="chat-notice-summary">${esc(notice.text)}</span><button type="button" data-chat-notice-details aria-label="안내 전체 보기" aria-controls="chatNoticeDetail" aria-expanded="false">자세히</button><button type="button" data-chat-notice-dismiss aria-label="안내 닫기">×</button><div id="chatNoticeDetail" class="chat-notice-detail" hidden>${esc(notice.text)}</div>` : '';
    resizeWorkspacePrompt();
  }

  function workspacePromptElement() {
    return document.getElementById('chatPrompt');
  }

  function setActiveWorkspacePromptValue(value, selection = {}) {
    composerState.updateText(state.threadId, value, selection);
  }

  function captureWorkspaceDraft() {
    const prompt = workspacePromptElement();
    if (!prompt || !prompt.clientHeight || prompt.dataset.threadId !== state.threadId) return;
    composerState.updateText(state.threadId, prompt.value, prompt);
    composerState.updateSelection(state.threadId, prompt, prompt.scrollTop);
  }

  function restoreWorkspaceDraft({ focus = false } = {}) {
    const prompt = workspacePromptElement();
    if (!prompt) return;
    const draft = { ...composerState.getDraft() };
    restoreThreadScroll(prompt.dataset.threadId !== state.threadId);
    prompt.dataset.threadId = state.threadId;
    if (prompt.value !== draft.text) prompt.value = draft.text;
    resizeWorkspacePrompt();
    prompt.setSelectionRange?.(draft.selectionStart, draft.selectionEnd, draft.selectionDirection);
    prompt.scrollTop = draft.inputScrollTop;
    if (focus) prompt.focus({ preventScroll: true });
    renderChatNotice();
  }

  function workspacePromptMaxHeight() {
    const panel = document.querySelector('.workspace-chat-layout');
    const composer = document.querySelector('.chat-composer-area');
    const prompt = workspacePromptElement();
    const height = panel?.clientHeight || Math.max(400, Number(window.innerHeight || 900) - 140);
    const chrome = composer && prompt ? Math.max(0, composer.offsetHeight - prompt.offsetHeight) : 140;
    const composerStyle = composer ? getComputedStyle(composer) : null;
    const outerSpacing = (parseFloat(composerStyle?.marginTop) || 0) + (parseFloat(composerStyle?.marginBottom) || 0)
      + (panel ? parseFloat(getComputedStyle(panel).rowGap) || 0 : 0);
    if (state.chatComposerExpanded) {
      const visibleHeight = (id) => {
        const node = document.getElementById(id);
        return node && !node.hidden && !node.classList.contains('hidden') ? node.offsetHeight : 0;
      };
      const expandedChrome = visibleHeight('chatAttachmentPreview') + visibleHeight('chatSystemMessage')
        + (document.querySelector('.composer-footer')?.offsetHeight || 40) + 80;
      return Math.max(64, height - expandedChrome);
    }
    const minimumReading = window.innerHeight >= 700 ? (window.innerWidth < 760 ? 240 : 280) : Math.round(height * .4);
    return Math.max(64, Math.min(240, height - chrome - outerSpacing - minimumReading - 4));
  }

  function workspaceComposerLayoutSignature() {
    const panel = document.querySelector('.workspace-chat-layout');
    const composer = document.querySelector('.chat-composer-area');
    const prompt = workspacePromptElement();
    return [panel?.clientWidth, panel?.clientHeight, (composer?.offsetHeight || 0) - (prompt?.offsetHeight || 0), state.chatComposerExpanded, window.innerHeight].join(':');
  }

  function resizeWorkspacePrompt() {
    const prompt = workspacePromptElement();
    const maxHeight = workspacePromptMaxHeight();
    if (!prompt) return;
    if (typeof prompt.resizeTo === 'function') {
      prompt.resizeTo(maxHeight, 45, state.chatComposerExpanded);
      composerLayoutSignature = workspaceComposerLayoutSignature();
      return;
    }
    const savedScroll = prompt.scrollTop;
    prompt.style.setProperty('--workspace-prompt-max-height', `${maxHeight}px`);
    const promptLength = typeof prompt.textLength === 'number'
      ? prompt.textLength
      : String(prompt.value || '').length;
    if (promptLength >= CHAT_PROMPT_AUTOSIZE_CHAR_LIMIT) {
      prompt.style.height = `${maxHeight}px`;
      prompt.style.overflowY = 'auto';
      prompt.scrollTop = savedScroll;
      composerLayoutSignature = workspaceComposerLayoutSignature();
      return;
    }
    prompt.style.height = 'auto';
    const scrollHeight = Number(prompt.scrollHeight || 0);
    const nextHeight = state.chatComposerExpanded ? maxHeight : Math.max(45, Math.min(scrollHeight, maxHeight));
    prompt.style.height = `${nextHeight}px`;
    prompt.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
    prompt.scrollTop = savedScroll;
    composerLayoutSignature = workspaceComposerLayoutSignature();
  }

  function observeComposerLayout() {
    if (typeof ResizeObserver === 'function') {
      composerObserver?.disconnect();
      composerObserver = new ResizeObserver(() => {
        if (composerResizeFrame || workspaceComposerLayoutSignature() === composerLayoutSignature) return;
        composerResizeFrame = window.requestAnimationFrame(() => {
          composerResizeFrame = 0;
          if (workspaceComposerLayoutSignature() !== composerLayoutSignature) resizeWorkspacePrompt();
        });
      });
      for (const selector of ['.workspace-chat-layout', '.chat-composer-area']) {
        const node = document.querySelector(selector);
        if (node) composerObserver.observe(node);
      }
    }
  }

  return {
    showChatNotice,
    renderChatNotice,
    workspacePromptElement,
    setActiveWorkspacePromptValue,
    captureWorkspaceDraft,
    restoreWorkspaceDraft,
    workspacePromptMaxHeight,
    resizeWorkspacePrompt,
    observeComposerLayout
  };
}

module.exports = { createChatComposerView };
