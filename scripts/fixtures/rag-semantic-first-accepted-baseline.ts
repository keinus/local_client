const ACCEPTED_SEMANTIC_FIRST_BASELINE = Object.freeze({
  version: 'semantic-first-accepted-v1',
  validation: Object.freeze({
    hitAtKRate: 0.75,
    ndcgAt5: 0.5331530121845518,
    hardNegativePairAccuracy: 0.50,
    hardNegativeOutrankRate: 0.40
  }),
  locked: Object.freeze({
    hitAtKRate: 0.70,
    ndcgAt5: 0.4876322040467079,
    hardNegativePairAccuracy: 0.50,
    hardNegativeOutrankRate: 0.40
  }),
  slices: Object.freeze({
    'ko-ko': Object.freeze({ hitAtKRate: 0.7666666666666667, ndcgAt5: 0.5392236128228967 }),
    'en-en': Object.freeze({ hitAtKRate: 0.90, ndcgAt5: 0.7112411471351603 }),
    'ko-en': Object.freeze({ hitAtKRate: 0.30, ndcgAt5: 0.13984282650573865 }),
    'en-ko': Object.freeze({ hitAtKRate: 0.35, ndcgAt5: 0.24913457201178443 }),
    exact: Object.freeze({ hitAtKRate: 1, ndcgAt5: 0.8436111914157038 })
  }),
  latency: Object.freeze({ warmSearchP95Ms: 200, rankingP95Ms: 1 }),
  historicalGte: Object.freeze({
    validation: Object.freeze({ hitAtKRate: 0.75, ndcgAt5: 0.5514198458603782 }),
    locked: Object.freeze({ hitAtKRate: 0.60, ndcgAt5: 0.535828865963148 })
  })
});

module.exports = { ACCEPTED_SEMANTIC_FIRST_BASELINE };
