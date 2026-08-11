/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc } = require('../src/wikiStore');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { postAgenticSse } = require('./agentic-smoke-http');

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
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    assert(body.model === 'selected-agentic-model', `agentic request used unexpected model ${body.model}`);
    const toolMessages = Array.isArray(body.messages) ? body.messages.filter((msg) => msg.role === 'tool') : [];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });

    if (toolMessages.length === 0) {
      assert(Array.isArray(body.tools) && body.tools.some((tool) => tool.function?.name === 'rag_retrieve'), 'rag_retrieve tool missing');
      const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
      assert(!messageText.includes('Deep Evidence Target'), 'provider pre-RAG should be skipped for agentic requests');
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
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot }) {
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
        wiki: {}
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
  initWiki(dataRoot);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/deep-evidence-target.md',
    title: 'Deep Evidence Target',
    summary: 'Deep evidence target summary for agentic RAG smoke tests.',
    bodyMarkdown: '# Deep Evidence Target\n\nDeep Evidence Body for agentic RAG smoke tests.',
    tags: ['agentic', 'rag']
  });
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
  });

  const upstream = await startAgenticRagUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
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
    assert(resp.finalText.includes('RAG final answer'), 'agentic rag final answer missing');

    const runs = createAgenticSessionStore(dataRoot).listRuns('agentic-rag-smoke', 1, { includeEvents: true, includeMessages: true });
    assert(runs.length === 1, 'agentic run was not stored');
    assert(runs[0].events.some((event) => event.tool === 'rag_retrieve'), 'stored trace missing rag_retrieve');
    assert(runs[0].events.some((event) => event.tool === 'wiki_get_doc'), 'stored trace missing wiki_get_doc');
    assert(runs[0].messages.some((message) => message.role === 'tool'), 'stored messages missing tool replay part');

    const registry = createAgenticToolRegistry({ dataRoot, maxOutputChars: 100000, toolsets: 'rag' });
    const tailRag = await registry.execute('rag_retrieve', { query: longTailMarker, topK: 5 });
    const tailBody = String(tailRag.results?.[0]?.body || '');
    assert(tailRag.results?.[0]?.path === 'wiki/concepts/long-tail-rag-snippet.md', 'rag_retrieve should find long tail Wiki doc');
    assert(tailBody.includes(longTailMarker), 'rag_retrieve should return query-centered snippet for long Wiki docs');
    assert(tailBody.length <= 2200, 'rag_retrieve query-centered snippet should stay compact');

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, stored_events: runs[0].events.length }));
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
