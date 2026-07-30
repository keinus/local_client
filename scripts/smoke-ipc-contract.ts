/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function collect(pattern, text) {
  const out = [];
  let m;
  while ((m = pattern.exec(text)) !== null) {
    out.push(m[1]);
  }
  return out;
}

async function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const ipcPath = path.join(repoRoot, 'src', 'ipc.ts');
  const preloadPath = path.join(repoRoot, 'preload.ts');
  const ipcText = fs.readFileSync(ipcPath, 'utf8');
  const preloadText = fs.readFileSync(preloadPath, 'utf8');

  const handles = collect(/ipcMain\.handle\('([^']+)'/g, ipcText);
  const invokes = collect(/ipcRenderer\.invoke\('([^']+)'/g, preloadText);

  const handleSet = new Set(handles);
  const duplicates = handles.filter((v, i) => handles.indexOf(v) !== i);
  assert(duplicates.length === 0, `duplicate ipc handlers: ${[...new Set(duplicates)].join(', ')}`);

  const missing = invokes.filter((ch) => !handleSet.has(ch));
  assert(missing.length === 0, `preload invokes missing handlers: ${missing.join(', ')}`);
  assert(ipcText.includes('STREAM_RETURN_PREVIEW_CHARS'), 'streaming chat IPC should cap returned SSE preview');
  assert(!ipcText.includes('let sse ='), 'streaming chat IPC must not accumulate unbounded SSE output');
  assert(ipcText.includes("if (hasPayloadKey(metadataInput, 'rag'))"), 'provider chat IPC should preserve explicit RAG metadata');
  assert(!ipcText.includes('...asObject(metadataInput.rag),\n        enabled: true'), 'provider chat IPC must not force RAG on');
  assert(
    ipcText.includes("ragEnabled: hasPayloadKey(p, 'ragEnabled') ? Boolean(p.ragEnabled) : undefined"),
    'active thread IPC should preserve RAG enabled false'
  );
  assert(ipcText.includes('pauseBackgroundVectorDrains'), 'manual vector IPC should pause background drains');
  assert(ipcText.includes('resumeBackgroundVectorDrains'), 'manual vector IPC should resume background drains');
  const appStatusBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('app:get-status'"),
    ipcText.indexOf("ipcMain.handle('config:get'")
  );
  const wikiStatsBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('wiki:stats'"),
    ipcText.indexOf("ipcMain.handle('wiki:list-docs'")
  );
  assert(appStatusBlock.includes('getWikiVectorDrainHostStatus()'),
    'app status should expose automatic vector drain host diagnostics');
  assert(wikiStatsBlock.includes('getWikiVectorDrainHostStatus()'),
    'Wiki stats should expose automatic vector drain host diagnostics');
  assert(ipcText.includes('onFinalize: coordination.finalize'), 'managed vector workers should resume background drains on every final status');
  const retryVectorBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('wiki:retry-vector-sync'"),
    ipcText.indexOf("ipcMain.handle('wiki:rebuild-vector-index'")
  );
  const rebuildVectorBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('wiki:rebuild-vector-index'"),
    ipcText.indexOf("ipcMain.handle('job:start-wiki-vector-drain'")
  );
  const managedDrainBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('job:start-wiki-vector-drain'"),
    ipcText.indexOf("ipcMain.handle('job:start-wiki-vector-rebuild'")
  );
  const managedRebuildBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('job:start-wiki-vector-rebuild'"),
    ipcText.indexOf("ipcMain.handle('job:start-wiki-import'")
  );
  assert(retryVectorBlock.includes('vectorWorkerCoordinator.run('), 'direct vector retry should claim the shared vector worker coordinator');
  assert(rebuildVectorBlock.includes('vectorWorkerCoordinator.run('), 'direct vector rebuild should claim the shared vector worker coordinator');
  assert(managedDrainBlock.includes('vectorWorkerCoordinator.begin()'), 'managed vector drain should claim the shared vector worker coordinator');
  assert(managedRebuildBlock.includes('vectorWorkerCoordinator.begin()'), 'managed vector rebuild should claim the shared vector worker coordinator');
  assert(
    ipcText.includes('const ipcMain = createTrustedIpcMain(electronIpcMain'),
    'registerIpc should route every handler through the trusted sender wrapper'
  );

  const ipcModule = require(path.join(__dirname, '..', 'src', 'ipc.js'));
  const ipcTest = ipcModule?.__test;
  assert(typeof ipcTest?.createVectorWorkerCoordinator === 'function', 'vector worker coordinator test hook missing');
  assert(typeof ipcTest?.createTrustedIpcMain === 'function', 'trusted IPC wrapper test hook missing');
  assert(typeof ipcTest?.trustedRendererUrl === 'function', 'trusted renderer URL test hook missing');
  assert(typeof ipcTest?.agenticStreamErrorDetails === 'function', 'Agentic stream error detail test hook missing');
  assert(typeof ipcTest?.createAgenticStreamErrorEvent === 'function', 'Agentic stream error event test hook missing');

  const socketCause: any = new Error('other side closed');
  socketCause.name = 'SocketError';
  socketCause.code = 'UND_ERR_SOCKET';
  socketCause.socket = {
    localAddress: '127.0.0.1',
    localPort: 51000,
    remoteAddress: '192.168.50.20',
    remotePort: 1234,
    bytesWritten: 512,
    bytesRead: 2048
  };
  const terminated: any = new TypeError('terminated');
  terminated.cause = socketCause;
  const streamError = ipcTest.createAgenticStreamErrorEvent(terminated);
  assert(streamError?.type === 'stream_error', 'Agentic stream error should keep the stream_error event type');
  assert(streamError?.message === 'terminated', 'Agentic stream error should keep the top-level message');
  assert(streamError?.output?.code === undefined && streamError?.output?.name === 'TypeError', 'Agentic stream error should keep the top-level error class');
  assert(streamError?.output?.cause?.code === 'UND_ERR_SOCKET', 'Agentic stream error should preserve the underlying cause code');
  assert(streamError?.output?.cause?.message === 'other side closed', 'Agentic stream error should preserve the underlying cause message');
  assert(streamError?.output?.cause?.socket?.remotePort === 1234, 'Agentic stream error should preserve safe socket diagnostics');

  const registered = new Map();
  const delegate = {
    handle(channel, handler) {
      registered.set(channel, handler);
    }
  };
  const trustedIpcMain = ipcTest.createTrustedIpcMain(delegate, { allowMissingSenderUrl: false });
  let listenerCalls = 0;
  trustedIpcMain.handle('smoke:trusted-sender', async (_event, payload) => {
    listenerCalls += 1;
    return { ok: true, payload };
  });
  const trustedHandler = registered.get('smoke:trusted-sender');
  assert(typeof trustedHandler === 'function', 'trusted IPC wrapper should register its handler');

  let maliciousRejected = false;
  try {
    await trustedHandler({ senderFrame: { url: 'data:text/html,<script>void 0</script>' } }, { value: 'blocked' });
  } catch (err) {
    maliciousRejected = err?.message === 'ipc_sender_not_trusted';
  }
  assert(maliciousRejected, 'data URL IPC sender must be rejected');
  assert(listenerCalls === 0, 'rejected IPC sender must not reach the registered listener');

  let remoteRejected = false;
  try {
    await trustedHandler({ senderFrame: { url: 'https://example.test/renderer/index.html' } }, { value: 'blocked' });
  } catch (err) {
    remoteRejected = err?.message === 'ipc_sender_not_trusted';
  }
  assert(remoteRejected, 'remote IPC sender must be rejected');
  assert(listenerCalls === 0, 'alternate rejected sender must not reach the registered listener');

  let missingUrlRejected = false;
  try {
    await trustedHandler({ sender: {} }, { value: 'blocked' });
  } catch (err) {
    missingUrlRejected = err?.message === 'ipc_sender_not_trusted';
  }
  assert(missingUrlRejected, 'missing IPC sender URL must fail closed in the production boundary');
  assert(listenerCalls === 0, 'missing sender URL must not reach the registered listener');

  const legitimate = await trustedHandler({
    senderFrame: { url: ipcTest.trustedRendererUrl() }
  }, { value: 'allowed' });
  assert(legitimate?.ok === true, 'trusted file renderer IPC sender should remain allowed');
  assert(legitimate?.payload?.value === 'allowed', 'trusted renderer payload should reach the listener');
  assert(listenerCalls === 1, 'trusted renderer listener should execute exactly once');

  const coordinationEvents: string[] = [];
  let manualTaskCalls = 0;
  const vectorCoordinator = ipcTest.createVectorWorkerCoordinator({
    getAppliedConfig: () => ({ marker: 'active-config' }),
    pause: async (config) => coordinationEvents.push(`pause:${config.marker}`),
    resume: (config) => coordinationEvents.push(`resume:${config.marker}`)
  });
  const managedCoordination = await vectorCoordinator.begin();
  let directWhileManagedRejected = false;
  try {
    await vectorCoordinator.run(async () => {
      manualTaskCalls += 1;
    });
  } catch (err) {
    directWhileManagedRejected = err?.code === 'vector_worker_busy' && err?.message === 'vector_worker_busy';
  }
  assert(directWhileManagedRejected, 'direct vector work must be rejected while a managed vector worker owns the coordinator');
  assert(manualTaskCalls === 0, 'rejected direct vector work must not enter its task');
  managedCoordination.finalize();

  let releaseManualTask;
  const manualTaskGate = new Promise((resolve) => {
    releaseManualTask = resolve;
  });
  const directTask = vectorCoordinator.run(async (config) => {
    manualTaskCalls += 1;
    assert(config.marker === 'active-config', 'direct vector work should receive the captured config');
    await manualTaskGate;
    return 'manual-complete';
  });
  while (manualTaskCalls !== 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  let managedWhileDirectRejected = false;
  try {
    await vectorCoordinator.begin();
  } catch (err) {
    managedWhileDirectRejected = err?.code === 'vector_worker_busy' && err?.message === 'vector_worker_busy';
  }
  assert(managedWhileDirectRejected, 'managed vector work must be rejected while direct vector work owns the coordinator');
  releaseManualTask();
  assert(await directTask === 'manual-complete', 'direct vector work should complete after its gate is released');
  const nextCoordination = await vectorCoordinator.begin();
  nextCoordination.finalize();
  assert(
    coordinationEvents.filter((event) => event.startsWith('pause:')).length ===
      coordinationEvents.filter((event) => event.startsWith('resume:')).length,
    'every vector coordinator claim attempt should balance background drain pause and resume'
  );

  console.log(
    JSON.stringify({
      ok: true,
      handle_count: handles.length,
      invoke_count: invokes.length,
      trusted_sender_boundary: true,
      vector_worker_coordination: true
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
