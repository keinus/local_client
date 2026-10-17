const { createKnowledgeReview } = require('./review');
const { createKnowledgeLayout } = require('./layout');
const { createKnowledgeLibrary } = require('./library');
const { createKnowledgeTree } = require('./tree');
const { createKnowledgeEditor } = require('./editor');
const { createKnowledgeEditorFind } = require('./editor-find');
const { createKnowledgeImport } = require('./import');
const { createKnowledgeAddData } = require('./add-data');
const { createKnowledgeRichImport } = require('./rich-import');
const { createKnowledgeAssetLibrary } = require('./asset-library');
const { createKnowledgeCatalog } = require('./catalog');
const { createKnowledgeView } = require('./view');
const { createKnowledgeController } = require('./controller');
const { bindKnowledgeEvents } = require('./events');
const { createKnowledgeRagSearch } = require('./rag-search');

const KNOWLEDGE_TAB_DEFS = Object.freeze([
  { id: 'wiki', label: 'Wiki' }
]);
const KNOWLEDGE_TABS = new Set(KNOWLEDGE_TAB_DEFS.map((tab) => tab.id));
const KNOWLEDGE_FRESHNESS_META = Object.freeze({
  current: { label: '최신', tone: 'good' },
  synced: { label: '최신', tone: 'good' },
  needs_refresh: { label: '갱신 필요', tone: 'warning' },
  draft_ready: { label: '초안 준비', tone: 'accent' },
  conflict: { label: '충돌', tone: 'danger' }
});
const KNOWLEDGE_MANAGEMENT_META = Object.freeze({
  llm_managed: { label: 'LLM 관리', tone: 'accent' },
  human_curated: { label: '사람 관리', tone: 'neutral' },
  hybrid: { label: '혼합 관리', tone: 'good' },
  source: { label: 'Source', tone: 'neutral' }
});

function knowledgeDocDetailCache(state) {
  if (!state.wikiDocDetails || typeof state.wikiDocDetails !== 'object') {
    state.wikiDocDetails = {};
  }
  return state.wikiDocDetails;
}

function knowledgePathLeaf(value) {
  const raw = String(value || '').trim().replace(/\\/g, '/').split(/[?#]/)[0];
  const leaf = raw.split('/').filter(Boolean).pop() || raw;
  try {
    return decodeURIComponent(leaf);
  } catch {
    return leaf;
  }
}

function knowledgeLintFindings(result) {
  return Array.isArray(result?.findings)
    ? result.findings
    : Array.isArray(result?.issues)
      ? result.issues
      : [];
}

function createKnowledgeFeature(dependencies: any = {}) {
  const { state = {} } = dependencies;
  const docDetailCache = dependencies.docDetailCache || (() => knowledgeDocDetailCache(state));
  const pathLeaf = dependencies.pathLeaf || knowledgePathLeaf;
  const lintFindings = dependencies.lintFindings || knowledgeLintFindings;
  let editor;
  let view;
  let controller;

  const layout = createKnowledgeLayout({
    state,
    storage: dependencies.storage
  });

  const library = createKnowledgeLibrary({
    state,
    storage: dependencies.storage
  });

  const editorFind = createKnowledgeEditorFind({ state, esc: dependencies.esc, escAttr: dependencies.escAttr });

  const review = createKnowledgeReview({
    state,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    buildMarkdownCitationMap: dependencies.buildMarkdownCitationMap,
    parseTags: dependencies.parseTags,
    getAppApi: dependencies.getAppApi,
    callbacks: {
      typeFromPath: (...args) => editor.typeFromPath(...args),
      docByPath: (...args) => tree.docByPath(...args),
      isStackMode: (...args) => editor.isStackMode(...args),
      setMobilePane: (...args) => editor.setMobilePane(...args),
      renderMarkdownHosts: (...args) => view.renderMarkdownHosts(...args),
      setDetailHtml: (...args) => view.setDetailHtml(...args),
      refreshChangeSets: (...args) => controller.refreshChangeSets(...args),
      refreshDocument: (...args) => controller.refreshSelectedDocument(...args)
    }
  });

  const tree = createKnowledgeTree({
    state,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    slugifyClient: dependencies.slugifyClient,
    pathLeaf,
    docDetailCache,
    restoreScrollablePosition: dependencies.restoreScrollablePosition,
    callbacks: {
      loadTreeChildren: (...args) => controller.loadTreeChildren(...args),
      loadMoreTreeDocs: (...args) => controller.loadMoreTreeDocs(...args),
      loadMoreFilterDocs: (...args) => controller.loadMoreFilterDocs(...args),
      confirmNavigation: (...args) => editor.confirmNavigation(...args),
      renderWorkbench: (...args) => view.renderWorkbench(...args),
      clearEditorMode: (...args) => editor.clearEditorMode(...args)
    }
  });

  editor = createKnowledgeEditor({
    editorFind,
    state,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    parseTags: dependencies.parseTags,
    parseDelimitedValues: dependencies.parseDelimitedValues,
    slugifyClient: dependencies.slugifyClient,
    freshnessMeta: KNOWLEDGE_FRESHNESS_META,
    managementMeta: KNOWLEDGE_MANAGEMENT_META,
    hasDirtyMaterializeDrafts: review.hasDirtyDrafts,
    clearDirtyMaterializeDrafts: review.clearDirtyDrafts,
    docByPath: tree.docByPath,
    canEditDoc: tree.canEditDoc,
    canDeleteDoc: tree.canDeleteDoc,
    renderMoveControl: tree.renderMoveControl,
    callbacks: {
      sourceDisplayTitle: (...args) => view.sourceDisplayTitle(...args)
    }
  });

  const imports = createKnowledgeImport({
    state,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    jobTone: dependencies.jobTone,
    terminalJobStatuses: dependencies.terminalJobStatuses,
    callbacks: {
      syncVectorState: (...args) => controller.synchronizeJobs(...args),
      showNotice: (...args) => view.showNotice(...args),
      clearEditorMode: (...args) => editor.clearEditorMode(...args),
      refreshState: (...args) => controller.refresh(...args),
      renderSummary: (...args) => view.renderSummary(...args),
      renderSidebar: (...args) => dependencies.renderWorkspaceSidebar(...args),
      onMarkdownImportCompleted: (...args) => controller.onMarkdownImportCompleted(...args),
      onKbImportCompleted: (...args) => controller.onKbImportCompleted(...args)
    }
  });

  const addData = createKnowledgeAddData({
    state,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    slugifyClient: dependencies.slugifyClient,
    renderDocumentEntry: (mode) => richImport.renderEntry(mode),
    canStartDocument: (mode) => richImport.canStart(mode),
    renderImportHistory: () => richImport.renderHistory()
  });

  const catalog = createKnowledgeCatalog({
    state,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    safeDateLabel: dependencies.safeDateLabel,
    tree,
    editor,
    library
  });

  const ragSearch = createKnowledgeRagSearch({
    state,
    getAppApi: dependencies.getAppApi,
    callbacks: {
      render: () => view.renderWorkbench(),
      beforeSearch: () => {
        if (['edit', 'create'].includes(state.wikiEditorMode)) {
          if (!editor.confirmNavigation('', { force: true })) return false;
          editor.clearEditorMode();
        }
        return true;
      },
      openDocument: (path) => {
        library.captureCatalogReturnState({ focusedPath: path });
        controller.openDocument(path);
      }
    }
  });

  view = createKnowledgeView({
    ragSearch,
    editorFind,
    state,
    esc: dependencies.esc,
    escAttr: dependencies.escAttr,
    formatNumber: dependencies.formatNumber,
    safeDateLabel: dependencies.safeDateLabel,
    buildMarkdownCitationMap: dependencies.buildMarkdownCitationMap,
    setNotice: dependencies.setNotice,
    tabDefs: KNOWLEDGE_TAB_DEFS,
    tabs: KNOWLEDGE_TABS,
    freshnessMeta: KNOWLEDGE_FRESHNESS_META,
    managementMeta: KNOWLEDGE_MANAGEMENT_META,
    tree,
    editor,
    review,
    imports,
    addData,
    catalog,
    layout,
    library,
    callbacks: {
      renderSidebarSummary: (...args) => dependencies.renderSidebarSummary(...args),
      pathLeaf: (...args) => pathLeaf(...args),
      ensureFilterDocs: (...args) => controller.ensureFilterDocs(...args),
      loadDocument: (...args) => controller.loadDocument(...args),
      lintFindings: (...args) => lintFindings(...args),
      canCancelMaterialize: (...args) => controller.canCancelMaterialize(...args)
    }
  });

  controller = createKnowledgeController({
    state,
    docDetailCache,
    slugifyClient: dependencies.slugifyClient,
    lintFindings,
    tree,
    catalog,
    editor,
    review,
    imports,
    addData,
    view,
    library,
    getAppApi: dependencies.getAppApi,
    withUiBusy: dependencies.withUiBusy,
    jobService: dependencies.jobService,
    callbacks: {
      openWikiEditor: (doc) => richImport.openWiki(doc),
      generateSourceWiki: (doc) => richImport.openFromSource(doc),
      importDocuments: (rows, options) => richImport.openFiles(rows, options),
      formatNumber: dependencies.formatNumber,
      setInfo: dependencies.setInfo,
      setView: dependencies.setView,
      openChatDraft: dependencies.openChatDraft,
      renderWorkspaceSidebar: dependencies.renderWorkspaceSidebar,
      renderWorkspaceConversation: dependencies.renderWorkspaceConversation,
      parseTags: dependencies.parseTags,
      renderVectorStatus: (...args) => dependencies.renderVectorStatus(...args),
      refreshAdminStatus: (...args) => dependencies.refreshAdminStatus(...args)
    }
  });

  function bindKnowledgeFeatureEvents() {
    ragSearch.bind(document.getElementById('view-knowledge'));
    richImport.bind(document.getElementById('view-knowledge'));
    assetLibrary.bind(document.getElementById('view-knowledge'));
    editorFind.bind(document.getElementById('view-knowledge'));
    return bindKnowledgeEvents({
      host: document.getElementById('view-knowledge'),
      state,
      addData,
      layout,
      library,
      catalog,
      actions: {
        clearSearch: ragSearch.clear,
        resetSearch: ragSearch.reset,
        reorderOrganizer: controller.reorderOrganizer,
        moveOrganizer: controller.moveOrganizer,
        applyChangeSet: controller.applyChangeSet,
        advanceAddData: controller.advanceAddData,
        openAddData: () => richImport.openAddData(),
        openWikiEditor: async (path = '') => richImport.openWiki(path ? await controller.loadDocument(path) : null),
        openReviewHistory: async (path) => require('./review-history').openReviewHistory(dependencies.getAppApi?.() || window.appApi,await controller.loadDocument(path)),
        resetDocumentEntry: () => richImport.resetEntry(),
        bulkDeleteDocuments: controller.bulkDeleteDocuments,
        bulkMoveDocuments: controller.bulkMoveDocuments,
        cancelJob: controller.cancelJob,
        cancelMaterialize: controller.cancelMaterialize,
        changeSetCoverageBlockReason: review.coverageBlockReason,
        chipFieldLimitForId: editor.chipFieldLimitForId,
        chipFieldValuesFromId: editor.chipFieldValuesFromId,
        clearEditorBaseline: editor.clearEditorBaseline,
        clearEditorMode: editor.clearEditorMode,
        openReader: library.openReader,
        returnToCatalog: library.returnToCatalog,
        toggleFavorite: library.toggleFavorite,
        rememberRecent: library.rememberRecent,
        captureCatalogReturnState: library.captureCatalogReturnState,
        clearMoveSelection: tree.clearMoveSelection,
        collectChangeSetDraft: review.collectChangeSetDraft,
        confirmNavigation: editor.confirmNavigation,
        createChangeSetFromSource: controller.createChangeSetFromSource,
        createDocument: controller.createDocument,
        createFolder: controller.createFolder,
        createRawSource: controller.createRawSource,
        deleteDocument: controller.deleteDocument,
        deleteFolder: controller.deleteFolder,
        docByPath: tree.docByPath,
        draftEditWithLlm: controller.draftEditWithLlm,
        exportKbZip: controller.exportKbZip,
        findChangeSet: review.findChangeSet,
        folderDraftTargetPath: tree.folderDraftTargetPath,
        filteredPages: tree.filteredPages,
        pages: tree.docs,
        handleTreeScroll: tree.handleTreeScroll,
        importKbZip: controller.importKbZip,
        isSingleMaterializeChangeSet: review.isSingleMaterializeChangeSet,
        isExplorerDrawerMode: editor.isExplorerDrawerMode,
        isStackMode: editor.isStackMode,
        loadDocument: controller.loadDocument,
        loadMoreFilterDocs: controller.loadMoreFilterDocs,
        loadMoreTreeDocs: controller.loadMoreTreeDocs,
        loadTreeChildren: controller.loadTreeChildren,
        loadCollectionTargets: controller.loadCollectionTargets,
        materializeRawSource: controller.materializeRawSource,
        moveDocument: controller.moveDocument,
        moveFolder: controller.moveFolder,
        openChangeSet: controller.openChangeSet,
        openAddDataResult: controller.openAddDataResult,
        openFolderDraft: tree.openFolderDraft,
        openFolderMoveDraft: tree.openFolderMoveDraft,
        parseDelimitedValues: dependencies.parseDelimitedValues,
        parseTags: dependencies.parseTags,
        pathLayer: tree.pathLayer,
        refresh: controller.refresh,
        refreshInputFocus: view.refreshInputFocus,
        restoreInputFocus: view.restoreInputFocus,
        rejectChangeSet: controller.rejectChangeSet,
        rememberEditorDraftFromForm: editor.rememberEditorDraftFromForm,
        rememberSourceDraft: editor.rememberSourceDraft,
        renameFolder: controller.renameFolder,
        renderChangeSetPreview: review.renderChangeSetPreview,
        renderChipItemsHtml: editor.renderChipItemsHtml,
        renderWorkbench: view.renderWorkbench,
        handoffToAssistant: controller.handoffToAssistant,
        reorderDocuments: controller.reorderDocuments,
        runAction: controller.runAction,
        runLint: controller.runLint,
        saveDocument: controller.saveDocument,
        saveMaterializedDocument: controller.saveMaterializedDocument,
        saveRawSource: controller.saveRawSource,
        selectionModeEnabled: tree.selectionModeEnabled,
        serializeDelimitedValues: dependencies.serializeDelimitedValues,
        setChangeSetItemIncluded: review.setItemIncluded,
        setChangeSetOmissionAccepted: review.setOmissionAccepted,
        setMobilePane: editor.setMobilePane,
        setMoveDocSelected: tree.setMoveDocSelected,
        showNotice: view.showNotice,
        startMarkdownImport: controller.startMarkdownImport,
        selectImportFolder: controller.selectImportFolder,
        submitAddData: controller.submitAddData,
        syncLayout: view.syncLayout,
        syncSourceDirtyUi: editor.syncSourceDirtyUi,
        treeLayer: tree.treeLayer,
        updateRawBodySizeMeter: editor.updateRawBodySizeMeter,
        withUiBusy: dependencies.withUiBusy
      }
    });
  }

  const richImport = createKnowledgeRichImport({
    slugify: dependencies.slugifyClient,
    openLegacyImport: (mode) => {state.knowledgeAddData = null; addData.open(mode); view.renderWorkbench();},
    getAppApi: dependencies.getAppApi,
    getCollectionPath: () => state.knowledgeNavKey === 'collection' ? state.knowledgeActiveCollectionPath || 'wiki' : 'wiki',
    refresh: async (receipt) => {
      const savedPath = receipt?.paths?.[0];
      if (savedPath) {
        const sourceOnly = receipt.kind === 'source_only';
        const collectionPath = sourceOnly ? '' : catalog.collectionPathForDoc({path:savedPath});
        state.knowledgeTab = sourceOnly ? 'raw' : 'wiki';
        state.knowledgeNavKey = sourceOnly ? 'source' : 'collection';
        state.knowledgeActiveCollectionPath = collectionPath;
        state.knowledgeSurface = sourceOnly ? 'reader' : 'catalog';
        state.wikiSelectedPath = savedPath;
        state.wikiDocSearch = '';
        state.wikiDocSearchDraft = '';
        state.wikiCategoryFilter = 'all';
        state.wikiSourceFilter = 'all';
        state.wikiTagFilter = '';
        state.knowledgeCatalogScrollTop = 0;
        library.captureCatalogReturnState({focusedPath:savedPath});
        (state.knowledgeCollapsedCollections || []).slice().forEach((path) => {
          if (path === collectionPath || collectionPath.startsWith(`${path}/`)) library.toggleCollection(path);
        });
      }
      await controller.refreshStats();
    },
    openDocument: async (docPath) => {
      await controller.openAddDataResult(docPath);
      const heading = document.querySelector('.wiki-source-read-header h2, .wiki-page-header h2');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    },
    beforeOpen: () => { addData.close(); view.renderWorkbench(); },
    showEntry: (select, reset) => {
      if (reset) state.knowledgeAddData = null;
      addData.open(); if (select) addData.goTo('select'); view.renderWorkbench();
    },
    renderEntry: () => { if (state.knowledgeAddData?.open) view.renderWorkbench(); },
    reviewTextPaste: (draft) => {
      addData.setPasteDraft(draft); addData.goTo('review'); view.renderWorkbench();
      document.querySelector('[data-knowledge-add-data-step-title]')?.focus();
    }
  });
  const assetLibrary = createKnowledgeAssetLibrary({
    getAppApi: dependencies.getAppApi, refresh: () => controller.refreshStats(),
    openDocument: (docPath) => controller.openDocument(docPath)
  });
  return {
    mount: view.mount,
    render: view.render,
    bindEvents: bindKnowledgeFeatureEvents,
    showNotice: view.showNotice,
    confirmNavigation: editor.confirmNavigation,
    isExplorerDrawerMode: editor.isExplorerDrawerMode,
    isStackMode: editor.isStackMode,
    setMobilePane: editor.setMobilePane,
    statCount: editor.statCount,
    docSourceLinks: editor.docSourceLinks,
    typeFromPath: editor.typeFromPath,
    getDocument: controller.getDocument,
    createDocument: controller.createDocument,
    onDraftSaved: controller.onDraftSaved,
    openDocument: controller.openDocument,
    renderSummary: view.renderSummary,
    synchronizeJobs: imports.synchronizeJobs,
    refresh: controller.refresh,
    refreshStats: controller.refreshStats,
    handleMaterializeStream: controller.handleMaterializeStream,
    clearEditorMode: editor.clearEditorMode,
    loadDocument: controller.loadDocument,
    renderWorkbench: view.renderWorkbench
  };
}

module.exports = { createKnowledgeFeature };
