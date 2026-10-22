/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc, retrySearchIndexQueue } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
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

function completion(content) {
  return {
    id: `chatcmpl-agentic-native-then-fallback-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'qwen3-coder',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ]
  };
}

function nativeInvalidToolCompletion() {
  return {
    id: `chatcmpl-agentic-native-invalid-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'qwen3-coder',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'bad_native_1',
              type: 'function',
              function: {
                name: 'wiki_search',
                arguments: '{}'
              }
            }
          ]
        },
        finish_reason: 'tool_calls'
      }
    ]
  };
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function streamNativeInvalidToolCompletion(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  writeSse(res, {
    choices: [
      {
        index: 0,
        delta: {
          role: 'assistant',
          reasoning_content: 'NATIVE_REASONING_TO_DISCARD',
          content: 'NATIVE_TEXT_TO_DISCARD',
          tool_calls: [
            {
              index: 0,
              id: 'bad_native_1',
              type: 'function',
              function: { name: 'wiki_search', arguments: '' }
            }
          ]
        }
      }
    ]
  });
  writeSse(res, {
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            {
              index: 0,
              function: { arguments: '{}' }
            }
          ]
        },
        finish_reason: 'tool_calls'
      }
    ]
  });
  res.end('data: [DONE]\n\n');
}

function hasToolResultReplay(messages) {
  return (Array.isArray(messages) ? messages : []).some((message) =>
    message?.role === 'user' && /<tool_response>/i.test(String(message.content || ''))
  );
}

async function startNativeThenFallbackUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    const callNumber = calls.length;
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    if (callNumber === 1) {
      assert(Array.isArray(body.tools) && body.tools.length > 0, 'first request should use native tools');
      assert(body.stream === true, 'native tool-call request should use streaming');
      assert(!messageText.includes('native tool calling이 안정적이지 않은'), 'native request should not include fallback instruction');
      assert(!messageText.includes('# Qwen Tool Calling Protocol'), 'native Qwen request must not require a text protocol');
      assert(!messageText.includes('<function=TOOL_NAME>'), 'native request should use tool schemas');
      assert(!messageText.includes('Exact format example:'), 'Qwen protocol must not bias routing with an example made from the first available tool');
      assert(!messageText.includes('<function=rag_retrieve>'), 'Qwen protocol must not seed rag_retrieve as the default first tool');
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'tools are not supported' } }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    assert(!Array.isArray(body.tools), `fallback request ${callNumber} must not send native tools`);
    assert(body.stream === true, `fallback request ${callNumber} should use streaming`);
    assert(messageText.includes('# Qwen Tool Calling Protocol'), `Qwen fallback instruction missing on call ${callNumber}`);
    assert(messageText.includes('Available tools JSON:'), `Qwen fallback tool schema missing on call ${callNumber}`);
    assert(!messageText.includes('return exactly one raw JSON object'), 'Qwen fallback must not use the generic raw JSON protocol');

    if (!hasToolResultReplay(body.messages)) {
      res.end(JSON.stringify(completion([
        '<tool_call>',
        '<function=wiki_search>',
        '<parameter=query>',
        'fallback target',
        '</parameter>',
        '<parameter=limit>',
        '2',
        '</parameter>',
        '</function>',
        '</tool_call>'
      ].join('\n'))));
      return;
    }

    assert(
      messageText.includes('Fallback Target'),
      `tool result should be replayed to fallback model: ${JSON.stringify((body.messages || []).map((message) => ({ role: message.role, content: String(message.content || '').slice(0, 240) })))}`
    );
    res.end(JSON.stringify(completion('Native tool failure recovered through Qwen XML fallback.')));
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
          model: 'qwen3-coder'
        },
        rag: {
          enabledDefault: false
        },
        wiki: wikiConfig,
        agentic: { context: { adaptiveTools: false } }
      }
    })
  });
  return { provider, providerKey };
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-native-then-fallback-'));
  const workspaceRoot = path.join(dataRoot, 'agentic-workspace');
  const wikiConfig = {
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
    path: 'wiki/concepts/fallback-target.md',
    title: 'Fallback Target',
    summary: 'Fallback target evidence.',
    bodyMarkdown: '# Fallback Target\n\nFallback target body.'
  }, config);
  await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);

  const upstream = await startNativeThenFallbackUpstream();
  const { provider, providerKey } = startProvider({ upstream, dataRoot, wikiConfig });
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
        model: 'qwen3-coder',
        messages: [{ role: 'user', content: 'Use local evidence for fallback target.' }],
        stream: false,
        metadata: {
          rag: { enabled: false },
          agentic: { enabled: true, workspace_id: workspace.id, max_steps: 4 },
          thread_id: 'agentic-native-then-fallback-smoke'
        }
      })
    });
    assert(resp.status === 200, `agentic native-then-fallback status ${resp.status}`);
    assert(
      resp.finalText.includes('Native tool failure recovered through Qwen XML fallback'),
      `fallback final answer missing: ${resp.raw.slice(0, 500)}`
    );
    assert(upstream.calls.length === 3, `native-then-fallback should call upstream three times, got ${upstream.calls.length}`);
    const superseded = resp.events.find((event) => event.type === 'model_attempt_superseded');
    const discardedText = resp.events.find((event) => event.type === 'text_delta' && String(event.text || '').includes('NATIVE_TEXT_TO_DISCARD'));
    const discardedReasoning = resp.events.find((event) => event.type === 'reasoning_delta' && String(event.reasoning || '').includes('NATIVE_REASONING_TO_DISCARD'));
    const fallbackCommit = resp.events.find((event) => event.type === 'model_attempt_commit' && event.attemptId !== superseded?.attemptId);
    assert(Boolean(superseded?.attemptId), `native invalid tool attempt should emit superseded lifecycle: ${JSON.stringify(resp.events.slice(0, 20))}`);
    assert(!discardedText && !discardedReasoning, 'HTTP rejection has no committed native content');
    assert(Boolean(fallbackCommit?.attemptId), 'fallback attempt should emit a distinct commit lifecycle event');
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
