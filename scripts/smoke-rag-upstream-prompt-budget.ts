/* eslint-disable no-console */
const { fitRagBodyToByteBudget, estimateJsonBytes, normalizeUpstreamPromptBudget } = require('../src/ragPromptBudget');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function makeDocHits(count, charsPerDoc) {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1;
    return {
      source_uri: `wiki/rag-budget/BG-${String(n).padStart(2, '0')}.md`,
      title: `Budget Evidence ${n}`,
      section_path: 'budget',
      matched_child_id: `BG-${n}`,
      text: [
        `# Budget Evidence ${n}`,
        `Budget Marker: BG-${String(n).padStart(2, '0')}`,
        `Budget Rank: ${n}`,
        'x'.repeat(charsPerDoc)
      ].join('\n'),
      score: 1000 - n
    };
  });
}

function main() {
  const normalized = normalizeUpstreamPromptBudget({});
  assert(normalized.maxBytes === 300000, `default upstream prompt max mismatch: ${normalized.maxBytes}`);
  assert(normalized.targetBytes < normalized.maxBytes, 'target budget should leave headroom below max bytes');

  const baseBody = {
    model: 'rag-budget-model',
    messages: [
      { role: 'system', content: 'Answer from the supplied reference notes only.' },
      { role: 'user', content: 'List the strongest budget evidence markers.' }
    ],
    stream: false,
    temperature: 0
  };
  const result = fitRagBodyToByteBudget({
    baseBody,
    docHits: makeDocHits(36, 22000),
    budgets: {
      contextMaxCharsTotal: 1000000,
      contextDocsMaxChars: 1000000
    },
    ragConfig: {
      upstreamPromptMaxBytes: 300000,
      finalContextChunkCount: 36,
      reversePacking: false
    },
    trace: {
      requestedTopK: 36,
      retrievedCount: 36
    }
  });

  const bytes = estimateJsonBytes(result.body);
  assert(bytes <= 300000, `budgeted upstream body exceeds hard budget: ${bytes}`);
  assert(bytes === result.trace.upstream_prompt_estimated_bytes, 'trace should report final estimated bytes');
  assert(result.trace.upstream_prompt_budget_bytes === 300000, 'trace should report configured hard budget');
  assert(result.trace.upstream_prompt_budget_applied === true, 'large RAG body should apply budget fitting');
  assert(result.trace.upstream_prompt_omitted_count > 0 || result.trace.upstream_prompt_compacted_count > 0, 'budget fitting should omit or compact lower-priority docs');
  assert(result.trace.included_count > 0, 'budget fitting should preserve at least one reference document');
  assert(result.trace.included_count < 36, `budget fitting should reduce oversized docs, got ${result.trace.included_count}`);
  assert(
    result.body.messages.some((message) => String(message.content || '').includes('[REFERENCE NOTES]')),
    'budgeted body should include a RAG reference context message'
  );
  assert(
    result.body.messages.some((message) => String(message.content || '').includes('List the strongest budget evidence markers.')),
    'budgeted body should preserve original user message'
  );

  console.log(JSON.stringify({
    ok: true,
    maxBytes: result.trace.upstream_prompt_budget_bytes,
    estimatedBytes: bytes,
    included: result.trace.included_count,
    omitted: result.trace.upstream_prompt_omitted_count,
    compacted: result.trace.upstream_prompt_compacted_count
  }));
}

main();
