const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appApi', {
  getStatus: () => ipcRenderer.invoke('app:get-status'),
  getRuntimeConfig: () => ipcRenderer.invoke('config:get'),
  saveRuntimeConfig: (payload) => ipcRenderer.invoke('config:save', payload),
  testChat: (payload) => ipcRenderer.invoke('provider:test-chat', payload),
  listProviderModels: (payload) => ipcRenderer.invoke('provider:list-models', payload),
  listHistory: (params) => ipcRenderer.invoke('history:list', params),
  listHistoryThreads: () => ipcRenderer.invoke('history:list-threads'),
  setActiveHistoryThread: (payload) => ipcRenderer.invoke('history:set-active-thread', payload),
  historyMeta: () => ipcRenderer.invoke('history:meta'),
  addDocChunk: (payload) => ipcRenderer.invoke('kb:add-doc', payload),
  addCodeChunk: (payload) => ipcRenderer.invoke('kb:add-code', payload),
  ingestText: (payload) => ipcRenderer.invoke('doc:ingest-text', payload),
  ingestFile: (payload) => ipcRenderer.invoke('doc:ingest-file', payload),
  ingestUrl: (payload) => ipcRenderer.invoke('doc:ingest-url', payload),
  indexRepo: (payload) => ipcRenderer.invoke('code:index-repo', payload),
  kbStats: () => ipcRenderer.invoke('kb:stats'),
  listDocSources: (payload) => ipcRenderer.invoke('kb:list-doc-sources', payload),
  updateDocSource: (payload) => ipcRenderer.invoke('kb:update-doc-source', payload),
  deleteDocSource: (payload) => ipcRenderer.invoke('kb:delete-doc-source', payload),
  listManualCodeEntries: (payload) => ipcRenderer.invoke('kb:list-manual-code', payload),
  saveManualCodeEntry: (payload) => ipcRenderer.invoke('kb:save-manual-code', payload),
  deleteManualCodeEntry: (payload) => ipcRenderer.invoke('kb:delete-manual-code', payload),
  listIndexedRepos: (payload) => ipcRenderer.invoke('kb:list-indexed-repos', payload),
  removeIndexedRepo: (payload) => ipcRenderer.invoke('kb:remove-indexed-repo', payload),
  resetDocKb: (payload) => ipcRenderer.invoke('kb:reset-doc', payload),
  resetCodeKb: (payload) => ipcRenderer.invoke('kb:reset-code', payload),
  upstreamTokenMeta: (payload) => ipcRenderer.invoke('upstream:token-meta', payload),
  saveUpstreamToken: (payload) => ipcRenderer.invoke('upstream:save-token', payload),
  startDocIngestTextJob: (payload) => ipcRenderer.invoke('job:start-doc-ingest-text', payload),
  startDocIngestFileJob: (payload) => ipcRenderer.invoke('job:start-doc-ingest-file', payload),
  startDocIngestUrlJob: (payload) => ipcRenderer.invoke('job:start-doc-ingest-url', payload),
  startCodeIndexRepoJob: (payload) => ipcRenderer.invoke('job:start-code-index-repo', payload),
  getJob: (payload) => ipcRenderer.invoke('job:get', payload),
  listJobs: (payload) => ipcRenderer.invoke('job:list', payload),
  cancelJob: (payload) => ipcRenderer.invoke('job:cancel', payload),
  abortChat: (payload) => ipcRenderer.invoke('provider:abort-chat', payload),
  onChatStream: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('provider:chat-stream', wrapped);
    return () => ipcRenderer.removeListener('provider:chat-stream', wrapped);
  }
});
