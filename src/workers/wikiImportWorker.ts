const { parentPort, workerData } = require('node:worker_threads');
const { importMarkdownFolder } = require('../wikiStore');
const { normalizeError } = require('../errors');
const { createWorkerCancelTracker } = require('./workerCancel');

const shouldCancel = createWorkerCancelTracker(parentPort, workerData);

async function main() {
  const payload = workerData && typeof workerData === 'object' ? workerData : {};
  if (shouldCancel()) {
    const err = new Error('job_canceled');
    (err as any).code = 'job_canceled';
    throw err;
  }

  const wikiConfig = {
    ...(payload.wikiConfig && typeof payload.wikiConfig === 'object' ? payload.wikiConfig : {}),
    databaseMode: 'file'
  };
  const result = importMarkdownFolder(String(payload.dataRoot || ''), {
    folderPath: String(payload.folderPath || ''),
    targetMode: String(payload.targetMode || 'folder_name'),
    targetPath: String(payload.targetPath || ''),
    conflictPolicy: String(payload.conflictPolicy || 'skip'),
    onStatus: (row) => parentPort?.postMessage({ type: 'status', ...row }),
    shouldCancel
  }, wikiConfig);

  parentPort?.postMessage({ type: 'result', result });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'wiki_import_worker_failed') });
});
