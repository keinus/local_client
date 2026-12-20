const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { app, BrowserWindow, shell, dialog, Menu, screen } = require('electron');
const { resolveDataRoot, assertInstallDirWritable, ensureDataLayout } = require('./src/paths');
const { loadRuntimeConfig } = require('./src/config');
const { createLogger } = require('./src/logger');
const { registerIpc } = require('./src/ipc');
const { createChatService } = require('./src/chatService');
const { installCodexGeneration } = require('./src/codexGeneration');
const { createSshConnectionController } = require('./src/agentic/ssh/sshConnectionController');
const { createWorkspaceMemoryService } = require('./src/agentic/workspaceMemoryService');
const { createHistoryStore } = require('./src/historyStore');
const { createRuntimeState } = require('./src/runtimeState');
const { appDbPath, closeAllAppDbs, initializeAppDb } = require('./src/sqliteDb');
const { initWiki } = require('./src/wikiStore');
const { installWikiSeed } = require('./src/wikiSeed');
const { closeWikiSearchDbs } = require('./src/wikiSearchStore');
const { installEmbeddingHost, closeEmbeddingHost, prewarmEmbeddingHost } = require('./src/embeddingHost');
const {
  installWikiSearchProjectionHost,
  closeWikiSearchProjectionHost
} = require('./src/wikiSearchProjectionHost');
const { createMcpProcessHost } = require('./src/mcpProcessHost');
const { isMcpEnabled } = require('./src/agentic/mcpManager');

let chatService;
let ipcLifecycle: any = null;
let mcpProcessHost: any = null;
let quitRequestHandler: any = null;
const allowMultipleInstancesForSmoke = process.env.PRIVATE_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE === '1';
if (allowMultipleInstancesForSmoke) {
  app.setPath('userData', path.join(resolveDataRoot(), 'electron-user-data'));
}
const singleInstanceLockAcquired = allowMultipleInstancesForSmoke || typeof app.requestSingleInstanceLock !== 'function' || app.requestSingleInstanceLock();

if (!singleInstanceLockAcquired) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

function normalizeExternalOrigin(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin.toLowerCase();
  } catch {
    return '';
  }
}

const ALLOWED_EXTERNAL_ORIGINS = new Set(
  String(process.env.ALLOWED_EXTERNAL_ORIGINS || '')
    .split(',')
    .map(normalizeExternalOrigin)
    .filter(Boolean)
);

const APP_DISPLAY_NAME = '개인 기록';
const OPEN_SOURCE_LICENSE_NOTICE_PATH = path.join(__dirname, 'open-source-licenses.txt');

function initialWindowBounds(workAreaSize: any = {}) {
  const availableWidth = Math.max(1, Math.floor(Number(workAreaSize.width) || 1500));
  const availableHeight = Math.max(1, Math.floor(Number(workAreaSize.height) || 1000));
  const width = Math.min(1500, availableWidth);
  const height = Math.min(1000, availableHeight);
  return {
    width,
    height,
    minWidth: Math.min(360, width),
    minHeight: Math.min(700, height)
  };
}

async function openExternalSafely(shellRef, url, onError = (_err: any) => {}) {
  try {
    await shellRef.openExternal(url);
    return true;
  } catch (err) {
    try {
      onError(err);
    } catch {
      // External launch failures must never become a main-process rejection.
    }
    return false;
  }
}

async function loadRendererFile(win, filePath, onError = (_err: any) => {}) {
  try {
    await win.loadFile(filePath);
    return true;
  } catch (err) {
    try {
      onError(err);
    } catch {
      // The original load rejection is already handled even if diagnostics fail.
    }
    return false;
  }
}

function shouldShowRendererLoadFailure(errorCode, isMainFrame) {
  return isMainFrame === true && Number(errorCode) !== -3;
}

async function closeChatService(service) {
  await service?.closeAsync();
}

function createBeforeQuitHandler({
  appRef,
  getChatService,
  closeChatServiceFn,
  getIpcLifecycle = () => null,
  closeIpcLifecycleFn = async (lifecycle) => lifecycle?.beginShutdown?.(),
  closeMcpProcessHostFn = async () => {},
  closeWikiSearchProjectionHostFn,
  closeEmbeddingHostFn,
  closeWikiSearchDbsFn = async () => {},
  closeAllAppDbsFn,
  minimumVisibleMs = 0,
  onProgress = (_progress: any) => {},
  onError = (_errors: any[]) => {}
}) {
  let state = 'idle';
  const emitProgress = (progress) => {
    try {
      onProgress(progress);
    } catch {
      // A renderer can disappear during shutdown; cleanup must continue.
    }
  };
  return function handleBeforeQuit(event) {
    if (state === 'complete') return;
    event.preventDefault();
    if (state === 'in_progress') return;
    state = 'in_progress';
    void (async () => {
      const startedAt = Date.now();
      const errors: any[] = [];
      const runStep = async (phase, step) => {
        emitProgress({ phase, elapsedMs: Date.now() - startedAt });
        try {
          await step();
        } catch (err) {
          errors.push(err);
        }
      };
      emitProgress({ phase: 'starting', elapsedMs: 0 });
      await runStep('canceling_jobs', () => closeIpcLifecycleFn(getIpcLifecycle()));
      emitProgress({ phase: 'stopping_chat', elapsedMs: Date.now() - startedAt });
      let chatClosePromise;
      try {
        chatClosePromise = Promise.resolve(closeChatServiceFn(getChatService()))
          .catch((err) => errors.push(err));
      } catch (err) {
        errors.push(err);
        chatClosePromise = Promise.resolve();
      }
      await chatClosePromise;
      await runStep('stopping_mcp', () => closeMcpProcessHostFn());
      await runStep('stopping_search_projection', () => closeWikiSearchProjectionHostFn());
      await runStep('stopping_embedding', () => closeEmbeddingHostFn({
        onProgress: (progress) => emitProgress({
          ...progress,
          elapsedMs: Date.now() - startedAt
        })
      }));
      await runStep('closing_search_storage', () => closeWikiSearchDbsFn());
      await runStep('closing_database', () => closeAllAppDbsFn());
      const remainingVisibleMs = Math.max(0, Number(minimumVisibleMs || 0) - (Date.now() - startedAt));
      if (remainingVisibleMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, remainingVisibleMs));
      }
      if (errors.length) {
        try {
          onError(errors);
        } catch {
          // Shutdown must still reach final termination if diagnostics cannot be written.
        }
      }
      state = 'complete';
      emitProgress({ phase: 'complete', elapsedMs: Date.now() - startedAt, errorCount: errors.length });
      appRef.exit(0);
    })();
  };
}

function broadcastShutdownProgress(progress) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    try {
      win.webContents.send('app:shutdown-progress', progress);
    } catch {
      // The final window may close between enumeration and send.
    }
  }
}

function showAboutDialog(ownerWindow = null) {
  const detail = [
    `Version: ${app.getVersion()}`,
    `Electron: ${process.versions.electron || 'unknown'}`,
    `Chrome: ${process.versions.chrome || 'unknown'}`,
    `Node.js: ${process.versions.node || 'unknown'}`,
    `Platform: ${process.platform} ${process.arch}`,
    `Data path: ${resolveDataRoot()}`
  ].join('\n');

  const options = {
    type: 'info',
    buttons: ['OK'],
    defaultId: 0,
    title: `About ${APP_DISPLAY_NAME}`,
    message: APP_DISPLAY_NAME,
    detail,
    noLink: true
  };

  if (ownerWindow && !ownerWindow.isDestroyed()) {
    dialog.showMessageBox(ownerWindow, options);
    return;
  }
  dialog.showMessageBox(options);
}

function readOpenSourceLicenseNotice() {
  try {
    return fs.readFileSync(OPEN_SOURCE_LICENSE_NOTICE_PATH, 'utf8');
  } catch {
    return [
      'License notice file was not found.',
      '',
      `Expected path: ${OPEN_SOURCE_LICENSE_NOTICE_PATH}`,
      'Run npm run build:licenses or npm run build to regenerate the open-source license notice.'
    ].join('\n');
  }
}

function showOpenSourceLicensesDialog(ownerWindow = null) {
  const options = {
    type: 'info',
    buttons: ['OK'],
    defaultId: 0,
    title: 'Open Source Licenses',
    message: 'Open Source Licenses',
    detail: readOpenSourceLicenseNotice(),
    noLink: true
  };

  if (ownerWindow && !ownerWindow.isDestroyed()) {
    dialog.showMessageBox(ownerWindow, options);
    return;
  }
  dialog.showMessageBox(options);
}

function installApplicationMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [{
          label: app.getName(),
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        }]
      : []),
    {
      label: 'File',
      submenu: [
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'delete' },
        { type: 'separator' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        ...(isMac
          ? [
              { role: 'zoom' },
              { type: 'separator' },
              { role: 'front' }
            ]
          : [{ role: 'close' }])
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: `About ${APP_DISPLAY_NAME}`,
          click: (_menuItem, browserWindow) => {
            showAboutDialog(browserWindow || BrowserWindow.getFocusedWindow());
          }
        },
        { type: 'separator' },
        {
          label: 'Open Source Licenses',
          click: (_menuItem, browserWindow) => {
            showOpenSourceLicensesDialog(browserWindow || BrowserWindow.getFocusedWindow());
          }
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function writeBootstrapError(dataRoot, err) {
  const message = `[${new Date().toISOString()}] bootstrap_error ${err && err.stack ? err.stack : String(err)}\n`;
  try {
    const logDir = path.join(dataRoot, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'bootstrap-error.log'), message, 'utf8');
  } catch {
    // Ignore secondary logging failures and still surface stderr.
  }
  process.stderr.write(message);
}

function appendRendererDiagnostic(dataRoot, line) {
  const message = `[${new Date().toISOString()}] ${line}\n`;
  try {
    const logDir = path.join(dataRoot, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'renderer-diagnostics.log'), message, 'utf8');
  } catch {
    // Renderer diagnostics must never interrupt startup.
  }
  process.stderr.write(message);
}

function compactError(err) {
  if (!err) return '';
  const message = err && err.stack ? err.stack : String(err && err.message ? err.message : err);
  return String(message || '').replace(/\s+/g, ' ').slice(0, 1200);
}

function fileProbe(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return `${filePath} exists=true size=${stat.size}`;
  } catch (err) {
    return `${filePath} exists=false error=${compactError(err)}`;
  }
}

let rendererPayloadCache: any = null;

function decodeRendererPayloadAsset(asset) {
  if (!asset || asset.encoding !== 'gzip-base64' || !asset.data) {
    throw new Error(`invalid_renderer_payload_asset:${asset?.name || 'unknown'}`);
  }
  const text = zlib.gunzipSync(Buffer.from(String(asset.data || ''), 'base64')).toString('utf8');
  const expectedSha = String(asset.sha256 || '').trim();
  if (expectedSha) {
    const actualSha = require('node:crypto').createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
    if (actualSha !== expectedSha) {
      throw new Error(`renderer_payload_hash_mismatch:${asset.name || 'unknown'}`);
    }
  }
  return text;
}

function loadRendererPayload() {
  if (rendererPayloadCache) return rendererPayloadCache;
  const payloadPath = path.join(__dirname, 'renderer', 'renderer.payload');
  const payload = JSON.parse(fs.readFileSync(payloadPath, 'utf8'));
  const assets = payload && payload.assets && typeof payload.assets === 'object' ? payload.assets : {};
  rendererPayloadCache = {
    payloadPath,
    styles: decodeRendererPayloadAsset(assets.styles),
    scripts: [
      {
        name: 'chat-markdown-viewer',
        code: decodeRendererPayloadAsset(assets.chatMarkdownViewer)
      },
      {
        name: 'app',
        code: decodeRendererPayloadAsset(assets.app)
      }
    ]
  };
  return rendererPayloadCache;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function injectRendererPayload(win, log, isCurrent = () => true) {
  const currentUrl = String(win.webContents.getURL() || '');
  if (!currentUrl.includes('/renderer/index.html') && !currentUrl.includes('\\renderer\\index.html')) {
    log(`payload_skip url=${currentUrl}`);
    return false;
  }
  if (!isCurrent()) {
    log('payload_skip stale_before_load');
    return false;
  }
  const payload = loadRendererPayload();
  log(`payload_loaded path=${payload.payloadPath} styles=${payload.styles.length} scripts=${payload.scripts.map((script) => `${script.name}:${script.code.length}`).join(',')}`);
  await win.webContents.insertCSS(payload.styles, { cssOrigin: 'author' });
  log('payload_css_inserted');
  await delay(80);
  if (!isCurrent()) {
    log('payload_aborted stale_after_css');
    return false;
  }
  for (const script of payload.scripts) {
    if (!isCurrent()) {
      log(`payload_aborted stale_before_script name=${script.name}`);
      return false;
    }
    await win.webContents.executeJavaScript(`${script.code}\n//# sourceURL=privatearchive://${script.name}`, true);
    log(`payload_script_executed name=${script.name}`);
    if (!isCurrent()) {
      log(`payload_aborted stale_after_script name=${script.name}`);
      return false;
    }
  }
  return true;
}

function diagnosticHtml(title, detail, dataRoot) {
  const esc = (value) => String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return [
    '<!doctype html>',
    '<html lang="ko">',
    '<head>',
    '<meta charset="UTF-8" />',
    `<title>${APP_DISPLAY_NAME} Diagnostics</title>`,
    '<style>',
    'body{font-family:Segoe UI,Malgun Gothic,sans-serif;margin:0;background:#111827;color:#f9fafb;}',
    'main{max-width:920px;margin:48px auto;padding:28px;border:1px solid #374151;background:#1f2937;}',
    'h1{font-size:24px;margin:0 0 16px;}',
    'p,pre{font-size:14px;line-height:1.6;}',
    'pre{white-space:pre-wrap;background:#0f172a;border:1px solid #334155;padding:16px;overflow:auto;}',
    '</style>',
    '</head>',
    '<body>',
    '<main>',
    `<h1>${esc(title)}</h1>`,
    '<p>앱 화면 리소스 로드 또는 초기화에 실패했습니다. 아래 로그 파일을 확인하세요.</p>',
    `<pre>${esc(detail)}\n\nLog: ${path.join(dataRoot, 'logs', 'renderer-diagnostics.log')}</pre>`,
    '</main>',
    '</body>',
    '</html>'
  ].join('');
}

function installRendererDiagnostics(win, dataRoot, logger) {
  const rendererDir = path.join(__dirname, 'renderer');
  const rendererFiles = [
    path.join(rendererDir, 'index.html'),
    path.join(rendererDir, 'renderer.payload'),
    path.join(__dirname, 'preload.js')
  ];
  const log = (line) => {
    const text = `renderer_diag ${line}`;
    if (logger && typeof logger.info === 'function') logger.info(text);
    appendRendererDiagnostic(dataRoot, text);
  };

  log(`startup __dirname=${__dirname} execPath=${process.execPath} resourcesPath=${(process as any).resourcesPath || ''}`);
  for (const filePath of rendererFiles) log(`file_probe ${fileProbe(filePath)}`);

  let domReady = false;
  let finishedLoad = false;
  let diagnosticShown = false;
  let loadSeq = 0;

  const showDiagnostic = (title, detail) => {
    if (diagnosticShown || win.isDestroyed()) return;
    diagnosticShown = true;
    log(`show_diagnostic title=${title} detail=${String(detail || '').slice(0, 500)}`);
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(diagnosticHtml(title, detail, dataRoot))}`)
      .catch((err) => log(`diagnostic_load_failed error=${compactError(err)}`));
  };

  const inspectRenderer = async (label) => {
    if (win.isDestroyed()) return null;
    try {
      const state = await win.webContents.executeJavaScript(
        `(() => ({
          href: location.href,
          readyState: document.readyState,
          title: document.title,
          bodyTextLength: document.body ? document.body.innerText.length : -1,
          menuButtons: document.querySelectorAll('#menu button').length,
          workspaceExists: Boolean(document.querySelector('#view-workspace')),
          workspaceTextLength: document.querySelector('#view-workspace')?.innerText?.length || 0,
          preloadAvailable: Boolean(window.appApi),
          appApiMethodCount: window.appApi ? Object.keys(window.appApi).length : 0,
          scripts: Array.from(document.scripts).map((script) => script.src || '[inline]'),
          styles: Array.from(document.styleSheets).map((sheet) => sheet.href || '[inline]').slice(0, 10)
        }))()`,
        true
      );
      log(`inspect label=${label} state=${JSON.stringify(state).slice(0, 2000)}`);
      return state;
    } catch (err) {
      log(`inspect_failed label=${label} error=${compactError(err)}`);
      return null;
    }
  };

  let startupTimer: ReturnType<typeof setTimeout> | null = setTimeout(checkStartup, 15000);
  win.webContents.on('did-start-loading', () => {
    loadSeq += 1;
    // A reload during startup must not inherit the previous document's deadline.
    if (startupTimer) {
      domReady = false;
      finishedLoad = false;
      clearTimeout(startupTimer);
      startupTimer = setTimeout(checkStartup, 15000);
    }
    log('did_start_loading');
  });
  win.webContents.on('dom-ready', () => {
    domReady = true;
    log('dom_ready');
    void inspectRenderer('dom-ready');
  });
  win.webContents.on('did-finish-load', () => {
    finishedLoad = true;
    const expectedLoadSeq = loadSeq;
    log('did_finish_load');
    void (async () => {
      try {
        const injected = await injectRendererPayload(win, log, () => loadSeq === expectedLoadSeq);
        log(`payload_inject_done injected=${injected}`);
      } catch (err) {
        log(`payload_inject_failed error=${compactError(err)}`);
        showDiagnostic(`${APP_DISPLAY_NAME} renderer payload 실패`, compactError(err));
        return;
      }
      await inspectRenderer('did-finish-load');
    })();
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    log(`did_fail_load code=${errorCode} desc=${errorDescription} url=${validatedURL} mainFrame=${isMainFrame}`);
    if (shouldShowRendererLoadFailure(errorCode, isMainFrame)) {
      showDiagnostic(`${APP_DISPLAY_NAME} 화면 로드 실패`, `did-fail-load ${errorCode}: ${errorDescription}\n${validatedURL}`);
    }
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    log(`preload_error path=${preloadPath} error=${compactError(error)}`);
    showDiagnostic(`${APP_DISPLAY_NAME} preload 실패`, `preload-error\n${preloadPath}\n${compactError(error)}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    log(`render_process_gone details=${JSON.stringify(details || {})}`);
    showDiagnostic(`${APP_DISPLAY_NAME} 렌더러 프로세스 종료`, JSON.stringify(details || {}, null, 2));
  });
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    log(`console level=${level} source=${sourceId || ''}:${line || 0} message=${String(message || '').slice(0, 1000)}`);
  });

  async function checkStartup() {
    const expectedLoadSeq = loadSeq;
    const state = await inspectRenderer('startup-timeout-15s');
    if (expectedLoadSeq !== loadSeq || diagnosticShown || win.isDestroyed()) return;
    startupTimer = null;
    if (!domReady || !finishedLoad) {
      showDiagnostic(`${APP_DISPLAY_NAME} 화면 로드 지연`, `domReady=${domReady} didFinishLoad=${finishedLoad}`);
      return;
    }
    if (!state || !state.preloadAvailable || state.menuButtons < 4 || state.workspaceTextLength < 50) {
      showDiagnostic(`${APP_DISPLAY_NAME} 화면 초기화 실패`, JSON.stringify(state || {}, null, 2));
    }
  }
  return { showDiagnostic };
}

function showBootstrapError(dataRoot, err) {
  const rawMessage = String(err && err.message ? err.message : err || 'unknown_error');
  let detail = `앱 초기화에 실패했습니다.\n\n오류: ${rawMessage}`;

  if (rawMessage.includes('wiki_seed')) {
    detail += '\n\n기본 Wiki 파일이 없거나 손상되었습니다. 전체 ZIP을 새 폴더에 풀어 실행하세요. 기존 data 폴더는 삭제하지 마세요.';
  } else if (rawMessage.includes('sqlite_unavailable')) {
    detail += '\n\nSQLite 검색 모듈을 불러오지 못했습니다. 설치 파일을 확인하세요.';
  } else if (
    rawMessage.includes('secret_decrypt_failed') ||
    rawMessage.includes('invalid_secret_blob') ||
    rawMessage.includes('unknown_secret_scheme') ||
    rawMessage.includes('legacy_secret_scheme_dpapi_unsupported')
  ) {
    detail += '\n\n로컬 시크릿 파일을 읽는 중 오류가 발생했습니다. data/secrets 디렉터리 권한과 파일 무결성을 확인하세요.';
  } else if (rawMessage.includes('EACCES') || rawMessage.includes('EPERM') || rawMessage.includes('permission')) {
    detail += `\n\n실행 폴더에 쓰기 권한이 필요합니다.\n현재 데이터 경로: ${dataRoot}`;
  } else {
    detail += `\n\n로그 파일: ${path.join(dataRoot, 'logs', 'bootstrap-error.log')}`;
  }

  dialog.showErrorBox(`${APP_DISPLAY_NAME} 시작 실패`, detail);
}

function createWindow(dataRoot, logger) {
  const bounds = initialWindowBounds(screen.getPrimaryDisplay()?.workAreaSize);
  const win = new BrowserWindow({
    ...bounds,
    icon: path.join(__dirname, 'renderer', 'assets', 'app-icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return { action: 'deny' };
    }
    const origin = parsed.origin.toLowerCase();
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && ALLOWED_EXTERNAL_ORIGINS.has(origin)) {
      void openExternalSafely(shell, url, (err) => {
        appendRendererDiagnostic(dataRoot, `external_open_failed origin=${origin} error=${compactError(err)}`);
      });
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  win.webContents.on('before-input-event', (event, input) => {
    const modifiers = Array.isArray(input?.modifiers) ? input.modifiers : [];
    const isBackInput = input?.type === 'keyDown'
      && (input.key === 'BrowserBack'
        || input.key === 'GoBack'
        || input.code === 'BrowserBack'
        || ((input.key === 'ArrowLeft' || input.code === 'ArrowLeft') && modifiers.includes('alt')));
    if (!isBackInput) return;
    event.preventDefault();
    win.webContents.send('app:navigate-back');
  });

  const ses = win.webContents.session;
  ses.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  if (typeof ses.setPermissionCheckHandler === 'function') {
    ses.setPermissionCheckHandler(() => false);
  }

  const diagnostics = installRendererDiagnostics(win, dataRoot, logger);
  win.on('close', (event) => {
    if (process.platform !== 'darwin') quitRequestHandler?.(event);
  });
  void loadRendererFile(win, path.join(__dirname, 'renderer', 'index.html'), (err) => {
    diagnostics.showDiagnostic(`${APP_DISPLAY_NAME} 화면 로드 실패`, compactError(err));
  });
}

function startMcpHost(config, configureMcpHost) {
  return configureMcpHost(config.agentic || {}, { deferStart: !isMcpEnabled(config.agentic) });
}

if (singleInstanceLockAcquired) app.whenReady().then(async () => {
  const dataRoot = resolveDataRoot();
  let splash;
  const startup = new AbortController();
  const cancelStartup = () => startup.abort();
  try {
    assertInstallDirWritable(dataRoot);
    ensureDataLayout(dataRoot);

    const config = loadRuntimeConfig(dataRoot);
    installCodexGeneration(dataRoot);
    const logger = createLogger(dataRoot, config.logging);
    const dbFile = appDbPath(dataRoot, config);
    if (app.isPackaged && !fs.existsSync(dbFile)) {
      app.once('before-quit', cancelStartup);
      splash = new BrowserWindow({
        width: 420, height: 180, resizable: false, autoHideMenuBar: true,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
      });
      splash.once('close', cancelStartup);
      const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>개인 기록</title>
        <style>body{font:15px system-ui;margin:30px;color:#20364a}progress{width:100%;accent-color:#15755f}</style>
        <strong>처음 실행할 준비를 하고 있습니다</strong><p>기본 Wiki를 설치하는 중입니다.</p>
        <progress aria-label="기본 Wiki 설치"></progress></html>`;
      await splash.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      await installWikiSeed(dbFile, path.join(process.resourcesPath, 'default-kb'), startup.signal);
      if (startup.signal.aborted) return;
      logger.info('Installed prebuilt default Wiki');
    }
    initializeAppDb(dataRoot, config);
    installEmbeddingHost();
    installWikiSearchProjectionHost();
    void prewarmEmbeddingHost(config.wiki, { hostKeepAlive: false }).catch(err => {
      logger.info('Local embedding warmup failed: ' + String(err?.message || err));
    });
    initWiki(dataRoot, config);
    const historyStore = createHistoryStore(dataRoot, config);
    const runtimeState = createRuntimeState(dataRoot, config);
    mcpProcessHost = createMcpProcessHost();
    const configureMcpHost = async (agenticConfig, options: any = {}) => {
      const status = await mcpProcessHost.configure(agenticConfig, options);
      if (options.deferStart) return status;
      void mcpProcessHost.warm().catch((err) => {
        logger.info(`mcp warmup failed: ${compactError(err)}`);
      });
      return status;
    };
    void startMcpHost(config, configureMcpHost).catch((err) => {
      logger.info(`mcp configure failed: ${compactError(err)}`);
    });
    const createMcpClient = (options: any = {}) => mcpProcessHost.createClient(options);
    const sshConnections = createSshConnectionController({ dataRoot });
    const workspaceMemory = createWorkspaceMemoryService(dataRoot);

    chatService = createChatService({
      workspaceMemory,
      getRuntimeState: () => runtimeState,
      dataRoot,
      onLog: logger.log,
      historyStore,
      createMcpClient,
      resolveAgenticWorkspaceBackend: async (workspace, signal) => {
        const workspaceBackend = await sshConnections.createWorkspaceBackend(workspace, signal, { requireConnected: true });
        return { workspaceBackend, projectContext: null };
      }
    });

    ipcLifecycle = registerIpc({
      workspaceMemory,
      runtimeState,
      chatService,
      dataRoot,
      logFile: logger.getLogFile(),
      onLog: logger.log,
      onErrorLog: logger.error,
      historyStore,
      createMcpClient,
      configureMcpHost,
      sshConnectionController: sshConnections,
      requestAppQuit: () => app.quit()
    });

    installApplicationMenu();
    createWindow(dataRoot, logger);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(dataRoot, logger);
    });
  } catch (err) {
    if (startup.signal.aborted) return;
    writeBootstrapError(dataRoot, err);
    showBootstrapError(dataRoot, err);
    app.quit();
  } finally {
    if (splash) {
      app.removeListener('before-quit', cancelStartup);
      if (!splash.isDestroyed()) splash.destroy();
    }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

quitRequestHandler = createBeforeQuitHandler({
  appRef: app,
  getChatService: () => chatService,
  closeChatServiceFn: closeChatService,
  getIpcLifecycle: () => ipcLifecycle,
  closeMcpProcessHostFn: () => mcpProcessHost?.close?.(),
  closeWikiSearchProjectionHostFn: closeWikiSearchProjectionHost,
  closeEmbeddingHostFn: closeEmbeddingHost,
  closeWikiSearchDbsFn: closeWikiSearchDbs,
  closeAllAppDbsFn: closeAllAppDbs,
  minimumVisibleMs: 700,
  onProgress: broadcastShutdownProgress,
  onError: (errors) => {
    process.stderr.write(`[${new Date().toISOString()}] shutdown_error ${errors.map(compactError).join(' | ')}\n`);
  }
});
app.on('before-quit', quitRequestHandler);

module.exports = {
  __test: {
    startMcpHost,
    createBeforeQuitHandler,
    initialWindowBounds,
    loadRendererFile,
    normalizeExternalOrigin,
    openExternalSafely,
    shouldShowRendererLoadFailure
  }
};
