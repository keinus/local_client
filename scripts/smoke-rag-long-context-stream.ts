/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const ragPreparation = require('../src/ragPreparationService');
let startProviderServer;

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

function expectedRows(prefix, count) {
  return Array.from({ length: count }, (_, index) => {
    const sequence = index + 1;
    return {
      siteId: `${prefix}-${String(sequence).padStart(2, '0')}`,
      sequence,
      value: 7000 + sequence
    };
  });
}

function parseRows(text, prefix) {
  const rows = [];
  const re = new RegExp(`(${prefix}-\\d{2})[\\s\\S]*?Stream Sequence:\\s*(\\d+)[\\s\\S]*?Stream Value:\\s*(\\d+)`, 'g');
  for (const match of String(text || '').matchAll(re)) {
    rows.push({
      siteId: match[1],
      sequence: Number(match[2]),
      value: Number(match[3])
    });
  }
  return rows;
}

function parseAnswerRows(text, prefix) {
  const rows = [];
  const re = new RegExp(`(${prefix}-\\d{2}):\\s*sequence=(\\d+);\\s*value=(\\d+)`, 'g');
  for (const match of String(text || '').matchAll(re)) {
    rows.push({
      siteId: match[1],
      sequence: Number(match[2]),
      value: Number(match[3])
    });
  }
  return rows;
}

function answerForRows(rows) {
  return rows.map((row, index) =>
    `${row.siteId}: sequence=${row.sequence}; value=${row.value} [D${index + 1}]`
  ).join('\n');
}

function assertExpectedRows(rows, expected, label) {
  const byId = new Map(expected.map((row) => [row.siteId, row]));
  const missing = expected.map((row) => row.siteId).filter((siteId) => !rows.some((row) => row.siteId === siteId));
  const unexpected = rows.filter((row) => !byId.has(row.siteId));
  const mismatched = rows.filter((row) => {
    const expectedRow: any = byId.get(row.siteId);
    return !expectedRow || row.sequence !== expectedRow.sequence || row.value !== expectedRow.value;
  });
  assert(!missing.length, `${label} missing rows: ${missing.join(',')}`);
  assert(!unexpected.length, `${label} unexpected rows: ${unexpected.map((row) => row.siteId).join(',')}`);
  assert(!mismatched.length, `${label} mismatched rows: ${JSON.stringify(mismatched.slice(0, 5))}`);
}

function assertKnownRows(rows, expected, label) {
  const byId = new Map(expected.map((row) => [row.siteId, row]));
  const unexpected = rows.filter((row) => !byId.has(row.siteId));
  const mismatched = rows.filter((row) => {
    const expectedRow: any = byId.get(row.siteId);
    return !expectedRow || row.sequence !== expectedRow.sequence || row.value !== expectedRow.value;
  });
  assert(!unexpected.length, `${label} unexpected rows: ${unexpected.map((row) => row.siteId).join(',')}`);
  assert(!mismatched.length, `${label} mismatched rows: ${JSON.stringify(mismatched.slice(0, 5))}`);
}

async function startLongContextUpstream({ prefix, count, model }) {
  const expected = expectedRows(prefix, count);
  const state = {
    calls: [],
    failures: [],
    groupCalls: 0,
    finalCalls: 0,
    directCalls: 0,
    groupRows: [],
    finalRows: [],
    finalDone: false,
    releaseFinal: null
  };
  const writeChunk = (res, delta, finishReason = null) => res.write(`data: ${JSON.stringify({
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`);
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      state.calls.push(body);
      assert(Number(body.max_tokens ?? body.max_completion_tokens) <= 512, 'internal synthesis request must honor model output limit');
      if (body.stream !== true) {
        state.failures.push('long-context synthesis upstream calls must stream');
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
        return;
      }

      const messages = Array.isArray(body.messages) ? body.messages : [];
      const promptText = messages.map((msg) => String(msg?.content || '')).join('\n');
      if (promptText.includes('[PARTIAL ANSWERS]')) {
        state.finalCalls += 1;
        if (state.finalCalls === 1) {
          // Live streaming must retain synthesis's existing empty-answer retry.
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          writeChunk(res, {}, 'stop');
          res.end('data: [DONE]\n\n');
          return;
        }
        const rows = parseAnswerRows(promptText, prefix);
        assertExpectedRows(rows, state.groupRows, 'final synthesis');
        state.finalRows = rows;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const receivedFirstToken = new Promise<void>((resolve) => { state.releaseFinal = resolve; });
        writeChunk(res, { reasoning_content: 'long context stream reasoning' });
        writeChunk(res, { content: 'long context stream final answer\n' });
        let deadline;
        try {
          await Promise.race([
            receivedFirstToken,
            new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('final tokens were buffered')), 2000); })
          ]);
        } finally {
          clearTimeout(deadline);
        }
        writeChunk(res, { content: answerForRows(rows) });
        writeChunk(res, {}, 'stop');
        state.finalDone = true;
        res.end('data: [DONE]\n\n');
        return;
      }

      if (promptText.includes('This is evidence group')) {
        state.groupCalls += 1;
        const rows = parseRows(promptText, prefix);
        assert(rows.length > 0 && rows.length <= 2, `group row count out of range: ${rows.length}`);
        assertKnownRows(rows, expected, 'group synthesis');
        state.groupRows.push(...rows);
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const groupText = JSON.stringify({
          answerMarkdown: answerForRows(rows),
          coveredSources: rows.map((_, index) => `D${index + 1}`),
          done: true
        });
        writeChunk(res, { reasoning_content: 'group analysis' });
        // The full synthesis exceeds the provider idle timeout, while each
        // individual network gap stays below it.
        for (let index = 0; index < 3; index += 1) {
          await new Promise((resolve) => setTimeout(resolve, 120));
          const width = Math.ceil(groupText.length / 3);
          writeChunk(res, { content: groupText.slice(index * width, (index + 1) * width) });
        }
        writeChunk(res, {}, 'stop');
        res.end('data: [DONE]\n\n');
        return;
      }

      state.directCalls += 1;
      state.failures.push('direct upstream call should not be used for stream long-context RAG');
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
    } catch (err) {
      state.failures.push(err?.message || 'mock_upstream_failed');
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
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

function preparedDocs(prefix, count) {
  return expectedRows(prefix, count).map((row) => ({
    id: row.siteId,
    score: 0.9,
    source_uri: `wiki/rag-long-context-stream/${row.siteId}.md`,
    path: `wiki/rag-long-context-stream/${row.siteId}.md`,
    title: `RAG Long Context Stream ${row.siteId}`,
    text: [
      'long context stream marker LCSTREAM',
      `Stream Site ID: ${row.siteId}`,
      `Stream Sequence: ${row.sequence}`,
      `Stream Value: ${row.value}`
    ].join('\n')
  }));
}

function startProvider({ upstream, dataRoot, count, model }) {
  const providerKey = 'rag-long-context-stream-key';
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
          upstreamTimeoutMs: 500,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model,
          modelMeta: {
            id: model,
            contextWindow: 16384,
            maxOutputTokens: 512
          }
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: count,
          contextMaxCharsTotal: 120000,
          contextDocsMaxChars: 100000,
          upstreamMaxBytes: 200000,
          finalContextChunkCount: count,
          reversePacking: false,
          contextCompactionEnabled: false,
          longContextSynthesisEnabled: true,
          longContextSynthesisMinDocs: 2,
          longContextSynthesisGroupSize: 2,
          longContextSynthesisGroupMaxTokens: 2048,
          longContextSynthesisFinalMaxTokens: 4096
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

function extractStreamParts(sseText) {
  const out = { content: '', reasoning: '' };
  for (const line of String(sseText || '').split(/\r?\n/)) {
    if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
    const payload = JSON.parse(line.slice(6));
    const delta = payload?.choices?.[0]?.delta || {};
    out.content += String(delta.content || '');
    out.reasoning += String(delta.reasoning_content || delta.reasoning || '');
  }
  return out;
}

async function main() {
  const prefix = 'LCS';
  const docCount = 4;
  const model = 'rag-long-context-stream-model';
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-long-context-stream-'));
  // Supply prepared evidence to exercise synthesis independently of search and
  // adaptive context packing, which otherwise selects the direct-chat path.
  const originalPrepareRag = ragPreparation.prepareRag;
  ragPreparation.prepareRag = async ({ messages }) => ({
    messages,
    docHits: preparedDocs(prefix, docCount),
    ragTrace: { included_count: docCount, adaptive_context_window: false }
  });
  try {
    ({ startProviderServer } = require('../src/providerServer'));
  } finally {
    ragPreparation.prepareRag = originalPrepareRag;
  }

  const upstream = await startLongContextUpstream({ prefix, count: docCount, model });
  const { provider, providerKey, logs } = startProvider({ upstream, dataRoot, count: docCount, model });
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
            role: 'user',
            content: 'List every LCSTREAM long context stream marker row.'
          }
        ],
        stream: true,
        metadata: {
          rag: {
            enabled: true,
            doc_top_k: docCount,
            long_context_synthesis_enabled: true,
            long_context_synthesis_min_docs: 2,
            long_context_synthesis_group_size: 2
          },
          thread_id: 'rag-long-context-stream'
        }
      })
    });
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let progressBeforeFinal = false;
    let finalTokenBeforeDone = false;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.includes(': rag-heartbeat') && upstream.state.finalCalls === 0) progressBeforeFinal = true;
        if (text.includes('long context stream final answer')) {
          finalTokenBeforeDone = finalTokenBeforeDone || !upstream.state.finalDone;
          upstream.state.releaseFinal?.();
        }
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    assert(
      resp.status === 200,
      `provider status ${resp.status}: ${text.slice(0, 300)} failures=${upstream.state.failures.join(' | ')} logs=${logs.slice(-16).join(' || ')}`
    );
    assert(!upstream.state.failures.length, `mock upstream failures: ${upstream.state.failures.join(' | ')}`);
    assert(
      String(resp.headers.get('content-type') || '').includes('text/event-stream'),
      `stream request should receive SSE content-type, got ${resp.headers.get('content-type')}`
    );
    assert(text.includes('data: [DONE]'), 'provider should return SSE DONE marker');
    assert(progressBeforeFinal, 'client must receive progress while evidence groups are still being processed');
    assert(finalTokenBeforeDone, 'final tokens must reach the client before final generation completes');
    assert(text.split('data: [DONE]').length === 2, 'only the final response may emit DONE');
    assert(text.split('"finish_reason":"stop"').length === 2, 'empty retries must not emit a premature finish');
    assert(!text.trim().startsWith('{'), 'stream response should not be a JSON completion payload');

    const streamParts = extractStreamParts(text);
    assert(streamParts.content.includes('long context stream final answer'), 'provider should relay final synthesized answer as SSE content');
    assert(streamParts.reasoning.includes('long context stream reasoning'), 'provider should relay synthesized reasoning as SSE reasoning');
    assert(!streamParts.content.includes('coveredSources'), 'intermediate structured evidence must not leak into the final answer');
    assert(upstream.state.finalRows.length >= 2, `expected at least two synthesized rows, got ${upstream.state.finalRows.length}`);
    assertExpectedRows(parseAnswerRows(streamParts.content, prefix), upstream.state.finalRows, 'SSE final answer');
    assert(upstream.state.directCalls === 0, `direct upstream calls should not occur, got ${upstream.state.directCalls}`);
    assert(upstream.state.groupCalls === 2, `expected two group synthesis calls, got ${upstream.state.groupCalls}`);
    assert(upstream.state.finalCalls === 2, `expected an empty-answer retry then final synthesis, got ${upstream.state.finalCalls}`);
    assert(
      upstream.state.calls.every((call) => call.stream === true),
      'all internal long-context upstream calls should stream'
    );

    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(ragTrace.included_count === docCount, 'all prepared evidence should reach synthesis');
    assert(
      logs.some((line) => line.includes('long_context_synthesis_start')),
      `provider logs should show long-context synthesis start: ${logs.slice(-16).join(' || ')}`
    );

    console.log(JSON.stringify({
      ok: true,
      groupCalls: upstream.state.groupCalls,
      finalCalls: upstream.state.finalCalls,
      contentBytes: Buffer.byteLength(streamParts.content, 'utf8'),
      reasoningBytes: Buffer.byteLength(streamParts.reasoning, 'utf8')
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
