const { parentPort, workerData } = require('node:worker_threads');
const { importKbZip } = require('../wikiStore');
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
  await require('../knowledge/archivePreview').verifyArchive(String(payload.zipPath || ''),payload.expectedArchiveHash);
  const result = await importKbZip(String(payload.dataRoot || ''), {
    zipPath: String(payload.zipPath || ''),
    conflictPolicy: String(payload.conflictPolicy || 'overwrite'),
    maxExpandedBytes: payload.maxExpandedBytes,
    onStatus: (row) => parentPort?.postMessage({ type: 'status', ...row }),
    shouldCancel
  }, wikiConfig);

  parentPort?.postMessage({ type: 'result', result });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'wiki_kb_import_worker_failed') });
});
