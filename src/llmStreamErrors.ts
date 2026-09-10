function isPrematureStreamEnd(error) {
  for (let cause = error, depth = 0; cause && depth < 5; cause = cause.cause, depth += 1) {
    if (['HPE_INVALID_EOF_STATE', 'UND_ERR_SOCKET', 'ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE'].includes(cause.code)) return true;
    if (cause.name === 'SocketError' || /^other side closed$/i.test(String(cause.message || ''))) return true;
    // Some Undici versions omit the llhttp code but retain its exact reason.
    if (/(?:^|\()Invalid EOF state\)?$/i.test(String(cause.message || ''))) return true;
  }
  return false;
}

module.exports = { isPrematureStreamEnd };
