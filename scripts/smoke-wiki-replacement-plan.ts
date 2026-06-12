/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const root = path.join(__dirname, '..', '..');
  const ipcText = fs.readFileSync(path.join(root, 'src', 'ipc.ts'), 'utf8');
  const storeText = fs.readFileSync(path.join(root, 'src', 'wikiStore.ts'), 'utf8');
  const vectorText = fs.readFileSync(path.join(root, 'src', 'wikiVectorStore.ts'), 'utf8');
  const appText = fs.readFileSync(path.join(root, 'renderer', 'app.ts'), 'utf8');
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
    'wiki:add-raw-source',
    'wiki:replace-raw-source',
    'wiki:suggest-split',
    'wiki:materialize-raw-source',
    'wiki:query',
    'wiki:search',
    'wiki:related',
    'wiki:export-markdown',
    'wiki:retry-vector-sync',
    'wiki:rebuild-vector-index'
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
    'wikiAddRawSource',
    'wikiReplaceRawSource',
    'wikiSuggestSplit',
    'wikiMaterializeRawSource',
    'wikiSearch',
    'wikiRelated',
    'wikiQuery',
    'wikiExportMarkdown',
    'wikiRetryVectorSync',
    'wikiRebuildVectorIndex'
  ].forEach((method) => {
    assert(preloadText.includes(`${method}:`), `missing preload method ${method}`);
  });

  assert(storeText.includes('CREATE TABLE IF NOT EXISTS wiki_docs'), 'wiki_docs schema missing');
  assert(storeText.includes('CREATE VIRTUAL TABLE IF NOT EXISTS wiki_docs_fts'), 'wiki FTS schema missing');
  assert(storeText.includes('CREATE TABLE IF NOT EXISTS vector_sync_queue'), 'vector outbox schema missing');
  assert(!storeText.includes('CREATE TABLE IF NOT EXISTS wiki_draft_sets'), 'draft set table schema should be removed');
  assert(!storeText.includes('CREATE TABLE IF NOT EXISTS wiki_draft_changes'), 'draft change table schema should be removed');
  assert(!storeText.includes('requireApprovalForWikiWrites'), 'approval config should be removed');
  ['materializeDraftForRaw', 'materializeDraftForRawWithLlm', 'listDraftSets', 'getWikiDraft', 'updateDraftChange', 'approveDraft', 'rejectDraft'].forEach((name) => {
    assert(!storeText.includes(name), `draft store API should be removed: ${name}`);
  });
  assert(!/require\(['"].\/(doc|code|kb|knowledge)/.test(storeText), 'wikiStore should not depend on legacy KB modules');
  ['doc_chunks', 'doc_parents', 'parents'].forEach((name) => {
    assert(!storeText.includes(`CREATE TABLE IF NOT EXISTS ${name}`), `wikiStore must not recreate chunk table ${name}`);
  });
  assert(vectorText.includes('doc_id'), 'wiki vector rows should be doc-level');
  assert(!vectorText.includes('chunk_id'), 'wiki vector store should not be chunk-level');
  assert(vectorText.includes('local_transformers'), 'wiki vector store should support local transformer embeddings');
  assert(vectorText.includes('onnx-community/embeddinggemma-300m-ONNX'), 'wiki vector store should default to EmbeddingGemma ONNX');
  [`BAAI/${'bge'}-${'m3'}`, `Xenova/${'bge'}-${'m3'}`, `BGE_${'M3'}`, `${'bge'}-${'m3'}`].forEach((forbidden) => {
    assert(!vectorText.includes(forbidden), `wiki vector store should not keep removed embedding reference: ${forbidden}`);
    assert(!configText.includes(forbidden), `runtime config should not keep removed embedding reference: ${forbidden}`);
    assert(!afterPackText.includes(forbidden), `afterPack should not verify removed embedding reference: ${forbidden}`);
    assert(!thirdPartyModelsText.includes(forbidden), `third-party notices should not document removed embedding reference: ${forbidden}`);
  });
  assert(vectorText.includes('`${filePath}_data`'), 'wiki vector store should require EmbeddingGemma external ONNX data');
  assert(afterPackText.includes('verifyEmbeddingGemmaModel'), 'afterPack should verify bundled EmbeddingGemma model files');
  assert(afterPackText.includes('model_quantized.onnx_data'), 'afterPack should verify bundled EmbeddingGemma external ONNX data');
  [
    ['config.json'],
    ['tokenizer.json'],
    ['tokenizer_config.json'],
    ['special_tokens_map.json'],
    ['onnx', 'model_quantized.onnx'],
    ['onnx', 'model_quantized.onnx_data']
  ].forEach((parts) => {
    const filePath = path.join(root, 'resources', 'models', 'transformers', 'onnx-community', 'embeddinggemma-300m-ONNX', ...parts);
    assert(fs.existsSync(filePath), `missing bundled EmbeddingGemma resource ${filePath}`);
  });
  assert(!fs.existsSync(path.join(root, 'resources', 'models', 'transformers', 'Xenova', `${'bge'}-${'m3'}`)), 'removed embedding model directory should not be bundled');

  ['wiki', 'raw'].forEach((tab) => {
    assert(appText.includes(`data-knowledge-tab="${tab}"`), `Knowledge UI missing wiki tab ${tab}`);
  });
  assert(!appText.includes('data-knowledge-tab="lint"'), 'Knowledge UI should not expose lint tab');
  assert(!appText.includes('data-knowledge-tab="drafts"'), 'Knowledge UI should not expose draft tab');
  ['wiki:create-materialize-draft', 'wiki:list-drafts', 'wiki:get-draft', 'wiki:update-draft-change', 'wiki:approve-draft', 'wiki:reject-draft'].forEach((channel) => {
    assert(!ipcText.includes(`'${channel}'`) && !ipcText.includes(`"${channel}"`), `removed draft IPC still exposed ${channel}`);
  });
  ['wikiCreateMaterializeDraft', 'wikiListDrafts', 'wikiGetDraft', 'wikiUpdateDraftChange', 'wikiApproveDraft', 'wikiRejectDraft'].forEach((method) => {
    assert(!preloadText.includes(`${method}:`), `removed draft preload method remains ${method}`);
  });
  ['overview', 'query', 'schema', 'index', 'log', 'graph', 'health'].forEach((tab) => {
    assert(!appText.includes(`data-knowledge-tab="${tab}"`), `Knowledge UI should not expose legacy tab ${tab}`);
  });
  assert(!appText.includes('data-knowledge-tab="docs"'), 'legacy docs tab must not be exposed in Knowledge UI');
  assert(!appText.includes('data-knowledge-tab="code"'), 'legacy code tab must not be exposed in Knowledge UI');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
