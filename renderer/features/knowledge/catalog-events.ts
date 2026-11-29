function createKnowledgeCatalogEvents({ host, document, state, layout, library, catalog, actions, focusKnowledgeControlAfterRender }: any) {
  const {
    bulkDeleteDocuments,
    bulkMoveDocuments,
    clearEditorMode: clearWikiEditorMode,
    resetSearch,
    toggleFavorite: toggleWikiFavorite,
    clearMoveSelection: clearWikiMoveSelection,
    confirmNavigation: confirmWikiNavigation,
    createFolder,
    deleteFolder,
    loadMoreFilterDocs: loadMoreWikiFilterDocs,
    loadMoreTreeDocs: loadMoreWikiTreeDocs,
    loadTreeChildren: loadWikiTreeChildren,
    moveFolder,
    openFolderDraft: openWikiFolderDraft,
    openFolderMoveDraft: openWikiFolderMoveDraft,
    pathLayer: wikiPathLayer,
    refresh: refreshWikiState,
    refreshInputFocus: refreshKnowledgeInputFocus,
    renameFolder,
    renderWorkbench: renderKnowledgeWorkbench,
    reorderDocuments,
    runAction: runWikiAction,
    selectionModeEnabled: wikiSelectionModeEnabled,
    setMobilePane: setKnowledgeMobilePane,
    showNotice: showIngestNotice,
    treeLayer: wikiTreeLayer
  } = actions;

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

  function handleOrganizerCancel(event) {
    if (!event.target.matches?.('[data-knowledge-organizer-dialog]')) return;
    event.preventDefault();
    closeOrganizer();
  }

  function handleOrganizerChange(event) {
    if (!event.target.matches?.('[data-knowledge-organizer-target]') || !state.knowledgeOrganizer || state.knowledgeOrganizer.busy) return;
    state.knowledgeOrganizer.targetParentPath = event.target.value;
    state.knowledgeOrganizer.message = '';
    renderKnowledgeWorkbench();
  }

  function handleCatalogHeaderAndOrganizerClick(event) {
    if (event.target.closest('[data-knowledge-catalog-resize]')) return true;
    const sortButton = event.target.closest('[data-knowledge-catalog-sort]');
    if (sortButton) {
      const column = sortButton.dataset.knowledgeCatalogSort;
      const current = library.catalogSort?.();
      library.setCatalogSort?.(column, current?.column === column ? (current.direction === 'asc' ? 'desc' : 'asc') : '');
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector(`[data-knowledge-catalog-sort="${column}"]`));
      return true;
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
      return true;
    }
    const organizeButton = event.target.closest('[data-knowledge-organize]');
    if (organizeButton) {
      event.preventDefault();
      event.stopPropagation();
      if (!confirmWikiNavigation('', { force: true })) return true;
      const path = organizeButton.dataset.knowledgeOrganize;
      state.knowledgeOrganizer = {
        kind: organizeButton.dataset.knowledgeOrganizeKind,
        path,
        targetParentPath: catalog.collectionPathForDoc({ path })
      };
      renderKnowledgeWorkbench();
      void actions.loadCollectionTargets?.().catch((err) => showIngestNotice(`컬렉션 불러오기 실패: ${err.message}`, 'danger'));
      return true;
    }
    if (event.target.closest('[data-knowledge-organizer-close]')) {
      closeOrganizer();
      return true;
    }
    const reorderButton = event.target.closest('[data-knowledge-organizer-reorder]');
    if (reorderButton) {
      void submitOrganizer('reorder', Number(reorderButton.dataset.knowledgeOrganizerReorder));
      return true;
    }
    if (event.target.closest('[data-knowledge-organizer-move]')) {
      void submitOrganizer('move');
      return true;
    }
    if (event.target.closest('[data-knowledge-organizer-delete]')) {
      if (state.knowledgeOrganizer?.kind === 'collection') void submitOrganizer('delete');
      return true;
    }
    if (event.target.closest('[data-knowledge-organizer-dialog]')) return true;
    return false;
  }

  function handleCatalogNavigationClick(event) {
    const favoriteButton = event.target.closest('[data-wiki-toggle-favorite]');
    if (favoriteButton) {
      event.preventDefault();
      event.stopPropagation();
      const favoritePath = favoriteButton.dataset.wikiToggleFavorite || '';
      toggleWikiFavorite?.(favoritePath);
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => [...host.querySelectorAll('[data-wiki-toggle-favorite]')]
        .find((button) => String(button.dataset?.wikiToggleFavorite || '') === favoritePath));
      return true;
    }
    const navButton = event.target.closest('[data-knowledge-nav]');
    if (navButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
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
      return true;
    }
    const collectionButton = event.target.closest('[data-knowledge-collection]');
    if (collectionButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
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
      return true;
    }
    return false;
  }

  function handleClearFiltersClick(event) {
    const clearFiltersButton = event.target.closest('[data-knowledge-clear-filters]');
    if (clearFiltersButton) {
      state.wikiDocSearch = '';
      state.wikiDocSearchDraft = '';
      state.wikiSearchScope = 'all';
      state.wikiCategoryFilter = 'all';
      state.wikiSortMode = 'sidebar';
      library.setCatalogSort?.('sidebar');
      state.wikiTagFilter = '';
      state.knowledgeCatalogScrollTop = 0;
      renderKnowledgeWorkbench();
      return true;
    }
    return false;
  }

  function handleTreeSelectionClick(event) {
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
      return true;
    }
    const wikiTreeLoadMoreButton = event.target.closest('[data-wiki-tree-load-more]');
    if (wikiTreeLoadMoreButton) {
      void loadMoreWikiTreeDocs(
        wikiTreeLoadMoreButton.dataset.wikiTreeLayer || wikiTreeLayer(state.knowledgeTab),
        wikiTreeLoadMoreButton.dataset.wikiTreeLoadMore || ''
      );
      return true;
    }

    const wikiRefreshButton = event.target.closest('[data-wiki-refresh]');
    if (wikiRefreshButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
      void runWikiAction(async () => ({ ok: true, ...(await refreshWikiState()) }), 'LLM Wiki 상태를 새로고침했습니다.');
      return true;
    }
    return false;
  }

  function handleBulkSelectionClick(event) {
    const wikiClearMoveSelectionButton = event.target.closest('[data-wiki-clear-move-selection]');
    if (wikiClearMoveSelectionButton) {
      clearWikiMoveSelection(wikiClearMoveSelectionButton.dataset.wikiClearMoveSelection || state.knowledgeTab);
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiBulkMoveButton = event.target.closest('[data-wiki-bulk-move]');
    if (wikiBulkMoveButton) {
      const layer = wikiTreeLayer(wikiBulkMoveButton.dataset.wikiBulkMove || state.knowledgeTab);
      void bulkMoveDocuments(layer);
      return true;
    }

    const wikiBulkDeleteButton = event.target.closest('[data-wiki-bulk-delete]');
    if (wikiBulkDeleteButton) {
      const layer = wikiTreeLayer(wikiBulkDeleteButton.dataset.wikiBulkDelete || state.knowledgeTab);
      void bulkDeleteDocuments(layer);
      return true;
    }
    return false;
  }

  function handleFolderAndFilterClick(event) {
    const wikiTagFilterButton = event.target.closest('[data-wiki-filter-tag]');
    if (wikiTagFilterButton) {
      state.knowledgeTab = 'wiki';
      state.knowledgeSurface = 'catalog';
      state.wikiTagFilter = wikiTagFilterButton.dataset.wikiFilterTag || '';
      state.wikiSelectedPath = '';
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiClearTagFilterButton = event.target.closest('[data-wiki-clear-tag-filter]');
    if (wikiClearTagFilterButton) {
      state.wikiTagFilter = '';
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiFilterLoadMoreButton = event.target.closest('[data-wiki-filter-load-more]');
    if (wikiFilterLoadMoreButton) {
      const layer = wikiFilterLoadMoreButton.dataset.wikiFilterLoadMore || state.knowledgeTab;
      void loadMoreWikiFilterDocs(layer);
      return true;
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
      return true;
    }

    const wikiAddFolderButton = event.target.closest('[data-wiki-add-folder]');
    if (wikiAddFolderButton) {
      const parentPath = wikiAddFolderButton.dataset.wikiAddFolder || wikiAddFolderButton.dataset.wikiFolderLayer || 'wiki';
      const layer = wikiAddFolderButton.dataset.wikiFolderLayer || (String(parentPath).startsWith('raw') ? 'raw' : 'wiki');
      state.wikiFolderMoveDraft = null;
      openWikiFolderDraft('create', { layer, parentPath });
      renderKnowledgeWorkbench();
      refreshKnowledgeInputFocus();
      return true;
    }

    const wikiRenameFolderButton = event.target.closest('[data-wiki-rename-folder]');
    if (wikiRenameFolderButton) {
      const pathValue = wikiRenameFolderButton.dataset.wikiRenameFolder || '';
      const layer = wikiRenameFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return true;
      const parent = pathValue.split('/').filter(Boolean).slice(0, -1).join('/');
      const name = pathValue.split('/').filter(Boolean).pop() || '';
      state.wikiFolderMoveDraft = null;
      openWikiFolderDraft('rename', { layer, parentPath: parent || layer, path: pathValue, name });
      renderKnowledgeWorkbench();
      refreshKnowledgeInputFocus();
      return true;
    }

    const wikiMoveFolderButton = event.target.closest('[data-wiki-move-folder]');
    if (wikiMoveFolderButton) {
      const pathValue = wikiMoveFolderButton.dataset.wikiMoveFolder || '';
      const layer = wikiMoveFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return true;
      state.wikiFolderDraft = null;
      openWikiFolderMoveDraft({ layer, path: pathValue });
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiFolderDraftPanel = event.target.closest('[data-wiki-folder-draft-panel]');
    if (wikiFolderDraftPanel && !event.target.closest('button')) {
      refreshKnowledgeInputFocus();
      return true;
    }

    const wikiFolderDraftSaveButton = event.target.closest('[data-wiki-folder-draft-save]');
    if (wikiFolderDraftSaveButton) {
      const draft = state.wikiFolderDraft && typeof state.wikiFolderDraft === 'object' ? state.wikiFolderDraft : null;
      const mode = draft?.mode === 'rename' ? 'rename' : 'create';
      void (mode === 'rename' ? renameFolder() : createFolder());
      return true;
    }

    const wikiFolderDraftCancelButton = event.target.closest('[data-wiki-folder-draft-cancel]');
    if (wikiFolderDraftCancelButton) {
      state.wikiFolderDraft = null;
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiFolderMoveSaveButton = event.target.closest('[data-wiki-folder-move-save]');
    if (wikiFolderMoveSaveButton) {
      void moveFolder();
      return true;
    }

    const wikiFolderMoveCancelButton = event.target.closest('[data-wiki-folder-move-cancel]');
    if (wikiFolderMoveCancelButton) {
      state.wikiFolderMoveDraft = null;
      renderKnowledgeWorkbench();
      return true;
    }

    const wikiDeleteFolderButton = event.target.closest('[data-wiki-delete-folder]');
    if (wikiDeleteFolderButton) {
      const pathValue = wikiDeleteFolderButton.dataset.wikiDeleteFolder || '';
      const layer = wikiDeleteFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return true;
      void deleteFolder(pathValue, layer);
      return true;
    }
    return false;
  }

  function handleReorderDocumentClick(event) {
    const wikiReorderButton = event.target.closest('[data-wiki-reorder-doc]');
    if (wikiReorderButton) {
      const docPath = wikiReorderButton.dataset.wikiReorderDoc || '';
      const dir = Number(wikiReorderButton.dataset.wikiReorderDir || 0);
      void reorderDocuments(docPath, dir);
      return true;
    }
    return false;
  }

  function handleWorkbenchNavigationClick(event) {
    const tabButton = event.target.closest('[data-knowledge-tab]');
    if (tabButton) {
      const nextTab = 'wiki';
      if (nextTab !== state.knowledgeTab && !confirmWikiNavigation('', { force: true })) return true;
      state.knowledgeTab = nextTab;
      state.knowledgeNavKey = 'all';
      state.knowledgeSurface = 'catalog';
      clearWikiEditorMode();
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      return true;
    }

    const mobileBackButton = event.target.closest('[data-knowledge-mobile-back]');
    if (mobileBackButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      return true;
    }
    return false;
  }

  return {
    handleOrganizerCancel,
    handleOrganizerChange,
    handleCatalogHeaderAndOrganizerClick,
    handleCatalogNavigationClick,
    handleClearFiltersClick,
    handleTreeSelectionClick,
    handleBulkSelectionClick,
    handleFolderAndFilterClick,
    handleReorderDocumentClick,
    handleWorkbenchNavigationClick
  };
}

module.exports = { createKnowledgeCatalogEvents };
