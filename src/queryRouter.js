const { normalizeRagSettings } = require('./ragOptions');
const { buildSearchFingerprint } = require('./textNormalization');

const THEME_TERMS = new Set([
  'overall', 'theme', 'summary', 'summarize', 'architecture', 'system', 'repo', 'repository', 'project', 'global', 'whole',
  '전체', '전반', '요약', '구조', '아키텍처', '시스템', '흐름'
]);
const MULTI_HOP_TERMS = new Set([
  'why', 'how', 'flow', 'relationship', 'compare', 'difference', 'interact', 'connect', 'across', 'between',
  '왜', '어떻게', '흐름', '관계', '비교', '차이', '연결'
]);
const CODE_HINT_TERMS = new Set([
  'function', 'class', 'file', 'module', 'symbol', 'path', 'method', 'api', 'import',
  '함수', '클래스', '파일', '모듈', '심볼', '경로', '메서드', '구현'
]);

function hasCodeSignals(text) {
  const fingerprint = buildSearchFingerprint(text, { maxTokens: 48, dropStopwords: true });
  return (
    /[./\\]|::|->|=>|#[A-Za-z_]|<[A-Za-z_][^>]*>|[A-Za-z_][A-Za-z0-9_]*\(|\b[\p{L}\p{N}_-]+\.[a-z]{1,8}\b/iu.test(text) ||
    fingerprint.tokens.some((token) => CODE_HINT_TERMS.has(token))
  );
}

function hasThemeSignals(text) {
  const fingerprint = buildSearchFingerprint(text, { maxTokens: 48, dropStopwords: true });
  return fingerprint.tokens.some((token) => THEME_TERMS.has(token));
}

function hasMultiHopSignals(text) {
  const fingerprint = buildSearchFingerprint(text, { maxTokens: 48, dropStopwords: true });
  return fingerprint.tokens.some((token) => MULTI_HOP_TERMS.has(token));
}

function classifyQuery(query) {
  const text = String(query || '').trim();
  const fingerprint = buildSearchFingerprint(text, { maxTokens: 64, dropStopwords: true });
  const tokens = fingerprint.tokens;
  const lowered = fingerprint.normalized;
  const codeSignals = hasCodeSignals(text);

  if (!text) {
    return { queryClass: 'semantic-local', tokens, hasCodeSignals: false };
  }

  if (hasThemeSignals(text) && tokens.length >= 2) {
    return { queryClass: 'global/theme', tokens, hasCodeSignals: codeSignals };
  }

  if (codeSignals) {
    if (tokens.length <= 10 || /[\p{L}_][\p{L}\p{N}_]*\(/iu.test(text)) {
      return { queryClass: 'code-symbol', tokens, hasCodeSignals: true };
    }
  }

  if (hasMultiHopSignals(text) && tokens.length >= 2) {
    return { queryClass: 'multi-hop', tokens, hasCodeSignals: codeSignals };
  }

  if (/[./_:#()[\]"'`-]/.test(text) || (tokens.length <= 5 && lowered.length <= 64)) {
    return { queryClass: 'keyword', tokens, hasCodeSignals: codeSignals };
  }

  return { queryClass: 'semantic-local', tokens, hasCodeSignals: codeSignals };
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
