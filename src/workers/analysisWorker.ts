const { parentPort, workerData } = require('node:worker_threads');
const { runKnowledgeAnalysisResult, jobCanceled } = require('../knowledgeAnalysis');
const { normalizeError } = require('../errors');
const { createWorkerCancelTracker } = require('./workerCancel');

const shouldCancel = createWorkerCancelTracker(parentPort, workerData);

async function main() {
  const payload = workerData && typeof workerData === 'object' ? workerData : {};
  if (shouldCancel()) throw jobCanceled();

  const result = await runKnowledgeAnalysisResult({
    dataRoot: String(payload.dataRoot || ''),
    kbId: String(payload.kbId || 'default'),
    sourceLayer: String(payload.sourceLayer || 'raw'),
    scope: String(payload.scope || 'all'),
    sourceUris: Array.isArray(payload.sourceUris) ? payload.sourceUris : [],
    goal: String(payload.goal || ''),
    ragConfig: payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : {},
    upstreamConfig: payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : {},
    writebackMode: String(payload.writebackMode || ''),
    jobId: String(payload.jobId || ''),
    onStatus: (row) => parentPort?.postMessage({ type: 'status', ...row }),
    onTrace: (row) => parentPort?.postMessage({ type: 'trace', row }),
    onEvidence: (row) => parentPort?.postMessage({ type: 'evidence', row }),
    shouldCancel
  });

  parentPort?.postMessage({ type: 'result', result });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'analysis_worker_failed') });
});
