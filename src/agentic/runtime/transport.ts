const {
  isContextLengthExceeded
} = require('../../contextWindow/contextLengthError');
const { isPrematureStreamEnd } = require('../../llmStreamErrors');
const { firstToolArguments } = require('../toolSchemaValidation');

function normalizeToolCall(call: any = {}, index = 0) {
  call = call && typeof call === 'object' ? call : {};
  const raw = call.raw && typeof call.raw === 'object' ? call.raw : call;
  const fn = raw?.function && typeof raw.function === 'object' ? raw.function : {};
  const name = String(call.name || fn.name || raw?.name || '').trim();
  const args = firstToolArguments(call.arguments, fn.arguments, raw?.arguments, raw?.input, {});
  return {
    id: String(call.id || raw?.id || `call_${index}`),
    name,
    arguments: args,
    raw,
    ...(call.providerToolCallId || raw?.providerToolCallId || raw?.provider_tool_call_id
      ? { providerToolCallId: String(call.providerToolCallId || raw?.providerToolCallId || raw?.provider_tool_call_id || '').trim() }
      : {})
  };
}

function normalizeUsage(payload: any = {}, fallback: any = {}) {
  const keys = ['prompt_tokens', 'input_tokens', 'inputTokens', 'completion_tokens', 'output_tokens', 'outputTokens'];
  const hasCounts = (value) => value && keys.some((key) => value[key] != null && Number.isFinite(Number(value[key])));
  const usage = hasCounts(payload?.usage) ? payload.usage : fallback || {};
  const inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.inputTokens ?? 0);
  const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens ?? usage.outputTokens ?? 0);
  const totalTokens = Number(usage.total_tokens ?? usage.totalTokens ?? inputTokens + outputTokens);
  const available = usage.available !== false && Boolean(hasCounts(usage));
  return {
    available,
    inputTokens: Number.isFinite(inputTokens) ? inputTokens : 0,
    outputTokens: Number.isFinite(outputTokens) ? outputTokens : 0,
    totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
    cachedInputTokens: Math.max(0, Number(usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens ?? usage.cachedInputTokens) || 0)
  };
}

function normalizeAgenticTransportResponse(input: any = {}) {
  const payload = input.payload && typeof input.payload === 'object' ? input.payload : null;
  const toolCalls = (Array.isArray(input.toolCalls) ? input.toolCalls : [])
    .map(normalizeToolCall);
  const errors = Array.isArray(input.invalidToolCallErrors) ? input.invalidToolCallErrors.map(String) : [];
  for (const call of toolCalls) if (!call.name) errors.push('tool_name_required');
  return {
    payload,
    ...(Array.isArray(input.responseItems) ? { responseItems: input.responseItems } : {}),
    content: String(input.content || ''),
    rawContent: String(input.rawContent ?? input.content ?? ''),
    // A rejected response must not execute a valid subset and then retry its writes.
    toolCalls: errors.length ? [] : toolCalls,
    invalidToolCallErrors: errors,
    finishReason: String(input.finishReason || ''),
    url: String(input.url || ''),
    strategy: String(input.strategy || ''),
    replayMode: String(input.replayMode || (
      input.strategy === 'qwen_xml_fallback'
        ? 'qwen_xml_fallback'
        : input.strategy === 'json_fallback' ? 'json_fallback' : 'native'
    )),
    profile: input.profile || null,
    requestBodyWarnings: Array.isArray(input.requestBodyWarnings) ? input.requestBodyWarnings : [],
    reasoning: String(input.reasoning || input.reasoningText || ''),
    partialStreamState: input.partialStreamState && typeof input.partialStreamState === 'object' ? input.partialStreamState : null,
    usage: normalizeUsage(payload || {}, input.usage),
    // Internal repair attempts can accumulate billing usage. Context occupancy
    // and estimator calibration must use only the final physical request.
    requestUsage: normalizeUsage({}, input.requestUsage || input.usage || payload?.usage),
    requestEstimatedInputTokens: Math.max(0, Number(input.requestEstimatedInputTokens) || 0)
  };
}

function isProviderToolFallbackError(message) {
  const text = String(message?.message || message || '');
  return /agentic_llm_request_failed:(400|422):/i.test(text) && /(?:tools?|tool_choice|function.call)[^\n]{0,80}(?:not supported|unsupported|not allowed)|(?:not supported|unsupported)[^\n]{0,80}(?:tools?|tool_choice|function.call)/i.test(text);
}

function classifyAgenticTransportError(error) {
  const message = String(error?.message || error || '');
  if (isContextLengthExceeded(error)) {
    return {
      code: 'context_capacity',
      recoverable: true,
      recovery: 'compress_context',
      message
    };
  }
  if (isProviderToolFallbackError(message)) {
    return {
      code: /terminated|stream[\s_-]*trunc/i.test(message)
        ? 'provider_stream_terminated'
        : /agentic_llm_request_failed:504:/i.test(message) ? 'provider_gateway_timeout' : 'provider_tool_schema_rejected',
      recoverable: true,
      recovery: 'json_fallback',
      message
    };
  }
  if (isPrematureStreamEnd(error) || /^(?:TypeError:\s*)?terminated$/i.test(message) || /stream[\s_-]*(?:terminated|trunc)/i.test(message) || /agentic_llm_request_failed:504:/i.test(message)) {
    return { code: /504/.test(message) ? 'provider_gateway_timeout' : 'provider_stream_terminated', recoverable: true, recovery: 'retry', message };
  }
  if (/agentic_llm_invalid_json|Unexpected end of JSON|stream.*trunc/i.test(message)) {
    return {
      code: 'transport_malformed_response',
      recoverable: true,
      recovery: 'retry',
      message
    };
  }
  return {
    code: 'transport_error',
    recoverable: false,
    recovery: '',
    message
  };
}

function createOpenAiAgenticTransport(client: any = {}) {
  if (typeof client.requestToolChat !== 'function') throw new Error('request_tool_chat_required');
  return {
    name: 'openai_compatible',
    async request(options: any = {}) {
      return normalizeAgenticTransportResponse(await client.requestToolChat(options));
    },
    classifyError: classifyAgenticTransportError
  };
}

module.exports = {
  normalizeUsage,
  normalizeAgenticTransportResponse,
  classifyAgenticTransportError,
  createOpenAiAgenticTransport
};
