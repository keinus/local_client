/* eslint-disable no-console */
const lancedb = require('@lancedb/lancedb');
const {
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  retryVectorSyncQueue,
  searchWikiDocs,
  getWikiDoc
} = require('../src/wikiStore');
const { getWikiVectorSupportStatus } = require('../src/wikiVectorStore');
const { assert, tempDataRoot, wikiVectorDir, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

async function lanceRows(dataRoot, config) {
  const support = getWikiVectorSupportStatus(config);
  assert(support.ok, `vector support required: ${(support.errors || []).join(' | ')}`);
  const db = await lancedb.connect(wikiVectorDir(dataRoot));
  const table = await db.openTable(support.tableName);
  return table.query().limit(100).toArray();
}

async function main() {
  const embedding = await startSmokeEmbeddingServer({ dimensions: 16 });
  const config = embedding.config;
  try {
    const dataRoot = tempDataRoot('local-rag-wiki-vector-chunks');
    initWiki(dataRoot, config);
    const filler = Array.from({ length: 90 }, (_, index) => `General filler paragraph ${index} about unrelated project notes.`).join('\n\n');
    const lateNeedle = 'zeta capacitor retrieval appears only in the final chunk';
    const doc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/chunked-vector.md',
      title: 'Chunked Vector',
      summary: 'Chunked vector smoke page.',
      bodyMarkdown: `# Chunked Vector\n\n${filler}\n\n## Late Section\n\n${lateNeedle}.`
    }, config);
    const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retry.ok, `vector sync failed: ${JSON.stringify(retry.errors || [])}`);

    let rows = await lanceRows(dataRoot, config);
    assert(rows.length > 1, `expected multiple chunk rows, got ${rows.length}`);
    for (const row of rows) {
      assert(row.doc_id === doc.id, 'chunk row should carry doc_id');
      assert(String(row.chunk_id || '').startsWith('wch_'), 'chunk row should carry chunk_id');
      assert(Number.isFinite(Number(row.start_offset)), 'chunk row should carry start_offset');
      assert(Number.isFinite(Number(row.end_offset)), 'chunk row should carry end_offset');
      assert(Number(row.indexed_revision || 0) === Number(doc.revision || 0), 'chunk row revision should match doc revision');
      for (const forbidden of ['text', 'chunk_text', 'text_preview', 'title', 'summary', 'body', 'path']) {
        assert(!(forbidden in row), `chunk row should not store text field ${forbidden}`);
      }
    }

    const search = await searchWikiDocs(dataRoot, {
      query: 'zeta capacitor final chunk',
      limit: 5,
      semanticScoreThreshold: 0,
      debug: true
    }, config);
    const hit = search.hits.find((row) => row.id === doc.id);
    assert(hit, 'semantic chunk search should return the source document');
    assert(String(hit.semantic_chunk_id || '').startsWith('wch_'), 'semantic hit should include chunk id');
    assert(Number(hit.semantic_start_offset || 0) > 0, 'semantic hit should include late chunk offset');

    updateWikiDoc(dataRoot, doc.id, {
      bodyMarkdown: `# Chunked Vector\n\n${lateNeedle} after revision.`,
      summary: 'Chunked vector smoke page revised.'
    }, config);
    const retryAfterUpdate = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retryAfterUpdate.ok, `vector update failed: ${JSON.stringify(retryAfterUpdate.errors || [])}`);
    const updated = getWikiDoc(dataRoot, doc.id, config);
    rows = await lanceRows(dataRoot, config);
    assert(rows.every((row) => Number(row.indexed_revision || 0) === Number(updated.revision || 0)), 'all chunk rows should be replaced with latest revision');

    console.log(JSON.stringify({ ok: true, chunks: rows.length, embeddingRequests: embedding.requestCount }));
  } finally {
    await embedding.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
