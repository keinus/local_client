const { EventEmitter } = require('node:events');
const { ragTraceHeaderValue } = require('./chat/ragDiagnostics');

// Preserve the chat stream format inside the main process without opening a socket.
function createChatResponse(signal) {
  const res = new EventEmitter();
  const headers = new Headers();
  let ragCitationHits = null;
  let streamController;
  let resolveResponse;
  let rejectResponse;
  const response = new Promise<Response>((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  const detach = () => signal.removeEventListener('abort', abort);
  const close = () => {
    detach();
    res.emit('close');
  };
  const stream = new ReadableStream({
    start(controller) { streamController = controller; },
    cancel() {
      if (res.writableEnded || res.destroyed) return;
      res.destroyed = true;
      close();
    }
  });
  res.setHeader = (key, value) => {
    if (!res.headersSent) headers.set(key, String(value));
  };
  res.setRagTrace = (trace) => {
    // Keep full passages on the in-process response. HTTP diagnostics stay compact.
    ragCitationHits = Array.isArray(trace.included_hits) ? trace.included_hits : null;
    const header = ragTraceHeaderValue(trace);
    if (header) res.setHeader('X-Rag-Trace', header);
  };
  res.writeHead = (status, values = {}) => {
    if (res.headersSent || res.destroyed) return;
    for (const [key, value] of Object.entries(values)) headers.set(key, String(value));
    res.headersSent = true;
    resolveResponse(Object.assign(new Response(stream, { status, headers }), { ragCitationHits }));
  };
  res.write = (chunk) => {
    if (res.writableEnded || res.destroyed) return false;
    if (!res.headersSent) res.writeHead(200);
    streamController.enqueue(Buffer.from(chunk));
    return true;
  };
  res.end = (chunk = null) => {
    if (res.writableEnded || res.destroyed) return;
    if (chunk != null) res.write(chunk);
    if (!res.headersSent) res.writeHead(200);
    res.writableEnded = true;
    streamController.close();
    close();
  };
  res.fail = (err) => {
    if (res.writableEnded || res.destroyed) return;
    res.destroyed = true;
    rejectResponse(err);
    streamController.error(err);
    close();
  };
  const abort = () => {
    const err = new Error(String(signal.reason || 'chat_aborted'));
    err.name = 'AbortError';
    res.fail(err);
  };
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  return { res, response };
}

module.exports = { createChatResponse };
