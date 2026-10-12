const {
  estimateChatMessagesTokens
} = require('../../contextWindow/tokenEstimation');
const {
  isContextLengthExceeded
} = require('../../contextWindow/contextLengthError');
const { textFromTextPartsOnly } = require('../../thinkingContent');

const UPSTREAM_INPUT_TOO_LARGE = 'upstream_input_too_large';
const TERMINAL_UPSTREAM_INPUT_TOO_LARGE = 'upstream_input_too_large_after_history_reset';

function nestedErrorCode(value: any = {}) {
  return String(
    value?.code ||
    value?.error?.code ||
    value?.cause?.code ||
    value?.cause?.error?.code ||
    ''
  ).trim();
}

function isUpstreamInputTooLargeError(err: any = {}) {
  // Reverse proxies commonly return HTML rather than a structured model error.
  const status = Number(err?.status || err?.statusCode || err?.cause?.status || 0);
  return status === 413 || nestedErrorCode(err) === 'http_413' ||
    nestedErrorCode(err) === UPSTREAM_INPUT_TOO_LARGE ||
    isContextLengthExceeded(err);
}

function latestRealUserMessage(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const message = rows[index];
    if (
      String(message?.role || '') === 'user' &&
      !message?.agenticInternal &&
      !message?.agentic_internal
    ) {
      return { index, message };
    }
  }
  return { index: -1, message: null };
}

function compactReferenceList(values, max = 12) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean))]
    .slice(0, max);
}

function buildMinimalContinuationMessages(messages, options: any = {}) {
  const latest = latestRealUserMessage(messages);
  const artifactTargets = compactReferenceList(
    options.artifactTargets || options.artifact_targets || []
  );
  const boundary = [
    '[Minimal agentic continuation after context-capacity recovery]',
    'Prior assistant messages, tool results, recovery turns, and generated summaries were removed from the outbound context.',
    'Original history remains in local storage. Use session_search then session_read for exact evidence; load the session_search toolset when needed.',
    artifactTargets.length ? `Artifact targets:\n${artifactTargets.map((item) => `- ${item}`).join('\n')}` : ''
  ].filter(Boolean).join('\n\n');
  const out: any[] = [];
  if (boundary) {
    out.push({
      role: 'user',
      content: boundary,
      agenticInternal: 'history_reset_boundary'
    });
  }
  if (latest.message) {
    out.push({
      ...latest.message,
      agenticInternal: undefined,
      agentic_internal: undefined
    });
  }
  return {
    messages: out,
    latestUserIndex: latest.index,
    sourceMessageCount: Array.isArray(messages) ? messages.length : 0,
    retainedMessageCount: out.length
  };
}

function buildContextCompressionEvent(input: any = {}) {
  const beforeMessages = Array.isArray(input.beforeMessages) ? input.beforeMessages : [];
  const afterMessages = Array.isArray(input.afterMessages) ? input.afterMessages : [];
  return {
    type: 'context_compression',
    step: Number(input.step || 0),
    output: {
      strategy: String(input.strategy || 'deterministic'),
      phase: String(input.phase || 'completed'),
      reason: String(input.reason || UPSTREAM_INPUT_TOO_LARGE),
      errorCode: String(input.errorCode || input.error_code || ''),
      requestAttempt: Math.max(0, Number(input.requestAttempt || input.request_attempt || 0)),
      recoveryAttempt: Math.max(0, Number(input.recoveryAttempt || input.recovery_attempt || 0)),
      beforeMessageCount: beforeMessages.length,
      afterMessageCount: afterMessages.length,
      beforeEstimatedTokens: estimateChatMessagesTokens(beforeMessages),
      afterEstimatedTokens: estimateChatMessagesTokens(afterMessages),
      beforeRequestTokens: Math.max(0, Number(input.beforeRequestTokens || input.before_request_tokens || 0)),
      afterRequestTokens: Math.max(0, Number(input.afterRequestTokens || input.after_request_tokens || 0)),
      beforeRequestBytes: Math.max(0, Number(input.beforeRequestBytes || input.before_request_bytes || 0)),
      afterRequestBytes: Math.max(0, Number(input.afterRequestBytes || input.after_request_bytes || 0)),
      summaryChars: Math.max(0, Number(input.summaryChars || input.summary_chars || 0)),
      ...(input.metadata && typeof input.metadata === 'object' ? { metadata: input.metadata } : {})
    }
  };
}

function resolveAuthoritativeContextWindowTokens(input: any = {}) {
  const runtime = input.runtime && typeof input.runtime === 'object' ? input.runtime : {};
  const loaded = runtime.loadedContextModel === runtime.model ? Number(runtime.loadedContextWindowTokens) : 0;
  const loadedLimit = Number.isSafeInteger(loaded) && loaded > 0 ? loaded : 0;
  const limitToLoaded = (value) => loadedLimit ? Math.min(value, loadedLimit) : value;
  const storedMeta = runtime.modelMeta && typeof runtime.modelMeta === 'object'
    ? runtime.modelMeta
    : input.modelMeta && typeof input.modelMeta === 'object' ? input.modelMeta : {};
  const modelId = String(runtime.model || input.model || '').trim();
  const metadataModelId = String(storedMeta.id || storedMeta.model || storedMeta.raw?.id || '').trim();
  // Desktop can select a different model from the one stored in Admin.
  // Its metadata must not impose another model's context capacity.
  const modelMeta = modelId && metadataModelId && modelId !== metadataModelId ? {} : storedMeta;
  const overrides = runtime.modelOverrides && typeof runtime.modelOverrides === 'object'
    ? runtime.modelOverrides
    : input.modelOverrides && typeof input.modelOverrides === 'object' ? input.modelOverrides : {};
  const modelOverride = overrides[modelId] && typeof overrides[modelId] === 'object'
    ? overrides[modelId]
    : {};
  const configured = [
    runtime.contextWindowTokens,
    runtime.context_window_tokens,
    runtime.contextWindow,
    runtime.context_window,
    input.contextWindowTokens,
    input.context_window_tokens,
    modelOverride.contextWindowTokens,
    modelOverride.context_window_tokens,
    modelOverride.contextWindow,
    modelOverride.context_window
  ];
  const contextKeys = ['context_length', 'context_window', 'max_context_length', 'max_input_tokens', 'num_ctx', 'num_context'];
  const advertised = contextKeys.map((key) => modelMeta[key]);
  const modelMetaSource = String(modelMeta.contextWindowSource || modelMeta.context_window_source || '').trim();
  if (modelMetaSource === 'provider' || modelMetaSource === 'configured') {
    advertised.push(modelMeta.contextWindow || modelMeta.contextWindowTokens);
  }
  // Raw provider fields are a fallback, not an override of normalized capacity.
  advertised.push(...contextKeys.map((key) => modelMeta.raw?.[key]));
  for (const candidate of configured) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value > 0) return limitToLoaded(Math.floor(value));
  }
  if (loadedLimit) return loadedLimit;
  for (const candidate of advertised) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value > 0) return Math.floor(value);
  }
  const profile = input.modelProfile && typeof input.modelProfile === 'object'
    ? input.modelProfile
    : runtime.modelProfile && typeof runtime.modelProfile === 'object' ? runtime.modelProfile : {};
  const source = String(profile.contextWindowSource || profile.context_window_source || '').trim();
  const profileModelId = String(profile.id || profile.rawId || '').trim();
  if ((!modelId || !profileModelId || modelId === profileModelId) && (source === 'provider' || source === 'configured')) {
    const value = Number(profile.limit?.context || profile.contextWindow || profile.context_window);
    if (Number.isFinite(value) && value > 0) return limitToLoaded(Math.floor(value));
  }
  return loadedLimit;
}

function terminalContextCapacityError(cause: any = {}) {
  const err: any = new Error(TERMINAL_UPSTREAM_INPUT_TOO_LARGE);
  err.name = 'AgenticContextCapacityError';
  err.code = TERMINAL_UPSTREAM_INPUT_TOO_LARGE;
  err.upstreamCode = UPSTREAM_INPUT_TOO_LARGE;
  err.status = Number(cause?.status || 413);
  err.retryable = false;
  err.terminal = true;
  err.cause = cause;
  return err;
}

function messageText(message: any = {}) {
  return textFromTextPartsOnly(message.content ?? '');
}

module.exports = {
  TERMINAL_UPSTREAM_INPUT_TOO_LARGE,
  UPSTREAM_INPUT_TOO_LARGE,
  buildContextCompressionEvent,
  buildMinimalContinuationMessages,
  isUpstreamInputTooLargeError,
  latestRealUserMessage,
  messageText,
  resolveAuthoritativeContextWindowTokens,
  terminalContextCapacityError
};
