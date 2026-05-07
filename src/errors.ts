function createAppError(code, message, cause = null) {
  const err: any = new Error(String(message || code || 'internal_error'));
  err.code = String(code || 'internal_error');
  err.cause_detail = cause == null ? null : String(cause);
  return err;
}

function normalizeError(err, fallbackCode = 'internal_error') {
  if (!err) {
    return {
      code: fallbackCode,
      message: fallbackCode,
      cause: null
    };
  }
  const message = String(err.message || err.code || fallbackCode);
  const inferredCode =
    message === 'job_canceled' || message.startsWith('job_canceled:') ? 'job_canceled' : fallbackCode;
  const code = String(err.code || inferredCode);
  const cause = err.cause_detail != null ? String(err.cause_detail) : null;
  return { code, message, cause };
}

module.exports = {
  createAppError,
  normalizeError
};
