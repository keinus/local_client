const { resolveChatSourcePolicy } = require('../../../src/chatRequestPolicy');
const {
  BYTES_PER_MB,
  CHAT_IMAGE_DEFAULT_PROMPT,
  CHAT_TEXT_DEFAULT_PROMPT,
  chatAttachmentMetadataList
} = require('../../shared/attachments');
const { saveStoredActiveThreadId } = require('../../shared/storage');
const { appendReadableTextChunk } = require('../../shared/conversation-text');
const { createChatComposerState } = require('./composer-state');
const { setInfo, focusElementWithoutScroll } = require('../../shared/dom');

function createChatController({
  state,
  composerState = createChatComposerState({ state }),
  getAppApi,
  modelService,
  history,
  rag,
  view,
  adminPorts,
  agenticPorts,
  shellPorts
}) {
  const chatHistory = history;
  const { fallbackModelId } = modelService;
  const {
    answerPolicyMessage,
    setPromptResources,
    currentThreadPayloadMessages,
    buildChatAttempts,
    isPayloadTooLargeResponse,
    parseContextCapacityError,
    getThreadGroups,
    mergeHistoryMessages,
    resolveActiveThreadId,
    visiblePendingMessages,
    hasMatchingHistoryMessage,
    messageClientRequestId,
    messageThreadId,
    beginPendingStream,
    releaseActiveChatRequest,
    finalizeCanceledPendingChat,
    parseAssistantFromCompletion,
    parseAssistantFromSse
  } = history;
  const {
    applyRagTraceToDebug,
    resetCompactionNotice
  } = rag;
  const {
    syncChatControls,
    renderStatusSummary,
    renderWorkspaceSidebar,
    renderWorkspaceConversation,
    shouldHonorAsyncWorkspaceForceScroll,
    flushWorkspaceConversationRender,
    workspacePromptElement,
    syncChatComposerState,
    showChatNotice,
    renderModelSelect,
    resizeWorkspacePrompt,
    renderChatAttachmentPreview,
    scheduleWorkspaceConversationRender
  } = view;
  const adminFeature = adminPorts;
  const { eventLabel: agenticEventLabel } = agenticPorts;
  const { nextPaintFrame } = shellPorts;

  const SESSION_PRESETS = {
    balanced: { docTopK: 25 },
    deep: { docTopK: 30 },
    fast: { docTopK: 8 }
  };

  const SESSION_PRESET_LABELS = Object.freeze({
    balanced: '표준 · 25개',
    deep: '넓게 · 30개',
    fast: '좁게 · 8개'
  });

  const WORKSPACE_CHAT_MAX_TOKENS = 8192;

  const PREPARED_RAG_PAYLOAD_BODY_SOFT_LIMIT_BYTES = 6 * BYTES_PER_MB;

  const PREPARED_RAG_PAYLOAD_DOC_TOP_K_LIMIT = 25;

  function createNewThreadId() {
    return `thread-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function activateThread({ threadId = '', fresh = false, focus = true } = {}) {
    if (state.sending || Number(state.chatAttachmentPendingCount || 0) > 0) return false;
    view.captureWorkspaceDraft?.();
    const previousId = state.threadId;
    const nextId = threadId || (fresh && !state.messages?.length && !composerState.hasDraft() ? previousId : createNewThreadId());
    if (nextId !== previousId) {
      state.historyRefreshGeneration = Number(state.historyRefreshGeneration || 0) + 1;
      state.workspaceChatScrollRestoreToken = Number(state.workspaceChatScrollRestoreToken || 0) + 1;
      state.threadId = nextId;
      state.messages = state.threads.find((row) => row.threadId === nextId)?.messages || [];
      history.clearPendingStream();
      composerState.pruneEmptyThread(previousId, state.threads);
    }
    view.setComposerExpanded?.(false, { focus: false });
    state.chatAttachmentPanelOpen = false;
    if (state.workspaceConversationDrawerOpen) view.setWorkspaceConversationRailOpen?.(false);
    view.restoreWorkspaceDraft?.({ focus: false });
    renderWorkspaceSidebar();
    renderWorkspaceConversation();
    view.restoreWorkspaceDraft?.({ focus });
    renderStatusSummary();
    void persistActiveThreadId(nextId);
    return true;
  }

  function openDraft({ text = '' } = {}) {
    if (state.sending || Number(state.chatAttachmentPendingCount || 0) > 0) return false;
    view.captureWorkspaceDraft?.();
    const threadId = state.messages?.length || composerState.hasDraft() ? createNewThreadId() : state.threadId;
    shellPorts.setView?.('workspace');
    if (state.view !== 'workspace') return false;
    if (!activateThread({ threadId, focus: false })) return false;
    const value = String(text);
    composerState.updateText(threadId, value, { selectionStart: value.length, selectionEnd: value.length });
    syncChatComposerState();
    view.restoreWorkspaceDraft?.({ focus: true });
    renderWorkspaceSidebar();
    return true;
  }

  async function persistActiveThreadId(threadId) {
    const value = String(threadId || '').trim() || 'default';
    saveStoredActiveThreadId(value);
    if (typeof getAppApi()?.setActiveHistoryThread !== 'function') return value;
    try {
      await getAppApi().setActiveHistoryThread({
        threadId: value,
        model: state.model,
        ragEnabled: Boolean(state.ragEnabled),
        kbId: 'wiki'
      });
      if (state.threadId !== value) return value;
      state.historyMeta = {
        ...(state.historyMeta || {}),
        lastActiveThreadId: value
      };
    } catch {
      // Best-effort persistence. localStorage fallback remains available.
    }
    return value;
  }

  function applyInitialChatDefaults(config) {
    if (!config || state.chatInitialized) return;
    const defaultModel = String(config?.upstream?.model || '').trim() || 'local-mvp-model';
    state.model = defaultModel;
    state.agenticModel = defaultModel;
    state.ragEnabled = config?.rag?.enabledDefault ?? true;
    state.agenticEnabled = false;
    state.docTopK = Number(config?.rag?.docTopKDefault || 25);
    state.stream = true;
    state.chatInitialized = true;
  }

  function applySessionPreset(presetKey) {
    const preset = SESSION_PRESETS[presetKey];
    if (!preset) return;
    state.agenticEnabled = false;
    state.docTopK = preset.docTopK;
    syncChatControls();
  }

  function buildPayload(messages, clientRequestId = '', attachments = [], requestContext = {}) {
    const payloadMessages = Array.isArray(messages) ? messages : [];
    const workspacePolicyMessage = answerPolicyMessage();
    const policyMessages = String(workspacePolicyMessage?.content || '').trim()
      ? [workspacePolicyMessage]
      : [];
    const attachmentMetadata = chatAttachmentMetadataList(attachments);
    const context = requestContext && typeof requestContext === 'object' ? requestContext : {};
    const threadId = String(context.threadId || state.threadId || '').trim();
    const sourcePolicy = resolveChatSourcePolicy({
      ragEnabled: Object.prototype.hasOwnProperty.call(context, 'ragEnabled') ? context.ragEnabled : state.ragEnabled,
      attachmentCount: attachmentMetadata.length
    });
    return {
      model: String(context.model || state.model || '').trim() || fallbackModelId(),
      messages: [...policyMessages, ...payloadMessages],
      stream: Object.prototype.hasOwnProperty.call(context, 'stream') ? Boolean(context.stream) : Boolean(state.stream),
      max_tokens: WORKSPACE_CHAT_MAX_TOKENS,
      metadata: {
        chat_context: { version: 1, source_mode: sourcePolicy.mode },
        rag: {
          enabled: sourcePolicy.ragEnabled,
          doc_top_k: Number(Object.prototype.hasOwnProperty.call(context, 'docTopK') ? context.docTopK : state.docTopK)
        },
        thread_id: threadId,
        ...(attachmentMetadata.length ? { attachments: attachmentMetadata } : {}),
        ...(clientRequestId ? { client_request_id: clientRequestId } : {})
      }
    };
  }

  function estimateJsonPayloadBytes(value) {
    try {
      const json = JSON.stringify(value);
      if (typeof TextEncoder === 'function') {
        return new TextEncoder().encode(json).length;
      }
      return json.length;
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }

  async function prepareRagPayloadForSend(payload) {
    const metadata = payload?.metadata && typeof payload.metadata === 'object' ? payload.metadata : {};
    const rag = metadata.rag && typeof metadata.rag === 'object' ? metadata.rag : {};
    if (!rag.enabled || rag.applied === true) {
      return payload;
    }
    if (typeof getAppApi().prepareRagChat !== 'function') {
      return payload;
    }
    const docTopK = Number(rag.doc_top_k || 0);
    if (Number.isFinite(docTopK) && docTopK > PREPARED_RAG_PAYLOAD_DOC_TOP_K_LIMIT) {
      return payload;
    }

    const prepared = await getAppApi().prepareRagChat(payload);
    if (!prepared || prepared.skipped) {
      return payload;
    }

    const ragTrace = prepared.ragTrace && typeof prepared.ragTrace === 'object' ? prepared.ragTrace : {};
    if (ragTrace && Object.keys(ragTrace).length > 0) {
      applyRagTraceToDebug(ragTrace);
    }

    const preparedPayload = {
      ...payload,
      messages: Array.isArray(prepared.messages) ? prepared.messages : payload.messages,
      metadata: {
        ...metadata,
        rag: {
          ...rag,
          applied: true
        },
        ...(Object.keys(ragTrace).length > 0 ? { rag_trace: ragTrace } : {})
      }
    };
    if (estimateJsonPayloadBytes(preparedPayload) > PREPARED_RAG_PAYLOAD_BODY_SOFT_LIMIT_BYTES) {
      showChatNotice('Prepared integrated RAG payload is large. Sending through local RAG assembly...', 'warning');
      return {
        ...payload,
        metadata: {
          ...metadata,
          rag: {
            ...rag,
            prepare_skipped: true,
            prepare_skip_reason: 'prepared_payload_too_large'
          }
        }
      };
    }

    state.ragSearching = false;
    renderStatusSummary();
    showChatNotice('Wiki RAG ready. Sending request...', 'neutral');

    return preparedPayload;
  }

  async function submitChatWithCompactionFallback(text, streamRequestId, clientRequestId, attachments = [], requestContext = {}, historyMessages = null) {
    const attempts = buildChatAttempts(text, attachments, historyMessages);
    let lastOutput = null;
    let contextCapacityError = null;
    let ragContextErrorRetryAdded = false;

    for (let index = 0; index < attempts.length; index += 1) {
      const attempt = attempts[index];
      if (index > 0) {
        showChatNotice(attempt.notice, 'warning');
        await nextPaintFrame();
      }

      const payload = buildPayload(attempt.messages, clientRequestId, attachments, requestContext);
      if (contextCapacityError && payload.metadata?.rag?.enabled) {
        payload.metadata.rag = {
          ...(payload.metadata.rag || {}),
          compact_on_context_error: true,
          context_error: contextCapacityError
        };
      }
      if (streamRequestId) payload.streamRequestId = streamRequestId;

      const preparedPayload = await prepareRagPayloadForSend(payload);
      if (state.cancelingChat) {
        const abortErr = new Error('chat_aborted:renderer_canceled');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const output = await getAppApi().testChat(preparedPayload);
      lastOutput = output;
      if (!isPayloadTooLargeResponse(output)) {
        return output;
      }
      contextCapacityError = parseContextCapacityError(output);
      if (
        index === attempts.length - 1 &&
        !ragContextErrorRetryAdded &&
        contextCapacityError?.available_context_tokens &&
        payload.metadata?.rag?.enabled
      ) {
        ragContextErrorRetryAdded = true;
        attempts.push({
          key: 'compact-rag',
          notice: 'context token 한도 초과로 Wiki RAG 문서를 압축해 다시 요청합니다.',
          messages: attempt.messages
        });
        continue;
      }
      if (index === attempts.length - 1) {
        return output;
      }
    }

    return lastOutput;
  }

  async function refreshHistory(options = {}) {
    const refreshGeneration = Math.max(0, Number(state.historyRefreshGeneration || 0)) + 1;
    state.historyRefreshGeneration = refreshGeneration;
    const requestedForceScrollToBottom = Boolean(options.forceScrollToBottom);
    const forceScrollUserToken = state.workspaceChatUserScrollToken;
    const historyWasInitialized = Boolean(state.historyInitialized);
    const threadIdAtStart = String(state.threadId || '').trim();
    const [recent, threads, meta] = await Promise.all([
      getAppApi().listHistory({ limit: chatHistory.recentLimit }),
      typeof getAppApi().listHistoryThreads === 'function' ? getAppApi().listHistoryThreads() : [],
      getAppApi().historyMeta()
    ]);
    if (refreshGeneration !== state.historyRefreshGeneration) return false;

    const hasStartupDraft = () => composerState.hasDraft(threadIdAtStart) || Number(state.chatAttachmentPendingCount || 0) > 0;
    const workspacePreferredThreadId = historyWasInitialized || hasStartupDraft()
      ? String(options.preferredThreadId || threadIdAtStart || '').trim()
      : String(options.preferredThreadId || meta?.lastActiveThreadId || createNewThreadId()).trim();
    const reviewPreferredThreadId = String(options.preferredHistoryThreadId || state.historyReviewThreadId || workspacePreferredThreadId).trim();
    const threadIdsToLoad = [
      ...new Set([workspacePreferredThreadId, reviewPreferredThreadId].filter(Boolean))
    ];
    const threadMessageLists = await Promise.all(
      threadIdsToLoad.map((threadId) => getAppApi().listHistory({ threadId, limit: chatHistory.activeThreadLimit }))
    );
    if (refreshGeneration !== state.historyRefreshGeneration) return false;
    const all = mergeHistoryMessages(recent || [], ...threadMessageLists);
    const groups = getThreadGroups(all || [], threads || []);
    const preferredThreadId = !historyWasInitialized && hasStartupDraft() ? threadIdAtStart : workspacePreferredThreadId;
    state.historyMeta = meta;
    state.threads = groups;
    const keepPreferredThread = composerState.hasDraft(preferredThreadId) || (!historyWasInitialized && hasStartupDraft());
    const nextThreadId = keepPreferredThread ? preferredThreadId : resolveActiveThreadId(groups, preferredThreadId);
    if (nextThreadId !== state.threadId) {
      view.captureWorkspaceDraft?.();
      state.threadId = nextThreadId;
      view.restoreWorkspaceDraft?.({ focus: false });
    }
    state.historyReviewThreadId = adminFeature.selectHistoryReviewThread({
      groups,
      preferredThreadId: reviewPreferredThreadId,
      fallbackThreadId: state.threadId
    });
    state.historyInitialized = true;
    await persistActiveThreadId(state.threadId);
    if (refreshGeneration !== state.historyRefreshGeneration) return false;
    const current = groups.find((row) => row.threadId === state.threadId);
    state.messages = current ? current.messages : [];
    const forceScrollToBottom = shouldHonorAsyncWorkspaceForceScroll(requestedForceScrollToBottom, forceScrollUserToken);

    renderWorkspaceSidebar();
    if (!options.deferConversationRender) {
      renderWorkspaceConversation({ forceScrollToBottom });
    }
    adminFeature.renderOpsSummary();
    renderStatusSummary();
    adminFeature.onHistoryChanged({ messages: all || [], groups, meta });
    setInfo('historySummary', {
      thread_count: groups.length,
      store: meta,
      preview: (all || []).slice(0, 40)
    });
    return true;
  }

  async function refreshHistoryPreservingPending(options = {}) {
    flushWorkspaceConversationRender();
    const targetThreadId = String(options.preferredThreadId || state.activeChatThreadId || state.threadId || '').trim();
    const fallbackMessages = visiblePendingMessages(targetThreadId);
    const requestedForceScrollToBottom = Boolean(options.forceScrollToBottom);
    const forceScrollUserToken = state.workspaceChatUserScrollToken;
    const shouldForceScrollToBottom = () => shouldHonorAsyncWorkspaceForceScroll(requestedForceScrollToBottom, forceScrollUserToken);
    try {
      const refreshed = await refreshHistory({
        ...options,
        preferredThreadId: targetThreadId,
        deferConversationRender: true
      });
      if (!refreshed || String(state.threadId || '').trim() !== targetThreadId) return false;
      state.pendingMessages = fallbackMessages.filter((msg) => !hasMatchingHistoryMessage(msg));
      state.activeStreamRequestId = '';
      renderWorkspaceConversation({ forceScrollToBottom: shouldForceScrollToBottom() });
      return true;
    } catch {
      if (String(state.threadId || '').trim() !== targetThreadId) return false;
      state.pendingMessages = fallbackMessages;
      renderWorkspaceConversation({ forceScrollToBottom: shouldForceScrollToBottom() });
      return false;
    }
  }

  function restoreWorkspacePromptFocusAfterRequest(requestThreadId) {
    const expectedThreadId = String(requestThreadId || '').trim();
    if (state.view !== 'workspace' || (expectedThreadId && expectedThreadId !== String(state.threadId || '').trim())) return;
    const active = document.activeElement;
    const promptEl = workspacePromptElement();
    const sendBtn = document.getElementById('sendChatBtn');
    if (!promptEl || ![null, document.body, document.documentElement, promptEl, sendBtn].includes(active)) return;
    window.requestAnimationFrame(() => {
      if (state.view !== 'workspace' || state.sending || document.body.classList.contains('nav-open')) return;
      if (expectedThreadId && expectedThreadId !== String(state.threadId || '').trim()) return;
      if (document.querySelector('.knowledge-modal-backdrop, .agentic-git-modal-backdrop')) return;
      const currentPrompt = workspacePromptElement();
      const currentActive = document.activeElement;
      const currentSendBtn = document.getElementById('sendChatBtn');
      if (![null, document.body, document.documentElement, currentPrompt, currentSendBtn].includes(currentActive)) return;
      focusElementWithoutScroll(currentPrompt);
    });
  }

  function isChatAbortError(err) {
    const message = String(err?.message || '');
    return err?.name === 'AbortError' || message.includes('chat_aborted:');
  }

  async function cancelActiveChat() {
    if (!state.sending || !state.activeChatRequestId || state.cancelingChat) return;
    const requestId = state.activeChatRequestId;
    const threadId = state.activeChatThreadId || state.threadId;
    state.cancelingChat = true;
    showChatNotice('중단 요청을 보내는 중입니다...', 'warning', { threadId, requestId });
    syncChatComposerState();
    try {
      await getAppApi().abortChat({
        clientRequestId: requestId,
        reason: 'renderer_canceled'
      });
    } catch (err) {
      if (state.activeChatRequestId !== requestId) return;
      state.cancelingChat = false;
      showChatNotice(`중단 요청 실패: ${err.message}`, 'danger', { threadId, requestId });
      syncChatComposerState();
    }
  }

  function handleChatStream(event) {
    if (!event || event.streamRequestId !== state.activeStreamRequestId) return;
    const pendingAssistant = state.pendingMessages.find((msg) => (
      msg.role === 'assistant' &&
      messageClientRequestId(msg) === String(state.activeChatRequestId || '').trim() &&
      messageThreadId(msg) === String(state.activeChatThreadId || state.threadId || '').trim()
    ));
    let conversationNeedsRender = false;
    if (event.ragTrace) {
      applyRagTraceToDebug(event.ragTrace);
      if (pendingAssistant) {
        pendingAssistant.metadata_json = {
          ...(pendingAssistant.metadata_json || {}),
          rag_trace: event.ragTrace
        };
        pendingAssistant.rag_trace = event.ragTrace;
        conversationNeedsRender = true;
      }
    }
    if (event.delta && pendingAssistant) {
      const hadContent = Boolean(pendingAssistant.content);
      pendingAssistant.content += event.delta;
      if (!hadContent) {
        state.ragSearching = false;
        showChatNotice('스트리밍 응답을 수신 중입니다...', 'good');
        renderStatusSummary();
      }
      conversationNeedsRender = true;
    }
    if (event.reasoning && pendingAssistant) {
      pendingAssistant.reasoning_content = appendReadableTextChunk(String(pendingAssistant.reasoning_content || ''), event.reasoning);
      pendingAssistant.metadata_json = {
        ...(pendingAssistant.metadata_json || {}),
        reasoning_content: pendingAssistant.reasoning_content
      };
      if (!pendingAssistant.content) {
        state.ragSearching = false;
        showChatNotice('thinking을 수신 중입니다...', 'neutral');
        renderStatusSummary();
      }
      conversationNeedsRender = true;
    }
    if (event.agentic && pendingAssistant) {
      const nextEvents = [
        ...(Array.isArray(pendingAssistant.agentic_events) ? pendingAssistant.agentic_events : []),
        event.agentic
      ].slice(-20);
      pendingAssistant.agentic_events = nextEvents;
      pendingAssistant.metadata_json = {
        ...(pendingAssistant.metadata_json || {}),
        agentic_events: nextEvents
      };
      const label = agenticEventLabel(event.agentic);
      if (label) {
        showChatNotice(label, event.agentic?.type === 'tool_result' && event.agentic?.output?.ok === false ? 'warning' : 'neutral');
      }
      state.ragSearching = false;
      conversationNeedsRender = true;
      renderStatusSummary();
    }
    if (conversationNeedsRender) {
      scheduleWorkspaceConversationRender();
    }
    if (event.error) {
      showChatNotice(`스트림 파싱 경고: ${event.error}`, 'warning');
    }
    if (event.done) {
      flushWorkspaceConversationRender();
    }
  }

  async function sendChat() {
    if (state.sending) return;
    if (Number(state.chatAttachmentPendingCount || 0) > 0) {
      showChatNotice('첨부 처리가 끝난 뒤 전송해 주세요.', 'warning');
      return;
    }
    const promptEl = workspacePromptElement();
    if (!promptEl) return;
    const requestThreadId = String(state.threadId || '').trim();
    composerState.updateText(requestThreadId, promptEl.value, promptEl);
    const submission = composerState.captureSubmission(requestThreadId);
    const attachmentsForSend = [...submission.attachments];
    const rawText = submission.text.trim();
    const hasTextAttachments = attachmentsForSend.some((attachment) => String(attachment?.kind || '') === 'text');
    const text = rawText || (attachmentsForSend.length ? (hasTextAttachments ? CHAT_TEXT_DEFAULT_PROMPT : CHAT_IMAGE_DEFAULT_PROMPT) : '');
    if (!text && !attachmentsForSend.length) return;

    state.model = (document.getElementById('workspaceModelSelect')?.value || state.model).trim() || fallbackModelId();
    renderModelSelect();

    const requestContext = {
      threadId: requestThreadId,
      model: state.model,
      stream: Boolean(state.stream),
      ragEnabled: Boolean(state.ragEnabled),
      docTopK: Number(state.docTopK)
    };
    const historyMessages = currentThreadPayloadMessages(requestThreadId);
    const streamRequestId = requestContext.stream ? `stream-${Date.now()}-${Math.random().toString(16).slice(2)}` : '';
    const clientRequestId = `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    state.activeChatRequestId = clientRequestId;
    state.activeStreamRequestId = streamRequestId;
    state.activeChatThreadId = requestThreadId;
    state.sending = true;
    state.cancelingChat = false;
    state.agenticEnabled = false;
    resetCompactionNotice();
    state.ragSearching = Boolean(requestContext.ragEnabled && !attachmentsForSend.length);
    if (!state.ragSearching) {
      state.ragSearchDebug = null;
      state.ragSearchDebugRequestId = '';
    }
    promptEl.value = '';
    composerState.clearSubmittedDraft(requestThreadId, submission.draftRevision);
    view.setComposerExpanded?.(false, { focus: false });
    resizeWorkspacePrompt();
    renderChatAttachmentPreview();
    beginPendingStream(text, Boolean(streamRequestId), clientRequestId, attachmentsForSend, requestThreadId);
    showChatNotice(
      attachmentsForSend.length
        ? '첨부를 포함한 요청을 전송합니다.'
        : requestContext.ragEnabled
          ? '답변에 필요한 근거를 찾고 있습니다…'
          : '지식 검색 없이 답변을 작성합니다…',
      attachmentsForSend.length ? 'neutral' : requestContext.ragEnabled ? 'warning' : 'neutral'
    );
    syncChatComposerState();

    try {
      const output = await submitChatWithCompactionFallback(
        text,
        streamRequestId,
        clientRequestId,
        attachmentsForSend,
        requestContext,
        historyMessages
      );
      if (output?.ragTrace) {
        applyRagTraceToDebug(output.ragTrace);
      }

      state.ragSearching = false;
      renderStatusSummary();

      if (output?.status >= 200 && output?.status < 300) {
        if (!requestContext.stream) {
          const assistantText = parseAssistantFromCompletion(output) || parseAssistantFromSse(output?.sse);
          showChatNotice(assistantText ? '응답을 받았습니다.' : '응답을 받았지만 텍스트가 비어 있습니다.', assistantText ? 'good' : 'warning');
        } else {
          showChatNotice('답변이 완료되었습니다.', 'good');
        }
        await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
      } else {
        await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
        const message = output?.body?.error?.message || `HTTP ${output?.status || 'unknown'}`;
        showChatNotice(`요청 실패: ${message}`, 'danger');
      }
    } catch (err) {
      if (isChatAbortError(err)) {
        finalizeCanceledPendingChat();
        await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
        showChatNotice('응답 생성을 중단했습니다.', 'warning');
      } else {
        await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
        showChatNotice(`오류: ${err.message}`, 'danger');
      }
    } finally {
      releaseActiveChatRequest({ requestThreadId, clientRequestId });
    }
  }

  async function loadPromptResources() {
    const appApi = getAppApi();
    if (typeof getAppApi()?.getPromptResource !== 'function' || typeof appApi?.getPromptResource !== 'function') return;
    try {
      const [prompt, historyRecent, historyFull] = await Promise.all([
        appApi.getPromptResource({ id: 'workspace/answer-policy.system.md' }),
        appApi.getPromptResource({ id: 'workspace/history-compaction-summary-recent.system.md' }),
        appApi.getPromptResource({ id: 'workspace/history-compaction-summary-full.system.md' })
      ]);
      setPromptResources({
        answerPolicy: prompt?.content,
        recentSummary: historyRecent?.content,
        fullSummary: historyFull?.content
      });
    } catch {
      setPromptResources();
    }
  }

  return {
    sessionPresets: SESSION_PRESETS,
    sessionPresetLabels: SESSION_PRESET_LABELS,
    createNewThreadId,
    activateThread,
    openDraft,
    persistActiveThreadId,
    applyInitialChatDefaults,
    applySessionPreset,
    buildPayload,
    estimateJsonPayloadBytes,
    prepareRagPayloadForSend,
    submitChatWithCompactionFallback,
    refreshHistory,
    refreshHistoryPreservingPending,
    restoreWorkspacePromptFocusAfterRequest,
    isChatAbortError,
    cancelActiveChat,
    handleChatStream,
    sendChat,
    loadPromptResources
  };
}

module.exports = { createChatController };
