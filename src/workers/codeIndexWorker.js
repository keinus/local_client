const { parentPort, workerData } = require('node:worker_threads');
const { indexRepoResult } = require('../codeIndexer');
const { createAppError, normalizeError } = require('../errors');

async function main() {
  const payload = workerData && typeof workerData === 'object' ? workerData : {};
  const out = await indexRepoResult({
    dataRoot: String(payload.dataRoot || ''),
    codeKbId: String(payload.codeKbId || 'default'),
    repoRoot: String(payload.repoRoot || '.'),
    fullReindex: Boolean(payload.fullReindex),
    ragConfig: payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : undefined,
    upstreamConfig: payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : undefined,
    onStatus: (status) => {
      parentPort?.postMessage({ type: 'status', status: String(status || '') });
    },
    shouldCancel: () => false
  });
  if (!out.ok) {
    throw createAppError(out.error.code, out.error.message, out.error.cause);
  }
  const result = out.value;
  parentPort?.postMessage({ type: 'result', result });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'code_index_failed') });
});
