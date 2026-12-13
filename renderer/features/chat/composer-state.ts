const { CHAT_ATTACHMENT_MAX_COUNT, chatAttachmentDuplicateKey } = require('../../shared/attachments');

function createChatComposerState({ state, now = () => Date.now() }) {
  const attachmentOperations = new Map();
  let operationSequence = 0;

  function entry(mapKey, threadId, create) {
    const id = String(threadId || state.threadId || 'default');
    const rows = state[mapKey] || (state[mapKey] = {});
    if (!Object.prototype.hasOwnProperty.call(rows, id)) {
      Object.defineProperty(rows, id, { value: create(), enumerable: true, writable: true, configurable: true });
    }
    return rows[id];
  }

  function getDraft(threadId = state.threadId) {
    return entry('chatDraftsByThreadId', threadId, () => ({
      text: '', attachments: [], selectionStart: 0, selectionEnd: 0,
      selectionDirection: 'none', inputScrollTop: 0, revision: 0, generation: 0, updatedAt: 0
    }));
  }

  function getThreadView(threadId = state.threadId) {
    return entry('chatThreadViewsByThreadId', threadId, () => ({
      conversationScrollTop: 0, pinnedToBottom: true, sourceTab: 'conversation', sourceTabChosen: false
    }));
  }

  function updateSelection(threadId, selection = {}, inputScrollTop) {
    const draft = getDraft(threadId);
    const clamp = (value) => Math.max(0, Math.min(draft.text.length, Number(value) || 0));
    draft.selectionStart = clamp(selection.selectionStart ?? draft.selectionStart);
    draft.selectionEnd = Math.max(draft.selectionStart, clamp(selection.selectionEnd ?? draft.selectionEnd));
    draft.selectionDirection = ['forward', 'backward'].includes(selection.selectionDirection) ? selection.selectionDirection : 'none';
    if (inputScrollTop !== undefined) draft.inputScrollTop = Math.max(0, Number(inputScrollTop) || 0);
  }

  function touch(draft) {
    draft.revision += 1;
    draft.updatedAt = now();
  }

  function updateText(threadId, text, selection = {}) {
    const draft = getDraft(threadId);
    const next = String(text || '');
    if (draft.text !== next) {
      draft.text = next;
      touch(draft);
    }
    updateSelection(threadId, selection);
  }

  function beginAttachmentOperation(threadId = state.threadId) {
    const operation = { threadId, generation: getDraft(threadId).generation, id: `attachment-${++operationSequence}` };
    attachmentOperations.set(operation.id, operation);
    return operation;
  }

  function isAttachmentOperationCurrent(operation) {
    return attachmentOperations.get(operation?.id) === operation && getDraft(operation.threadId).generation === operation.generation;
  }

  function finishAttachmentOperation(operation) {
    attachmentOperations.delete(operation?.id);
  }

  function addPreparedAttachment(threadId, attachment, operation = null) {
    if (operation && (!isAttachmentOperationCurrent(operation) || operation.threadId !== threadId)) return false;
    const draft = getDraft(threadId);
    if (draft.attachments.length >= CHAT_ATTACHMENT_MAX_COUNT) return false;
    const key = chatAttachmentDuplicateKey(attachment);
    if (key && draft.attachments.some((row) => chatAttachmentDuplicateKey(row) === key)) return false;
    draft.attachments.push({ ...attachment });
    touch(draft);
    return true;
  }

  function removeAttachment(threadId, clientId) {
    const draft = getDraft(threadId);
    const next = draft.attachments.filter((row) => String(row.clientId || row.id || '') !== String(clientId));
    if (next.length === draft.attachments.length) return;
    draft.attachments = next;
    touch(draft);
  }

  function captureSubmission(threadId = state.threadId) {
    const draft = getDraft(threadId);
    return Object.freeze({
      threadId, draftRevision: draft.revision, draftGeneration: draft.generation, text: draft.text,
      attachments: Object.freeze(draft.attachments.map((row) => Object.freeze({ ...row })))
    });
  }

  function discardDraft(threadId = state.threadId) {
    const draft = getDraft(threadId);
    draft.text = '';
    draft.attachments = [];
    draft.selectionStart = 0;
    draft.selectionEnd = 0;
    draft.selectionDirection = 'none';
    draft.inputScrollTop = 0;
    draft.generation += 1;
    touch(draft);
    for (const operation of attachmentOperations.values()) {
      if (operation.threadId === threadId) attachmentOperations.delete(operation.id);
    }
  }

  function clearSubmittedDraft(threadId, expectedRevision) {
    if (getDraft(threadId).revision !== expectedRevision) return false;
    discardDraft(threadId);
    return true;
  }

  function hasDraft(threadId = state.threadId) {
    const draft = getDraft(threadId);
    return Boolean(draft.text.length || draft.attachments.length);
  }

  function listDraftThreads() {
    return Object.entries(state.chatDraftsByThreadId || {})
      .filter(([, draft]: any) => draft.text.length || draft.attachments.length)
      .map(([threadId, draft]: any) => ({
        threadId, messages: [], updatedAt: draft.updatedAt,
        draftTitle: (draft.text.trim().split('\n')[0] || draft.attachments[0]?.name || '새 대화').slice(0, 100)
      }));
  }

  function threadRows(threads, activeThreadId = state.threadId, activeMessages = []) {
    const rows = new Map((threads || []).map((row) => [row.threadId, row]));
    for (const draft of listDraftThreads()) {
      const existing: any = rows.get(draft.threadId);
      rows.set(draft.threadId, { ...draft, ...(existing || {}), draftTitle: draft.draftTitle });
    }
    if (activeThreadId && !rows.has(activeThreadId)) {
      rows.set(activeThreadId, { threadId: activeThreadId, messages: activeMessages, updatedAt: 0 });
    }
    return Array.from(rows.values());
  }

  function pruneEmptyThread(threadId, threads) {
    if (hasDraft(threadId) || (threads || []).some((row) => row.threadId === threadId)) return;
    delete state.chatDraftsByThreadId?.[threadId];
    delete state.chatThreadViewsByThreadId?.[threadId];
    delete state.chatNoticesByThreadId?.[threadId];
  }

  return {
    getDraft, getThreadView, updateText, updateSelection, beginAttachmentOperation,
    isAttachmentOperationCurrent, finishAttachmentOperation, addPreparedAttachment,
    removeAttachment, captureSubmission, discardDraft, clearSubmittedDraft,
    hasDraft, listDraftThreads, threadRows, pruneEmptyThread
  };
}

module.exports = { createChatComposerState };
