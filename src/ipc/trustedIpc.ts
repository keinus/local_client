const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');

function trustedRendererPath() {
  return path.resolve(__dirname, '..', '..', 'renderer', 'index.html');
}

function comparableFilePath(value) {
  const resolved = path.resolve(String(value || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function trustedRendererUrl() {
  return pathToFileURL(trustedRendererPath()).href;
}

function isTrustedRendererUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'file:') return false;
    return comparableFilePath(fileURLToPath(parsed)) === comparableFilePath(trustedRendererPath());
  } catch {
    return false;
  }
}

function ipcSenderUrl(event) {
  if (event?.senderFrame) return String(event.senderFrame.url || '').trim();
  return String(event?.sender?.getURL?.() || '').trim();
}

function assertTrustedIpcSender(event, options: any = {}) {
  const senderUrl = ipcSenderUrl(event);
  const allowMissingSenderUrl = options.allowMissingSenderUrl === true;
  if (!senderUrl && allowMissingSenderUrl) return;
  if (!isTrustedRendererUrl(senderUrl)) throw new Error('ipc_sender_not_trusted');
}

function createTrustedIpcMain(delegate, options: any = {}) {
  const allowMissingSenderUrl = options.allowMissingSenderUrl === true;
  return {
    handle(channel, listener) {
      return delegate.handle.call(delegate, channel, (event, ...args) => {
        assertTrustedIpcSender(event, { allowMissingSenderUrl });
        return listener(event, ...args);
      });
    }
  };
}

module.exports = {
  assertTrustedIpcSender,
  createTrustedIpcMain,
  ipcSenderUrl,
  isTrustedRendererUrl,
  trustedRendererPath,
  trustedRendererUrl
};
