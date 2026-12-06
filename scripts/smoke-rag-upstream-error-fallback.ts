/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { createHistoryStore } = require('../src/historyStore');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex, searchWikiDocs } = require('../src/wikiStore');

const WIKI_CONFIG = {
  searchSyncMode: 'manual',
  semanticSearchEnabled: false,
  annEnabled: false,
  embeddingProvider: 'disabled'
};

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

async function startFallbackUpstream({ prefix, count, model, failStatus = 413, failMessage = '' }) {
  const expected = expectedRows(prefix, count);
  const state = {
    calls: [],
    failures: [],
    failedDirectOnce: false,
    groupCalls: 0,
    finalCalls: 0,
    compactRetryCalls: 0,
    compactionLlmCalls: 0
  };
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      state.calls.push(body);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const compactionPrompt = messages.find((msg) =>
        msg?.role === 'system' && String(msg.content || '').includes('compress source body text for retrieval-augmented generation')
      );
      if (compactionPrompt) {
        state.compactionLlmCalls += 1;
        const promptText = messages.map((msg) => String(msg?.content || '')).join('\n');
        const rows = parseRows(promptText, prefix);
        const row = rows[0];
        if (!row) {
          failJson(res, 'missing source row in compaction prompt', state);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(model, JSON.stringify({
          compact_body: [
            `# ${row.siteId}`,
            `- Fallback Sequence: ${row.sequence}`,
            `- Fallback Value: ${row.value}`
          ].join('\n'),
          preserved_facts: [],
          source_excerpts: []
        }))));
        return;
      }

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
      if (!state.failedDirectOnce && isCompactRetry) {
        failJson(res, 'pre-request RAG compaction should not run before an upstream 413', state);
        return;
      }
      if (!isGroup && !isCompactRetry && !state.failedDirectOnce) {
        state.failedDirectOnce = true;
        res.writeHead(failStatus, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          error: {
            message: failMessage || `mock upstream failure ${failStatus}`,
            code: failStatus === 413 ? 'context_length_exceeded' : `mock_${failStatus}`
          }
        }));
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
        assertExpectedRows(rows, expected, `compact retry rows=${JSON.stringify(rows)}`);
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
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function createDocs(dataRoot, prefix, count, bodyRepeats = 0, config = {}) {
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
        `- Fallback Value: ${row.value}`,
        ...Array.from({ length: bodyRepeats }, (_, index) =>
          `- Fallback Padding ${index}: ${row.siteId} keeps enough text to exceed tight pre-request budgets.`
        )
      ].join('\n'),
      tags: ['rag-error-fallback', row.siteId]
    }, config);
  }
}

function startProvider({
  upstream,
  dataRoot,
  count,
  model,
  contextMaxCharsTotal = 120000,
  contextDocsMaxChars = 100000,
  contextCompactionEnabled = true,
  modelContextWindow = 128000,
  modelMaxOutputTokens = 8192
}) {
  const providerKey = `rag-error-fallback-key-${model}`;
  const logs = [];
  const provider = startChatTestServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    historyStore: createHistoryStore(dataRoot),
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
            contextWindow: modelContextWindow,
            maxOutputTokens: modelMaxOutputTokens
          }
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: count,
          contextMaxCharsTotal,
          contextDocsMaxChars,
          finalContextChunkCount: count,
          reversePacking: true,
          contextCompactionEnabled,
          longContextSynthesisMinDocs: 24,
          longContextSynthesisGroupSize: 10
        },
        wiki: WIKI_CONFIG
      }
    })
  });
  return { provider, providerKey, logs };
}

function decodeRagTrace(headerValue) {
  assert(headerValue, 'RAG trace header should be present');
  return JSON.parse(Buffer.from(String(headerValue), 'base64').toString('utf8'));
}

async function runCase({
  prefix,
  count,
  failStatus,
  failMessage,
  expectedStatus,
  expectedFallbackAttempted,
  expectedStrategy = '',
  expectedAvailableTokens = 0,
  contextMaxCharsTotal = 120000,
  contextDocsMaxChars = 100000,
  contextCompactionEnabled = true,
  modelContextWindow = 128000,
  modelMaxOutputTokens = 8192,
  bodyRepeats = 0
}) {
  const model = `rag-error-fallback-${prefix.toLowerCase()}-model`;
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), `local-rag-error-fallback-${prefix.toLowerCase()}-`));
  const storeConfig = { wiki: WIKI_CONFIG };
  initWiki(dataRoot, storeConfig);
  createDocs(dataRoot, prefix, count, bodyRepeats, storeConfig);
  const projection = await rebuildWikiSearchIndex(dataRoot, { reason: `smoke_rag_error_${prefix}` }, storeConfig);
  assert(projection.ok, `LanceDB search projection failed: ${JSON.stringify(projection.warnings || [])}`);
  const projectedHits = await searchWikiDocs(dataRoot, {
    query: `rag upstream error fallback marker ${prefix}`,
    limit: count,
    semantic: false
  }, storeConfig);
  for (const hit of projectedHits) {
    const siteId = String(hit.path || '').match(/\/([A-Z]+-\d+)\.md$/)?.[1] || '';
    assert(siteId && String(hit.retrieval_text || '').includes(`Fallback Site ID: ${siteId}`),
      `LanceDB head/chunk mismatch for ${siteId}: ${String(hit.retrieval_text || '').slice(0, 240)}`);
  }

  const upstream = await startFallbackUpstream({ prefix, count, model, failStatus, failMessage });
  const { provider, providerKey, logs } = startProvider({
    upstream,
    dataRoot,
    count,
    model,
    contextMaxCharsTotal,
    contextDocsMaxChars,
    contextCompactionEnabled,
    modelContextWindow,
    modelMaxOutputTokens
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
      resp.status === expectedStatus,
      [
        `provider status ${resp.status}: ${JSON.stringify(payload).slice(0, 256)}`,
        `upstream_failures=${upstream.state.failures.join(' | ')}`,
        `logs=${logs.slice(-12).join(' || ')}`
      ].join(' ')
    );
    assert(!upstream.state.failures.length, `mock upstream failures: ${upstream.state.failures.join(' | ')}`);

    const ragTraceHeader = resp.headers.get('x-rag-trace');
    const ragTrace = ragTraceHeader ? decodeRagTrace(ragTraceHeader) : {};
    if (expectedFallbackAttempted) {
      const answer = String(payload?.choices?.[0]?.message?.content || '');
      const expected = expectedRows(prefix, count);
      assertExpectedRows(parseAnswerRows(answer, prefix), expected, 'final answer');
      assert(ragTrace.rag_error_fallback_attempted === true, 'RAG error fallback should be attempted');
      assert(ragTrace.rag_error_fallback_success === true, 'RAG error fallback should succeed');
      const history = createHistoryStore(dataRoot).listRecentMessages(`rag-error-fallback-${prefix.toLowerCase()}`);
      const hits = history.find(row => row.role === 'assistant')?.metadata_json?.rag_trace?.included_hits;
      const retryContext = upstream.state.calls.at(-1).messages.find(message =>
        message.role === 'system' && message.content.includes('[REFERENCE NOTES]')).content;
      const blocks = retryContext.split(/(?=^\[D\d+\] source=)/m).slice(1);
      assert(hits?.length === blocks.length, `retry citation count: history=${hits?.length}, prompt=${blocks.length}`);
      hits.forEach((hit, index) => {
        const block = blocks[index];
        assert(block.startsWith(`[${hit.citation_id}] source=${hit.source_uri} `), `retry citation source mismatch for ${hit.citation_id}`);
        const row = expected.find(entry => hit.source_uri.endsWith(`/${entry.siteId}.md`));
        const excerpt = `Matched chunk:\n# ${row.siteId}\n- Fallback Sequence: ${row.sequence}\n- Fallback Value: ${row.value}`;
        assert(hit.packed_excerpt === excerpt && block.slice(block.indexOf('\n') + 1).startsWith(excerpt),
          `retry passage mismatch for ${hit.citation_id}`);
        assert(hit.pack === 'compacted' && hit.wiki_doc_id && hit.wiki_revision > 0,
          `retry Wiki identity missing for ${hit.citation_id}: pack=${hit.pack}, id=${hit.wiki_doc_id}, revision=${hit.wiki_revision}`);
      });
      assert(!JSON.stringify(ragTrace).includes('packed_excerpt'), 'passages must stay out of the HTTP header');
      assert(!logs.some(line => line.includes('Fallback Sequence:')), 'logs must not contain source passages');
      assert(
        ragTrace.rag_error_fallback_status === failStatus,
        `fallback status mismatch: ${ragTrace.rag_error_fallback_status}`
      );
      assert(
        ragTrace.rag_error_fallback_strategy === expectedStrategy,
        `fallback strategy mismatch: ${ragTrace.rag_error_fallback_strategy}`
      );
      if (expectedAvailableTokens > 0) {
        assert(
          ragTrace.compaction_available_context_tokens === expectedAvailableTokens,
          `fallback should parse available context tokens: ${ragTrace.compaction_available_context_tokens}`
        );
        assert(
          Number(ragTrace.compaction_estimated_input_tokens || 0) > 0,
          'fallback should report estimated retry input tokens'
        );
        assert(
          Number(ragTrace.compaction_estimated_input_tokens || 0) < expectedAvailableTokens,
          `fallback retry should fit below available context tokens: ${ragTrace.compaction_estimated_input_tokens} >= ${expectedAvailableTokens}`
        );
      }
    } else {
      assert(
        ragTrace.rag_error_fallback_attempted !== true,
        'RAG error fallback should not run without HTTP 413 context-capacity failure'
      );
      assert(upstream.state.calls.length === 1, `upstream should not receive a fallback retry, got ${upstream.state.calls.length}`);
    }

    return {
      status: resp.status,
      calls: upstream.state.calls.length,
      groupCalls: upstream.state.groupCalls,
      finalCalls: upstream.state.finalCalls,
      compactRetryCalls: upstream.state.compactRetryCalls,
      compactionLlmCalls: upstream.state.compactionLlmCalls,
      strategy: ragTrace.rag_error_fallback_strategy
    };
  } finally {
    provider.close();
    upstream.server.close();
    await Promise.all([once(provider, 'close'), once(upstream.server, 'close')]);
  }
}

async function main() {
  const noFallbackOn502 = await runCase({
    prefix: 'NF',
    count: 3,
    failStatus: 502,
    failMessage: 'Ollama server error: context pressure',
    expectedStatus: 502,
    expectedFallbackAttempted: false
  });
  assert(noFallbackOn502.compactRetryCalls === 0, `502 should not compact retry, got ${noFallbackOn502.compactRetryCalls}`);

  const disabledOn400 = await runCase({
    prefix: 'DC',
    count: 3,
    failStatus: 400,
    failMessage: 'request (61018 tokens) exceeds the available context size (8192 tokens), try increasing it',
    expectedStatus: 400,
    expectedFallbackAttempted: false,
    contextCompactionEnabled: false
  });
  assert(disabledOn400.compactRetryCalls === 0, `disabled compaction should not compact retry, got ${disabledOn400.compactRetryCalls}`);
  assert(disabledOn400.compactionLlmCalls === 0, `disabled compaction should not call LLM compaction, got ${disabledOn400.compactionLlmCalls}`);

  const compactOn400 = await runCase({
    prefix: 'NC',
    count: 3,
    failStatus: 400,
    failMessage: 'request (61018 tokens) exceeds the available context size (8192 tokens), try increasing it',
    expectedStatus: 200,
    expectedFallbackAttempted: true,
    expectedStrategy: 'compact_retry_on_upstream_error',
    expectedAvailableTokens: 8192
  });
  assert(compactOn400.compactRetryCalls === 1, `expected one compact retry on 400, got ${compactOn400.compactRetryCalls}`);
  assert(compactOn400.compactionLlmCalls === 3, `expected LLM compaction for all top-k docs on 400, got ${compactOn400.compactionLlmCalls}`);

  const compactOn413 = await runCase({
    prefix: 'CP',
    count: 1,
    failStatus: 413,
    failMessage: 'request (61018 tokens) exceeds the available context size (8192 tokens), try increasing it',
    expectedStatus: 200,
    expectedFallbackAttempted: true,
    expectedStrategy: 'compact_retry_on_upstream_error',
    expectedAvailableTokens: 8192,
    contextMaxCharsTotal: 4000,
    contextDocsMaxChars: 3000,
    contextCompactionEnabled: true,
    modelContextWindow: 4096,
    modelMaxOutputTokens: 1024,
    bodyRepeats: 80
  });
  assert(compactOn413.compactRetryCalls === 1, `expected one compact retry call, got ${compactOn413.compactRetryCalls}`);
  assert(compactOn413.compactionLlmCalls === 1, `expected LLM compaction for the top-k doc on 413, got ${compactOn413.compactionLlmCalls}`);

  console.log(JSON.stringify({ ok: true, noFallbackOn502, disabledOn400, compactOn400, compactOn413 }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
