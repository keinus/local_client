const {
  compactConversationText,
  clipConversationText
} = require('../../shared/conversation-text');
const {
  buildUserMessageContent,
  chatAttachmentMetadataList
} = require('../../shared/attachments');

function createChatHistory({
  state,
  renderWorkspaceConversation,
  restoreWorkspacePromptFocusAfterRequest,
  syncChatComposerState,
  flushWorkspaceConversationRender,
  messageThinkingContent
}) {
  const CHAT_HISTORY_COMPACTION = Object.freeze({
    preserveRecentMessages: 2,
    partialSummaryChars: 2600,
    fullSummaryChars: 1600,
    partialPerMessageChars: 280,
    fullPerMessageChars: 160
  });

  const HISTORY_RECENT_LIMIT = 600;

  const HISTORY_ACTIVE_THREAD_LIMIT = 2000;

  const WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE = Object.freeze({ role: 'system', content: '' });

  const workspacePromptResources = {
    historyCompactionSummaryFull: '',
    historyCompactionSummaryRecent: ''
  };

  let workspaceAnswerPolicyMessage = WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE;

  function latestThreadPreview(msgs) {
    const latest = Array.isArray(msgs) ? msgs[msgs.length - 1] : null;
    const content = String(latest?.content || '').replace(/\s+/g, ' ').trim();
    return content ? content.slice(0, 44) : '아직 메시지가 없습니다.';
  }

  function threadDisplayTitle(row) {
    const messages = Array.isArray(row?.messages) ? row.messages : [];
    const firstUser = messages.find((msg) => msg?.role === 'user' && compactConversationText(msg?.content));
    const firstMessage = messages.find((msg) => compactConversationText(msg?.content));
    const titleSource = compactConversationText(firstUser?.content || firstMessage?.content || '');
    if (titleSource) return clipConversationText(titleSource, 30);
    return String(row?.threadId || '') === 'default' ? '기본 대화' : '새 대화';
  }

  function threadSearchText(row) {
    return [
      row?.threadId,
      threadDisplayTitle(row),
      latestThreadPreview(row?.messages)
    ].map((value) => String(value || '').toLowerCase()).join(' ');
  }

  function parseAssistantFromCompletion(output) {
    const message = output?.body?.choices?.[0]?.message || {};
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n');
    }
    return '';
  }

  function parseAssistantFromSse(sse) {
    if (!sse) return '';
    const lines = String(sse).split('\n');
    let out = '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const streamDelta = parsed?.choices?.[0]?.delta;
        const delta = typeof streamDelta?.content === 'string' ? streamDelta.content : '';
        if (typeof delta === 'string') out += delta;
      } catch {
        // Ignore malformed SSE frames in debug preview.
      }
    }
    return out.trim();
  }

  function normalizePayloadMessage(message) {
    if (!message || typeof message !== 'object') return null;
    const role = ['system', 'user', 'assistant', 'tool'].includes(message.role) ? message.role : '';
    if (!role) return null;
    const content = compactConversationText(message.content);
    if (!content) return null;
    return { role, content };
  }

  function currentThreadPayloadMessages(threadId = state.threadId) {
    return [
      ...(Array.isArray(state.messages) ? state.messages : []),
      ...visiblePendingMessages(threadId)
    ]
      .map(normalizePayloadMessage)
      .filter(Boolean);
  }

  function splitHistoryForCompaction(historyMessages, preserveCount = CHAT_HISTORY_COMPACTION.preserveRecentMessages) {
    const history = Array.isArray(historyMessages) ? historyMessages : [];
    const safePreserveCount = Math.max(0, Math.min(Number(preserveCount || 0), history.length));
    if (!safePreserveCount) {
      return { older: [...history], recent: [] };
    }
    return {
      older: history.slice(0, history.length - safePreserveCount),
      recent: history.slice(history.length - safePreserveCount)
    };
  }

  function buildCompactionSummaryMessage(messages, options = {}) {
    const rows = (Array.isArray(messages) ? messages : [])
      .map(normalizePayloadMessage)
      .filter(Boolean);
    if (!rows.length) return null;

    const maxChars = Math.max(400, Number(options.maxChars || CHAT_HISTORY_COMPACTION.fullSummaryChars));
    const perMessageChars = Math.max(80, Number(options.perMessageChars || CHAT_HISTORY_COMPACTION.fullPerMessageChars));
    const preserveRecent = Boolean(options.preserveRecent);
    const intro = preserveRecent
      ? workspacePromptResources.historyCompactionSummaryRecent
      : workspacePromptResources.historyCompactionSummaryFull;

    let remaining = Math.max(0, maxChars - intro.length - 2);
    const lines = [];

    for (let index = 0; index < rows.length; index += 1) {
      if (remaining < 32) break;
      const row = rows[index];
      const roleLabel = row.role === 'user' ? 'User' : row.role === 'assistant' ? 'Assistant' : 'System';
      const prefix = `${index + 1}. ${roleLabel}: `;
      const clipped = clipConversationText(row.content, Math.min(perMessageChars, Math.max(48, remaining - prefix.length)));
      if (!clipped) continue;
      const line = `${prefix}${clipped}`;
      if (line.length > remaining) break;
      lines.push(line);
      remaining -= line.length + 1;
    }

    const content = lines.length ? [intro, '', ...lines].filter((line) => line !== '').join('\n') : intro;
    const trimmed = String(content || '').trim();
    if (!trimmed) return null;
    return { role: 'system', content: trimmed.slice(0, maxChars) };
  }

  function buildChatAttempts(currentText, attachments = [], historyMessages = null) {
    const text = String(currentText || '').trim();
    const currentUser = { role: 'user', content: buildUserMessageContent(text, attachments) };
    const history = Array.isArray(historyMessages) ? historyMessages : currentThreadPayloadMessages();
    const attempts = [
      {
        key: 'raw',
        notice: '',
        messages: [...history, currentUser]
      }
    ];

    if (!history.length) {
      return attempts;
    }

    const { older, recent } = splitHistoryForCompaction(history);
    if (older.length) {
      const partialSummary = buildCompactionSummaryMessage(older, {
        preserveRecent: true,
        maxChars: CHAT_HISTORY_COMPACTION.partialSummaryChars,
        perMessageChars: CHAT_HISTORY_COMPACTION.partialPerMessageChars
      });
      if (partialSummary) {
        attempts.push({
          key: 'compact-older',
          notice: 'payload가 커서 이전 대화를 압축하는 중입니다. 최근 대화는 원문으로 유지합니다.',
          messages: [partialSummary, ...recent, currentUser]
        });
      }
    }

    const fullSummary = buildCompactionSummaryMessage(history, {
      preserveRecent: false,
      maxChars: CHAT_HISTORY_COMPACTION.fullSummaryChars,
      perMessageChars: CHAT_HISTORY_COMPACTION.fullPerMessageChars
    });
    if (fullSummary) {
      attempts.push({
        key: 'compact-all',
        notice: older.length ? 'payload가 계속 커서 이전 대화 전체를 압축하는 중입니다.' : 'payload가 커서 이전 대화 전체를 압축하는 중입니다.',
        messages: [fullSummary, currentUser]
      });
    }

    return attempts;
  }

  function isPayloadTooLargeResponse(output) {
    const status = Number(output?.status || 0);
    if (![400, 413].includes(status)) return false;
    const code = String(output?.body?.error?.code || '').trim().toLowerCase();
    const message = String(output?.body?.error?.message || '').trim().toLowerCase();
    const contextTooLarge =
      message.includes('available context size') ||
      message.includes('context length') ||
      message.includes('context window') ||
      message.includes('context size') ||
      message.includes('too many tokens') ||
      message.includes('token limit') ||
      message.includes('prompt is too long') ||
      (message.includes('request') && message.includes('tokens') && message.includes('exceeds'));
    return (
      code === 'request_too_large' ||
      code.includes('too_large') ||
      code.includes('context') ||
      code.includes('token') ||
      contextTooLarge ||
      message.includes('request entity too large') ||
      message.includes('payload too large') ||
      (message.includes('payload') && message.includes('large'))
    );
  }

  function parseContextCapacityError(output) {
    const status = Number(output?.status || 0);
    if (![400, 413].includes(status)) return null;
    const message = String(output?.body?.error?.message || output?.body?.message || '').trim();
    if (!message) return null;
    const requestedMatch = message.match(/request\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i);
    const availableMatch =
      message.match(/available\s+context\s+size\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i) ||
      message.match(/(?:context\s+(?:size|window|length)|token\s+limit)[^0-9]{0,40}([0-9][0-9,]*)\s*tokens?/i);
    const requestedTokens = requestedMatch ? Number(requestedMatch[1].replace(/,/g, '')) : 0;
    const availableTokens = availableMatch ? Number(availableMatch[1].replace(/,/g, '')) : 0;
    return {
      status,
      message,
      requested_tokens: Number.isFinite(requestedTokens) ? requestedTokens : 0,
      available_context_tokens: Number.isFinite(availableTokens) ? availableTokens : 0
    };
  }

  function getThreadGroups(messages, threadRows = []) {
    const byThread = new Map();
    for (const row of Array.isArray(threadRows) ? threadRows : []) {
      const threadId = String(row?.thread_id || '').trim();
      if (!threadId) continue;
      byThread.set(threadId, {
        messages: [],
        updatedAt: Number(row?.updated_at || 0)
      });
    }

    for (const msg of messages) {
      const threadId = String(msg.thread_id || 'default');
      if (!byThread.has(threadId)) {
        byThread.set(threadId, { messages: [], updatedAt: 0 });
      }
      const bucket = byThread.get(threadId);
      bucket.messages.push(msg);
      bucket.updatedAt = Math.max(bucket.updatedAt, Number(msg?.created_at || 0));
    }

    const groups = Array.from(byThread.entries()).map(([threadId, bucket]) => {
      const sorted = [...(bucket?.messages || [])].sort((a, b) => a.created_at - b.created_at);
      return {
        threadId,
        messages: sorted,
        updatedAt: Math.max(Number(bucket?.updatedAt || 0), Number(sorted[sorted.length - 1]?.created_at || 0))
      };
    });

    groups.sort((a, b) => b.updatedAt - a.updatedAt);
    return groups;
  }

  function historyMessageKey(message) {
    const messageId = String(message?.message_id || '').trim();
    if (messageId) return `id:${messageId}`;
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : {};
    const clientRequestId = String(metadata.client_request_id || metadata.clientRequestId || '').trim();
    if (clientRequestId) {
      return [
        'client',
        String(message?.thread_id || 'default'),
        String(message?.role || ''),
        clientRequestId
      ].join(':');
    }
    return [
      'fallback',
      String(message?.thread_id || 'default'),
      String(message?.role || ''),
      String(message?.created_at || ''),
      String(message?.content || '').slice(0, 80)
    ].join(':');
  }

  function mergeHistoryMessages(...lists) {
    const merged = new Map();
    for (const list of lists) {
      for (const message of Array.isArray(list) ? list : []) {
        const key = historyMessageKey(message);
        const existing = merged.get(key);
        merged.set(key, existing ? { ...existing, ...message } : message);
      }
    }
    return Array.from(merged.values());
  }

  function resolveActiveThreadId(groups, preferredThreadId = '') {
    const rows = Array.isArray(groups) ? groups : [];
    const preferredId = String(preferredThreadId || '').trim();
    if (preferredId && rows.some((row) => row.threadId === preferredId)) {
      return preferredId;
    }
    if (preferredId && preferredId.startsWith('thread-')) {
      return preferredId;
    }

    const currentId = String(state.threadId || '').trim();
    if (currentId && rows.some((row) => row.threadId === currentId)) {
      return currentId;
    }

    return rows[0]?.threadId || currentId || 'default';
  }

  function clearPendingStream() {
    state.pendingMessages = [];
    state.activeStreamRequestId = '';
  }

  function messageThreadId(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : message?.metadata && typeof message.metadata === 'object'
        ? message.metadata
        : {};
    return String(message?.thread_id || message?.threadId || metadata.thread_id || metadata.threadId || '').trim();
  }

  function pendingMessagesForThread(threadId = state.threadId) {
    const targetThreadId = String(threadId || '').trim();
    return (Array.isArray(state.pendingMessages) ? state.pendingMessages : [])
      .filter((message) => {
        const pendingThreadId = messageThreadId(message);
        return !targetThreadId || !pendingThreadId || pendingThreadId === targetThreadId;
      });
  }

  function visiblePendingMessages(threadId = state.threadId) {
    return pendingMessagesForThread(threadId)
      .map((msg) => ({ ...msg, streaming: false }))
      .filter((msg) => msg.role !== 'assistant' || String(msg.content || '').trim() || messageThinkingContent(msg));
  }

  function messageClientRequestId(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : message?.metadata && typeof message.metadata === 'object'
        ? message.metadata
        : {};
    return String(metadata.client_request_id || metadata.clientRequestId || '').trim();
  }

  function hasMatchingHistoryMessage(message) {
    const clientRequestId = messageClientRequestId(message);
    return (Array.isArray(state.messages) ? state.messages : []).some((row) => {
      if (String(row?.role || '') !== String(message?.role || '')) return false;
      const rowClientRequestId = messageClientRequestId(row);
      if (clientRequestId || rowClientRequestId) return clientRequestId && rowClientRequestId === clientRequestId;
      return String(row?.content || '').trim() === String(message?.content || '').trim();
    });
  }

  function beginPendingStream(promptText, streamEnabled, clientRequestId = '', attachments = [], threadId = state.threadId) {
    const now = Date.now();
    const attachmentMetadata = chatAttachmentMetadataList(attachments);
    const pendingAttachmentTexts = (Array.isArray(attachments) ? attachments : [])
      .filter(row => row?.kind === 'text').map(row => row.text);
    const requestThreadId = String(threadId || '').trim();
    const metadata = {
      ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
      ...(requestThreadId ? { thread_id: requestThreadId } : {}),
      ...(attachmentMetadata.length ? { attachments: attachmentMetadata } : {})
    };
    const existingPending = visiblePendingMessages(requestThreadId)
      .filter((msg) => !clientRequestId || messageClientRequestId(msg) !== clientRequestId);
    state.pendingMessages = [
      ...existingPending,
      { role: 'user', content: promptText, created_at: now, thread_id: requestThreadId, metadata_json: metadata,
        ...(pendingAttachmentTexts.length ? { pendingAttachmentTexts } : {}) }
    ];
    if (streamEnabled) {
      state.pendingMessages.push({ role: 'assistant', content: '', created_at: now + 1, streaming: true, thread_id: requestThreadId, metadata_json: metadata });
    }
    renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
  }

  function releaseActiveChatRequest(options: any = {}) {
    const expectedRequestId = String(options.clientRequestId || '').trim();
    if (expectedRequestId && expectedRequestId !== String(state.activeChatRequestId || '').trim()) return;
    state.activeChatRequestId = '';
    state.activeStreamRequestId = '';
    state.activeChatThreadId = '';
    state.sending = false;
    state.cancelingChat = false;
    state.ragSearching = false;
    syncChatComposerState();
    restoreWorkspacePromptFocusAfterRequest(options.requestThreadId);
  }

  function finalizeCanceledPendingChat() {
    flushWorkspaceConversationRender();
    state.activeStreamRequestId = '';
    state.pendingMessages = state.pendingMessages
      .map((msg) => ({ ...msg, streaming: false }))
      .filter((msg) => msg.role !== 'assistant' || String(msg.content || '').trim());
    renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
  }

  function setPromptResources({
    answerPolicy = '',
    recentSummary = '',
    fullSummary = ''
  } = {}) {
    const content = String(answerPolicy || '').trim();
    workspaceAnswerPolicyMessage = content
      ? Object.freeze({ role: 'system', content })
      : WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE;
    workspacePromptResources.historyCompactionSummaryRecent = String(recentSummary || '').trim();
    workspacePromptResources.historyCompactionSummaryFull = String(fullSummary || '').trim();
  }

  function answerPolicyMessage() {
    return workspaceAnswerPolicyMessage;
  }

  return {
    recentLimit: HISTORY_RECENT_LIMIT,
    activeThreadLimit: HISTORY_ACTIVE_THREAD_LIMIT,
    setPromptResources,
    answerPolicyMessage,
    latestThreadPreview,
    threadDisplayTitle,
    threadSearchText,
    parseAssistantFromCompletion,
    parseAssistantFromSse,
    normalizePayloadMessage,
    currentThreadPayloadMessages,
    splitHistoryForCompaction,
    buildCompactionSummaryMessage,
    buildChatAttempts,
    isPayloadTooLargeResponse,
    parseContextCapacityError,
    getThreadGroups,
    historyMessageKey,
    mergeHistoryMessages,
    resolveActiveThreadId,
    clearPendingStream,
    messageThreadId,
    pendingMessagesForThread,
    visiblePendingMessages,
    messageClientRequestId,
    hasMatchingHistoryMessage,
    beginPendingStream,
    releaseActiveChatRequest,
    finalizeCanceledPendingChat
  };
}

module.exports = { createChatHistory };
