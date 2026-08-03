/* eslint-disable no-console */
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const {
  initWiki,
  createWikiDoc,
  getWikiDoc,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

function runVectorWorker(workerData): Promise<any> {
  const workerFile = path.join(__dirname, '..', 'src', 'workers', 'wikiVectorSyncWorker.js');
  return new Promise((resolve, reject) => {
    const messages: any[] = [];
    const worker = new Worker(workerFile, { workerData });
    worker.on('message', (message) => {
      messages.push(message);
      if (message?.type === 'result') {
        resolve({ result: message.result, messages });
      } else if (message?.type === 'error') {
        reject(new Error(`${message.error?.code || 'worker_error'}:${message.error?.message || 'unknown'}`));
      }
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code !== 0) reject(new Error(`worker_exit_${code}`));
    });
  });
}

async function main() {
  const { runWikiVectorSyncTask } = require('../src/wikiVectorSyncTask');
  const embedding = await startSmokeEmbeddingServer({ dimensions: 8 });
  try {
    const dataRoot = tempDataRoot('local-rag-wiki-vector-worker');
    const wikiConfig = {
      ...embedding.config.wiki,
      databaseMode: 'file',
      vectorSyncMode: 'manual',
      vectorSyncBatchSize: 1
    };
    const config = { wiki: wikiConfig };

    const sharedDataRoot = tempDataRoot('local-rag-wiki-vector-shared-task');
    initWiki(sharedDataRoot, config);
    createWikiDoc(sharedDataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/vector-shared-task.md',
      title: 'Vector Shared Task',
      bodyMarkdown: '# Vector Shared Task\n\nTransport-neutral vector sync should preserve worker behavior.'
    }, config);
    const sharedStatuses: any[] = [];
    const sharedResult = await runWikiVectorSyncTask({
      mode: 'retry',
      dataRoot: sharedDataRoot,
      wikiConfig,
      limit: 1,
      batchSize: 1,
      progressTotal: 1,
      progressIntervalMs: 1
    }, {
      shouldCancel: () => false,
      onStatus: (message) => sharedStatuses.push(message)
    });
    assert(sharedResult?.ok && Number(sharedResult.processed || 0) === 1,
      `shared vector task should process one row: ${JSON.stringify(sharedResult)}`);
    assert(sharedStatuses.some((message) => message?.type === 'status' && message.status === 'running'),
      'shared vector task should emit running status messages');
    assert(Number(wikiStats(sharedDataRoot, config).vectorPending || 0) === 0,
      'shared vector task should clear its durable queue');

    initWiki(dataRoot, config);
    const doc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/vector-worker.md',
      title: 'Vector Worker',
      bodyMarkdown: '# Vector Worker\n\nWorker based vector sync should leave the main process idle.'
    }, config);

    const before = wikiStats(dataRoot, config);
    assert(Number(before.vectorPending || 0) === 1, `expected one queued vector row, got ${before.vectorPending}`);

    const { result, messages } = await runVectorWorker({
      mode: 'retry',
      dataRoot,
      wikiConfig,
      limit: 1,
      batchSize: 1,
      progressTotal: 1,
      progressIntervalMs: 1
    });

    assert(result?.ok, `worker vector retry should succeed: ${JSON.stringify(result?.errors || [])}`);
    assert(Number(result.processed || 0) === 1, `worker should process one queued doc, got ${result.processed}`);
    assert(messages.some((message) => message?.type === 'status' && message.status === 'running'), 'worker should emit running status');

    const after = wikiStats(dataRoot, config);
    assert(Number(after.vectorPending || 0) === 0, `worker should drain vector queue, got ${after.vectorPending}`);
    const synced = getWikiDoc(dataRoot, doc.path, config);
    assert(synced.vector_status === 'synced', `worker should mark doc synced, got ${synced.vector_status}`);
    assert(!synced.vector_hash, 'worker should leave vector hash empty');
    assert(Number(synced.vector_indexed_revision || 0) === Number(synced.revision || 0), 'worker should persist indexed revision');

    const bulkDataRoot = tempDataRoot('local-rag-wiki-vector-worker-bulk-drain');
    const bulkQueueConfig = {
      wiki: {
        ...wikiConfig,
        vectorSyncBatchSize: 64
      }
    };
    initWiki(bulkDataRoot, bulkQueueConfig);
    for (let index = 0; index < 1001; index += 1) {
      const title = `Vector Worker Bulk ${index}`;
      const bodyMarkdown = `Vector worker bulk drain ${index} should process queued docs beyond the legacy 1000-row cap.`;
      createWikiDoc(bulkDataRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/vector-worker-bulk-${index}.md`,
        title,
        bodyMarkdown
      }, bulkQueueConfig);
    }
    const bulkBefore = wikiStats(bulkDataRoot, bulkQueueConfig);
    assert(Number(bulkBefore.vectorPending || 0) === 1001, `expected 1001 queued vector rows, got ${bulkBefore.vectorPending}`);

    const { result: bulkResult } = await runVectorWorker({
      mode: 'retry',
      dataRoot: bulkDataRoot,
      wikiConfig: bulkQueueConfig.wiki,
      limit: 1001,
      batchSize: 64,
      progressTotal: 1001,
      progressIntervalMs: 1
    });

    assert(bulkResult?.ok, `worker bulk drain should succeed: ${JSON.stringify(bulkResult?.errors || [])}`);
    assert(Number(bulkResult.processed || 0) === 1001, `worker should drain all 1001 queued docs, got ${bulkResult.processed}`);
    assert(Number(bulkResult.skipped || 0) === 0, `pre-synced drain should not skip docs, got ${bulkResult.skipped}`);
    const bulkAfter = wikiStats(bulkDataRoot, bulkQueueConfig);
    assert(Number(bulkAfter.vectorPending || 0) === 0, `worker bulk drain should clear queue, got ${bulkAfter.vectorPending}`);

    console.log(JSON.stringify({
      ok: true,
      processed: result.processed,
      sharedProcessed: sharedResult.processed,
      messages: messages.length,
      embeddingRequests: embedding.requestCount,
      bulkProcessed: bulkResult.processed
    }));
  } finally {
    await embedding.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
