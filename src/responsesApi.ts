const { shiftSseFrames, extractSseDataLines } = require('./sse');

function responseMessageFields(response: any = {}) {
  return ['stop', 'tool_calls'].includes(response.finishReason) && Array.isArray(response.responseItems) && response.responseItems.length
    ? { responsesItems: JSON.parse(JSON.stringify(response.responseItems)) } : {};
}

function responsesInput(messages) {
  const input = [];
  for (const message of messages || []) {
    if (message.role === 'assistant' && message.responsesItems?.length) {
      input.push(...JSON.parse(JSON.stringify(message.responsesItems)));
      continue;
    }
    if (message.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: String(message.content || '') });
      continue;
    }
    const content = typeof message.content === 'string' ? message.content
      : (message.content || []).map(part => {
        if (part.type === 'text') return { type: 'input_text', text: part.text };
        if (part.type === 'image_url') return { type: 'input_image', image_url: part.image_url.url, ...(part.image_url.detail ? { detail: part.image_url.detail } : {}) };
        throw new Error(`unsupported_responses_content:${part.type}`);
      });
    if (content.length) input.push({ role: message.role, content });
    for (const call of message.tool_calls || []) {
      input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments });
    }
  }
  return input;
}

function buildResponsesBody(body: any = {}) {
  if (body.n != null && body.n !== 1) throw new Error('unsupported_responses_parameter:n');
  if (['reasoning_budget_tokens', 'thinking_budget_tokens', 'thinking_token_budget'].some(key => body[key] != null)
    || body.reasoning?.max_tokens != null || body.thinking?.budget_tokens != null) throw new Error('unsupported_generation_option:reasoning_budget');
  const result: any = { model: body.model, input: responsesInput(body.messages), stream: true, store: false,
    include: ['reasoning.encrypted_content'] };
  for (const key of ['temperature', 'top_p', 'parallel_tool_calls', 'metadata']) {
    if (body[key] != null) result[key] = body[key];
  }
  const maxTokens = body.max_completion_tokens ?? body.max_tokens;
  if (maxTokens != null) result.max_output_tokens = maxTokens;
  if (body.reasoning_effort != null) result.reasoning = { effort: body.reasoning_effort };
  for (const key of ['effort', 'summary']) {
    if (body.reasoning?.[key] != null) result.reasoning = { ...result.reasoning, [key]: body.reasoning[key] };
  }
  if (body.prompt_cache_key || body.promptCacheKey) result.prompt_cache_key = body.prompt_cache_key || body.promptCacheKey;
  if (body.response_format) {
    const format = body.response_format;
    result.text = { format: format.type === 'json_schema' ? { type: 'json_schema', ...format.json_schema } : format };
  }
  if (body.tools?.length) result.tools = body.tools.map(tool => {
    if (tool.type !== 'function') throw new Error(`unsupported_responses_tool:${tool.type}`);
    return { type: 'function', ...tool.function, strict: tool.function.strict ?? false };
  });
  if (body.tool_choice && result.tools?.length) {
    result.tool_choice = typeof body.tool_choice === 'string' ? body.tool_choice
      : { type: 'function', name: body.tool_choice.function.name };
  }
  return result;
}

function responseError(detail: any = {}, code = 'provider_response_failed') {
  const error: any = new Error(String(detail.message || detail.code || code));
  error.code = code;
  error.upstreamError = detail;
  return error;
}

function responseCompletion(payload: any = {}) {
  if (payload.error || payload.status === 'failed') throw responseError(payload.error || {});
  if (!['completed', 'incomplete'].includes(payload.status)) throw responseError({}, 'provider_stream_terminated');
  const items = Array.isArray(payload.output) ? payload.output : [];
  const content = items.filter(item => item.type === 'message').flatMap(item => item.content || [])
    .filter(part => part.type === 'output_text').map(part => part.text || '').join('');
  const refusal = items.filter(item => item.type === 'message').flatMap(item => item.content || []).find(part => part.type === 'refusal');
  if (refusal) throw responseError({ message: refusal.refusal }, 'provider_response_refused');
  const reasoningContent = items.filter(item => item.type === 'reasoning').flatMap(item => item.summary || [])
    .map(part => part.text || '').join('');
  const calls = items.filter(item => item.type === 'function_call');
  let finishReason = calls.length ? 'tool_calls' : 'stop';
  if (payload.status === 'incomplete') {
    const reason = payload.incomplete_details?.reason;
    if (reason === 'max_output_tokens') finishReason = 'length';
    else if (reason === 'content_filter') finishReason = 'content_filter';
    else throw responseError(payload.incomplete_details || {}, 'provider_response_incomplete');
  }
  if (payload.status === 'completed' && calls.some(call => !call.call_id || !call.name || typeof call.arguments !== 'string' || (call.status && call.status !== 'completed'))) {
    throw responseError({}, 'provider_incomplete_tool_call');
  }
  return { content, reasoningContent, finishReason,
    toolCalls: payload.status === 'completed' ? calls.map(call => ({ id: call.call_id, type: 'function', function: { name: call.name, arguments: call.arguments } })) : [],
    responseItems: items, usage: payload.usage || null };
}

async function consumeResponsesResponse(response, options: any = {}) {
  const base = { status: response.status, ok: response.ok, headers: response.headers, errorText: '' };
  const sse = String(response.headers?.get?.('content-type') || '').includes('event-stream');
  if (!sse) {
    const reader = response.body?.getReader?.();
    let raw = '';
    if (reader) {
      const decoder = new TextDecoder();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          options.onActivity?.();
          raw += decoder.decode(chunk.value, { stream: true });
        }
        raw += decoder.decode();
      } finally { reader.releaseLock?.(); }
    }
    const payload = reader ? JSON.parse(raw) : await response.json();
    options.onResponseStarted?.();
    return { ...base, ...responseCompletion(payload), payload, doneSeen: true, transportMode: 'json' };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const callState = new Map();
  let buffer = '';
  let content = '';
  let reasoningContent = '';
  let terminal = null;
  const emit = (event: any = {}) => options.onEvent?.({ contentDelta: '', reasoningDelta: '', toolCallDeltas: [], finishReason: '', done: false, ...event });
  const consume = raw => {
    const data = extractSseDataLines(raw).join('\n');
    if (!data || data === '[DONE]') return;
    const event = JSON.parse(data);
    if (terminal) return;
    if (event.type === 'error' || event.type === 'response.failed') throw responseError(event.response?.error || event.error || event);
    if (event.type === 'response.completed' || event.type === 'response.incomplete') {
      terminal = { payload: event.response, ...responseCompletion(event.response) };
      return;
    }
    if (event.type === 'response.output_text.delta') {
      content += String(event.delta || '');
      emit({ contentDelta: String(event.delta || '') });
    } else if (event.type === 'response.reasoning_summary_text.delta') {
      reasoningContent += String(event.delta || '');
      emit({ reasoningDelta: String(event.delta || '') });
    } else if (event.type === 'response.output_item.added' && event.item?.type === 'function_call') {
      const item = event.item;
      callState.set(event.output_index, item);
      emit({ toolCallDeltas: [{ index: event.output_index, id: item.call_id, name: item.name, argumentsDelta: item.arguments || '' }] });
    } else if (event.type === 'response.function_call_arguments.delta') {
      const call = callState.get(event.output_index);
      if (!call) throw responseError({}, 'provider_incomplete_tool_call');
      emit({ toolCallDeltas: [{ index: event.output_index, id: call.call_id, name: call.name, argumentsDelta: String(event.delta || '') }] });
    }
  };
  try {
    while (!terminal) {
      const chunk = await reader.read();
      if (chunk.done) {
        buffer += decoder.decode();
        if (buffer.trim()) consume(buffer);
        break;
      }
      options.onActivity?.();
      buffer += decoder.decode(chunk.value, { stream: true });
      const shifted = shiftSseFrames(buffer);
      buffer = shifted.remaining;
      for (const frame of shifted.frames) consume(frame);
    }
    if (!terminal) throw responseError({}, 'provider_stream_terminated');
    if (terminal.finishReason === 'tool_calls' || terminal.finishReason === 'stop') {
      const completedIds = new Set(terminal.toolCalls.map(call => call.id));
      if ([...callState.values()].some(call => !completedIds.has(call.call_id))) throw responseError({}, 'provider_incomplete_tool_call');
    }
    // Some compatible servers send only completed output. Publish its text once.
    if (!content && terminal.content) emit({ contentDelta: terminal.content });
    if (!reasoningContent && terminal.reasoningContent) emit({ reasoningDelta: terminal.reasoningContent });
    emit({ finishReason: terminal.finishReason, done: true });
    return { ...base, ...terminal, doneSeen: true, transportMode: 'sse' };
  } catch (error) {
    error.partialAssistantText = content;
    error.partialReasoningText = reasoningContent;
    throw error;
  } finally {
    try { await reader.cancel(); } catch { /* Connection may already be aborted. */ }
    reader.releaseLock?.();
  }
}

module.exports = { buildResponsesBody, consumeResponsesResponse, responseMessageFields, responsesInput };
