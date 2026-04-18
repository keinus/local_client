const AGGREGATE_METRIC_KEYS = [
  'recall_at_20',
  'mrr_at_10',
  'ndcg_at_10',
  'pass_at_10',
  'no_answer_precision',
  'citation_precision'
];

function reciprocalRank(results, expectedIds, keyField, cutoff) {
  for (let i = 0; i < Math.min(results.length, cutoff); i += 1) {
    const key = String(results[i]?.[keyField] || '');
    if (expectedIds.has(key)) return 1 / (i + 1);
  }
  return 0;
}

function firstRelevantRank(results, expectedIds, keyField, cutoff) {
  for (let i = 0; i < Math.min(results.length, cutoff); i += 1) {
    const key = String(results[i]?.[keyField] || '');
    if (expectedIds.has(key)) return i + 1;
  }
  return null;
}

function dcgAt(results, expectedIds, keyField, cutoff) {
  let score = 0;
  const seen = new Set();
  for (let i = 0; i < Math.min(results.length, cutoff); i += 1) {
    const key = String(results[i]?.[keyField] || '');
    if (!expectedIds.has(key) || seen.has(key)) continue;
    seen.add(key);
    score += 1 / Math.log2(i + 2);
  }
  return score;
}

function evaluateRetrievalCase(results, expectedIdsRaw, options = {}) {
  const keyField = String(options.keyField || 'id');
  const recallCutoff = Number(options.recallCutoff || 20);
  const mrrCutoff = Number(options.mrrCutoff || 10);
  const ndcgCutoff = Number(options.ndcgCutoff || 10);
  const passCutoff = Number(options.passCutoff || 10);
  const expectedNone = Boolean(options.expectedNone);
  const noAnswerMaxScore = Number(options.noAnswerMaxScore ?? 0.08);
  const expectedIds = new Set((Array.isArray(expectedIdsRaw) ? expectedIdsRaw : []).map((value) => String(value || '')));
  const ranked = Array.isArray(results) ? results : [];
  const topHitId = ranked.length ? String(ranked[0]?.[keyField] || '') : '';
  const topHitScore = ranked.length ? Number(ranked[0]?.rerank_score ?? ranked[0]?.score ?? 0) : 0;

  if (expectedNone) {
    const passed = ranked.length === 0 || topHitScore <= noAnswerMaxScore;
    return {
      recall_at_20: passed ? 1 : 0,
      mrr_at_10: passed ? 1 : 0,
      ndcg_at_10: passed ? 1 : 0,
      pass_at_10: passed ? 1 : 0,
      no_answer_precision: passed ? 1 : 0,
      citation_precision: 0,
      top_hit_id: topHitId,
      top_hit_score: topHitScore,
      first_relevant_rank: null
    };
  }

  const seenRecall = new Set();

  let hitsAtRecall = 0;
  for (let i = 0; i < Math.min(ranked.length, recallCutoff); i += 1) {
    const key = String(ranked[i]?.[keyField] || '');
    if (expectedIds.has(key) && !seenRecall.has(key)) {
      seenRecall.add(key);
      hitsAtRecall += 1;
    }
  }

  const idealDcg = dcgAt(
    [...expectedIds].map((id) => ({ [keyField]: id })),
    expectedIds,
    keyField,
    ndcgCutoff
  );

  return {
    recall_at_20: expectedIds.size > 0 ? hitsAtRecall / expectedIds.size : 0,
    mrr_at_10: reciprocalRank(ranked, expectedIds, keyField, mrrCutoff),
    ndcg_at_10: idealDcg > 0 ? dcgAt(ranked, expectedIds, keyField, ndcgCutoff) / idealDcg : 0,
    pass_at_10: reciprocalRank(ranked, expectedIds, keyField, passCutoff) > 0 ? 1 : 0,
    no_answer_precision: 0,
    citation_precision: 0,
    top_hit_id: topHitId,
    top_hit_score: topHitScore,
    first_relevant_rank: firstRelevantRank(ranked, expectedIds, keyField, passCutoff)
  };
}

function averageMetrics(rows) {
  if (!rows.length) {
    return AGGREGATE_METRIC_KEYS.reduce(
      (acc, key) => ({ ...acc, [key]: 0 }),
      { count: 0 }
    );
  }

  const sums = rows.reduce((acc, row) => {
    for (const key of AGGREGATE_METRIC_KEYS) {
      acc[key] += Number(row?.[key] || 0);
    }
    return acc;
  }, AGGREGATE_METRIC_KEYS.reduce((acc, key) => ({ ...acc, [key]: 0 }), {}));

  return AGGREGATE_METRIC_KEYS.reduce(
    (acc, key) => ({
      ...acc,
      [key]: sums[key] / rows.length
    }),
    { count: rows.length }
  );
}

async function runRetrievalBenchmark(cases, retrieveFn, options = {}) {
  const evaluated = [];
  for (const benchmarkCase of Array.isArray(cases) ? cases : []) {
    const results = await retrieveFn(benchmarkCase);
    const baseMetrics = evaluateRetrievalCase(results, benchmarkCase.expected_ids, {
      keyField: benchmarkCase.key_field || options.keyField || 'id',
      expectedNone: Boolean(benchmarkCase.expected_none),
      noAnswerMaxScore: Number(benchmarkCase.no_answer_max_score ?? 0.08)
    });
    const extraMetrics =
      typeof options.caseMetricHook === 'function'
        ? await options.caseMetricHook({
            benchmarkCase,
            results,
            metrics: baseMetrics
          })
        : null;
    const metrics = {
      ...baseMetrics,
      ...((extraMetrics && typeof extraMetrics === 'object') ? extraMetrics : {})
    };
    evaluated.push({
      id: benchmarkCase.id,
      bucket: benchmarkCase.bucket || 'uncategorized',
      scope: benchmarkCase.scope || 'local',
      query: benchmarkCase.query,
      top_hit_id: metrics.top_hit_id,
      top_hit_score: metrics.top_hit_score,
      first_relevant_rank: metrics.first_relevant_rank,
      metrics
    });
  }

  const byBucket = {};
  const byScope = {};
  for (const row of evaluated) {
    const bucketRows = byBucket[row.bucket] || [];
    bucketRows.push(row.metrics);
    byBucket[row.bucket] = bucketRows;

    const scopeRows = byScope[row.scope] || [];
    scopeRows.push(row.metrics);
    byScope[row.scope] = scopeRows;
  }

  return {
    overall: averageMetrics(evaluated.map((row) => row.metrics)),
    by_bucket: Object.fromEntries(Object.entries(byBucket).map(([key, rows]) => [key, averageMetrics(rows)])),
    by_scope: Object.fromEntries(Object.entries(byScope).map(([key, rows]) => [key, averageMetrics(rows)])),
    cases: evaluated
  };
}

module.exports = {
  evaluateRetrievalCase,
  runRetrievalBenchmark
};
