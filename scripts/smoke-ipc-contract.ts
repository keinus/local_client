/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const strictAssert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');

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

function checkPreloadBridge(handlers) {
  const ipcRenderer = new EventEmitter();
  const invoked = [];
  ipcRenderer.invoke = (channel) => invoked.push(channel);
  let bridge;
  const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  vm.runInNewContext(preload, {
    process: { platform: 'win32' },
    exports: {},
    require(id) {
      strictAssert.equal(id, 'electron');
      return { ipcRenderer, contextBridge: {
        exposeInMainWorld(name, api) {
          strictAssert.equal(name, 'appApi');
          bridge = api;
        }
      } };
    }
  });
  const events = {
    onAgenticRunEvent: 'agentic:run-event',
    onAgenticDraftAccepted: 'agentic:draft-accepted',
    onAgenticFollowUpState: 'agentic:follow-up-state',
    onAgenticSshConnectionState: 'agentic:ssh-connection-state',
    onAgenticSshAuthPrompt: 'agentic:ssh-auth-prompt',
    onAgenticSshHostVerificationRequired: 'agentic:ssh-host-verification-required',
    onChatStream: 'provider:chat-stream',
    onWikiMaterializeStream: 'wiki:materialize-stream',
    onShutdownProgress: 'app:shutdown-progress',
    onNavigateBack: 'app:navigate-back'
  };
  for (const [method, channel] of Object.entries(events)) {
    const calls = [];
    const payload = { channel };
    const unsubscribe = bridge[method]((...args) => calls.push(args));
    const otherCalls = [];
    const unsubscribeOther = bridge[method]((...args) => otherCalls.push(args));
    ipcRenderer.emit(channel, { sender: 'main' }, payload);
    unsubscribe();
    ipcRenderer.emit(channel, { sender: 'main' }, payload);
    const expectedArgs = method === 'onNavigateBack' ? [] : [payload];
    strictAssert.deepEqual(calls, [expectedArgs]);
    strictAssert.deepEqual(otherCalls, [expectedArgs, expectedArgs]);
    unsubscribeOther();
    strictAssert.equal(ipcRenderer.listenerCount(channel), 0);
  }
  for (const method of Object.keys(bridge)) {
    if (!Object.hasOwn(events, method)) bridge[method]({});
  }
  strictAssert.equal(invoked.length, 185);
  strictAssert.ok(invoked.includes('agentic:manage-ssh-mcp'));
  strictAssert.deepEqual(invoked.sort(), [...handlers.keys()].sort());
  return Object.keys(events).length;
}

async function checkConfigSaveUrlValidation(): Promise<void> {
  const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');
  const { registerIpc, __test } = require('../src/ipc');
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-config-url-smoke-'));
  const configFile = path.join(dataRoot, 'app-config.json');
  const originalFetch = globalThis.fetch;
  const envKeys = ['UPSTREAM_BASE_URL', 'UPSTREAM_MODEL', 'UPSTREAM_PROFILE_ID', 'UPSTREAM_BEARER_TOKEN'];
  const originalEnv = envKeys.map((key) => [key, process.env[key]]);
  let networkRequests = 0;
  try {
    for (const key of envKeys) delete process.env[key];
    globalThis.fetch = async () => {
      networkRequests += 1;
      throw new Error('unexpected_config_save_network_request');
    };
    const apiPaths = {
      upstreamModelCatalogPath: '/custom/models',
      upstreamChatCompletionsPath: '/custom/chat/completions',
      upstreamResponsesPath: '/custom/responses'
    };
    const runtimeState = {
      appliedConfig: saveRuntimeConfig(dataRoot, {
        upstream: { baseUrl: 'http://127.0.0.1:1/proxy', model: 'fixture-model' },
        apiPaths
      })
    };
    const handlers = new Map();
    registerIpc({
      dataRoot, runtimeState, logFile: '', historyStore: {},
      ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) }
    });
    const trustedEvent = { senderFrame: { url: __test.trustedRendererUrl() } };
    const save = (baseUrl, timeoutMs = runtimeState.appliedConfig.upstream.timeoutMs) =>
      handlers.get('config:save')(trustedEvent, {
        config: {
          ...runtimeState.appliedConfig,
          upstream: { ...runtimeState.appliedConfig.upstream, baseUrl, timeoutMs }
        }
      });

    for (const baseUrl of [
      'not-a-url', 'http://', 'ftp://127.0.0.1', 'http://user:pass@127.0.0.1',
      'http://127.0.0.1?x=1', 'http://127.0.0.1#part', 123, null
    ]) {
      const beforeDisk = fs.readFileSync(configFile, 'utf8');
      const beforeApplied = structuredClone(runtimeState.appliedConfig);
      await strictAssert.rejects(save(baseUrl), (error) => {
        strictAssert.match(error.message, /invalid_config: upstream\.baseUrl/);
        strictAssert.ok(!error.message.includes(String(baseUrl)), 'URL validation must not expose the input');
        return true;
      });
      strictAssert.equal(fs.readFileSync(configFile, 'utf8'), beforeDisk, 'rejected URL must not overwrite disk');
      strictAssert.deepEqual(runtimeState.appliedConfig, beforeApplied, 'rejected URL must not change applied config');
    }

    for (const baseUrl of [
      '', 'http://127.0.0.1:8080', 'http://192.168.50.23:8080/v1',
      'http://192.168.50.23:8080/api', 'http://192.168.50.23:8080/api/v1',
      'https://example.invalid/proxy', 'http://[::1]:8080/proxy'
    ]) {
      const snapshot = await save(baseUrl);
      strictAssert.equal(snapshot.saved.upstream.baseUrl, baseUrl);
      strictAssert.equal(snapshot.applied.upstream.baseUrl, baseUrl);
      strictAssert.equal(loadRuntimeConfig(dataRoot).upstream.baseUrl, baseUrl);
      strictAssert.deepEqual(snapshot.applied.apiPaths, apiPaths);
      strictAssert.deepEqual(loadRuntimeConfig(dataRoot).apiPaths, apiPaths);
    }

    for (const recoveredBaseUrl of ['http://127.0.0.1:8080/v1', '']) {
      // Older versions could persist a malformed URL; startup and Admin recovery must still work.
      const legacyConfig = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      legacyConfig.upstream.baseUrl = 'not-a-url';
      fs.writeFileSync(configFile, JSON.stringify(legacyConfig), 'utf8');
      runtimeState.appliedConfig = loadRuntimeConfig(dataRoot);
      strictAssert.equal(runtimeState.appliedConfig.upstream.baseUrl, 'not-a-url');
      const timeoutMs = runtimeState.appliedConfig.upstream.timeoutMs + 1;
      const unchangedUrl = await save('not-a-url', timeoutMs);
      strictAssert.equal(unchangedUrl.applied.upstream.baseUrl, 'not-a-url');
      strictAssert.equal(unchangedUrl.applied.upstream.timeoutMs, timeoutMs);
      strictAssert.equal(loadRuntimeConfig(dataRoot).upstream.timeoutMs, timeoutMs);
      const recovered = await save(recoveredBaseUrl);
      strictAssert.equal(recovered.applied.upstream.baseUrl, recoveredBaseUrl);
      strictAssert.equal(loadRuntimeConfig(dataRoot).upstream.baseUrl, recoveredBaseUrl);
    }
    strictAssert.equal(networkRequests, 0, 'saving a URL must not require a reachable server');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (fs.existsSync(configFile)) fs.unlinkSync(configFile);
    fs.rmdirSync(dataRoot);
  }
}

async function checkAdminConnectionDraft(): Promise<void> {
  const { saveRuntimeConfig } = require('../src/config');
  const { createRuntimeState } = require('../src/runtimeState');
  const { saveOpenWebUiToken } = require('../src/secretStore');
  const { registerIpc, __test } = require('../src/ipc');
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-connection-draft-smoke-'));
  const originalFetch = globalThis.fetch;
  const originalEnvToken = process.env.UPSTREAM_BEARER_TOKEN;
  const currentUrl = 'http://127.0.0.1:49201/v1?legacy=1';
  const nextUrl = 'http://127.0.0.1:49202/v1';
  const headers = [];
  try {
    process.env.UPSTREAM_BEARER_TOKEN = 'fixture-env-token';
    fs.mkdirSync(path.join(dataRoot, 'secrets'));
    saveOpenWebUiToken(dataRoot, 'default', 'fixture-current-token');
    const config = saveRuntimeConfig(dataRoot, { upstream: { baseUrl: currentUrl, model: 'current-model', profileId: 'default' } });
    const runtimeState = createRuntimeState(dataRoot, config);
    const handlers = new Map();
    registerIpc({ dataRoot, runtimeState, logFile: '', historyStore: {}, ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) } });
    const event = { senderFrame: { url: __test.trustedRendererUrl() } };
    const list = (payload = undefined) => handlers.get('provider:list-models')(event, payload);
    const save = (baseUrl, model, token) => handlers.get('config:save')(event, {
      config: { ...runtimeState.appliedConfig, upstream: { ...runtimeState.appliedConfig.upstream, baseUrl, model } },
      upstreamConnection: { token }
    });
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const auth = new Headers(init?.headers).get('Authorization');
      if (url.port === '49201') {
        strictAssert.ok(auth === 'Bearer fixture-env-token' || auth === 'Bearer fixture-current-token');
        return Response.json({ data: [{ id: 'current-model' }] });
      }
      if (url.port !== '49202') throw new Error('unexpected_fixture_url');
      headers.push(auth);
      if (auth !== 'Bearer fixture-next-token') return Response.json({ error: { message: 'Unauthorized' } }, { status: 401 });
      return Response.json({ data: [{ id: 'next-model' }] });
    };

    const file = path.join(dataRoot, 'app-config.json');
    const before = fs.readFileSync(file, 'utf8');
    strictAssert.equal((await list()).models[0]?.id, 'current-model', 'applied legacy URLs must retain catalog authentication');
    const denied = await list({ baseUrl: nextUrl, draft: true });
    strictAssert.deepEqual([...new Set(headers)], [null], 'preview must never send the applied token to a different address');
    strictAssert.equal(denied.authRequired, true);
    strictAssert.deepEqual(denied.models, [], 'preview must not offer fallback models');
    const preview = await list({ baseUrl: nextUrl, draft: true, token: 'fixture-next-token' });
    strictAssert.equal(preview.models[0]?.id, 'next-model');
    strictAssert.equal(fs.readFileSync(file, 'utf8'), before, 'preview must not save any config');
    strictAssert.equal(runtimeState.appliedConfig.upstream.baseUrl, currentUrl);
    strictAssert.equal(runtimeState.upstreamToken, 'fixture-env-token');

    const saved = await save(nextUrl, 'next-model', 'fixture-next-token');
    strictAssert.equal(saved.applied.upstream.baseUrl, nextUrl);
    strictAssert.equal(saved.applied.upstream.model, 'next-model');
    strictAssert.equal(runtimeState.upstreamToken, 'fixture-next-token');
    strictAssert.doesNotMatch(fs.readFileSync(file, 'utf8'), /fixture-next-token/);
    strictAssert.equal((await list()).models[0]?.id, 'next-model');
    const publicUrl = 'http://127.0.0.1:49203/v1';
    await handlers.get('config:save')(event, {
      config: {
        ...runtimeState.appliedConfig,
        upstream: { ...runtimeState.appliedConfig.upstream, baseUrl: publicUrl, model: 'public-model', profileId: 'default' }
      }
    });
    strictAssert.equal(runtimeState.upstreamToken, '', 'a tokenless server must not inherit the previous or environment token');

    const renameSync = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === file) throw new Error('fixture_config_write_failed');
      return renameSync(from, to);
    };
    try {
      await strictAssert.rejects(save(nextUrl, 'next-model', 'fixture-replacement-token'), /fixture_config_write_failed/);
    } finally {
      fs.renameSync = renameSync;
    }
    strictAssert.equal(runtimeState.appliedConfig.upstream.baseUrl, publicUrl, 'failed save must retain the applied server');
    strictAssert.equal((await list({ baseUrl: nextUrl, draft: true })).models[0]?.id, 'next-model', 'failed save must retain the destination token');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEnvToken === undefined) delete process.env.UPSTREAM_BEARER_TOKEN;
    else process.env.UPSTREAM_BEARER_TOKEN = originalEnvToken;
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

async function main() {
  await checkConfigSaveUrlValidation();
  await checkAdminConnectionDraft();
  const repoRoot = path.join(__dirname, '..', '..');
  const ipcPath = path.join(repoRoot, 'src', 'ipc.ts');
  const ipcModuleDir = path.join(repoRoot, 'src', 'ipc');
  const preloadPath = path.join(repoRoot, 'preload.ts');
  const ipcText = [
    fs.readFileSync(ipcPath, 'utf8'),
    ...fs.readdirSync(ipcModuleDir)
      .filter((name) => name.endsWith('.ts'))
      .sort()
      .map((name) => fs.readFileSync(path.join(ipcModuleDir, name), 'utf8'))
  ].join('\n');
  const preloadText = fs.readFileSync(preloadPath, 'utf8');

  const handles = collect(/ipcMain\.handle\('([^']+)'/g, ipcText);
  const invokes = collect(/ipcRenderer\.invoke\('([^']+)'/g, preloadText);

  const handleSet = new Set(handles);
  for (const channel of ['agentic:git-history', 'agentic:git-commit', 'job:start-wiki-kb-import',
    'agentic:list-computer-windows', 'agentic:install-computer-use']) {
    assert(handleSet.has(channel) && invokes.includes(channel), `required IPC must be exposed through preload: ${channel}`);
  }
  for (const channel of ['wiki:suggest-split','wiki:add-raw-source','wiki:replace-raw-source','wiki:materialize-raw-source','wiki:cancel-materialize','knowledge:create-from-source','knowledge:save-source']) {
    assert(!handleSet.has(channel) && !invokes.includes(channel), 'retired Source IPC is still exposed: ' + channel);
  }
  assert(handleSet.has('knowledge:prepare-import-snapshot') && invokes.includes('knowledge:prepare-import-snapshot'), 'snapshot preparation must be wired end to end');
  const duplicates = handles.filter((v, i) => handles.indexOf(v) !== i);
  assert(duplicates.length === 0, `duplicate ipc handlers: ${[...new Set(duplicates)].join(', ')}`);

  const missing = invokes.filter((ch) => !handleSet.has(ch));
  for (const channel of ['knowledge:create-wiki-draft', 'knowledge:patch-input', 'knowledge:recheck', 'knowledge:review-history', 'knowledge:preview-archive']) {
    assert(handleSet.has(channel) && invokes.includes(channel), `Wiki editor IPC must be exposed through preload: ${channel}`);
  }
  assert(handleSet.has('agentic:list-composer-skills') && invokes.includes('agentic:list-composer-skills'), 'workspace skill completion must be exposed through preload');
  assert(handleSet.has('agentic:get-execution-log') && invokes.includes('agentic:get-execution-log'), 'full execution records must be available through preload');
  assert(handleSet.has('wiki:reorder-folders') && invokes.includes('wiki:reorder-folders'), 'collection order IPC must be exposed through preload');
  assert(missing.length === 0, `preload invokes missing handlers: ${missing.join(', ')}`);
  assert(ipcText.includes('STREAM_RETURN_PREVIEW_CHARS'), 'streaming chat IPC should cap returned SSE preview');
  assert(!ipcText.includes('let sse ='), 'streaming chat IPC must not accumulate unbounded SSE output');
  assert(ipcText.includes("if (hasPayloadKey(metadataInput, 'rag'))"), 'provider chat IPC should preserve explicit RAG metadata');
  assert(!ipcText.includes('...asObject(metadataInput.rag),\n        enabled: true'), 'provider chat IPC must not force RAG on');
  assert(
    ipcText.includes("ragEnabled: hasPayloadKey(p, 'ragEnabled') ? Boolean(p.ragEnabled) : undefined"),
    'active thread IPC should preserve RAG enabled false'
  );
  assert(ipcText.includes('pauseBackgroundSearchProjectionDrains'), 'manual vector IPC should pause background drains');
  assert(ipcText.includes('resumeBackgroundSearchProjectionDrains'), 'manual vector IPC should resume background drains');
  const appStatusBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('app:get-status'"),
    ipcText.indexOf('  registerSystemIpc({')
  );
  const wikiStatsBlock = ipcText.slice(
    ipcText.indexOf("ipcMain.handle('wiki:stats'"),
    ipcText.indexOf("ipcMain.handle('wiki:list-docs'")
  );
  assert(appStatusBlock.includes('getWikiSearchProjectionHostStatus()'),
    'app status should expose automatic search projection host diagnostics');
  assert(wikiStatsBlock.includes('getWikiSearchProjectionHostStatus()'),
    'Wiki stats should expose automatic search projection host diagnostics');
  assert(!appStatusBlock.includes('vectorDrainHost:'), 'app status must not expose the removed vector drain alias');
  assert(!wikiStatsBlock.includes('vectorDrainHost:'), 'Wiki stats must not expose the removed vector drain alias');
  assert(ipcText.includes('onFinalize: coordination.finalize'), 'managed vector workers should resume background drains on every final status');
  const retrySearchBlock = ipcText.slice(
    ipcText.indexOf('const retryWikiSearchSyncHandler'),
    ipcText.indexOf('const rebuildWikiSearchIndexHandler')
  );
  const rebuildSearchBlock = ipcText.slice(
    ipcText.indexOf('const rebuildWikiSearchIndexHandler'),
    ipcText.indexOf('async function claimSearchWorker')
  );
  const sharedManagedSearchBlock = ipcText.slice(
    ipcText.indexOf('async function claimSearchWorker'),
    ipcText.indexOf('const startWikiSearchDrainHandler')
  );
  const managedDrainBlock = ipcText.slice(
    ipcText.indexOf('const startWikiSearchDrainHandler'),
    ipcText.indexOf('const startWikiSearchRebuildHandler')
  );
  const managedRebuildBlock = ipcText.slice(
    ipcText.indexOf('const startWikiSearchRebuildHandler'),
    ipcText.indexOf("ipcMain.handle('job:start-wiki-search-optimize'")
  );
  assert(retrySearchBlock.includes('searchProjectionWorkerCoordinator.run('), 'direct search sync retry should claim the shared worker coordinator');
  assert(rebuildSearchBlock.includes('searchProjectionWorkerCoordinator.run('), 'direct search index rebuild should claim the shared worker coordinator');
  for (const block of [managedDrainBlock, managedRebuildBlock]) {
    assert(block.includes('claimSearchWorker('), 'each managed search job must claim the shared coordinator');
    assert(block.includes('startSearchWorkerJob(coordination,'), 'each managed search job must use the projection process');
  }
  assert(sharedManagedSearchBlock.includes('searchProjectionWorkerCoordinator.begin()'), 'managed search jobs must own the coordinator');
  assert(sharedManagedSearchBlock.includes('startWorker: startWikiSearchProjectionProcess'), 'managed search jobs must run in the utility process');
  assert(managedDrainBlock.includes("mode: 'drain'"), 'Admin drain must continue through every pending projection phase');
  assert(ipcText.includes('runWikiSearchProjectionProcess'),
    'direct search maintenance should delegate to the utility process host');
  assert(!ipcText.includes("startWorker('wikiVectorSyncWorker.js'"),
    'search maintenance must not use an Electron main-process worker thread');
  assert(managedRebuildBlock.includes('executionMode: jobPayload.executionMode'),
    'managed rebuild should forward the balanced/throughput execution mode');
  assert(ipcText.includes("ipcMain.handle('wiki:retry-search-sync', retryWikiSearchSyncHandler)"), 'search sync IPC missing');
  assert(ipcText.includes("ipcMain.handle('wiki:rebuild-search-index', rebuildWikiSearchIndexHandler)"), 'search rebuild IPC missing');
  assert(!ipcText.includes('wiki:retry-vector-sync'), 'legacy vector retry IPC alias must be removed');
  assert(!ipcText.includes('wiki:rebuild-vector-index'), 'legacy vector rebuild IPC alias must be removed');
  assert(
    ipcText.includes('const ipcMain = createTrustedIpcMain(ipcMainDelegate'),
    'registerIpc should route every handler through the trusted sender wrapper'
  );
  assert(ipcText.includes("const documentInput = asObject(p.document);"), 'change-set apply IPC should parse a document override object');
  assert(ipcText.includes("itemId: asString(documentInput, 'itemId', '', 256).trim()"), 'change-set apply IPC should limit edited itemId');
  assert(ipcText.includes("title: asString(documentInput, 'title', '', 512).trim()"), 'change-set apply IPC should limit edited title');
  assert(ipcText.includes("summary: asString(documentInput, 'summary', '', 4096)"), 'change-set apply IPC should limit edited summary');
  assert(ipcText.includes("tags: asStringArray(documentInput, 'tags', 32, 128) || []"), 'change-set apply IPC should limit edited tags');
  assert(ipcText.includes("bodyMarkdown: asString(documentInput, 'bodyMarkdown', '', 2 * 1024 * 1024)"), 'change-set apply IPC should limit edited body');
  assert(!ipcText.includes('acceptedOmissionUnitIds: asStringArray(p,'), 'change-set apply IPC must not expose omission acceptance');

  const ipcModule = require(path.join(__dirname, '..', 'src', 'ipc.js'));
  const ipcTest = ipcModule?.__test;
  assert(typeof ipcTest?.createSearchProjectionWorkerCoordinator === 'function', 'vector worker coordinator test hook missing');
  assert(typeof ipcTest?.createTrustedIpcMain === 'function', 'trusted IPC wrapper test hook missing');
  assert(typeof ipcTest?.trustedRendererUrl === 'function', 'trusted renderer URL test hook missing');
  assert(typeof ipcTest?.agenticStreamErrorDetails === 'function', 'Agentic stream error detail test hook missing');
  assert(typeof ipcTest?.createAgenticStreamErrorEvent === 'function', 'Agentic stream error event test hook missing');

  const applyHandlers = new Map();
  let capturedApply = null;
  ipcModule.registerIpc({
    runtimeState: { appliedConfig: {} },
    providerKey: '',
    dataRoot: path.join(repoRoot, '.smoke-ipc-contract-data'),
    logFile: '',
    historyStore: {},
    ipcMainDelegate: {
      handle(channel, handler) {
        assert(!applyHandlers.has(channel), `duplicate registered handler: ${channel}`);
        applyHandlers.set(channel, handler);
      }
    },
    wikiApplyChangeSet: (_dataRoot, payload) => {
      capturedApply = payload;
      return { ok: true };
    }
  });
  const eventSubscriptionCount = checkPreloadBridge(applyHandlers);
  for (const [channel, handler] of applyHandlers) {
    await strictAssert.rejects(
      async () => handler({ senderFrame: { url: 'https://example.test/' } }, {}),
      { message: 'ipc_sender_not_trusted' },
      channel
    );
  }
  const applyHandler = applyHandlers.get('wiki:apply-change-set');
  assert(typeof applyHandler === 'function', 'change-set apply IPC handler missing');
  const documentBody = 'x'.repeat(2 * 1024 * 1024);
  await applyHandler({ senderFrame: { url: ipcTest.trustedRendererUrl() } }, {
    changeSetId: 'change-set-smoke',
    reviewNote: 'review note',
    acceptedOmissionUnitIds: ['must-not-reach-store'],
    document: {
      itemId: 'item-smoke',
      title: 'Reviewed title',
      summary: 'Reviewed summary',
      tags: Array.from({ length: 40 }, () => 't'.repeat(129)),
      bodyMarkdown: documentBody,
      path: 'wiki/unsafe-retarget.md',
      targetPath: 'wiki/unsafe-retarget.md',
      claims: [{ claimId: 'unapproved' }],
      evidence: [{ evidenceId: 'unapproved' }],
      sourceLinks: [{ sourcePath: 'raw/unsafe.md' }],
      changeType: 'delete'
    }
  });
  assert(capturedApply?.changeSetId === 'change-set-smoke', 'change-set apply IPC should preserve the change-set ID');
  assert(capturedApply?.reviewNote === 'review note', 'change-set apply IPC should preserve the bounded review note');
  assert(!Object.prototype.hasOwnProperty.call(capturedApply || {}, 'acceptedOmissionUnitIds'), 'change-set apply IPC must drop omission acceptance');
  assert(
    JSON.stringify(Object.keys(capturedApply?.document || {}).sort()) === JSON.stringify(['bodyMarkdown', 'itemId', 'summary', 'tags', 'title']),
    'change-set apply IPC should only pass approved edited document fields'
  );
  assert(capturedApply?.document?.bodyMarkdown.length === 2 * 1024 * 1024, 'change-set apply IPC should allow a 2 MiB edited body');
  assert(capturedApply?.document?.tags.length === 32 && capturedApply.document.tags.every((tag) => tag.length === 128), 'change-set apply IPC should bound edited tags');
  let oversizedTitleRejected = false;
  try {
    await applyHandler({ senderFrame: { url: ipcTest.trustedRendererUrl() } }, {
      changeSetId: 'change-set-smoke',
      document: { itemId: 'item-smoke', title: 'x'.repeat(513), bodyMarkdown: '# Body' }
    });
  } catch (err) {
    oversizedTitleRejected = err?.message === 'invalid_payload:title_too_long';
  }
  assert(oversizedTitleRejected, 'change-set apply IPC should reject an edited title over 512 characters');
  let oversizedItemIdRejected = false;
  try {
    await applyHandler({ senderFrame: { url: ipcTest.trustedRendererUrl() } }, {
      changeSetId: 'change-set-smoke',
      document: { itemId: 'x'.repeat(257), bodyMarkdown: '# Body' }
    });
  } catch (err) {
    oversizedItemIdRejected = err?.message === 'invalid_payload:itemId_too_long';
  }
  assert(oversizedItemIdRejected, 'change-set apply IPC should reject an edited item ID over 256 characters');
  let oversizedSummaryRejected = false;
  try {
    await applyHandler({ senderFrame: { url: ipcTest.trustedRendererUrl() } }, {
      changeSetId: 'change-set-smoke',
      document: { itemId: 'item-smoke', summary: 'x'.repeat(4097), bodyMarkdown: '# Body' }
    });
  } catch (err) {
    oversizedSummaryRejected = err?.message === 'invalid_payload:summary_too_long';
  }
  assert(oversizedSummaryRejected, 'change-set apply IPC should reject an edited summary over 4096 characters');
  let oversizedBodyRejected = false;
  try {
    await applyHandler({ senderFrame: { url: ipcTest.trustedRendererUrl() } }, {
      changeSetId: 'change-set-smoke',
      document: { itemId: 'item-smoke', bodyMarkdown: 'x'.repeat((2 * 1024 * 1024) + 1) }
    });
  } catch (err) {
    oversizedBodyRejected = err?.message === 'invalid_payload:bodyMarkdown_too_long';
  }
  assert(oversizedBodyRejected, 'change-set apply IPC should reject an edited body over 2 MiB');
  let oversizedNoteRejected = false;
  try {
    await applyHandler({ senderFrame: { url: ipcTest.trustedRendererUrl() } }, {
      changeSetId: 'change-set-smoke',
      reviewNote: 'x'.repeat(4097)
    });
  } catch (err) {
    oversizedNoteRejected = err?.message === 'invalid_payload:reviewNote_too_long';
  }
  assert(oversizedNoteRejected, 'change-set apply IPC should retain the review note limit');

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
  const vectorCoordinator = ipcTest.createSearchProjectionWorkerCoordinator({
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
    directWhileManagedRejected = err?.code === 'search_projection_worker_busy' && err?.message === 'search_projection_worker_busy';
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
    managedWhileDirectRejected = err?.code === 'search_projection_worker_busy' && err?.message === 'search_projection_worker_busy';
  }
  assert(managedWhileDirectRejected, 'managed vector work must be rejected while direct vector work owns the coordinator');
  releaseManualTask();
  assert(await directTask === 'manual-complete', 'direct vector work should complete after its gate is released');
  const nextCoordination = await vectorCoordinator.begin();
  nextCoordination.finalize();
  assert(
    coordinationEvents.filter((event) => event.startsWith('pause:')).length ===
      coordinationEvents.filter((event) => event.startsWith('resume:')).length,
    'every search projection coordinator claim attempt should balance background drain pause and resume'
  );

  console.log(
    JSON.stringify({
      ok: true,
      handle_count: handles.length,
      invoke_count: invokes.length,
      event_subscription_count: eventSubscriptionCount,
      registered_count: applyHandlers.size,
      trusted_sender_boundary: true,
      config_save_url_validation: true,
      search_projection_coordination: true
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
