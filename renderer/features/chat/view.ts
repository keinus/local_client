const { resolveChatSourcePolicy } = require('../../../src/chatRequestPolicy');
const {
  esc,
  escAttr,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact
} = require('../../shared/format');
const {
  setValue,
  setChecked,
  setNotice,
  afterConversationRender,
  scrollScrollableToBottom,
  scrollMaxTop,
  elementHasVerticalScroll,
  elementAllowsVerticalScroll,
  shouldKeepScrollAtBottom,
  restoreScrollablePosition
} = require('../../shared/dom');
const {
  CHAT_ATTACHMENT_ACCEPT,
  CHAT_ATTACHMENT_MAX_COUNT,
  chatAttachmentMetadata,
  chatAttachmentDuplicateKey,
  isChatImageFile,
  prepareChatImageAttachment,
  prepareChatTextAttachment
} = require('../../shared/attachments');

const CHAT_PROMPT_AUTOSIZE_CHAR_LIMIT = 8 * 1024;
const { createChatComposerState } = require('./composer-state');

function createChatView({
  state,
  composerState = createChatComposerState({ state }),
  modelService,
  history,
  rag,
  messagesView,
  sessionPresets,
  sessionPresetLabels,
  shellPorts,
  knowledgePorts,
  jobService
}) {
  const {
    fallbackModelId,
    availableModelRecords,
    findModelRecord
  } = modelService;
  const { latestThreadPreview, threadDisplayTitle, threadSearchText } = history;
  const { renderRagSearchDebugDetails } = rag;
  const { renderMessages } = messagesView;
  const {
    resizePromptElement,
    nextPaintFrame,
    conversationFindToolbarHtml
  } = shellPorts;
  const { wikiStatCount } = knowledgePorts;
  const { activeJobCount } = jobService;

  let workspaceConversationRenderFrame = 0;

  let workspaceConversationRenderOptions: any = null;
  let workspaceChatTab = 'conversation';
  let workspaceChatTabThreadId = '';
  let workspaceConversationScrollTop = 0;
  let workspaceThreadScrollRestoreId = '';
  let composerObserver = null;
  let composerResizeFrame = 0;
  let composerLayoutSignature = '';

  function mergeWorkspaceConversationRenderOptions(previous: any = {}, next: any = {}) {
    return {
      ...(previous || {}),
      ...(next || {}),
      forceScrollToBottom: Boolean(previous?.forceScrollToBottom || next?.forceScrollToBottom),
      forceScrollFromAnyPosition: Boolean(previous?.forceScrollFromAnyPosition || next?.forceScrollFromAnyPosition)
    };
  }

  function scheduleWorkspaceConversationRender(options: any = {}) {
    workspaceConversationRenderOptions = mergeWorkspaceConversationRenderOptions(workspaceConversationRenderOptions, options);
    if (workspaceConversationRenderFrame) return;
    workspaceConversationRenderFrame = window.requestAnimationFrame(() => {
      workspaceConversationRenderFrame = 0;
      const nextOptions = workspaceConversationRenderOptions || {};
      workspaceConversationRenderOptions = null;
      renderWorkspaceConversation(nextOptions);
    });
  }

  function flushWorkspaceConversationRender() {
    if (!workspaceConversationRenderFrame && !workspaceConversationRenderOptions) return;
    if (workspaceConversationRenderFrame) {
      window.cancelAnimationFrame(workspaceConversationRenderFrame);
      workspaceConversationRenderFrame = 0;
    }
    const nextOptions = workspaceConversationRenderOptions || {};
    workspaceConversationRenderOptions = null;
    renderWorkspaceConversation(nextOptions);
  }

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
    const threadView = composerState.getThreadView();
    if (prompt.dataset.threadId !== state.threadId) workspaceThreadScrollRestoreId = state.threadId;
    state.workspaceChatScrollTop = threadView.conversationScrollTop;
    state.workspaceChatPinnedToBottom = threadView.pinnedToBottom;
    prompt.dataset.threadId = state.threadId;
    if (prompt.value !== draft.text) prompt.value = draft.text;
    resizeWorkspacePrompt();
    prompt.setSelectionRange?.(draft.selectionStart, draft.selectionEnd, draft.selectionDirection);
    prompt.scrollTop = draft.inputScrollTop;
    if (focus) prompt.focus({ preventScroll: true });
    renderChatNotice();
  }

  function setComposerExpanded(expanded, { focus = true } = {}) {
    captureWorkspaceDraft();
    state.chatComposerExpanded = Boolean(expanded);
    state.chatAttachmentPanelOpen = false;
    syncWorkspaceChromeState();
    resizeWorkspacePrompt();
    const prompt = workspacePromptElement();
    if (prompt) {
      prompt.scrollTop = composerState.getDraft().inputScrollTop;
      if (focus) prompt.focus({ preventScroll: true });
    }
  }

  function setAttachmentPanelOpen(open, focus = false) {
    state.chatAttachmentPanelOpen = Boolean(open);
    renderChatAttachmentPreview();
    if (focus) {
      const target = open ? document.querySelector('#chatAttachmentPanel button') : document.querySelector('[data-chat-attachments-toggle]') || document.getElementById('attachChatImageBtn');
      target?.focus({ preventScroll: true });
    }
  }

  function isCompactWorkspaceViewport() {
    try {
      return Boolean(window.matchMedia && window.matchMedia('(max-width: 1080px)').matches);
    } catch {
      return false;
    }
  }

  function workspaceChatControlsExpanded() {
    return Boolean(state.workspaceChatControlsExpanded);
  }

  function workspaceContextSummary() {
    const modelMeta = findModelRecord(state.model);
    const modelLabel = String(modelMeta?.label || modelMeta?.id || state.model || 'Model').trim() || 'Model';
    const policy = resolveChatSourcePolicy({ ragEnabled: state.ragEnabled, attachmentCount: composerState.getDraft().attachments.length });
    const sourceLabel = policy.mode === 'attachments' ? '첨부 자료' : policy.ragEnabled ? '내 지식 사용' : '일반 대화';
    return `${modelLabel} · ${sourceLabel}`;
  }

  function isWorkspaceConversationDrawer() {
    return window.innerWidth <= 760;
  }

  function setWorkspaceChatTab(tab) {
    const nextTab = tab === 'sources' ? 'sources' : 'conversation';
    if (nextTab === workspaceChatTab) return;
    const messages = document.getElementById('chatMessages');
    if (workspaceChatTab === 'conversation' && nextTab !== workspaceChatTab) {
      workspaceConversationScrollTop = Number(messages?.scrollTop || 0);
      state.workspaceChatScrollRestoreToken += 1;
    }
    workspaceChatTab = nextTab;
    composerState.getThreadView().sourceTab = nextTab;
    syncWorkspaceChromeState();
    if (nextTab === 'conversation') {
      window.requestAnimationFrame(() => {
        if (messages) messages.scrollTop = workspaceConversationScrollTop;
      });
    }
  }

  function syncWorkspaceChromeState() {
    const drawerMode = isWorkspaceConversationDrawer();
    if (!drawerMode) state.workspaceConversationDrawerOpen = false;
    const drawerOpen = drawerMode && Boolean(state.workspaceConversationDrawerOpen);
    const railCollapsed = !drawerMode && Boolean(state.workspaceConversationRailCollapsed);
    const shell = document.querySelector('.workspace-shell');
    const rail = document.getElementById('workspaceConversationRail');
    const openRailButton = document.getElementById('openConversationRailBtn');
    const toggleRailButton = document.getElementById('toggleConversationRailBtn');
    const railScrim = document.getElementById('workspaceRailScrim');
    const contextPanel = document.getElementById('workspaceChatControlsPanel');
    const contextButton = document.getElementById('toggleWorkspaceChatControlsBtn');
    const contextSummary = document.getElementById('workspaceContextSummary');
    const composerMenu = document.getElementById('workspaceComposerMenu');
    const composerMenuButton = document.getElementById('toggleComposerMenuBtn');
    if (workspaceChatTabThreadId !== state.threadId) {
      workspaceChatTabThreadId = state.threadId;
      const saved = composerState.getThreadView();
      workspaceChatTab = saved.sourceTab;
      workspaceConversationScrollTop = saved.conversationScrollTop;
    }
    document.querySelectorAll('[data-workspace-chat-tab]').forEach((button) => {
      const selected = button.dataset.workspaceChatTab === workspaceChatTab;
      button.setAttribute('aria-pressed', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    const conversation = document.getElementById('workspaceConversationPanel');
    const sources = document.getElementById('workspaceSourcesPanel');
    const sourceDrawer = document.querySelector('.workspace-sources-drawer');
    const sourcesOpen = workspaceChatTab === 'sources';
    if (sources) sources.hidden = !sourcesOpen;
    if (sourceDrawer) sourceDrawer.hidden = !sourcesOpen;
    if (conversation) conversation.inert = Boolean(state.chatComposerExpanded);
    if (sourceDrawer) sourceDrawer.inert = Boolean(state.chatComposerExpanded);
    const expandButton = document.getElementById('expandChatComposerBtn');
    if (expandButton) {
      expandButton.textContent = state.chatComposerExpanded ? '접기' : '확대 작성';
      expandButton.setAttribute('aria-expanded', String(Boolean(state.chatComposerExpanded)));
    }

    if (shell) {
      const hasMessages = Boolean(state.messages?.length || state.pendingMessages?.length);
      shell.dataset.empty = String(!hasMessages);
      const tabsRow = document.querySelector('.workspace-chat-tabs-row');
      if (tabsRow) tabsRow.hidden = !hasMessages;
      shell.dataset.railOpen = String(drawerOpen);
      shell.dataset.railCollapsed = String(railCollapsed);
      shell.dataset.sourcesOpen = String(sourcesOpen);
      shell.dataset.contextOpen = String(workspaceChatControlsExpanded());
      shell.dataset.composerMenuOpen = String(Boolean(state.workspaceComposerMenuOpen));
      shell.dataset.composerExpanded = String(Boolean(state.chatComposerExpanded));
    }
    const railHidden = drawerMode ? !drawerOpen : railCollapsed;
    if (rail) {
      rail.setAttribute('aria-hidden', String(railHidden));
      rail.inert = railHidden;
    }
    const canvas = document.querySelector('.workspace-main-canvas');
    if (canvas) canvas.inert = drawerOpen;
    if (openRailButton) openRailButton.setAttribute('aria-expanded', String(drawerMode ? drawerOpen : !railCollapsed));
    if (toggleRailButton) toggleRailButton.setAttribute('aria-expanded', String(drawerMode ? drawerOpen : !railCollapsed));
    if (railScrim) railScrim.hidden = !drawerOpen;
    if (contextPanel) contextPanel.hidden = !workspaceChatControlsExpanded();
    if (contextButton) contextButton.setAttribute('aria-expanded', String(workspaceChatControlsExpanded()));
    if (contextSummary) contextSummary.textContent = workspaceContextSummary();
    if (composerMenu) composerMenu.hidden = !state.workspaceComposerMenuOpen;
    if (composerMenuButton) composerMenuButton.setAttribute('aria-expanded', String(Boolean(state.workspaceComposerMenuOpen)));
  }

  function setWorkspaceConversationRailOpen(open) {
    if (isWorkspaceConversationDrawer()) {
      state.workspaceConversationDrawerOpen = Boolean(open);
    } else {
      state.workspaceConversationRailCollapsed = !open;
    }
    syncWorkspaceChromeState();
    if (open) {
      setWorkspaceContextOpen(false);
      setWorkspaceComposerMenuOpen(false);
      window.requestAnimationFrame(() => document.getElementById('threadSearch')?.focus());
    } else {
      document.getElementById('openConversationRailBtn')?.focus({ preventScroll: true });
    }
  }

  function setWorkspaceContextOpen(open, focusTarget = '') {
    state.workspaceChatControlsExpanded = Boolean(open);
    syncWorkspaceChromeState();
    if (!open) return;
    if (!focusTarget) {
      window.requestAnimationFrame(() => document.getElementById('closeChatSettingsBtn')?.focus());
      return;
    }
    const target = document.querySelector(`[data-workspace-context-section="${focusTarget}"]`);
    const focusable = target?.querySelector('select, input, button, [tabindex]:not([tabindex="-1"])');
    window.requestAnimationFrame(() => focusable?.focus());
  }

  function setWorkspaceComposerMenuOpen(open) {
    state.workspaceComposerMenuOpen = Boolean(open);
    syncWorkspaceChromeState();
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
    if (!el || !el.clientHeight || state.view !== 'workspace' || workspaceChatTab !== 'conversation' || state.chatComposerExpanded || workspaceThreadScrollRestoreId === state.threadId) return;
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
    if (workspaceChatTab !== 'conversation') return workspaceConversationScrollTop;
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
    if (workspaceChatTab !== 'conversation') return;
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

  function syncWorkspaceRangePair(numberId, rangeId, options = {}) {
    const numberEl = document.getElementById(numberId);
    const rangeEl = document.getElementById(rangeId);
    if (!numberEl || !rangeEl) return null;

    const min = Number.isFinite(Number(options.min)) ? Number(options.min) : Number(rangeEl.min || 1) || 1;
    const max = Number.isFinite(Number(options.max)) ? Number(options.max) : Number(rangeEl.max || min) || min;
    const fallback = Number.isFinite(Number(options.fallback)) ? Number(options.fallback) : min;
    const stepped = Number(options.step || rangeEl.step || 1) || 1;
    const rawValue = Number(numberEl.value || rangeEl.value || fallback);
    const finiteValue = Number.isFinite(rawValue) ? rawValue : fallback;
    const clamped = Math.max(min, Math.min(max, Math.round(finiteValue / stepped) * stepped));

    numberEl.value = String(clamped);
    rangeEl.value = String(clamped);
    return clamped;
  }

  function renderWorkspaceTuningUi() {
    syncWorkspaceRangePair('sessionDocTopK', 'sessionDocTopKRange', { min: 1, max: 50, fallback: 20 });
  }

  function workspaceRagModeLabel() {
    return state.ragEnabled ? '내 지식 사용' : '일반 대화';
  }

  function workspaceRagTone() {
    return state.ragEnabled ? 'good' : 'warning';
  }

  function workspaceRetrievalLabel() {
    return state.ragEnabled ? `참고 자료 최대 ${formatNumber(state.docTopK)}개` : '지식 검색 안 함';
  }

  function currentChatStatusLabel() {
    if (state.cancelingChat) return '채팅 중단 요청 중';
    if (state.ragSearching) return '근거를 찾는 중';
    if (state.sending) return '답변을 작성하는 중';
    return '대기 중';
  }

  function chatStatusTone() {
    if (state.cancelingChat) return 'warning';
    if (state.ragSearching) return 'warning';
    if (state.sending) return 'good';
    return 'neutral';
  }

  function chatStatusDetail() {
    if (state.cancelingChat) return '현재 요청을 정리하고 연결을 해제하는 중입니다.';
    if (state.ragSearching) return 'Wiki와 허용된 MCP 근거를 찾고 있습니다.';
    if (state.sending) return state.stream ? '답변을 실시간으로 작성하고 있습니다.' : '모델이 최종 응답을 작성하는 중입니다.';
    return '질문을 입력하면 현재 세션 설정으로 바로 전송됩니다.';
  }

  function currentThreadRecord() {
    return state.threads.find((row) => row.threadId === state.threadId) || null;
  }

  function currentThreadTitle() {
    return threadDisplayTitle(currentThreadRecord() || {
      threadId: state.threadId || 'default',
      messages: state.messages || [],
      updatedAt: Date.now()
    });
  }

  function currentWorkspaceMode() {
    return 'chat';
  }

  function syncWorkspaceSidebarMode() {
    state.workspaceSidebarMode = 'threads';
    return state.workspaceSidebarMode;
  }

  function workspaceStatusPillHtml(label, value, tone = '') {
    return `
      <article class="workspace-status-pill ${tone}">
        <span class="workspace-status-pill-label">${esc(label)}</span>
        <strong class="workspace-status-pill-value">${esc(value)}</strong>
      </article>
    `;
  }

  function workspaceSignalCardHtml(title, value, detail, tone = '') {
    return `
      <article class="workspace-signal-card ${tone}">
        <span class="workspace-signal-label">${esc(title)}</span>
        <strong class="workspace-signal-value">${esc(value)}</strong>
        <span class="workspace-signal-detail">${esc(detail)}</span>
      </article>
    `;
  }

  function chatSuggestionCardHtml(title, copy, prompt) {
    return `
      <button type="button" class="chat-empty-action" data-prompt-suggestion="${escAttr(prompt)}">
        <span class="chat-empty-action-label">${esc(title)}</span>
        <span class="chat-empty-action-copy">${esc(copy)}</span>
      </button>
    `;
  }

  function renderStatusSummary() {
    const summary = state.status
      ? {
          ...state.status,
          chat: {
            status: currentChatStatusLabel(),
            thread_id: state.threadId,
            rag_enabled: Boolean(state.ragEnabled),
            agentic_enabled: Boolean(state.agenticEnabled),
            stream: state.stream,
            request_id: state.activeChatRequestId || undefined,
            rag_search_debug: state.ragSearchDebug || undefined
          }
        }
      : {
          chat: {
            status: currentChatStatusLabel(),
            thread_id: state.threadId,
            rag_enabled: Boolean(state.ragEnabled),
            agentic_enabled: Boolean(state.agenticEnabled),
            stream: state.stream,
            request_id: state.activeChatRequestId || undefined,
            rag_search_debug: state.ragSearchDebug || undefined
          }
        };
    const text = JSON.stringify(summary, null, 2);
    const modelMeta = findModelRecord(state.model);
    const modelLabel = String(modelMeta?.label || modelMeta?.id || state.model || 'Model').trim() || 'Model';
    const presetKey = currentSessionPresetKey();
    const presetLabel = sessionPresetLabels[presetKey] || '사용자 설정';
    const currentThread = currentThreadRecord();
    const messageCount = Array.isArray(currentThread?.messages) ? currentThread.messages.length : Array.isArray(state.messages) ? state.messages.length : 0;
    const upstream = state.status?.upstream || {};
    const upstreamReady = Boolean(String(upstream.appliedBaseUrl || '').trim());
    const upstreamUrl = String(upstream.appliedBaseUrl || 'AI 연결 설정을 확인하세요.');
    const wikiPageCount = wikiStatCount('byLayer', 'wiki');

    const activeJobs = activeJobCount();
    const chatStatus = currentChatStatusLabel();
    const chatTone = chatStatusTone();
    const statusPills = [
      workspaceStatusPillHtml('대화 상태', chatStatus, chatTone),
      workspaceStatusPillHtml('모델', modelLabel, ''),
      workspaceStatusPillHtml('프리셋', presetLabel, ''),
      workspaceStatusPillHtml('검색', workspaceRagModeLabel(), workspaceRagTone()),
      workspaceStatusPillHtml('스트리밍', state.stream ? '켜짐' : '꺼짐', state.stream ? 'good' : 'muted')
    ].join('');
    const signalCards = [
      workspaceSignalCardHtml('Upstream 연결', upstreamReady ? '연결됨' : '연결 대기', upstreamUrl, upstreamReady ? 'good' : 'warning'),
      workspaceSignalCardHtml('Wiki 문서', formatNumber(wikiPageCount), '검색과 답변에 사용하는 문서', ''),
      workspaceSignalCardHtml('현재 대화', currentThreadTitle(), formatNumber(messageCount) + '개 메시지', ''),
      workspaceSignalCardHtml('진행 중 작업', formatNumber(activeJobs), activeJobs ? '백그라운드 실행 중' : '대기 중인 작업 없음', activeJobs ? 'warning' : 'good')
    ].join('');

    const conversationThreadLabel = document.getElementById('conversationThreadLabel');
    if (conversationThreadLabel) {
      conversationThreadLabel.textContent = currentThreadTitle() + ' · ' + formatNumber(messageCount) + '개 메시지';
    }

    const workspaceStatus = document.getElementById('workspaceStatusSummary');
    if (workspaceStatus) {
      workspaceStatus.innerHTML = '\n' +
        '<div class="workspace-status-current ' + chatTone + '">' +
          '<div class="workspace-status-copy">' +
            '<span class="workspace-status-kicker">현재 상태</span>' +
            '<strong class="workspace-status-title">' + esc(chatStatus) + '</strong>' +
            '<p class="workspace-status-detail">' + esc(chatStatusDetail()) + '</p>' +
          '</div>' +
          '<span class="pill ' + (chatTone === 'neutral' ? 'subtle' : chatTone) + '">' + esc(upstreamReady ? '연결 정보 있음' : '연결 정보 없음') + '</span>' +
        '</div>' +
        '<div class="workspace-status-pill-row">' + statusPills + '</div>' +
        '<div class="workspace-signal-grid">' + signalCards + '</div>' +
        renderRagSearchDebugDetails() +
        '<details class="details-block workspace-status-details"><summary>원본 상태</summary><pre class="compact-pre workspace-raw-pre">' + esc(text) + '</pre></details>';
    }

    const workspaceStatusPill = document.getElementById('workspaceStatusCollapsedPill');
    if (workspaceStatusPill) {
      workspaceStatusPill.textContent = chatStatus;
      workspaceStatusPill.className = 'pill ' + (chatTone === 'neutral' ? 'subtle' : chatTone);
    }

    const opsStatusSummary = document.getElementById('opsStatusSummary');
    if (opsStatusSummary) {
      opsStatusSummary.textContent = text;
    }
  }

  function syncWorkspaceStatusPanel() {
    const panel = document.getElementById('workspaceStatusPanel');
    const body = document.getElementById('workspaceStatusBody');
    const button = document.getElementById('toggleWorkspaceStatusBtn');
    if (!panel || !body || !button) return;

    const expanded = Boolean(state.workspaceStatusExpanded);
    panel.classList.toggle('collapsed', !expanded);
    body.hidden = !expanded;
    button.textContent = expanded ? '접기' : '펼치기';
    button.setAttribute('aria-expanded', String(expanded));
  }

  function syncChatComposerState() {
    const promptEl = workspacePromptElement();
    const sendBtn = document.getElementById('sendChatBtn');
    const clearBtn = document.getElementById('clearChatPromptBtn');
    const copyBtn = document.getElementById('workspaceCopyResultBtn');
    const saveBtn = document.getElementById('workspaceSaveResultBtn');
    const cancelBtn = document.getElementById('workspaceCancelBtn');
    const metaEl = document.getElementById('workspaceComposerMeta');
    const composerLabel = document.getElementById('workspaceComposerLabel');

    renderChatAttachmentPreview();

    if (promptEl) {
      if (promptEl.dataset.composing !== 'true' && (promptEl.value !== composerState.getDraft().text || promptEl.dataset.threadId !== state.threadId)) restoreWorkspaceDraft();
      promptEl.disabled = false;
      promptEl.readOnly = false;
      promptEl.setAttribute('aria-busy', String(Boolean(state.sending)));
      promptEl.setAttribute('placeholder', state.sending
        ? '응답 생성 중입니다. 다음 메시지를 미리 입력할 수 있습니다. 전송은 응답 완료 후 가능합니다.'
        : state.messages?.length ? '이어서 질문하세요' : '무엇이든 물어보세요');
    }

    const attachmentPending = Number(state.chatAttachmentPendingCount || 0) > 0;

    if (clearBtn) {
      clearBtn.disabled = state.sending || attachmentPending;
    }

    if (sendBtn) {
      sendBtn.textContent = state.cancelingChat ? '중지 중...' : state.sending ? '중지' : attachmentPending ? '첨부 처리 중...' : '보내기';
      sendBtn.classList.toggle('send-icon', !state.sending && !attachmentPending);
      sendBtn.classList.toggle('danger', state.sending);
      sendBtn.disabled = state.cancelingChat || (!state.sending && attachmentPending);
    }
    if (copyBtn) {
      copyBtn.classList.add('hidden');
      copyBtn.disabled = true;
    }
    if (saveBtn) {
      saveBtn.classList.add('hidden');
      saveBtn.disabled = true;
    }
    if (cancelBtn) {
      cancelBtn.classList.add('hidden');
      cancelBtn.disabled = true;
      cancelBtn.classList.remove('danger');
    }
    if (metaEl) {
      metaEl.textContent = state.sending ? '다음 질문을 미리 작성할 수 있습니다.' : 'Enter 전송 · Shift+Enter 줄바꿈';
    }
    if (composerLabel) {
      composerLabel.textContent = '질문';
    }

    resizeWorkspacePrompt();
    renderChatNotice();
    renderStatusSummary();
  }

  function normalizeSessionTuningValue(raw, fallback, min = 1, max = 50) {
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min) return fallback;
    return Math.min(max, Math.floor(value));
  }

  function hasDuplicateChatAttachment(attachment) {
    const key = chatAttachmentDuplicateKey(attachment);
    return Boolean(key && composerState.getDraft().attachments.some((row) => chatAttachmentDuplicateKey(row) === key));
  }

  async function addChatAttachmentFiles(fileList) {
    if (state.sending || Number(state.chatAttachmentPendingCount || 0) > 0) return;
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const operation = composerState.beginAttachmentOperation();
    const room = CHAT_ATTACHMENT_MAX_COUNT - composerState.getDraft().attachments.length;
    if (!room) {
      composerState.finishAttachmentOperation(operation);
      showChatNotice('첨부는 최대 4개까지 가능합니다.', 'warning');
      return;
    }
    const errors = [];
    let added = 0;
    state.chatAttachmentPendingCount = 1;
    syncChatComposerState();
    try {
      for (const file of files.slice(0, room)) {
        try {
          let attachment;
          if (isChatImageFile(file)) {
            if (typeof window.appApi?.saveChatAttachment !== 'function') throw new Error('이미지 첨부 저장 기능을 사용할 수 없습니다.');
            const prepared = await prepareChatImageAttachment(file);
            if (!composerState.isAttachmentOperationCurrent(operation)) break;
            const saved = await window.appApi.saveChatAttachment(prepared);
            attachment = { ...chatAttachmentMetadata(saved), kind: 'image', dataUrl: prepared.dataUrl, thumbnailDataUrl: saved?.thumbnailDataUrl || prepared.thumbnailDataUrl };
          } else {
            const prepared = await prepareChatTextAttachment(file);
            attachment = { ...chatAttachmentMetadata(prepared), text: prepared.text };
          }
          attachment.clientId = operation.id + '-' + added + '-' + Math.random().toString(36).slice(2);
          if (composerState.addPreparedAttachment(operation.threadId, attachment, operation)) added += 1;
          syncChatComposerState();
          await nextPaintFrame();
        } catch (err) {
          errors.push(String(file.name || '파일') + ': ' + (err.message || '첨부에 실패했습니다.'));
        }
      }
      if (composerState.isAttachmentOperationCurrent(operation)) {
        const owner = { threadId: operation.threadId, operationId: operation.id };
        if (errors.length) showChatNotice(errors.join('\n'), 'danger', owner);
        else if (files.length > room) showChatNotice('최대 4개까지만 첨부했습니다.', 'warning', owner);
        else if (state.chatNoticesByThreadId?.[operation.threadId]?.operationId) showChatNotice('', 'neutral', owner);
        const live = document.getElementById('chatAttachmentAnnounce');
        if (live && added) live.textContent = '첨부 ' + added + '개를 추가했습니다.';
      }
    } finally {
      composerState.finishAttachmentOperation(operation);
      state.chatAttachmentPendingCount = 0;
      syncChatComposerState();
      renderWorkspaceSidebar();
    }
  }

  function removeChatAttachment(clientId) {
    const active = document.activeElement;
    const inAttachments = active?.closest?.('#chatAttachmentPreview, #chatAttachmentPanel');
    composerState.removeAttachment(state.threadId, clientId);
    if (!composerState.getDraft().attachments.length) state.chatAttachmentPanelOpen = false;
    syncChatComposerState();
    if (inAttachments && !active.isConnected) {
      const target = state.chatAttachmentPanelOpen ? document.querySelector('#chatAttachmentPanel [data-chat-attachment-remove]') : document.querySelector('#chatAttachmentPreview [data-chat-attachment-remove]');
      (target || document.getElementById('attachChatImageBtn'))?.focus({ preventScroll: true });
    }
    renderWorkspaceSidebar();
  }

  function syncAttachmentItems(host, attachments) {
    if (!host) return;
    const ids = new Set(attachments.map((row) => String(row.clientId || row.id)));
    host.querySelectorAll('.chat-attachment-chip').forEach((node) => {
      if (!ids.has(node.dataset.attachmentId)) node.remove();
    });
    for (const attachment of attachments) {
      const id = String(attachment.clientId || attachment.id);
      let node = Array.from(host.querySelectorAll('.chat-attachment-chip')).find((item) => item.dataset.attachmentId === id);
      if (node) continue;
      node = document.createElement('figure');
      node.className = 'chat-attachment-chip ' + (attachment.kind === 'text' ? 'text-attachment' : 'image-attachment');
      node.dataset.attachmentId = id;
      const label = attachment.name || '첨부 파일';
      const media = attachment.kind === 'text' ? '<span class="chat-attachment-icon" aria-hidden="true">TXT</span>' : '<img src="' + escAttr(attachment.thumbnailDataUrl || attachment.dataUrl || '') + '" alt="" />';
      node.innerHTML = media + '<figcaption><span class="chat-attachment-name" title="' + escAttr(label) + '">' + esc(label) + '</span><span class="chat-attachment-size">' + esc(formatBytesCompact(attachment.size)) + '</span></figcaption><button type="button" class="chat-attachment-remove" data-chat-attachment-remove="' + escAttr(id) + '" aria-label="' + escAttr(label + ' 첨부 제거') + '">×</button>';
      host.appendChild(node);
    }
  }

  function renderChatAttachmentPreview() {
    const host = document.getElementById('chatAttachmentPreview');
    const attachments = composerState.getDraft().attachments;
    const policy = resolveChatSourcePolicy({ ragEnabled: state.ragEnabled, attachmentCount: attachments.length });
    const sourceToggle = document.getElementById('sessionRagEnabled');
    const sourceLabel = document.getElementById('chatSourceModeLabel');
    const sourceHint = document.getElementById('chatSourceModeHint');
    if (sourceToggle) {
      sourceToggle.checked = policy.ragEnabled;
      sourceToggle.disabled = attachments.length > 0 || state.sending;
      sourceToggle.hidden = attachments.length > 0;
    }
    if (sourceLabel) sourceLabel.textContent = policy.mode === 'attachments' ? '사용 자료: 첨부 ' + attachments.length + '개' : '내 지식 사용';
    const hint = policy.mode === 'attachments' ? '이번 질문은 첨부 자료를 사용합니다. 지식 검색은 사용하지 않습니다.' : policy.ragEnabled ? '저장된 지식과 연결된 검색 도구에서 근거를 찾습니다.' : '지식 검색 없이 대화합니다. 이전 대화 내용은 함께 사용합니다.';
    if (sourceHint) sourceHint.textContent = hint;
    if (sourceLabel) sourceLabel.title = hint;
    const retrieval = document.getElementById('chatRetrievalSettings');
    if (retrieval) retrieval.disabled = !policy.ragEnabled;
    const attachBtn = document.getElementById('attachChatImageBtn');
    if (attachBtn) attachBtn.disabled = state.sending || Number(state.chatAttachmentPendingCount || 0) > 0 || attachments.length >= CHAT_ATTACHMENT_MAX_COUNT;
    if (!host) return;
    host.classList.toggle('hidden', !attachments.length);
    syncAttachmentItems(host, attachments);
    let toggle = host.querySelector('[data-chat-attachments-toggle]');
    if (attachments.length && !toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.dataset.chatAttachmentsToggle = '';
      toggle.className = 'chat-attachments-toggle';
      toggle.setAttribute('aria-controls', 'chatAttachmentPanel');
      host.appendChild(toggle);
    }
    if (toggle) {
      toggle.textContent = '첨부 ' + attachments.length + '개 보기';
      toggle.setAttribute('aria-expanded', String(Boolean(state.chatAttachmentPanelOpen)));
    }
    const panel = document.getElementById('chatAttachmentPanel');
    if (panel) {
      panel.hidden = !state.chatAttachmentPanelOpen || !attachments.length;
      syncAttachmentItems(panel, attachments);
    }
  }

  function currentSessionPresetKey() {
    return Object.entries(sessionPresets).find(([, preset]) => {
      return Number(preset.docTopK) === Number(state.docTopK);
    })?.[0] || '';
  }

  function filteredThreads() {
    const rows = composerState.threadRows(state.threads, state.threadId, state.messages);
    if (!rows.some((row) => row.threadId === state.threadId)) {
      rows.unshift({ threadId: state.threadId, messages: state.messages || [], updatedAt: Date.now() });
    }

    const query = state.threadQuery.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      return (threadSearchText(row) + ' ' + (row.draftTitle || '')).toLowerCase().includes(query);
    });
  }

  function renderSessionPresetButtons() {
    const activePreset = currentSessionPresetKey();
    document.querySelectorAll('[data-session-preset]').forEach((button) => {
      button.classList.toggle('active', button.dataset.sessionPreset === activePreset);
    });
    const select = document.getElementById('workspacePresetSelect');
    if (select) select.value = activePreset;
  }

  function renderModelSelect() {
    const select = document.getElementById('workspaceModelSelect');
    const notice = document.getElementById('workspaceModelNotice');
    const refreshBtn = document.getElementById('refreshModelListBtn');
    const contextButton = document.getElementById('toggleWorkspaceChatControlsBtn');
    const adminRecoveryBtn = document.getElementById('openChatAdminSettingsBtn');
    if (!select || !notice) return;

    const options = availableModelRecords();
    const nextModel =
      options.find((row) => row.id === state.model)?.id ||
      options.find((row) => row.id === state.configSnapshot?.saved?.upstream?.model)?.id ||
      options[0]?.id ||
      fallbackModelId();

    state.model = nextModel;
    select.innerHTML = options
      .map((row) => `<option value="${esc(row.id)}">${esc(row.label)}</option>`)
      .join('');
    select.value = nextModel;
    select.disabled = state.modelOptionsLoading;
    if (refreshBtn) refreshBtn.disabled = state.modelOptionsLoading;

    if (state.modelOptionsLoading) {
      setNotice('workspaceModelNotice', '모델 목록을 불러오는 중입니다.', 'neutral');
    } else if (state.modelOptionsError) {
      setNotice('workspaceModelNotice', `모델 목록 조회 실패: ${state.modelOptionsError}`, 'warning');
    } else if (state.modelOptionsSourceUrl) {
      setNotice('workspaceModelNotice', `${options.length}개 모델 연결됨 · ${state.modelOptionsSourceUrl}`, 'good');
    } else {
      setNotice('workspaceModelNotice', `${options.length}개 모델을 사용할 수 있습니다.`, 'neutral');
    }

    const hasModelError = Boolean(state.modelOptionsError);
    contextButton?.classList.toggle('warning', hasModelError);
    if (hasModelError) contextButton?.setAttribute('aria-describedby', 'workspaceModelNotice');
    else contextButton?.removeAttribute('aria-describedby');
    if (adminRecoveryBtn) adminRecoveryBtn.hidden = !hasModelError;
    const modelRecovery = document.getElementById('chatModelRecovery');
    if (modelRecovery) modelRecovery.hidden = !hasModelError;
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

    const allRows = composerState.threadRows(state.threads, state.threadId, state.messages);
    if (!allRows.some((row) => row.threadId === state.threadId)) {
      allRows.unshift({ threadId: state.threadId, messages: [], updatedAt: Date.now() });
    }
    const rows = filteredThreads();

    countPill.textContent = state.threadQuery.trim() ? `${rows.length}/${allRows.length}` : `${rows.length}개`;
    currentPill.textContent = currentThreadTitle();
    currentPill.title = state.threadId;

    if (!rows.length) {
      list.innerHTML = `<p class="empty-note">${state.threadQuery.trim() ? '검색 결과가 없습니다.' : '대화가 아직 없습니다.'}</p>`;
      return;
    }

    list.innerHTML = rows
      .map((row) => {
        const active = row.threadId === state.threadId ? 'active' : '';
        const title = row.messages?.length ? threadDisplayTitle(row) : row.draftTitle || threadDisplayTitle(row);
        const preview = row.draftTitle ? '작성 중 · ' + row.draftTitle : latestThreadPreview(row.messages);
        const time = formatTime(row.updatedAt);
        return `
          <button type="button" class="thread-item ${active}" data-thread-id="${escAttr(row.threadId)}" title="${escAttr(`${title} · ${preview} · ${row.threadId}`)}" ${active ? 'aria-current="true"' : ''}>
            <span class="thread-item-title-row">
              <span class="thread-item-title">${esc(title)}</span>
              <span class="thread-item-time">${esc(time || '-')}</span>
            </span>
            <span class="thread-item-preview">${esc(preview)}</span>
          </button>
        `;
      })
      .join('');
  }

  function renderWorkspaceSidebar() {
    syncWorkspaceSidebarMode();
    const workspaceViewActive = state.view === 'workspace';
    const navActions = document.querySelector('.nav-actions');
    const navThreadPanel = document.querySelector('.nav-thread-panel');
    const currentRow = document.querySelector('.nav-thread-current');
    const newButton = document.getElementById('newThreadBtn');
    const sectionLabel = document.getElementById('workspaceSidebarSectionLabel');
    const searchLabel = document.getElementById('workspaceSidebarSearchLabel');
    const currentLabel = document.getElementById('workspaceSidebarCurrentLabel');
    const searchInput = document.getElementById('threadSearch');

    if (navActions) navActions.classList.toggle('hidden', !workspaceViewActive);
    if (navThreadPanel) navThreadPanel.classList.toggle('hidden', !workspaceViewActive);
    if (!workspaceViewActive) return;
    if (currentRow) currentRow.classList.toggle('hidden', false);
    if (newButton) newButton.textContent = '+ 새 대화';
    if (sectionLabel) sectionLabel.textContent = 'Chat';
    if (searchLabel) searchLabel.textContent = '대화 검색';
    if (currentLabel) currentLabel.textContent = '현재 대화';
    if (searchInput) searchInput.placeholder = '대화 검색';
    renderThreadList();
  }

  function renderWorkspaceModeUi() {
    const chatControlsExpanded = workspaceChatControlsExpanded();
    const chatControls = document.getElementById('workspaceChatControls');
    const chatControlsPanel = document.getElementById('workspaceChatControlsPanel');
    const chatToggle = document.getElementById('toggleWorkspaceChatControlsBtn');
    const eyebrow = document.getElementById('workspaceConversationEyebrow');
    const title = document.getElementById('workspaceConversationTitle');
    const composerLabel = document.getElementById('workspaceComposerLabel');
    const shell = document.querySelector('.workspace-shell');
    const conversationPanel = document.querySelector('.conversation-panel');
    const composerShell = document.querySelector('.composer-shell');

    if (shell) shell.dataset.workspaceMode = 'chat';
    if (conversationPanel) conversationPanel.dataset.workspaceMode = 'chat';
    if (composerShell) composerShell.dataset.workspaceMode = 'chat';
    if (chatControls) {
      chatControls.classList.toggle('hidden', false);
      chatControls.hidden = false;
    }
    if (chatControlsPanel) {
      chatControlsPanel.hidden = !chatControlsExpanded;
    }
    if (chatToggle) {
      chatToggle.hidden = false;
      chatToggle.setAttribute('aria-expanded', String(chatControlsExpanded));
    }
    if (eyebrow) eyebrow.textContent = '대화';
    if (title) title.textContent = currentThreadTitle();
    if (composerLabel) composerLabel.textContent = '질문';
    renderChatAttachmentPreview();
    renderWorkspaceTuningUi();
    syncWorkspaceChromeState();
    resizeWorkspacePrompt();
  }

  function renderWorkspaceConversation(options = {}) {
    renderWorkspaceModeUi();
    renderMessages(options);
    syncChatControls();
  }

  function syncChatControls() {
    state.agenticEnabled = false;
    setValue('workspaceModelSelect', state.model);
    setChecked('sessionRagEnabled', state.ragEnabled);
    setChecked('sessionStream', state.stream);
    setValue('sessionDocTopK', state.docTopK);
    setValue('sessionDocTopKRange', state.docTopK);
    renderModelSelect();
    renderSessionPresetButtons();
    renderWorkspaceTuningUi();
    syncChatComposerState();
    syncWorkspaceChromeState();
  }

  function mountChatView() {
    const workspace = document.getElementById('view-workspace');
    if (!workspace) return;
    workspace.innerHTML = `
      <div class="workspace-shell workspace-focused-shell workspace-focus-canvas" data-rail-open="false" data-rail-collapsed="false" data-context-open="false" data-composer-menu-open="false">
        <aside id="workspaceConversationRail" class="workspace-conversation-rail nav-thread-panel" aria-labelledby="workspaceSidebarSectionLabel">
          <div class="workspace-rail-header">
            <div class="workspace-rail-title-row nav-thread-head">
              <h2 id="workspaceSidebarSectionLabel">Chat</h2>
              <span class="pill subtle" id="threadCountPill">0개</span>
            </div>
            <button id="toggleConversationRailBtn" class="ghost-btn workspace-rail-collapse-btn" type="button" aria-label="대화 목록 닫기" title="대화 목록 닫기" aria-expanded="true" aria-controls="workspaceConversationRail"><span class="chat-ui-icon chat-icon-columns" aria-hidden="true"></span></button>
          </div>
          <div class="nav-actions workspace-rail-actions">
            <button id="newThreadBtn" class="workspace-new-thread-btn" type="button">새 대화</button>
          </div>
          <label class="field compact-field nav-thread-search workspace-rail-search">
            <span id="workspaceSidebarSearchLabel">대화 검색</span>
            <input id="threadSearch" type="search" autocomplete="off" placeholder="대화 검색" />
          </label>
          <div class="nav-thread-current workspace-rail-current">
            <span class="nav-thread-current-label" id="workspaceSidebarCurrentLabel">현재 대화</span>
            <span class="pill subtle" id="currentThreadPill">default</span>
          </div>
          <nav id="threadList" class="thread-list nav-thread-list workspace-rail-list" aria-label="저장된 대화"></nav>
        </aside>

        <button id="workspaceRailScrim" class="workspace-rail-scrim" type="button" tabindex="-1" aria-label="대화 목록 닫기" hidden></button>

        <div class="workspace-main-canvas">
          <header class="conversation-stage-head">
            <button id="openConversationRailBtn" class="ghost-btn conversation-rail-open-btn" type="button" aria-label="대화 목록 열기" title="대화 목록 열기" aria-expanded="false" aria-controls="workspaceConversationRail"><span class="chat-ui-icon chat-icon-columns" aria-hidden="true"></span></button>
            <div class="conversation-title-block">
              <p id="workspaceConversationEyebrow" class="eyebrow">대화</p>
              <h2 id="workspaceConversationTitle">대화</h2>
              <p id="conversationThreadLabel" class="conversation-thread-label">기본 대화 · 0개 메시지</p>
            </div>
            <div class="conversation-head-actions">
              <div class="workspace-chat-tabs-row">
                <div class="workspace-chat-tabs" role="group" aria-label="출처 보기">
                  <button type="button" id="workspaceConversationTab" data-workspace-chat-tab="conversation" aria-pressed="true" aria-controls="workspaceSourcesPanel">대화</button>
                  <button type="button" id="workspaceSourcesTab" data-workspace-chat-tab="sources" aria-pressed="false" aria-controls="workspaceSourcesPanel" tabindex="-1">출처 <span id="workspaceSourcesCount">0</span></button>
                </div>
                ${conversationFindToolbarHtml('workspace')}
              </div>
              <button type="button" id="newConversationBtn" class="secondary workspace-header-new">+ 새 대화</button>
              <button type="button" class="workspace-context-trigger" id="toggleWorkspaceChatControlsBtn" aria-label="대화 설정" title="대화 설정" aria-expanded="false" aria-controls="workspaceChatControlsPanel">
                <span class="chat-ui-icon chat-icon-settings" aria-hidden="true"></span><span>대화 설정</span>
                <span id="workspaceContextSummary" class="sr-only"></span>
              </button>
            </div>
          </header>

          <section id="workspaceChatControlsPanel" class="workspace-context-panel" aria-labelledby="chatSettingsTitle" hidden>
            <div class="chat-settings-heading"><h3 id="chatSettingsTitle">대화 설정</h3><button type="button" id="closeChatSettingsBtn" class="ghost-btn">닫기</button></div>
            <p id="workspaceContextOwnership" class="workspace-context-ownership">다음 질문부터 적용됩니다. 새 대화에서도 이 설정을 이어서 사용합니다.</p>
            <div id="workspaceChatControls" class="workspace-mode-panel workspace-context-grid">
              <section class="workspace-context-section" data-workspace-context-section="sources">
                <h4>답변에 사용할 자료</h4>
                <p class="workspace-runtime-help">입력창의 ‘내 지식 사용’으로 검색을 켜거나 끕니다. 파일을 첨부하면 해당 질문은 첨부 자료를 사용합니다.</p>
              </section>
              <details class="chat-advanced-settings" data-workspace-context-section="advanced">
                <summary>고급 설정 <span>검색 범위 · 응답 방식</span></summary>
                <fieldset id="chatRetrievalSettings" class="workspace-context-section" data-workspace-context-section="mode">
                  <legend>검색 범위</legend>
                  <label class="field compact-field"><span>참고할 자료 수</span>
                    <select id="workspacePresetSelect" aria-label="검색 범위">
                      <option value="" disabled>직접 지정</option>
                      ${Object.keys(sessionPresets).map((key) => `<option value="${escAttr(key)}">${esc(sessionPresetLabels[key] || key)}</option>`).join('')}
                    </select>
                  </label>
                  <p class="workspace-runtime-help">검색에서 참고할 최대 자료 수입니다. 답변 길이나 모델의 사고 수준을 바꾸지 않습니다.</p>
                  <label class="field compact-field workspace-range-field"><span>직접 지정</span>
                    <div class="workspace-range-control">
                      <input id="sessionDocTopK" type="number" min="1" max="50" aria-label="참고 자료 수" />
                      <input id="sessionDocTopKRange" type="range" min="1" max="50" step="1" aria-label="참고 자료 수 조절" />
                    </div>
                  </label>
                </fieldset>
                <section class="workspace-context-section" data-workspace-context-section="model">
                  <label class="field checkbox-field compact-field workspace-runtime-toggle-field"><span>답변을 실시간으로 표시</span><input id="sessionStream" type="checkbox" /></label>
                  <div class="workspace-model-maintenance">
                    <div class="workspace-model-maintenance-actions">
                      <button type="button" class="secondary slim-btn" id="refreshModelListBtn">모델 목록 새로고침</button>
                    </div>
                    <span id="workspaceModelNotice" class="notice neutral workspace-session-notice"></span>
                  </div>
                </section>
              </details>
              <section class="workspace-context-section chat-settings-utilities">
                <button type="button" class="secondary slim-btn" id="clearChatPromptBtn">입력과 첨부 비우기</button>
                <p class="workspace-runtime-help">완료된 답변에서 복사하거나 지식으로 저장할 수 있습니다.</p>
              </section>
            </div>
          </section>

          <section class="conversation-panel chat-stage-panel workspace-chat-layout" aria-labelledby="workspaceConversationTitle">
            <div id="workspaceConversationPanel" class="chat-scroll-wrap workspace-message-stage" role="region" aria-label="대화">
              <div id="chatMessages" class="messages chat-messages" role="log" aria-label="대화 메시지" aria-live="polite"></div>
            </div>
            <aside class="workspace-sources-drawer" aria-labelledby="workspaceSourcesHeading" hidden>
              <header><h3 id="workspaceSourcesHeading">출처</h3><button type="button" class="secondary slim-btn" data-workspace-close-sources>닫기</button></header>
              <div id="workspaceSourcesPanel" class="workspace-sources-panel" tabindex="0" hidden></div>
            </aside>

            <div class="chat-composer-area">
              <div id="chatModelRecovery" class="chat-model-recovery" role="status" hidden><span>모델 목록을 불러오지 못했습니다.</span><button type="button" id="openChatAdminSettingsBtn" class="secondary slim-btn">연결 설정 확인</button></div>
              <div class="composer-shell" data-workspace-mode="chat">
                <div class="composer-field">
                  <label for="chatPrompt" id="workspaceComposerLabel" class="composer-label">질문</label>
                  <div id="chatAttachmentPreview" class="chat-attachment-preview hidden"></div><div id="chatAttachmentPanel" class="chat-attachment-panel" aria-label="첨부 파일 전체" hidden><button type="button" data-chat-attachments-toggle>닫기</button></div><span id="chatAttachmentAnnounce" class="chat-sr-only" aria-live="polite"></span>
                  <pa-prompt-editor id="chatPrompt" tabindex="0" aria-label="질문" placeholder="무엇이든 물어보세요" aria-description="Enter로 전송, Shift+Enter로 줄바꿈"></pa-prompt-editor>
                </div>
                <div id="chatSystemMessage" class="notice neutral" role="status" aria-live="polite" hidden></div>
                <div class="composer-footer">
                  <div class="workspace-composer-actions">
                    <button type="button" id="attachChatImageBtn" class="composer-action-btn" aria-label="파일 첨부" title="이미지·텍스트·코드 파일 첨부"><span class="chat-ui-icon chat-icon-add" aria-hidden="true"></span></button>
                    <input id="chatFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
                    <label class="chat-knowledge-toggle">
                      <input id="sessionRagEnabled" type="checkbox" role="switch" aria-describedby="chatSourceModeHint" />
                      <span id="chatSourceModeLabel">내 지식 사용</span>
                    </label>
                  </div>
                  <select id="workspaceModelSelect" class="workspace-composer-select workspace-composer-model" aria-label="대화 모델"></select>
                  <button type="button" id="expandChatComposerBtn" class="composer-action-btn" aria-expanded="false" aria-controls="chatPrompt">확대 작성</button><button type="button" id="sendChatBtn" class="composer-send-btn">보내기</button>
                </div>
              </div>
              <div class="chat-composer-guidance"><span id="chatSourceModeHint"></span><span id="workspaceComposerMeta" class="composer-tip"></span></div>
            </div>
          </section>
        </div>
      </div>
    `;
    syncWorkspaceStatusPanel();
    syncWorkspaceChromeState();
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
    mount: mountChatView,
    mergeWorkspaceConversationRenderOptions,
    scheduleWorkspaceConversationRender,
    flushWorkspaceConversationRender,
    showChatNotice,
    workspacePromptElement,
    setActiveWorkspacePromptValue,
    captureWorkspaceDraft,
    restoreWorkspaceDraft,
    setComposerExpanded,
    setAttachmentPanelOpen,
    isCompactWorkspaceViewport,
    workspaceChatControlsExpanded,
    workspaceContextSummary,
    isWorkspaceConversationDrawer,
    syncWorkspaceChromeState,
    setWorkspaceConversationRailOpen,
    setWorkspaceChatTab,
    setWorkspaceContextOpen,
    setWorkspaceComposerMenuOpen,
    workspacePromptMaxHeight,
    resizeWorkspacePrompt,
    workspaceChatScrollElement,
    markWorkspaceChatProgrammaticScroll,
    isWorkspaceChatProgrammaticScroll,
    rememberWorkspaceChatScroll,
    workspaceChatScrollTopBeforeRender,
    syncWorkspaceChatScrollAfterRender,
    restoreWorkspaceChatScrollAfterRender,
    afterConversationRender,
    shouldHonorAsyncWorkspaceForceScroll,
    syncWorkspaceRangePair,
    renderWorkspaceTuningUi,
    workspaceRagModeLabel,
    workspaceRagTone,
    workspaceRetrievalLabel,
    currentChatStatusLabel,
    chatStatusTone,
    chatStatusDetail,
    currentThreadRecord,
    currentThreadTitle,
    currentWorkspaceMode,
    syncWorkspaceSidebarMode,
    workspaceStatusPillHtml,
    workspaceSignalCardHtml,
    chatSuggestionCardHtml,
    renderStatusSummary,
    syncWorkspaceStatusPanel,
    syncChatComposerState,
    normalizeSessionTuningValue,
    hasDuplicateChatAttachment,
    addChatAttachmentFiles,
    removeChatAttachment,
    renderChatAttachmentPreview,
    currentSessionPresetKey,
    filteredThreads,
    renderSessionPresetButtons,
    renderModelSelect,
    renderThreadList,
    renderWorkspaceSidebar,
    renderWorkspaceModeUi,
    renderWorkspaceConversation,
    syncChatControls
  };
}

module.exports = { createChatView };
