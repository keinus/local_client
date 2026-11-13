/* eslint-disable no-console */
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');

// Layout and requestAnimationFrame checks must run even when another window covers the test.
const ELECTRON_UI_SMOKE_FLAGS = ['--disable-gpu', '--disable-features=CalculateNativeWinOcclusion',
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}

async function configureIsolatedApp(dataRoot, options: any = {}) {
  ensureDataLayout(dataRoot);
  const config = loadRuntimeConfig(dataRoot);
  if (Object.prototype.hasOwnProperty.call(options, 'upstreamBaseUrl')) {
    config.upstream.baseUrl = String(options.upstreamBaseUrl || '');
  }
  if (Object.prototype.hasOwnProperty.call(options, 'upstreamModel')) {
    config.upstream.model = String(options.upstreamModel || '');
  }
  saveRuntimeConfig(dataRoot, config);
}

async function createIsolatedElectronEnv(prefix = 'local-rag-ui-smoke-') {
  const portableDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const env = {
    ...process.env,
    PORTABLE_EXECUTABLE_DIR: portableDir,
    PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE: '1'
  };
  const dataRoot = resolveDataRoot({ env });
  await configureIsolatedApp(dataRoot);
  return { env, portableDir, dataRoot };
}

function parseArgs(argv) {
  const out = {
    port: 9222
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = String(argv[index] || '');
    const next = argv[index + 1];
    if (token === '--port') {
      out.port = Math.max(1, Number(next || 9222) || 9222);
      index += 1;
    }
  }

  return out;
}

async function fetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`http_${resp.status}:${url}`);
    return resp.json();
  } finally {
    clearTimeout(timer);
  }
}

async function waitForDebugger(port, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const version = await fetchJson(`http://127.0.0.1:${port}/json/version`, 2000);
      if (version && version.webSocketDebuggerUrl) return version;
    } catch {
      // Retry until timeout.
    }
    await sleep(250);
  }
  throw new Error(`debugger_not_ready:${port}`);
}

async function pickPageTarget(port, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`, 3000);
      const page = (Array.isArray(targets) ? targets : []).find(
        (row) => String(row?.type || '') === 'page' && String(row?.url || '').includes('index.html')
      );
      if (page && page.webSocketDebuggerUrl) return page;
    } catch {
      // Retry until timeout.
    }
    await sleep(250);
  }
  throw new Error('page_target_not_found');
}

// The deadline lives in Node, so a suspended renderer cannot suspend it.
async function waitForEvaluation(client, expression, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await client.evaluate(expression, Math.max(1, deadline - Date.now()));
      if (value) return value;
    } catch (error) { lastError = error; }
    const remaining = deadline - Date.now();
    if (remaining > 0) await sleep(Math.min(50, remaining));
  }
  throw new Error(`cdp_condition_timeout:${timeoutMs}ms:${expression.slice(0, 160)}`, { cause: lastError });
}

class CdpClient {
  wsUrl: string;
  ws: WebSocket | null;
  id: number;
  pending: Map<number, { resolve: (value: any) => void; reject: (err: any) => void }>;
  timeoutMs: number;

  constructor(wsUrl, timeoutMs = 30000) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.timeoutMs = timeoutMs;
  }

  async connect(timeoutMs = this.timeoutMs) {
    const ws = new WebSocket(this.wsUrl);
    await new Promise<void>((resolve, reject) => {
      let connecting = true;
      const fail = (error) => {
        if (!connecting) return;
        connecting = false;
        clearTimeout(timer);
        reject(error);
        ws.close();
      };
      const timer = setTimeout(() => fail(new Error('cdp_connect_timeout')), timeoutMs);
      ws.addEventListener(
        'open',
        () => {
          if (!connecting) { ws.close(); return; }
          connecting = false;
          clearTimeout(timer);
          this.ws = ws;
          resolve();
        },
        { once: true }
      );
      ws.addEventListener(
        'error',
        (event) => {
          fail((event as any)?.error || new Error('websocket_open_failed'));
        },
        { once: true }
      );
      ws.addEventListener('message', (event) => {
        this.handleMessage(event);
      });
      ws.addEventListener('close', () => {
        fail(new Error('cdp_socket_closed'));
        if (this.ws === ws) {
          this.ws = null;
          this.rejectPending();
        }
      });
    });
  }

  handleMessage(event) {
    let payload = null;
    try {
      payload = JSON.parse(String(event.data || ''));
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object' || !payload.id) return;
    const entry = this.pending.get(payload.id);
    if (!entry) return;
    this.pending.delete(payload.id);
    if (payload.error) {
      entry.reject(new Error(`cdp_error:${payload.error.message || 'unknown'}`));
      return;
    }
    entry.resolve(payload.result || {});
  }

  async send(method, params: any = {}, timeoutMs = this.timeoutMs) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error('cdp_not_connected');
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const finish = (error, value?) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error(`cdp_request_timeout:${method}:${id}:${timeoutMs}ms`)), timeoutMs);
      this.pending.set(id, { resolve: value => finish(null, value), reject: error => finish(error) });
      try { this.ws.send(JSON.stringify({ id, method, params })); }
      catch (error) { finish(error); }
    });
  }

  async evaluate(expression, timeoutMs = this.timeoutMs) {
    const result: any = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    }, timeoutMs);
    if (result.exceptionDetails) {
      throw new Error(`runtime_exception:${result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'unknown'}`);
    }
    return result.result ? result.result.value : null;
  }

  rejectPending() {
    for (const entry of this.pending.values()) entry.reject(new Error('cdp_socket_closed'));
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    this.rejectPending();
    ws?.close();
  }
}

module.exports = {
  ELECTRON_UI_SMOKE_FLAGS,
  sleep,
  assert,
  findFreePort,
  configureIsolatedApp,
  createIsolatedElectronEnv,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  waitForEvaluation,
  CdpClient
};
