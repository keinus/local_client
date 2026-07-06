const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ensureAgenticHome } = require('../privateHome');
const { decodeProcessOutputChunk } = require('../processOutput');

const activeProcesses = new Map();

function registryFile(dataRoot) {
  return path.join(ensureAgenticHome(dataRoot).processesDir, 'processes.json');
}

function readState(dataRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile(dataRoot), 'utf8'));
    return { processes: Array.isArray(parsed.processes) ? parsed.processes : [] };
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

function startBackgroundProcess(dataRoot, input: any = {}) {
  const id = String(input.id || `process_${crypto.randomUUID()}`);
  const startedAt = new Date().toISOString();
  const watchPatterns = Array.isArray(input.watchPatterns || input.watch_patterns)
    ? (input.watchPatterns || input.watch_patterns).map((item) => String(item || '')).filter(Boolean).slice(0, 20)
    : [];
  const notifyOnComplete = input.notifyOnComplete === true || input.notify_on_complete === true;
  const child = spawn(String(input.command || ''), Array.isArray(input.args) ? input.args.map(String) : [], {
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
  activeProcesses.set(id, { child, logs, notifications });
  child.on('close', (code, signal) => {
    if (notifyOnComplete) {
      notifications.push({
        type: 'complete',
        exitCode: code,
        signal: signal || '',
        at: new Date().toISOString()
      });
    }
    updateProcess(dataRoot, id, {
      status: 'exited',
      exitCode: code,
      signal: signal || '',
      logs: logs.slice(-200),
      notifications: notifications.slice(-100)
    });
    activeProcesses.delete(id);
  });
  child.on('error', (err) => {
    updateProcess(dataRoot, id, {
      status: 'error',
      error: err?.message || String(err),
      logs: logs.slice(-200),
      notifications: notifications.slice(-100)
    });
    activeProcesses.delete(id);
  });
  return row;
}

function listProcesses(dataRoot, workspaceId = '') {
  const id = String(workspaceId || '').trim();
  return readState(dataRoot).processes
    .filter((row) => !id || row.workspaceId === id)
    .map((row) => {
      const active = activeProcesses.get(row.id);
      return active ? { ...row, status: 'running', logs: active.logs.slice(-50), notifications: active.notifications.slice(-50) } : row;
    });
}

function getProcess(dataRoot, processId) {
  const row = listProcesses(dataRoot).find((item) => item.id === processId);
  return row || null;
}

function processLogs(dataRoot, processId, limit = 100) {
  const row = getProcess(dataRoot, processId);
  const logs = Array.isArray(row?.logs) ? row.logs : [];
  return {
    processId,
    logs: logs.slice(-Math.max(1, Math.min(500, Number(limit || 100))))
  };
}

function processNotifications(dataRoot, processId, limit = 100) {
  const row = getProcess(dataRoot, processId);
  const notifications = Array.isArray(row?.notifications) ? row.notifications : [];
  return {
    processId,
    notifications: notifications.slice(-Math.max(1, Math.min(500, Number(limit || 100))))
  };
}

function writeProcessStdin(processId, text) {
  const active = activeProcesses.get(processId);
  if (!active) return { ok: false, reason: 'process_not_running' };
  if (!active.child.stdin?.writable) return { ok: false, reason: 'stdin_not_writable' };
  active.child.stdin.write(String(text || ''));
  return { ok: true, processId, bytes: Buffer.byteLength(String(text || ''), 'utf8') };
}

function waitProcess(dataRoot, processId, timeoutMs = 300000) {
  const active = activeProcesses.get(processId);
  if (!active) return Promise.resolve({ ok: true, process: getProcess(dataRoot, processId) });
  const timeout = Math.max(100, Math.min(1800000, Number(timeoutMs || 300000)));
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ ok: false, reason: 'process_wait_timeout', process: getProcess(dataRoot, processId) });
    }, timeout);
    active.child.once('close', () => {
      clearTimeout(timer);
      resolve({ ok: true, process: getProcess(dataRoot, processId) });
    });
    active.child.once('error', () => {
      clearTimeout(timer);
      resolve({ ok: false, reason: 'process_error', process: getProcess(dataRoot, processId) });
    });
  });
}

function killProcess(dataRoot, processId) {
  const active = activeProcesses.get(processId);
  if (!active) return { ok: false, reason: 'process_not_running' };
  active.child.kill();
  updateProcess(dataRoot, processId, { status: 'killing' });
  return { ok: true, processId };
}

function closeProcess(dataRoot, processId) {
  const active = activeProcesses.get(processId);
  if (active) return { ok: false, reason: 'process_still_running', processId };
  const row = getProcess(dataRoot, processId);
  if (!row) return { ok: false, reason: 'process_not_found', processId };
  const updated = updateProcess(dataRoot, processId, {
    status: 'closed',
    closedAt: new Date().toISOString()
  });
  return { ok: true, processId, process: updated || getProcess(dataRoot, processId) };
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
  closeProcess
};
