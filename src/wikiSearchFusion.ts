const DEFAULT_WIKI_FUSION_CONFIG = Object.freeze({
  rrfK: 60,
  semanticWeight: 1,
  lexicalWeight: 0.85,
  graphWeight: 0.2
});

function positiveNumber(value, fallback) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : fallback;
}

function nonNegativeNumber(value, fallback) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : fallback;
}

function normalizeFusionConfig(config: any = {}) {
  return {
    rrfK: positiveNumber(config.rrfK, DEFAULT_WIKI_FUSION_CONFIG.rrfK),
    semanticWeight: nonNegativeNumber(config.semanticWeight, DEFAULT_WIKI_FUSION_CONFIG.semanticWeight),
    lexicalWeight: nonNegativeNumber(config.lexicalWeight, DEFAULT_WIKI_FUSION_CONFIG.lexicalWeight),
    graphWeight: nonNegativeNumber(config.graphWeight, DEFAULT_WIKI_FUSION_CONFIG.graphWeight)
  };
}

function reciprocalRankContribution(rank, weight = 1, rrfK = DEFAULT_WIKI_FUSION_CONFIG.rrfK) {
  const rankValue = Number(rank);
  const weightValue = Number(weight);
  const kValue = Number(rrfK);
  if (!Number.isFinite(rankValue) || rankValue <= 0) return 0;
  if (!Number.isFinite(weightValue) || weightValue <= 0) return 0;
  if (!Number.isFinite(kValue) || kValue <= 0) return 0;
  return weightValue / (kValue + rankValue);
}

function binaryCompare(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function fuseWikiSearchCandidates(candidates, config: any = {}) {
  const cfg = normalizeFusionConfig(config);
  return (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const ranks = { ...(candidate?.search_rank_details || {}) };
      const semantic = reciprocalRankContribution(ranks.semantic, cfg.semanticWeight, cfg.rrfK);
      const lexical = Math.max(
        reciprocalRankContribution(ranks.bm25, cfg.lexicalWeight, cfg.rrfK),
        reciprocalRankContribution(ranks.trigram, cfg.lexicalWeight, cfg.rrfK)
      );
      const graph = reciprocalRankContribution(ranks.graph, cfg.graphWeight, cfg.rrfK);
      const fusionScore = semantic + lexical + graph;
      return {
        ...candidate,
        search_sources: Array.isArray(candidate?.search_sources) ? [...candidate.search_sources] : candidate?.search_sources,
        search_rank_details: ranks,
        fusion_score: fusionScore,
        search_score: fusionScore,
        search_fusion_details: { semantic, lexical, graph }
      };
    })
    .sort((left, right) =>
      Number(right.fusion_score || 0) - Number(left.fusion_score || 0) ||
      binaryCompare(left.path, right.path) ||
      binaryCompare(left.id, right.id)
    );
}

module.exports = {
  DEFAULT_WIKI_FUSION_CONFIG,
  reciprocalRankContribution,
  fuseWikiSearchCandidates
};
