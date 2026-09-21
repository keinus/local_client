// Retrieval gets 1900ms; leave 100ms of the 2s target for context/transport.
// Deadlines bound waits, not synchronous JS or uncancellable native I/O.
const SEARCH_BUDGET_MS = 1900;
// Candidate searches must leave time to validate current document heads and
// finish evidence reads, including on a cold or busy local index.
const ANN_RESERVE_MS = 500;

function searchDeadline(value?: number) {
  const now = Date.now();
  return Number.isFinite(value) ? Math.min(Number(value), now + SEARCH_BUDGET_MS) : now + SEARCH_BUDGET_MS;
}

function withinSearchBudget(operation, deadlineMs, signal?: AbortSignal, code = 'search_budget_exhausted') {
  const controller = new AbortController();
  return new Promise<any>((resolve, reject) => {
    let timer;
    let settled = false;
    const finish = (error, value?) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(value);
    };
    const stop = (reason) => {
      const error = new Error(String(reason || code));
      controller.abort(error);
      finish(error);
    };
    const onAbort = () => stop(signal?.reason || 'search_aborted');
    if (signal?.aborted) return onAbort();
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) return stop(code);
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => stop(code), remaining);
    // Observe late native failures without starting another stage after expiry.
    Promise.resolve().then(() => {
      if (controller.signal.aborted) throw controller.signal.reason;
      return operation(controller.signal);
    }).then((value) => finish(null, value), (error) => finish(error));
  });
}

module.exports = { SEARCH_BUDGET_MS, ANN_RESERVE_MS, searchDeadline, withinSearchBudget };
