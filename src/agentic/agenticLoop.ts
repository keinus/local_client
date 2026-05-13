const crypto = require('node:crypto');
const { requestToolChat } = require('./openAiToolClient');
const { createAgenticToolRegistry, compactText } = require('./toolRegistry');
const { shouldUseLongFormPlanning, isLongFormRefusalText, runLongFormPlanner } = require('./longFormPlanner');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function extractTextContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function assertNotAborted(signal) {
  if (signal?.aborted) {
    const err: any = new Error(String(signal.reason || 'agentic_loop_aborted'));
    err.name = 'AbortError';
    throw err;
  }
}

function anySignal(signals) {
  const controller = new AbortController();
  const abort = (reason) => {
    if (!controller.signal.aborted) controller.abort(reason || 'aborted');
  };
  for (const signal of Array.isArray(signals) ? signals : []) {
    if (!signal) continue;
    if (signal.aborted) {
      abort(signal.reason);
      continue;
    }
    signal.addEventListener?.('abort', () => abort(signal.reason), { once: true });
  }
  return controller.signal;
}

function sanitizeMessage(message) {
  if (!message || typeof message !== 'object') return null;
  const role = String(message.role || '').trim();
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: extractTextContent(message.content ?? '')
  };
  if (role === 'tool') {
    out.tool_call_id = String(message.tool_call_id || '').trim();
    if (message.name) out.name = String(message.name || '').trim();
  }
  if (role === 'assistant' && Array.isArray(message.tool_calls)) {
    out.tool_calls = message.tool_calls;
  }
  return out;
}

function agenticSystemMessage(toolNames) {
  return {
    role: 'system',
    content: [
      'You are an agentic local RAG assistant.',
      'Use the available tools when local Wiki or conversation evidence is needed.',
      'Prefer read-only tools before answering factual questions about the local knowledge base.',
      'Use approved Wiki tools for final answer evidence; raw_search_sources is only for raw evidence inspection and is not approved answer material until materialized.',
      'Use chunk and neighbor tools when document-level search is too broad.',
      'For long report requests, plan the answer first, gather evidence in multiple focused passes, and then compose the answer in sections.',
      'Do not refuse solely because the requested answer is long; break the work into smaller internal steps.',
      'Default to complete answers: cover every sub-question and every relevant local-evidence item you found unless the user explicitly asks for a short summary.',
      'Do not omit concrete identifiers, dates, numbers, or source-specific details just to keep the answer brief.',
      'When you use evidence from tools, cite document paths or titles in the final answer.',
      `Available local tools: ${toolNames.join(', ')}.`
    ].join('\n')
  };
}

function appendAfterFirstSystem(messages, next) {
  const rows = Array.isArray(messages) ? messages : [];
  if (rows[0]?.role === 'system') return [rows[0], next, ...rows.slice(1)];
  return [next, ...rows];
}

function normalizeToolMessages(toolCall, result) {
  return {
    role: 'tool',
    tool_call_id: toolCall.id,
    name: toolCall.name,
    content: JSON.stringify(result)
  };
}

function normalizeFallbackToolMessages(toolCall, result) {
  return {
    role: 'user',
    content: [
      'Tool result JSON for the previous requested tool call.',
      JSON.stringify({
        tool: toolCall.name,
        call_id: toolCall.id,
        ...result
      })
    ].join('\n')
  };
}

async function executeToolWithTimeout(registry, call, signal, timeoutMs) {
  const timeout = clampInt(timeoutMs, 15000, 1000, 120000);
  const controller = new AbortController();
  let timer: any = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort('agentic_tool_timeout');
      const err: any = new Error('agentic_tool_timeout');
      err.name = 'AbortError';
      reject(err);
    }, timeout);
  });
  try {
    return await Promise.race([
      registry.execute(call.name, call.arguments, {
        signal: anySignal([signal, controller.signal])
      }),
      timeoutPromise
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function emitTextDeltas(emit, step, text) {
  const value = String(text || '');
  for (let index = 0; index < value.length; index += 500) {
    emit({
      type: 'text_delta',
      step,
      text: value.slice(index, index + 500)
    });
  }
}

async function runPlannedSynthesis(options: any = {}) {
  const planned = await runLongFormPlanner({
    runtime: options.runtime,
    messages: options.messages,
    registry: options.registry,
    signal: options.signal,
    emit: options.emit,
    fetchImpl: options.fetchImpl,
    extraBody: options.extraBody,
    temperature: options.temperature,
    modelProfile: options.modelProfile
  });
  const finalText = String(planned.finalText || '').trim();
  const step = Math.max(1, planned.sections.length);
  options.messages.push({
    role: 'assistant',
    content: finalText
  });
  const toolCalls = (Array.isArray(options.events) ? options.events : [])
    .filter((event) => event.type === 'tool_start').length;
  emitTextDeltas(options.emit, step, finalText);
  options.emit({ type: 'final_text', step, text: finalText, finishReason: 'stop' });
  options.emit({ type: 'done', step });
  return {
    finalText,
    finishReason: 'stop',
    steps: step,
    toolCalls,
    events: options.events,
    messages: options.messages
  };
}

async function runAgenticLoop(options: any = {}) {
  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  if (!runtime.baseUrl || !runtime.model) throw new Error('agentic_runtime_required');

  const signal = options.signal;
  const maxSteps = clampInt(options.maxSteps, 5, 1, 12);
  const registry = createAgenticToolRegistry({
    dataRoot: options.dataRoot,
    wikiConfig: options.wikiConfig,
    historyStore: options.historyStore,
    threadId: options.threadId,
    maxOutputChars: options.toolOutputMaxChars
  });
  const toolSpecs = registry.toolSpecs();
  const modelProfile = options.modelProfile || runtime.modelProfile || null;
  const events = [];
  const emit = (event) => {
    const compact = {
      ...event,
      output: event?.output && typeof event.output === 'object'
        ? {
            ...event.output,
            bodyMarkdown: event.output.bodyMarkdown ? compactText(event.output.bodyMarkdown, 1200) : undefined,
            results: Array.isArray(event.output.results) ? event.output.results.slice(0, 3) : event.output.results,
            messages: Array.isArray(event.output.messages) ? event.output.messages.slice(0, 5) : event.output.messages
          }
        : event?.output
    };
    events.push(compact);
    options.onEvent?.(compact);
  };

  let messages = (Array.isArray(options.messages) ? options.messages : [])
    .map(sanitizeMessage)
    .filter(Boolean);
  messages = appendAfterFirstSystem(messages, agenticSystemMessage(registry.names()));

  let finalText = '';
  let finishReason = '';
  let usedToolCount = 0;
  let activeReplayMode = '';
  if (modelProfile) {
    emit({
      type: 'model_profile',
      step: 0,
      output: {
        id: modelProfile.id,
        family: modelProfile.family,
        toolCallStrategy: modelProfile.toolCallStrategy,
        supportsNativeToolCalls: Boolean(modelProfile.capabilities?.toolcall),
        warnings: Array.isArray(modelProfile.warnings) ? modelProfile.warnings : []
      }
    });
  }

  if (shouldUseLongFormPlanning(messages, { longForm: options.longForm })) {
    return await runPlannedSynthesis({
      runtime,
      messages,
      registry,
      signal,
      emit,
      fetchImpl: options.fetchImpl,
      extraBody: options.extraBody,
      temperature: options.temperature,
      modelProfile,
      events
    });
  }

  for (let step = 1; step <= maxSteps; step += 1) {
    assertNotAborted(signal);
    emit({ type: 'step_start', step });
    const out = await requestToolChat({
      runtime,
      messages,
      tools: toolSpecs,
      toolChoice: 'auto',
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      extraBody: options.extraBody,
      profile: modelProfile,
      strategy: activeReplayMode === 'json_fallback' ? 'json_fallback' : undefined,
      signal,
      fetchImpl: options.fetchImpl
    });
    finishReason = out.finishReason;
    activeReplayMode = activeReplayMode || out.replayMode || 'native';
    if (out.profile || out.strategy) {
      emit({
        type: 'model_step',
        step,
        output: {
          tool_call_strategy: out.strategy || '',
          replay_mode: out.replayMode || '',
          profile: out.profile || null,
          warnings: out.requestBodyWarnings || []
        }
      });
    }

    if (!out.toolCalls.length) {
      finalText = String(out.content || '').trim();
      if (isLongFormRefusalText(finalText)) {
        emit({ type: 'plan_start', step, message: 'length_refusal_retry' });
        return await runPlannedSynthesis({
          runtime,
          messages,
          registry,
          signal,
          emit,
          fetchImpl: options.fetchImpl,
          extraBody: options.extraBody,
          temperature: options.temperature,
          modelProfile,
          events
        });
      }
      messages.push({
        role: 'assistant',
        content: finalText
      });
      emitTextDeltas(emit, step, finalText);
      emit({ type: 'final_text', step, text: finalText, finishReason });
      emit({ type: 'step_finish', step, finishReason: finishReason || 'stop' });
      emit({ type: 'done', step });
      return {
        finalText,
        finishReason: finishReason || 'stop',
        steps: step,
        toolCalls: usedToolCount,
        events,
        messages
      };
    }

    if (out.replayMode === 'json_fallback') {
      messages.push({
        role: 'assistant',
        content: String(out.rawContent || out.content || '')
      });
    } else {
      messages.push({
        role: 'assistant',
        content: String(out.content || ''),
        tool_calls: out.toolCalls.map((call) => call.raw)
      });
    }

    for (const call of out.toolCalls) {
      assertNotAborted(signal);
      usedToolCount += 1;
      emit({ type: 'tool_start', step, tool: call.name, callId: call.id, input: call.arguments });
      try {
        const result = await executeToolWithTimeout(registry, call, signal, options.toolTimeoutMs);
        emit({ type: 'tool_result', step, tool: call.name, callId: call.id, output: result });
        messages.push(out.replayMode === 'json_fallback'
          ? normalizeFallbackToolMessages(call, { ok: true, result })
          : normalizeToolMessages(call, { ok: true, result }));
      } catch (err) {
        const message = err?.message || String(err || 'tool_failed');
        emit({ type: 'tool_result', step, tool: call.name, callId: call.id, output: { ok: false, error: message } });
        messages.push(out.replayMode === 'json_fallback'
          ? normalizeFallbackToolMessages(call, { ok: false, error: message })
          : normalizeToolMessages(call, { ok: false, error: message }));
      }
    }
    emit({ type: 'step_finish', step, finishReason: 'tool-calls' });
  }

  assertNotAborted(signal);
  messages.push({
    role: 'user',
    content: 'The tool-use step limit was reached. Return the best final answer now using only the gathered tool results. Do not call more tools.'
  });
  const out = await requestToolChat({
    runtime,
    messages,
    tools: [],
    toolChoice: 'none',
    temperature: options.temperature,
    maxTokens: options.maxTokens,
    extraBody: options.extraBody,
    profile: modelProfile,
    strategy: activeReplayMode === 'json_fallback' ? 'json_fallback' : undefined,
    signal,
    fetchImpl: options.fetchImpl
  });
  finalText = String(out.content || '').trim();
  if (isLongFormRefusalText(finalText)) {
    const synthesisMessages = messages.slice(0, -1);
    emit({ type: 'plan_start', step: maxSteps + 1, message: 'length_refusal_retry' });
    return await runPlannedSynthesis({
      runtime,
      messages: synthesisMessages,
      registry,
      signal,
      emit,
      fetchImpl: options.fetchImpl,
      extraBody: options.extraBody,
      temperature: options.temperature,
      events
    });
  }
  finishReason = out.finishReason || 'stop';
  messages.push({
    role: 'assistant',
    content: finalText
  });
  emitTextDeltas(emit, maxSteps + 1, finalText);
  emit({ type: 'final_text', step: maxSteps + 1, text: finalText, finishReason });
  emit({ type: 'done', step: maxSteps + 1 });
  return {
    finalText,
    finishReason,
    steps: maxSteps + 1,
    toolCalls: usedToolCount,
    events,
    messages
  };
}

function createAgenticRunId() {
  return `agentic-${crypto.randomUUID()}`;
}

function summarizeAgenticEvents(events) {
  const rows = Array.isArray(events) ? events : [];
  return {
    step_count: rows.filter((event) => event.type === 'step_start').length,
    tool_call_count: rows.filter((event) => event.type === 'tool_start').length,
    plan_section_count: rows.filter((event) => event.type === 'section_start').length,
    tools: [...new Set(rows.filter((event) => event.type === 'tool_start').map((event) => String(event.tool || '')).filter(Boolean))]
  };
}

module.exports = {
  runAgenticLoop,
  createAgenticRunId,
  summarizeAgenticEvents
};
