/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const appText = fs.readFileSync(path.join(repoRoot, 'renderer', 'app.ts'), 'utf8');
  const preloadText = fs.readFileSync(path.join(repoRoot, 'preload.ts'), 'utf8');
  const stylesText = fs.readFileSync(path.join(repoRoot, 'renderer', 'styles.css'), 'utf8');
  const markdownViewerText = fs.readFileSync(path.join(repoRoot, 'renderer', 'chat-markdown-viewer.tsx'), 'utf8');
  const markdownBundleText = fs.readFileSync(path.join(repoRoot, 'build', 'renderer', 'chat-markdown-viewer.bundle.js'), 'utf8');
  const tabs = ['wiki', 'raw'];
  for (const tab of tabs) {
    assert(appText.includes(`data-knowledge-tab="${tab}"`), `missing wiki tab ${tab}`);
  }
  for (const tab of ['overview', 'graph', 'health', 'query', 'schema', 'index', 'log', 'lint']) {
    assert(!appText.includes(`data-knowledge-tab="${tab}"`), `extra wiki tab must not be exposed: ${tab}`);
  }
  assert(!appText.includes('data-knowledge-tab="docs"'), 'legacy docs tab must not be exposed in Knowledge UI');
  assert(!appText.includes('data-knowledge-tab="code"'), 'legacy code tab must not be exposed in Knowledge UI');
  const actions = [
    'data-wiki-new-raw',
    'data-wiki-create-raw',
    'data-wiki-edit-doc',
    'data-wiki-save-doc',
    'data-wiki-save-source-body',
    'data-wiki-reorder-doc',
    'data-wiki-delete-doc',
    'data-wiki-toggle-tree',
    'data-wiki-add-folder',
    'data-wiki-rename-folder',
    'data-wiki-delete-folder',
    'data-wiki-folder-draft-save',
    'data-wiki-folder-draft-cancel',
    'data-wiki-move-doc-folder',
    'data-wiki-materialize',
    'data-wiki-direct-page-from-source',
    'data-wiki-save-materialized-doc',
    'data-wiki-import-markdown-folder',
    'data-wiki-import-pick-folder',
    'data-wiki-import-run',
    'data-knowledge-analysis-run'
  ];
  for (const action of actions) {
    assert(appText.includes(action), `missing UI action ${action}`);
  }
  assert(appText.includes('function wikiImportErrorMessage'), 'markdown import should map worker errors to user-facing messages');
  assert(appText.includes('Markdown 파일(.md)이 없습니다'), 'markdown import should explain empty-folder failures');
  assert(appText.includes('function formatWikiImportProgress'), 'markdown import should expose current/total progress text');
  assert(appText.includes('function renderWikiImportStatus'), 'markdown import status should update without full workbench rerender');
  assert(appText.includes('function syncWikiImportControlsState'), 'markdown import controls should follow background job status');
  assert(appText.includes('백그라운드에서 진행 중입니다.'), 'markdown import should show background job status');
  assert(appText.includes('Markdown 가져오기를 완료했습니다.'), 'markdown import should show completion copy');
  for (const extraAction of [
    'data-wiki-suggest-split',
    'data-wiki-save-split',
    'data-wiki-export',
    'data-wiki-retry-vector',
    'data-wiki-rebuild-vector',
    'data-wiki-run-lint',
    'data-wiki-new-page',
    'data-wiki-create-doc',
    'data-wiki-apply-template'
  ]) {
    assert(!appText.includes(extraAction), `extra Knowledge UI action must not be exposed: ${extraAction}`);
  }
  const apiMethods = [
    'wikiInit',
    'wikiListDocs',
    'wikiGetDoc',
    'wikiAddRawSource',
    'wikiCreateDoc',
    'wikiUpdateDoc',
    'wikiMoveDoc',
    'wikiReorderDocs',
    'wikiDeleteDoc',
    'wikiReplaceRawSource',
    'wikiMaterializeRawSource',
    'wikiListFolders',
    'wikiCreateFolder',
    'wikiRenameFolder',
    'wikiDeleteFolder',
    'selectDirectory',
    'startWikiImportJob',
    'startKnowledgeAnalysisJob'
  ];
  for (const method of apiMethods) {
    assert(preloadText.includes(method), `missing preload method ${method}`);
    assert(appText.includes(`.${method}`), `renderer does not use ${method}`);
  }
  for (const removedMethod of ['wikiCreateMaterializeDraft', 'wikiUpdateDraftChange', 'wikiApproveDraft', 'wikiRejectDraft', 'wikiListDrafts', 'wikiGetDraft']) {
    assert(!preloadText.includes(removedMethod), `removed draft preload method remains: ${removedMethod}`);
    assert(!appText.includes(`.${removedMethod}`), `renderer still uses removed draft method: ${removedMethod}`);
  }
  assert(appText.includes('renderWikiKnowledgeWorkbench'), 'wiki workbench renderer missing');
  assert(appText.includes('renderWikiNavigatorFilters'), 'wiki navigator filters should be rendered');
  assert(appText.includes('buildWikiTree'), 'wiki navigator should build a path-based tree');
  assert(appText.includes('data-wiki-folder-draft-panel'), 'folder draft panel should expose a focusable click target');
  assert(appText.includes('data-wiki-folder-draft-name'), 'folder draft name input should be explicitly marked');
  assert(appText.includes("event.target.closest('[data-wiki-folder-draft-panel]')"), 'folder draft panel click should focus the name input');
  assert(appText.includes('focusWikiFolderDraftName();'), 'folder draft actions should focus the name input after rendering');
  assert(appText.includes('restoreInputFocusAfterRender'), 'search inputs should restore focus after rerender');
  assert(appText.includes('function beginUiBusy'), 'renderer should expose a shared busy cursor guard');
  assert(appText.includes("document.documentElement.classList.toggle('app-busy', busy);"), 'busy state should toggle the root cursor class');
  assert(stylesText.includes('html.app-busy *'), 'busy state should force a progress cursor across interactive UI');
  assert(appText.includes('id="sessionRagEnabled"'), 'workspace should expose a RAG on/off toggle');
  assert(appText.includes('workspaceRagModeLabel'), 'workspace should render the current RAG mode from state');
  assert(appText.includes('enabled: Boolean(state.ragEnabled)'), 'workspace chat payload should honor the RAG toggle');
  assert(!appText.includes('일반 RAG 고정'), 'workspace RAG mode must not be fixed on in the UI');
  assert(appText.includes("['wikiRawSearch', 'wikiDocSearch'].includes(wikiStateKey)"), 'wiki search fields should preserve focus on input');
  assert(appText.includes('renderWikiTreeNode'), 'wiki navigator should render tree nodes');
  assert(appText.includes('renderWikiTreeLeaf'), 'wiki navigator should render compact page leaf rows');
  assert(appText.includes('wiki-tree-list'), 'wiki navigator should expose a tree list class');
  assert(appText.includes('wikiTreeCollapsedPaths'), 'wiki navigator should support collapsed tree folders');
  assert(appText.includes('wikiFolderChildDocCount'), 'wiki folders should show hidden descendant doc counts');
  assert(!appText.includes('window.prompt'), 'wiki folder actions should not depend on browser prompt dialogs');
  assert(appText.includes('renderWikiFolderDraftPanel'), 'wiki folder actions should render an inline draft panel');
  assert(appText.includes("return ['wiki', 'index'];"), 'index should live under the wiki tree root');
  assert(!appText.includes(".replace(/^wiki\\//, '')"), 'wiki tree should not split wiki docs into a duplicate sources root');
  assert(appText.includes('wikiSourceFilter'), 'wiki source-linked filter missing');
  assert(appText.includes('wikiSearchScope'), 'wiki title/tag search scope missing');
  assert(appText.includes('wikiSortMode'), 'wiki sort mode missing');
  assert(appText.includes('data-wiki-filter-tag'), 'wiki tag filter action missing');
  assert(appText.includes('renderWikiReadDetail'), 'wiki read detail layout missing');
  assert(appText.includes('renderWikiDocContextPanel'), 'wiki context renderer missing');
  assert(appText.includes('renderWikiDocContextSection'), 'wiki context sections missing');
  assert(appText.includes('data-wiki-open-source'), 'wiki detail should navigate back to linked source');
  assert(appText.includes('data-wiki-open-linked-wiki'), 'source detail should navigate to linked wiki page');
  assert(appText.includes('data-wiki-linked-page-select'), 'source detail should provide linked wiki dropdown when multiple wiki pages exist');
  assert(!appText.includes('WIKI_PAGE_TEMPLATES'), 'direct wiki templates should be removed');
  assert(!appText.includes('renderWikiTemplatePicker'), 'direct wiki create flow should be removed');
  assert(!appText.includes('wikiDetailSourcePath'), 'wiki source link selection should not exist outside source flow');
  assert(appText.includes('wiki-page-detail-layout'), 'wiki detail should use reader plus inspector layout');
  assert(appText.includes('wiki-context-panel'), 'wiki detail context class missing');
  const readDetailStart = appText.indexOf('function renderWikiReadDetail');
  const readDetailEnd = appText.indexOf('function renderWikiDocDetail', readDetailStart);
  assert(readDetailStart >= 0 && readDetailEnd > readDetailStart, 'wiki read detail renderer missing');
  const readDetailBlock = appText.slice(readDetailStart, readDetailEnd);
  assert(readDetailBlock.includes('renderWikiDocContextPanel(doc)'), 'wiki detail should include the context panel after the markdown body');
  const contextStart = appText.indexOf('function renderWikiDocContextPanel');
  const contextEnd = appText.indexOf('function renderWikiReadDetail', contextStart);
  assert(contextStart >= 0 && contextEnd > contextStart, 'wiki context block missing');
  const contextBlock = appText.slice(contextStart, contextEnd);
  assert(contextBlock.includes('Source Links'), 'wiki context should include source links');
  assert(appText.includes('wiki-context-grid'), 'wiki context panel should expose a responsive grid');
  assert(appText.includes('wikiCategoryFilter'), 'wiki category filter missing');
  assert(appText.includes('wikiDetailCategory'), 'wiki category editor missing');
  assert(appText.includes('wikiDetailSortOrder'), 'wiki sidebar order editor missing');
  assert(appText.includes('wikiDetailType'), 'wiki type editor missing');
  assert(!appText.includes('renderWikiDraftDetail'), 'draft diff renderer should not remain');
  assert(!appText.includes('renderWikiQueryPanel'), 'query panel should be folded into Workspace, not Knowledge');
  assert(!appText.includes('renderWikiLintPanel'), 'lint panel renderer should be removed');
  assert(!appText.includes('adminWikiSystemPanel'), 'unused schema/log system panel should not live in Admin');
  assert(markdownViewerText.includes('renderMarkdown'), 'shared markdown document renderer missing');
  assert(!markdownViewerText.includes('bindInteractionScrollRestore'), 'shared markdown renderer should not restore scroll on click/key activation');
  assert(markdownViewerText.includes('preserveScrollDuring(container'), 'shared markdown renderer should preserve scroll on document rerender');
  assert(markdownViewerText.includes('event.stopPropagation();'), 'citation clicks should not bubble into modal close handlers');
  assert(markdownViewerText.includes('className="mermaid-error"'), 'Mermaid errors should render in the diagram stage');
  assert(markdownBundleText.includes('renderMarkdown'), 'shared markdown document renderer bundle is stale');
  assert(appText.includes('data-wiki-markdown-doc'), 'wiki document markdown mount point missing');
  assert(appText.includes('window.ChatMarkdownViewer.renderMarkdown'), 'wiki detail must use shared markdown renderer');
  assert(appText.includes('setKnowledgeDetailHtml'), 'wiki detail renderer should mount markdown after HTML replacement');
  assert(appText.includes('modalCard.focus({ preventScroll: true });'), 'citation modal focus should not move the underlying markdown scroll position');
  assert(!appText.includes("modal.dataset.chatCitationClose = 'backdrop'"), 'citation modal should not close from backdrop clicks');
  assert(!appText.includes("if (event.key === 'Escape') closeChatCitationModal();"), 'citation modal should not close from Escape');
  assert(appText.includes('LLM으로 정리'), 'raw source materialize button should be explicitly named');
  assert(appText.includes('LLM으로 정리 중입니다'), 'raw source materialize should show visible progress feedback');
  assert(appText.includes('return withUiBusy(async () => {'), 'wiki actions should keep the busy cursor active while awaiting IPC');
  assert(appText.includes('void withUiBusy(async () => {'), 'LLM materialize should use the busy cursor while running');
  assert(appText.includes('savedModelMissing'), 'Admin model catalog should keep unavailable saved default model visible');
  assert(appText.includes('현재 모델 목록에 없습니다'), 'Admin model catalog should warn when saved default model is unavailable');
  assert(appText.includes('materialize_llm_model_not_found'), 'materialize model-not-found errors should get a targeted message');
  const docListStart = appText.indexOf('function renderWikiDocList');
  const docListEnd = appText.indexOf('function renderWikiStructureList', docListStart);
  assert(docListStart >= 0 && docListEnd > docListStart, 'wiki document list renderer missing');
  const docListBlock = appText.slice(docListStart, docListEnd);
  assert(!docListBlock.includes('data-wiki-materialize'), 'raw source materialize button should not appear in the left tree');
  assert(docListBlock.includes("kicker: raw ? ''"), 'raw source rows should not show RAW SOURCE kicker');
  assert(appText.includes('function wikiSourceListTitle'), 'raw source list title helper missing');
  assert(docListBlock.includes('title: raw ? wikiSourceListTitle(row)'), 'raw source rows should show the saved title first');
  assert(docListBlock.includes("meta: raw ? ''"), 'raw source rows should not show source metadata');
  assert(appText.includes("if (row?.layer === 'raw') {"), 'raw source rows should use raw-specific badges only');
  assert(appText.includes("if (row?.layer === 'raw') return '';"), 'raw source rows should not show meta text');
  assert(appText.includes('wiki_link_count'), 'raw source rows should expose whether the source has been added to wiki');
  assert(appText.includes('Wiki 추가됨'), 'raw source rows should show a wiki-added badge');
  assert(appText.includes('Wiki 업데이트'), 'raw source direct add button should become update when already linked');
  const docDetailStart = appText.indexOf('function renderWikiDocDetail');
  const docDetailEnd = appText.indexOf('function renderWikiDocRelations', docDetailStart);
  assert(docDetailStart >= 0 && docDetailEnd > docDetailStart, 'wiki document detail renderer missing');
  const docDetailBlock = appText.slice(docDetailStart, docDetailEnd);
  assert(docDetailBlock.includes("createMode || raw ? '' : renderWikiDocRelations(currentDoc)"), 'raw source detail should not show links/backlinks');
  assert(docDetailBlock.includes('const showDocMetaFields = !raw || editable || createMode;'), 'raw source read mode should hide db metadata fields');
  assert(docDetailBlock.includes('raw ? wikiSourceDisplayTitle(currentDoc)'), 'raw source detail should not fall back to path filenames');
  assert(docDetailBlock.includes('renderWikiSourceReadHeader(currentDoc)'), 'raw source title should be emphasized above the body');
  assert(docDetailBlock.includes('wiki-source-body-content'), 'raw source read body should keep title and body in a stable layout');
  assert(!docDetailBlock.includes("raw ? 'RAW SOURCE'"), 'raw source detail should not show RAW SOURCE top pill');
  assert(!docDetailBlock.includes("raw ? 'SOURCE'"), 'raw source detail should not show SOURCE eyebrow');
  assert(appText.includes('wiki-source-split-editor'), 'raw source materialize flow should use split editor');
  assert(appText.includes('wiki-source-command-strip'), 'raw source command strip should not share a row with the source title');
  assert(appText.includes("const materializing = raw && !createMode && Boolean(currentPath)"), 'raw source create mode should not look like materializing');
  assert(appText.includes('const sourceSplit = raw && !createMode && (materializing || materializedDoc);'), 'raw source should show a right pane only for existing source materialize flow');
  assert(appText.includes("const draftTitle = String(doc.title || '').trim() || 'Wiki 초안';"), 'source materialize editor should show the generated wiki draft title');
  assert(appText.includes('wiki-raw-editor-section'), 'raw source detail should use an editable source editor');
  assert(appText.includes('data-wiki-source-body'), 'raw source detail should expose an editable source body textarea');
  assert(appText.includes('wiki-raw-detail-card'), 'raw source detail should keep the source scroll surface');
  assert(appText.includes('function resetToRawSourceDetail'), 'raw source actions should reset back to the source detail view');
  assert(appText.includes('resetToRawSourceDetail(docPath);'), 'LLM materialize should clear stale source action state before starting');
  assert(appText.includes('resetToRawSourceDetail(rawPath);'), 'direct wiki add should return to the raw source detail view');
  assert(!appText.includes('wikiRawMarkdownForDisplay'), 'raw source should not use a read-only markdown renderer transform');
  assert(!appText.includes('wiki-raw-markdown-section'), 'raw source should not mount the markdown renderer in read mode');
  assert(appText.includes('data-wiki-materialized-body'), 'source materialize editor should expose an editable markdown body textarea');
  assert(appText.includes('wiki-materialize-markdown-section'), 'materialized markdown editor should have a dedicated scroll layout class');
  assert(appText.includes('wiki-materialize-body-editor'), 'source materialize output should use the source-only markdown editor');
  assert(appText.includes('wikiDirectCreateDraftFromSource'), 'raw source should support direct Wiki page creation without LLM');
  assert(!appText.includes('1개 문서'), 'source materialize editor should not show draft count copy');
  assert(!appText.includes('Markdown ${index + 1}'), 'source materialize editor must not render multiple markdown editors');
  assert(!appText.includes('data-wiki-materialized-markdown'), 'source materialize output should not mount the markdown renderer');
  const refreshJobsStart = appText.indexOf('async function refreshJobs()');
  const refreshJobsEnd = appText.indexOf('function clearPendingStream()', refreshJobsStart);
  assert(refreshJobsStart >= 0 && refreshJobsEnd > refreshJobsStart, 'refreshJobs block missing');
  const refreshJobsBlock = appText.slice(refreshJobsStart, refreshJobsEnd);
  assert(refreshJobsBlock.includes('await syncAnalysisState();'), 'refreshJobs should keep syncing analysis state');
  assert(refreshJobsBlock.includes('renderWikiImportStatus();'), 'job polling should refresh markdown import progress in-place');
  assert(refreshJobsBlock.includes('renderKnowledgeAnalysisStatus();'), 'job polling should refresh Knowledge analysis progress in-place');
  assert(!refreshJobsBlock.includes('renderKnowledgeWorkbench()'), 'job polling must not periodically rerender Sources/Wiki');
  assert(appText.includes('function startKnowledgeAnalysisFromKnowledge'), 'Knowledge UI should start analysis directly');
  assert(appText.includes('sourceLayer: layer'), 'Knowledge analysis should pass the active source layer to IPC');
  assert(appText.includes("event.target.closest('[data-knowledge-analysis-run]')"), 'Knowledge analysis buttons should be clickable');
  assert(/if \(options\.renderKnowledge\) \{\r?\n    renderKnowledgeSummary\(\);\r?\n    renderKnowledgeWorkbench\(\);\r?\n  \}/.test(appText), 'analysis render should require explicit renderKnowledge option');
  assert(appText.includes("out?.status === 'split_required' ? '' : 'Raw Source를 추가했습니다.'"), 'split-required raw add must not show success copy');
  assert(!appText.includes('knowledgeDocSearch'), 'legacy document search state must not remain in Knowledge UI');
  assert(!appText.includes('knowledgeCodeSearch'), 'legacy code search state must not remain in Knowledge UI');
  assert(!appText.includes('selectedCodeKind'), 'legacy code selection state must not remain in Knowledge UI');
  assert(!appText.includes('reconcileKnowledgeSelection'), 'legacy Knowledge selection reconciler must not remain');
  assert(!appText.includes('knowledgeModalHost'), 'legacy Knowledge add modal host must not remain');
  assert(!appText.includes('data-knowledge-open-modal'), 'legacy Knowledge modal opener must not remain');
  assert(!appText.includes('ingestActivityPanel'), 'legacy doc/code ingest activity panel must not remain in Knowledge UI');
  assert(!appText.includes('DOC INGEST'), 'legacy doc ingest card must not remain in renderer Knowledge UI');
  assert(!appText.includes('CODE INDEX'), 'legacy code index card must not remain in renderer Knowledge UI');
  assert(!/function renderKnowledgeWorkbench\(\) \{[\s\S]*data-doc-source-uri[\s\S]*function renderKnowledgeModal/.test(appText), 'legacy doc workbench fallback still reachable');
  assert(!/function renderKnowledgeModal\(\) \{[\s\S]*(data-doc-create|data-code-create)[\s\S]*function renderOpsSummary/.test(appText), 'legacy add document/code modal still reachable');
  console.log(JSON.stringify({ ok: true, tabs: tabs.length, actions: actions.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
