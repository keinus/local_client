const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appApi', {
  getStatus: () => ipcRenderer.invoke('app:get-status'),
  getPromptResource: (payload) => ipcRenderer.invoke('prompt:get', payload),
  selectDirectory: (payload) => ipcRenderer.invoke('app:select-directory', payload),
  saveChatAttachment: (payload) => ipcRenderer.invoke('attachment:save-chat-image', payload),
  readChatAttachmentDataUrl: (payload) => ipcRenderer.invoke('attachment:read-chat-image-data-url', payload),
  getRuntimeConfig: () => ipcRenderer.invoke('config:get'),
  saveRuntimeConfig: (payload) => ipcRenderer.invoke('config:save', payload),
  prepareRagChat: (payload) => ipcRenderer.invoke('provider:prepare-rag-chat', payload),
  testChat: (payload) => ipcRenderer.invoke('provider:test-chat', payload),
  listProviderModels: (payload) => ipcRenderer.invoke('provider:list-models', payload),
  listHistory: (params) => ipcRenderer.invoke('history:list', params),
  listHistoryThreads: () => ipcRenderer.invoke('history:list-threads'),
  setActiveHistoryThread: (payload) => ipcRenderer.invoke('history:set-active-thread', payload),
  historyMeta: () => ipcRenderer.invoke('history:meta'),
  wikiInit: () => ipcRenderer.invoke('wiki:init'),
  wikiStats: () => ipcRenderer.invoke('wiki:stats'),
  wikiListDocs: (payload) => ipcRenderer.invoke('wiki:list-docs', payload),
  wikiGetDoc: (payload) => ipcRenderer.invoke('wiki:get-doc', payload),
  wikiCreateDoc: (payload) => ipcRenderer.invoke('wiki:create-doc', payload),
  wikiUpdateDoc: (payload) => ipcRenderer.invoke('wiki:update-doc', payload),
  wikiMoveDoc: (payload) => ipcRenderer.invoke('wiki:move-doc', payload),
  wikiReorderDocs: (payload) => ipcRenderer.invoke('wiki:reorder-docs', payload),
  wikiDeleteDoc: (payload) => ipcRenderer.invoke('wiki:delete-doc', payload),
  wikiListFolders: (payload) => ipcRenderer.invoke('wiki:list-folders', payload),
  wikiCreateFolder: (payload) => ipcRenderer.invoke('wiki:create-folder', payload),
  wikiRenameFolder: (payload) => ipcRenderer.invoke('wiki:rename-folder', payload),
  wikiDeleteFolder: (payload) => ipcRenderer.invoke('wiki:delete-folder', payload),
  wikiAddRawSource: (payload) => ipcRenderer.invoke('wiki:add-raw-source', payload),
  wikiReplaceRawSource: (payload) => ipcRenderer.invoke('wiki:replace-raw-source', payload),
  wikiSuggestSplit: (payload) => ipcRenderer.invoke('wiki:suggest-split', payload),
  wikiMaterializeRawSource: (payload) => ipcRenderer.invoke('wiki:materialize-raw-source', payload),
  wikiSearch: (payload) => ipcRenderer.invoke('wiki:search', payload),
  wikiRelated: (payload) => ipcRenderer.invoke('wiki:related', payload),
  wikiQuery: (payload) => ipcRenderer.invoke('wiki:query', payload),
  wikiExportMarkdown: (payload) => ipcRenderer.invoke('wiki:export-markdown', payload),
  wikiRetryVectorSync: (payload) => ipcRenderer.invoke('wiki:retry-vector-sync', payload),
  wikiRebuildVectorIndex: (payload) => ipcRenderer.invoke('wiki:rebuild-vector-index', payload),
  upstreamTokenMeta: (payload) => ipcRenderer.invoke('upstream:token-meta', payload),
  saveUpstreamToken: (payload) => ipcRenderer.invoke('upstream:save-token', payload),
  startKnowledgeAnalysisJob: (payload) => ipcRenderer.invoke('job:start-knowledge-analysis', payload),
  startBulkQueryJob: (payload) => ipcRenderer.invoke('job:start-bulk-query', payload),
  startWikiImportJob: (payload) => ipcRenderer.invoke('job:start-wiki-import', payload),
  getJob: (payload) => ipcRenderer.invoke('job:get', payload),
  getAnalysisResult: (payload) => ipcRenderer.invoke('job:get-analysis-result', payload),
  getBulkQueryResult: (payload) => ipcRenderer.invoke('job:get-bulk-query-result', payload),
  listJobs: (payload) => ipcRenderer.invoke('job:list', payload),
  cancelJob: (payload) => ipcRenderer.invoke('job:cancel', payload),
  listAnalysisResults: (payload) => ipcRenderer.invoke('knowledge:list-analysis-results', payload),
  listBulkQueryResults: (payload) => ipcRenderer.invoke('knowledge:list-bulk-query-results', payload),
  getAnalysisTrace: (payload) => ipcRenderer.invoke('knowledge:get-analysis-trace', payload),
  getBulkQueryTrace: (payload) => ipcRenderer.invoke('knowledge:get-bulk-query-trace', payload),
  applyAnalysisWriteback: (payload) => ipcRenderer.invoke('knowledge:apply-analysis-writeback', payload),
  saveBulkQueryResult: (payload) => ipcRenderer.invoke('knowledge:save-bulk-query-result', payload),
  abortChat: (payload) => ipcRenderer.invoke('provider:abort-chat', payload),
  onChatStream: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('provider:chat-stream', wrapped);
    return () => ipcRenderer.removeListener('provider:chat-stream', wrapped);
  },
  onWikiMaterializeStream: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('wiki:materialize-stream', wrapped);
    return () => ipcRenderer.removeListener('wiki:materialize-stream', wrapped);
  }
});
