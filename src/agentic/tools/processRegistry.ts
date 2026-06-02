const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ensureAgenticHome } = require('../privateHome');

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
  const child = spawn(String(input.command || ''), Array.isArray(input.args) ? input.args.map(String) : [], {
    cwd: String(input.cwd || ''),
    shell: false,
    windowsHide: true
  });
  const logs = [];
  const append = (stream, chunk) => {
    logs.push({ stream, text: String(chunk || ''), at: new Date().toISOString() });
    if (logs.length > 200) logs.shift();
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
    exitCode: null,
    signal: '',
    startedAt,
    updatedAt: startedAt,
    logs: []
  });
  activeProcesses.set(id, { child, logs });
  child.on('exit', (code, signal) => {
    updateProcess(dataRoot, id, {
      status: 'exited',
      exitCode: code,
      signal: signal || '',
      logs: logs.slice(-200)
    });
    activeProcesses.delete(id);
  });
  child.on('error', (err) => {
    updateProcess(dataRoot, id, {
      status: 'error',
      error: err?.message || String(err),
      logs: logs.slice(-200)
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
      return active ? { ...row, status: 'running', logs: active.logs.slice(-50) } : row;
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

function writeProcessStdin(processId, text) {
  const active = activeProcesses.get(processId);
  if (!active) return { ok: false, reason: 'process_not_running' };
  if (!active.child.stdin?.writable) return { ok: false, reason: 'stdin_not_writable' };
  active.child.stdin.write(String(text || ''));
  return { ok: true, processId, bytes: Buffer.byteLength(String(text || ''), 'utf8') };
}

function waitProcess(dataRoot, processId, timeoutMs = 30000) {
  const active = activeProcesses.get(processId);
  if (!active) return Promise.resolve({ ok: true, process: getProcess(dataRoot, processId) });
  const timeout = Math.max(100, Math.min(300000, Number(timeoutMs || 30000)));
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ ok: false, reason: 'process_wait_timeout', process: getProcess(dataRoot, processId) });
    }, timeout);
    active.child.once('exit', () => {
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

module.exports = {
  startBackgroundProcess,
  listProcesses,
  getProcess,
  processLogs,
  writeProcessStdin,
  waitProcess,
  killProcess
};
