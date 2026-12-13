/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { readRendererSources, rendererSourceText } = require('./renderer-source-index');
const { literalRelativeRequires } = require('./renderer-architecture');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function legacyWikiDependencies(relativePath, source) {
  const allowedKnowledgeModules = new Set([
    './knowledge/assetStore', './knowledge/kbArchiveV3', './knowledge/archivePreview', './knowledge/wikiStoredSize'
  ]);
  return literalRelativeRequires(relativePath, source)
    .map((request) => './' + path.posix.relative('src', path.posix.join(path.posix.dirname(relativePath), request)))
    .filter((request) => /^\.\/(?:doc|code|kb|knowledge)/.test(request) && !allowedKnowledgeModules.has(request));
}

function main() {
  const root = path.join(__dirname, '..', '..');
  const ipcText = ['ipc.ts', 'ipc/registerWikiDocumentIpc.ts', 'ipc/registerSearchJobIpc.ts']
    .map((file) => fs.readFileSync(path.join(root, 'src', file), 'utf8')).join('\n');
  const storeFiles = [
    'src/wikiStore.ts',
    ...fs.readdirSync(path.join(root, 'src', 'wiki')).filter((name) => name.endsWith('.ts')).map((name) => `src/wiki/${name}`)
  ];
  const storeSources = storeFiles.map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')]);
  const storeText = storeSources.map(([, source]) => source).join('\n');
  const vectorText = ['wikiVectorStore.ts', 'wikiEmbeddingDefaults.ts']
    .map((file) => fs.readFileSync(path.join(root, 'src', file), 'utf8')).join('\n');
  const projectionText = fs.readFileSync(path.join(root, 'src', 'wikiSearchProjection.ts'), 'utf8');
  const searchStoreText = fs.readFileSync(path.join(root, 'src', 'wikiSearchStore.ts'), 'utf8');
  const rendererSources = readRendererSources(root);
  const knowledgeIndexText = rendererSourceText(rendererSources, 'renderer/features/knowledge/index.ts');
  const knowledgeViewText = rendererSourceText(rendererSources, 'renderer/features/knowledge/view.ts');
  const knowledgeReviewText = rendererSourceText(rendererSources, 'renderer/features/knowledge/review.ts');
  const preloadText = fs.readFileSync(path.join(root, 'preload.ts'), 'utf8');
  const afterPackText = fs.readFileSync(path.join(root, 'scripts', 'electron-after-pack.ts'), 'utf8');
  const configText = fs.readFileSync(path.join(root, 'src', 'config.ts'), 'utf8');
  const thirdPartyModelsText = fs.readFileSync(path.join(root, 'resources', 'THIRD_PARTY_MODELS.md'), 'utf8');

  [
    'wiki:init',
    'wiki:list-docs',
    'wiki:get-doc',
    'wiki:create-doc',
    'wiki:update-doc',
    'wiki:delete-doc',
    'wiki:list-change-sets',
    'wiki:get-change-set',
    'wiki:apply-change-set',
    'wiki:reject-change-set',
    'wiki:run-lint',
    'wiki:draft-edit-with-llm',
    'wiki:query',
    'wiki:search',
    'wiki:related',
    'wiki:export-markdown',
    'wiki:retry-search-sync',
    'wiki:rebuild-search-index'
  ].forEach((channel) => {
    assert(ipcText.includes(`'${channel}'`) || ipcText.includes(`"${channel}"`), `missing wiki IPC ${channel}`);
  });

  [
    'wikiInit',
    'wikiListDocs',
    'wikiGetDoc',
    'wikiCreateDoc',
    'wikiUpdateDoc',
    'wikiDeleteDoc',
    'wikiListChangeSets',
    'wikiGetChangeSet',
    'wikiApplyChangeSet',
    'wikiRejectChangeSet',
    'wikiRunLint',
    'wikiDraftEditWithLlm',
    'wikiSearch',
    'wikiRelated',
    'wikiQuery',
    'wikiExportMarkdown',
    'wikiRetrySearchSync',
    'wikiRebuildSearchIndex'
  ].forEach((method) => {
    assert(preloadText.includes(`${method}:`), `missing preload method ${method}`);
  });

  assert(storeText.includes('CREATE TABLE IF NOT EXISTS wiki_docs'), 'wiki_docs schema missing');
  assert(storeText.includes('CREATE TABLE IF NOT EXISTS search_index_sync_queue'), 'search projection outbox schema missing');
  assert(storeText.includes('CREATE TABLE IF NOT EXISTS wiki_search_state'), 'search generation state schema missing');
  assert(storeText.includes('CREATE TABLE IF NOT EXISTS wiki_search_doc_state'), 'per-document search state schema missing');
  assert(storeText.includes('CREATE TABLE IF NOT EXISTS wiki_change_sets'), 'reviewable Wiki change-set schema missing');
  assert(storeText.includes('CREATE TABLE IF NOT EXISTS wiki_change_set_items'), 'per-document Wiki change-set item schema missing');
  assert(storeText.includes('CREATE TABLE IF NOT EXISTS wiki_lint_findings'), 'Wiki lint finding schema missing');
  assert(!storeText.includes('CREATE TABLE IF NOT EXISTS wiki_revisions'), 'Wiki revision body history must not be persisted');
  for (const removed of ['wiki_docs_fts', 'wiki_docs_trigram_fts', 'vector_sync_queue', 'wiki_vector_state', 'ALTER TABLE']) {
    assert(!storeText.includes(removed), `legacy DB schema or migration remains: ${removed}`);
  }
  for (const removed of ['wiki:list-revisions', 'wiki:restore-revision']) {
    assert(!ipcText.includes(removed), `removed revision IPC remains: ${removed}`);
  }
  for (const removed of ['wikiListRevisions', 'wikiRestoreRevision']) {
    assert(!preloadText.includes(`${removed}:`), `removed revision bridge remains: ${removed}`);
  }
  assert(storeText.includes('management_mode TEXT NOT NULL'), 'Wiki pages should retain their management policy');
  assert(storeText.includes('freshness_status TEXT NOT NULL'), 'Wiki pages should expose source freshness');
  assert(!storeText.includes('requireApprovalForWikiWrites'), 'approval config should be removed');
  const legacyDependencies = storeSources.flatMap(([file, source]) => legacyWikiDependencies(file, source));
  assert(legacyDependencies.length === 0, `wikiStore legacy dependencies: ${legacyDependencies.join(', ')}`);
  for (const request of ['./docStore', './codeStore', './kbStore', './knowledge/legacyStore']) {
    for (const file of ['src/wikiStore.ts', 'src/wiki/documentWrites.ts']) {
      const fromFile = path.posix.relative(path.posix.dirname(file), path.posix.join('src', request));
      const relativeRequest = fromFile.startsWith('.') ? fromFile : `./${fromFile}`;
      assert(legacyWikiDependencies(file, `require('${relativeRequest}');`).includes(request), `legacy dependency guard missed ${request} in ${file}`);
    }
  }
  ['doc_chunks', 'doc_parents', 'parents'].forEach((name) => {
    assert(!storeText.includes(`CREATE TABLE IF NOT EXISTS ${name}`), `wikiStore must not recreate chunk table ${name}`);
  });
  assert(projectionText.includes('doc_id'), 'search projection rows should carry doc_id');
  assert(projectionText.includes('chunk_id') && searchStoreText.includes('chunk_id'), 'LanceDB search projection should be chunk-level');
  assert(vectorText.includes('local_transformers'), 'wiki vector store should support local transformer embeddings');
  assert(vectorText.includes('exp-models/dragonkue-KoEn-E5-Tiny-ONNX'), 'wiki vector store should default to Korean E5');
  [`BAAI/${'bge'}-${'m3'}`, `Xenova/${'bge'}-${'m3'}`, `BGE_${'M3'}`, `${'bge'}-${'m3'}`].forEach((forbidden) => {
    assert(!vectorText.includes(forbidden), `wiki vector store should not keep removed embedding reference: ${forbidden}`);
    assert(!configText.includes(forbidden), `runtime config should not keep removed embedding reference: ${forbidden}`);
    assert(!afterPackText.includes(forbidden), `afterPack should not verify removed embedding reference: ${forbidden}`);
    assert(!thirdPartyModelsText.includes(forbidden), `third-party notices should not document removed embedding reference: ${forbidden}`);
  });
  assert(!vectorText.includes('`${filePath}_data`'), 'wiki vector store should not require legacy external ONNX data for E5');
  assert(afterPackText.includes('verifyE5EmbeddingModel'), 'afterPack should verify bundled E5 model files');
  assert(!afterPackText.includes('model.onnx'), 'afterPack should only require the Q8 E5 weights');
  assert(afterPackText.includes('model_quantized.onnx'), 'afterPack should verify the E5 CPU Q8 model');
  assert(!fs.existsSync(path.join(root, 'resources', 'models', 'transformers', 'Xenova', `${'bge'}-${'m3'}`)), 'removed embedding model directory should not be bundled');

  const tabDefsStart = knowledgeIndexText.indexOf('const KNOWLEDGE_TAB_DEFS');
  const tabDefsEnd = knowledgeIndexText.indexOf('const KNOWLEDGE_TABS', tabDefsStart);
  assert(tabDefsStart >= 0 && tabDefsEnd > tabDefsStart, 'Knowledge tab ownership missing');
  const knowledgeTabDefsText = knowledgeIndexText.slice(tabDefsStart, tabDefsEnd);
  ['wiki'].forEach((tab) => {
    assert(knowledgeTabDefsText.includes(`id: '${tab}'`), `Knowledge UI missing ${tab} tab definition`);
  });
  assert(!knowledgeTabDefsText.includes("id: 'raw'"), 'retired Source tab must not be defined');
  assert(knowledgeViewText.includes('data-knowledge-tab="${escAttr(tab.id)}"'), 'Knowledge UI should render configured tabs');
  assert(!knowledgeTabDefsText.includes("id: 'lint'") && !knowledgeViewText.includes('data-knowledge-tab="lint"'), 'Knowledge UI should not expose lint tab');
  assert(!knowledgeTabDefsText.includes("id: 'drafts'") && !knowledgeViewText.includes('data-knowledge-tab="drafts"'), 'Knowledge UI should not expose draft tab');
  assert(knowledgeViewText.includes('data-wiki-run-lint'), 'Knowledge UI should expose schema/lint findings');
  assert(knowledgeReviewText.includes('data-wiki-change-set-item'), 'Knowledge UI should expose multi-document change-set review');
  ['overview', 'query', 'schema', 'index', 'log', 'graph', 'health'].forEach((tab) => {
    assert(
      !knowledgeTabDefsText.includes(`id: '${tab}'`) && !knowledgeViewText.includes(`data-knowledge-tab="${tab}"`),
      `Knowledge UI should not expose legacy tab ${tab}`
    );
  });
  assert(!knowledgeTabDefsText.includes("id: 'docs'") && !knowledgeViewText.includes('data-knowledge-tab="docs"'), 'legacy docs tab must not be exposed in Knowledge UI');
  assert(!knowledgeTabDefsText.includes("id: 'code'") && !knowledgeViewText.includes('data-knowledge-tab="code"'), 'legacy code tab must not be exposed in Knowledge UI');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
