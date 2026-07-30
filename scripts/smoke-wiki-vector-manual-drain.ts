/* eslint-disable no-console */
const {
  initWiki,
  createWikiDoc,
  retryVectorSyncQueue,
  setBackgroundVectorDrainRunner,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

async function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, timeoutMs = 10000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const value = check();
    if (value) return value;
    await wait(50);
  }
  throw new Error(`wait_timeout:${timeoutMs}`);
}

async function main() {
  const embedding = await startSmokeEmbeddingServer({ dimensions: 8 });
  try {
    const manualRoot = tempDataRoot('local-rag-wiki-vector-manual-drain');
    const manualConfig = {
      wiki: {
        ...embedding.config.wiki,
        databaseMode: 'file',
        vectorSyncMode: 'manual',
        vectorSyncBatchSize: 1
      }
    };

    initWiki(manualRoot, manualConfig);
    createWikiDoc(manualRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/manual-drain.md',
      title: 'Manual Drain',
      bodyMarkdown: '# Manual Drain\n\nVector sync should stay queued until Admin starts drain.'
    }, manualConfig);

    await wait(1250);
    const queued = wikiStats(manualRoot, manualConfig);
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

    const drained = await retryVectorSyncQueue(manualRoot, { limit: 1, batchSize: 1 }, manualConfig);
    assert(drained.ok, `manual vector drain should succeed: ${JSON.stringify(drained.errors || [])}`);
    const after = wikiStats(manualRoot, manualConfig);
    assert(Number(after.vectorPending || 0) === 0, `manual drain should clear queue, got ${after.vectorPending}`);
    assert(Number(after.vectorQueue?.total || 0) === 0, `vectorQueue.total should be 0 after drain, got ${after.vectorQueue?.total}`);

    const requestsAfterManual = embedding.requestCount;
    const autoRoot = tempDataRoot('local-rag-wiki-vector-background-drain');
    const autoConfig = {
      wiki: {
        ...embedding.config.wiki,
        databaseMode: 'file',
        vectorSyncMode: 'after_commit',
        vectorSyncBatchSize: 1
      }
    };
    setBackgroundVectorDrainRunner((runnerDataRoot, runnerInput, runnerConfig, options) => {
      return retryVectorSyncQueue(runnerDataRoot, {
        ...runnerInput,
        shouldCancel: () => options?.signal?.aborted === true
      }, runnerConfig);
    });
    initWiki(autoRoot, autoConfig);
    createWikiDoc(autoRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/background-drain.md',
      title: 'Background Drain',
      bodyMarkdown: '# Background Drain\n\nVector sync should drain automatically after commit.'
    }, autoConfig);
    const autoAfter = await waitFor(() => {
      const stats = wikiStats(autoRoot, autoConfig);
      return Number(stats.vectorPending || 0) === 0 ? stats : null;
    });
    assert(embedding.requestCount > requestsAfterManual, 'after_commit mode should call embedding server in the background');

    console.log(JSON.stringify({
      ok: true,
      manualBefore: queued.vectorQueue,
      manualAfter: after.vectorQueue,
      backgroundAfter: autoAfter.vectorQueue,
      embeddingRequests: embedding.requestCount
    }));
    setBackgroundVectorDrainRunner(null);
  } finally {
    await embedding.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
