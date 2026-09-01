const { requestApproval } = require('../approvalStore');
const { detectDangerousCommand, isCommandAllowlisted } = require('../dangerousCommand');
const { limitText } = require('../toolOutput');
const { commandTextFromInput } = require('../shellInvocation');

function toolSpec(name, description, parameters) {
  return { type: 'function', function: { name, description, parameters } };
}

function approvalRequired(dataRoot, workspaceId, sessionId, request, ctx: any = {}) {
  const approval = requestApproval(dataRoot, {
    workspaceId,
    sessionId: ctx.sessionId || sessionId,
    runId: ctx.runId || '',
    toolCallId: ctx.toolCallId || '',
    toolName: ctx.toolName || 'terminal',
    arguments: ctx.toolArguments || request?.replay?.input || {},
    cwd: request.cwd || '',
    operation: 'terminal',
    request
  });
  return { ok: false, approval_required: true, approvalId: approval.id, operation: 'terminal' };
}

function createBackendTerminalTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const backend = options.workspaceBackend;
  const workspaceId = String(options.workspaceId || backend?.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const policy = options.policy && typeof options.policy === 'object' ? options.policy : backend?.policy || {};
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
  const approvalConfig = agenticConfig.approvals || {};
  const alwaysAllow = approvalConfig.alwaysAllow === true || approvalConfig.always_allow === true;
  const outputLimits = agenticConfig.toolOutput || {};

  return {
    terminal: {
      toolset: 'terminal',
      interactive: true,
      mutates: true,
      spec: toolSpec('terminal', 'Run a foreground /bin/sh command on the active Linux SSH workspace. Background process reattach is not supported in SSH v1.', {
        type: 'object',
        properties: {
          command: { type: 'string' },
          workdir: { type: 'string' },
          background: { type: 'boolean' },
          timeout: { type: 'integer', minimum: 1, maximum: 1800000 },
          timeoutMs: { type: 'integer', minimum: 100, maximum: 1800000 }
        },
        required: ['command'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        if (input.background === true) {
          return { ok: false, error: 'ssh_background_process_unsupported', background: false };
        }
        await backend.ensureReady(ctx.signal);
        const commandText = commandTextFromInput(input);
        const args = Array.isArray(input.args) ? input.args.map(String) : [];
        const command = String(input.command || '').trim() || commandText;
        const dangerous = detectDangerousCommand(command, args);
        const allowlisted = isCommandAllowlisted(command, args, approvalConfig.commandAllowlist || []);
        if (dangerous.key === 'git_init') {
          return { ok: false, blocked: true, error: 'git_init_requires_explicit_user_command', operation: 'terminal' };
        }
        if (policy.executeMode === 'deny') throw new Error('terminal_execution_denied');
        const requiresApproval = !alwaysAllow && (
          policy.executeMode !== 'allow'
          || (dangerous.dangerous && !allowlisted && String(approvalConfig.mode || 'manual') !== 'off')
        );
        const workdir = String(input.workdir || input.cwd || '.').trim() || '.';
        if (requiresApproval) {
          return approvalRequired(dataRoot, workspaceId, sessionId, {
            command: commandText,
            cwd: workdir,
            workdir,
            background: false,
            dangerous,
            reason: dangerous.dangerous ? dangerous.description : 'workspace_execute_policy_requires_approval',
            replay: {
              operation: 'terminal',
              input: {
                command: commandText,
                workdir,
                background: false,
                timeoutMs: input.timeoutMs || (input.timeout ? Number(input.timeout) * 1000 : undefined)
              }
            }
          }, ctx);
        }
        const timeoutMs = Math.max(100, Math.min(1800000, Number(input.timeoutMs || (input.timeout ? Number(input.timeout) * 1000 : 300000))));
        const onChunk = (stream) => (chunk) => {
          if (typeof (ctx.onEvent || options.onEvent) !== 'function') return;
          (ctx.onEvent || options.onEvent)({
            type: 'tool_delta',
            tool: ctx.toolName || 'terminal',
            callId: ctx.toolCallId || '',
            output: { stream, text: limitText(Buffer.from(chunk).toString('utf8'), { maxBytes: 4000, maxLines: 120, maxLineLength: 1000 }) }
          });
        };
        return await backend.exec({
          command: commandText,
          cwd: workdir,
          timeoutMs,
          maxOutputBytes: Number(outputLimits.maxBytes || outputLimits.max_bytes || 1024 * 1024),
          onStdout: onChunk('stdout'),
          onStderr: onChunk('stderr')
        }, ctx.signal);
      }
    }
  };
}

module.exports = {
  createBackendTerminalTools
};
