const { listAgedKnowledge, reviewAgedKnowledge, deleteAgedKnowledge } = require('../knowledge/agedKnowledge');

function registerKnowledgeAgingIpc({ ipcMain, dataRoot, getConfig, ensureInitialized }) {
  const handler = (operation) => (_event, input = {}) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('knowledge_aged_invalid_input');
    ensureInitialized();
    return operation(dataRoot, input, getConfig());
  };
  ipcMain.handle('knowledge:list-aged', handler(listAgedKnowledge));
  ipcMain.handle('knowledge:review-aged', handler(reviewAgedKnowledge));
  ipcMain.handle('knowledge:delete-aged', handler(deleteAgedKnowledge));
}

module.exports = { registerKnowledgeAgingIpc };
