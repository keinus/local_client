/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { initWiki, createWikiDoc, addRawSource, retrySearchIndexQueue } = require('../src/wikiStore');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function expectReject(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(String(err.message || '').includes(code), `expected ${code}, got ${err.message}`);
    return;
  }
  throw new Error(`expected rejection ${code}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-validation-'));
  const wikiConfig = {
    includeNeedsRefreshInRag: true,
    searchSyncMode: 'manual',
    semanticSearchEnabled: false,
    annEnabled: false,
    embeddingProvider: 'disabled'
  };
  const config = { wiki: wikiConfig };
  initWiki(dataRoot, config);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/validation-target.md',
    title: 'Validation Target',
    summary: 'Validation target summary.',
    bodyMarkdown: '# Validation Target\n\nValidation target body.\n\n## Details\n\nChunk retrieval target phrase lives here.'
  }, config);
  for (let i = 0; i < 25; i += 1) {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/concepts/raw-shadow-${i}.md`,
      title: `Raw Shadow ${i}`,
      summary: 'Wiki page that would crowd a mixed wiki+raw search.',
      bodyMarkdown: '# Raw Shadow\n\nvalidation target raw evidence'
    }, config);
  }
  addRawSource(dataRoot, {
    title: 'Validation Raw Target',
    path: 'raw/validation-target.md',
    bodyMarkdown: '# Validation Raw Target\n\nValidation target raw evidence should be isolated.'
  }, config);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/stale-validation-target.md',
    title: 'Stale Validation Target',
    summary: 'Stale validation target must never be labeled approved.',
    bodyMarkdown: '# Stale Validation Target\n\nStale exact fallback sentinel.\n',
    freshnessStatus: 'needs_refresh'
  }, config);
  await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
  const registry = createAgenticToolRegistry({
    dataRoot,
    wikiConfig,
    threadId: 'default'
  });
  assert(registry.toolSpecs().some((tool) => tool.function?.name === 'wiki_get_doc'), 'wiki_get_doc spec missing');
  assert(registry.toolSpecs().some((tool) => tool.function?.name === 'wiki_search_chunks'), 'wiki_search_chunks spec missing');
  assert(registry.toolSpecs().some((tool) => tool.function?.name === 'raw_search_sources'), 'raw_search_sources spec missing');
  await expectReject(registry.execute('wiki_get_doc', { path: '../secret.md' }), 'invalid_wiki_path');
  await expectReject(registry.execute('wiki_get_doc', { path: 'raw/validation-target.md' }), 'invalid_wiki_path');
  await expectReject(registry.execute('unknown_tool', {}), 'unknown_tool');
  const doc = await registry.execute('wiki_get_doc', { path: 'wiki/concepts/validation-target.md' });
  assert(doc.title === 'Validation Target', 'wiki_get_doc should read safe Wiki path');
  const search = await registry.execute('wiki_search', { query: 'validation target', limit: 2 });
  assert(Array.isArray(search.results) && search.results.length > 0, 'wiki_search should return results');
  assert(search.results.every((row) => row.layer === 'wiki' && row.not_approved_for_answer === false), 'wiki_search should only return approved Wiki docs');
  const staleSearch = await registry.execute('wiki_search', { query: 'Stale exact fallback sentinel', limit: 10 });
  assert(!staleSearch.results.some((row) => row.path === 'wiki/concepts/stale-validation-target.md'), 'wiki_search must not reintroduce stale docs through exact fallback');
  await expectReject(
    registry.execute('wiki_get_doc', { path: 'wiki/concepts/stale-validation-target.md' }),
    'wiki_doc_not_approved'
  );
  const rag = await registry.execute('rag_retrieve', { query: 'validation target raw evidence', topK: 5 });
  assert(rag.results.every((row) => row.layer !== 'raw'), 'rag_retrieve should not return raw evidence by default');
  const raw = await registry.execute('raw_search_sources', { query: 'validation target raw evidence', limit: 3 });
  assert(raw.results.some((row) => row.path === 'raw/validation-target.md'), 'raw_search_sources should expose raw source evidence');
  assert(raw.results.every((row) => row.not_approved_for_answer === true), 'raw_search_sources should mark raw evidence as not approved');
  const chunks = await registry.execute('wiki_search_chunks', { query: 'chunk retrieval target phrase', limit: 3 });
  assert(chunks.results.some((row) => /^(wch_[a-f0-9]{24}|wiki\/.+#chunk-\d+)$/i.test(String(row.chunk_id || ''))),
    'wiki_search_chunks should return readable chunk ids');
  const chunk = await registry.execute('wiki_read_chunk', { chunkId: chunks.results[0].chunk_id });
  assert(chunk.chunk.path === 'wiki/concepts/validation-target.md', 'wiki_read_chunk should read selected chunk');
  const neighbors = await registry.execute('wiki_read_neighbors', { chunkId: chunks.results[0].chunk_id, before: 1, after: 1 });
  assert(Array.isArray(neighbors.neighbors) && neighbors.neighbors.length >= 1, 'wiki_read_neighbors should return adjacent chunks');
  console.log(JSON.stringify({ ok: true, results: search.results.length, chunks: chunks.results.length, raw: raw.results.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
