/* eslint-disable no-console */
const {
  initWiki,
  addRawSource,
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

  let stats = wikiStats(dataRoot);
  assert(Number(stats.vectorPending || 0) > 0, 'wiki writes should enqueue vector sync');

  const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 });
  assert(retry.ok, `vector retry failed: ${JSON.stringify(retry.errors || [])}`);
  assert(retry.processed > 0, 'vector retry should process queued rows');

  const syncedRaw = getWikiDoc(dataRoot, raw.path);
  assert(syncedRaw.vector_status === 'synced', 'raw doc vector_status should be synced');
  assert(Boolean(syncedRaw.vector_hash), 'raw doc vector_hash should be set');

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
