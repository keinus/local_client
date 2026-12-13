/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createWikiSearchGeneration,
  upsertWikiSearchChunks,
  upsertWikiSearchVectors,
  commitWikiSearchHeads,
  finalizeWikiSearchGeneration,
  writeActiveWikiSearchManifest,
  searchWikiBm25Chunks,
  searchWikiNgramChunks,
  searchWikiAnnChunks,
  getWikiSearchDiagnostics,
  closeWikiSearchDbs
} = require('../src/wikiSearchStore');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: LanceDB capability: ${message}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-lance-capabilities-'));
  const config = { wiki: { embeddingProvider: 'disabled', embeddingDimensions: 4 } };
  try {
    const created = await createWikiSearchGeneration(dataRoot, 1, config);
    const common = {
      generation: 1,
      chunk_id: 'doc-1:1:0:12',
      doc_id: 'doc-1',
      revision: 1,
      chunk_index: 0,
      heading: 'HybridSearchEngine',
      char_start: 0,
      char_end: 12,
      start_line: 1,
      end_line: 1,
      title: 'HybridSearchEngine',
      path: 'wiki/hybrid-search.md',
      summary: 'LanceDB capability fixture',
      tags: ['search', 'fixture'],
      tags_text: 'search fixture',
      layer: 'wiki',
      doc_type: 'concept',
      status: 'active',
      freshness_status: 'current',
      source_kind: 'materialized',
      content_hash: 'hash-1',
      updated_at: new Date().toISOString()
    };
    await upsertWikiSearchChunks(dataRoot, [{
      ...common,
      chunk_text: 'alpha bravo hybrid retrieval',
      search_text: 'hybrid search engine alpha bravo hybrid retrieval',
      identifier_text: 'hybridsearchengine hybrid search engine hybrid-search'
    }], { tableName: created.names.chunks });
    await upsertWikiSearchVectors(dataRoot, [{
      ...common,
      embedding_provider: 'fixture',
      embedding_model: 'fixture',
      embedding_dimensions: 4,
      vector: [1, 0, 0, 0]
    }], { tableName: created.names.vectors });
    await commitWikiSearchHeads(dataRoot, [{
      generation: 1,
      doc_id: 'doc-1',
      current_revision: 1,
      path: common.path,
      title: common.title,
      summary: common.summary,
      tags: common.tags,
      tags_text: common.tags_text,
      layer: 'wiki',
      doc_type: 'concept',
      status: 'active',
      freshness_status: 'current',
      deleted: false,
      content_hash: common.content_hash,
      committed_at: new Date().toISOString()
    }], { tableName: created.names.heads });
    await writeActiveWikiSearchManifest(dataRoot, 1, config, { projectionHash: 'fixture' });
    await finalizeWikiSearchGeneration(dataRoot, 1, config, { optimize: true });

    const filter = "status = 'active' AND layer = 'wiki' AND EXISTS (SELECT 1 FROM json_each(tags) WHERE value='search')";
    const bm25 = await searchWikiBm25Chunks(dataRoot, 'alpha bravo', {
      tableName: created.names.chunks,
      filter,
      limit: 5
    });
    const ngram = await searchWikiNgramChunks(dataRoot, 'searcheng', {
      tableName: created.names.chunks,
      filter,
      limit: 5
    });
    const ann = await searchWikiAnnChunks(dataRoot, [1, 0, 0, 0], {
      tableName: created.names.vectors,
      filter,
      limit: 5,
      scoreThreshold: 0
    });
    const diagnostics = await getWikiSearchDiagnostics(dataRoot, config);
    assert(bm25.some((row) => row.doc_id === 'doc-1'), 'simple FTS or filtered FTS failed');
    assert(ngram.some((row) => row.doc_id === 'doc-1'), 'n-gram partial identifier search failed');
    assert(ann.some((row) => row.doc_id === 'doc-1'), 'ANN or filtered ANN failed');
    assert(diagnostics.ready === true, `required indices are not ready: ${diagnostics.reason}`);
    assert(diagnostics.required?.bm25 && diagnostics.required?.ngram, 'FTS indices missing');
    assert(diagnostics.required?.tags && diagnostics.required?.chunkId, 'scalar or label-list indices missing');

    await closeWikiSearchDbs(dataRoot);
    const reopened = await searchWikiBm25Chunks(dataRoot, 'alpha bravo', {
      tableName: created.names.chunks,
      filter,
      limit: 5
    });
    assert(reopened.some((row) => row.doc_id === 'doc-1'), 'close/reopen changed search results');
    console.log(JSON.stringify({ ok: true, bm25: bm25.length, ngram: ngram.length, ann: ann.length }));
  } finally {
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    try {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    } catch {
      // Native handles can release just after process shutdown on Windows.
    }
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
