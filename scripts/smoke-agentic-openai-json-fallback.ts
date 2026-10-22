/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc, retrySearchIndexQueue } = require('../src/wikiStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { runAgenticLoop } = require('../src/agentic/agenticLoop');
const { requestToolChat } = require('../src/agentic/openAiToolClient');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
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

function waitFor(predicate, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      try {
        if (predicate()) {
          resolve(true);
          return;
        }
      } catch (err) {
        reject(err);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        reject(new Error(`timeout:${label}`));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

function writeStreamCompletion(res, model, content) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-json-fallback-stream-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: { content }, finish_reason: null }]
  })}\n\n`);
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-json-fallback-stream-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
  })}\n\n`);
  res.end('data: [DONE]\n\n');
}

function writeReasoningOnlyCompletion(res, model, reasoning) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-json-fallback-reasoning-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: { reasoning_content: reasoning }, finish_reason: null }]
  })}\n\n`);
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-json-fallback-reasoning-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
  })}\n\n`);
  res.end('data: [DONE]\n\n');
}

function writeEmptyStreamCompletion(res, model) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.write(`data: ${JSON.stringify({
    id: `chatcmpl-agentic-json-fallback-empty-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
  })}\n\n`);
  res.end('data: [DONE]\n\n');
}

function hasToolResultReplay(text) {
  return /tool result JSON/i.test(String(text || ''));
}

async function startJsonFallbackUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    assert(body.stream === true, 'json fallback agentic request should stream to avoid Ollama/Open WebUI non-stream idle timeout');
    assert(!Array.isArray(body.tools), 'json fallback request must not send native tools');
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    assert(messageText.includes('native tool calling이 안정적이지 않은'), 'json fallback instruction missing');
    if (!hasToolResultReplay(messageText)) {
      writeStreamCompletion(res, body.model || 'llama-3.1-8b-instruct', JSON.stringify({
        tool: 'wiki_search',
        arguments: { query: 'fallback target', limit: 2 }
      }));
      return;
    }
    assert(messageText.includes('Fallback Target'), 'tool result should be replayed to fallback model');
    writeStreamCompletion(res, body.model || 'llama-3.1-8b-instruct', JSON.stringify({
      final: 'Fallback final answer cites wiki/concepts/fallback-target.md.'
    }));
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
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    assert(body.stream === true, 'legacy json fallback request should stream to avoid Ollama/Open WebUI non-stream idle timeout');
    assert(!Array.isArray(body.tools), 'legacy json fallback request must not send native tools');
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    assert(messageText.includes('native tool calling이 안정적이지 않은'), 'legacy fallback instruction missing');

    if (calls.length === 1) {
      writeStreamCompletion(res, body.model || 'llama-3.1-8b-instruct', JSON.stringify({
        tool: 'execute_code',
        arguments: {}
      }));
      return;
    }

    if (calls.length === 2) {
      assert(messageText.includes('available tool schema'), 'legacy loop should recover invalid fallback tool JSON');
      assert(messageText.includes('unknown_tool:execute_code'), 'legacy loop should tell the model which tool name was invalid');
      writeStreamCompletion(res, body.model || 'llama-3.1-8b-instruct', JSON.stringify({
        tool: 'wiki_search',
        arguments: { query: 'legacy fallback target', limit: 2 }
      }));
      return;
    }

    assert(hasToolResultReplay(messageText), 'legacy fallback tool result should be replayed');
    assert(messageText.includes('Legacy Fallback Target'), 'legacy fallback wiki result missing from replay');
    writeStreamCompletion(res, body.model || 'llama-3.1-8b-instruct', JSON.stringify({
      final: 'Legacy invalid fallback recovered through wiki_search.'
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function startLiveFinalStreamingUpstream() {
  const calls = [];
  let releaseFinalChunk: any = null;
  const releaseFinalChunkPromise = new Promise((resolve) => {
    releaseFinalChunk = resolve;
  });
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    assert(body.stream === true, 'live final agentic request should use stream=true');
    assert(!Array.isArray(body.tools), 'live final JSON fallback request must not send native tools');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    res.write(`data: ${JSON.stringify({
      id: `chatcmpl-agentic-live-final-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: body.model || 'llama-3.1-8b-instruct',
      choices: [{ index: 0, delta: { content: '{"final":"Live ' }, finish_reason: null }]
    })}\n\n`);
    await releaseFinalChunkPromise;
    res.write(`data: ${JSON.stringify({
      id: `chatcmpl-agentic-live-final-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: body.model || 'llama-3.1-8b-instruct',
      choices: [{ index: 0, delta: { content: 'final answer"}' }, finish_reason: null }]
    })}\n\n`);
    res.write(`data: ${JSON.stringify({
      id: `chatcmpl-agentic-live-final-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: body.model || 'llama-3.1-8b-instruct',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
    })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    releaseFinalChunk,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function startLiveNativeToolStreamingUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    assert(body.stream === true, 'live native tool request should use stream=true');
    if (calls.length === 1) {
      assert(Array.isArray(body.tools), 'live native tool request should send native tools');
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${JSON.stringify({
        id: `chatcmpl-agentic-live-tool-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'gpt-4o-mini',
        choices: [{ index: 0, delta: { content: 'I will search the wiki.' }, finish_reason: null }]
      })}\n\n`);
      res.write(`data: ${JSON.stringify({
        id: `chatcmpl-agentic-live-tool-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'gpt-4o-mini',
        choices: [{
          index: 0,
          delta: {
            tool_calls: [{
              index: 0,
              id: 'call_live_wiki',
              type: 'function',
              function: {
                name: 'wiki_search',
                arguments: JSON.stringify({ query: 'fallback target', limit: 1 })
              }
            }]
          },
          finish_reason: null
        }]
      })}\n\n`);
      res.write(`data: ${JSON.stringify({
        id: `chatcmpl-agentic-live-tool-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'gpt-4o-mini',
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
      })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    writeStreamCompletion(res, body.model || 'gpt-4o-mini', 'Native streamed tool final answer.');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function startReasoningOnlyUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    assert(!Array.isArray(body.tools), 'reasoning-only Qwen fallback request must not send native tools');
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    assert(messageText.includes('# Qwen Tool Calling Protocol'), 'reasoning-only Qwen protocol instruction missing');
    assert(!messageText.includes('return exactly one raw JSON object'), 'Qwen repair must not use generic JSON fallback');
    if (calls.length === 1) {
      assert(body.stream === true, 'reasoning-only Qwen fallback request should stream first');
      assert(body.think === undefined, 'Qwen fallback should preserve the server thinking default');
      assert(messageText.includes('<tool_response>'), 'native history should be converted to Qwen tool response replay');
      writeReasoningOnlyCompletion(res, body.model || 'qwen3:8b', 'internal plan should remain thinking only');
      return;
    }
    assert(body.stream === true, 'reasoning-only Qwen fallback repair should keep streaming');
    assert(body.think === undefined, 'reasoning-only repair must preserve generation settings');
    assert(messageText.includes('reasoning-only'), 'repair request should explain the reasoning-only failure');
    assert(!messageText.includes('/no_think'), 'repair must not inject a prompt thinking toggle');
    writeStreamCompletion(res, body.model || 'qwen3:8b', 'Recovered final answer after reasoning-only stream.');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function startEmptyStreamUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    if (require('./fixtures/agentic-completion').respondCompletionProtocol(res, body)) return;
    calls.push(body);
    assert(!Array.isArray(body.tools), 'empty-stream Qwen fallback request must not send native tools');
    const messageText = Array.isArray(body.messages) ? body.messages.map((msg) => msg.content).join('\n') : '';
    assert(messageText.includes('# Qwen Tool Calling Protocol'), 'empty-stream Qwen protocol instruction missing');
    if (calls.length === 1) {
      assert(body.stream === true, 'empty-stream Qwen fallback request should stream first');
      writeEmptyStreamCompletion(res, body.model || 'qwen3:8b');
      return;
    }
    assert(body.stream === true, 'empty-stream Qwen fallback repair should keep streaming');
    assert(body.think === undefined, 'empty-stream repair must preserve thinking settings');
    assert(messageText.includes('empty-content'), 'repair request should explain the empty-content failure');
    assert(!messageText.includes('/no_think'), 'empty-content repair must not inject a prompt thinking toggle');
    writeStreamCompletion(res, body.model || 'qwen3:8b', [
      '<tool_call>',
      '{"name":"wiki_search","arguments":{"query":"empty stream recovered","limit":1}}',
      '</tool_call>'
    ].join('\n'));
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
          model: 'llama-3.1-8b-instruct'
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
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-json-fallback-'));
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

  const upstream = await startJsonFallbackUpstream();
  const legacyUpstream = await startLegacyInvalidFallbackUpstream();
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
    assert(
      resp.finalText.includes('Fallback final answer'),
      `fallback final answer missing: ${JSON.stringify(resp.events.filter((event) => /error|recovery|model_step/.test(event.type))).slice(-2400)}`
    );
    assert(upstream.calls.length === 2, `fallback should call upstream twice, got ${upstream.calls.length}`);

    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/legacy-fallback-target.md',
      title: 'Legacy Fallback Target',
      summary: 'Legacy fallback target evidence.',
      bodyMarkdown: '# Legacy Fallback Target\n\nLegacy fallback target body.'
    }, config);
    await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    const legacy = await runAgenticLoop({
      runtime: {
        baseUrl: legacyUpstream.baseUrl,
        model: 'llama-3.1-8b-instruct'
      },
      dataRoot,
      wikiConfig,
      messages: [{ role: 'user', content: 'Use local evidence for legacy fallback target.' }],
      maxSteps: 4
    });
    assert(legacy.finalText.includes('Legacy invalid fallback recovered'), 'legacy invalid fallback final answer missing');
    assert(legacyUpstream.calls.length === 3, `legacy invalid fallback should recover in three calls, got ${legacyUpstream.calls.length}`);

    const liveUpstream = await startLiveFinalStreamingUpstream();
    try {
      const liveEvents = [];
      const liveRun = runAgenticLoop({
        runtime: {
          baseUrl: liveUpstream.baseUrl,
          model: 'llama-3.1-8b-instruct'
        },
        dataRoot,
        wikiConfig,
        messages: [{ role: 'user', content: 'Return a live final answer.' }],
        maxSteps: 2,
        onEvent: (event) => liveEvents.push(event)
      });
      await waitFor(
        () => liveEvents.some((event) => event.type === 'text_delta' && String(event.text || '').includes('Live ')),
        1000,
        'agentic_live_text_delta_before_stream_end'
      );
      liveUpstream.releaseFinalChunk();
      const live = await liveRun;
      const streamedText = liveEvents
        .filter((event) => event.type === 'text_delta')
        .map((event) => String(event.text || ''))
        .join('');
      assert(live.finalText === 'Live final answer', `live final text mismatch: ${live.finalText}`);
      assert(streamedText === live.finalText, `live text_delta should stream final text once, got ${JSON.stringify(streamedText)}`);
      assert(liveUpstream.calls.length === 1, `live final should call upstream once, got ${liveUpstream.calls.length}`);
    } finally {
      liveUpstream.releaseFinalChunk();
      liveUpstream.server.close();
      await once(liveUpstream.server, 'close');
    }

    const nativeToolUpstream = await startLiveNativeToolStreamingUpstream();
    try {
      const nativeToolEvents = [];
      const nativeToolRun = await runAgenticLoop({
        runtime: {
          baseUrl: nativeToolUpstream.baseUrl,
          model: 'gpt-4o-mini'
        },
        dataRoot,
        wikiConfig,
        messages: [{ role: 'user', content: 'Search local evidence with a native tool.' }],
        maxSteps: 3,
        onEvent: (event) => nativeToolEvents.push(event)
      });
      const nativeLiveStepText = nativeToolEvents
        .filter((event) => event.type === 'text_delta' && Number(event.step || 0) === 1)
        .map((event) => String(event.text || ''))
        .join('');
      const nativeReplayedStepText = nativeToolEvents
        .filter((event) => event.type === 'step_text_delta' && Number(event.step || 0) === 1)
        .map((event) => String(event.text || ''))
        .join('');
      assert(nativeToolRun.finalText === 'Native streamed tool final answer.', `native tool final mismatch: ${nativeToolRun.finalText}`);
      assert(nativeLiveStepText === 'I will search the wiki.', `native live step text missing: ${JSON.stringify(nativeLiveStepText)}`);
      assert(nativeReplayedStepText === '', `streamed native step text should not be replayed: ${JSON.stringify(nativeReplayedStepText)}`);
      const nativeCommitIndex = nativeToolEvents.findIndex((event) => event.type === 'model_step' && Number(event.step || 0) === 1);
      const nativeToolStartIndex = nativeToolEvents.findIndex((event) => event.type === 'tool_start' && Number(event.step || 0) === 1);
      assert(nativeCommitIndex >= 0 && nativeToolStartIndex > nativeCommitIndex, 'native tool execution must start only after the streamed response is fully parsed and validated');
      assert(nativeToolUpstream.calls.length === 2, `native streamed tool run should call upstream twice, got ${nativeToolUpstream.calls.length}`);
    } finally {
      nativeToolUpstream.server.close();
      await once(nativeToolUpstream.server, 'close');
    }

    const nativeReasoningDeltas = [];
    const nativeReasoningVisibleDeltas = [];
    const nativeReasoningAttemptEvents = [];
    let releaseNativeReasoningStream;
    const nativeReasoningStreamGate = new Promise((resolve) => { releaseNativeReasoningStream = resolve; });
    let nativeReasoningSettled = false;
    const nativeReasoningToolPromise = requestToolChat({
      runtime: {
        baseUrl: 'http://native-reasoning-tool.local/v1/chat/completions',
        model: 'qwen/qwen3.6-27b',
        modelMeta: { supportedParameters: ['tools', 'temperature'] }
      },
      profile: resolveOpenAiModelProfile('qwen/qwen3.6-27b', { supportedParameters: ['tools', 'temperature'] }),
      messages: [{ role: 'user', content: 'Read README.md before answering.' }],
      tools: [{
        type: 'function',
        function: {
          name: 'read_file',
          description: 'Read a file.',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
            additionalProperties: false
          }
        }
      }],
      toolChoice: 'auto',
      stream: true,
      fetchImpl: async (_url, options: any = {}) => {
        const body: any = JSON.parse(String(options.body || '{}'));
        assert(body.stream === true, 'native reasoning tool decision should request stream=true');
        assert(Array.isArray(body.tools), 'native reasoning tool decision should send native tools');
        const encoder = new TextEncoder();
        const chunk = (payload) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
        return new Response(new ReadableStream({
          async start(controller) {
            controller.enqueue(chunk({
              id: 'chatcmpl-native-reasoning-tool',
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model: body.model || 'qwen/qwen3.6-27b',
              choices: [{
                index: 0,
                delta: {
                  reasoning_content: 'I need to inspect README.md before answering.',
                  content: 'I will inspect README.md.'
                },
                finish_reason: null
              }]
            }));
            await nativeReasoningStreamGate;
            controller.enqueue(chunk({
              id: 'chatcmpl-native-reasoning-tool',
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model: body.model || 'qwen/qwen3.6-27b',
              choices: [{
                index: 0,
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: 'call_native_reasoning_read',
                    type: 'function',
                    function: {
                      name: 'read_file',
                      arguments: JSON.stringify({ path: 'README.md' })
                    }
                  }]
                },
                finish_reason: null
              }]
            }));
            controller.enqueue(chunk({
              id: 'chatcmpl-native-reasoning-tool',
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model: body.model || 'qwen/qwen3.6-27b',
              choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
            }));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          }
        }), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
        });
      },
      onDelta: (delta) => {
        if (delta?.reasoning) nativeReasoningDeltas.push(delta.reasoning);
        if (delta?.delta) nativeReasoningVisibleDeltas.push(delta.delta);
      },
      onAttemptEvent: (event) => nativeReasoningAttemptEvents.push(event)
    });
    void nativeReasoningToolPromise.then(
      () => { nativeReasoningSettled = true; },
      () => { nativeReasoningSettled = true; }
    );
    await waitFor(
      () => nativeReasoningDeltas.length > 0 && nativeReasoningVisibleDeltas.length > 0,
      1000,
      'native reasoning and text deltas before response completion'
    );
    assert(nativeReasoningSettled === false, 'native request should remain unsettled while reasoning and text deltas are already visible');
    releaseNativeReasoningStream();
    const nativeReasoningTool = await nativeReasoningToolPromise;
    assert(nativeReasoningTool.content === 'I will inspect README.md.', `native text content mismatch: ${JSON.stringify(nativeReasoningTool.content)}`);
    assert(nativeReasoningTool.rawContent === 'I will inspect README.md.', `native raw text content mismatch: ${JSON.stringify(nativeReasoningTool.rawContent)}`);
    assert(nativeReasoningTool.reasoning.includes('inspect README.md'), 'native reasoning should be preserved as thinking');
    assert(nativeReasoningDeltas.join('').includes('inspect README.md'), 'native reasoning should stream through onDelta reasoning');
    assert(nativeReasoningVisibleDeltas.join('') === 'I will inspect README.md.', `native text should stream immediately without exposing reasoning: ${JSON.stringify(nativeReasoningVisibleDeltas.join(''))}`);
    assert(nativeReasoningAttemptEvents[0]?.status === 'start', `native stream attempt should start before deltas: ${JSON.stringify(nativeReasoningAttemptEvents)}`);
    assert(nativeReasoningAttemptEvents.at(-1)?.status === 'commit', `valid native stream attempt should commit: ${JSON.stringify(nativeReasoningAttemptEvents)}`);
    assert(nativeReasoningAttemptEvents[0]?.attemptId === nativeReasoningAttemptEvents.at(-1)?.attemptId, 'native stream attempt lifecycle should use one stable attemptId');
    assert(nativeReasoningTool.toolCalls.length === 1 && nativeReasoningTool.toolCalls[0].name === 'read_file', 'native reasoning tool call should still be parsed');

    const reasoningOnlyUpstream = await startReasoningOnlyUpstream();
    try {
      const reasoningDeltas = [];
      const reasoningOnly = await requestToolChat({
        runtime: {
          baseUrl: reasoningOnlyUpstream.baseUrl,
          model: 'qwen3:8b',
          modelMeta: { ownedBy: 'ollama' }
        },
        profile: resolveOpenAiModelProfile('qwen3:8b', { ownedBy: 'ollama' }),
        messages: [
          {
            role: 'assistant',
            content: '',
            tool_calls: [{
              id: 'call_resume_terminal',
              type: 'function',
              function: {
                name: 'terminal',
                arguments: JSON.stringify({ command: 'dir' })
              }
            }]
          },
          {
            role: 'tool',
            tool_call_id: 'call_resume_terminal',
            name: 'terminal',
            content: JSON.stringify({ ok: true, result: { stdout: 'python-guidelines.md' } })
          },
          { role: 'user', content: 'Inspect local files.' }
        ],
        tools: [],
        toolChoice: 'none',
        strategy: 'json_fallback',
        stream: true,
        onDelta: (delta) => {
          if (delta?.reasoning) reasoningDeltas.push(delta.reasoning);
        }
      });
      assert(
        reasoningOnly.content === 'Recovered final answer after reasoning-only stream.',
        `reasoning-only retry final content mismatch: ${JSON.stringify(reasoningOnly.content)}`
      );
      assert(reasoningDeltas.join('').includes('internal plan'), 'reasoning-only stream should still expose thinking deltas');
      assert(reasoningOnlyUpstream.calls.length === 2, `reasoning-only upstream calls mismatch: ${reasoningOnlyUpstream.calls.length}`);
    } finally {
      reasoningOnlyUpstream.server.close();
      await once(reasoningOnlyUpstream.server, 'close');
    }

    const emptyStreamUpstream = await startEmptyStreamUpstream();
    try {
      const emptyRecovered = await requestToolChat({
        runtime: {
          baseUrl: emptyStreamUpstream.baseUrl,
          model: 'qwen3:8b',
          modelMeta: { ownedBy: 'ollama' }
        },
        profile: resolveOpenAiModelProfile('qwen3:8b', { ownedBy: 'ollama' }),
        messages: [{ role: 'user', content: 'Use local evidence after an empty stream.' }],
        tools: [{
          type: 'function',
          function: {
            name: 'wiki_search',
            description: 'Search wiki docs.',
            parameters: {
              type: 'object',
              properties: {
                query: { type: 'string' },
                limit: { type: 'number' }
              },
              required: ['query']
            }
          }
        }],
        toolChoice: 'auto',
        strategy: 'json_fallback',
        stream: true
      });
      assert(emptyRecovered.toolCalls.length === 1, `empty-stream repair tool call missing: ${JSON.stringify(emptyRecovered)}`);
      assert(emptyRecovered.toolCalls[0].name === 'wiki_search', `empty-stream repair tool mismatch: ${emptyRecovered.toolCalls[0]?.name}`);
      assert(emptyStreamUpstream.calls.length === 2, `empty-stream upstream calls mismatch: ${emptyStreamUpstream.calls.length}`);
    } finally {
      emptyStreamUpstream.server.close();
      await once(emptyStreamUpstream.server, 'close');
    }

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
