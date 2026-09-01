const { BrowserWindow } = require('electron');

function isAllowedHtmlPreviewUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  return parsed.protocol === 'data:' || parsed.protocol === 'blob:' || parsed.protocol === 'about:';
}

function normalizeHtmlPreviewDocument(html, title = 'HTML Preview') {
  const body = String(html || '');
  if (/^\s*<!doctype\s+html\b/i.test(body) || /<html(?:\s|>)/i.test(body)) {
    return body;
  }
  const safeTitle = String(title || 'HTML Preview')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `<title>${safeTitle}</title>`,
    '</head>',
    '<body>',
    body,
    '</body>',
    '</html>'
  ].join('\n');
}

function createHtmlPreviewWindow(ownerWindow, html, title = 'HTML Preview') {
  const previewTitle = String(title || 'HTML Preview').trim().slice(0, 120) || 'HTML Preview';
  const partition = `html-preview-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 640,
    minHeight: 420,
    title: previewTitle,
    parent: ownerWindow && !ownerWindow.isDestroyed() ? ownerWindow : undefined,
    modal: false,
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      partition
    }
  });
  const ses = win.webContents.session;
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedHtmlPreviewUrl(details.url) });
  });
  ses.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  if (typeof ses.setPermissionCheckHandler === 'function') {
    ses.setPermissionCheckHandler(() => false);
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedHtmlPreviewUrl(url)) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!isAllowedHtmlPreviewUrl(url)) event.preventDefault();
  });
  const document = normalizeHtmlPreviewDocument(html, previewTitle);
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(document)}`;
  void win.loadURL(dataUrl);
  return win;
}

module.exports = {
  createHtmlPreviewWindow,
  isAllowedHtmlPreviewUrl,
  normalizeHtmlPreviewDocument
};
