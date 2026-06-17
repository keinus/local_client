/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc } = require('../src/wikiStore');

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

function completion(model, content, reasoning = '') {
  return {
    id: `chatcmpl-rag-long-context-stream-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content,
          ...(reasoning ? { reasoning_content: reasoning } : {})
        },
        finish_reason: 'stop'
      }
    ],
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0
    }
  };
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
    finalRows: []
  };
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      state.calls.push(body);
      if (body.stream === true) {
        state.failures.push('long-context synthesis upstream calls should stay non-stream');
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
        return;
      }

      const messages = Array.isArray(body.messages) ? body.messages : [];
      const promptText = messages.map((msg) => String(msg?.content || '')).join('\n');
      if (promptText.includes('[PARTIAL ANSWERS]')) {
        state.finalCalls += 1;
        const rows = parseAnswerRows(promptText, prefix);
        assertExpectedRows(rows, state.groupRows, 'final synthesis');
        state.finalRows = rows;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(
          model,
          ['long context stream final answer', answerForRows(rows)].join('\n'),
          'long context stream reasoning replay'
        )));
        return;
      }

      if (promptText.includes('This is evidence group')) {
        state.groupCalls += 1;
        const rows = parseRows(promptText, prefix);
        assert(rows.length > 0 && rows.length <= 2, `group row count out of range: ${rows.length}`);
        assertKnownRows(rows, expected, 'group synthesis');
        state.groupRows.push(...rows);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(model, JSON.stringify({
          answerMarkdown: answerForRows(rows),
          coveredSources: rows.map((_, index) => `D${index + 1}`),
          done: true
        }))));
        return;
      }

      state.directCalls += 1;
      state.failures.push('direct upstream call should not be used for stream long-context RAG');
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: state.failures[state.failures.length - 1] } }));
    } catch (err) {
      state.failures.push(err?.message || 'mock_upstream_failed');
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

function createDocs(dataRoot, prefix, count) {
  for (const row of expectedRows(prefix, count)) {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/rag-long-context-stream/${row.siteId}.md`,
      title: `RAG Long Context Stream ${row.siteId}`,
      summary: `${row.siteId} LCSTREAM.`,
      bodyMarkdown: [
        'long context stream marker LCSTREAM',
        `Stream Site ID: ${row.siteId}`,
        `Stream Sequence: ${row.sequence}`,
        `Stream Value: ${row.value}`
      ].join('\n'),
      tags: ['LCSTREAM', row.siteId]
    });
  }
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
          upstreamTimeoutMs: 5000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model,
          modelMeta: {
            id: model,
            contextWindow: 1024,
            maxOutputTokens: 512
          }
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: count,
          contextMaxCharsTotal: 120000,
          contextDocsMaxChars: 100000,
          upstreamPromptMaxBytes: 200000,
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
  initWiki(dataRoot);
  createDocs(dataRoot, prefix, docCount);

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
    const text = await resp.text();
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
    assert(text.trim().startsWith('data:'), `stream response should start with SSE data, got ${text.slice(0, 40)}`);
    assert(!text.trim().startsWith('{'), 'stream response should not be a JSON completion payload');

    const streamParts = extractStreamParts(text);
    assert(streamParts.content.includes('long context stream final answer'), 'provider should replay final synthesized answer as SSE content');
    assert(streamParts.reasoning.includes('long context stream reasoning replay'), 'provider should replay synthesized reasoning as SSE reasoning');
    assert(upstream.state.finalRows.length >= 2, `expected at least two synthesized rows, got ${upstream.state.finalRows.length}`);
    assertExpectedRows(parseAnswerRows(streamParts.content, prefix), upstream.state.finalRows, 'SSE final answer');
    assert(upstream.state.directCalls === 0, `direct upstream calls should not occur, got ${upstream.state.directCalls}`);
    assert(upstream.state.groupCalls === 1, `expected one group synthesis call, got ${upstream.state.groupCalls}`);
    assert(upstream.state.finalCalls === 1, `expected one final synthesis call, got ${upstream.state.finalCalls}`);
    assert(
      upstream.state.calls.every((call) => call.stream === false),
      'all internal long-context upstream calls should be non-stream'
    );

    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(ragTrace.context_window_fit === false, `trace should show context overflow: ${JSON.stringify(ragTrace).slice(0, 800)}`);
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
