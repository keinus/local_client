const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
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

// Mirror the bundled models-manager defaults. Codex clamps model_context_window
// to the catalog maximum (272k for unknown models) before applying its percentage.
async function writeCodexContextCatalog(home, runtime) {
  const window = contextTokens(runtime.contextWindowTokens);
  if (!window) return null;
  const model = runtime.model;
  const root = path.resolve(__dirname, '../../../resources/codex-models');
  const { models } = require(path.join(root, 'models.json'));
  const suffix = model.replace(/^[a-zA-Z0-9_-]+\/([^/]+)$/, '$1');
  const byPrefix = (id) => models.filter(row => id.startsWith(row.slug))
    .sort((a, b) => b.slug.length - a.slug.length)[0];
  const template = byPrefix(model) || byPrefix(suffix) || {
    display_name: model, supported_reasoning_levels: [], shell_type: 'shell_command',
    visibility: 'none', supported_in_api: true, priority: 99,
    model_messages: { instructions_template: await fs.promises.readFile(path.join(root, 'prompt.md'), 'utf8') },
    supports_reasoning_summary_parameter: true, default_reasoning_summary: 'auto',
    support_verbosity: false, truncation_policy: { mode: 'bytes', limit: 10000 },
    supports_image_detail_original: false, experimental_supported_tools: []
  };
  const entry = { ...template, slug: model, context_window: window, max_context_window: window,
    effective_context_window_percent: 100 };
  const file = path.join(home, 'model-catalog-' + randomUUID() + '.json');
  await fs.promises.writeFile(file, JSON.stringify({ models: [entry] }), { flag: 'wx', mode: 0o600 });
  return file;
}

function codexCompletionLimit(runtime) {
  const limit = runtime.modelProfile?.generation?.maxCompletionTokens;
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined;
}

function codexContextConfig(runtime) {
  const window = contextTokens(runtime.contextWindowTokens);
  if (!window) return {};
  const reserve = resolveOutputReserveTokens({ max_completion_tokens: codexCompletionLimit(runtime) }, runtime.model, runtime.modelProfile, window);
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

module.exports = { discoverCodexContextWindow, writeCodexContextCatalog, codexCompletionLimit, codexContextConfig, readContextRejection, recoveryContextWindow };
