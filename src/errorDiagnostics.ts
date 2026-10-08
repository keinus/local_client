// Plain JSON diagnostics survive Error -> IPC -> SQLite -> renderer round trips.
// Keep request inputs out of diagnostics. Explicit response snapshots are redacted and bounded.
const ERROR_FIELDS = [
  'name', 'message', 'code', 'type', 'status', 'statusCode', 'errno', 'syscall',
  'address', 'port', 'path', 'command', 'cwd', 'exitCode', 'signal', 'timeoutMs',
  'reason', 'retryable', 'terminal', 'stdout', 'stderr', 'responseBody', 'stack', 'socket', 'upstreamError', 'processStarted'
];
const SECRET_KEY = /^(?:authorization|proxy.authorization|cookie|set.cookie|password|passwd|secret|api.?key|access.?token|refresh.?token|token|private.?key|client.?secret)$/i;

function redactDiagnosticText(value) {
  return String(value ?? '')
    .replace(/\b(Bearer|Basic)\s+[^\s"'<>]+/gi, '$1 [REDACTED]')
    .replace(/\b(https?:\/\/)([^\s/@]+)@/gi, '$1[REDACTED]@')
    .replace(/(\bhttps?:\/\/[^\s?#"'<>]*\?)[^\s#"'<>]+/gi, '$1[REDACTED_QUERY]')
    // Tool arguments inside raw SSE/JSON have escaped quotes around credentials.
    .replace(/(\\+"(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|client[_-]?secret|secret)\\+"\s*:\s*)(\\+")(?:(?!\\+")[^\r\n])*(\\+")/gi, '$1$2[REDACTED]$3')
    .replace(/((?:["']?)(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|client[_-]?secret|secret)(?:["']?)\s*[:=]\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}]+)/gi,
      (_match, prefix, value) => {
        const quote = /^["']/.test(value) ? value[0] : '';
        return `${prefix}${quote}[REDACTED]${quote && value.length > 1 && value.endsWith(quote) ? quote : ''}`;
      })
    .replace(/(--(?:api-key|token|password|secret)\s+)(?:"[^"\r\n]*"|'[^'\r\n]*'|\S+)/gi, '$1[REDACTED]');
}

function safeDiagnosticValue(value, options: any = {}) {
  const seen = new Set();
  let remaining = Number(options.maxChars || 80000);
  const visit = (input, key = '', depth = 0): any => {
    if (SECRET_KEY.test(key)) return '[REDACTED]';
    if (input == null || typeof input === 'boolean') return input;
    if (typeof input === 'number') return Number.isFinite(input) ? input : String(input);
    if (typeof input === 'string' || typeof input === 'bigint') {
      const text = redactDiagnosticText(input);
      const limit = Math.min(remaining, /stack|stdout|stderr/.test(key) ? 16000 : 8000);
      if (limit <= 80) return '[diagnostic size limit]';
      const clipped = text.length > limit
        ? `${text.slice(0, Math.floor(limit * 0.65))}\n[truncated ${text.length - limit} characters]\n${text.slice(-Math.floor(limit * 0.35))}`
        : text;
      remaining -= JSON.stringify(clipped).length;
      return clipped;
    }
    if (typeof input !== 'object') return undefined;
    if (seen.has(input)) return '[circular reference]';
    if (depth > 12 || remaining <= 80) return '[diagnostic depth/size limit]';
    seen.add(input);
    try {
      if (Array.isArray(input)) return input.slice(0, 32).map((item) => visit(item, '', depth + 1));
      const out: any = {};
      const keys = key === 'socket' ? ['localAddress', 'localPort', 'remoteAddress', 'remotePort', 'remoteFamily', 'timeout', 'bytesWritten', 'bytesRead']
        : input instanceof Error ? [...ERROR_FIELDS, 'cause', 'errors'] : Object.keys(input).slice(0, 64);
      for (const field of keys) {
        let next;
        try { next = input[field]; } catch { next = '[property unavailable]'; }
        if (next !== undefined) out[field] = visit(next, field, depth + 1);
      }
      return out;
    } finally {
      seen.delete(input);
    }
  };
  return visit(value);
}

function diagnosticInput(input: any = {}) {
  if (!input || typeof input !== 'object') return { valueType: typeof input };
  const out: any = {};
  for (const key of ['command', 'cmd', 'cwd', 'workdir', 'path', 'filePath', 'target', 'description', 'purpose', 'operation', 'timeoutMs', 'server', 'tool']) {
    if (input[key] != null) out[key] = input[key];
  }
  for (const key of ['content', 'code', 'patch', 'argumentsPreview']) {
    if (typeof input[key] === 'string') out[`${key}Chars`] = input[key].length;
  }
  out.argumentKeys = Object.keys(input).slice(0, 32);
  return safeDiagnosticValue(out, { maxChars: 8000 });
}

function stackLocation(stack) {
  for (const line of String(stack || '').split(/\r?\n/).slice(1)) {
    const frame = line.trim();
    const named = frame.match(/^at (.+?) \((.+):(\d+):(\d+)\)$/);
    const anonymous = frame.match(/^at (.+):(\d+):(\d+)$/);
    if (named) return { functionName: named[1], file: named[2], line: Number(named[3]), column: Number(named[4]), frame };
    if (anonymous) return { functionName: '(anonymous)', file: anonymous[1], line: Number(anonymous[2]), column: Number(anonymous[3]), frame };
  }
  return null;
}

function diagnosticExecutionContext(events, context: any = {}) {
  const history = [];
  let previousExecution = null;
  let step = 0;
  for (let index = (events?.length || 0) - 1; index >= 0 && history.length < 16; index -= 1) {
    const event = events[index] || {};
    if (!step && Number(event.step) > 0) step = Number(event.step);
    if (!['step_start', 'model_attempt_start', 'model_attempt_commit', 'model_step', 'tool_start', 'tool_call', 'tool_result', 'runtime_retry', 'provider_fallback'].includes(event.type)) continue;
    const row = {
      type: event.type, step: Number(event.step || 0), at: event.at || event.timestamp || '',
      functionName: event.type === 'model_step' ? 'requestToolChat'
        : event.type === 'tool_result' ? 'registry.execute' : '',
      tool: event.tool || '', callId: event.callId || event.call_id || '',
      outcome: event.type === 'tool_result' ? (event.output?.ok === false ? 'failed' : 'completed')
        : event.type === 'model_step' ? 'completed' : '',
      ...(event.input ? { input: diagnosticInput(event.input) } : {})
    };
    if (!previousExecution && ['model_step', 'tool_result'].includes(event.type)) previousExecution = row;
    history.push(row);
  }
  return safeDiagnosticValue({ step, previousExecution, executionHistory: history.reverse(), ...context });
}

function errorExplanation(error, root, context) {
  const text = `${error.code || ''} ${error.message || ''} ${root.code || ''} ${root.message || ''}`;
  if (error.code === 'provider_stream_error') return {
    category: 'upstream_error', summary: '모델 서버 또는 중간 게이트웨이가 SSE 오류를 반환했습니다.',
    nextCheck: '서버가 보낸 오류와 해당 요청의 서버 로그를 대조하세요. 로컬 HTTP 파서 오류와 구분해야 합니다.'
  };
  if (/Invalid EOF state|HPE_INVALID_EOF_STATE|UND_ERR_SOCKET|ECONNRESET|provider_stream_terminated|premature close/i.test(text)) return {
    category: 'stream_interrupted', summary: '모델 HTTP 응답이 완결되기 전에 연결이 종료되었거나 완료 신호를 받지 못했습니다.',
    nextCheck: '응답 압축/전송 헤더, 마지막 수신 시각, finish_reason·DONE·도구 인자 수신 상태를 확인하세요. 연결을 닫은 주체는 이 오류만으로 확정할 수 없습니다.'
  };
  if (/ENOENT/.test(text)) return { category: 'not_found', summary: '요청한 파일·디렉터리 또는 실행 파일을 찾지 못했습니다.', nextCheck: 'path, cwd, 실행 명령, syscall과 실제 설치 경로를 확인하세요.' };
  if (/EACCES|EPERM|permission_denied/.test(text)) return { category: 'permission', summary: '파일 접근 또는 작업 실행 권한이 거부되었습니다.', nextCheck: '실행 계정의 권한과 작업 경로, workspace 정책을 확인하세요.' };
  if (/timeout|ETIMEDOUT/i.test(text)) return { category: 'timeout', summary: '요청 또는 도구 실행의 대기 시간이 제한을 초과했습니다.', nextCheck: 'timeoutMs, 전체 경과 시간, 마지막 활동 이후 경과 시간과 명령 출력의 끝부분을 확인하세요.' };
  if (error.exitCode != null && Number(error.exitCode) !== 0) return { category: 'process_exit', summary: `실행 프로세스가 종료 코드 ${error.exitCode}로 실패했습니다.`, nextCheck: 'stderr/stdout의 원문과 실행 명령·cwd를 확인하세요.' };
  return { category: context.phase || 'execution_error', summary: String(root.message || error.message || '실행 단계에서 오류가 보고되었습니다.'), nextCheck: '발생 위치, 중첩 cause, 호출 스택과 직전 실행 기록을 확인하세요. 기록되지 않은 원인은 추정하지 않습니다.' };
}

function captureErrorDiagnostics(error, context: any = {}) {
  const previous = error?.errorDetails && typeof error.errorDetails === 'object' ? error.errorDetails : {};
  const serialized: any = {};
  if (error && typeof error === 'object') {
    for (const field of [...ERROR_FIELDS, 'cause', 'errors']) {
      try { if (error[field] !== undefined) serialized[field] = error[field]; } catch { serialized[field] = '[property unavailable]'; }
    }
  }
  serialized.message = serialized.message || error?.error || (typeof error === 'string' ? error : '') || 'execution_failed';
  serialized.name = serialized.name || (serialized.stack ? 'Error' : 'ReportedFailure');
  const clean = safeDiagnosticValue(serialized, { maxChars: 48000 });
  let observationStack = previous.observationStack || '';
  if (!clean.stack && !observationStack) {
    const observed = new Error('Failure observed here (not the original throw site)');
    Error.captureStackTrace?.(observed, captureErrorDiagnostics);
    observationStack = observed.stack || '';
  }
  let root = clean;
  const chain = new Set();
  while (root?.cause && typeof root.cause === 'object' && !chain.has(root.cause)) { chain.add(root); root = root.cause; }
  if (root?.cause && typeof root.cause === 'string') root = { name: 'Cause', message: root.cause };
  const mergedContext = { ...context, ...(previous.context || {}) };
  delete mergedContext.transport;
  // The inner failure phase stays authoritative; outer boundaries add run identity/history.
  for (const key of ['runId', 'requestId', 'threadId', 'sessionId', 'workspaceId', 'model', 'step', 'previousExecution', 'executionHistory']) {
    const previousValue = previous.context?.[key];
    if (context[key] != null && (previousValue == null || previousValue === '' || (key === 'step' && !previousValue))) mergedContext[key] = context[key];
  }
  for (const key of ['retryAttempt', 'retryDelayMs']) {
    if (context[key] != null) mergedContext[key] = context[key];
  }
  const boundary = context.currentFunction ? {
    functionName: context.currentFunction, file: context.sourceFile || '', phase: context.phase || '', at: new Date().toISOString()
  } : null;
  const boundaries = [...(previous.boundaries || [])];
  if (boundary && boundaries.at(-1)?.functionName !== boundary.functionName) boundaries.push(boundary);
  const toolFailure = previous.toolFailure || require('./agentic/toolDiagnostics').classifyToolFailure(clean, mergedContext);
  return safeDiagnosticValue({
    ...previous, ...clean,
    schemaVersion: 1, capturedAt: previous.capturedAt || new Date().toISOString(),
    explanation: toolFailure ? { category: toolFailure.category, summary: toolFailure.summary, nextCheck: toolFailure.nextCheck }
      : errorExplanation(clean, root || {}, mergedContext),
    ...(toolFailure ? { toolFailure } : {}),
    location: previous.location || stackLocation(root?.stack) || stackLocation(clean.stack),
    ...(observationStack ? { observationStack, observationLocation: stackLocation(observationStack) } : {}),
    rootCause: { name: root?.name || '', message: root?.message || '', code: root?.code || '', location: stackLocation(root?.stack) },
    context: mergedContext, boundaries: boundaries.slice(-16),
    ...(context.transport || previous.transport ? { transport: { ...(context.transport || {}), ...(previous.transport || {}) } } : {})
  });
}

function attachErrorDiagnostics(error, context: any = {}) {
  const target = error && typeof error === 'object' ? error : new Error(String(error || 'execution_failed'));
  const details = captureErrorDiagnostics(target, context);
  try { target.errorDetails = details; return target; } catch {
    const wrapped: any = new Error(details.message, { cause: target });
    wrapped.errorDetails = details;
    return wrapped;
  }
}

function omitDiagnosticDetails(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const { errorDetails: _diagnostics, ...out } = result;
  if (out.result && typeof out.result === 'object') {
    const { errorDetails: _nestedDiagnostics, ...nested } = out.result;
    out.result = nested;
  }
  return out;
}

module.exports = {
  redactDiagnosticText, safeDiagnosticValue, diagnosticInput, stackLocation,
  diagnosticExecutionContext, captureErrorDiagnostics, attachErrorDiagnostics, omitDiagnosticDetails
};
