/* eslint-disable no-console */
const fs = require('node:fs');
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

function buildExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000, stepMs = 200) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout');
      }

      await waitFor(() => window.appApi && typeof window.appApi.startDocIngestTextJob === 'function');

      const marker = 'ipc-smoke-' + Date.now() + '-' + Math.random().toString(16).slice(2);
      const sourceUri = 'paste://' + marker;
      const title = 'IPC Smoke Doc ' + marker;
      const text = [
        '# IPC Smoke',
        '',
        'alpha beta gamma',
        'marker=' + marker,
        'nomic builtin document add validation'
      ].join('\\n');

      let finalJob = null;
      let listed = [];
      let cleaned = false;
      try {
        const started = await window.appApi.startDocIngestTextJob({
          kbId: 'default',
          sourceUri,
          title,
          text,
          tags: ['smoke', 'ipc']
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
        }, 60000, 300);
        if (String(finalJob.status || '') !== 'completed') {
          throw new Error(String(finalJob.error || finalJob.status || 'doc_ingest_failed'));
        }
        listed = await window.appApi.listDocSources({ kbId: 'default' });
        const found = (listed || []).find((row) => String(row && row.source_uri || '') === sourceUri);
        if (!found) throw new Error('added_doc_missing_from_source_list');
        return {
          ok: true,
          job_id: jobId,
          job_status: String(finalJob.status || ''),
          sourceUri,
          title,
          chunks: Number(finalJob.result && finalJob.result.chunks || 0),
          parent_chunks: Number(finalJob.result && finalJob.result.parent_chunks || 0),
          embedding_model_id: String(finalJob.result && finalJob.result.embedding_model_id || ''),
          embedding_version: String(finalJob.result && finalJob.result.embedding_version || ''),
          listed_title: String(found.title || ''),
          listed_reindex_required: Boolean(found.reindex_required),
          content_editable: Boolean(found.content_editable)
        };
      } finally {
        try {
          await window.appApi.deleteDocSource({ kbId: 'default', sourceUri });
          cleaned = true;
        } catch {
          cleaned = false;
        }
        window.__kbAddDocSmokeCleanup = { sourceUri, cleaned };
      }
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    const result = await client.evaluate(buildExpression());
    assert(result && result.ok === true, 'expected ok result');
    assert(result.chunks > 0, `expected chunks > 0 got ${result && result.chunks}`);
    assert(result.parent_chunks > 0, `expected parent_chunks > 0 got ${result && result.parent_chunks}`);
    assert(
      ['nomic-ai/nomic-embed-text-v1.5', 'builtin-lexical-v2'].includes(String(result.embedding_model_id || '')),
      'unexpected embedding model'
    );
    assert(result.listed_title === result.title, 'listed title mismatch');
    assert(result.listed_reindex_required === false, 'newly added doc should not require reindex');
    console.log(JSON.stringify(result));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
