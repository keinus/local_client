/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { contextWindowState } = require('../src/contextWindow/requestPreflight');
const HARD_BUDGET_BYTES = 33000;
const MODEL_PROFILE = { limit: { context: 256000, output: 4096 } };

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readJsonWithRaw(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve({ raw, body: raw ? JSON.parse(raw) : {} });
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function completion(model, content, finishReason = 'stop') {
  return {
    id: `chatcmpl-rag-large-stream-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: finishReason
      }
    ],
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0
    }
  };
}

function streamChunk(model, delta, finishReason = null) {
  return {
    id: `chatcmpl-rag-large-stream-${Date.now()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  };
}

function writeStreamChunk(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function createDeferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function startBudgetCheckingUpstream(model) {
  const primaryRelease = createDeferred();
  const state = {
    calls: [],
    failures: [],
    continuationCalls: [],
    primaryFirstDeltaSent: false,
    primaryStreamEnded: false,
    primaryRelease
  };
  const server = http.createServer(async (req, res) => {
    try {
      const { raw, body }: any = await readJsonWithRaw(req);
      const bytes = Buffer.byteLength(raw, 'utf8');
      state.calls.push({ body, bytes });
      const context = contextWindowState({ body, model, modelProfile: MODEL_PROFILE });
      if (!context.fits) {
        state.failures.push(`upstream input over token budget: ${context.estimatedInputTokens}`);
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
        return;
      }
      if (body.stream !== true) {
        state.failures.push('budgeted RAG request should preserve stream true upstream');
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
        return;
      }
      const messageText = Array.isArray(body.messages)
        ? body.messages.map((message) => String(message?.content || '')).join('\n')
        : '';
      if (messageText.includes('Large Stream Continuation Budget LS-02')) {
        state.continuationCalls.push({ body, bytes });
        const callIndex = state.continuationCalls.length;
        const continuationSentinel = messageText.match(/<<<LOCAL_RAG_CONTINUE:[^>]+>>>/)?.[0] || '';
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        writeStreamChunk(res, streamChunk(model, { role: 'assistant' }));
        if (callIndex === 1) {
          assert(continuationSentinel, 'continuation fixture should receive the private sentinel');
          const sentinelSplit = Math.max(1, Math.floor(continuationSentinel.length / 2));
          writeStreamChunk(res, streamChunk(model, { content: `${'a'.repeat(20000)} retained paragraph` }));
          writeStreamChunk(res, streamChunk(model, { content: '\n\n' }));
          writeStreamChunk(res, streamChunk(model, { content: 'continuation budget fir' }));
          writeStreamChunk(res, streamChunk(model, { content: '\n\n' }));
          writeStreamChunk(res, streamChunk(model, { content: continuationSentinel.slice(0, sentinelSplit) }));
          writeStreamChunk(res, streamChunk(model, { content: continuationSentinel.slice(sentinelSplit) }));
          writeStreamChunk(res, streamChunk(model, {}, 'stop'));
        } else {
          writeStreamChunk(res, streamChunk(model, { content: 'st second' }));
          writeStreamChunk(res, streamChunk(model, {}, 'stop'));
        }
        res.end('data: [DONE]\n\n');
        return;
      }
      if (messageText.includes('Large Stream JSON Compatibility LS-03')) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(model, 'large RAG JSON compatibility answer')));
        return;
      }
      const contextMessage = Array.isArray(body.messages)
        ? body.messages.find((message) => String(message?.content || '').includes('[REFERENCE NOTES]'))
        : null;
      if (!contextMessage) {
        state.failures.push('missing RAG context message');
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      writeStreamChunk(res, streamChunk(model, { role: 'assistant' }));
      writeStreamChunk(res, streamChunk(model, { content: 'large RAG stream answer ' }));
      state.primaryFirstDeltaSent = true;
      await primaryRelease.promise;
      writeStreamChunk(res, streamChunk(model, { content: 'from budgeted context' }));
      writeStreamChunk(res, streamChunk(model, {}, 'stop'));
      res.end('data: [DONE]\n\n');
      state.primaryStreamEnded = true;
    } catch (err) {
      state.failures.push(err?.message || 'mock upstream failed');
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    state,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot, model }) {
  const providerKey = 'rag-large-stream-budget-key';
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
          upstreamTimeoutMs: 5000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model,
          modelMeta: {
            id: model,
            contextWindow: 256000,
            maxOutputTokens: 4096
          }
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: 20,
          contextMaxCharsTotal: 1000000,
          contextDocsMaxChars: 1000000,
          upstreamMaxBytes: HARD_BUDGET_BYTES,
          finalContextChunkCount: 20,
          reversePacking: false,
          contextCompactionEnabled: false
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey, logs };
}

function decodeRagTrace(headerValue) {
  assert(headerValue, 'RAG trace header should be present');
  return JSON.parse(Buffer.from(String(headerValue), 'base64').toString('utf8'));
}

function extractStreamText(sseText) {
  let out = '';
  for (const line of String(sseText || '').split(/\r?\n/)) {
    if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
    const payload = JSON.parse(line.slice(6));
    out += String(payload?.choices?.[0]?.delta?.content || '');
  }
  return out;
}

function extractFinishReasons(sseText) {
  const reasons = [];
  for (const line of String(sseText || '').split(/\r?\n/)) {
    if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
    const payload = JSON.parse(line.slice(6));
    const reason = String(payload?.choices?.[0]?.finish_reason || '').trim();
    if (reason) reasons.push(reason);
  }
  return reasons;
}

async function readUntilStreamText(resp, expectedText) {
  assert(resp.body, 'provider streaming response body should be present');
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`provider stream ended before early text: ${expectedText}`);
    text += decoder.decode(value, { stream: true });
    if (extractStreamText(text).includes(expectedText)) return { reader, decoder, text };
  }
}

async function readRemainingStream({ reader, decoder, text }) {
  let output = text;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  output += decoder.decode();
  return output;
}

async function main() {
  const model = 'rag-large-stream-budget-model';
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-large-stream-budget-'));

  const upstream = await startBudgetCheckingUpstream(model);
  const { provider, providerKey, logs } = startProvider({ upstream, dataRoot, model });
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
        model,
        messages: [
          {
            role: 'system',
            content: [
              '[REFERENCE NOTES]',
              '[D1] source=wiki:large-stream title=Large Stream Budget LS-01 pack=clipped',
              'Large Stream ID: LS-01',
              'Large Stream Sequence: 1',
              'budgeted context body ' + '한글검색근거'.repeat(5000)
            ].join('\n')
          },
          { role: 'user', content: 'Answer using Large Stream Budget LS-01.' }
        ],
        stream: true,
        metadata: {
          rag: { enabled: true, applied: true },
          rag_trace: {
            requested_top_k: 20,
            retrieved_count: 20,
            selected_before_budget_count: 20,
            included_count: 1,
            compacted_count: 0,
            clipped_count: 1,
            omitted_count: 19,
            context_chars: 180,
            context_docs_budget: 1000000,
            context_total_budget: 1000000,
            upstream_prompt_budget_bytes: HARD_BUDGET_BYTES,
            upstream_prompt_budget_target_bytes: 85000,
            upstream_prompt_original_estimated_bytes: 640000,
            upstream_prompt_estimated_bytes: 1200,
            upstream_prompt_budget_applied: true,
            upstream_prompt_compacted_count: 1,
            upstream_prompt_omitted_count: 19
          },
          thread_id: 'rag-large-stream-budget'
        }
      })
    });
    const earlyStream = await readUntilStreamText(resp, 'large RAG stream answer ');
    assert(upstream.state.primaryFirstDeltaSent, 'mock upstream should have sent its first content delta');
    assert(!upstream.state.primaryStreamEnded, 'client should receive the first delta before upstream completion');
    upstream.state.primaryRelease.resolve();
    const text = await readRemainingStream(earlyStream);
    assert(
      resp.status === 200,
      `provider status ${resp.status}: ${text.slice(0, 300)} logs=${logs.slice(-10).join(' || ')}`
    );
    assert(!upstream.state.failures.length, `mock upstream failures: ${upstream.state.failures.join(' | ')}`);
    assert(upstream.state.calls.length === 1, `expected one upstream call, got ${upstream.state.calls.length}`);
    assert(upstream.state.calls[0].body.stream === true, 'upstream call should preserve stream true after RAG budgeting');
    assert(upstream.state.calls[0].bytes > HARD_BUDGET_BYTES, 'RAG should exceed the legacy 33KB cap when the model window permits it');
    assert(upstream.state.calls[0].body.messages.some((message) => String(message.content).includes('한글검색근거'.repeat(5000))), 'RAG evidence must remain intact');
    assert(text.includes('data: [DONE]'), 'provider should return SSE DONE marker');
    assert(
      extractStreamText(text) === 'large RAG stream answer from budgeted context',
      'provider should preserve ordered upstream deltas'
    );
    assert(extractFinishReasons(text).includes('stop'), 'provider should preserve the terminal finish reason');

    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(
      ragTrace.upstream_prompt_budget_policy === 'context_window_tokens',
      'trace should report the model token budget policy'
    );
    assert(ragTrace.large_rag_stream_mode === 'upstream_stream', `large stream mode mismatch: ${ragTrace.large_rag_stream_mode}`);
    assert(!logs.some((line) => line.includes('nonstream_sse_replay')), 'budgeted stream should not use nonstream SSE replay');
    assert(
      ragTrace.context_window_fit && ragTrace.estimated_input_tokens < ragTrace.context_window_hard_tokens,
      'trace input tokens should fit the model window'
    );
    assert(
      Object.prototype.hasOwnProperty.call(ragTrace, 'history_compaction_applied'),
      `trace header should include history compaction field: ${JSON.stringify(ragTrace).slice(0, 800)}`
    );

    const callsBeforeContinuation = upstream.state.calls.length;
    const continuationResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content: [
              '[REFERENCE NOTES]',
              '[D1] source=wiki:large-stream title=Large Stream Continuation Budget LS-02 pack=clipped',
              'Large Stream Continuation Budget LS-02',
              'Continuation context payload:',
              'q'.repeat(88000)
            ].join('\n')
          },
          { role: 'user', content: 'Answer using Large Stream Continuation Budget LS-02.' }
        ],
        stream: true,
        metadata: {
          rag: { enabled: true, applied: true },
          rag_trace: {
            requested_top_k: 20,
            retrieved_count: 20,
            selected_before_budget_count: 20,
            included_count: 1,
            compacted_count: 0,
            clipped_count: 1,
            omitted_count: 19,
            context_chars: 88000,
            context_docs_budget: 1000000,
            context_total_budget: 1000000,
            upstream_prompt_budget_bytes: HARD_BUDGET_BYTES,
            upstream_prompt_budget_target_bytes: 85000,
            upstream_prompt_original_estimated_bytes: 640000,
            upstream_prompt_estimated_bytes: 89000,
            upstream_prompt_budget_applied: true,
            upstream_prompt_compacted_count: 1,
            upstream_prompt_omitted_count: 19
          },
          thread_id: 'rag-large-stream-continuation-budget'
        }
      })
    });
    const continuationText = await continuationResp.text();
    assert(
      continuationResp.status === 200,
      `continuation provider status ${continuationResp.status}: ${continuationText.slice(0, 300)} logs=${logs.slice(-10).join(' || ')}`
    );
    assert(!upstream.state.failures.length, `mock upstream failures: ${upstream.state.failures.join(' | ')}`);
    assert(upstream.state.continuationCalls.length === 2, `expected two continuation upstream calls, got ${upstream.state.continuationCalls.length}`);
    assert(
      upstream.state.continuationCalls.every((call) => call.bytes > HARD_BUDGET_BYTES),
      'continuations should use the token budget, not the legacy byte cap'
    );
    assert(upstream.state.continuationCalls.every((call) => call.body.messages.some((message) => String(message.content).includes('q'.repeat(88000)))), 'continuations must retain all fitting RAG evidence');
    assert(
      String(upstream.state.continuationCalls[1].body.messages?.at(-1)?.content || '').includes('Continue exactly'),
      'second continuation request should keep the continuation prompt'
    );
    const continuationAnswer = extractStreamText(continuationText);
    assert(
      continuationAnswer.includes('retained paragraph\n\ncontinuation budget'),
      'ordinary paragraph newlines should remain in streamed content'
    );
    assert(
      upstream.state.continuationCalls.every((call) => call.body.stream === true),
      'all continuation calls should preserve stream true'
    );
    assert(
      continuationAnswer.endsWith('continuation budget first second'),
      `word-split continuation should remove sentinel boundary newlines: ${JSON.stringify(continuationAnswer.slice(-80))}`
    );
    assert(
      (continuationAnswer.match(/continuation budget first second/g) || []).length === 1,
      'word-split continuation text should not be duplicated'
    );
    assert(!continuationAnswer.includes('LOCAL_RAG_CONTINUE'), 'continuation sentinel should not reach the client');
    assert(continuationText.includes('data: [DONE]'), 'continuation stream should end with DONE');
    assert(upstream.state.calls.length === callsBeforeContinuation + 2, `expected two new upstream calls, got ${upstream.state.calls.length - callsBeforeContinuation}`);

    const jsonCompatResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content: [
              '[REFERENCE NOTES]',
              '[D1] source=wiki:large-stream title=Large Stream JSON Compatibility LS-03 pack=full',
              'Large Stream JSON Compatibility LS-03'
            ].join('\n')
          },
          { role: 'user', content: 'Answer using Large Stream JSON Compatibility LS-03.' }
        ],
        stream: true,
        metadata: {
          rag: { enabled: true, applied: true },
          rag_trace: {
            requested_top_k: 1,
            retrieved_count: 1,
            selected_before_budget_count: 1,
            included_count: 1,
            context_chars: 120,
            upstream_prompt_budget_bytes: HARD_BUDGET_BYTES,
            upstream_prompt_budget_target_bytes: 85000,
            upstream_prompt_original_estimated_bytes: 1200,
            upstream_prompt_estimated_bytes: 1200,
            upstream_prompt_budget_applied: true
          },
          thread_id: 'rag-large-stream-json-compatibility'
        }
      })
    });
    const jsonCompatText = await jsonCompatResp.text();
    assert(
      jsonCompatResp.status === 200,
      `JSON compatibility status ${jsonCompatResp.status}: ${jsonCompatText.slice(0, 300)}`
    );
    assert(
      extractStreamText(jsonCompatText) === 'large RAG JSON compatibility answer',
      'JSON completion should remain compatible with SSE clients'
    );
    assert(jsonCompatText.includes('data: [DONE]'), 'JSON compatibility response should end with DONE');
    assert(
      upstream.state.calls.at(-1).body.stream === true,
      'JSON compatibility upstream request should still preserve stream true'
    );
    assert(
      logs.some((line) => line.includes('large_rag_stream_mode=json_sse_compat')),
      'JSON compatibility mode should be logged'
    );

    const nonstreamResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${providerKey}` },
      body: JSON.stringify({
        model, stream: false,
        messages: [{ role: 'system', content: 'Large Stream JSON Compatibility LS-03 ' + 'z'.repeat(70000) }, { role: 'user', content: 'Summarize.' }],
        metadata: { rag: { enabled: true, applied: true } }
      })
    });
    const nonstreamText = await nonstreamResp.text();
    assert(nonstreamResp.status === 200, `nonstream RAG status ${nonstreamResp.status}: ${nonstreamText.slice(0, 200)}`);
    assert(upstream.state.calls.at(-1).bytes > HARD_BUDGET_BYTES, 'nonstream RAG should also bypass the byte cap');

    const callsBeforeTokenOverflow = upstream.state.calls.length;
    const tokenOverflow = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${providerKey}` },
      body: JSON.stringify({
        model, stream: false, messages: [{ role: 'user', content: 'x'.repeat(1020000) }],
        metadata: { rag: { enabled: true, applied: true } }
      })
    });
    const tokenOverflowText = await tokenOverflow.text();
    assert(tokenOverflow.status === 413 && tokenOverflowText.includes('context_window_input_too_large'), `token overflow should be rejected locally: ${tokenOverflow.status} ${tokenOverflowText.slice(0, 200)}`);
    assert(upstream.state.calls.length === callsBeforeTokenOverflow, 'token overflow must not reach upstream');

    const upstreamCallsBeforeOversized = upstream.state.calls.length;
    const oversizedResp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'user', content: `Oversized provider chat body ${'x'.repeat(110000)}` }
        ],
        stream: false,
        metadata: {
          rag: { enabled: false },
          thread_id: 'rag-large-stream-budget-oversized'
        }
      })
    });
    const oversizedText = await oversizedResp.text();
    assert(oversizedResp.status === 413, `oversized provider body status ${oversizedResp.status}: ${oversizedText.slice(0, 300)}`);
    assert(
      upstream.state.calls.length === upstreamCallsBeforeOversized,
      `oversized provider body should not reach upstream, calls=${upstream.state.calls.length}`
    );

    console.log(JSON.stringify({
      ok: true,
      upstreamBytes: upstream.state.calls[0].bytes,
      continuationBytes: upstream.state.continuationCalls.map((call) => call.bytes),
      mode: ragTrace.large_rag_stream_mode,
      estimatedBytes: ragTrace.upstream_prompt_estimated_bytes
    }));
  } finally {
    upstream.state.primaryRelease.resolve();
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
