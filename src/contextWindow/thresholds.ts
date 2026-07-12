const COMPACT_MAX_OUTPUT_TOKENS = 20_000;
const DEFAULT_AUTO_COMPACT_THRESHOLD = 0.7;
const WARN_PCT_OFFSET = 0.1;
const SUMMARY_RESERVE = COMPACT_MAX_OUTPUT_TOKENS;
const AUTOCOMPACT_BUFFER = 13_000;
const WARN_BUFFER = 20_000;
const HARD_BUFFER = 3_000;
const MAX_CONSECUTIVE_FAILURES = 3;

function normalizeAutoCompactThreshold(value, fallback = DEFAULT_AUTO_COMPACT_THRESHOLD) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1) return fallback;
  return n;
}

function computeThresholds(windowTokens, pct = DEFAULT_AUTO_COMPACT_THRESHOLD, reserveTokens = SUMMARY_RESERVE) {
  const window = Math.max(0, Math.floor(Number(windowTokens || 0)));
  const effectivePct = normalizeAutoCompactThreshold(pct);
  const reserve = Math.max(0, Math.min(window, Math.floor(Number(reserveTokens || 0))));
  const effectiveWindow = Math.max(0, window - reserve);
  const auto = Math.min(effectiveWindow, Math.max(effectivePct * effectiveWindow, effectiveWindow - AUTOCOMPACT_BUFFER));
  const warn = Math.max(0, Math.max((effectivePct - WARN_PCT_OFFSET) * window, auto - WARN_BUFFER));
  const hard = Math.min(effectiveWindow, Math.max(0, Math.max(effectiveWindow - HARD_BUFFER, Math.min(effectiveWindow, auto + HARD_BUFFER))));
  return { warn: Math.min(warn, hard), auto, hard, effectiveWindow, reserve };
}

module.exports = {
  AUTOCOMPACT_BUFFER,
  COMPACT_MAX_OUTPUT_TOKENS,
  DEFAULT_AUTO_COMPACT_THRESHOLD,
  HARD_BUFFER,
  MAX_CONSECUTIVE_FAILURES,
  SUMMARY_RESERVE,
  WARN_BUFFER,
  WARN_PCT_OFFSET,
  computeThresholds,
  normalizeAutoCompactThreshold
};
