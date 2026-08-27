const crypto = require('node:crypto');
const { requestToolChat } = require('./openAiToolClient');
const { createAgenticToolRegistry, compactText } = require('./toolRegistry');
const { shouldUseLongFormPlanning, runLongFormPlanner } = require('./longFormPlanner');
const { buildAgenticSystemPrompt, buildCoreAgenticInstructions } = require('./promptBuilder');
const { formatPrompt } = require('../promptResources');
const { textFromTextPartsOnly } = require('../thinkingContent');
const { isQwenToolCallProfile, stringifyQwenToolResult } = require('../qwenAgenticSupport');
const {
  classifyAgenticResponseFailure,
  recoveryInstruction,
  recordRepeatedRecovery,
  createRepeatedRecoveryError
} = require('./runtime/responseRecovery');
const { resolveToolExecutionTimeoutMs } = require('./runtime/toolExecutor');
const { createIterationBudget, normalizeStepLimit } = require('./runtime/iterationBudget');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

const extractTextContent = textFromTextPartsOnly;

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

function agenticSystemMessage(toolNames, options: any = {}) {
  if (options.workspaceContext?.workspaceId) {
    try {
      const built = buildAgenticSystemPrompt({
        dataRoot: options.dataRoot,
        workspaceContext: options.workspaceContext,
        toolNames,
        sessionId: options.sessionId || options.threadId || '',
        model: options.runtime?.model || ''
      });
      return {
        role: 'system',
        content: built.systemPrompt,
        promptSnapshotHash: built.snapshotHash
      };
    } catch {
      return {
        role: 'system',
        content: [
          buildCoreAgenticInstructions(toolNames, options.runtime?.model || ''),
          '',
          `Workspace id: ${options.workspaceContext.workspaceId}`,
          `Workspace root: ${options.workspaceContext.workspaceRoot || ''}`
        ].join('\n')
      };
    }
  }
  return {
    role: 'system',
    content: buildCoreAgenticInstructions(toolNames, options.runtime?.model || '')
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
    content: formatPrompt('agentic/fallback-tool-result.user.md', {
      toolResultJson: JSON.stringify({
        tool: toolCall.name,
        call_id: toolCall.id,
        ...result
      })
    })
  };
}

async function executeToolWithTimeout(registry, call, signal, timeoutMs, options: any = {}) {
  const timeout = resolveToolExecutionTimeoutMs(call, {
    timeoutMs: clampInt(timeoutMs, 300000, 1000, 1800000)
  });
  const controller = new AbortController();
  let timer: any = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort('agentic_tool_timeout');
      const err: any = new Error('agentic_tool_timeout');
      err.name = 'AbortError';
      err.code = 'agentic_tool_timeout';
      err.timeoutMs = timeout;
      err.status = 'failed';
      reject(err);
    }, timeout);
  });
  try {
    return await Promise.race([
      registry.execute(call.name, call.arguments, {
        signal: anySignal([signal, controller.signal]),
        runId: options.runId || '',
        sessionId: options.sessionId || '',
        workspaceId: options.workspaceId || '',
        toolCallId: call.id,
        toolName: call.name,
        toolArguments: call.arguments || {},
        onEvent: (event: any = {}) => {
          options.onEvent?.({
            type: event.type || 'tool_delta',
            ...event,
            tool: event.tool || call.name,
            callId: event.callId || call.id
          });
        }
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

function emitStepTextDeltas(emit, step, text) {
  const value = String(text || '');
  if (!value.trim()) return;
  for (let index = 0; index < value.length; index += 500) {
    emit({
      type: 'step_text_delta',
      step,
      text: value.slice(index, index + 500)
    });
  }
}

function emitStreamingModelDelta(emit, step, streamed, delta) {
  const attemptId = String(delta?.attemptId || delta?.attempt_id || '').trim();
  const attemptFields = attemptId ? { attemptId } : {};
  const text = String(delta?.delta || delta?.content || delta?.text || '');
  if (text) {
    streamed.text += text;
    emit({ type: 'text_delta', step, text, ...attemptFields });
  }
  const reasoning = String(delta?.reasoning || delta?.reasoning_content || '');
  if (reasoning) {
    streamed.reasoning += reasoning;
    emit({ type: 'reasoning_delta', step, reasoning, ...attemptFields });
  }
  const toolCallDelta = delta?.toolCallDelta || delta?.tool_call_delta;
  if (toolCallDelta && typeof toolCallDelta === 'object') {
    const input: any = {
      index: Number(toolCallDelta.index || 0) || 0
    };
    const argsDelta = String(toolCallDelta.argumentsDelta || toolCallDelta.arguments_delta || '');
    const argsPreview = String(toolCallDelta.arguments || '').slice(-1200);
    if (argsDelta) input.argumentsDelta = argsDelta.slice(-1200);
    if (argsPreview) input.argumentsPreview = argsPreview;
    emit({
      type: 'tool_call_delta',
      step,
      tool: String(toolCallDelta.name || '').trim(),
      callId: String(toolCallDelta.id || '').trim(),
      input,
      ...attemptFields
    });
  }
}

function emitModelStreamAttempt(emit, step, streamed, attempt: any = {}) {
  const status = String(attempt.status || '').trim();
  const attemptId = String(attempt.attemptId || attempt.attempt_id || '').trim();
  if (!attemptId || !['start', 'commit', 'superseded', 'failed'].includes(status)) return;
  if (!(streamed.attemptSnapshots instanceof Map)) streamed.attemptSnapshots = new Map();
  if (status === 'start') {
    streamed.attemptSnapshots.set(attemptId, {
      textChars: String(streamed.text || '').length,
      reasoningChars: String(streamed.reasoning || '').length
    });
  } else if (status === 'superseded') {
    const snapshot = streamed.attemptSnapshots.get(attemptId);
    if (snapshot) {
      streamed.text = String(streamed.text || '').slice(0, snapshot.textChars);
      streamed.reasoning = String(streamed.reasoning || '').slice(0, snapshot.reasoningChars);
    }
    streamed.attemptSnapshots.delete(attemptId);
  } else if (status === 'commit') {
    streamed.attemptSnapshots.delete(attemptId);
  }
  emit({
    type: `model_attempt_${status}`,
    step,
    attemptId,
    output: {
      mode: String(attempt.mode || '').trim(),
      reason: String(attempt.reason || '').trim(),
      ...(Array.isArray(attempt.errors) ? { errors: attempt.errors.slice(0, 8) } : {}),
      ...(attempt.error ? { error: String(attempt.error).slice(0, 500) } : {})
    }
  });
}

function normalizeQwenToolMessages(toolCall, result) {
  return {
    role: 'user',
    content: formatPrompt('agentic/qwen-tool-result.user.md', {
      toolResultJson: stringifyQwenToolResult({
        tool: toolCall.name,
        call_id: toolCall.id,
        ...result
      })
    })
  };
}

function isTextToolReplayMode(value) {
  return value === 'json_fallback' || value === 'qwen_xml_fallback';
}

function activeToolReplayStrategy(value) {
  return isTextToolReplayMode(value) ? value : undefined;
}

function normalizeReplayToolMessages(toolCall, result, replayMode) {
  if (replayMode === 'qwen_xml_fallback') return normalizeQwenToolMessages(toolCall, result);
  if (replayMode === 'json_fallback') return normalizeFallbackToolMessages(toolCall, result);
  return normalizeToolMessages(toolCall, result);
}

function emitUnstreamedTextDeltas(emit, step, finalText, streamedText) {
  const full = String(finalText || '');
  const streamed = String(streamedText || '');
  if (!full) return;
  if (!streamed) {
    emitTextDeltas(emit, step, full);
    return;
  }
  if (full.startsWith(streamed)) {
    emitTextDeltas(emit, step, full.slice(streamed.length));
  }
}

function emitUnstreamedStepTextDeltas(emit, step, text, streamedText) {
  const full = String(text || '');
  const streamed = String(streamedText || '');
  if (!full.trim()) return;
  if (!streamed) {
    emitStepTextDeltas(emit, step, full);
    return;
  }
  if (full.startsWith(streamed)) {
    emitStepTextDeltas(emit, step, full.slice(streamed.length));
    return;
  }
  const trimmedFull = full.trim();
  const trimmedStreamed = streamed.trim();
  if (trimmedStreamed && trimmedFull.startsWith(trimmedStreamed)) {
    emitStepTextDeltas(emit, step, trimmedFull.slice(trimmedStreamed.length));
  }
}

function toolNamesFromSpecs(specs) {
  return (Array.isArray(specs) ? specs : [])
    .map((tool) => String(tool?.function?.name || '').trim())
    .filter(Boolean);
}

function recoveryDetailRows(details) {
  return (Array.isArray(details) ? details : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 8);
}

function recoveryInstructionWithDetails(instruction, details) {
  const rows = recoveryDetailRows(details);
  if (!rows.length) return instruction;
  return [
    instruction,
    '',
    'Recovery details:',
    ...rows.map((row) => `- ${row}`)
  ].join('\n');
}

function todoSnapshotFromToolOutput(output: any = {}) {
  if (!output || typeof output !== 'object') return null;
  const todos = Array.isArray(output.todos) ? output.todos : output.todo ? [output.todo] : [];
  const filtered = todos.filter((todo) => todo && typeof todo === 'object');
  if (!filtered.length) return null;
  const summary = output.summary && typeof output.summary === 'object'
    ? output.summary
    : {
        total: filtered.length,
        pending: filtered.filter((todo) => String(todo.status || 'pending') === 'pending').length,
        in_progress: filtered.filter((todo) => String(todo.status || '') === 'in_progress').length,
        completed: filtered.filter((todo) => String(todo.status || '') === 'completed').length,
        completed_with_evidence: filtered.filter((todo) => String(todo.status || '') === 'completed' && todo.evidence).length,
        completed_without_evidence: filtered.filter((todo) => String(todo.status || '') === 'completed' && !todo.evidence).length,
        cancelled: filtered.filter((todo) => String(todo.status || '') === 'cancelled').length
      };
  return { todos: filtered, summary };
}

function recoverAgenticResponse(messages, emit, reason, step, recoveryReasonCounts, options: any = {}, details = []) {
  const repeat = recordRepeatedRecovery(
    recoveryReasonCounts,
    reason,
    options.recoveryRepeatLimit || options.maxRepeatedRecoveryReason || options.agenticConfig?.runtime?.maxRepeatedRecoveryReason
  );
  const instruction = recoveryInstruction(repeat.reason);
  const detailRows = recoveryDetailRows(details);
  emit({
    type: 'recovery',
    step,
    output: {
      reason: repeat.reason,
      instruction,
      details: detailRows.length ? detailRows : undefined,
      count: repeat.count,
      max: repeat.max
    }
  });
  if (repeat.limited) {
    emit({
      type: 'recovery_limit',
      step,
      output: {
        ok: false,
        reason: repeat.reason,
        count: repeat.count,
        max: repeat.max,
        message: repeat.message
      }
    });
    throw createRepeatedRecoveryError(repeat.reason, repeat.count, repeat.max);
  }
  messages.push({ role: 'user', content: recoveryInstructionWithDetails(instruction, detailRows) });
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
    modelProfile: options.modelProfile,
    onActivity: options.onActivity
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
  if (options.workspaceContext?.workspaceId && !options.__privateRuntime) {
    const { getDefaultAgenticSessionManager } = require('./runtime/sessionManager');
    return await getDefaultAgenticSessionManager().runTurn(options);
  }

  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  if (!runtime.baseUrl || !runtime.model) throw new Error('agentic_runtime_required');

  const signal = options.signal;
  const maxSteps = normalizeStepLimit(options.maxSteps ?? options.max_steps);
  const canContinueAfterStep = (step) => maxSteps === null || step < maxSteps;
  const registry = createAgenticToolRegistry({
    dataRoot: options.dataRoot,
    wikiConfig: options.wikiConfig,
    historyStore: options.historyStore,
    threadId: options.threadId,
    sessionId: options.sessionId,
    workspaceContext: options.workspaceContext,
    runtime,
    modelProfile: options.modelProfile || runtime.modelProfile || null,
    ragConfig: options.ragConfig,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    toolTimeoutMs: options.toolTimeoutMs,
    maxOutputChars: options.toolOutputMaxChars,
    agenticConfig: options.agenticConfig
  });
  const toolSpecs = registry.toolSpecs();
  const toolNames = toolNamesFromSpecs(toolSpecs);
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
  const systemMessage = agenticSystemMessage(toolNames, options);
  messages = appendAfterFirstSystem(messages, systemMessage);

  let finalText = '';
  let finishReason = '';
  let usedToolCount = 0;
  let activeReplayMode = '';
  let forceQwenNoThink = false;
  const recoveryReasonCounts = new Map();
  const iterationBudget = createIterationBudget({
    maxSteps,
    maxToolCalls: options.maxToolCalls ?? options.max_tool_calls ?? 200
  });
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
  if (systemMessage.promptSnapshotHash) {
    emit({
      type: 'prompt_snapshot',
      step: 0,
      output: {
        hash: systemMessage.promptSnapshotHash
      }
    });
  }
  if (options.workspaceContext?.workspaceId) {
    emit({
      type: 'workspace_context',
      step: 0,
      output: {
        workspace_id: options.workspaceContext.workspaceId,
        root_label: options.workspaceContext.rootLabel || '',
        policy_hash: options.workspaceContext.policyHash || ''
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
      ragConfig: options.ragConfig,
      events,
      onActivity: options.onActivity
    });
  }

  for (let step = 1; maxSteps === null || step <= maxSteps; step += 1) {
    iterationBudget.nextStep();
    assertNotAborted(signal);
    emit({ type: 'step_start', step });
    const streamed = { text: '', reasoning: '' };
    const out = await requestToolChat({
      runtime,
      messages,
      tools: toolSpecs,
      toolChoice: 'auto',
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      extraBody: options.extraBody,
      profile: modelProfile,
      ragConfig: options.ragConfig,
      strategy: activeToolReplayStrategy(activeReplayMode),
      forceDisableThinking: forceQwenNoThink,
      signal,
      fetchImpl: options.fetchImpl,
      stream: true,
      onDelta: (delta) => emitStreamingModelDelta(emit, step, streamed, delta),
      onAttemptEvent: (attempt) => emitModelStreamAttempt(emit, step, streamed, attempt)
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
          finish_reason: finishReason || '',
          tool_calls: Array.isArray(out.toolCalls) ? out.toolCalls.length : 0,
          content_chars: String(out.content || '').length,
          reasoning_chars: String(out.reasoning || '').length,
          streamed_text_chars: String(streamed.text || '').length,
          streamed_reasoning_chars: String(streamed.reasoning || '').length,
          profile: out.profile || null,
          warnings: out.requestBodyWarnings || []
        }
      });
    }

    if (Array.isArray(out.invalidToolCallErrors) && out.invalidToolCallErrors.length && !out.toolCalls.length) {
      recoverAgenticResponse(messages, emit, 'invalid_tool', step, recoveryReasonCounts, options, out.invalidToolCallErrors);
      emit({ type: 'step_finish', step, finishReason: 'recovery' });
      continue;
    }

    if (!out.toolCalls.length) {
      finalText = String(out.content || '').trim();
      const failure = classifyAgenticResponseFailure({
        finishReason,
        content: finalText,
        toolCalls: out.toolCalls,
        reasoning: out.reasoning || streamed.reasoning
      });
      if (failure.recoverable && canContinueAfterStep(step)) {
        const failureDetails = Array.isArray(failure.details) ? [...failure.details] : [];
        if (failure.reasoningOnly && isQwenToolCallProfile(modelProfile)) {
          forceQwenNoThink = true;
        }
        if (failure.reasoningOnly && !isTextToolReplayMode(activeReplayMode)) {
          activeReplayMode = isQwenToolCallProfile(modelProfile) ? 'qwen_xml_fallback' : 'json_fallback';
          failureDetails.push(isQwenToolCallProfile(modelProfile)
            ? 'Native Qwen tool-call mode produced reasoning only, so the next retry will use the Qwen XML tool-call protocol.'
            : 'Native tool-call mode produced reasoning only, so the next retry will use JSON fallback tool-call format.');
        }
        if (failure.reason === 'intermediate_ack' && finalText) {
          messages.push({ role: 'assistant', content: finalText });
        }
        if (failure.reason === 'truncation' && finalText) {
          messages.push({ role: 'assistant', content: finalText });
        }
        recoverAgenticResponse(messages, emit, failure.reason, step, recoveryReasonCounts, options, failureDetails);
        emit({ type: 'step_finish', step, finishReason: 'recovery' });
        continue;
      }
      messages.push({
        role: 'assistant',
        content: finalText
      });
      emitUnstreamedTextDeltas(emit, step, finalText, streamed.text);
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

    const budgetBeforeBatch = iterationBudget.snapshot();
    if (budgetBeforeBatch.toolCalls + out.toolCalls.length > budgetBeforeBatch.maxToolCalls) {
      const err: any = new Error('agentic_tool_budget_exceeded');
      err.code = 'agentic_tool_budget_exceeded';
      err.maxToolCalls = budgetBeforeBatch.maxToolCalls;
      err.attemptedToolCalls = budgetBeforeBatch.toolCalls + out.toolCalls.length;
      emit({
        type: 'tool_budget_exceeded',
        step,
        output: {
          ok: false,
          maxToolCalls: err.maxToolCalls,
          attemptedToolCalls: err.attemptedToolCalls
        }
      });
      throw err;
    }
    for (const _call of out.toolCalls) iterationBudget.nextToolCall();

    if (isTextToolReplayMode(out.replayMode)) {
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

    emitUnstreamedStepTextDeltas(emit, step, isTextToolReplayMode(out.replayMode) ? '' : out.content, streamed.text);

    for (const call of out.toolCalls) {
      assertNotAborted(signal);
      usedToolCount += 1;
      emit({ type: 'tool_start', step, tool: call.name, callId: call.id, input: call.arguments });
      try {
        const result = await executeToolWithTimeout(registry, call, signal, options.toolTimeoutMs, {
          runId: options.runId || '',
          sessionId: options.sessionId || '',
          workspaceId: options.workspaceContext?.workspaceId || options.workspaceContext?.workspace_id || '',
          onEvent: (event) => emit({
            ...event,
            step: Number(event.step || step) || step
          })
        });
        emit({ type: 'tool_result', step, tool: call.name, callId: call.id, input: call.arguments, output: result });
        if (call.name === 'todo') {
          const todoSnapshot = todoSnapshotFromToolOutput(result);
          if (todoSnapshot) {
            emit({ type: 'todo_snapshot', step, tool: call.name, callId: call.id, output: todoSnapshot });
          }
        }
        messages.push(normalizeReplayToolMessages(call, { ok: true, result }, out.replayMode));
      } catch (err) {
        const message = err?.message || String(err || 'tool_failed');
        emit({ type: 'tool_result', step, tool: call.name, callId: call.id, input: call.arguments, output: { ok: false, error: message } });
        messages.push(normalizeReplayToolMessages(call, { ok: false, error: message }, out.replayMode));
      }
    }
    emit({ type: 'step_finish', step, finishReason: 'tool-calls' });
  }

  assertNotAborted(signal);
  messages.push({
    role: 'user',
    content: formatPrompt('agentic/step-limit.user.md')
  });
  const streamed = { text: '', reasoning: '' };
  const out = await requestToolChat({
    runtime,
    messages,
    tools: [],
    toolChoice: 'none',
    temperature: options.temperature,
    maxTokens: options.maxTokens,
    extraBody: options.extraBody,
    profile: modelProfile,
    strategy: activeToolReplayStrategy(activeReplayMode),
    forceDisableThinking: forceQwenNoThink,
    signal,
    fetchImpl: options.fetchImpl,
    stream: true,
    onDelta: (delta) => emitStreamingModelDelta(emit, maxSteps + 1, streamed, delta),
    onAttemptEvent: (attempt) => emitModelStreamAttempt(emit, maxSteps + 1, streamed, attempt)
  });
  finalText = String(out.content || '').trim();
  finishReason = out.finishReason || 'stop';
  messages.push({
    role: 'assistant',
    content: finalText
  });
  emitUnstreamedTextDeltas(emit, maxSteps + 1, finalText, streamed.text);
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
  const approvalRequired = rows.filter((event) => {
    const output = event && typeof event.output === 'object' ? event.output : {};
    return event.type === 'tool_result' && output.approval_required === true;
  });
  return {
    step_count: rows.filter((event) => event.type === 'step_start').length,
    tool_call_count: rows.filter((event) => event.type === 'tool_start').length,
    approval_required_count: approvalRequired.length,
    status: approvalRequired.length ? 'waiting_approval' : 'completed',
    plan_section_count: rows.filter((event) => event.type === 'section_start').length,
    tools: [...new Set(rows.filter((event) => event.type === 'tool_start').map((event) => String(event.tool || '')).filter(Boolean))]
  };
}

module.exports = {
  runAgenticLoop,
  createAgenticRunId,
  summarizeAgenticEvents
};
