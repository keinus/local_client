const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const assert = require('node:assert/strict');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');

async function waitFor(predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_for_timeout');
}


function installElectronMock() {
  const handlers = new Map();
  const sentRunEvents = [];
  const webContents = {
    destroyed: false,
    isDestroyed() { return this.destroyed; },
    send(channel, payload) { sentRunEvents.push({ channel, payload }); }
  };
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        BrowserWindow: {
          fromWebContents: () => null,
          getAllWindows: () => [{ webContents }]
        },
        dialog: {
          showOpenDialog: async () => ({ canceled: true, filePaths: [] })
        },
        ipcMain: {
          handle: (channel, handler) => handlers.set(channel, handler)
        },
        shell: {}
      };
    }
    return originalLoad.apply(this, [request, parent, isMain]);
  };
  return {
    handlers,
    sentRunEvents,
    webContents,
    restore: () => { Module._load = originalLoad; }
  };
}


async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-ipc-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot);
  const electronMock = installElectronMock();
  let mode = 'hold';
  const upstream = await startCodexResponseServer(({ res }) => {
    if (mode === 'answer') replyCodexText(res);
    else if (mode === 'fail') res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'controlled provider failure', type: 'invalid_request_error' } }));
  });
  let lifecycle;
  try {
    const { registerIpc } = require('../src/ipc');
    const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
    const { saveWorkspaceAgenticRun, getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
    const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
    saveWorkspaceAgenticRun(workspaceRoot, { runId: 'prior', workspaceId: workspace.id, threadId: 'ipc-thread', model: 'oss-test', status: 'completed',
      prompt: 'Prior user request', finalText: 'Prior assistant answer', messages: [{ role: 'user', content: 'Prior user request' }],
      startedAt: new Date().toISOString(), completedAt: new Date().toISOString() });
    lifecycle = registerIpc({ dataRoot, logFile: path.join(dataRoot, 'test.log'),
      runtimeState: { appliedConfig: { upstream: { baseUrl: upstream.baseUrl, model: 'oss-test' }, apiPaths: {},
        rag: { enabledDefault: false }, wiki: {}, agentic: { rag: { enabled: false } } }, upstreamToken: '' },
      historyStore: { getStoreMode: () => 'memory', getStorePath: () => '', appendMessage: () => {}, appendTurn: () => {} } });
    const invoke = (name, payload) => electronMock.handlers.get('agentic:' + name)({}, payload);
    const accepted = await invoke('start-run', { workspaceId: workspace.id, threadId: 'ipc-thread', runId: 'ipc-native', prompt: 'Current request', model: 'oss-test' });
    assert(accepted.accepted && accepted.status === 'running');
    await waitFor(() => upstream.requests[0], 20000);
    const input = JSON.stringify(upstream.requests[0].body.input);
    assert(input.includes('Prior user request') && input.includes('Prior assistant answer') && input.includes('Current request'));
    assert.equal((await invoke('get-run', { workspaceId: workspace.id, runId: 'ipc-native' })).run.status, 'running');
    replyCodexText(upstream.requests[0].res);
    const completed = await waitFor(() => { const row = getWorkspaceAgenticRun(workspaceRoot, 'ipc-native'); return row?.status === 'completed' && row; }, 20000);
    assert.equal(completed.finalText, 'Codex fixture answer');
    assert(electronMock.sentRunEvents.some((row) => row.payload?.runId === 'ipc-native'));
    mode = 'answer';
    await invoke('start-run', { workspaceId: workspace.id, threadId: 'ipc-thread', runId: 'ipc-followup', prompt: 'Follow-up request', model: 'oss-test' });
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, 'ipc-followup')?.status === 'completed', 20000);
    assert(JSON.stringify(upstream.requests.at(-1).body.input).includes('Codex fixture answer'));
    mode = 'hold';
    const beforeCancel = upstream.requests.length;
    await invoke('start-run', { workspaceId: workspace.id, threadId: 'cancel-thread', runId: 'ipc-cancel', prompt: 'Hold until cancellation', model: 'oss-test' });
    await waitFor(() => upstream.requests.length > beforeCancel, 20000);
    await invoke('cancel-run', { workspaceId: workspace.id, runId: 'ipc-cancel' });
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, 'ipc-cancel')?.status === 'cancelled', 20000);
    mode = 'fail';
    await invoke('start-run', { workspaceId: workspace.id, threadId: 'failure-thread', runId: 'ipc-fail', prompt: 'Provider failure case', model: 'oss-test' });
    await waitFor(() => getWorkspaceAgenticRun(workspaceRoot, 'ipc-fail')?.status === 'failed', 20000);
    assert((await invoke('list-approvals', { workspaceId: workspace.id })).approvals.length === 0);
    console.log('PASS: Electron IPC starts native Codex, persists streamed results, resumes history and handles cancellation/provider failures');
  } finally {
    await lifecycle?.beginShutdown('smoke_complete');
    await upstream.close();
    electronMock.restore();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (require.main === module) void main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
module.exports = { installElectronMock, waitFor };
