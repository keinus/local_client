const { parentPort, workerData } = require('node:worker_threads');
const { normalizeError } = require('../errors');
const { createWikiVectorEmbeddingRpcClient } = require('../wikiVectorEmbeddingRpc');
const { runWikiVectorSyncTask } = require('../wikiVectorSyncTask');
const { createWorkerCancelTracker } = require('./workerCancel');

const transport = {
  postMessage: (message) => parentPort?.postMessage(message),
  onMessage: (listener) => {
    parentPort?.on('message', listener);
    return () => parentPort?.off?.('message', listener);
  }
};

createWikiVectorEmbeddingRpcClient(transport);

runWikiVectorSyncTask(workerData, {
  shouldCancel: createWorkerCancelTracker(parentPort, workerData),
  onStatus: (message) => parentPort?.postMessage(message)
}).then(
  (result) => parentPort?.postMessage({ type: 'result', result }),
  (err) => parentPort?.postMessage({
    type: 'error',
    error: normalizeError(err, 'wiki_vector_sync_worker_failed')
  })
);
