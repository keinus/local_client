function createConversationFind({
  state,
  createConversationFindState,
  esc,
  escAttr,
  formatNumber,
  focusElementWithoutScroll,
  afterConversationRender,
  getMarkdownViewer,
  revealAgenticFindMatches
}) {
  function normalizeConversationFindSurface(surface) {
    const value = String(surface || '').trim();
    return value === 'agentic' ? 'agentic' : value === 'workspace' ? 'workspace' : '';
  }

  function visibleConversationFindSurface() {
    return state.view === 'agentic' ? 'agentic' : state.view === 'workspace' ? 'workspace' : '';
  }

  function conversationFindState(surface) {
    const key = normalizeConversationFindSurface(surface);
    if (!key) return createConversationFindState();
    state.conversationFind = state.conversationFind || {};
    if (!state.conversationFind[key]) state.conversationFind[key] = createConversationFindState();
    return state.conversationFind[key];
  }

  function conversationFindContainer(surface) {
    const key = normalizeConversationFindSurface(surface);
    return document.getElementById(key === 'agentic' ? 'agenticMessages' : 'chatMessages');
  }

  function conversationFindCountLabel(find) {
    const count = Math.max(0, Number(find?.matchCount || 0));
    if (!String(find?.query || '').trim()) return '0/0';
    if (!count) return '0/0';
    const active = Math.max(0, Math.min(count - 1, Number(find?.activeIndex || 0)));
    return `${formatNumber(active + 1)}/${formatNumber(count)}`;
  }

  function conversationFindToolbarHtml(surface) {
    const key = normalizeConversationFindSurface(surface);
    const find = conversationFindState(key);
    const open = Boolean(find.open);
    const disabled = !String(find.query || '').trim() || Number(find.matchCount || 0) <= 0;
    return `
      <div class="conversation-find-shell" data-conversation-find-shell="${escAttr(key)}">
        <button type="button" class="secondary slim-btn conversation-find-open ${open ? 'hidden' : ''}" data-conversation-find-open="${escAttr(key)}" ${open ? 'hidden' : ''}>찾기</button>
        <div class="conversation-find-bar ${open ? '' : 'hidden'}" data-conversation-find-bar="${escAttr(key)}" ${open ? '' : 'hidden'}>
          <label class="conversation-find-field">
            <span>현재 대화에서 찾기</span>
            <input data-conversation-find-input="${escAttr(key)}" type="search" value="${escAttr(find.query || '')}" placeholder="검색어" autocomplete="off" />
          </label>
          <span class="conversation-find-count" data-conversation-find-count="${escAttr(key)}">${esc(conversationFindCountLabel(find))}</span>
          <button type="button" class="secondary icon-btn conversation-find-nav" data-conversation-find-prev="${escAttr(key)}" title="이전 결과" aria-label="이전 결과" ${disabled ? 'disabled' : ''}>↑</button>
          <button type="button" class="secondary icon-btn conversation-find-nav" data-conversation-find-next="${escAttr(key)}" title="다음 결과" aria-label="다음 결과" ${disabled ? 'disabled' : ''}>↓</button>
          <button type="button" class="secondary icon-btn conversation-find-close" data-conversation-find-close="${escAttr(key)}" title="닫기" aria-label="닫기">×</button>
        </div>
      </div>
    `;
  }

  function renderConversationFindControls(surface) {
    const key = normalizeConversationFindSurface(surface);
    if (!key) return;
    const find = conversationFindState(key);
    const shell = document.querySelector(`[data-conversation-find-shell="${key}"]`);
    const openButton = shell?.querySelector(`[data-conversation-find-open="${key}"]`);
    const bar = shell?.querySelector(`[data-conversation-find-bar="${key}"]`);
    const input = shell?.querySelector(`[data-conversation-find-input="${key}"]`);
    const count = shell?.querySelector(`[data-conversation-find-count="${key}"]`);
    const prev = shell?.querySelector(`[data-conversation-find-prev="${key}"]`);
    const next = shell?.querySelector(`[data-conversation-find-next="${key}"]`);
    const open = Boolean(find.open);
    const disabled = !String(find.query || '').trim() || Number(find.matchCount || 0) <= 0;
    if (openButton) {
      openButton.hidden = open;
      openButton.classList.toggle('hidden', open);
    }
    if (bar) {
      bar.hidden = !open;
      bar.classList.toggle('hidden', !open);
    }
    if (input && input.value !== String(find.query || '')) {
      input.value = String(find.query || '');
    }
    if (count) count.textContent = conversationFindCountLabel(find);
    if (prev) prev.disabled = disabled;
    if (next) next.disabled = disabled;
  }

  function syncConversationFindHighlights(surface, options: any = {}) {
    const key = normalizeConversationFindSurface(surface);
    if (!key || visibleConversationFindSurface() !== key) return;
    const find = conversationFindState(key);
    const container = conversationFindContainer(key);
    const api = getMarkdownViewer();
    const query = String(find.query || '').trim();
    if (!container || !api?.applyFindHighlights || !find.open || !query) {
      if (container && api?.clearFindHighlights) api.clearFindHighlights(container, { namespace: key });
      find.matchCount = 0;
      find.activeIndex = 0;
      renderConversationFindControls(key);
      return;
    }
    if (key === 'agentic') revealAgenticFindMatches(container, query);
    const result = api.applyFindHighlights(container, {
      namespace: key,
      query,
      activeIndex: find.activeIndex,
      scroll: options.scroll === true
    });
    find.matchCount = Math.max(0, Number(result?.matchCount || 0));
    find.activeIndex = Number(result?.activeIndex) >= 0 ? Number(result.activeIndex) : 0;
    renderConversationFindControls(key);
  }

  function syncVisibleConversationFindHighlights(options: any = {}) {
    const surface = visibleConversationFindSurface();
    if (surface) syncConversationFindHighlights(surface, options);
  }

  function focusConversationFindInput(surface) {
    const key = normalizeConversationFindSurface(surface);
    if (!key) return;
    afterConversationRender(() => {
      const input = document.querySelector(`[data-conversation-find-input="${key}"]`);
      if (!input) return;
      input.focus();
      if (typeof input.select === 'function') input.select();
    }, 1);
  }

  function openConversationFind(surface) {
    const key = normalizeConversationFindSurface(surface);
    if (!key) return;
    const find = conversationFindState(key);
    if (!find.open) find.returnFocusId = document.activeElement?.id || '';
    find.open = true;
    renderConversationFindControls(key);
    syncConversationFindHighlights(key, { scroll: Boolean(String(find.query || '').trim()) });
    focusConversationFindInput(key);
  }

  function closeConversationFind(surface) {
    const key = normalizeConversationFindSurface(surface);
    if (!key) return;
    const find = conversationFindState(key);
    const returnFocusId = String(find.returnFocusId || '');
    find.returnFocusId = '';
    find.open = false;
    renderConversationFindControls(key);
    const container = conversationFindContainer(key);
    if (container && getMarkdownViewer()?.clearFindHighlights) {
      getMarkdownViewer().clearFindHighlights(container, { namespace: key });
    }
    afterConversationRender(() => {
      const fallbackSelector = `[data-conversation-find-open="${key}"]`;
      const target = returnFocusId
        ? document.getElementById(returnFocusId)
        : document.querySelector(fallbackSelector);
      const fallbackPrompt = document.getElementById(key === 'agentic' ? 'agenticTaskPrompt' : 'chatPrompt');
      if (!focusElementWithoutScroll(target)) focusElementWithoutScroll(fallbackPrompt);
    }, 1);
  }

  function updateConversationFindQuery(surface, query) {
    const key = normalizeConversationFindSurface(surface);
    if (!key) return;
    const find = conversationFindState(key);
    find.open = true;
    find.query = String(query || '');
    find.activeIndex = 0;
    renderConversationFindControls(key);
    syncConversationFindHighlights(key, { scroll: Boolean(find.query.trim()) });
  }

  function moveConversationFind(surface, delta) {
    const key = normalizeConversationFindSurface(surface);
    if (!key) return;
    const find = conversationFindState(key);
    if (!String(find.query || '').trim()) return;
    const count = Math.max(0, Number(find.matchCount || 0));
    if (!count) {
      syncConversationFindHighlights(key, { scroll: false });
      if (!Number(find.matchCount || 0)) return;
    }
    const nextCount = Math.max(1, Number(find.matchCount || 0));
    find.activeIndex = ((Number(find.activeIndex || 0) + Number(delta || 0)) % nextCount + nextCount) % nextCount;
    renderConversationFindControls(key);
    syncConversationFindHighlights(key, { scroll: true });
  }

  function handleConversationFindKeydown(event) {
    const target = event.target;
    const surface = visibleConversationFindSurface();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && String(event.key || '').toLowerCase() === 'f' && surface) {
      event.preventDefault();
      openConversationFind(surface);
      return;
    }
    const input = target?.closest?.('[data-conversation-find-input]');
    if (input) {
      const key = normalizeConversationFindSurface(input.dataset.conversationFindInput);
      if (event.key === 'Enter') {
        if (event.isComposing || Number(event.keyCode) === 229) return;
        event.preventDefault();
        moveConversationFind(key, event.shiftKey ? -1 : 1);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeConversationFind(key);
        return;
      }
    }
    if (event.key === 'Escape' && surface && conversationFindState(surface).open) {
      closeConversationFind(surface);
    }
  }

  return {
    conversationFindState,
    conversationFindToolbarHtml,
    syncConversationFindHighlights,
    syncVisibleConversationFindHighlights,
    handleConversationFindKeydown,
    openConversationFind,
    closeConversationFind,
    updateConversationFindQuery,
    moveConversationFind
  };
}

module.exports = { createConversationFind };
