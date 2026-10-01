const { asObject, asString } = require('./payload');
const { resolveRagDocTopK } = require('../ragOptions');
const { prepareRag } = require('../ragPreparationService');

function registerKnowledgeRagIpc({ ipcMain, dataRoot, getAppliedConfig, ensureWikiInitialized, createMcpClient, search = prepareRag }) {
  // Requests belong to their renderer; a new query cancels only that renderer's search.
  const active = new Map<number, any>();
  ipcMain.handle('knowledge:rag-search', async (event, payload) => {
    const p = asObject(payload);
    const requestId = asString(p, 'requestId', '', 128).trim();
    const query = asString(p, 'query', '', 1000000).trim();
    if (!requestId || !query) throw new Error('invalid_payload:rag_search_query_required');
    ensureWikiInitialized();
    const config = getAppliedConfig();
    const limit = resolveRagDocTopK(p.docTopK, config.rag);
    const owner = event.sender.id;
    active.get(owner)?.controller.abort('rag_search_replaced');
    const controller = new AbortController();
    const request = { requestId, controller };
    active.set(owner, request);
    const onDestroyed = () => controller.abort('rag_search_renderer_closed');
    event.sender.once('destroyed', onDestroyed);
    try {
      const result = await search({
        dataRoot,
        queryForRetrieval: query,
        safeDocTopK: limit,
        ragConfig: config.rag || {},
        wikiConfig: config.wiki || {},
        agenticConfig: config.agentic || {},
        retrievalOnly: true
      }, { signal: controller.signal, createMcpClient, mode: 'knowledge_search' });
      if (controller.signal.aborted) return { requestId, canceled: true };
      return { requestId, query, limit, hits: result.retrievedDocHits || [], trace: result.ragTrace || {} };
    } catch (err) {
      if (controller.signal.aborted) return { requestId, canceled: true };
      throw err;
    } finally {
      event.sender.removeListener('destroyed', onDestroyed);
      if (active.get(owner) === request) active.delete(owner);
    }
  });
  ipcMain.handle('knowledge:cancel-rag-search', (event, payload) => {
    const request = active.get(event.sender.id);
    const requestId = asString(asObject(payload), 'requestId', '', 128);
    if (!request || request.requestId !== requestId) return { canceled: false };
    request.controller.abort('rag_search_canceled');
    return { canceled: true };
  });
}

module.exports = { registerKnowledgeRagIpc };
