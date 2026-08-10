/* eslint-disable no-console */
const { assert } = require('./wiki-smoke-utils');
const {
  REQUIRED_SLICE_COUNTS,
  REQUIRED_PARTITION_SLICE_COUNTS,
  seedDocs,
  cases,
  assertRankingFixture
} = require('./fixtures/rag-ranking-eval-cases');

function main() {
  assertRankingFixture(seedDocs, cases);
  assert(cases.length === 100, `expected 100 cases, got ${cases.length}`);
  assert((Object.values(REQUIRED_SLICE_COUNTS) as any[]).reduce((sum: number, count: any) => sum + Number(count), 0) === 100, 'slice contract changed');
  assert(Object.keys(REQUIRED_PARTITION_SLICE_COUNTS).join(',') === 'development,validation,test', 'partition contract changed');

  const hardNegativePaths = new Set(cases.flatMap((row) => row.hardNegativePaths));
  assert(hardNegativePaths.size >= 200, `expected 200 unique hard negatives, got ${hardNegativePaths.size}`);
  assert(cases.every((row) => row.hardNegativePaths.every((pathValue) => Number(row.relevanceByPath[pathValue]) === 0)), 'hard negative labeled relevant');
  assert(cases.some((row) => row.slice === 'ko-en'), 'Korean-to-English slice missing');
  assert(cases.some((row) => row.slice === 'en-ko'), 'English-to-Korean slice missing');

  console.log(JSON.stringify({
    ok: true,
    cases: cases.length,
    docs: seedDocs.length,
    hardNegatives: hardNegativePaths.size
  }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
