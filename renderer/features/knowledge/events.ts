const boundKnowledgeHosts = new WeakSet();

function bindKnowledgeEvents({ host, state, addData = {}, layout = {}, library = {}, catalog = {}, actions }: any = {}) {
  if (!host || boundKnowledgeHosts.has(host)) return false;
  const document = host.ownerDocument || globalThis.document;
  const resizeHost = document?.defaultView || globalThis.window;
  if (!document || !resizeHost) return false;
  const {
    applyChangeSet: applyWikiChangeSet,
    advanceAddData: advanceKnowledgeAddData,
    advanceKnowledgeAddData: legacyAdvanceKnowledgeAddData,
    bulkDeleteDocuments,
    bulkMoveDocuments,
    cancelJob,
    cancelMaterialize: cancelWikiMaterialize,
    changeSetCoverageBlockReason: wikiChangeSetCoverageBlockReason,
    chipFieldLimitForId,
    chipFieldValuesFromId,
    clearEditorBaseline: clearWikiEditorBaseline,
    clearEditorMode: clearWikiEditorMode,
    clearSearch,
    resetSearch,
    openReader: openKnowledgeReader,
    returnToCatalog: returnToKnowledgeCatalog,
    toggleFavorite: toggleWikiFavorite,
    captureCatalogReturnState,
    clearMoveSelection: clearWikiMoveSelection,
    collectChangeSetDraft: collectWikiChangeSetDraft,
    confirmNavigation: confirmWikiSourceNavigation,
    createChangeSetFromSource,
    createDocument,
    createFolder,
    createRawSource,
    deleteDocument,
    deleteFolder,
    docByPath: wikiDocByPath,
    draftEditWithLlm: draftWikiEditWithLlm,
    exportKbZip,
    findChangeSet: findWikiChangeSet,
    folderDraftTargetPath: wikiFolderDraftTargetPath,
    filteredPages: filteredWikiPages,
    pages: wikiPages,
    handleTreeScroll: handleKnowledgeTreeScroll,
    importKbZip,
    isSingleMaterializeChangeSet,
    isExplorerDrawerMode: isKnowledgeExplorerDrawerMode,
    isStackMode: isKnowledgeStackMode,
    loadDocument: loadWikiDocDetail,
    loadMoreFilterDocs: loadMoreWikiFilterDocs,
    loadMoreTreeDocs: loadMoreWikiTreeDocs,
    loadTreeChildren: loadWikiTreeChildren,
    materializeRawSource: materializeWikiRawSource,
    moveDocument,
    moveFolder,
    openAddDataResult: openKnowledgeAddDataResult,
    openChangeSet: openWikiChangeSet,
    openFolderDraft: openWikiFolderDraft,
    openFolderMoveDraft: openWikiFolderMoveDraft,
    parseDelimitedValues,
    parseTags,
    pathLayer: wikiPathLayer,
    refresh: refreshWikiState,
    refreshInputFocus: refreshKnowledgeInputFocus,
    restoreInputFocus: restoreKnowledgeInputFocus,
    rejectChangeSet: rejectWikiChangeSet,
    rememberEditorDraftFromForm: rememberWikiEditorDraftFromForm,
    rememberSourceDraft: rememberWikiSourceDraft,
    renameFolder,
    renderChangeSetPreview: renderWikiChangeSetPreview,
    renderChipItemsHtml,
    renderWorkbench: renderKnowledgeWorkbench,
    handoffToAssistant,
    reorderDocuments,
    runAction: runWikiAction,
    runLint: runWikiLint,
    saveDocument,
    saveMaterializedDocument,
    saveRawSource: saveWikiRawSourceEditor,
    selectionModeEnabled: wikiSelectionModeEnabled,
    serializeDelimitedValues,
    setChangeSetItemIncluded: setWikiChangeSetItemIncluded,
    setChangeSetOmissionAccepted: setWikiChangeSetOmissionAccepted,
    setMobilePane: setKnowledgeMobilePane,
    setMoveDocSelected: setWikiMoveDocSelected,
    showNotice: showIngestNotice,
    startMarkdownImport,
    selectImportFolder,
    submitAddData: submitKnowledgeAddData,
    submitKnowledgeAddData: legacySubmitKnowledgeAddData,
    syncLayout: syncWikiLayout,
    syncSourceDirtyUi: syncWikiSourceDirtyUi,
    treeLayer: wikiTreeLayer,
    updateRawBodySizeMeter: updateWikiRawBodySizeMeter,
    withUiBusy
  } = actions;
  let panelResizeState = null;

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

  function closeOrganizer() {
    const draft = state.knowledgeOrganizer;
    if (draft?.busy) return;
    state.knowledgeOrganizer = null;
    renderKnowledgeWorkbench();
    focusKnowledgeControlAfterRender(() => [...host.querySelectorAll('[data-knowledge-organize]')]
      .find((button) => button.dataset.knowledgeOrganize === draft?.path) || host.querySelector('#knowledgeCatalogTitle'));
  }

  async function submitOrganizer(mode, direction = 0) {
    const draft = state.knowledgeOrganizer;
    if (!draft || draft.busy) return;
    draft.busy = true;
    draft.message = '저장 중…';
    renderKnowledgeWorkbench();
    try {
      const out = await (mode === 'delete' ? deleteFolder(draft.path, 'wiki')
        : mode === 'reorder' ? actions.reorderOrganizer(direction) : actions.moveOrganizer());
      if (mode === 'delete') {
        draft.message = '';
        if (out) {
          draft.busy = false;
          closeOrganizer();
        }
        return;
      }
      if (out) {
        if (out.path) draft.path = out.path;
        draft.targetParentPath = catalog.collectionPathForDoc(draft);
        if (draft.kind === 'document' && mode === 'reorder') {
          state.wikiSortMode = 'sidebar';
          library.setCatalogSort?.('sidebar');
          if (state.knowledgeNavKey === 'recent') {
            state.knowledgeNavKey = 'collection';
            state.knowledgeActiveCollectionPath = draft.targetParentPath;
          }
        }
        if (mode === 'move') {
          (state.knowledgeCollapsedCollections || []).slice().forEach((path) => {
            if (path === 'wiki' || draft.path.startsWith(`${path}/`)) library.toggleCollection?.(path);
          });
        }
        draft.message = mode === 'reorder' ? '순서를 저장했습니다.' : '이동했습니다.';
      } else {
        draft.message = document.getElementById('ingestResultNotice')?.textContent || '저장하지 못했습니다. 다시 시도하세요.';
      }
    } catch (err) {
      draft.message = `저장하지 못했습니다: ${err.message}`;
    } finally {
      draft.busy = false;
      renderKnowledgeWorkbench();
    }
  }

  host.addEventListener('cancel', (event) => {
    if (!event.target.matches?.('[data-knowledge-organizer-dialog]')) return;
    event.preventDefault();
    closeOrganizer();
  }, true);

  host.addEventListener('change', (event) => {
    if (!event.target.matches?.('[data-knowledge-organizer-target]') || !state.knowledgeOrganizer || state.knowledgeOrganizer.busy) return;
    state.knowledgeOrganizer.targetParentPath = event.target.value;
    state.knowledgeOrganizer.message = '';
    renderKnowledgeWorkbench();
  });

  function trapAddDataFocus(event) {
    const layer = host.querySelector('[data-knowledge-add-data-layer]');
    if (!layer || event.key !== 'Tab') return false;
    const focusable = Array.from(layer.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
      .filter((element: any) => !element.hidden && element.getAttribute?.('tabindex') !== '-1' && (element.getClientRects?.().length || 0) > 0);
    if (!focusable.length) return false;
    const first: any = focusable[0];
    const last: any = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
      return true;
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
      return true;
    }
    return false;
  }

  function synchronizeAddDataChangeSetResult() {
    const flow = state.knowledgeAddData;
    if (!flow || flow.step !== 'wiki_review' || !flow.changeSetIds.length) return flow || null;
    const changeSets = flow.changeSetIds.map((id) => {
      const live = findWikiChangeSet(id);
      const result = flow.changeSetResults?.[id];
      return live || (result ? {
        id,
        status: result.status,
        items: result.paths.map((targetPath) => ({ targetPath }))
      } : null);
    }).filter(Boolean);
    const terminal = new Set(['applied', 'rejected']);
    if (!changeSets.length || changeSets.some((row) => !terminal.has(String(row.status || '').toLowerCase()))) return flow;
    const paths = changeSets.flatMap((row) => flow.changeSetResults?.[row.id]?.paths || []);
    const resultPaths = flow.error ? [...new Set([...(flow.resultPaths || []), ...paths])] : paths;
    return addData.markResult({ paths: resultPaths, error: flow.error });
  }

  const prepareCatalogResize = (resizer) => {
    const table = resizer.closest('table[data-catalog-sizing="fluid"]');
    if (!table) return;
    // Preserve the rendered widths when switching from a fluid table to a user resize.
    table.querySelectorAll('[data-knowledge-catalog-resize]').forEach((handle) => {
      const width = library.setCatalogColumnWidth(handle.dataset.knowledgeCatalogResize, handle.closest('th').getBoundingClientRect().width, { persist: false });
      handle.setAttribute('aria-valuenow', String(width));
      handle.setAttribute('aria-valuetext', `${width}픽셀`);
    });
    table.dataset.catalogSizing = 'fixed';
  };

  const applyPanelWidth = (resizer, width, options = {}) => {
    const columnId = resizer.dataset.knowledgeCatalogResize;
    if (columnId) {
      const nextWidth = library.setCatalogColumnWidth?.(columnId, width, options);
      const table = resizer.closest('table');
      const columns = library.catalogColumns?.() || [];
      if (table) {
        table.style.width = `${columns.reduce((sum, column) => sum + column.width, 0)}px`;
        columns.forEach((column) => {
          const col = table.querySelector(`[data-knowledge-catalog-column="${column.id}"]`);
          if (col) col.style.width = `${column.width}px`;
        });
      }
      resizer.setAttribute('aria-valuenow', String(nextWidth));
      resizer.setAttribute('aria-valuetext', `${nextWidth}픽셀`);
      return nextWidth;
    }
    const panel = resizer.dataset.knowledgeResizer;
    const min = Number(resizer.getAttribute('aria-valuemin'));
    const max = Number(resizer.getAttribute('aria-valuemax'));
    const nextWidth = layout.setPanelWidth?.(panel, Math.min(max, Math.max(min, width)), options);
    syncWikiLayout?.();
    return nextWidth;
  };

  const focusKnowledgeControlAfterRender = (findControl) => {
    const focus = () => findControl?.()?.focus();
    focus();
    resizeHost.requestAnimationFrame?.(() => {
      focus();
      resizeHost.requestAnimationFrame?.(focus);
    });
  };

  const focusDrawerTrigger = () => {
    focusKnowledgeControlAfterRender(() => host.querySelector('[data-wiki-toggle-document-info]'));
  };

  const focusAddDataControl = (findControl, fallbackSelector = '') => {
    focusKnowledgeControlAfterRender(() => {
      const layer = host.querySelector('[data-knowledge-add-data-layer]');
      if (!layer) return null;
      return findControl?.(layer)
        || (fallbackSelector ? layer.querySelector?.(fallbackSelector) : null)
        || layer.querySelector?.('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])');
    });
  };

  function syncAddDataInputs() {
    if (!state.knowledgeAddData?.open) return;
    const context = { existingSources: (state.wikiDocs || []).filter((row) => row.layer === 'raw') };
    const action = host.querySelector('[data-knowledge-add-data-next], [data-knowledge-submit-add-data]');
    if (action) action.disabled = !addData.canContinue?.(context);
    const hint = host.querySelector('[data-knowledge-add-data-action-hint]');
    if (hint) hint.textContent = addData.actionHint?.(addData.active(), context) || '';
    const count = host.querySelector('[data-knowledge-add-data-character-count]');
    if (count) count.textContent = `${addData.active().paste.bodyMarkdown.length.toLocaleString('ko-KR')}자`;
  }

  function readAddDataFiles(files) {
    const flow = addData.active();
    if (!files?.length || flow.readingFiles) return;
    const pending = addData.readFiles(files);
    renderKnowledgeWorkbench();
    void pending.then(() => {
      if (state.knowledgeAddData !== flow || !flow.open || flow.mode !== 'files') return;
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => layer.querySelector?.('[data-knowledge-add-data-files]'));
    });
  }

  function advanceAddDataWithFocus(action) {
    const pending = action?.();
    const focusStep = () => {
      if (state.knowledgeAddData?.open) focusAddDataControl((layer) => layer.querySelector?.('[data-knowledge-add-data-step-title]'));
    };
    focusStep();
    void Promise.resolve(pending).then(focusStep);
  }

  function returnFromKnowledgeReader() {
    if (state.view !== 'knowledge' && document.body?.dataset?.activeView !== 'knowledge') return false;
    if (state.knowledgeSurface !== 'reader' || state.knowledgeAddData?.open) return false;
    if (!confirmWikiSourceNavigation('', { force: true })) return true;
    const snapshot = returnToKnowledgeCatalog?.();
    clearWikiEditorMode();
    layout.toggleDocumentInfo?.(false);
    renderKnowledgeWorkbench();
    const restoreCatalogPosition = () => {
      const scroll = host.querySelector('.knowledge-catalog-scroll');
      if (scroll) {
        scroll.scrollTop = Math.max(0, Number(snapshot?.scrollTop || 0));
        scroll.scrollLeft = Math.max(0, Number(snapshot?.scrollLeft || 0));
      }
      const focusPath = String(snapshot?.focusedPath || '');
      const row = focusPath ? [...host.querySelectorAll('[data-wiki-catalog-open]')]
        .find((item) => String(item.dataset?.wikiCatalogOpen || '') === focusPath) : null;
      (row || host.querySelector('#knowledgeCatalogTitle'))?.focus?.({ preventScroll: true });
    };
    resizeHost.requestAnimationFrame?.(() => {
      restoreCatalogPosition();
      resizeHost.requestAnimationFrame?.(restoreCatalogPosition);
    });
    return true;
  }

  const handleReaderBackInput = (event) => {
    const keyboardBack = event.type === 'keydown'
      && (event.key === 'BrowserBack' || event.key === 'GoBack' || event.code === 'BrowserBack'
        || (event.altKey && (event.key === 'ArrowLeft' || event.code === 'ArrowLeft')));
    const mouseBack = (event.type === 'auxclick' || event.type === 'mousedown') && Number(event.button) === 3;
    if (!keyboardBack && !mouseBack) return;
    if (!returnFromKnowledgeReader()) return;
    event.preventDefault?.();
    event.stopPropagation?.();
  };

  const synchronizeWikiDocumentSearch = (input) => {
    const draft = String(input?.value || '');
    const query = draft.trim();
    if (query !== String(state.wikiDocSearch || '')) library.resetSearchSelection();
    state.wikiDocSearchDraft = draft;
    state.wikiDocSearch = query;
    return query;
  };

  const currentWikiSearchResults = (query) => {
    const sourceRows = typeof wikiPages === 'function' ? wikiPages() : null;
    const filtered = filteredWikiPages(sourceRows);
    return library.searchResultRows(catalog.rows?.(filtered) || filtered, query);
  };

  const revealKnowledgeCitationSource = (event) => {
    if (document.body?.dataset?.activeView !== 'knowledge' || state.knowledgeSurface !== 'reader') return;
    const citation = event?.detail?.citation && typeof event.detail.citation === 'object' ? event.detail.citation : null;
    const sourceUri = String(citation?.source_uri || '').trim();
    const sourcePath = String(citation?.wiki_path || (sourceUri.startsWith('wiki:') ? sourceUri.slice(5) : '')).trim();
    if (!sourcePath.startsWith('raw/')) return;
    const doc = wikiDocByPath(state.wikiSelectedPath);
    const sourceLinks = [
      ...(Array.isArray(doc?.source_links) ? doc.source_links : []),
      ...(Array.isArray(doc?.sourceLinks) ? doc.sourceLinks : [])
    ];
    const linked = sourceLinks.some((row) => String(row?.raw_path || row?.rawPath || row?.source_path || row?.sourcePath || '') === sourcePath);
    if (!linked) return;
    if (event.detail && typeof event.detail === 'object') event.detail.knowledgeHandled = true;
    event.preventDefault?.();
    event.stopImmediatePropagation?.();
    state.knowledgeReaderContextTab = 'sources';
    layout.toggleDocumentInfo?.(true);
    renderKnowledgeWorkbench();
    focusKnowledgeControlAfterRender(() => [...host.querySelectorAll('[data-wiki-open-source]')]
      .find((button) => String(button.dataset?.wikiOpenSource || '') === sourcePath));
  };

  boundKnowledgeHosts.add(host);
  resizeHost.addEventListener('chat:citation-click', revealKnowledgeCitationSource, true);
  resizeHost.addEventListener('app:navigate-back', returnFromKnowledgeReader);
  resizeHost.addEventListener('popstate', returnFromKnowledgeReader);
  resizeHost.addEventListener('keydown', handleReaderBackInput, true);
  resizeHost.addEventListener('auxclick', handleReaderBackInput, true);
  resizeHost.addEventListener('mousedown', handleReaderBackInput, true);
  host.addEventListener('scroll', handleKnowledgeTreeScroll, { passive: true, capture: true });
  host.addEventListener('scroll', (event) => {
    const catalogScroll = event.target.closest?.('.knowledge-catalog-scroll');
    if (catalogScroll) {
      state.knowledgeCatalogScrollTop = Math.max(0, Number(catalogScroll.scrollTop || 0));
      state.knowledgeCatalogScrollLeft = Math.max(0, Number(catalogScroll.scrollLeft || 0));
      return;
    }
    const reader = event.target.closest?.('.wiki-page-detail-layout');
    if (!reader) return;
    const path = reader.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || state.wikiSelectedPath;
    library.rememberReaderScroll(path, reader.scrollTop);
  }, true);
  host.addEventListener('pointerdown', (event) => {
    const resizer = event.target.closest?.('[data-knowledge-resizer], [data-knowledge-catalog-resize]');
    if (!resizer || resizer.hidden || event.button !== 0) return;
    event.preventDefault();
    prepareCatalogResize(resizer);
    resizer.focus();
    panelResizeState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: Number(resizer.getAttribute('aria-valuenow')),
      direction: resizer.dataset.knowledgeResizer === 'context' ? -1 : 1,
      target: resizer
    };
    resizer.setPointerCapture?.(event.pointerId);
    resizer.classList.add('is-resizing');
    document.documentElement.classList.add('knowledge-panel-resizing');
  });
  resizeHost.addEventListener('pointermove', (event) => {
    if (!panelResizeState || event.pointerId !== panelResizeState.pointerId) return;
    applyPanelWidth(panelResizeState.target, panelResizeState.startWidth + (event.clientX - panelResizeState.startX) * panelResizeState.direction, { persist: false });
  });
  const finishPanelResize = (event = {}) => {
    if (!panelResizeState || (event.pointerId != null && event.pointerId !== panelResizeState.pointerId)) return;
    const { target, pointerId } = panelResizeState;
    panelResizeState = null;
    if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
    applyPanelWidth(target, Number(target.getAttribute('aria-valuenow')));
    target.classList.remove('is-resizing');
    document.documentElement.classList.remove('knowledge-panel-resizing');
  };
  resizeHost.addEventListener('pointerup', finishPanelResize);
  resizeHost.addEventListener('pointercancel', finishPanelResize);
  resizeHost.addEventListener('blur', finishPanelResize);
  host.addEventListener('lostpointercapture', finishPanelResize);
  host.addEventListener('dblclick', (event) => {
    const resizer = event.target.closest?.('[data-knowledge-resizer], [data-knowledge-catalog-resize]');
    if (!resizer || resizer.hidden) return;
    event.preventDefault();
    if (resizer.dataset.knowledgeCatalogResize) {
      const width = library.resetCatalogColumnWidth?.(resizer.dataset.knowledgeCatalogResize);
      applyPanelWidth(resizer, width, { persist: false });
    } else {
      layout.resetPanelWidth?.(resizer.dataset.knowledgeResizer);
      syncWikiLayout?.();
    }
  });
  host.addEventListener('toggle', (event) => {
    const menu = event.target?.closest?.('.wiki-tree-action-menu');
    if (!menu?.open) return;
    host.querySelectorAll('.wiki-tree-action-menu[open]').forEach((other) => {
      if (other !== menu) other.open = false;
    });
  }, true);
  host.addEventListener('input', (event) => {
    if (event.target.matches?.('[data-knowledge-query-draft]')) {
      state.knowledgeQueryDraft = String(event.target.value || '');
      return;
    }
    if (event.target.matches?.('[data-knowledge-add-data-combined-title]')) {
      addData.setCombinedTitle(event.target.value);
      syncAddDataInputs();
      return;
    }
    if (event.target.matches?.(
      '[data-knowledge-add-data-paste-title], [data-knowledge-add-data-paste-tags], [data-knowledge-add-data-paste-body]'
    )) {
      const title = host.querySelector('[data-knowledge-add-data-paste-title]')?.value || '';
      const tags = host.querySelector('[data-knowledge-add-data-paste-tags]')?.value || '';
      const bodyMarkdown = host.querySelector('[data-knowledge-add-data-paste-body]')?.value || '';
      addData.setPasteDraft({ title, tags: parseTags(tags), bodyMarkdown });
      syncAddDataInputs();
      return;
    }
    if (event.target.id === 'wikiFolderDraftName') {
      state.wikiFolderDraft = {
        ...(state.wikiFolderDraft || {}),
        name: event.target.value || ''
      };
      const target = document.getElementById('wikiFolderDraftTargetPath');
      if (target) target.value = wikiFolderDraftTargetPath(state.wikiFolderDraft);
      return;
    }
    const changeSetEditor = event.target.closest?.('[data-wiki-change-set-editor]');
    if (changeSetEditor && event.target.matches?.(
      '[data-wiki-change-set-title], [data-wiki-change-set-summary], [data-wiki-change-set-tags], [data-wiki-change-set-body]'
    )) {
      collectWikiChangeSetDraft(changeSetEditor.dataset.wikiChangeSetEditor || '');
      if (event.target.matches('[data-wiki-change-set-body]')) {
        renderWikiChangeSetPreview(changeSetEditor.querySelector('[data-wiki-change-set-preview]'));
      }
      return;
    }
    if (event.target.matches?.('[data-wiki-source-body], #wikiDetailBody, #wikiRawBody')) {
      updateWikiRawBodySizeMeter(event.target);
    }
    const sourceBodyEditor = event.target.closest?.('[data-wiki-source-body]');
    if (sourceBodyEditor) {
      const rawPath = String(sourceBodyEditor.dataset.wikiSourceBody || '').trim();
      rememberWikiSourceDraft(rawPath, sourceBodyEditor.value || '');
      syncWikiSourceDirtyUi(rawPath);
    } else if (event.target.id === 'wikiDetailBody') {
      const editingDoc = wikiDocByPath(state.wikiEditingPath || state.wikiSelectedPath);
      if (editingDoc?.layer === 'raw' && editingDoc?.path) {
        rememberWikiSourceDraft(editingDoc.path, event.target.value || '');
        syncWikiSourceDirtyUi(editingDoc.path);
      }
    }
    if (event.target.matches?.('[id^="wikiDetail"]')) rememberWikiEditorDraftFromForm();
    const wikiSearchInput = event.target.matches?.('[data-wiki-search-input]');
    if (wikiSearchInput) {
      state.wikiDocSearchDraft = event.target.value || '';
      const clearButton = host.querySelector('[data-knowledge-search-clear]');
      if (clearButton) clearButton.hidden = !state.wikiDocSearch && !state.wikiDocSearchDraft;
      library.resetSearchSelection();
      event.target.removeAttribute?.('aria-activedescendant');
      host.querySelectorAll('.knowledge-catalog-row.active, .wiki-search-result.active').forEach((row) => {
        row.classList.remove('active');
        row.setAttribute('aria-selected', 'false');
      });
      return;
    }
    const wikiFieldMap = {
      wikiRawSearch: 'wikiRawSearchDraft',
      wikiSearchScope: 'wikiSearchScope',
      wikiCategoryFilter: 'wikiCategoryFilter',
      wikiSourceFilter: 'wikiSourceFilter',
      wikiSortMode: 'wikiSortMode',
      wikiRawTitle: 'wikiRawTitle',
      wikiRawTags: 'wikiRawTags',
      wikiRawSummary: 'wikiRawSummary',
      wikiRawBody: 'wikiRawBody',
      wikiImportFolderPath: 'wikiImportFolderPath',
      wikiImportTargetPath: 'wikiImportTargetPath'
    };
    const wikiStateKey = wikiFieldMap[event.target.id];
    if (wikiStateKey) {
      state[wikiStateKey] = event.target.value || '';
      if (event.target.id === 'wikiImportTargetPath') syncAddDataInputs();
      if (['wikiRawSearch', 'wikiSearchScope', 'wikiCategoryFilter', 'wikiSourceFilter', 'wikiSortMode'].includes(wikiStateKey)) {
        renderKnowledgeWorkbench();
      }
      return;
    }
  });

  host.addEventListener('change', (event) => {
    if (event.target.matches?.('[data-knowledge-add-data-files]')) {
      readAddDataFiles(event.target.files);
      return;
    }
    if (event.target.matches?.('[id^="wikiDetail"]')) rememberWikiEditorDraftFromForm();
    if (![
      'wikiSearchScope',
      'wikiCategoryFilter',
      'wikiSourceFilter',
      'wikiSortMode',
      'wikiImportTargetMode',
      'wikiImportConflictPolicy'
    ].includes(event.target.id)) return;
    if (event.target.id === 'wikiSearchScope') state.wikiSearchScope = event.target.value || 'all';
    if (event.target.id === 'wikiCategoryFilter') state.wikiCategoryFilter = event.target.value || 'all';
    if (event.target.id === 'wikiSourceFilter') state.wikiSourceFilter = event.target.value || 'all';
    if (event.target.id === 'wikiSortMode') {
      state.wikiSortMode = event.target.value || 'sidebar';
      library.setCatalogSort?.(state.wikiSortMode);
    }
    if (event.target.id === 'wikiImportTargetMode') state.wikiImportTargetMode = event.target.value || 'folder_name';
    if (event.target.id === 'wikiImportConflictPolicy') state.wikiImportConflictPolicy = event.target.value || 'skip';
    if (['wikiSearchScope', 'wikiCategoryFilter', 'wikiSourceFilter', 'wikiSortMode'].includes(event.target.id)) {
      state.wikiSelectedPath = '';
      if (state.knowledgeTab === 'wiki') state.knowledgeSurface = 'catalog';
    }
    renderKnowledgeWorkbench();
    if (state.knowledgeAddData?.open && ['wikiImportTargetMode', 'wikiImportConflictPolicy'].includes(event.target.id)) {
      focusAddDataControl((layer) => layer.querySelector?.(`#${event.target.id}`));
    }
  });

  host.addEventListener('dragover', (event) => {
    if (!state.knowledgeAddData?.open || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
    event.preventDefault();
    const zone = event.target.closest?.('[data-knowledge-add-data-dropzone]');
    event.dataTransfer.dropEffect = zone && !state.knowledgeAddData.readingFiles ? 'copy' : 'none';
    zone?.classList.toggle('is-dragover', !state.knowledgeAddData.readingFiles);
  });

  host.addEventListener('dragleave', (event) => {
    const zone = event.target.closest?.('[data-knowledge-add-data-dropzone]');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('is-dragover');
  });

  host.addEventListener('drop', (event) => {
    if (!state.knowledgeAddData?.open || !event.dataTransfer?.files?.length) return;
    event.preventDefault();
    const zone = event.target.closest?.('[data-knowledge-add-data-dropzone]');
    zone?.classList.remove('is-dragover');
    if (zone && state.knowledgeAddData.step === 'select' && state.knowledgeAddData.mode === 'files') readAddDataFiles(event.dataTransfer.files);
  });

  host.addEventListener('change', (event) => {
    const omissionCheckbox = event.target.closest?.('[data-wiki-coverage-omission]');
    if (omissionCheckbox) {
      const changeSet = findWikiChangeSet(omissionCheckbox.dataset.wikiChangeSetId || '');
      if (!changeSet || isSingleMaterializeChangeSet(changeSet)) return;
      state.wikiChangeSetAcceptedOmissionsById = setWikiChangeSetOmissionAccepted(
        state.wikiChangeSetAcceptedOmissionsById,
        changeSet,
        omissionCheckbox.dataset.wikiCoverageOmission || '',
        omissionCheckbox.checked
      );
      omissionCheckbox.closest('.wiki-coverage-omission')?.classList.toggle('accepted', omissionCheckbox.checked);
      const review = omissionCheckbox.closest('[data-wiki-change-set-review]');
      const applyButton = review?.querySelector('[data-wiki-apply-change-set]');
      const footerCopy = review?.querySelector('.wiki-change-set-footer .panel-copy');
      const status = String(changeSet.status || 'draft').toLowerCase();
      const coverageBlockReason = wikiChangeSetCoverageBlockReason(changeSet, {
        includedById: state.wikiChangeSetIncludedById,
        acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
      });
      if (applyButton) {
        applyButton.disabled = status === 'conflict' || Boolean(coverageBlockReason);
        applyButton.textContent = status === 'conflict' ? '새 초안 필요' : coverageBlockReason ? '검토 완료 필요' : '변경 적용';
      }
      if (footerCopy && status !== 'conflict') {
        footerCopy.textContent = coverageBlockReason || '원본 반영 검사를 통과한 선택 문서만 원자적으로 적용합니다.';
      }
      return;
    }
    const changeSetCheckbox = event.target.closest?.('[data-wiki-change-set-include]');
    if (!changeSetCheckbox) return;
    const changeSet = findWikiChangeSet(changeSetCheckbox.dataset.wikiChangeSetId || '');
    if (!changeSet || isSingleMaterializeChangeSet(changeSet)) return;
    state.wikiChangeSetIncludedById = setWikiChangeSetItemIncluded(
      state.wikiChangeSetIncludedById,
      changeSet,
      changeSetCheckbox.dataset.wikiChangeSetInclude || '',
      changeSetCheckbox.checked
    );
    renderKnowledgeWorkbench();
  });

  host.addEventListener('change', (event) => {
    const select = event.target.closest('[data-wiki-linked-page-select]');
    if (!select) return;
    const wikiPath = String(select.value || '').trim();
    if (!wikiPath) return;
    if (!confirmWikiSourceNavigation(wikiPath)) {
      select.value = '';
      return;
    }
    state.knowledgeTab = 'wiki';
    state.wikiSelectedPath = wikiPath;
    library.rememberSelection(wikiPath, 'wiki');
    clearWikiEditorMode();
    if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
    renderKnowledgeWorkbench();
    void loadWikiDocDetail(wikiPath)
      .catch(() => null)
      .then(() => renderKnowledgeWorkbench());
  });

  host.addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-wiki-select-move-doc]');
    if (checkbox) {
      setWikiMoveDocSelected(checkbox.dataset.wikiSelectMoveDoc || '', checkbox.checked);
      renderKnowledgeWorkbench();
      return;
    }
    const bulkTarget = event.target.closest('[data-wiki-bulk-move-target]');
    if (bulkTarget) {
      const layer = wikiTreeLayer(bulkTarget.dataset.wikiBulkMoveTarget || state.knowledgeTab);
      state.wikiBulkMoveTargetByLayer = {
        ...(state.wikiBulkMoveTargetByLayer || {}),
        [layer]: String(bulkTarget.value || layer).trim() || layer
      };
      renderKnowledgeWorkbench();
      return;
    }
    const folderMoveTarget = event.target.closest('[data-wiki-folder-move-target]');
    if (folderMoveTarget && state.wikiFolderMoveDraft) {
      state.wikiFolderMoveDraft = {
        ...state.wikiFolderMoveDraft,
        targetParentPath: String(folderMoveTarget.value || state.wikiFolderMoveDraft.layer || 'wiki').trim()
      };
      renderKnowledgeWorkbench();
    }
  });

  host.addEventListener('change', (event) => {
    const select = event.target.closest('[data-wiki-move-doc-folder]');
    if (!select) return;
    const docPath = select.dataset.wikiMoveDocFolder || '';
    const folderPath = String(select.value || '').trim();
    const doc = wikiDocByPath(docPath);
    if (!doc || !folderPath) return;
    void moveDocument(docPath, folderPath);
  });

  host.addEventListener('keydown', (event) => {
    if (state.knowledgeOrganizer) return;
    if (state.knowledgeAddData?.open) {
      if (trapAddDataFocus(event)) return;
      const modeButton = event.target.closest?.('[data-knowledge-add-data-mode]');
      if (modeButton && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const modes = [...host.querySelectorAll('[data-knowledge-add-data-mode]')];
        const index = modes.indexOf(modeButton);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? modes.length - 1 : (index + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) + modes.length) % modes.length;
        modes[next]?.click();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        const returnSelector = addData.active().returnFocusSelector;
        addData.close();
        renderKnowledgeWorkbench();
        resizeHost.requestAnimationFrame?.(() => host.querySelector(returnSelector)?.focus());
        return;
      }
    }
    if (event.key === 'Escape' && state.wikiEditorPropertiesOpen && event.target.closest?.('.wiki-editor-properties')) {
      event.preventDefault();
      setEditorPropertiesOpen(false);
      return;
    }
    if (event.key === 'Escape' && state.wikiDocumentInfoDrawerOpen) {
      event.preventDefault();
      layout.closeOverlays?.();
      renderKnowledgeWorkbench();
      focusDrawerTrigger();
      return;
    }
    if (event.key === 'Escape' && isKnowledgeExplorerDrawerMode() && state.wikiExplorerDrawerOpen) {
      event.preventDefault();
      layout.toggleExplorerDrawer?.(false);
      renderKnowledgeWorkbench();
      resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
      return;
    }
    const knowledgeTab = event.target.closest?.('[data-knowledge-tab]');
    if (knowledgeTab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      const tabs = Array.from(host.querySelectorAll('[data-knowledge-tab]'));
      const currentIndex = tabs.indexOf(knowledgeTab);
      if (currentIndex >= 0 && tabs.length) {
        event.preventDefault();
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        tabs[nextIndex]?.focus();
      }
      return;
    }
    const panelResizer = event.target.closest?.('[data-knowledge-resizer], [data-knowledge-catalog-resize]');
    if (panelResizer && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      prepareCatalogResize(panelResizer);
      const direction = panelResizer.dataset.knowledgeResizer === 'context' ? -1 : 1;
      const delta = (event.key === 'ArrowRight' ? 16 : -16) * direction;
      const width = event.key === 'Home' ? Number(panelResizer.getAttribute('aria-valuemin'))
        : event.key === 'End' ? Number(panelResizer.getAttribute('aria-valuemax'))
          : Number(panelResizer.getAttribute('aria-valuenow')) + delta;
      applyPanelWidth(panelResizer, width);
      return;
    }
    const wikiSearchInput = event.target.matches?.('[data-wiki-search-input]');
    const searchInputId = event.target.id || 'wikiDocSearch';
    if (wikiSearchInput && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      const query = String(state.wikiDocSearch || '');
      if (!query || String(event.target.value || '').trim() !== query || state.knowledgeSurface !== 'catalog') return;
      event.preventDefault();
      const results = currentWikiSearchResults(query);
      library.moveSearchSelection(results, event.key === 'ArrowUp' ? -1 : 1);
      renderKnowledgeWorkbench();
      restoreKnowledgeInputFocus(searchInputId, { preserveSelection: true });
      return;
    }
    if (wikiSearchInput && event.key === 'Escape' && (state.wikiDocSearch || state.wikiDocSearchDraft)) {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      clearSearch();
      restoreKnowledgeInputFocus(searchInputId);
      return;
    }
    if (wikiSearchInput && event.key === 'Enter') {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      const openSelectedResult = state.knowledgeSurface === 'catalog'
        && String(event.target.value || '').trim() === String(state.wikiDocSearch || '')
        && state.wikiSearchActiveIndex >= 0;
      if (['edit', 'create'].includes(state.wikiEditorMode)) {
        if (!confirmWikiSourceNavigation('', { force: true })) return;
        clearWikiEditorMode();
      }
      const query = synchronizeWikiDocumentSearch(event.target);
      const results = currentWikiSearchResults(query);
      const target = openSelectedResult ? results[state.wikiSearchActiveIndex]?.row : null;
      if (target?.path) {
        const scrollTop = host.querySelector('.knowledge-catalog-scroll')?.scrollTop || state.knowledgeCatalogScrollTop || 0;
        openKnowledgeReader?.(target.path, { capture: true, scrollTop, focusedPath: target.path });
        state.wikiDocLoadingPath = state.wikiDocDetails?.[target.path] ? '' : target.path;
        layout.toggleExplorerDrawer?.(false);
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
        void loadWikiDocDetail(target.path).finally(() => renderKnowledgeWorkbench());
      } else {
        state.knowledgeSurface = 'catalog';
        library.resetSearchSelection();
        state.knowledgeCatalogScrollTop = 0;
        const scroll = host.querySelector('.knowledge-catalog-scroll');
        if (scroll) scroll.scrollTop = 0;
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
        restoreKnowledgeInputFocus(searchInputId);
      }
      return;
    }
    const catalogRow = event.target.closest?.('[data-wiki-catalog-open]');
    if (catalogRow && event.target === catalogRow && ['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      catalogRow.click();
      return;
    }
    const contextTab = event.target.closest?.('[data-knowledge-context-tab]');
    if (contextTab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      const tabs = [...host.querySelectorAll('[data-knowledge-context-tab]')];
      const currentIndex = tabs.indexOf(contextTab);
      if (currentIndex >= 0 && tabs.length) {
        event.preventDefault();
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        tabs[nextIndex]?.focus();
        tabs[nextIndex]?.click();
      }
      return;
    }
    if (event.target.id === 'wikiRawSearch' && event.key === 'Enter') {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      const draftKey = 'wikiRawSearchDraft';
      const searchKey = 'wikiRawSearch';
      state[draftKey] = event.target.value || '';
      state[searchKey] = state[draftKey];
      state.wikiSelectedPath = '';
      renderKnowledgeWorkbench();
      restoreKnowledgeInputFocus(event.target.id);
      return;
    }
    if (event.target.id === 'wikiFolderDraftName') {
      if (event.key === 'Enter') {
        event.preventDefault();
        document.querySelector('[data-wiki-folder-draft-save]')?.click();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        document.querySelector('[data-wiki-folder-draft-cancel]')?.click();
      }
      return;
    }
    const treeItem = event.target.closest?.('.wiki-tree-list [role="treeitem"]');
    if (treeItem) {
      const tree = treeItem.closest('.wiki-tree-list');
      const visibleItems = [...(tree?.querySelectorAll('[role="treeitem"]') || [])]
        .filter((item) => item.getClientRects().length > 0);
      const index = visibleItems.indexOf(treeItem);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? visibleItems.length - 1
            : Math.max(0, Math.min(visibleItems.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        visibleItems[nextIndex]?.focus();
        return;
      }
      if (event.key === 'ArrowRight' && treeItem.matches('[data-wiki-toggle-tree]')) {
        event.preventDefault();
        if (treeItem.getAttribute('aria-expanded') === 'false') {
          treeItem.click();
        } else {
          treeItem.closest('.wiki-tree-folder')?.querySelector('.wiki-tree-children [role="treeitem"]')?.focus();
        }
        return;
      }
      if (event.key === 'ArrowLeft' && treeItem.matches('[data-wiki-toggle-tree]')) {
        event.preventDefault();
        if (treeItem.getAttribute('aria-expanded') === 'true') {
          treeItem.click();
        } else {
          treeItem.closest('.wiki-tree-children')?.closest('.wiki-tree-folder')?.querySelector(':scope > .wiki-tree-folder-head')?.focus();
        }
        return;
      }
    }
    const editor = event.target.closest('.knowledge-chip-editor');
    if (!editor) return;
    if (event.key !== 'Enter' && event.key !== ',') return;
    event.preventDefault();
    const targetId = editor.dataset.chipEditorFor || '';
    const hidden = document.getElementById(targetId);
    if (!hidden) return;
    const next = parseDelimitedValues(`${hidden.value},${editor.value}`, chipFieldLimitForId(targetId));
    hidden.value = serializeDelimitedValues(next, chipFieldLimitForId(targetId));
    const list = editor.closest('.knowledge-chip-shell')?.querySelector('.knowledge-chip-list');
    if (list) {
      list.innerHTML = renderChipItemsHtml(targetId, next);
    }
    editor.value = '';
  });

  host.addEventListener('focusout', (event) => {
    const editor = event.target.closest('.knowledge-chip-editor');
    if (!editor || !editor.value.trim()) return;
    const targetId = editor.dataset.chipEditorFor || '';
    const hidden = document.getElementById(targetId);
    if (!hidden) return;
    const next = parseDelimitedValues(`${hidden.value},${editor.value}`, chipFieldLimitForId(targetId));
    hidden.value = serializeDelimitedValues(next, chipFieldLimitForId(targetId));
    const list = editor.closest('.knowledge-chip-shell')?.querySelector('.knowledge-chip-list');
    if (list) {
      list.innerHTML = renderChipItemsHtml(targetId, next);
    }
    editor.value = '';
  });

  host.addEventListener('click', (event) => {
    if (event.target.closest('[data-knowledge-catalog-resize]')) return;
    const sortButton = event.target.closest('[data-knowledge-catalog-sort]');
    if (sortButton) {
      const column = sortButton.dataset.knowledgeCatalogSort;
      const current = library.catalogSort?.();
      library.setCatalogSort?.(column, current?.column === column ? (current.direction === 'asc' ? 'desc' : 'asc') : '');
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector(`[data-knowledge-catalog-sort="${column}"]`));
      return;
    }
    const collectionToggle = event.target.closest('[data-knowledge-toggle-collection]');
    if (collectionToggle) {
      const path = collectionToggle.dataset.knowledgeToggleCollection;
      library.toggleCollection?.(path);
      if (path !== 'wiki' && state.wikiTreeCollapsedPaths?.[path] === false) {
        void loadWikiTreeChildren('wiki', path).catch((err) => showIngestNotice(`컬렉션 불러오기 실패: ${err.message}`, 'danger'));
      }
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => [...host.querySelectorAll('[data-knowledge-toggle-collection]')]
        .find((button) => button.dataset.knowledgeToggleCollection === path));
      return;
    }
    const organizeButton = event.target.closest('[data-knowledge-organize]');
    if (organizeButton) {
      event.preventDefault();
      event.stopPropagation();
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      const path = organizeButton.dataset.knowledgeOrganize;
      state.knowledgeOrganizer = {
        kind: organizeButton.dataset.knowledgeOrganizeKind,
        path,
        targetParentPath: catalog.collectionPathForDoc({ path })
      };
      renderKnowledgeWorkbench();
      void actions.loadCollectionTargets?.().catch((err) => showIngestNotice(`컬렉션 불러오기 실패: ${err.message}`, 'danger'));
      return;
    }
    if (event.target.closest('[data-knowledge-organizer-close]')) {
      closeOrganizer();
      return;
    }
    const reorderButton = event.target.closest('[data-knowledge-organizer-reorder]');
    if (reorderButton) {
      void submitOrganizer('reorder', Number(reorderButton.dataset.knowledgeOrganizerReorder));
      return;
    }
    if (event.target.closest('[data-knowledge-organizer-move]')) {
      void submitOrganizer('move');
      return;
    }
    if (event.target.closest('[data-knowledge-organizer-delete]')) {
      if (state.knowledgeOrganizer?.kind === 'collection') void submitOrganizer('delete');
      return;
    }
    if (event.target.closest('[data-knowledge-organizer-dialog]')) return;
    if (!event.target.closest?.('.wiki-tree-action-menu')) {
      host.querySelectorAll('.wiki-tree-action-menu[open]').forEach((menu) => {
        menu.open = false;
      });
    }
    if (!event.target.closest?.('.wiki-reader-more-actions')) {
      host.querySelectorAll('.wiki-reader-more-actions[open]').forEach((menu) => {
        menu.open = false;
      });
    }
    const favoriteButton = event.target.closest('[data-wiki-toggle-favorite]');
    if (favoriteButton) {
      event.preventDefault();
      event.stopPropagation();
      const favoritePath = favoriteButton.dataset.wikiToggleFavorite || '';
      toggleWikiFavorite?.(favoritePath);
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => [...host.querySelectorAll('[data-wiki-toggle-favorite]')]
        .find((button) => String(button.dataset?.wikiToggleFavorite || '') === favoritePath));
      return;
    }
    const navButton = event.target.closest('[data-knowledge-nav]');
    if (navButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      resetSearch?.();
      state.knowledgeTab = 'wiki';
      state.knowledgeNavKey = navButton.dataset.knowledgeNav || 'all';
      state.knowledgeActiveCollectionPath = '';
      state.knowledgeSurface = 'catalog';
      state.knowledgeCatalogScrollTop = 0;
      clearWikiEditorMode();
      layout.toggleDocumentInfo?.(false);
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector('#knowledgeCatalogTitle'));
      return;
    }
    const collectionButton = event.target.closest('[data-knowledge-collection]');
    if (collectionButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      resetSearch?.();
      state.knowledgeTab = 'wiki';
      state.knowledgeNavKey = 'collection';
      state.knowledgeActiveCollectionPath = String(collectionButton.dataset.knowledgeCollection || '');
      state.knowledgeSurface = 'catalog';
      state.knowledgeCatalogScrollTop = 0;
      const collectionPath = state.knowledgeActiveCollectionPath;
      if (collectionPath !== 'wiki' && (state.wikiTreeCollapsedPaths?.[collectionPath] !== false
        || (state.knowledgeCollapsedCollections || []).includes(collectionPath))) library.toggleCollection?.(collectionPath);
      void loadWikiTreeChildren('wiki', collectionPath).catch((err) => showIngestNotice(`컬렉션 불러오기 실패: ${err.message}`, 'danger'));
      clearWikiEditorMode();
      layout.toggleDocumentInfo?.(false);
      renderKnowledgeWorkbench();
      return;
    }
    const sourceNavButton = event.target.closest('[data-knowledge-open-sources]');
    if (sourceNavButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      state.knowledgeTab = 'raw';
      state.knowledgeNavKey = 'source';
      state.knowledgeSurface = 'reader';
      clearWikiEditorMode();
      renderKnowledgeWorkbench();
      return;
    }
    const backToCatalogButton = event.target.closest('[data-knowledge-back-catalog]');
    if (backToCatalogButton) {
      returnFromKnowledgeReader();
      return;
    }
    const catalogRow = event.target.closest('[data-wiki-catalog-open]');
    if (catalogRow) {
      const nextPath = String(catalogRow.dataset.wikiCatalogOpen || '');
      if (!nextPath || !confirmWikiSourceNavigation(nextPath)) return;
      const scrollTop = host.querySelector('.knowledge-catalog-scroll')?.scrollTop || state.knowledgeCatalogScrollTop || 0;
      captureCatalogReturnState?.({ scrollTop, focusedPath: nextPath });
      openKnowledgeReader?.(nextPath, { scrollTop, focusedPath: nextPath });
      state.wikiDocLoadingPath = state.wikiDocDetails?.[nextPath] ? '' : nextPath;
      clearWikiEditorMode();
      layout.toggleExplorerDrawer?.(false);
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(nextPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }
    const clearFiltersButton = event.target.closest('[data-knowledge-clear-filters]');
    if (clearFiltersButton) {
      state.wikiDocSearch = '';
      state.wikiDocSearchDraft = '';
      state.wikiSearchScope = 'all';
      state.wikiCategoryFilter = 'all';
      state.wikiSourceFilter = 'all';
      state.wikiSortMode = 'sidebar';
      library.setCatalogSort?.('sidebar');
      state.wikiTagFilter = '';
      state.knowledgeCatalogScrollTop = 0;
      renderKnowledgeWorkbench();
      return;
    }
    const contextOpenButton = event.target.closest('[data-knowledge-open-context]');
    if (contextOpenButton) {
      const opening = !state.wikiDocumentInfoDrawerOpen;
      layout.toggleDocumentInfo?.(opening);
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector(opening
        ? '.knowledge-utility-drawer-head [data-knowledge-close-context]'
        : '[data-knowledge-open-context]'));
      return;
    }
    const contextCloseButton = event.target.closest('[data-knowledge-close-context]');
    if (contextCloseButton) {
      layout.toggleDocumentInfo?.(false);
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector('[data-knowledge-open-context]'));
      return;
    }
    const contextTabButton = event.target.closest('[data-knowledge-context-tab]');
    if (contextTabButton) {
      state.knowledgeReaderContextTab = contextTabButton.dataset.knowledgeContextTab || 'sources';
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector(`[data-knowledge-context-tab="${state.knowledgeReaderContextTab}"]`));
      return;
    }
    const handoffButton = event.target.closest('[data-knowledge-handoff]');
    if (handoffButton) {
      handoffToAssistant?.(handoffButton.dataset.knowledgeHandoff || 'chat');
      return;
    }
    const addDataOpen = event.target.closest('[data-knowledge-add-data]');
    if (addDataOpen) {
      if (actions.openAddData) { void actions.openAddData(); return; }
      addData.open();
      renderKnowledgeWorkbench();
      resizeHost.requestAnimationFrame?.(() => host.querySelector('.knowledge-add-data-workspace button, .knowledge-add-data-workspace input, .knowledge-add-data-workspace textarea, .knowledge-add-data-workspace select')?.focus());
      return;
    }
    const addDataClose = event.target.closest('[data-knowledge-close-add-data]');
    if (addDataClose) {
      const returnSelector = addData.active().returnFocusSelector;
      addData.close();
      renderKnowledgeWorkbench();
      resizeHost.requestAnimationFrame?.(() => host.querySelector(returnSelector)?.focus());
      return;
    }
    const modeButton = event.target.closest('[data-knowledge-add-data-mode]');
    if (modeButton) {
      const mode = modeButton.dataset.knowledgeAddDataMode || 'files';
      addData.setMode(mode);
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => [...layer.querySelectorAll('[data-knowledge-add-data-mode]')]
        .find((control) => control.dataset?.knowledgeAddDataMode === mode));
      return;
    }
    const removeFile = event.target.closest('[data-knowledge-remove-add-data-file]');
    if (removeFile) {
      addData.removeCandidate(removeFile.dataset.knowledgeRemoveAddDataFile || '');
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => layer.querySelector?.('[data-knowledge-remove-add-data-file]') || layer.querySelector?.('[data-knowledge-add-data-files]'));
      return;
    }
    const includeCandidate = event.target.closest('[data-knowledge-add-data-candidate]');
    if (includeCandidate) {
      const candidateId = includeCandidate.dataset.knowledgeAddDataCandidate || '';
      addData.setCandidateIncluded(candidateId, includeCandidate.checked);
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => [...layer.querySelectorAll('[data-knowledge-add-data-candidate]')]
        .find((control) => control.dataset?.knowledgeAddDataCandidate === candidateId));
      return;
    }
    if (event.target.matches?.('[data-knowledge-add-data-organization]')) {
      const organization = event.target.value;
      addData.setOrganization(organization);
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => [...layer.querySelectorAll('[data-knowledge-add-data-organization]')]
        .find((control) => control.value === organization));
      return;
    }
    if (event.target.matches?.('[data-knowledge-add-data-grouping]')) {
      const grouping = event.target.value;
      addData.setGrouping(grouping);
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => [...layer.querySelectorAll('[data-knowledge-add-data-grouping]')]
        .find((control) => control.value === grouping));
      return;
    }
    const addDataBack = event.target.closest('[data-knowledge-add-data-back]');
    if (addDataBack) {
      const flow = addData.back();
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => {
        if (flow.step === 'select') {
          return [...layer.querySelectorAll('[data-knowledge-add-data-mode]')]
            .find((control) => control.dataset?.knowledgeAddDataMode === flow.mode);
        }
        if (flow.step === 'review') {
          return layer.querySelector('[data-knowledge-add-data-candidate]:not([disabled])');
        }
        if (flow.step === 'organize') {
          return layer.querySelector('[data-knowledge-add-data-organization]:checked');
        }
        return null;
      }, '[data-knowledge-add-data-next], [data-knowledge-submit-add-data]');
      return;
    }
    const addDataNext = event.target.closest('[data-knowledge-add-data-next]');
    if (addDataNext) {
      advanceAddDataWithFocus(advanceKnowledgeAddData || legacyAdvanceKnowledgeAddData);
      return;
    }
    const addDataSubmit = event.target.closest('[data-knowledge-submit-add-data]');
    if (addDataSubmit) {
      advanceAddDataWithFocus(submitKnowledgeAddData || legacySubmitKnowledgeAddData);
      return;
    }
    const addDataResult = event.target.closest('[data-knowledge-open-add-data-result]');
    if (addDataResult) {
      void openKnowledgeAddDataResult(addDataResult.dataset.knowledgeOpenAddDataResult || '').then(() => {
        resizeHost.requestAnimationFrame?.(() => {
          const heading = host.querySelector('.wiki-source-read-header h2, .wiki-page-header h2');
          if (!heading) return;
          heading.setAttribute('tabindex', '-1');
          heading.focus();
        });
      });
      return;
    }
    const addDataRestart = event.target.closest('[data-knowledge-restart-add-data]');
    if (addDataRestart) {
      if (addData.active().busy || addData.active().readingFiles) return;
      if (addData.active().step !== 'result' && !resizeHost.confirm?.('현재 데이터 추가 초안을 지울까요?')) return;
      actions.resetDocumentEntry?.();
      state.knowledgeAddData = null;
      addData.open();
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => layer.querySelector?.('[data-knowledge-add-data-files]'));
      return;
    }
    const openListButton = event.target.closest('[data-knowledge-open-document-list]');
    if (openListButton) {
      let opening = true;
      if (isKnowledgeStackMode()) {
        opening = host.querySelector('.knowledge-stage-body')?.getAttribute('data-mobile-pane') !== 'list';
        setKnowledgeMobilePane(opening ? 'list' : 'detail');
      } else if (isKnowledgeExplorerDrawerMode()) {
        opening = !state.wikiExplorerDrawerOpen;
        layout.toggleExplorerDrawer?.(opening);
      } else {
        opening = Boolean(state.wikiExplorerCollapsed);
        layout.toggleExplorer?.(!opening);
      }
      renderKnowledgeWorkbench();
      if (opening) {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('.knowledge-sidebar button, .knowledge-sidebar input')?.focus());
      } else {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
      }
      return;
    }
    const closeListButton = event.target.closest('[data-wiki-close-explorer-drawer]');
    if (closeListButton) {
      layout.toggleExplorerDrawer?.(false);
      renderKnowledgeWorkbench();
      resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
      return;
    }
    const wikiToggleExplorerButton = event.target.closest('[data-wiki-toggle-explorer]');
    if (wikiToggleExplorerButton) {
      const collapse = wikiToggleExplorerButton.dataset.wikiToggleExplorer !== 'expand';
      if (collapse && isKnowledgeStackMode()) {
        setKnowledgeMobilePane('detail');
      } else if (collapse && isKnowledgeExplorerDrawerMode()) {
        layout.toggleExplorerDrawer?.(false);
      } else {
        layout.toggleExplorer?.(collapse);
      }
      renderKnowledgeWorkbench();
      if (collapse && (isKnowledgeStackMode() || isKnowledgeExplorerDrawerMode())) {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
      } else if (!collapse) {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('#wikiDocSearch')?.focus());
      }
      return;
    }
    const wikiToggleDocumentInfoButton = event.target.closest('[data-wiki-toggle-document-info]');
    if (wikiToggleDocumentInfoButton) {
      const opening = !state.wikiDocumentInfoDrawerOpen;
      layout.toggleDocumentInfo?.();
      renderKnowledgeWorkbench();
      if (opening) {
        focusKnowledgeControlAfterRender(() => host.querySelector('.wiki-document-info-drawer [data-wiki-close-overlays]'));
      } else {
        focusDrawerTrigger();
      }
      return;
    }
    const wikiCloseOverlaysButton = event.target.closest('[data-wiki-close-overlays]');
    if (wikiCloseOverlaysButton) {
      layout.closeOverlays?.();
      renderKnowledgeWorkbench();
      focusDrawerTrigger();
      return;
    }
    const wikiOutlineLink = event.target.closest('[data-wiki-scroll-heading]');
    if (wikiOutlineLink) {
      const index = Number(wikiOutlineLink.dataset.wikiScrollHeading || 0);
      const headings = host.querySelectorAll('.wiki-page-markdown-section h1, .wiki-page-markdown-section h2, .wiki-page-markdown-section h3, .wiki-page-markdown-section h4');
      headings[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      headings[index]?.setAttribute?.('tabindex', '-1');
      headings[index]?.focus?.({ preventScroll: true });
      return;
    }
    const wikiSelectionModeButton = event.target.closest('[data-wiki-toggle-selection-mode]');
    if (wikiSelectionModeButton) {
      const layer = wikiTreeLayer(wikiSelectionModeButton.dataset.wikiToggleSelectionMode || state.knowledgeTab);
      const active = !wikiSelectionModeEnabled(layer);
      state.wikiSelectionModeByLayer = {
        ...(state.wikiSelectionModeByLayer || {}),
        [layer]: active
      };
      if (!active) {
        state.wikiMoveSelectedPaths = (Array.isArray(state.wikiMoveSelectedPaths) ? state.wikiMoveSelectedPaths : [])
          .filter((pathValue) => wikiPathLayer(pathValue, layer) !== layer);
      }
      renderKnowledgeWorkbench();
      return;
    }
    const wikiTreeLoadMoreButton = event.target.closest('[data-wiki-tree-load-more]');
    if (wikiTreeLoadMoreButton) {
      void loadMoreWikiTreeDocs(
        wikiTreeLoadMoreButton.dataset.wikiTreeLayer || wikiTreeLayer(state.knowledgeTab),
        wikiTreeLoadMoreButton.dataset.wikiTreeLoadMore || ''
      );
      return;
    }

    const wikiRefreshButton = event.target.closest('[data-wiki-refresh]');
    if (wikiRefreshButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      void runWikiAction(async () => ({ ok: true, ...(await refreshWikiState()) }), 'LLM Wiki 상태를 새로고침했습니다.');
      return;
    }

    const wikiRetryDocumentButton = event.target.closest('[data-wiki-retry-document]');
    if (wikiRetryDocumentButton) {
      const pathValue = String(wikiRetryDocumentButton.dataset.wikiRetryDocument || '').trim();
      if (!pathValue) return;
      state.wikiDocErrorByPath = { ...(state.wikiDocErrorByPath || {}), [pathValue]: '' };
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(pathValue)
        .catch(() => null)
        .finally(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiNewPageButton = event.target.closest('[data-wiki-new-page]');
    if (wikiNewPageButton) {
      if (actions.openWikiEditor) {void actions.openWikiEditor().catch((err) => showIngestNotice(err.message,'danger')); return;}
      if (!confirmWikiSourceNavigation('', { force: true })) return;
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
      return;
    }

    const wikiEditSchemaButton = event.target.closest('[data-wiki-edit-schema]');
    if (wikiEditSchemaButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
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
      return;
    }

    const wikiOpenSystemDocButton = event.target.closest('[data-wiki-open-system-doc]');
    if (wikiOpenSystemDocButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      const systemPath = String(wikiOpenSystemDocButton.dataset.wikiOpenSystemDoc || '').trim();
      if (!['index.md', 'log.md'].includes(systemPath)) return;
      void withUiBusy(async () => {
        const doc = await loadWikiDocDetail(systemPath);
        if (!doc) throw new Error(`${systemPath}를 찾을 수 없습니다.`);
        state.knowledgeTab = 'wiki';
        state.knowledgeSurface = 'reader';
        state.wikiSelectedPath = systemPath;
        library.rememberSelection(systemPath, 'wiki');
        clearWikiEditorMode();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`System 문서 열기 실패: ${err.message}`, 'danger'));
      return;
    }

    const wikiOpenChangeSetButton = event.target.closest('[data-wiki-open-change-set]');
    if (wikiOpenChangeSetButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      void openWikiChangeSet(wikiOpenChangeSetButton.dataset.wikiOpenChangeSet || '');
      return;
    }

    const wikiApplyChangeSetButton = event.target.closest('[data-wiki-apply-change-set]');
    if (wikiApplyChangeSetButton) {
      const id = wikiApplyChangeSetButton.dataset.wikiApplyChangeSet || '';
      void Promise.resolve(applyWikiChangeSet(id)).then(() => {
        synchronizeAddDataChangeSetResult();
        if (state.knowledgeAddData?.open) renderKnowledgeWorkbench();
      });
      return;
    }

    const wikiRejectChangeSetButton = event.target.closest('[data-wiki-reject-change-set]');
    if (wikiRejectChangeSetButton) {
      const id = wikiRejectChangeSetButton.dataset.wikiRejectChangeSet || '';
      void Promise.resolve(rejectWikiChangeSet(id)).then(() => {
        synchronizeAddDataChangeSetResult();
        if (state.knowledgeAddData?.open) renderKnowledgeWorkbench();
      });
      return;
    }

    const wikiAiEditButton = event.target.closest('[data-wiki-ai-edit]');
    if (wikiAiEditButton) {
      if (actions.openWikiEditor) {void actions.openWikiEditor(wikiAiEditButton.dataset.wikiAiEdit || '').catch((err) => showIngestNotice(err.message,'danger')); return;}
      void draftWikiEditWithLlm(wikiAiEditButton.dataset.wikiAiEdit || '');
      return;
    }

    const wikiOpenLintFindingButton = event.target.closest('[data-wiki-open-lint-finding]');
    if (wikiOpenLintFindingButton) {
      const findingPath = String(wikiOpenLintFindingButton.dataset.wikiOpenLintFinding || '').trim();
      if (!findingPath || !confirmWikiSourceNavigation(findingPath)) return;
      void withUiBusy(async () => {
        const findingDoc = await loadWikiDocDetail(findingPath);
        if (!findingDoc) throw new Error(`문서를 찾을 수 없습니다: ${findingPath}`);
        state.knowledgeTab = findingDoc.layer === 'raw' ? 'raw' : 'wiki';
        state.knowledgeSurface = 'reader';
        state.wikiSelectedPath = findingPath;
        library.rememberSelection(findingPath, findingDoc.layer === 'raw' ? 'raw' : 'wiki');
        clearWikiEditorMode();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Lint 문서 열기 실패: ${err.message}`, 'danger'));
      return;
    }

    const wikiRunLintButton = event.target.closest('[data-wiki-run-lint]');
    if (wikiRunLintButton) {
      void runWikiLint(wikiRunLintButton.dataset.wikiRunLint || '');
      return;
    }

    const wikiClearMoveSelectionButton = event.target.closest('[data-wiki-clear-move-selection]');
    if (wikiClearMoveSelectionButton) {
      clearWikiMoveSelection(wikiClearMoveSelectionButton.dataset.wikiClearMoveSelection || state.knowledgeTab);
      renderKnowledgeWorkbench();
      return;
    }

    const wikiBulkMoveButton = event.target.closest('[data-wiki-bulk-move]');
    if (wikiBulkMoveButton) {
      const layer = wikiTreeLayer(wikiBulkMoveButton.dataset.wikiBulkMove || state.knowledgeTab);
      void bulkMoveDocuments(layer);
      return;
    }

    const wikiBulkDeleteButton = event.target.closest('[data-wiki-bulk-delete]');
    if (wikiBulkDeleteButton) {
      const layer = wikiTreeLayer(wikiBulkDeleteButton.dataset.wikiBulkDelete || state.knowledgeTab);
      void bulkDeleteDocuments(layer);
      return;
    }

    const wikiJobCancelButton = event.target.closest('[data-job-cancel]');
    if (wikiJobCancelButton) {
      const addDataLayer = wikiJobCancelButton.closest('[data-knowledge-add-data-layer]');
      void Promise.resolve(cancelJob(wikiJobCancelButton.dataset.jobCancel || '')).then(() => {
        if (addDataLayer && state.knowledgeAddData?.open) {
          addData.markResult({ error: '작업을 취소했습니다.' });
          renderKnowledgeWorkbench();
        }
      });
      return;
    }

    const kbExportZipButton = event.target.closest('[data-kb-export-zip]');
    if (kbExportZipButton) {
      const menu = kbExportZipButton.closest('details');
      menu?.removeAttribute('open');
      void Promise.resolve(exportKbZip()).finally(() => menu?.querySelector('summary')?.focus());
      return;
    }

    const kbImportZipButton = event.target.closest('[data-kb-import-zip]');
    if (kbImportZipButton) {
      void importKbZip();
      return;
    }

    const wikiImportMarkdownButton = event.target.closest('[data-wiki-import-markdown-folder]');
    if (wikiImportMarkdownButton) {
      state.knowledgeTab = 'wiki';
      state.knowledgeSurface = 'editor';
      state.wikiEditorMode = 'import';
      state.wikiEditingPath = '';
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return;
    }

    const wikiImportPickFolderButton = event.target.closest('[data-wiki-import-pick-folder]');
    if (wikiImportPickFolderButton) {
      void selectImportFolder();
      return;
    }

    const wikiImportRunButton = event.target.closest('[data-wiki-import-run]');
    if (wikiImportRunButton) {
      void startMarkdownImport();
      return;
    }

    const wikiTagFilterButton = event.target.closest('[data-wiki-filter-tag]');
    if (wikiTagFilterButton) {
      state.knowledgeTab = 'wiki';
      state.knowledgeSurface = 'catalog';
      state.wikiTagFilter = wikiTagFilterButton.dataset.wikiFilterTag || '';
      state.wikiSelectedPath = '';
      renderKnowledgeWorkbench();
      return;
    }

    const wikiClearTagFilterButton = event.target.closest('[data-wiki-clear-tag-filter]');
    if (wikiClearTagFilterButton) {
      state.wikiTagFilter = '';
      renderKnowledgeWorkbench();
      return;
    }

    const wikiFilterLoadMoreButton = event.target.closest('[data-wiki-filter-load-more]');
    if (wikiFilterLoadMoreButton) {
      const layer = wikiFilterLoadMoreButton.dataset.wikiFilterLoadMore || state.knowledgeTab;
      void loadMoreWikiFilterDocs(layer);
      return;
    }

    const wikiTreeToggleButton = event.target.closest('[data-wiki-toggle-tree]');
    if (wikiTreeToggleButton) {
      const key = wikiTreeToggleButton.dataset.wikiToggleTree || '';
      const expanded = wikiTreeToggleButton.getAttribute('aria-expanded') === 'true';
      const layer = wikiTreeToggleButton.closest('.wiki-source-stack') ? 'raw' : 'wiki';
      state.wikiTreeCollapsedPaths = {
        ...(state.wikiTreeCollapsedPaths || {}),
        [key]: expanded
      };
      renderKnowledgeWorkbench();
      if (!expanded) {
        void loadWikiTreeChildren(layer, key)
          .catch((err) => showIngestNotice(`목록 로드 실패: ${err.message}`, 'danger'));
      }
      return;
    }

    const wikiAddFolderButton = event.target.closest('[data-wiki-add-folder]');
    if (wikiAddFolderButton) {
      const parentPath = wikiAddFolderButton.dataset.wikiAddFolder || wikiAddFolderButton.dataset.wikiFolderLayer || 'wiki';
      const layer = wikiAddFolderButton.dataset.wikiFolderLayer || (String(parentPath).startsWith('raw') ? 'raw' : 'wiki');
      state.wikiFolderMoveDraft = null;
      openWikiFolderDraft('create', { layer, parentPath });
      renderKnowledgeWorkbench();
      refreshKnowledgeInputFocus();
      return;
    }

    const wikiRenameFolderButton = event.target.closest('[data-wiki-rename-folder]');
    if (wikiRenameFolderButton) {
      const pathValue = wikiRenameFolderButton.dataset.wikiRenameFolder || '';
      const layer = wikiRenameFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return;
      const parent = pathValue.split('/').filter(Boolean).slice(0, -1).join('/');
      const name = pathValue.split('/').filter(Boolean).pop() || '';
      state.wikiFolderMoveDraft = null;
      openWikiFolderDraft('rename', { layer, parentPath: parent || layer, path: pathValue, name });
      renderKnowledgeWorkbench();
      refreshKnowledgeInputFocus();
      return;
    }

    const wikiMoveFolderButton = event.target.closest('[data-wiki-move-folder]');
    if (wikiMoveFolderButton) {
      const pathValue = wikiMoveFolderButton.dataset.wikiMoveFolder || '';
      const layer = wikiMoveFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return;
      state.wikiFolderDraft = null;
      openWikiFolderMoveDraft({ layer, path: pathValue });
      renderKnowledgeWorkbench();
      return;
    }

    const wikiFolderDraftPanel = event.target.closest('[data-wiki-folder-draft-panel]');
    if (wikiFolderDraftPanel && !event.target.closest('button')) {
      refreshKnowledgeInputFocus();
      return;
    }

    const wikiFolderDraftSaveButton = event.target.closest('[data-wiki-folder-draft-save]');
    if (wikiFolderDraftSaveButton) {
      const draft = state.wikiFolderDraft && typeof state.wikiFolderDraft === 'object' ? state.wikiFolderDraft : null;
      const mode = draft?.mode === 'rename' ? 'rename' : 'create';
      void (mode === 'rename' ? renameFolder() : createFolder());
      return;
    }

    const wikiFolderDraftCancelButton = event.target.closest('[data-wiki-folder-draft-cancel]');
    if (wikiFolderDraftCancelButton) {
      state.wikiFolderDraft = null;
      renderKnowledgeWorkbench();
      return;
    }

    const wikiFolderMoveSaveButton = event.target.closest('[data-wiki-folder-move-save]');
    if (wikiFolderMoveSaveButton) {
      void moveFolder();
      return;
    }

    const wikiFolderMoveCancelButton = event.target.closest('[data-wiki-folder-move-cancel]');
    if (wikiFolderMoveCancelButton) {
      state.wikiFolderMoveDraft = null;
      renderKnowledgeWorkbench();
      return;
    }

    const wikiDeleteFolderButton = event.target.closest('[data-wiki-delete-folder]');
    if (wikiDeleteFolderButton) {
      const pathValue = wikiDeleteFolderButton.dataset.wikiDeleteFolder || '';
      const layer = wikiDeleteFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return;
      void deleteFolder(pathValue, layer);
      return;
    }

    const wikiOpenSourceButton = event.target.closest('[data-wiki-open-source]');
    if (wikiOpenSourceButton) {
      const rawPath = wikiOpenSourceButton.dataset.wikiOpenSource || '';
      if (!rawPath) return;
      if (!confirmWikiSourceNavigation(rawPath)) return;
      state.knowledgeTab = 'raw';
      state.knowledgeNavKey = 'source';
      state.knowledgeSurface = 'reader';
      state.wikiSelectedPath = rawPath;
      library.rememberSelection(rawPath, 'raw');
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(rawPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiOpenLinkedWikiButton = event.target.closest('[data-wiki-open-linked-wiki]');
    if (wikiOpenLinkedWikiButton) {
      const wikiPath = wikiOpenLinkedWikiButton.dataset.wikiOpenLinkedWiki || '';
      if (!wikiPath) return;
      if (!confirmWikiSourceNavigation(wikiPath)) return;
      state.knowledgeTab = 'wiki';
      openKnowledgeReader?.(wikiPath, { capture: false });
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(wikiPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiReorderButton = event.target.closest('[data-wiki-reorder-doc]');
    if (wikiReorderButton) {
      const docPath = wikiReorderButton.dataset.wikiReorderDoc || '';
      const dir = Number(wikiReorderButton.dataset.wikiReorderDir || 0);
      void reorderDocuments(docPath, dir);
      return;
    }

    const wikiSelectDocButton = event.target.closest('[data-wiki-select-doc], [data-wiki-search-result]');
    if (wikiSelectDocButton) {
      const nextPath = wikiSelectDocButton.dataset.wikiSelectDoc || wikiSelectDocButton.dataset.wikiSearchResult || '';
      if (!confirmWikiSourceNavigation(nextPath)) return;
      if (wikiPathLayer(nextPath) === 'wiki') {
        openKnowledgeReader?.(nextPath, { capture: state.knowledgeSurface === 'catalog', focusedPath: nextPath });
      } else {
        state.wikiSelectedPath = nextPath;
        state.knowledgeSurface = 'reader';
      }
      state.wikiDocLoadingPath = state.wikiDocDetails?.[nextPath] ? '' : nextPath;
      library.rememberSelection?.(nextPath, wikiDocByPath(nextPath)?.layer || wikiPathLayer(nextPath));
      clearWikiEditorMode();
      layout.toggleExplorerDrawer?.(false);
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(state.wikiSelectedPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiNewRawButton = event.target.closest('[data-wiki-new-raw]');
    if (wikiNewRawButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      state.knowledgeTab = 'raw';
      state.knowledgeNavKey = 'source';
      state.knowledgeSurface = 'editor';
      state.wikiEditorMode = 'createRaw';
      state.wikiEditingPath = '';
      state.wikiCreateDraft = null;
      clearWikiEditorBaseline();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return;
    }

    const wikiAddRawButton = event.target.closest('[data-wiki-add-raw]');
    if (wikiAddRawButton) {
      void createRawSource({
        title: document.getElementById('wikiRawTitle')?.value?.trim() || '',
        summary: document.getElementById('wikiRawSummary')?.value || '',
        tags: parseTags(document.getElementById('wikiRawTags')?.value || ''),
        bodyMarkdown: document.getElementById('wikiRawBody')?.value || '',
        resetQuickDraft: true
      });
      return;
    }

    const wikiDirectPageFromSourceButton = event.target.closest('[data-wiki-direct-page-from-source]');
    if (wikiDirectPageFromSourceButton) {
      const rawPath = wikiDirectPageFromSourceButton.dataset.wikiDirectPageFromSource || '';
      void createChangeSetFromSource(rawPath);
      return;
    }

    if (event.target.closest('[data-wiki-editor-properties-toggle], [data-wiki-editor-properties-close]')) {
      setEditorPropertiesOpen(event.target.closest('[data-wiki-editor-properties-close]') ? false : !state.wikiEditorPropertiesOpen);
      return;
    }

    const wikiEditDocButton = event.target.closest('[data-wiki-direct-edit], [data-wiki-edit-doc]');
    const historyButton=event.target.closest('[data-wiki-review-history]');
    if (historyButton) {void actions.openReviewHistory(historyButton.dataset.wikiReviewHistory).catch(err=>showIngestNotice(err.message,'danger'));return;}
    if (wikiEditDocButton) {
      const docPath = wikiEditDocButton.dataset.wikiDirectEdit || wikiEditDocButton.dataset.wikiEditDoc || '';
      if (docPath.startsWith('wiki/') && actions.openWikiEditor) {void actions.openWikiEditor(docPath).catch((err) => showIngestNotice(err.message,'danger')); return;}
      if (!confirmWikiSourceNavigation(docPath)) return;
      void withUiBusy(async () => {
        const detailDoc = await loadWikiDocDetail(docPath);
        if (!detailDoc) throw new Error('편집할 Wiki를 찾을 수 없습니다.');
        state.wikiSelectedPath = docPath;
        library.rememberSelection(docPath, detailDoc.layer || wikiPathLayer(docPath));
        state.knowledgeSurface = 'editor';
        state.wikiEditorMode = 'edit';
        state.wikiEditingPath = docPath;
        clearWikiEditorBaseline();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Wiki 편집 열기 실패: ${err.message}`, 'danger'));
      return;
    }

    const wikiCancelEditButton = event.target.closest('[data-wiki-cancel-edit]');
    if (wikiCancelEditButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      clearWikiEditorMode();
      state.knowledgeSurface = state.wikiSelectedPath ? 'reader' : 'catalog';
      renderKnowledgeWorkbench();
      return;
    }

    const wikiCreateRawButton = event.target.closest('[data-wiki-create-raw]');
    if (wikiCreateRawButton) {
      void createRawSource();
      return;
    }

    const wikiCreateDocButton = event.target.closest('[data-wiki-create-doc]');
    if (wikiCreateDocButton) {
      void createDocument();
      return;
    }

    const wikiSaveSourceBodyButton = event.target.closest('[data-wiki-save-source-body]');
    if (wikiSaveSourceBodyButton) {
      const rawPath = wikiSaveSourceBodyButton.dataset.wikiSaveSourceBody || '';
      void runWikiAction(async () => {
        const out = await saveWikiRawSourceEditor(rawPath, { force: true });
        if (out?.path) {
          state.wikiSelectedPath = out.path;
          clearWikiEditorMode();
        }
        return out;
      }, 'Source를 저장했습니다. 연결된 Wiki는 갱신 필요 상태로 유지됩니다.');
      return;
    }

    const wikiSaveDocButton = event.target.closest('[data-wiki-save-doc]');
    if (wikiSaveDocButton) {
      const docPath = wikiSaveDocButton.dataset.wikiSaveDoc || '';
      void saveDocument(docPath);
      return;
    }
    const wikiDeleteDocButton = event.target.closest('[data-wiki-delete-doc]');
    if (wikiDeleteDocButton) {
      const docPath = wikiDeleteDocButton.dataset.wikiDeleteDoc || '';
      void deleteDocument(docPath);
      return;
    }
    const wikiCancelMaterializeButton = event.target.closest('[data-wiki-cancel-materialize]');
    if (wikiCancelMaterializeButton) {
      void cancelWikiMaterialize();
      return;
    }

    const wikiMaterializeButton = event.target.closest('[data-wiki-save-and-materialize], [data-wiki-materialize]');
    if (wikiMaterializeButton) {
      const docPath = wikiMaterializeButton.dataset.wikiSaveAndMaterialize || wikiMaterializeButton.dataset.wikiMaterialize || '';
      if (!docPath || state.wikiMaterializingPath) return;
      void materializeWikiRawSource(docPath);
      return;
    }

    const wikiSaveMaterializedDocButton = event.target.closest('[data-wiki-save-materialized-doc]');
    if (wikiSaveMaterializedDocButton) {
      const rawPath = wikiSaveMaterializedDocButton.dataset.wikiSaveMaterializedDoc || '';
      void saveMaterializedDocument(rawPath);
      return;
    }
    const tabButton = event.target.closest('[data-knowledge-tab]');
    if (tabButton) {
      const nextTab = tabButton.dataset.knowledgeTab || 'raw';
      if (nextTab !== state.knowledgeTab && !confirmWikiSourceNavigation('', { force: true })) return;
      state.knowledgeTab = nextTab;
      state.knowledgeNavKey = nextTab === 'raw' ? 'source' : 'all';
      state.knowledgeSurface = nextTab === 'raw' ? 'reader' : 'catalog';
      clearWikiEditorMode();
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      return;
    }

    const mobileBackButton = event.target.closest('[data-knowledge-mobile-back]');
    if (mobileBackButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      return;
    }

    const chipRemoveButton = event.target.closest('[data-chip-remove]');
    if (chipRemoveButton) {
      const targetId = chipRemoveButton.dataset.chipRemove || '';
      const value = chipRemoveButton.dataset.chipValue || '';
      const hidden = document.getElementById(targetId);
      if (!hidden) return;
      const next = chipFieldValuesFromId(targetId, hidden.value).filter((item) => item !== value);
      hidden.value = serializeDelimitedValues(next, chipFieldLimitForId(targetId));
      const list = chipRemoveButton.closest('.knowledge-chip-shell')?.querySelector('.knowledge-chip-list');
      if (list) {
        list.innerHTML = renderChipItemsHtml(targetId, next);
      }
      return;
    }


  });

  resizeHost.addEventListener('resize', () => {
    finishPanelResize();
    if (state.view !== 'knowledge') return;
    if (host.querySelector('.wiki-focused-editor')) {
      // CSS reflows the live editor; replacing it would lose selection, IME and undo history.
      const stage = host.querySelector('.knowledge-stage-body');
      if (isKnowledgeStackMode()) {
        if (stage.dataset.mobilePane === 'split') setKnowledgeMobilePane('detail');
        stage.dataset.mobilePane = state.knowledgeMobilePane === 'list' ? 'list' : 'detail';
      } else {
        stage.dataset.mobilePane = 'split';
      }
      syncWikiLayout?.();
      return;
    }
    const reader = host.querySelector('.wiki-page-detail-layout');
    let readerScrollTop = null;
    if (reader && state.knowledgeMobilePane !== 'list' && getComputedStyle(reader).display !== 'none') {
      const path = reader.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || state.wikiSelectedPath;
      readerScrollTop = Number(reader.scrollTop || 0);
      library.rememberReaderScroll(path, readerScrollTop);
    }
    renderKnowledgeWorkbench();
    syncWikiLayout?.();
    if (readerScrollTop !== null) {
      resizeHost.requestAnimationFrame?.(() => {
        const nextReader = host.querySelector('.wiki-page-detail-layout');
        if (nextReader) nextReader.scrollTop = readerScrollTop;
      });
    }
  });
  return true;
}

module.exports = { bindKnowledgeEvents };
