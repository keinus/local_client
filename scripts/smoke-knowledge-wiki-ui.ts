/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const zlib = require('node:zlib');
const { readRendererSources, rendererSourceText, rendererFilesContaining } = require('./renderer-source-index');
const { resolveChatSourcePolicy } = require('../src/chatRequestPolicy');
const { checkKnowledgeSurfaces } = require('./knowledge-surface-smoke');
const {
  rendererDeclarationSource,
  rendererDeclarationSources,
  rendererFunctionSource
} = require('./renderer-ast');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function rendererFactoryCallbackSource(source, factoryName, callbackName) {
  const sourceFile = ts.createSourceFile(
    'renderer/app.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const matches = [];
  function propertyName(node) {
    return ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : '';
  }
  function visit(node) {
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === factoryName
      && node.arguments.length === 1
      && ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      for (const property of node.arguments[0].properties) {
        if (
          (ts.isMethodDeclaration(property) || ts.isPropertyAssignment(property))
          && propertyName(property.name) === callbackName
        ) {
          matches.push(property.getText(sourceFile));
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  assert(
    matches.length === 1,
    `renderer factory callback mismatch:${factoryName}:${callbackName}:${matches.length}`
  );
  return matches[0];
}

function rendererLacks(sources, needle) {
  return rendererFilesContaining(sources, needle).length === 0;
}

function assertIncludesAny(text, candidates, message) {
  assert(candidates.some((candidate) => text.includes(candidate)), `${message}: ${candidates.join(' | ')}`);
}

function assertFolderDraftFocusEvent(bindKnowledgeEventsSource) {
  assert(
    bindKnowledgeEventsSource.includes("event.target.closest('[data-wiki-folder-draft-panel]')"),
    'folder draft panel click should focus the name input'
  );
  assert(
    bindKnowledgeEventsSource.includes('refreshKnowledgeInputFocus();'),
    'folder draft actions should focus the name input after rendering'
  );
}

function checkFolderDraftFocusEvent(bindKnowledgeEventsSource) {
  assertFolderDraftFocusEvent(bindKnowledgeEventsSource);
  for (const mutated of [
    bindKnowledgeEventsSource.replace('data-wiki-folder-draft-panel', 'data-wiki-folder-draft-panel-mutated'),
    bindKnowledgeEventsSource.replaceAll('refreshKnowledgeInputFocus();', 'void 0;')
  ]) {
    let failure = null;
    try {
      assertFolderDraftFocusEvent(mutated);
    } catch (err) {
      failure = err;
    }
    assert(failure, 'folder draft focus event mutation was not rejected');
  }
}

function actionAttributePattern(action) {
  return new RegExp(`(?:^|[^\\w-])${action}(?=[\\s=>])`);
}

function checkActionAttributePattern() {
  for (const action of ['data-wiki-import-run', 'data-kb-export-zip', 'data-kb-import-zip']) {
    const pattern = actionAttributePattern(action);
    assert(pattern.test(`<button ${action}>`), `action attribute matcher rejected valid boolean attribute:${action}`);
    assert(pattern.test(`<button ${action}="1">`), `action attribute matcher rejected valid valued attribute:${action}`);
    assert(!pattern.test(`<button x-${action}>`), `action attribute matcher accepted prefixed attribute:${action}`);
    assert(!pattern.test(`<button ${action}-mutated>`), `action attribute matcher accepted suffixed attribute:${action}`);
    assert(!pattern.test('<button data-unrelated>'), `action attribute matcher accepted deleted attribute:${action}`);
  }
}

function rendererPayloadAsset(repoRoot, key) {
  const payloadPath = path.join(repoRoot, 'build', 'renderer', 'renderer.payload');
  const payload = JSON.parse(fs.readFileSync(payloadPath, 'utf8'));
  const asset = payload?.assets?.[key];
  assert(asset?.encoding === 'gzip-base64' && asset?.data, `renderer payload asset missing: ${key}`);
  return zlib.gunzipSync(Buffer.from(String(asset.data), 'base64')).toString('utf8');
}

function runWikiChangeSetReviewStateSmoke() {
  let reviewState: any = {};
  try {
    reviewState = require('../src/wikiChangeSetReviewState');
  } catch {
    // The focused assertion below reports the missing review-state contract.
  }
  for (const name of [
    'isSingleMaterializeChangeSet',
    'ensureWikiChangeSetSelections',
    'setWikiChangeSetItemIncluded',
    'setWikiChangeSetOmissionAccepted',
    'wikiChangeSetCoverageBlockReason',
    'materializeDraftForChangeSet',
    'rememberMaterializeDraft',
    'hasDirtyMaterializeDrafts',
    'buildWikiChangeSetApplyPayload'
  ]) {
    assert(typeof reviewState[name] === 'function', `Wiki change-set review helper missing: ${name}`);
  }

  const materialize = {
    id: 'materialize-review',
    coverage: { version: 1, units: [] },
    items: [{
      itemId: 'materialize-item',
      targetPath: 'wiki/sources/materialize-review.md',
      title: 'Original title',
      summary: 'Original summary',
      tags: ['original'],
      bodyMarkdown: '# Original body\n'
    }]
  };
  const direct = {
    id: 'direct-review',
    provider: 'manual',
    coverage: {},
    items: [{
      itemId: 'direct-item',
      targetPath: 'wiki/sources/direct-review.md',
      title: 'Direct review',
      summary: '',
      tags: [],
      bodyMarkdown: '# Direct review\n'
    }]
  };
  const aiEdit = {
    id: 'ai-review',
    provider: 'llm',
    instruction: 'Improve the selected Wiki.',
    coverage: {},
    items: [{
      itemId: 'ai-item',
      targetPath: 'wiki/concepts/ai-review.md',
      title: 'AI review',
      summary: '',
      tags: [],
      bodyMarkdown: '# AI review\n'
    }]
  };
  const multi = {
    id: 'multi-review',
    coverage: { version: 1, units: [] },
    items: [
      { itemId: 'multi-a', targetPath: 'wiki/concepts/a.md', bodyMarkdown: '# A\n' },
      { itemId: 'multi-b', targetPath: 'wiki/concepts/b.md', bodyMarkdown: '# B\n' }
    ]
  };

  assert(reviewState.isSingleMaterializeChangeSet(materialize), 'single coverage-v1 materialize set should use the editable review');
  assert(!reviewState.isSingleMaterializeChangeSet(direct), 'direct Source promotion must retain the legacy review');
  assert(!reviewState.isSingleMaterializeChangeSet(aiEdit), 'AI edit must retain the legacy review');
  assert(!reviewState.isSingleMaterializeChangeSet(multi), 'multi-item sets must retain the legacy review');

  let includedById = reviewState.ensureWikiChangeSetSelections({}, multi);
  includedById = reviewState.setWikiChangeSetItemIncluded(includedById, multi, 'multi-b', false);
  const multiPayload = reviewState.buildWikiChangeSetApplyPayload(multi, { includedById });
  assert(!Object.prototype.hasOwnProperty.call(multiPayload, 'document'), 'legacy multi-item apply must not send a document override');
  assert(JSON.stringify(multiPayload.includedItemIds) === JSON.stringify(['multi-a']), 'legacy multi-item apply must preserve selected item IDs');
  for (const legacy of [direct, aiEdit]) {
    const payload = reviewState.buildWikiChangeSetApplyPayload(legacy, {
      includedById: reviewState.ensureWikiChangeSetSelections({}, legacy)
    });
    assert(!Object.prototype.hasOwnProperty.call(payload, 'document'), `${legacy.id} apply must not send a document override`);
    assert(payload.includedItemIds[0] === legacy.items[0].itemId, `${legacy.id} apply must preserve its item ID`);
  }

  let draftsById = {};
  const editedDraft = {
    itemId: 'materialize-item',
    title: 'Edited title',
    summary: 'Edited summary',
    tags: ['edited', 'retained'],
    bodyMarkdown: '# Edited body\n\nPreview survives resize.\n'
  };
  draftsById = reviewState.rememberMaterializeDraft(draftsById, materialize, editedDraft);
  const rerenderedDraft = reviewState.materializeDraftForChangeSet(materialize, draftsById);
  assert(rerenderedDraft.title === editedDraft.title, 'materialize title edit must survive workbench rerender');
  assert(rerenderedDraft.summary === editedDraft.summary, 'materialize summary edit must survive workbench rerender');
  assert(JSON.stringify(rerenderedDraft.tags) === JSON.stringify(editedDraft.tags), 'materialize tag edits must survive workbench rerender');
  assert(rerenderedDraft.bodyMarkdown === editedDraft.bodyMarkdown, 'materialize body and preview source must survive resize rerender');
  assert(reviewState.hasDirtyMaterializeDrafts(draftsById), 'edited materialize draft must participate in dirty navigation protection');
  const materializePayload = reviewState.buildWikiChangeSetApplyPayload(materialize, {
    document: rerenderedDraft
  });
  assert(JSON.stringify(materializePayload.document) === JSON.stringify(editedDraft), 'materialize apply must send the preserved edited draft');
}

async function main() {
  checkActionAttributePattern();
  const repoRoot = path.join(__dirname, '..', '..');
  const rendererSources = readRendererSources(repoRoot);
  const appText = rendererSourceText(rendererSources, 'renderer/app.ts');
  const knowledgeReviewText = rendererSourceText(rendererSources, 'renderer/features/knowledge/review.ts');
  const knowledgeTreeText = rendererSourceText(rendererSources, 'renderer/features/knowledge/tree.ts');
  const knowledgeEditorText = rendererSourceText(rendererSources, 'renderer/features/knowledge/editor.ts');
  const knowledgeImportText = rendererSourceText(rendererSources, 'renderer/features/knowledge/import.ts');
  const knowledgeLayoutText = rendererSourceText(rendererSources, 'renderer/features/knowledge/layout.ts');
  const knowledgeViewText = rendererSourceText(rendererSources, 'renderer/features/knowledge/view.ts');
  const bindKnowledgeEventsSource = rendererFunctionSource(rendererSources, 'bindKnowledgeEvents');
  const knowledgeControllerText = rendererSourceText(rendererSources, 'renderer/features/knowledge/controller.ts');
  const chatViewText = rendererSourceText(rendererSources, 'renderer/features/chat/view.ts');
  const chatControllerText = rendererSourceText(rendererSources, 'renderer/features/chat/controller.ts');
  const chatRagText = rendererSourceText(rendererSources, 'renderer/features/chat/rag.ts');
  const chatMessagesText = rendererSourceText(rendererSources, 'renderer/features/chat/messages-view.ts');
  const chatWikiDraftText = rendererSourceText(rendererSources, 'renderer/features/chat/wiki-draft-modal.ts');
  const ipcText = fs.readFileSync(path.join(repoRoot, 'src', 'ipc.ts'), 'utf8');
  const preloadText = fs.readFileSync(path.join(repoRoot, 'preload.ts'), 'utf8');
  const stylesText = [
    'styles.css', 'styles-v3/60-knowledge.css'
  ].map((fileName) => fs.readFileSync(path.join(repoRoot, 'renderer', fileName), 'utf8')).join('\n');
  const chatStylesText = [
    '40-chat.css',
    '80-markdown.css'
  ].map((fileName) => fs.readFileSync(path.join(repoRoot, 'renderer', 'styles-v3', fileName), 'utf8')).join('\n');
  const markdownStylesText = fs.readFileSync(path.join(repoRoot, 'renderer', 'styles-v3', '80-markdown.css'), 'utf8');
  const knowledgeStylesText = fs.readFileSync(path.join(repoRoot, 'renderer', 'styles-v3', '60-knowledge.css'), 'utf8');
  const responsiveStylesText = fs.readFileSync(path.join(repoRoot, 'renderer', 'styles-v3', '90-responsive.css'), 'utf8');
  const markdownViewerText = fs.readFileSync(path.join(repoRoot, 'renderer', 'chat-markdown-viewer.tsx'), 'utf8');
  const markdownBundleText = rendererPayloadAsset(repoRoot, 'chatMarkdownViewer');
  const navigationSource = rendererSourceText(rendererSources, 'renderer/features/shell/navigation.ts');
  const eventsSource = rendererSourceText(rendererSources, 'renderer/features/shell/events.ts');
  runWikiChangeSetReviewStateSmoke();
  for (const selector of [
    '#view-knowledge {',
    '.knowledge-shell-header',
    '.knowledge-stage-body',
    '.knowledge-sidebar',
    '.knowledge-detail-host',
    '.wiki-explorer',
    '.knowledge-editor-panel',
    '.wiki-change-set-review',
    '.knowledge-sticky-actions'
  ]) {
    assert(knowledgeStylesText.includes(selector), `Knowledge slate surface selector missing: ${selector}`);
  }
  assert(knowledgeStylesText.includes('background: var(--v3-bg);'), 'Knowledge canvas should use the shared slate background');
  assert(knowledgeStylesText.includes('background: var(--v3-surface);'), 'Knowledge panels should use the shared slate surface');
  assert(knowledgeStylesText.includes('color: var(--v3-text);'), 'Knowledge content should use shared slate text');
  // Theme correctness is checked on rendered work surfaces below. The source
  // paper and status indicators intentionally use their own colors.
  const tabs = ['wiki', 'raw'];
  const tabSwitchBlock = rendererFunctionSource(rendererSources, 'renderWikiTabSwitch');
  assert(tabSwitchBlock.includes('data-knowledge-tab="${escAttr(tab.id)}"'), 'Knowledge tab switch should render configured tabs');
  for (const tab of ['overview', 'graph', 'health', 'query', 'schema', 'index', 'log', 'lint']) {
    assert(rendererLacks(rendererSources, `data-knowledge-tab="${tab}"`), `extra wiki tab must not be exposed: ${tab}`);
  }
  assert(rendererLacks(rendererSources, 'data-knowledge-tab="docs"'), 'legacy docs tab must not be exposed in Knowledge UI');
  assert(rendererLacks(rendererSources, 'data-knowledge-tab="code"'), 'legacy code tab must not be exposed in Knowledge UI');
  const actionOwnerContracts = [
    ['renderWikiRawToolbar', ['data-wiki-new-raw', 'data-wiki-add-folder']],
    ['wikiSaveCancelButtonsHtml', ['data-wiki-create-raw', 'data-wiki-save-doc']],
    ['wikiEditButtonHtml', ['data-wiki-edit-doc']],
    ['wikiDeleteButtonHtml', ['data-wiki-delete-doc']],
    ['renderWikiDocActionStrip', [
      'data-wiki-materialize',
      'data-wiki-direct-page-from-source', 'data-wiki-save-and-materialize'
    ]],
    ['renderWikiTreeDocActions', ['data-wiki-reorder-doc']],
    ['renderWikiTreeNode', ['data-wiki-toggle-tree']],
    ['renderWikiTreeLeaf', ['data-wiki-select-move-doc']],
    ['renderWikiBulkMoveBar', ['data-wiki-bulk-move', 'data-wiki-bulk-move-target']],
    ['renderWikiTreeFolderActions', ['data-wiki-rename-folder', 'data-wiki-move-folder', 'data-wiki-delete-folder']],
    ['renderWikiFolderMovePanel', ['data-wiki-folder-move-save', 'data-wiki-folder-move-cancel']],
    ['renderWikiFolderDraftPanel', ['data-wiki-folder-draft-save', 'data-wiki-folder-draft-cancel']],
    ['renderWikiMoveControl', ['data-wiki-move-doc-folder']],
    ['renderMaterializedDocEditor', ['data-wiki-save-materialized-doc']],
    ['renderWikiFreshnessBadge', ['data-wiki-freshness']],
    ['renderWikiManagementBadge', ['data-wiki-management-mode']],
    ['renderWikiMaterializeChangeSetReview', [
      'data-wiki-change-set-editor', 'data-wiki-change-set-body',
      'data-wiki-change-set-preview', 'data-wiki-apply-change-set',
      'data-wiki-reject-change-set'
    ]],
    ['renderWikiReadDetail', ['data-wiki-ai-edit']],
    ['renderWikiLintPanel', ['data-wiki-run-lint']],
    ['mountKnowledgeView', ['data-knowledge-open-document-list', 'data-knowledge-add-data']],
    ['renderWikiImportPanel', ['data-wiki-import-pick-folder']],
    ['renderWikiImportActionsHtml', ['data-wiki-import-run']],
    ['renderKbZipPanel', ['data-kb-export-zip', 'data-kb-import-zip']]
  ];
  for (const [owner, actions] of actionOwnerContracts) {
    const ownerSource = rendererFunctionSource(rendererSources, owner);
    for (const action of actions) {
      const actionPattern = actionAttributePattern(action);
      assert(actionPattern.test(ownerSource), `missing UI action ${owner}:${action}`);
    }
  }
  assert(chatMessagesText.includes("querySelector('[data-chat-save-wiki]')"), 'Chat answers should wire their Wiki save action');
  assert(actionAttributePattern('data-chat-wiki-draft-save').test(chatWikiDraftText), 'Wiki review should render an explicit save button');
  assert(knowledgeImportText.includes('function wikiImportErrorMessage'), 'markdown import should map worker errors to user-facing messages');
  assert(knowledgeImportText.includes('Markdown 파일(.md)이 없습니다'), 'markdown import should explain empty-folder failures');
  assert(knowledgeImportText.includes('function formatWikiImportProgress'), 'markdown import should expose current/total progress text');
  assert(knowledgeImportText.includes('function renderWikiImportStatus'), 'markdown import status should update without full workbench rerender');
  assert(knowledgeImportText.includes('function syncWikiImportControlsState'), 'markdown import controls should follow background job status');
  assert(knowledgeImportText.includes('백그라운드에서 진행 중입니다.'), 'markdown import should show background job status');
  assert(knowledgeImportText.includes('Markdown 가져오기를 완료했습니다.'), 'markdown import should show completion copy');
  for (const extraAction of [
    'data-wiki-suggest-split',
    'data-wiki-save-split',
    'data-wiki-export',
    'data-wiki-retry-vector',
    'data-wiki-rebuild-vector',
    'data-wiki-apply-template'
  ]) {
    assert(rendererLacks(rendererSources, extraAction), `extra Knowledge UI action must not be exposed: ${extraAction}`);
  }
  const apiMethods = [
    'wikiInit',
    'wikiListTreeChildren',
    'wikiGetDoc',
    'wikiAddRawSource',
    'wikiCreateDoc',
    'wikiUpdateDoc',
    'wikiMoveDoc',
    'wikiMoveAndUpdateDoc',
    'wikiBulkMoveDocs',
    'wikiReorderDocs',
    'wikiDeleteDoc',
    'wikiReplaceRawSource',
    'wikiMaterializeRawSource',
    'wikiCreateChangeSet',
    'wikiListChangeSets',
    'wikiGetChangeSet',
    'wikiApplyChangeSet',
    'wikiRejectChangeSet',
    'wikiRunLint',
    'wikiDraftEditWithLlm',
    'wikiCreateFolder',
    'wikiRenameFolder',
    'wikiMoveFolder',
    'wikiDeleteFolder',
    'selectDirectory',
    'selectFile',
    'selectSaveFile',
    'wikiExportKbZip',
    'wikiPrewarmEmbedding',
    'startWikiImportJob',
    'startWikiKbImportJob',
    'startWikiSearchRebuildJob'
  ];
  for (const method of apiMethods) {
    assert(preloadText.includes(method), `missing preload method ${method}`);
    assert(rendererFilesContaining(rendererSources, `.${method}`).length > 0, `renderer does not use ${method}`);
  }
  for (const retainedMethod of ['wikiListDocs', 'wikiListFolders']) {
    assert(preloadText.includes(retainedMethod), `missing retained preload method ${retainedMethod}`);
  }
  assert(knowledgeViewText.includes('renderWikiKnowledgeWorkbench'), 'wiki workbench renderer missing');
  assert(knowledgeTreeText.includes('renderWikiNavigatorFilters'), 'wiki navigator filters should be rendered');
  assert(knowledgeTreeText.includes('buildWikiTree'), 'wiki navigator should build a path-based tree');
  assert(knowledgeTreeText.includes('data-wiki-folder-draft-panel'), 'folder draft panel should expose a focusable click target');
  assert(knowledgeTreeText.includes('data-wiki-folder-draft-name'), 'folder draft name input should be explicitly marked');
  checkFolderDraftFocusEvent(bindKnowledgeEventsSource);
  assert(knowledgeViewText.includes('restoreInputFocusAfterRender'), 'search inputs should restore focus after rerender');
  assert(navigationSource.includes('function beginUiBusy'), 'renderer should expose a shared busy cursor guard');
  assert(navigationSource.includes("document.documentElement.classList.toggle('app-busy', busy);"), 'busy state should toggle the root cursor class');
  assert(stylesText.includes('html.app-busy *'), 'busy state should force a progress cursor across interactive UI');
  assert(chatViewText.includes('id="sessionRagEnabled"'), 'workspace should expose a RAG on/off toggle');
  assert(chatViewText.includes('workspaceRagModeLabel'), 'workspace should render the current RAG mode from state');
  assert(rendererFunctionSource(rendererSources, 'buildPayload').includes('resolveChatSourcePolicy('), 'Chat payload should use the shared source policy');
  assert(resolveChatSourcePolicy({ ragEnabled: true, attachmentCount: 0 }).mode === 'knowledge', 'RAG enabled requests should use Knowledge');
  assert(resolveChatSourcePolicy({ ragEnabled: false, attachmentCount: 0 }).mode === 'conversation', 'RAG disabled requests should use conversation only');
  assert(resolveChatSourcePolicy({ ragEnabled: true, attachmentCount: 1 }).ragEnabled === false, 'attachments should suppress Knowledge retrieval');
  assert(rendererLacks(rendererSources, '일반 RAG 고정'), 'workspace RAG mode must not be fixed on in the UI');
  const workspaceSummaryBlock = rendererFunctionSource(rendererSources, 'renderStatusSummary');
  assert(workspaceSummaryBlock.includes("sessionPresetLabels[presetKey] || '사용자 설정'"), 'workspace preset fallback copy should be readable Korean');
  assert(workspaceSummaryBlock.includes("workspaceStatusPillHtml('대화 상태'"), 'workspace status pill label should be readable Korean');
  assert(!workspaceSummaryBlock.includes("'???"), 'workspace summary must not include broken question-mark labels');
  assert(!workspaceSummaryBlock.includes("'??"), 'workspace summary must not include broken question-mark labels');
  const workspaceSidebarBlock = rendererFunctionSource(rendererSources, 'renderWorkspaceSidebar');
  assert(workspaceSidebarBlock.includes("newButton.textContent = '+ 새 대화';"), 'new chat button copy should be readable Korean');
  assert(workspaceSidebarBlock.includes("searchLabel.textContent = '대화 검색';"), 'workspace search label should be readable Korean');
  assert(!workspaceSidebarBlock.includes("'+ ? ??'"), 'new chat button must not render question-mark replacement text');
  const workspaceModeBlock = rendererFunctionSource(rendererSources, 'renderWorkspaceModeUi');
  assert(workspaceModeBlock.includes("chatToggle.setAttribute('aria-expanded', String(chatControlsExpanded));"), 'workspace Context trigger should expose its expanded state');
  assert(workspaceModeBlock.includes("composerLabel.textContent = '질문';"), 'workspace composer label should be readable Korean');
  assert(!workspaceModeBlock.includes("'??"), 'workspace mode copy must not include broken question-mark labels');
  assert(chatViewText.includes('workspace-shell workspace-focused-shell'), 'workspace should use the Focused Canvas shell');
  assert(chatViewText.includes('workspace-mode-panel workspace-context-grid'), 'workspace runtime controls should live in the Context grid');
  assert(chatViewText.includes('id="chatSettingsTitle">대화 설정'), 'Chat settings should expose a readable heading');
  assert(chatViewText.includes('aria-labelledby="chatSettingsTitle"'), 'Chat settings panel should reference its visible heading');
  assert(rendererLacks(rendererSources, 'workspaceChatControlsNotice'), 'workspace should not render the duplicate top runtime summary pill');
  assert(!chatViewText.includes('id="conversationStatusStrip"'), 'workspace should not render a duplicate status strip');
  assert(!chatViewText.includes('workspace-session-panel'), 'workspace should not render persistent session settings');
  assert(chatViewText.includes('conversation-panel chat-stage-panel workspace-chat-layout'), 'workspace conversation should expose a dedicated balanced chat layout class');
  assert(chatViewText.includes('chat-scroll-wrap workspace-message-stage'), 'workspace message list should expose a dedicated flexible stage class');
  assert(/#view-workspace \.workspace-focused-shell\s*\{[^}]*grid-template-columns:\s*minmax\(300px,\s*320px\) minmax\(0,\s*1fr\);/.test(chatStylesText), 'Focused Canvas should reserve a bounded desktop conversation rail');
  assert(/#view-workspace \.workspace-context-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/.test(chatStylesText), 'Context controls should use a compact two-column grid');
  assert(/#view-workspace \.workspace-chat-layout\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\) auto;/.test(chatStylesText), 'Focused Canvas should prioritize the transcript over the composer');
  assert(chatStylesText.includes('--chat-prose-size: 16px'), 'Chat prose should retain its readable base size');
  assert(chatStylesText.includes('--chat-prose-line-height: 1.72'), 'Chat prose should retain readable line spacing');
  assert(markdownViewerText.includes("setProperty('--markdown-prose-max-width'"), 'workspace Markdown prose should receive the shared responsive reading width');
  assert(/@media \(max-width:\s*1024px\)[\s\S]*#view-workspace \.workspace-focused-shell \.workspace-conversation-rail,[\s\S]*position:\s*fixed;/.test(responsiveStylesText), 'compact layouts should convert the conversation rail to an overlay');
  assert(bindKnowledgeEventsSource.includes("wikiRawSearch: 'wikiRawSearchDraft'")
      && bindKnowledgeEventsSource.includes("event.target.matches?.('[data-wiki-search-input]')")
      && bindKnowledgeEventsSource.includes("state.wikiDocSearchDraft = event.target.value || '';"),
    'raw and shared Wiki search inputs should update draft state without applying the filter');
  const wikiSearchSubmitStart = bindKnowledgeEventsSource.indexOf("if (wikiSearchInput && event.key === 'Enter')");
  const wikiSearchSubmitEnd = bindKnowledgeEventsSource.indexOf("if (event.target.id === 'wikiRawSearch' && event.key === 'Enter')", wikiSearchSubmitStart);
  assert(wikiSearchSubmitStart >= 0 && wikiSearchSubmitEnd > wikiSearchSubmitStart, 'shared Wiki search Enter handler missing');
  const wikiSearchSubmitBlock = bindKnowledgeEventsSource.slice(wikiSearchSubmitStart, wikiSearchSubmitEnd);
  assert(wikiSearchSubmitBlock.includes('event.isComposing || Number(event.keyCode) === 229'),
    'wiki search Enter submit should ignore IME composition');
  assert(wikiSearchSubmitBlock.includes('synchronizeWikiDocumentSearch(event.target)'),
    'wiki search Enter submit should apply the current input query');
  assert(knowledgeTreeText.includes('renderWikiTreeNode'), 'wiki navigator should render tree nodes');
  assert(knowledgeTreeText.includes('renderWikiTreeLeaf'), 'wiki navigator should render compact page leaf rows');
  assert(knowledgeTreeText.includes('wiki-tree-list'), 'wiki navigator should expose a tree list class');
  assert(knowledgeTreeText.includes('wikiTreeCollapsedPaths'), 'wiki navigator should support collapsed tree folders');
  assert(knowledgeViewText.includes('data-wiki-toggle-explorer'), 'Wiki explorer collapse control missing');
  assert(knowledgeViewText.includes('data-wiki-explorer-resizer'), 'Wiki explorer resizer missing');
  assert(!knowledgeViewText.includes('wiki-navigator-search-panel'), 'duplicate navigator panel must be removed');
  assert(stylesText.includes('--wiki-explorer-width'), 'explorer width CSS variable missing');
  assert(
    /grid-template-columns:\s*var\(--wiki-explorer-width\)\s+minmax\(0,\s*1fr\)/.test(stylesText),
    'reader-first grid missing'
  );
  assert(knowledgeControllerText.includes('loadWikiTreeChildren'), 'wiki tree should load children on demand');
  assert(knowledgeControllerText.includes("loadWikiTreeChildren('wiki', 'wiki'"), 'wiki refresh should load only the wiki root tree');
  assert(knowledgeControllerText.includes("loadWikiTreeChildren('raw', 'raw'"), 'wiki refresh should load only the raw root tree');
  assert(rendererLacks(rendererSources, 'wikiListDocs({ limit: WIKI_LIST_REFRESH_LIMIT, includeBody: false })'), 'wiki refresh must not load every doc at startup');
  assert(rendererLacks(rendererSources, 'wikiListFolders({})'), 'wiki refresh must not scan all folders at startup');
  assert(ipcText.includes('WIKI_LIST_DOCS_LIMIT_MAX = 100000'), 'wiki list IPC should allow large Knowledge trees');
  assert(ipcText.includes("ipcMain.handle('wiki:list-tree-children'"), 'wiki IPC should expose lazy tree children');
  assert(ipcText.includes("ipcMain.handle('wiki:create-change-set'"), 'wiki IPC should expose manual reviewable change-set creation');
  assert(ipcText.includes("ipcMain.handle('wiki:move-and-update-doc'"), 'wiki IPC should expose atomic path-and-content edits');
  assert(ipcText.includes("includeBody: asBoolean(p, 'includeBody', false)"), 'wiki list IPC should default to metadata-only projection');
  assert(knowledgeTreeText.includes('renderLazyWikiTree'), 'wiki tree should render from lazy children cache');
  assert(knowledgeTreeText.includes('wikiTreeChildrenByPath'), 'wiki tree should cache loaded folder children by path');
  assert(
    rendererFunctionSource(rendererSources, 'wikiLazyTreeFolderExpanded')
      .includes('knowledgeState.wikiTreeCollapsedPaths[key] === false'),
    'wiki folders should stay collapsed unless explicitly expanded'
  );
  assert(knowledgeControllerText.includes('rehydrateExpandedWikiTreePaths'), 'full Wiki refresh should rehydrate every expanded folder path');
  assert(knowledgeTreeText.includes('rewriteWikiClientPathState'), 'folder rename and move should preserve selected and expanded descendant paths');
  assert(knowledgeTreeText.includes('removeWikiClientPathState'), 'folder delete should clear removed subtree state');
  assert(knowledgeControllerText.includes('refreshWikiStateAfterDocMove'), 'wiki folder moves should refresh only affected tree paths');
  assert(knowledgeTreeText.includes('wikiTreeRefreshPathsForDocMove'), 'wiki folder moves should compute affected parent paths');
  assert(knowledgeControllerText.includes("refresh: (out) => refreshWikiStateAfterDocMove(doc.path, out?.path || nextPath"), 'wiki move control should avoid full tree refresh');
  assert(knowledgeControllerText.includes('removeWikiDocPathFromState(oldPath)'), 'wiki move refresh should remove the stale old path from cached state');
  assert(knowledgeTreeText.includes('WIKI_LIST_FILTER_PAGE_LIMIT = 300'), 'wiki filter mode should page metadata list requests');
  assert(knowledgeControllerText.includes('loadWikiFilterDocs'), 'wiki filters should load metadata only when a filter is active');
  assert(knowledgeControllerText.includes('limit: pageLimit + 1'), 'wiki filters should request one extra row to detect more pages');
  assert(knowledgeControllerText.includes('offset: pageOffset'), 'wiki filters should pass a list-docs offset');
  assert(knowledgeControllerText.includes('hasMore: fetched.length > pageLimit'), 'wiki filters should track whether more rows are available');
  assert(knowledgeControllerText.includes('loadMoreWikiFilterDocs'), 'wiki filters should support incremental page loading');
  assert(knowledgeTreeText.includes('data-wiki-filter-load-more'), 'wiki filters should render a load-more sentinel row');
  assert(knowledgeControllerText.includes('sourceFilter: layerValue ==='), 'wiki filters should pass source filters to IPC');
  assert(knowledgeViewText.includes("if (filterActive) callbacks.ensureFilterDocs('wiki')"), 'wiki filters should trigger on-demand metadata loading');
  assert(
    rendererFunctionSource(rendererSources, 'wikiFilterModeActive')
      .includes("String(knowledgeState.wikiSortMode || 'sidebar') !== 'sidebar'"),
    'wiki sort mode should switch to filtered metadata results'
  );
  assert(ipcText.includes('WIKI_LIST_DOCS_LIMIT_MAX = 100000'), 'wiki IPC should cap list-docs requests at 100000');
  assert(ipcText.includes("category: asString(p, 'category'"), 'wiki IPC should accept category filters');
  assert(ipcText.includes("sourceFilter: asString(p, 'sourceFilter'"), 'wiki IPC should accept source filters');
  assert(knowledgeViewText.includes("selectedWikiDocForTab('wiki', rows)"), 'wiki render should reuse filtered rows when resolving selected doc');
  assert(knowledgeViewText.includes("selectedWikiDocForTab('raw', rows)"), 'raw render should reuse filtered rows when resolving selected doc');
  assert(rendererLacks(rendererSources, 'function wikiFolderChildDocCount'), 'wiki tree should not recount every folder by scanning wikiDocs');
  assert(knowledgeTreeText.includes('WIKI_TREE_NODE_PAGE_RENDER_LIMIT'), 'wiki tree should cap per-folder leaf rendering for large lists');
  assert(knowledgeTreeText.includes('WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT = 40'), 'wiki tree should keep the initial page compact');
  assert(knowledgeTreeText.includes('WIKI_TREE_NODE_PAGE_RENDER_LIMIT = 100'), 'wiki tree should load smaller follow-up pages');
  assert(knowledgeControllerText.includes('loadMoreWikiTreeDocs'), 'wiki tree should append more direct docs instead of showing a filter-only overflow note');
  assert(knowledgeTreeText.includes('handleKnowledgeTreeScroll'), 'wiki tree should trigger pagination from scroll position');
  assert(knowledgeTreeText.includes('data-wiki-tree-load-more'), 'wiki tree should render a load-more sentinel row');
  assert(knowledgeControllerText.includes('pageOffset: nextOffset'), 'wiki tree pagination should request the next page offset');
  assert(ipcText.includes('pageOffset: asNonNegativeInt'), 'wiki tree IPC should accept a non-negative page offset');
  assert(ipcText.includes('pageOffset'), 'wiki tree IPC should pass page offset to the store');
  assert(knowledgeTreeText.includes('page_offset'), 'wiki tree payload should retain page offset metadata');
  assert(rendererLacks(rendererSources, '검색이나 폴더 필터로 좁혀서 표시하세요.'), 'wiki tree should not ask the user to filter instead of scrolling');
  assert(rendererLacks(rendererSources, 'filter to narrow'), 'wiki tree should not render filter-only overflow copy');
  const treeNodeBlock = rendererFunctionSource(rendererSources, 'renderWikiTreeNode');
  assert(!treeNodeBlock.includes('childDocCount > 0 ?'), 'folder delete should be available for folders with child docs');
  assert(knowledgeTreeText.includes('function renderWikiTreeFolderActions'), 'folder tree should expose an accessible action menu');
  assert(knowledgeTreeText.includes('data-wiki-delete-folder'), 'folder tree should expose folder delete buttons');
  assert(knowledgeTreeText.includes('data-wiki-move-folder'), 'folder tree should expose folder move buttons');
  assert(knowledgeTreeText.includes('data-wiki-reorder-doc'), 'Wiki document action menu should expose ordering controls');
  assert(knowledgeTreeText.includes('wiki-tree-action-popover'), 'Wiki tree rows should group secondary operations in a labeled menu');
  assert(knowledgeTreeText.includes('renderWikiFolderDraftPanel'), 'wiki folder actions should render an inline draft panel');
  assert(knowledgeTreeText.includes('renderWikiFolderMovePanel'), 'wiki folder move should render an inline move panel');
  assert(knowledgeControllerText.includes('wikiBulkMoveDocs'), 'wiki bulk move should be callable from renderer');
  assert(knowledgeControllerText.includes('refreshWikiStateAfterDocBulkMove'), 'wiki bulk move should avoid a broad refresh path');
  assert(knowledgeControllerText.includes('wikiBulkDeleteDocs'), 'wiki bulk delete should be callable from renderer');
  assert(knowledgeTreeText.includes('data-wiki-bulk-delete'), 'wiki bulk delete should be exposed from the selection bar');
  assert(knowledgeControllerText.includes('refreshWikiStateAfterDocBulkDelete'), 'wiki bulk delete should avoid a broad refresh path');
  assert(rendererLacks(rendererSources, "return ['wiki', 'index'];"), 'wiki tree should not reserve a generated index page');
  assert(rendererLacks(rendererSources, ".replace(/^wiki\\//, '')"), 'wiki tree should not split wiki docs into a duplicate sources root');
  const navigatorFiltersBlock = rendererFunctionSource(rendererSources, 'renderWikiNavigatorFilters');
  assert(navigatorFiltersBlock.includes('wikiSourceFilter'), 'wiki source-linked filter missing');
  assert(navigatorFiltersBlock.includes('wikiSearchScope'), 'wiki title/tag search scope missing');
  assert(navigatorFiltersBlock.includes('wikiSortMode'), 'wiki sort mode missing');
  assert(navigatorFiltersBlock.includes('data-wiki-filter-tag'), 'wiki tag filter action missing');
  assert(knowledgeViewText.includes('renderWikiReadDetail'), 'wiki read detail layout missing');
  assert(knowledgeViewText.includes('renderWikiDocContextPanel'), 'wiki context renderer missing');
  assert(knowledgeViewText.includes('renderWikiDocContextSection'), 'wiki context sections missing');
  assert(knowledgeLayoutText.includes('toggleDocumentInfo'), 'single document-info toggle missing');
  assert(knowledgeLayoutText.includes('closeOverlays'), 'overlay close API missing');
  assert(knowledgeViewText.includes('renderWikiDocumentInfoDrawer'), 'document-info drawer renderer missing');
  assert(!knowledgeViewText.includes('renderWikiSourceDrawer'), 'legacy Source drawer must be removed');
  assert(!knowledgeViewText.includes('renderWikiOutlineDrawer'), 'legacy outline drawer must be removed');
  assert(!knowledgeStylesText.includes('.wiki-page-markdown-section .markdown-viewer td'), 'Wiki table body should not override the shared Markdown table design');
  assert(markdownStylesText.includes('.markdown-viewer th,') && markdownStylesText.includes('.markdown-viewer td'), 'shared Markdown table design missing');
  assert(knowledgeViewText.includes('wiki-reader-more-actions'), 'secondary Wiki management actions should be grouped');
  assert(knowledgeViewText.includes('자동 반영되지 않습니다'), 'manual freshness copy missing');
  const readerLayoutCss = stylesText.match(/\.wiki-page-detail-layout\s*\{([^}]*)\}/)?.[1] || '';
  assert(!/grid-template-columns:[^;]*repeat\(3/.test(readerLayoutCss), 'reader must not reserve three permanent columns');
  assert(knowledgeViewText.includes('data-wiki-open-source'), 'wiki detail should navigate back to linked source');
  assert(knowledgeEditorText.includes('data-wiki-open-linked-wiki'), 'source detail should navigate to linked wiki page');
  assert(knowledgeEditorText.includes('data-wiki-linked-page-select'), 'source detail should provide linked wiki dropdown when multiple wiki pages exist');
  assert(rendererLacks(rendererSources, 'WIKI_PAGE_TEMPLATES'), 'direct wiki templates should be removed');
  assert(rendererLacks(rendererSources, 'renderWikiTemplatePicker'), 'direct wiki create flow should be removed');
  assert(rendererLacks(rendererSources, 'wikiDetailSourcePath'), 'wiki source link selection should not exist outside source flow');
  assert(knowledgeViewText.includes('wiki-page-detail-layout'), 'wiki detail should use reader plus inspector layout');
  assert(knowledgeViewText.includes('wiki-context-panel'), 'wiki detail context class missing');
  const pageTitleBlock = rendererFunctionSource(rendererSources, 'wikiPageDisplayTitle');
  assert(pageTitleBlock.includes('if (title) return title;'), 'wiki page tree title should use the record title before deriving fallbacks');
  assert(!pageTitleBlock.includes('!wikiTitleLooksLikeFileName(row, title)'), 'wiki page title must not reject record titles that look like paths or filenames');
  const sourceTitleBlock = rendererFunctionSource(rendererSources, 'wikiSourceDisplayTitle');
  assert(sourceTitleBlock.includes('if (title) return title;'), 'raw source tree title should use the record title before deriving fallbacks');
  assert(!sourceTitleBlock.includes('!wikiRawTitleLooksLikeFileName(row)'), 'raw source title must not reject record titles that look like paths or filenames');
  const treeTitleBlock = rendererFunctionSource(rendererSources, 'wikiTreeLeafTitle');
  assert(treeTitleBlock.includes("const title = String(row?.title || '').trim();"), 'wiki tree should use the stored title as its primary label');
  assert(treeTitleBlock.includes("pathLeaf(row?.path || '')"), 'wiki tree should fall back to the path leaf when title metadata is missing');
  for (const forbiddenFallback of ['summary', 'body_markdown', 'firstBodyLine', 'wikiPageDisplayTitle', 'wikiSourceDisplayTitle']) {
    assert(!treeTitleBlock.includes(forbiddenFallback), `wiki tree title should not fall back to document prose: ${forbiddenFallback}`);
  }
  const strictTreeLeafBlock = rendererFunctionSource(rendererSources, 'renderWikiTreeLeaf');
  assert(strictTreeLeafBlock.includes('<strong>${escapeHtml(title)}</strong>'), 'wiki tree row should display the strict title');
  for (const clutter of ['wiki-tree-status-row', 'renderWikiFreshnessBadge', 'renderWikiManagementBadge', 'sourceCount', 'wiki-tree-page-badge']) {
    assert(!strictTreeLeafBlock.includes(clutter), `wiki tree row should omit secondary clutter: ${clutter}`);
  }
  const directDraftBlock = rendererFunctionSource(rendererSources, 'wikiDirectCreateDraftFromSource');
  assert(directDraftBlock.includes("const explicitTitle = String(raw?.title || '').trim();"), 'direct wiki add should preserve the raw source title entered by the user');
  assert(directDraftBlock.includes('const title = explicitTitle ||'), 'direct wiki add should prefer the explicit raw title before display fallbacks');
  const directActionStart = bindKnowledgeEventsSource.indexOf("const wikiDirectPageFromSourceButton = event.target.closest('[data-wiki-direct-page-from-source]')");
  const directActionEnd = bindKnowledgeEventsSource.indexOf("const wikiEditDocButton = event.target.closest", directActionStart);
  assert(directActionStart >= 0 && directActionEnd > directActionStart, 'direct Source promotion handler missing');
  const directActionBlock = rendererFunctionSource(rendererSources, 'createWikiChangeSetFromSource');
  assert(directActionBlock.includes('wikiCreateChangeSet'), 'direct Source promotion must create a reviewable change set');
  assert(!directActionBlock.includes('wikiCreateDoc(') && !directActionBlock.includes('wikiUpdateDoc('), 'direct Source promotion must not publish Wiki immediately');
  const readDetailBlock = rendererFunctionSource(rendererSources, 'renderWikiReadDetail');
  assert(!readDetailBlock.includes('renderWikiDocContextPanel(doc)'), 'wiki reader must not keep Source context inline');
  const readerUtilityBlock = rendererFunctionSource(rendererSources, 'renderWikiReaderUtility');
  const knowledgeWorkbenchBlock = rendererFunctionSource(rendererSources, 'renderWikiKnowledgeWorkbench');
  assert(knowledgeWorkbenchBlock.includes('utility.innerHTML = renderWikiReaderUtility(selected)'), 'wiki reader should render context in the utility rail');
  assert(readerUtilityBlock.includes("tabButton('outline'") && readerUtilityBlock.includes("tabButton('sources'") && readerUtilityBlock.includes("tabButton('related'"), 'wiki reader utility should expose outline, sources, and related Wiki tabs');
  assert(readerUtilityBlock.includes('knowledge-source-evidence-list'), 'wiki reader utility should retain source evidence');
  assert(readDetailBlock.includes('renderWikiReaderBreadcrumb(doc)') && knowledgeViewText.includes('wiki-reader-breadcrumb'), 'wiki read detail should expose the reference document breadcrumb');
  assert(!readDetailBlock.includes('knowledge-markdown-head'), 'wiki read detail should not render a redundant markdown label row');
  assert(!readDetailBlock.includes('wiki-page-command-strip'), 'wiki read detail should not render a standalone management strip');
  assert(
    readDetailBlock.includes('wiki-page-header-badges') && readDetailBlock.includes('${statusHtml}${favoriteActionHtml}${editActionHtml}${actionsHtml}'),
    'wiki read detail should keep Favorite and Edit in the right header group'
  );
  assert(/#view-knowledge \.wiki-reader-content[^}]*\{[^}]*width:\s*auto;/.test(knowledgeStylesText), 'wiki reader should use the full reference reading surface');
  assert(knowledgeViewText.includes('knowledge-context-tabs'), 'wiki context utility should expose tabbed navigation');
  assert(knowledgeViewText.includes('wikiCategoryFilter'), 'wiki category filter missing');
  assert(knowledgeViewText.includes('wikiDetailCategory'), 'wiki category editor missing');
  assert(knowledgeViewText.includes('wikiDetailSortOrder'), 'wiki sidebar order editor missing');
  assert(knowledgeViewText.includes('wikiDetailType'), 'wiki type editor missing');
  assertIncludesAny(knowledgeReviewText, ['renderWikiChangeSet', 'renderWikiChangeReview', 'wiki-change-set-review'], 'change-set diff/review renderer missing');
  assert(rendererLacks(rendererSources, 'renderWikiQueryPanel'), 'query panel should be folded into Workspace, not Knowledge');
  assertIncludesAny(knowledgeViewText, ['renderWikiLintPanel', 'renderWikiLintFindings', 'wiki-lint'], 'lint finding renderer missing');
  assert(rendererLacks(rendererSources, 'adminWikiSystemPanel'), 'unused schema/log system panel should not live in Admin');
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
  const ragTracePreludeBlock = rendererFunctionSource(rendererSources, 'ragTraceTimingParts');
  for (const label of ['검색전', '검색후', 'Graph', 'Map', 'Budget', 'Pack', 'Compact', 'Repack', 'Trace', 'Inject', 'Worker']) {
    assert(ragTracePreludeBlock.includes(label), `RAG trace prelude should display ${label} timing`);
  }
  const renderMessagesBlock = rendererFunctionSource(rendererSources, 'renderMessages');
  assert(renderMessagesBlock.includes('${agenticPrelude(msg)}${citationAuditPrelude(msg)}'), 'message renderer should retain the citation audit alongside agent activity');
  assert(!renderMessagesBlock.includes('${ragTracePrelude(msg)}'), 'message renderer should not duplicate RAG timing outside the citation audit');
  const citationAuditPreludeBlock = rendererDeclarationSources(rendererSources, [
    'citationAuditTimingParts',
    'citationAuditPrelude'
  ]);
  assert(citationAuditPreludeBlock.includes('ragSearchTimings'), 'citation audit prelude should read RAG search timings');
  assert(citationAuditPreludeBlock.includes('function citationAuditPrelude'), 'citation audit prelude renderer missing');
  assert(citationAuditPreludeBlock.includes('BM25'), 'citation audit prelude should display BM25 timing');
  assert(citationAuditPreludeBlock.includes('ANN'), 'citation audit prelude should display ANN search timing');
  assert(citationAuditPreludeBlock.includes('RRF'), 'citation audit prelude should display RRF fusion timing');
  assert(citationAuditPreludeBlock.includes('Fetch'), 'citation audit prelude should display LanceDB fetch timing');
  assert(!citationAuditPreludeBlock.includes('Rerank'), 'citation audit prelude should not display rerank timing');
  assert(rendererFunctionSource(rendererSources, 'parseContextCapacityError').includes('function parseContextCapacityError'), 'workspace chat should parse 400/413 context capacity errors');
  assert(chatControllerText.includes('compact_on_context_error'), 'workspace chat should request RAG compaction only after context capacity errors');
  assert(chatControllerText.includes('context_error: contextCapacityError'), 'workspace chat should pass parsed context limit to RAG prepare');
  assert(rendererFunctionSource(rendererSources, 'parseContextCapacityError').includes('![400, 413].includes(status)'), 'workspace chat should not compact for non-400/413 errors');
  const ragWorkerText = fs.readFileSync(path.join(repoRoot, 'src', 'workers', 'ragWorker.ts'), 'utf8');
  assert(ragWorkerText.includes('normalizeContextError(payload.contextError)'), 'RAG worker should accept renderer context-capacity error metadata');
  assert(ragWorkerText.includes('modelProfileWithContextLimit(modelProfile'), 'RAG worker should size budgets from the upstream-reported context limit');
  assert(ragWorkerText.includes("compaction_strategy: 'context_error_retry'"), 'RAG worker should mark context-error retry compaction in trace');
  assert(ragWorkerText.includes('compaction_estimated_input_tokens'), 'RAG worker should report estimated retry input tokens');
  assert(markdownViewerText.includes('className="mermaid-error"'), 'Mermaid errors should render in the diagram stage');
  assert(markdownBundleText.includes('renderMarkdown'), 'shared markdown document renderer bundle is stale');
  const setKnowledgeDetailHtmlBlock = rendererFunctionSource(rendererSources, 'setKnowledgeDetailHtml');
  const unmountKnowledgeMarkdownBlock = rendererFunctionSource(rendererSources, 'unmountWikiMarkdownHosts');
  const renderWikiMarkdownHostsBlock = rendererFunctionSource(rendererSources, 'renderWikiMarkdownHosts');
  const unmountBeforeReplace = setKnowledgeDetailHtmlBlock.indexOf('unmountWikiMarkdownHosts(detail);');
  const detailReplacement = setKnowledgeDetailHtmlBlock.indexOf('detail.innerHTML = html;');
  const renderAfterReplace = setKnowledgeDetailHtmlBlock.indexOf('renderWikiMarkdownHosts(detail);');
  assert(unmountBeforeReplace >= 0, 'wiki detail replacement must unmount existing Markdown hosts');
  assert(detailReplacement > unmountBeforeReplace, 'wiki detail replacement must occur after Markdown unmount');
  assert(renderAfterReplace > detailReplacement, 'wiki detail Markdown hosts must mount after HTML replacement');
  assert(unmountKnowledgeMarkdownBlock.includes('window.ChatMarkdownViewer.unmountMarkdown(host);'), 'wiki detail unmount helper must own Markdown unmount');
  assert(renderWikiMarkdownHostsBlock.includes("root.querySelectorAll('[data-wiki-markdown-doc]')"), 'wiki document markdown mount point missing');
  assert(renderWikiMarkdownHostsBlock.includes('window.ChatMarkdownViewer.renderMarkdown(host, {'), 'wiki detail must use shared markdown renderer');
  assert(renderWikiMarkdownHostsBlock.includes('content: markdown'), 'wiki detail Markdown renderer must receive document content');
  assert(renderWikiMarkdownHostsBlock.includes("emptyText: '본문이 없습니다.'"), 'wiki detail Markdown renderer must retain empty copy');
  assert(renderWikiMarkdownHostsBlock.includes('citations: buildMarkdownCitationMap(markdown)'), 'wiki detail Markdown renderer must retain citation mapping');
  assert(renderWikiMarkdownHostsBlock.includes("messageKey: String(doc?.path || host.dataset.wikiMarkdownDoc || 'wiki-doc')"), 'wiki detail Markdown renderer must retain stable document mount keys');
  assert(renderWikiMarkdownHostsBlock.includes("root.querySelectorAll('[data-wiki-change-set-preview]')"), 'change-set Markdown preview mount point missing');
  assert(renderWikiMarkdownHostsBlock.includes('review.renderChangeSetPreview(host);'), 'change-set Markdown preview must remain review-owned');
  assert(chatMessagesText.includes('modalCard.focus({ preventScroll: true });'), 'citation modal focus should not move the underlying markdown scroll position');
  assert(rendererLacks(rendererSources, "modal.dataset.chatCitationClose = 'backdrop'"), 'citation modal should not close from backdrop clicks');
  assert(rendererLacks(rendererSources, "if (event.key === 'Escape') closeChatCitationModal();"), 'citation modal should not close from Escape');
  assert(knowledgeEditorText.includes('LLM으로 Wiki 생성'), 'raw source materialize button should be explicitly named');
  assert(knowledgeControllerText.includes('기본 설정으로 Wiki를 생성 중입니다'), 'raw source materialize should show immediate default-generation progress');
  const materializeReviewBlock = rendererFunctionSource(rendererSources, 'renderWikiMaterializeChangeSetReview');
  const legacyCoverageReviewBlock = rendererFunctionSource(rendererSources, 'renderWikiLegacyCoverageReview');
  const legacyChangeSetReviewBlock = rendererFunctionSource(rendererSources, 'renderWikiLegacyChangeSetReview');
  const changeSetReviewBlock = rendererFunctionSource(rendererSources, 'renderWikiChangeSetReview');
  const collectChangeSetDraftBlock = rendererFunctionSource(rendererSources, 'collectWikiChangeSetDraft');
  assert(materializeReviewBlock.includes('원본 반영 검사'), 'materialize review should expose source coverage before apply');
  assert(materializeReviewBlock.includes('data-wiki-change-set-editor="${'), 'materialize review should expose one editable draft');
  assert(materializeReviewBlock.includes('data-wiki-change-set-preview="${'), 'materialize review should render a Markdown preview');
  assert(knowledgeControllerText.includes('collectWikiChangeSetDraft'), 'apply should collect reviewed draft fields');
  assert(knowledgeControllerText.includes("addData.rememberChangeSetResult(changeSet.id, 'applied', appliedPaths)"), 'data-add apply must preserve applied result paths before cleanup');
  assert(knowledgeControllerText.includes("addData.rememberChangeSetResult(changeSet.id, 'rejected', [])"), 'data-add reject must preserve a terminal result before cleanup');
  assert(bindKnowledgeEventsSource.includes('function synchronizeAddDataChangeSetResult()'), 'data-add reviews must synchronize only after every change set is terminal');
  assert(bindKnowledgeEventsSource.includes("new Set(['applied', 'rejected'])"), 'conflict must remain non-terminal in data-add review');
  assert(bindKnowledgeEventsSource.includes('Promise.resolve(applyWikiChangeSet(id)).then(() => {'), 'data-add apply must synchronize after the existing apply promise settles');
  assert(bindKnowledgeEventsSource.includes('Promise.resolve(rejectWikiChangeSet(id)).then(() => {'), 'data-add reject must synchronize after the existing reject promise settles');
  assert(legacyChangeSetReviewBlock.includes('function renderWikiLegacyChangeSetReview'), 'direct, AI, and multi-item sets should retain the legacy review renderer');
  assert(changeSetReviewBlock.includes('isSingleMaterializeChangeSet(changeSet)'), 'editable review must be scoped to a single materialize change set');
  assert(legacyChangeSetReviewBlock.includes('data-wiki-change-set-include="${'), 'legacy review should retain per-item selection');
  assert(collectChangeSetDraftBlock.includes('rememberMaterializeDraft'), 'materialize review inputs should persist draft state before rerender');
  assert(
    knowledgeEditorText.includes('reviewHasDirtyDrafts(state.wikiMaterializeDraftsById)')
      && eventsSource.includes("confirmKnowledgeNavigation('', { force: true, beforeUnload: true })"),
    'materialize review edits should participate in unload protection'
  );
  assert(!materializeReviewBlock.includes('data-wiki-change-set-include="${'), 'single materialize review must not expose item selection');
  assert(!materializeReviewBlock.includes('data-wiki-coverage-omission="${'), 'single materialize omissions must remain advisory');
  assert(legacyCoverageReviewBlock.includes('data-wiki-coverage-omission="${'), 'legacy coverage review should retain omission approval');
  assert(knowledgeStylesText.includes('.wiki-coverage-review'), 'source coverage review should have a dedicated visual surface');
  assert(knowledgeStylesText.includes('.wiki-coverage-auto-omission'), 'automatic source omissions should remain readable');
  assert(knowledgeControllerText.includes('return withUiBusy(async () => {'), 'wiki actions should keep the busy cursor active while awaiting IPC');
  assert(bindKnowledgeEventsSource.includes('void withUiBusy(async () => {'), 'LLM materialize should use the busy cursor while running');
  assert(rendererFilesContaining(rendererSources, 'savedModelMissing').length > 0, 'Admin model catalog should keep unavailable saved default model visible');
  assert(rendererFilesContaining(rendererSources, '현재 모델 목록에 없습니다').length > 0, 'Admin model catalog should warn when saved default model is unavailable');
  assert(knowledgeControllerText.includes('materialize_llm_model_not_found'), 'materialize model-not-found errors should get a targeted message');
  assert(rendererLacks(rendererSources, 'function renderWikiDocList'), 'unused wiki document list renderer should be removed');
  assert(rendererLacks(rendererSources, 'function wikiSourceListTitle'), 'unused raw source list title helper should be removed');
  const treeLeafBlock = rendererFunctionSource(rendererSources, 'renderWikiTreeLeaf');
  assert(!treeLeafBlock.includes('data-wiki-materialize'), 'raw source materialize button should not appear in the left tree');
  assert(treeLeafBlock.includes('wikiTreeLeafTitle(row)'), 'wiki tree rows should use compact display titles');
  assert(!treeLeafBlock.includes('wikiTreeDisplayPath(row)'), 'wiki tree rows should not render visible path/file metadata');
  const sourceActionStripBlock = rendererFunctionSource(rendererSources, 'renderWikiDocActionStrip');
  assert(sourceActionStripBlock.includes('wiki_link_count'), 'raw source detail should expose whether the source has been added to wiki');
  assert(sourceActionStripBlock.includes('Wiki 추가됨'), 'raw source detail should show a wiki-added badge');
  const sourceDirtyUiBlock = rendererFunctionSource(rendererSources, 'syncWikiSourceDirtyUi');
  assertIncludesAny(sourceDirtyUiBlock, ['저장하고 연결 Wiki 갱신', '저장하고 Wiki 갱신'], 'linked source primary action should save and refresh Wiki');
  assertIncludesAny(sourceDirtyUiBlock, ['저장하고 Wiki 초안 만들기', '저장하고 Wiki 변경안 만들기'], 'unlinked source primary action should save and create a Wiki draft');
  assert(knowledgeViewText.includes('AI로 수정'), 'Wiki detail should expose AI-assisted editing');
  assertIncludesAny(knowledgeViewText, ['직접 편집', '수정'], 'Wiki detail should expose direct editing');
  assert(knowledgeViewText.includes('변경 검토'), 'change sets should be presented as a review step');
  assertIncludesAny(
    rendererDeclarationSource(rendererSources, 'KNOWLEDGE_FRESHNESS_META'),
    ['최신', '갱신 필요'],
    'freshness badge should expose user-facing state copy'
  );
  assertIncludesAny(knowledgeViewText, ['Revision', '리비전', '버전 기록', '변경 이력'], 'Wiki detail should expose revision history');
  assert(!knowledgeViewText.includes('data-wiki-restore-revision'), 'revision restore action must not be exposed');
  assertIncludesAny(knowledgeViewText, ['Lint', 'lint', '지식 점검'], 'Knowledge UI should expose lint findings');
  assert(chatWikiDraftText.includes("event.target.closest('[data-chat-wiki-draft-save]')"), 'Chat filing should require an explicit save action');
  assert(chatWikiDraftText.includes('검토한 내용으로 Wiki 저장'), 'Chat filing should require a reviewed draft save');
  assert(chatMessagesText.includes('data.chatSourceStrip') || chatMessagesText.includes('dataset.chatSourceStrip'), 'Chat answers should mount a compact source strip for RAG citations');
  const chatCitationFilterBlock = rendererDeclarationSources(rendererSources, [
    'usedRagCitationIds',
    'buildRagCitationMap'
  ]);
  assert(chatCitationFilterBlock.includes('const usedIds = usedRagCitationIds(markdown);'), 'Chat citation map should derive used IDs from the answer');
  assert(chatCitationFilterBlock.includes('!usedIds.has(citationId)'), 'Chat citation map should exclude retrieved but unused sources');
  assert(chatMessagesText.includes('buildRagCitationMap(messageRagTrace(message), message?.content)'), 'Chat source strips and Wiki drafts should filter citations against answer content');
  assert(chatMessagesText.includes('buildRagCitationMap(ragTrace, msg.content)'), 'Chat markdown should receive only citations used by the answer');
  const wikiCitationPathBlock = rendererFunctionSource(rendererSources, 'wikiPathFromCitation');
  assert(wikiCitationPathBlock.includes("if (sourceUri) return '';"), 'non-Wiki MCP citations must not be treated as Wiki paths');
  assert(chatCitationFilterBlock.includes('mcp_server_id'), 'Chat citation metadata should retain the MCP server id');
  assert(chatMessagesText.includes("startsWith('mcp://')"), 'MCP citation chips should expose a safe metadata view');
  const buildCitationMap = new Function(`${rendererDeclarationSources(rendererSources, [
    'normalizeRagCitationId',
    'usedRagCitationIds',
    'wikiPathFromCitation',
    'buildRagCitationMap'
  ])}\nreturn buildRagCitationMap;`)();
  const citationTrace = {
    included_hits: [
      { citation_id: 'D1', source_uri: 'wiki:wiki/one.md', title: 'One' },
      { citation_id: 'D2', source_uri: 'wiki:wiki/two.md', title: 'Two' },
      { citation_id: 'D3', source_uri: 'wiki:wiki/three.md', title: 'Three' }
    ]
  };
  assert(
    Object.keys(buildCitationMap(citationTrace, 'Used [D1] and 【D3】. Retrieved D2 was not cited.')).join(',') === 'D1,D3',
    'Chat citation map should contain only bracket-cited trace sources'
  );
  assert(
    Object.keys(buildCitationMap(citationTrace, 'No citation was used.')).length === 0,
    'Chat citation map should stay empty when the answer uses no source'
  );
  const messageCardStart = markdownViewerText.indexOf('function MessageCardBase');
  const messageCardEnd = markdownViewerText.indexOf('const MessageCard =', messageCardStart);
  const messageCardBlock = markdownViewerText.slice(messageCardStart, messageCardEnd);
  assert((messageCardBlock.match(/<CopyButton\s+text=\{copyContent\}/g) || []).length === 1, 'each chat message should expose one copy action');
  const docDetailBlock = rendererFunctionSource(rendererSources, 'renderWikiDocDetail');
  assert(docDetailBlock.includes("createMode || raw ? '' : renderWikiDocRelations(currentDoc)"), 'raw source detail should not show links/backlinks');
  assert(docDetailBlock.includes('const showDocMetaFields = !raw || editable || createMode;'), 'raw source read mode should hide db metadata fields');
  assert(docDetailBlock.includes('raw ? wikiSourceDisplayTitle(currentDoc)'), 'raw source detail should not fall back to path filenames');
  assert(docDetailBlock.includes('renderWikiSourceReadHeader(currentDoc)'), 'raw source title should be emphasized above the body');
  assert(docDetailBlock.includes('const rawReadLayoutHtml = rawReadMode && !sourceSplit'), 'raw source read mode should have a dedicated layout');
  assert(docDetailBlock.includes('rawReadMode ? \'\''), 'raw source read mode should not render the generic topbar shell');
  assert(docDetailBlock.includes('wiki-source-body-content'), 'raw source read body should keep title and body in a stable layout');
  assert(!docDetailBlock.includes("raw ? 'RAW SOURCE'"), 'raw source detail should not show RAW SOURCE top pill');
  assert(!docDetailBlock.includes("raw ? 'SOURCE'"), 'raw source detail should not show SOURCE eyebrow');
  assertIncludesAny(knowledgeViewText, ['wiki-source-split-editor', 'wiki-change-set-review'], 'raw source materialize flow should expose source and change review');
  assert(sourceActionStripBlock.includes('wiki-source-command-strip'), 'raw source command strip should not share a row with the source title');
  assert(knowledgeViewText.includes("const materializing = raw && !createMode && Boolean(currentPath)"), 'raw source create mode should not look like materializing');
  assertIncludesAny(knowledgeViewText, ['sourceSplit', 'wiki-change-set-review'], 'raw source should show materialize/change-set review state');
  assert(knowledgeEditorText.includes('function wikiRawSourceLimitChars'), 'raw source editor should read the raw body size limit from config');
  assert(knowledgeEditorText.includes('state.configSnapshot?.applied?.wiki?.maxRawSourceChars'), 'raw source editor should read the applied raw source limit setting');
  assert(knowledgeEditorText.includes('function renderWikiRawBodySizeMeter'), 'raw source editor should render the body size meter');
  assert(bindKnowledgeEventsSource.includes('updateWikiRawBodySizeMeter(event.target);'), 'raw source body size meter should update while typing');
  const docBodyBlock = rendererFunctionSource(rendererSources, 'renderWikiDocBody');
  assert(docBodyBlock.includes('if (editable)'), 'Source body editing should be explicit');
  assert(docBodyBlock.includes('id="wikiDetailBody"') && docBodyBlock.includes('${esc(bodyMarkdown)}'), 'Source edit form should expose an escaped body textarea');
  assert(knowledgeViewText.includes('wiki-raw-detail-card'), 'raw source detail should keep the source scroll surface');
  assert(knowledgeReviewText.includes('function resetToRawSourceDetail'), 'raw source actions should reset back to the source detail view');
  assert(knowledgeControllerText.includes('resetToRawSourceDetail(docPath);'), 'LLM materialize should clear stale source action state before starting');
  assert(knowledgeControllerText.includes('resetToRawSourceDetail(raw.path);'), 'direct wiki change-set flow should return to the refreshed raw source detail view');
  assert(knowledgeControllerText.includes('wikiCreateChangeSet'), 'direct Source promotion should create a reviewable change set');
  assert(knowledgeControllerText.includes('expectedSourceRevision'), 'Source saves should use optimistic revision protection');
  assert(chatWikiDraftText.includes('sourceRevision: source.sourceRevision || 1'), 'Chat filing should preserve Source revision provenance');
  assert(knowledgeEditorText.includes('function wikiEditorFormIsDirty'), 'Wiki edit forms should protect unsaved metadata and body changes');
  assert(rendererFilesContaining(rendererSources, 'adminWikiIncludeNeedsRefreshInRag').length > 0, 'Admin should expose an explicit stale-Wiki RAG opt-in');
  assert(stylesText.includes('min-height: 180px'), 'Knowledge tree should retain a usable minimum height');
  assert(rendererLacks(rendererSources, 'wikiRawMarkdownForDisplay'), 'raw source should not use a read-only markdown renderer transform');
  assert(rendererLacks(rendererSources, 'wiki-raw-markdown-section'), 'raw source should not mount the markdown renderer in read mode');
  assert(rendererLacks(rendererSources, '작업을 실행하면 상태가 여기에 표시됩니다.'), 'Knowledge status notice should not reserve space before a real message');
  assert(knowledgeViewText.includes('class="knowledge-status-panel hidden" hidden'), 'Knowledge status panel should start hidden');
  assert(/\.knowledge-detail-host\s*\{[\s\S]*grid-row:\s*2;/.test(stylesText), 'Knowledge detail host should stay in the flexible grid row when status is hidden');
  assert(stylesText.includes('.knowledge-ops-board:empty,'), 'empty Knowledge ops board should collapse');
  assert(stylesText.includes('.wiki-tree-page-copy strong,'), 'tree row titles should ellipsize instead of overflowing');
  assert(/\.wiki-tree-folder-head,\s*[\s\S]*?min-height:\s*34px;/.test(knowledgeStylesText), 'wiki tree rows should use compact vertical density');
  assert(/\.wiki-tree-action-menu\s*>\s*summary\s*\{[\s\S]*?width:\s*28px;/.test(knowledgeStylesText), 'wiki tree secondary actions should use a compact icon trigger');
  assert(/\.wiki-tree-page-shell\s*>\s*\.wiki-tree-action-menu,[\s\S]*?opacity:\s*0;/.test(knowledgeStylesText), 'wiki tree action menus should stay quiet until hover or focus');
  assert(knowledgeTreeText.includes('class="wiki-tree-more-icon"'), 'wiki tree action menus should use an icon instead of repeated management text');
  assert(knowledgeEditorText.includes("'(max-width: 760px)'"), 'Knowledge stack mode should be limited to narrow screens');
  assert(knowledgeEditorText.includes("'(min-width: 761px) and (max-width: 899px)'"), 'Knowledge explorer drawer mode should cover compact desktop screens');
  assert(/\.wiki-page-markdown-section\s*\{[\s\S]*?height:\s*auto;[\s\S]*?overflow:\s*visible;/.test(knowledgeStylesText), 'wiki markdown section should not create a nested scroll surface');
  assert(/\.wiki-page-markdown-section\s+\.wiki-markdown-render-host\s*\{[\s\S]*?height:\s*auto;[\s\S]*?overflow:\s*visible;/.test(knowledgeStylesText), 'wiki markdown host should retain the page scroll surface');
  assert(!/\.wiki-page-markdown-section[\s\S]*--chat-prose-(?:size|line-height):/.test(knowledgeStylesText), 'wiki markdown host should not override shared responsive typography');
  assert(/\.wiki-page-main\s*\{[\s\S]*?display:\s*block;[\s\S]*?min-height:\s*100%;[\s\S]*?overflow:\s*visible;/.test(knowledgeStylesText), 'wiki reader content should grow in normal document flow instead of clipping long markdown');
  assert(/\.wiki-page-detail-layout\s*\{[\s\S]*?overflow-y:\s*auto;[\s\S]*?scrollbar-gutter:\s*stable;/.test(knowledgeStylesText), 'wiki reader should expose one stable outer vertical scrollbar');
  assert(knowledgeStylesText.includes('.wiki-page-detail-layout::-webkit-scrollbar-thumb'), 'wiki reader should render a visible Chromium scrollbar thumb');
  for (const selector of ['.markdown-viewer h1', '.markdown-blockquote', '.markdown-code-shell', '.markdown-viewer table']) {
    assert(markdownStylesText.includes(selector), `shared markdown polish missing: ${selector}`);
    assert(!knowledgeStylesText.includes(`.wiki-page-markdown-section ${selector}`), `wiki markdown should not fork shared styling: ${selector}`);
  }
  assert(stylesText.includes('.wiki-raw-body-panel'), 'raw source body should use a dedicated full-height panel');
  assert(stylesText.includes('.wiki-body-size-meter'), 'raw source body should style the size meter under the editor');
  assert(/\.wiki-raw-body-panel\s*\{[\s\S]*grid-template-rows:\s*auto minmax\(0,\s*1fr\) auto;/.test(stylesText), 'raw source body panel should reserve a bottom row for the size meter');
  assert(/\.wiki-source-body-content\s*\{[\s\S]*grid-template-rows:\s*auto auto minmax\(0,\s*1fr\);/.test(stylesText), 'raw source detail should assign the flexible row to the body editor');
  assert(/\.wiki-navigator-stack,[\s\S]*\.wiki-source-stack[\s\S]*display:\s*flex;[\s\S]*flex-direction:\s*column;/.test(stylesText), 'Knowledge sidebars should use a flexible tree-centered column');
  assert(stylesText.includes('.wiki-source-stack .wiki-raw-composer'), 'raw source toolbar should use compact sidebar chrome');
  assert(knowledgeViewText.includes('renderSourceExplorer'), 'raw source search panel should use the compact source explorer');
  assert(knowledgeViewText.includes('wiki-explorer-head'), 'wiki navigator should use the integrated explorer header');
  assert(knowledgeViewText.includes('renderWikiExplorer'), 'wiki explorer should be rendered by the compact explorer helper');
  assert(knowledgeViewText.includes('renderWikiSearchResults'), 'Wiki search should replace the explorer tree with direct results');
  assert(knowledgeViewText.includes('data-wiki-search-result'), 'Wiki search result rows should be selectable');
  assert(bindKnowledgeEventsSource.includes("event.target.matches?.('[data-wiki-search-input]')"), 'both Wiki search inputs should share keyboard result navigation');
  const wikiSearchInputStart = bindKnowledgeEventsSource.indexOf('const wikiStateKey = wikiFieldMap[event.target.id];');
  const wikiSearchInputEnd = bindKnowledgeEventsSource.indexOf("host.addEventListener('change'", wikiSearchInputStart);
  const wikiSearchInputBlock = bindKnowledgeEventsSource.slice(wikiSearchInputStart, wikiSearchInputEnd);
  assert(bindKnowledgeEventsSource.includes('restoreKnowledgeInputFocus(searchInputId'), 'Wiki search input should retain its own focus after rerender');
  assert(knowledgeViewText.includes('renderSourceExplorer'), 'source explorer should be rendered by the compact explorer helper');
  assert(knowledgeViewText.includes('knowledge-global-search'), 'Wiki search should use the wide top toolbar');
  assert(knowledgeViewText.includes('wiki-explorer-search-row'), 'Wiki explorer should expose the reference compact search row');
  assert(/\.wiki-explorer \.wiki-navigator-tree-section\s*\{[\s\S]*flex:\s*1 1 auto;/.test(stylesText), 'wiki navigator should give its true path tree the flexible height');
  assert(/\.knowledge-utility-drawer\s*\{[\s\S]*flex:\s*0 0 auto;/.test(stylesText), 'Knowledge utilities should stay collapsed outside the tree scroll surface');
  assert(stylesText.includes('.knowledge-global-search input'), 'wiki structure search should use the wide global search slot');
  const knowledgeWorkbenchSource = rendererFunctionSource(rendererSources, 'renderWikiKnowledgeWorkbench');
  const rawWorkbenchStart = knowledgeWorkbenchSource.indexOf("if (state.knowledgeTab === 'raw')");
  const rawWorkbenchEnd = knowledgeWorkbenchSource.indexOf('\n    } else {', rawWorkbenchStart);
  assert(rawWorkbenchStart >= 0 && rawWorkbenchEnd > rawWorkbenchStart, 'raw Knowledge workbench block missing');
  const rawWorkbenchBlock = knowledgeWorkbenchSource.slice(rawWorkbenchStart, rawWorkbenchEnd);
  assert(!rawWorkbenchBlock.includes('renderKbZipPanel()'), 'raw portability actions must leave the permanent explorer');
  const wikiWorkbenchStart = rawWorkbenchEnd;
  const wikiWorkbenchEnd = knowledgeWorkbenchSource.indexOf('const stageBody', wikiWorkbenchStart);
  assert(wikiWorkbenchEnd > wikiWorkbenchStart, 'wiki Knowledge workbench block missing');
  const wikiWorkbenchBlock = knowledgeWorkbenchSource.slice(wikiWorkbenchStart, wikiWorkbenchEnd);
  assert(!wikiWorkbenchBlock.includes('renderKbZipPanel()'), 'wiki portability actions must leave the permanent explorer');
  const kbPanelBlock = rendererFunctionSource(rendererSources, 'renderKbZipPanel');
  assert(kbPanelBlock.includes('kb-portability-panel'), 'portability panel should use compact portability styling');
  assert(!kbPanelBlock.includes('<h3>KB ZIP</h3>'), 'portability panel should not show a KB ZIP heading');
  assert(!kbPanelBlock.includes('>KB ZIP '), 'portability panel buttons should not repeat KB ZIP copy');
  assert(materializeReviewBlock.includes('data-wiki-change-set-editor="${'), 'materialize output should expose one editable Wiki document');
  assert(materializeReviewBlock.includes('data-wiki-change-set-preview="${'), 'materialize review should expose the Markdown preview host');
  assert(knowledgeControllerText.includes('wikiDirectCreateDraftFromSource'), 'raw source should support direct Wiki page creation without LLM');
  assert(materializeReviewBlock.includes("'반영'"), 'single materialize review should expose the 반영 action');
  assert(legacyChangeSetReviewBlock.includes("'변경 적용'"), 'legacy change-set review should expose the 변경 적용 action');
  assert(materializeReviewBlock.includes('data-wiki-reject-change-set="${'), 'single materialize review should expose reject');
  assert(legacyChangeSetReviewBlock.includes('data-wiki-reject-change-set="${'), 'legacy change-set review should expose reject');
  const jobServiceBlock = rendererFactoryCallbackSource(
    appText,
    'createJobService',
    'onJobsChanged'
  );
  assert(jobServiceBlock.includes('return adminFeature.onJobsChanged({ activeJob });'), 'job refresh should delegate to the Admin feature');
  const knowledgeJobSyncBlock = rendererFunctionSource(rendererSources, 'synchronizeKnowledgeJobs');
  const knowledgeJobSyncOrder = [
    'await syncWikiImportState();',
    'await syncWikiKbImportState();',
    'await synchronizeVectorStateForImport();',
    'renderWikiImportStatus();',
    'renderKbZipStatus();'
  ];
  let priorKnowledgeSyncIndex = -1;
  for (const statement of knowledgeJobSyncOrder) {
    const statementIndex = knowledgeJobSyncBlock.indexOf(statement);
    assert(statementIndex > priorKnowledgeSyncIndex, `Knowledge job sync order changed at ${statement}`);
    priorKnowledgeSyncIndex = statementIndex;
  }
  const adminJobRefreshBlock = rendererFunctionSource(rendererSources, 'onJobsChanged');
  const adminJobRefreshOrder = [
    'await synchronizeKnowledgeJobs();',
    'renderOpsSummary();',
    "if (state.view !== 'admin' || state.adminSection !== 'operations') return;",
    'setJobControls({ activeJob });',
    'renderAdminVectorStatus();',
    'renderJobs();',
    'renderRawJobs();'
  ];
  let priorJobRefreshIndex = -1;
  for (const statement of adminJobRefreshOrder) {
    const statementIndex = adminJobRefreshBlock.indexOf(statement);
    assert(statementIndex > priorJobRefreshIndex, `job refresh callback order changed at ${statement}`);
    priorJobRefreshIndex = statementIndex;
  }
  assert(!knowledgeJobSyncBlock.includes('renderKnowledgeWorkbench()'), 'job polling must not periodically rerender Sources/Wiki');
  const payloadTooLargeBlock = rendererFunctionSource(rendererSources, 'isPayloadTooLargeResponse');
  assert(payloadTooLargeBlock.includes('available context size'), 'chat history compaction should detect context-size errors');
  assert(payloadTooLargeBlock.includes('too many tokens'), 'chat history compaction should detect token-limit errors');
  assert(chatRagText.includes('function maybeShowRagCompactionNotice'), 'renderer should surface RAG/history compaction notices');
  assert(chatRagText.includes('history_compaction_applied'), 'renderer should inspect history compaction trace');
  assert(chatRagText.includes('요청이 커서 RAG 문서와 이전 대화를 압축해 보냈습니다.'), 'renderer should tell the user when RAG and history were compacted');
  assert(rendererFunctionSource(rendererSources, 'vectorRebuildJobs').includes('wiki_search_rebuild'), 'renderer should track search rebuild jobs');
  assert(rendererFunctionSource(rendererSources, 'vectorDrainJobs').includes('wiki_search_drain'), 'renderer should track search projection drain jobs');
  const vectorProgressBlock = rendererFunctionSource(rendererSources, 'renderAdminVectorProgress');
  const vectorThroughputBlock = rendererFunctionSource(rendererSources, 'formatVectorJobThroughput');
  const vectorStatusBlock = rendererFunctionSource(rendererSources, 'renderAdminVectorStatus');
  assert(vectorProgressBlock.includes('currentVectorJob()'), 'Admin should render vector drain/rebuild job progress');
  assert(vectorThroughputBlock.includes('docsPerSecond'), 'Admin should format optional vector throughput metrics');
  for (const metric of ['elapsedMs', 'docsPerSecond', 'etaMs', 'writeBatches']) {
    assert(vectorThroughputBlock.includes(`vectorJobMetric(sources, '${metric}')`), `Vector progress should read optional ${metric}`);
  }
  assert(vectorProgressBlock.includes('formatVectorJobThroughput(job)'), 'Admin vector progress should append throughput details when available');
  assert(rendererFilesContaining(rendererSources, '.startWikiSearchRebuildJob').length > 0, 'Search rebuild should start through the background job API');
  assert(rendererFilesContaining(rendererSources, '.startWikiSearchDrainJob').length > 0, 'Search projection drain should start through the background job API');
  assert(rendererLacks(rendererSources, 'adminWikiEmbeddingDevice'), 'Admin should not expose local embedding device selection');
  assert(rendererLacks(rendererSources, 'adminWikiEmbeddingDtype'), 'Admin should not expose local embedding dtype selection');
  assert(rendererFilesContaining(rendererSources, 'adminFullRebuildVectorIndexBtn').length > 0, 'Admin should expose explicit full vector rebuild separate from repair resync');
  assert(rendererFilesContaining(rendererSources, 'adminPrewarmEmbeddingBtn').length > 0, 'Admin should expose an explicit embedding warmup action');
  assert(rendererFilesContaining(rendererSources, 'async function prewarmAdminEmbedding').length > 0, 'Admin embedding warmup handler missing');
  assert(ipcText.includes("ipcMain.handle('wiki:prewarm-embedding'"), 'Embedding warmup IPC handler missing');
  const prewarmHandlerBlock = rendererFunctionSource(rendererSources, 'prewarmAdminEmbedding');
  for (const contract of [
    'out?.ok === true',
    'out?.skipped === true',
    'out?.warmed === true',
    "String(out?.reason || '')",
    'embedding_host_prewarm_not_local',
    'embedding_host_prewarm_unavailable'
  ]) {
    assert(prewarmHandlerBlock.includes(contract), `Admin embedding warmup must branch on ${contract}`);
  }
  assert(prewarmHandlerBlock.includes("if (warmed && !skipped)"), 'Admin embedding warmup success must require a completed warmup');
  const blockedPrewarmBranch = prewarmHandlerBlock.indexOf("if (reason === 'embedding_host_prewarm_not_local'");
  const warmedPrewarmBranch = prewarmHandlerBlock.indexOf('if (warmed && !skipped)');
  assert(
    blockedPrewarmBranch >= 0 && warmedPrewarmBranch > blockedPrewarmBranch,
    'Admin embedding warmup must reject non-local/unavailable states before rendering success'
  );
  assert(vectorStatusBlock.includes("lastEmbedding.outcome === 'completed'"), 'Admin embedding telemetry should label cold/warm only for completed requests');
  assert(vectorStatusBlock.includes("typeof lastEmbedding.coldStart === 'boolean'"), 'Admin embedding telemetry should keep unknown cold/warm state unlabeled');
  assert(vectorStatusBlock.includes("'Projection state'"), 'Admin should render search projection state');
  assert(!vectorStatusBlock.includes('vectorQueue'), 'Admin must not read the removed vector queue contract');
  assert(!vectorStatusBlock.includes('vectorReindex'), 'Admin must not read the removed vector reindex contract');
  assert(vectorStatusBlock.includes('const activeDrain = activeVectorDrainJob();'), 'Admin vector queue should use the active drain job');
  assert(vectorStatusBlock.includes('const durablePending = Math.max(0, Number(stats.searchPending || 0));'), 'Admin search queue should show durable pending rows');
  assert(vectorStatusBlock.includes('const liveStaged = Number(activeDrainProgress.staged);'), 'Admin vector queue should prefer live staged progress while draining');
  assert(vectorStatusBlock.includes('const queueProgressValue = formatNumber(durablePending);'), 'Admin search queue should render current pending rows');
  assert(adminJobRefreshBlock.includes('renderAdminVectorStatus();'), 'job polling should refresh the Admin vector queue card');
  assert(ipcText.includes('startWikiSearchProjectionProcess'), 'Search sync should use a dedicated utility-process adapter');
  assert(ipcText.includes('runWikiSearchProjectionProcess'), 'Search sync should delegate LanceDB work outside the Electron main process');
  assert(!ipcText.includes("startWorker('wikiVectorSyncWorker.js'"), 'Managed search sync must not share the Electron main process');
  assert(!ipcText.includes('setVectorSyncDrainRunner'), 'Vector background drain hook should be removed for manual drain mode');
  assert(ipcText.includes("kind: 'wiki_search_drain'") && ipcText.includes('startManagedWorkerJob'), 'Search drain jobs should run through managed process job infrastructure');
  assert(ipcText.includes("kind: 'wiki_search_rebuild'") && ipcText.includes('startManagedWorkerJob'), 'Search rebuild jobs should run through managed process job infrastructure');
  assert(!ipcText.includes("return retryVectorSyncQueue(dataRoot, {"), 'Vector retry IPC must not run queue sync inline on the main process');
  assert(!ipcText.includes("return startManagedInlineJob({\n      kind: 'wiki_search_rebuild'"), 'Search rebuild job must not use inline job execution');
  assert(rendererLacks(rendererSources, 'data-knowledge-' + 'analysis-run'), 'removed batch analysis controls should not be rendered');
  assert(rendererLacks(rendererSources, 'startKnowledgeAnalysisFromKnowledge'), 'removed batch analysis starter should not remain in renderer');
  assert(knowledgeControllerText.includes("out?.status === 'split_required' ? '' : 'Raw Source를 추가했습니다.'"), 'split-required raw add must not show success copy');
  assert(rendererLacks(rendererSources, 'knowledgeDocSearch'), 'legacy document search state must not remain in Knowledge UI');
  assert(rendererLacks(rendererSources, 'knowledgeCodeSearch'), 'legacy code search state must not remain in Knowledge UI');
  assert(rendererLacks(rendererSources, 'selectedCodeKind'), 'legacy code selection state must not remain');
  assert(rendererLacks(rendererSources, 'reconcileKnowledgeSelection'), 'legacy Knowledge selection reconciler must not remain');
  assert(rendererLacks(rendererSources, 'knowledgeModalHost'), 'legacy Knowledge add modal host must not remain');
  assert(rendererLacks(rendererSources, 'data-knowledge-open-modal'), 'legacy Knowledge modal opener must not remain');
  assert(rendererLacks(rendererSources, 'ingestActivityPanel'), 'legacy doc/code ingest activity panel must not remain in Knowledge UI');
  assert(rendererLacks(rendererSources, 'DOC INGEST'), 'legacy doc ingest card must not remain in renderer Knowledge UI');
  assert(rendererLacks(rendererSources, 'CODE INDEX'), 'legacy code index card must not remain in renderer Knowledge UI');
  assert(rendererFilesContaining(rendererSources, /function renderKnowledgeWorkbench\(\) \{[\s\S]*data-doc-source-uri[\s\S]*function renderKnowledgeModal/).length === 0, 'legacy doc workbench fallback still reachable');
  assert(rendererFilesContaining(rendererSources, /function renderKnowledgeModal\(\) \{[\s\S]*(data-doc-create|data-code-create)[\s\S]*function renderOpsSummary/).length === 0, 'legacy add document/code modal still reachable');
  const actionCount = actionOwnerContracts.reduce((total, [, actions]) => total + actions.length, 0);
  const surfaces = await checkKnowledgeSurfaces();
  console.log(JSON.stringify({ ok: true, tabs: tabs.length, actions: actionCount, surfaces }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exitCode = 1;
});
