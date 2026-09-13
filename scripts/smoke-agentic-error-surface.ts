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
  const frames = String(text || '').split(/\r?\n\r?\n/);
  // A network chunk can stop inside JSON, even after the event type arrived.
  // Only the blank-line delimiter completes an SSE frame.
  frames.pop();
  for (const frame of frames) {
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
  const retryFrame = 'data: ' + JSON.stringify({agentic_event:{type:'runtime_retry',message:'failure detail'}}) + '\n\n';
  for (const cut of [retryFrame.indexOf('runtime_retry') + 'runtime_retry'.length, retryFrame.length - 1]) {
    assert(extractSseEvents(retryFrame.slice(0, cut)).length === 0, 'partial retry frames must wait for the remaining bytes');
    assert(extractSseEvents(retryFrame.slice(0, cut) + retryFrame.slice(cut)).length === 1, 'completed retry frames must remain readable');
  }
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-error-surface-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Agentic error surface smoke.\n', 'utf8');
  initWiki(dataRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const { provider, providerKey, logs } = startProvider({ dataRoot, workspace });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;
  const controller = new AbortController();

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
      }),
      signal: controller.signal
    });
    assert(resp.status === 200, `agentic retry stream should stay readable as SSE, got ${resp.status}: logs=${logs.slice(-10).join(' || ')}`);
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let events = [];
    let runtimeRetry = null;
    const deadline = Date.now() + 5000;
    while (!runtimeRetry && Date.now() < deadline) {
      const next: any = await Promise.race([
        reader.read(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('runtime_retry_timeout')), 1000))
      ]);
      if (next.done) break;
      text += decoder.decode(next.value, { stream: true });
      events = extractSseEvents(text);
      runtimeRetry = events
        .map((event) => event.agentic_event || event?.choices?.[0]?.delta?.agentic_event)
        .find((event) => event?.type === 'runtime_retry');
    }
    assert(runtimeRetry, `runtime_retry event missing: ${text.slice(0, 600)}`);
    const errorDetail = String(runtimeRetry.message || runtimeRetry.output?.error || '').trim();
    assert(errorDetail, `runtime_retry should include provider failure detail: ${JSON.stringify(runtimeRetry)}`);
    assert(runtimeRetry.output?.ok === false, `runtime_retry output should be classified as an error: ${JSON.stringify(runtimeRetry)}`);
    assert(runtimeRetry.output?.status === 'retrying', `runtime_retry output should keep the run active: ${JSON.stringify(runtimeRetry)}`);
    assert(runtimeRetry.output?.retrying === true, `runtime_retry should be explicitly retrying: ${JSON.stringify(runtimeRetry)}`);
    const diagnostics = runtimeRetry.errorDetails;
    assert(diagnostics?.stack && diagnostics?.cause?.stack, 'SSE must retain top-level and nested cause stacks');
    assert(diagnostics?.context?.currentFunction === 'execute', 'SSE must retain the upstream request failure boundary');
    assert(diagnostics?.transport?.url?.includes('127.0.0.1:9'), 'SSE must retain the upstream request endpoint');
    assert(diagnostics?.context?.sessionId, 'SSE must retain session identity');
    assert(
      runtimeRetry.output?.cause && (runtimeRetry.output.cause.message || runtimeRetry.output.cause.code),
      `runtime_retry output should preserve structured error.cause details: ${JSON.stringify(runtimeRetry)}`
    );
    controller.abort('smoke_cancel');
    await reader.cancel('smoke_cancel').catch(() => {});

    console.log(JSON.stringify({
      ok: true,
      status: resp.status,
      events: events.length,
      error: runtimeRetry.message
    }));
  } finally {
    controller.abort('smoke_cleanup');
    provider.close();
    await once(provider, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
