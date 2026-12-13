/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function has(text, snippet) {
  return text.includes(snippet);
}

function main() {
  const mainPath = path.join(__dirname, '..', '..', 'main.ts');
  const ipcPath = path.join(__dirname, '..', '..', 'src', 'ipc.ts');
  const ipcModuleDir = path.join(__dirname, '..', '..', 'src', 'ipc');
  const text = fs.readFileSync(mainPath, 'utf8');
  const ipcText = [
    fs.readFileSync(ipcPath, 'utf8'),
    ...fs.readdirSync(ipcModuleDir)
      .filter((name) => name.endsWith('.ts'))
      .sort()
      .map((name) => fs.readFileSync(path.join(ipcModuleDir, name), 'utf8'))
  ].join('\n');

  assert(has(text, 'contextIsolation: true'), 'contextIsolation must be true');
  assert(has(text, 'nodeIntegration: false'), 'nodeIntegration must be false');
  assert(has(text, 'sandbox: true'), 'sandbox must be true');
  assert(has(text, 'webSecurity: true'), 'webSecurity must be true');
  assert(has(text, 'requestSingleInstanceLock'), 'desktop app must enforce a single-instance lock');
  assert(has(text, "app.on('second-instance'"), 'second instance should focus the existing window');
  assert(has(text, 'setPermissionRequestHandler') && has(text, 'setPermissionCheckHandler'), 'main renderer session permissions must fail closed');
  assert(has(text, "win.webContents.on('will-navigate'"), 'will-navigate guard missing');
  assert(has(text, 'event.preventDefault();'), 'will-navigate should prevent default');
  assert(!has(text, "startsWith('data:text/html')"), 'main renderer must not allow arbitrary data URL navigation');
  assert(has(text, 'setWindowOpenHandler'), 'window open handler missing');
  assert(has(text, 'ALLOWED_EXTERNAL_ORIGINS'), 'external origin allowlist missing');
  assert(has(text, '.map(normalizeExternalOrigin)'), 'external origins should be URL-normalized');
  assert(has(text, 'openExternalSafely(shell, url'), 'external URL launch rejection must be handled');
  assert(has(text, 'shouldShowRendererLoadFailure(errorCode, isMainFrame)'), 'aborted renderer loads should not replace the app with diagnostics');
  assert(has(text, 'initialWindowBounds(screen.getPrimaryDisplay()?.workAreaSize)'), 'window size should clamp to the current work area');
  assert(!/startProviderServer|loadOrCreateProviderKey/.test(text), 'bootstrap must not expose an external API');
  assert(has(text, 'createChatService({'), 'bootstrap must use in-process chat');
  assert(has(text, 'loadRendererFile(win,'), 'initial renderer load rejection must be handled');
  assert(has(text, 'clearTimeout(startupTimer)') && has(text, 'startupTimer = setTimeout(checkStartup, 15000)'),
    'a reload during startup must restart the renderer diagnostic timer');
  assert(has(text, 'expectedLoadSeq !== loadSeq') && has(text, 'startupTimer = null'),
    'startup diagnostics must ignore stale inspections and stop checking after startup');
  assert(has(ipcText, 'createTrustedIpcMain'), 'IPC handlers should share a trusted sender boundary');
  assert(has(ipcText, "ipcMain.handle('app:open-help'"), 'Help bridge must stay inside the trusted IPC boundary');
  assert(has(ipcText, "'https://github.com/keinus/local_client#readme'"), 'Help fallback must use the fixed project URL');
  assert(has(ipcText, 'if (event?.senderFrame)') && has(ipcText, 'event.senderFrame.url'), 'IPC sender validation should use senderFrame URL');
  assert(has(ipcText, "throw new Error('ipc_sender_not_trusted')"), 'untrusted IPC senders should fail closed');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
