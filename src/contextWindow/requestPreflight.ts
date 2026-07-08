const { computeThresholds, DEFAULT_AUTO_COMPACT_THRESHOLD } = require('./thresholds');
const { estimateChatBodyTokens, resolveContextWindowTokens } = require('./tokenEstimation');

function contextWindowState({ body, model, modelProfile, autoCompactThreshold }: any = {}) {
  const contextWindowTokens = resolveContextWindowTokens({ model, modelProfile });
  const thresholds = computeThresholds(
    contextWindowTokens,
    Number(autoCompactThreshold || DEFAULT_AUTO_COMPACT_THRESHOLD)
  );
  const estimatedInputTokens = estimateChatBodyTokens(body || {});
  return {
    contextWindowTokens,
    estimatedInputTokens,
    thresholds,
    warn: estimatedInputTokens >= thresholds.warn,
    auto: estimatedInputTokens >= thresholds.auto,
    hard: estimatedInputTokens >= thresholds.hard,
    fits: estimatedInputTokens < thresholds.hard
  };
}

function traceForContextWindow(state: any = {}, extra: any = {}) {
  const thresholds = state.thresholds || {};
  return {
    context_window_policy: 'token_threshold',
    context_window_tokens: Number(state.contextWindowTokens || 0),
    context_window_effective_tokens: Number(thresholds.effectiveWindow || 0),
    context_window_warn_tokens: Math.floor(Number(thresholds.warn || 0)),
    context_window_auto_tokens: Math.floor(Number(thresholds.auto || 0)),
    context_window_hard_tokens: Math.floor(Number(thresholds.hard || 0)),
    estimated_input_tokens: Math.floor(Number(state.estimatedInputTokens || 0)),
    context_window_fit: state.fits !== false,
    ...extra
  };
}

function contextWindowTooLargeError(state: any = {}) {
  const err: any = new Error(
    `context_window_input_too_large: estimated input ${Math.floor(Number(state.estimatedInputTokens || 0))} tokens exceeds hard threshold ${Math.floor(Number(state.thresholds?.hard || 0))} tokens`
  );
  err.code = 'context_window_input_too_large';
  err.status = 413;
  err.contextWindow = Number(state.contextWindowTokens || 0);
  err.estimatedInputTokens = Math.floor(Number(state.estimatedInputTokens || 0));
  err.hardThresholdTokens = Math.floor(Number(state.thresholds?.hard || 0));
  return err;
}

module.exports = {
  contextWindowState,
  contextWindowTooLargeError,
  traceForContextWindow
};
