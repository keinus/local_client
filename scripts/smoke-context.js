/* eslint-disable no-console */
const { buildContextMessage } = require('../src/contextAssembler');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function run() {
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

  assert(out1.role === 'system', 'role must be system');
  assert(out1.content === out2.content, 'context output must be deterministic');
  assert(out1.content.includes('[CONTEXT]'), 'missing merged context section');
  assert(out1.content.includes('[D1]'), 'missing doc citation id');
  assert(out1.content.includes('source=b.txt'), 'top doc hit should remain');
  assert(!out1.content.includes('source=a.txt'), 'low-score doc hit should be filtered');
  assert(out3 === null, 'context should be omitted when all hits fall below relevance threshold');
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

  console.log(JSON.stringify({ ok: true, content_length: out1.content.length }));
}

try {
  run();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
