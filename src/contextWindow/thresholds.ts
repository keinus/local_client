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

function computeThresholds(windowTokens, pct = DEFAULT_AUTO_COMPACT_THRESHOLD) {
  const window = Math.max(0, Math.floor(Number(windowTokens || 0)));
  const effectivePct = normalizeAutoCompactThreshold(pct);
  const effectiveWindow = Math.max(0, window - SUMMARY_RESERVE);
  const auto = Math.max(effectivePct * window, effectiveWindow - AUTOCOMPACT_BUFFER);
  const warn = Math.max(0, Math.max((effectivePct - WARN_PCT_OFFSET) * window, auto - WARN_BUFFER));
  const hard = Math.min(window, Math.max(effectiveWindow - HARD_BUFFER, auto + HARD_BUFFER));
  return { warn, auto, hard, effectiveWindow };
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
