/* eslint-disable no-console */
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');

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

async function configureIsolatedProviderPort(dataRoot, options: any = {}) {
  ensureDataLayout(dataRoot);
  const config = loadRuntimeConfig(dataRoot);
  config.provider.port = await findFreePort();
  if (Object.prototype.hasOwnProperty.call(options, 'upstreamBaseUrl')) {
    config.upstream.baseUrl = String(options.upstreamBaseUrl || '');
  }
  if (Object.prototype.hasOwnProperty.call(options, 'upstreamModel')) {
    config.upstream.model = String(options.upstreamModel || '');
  }
  saveRuntimeConfig(dataRoot, config);
  return config.provider.port;
}

async function createIsolatedElectronEnv(prefix = 'local-rag-ui-smoke-') {
  const portableDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const env = {
    ...process.env,
    PORTABLE_EXECUTABLE_DIR: portableDir,
    PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE: '1'
  };
  const dataRoot = resolveDataRoot({ env });
  const providerPort = await configureIsolatedProviderPort(dataRoot);
  return { env, portableDir, dataRoot, providerPort };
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

class CdpClient {
  wsUrl: string;
  ws: WebSocket | null;
  id: number;
  pending: Map<number, { resolve: (value: any) => void; reject: (err: any) => void }>;

  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
  }

  async connect() {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      ws.addEventListener(
        'open',
        () => {
          this.ws = ws;
          resolve();
        },
        { once: true }
      );
      ws.addEventListener(
        'error',
        (event) => {
          reject((event as any)?.error || new Error('websocket_open_failed'));
        },
        { once: true }
      );
      ws.addEventListener('message', (event) => {
        this.handleMessage(event);
      });
      ws.addEventListener('close', () => {
        for (const { reject: rejectPending } of this.pending.values()) {
          rejectPending(new Error('cdp_socket_closed'));
        }
        this.pending.clear();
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

  async send(method, params: any = {}) {
    if (!this.ws) throw new Error('cdp_not_connected');
    const id = ++this.id;
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.ws.send(JSON.stringify({ id, method, params }));
    return promise;
  }

  async evaluate(expression) {
    const result: any = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error(`runtime_exception:${result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'unknown'}`);
    }
    return result.result ? result.result.value : null;
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

module.exports = {
  sleep,
  assert,
  findFreePort,
  configureIsolatedProviderPort,
  createIsolatedElectronEnv,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
};
