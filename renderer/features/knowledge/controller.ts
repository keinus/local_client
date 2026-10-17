function createKnowledgeController({
  state,
  docDetailCache,
  slugifyClient,
  lintFindings,
  tree,
  catalog = {},
  editor,
  review,
  imports,
  addData,
  view,
  library = {},
  getAppApi,
  withUiBusy,
  jobService,
  callbacks
}) {
  const {
    treeLayer: wikiTreeLayer,
    pathLayer: wikiPathLayer,
    normalizeTreeParentPath: normalizeWikiTreeParentPath,
    treeCacheKey: wikiTreeCacheKey,
    treeChildrenForPath: wikiTreeChildrenForPath,
    cacheTreeChildren: cacheWikiTreeChildren,
    treeLoadedDocCount: wikiTreeLoadedDocCount,
    treeHasMoreDocs: wikiTreeHasMoreDocs,
    treeNextPageOffset: wikiTreeNextPageOffset,
    isTreePathLoading: isWikiTreePathLoading,
    treeRefreshPathsForDocMove: wikiTreeRefreshPathsForDocMove,
    treeRootPath: wikiTreeRootPath,
    removeDocPathFromState: removeWikiDocPathFromState,
    mergeDocs: mergeWikiDocs,
    availableCategories: wikiAvailableCategories,
    docByPath: wikiDocByPath,
    filterModeActive: wikiFilterModeActive,
    filterCacheKey: wikiFilterCacheKey,
    filterSearchQuery: wikiFilterSearchQuery,
    mergeRowsByPath: mergeWikiRowsByPath,
    filterLoading: wikiFilterLoading,
    filterCache: wikiFilterCache,
    captureListScroll: captureKnowledgeListScroll,
    restoreListScroll: restoreKnowledgeListScroll,
    initialPageRenderLimit: WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT,
    nodePageRenderLimit: WIKI_TREE_NODE_PAGE_RENDER_LIMIT,
    filterPageLimit: WIKI_LIST_FILTER_PAGE_LIMIT,
    docs: wikiDocs,
    filteredRawDocs: filteredWikiRawDocs,
    filteredPages: filteredWikiPages,
    parentFolderPathForDoc: wikiParentFolderPathForDoc,
    nextSortOrderForCategory: nextWikiSortOrderForCategory,
    rewriteClientPathState: rewriteWikiClientPathState,
    removeClientPathState: removeWikiClientPathState,
    treeAncestorPaths: wikiTreeAncestorPaths,
    folderDescendantDocCount: wikiFolderDescendantDocCount,
    docFileName: wikiDocFileName,
    sortOrder: wikiSortOrder,
    pageCategory: wikiPageCategory,
    sortablePagesForCategory: wikiSortablePagesForCategory,
    selectedMoveDocs: selectedWikiMoveDocs,
    selectedDeleteDocs: selectedWikiDeleteDocs,
    clearMoveSelection: clearWikiMoveSelection,
    folderDraftTargetPath: wikiFolderDraftTargetPath,
    folderMoveTargetPath: wikiFolderMoveTargetPath,
    removeTreeCollapsedPathPrefix: removeWikiTreeCollapsedPathPrefix,
    canDeleteDoc: canDeleteWikiDoc
  } = tree;
  const {
    sourceDraftIsDirty: wikiSourceDraftIsDirty,
    sourceEditorValue: wikiSourceEditorValue,
    sourceDraftState: wikiSourceDraftState,
    clearSourceDraft: clearWikiSourceDraft,
    clearEditorMode: clearWikiEditorMode,
    clearEditorBaseline: clearWikiEditorBaseline,
    isStackMode: isKnowledgeStackMode,
    setMobilePane: setKnowledgeMobilePane,
    typeFromPath: wikiTypeFromPath,
    docManagementMode: wikiDocManagementMode,
    detailFormPayload: wikiDetailFormPayload
  } = editor;
  const {
    normalizeChangeSet: normalizeWikiChangeSet,
    rememberChangeSet: rememberWikiChangeSet,
    hydrateCurrentDocs: hydrateWikiChangeSetCurrentDocs,
    resetToRawSourceDetail,
    findChangeSet: findWikiChangeSet,
    collectChangeSetDraft: collectWikiChangeSetDraft,
    includedItemIds: includedWikiChangeSetItemIds,
    coverageBlockReason: wikiChangeSetCoverageBlockReason,
    buildApplyPayload: buildWikiChangeSetApplyPayload,
    clearDraft: clearMaterializeDraft,
    isSingleMaterializeChangeSet,
    activeMaterializedDocForRaw,
    activeMaterializeStreamForRaw,
    collectMaterializedDoc
  } = review;
  const {
    renderWorkbench: renderKnowledgeWorkbench,
    renderSummary: renderKnowledgeSummary,
    showNotice: showIngestNotice,
    sourceDisplayTitle: wikiSourceDisplayTitle,
    renderImportStatuses: renderKnowledgeImportStatuses
  } = view;
  const {
    refreshJobs,
    cancelSelectedJob,
    latestVectorRebuildJob,
    latestVectorDrainJob,
    activeVectorRebuildJob,
    activeVectorDrainJob
  } = jobService;
  const {
    formatNumber,
    setInfo,
    setView,
    renderWorkspaceSidebar,
    renderWorkspaceConversation,
    parseTags
  } = callbacks;

  function knowledgeAppApi() {
    return getAppApi();
  }

  function cacheWikiDocDetail(doc) {
    if (doc?.path) {
      docDetailCache()[String(doc.path)] = doc;
    }
    return doc || null;
  }

  async function loadWikiTreeChildren(layer, parentPath, options = {}) {
    const layerValue = wikiTreeLayer(layer);
    const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
    const key = wikiTreeCacheKey(layerValue, pathValue);
    const append = Boolean(options.append);
    const pageOffset = Math.max(0, Number(options.pageOffset || 0));
    const pageLimit = Math.max(1, Math.min(
      WIKI_TREE_NODE_PAGE_RENDER_LIMIT,
      Number(options.pageLimit || (append ? WIKI_TREE_NODE_PAGE_RENDER_LIMIT : WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT))
    ));
    if (!append && !options.force && state.wikiTreeChildrenByPath?.[key]?.loaded) {
      return state.wikiTreeChildrenByPath[key];
    }
    if (state.wikiTreeLoadingPaths?.[key]) {
      return state.wikiTreeChildrenByPath?.[key] || null;
    }
    state.wikiTreeLoadingPaths = { ...(state.wikiTreeLoadingPaths || {}), [key]: true };
    state.wikiTreeErrorByPath = { ...(state.wikiTreeErrorByPath || {}), [key]: '' };
    if (!options.skipRender) renderKnowledgeWorkbench();
    try {
      const payload = await knowledgeAppApi().wikiListTreeChildren({
        layer: layerValue,
        parentPath: pathValue,
        pageLimit,
        pageOffset,
        includeBody: false
      });
      delete state.wikiTreeLoadingPaths[key];
      const normalized = cacheWikiTreeChildren(layerValue, pathValue, payload, { append });
      return normalized;
    } catch (err) {
      delete state.wikiTreeLoadingPaths[key];
      state.wikiTreeErrorByPath = {
        ...(state.wikiTreeErrorByPath || {}),
        [key]: err.message || 'wiki_tree_load_failed'
      };
      throw err;
    } finally {
      if (!options.skipRender) renderKnowledgeWorkbench();
    }
  }

  async function reloadWikiTreePaths(layer, parentPaths = []) {
    const layerValue = wikiTreeLayer(layer);
    const paths = [...new Set((Array.isArray(parentPaths) ? parentPaths : [])
      .map((pathValue) => normalizeWikiTreeParentPath(layerValue, pathValue))
      .filter(Boolean))];
    await Promise.all(paths.map((pathValue) => {
      const cached = wikiTreeChildrenForPath(layerValue, pathValue);
      const pageLimit = Math.max(WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT, wikiTreeLoadedDocCount(cached));
      return loadWikiTreeChildren(layerValue, pathValue, {
        force: true,
        skipRender: true,
        pageLimit
      });
    }));
  }

  async function refreshWikiStateAfterDocMove(oldPath, newPath, movedDoc = null, options = {}) {
    const targetPath = String(movedDoc?.path || newPath || '').trim();
    const layerValue = wikiPathLayer(targetPath || oldPath, options.layer || movedDoc?.layer || 'wiki');
    if (String(oldPath || '').trim() && String(oldPath || '').trim() !== targetPath) {
      removeWikiDocPathFromState(oldPath);
    }
    if (movedDoc?.path) {
      mergeWikiDocs([{ ...movedDoc, layer: movedDoc.layer || layerValue }]);
      cacheWikiDocDetail({ ...movedDoc, layer: movedDoc.layer || layerValue });
    }
    const refreshPaths = wikiTreeRefreshPathsForDocMove(oldPath, targetPath || newPath, layerValue);
    await reloadWikiTreePaths(layerValue, refreshPaths.length ? refreshPaths : [wikiTreeRootPath(layerValue)]);
    if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
      state.wikiCategoryFilter = 'all';
    }
    if (targetPath && (!state.wikiSelectedPath || String(state.wikiSelectedPath || '') === String(oldPath || ''))) {
      state.wikiSelectedPath = targetPath;
    }
    if (targetPath) library.rewritePath?.(oldPath, targetPath);
    if (!wikiDocByPath(state.wikiSelectedPath)) {
      state.wikiSelectedPath = targetPath || state.wikiDocs[0]?.path || '';
    }
    await refreshSelectedWikiDocDetail();
    callbacks.renderVectorStatus();
  }

  async function refreshWikiStateAfterDocBulkMove(oldPaths = [], movedDocs = [], options = {}) {
    const moved = Array.isArray(movedDocs) ? movedDocs : [];
    const layerValue = wikiTreeLayer(options.layer || moved[0]?.layer || state.knowledgeTab);
    const previousPaths = Array.isArray(oldPaths) ? oldPaths.map((pathValue) => String(pathValue || '').trim()).filter(Boolean) : [];
    previousPaths.forEach((pathValue) => removeWikiDocPathFromState(pathValue));
    if (moved.length) {
      mergeWikiDocs(moved.map((row) => ({ ...row, layer: row.layer || layerValue })));
      moved.forEach((row) => cacheWikiDocDetail({ ...row, layer: row.layer || layerValue }));
    }
    const refreshPaths = new Set();
    previousPaths.forEach((pathValue, index) => {
      const nextPath = String(moved[index]?.path || '').trim();
      wikiTreeRefreshPathsForDocMove(pathValue, nextPath, layerValue)
        .forEach((parentPath) => refreshPaths.add(parentPath));
    });
    await reloadWikiTreePaths(layerValue, refreshPaths.size ? [...refreshPaths] : [wikiTreeRootPath(layerValue)]);
    if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
      state.wikiCategoryFilter = 'all';
    }
    if (moved[0]?.path) state.wikiSelectedPath = moved[0].path;
    previousPaths.forEach((pathValue, index) => {
      const nextPath = String(moved[index]?.path || '').trim();
      if (nextPath) library.rewritePath?.(pathValue, nextPath);
    });
    if (!wikiDocByPath(state.wikiSelectedPath)) {
      state.wikiSelectedPath = moved[0]?.path || state.wikiDocs[0]?.path || '';
    }
    await refreshSelectedWikiDocDetail();
    callbacks.renderVectorStatus();
  }

  async function refreshWikiStateAfterDocBulkDelete(deletedPaths = [], options = {}) {
    const layerValue = wikiTreeLayer(options.layer || state.knowledgeTab);
    const previousPaths = Array.isArray(deletedPaths) ? deletedPaths.map((pathValue) => String(pathValue || '').trim()).filter(Boolean) : [];
    previousPaths.forEach((pathValue) => removeWikiDocPathFromState(pathValue));
    library.removePaths?.(previousPaths);
    const refreshPaths = new Set();
    previousPaths.forEach((pathValue) => {
      wikiTreeAncestorPaths(wikiParentFolderPathForDoc(pathValue, layerValue), layerValue)
        .forEach((parentPath) => refreshPaths.add(parentPath));
    });
    await reloadWikiTreePaths(layerValue, refreshPaths.size ? [...refreshPaths] : [wikiTreeRootPath(layerValue)]);
    if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
      state.wikiCategoryFilter = 'all';
    }
    if (!wikiDocByPath(state.wikiSelectedPath)) {
      state.wikiSelectedPath = state.wikiDocs.find((row) => wikiPathLayer(row.path, row.layer || layerValue) === layerValue)?.path || '';
    }
    await refreshSelectedWikiDocDetail();
    callbacks.renderVectorStatus();
  }

  async function loadMoreWikiTreeDocs(layer, parentPath) {
    const layerValue = wikiTreeLayer(layer);
    const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
    const existing = wikiTreeChildrenForPath(layerValue, pathValue);
    if (!wikiTreeHasMoreDocs(existing) || isWikiTreePathLoading(layerValue, pathValue)) return;
    const nextOffset = wikiTreeNextPageOffset(existing);
    const snapshot = captureKnowledgeListScroll();
    try {
      await loadWikiTreeChildren(layerValue, pathValue, {
        append: true,
        pageOffset: nextOffset,
        skipRender: true
      });
    } catch (err) {
      showIngestNotice(`목록 추가 로드 실패: ${err.message}`, 'danger');
    } finally {
      renderKnowledgeWorkbench();
      restoreKnowledgeListScroll(snapshot);
    }
  }

  async function loadWikiFilterDocs(layer = 'wiki', options = {}) {
    const layerValue = wikiTreeLayer(layer);
    if (!wikiFilterModeActive(layerValue)) return [];
    const key = wikiFilterCacheKey(layerValue);
    const cached = state.wikiFilterDocsByKey?.[key];
    const append = Boolean(options.append && cached?.loaded);
    if (!append && !options.force && cached?.loaded) return cached.docs || [];
    if (state.wikiFilterLoadingByKey?.[key]) return cached?.docs || [];
    state.wikiFilterLoadingByKey = { ...(state.wikiFilterLoadingByKey || {}), [key]: true };
    state.wikiFilterErrorByKey = { ...(state.wikiFilterErrorByKey || {}), [key]: '' };
    if (!options.skipRender) renderKnowledgeWorkbench();
    try {
      const pageOffset = append
        ? Math.max(0, Number(cached?.nextPageOffset || 0))
        : Math.max(0, Number(options.pageOffset || 0));
      const pageLimit = WIKI_LIST_FILTER_PAGE_LIMIT;
      const rows = await knowledgeAppApi().wikiListDocs({
        layer: layerValue,
        status: 'active',
        query: wikiFilterSearchQuery(layerValue),
        searchScope: layerValue === 'wiki' ? state.wikiSearchScope : 'all',
        category: layerValue === 'wiki' ? state.wikiCategoryFilter : '',
        sourceFilter: layerValue === 'wiki' ? state.wikiSourceFilter : '',
        sortMode: layerValue === 'wiki' ? (state.wikiSortMode === 'collection' ? 'sidebar' : state.wikiSortMode) : 'updated',
        sortDirection: layerValue === 'wiki' ? state.knowledgeCatalogSortDirection : '',
        parentPath: layerValue === 'wiki' && state.knowledgeNavKey === 'collection' ? state.knowledgeActiveCollectionPath : '',
        ...(layerValue === 'wiki' && ['favorites', 'recent'].includes(state.knowledgeNavKey)
          ? { paths: state.knowledgeNavKey === 'favorites' ? state.wikiFavoritePaths || [] : state.wikiRecentPaths || [] }
          : {}),
        tag: layerValue === 'wiki' ? state.wikiTagFilter : '',
        limit: pageLimit + 1,
        offset: pageOffset,
        includeBody: false
      });
      delete state.wikiFilterLoadingByKey[key];
      const fetched = Array.isArray(rows) ? rows : [];
      const pageDocs = fetched.slice(0, pageLimit);
      const docs = append ? mergeWikiRowsByPath(cached?.docs || [], pageDocs) : pageDocs;
      state.wikiFilterDocsByKey = {
        ...(state.wikiFilterDocsByKey || {}),
        [key]: {
          docs,
          loaded: true,
          hasMore: fetched.length > pageLimit,
          nextPageOffset: pageOffset + pageDocs.length
        }
      };
      mergeWikiDocs(pageDocs);
      return docs;
    } catch (err) {
      delete state.wikiFilterLoadingByKey[key];
      state.wikiFilterErrorByKey = {
        ...(state.wikiFilterErrorByKey || {}),
        [key]: err.message || 'wiki_filter_load_failed'
      };
      throw err;
    } finally {
      if (!options.skipRender) renderKnowledgeWorkbench();
    }
  }

  function ensureWikiFilterDocs(layer = 'wiki') {
    if (!wikiFilterModeActive(layer)) return;
    if (state.wikiLibraryLoading || state.wikiFilterErrorByKey?.[wikiFilterCacheKey(layer)]) return;
    if (wikiFilterLoading(layer) || wikiFilterCache(layer)?.loaded) return;
    void loadWikiFilterDocs(layer, { skipRender: true })
      .then(() => renderKnowledgeWorkbench())
      .catch((err) => {
        showIngestNotice(`목록 검색 실패: ${err.message}`, 'danger');
        renderKnowledgeWorkbench();
      });
  }

  async function loadMoreWikiFilterDocs(layer = 'wiki') {
    const layerValue = wikiTreeLayer(layer);
    const cache = wikiFilterCache(layerValue);
    if (!cache?.hasMore || wikiFilterLoading(layerValue)) return;
    const snapshot = captureKnowledgeListScroll();
    try {
      await loadWikiFilterDocs(layerValue, { append: true, skipRender: true });
    } catch (err) {
      showIngestNotice(`紐⑸줉 異붽? 濡쒕뱶 ?ㅽ뙣: ${err.message}`, 'danger');
    } finally {
      renderKnowledgeWorkbench();
      restoreKnowledgeListScroll(snapshot);
    }
  }

  async function loadWikiDocDetail(docPath) {
    const pathValue = String(docPath || '').trim();
    if (!pathValue || typeof knowledgeAppApi()?.wikiGetDoc !== 'function') return null;
    state.wikiDocLoadingPath = pathValue;
    state.wikiDocErrorByPath = { ...(state.wikiDocErrorByPath || {}), [pathValue]: '' };
    renderKnowledgeWorkbench();
    try {
      const detail = await knowledgeAppApi().wikiGetDoc({ path: pathValue });
      if (!detail?.path) {
        throw new Error('문서를 찾을 수 없습니다. 문서 목록을 새로고침한 뒤 다시 시도하세요.');
      }
      return cacheWikiDocDetail(detail);
    } catch (err) {
      state.wikiDocErrorByPath = { ...(state.wikiDocErrorByPath || {}), [pathValue]: String(err?.message || err) };
      throw err;
    } finally {
      if (state.wikiDocLoadingPath === pathValue) state.wikiDocLoadingPath = '';
    }
  }

  async function refreshSelectedWikiDocDetail() {
    const selected = wikiDocByPath(state.wikiSelectedPath) || wikiDocs()[0];
    if (!selected?.path) return null;
    return loadWikiDocDetail(selected.path);
  }

  async function refreshWikiChangeSets() {
    if (typeof knowledgeAppApi()?.wikiListChangeSets !== 'function') return [];
    try {
      const out = await knowledgeAppApi().wikiListChangeSets({ limit: 50 });
      const rows = Array.isArray(out) ? out : Array.isArray(out?.changeSets) ? out.changeSets : Array.isArray(out?.change_sets) ? out.change_sets : [];
      const refreshed = rows.map(normalizeWikiChangeSet).filter((row) => row && ['draft', 'draft_ready', 'conflict', 'pending'].includes(String(row.status || 'draft').toLowerCase()));
      const refreshedIds = new Set(refreshed.map((row) => String(row.id || '')));
      const localConflicts = (state.wikiChangeSets || []).filter((row) => String(row?.status || '').toLowerCase() === 'conflict' && !refreshedIds.has(String(row?.id || '')));
      state.wikiChangeSets = [...refreshed, ...localConflicts].slice(0, 50);
      state.wikiChangeSets.forEach(rememberWikiChangeSet);
      return state.wikiChangeSets;
    } catch {
      return [];
    }
  }

  function wikiDirectCreateDraftFromSource(raw) {
    const linkedPath = String(Array.isArray(raw?.linked_wiki_paths) ? raw.linked_wiki_paths.find(Boolean) || '' : '').trim();
    const linkedWiki = linkedPath ? wikiDocByPath(linkedPath) : null;
    const explicitTitle = String(raw?.title || '').trim();
    const title = explicitTitle || String(linkedWiki?.title || wikiSourceDisplayTitle(raw) || 'Source Wiki');
    const slug = slugifyClient(title || raw?.path || 'source');
    const rawPath = String(raw?.path || '').trim();
    const body = String(raw?.body_markdown || raw?.bodyMarkdown || '').trim();
    return {
      layer: 'wiki',
      type: linkedWiki?.type || 'source_summary',
      category: linkedWiki?.category || 'source_summary',
      sort_order: linkedWiki?.sort_order || nextWikiSortOrderForCategory('source_summary'),
      path: linkedPath || `wiki/sources/${slug}.md`,
      title,
      summary: String(raw?.summary || title || '').trim(),
      tags: Array.isArray(raw?.tags) ? raw.tags : [],
      body_markdown: [
        `# ${title}`,
        '',
        rawPath ? `Source: [[${rawPath}|${title}]]` : '',
        '',
        body
      ].filter((part) => String(part || '').trim()).join('\n'),
      revision: 1
    };
  }

  function wikiDirectSourceProvenance(raw, draft) {
    const rawPath = String(raw?.path || '').trim();
    const sourceRevision = Number(raw?.source_revision || raw?.sourceRevision || 1);
    const sourceHash = String(raw?.content_hash || raw?.contentHash || '');
    const rawBody = String(raw?.body_markdown || raw?.bodyMarkdown || '');
    const quote = rawBody.slice(0, 280);
    const claimId = `claim-${slugifyClient(rawPath || draft?.title || 'source')}-summary`;
    const claimText = String(raw?.summary || draft?.summary || draft?.title || 'Source summary').trim();
    return {
      claims: [{ claimId, text: claimText, type: 'summary', confidence: 1, status: 'active' }],
      evidence: [{
        claimId,
        evidenceId: `evidence-${slugifyClient(rawPath || draft?.title || 'source')}-${sourceRevision}`,
        sourcePath: rawPath,
        sourceRevision,
        sourceHash,
        locator: 'body',
        quoteOffset: 0,
        quoteLength: quote.length,
        quote,
        confidence: 1
      }],
      sourceLinks: [{ sourcePath: rawPath, sourceRevision, sourceHash, linkType: 'source' }]
    };
  }

  function expandedWikiTreePaths(layer) {
    const layerValue = wikiTreeLayer(layer);
    return Object.entries(state.wikiTreeCollapsedPaths || {})
      .filter(([pathValue, collapsed]) => collapsed === false && wikiPathLayer(pathValue, layerValue) === layerValue)
      .map(([pathValue]) => normalizeWikiTreeParentPath(layerValue, pathValue))
      .filter((pathValue) => pathValue !== layerValue)
      .filter((pathValue) => layerValue !== 'wiki' || pathValue.split('/').slice(1, -1).every((_part, index) => {
        const ancestor = pathValue.split('/').slice(0, index + 2).join('/');
        return state.wikiTreeCollapsedPaths?.[ancestor] === false && !(state.knowledgeCollapsedCollections || []).includes(ancestor);
      }))
      .sort((left, right) => left.split('/').length - right.split('/').length || left.localeCompare(right, 'ko'));
  }

  async function rehydrateExpandedWikiTreePaths() {
    for (const layer of ['wiki', 'raw']) {
      for (const pathValue of expandedWikiTreePaths(layer)) {
        try {
          await loadWikiTreeChildren(layer, pathValue, { force: true, skipRender: true });
        } catch {
          removeWikiTreeCollapsedPathPrefix(pathValue);
        }
      }
    }
  }

  async function refreshWikiState() {
    if (typeof knowledgeAppApi()?.wikiInit !== 'function') return;
    const selectedPathBeforeRefresh = String(state.wikiSelectedPath || '').trim();
    state.wikiLibraryLoading = true;
    renderKnowledgeWorkbench();
    try {
      await knowledgeAppApi().wikiInit();
      const stats = await knowledgeAppApi().wikiStats();
      state.wikiStats = stats || null;
      state.wikiDocs = [];
      state.wikiFolders = [];
      state.wikiDocDetails = {};
      state.wikiTreeChildrenByPath = {};
      state.wikiTreeLoadingPaths = {};
      state.wikiTreeErrorByPath = {};
      state.wikiFilterDocsByKey = {};
      state.wikiFilterLoadingByKey = {};
      state.wikiFilterErrorByKey = {};
      await Promise.all([
        loadWikiTreeChildren('wiki', 'wiki', { force: true, skipRender: true }),
        loadWikiTreeChildren('raw', 'raw', { force: true, skipRender: true }),
        refreshWikiChangeSets()
      ]);
      await rehydrateExpandedWikiTreePaths();
      await loadWikiFilterDocs('wiki', { force: true, skipRender: true });
      if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
        state.wikiCategoryFilter = 'all';
      }
      if (selectedPathBeforeRefresh && !wikiDocByPath(selectedPathBeforeRefresh)) {
        try {
          const selectedDetail = await loadWikiDocDetail(selectedPathBeforeRefresh);
          if (selectedDetail?.path) mergeWikiDocs([selectedDetail]);
        } catch {
          // The selected item may have been deleted by the action that triggered this refresh.
        }
      }
      if (!wikiDocByPath(state.wikiSelectedPath)) {
        const fallback = library.preferredDocument?.(state.wikiDocs, 'wiki');
        state.wikiSelectedPath = fallback?.path || '';
        if (fallback) library.rememberSelection?.(fallback.path, 'wiki');
      }
      if (state.knowledgeSurface !== 'catalog' || state.knowledgeTab === 'raw') {
        await refreshSelectedWikiDocDetail();
      }
      callbacks.renderVectorStatus();
    } finally {
      state.wikiLibraryLoading = false;
    }
  }

  async function syncVectorState() {
    const activeDrain = activeVectorDrainJob();
    const latestDrain = latestVectorDrainJob();
    const activeRebuild = activeVectorRebuildJob();
    const latestRebuild = latestVectorRebuildJob();
    state.wikiVectorDrainJobId = String(activeDrain?.job_id || latestDrain?.job_id || state.wikiVectorDrainJobId || '').trim();
    state.wikiVectorRebuildJobId = String(activeRebuild?.job_id || latestRebuild?.job_id || state.wikiVectorRebuildJobId || '').trim();

    const terminalStatuses = ['completed', 'failed', 'canceled'];
    const completedDrainId = terminalStatuses.includes(String(latestDrain?.status || '')) ? String(latestDrain?.job_id || '').trim() : '';
    const completedRebuildId = terminalStatuses.includes(String(latestRebuild?.status || '')) ? String(latestRebuild?.job_id || '').trim() : '';
    const drainChanged = completedDrainId && completedDrainId !== String(state.lastAppliedWikiVectorDrainJobId || '').trim();
    const rebuildChanged = completedRebuildId && completedRebuildId !== String(state.lastAppliedWikiVectorRebuildJobId || '').trim();
    if (!drainChanged && !rebuildChanged) {
      if ((activeDrain || activeRebuild) && state.view === 'admin' && state.adminSection === 'operations') {
        state.wikiStats = await knowledgeAppApi().wikiStats() || null;
      }
      return;
    }
    if (drainChanged) state.lastAppliedWikiVectorDrainJobId = completedDrainId;
    if (rebuildChanged) state.lastAppliedWikiVectorRebuildJobId = completedRebuildId;
    await Promise.all([refreshWikiState(), callbacks.refreshAdminStatus()]);
  }

  async function refreshKbStats(options = {}) {
    await refreshWikiState();
    renderKnowledgeSummary();
    renderKnowledgeWorkbench();
    renderWorkspaceSidebar();
    renderWorkspaceConversation();
  }

  function handleWikiMaterializeStream(event) {
    if (!event || event.streamRequestId !== state.wikiMaterializeStreamRequestId) return;
    if (!event.done && !event.error) return;
    const rawPath = String(event.path || state.wikiMaterializingPath || '').trim();
    if (!rawPath) return;
    const previous = activeMaterializeStreamForRaw(rawPath) || {
      streamRequestId: event.streamRequestId,
      startedAt: Date.now()
    };
    const next = {
      ...previous,
      streamRequestId: event.streamRequestId,
      done: Boolean(event.done),
      error: String(event.error || previous.error || '')
    };
    state.wikiMaterializeStreamDrafts = {
      ...(state.wikiMaterializeStreamDrafts || {}),
      [rawPath]: next
    };
    if (event.error) {
      showIngestNotice(`LLM stream error: ${event.error}`, 'warning');
    }
  }

  async function runWikiAction(fn, successMessage = 'LLM Wiki 작업이 완료되었습니다.', options = {}) {
    return withUiBusy(async () => {
      try {
        const out = await fn();
        setInfo('ingestResult', out);
        const message = typeof successMessage === 'function' ? successMessage(out) : successMessage;
        if (message) {
          showIngestNotice(message, 'good');
        }
        if (typeof options.refresh === 'function') {
          await options.refresh(out);
        } else {
          await refreshWikiState();
        }
        renderKnowledgeSummary();
        renderKnowledgeWorkbench();
        renderWorkspaceSidebar();
        return out;
      } catch (err) {
        showIngestNotice(friendlyWikiErrorMessage(err), 'danger');
        setInfo('ingestResult', `오류: ${err.message}`);
        return null;
      }
    });
  }

  function friendlyWikiErrorMessage(err) {
    const message = String(err?.message || err || '');
    if (message.includes('UNIQUE constraint failed: wiki_docs.path')) return '같은 경로의 Wiki가 이미 있습니다. 문서 정보에서 경로를 바꾼 뒤 저장하세요.';
    if (message.includes('wiki_path_exists') || message.includes('wiki_folder_exists')) return '대상 컬렉션에 같은 이름의 항목이 있습니다. 다른 컬렉션을 선택하세요.';
    if (message.includes('invalid_materialize_llm_json')) {
      const preview = message.split('invalid_materialize_llm_json:')[1];
      return preview
        ? `LLM 응답을 Wiki 정리본으로 해석하지 못했습니다. 응답 일부: ${preview}`
        : 'LLM 응답을 Wiki 정리본 JSON 또는 Markdown으로 해석하지 못했습니다. 모델/업스트림 설정을 확인하세요.';
    }
    if (message.includes('materialize_llm_base_url_required')) return 'LLM upstream URL이 설정되어 있지 않습니다.';
    if (message.includes('materialize_llm_model_required')) return 'LLM 정리에 사용할 모델이 설정되어 있지 않습니다.';
    if (message.includes('materialize_llm_model_not_found')) return `LLM 정리에 사용할 모델을 upstream에서 찾지 못했습니다. Admin의 기본 모델을 현재 실행 중인 모델로 다시 선택하고 설정 저장을 눌러주세요. 상세: ${message}`;
    if (message.includes('Open WebUI: Server Connection Error') || message.includes('Server Connection Error')) {
      return `Open WebUI가 모델 백엔드에 연결하지 못했습니다. 모델 이름과 실행 상태를 확인한 뒤 다시 시도하세요. 상세: ${message}`;
    }
    if (message.includes('materialize_llm_request_failed')) return `LLM 요청이 실패했습니다: ${message}`;
    if (message.includes('materialize_source_coverage_incomplete')) return '원본 반영 검사에서 누락이 발견되어 적용을 중단했습니다. Wiki를 다시 생성하세요.';
    if (message.includes('materialize_selected_items_coverage_incomplete')) return '선택 해제한 Wiki에만 존재하는 원본 정보가 있어 적용할 수 없습니다. 해당 Wiki를 다시 포함하세요.';
    if (message.includes('wiki_materialize_omissions_unreviewed')) return '원본 제외 후보를 모두 확인하고 승인해야 변경을 적용할 수 있습니다.';
    if (message.includes('wiki_change_set_conflict') || message.includes('materialized_doc_conflict')) return 'Wiki가 초안 생성 후 변경되었습니다. 최신 내용을 불러와 변경 초안을 다시 검토하세요.';
    if (message.includes('raw_source_conflict')) return 'Source가 편집을 시작한 뒤 다른 작업에서 변경되었습니다. 최신 Source를 다시 불러온 뒤 수정 내용을 합쳐주세요.';
    if (message.includes('wiki_update_conflict')) return 'Wiki가 편집을 시작한 뒤 다른 작업에서 변경되었습니다. 최신 revision을 다시 연 뒤 수정 내용을 합쳐주세요.';
    if (message.includes('wiki_revision_conflict')) return '문서가 revision 목록을 연 뒤 변경되었습니다. 최신 문서를 불러온 다음 다시 복원하세요.';
    return `오류: ${message}`;
  }

  function mergeWikiDocIntoState(doc, previousPath = '') {
    if (!doc?.path) return doc || null;
    const oldPath = String(previousPath || doc.path);
    const rows = wikiDocs().filter((row) => ![oldPath, String(doc.path)].includes(String(row?.path || '')));
    state.wikiDocs = [...rows, doc];
    if (oldPath !== String(doc.path)) delete docDetailCache()[oldPath];
    cacheWikiDocDetail(doc);
    return doc;
  }

  async function saveWikiRawSourceEditor(rawPath, options = {}) {
    const key = String(rawPath || '').trim();
    const doc = wikiDocByPath(key);
    if (!doc || doc.layer !== 'raw') throw new Error('저장할 Source를 찾을 수 없습니다.');
    if (!wikiSourceDraftIsDirty(key) && !options.force) return doc;
    const bodyMarkdown = Object.prototype.hasOwnProperty.call(options, 'bodyMarkdown')
      ? String(options.bodyMarkdown || '')
      : wikiSourceEditorValue(key);
    const draftUpdatedAt = Number(wikiSourceDraftState(key)?.updatedAt || 0);
    const out = await knowledgeAppApi().wikiReplaceRawSource({
      path: key,
      title: Object.prototype.hasOwnProperty.call(options, 'title') ? options.title : doc.title || wikiSourceDisplayTitle(doc),
      summary: Object.prototype.hasOwnProperty.call(options, 'summary') ? options.summary : doc.summary || '',
      tags: Object.prototype.hasOwnProperty.call(options, 'tags') ? options.tags : Array.isArray(doc.tags) ? doc.tags : [],
      bodyMarkdown,
      expectedSourceRevision: Number(doc.source_revision || doc.sourceRevision || 1),
      baseContentHash: String(doc.content_hash || doc.contentHash || ''),
      editOrigin: options.editOrigin || 'human',
      changeSummary: options.changeSummary || 'source editor save'
    });
    if (out?.status === 'split_required') throw new Error('원본이 너무 큽니다. 본문을 나눠서 저장하세요.');
    const responseDoc = out?.document && typeof out.document === 'object'
      ? out.document
      : out?.doc && typeof out.doc === 'object'
        ? out.doc
        : { ...out, body_markdown: bodyMarkdown };
    let savedDoc = { ...doc, ...responseDoc };
    const savedPath = String(savedDoc?.path || out?.path || key).trim() || key;
    savedDoc.path = savedPath;
    if (typeof knowledgeAppApi()?.wikiGetDoc === 'function') {
      try {
        const refreshed = await knowledgeAppApi().wikiGetDoc({ path: savedPath });
        if (refreshed) savedDoc = { ...savedDoc, ...refreshed };
      } catch {
        // Preserve the saved row plus the pre-save relationship metadata until the next refresh.
      }
    }
    mergeWikiDocIntoState(savedDoc, key);
    const latestDraft = wikiSourceDraftState(key);
    if (latestDraft && Number(latestDraft.updatedAt || 0) !== draftUpdatedAt) {
      state.wikiSourceDrafts = {
        ...(state.wikiSourceDrafts || {}),
        [savedPath]: {
          ...latestDraft,
          baseline: bodyMarkdown,
          dirty: String(latestDraft.value || '') !== bodyMarkdown
        }
      };
      if (savedPath !== key) clearWikiSourceDraft(key);
    } else {
      clearWikiSourceDraft(key);
      if (savedPath !== key) clearWikiSourceDraft(savedPath);
    }
    state.wikiSelectedPath = savedPath;
    return savedDoc;
  }

  async function materializeWikiRawSource(rawPath) {
    const originalPath = String(rawPath || '').trim();
    if (!originalPath || state.wikiMaterializingPath) return null;
    let docPath = originalPath;
    try {
      if (wikiSourceDraftIsDirty(originalPath)) {
        showIngestNotice('Source 편집본을 저장한 뒤 Wiki 변경 초안을 만듭니다.', 'warning');
        const saved = await saveWikiRawSourceEditor(originalPath);
        docPath = String(saved?.path || originalPath);
      }
      resetToRawSourceDetail(docPath);
      if (callbacks.generateSourceWiki && knowledgeAppApi().wikiGetDoc) {
        const source = await knowledgeAppApi().wikiGetDoc({id:docPath});
        if (source?.id) return await callbacks.generateSourceWiki(source);
      }
      const streamRequestId = `wiki-materialize-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      state.wikiMaterializingPath = docPath;
      state.wikiMaterializeStreamRequestId = streamRequestId;
      state.wikiMaterializeStreamDrafts = {
        ...(state.wikiMaterializeStreamDrafts || {}),
        [docPath]: { streamRequestId, startedAt: Date.now() }
      };
      showIngestNotice('기본 설정으로 Wiki를 생성 중입니다. 생성 후 원본 반영 검사를 자동으로 수행합니다.', 'warning');
      renderKnowledgeWorkbench();
      const out = await knowledgeAppApi().wikiMaterializeRawSource({ path: docPath, streamRequestId });
      setInfo('ingestResult', out);
      const normalizedChangeSet = rememberWikiChangeSet(out);
      if (normalizedChangeSet) await hydrateWikiChangeSetCurrentDocs(normalizedChangeSet);
      if (out?.document || Array.isArray(out?.documents) || normalizedChangeSet) {
        state.wikiMaterializedDocs = { ...(state.wikiMaterializedDocs || {}), [docPath]: out };
        delete state.wikiMaterializeStreamDrafts?.[docPath];
        const coverage = normalizedChangeSet?.coverage || out?.coverage || {};
        const coverageCopy = Number(coverage.missingCount || 0) > 0
          ? ` 원본 누락 가능 항목 ${formatNumber(coverage.missingCount)}개를 확인하세요.`
          : Number(coverage.omittedCount || 0) > 0
            ? ` 원본 제외 후보 ${formatNumber(coverage.omittedCount)}개를 확인하세요.`
            : ' 모든 원본 단위가 Wiki에 보존됐습니다.';
        showIngestNotice(normalizedChangeSet ? `Wiki 변경 초안이 준비됐습니다.${coverageCopy}` : 'LLM Wiki를 생성했습니다.', 'good');
      }
      return out;
    } catch (err) {
      const message = String(err?.message || err || '');
      if (message.includes('wiki_materialize_canceled')) {
        showIngestNotice('Wiki 생성을 취소했습니다.', 'neutral');
        setInfo('ingestResult', 'Wiki 생성 취소');
      } else {
        showIngestNotice(friendlyWikiErrorMessage(err), 'danger');
        setInfo('ingestResult', `오류: ${message}`);
      }
      return null;
    } finally {
      state.wikiMaterializingPath = '';
      state.wikiMaterializeStreamRequestId = '';
      delete state.wikiMaterializeStreamDrafts?.[docPath];
      renderKnowledgeSummary();
      renderKnowledgeWorkbench();
    }
  }

  async function cancelWikiMaterialize() {
    const streamRequestId = String(state.wikiMaterializeStreamRequestId || '').trim();
    if (!streamRequestId || typeof knowledgeAppApi()?.wikiCancelMaterialize !== 'function') return;
    const button = document.querySelector('[data-wiki-cancel-materialize]');
    if (button) {
      button.disabled = true;
      button.textContent = '취소 중…';
    }
    try {
      await knowledgeAppApi().wikiCancelMaterialize({
        streamRequestId,
        reason: 'user_canceled'
      });
      showIngestNotice('Wiki 생성을 취소하는 중입니다.', 'neutral');
    } catch (err) {
      if (button) {
        button.disabled = false;
        button.textContent = '취소';
      }
      showIngestNotice(`취소 요청에 실패했습니다: ${String(err?.message || err || '')}`, 'danger');
    }
  }

  async function openWikiChangeSet(changeSetId) {
    const id = String(changeSetId || '').trim();
    if (!id) return;
    let changeSet = findWikiChangeSet(id);
    if (typeof knowledgeAppApi()?.wikiGetChangeSet === 'function') {
      try {
        changeSet = normalizeWikiChangeSet(await knowledgeAppApi().wikiGetChangeSet({ changeSetId: id })) || changeSet;
      } catch {
        // Keep the summary row when the full read is temporarily unavailable.
      }
    }
    changeSet = rememberWikiChangeSet(changeSet);
    if (!changeSet) {
      showIngestNotice('변경 세트를 찾을 수 없습니다.', 'warning');
      return;
    }
    await hydrateWikiChangeSetCurrentDocs(changeSet);
    const sourcePath = String(changeSet.sourcePath || changeSet.items[0]?.sourcePath || '').trim();
    if (sourcePath && wikiDocByPath(sourcePath)?.layer === 'raw') {
      state.wikiMaterializedDocs = {
        ...(state.wikiMaterializedDocs || {}),
        [sourcePath]: { changeSet, documents: changeSet.items, document: changeSet.items[0] }
      };
      state.knowledgeTab = 'raw';
      state.wikiSelectedPath = sourcePath;
    } else {
      const targetPath = changeSet.items[0]?.targetPath || '';
      state.wikiAiDrafts = {
        ...(state.wikiAiDrafts || {}),
        [targetPath]: { changeSet, documents: changeSet.items, document: changeSet.items[0] }
      };
      state.knowledgeTab = 'wiki';
      state.wikiSelectedPath = targetPath;
    }
    clearWikiEditorMode();
    if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
    renderKnowledgeWorkbench();
  }

  async function applyWikiChangeSet(changeSetId) {
    const changeSet = findWikiChangeSet(changeSetId);
    if (!changeSet || typeof knowledgeAppApi()?.wikiApplyChangeSet !== 'function') {
      showIngestNotice('적용할 변경 세트를 찾을 수 없습니다.', 'warning');
      return;
    }
    const editableMaterialize = isSingleMaterializeChangeSet(changeSet);
    const document = editableMaterialize ? collectWikiChangeSetDraft(changeSet.id) : null;
    const includedItemIds = editableMaterialize
      ? []
      : includedWikiChangeSetItemIds(state.wikiChangeSetIncludedById, changeSet);
    if (editableMaterialize && (!document?.itemId || !String(document.bodyMarkdown || '').trim())) {
      showIngestNotice('반영할 편집 초안을 찾을 수 없습니다.', 'warning');
      return;
    }
    if (!editableMaterialize && !includedItemIds.length) {
      showIngestNotice('적용할 Wiki 항목을 하나 이상 선택하세요.', 'warning');
      return;
    }
    const coverageBlockReason = editableMaterialize ? '' : wikiChangeSetCoverageBlockReason(changeSet, {
      includedById: state.wikiChangeSetIncludedById,
      acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
    });
    if (coverageBlockReason) {
      showIngestNotice(coverageBlockReason, 'warning');
      return;
    }
    const applyPayload = buildWikiChangeSetApplyPayload(changeSet, {
      document,
      includedById: state.wikiChangeSetIncludedById,
      acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
    });
    await runWikiAction(async () => {
      let out = null;
      try {
        out = await knowledgeAppApi().wikiApplyChangeSet(applyPayload);
      } catch (err) {
        const message = String(err?.message || err || '');
        if (!message.includes('wiki_change_set_conflict') && !message.includes('materialized_doc_conflict')) throw err;
        changeSet.status = 'conflict';
        await hydrateWikiChangeSetCurrentDocs(changeSet, { force: true });
        showIngestNotice('Wiki가 초안 생성 후 변경되어 적용이 중단됐습니다. 최신 Wiki와 차이를 다시 검토하세요.', 'danger');
        return { ok: false, status: 'conflict', conflicts: [{ message }] };
      }
      const conflicts = Array.isArray(out?.conflicts) ? out.conflicts : [];
      if (conflicts.length || String(out?.status || '').toLowerCase() === 'conflict') {
        changeSet.status = 'conflict';
        await hydrateWikiChangeSetCurrentDocs(changeSet, { force: true });
        showIngestNotice(`충돌 ${formatNumber(conflicts.length || 1)}건이 있어 적용하지 못했습니다. 현재 Wiki와 다시 비교하세요.`, 'danger');
        return out;
      }
      const appliedDocs = Array.isArray(out?.appliedDocs) ? out.appliedDocs : Array.isArray(out?.applied_docs) ? out.applied_docs : [];
      const appliedPaths = appliedDocs
        .map((doc) => String(doc?.path || doc?.targetPath || doc?.target_path || '').trim())
        .filter(Boolean);
      if (!appliedPaths.length) {
        appliedPaths.push(...changeSet.items
          .filter((item) => editableMaterialize || includedItemIds.includes(item.itemId))
          .map((item) => String(item.targetPath || '').trim())
          .filter(Boolean));
      }
      if (state.knowledgeAddData?.changeSetIds?.includes(changeSet.id)) {
        addData.rememberChangeSetResult(changeSet.id, 'applied', appliedPaths);
      }
      state.wikiChangeSets = (state.wikiChangeSets || []).filter((row) => String(row?.id || '') !== String(changeSet.id));
      Object.keys(state.wikiMaterializedDocs || {}).forEach((key) => {
        if (normalizeWikiChangeSet(state.wikiMaterializedDocs[key])?.id === changeSet.id) delete state.wikiMaterializedDocs[key];
      });
      Object.keys(state.wikiAiDrafts || {}).forEach((key) => {
        if (normalizeWikiChangeSet(state.wikiAiDrafts[key])?.id === changeSet.id) delete state.wikiAiDrafts[key];
      });
      state.wikiMaterializeDraftsById = clearMaterializeDraft(state.wikiMaterializeDraftsById, changeSet.id);
      const appliedPath = String(
        appliedPaths[0]
        || ''
      );
      state.knowledgeTab = 'wiki';
      state.wikiSelectedPath = appliedPath;
      clearWikiEditorMode();
      return out;
    }, (out) => {
      if (String(out?.status || '').toLowerCase() === 'conflict' || Array.isArray(out?.conflicts) && out.conflicts.length) return '';
      return editableMaterialize ? 'Wiki 초안을 반영했습니다.' : `Wiki ${formatNumber(includedItemIds.length)}개 변경을 적용했습니다.`;
    });
  }

  async function rejectWikiChangeSet(changeSetId) {
    const changeSet = findWikiChangeSet(changeSetId);
    if (!changeSet || typeof knowledgeAppApi()?.wikiRejectChangeSet !== 'function') {
      showIngestNotice('거절할 변경 세트를 찾을 수 없습니다.', 'warning');
      return;
    }
    if (!window.confirm('이 Wiki 변경 초안 전체를 거절할까요?')) return;
    await runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiRejectChangeSet({ changeSetId: changeSet.id });
      if (state.knowledgeAddData?.changeSetIds?.includes(changeSet.id)) {
        addData.rememberChangeSetResult(changeSet.id, 'rejected', []);
      }
      state.wikiChangeSets = (state.wikiChangeSets || []).filter((row) => String(row?.id || '') !== String(changeSet.id));
      Object.keys(state.wikiMaterializedDocs || {}).forEach((key) => {
        if (normalizeWikiChangeSet(state.wikiMaterializedDocs[key])?.id === changeSet.id) delete state.wikiMaterializedDocs[key];
      });
      Object.keys(state.wikiAiDrafts || {}).forEach((key) => {
        if (normalizeWikiChangeSet(state.wikiAiDrafts[key])?.id === changeSet.id) delete state.wikiAiDrafts[key];
      });
      state.wikiMaterializeDraftsById = clearMaterializeDraft(state.wikiMaterializeDraftsById, changeSet.id);
      return out;
    }, 'Wiki 변경 초안을 거절했습니다.');
  }

  async function draftWikiEditWithLlm(docPath) {
    const pathValue = String(docPath || '').trim();
    const instruction = window.prompt('이 Wiki를 어떻게 수정할까요?\n현재 Wiki와 연결 Source를 함께 읽고 변경 초안을 만듭니다.', 'Source의 최신 내용에 맞게 정확성과 구조를 개선해줘.');
    if (!instruction?.trim()) return;
    if (typeof knowledgeAppApi()?.wikiDraftEditWithLlm !== 'function') {
      showIngestNotice('AI Wiki 수정 API를 사용할 수 없습니다.', 'danger');
      return;
    }
    await withUiBusy(async () => {
      try {
        showIngestNotice('기존 Wiki와 Source를 바탕으로 AI 변경 초안을 만들고 있습니다.', 'warning');
        const out = await knowledgeAppApi().wikiDraftEditWithLlm({ path: pathValue, instruction: instruction.trim() });
        const changeSet = rememberWikiChangeSet(out);
        if (!changeSet) throw new Error('AI가 적용 가능한 변경 세트를 반환하지 않았습니다.');
        await hydrateWikiChangeSetCurrentDocs(changeSet);
        state.wikiAiDrafts = { ...(state.wikiAiDrafts || {}), [pathValue]: out };
        showIngestNotice('AI 수정 초안이 준비됐습니다. 기존 Wiki와 비교해 승인하세요.', 'good');
        renderKnowledgeWorkbench();
      } catch (err) {
        showIngestNotice(friendlyWikiErrorMessage(err), 'danger');
      }
    });
  }

  async function runWikiLint(docPath) {
    const pathValue = String(docPath || '').trim();
    if (!pathValue || typeof knowledgeAppApi()?.wikiRunLint !== 'function') return;
    state.wikiLintLoadingPaths = { ...(state.wikiLintLoadingPaths || {}), [pathValue]: true };
    renderKnowledgeWorkbench();
    try {
      const doc = wikiDocByPath(pathValue);
      const out = await knowledgeAppApi().wikiRunLint({
        path: pathValue,
        paths: [pathValue],
        layer: doc?.layer === 'raw' ? 'raw' : 'wiki'
      });
      state.wikiLintByPath = { ...(state.wikiLintByPath || {}), [pathValue]: out };
      const count = lintFindings(out).length;
      showIngestNotice(count ? `Wiki lint에서 ${formatNumber(count)}개 항목을 찾았습니다.` : 'Wiki lint를 통과했습니다.', count ? 'warning' : 'good');
    } catch (err) {
      showIngestNotice(`Wiki lint 실패: ${err.message}`, 'danger');
    } finally {
      delete state.wikiLintLoadingPaths[pathValue];
      renderKnowledgeWorkbench();
    }
  }

  function canCancelWikiMaterialize() {
    return typeof knowledgeAppApi()?.wikiCancelMaterialize === 'function';
  }

  async function synchronizeKnowledgeControllerJobs() {
    return syncVectorState();
  }

  async function getWikiDocument(path) {
    return knowledgeAppApi().wikiGetDoc({ path });
  }

  async function createWikiDocument(payload) {
    if (payload && typeof payload === 'object') return knowledgeAppApi().wikiCreateDoc(payload);
    return runWikiAction(async () => {
      const draft = wikiDetailFormPayload();
      if (!draft.path || draft.path === 'wiki/' || !draft.title || !draft.bodyMarkdown.trim()) {
        throw new Error('Wiki path, 제목, 본문을 입력하세요.');
      }
      const out = await knowledgeAppApi().wikiCreateDoc({
        layer: 'wiki',
        path: draft.path,
        title: draft.title,
        type: draft.type || wikiTypeFromPath(draft.path),
        category: draft.category || draft.type || wikiTypeFromPath(draft.path),
        sortOrder: draft.sortOrder,
        summary: draft.summary,
        tags: draft.tags,
        bodyMarkdown: draft.bodyMarkdown,
        status: 'active',
        managementMode: draft.managementMode || 'human_curated',
        management_mode: draft.managementMode || 'human_curated',
        editOrigin: 'human_create',
        changeSummary: 'create wiki from editor',
        claims: [],
        evidence: []
      });
      if (out?.status === 'split_required') throw new Error('Wiki 본문이 너무 큽니다. 내용을 나누거나 Source로 추가한 뒤 LLM 정리를 사용하세요.');
      // Refresh renders immediately, so the new selection must already exist in the catalog.
      mergeWikiDocIntoState(out);
      state.knowledgeTab = 'wiki';
      state.wikiSelectedPath = out?.path || draft.path;
      state.knowledgeSurface = 'reader';
      library.rememberSelection?.(state.wikiSelectedPath, 'wiki');
      library.rememberRecent?.(state.wikiSelectedPath);
      clearWikiEditorMode();
      return out;
    }, '새 Wiki를 저장했습니다.');
  }

  async function onWikiDraftSaved(path) {
    await refreshWikiState();
    state.knowledgeTab = 'wiki';
    state.wikiSelectedPath = path;
    state.knowledgeSurface = 'reader';
    library.rememberRecent?.(path);
    clearWikiEditorMode();
    setView('knowledge');
    if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
    renderKnowledgeWorkbench();
    showIngestNotice('Chat 답변을 검토한 내용으로 Wiki에 저장했습니다.', 'good');
  }

  function openWikiDocument(path) {
    state.knowledgeTab = 'wiki';
    library.openReader?.(path, { capture: false });
    clearWikiEditorMode();
    if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
    setView('knowledge');
    void loadWikiDocDetail(path).catch(() => null).then(() => renderKnowledgeWorkbench());
  }

  async function moveWikiDocument(docPath, folderPath) {
    const doc = wikiDocByPath(docPath);
    const targetFolder = String(folderPath || '').trim();
    if (!doc || !targetFolder) return null;
    const nextPath = `${targetFolder.replace(/\/+$/g, '')}/${wikiDocFileName(doc)}`;
    if (nextPath === doc.path) return doc;
    return runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiMoveDoc({
        path: doc.path,
        newPath: nextPath,
        title: doc.title || wikiDocFileName(doc),
        type: doc.type || (doc.layer === 'raw' ? 'source' : wikiTypeFromPath(nextPath)),
        category: doc.category || wikiTypeFromPath(nextPath),
        sortOrder: wikiSortOrder(doc)
      });
      if (out?.path) state.wikiSelectedPath = out.path;
      return out;
    }, '폴더로 이동했습니다.', {
      refresh: (out) => refreshWikiStateAfterDocMove(doc.path, out?.path || nextPath, out, { layer: doc.layer || 'wiki' })
    });
  }

  async function bulkMoveWikiDocuments(layerValue = state.knowledgeTab) {
    const layer = wikiTreeLayer(layerValue);
    const paths = selectedWikiMoveDocs(layer).map((row) => String(row.path || '')).filter(Boolean);
    const targetFolder = String(state.wikiBulkMoveTargetByLayer?.[layer] || layer).trim() || layer;
    if (!paths.length) {
      showIngestNotice('이동할 문서를 선택하세요.', 'warning');
      return null;
    }
    return runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiBulkMoveDocs({ layer, paths, targetFolder });
      clearWikiMoveSelection(layer);
      if (out?.moved?.[0]?.path) state.wikiSelectedPath = out.moved[0].path;
      return out;
    }, (out) => `문서 ${formatNumber(out?.movedCount || out?.moved?.length || 0)}개를 이동했습니다.`, {
      refresh: (out) => refreshWikiStateAfterDocBulkMove(paths, out?.moved || [], { layer })
    });
  }

  async function bulkDeleteWikiDocuments(layerValue = state.knowledgeTab) {
    const layer = wikiTreeLayer(layerValue);
    const paths = selectedWikiDeleteDocs(layer).map((row) => String(row.path || '')).filter(Boolean);
    if (!paths.length) {
      showIngestNotice('삭제할 Wiki를 선택하세요.', 'warning');
      return null;
    }
    if (!window.confirm(`선택한 Wiki ${formatNumber(paths.length)}개를 삭제할까요?`)) return null;
    return runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiBulkDeleteDocs({ paths });
      clearWikiMoveSelection(layer);
      if (paths.includes(String(state.wikiSelectedPath || ''))) state.wikiSelectedPath = '';
      clearWikiEditorMode();
      return out;
    }, (out) => `Wiki ${formatNumber(out?.deletedCount || out?.deleted?.length || 0)}개를 삭제했습니다.`, {
      refresh: () => refreshWikiStateAfterDocBulkDelete(paths, { layer })
    });
  }

  async function exportWikiKbZip() {
    const api = knowledgeAppApi();
    if (typeof api?.selectSaveFile !== 'function' || typeof api?.wikiExportKbZip !== 'function') {
      showIngestNotice('KB ZIP 내보내기 API를 사용할 수 없습니다.', 'danger');
      return null;
    }
    return withUiBusy(async () => {
      const stamp = new Date().toISOString().slice(0, 10);
      const picked = await api.selectSaveFile({
        title: 'KB ZIP 내보내기',
        buttonLabel: '내보내기',
        defaultPath: `personal-archive-kb-${stamp}.zip`,
        filters: [{ name: 'ZIP files', extensions: ['zip'] }]
      });
      if (picked?.canceled || !picked?.path) return null;
      const out = await api.wikiExportKbZip({ zipPath: picked.path });
      showIngestNotice(`KB ZIP을 내보냈습니다. ${formatNumber(out?.docCount || 0)}개 문서`, 'good');
      renderKnowledgeImportStatuses();
      return out;
    }).catch((err) => {
      showIngestNotice(`KB ZIP 내보내기에 실패했습니다. ${err.message}`, 'danger');
      return null;
    });
  }

  async function importWikiKbZip() {
    const api = knowledgeAppApi();
    if (typeof api?.selectFile !== 'function' || typeof api?.startWikiKbImportJob !== 'function') {
      showIngestNotice('KB ZIP 가져오기 API를 사용할 수 없습니다.', 'danger');
      return null;
    }
    try {
      const picked = await api.selectFile({
        title: 'KB ZIP 가져오기',
        buttonLabel: '가져오기',
        filters: [{ name: 'ZIP files', extensions: ['zip'] }]
      });
      if (picked?.canceled || !picked?.path) return null;
      showIngestNotice('복원 파일을 검사하고 있습니다. KB는 아직 변경되지 않습니다.', 'neutral');
      const preview=await api.knowledgePreviewArchive({zipPath:picked.path});
      const conflictPolicy=await require('./restore-preview').confirmRestore(preview,picked.path.split(/[\\/]/).pop());
      if (!conflictPolicy) {showIngestNotice('KB 복원을 취소했습니다.', 'neutral');return null;}
      const out = await api.startWikiKbImportJob({ zipPath: picked.path, conflictPolicy,expectedArchiveHash:preview.archiveHash });
      state.wikiKbImportJobId = String(out?.job_id || '');
      if (state.knowledgeAddData?.mode === 'kb_zip' && state.knowledgeAddData?.step === 'progress') {
        state.knowledgeAddData.jobId = state.wikiKbImportJobId;
      }
      showIngestNotice('KB ZIP 가져오기를 시작했습니다.', 'good');
      await refreshJobs();
      renderKnowledgeWorkbench();
      return out;
    } catch (err) {
      showIngestNotice(`오류: ${imports.kbImportErrorMessage(err)}`, 'danger');
      return null;
    }
  }

  async function selectWikiImportFolder() {
    const api = knowledgeAppApi();
    if (typeof api?.selectDirectory !== 'function') {
      showIngestNotice('폴더 선택 API를 사용할 수 없습니다.', 'danger');
      return null;
    }
    try {
      const out = await api.selectDirectory({ title: 'Markdown 폴더 선택', buttonLabel: '가져올 폴더 선택' });
      if (out?.canceled || !out?.path) return null;
      state.wikiImportFolderPath = String(out.path || '');
      renderKnowledgeWorkbench();
      return out;
    } catch (err) {
      showIngestNotice(`오류: ${err.message}`, 'danger');
      return null;
    }
  }

  async function startWikiMarkdownImport() {
    state.wikiImportFolderPath = document.getElementById('wikiImportFolderPath')?.value?.trim() || state.wikiImportFolderPath;
    state.wikiImportTargetMode = document.getElementById('wikiImportTargetMode')?.value || state.wikiImportTargetMode || 'folder_name';
    state.wikiImportTargetPath = document.getElementById('wikiImportTargetPath')?.value?.trim() || state.wikiImportTargetPath;
    state.wikiImportConflictPolicy = document.getElementById('wikiImportConflictPolicy')?.value || state.wikiImportConflictPolicy || 'skip';
    if (!String(state.wikiImportFolderPath || '').trim()) {
      showIngestNotice('가져올 Markdown 폴더를 선택하세요.', 'warning');
      return null;
    }
    if (state.wikiImportTargetMode === 'custom' && !String(state.wikiImportTargetPath || '').trim()) {
      showIngestNotice('대상 Wiki path를 입력하세요.', 'warning');
      return null;
    }
    try {
      const out = await knowledgeAppApi().startWikiImportJob({
        folderPath: state.wikiImportFolderPath,
        targetMode: state.wikiImportTargetMode,
        targetPath: state.wikiImportTargetMode === 'custom' ? state.wikiImportTargetPath : '',
        conflictPolicy: state.wikiImportConflictPolicy
      });
      state.wikiImportJobId = String(out?.job_id || '');
      if (state.knowledgeAddData?.mode === 'markdown_folder' && state.knowledgeAddData?.step === 'progress') {
        state.knowledgeAddData.jobId = state.wikiImportJobId;
      }
      showIngestNotice('Markdown 가져오기를 시작했습니다.', 'good');
      await refreshJobs();
      renderKnowledgeWorkbench();
      return out;
    } catch (err) {
      showIngestNotice(`오류: ${imports.importErrorMessage(err)}`, 'danger');
      return null;
    }
  }

  function startBlankWikiFromAddData() {
    if (callbacks.openWikiEditor) {addData.close(); renderKnowledgeWorkbench(); void callbacks.openWikiEditor(); return true;}
    addData.close();
    state.knowledgeTab = 'wiki';
    state.knowledgeSurface = 'editor';
    state.wikiEditorMode = 'create';
    state.wikiEditingPath = '';
    state.wikiCreateDraft = null;
    clearWikiEditorBaseline();
    setKnowledgeMobilePane('detail');
    renderKnowledgeWorkbench();
    return true;
  }

  async function openKnowledgeAddDataResult(path) {
    const value = String(path || '').trim();
    if (!value) return null;
    addData.close();
    state.knowledgeTab = value.startsWith('raw/') ? 'raw' : 'wiki';
    state.wikiSelectedPath = value;
    state.knowledgeNavKey = state.knowledgeTab === 'raw'
      ? 'source'
      : state.knowledgeNavKey === 'source' ? 'all' : state.knowledgeNavKey || 'all';
    state.knowledgeSurface = 'reader';
    library.rememberSelection(value, state.knowledgeTab);
    if (state.knowledgeTab === 'wiki') library.rememberRecent?.(value);
    clearWikiEditorMode();
    setKnowledgeMobilePane('detail');
    await loadWikiDocDetail(value).catch(() => null);
    renderKnowledgeWorkbench();
    return value;
  }

  async function saveAddDataSourceCandidates() {
    const flow = addData.active();
    const rows = addData.reviewRows(wikiDocs().filter((row) => row.layer === 'raw'))
      .filter((row) => row.included && row.status === 'ready');
    if (!rows.length) throw new Error('저장할 Source가 없습니다.');
    const sourceCandidates = flow.grouping === 'combined'
      ? [{
          title: String(flow.combinedTitle || '').trim(),
          bodyMarkdown: rows.map((row) => row.bodyMarkdown).join('\n\n---\n\n'),
          tags: [...new Set(rows.flatMap((row) => row.tags || []))]
        }]
      : rows;
    if (flow.grouping === 'combined' && !sourceCandidates[0].title) {
      throw new Error('묶음 제목을 입력하세요.');
    }
    const savedPaths = [];
    for (const candidate of sourceCandidates) {
      const out = await createWikiRawSource({
        title: candidate.title,
        summary: '',
        tags: candidate.tags,
        bodyMarkdown: candidate.bodyMarkdown,
        resetQuickDraft: false
      });
      if (out?.status === 'split_required') throw new Error('원본이 너무 큽니다. 본문을 나눠서 추가하세요.');
      if (!out?.path) throw new Error('Source를 저장하지 못했습니다.');
      savedPaths.push(out.path);
      flow.resultPaths = [...savedPaths];
    }
    return savedPaths;
  }

  async function submitKnowledgeAddData() {
    const flow = addData.active();
    if (['files', 'paste'].includes(flow.mode) && callbacks.importDocuments) {
      const rows = addData.reviewRows(wikiDocs().filter((row) => row.layer === 'raw')).filter((row) => row.included && row.status === 'ready');
      if (!rows.length || flow.grouping === 'combined' && !flow.combinedTitle.trim()) return flow;
      const documents = flow.grouping === 'combined'
        ? [{ title: flow.combinedTitle, bodyMarkdown: rows.map((row) => row.bodyMarkdown).join('\n\n---\n\n'), tags: [...new Set(rows.flatMap((row) => row.tags || []))] }]
        : rows;
      await callbacks.importDocuments(documents, {organization:flow.organization, start:true});
      return flow;
    }
    addData.markProgress();
    renderKnowledgeWorkbench();
    try {
      switch (flow.mode) {
        case 'files':
        case 'paste': {
          flow.resultPaths = [];
          flow.changeSetIds = [];
          const sourcePaths = await saveAddDataSourceCandidates();
          if (flow.organization === 'source_only') {
            addData.markResult({ paths: sourcePaths });
            state.knowledgeTab = 'raw';
            state.wikiSelectedPath = sourcePaths[0] || '';
            break;
          }
          for (const rawPath of sourcePaths) {
            const out = await materializeWikiRawSource(rawPath);
            const id = String(out?.id || out?.changeSet?.id || out?.change_set?.id || '').trim();
            if (!id) throw new Error('검토 가능한 Wiki 변경 초안을 만들지 못했습니다.');
            flow.changeSetIds = [...flow.changeSetIds, id];
          }
          addData.goTo('wiki_review');
          break;
        }
        case 'markdown_folder': {
          const out = await startWikiMarkdownImport();
          if (!out?.job_id) addData.goTo('organize');
          else {
            flow.jobId = String(out.job_id);
            if (flow.step !== 'result') addData.markProgress();
          }
          break;
        }
        case 'kb_zip': {
          const out = await importWikiKbZip();
          if (!out?.job_id) addData.goTo('select');
          else {
            flow.jobId = String(out.job_id);
            if (flow.step !== 'result') addData.markProgress();
          }
          break;
        }
        case 'blank_wiki':
          return startBlankWikiFromAddData();
      }
    } catch (err) {
      const error = String(err?.message || err);
      if (flow.changeSetIds.length) {
        addData.goTo('wiki_review');
        flow.error = error;
      } else {
        addData.markResult({ paths: flow.resultPaths, error });
      }
    }
    renderKnowledgeWorkbench();
    return addData.active();
  }

  async function advanceKnowledgeAddData() {
    const flow = addData.active();
    if (flow.step === 'select') {
      if (flow.mode === 'blank_wiki') return startBlankWikiFromAddData();
      if (flow.mode === 'kb_zip') return submitKnowledgeAddData();
      if (flow.mode === 'markdown_folder' && !String(state.wikiImportFolderPath || '').trim()) {
        return selectWikiImportFolder();
      }
      addData.goTo(flow.mode === 'markdown_folder' ? 'organize' : 'review');
    } else if (flow.step === 'review') {
      const rows = addData.reviewRows(wikiDocs().filter((row) => row.layer === 'raw')).filter((row) => row.included && row.status === 'ready');
      if (rows.some((row) => row.rich) && callbacks.importDocuments) {
        await callbacks.importDocuments(rows);
        return flow;
      }
      addData.goTo('organize');
    } else if (flow.step === 'organize') {
      return submitKnowledgeAddData();
    }
    renderKnowledgeWorkbench();
    return addData.active();
  }

  function onMarkdownImportCompleted(paths, error = '', jobId = '') {
    const flow = state.knowledgeAddData;
    const expectedJobId = String(flow?.jobId || state.wikiImportJobId || '').trim();
    if (flow?.mode === 'markdown_folder' && expectedJobId && expectedJobId === String(jobId || '').trim() && (flow.step === 'progress' || Boolean(error) && flow.step === 'result')) {
      addData.markResult(error ? { error } : { paths });
      if (flow.open) renderKnowledgeWorkbench();
    }
    return flow || null;
  }

  function onKbImportCompleted(paths, error = '', jobId = '') {
    const flow = state.knowledgeAddData;
    const expectedJobId = String(flow?.jobId || state.wikiKbImportJobId || '').trim();
    if (flow?.mode === 'kb_zip' && expectedJobId && expectedJobId === String(jobId || '').trim() && (flow.step === 'progress' || Boolean(error) && flow.step === 'result')) {
      addData.markResult(error ? { error } : { paths });
      if (flow.open) renderKnowledgeWorkbench();
    }
    return flow || null;
  }

  async function saveWikiFolderDraft(expectedMode) {
    const draft = state.wikiFolderDraft && typeof state.wikiFolderDraft === 'object' ? state.wikiFolderDraft : null;
    const name = document.getElementById('wikiFolderDraftName')?.value?.trim() || String(draft?.name || '').trim();
    const mode = draft?.mode === 'rename' ? 'rename' : 'create';
    if (!draft || mode !== expectedMode || !name) {
      if (!name) showIngestNotice('폴더 이름을 입력하세요.', 'warning');
      return null;
    }
    const nextPath = wikiFolderDraftTargetPath({ ...draft, name });
    return runWikiAction(async () => {
      const out = mode === 'rename'
        ? await knowledgeAppApi().wikiRenameFolder({ layer: draft.layer, path: draft.path, newPath: nextPath, name })
        : await knowledgeAppApi().wikiCreateFolder({ layer: draft.layer, path: nextPath, name });
      state.wikiFolderDraft = null;
      if (mode === 'rename') {
        rewriteWikiClientPathState(draft.path, nextPath);
        library.rewritePath?.(draft.path, nextPath);
      }
      state.wikiTreeCollapsedPaths = { ...(state.wikiTreeCollapsedPaths || {}), [nextPath]: false };
      return out;
    }, mode === 'rename' ? '폴더 이름을 변경했습니다.' : '폴더를 추가했습니다.');
  }

  function createWikiFolder() {
    return saveWikiFolderDraft('create');
  }

  function renameWikiFolder() {
    return saveWikiFolderDraft('rename');
  }

  async function moveWikiFolder() {
    const draft = state.wikiFolderMoveDraft && typeof state.wikiFolderMoveDraft === 'object' ? state.wikiFolderMoveDraft : null;
    if (!draft?.path) {
      showIngestNotice('이동할 폴더를 선택하세요.', 'warning');
      return null;
    }
    const oldPath = String(draft.path || '').trim();
    const nextPath = wikiFolderMoveTargetPath(draft);
    if (!nextPath || nextPath === oldPath) {
      showIngestNotice('다른 대상 폴더를 선택하세요.', 'warning');
      return null;
    }
    return runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiMoveFolder({ layer: draft.layer, path: oldPath, targetParentPath: draft.targetParentPath });
      state.wikiFolderMoveDraft = null;
      rewriteWikiClientPathState(oldPath, nextPath);
      library.rewritePath?.(oldPath, nextPath);
      state.wikiTreeCollapsedPaths = { ...(state.wikiTreeCollapsedPaths || {}), [nextPath]: false };
      return out;
    }, '폴더를 이동했습니다.');
  }

  async function deleteWikiFolder(pathValue, layerValue = '') {
    const path = String(pathValue || '').trim();
    const layer = layerValue || (path.startsWith('raw/') ? 'raw' : 'wiki');
    if (path === 'wiki' && layer === 'wiki') return manageDefaultCollection('delete');
    if (!path || path === 'raw' || path === 'wiki') return null;
    const deleteCount = wikiFolderDescendantDocCount(path);
    const confirmText = deleteCount > 0
      ? `${path} 폴더와 하위 문서 ${formatNumber(deleteCount)}개, 하위 폴더를 모두 삭제할까요?`
      : `${path} 폴더와 하위 폴더를 삭제할까요?`;
    if (!window.confirm(confirmText)) return null;
    return runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiDeleteFolder({ layer, path });
      if (state.wikiSelectedPath === path || String(state.wikiSelectedPath || '').startsWith(`${path}/`)
        || state.knowledgeActiveCollectionPath === path || String(state.knowledgeActiveCollectionPath || '').startsWith(`${path}/`)) {
        state.knowledgeSurface = 'catalog';
      }
      removeWikiClientPathState(path);
      library.removePaths?.([path]);
      clearWikiEditorMode();
      return out;
    }, (out) => `폴더를 삭제했습니다. 문서 ${formatNumber(out?.deletedDocs || 0)}개 삭제`);
  }

  async function reorderWikiDocuments(docPath, direction) {
    const doc = wikiDocByPath(docPath);
    const dir = Number(direction || 0);
    if (!doc || !Number.isFinite(dir) || dir === 0) return null;
    const category = wikiPageCategory(doc);
    const rows = wikiSortablePagesForCategory(category);
    const currentIndex = rows.findIndex((row) => row.path === docPath);
    const nextIndex = currentIndex + (dir < 0 ? -1 : 1);
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= rows.length) {
      showIngestNotice('이동할 수 있는 위치가 없습니다.', 'warning');
      return null;
    }
    const nextRows = [...rows];
    const [moving] = nextRows.splice(currentIndex, 1);
    nextRows.splice(nextIndex, 0, moving);
    return runWikiAction(() => knowledgeAppApi().wikiReorderDocs({
      items: nextRows.map((row, index) => ({ path: row.path, category, sortOrder: (index + 1) * 10 }))
    }), 'Sidebar 순서를 저장했습니다.');
  }

  async function createWikiRawSource(payload = null) {
    const input = payload || wikiDetailFormPayload();
    return runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiAddRawSource({
        path: input.path,
        title: input.title || '',
        summary: input.summary || '',
        tags: Array.isArray(input.tags) ? input.tags : parseTags(input.tags || ''),
        bodyMarkdown: input.bodyMarkdown || ''
      });
      if (out?.status === 'split_required') showIngestNotice('원본이 너무 큽니다. 본문을 나눠서 추가하세요.', 'warning');
      else if (out?.path) {
        state.wikiSelectedPath = out.path;
        if (input.resetQuickDraft) {
          state.wikiRawTitle = '';
          state.wikiRawTags = '';
          state.wikiRawSummary = '';
          state.wikiRawBody = '';
        } else {
          clearWikiEditorMode();
        }
      }
      return out;
    }, (out) => (out?.status === 'split_required' ? '' : 'Raw Source를 추가했습니다.'));
  }

  async function createWikiChangeSetFromSource(rawPath) {
    const rawDoc = wikiDocByPath(rawPath);
    if (!rawDoc || rawDoc.layer !== 'raw') {
      showIngestNotice('Wiki로 추가할 원본을 찾을 수 없습니다.', 'warning');
      return null;
    }
    return runWikiAction(async () => {
      if (typeof knowledgeAppApi()?.wikiCreateChangeSet !== 'function') throw new Error('Wiki 변경 세트 API를 사용할 수 없습니다.');
      const savedRaw = wikiSourceDraftIsDirty(rawPath) ? await saveWikiRawSourceEditor(rawPath) : rawDoc;
      const raw = await loadWikiDocDetail(savedRaw.path || rawPath).catch(() => null) || savedRaw;
      if (!String(raw.body_markdown || raw.bodyMarkdown || '').trim()) throw new Error('본문이 비어 있는 Source는 Wiki 변경안으로 만들 수 없습니다.');
      const draft = wikiDirectCreateDraftFromSource(raw);
      let existing = wikiDocByPath(draft.path);
      if (existing?.path && typeof knowledgeAppApi()?.wikiGetDoc === 'function') existing = await loadWikiDocDetail(existing.path).catch(() => existing) || existing;
      const provenance = wikiDirectSourceProvenance(raw, draft);
      const out = await knowledgeAppApi().wikiCreateChangeSet({
        title: existing ? `Source 기반 Wiki 갱신: ${draft.title}` : `Source 기반 Wiki 생성: ${draft.title}`,
        summary: 'LLM 호출 없이 현재 Source revision으로 만든 검토용 변경안입니다.',
        sourceRawDocId: raw.id || '',
        sourcePath: raw.path,
        sourceRevision: raw.source_revision || raw.sourceRevision || 1,
        sourceHash: raw.content_hash || raw.contentHash || '',
        provider: 'manual',
        instruction: 'Promote the reviewed Source revision into a Wiki change set.',
        documents: [{
          targetDocId: existing?.id || '',
          targetPath: draft.path,
          changeType: existing ? 'update' : 'create',
          type: draft.type || wikiTypeFromPath(draft.path),
          category: draft.category || draft.type || 'source_summary',
          sortOrder: draft.sort_order,
          title: draft.title,
          summary: draft.summary,
          tags: draft.tags,
          bodyMarkdown: draft.body_markdown,
          managementMode: existing ? wikiDocManagementMode(existing) : 'hybrid',
          claims: provenance.claims,
          evidence: provenance.evidence,
          sourceLinks: provenance.sourceLinks
        }]
      });
      const changeSet = rememberWikiChangeSet(out);
      if (!changeSet) throw new Error('검토 가능한 Wiki 변경 세트를 만들지 못했습니다.');
      await hydrateWikiChangeSetCurrentDocs(changeSet);
      resetToRawSourceDetail(raw.path);
      state.wikiMaterializedDocs = {
        ...(state.wikiMaterializedDocs || {}),
        [raw.path]: { changeSet, documents: changeSet.items, document: changeSet.items[0] }
      };
      return out;
    }, 'Source 기반 Wiki 변경안이 준비됐습니다. 차이를 검토한 뒤 적용하세요.');
  }

  async function saveWikiDocument(docPath) {
    return runWikiAction(async () => {
      const doc = wikiDocByPath(docPath);
      const payload = wikiDetailFormPayload();
      let out = null;
      if (doc?.layer === 'raw') {
        out = await saveWikiRawSourceEditor(docPath, {
          force: true,
          title: payload.title,
          summary: payload.summary,
          tags: payload.tags,
          bodyMarkdown: payload.bodyMarkdown,
          editOrigin: 'human',
          changeSummary: 'direct source edit'
        });
      } else {
        const nextPath = payload.path || docPath;
        if (nextPath !== docPath && wikiDocByPath(nextPath)) throw new Error(`이미 존재하는 Wiki path입니다: ${nextPath}`);
        const updatePayload: any = {
          path: docPath,
          id: doc?.id || '',
          newPath: nextPath,
          expectedPath: docPath,
          expectedRevision: Number(doc?.revision || 1),
          baseContentHash: String(doc?.content_hash || doc?.contentHash || ''),
          title: payload.title,
          type: payload.type || wikiTypeFromPath(nextPath),
          category: payload.category || 'uncategorized',
          sortOrder: payload.sortOrder,
          summary: payload.summary,
          tags: payload.tags,
          bodyMarkdown: payload.bodyMarkdown,
          status: 'active',
          managementMode: payload.managementMode || wikiDocManagementMode(doc),
          management_mode: payload.managementMode || wikiDocManagementMode(doc),
          editOrigin: 'human_edit',
          changeSummary: 'direct wiki edit'
        };
        if (Array.isArray(doc?.claims)) updatePayload.claims = doc.claims;
        if (Array.isArray(doc?.evidence)) updatePayload.evidence = doc.evidence;
        if (Array.isArray(doc?.source_links)) updatePayload.sourceLinks = doc.source_links;
        if (docPath === 'schema.md') out = await knowledgeAppApi().wikiUpdateDoc(updatePayload);
        else {
          if (typeof knowledgeAppApi()?.wikiMoveAndUpdateDoc !== 'function') throw new Error('원자적 Wiki 편집 API를 사용할 수 없습니다.');
          out = await knowledgeAppApi().wikiMoveAndUpdateDoc(updatePayload);
        }
        if (out?.status === 'split_required') throw new Error('Wiki 본문이 너무 큽니다. 저장하지 않았습니다. 내용을 여러 Wiki로 나눠주세요.');
      }
      if (out?.path) {
        state.wikiSelectedPath = out.path;
        state.knowledgeSurface = 'reader';
        if (doc?.layer !== 'raw') library.rememberRecent?.(out.path);
        clearWikiEditorMode();
      }
      return out;
    }, (out) => (out?.status === 'split_required' ? '' : 'Wiki 항목을 저장했습니다.'));
  }

  async function deleteWikiDocument(docPath) {
    const doc = wikiDocByPath(docPath);
    if (!docPath || !canDeleteWikiDoc(doc)) {
      showIngestNotice('이 Wiki 항목은 삭제할 수 없습니다.', 'warning');
      return null;
    }
    if (!await require('./confirm-delete').confirmWikiDelete(doc)) return null;
    return runWikiAction(async () => {
      const out = await knowledgeAppApi().wikiDeleteDoc({ path: docPath });
      if (String(state.wikiSelectedPath || '') === docPath) state.wikiSelectedPath = '';
      library.removePaths?.([docPath]);
      state.knowledgeSurface = 'catalog';
      clearWikiEditorMode();
      return out;
    }, 'Wiki 항목을 삭제했습니다.');
  }

  async function saveWikiMaterializedDocument(rawPath) {
    const materialized = activeMaterializedDocForRaw(rawPath);
    const doc = collectMaterializedDoc(rawPath);
    if (!doc || !doc.targetPath || !doc.bodyMarkdown) {
      showIngestNotice('저장할 정리본이 없습니다.', 'warning');
      return null;
    }
    return runWikiAction(async () => {
      const existing = wikiDocByPath(doc.targetPath);
      const payload = {
        path: doc.targetPath,
        title: doc.title,
        type: doc.type || wikiTypeFromPath(doc.targetPath),
        category: doc.category || doc.type || wikiTypeFromPath(doc.targetPath),
        summary: doc.summary,
        tags: doc.tags,
        bodyMarkdown: doc.bodyMarkdown,
        status: 'active',
        sourcePath: rawPath,
        sourceRevision: materialized?.document?.sourceRevision || 1,
        sourceHash: materialized?.document?.sourceHash || '',
        managementMode: materialized?.document?.managementMode || materialized?.document?.management_mode || 'llm_managed',
        editOrigin: 'llm_materialize',
        changeSummary: 'apply legacy materialized draft',
        claims: Array.isArray(materialized?.document?.claims) ? materialized.document.claims : [],
        evidence: Array.isArray(materialized?.document?.evidence) ? materialized.document.evidence : []
      };
      let saved = null;
      if (existing?.layer === 'wiki') {
        const expectedHash = String(materialized?.document?.baseContentHash || '');
        if (expectedHash && String(existing.content_hash || '') !== expectedHash) throw new Error(`materialized_doc_conflict:${doc.targetPath}`);
        saved = await knowledgeAppApi().wikiUpdateDoc(payload);
      } else {
        saved = await knowledgeAppApi().wikiCreateDoc({ ...payload, layer: 'wiki' });
      }
      delete state.wikiMaterializedDocs?.[rawPath];
      state.knowledgeTab = 'wiki';
      state.wikiSelectedPath = saved?.path || doc.targetPath;
      clearWikiEditorMode();
      return saved;
    }, '정리한 내용을 Wiki로 저장했습니다.');
  }

  function cancelKnowledgeJob(jobId) {
    return cancelSelectedJob(jobId);
  }

  async function loadCollectionTargets() {
    const folders = await knowledgeAppApi().wikiListFolders({ layer: 'wiki' });
    if (Array.isArray(folders)) {
      const known = new Map(state.wikiFolders.map((row) => [row.path, row]));
      state.wikiFolders = [...state.wikiFolders.filter((row) => row.layer !== 'wiki'),
        ...folders.map((row) => ({ ...known.get(row.path), ...row }))];
    }
    renderKnowledgeWorkbench();
  }

  async function manageDefaultCollection(mode, targetFolder = '') {
    return runWikiAction(async () => {
      // Read every direct child before mutating: the catalog may contain only a loaded subset.
      const paths = [];
      let pageOffset = 0;
      while (true) {
        const page = await knowledgeAppApi().wikiListTreeChildren({
          layer: 'wiki', parentPath: 'wiki', status: 'active', pageLimit: 500, pageOffset, includeBody: false
        });
        const docs = Array.isArray(page?.docs) ? page.docs : [];
        paths.push(...docs.filter((doc) => doc.layer === 'wiki' && catalog.collectionPathForDoc(doc) === 'wiki' && canDeleteWikiDoc(doc))
          .map((doc) => doc.path));
        if (!page?.has_more_docs) break;
        const nextOffset = Number(page.next_page_offset);
        if (!docs.length || !Number.isFinite(nextOffset) || nextOffset <= pageOffset) throw new Error('기본 컬렉션 문서 목록을 불러오지 못했습니다.');
        pageOffset = nextOffset;
      }
      if (!paths.length) return null;
      if (mode === 'delete' && !window.confirm(`기본 컬렉션의 Wiki ${formatNumber(paths.length)}개를 모두 삭제할까요? 다른 컬렉션의 문서는 유지됩니다.`)) return null;
      let completed = 0;
      try {
        for (let offset = 0; offset < paths.length; offset += 500) {
          const batch = paths.slice(offset, offset + 500);
          if (mode === 'delete') {
            const out = await knowledgeAppApi().wikiBulkDeleteDocs({ paths: batch });
            const deleted = (out?.deleted || []).map((doc) => doc.path);
            deleted.forEach((path) => removeWikiDocPathFromState(path));
            library.removePaths?.(deleted);
            completed += deleted.length;
          } else {
            const out = await knowledgeAppApi().wikiBulkMoveDocs({ layer: 'wiki', paths: batch, targetFolder });
            for (const doc of out?.moved || []) {
              const oldPath = `wiki/${String(doc.path).split('/').pop()}`;
              rewriteWikiClientPathState(oldPath, doc.path);
              library.rewritePath?.(oldPath, doc.path);
            }
            completed += out?.moved?.length || 0;
          }
        }
      } catch (err) {
        await refreshWikiState();
        renderKnowledgeWorkbench();
        throw new Error(`${completed}개 문서 처리 후 중단되었습니다. ${friendlyWikiErrorMessage(err)}`);
      }
      state.knowledgeSurface = 'catalog';
      clearWikiEditorMode();
      return { ok: true, count: completed };
    }, (out) => out ? `기본 컬렉션의 Wiki ${formatNumber(out.count)}개를 ${mode === 'delete' ? '삭제' : '이동'}했습니다.` : '');
  }

  async function reorderKnowledgeOrganizer(direction) {
    const draft = state.knowledgeOrganizer;
    if (!draft) return null;
    const rows = catalog.organizerRows(draft);
    const index = rows.findIndex((row) => row.path === draft.path);
    const target = index + (Number(direction) < 0 ? -1 : 1);
    if (index < 0 || target < 0 || target >= rows.length) return null;
    const [moving] = rows.splice(index, 1);
    rows.splice(target, 0, moving);
    return runWikiAction(() => draft.kind === 'collection'
      ? knowledgeAppApi().wikiReorderFolders({ paths: rows.map((row) => row.path) })
      : knowledgeAppApi().wikiReorderDocs({ items: rows.map((row, order) => ({ path: row.path, sortOrder: (order + 1) * 10 })) }), '순서를 저장했습니다.');
  }

  async function moveKnowledgeOrganizer() {
    const draft = state.knowledgeOrganizer;
    if (!draft || draft.targetParentPath === catalog.collectionPathForDoc(draft)) return null;
    const target = draft.targetParentPath;
    if (draft.kind === 'collection') {
      if (draft.path === 'wiki') return manageDefaultCollection('move', target);
      state.wikiFolderMoveDraft = { layer: 'wiki', path: draft.path, targetParentPath: target };
      const out = await moveWikiFolder();
      state.wikiFolderMoveDraft = null;
      return out;
    }
    const out = await moveWikiDocument(draft.path, target);
    if (out?.path && state.knowledgeSurface === 'catalog') {
      state.knowledgeActiveCollectionPath = target;
      state.knowledgeNavKey = 'collection';
      state.knowledgeCatalogScrollTop = 0;
    }
    return out;
  }

  function handoffToAssistant(kind = 'chat') {
    const target = kind === 'agentic' ? 'agentic' : 'chat';
    const question = String(state.knowledgeQueryDraft || '').trim();
    const selected = wikiDocByPath(state.wikiSelectedPath);
    const collectionPath = String(state.knowledgeActiveCollectionPath || '').trim();
    let contextLine = '개인 Knowledge Base 전체를 참고해 주세요.';
    if (state.knowledgeSurface === 'reader' && selected?.path) {
      contextLine = `참고 Wiki: ${selected.path}${selected.title ? ` (${selected.title})` : ''}`;
    } else if (state.knowledgeNavKey === 'collection' && collectionPath) {
      contextLine = `우선 참고할 Wiki 컬렉션: ${collectionPath}`;
    }
    const defaultQuestion = target === 'agentic'
      ? '이 지식 범위를 조사하고 핵심 사실, 근거, 빠진 연결을 정리해 주세요.'
      : '이 지식에서 핵심 내용을 설명해 주세요.';
    const draft = `${contextLine}\n\n${question || defaultQuestion}`;
    if (target === 'chat' && !callbacks.openChatDraft?.({ text: draft, origin: 'knowledge' })) {
      showIngestNotice('Chat으로 이동하지 못했습니다. 진행 중인 응답이나 첨부 처리를 확인하세요. 작성한 질문은 유지됩니다.', 'warning');
      return false;
    }
    state.knowledgeQueryDraft = '';
    state.knowledgeHandoffContext = {
      type: state.knowledgeSurface === 'reader' && selected?.path
        ? 'document'
        : state.knowledgeNavKey === 'collection' && collectionPath
          ? 'collection'
          : 'library',
      wikiPath: selected?.path || '',
      collectionPath
    };
    if (target === 'agentic') {
      state.agenticTaskDraft = draft;
      setView('agentic');
    }
    requestAnimationFrame(() => {
      document.getElementById(target === 'agentic' ? 'agenticTaskPrompt' : 'chatPrompt')?.focus();
    });
    return true;
  }

  return {
    getDocument: getWikiDocument,
    createDocument: createWikiDocument,
    onDraftSaved: onWikiDraftSaved,
    openDocument: openWikiDocument,
    loadTreeChildren: loadWikiTreeChildren,
    loadCollectionTargets,
    loadMoreTreeDocs: loadMoreWikiTreeDocs,
    loadMoreFilterDocs: loadMoreWikiFilterDocs,
    loadDocument: loadWikiDocDetail,
    refreshSelectedDocument: refreshSelectedWikiDocDetail,
    refreshChangeSets: refreshWikiChangeSets,
    refresh: refreshWikiState,
    refreshStats: refreshKbStats,
    runAction: runWikiAction,
    saveRawSource: saveWikiRawSourceEditor,
    materializeRawSource: materializeWikiRawSource,
    cancelMaterialize: cancelWikiMaterialize,
    openChangeSet: openWikiChangeSet,
    applyChangeSet: applyWikiChangeSet,
    rejectChangeSet: rejectWikiChangeSet,
    draftEditWithLlm: draftWikiEditWithLlm,
    runLint: runWikiLint,
    handleMaterializeStream: handleWikiMaterializeStream,
    ensureFilterDocs: ensureWikiFilterDocs,
    canCancelMaterialize: canCancelWikiMaterialize,
    synchronizeJobs: synchronizeKnowledgeControllerJobs,
    moveDocument: moveWikiDocument,
    bulkMoveDocuments: bulkMoveWikiDocuments,
    bulkDeleteDocuments: bulkDeleteWikiDocuments,
    exportKbZip: exportWikiKbZip,
    importKbZip: importWikiKbZip,
    selectImportFolder: selectWikiImportFolder,
    startMarkdownImport: startWikiMarkdownImport,
    advanceAddData: advanceKnowledgeAddData,
    submitAddData: submitKnowledgeAddData,
    startBlankWikiFromAddData,
    openAddDataResult: openKnowledgeAddDataResult,
    onMarkdownImportCompleted,
    onKbImportCompleted,
    createFolder: createWikiFolder,
    renameFolder: renameWikiFolder,
    moveFolder: moveWikiFolder,
    deleteFolder: deleteWikiFolder,
    reorderDocuments: reorderWikiDocuments,
    reorderOrganizer: reorderKnowledgeOrganizer,
    moveOrganizer: moveKnowledgeOrganizer,
    createRawSource: createWikiRawSource,
    createChangeSetFromSource: createWikiChangeSetFromSource,
    saveDocument: saveWikiDocument,
    deleteDocument: deleteWikiDocument,
    saveMaterializedDocument: saveWikiMaterializedDocument,
    handoffToAssistant,
    cancelJob: cancelKnowledgeJob
  };
}

module.exports = { createKnowledgeController };
