const { enforceToolResultTurnBudget, maybePersistToolResult } = require('../toolOutput');

const MAX_TOOL_TIMEOUT_MS = 1800000;
const TERMINAL_SETTLE_GRACE_MS = 10000;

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
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err: any = new Error('agentic_tool_timeout');
      err.name = 'AbortError';
      err.code = 'agentic_tool_timeout';
      err.timeoutMs = timeoutMs;
      err.status = 'failed';
      reject(err);
      controller.abort('agentic_tool_timeout');
    }, timeoutMs);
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
    clearTimeout(timer);
    linked.cleanup();
  }
}

function normalizeCall(call: any = {}, index = 0) {
  const rawArguments = call.arguments ?? call.function?.arguments ?? call.input;
  let args = {};
  if (rawArguments && typeof rawArguments === 'object' && !Array.isArray(rawArguments)) {
    args = rawArguments;
  } else if (typeof rawArguments === 'string' && rawArguments.trim()) {
    try {
      const parsed = JSON.parse(rawArguments);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed;
    } catch {
      args = {};
    }
  }
  return {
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
  const parameters = schema.parameters && typeof schema.parameters === 'object'
    ? schema.parameters
    : {};
  return { entry, parameters };
}

function validateValueType(toolName, key, value, schema: any = {}) {
  const type = String(schema.type || '').trim();
  if (!type || value == null) return null;
  if (type === 'string' && typeof value !== 'string') return `invalid_argument_type:${toolName}.${key}:string`;
  if (type === 'boolean' && typeof value !== 'boolean') return `invalid_argument_type:${toolName}.${key}:boolean`;
  if (type === 'array' && !Array.isArray(value)) return `invalid_argument_type:${toolName}.${key}:array`;
  if (type === 'object' && (typeof value !== 'object' || Array.isArray(value))) return `invalid_argument_type:${toolName}.${key}:object`;
  if (type === 'integer' && (!Number.isInteger(Number(value)) || String(value).trim() === '')) return `invalid_argument_type:${toolName}.${key}:integer`;
  if (type === 'number' && !Number.isFinite(Number(value))) return `invalid_argument_type:${toolName}.${key}:number`;
  return null;
}

function validateToolCallPreflight(registry, call) {
  const normalized = normalizeCall(call);
  if (!normalized.name) return { ok: false, error: 'tool_name_required', call: normalized };
  const resolved = schemaForCall(registry, normalized.name);
  if (!resolved) return { ok: false, error: `unknown_tool:${normalized.name}`, call: normalized };
  const parameters = resolved.parameters || {};
  const args = normalized.arguments && typeof normalized.arguments === 'object' && !Array.isArray(normalized.arguments)
    ? normalized.arguments
    : {};
  const required = Array.isArray(parameters.required) ? parameters.required : [];
  for (const key of required) {
    const value = args[key];
    if (value == null || value === '') return { ok: false, error: `missing_argument:${normalized.name}.${key}`, call: normalized };
  }
  const properties = parameters.properties && typeof parameters.properties === 'object' ? parameters.properties : {};
  if (parameters.additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        return { ok: false, error: `unexpected_argument:${normalized.name}.${key}`, call: normalized };
      }
    }
  }
  for (const [key, propSchema] of Object.entries(properties)) {
    if (!Object.prototype.hasOwnProperty.call(args, key)) continue;
    const typeError = validateValueType(normalized.name, key, args[key], propSchema);
    if (typeError) return { ok: false, error: typeError, call: normalized };
  }
  return { ok: true, call: normalized };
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
  const preflight = validateToolCallPreflight(registry, normalized);
  if (!preflight.ok) {
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: false,
      error: preflight.error,
      preflight: true
    };
  }
  try {
    const rawOutput = await executeToolWithTimeout(registry, normalized, options);
    const output = maybePersistToolResult(options.dataRoot, normalized.name, rawOutput, options.toolOutput || {});
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: true,
      output
    };
  } catch (err) {
    return {
      callId: normalized.id,
      name: normalized.name,
      ok: false,
      error: err?.message || String(err || 'tool_failed')
    };
  }
}

async function executeToolCalls(registry, calls, options: any = {}) {
  const rows = (Array.isArray(calls) ? calls : []).map(normalizeCall).filter((call) => call.name);
  const parallel = shouldParallelizeToolBatch(registry, rows);
  if (parallel) {
    const requestedConcurrency = Number(options.maxConcurrency || options.max_concurrency || 4);
    const maxConcurrency = Number.isFinite(requestedConcurrency)
      ? Math.max(1, Math.min(16, Math.floor(requestedConcurrency)))
      : 4;
    const results = await executeWithConcurrency(rows, maxConcurrency, (call) => executeOne(registry, call, options));
    return { parallel: true, results: enforceToolResultTurnBudget(options.dataRoot, results, options.toolOutput || {}) };
  }
  const results = [];
  for (const call of rows) {
    results.push(await executeOne(registry, call, options));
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
