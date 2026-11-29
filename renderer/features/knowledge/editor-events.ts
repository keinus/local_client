function createKnowledgeEditorEvents({ host, document, state, library, actions }: any) {
  const {
    chipFieldLimitForId,
    chipFieldValuesFromId,
    clearEditorBaseline: clearWikiEditorBaseline,
    clearEditorMode: clearWikiEditorMode,
    confirmNavigation: confirmWikiNavigation,
    createDocument,
    deleteDocument,
    draftEditWithLlm: draftWikiEditWithLlm,
    isStackMode: isKnowledgeStackMode,
    loadDocument: loadWikiDocDetail,
    pathLayer: wikiPathLayer,
    renderChipItemsHtml,
    renderWorkbench: renderKnowledgeWorkbench,
    saveDocument,
    serializeDelimitedValues,
    setMobilePane: setKnowledgeMobilePane,
    showNotice: showIngestNotice,
    withUiBusy
  } = actions;

  function setEditorPropertiesOpen(open) {
    const editor = host.querySelector('.wiki-focused-editor');
    if (!editor) return;
    state.wikiEditorPropertiesOpen = Boolean(open);
    editor.dataset.propertiesOpen = String(Boolean(open));
    const properties = editor.querySelector('#wikiEditorProperties');
    properties.hidden = !open;
    const trigger = editor.querySelector('[data-wiki-editor-properties-toggle]');
    trigger.setAttribute('aria-expanded', String(Boolean(open)));
    if (open) {
      properties.scrollTop = 0;
      properties.querySelector('input')?.focus({ preventScroll: true });
    } else {
      trigger.focus({ preventScroll: true });
    }
  }

  function handleNewPageOrSchemaClick(event) {
    const wikiNewPageButton = event.target.closest('[data-wiki-new-page]');
    if (wikiNewPageButton) {
      if (actions.openWikiEditor) {void actions.openWikiEditor().catch((err) => showIngestNotice(err.message,'danger')); return true;}
      if (!confirmWikiNavigation('', { force: true })) return true;
      state.knowledgeTab = 'wiki';
      state.knowledgeSurface = 'editor';
      state.wikiEditorMode = 'create';
      state.wikiEditingPath = '';
      clearWikiEditorBaseline();
      state.wikiCreateDraft = {
        layer: 'wiki',
        type: 'concept',
        category: 'concept',
        path: 'wiki/',
        title: '',
        summary: '',
        tags: [],
        body_markdown: '# 새 Wiki\n\n',
        management_mode: 'human_curated',
        revision: 1
      };
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiEditSchemaButton = event.target.closest('[data-wiki-edit-schema]');
    if (wikiEditSchemaButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
      void withUiBusy(async () => {
        const schema = await loadWikiDocDetail('schema.md');
        if (!schema) throw new Error('schema.md를 찾을 수 없습니다.');
        state.knowledgeTab = 'wiki';
        state.knowledgeSurface = 'editor';
        state.wikiSelectedPath = 'schema.md';
        library.rememberSelection('schema.md', 'wiki');
        state.wikiEditorMode = 'edit';
        state.wikiEditingPath = 'schema.md';
        clearWikiEditorBaseline();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Schema 열기 실패: ${err.message}`, 'danger'));
      return true;
    }
    return false;
  }

  function handleAiEditClick(event) {
    const wikiAiEditButton = event.target.closest('[data-wiki-ai-edit]');
    if (wikiAiEditButton) {
      if (actions.openWikiEditor) {void actions.openWikiEditor(wikiAiEditButton.dataset.wikiAiEdit || '').catch((err) => showIngestNotice(err.message,'danger')); return true;}
      void draftWikiEditWithLlm(wikiAiEditButton.dataset.wikiAiEdit || '');
      return true;
    }
    return false;
  }

  function handleEditorClick(event) {
    if (event.target.closest('[data-wiki-editor-properties-toggle], [data-wiki-editor-properties-close]')) {
      setEditorPropertiesOpen(event.target.closest('[data-wiki-editor-properties-close]') ? false : !state.wikiEditorPropertiesOpen);
      return true;
    }

    const wikiEditDocButton = event.target.closest('[data-wiki-direct-edit], [data-wiki-edit-doc]');
    const historyButton=event.target.closest('[data-wiki-review-history]');
    if (historyButton) {void actions.openReviewHistory(historyButton.dataset.wikiReviewHistory).catch(err=>showIngestNotice(err.message,'danger'));return true;}
    if (wikiEditDocButton) {
      const docPath = wikiEditDocButton.dataset.wikiDirectEdit || wikiEditDocButton.dataset.wikiEditDoc || '';
      if (docPath.startsWith('wiki/') && actions.openWikiEditor) {void actions.openWikiEditor(docPath).catch((err) => showIngestNotice(err.message,'danger')); return true;}
      if (!confirmWikiNavigation(docPath)) return true;
      void withUiBusy(async () => {
        const detailDoc = await loadWikiDocDetail(docPath);
        if (!detailDoc || detailDoc.layer === 'raw') throw new Error('편집할 Wiki를 찾을 수 없습니다.');
        state.wikiSelectedPath = docPath;
        library.rememberSelection(docPath, detailDoc.layer || wikiPathLayer(docPath));
        state.knowledgeSurface = 'editor';
        state.wikiEditorMode = 'edit';
        state.wikiEditingPath = docPath;
        clearWikiEditorBaseline();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Wiki 편집 열기 실패: ${err.message}`, 'danger'));
      return true;
    }

    const wikiCancelEditButton = event.target.closest('[data-wiki-cancel-edit]');
    if (wikiCancelEditButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
      clearWikiEditorMode();
      state.knowledgeSurface = state.wikiSelectedPath ? 'reader' : 'catalog';
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiCreateDocButton = event.target.closest('[data-wiki-create-doc]');
    if (wikiCreateDocButton) {
      void createDocument();
      return true;
    }

    const wikiSaveDocButton = event.target.closest('[data-wiki-save-doc]');
    if (wikiSaveDocButton) {
      const docPath = wikiSaveDocButton.dataset.wikiSaveDoc || '';
      void saveDocument(docPath);
      return true;
    }
    const wikiDeleteDocButton = event.target.closest('[data-wiki-delete-doc]');
    if (wikiDeleteDocButton) {
      const docPath = wikiDeleteDocButton.dataset.wikiDeleteDoc || '';
      void deleteDocument(docPath);
      return true;
    }
    return false;
  }

  function handleRemoveChipClick(event) {
    const chipRemoveButton = event.target.closest('[data-chip-remove]');
    if (chipRemoveButton) {
      const targetId = chipRemoveButton.dataset.chipRemove || '';
      const value = chipRemoveButton.dataset.chipValue || '';
      const hidden = document.getElementById(targetId);
      if (!hidden) return true;
      const next = chipFieldValuesFromId(targetId, hidden.value).filter((item) => item !== value);
      hidden.value = serializeDelimitedValues(next, chipFieldLimitForId(targetId));
      const list = chipRemoveButton.closest('.knowledge-chip-shell')?.querySelector('.knowledge-chip-list');
      if (list) {
        list.innerHTML = renderChipItemsHtml(targetId, next);
      }
      return true;
    }
    return false;
  }

  return {
    setEditorPropertiesOpen,
    handleNewPageOrSchemaClick,
    handleAiEditClick,
    handleEditorClick,
    handleRemoveChipClick
  };
}

module.exports = { createKnowledgeEditorEvents };
