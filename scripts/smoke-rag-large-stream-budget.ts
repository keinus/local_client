/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const HARD_BUDGET_BYTES = 100000;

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

async function startBudgetCheckingUpstream(model) {
  const state = {
    calls: [],
    failures: [],
    continuationCalls: []
  };
  const server = http.createServer(async (req, res) => {
    try {
      const { raw, body }: any = await readJsonWithRaw(req);
      const bytes = Buffer.byteLength(raw, 'utf8');
      state.calls.push({ body, bytes });
      if (body.stream === true) {
        state.failures.push('large RAG stream should be replayed locally after non-stream upstream call');
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
        return;
      }
      if (bytes > HARD_BUDGET_BYTES) {
        state.failures.push(`upstream body over budget: ${bytes}`);
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
        return;
      }
      const messageText = Array.isArray(body.messages)
        ? body.messages.map((message) => String(message?.content || '')).join('\n')
        : '';
      if (messageText.includes('Large Stream Continuation Budget LS-02')) {
        state.continuationCalls.push({ body, bytes });
        const callIndex = state.continuationCalls.length;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        if (callIndex === 1) {
          res.end(JSON.stringify(completion(model, `continuation budget part 1 ${'a'.repeat(20000)}`, 'length')));
          return;
        }
        res.end(JSON.stringify(completion(model, 'continuation budget part 2', 'stop')));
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
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion(model, 'large RAG stream answer from budgeted context')));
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
          upstreamPromptMaxBytes: HARD_BUDGET_BYTES,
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
              'budgeted context body'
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
    const text = await resp.text();
    assert(
      resp.status === 200,
      `provider status ${resp.status}: ${text.slice(0, 300)} logs=${logs.slice(-10).join(' || ')}`
    );
    assert(!upstream.state.failures.length, `mock upstream failures: ${upstream.state.failures.join(' | ')}`);
    assert(upstream.state.calls.length === 1, `expected one upstream call, got ${upstream.state.calls.length}`);
    assert(upstream.state.calls[0].body.stream === false, 'upstream call should use non-stream mode for large RAG replay');
    assert(upstream.state.calls[0].bytes <= HARD_BUDGET_BYTES, `upstream body exceeded budget: ${upstream.state.calls[0].bytes}`);
    assert(text.includes('data: [DONE]'), 'provider should return SSE DONE marker');
    assert(extractStreamText(text).includes('large RAG stream answer'), 'provider should replay upstream answer as SSE text');

    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(
      ragTrace.upstream_prompt_budget_applied === true,
      `trace should report upstream prompt budget application: trace=${JSON.stringify(ragTrace).slice(0, 800)} logs=${logs.slice(-12).join(' || ')}`
    );
    assert(ragTrace.large_rag_stream_mode === 'nonstream_sse_replay', `large stream mode mismatch: ${ragTrace.large_rag_stream_mode}`);
    assert(
      Number(ragTrace.upstream_prompt_estimated_bytes || 0) <= HARD_BUDGET_BYTES,
      `trace estimated bytes over budget: ${ragTrace.upstream_prompt_estimated_bytes}`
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
      upstream.state.continuationCalls.every((call) => call.bytes <= HARD_BUDGET_BYTES),
      `continuation upstream body exceeded budget: ${upstream.state.continuationCalls.map((call) => call.bytes).join(', ')}`
    );
    assert(
      String(upstream.state.continuationCalls[1].body.messages?.at(-1)?.content || '').includes('Continue exactly'),
      'second continuation request should keep the continuation prompt'
    );
    assert(extractStreamText(continuationText).includes('continuation budget part 2'), 'provider should replay continuation answer as SSE text');
    assert(upstream.state.calls.length === callsBeforeContinuation + 2, `expected two new upstream calls, got ${upstream.state.calls.length - callsBeforeContinuation}`);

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
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
