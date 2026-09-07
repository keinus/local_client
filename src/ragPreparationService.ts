const { buildRagResult } = require('./workers/ragWorker');
const { prepareMcpRagPayload } = require('./mcpRagSearch');
const { searchDeadline } = require('./searchBudget');

function createRagAbortError(reason = 'rag_prepare_aborted') {
  const err: any = new Error(String(reason || 'rag_prepare_aborted'));
  err.name = 'AbortError';
  err.reason = reason;
  return err;
}

function addRagPreparationTimings(result, startedAt, mode = 'worker') {
  if (result?.ragTrace && typeof result.ragTrace === 'object') {
    const totalMs = Date.now() - startedAt;
    const timings = result.ragTrace.timings && typeof result.ragTrace.timings === 'object'
      ? result.ragTrace.timings
      : {};
    result.ragTrace = {
      ...result.ragTrace,
      timings: {
        ...timings,
        provider_worker_mode: mode,
        provider_worker_total_ms: totalMs,
        provider_worker_overhead_ms: Math.max(0, totalMs - Number(timings.total_ms || 0))
      }
    };
  }
  return result;
}

async function prepareRag(workerData, options: any = {}) {
  const signal = options.signal || null;
  const abortReason = String(options.abortReason || 'rag_prepare_aborted');
  if (signal?.aborted) throw createRagAbortError(signal.reason || abortReason);

  const startedAt = Date.now();
  const deadlineMs = searchDeadline(options.deadlineMs);
  const externalPayloadPromise = prepareMcpRagPayload(workerData, {
    signal,
    deadlineMs,
    createMcpClient: options.createMcpClient
  });
  const result = await buildRagResult(workerData, {
    signal,
    deadlineMs,
    externalPayloadPromise,
    ...(typeof options.searchWikiDocs === 'function' ? { searchWikiDocs: options.searchWikiDocs } : {})
  });

  if (signal?.aborted) throw createRagAbortError(signal.reason || abortReason);
  return addRagPreparationTimings(result, startedAt, String(options.mode || 'inline'));
}

module.exports = {
  addRagPreparationTimings,
  createRagAbortError,
  prepareRag
};
