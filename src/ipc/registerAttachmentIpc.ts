const { readChatAttachmentDataUrl, saveChatAttachment } = require('../attachmentStore');
const { asObject } = require('./payload');

function registerAttachmentIpc({ ipcMain, dataRoot }) {
  ipcMain.handle('attachment:save-chat-image', async (_event, payload) => {
    return saveChatAttachment(dataRoot, asObject(payload));
  });

  ipcMain.handle('attachment:read-chat-image-data-url', async (_event, payload) => {
    return readChatAttachmentDataUrl(dataRoot, asObject(payload));
  });
}

module.exports = { registerAttachmentIpc };
