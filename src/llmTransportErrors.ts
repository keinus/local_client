const TRANSIENT_TRANSPORT_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'ERR_STREAM_PREMATURE_CLOSE', 'HPE_INVALID_EOF_STATE',
  'provider_stream_terminated'
]);
const CONNECTION_FAILURE_CODES = new Set([
  ...TRANSIENT_TRANSPORT_CODES,
  'ENOTFOUND', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER'
]);

function transportErrorChain(error) {
  const pending = [error];
  const seen = new Set();
  const errors = [];
  while (pending.length && errors.length < 12) {
    const next = pending.shift();
    if (!next || typeof next !== 'object' || seen.has(next)) continue;
    seen.add(next);
    errors.push(next);
    if (next.cause) pending.push(next.cause);
    if (Array.isArray(next.errors)) pending.push(...next.errors.slice(0, 8));
  }
  return errors;
}

function isRetryableLlmTransportError(error) {
  const chain = transportErrorChain(error);
  if (chain.some(item => item.name === 'AbortError' || item.retryable === false || item.terminal === true)) return false;
  const codes = chain.map(item => String(item.code || '')).filter(Boolean);
  // Unknown protocol/TLS/configuration errors must not become network retries
  // just because fetch wraps them in a generic TypeError.
  if (codes.length) return codes.every(code => TRANSIENT_TRANSPORT_CODES.has(code));
  return chain.some(item => item.name === 'SocketError' || /^(?:fetch failed|terminated|other side closed)$/i.test(String(item.message || '')));
}

function llmConnectionFailureCode(error) {
  const chain = transportErrorChain(error);
  if (chain.some((item) => item.name === 'AbortError')) return '';
  const codes = chain.map((item) => item.code).filter(Boolean);
  return codes.reverse().find((code) => CONNECTION_FAILURE_CODES.has(code)) ||
    (!codes.length && isRetryableLlmTransportError(error) ? 'UNKNOWN_TRANSPORT_ERROR' : '');
}

function llmTransportErrorMessage(error, fallback = 'fetch failed') {
  const message = String(error?.message || error || fallback).trim() || fallback;
  const codes = [...new Set(transportErrorChain(error)
    .map(item => String(item.code || (item.name === 'SocketError' ? item.name : '')))
    .filter(code => /^[a-z0-9_]{1,80}$/i.test(code) && !message.includes(code)))];
  // Include diagnostic codes, never request headers, bodies, or URLs that may
  // carry credentials inside the nested fetch error.
  return codes.length ? `${message} (${codes.join(', ')})` : message;
}

module.exports = { isRetryableLlmTransportError, llmConnectionFailureCode, llmTransportErrorMessage };
