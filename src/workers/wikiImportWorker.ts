const { parentPort, workerData } = require('node:worker_threads');
const { importMarkdownFolder } = require('../wikiStore');
const { normalizeError } = require('../errors');

const cancelState =
  workerData?.cancelBuffer instanceof SharedArrayBuffer ? new Int32Array(workerData.cancelBuffer) : null;
let cancelRequested = false;
parentPort?.on('message', (msg) => {
  if (msg && typeof msg === 'object' && msg.type === 'cancel') {
    cancelRequested = true;
    if (cancelState) {
      Atomics.store(cancelState, 0, 1);
    }
  }
});
parentPort?.unref?.();

function shouldCancel() {
  return cancelRequested || Boolean(cancelState && Atomics.load(cancelState, 0) === 1);
}

async function main() {
  const payload = workerData && typeof workerData === 'object' ? workerData : {};
  if (shouldCancel()) {
    const err = new Error('job_canceled');
    (err as any).code = 'job_canceled';
    throw err;
  }

  const result = importMarkdownFolder(String(payload.dataRoot || ''), {
    folderPath: String(payload.folderPath || ''),
    targetMode: String(payload.targetMode || 'folder_name'),
    targetPath: String(payload.targetPath || ''),
    conflictPolicy: String(payload.conflictPolicy || 'skip'),
    onStatus: (row) => parentPort?.postMessage({ type: 'status', ...row }),
    shouldCancel
  }, payload.wikiConfig && typeof payload.wikiConfig === 'object' ? payload.wikiConfig : {});

  parentPort?.postMessage({ type: 'result', result });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'wiki_import_worker_failed') });
});
