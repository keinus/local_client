/* eslint-disable no-console */
const { evaluateRagQualityGates } = require('../src/ragEval');
const { assert } = require('./wiki-smoke-utils');

const baseline = {
  hitAtKRate: 0.75,
  ndcgAt5: 0.55,
  hardNegativePairAccuracy: 0.725,
  hardNegativeOutrankRate: 0.30
};
const boundary = evaluateRagQualityGates({
  hitAtKRate: 0.73,
  ndcgAt5: 0.5225,
  hardNegativePairAccuracy: 0.95,
  hardNegativeOutrankRate: 0.32
}, baseline);
assert(boundary.passed, `exact gate boundary failed: ${JSON.stringify(boundary)}`);

const hardNegativeFailure = evaluateRagQualityGates({
  hitAtKRate: 0.75,
  ndcgAt5: 0.55,
  hardNegativePairAccuracy: 0.949,
  hardNegativeOutrankRate: 0.30
}, baseline);
assert(!hardNegativeFailure.passed, '95% hard-negative gate was silently relaxed');
assert(hardNegativeFailure.checks.hardNegativePairAccuracy === false, 'wrong gate reported failure');
console.log(JSON.stringify({ ok: true, boundary }));
