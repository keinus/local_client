/* eslint-disable no-console */
const {
  initWiki,
  createWikiDoc,
  retryVectorSyncQueue,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

async function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const embedding = await startSmokeEmbeddingServer({ dimensions: 8 });
  try {
    const dataRoot = tempDataRoot('local-rag-wiki-vector-manual-drain');
    const config = {
      wiki: {
        ...embedding.config.wiki,
        databaseMode: 'file',
        vectorSyncMode: 'after_commit',
        vectorSyncBatchSize: 1
      }
    };

    initWiki(dataRoot, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/manual-drain.md',
      title: 'Manual Drain',
      bodyMarkdown: '# Manual Drain\n\nVector sync should stay queued until Admin starts drain.'
    }, config);

    await wait(1250);
    const queued = wikiStats(dataRoot, config);
    assert(Number(queued.vectorPending || 0) === 1, `automatic drain must not process vector queue, got ${queued.vectorPending}`);
    assert(Number(queued.vectorQueue?.total || 0) === 1, `vectorQueue.total should be 1, got ${queued.vectorQueue?.total}`);
    assert(Number(queued.vectorQueue?.byOp?.upsert || 0) === 1, `upsert queue count should be 1, got ${queued.vectorQueue?.byOp?.upsert}`);
    assert(
      Array.isArray(queued.vectorQueue?.reasons) && queued.vectorQueue.reasons.some((row) => row.reason === 'pending_write' && row.count === 1),
      `queue reasons should include pending_write=1, got ${JSON.stringify(queued.vectorQueue?.reasons || [])}`
    );
    assert(queued.vectorReindex?.needed === true, 'queued vector rows should mark vector attention as needed');
    assert(
      Array.isArray(queued.vectorReindex?.reasons) && queued.vectorReindex.reasons.includes('queue_pending'),
      `vector reindex reasons should include queue_pending, got ${JSON.stringify(queued.vectorReindex?.reasons || [])}`
    );
    assert(embedding.requestCount === 0, `manual mode should not call embedding server before drain, got ${embedding.requestCount}`);

    const drained = await retryVectorSyncQueue(dataRoot, { limit: 1, batchSize: 1 }, config);
    assert(drained.ok, `manual vector drain should succeed: ${JSON.stringify(drained.errors || [])}`);
    const after = wikiStats(dataRoot, config);
    assert(Number(after.vectorPending || 0) === 0, `manual drain should clear queue, got ${after.vectorPending}`);
    assert(Number(after.vectorQueue?.total || 0) === 0, `vectorQueue.total should be 0 after drain, got ${after.vectorQueue?.total}`);

    console.log(JSON.stringify({ ok: true, before: queued.vectorQueue, after: after.vectorQueue, embeddingRequests: embedding.requestCount }));
  } finally {
    await embedding.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
