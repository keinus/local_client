const { StringDecoder } = require('node:string_decoder');

// Only protocol handling belongs here; Codex owns agent execution and retries.
function createCodexClient(child, options: any = {}) {
  const decoder = new StringDecoder('utf8');
  const pending = new Map();
  const listeners = new Set<(error: Error) => void>();
  let nextId = 1;
  let buffer = '';
  let failure: any = null;
  let closePromise = null;

  function fail(error) {
    if (failure) return;
    failure = error instanceof Error ? error : new Error(String(error));
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(failure);
    }
    pending.clear();
    options.onClose?.(failure);
    for (const listener of listeners) listener(failure);
  }

  function send(message) {
    if (failure) throw failure;
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch (error) {
      fail(error);
      throw failure;
    }
  }

  function handleLine(line) {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch {
      fail(new Error('codex_invalid_json'));
      return;
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      fail(new Error('codex_invalid_message'));
      return;
    }
    if (typeof message.method === 'string') {
      try {
        if (message.id != null) {
          if (options.onRequest) options.onRequest(message);
          else send({ id: message.id, error: { code: -32601, message: 'Unsupported client request' } });
        } else options.onNotification?.(message);
      } catch (error) { fail(error); }
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      const error: any = new Error(String(message.error.message || 'codex_request_failed'));
      error.code = message.error.code;
      error.data = message.error.data;
      entry.reject(error);
    } else entry.resolve(message.result);
  }

  child.stdout.on('data', (chunk) => {
    if (failure) return;
    buffer += decoder.write(Buffer.from(chunk));
    let end;
    while ((end = buffer.indexOf('\n')) >= 0 && !failure) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      handleLine(line);
    }
    if (buffer.length > 64 * 1024 * 1024) fail(new Error('codex_message_too_large'));
  });
  child.on('error', (error) => fail(new Error(`codex_process_error:${error.code || 'unknown'}`)));
  child.on('exit', (code, signal) => fail(new Error(`codex_process_exit:${code ?? signal ?? 'unknown'}`)));
  child.on('close', (code) => fail(new Error(`codex_process_exit:${code ?? 'unknown'}`)));
  child.stdin.on('error', () => fail(new Error('codex_stdin_closed')));
  child.stdout.on('error', () => fail(new Error('codex_stdout_closed')));
  child.stdout.on('end', () => fail(new Error('codex_stdout_closed')));
  // Drain stderr without putting provider credentials or user content in logs.
  child.stderr?.on('data', () => {});

  return {
    request(method, params: any = {}, timeoutMs = options.requestTimeoutMs || 30000) {
      if (failure) return Promise.reject(failure);
      const id = nextId++;
      return new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`codex_request_timeout:${method}`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        try { send({ id, method, params }); } catch { /* fail rejected the request */ }
      });
    },
    notify: (method, params: any = {}) => send({ method, params }),
    respond: (id, result) => send({ id, result }),
    reject: (id, message = 'Unsupported client request') => send({ id, error: { code: -32601, message } }),
    onClose(listener) {
      listeners.add(listener);
      if (failure) listener(failure);
      return () => listeners.delete(listener);
    },
    get closed() { return Boolean(failure); },
    close() {
      if (!closePromise) closePromise = (async () => {
        fail(new Error('codex_client_closed'));
        child.stdin.end();
        if (child.stop) await child.stop();
        else child.kill();
      })();
      return closePromise;
    }
  };
}

module.exports = { createCodexClient };
