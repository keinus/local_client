/* eslint-disable no-console */
const path = require('node:path');
const { readRendererSources, rendererSourceText } = require('./renderer-source-index');
const { rendererDeclaration, commonJsExportNames } = require('./renderer-ast');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

const moduleContracts = [
  ['renderer/features/knowledge/review.ts', ['createKnowledgeReview']],
  ['renderer/features/knowledge/tree.ts', ['createKnowledgeTree']],
  ['renderer/features/knowledge/editor.ts', ['createKnowledgeEditor']],
  ['renderer/features/knowledge/import.ts', ['createKnowledgeImport']],
  ['renderer/features/knowledge/view.ts', ['createKnowledgeView']],
  ['renderer/features/knowledge/controller.ts', ['createKnowledgeController']]
];

const facadeMembers = [
  'mount', 'render', 'bindEvents', 'showNotice', 'confirmNavigation',
  'isStackMode', 'setMobilePane', 'statCount', 'docSourceLinks',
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
      'selectedDocForTab', 'lintFindings', 'canCancelMaterialize'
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
    editor: guardedMethodPort(guard, 'editor', [
      'statCount', 'docFreshnessStatus', 'docManagementMode',
      'editorSessionKey', 'typeFromPath', 'docSourceLinks',
      'renderFreshnessBadge', 'renderManagementBadge', 'currentMobilePane',
      'renderMobileBackButton', 'renderRawToolbar', 'renderDocActionStrip',
      'renderDocBody', 'captureEditorBaseline'
    ]),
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
      'resetToRawSourceDetail', 'findChangeSet', 'collectChangeSetDraft',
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

function checkKnowledgeControllerComposition(sources) {
  for (const dependencyOwner of ['wikiDocDetailCache', 'slugifyClient', 'wikiLintFindings']) {
    const declaration = rendererDeclaration(sources, dependencyOwner);
    assert(
      declaration.relativePath === 'renderer/app.ts',
      `Knowledge controller dependency owner mismatch:${dependencyOwner}:${declaration.relativePath}`
    );
  }
  for (const removedHelper of ['firstWikiDocForTab', 'selectedWikiDocForTab', 'wikiPathLeaf', 'jobTone']) {
    const declaration = rendererDeclaration(sources, removedHelper);
    assert(
      declaration.relativePath === 'renderer/app.ts',
      `unused Knowledge controller helper copied:${removedHelper}:${declaration.relativePath}`
    );
  }
  const appSource = rendererSourceText(sources, 'renderer/app.ts');
  const controllerCallStart = appSource.indexOf('knowledgeController = createKnowledgeController({');
  const controllerCallEnd = appSource.indexOf('\n});', controllerCallStart);
  assert(controllerCallStart >= 0 && controllerCallEnd > controllerCallStart, 'Knowledge controller construction missing');
  const controllerCall = appSource.slice(controllerCallStart, controllerCallEnd);
  assert(controllerCall.includes('docDetailCache: wikiDocDetailCache'), 'Knowledge controller must share the app cache accessor');
  assert(controllerCall.includes('slugifyClient,'), 'Knowledge controller must receive the app slugifier');
  assert(controllerCall.includes('lintFindings: wikiLintFindings'), 'Knowledge controller must receive the app lint mapper');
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
  const feature = createKnowledgeFeature({});
  guard.assertSilent('Knowledge feature');
  assertExactKeys(feature, facadeMembers, 'Knowledge feature API changed');
}

function main() {
  checkExactKeyGuard();
  const sources = readRendererSources(repoRoot);
  checkKnowledgeControllerComposition(sources);
  assertFactoryMembers('renderer/features/knowledge/review.ts', 'createKnowledgeReview', [
    'activeMaterializedDocForRaw', 'activeMaterializeStreamForRaw',
    'normalizeChangeSetItem', 'normalizeChangeSet', 'rememberChangeSet',
    'hydrateCurrentDocs', 'resetToRawSourceDetail', 'renderChangeSetPreview',
    'renderChangeSetReview', 'collectMaterializedDoc', 'findChangeSet',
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
  assertFactoryMembers('renderer/features/knowledge/editor.ts', 'createKnowledgeEditor', [
    'statCount', 'rawSourceLimitChars', 'renderRawBodySizeMeter',
    'updateRawBodySizeMeter', 'docFreshnessStatus', 'docManagementMode',
    'sourceDraftIsDirty', 'rememberEditorDraftFromForm', 'clearEditorMode',
    'clearEditorBaseline', 'confirmNavigation', 'isStackMode', 'setMobilePane',
    'chipFieldLimitForId', 'chipFieldValuesFromId', 'renderChipItemsHtml',
    'detailFormPayload', 'typeFromPath', 'docSourceLinks', 'sourceEditorValue',
    'renderFreshnessBadge', 'renderManagementBadge', 'sourceDraftState',
    'hasDirtySourceDrafts', 'editorSessionKey', 'captureEditorBaseline',
    'editorFormIsDirty', 'rememberSourceDraft', 'clearSourceDraft',
    'syncSourceDirtyUi', 'currentMobilePane', 'renderMobileBackButton',
    'renderRawToolbar', 'renderDocActionStrip', 'renderDocBody'
  ]);
  assertFactoryMembers('renderer/features/knowledge/import.ts', 'createKnowledgeImport', [
    'importErrorMessage', 'kbImportErrorMessage', 'renderImportPanel',
    'renderImportStatus', 'renderKbZipPanel', 'renderKbZipStatus',
    'synchronizeJobs', 'syncImportState', 'syncKbImportState'
  ]);
  assertFactoryMembers('renderer/features/knowledge/view.ts', 'createKnowledgeView', [
    'mount', 'render', 'showNotice', 'renderSummary', 'renderWorkbench',
    'setDetailHtml', 'renderMarkdownHosts', 'refreshInputFocus',
    'renderImportStatuses', 'sourceDisplayTitle'
  ], guardedKnowledgeViewDependencies);
  assertFactoryMembers('renderer/features/knowledge/controller.ts', 'createKnowledgeController', [
    'getDocument', 'createDocument', 'onDraftSaved', 'openDocument',
    'loadTreeChildren', 'loadMoreTreeDocs', 'loadMoreFilterDocs',
    'loadDocument', 'refreshSelectedDocument', 'refreshChangeSets',
    'refresh', 'refreshStats', 'runAction', 'saveRawSource',
    'materializeRawSource', 'cancelMaterialize', 'openChangeSet',
    'applyChangeSet', 'rejectChangeSet', 'draftEditWithLlm',
    'loadRevisions', 'runLint', 'handleMaterializeStream',
    'ensureFilterDocs', 'canCancelMaterialize', 'synchronizeJobs',
    'moveDocument', 'restoreRevision', 'bulkMoveDocuments',
    'bulkDeleteDocuments', 'exportKbZip', 'importKbZip',
    'selectImportFolder', 'startMarkdownImport', 'createFolder',
    'renameFolder', 'moveFolder', 'deleteFolder', 'reorderDocuments',
    'createRawSource', 'createChangeSetFromSource', 'saveDocument',
    'deleteDocument', 'saveMaterializedDocument', 'cancelJob'
  ], guardedKnowledgeControllerDependencies);
  for (const [relativePath, expectedExports] of moduleContracts) {
    assertModuleContract(sources, relativePath, expectedExports);
  }
  if (sources.has('renderer/features/knowledge/index.ts')) checkKnowledgeFeature();
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
