const { CHAT_ATTACHMENT_MAX_COUNT, chatAttachmentDuplicateKey } = require('../../shared/attachments');

function createAgenticComposerState({ state, now = () => Date.now() }) {
  let activeKey = '';
  const keyFor = (workspaceId = state.agenticWorkspaceId, threadId = state.agenticThreadId) => JSON.stringify([String(workspaceId || ''), String(threadId || '')]);

  function entry(key) {
    const rows = state.agenticDraftsByContext || (state.agenticDraftsByContext = {});
    if (!Object.prototype.hasOwnProperty.call(rows, key)) {
      const [workspaceId, threadId] = JSON.parse(key);
      Object.defineProperty(rows, key, { enumerable: true, configurable: true, writable: true, value: {
        workspaceId, threadId, text: '', attachments: [], revision: 0, generation: 0, updatedAt: 0,
        selectionStart: 0, selectionEnd: 0, selectionDirection: 'none', scrollTop: 0
      } });
    }
    return rows[key];
  }

  // These two public fields remain the active-draft projection for existing ports.
  function captureProjection(key) {
    const draft = entry(key);
    const text = String(state.agenticTaskDraft || '');
    const attachments = Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [];
    if (draft.text !== text || draft.attachments !== attachments) {
      draft.revision += 1;
      draft.updatedAt = now();
    }
    draft.text = text;
    draft.attachments = attachments;
    return draft;
  }

  function sync() {
    const key = keyFor();
    if (!activeKey) {
      activeKey = key;
      return captureProjection(key);
    }
    captureProjection(activeKey);
    if (key !== activeKey) {
      const draft = entry(key);
      state.agenticTaskDraft = draft.text;
      state.agenticAttachments = draft.attachments;
      activeKey = key;
      state.agenticComposerExpanded = false;
      state.agenticAttachmentPanelOpen = false;
      state.agenticComposerNotice = '';
    }
    return entry(key);
  }

  function capturePrompt(prompt) {
    const draft = sync();
    if (!prompt || prompt.dataset?.draftKey !== keyFor() || !prompt.clientHeight) return draft;
    state.agenticTaskDraft = String(prompt.value || '');
    captureProjection(activeKey);
    draft.selectionStart = prompt.selectionStart || 0;
    draft.selectionEnd = prompt.selectionEnd || 0;
    draft.selectionDirection = prompt.selectionDirection || 'none';
    draft.scrollTop = prompt.scrollTop || 0;
    return draft;
  }

  function setText(text) {
    sync();
    state.agenticTaskDraft = String(text || '');
    return captureProjection(activeKey);
  }

  function activate(threadId, workspaceId = state.agenticWorkspaceId) {
    sync();
    state.agenticWorkspaceId = workspaceId;
    state.agenticThreadId = threadId;
    return sync();
  }

  function snapshot() {
    const draft = sync();
    return Object.freeze({ key: activeKey, revision: draft.revision, text: draft.text,
      attachments: Object.freeze(draft.attachments.map((row) => Object.freeze({ ...row }))) });
  }

  function clearSubmitted(submission) {
    sync();
    const draft = entry(submission.key);
    if (draft.revision !== submission.revision) return false;
    Object.assign(draft, { text: '', attachments: [], selectionStart: 0, selectionEnd: 0, selectionDirection: 'none', scrollTop: 0 });
    draft.revision += 1;
    draft.generation += 1;
    if (activeKey === submission.key) {
      state.agenticTaskDraft = '';
      state.agenticAttachments = draft.attachments;
    }
    return true;
  }

  function beginAttachment() {
    const draft = sync();
    return { key: activeKey, generation: draft.generation };
  }

  function restoreSubmitted(submission) {
    sync();
    const draft = entry(submission.key);
    if (draft.revision !== submission.revision + 1 || draft.text || draft.attachments.length) return false;
    draft.text = submission.text;
    draft.attachments = submission.attachments.map((row) => ({ ...row }));
    draft.revision += 1;
    if (activeKey === submission.key) {
      state.agenticTaskDraft = draft.text;
      state.agenticAttachments = draft.attachments;
    }
    return true;
  }

  function addAttachment(operation, attachment) {
    const draft = entry(operation.key);
    if (operation.generation !== draft.generation || draft.attachments.length >= CHAT_ATTACHMENT_MAX_COUNT) return false;
    const key = chatAttachmentDuplicateKey(attachment);
    if (key && draft.attachments.some((row) => chatAttachmentDuplicateKey(row) === key)) return false;
    draft.attachments.push(attachment);
    draft.revision += 1;
    draft.updatedAt = now();
    return true;
  }

  function removeAttachment(id) {
    const draft = sync();
    state.agenticAttachments = draft.attachments.filter((row) => String(row.clientId || row.id || '') !== String(id));
    captureProjection(activeKey);
  }

  function listDrafts() {
    sync();
    return Object.values(state.agenticDraftsByContext || {}).filter((draft: any) => (
      draft.workspaceId === String(state.agenticWorkspaceId || '') && (draft.text.length || draft.attachments.length)
    ));
  }

  return { keyFor, sync, capturePrompt, setText, activate, snapshot, clearSubmitted, restoreSubmitted, beginAttachment, addAttachment, removeAttachment, listDrafts };
}

module.exports = { createAgenticComposerState };
