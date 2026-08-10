/* eslint-disable no-console */
const { evaluateRankedHits } = require('../src/ragEval');
const { assert } = require('./wiki-smoke-utils');

function main() {
  const metrics = evaluateRankedHits([
    { path: 'wiki/noise.md' },
    { path: 'wiki/direct.md' },
    { path: 'wiki/support.md' },
    { path: 'wiki/hard-negative.md' }
  ], {
    slice: 'ko-en',
    relevanceByPath: {
      'wiki/direct.md': 2,
      'wiki/support.md': 1,
      'wiki/noise.md': 0,
      'wiki/hard-negative.md': 0
    },
    hardNegativePaths: ['wiki/hard-negative.md', 'wiki/absent-hard-negative.md']
  }, 5);

  const expectedDcg = 3 / Math.log2(3) + 1 / Math.log2(4);
  const idealDcg = 3 / Math.log2(2) + 1 / Math.log2(3);
  assert(Math.abs(metrics.mrrAt10 - 0.5) < 1e-9, `unexpected MRR ${metrics.mrrAt10}`);
  assert(Math.abs(metrics.ndcgAt5 - expectedDcg / idealDcg) < 1e-9, `unexpected nDCG ${metrics.ndcgAt5}`);
  assert(metrics.hardNegativePairAccuracy === 1, 'direct evidence should outrank both hard negatives');
  assert(metrics.hardNegativeOutrank === false, 'hard negative unexpectedly outranked direct evidence');
  assert(metrics.hardNegativeAt5 === true, 'hard-negative Top-5 tracking changed');

  const outranked = evaluateRankedHits([
    { path: 'wiki/hard-negative.md' },
    { path: 'wiki/direct.md' }
  ], {
    relevanceByPath: {
      'wiki/direct.md': 2,
      'wiki/hard-negative.md': 0
    },
    hardNegativePaths: ['wiki/hard-negative.md']
  }, 5);
  assert(outranked.hardNegativePairAccuracy === 0, 'outranking hard negative counted as a win');
  assert(outranked.hardNegativeOutrank === true, 'outranking hard negative was not detected');

  console.log(JSON.stringify({ ok: true, metrics }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
