/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function createControllerHarness(repoRoot, api: any = {}, callbacks: any = {}) {
  const moduleGlobals = {
    document: {
      getElementById() { return null; },
      querySelector() { return null; }
    },
    window: {
      confirm() { return true; },
      prompt() { return null; }
    }
  };
  const { createKnowledgeAddData } = loadRendererModule(repoRoot, 'renderer/features/knowledge/add-data.ts');
  const { createKnowledgeController } = loadRendererModule(repoRoot, 'renderer/features/knowledge/controller.ts', moduleGlobals);
  const state: any = {
    knowledgeAddData: null,
    wikiDocs: [],
    wikiChangeSets: [],
    wikiMaterializedDocs: {},
    wikiAiDrafts: {},
    wikiMaterializeDraftsById: {},
    wikiChangeSetIncludedById: {},
    wikiChangeSetAcceptedOmissionsById: {}
  };
  const addData = createKnowledgeAddData({
    state,
    esc: String,
    escAttr: String,
    slugifyClient: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  });
  let renderCount = 0;
  const notices = [];
  const fallback = () => null;
  const dependency = (overrides: any = {}) => new Proxy(overrides, {
    get(target, key) {
      return key in target ? target[key] : fallback;
    }
  });
  const tree = dependency({
    docs: () => state.wikiDocs,
    docByPath: (docPath) => state.wikiDocs.find((row) => row.path === docPath) || null
  });
  const editor = dependency({
    sourceDraftIsDirty: () => false,
    clearEditorMode() {},
    isStackMode: () => false,
    setMobilePane() {}
  });
  const review = dependency({
    normalizeChangeSet: (row) => row || null,
    rememberChangeSet: (row) => row?.changeSet || row?.change_set || row || null,
    hydrateCurrentDocs: async () => {},
    resetToRawSourceDetail() {},
    findChangeSet: (id) => state.wikiChangeSets.find((row) => String(row.id) === String(id)) || null,
    collectChangeSetDraft: () => null,
    includedItemIds: (_included, changeSet) => changeSet.items.map((item) => item.itemId),
    coverageBlockReason: () => '',
    buildApplyPayload: (changeSet) => ({ changeSetId: changeSet.id }),
    clearDraft: (drafts) => drafts || {},
    isSingleMaterializeChangeSet: () => false
  });
  const view = dependency({
    renderWorkbench() { renderCount += 1; },
    renderSummary() {},
    showNotice(message, tone) { notices.push({ message, tone }); },
    renderImportStatuses() {}
  });
  const controller = createKnowledgeController({
    state,
    docDetailCache: () => ({}),
    slugifyClient: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    lintFindings: () => [],
    tree,
    editor,
    review,
    imports: dependency({ kbImportErrorMessage: (err) => String(err?.message || err) }),
    addData,
    view,
    library: dependency(),
    getAppApi: () => api,
    withUiBusy: async (fn) => fn(),
    jobService: dependency(),
    callbacks: dependency({
      importDocuments: undefined,
      generateSourceWiki: undefined,
      formatNumber: String,
      setInfo() {},
      parseTags: (value) => String(value || '').split(',').map((tag) => tag.trim()).filter(Boolean),
      renderVectorStatus() {},
      refreshAdminStatus: async () => {},
      ...callbacks
    })
  });
  return { state, addData, controller, notices, renderCount: () => renderCount };
}

async function checkClosedTerminalAndPartialRecovery(repoRoot) {
  const closedImport = createControllerHarness(repoRoot);
  closedImport.addData.open('markdown_folder');
  closedImport.addData.markProgress();
  closedImport.addData.active().jobId = 'markdown-job-current';
  closedImport.addData.close();
  closedImport.controller.onMarkdownImportCompleted(['wiki/stale.md'], '', 'markdown-job-stale');
  assert(closedImport.addData.active().step === 'progress', 'stale Markdown completion must not replace the preserved job');
  closedImport.controller.onMarkdownImportCompleted(['wiki/closed.md'], '', 'markdown-job-current');
  assert(closedImport.addData.active().open === false, 'closed Markdown completion must not reopen the overlay');
  assert(closedImport.addData.active().step === 'result' && closedImport.addData.active().resultPaths[0] === 'wiki/closed.md', 'closed Markdown completion must persist for reopen');

  closedImport.state.knowledgeAddData = null;
  closedImport.addData.open('kb_zip');
  closedImport.addData.markProgress();
  closedImport.addData.active().jobId = 'kb-job-current';
  closedImport.addData.close();
  closedImport.controller.onKbImportCompleted([], 'KB restore failed', 'kb-job-current');
  assert(closedImport.addData.active().open === false && closedImport.addData.active().step === 'result', 'closed KB failure must persist without reopening');
  assert(closedImport.addData.active().error === 'KB restore failed', 'closed KB failure must preserve the parsed error');

  const invalid = createControllerHarness(repoRoot);
  for (const mode of ['files','paste','url','blank_wiki']) {
    let rejected = false; try {invalid.addData.open(mode);} catch {rejected = true;}
    assert(rejected, 'authoring must use the Wiki workspace: ' + mode);
  }
  const folder = createControllerHarness(repoRoot, {startWikiImportJob:async()=>({job_id:'folder-current'})});
  folder.state.wikiImportFolderPath = 'D:/fixtures/wiki';
  folder.state.wikiImportTargetMode = 'folder_name';
  folder.addData.open('markdown_folder');
  await folder.controller.advanceAddData();
  assert(folder.addData.active().step === 'organize','folder selection must reach settings');
  assert(folder.addData.renderWorkspace().includes('가져오기 설정'),'settings confirmation is shown');
  assert(!folder.addData.renderWorkspace().includes('source_only'),'no Source storage choice');
  await folder.controller.submitAddData();
  assert(folder.addData.active().jobId === 'folder-current','folder job is preserved');
  folder.controller.onMarkdownImportCompleted(['wiki/imported.md'],'','folder-current');
  assert(folder.addData.active().resultPaths[0] === 'wiki/imported.md','completion retains saved Wiki');
}
checkClosedTerminalAndPartialRecovery(path.resolve(__dirname,'../..')).then(()=>console.log('SMOKE PASS: folder/archive imports, job identity, closed-dialog recovery and retired authoring routes')).catch(err=>{console.error('SMOKE FAIL:',err.stack||err);process.exitCode=1;});
