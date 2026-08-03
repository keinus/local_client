/* eslint-disable no-console */
const fs = require('node:fs');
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
      siteId: `RL-${String(sequence).padStart(2, '0')}`,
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
      path: `wiki/real-llm-natural-40/${row.siteId}.md`,
      title: `Natural Query Evidence ${row.siteId}`,
      summary: `natural-real-llm-40 exact evidence marker for ${row.siteId}.`,
      bodyMarkdown: [
        `# Natural Query Evidence ${row.siteId}`,
        '',
        'natural-real-llm-40 exact evidence marker',
        `- Site ID: ${row.siteId}`,
        `- Sequence: ${row.sequence}`,
        `- Value: ${row.value}`,
        '',
        'This page is one required evidence record for the real LLM natural-query RAG verification.'
      ].join('\n'),
      tags: ['natural-real-llm-40', 'rag-chat']
    });
  }
}

function startProvider({ dataRoot, baseUrl, model, apiKey }) {
  const providerKey = 'real-llm-natural-rag-provider-key';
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
          upstreamTimeoutMs: 180000,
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

function windowsFor(text, needle, radius = 180) {
  const source = String(text || '');
  const windows = [];
  let index = source.indexOf(needle);
  while (index >= 0) {
    windows.push(source.slice(Math.max(0, index - radius), Math.min(source.length, index + needle.length + radius)));
    index = source.indexOf(needle, index + needle.length);
  }
  return windows;
}

function containsNumberNear(text, labelPatterns, value) {
  const escapedValue = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return labelPatterns.some((label) => new RegExp(`${label}[^0-9]{0,32}${escapedValue}\\b`, 'iu').test(text));
}

function validateNaturalAnswer(answerText) {
  const answer = String(answerText || '');
  const numericNormalizedAnswer = answer.replace(/(?<=\d),(?=\d)/g, '');
  const expected = expectedRows();
  const expectedTotal = expected.reduce((sum, row) => sum + row.value, 0);

  const missing = [];
  const mismatched = [];
  for (const row of expected) {
    const windows = windowsFor(answer, row.siteId);
    if (!windows.length) {
      missing.push(row.siteId);
      continue;
    }
    const rowOk = windows.some((windowText) => {
      const valueOk = new RegExp(`\\b${row.value}\\b`).test(windowText);
      const sequenceOk =
        containsNumberNear(windowText, ['sequence', 'Sequence', '시퀀스', '순서', '순번'], row.sequence) ||
        new RegExp(`[|,;:/\\s-]${row.sequence}[|,;:/\\s-]`).test(windowText);
      return valueOk && sequenceOk;
    });
    if (!rowOk) mismatched.push(row);
  }

  assert(missing.length === 0, `answer missing site IDs: ${missing.join(',')}`);
  assert(
    mismatched.length === 0,
    [
      `answer has mismatched rows: ${JSON.stringify(mismatched.slice(0, 8))}`,
      `answer_head=${answer.slice(0, 2400)}`,
      `answer_tail=${answer.slice(-1200)}`
    ].join(' | ')
  );
  assert(!answer.includes('RL-41'), 'answer should not invent RL-41');
  assert(
    numericNormalizedAnswer.includes(String(expectedTotal)),
    [
      `answer missing expected total ${expectedTotal}`,
      `validated_rows=${expected.length}`,
      `answer_head=${answer.slice(0, 500)}`,
      `answer_tail=${answer.slice(-500)}`
    ].join(' | ')
  );
  return { total: expectedTotal, rows: expected.length };
}

async function main() {
  const baseUrl = String(process.env.REAL_LLM_BASE_URL || '').trim();
  const model = String(process.env.REAL_LLM_MODEL || '').trim();
  const apiKey = String(process.env.REAL_LLM_API_KEY || '').trim();
  assert(baseUrl, 'REAL_LLM_BASE_URL is required');
  assert(model, 'REAL_LLM_MODEL is required');
  assert(apiKey, 'REAL_LLM_API_KEY is required');

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-real-llm-natural-40-'));
  initWiki(dataRoot);
  createDocs(dataRoot);

  const { provider, providerKey } = startProvider({ dataRoot, baseUrl, model, apiKey });
  await once(provider, 'listening');
  const localBaseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const question = [
      'natural-real-llm-40 exact evidence marker가 붙은 위키 문서 40개 전체를 기준으로 답해줘.',
      '각 문서의 Site ID, Sequence, Value를 모두 빠짐없이 정리하고, Value 전체 합계도 함께 알려줘.',
      '문서에 없는 Site ID는 만들지 말고, 근거에 있는 값만 사용해줘.'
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
        max_tokens: 12000,
        metadata: {
          rag: { enabled: true, doc_top_k: DOC_COUNT },
          thread_id: 'real-llm-rag-chat-40-natural'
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
    assert(answer.trim(), `empty assistant answer payload=${JSON.stringify(payload).slice(0, 1200)}`);
    const answerStats = validateNaturalAnswer(answer);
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
