/* eslint-disable no-console */
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { initWiki, createWikiDoc, retrySearchIndexQueue } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function startProvider({ upstream, dataRoot, wikiConfig }) {
  const providerKey = 'provider-smoke-key';
  const historyCalls = [];
  const provider = startChatTestServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    historyStore: {
      appendMessage: (row) => historyCalls.push({ method: 'appendMessage', row }),
      appendTurn: (row) => historyCalls.push({ method: 'appendTurn', row })
    },
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 5000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: wikiConfig
      }
    })
  });
  return { provider, providerKey, historyCalls };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-loop-'));
  const workspaceRoot = path.join(dataRoot, 'agentic-workspace');
  const wikiConfig = {
    databaseFile: 'llm_wiki.sqlite',
    searchSyncMode: 'manual',
    semanticSearchEnabled: false,
    annEnabled: false,
    embeddingProvider: 'disabled'
  };
  const config = { wiki: wikiConfig };
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  initWiki(dataRoot, config);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/agentic-target.md',
    title: 'Agentic Target',
    summary: 'Agentic target evidence for smoke tests.',
    bodyMarkdown: '# Agentic Target\n\nAgentic target evidence for smoke tests.',
    tags: ['agentic']
  }, config);
  await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);

  const upstream = await startCodexResponseServer(({ res }) => replyCodexText(res, 'Agentic final answer'));
  const { provider, providerKey, historyCalls } = startProvider({ upstream, dataRoot, wikiConfig });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const forcedStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'Use tools for agentic target.' }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 4 },
          thread_id: 'agentic-smoke'
        }
      })
    });
    assert(forcedStreamResp.status === 200, `agentic forced-stream status ${forcedStreamResp.status}`);
    assert(String(forcedStreamResp.headers.get('content-type')).includes('text/event-stream'), 'agentic response should force SSE');
    assert(forcedStreamResp.headers.get('x-accel-buffering') === 'no', 'agentic SSE should disable proxy buffering');
    const forcedSse = await forcedStreamResp.text();
    assert(forcedSse.includes(': agentic-heartbeat'), 'agentic SSE should emit an immediate heartbeat');
    assert(forcedSse.includes('Agentic final answer'), 'agentic forced-stream final answer missing');
    assert((forcedSse.match(/data: \[DONE\]/g) || []).length === 1, 'agentic forced stream should emit one DONE');

    const streamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'Stream agentic target.' }],
        stream: true,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 4 },
          thread_id: 'agentic-smoke-stream'
        }
      })
    });
    assert(streamResp.status === 200, `agentic stream status ${streamResp.status}`);
    const sse = await streamResp.text();
    assert(sse.includes('agentic_event'), 'agentic stream should include progress events');
    assert(sse.includes('Agentic final answer'), 'agentic stream should include final text');
    assert((sse.match(/data: \[DONE\]/g) || []).length === 1, 'agentic stream should emit one DONE');
    assert(upstream.requests.every((call) => call.body.stream === true), 'all Agentic upstream calls should stream');
    assert(historyCalls.length === 0, `agentic runs should not be added to general Chat history by default: ${JSON.stringify(historyCalls).slice(0, 500)}`);

    console.log(JSON.stringify({ ok: true, calls: upstream.requests.length }));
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

