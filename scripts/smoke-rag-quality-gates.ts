/* eslint-disable no-console */
const { evaluateRagQualityFloor, evaluateRagSliceFloor } = require('../src/ragEval');
const { assert } = require('./wiki-smoke-utils');

const floor = {
  hitAtKRate: 0.70,
  ndcgAt5: 0.4876322040467079,
  hardNegativePairAccuracy: 0.50,
  hardNegativeOutrankRate: 0.40
};
const boundary = evaluateRagQualityFloor({ ...floor }, floor);
assert(boundary.passed, `accepted boundary failed: ${JSON.stringify(boundary)}`);

const ndcgFailure = evaluateRagQualityFloor({ ...floor, ndcgAt5: floor.ndcgAt5 - 0.000001 }, floor);
assert(ndcgFailure.checks.ndcgAt5 === false, 'accepted nDCG floor was relaxed');
const pairFailure = evaluateRagQualityFloor({ ...floor, hardNegativePairAccuracy: 0.499 }, floor);
assert(pairFailure.checks.hardNegativePairAccuracy === false, '50% hard-negative floor was relaxed');
const outrankFailure = evaluateRagQualityFloor({ ...floor, hardNegativeOutrankRate: 0.401 }, floor);
assert(outrankFailure.checks.hardNegativeOutrankRate === false, '40% outrank maximum was relaxed');

const sliceFloor = { hitAtKRate: 0.35, ndcgAt5: 0.24913457201178443 };
assert(evaluateRagSliceFloor({ ...sliceFloor }, sliceFloor).passed, 'exact slice boundary failed');
assert(
  evaluateRagSliceFloor({ ...sliceFloor, hitAtKRate: 0.349 }, sliceFloor).checks.hitAt5 === false,
  'slice Hit@5 floor was relaxed'
);
console.log(JSON.stringify({ ok: true, boundary }));
