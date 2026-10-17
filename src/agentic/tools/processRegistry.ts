const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ensureAgenticHome } = require('../privateHome');
const { decodeProcessOutputChunk } = require('../processOutput');

const activeProcesses = new Map();
const DEFAULT_TERMINATION_GRACE_MS = 750;
const DEFAULT_TERMINATION_FORCE_WAIT_MS = 3000;

function createAbortError(reason = 'agentic_process_aborted') {
  const err: any = new Error(String(reason || 'agentic_process_aborted'));
  err.name = 'AbortError';
  err.code = 'agentic_process_aborted';
  return err;
}

function attachAbortListener(signal, listener) {
  if (!signal || typeof listener !== 'function') return () => {};
  let listening = false;
  let handled = false;
  const cleanup = () => {
    if (!listening) return;
    listening = false;
    try {
      signal.removeEventListener?.('abort', onAbort);
    } catch {
      // Abort listener cleanup is best-effort for signal-compatible objects.
    }
  };
  const onAbort = () => {
    if (handled) return;
    handled = true;
    cleanup();
    listener(signal.reason);
  };
  if (typeof signal.addEventListener === 'function') {
    listening = true;
    try {
      signal.addEventListener('abort', onAbort, { once: true });
    } catch (err) {
      listening = false;
      throw err;
    }
  }
  // AbortSignal does not replay an abort event to listeners added after it fired.
  // Rechecking after registration closes the pre-check/registration race.
  if (signal.aborted) onAbort();
  return cleanup;
}

function spawnProcessTree(command, args, options: any = {}) {
  return spawn(command, Array.isArray(args) ? args : [], {
    ...options,
    detached: process.platform !== 'win32'
  });
}

function childHasExited(child) {
  return !child || child.exitCode != null || child.signalCode != null;
}

function waitForChildExit(child, timeoutMs = DEFAULT_TERMINATION_FORCE_WAIT_MS) {
  if (childHasExited(child)) return Promise.resolve(true);
  const timeout = Math.max(0, Math.floor(Number(timeoutMs) || 0));
  return new Promise((resolve) => {
    let settled = false;
    let timer: any = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      child.removeListener?.('close', onExit);
      child.removeListener?.('error', onExit);
    };
    const finish = (exited) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(exited === true);
    };
    const onExit = () => finish(true);
    child.once?.('close', onExit);
    child.once?.('error', onExit);
    timer = setTimeout(() => finish(childHasExited(child)), timeout);
  });
}

function runTaskkill(pid, force = false) {
  return new Promise((resolve) => {
    let killer;
    try {
      const args = ['/PID', String(pid), '/T'];
      if (force) args.push('/F');
      killer = spawn('taskkill.exe', args, {
        shell: false,
        windowsHide: true,
        stdio: 'ignore'
      });
    } catch {
      resolve(false);
      return;
    }
    killer.once('error', () => resolve(false));
    killer.once('close', (code) => resolve(code === 0));
  });
}

function signalPosixProcessTree(child, signal) {
  const pid = Number(child?.pid || 0);
  if (!pid) return false;
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    try {
      return child.kill(signal) === true;
    } catch {
      return false;
    }
  }
}

async function terminateProcessTree(child, options: any = {}) {
  if (!child) return { exited: true, forced: false };
  if (childHasExited(child)) return { exited: true, forced: false };
  const graceMs = Math.max(0, Math.min(30000, Number(options.graceMs ?? DEFAULT_TERMINATION_GRACE_MS)));
  const forceWaitMs = Math.max(100, Math.min(30000, Number(options.forceWaitMs ?? DEFAULT_TERMINATION_FORCE_WAIT_MS)));
  const pid = Number(child.pid || 0);

  if (process.platform === 'win32') {
    const signaled = pid ? await runTaskkill(pid, true) : false;
    if (!signaled) {
      try {
        child.kill();
      } catch {
        // The process may have exited between checks.
      }
    }
    // taskkill may take longer than the child-exit grace period to enumerate
    // the tree. Start that grace period after the kill command completes.
    return { exited: await waitForChildExit(child, forceWaitMs), forced: true };
  }

  signalPosixProcessTree(child, 'SIGTERM');
  if (await waitForChildExit(child, graceMs)) return { exited: true, forced: false };
  signalPosixProcessTree(child, 'SIGKILL');
  return { exited: await waitForChildExit(child, forceWaitMs), forced: true };
}

function registryFile(dataRoot) {
  return path.join(ensureAgenticHome(dataRoot).processesDir, 'processes.json');
}

function readState(dataRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile(dataRoot), 'utf8'));
    const state = { processes: Array.isArray(parsed.processes) ? parsed.processes : [] };
    let changed = false;
    const reconciledAt = new Date().toISOString();
    state.processes = state.processes.map((row) => {
      if (!['running', 'killing'].includes(String(row?.status || '')) || activeProcesses.has(row?.id)) return row;
      changed = true;
      return {
        ...row,
        status: 'interrupted',
        error: row?.error || 'process_interrupted_before_completion',
        reconciledAt,
        endedAt: row?.endedAt || reconciledAt,
        updatedAt: reconciledAt
      };
    });
    if (changed) {
      try {
        writeState(dataRoot, state);
      } catch {
        // Return the reconciled in-memory view even if persistence is temporarily unavailable.
      }
    }
    return state;
  } catch {
    return { processes: [] };
  }
}

function writeState(dataRoot, state) {
  const filePath = registryFile(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({ processes: Array.isArray(state.processes) ? state.processes : [] }, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function upsertProcess(dataRoot, row) {
  const state = readState(dataRoot);
  state.processes = state.processes.filter((item) => item.id !== row.id);
  state.processes.push(row);
  writeState(dataRoot, state);
  return row;
}

function updateProcess(dataRoot, processId, patch) {
  const state = readState(dataRoot);
  let updated = null;
  state.processes = state.processes.map((row) => {
    if (row.id !== processId) return row;
    updated = { ...row, ...patch, updatedAt: new Date().toISOString() };
    return updated;
  });
  writeState(dataRoot, state);
  return updated;
}

async function startBackgroundProcess(dataRoot, input: any = {}) {
  if (input.signal?.aborted) throw createAbortError(input.signal.reason);
  const id = String(input.id || `process_${crypto.randomUUID()}`);
  const startedAt = new Date().toISOString();
  const watchPatterns = Array.isArray(input.watchPatterns || input.watch_patterns)
    ? (input.watchPatterns || input.watch_patterns).map((item) => String(item || '')).filter(Boolean).slice(0, 20)
    : [];
  const notifyOnComplete = input.notifyOnComplete === true || input.notify_on_complete === true;
  if (input.signal?.aborted) throw createAbortError(input.signal.reason);
  const child = spawnProcessTree(String(input.command || ''), Array.isArray(input.args) ? input.args.map(String) : [], {
    cwd: String(input.cwd || ''),
    shell: false,
    windowsHide: true,
    env: input.env && typeof input.env === 'object' ? input.env : process.env
  });
  const logs = [];
  const notifications = [];
  let lastWatchNotifyAt = 0;
  const append = (stream, chunk) => {
    const text = decodeProcessOutputChunk(chunk);
    const at = new Date().toISOString();
    if (text && typeof input.onEvent === 'function') {
      input.onEvent({
        type: 'tool_delta',
        tool: input.toolName || 'terminal',
        callId: input.toolCallId || '',
        output: {
          background: true,
          processId: id,
          stream,
          text: text.slice(0, 4000)
        }
      });
    }
    logs.push({ stream, text, at });
    if (logs.length > 200) logs.shift();
    if (watchPatterns.length) {
      const matched = watchPatterns.find((pattern) => pattern && text.includes(pattern));
      const now = Date.now();
      if (matched && now - lastWatchNotifyAt >= 15000) {
        lastWatchNotifyAt = now;
        notifications.push({
          type: 'watch_pattern',
          pattern: matched,
          stream,
          text: text.slice(0, 1000),
          at
        });
        if (notifications.length > 100) notifications.shift();
      }
    }
  };
  child.stdout?.on('data', (chunk) => append('stdout', chunk));
  child.stderr?.on('data', (chunk) => append('stderr', chunk));
  const row = upsertProcess(dataRoot, {
    id,
    workspaceId: String(input.workspaceId || ''),
    sessionId: String(input.sessionId || ''),
    command: String(input.command || ''),
    args: Array.isArray(input.args) ? input.args.map(String) : [],
    cwd: String(input.cwd || ''),
    pid: child.pid,
    status: 'running',
    notifyOnComplete,
    watchPatterns,
    notifications: [],
    exitCode: null,
    signal: '',
    startedAt,
    updatedAt: startedAt,
    logs: []
  });
  const active: any = { child, logs, notifications, abortCleanup: null, stopReason: '', terminationPromise: null };
  activeProcesses.set(id, active);
  let finalized = false;
  const finalize = (patch) => {
    if (finalized) return;
    finalized = true;
    active.abortCleanup?.();
    updateProcess(dataRoot, id, patch);
    activeProcesses.delete(id);
  };
  child.on('close', (code, signal) => {
    if (notifyOnComplete) {
      notifications.push({
        type: 'complete',
        exitCode: code,
        signal: signal || '',
        at: new Date().toISOString()
      });
    }
    finalize({
      status: active.stopReason ? 'killed' : 'exited',
      exitCode: code,
      signal: signal || '',
      logs: logs.slice(-200),
      notifications: notifications.slice(-100),
      ...(active.stopReason ? { stopReason: active.stopReason } : {}),
      endedAt: new Date().toISOString()
    });
  });
  child.on('error', (err) => {
    finalize({
      status: 'error',
      error: err?.message || String(err),
      logs: logs.slice(-200),
      notifications: notifications.slice(-100),
      endedAt: new Date().toISOString()
    });
  });
  let abortedDuringStart = false;
  if (input.signal) {
    active.abortCleanup = attachAbortListener(input.signal, (reason) => {
      abortedDuringStart = true;
      active.stopReason = String(reason || 'agentic_process_aborted');
      void stopActiveProcess(dataRoot, id, active.stopReason);
    });
  }
  if (abortedDuringStart) {
    const termination = await active.terminationPromise;
    const err = createAbortError(input.signal.reason);
    err.processTreeExited = termination?.exited === true;
    throw err;
  }
  return row;
}

async function stopActiveProcess(dataRoot, processId, reason = 'process_killed') {
  const active = activeProcesses.get(processId);
  if (!active) return { ok: false, reason: 'process_not_running' };
  active.stopReason = String(reason || 'process_killed');
  if (!active.terminationPromise) {
    updateProcess(dataRoot, processId, { status: 'killing', stopReason: active.stopReason });
    active.terminationPromise = terminateProcessTree(active.child).finally(() => {
      active.terminationPromise = null;
    });
  }
  const termination = await active.terminationPromise;
  return {
    ok: termination.exited === true,
    processId,
    forced: termination.forced === true,
    ...(termination.exited === true ? {} : { reason: 'process_tree_termination_timeout' })
  };
}

function listProcesses(dataRoot, workspaceId = '') {
  const id = String(workspaceId || '').trim();
  return readState(dataRoot).processes
    .filter((row) => !id || row.workspaceId === id)
    .map((row) => {
      const active = activeProcesses.get(row.id);
      return active ? {
        ...row,
        status: row.status === 'killing' ? 'killing' : 'running',
        logs: active.logs.slice(-50),
        notifications: active.notifications.slice(-50)
      } : row;
    });
}

function getProcess(dataRoot, processId, workspaceId = '') {
  const row = listProcesses(dataRoot, workspaceId).find((item) => item.id === processId);
  return row || null;
}

function processLogs(dataRoot, processId, limit = 100, workspaceId = '') {
  const row = getProcess(dataRoot, processId, workspaceId);
  if (!row) return { ok: false, reason: 'process_not_found', processId, logs: [] };
  const logs = Array.isArray(row?.logs) ? row.logs : [];
  return {
    ok: true,
    processId,
    logs: logs.slice(-Math.max(1, Math.min(500, Number(limit || 100))))
  };
}

function processNotifications(dataRoot, processId, limit = 100, workspaceId = '') {
  const row = getProcess(dataRoot, processId, workspaceId);
  if (!row) return { ok: false, reason: 'process_not_found', processId, notifications: [] };
  const notifications = Array.isArray(row?.notifications) ? row.notifications : [];
  return {
    ok: true,
    processId,
    notifications: notifications.slice(-Math.max(1, Math.min(500, Number(limit || 100))))
  };
}

function writeProcessStdin(processId, text, dataRoot = '', workspaceId = '') {
  if (workspaceId && !getProcess(dataRoot, processId, workspaceId)) return { ok: false, reason: 'process_not_found' };
  const active = activeProcesses.get(processId);
  if (!active) return { ok: false, reason: 'process_not_running' };
  if (!active.child.stdin?.writable) return { ok: false, reason: 'stdin_not_writable' };
  active.child.stdin.write(String(text || ''));
  return { ok: true, processId, bytes: Buffer.byteLength(String(text || ''), 'utf8') };
}

function waitProcess(dataRoot, processId, timeoutMs = 300000, workspaceId = '') {
  if (workspaceId && !getProcess(dataRoot, processId, workspaceId)) return Promise.resolve({ ok: false, reason: 'process_not_found' });
  const active = activeProcesses.get(processId);
  if (!active) return Promise.resolve({ ok: true, process: getProcess(dataRoot, processId, workspaceId) });
  const timeout = Math.max(100, Math.min(1800000, Number(timeoutMs || 300000)));
  return new Promise((resolve) => {
    let settled = false;
    let timer: any = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      active.child.removeListener('close', onClose);
      active.child.removeListener('error', onError);
    };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const onClose = () => finish({ ok: true, process: getProcess(dataRoot, processId, workspaceId) });
    const onError = () => finish({ ok: false, reason: 'process_error', process: getProcess(dataRoot, processId, workspaceId) });
    active.child.once('close', onClose);
    active.child.once('error', onError);
    timer = setTimeout(() => {
      finish({ ok: false, reason: 'process_wait_timeout', process: getProcess(dataRoot, processId, workspaceId) });
    }, timeout);
  });
}

async function killProcess(dataRoot, processId, workspaceId = '') {
  if (workspaceId && !getProcess(dataRoot, processId, workspaceId)) return { ok: false, reason: 'process_not_found', processId };
  return await stopActiveProcess(dataRoot, processId, 'process_killed');
}

function closeProcess(dataRoot, processId, workspaceId = '') {
  if (workspaceId && !getProcess(dataRoot, processId, workspaceId)) return { ok: false, reason: 'process_not_found', processId };
  const active = activeProcesses.get(processId);
  if (active) return { ok: false, reason: 'process_still_running', processId };
  const row = getProcess(dataRoot, processId, workspaceId);
  if (!row) return { ok: false, reason: 'process_not_found', processId };
  const updated = updateProcess(dataRoot, processId, {
    status: 'closed',
    closedAt: new Date().toISOString()
  });
  return { ok: true, processId, process: updated || getProcess(dataRoot, processId, workspaceId) };
}

module.exports = {
  startBackgroundProcess,
  listProcesses,
  getProcess,
  processLogs,
  writeProcessStdin,
  waitProcess,
  killProcess,
  processNotifications,
  closeProcess,
  spawnProcessTree,
  attachAbortListener,
  terminateProcessTree,
  waitForChildExit
};
