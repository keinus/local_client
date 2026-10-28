const { estimateChatBodyTokens } = require('../../contextWindow/tokenEstimation');

// A heuristic is not a tokenizer. Reserve uncertainty as well as output space;
// observed provider usage can raise this per-model margin during the run.
const DEFAULT_INPUT_TOKEN_SCALE = 1.15;
// nginx's 1m request-body ceiling is independent of the model token window.
const AGENTIC_REQUEST_MAX_BYTES = 1024 * 1024;
const AGENTIC_REQUEST_COMPACT_BYTES = 768 * 1024;
const AGENTIC_REQUEST_TARGET_BYTES = 512 * 1024;

function inputTokenScale(runtime: any = {}) {
  const scale = Number(runtime.agenticInputTokenScale);
  return Number.isFinite(scale) ? Math.max(DEFAULT_INPUT_TOKEN_SCALE, scale) : DEFAULT_INPUT_TOKEN_SCALE;
}

function estimateBudgetInputTokens(body: any = {}, runtime: any = {}) {
  return Math.ceil(estimateChatBodyTokens(body) * inputTokenScale(runtime));
}

function calibratedInputTokenScale(previous, estimated, measured) {
  // Small prompts are dominated by fixed chat-template overhead. Their ratio
  // must not inflate all subsequent large requests in a long-lived session.
  if (!(estimated >= 1024 && measured > 0)) return inputTokenScale({ agenticInputTokenScale: previous });
  return Math.max(inputTokenScale({ agenticInputTokenScale: previous }), measured / estimated * 1.05);
}

function truncationContextPressure(input: any = {}) {
  const context = Number(input.contextWindowTokens || 0);
  const usage = input.usage || {};
  // With unknown capacity, repeated length finishes can indicate input pressure
  // even when some visible text was emitted. Attempt bounded history recovery.
  if (!context) return input.repeated === true;
  const estimated = Number(input.estimatedInputTokens || 0);
  const reserve = Number(input.outputReserveTokens || 8192);
  return (usage.available === true && usage.inputTokens + usage.outputTokens >= context - Math.max(128, Math.floor(context * 0.01)))
    || estimated + reserve > context;
}

module.exports = { AGENTIC_REQUEST_MAX_BYTES, AGENTIC_REQUEST_COMPACT_BYTES, AGENTIC_REQUEST_TARGET_BYTES, inputTokenScale, estimateBudgetInputTokens, calibratedInputTokenScale, truncationContextPressure };
