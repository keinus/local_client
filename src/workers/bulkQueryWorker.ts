const { parentPort, workerData } = require('node:worker_threads');
const { runBulkQueryResult, jobCanceled } = require('../bulkQuery');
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
  if (shouldCancel()) throw jobCanceled();

  const result = await runBulkQueryResult({
    dataRoot: String(payload.dataRoot || ''),
    kbId: String(payload.kbId || 'default'),
    sourceLayer: String(payload.sourceLayer || 'raw'),
    query: String(payload.query || ''),
    scope: String(payload.scope || 'selected_sources'),
    sourceUris: Array.isArray(payload.sourceUris) ? payload.sourceUris : [],
    outputFormat: String(payload.outputFormat || 'markdown'),
    scanUnit: String(payload.scanUnit || 'auto'),
    saveMode: String(payload.saveMode || 'derived_doc'),
    threshold: payload.threshold,
    ragConfig: payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : {},
    upstreamConfig: payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : {},
    jobId: String(payload.jobId || ''),
    onStatus: (row) => parentPort?.postMessage({ type: 'status', ...row }),
    onTrace: (row) => parentPort?.postMessage({ type: 'trace', row }),
    shouldCancel
  });

  parentPort?.postMessage({ type: 'result', result });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'bulk_query_worker_failed') });
});
