const { esc, escAttr, formatTime } = require('../../shared/format');
const {
  afterConversationRender,
  scrollScrollableToBottom,
  scrollMaxTop,
  elementHasVerticalScroll,
  elementAllowsVerticalScroll,
  shouldKeepScrollAtBottom,
  restoreScrollablePosition
} = require('../../shared/dom');

function createConversationListView({ state, composerState, history, currentThreadTitle, isConversationTab, hiddenConversationScrollTop }) {
  const { latestThreadPreview, threadDisplayTitle, threadSearchText } = history;
  let workspaceThreadScrollRestoreId = '';

  function restoreThreadScroll(threadChanged) {
    const threadView = composerState.getThreadView();
    if (threadChanged) workspaceThreadScrollRestoreId = state.threadId;
    state.workspaceChatScrollTop = threadView.conversationScrollTop;
    state.workspaceChatPinnedToBottom = threadView.pinnedToBottom;
  }

  function workspaceChatScrollElement(el = null) {
    const box = el || document.getElementById('chatMessages');
    if (box && elementHasVerticalScroll(box)) return box;

    const workspaceView = document.getElementById('view-workspace');
    for (let node = box?.parentElement || null; node; node = node.parentElement) {
      if (elementHasVerticalScroll(node) && elementAllowsVerticalScroll(node)) return node;
      if (workspaceView && node === workspaceView) break;
    }
    if (workspaceView && elementHasVerticalScroll(workspaceView)) return workspaceView;
    return box || workspaceView || null;
  }

  function markWorkspaceChatProgrammaticScroll(el, targetTop) {
    const token = state.workspaceChatProgrammaticScrollToken + 1;
    state.workspaceChatProgrammaticScrollToken = token;
    state.workspaceChatProgrammaticScroll = true;
    state.workspaceChatProgrammaticScrollUntil = Number(performance?.now?.() || Date.now()) + 600;
    state.workspaceChatProgrammaticScrollTargetTop = Math.max(0, Number(targetTop || 0));
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (state.workspaceChatProgrammaticScrollToken !== token) return;
        state.workspaceChatProgrammaticScroll = false;
        state.workspaceChatProgrammaticScrollUntil = 0;
        state.workspaceChatProgrammaticScrollTargetTop = 0;
      });
    });
  }

  function isWorkspaceChatProgrammaticScroll(el) {
    if (!state.workspaceChatProgrammaticScroll || !el) return false;
    const now = Number(performance?.now?.() || Date.now());
    if (now > Number(state.workspaceChatProgrammaticScrollUntil || 0)) return false;
    return Math.abs(Number(el.scrollTop || 0) - Number(state.workspaceChatProgrammaticScrollTargetTop || 0)) <= 6;
  }

  function rememberWorkspaceChatScroll(el) {
    if (!el || !el.clientHeight || state.view !== 'workspace' || !isConversationTab() || state.chatComposerExpanded || workspaceThreadScrollRestoreId === state.threadId) return;
    if (!isWorkspaceChatProgrammaticScroll(el)) {
      state.workspaceChatScrollRestoreToken += 1;
      state.workspaceChatUserScrollToken += 1;
    }
    state.workspaceChatScrollTop = Number(el.scrollTop || 0);
    state.workspaceChatPinnedToBottom = shouldKeepScrollAtBottom(el, 24);
    Object.assign(composerState.getThreadView(), { conversationScrollTop: state.workspaceChatScrollTop, pinnedToBottom: state.workspaceChatPinnedToBottom });
  }

  function workspaceChatScrollTopBeforeRender(el) {
    if (workspaceThreadScrollRestoreId === state.threadId) return composerState.getThreadView().conversationScrollTop;
    if (!isConversationTab()) return hiddenConversationScrollTop();
    if (!el) return 0;
    if (state.workspaceChatPinnedToBottom) return Number(el.scrollTop || 0);
    const saved = Number(state.workspaceChatScrollTop);
    return Number.isFinite(saved) ? saved : Number(el.scrollTop || 0);
  }

  function syncWorkspaceChatScrollAfterRender(el, pinned) {
    if (!el) return;
    state.workspaceChatPinnedToBottom = Boolean(pinned) || shouldKeepScrollAtBottom(el, 24);
    state.workspaceChatScrollTop = Number(el.scrollTop || 0);
    Object.assign(composerState.getThreadView(), { conversationScrollTop: state.workspaceChatScrollTop, pinnedToBottom: state.workspaceChatPinnedToBottom });
  }

  function restoreWorkspaceChatScrollAfterRender(el, options = {}) {
    if (!isConversationTab()) return;
    if (!el) return;
    const forceScrollToBottom = Boolean(options.forceScrollToBottom);
    const restoringThread = workspaceThreadScrollRestoreId === state.threadId;
    const shouldStickToBottom = Boolean(options.shouldStickToBottom) || (restoringThread && composerState.getThreadView().pinnedToBottom);
    const previousScrollTop = Number(options.previousScrollTop || 0);
    const scheduledScrollTop = Number(el.scrollTop || 0);
    const scheduledUserScrollToken = state.workspaceChatUserScrollToken;
    const frameCount = Math.max(restoringThread ? 4 : 1, Math.min(12, Number(options.scrollFrameCount || 2)));
    let remainingFrames = frameCount;
    const restoreToken = state.workspaceChatScrollRestoreToken + 1;
    const threadId = state.threadId;
    state.workspaceChatScrollRestoreToken = restoreToken;
    afterConversationRender(() => {
      remainingFrames -= 1;
      if (state.threadId !== threadId || state.workspaceChatScrollRestoreToken !== restoreToken) return;
      const targetEl = workspaceChatScrollElement(document.getElementById('chatMessages')) || el;
      if (forceScrollToBottom || shouldStickToBottom) {
        const userMovedAfterSchedule = !restoringThread && (
          state.workspaceChatUserScrollToken !== scheduledUserScrollToken ||
          (
            Math.abs(Number(targetEl.scrollTop || 0) - scheduledScrollTop) > 6 &&
            !shouldKeepScrollAtBottom(targetEl, 24)
          ));
        if (userMovedAfterSchedule) {
          state.workspaceChatScrollRestoreToken += 1;
          syncWorkspaceChatScrollAfterRender(targetEl, false);
          return;
        }
        markWorkspaceChatProgrammaticScroll(targetEl, scrollMaxTop(targetEl));
        scrollScrollableToBottom(targetEl);
        syncWorkspaceChatScrollAfterRender(targetEl, true);
      } else {
        markWorkspaceChatProgrammaticScroll(targetEl, Math.max(0, Math.min(previousScrollTop, scrollMaxTop(targetEl))));
        restoreScrollablePosition(targetEl, previousScrollTop);
        syncWorkspaceChatScrollAfterRender(targetEl, false);
      }
      if (!remainingFrames && workspaceThreadScrollRestoreId === threadId) workspaceThreadScrollRestoreId = '';
    }, frameCount);
  }

  function shouldHonorAsyncWorkspaceForceScroll(requested, userScrollToken) {
    if (!requested || state.workspaceChatUserScrollToken !== userScrollToken) return false;
    const scrollEl = workspaceChatScrollElement();
    return !scrollEl || shouldKeepScrollAtBottom(scrollEl, 24);
  }

  function conversationThreadRows() {
    const rows = composerState.threadRows(state.threads, state.threadId, state.messages);
    if (!rows.some((row) => row.threadId === state.threadId)) {
      rows.unshift({ threadId: state.threadId, messages: state.messages || [], updatedAt: Date.now() });
    }

    return rows;
  }

  function filteredThreads(rows = conversationThreadRows()) {
    const query = state.threadQuery.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      return (threadSearchText(row) + ' ' + (row.draftTitle || '')).toLowerCase().includes(query);
    });
  }

  function renderThreadList() {
    const list = document.getElementById('threadList');
    const countPill = document.getElementById('threadCountPill');
    const currentPill = document.getElementById('currentThreadPill');
    const searchInput = document.getElementById('threadSearch');
    if (!list || !countPill || !currentPill) return;
    if (searchInput && searchInput.value !== state.threadQuery) {
      searchInput.value = state.threadQuery;
    }

    const allRows = conversationThreadRows();
    const rows = filteredThreads(allRows);

    countPill.textContent = state.threadQuery.trim() ? `${rows.length}/${allRows.length}` : `${rows.length}개`;
    currentPill.textContent = currentThreadTitle();
    currentPill.title = state.threadId;

    if (!rows.length) {
      list.innerHTML = `<p class="empty-note">${state.threadQuery.trim() ? '검색 결과가 없습니다.' : '대화가 아직 없습니다.'}</p>`;
      return;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const since = (days) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days).getTime();
    const yesterday = since(1);
    const week = since(6);
    let previousGroup = '';
    list.innerHTML = rows
      .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      .map((row) => {
        const active = row.threadId === state.threadId ? 'active' : '';
        const title = row.messages?.length ? threadDisplayTitle(row) : row.draftTitle || threadDisplayTitle(row);
        const preview = row.draftTitle ? '작성 중 · ' + row.draftTitle : latestThreadPreview(row.messages);
        const date = new Date(Number(row.updatedAt) || 0);
        const group = date >= today ? '오늘' : date.getTime() >= yesterday ? '어제' : date.getTime() >= week ? '지난 7일' : '이전 대화';
        const heading = previousGroup === group ? '' : `<h3 class="thread-date">${group}</h3>`;
        previousGroup = group;
        const pad = (n) => String(n).padStart(2, '0');
        const time = row.draftTitle ? '작성 중' : !row.updatedAt ? '' : date.getTime() >= yesterday
          ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : `${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
        return `
          ${heading}
          <button type="button" class="thread-item ${active}" data-thread-id="${escAttr(row.threadId)}" title="${escAttr(`${title} · ${preview} · ${row.threadId}`)}" ${active ? 'aria-current="true"' : ''}>
            <span class="thread-item-title-row">
              <span class="thread-item-title">${esc(title)}</span>
              <span class="thread-item-time" title="${escAttr(formatTime(row.updatedAt))}">${esc(time)}</span>
            </span>
            <span class="thread-item-preview">${esc(preview)}</span>
          </button>
        `;
      })
      .join('');
  }

  return {
    workspaceChatScrollElement,
    markWorkspaceChatProgrammaticScroll,
    isWorkspaceChatProgrammaticScroll,
    rememberWorkspaceChatScroll,
    workspaceChatScrollTopBeforeRender,
    syncWorkspaceChatScrollAfterRender,
    restoreWorkspaceChatScrollAfterRender,
    shouldHonorAsyncWorkspaceForceScroll,
    filteredThreads,
    renderThreadList,
    restoreThreadScroll
  };
}

module.exports = { createConversationListView };
