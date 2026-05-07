const { buildSearchFingerprint, scoreTextQuery } = require('./textNormalization');

function scoreUnit(unit, fingerprint) {
  const labelScore = scoreTextQuery(String(unit.label || ''), fingerprint, {
    tokenWeight: 4.4,
    exactWeight: 1.5,
    ngramWeight: 0.08
  });
  const sectionScore = scoreTextQuery(String(unit.section_path || ''), fingerprint, {
    tokenWeight: 2.8,
    exactWeight: 1.2,
    ngramWeight: 0.06
  });
  const bodyScore = scoreTextQuery(String(unit.body_text || ''), fingerprint, {
    tokenWeight: 1.1,
    exactWeight: 0.8,
    ngramWeight: 0.03
  });
  return {
    score: Number(labelScore.score || 0) + Number(sectionScore.score || 0) + Number(bodyScore.score || 0),
    matched_terms: [...new Set([...(labelScore.matchedTokens || []), ...(sectionScore.matchedTokens || []), ...(bodyScore.matchedTokens || [])])]
  };
}

function compareOrdered(a, b) {
  return (
    Number(a.source_order || 0) - Number(b.source_order || 0) ||
    Number(a.outline_order || 0) - Number(b.outline_order || 0) ||
    Number(a.start_line || 0) - Number(b.start_line || 0)
  );
}

function retrieveBulkUnits({ plan, outline }) {
  const units = Array.isArray(outline?.units) ? outline.units : [];
  const fingerprint = buildSearchFingerprint(String(plan?.query || ''), { maxTokens: 48, dropStopwords: true });
  const scored = units.map((unit) => {
    const stats = scoreUnit(unit, fingerprint);
    return {
      ...unit,
      retrieval_score: Number(stats.score || 0),
      matched_terms: stats.matched_terms
    };
  });

  const topScore = scored.reduce((max, row) => Math.max(max, Number(row.retrieval_score || 0)), 0);
  const withConfidence = scored.map((row) => ({
    ...row,
    retrieval_confidence: topScore > 0 ? Number((Number(row.retrieval_score || 0) / topScore).toFixed(4)) : 0
  }));

  if (plan?.read_all_units) {
    return withConfidence.sort(compareOrdered);
  }

  const threshold = Number(plan?.threshold || 0);
  const filtered = withConfidence
    .filter((row) => Number(row.retrieval_confidence || 0) >= threshold && Number(row.retrieval_score || 0) > 0)
    .sort(compareOrdered);
  if (filtered.length) return filtered;

  return withConfidence
    .sort((a, b) => Number(b.retrieval_score || 0) - Number(a.retrieval_score || 0))
    .slice(0, 12)
    .sort(compareOrdered);
}

module.exports = {
  retrieveBulkUnits
};
