/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc, retrySearchIndexQueue } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

function assert(cond, message) {
  if (!cond) throw new Error(message);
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
    id: `chatcmpl-agentic-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [
      {
        index: 0,
        message,
        finish_reason: finishReason
      }
    ]
  };
}

async function readText(resp) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function startAgenticUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    const hasToolResult = Array.isArray(body.messages) && body.messages.some((msg) => msg.role === 'tool' && msg.tool_call_id === 'call_wiki_search');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (!hasToolResult && !body.tools?.some((tool) => tool.function?.name === 'wiki_search')) {
      assert(body.tools?.some((tool) => tool.function?.name === 'toolset_select'), 'deferred RAG must be discoverable through toolset_select');
      res.end(JSON.stringify(completion({ role: 'assistant', content: '', tool_calls: [{
        id: 'call_select_rag', type: 'function', function: { name: 'toolset_select', arguments: JSON.stringify({ toolsets: ['rag'] }) }
      }] }, 'tool_calls')));
      return;
    }
    if (!hasToolResult) {
      assert(Array.isArray(body.tools) && body.tools.some((tool) => tool.function?.name === 'wiki_search'), 'agentic request should include wiki_search tool');
      res.end(JSON.stringify(completion({
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call_wiki_search',
            type: 'function',
            function: {
              name: 'wiki_search',
              arguments: JSON.stringify({ query: 'agentic target', limit: 3 })
            }
          }
        ]
      }, 'tool_calls')));
      return;
    }
    const toolText = body.messages.filter((msg) => msg.role === 'tool').map((msg) => msg.content).join('\n');
    assert(toolText.includes('Agentic Target'), 'tool result should include Wiki search hit');
    res.end(JSON.stringify(completion({
      role: 'assistant',
      content: 'Agentic final answer cites wiki/concepts/agentic-target.md.'
    })));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot, wikiConfig }) {
  const providerKey = 'provider-smoke-key';
  const historyCalls = [];
  const provider = startProviderServer({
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

  const upstream = await startAgenticUpstream();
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
    const forcedSse = await readText(forcedStreamResp);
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
    const sse = await readText(streamResp);
    assert(sse.includes('agentic_event'), 'agentic stream should include progress events');
    assert(sse.includes('Agentic final answer'), 'agentic stream should include final text');
    assert((sse.match(/data: \[DONE\]/g) || []).length === 1, 'agentic stream should emit one DONE');
    assert(upstream.calls.every((call) => call.stream === true), 'all Agentic upstream calls should stream');
    assert(historyCalls.length === 0, `agentic runs should not be added to general Chat history by default: ${JSON.stringify(historyCalls).slice(0, 500)}`);

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length }));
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

