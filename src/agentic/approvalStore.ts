const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticHome } = require('./privateHome');
const { getAgenticWorkspace } = require('./workspaceRegistry');
const { assertPathAllowed } = require('./toolGuards');
const { appendAgenticToolEvent, openAgenticSessionDb } = require('./sessionDb');
const {
  startBackgroundProcess,
  spawnProcessTree,
  terminateProcessTree
} = require('./tools/processRegistry');
const { applyPatches, parseV4aPatch } = require('./patchApply');
const { appendBoundedText } = require('./toolOutput');
const { withBundledRipgrepOnPath } = require('./ripgrepRuntime');
const { executeGitAction } = require('./gitService');
const {
  commandTextFromInput,
  shellCommandArgs,
  shellCommandEnv,
  structuredProcessSpecFromInput
} = require('./shellInvocation');

const approvalDecisionChains = new Map();
const activeApprovalExecutions = new Set();
const DEFAULT_APPROVAL_EXECUTION_LEASE_MS = 6 * 60 * 1000;
const MAX_APPROVAL_EXECUTION_LEASE_MS = 35 * 60 * 1000;
const DEFAULT_PENDING_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

function approvalsPath(dataRoot) {
  return path.join(ensureAgenticHome(dataRoot).root, 'approvals.json');
}

function readState(dataRoot) {
  const filePath = approvalsPath(dataRoot);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const state = {
      approvals: Array.isArray(parsed.approvals) ? parsed.approvals : []
    };
    const now = Date.now();
    const reconciledAt = new Date(now).toISOString();
    let changed = false;
    const reconciledRows = [];
    state.approvals = state.approvals.map((row) => {
      const status = String(row?.status || '');
      if (status === 'pending') {
        const createdAt = Date.parse(row?.createdAt || '');
        if (!Number.isFinite(createdAt) || createdAt + DEFAULT_PENDING_APPROVAL_TTL_MS <= now) {
          changed = true;
          const expired = {
            ...row,
            status: 'expired',
            decision: { ...(row.decision || {}), expiredAt: reconciledAt },
            decidedAt: reconciledAt
          };
          reconciledRows.push(expired);
          return expired;
        }
      }
      if (!['executing', 'rejecting'].includes(status) || activeApprovalExecutions.has(row?.id)) return row;
      const startedAt = Date.parse(row?.executionLease?.startedAt || row?.decision?.startedAt || row?.createdAt || '');
      const explicitExpiry = Date.parse(row?.executionLease?.expiresAt || row?.decision?.leaseExpiresAt || '');
      const expiresAt = Number.isFinite(explicitExpiry)
        ? explicitExpiry
        : (Number.isFinite(startedAt) ? startedAt : now) + DEFAULT_APPROVAL_EXECUTION_LEASE_MS;
      if (expiresAt > now) return row;
      changed = true;
      if (status === 'rejecting') {
        const reconciled = {
          ...row,
          status: 'rejected',
          executionLease: null,
          decision: { ...(row.decision || {}), reconciledAt, interrupted: true },
          decidedAt: row.decidedAt || reconciledAt
        };
        reconciledRows.push(reconciled);
        return reconciled;
      }
      const replayResult = { ok: false, error: 'approval_execution_interrupted' };
      const reconciled = {
        ...row,
        status: 'failed',
        executionLease: null,
        decision: {
          ...(row.decision || {}),
          execution: replayResult,
          reconciledAt,
          interrupted: true
        },
        replayResult,
        decidedAt: row.decidedAt || reconciledAt
      };
      reconciledRows.push(reconciled);
      return reconciled;
    });
    if (changed) {
      try {
        writeState(dataRoot, state);
      } catch {
        // Return the reconciled view even if the compatibility JSON cannot be rewritten yet.
      }
      for (const row of reconciledRows) persistApprovalDb(dataRoot, row);
    }
    return state;
  } catch {
    return { approvals: [] };
  }
}

function writeState(dataRoot, state) {
  const filePath = approvalsPath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({ approvals: Array.isArray(state.approvals) ? state.approvals : [] }, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function hashFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return '';
  }
}

function replayExpectedExists(replay, request) {
  const value = replay.expectedExists ?? replay.expected_exists ?? request.expectedExists ?? request.expected_exists;
  return typeof value === 'boolean' ? value : null;
}

function assertReplayTargetUnchanged(targetPath, expectedHash, expectedExists = null) {
  const exists = fs.existsSync(targetPath);
  if (typeof expectedExists === 'boolean' && exists !== expectedExists) {
    throw new Error('approval_target_changed');
  }
  if (expectedHash && expectedHash !== hashFile(targetPath)) {
    throw new Error('approval_target_changed');
  }
}

function replayPathKey(value) {
  const normalized = String(value || '').replaceAll('\\', '/').replace(/^\.\//, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function compactText(value, maxChars = 1200) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3))}...`;
}

function normalizeReplay(row) {
  const request = row?.request && typeof row.request === 'object' ? row.request : {};
  const replay = request.replay && typeof request.replay === 'object' ? request.replay : {};
  return {
    operation: String(replay.operation || row?.operation || '').trim(),
    input: replay.input && typeof replay.input === 'object' ? replay.input : {},
    expectedHash: String(replay.expectedHash || request.expectedHash || '').trim(),
    expectedExists: replayExpectedExists(replay, request),
    atomicWrite: replay.atomicWrite === true
  };
}

function normalizeApprovalMetadata(input: any = {}) {
  const request = input.request && typeof input.request === 'object' ? input.request : {};
  const replay = request.replay && typeof request.replay === 'object' ? request.replay : {};
  const replayInput = replay.input && typeof replay.input === 'object' ? replay.input : {};
  const args = input.arguments && typeof input.arguments === 'object' ? input.arguments
    : request.arguments && typeof request.arguments === 'object' ? request.arguments
      : replayInput;
  return {
    runId: String(input.runId || input.run_id || request.runId || request.run_id || '').trim(),
    toolCallId: String(input.toolCallId || input.tool_call_id || request.toolCallId || request.tool_call_id || '').trim(),
    toolName: String(input.toolName || input.tool_name || request.toolName || request.tool_name || input.operation || '').trim(),
    arguments: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
    cwd: String(input.cwd || request.cwd || replayInput.cwd || replayInput.workdir || '').trim()
  };
}

function applyPatchInput(original, input: any = {}) {
  return applyPatches(original, input);
}

function runForeground(command, args, cwd, timeoutMs, options: any = {}) {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      const err: any = new Error(String(options.signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      err.code = 'agentic_tool_aborted';
      reject(err);
      return;
    }
    const child = spawnProcessTree(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: shellCommandEnv(command, withBundledRipgrepOnPath()),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let stopping = false;
    let timer: any = null;
    let abortHandler: any = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (abortHandler) options.signal?.removeEventListener?.('abort', abortHandler);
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
      err.stdout = stdout.slice(-60000);
      err.stderr = stderr.slice(-60000);
      reject(err);
    };
    timer = setTimeout(() => {
      const err: any = new Error('terminal_timeout');
      err.code = 'terminal_timeout';
      err.status = 'failed';
      err.timeoutMs = timeoutMs;
      void stopAndReject(err);
    }, timeoutMs);
    if (options.signal) {
      abortHandler = () => {
        const err: any = new Error(String(options.signal.reason || 'agentic_tool_aborted'));
        err.name = 'AbortError';
        err.code = 'agentic_tool_aborted';
        err.status = 'failed';
        void stopAndReject(err);
      };
      options.signal.addEventListener?.('abort', abortHandler, { once: true });
    }
    child.stdout?.on('data', (chunk) => {
      stdout = appendBoundedText(stdout, String(chunk || ''), 60000);
    });
    child.stderr?.on('data', (chunk) => {
      stderr = appendBoundedText(stderr, String(chunk || ''), 60000);
    });
    child.on('error', (err) => {
      if (settled || stopping) return;
      settled = true;
      cleanup();
      reject(err);
    });
    child.on('close', (code, signal) => {
      if (settled || stopping) return;
      settled = true;
      cleanup();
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

function approvalExecutionLeaseMs(row) {
  const replay = normalizeReplay(row);
  const input = replay.input || {};
  const requested = Number(input.timeoutMs || (input.timeout ? Number(input.timeout) * 1000 : 0));
  const base = Number.isFinite(requested) && requested > 0
    ? requested + 60000
    : DEFAULT_APPROVAL_EXECUTION_LEASE_MS;
  return Math.max(60000, Math.min(MAX_APPROVAL_EXECUTION_LEASE_MS, base));
}

function replayV4aPatch(workspaceRoot, allowPolicy, input: any = {}) {
  const v4aPatch = String(input.v4aPatch || input.v4a_patch || '').trim();
  if (!v4aPatch) throw new Error('v4a_patch_required');
  const expectedFiles = Array.isArray(input.files) ? input.files : [];
  if (!expectedFiles.length) throw new Error('approval_replay_missing_file_state');
  const expectedByPath: Map<string, any> = new Map(expectedFiles.map((row) => [replayPathKey(row?.path), row]));
  const plannedByPath: Map<string, any> = new Map();
  for (const item of parseV4aPatch(v4aPatch)) {
    const key = replayPathKey(item.path);
    let planned = plannedByPath.get(key);
    if (!planned) {
      const expected = expectedByPath.get(key);
      if (!expected) throw new Error(`approval_replay_missing_file_state:${item.path}`);
      const target = assertPathAllowed(workspaceRoot, item.path, allowPolicy, 'write');
      assertReplayTargetUnchanged(
        target.absolutePath,
        String(expected.expectedHash || expected.expected_hash || '').trim(),
        expected.expectedExists ?? expected.expected_exists ?? true
      );
      if (!fs.statSync(target.absolutePath).isFile()) throw new Error(`approval_target_not_file:${target.relativePath}`);
      const original = fs.readFileSync(target.absolutePath, 'utf8');
      planned = { target, original, next: original, replacements: 0, strategies: [] };
      plannedByPath.set(key, planned);
    }
    const patched = applyPatches(planned.next, item);
    planned.next = patched.next;
    planned.replacements += patched.replacements;
    planned.strategies.push(...patched.strategies);
  }
  const planned = [...plannedByPath.values()];
  const written = [];
  try {
    for (const item of planned) {
      fs.writeFileSync(item.target.absolutePath, item.next, 'utf8');
      written.push(item);
    }
  } catch (err) {
    for (const item of written.reverse()) {
      try {
        fs.writeFileSync(item.target.absolutePath, item.original, 'utf8');
      } catch {
        // Preserve the original write error; rollback is best-effort.
      }
    }
    throw err;
  }
  const files = planned.map((item) => ({
    path: item.target.relativePath,
    replacements: item.replacements,
    strategies: item.strategies,
    verified: fs.readFileSync(item.target.absolutePath, 'utf8') === item.next
  }));
  return {
    ok: true,
    operation: 'patch',
    format: 'v4a',
    files,
    replacements: files.reduce((sum, row) => sum + Number(row.replacements || 0), 0),
    verified: files.every((row) => row.verified === true)
  };
}

async function executeApprovalReplay(dataRoot, row, options: any = {}) {
  const workspace = getAgenticWorkspace(dataRoot, row.workspaceId);
  const replay = normalizeReplay(row);
  const tracker = require('./runtime/executionEvidence').createExecutionEvidenceTracker({
    ...workspace, workspaceRoot: workspace?.root, policy: workspace?.policy
  });
  const call = { id: row.toolCallId, name: replay.operation, arguments: replay.input };
  const before = tracker.before(call);
  const result = await executeApprovalReplayOperation(dataRoot, row, options);
  return { ...result, executionEvidence: { ...tracker.after(call, result, before), fileDigests: tracker.snapshot() } };
}

async function executeApprovalReplayOperation(dataRoot, row, options: any = {}) {
  const replay = normalizeReplay(row);
  if (!replay.operation) return { ok: false, reason: 'approval_replay_missing' };
  const workspace = getAgenticWorkspace(dataRoot, row.workspaceId);
  if (!workspace) throw new Error('workspace_unknown');
  const workspaceRoot = workspace.root;
  const basePolicy = workspace.policy && typeof workspace.policy === 'object' ? workspace.policy : {};
  const allowPolicy = {
    ...basePolicy,
    writeMode: 'allow',
    executeMode: 'allow'
  };
  const input = replay.input || {};
  const workspaceBackend = workspace.kind === 'ssh' && typeof options.resolveWorkspaceBackend === 'function'
    ? await options.resolveWorkspaceBackend(workspace, options.signal)
    : null;

  if (workspace.kind === 'ssh' && !workspaceBackend) throw new Error('ssh_workspace_backend_unavailable');

  if (replay.operation === 'mcp_tool') {
    const serverId = String(input.serverId || input.server_id || '').trim();
    const toolName = String(input.toolName || input.tool_name || '').trim();
    if (!serverId) throw new Error('mcp_server_id_required');
    if (!toolName) throw new Error('mcp_tool_name_required');
    const args = input.arguments && typeof input.arguments === 'object' && !Array.isArray(input.arguments)
      ? input.arguments
      : input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};
    const createMcpClient = options.createMcpClient;
    if (typeof createMcpClient !== 'function') throw new Error('mcp_process_client_unavailable');
    const manager = createMcpClient({ signal: options.signal, purpose: 'approval_replay' });
    try {
      const result = await manager.callTool(serverId, toolName, args);
      return {
        operation: replay.operation,
        sanitizedToolName: String(input.sanitizedToolName || input.sanitized_tool_name || '').trim(),
        ...result
      };
    } finally {
      await manager.close();
    }
  }

  if (replay.operation === 'write_file') {
    if (replay.atomicWrite === true) {
      const backend = workspaceBackend || require('./localWorkspaceBackend').createLocalWorkspaceBackend({
        workspaceId: row.workspaceId, workspaceRoot, policy: allowPolicy
      });
      await backend.ensureReady(options.signal);
      const written = await backend.writeFileAtomic(input.path, Buffer.from(String(input.content || ''), 'utf8'), {
        expectedHash: replay.expectedHash, expectedExists: replay.expectedExists, signal: options.signal
      });
      return { ok: true, operation: replay.operation, path: written.path, bytes: written.size, sha256: written.sha256, committed: true };
    }
    if (workspaceBackend) {
      const { createBackendFileTools } = require('./tools/backendFileTools');
      return await createBackendFileTools({
        dataRoot,
        workspaceId: row.workspaceId,
        workspaceBackend,
        sessionId: row.sessionId,
        policy: allowPolicy
      }).write_file.execute(input, { signal: options.signal });
    }
    const target = assertPathAllowed(workspaceRoot, input.path, allowPolicy, 'write');
    assertReplayTargetUnchanged(target.absolutePath, replay.expectedHash, replay.expectedExists);
    const content = String(input.content || '');
    fs.mkdirSync(path.dirname(target.absolutePath), { recursive: true });
    fs.writeFileSync(target.absolutePath, content, 'utf8');
    return {
      ok: true,
      operation: replay.operation,
      path: target.relativePath,
      bytes: Buffer.byteLength(content, 'utf8')
    };
  }

  if (replay.operation === 'patch') {
    if (workspaceBackend) {
      const { createBackendFileTools } = require('./tools/backendFileTools');
      return await createBackendFileTools({
        dataRoot,
        workspaceId: row.workspaceId,
        workspaceBackend,
        sessionId: row.sessionId,
        policy: allowPolicy
      }).patch.execute(input, { signal: options.signal });
    }
    if (String(input.v4aPatch || input.v4a_patch || '').trim()) {
      return replayV4aPatch(workspaceRoot, allowPolicy, input);
    }
    const target = assertPathAllowed(workspaceRoot, input.path, allowPolicy, 'write');
    assertReplayTargetUnchanged(target.absolutePath, replay.expectedHash, replay.expectedExists);
    const original = fs.readFileSync(target.absolutePath, 'utf8');
    const patched = applyPatchInput(original, input);
    fs.writeFileSync(target.absolutePath, patched.next, 'utf8');
    return {
      ok: true,
      operation: replay.operation,
      path: target.relativePath,
      replacements: patched.replacements
    };
  }

  if (replay.operation === 'terminal') {
    const command = String(input.command || '').trim();
    if (!command) throw new Error('command_required');
    const inputArgs = Array.isArray(input.args) ? input.args.map(String) : [];
    if (/\bgit(?:\.exe)?\s+init\b/i.test([command, ...inputArgs].join(' '))) throw new Error('git_init_requires_explicit_user_command');
    const commandText = commandTextFromInput(input);
    if (workspaceBackend) {
      if (input.background === true) throw new Error('ssh_background_process_unsupported');
      return {
        operation: replay.operation,
        ...await workspaceBackend.exec({
          command: commandText,
          cwd: input.workdir || input.cwd || '.',
          timeoutMs: input.timeoutMs || 300000,
          maxOutputBytes: 1024 * 1024
        }, options.signal)
      };
    }
    const shell = structuredProcessSpecFromInput(input) || shellCommandArgs(commandText);
    const cwd = assertPathAllowed(workspaceRoot, input.workdir || input.cwd || '.', allowPolicy, 'execute').absolutePath;
    if (input.background === true) {
      const process = await startBackgroundProcess(dataRoot, {
        workspaceId: row.workspaceId,
        sessionId: row.sessionId,
        command: shell.command,
        args: shell.args,
        cwd,
        env: shellCommandEnv(shell.command, withBundledRipgrepOnPath()),
        signal: options.signal,
        notifyOnComplete: input.notifyOnComplete === true || input.notify_on_complete === true,
        watchPatterns: Array.isArray(input.watchPatterns || input.watch_patterns)
          ? (input.watchPatterns || input.watch_patterns).map(String)
          : []
      });
      return {
        ok: true,
        operation: replay.operation,
        background: true,
        processId: process.id,
        pid: process.pid
      };
    }
    const timeoutMs = Math.max(100, Math.min(1800000, Number(input.timeoutMs || 300000)));
    const result: any = await runForeground(shell.command, shell.args, cwd, timeoutMs, { signal: options.signal });
    return {
      operation: replay.operation,
      ...result
    };
  }

  if (replay.operation === 'git_action') {
    if (workspaceBackend) {
      const { runSshGitAction } = require('./ssh/sshGitService');
      return {
        operation: replay.operation,
        ...await runSshGitAction({ dataRoot, workspace, backend: workspaceBackend, options: input, signal: options.signal })
      };
    }
    return {
      operation: replay.operation,
      ...await executeGitAction(workspaceRoot, input, {
        dataRoot,
        workspaceId: row.workspaceId,
        approved: true
      })
    };
  }

  return { ok: false, reason: `approval_replay_unsupported:${replay.operation}` };
}

function persistApprovalDb(dataRoot, row) {
  try {
    const db = openAgenticSessionDb(dataRoot);
    try {
      db.prepare(`
        INSERT INTO approvals (
          id, session_id, run_id, workspace_id, operation, tool_call_id, tool_name,
          arguments_json, cwd, status, request_json, decision_json, replay_result_json,
          created_at, decided_at
        )
        VALUES (
          @id, @sessionId, @runId, @workspaceId, @operation, @toolCallId, @toolName,
          @argumentsJson, @cwd, @status, @requestJson, @decisionJson, @replayResultJson,
          @createdAt, @decidedAt
        )
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          decision_json = excluded.decision_json,
          replay_result_json = excluded.replay_result_json,
          decided_at = excluded.decided_at
      `).run({
        id: row.id,
        sessionId: row.sessionId,
        runId: row.runId || '',
        workspaceId: row.workspaceId,
        operation: row.operation,
        toolCallId: row.toolCallId || '',
        toolName: row.toolName || row.operation || '',
        argumentsJson: JSON.stringify(row.arguments || {}),
        cwd: row.cwd || '',
        status: row.status,
        requestJson: JSON.stringify(row.request || {}),
        decisionJson: JSON.stringify(row.decision || null),
        replayResultJson: JSON.stringify(row.replayResult || null),
        createdAt: row.createdAt,
        decidedAt: row.decidedAt || ''
      });
    } finally {
      db.close();
    }
  } catch {
    // JSON approval state remains the compatibility source if SQLite is unavailable.
  }
}

function requestApproval(dataRoot, input: any = {}) {
  const state = readState(dataRoot);
  const now = new Date().toISOString();
  const meta = normalizeApprovalMetadata(input);
  const row = {
    id: String(input.id || `approval_${crypto.randomUUID()}`),
    workspaceId: String(input.workspaceId || input.workspace_id || ''),
    sessionId: String(input.sessionId || input.session_id || ''),
    runId: meta.runId,
    operation: String(input.operation || ''),
    toolCallId: meta.toolCallId,
    toolName: meta.toolName || String(input.operation || ''),
    arguments: meta.arguments,
    cwd: meta.cwd,
    status: 'pending',
    request: input.request && typeof input.request === 'object' ? input.request : {},
    decision: null,
    replayResult: null,
    createdAt: now,
    decidedAt: ''
  };
  state.approvals.push(row);
  writeState(dataRoot, state);
  persistApprovalDb(dataRoot, row);
  return row;
}

function withApprovalStateLock(dataRoot, fn) {
  const key = approvalsPath(dataRoot);
  const previous = approvalDecisionChains.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  const stored = next.catch(() => {}).finally(() => {
    if (approvalDecisionChains.get(key) === stored) approvalDecisionChains.delete(key);
  });
  approvalDecisionChains.set(key, stored);
  return next;
}

async function decideApproval(dataRoot, approvalId, decision: any = {}) {
  const id = String(approvalId || '').trim();
  const decisionSignal = decision?.signal || null;
  const persistedDecision = { ...(decision && typeof decision === 'object' ? decision : {}) };
  delete persistedDecision.signal;
  delete persistedDecision.createMcpClient;
  delete persistedDecision.resolveWorkspaceBackend;
  const pending: any = await withApprovalStateLock(dataRoot, () => {
    const state = readState(dataRoot);
    const row = state.approvals.find((item) => item.id === id);
    if (!row) throw new Error('approval_not_found');
    if (row.status !== 'pending') throw new Error('approval_already_decided');
    const startedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + approvalExecutionLeaseMs(row)).toISOString();
    const executing = {
      ...row,
      status: persistedDecision.approved === true ? 'executing' : 'rejecting',
      executionLease: {
        owner: `pid-${process.pid}-${crypto.randomUUID()}`,
        startedAt,
        expiresAt
      },
      decision: { ...persistedDecision, startedAt, leaseExpiresAt: expiresAt }
    };
    state.approvals = state.approvals.map((item) => item.id === id ? executing : item);
    writeState(dataRoot, state);
    persistApprovalDb(dataRoot, executing);
    return executing;
  });
  let execution = null;
  let executionError = '';
  if (persistedDecision.approved === true) {
    activeApprovalExecutions.add(id);
    try {
      execution = await executeApprovalReplay(dataRoot, pending, {
        signal: decisionSignal,
        createMcpClient: decision?.createMcpClient,
        resolveWorkspaceBackend: decision?.resolveWorkspaceBackend
      });
    } catch (err) {
      executionError = err?.message || String(err || 'approval_execution_failed');
    } finally {
      activeApprovalExecutions.delete(id);
    }
  }
  const found: any = await withApprovalStateLock(dataRoot, () => {
    const state = readState(dataRoot);
    let updated = null;
    state.approvals = state.approvals.map((row) => {
      if (row.id !== id) return row;
      const replayResult = execution || (executionError ? { ok: false, error: executionError } : null);
      const enrichedDecision = {
        ...persistedDecision,
        ...(execution ? { execution } : {}),
        ...(executionError ? { execution: { ok: false, error: executionError } } : {})
      };
      updated = {
        ...row,
        status: persistedDecision.approved === true ? 'approved' : 'rejected',
        executionLease: null,
        decision: enrichedDecision,
        replayResult,
        decidedAt: new Date().toISOString()
      };
      return updated;
    });
    if (!updated) throw new Error('approval_not_found');
    writeState(dataRoot, state);
    persistApprovalDb(dataRoot, updated);
    return updated;
  });
  if (found.sessionId && found.operation) {
    try {
      appendAgenticToolEvent(dataRoot, {
        sessionId: found.sessionId,
        type: persistedDecision.approved === true ? 'approval_approved' : 'approval_rejected',
        tool: found.operation,
        callId: found.request?.toolCallId || '',
        input: found.request,
        output: found.decision?.execution || found.decision,
        error: executionError
      });
    } catch {
      // Approval state should still be returned if event persistence is unavailable.
    }
  }
  return found;
}

function listPendingApprovals(dataRoot, workspaceId = '') {
  const id = String(workspaceId || '').trim();
  return readState(dataRoot).approvals.filter((row) => {
    return row.status === 'pending' && (!id || row.workspaceId === id);
  });
}

function listApprovedApprovals(dataRoot, workspaceId = '') {
  const id = String(workspaceId || '').trim();
  return readState(dataRoot).approvals.filter((row) => (
    row.status === 'approved' && (!id || row.workspaceId === id)
  ));
}

function getApproval(dataRoot, approvalId) {
  const id = String(approvalId || '').trim();
  return readState(dataRoot).approvals.find((row) => row.id === id) || null;
}

module.exports = {
  approvalsPath,
  requestApproval,
  decideApproval,
  listPendingApprovals,
  listApprovedApprovals,
  getApproval
};
