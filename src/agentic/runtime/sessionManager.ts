const crypto = require('node:crypto');
const { PrivateAgentRuntime } = require('./privateAgentRuntime');
const { isUpstreamInputTooLargeError } = require('./contextRecovery');
const { isPrematureStreamEnd } = require('../../llmStreamErrors');
const { loadAgenticContext } = require('../contextStore');
const { captureErrorDiagnostics, diagnosticExecutionContext } = require('../../errorDiagnostics');
const {
  getAgenticThread,
  upsertAgenticThread
} = require('../sessionDb');

function normalizedThreadId(options: any = {}) {
  return String(options.threadId || options.thread_id || 'default').trim() || 'default';
}

function normalizedWorkspaceId(options: any = {}) {
  return String(
    options.workspaceId ||
    options.workspace_id ||
    options.workspaceContext?.workspaceId ||
    options.workspaceContext?.workspace_id ||
    ''
  ).trim();
}

function runtimeKey(threadId, workspaceId) {
  return `${workspaceId || 'workspace'}:${threadId || 'default'}`;
}

function createStableSessionId() {
  return `session_${crypto.randomUUID()}`;
}

function unexpectedRetryDelayMs(options: any = {}, attempt = 1) {
  const configured = Number(
    options.unexpectedRetryDelayMs ??
    options.unexpected_retry_delay_ms ??
    options.agenticConfig?.runtime?.unexpectedRetryDelayMs ??
    options.agenticConfig?.runtime?.unexpected_retry_delay_ms ??
    1000
  );
  const base = Number.isFinite(configured) ? Math.max(10, Math.min(30000, configured)) : 1000;
  return Math.min(30000, base * (2 ** Math.min(5, Math.max(0, Number(attempt || 1) - 1))));
}

function unexpectedRetryMaxAttempts(options: any = {}) {
  const configured = Number(
    options.unexpectedRetryMaxAttempts ??
    options.unexpected_retry_max_attempts ??
    options.agenticConfig?.runtime?.unexpectedRetryMaxAttempts ??
    options.agenticConfig?.runtime?.unexpected_retry_max_attempts ??
    3
  );
  if (!Number.isFinite(configured)) return 3;
  return Math.max(0, Math.min(20, Math.floor(configured)));
}

function waitForUnexpectedRetry(delayMs, signal) {
  if (signal?.aborted) {
    const err: any = new Error(String(signal.reason || 'agentic_run_cancelled'));
    err.name = 'AbortError';
    throw err;
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(undefined);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      const err: any = new Error(String(signal?.reason || 'agentic_run_cancelled'));
      err.name = 'AbortError';
      reject(err);
    };
    const timer = setTimeout(finish, Math.max(0, Number(delayMs || 0)));
    signal?.addEventListener?.('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function compactRetryCause(cause, depth = 0) {
  if (cause == null || depth > 2) return null;
  if (typeof cause !== 'object') {
    const message = String(cause || '').trim().slice(0, 1000);
    return message ? { message } : null;
  }
  const out: any = {};
  for (const field of ['name', 'message', 'code', 'syscall', 'address']) {
    const value = String(cause?.[field] ?? '').trim();
    if (value) out[field] = value.slice(0, field === 'message' ? 1000 : 240);
  }
  for (const field of ['errno', 'port']) {
    const value = cause?.[field];
    if (typeof value === 'number' && Number.isFinite(value)) out[field] = value;
    else if (typeof value === 'string' && value.trim()) out[field] = value.trim().slice(0, 120);
  }
  const nested = compactRetryCause(cause?.cause, depth + 1);
  if (nested) out.cause = nested;
  return Object.keys(out).length ? out : null;
}

const TRANSIENT_AGENTIC_ERROR_CODES = new Set([
  'fetch_failed',
  'provider_stream_terminated',
  'invalid_upstream_sse_json',
  'agentic_llm_invalid_json',
  'EAI_AGAIN',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET'
]);

const RETRYABLE_RECOVERY_REASONS = new Set([
  'empty_response',
  'truncation',
  'intermediate_ack',
  'invalid_tool',
  'invalid_json'
]);

function agenticErrorStatus(err: any = {}) {
  const direct = Number(err?.status ?? err?.statusCode ?? err?.response?.status);
  if (Number.isInteger(direct) && direct >= 100 && direct <= 599) return direct;
  const code = String(err?.code || '').trim();
  const codeMatch = code.match(/^http_(\d{3})$/i);
  if (codeMatch) return Number(codeMatch[1]);
  const message = String(err?.message || err || '');
  const messageMatch = message.match(/agentic_llm_request_failed:(\d{3}):/i);
  return messageMatch ? Number(messageMatch[1]) : 0;
}

function isUnexpectedRetryableError(err: any = {}) {
  if (err?.retryable === false || err?.terminal === true) return false;
  if (isUpstreamInputTooLargeError(err)) return false;
  const code = String(err?.code || '').trim();
  if (
    code === 'upstream_input_too_large' ||
    code === 'upstream_input_too_large_after_history_reset' ||
    code === 'agentic_completion_incomplete' ||
    code === 'agentic_final_response_invalid'
  ) return false;
  const recoveryReason = String(err?.recoveryReason || '').trim();
  if (code === 'agentic_recovery_repeated') {
    return RETRYABLE_RECOVERY_REASONS.has(recoveryReason);
  }
  const status = agenticErrorStatus(err);
  if (status) {
    return status === 408 ||
      status === 409 ||
      status === 425 ||
      status === 429 ||
      (status >= 500 && status <= 599);
  }
  if (isPrematureStreamEnd(err)) return true;
  if (TRANSIENT_AGENTIC_ERROR_CODES.has(code)) return true;
  if (/(?:^|_)(?:request_)?(?:overall_)?timeout$/i.test(code)) return true;
  const message = String(err?.message || err || '').trim();
  return /^(?:TypeError:\s*)?(?:fetch failed|terminated)$/i.test(message) ||
    /\b(?:ECONNRESET|EPIPE|ETIMEDOUT|UND_ERR_(?:BODY|CONNECT|HEADERS)_TIMEOUT|UND_ERR_SOCKET)\b/i.test(message);
}

function unexpectedRetryEvent(err, attempt, delayMs, runtime) {
  const message = String(err?.message || err || 'agentic_runtime_failed').trim() || 'agentic_runtime_failed';
  const code = String(err?.code || err?.name || '').trim();
  const events = Array.isArray(runtime?.events) ? runtime.events : [];
  const step = events.reduce((max, event) => Math.max(max, Number(event?.step || 0) || 0), 0);
  const cause = compactRetryCause(err?.cause);
  const errorDetails = captureErrorDiagnostics(err, diagnosticExecutionContext(events, {
    currentFunction: 'AgenticSessionManager.runTurn', sourceFile: 'src/agentic/runtime/sessionManager.ts',
    phase: 'runtime_retry', retryAttempt: attempt, retryDelayMs: delayMs
  }));
  return {
    type: 'runtime_retry',
    step,
    message: errorDetails.message,
    errorDetails,
    output: {
      ok: false,
      status: 'retrying',
      retrying: true,
      error: errorDetails.message,
      attempt,
      delayMs,
      errorDetails,
      ...(code ? { code } : {}),
      ...(errorDetails.cause || cause ? { cause: errorDetails.cause || cause } : {})
    }
  };
}

function normalizeStoredMessage(message: any = {}) {
  const role = String(message.role || '').trim();
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: message.content || '',
    ...(message.id ? { id: message.id } : {}),
    ...(message.agenticInternal ? { agenticInternal: message.agenticInternal } : {}),
    ...(message.reasoning_content || message.reasoning ? { reasoning_content: message.reasoning_content || message.reasoning } : {})
  };
  if (message.name) out.name = String(message.name || '').trim();
  if (message.tool_call_id) out.tool_call_id = String(message.tool_call_id || '').trim();
  if (Array.isArray(message.tool_calls)) out.tool_calls = message.tool_calls;
  if (Array.isArray(message.responsesItems)) out.responsesItems = message.responsesItems;
  if (message.promptSnapshotHash) out.promptSnapshotHash = String(message.promptSnapshotHash || '');
  return out;
}

class AgenticSessionManager {
  runtimes: Map<string, any>;
  running: Set<string>;
  runtimeAccess: Map<string, number>;
  maxRuntimes: number;
  accessClock: number;

  constructor(options: any = {}) {
    this.runtimes = new Map();
    this.running = new Set();
    this.runtimeAccess = new Map();
    const configuredMax = Number(options.maxRuntimes || options.max_runtimes || 32);
    this.maxRuntimes = Number.isFinite(configuredMax)
      ? Math.max(4, Math.min(256, Math.floor(configuredMax)))
      : 32;
    this.accessClock = 0;
  }

  clear() {
    for (const runtime of this.runtimes.values()) {
      Promise.resolve(runtime?.closeMcpManager?.()).catch(() => {});
    }
    this.runtimes.clear();
    this.running.clear();
    this.runtimeAccess.clear();
  }

  touchRuntime(key) {
    this.accessClock += 1;
    this.runtimeAccess.set(key, this.accessClock);
  }

  evictIdleRuntimesToLimit(limit = this.maxRuntimes, protectedKey = '') {
    const normalizedLimit = Number.isFinite(Number(limit))
      ? Math.max(0, Math.floor(Number(limit)))
      : this.maxRuntimes;
    while (this.runtimes.size > normalizedLimit) {
      const candidate = [...this.runtimes.keys()]
        .filter((key) => key !== protectedKey && !this.running.has(key))
        .sort((left, right) => Number(this.runtimeAccess.get(left) || 0) - Number(this.runtimeAccess.get(right) || 0))[0];
      if (!candidate) return;
      const runtime = this.runtimes.get(candidate);
      this.runtimes.delete(candidate);
      this.runtimeAccess.delete(candidate);
      Promise.resolve(runtime?.closeMcpManager?.()).catch(() => {});
    }
  }

  evictIdleRuntimeForInsert(protectedKey = '') {
    this.evictIdleRuntimesToLimit(this.maxRuntimes - 1, protectedKey);
  }

  restoreRuntime(options: any = {}) {
    const threadId = normalizedThreadId(options);
    const workspaceId = normalizedWorkspaceId(options);
    const key = runtimeKey(threadId, workspaceId);
    // A failed read must not silently create a new empty conversation.
    const thread = options.dataRoot && workspaceId
      ? getAgenticThread(options.dataRoot, threadId, workspaceId) : null;
    const activeSessionId = String(thread?.activeSessionId || thread?.active_session_id || '').trim();
    const sessionId = activeSessionId || createStableSessionId();
    const runtime = new PrivateAgentRuntime({
      ...options,
      __longLivedSession: true,
      threadId,
      sessionId
    });
    if (thread) {
      const durableContext = activeSessionId ? loadAgenticContext(options.dataRoot, activeSessionId) : null;
      const rows = durableContext?.messages || [];
      runtime.restoreSession({
        sessionId,
        durableContext,
        messages: rows.map(normalizeStoredMessage).filter(Boolean),
        continuationState: thread.continuationState || {},
        systemMessage: thread.systemPrompt
          ? {
              role: 'system',
              content: thread.systemPrompt,
              promptSnapshotHash: thread.promptSnapshotHash || thread.prompt_snapshot_hash || ''
            }
          : null,
        persistedIncrementally: true
      });
    }
    this.evictIdleRuntimeForInsert(key);
    this.runtimes.set(key, runtime);
    this.touchRuntime(key);
    return runtime;
  }

  persistThread(runtime, options: any = {}, status = 'active') {
    const threadId = normalizedThreadId(options);
    const workspaceId = normalizedWorkspaceId(options);
    if (!options.dataRoot || !threadId || !workspaceId) return;
    const system = runtime.systemMessage || {};
    try {
      upsertAgenticThread(options.dataRoot, {
        threadId,
        workspaceId,
        activeSessionId: runtime.sessionId,
        systemPrompt: system.content || '',
        promptSnapshotHash: system.promptSnapshotHash || '',
        status
      });
      runtime.persistContinuationState?.();
    } catch {
      // Thread persistence must not mask the runtime result or original failure.
    }
  }

  async runTurn(options: any = {}) {
    const threadId = normalizedThreadId(options);
    const workspaceId = normalizedWorkspaceId(options);
    if (!workspaceId) {
      return await new PrivateAgentRuntime(options).runConversation(options);
    }
    const key = runtimeKey(threadId, workspaceId);
    if (this.running.has(key)) {
      const err: any = new Error('agentic_thread_busy');
      err.code = 'agentic_thread_busy';
      throw err;
    }
    const runtime = this.runtimes.get(key) || this.restoreRuntime(options);
    this.touchRuntime(key);
    const sessionId = String(runtime.sessionId || '').trim() || createStableSessionId();
    runtime.sessionId = sessionId;
    const runOptions = {
      ...options,
      __longLivedSession: true,
      threadId,
      sessionId
    };
    this.running.add(key);
    try {
      let retryAttempt = 0;
      const maxRetryAttempts = unexpectedRetryMaxAttempts(runOptions);
      while (true) {
        try {
          const result = await runtime.runConversation({
            ...runOptions,
            __unexpectedRetryContinuation: retryAttempt > 0
          });
          this.persistThread(runtime, runOptions, 'active');
          return {
            ...result,
            sessionId: runtime.sessionId,
            keepSessionOpen: true,
            longLivedSession: true
          };
        } catch (err) {
          if (runOptions.signal?.aborted) throw err;
          if (!isUnexpectedRetryableError(err)) throw err;
          if (retryAttempt >= maxRetryAttempts) throw err;
          retryAttempt += 1;
          const delayMs = unexpectedRetryDelayMs(runOptions, retryAttempt);
          runtime.emit(unexpectedRetryEvent(err, retryAttempt, delayMs, runtime));
          runtime.prepareUnexpectedRetry?.(err, retryAttempt);
          this.persistThread(runtime, runOptions, 'active');
          await waitForUnexpectedRetry(delayMs, runOptions.signal);
        }
      }
    } catch (err) {
      this.persistThread(runtime, runOptions, 'active');
      throw err;
    } finally {
      this.running.delete(key);
      this.touchRuntime(key);
      this.evictIdleRuntimesToLimit();
    }
  }
}

let defaultManager = null;

function getDefaultAgenticSessionManager() {
  if (!defaultManager) defaultManager = new AgenticSessionManager();
  return defaultManager;
}

module.exports = {
  AgenticSessionManager,
  getDefaultAgenticSessionManager,
  __test: {
    unexpectedRetryDelayMs,
    unexpectedRetryMaxAttempts,
    waitForUnexpectedRetry,
    unexpectedRetryEvent,
    compactRetryCause,
    agenticErrorStatus,
    isUnexpectedRetryableError
  }
};
