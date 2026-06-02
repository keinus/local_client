const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ensureAgenticHome } = require('./privateHome');
const { getAgenticWorkspace } = require('./workspaceRegistry');
const { assertPathAllowed } = require('./toolGuards');
const { appendAgenticToolEvent, openAgenticSessionDb } = require('./sessionDb');
const { startBackgroundProcess } = require('./tools/processRegistry');
const { applyPatches } = require('./patchApply');

function approvalsPath(dataRoot) {
  return path.join(ensureAgenticHome(dataRoot).root, 'approvals.json');
}

function readState(dataRoot) {
  const filePath = approvalsPath(dataRoot);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      approvals: Array.isArray(parsed.approvals) ? parsed.approvals : []
    };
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
    expectedHash: String(replay.expectedHash || request.expectedHash || '').trim()
  };
}

function applyPatchInput(original, input: any = {}) {
  return applyPatches(original, input);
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
    child.on('close', (code, signal) => {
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

function shellCommandArgs(command) {
  const text = String(command || '');
  if (process.platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', text]
    };
  }
  return {
    command: '/bin/sh',
    args: ['-lc', text]
  };
}

async function executeApprovalReplay(dataRoot, row) {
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

  if (replay.operation === 'write_file') {
    const target = assertPathAllowed(workspaceRoot, input.path, allowPolicy, 'write');
    if (replay.expectedHash && replay.expectedHash !== hashFile(target.absolutePath)) {
      throw new Error('approval_target_changed');
    }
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
    const target = assertPathAllowed(workspaceRoot, input.path, allowPolicy, 'write');
    if (replay.expectedHash && replay.expectedHash !== hashFile(target.absolutePath)) {
      throw new Error('approval_target_changed');
    }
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
    const shell = Array.isArray(input.args) && input.args.length
      ? { command, args: input.args.map(String) }
      : shellCommandArgs(command);
    const cwd = assertPathAllowed(workspaceRoot, input.workdir || input.cwd || '.', allowPolicy, 'execute').absolutePath;
    if (input.background === true) {
      const process = startBackgroundProcess(dataRoot, {
        workspaceId: row.workspaceId,
        sessionId: row.sessionId,
        command: shell.command,
        args: shell.args,
        cwd,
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
    const timeoutMs = Math.max(100, Math.min(120000, Number(input.timeoutMs || 15000)));
    const result: any = await runForeground(shell.command, shell.args, cwd, timeoutMs);
    return {
      operation: replay.operation,
      ...result
    };
  }

  return { ok: false, reason: `approval_replay_unsupported:${replay.operation}` };
}

function persistApprovalDb(dataRoot, row) {
  try {
    const db = openAgenticSessionDb(dataRoot);
    try {
      db.prepare(`
        INSERT INTO approvals (id, session_id, workspace_id, operation, status, request_json, decision_json, created_at, decided_at)
        VALUES (@id, @sessionId, @workspaceId, @operation, @status, @requestJson, @decisionJson, @createdAt, @decidedAt)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          decision_json = excluded.decision_json,
          decided_at = excluded.decided_at
      `).run({
        id: row.id,
        sessionId: row.sessionId,
        workspaceId: row.workspaceId,
        operation: row.operation,
        status: row.status,
        requestJson: JSON.stringify(row.request || {}),
        decisionJson: JSON.stringify(row.decision || null),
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
  const row = {
    id: String(input.id || `approval_${crypto.randomUUID()}`),
    workspaceId: String(input.workspaceId || input.workspace_id || ''),
    sessionId: String(input.sessionId || input.session_id || ''),
    operation: String(input.operation || ''),
    status: 'pending',
    request: input.request && typeof input.request === 'object' ? input.request : {},
    decision: null,
    createdAt: now,
    decidedAt: ''
  };
  state.approvals.push(row);
  writeState(dataRoot, state);
  persistApprovalDb(dataRoot, row);
  return row;
}

async function decideApproval(dataRoot, approvalId, decision: any = {}) {
  const state = readState(dataRoot);
  const id = String(approvalId || '').trim();
  const pending = state.approvals.find((row) => row.id === id);
  if (!pending) throw new Error('approval_not_found');
  if (pending.status !== 'pending') throw new Error('approval_already_decided');
  let found = null;
  let execution = null;
  let executionError = '';
  if (decision.approved === true) {
    try {
      execution = await executeApprovalReplay(dataRoot, pending);
    } catch (err) {
      executionError = err?.message || String(err || 'approval_execution_failed');
    }
  }
  state.approvals = state.approvals.map((row) => {
    if (row.id !== id) return row;
    const enrichedDecision = {
      ...decision,
      ...(execution ? { execution } : {}),
      ...(executionError ? { execution: { ok: false, error: executionError } } : {})
    };
    found = {
      ...row,
      status: decision.approved === true ? 'approved' : 'rejected',
      decision: enrichedDecision,
      decidedAt: new Date().toISOString()
    };
    return found;
  });
  writeState(dataRoot, state);
  persistApprovalDb(dataRoot, found);
  if (found.sessionId && found.operation) {
    try {
      appendAgenticToolEvent(dataRoot, {
        sessionId: found.sessionId,
        type: decision.approved === true ? 'approval_approved' : 'approval_rejected',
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

module.exports = {
  approvalsPath,
  requestApproval,
  decideApproval,
  listPendingApprovals
};
