/* eslint-disable no-console */
const { startCodexResponseServer } = require('./fixtures/codex-responses');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

function waitFor(predicate, timeoutMs, label) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) {
        resolve(true);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`timeout:${label}`));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

function withTimeout(promise, timeoutMs, label) {
  let timer: any = null;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout:${label}`)), timeoutMs);
    })
  ]);
}

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'provider-smoke-key';
  const provider = startChatTestServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 30000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-cancel-'));
  const workspaceRoot = path.join(dataRoot, 'agentic-workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  initWiki(dataRoot);
  const upstream = await startCodexResponseServer(() => {});
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;
  const controller = new AbortController();

  try {
    const request = fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'Start an agentic request and then cancel it.' }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 5 },
          thread_id: 'agentic-cancel-smoke'
        }
      }),
      signal: controller.signal
    });

    await waitFor(() => upstream.requests.length > 0, 20000, 'upstream_call');
    controller.abort('smoke_cancel');

    let requestOutcome = '';
    try {
      const resolved: any = await withTimeout(request, 5000, 'provider_cancel_response');
      requestOutcome = `status:${resolved.status}`;
    } catch (err) {
      requestOutcome = err?.name || String(err?.message || 'rejected');
    }
    await waitFor(() => upstream.requests[0]?.closed, 10000, 'native_upstream_abort_close');
    console.log(JSON.stringify({ ok: true, upstream_calls: upstream.requests.length, request_outcome: requestOutcome }));
  } finally {
    await require('../src/agentic/codexRunService').shutdownCodexRuns();
    provider.close();
    await Promise.all([once(provider, 'close'), upstream.close()]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
