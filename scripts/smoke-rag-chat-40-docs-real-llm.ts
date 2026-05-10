/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc } = require('../src/wikiStore');

const DOC_COUNT = 40;

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function expectedRows() {
  return Array.from({ length: DOC_COUNT }, (_, index) => {
    const sequence = index + 1;
    return {
      site_id: `RL-${String(sequence).padStart(2, '0')}`,
      sequence,
      value: 5000 + sequence
    };
  });
}

function createDocs(dataRoot) {
  for (const row of expectedRows()) {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/real-llm-40/${row.site_id}.md`,
      title: `Real LLM Evidence ${row.site_id}`,
      summary: `real-llm-40 exact evidence marker for ${row.site_id}.`,
      bodyMarkdown: [
        `# Real LLM Evidence ${row.site_id}`,
        '',
        'real-llm-40 exact evidence marker',
        `- Site ID: ${row.site_id}`,
        `- Sequence: ${row.sequence}`,
        `- Value: ${row.value}`,
        '',
        'This page is one required evidence record for the real LLM normal chat RAG verification.'
      ].join('\n'),
      tags: ['real-llm-40', 'rag-chat']
    });
  }
}

function startProvider({ dataRoot, baseUrl, model, apiKey }) {
  const providerKey = 'real-llm-rag-provider-key';
  const provider = startProviderServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: apiKey,
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 120000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl,
          model
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: DOC_COUNT,
          contextMaxCharsTotal: 120000,
          contextDocsMaxChars: 100000,
          finalContextChunkCount: DOC_COUNT,
          sourceDiversityCap: DOC_COUNT,
          reversePacking: false,
          contextCompactionEnabled: false
        },
        wiki: {}
      }
    })
  });
  return { provider, providerKey };
}

function decodeRagTrace(headerValue) {
  assert(headerValue, 'RAG trace header should be present');
  return JSON.parse(Buffer.from(String(headerValue), 'base64').toString('utf8'));
}

function extractJsonObject(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // Continue to brace extraction.
      }
    }
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function normalizeRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      site_id: String(row?.site_id || row?.siteId || row?.id || '').trim(),
      sequence: Number(row?.sequence),
      value: Number(row?.value)
    }))
    .filter((row) => row.site_id);
}

function parseTextRows(answerText) {
  const text = String(answerText || '');
  const rows = [];
  const compact = text.match(/ROWS\s*=\s*([^\n\r]+)/i)?.[1] || '';
  if (compact) {
    for (const part of compact.split('|')) {
      const match = part.trim().match(/(RL-\d{2})\s*[/,:]\s*(\d+)\s*[/,:]\s*(\d+)/i);
      if (match) {
        rows.push({
          site_id: match[1],
          sequence: Number(match[2]),
          value: Number(match[3])
        });
      }
    }
  }
  if (rows.length) return rows;

  const rowRe = /["']?site_id["']?\s*[:=]\s*["']?(RL-\d{2})["']?[\s\S]{0,80}?["']?sequence["']?\s*[:=]\s*(\d+)[\s\S]{0,80}?["']?value["']?\s*[:=]\s*(\d+)/gi;
  for (const match of text.matchAll(rowRe)) {
    rows.push({
      site_id: match[1],
      sequence: Number(match[2]),
      value: Number(match[3])
    });
  }
  return rows;
}

function parseTextTotal(answerText) {
  const text = String(answerText || '');
  const match = text.match(/(?:TOTAL_VALUE|total_value|totalValue|total)\s*["']?\s*[:=]\s*(\d+)/i);
  return match ? Number(match[1]) : NaN;
}

function validateAnswer(answerText) {
  const expected = expectedRows();
  const expectedById = new Map(expected.map((row) => [row.site_id, row]));
  const expectedTotal = expected.reduce((sum, row) => sum + row.value, 0);
  const parsed = extractJsonObject(answerText);
  const total = parsed && typeof parsed === 'object'
    ? Number(parsed.total_value ?? parsed.totalValue ?? parsed.total)
    : parseTextTotal(answerText);
  assert(
    total === expectedTotal,
    `total_value mismatch: expected ${expectedTotal}, got ${total}; answer=${String(answerText || '').slice(0, 700)}`
  );

  const rows = parsed && typeof parsed === 'object'
    ? normalizeRows(parsed.rows || parsed.documents || parsed.items)
    : parseTextRows(answerText);
  assert(rows.length === DOC_COUNT, `answer row count mismatch: expected ${DOC_COUNT}, got ${rows.length}`);

  const seen = new Set();
  const mismatches = [];
  for (const row of rows) {
    const expectedRow = expectedById.get(row.site_id);
    if (!expectedRow) {
      mismatches.push({ site_id: row.site_id, reason: 'unexpected' });
      continue;
    }
    seen.add(row.site_id);
    if (row.sequence !== expectedRow.sequence || row.value !== expectedRow.value) {
      mismatches.push({ site_id: row.site_id, expected: expectedRow, got: row });
    }
  }
  const missing = expected.filter((row) => !seen.has(row.site_id)).map((row) => row.site_id);
  assert(missing.length === 0, `answer missing rows: ${missing.join(',')}`);
  assert(mismatches.length === 0, `answer row mismatches: ${JSON.stringify(mismatches.slice(0, 8))}`);
  return { total: expectedTotal, rows: rows.length };
}

async function main() {
  const baseUrl = String(process.env.REAL_LLM_BASE_URL || '').trim();
  const model = String(process.env.REAL_LLM_MODEL || '').trim();
  const apiKey = String(process.env.REAL_LLM_API_KEY || '').trim();
  assert(baseUrl, 'REAL_LLM_BASE_URL is required');
  assert(model, 'REAL_LLM_MODEL is required');
  assert(apiKey, 'REAL_LLM_API_KEY is required');

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-real-llm-40-'));
  initWiki(dataRoot);
  createDocs(dataRoot);

  const { provider, providerKey } = startProvider({ dataRoot, baseUrl, model, apiKey });
  await once(provider, 'listening');
  const localBaseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const question = [
      'Use the normal chat RAG evidence context for the marker "real-llm-40 exact evidence marker".',
      'Return ONLY two plain-text lines, with no Markdown and no prose.',
      'Line 1 format: TOTAL_VALUE=<sum of all Value fields>',
      'Line 2 format: ROWS=RL-01/1/5001|RL-02/2/5002|...|RL-40/40/5040',
      'Use the actual Site ID, Sequence, and Value fields from every evidence record RL-01 through RL-40.',
      'Do not omit any record and do not invent any record.'
    ].join('\n');

    const resp = await fetch(`${localBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: question }],
        stream: false,
        temperature: 0,
        max_tokens: 8192,
        metadata: {
          rag: { enabled: true, doc_top_k: DOC_COUNT },
          thread_id: 'real-llm-rag-chat-40'
        }
      })
    });
    const payload = await resp.json();
    assert(resp.status === 200, `provider status ${resp.status}: ${JSON.stringify(payload).slice(0, 800)}`);
    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(ragTrace.requested_top_k === DOC_COUNT, `requested_top_k mismatch: ${ragTrace.requested_top_k}`);
    assert(ragTrace.retrieved_count === DOC_COUNT, `retrieved_count mismatch: ${ragTrace.retrieved_count}`);
    assert(ragTrace.included_count === DOC_COUNT, `included_count mismatch: ${ragTrace.included_count}`);

    const answer = String(payload?.choices?.[0]?.message?.content || '');
    const answerStats = validateAnswer(answer);

    console.log(JSON.stringify({
      ok: true,
      backend: baseUrl.replace(/\/\/.*@/, '//<redacted>@'),
      model,
      docs: DOC_COUNT,
      requestedTopK: ragTrace.requested_top_k,
      retrieved: ragTrace.retrieved_count,
      included: ragTrace.included_count,
      answerRows: answerStats.rows,
      totalValue: answerStats.total
    }));
  } finally {
    provider.close();
    await once(provider, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
