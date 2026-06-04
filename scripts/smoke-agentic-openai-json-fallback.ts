/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { runAgenticLoop } = require('../src/agentic/agenticLoop');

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

function completion(content) {
  return {
    id: `chatcmpl-agentic-json-fallback-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'llama-3.1-8b-instruct',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ]
  };
}

async function startJsonFallbackUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    assert(!Array.isArray(body.tools), 'json fallback request must not send native tools');
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    assert(messageText.includes('without reliable native tool calling'), 'json fallback instruction missing');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (!messageText.includes('Tool result JSON')) {
      res.end(JSON.stringify(completion(JSON.stringify({
        tool: 'wiki_search',
        arguments: { query: 'fallback target', limit: 2 }
      }))));
      return;
    }
    assert(messageText.includes('Fallback Target'), 'tool result should be replayed to fallback model');
    res.end(JSON.stringify(completion(JSON.stringify({
      final: 'Fallback final answer cites wiki/concepts/fallback-target.md.'
    }))));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function startLegacyInvalidFallbackUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    assert(!Array.isArray(body.tools), 'legacy json fallback request must not send native tools');
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    assert(messageText.includes('without reliable native tool calling'), 'legacy fallback instruction missing');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });

    if (calls.length === 1) {
      res.end(JSON.stringify(completion(JSON.stringify({
        tool: 'execute_code',
        arguments: {}
      }))));
      return;
    }

    if (calls.length === 2) {
      assert(messageText.includes('Use only tools listed'), 'legacy loop should recover invalid fallback tool JSON');
      res.end(JSON.stringify(completion(JSON.stringify({
        tool: 'wiki_search',
        arguments: { query: 'legacy fallback target', limit: 2 }
      }))));
      return;
    }

    assert(messageText.includes('Tool result JSON'), 'legacy fallback tool result should be replayed');
    assert(messageText.includes('Legacy Fallback Target'), 'legacy fallback wiki result missing from replay');
    res.end(JSON.stringify(completion(JSON.stringify({
      final: 'Legacy invalid fallback recovered through wiki_search.'
    }))));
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
          model: 'llama-3.1-8b-instruct'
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
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-json-fallback-'));
  const workspaceRoot = path.join(dataRoot, 'agentic-workspace');
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  initWiki(dataRoot);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/fallback-target.md',
    title: 'Fallback Target',
    summary: 'Fallback target evidence.',
    bodyMarkdown: '# Fallback Target\n\nFallback target body.'
  });

  const upstream = await startJsonFallbackUpstream();
  const legacyUpstream = await startLegacyInvalidFallbackUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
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
        model: 'llama-3.1-8b-instruct',
        messages: [{ role: 'user', content: 'Use local evidence for fallback target.' }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 4 },
          thread_id: 'agentic-json-fallback-smoke'
        }
      })
    });
    assert(resp.status === 200, `agentic fallback status ${resp.status}`);
    const payload = await resp.json();
    assert(payload.choices?.[0]?.message?.content.includes('Fallback final answer'), 'fallback final answer missing');
    assert(upstream.calls.length === 2, `fallback should call upstream twice, got ${upstream.calls.length}`);

    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/legacy-fallback-target.md',
      title: 'Legacy Fallback Target',
      summary: 'Legacy fallback target evidence.',
      bodyMarkdown: '# Legacy Fallback Target\n\nLegacy fallback target body.'
    });
    const legacy = await runAgenticLoop({
      runtime: {
        baseUrl: legacyUpstream.baseUrl,
        model: 'llama-3.1-8b-instruct'
      },
      dataRoot,
      wikiConfig: {},
      messages: [{ role: 'user', content: 'Use local evidence for legacy fallback target.' }],
      maxSteps: 4
    });
    assert(legacy.finalText.includes('Legacy invalid fallback recovered'), 'legacy invalid fallback final answer missing');
    assert(legacyUpstream.calls.length === 3, `legacy invalid fallback should recover in three calls, got ${legacyUpstream.calls.length}`);

    console.log(JSON.stringify({ ok: true, calls: upstream.calls.length, legacyCalls: legacyUpstream.calls.length }));
  } finally {
    provider.close();
    upstream.server.close();
    legacyUpstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close'), once(legacyUpstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
