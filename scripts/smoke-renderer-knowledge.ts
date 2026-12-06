/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { readRendererSources, rendererSourceText } = require('./renderer-source-index');
const { readKnowledgeStyles } = require('./renderer-style-sources');
const {
  rendererDeclaration,
  rendererDeclarationSource,
  rendererFunctionSource,
  commonJsExportNames
} = require('./renderer-ast');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

const moduleContracts = [
  ['renderer/features/knowledge/review.ts', ['createKnowledgeReview']],
  ['renderer/features/knowledge/layout.ts', ['createKnowledgeLayout']],
  ['renderer/features/knowledge/library.ts', ['createKnowledgeLibrary', 'KNOWLEDGE_CATALOG_COLUMNS']],
  ['renderer/features/knowledge/catalog.ts', ['createKnowledgeCatalog']],
  ['renderer/features/knowledge/tree.ts', ['createKnowledgeTree']],
  ['renderer/features/knowledge/editor.ts', ['createKnowledgeEditor']],
  ['renderer/features/knowledge/editor-find.ts', ['createKnowledgeEditorFind', 'findWikiEditorMatches']],
  ['renderer/features/knowledge/import.ts', ['createKnowledgeImport']],
  ['renderer/features/knowledge/add-data.ts', ['createKnowledgeAddData']],
  ['renderer/features/knowledge/view.ts', ['createKnowledgeView']],
  ['renderer/features/knowledge/controller.ts', ['createKnowledgeController']],
  ['renderer/features/knowledge/events.ts', ['bindKnowledgeEvents']],
  ['renderer/features/knowledge/catalog-events.ts', ['createKnowledgeCatalogEvents']],
  ['renderer/features/knowledge/add-data-events.ts', ['createKnowledgeAddDataEvents']],
  ['renderer/features/knowledge/reader-events.ts', ['createKnowledgeReaderEvents']],
  ['renderer/features/knowledge/editor-events.ts', ['createKnowledgeEditorEvents']],
  ['renderer/features/knowledge/review-events.ts', ['createKnowledgeReviewEvents']],
  ['renderer/features/knowledge/rich-import-drafts.ts', ['createKnowledgeImportDrafts']],
  ['renderer/features/knowledge/rich-import-progress.ts', ['createKnowledgeImportProgress', 'generationCountLabel', 'progressLabel']],
  ['renderer/features/knowledge/rich-import-preview.ts', ['createKnowledgeImportPreview']],
  ['renderer/features/knowledge/index.ts', ['createKnowledgeFeature']]
];

const facadeMembers = [
  'mount', 'render', 'bindEvents', 'showNotice', 'confirmNavigation',
  'isStackMode', 'isExplorerDrawerMode', 'setMobilePane', 'statCount', 'docSourceLinks',
  'typeFromPath', 'getDocument', 'createDocument', 'onDraftSaved',
  'openDocument', 'renderSummary', 'synchronizeJobs', 'refresh',
  'refreshStats', 'handleMaterializeStream', 'clearEditorMode',
  'loadDocument', 'renderWorkbench'
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertExactKeys(value, expectedKeys, message) {
  const ownKeys = Reflect.ownKeys(value);
  const actual = ownKeys.filter((key) => typeof key === 'string').sort();
  const expected = [...expectedKeys].sort();
  const nonEnumerable = actual.filter((key) => !Object.prototype.propertyIsEnumerable.call(value, key));
  const symbols = ownKeys
    .filter((key) => typeof key === 'symbol')
    .map((key) => String(key));
  assert(
    JSON.stringify(actual) === JSON.stringify(expected)
      && nonEnumerable.length === 0
      && symbols.length === 0,
    `${message}: ${JSON.stringify({ keys: actual, nonEnumerable, symbols })}`
  );
}

function assertExactKeyGuardRejects(value, label) {
  let failure = null;
  try {
    assertExactKeys(value, ['visible'], 'exact key guard');
  } catch (err) {
    failure = err;
  }
  assert(failure, `exact key guard accepted ${label}`);
}

function checkExactKeyGuard() {
  const hiddenSupport = { visible: true };
  Object.defineProperty(hiddenSupport, 'support', { value: {} });
  assertExactKeyGuardRejects(hiddenSupport, 'non-enumerable support');

  const symbolMember = { visible: true };
  symbolMember[Symbol('hidden')] = true;
  assertExactKeyGuardRejects(symbolMember, 'symbol member');
}

function constructionGuard() {
  const touches = [];
  let active = true;
  function touch(name) {
    if (!active) return;
    touches.push(name);
    throw new Error(`Knowledge construction touched ${name}`);
  }
  const browserGlobal = (name) => new Proxy({}, {
    get(_target, property) {
      touch(`${name}.${String(property)}`);
      return undefined;
    },
    set(_target, property) {
      touch(`${name}.${String(property)}`);
      return true;
    }
  });
  return {
    globals: {
      window: browserGlobal('window'),
      document: browserGlobal('document'),
      localStorage: browserGlobal('localStorage'),
      sessionStorage: browserGlobal('sessionStorage'),
      setTimeout: (...args) => touch(`setTimeout:${args.length}`),
      clearTimeout: (...args) => touch(`clearTimeout:${args.length}`),
      setInterval: (...args) => touch(`setInterval:${args.length}`),
      clearInterval: (...args) => touch(`clearInterval:${args.length}`),
      requestAnimationFrame: (...args) => touch(`requestAnimationFrame:${args.length}`),
      cancelAnimationFrame: (...args) => touch(`cancelAnimationFrame:${args.length}`)
    },
    boundary(name, result: any = undefined) {
      return () => {
        touch(name);
        return result;
      };
    },
    assertSilent(label) {
      assert(touches.length === 0, `${label} construction side effects: ${JSON.stringify(touches)}`);
      active = false;
    }
  };
}

function assertModuleContract(sources, relativePath, expectedExports) {
  for (const exportName of expectedExports) {
    const declaration = rendererDeclaration(sources, exportName);
    assert(
      declaration.relativePath === relativePath,
      `renderer declaration owner mismatch:${exportName}:${declaration.relativePath}:${relativePath}`
    );
  }
  const actual = commonJsExportNames(sources, relativePath).sort();
  const expected = [...expectedExports].sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `renderer module exports mismatch:${relativePath}:${JSON.stringify(actual)}`
  );
}

function guardedMethodPort(guard, label, methodNames) {
  return Object.fromEntries(methodNames.map((name) => [
    name,
    guard.boundary(`${label}.${name}`)
  ]));
}

function guardedKnowledgeViewDependencies(guard) {
  return {
    state: {},
    esc: guard.boundary('shared.esc'),
    escAttr: guard.boundary('shared.escAttr'),
    formatNumber: guard.boundary('shared.formatNumber'),
    safeDateLabel: guard.boundary('shared.safeDateLabel'),
    buildMarkdownCitationMap: guard.boundary('shared.buildMarkdownCitationMap'),
    setNotice: guard.boundary('shared.setNotice'),
    tabDefs: [],
    tabs: new Set(),
    freshnessMeta: {},
    managementMeta: {},
    callbacks: guardedMethodPort(guard, 'callbacks', [
      'renderSidebarSummary', 'pathLeaf', 'ensureFilterDocs',
      'lintFindings', 'canCancelMaterialize'
    ]),
    tree: guardedMethodPort(guard, 'tree', [
      'docs', 'docByPath', 'pageCategory', 'sortOrder', 'canEditDoc',
      'canDeleteDoc', 'filteredRawDocs', 'filteredPages', 'filterModeActive',
      'activeFolderDraft', 'activeFolderMoveDraft', 'renderStructureList',
      'renderNavigatorFilters', 'renderCategoryOptions',
      'nextSortOrderForCategory', 'isAdminSystemPath', 'isGeneratedPath',
      'parentFolderPathForDoc', 'captureListScroll', 'restoreListScroll',
      'renderFolderDraftPanel', 'renderFolderMovePanel', 'renderFolderOptions',
      'renderMoveControl', 'renderBulkMoveBar', 'selectionModeEnabled',
      'renderSelectionModeToggle'
    ]),
    editor: guardedMethodPort(guard, 'editor', ['statCount', 'docFreshnessStatus', 'docManagementMode', 'editorSessionKey', 'typeFromPath', 'docSourceLinks', 'renderFreshnessBadge', 'renderManagementBadge', 'currentMobilePane', 'renderMobileBackButton', 'renderDocActionStrip', 'renderDocBody', 'captureEditorBaseline']),
    review: guardedMethodPort(guard, 'review', [
      'activeMaterializedDocForRaw', 'renderChangeSetPreview',
      'renderChangeSetReview'
    ]),
    imports: guardedMethodPort(guard, 'imports', [
      'renderImportPanel', 'renderImportStatus', 'renderKbZipPanel',
      'renderKbZipStatus'
    ])
  };
}

function guardedKnowledgeControllerDependencies(guard) {
  return {
    state: {},
    docDetailCache: guard.boundary('shared.docDetailCache'),
    slugifyClient: guard.boundary('shared.slugifyClient'),
    lintFindings: guard.boundary('shared.lintFindings'),
    getAppApi: guard.boundary('runtime.getAppApi'),
    withUiBusy: guard.boundary('runtime.withUiBusy'),
    tree: guardedMethodPort(guard, 'tree', [
      'treeLayer', 'pathLayer', 'normalizeTreeParentPath', 'treeCacheKey',
      'treeChildrenForPath', 'cacheTreeChildren', 'treeLoadedDocCount',
      'treeHasMoreDocs', 'treeNextPageOffset', 'isTreePathLoading',
      'treeRefreshPathsForDocMove', 'treeRootPath', 'removeDocPathFromState',
      'mergeDocs', 'availableCategories', 'docByPath', 'filterModeActive',
      'filterCacheKey', 'filterSearchQuery', 'mergeRowsByPath',
      'filterLoading', 'filterCache', 'captureListScroll', 'restoreListScroll',
      'initialPageRenderLimit', 'nodePageRenderLimit', 'filterPageLimit',
      'docs', 'filteredRawDocs', 'filteredPages', 'parentFolderPathForDoc',
      'nextSortOrderForCategory', 'rewriteClientPathState', 'removeClientPathState',
      'treeAncestorPaths', 'folderDescendantDocCount', 'docFileName',
      'sortOrder', 'pageCategory', 'sortablePagesForCategory',
      'selectedMoveDocs', 'selectedDeleteDocs', 'clearMoveSelection',
      'folderDraftTargetPath', 'folderMoveTargetPath',
      'removeTreeCollapsedPathPrefix', 'canDeleteDoc'
    ]),
    editor: guardedMethodPort(guard, 'editor', [
      'sourceDraftIsDirty', 'sourceEditorValue', 'sourceDraftState',
      'clearSourceDraft', 'clearEditorMode', 'clearEditorBaseline',
      'isStackMode', 'setMobilePane', 'typeFromPath', 'docManagementMode',
      'detailFormPayload', 'confirmNavigation'
    ]),
    review: guardedMethodPort(guard, 'review', [
      'normalizeChangeSet', 'rememberChangeSet', 'hydrateCurrentDocs',
      'findChangeSet', 'collectChangeSetDraft',
      'includedItemIds', 'coverageBlockReason', 'buildApplyPayload',
      'clearDraft', 'isSingleMaterializeChangeSet',
      'activeMaterializedDocForRaw', 'activeMaterializeStreamForRaw',
      'collectMaterializedDoc'
    ]),
    imports: guardedMethodPort(guard, 'imports', [
      'importErrorMessage', 'kbImportErrorMessage'
    ]),
    view: guardedMethodPort(guard, 'view', [
      'renderWorkbench', 'renderSummary', 'showNotice',
      'sourceDisplayTitle', 'renderImportStatuses'
    ]),
    jobService: guardedMethodPort(guard, 'jobService', [
      'refreshJobs', 'cancelSelectedJob', 'latestVectorRebuildJob',
      'latestVectorDrainJob', 'activeVectorRebuildJob', 'activeVectorDrainJob'
    ]),
    callbacks: guardedMethodPort(guard, 'callbacks', [
      'formatNumber', 'setInfo', 'setView', 'renderWorkspaceSidebar',
      'renderWorkspaceConversation', 'parseTags', 'renderVectorStatus',
      'refreshAdminStatus'
    ])
  };
}

function createNavigationEditor(state, options: any = {}) {
  const calls = options.calls || [];
  const elements = options.elements || {};
  const document = {
    getElementById(id) {
      return elements[id] || null;
    },
    querySelectorAll() {
      return [];
    }
  };
  const window = {
    confirm() {
      calls.push('confirm');
      return options.confirmResult !== false;
    }
  };
  const { createKnowledgeEditor } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/editor.ts',
    { document, window }
  );
  const editor = createKnowledgeEditor({
    state,
    esc: String,
    escAttr: String,
    parseTags: () => [],
    slugifyClient: (value) => String(value || ''),
    hasDirtyMaterializeDrafts() {
      calls.push('materialize-dirty');
      return Boolean(options.materializeDirty);
    },
    clearDirtyMaterializeDrafts(value) {
      calls.push('materialize-discard');
      return value;
    },
    callbacks: {
      sourceDisplayTitle() {
        calls.push('callback');
      }
    }
  });
  return { editor, calls };
}

function checkLegacyOriginalReadOnly() {
  const { editor } = createNavigationEditor({ wikiMaterializeDraftsById: {} });
  const original = { layer: 'raw', path: 'raw/legacy.md', body_markdown: '보존할 원문' };
  assert(editor.renderDocActionStrip(original, { editable: true }) === '', 'legacy originals must not expose editing or management actions');
  const body = editor.renderDocBody(original, { editable: true });
  assert(!body.includes('<textarea') && body.includes('data-wiki-markdown-doc="raw/legacy.md"'), 'legacy original links must remain readable without an editor');
}

function checkNavigationModes() {
  const cases = [
    {
      label: 'retired source draft does not block Wiki navigation',
      expected: true,
      state: {
        wikiSelectedPath: 'raw.md',
        wikiSourceDrafts: { 'raw.md': { dirty: true } },
        wikiMaterializeDraftsById: {}
      },
      options: {}
    },
    {
      label: 'editor form',
      state: {
        wikiEditorMode: 'edit',
        wikiEditingPath: 'wiki.md',
        wikiEditorBaselineKey: 'edit:wiki.md',
        wikiEditorBaselinePayload: 'different',
        wikiMaterializeDraftsById: {}
      },
      options: { elements: { wikiDetailBody: { value: 'changed' } } }
    },
    {
      label: 'materialize draft',
      state: { wikiMaterializeDraftsById: { draft: {} } },
      options: { materializeDirty: true }
    },
    {
      label: 'clean state',
      state: { wikiMaterializeDraftsById: {} },
      options: {},
      expected: true
    }
  ];
  for (const testCase of cases) {
    const stateBefore = JSON.stringify(testCase.state);
    const { editor, calls } = createNavigationEditor(testCase.state, testCase.options);
    const result = editor.confirmNavigation('', { force: true, beforeUnload: true });
    assert(typeof result === 'boolean', `beforeunload ${testCase.label} probe must be synchronous`);
    assert(result === Boolean(testCase.expected), `beforeunload ${testCase.label} dirty predicate missing`);
    assert(!calls.includes('confirm'), `beforeunload ${testCase.label} opened a confirmation`);
    assert(!calls.includes('materialize-discard'), `beforeunload ${testCase.label} discarded a draft`);
    assert(!calls.includes('callback'), `beforeunload ${testCase.label} invoked a callback`);
    assert(JSON.stringify(testCase.state) === stateBefore, `beforeunload ${testCase.label} mutated dirty state`);
  }

  const order = [];
  let editorBaselineKey = 'edit:raw.md';
  const drafts = new Proxy({ 'raw.md': { dirty: true } }, {
    deleteProperty(target, property) {
      order.push('source-discard');
      return Reflect.deleteProperty(target, property);
    }
  });
  const state: any = {
    wikiSelectedPath: 'raw.md',
    wikiEditingPath: 'raw.md',
    wikiEditorMode: 'edit',
    wikiEditorBaselinePayload: 'different',
    wikiSourceDrafts: drafts,
    wikiMaterializeDraftsById: { draft: {} }
  };
  Object.defineProperty(state, 'wikiEditorBaselineKey', {
    enumerable: true,
    get() {
      return editorBaselineKey;
    },
    set(value) {
      editorBaselineKey = value;
      if (value === '') order.push('editor-discard');
    }
  });
  const { editor } = createNavigationEditor(state, {
    calls: order,
    materializeDirty: true,
    elements: { wikiDetailBody: { value: 'changed' } }
  });
  editor.confirmNavigation('', { force: true });
  assert(
    JSON.stringify(order) === JSON.stringify([
      'materialize-dirty', 'confirm', 'editor-discard', 'materialize-discard'
    ]),
    `interactive dirty-navigation order changed:${JSON.stringify(order)}`
  );
}

function checkKnowledgeLayoutPreferences() {
  const writes = new Map();
  const storage = {
    getItem(key) {
      if (writes.has(key)) return writes.get(key);
      if (key === 'knowledge.wikiExplorerWidth') return '999';
      if (key === 'knowledge.wikiExplorerCollapsed') return 'false';
      return null;
    },
    setItem(key, value) {
      writes.set(key, String(value));
    }
  };
  const { createKnowledgeLayout } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/layout.ts'
  );
  const state: any = {};
  const layout = createKnowledgeLayout({ state, storage });
  assertExactKeys(layout, [
    'hydrate', 'setExplorerWidth', 'toggleExplorer',
    'toggleExplorerDrawer', 'toggleDocumentInfo', 'closeOverlays', 'setPanelWidth', 'resetPanelWidth', 'panelWidths'
  ], 'Knowledge layout API changed');
  layout.hydrate();
  assert(state.wikiExplorerWidth === 480, 'stored explorer width must clamp to 480');
  layout.setExplorerWidth(100);
  assert(state.wikiExplorerWidth === 200, 'explorer width must clamp to 200');
  assert(writes.get('knowledge.wikiExplorerWidth') === '200', 'explorer width preference must persist');
  layout.setPanelWidth('source', 420);
  layout.setPanelWidth('context', 560);
  layout.setPanelWidth('navigation', 480);
  const closed = layout.panelWidths({ stageWidth: 956, viewportWidth: 1180, hasContext: true });
  assert(closed.navigation.width === 480, 'a closed context panel must leave its space to the reader');
  layout.toggleDocumentInfo(true);
  const narrow = layout.panelWidths({ stageWidth: 956, viewportWidth: 1180, hasContext: true });
  assert(narrow.navigation.width + narrow.context.width <= 956 - 360, 'resized side panels must leave room for the Wiki body');
  assert(state.wikiExplorerWidth === 480 && state.knowledgeContextWidth === 560, 'automatic fitting must preserve preferred widths');
  state.knowledgeTab = 'wiki';
  state.wikiEditorMode = 'edit';
  const writing = layout.panelWidths({ stageWidth: 956, viewportWidth: 1180, hasContext: false });
  assert(writing.navigation.width <= 316, 'Wiki editing must reserve at least 640px for the writing surface');
  assert(state.wikiExplorerWidth === 480, 'entering the editor must not overwrite the navigation preference');
  state.wikiEditorMode = 'view';
  state.knowledgeTab = 'raw';
  const sourceLayout = layout.panelWidths({ stageWidth: 800, viewportWidth: 1024, hasContext: false });
  assert(sourceLayout.navigation.width + sourceLayout.source.width <= 800 - 320, 'Source explorer must leave a readable Source body');
  const restored: any = {};
  createKnowledgeLayout({ state: restored, storage }).hydrate();
  assert(restored.knowledgeSourceExplorerWidth === 420 && restored.knowledgeContextWidth === 560 && restored.wikiExplorerWidth === 480, 'all three panel preferences must survive restart');
  layout.setPanelWidth('source', 300, { persist: false });
  assert(writes.get('knowledge.sourceExplorerWidth') === '420', 'pointer movement must defer persistence until drag ends');
  layout.resetPanelWidth('source');
  assert(state.knowledgeSourceExplorerWidth === 260 && writes.get('knowledge.sourceExplorerWidth') === '260', 'reset must restore and persist the default width');
  layout.toggleExplorer(true);
  assert(state.wikiExplorerCollapsed === true, 'explorer must collapse');
  layout.toggleExplorerDrawer(true);
  assert(state.wikiExplorerDrawerOpen === true, 'responsive explorer drawer must open');
  layout.toggleDocumentInfo(true);
  assert(state.wikiDocumentInfoDrawerOpen === true, 'document info drawer must open');
  state.wikiExplorerDrawerOpen = true;
  layout.closeOverlays();
  assert(state.wikiDocumentInfoDrawerOpen === false, 'closeOverlays must close document info');
  assert(state.wikiExplorerDrawerOpen === false, 'closeOverlays must close responsive explorer');
}

function checkKnowledgeLibraryPreferences() {
  const writes = new Map();
  const storage = {
    getItem(key) {
      if (writes.has(key)) return writes.get(key);
      if (key === 'knowledge.lastWikiPath') return 'wiki/remembered.md';
      return null;
    },
    setItem(key, value) {
      writes.set(key, String(value));
    }
  };
  const { createKnowledgeLibrary } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/library.ts'
  );
  const state: any = {};
  const library = createKnowledgeLibrary({ state, storage });
  assertExactKeys(library, [
    'hydrate', 'preferredDocument', 'rememberSelection', 'rememberReaderScroll',
    'catalogColumns', 'setCatalogColumnWidth', 'resetCatalogColumnWidth', 'catalogSort', 'setCatalogSort',
    'readerScrollFor', 'isFavorite', 'toggleFavorite', 'rememberRecent',
    'captureCatalogReturnState', 'openReader', 'returnToCatalog', 'rewritePath',
    'removePaths', 'moveSearchSelection', 'resetSearchSelection', 'searchResultRows', 'toggleCollection'
  ], 'Knowledge library API changed');
  library.hydrate();
  const rows = [
    { path: 'wiki/old.md', layer: 'wiki', updated_at: '2026-01-01T00:00:00.000Z' },
    { path: 'wiki/remembered.md', layer: 'wiki', updated_at: '2026-02-01T00:00:00.000Z' },
    { path: 'wiki/new.md', layer: 'wiki', updated_at: '2026-03-01T00:00:00.000Z' }
  ];
  assert(library.preferredDocument(rows)?.path === 'wiki/remembered.md', 'remembered selection must win');
  state.wikiLastPath = 'wiki/missing.md';
  assert(library.preferredDocument(rows)?.path === 'wiki/new.md', 'missing selection must fall back to most recently updated row');
  library.rememberSelection('wiki/new.md');
  assert(writes.get('knowledge.lastWikiPath') === 'wiki/new.md', 'selected wiki path must persist');
  assert(library.rememberReaderScroll('wiki/new.md', 24.6) === 25, 'reader scroll must round before persistence');
  assert(library.readerScrollFor('wiki/new.md') === 25, 'reader scroll must round-trip');
  assert(library.toggleFavorite('wiki/new.md') === true && library.isFavorite('wiki/new.md'), 'favorite state must round-trip');
  library.captureCatalogReturnState({ scrollTop: 42, focusedPath: 'wiki/new.md' });
  library.openReader('wiki/new.md');
  assert(state.knowledgeSurface === 'reader' && state.wikiRecentPaths[0] === 'wiki/new.md', 'reader state must remember the recent path');
  const catalogSnapshot = library.returnToCatalog();
  assert(state.knowledgeSurface === 'catalog' && catalogSnapshot.scrollTop === 42, 'catalog return state must restore');
  assert(library.moveSearchSelection(rows, 1) === 0, 'search selection must start at the first result');
  assert(library.moveSearchSelection(rows, -1) === 2, 'search selection must wrap backwards');
  assert(library.resetSearchSelection() === -1, 'search selection reset must clear the active result');
  const results = library.searchResultRows([{
    layer: 'wiki',
    path: 'wiki/security/token.md',
    title: 'Token rotation',
    summary: 'Rotate credentials before expiry',
    tags: ['security']
  }], 'rotate');
  assert(results.length === 1, 'search rows should retain the matching Wiki');
  assert(results[0].snippet.includes('Rotate credentials'), 'search result snippet missing');
  assert(results[0].tags[0] === 'security', 'search result tags missing');
  library.toggleCollection('wiki/security');
  assert(state.wikiTreeCollapsedPaths['wiki/security'] === false, 'first toggle must expand an initially collapsed collection');
  library.toggleCollection('wiki/security');
  assert(JSON.parse(writes.get('knowledge.collectionCollapsedPaths')).includes('wiki/security'), 'collection collapse must persist');
  state.knowledgeActiveCollectionPath = 'wiki/security';
  library.toggleFavorite('wiki/security/token.md');
  library.rememberReaderScroll('wiki/security/token.md', 80);
  library.rewritePath('wiki/security', 'wiki/archive/security');
  assert(state.knowledgeActiveCollectionPath === 'wiki/archive/security', 'moving a collection must rewrite the active collection');
  assert(library.isFavorite('wiki/archive/security/token.md') && library.readerScrollFor('wiki/archive/security/token.md') === 80, 'moving a collection must preserve favorite and reading state');
  assert(state.knowledgeCollapsedCollections.includes('wiki/archive/security'), 'moving a collection must rewrite collapsed paths');
  const restored: any = {};
  createKnowledgeLibrary({ state: restored, storage }).hydrate();
  assert(restored.knowledgeCollapsedCollections.includes('wiki/archive/security'), 'collection collapse must survive a new library instance');
  state.knowledgeNavKey = 'collection';
  state.knowledgeActiveCollectionPath = 'wiki/archive/security/child';
  library.rememberSelection('wiki/archive/security/token.md', 'wiki');
  library.rememberRecent('wiki/archive/security/token.md');
  library.toggleFavorite('wiki/archive/security-other/keep.md');
  library.captureCatalogReturnState({focusedPath:'wiki/archive/security/token.md'});
  library.removePaths(['wiki/archive/security']);
  assert(state.knowledgeNavKey === 'all' && state.knowledgeActiveCollectionPath === '' && !state.knowledgeCatalogReturnState,
    'deleted collection and descendants must not remain selected or return targets');
  assert(!library.isFavorite('wiki/archive/security/token.md') && library.isFavorite('wiki/archive/security-other/keep.md'),
    'folder removal must clear descendant favorites while preserving similarly named siblings');
  assert(!state.wikiRecentPaths.includes('wiki/archive/security/token.md') && !state.knowledgeCollapsedCollections.includes('wiki/archive/security') && !state.wikiLastPath,
    'folder removal must clear recent, collapsed, and last-selection paths');
  createKnowledgeLibrary({state:restored,storage}).hydrate();
  assert(!restored.wikiFavoritePaths.includes('wiki/archive/security/token.md') && !restored.knowledgeCollapsedCollections.includes('wiki/archive/security'),
    'collection cleanup must persist after restart');
}

function checkWikiSearchKeyboardSelection() {
  const { createKnowledgeTree } = loadRendererModule(repoRoot, 'renderer/features/knowledge/tree.ts');
  const { createKnowledgeLibrary } = loadRendererModule(repoRoot, 'renderer/features/knowledge/library.ts');
  const { bindKnowledgeEvents } = loadRendererModule(repoRoot, 'renderer/features/knowledge/events.ts');
  const listeners = new Map();
  const scrollListeners = [];
  const resizeHost = {
    addEventListener() {},
    requestAnimationFrame(callback) { callback(); }
  };
  const document = {
    defaultView: resizeHost,
    documentElement: { classList: { add() {}, remove() {} } },
    getElementById() { return null; },
    querySelector() { return null; }
  };
  const host = {
    ownerDocument: document,
    addEventListener(type, listener) {
      if (type === 'scroll') {
        scrollListeners.push(listener);
        return;
      }
      listeners.set(type, listener);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const state: any = { wikiSearchActiveIndex: 5, wikiDocSearch: 'narrow', knowledgeSurface: 'reader',
    wikiDocs: [{ layer: 'wiki', path: 'wiki/uncached.md', title: 'Narrow document outside this page' }] };
  const tree = createKnowledgeTree({ state });
  const rows = [{ layer: 'wiki', path: 'wiki/guide.md', title: 'Field guide' }];
  state.wikiFilterDocsByKey = { [tree.filterCacheKey('wiki')]: { docs: rows, loaded: true } };
  state.wikiDocSearch = 'broad';
  const library = createKnowledgeLibrary({ state });
  const loadedPaths = [];
  let renderCount = 0;
  bindKnowledgeEvents({
    host,
    state,
    library,
    actions: {
      filteredPages: tree.filteredPages,
      handleTreeScroll() {},
      renderWorkbench() { renderCount += 1; },
      restoreInputFocus() {},
      isStackMode: () => false,
      openReader: (path, options) => library.openReader(path, options),
      loadDocument(pathValue) {
        loadedPaths.push(pathValue);
        return Promise.resolve();
      }
    }
  });
  const searchInput = {
    id: 'wikiExplorerSearch',
    value: 'narrow',
    closest() { return null; },
    matches(selector) { return selector === '[data-wiki-search-input]'; }
  };
  listeners.get('input')({ target: searchInput });
  assert(state.wikiSearchActiveIndex === -1, 'changing a Wiki search query must reset its active result');
  assert(state.wikiDocSearchDraft === 'narrow' && state.wikiDocSearch === 'broad', 'typing must only update the draft, not execute a search');
  assert(renderCount === 0 && state.knowledgeSurface === 'reader', 'typing must not replace the input or leave the current reader');
  const key = (value, options = {}) => listeners.get('keydown')({ target: searchInput, key: value, isComposing: false, keyCode: 13, preventDefault() {}, ...options });
  key('ArrowDown');
  key('Enter', { isComposing: true });
  key('Enter', { keyCode: 229 });
  assert(renderCount === 0 && state.wikiDocSearch === 'broad' && loadedPaths.length === 0, 'pending-query arrows and IME confirmation must not search or open a document');
  state.wikiSearchActiveIndex = 5;
  key('Enter');
  assert(state.wikiDocSearch === 'narrow' && state.knowledgeSurface === 'catalog' && renderCount === 1, 'Enter must apply the query and show the results list');
  assert(loadedPaths.length === 0 && state.wikiSearchActiveIndex === -1, 'submitting a search must not immediately open the first result');
  key('Enter');
  assert(loadedPaths.length === 0, 'Enter without an explicit result selection must remain a search');
  key('ArrowDown');
  assert(state.wikiSearchActiveIndex === 0, 'arrows must select results after the query has been submitted');
  key('Enter');
  assert(loadedPaths[0] === 'wiki/guide.md', 'Enter must open the body-only result from the active catalog page');
  searchInput.value = '';
  listeners.get('input')({ target: searchInput });
  assert(state.wikiDocSearch === 'narrow', 'clearing the draft must wait for Enter');
  key('Enter');
  assert(state.wikiDocSearch === '' && state.knowledgeSurface === 'catalog', 'submitting an empty query must restore the catalog');
  const reader = {
    scrollTop: 38.7,
    closest(selector) { return selector === '.wiki-page-detail-layout' ? this : null; },
    querySelector() { return { dataset: { wikiMarkdownDoc: 'wiki/guide.md' } }; }
  };
  for (const listener of scrollListeners) listener({ target: reader });
  assert(library.readerScrollFor('wiki/guide.md') === 39, 'reader scroll events must persist the selected document position');
}

async function checkKnowledgeAddDataDelegation() {
  const { createKnowledgeAddData } = loadRendererModule(repoRoot, 'renderer/features/knowledge/add-data.ts');
  const { bindKnowledgeEvents } = loadRendererModule(repoRoot, 'renderer/features/knowledge/events.ts');
  const listeners = new Map();
  const state: any = { knowledgeAddData: null };
  const addData = createKnowledgeAddData({
    state,
    esc: String,
    escAttr: String,
    slugifyClient: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  });
  let renderCount = 0;
  let advanceCount = 0;
  let submitCount = 0;
  let cancelCount = 0;
  let closedChangeSetApplyCount = 0;
  const focusedSelectors = [];
  let document;
  const firstDialogControl: any = {
    hidden: false,
    closest() { return null; },
    getClientRects() { return [{}]; },
    focus() { document.activeElement = this; }
  };
  const lastDialogControl: any = {
    hidden: false,
    closest() { return null; },
    getClientRects() { return [{}]; },
    focus() { document.activeElement = this; }
  };
  const addDataLayer = {
    querySelectorAll() {
      return [{ hidden: false, getAttribute: () => '-1', getClientRects: () => [{}] }, firstDialogControl, lastDialogControl];
    }
  };
  const fields = {
    '[data-knowledge-add-data-paste-title]': { value: 'Delegated paste' },
    '[data-knowledge-add-data-paste-tags]': { value: 'one, two' },
    '[data-knowledge-add-data-paste-body]': { value: '# Body' },
    '[data-knowledge-add-data-next], [data-knowledge-submit-add-data]': { disabled: true },
    '[data-knowledge-add-data-action-hint]': { textContent: '' },
    '[data-knowledge-add-data-character-count]': { textContent: '' }
  };
  const resizeHost = {
    addEventListener() {},
    confirm() { return true; },
    requestAnimationFrame(callback) { callback(); }
  };
  document = {
    defaultView: resizeHost,
    activeElement: null,
    documentElement: { classList: { add() {}, remove() {} } },
    getElementById() { return null; }
  };
  const host = {
    ownerDocument: document,
    addEventListener(type, listener) {
      const rows = listeners.get(type) || [];
      rows.push(listener);
      listeners.set(type, rows);
    },
    querySelector(selector) {
      if (selector === '[data-knowledge-add-data-layer]') return addDataLayer;
      if (fields[selector]) return fields[selector];
      return { focus() { focusedSelectors.push(selector); } };
    },
    querySelectorAll() { return []; }
  };
  bindKnowledgeEvents({
    host,
    state,
    addData,
    actions: {
      applyChangeSet(changeSetId) {
        closedChangeSetApplyCount += 1;
        addData.rememberChangeSetResult(changeSetId, 'applied', ['wiki/closed-event.md']);
        return Promise.resolve({ status: 'applied' });
      },
      cancelJob() { cancelCount += 1; return Promise.resolve({ ok: true }); },
      advanceKnowledgeAddData() { advanceCount += 1; },
      findChangeSet() { return null; },
      handleTreeScroll() {},
      parseTags: (value) => String(value).split(',').map((tag) => tag.trim()).filter(Boolean),
      renderWorkbench() { renderCount += 1; },
      submitKnowledgeAddData() { submitCount += 1; }
    }
  });
  const fire = (type, target) => {
    for (const listener of listeners.get(type) || []) listener({ target });
  };
  const fireEvent = (type, event) => {
    for (const listener of listeners.get(type) || []) listener(event);
  };
  const targetFor = (selector, dataset: any = {}, extra: any = {}) => ({
    dataset,
    closest(candidate) { return candidate === selector ? this : null; },
    matches(candidate) { return String(candidate).split(',').map((value) => value.trim()).includes(selector); },
    ...extra
  });

  fire('click', targetFor('[data-knowledge-add-data]'));
  assert(addData.active().open === true && renderCount === 1, 'data-add open action must render');
  assert(
    focusedSelectors[0] === '.knowledge-add-data-workspace button, .knowledge-add-data-workspace input, .knowledge-add-data-workspace textarea, .knowledge-add-data-workspace select',
    `data-add must focus a control inside the dialog:${focusedSelectors[0]}`
  );
  let focusTrapPrevented = 0;
  document.activeElement = firstDialogControl;
  fireEvent('keydown', {
    target: firstDialogControl,
    key: 'Tab',
    shiftKey: true,
    preventDefault() { focusTrapPrevented += 1; }
  });
  assert(document.activeElement === lastDialogControl && focusTrapPrevented === 1, 'Shift+Tab must wrap to the last data-add control');
  document.activeElement = lastDialogControl;
  fireEvent('keydown', {
    target: lastDialogControl,
    key: 'Tab',
    shiftKey: false,
    preventDefault() { focusTrapPrevented += 1; }
  });
  assert(document.activeElement === firstDialogControl && focusTrapPrevented === 2, 'Tab must wrap to the first data-add control');
  const pasteBeforeEscape = JSON.stringify(addData.active().paste);
  fireEvent('keydown', {
    target: firstDialogControl,
    key: 'Escape',
    shiftKey: false,
    preventDefault() { focusTrapPrevented += 1; }
  });
  assert(addData.active().open === false, 'Escape must close the data-add dialog');
  assert(JSON.stringify(addData.active().paste) === pasteBeforeEscape, 'Escape close must preserve the data-add draft');
  fire('click', targetFor('[data-knowledge-add-data]'));
  fire('click', targetFor('[data-knowledge-add-data-next]'));
  fire('click', targetFor('[data-knowledge-submit-add-data]'));
  assert(advanceCount === 1, 'Next must delegate to Task 7 advance action');
  assert(submitCount === 1, 'Submit must delegate to Task 7 submit action');
  addData.goTo('organize');
  fire('click', targetFor('[data-knowledge-add-data-back]'));
  assert(addData.active().step === 'select', 'Back must delegate to the flow state machine');
  fire('click', targetFor('[data-knowledge-close-add-data]'));
  assert(addData.active().open === false, 'data-add close action missing');
  assert(focusedSelectors.includes('[data-knowledge-add-data]'), 'data-add close must restore focus to its trigger');
  state.knowledgeAddData = null;
  addData.open('kb_zip');
  addData.markProgress();
  fire('click', targetFor('[data-knowledge-restart-add-data]'));
  assert(addData.active().step === 'progress' && addData.active().busy, 'a running operation must ignore restart requests');
  const cancelTarget = {
    dataset: { jobCancel: 'kb-job-1' },
    closest(selector) {
      if (selector === '[data-job-cancel]' || selector === '[data-knowledge-add-data-layer]') return this;
      return null;
    }
  };
  fire('click', cancelTarget);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(cancelCount === 1, 'data-add job cancellation must use the existing cancel action');
  assert(addData.active().step === 'result' && addData.active().busy === false, 'data-add cancellation must clear progress busy state');
  assert(addData.active().error === '작업을 취소했습니다.', 'data-add cancellation must render an inline result error');

}

function checkKnowledgeAddDataStartsClosed() {
  const layer = { innerHTML: 'stale' };
  const document = {
    getElementById(id) { return id === 'knowledgeAddDataLayer' ? layer : null; }
  };
  const state: any = { knowledgeAddData: null };
  const { createKnowledgeAddData } = loadRendererModule(repoRoot, 'renderer/features/knowledge/add-data.ts');
  const { createKnowledgeView } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/view.ts',
    { document }
  );
  const addData = createKnowledgeAddData({ state, esc: String, escAttr: String });
  const view = createKnowledgeView({
    state,
    addData,
    tree: { filteredRawDocs() { return []; } },
    review: {},
    imports: {}
  });
  view.renderAddDataWorkspace();
  assert(state.knowledgeAddData === null, 'workbench render must not activate a closed lazy data-add flow');
  assert(layer.innerHTML === '', 'closed data-add layer must render empty');
}

async function checkKnowledgeClickPriority() {
  const { bindKnowledgeEvents } = loadRendererModule(repoRoot, 'renderer/features/knowledge/events.ts');
  const listeners = new Map();
  const calls = [];
  let canNavigate = true;
  let finishLoading;
  const read = new Promise((resolve) => { finishLoading = resolve; });
  const state: any = {};
  const host = {
    ownerDocument: { defaultView: { addEventListener() {} } },
    addEventListener(type, listener) { listeners.set(type, listener); },
    querySelector(selector) { return selector === '.knowledge-catalog-scroll' ? { scrollTop: 42 } : null; },
    querySelectorAll() { return []; }
  };
  bindKnowledgeEvents({
    host,
    state,
    catalog: { collectionPathForDoc: () => 'wiki/team' },
    actions: {
      handleTreeScroll() {},
      confirmNavigation: () => canNavigate,
      loadCollectionTargets: async () => { calls.push('collections'); },
      captureCatalogReturnState: (snapshot) => calls.push(['capture', snapshot]),
      openReader: (path) => calls.push(['open', path]),
      clearEditorMode: () => calls.push('clearEditor'),
      renderWorkbench: () => calls.push('render'),
      openAddData: () => calls.push('addData'),
      loadDocument: (path) => { calls.push(['load', path]); return read; }
    }
  });
  const dataset = { knowledgeOrganize: 'wiki/team/a.md', knowledgeOrganizeKind: 'document', wikiCatalogOpen: 'wiki/team/a.md' };
  const click = (...selectors) => listeners.get('click')({
    target: { closest(selector) { return selectors.includes(selector) ? { dataset } : null; } },
    preventDefault: () => calls.push('preventDefault'),
    stopPropagation: () => calls.push('stopPropagation')
  });
  click('[data-knowledge-organize]', '[data-wiki-catalog-open]');
  assert(state.knowledgeOrganizer?.targetParentPath === 'wiki/team', 'organize on a catalog row must open the organizer for the row');
  assert(JSON.stringify(calls.splice(0)) === JSON.stringify(['preventDefault', 'stopPropagation', 'render', 'collections']),
    'organize on a catalog row must stop propagation and consume the click before reader navigation');
  canNavigate = false;
  click('[data-knowledge-organize]', '[data-wiki-catalog-open]');
  assert(JSON.stringify(calls.splice(0)) === JSON.stringify(['preventDefault', 'stopPropagation']),
    'a declined organizer action must still consume the click');
  click('[data-knowledge-organizer-dialog]', '[data-knowledge-add-data]');
  assert(calls.length === 0, 'clicks inside the organizer must not reach later actions');
  canNavigate = true;
  click('[data-wiki-catalog-open]', '[data-knowledge-add-data]');
  assert(JSON.stringify(calls.splice(0)) === JSON.stringify([
    ['capture', { scrollTop: 42, focusedPath: dataset.wikiCatalogOpen }], ['open', dataset.wikiCatalogOpen],
    'clearEditor', 'render', ['load', dataset.wikiCatalogOpen]
  ]), 'catalog row opening must capture scroll and run before any lower-priority action');
  finishLoading();
  await read;
  await Promise.resolve();
  assert(JSON.stringify(calls) === JSON.stringify(['render']), 'the catalog reader must render again after the document loads');
}

function checkWikiOutlineNavigationPreservesReader() {
  const { bindKnowledgeEvents } = loadRendererModule(repoRoot, 'renderer/features/knowledge/events.ts');
  const listeners = new Map();
  const headingScrolls = [];
  let drawerRemoved = false;
  let renderCount = 0;
  const heading = {
    isConnected: true,
    focused: false,
    scrollIntoView(options) { headingScrolls.push(options); },
    setAttribute() {},
    focus() { this.focused = true; }
  };
  const trigger = {
    focus() {},
    setAttribute(name, value) { this[name] = value; }
  };
  const drawer = { remove() { drawerRemoved = true; } };
  const resizeHost = {
    addEventListener() {},
    requestAnimationFrame(callback) { callback(); }
  };
  const document = {
    defaultView: resizeHost,
    documentElement: { classList: { add() {}, remove() {} } }
  };
  const host = {
    ownerDocument: document,
    addEventListener(type, listener) { listeners.set(type, listener); },
    querySelector(selector) {
      return selector === '[data-wiki-toggle-document-info]' ? trigger : null;
    },
    querySelectorAll(selector) {
      return selector.startsWith('.wiki-page-markdown-section') ? [heading] : [];
    }
  };
  const state: any = { wikiDocumentInfoDrawerOpen: true };
  const layout = {
    toggleDocumentInfo(open) {
      state.wikiDocumentInfoDrawerOpen = Boolean(open);
    }
  };
  bindKnowledgeEvents({
    host,
    state,
    layout,
    actions: {
      handleTreeScroll() {},
      renderWorkbench() {
        renderCount += 1;
        heading.isConnected = false;
      }
    }
  });
  const outlineLink = {
    dataset: { wikiScrollHeading: '0' },
    closest(selector) {
      if (selector === '[data-wiki-scroll-heading]') return this;
      if (selector === '[data-wiki-drawer-layer="document-info"]') return drawer;
      return null;
    }
  };
  listeners.get('click')({ target: outlineLink });
  assert(
    JSON.stringify(headingScrolls) === JSON.stringify([{ behavior: 'smooth', block: 'start' }]),
    `outline navigation must scroll the live heading:${JSON.stringify(headingScrolls)}`
  );
  assert(renderCount === 0 && heading.isConnected, 'outline navigation must not rebuild or detach the reader');
  assert(!drawerRemoved, 'outline navigation must keep the persistent context rail mounted');
  assert(state.wikiDocumentInfoDrawerOpen === true, 'outline navigation must preserve context state');
  assert(heading.focused === true, 'outline navigation must move focus to the target heading');
}

async function checkWikiEditorCreation() {
  const elements = { wikiDetailTitle: { value: '새 Wiki' }, wikiDetailPath: { value: '' }, wikiDetailBody: { value: '작성 본문' } };
  const state: any = { wikiEditorMode: 'create', knowledgeNavKey: 'collection', knowledgeActiveCollectionPath: 'wiki/team', wikiDocs: [], wikiDocDetails: {} };
  const { createKnowledgeEditor } = loadRendererModule(repoRoot, 'renderer/features/knowledge/editor.ts', {
    document: { getElementById: (id) => elements[id] }
  });
  const editor = createKnowledgeEditor({ state, parseTags: () => [], slugifyClient: () => 'new-wiki' });
  assert(editor.detailFormPayload().path === 'wiki/team/new-wiki.md', 'new Wiki must save into the active collection without opening document information');
  state.knowledgeNavKey = 'all';
  assert(editor.detailFormPayload().path === 'wiki/new-wiki.md', 'new Wiki outside a collection must use the Wiki root');
  elements.wikiDetailPath.value = 'wiki/custom/name.md';
  assert(editor.detailFormPayload().path === 'wiki/custom/name.md', 'an explicit document path must override title generation');
  const saved = { ...editor.detailFormPayload(), path: 'wiki/custom/name.md', layer: 'wiki', body_markdown: '작성 본문' };
  const { createKnowledgeController } = loadRendererModule(repoRoot, 'renderer/features/knowledge/controller.ts');
  let renderedSelection = '';
  let rememberedSelection = '';
  const controller = createKnowledgeController({
    state,
    docDetailCache: () => state.wikiDocDetails,
    tree: { docs: () => state.wikiDocs },
    editor,
    view: {
      showNotice() {}, renderSummary() {},
      renderWorkbench() { renderedSelection = state.wikiDocs.find((doc) => doc.path === state.wikiSelectedPath)?.path || ''; }
    },
    library: { rememberSelection(path) { rememberedSelection = path; } },
    review: {}, imports: {}, addData: {}, jobService: {},
    getAppApi: () => ({ wikiCreateDoc: async () => saved }),
    withUiBusy: (callback) => callback(),
    callbacks: { setInfo() {}, renderWorkspaceSidebar() {} }
  });
  const result = await controller.createDocument();
  assert(result?.path === saved.path && renderedSelection === saved.path && rememberedSelection === saved.path, 'saving a new Wiki must open that document without falling back to the previous reader');
  assert(state.wikiDocDetails[saved.path] === saved, 'new Wiki must enter the detail cache before refresh renders');
  state.wikiEditorMode = 'edit';
  elements.wikiDetailPath.value = '';
  assert(editor.detailFormPayload().path === '', 'title generation must not move existing documents');
}

function checkWikiEditorResizeKeepsInputs() {
  const { bindKnowledgeEvents } = loadRendererModule(repoRoot, 'renderer/features/knowledge/events.ts');
  const windowListeners = new Map();
  const stage = { dataset: { mobilePane: 'split' } };
  let stackMode = true;
  let renderCount = 0;
  let layoutCount = 0;
  const state: any = {
    view: 'knowledge', wikiEditorMode: 'edit', knowledgeMobilePane: 'list',
    wikiEditorPropertiesOpen: true, wikiEditorDraftPayload: { bodyMarkdown: '저장 전 한글 본문' }
  };
  const draft = state.wikiEditorDraftPayload;
  const document = {
    defaultView: { addEventListener(type, listener) { windowListeners.set(type, listener); } },
    documentElement: { classList: { remove() {} } }
  };
  bindKnowledgeEvents({
    host: {
      ownerDocument: document,
      addEventListener() {},
      querySelector(selector) {
        return selector === '.wiki-focused-editor' ? {} : selector === '.knowledge-stage-body' ? stage : null;
      }
    },
    state,
    actions: {
      handleTreeScroll() {},
      isStackMode() { return stackMode; },
      setMobilePane(pane) { state.knowledgeMobilePane = pane; },
      syncLayout() { layoutCount += 1; },
      renderWorkbench() { renderCount += 1; }
    }
  });
  windowListeners.get('resize')();
  assert(stage.dataset.mobilePane === 'detail', 'shrinking the editor must keep the document visible, not switch to the list');
  stackMode = false;
  windowListeners.get('resize')();
  assert(stage.dataset.mobilePane === 'split', 'growing the editor must restore desktop navigation layout');
  assert(renderCount === 0 && layoutCount === 2, 'window resizing must reflow the existing inputs without destroying selection or undo history');
  assert(state.wikiEditorDraftPayload === draft && state.wikiEditorPropertiesOpen, 'resizing must preserve the live draft and document information state');
}

function checkWikiReaderHeaderCommands() {
  const renderedMarkdown = [];
  const markdownHost = {
    dataset: { wikiMarkdownDoc: 'wiki/security/reader.md' },
    innerHTML: ''
  };
  const detail = {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll(selector) {
      return selector === '[data-wiki-markdown-doc]' ? [markdownHost] : [];
    }
  };
  const sidebar = { innerHTML: '' };
  const utility = { innerHTML: '' };
  const document = {
    getElementById(id) {
      if (id === 'knowledgeDetail') return detail;
      if (id === 'knowledgeSidebar') return sidebar;
      if (id === 'knowledgeUtilityRail') return utility;
      return null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const doc = {
    layer: 'wiki',
    path: 'wiki/security/reader.md',
    title: 'Reader',
    summary: 'Summary',
    tags: ['reader'],
    body_markdown: '# Reader\n\nReader body.\n\n# Retained section',
    freshness_status: 'needs_refresh',
    revision: 3
  };
  const { createKnowledgeView } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/view.ts',
    {
      document,
      window: {
        ChatMarkdownViewer: {
          renderMarkdown(_host, options) {
            renderedMarkdown.push(options.content);
          }
        }
      },
      requestAnimationFrame(callback) { callback(); }
    }
  );
  const tree = {
    activeFolderDraft() { return null; },
    activeFolderMoveDraft() { return null; },
    canDeleteDoc() { return false; },
    canEditDoc() { return true; },
    captureListScroll() { return null; },
    docByPath(pathValue) { return pathValue === doc.path ? doc : null; },
    docs() { return [doc]; },
    filterModeActive() { return false; },
    filteredPages() { return [doc]; },
    isGeneratedPath() { return false; },
    pageCategory() { return 'general'; },
    renderBulkMoveBar() { return ''; },
    renderFolderDraftPanel() { return ''; },
    renderFolderMovePanel() { return ''; },
    renderMoveControl() { return ''; },
    renderNavigatorFilters() { return ''; },
    renderSelectionModeToggle() { return ''; },
    renderStructureList() { return ''; },
    restoreListScroll() {},
    selectionModeEnabled() { return false; },
    sortOrder() { return 0; }
  };
  const editor = {
    captureEditorBaseline() {},
    currentMobilePane() { return 'detail'; },
    docFreshnessStatus() { return 'needs_refresh'; },
    docManagementMode() { return 'human_curated'; },
    docSourceLinks() {
      return [{ raw_path: 'raw/reader.md', raw_revision: 1, current_raw_revision: 2 }];
    },
    editorSessionKey() { return 'view'; },
    renderFreshnessBadge() { return '<span data-reader-freshness>fresh</span>'; },
    renderManagementBadge() { return '<span data-reader-management>managed</span>'; },
    renderMobileBackButton() { return ''; }
  };
  const view = createKnowledgeView({
    state: {
      knowledgeTab: 'wiki',
      knowledgeSurface: 'reader',
      knowledgeNavKey: 'all',
      knowledgeReaderContextTab: 'sources',
      wikiSelectedPath: doc.path,
      wikiEditorMode: 'view',
      wikiEditingPath: '',
      wikiDocumentInfoDrawerOpen: false,
      wikiDocSearch: '',
      wikiDocSearchDraft: '',
      wikiSearchActiveIndex: -1,
      wikiChangeSets: [],
      wikiAiDrafts: {}
    },
    esc: (value) => String(value ?? ''),
    escAttr: (value) => String(value ?? ''),
    formatNumber: (value) => String(value ?? 0),
    safeDateLabel: () => '',
    buildMarkdownCitationMap: () => ({}),
    setNotice() {},
    tabDefs: [{ id: 'wiki', label: 'Wiki' }],
    tabs: new Set(['wiki']),
    freshnessMeta: {},
    managementMeta: {},
    tree,
    editor,
    review: { renderChangeSetReview() { return ''; } },
    imports: {},
    catalog: { askBlock() { return ''; }, collectionLabel() { return ''; } },
    library: { preferredDocument() { return doc; }, isFavorite() { return false; }, rememberReaderScroll() {}, readerScrollFor() { return 0; } },
    callbacks: { ensureFilterDocs() {}, lintFindings() { return []; }, pathLeaf(value) { return String(value || '').split('/').pop() || ''; } }
  });
  view.renderWorkbench();
  const html = detail.innerHTML;
  const header = html.slice(html.indexOf('<header class="wiki-page-header">'), html.indexOf('</header>') + 9);
  assert(html.includes('wiki-reader-breadcrumb'), 'reader breadcrumb missing');
  assert(!header.includes('data-reader-freshness') && !header.includes('data-reader-management'), 'reader must not expose legacy Source management badges');
  assert(header.includes('data-wiki-direct-edit') && header.includes('data-wiki-toggle-favorite'), 'reader primary commands must remain in the reader header');
  const readerActionGroupIndex = header.indexOf('wiki-page-header-badges');
  const readerEditIndex = header.indexOf('data-wiki-direct-edit');
  const readerFavoriteIndex = header.indexOf('data-wiki-toggle-favorite');
  assert(readerEditIndex > readerActionGroupIndex, 'reader edit action must stay in the right header action group');
  assert(readerFavoriteIndex > readerActionGroupIndex, 'reader favorite action must stay in the right header action group');
  assert(header.includes('wiki-reader-more-actions') && header.includes('data-wiki-ai-edit'), 'reader management commands must remain keyboard-accessible inside the header action group');
  assert(!html.includes('wiki-page-command-strip'), 'reader must not render a standalone management strip');
  assert(html.includes('기본 검색에서 제외') && !html.includes('wiki-source-change-banner'), 'legacy excluded documents must explain how to restore search eligibility without Source management');
  const matchingSource = doc.body_markdown;
  assert(renderedMarkdown.length === 1, `reader Markdown render count changed:${renderedMarkdown.length}`);
  assert(!renderedMarkdown[0].startsWith('# Reader'), `matching reader title H1 must be omitted from presentation:${renderedMarkdown[0]}`);
  assert(renderedMarkdown[0].includes('# Retained section'), 'later reader headings must remain in presentation Markdown');
  assert(doc.body_markdown === matchingSource, 'reader presentation must not mutate stored Markdown');

  doc.body_markdown = '# Context\n\nReader body.';
  const nonmatchingSource = doc.body_markdown;
  view.renderMarkdownHosts(detail);
  assert(renderedMarkdown.at(-1) === nonmatchingSource, 'a nonmatching first H1 must remain in presentation Markdown');
  assert(doc.body_markdown === nonmatchingSource, 'nonmatching reader presentation must not mutate stored Markdown');
}

function checkKnowledgeControllerComposition(sources) {
  for (const dependencyOwner of ['knowledgeDocDetailCache', 'knowledgePathLeaf', 'knowledgeLintFindings']) {
    const declaration = rendererDeclaration(sources, dependencyOwner);
    assert(
      declaration.relativePath === 'renderer/features/knowledge/index.ts',
      `Knowledge controller dependency owner mismatch:${dependencyOwner}:${declaration.relativePath}`
    );
  }
  const slugifyDeclaration = rendererDeclaration(sources, 'slugifyClient');
  assert(
    slugifyDeclaration.relativePath === 'renderer/shared/format.ts',
    `shared Chat/Knowledge slugifier owner mismatch:${slugifyDeclaration.relativePath}`
  );
  const jobToneDeclaration = rendererDeclaration(sources, 'jobTone');
  assert(
    jobToneDeclaration.relativePath === 'renderer/shared/jobs.ts',
    `shared Admin/Knowledge job tone owner mismatch:${jobToneDeclaration.relativePath}`
  );
  for (const viewHelper of ['firstWikiDocForTab', 'selectedWikiDocForTab']) {
    const declaration = rendererDeclaration(sources, viewHelper);
    assert(
      declaration.relativePath === 'renderer/features/knowledge/view.ts',
      `Knowledge view helper owner mismatch:${viewHelper}:${declaration.relativePath}`
    );
  }
  const indexSource = rendererSourceText(sources, 'renderer/features/knowledge/index.ts');
  const tabDefinitions = rendererDeclarationSource(sources, 'KNOWLEDGE_TAB_DEFS');
  assert(
    tabDefinitions.includes("{ id: 'wiki', label: 'Wiki' }")
      && !tabDefinitions.includes("id: 'raw'"),
    'Knowledge must offer Wiki management without a Source tab'
  );
  const freshnessMeta = rendererDeclarationSource(sources, 'KNOWLEDGE_FRESHNESS_META');
  assert(
    freshnessMeta.includes("current: { label: '최신', tone: 'good' }")
      && freshnessMeta.includes("needs_refresh: { label: '갱신 필요', tone: 'warning' }"),
    'Knowledge freshness policy changed during ownership transfer'
  );
  const managementMeta = rendererDeclarationSource(sources, 'KNOWLEDGE_MANAGEMENT_META');
  assert(
    managementMeta.includes("llm_managed: { label: 'LLM 관리', tone: 'accent' }")
      && managementMeta.includes("source: { label: 'Source', tone: 'neutral' }"),
    'Knowledge management policy changed during ownership transfer'
  );
  const pathLeafSource = rendererFunctionSource(sources, 'knowledgePathLeaf');
  assert(
    pathLeafSource.includes(".trim().replace(/\\\\/g, '/').split(/[?#]/)[0]")
      && pathLeafSource.includes('return decodeURIComponent(leaf);'),
    'Knowledge path-leaf behavior changed during ownership transfer'
  );
  const lintFindingsSource = rendererFunctionSource(sources, 'knowledgeLintFindings');
  assert(
    lintFindingsSource.includes('Array.isArray(result?.findings)')
      && lintFindingsSource.includes('Array.isArray(result?.issues)'),
    'Knowledge lint normalization changed during ownership transfer'
  );
  assert(
    indexSource.includes('const docDetailCache = dependencies.docDetailCache || (() => knowledgeDocDetailCache(state));'),
    'Knowledge cache accessor must be created once per facade'
  );
  const treeCallStart = indexSource.indexOf('const tree = createKnowledgeTree({');
  const treeCallEnd = indexSource.indexOf('\n  });', treeCallStart);
  assert(treeCallStart >= 0 && treeCallEnd > treeCallStart, 'Knowledge tree construction missing');
  const treeCall = indexSource.slice(treeCallStart, treeCallEnd);
  assert(treeCall.includes('docDetailCache,'), 'Knowledge tree must share the feature cache accessor');
  const controllerCallStart = indexSource.indexOf('controller = createKnowledgeController({');
  const controllerCallEnd = indexSource.indexOf('\n  });', controllerCallStart);
  assert(controllerCallStart >= 0 && controllerCallEnd > controllerCallStart, 'Knowledge controller construction missing');
  const controllerCall = indexSource.slice(controllerCallStart, controllerCallEnd);
  assert(controllerCall.includes('docDetailCache,'), 'Knowledge controller must receive the feature-owned cache accessor');
  assert(controllerCall.includes('slugifyClient: dependencies.slugifyClient'), 'Knowledge controller must receive the facade slugifier');
  assert(controllerCall.includes('lintFindings,'), 'Knowledge controller must receive the feature-owned lint mapper');

  const appSource = rendererSourceText(sources, 'renderer/app.ts');
  const featureCallStart = appSource.indexOf('knowledgeFeature = createKnowledgeFeature({');
  const featureCallEnd = appSource.indexOf('\n});', featureCallStart);
  assert(featureCallStart >= 0 && featureCallEnd > featureCallStart, 'Knowledge facade construction missing');
  const featureCall = appSource.slice(featureCallStart, featureCallEnd);
  assert(featureCall.includes('slugifyClient,'), 'Knowledge facade must receive the app slugifier');
  for (const removedAppDependency of [
    'docDetailCache:', 'pathLeaf:', 'lintFindings:', 'freshnessMeta:',
    'managementMeta:', 'tabDefs:', 'tabs:'
  ]) {
    assert(
      !featureCall.includes(removedAppDependency),
      `Knowledge facade retains app-owned implementation dependency:${removedAppDependency}`
    );
  }
}

function assertFactoryMembers(relativePath, factoryName, expectedMembers, dependencyFactory = null) {
  const sources = readRendererSources(repoRoot);
  if (!sources.has(relativePath)) {
    assertExactKeys({}, expectedMembers, `${factoryName} API changed`);
  }
  const guard = constructionGuard();
  const moduleExports = loadRendererModule(repoRoot, relativePath, guard.globals);
  const factory = moduleExports[factoryName];
  assert(typeof factory === 'function', `renderer factory missing:${factoryName}:${relativePath}`);
  const dependencies = dependencyFactory
    ? dependencyFactory(guard)
    : { state: {}, callbacks: {} };
  const api = factory(dependencies);
  guard.assertSilent(factoryName);
  assertExactKeys(api, expectedMembers, `${factoryName} API changed`);
}

function checkKnowledgeFeature() {
  const guard = constructionGuard();
  const { createKnowledgeFeature } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/index.ts',
    guard.globals
  );
  const feature = createKnowledgeFeature({
    state: {},
    esc: guard.boundary('dependencies.esc'),
    escAttr: guard.boundary('dependencies.escAttr'),
    formatNumber: guard.boundary('dependencies.formatNumber'),
    safeDateLabel: guard.boundary('dependencies.safeDateLabel'),
    buildMarkdownCitationMap: guard.boundary('dependencies.buildMarkdownCitationMap'),
    parseTags: guard.boundary('dependencies.parseTags'),
    parseDelimitedValues: guard.boundary('dependencies.parseDelimitedValues'),
    serializeDelimitedValues: guard.boundary('dependencies.serializeDelimitedValues'),
    setNotice: guard.boundary('dependencies.setNotice'),
    slugifyClient: guard.boundary('dependencies.slugifyClient'),
    pathLeaf: guard.boundary('dependencies.pathLeaf'),
    docDetailCache: guard.boundary('dependencies.docDetailCache'),
    lintFindings: guard.boundary('dependencies.lintFindings'),
    restoreScrollablePosition: guard.boundary('dependencies.restoreScrollablePosition'),
    jobTone: guard.boundary('dependencies.jobTone'),
    getAppApi: guard.boundary('dependencies.getAppApi'),
    withUiBusy: guard.boundary('dependencies.withUiBusy'),
    setInfo: guard.boundary('dependencies.setInfo'),
    setView: guard.boundary('dependencies.setView'),
    jobService: guardedMethodPort(guard, 'dependencies.jobService', [
      'refreshJobs', 'cancelSelectedJob', 'latestVectorRebuildJob',
      'latestVectorDrainJob', 'activeVectorRebuildJob', 'activeVectorDrainJob'
    ]),
    renderSidebarSummary: guard.boundary('dependencies.renderSidebarSummary'),
    renderWorkspaceSidebar: guard.boundary('dependencies.renderWorkspaceSidebar'),
    renderWorkspaceConversation: guard.boundary('dependencies.renderWorkspaceConversation'),
    renderVectorStatus: guard.boundary('dependencies.renderVectorStatus'),
    refreshAdminStatus: guard.boundary('dependencies.refreshAdminStatus')
  });
  guard.assertSilent('Knowledge feature');
  assertExactKeys(feature, facadeMembers, 'Knowledge feature API changed');
}

function checkKnowledgeCatalogOrganization() {
  const { createKnowledgeCatalog } = loadRendererModule(repoRoot, 'renderer/features/knowledge/catalog.ts');
  const docs = [
    { layer: 'wiki', path: 'wiki/alpha/late.md', category: 'architecture', sort_order: 20 },
    { layer: 'wiki', path: 'wiki/alpha/early.md', category: 'operations', sort_order: 10 },
    { layer: 'wiki', path: 'wiki/alpha/child/nested.md', category: 'concept', sort_order: 0 },
    { layer: 'wiki', path: 'wiki/zeta/other.md', category: 'concept', sort_order: 0 }
  ];
  const folders = [
    { layer: 'wiki', path: 'wiki/alpha', sort_order: 20 },
    { layer: 'wiki', path: 'wiki/zeta', sort_order: 10 },
    { layer: 'wiki', path: 'wiki/alpha/empty', sort_order: 0 }
  ];
  const state: any = { knowledgeNavKey: 'all', wikiSortMode: 'sidebar', knowledgeCollapsedCollections: ['wiki/alpha'] };
  const catalog = createKnowledgeCatalog({ state, esc: String, escAttr: String, formatNumber: String,
    tree: { docs: () => docs, folders: () => folders, docByPath: (path) => docs.find((row) => row.path === path) }
  });
  const entries = catalog.collections();
  assert(entries[0].path === 'wiki' && entries[0].count === 0, 'the default collection must remain available when empty');
  assert(entries[1].path === 'wiki/zeta', 'stored collection order must drive navigation after the default collection');
  assert(entries.some((row) => row.path === 'wiki/alpha/empty' && row.count === 0), 'empty collections must remain available');
  assert(catalog.rows(docs).map((row) => row.path).join('|') === 'wiki/zeta/other.md|wiki/alpha/early.md|wiki/alpha/late.md|wiki/alpha/child/nested.md', 'catalog must sort by collection and stored position across categories');
  assert(catalog.documentSiblings('wiki/alpha/late.md').length === 2, 'document reorder must exclude descendants and other collections');
  assert(!catalog.navigation().includes('data-knowledge-collection-row="wiki/alpha/child"'), 'collapsed collections must hide their descendants');
  state.knowledgeOrganizer = { kind: 'collection', path: 'wiki/alpha', targetParentPath: 'wiki' };
  assert(catalog.organizer().includes('data-knowledge-organizer-delete'), 'collection management must expose deletion');
  assert(!catalog.organizer().includes('<option value="wiki/alpha/child"'), 'collection movement must exclude descendants');
  state.knowledgeOrganizer = { kind: 'document', path: 'wiki/alpha/late.md', targetParentPath: 'wiki/alpha' };
  assert(!catalog.organizer().includes('data-knowledge-organizer-delete'), 'document movement must not offer collection deletion');
  assert(catalog.organizer().includes('<option value="wiki/alpha/empty"'), 'document movement must offer empty collections');
  assert((catalog.organizer().match(/<option value="wiki"/g) || []).length === 1, 'document movement must offer the default collection exactly once');
  docs.push({ layer: 'wiki', path: 'wiki/root.md', category: 'concept', sort_order: 0 });
  state.knowledgeNavKey = 'collection';
  state.knowledgeActiveCollectionPath = 'wiki';
  assert(catalog.collections()[0].count === 1, 'default collection count must exclude other collections');
  assert(catalog.rows(docs).map((doc) => doc.path).join('|') === 'wiki/root.md', 'default collection must show only direct Wiki documents');
  assert(catalog.collectionLabel('wiki') === '기본 컬렉션', 'root Wiki documents must have a collection label');
  assert(catalog.navigation().includes('data-knowledge-collection-row="wiki"'), 'existing root documents must be reachable from collection navigation');
  state.knowledgeOrganizer = { kind: 'collection', path: 'wiki', targetParentPath: 'wiki' };
  const defaultOrganizer = catalog.organizer();
  assert(defaultOrganizer.includes('문서 전체 삭제') && defaultOrganizer.includes('문서 전체 이동'), 'default collection must expose document management');
  assert(!defaultOrganizer.includes('data-knowledge-organizer-reorder'), 'the built-in collection must not be reordered as a folder');
  assert(defaultOrganizer.includes('<option value="wiki/alpha/child"'), 'default documents must be movable into any nested collection');
  assert(catalog.organizerRows({ kind: 'collection', path: 'wiki/alpha' }).every((row) => row.path !== 'wiki'), 'folder ordering must exclude the built-in collection');
}

async function checkDefaultCollectionManagement() {
  const { createKnowledgeCatalog } = loadRendererModule(repoRoot, 'renderer/features/knowledge/catalog.ts');
  let confirmed = true;
  const confirmations = [];
  const { createKnowledgeController } = loadRendererModule(repoRoot, 'renderer/features/knowledge/controller.ts', {
    window: { confirm(text) { confirmations.push(text); return confirmed; } }
  });
  async function exercise(mode, failSecondBatch = false) {
    const roots = Array.from({ length: 501 }, (_, index) => ({ layer: 'wiki', path: `wiki/root-${index}.md` }));
    const protectedDocs = [{ layer: 'wiki', path: 'wiki/other/keep.md' }, { layer: 'raw', path: 'raw/keep.md' }, { layer: 'system', path: 'index.md' }];
    const stored = new Map([...roots, ...protectedDocs].map((doc) => [doc.path, doc]));
    const state: any = { wikiDocs: roots.slice(0, 1), knowledgeOrganizer: { kind: 'collection', path: 'wiki', targetParentPath: 'wiki/target' } };
    const requests = [];
    const rewrites = [];
    const removed = [];
    const notices = [];
    let batchCount = 0;
    const api = {
      async wikiListTreeChildren(input) {
        assert(input.parentPath === 'wiki' && input.includeBody === false, 'default management must read root document metadata');
        const rows = [...stored.values()].filter((doc) => !doc.path.startsWith('wiki/target/'));
        return { docs: rows.slice(input.pageOffset, input.pageOffset + 500), next_page_offset: input.pageOffset + 500,
          has_more_docs: rows.length > input.pageOffset + 500 };
      },
      async wikiBulkDeleteDocs({ paths }) {
        requests.push(paths);
        if (++batchCount === 2 && failSecondBatch) throw new Error('test_batch_failure');
        paths.forEach((path) => stored.delete(path));
        return { deleted: paths.map((path) => ({ path })) };
      },
      async wikiBulkMoveDocs({ paths, targetFolder }) {
        requests.push(paths);
        if (++batchCount === 2 && failSecondBatch) throw new Error('test_batch_failure');
        return { moved: paths.map((path) => {
          const doc = { ...stored.get(path), path: `${targetFolder}/${path.split('/').pop()}` };
          stored.delete(path);
          stored.set(doc.path, doc);
          return doc;
        }) };
      }
    };
    const controller = createKnowledgeController({
      state, tree: { canDeleteDoc: (doc) => doc.layer === 'wiki', removeDocPathFromState() {}, rewriteClientPathState() {} },
      catalog: createKnowledgeCatalog({ state }), editor: { clearEditorMode() {} },
      review: {}, imports: {}, addData: {}, jobService: {},
      library: { rewritePath: (oldPath, newPath) => rewrites.push([oldPath, newPath]), removePaths: (paths) => removed.push(...paths) },
      view: { renderWorkbench() {}, renderSummary() {}, showNotice: (text) => notices.push(text) },
      callbacks: { formatNumber: String, setInfo() {}, renderWorkspaceSidebar() {} },
      withUiBusy: (callback) => callback(), getAppApi: () => api
    });
    const result = mode === 'delete' ? await controller.deleteFolder('wiki', 'wiki') : await controller.moveOrganizer();
    assert(protectedDocs.every((doc) => stored.has(doc.path)), 'default management must preserve other collections, Source and system pages');
    assert(requests.every((paths) => paths.length <= 500 && paths.every((path) => /^wiki\/root-\d+\.md$/.test(path))), 'management must batch only direct Wiki documents');
    if (!confirmed && mode === 'delete') {
      assert(result === null && requests.length === 0 && stored.size === 504, 'canceling default deletion must preserve every document');
    } else if (failSecondBatch) {
      assert(result === null && notices.some((text) => text.includes('500개 문서 처리 후 중단')), 'partial failure must report completed work without claiming success');
      assert(stored.has('wiki/root-500.md'), 'a failed batch must leave the remaining document available');
    } else {
      assert(result?.count === 501 && requests.length === 2, 'management must include unloaded documents beyond the 500-item API limit');
      assert(mode === 'move' ? rewrites.length === 501 : removed.length === 501, 'management must update saved client paths for every affected document');
    }
  }
  await exercise('move');
  await exercise('delete');
  await exercise('move', true);
  await exercise('delete', true);
  confirmed = false;
  await exercise('delete');
  assert(confirmations.every((text) => text.includes('501')), 'delete confirmation must use the complete document count');
}

async function checkKnowledgeLazyCollections() {
  const { createKnowledgeTree } = loadRendererModule(repoRoot, 'renderer/features/knowledge/tree.ts', {
    document: { querySelector() { return null; } }
  });
  const { createKnowledgeController } = loadRendererModule(repoRoot, 'renderer/features/knowledge/controller.ts');
  const state: any = { knowledgeTab: 'wiki', knowledgeSurface: 'catalog', knowledgeNavKey: 'all',
    wikiCategoryFilter: 'all', wikiSourceFilter: 'all', wikiSortMode: 'sidebar',
    wikiTreeCollapsedPaths: { 'wiki/closed': true, 'wiki/closed/deeper': false } };
  const details = {};
  const calls = [];
  const docs = Array.from({ length: 301 }, (_, index) => ({ layer: 'wiki', path: `wiki/closed/page-${index}.md`, title: `Page ${index}` }));
  const api = {
    async wikiInit() {}, async wikiStats() { return {}; },
    async wikiListTreeChildren(input) {
      calls.push({ kind: 'tree', ...input });
      return { docs: [], folders: input.parentPath === 'wiki' ? [{ layer: 'wiki', path: 'wiki/closed', child_doc_count: 301 }] : [],
        direct_doc_count: 0, descendant_doc_count: 301, has_more_docs: false };
    },
    async wikiListDocs(input) {
      calls.push({ kind: 'docs', ...input });
      return docs.slice(input.offset, input.offset + input.limit);
    },
    async wikiListFolders() { throw new Error('initial catalog must not enumerate all collection folders'); }
  };
  const tree = createKnowledgeTree({ state, docDetailCache: () => details });
  const controller = createKnowledgeController({ state, tree, docDetailCache: () => details,
    editor: {}, review: {}, imports: {}, addData: {}, jobService: {}, library: {},
    view: { renderWorkbench() {}, showNotice(message) { throw new Error(message); } },
    callbacks: { renderVectorStatus() {} }, getAppApi: () => api });
  await controller.refresh();
  assert(calls.filter((call) => call.kind === 'tree').every((call) => ['wiki', 'raw'].includes(call.parentPath)),
    'initial refresh must not fetch unopened collections or descendants hidden beneath a collapsed parent');
  assert(calls.filter((call) => call.kind === 'docs').length === 1 && tree.filterCache('wiki').docs.length === 300,
    'initial catalog must fetch only its first metadata page');
  const allKey = tree.filterCacheKey('wiki');
  state.knowledgeNavKey = 'collection';
  state.knowledgeActiveCollectionPath = 'wiki/closed';
  controller.ensureFilterDocs('wiki');
  await new Promise((resolve) => setImmediate(resolve));
  assert(tree.filterCacheKey('wiki') !== allKey && calls.at(-1).parentPath === 'wiki/closed',
    'collection selection must query its own scope instead of filtering a global page');
  await controller.loadTreeChildren('wiki', 'wiki/closed');
  assert(calls.at(-1).kind === 'tree' && calls.at(-1).parentPath === 'wiki/closed',
    'expansion must request precisely the selected collection');
  assert(!calls.some((call) => call.parentPath === 'wiki/closed/deeper'), 'expansion must not recurse into descendants');
  // The server matched this query in the body and returned only the catalog metadata.
  state.wikiDocSearch = '시설관리';
  controller.ensureFilterDocs('wiki');
  await new Promise((resolve) => setImmediate(resolve));
  assert(calls.at(-1).query === '시설관리' && calls.at(-1).includeBody === false && calls.at(-1).parentPath === 'wiki/closed',
    'collection search must ask the backend for scoped metadata');
  assert(tree.filteredPages().length === 300 && tree.filterCache('wiki').hasMore,
    'catalog must show metadata for body-only results on the first backend page');
  await controller.loadMoreFilterDocs('wiki');
  assert(calls.at(-1).offset === 300 && tree.filteredPages().length === 301,
    'catalog must append body-only results from the next backend page');
  state.knowledgeActiveCollectionPath = 'wiki/another';
  assert(!tree.filterCache('wiki'), 'a second collection must not reuse another collection cache');
}

async function checkVectorQueueLiveStats() {
  const { createKnowledgeController } = loadRendererModule(repoRoot, 'renderer/features/knowledge/controller.ts');
  const state: any = { view: 'admin', adminSection: 'operations', wikiStats: { searchPending: 5 },
    wikiDocs: [{ path: 'wiki/unsaved.md' }], wikiEditorMode: 'edit' };
  const draftDocs = state.wikiDocs;
  let calls = 0;
  const activeDrain = { job_id: 'live-drain', status: 'running' };
  const controller = createKnowledgeController({ state, tree: {}, editor: {}, review: {}, imports: {}, addData: {},
    view: {}, callbacks: {}, getAppApi: () => ({ async wikiStats() { calls += 1; return { searchPending: 5 - calls }; } }),
    jobService: { activeVectorDrainJob: () => activeDrain, latestVectorDrainJob: () => activeDrain,
      activeVectorRebuildJob: () => null, latestVectorRebuildJob: () => null } });
  await controller.synchronizeJobs();
  assert(state.wikiStats.searchPending === 4, 'Admin must refresh durable queue stats while a drain is running');
  await controller.synchronizeJobs();
  assert(state.wikiStats.searchPending === 3, 'subsequent job updates must keep queue stats current');
  assert(state.wikiDocs === draftDocs && state.wikiEditorMode === 'edit', 'live queue refresh must preserve document editing state');
  state.view = 'knowledge';
  await controller.synchronizeJobs();
  assert(calls === 2, 'background job updates must not poll Admin stats outside the operations screen');
}

async function checkKnowledgeIndexHeader() {
  const header = { innerHTML: '' };
  const count = { textContent: '' };
  const timers = new Map();
  let timerId = 0;
  const headerNodes = { knowledgeHeaderMeta: header, knowledgeCatalogTotalCount: count };
  const page = { hidden: false, getElementById: (id) => headerNodes[id] || null };
  const { createKnowledgeFeature } = loadRendererModule(repoRoot, 'renderer/features/knowledge/index.ts', {
    document: page,
    setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; },
    clearTimeout: (id) => timers.delete(id)
  });
  const active = { activeGeneration: 4, buildingGeneration: 0, requiresFullRebuild: false };
  const search = { ok: true, ready: true, generation: 4, reason: '', manifest: { vectors_table: 'vectors' },
    tables: { chunks: 7, vectors: 5, heads: 5 } };
  const ready = { byLayer: [{ layer: 'wiki', count: 2 }, { layer: 'schema', count: 1 },
    { layer: 'system', count: 2 }],
    searchWikiSearchable: 2, searchWikiVectorSynced: 2, searchWikiVectorQueued: 0,
    searchSearchable: 5, searchPending: 0, searchFailed: 0, searchLexicalPending: 0, searchVectorPending: 0,
    searchVectorSynced: 2, searchVectorSkipped: 3, searchState: active, wikiSearchStatus: search };
  const queued = { ...ready, searchPending: 2, searchLexicalPending: 2, searchSearchable: 0, searchWikiSearchable: 0 };
  const state: any = { view: 'knowledge', wikiStats: null, wikiDocs: [{ layer: 'wiki', updated_at: '2099-05-06' }],
    configSnapshot: { applied: { wiki: { semanticSearchEnabled: true } }, saved: { wiki: { semanticSearchEnabled: false } } } };
  let reads = 0;
  let catalogs = 0;
  let next: any = ready;
  const feature = createKnowledgeFeature({
    state, esc: String, escAttr: String, formatNumber: String, safeDateLabel: String, jobService: {},
    getAppApi: () => ({
      async wikiStats() { reads += 1; return next; },
      async wikiInit() { catalogs += 1; }
    }),
    renderSidebarSummary() {}
  });
  function expectStatus(stats, message) {
    state.wikiStats = stats;
    feature.renderSummary();
    assert(header.innerHTML.includes(`>${message}</span>`) && !header.innerHTML.includes('2099-05-06'),
      `Knowledge header expected "${message}" from index diagnostics, got ${header.innerHTML}`);
  }
  expectStatus(null, '색인 상태 미확인');
  expectStatus({ ...ready, byLayer: [{ layer: 'schema', count: 1 }] }, '색인할 Wiki 없음');
  expectStatus(queued, '색인 대기 2건');
  expectStatus({ ...queued, searchSearchable: 3 }, '색인 대기 2건');
  expectStatus({ ...queued, byLayer: [...ready.byLayer, { layer: 'raw', count: 100 }], searchPending: 1,
    searchLexicalPending: 1, searchSearchable: 4, searchWikiSearchable: 1 }, '일부 검색 가능 · 색인 대기 1건');
  expectStatus({ ...ready, searchPending: 1, searchVectorPending: 1, searchWikiVectorQueued: 1 }, '키워드 검색 가능 · 벡터 대기 1건');
  expectStatus({ ...ready, searchPending: 3, searchVectorPending: 4, searchWikiVectorQueued: 1 }, '일부 검색 가능 · 색인 대기 3건 (벡터 1건)');
  expectStatus({ ...ready, searchPending: 1, searchFailed: 1 }, '일부 검색 가능 · 색인 실패 1건');
  expectStatus({ ...ready, searchSearchable: 0, searchWikiSearchable: 0, searchFailed: 2 }, '색인 실패 2건');
  expectStatus({ ...ready, searchState: { ...active, requiresFullRebuild: true } }, '색인 재구축 필요');
  expectStatus({ ...ready, searchState: { ...active, buildingGeneration: 5, requiresFullRebuild: true },
    searchProjectionHost: { active: true } }, '색인 재구축 중');
  expectStatus({ ...queued, searchState: { ...active, activeGeneration: 0, requiresFullRebuild: true },
    wikiSearchStatus: { ready: false, generation: 0, reason: 'wiki_search_index_not_ready' } }, '색인 대기 2건');
  expectStatus({ ...ready, wikiSearchStatus: { ...search, generation: 3 } }, '색인 확인 필요');
  expectStatus({ ...ready, wikiSearchStatus: { ok: false, ready: false, reason: 'lancedb_unavailable' } }, '색인 사용 불가');
  expectStatus({ ...ready, wikiSearchStatus: { ...search, ready: false, reason: 'wiki_search_required_index_missing' } }, '색인 확인 필요');
  expectStatus({ ...ready, wikiSearchStatus: { ...search, reason: 'wiki_search_embedding_model_changed' } }, '키워드 검색 가능 · 벡터 재구축 필요');
  expectStatus({ ...ready, searchWikiVectorSynced: 0 }, '키워드 검색 가능 · 벡터 미준비');
  state.configSnapshot.applied.wiki.semanticSearchEnabled = false;
  expectStatus(ready, '키워드 검색 가능 · 벡터 꺼짐');
  state.configSnapshot.applied.wiki.semanticSearchEnabled = true;
  expectStatus(ready, '키워드·벡터 검색 가능');
  assert(count.textContent === '2개' && !header.innerHTML.includes('<strong>2</strong>'), 'show the refreshed total once in the catalog');

  async function tick() {
    assert(timers.size === 1, 'the open Knowledge screen must schedule one index check');
    const [id, { fn }] = [...timers][0];
    timers.delete(id);
    await fn();
    await new Promise((resolve) => setImmediate(resolve));
  }
  state.wikiStats = queued;
  feature.render();
  await tick();
  assert(reads === 1 && catalogs === 0 && header.innerHTML.includes('키워드·벡터 검색 가능'),
    'an automatic drain must update the open KB header without a job change or catalog reload');
  page.hidden = true;
  await tick();
  assert(reads === 1, 'a hidden window must skip index diagnostics');
  page.hidden = false;
  next = null;
  await tick();
  assert(header.innerHTML.includes('색인 상태 미확인'), 'an unavailable follow-up snapshot must clear a stale ready label');
  state.view = 'workspace';
  await tick();
  assert(reads === 2 && timers.size === 0, 'leaving Knowledge must stop its diagnostics polling');

  state.view = 'knowledge';
  state.configSnapshot.applied.wiki.searchSyncMode = 'manual';
  expectStatus(queued, '색인 대기 2건');
  assert([...timers.values()][0].delay >= 30000, 'a manual queue must not trigger frequent diagnostics');
}

function checkKnowledgeCatalogColumns() {
  const { createKnowledgeLibrary } = loadRendererModule(repoRoot, 'renderer/features/knowledge/library.ts');
  const { createKnowledgeCatalog } = loadRendererModule(repoRoot, 'renderer/features/knowledge/catalog.ts');
  const saved = new Map();
  const storage = { getItem: (key) => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const state: any = { knowledgeNavKey: 'all', wikiSortMode: 'sidebar' };
  const library = createKnowledgeLibrary({ state, storage });
  library.hydrate();
  const docs = [
    { path: 'wiki/b/10.md', title: '문서 10', source_link_count: 12, updated_at: '2026-09-04T01:00:00Z' },
    { path: 'wiki/a/2.md', title: '문서 2', summary: '검색 결과 미리보기', source_link_count: 2, updated_at: '2026-09-04T09:30:00+09:00' },
    { path: 'wiki/a/1.md', title: '문서 1', linked_raw_paths: ['raw/a.md'], updated_at: null }
  ].map((row) => ({ ...row, layer: 'wiki' }));
  const catalog = createKnowledgeCatalog({ state, library, esc: String, escAttr: String, formatNumber: String,
    tree: { docs: () => docs, folders: () => [] }
  });
  const titles = () => catalog.rows(docs).map((row) => row.title).join('|');
  library.setCatalogSort('title');
  assert(titles() === '문서 1|문서 2|문서 10', 'catalog titles must use natural numeric order');
  library.setCatalogSort('title', 'desc');
  assert(titles() === '문서 10|문서 2|문서 1', 'catalog descending title order missing');
  library.setCatalogSort('source');
  assert(library.catalogSort().column === 'sidebar', 'retired Source sorting must fall back to collection order');
  assert(!library.catalogColumns().some((column) => column.id === 'source'), 'Wiki catalog must not expose Source management');
  library.setCatalogSort('updated');
  assert(titles() === '문서 10|문서 2|문서 1', 'updates must compare actual dates across offsets and place missing dates last');
  library.setCatalogSort('updated', 'asc');
  assert(titles() === '문서 2|문서 10|문서 1', 'oldest update order must keep missing dates last');
  library.setCatalogSort('collection');
  assert(titles() === '문서 1|문서 2|문서 10', 'collection names must sort independently of stored folder position');
  state.wikiFavoritePaths = [docs[0].path, docs[2].path];
  state.knowledgeNavKey = 'favorites';
  assert(titles() === '문서 1|문서 10', 'column sorting must retain favorites filtering');
  state.wikiRecentPaths = [docs[2].path, docs[0].path, docs[1].path];
  state.knowledgeNavKey = 'recent';
  library.setCatalogSort('title', 'desc');
  assert(titles() === '문서 10|문서 2|문서 1', 'explicit sorting must work in recent documents');
  library.setCatalogSort('sidebar');
  assert(titles() === '문서 1|문서 10|문서 2', 'default recent view must retain visit order');
  state.knowledgeNavKey = 'collection';
  state.knowledgeActiveCollectionPath = 'wiki/a';
  library.setCatalogSort('title', 'desc');
  assert(titles() === '문서 2|문서 1', 'sorting must retain the selected collection');
  library.setCatalogColumnWidth('title', 720, { persist: false });
  assert(!saved.has('knowledge.catalogColumnWidths'), 'pointer movement must not write column preferences');
  library.setCatalogColumnWidth('title', 720);
  library.setCatalogColumnWidth('collection', 330);
  library.captureCatalogReturnState({ scrollTop: 148, scrollLeft: 260 });
  library.openReader(docs[0].path);
  state.knowledgeCatalogScrollLeft = 0;
  library.returnToCatalog();
  assert(state.knowledgeCatalogScrollLeft === 260 && library.catalogSort().direction === 'desc', 'catalog return must preserve horizontal scroll and sorting');
  const restoredState: any = {};
  const restored = createKnowledgeLibrary({ state: restoredState, storage });
  restored.hydrate();
  assert(restored.catalogColumns()[0].width === 720 && restored.catalogColumns()[1].width === 330, 'column widths must survive a new library instance');
  assert(restored.catalogSort().column === 'title' && restored.catalogSort().direction === 'desc', 'column sorting must survive a new library instance');
  const beforeResize = titles();
  library.resetCatalogColumnWidth('title');
  assert(library.catalogColumns()[0].width === 340 && titles() === beforeResize, 'resetting a column must not change row order');
  const html = catalog.catalog(docs);
  assert(html.includes('aria-sort="descending"') && html.includes('data-knowledge-catalog-resize="updated"'), 'all table headers must expose accessible sorting and resizing');
  assert(!html.includes('검색 결과 미리보기') && html.includes('popovertarget="knowledgeCatalogFilters"'), 'browsing must show document titles with filters on demand');
  assert(!html.includes('knowledgeCatalogTotalCount'), 'a scoped collection must keep its own document count');
  state.wikiDocSearch = '문서';
  const results = catalog.catalog(docs);
  assert(results.includes('검색 결과 미리보기') && !results.includes('요약이 없습니다'), 'search must preview only existing summaries');
  saved.set('knowledge.catalogColumnWidths', '{"title":-10,"collection":99999,"source":"invalid"}');
  restored.hydrate();
  assert(restored.catalogColumns()[0].width === 200 && restored.catalogColumns()[1].width === 1600 && restored.catalogColumns()[2].width === 160, 'invalid column preferences must be clamped or defaulted');
}

function checkKnowledgeEditorFind() {
  const { findWikiEditorMatches, createKnowledgeEditorFind } = loadRendererModule(repoRoot, 'renderer/features/knowledge/editor-find.ts');
  const body = '앞 😀 Wiki wiki WIKI\n[x]+(a).?\n한글 검색 한글';
  const matches = findWikiEditorMatches(body, 'wiki');
  assert(matches.length === 3, 'Wiki editor find must ignore case by default');
  assert(matches.map((match) => body.slice(match.start, match.end)).join('|') === 'Wiki|wiki|WIKI', 'find offsets must refer to the original UTF-16 editor text');
  assert(findWikiEditorMatches(body, 'Wiki', true).length === 1, 'case-sensitive editor search must distinguish case');
  const literal = findWikiEditorMatches(body, '[x]+(a).?');
  assert(literal.length === 1 && body.slice(literal[0].start, literal[0].end) === '[x]+(a).?', 'search punctuation must be literal, not a regular expression');
  assert(findWikiEditorMatches(body, '한글').length === 2, 'Korean editor search must find every occurrence');
  assert(findWikiEditorMatches(body, '').length === 0 && findWikiEditorMatches(body, '없는 검색어').length === 0, 'empty and absent queries must not create matches');
  assert(findWikiEditorMatches('İ😀ab ab', 'ab').map((match) => match.start).join(',') === '3,6', 'case folding must not shift offsets after Unicode characters');
  const guard = constructionGuard();
  const { createKnowledgeEditorFind: guardedFactory } = loadRendererModule(repoRoot, 'renderer/features/knowledge/editor-find.ts', guard.globals);
  assertExactKeys(guardedFactory({ state: {} }), ['renderBody', 'bind', 'capture', 'sync', 'reset'], 'editor find API changed');
  guard.assertSilent('editor find');
  const finder = createKnowledgeEditorFind({ state: {}, esc: (text) => String(text).replace(/</g, '&lt;'), escAttr: String });
  const html = finder.renderBody('<script>literal draft</script>', 'edit:wiki/a.md', 'Markdown 본문');
  assert(html.includes('&lt;script>literal draft&lt;/script>') && html.includes('data-wiki-editor-find-input'), 'searchable editor must escape the original draft and expose its search input');
}

function checkCommonWikiEditor() {
  const {renderWikiWorkspace} = loadRendererModule(repoRoot, 'renderer/features/knowledge/wiki-workspace-view.ts');
  const {esc} = loadRendererModule(repoRoot, 'renderer/shared/format.ts');
  const base = {esc, busy:false, error:'', wikiView:'edit', sessions:[], savedDrafts:[], inputDraft:{}};
  const manual = renderWikiWorkspace({...base,manualDraft:{title:'직접 작성',body:'<script>초안</script>',tags:[],collectionPath:'wiki'}});
  assert(manual.includes('Wiki 저장') && manual.includes('AI로 정리') && manual.includes('미리보기'), 'manual writing must expose the shared edit, AI and save actions');
  assert(manual.includes('data-rich-action="generate-manual"') && manual.includes('>추가 요청</button>'), 'AI authoring must start with one click while instructions stay optional');
  assert(manual.includes('&lt;script&gt;초안&lt;/script&gt;') && !manual.includes('<script>'), 'draft text must remain escaped in the editor');
  assert(manual.includes('기본 컬렉션') && !manual.includes('Source'), 'authoring must use a readable collection label without Source controls');
  const imported = renderWikiWorkspace({...base,session:{state:'input_review',title:'가져온 제목',draft:{body:'가져온 본문'}},inputDraft:{title:'수정한 제목',body:'수정한 본문'}});
  assert(imported.includes('수정한 제목') && imported.includes('수정한 본문') && imported.includes('data-rich-action="save-input"')
    && imported.includes('Wiki 생성'), 'imported edits must remain visible before generation');
  const items = [{id:'a',title:'첫째',body:'본문 A',included:true},{id:'b',title:'둘째',body:'본문 B',included:false}];
  const generated = renderWikiWorkspace({...base,item:items[0],session:{state:'reviewing',draft:{items},coverage:{issues:[]}}});
  assert(generated.includes('1개 Wiki 저장') && generated.includes('저장 제외') && generated.includes('Wiki 초안 목록'), 'batch save must accurately reflect the included Wiki drafts');
  assert(!generated.includes('확인하고 다음') && !generated.includes('wiki-composer-reference'), 'AI results must not require per-page confirmation or show the reference panel by default');
  const agentDraft = renderWikiWorkspace({...base,item:items[0],session:{state:'reviewing',draft:{items,compositionVersion:5},coverage:{issues:[]}}});
  assert(agentDraft.includes('data-rich-action="toggle-quality"') && !agentDraft.includes('원문 대조 미실행') && agentDraft.includes('1개 Wiki 저장'), 'optional comparison stays in writing tools while unreviewed agent drafts can be saved');
  const {qualityBadgeLabel,qualityLabel}=loadRendererModule(repoRoot,'renderer/features/knowledge/quality-view.ts');
  assert(qualityBadgeLabel({status:'unreviewed'},{sizePolicy:{}})==='초안', 'new Wiki badges must not imply mandatory review');
  assert(qualityLabel({status:'unreviewed'},{sizePolicy:{},qualityReport:{}})==='편집 후 원문 대조 가능', 'edited v5 drafts must keep comparison optional');
  const reviewing = renderWikiWorkspace({...base,rechecking:true,item:items[0],session:{state:'reviewing',draft:{items,compositionVersion:5},coverage:{issues:[]}}});
  assert(reviewing.includes('data-rich-field="body"') && reviewing.includes('data-rich-action="apply"'), 'optional review must leave editing and saving available');
  const {createKnowledgeLibrary} = loadRendererModule(repoRoot, 'renderer/features/knowledge/library.ts');
  const state: any = {knowledgeTab:'raw',knowledgeNavKey:'source',wikiSourceFilter:'raw/a.md',wikiSortMode:'source',knowledgeReaderContextTab:'sources'};
  createKnowledgeLibrary({state,storage:{getItem:()=>null}}).hydrate();
  assert(state.knowledgeTab === 'wiki' && state.knowledgeNavKey === 'all' && state.wikiSourceFilter === undefined && state.knowledgeReaderContextTab === 'outline',
    'old Source preferences must restore into the Wiki workspace');
}

async function main() {
  checkCommonWikiEditor();
  await checkDefaultCollectionManagement();
  await checkKnowledgeLazyCollections();
  await checkKnowledgeIndexHeader();
  await checkVectorQueueLiveStats();
  await checkWikiEditorCreation();
  checkWikiEditorResizeKeepsInputs();
  checkKnowledgeEditorFind();
  checkKnowledgeCatalogColumns();
  checkKnowledgeCatalogOrganization();
  checkExactKeyGuard();
  checkLegacyOriginalReadOnly();
  checkNavigationModes();
  checkKnowledgeLayoutPreferences();
  checkKnowledgeLibraryPreferences();
  checkWikiSearchKeyboardSelection();
  await checkKnowledgeAddDataDelegation();
  checkKnowledgeAddDataStartsClosed();
  await checkKnowledgeClickPriority();
  checkWikiOutlineNavigationPreservesReader();
  checkWikiReaderHeaderCommands();
  const sources = readRendererSources(repoRoot);
  const layoutMembers = rendererDeclarationSource(
    sources,
    'createKnowledgeLayout'
  );
  const viewText = rendererSourceText(sources, 'renderer/features/knowledge/view.ts');
  const knowledgeStylesText = readKnowledgeStyles(repoRoot);
  const markdownStylesText = fs.readFileSync(
    path.join(repoRoot, 'renderer', 'styles-v3', '80-markdown.css'),
    'utf8'
  );
  assert(layoutMembers.includes('toggleDocumentInfo'), 'single document-info toggle missing');
  assert(layoutMembers.includes('closeOverlays'), 'overlay close API missing');
  assert(viewText.includes('renderWikiDocumentInfoDrawer'), 'document-info drawer renderer missing');
  const mountKnowledgeViewSource = rendererFunctionSource(sources, 'mountKnowledgeView');
  const commandTitleIndex = mountKnowledgeViewSource.indexOf('knowledge-shell-title');
  const commandSearchIndex = mountKnowledgeViewSource.indexOf('knowledge-global-search');
  const commandMetaIndex = mountKnowledgeViewSource.indexOf('knowledge-header-meta');
  const commandListIndex = mountKnowledgeViewSource.indexOf('data-knowledge-open-document-list');
  const commandContextIndex = mountKnowledgeViewSource.indexOf('data-knowledge-open-context');
  const commandAddIndex = mountKnowledgeViewSource.indexOf('data-knowledge-add-data');
  assert(
    commandTitleIndex >= 0
      && commandSearchIndex > commandTitleIndex
      && commandMetaIndex > commandSearchIndex
      && commandListIndex > commandMetaIndex
      && commandContextIndex > commandListIndex
      && commandAddIndex > commandContextIndex,
    'Knowledge command bar must render title, search, status, navigation, context, and data add in reference order'
  );
  assert(!mountKnowledgeViewSource.includes('knowledge-more-actions'), 'Knowledge command bar must not expose a fifth management group');
  const renderWikiExplorerSource = rendererFunctionSource(sources, 'renderWikiExplorer');
  assert(renderWikiExplorerSource.includes('<strong>문서 목록</strong>'), 'Wiki explorer must use the reference 문서 목록 heading');
  assert(renderWikiExplorerSource.includes('data-wiki-toggle-explorer="collapse"'), 'Wiki explorer collapse control missing from heading row');
  assert(renderWikiExplorerSource.includes('class="wiki-explorer-search-row"'), 'Wiki explorer compact search row missing');
  assert(renderWikiExplorerSource.includes('id="wikiExplorerSearch"'), 'Wiki explorer search must use its stable secondary input identity');
  assert(renderWikiExplorerSource.includes('data-wiki-search-input'), 'Wiki explorer search must share the Wiki search state contract');
  assert(renderWikiExplorerSource.includes('wiki-explorer-filter-details'), 'Wiki explorer filter disclosure missing from search row');
  const explorerHeaderEnd = renderWikiExplorerSource.indexOf('</header>');
  const explorerHeaderSource = renderWikiExplorerSource.slice(0, explorerHeaderEnd);
  assert(explorerHeaderSource.includes('wiki-explorer-filter-popover') && explorerHeaderSource.includes('wiki-explorer-compact-actions'), 'Wiki explorer management controls must stay collapsed inside the options popover');
  const renderWikiTabSwitchSource = rendererFunctionSource(sources, 'renderWikiTabSwitch');
  assert(!renderWikiTabSwitchSource.includes('knowledge-tab-count'), 'Knowledge desktop tabs must not render visible count pills');
  const knowledgeEvents = rendererFunctionSource(sources, 'bindKnowledgeEvents');
  assert(!knowledgeEvents.includes('revealKnowledgeCitationSource') && !knowledgeEvents.includes("knowledgeReaderContextTab = 'sources'"),
    'original citations must use the shared read-only citation viewer, not a retired Source tab');
  assert(!viewText.includes('renderWikiSourceDrawer'), 'legacy Source drawer must be removed');
  assert(!viewText.includes('renderWikiOutlineDrawer'), 'legacy outline drawer must be removed');
  assert(markdownStylesText.includes('.markdown-viewer td'), 'Wiki table must inherit shared Markdown cell styling');
  assert(markdownStylesText.includes('background: var(--v3-surface-soft)'), 'Wiki table must inherit the shared dark surface');
  checkKnowledgeControllerComposition(sources);
  assertFactoryMembers('renderer/features/knowledge/review.ts', 'createKnowledgeReview', [
    'activeMaterializedDocForRaw', 'activeMaterializeStreamForRaw',
    'normalizeChangeSetItem', 'normalizeChangeSet', 'rememberChangeSet',
    'hydrateCurrentDocs', 'renderChangeSetPreview',
    'renderChangeSetReview',  'findChangeSet',
    'collectChangeSetDraft', 'hasDirtyDrafts', 'clearDirtyDrafts',
    'setItemIncluded', 'includedItemIds', 'setOmissionAccepted',
    'acceptedOmissionIds', 'coverageBlockReason', 'buildApplyPayload',
    'clearDraft', 'isSingleMaterializeChangeSet'
  ]);
  assertFactoryMembers('renderer/features/knowledge/tree.ts', 'createKnowledgeTree', [
    'pageCategory', 'sortOrder', 'sortablePagesForCategory', 'canEditDoc',
    'canDeleteDoc', 'docs', 'folders', 'treeLayer', 'pathLayer', 'docByPath',
    'treeAncestorPaths', 'treeRefreshPathsForDocMove', 'rowsForLayer',
    'cacheTreeChildren', 'removeDocPathFromState', 'rewriteClientPathState',
    'removeClientPathState', 'openFolderDraft', 'openFolderMoveDraft',
    'selectedMoveDocs', 'selectedDeleteDocs', 'clearMoveSelection',
    'renderStructureList', 'renderNavigatorFilters', 'handleTreeScroll',
    'initialPageRenderLimit', 'nodePageRenderLimit', 'filterPageLimit',
    'availableCategories', 'renderCategoryOptions', 'nextSortOrderForCategory',
    'filteredRawDocs', 'filteredPages', 'isAdminSystemPath', 'isGeneratedPath',
    'treeRootPath', 'normalizeTreeParentPath', 'treeCacheKey',
    'treeChildrenForPath', 'isTreePathLoading', 'mergeDocs', 'mergeRowsByPath',
    'parentFolderPathForDoc', 'treeLoadedDocCount', 'treeHasMoreDocs',
    'treeNextPageOffset', 'filterModeActive', 'filterSearchQuery',
    'filterCacheKey', 'filterCache', 'filterLoading',
    'folderDescendantDocCount', 'docFileName', 'setMoveDocSelected',
    'activeFolderDraft', 'activeFolderMoveDraft', 'folderDraftTargetPath',
    'folderMoveTargetPath', 'removeTreeCollapsedPathPrefix',
    'captureListScroll', 'restoreListScroll', 'renderFolderDraftPanel',
    'renderFolderMovePanel', 'renderFolderOptions', 'renderMoveControl',
    'renderBulkMoveBar', 'selectionModeEnabled', 'renderSelectionModeToggle'
  ]);
  assertFactoryMembers('renderer/features/knowledge/editor.ts', 'createKnowledgeEditor', ['statCount', 'docFreshnessStatus', 'docManagementMode', 'rememberEditorDraftFromForm', 'clearEditorMode', 'clearEditorBaseline', 'confirmNavigation', 'isStackMode', 'isExplorerDrawerMode', 'setMobilePane', 'chipFieldLimitForId', 'chipFieldValuesFromId', 'renderChipItemsHtml', 'detailFormPayload', 'typeFromPath', 'docSourceLinks', 'renderFreshnessBadge', 'renderManagementBadge', 'editorSessionKey', 'captureEditorBaseline', 'editorFormIsDirty', 'currentMobilePane', 'renderMobileBackButton', 'renderDocActionStrip', 'renderDocBody']);
  assertFactoryMembers('renderer/features/knowledge/import.ts', 'createKnowledgeImport', [
    'importErrorMessage', 'kbImportErrorMessage', 'renderImportPanel',
    'renderImportStatus', 'renderKbZipPanel', 'renderKbZipStatus',
    'synchronizeJobs', 'syncImportState', 'syncKbImportState',
    'renderImportStatusHtml', 'renderKbZipStatusHtml', 'currentImportJob', 'currentKbImportJob'
  ]);
  assertFactoryMembers('renderer/features/knowledge/add-data.ts', 'createKnowledgeAddData', ['open', 'close', 'goTo', 'back', 'markProgress', 'markResult', 'active', 'canContinue', 'actionHint', 'renderWorkspace']);
  assertFactoryMembers('renderer/features/knowledge/catalog.ts', 'createKnowledgeCatalog', [
    'rows', 'navigation', 'catalog', 'catalogUtility', 'askBlock',
    'collectionLabel', 'collectionPathForDoc', 'collections', 'documentSiblings', 'organizerRows', 'organizer'
  ], () => ({
    state: {},
    esc: String,
    escAttr: String,
    formatNumber: String,
    safeDateLabel: String,
    tree: { docs() { return []; }, folders() { return []; } },
    editor: {},
    library: {}
  }));
  assertFactoryMembers('renderer/features/knowledge/view.ts', 'createKnowledgeView', [
    'mount', 'render', 'showNotice', 'renderSummary', 'renderWorkbench',
    'setDetailHtml', 'renderMarkdownHosts', 'refreshInputFocus', 'restoreInputFocus', 'syncLayout',
    'renderImportStatuses', 'renderAddDataWorkspace', 'sourceDisplayTitle'
  ], guardedKnowledgeViewDependencies);
  assertFactoryMembers('renderer/features/knowledge/controller.ts', 'createKnowledgeController', ['getDocument', 'createDocument', 'onDraftSaved', 'openDocument', 'loadTreeChildren', 'loadCollectionTargets', 'loadMoreTreeDocs', 'loadMoreFilterDocs', 'loadDocument', 'refreshSelectedDocument', 'refreshChangeSets', 'refresh', 'refreshStats', 'runAction', 'openChangeSet', 'applyChangeSet', 'rejectChangeSet', 'draftEditWithLlm', 'runLint', 'handleMaterializeStream', 'ensureFilterDocs', 'synchronizeJobs', 'moveDocument', 'bulkMoveDocuments', 'bulkDeleteDocuments', 'exportKbZip', 'importKbZip', 'selectImportFolder', 'startMarkdownImport', 'createFolder', 'advanceAddData', 'submitAddData', 'openAddDataResult', 'onMarkdownImportCompleted', 'onKbImportCompleted', 'renameFolder', 'moveFolder', 'deleteFolder', 'reorderDocuments', 'reorderOrganizer', 'moveOrganizer', 'saveDocument', 'deleteDocument', 'cancelJob', 'handoffToAssistant'], guardedKnowledgeControllerDependencies);
  for (const [relativePath, expectedExports] of moduleContracts) {
    assertModuleContract(sources, relativePath, expectedExports);
  }
  checkKnowledgeFeature();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
