/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex } = require('../src/wikiStore');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { postAgenticSse } = require('./agentic-smoke-http');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_for_timeout');
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function completion(message, finishReason = 'stop') {
  return {
    id: `chatcmpl-agentic-rag-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'selected-agentic-model',
    choices: [
      {
        index: 0,
        message,
        finish_reason: finishReason
      }
    ]
  };
}

function toolCall(id, name, args) {
  return {
    id,
    type: 'function',
    function: {
      name,
      arguments: JSON.stringify(args)
    }
  };
}

async function startAgenticRagUpstream() {
  const calls = [];
  const disconnects = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    assert(body.model === 'selected-agentic-model', `agentic request used unexpected model ${body.model}`);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const messageText = messages.map((msg) => String(msg?.content || '')).join('\n');
    const toolMessages = Array.isArray(body.messages) ? body.messages.filter((msg) => msg.role === 'tool') : [];

    if (messageText.includes('external disconnect probe')) {
      assert(body.stream === true, 'external Agentic upstream request must stream');
      res.on('close', () => disconnects.push({ closedAt: Date.now() }));
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(': upstream-gated\n\n');
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });

    if (messageText.includes('RAG_DISABLED_PROBE')) {
      const ragTools = require('../src/agentic/toolsets').TOOLSETS.rag.tools;
      assert((body.tools || []).every((tool) => !ragTools.includes(tool.function?.name)), 'disabled Provider run must omit RAG schemas');
      assert(!messageText.includes('[REFERENCE NOTES]'), 'disabled Provider run must not inject initial evidence');
      assert(messageText.includes('Agentic RAG is disabled'), 'disabled Provider prompt must reflect the setting');
      res.end(JSON.stringify(completion({ role: 'assistant', content: 'RAG disabled answer.' })));
      return;
    }

    if (toolMessages.length === 0) {
      assert(Array.isArray(body.tools) && body.tools.some((tool) => tool.function?.name === 'rag_retrieve'), 'rag_retrieve tool missing');
      assert(messageText.includes('Deep Evidence Body'), 'Agentic must receive Chat RAG evidence before its first model request');
      res.end(JSON.stringify(completion({
        role: 'assistant',
        content: '',
        tool_calls: [
          toolCall('call_rag_retrieve', 'rag_retrieve', { query: 'deep evidence target', topK: 5 })
        ]
      }, 'tool_calls')));
      return;
    }

    if (toolMessages.length === 1) {
      assert(toolMessages[0].content.includes('Deep Evidence Target'), 'rag_retrieve result missing expected Wiki hit');
      res.end(JSON.stringify(completion({
        role: 'assistant',
        content: '',
        tool_calls: [
          toolCall('call_wiki_get_doc', 'wiki_get_doc', { path: 'wiki/concepts/deep-evidence-target.md' })
        ]
      }, 'tool_calls')));
      return;
    }

    const toolText = toolMessages.map((msg) => msg.content).join('\n');
    assert(toolText.includes('Deep Evidence Body'), 'wiki_get_doc result missing body markdown');
    res.end(JSON.stringify(completion({
      role: 'assistant',
      content: 'RAG final answer cites wiki/concepts/deep-evidence-target.md.'
    })));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    disconnects,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot, wikiConfig, agenticConfig }) {
  const providerKey = 'provider-smoke-key';
  const provider = startProviderServer({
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
          upstreamTimeoutMs: 5000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'configured-model-should-not-win'
        },
        rag: {
          enabledDefault: false
        },
        wiki: wikiConfig,
        agentic: agenticConfig
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-rag-'));
  const workspaceRoot = path.join(dataRoot, 'agentic-workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const wikiConfig = {
    searchSyncMode: 'manual',
    semanticSearchEnabled: false,
    annEnabled: false,
    embeddingProvider: 'disabled'
  };
  const wikiStoreConfig = { wiki: wikiConfig };
  initWiki(dataRoot, wikiStoreConfig);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/deep-evidence-target.md',
    title: 'Deep Evidence Target',
    summary: 'Deep evidence target summary for agentic RAG smoke tests.',
    bodyMarkdown: '# Deep Evidence Target\n\nDeep Evidence Body for agentic RAG smoke tests.',
    tags: ['agentic', 'rag']
  }, wikiStoreConfig);
  const longTailMarker = 'LONG_TAIL_RAG_MARKER_6b4d9f1c';
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/long-tail-rag-snippet.md',
    title: 'Long Tail Rag Snippet',
    summary: 'Generic long document summary without the tail marker.',
    bodyMarkdown: [
      '# Long Tail Rag Snippet',
      'front matter '.repeat(1400),
      longTailMarker
    ].join('\n'),
    tags: ['agentic', 'rag']
  }, wikiStoreConfig);
  const searchRebuild = await rebuildWikiSearchIndex(dataRoot, {}, wikiStoreConfig);
  assert(searchRebuild.ok, `agentic RAG search rebuild failed: ${JSON.stringify(searchRebuild)}`);

  const upstream = await startAgenticRagUpstream();
  const agenticConfig: any = {};
  const { provider, providerKey } = startProvider({ upstream, dataRoot, wikiConfig, agenticConfig });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const resp = await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'selected-agentic-model',
        messages: [{ role: 'user', content: 'Use local tools for deep evidence target.' }],
        stream: false,
        metadata: {
          rag: { enabled: true },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 5 },
          thread_id: 'agentic-rag-smoke'
        }
      })
    });
    assert(resp.status === 200, `agentic rag status ${resp.status}`);
    assert(String(resp.headers.get('content-type') || '').includes('text/event-stream'), 'external Agentic response must remain SSE');
    assert(resp.headers.get('x-accel-buffering') === 'no', 'external Agentic response must disable proxy buffering');
    assert(resp.raw.includes(': agentic-heartbeat\n\n'), 'external Agentic heartbeat missing');
    assert(resp.doneSeen === true, 'external Agentic [DONE] marker missing');
    assert(resp.finalText.includes('RAG final answer'), 'agentic rag final answer missing');

    const runs = createAgenticSessionStore(dataRoot).listRuns('agentic-rag-smoke', 1, { includeEvents: true, includeMessages: true });
    assert(runs.length === 1, 'agentic run was not stored');
    assert(runs[0].events.some((event) => event.tool === 'rag_retrieve'), 'stored trace missing rag_retrieve');
    assert(runs[0].events.some((event) => event.tool === 'wiki_get_doc'), 'stored trace missing wiki_get_doc');
    assert(runs[0].events.filter((event) => event.type === 'rag_search_result').length === 1, 'initial RAG must run once per user turn');
    assert(runs[0].messages.some((message) => message.role === 'tool'), 'stored messages missing tool replay part');

    const registry = createAgenticToolRegistry({ dataRoot, wikiConfig, maxOutputChars: 100000, toolsets: 'rag' });
    const tailRag = await registry.execute('rag_retrieve', { query: longTailMarker, topK: 5 });
    const tailBody = String(tailRag.results?.[0]?.body || '');
    assert(tailRag.results?.[0]?.path === 'wiki/concepts/long-tail-rag-snippet.md', 'rag_retrieve should find long tail Wiki doc');
    assert(tailBody.includes(longTailMarker), 'rag_retrieve should return query-centered snippet for long Wiki docs');
    assert(tailRag.ragTrace.requested_top_k === 5, 'rag_retrieve must respect requested document count');

    agenticConfig.rag = { enabled: false };
    const disabledResponse = await postAgenticSse(`${baseUrl}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${providerKey}` },
      body: JSON.stringify({ model: 'selected-agentic-model', messages: [{ role: 'user', content: 'RAG_DISABLED_PROBE: Explain the supplied text.' }],
        metadata: { rag: { enabled: true }, agentic: { enabled: true, workspace_id: workspace.id, max_steps: 3, long_form: true },
          thread_id: 'agentic-rag-disabled' } })
    });
    assert(disabledResponse.status === 200 && disabledResponse.finalText === 'RAG disabled answer.', 'disabled Provider run must complete normally');
    const disabledRun = createAgenticSessionStore(dataRoot).listRuns('agentic-rag-disabled', 1, { includeEvents: true })[0];
    assert(!disabledRun.events.some((event) => event.type.startsWith('rag_search')), 'request rag.enabled=true must not override disabled Agentic policy');
    delete agenticConfig.rag;

    const disconnectController = new AbortController();
    const disconnectResponse = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'selected-agentic-model',
        messages: [{ role: 'user', content: 'external disconnect probe' }],
        stream: true,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 2 },
          thread_id: 'agentic-rag-disconnect-probe'
        }
      }),
      signal: disconnectController.signal
    });
    const disconnectBody = disconnectResponse.text().catch(() => '');
    await waitFor(() => upstream.calls.some((body) => (
      Array.isArray(body?.messages) && body.messages.some((msg) => String(msg?.content || '').includes('external disconnect probe'))
    )));
    disconnectController.abort('external_disconnect_probe');
    await disconnectBody;
    await waitFor(() => upstream.disconnects.length > 0);
    const disconnectedRuns = createAgenticSessionStore(dataRoot).listRuns('agentic-rag-disconnect-probe', 5, { includeEvents: true });
    assert(!disconnectedRuns.some((run) => run.status === 'completed'), 'disconnected external run must not persist as completed');

    console.log(JSON.stringify({
      ok: true,
      calls: upstream.calls.length,
      disconnects: upstream.disconnects.length,
      stored_events: runs[0].events.length
    }));
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
