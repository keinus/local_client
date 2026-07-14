const { requestApproval } = require('../approvalStore');
const { assertPathAllowed } = require('../toolGuards');
const { detectDangerousCommand, isCommandAllowlisted, normalizeCommand } = require('../dangerousCommand');
const { appendBoundedText, limitText, normalizeLimits } = require('../toolOutput');
const { decodeProcessOutputChunk } = require('../processOutput');
const { withBundledRipgrepOnPath } = require('../ripgrepRuntime');
const {
  startBackgroundProcess,
  listProcesses,
  getProcess,
  processLogs,
  processNotifications,
  writeProcessStdin,
  waitProcess,
  killProcess,
  closeProcess,
  spawnProcessTree,
  attachAbortListener,
  terminateProcessTree
} = require('./processRegistry');

const FOREGROUND_EXIT_DRAIN_GRACE_MS = 250;

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters
    }
  };
}

function approvalRequired(dataRoot, workspaceId, sessionId, operation, request, ctx: any = {}) {
  const approval = requestApproval(dataRoot, {
    workspaceId,
    sessionId: ctx.sessionId || sessionId,
    runId: ctx.runId || '',
    toolCallId: ctx.toolCallId || '',
    toolName: ctx.toolName || operation,
    arguments: ctx.toolArguments || request?.replay?.input || {},
    cwd: request?.cwd || '',
    operation,
    request
  });
  return {
    ok: false,
    approval_required: true,
    approvalId: approval.id,
    operation
  };
}

function shellCommandArgs(command) {
  const text = String(command || '');
  if (process.platform === 'win32') {
    const utf8Preamble = [
      '$OutputEncoding = New-Object System.Text.UTF8Encoding $false',
      '[Console]::InputEncoding = $OutputEncoding',
      '[Console]::OutputEncoding = $OutputEncoding',
      'try { chcp.com 65001 > $null } catch {}'
    ].join('; ');
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${utf8Preamble}; ${text}`]
    };
  }
  return {
    command: '/bin/sh',
    args: ['-lc', text]
  };
}

function quoteArg(arg) {
  const text = String(arg || '');
  if (process.platform === 'win32') return `'${text.replace(/'/g, "''")}'`;
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

function commandTextFromInput(input: any = {}) {
  const command = String(input.command || '').trim();
  if (!command) throw new Error('command_required');
  const args = Array.isArray(input.args) ? input.args.map(String) : [];
  if (!args.length) return command;
  if (process.platform === 'win32') return `& ${quoteArg(command)} ${args.map(quoteArg).join(' ')}`;
  return [quoteArg(command), ...args.map(quoteArg)].join(' ');
}

function structuredProcessSpecFromInput(input: any = {}) {
  const args = Array.isArray(input.args) ? input.args.map(String) : [];
  if (!args.length) return null;
  const command = String(input.command || '').trim();
  if (!command) return null;
  if (process.platform === 'win32') {
    const normalized = command.replaceAll('\\', '/').split('/').pop()?.toLowerCase() || '';
    if (/\.(?:cmd|bat|ps1)$/.test(normalized) || ['npm', 'npx', 'pnpm', 'yarn'].includes(normalized)) return null;
  }
  return { command, args };
}

function emitToolDelta(ctx: any = {}, stream, text, extra: any = {}) {
  const chunk = limitText(text, { maxBytes: 4000, maxLines: 120, maxLineLength: 1000 });
  if (!chunk || typeof ctx.onEvent !== 'function') return;
  ctx.onEvent({
    type: 'tool_delta',
    tool: ctx.toolName || 'terminal',
    callId: ctx.toolCallId || '',
    output: {
      stream,
      text: chunk,
      ...extra
    }
  });
}

function runForeground(commandText, cwd, idleTimeoutMs, maxTimeoutMs, limits, ctx: any = {}, processSpec: any = null) {
  return new Promise((resolve, reject) => {
    if (ctx.signal?.aborted) {
      const err: any = new Error(String(ctx.signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      err.code = 'agentic_tool_aborted';
      err.status = 'failed';
      reject(err);
      return;
    }
    const shell = processSpec?.command
      ? { command: String(processSpec.command), args: Array.isArray(processSpec.args) ? processSpec.args.map(String) : [] }
      : shellCommandArgs(commandText);
    if (ctx.signal?.aborted) {
      const err: any = new Error(String(ctx.signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      err.code = 'agentic_tool_aborted';
      err.status = 'failed';
      reject(err);
      return;
    }
    const child = spawnProcessTree(shell.command, shell.args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: withBundledRipgrepOnPath()
    });
    let stdout = '';
    let stderr = '';
    const liveOutputMaxBytes = normalizeLimits(limits).maxBytes;
    let settled = false;
    let stopping = false;
    let idleTimer: any = null;
    let maxTimer: any = null;
    let exitDrainTimer: any = null;
    let exitInfo: any = null;
    let abortCleanup: any = null;
    const cleanup = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (maxTimer) clearTimeout(maxTimer);
      if (exitDrainTimer) clearTimeout(exitDrainTimer);
      abortCleanup?.();
    };
    const stopAndReject = async (err) => {
      if (settled || stopping) return;
      stopping = true;
      cleanup();
      let termination;
      try {
        termination = await terminateProcessTree(child);
      } catch {
        termination = { exited: false, forced: true };
      }
      if (settled) return;
      settled = true;
      err.processTreeExited = termination.exited === true;
      err.forced = termination.forced === true;
      err.stdout = limitText(stdout, limits);
      err.stderr = limitText(stderr, limits);
      reject(err);
    };
    const resolveCompleted = (code, signal, stdioClosed = true) => {
      if (settled || stopping) return;
      settled = true;
      cleanup();
      if (!stdioClosed) {
        child.stdout?.destroy?.();
        child.stderr?.destroy?.();
      }
      const exitCode = code != null ? code : exitInfo?.code ?? null;
      const exitSignal = signal || exitInfo?.signal || '';
      resolve({
        ok: exitCode === 0,
        exitCode,
        signal: exitSignal,
        command: commandText,
        cwd,
        stdout: limitText(stdout, limits),
        stderr: limitText(stderr, limits)
      });
    };
    const timeoutError = (timeoutKind, timeoutMs) => {
      const err: any = new Error('terminal_timeout');
      err.code = 'terminal_timeout';
      err.status = 'failed';
      err.timeoutKind = timeoutKind;
      err.timeoutMs = timeoutMs;
      err.idleTimeoutMs = idleTimeoutMs;
      err.maxTimeoutMs = maxTimeoutMs;
      return err;
    };
    const armIdleTimer = () => {
      if (settled || stopping || exitInfo) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        void stopAndReject(timeoutError('idle', idleTimeoutMs));
      }, idleTimeoutMs);
    };
    child.stdout?.on('data', (chunk) => {
      if (settled || stopping) return;
      const text = decodeProcessOutputChunk(chunk);
      stdout = appendBoundedText(stdout, text, liveOutputMaxBytes);
      emitToolDelta(ctx, 'stdout', text);
      if (text) armIdleTimer();
    });
    child.stderr?.on('data', (chunk) => {
      if (settled || stopping) return;
      const text = decodeProcessOutputChunk(chunk);
      stderr = appendBoundedText(stderr, text, liveOutputMaxBytes);
      emitToolDelta(ctx, 'stderr', text);
      if (text) armIdleTimer();
    });
    child.on('error', (err) => {
      if (settled || stopping) return;
      settled = true;
      cleanup();
      reject(err);
    });
    child.on('exit', (code, signal) => {
      if (settled || stopping) return;
      exitInfo = { code, signal: signal || '' };
      if (idleTimer) clearTimeout(idleTimer);
      if (maxTimer) clearTimeout(maxTimer);
      exitDrainTimer = setTimeout(() => {
        resolveCompleted(code, signal, false);
      }, FOREGROUND_EXIT_DRAIN_GRACE_MS);
    });
    child.on('close', (code, signal) => {
      resolveCompleted(code, signal, true);
    });
    maxTimer = setTimeout(() => {
      void stopAndReject(timeoutError('max', maxTimeoutMs));
    }, maxTimeoutMs);
    armIdleTimer();
    if (ctx.signal) {
      abortCleanup = attachAbortListener(ctx.signal, () => {
        const err: any = new Error(String(ctx.signal.reason || 'agentic_tool_aborted'));
        err.name = 'AbortError';
        err.code = 'agentic_tool_aborted';
        err.status = 'failed';
        void stopAndReject(err);
      });
    }
  });
}

function normalizeWatchPatterns(input: any = {}) {
  const rows = Array.isArray(input.watch_patterns) ? input.watch_patterns
    : Array.isArray(input.watchPatterns) ? input.watchPatterns
      : [];
  return rows.map((item) => String(item || '')).filter(Boolean).slice(0, 20);
}

function createTerminalTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const policy = options.policy && typeof options.policy === 'object' ? options.policy : {};
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
  const terminalConfig = agenticConfig.terminal || {};
  const approvalConfig = agenticConfig.approvals || {};
  const alwaysAllow = approvalConfig.alwaysAllow === true || approvalConfig.always_allow === true;
  const outputLimits = agenticConfig.toolOutput || {};

  function resolveCwd(input: any = {}) {
    if (!workspaceRoot || !workspaceId) throw new Error('workspace_required');
    const workdir = String(input.workdir || input.cwd || '.').trim() || '.';
    return assertPathAllowed(workspaceRoot, workdir, policy, 'execute').absolutePath;
  }

  function assertBackendAvailable() {
    const backend = String(terminalConfig.backend || 'local').trim().toLowerCase();
    if (backend === 'local') return backend;
    throw new Error(`terminal_backend_unavailable:${backend}`);
  }

  function approvalDecision(input, commandText, cwd) {
    const args = Array.isArray(input.args) ? input.args.map(String) : [];
    const dangerous = detectDangerousCommand(commandText, args);
    const allowlisted = isCommandAllowlisted(commandText, [], approvalConfig.commandAllowlist || []);
    if (policy.executeMode === 'deny') throw new Error('terminal_execution_denied');
    if (alwaysAllow) return { required: false, dangerous };
    if (dangerous.dangerous && !allowlisted && String(approvalConfig.mode || 'manual') !== 'off') {
      return {
        required: true,
        dangerous,
        reason: dangerous.description
      };
    }
    if (policy.executeMode !== 'allow') {
      return {
        required: true,
        dangerous,
        reason: 'workspace_execute_policy_requires_approval'
      };
    }
    return { required: false, dangerous };
  }

  return {
    terminal: {
      toolset: 'terminal',
      interactive: true,
      mutates: true,
      spec: toolSpec('terminal', 'Run a foreground or background shell command in the current workspace. Supports approval gating, notify_on_complete, and watch_patterns.', {
        type: 'object',
        properties: {
          command: { type: 'string' },
          args: { type: 'array', items: { type: 'string' }, description: 'Legacy compatibility. Prefer a complete command string.' },
          workdir: { type: 'string' },
          background: { type: 'boolean' },
          timeout: { type: 'integer', minimum: 1, maximum: 1800000 },
          timeoutMs: { type: 'integer', minimum: 100, maximum: 1800000 },
          notify_on_complete: { type: 'boolean' },
          notifyOnComplete: { type: 'boolean' },
          watch_patterns: { type: 'array', items: { type: 'string' } },
          watchPatterns: { type: 'array', items: { type: 'string' } }
        },
        required: ['command'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        const eventCtx = {
          ...ctx,
          onEvent: ctx.onEvent || options.onEvent,
          toolName: ctx.toolName || 'terminal',
          toolCallId: ctx.toolCallId || ''
        };
        assertBackendAvailable();
        const commandText = commandTextFromInput(input);
        const processSpec = structuredProcessSpecFromInput(input);
        const cwd = resolveCwd(input);
        const decision = approvalDecision(input, commandText, cwd);
        if (decision.dangerous?.key === 'git_init') {
          return {
            ok: false,
            blocked: true,
            error: 'git_init_requires_explicit_user_command',
            operation: 'terminal'
          };
        }
        const background = input.background === true;
        const notifyOnComplete = input.notify_on_complete === true || input.notifyOnComplete === true;
        const watchPatterns = normalizeWatchPatterns(input);
        if (decision.required) {
          return approvalRequired(dataRoot, workspaceId, sessionId, 'terminal', {
            command: commandText,
            cwd,
            workdir: input.workdir || input.cwd || '.',
            background,
            notifyOnComplete,
            watchPatterns,
            dangerous: decision.dangerous,
            reason: decision.reason,
            replay: {
              operation: 'terminal',
              input: {
                command: processSpec?.command || commandText,
                ...(processSpec ? { args: processSpec.args } : {}),
                workdir: input.workdir || input.cwd || '.',
                background,
                timeoutMs: input.timeoutMs || (input.timeout ? Number(input.timeout) * 1000 : undefined),
                notifyOnComplete,
                watchPatterns
              }
            }
          }, ctx);
        }
        if (background) {
          const invocation = processSpec || shellCommandArgs(commandText);
          const row = startBackgroundProcess(dataRoot, {
            workspaceId,
            sessionId,
            command: invocation.command,
            args: invocation.args,
            cwd,
            env: withBundledRipgrepOnPath(),
            notifyOnComplete,
            watchPatterns,
            signal: eventCtx.signal,
            onEvent: typeof eventCtx.onEvent === 'function'
              ? (event: any = {}) => eventCtx.onEvent({
                  ...event,
                  tool: event.tool || eventCtx.toolName || 'terminal',
                  callId: event.callId || eventCtx.toolCallId || ''
                })
              : undefined
          });
          return {
            ok: true,
            background: true,
            processId: row.id,
            pid: row.pid,
            notifyOnComplete,
            watchPatterns
          };
        }
        const configuredMaxTimeoutMs = Number(terminalConfig.foregroundMaxTimeoutMs || 1800000);
        const maxTimeoutMs = Math.max(
          100,
          Math.min(1800000, Number.isFinite(configuredMaxTimeoutMs) ? configuredMaxTimeoutMs : 1800000)
        );
        const requestedIdleTimeoutMs = Number(
          input.timeoutMs || (input.timeout ? Number(input.timeout) * 1000 : terminalConfig.defaultTimeoutMs || 300000)
        );
        const idleTimeoutMs = Math.max(
          100,
          Math.min(maxTimeoutMs, Number.isFinite(requestedIdleTimeoutMs) ? requestedIdleTimeoutMs : 300000)
        );
        return await runForeground(commandText, cwd, idleTimeoutMs, maxTimeoutMs, outputLimits, eventCtx, processSpec);
      }
    },
    process: {
      toolset: 'terminal',
      readOnly: false,
      spec: toolSpec('process', 'List, inspect, wait, write stdin, read logs/notifications, or kill background agentic processes.', {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: ['list', 'get', 'logs', 'notifications', 'stdin', 'wait', 'kill', 'close'] },
          processId: { type: 'string' },
          input: { type: 'string' },
          timeoutMs: { type: 'integer', minimum: 100, maximum: 1800000 },
          limit: { type: 'integer', minimum: 1, maximum: 500 }
        },
        required: ['operation'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const operation = String(input.operation || '').trim();
        if (operation === 'list') return { processes: listProcesses(dataRoot, workspaceId) };
        if (operation === 'get') return { process: getProcess(dataRoot, String(input.processId || ''), workspaceId) };
        if (operation === 'logs') return processLogs(dataRoot, String(input.processId || ''), input.limit, workspaceId);
        if (operation === 'notifications') return processNotifications(dataRoot, String(input.processId || ''), input.limit, workspaceId);
        if (operation === 'stdin') return writeProcessStdin(String(input.processId || ''), String(input.input || ''), dataRoot, workspaceId);
        if (operation === 'wait') return await waitProcess(dataRoot, String(input.processId || ''), input.timeoutMs, workspaceId);
        if (operation === 'kill') return killProcess(dataRoot, String(input.processId || ''), workspaceId);
        if (operation === 'close') return closeProcess(dataRoot, String(input.processId || ''), workspaceId);
        throw new Error('invalid_process_operation');
      }
    }
  };
}

module.exports = {
  createTerminalTools
};
