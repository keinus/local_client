const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, dialog, shell } = require('electron');
const { estimateAppDbMemory, runAppDbMaintenance } = require('../sqliteDb');
const { loadPrompt, normalizePromptId } = require('../promptResources');
const { asObject, asString } = require('./payload');
const { createHtmlPreviewWindow } = require('./htmlPreview');

const HTML_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;

function registerSystemIpc({ ipcMain, dataRoot, getAppliedConfig }) {
  ipcMain.handle('prompt:get', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 256).trim();
    return { id: normalizePromptId(id), content: loadPrompt(id) };
  });

  ipcMain.handle('database:meta', async () => estimateAppDbMemory(dataRoot, getAppliedConfig()));

  ipcMain.handle('database:flush', async (_event, payload) => {
    const p = asObject(payload);
    return {
      ok: true,
      skipped: 'app_lifecycle_only',
      forceRequested: Boolean(p.force),
      estimate: estimateAppDbMemory(dataRoot, getAppliedConfig())
    };
  });

  ipcMain.handle('database:maintenance', async (_event, payload) => {
    const p = asObject(payload);
    const out = runAppDbMaintenance(dataRoot, getAppliedConfig(), {
      revisionKeepLatestPerDoc: Number(p.revisionKeepLatestPerDoc || 0) || undefined,
      eventRetentionDays: Number(p.eventRetentionDays || 0) || undefined,
      eventKeepMin: Number.isFinite(Number(p.eventKeepMin)) ? Number(p.eventKeepMin) : undefined,
      historyRetentionDays: Number(p.historyRetentionDays || 0) || undefined,
      historyKeepThreads: Number.isFinite(Number(p.historyKeepThreads)) ? Number(p.historyKeepThreads) : undefined,
      historyMessagesPerThread: Number(p.historyMessagesPerThread || 0) || undefined,
      vacuum: p.vacuum !== false
    });
    return { ...out, flushed: { ok: true, skipped: 'app_lifecycle_only', bytes: 0 } };
  });

  ipcMain.handle('app:preview-html-snippet', async (event, payload) => {
    const p = asObject(payload);
    const html = typeof p.html === 'string' ? p.html : '';
    if (!html.trim()) throw new Error('html_preview_required');
    const bytes = Buffer.byteLength(html, 'utf8');
    if (bytes > HTML_PREVIEW_MAX_BYTES) throw new Error('html_preview_too_large');
    const title = asString(p, 'title', 'HTML Preview', 120).trim() || 'HTML Preview';
    const ownerWindow = BrowserWindow.fromWebContents(event.sender);
    const previewWindow = createHtmlPreviewWindow(ownerWindow, html, title);
    return { ok: true, windowId: previewWindow.id, bytes };
  });

  ipcMain.handle('app:select-directory', async (event, payload) => {
    const p = asObject(payload);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: asString(p, 'title', '폴더 선택', 128).trim() || '폴더 선택',
      buttonLabel: asString(p, 'buttonLabel', '선택', 64).trim() || '선택',
      properties: ['openDirectory']
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths?.[0]) return { canceled: true, path: '' };
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle('app:select-file', async (event, payload) => {
    const p = asObject(payload);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: asString(p, 'title', 'Select file', 128).trim() || 'Select file',
      buttonLabel: asString(p, 'buttonLabel', 'Select', 64).trim() || 'Select',
      filters: Array.isArray(p.filters) ? p.filters : [{ name: 'ZIP files', extensions: ['zip'] }],
      properties: ['openFile']
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths?.[0]) return { canceled: true, path: '' };
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle('app:select-save-file', async (event, payload) => {
    const p = asObject(payload);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: asString(p, 'title', 'Save file', 128).trim() || 'Save file',
      buttonLabel: asString(p, 'buttonLabel', 'Save', 64).trim() || 'Save',
      defaultPath: asString(p, 'defaultPath', '', 4096).trim(),
      filters: Array.isArray(p.filters) ? p.filters : [{ name: 'ZIP files', extensions: ['zip'] }]
    };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { canceled: true, path: '' };
    return { canceled: false, path: result.filePath };
  });

  ipcMain.handle('app:open-path-in-explorer', async (_event, payload) => {
    const p = asObject(payload);
    const rawPath = asString(p, 'path', '', 4096).trim();
    if (!rawPath) throw new Error('path_required');
    const targetPath = path.resolve(rawPath);
    let stat;
    try {
      stat = fs.statSync(targetPath);
    } catch {
      throw new Error(`path_not_found:${targetPath}`);
    }
    if (stat.isDirectory()) {
      const error = await shell.openPath(targetPath);
      if (error) throw new Error(`open_path_failed:${targetPath}:${error}`);
      return { ok: true, path: targetPath };
    }
    shell.showItemInFolder(targetPath);
    return { ok: true, path: targetPath };
  });

  ipcMain.handle('app:open-help', async () => {
    const manualPath = path.resolve(__dirname, '..', '..', 'manual.md');
    const target = fs.existsSync(manualPath) ? manualPath : 'https://github.com/keinus/local_client#readme';
    const error = target.startsWith('https://')
      ? await shell.openExternal(target).then(() => '')
      : await shell.openPath(target);
    if (error) throw new Error(`open_help_failed:${error}`);
    return { ok: true };
  });
}

module.exports = { registerSystemIpc };
