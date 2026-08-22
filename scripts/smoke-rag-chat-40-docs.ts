/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex } = require('../src/wikiStore');

const DOC_COUNT = 40;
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

function completion(content) {
  return {
    id: `chatcmpl-rag-chat-40-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'rag-chat-40-model',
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
  res.end(JSON.stringify({ error: { message, code: 'rag_chat_40_mock_failed' } }));
}

function parseSiteIds(context) {
  return [...String(context || '').matchAll(/Evidence Site ID:\s*(GQ-\d{2})/g)].map((match) => match[1]);
}

function expectedRows() {
  return Array.from({ length: DOC_COUNT }, (_, index) => {
    const sequence = index + 1;
    return {
      siteId: `GQ-${String(sequence).padStart(2, '0')}`,
      sequence,
      value: 1000 + sequence
    };
  });
}

function parseContextRows(context) {
  const rows = [];
  const text = String(context || '');
  const blocks = text
    .split(/\n(?=\[D\d+\]\s+)/)
    .map((block) => block.trim())
    .filter((block) => /^\[D\d+\]\s+/.test(block));
  const sourceBlocks = blocks.length ? blocks : parseSiteIds(text).map((siteId) => {
    const blockStart = text.indexOf(`Evidence Site ID: ${siteId}`);
    const nextSite = text.indexOf('Evidence Site ID:', blockStart + 1);
    return text.slice(blockStart, nextSite >= 0 ? nextSite : undefined);
  });
  for (const block of sourceBlocks) {
    const siteId = String(
      block.match(/Evidence Site ID:\s*(GQ-\d{2})/)?.[1] ||
      block.match(/\b(GQ-\d{2})\b/)?.[1] ||
      ''
    );
    if (!siteId) continue;
    const sequence = Number(String(block.match(/Evidence Sequence:\s*(\d+)/)?.[1] || ''));
    rows.push({
      siteId,
      sequence,
      value: Number(String(block.match(/Evidence Value:\s*(\d+)/)?.[1] || ''))
    });
  }
  return rows;
}

function contextBlockForSite(context, siteId) {
  const blocks = String(context || '')
    .split(/\n(?=\[D\d+\]\s+)/)
    .map((block) => block.trim())
    .filter((block) => /^\[D\d+\]\s+/.test(block));
  return blocks.find((block) => block.includes(siteId)) || '';
}

function parseAnswerRows(text) {
  const rows = [];
  const re = /(GQ-\d{2}):\s*sequence=(\d+);\s*value=(\d+)/g;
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
  const totalValue = rows.reduce((sum, row) => sum + Number(row.value || 0), 0);
  return [
    `General chat RAG included ${rows.length} evidence documents.`,
    `Total Evidence Value: ${totalValue}.`,
    rows.map((row, index) =>
      `${row.siteId}: sequence=${row.sequence}; value=${row.value} [D${index + 1}]`
    ).join('\n')
  ].join('\n');
}

async function startRagContextCountingUpstream() {
  const state = {
    calls: [],
    failures: [],
    includedRows: [],
    directCalls: 0,
    groupCalls: 0,
    finalCalls: 0
  };
  const expected = expectedRows();
  const expectedBySite = new Map(expected.map((row) => [row.siteId, row]));
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      state.calls.push(body);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const contextMessage = messages.find((msg) =>
        msg?.role === 'system' && String(msg.content || '').includes('[REFERENCE NOTES]')
      );
      const partialMessage = messages.find((msg) =>
        msg?.role === 'system' && String(msg.content || '').includes('[PARTIAL ANSWERS]')
      );
      if (partialMessage) {
        state.finalCalls += 1;
        const rows = parseAnswerRows(String(partialMessage.content || ''));
        const siteIds = rows.map((row) => row.siteId);
        const expectedSiteIds = expected.map((row) => row.siteId);
        const missing = expectedSiteIds.filter((siteId) => !siteIds.includes(siteId));
        const unexpected = siteIds.filter((siteId) => !expectedBySite.has(siteId));
        const mismatched = rows.filter((row) => {
          const expectedRow = expectedBySite.get(row.siteId);
          return !expectedRow || row.sequence !== expectedRow.sequence || row.value !== expectedRow.value;
        });
        if (rows.length !== DOC_COUNT || missing.length || unexpected.length || mismatched.length) {
          failJson(
            res,
            [
              `expected_40_partial_rows got=${rows.length}`,
              `missing=${missing.join(',')}`,
              `unexpected=${unexpected.join(',')}`,
              `mismatched=${JSON.stringify(mismatched.slice(0, 5))}`
            ].join(' '),
            state
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(answerForRows(rows))));
        return;
      }
      const context = String(contextMessage?.content || '');
      if (!context) {
        failJson(res, 'missing_rag_context_message', state);
        return;
      }
      const rows = parseContextRows(context);
      state.includedRows.push(...rows);
      const siteIds = rows.map((row) => row.siteId);
      const missing = siteIds.filter((siteId) => !expectedBySite.has(siteId));
      const unexpected = siteIds.filter((siteId) => !expectedBySite.has(siteId));
      const mismatched = rows.filter((row) => {
        const expectedRow = expectedBySite.get(row.siteId);
        return !expectedRow || row.sequence !== expectedRow.sequence || row.value !== expectedRow.value;
      });
      if (rows.length === DOC_COUNT && !missing.length && !unexpected.length && !mismatched.length) {
        state.directCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completion(answerForRows(rows))));
        return;
      }
      state.groupCalls += 1;
      if (!rows.length || rows.length > 10 || missing.length || unexpected.length || mismatched.length) {
        const mismatchBlocks = mismatched.slice(0, 3).map((row) => ({
          siteId: row.siteId,
          block: contextBlockForSite(context, row.siteId).slice(0, 700)
        }));
        failJson(
          res,
          [
            `expected_context_group got=${rows.length}`,
            `ids=${siteIds.join(',')}`,
            `missing=${missing.join(',')}`,
            `unexpected=${unexpected.join(',')}`,
            `mismatched=${JSON.stringify(mismatched.slice(0, 5))}`,
            `mismatch_blocks=${JSON.stringify(mismatchBlocks)}`
          ].join(' '),
          state
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion(answerForRows(rows))));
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

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'rag-chat-40-provider-key';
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
          model: 'rag-chat-40-model'
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: DOC_COUNT,
          contextMaxCharsTotal: 120000,
          contextDocsMaxChars: 100000,
          upstreamMaxBytes: 100000,
          finalContextChunkCount: DOC_COUNT,
          reversePacking: false,
          contextCompactionEnabled: false,
          longContextSynthesisEnabled: false
        },
        wiki: WIKI_CONFIG
      }
    })
  });
  return { provider, providerKey };
}

function decodeRagTrace(headerValue) {
  assert(headerValue, 'RAG trace header should be present');
  return JSON.parse(Buffer.from(String(headerValue), 'base64').toString('utf8'));
}

function createDocs(dataRoot, config) {
  for (let index = 1; index <= DOC_COUNT; index += 1) {
    const siteId = `GQ-${String(index).padStart(2, '0')}`;
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/general-query-40/${siteId}.md`,
      title: `General Query Evidence ${siteId}`,
      summary: `General query 40 document evidence coverage marker for ${siteId}.`,
      bodyMarkdown: [
        `# General Query Evidence ${siteId}`,
        '',
        'general-query-40 evidence coverage marker',
        `- Evidence Site ID: ${siteId}`,
        `- Evidence Sequence: ${index}`,
        `- Evidence Value: ${1000 + index}`,
        '',
        'This short wiki page must be included as one evidence document in normal chat RAG.'
      ].join('\n'),
      tags: ['general-query-40', 'rag-chat']
    }, config);
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-chat-40-'));
  const storeConfig = { wiki: WIKI_CONFIG };
  initWiki(dataRoot, storeConfig);
  createDocs(dataRoot, storeConfig);
  const projection = await rebuildWikiSearchIndex(dataRoot, { reason: 'smoke_rag_chat_40' }, storeConfig);
  assert(projection.ok, `LanceDB search projection failed: ${JSON.stringify(projection.warnings || [])}`);

  const upstream = await startRagContextCountingUpstream();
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
        model: 'rag-chat-40-model',
        messages: [
          {
            role: 'user',
            content: 'For the general-query-40 evidence coverage marker, list every Evidence Site ID included in the normal chat RAG evidence context.'
          }
        ],
        stream: false,
        metadata: {
          rag: { enabled: true, doc_top_k: DOC_COUNT },
          thread_id: 'rag-chat-40-smoke'
        }
      })
    });
    const payload = await resp.json();
    const traceHeader = resp.headers.get('x-rag-trace');
    const failureTrace = traceHeader ? decodeRagTrace(traceHeader) : null;
    assert(upstream.state.failures.length === 0, `mock upstream failures: ${upstream.state.failures.join(' | ')}`);
    assert(resp.status === 200, `provider status ${resp.status}: ${JSON.stringify(payload).slice(0, 400)} trace=${JSON.stringify(failureTrace || {}).slice(0, 800)}`);
    assert(upstream.state.calls.length === 1, `expected one direct upstream call for 128K context window, got ${upstream.state.calls.length}`);
    assert(upstream.state.directCalls === 1, `expected one direct RAG call, got ${upstream.state.directCalls}`);
    assert(upstream.state.groupCalls === 0, `expected no group calls when context fits, got ${upstream.state.groupCalls}`);
    assert(upstream.state.finalCalls === 0, `expected no final synthesis call when context fits, got ${upstream.state.finalCalls}`);
    assert(upstream.state.includedRows.length === DOC_COUNT, `LLM context row count mismatch: ${upstream.state.includedRows.length}`);

    const answer = String(payload?.choices?.[0]?.message?.content || '');
    const expected = expectedRows();
    const totalValue = expected.reduce((sum, row) => sum + row.value, 0);
    assert(answer.includes(`Total Evidence Value: ${totalValue}`), 'answer total evidence value mismatch');
    for (const row of expected) {
      const expectedLine = `${row.siteId}: sequence=${row.sequence}; value=${row.value}`;
      assert(answer.includes(expectedLine), `answer content mismatch for ${row.siteId}`);
    }
    assert(!answer.includes('GQ-41'), 'answer should not invent a non-existent 41st document');

    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(ragTrace.requested_top_k === DOC_COUNT, `requested_top_k mismatch: ${ragTrace.requested_top_k}`);
    assert(ragTrace.retrieved_count === DOC_COUNT, `retrieved_count mismatch: ${ragTrace.retrieved_count}`);
    assert(ragTrace.included_count === DOC_COUNT, `included_count mismatch: ${ragTrace.included_count}`);
    assert(ragTrace.adaptive_context_window === true, 'RAG trace should use adaptive context-window budgeting');
    assert(ragTrace.context_window_fit === true, 'RAG trace should show the prompt fits the model context window');
    assert(
      Array.isArray(ragTrace.included_hits) && ragTrace.included_hits.length > 0,
      'included_hits should expose compact trace rows'
    );

    console.log(JSON.stringify({
      ok: true,
      docs: DOC_COUNT,
      requestedTopK: ragTrace.requested_top_k,
      retrieved: ragTrace.retrieved_count,
      included: ragTrace.included_count,
      includedTraceRows: ragTrace.included_hits.length,
      upstreamCalls: upstream.state.calls.length,
      directCalls: upstream.state.directCalls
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
