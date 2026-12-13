const { createKnowledgeCatalogEvents } = require('./catalog-events');
const { createKnowledgeAddDataEvents } = require('./add-data-events');
const { createKnowledgeReaderEvents } = require('./reader-events');
const { createKnowledgeEditorEvents } = require('./editor-events');
const { createKnowledgeReviewEvents } = require('./review-events');

const boundKnowledgeHosts = new WeakSet();

function bindKnowledgeEvents({ host, state, addData = {}, layout = {}, library = {}, catalog = {}, actions }: any = {}) {
  if (!host || boundKnowledgeHosts.has(host)) return false;
  const document = host.ownerDocument || globalThis.document;
  const resizeHost = document?.defaultView || globalThis.window;
  if (!document || !resizeHost) return false;
  const {
    changeSetCoverageBlockReason: wikiChangeSetCoverageBlockReason,
    chipFieldLimitForId,
    clearEditorMode: clearWikiEditorMode,
    clearSearch,
    openReader: openKnowledgeReader,
    collectChangeSetDraft: collectWikiChangeSetDraft,
    confirmNavigation: confirmWikiNavigation,
    docByPath: wikiDocByPath,
    findChangeSet: findWikiChangeSet,
    folderDraftTargetPath: wikiFolderDraftTargetPath,
    filteredPages: filteredWikiPages,
    handleTreeScroll: handleKnowledgeTreeScroll,
    isSingleMaterializeChangeSet,
    isExplorerDrawerMode: isKnowledgeExplorerDrawerMode,
    isStackMode: isKnowledgeStackMode,
    loadDocument: loadWikiDocDetail,
    moveDocument,
    parseDelimitedValues,
    restoreInputFocus: restoreKnowledgeInputFocus,
    rememberEditorDraftFromForm: rememberWikiEditorDraftFromForm,
    renderChangeSetPreview: renderWikiChangeSetPreview,
    renderChipItemsHtml,
    renderWorkbench: renderKnowledgeWorkbench,
    serializeDelimitedValues,
    setChangeSetItemIncluded: setWikiChangeSetItemIncluded,
    setChangeSetOmissionAccepted: setWikiChangeSetOmissionAccepted,
    setMobilePane: setKnowledgeMobilePane,
    setMoveDocSelected: setWikiMoveDocSelected,
    syncLayout: syncWikiLayout,
    treeLayer: wikiTreeLayer
  } = actions;
  let panelResizeState = null;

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

  const catalogEvents = createKnowledgeCatalogEvents({ host, document, state, layout, library, catalog, actions, focusKnowledgeControlAfterRender });
  const addDataEvents = createKnowledgeAddDataEvents({ host, document, resizeHost, state, addData, actions, focusKnowledgeControlAfterRender });
  const readerEvents = createKnowledgeReaderEvents({ host, document, resizeHost, state, layout, library, actions, focusKnowledgeControlAfterRender });
  const editorEvents = createKnowledgeEditorEvents({ host, document, state, library, actions });
  const reviewEvents = createKnowledgeReviewEvents({ state, library, actions });

  host.addEventListener('cancel', catalogEvents.handleOrganizerCancel, true);
  host.addEventListener('change', catalogEvents.handleOrganizerChange);

  const synchronizeWikiDocumentSearch = (input) => {
    const draft = String(input?.value || '');
    const query = draft.trim();
    if (query !== String(state.wikiDocSearch || '')) library.resetSearchSelection();
    state.wikiDocSearchDraft = draft;
    state.wikiDocSearch = query;
    return query;
  };

  const currentWikiSearchResults = (query) => {
    const filtered = filteredWikiPages();
    return library.searchResultRows(catalog.rows?.(filtered) || filtered, query);
  };

  boundKnowledgeHosts.add(host);
  resizeHost.addEventListener('app:navigate-back', readerEvents.returnFromKnowledgeReader);
  resizeHost.addEventListener('popstate', readerEvents.returnFromKnowledgeReader);
  resizeHost.addEventListener('keydown', readerEvents.handleReaderBackInput, true);
  resizeHost.addEventListener('auxclick', readerEvents.handleReaderBackInput, true);
  resizeHost.addEventListener('mousedown', readerEvents.handleReaderBackInput, true);
  function dismissManagementMenu(event) {
    const menu = host.querySelector('.knowledge-mobile-utility-actions');
    if (!menu?.open) return;
    const action = event.type === 'click' && event.target.closest?.('.knowledge-more-popover button');
    if (!menu.contains(event.target) || action) menu.open = false;
  }
  resizeHost.addEventListener('click', dismissManagementMenu, true);
  resizeHost.addEventListener('focusin', dismissManagementMenu);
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
      wikiSearchScope: 'wikiSearchScope',
      wikiImportFolderPath: 'wikiImportFolderPath',
      wikiImportTargetPath: 'wikiImportTargetPath'
    };
    const wikiStateKey = wikiFieldMap[event.target.id];
    if (wikiStateKey) {
      state[wikiStateKey] = event.target.value || '';
      if (event.target.id === 'wikiImportTargetPath') addDataEvents.syncAddDataInputs();
      if (wikiStateKey === 'wikiSearchScope') {
        renderKnowledgeWorkbench();
      }
      return;
    }
  });

  host.addEventListener('change', (event) => {

    if (event.target.matches?.('[id^="wikiDetail"]')) rememberWikiEditorDraftFromForm();
    if (![
      'wikiSearchScope',
      'wikiCategoryFilter',
      'wikiSortMode',
      'wikiImportTargetMode',
      'wikiImportConflictPolicy'
    ].includes(event.target.id)) return;
    if (event.target.id === 'wikiSearchScope') state.wikiSearchScope = event.target.value || 'all';
    if (event.target.id === 'wikiCategoryFilter') state.wikiCategoryFilter = event.target.value || 'all';
    if (event.target.id === 'wikiSortMode') {
      state.wikiSortMode = event.target.value || 'sidebar';
      library.setCatalogSort?.(state.wikiSortMode);
    }
    if (event.target.id === 'wikiImportTargetMode') state.wikiImportTargetMode = event.target.value || 'folder_name';
    if (event.target.id === 'wikiImportConflictPolicy') state.wikiImportConflictPolicy = event.target.value || 'skip';
    if (['wikiSearchScope', 'wikiCategoryFilter', 'wikiSortMode'].includes(event.target.id)) {
      state.wikiSelectedPath = '';
      if (state.knowledgeTab === 'wiki') state.knowledgeSurface = 'catalog';
    }
    renderKnowledgeWorkbench();
    if (state.knowledgeAddData?.open && ['wikiImportTargetMode', 'wikiImportConflictPolicy'].includes(event.target.id)) {
      addDataEvents.focusAddDataControl((layer) => layer.querySelector?.(`#${event.target.id}`));
    }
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
    if (!confirmWikiNavigation(wikiPath)) {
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
      if (addDataEvents.trapAddDataFocus(event)) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        addDataEvents.closeAddData();
        return;
      }
    }
    if (event.key === 'Escape' && !event.isComposing) {
      const menu = host.querySelector('.knowledge-mobile-utility-actions');
      if (menu?.open) {
        event.preventDefault();
        menu.open = false;
        menu.querySelector('summary').focus({ preventScroll: true });
        return;
      }
    }
    if (event.key === 'Escape' && state.wikiEditorPropertiesOpen && event.target.closest?.('.wiki-editor-properties')) {
      event.preventDefault();
      editorEvents.setEditorPropertiesOpen(false);
      return;
    }
    if (event.key === 'Escape' && state.wikiDocumentInfoDrawerOpen) {
      event.preventDefault();
      layout.closeOverlays?.();
      renderKnowledgeWorkbench();
      readerEvents.focusDrawerTrigger();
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
        if (!confirmWikiNavigation('', { force: true })) return;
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
    // A matched control consumes the click even when its action is guarded.
    if (catalogEvents.handleCatalogHeaderAndOrganizerClick(event)) return;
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
    if (catalogEvents.handleCatalogNavigationClick(event)) return;
    if (readerEvents.handleCatalogReaderClick(event)) return;
    if (catalogEvents.handleClearFiltersClick(event)) return;
    if (readerEvents.handleContextClick(event)) return;
    if (addDataEvents.handleAddDataClick(event)) return;
    if (readerEvents.handleReaderLayoutClick(event)) return;
    if (catalogEvents.handleTreeSelectionClick(event)) return;
    if (readerEvents.handleRetryDocumentClick(event)) return;
    if (editorEvents.handleNewPageOrSchemaClick(event)) return;
    if (readerEvents.handleOpenSystemDocClick(event)) return;
    if (reviewEvents.handleChangeSetClick(event)) return;
    if (editorEvents.handleAiEditClick(event)) return;
    if (reviewEvents.handleLintClick(event)) return;
    if (catalogEvents.handleBulkSelectionClick(event)) return;
    if (addDataEvents.handleImportClick(event)) return;
    if (catalogEvents.handleFolderAndFilterClick(event)) return;
    if (readerEvents.handleLinkedDocumentClick(event)) return;
    if (catalogEvents.handleReorderDocumentClick(event)) return;
    if (readerEvents.handleSelectDocumentClick(event)) return;
    if (editorEvents.handleEditorClick(event)) return;
    if (catalogEvents.handleWorkbenchNavigationClick(event)) return;
    if (editorEvents.handleRemoveChipClick(event)) return;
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
