const { enforceToolResultTurnBudget, maybePersistToolResult } = require('../toolOutput');
const { validateToolArguments, firstToolArguments } = require('../toolSchemaValidation');
const { inspectToolResult } = require('../toolDiagnostics');
const { captureErrorDiagnostics, diagnosticInput } = require('../../errorDiagnostics');

const MAX_TOOL_TIMEOUT_MS = 1800000;
const TERMINAL_SETTLE_GRACE_MS = 10000;
const NORMALIZED_CALL = Symbol('normalizedToolCall');

function resolveToolExecutionTimeoutMs(call: any = {}, options: any = {}) {
  const configured = Number(options.timeoutMs || 300000);
  const timeoutMs = Math.max(
    100,
    Math.min(MAX_TOOL_TIMEOUT_MS, Number.isFinite(configured) ? configured : 300000)
  );
  if (String(call.name || '').trim() !== 'terminal') return timeoutMs;
  // The terminal tool owns its activity-aware idle timer and absolute runtime cap.
  // Keep the generic executor alive long enough for that cap plus process-tree cleanup.
  return Math.max(timeoutMs, MAX_TOOL_TIMEOUT_MS + TERMINAL_SETTLE_GRACE_MS);
}

function anySignal(signals) {
  const controller = new AbortController();
  const listeners = [];
  const abort = (reason) => {
    if (!controller.signal.aborted) controller.abort(reason || 'aborted');
  };
  for (const signal of Array.isArray(signals) ? signals : []) {
    if (!signal) continue;
    if (signal.aborted) abort(signal.reason);
    const listener = () => abort(signal.reason);
    signal.addEventListener?.('abort', listener, { once: true });
    listeners.push({ signal, listener });
  }
  return {
    signal: controller.signal,
    cleanup() {
      for (const row of listeners) row.signal.removeEventListener?.('abort', row.listener);
    }
  };
}

function abortError(reason) {
  const value = String(reason || 'agentic_loop_aborted');
  const err: any = new Error(value);
  err.name = 'AbortError';
  if (value === 'agentic_tool_timeout') err.code = 'agentic_tool_timeout';
  return err;
}

async function executeToolWithTimeout(registry, call, options: any = {}) {
  const timeoutMs = resolveToolExecutionTimeoutMs(call, options);
  const controller = new AbortController();
  const linked = anySignal([options.signal, controller.signal]);
  let timer: any = null;
  let maxTimer: any = null;
  let finished = false;
  const searchActivity = String(call.name || '').trim() === 'search_files';
  const timeout = new Promise((_, reject) => {
    const onTimeout = (limitMs) => {
      const err: any = new Error('agentic_tool_timeout');
      err.name = 'AbortError';
      err.code = 'agentic_tool_timeout';
      err.timeoutMs = limitMs;
      err.status = 'failed';
      reject(err);
      controller.abort('agentic_tool_timeout');
    };
    timer = setTimeout(() => onTimeout(timeoutMs), timeoutMs);
    if (searchActivity) maxTimer = setTimeout(() => onTimeout(MAX_TOOL_TIMEOUT_MS), MAX_TOOL_TIMEOUT_MS);
  });
  const aborted = new Promise((_, reject) => {
    if (linked.signal.aborted) {
      reject(abortError(linked.signal.reason));
      return;
    }
    linked.signal.addEventListener('abort', () => reject(abortError(linked.signal.reason)), { once: true });
  });
  try {
    return await Promise.race([
      registry.execute(call.name, call.arguments || {}, {
        signal: linked.signal,
        runId: options.runId || options.run_id || '',
        sessionId: options.sessionId || options.session_id || '',
        workspaceId: options.workspaceId || options.workspace_id || '',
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
      timeout,
      aborted
    ]);
  } finally {
    finished = true;
    clearTimeout(timer);
    clearTimeout(maxTimer);
    linked.cleanup();
  }
}

function normalizeCall(call: any = {}, index = 0) {
  call = call && typeof call === 'object' ? call : {};
  if (call[NORMALIZED_CALL]) return call;
  const rawArguments = firstToolArguments(call.arguments, call.function?.arguments, call.input);
  let args: any = rawArguments === undefined ? {} : rawArguments;
  if (rawArguments && typeof rawArguments === 'object' && !Array.isArray(rawArguments)) {
    args = rawArguments;
  } else if (typeof rawArguments === 'string' && rawArguments.trim()) {
    try {
      const parsed = JSON.parse(rawArguments);
      args = parsed;
    } catch {
      args = rawArguments;
    }
  }
  return {
    [NORMALIZED_CALL]: true,
    id: String(call.id || call.callId || `call_${index}`),
    name: String(call.name || call.function?.name || '').trim(),
    arguments: args
  };
}

function fileTargetForCall(call) {
  const args = call.arguments || {};
  return String(args.path || args.file || args.target || '').replaceAll('\\', '/').trim().toLowerCase();
}

function schemaForCall(registry, name) {
  const entry = typeof registry.getEntry === 'function' ? registry.getEntry(name) : null;
  if (!entry) return null;
  const schema = entry.schema && typeof entry.schema === 'object' ? entry.schema : {};
  const parameters = schema.parameters === undefined ? {} : schema.parameters;
  return { entry, parameters };
}

function validateToolCallPreflight(registry, call) {
  const normalized = normalizeCall(call);
  if (!normalized.name) return { ok: false, error: 'tool_name_required', call: normalized };
  const resolved = schemaForCall(registry, normalized.name);
  if (!resolved) return { ok: false, error: `unknown_tool:${normalized.name}`, call: normalized };
  const parameters = resolved.parameters;
  return { ...validateToolArguments(normalized.name, parameters, normalized.arguments), call: normalized };
}

function shouldParallelizeToolBatch(registry, calls) {
  const rows = (Array.isArray(calls) ? calls : []).map(normalizeCall).filter((call) => call.name);
  if (rows.length <= 1) return false;
  const targets = new Set();
  let hasReadOnly = false;
  let hasWrite = false;
  for (const call of rows) {
    const entry = typeof registry.getEntry === 'function' ? registry.getEntry(call.name) : null;
    if (!entry) return false;
    if (entry.interactive === true) return false;
    if (entry.readOnly === true || ['read_file', 'search_files', 'session_search', 'skills_list', 'skill_view'].includes(call.name)) {
      hasReadOnly = true;
      continue;
    }
    hasWrite = true;
    if (!['write_file', 'patch', 'patch_file'].includes(call.name)) return false;
    const target = fileTargetForCall(call);
    if (!target || targets.has(target)) return false;
    targets.add(target);
  }
  if (hasReadOnly && hasWrite) return false;
  return true;
}

async function executeWithConcurrency(rows, limit, execute) {
  const results = new Array(rows.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < rows.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await execute(rows[index]);
    }
  };
  const count = Math.max(1, Math.min(rows.length, Math.floor(Number(limit) || 1)));
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

async function executeOne(registry, call, options: any = {}) {
  const normalized = normalizeCall(call);
  const startedAt = Date.now();
  const context = (phase) => ({
    ...(options.diagnosticContext || {}), phase,
    currentFunction: 'executeOne', callerFunction: 'executeToolCalls', sourceFile: 'src/agentic/runtime/toolExecutor.ts',
    tool: normalized.name, callId: normalized.id, input: diagnosticInput(normalized.arguments),
    runId: options.runId || '', sessionId: options.sessionId || '', workspaceId: options.workspaceId || '',
    startedAt: new Date(startedAt).toISOString(), elapsedMs: Date.now() - startedAt,
    timeoutMs: resolveToolExecutionTimeoutMs(normalized, options)
  });
  const preflight = validateToolCallPreflight(registry, normalized);
  if (!preflight.ok) {
    const errorDetails = captureErrorDiagnostics({ message: preflight.error, code: 'tool_preflight_failed' }, {
      ...context('tool_preflight'), validationIssues: preflight.issues || []
    });
    options.onRawResult?.(normalized, { ok: false, error: preflight.error, errorDetails });
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: false,
      error: preflight.error,
      preflight: true,
      errorDetails,
      output: { ok: false, error: preflight.error, errorDetails }
    };
  }
  try {
    await options.evidenceTracker?.refreshRemote?.(normalized, options.signal);
    const before = options.evidenceTracker?.before(normalized, registry.getEntry?.(normalized.name));
    const rawOutput = await executeToolWithTimeout(registry, normalized, options);
    await options.evidenceTracker?.refreshRemote?.(normalized, options.signal);
    const executionEvidence = options.evidenceTracker?.after(normalized, rawOutput, before);
    const failure = inspectToolResult(rawOutput);
    const errorDetails = failure ? captureErrorDiagnostics({ ...failure.value, error: failure.error }, {
      ...context(failure.phase), reportedStatus: { ok: rawOutput?.ok, isError: failure.value?.isError, exitCode: failure.value?.exitCode }
    }) : null;
    const diagnosedOutput = failure ? { ...rawOutput, ok: false, error: failure.error, errorDetails } : rawOutput;
    options.onRawResult?.(normalized, diagnosedOutput);
    const output = maybePersistToolResult(options.dataRoot, normalized.name, diagnosedOutput, options.toolOutput || {});
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: !failure,
      ...(failure ? { error: failure.error } : {}),
      executionEvidence,
      output: errorDetails && output && typeof output === 'object' ? { ...output, ok: false, errorDetails } : output,
      ...(errorDetails ? { errorDetails } : {})
    };
  } catch (err) {
    const errorDetails = captureErrorDiagnostics(err, context('tool_execution'));
    const error = errorDetails.message;
    options.onRawResult?.(normalized, { ok: false, error, errorDetails });
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: false,
      error,
      errorDetails,
      output: {
        ...Object.fromEntries(['code', 'stack', 'cause', 'command', 'cwd', 'path', 'syscall', 'exitCode', 'signal', 'timeoutMs', 'stdout', 'stderr']
          .filter((key) => errorDetails[key] != null).map((key) => [key, errorDetails[key]])),
        ok: false,
        error,
        errorDetails
      }
    };
  }
}

async function executeToolCalls(registry, calls, options: any = {}) {
  const rows = (Array.isArray(calls) ? calls : []).map(normalizeCall);
  const parallel = shouldParallelizeToolBatch(registry, rows);
  if (parallel) {
    const requestedConcurrency = options.evidenceTracker?.serial ? 1 : Number(options.maxConcurrency || options.max_concurrency || 4);
    const maxConcurrency = Number.isFinite(requestedConcurrency)
      ? Math.max(1, Math.min(16, Math.floor(requestedConcurrency)))
      : 4;
    const diagnosticContext = {
      ...(options.diagnosticContext || {}), batchMode: 'parallel',
      parallelCalls: rows.map((call) => ({ callId: call.id, tool: call.name }))
    };
    const results = await executeWithConcurrency(rows, maxConcurrency, (call) => executeOne(registry, call, { ...options, diagnosticContext }));
    return { parallel: true, results: enforceToolResultTurnBudget(options.dataRoot, results, options.toolOutput || {}) };
  }
  const results = [];
  let previousExecution = options.diagnosticContext?.previousExecution || null;
  for (const call of rows) {
    const result = await executeOne(registry, call, { ...options, diagnosticContext: {
      ...(options.diagnosticContext || {}), batchMode: 'sequential', previousExecution
    } });
    results.push(result);
    previousExecution = { functionName: 'registry.execute', tool: call.name, callId: call.id,
      outcome: result.ok && result.output?.ok !== false ? 'completed' : 'failed', at: new Date().toISOString() };
    if (options.signal?.aborted) break;
  }
  return { parallel: false, results: enforceToolResultTurnBudget(options.dataRoot, results, options.toolOutput || {}) };
}

module.exports = {
  resolveToolExecutionTimeoutMs,
  executeToolWithTimeout,
  executeToolCalls,
  shouldParallelizeToolBatch,
  validateToolCallPreflight
};
