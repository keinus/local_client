/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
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
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      ws.addEventListener('open', () => {
        this.ws = ws;
        resolve();
      }, { once: true });
      ws.addEventListener('error', (event) => {
        reject(event?.error || new Error('websocket_open_failed'));
      }, { once: true });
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

  async send(method, params = {}) {
    if (!this.ws) throw new Error('cdp_not_connected');
    const id = ++this.id;
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.ws.send(JSON.stringify({ id, method, params }));
    return promise;
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error(`runtime_exception:${result.exceptionDetails.text || 'unknown'}`);
    }
    return result.result ? result.result.value : null;
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

function buildExpression(repoRoot) {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 60000, stepMs = 250) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout');
      }

      await waitFor(() => window.appApi && typeof window.appApi.startCodeIndexRepoJob === 'function');
      const repoRoot = ${JSON.stringify(repoRoot)};
      let finalJob = null;
      try {
        const started = await window.appApi.startCodeIndexRepoJob({
          codeKbId: 'default',
          repoRoot,
          fullReindex: false
        });
        const jobId = String(started && started.job_id || '');
        if (!jobId) throw new Error('missing_job_id');
        finalJob = await waitFor(async () => {
          const row = await window.appApi.getJob({ jobId });
          if (!row) return null;
          if (['completed', 'failed', 'canceled'].includes(String(row.status || ''))) {
            return row;
          }
          return null;
        });
        if (String(finalJob.status || '') !== 'completed') {
          throw new Error(String(finalJob.error || finalJob.status || 'code_index_failed'));
        }
        const repos = await window.appApi.listIndexedRepos({ codeKbId: 'default' });
        const found = (repos || []).find((row) => String(row && row.repo_root || '') === repoRoot);
        if (!found) throw new Error('indexed_repo_missing');
        return {
          ok: true,
          job_id: jobId,
          job_status: String(finalJob.status || ''),
          repo_root: repoRoot,
          files: Number(finalJob.result && finalJob.result.files || 0),
          chunks: Number(finalJob.result && finalJob.result.chunks || 0),
          listed_files: Number(found.file_count || 0),
          listed_chunks: Number(found.chunk_count || 0)
        };
      } finally {
        try {
          await window.appApi.removeIndexedRepo({ codeKbId: 'default', repoRoot });
        } catch {
          // Best effort cleanup only.
        }
      }
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-ui-code-repo-'));
  fs.writeFileSync(path.join(repoRoot, 'sample.js'), 'const value = 1;\nfunction read(){ return value; }\n', 'utf8');

  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    const result = await client.evaluate(buildExpression(repoRoot));
    assert(result && result.ok === true, 'expected ok result');
    assert(result.files > 0, `expected files > 0 got ${result && result.files}`);
    assert(result.chunks > 0, `expected chunks > 0 got ${result && result.chunks}`);
    console.log(JSON.stringify(result));
  } finally {
    client.close();
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
