const COMPLETION_REVIEW_BUDGET_MS = 10 * 60 * 1000;

// The caller can share one deadline across the verdict and document comparison.
// Unlike stream-idle limits, neither tokens nor another request renew this budget.
function createCompletionReviewDeadline(options: any = {}) {
  const controller = new AbortController();
  const deadlineAt = Math.min(Number(options.reviewDeadlineAt) || Infinity, Date.now() + COMPLETION_REVIEW_BUDGET_MS);
  const abort = () => controller.abort(options.signal?.reason);
  const expire = () => controller.abort(new Error('completion_review_deadline'));
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener('abort', abort, { once: true });
  if (deadlineAt <= Date.now()) expire();
  const timer = setTimeout(expire, Math.max(0, deadlineAt - Date.now()));
  return {
    controller,
    expired: () => controller.signal.aborted && controller.signal.reason?.message === 'completion_review_deadline',
    dispose() {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
    }
  };
}

module.exports = { COMPLETION_REVIEW_BUDGET_MS, createCompletionReviewDeadline };
