const { textHash } = require('./rich-import-assets');

function createKnowledgeImportDrafts({
  api, getDialog, getSession, getManualDraft, getInputDraft, currentItem,
  dirtyQuality, onSave, onQueueError, showError, updateStatus, updateQuality
}: any) {
  let pending = new Map<string, any>();
  let saving = null, timer = null, inputDirty = false;
  let storageError = '';
  const draftStorageKey = 'knowledge.wikiComposerDrafts.v1';
  function savedDrafts() {
    try {
      const value = JSON.parse(localStorage.getItem(draftStorageKey) || '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  function persistManual(remove = false) {
    const { manualDraft, instructions } = getManualDraft();
    if (!manualDraft) return;
    try {
      const drafts = savedDrafts();
      const doc = manualDraft.doc;
      const unchanged = doc && manualDraft.title === doc.title && manualDraft.body === doc.body_markdown
        && manualDraft.summary === (doc.summary || '') && JSON.stringify(manualDraft.tags) === JSON.stringify(doc.tags || []);
      remove ||= !instructions && (unchanged || (!doc && !manualDraft.title.trim() && !manualDraft.body.trim()));
      if (remove) delete drafts[manualDraft.key];
      else drafts[manualDraft.key] = {...manualDraft, instructions};
      localStorage.setItem(draftStorageKey, JSON.stringify(drafts));
      storageError = '';
    } catch { storageError = '초안을 자동 보관하지 못했습니다. 창을 닫기 전에 Wiki를 저장하세요.'; }
  }

  async function flush() {
    clearTimeout(timer);
    if (getManualDraft().manualDraft) { persistManual(); return; }
    if (saving) { await saving; if (pending.size || inputDirty) return flush(); return; }
    const inputSession = getSession();
    if (inputDirty && inputSession?.state === 'input_review') {
      inputDirty = false;
      saving = api().knowledgePatchInput({sessionId: inputSession.id, expectedRevision: inputSession.revision, ...getInputDraft()});
      try { onSave(await saving, false); }
      catch (err) {inputDirty = true; throw err;}
      finally {saving = null; updateStatus();}
      if (inputDirty) return flush();
    }
    if (!pending.size || getSession()?.state !== 'reviewing') return;
    const edits = pending; pending = new Map();
    saving = (async () => {
      const operations = [];
      for (const [itemId, fields] of edits) {
        const item = getSession().draft.items.find((row) => row.id === itemId);
        if (!item) continue;
        const {body, included, ...metadata} = fields;
        if (Object.keys(metadata).length) operations.push({type: 'metadata', itemId, ...metadata});
        if (body != null && body !== item.body) operations.push({type: 'body', itemId, body, expectedBodyHash: await textHash(item.body)});
        if (included != null) operations.push({type: 'included', itemId, included});
      }
      if (!operations.length) return;
      const session = getSession();
      const result = await api().knowledgePatchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision, operations});
      onSave(result, true);
      for (const itemId of edits.keys()) if (!pending.has(itemId)) dirtyQuality.delete(itemId);
    })();
    try { await saving; }
    catch (err) {
      for (const [itemId, fields] of edits) pending.set(itemId, {...fields, ...pending.get(itemId)});
      throw err;
    } finally {
      saving = null; updateStatus(); updateQuality();
      // Autosave must preserve the textarea's cursor, scroll and native undo stack.
      const session = getSession();
      getDialog()?.querySelectorAll('[data-rich-item]').forEach((button) => {
        const index = session?.draft?.items?.findIndex((item) => item.id === button.dataset.richItem);
        const label = button.querySelector('span');
        if (index >= 0 && label) label.textContent = (index + 1) + '. ' + session.draft.items[index].title;
      });
    }
    if (pending.size) return flush();
  }

  function queueEdit(field, value) {
    const item = currentItem();
    if (!item) return;
    pending.set(item.id, {...pending.get(item.id), [field]: value});
    if (field !== 'included') dirtyQuality.add(item.id);
    updateQuality();
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch(onQueueError); }, 500);
    updateStatus();
  }

  function scheduleInputSave() {
    inputDirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch(showError); }, 500);
  }

  return {
    savedDrafts, persistManual, flush, queueEdit, scheduleInputSave,
    resetInput() { inputDirty = false; },
    setItemEdits(id, fields) { pending.set(id, fields); },
    itemEdits(id) { return pending.get(id); },
    get saving() { return Boolean(saving || pending.size); },
    get storageError() { return storageError; }
  };
}

module.exports = { createKnowledgeImportDrafts };
