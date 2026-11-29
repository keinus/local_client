const { asObject, asPositiveInt, asString, hasPayloadKey } = require('./payload');

function registerHistoryIpc({ ipcMain, historyStore }) {
  ipcMain.handle('history:list', async (_event, payload) => {
    const p = asObject(payload);
    const threadId = asString(p, 'threadId', '', 256);
    const limit = asPositiveInt(p, 'limit', 50, 5000);
    return historyStore.listRecentMessages(threadId, limit);
  });

  ipcMain.handle('history:list-threads', async () => {
    return historyStore.listThreads();
  });

  ipcMain.handle('history:set-active-thread', async (_event, payload) => {
    const p = asObject(payload);
    return {
      threadId: historyStore.setActiveThread({
        threadId: asString(p, 'threadId', 'default', 256),
        model: asString(p, 'model', 'local-mvp-model', 256),
        ragEnabled: hasPayloadKey(p, 'ragEnabled') ? Boolean(p.ragEnabled) : undefined,
        kbId: asString(p, 'kbId', '', 128)
      })
    };
  });

  ipcMain.handle('history:meta', async () => {
    return {
      path: historyStore.getStorePath(),
      mode: historyStore.getStoreMode(),
      lastActiveThreadId: historyStore.getLastActiveThreadId()
    };
  });
}

module.exports = { registerHistoryIpc };
