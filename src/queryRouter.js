const { normalizeRagSettings } = require('./ragOptions');

function tokenizeRouteQuery(query) {
  return String(query || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function hasCodeSignals(text) {
  return /[./\\]|::|->|=>|#[A-Za-z_]|<[A-Za-z_][^>]*>|[A-Za-z_][A-Za-z0-9_]*\(|\b[A-Za-z0-9_-]+\.[a-z]{1,8}\b/.test(text);
}

function hasThemeSignals(text) {
  return /\b(overall|theme|summary|summarize|architecture|system|repo|repository|project|global|whole)\b/i.test(text);
}

function hasMultiHopSignals(text) {
  return /\b(why|how|flow|relationship|compare|difference|interact|connect|across|between)\b/i.test(text);
}

function classifyQuery(query) {
  const text = String(query || '').trim();
  const tokens = tokenizeRouteQuery(text);
  const lowered = text.toLowerCase();

  if (!text) {
    return { queryClass: 'semantic-local', tokens, hasCodeSignals: false };
  }

  if (hasThemeSignals(text) && tokens.length >= 4) {
    return { queryClass: 'global/theme', tokens, hasCodeSignals: hasCodeSignals(text) };
  }

  if (hasCodeSignals(text)) {
    if (tokens.length <= 8 || /[A-Za-z_][A-Za-z0-9_]*\(/.test(text)) {
      return { queryClass: 'code-symbol', tokens, hasCodeSignals: true };
    }
  }

  if (hasMultiHopSignals(text) && tokens.length >= 5) {
    return { queryClass: 'multi-hop', tokens, hasCodeSignals: hasCodeSignals(text) };
  }

  if (/[./_:#()[\]"'`-]/.test(text) || (tokens.length <= 4 && lowered.length <= 48)) {
    return { queryClass: 'keyword', tokens, hasCodeSignals: hasCodeSignals(text) };
  }

  return { queryClass: 'semantic-local', tokens, hasCodeSignals: hasCodeSignals(text) };
}

function resolveCandidateCounts(topK, ragConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  const multiplier = Math.max(4, Math.min(10, Number(topK || 8) * 2));
  return {
    dense: Math.max(cfg.denseCandidateMin, Math.min(cfg.denseCandidateMax, multiplier * 2)),
    sparse: Math.max(cfg.sparseCandidateMin, Math.min(cfg.sparseCandidateMax, multiplier * 2))
  };
}

function resolveDocWeights(route) {
  switch (route.queryClass) {
    case 'keyword':
      return { dense: 0.85, sparse: 1.35 };
    case 'code-symbol':
      return { dense: 0.8, sparse: 1.4 };
    case 'multi-hop':
      return { dense: 1.25, sparse: 0.95 };
    case 'global/theme':
      return { dense: 1.3, sparse: 0.9 };
    default:
      return { dense: 1.15, sparse: 1.0 };
  }
}

function resolveCodeWeights(route) {
  switch (route.queryClass) {
    case 'code-symbol':
      return { dense: 0.9, sparse: 1.45 };
    case 'keyword':
      return { dense: 0.95, sparse: 1.25 };
    case 'multi-hop':
      return { dense: 1.25, sparse: 1.0 };
    case 'global/theme':
      return { dense: 1.15, sparse: 1.0 };
    default:
      return { dense: 1.1, sparse: 1.0 };
  }
}

function assessConfidence(fusedRows, denseRows, sparseRows) {
  const topScore = Number(fusedRows?.[0]?.score || 0);
  const secondScore = Number(fusedRows?.[1]?.score || 0);
  const denseTop = String(denseRows?.[0]?.chunk_id || denseRows?.[0]?.candidate_id || '');
  const sparseTop = String(sparseRows?.[0]?.chunk_id || sparseRows?.[0]?.candidate_id || '');
  const disagreement = Boolean(denseTop && sparseTop && denseTop !== sparseTop);
  const margin = topScore - secondScore;
  const lowConfidence = topScore < 0.028 || margin < 0.003 || disagreement || fusedRows.length === 0;
  return {
    topScore,
    secondScore,
    margin,
    disagreement,
    lowConfidence
  };
}

function shouldUseExpansion(route, confidence, ragConfig = {}) {
  const cfg = normalizeRagSettings(ragConfig);
  if (cfg.queryExpansionMode === 'off') return false;
  if (cfg.queryExpansionMode === 'always') return cfg.queryExpansionMaxQueries > 0;
  if (cfg.queryExpansionMaxQueries <= 0) return false;
  if (route.queryClass === 'multi-hop' || route.queryClass === 'global/theme') return true;
  return Boolean(confidence?.lowConfidence);
}

module.exports = {
  classifyQuery,
  resolveCandidateCounts,
  resolveDocWeights,
  resolveCodeWeights,
  assessConfidence,
  shouldUseExpansion
};
