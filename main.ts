const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, shell, dialog, Menu } = require('electron');
const { resolveDataRoot, assertInstallDirWritable, ensureDataLayout } = require('./src/paths');
const { loadRuntimeConfig } = require('./src/config');
const { loadOrCreateProviderKey } = require('./src/secretStore');
const { createLogger } = require('./src/logger');
const { registerIpc } = require('./src/ipc');
const { startProviderServer } = require('./src/providerServer');
const { createHistoryStore } = require('./src/historyStore');
const { createRuntimeState } = require('./src/runtimeState');
const { closeAllAppDbs, initializeAppDb } = require('./src/sqliteDb');
const { initWiki } = require('./src/wikiStore');
const { closeWikiVectorDbs } = require('./src/wikiVectorStore');

let providerServer;
let closingApp = false;
const ALLOWED_EXTERNAL_ORIGINS = new Set(
  String(process.env.ALLOWED_EXTERNAL_ORIGINS || '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean)
);

const APP_DISPLAY_NAME = 'Local RAG';
const OPEN_SOURCE_LICENSE_NOTICE_PATH = path.join(__dirname, 'open-source-licenses.txt');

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
          label: 'About Local RAG',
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

function showBootstrapError(dataRoot, err) {
  const rawMessage = String(err && err.message ? err.message : err || 'unknown_error');
  let detail = `앱 초기화에 실패했습니다.\n\n오류: ${rawMessage}`;

  if (rawMessage.includes('lancedb_not_installed')) {
    detail += '\n\nLanceDB 네이티브 모듈 로드에 실패했습니다. 현재 플랫폼용 패키지가 포함된 빌드를 사용하세요.';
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

  dialog.showErrorBox('LocalRag 시작 실패', detail);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1680,
    height: 1050,
    minWidth: 1080,
    minHeight: 1050,
    useContentSize: true,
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
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  const dataRoot = resolveDataRoot();
  try {
    assertInstallDirWritable(dataRoot);
    ensureDataLayout(dataRoot);

    const config = loadRuntimeConfig(dataRoot);
    const providerKey = loadOrCreateProviderKey(dataRoot);
    const logger = createLogger(dataRoot, config.logging);
    initializeAppDb(dataRoot, config);
    initWiki(dataRoot, config);
    const historyStore = createHistoryStore(dataRoot, config);
    const runtimeState = createRuntimeState(dataRoot, config);

    providerServer = startProviderServer({
      host: config.provider.listenHost,
      port: config.provider.port,
      providerKey,
      getRuntimeState: () => runtimeState,
      dataRoot,
      onLog: logger.log,
      historyStore
    });

    registerIpc({
      runtimeState,
      providerKey,
      dataRoot,
      logFile: logger.getLogFile(),
      historyStore
    });

    installApplicationMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  } catch (err) {
    writeBootstrapError(dataRoot, err);
    showBootstrapError(dataRoot, err);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (closingApp) return;
  closingApp = true;
  event.preventDefault();
  if (providerServer) {
    providerServer.close();
  }
  Promise.resolve()
    .then(() => closeWikiVectorDbs())
    .finally(() => {
      closeAllAppDbs();
      app.quit();
    });
});
