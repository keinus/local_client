function signalError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const err: any = new Error(String(signal?.reason || 'mcp_operation_aborted'));
  err.name = 'AbortError';
  return err;
}

async function waitWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) throw signalError(signal);
  let listener;
  const aborted = new Promise((_, reject) => {
    listener = () => reject(signalError(signal));
    signal.addEventListener('abort', listener, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', listener);
  }
}

module.exports = { signalError, waitWithSignal };
