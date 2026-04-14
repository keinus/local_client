function reciprocalRank(results, expectedIds, keyField, cutoff) {
  for (let i = 0; i < Math.min(results.length, cutoff); i += 1) {
    const key = String(results[i]?.[keyField] || '');
    if (expectedIds.has(key)) return 1 / (i + 1);
  }
  return 0;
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
  const expectedIds = new Set((Array.isArray(expectedIdsRaw) ? expectedIdsRaw : []).map((value) => String(value || '')));
  const ranked = Array.isArray(results) ? results : [];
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
    pass_at_10: reciprocalRank(ranked, expectedIds, keyField, passCutoff) > 0 ? 1 : 0
  };
}

function averageMetrics(rows) {
  if (!rows.length) {
    return {
      count: 0,
      recall_at_20: 0,
      mrr_at_10: 0,
      ndcg_at_10: 0,
      pass_at_10: 0
    };
  }

  const sums = rows.reduce(
    (acc, row) => ({
      recall_at_20: acc.recall_at_20 + Number(row.recall_at_20 || 0),
      mrr_at_10: acc.mrr_at_10 + Number(row.mrr_at_10 || 0),
      ndcg_at_10: acc.ndcg_at_10 + Number(row.ndcg_at_10 || 0),
      pass_at_10: acc.pass_at_10 + Number(row.pass_at_10 || 0)
    }),
    { recall_at_20: 0, mrr_at_10: 0, ndcg_at_10: 0, pass_at_10: 0 }
  );

  return {
    count: rows.length,
    recall_at_20: sums.recall_at_20 / rows.length,
    mrr_at_10: sums.mrr_at_10 / rows.length,
    ndcg_at_10: sums.ndcg_at_10 / rows.length,
    pass_at_10: sums.pass_at_10 / rows.length
  };
}

async function runRetrievalBenchmark(cases, retrieveFn, options = {}) {
  const evaluated = [];
  for (const benchmarkCase of Array.isArray(cases) ? cases : []) {
    const results = await retrieveFn(benchmarkCase);
    const metrics = evaluateRetrievalCase(results, benchmarkCase.expected_ids, {
      keyField: benchmarkCase.key_field || options.keyField || 'id'
    });
    evaluated.push({
      id: benchmarkCase.id,
      bucket: benchmarkCase.bucket || 'uncategorized',
      scope: benchmarkCase.scope || 'local',
      query: benchmarkCase.query,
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
