const { spawn } = require('node:child_process');
const { requestApproval } = require('../approvalStore');
const { assertPathAllowed } = require('../toolGuards');
const {
  startBackgroundProcess,
  listProcesses,
  getProcess,
  processLogs,
  writeProcessStdin,
  waitProcess,
  killProcess
} = require('./processRegistry');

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

function approvalRequired(dataRoot, workspaceId, sessionId, operation, request) {
  const approval = requestApproval(dataRoot, {
    workspaceId,
    sessionId,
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

function isDangerousCommand(command, args) {
  const text = [command, ...(Array.isArray(args) ? args : [])].map((item) => String(item || '')).join(' ').toLowerCase();
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return false;
  return [
    /\brm\s+(-[a-z]*r|-[a-z]*f|-[a-z]*rf|-[a-z]*fr)\b/,
    /\bdel\s+\/[sq]\b/,
    /\brmdir\s+\/s\b/,
    /\bformat\b/,
    /\bshutdown\b/,
    /\breboot\b/,
    /\bmkfs\b/,
    /\bdiskpart\b/,
    /:\s*>/,
    />\s*\/dev\/sd/
  ].some((pattern) => pattern.test(normalized));
}

function runForeground(command, args, cwd, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell: false, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error('terminal_timeout'));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk || '');
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk || '');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        exitCode: code,
        signal: signal || '',
        stdout: stdout.slice(-60000),
        stderr: stderr.slice(-60000)
      });
    });
  });
}

function createTerminalTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceRoot = String(options.workspaceRoot || '').trim();
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const policy = options.policy && typeof options.policy === 'object' ? options.policy : {};

  function resolveCwd(input: any = {}) {
    if (!workspaceRoot || !workspaceId) throw new Error('workspace_required');
    const workdir = String(input.workdir || input.cwd || '.').trim() || '.';
    return assertPathAllowed(workspaceRoot, workdir, policy, 'execute').absolutePath;
  }

  return {
    terminal: {
      toolset: 'terminal',
      interactive: true,
      mutates: true,
      spec: toolSpec('terminal', 'Run a foreground or background command in the current workspace. Requires approval unless policy executeMode is allow.', {
        type: 'object',
        properties: {
          command: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
          workdir: { type: 'string' },
          background: { type: 'boolean' },
          timeoutMs: { type: 'integer', minimum: 100, maximum: 120000 }
        },
        required: ['command'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const command = String(input.command || '').trim();
        if (!command) throw new Error('command_required');
        const args = Array.isArray(input.args) ? input.args.map(String) : [];
        const cwd = resolveCwd(input);
        const dangerous = isDangerousCommand(command, args);
        if (dangerous && policy.executeMode === 'allow') {
          throw new Error('dangerous_command_blocked');
        }
        if (policy.executeMode !== 'allow') {
          return approvalRequired(dataRoot, workspaceId, sessionId, 'terminal', {
            command,
            args,
            cwd,
            workdir: input.workdir || input.cwd || '.',
            background: input.background === true,
            dangerous,
            replay: {
              operation: 'terminal',
              input: {
                command,
                args,
                workdir: input.workdir || input.cwd || '.',
                background: input.background === true,
                timeoutMs: input.timeoutMs
              }
            }
          });
        }
        if (input.background === true) {
          const row = startBackgroundProcess(dataRoot, {
            workspaceId,
            sessionId,
            command,
            args,
            cwd
          });
          return { ok: true, background: true, processId: row.id, pid: row.pid };
        }
        const timeoutMs = Math.max(100, Math.min(120000, Number(input.timeoutMs || 15000)));
        return await runForeground(command, args, cwd, timeoutMs);
      }
    },
    process: {
      toolset: 'terminal',
      readOnly: false,
      spec: toolSpec('process', 'List, inspect, wait, write stdin, read logs, or kill background agentic processes.', {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: ['list', 'get', 'logs', 'stdin', 'wait', 'kill'] },
          processId: { type: 'string' },
          input: { type: 'string' },
          timeoutMs: { type: 'integer', minimum: 100, maximum: 300000 },
          limit: { type: 'integer', minimum: 1, maximum: 500 }
        },
        required: ['operation'],
        additionalProperties: false
      }),
      async execute(input: any = {}) {
        const operation = String(input.operation || '').trim();
        if (operation === 'list') return { processes: listProcesses(dataRoot, workspaceId) };
        if (operation === 'get') return { process: getProcess(dataRoot, String(input.processId || '')) };
        if (operation === 'logs') return processLogs(dataRoot, String(input.processId || ''), input.limit);
        if (operation === 'stdin') return writeProcessStdin(String(input.processId || ''), String(input.input || ''));
        if (operation === 'wait') return await waitProcess(dataRoot, String(input.processId || ''), input.timeoutMs);
        if (operation === 'kill') return killProcess(dataRoot, String(input.processId || ''));
        throw new Error('invalid_process_operation');
      }
    }
  };
}

module.exports = {
  createTerminalTools
};
