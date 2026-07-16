/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function extractSseEvents(text) {
  const events = [];
  for (const frame of String(text || '').split(/\n\n+/)) {
    const lines = frame.split(/\r?\n/).filter((line) => line.startsWith('data: '));
    if (!lines.length) continue;
    const data = lines.map((line) => line.slice(6)).join('\n').trim();
    if (!data || data === '[DONE]') continue;
    events.push(JSON.parse(data));
  }
  return events;
}

function startProvider({ dataRoot, workspace }) {
  const providerKey = 'agentic-error-surface-key';
  const logs = [];
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: (line) => logs.push(String(line || '')),
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 500,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: 'http://127.0.0.1:9/v1/chat/completions',
          model: 'agentic-error-model'
        },
        rag: {
          enabledDefault: false
        },
        agentic: {
          terminal: { defaultTimeoutMs: 1000 },
          toolOutput: { maxBytes: 20000, persistOverBytes: 12000 },
          approvals: { mode: 'manual' }
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey, logs };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-error-surface-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Agentic error surface smoke.\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const { provider, providerKey, logs } = startProvider({ dataRoot, workspace });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'agentic-error-model',
        messages: [{ role: 'user', content: 'Trigger the agentic upstream error surface smoke.' }],
        stream: true,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 1 },
          thread_id: 'agentic-error-surface-smoke'
        }
      })
    });
    const text = await resp.text();
    assert(resp.status === 200, `agentic error stream should stay readable as SSE, got ${resp.status}: ${text.slice(0, 240)} logs=${logs.slice(-10).join(' || ')}`);
    assert(text.includes('data: [DONE]'), 'agentic error stream should finish with SSE DONE');
    const events = extractSseEvents(text);
    const runtimeError = events
      .map((event) => event.agentic_event || event?.choices?.[0]?.delta?.agentic_event)
      .find((event) => event?.type === 'runtime_error');
    assert(runtimeError, `runtime_error event missing: ${text.slice(0, 600)}`);
    const errorDetail = String(runtimeError.message || runtimeError.output?.error || '').trim();
    assert(errorDetail, `runtime_error should include provider failure detail: ${JSON.stringify(runtimeError)}`);
    assert(runtimeError.output?.ok === false, `runtime_error output should be classified as failed: ${JSON.stringify(runtimeError)}`);
    assert(runtimeError.output?.status === 'failed', `runtime_error output should include failed status: ${JSON.stringify(runtimeError)}`);
    assert(/\bcause:\s*/i.test(errorDetail), `runtime_error should show error.cause in its visible message: ${JSON.stringify(runtimeError)}`);
    assert(
      runtimeError.output?.cause && (runtimeError.output.cause.message || runtimeError.output.cause.code),
      `runtime_error output should preserve structured error.cause details: ${JSON.stringify(runtimeError)}`
    );

    console.log(JSON.stringify({
      ok: true,
      status: resp.status,
      events: events.length,
      error: runtimeError.message
    }));
  } finally {
    provider.close();
    await once(provider, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
