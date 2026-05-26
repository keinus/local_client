const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { normalizeError } = require('./errors');

function createAbortError(reason = 'aborted') {
  const err: any = new Error(String(reason || 'aborted'));
  err.name = 'AbortError';
  err.reason = reason;
  return err;
}

function startRagWorker(workerData, onMessage, onError, onExit) {
  const worker = new Worker(path.join(__dirname, 'workers', 'ragWorker.js'), { workerData });
  worker.on('message', onMessage);
  worker.on('error', onError);
  worker.on('exit', onExit);
  return worker;
}

function runRagWorkerOnce(options: any = {}) {
  const workerData = options.workerData || {};
  const signal = options.signal || null;
  const abortReason = String(options.abortReason || 'rag_worker_aborted');
  const mode = String(options.mode || 'worker');
  const applyTimings = typeof options.applyTimings === 'function'
    ? options.applyTimings
    : (result, startedAt) => result;

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let settled = false;
    let worker;
    const cleanup = () => {
      signal?.removeEventListener?.('abort', handleAbort);
    };
    const settleResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const handleAbort = () => {
      if (settled) return;
      if (worker) void worker.terminate();
      settleReject(createAbortError(signal?.reason || abortReason));
    };

    if (signal?.aborted) {
      settleReject(createAbortError(signal.reason || abortReason));
      return;
    }

    worker = startRagWorker(
      workerData,
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'result') {
          settleResolve(applyTimings(msg.result || null, startedAt, mode));
          return;
        }
        if (msg.type === 'error') {
          const e = normalizeError(msg.error, 'rag_worker_failed');
          settleReject(new Error(`${e.code}:${e.message}`));
        }
      },
      (err) => {
        settleReject(new Error(err && err.message ? err.message : 'rag_worker_error'));
      },
      () => {
        settleReject(new Error('rag_worker_exited_without_result'));
      }
    );
    signal?.addEventListener?.('abort', handleAbort, { once: true });
  });
}

module.exports = {
  createAbortError,
  startRagWorker,
  runRagWorkerOnce
};
