const DEFAULT_WIKI_FUSION_CONFIG = Object.freeze({
  rrfK: 60,
  annWeight: 1,
  bm25Weight: 0.85,
  ngramWeight: 0.7,
  exactWeight: 1.2,
  maxChunksPerDoc: 3,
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
  const semanticWeight = nonNegativeNumber(config.semanticWeight, DEFAULT_WIKI_FUSION_CONFIG.semanticWeight);
  const lexicalWeight = nonNegativeNumber(config.lexicalWeight, DEFAULT_WIKI_FUSION_CONFIG.lexicalWeight);
  return {
    rrfK: positiveNumber(config.rrfK, DEFAULT_WIKI_FUSION_CONFIG.rrfK),
    annWeight: nonNegativeNumber(config.annWeight, semanticWeight),
    bm25Weight: nonNegativeNumber(config.bm25Weight, lexicalWeight),
    ngramWeight: nonNegativeNumber(config.ngramWeight, DEFAULT_WIKI_FUSION_CONFIG.ngramWeight),
    exactWeight: nonNegativeNumber(config.exactWeight, DEFAULT_WIKI_FUSION_CONFIG.exactWeight),
    maxChunksPerDoc: Math.max(1, Math.min(10, Math.floor(positiveNumber(config.maxChunksPerDoc, DEFAULT_WIKI_FUSION_CONFIG.maxChunksPerDoc)))),
    semanticWeight,
    lexicalWeight,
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
        search_score_kind: 'rank_fusion',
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

function groupWikiChunkCandidatesByDoc(rows, channel, limit = 100) {
  const channelName = String(channel || '').trim();
  const groups = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row, index) => {
    const docId = String(row?.doc_id || row?.id || '').trim();
    if (!docId) return;
    const rank = Math.max(1, Number(row?.rank || index + 1));
    const existing = groups.get(docId) || {
      ...row,
      id: docId,
      doc_id: docId,
      channel_rank: rank,
      channel: channelName,
      matched_chunks: []
    };
    if (rank < Number(existing.channel_rank || Number.MAX_SAFE_INTEGER)) {
      for (const [key, value] of Object.entries(row || {})) existing[key] = value;
      existing.channel_rank = rank;
    }
    const chunkId = String(row?.chunk_id || '').trim();
    if (chunkId && !existing.matched_chunks.some((chunk) => String(chunk.chunk_id || '') === chunkId)) {
      existing.matched_chunks.push({
        chunk_id: chunkId,
        chunk_index: Number(row?.chunk_index || 0),
        revision: Number(row?.revision ?? row?.indexed_revision ?? 0),
        char_start: Number(row?.char_start ?? row?.start_offset ?? 0),
        char_end: Number(row?.char_end ?? row?.end_offset ?? 0),
        start_line: Number(row?.start_line || 1),
        end_line: Number(row?.end_line || 1),
        heading: String(row?.heading || ''),
        raw_score: Number(row?.raw_score ?? row?._score ?? row?._distance ?? 0),
        rank,
        source_ranks: { [channelName]: rank },
        sources: [channelName]
      });
    }
    groups.set(docId, existing);
  });
  return Array.from(groups.values())
    .sort((left, right) =>
      Number(left.channel_rank || 0) - Number(right.channel_rank || 0) ||
      binaryCompare(left.path, right.path) ||
      binaryCompare(left.doc_id, right.doc_id)
    )
    .slice(0, Math.max(1, Math.min(1000, Number(limit || 100))))
    .map((row, index) => ({ ...row, channel_rank: index + 1 }));
}

function mergeWikiMatchedChunks(current, incoming, maxChunksPerDoc, preferredChannel = '') {
  const byId = new Map();
  for (const chunk of [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const chunkId = String(chunk?.chunk_id || '').trim();
    if (!chunkId) continue;
    const existing = byId.get(chunkId);
    if (!existing) {
      byId.set(chunkId, {
        ...chunk,
        sources: [...new Set(Array.isArray(chunk?.sources) ? chunk.sources.map(String) : [])]
      });
      continue;
    }
    existing.rank = Math.min(Number(existing.rank || Number.MAX_SAFE_INTEGER), Number(chunk.rank || Number.MAX_SAFE_INTEGER));
    existing.source_ranks = { ...existing.source_ranks, ...chunk.source_ranks };
    existing.sources = [...new Set([...(existing.sources || []), ...(chunk.sources || [])].map(String))];
  }
  return Array.from(byId.values())
    .sort((left, right) =>
      (preferredChannel ? Number(right.sources.includes(preferredChannel)) - Number(left.sources.includes(preferredChannel)) : 0) ||
      (preferredChannel && left.sources.includes(preferredChannel) && right.sources.includes(preferredChannel)
        ? Number(left.source_ranks?.[preferredChannel] || left.rank) - Number(right.source_ranks?.[preferredChannel] || right.rank) : 0) ||
      Number(left.rank || 0) - Number(right.rank || 0) ||
      Number(left.chunk_index || 0) - Number(right.chunk_index || 0) ||
      binaryCompare(left.chunk_id, right.chunk_id)
    )
    .slice(0, maxChunksPerDoc);
}

function mergeWikiDocumentCandidates(channelGroups, config: any = {}) {
  const cfg = normalizeFusionConfig(config);
  const merged = new Map();
  for (const [channel, rows] of Object.entries(channelGroups || {})) {
    for (const row of Array.isArray(rows) ? rows : []) {
      const docId = String(row?.doc_id || row?.id || '').trim();
      if (!docId) continue;
      const existing = merged.get(docId) || {
        ...row,
        id: docId,
        doc_id: docId,
        search_sources: [],
        search_rank_details: {},
        search_raw_scores: {},
        matched_chunks: []
      };
      const rank = Math.max(1, Number(row?.channel_rank || row?.rank || 1));
      existing.search_rank_details[channel] = existing.search_rank_details[channel]
        ? Math.min(Number(existing.search_rank_details[channel]), rank)
        : rank;
      existing.search_raw_scores[channel] = Number(row?.raw_score ?? row?._score ?? row?._distance ?? 0);
      if (!existing.search_sources.includes(channel)) existing.search_sources.push(channel);
      // Defer the final evidence quota until the document's selected channel
      // is known; a BM25 supplement needs its lexical evidence, not ANN rank40.
      existing.matched_chunks = mergeWikiMatchedChunks(existing.matched_chunks, row?.matched_chunks,
        cfg.maxChunksPerDoc * (config.searchRankingMode === 'vector_first' ? 5 : 1),
        config.searchRankingMode === 'vector_first' ? 'ann' : '');
      if (channel === 'ann') {
        existing.semantic_relevance = Number(row.semantic_relevance ?? row.relevance ?? 0);
        existing.semantic_distance = row.distance;
      }
      for (const key of ['path', 'title', 'summary', 'layer', 'status', 'freshness_status', 'doc_type', 'type', 'tags', 'tags_text', 'revision']) {
        if ((existing[key] == null || existing[key] === '') && row?.[key] != null) existing[key] = row[key];
      }
      merged.set(docId, existing);
    }
  }
  return Array.from(merged.values());
}

function rankWikiCandidatesByWeightedRrf(candidates, config: any = {}) {
  const cfg = normalizeFusionConfig(config);
  const channelWeights = {
    ann: cfg.annWeight,
    bm25: cfg.bm25Weight,
    ngram: cfg.ngramWeight,
    exact: cfg.exactWeight,
    graph: cfg.graphWeight
  };
  return (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const ranks = { ...(candidate?.search_rank_details || {}) };
      const details: any = {};
      let score = 0;
      for (const [channel, weight] of Object.entries(channelWeights)) {
        const contribution = reciprocalRankContribution(ranks[channel], weight, cfg.rrfK);
        details[channel] = contribution;
        score += contribution;
      }
      return {
        ...candidate,
        search_sources: Array.isArray(candidate?.search_sources) ? [...candidate.search_sources] : [],
        search_rank_details: ranks,
        fusion_score: score,
        search_score: score,
        search_score_kind: 'rank_fusion',
        search_fusion_details: details
      };
    })
    .sort((left, right) => {
      const leftRanks = Object.values(left.search_rank_details || {}).map(Number).filter(Number.isFinite);
      const rightRanks = Object.values(right.search_rank_details || {}).map(Number).filter(Number.isFinite);
      return Number(right.fusion_score || 0) - Number(left.fusion_score || 0) ||
        Number(Boolean(right.search_rank_details?.exact)) - Number(Boolean(left.search_rank_details?.exact)) ||
        Math.min(...rightRanks, Number.MAX_SAFE_INTEGER) - Math.min(...leftRanks, Number.MAX_SAFE_INTEGER) ||
        binaryCompare(left.path, right.path) ||
        binaryCompare(left.doc_id || left.id, right.doc_id || right.id);
    });
}

function moveDenseCandidate(candidates, from, to) {
  return [...candidates.slice(0, to), candidates[from], ...candidates.slice(to, from), ...candidates.slice(from + 1)];
}

function rankDenseCandidates(candidates, weight, hasLiteralTerm) {
  if (!weight || !candidates.every(row => typeof row.semantic_distance === 'number'
    && Number.isFinite(row.semantic_distance) && row.semantic_distance >= 0 && row.semantic_distance <= 2)) return candidates;
  if (!hasLiteralTerm) {
    // One candidate supported by both channels can advance through nearby
    // vector results. Keep every other document in its original relative order.
    const leader = candidates.findIndex(row => Number(row.search_rank_details?.bm25) === 1);
    if (leader > 0) {
      const cutoff = candidates[leader].semantic_distance - weight;
      let destination = leader;
      while (destination > 0 && candidates[destination - 1].semantic_distance > cutoff) destination -= 1;
      if (destination < leader) return moveDenseCandidate(candidates, leader, destination);
    }
  }
  // Keep the existing bounded tie-break when the lexical leader did not move.
  if (!candidates.length || Number(candidates[0].search_rank_details?.bm25) > 0) return candidates;
  const adjusted = row => {
    const rank = Number(row.search_rank_details?.bm25);
    return row.semantic_distance - (Number.isInteger(rank) && rank > 0 ? weight / rank : 0);
  };
  let best = 0;
  for (let index = 1; index < candidates.length; index += 1) {
    if (adjusted(candidates[index]) < adjusted(candidates[best])) best = index;
  }
  return best ? moveDenseCandidate(candidates, best, 0) : candidates;
}

// An ordered union with a bounded tie-break within the vector channel. Call after
// current-head validation so deleted/stale candidates cannot consume quotas.
function selectWikiCandidatesVectorFirst(candidates, config: any = {}) {
  const integer = (value, fallback, min, max) => {
    const number = Number(value ?? fallback);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.floor(number))) : fallback;
  };
  const limit = integer(config.limit, 25, 1, 1000);
  const appendLimit = integer(config.bm25AppendTopN, 2, 0, 1000);
  const graphLimit = integer(config.graphAppendTopN, 3, 0, 1000);
  const minimum = Math.min(appendLimit, integer(config.bm25MinAppend, 0, 0, 1000));
  const rows = Array.isArray(candidates) ? candidates : [];
  const id = row => String(row.doc_id || row.id || '');
  const channel = name => rows.filter(row => Number(row.search_rank_details?.[name]) > 0)
    .sort((a, b) => Number(a.search_rank_details[name]) - Number(b.search_rank_details[name])
      || binaryCompare(a.path, b.path) || binaryCompare(id(a), id(b)));
  const configuredWeight = config.denseLexicalWeight ?? 0.01;
  const denseLexicalWeight = typeof configuredWeight === 'number' && Number.isFinite(configuredWeight)
    ? Math.max(0, Math.min(0.05, configuredWeight)) : 0.01;
  const dense = rankDenseCandidates(channel('ann'), denseLexicalWeight, config.hasLiteralTerm === true);
  const bm25 = channel('bm25');
  // Keep independent supplement slots even when graph is disabled or empty.
  // Only requests larger than the configured union grow the vector allocation.
  const denseTarget = Math.min(dense.length, limit, Math.max(integer(config.denseTopK, 20, 1, 1000), limit - appendLimit - graphLimit));
  let selectedDense = dense.slice(0, denseTarget);
  const uniqueBm25 = selected => {
    const ids = new Set(selected.map(id));
    return bm25.filter(row => !ids.has(id(row)));
  };
  // Reserve only for genuinely additional candidates. Do not manufacture
  // novelty by removing a dense document merely to relabel it as BM25.
  // Spare capacity (e.g. dense20 at cap25) must never reduce the dense prefix.
  const maxDrop = uniqueBm25(selectedDense).length
    ? Math.min(denseTarget, Math.max(0, minimum - (limit - denseTarget))) : 0;
  const achievable = selected => Math.min(minimum, uniqueBm25(selected).length, limit - selected.length);
  for (let drop = 1; drop <= maxDrop && achievable(selectedDense) < minimum; drop += 1) {
    const trial = dense.slice(0, denseTarget - drop);
    if (achievable(trial) > achievable(selectedDense)) selectedDense = trial;
  }
  const selected = [];
  const seen = new Set();
  const append = (items, tier, maxCount) => {
    let added = 0;
    for (const row of items) {
      if (selected.length >= limit || added >= maxCount) break;
      if (!id(row) || seen.has(id(row))) continue;
      seen.add(id(row));
      selected.push({ ...row, search_tier: tier });
      added += 1;
    }
    return added;
  };
  append(selectedDense, 'dense', selectedDense.length);
  const bm25Added = append(bm25, dense.length ? 'bm25_append' : 'bm25_fallback', dense.length ? appendLimit : limit);
  // Metadata matching is a fallback when semantic retrieval has no candidates.
  // It never votes a weak lexical match above an accepted vector result.
  if (!dense.length && config.lexicalFallback !== false) {
    append(channel('exact'), 'exact_fallback', limit);
    append(channel('ngram'), 'ngram_fallback', limit);
  }
  const graphAdded = config.includeGraph === true ? append(channel('graph'), 'graph_expand', graphLimit) : 0;
  const hits = selected.map((row, index) => ({ ...row,
    matched_chunks: mergeWikiMatchedChunks(row.matched_chunks, [], row.search_tier === 'graph_expand' ? 1 : normalizeFusionConfig(config).maxChunksPerDoc,
      row.search_tier === 'dense' ? 'ann' : row.search_tier.startsWith('bm25') ? 'bm25' : 'graph'),
    search_order: index + 1,
    search_score: 1 / (index + 1),
    search_score_kind: 'retrieval_order',
    search_fusion_details: { tier: row.search_tier }
  }));
  const denseIds = new Set(selectedDense.map(id));
  return { hits, trace: {
    mode: 'vector_first', limit, denseTarget, denseSelected: selectedDense.length, denseLexicalWeight,
    bm25AppendTopN: appendLimit, bm25MinAppend: minimum,
    graphAppendTopN: graphLimit, graphAdded,
    bm25Added, bm25UniqueAvailable: uniqueBm25(selectedDense).length,
    bm25DuplicatesMerged: bm25.filter(row => denseIds.has(id(row))).length,
    denseReservedForBm25: denseTarget - selectedDense.length,
    bm25MinimumShortfall: Math.max(0, minimum - bm25Added),
    fallback: !dense.length,
    omitted: rows.filter(row => !seen.has(id(row))).map(row => ({
      id: id(row), reason: row.search_rank_details?.ann ? 'dense_limit'
        : row.search_rank_details?.bm25 ? 'bm25_append_limit'
          : row.search_rank_details?.graph ? 'graph_append_limit_or_disabled' : 'supplement_disabled_or_limit'
    }))
  } };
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
  groupWikiChunkCandidatesByDoc,
  mergeWikiDocumentCandidates,
  rankWikiCandidatesByWeightedRrf,
  selectWikiCandidatesVectorFirst,
  rankWikiSearchCandidatesSemanticFirst
};
