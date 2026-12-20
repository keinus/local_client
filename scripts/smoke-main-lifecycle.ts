/* eslint-disable no-console */
const Module = require('node:module');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function waitFor(predicate, timeoutMs = 2000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('wait_timeout');
}

function loadMainTestHooks() {
  const originalLoad = Module._load;
  const pendingReady = new Promise(() => {});
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: {
          whenReady: () => pendingReady,
          on: () => {},
          quit: () => {}
        },
        BrowserWindow: {},
        shell: {},
        dialog: {},
        Menu: {},
        screen: {}
      };
    }
    return originalLoad.apply(this, [request, parent, isMain]);
  };
  try {
    return require(path.join(__dirname, '..', 'main.js')).__test;
  } finally {
    Module._load = originalLoad;
  }
}

async function main() {
  const hooks = loadMainTestHooks();
  const mcp = { enabled: true, servers: [{ id: 'local', enabled: true }] };
  const config = { agentic: { mcp }, rag: { mcpSearchEnabled: false } };
  const deferred = () => hooks.startMcpHost(config, (_, options) => options.deferStart);
  assert(deferred() === false, 'active MCP servers must start even without Chat RAG search');
  mcp.enabled = false;
  assert(deferred() === true, 'disabled MCP must not start');
  mcp.enabled = true;
  mcp.servers[0].enabled = false;
  assert(deferred() === true, 'disabled servers must not start a host');
  assert(typeof hooks?.createBeforeQuitHandler === 'function', 'before-quit lifecycle test hook missing');
  assert(typeof hooks?.initialWindowBounds === 'function', 'window bounds test hook missing');
  assert(typeof hooks?.loadRendererFile === 'function', 'renderer load test hook missing');
  assert(typeof hooks?.normalizeExternalOrigin === 'function', 'external origin test hook missing');
  assert(typeof hooks?.openExternalSafely === 'function', 'external launch test hook missing');
  assert(typeof hooks?.shouldShowRendererLoadFailure === 'function', 'renderer failure classification hook missing');

  assert(hooks.normalizeExternalOrigin('https://Example.com/path') === 'https://example.com', 'external origin should discard path and normalize host casing');
  assert(hooks.normalizeExternalOrigin('https://example.com:443/') === 'https://example.com', 'external origin should normalize default ports');
  assert(hooks.normalizeExternalOrigin('data:text/html,blocked') === '', 'non-http external origins must be rejected');

  const normalBounds = hooks.initialWindowBounds({ width: 1440, height: 852 });
  assert(normalBounds.width === 1440 && normalBounds.height === 852, 'initial window should clamp to work area');
  assert(normalBounds.minWidth === 360 && normalBounds.minHeight === 700, 'window must resize to the mobile Agentic layout');
  const smallBounds = hooks.initialWindowBounds({ width: 800, height: 600 });
  assert(smallBounds.width === 800 && smallBounds.height === 600, 'small work area should remain usable');
  assert(smallBounds.minWidth === 360 && smallBounds.minHeight === 600, 'minimum size must not exceed a small work area');
  assert(hooks.initialWindowBounds({ width: 320, height: 560 }).minWidth === 320, 'minimum width must fit narrow displays');

  const externalErrors: string[] = [];
  const externalOpened = await hooks.openExternalSafely({
    openExternal: async () => {
      throw new Error('shell_execute_blocked');
    }
  }, 'https://example.test', (err) => externalErrors.push(err?.message || String(err)));
  assert(externalOpened === false, 'external launch failure should return false');
  assert(externalErrors.join(',') === 'shell_execute_blocked', 'external launch failure should be reported once');

  const rendererLoadErrors: string[] = [];
  const rendererLoaded = await hooks.loadRendererFile({
    loadFile: async () => {
      throw new Error('renderer_missing');
    }
  }, 'missing.html', (err) => rendererLoadErrors.push(err?.message || String(err)));
  assert(rendererLoaded === false, 'renderer load failure should return false');
  assert(rendererLoadErrors.join(',') === 'renderer_missing', 'renderer load failure should reach diagnostics');
  assert(hooks.shouldShowRendererLoadFailure(-3, true) === false, 'ERR_ABORTED should remain non-fatal');
  assert(hooks.shouldShowRendererLoadFailure(-2, true) === true, 'real main-frame load failures should remain fatal');
  assert(hooks.shouldShowRendererLoadFailure(-2, false) === false, 'subframe load failures should not replace the main renderer');

  const calls = [];
  let releaseProviderClose;
  const providerClose = new Promise((resolve) => {
    releaseProviderClose = resolve;
  });
  let quitCount = 0;
  const exitCodes: number[] = [];
  const progress: any[] = [];
  const handler = hooks.createBeforeQuitHandler({
    appRef: {
      quit: () => {
        calls.push('quit');
        quitCount += 1;
      },
      exit: (code) => {
        calls.push(`exit:${code}`);
        exitCodes.push(code);
      }
    },
    getChatService: () => ({ id: 'provider' }),
    getIpcLifecycle: () => ({ id: 'ipc' }),
    closeIpcLifecycleFn: async (lifecycle) => {
      assert(lifecycle?.id === 'ipc', 'shutdown should close the active IPC lifecycle');
      calls.push('ipc');
    },
    closeChatServiceFn: async (server) => {
      assert(server?.id === 'provider', 'shutdown should close the active provider server');
      calls.push('provider:start');
      await providerClose;
      calls.push('provider:done');
    },
    closeMcpProcessHostFn: async () => {
      calls.push('mcp');
    },
    closeWikiSearchProjectionHostFn: async () => {
      calls.push('search-projection');
    },
    closeEmbeddingHostFn: async (options) => {
      calls.push('embedding');
      options?.onProgress?.({ phase: 'waiting_for_embedding', active: true });
    },
    closeWikiSearchDbsFn: async () => calls.push('lance-search'),
    closeAllAppDbsFn: () => calls.push('sqlite'),
    onProgress: (row) => progress.push(row),
    onError: () => calls.push('error')
  });

  let firstPrevented = 0;
  handler({ preventDefault: () => { firstPrevented += 1; } });
  let secondPrevented = 0;
  handler({ preventDefault: () => { secondPrevented += 1; } });
  await waitFor(() => calls.includes('provider:start'));
  assert(firstPrevented === 1, 'first quit request must be prevented during cleanup');
  assert(secondPrevented === 1, 'repeated quit request must remain prevented during cleanup');
  assert(
    calls.join(',') === 'ipc,provider:start',
    'resource hosts should remain available until the provider has stopped'
  );

  releaseProviderClose();
  await waitFor(() => exitCodes.length === 1);
  assert(
    calls.join(',') === 'ipc,provider:start,provider:done,mcp,search-projection,embedding,lance-search,sqlite,exit:0',
    `shutdown order mismatch: ${calls.join(',')}`
  );
  assert(progress[0]?.phase === 'starting', `shutdown should publish its initial phase: ${JSON.stringify(progress)}`);
  assert(progress.some((row) => row.phase === 'stopping_search_projection'),
    `shutdown should publish search projection process cleanup: ${JSON.stringify(progress)}`);
  assert(progress.some((row) => row.phase === 'stopping_mcp'),
    `shutdown should publish MCP process cleanup: ${JSON.stringify(progress)}`);
  assert(progress.some((row) => row.phase === 'waiting_for_embedding'), `embedding wait progress should be forwarded: ${JSON.stringify(progress)}`);
  assert(progress.at(-1)?.phase === 'complete', `shutdown should publish completion: ${JSON.stringify(progress)}`);

  let finalPrevented = 0;
  handler({ preventDefault: () => { finalPrevented += 1; } });
  assert(finalPrevented === 0, 'a completed shutdown must not prevent final termination');
  assert(exitCodes.length === 1 && exitCodes[0] === 0, 'final shutdown must exit immediately with a success code');
  assert(quitCount === 0, 'final shutdown must not re-enter renderer beforeunload through app.quit');

  console.log(JSON.stringify({ ok: true, calls, normalBounds, smallBounds }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
