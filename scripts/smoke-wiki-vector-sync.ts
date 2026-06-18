/* eslint-disable no-console */
const {
  initWiki,
  addRawSource,
  createWikiDoc,
  updateWikiDoc,
  retryVectorSyncQueue,
  rebuildVectorIndex,
  getWikiDoc,
  wikiStats
} = require('../src/wikiStore');
const { getWikiVectorSupportStatus } = require('../src/wikiVectorStore');
const { assert, tempDataRoot, sampleRawMarkdown, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

async function main() {
  const embedding = await startSmokeEmbeddingServer({ dimensions: 8 });
  const config = embedding.config;
  try {
    const support = getWikiVectorSupportStatus(config);
    assert(support.ok, `embedding vector support required for vector smoke: ${(support.errors || []).join(' | ')}`);

    const dataRoot = tempDataRoot('local-rag-wiki-vector');
    initWiki(dataRoot, config);
    const raw = addRawSource(dataRoot, {
      title: 'Vector Source',
      path: 'raw/vector-source.md',
      bodyMarkdown: sampleRawMarkdown('Vector Source')
    }, config);
    const wiki = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'source_summary',
      path: 'wiki/sources/vector-source.md',
      title: 'Vector Source',
      summary: 'Wiki pages are vector indexed.',
      bodyMarkdown: '# Vector Source\n\nWiki pages are vector indexed; raw sources are not default KB vectors.',
      tags: ['vector']
    }, config);
    updateWikiDoc(dataRoot, wiki.path, {
      bodyMarkdown: '# Vector Source\n\nWiki pages are vector indexed after edits; raw sources are not default KB vectors.',
      summary: 'Wiki pages are vector indexed after edits.'
    }, config);
    updateWikiDoc(dataRoot, wiki.path, {
      bodyMarkdown: '# Vector Source\n\nWiki pages are vector indexed after repeated edits; raw sources are not default KB vectors.',
      summary: 'Wiki pages are vector indexed after repeated edits.'
    }, config);

    let stats = wikiStats(dataRoot, config);
    assert(Number(stats.vectorPending || 0) > 0, 'wiki writes should enqueue vector sync');
    assert(Number(stats.vectorPending || 0) === 1, 'wiki vector queue should coalesce repeated writes per doc');

    const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retry.ok, `vector retry failed: ${JSON.stringify(retry.errors || [])}`);
    assert(retry.processed > 0, 'vector retry should process queued rows');

    const syncedWiki = getWikiDoc(dataRoot, wiki.path, config);
    assert(syncedWiki.vector_status === 'synced', 'wiki doc vector_status should be synced');
    assert(!syncedWiki.vector_hash, 'wiki doc vector_hash should remain empty in revision-based vector sync');
    assert(Number(syncedWiki.vector_indexed_revision || 0) === Number(syncedWiki.revision || 0), 'wiki doc vector_indexed_revision should match revision');
    const rawDoc = getWikiDoc(dataRoot, raw.path, config);
    assert(rawDoc.vector_status === 'skipped', 'raw doc vector_status should be skipped');
    assert(!rawDoc.vector_hash, 'raw doc vector_hash should not be set');
    assert(Number(rawDoc.vector_indexed_revision || 0) === 0, 'raw doc vector_indexed_revision should remain zero');

    const rebuild = await rebuildVectorIndex(dataRoot, {}, config);
    assert(rebuild.ok, `vector rebuild failed: ${JSON.stringify(rebuild.errors || [])}`);
    stats = wikiStats(dataRoot, config);
    assert(Number(stats.vectorPending || 0) === 0, 'vector queue should be empty after rebuild');
    assert(embedding.requestCount > 0, 'embedding server should receive vector requests');
    console.log(JSON.stringify({ ok: true, processed: retry.processed + rebuild.processed, embeddingRequests: embedding.requestCount }));
  } finally {
    await embedding.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
