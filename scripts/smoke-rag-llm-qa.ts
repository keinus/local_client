/* eslint-disable no-console */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startProviderServer } = require('../src/providerServer');
const { initWiki, createWikiDoc, addRawSource, rebuildWikiSearchIndex } = require('../src/wikiStore');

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
    id: `chatcmpl-rag-llm-qa-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'rag-llm-qa-model',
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

function extractLine(context, label) {
  const pattern = new RegExp(`^\\s*-?\\s*${label}:\\s*(.+?)\\s*$`, 'mi');
  return String(context || '').match(pattern)?.[1]?.trim() || '';
}

function failJson(res, message) {
  res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message, code: 'rag_llm_qa_mock_failed' } }));
}

async function startRagAwareUpstream(expected) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      calls.push(body);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const contextMessage = messages.find((msg) =>
        msg?.role === 'system' && String(msg.content || '').includes('[REFERENCE NOTES]')
      );
      const context = String(contextMessage?.content || '');
      if (!context) {
        failJson(res, 'RAG context message was not forwarded to the LLM upstream');
        return;
      }
      for (const required of [
        expected.probeId,
        expected.calibrationCode,
        expected.owner,
        expected.escalationWindow,
        expected.checksumPhrase,
        expected.targetPath
      ]) {
        if (!context.includes(required)) {
          failJson(res, `RAG context missing expected value: ${required}`);
          return;
        }
      }
      if (context.includes(expected.rawOnlyMarker)) {
        failJson(res, 'raw source content leaked into default chat RAG context');
        return;
      }

      const parsed = {
        probeId: extractLine(context, 'Generated QA probe'),
        calibrationCode: extractLine(context, 'Calibration code'),
        owner: extractLine(context, 'Owner'),
        escalationWindow: extractLine(context, 'Escalation window'),
        checksumPhrase: extractLine(context, 'Checksum phrase')
      };
      if (Object.entries(parsed).some(([, value]) => !value)) {
        failJson(res, `mock LLM could not parse RAG facts: ${JSON.stringify(parsed)}`);
        return;
      }

      const answer = [
        `Generated QA probe: ${parsed.probeId} [D1]`,
        `Calibration code: ${parsed.calibrationCode} [D1]`,
        `Owner: ${parsed.owner} [D1]`,
        `Escalation window: ${parsed.escalationWindow} [D1]`,
        `Checksum phrase: ${parsed.checksumPhrase} [D1]`
      ].join('\n');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(completion(answer)));
    } catch (err) {
      failJson(res, err?.message || 'mock_upstream_failed');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1/chat/completions`
  };
}

function startProvider({ upstream, dataRoot }) {
  const providerKey = 'rag-llm-qa-provider-key';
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
          model: 'rag-llm-qa-model'
        },
        rag: {
          enabledDefault: true,
          docTopKDefault: 1,
          contextMaxCharsTotal: 8000,
          contextDocsMaxChars: 6000
        },
        wiki: WIKI_CONFIG
      }
    })
  });
  return { provider, providerKey };
}

function decodeRagTrace(headerValue) {
  assert(headerValue, 'RAG trace header should be present for RAG-enabled chat completions');
  return JSON.parse(Buffer.from(String(headerValue), 'base64').toString('utf8'));
}

async function main() {
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const expected = {
    probeId: `ProbeAlpha${suffix}`,
    calibrationCode: `CAL-${suffix.toUpperCase()}`,
    owner: `Mina Park ${suffix.slice(0, 4)}`,
    escalationWindow: '2026-05-17 09:30 KST',
    checksumPhrase: `sapphire-matrix-${suffix}`,
    targetPath: `wiki/concepts/rag-llm-qa-${suffix}.md`,
    rawOnlyMarker: `RAW-ONLY-${suffix}`
  };
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-llm-qa-'));
  const storeConfig = { wiki: WIKI_CONFIG };
  initWiki(dataRoot, storeConfig);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: expected.targetPath,
    title: `RAG LLM QA ${expected.probeId}`,
    summary: `Generated QA probe ${expected.probeId} has calibration code ${expected.calibrationCode}.`,
    bodyMarkdown: [
      `# RAG LLM QA ${expected.probeId}`,
      '',
      `- Generated QA probe: ${expected.probeId}`,
      `- Calibration code: ${expected.calibrationCode}`,
      `- Owner: ${expected.owner}`,
      `- Escalation window: ${expected.escalationWindow}`,
      `- Checksum phrase: ${expected.checksumPhrase}`,
      '',
      'The values above are the authoritative generated QA probe facts for this smoke test.'
    ].join('\n'),
    tags: ['rag', 'llm', 'qa', expected.probeId]
  }, storeConfig);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: `wiki/concepts/rag-llm-qa-distractor-${suffix}.md`,
    title: 'RAG LLM QA Distractor',
    summary: 'Distractor document with overlapping QA terms but wrong values.',
    bodyMarkdown: [
      '# RAG LLM QA Distractor',
      '',
      '- Generated QA probe: DistractorProbe',
      '- Calibration code: CAL-WRONG',
      '- Owner: Wrong Owner',
      '- Escalation window: 2099-01-01 00:00 UTC',
      '- Checksum phrase: wrong-checksum'
    ].join('\n'),
    tags: ['rag', 'llm', 'qa']
  }, storeConfig);
  addRawSource(dataRoot, {
    title: 'Raw-only QA Source',
    path: `raw/rag-llm-qa-${suffix}.md`,
    bodyMarkdown: `# Raw-only QA Source\n\n${expected.rawOnlyMarker} must not appear in default chat RAG context.`
  }, storeConfig);
  const projection = await rebuildWikiSearchIndex(dataRoot, { reason: 'smoke_rag_llm_qa' }, storeConfig);
  assert(projection.ok, `LanceDB search projection failed: ${JSON.stringify(projection.warnings || [])}`);

  const upstream = await startRagAwareUpstream(expected);
  const { provider, providerKey } = startProvider({ upstream, dataRoot });
  await once(provider, 'listening');
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;

  try {
    const question = [
      `For generated QA probe ${expected.probeId},`,
      'what are the calibration code, owner, escalation window, and checksum phrase?'
    ].join(' ');
    const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerKey}`
      },
      body: JSON.stringify({
        model: 'rag-llm-qa-model',
        messages: [{ role: 'user', content: question }],
        stream: false,
        metadata: {
          rag: { enabled: true, doc_top_k: 1 },
          thread_id: 'rag-llm-qa-smoke'
        }
      })
    });
    const payload = await resp.json();
    assert(resp.status === 200, `provider status ${resp.status}: ${JSON.stringify(payload).slice(0, 256)}`);
    const answer = String(payload?.choices?.[0]?.message?.content || '');
    for (const required of [
      expected.probeId,
      expected.calibrationCode,
      expected.owner,
      expected.escalationWindow,
      expected.checksumPhrase,
      '[D1]'
    ]) {
      assert(answer.includes(required), `LLM answer missing expected value: ${required}`);
    }
    assert(!answer.includes('CAL-WRONG'), 'LLM answer should not use distractor calibration code');
    assert(upstream.calls.length === 1, `expected one upstream LLM call, got ${upstream.calls.length}`);

    const upstreamMessages = upstream.calls[0].messages || [];
    const contextIndex = upstreamMessages.findIndex((msg) => msg.role === 'system' && String(msg.content || '').includes('[REFERENCE NOTES]'));
    const userIndex = upstreamMessages.findIndex((msg) => msg.role === 'user' && String(msg.content || '').includes(expected.probeId));
    assert(contextIndex >= 0 && userIndex >= 0 && contextIndex < userIndex, 'RAG context should be injected before the user question');

    const ragTrace = decodeRagTrace(resp.headers.get('x-rag-trace'));
    assert(ragTrace.retrieved_count >= 1, 'RAG trace should show retrieved docs');
    assert(ragTrace.included_count >= 1, 'RAG trace should show included context');
    assert(
      Array.isArray(ragTrace.included_hits) &&
        ragTrace.included_hits.some((hit) => String(hit.source_uri || '').includes(expected.targetPath)),
      'RAG trace should cite the generated target Wiki document'
    );
    assert(ragTrace.timings && typeof ragTrace.timings === 'object', 'RAG trace should include timing breakdown');
    assert(Object.prototype.hasOwnProperty.call(ragTrace.timings, 'pre_search_ms'), 'RAG timing should include pre_search_ms');
    assert(Number(ragTrace.timings.search_ms || 0) >= 0, 'RAG timing should include search_ms');
    assert(Object.prototype.hasOwnProperty.call(ragTrace.timings, 'post_search_ms'), 'RAG timing should include post_search_ms');
    assert(Object.prototype.hasOwnProperty.call(ragTrace.timings, 'adaptive_budget_ms'), 'RAG timing should include adaptive_budget_ms');
    assert(Object.prototype.hasOwnProperty.call(ragTrace.timings, 'trace_finalize_ms'), 'RAG timing should include trace_finalize_ms');
    assert(Object.prototype.hasOwnProperty.call(ragTrace.timings, 'inject_ms'), 'RAG timing should include inject_ms');
    assert(Number(ragTrace.timings.provider_worker_total_ms || 0) >= 0, 'RAG timing should include provider_worker_total_ms');
    assert(Number(ragTrace.timings.pre_search_ms) >= 0, 'RAG pre-search timing should be numeric');
    assert(Number(ragTrace.timings.post_search_ms) >= 0, 'RAG post-search timing should be numeric');
    assert(Number(ragTrace.timings.adaptive_budget_ms) >= 0, 'RAG adaptive budget timing should be numeric');
    assert(Number(ragTrace.timings.trace_finalize_ms) >= 0, 'RAG trace finalize timing should be numeric');
    assert(Number(ragTrace.timings.inject_ms) >= 0, 'RAG inject timing should be numeric');

    console.log(JSON.stringify({
      ok: true,
      probeId: expected.probeId,
      targetPath: expected.targetPath,
      upstreamCalls: upstream.calls.length,
      included: ragTrace.included_count,
      timings: ragTrace.timings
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
