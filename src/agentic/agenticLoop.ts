const crypto = require('node:crypto');
const { attachErrorDiagnostics, captureErrorDiagnostics, diagnosticInput, diagnosticExecutionContext, omitDiagnosticDetails } = require('../errorDiagnostics');
const { requestToolChat } = require('./openAiToolClient');
const { responseMessageFields } = require('../responsesApi');
const { prepareRag } = require('../ragPreparationService');
const { isAgenticRagEnabled } = require('./agenticConfig');
const { agenticRagPayload, fitAgenticRagMessages } = require('./rag');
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
const { inspectToolResult } = require('./toolDiagnostics');
const { createIterationBudget, normalizeStepLimit } = require('./runtime/iterationBudget');
const {
  activeToolReplayStrategy,
  emitModelStreamAttempt,
  emitStepTextDeltas,
  emitStreamingModelDelta,
  emitTextDeltas,
  emitUnstreamedStepTextDeltas,
  emitUnstreamedTextDeltas,
  isTextToolReplayMode,
  recoveryDetailRows,
  recoveryInstructionWithDetails,
  todoSnapshotFromValue,
  toolNamesFromSpecs
} = require('./runtime/sharedRuntimePolicy');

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
  if (role === 'assistant' && Array.isArray(message.responsesItems)) out.responsesItems = message.responsesItems;
  return out;
}

function agenticSystemMessage(toolNames, options: any = {}) {
  if (options.workspaceContext?.workspaceId) {
    try {
      const built = buildAgenticSystemPrompt({
        dataRoot: options.dataRoot,
        workspaceContext: options.workspaceContext,
        toolNames,
        query: (Array.isArray(options.messages) ? options.messages : []).filter((message) => message?.role === 'user').map((message) => extractTextContent(message.content)).slice(-1).join(''),
        agenticConfig: options.agenticConfig,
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
          buildCoreAgenticInstructions(toolNames, options.runtime?.model || '', null, options.agenticConfig),
          '',
          `Workspace id: ${options.workspaceContext.workspaceId}`,
          `Workspace root: ${options.workspaceContext.workspaceRoot || ''}`
        ].join('\n')
      };
    }
  }
  return {
    role: 'system',
    content: buildCoreAgenticInstructions(toolNames, options.runtime?.model || '', null, options.agenticConfig)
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
  let maxTimer: any = null;
  let finished = false;
  const searchActivity = String(call.name || '').trim() === 'search_files';
  const timeoutPromise = new Promise((_, reject) => {
    const onTimeout = (limitMs) => {
      controller.abort('agentic_tool_timeout');
      const err: any = new Error('agentic_tool_timeout');
      err.name = 'AbortError';
      err.code = 'agentic_tool_timeout';
      err.timeoutMs = limitMs;
      err.status = 'failed';
      reject(err);
    };
    timer = setTimeout(() => onTimeout(timeout), timeout);
    if (searchActivity) maxTimer = setTimeout(() => onTimeout(1800000), 1800000);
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
        onActivity: () => { if (searchActivity && !finished) timer.refresh(); },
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
    finished = true;
    clearTimeout(timer);
    clearTimeout(maxTimer);
  }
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

function normalizeReplayToolMessages(toolCall, result, replayMode) {
  result = omitDiagnosticDetails(result);
  if (replayMode === 'qwen_xml_fallback') return normalizeQwenToolMessages(toolCall, result);
  if (replayMode === 'json_fallback') return normalizeFallbackToolMessages(toolCall, result);
  return normalizeToolMessages(toolCall, result);
}

function recoverAgenticResponse(messages, emit, reason, step, recoveryReasonCounts, options: any = {}, details = []) {
  const repeat = recordRepeatedRecovery(
    recoveryReasonCounts,
    reason,
    options.recoveryRepeatLimit || options.maxRepeatedRecoveryReason || options.agenticConfig?.runtime?.maxRepeatedRecoveryReason
  );
  const instruction = recoveryInstruction(repeat.reason);
  const detailRows = recoveryDetailRows(details);
  const errorDetails = reason === 'invalid_tool' ? captureErrorDiagnostics({
    error: detailRows.join('; ') || 'invalid_tool_call', code: 'tool_call_validation_failed'
  }, { phase: 'tool_call_validation', step, currentFunction: 'recoverAgenticResponse',
    sourceFile: 'src/agentic/agenticLoop.ts', validationIssues: detailRows }) : null;
  emit({
    type: 'recovery',
    step,
    output: {
      reason: repeat.reason,
      instruction,
      ...(errorDetails ? { errorDetails } : {}),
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
    executionLog: options.executionLog,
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
  options = { ...options, runtime: { ...options.runtime,
    apiMode: options.runtime?.apiMode || options.agenticConfig?.apiMode || 'chat_completions' } };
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
    createMcpClient: options.createMcpClient,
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
    require('./executionLog').recordToolExecutionEvent({ dataRoot: options.dataRoot,
      runId: options.runId || options.requestId, workspaceId: options.workspaceContext?.workspaceId, onUpdate: emit }, event);
    const compact = {
      at: new Date().toISOString(),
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
  const executionLog = { dataRoot: options.dataRoot, runId: options.runId || options.requestId,
    workspaceId: options.workspaceContext?.workspaceId, onUpdate: emit };

  try {
  let messages = (Array.isArray(options.messages) ? options.messages : [])
    .map(sanitizeMessage)
    .filter(Boolean);
  const systemMessage = agenticSystemMessage(toolNames, options);
  messages = appendAfterFirstSystem(messages, systemMessage);

  let ragContext = null;
  if (isAgenticRagEnabled(options.agenticConfig) && options.ragEnabled === true && !options.approvalResume && !options.approval_resume) {
    const query = extractTextContent([...messages].reverse().find((message) => message.role === 'user')?.content).trim();
    if (query) {
      emit({ type: 'rag_search_start', step: 0, input: { query } });
      const result = await prepareRag({ ...agenticRagPayload(options, query, options.ragDocTopK), retrievalOnly: true },
        { signal, createMcpClient: options.createMcpClient, mode: 'agentic' });
      ragContext = { query, docHits: result.retrievedDocHits || [], trace: result.ragTrace || {} };
      emit({ type: 'rag_search_result', step: 0, output: { query, documentCount: ragContext.docHits.length, ragTrace: ragContext.trace } });
    }
  }

  let finalText = '';
  let finishReason = '';
  let usedToolCount = 0;
  let activeReplayMode = '';
  let forceQwenNoThink = false;
  const recoveryReasonCounts = new Map();
  const iterationBudget = createIterationBudget({
    maxSteps,
    maxToolCalls: options.maxToolCalls ?? options.max_tool_calls ?? options.agenticConfig?.runtime?.maxToolCalls ?? 0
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

  if (isAgenticRagEnabled(options.agenticConfig) && shouldUseLongFormPlanning(messages, { longForm: options.longForm })) {
    return await runPlannedSynthesis({
      executionLog,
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
      executionLog: { ...executionLog, step },
      runtime,
      sessionId: options.sessionId || options.threadId,
      messages: fitAgenticRagMessages(ragContext, messages, options, toolSpecs),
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

    if (Array.isArray(out.invalidToolCallErrors) && out.invalidToolCallErrors.length) {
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
        if (failure.reasoningOnly && !isQwenToolCallProfile(modelProfile) && !isTextToolReplayMode(activeReplayMode)) {
          activeReplayMode = 'json_fallback';
          failureDetails.push('Native tool-call mode produced reasoning only, so the next retry will use JSON fallback tool-call format.');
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
        content: finalText,
        ...responseMessageFields(out)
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
    if (out.toolCalls.length > budgetBeforeBatch.remainingToolCalls) {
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
        ...(out.reasoning ? { reasoning_content: out.reasoning } : {}),
        content: String(out.rawContent || out.content || '')
      });
    } else {
      messages.push({
        role: 'assistant',
        ...(out.reasoning ? { reasoning_content: out.reasoning } : {}),
        content: String(out.content || ''),
        ...responseMessageFields(out),
        tool_calls: out.toolCalls.map((call) => call.raw)
      });
    }

    emitUnstreamedStepTextDeltas(emit, step, isTextToolReplayMode(out.replayMode) ? '' : out.content, streamed.text);

    for (const call of out.toolCalls) {
      assertNotAborted(signal);
      usedToolCount += 1;
      const toolStartedAt = Date.now();
      const toolContext = () => diagnosticExecutionContext(events, {
        currentFunction: 'executeToolWithTimeout', callerFunction: 'runAgenticLoop', sourceFile: 'src/agentic/agenticLoop.ts',
        phase: 'tool_execution', step, tool: call.name, callId: call.id, input: diagnosticInput(call.arguments),
        elapsedMs: Date.now() - toolStartedAt, runId: options.runId || '', sessionId: options.sessionId || ''
      });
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
        const failure = inspectToolResult(result);
        const errorDetails = failure ? captureErrorDiagnostics({ ...failure.value, error: failure.error }, {
          ...toolContext(), phase: failure.phase, reportedStatus: { ok: result?.ok, isError: failure.value?.isError, exitCode: failure.value?.exitCode }
        }) : null;
        const output = failure ? { ...result, ok: false, error: failure.error, errorDetails } : result;
        emit({ type: 'tool_result', step, tool: call.name, callId: call.id, input: call.arguments,
          output, ...(errorDetails ? { errorDetails } : {}) });
        if (call.name === 'todo') {
          const todoSnapshot = todoSnapshotFromValue(result);
          if (todoSnapshot) {
            emit({ type: 'todo_snapshot', step, tool: call.name, callId: call.id, output: todoSnapshot });
          }
        }
        messages.push(normalizeReplayToolMessages(call, failure ? output : { ok: true, result: output }, out.replayMode));
      } catch (err) {
        const errorDetails = captureErrorDiagnostics(err, toolContext());
        const message = errorDetails.message;
        emit({ type: 'tool_result', step, tool: call.name, callId: call.id, input: call.arguments, errorDetails,
          output: { ok: false, error: message, errorDetails } });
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
    executionLog: { ...executionLog, step: maxSteps + 1 },
    runtime,
    messages: fitAgenticRagMessages(ragContext, messages, options),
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
  } catch (error) {
    throw attachErrorDiagnostics(error, diagnosticExecutionContext(events, {
      currentFunction: 'runAgenticLoop', sourceFile: 'src/agentic/agenticLoop.ts', phase: 'agentic_loop',
      runId: options.runId || '', threadId: options.threadId || '', sessionId: options.sessionId || '', model: runtime.model
    }));
  }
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
  const usageEvents = rows.filter((event) => event.type === 'model_usage');
  const reportedUsage = usageEvents.filter((event) => event.output?.available === true);
  const estimates = rows.filter((event) => event.type === 'context_usage');
  return {
    usage: {
      status: !reportedUsage.length ? 'unavailable' : reportedUsage.length === usageEvents.length ? 'reported' : 'partial',
      reported_requests: reportedUsage.length,
      input_tokens: reportedUsage.length ? reportedUsage.reduce((sum, event) => sum + Number(event.output.inputTokens || 0), 0) : null,
      output_tokens: reportedUsage.length ? reportedUsage.reduce((sum, event) => sum + Number(event.output.outputTokens || 0), 0) : null,
      cached_input_tokens: reportedUsage.length ? reportedUsage.reduce((sum, event) => sum + Number(event.output.cachedInputTokens || 0), 0) : null,
      estimated_input_tokens_last: estimates.length ? estimates[estimates.length - 1].output.estimatedInputTokens : null,
      estimated_input_tokens_peak: estimates.length ? Math.max(...estimates.map((event) => event.output.estimatedInputTokens)) : null
    },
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
