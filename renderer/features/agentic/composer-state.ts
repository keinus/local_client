const { CHAT_ATTACHMENT_MAX_COUNT, chatAttachmentDuplicateKey } = require('../../shared/attachments');

function createAgenticComposerState({ state, now = () => Date.now(), getAppApi, onStorageStatusChange }: any) {
  let activeKey = '';
  const keyFor = (workspaceId = state.agenticWorkspaceId, threadId = state.agenticThreadId) => JSON.stringify([String(workspaceId || ''), String(threadId || '')]);
  const activeThreads = new Map();
  const loadedWorkspaces = new Set();
  const pendingReads = new Set<{ workspaceId: string, accepted: any[] }>();
  const storedAttachments = new Map();
  const storageStates = new Map();
  const latestWrites = new Map();
  const writer = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let writeNumber = 0;
  let draftNumber = 0;

  function report(key, status) {
    if ((storageStates.get(key) || '') === status) return;
    if (status) storageStates.set(key, status);
    else storageStates.delete(key);
    onStorageStatusChange?.();
  }

  function storageStatus() {
    const workspaceId = state.agenticWorkspaceId;
    return [storageStates.get('read:' + workspaceId), storageStates.get('selection:' + workspaceId), storageStates.get(keyFor())].filter(Boolean).join(' · ');
  }

  async function write(key, input, onSuccess, pending = '', saved = '') {
    if (!getAppApi) return;
    const request = ++writeNumber;
    latestWrites.set(key, request);
    report(key, pending);
    try {
      await getAppApi().saveAgenticDraft(input);
      if (latestWrites.get(key) !== request) return;
      onSuccess?.();
      // Keep the status text stable while typing. Only the success label waits,
      // never the write, its acknowledgement, or an error.
      if (saved) {
        setTimeout(() => {
          if (latestWrites.get(key) === request) report(key, saved);
        }, 500);
      } else {
        report(key, '');
      }
    } catch {
      if (latestWrites.get(key) === request) {
        report(key, input.active ? '마지막 작업 위치를 저장하지 못했습니다.' : '초안을 저장하지 못했습니다. 창을 닫기 전에 입력을 복사해 주세요.');
      }
    }
  }

  function rememberThread(draft, edited = false) {
    const { workspaceId, threadId } = draft;
    if (!workspaceId || !threadId || activeThreads.get(workspaceId) === threadId) return;
    if (!edited && storageStates.has('read:' + workspaceId)) return;
    activeThreads.set(workspaceId, threadId);
    void write('selection:' + workspaceId, { workspaceId, threadId, active: true }, null);
  }

  function persist(draft) {
    const { workspaceId, threadId, text, attachments, model } = draft;
    if (!workspaceId || !threadId) return;
    const key = keyFor(workspaceId, threadId);
    if (key === activeKey) rememberThread(draft, true);
    // Ordered revisions let the main process clear earlier writes from this renderer even if an acknowledgement is late.
    const token = `${writer}/${String(++draftNumber).padStart(16, '0')}`;
    draft.token = token;
    const empty = !text && !attachments.length && !model;
    // Only send attachment bodies until the main process has saved this exact list.
    // Accepting an in-flight follow-up can remove the saved list before this new revision writes.
    const includeAttachments = draft.followUpSubmission || state.agenticFollowUpSubmission?.key === key || storedAttachments.get(key) !== attachments;
    const payload = { workspaceId, threadId, text, model, token, empty,
      ...(includeAttachments ? { attachments } : {}) };
    void write(key, payload, () => {
      draft.savedToken = empty ? '' : token;
      storedAttachments.set(key, attachments);
    }, '초안 저장 중…', empty ? '' : '초안 저장됨');
  }

  async function loadWorkspace(workspaceId) {
    if (!loadedWorkspaces.has(workspaceId) && getAppApi) {
      const read = { workspaceId, accepted: [] };
      pendingReads.add(read);
      try {
        const { activeThreadId, drafts } = await getAppApi().readAgenticDrafts({ workspaceId });
        if (!loadedWorkspaces.has(workspaceId)) {
          for (const row of drafts) {
            const key = keyFor(workspaceId, row.threadId);
            const draft = entry(key);
            if (draft.revision || read.accepted.some(event => matchesSubmittedDraft(row, event))) continue;
            Object.assign(draft, { text: row.text, model: row.model || '', token: row.token, savedToken: row.token, attachments: row.attachments, updatedAt: row.updatedAt,
              selectionStart: row.text.length, selectionEnd: row.text.length });
            if (key === activeKey) {
              state.agenticTaskDraft = draft.text;
              state.agenticAttachments = draft.attachments;
              state.agenticModel = draft.model;
            }
            storedAttachments.set(key, draft.attachments);
            storageStates.set(key, '초안 저장됨');
          }
          if (activeThreadId && !activeThreads.has(workspaceId)) activeThreads.set(workspaceId, activeThreadId);
          loadedWorkspaces.add(workspaceId);
          report('read:' + workspaceId, '');
        }
      } catch {
        report('read:' + workspaceId, '저장된 초안을 불러오지 못했습니다. 프로젝트를 다시 열어 주세요.');
        return activeThreads.get(workspaceId) || null;
      } finally {
        pendingReads.delete(read);
      }
    }
    return activeThreads.get(workspaceId) || '';
  }

  function entry(key) {
    const rows = state.agenticDraftsByContext || (state.agenticDraftsByContext = {});
    if (!Object.prototype.hasOwnProperty.call(rows, key)) {
      const [workspaceId, threadId] = JSON.parse(key);
      Object.defineProperty(rows, key, { enumerable: true, configurable: true, writable: true, value: {
        workspaceId, threadId, text: '', attachments: [], model: '', revision: 0, generation: 0, updatedAt: 0,
        attachmentPendingCount: 0, followUpSubmission: null,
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
    const changed = draft.text !== text || (draft.attachments !== attachments && (draft.attachments.length || attachments.length));
    draft.text = text;
    draft.attachments = attachments;
    if (changed) {
      draft.revision += 1;
      draft.updatedAt = now();
      persist(draft);
    }
    return draft;
  }

  function sync(remember = true) {
    const key = keyFor();
    if (!activeKey) {
      activeKey = key;
      const draft = captureProjection(key);
      if (remember) rememberThread(draft);
      return draft;
    }
    captureProjection(activeKey);
    if (key !== activeKey) {
      const draft = entry(key);
      state.agenticTaskDraft = draft.text;
      state.agenticAttachments = draft.attachments;
      state.agenticModel = draft.model;
      state.agenticAttachmentPendingCount = draft.attachmentPendingCount;
      state.agenticFollowUpSubmission = draft.followUpSubmission;
      activeKey = key;
      state.agenticAttachmentPanelOpen = false;
      state.agenticComposerNotice = '';
      if (remember) rememberThread(draft);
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

  function setModel(value) {
    const draft = sync();
    const model = String(value || '').trim();
    state.agenticModel = model;
    if (draft.model === model) return;
    draft.model = model;
    draft.revision += 1;
    draft.updatedAt = now();
    persist(draft);
  }

  function changeAttachmentPending(key, delta) {
    const draft = entry(key);
    draft.attachmentPendingCount = Math.max(0, draft.attachmentPendingCount + delta);
    if (key === activeKey) state.agenticAttachmentPendingCount = draft.attachmentPendingCount;
  }

  function setFollowUpSubmission(key, submission) {
    const draft = entry(key);
    draft.followUpSubmission = submission;
    if (key === activeKey) state.agenticFollowUpSubmission = submission;
  }

  function activate(threadId, workspaceId = state.agenticWorkspaceId, remember = true) {
    sync();
    state.agenticWorkspaceId = workspaceId;
    state.agenticThreadId = threadId;
    return sync(remember);
  }

  function snapshot() {
    const draft = sync();
    return Object.freeze({ key: activeKey, revision: draft.revision, draftToken: draft.token, savedDraftToken: draft.savedToken, text: draft.text, model: draft.model,
      attachments: Object.freeze(draft.attachments.map((row) => Object.freeze({ ...row }))) });
  }

  function clearSubmitted(submission, preserveModel = false) {
    sync();
    const draft = entry(submission.key);
    if (draft.revision !== submission.revision) return false;
    Object.assign(draft, { text: '', attachments: [], model: '', selectionStart: 0, selectionEnd: 0, selectionDirection: 'none', scrollTop: 0 });
    draft.revision += 1;
    draft.generation += 1;
    if (activeKey === submission.key) {
      state.agenticTaskDraft = '';
      state.agenticAttachments = draft.attachments;
    }
    // The main process deletes the matching token only after accepting this run.
    latestWrites.delete(submission.key);
    storedAttachments.delete(submission.key);
    report(submission.key, '');
    if (preserveModel && submission.model) {
      draft.model = submission.model;
      persist(draft);
    }
    return true;
  }

  function matchesSubmittedDraft(draft, { threadId, draftToken, savedDraftToken }) {
    if (draft.threadId !== threadId || !draft.token || !draftToken) return false;
    const firstWriterRevision = draftToken.replace(/\/\d{16}$/, '/');
    return draft.token === savedDraftToken || (draft.token >= firstWriterRevision && draft.token <= draftToken);
  }

  function acceptStoredDraft(event) {
    for (const read of pendingReads) {
      if (read.workspaceId === event.workspaceId) read.accepted.push(event);
    }
    const key = keyFor(event.workspaceId, event.threadId);
    const draft = state.agenticDraftsByContext?.[key];
    if (!draft || draft.revision || draft.attachmentPendingCount || !matchesSubmittedDraft(draft, event)) return false;
    return clearSubmitted({ key, revision: draft.revision });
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
    draft.model = submission.model || '';
    draft.attachments = submission.attachments.map((row) => ({ ...row }));
    draft.revision += 1;
    draft.updatedAt = now();
    persist(draft);
    if (activeKey === submission.key) {
      state.agenticTaskDraft = draft.text;
      state.agenticAttachments = draft.attachments;
      if (draft.model) state.agenticModel = draft.model;
    }
    return true;
  }

  function addAttachment(operation, attachment) {
    const draft = entry(operation.key);
    if (operation.generation !== draft.generation || draft.attachments.length >= CHAT_ATTACHMENT_MAX_COUNT) return false;
    const key = chatAttachmentDuplicateKey(attachment);
    if (key && draft.attachments.some((row) => chatAttachmentDuplicateKey(row) === key)) return false;
    draft.attachments = [...draft.attachments, attachment];
    if (activeKey === operation.key) state.agenticAttachments = draft.attachments;
    draft.revision += 1;
    draft.updatedAt = now();
    persist(draft);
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
      draft.workspaceId === String(state.agenticWorkspaceId || '') && (draft.text.length || draft.attachments.length || draft.model || draft.attachmentPendingCount)
    ));
  }

  return { keyFor, sync, capturePrompt, setText, setModel, activate, loadWorkspace, storageStatus, snapshot, clearSubmitted, restoreSubmitted, acceptStoredDraft,
    beginAttachment, addAttachment, removeAttachment, changeAttachmentPending, setFollowUpSubmission, listDrafts };
}

module.exports = { createAgenticComposerState };
