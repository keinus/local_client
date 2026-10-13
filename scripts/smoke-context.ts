/* eslint-disable no-console */
const http = require('node:http');
const { buildContextMessage, buildContextPackage } = require('../src/contextAssembler');
const { compactHitsForContext } = require('../src/contextCompactor');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function startCompactServer() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, body });
    const payload = {
      choices: [
        {
          message: {
            content: JSON.stringify({
              compact_body: `LLM compact body ${requests.length}`,
              preserved_facts: [`fact ${requests.length}`],
              source_excerpts: []
            })
          },
          finish_reason: 'stop'
        }
      ]
    };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}/v1/chat/completions`,
        requests,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

async function run() {
  const budgets = {
    contextMaxCharsTotal: 24000,
    contextDocsMaxChars: 14000
  };

  const docHitsA = [
    { source_uri: 'b.txt', title: 'B', text: 'beta', score: 1 },
    { source_uri: 'a.txt', title: 'A', text: 'alpha', score: 0.001 }
  ];
  const docHitsB = [...docHitsA].reverse();

  const out1 = buildContextMessage({ docHits: docHitsA, budgets });
  const out2 = buildContextMessage({ docHits: docHitsB, budgets });
  const out3 = buildContextMessage({
    docHits: [{ source_uri: 'z.txt', title: 'Z', text: 'zeta', score: 0.001 }],
    budgets
  });
  const out4 = buildContextMessage({
    docHits: [
      {
        source_uri: 'packed.txt',
        title: 'Packed',
        text: 'Matched chunk:\nMATCH\n\nPrevious sibling:\nBEFORE\n\nNext sibling:\nAFTER\n\nParent summary:\nPARENT',
        matched_child_id: 'child-1',
        matched_child_text: 'prefix MATCH suffix',
        matched_child_excerpt: 'MATCH',
        sibling_before_text: 'BEFORE',
        sibling_after_text: 'AFTER',
        parent_summary: 'PARENT',
        match_offsets: { start: 7, end: 12 },
        score: 1
      }
    ],
    budgets
  });
  const legacyRerankIgnored = buildContextMessage({
    docHits: [{
      source_uri: 'legacy-rerank.txt',
      title: 'Legacy rerank field',
      text: 'A low final score must remain below the context threshold.',
      score: 0.001,
      rerank_score: 1
    }],
    budgets
  });

  assert(out1.role === 'system', 'role must be system');
  assert(out1.content === out2.content, 'context output must be deterministic');
  assert(out1.content.includes('[REFERENCE NOTES]'), 'missing merged reference notes section');
  assert(!out1.content.includes('provided context'), 'context prompt should not invite provided-context phrasing');
  assert(out1.content.includes('must include at least one bracketed source id'), 'context prompt should require citations');
  assert(out1.content.includes('[D1]'), 'missing doc citation id');
  assert(out1.content.includes('source=b.txt'), 'top doc hit should remain');
  assert(!out1.content.includes('source=a.txt'), 'low-score doc hit should be filtered');
  assert(out3 === null, 'context should be omitted when all hits fall below relevance threshold');
  assert(legacyRerankIgnored === null, 'legacy rerank_score must not override the final score');
  const filteredTrace = buildContextPackage({ docHits: docHitsA, budgets });
  assert(filteredTrace.trace.omitted_count === 1, 'relevance-filtered evidence must be counted as omitted');
  assert(filteredTrace.trace.omitted_hits[0].reason === 'relevance_threshold', 'trace should explain the relevance omission');
  const allFiltered = buildContextPackage({ docHits: [{ source_uri: 'low', text: 'low score', score: .001 }], budgets });
  assert(allFiltered.trace.omitted_count === 1 && !allFiltered.message, 'empty context must retain omission diagnostics');
  assert(out4.content.includes('Matched chunk:\nMATCH'), 'matched child section should be preserved in final context');
  assert(out4.content.includes('Previous sibling:\nBEFORE'), 'previous sibling should be preserved in final context');
  assert(out4.content.includes('Next sibling:\nAFTER'), 'next sibling should be preserved in final context');
  assert(out4.content.includes('Parent summary:\nPARENT'), 'parent summary should be preserved in final context');
  assert(
    out4.content.indexOf('Matched chunk:\nMATCH') < out4.content.indexOf('Previous sibling:\nBEFORE') &&
      out4.content.indexOf('Previous sibling:\nBEFORE') < out4.content.indexOf('Next sibling:\nAFTER') &&
      out4.content.indexOf('Next sibling:\nAFTER') < out4.content.indexOf('Parent summary:\nPARENT'),
    'doc packing order should be matched child -> sibling context -> parent summary'
  );

  const scoreBudgeted = buildContextPackage({
    docHits: [
      { source_uri: 'high.txt', title: 'High', text: `high ${'A'.repeat(520)}`, score: 1 },
      { source_uri: 'mid.txt', title: 'Mid', text: `mid ${'B'.repeat(520)}`, score: 0.9 },
      { source_uri: 'low.txt', title: 'Low', text: `low ${'C'.repeat(520)}`, score: 0.8 }
    ],
    budgets: {
      contextMaxCharsTotal: 2200,
      contextDocsMaxChars: 1200
    },
    ragConfig: {
      reversePacking: true,
      finalContextChunkCount: 12
    }
  });
  assert(scoreBudgeted.message.content.includes('source=high.txt'), 'highest score hit should survive budget pressure');
  assert(scoreBudgeted.message.content.includes('source=mid.txt'), 'second score hit should survive budget pressure');
  assert(!scoreBudgeted.message.content.includes('source=low.txt'), 'lowest score hit should be omitted first');
  assert(scoreBudgeted.trace.omitted_count === 1, 'budget trace should count omitted low score hit');
  assert(scoreBudgeted.trace.included_hits.length === scoreBudgeted.trace.included_count, 'included hit trace count mismatch');
  assert(scoreBudgeted.trace.included_hits[0].citation_id === 'D1', 'included hit trace should use rendered D1 id');
  assert(scoreBudgeted.message.content.includes(`[${scoreBudgeted.trace.included_hits[0].citation_id}] source=${scoreBudgeted.trace.included_hits[0].source_uri}`), 'included hit trace should match rendered citation');

  const compacted = buildContextPackage({
    docHits: [
      { source_uri: 'compact.txt', title: 'Compact', text: 'body compacted from source', score: 1, context_compacted: true },
      { source_uri: 'plain.txt', title: 'Plain', text: 'plain body', score: 0.9 }
    ],
    budgets,
    ragConfig: { reversePacking: false }
  });
  assert(compacted.trace.compacted_count === 1, 'trace should count compacted context hits');
  assert(compacted.message.content.includes('pack=compacted'), 'rendered context should mark compacted hit');

  const staleNonLlmHits = await compactHitsForContext([
    { source_uri: 'balanced-high.txt', title: 'Balanced High', text: `high ${'A'.repeat(1200)}`, score: 1 },
    { source_uri: 'balanced-mid.txt', title: 'Balanced Mid', text: `mid ${'B'.repeat(1200)}`, score: 0.95 },
    { source_uri: 'balanced-low.txt', title: 'Balanced Low', text: `low ${'C'.repeat(1200)}`, score: 0.9 }
  ], {
    query: 'balanced attack context',
    ragConfig: {
      contextCompactionUseLlm: false,
      contextCompactionMaxDocs: 1
    },
    targetChars: 600,
    compactAll: true
  });
  assert(staleNonLlmHits.every((hit) => hit.context_compacted !== true), 'stale non-LLM settings should not trigger heuristic compaction');
  assert(staleNonLlmHits.every((hit) => String(hit.text || '').length > 600), 'without an LLM runtime, compaction should leave source text intact');

  const llmServer: any = await startCompactServer();
  const balancedHits = await compactHitsForContext([
    { source_uri: 'balanced-high.txt', title: 'Balanced High', text: `high ${'A'.repeat(1200)}`, score: 1 },
    { source_uri: 'balanced-mid.txt', title: 'Balanced Mid', text: `mid ${'B'.repeat(1200)}`, score: 0.95 },
    { source_uri: 'balanced-low.txt', title: 'Balanced Low', text: `low ${'C'.repeat(1200)}`, score: 0.9 }
  ], {
    query: 'balanced attack context',
    upstreamConfig: {
      baseUrl: llmServer.baseUrl,
      model: 'compact-smoke-model',
      timeoutMs: 5000
    },
    ragConfig: {
      contextCompactionUseLlm: false,
      contextCompactionMaxDocs: 1
    },
    targetChars: 600,
    compactAll: true
  });
  const tailMarker = 'TAIL_COMPACTION_EVIDENCE_7f31';
  await compactHitsForContext([
    {
      source_uri: 'tail-evidence.txt',
      title: 'Tail Evidence',
      text: `${'irrelevant '.repeat(7000)}${tailMarker}`,
      raw_body_text: `${'irrelevant '.repeat(7000)}${tailMarker}`,
      matched_child_text: tailMarker,
      score: 1
    }
  ], {
    query: tailMarker,
    upstreamConfig: {
      baseUrl: llmServer.baseUrl,
      model: 'compact-smoke-model',
      timeoutMs: 5000
    },
    targetChars: 600,
    compactAll: true
  });
  await llmServer.close();
  assert(balancedHits.every((hit) => hit.context_compacted === true), 'balanced compaction should mark every selected hit compacted');
  assert(balancedHits.every((hit) => hit.compact_mode === 'llm'), 'balanced compaction should use LLM for every selected hit');
  assert(llmServer.requests.length === 4, `LLM compaction should process all top-k hits plus tail evidence, got ${llmServer.requests.length}`);
  const tailRequest = llmServer.requests[llmServer.requests.length - 1]?.body || '';
  assert((tailRequest.match(new RegExp(tailMarker, 'g')) || []).length >= 2, 'tail marker should appear in both query and compaction body');
  assert(balancedHits.every((hit) => String(hit.text || '').length <= 600), 'balanced compaction should fit every hit target');
  const balancedBudgeted = buildContextPackage({
    docHits: balancedHits,
    budgets: {
      contextMaxCharsTotal: 2400,
      contextDocsMaxChars: 1450
    },
    ragConfig: {
      reversePacking: true,
      finalContextChunkCount: 12
    }
  });
  assert(balancedBudgeted.message.content.includes('source=balanced-high.txt'), 'balanced compact should keep highest score hit first');
  assert(balancedBudgeted.message.content.includes('source=balanced-mid.txt'), 'balanced compact should keep second score hit first');
  assert(balancedBudgeted.message.content.includes('source=balanced-low.txt'), 'balanced compact should preserve the full top-k set when it fits');
  assert(
    balancedBudgeted.trace.compacted_count === balancedBudgeted.trace.included_count,
    'balanced compact should not mix full and compacted included hits'
  );

  console.log(JSON.stringify({ ok: true, content_length: out1.content.length }));
}

run().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
