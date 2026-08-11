const DEFAULT_WIKI_FUSION_CONFIG = Object.freeze({
  rrfK: 60,
  semanticWeight: 1,
  lexicalWeight: 0.85,
  graphWeight: 0.2
});

const SEMANTIC_FIRST_TIER_SCORES = Object.freeze({
  semantic: 1,
  lexical: 0.8,
  graph: 0.6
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

function semanticFirstRankBonus(rank) {
  const rankValue = Number(rank);
  if (!Number.isFinite(rankValue) || rankValue <= 0) return 0;
  const boundedRank = Math.min(100, Math.max(1, Math.floor(rankValue)));
  return (101 - boundedRank) / 10000;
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

function groupSemanticChunkRowsByDoc(rows, limit) {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const docId = String(row?.doc_id || '').trim();
    if (!docId) continue;
    const existing = groups.get(docId) || { doc_id: docId, chunks: [], best: null };
    existing.chunks.push(row);
    if (!existing.best || Number(row.semantic_relevance || 0) > Number(existing.best.semantic_relevance || 0)) {
      existing.best = row;
    }
    groups.set(docId, existing);
  }
  return Array.from(groups.values())
    .map((group) => {
      const best = group.best || {};
      const bestRelevance = Number(best.semantic_relevance || 0);
      return {
        ...best,
        semantic_relevance: bestRelevance,
        semantic_best_chunk_relevance: bestRelevance,
        semantic_chunk_count: group.chunks.length,
        semantic_multi_hit_boost: 0
      };
    })
    .sort((a, b) =>
      Number(b.semantic_relevance || 0) - Number(a.semantic_relevance || 0) ||
      Number(a.semantic_rank || 0) - Number(b.semantic_rank || 0) ||
      binaryCompare(a.doc_id, b.doc_id)
    )
    .slice(0, Math.max(1, Math.min(100, Number(limit || 20))))
    .map((row, index) => ({ ...row, semantic_rank: index + 1 }));
}

function rankWikiSearchCandidatesSemanticFirst(candidates) {
  return (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const ranks = { ...(candidate?.search_rank_details || {}) };
      const semantic = semanticFirstRankBonus(ranks.semantic);
      const lexical = Math.max(
        semanticFirstRankBonus(ranks.bm25),
        semanticFirstRankBonus(ranks.trigram)
      );
      const graph = semanticFirstRankBonus(ranks.graph);
      const tier = semantic > 0 ? 'semantic' : lexical > 0 ? 'lexical' : graph > 0 ? 'graph' : 'none';
      const exactTermMatches = Math.max(0, Math.min(16, Math.floor(Number(candidate?.search_exact_term_matches || 0))));
      const exactTermBonus = tier === 'lexical' ? exactTermMatches / 1000 : 0;
      const score = tier === 'semantic'
        ? SEMANTIC_FIRST_TIER_SCORES.semantic + semantic
        : tier === 'lexical'
          ? SEMANTIC_FIRST_TIER_SCORES.lexical + lexical + exactTermBonus
          : tier === 'graph'
            ? SEMANTIC_FIRST_TIER_SCORES.graph + graph
            : 0;
      return {
        ...candidate,
        search_sources: Array.isArray(candidate?.search_sources) ? [...candidate.search_sources] : candidate?.search_sources,
        search_rank_details: ranks,
        fusion_score: score,
        search_score: score,
        search_fusion_details: { tier, semantic, lexical, graph, exactTermMatches }
      };
    })
    .sort((left, right) =>
      Number(right.search_score || 0) - Number(left.search_score || 0) ||
      binaryCompare(left.path, right.path) ||
      binaryCompare(left.id, right.id)
    );
}

module.exports = {
  DEFAULT_WIKI_FUSION_CONFIG,
  reciprocalRankContribution,
  fuseWikiSearchCandidates,
  groupSemanticChunkRowsByDoc,
  rankWikiSearchCandidatesSemanticFirst
};
