const { fetchModelCatalog } = require('../modelCatalog');
const { computeThresholds } = require('../contextWindow/thresholds');
const { resolveOutputReserveTokens } = require('../contextWindow/requestPreflight');
const { DEFAULT_CONTEXT_WINDOW_TOKENS } = require('../openAiModelProfile');

function contextTokens(value) {
  const tokens = Number(value);
  return Number.isSafeInteger(tokens) && tokens > 1 ? tokens : 0;
}

async function discoverCodexContextWindow(runtime, signal) {
  const { model, modelMeta, modelProfile } = runtime;
  const configured = modelProfile?.contextWindowSource === 'configured' ? contextTokens(modelProfile.limit?.context) : 0;
  const cached = modelMeta?.id === model && modelMeta?.contextWindowSource === 'provider'
    ? contextTokens(modelMeta.contextWindow) : 0;
  const catalog = await fetchModelCatalog({
    baseUrl: runtime.baseUrl, token: runtime.token || runtime.apiKey, apiPaths: runtime.apiPaths,
    timeoutMs: 2500, signal
  }).catch(() => null);
  signal.throwIfAborted();
  const live = contextTokens(catalog?.models.find(row => row.id === model)?.contextWindow);
  const reported = live || cached;
  return configured && reported ? Math.min(configured, reported) : configured || reported;
}

function codexContextConfig(runtime) {
  const window = contextTokens(runtime.contextWindowTokens);
  if (!window) return {};
  const reserve = resolveOutputReserveTokens({}, runtime.model, runtime.modelProfile, window);
  const { auto } = computeThresholds(window, undefined, reserve);
  return { model_context_window: window, model_auto_compact_token_limit: Math.max(1, Math.floor(auto)) };
}

function readContextRejection(body) {
  let payload;
  try { payload = JSON.parse(body); } catch { payload = body; }
  const error = payload?.error ?? payload;
  const message = typeof error === 'string' ? error : String(error?.message || '');
  if (error?.code !== 'context_length_exceeded' &&
    !/\b(?:request|input|prompt) exceeds (?:the )?context window\b/i.test(message)) return null;
  const limit = message.match(/\bin the context \((\d+)\)|\bmaximum context length is\s+(\d+)/i);
  return { message, window: contextTokens(error?.context_window || limit?.[1] || limit?.[2]) };
}

function recoveryContextWindow(runtime, error) {
  const rejected = readContextRejection(error?.message || '');
  if (!rejected && error?.codexErrorInfo !== 'contextWindowExceeded') return 0;
  const current = contextTokens(runtime.contextWindowTokens);
  if (rejected?.window && (!current || rejected.window < current)) return rejected.window;
  return contextTokens(Math.floor((current || DEFAULT_CONTEXT_WINDOW_TOKENS) * 0.8));
}

module.exports = { discoverCodexContextWindow, codexContextConfig, readContextRejection, recoveryContextWindow };
