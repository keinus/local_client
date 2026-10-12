const { buildContextPackage, injectAfterFirstSystem } = require('./contextAssembler');
const { transformChatBodyForModel } = require('./openAiModelTransform');
const { contextWindowState, contextWindowTooLargeError, traceForContextWindow } = require('./contextWindow/requestPreflight');

// Match the public chat proxy's allowlist; IPC metadata is not model input.
function forwardChatBody(body: any = {}) {
  const forwarded: any = { ...require('./generationOptions').pickAgenticGenerationOptions(body), model: body.model, messages: body.messages, stream: Boolean(body.stream) };
  for (const key of [
    'temperature', 'top_p', 'max_tokens', 'max_completion_tokens', 'stop', 'n',
    'presence_penalty', 'frequency_penalty', 'logit_bias', 'user', 'seed',
    'response_format', 'tools', 'tool_choice', 'parallel_tool_calls', 'logprobs',
    'top_logprobs', 'service_tier', 'stream_options'
  ]) {
    if (body[key] != null) forwarded[key] = body[key];
  }
  return forwarded;
}

function ragRequestState(body, modelProfile, ragConfig) {
  // The transport always requests streaming, including JSON-compatible calls.
  // Include model-specific system prompts, token parameter rewrites and defaults.
  const transformed = transformChatBodyForModel({ ...body, stream: true }, {
    profile: modelProfile,
    includeDefaultExtraBody: true
  }).body;
  return contextWindowState({
    body: transformed,
    model: transformed.model,
    modelProfile,
    autoCompactThreshold: ragConfig?.autoCompactThreshold
  });
}

function fitRagBodyToContextWindow({ baseBody, docHits, modelProfile = {}, ragConfig = {}, trace = {}, reserveMessages = [], fitsBody = null }: any) {
  const body = forwardChatBody(baseBody);
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const withContext = (content) => ({
    ...body,
    messages: injectAfterFirstSystem(messages, content ? { role: 'system', content } : null)
  });
  const stateFor = (content) => {
    const estimatedBody = withContext(content);
    for (const message of reserveMessages) {
      estimatedBody.messages = injectAfterFirstSystem(estimatedBody.messages, message);
    }
    const state = ragRequestState(estimatedBody, modelProfile, ragConfig);
    return typeof fitsBody === 'function' ? { ...state, fits: state.fits && fitsBody(estimatedBody) } : state;
  };
  const baseState = stateFor('');
  // No byte/character quota: the configured document count bounds selection.
  const fullPackage = buildContextPackage({ docHits, ragConfig, trace, fitsContext: () => true });
  const fullState = stateFor(fullPackage.content);
  const contextPackage = fullState.fits
    ? fullPackage
    : buildContextPackage({ docHits, ragConfig, trace, fitsContext: (content) => baseState.fits && stateFor(content).fits });
  const finalBody = withContext(contextPackage.content);
  const finalState = stateFor(contextPackage.content);
  const contextTrace = {
    ...trace,
    ...contextPackage.trace,
    ...traceForContextWindow(finalState),
    // Token estimates are integers; ceil is the first disallowed token count.
    context_window_hard_tokens: Math.ceil(finalState.thresholds.hard),
    adaptive_context_window: true,
    model_context_tokens: finalState.contextWindowTokens,
    output_reserve_tokens: finalState.outputReserveTokens,
    input_budget_tokens: Math.ceil(finalState.thresholds.hard),
    non_rag_prompt_tokens: baseState.estimatedInputTokens,
    rag_budget_tokens: Math.max(0, Math.ceil(finalState.thresholds.hard) - baseState.estimatedInputTokens - 1),
    estimated_full_input_tokens: fullState.estimatedInputTokens,
    estimated_full_rag_tokens: fullState.estimatedInputTokens - baseState.estimatedInputTokens,
    estimated_rag_context_tokens: finalState.estimatedInputTokens - baseState.estimatedInputTokens,
    estimated_total_input_tokens: finalState.estimatedInputTokens,
    full_context_fits_before_budget: fullState.fits,
    context_docs_budget: null,
    context_total_budget: null,
    context_selection_policy: 'ranked_docs_then_token_limit',
    upstream_prompt_budget_policy: 'context_window_tokens',
    upstream_prompt_budget_applied: !fullState.fits,
    upstream_prompt_budget_bytes: null,
    upstream_prompt_budget_target_bytes: null,
    upstream_prompt_estimated_bytes: Buffer.byteLength(JSON.stringify(finalBody), 'utf8')
  };
  const error = finalState.fits ? null : contextWindowTooLargeError(finalState);
  return {
    ...contextPackage,
    body: finalBody,
    trace: contextTrace,
    error: error ? { ...error, message: error.message } : null
  };
}

module.exports = { fitRagBodyToContextWindow, forwardChatBody, ragRequestState };
