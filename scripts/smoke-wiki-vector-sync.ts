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
const { assert, tempDataRoot, sampleRawMarkdown } = require('./wiki-smoke-utils');

async function main() {
  const support = getWikiVectorSupportStatus();
  assert(support.ok, `LanceDB support required for vector smoke: ${(support.errors || []).join(' | ')}`);

  const dataRoot = tempDataRoot('local-rag-wiki-vector');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'Vector Source',
    path: 'raw/vector-source.md',
    bodyMarkdown: sampleRawMarkdown('Vector Source')
  });
  const wiki = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    path: 'wiki/sources/vector-source.md',
    title: 'Vector Source',
    summary: 'Wiki pages are vector indexed.',
    bodyMarkdown: '# Vector Source\n\nWiki pages are vector indexed; raw sources are not default KB vectors.',
    tags: ['vector']
  });
  updateWikiDoc(dataRoot, wiki.path, {
    bodyMarkdown: '# Vector Source\n\nWiki pages are vector indexed after edits; raw sources are not default KB vectors.',
    summary: 'Wiki pages are vector indexed after edits.'
  });
  updateWikiDoc(dataRoot, wiki.path, {
    bodyMarkdown: '# Vector Source\n\nWiki pages are vector indexed after repeated edits; raw sources are not default KB vectors.',
    summary: 'Wiki pages are vector indexed after repeated edits.'
  });

  let stats = wikiStats(dataRoot);
  assert(Number(stats.vectorPending || 0) > 0, 'wiki writes should enqueue vector sync');
  assert(Number(stats.vectorPending || 0) === 1, 'wiki vector queue should coalesce repeated writes per doc');

  const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 });
  assert(retry.ok, `vector retry failed: ${JSON.stringify(retry.errors || [])}`);
  assert(retry.processed > 0, 'vector retry should process queued rows');

  const syncedWiki = getWikiDoc(dataRoot, wiki.path);
  assert(syncedWiki.vector_status === 'synced', 'wiki doc vector_status should be synced');
  assert(Boolean(syncedWiki.vector_hash), 'wiki doc vector_hash should be set');
  const rawDoc = getWikiDoc(dataRoot, raw.path);
  assert(rawDoc.vector_status === 'skipped', 'raw doc vector_status should be skipped');
  assert(!rawDoc.vector_hash, 'raw doc vector_hash should not be set');

  const rebuild = await rebuildVectorIndex(dataRoot);
  assert(rebuild.ok, `vector rebuild failed: ${JSON.stringify(rebuild.errors || [])}`);
  stats = wikiStats(dataRoot);
  assert(Number(stats.vectorPending || 0) === 0, 'vector queue should be empty after rebuild');
  console.log(JSON.stringify({ ok: true, processed: retry.processed + rebuild.processed }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
