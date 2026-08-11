/* eslint-disable no-console */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { chatJson, runPagedJson, runPagedText } = require('../src/llmClient');
const { startProviderServer } = require('../src/providerServer');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label || 'operation'} timed out`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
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

function createMemoryHistoryStore() {
  const messages = [];
  return {
    appendMessage(message) {
      messages.push({
        thread_id: String(message.threadId || 'default'),
        role: String(message.role || ''),
        content: String(message.content || ''),
        metadata_json: message.metadata && typeof message.metadata === 'object' ? message.metadata : {}
      });
      return true;
    },
    appendTurn({ threadId, userContent, assistantContent, metadata }) {
      this.appendMessage({ threadId, role: 'user', content: userContent, metadata });
      this.appendMessage({ threadId, role: 'assistant', content: assistantContent, metadata });
      return true;
    },
    listRecentMessages(threadId, _limit) {
      return messages.filter((row) => !threadId || row.thread_id === threadId);
    }
  };
}

function completion(content, finishReason = 'stop') {
  return {
    id: `chatcmpl-smoke-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: finishReason
      }
    ]
  };
}

function reasoningCompletion(content, finishReason = 'stop') {
  const payload: any = completion('', finishReason);
  payload.choices[0].message = { role: 'assistant', reasoning_content: content };
  return payload;
}

function reasoningFieldCompletion(content, finishReason = 'stop') {
  const payload: any = completion('', finishReason);
  payload.choices[0].message = { role: 'assistant', reasoning: content };
  return payload;
}

function chunk(content = '', finishReason = null) {
  return `data: ${JSON.stringify({
    id: `chatcmpl-smoke-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [
      {
        index: 0,
        delta: content ? { content } : {},
        finish_reason: finishReason
      }
    ]
  })}\n\n`;
}

function reasoningChunk(content = '', finishReason = null) {
  return `data: ${JSON.stringify({
    id: `chatcmpl-smoke-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [
      {
        index: 0,
        delta: content ? { reasoning_content: content } : {},
        finish_reason: finishReason
      }
    ]
  })}\n\n`;
}

function reasoningFieldChunk(content = '', finishReason = null) {
  return `data: ${JSON.stringify({
    id: `chatcmpl-smoke-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [
      {
        index: 0,
        delta: content ? { reasoning: content } : {},
        finish_reason: finishReason
      }
    ]
  })}\n\n`;
}

async function startJsonContinuationUpstream() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    calls.push(body);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const lastUser = [...messages].reverse().find((msg) => msg.role === 'user')?.content || '';

    if (body.stream && String(lastUser).includes('reasoning-text-stream')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.write(reasoningChunk('thinking '));
      res.write(reasoningChunk('steps'));
      res.write(chunk('final text', 'stop'));
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (body.stream && String(lastUser).includes('qwen-think-tags-stream')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.write(chunk('<think>\n'));
      res.write(chunk('tagged stream reasoning'));
      res.write(chunk('\n</think>\n\n'));
      res.write(chunk('tagged stream final', 'stop'));
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (body.stream && String(lastUser).includes('text-stream')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.write(chunk('streamed '));
      res.write(chunk('text', 'stop'));
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (String(lastUser).includes('paged-json') && !String(lastUser).includes('Cursor: p2')) {
      res.end(JSON.stringify(completion(JSON.stringify({ items: ['a'], nextCursor: 'p2', done: false }))));
      return;
    }
    if (String(lastUser).includes('Cursor: p2')) {
      res.end(JSON.stringify(completion(JSON.stringify({ items: ['b'], nextCursor: '', done: true }))));
      return;
    }
    if (String(lastUser).includes('text-continuation')) {
      res.end(JSON.stringify(completion('hello ', 'length')));
      return;
    }
    if (String(lastUser).includes('Continue exactly')) {
      res.end(JSON.stringify(completion('world', 'stop')));
      return;
    }
    if (String(lastUser).includes('thinking-json')) {
      res.end(JSON.stringify(completion(JSON.stringify({ value: 'thinking-disabled' }), 'stop')));
      return;
    }
    if (String(lastUser).includes('qwen-think-tags')) {
      res.end(JSON.stringify(completion('<think>\ntagged reasoning\n</think>\n\ntagged final', 'stop')));
      return;
    }
    if (String(lastUser).includes('previous JSON response')) {
      res.end(JSON.stringify(completion(JSON.stringify({ value: 'continued' }), 'stop')));
      return;
    }
    res.end(JSON.stringify(completion('{"value":', 'length')));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function runLlmClientSuite() {
  const upstream = await startJsonContinuationUpstream();
  try {
    const runtime = {
      baseUrl: upstream.baseUrl,
      model: 'smoke-model',
      timeoutMs: 5000
    };

    const repaired = await chatJson({
      runtime,
      systemPrompt: 'Return JSON.',
      userPrompt: 'broken-json'
    });
    assert(repaired.value === 'continued', 'chatJson should repair truncated JSON through continuation');

    const thinkingJsonCallIndex = upstream.calls.length;
    const thinkingJson = await chatJson({
      runtime: {
        ...runtime,
        model: 'qwen3:8b',
        modelMeta: { id: 'qwen3:8b', ownedBy: 'ollama' }
      },
      systemPrompt: 'Return JSON.',
      userPrompt: 'thinking-json'
    });
    assert(thinkingJson.value === 'thinking-disabled', 'thinking JSON smoke response mismatch');
    assert(upstream.calls[thinkingJsonCallIndex]?.think === false, 'chatJson should disable local think by default for structured JSON');

    const paged = await runPagedJson({
      runtime,
      systemPrompt: 'Return paged JSON.',
      userPrompt: 'paged-json',
      continuationUserPrompt: ({ cursor }) => `paged-json\nCursor: ${cursor}`,
      mergePages: (pages, meta) => ({
        items: pages.flatMap((page) => page.items || []),
        continuationCount: meta.continuationCount
      })
    });
    assert(paged.items.join(',') === 'a,b', 'runPagedJson should merge pages');
    assert(paged.continuationCount === 1, 'runPagedJson continuation count mismatch');

    const text = await runPagedText({
      runtime,
      systemPrompt: 'Return text.',
      userPrompt: 'text-continuation'
    });
    assert(text.text === 'hello world', `runPagedText mismatch: ${text.text}`);
    assert(text.continuationCount === 1, 'runPagedText continuation count mismatch');

    const streamCallIndex = upstream.calls.length;
    const streamedText = await runPagedText({
      runtime,
      systemPrompt: 'Return streamed text.',
      userPrompt: 'text-stream',
      stream: true
    });
    assert(streamedText.text === 'streamed text', `runPagedText stream mismatch: ${streamedText.text}`);
    assert(upstream.calls[streamCallIndex]?.stream === true, 'runPagedText should request streaming when enabled');

    let streamedReasoning = '';
    let streamedContent = '';
    const streamedReasoningText = await runPagedText({
      runtime,
      systemPrompt: 'Return streamed reasoning and text.',
      userPrompt: 'reasoning-text-stream',
      stream: true,
      onDelta: (event) => {
        streamedReasoning += String(event?.reasoning || '');
        streamedContent += String(event?.delta || '');
      }
    });
    assert(streamedReasoningText.text === 'final text', `runPagedText reasoning stream content mismatch: ${streamedReasoningText.text}`);
    assert(streamedReasoningText.reasoningText === 'thinking steps', `runPagedText reasoning stream mismatch: ${streamedReasoningText.reasoningText}`);
    assert(streamedReasoning === 'thinking steps', 'runPagedText should forward reasoning stream deltas');
    assert(streamedContent === 'final text', 'runPagedText should forward content stream deltas');

    const qwenTaggedText = await runPagedText({
      runtime,
      systemPrompt: 'Return qwen tags.',
      userPrompt: 'qwen-think-tags',
      reasoningAsContent: false
    });
    assert(qwenTaggedText.text === 'tagged final', `runPagedText qwen tagged content mismatch: ${JSON.stringify(qwenTaggedText.text)}`);
    assert(qwenTaggedText.reasoningText === 'tagged reasoning', `runPagedText qwen tagged reasoning mismatch: ${JSON.stringify(qwenTaggedText.reasoningText)}`);

    const qwenTaggedStreamText = await runPagedText({
      runtime,
      systemPrompt: 'Return qwen stream tags.',
      userPrompt: 'qwen-think-tags-stream',
      stream: true,
      reasoningAsContent: false
    });
    assert(qwenTaggedStreamText.text === 'tagged stream final', `runPagedText qwen tagged stream content mismatch: ${JSON.stringify(qwenTaggedStreamText.text)}`);
    assert(qwenTaggedStreamText.reasoningText === 'tagged stream reasoning', `runPagedText qwen tagged stream reasoning mismatch: ${JSON.stringify(qwenTaggedStreamText.reasoningText)}`);
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

function continuationSentinelFromMessages(messages) {
  const text = (Array.isArray(messages) ? messages : []).map((msg) => String(msg?.content || '')).join('\n');
  const match = text.match(/<<<LOCAL_RAG_CONTINUE:[^>]+>>>/);
  return match ? match[0] : '';
}

async function startProviderUpstream() {
  const calls = { nonStream: 0, stream: 0, emptyRetry: 0, sentinelNonStream: 0, sentinelStream: 0, reasoningNonStream: 0, reasoningStream: 0, ollamaReasoningNonStream: 0, ollamaReasoningStream: 0, bodies: [] };
  const server = http.createServer(async (req, res) => {
    const body: any = await readJson(req);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const lastUser = [...messages].reverse().find((msg) => msg.role === 'user')?.content || '';
    const messageText = messages.map((msg) => String(msg?.content || '')).join('\n');
    calls.bodies.push(body);
    const nonStreamFixture = /(?:non stream|non-stream|empty retry)/i.test(messageText);
    if (body.stream && !nonStreamFixture) {
      if (String(messageText).includes('ollama reasoning stream')) {
        calls.ollamaReasoningStream += 1;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        res.write(reasoningFieldChunk('OR1 ', null));
        res.write(reasoningFieldChunk('OR2', null));
        res.write(chunk('Ollama final', 'stop'));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (String(messageText).includes('reasoning stream')) {
        calls.reasoningStream += 1;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        res.write(reasoningChunk('R1 ', null));
        res.write(reasoningChunk('R2', null));
        res.write(reasoningChunk('', 'stop'));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (String(messageText).includes('sentinel stream')) {
        calls.sentinelStream += 1;
        const sentinel = continuationSentinelFromMessages(messages);
        assert(sentinel, 'stream request should include continuation sentinel protocol');
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        if (calls.sentinelStream === 1) {
          res.write(chunk('T1\n', null));
          res.write(chunk(sentinel.slice(0, 12), null));
          res.write(chunk(sentinel.slice(12), null));
          res.write(chunk('', 'stop'));
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        assert(String(lastUser).includes('Continue exactly'), 'stream continuation prompt should request exact continuation');
        res.write(chunk('T2', null));
        res.write(chunk('', 'stop'));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      calls.stream += 1;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      if (calls.stream === 1) {
        res.write(chunk('S1 ', null));
        res.write(chunk('', 'length'));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.write(chunk('S2', null));
      res.write(chunk('', 'stop'));
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (String(messageText).includes('ollama reasoning non-stream')) {
      calls.ollamaReasoningNonStream += 1;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(reasoningFieldCompletion('Ollama reasoning-only final answer', 'stop')));
      return;
    }

    if (String(messageText).includes('reasoning non-stream')) {
      calls.reasoningNonStream += 1;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(reasoningCompletion('Reasoning-only final answer', 'stop')));
      return;
    }

    if (String(messageText).includes('sentinel non-stream')) {
      calls.sentinelNonStream += 1;
      const sentinel = continuationSentinelFromMessages(messages);
      assert(sentinel, 'non-stream request should include continuation sentinel protocol');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      if (calls.sentinelNonStream === 1) {
        res.end(JSON.stringify(completion(`A1\n${sentinel}`, 'stop')));
        return;
      }
      assert(String(lastUser).includes('Continue exactly'), 'non-stream continuation prompt should request exact continuation');
      res.end(JSON.stringify(completion('A2', 'stop')));
      return;
    }

    if (String(messageText).includes('empty retry')) {
      calls.emptyRetry += 1;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      if (calls.emptyRetry === 1) {
        res.end(JSON.stringify(completion('', 'stop')));
        return;
      }
      res.end(JSON.stringify(completion('Recovered empty response', 'stop')));
      return;
    }

    calls.nonStream += 1;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (calls.nonStream === 1) {
      res.end(JSON.stringify(completion('N1 ', 'length')));
      return;
    }
    res.end(JSON.stringify(completion('N2', 'stop')));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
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

async function runProviderSuite() {
  const upstream = await startProviderUpstream();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-llm-continuation-'));
  const providerKey = 'provider-smoke-key';
  const historyStore = createMemoryHistoryStore();
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    historyStore,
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
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const nonStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'non stream' }],
        stream: false,
        metadata: { rag: { enabled: false } }
      })
    });
    assert(nonStreamResp.status === 200, `provider non-stream status ${nonStreamResp.status}`);
    const nonStreamJson = await nonStreamResp.json();
    assert(
      nonStreamJson.choices?.[0]?.message?.content === 'N1 N2',
      `provider non-stream should combine continuation, got ${JSON.stringify(nonStreamJson.choices?.[0]?.message?.content)} calls=${upstream.calls.nonStream}`
    );
    assert(upstream.calls.nonStream === 2, `provider non-stream should call upstream twice, got ${upstream.calls.nonStream}`);
    assert(upstream.calls.bodies.every((body) => body.stream === true), 'all provider completion attempts must stream upstream');

    const sentinelNonStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'sentinel non-stream' }],
        stream: false,
        metadata: { rag: { enabled: false } }
      })
    });
    assert(sentinelNonStreamResp.status === 200, `provider sentinel non-stream status ${sentinelNonStreamResp.status}`);
    const sentinelNonStreamJson = await sentinelNonStreamResp.json();
    assert(
      sentinelNonStreamJson.choices?.[0]?.message?.content === 'A1A2',
      `provider non-stream should strip sentinel and continue, got ${JSON.stringify(sentinelNonStreamJson.choices?.[0]?.message?.content)}`
    );
    assert(upstream.calls.sentinelNonStream === 2, `provider sentinel non-stream should call upstream twice, got ${upstream.calls.sentinelNonStream}`);

    const emptyRetryResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'empty retry' }],
        stream: false,
        metadata: { rag: { enabled: false } }
      })
    });
    assert(emptyRetryResp.status === 200, `provider empty retry status ${emptyRetryResp.status}`);
    const emptyRetryJson = await emptyRetryResp.json();
    assert(
      emptyRetryJson.choices?.[0]?.message?.content === 'Recovered empty response',
      `provider should retry empty non-stream response, got ${JSON.stringify(emptyRetryJson.choices?.[0]?.message?.content)}`
    );
    assert(upstream.calls.emptyRetry === 2, `provider empty retry should call upstream twice, got ${upstream.calls.emptyRetry}`);

    const reasoningNonStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'reasoning non-stream' }],
        stream: false,
        metadata: { rag: { enabled: false }, thread_id: 'reasoning-non-stream-thread', client_request_id: 'reasoning-non-stream-cid' }
      })
    });
    assert(reasoningNonStreamResp.status === 200, `provider reasoning non-stream status ${reasoningNonStreamResp.status}`);
    const reasoningNonStreamJson = await reasoningNonStreamResp.json();
    assert(
      reasoningNonStreamJson.choices?.[0]?.message?.content === '',
      `provider should keep reasoning_content out of non-stream content, got ${JSON.stringify(reasoningNonStreamJson.choices?.[0]?.message?.content)}`
    );
    assert(
      reasoningNonStreamJson.choices?.[0]?.message?.reasoning_content === 'Reasoning-only final answer',
      'provider should preserve non-stream reasoning_content for Workspace thinking UI'
    );
    const reasoningNonStreamHistory = historyStore.listRecentMessages('reasoning-non-stream-thread', 10);
    assert(
      reasoningNonStreamHistory.some((row) => row.role === 'assistant' && row.metadata_json?.reasoning_content === 'Reasoning-only final answer'),
      'provider should persist reasoning-only non-stream assistant history for Workspace thinking UI'
    );
    assert(upstream.calls.reasoningNonStream === 1, `provider reasoning non-stream should call upstream once, got ${upstream.calls.reasoningNonStream}`);

    const ollamaReasoningNonStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'ollama reasoning non-stream' }],
        stream: false,
        metadata: { rag: { enabled: false }, thread_id: 'ollama-reasoning-non-stream-thread', client_request_id: 'ollama-reasoning-non-stream-cid' }
      })
    });
    assert(ollamaReasoningNonStreamResp.status === 200, `provider ollama reasoning non-stream status ${ollamaReasoningNonStreamResp.status}`);
    const ollamaReasoningNonStreamJson = await ollamaReasoningNonStreamResp.json();
    assert(
      ollamaReasoningNonStreamJson.choices?.[0]?.message?.content === '',
      `provider should keep reasoning field out of non-stream content, got ${JSON.stringify(ollamaReasoningNonStreamJson.choices?.[0]?.message?.content)}`
    );
    assert(
      (ollamaReasoningNonStreamJson.choices?.[0]?.message?.reasoning_content || ollamaReasoningNonStreamJson.choices?.[0]?.message?.reasoning) === 'Ollama reasoning-only final answer',
      'provider should preserve non-stream reasoning field for Workspace thinking UI'
    );
    const ollamaReasoningNonStreamHistory = historyStore.listRecentMessages('ollama-reasoning-non-stream-thread', 10);
    assert(
      ollamaReasoningNonStreamHistory.some((row) => row.role === 'assistant' && row.metadata_json?.reasoning_content === 'Ollama reasoning-only final answer'),
      'provider should persist non-stream reasoning field as reasoning_content metadata'
    );
    assert(upstream.calls.ollamaReasoningNonStream === 1, `provider ollama reasoning non-stream should call upstream once, got ${upstream.calls.ollamaReasoningNonStream}`);

    const streamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'stream' }],
        stream: true,
        metadata: { rag: { enabled: false } }
      })
    });
    assert(streamResp.status === 200, `provider stream status ${streamResp.status}`);
    const sse = await readText(streamResp);
    assert(sse.includes('S1 ') && sse.includes('S2'), 'provider stream should relay both continuation parts');
    assert((sse.match(/data: \[DONE\]/g) || []).length === 1, 'provider stream should emit one final DONE');
    assert(upstream.calls.stream === 2, 'provider stream should call upstream twice');

    const reasoningStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'reasoning stream' }],
        stream: true,
        metadata: { rag: { enabled: false }, thread_id: 'reasoning-stream-thread', client_request_id: 'reasoning-stream-cid' }
      })
    });
    assert(reasoningStreamResp.status === 200, `provider reasoning stream status ${reasoningStreamResp.status}`);
    const reasoningSse = await readText(reasoningStreamResp);
    assert(!reasoningSse.includes('"content":"R1 "') && !reasoningSse.includes('"content":"R2"'), 'provider stream should keep reasoning_content chunks out of content');
    assert(reasoningSse.includes('reasoning_content'), 'provider stream should preserve reasoning_content for Workspace thinking UI');
    assert((reasoningSse.match(/data: \[DONE\]/g) || []).length === 1, 'provider reasoning stream should emit one final DONE');
    const reasoningStreamHistory = historyStore.listRecentMessages('reasoning-stream-thread', 10);
    assert(
      reasoningStreamHistory.some((row) => row.role === 'assistant' && row.metadata_json?.reasoning_content === 'R1 R2'),
      'provider should persist reasoning-only streaming assistant history for Workspace thinking UI'
    );
    assert(upstream.calls.reasoningStream === 1, `provider reasoning stream should call upstream once, got ${upstream.calls.reasoningStream}`);

    const ollamaReasoningStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'ollama reasoning stream' }],
        stream: true,
        metadata: { rag: { enabled: false }, thread_id: 'ollama-reasoning-stream-thread', client_request_id: 'ollama-reasoning-stream-cid' }
      })
    });
    assert(ollamaReasoningStreamResp.status === 200, `provider ollama reasoning stream status ${ollamaReasoningStreamResp.status}`);
    const ollamaReasoningSse = await readText(ollamaReasoningStreamResp);
    assert(!ollamaReasoningSse.includes('"content":"OR1 "') && !ollamaReasoningSse.includes('"content":"OR2"'), 'provider stream should keep reasoning chunks out of content');
    assert(ollamaReasoningSse.includes('reasoning'), 'provider stream should preserve reasoning field for Workspace thinking UI');
    assert(ollamaReasoningSse.includes('Ollama final'), 'provider stream should preserve final content after reasoning');
    const ollamaReasoningStreamHistory = historyStore.listRecentMessages('ollama-reasoning-stream-thread', 10);
    assert(
      ollamaReasoningStreamHistory.some((row) => row.role === 'assistant' && row.content === 'Ollama final' && row.metadata_json?.reasoning_content === 'OR1 OR2'),
      'provider should persist streaming reasoning field as reasoning_content metadata'
    );
    assert(upstream.calls.ollamaReasoningStream === 1, `provider ollama reasoning stream should call upstream once, got ${upstream.calls.ollamaReasoningStream}`);

    const sentinelStreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'sentinel stream' }],
        stream: true,
        metadata: { rag: { enabled: false } }
      })
    });
    assert(sentinelStreamResp.status === 200, `provider sentinel stream status ${sentinelStreamResp.status}`);
    const sentinelSse = await readText(sentinelStreamResp);
    assert(sentinelSse.includes('T1') && sentinelSse.includes('T2'), 'provider stream should relay sentinel-triggered continuation parts');
    assert(!sentinelSse.includes('LOCAL_RAG_CONTINUE'), 'provider stream should not leak continuation sentinel');
    assert((sentinelSse.match(/data: \[DONE\]/g) || []).length === 1, 'provider sentinel stream should emit one final DONE');
    assert(upstream.calls.sentinelStream === 2, 'provider sentinel stream should call upstream twice');
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function startCancellationUpstream() {
  const calls = { nonStream: 0 };
  const secondStarted = deferred();
  const secondClosed = deferred();
  const server = http.createServer(async (req, res) => {
    await readJson(req);
    calls.nonStream += 1;
    if (calls.nonStream === 1) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion('C1 ', 'length')));
      return;
    }

    secondStarted.resolve(true);
    const closeSecond = () => secondClosed.resolve(true);
    req.on('close', closeSecond);
    res.on('close', closeSecond);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!res.destroyed && !res.writableEnded) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion('C2', 'stop')));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    secondStarted: secondStarted.promise,
    secondClosed: secondClosed.promise,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function runProviderCancellationSuite() {
  const upstream = await startCancellationUpstream();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-llm-continuation-cancel-'));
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
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;
  const controller = new AbortController();
  const request = fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${providerKey}`
    },
    signal: controller.signal,
    body: JSON.stringify({
      model: 'smoke-model',
      messages: [{ role: 'user', content: 'cancel continuation' }],
      stream: false,
      metadata: { rag: { enabled: false } }
    })
  }).catch((err) => err);

  try {
    await withTimeout(upstream.secondStarted, 2000, 'continuation request start');
    controller.abort();
    await withTimeout(upstream.secondClosed, 2000, 'continuation request abort');
    const result = await request;
    assert(result?.name === 'AbortError', `provider request should be aborted, got ${result?.name || result?.status}`);
    assert(upstream.calls.nonStream === 2, `provider cancellation should reach second upstream call, got ${upstream.calls.nonStream}`);
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function startStreamCancellationUpstream() {
  const calls = { stream: 0 };
  const streamClosed = deferred();
  const server = http.createServer(async (req, res) => {
    await readJson(req);
    calls.stream += 1;
    const closeStream = () => streamClosed.resolve(true);
    req.on('close', closeStream);
    res.on('close', closeStream);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache'
    });
    res.write(chunk('partial ', null));
    await new Promise((resolve) => setTimeout(resolve, 25));
    res.write(chunk('answer', null));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!res.destroyed && !res.writableEnded) {
      res.write(chunk(' should not finish', 'stop'));
      res.write('data: [DONE]\n\n');
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    streamClosed: streamClosed.promise,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function waitForAssistantHistory(historyStore, threadId, predicate) {
  const started = Date.now();
  while (Date.now() - started < 2000) {
    const rows = historyStore.listRecentMessages(threadId, 10);
    const match = rows.find((row) => row.role === 'assistant' && predicate(row));
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

async function runProviderStreamCancellationHistorySuite() {
  const upstream = await startStreamCancellationUpstream();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-llm-stream-cancel-history-'));
  const providerKey = 'provider-smoke-key';
  const historyStore = createMemoryHistoryStore();
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    historyStore,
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
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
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
      signal: controller.signal,
      body: JSON.stringify({
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'stream cancel should persist partial history' }],
        stream: true,
        metadata: {
          rag: { enabled: false },
          thread_id: 'stream-cancel-history-thread',
          client_request_id: 'stream-cancel-history-cid'
        }
      })
    });
    assert(resp.status === 200, `provider stream cancel status ${resp.status}`);
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let seen = '';
    while (!seen.includes('partial ') || !seen.includes('answer')) {
      const { done, value } = await withTimeout(reader.read(), 2000, 'stream cancel chunk');
      assert(!done, 'provider stream should emit partial content before cancellation');
      seen += decoder.decode(value, { stream: true });
    }
    controller.abort();
    await reader.read().catch(() => null);
    await withTimeout(upstream.streamClosed, 2000, 'stream cancellation close');
    const assistant = await waitForAssistantHistory(
      historyStore,
      'stream-cancel-history-thread',
      (row) => row.content === 'partial answer' && row.metadata_json?.canceled === true
    );
    assert(assistant, 'provider should persist partial assistant history when stream is canceled');
    assert(upstream.calls.stream === 1, `stream cancel should call upstream once, got ${upstream.calls.stream}`);
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

async function startPlainErrorUpstream() {
  const calls = { nonStream: 0 };
  const server = http.createServer(async (req, res) => {
    await readJson(req);
    calls.nonStream += 1;
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('plain upstream failure');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function runProviderPlainErrorSuite() {
  const upstream = await startPlainErrorUpstream();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-llm-plain-error-'));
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
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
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
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'plain error' }],
        stream: false,
        metadata: { rag: { enabled: false } }
      })
    });
    assert(resp.status === 503, `plain upstream error status ${resp.status}`);
    const json = await resp.json();
    assert(json?.error?.code === 'upstream_bad_response', 'plain upstream error should be wrapped as JSON error');
    assert(String(json?.error?.message || '').includes('plain upstream failure'), 'plain upstream error message missing');
    assert(upstream.calls.nonStream === 1, `plain upstream error should call upstream once, got ${upstream.calls.nonStream}`);
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function startActiveReasoningTimeoutUpstream() {
  const calls = { stream: 0 };
  const server = http.createServer(async (req, res) => {
    await readJson(req);
    calls.stream += 1;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache'
    });
    for (let i = 1; i <= 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 70));
      res.write(reasoningChunk(`slow${i} `, null));
    }
    await new Promise((resolve) => setTimeout(resolve, 70));
    res.write(chunk('active final', 'stop'));
    res.write('data: [DONE]\n\n');
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

async function runProviderActiveStreamTimeoutSuite() {
  const upstream = await startActiveReasoningTimeoutUpstream();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-llm-active-stream-timeout-'));
  const providerKey = 'provider-smoke-key';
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
          upstreamTimeoutMs: 120,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'smoke-model'
        },
        rag: {
          enabledDefault: false
        },
        wiki: {}
      }
    })
  });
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
        model: 'smoke-model',
        messages: [{ role: 'user', content: 'active reasoning stream timeout' }],
        stream: true,
        metadata: { rag: { enabled: false } }
      })
    });
    assert(resp.status === 200, `active stream timeout status ${resp.status}`);
    const sse = await readText(resp);
    assert(sse.includes('slow6 '), 'active reasoning stream should not time out while chunks keep arriving');
    assert(sse.includes('active final'), 'active reasoning stream should preserve final content');
    assert(sse.includes('data: [DONE]'), 'active reasoning stream should finish with DONE');
    assert(!logs.some((line) => line.includes('provider_error=')), `active reasoning stream should not log provider error: ${logs.join(' || ')}`);
    assert(upstream.calls.stream === 1, `active reasoning stream should call upstream once, got ${upstream.calls.stream}`);
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

async function main() {
  await runLlmClientSuite();
  await runProviderSuite();
  await runProviderCancellationSuite();
  await runProviderStreamCancellationHistorySuite();
  await runProviderPlainErrorSuite();
  await runProviderActiveStreamTimeoutSuite();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
