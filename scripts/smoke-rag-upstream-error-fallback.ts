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

function completion(model, content) {
  return {
    id: `chatcmpl-rag-error-fallback-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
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

function failJson(res, message, state) {
  state.failures.push(message);
  res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message, code: 'rag_error_fallback_mock_failed' } }));
}

function expectedRows(prefix, count) {
  return Array.from({ length: count }, (_, index) => {
    const sequence = index + 1;
    return {
      siteId: `${prefix}-${String(sequence).padStart(2, '0')}`,
      sequence,
      value: 2000 + sequence
    };
  });
}

function parseRows(text, prefix) {
  const rows = [];
  const re = new RegExp(`(${prefix}-\\d{2})[\\s\\S]*?Fallback Sequence:\\s*(\\d+)[\\s\\S]*?Fallback Value:\\s*(\\d+)`, 'g');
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

async function startFallbackUpstream({ prefix, count, model }) {
  const expected = expectedRows(prefix, count);
  const state = {
    calls: [],
    failures: [],
    failedDirectOnce: false,
    groupCalls: 0,
    finalCalls: 0,
    compactRetryCalls: 0
  };
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      state.calls.push(body);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const partialMessage = messages.find((msg) =>
        msg?.role === 'system' && String(msg.content || '').includes('[PARTIAL ANSWERS]')
      );
      if (partialMessage) {
        state.finalCalls += 1;
        const rows = parseAnswerRows(String(partialMessage.content || ''), prefix);
        assertExpectedRows(rows, expected, 'final synthesis');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(model, answerForRows(rows))));
        return;
      }

      const contextMessage = messages.find((msg) =>
        msg?.role === 'system' && String(msg.content || '').includes('[REFERENCE NOTES]')
      );
      const context = String(contextMessage?.content || '');
      if (!context) {
        failJson(res, 'missing RAG context', state);
        return;
      }

      const isGroup = context.includes('This is evidence group');
      const isCompactRetry = context.includes('pack=compacted');
      const rows = parseRows(context, prefix);
      if (!isGroup && !isCompactRetry && !state.failedDirectOnce) {
        state.failedDirectOnce = true;
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: 'Ollama server error: context pressure', code: 'mock_ollama_502' } }));
        return;
      }

      if (isGroup) {
        state.groupCalls += 1;
        assert(rows.length > 0 && rows.length <= 10, `group row count out of range: ${rows.length}`);
        assertKnownRows(rows, expected, 'group synthesis');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(model, JSON.stringify({
          answerMarkdown: answerForRows(rows),
          coveredSources: rows.map((_, index) => `D${index + 1}`),
          done: true
        }))));
        return;
      }

      if (isCompactRetry) {
        state.compactRetryCalls += 1;
        assertExpectedRows(rows, expected, 'compact retry');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(model, answerForRows(rows))));
        return;
      }

      failJson(res, 'unexpected direct retry without fallback context', state);
    } catch (err) {
      failJson(res, err?.message || 'mock_upstream_failed', state);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    state,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`
  };
}

function createDocs(dataRoot, prefix, count) {
  for (const row of expectedRows(prefix, count)) {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/rag-error-fallback/${row.siteId}.md`,
      title: `RAG Error Fallback ${row.siteId}`,
      summary: `RAG upstream error fallback marker for ${row.siteId}.`,
      bodyMarkdown: [
        `# RAG Error Fallback ${row.siteId}`,
        '',
        'rag upstream error fallback marker',
        `- Fallback Site ID: ${row.siteId}`,
        `- Fallback Sequence: ${row.sequence}`,
        `- Fallback Value: ${row.value}`
      ].join('\n'),
      tags: ['rag-error-fallback', row.siteId]
    });
  }
}

function startProvider({ upstream, dataRoot, count, model }) {
  const providerKey = `rag-error-fallback-key-${model}`;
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
          model
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: count,
          contextMaxCharsTotal: 120000,
          contextDocsMaxChars: 100000,
          finalContextChunkCount: count,
          sourceDiversityCap: count,
          reversePacking: false,
          contextCompactionEnabled: false,
          longContextSynthesisMinDocs: 24,
          longContextSynthesisGroupSize: 10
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

async function runCase({ prefix, count, expectedStrategy }) {
  const model = `rag-error-fallback-${prefix.toLowerCase()}-model`;
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), `local-rag-error-fallback-${prefix.toLowerCase()}-`));
  initWiki(dataRoot);
  createDocs(dataRoot, prefix, count);

  const upstream = await startFallbackUpstream({ prefix, count, model });
  const { provider, providerKey, logs } = startProvider({ upstream, dataRoot, count, model });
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
            content: `List all rag upstream error fallback marker rows for ${prefix}.`
          }
        ],
        stream: false,
        metadata: {
          rag: { enabled: true, doc_top_k: count },
          thread_id: `rag-error-fallback-${prefix.toLowerCase()}`
        }
      })
    });
    const payload = await resp.json();
    assert(
      resp.status === 200,
      [
        `provider status ${resp.status}: ${JSON.stringify(payload).slice(0, 256)}`,
        `upstream_failures=${upstream.state.failures.join(' | ')}`,
        `logs=${logs.slice(-12).join(' || ')}`
      ].join(' ')
    );
    assert(!upstream.state.failures.length, `mock upstream failures: ${upstream.state.failures.join(' | ')}`);

    const answer = String(payload?.choices?.[0]?.message?.content || '');
    const expected = expectedRows(prefix, count);
    assertExpectedRows(parseAnswerRows(answer, prefix), expected, 'final answer');

    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(ragTrace.rag_error_fallback_attempted === true, 'RAG error fallback should be attempted');
    assert(ragTrace.rag_error_fallback_success === true, 'RAG error fallback should succeed');
    assert(ragTrace.rag_error_fallback_status === 502, `fallback status mismatch: ${ragTrace.rag_error_fallback_status}`);
    assert(
      ragTrace.rag_error_fallback_strategy === expectedStrategy,
      `fallback strategy mismatch: ${ragTrace.rag_error_fallback_strategy}`
    );

    return {
      calls: upstream.state.calls.length,
      groupCalls: upstream.state.groupCalls,
      finalCalls: upstream.state.finalCalls,
      compactRetryCalls: upstream.state.compactRetryCalls,
      strategy: ragTrace.rag_error_fallback_strategy
    };
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function main() {
  const longContext = await runCase({
    prefix: 'FB',
    count: 12,
    expectedStrategy: 'long_context_synthesis_on_upstream_error'
  });
  assert(longContext.groupCalls === 2, `expected two long-context group calls, got ${longContext.groupCalls}`);
  assert(longContext.finalCalls === 1, `expected one final synthesis call, got ${longContext.finalCalls}`);

  const compact = await runCase({
    prefix: 'CP',
    count: 3,
    expectedStrategy: 'compact_retry_on_upstream_error'
  });
  assert(compact.compactRetryCalls === 1, `expected one compact retry call, got ${compact.compactRetryCalls}`);

  console.log(JSON.stringify({ ok: true, longContext, compact }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
