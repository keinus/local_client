const { parentPort, workerData } = require('node:worker_threads');
const { ingestTextResult, ingestFileResult, ingestUrlResult } = require('../docIngest');
const { createAppError, normalizeError } = require('../errors');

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

async function run() {
  const payload = workerData && typeof workerData === 'object' ? workerData : {};
  const mode = String(payload.mode || '').toLowerCase();
  let result;

  const common = {
    dataRoot: String(payload.dataRoot || ''),
    kbId: String(payload.kbId || 'default'),
    docStoreMode: String(payload.docStoreMode || 'lancedb_prefer'),
    ragConfig: payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : undefined,
    upstreamConfig: payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : undefined,
    tags: Array.isArray(payload.tags) ? payload.tags : undefined,
    onStatus: (status) => parentPort?.postMessage({ type: 'status', status: String(status || '') }),
    shouldCancel
  };

  if (mode === 'text') {
    const out = await ingestTextResult({
      ...common,
      sourceUri: String(payload.sourceUri || ''),
      title: String(payload.title || 'paste'),
      text: String(payload.text || '')
    });
    if (!out.ok) throw createAppError(out.error.code, out.error.message, out.error.cause);
    result = out.value;
  } else if (mode === 'file') {
    const out = await ingestFileResult({
      ...common,
      title: String(payload.title || ''),
      filePath: String(payload.filePath || '')
    });
    if (!out.ok) throw createAppError(out.error.code, out.error.message, out.error.cause);
    result = out.value;
  } else if (mode === 'url') {
    const out = await ingestUrlResult({
      ...common,
      url: String(payload.url || ''),
      title: String(payload.title || ''),
      maxUrlBytes: Number(payload.maxUrlBytes || 20 * 1024 * 1024),
      redirectLimit: Number(payload.redirectLimit || 5),
      connectTimeoutMs: Number(payload.connectTimeoutMs || 5000),
      readTimeoutMs: Number(payload.readTimeoutMs || 30000)
    });
    if (!out.ok) throw createAppError(out.error.code, out.error.message, out.error.cause);
    result = out.value;
  } else {
    throw new Error(`invalid_doc_ingest_mode:${mode}`);
  }

  parentPort?.postMessage({ type: 'result', result });
}

run().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'doc_ingest_failed') });
});
