const { resolveRerankerRuntime } = require('./ragOptions');

function normalizeTerm(term) {
  return String(term || '').toLowerCase().replace(/[^a-z0-9_./:-]+/g, '');
}

function queryTerms(query) {
  return String(query || '')
    .split(/\s+/)
    .map(normalizeTerm)
    .filter(Boolean)
    .slice(0, 16);
}

function countMatches(source, terms) {
  const text = String(source || '').toLowerCase();
  let matches = 0;
  const matched = [];
  for (const term of terms) {
    if (!term) continue;
    if (text.includes(term)) {
      matches += 1;
      matched.push(term);
    }
  }
  return { matches, matched };
}

function reciprocal(rank) {
  const n = Number(rank);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return 1 / (60 + n);
}

function buildRationale(hit, matchedTerms, matchedPathTokens, matchedSymbols) {
  const parts = [];
  if (matchedTerms.length) parts.push(`matched terms=${matchedTerms.slice(0, 6).join(',')}`);
  if (matchedPathTokens.length) parts.push(`path=${matchedPathTokens.slice(0, 4).join(',')}`);
  if (matchedSymbols.length) parts.push(`symbols=${matchedSymbols.slice(0, 4).join(',')}`);
  if (hit.dense_rank) parts.push(`dense#${hit.dense_rank}`);
  if (hit.sparse_rank) parts.push(`sparse#${hit.sparse_rank}`);
  return parts.join(' | ');
}

function heuristicRerank(query, candidates) {
  const terms = queryTerms(query);
  return (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const body = String(candidate.retrieval_text || candidate.text || candidate.snippet || '');
      const path = String(candidate.path || candidate.source_uri || '');
      const symbols = String(candidate.symbols || candidate.matched_symbols || '');
      const termStats = countMatches(body, terms);
      const pathStats = countMatches(path, terms);
      const symbolStats = countMatches(symbols, terms);

      const baseScore = Number(candidate.score || 0);
      const denseSignal = reciprocal(candidate.dense_rank) * 3.4;
      const sparseSignal = reciprocal(candidate.sparse_rank) * 3.8;
      const matchSignal = termStats.matches * 2.2 + pathStats.matches * 2.6 + symbolStats.matches * 2.9;
      const exactPhrase = terms.length > 1 && body.toLowerCase().includes(terms.join(' ')) ? 1.4 : 0;
      const rerankScore = baseScore * 20 + denseSignal + sparseSignal + matchSignal + exactPhrase;

      return {
        ...candidate,
        rerank_score: rerankScore,
        matched_terms: termStats.matched,
        matched_path_tokens: pathStats.matched,
        matched_symbols: symbolStats.matched,
        retrieval_rationale: buildRationale(candidate, termStats.matched, pathStats.matched, symbolStats.matched)
      };
    })
    .sort(
      (a, b) =>
        Number(b.rerank_score || 0) - Number(a.rerank_score || 0) ||
        String(a.source_diversity_group || a.path || a.source_uri || '').localeCompare(
          String(b.source_diversity_group || b.path || b.source_uri || '')
        )
    );
}

async function rerankCandidates({ query, candidates, ragConfig = {}, upstreamConfig = {} }) {
  const runtime = resolveRerankerRuntime(ragConfig, upstreamConfig);
  const limited = (Array.isArray(candidates) ? candidates : []).slice(0, runtime.candidateCount);
  if (!runtime.enabled || limited.length === 0) {
    return limited.map((candidate) => ({
      ...candidate,
      rerank_score: Number(candidate.score || 0),
      retrieval_rationale: candidate.retrieval_rationale || ''
    }));
  }

  if (runtime.provider === 'heuristic' || !runtime.baseUrl) {
    return heuristicRerank(query, limited);
  }

  return heuristicRerank(query, limited);
}

module.exports = {
  rerankCandidates
};
