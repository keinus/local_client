/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startChatTestServer } = require('./chat-test-server');
const { startCodexResponseServer } = require('./fixtures/codex-responses');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

function assert(condition, message) { if (!condition) throw new Error(message); }

function extractSseEvents(text) {
  const frames = String(text || '').split(/\r?\n\r?\n/);
  frames.pop();
  return frames.flatMap(frame => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n').trim();
    return data && data !== '[DONE]' ? [JSON.parse(data)] : [];
  });
}

async function main() {
  const frame = 'data: ' + JSON.stringify({ agentic_event: { type: 'runtime_error', message: 'failure detail' } }) + '\n\n';
  for (const cut of [frame.indexOf('runtime_error') + 'runtime_error'.length, frame.length - 1]) {
    assert(extractSseEvents(frame.slice(0, cut)).length === 0, 'partial error frames must wait for remaining bytes');
    assert(extractSseEvents(frame.slice(0, cut) + frame.slice(cut)).length === 1, 'completed error frame must remain readable');
  }
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-error-surface-'));
  const workspaceRoot = path.join(dataRoot, 'repo');
  fs.mkdirSync(workspaceRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const upstream = await startCodexResponseServer(({ res }) => {
    res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'NATIVE_PROVIDER_FAILURE', type: 'authentication_error' } }));
  });
  const provider = startChatTestServer({ dataRoot, port: 0, onLog: () => {}, getRuntimeState: () => ({
    appliedConfig: { upstream: { baseUrl: upstream.baseUrl, model: 'oss-test' }, rag: { enabledDefault: false } }
  }) });
  await provider.ready;
  try {
    const response = await fetch(`http://127.0.0.1:${provider.address().port}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ model: 'oss-test', messages: [{ role: 'user', content: 'Trigger a native provider failure.' }],
        metadata: { rag: { enabled: false }, agentic: { enabled: true, workspace_id: workspace.id }, thread_id: 'error-thread' } })
    });
    assert(response.status === 200, 'Agentic failure should remain readable as SSE');
    const text = await response.text();
    const events = extractSseEvents(text).map(row => row.agentic_event || row.choices?.[0]?.delta?.agentic_event).filter(Boolean);
    const failure = events.find(row => row.type === 'runtime_error');
    assert(failure, 'native failure must reach the UI');
    assert(failure.output?.ok === false && failure.output?.status === 'failed', 'native failure must settle as failed');
    assert(failure.message.includes('NATIVE_PROVIDER_FAILURE'), 'provider diagnostic must remain visible');
    assert(failure.errorDetails?.stack, 'local adapter failure boundary must retain its stack');
    assert(!events.some(row => row.type === 'runtime_retry'), 'the removed engine must not replay the request');
    assert(upstream.requests.length >= 1, 'failure must originate from the real native provider connection');
    assert((text.match(/data: \[DONE\]/g) || []).length === 1, 'failed stream must terminate once');
    console.log(JSON.stringify({ ok: true, events: events.length, upstreamCalls: upstream.requests.length }));
  } finally {
    await require('../src/agentic/codexRunService').shutdownCodexRuns();
    await provider.closeAsync();
    await upstream.close();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
void main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
