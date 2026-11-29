const {
  jsonError, writeJson, writeSseHeaders, startSseHeartbeat, createChunk, cryptoRandomId, completionPayloadWithText
} = require('./responseOutput');
const { compactLogField } = require('./ragDiagnostics');
const { createAgenticRunId, summarizeAgenticEvents } = require('../agentic/runEvents');
const { executeAgenticRun } = require('../agentic/agenticRunService');
const { createAgenticSessionStore } = require('../agentic/sessionStore');
const { getAgenticWorkspace, agenticWorkspaceStorageRoot, refreshWorkspaceMemoryContext } = require('../agentic/workspaceRegistry');
const { saveWorkspaceAgenticRun } = require('../agentic/workspaceHistory');

function eventTextField(value, maxChars = 1200) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(1, maxChars));
}

function clampAgenticInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function optionalAgenticStepLimit(value) {
  if (value == null || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(n));
}

function agenticRunIdFromClientRequest(clientRequestId) {
  const value = String(clientRequestId || '').trim();
  return /^[A-Za-z0-9_.:-]{1,160}$/.test(value) ? value : '';
}

function compactAgenticEvent(event: any = {}) {
  const out: any = {
    type: String(event.type || ''),
    step: Number(event.step || 0)
  };
  if (event.tool) out.tool = String(event.tool || '');
  if (event.callId) out.callId = String(event.callId || '');
  if (event.attemptId || event.attempt_id) out.attemptId = String(event.attemptId || event.attempt_id || '');
  if (event.finishReason) out.finishReason = String(event.finishReason || '');
  if (event.at || event.timestamp) out.at = String(event.at || event.timestamp);
  if (event.errorDetails) out.errorDetails = event.errorDetails;
  if (event.message) out.message = compactLogField(event.message, 240);
  if (event.text) out.text = out.type === 'final_text' ? String(event.text) : eventTextField(event.text, 1200);
  if (event.reasoning) out.reasoning = eventTextField(event.reasoning, 1200);
  if (event.input != null) out.input = event.input;
  if (event.output != null) out.output = event.output;
  return out;
}

function agenticEventLogLabel(event: any = {}) {
  const type = String(event.type || '');
  const step = String(event.step || '');
  if (type === 'context_compression') {
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    return `${type}:${String(output.strategy || 'deterministic')}:${String(output.phase || 'completed')}:${step}`;
  }
  if ((type === 'recovery' || type === 'recovery_limit') && event.output?.reason) {
    return `${type}:${String(event.output.reason || '')}:${step}`;
  }
  return `${type}:${event.tool || ''}:${step}`;
}

function logAgenticRecoveryDetail(onLog, reqId, event: any = {}) {
  const type = String(event.type || '');
  if (type === 'context_compression') {
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    onLog([
      `req_id=${reqId}`,
      'agentic_context_compaction=1',
      `strategy=${compactLogField(output.strategy || 'deterministic', 32)}`,
      `phase=${compactLogField(output.phase || 'completed', 24)}`,
      `request_attempt=${Math.max(0, Number(output.requestAttempt || 0))}`,
      `recovery_attempt=${Math.max(0, Number(output.recoveryAttempt || 0))}`,
      `before_messages=${Math.max(0, Number(output.beforeMessageCount || 0))}`,
      `after_messages=${Math.max(0, Number(output.afterMessageCount || 0))}`,
      `before_estimated_tokens=${Math.max(0, Number(output.beforeEstimatedTokens || 0))}`,
      `after_estimated_tokens=${Math.max(0, Number(output.afterEstimatedTokens || 0))}`,
      `reason=${compactLogField(output.reason || 'upstream_input_too_large', 80)}`
    ].join(' '));
    return;
  }
  if (type !== 'recovery' && type !== 'recovery_limit') return;
  const output = event.output && typeof event.output === 'object' ? event.output : {};
  const reason = String(output.reason || '').trim() || 'unknown';
  const count = Number(output.count || 0);
  const max = Number(output.max || 0);
  const countLabel = count > 0 && max > 0 ? `${count}/${max}` : '-';
  const message = String(output.message || '').trim();
  onLog(`req_id=${reqId} agentic_${type} reason=${compactLogField(reason, 80)} step=${event.step || 0} count=${countLabel}${message ? ` message=${compactLogField(message, 180)}` : ''}`);
}

function writeAgenticProgressEvent(res, model, event, onStreamEvent) {
  if (res.destroyed || res.writableEnded) return;
  if (!res.headersSent) writeSseHeaders(res);
  const compact = compactAgenticEvent(event);
  const payload: any = createChunk(model, { agentic_event: compact }, null);
  payload.agentic_event = compact;
  const raw = `data: ${JSON.stringify(payload)}\n\n`;
  res.write(raw);
  onStreamEvent?.(raw);
}

function splitStreamText(text, chunkSize = 180) {
  const raw = String(text || '');
  if (!raw) return [];
  const chunks = [];
  for (let index = 0; index < raw.length; index += chunkSize) {
    chunks.push(raw.slice(index, index + chunkSize));
  }
  return chunks;
}

function agenticErrorCauseDetails(cause: any) {
  if (cause == null) return null;
  if (typeof cause !== 'object') {
    const message = compactLogField(String(cause), 1000);
    return message ? { message } : null;
  }
  const details: any = {};
  for (const field of ['name', 'message', 'code', 'syscall', 'address']) {
    const value = String(cause?.[field] ?? '').trim();
    if (value) details[field] = compactLogField(value, field === 'message' ? 1000 : 240);
  }
  for (const field of ['errno', 'port']) {
    const value = cause?.[field];
    if (typeof value === 'number' && Number.isFinite(value)) details[field] = value;
    else if (typeof value === 'string' && value.trim()) details[field] = compactLogField(value, 120);
  }
  const stack = String(cause?.stack || '').trim();
  if (stack) details.stack = compactLogField(stack, 2000);
  if (Object.keys(details).length) return details;
  const message = compactLogField(String(cause), 1000);
  return message ? { message } : null;
}

function agenticErrorCauseLabel(cause: any) {
  if (!cause || typeof cause !== 'object') return '';
  const code = String(cause.code || cause.name || '').trim();
  const message = String(cause.message || '').trim();
  const label = code && message && code !== message
    ? `${code}: ${message}`
    : code || message;
  return compactLogField(label, 500);
}

function agenticRuntimeErrorEvent(err, step = 0) {
  const errorDetails = require('../errorDiagnostics').captureErrorDiagnostics(err, {
    currentFunction: 'agenticRuntimeErrorEvent', sourceFile: 'src/chatService.ts', phase: 'provider_error', step
  });
  const baseMessage = errorDetails.message;
  const cause = errorDetails.cause;
  const causeLabel = agenticErrorCauseLabel(cause);
  const message = causeLabel && causeLabel !== baseMessage
    ? `${baseMessage} | cause: ${causeLabel}`
    : baseMessage;
  const code = String(err?.code || err?.name || '').trim();
  const timeoutMs = Number(err?.timeoutMs || 0);
  const stack = String(errorDetails.stack || '').trim();
  return {
    type: 'runtime_error',
    step: Number(errorDetails.context?.step || step),
    message,
    errorDetails,
    output: {
      ok: false,
      status: 'failed',
      error: message,
      errorDetails,
      ...(code ? { code } : {}),
      ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
      ...(stack ? { stack: compactLogField(stack, 2000) } : {}),
      ...(cause ? { cause } : {})
    }
  };
}

async function writeAgenticTextStream(res, model, text, onStreamEvent) {
  if (res.destroyed || res.writableEnded) return;
  if (!res.headersSent) writeSseHeaders(res);
  const roleRaw = `data: ${JSON.stringify(createChunk(model, { role: 'assistant' }, null))}\n\n`;
  res.write(roleRaw);
  onStreamEvent?.(roleRaw);
  for (const part of splitStreamText(text)) {
    if (res.destroyed || res.writableEnded) return;
    const raw = `data: ${JSON.stringify(createChunk(model, { content: part }, null))}\n\n`;
    res.write(raw);
    onStreamEvent?.(raw);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const finishRaw = `data: ${JSON.stringify(createChunk(model, {}, 'stop'))}\n\n`;
  res.write(finishRaw);
  onStreamEvent?.(finishRaw);
  res.write('data: [DONE]\n\n');
  res.end();
}

async function writeAgenticErrorStream(res, model, event, onStreamEvent, finalText = '') {
  if (res.destroyed || res.writableEnded) return;
  writeAgenticProgressEvent(res, model, event, onStreamEvent);
  if (finalText) return await writeAgenticTextStream(res, model, finalText, onStreamEvent);
  if (res.destroyed || res.writableEnded) return;
  res.write('data: [DONE]\n\n');
  onStreamEvent?.('data: [DONE]\n\n');
  res.end();
}

function prepareAgenticChatWorkspace(turn, res, services) {
  const { body, reqId, agenticMetadata, clientRequestId, threadId, modelProfile, live } = turn;
  const { dataRoot, workspaceMemory, resolveAgenticWorkspaceBackend, getRuntimeState, logWorkspaceMemoryError } = services;
  const workspaceId = String(agenticMetadata.workspace_id || agenticMetadata.workspaceId || '').trim();
  if (!workspaceId) {
    jsonError(res, 400, 'Agentic workspace required', 'agentic_workspace_required');
    return null;
  }
  const workspace = getAgenticWorkspace(dataRoot, workspaceId);
  if (!workspace) {
    jsonError(res, 400, 'Agentic workspace not found', 'agentic_workspace_not_found');
    return null;
  }
  if (workspace.kind === 'ssh' && typeof resolveAgenticWorkspaceBackend !== 'function') {
    jsonError(res, 503, 'SSH workspace runtime unavailable', 'agentic_ssh_workspace_unavailable');
    return null;
  }
  const agenticWorkspaceContext = {
    workspaceId: workspace.id,
    workspaceRoot: workspace.canonicalRoot || workspace.root,
    rootLabel: workspace.rootLabel,
    historyRoot: agenticWorkspaceStorageRoot(dataRoot, workspace),
    kind: workspace.kind || 'local',
    platform: workspace.kind === 'ssh' ? 'linux' : process.platform,
    backend: null,
    projectContext: null,
    displayName: workspace.displayName,
    policy: workspace.policy,
    policyHash: workspace.policyHash
  };
  let executeOptions;
  if (live.upstreamBaseUrl) {
    const runId = agenticRunIdFromClientRequest(clientRequestId) || createAgenticRunId();
    executeOptions = {
      dataRoot, runId, sessionId: runId, threadId, modelProfile,
      runtime: {
        ...live.upstreamConfig,
        apiMode: live.agenticConfig?.apiMode || 'responses',
        model: body.model,
        modelProfile,
        modelMeta: live.modelMeta
      },
      agenticConfig: live.agenticConfig,
      workspaceContext: agenticWorkspaceContext,
      workspaceStorageRoot: agenticWorkspaceContext.historyRoot
    };
    if (workspaceMemory) {
      executeOptions.workspaceMemory = workspaceMemory;
      executeOptions.workspaceMemoryDeadline = Date.now() + live.upstreamTimeoutMs;
      executeOptions.refreshWorkspaceMemoryContext = () => ({
        ...refreshWorkspaceMemoryContext(dataRoot, agenticWorkspaceContext),
        executionMode: getRuntimeState?.()?.appliedConfig?.agentic?.approvals?.executionMode
      });
      res.once('close', () => {
        try { workspaceMemory.release?.(executeOptions); }
        catch { logWorkspaceMemoryError(reqId, 'release'); }
      });
      // Freeze the completed-run cutoff before waiting for an SSH connection.
      let cutoff = 0;
      try { cutoff = workspaceMemory.activate(executeOptions) ?? 0; }
      catch { logWorkspaceMemoryError(reqId, 'activate'); }
      executeOptions.workspaceMemoryCutoff = cutoff;
    }
  }
  let connectWorkspace;
  if (workspace.kind === 'ssh') {
    connectWorkspace = async (signal) => {
      try {
        const remoteExecution = await resolveAgenticWorkspaceBackend(workspace, signal);
        agenticWorkspaceContext.backend = remoteExecution?.workspaceBackend || null;
        agenticWorkspaceContext.projectContext = remoteExecution?.projectContext || null;
        return true;
      } catch (err) {
        jsonError(res, 503, err?.message || 'SSH workspace connection failed', 'agentic_ssh_connection_failed');
        return false;
      }
    };
  }
  return { connectWorkspace, executeOptions, agenticWorkspaceContext };
}

async function runAgenticChat(turn, admission, run, output, services) {
  const { body, reqId, agenticMetadata, live, threadId, userText, ragEnabled, safeDocTopK } = turn;
  const { signal: requestSignal, ragTrace } = run;
  const { res, history, logStreamEvent, isStream } = output;
  const { executeOptions, agenticWorkspaceContext } = admission;
  const { onLog, historyStore, dataRoot, workspaceMemory, logWorkspaceMemoryError, options } = services;
  const { appendCompletedHistoryTurn } = history;
  const agenticMaxSteps = optionalAgenticStepLimit(agenticMetadata.max_steps ?? agenticMetadata.maxSteps);
  const agenticToolTimeoutMs = clampAgenticInt(
    agenticMetadata.tool_timeout_ms || agenticMetadata.toolTimeoutMs,
    live.agenticConfig?.terminal?.defaultTimeoutMs || 300000,
    1000,
    1800000
  );
  const agenticToolOutputMaxChars = clampAgenticInt(
    agenticMetadata.tool_output_max_chars || agenticMetadata.toolOutputMaxChars,
    live.agenticConfig?.toolOutput?.maxBytes || 12000,
    1000,
    10 * 1024 * 1024
  );
  const { runId } = executeOptions;
  const runStartedAt = Date.now();
  const streamEvents = [];
  const runIdentity = {
    runId, threadId, workspaceId: agenticWorkspaceContext?.workspaceId || '', requestId: reqId, model: body.model
  };
  const recordHistory = (finalText, source, stats) => appendCompletedHistoryTurn(finalText, {
    streamed: isStream, source, rag_trace: ragTrace,
    agentic_trace: { run_id: runId, ...stats, events: streamEvents.slice(0, 80) }
  });
  const stopAgenticHeartbeat = startSseHeartbeat(res);
  try {
    const onAgenticEvent = (event) => {
      const compact = compactAgenticEvent(event);
      streamEvents.push(compact);
      onLog(`req_id=${reqId} agentic_event=${compactLogField(agenticEventLogLabel(compact), 96)}`);
      logAgenticRecoveryDetail(onLog, reqId, compact);
      if (isStream && compact.type !== 'final_text' && compact.type !== 'done') {
        writeAgenticProgressEvent(res, body.model, compact, logStreamEvent);
      }
    };
    Object.assign(executeOptions, {
      wikiConfig: live.wikiConfig,
      historyStore,
      messages: body.messages,
      approvalResume: body?.metadata?.approval_resume || agenticMetadata.approval_resume || null,
      agenticCommand: agenticMetadata.command || agenticMetadata.slash_command || agenticMetadata.slashCommand || null,
      longForm: agenticMetadata.long_form === true || agenticMetadata.longForm === true,
      maxSteps: agenticMaxSteps,
      toolTimeoutMs: agenticToolTimeoutMs,
      toolOutputMaxChars: agenticToolOutputMaxChars,
      ragConfig: live.ragConfig,
      ragEnabled,
      temperature: body.temperature,
      ragDocTopK: safeDocTopK,
      maxTokens: body.max_completion_tokens ?? body.max_tokens,
      extraBody: require('../generationOptions').pickAgenticGenerationOptions(body),
      signal: requestSignal,
      onLog: (line) => onLog(`req_id=${reqId} ${line}`),
      onEvent: onAgenticEvent,
      createMcpClient: options.createMcpClient
    });
    const result = await executeAgenticRun(executeOptions);
    const finalText = String(result.finalText ?? '');
    const stats = result.stats || summarizeAgenticEvents(result.events);
    const agenticStatus = String(result.status || stats.status || 'completed');
    let savedWorkspaceRun;
    try {
      createAgenticSessionStore(dataRoot).appendRun({
        ...runIdentity,
        status: agenticStatus,
        createdAt: runStartedAt,
        completedAt: Date.now(),
        finalText,
        events: streamEvents,
        messages: result.messages,
        systemMessage: result.systemMessage,
        systemPrompt: result.systemPrompt,
        sessionId: result.sessionId || runId,
        persistedIncrementally: result.persistedIncrementally === true,
        keepSessionOpen: result.keepSessionOpen === true || result.longLivedSession === true,
        stats
      });
      if (agenticWorkspaceContext?.workspaceRoot) {
        savedWorkspaceRun = saveWorkspaceAgenticRun(executeOptions.workspaceStorageRoot, {
          ...runIdentity,
          status: agenticStatus,
          prompt: userText,
          finalText,
          events: streamEvents,
          messages: result.messages,
          startedAt: new Date(runStartedAt).toISOString(),
          completedAt: new Date().toISOString(),
          stats
        });
      }
    } catch (storeErr) {
      onLog(`req_id=${reqId} agentic_store_error=${storeErr.message}`);
    }
    if (workspaceMemory && savedWorkspaceRun?.status === 'completed') {
      try { workspaceMemory.completed(executeOptions, savedWorkspaceRun); }
      catch { logWorkspaceMemoryError(reqId, 'completed'); }
    }

    recordHistory(finalText, 'agentic', stats);

    if (isStream) {
      await writeAgenticTextStream(res, body.model, finalText, logStreamEvent);
      return;
    }

    writeJson(res, 200, completionPayloadWithText({
      id: `chatcmpl-${cryptoRandomId()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      agentic: {
        run_id: runId,
        status: agenticStatus,
        approval_required_count: Number(stats.approval_required_count || 0)
      },
      usage: {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0
      }
    }, finalText, result.finishReason || 'stop'));
    return;
  } catch (err) {
    if (requestSignal.aborted) {
      onLog(`req_id=${reqId} agentic_cancelled reason=${compactLogField(run.abortReason || requestSignal.reason || err?.message || 'aborted', 120)}`);
      throw err;
    }
    const errorEvent = compactAgenticEvent(agenticRuntimeErrorEvent(err));
    streamEvents.push(errorEvent);
    const errorDetail = String(errorEvent.message || errorEvent.output?.error || 'agentic_runtime_failed');
    const errorMessage = `Agentic 오류: ${errorDetail}`;
    const finalText = err.agenticFinalText || errorMessage;
    const stats = {
      ...summarizeAgenticEvents(streamEvents),
      status: 'failed',
      error_count: 1
    };
    try {
      createAgenticSessionStore(dataRoot).appendRun({
        ...runIdentity,
        status: 'failed',
        createdAt: runStartedAt,
        completedAt: Date.now(),
        finalText,
        events: streamEvents,
        messages: [],
        sessionId: runId,
        persistedIncrementally: false,
        stats
      });
      if (agenticWorkspaceContext?.workspaceRoot) {
        saveWorkspaceAgenticRun(agenticWorkspaceContext.historyRoot || agenticWorkspaceContext.workspaceRoot, {
          ...runIdentity,
          status: 'failed',
          prompt: userText,
          finalText,
          events: streamEvents,
          startedAt: new Date(runStartedAt).toISOString(),
          completedAt: new Date().toISOString(),
          error: errorDetail,
          statusDetail: errorDetail,
          errorLog: [{
            type: 'runtime_error',
            step: Number(errorEvent.step || 0) || 0,
            status: 'failed',
            message: errorDetail,
            error: String(errorEvent.output?.error || errorEvent.message || 'agentic_runtime_failed'),
            output: errorEvent.output || {}
          }],
          stats
        });
      }
    } catch (storeErr) {
      onLog(`req_id=${reqId} agentic_store_error=${storeErr.message}`);
    }
    recordHistory(finalText, 'agentic_error', stats);
    onLog(`req_id=${reqId} agentic_runtime_error=${compactLogField(errorMessage, 240)}`);
    if (isStream) {
      await writeAgenticErrorStream(res, body.model, errorEvent, logStreamEvent, err.agenticFinalText);
      return;
    }
    const responseErrorCode = String(errorEvent.output?.code || '').trim() === 'upstream_input_too_large_after_history_reset'
      ? 'upstream_input_too_large_after_history_reset'
      : 'agentic_runtime_failed';
    writeJson(res, 502, {
      error: {
        message: errorMessage,
        type: 'api_error',
        param: null,
        code: responseErrorCode
      },
      agentic: {
        run_id: runId,
        status: 'failed',
        ...(err.agenticFinalText ? { finalText } : {})
      }
    });
    return;
  } finally {
    stopAgenticHeartbeat();
  }
}

module.exports = { prepareAgenticChatWorkspace, runAgenticChat, compactAgenticEvent, agenticEventLogLabel, logAgenticRecoveryDetail };
