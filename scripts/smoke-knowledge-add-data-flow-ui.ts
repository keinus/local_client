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

  let sourceWrite = 0;
  const sourcePartial = createControllerHarness(repoRoot, {
    async wikiAddRawSource() {
      sourceWrite += 1;
      if (sourceWrite === 2) throw new Error('second_source_failed');
      return { path: 'raw/first.md', layer: 'raw' };
    }
  });
  sourcePartial.addData.open('files');
  await sourcePartial.addData.readFiles([
    { name: 'First.md', text: async () => '# First' },
    { name: 'Second.md', text: async () => '# Second' }
  ]);
  sourcePartial.addData.setOrganization('source_only');
  sourcePartial.addData.goTo('organize');
  await sourcePartial.controller.submitAddData();
  assert(sourcePartial.addData.active().step === 'result' && sourcePartial.addData.active().error, 'partial Source failure must end in an error result');
  assert(sourcePartial.addData.active().resultPaths.join('|') === 'raw/first.md', 'persisted Source paths must survive a later Source failure');
  assert(sourcePartial.addData.renderWorkspace().includes('data-knowledge-open-add-data-result="raw/first.md"'), 'partial Source error must keep persisted Sources openable');

  let materializeWrite = 0;
  const draftPartial = createControllerHarness(repoRoot, {
    async wikiAddRawSource(payload) {
      return { path: `raw/${String(payload.title).toLowerCase()}.md`, layer: 'raw' };
    },
    async wikiMaterializeRawSource({ path: rawPath }) {
      materializeWrite += 1;
      if (materializeWrite === 2) throw new Error('second_materialize_failed');
      return { id: 'change-first', sourcePath: rawPath, items: [{ itemId: 'item-first', targetPath: 'wiki/first.md' }] };
    }
  });
  draftPartial.addData.open('files');
  await draftPartial.addData.readFiles([
    { name: 'First.md', text: async () => '# First' },
    { name: 'Second.md', text: async () => '# Second' }
  ]);
  draftPartial.addData.setOrganization('wiki_draft');
  draftPartial.addData.goTo('organize');
  await draftPartial.controller.submitAddData();
  assert(draftPartial.addData.active().step === 'wiki_review', 'a successful draft must remain in review after a later materialize failure');
  assert(draftPartial.addData.active().changeSetIds.join('|') === 'change-first', 'successful change-set IDs must be recorded incrementally');
  assert(Boolean(draftPartial.addData.active().error), 'partial materialize failure must remain visible in review');
  const partialReviewHtml = draftPartial.addData.renderWorkspace({ reviewHtml: '<article data-review="change-first"></article>' });
  assert(partialReviewHtml.includes('data-review="change-first"'), 'successful partial change set must remain reachable');
  assert(partialReviewHtml.includes('data-knowledge-open-add-data-result="raw/first.md"') && partialReviewHtml.includes('data-knowledge-open-add-data-result="raw/second.md"'), 'persisted raw Sources must remain openable beside a partial review');

  const closedApply = createControllerHarness(repoRoot, {
    async wikiApplyChangeSet() {
      return { status: 'applied', appliedDocs: [{ path: 'wiki/closed-applied.md' }] };
    },
    async wikiRejectChangeSet() {
      return { status: 'rejected' };
    }
  });
  const applyChangeSet = { id: 'closed-apply', status: 'ready', items: [{ itemId: 'apply-item', targetPath: 'wiki/closed-applied.md' }] };
  closedApply.state.wikiChangeSets = [applyChangeSet];
  closedApply.addData.open('files');
  closedApply.addData.goTo('wiki_review');
  closedApply.addData.active().changeSetIds = [applyChangeSet.id];
  closedApply.addData.close();
  await closedApply.controller.applyChangeSet(applyChangeSet.id);
  assert(closedApply.addData.active().changeSetResults[applyChangeSet.id]?.status === 'applied', 'closed apply must record the preserved flow terminal result');

  const rejectChangeSet = { id: 'closed-reject', status: 'ready', items: [{ itemId: 'reject-item', targetPath: 'wiki/rejected.md' }] };
  closedApply.state.wikiChangeSets = [rejectChangeSet];
  closedApply.state.knowledgeAddData = null;
  closedApply.addData.open('files');
  closedApply.addData.goTo('wiki_review');
  closedApply.addData.active().changeSetIds = [rejectChangeSet.id];
  closedApply.addData.close();
  await closedApply.controller.rejectChangeSet(rejectChangeSet.id);
  assert(closedApply.addData.active().changeSetResults[rejectChangeSet.id]?.status === 'rejected', 'closed reject must record the preserved flow terminal result');
}

async function checkIntakeInteractionStates(repoRoot) {
  const { createKnowledgeAddData } = loadRendererModule(repoRoot, 'renderer/features/knowledge/add-data.ts');
  const binaryFlow = createKnowledgeAddData({state:{}, esc:String, escAttr:String});
  let binaryTextReads = 0;
  const binaryFile = () => ({name:'Same-name.pdf',size:200,lastModified:123,text:async () => {binaryTextReads++; return 'not text';}});
  const firstBinary = binaryFile(), secondBinary = binaryFile();
  await binaryFlow.readFiles([firstBinary, secondBinary, {name:'empty.docx',size:0}]);
  assert(binaryTextReads === 0, 'binary documents must not be decoded as text during selection');
  assert(binaryFlow.active().candidates.filter((row) => row.status === 'ready').length === 2, 'distinct binary documents with identical name and size must not be silently dropped');
  assert(binaryFlow.active().candidates[2].status === 'empty', 'empty binary document must not advance');
  const state: any = { knowledgeAddData: null };
  const flow = createKnowledgeAddData({ state, esc: String, escAttr: String, slugifyClient: (value) => String(value).toLowerCase() });
  flow.open('paste');
  assert(!flow.canContinue(), 'empty paste must not advance');
  flow.setPasteDraft({ title: 'Note', bodyMarkdown: '   ' });
  assert(!flow.canContinue(), 'whitespace-only paste must not advance');
  flow.setPasteDraft({ title: 'Note', bodyMarkdown: '# Note\nContent' });
  assert(flow.canContinue(), 'complete paste must be ready without a render');
  flow.goTo('review');
  flow.setCandidateIncluded('paste', false);
  assert(!flow.canContinue() && !flow.reviewRows([])[0].included, 'paste exclusion must persist and prevent an empty save');
  flow.setCandidateIncluded('paste', true);
  assert(!flow.canContinue({ existingSources: [{ title: 'Note', path: 'raw/note.md' }] }), 'duplicate-only selection must not advance');
  flow.goTo('organize');
  flow.setGrouping('combined');
  assert(!flow.canContinue(), 'combined save requires a title before submission');
  flow.setCombinedTitle('Collection');
  assert(flow.canContinue(), 'combined save must enable after a title is entered');
  flow.markProgress();
  assert(!flow.canContinue() && !flow.renderWorkspace().includes('data-knowledge-restart-add-data'), 'running work must not offer a destructive restart');
  flow.goTo('wiki_review');
  assert(!flow.renderWorkspace().includes('data-knowledge-add-data-next'), 'review must use its own apply controls instead of an inert Next button');

  state.knowledgeAddData = null;
  flow.open('files');
  const first = { name: 'first.md', text: async () => '# First' };
  await flow.readFiles([first]);
  const rows = await flow.readFiles([first, { name: 'locked.txt', text: async () => { throw new Error('read failed'); } }]);
  assert(rows[1].status === 'unreadable', 'a read failure must be represented per file');
  assert(flow.active().candidates.length === 2 && flow.active().candidates[0].title === 'first', 'adding files must preserve the earlier selection and avoid readding the same file');
  flow.removeCandidate(flow.active().candidates[0].id);
  assert(!flow.canContinue(), 'only unreadable files remaining must disable continuation');

  let finishRead;
  const pending = flow.readFiles([{ name: 'slow.md', text: () => new Promise((resolve) => { finishRead = resolve; }) }]);
  assert(flow.active().readingFiles && !flow.canContinue(), 'file reads must expose a pending state');
  flow.close();
  flow.open();
  finishRead('# Read after reopening');
  await pending;
  assert(!flow.active().readingFiles && flow.active().candidates.some((row) => row.name === 'slow.md'), 'reopening during a file read must not strand the pending operation');

  const staleRead = flow.readFiles([{ name: 'stale.md', text: () => new Promise((resolve) => { finishRead = resolve; }) }]);
  flow.setMode('paste');
  finishRead('# Stale result');
  await staleRead;
  assert(flow.active().mode === 'paste' && !flow.active().readingFiles, 'late reads must not switch the newly selected mode');
  assert(!flow.active().candidates.some((row) => row.name === 'stale.md'), 'late reads must not change a canceled file selection');

  flow.setMode('markdown_folder');
  state.wikiImportFolderPath = 'C:\\Notes\\한글 폴더';
  state.wikiImportTargetMode = 'custom';
  assert(!flow.canContinue(), 'custom folder import requires a destination');
  state.wikiImportTargetPath = 'wiki/notes';
  assert(flow.canContinue(), 'valid folder selection must advance');
  state.wikiImportTargetMode = 'folder_name';
  flow.goTo('organize');
  const folderSummary = flow.renderWorkspace();
  assert(folderSummary.includes('wiki/한글 폴더'), 'folder summary must preserve the actual destination name');
  assert(!folderSummary.includes('data-knowledge-add-data-organization'), 'folder import must not present ignored Source organization options');
  flow.back();
  assert(flow.active().step === 'select', 'folder Back must return to its selection rather than an empty Source review');
}

async function main() {
  const repoRoot = path.resolve(__dirname, '..', '..');
  for (const body of ['짧은 입력', '긴 입력을 보존합니다. '.repeat(4000)]) {
    for (const organization of ['wiki_draft','source_only']) {
      let request;
      const harness = createControllerHarness(repoRoot,{}, {importDocuments:async (rows, options) => {request = {rows,options};}});
      harness.addData.open('paste'); harness.addData.setPasteDraft({title:'동일한 경로',bodyMarkdown:body,tags:['보존']});
      harness.addData.setOrganization(organization); harness.addData.goTo('organize');
      await harness.controller.submitAddData();
      assert(request.rows[0].bodyMarkdown === body && request.options.organization === organization && request.options.start,
        'short/long Wiki and Source-only inputs must use the common import service without truncation');
      assert(!harness.addData.renderWorkspace().includes('data-knowledge-add-data-generation'), 'manual generation choice must stay removed');
    }
  }
  const controllerText = fs.readFileSync(path.join(repoRoot, 'renderer/features/knowledge/controller.ts'), 'utf8');
  const importText = fs.readFileSync(path.join(repoRoot, 'renderer/features/knowledge/import.ts'), 'utf8');
  const eventText = fs.readFileSync(path.join(repoRoot, 'renderer/features/knowledge/events.ts'), 'utf8');
  assert(controllerText.includes('async function submitKnowledgeAddData'), 'data-add submit adapter missing');
  assert(controllerText.includes("case 'files':"), 'file Source route missing');
  assert(controllerText.includes("case 'paste':"), 'paste Source route missing');
  assert(controllerText.includes("case 'markdown_folder':"), 'Markdown folder route missing');
  assert(controllerText.includes("case 'kb_zip':"), 'KB ZIP route missing');
  assert(controllerText.includes("case 'blank_wiki':"), 'blank Wiki route missing');
  assert(controllerText.includes('materializeWikiRawSource'), 'Wiki draft must use the reviewed materialize path');
  assert(!controllerText.includes('wikiCreateDoc({ bodyMarkdown: candidate.bodyMarkdown'), 'Source intake must not publish Wiki directly');
  assert(importText.includes('onMarkdownImportCompleted'), 'Markdown completion callback missing');
  assert(importText.includes('onKbImportCompleted'), 'KB completion callback missing');
  assert(eventText.includes('openKnowledgeAddDataResult'), 'data-add result navigation event missing');
  assert(controllerText.includes("flow.step === 'progress' || Boolean(error) && flow.step === 'result'"), 'parsed import cancellation must update the existing inline result');
  assert(controllerText.includes("if (!rows.length) throw new Error('저장할 Source가 없습니다.')"), 'empty or blocked Source intake must not report success');
  assert(controllerText.includes("out?.status === 'split_required'"), 'oversized Source intake must keep the existing split-required error path');
  assert(controllerText.includes("if (!out?.job_id) addData.goTo('organize')"), 'Markdown start cancellation must recover to organization');
  assert(controllerText.includes("if (!out?.job_id) addData.goTo('select')"), 'KB ZIP picker cancellation must recover to selection');
  const { createKnowledgeAddData } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/add-data.ts'
  );
  const { createKnowledgeImport } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/import.ts'
  );
  await checkClosedTerminalAndPartialRecovery(repoRoot);
  await checkIntakeInteractionStates(repoRoot);
  const state = { knowledgeAddData: null };
  const flow = createKnowledgeAddData({
    state,
    esc: String,
    escAttr: String,
    slugifyClient: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  });

  assert(flow.renderWorkspace() === '', 'data-add should remain closed until explicitly opened');
  flow.open();
  assert(flow.active().step === 'select', 'data-add should open at selection');
  assert(flow.active().mode === 'files', 'supported file input should be first');
  const selectionHtml = flow.renderWorkspace();
  const renderedModes = selectionHtml.match(/data-knowledge-add-data-mode=/g) || [];
  assert(renderedModes.length === 6, 'data-add should render six unified entry modes');
  assert(!selectionHtml.includes('data-knowledge-rich-import'), 'unified entry must not link to a second import entry');
  for (const mode of ['files', 'paste', 'url', 'markdown_folder', 'kb_zip', 'blank_wiki']) {
    assert(selectionHtml.includes(`data-knowledge-add-data-mode="${mode}"`), `data-add mode missing:${mode}`);
  }
  assert(selectionHtml.includes('role="dialog"') && selectionHtml.includes('aria-modal="true"'), 'data-add dialog semantics missing');
  assert(selectionHtml.includes('class="knowledge-add-data-backdrop"') && selectionHtml.includes('tabindex="-1"'), 'data-add backdrop must stay out of the keyboard tab order');

  const candidates = await flow.readFiles([
    { name: 'Guide.md', text: async () => '# Guide\nready' },
    { name: 'binary.exe', text: async () => 'blocked' },
    { name: 'empty.txt', text: async () => '' }
  ]);
  assert(candidates[0].status === 'ready', 'Markdown file should be ready');
  assert(candidates[1].status === 'unsupported', 'unsupported file should be blocked');
  assert(candidates[2].status === 'empty', 'empty text file should be blocked');
  const review = flow.reviewRows([{ layer: 'raw', path: 'raw/guide.md', title: 'Guide' }]);
  assert(review[0].status === 'duplicate', 'existing Source duplicate should be shown');
  assert(review[0].included === false, 'duplicate Source should be excluded');

  flow.goTo('review');
  flow.close();
  flow.open('blank_wiki');
  assert(flow.active().step === 'review', 'reopening should preserve the file review step');
  assert(flow.active().mode === 'files', 'reopening should preserve the selected file mode');
  assert(flow.active().candidates.length === 3, 'reopening should preserve file candidates');

  state.knowledgeAddData = null;
  flow.open('paste');
  flow.setPasteDraft({ title: 'Pasted note', bodyMarkdown: 'body', tags: ['note'] });
  assert(flow.reviewRows([])[0].title === 'Pasted note', 'paste candidate missing');
  flow.goTo('organize');
  flow.close();
  flow.open();
  assert(flow.active().step === 'organize', 'reopening should preserve the paste step');
  assert(flow.active().mode === 'paste', 'reopening should preserve the paste mode');
  assert(flow.active().paste.bodyMarkdown === 'body', 'reopening should preserve the paste draft');

  state.knowledgeAddData = null;
  flow.open('blank_wiki');
  flow.goTo('wiki_review');
  flow.close();
  flow.open();
  assert(flow.active().mode === 'blank_wiki', 'reopening should preserve the blank Wiki mode');
  assert(flow.active().step === 'wiki_review', 'reopening should preserve the blank Wiki step');

  const progressContext = {
    importStatusHtml: '<p data-import-status>Markdown import</p>',
    kbStatusHtml: '<p data-kb-status>KB import</p>'
  };
  flow.setMode('markdown_folder');
  flow.markProgress();
  const markdownProgressHtml = flow.renderWorkspace(progressContext);
  assert(markdownProgressHtml.includes('data-import-status') && !markdownProgressHtml.includes('data-kb-status'), 'Markdown folder progress must use only Markdown import status');
  flow.setMode('kb_zip');
  flow.markProgress();
  const kbProgressHtml = flow.renderWorkspace(progressContext);
  assert(kbProgressHtml.includes('data-kb-status') && !kbProgressHtml.includes('data-import-status'), 'KB ZIP progress must use only KB import status');
  for (const mode of ['files', 'paste', 'blank_wiki']) {
    flow.setMode(mode);
    flow.markProgress();
    const genericProgressHtml = flow.renderWorkspace(progressContext);
    assert(genericProgressHtml.includes('자료를 처리하고 있습니다.'), `generic progress copy missing:${mode}`);
    assert(!genericProgressHtml.includes('data-import-status') && !genericProgressHtml.includes('data-kb-status'), `unrelated import status leaked into progress:${mode}`);
  }

  flow.setOrganization('source_only');
  flow.setGrouping('combined');
  flow.setCombinedTitle('Collection');
  assert(flow.active().organization === 'source_only', 'Source-only organization should remain distinct');
  assert(flow.active().grouping === 'combined' && flow.active().combinedTitle === 'Collection', 'combined organization draft missing');
  flow.markProgress();
  assert(flow.active().step === 'progress' && flow.active().busy === true, 'progress transition missing');
  flow.goTo('wiki_review');
  assert(flow.active().busy === false, 'leaving progress must clear busy state');
  flow.markProgress();
  flow.markResult({ paths: ['raw/pasted-note.md'] });
  assert(flow.active().step === 'result' && flow.active().busy === false, 'result transition missing');
  assert(flow.renderWorkspace().includes('data-knowledge-open-add-data-result="raw/pasted-note.md"'), 'result path action missing');

  const importCallbacks = [];
  const importState: any = {
    jobs: [{
      job_id: 'markdown-completed',
      kind: 'wiki_import',
      status: 'completed',
      result: { importedPaths: ['wiki/imported/a.md', '', 'wiki/imported/b.md'] }
    }]
  };
  const imports = createKnowledgeImport({
    state: importState,
    esc: String,
    escAttr: String,
    formatNumber: String,
    jobTone: () => 'good',
    terminalJobStatuses: new Set(['completed', 'failed', 'canceled']),
    callbacks: {
      syncVectorState() {},
      showNotice() {},
      clearEditorMode() {},
      async refreshState() {},
      renderSummary() {},
      renderSidebar() {},
      onMarkdownImportCompleted(paths, error, jobId) {
        importCallbacks.push({ kind: 'markdown', paths, error: String(error || ''), jobId: String(jobId || '') });
      },
      onKbImportCompleted(paths, error, jobId) {
        importCallbacks.push({ kind: 'kb', paths, error: String(error || ''), jobId: String(jobId || '') });
      }
    }
  });
  await imports.syncImportState();
  await imports.syncImportState();
  assert(importCallbacks.length === 1, 'Markdown completion callback must be idempotent');
  assert(importCallbacks[0].paths.join('|') === 'wiki/imported/a.md|wiki/imported/b.md', 'Markdown completion paths missing');
  assert(importCallbacks[0].jobId === 'markdown-completed', 'Markdown completion must identify the terminal job');
  importState.jobs = [{
    job_id: 'markdown-failed',
    kind: 'wiki_import',
    status: 'failed',
    error: 'markdown_import_no_markdown_files'
  }, ...importState.jobs];
  await imports.syncImportState();
  await imports.syncImportState();
  assert(importCallbacks.length === 2 && importCallbacks[1].error.includes('Markdown 파일(.md)이 없습니다'), 'Markdown failure must update the same inline callback once');

  importState.jobs = [{
    job_id: 'kb-completed',
    kind: 'wiki_kb_import',
    status: 'completed',
    result: { importedPaths: ['raw/restored.md', 'wiki/restored.md'] }
  }, ...importState.jobs];
  await imports.syncKbImportState();
  await imports.syncKbImportState();
  assert(importCallbacks.length === 3, 'KB completion callback must be idempotent');
  assert(importCallbacks[2].paths.join('|') === 'raw/restored.md|wiki/restored.md', 'KB completion paths missing');
  assert(importCallbacks[2].jobId === 'kb-completed', 'KB completion must identify the terminal job');
  importState.jobs = [{
    job_id: 'kb-canceled',
    kind: 'wiki_kb_import',
    status: 'canceled',
    error: 'job_canceled'
  }, ...importState.jobs];
  await imports.syncKbImportState();
  await imports.syncKbImportState();
  assert(importCallbacks.length === 4 && importCallbacks[3].error === 'KB ZIP 가져오기를 취소했습니다.', 'KB cancellation must update the same inline callback once');

  console.log(JSON.stringify({ ok: true, suite: 'knowledge-add-data-flow-ui' }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
