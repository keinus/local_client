/* eslint-disable no-console */
const {
  fitChatBodyToByteBudget,
  fitRagBodyToByteBudget,
  estimateJsonBytes,
  normalizeUpstreamMaxBudget,
  prepareUpstreamJsonBody
} = require('../src/ragPromptBudget');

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

function makeLongHistory(turns, charsPerMessage) {
  const messages = [{ role: 'system', content: 'Answer from the supplied reference notes only.' }];
  for (let index = 0; index < turns; index += 1) {
    messages.push({ role: 'user', content: `Older user turn ${index + 1}: ${'u'.repeat(charsPerMessage)}` });
    messages.push({ role: 'assistant', content: `Older assistant turn ${index + 1}: ${'a'.repeat(charsPerMessage)}` });
  }
  messages.push({ role: 'user', content: 'Current user question must remain intact.' });
  return messages;
}

function main() {
  const normalized = normalizeUpstreamMaxBudget({});
  assert(normalized.maxBytes === 100000, `default upstream max mismatch: ${normalized.maxBytes}`);
  assert(normalized.targetBytes < normalized.maxBytes, 'target budget should leave headroom below max bytes');
  const customNormalized = normalizeUpstreamMaxBudget({ upstreamMaxBytes: 300000 });
  assert(customNormalized.maxBytes === 300000, `custom upstream max mismatch: ${customNormalized.maxBytes}`);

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
      upstreamMaxBytes: 300000,
      finalContextChunkCount: 36,
      reversePacking: false
    },
    trace: {
      requestedTopK: 36,
      retrievedCount: 36
    }
  });

  const bytes = estimateJsonBytes(result.body);
  assert(bytes <= 300000, `budgeted upstream body exceeds configured hard budget: ${bytes}`);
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

  const historyResult = fitRagBodyToByteBudget({
    baseBody: {
      model: 'rag-budget-model',
      messages: makeLongHistory(8, 12000),
      stream: false,
      temperature: 0
    },
    docHits: makeDocHits(23, 9000),
    budgets: {
      contextMaxCharsTotal: 64000,
      contextDocsMaxChars: 52000
    },
    ragConfig: {
      upstreamMaxBytes: 100000,
      finalContextChunkCount: 23,
      reversePacking: false
    },
    trace: {
      requestedTopK: 23,
      retrievedCount: 23
    }
  });
  const historyBytes = estimateJsonBytes(historyResult.body);
  assert(!historyResult.error, `history compaction should avoid an error: ${JSON.stringify(historyResult.error || {})}`);
  assert(historyBytes <= 100000, `history-compacted body exceeds 100000 bytes: ${historyBytes}`);
  assert(historyResult.trace.history_compaction_applied === true, 'history compaction trace should be applied');
  assert(historyResult.trace.history_compaction_original_message_count > historyResult.trace.history_compaction_preserved_message_count, 'history compaction should reduce historical messages');
  assert(historyResult.trace.history_compaction_summary_chars > 0, 'history compaction should report summary chars');
  assert(
    historyResult.body.messages.some((message) => String(message.content || '').includes('Current user question must remain intact.')),
    'history compaction should preserve current user message'
  );

  const currentUserTooLarge = fitRagBodyToByteBudget({
    baseBody: {
      model: 'rag-budget-model',
      messages: [
        { role: 'system', content: 'System must remain.' },
        { role: 'user', content: `Current oversized prompt ${'z'.repeat(140 * 1024)}` }
      ],
      stream: false
    },
    docHits: makeDocHits(1, 1000),
    budgets: {
      contextMaxCharsTotal: 64000,
      contextDocsMaxChars: 52000
    },
    ragConfig: {
      upstreamMaxBytes: 100000,
      finalContextChunkCount: 1
    },
    trace: {
      requestedTopK: 1,
      retrievedCount: 1
    }
  });
  assert(currentUserTooLarge.error?.status === 413, 'current user-only overflow should return local 413 error');
  assert(currentUserTooLarge.error?.code === 'upstream_body_too_large', 'current user-only overflow error code mismatch');

  const chatHistoryResult = fitChatBodyToByteBudget({
    body: {
      model: 'chat-budget-model',
      messages: makeLongHistory(14, 12000),
      stream: false,
      temperature: 0
    },
    ragConfig: {
      upstreamMaxBytes: 300000
    },
    trace: {}
  });
  const chatBytes = estimateJsonBytes(chatHistoryResult.body);
  assert(!chatHistoryResult.error, `chat history compaction should avoid an error: ${JSON.stringify(chatHistoryResult.error || {})}`);
  assert(chatBytes <= 300000, `chat history-compacted body exceeds configured hard cap: ${chatBytes}`);
  assert(chatHistoryResult.trace.upstream_prompt_budget_bytes === 300000, 'chat trace should report configured hard cap');
  assert(chatHistoryResult.trace.history_compaction_applied === true, 'chat history compaction trace should be applied');
  assert(
    chatHistoryResult.body.messages.some((message) => String(message.content || '').includes('Current user question must remain intact.')),
    'chat history compaction should preserve current user message'
  );

  let rejectedOversizedBody = false;
  try {
    prepareUpstreamJsonBody({
      model: 'chat-budget-model',
      messages: [{ role: 'user', content: `Oversized body ${'x'.repeat(110000)}` }]
    });
  } catch (err) {
    rejectedOversizedBody = err?.code === 'upstream_input_too_large' && err?.status === 413;
  }
  assert(rejectedOversizedBody, 'prepareUpstreamJsonBody should reject bodies above the hard cap');

  const preparedCustomCapBody = prepareUpstreamJsonBody({
    model: 'chat-budget-model',
    messages: [{ role: 'user', content: `Allowed custom cap body ${'w'.repeat(110000)}` }]
  }, { maxBytes: 300000 });
  assert(preparedCustomCapBody.bytes > 100000, 'custom cap body should exceed the default budget');
  assert(preparedCustomCapBody.maxBytes === 300000, 'prepareUpstreamJsonBody should honor custom upstream max');

  console.log(JSON.stringify({
    ok: true,
    maxBytes: result.trace.upstream_prompt_budget_bytes,
    estimatedBytes: bytes,
    historyBytes,
    chatBytes,
    included: result.trace.included_count,
    omitted: result.trace.upstream_prompt_omitted_count,
    compacted: result.trace.upstream_prompt_compacted_count,
    historyCompacted: historyResult.trace.history_compaction_applied
  }));
}

main();
