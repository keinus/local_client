async function fetchWithTimeout(url, options: any = {}, timeoutMs = 60000, timeoutCode = 'request_timeout', fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeoutCode), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(String(timeoutCode || 'request_timeout'));
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  fetchWithTimeout
};
