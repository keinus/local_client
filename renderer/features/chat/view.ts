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

function createChatView({
  state,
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

  function showChatNotice(text, tone = 'neutral') {
    setNotice('chatSystemMessage', text, tone);
  }

  function workspacePromptElement() {
    return document.getElementById('chatPrompt');
  }

  function setActiveWorkspacePromptValue(value) {
    state.chatDraft = String(value || '');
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
    const policy = resolveChatSourcePolicy({ ragEnabled: state.ragEnabled, attachmentCount: state.chatAttachments?.length || 0 });
    const sourceLabel = policy.mode === 'attachments' ? '첨부 자료' : policy.ragEnabled ? '내 지식 사용' : '일반 대화';
    return `${modelLabel} · ${sourceLabel}`;
  }

  function isWorkspaceConversationDrawer() {
    // History is an overlay at every size; opening it must not shrink the answer.
    return true;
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
    syncWorkspaceChromeState();
    if (nextTab === 'conversation') {
      window.requestAnimationFrame(() => {
        if (messages) messages.scrollTop = workspaceConversationScrollTop;
      });
    }
  }

  function syncWorkspaceChromeState() {
    const drawerMode = isWorkspaceConversationDrawer();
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
      workspaceChatTab = 'conversation';
      workspaceConversationScrollTop = 0;
    }
    document.querySelectorAll('[data-workspace-chat-tab]').forEach((button) => {
      const selected = button.dataset.workspaceChatTab === workspaceChatTab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    const conversation = document.getElementById('workspaceConversationPanel');
    const sources = document.getElementById('workspaceSourcesPanel');
    if (conversation) conversation.hidden = workspaceChatTab !== 'conversation';
    if (sources) sources.hidden = workspaceChatTab !== 'sources';

    if (shell) {
      const hasMessages = Boolean(state.messages?.length || state.pendingMessages?.length);
      shell.dataset.empty = String(!hasMessages);
      const tabsRow = document.querySelector('.workspace-chat-tabs-row');
      if (tabsRow) tabsRow.hidden = !hasMessages;
      shell.dataset.railOpen = String(drawerOpen);
      shell.dataset.railCollapsed = String(railCollapsed);
      shell.dataset.contextOpen = String(workspaceChatControlsExpanded());
      shell.dataset.composerMenuOpen = String(Boolean(state.workspaceComposerMenuOpen));
    }
    const railHidden = drawerMode ? !drawerOpen : railCollapsed;
    if (rail) {
      rail.setAttribute('aria-hidden', String(railHidden));
      rail.inert = railHidden;
    }
    const canvas = document.querySelector('.workspace-main-canvas');
    if (canvas) canvas.inert = drawerOpen;
    if (openRailButton) openRailButton.setAttribute('aria-expanded', String(drawerMode ? drawerOpen : !railCollapsed));
    if (toggleRailButton) toggleRailButton.setAttribute('aria-expanded', String(!railCollapsed));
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
    const viewportLimit = Math.round((Number(window.innerHeight || 0) || 0) * 0.3);
    return Math.max(160, Math.min(240, viewportLimit || 240));
  }

  function resizeWorkspacePrompt() {
    const prompt = workspacePromptElement();
    const maxHeight = workspacePromptMaxHeight();
    if (!prompt) return;
    prompt.style.setProperty('--workspace-prompt-max-height', `${maxHeight}px`);
    const promptLength = typeof prompt.textLength === 'number'
      ? prompt.textLength
      : String(prompt.value || '').length;
    if (promptLength >= CHAT_PROMPT_AUTOSIZE_CHAR_LIMIT) {
      prompt.style.height = `${maxHeight}px`;
      prompt.style.overflowY = 'auto';
      return;
    }
    prompt.style.height = 'auto';
    const scrollHeight = Number(prompt.scrollHeight || 0);
    const nextHeight = Math.max(42, Math.min(scrollHeight, maxHeight));
    prompt.style.height = `${nextHeight}px`;
    prompt.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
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
    if (!el) return;
    if (!isWorkspaceChatProgrammaticScroll(el)) {
      state.workspaceChatScrollRestoreToken += 1;
      state.workspaceChatUserScrollToken += 1;
    }
    state.workspaceChatScrollTop = Number(el.scrollTop || 0);
    state.workspaceChatPinnedToBottom = shouldKeepScrollAtBottom(el, 24);
  }

  function workspaceChatScrollTopBeforeRender(el) {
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
  }

  function restoreWorkspaceChatScrollAfterRender(el, options = {}) {
    if (workspaceChatTab !== 'conversation') return;
    if (!el) return;
    const forceScrollToBottom = Boolean(options.forceScrollToBottom);
    const shouldStickToBottom = Boolean(options.shouldStickToBottom);
    const previousScrollTop = Number(options.previousScrollTop || 0);
    const scheduledScrollTop = Number(el.scrollTop || 0);
    const scheduledUserScrollToken = state.workspaceChatUserScrollToken;
    const frameCount = Math.max(1, Math.min(12, Number(options.scrollFrameCount || 2)));
    const restoreToken = state.workspaceChatScrollRestoreToken + 1;
    state.workspaceChatScrollRestoreToken = restoreToken;
    afterConversationRender(() => {
      if (state.workspaceChatScrollRestoreToken !== restoreToken) return;
      const targetEl = workspaceChatScrollElement(document.getElementById('chatMessages')) || el;
      if (forceScrollToBottom || shouldStickToBottom) {
        const userMovedAfterSchedule =
          state.workspaceChatUserScrollToken !== scheduledUserScrollToken ||
          (
            Math.abs(Number(targetEl.scrollTop || 0) - scheduledScrollTop) > 6 &&
            !shouldKeepScrollAtBottom(targetEl, 24)
          );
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
    const providerHost = state.status ? state.status.providerHost + ':' + state.status.providerPort : '연결 대기 중';
    const wikiPageCount = wikiStatCount('byLayer', 'wiki');
    const rawSourceCount = wikiStatCount('byLayer', 'raw');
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
      workspaceSignalCardHtml('Upstream 연결', upstreamReady ? '연결됨' : '연결 대기', providerHost, upstreamReady ? 'good' : 'warning'),
      workspaceSignalCardHtml('Wiki 문서', formatNumber(wikiPageCount), '원본 ' + formatNumber(rawSourceCount) + '개', ''),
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
      if (promptEl.value !== state.chatDraft) promptEl.value = state.chatDraft;
      promptEl.disabled = false;
      promptEl.readOnly = false;
      promptEl.setAttribute('aria-busy', String(Boolean(state.sending)));
      promptEl.placeholder = state.sending
        ? '응답 생성 중입니다. 다음 메시지를 미리 입력할 수 있습니다. 전송은 응답 완료 후 가능합니다.'
        : state.messages?.length ? '이어서 질문하세요' : '질문을 입력하세요';
    }

    const attachmentPending = Number(state.chatAttachmentPendingCount || 0) > 0;

    if (clearBtn) {
      clearBtn.disabled = state.sending || attachmentPending;
    }

    if (sendBtn) {
      sendBtn.textContent = state.cancelingChat ? '중지 중...' : state.sending ? '중지' : attachmentPending ? '첨부 처리 중...' : '보내기';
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
    renderStatusSummary();
  }

  function normalizeSessionTuningValue(raw, fallback, min = 1, max = 50) {
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min) return fallback;
    return Math.min(max, Math.floor(value));
  }

  function hasDuplicateChatAttachment(attachment) {
    const key = chatAttachmentDuplicateKey(attachment);
    if (!key) return false;
    return (Array.isArray(state.chatAttachments) ? state.chatAttachments : [])
      .some((row) => chatAttachmentDuplicateKey(row) === key);
  }

  async function addChatAttachmentFiles(fileList) {
    if (state.sending) return;
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const current = Array.isArray(state.chatAttachments) ? state.chatAttachments : [];
    const room = Math.max(0, CHAT_ATTACHMENT_MAX_COUNT - current.length);
    if (!room) {
      showChatNotice(`첨부는 최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지 가능합니다.`, 'warning');
      return;
    }
    let added = 0;
    state.chatAttachmentPendingCount = Math.max(0, Number(state.chatAttachmentPendingCount || 0)) + 1;
    syncChatComposerState();
    try {
      for (const file of files.slice(0, room)) {
        try {
          if ((Array.isArray(state.chatAttachments) ? state.chatAttachments : []).length >= CHAT_ATTACHMENT_MAX_COUNT) break;
          if (isChatImageFile(file)) {
            if (typeof window.appApi?.saveChatAttachment !== 'function') {
              throw new Error('이미지 첨부 저장 기능을 사용할 수 없습니다.');
            }
            const prepared = await prepareChatImageAttachment(file);
            const saved = await window.appApi.saveChatAttachment(prepared);
            const nextAttachment = {
              ...chatAttachmentMetadata(saved),
              kind: 'image',
              dataUrl: prepared.dataUrl,
              thumbnailDataUrl: saved?.thumbnailDataUrl || prepared.thumbnailDataUrl,
              clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
            };
            if (hasDuplicateChatAttachment(nextAttachment)) continue;
            if (state.chatAttachments.length >= CHAT_ATTACHMENT_MAX_COUNT) break;
            state.chatAttachments.push(nextAttachment);
          } else {
            const prepared = await prepareChatTextAttachment(file);
            if (state.chatAttachments.length >= CHAT_ATTACHMENT_MAX_COUNT) break;
            state.chatAttachments.push({
              ...chatAttachmentMetadata(prepared),
              text: prepared.text,
              clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
            });
          }
          added += 1;
          renderChatAttachmentPreview();
          syncChatComposerState();
          await nextPaintFrame();
        } catch (err) {
          showChatNotice(err.message || '첨부에 실패했습니다.', 'danger');
        }
      }
    } finally {
      state.chatAttachmentPendingCount = Math.max(0, Number(state.chatAttachmentPendingCount || 0) - 1);
      syncChatComposerState();
    }
    if (files.length > room) {
      showChatNotice(`최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지만 첨부했습니다.`, 'warning');
    } else if (added) {
      showChatNotice(`첨부 ${added}개를 추가했습니다.`, 'neutral');
    }
  }

  function removeChatAttachment(clientId) {
    const id = String(clientId || '').trim();
    state.chatAttachments = (Array.isArray(state.chatAttachments) ? state.chatAttachments : [])
      .filter((row) => String(row?.clientId || row?.id || '') !== id);
    renderChatAttachmentPreview();
    syncChatComposerState();
  }

  function renderChatAttachmentPreview() {
    const host = document.getElementById('chatAttachmentPreview');
    const attachBtn = document.getElementById('attachChatImageBtn');
    const attachments = Array.isArray(state.chatAttachments) ? state.chatAttachments : [];
    const policy = resolveChatSourcePolicy({ ragEnabled: state.ragEnabled, attachmentCount: attachments.length });
    const sourceToggle = document.getElementById('sessionRagEnabled');
    const sourceLabel = document.getElementById('chatSourceModeLabel');
    const sourceHint = document.getElementById('chatSourceModeHint');
    if (sourceToggle) {
      sourceToggle.checked = policy.ragEnabled;
      sourceToggle.disabled = attachments.length > 0 || state.sending;
    }
    if (sourceLabel) sourceLabel.textContent = policy.mode === 'attachments' ? '첨부 자료로 답변' : '내 지식 사용';
    if (sourceHint) sourceHint.textContent = policy.mode === 'attachments'
      ? '이번 질문은 첨부 자료를 사용합니다. 지식 검색은 사용하지 않습니다.'
      : policy.ragEnabled ? '저장된 지식과 연결된 검색 도구에서 근거를 찾습니다.'
        : '지식 검색 없이 대화합니다. 이전 대화 내용은 함께 사용합니다.';
    const retrieval = document.getElementById('chatRetrievalSettings');
    if (retrieval) retrieval.disabled = !policy.ragEnabled;
    if (attachBtn) {
      attachBtn.disabled = state.sending || Number(state.chatAttachmentPendingCount || 0) > 0 || attachments.length >= CHAT_ATTACHMENT_MAX_COUNT;
      attachBtn.classList.toggle('hidden', false);
    }
    if (!host) return;
    host.classList.toggle('hidden', !attachments.length);
    if (!attachments.length) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = attachments.map((attachment, index) => {
      const kind = String(attachment?.kind || '') === 'text' ? 'text' : 'image';
      const label = attachment.name || (kind === 'text' ? `Text ${index + 1}` : `Image ${index + 1}`);
      const src = attachment.thumbnailDataUrl || attachment.dataUrl || '';
      const removeId = attachment.clientId || attachment.id || '';
      const size = kind === 'text'
        ? `${formatBytesCompact(attachment.size)} · ${formatCharsCompact(attachment.textLength)}`
        : attachment.width && attachment.height ? `${attachment.width}x${attachment.height}` : '';
      const media = kind === 'text'
        ? '<span class="chat-attachment-icon" aria-hidden="true">TXT</span>'
        : `<img src="${escAttr(src)}" alt="${escAttr(label)}" />`;
      return `
        <figure class="chat-attachment-chip ${kind === 'text' ? 'text-attachment' : ''}">
          ${media}
          <figcaption>
            <span class="chat-attachment-name" title="${escAttr(label)}">${esc(label)}</span>
            <span class="chat-attachment-size">${esc(size || attachment.mime || kind)}</span>
          </figcaption>
          <button type="button" class="chat-attachment-remove" data-chat-attachment-remove="${escAttr(removeId)}" aria-label="${escAttr(label)} 첨부 제거">×</button>
        </figure>
      `;
    }).join('');
  }

  function currentSessionPresetKey() {
    return Object.entries(sessionPresets).find(([, preset]) => {
      return Number(preset.docTopK) === Number(state.docTopK);
    })?.[0] || '';
  }

  function filteredThreads() {
    const rows = [...state.threads];
    if (!rows.some((row) => row.threadId === state.threadId)) {
      rows.unshift({ threadId: state.threadId, messages: state.messages || [], updatedAt: Date.now() });
    }

    const query = state.threadQuery.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      return threadSearchText(row).includes(query);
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

    const allRows = [...state.threads];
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
        const title = threadDisplayTitle(row);
        const preview = latestThreadPreview(row.messages);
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
    if (sectionLabel) sectionLabel.textContent = '대화';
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
              <h2 id="workspaceSidebarSectionLabel">대화</h2>
              <span class="pill subtle" id="threadCountPill">0개</span>
            </div>
            <button id="toggleConversationRailBtn" class="ghost-btn workspace-rail-collapse-btn" type="button" aria-expanded="true" aria-controls="workspaceConversationRail">닫기</button>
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
            <button id="openConversationRailBtn" class="ghost-btn conversation-rail-open-btn" type="button" aria-expanded="false" aria-controls="workspaceConversationRail"><span class="chat-ui-icon chat-icon-list" aria-hidden="true"></span>대화 목록</button>
            <div class="conversation-title-block">
              <p id="workspaceConversationEyebrow" class="eyebrow">대화</p>
              <h2 id="workspaceConversationTitle">대화</h2>
              <p id="conversationThreadLabel" class="conversation-thread-label">기본 대화 · 0개 메시지</p>
            </div>
            <div class="conversation-head-actions">
              <button type="button" id="newConversationBtn" class="secondary workspace-header-new">+ 새 대화</button>
              <button type="button" class="workspace-context-trigger" id="toggleWorkspaceChatControlsBtn" aria-label="대화 설정" title="대화 설정" aria-expanded="false" aria-controls="workspaceChatControlsPanel">
                <span class="chat-ui-icon chat-icon-settings" aria-hidden="true"></span><span>대화 설정</span>
                <span id="workspaceContextSummary" class="sr-only"></span>
              </button>
            </div>
          </header>

          <div class="workspace-chat-tabs-row">
            <div class="workspace-chat-tabs" role="tablist" aria-label="대화 보기">
              <button type="button" id="workspaceConversationTab" role="tab" data-workspace-chat-tab="conversation" aria-selected="true" aria-controls="workspaceConversationPanel">대화</button>
              <button type="button" id="workspaceSourcesTab" role="tab" data-workspace-chat-tab="sources" aria-selected="false" aria-controls="workspaceSourcesPanel" tabindex="-1">출처 <span id="workspaceSourcesCount">0</span></button>
            </div>
            ${conversationFindToolbarHtml('workspace')}
          </div>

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
            <div id="workspaceConversationPanel" class="chat-scroll-wrap workspace-message-stage" role="tabpanel" aria-labelledby="workspaceConversationTab">
              <div id="chatMessages" class="messages chat-messages" role="log" aria-label="대화 메시지" aria-live="polite"></div>
            </div>
            <section id="workspaceSourcesPanel" class="workspace-sources-panel" role="tabpanel" aria-labelledby="workspaceSourcesTab" tabindex="0" hidden></section>

            <div class="chat-composer-area">
              <div id="chatModelRecovery" class="chat-model-recovery" role="status" hidden><span>모델 목록을 불러오지 못했습니다.</span><button type="button" id="openChatAdminSettingsBtn" class="secondary slim-btn">연결 설정 확인</button></div>
              <div class="composer-shell" data-workspace-mode="chat">
                <label class="composer-field">
                  <span id="workspaceComposerLabel" class="composer-label">질문</span>
                  <div id="chatAttachmentPreview" class="chat-attachment-preview hidden"></div>
                  <textarea id="chatPrompt" rows="1" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" placeholder="질문을 입력하세요" aria-description="Enter로 전송, Shift+Enter로 줄바꿈"></textarea>
                </label>
                <span id="chatSystemMessage" class="notice neutral" role="status" aria-live="polite"></span>
                <div class="composer-footer">
                  <div class="workspace-composer-actions">
                    <button type="button" id="attachChatImageBtn" class="composer-action-btn" aria-label="파일 첨부" title="이미지·텍스트·코드 파일 첨부"><span class="chat-ui-icon chat-icon-attach" aria-hidden="true"></span><span>첨부</span></button>
                    <input id="chatFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
                    <label class="chat-knowledge-toggle">
                      <input id="sessionRagEnabled" type="checkbox" role="switch" aria-describedby="chatSourceModeHint" />
                      <span id="chatSourceModeLabel">내 지식 사용</span>
                    </label>
                  </div>
                  <select id="workspaceModelSelect" class="workspace-composer-select workspace-composer-model" aria-label="대화 모델"></select>
                  <button type="button" id="sendChatBtn" class="composer-send-btn">보내기</button>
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
  }

  return {
    mount: mountChatView,
    mergeWorkspaceConversationRenderOptions,
    scheduleWorkspaceConversationRender,
    flushWorkspaceConversationRender,
    showChatNotice,
    workspacePromptElement,
    setActiveWorkspacePromptValue,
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
