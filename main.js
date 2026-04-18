const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, shell, dialog, screen } = require('electron');
const { resolveDataRoot, assertInstallDirWritable, ensureDataLayout } = require('./src/paths');
const { loadRuntimeConfig } = require('./src/config');
const { loadOrCreateProviderKey, loadOpenWebUiToken, hasOpenWebUiToken } = require('./src/secretStore');
const { createLogger } = require('./src/logger');
const { registerIpc } = require('./src/ipc');
const { startProviderServer } = require('./src/providerServer');
const { createHistoryStore } = require('./src/historyStore');
const { ensureKbSeed } = require('./src/ragRetrievers');
const { hasLanceSupport, normalizeDocStoreMode, getLanceSupportStatus } = require('./src/docKbStore');

let providerServer;
const ALLOWED_EXTERNAL_ORIGINS = new Set(
  String(process.env.ALLOWED_EXTERNAL_ORIGINS || '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean)
);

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
  const { width: workWidth, height: workHeight } = screen.getPrimaryDisplay().workAreaSize;
  const portraitDisplay = workHeight > workWidth * 1.2;
  const hardMinWidth = 1080;
  const hardMinHeight = portraitDisplay ? 900 : 760;
  const preferredWidth = portraitDisplay ? Math.min(1080, workWidth) : 1480;
  const preferredHeight = portraitDisplay ? Math.min(1920, workHeight) : 920;
  const minWidth = Math.min(hardMinWidth, workWidth);
  const minHeight = Math.min(hardMinHeight, workHeight);
  const width = portraitDisplay
    ? Math.max(minWidth, Math.min(preferredWidth, workWidth))
    : Math.min(preferredWidth, Math.max(minWidth, workWidth - 72));
  const height = portraitDisplay
    ? Math.max(minHeight, Math.min(preferredHeight, workHeight))
    : Math.min(preferredHeight, Math.max(minHeight, workHeight - 72));

  const win = new BrowserWindow({
    width,
    height,
    minWidth,
    minHeight,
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
    const docStoreMode = normalizeDocStoreMode(config.docIngest?.docStoreMode);
    if (docStoreMode === 'lancedb_required' && !hasLanceSupport()) {
      const status = getLanceSupportStatus();
      const detail = status.errors.slice(0, 3).join(' | ');
      throw new Error(detail ? `lancedb_not_installed: ${detail}` : 'lancedb_not_installed');
    }
    const providerKey = loadOrCreateProviderKey(dataRoot);
    const upstreamProfileId = String(config.upstream.profileId || 'default');
    const secretUpstreamToken = loadOpenWebUiToken(dataRoot, upstreamProfileId);
    const upstreamToken = String(config.upstream.token || secretUpstreamToken || '');
    const logger = createLogger(dataRoot, config.logging);
    const historyStore = createHistoryStore(dataRoot);
    ensureKbSeed(dataRoot, 'default', 'default');

    providerServer = startProviderServer({
      host: config.provider.listenHost,
      port: config.provider.port,
      providerKey,
      maxBodyBytes: config.provider.requestBodyMaxBytes,
      upstreamTimeoutMs: config.provider.upstreamTimeoutMs,
      rateLimitRpm: config.provider.rateLimitRpm,
      upstreamBaseUrl: config.upstream.baseUrl,
      upstreamToken,
      ragEnabledDefault: config.rag.enabledDefault,
      ragBudgets: {
        contextMaxCharsTotal: config.rag.contextMaxCharsTotal,
        contextDocsMaxChars: config.rag.contextDocsMaxChars,
        contextCodeMaxChars: config.rag.contextCodeMaxChars
      },
      ragDefaults: {
        docTopKDefault: config.rag.docTopKDefault,
        codeTopKDefault: config.rag.codeTopKDefault
      },
      ragConfig: config.rag,
      upstreamConfig: {
        baseUrl: config.upstream.baseUrl,
        model: config.upstream.model,
        token: upstreamToken,
        timeoutMs: config.provider.upstreamTimeoutMs
      },
      dataRoot,
      docStoreMode,
      defaultKbId: 'default',
      defaultCodeKbId: 'default',
      defaultModelId: config.upstream.model,
      onLog: logger.log,
      historyStore
    });

    registerIpc({
      config,
      providerKey,
      dataRoot,
      logFile: logger.getLogFile(),
      historyStore,
      upstreamProfileId,
      upstreamToken,
      upstreamTokenConfigured: Boolean(upstreamToken),
      upstreamTokenFromSecret: Boolean(!config.upstream.token && hasOpenWebUiToken(dataRoot, upstreamProfileId))
    });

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

app.on('before-quit', () => {
  if (providerServer) {
    providerServer.close();
  }
});
