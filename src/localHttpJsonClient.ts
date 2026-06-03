const http = require('node:http');
const https = require('node:https');

function createAbortError(reason = 'aborted') {
  const err: any = new Error(String(reason || 'aborted'));
  err.name = 'AbortError';
  err.reason = reason;
  return err;
}

function normalizeHeaders(headers: any = {}) {
  const out: any = {};
  for (const [key, value] of Object.entries(headers || {})) {
    if (value == null) continue;
    out[String(key)] = String(value);
  }
  return out;
}

function responseHeaders(rawHeaders: any = {}) {
  return {
    get(name) {
      const key = String(name || '').toLowerCase();
      const value = rawHeaders[key];
      if (value == null) return null;
      if (Array.isArray(value)) return value.join(', ');
      return String(value);
    }
  };
}

function responsePayload(status, headers, text) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: responseHeaders(headers),
    text: async () => text,
    json: async () => JSON.parse(text)
  };
}

function bodyBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  if (input == null) return Buffer.alloc(0);
  return Buffer.from(JSON.stringify(input), 'utf8');
}

function postJson(url, options: any = {}) {
  return new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal?.aborted) {
      reject(createAbortError(signal.reason || 'aborted'));
      return;
    }

    let parsed;
    try {
      parsed = new URL(String(url || ''));
    } catch {
      reject(new Error('invalid_url'));
      return;
    }

    const transport = parsed.protocol === 'https:' ? https : parsed.protocol === 'http:' ? http : null;
    if (!transport) {
      reject(new Error('unsupported_protocol'));
      return;
    }

    const payload = bodyBuffer(options.body);
    const headers = {
      'Content-Type': 'application/json',
      ...normalizeHeaders(options.headers),
      'Content-Length': String(payload.length)
    };
    const timeoutMs = Math.max(1, Number(options.timeoutMs || 600000));
    const timeoutCode = String(options.timeoutCode || 'local_provider_timeout');
    let settled = false;
    let req: any = null;

    const cleanup = () => {
      signal?.removeEventListener?.('abort', abortBySignal);
    };
    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const abortBySignal = () => {
      const err = createAbortError(signal?.reason || 'aborted');
      if (req) {
        req.destroy(err);
      } else {
        finishReject(err);
      }
    };

    req = transport.request(
      parsed,
      {
        method: 'POST',
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          finishResolve(responsePayload(Number(res.statusCode || 0), res.headers || {}, text));
        });
        res.on('error', finishReject);
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(timeoutCode));
    });
    req.on('error', (err) => {
      if (signal?.aborted) {
        finishReject(createAbortError(signal.reason || 'aborted'));
        return;
      }
      finishReject(err);
    });

    signal?.addEventListener?.('abort', abortBySignal, { once: true });
    req.write(payload);
    req.end();
  });
}

function postJsonFetch(url, options: any = {}) {
  const method = String(options.method || 'POST').trim().toUpperCase();
  if (method !== 'POST') {
    return Promise.reject(new Error(`unsupported_method:${method}`));
  }
  return postJson(url, {
    headers: options.headers,
    body: options.body,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    timeoutCode: options.timeoutCode
  });
}

module.exports = {
  postJson,
  postJsonFetch
};
