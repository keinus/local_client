/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');
const {
  assert,
  findFreePort,
  configureIsolatedApp,
  waitForDebugger,
  pickPageTarget,
  waitForEvaluation,
  CdpClient
} = require('./cdp-smoke-utils');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');
const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');

const rootDir = path.resolve(__dirname, '..', '..');

function killElectron(child) {
  if (!child || child.killed || child.exitCode != null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

function waitForExit(child, timeoutMs = 120000) {
  if (child.exitCode != null) return Promise.resolve({ code: child.exitCode, signal: child.signalCode || '' });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('electron_exit_timeout')), timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal: signal || '' });
    });
  });
}

function withTimeout(promise, timeoutMs, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label}_timeout`)), timeoutMs);
      timer.unref?.();
    })
  ]);
}

async function main() {
  const port = await findFreePort();
  const portableDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-graceful-embedding-shutdown-'));
  const env = {
    ...process.env,
    PORTABLE_EXECUTABLE_DIR: portableDir,
    PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE: '1',
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    LOCAL_RAG_TRANSFORMERS_MODEL_PATH: path.join(rootDir, 'resources', 'models', 'transformers')
  };
  const dataRoot = resolveDataRoot({ env });
  ensureDataLayout(dataRoot);
  await configureIsolatedApp(dataRoot);
  const config = loadRuntimeConfig(dataRoot);
  config.wiki.semanticSearchEnabled = true;
  config.wiki.embeddingProvider = 'local_transformers';
  config.wiki.embeddingModel = 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX';
  config.wiki.embeddingDimensions = 384;
  config.wiki.embeddingDevice = 'cpu';
  config.wiki.embeddingDtype = 'q8';
  config.wiki.embeddingTimeoutMs = 120000;
  config.wiki.databaseMode = 'file';
  config.wiki.searchSyncMode = 'manual';
  saveRuntimeConfig(dataRoot, config);

  const packagedExecutable = String(process.env.LOCAL_CLIENT_SMOKE_EXECUTABLE || '').trim();
  if (packagedExecutable) delete env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  const executable = packagedExecutable || electronPath;
  const launchArgs = [`--remote-debugging-port=${port}`, ...(packagedExecutable ? [] : ['.'])];
  const child = spawn(executable, launchArgs, {
    cwd: packagedExecutable ? path.dirname(executable) : rootDir,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const exitPromise = waitForExit(child);
  let stderr = '';
  let networkServiceRestarted = false;
  child.stderr?.on('data', (chunk) => {
    stderr = `${stderr}${String(chunk || '')}`.slice(-12000);
    if (stderr.includes('Network service crashed or was terminated')) networkServiceRestarted = true;
  });

  let client = null;
  let overlayState: any = null;
  const screenshotPath = String(process.env.LOCAL_CLIENT_SMOKE_SCREENSHOT || '').trim();
  try {
    await Promise.race([
      waitForDebugger(port, 45000),
      exitPromise.then((result: any) => {
        throw new Error(`electron_exited_before_debugger:${JSON.stringify(result)}`);
      })
    ]);
    const page = await pickPageTarget(port, 45000);
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Runtime.enable');
    await waitForEvaluation(client, `document.readyState === 'complete' && typeof window.appApi?.wikiPrewarmEmbedding === 'function' && Boolean(document.getElementById('shutdownOverlay'))`);
    const warmResult: any = await withTimeout(
      client.evaluate(`window.appApi.wikiPrewarmEmbedding({ force: true, timeoutMs: 120000 })`),
      130000,
      'cpu_embedding_prewarm'
    );
    assert(warmResult?.ok === true && warmResult?.warmed === true, `CPU Q8 prewarm should succeed before shutdown: ${JSON.stringify(warmResult)}`);
    assert(warmResult?.runtimeStatus?.runtimeDevice === 'cpu', `shutdown smoke must exercise CPU embedding: ${JSON.stringify(warmResult)}`);
    const started: any = await withTimeout(client.evaluate(`(() => {
      window.__embeddingShutdownSmoke = { startedAt: Date.now(), error: '' };
      window.appApi.wikiPrewarmEmbedding({ force: true, timeoutMs: 120000 })
        .then((result) => { window.__embeddingShutdownSmoke.result = result; })
        .catch((error) => { window.__embeddingShutdownSmoke.error = String(error?.message || error || ''); });
      setTimeout(() => { void window.appApi.requestShutdown(); }, 0);
      return {
        api: typeof window.appApi?.wikiPrewarmEmbedding,
        shutdownApi: typeof window.appApi?.requestShutdown,
        overlay: Boolean(document.getElementById('shutdownOverlay'))
      };
    })()`), 10000, 'shutdown_trigger');
    assert(started?.api === 'function' && started?.shutdownApi === 'function' && started?.overlay === true, `shutdown smoke prerequisites missing: ${JSON.stringify(started)}`);
    overlayState = await waitForEvaluation(client, `(() => {
      const overlay = document.getElementById('shutdownOverlay');
      const progress = document.getElementById('shutdownProgress');
      if (!overlay || overlay.hidden || !Number(progress?.getAttribute('aria-valuenow'))) return false;
      return {
        visible: Boolean(overlay && !overlay.hidden),
        phase: String(overlay?.dataset?.phase || ''),
        title: String(document.getElementById('shutdownTitle')?.textContent || ''),
        status: String(document.getElementById('shutdownStatus')?.textContent || ''),
        progress: Number(progress?.getAttribute('aria-valuenow') || 0)
      };
    })()`, 5000);
    assert(overlayState?.visible === true, `shutdown progress overlay should be visible: ${JSON.stringify(overlayState)}`);
    assert(Number(overlayState?.progress || 0) > 0, `shutdown progress should advance: ${JSON.stringify(overlayState)}`);
    if (screenshotPath) {
      const screenshot: any = await withTimeout(
        client.send('Page.captureScreenshot', { format: 'png' }),
        5000,
        'shutdown_screenshot'
      );
      fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
    }
    const result: any = await exitPromise;
    assert(result.code === 0, `Electron parent must exit cleanly after embedding cleanup: ${JSON.stringify(result)}\n${stderr}`);
    let bundledDocs;
    if (packagedExecutable) {
      assert(!networkServiceRestarted, 'Chromium network service restarted during packaged startup');
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(path.join(dataRoot, 'llm_wiki.sqlite'), { readOnly: true });
      try {
        bundledDocs = db.prepare("SELECT count(*) AS n FROM wiki_docs WHERE layer='wiki' AND status='active'").get().n;
        assert(bundledDocs >= 10920, 'packaged KB incomplete: ' + bundledDocs);
      } finally {
        db.close();
      }
    }
    console.log(JSON.stringify({
      ok: true,
      bundledDocs,
      packaged: Boolean(packagedExecutable),
      exit: result,
      overlay: overlayState,
      screenshotPath
    }));
  } catch (err) {
    console.error(`SMOKE FAIL: ${err.message}`);
    if (stderr) console.error(stderr);
    process.exitCode = 1;
  } finally {
    client?.close();
    killElectron(child);
  }
}

const smokeKeepAlive = setInterval(() => {}, 1000);
main().finally(() => clearInterval(smokeKeepAlive));
