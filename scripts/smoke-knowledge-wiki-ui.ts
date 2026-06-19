/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function rendererPayloadAsset(repoRoot, key) {
  const payloadPath = path.join(repoRoot, 'build', 'renderer', 'renderer.payload');
  const payload = JSON.parse(fs.readFileSync(payloadPath, 'utf8'));
  const asset = payload?.assets?.[key];
  assert(asset?.encoding === 'gzip-base64' && asset?.data, `renderer payload asset missing: ${key}`);
  return zlib.gunzipSync(Buffer.from(String(asset.data), 'base64')).toString('utf8');
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const appText = fs.readFileSync(path.join(repoRoot, 'renderer', 'app.ts'), 'utf8');
  const ipcText = fs.readFileSync(path.join(repoRoot, 'src', 'ipc.ts'), 'utf8');
  const preloadText = fs.readFileSync(path.join(repoRoot, 'preload.ts'), 'utf8');
  const stylesText = fs.readFileSync(path.join(repoRoot, 'renderer', 'styles.css'), 'utf8');
  const markdownViewerText = fs.readFileSync(path.join(repoRoot, 'renderer', 'chat-markdown-viewer.tsx'), 'utf8');
  const markdownBundleText = rendererPayloadAsset(repoRoot, 'chatMarkdownViewer');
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
    'data-kb-export-zip',
    'data-kb-import-zip',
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
    'wikiListTreeChildren',
    'wikiGetDoc',
    'wikiAddRawSource',
    'wikiCreateDoc',
    'wikiUpdateDoc',
    'wikiMoveDoc',
    'wikiReorderDocs',
    'wikiDeleteDoc',
    'wikiReplaceRawSource',
    'wikiMaterializeRawSource',
    'wikiCreateFolder',
    'wikiRenameFolder',
    'wikiDeleteFolder',
    'selectDirectory',
    'selectFile',
    'selectSaveFile',
    'wikiExportKbZip',
    'startWikiImportJob',
    'startWikiKbImportJob',
    'startWikiVectorRebuildJob',
    'startKnowledgeAnalysisJob'
  ];
  for (const method of apiMethods) {
    assert(preloadText.includes(method), `missing preload method ${method}`);
    assert(appText.includes(`.${method}`), `renderer does not use ${method}`);
  }
  for (const retainedMethod of ['wikiListDocs', 'wikiListFolders']) {
    assert(preloadText.includes(retainedMethod), `missing retained preload method ${retainedMethod}`);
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
  const workspaceSummaryStart = appText.indexOf('function renderStatusSummary');
  const workspaceSummaryEnd = appText.indexOf('function syncWorkspaceStatusPanel', workspaceSummaryStart);
  assert(workspaceSummaryStart >= 0 && workspaceSummaryEnd > workspaceSummaryStart, 'workspace summary renderer missing');
  const workspaceSummaryBlock = appText.slice(workspaceSummaryStart, workspaceSummaryEnd);
  assert(workspaceSummaryBlock.includes("SESSION_PRESET_LABELS[presetKey] || '사용자 설정'"), 'workspace preset fallback copy should be readable Korean');
  assert(workspaceSummaryBlock.includes("workspaceStatusPillHtml('대화 상태'"), 'workspace status pill label should be readable Korean');
  assert(!workspaceSummaryBlock.includes("'???"), 'workspace summary must not include broken question-mark labels');
  assert(!workspaceSummaryBlock.includes("'??"), 'workspace summary must not include broken question-mark labels');
  const workspaceSidebarStart = appText.indexOf('function renderWorkspaceSidebar');
  const workspaceSidebarEnd = appText.indexOf('function renderMessages', workspaceSidebarStart);
  assert(workspaceSidebarStart >= 0 && workspaceSidebarEnd > workspaceSidebarStart, 'workspace sidebar renderer missing');
  const workspaceSidebarBlock = appText.slice(workspaceSidebarStart, workspaceSidebarEnd);
  assert(workspaceSidebarBlock.includes("newButton.textContent = '+ 새 대화';"), 'new chat button copy should be readable Korean');
  assert(workspaceSidebarBlock.includes("searchLabel.textContent = '대화 검색';"), 'workspace search label should be readable Korean');
  assert(!workspaceSidebarBlock.includes("'+ ? ??'"), 'new chat button must not render question-mark replacement text');
  const workspaceModeStart = appText.indexOf('function renderWorkspaceModeUi');
  const workspaceModeEnd = appText.indexOf('function renderWorkspaceConversation', workspaceModeStart);
  assert(workspaceModeStart >= 0 && workspaceModeEnd > workspaceModeStart, 'workspace mode renderer missing');
  const workspaceModeBlock = appText.slice(workspaceModeStart, workspaceModeEnd);
  assert(workspaceModeBlock.includes("chatToggle.textContent = chatControlsExpanded ? '설정 숨기기' : '설정 보기';"), 'workspace chat settings toggle copy should be readable Korean');
  assert(workspaceModeBlock.includes("composerLabel.textContent = '질문';"), 'workspace composer label should be readable Korean');
  assert(!workspaceModeBlock.includes("'??"), 'workspace mode copy must not include broken question-mark labels');
  assert(appText.includes('workspace-shell workspace-console-shell'), 'workspace should use compact console shell chrome');
  assert(appText.includes('workspace-mode-panel workspace-runtime-strip'), 'workspace runtime controls should use compact Raw/Wiki-style strip chrome');
  assert(!appText.includes('workspaceChatControlsNotice'), 'workspace should not render the duplicate top runtime summary pill');
  assert(appText.includes('workspace-runtime-tuning-row'), 'workspace Wiki RAG settings should be arranged as explicit two-row controls');
  assert(appText.includes('conversation-panel chat-stage-panel workspace-chat-layout'), 'workspace conversation should expose a dedicated balanced chat layout class');
  assert(appText.includes('chat-scroll-wrap workspace-message-stage'), 'workspace message list should expose a dedicated flexible stage class');
  assert(/\.workspace-console-shell\s*\{[\s\S]*grid-template-rows:\s*auto minmax\(0,\s*1fr\);/.test(stylesText), 'workspace shell should give the conversation the flexible row');
  assert(/\.workspace-console-shell\s+\.workspace-session-header\s*\{[\s\S]*display:\s*none;/.test(stylesText), 'workspace should not spend vertical space on a large title header');
  assert(/\.workspace-runtime-tuning-card\s*\{[\s\S]*grid-template-rows:\s*auto auto;/.test(stylesText), 'workspace Wiki RAG settings should use a two-row layout');
  assert(/\.workspace-runtime-tuning-card\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\);/.test(stylesText), 'workspace Wiki RAG settings should stack rows in one aligned column');
  assert(/\.workspace-runtime-tuning-row\s*\{[\s\S]*display:\s*grid;/.test(stylesText), 'workspace Wiki RAG rows should be grid-aligned');
  assert(/\.workspace-runtime-tuning-controls\s*\{[\s\S]*grid-template-columns:\s*minmax\(190px,\s*0\.58fr\) minmax\(260px,\s*1fr\);/.test(stylesText), 'workspace Wiki RAG controls should keep toggles and Top-K in aligned columns');
  assert(/\.workspace-range-field\s*\{[^}]*grid-template-columns:\s*auto minmax\(0,\s*1fr\);/.test(stylesText), 'workspace Wiki Top-K should render as one horizontal row');
  assert(/\.workspace-chat-layout\s*\{[\s\S]*grid-template-rows:\s*auto minmax\(0,\s*1fr\) auto;/.test(stylesText), 'workspace chat layout should keep messages between compact header and composer');
  assert(/\.workspace-message-stage\s*\{[\s\S]*border:\s*1px solid var\(--line\);/.test(stylesText), 'workspace message stage should use the same bordered surface as Knowledge');
  assert(/\.chat-messages\s+\.message\.assistant\s*\{[\s\S]*width:\s*min\(100%,\s*960px\);/.test(stylesText), 'assistant answers should get a wider reading column');
  assert(/\.chat-messages\s+\.message\.user\s*\{[\s\S]*width:\s*min\(72%,\s*760px\);/.test(stylesText), 'user questions should stay narrower than assistant answers');
  assert(/\.chat-messages\s*\{[\s\S]*--chat-prose-size:\s*14px !important;/.test(stylesText), 'workspace markdown prose should use a compact reading size');
  assert(/\.chat-messages\s+\.markdown-viewer\s*\{[\s\S]*font-family:\s*'Noto Sans KR'/.test(stylesText), 'workspace markdown should explicitly use the app Korean UI font stack');
  assert(/\.chat-messages\s+\.markdown-viewer h1\s*\{[\s\S]*font-size:\s*22px;/.test(stylesText), 'workspace markdown h1 should not render as oversized document title text');
  assert(appText.includes("['wikiRawSearch', 'wikiDocSearch'].includes(wikiStateKey)"), 'wiki search fields should preserve focus on input');
  assert(appText.includes('renderWikiTreeNode'), 'wiki navigator should render tree nodes');
  assert(appText.includes('renderWikiTreeLeaf'), 'wiki navigator should render compact page leaf rows');
  assert(appText.includes('wiki-tree-list'), 'wiki navigator should expose a tree list class');
  assert(appText.includes('wikiTreeCollapsedPaths'), 'wiki navigator should support collapsed tree folders');
  assert(appText.includes('loadWikiTreeChildren'), 'wiki tree should load children on demand');
  assert(appText.includes("loadWikiTreeChildren('wiki', 'wiki'"), 'wiki refresh should load only the wiki root tree');
  assert(appText.includes("loadWikiTreeChildren('raw', 'raw'"), 'wiki refresh should load only the raw root tree');
  assert(!appText.includes('wikiListDocs({ limit: WIKI_LIST_REFRESH_LIMIT, includeBody: false })'), 'wiki refresh must not load every doc at startup');
  assert(!appText.includes('wikiListFolders({})'), 'wiki refresh must not scan all folders at startup');
  assert(ipcText.includes('WIKI_LIST_DOCS_LIMIT_MAX = 100000'), 'wiki list IPC should allow large Knowledge trees');
  assert(ipcText.includes("ipcMain.handle('wiki:list-tree-children'"), 'wiki IPC should expose lazy tree children');
  assert(ipcText.includes("includeBody: asBoolean(p, 'includeBody', false)"), 'wiki list IPC should default to metadata-only projection');
  assert(appText.includes('renderLazyWikiTree'), 'wiki tree should render from lazy children cache');
  assert(appText.includes('wikiTreeChildrenByPath'), 'wiki tree should cache loaded folder children by path');
  assert(appText.includes('state.wikiTreeCollapsedPaths[key] === false'), 'wiki folders should stay collapsed unless explicitly expanded');
  assert(appText.includes('refreshWikiStateAfterDocMove'), 'wiki folder moves should refresh only affected tree paths');
  assert(appText.includes('wikiTreeRefreshPathsForDocMove'), 'wiki folder moves should compute affected parent paths');
  assert(appText.includes("refresh: (out) => refreshWikiStateAfterDocMove(doc.path, out?.path || nextPath"), 'wiki move control should avoid full tree refresh');
  assert(appText.includes('removeWikiDocPathFromState(oldPath)'), 'wiki move refresh should remove the stale old path from cached state');
  assert(appText.includes('WIKI_LIST_FILTER_PAGE_LIMIT = 300'), 'wiki filter mode should page metadata list requests');
  assert(appText.includes('loadWikiFilterDocs'), 'wiki filters should load metadata only when a filter is active');
  assert(appText.includes('limit: pageLimit + 1'), 'wiki filters should request one extra row to detect more pages');
  assert(appText.includes('offset: pageOffset'), 'wiki filters should pass a list-docs offset');
  assert(appText.includes('hasMore: fetched.length > pageLimit'), 'wiki filters should track whether more rows are available');
  assert(appText.includes('loadMoreWikiFilterDocs'), 'wiki filters should support incremental page loading');
  assert(appText.includes('data-wiki-filter-load-more'), 'wiki filters should render a load-more sentinel row');
  assert(appText.includes('sourceFilter: layerValue ==='), 'wiki filters should pass source filters to IPC');
  assert(appText.includes("if (filterActive) ensureWikiFilterDocs('wiki')"), 'wiki filters should trigger on-demand metadata loading');
  assert(appText.includes("String(state.wikiSortMode || 'sidebar') !== 'sidebar'"), 'wiki sort mode should switch to filtered metadata results');
  assert(ipcText.includes('WIKI_LIST_DOCS_LIMIT_MAX = 100000'), 'wiki IPC should cap list-docs requests at 100000');
  assert(ipcText.includes("category: asString(p, 'category'"), 'wiki IPC should accept category filters');
  assert(ipcText.includes("sourceFilter: asString(p, 'sourceFilter'"), 'wiki IPC should accept source filters');
  assert(appText.includes("selectedWikiDocForTab('wiki', rows)"), 'wiki render should reuse filtered rows when resolving selected doc');
  assert(appText.includes("selectedWikiDocForTab('raw', rows)"), 'raw render should reuse filtered rows when resolving selected doc');
  assert(appText.includes('metadataOnly = !hasBodyFields'), 'Knowledge analysis eligibility should tolerate metadata-only list rows');
  assert(!appText.includes('function wikiFolderChildDocCount'), 'wiki tree should not recount every folder by scanning wikiDocs');
  assert(appText.includes('WIKI_TREE_NODE_PAGE_RENDER_LIMIT'), 'wiki tree should cap per-folder leaf rendering for large lists');
  assert(appText.includes('loadMoreWikiTreeDocs'), 'wiki tree should append more direct docs instead of showing a filter-only overflow note');
  assert(appText.includes('handleKnowledgeTreeScroll'), 'wiki tree should trigger pagination from scroll position');
  assert(appText.includes('data-wiki-tree-load-more'), 'wiki tree should render a load-more sentinel row');
  assert(appText.includes('pageOffset: nextOffset'), 'wiki tree pagination should request the next page offset');
  assert(ipcText.includes('pageOffset: asNonNegativeInt'), 'wiki tree IPC should accept a non-negative page offset');
  assert(ipcText.includes('pageOffset'), 'wiki tree IPC should pass page offset to the store');
  assert(appText.includes('page_offset'), 'wiki tree payload should retain page offset metadata');
  assert(!appText.includes('검색이나 폴더 필터로 좁혀서 표시하세요.'), 'wiki tree should not ask the user to filter instead of scrolling');
  assert(!appText.includes('filter to narrow'), 'wiki tree should not render filter-only overflow copy');
  const treeNodeStart = appText.indexOf('function renderWikiTreeNode');
  const treeNodeEnd = appText.indexOf('function renderWikiStructureList', treeNodeStart);
  assert(treeNodeStart >= 0 && treeNodeEnd > treeNodeStart, 'wiki tree node renderer missing');
  const treeNodeBlock = appText.slice(treeNodeStart, treeNodeEnd);
  assert(!treeNodeBlock.includes('childDocCount > 0 ?'), 'folder delete should be available for folders with child docs');
  assert(treeNodeBlock.includes('data-wiki-delete-folder'), 'folder tree should expose folder delete buttons');
  assert(!appText.includes('window.prompt'), 'wiki folder actions should not depend on browser prompt dialogs');
  assert(appText.includes('renderWikiFolderDraftPanel'), 'wiki folder actions should render an inline draft panel');
  assert(!appText.includes("return ['wiki', 'index'];"), 'wiki tree should not reserve a generated index page');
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
  const pageTitleStart = appText.indexOf('function wikiPageDisplayTitle');
  const pageTitleEnd = appText.indexOf('function wikiSourceDisplayTitle', pageTitleStart);
  assert(pageTitleStart >= 0 && pageTitleEnd > pageTitleStart, 'wiki page title helper missing');
  const pageTitleBlock = appText.slice(pageTitleStart, pageTitleEnd);
  assert(pageTitleBlock.includes('if (title) return title;'), 'wiki page tree title should use the record title before deriving fallbacks');
  assert(!pageTitleBlock.includes('!wikiTitleLooksLikeFileName(row, title)'), 'wiki page title must not reject record titles that look like paths or filenames');
  const sourceTitleStart = appText.indexOf('function wikiSourceDisplayTitle');
  const sourceTitleEnd = appText.indexOf('function wikiTreeLeafTitle', sourceTitleStart);
  assert(sourceTitleStart >= 0 && sourceTitleEnd > sourceTitleStart, 'raw source title helper missing');
  const sourceTitleBlock = appText.slice(sourceTitleStart, sourceTitleEnd);
  assert(sourceTitleBlock.includes('if (title) return title;'), 'raw source tree title should use the record title before deriving fallbacks');
  assert(!sourceTitleBlock.includes('!wikiRawTitleLooksLikeFileName(row)'), 'raw source title must not reject record titles that look like paths or filenames');
  const directDraftStart = appText.indexOf('function wikiDirectCreateDraftFromSource');
  const directDraftEnd = appText.indexOf('const WIKI_SOURCE_FILE_EXTENSION_RE', directDraftStart);
  assert(directDraftStart >= 0 && directDraftEnd > directDraftStart, 'raw source direct wiki draft helper missing');
  const directDraftBlock = appText.slice(directDraftStart, directDraftEnd);
  assert(directDraftBlock.includes("const explicitTitle = String(raw?.title || '').trim();"), 'direct wiki add should preserve the raw source title entered by the user');
  assert(directDraftBlock.includes('const title = explicitTitle ||'), 'direct wiki add should prefer the explicit raw title before display fallbacks');
  const readDetailStart = appText.indexOf('function renderWikiReadDetail');
  const readDetailEnd = appText.indexOf('function renderWikiDocDetail', readDetailStart);
  assert(readDetailStart >= 0 && readDetailEnd > readDetailStart, 'wiki read detail renderer missing');
  const readDetailBlock = appText.slice(readDetailStart, readDetailEnd);
  assert(readDetailBlock.includes('renderWikiDocContextPanel(doc)'), 'wiki detail should include the context panel after the markdown body');
  assert(!readDetailBlock.includes('wiki-breadcrumb'), 'wiki read detail should not spend vertical space on a breadcrumb');
  assert(!readDetailBlock.includes('knowledge-markdown-head'), 'wiki read detail should not render a redundant markdown label row');
  assert(readDetailBlock.includes('wiki-page-command-strip'), 'wiki read detail should use a compact Raw-style command strip');
  assert(/\.wiki-page-main\s*\{[\s\S]*grid-template-rows:\s*auto auto minmax\(0,\s*1fr\) auto;/.test(stylesText), 'wiki read detail should give the markdown body the flexible row');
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
  const markdownSanitizeStart = markdownViewerText.indexOf('const MARKDOWN_HTML_SANITIZE_SCHEMA');
  const markdownSanitizeEnd = markdownViewerText.indexOf('const REHYPE_PLUGINS', markdownSanitizeStart);
  const markdownSanitizeBlock = markdownViewerText.slice(markdownSanitizeStart, markdownSanitizeEnd);
  assert(markdownSanitizeBlock.includes('protocols:'), 'markdown sanitizer should configure allowed protocols');
  assert(markdownSanitizeBlock.includes('href:'), 'markdown sanitizer should configure href protocols');
  assert(markdownSanitizeBlock.includes("'rag-citation'"), 'markdown sanitizer should allow internal citation link protocol');
  assert(/\.markdown-viewer th,\s*\.markdown-viewer td\s*\{[^}]*border-bottom:\s*1px solid var\(--line\);/.test(stylesText), 'markdown table rows should have visible dividers');
  assert(/\.markdown-viewer th,\s*\.markdown-viewer td\s*\{[^}]*border-right:\s*1px solid var\(--line\);/.test(stylesText), 'markdown table columns should have visible dividers');
  assert(/\.markdown-table-wrap\s*\{[^}]*margin:\s*[^;]+;/.test(stylesText), 'markdown tables should have surrounding margin on the wrapper');
  const ragTracePreludeStart = appText.indexOf('function ragTraceTimingParts');
  const ragTracePreludeEnd = appText.indexOf('function citationAuditTimingParts', ragTracePreludeStart);
  assert(ragTracePreludeStart >= 0 && ragTracePreludeEnd > ragTracePreludeStart, 'RAG trace timing prelude renderer missing');
  const ragTracePreludeBlock = appText.slice(ragTracePreludeStart, ragTracePreludeEnd);
  for (const label of ['검색전', '검색후', 'Map', 'Budget', 'Pack', 'Compact', 'Repack', 'Trace', 'Inject', 'Worker']) {
    assert(ragTracePreludeBlock.includes(label), `RAG trace prelude should display ${label} timing`);
  }
  const renderMessagesStart = appText.indexOf('function renderMessages');
  const renderMessagesEnd = appText.indexOf('function bindEmptyConversationActions', renderMessagesStart);
  const renderMessagesBlock = appText.slice(renderMessagesStart, renderMessagesEnd);
  assert(renderMessagesBlock.includes('${agenticPrelude(msg)}${ragTracePrelude(msg)}${citationAuditPrelude(msg)}'), 'message renderer should include RAG trace prelude before citation audit');
  const citationAuditPreludeStart = appText.indexOf('function citationAuditTimingParts');
  const citationAuditPreludeEnd = appText.indexOf('function buildRagCitationMap', citationAuditPreludeStart);
  assert(citationAuditPreludeStart >= 0 && citationAuditPreludeEnd > citationAuditPreludeStart, 'citation audit timing renderer missing');
  const citationAuditPreludeBlock = appText.slice(citationAuditPreludeStart, citationAuditPreludeEnd);
  assert(citationAuditPreludeBlock.includes('ragSearchTimings'), 'citation audit prelude should read RAG search timings');
  assert(citationAuditPreludeBlock.includes('function citationAuditPrelude'), 'citation audit prelude renderer missing');
  assert(citationAuditPreludeBlock.includes('BM25'), 'citation audit prelude should display BM25 timing');
  assert(citationAuditPreludeBlock.includes('Semantic'), 'citation audit prelude should display semantic search timing');
  assert(appText.includes('function parseContextCapacityError'), 'workspace chat should parse 400/413 context capacity errors');
  assert(appText.includes('compact_on_context_error'), 'workspace chat should request RAG compaction only after context capacity errors');
  assert(appText.includes('context_error: contextCapacityError'), 'workspace chat should pass parsed context limit to RAG prepare');
  assert(appText.includes('![400, 413].includes(status)'), 'workspace chat should not compact for non-400/413 errors');
  const ragWorkerText = fs.readFileSync(path.join(repoRoot, 'src', 'workers', 'ragWorker.ts'), 'utf8');
  assert(ragWorkerText.includes('normalizeContextError(payload.contextError)'), 'RAG worker should accept renderer context-capacity error metadata');
  assert(ragWorkerText.includes('modelProfileWithContextLimit(modelProfile'), 'RAG worker should size budgets from the upstream-reported context limit');
  assert(ragWorkerText.includes("compaction_strategy: 'context_error_retry'"), 'RAG worker should mark context-error retry compaction in trace');
  assert(ragWorkerText.includes('compaction_estimated_input_tokens'), 'RAG worker should report estimated retry input tokens');
  assert(citationAuditPreludeBlock.includes('Rerank'), 'citation audit prelude should display rerank timing');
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
  assert(!appText.includes('function renderWikiDocList'), 'unused wiki document list renderer should be removed');
  assert(!appText.includes('function wikiSourceListTitle'), 'unused raw source list title helper should be removed');
  const treeLeafStart = appText.indexOf('function renderWikiTreeLeaf');
  const treeLeafEnd = appText.indexOf('function renderWikiTreeNode', treeLeafStart);
  assert(treeLeafStart >= 0 && treeLeafEnd > treeLeafStart, 'wiki tree leaf renderer missing');
  const treeLeafBlock = appText.slice(treeLeafStart, treeLeafEnd);
  assert(!treeLeafBlock.includes('data-wiki-materialize'), 'raw source materialize button should not appear in the left tree');
  assert(treeLeafBlock.includes('wikiTreeLeafTitle(row)'), 'wiki tree rows should use compact display titles');
  assert(!treeLeafBlock.includes('wikiTreeDisplayPath(row)'), 'wiki tree rows should not render visible path/file metadata');
  assert(appText.includes('wiki_link_count'), 'raw source detail should expose whether the source has been added to wiki');
  assert(appText.includes('Wiki 추가됨'), 'raw source detail should show a wiki-added badge');
  assert(appText.includes('Wiki 업데이트'), 'raw source direct add button should become update when already linked');
  const docDetailStart = appText.indexOf('function renderWikiDocDetail');
  const docDetailEnd = appText.indexOf('function renderWikiDocRelations', docDetailStart);
  assert(docDetailStart >= 0 && docDetailEnd > docDetailStart, 'wiki document detail renderer missing');
  const docDetailBlock = appText.slice(docDetailStart, docDetailEnd);
  assert(docDetailBlock.includes("createMode || raw ? '' : renderWikiDocRelations(currentDoc)"), 'raw source detail should not show links/backlinks');
  assert(docDetailBlock.includes('const showDocMetaFields = !raw || editable || createMode;'), 'raw source read mode should hide db metadata fields');
  assert(docDetailBlock.includes('raw ? wikiSourceDisplayTitle(currentDoc)'), 'raw source detail should not fall back to path filenames');
  assert(docDetailBlock.includes('renderWikiSourceReadHeader(currentDoc)'), 'raw source title should be emphasized above the body');
  assert(docDetailBlock.includes('const rawReadLayoutHtml = rawReadMode && !sourceSplit'), 'raw source read mode should have a dedicated layout');
  assert(docDetailBlock.includes('rawReadMode ? \'\''), 'raw source read mode should not render the generic topbar shell');
  assert(docDetailBlock.includes('wiki-source-body-content'), 'raw source read body should keep title and body in a stable layout');
  assert(!docDetailBlock.includes("raw ? 'RAW SOURCE'"), 'raw source detail should not show RAW SOURCE top pill');
  assert(!docDetailBlock.includes("raw ? 'SOURCE'"), 'raw source detail should not show SOURCE eyebrow');
  assert(appText.includes('wiki-source-split-editor'), 'raw source materialize flow should use split editor');
  assert(appText.includes('wiki-source-command-strip'), 'raw source command strip should not share a row with the source title');
  assert(appText.includes("const materializing = raw && !createMode && Boolean(currentPath)"), 'raw source create mode should not look like materializing');
  assert(appText.includes('const sourceSplit = raw && !createMode && (materializing || materializedDoc);'), 'raw source should show a right pane only for existing source materialize flow');
  assert(appText.includes("const draftTitle = String(doc.title || '').trim() || 'Wiki 초안';"), 'source materialize editor should show the generated wiki draft title');
  assert(appText.includes('function wikiRawSourceLimitChars'), 'raw source editor should read the raw body size limit from config');
  assert(appText.includes('wiki.maxRawSourceChars'), 'raw source editor should name the applied wiki raw source limit setting');
  assert(appText.includes('function renderWikiRawBodySizeMeter'), 'raw source editor should render the body size meter');
  assert(appText.includes('updateWikiRawBodySizeMeter(event.target);'), 'raw source body size meter should update while typing');
  assert(appText.includes('wiki-raw-editor-section'), 'raw source detail should use an editable source editor');
  assert(appText.includes('data-wiki-source-body'), 'raw source detail should expose an editable source body textarea');
  assert(appText.includes('wiki-raw-detail-card'), 'raw source detail should keep the source scroll surface');
  assert(appText.includes('function resetToRawSourceDetail'), 'raw source actions should reset back to the source detail view');
  assert(appText.includes('resetToRawSourceDetail(docPath);'), 'LLM materialize should clear stale source action state before starting');
  assert(appText.includes('resetToRawSourceDetail(rawPath);'), 'direct wiki add should return to the raw source detail view');
  assert(!appText.includes('wikiRawMarkdownForDisplay'), 'raw source should not use a read-only markdown renderer transform');
  assert(!appText.includes('wiki-raw-markdown-section'), 'raw source should not mount the markdown renderer in read mode');
  assert(!appText.includes('작업을 실행하면 상태가 여기에 표시됩니다.'), 'Knowledge status notice should not reserve space before a real message');
  assert(appText.includes('class="knowledge-status-panel hidden" hidden'), 'Knowledge status panel should start hidden');
  assert(/\.knowledge-detail-host\s*\{[\s\S]*grid-row:\s*2;/.test(stylesText), 'Knowledge detail host should stay in the flexible grid row when status is hidden');
  assert(stylesText.includes('.knowledge-ops-board:empty,'), 'empty Knowledge ops board should collapse');
  assert(stylesText.includes('.wiki-tree-page-copy strong,'), 'tree row titles should ellipsize instead of overflowing');
  assert(stylesText.includes('.wiki-raw-body-panel'), 'raw source body should use a dedicated full-height panel');
  assert(stylesText.includes('.wiki-body-size-meter'), 'raw source body should style the size meter under the editor');
  assert(/\.wiki-raw-body-panel\s*\{[\s\S]*grid-template-rows:\s*auto minmax\(0,\s*1fr\) auto;/.test(stylesText), 'raw source body panel should reserve a bottom row for the size meter');
  assert(/\.wiki-source-body-content\s*\{[\s\S]*grid-template-rows:\s*auto auto minmax\(0,\s*1fr\);/.test(stylesText), 'raw source detail should assign the flexible row to the body editor');
  assert(/\.wiki-source-stack\s*\{[\s\S]*grid-template-rows:\s*auto auto minmax\(0,\s*1fr\) auto;/.test(stylesText), 'raw source sidebar should give the tree the flexible row');
  assert(stylesText.includes('.wiki-source-stack .wiki-raw-composer'), 'raw source toolbar should use compact sidebar chrome');
  assert(stylesText.includes('.wiki-source-stack .knowledge-analysis-status.muted'), 'raw source idle analysis status should not shrink the tree');
  assert(appText.includes('wiki-source-library-compact-head'), 'raw source search panel should use a compact header');
  assert(appText.includes('wiki-navigator-search-panel'), 'wiki navigator should use a compact search panel like raw');
  assert(/\.wiki-navigator-stack\s*\{[\s\S]*grid-template-rows:\s*auto auto minmax\(0,\s*1fr\) auto auto;/.test(stylesText), 'wiki navigator should keep portability under analysis after the flexible tree row');
  assert(/\.wiki-source-stack\s*\{[\s\S]*grid-template-rows:\s*auto auto minmax\(0,\s*1fr\) auto auto;/.test(stylesText), 'raw source sidebar should keep portability under analysis after the flexible tree row');
  assert(/\.wiki-navigator-search-panel\s+\.knowledge-search-field\s*\{[\s\S]*grid-template-columns:\s*auto minmax\(0,\s*1fr\);/.test(stylesText), 'wiki structure search should be a compact inline control');
  assert(/\.wiki-navigator-search-panel input\s*\{[\s\S]*min-height:\s*28px;/.test(stylesText), 'wiki structure search input should not spend excess vertical space');
  assert(stylesText.includes('.wiki-navigator-stack .knowledge-analysis-status.muted'), 'wiki navigator idle analysis status should not shrink the tree');
  const rawWorkbenchStart = appText.indexOf("if (state.knowledgeTab === 'raw')");
  const rawWorkbenchEnd = appText.indexOf("} else if (state.knowledgeTab === 'wiki')", rawWorkbenchStart);
  assert(rawWorkbenchStart >= 0 && rawWorkbenchEnd > rawWorkbenchStart, 'raw Knowledge workbench block missing');
  const rawWorkbenchBlock = appText.slice(rawWorkbenchStart, rawWorkbenchEnd);
  assert(rawWorkbenchBlock.indexOf('${analysisPanel}') > rawWorkbenchBlock.indexOf('knowledge-list-section'), 'raw analysis controls should sit below the source tree');
  assert(rawWorkbenchBlock.indexOf('renderKbZipPanel()') > rawWorkbenchBlock.indexOf('${analysisPanel}'), 'raw portability panel should sit under Knowledge analysis');
  const wikiWorkbenchStart = rawWorkbenchEnd;
  const wikiWorkbenchEnd = appText.indexOf('const stageBody', wikiWorkbenchStart);
  assert(wikiWorkbenchEnd > wikiWorkbenchStart, 'wiki Knowledge workbench block missing');
  const wikiWorkbenchBlock = appText.slice(wikiWorkbenchStart, wikiWorkbenchEnd);
  assert(wikiWorkbenchBlock.indexOf('renderKbZipPanel()') > wikiWorkbenchBlock.indexOf('${analysisPanel}'), 'wiki portability panel should sit under Knowledge analysis');
  const kbPanelStart = appText.indexOf('function renderKbZipPanel');
  const kbPanelEnd = appText.indexOf('function renderKbZipStatus', kbPanelStart);
  assert(kbPanelStart >= 0 && kbPanelEnd > kbPanelStart, 'KB portability panel renderer missing');
  const kbPanelBlock = appText.slice(kbPanelStart, kbPanelEnd);
  assert(kbPanelBlock.includes('kb-portability-panel'), 'portability panel should use compact portability styling');
  assert(!kbPanelBlock.includes('<h3>KB ZIP</h3>'), 'portability panel should not show a KB ZIP heading');
  assert(!kbPanelBlock.includes('>KB ZIP '), 'portability panel buttons should not repeat KB ZIP copy');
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
  assert(refreshJobsBlock.includes('renderAdminVectorProgress();'), 'job polling should refresh vector drain/rebuild progress in-place');
  assert(refreshJobsBlock.includes('renderKnowledgeAnalysisStatus();'), 'job polling should refresh Knowledge analysis progress in-place');
  assert(!refreshJobsBlock.includes('renderKnowledgeWorkbench()'), 'job polling must not periodically rerender Sources/Wiki');
  const payloadTooLargeStart = appText.indexOf('function isPayloadTooLargeResponse');
  const payloadTooLargeEnd = appText.indexOf('function nextPaintFrame', payloadTooLargeStart);
  assert(payloadTooLargeStart >= 0 && payloadTooLargeEnd > payloadTooLargeStart, 'payload too large detector block missing');
  const payloadTooLargeBlock = appText.slice(payloadTooLargeStart, payloadTooLargeEnd);
  assert(payloadTooLargeBlock.includes('available context size'), 'chat history compaction should detect context-size errors');
  assert(payloadTooLargeBlock.includes('too many tokens'), 'chat history compaction should detect token-limit errors');
  assert(appText.includes('function maybeShowRagCompactionNotice'), 'renderer should surface RAG/history compaction notices');
  assert(appText.includes('history_compaction_applied'), 'renderer should inspect history compaction trace');
  assert(appText.includes('요청이 커서 RAG 문서와 이전 대화를 압축해 보냈습니다.'), 'renderer should tell the user when RAG and history were compacted');
  assert(appText.includes('function vectorRebuildJobs'), 'renderer should track vector rebuild jobs');
  assert(appText.includes('function vectorDrainJobs'), 'renderer should track vector drain jobs');
  assert(appText.includes('function renderAdminVectorProgress'), 'Admin should render vector drain/rebuild job progress');
  assert(appText.includes('.startWikiVectorRebuildJob'), 'Vector rebuild should start through the background job API');
  assert(appText.includes('.startWikiVectorDrainJob'), 'Vector drain should start through the background job API');
  assert(!appText.includes('adminWikiEmbeddingDevice'), 'Admin should not expose local embedding device selection');
  assert(!appText.includes('adminWikiEmbeddingDtype'), 'Admin should not expose local embedding dtype selection');
  assert(appText.includes('adminFullRebuildVectorIndexBtn'), 'Admin should expose explicit full vector rebuild separate from repair resync');
  assert(appText.includes('adminVectorQueueReasons'), 'Admin should render vector queue reason summary');
  assert(appText.includes('adminVectorReindexReasons'), 'Admin should render vector reindex reason summary');
  assert(ipcText.includes("startWorker('wikiVectorSyncWorker.js'"), 'Vector sync should have a dedicated worker entrypoint');
  assert(!ipcText.includes('setVectorSyncDrainRunner'), 'Vector background drain hook should be removed for manual drain mode');
  assert(ipcText.includes("kind: 'wiki_vector_drain'") && ipcText.includes('startManagedWorkerJob'), 'Vector drain jobs should run through worker job infrastructure');
  assert(ipcText.includes("kind: 'wiki_vector_rebuild'") && ipcText.includes('startManagedWorkerJob'), 'Vector rebuild jobs should run through worker job infrastructure');
  assert(!ipcText.includes("return retryVectorSyncQueue(dataRoot, {"), 'Vector retry IPC must not run queue sync inline on the main process');
  assert(!ipcText.includes("return startManagedInlineJob({\n      kind: 'wiki_vector_rebuild'"), 'Vector rebuild job must not use inline job execution');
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
