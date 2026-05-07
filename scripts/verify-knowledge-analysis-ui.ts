/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node build/scripts/verify-knowledge-analysis-ui.js [options]',
      '',
      'Options:',
      '  --port <n>           CDP port to connect to (default: 9222)',
      '  --screenshot <path>  Save final screenshot to this path',
      '  --help               Show this message'
    ].join('\n')
  );
}

function parseArgs(argv) {
  const out = {
    port: 9222,
    screenshot: '',
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = String(argv[index] || '');
    const next = argv[index + 1];
    switch (token) {
      case '--help':
      case '-h':
        out.help = true;
        break;
      case '--port':
        out.port = Math.max(1, Number(next || 9222) || 9222);
        index += 1;
        break;
      case '--screenshot':
        out.screenshot = String(next || '').trim();
        index += 1;
        break;
      default:
        break;
    }
  }

  return out;
}

async function fetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`http_${resp.status}:${url}`);
    }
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
      // keep waiting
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
      const page =
        (Array.isArray(targets) ? targets : []).find((row) => String(row?.type || '') === 'page' && String(row?.url || '').includes('index.html')) ||
        (Array.isArray(targets) ? targets : []).find((row) => String(row?.type || '') === 'page');
      if (page && page.webSocketDebuggerUrl) return page;
    } catch {
      // keep waiting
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
      ws.addEventListener('open', () => {
        this.ws = ws;
        resolve();
      }, { once: true });
      ws.addEventListener('error', (event) => {
        reject((event as any)?.error || new Error('websocket_open_failed'));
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

  async send(method, params: any = {}) {
    if (!this.ws) throw new Error('cdp_not_connected');
    const id = ++this.id;
    const message = { id, method, params };
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.ws.send(JSON.stringify(message));
    return promise;
  }

  async evaluate(expression) {
    const result: any = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error(`runtime_exception:${result.exceptionDetails.text || 'unknown'}`);
    }
    return result.result ? result.result.value : null;
  }

  async screenshot(filePath) {
    const result: any = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true
    });
    const data = String(result.data || '');
    if (!data) throw new Error('screenshot_empty');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

function buildVerificationExpression() {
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

      const menuButton = await waitFor(() => document.querySelector('[data-view="knowledge"]'));
      menuButton.click();

      await waitFor(() => document.querySelector('#knowledgeAnalysisGoal'));
      const docsReady = await waitFor(async () => {
        const docs = await window.appApi.listDocSources({ kbId: 'default' });
        return Array.isArray(docs) && docs.length >= 3 ? docs : null;
      }, 30000, 300);

      const goalField = document.querySelector('#knowledgeAnalysisGoal');
      goalField.value = '토큰 캐시와 운영 문서를 정리하고 중복 후보를 찾아라';
      goalField.dispatchEvent(new Event('input', { bubbles: true }));

      const startButton = document.querySelector('[data-doc-analysis-run="all"]');
      if (!startButton) throw new Error('analysis_start_button_missing');
      startButton.click();

      const startedJob = await waitFor(async () => {
        const jobs = await window.appApi.listJobs({ limit: 30 });
        return (jobs || []).find((job) => job.kind === 'knowledge_analyze') || null;
      }, 15000, 300);

      const finishedJob = await waitFor(async () => {
        const jobs = await window.appApi.listJobs({ limit: 30 });
        const current = (jobs || []).find((job) => job.job_id === startedJob.job_id);
        if (!current) return null;
        if (current.status === 'failed') {
          throw new Error('analysis_job_failed:' + (current.error || 'unknown'));
        }
        if (current.status === 'canceled') {
          throw new Error('analysis_job_canceled');
        }
        return current.status === 'completed' ? current : null;
      }, 120000, 500);

      const result = await window.appApi.getAnalysisResult({ jobId: startedJob.job_id });
      const docs = await window.appApi.listDocSources({ kbId: 'default' });
      const derived = await window.appApi.listAnalysisResults({ kbId: 'default' });
      const traces = await window.appApi.getAnalysisTrace({ jobId: startedJob.job_id });

      const firstDoc = Array.isArray(docs) ? docs.find((row) => row.analysis_summary) : null;
      if (!firstDoc) {
        throw new Error('analysis_summary_missing_in_doc_list');
      }

      const firstDocButton = Array.from(document.querySelectorAll('[data-doc-source-uri]'))
        .find((button) => String(button.getAttribute('data-doc-source-uri') || '') === String(firstDoc.source_uri || ''));
      if (firstDocButton) {
        firstDocButton.click();
      }

      const detailReady = await waitFor(() => {
        const host = document.querySelector('#knowledgeDetail');
        return host && String(host.textContent || '').includes('자동 정리 결과') ? host.textContent : null;
      }, 15000, 300);

      const noticeText = String(document.querySelector('#ingestResultNotice')?.textContent || '').trim();
      const jobsText = String(document.querySelector('#jobsList')?.textContent || '').trim();

      return {
        jobId: startedJob.job_id,
        finishedStatus: finishedJob.status,
        finishedPhase: finishedJob.phase || '',
        globalSummary: String(result?.summary?.global_summary || '').trim(),
        duplicateCount: Array.isArray(result?.duplicates) ? result.duplicates.length : 0,
        analyzedSources: Number(result?.stats?.read_count || 0),
        traceCount: Array.isArray(traces) ? traces.length : 0,
        derivedCount: Array.isArray(derived) ? derived.length : 0,
        analyzedDocCount: Array.isArray(docs) ? docs.filter((row) => row.analysis_summary).length : 0,
        firstAnalyzedSource: firstDoc.source_uri,
        firstAnalyzedSummary: String(firstDoc.analysis_summary || '').trim(),
        firstAnalyzedTags: Array.isArray(firstDoc.analysis_tags) ? firstDoc.analysis_tags : [],
        noticeText,
        detailContainsSummary: String(detailReady || '').includes(String(firstDoc.analysis_summary || '').trim()),
        jobsContainsCompleted: jobsText.includes('completed'),
        jobResultSummary: String(finishedJob?.result?.summary?.global_summary || '').trim()
      };
    })()
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  await waitForDebugger(args.port);
  const target = await pickPageTarget(args.port);
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.connect();
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    const result = await client.evaluate(buildVerificationExpression());
    if (!result || typeof result !== 'object') {
      throw new Error('verification_result_missing');
    }
    if (!result.globalSummary) {
      throw new Error('verification_global_summary_missing');
    }
    if (!result.detailContainsSummary) {
      throw new Error('verification_ui_detail_missing_summary');
    }
    if (args.screenshot) {
      await client.screenshot(args.screenshot);
    }
    console.log(JSON.stringify({ ok: true, target: target.url, result }, null, 2));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`VERIFY FAIL: ${err.message}`);
  process.exit(1);
});
